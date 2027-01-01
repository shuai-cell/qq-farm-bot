const test = require('node:test');
const assert = require('node:assert/strict');
const { createSnowShareAutomation, SNOW_SHARE_AUTOMATION_START_MS, SNOW_SHARE_AUTOMATION_END_MS } = require('../dist/runtime/snow-share-automation');
const { parseSnowShareLink } = require('../dist/services/snow-share-link');

const link = '?uid=1001&openid=fixture-openid&share_source=31&doc_id=2002&share_key=fixture-key&swt=1';
const config = { enabled: true, helperAccountId: 'B', start: '09:00', end: '12:00', url: link };

function fixture(options = {}) {
    let time = Date.parse('2026-12-30T09:30:00+08:00');
    let disk = options.disk || { version: 1, accounts: {} };
    const calls = [];
    const logs = [];
    const timers = new Map();
    const offline = new Set();
    const accounts = [
        { id: 'A', ownerId: 'owner', platform: 'qq' },
        { id: 'B', ownerId: 'owner', platform: 'qq' },
        { id: 'C', ownerId: 'owner', platform: 'qq' },
        { id: 'other', ownerId: 'other-owner', platform: 'qq' },
    ];
    let clicked = false;
    const service = createSnowShareAutomation({
        getAccounts: () => ({ accounts }),
        isOnline: id => !offline.has(id),
        canUseOwner: options.canUseOwner || (() => true),
        now: () => time,
        wait: async () => {},
        read: () => structuredClone(disk),
        write: data => {
            if (options.writeError) throw new Error('fixture storage unavailable');
            disk = structuredClone(data);
        },
        scheduler: { clear: name => timers.delete(name), setIntervalTask: (name, delay, callback) => timers.set(name, callback) },
        log: (...args) => logs.push(args),
        callWorkerApi: async (id, method, ...args) => {
            calls.push([id, method, ...args]);
            if (options.onCall) {
                const value = await options.onCall(id, method, ...args);
                if (value !== undefined) return value;
            }
            if (method === 'getSnowShareState') return { status: options.state || (clicked && !options.unconfirmed ? 'claimable' : 'waiting_share') };
            if (method === 'inspectSnowShareLink') {
                assert.equal(args[0], link);
                return { gid: '1001' };
            }
            if (method === 'getSnowShareIdentity') return { gid: options.sameIdentity ? '1001' : id === 'C' ? '3003' : '2002' };
            if (method === 'reportSnowShare') return { status: 'reported' };
            if (method === 'reportSnowShareClick') { clicked = true; return { status: 'reported' }; }
            assert.fail(`unexpected method ${method}`);
        },
    });
    return { service, calls, logs, timers, accounts, offline, setNow: value => { time = value; }, disk: () => disk };
}

test('validates complete persistent snow links and rejects ambiguous or unrelated input', () => {
    assert.equal(parseSnowShareLink(link).sharerId, '1001');
    assert.equal(parseSnowShareLink(`https://m.q.qq.com/card${link}`).shareKey, 'fixture-key');
    for (const invalid of [
        link.replace('31', '1'), link.replace('2002', '42'), link.replace('swt=1', 'swt=2'),
        link.replace('&share_key=fixture-key', ''), `${link}&uid=1002`, `${link}&code=fixture`,
        link.replace('uid=1001', 'uid=9223372036854775808'),
        `https://gate-obt.nqf.qq.com/prod/ws${link}`, `https://example.com/${link}`, {}, '',
    ]) assert.throws(() => parseSnowShareLink(invalid), /分享链接无效/);
});

test('selects B explicitly among multiple accounts and confirms via A mall, without claiming', async () => {
    const fixtureState = fixture();
    const saved = fixtureState.service.save('A', { ...config, helperAccountId: 'C' });
    assert.equal(saved.config.hasLink, true);
    assert.equal(saved.config.url, undefined);
    await fixtureState.service.run('A');
    assert.deepEqual(fixtureState.calls.map(call => call.slice(0, 2)), [
        ['A', 'getSnowShareState'], ['A', 'inspectSnowShareLink'], ['C', 'getSnowShareIdentity'],
        ['A', 'reportSnowShare'], ['C', 'reportSnowShareClick'], ['A', 'getSnowShareState'],
    ]);
    assert.equal(fixtureState.service.get('A').lastAttempt.status, 'confirmed');
    assert.equal(JSON.stringify(fixtureState.service.get('A')).includes('fixture-key'), false);
    assert.equal(JSON.stringify(fixtureState.logs).includes('fixture-key'), false);
});

test('fixed link is reused next day and empty URL preserves saved parameters', async () => {
    const fixtureState = fixture({ unconfirmed: true });
    fixtureState.service.save('A', config);
    await fixtureState.service.run('A');
    fixtureState.service.save('A', { ...config, url: '' });
    await fixtureState.service.run('A');
    assert.equal(fixtureState.calls.filter(call => call[1] === 'reportSnowShare').length, 1);
    fixtureState.setNow(Date.parse('2026-12-31T09:30:00+08:00'));
    await fixtureState.service.run('A');
    const clicks = fixtureState.calls.filter(call => call[1] === 'reportSnowShareClick');
    assert.equal(clicks.length, 2);
    assert.equal(clicks[0][2], clicks[1][2]);
});

test('rejects self, cross-owner, absent and non-QQ B accounts before any worker action', () => {
    const fixtureState = fixture();
    for (const helperAccountId of ['A', 'other', 'missing', '']) {
        assert.throws(() => fixtureState.service.save('A', { ...config, helperAccountId }));
    }
    fixtureState.accounts[1].platform = 'wx';
    assert.throws(() => fixtureState.service.save('A', config));
    assert.equal(fixtureState.calls.length, 0);
});

test('offline B is skipped without fallback and same game identity never sends operations', async () => {
    const offline = fixture();
    offline.service.save('A', config);
    offline.offline.add('B');
    await offline.service.run('A');
    assert.equal(offline.calls.length, 0);
    assert.equal(offline.service.get('A').lastAttempt.attempted, false);
    offline.offline.clear();
    await offline.service.run('A');
    assert.ok(offline.calls.some(call => call[0] === 'B' && call[1] === 'reportSnowShareClick'));
    const same = fixture({ sameIdentity: true });
    same.service.save('A', config);
    await same.service.run('A');
    assert.equal(same.calls.some(call => call[1].startsWith('report')), false);
});

test('claimable, claimed and unknown catalog states never trigger report or click', async () => {
    for (const state of ['claimable', 'claimed', 'unknown', 'missing', 'blocked']) {
        const fixtureState = fixture({ state });
        fixtureState.service.save('A', config);
        await fixtureState.service.run('A');
        assert.deepEqual(fixtureState.calls.map(call => call[1]), ['getSnowShareState']);
    }
});

test('concurrent same-A runs share one operation and persisted unknown outcomes survive restart and offline checks', async () => {
    const fixtureState = fixture({ onCall: async (_id, method) => {
        if (method === 'reportSnowShareClick') throw new Error('API Timeout fixture-key');
    } });
    fixtureState.service.save('A', config);
    await Promise.all([fixtureState.service.run('A'), fixtureState.service.run('A')]);
    assert.equal(fixtureState.calls.filter(call => call[1] === 'reportSnowShareClick').length, 1);
    assert.equal(fixtureState.service.get('A').lastAttempt.status, 'unconfirmed');
    fixtureState.offline.add('B');
    await fixtureState.service.run('A');
    assert.equal(fixtureState.service.get('A').lastAttempt.attempted, true);
    fixtureState.offline.clear();
    await fixtureState.service.run('A');
    assert.equal(fixtureState.calls.filter(call => call[1] === 'reportSnowShare').length, 1);
    const restarted = fixture({ disk: fixtureState.disk() });
    await restarted.service.run('A');
    assert.equal(restarted.calls.some(call => call[1].startsWith('report')), false);
    assert.equal(JSON.stringify(fixtureState.service.get('A')).includes('fixture-key'), false);
});

test('disabled, before-start, end and scheduled window boundaries prevent actions and expire persisted switches', async () => {
    const fixtureState = fixture();
    fixtureState.service.save('A', config);
    fixtureState.setNow(Date.parse('2026-12-30T08:59:59+08:00'));
    await fixtureState.service.tick();
    fixtureState.setNow(Date.parse('2026-12-30T12:00:00+08:00'));
    await fixtureState.service.tick();
    fixtureState.setNow(SNOW_SHARE_AUTOMATION_START_MS - 1);
    await fixtureState.service.run('A');
    assert.equal(fixtureState.calls.length, 0);
    fixtureState.setNow(SNOW_SHARE_AUTOMATION_END_MS);
    await fixtureState.service.tick();
    assert.equal(fixtureState.service.get('A').config.enabled, false);
    assert.equal(fixtureState.disk().accounts.A.config.enabled, false);
    assert.equal(fixtureState.calls.length, 0);
    assert.throws(() => fixtureState.service.save('A', config), /有效期/);
});

test('disabling during A report cancels B click and helper deletion still permits disabling', async () => {
    let fixtureState;
    fixtureState = fixture({ onCall: async (_id, method) => {
        if (method === 'reportSnowShare') fixtureState.service.save('A', { ...config, enabled: false, url: '' });
    } });
    fixtureState.service.save('A', config);
    await fixtureState.service.run('A');
    assert.equal(fixtureState.calls.some(call => call[1] === 'reportSnowShareClick'), false);
    fixtureState.accounts.splice(1, 1);
    assert.doesNotThrow(() => fixtureState.service.save('A', { ...config, enabled: false, url: '' }));
});

test('corrupt storage and failed durable attempt markers fail closed', async () => {
    assert.throws(() => fixture({ disk: { version: 7 } }).service.get('A'), /配置文件损坏/);
    const fixtureState = fixture({ disk: { version: 1, accounts: { A: { config } } }, writeError: true });
    await assert.rejects(fixtureState.service.run('A'), /storage/);
    assert.equal(fixtureState.calls.some(call => call[1].startsWith('report')), false);
});

test('scheduler starts and stops cleanly and startup after expiration closes historical switches', async () => {
    const fixtureState = fixture();
    fixtureState.service.start();
    assert.equal(fixtureState.timers.size, 1);
    fixtureState.service.stop();
    assert.equal(fixtureState.timers.size, 0);
    const expired = fixture({ disk: { version: 1, accounts: { A: { config } } } });
    expired.setNow(SNOW_SHARE_AUTOMATION_END_MS);
    expired.service.start();
    assert.equal(expired.timers.size, 0);
    assert.equal(expired.disk().accounts.A.config.enabled, false);
    assert.equal(expired.calls.length, 0);
});

test('disabled users and changed ownership cannot dispatch either account', async () => {
    let enabled = true;
    const fixtureState = fixture({ canUseOwner: () => enabled });
    fixtureState.service.save('A', config);
    enabled = false;
    assert.throws(() => fixtureState.service.run('A'), /无权/);
    enabled = true;
    fixtureState.accounts[1].ownerId = 'other-owner';
    await fixtureState.service.run('A');
    assert.equal(fixtureState.calls.length, 0);
});

test('a busy B is not replaced by C and a competing run cannot release another task helper lock', async () => {
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    const fixtureState = fixture({ onCall: async (id, method) => {
        if (id === 'A' && method === 'getSnowShareState') await blocked;
    } });
    fixtureState.service.save('A', config);
    fixtureState.service.save('C', config);
    const first = fixtureState.service.run('A');
    await Promise.resolve();
    await fixtureState.service.run('C');
    await fixtureState.service.run('C');
    assert.equal(fixtureState.calls.some(call => call[0] === 'C'), false);
    release();
    await first;
});

test('a saved disabled task sends no RPC and a scheduled task starts at the inclusive window boundary', async () => {
    const fixtureState = fixture();
    fixtureState.service.save('A', { ...config, enabled: false });
    await fixtureState.service.run('A');
    assert.equal(fixtureState.calls.length, 0);
    fixtureState.service.save('A', config);
    fixtureState.setNow(Date.parse('2026-12-30T09:00:00+08:00'));
    await fixtureState.service.tick();
    assert.ok(fixtureState.calls.some(call => call[1] === 'reportSnowShareClick'));
});

test('a scheduled run crossing its time window never sends the following B click', async () => {
    let fixtureState;
    fixtureState = fixture({ onCall: async (_id, method) => {
        if (method === 'reportSnowShare') fixtureState.setNow(Date.parse('2026-12-30T12:00:00+08:00'));
    } });
    fixtureState.service.save('A', config);
    fixtureState.setNow(Date.parse('2026-12-30T11:59:59+08:00'));
    await fixtureState.service.run('A', true);
    assert.equal(fixtureState.calls.some(call => call[1] === 'reportSnowShareClick'), false);
    const report = fixtureState.calls.find(call => call[1] === 'reportSnowShare');
    assert.equal(report[3], Date.parse('2026-12-30T12:00:00+08:00'));
});
