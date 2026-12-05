const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createGiftCodeRedeemer, normalizeGiftCode } = require('../dist/services/gift-code');

const NOW = 1796314947;
const CODE = '来魔方转一转';
function mail(overrides = {}) {
    return { id: 'giftcode_26120302_fixture_0', mail_type: 1, title: '礼包码奖励', has_reward: true, sent_at: NOW - 3, ...overrides };
}
function fixture(overrides = {}) {
    const events = new EventEmitter();
    let mailboxCalls = 0;
    let submissions = 0;
    const deps = {
        events, nowSec: () => NOW, notificationWaitMs: 0,
        getMailbox: async () => { mailboxCalls++; return { emails: [] }; },
        submit: async (_code, onSent) => { submissions++; onSent(); },
        ...overrides,
    };
    return { deps, events: deps.events, redeem: createGiftCodeRedeemer(deps), mailboxCalls: () => mailboxCalls, submissions: () => submissions };
}
function assertClean(events) {
    for (const name of ['newEmail', 'disconnected', 'kickout']) assert.equal(events.listenerCount(name), 0, name);
}

test('gift code normalization preserves all five phrases and case', () => {
    for (const code of ['一起玩才MOREFUN', '来农场领金魔方', CODE, '魔方16岁生日快乐', '魔方16周年感恩有你']) {
        assert.equal(normalizeGiftCode(` ${code} `), code);
    }
    for (const value of [null, {}, 123, '', '  ', 'a\nb', 'x'.repeat(257)]) {
        assert.throws(() => normalizeGiftCode(value));
    }
});

test('empty successful redemption reply alone stays unconfirmed', async () => {
    const f = fixture();
    const result = await f.redeem(CODE);
    assert.equal(result.status, 'unconfirmed');
    assert.equal(result.mail, undefined);
    assert.equal(f.submissions(), 1);
    assert.equal(f.mailboxCalls(), 2);
    assertClean(f.events);
});

test('new reward notification received before RPC resolves confirms only after the reply', async () => {
    const events = new EventEmitter();
    let release;
    const ack = new Promise(resolve => { release = resolve; });
    let settled = false;
    const f = fixture({ events, submit: async (code, onSent) => {
        assert.equal(code, CODE);
        onSent();
        events.emit('newEmail', mail());
        await ack;
    } });
    const pending = f.redeem(CODE).then(result => { settled = true; return result; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    release();
    const result = await pending;
    assert.equal(result.status, 'confirmed');
    assert.equal(result.confirmationSource, 'notification');
    assert.equal(result.mail.id, mail().id);
    assert.equal(result.mail.sentAt, new Date((NOW - 3) * 1000).toISOString());
    assert.equal(f.mailboxCalls(), 1);
    assertClean(events);
});

test('delayed notification wakes the bounded wait and releases listeners', async () => {
    const f = fixture({ notificationWaitMs: 6000 });
    const pending = f.redeem(CODE);
    await new Promise(resolve => setImmediate(resolve));
    f.events.emit('newEmail', mail());
    const result = await pending;
    assert.equal(result.status, 'confirmed');
    assert.equal(result.confirmationSource, 'notification');
    assertClean(f.events);
});

test('mailbox fallback confirms a newly delivered gift-code mail without resubmitting', async () => {
    let calls = 0;
    const f = fixture({ getMailbox: async () => ({ emails: ++calls === 1 ? [] : [mail()] }) });
    const result = await f.redeem(CODE);
    assert.equal(result.status, 'confirmed');
    assert.equal(result.confirmationSource, 'mailbox');
    assert.equal(f.submissions(), 1);
    assertClean(f.events);
});

test('existing, stale, unrelated and reward-free emails never confirm redemption', async t => {
    const cases = [
        ['existing ID', mail(), [mail()]],
        ['stale timestamp', mail({ sent_at: NOW - 60 }), []],
        ['future timestamp', mail({ sent_at: NOW + 60 }), []],
        ['missing timestamp', mail({ sent_at: undefined }), []],
        ['other mail ID', mail({ id: 'daily_reward_fixture' }), []],
        ['other title', mail({ title: '每日任务奖励补发' }), []],
        ['no reward', mail({ has_reward: false }), []],
        ['other mailbox type', mail({ mail_type: 2 }), []],
    ];
    for (const [name, candidate, baseline] of cases) {
        await t.test(name, async () => {
            let calls = 0;
            const events = new EventEmitter();
            const f = fixture({ events,
                getMailbox: async () => ({ emails: ++calls === 1 ? baseline : [candidate] }),
                submit: async (_code, onSent) => { onSent(); events.emit('newEmail', candidate); },
            });
            assert.equal((await f.redeem(CODE)).status, 'unconfirmed');
            assertClean(events);
        });
    }
});

test('mail observed while request is queued is excluded even if replayed after send', async () => {
    const events = new EventEmitter();
    let calls = 0;
    const f = fixture({ events,
        getMailbox: async () => ({ emails: ++calls === 1 ? [] : [mail()] }),
        submit: async (_code, onSent) => {
            events.emit('newEmail', mail());
            onSent();
            events.emit('newEmail', mail());
        },
    });
    assert.equal((await f.redeem(CODE)).status, 'unconfirmed');
    assertClean(events);
});

test('gateway error takes precedence over an email and is not retried', async () => {
    const events = new EventEmitter();
    const failure = Object.assign(new Error('口令已兑换'), { code: 4321, name: 'GatewayError' });
    let calls = 0;
    const f = fixture({ events, submit: async (_code, onSent) => {
        calls++;
        onSent();
        events.emit('newEmail', mail());
        throw failure;
    } });
    await assert.rejects(f.redeem(CODE), error => error === failure);
    assert.equal(calls, 1);
    assertClean(events);
});

test('a lost RPC reply after send remains unconfirmed and never replays the code', async () => {
    let attempts = 0;
    const f = fixture({ submit: async (_code, onSent) => {
        attempts++;
        onSent();
        throw new Error('请求超时: RedeemGiftCode');
    } });
    const result = await f.redeem(CODE);
    assert.equal(result.status, 'unconfirmed');
    assert.match(result.message, /兑换回包/);
    assert.equal(attempts, 1);
    assertClean(f.events);
});

test('send failures before dispatch remain actionable errors', async () => {
    const f = fixture({ submit: async () => { throw new Error('连接未打开'); } });
    await assert.rejects(f.redeem(CODE), /连接未打开/);
    assertClean(f.events);
});

test('pre-submit mailbox failure aborts before redemption and releases the account lock', async () => {
    let failed = true;
    const f = fixture({ getMailbox: async () => {
        if (failed) throw new Error('fixture mailbox unavailable');
        return { emails: [] };
    } });
    await assert.rejects(f.redeem(CODE), /fixture mailbox unavailable/);
    assert.equal(f.submissions(), 0);
    assertClean(f.events);
    failed = false;
    assert.equal((await f.redeem(CODE)).status, 'unconfirmed');
    assert.equal(f.submissions(), 1);
});

test('post-submit mailbox failure is explicitly unconfirmed, not a redemption failure', async () => {
    let calls = 0;
    const f = fixture({ getMailbox: async () => {
        if (++calls > 1) throw new Error('fixture mailbox unavailable');
        return { emails: [] };
    } });
    const result = await f.redeem(CODE);
    assert.equal(result.status, 'unconfirmed');
    assert.match(result.message, /邮箱复查失败/);
    assert.equal(f.submissions(), 1);
    assertClean(f.events);
});

test('simultaneous requests on the same account are rejected before a second submission', async () => {
    let release;
    let first = true;
    const baseline = new Promise(resolve => { release = resolve; });
    const f = fixture({ getMailbox: async () => {
        if (first) { first = false; await baseline; }
        return { emails: [] };
    } });
    const pending = f.redeem(CODE);
    await assert.rejects(f.redeem('一起玩才MOREFUN'), /正在兑换/);
    assert.equal(f.submissions(), 0);
    release();
    await pending;
    assert.equal(f.submissions(), 1);
    assertClean(f.events);
});

test('disconnect after acceptance ends confirmation and does not query a new session', async () => {
    const events = new EventEmitter();
    const f = fixture({ events, submit: async (_code, onSent) => {
        onSent();
        events.emit('disconnected');
        events.emit('newEmail', mail());
    } });
    const result = await f.redeem(CODE);
    assert.equal(result.status, 'unconfirmed');
    assert.match(result.message, /连接已断开/);
    assert.equal(f.mailboxCalls(), 1);
    assertClean(events);
});

test('late mail after an uncertain attempt cannot confirm the next code in an overlapping window', async () => {
    const events = new EventEmitter();
    let now = NOW;
    let attempts = 0;
    const f = fixture({ events, nowSec: () => now, submit: async (_code, onSent) => {
        onSent();
        if (++attempts === 1) throw new Error('early lost reply');
        events.emit('newEmail', mail({ id: 'giftcode_next_fixture_0', sent_at: now - 3 }));
    } });
    assert.equal((await f.redeem('previous-code-fixture')).status, 'unconfirmed');
    now++;
    await assert.rejects(f.redeem('next-code-fixture'), /本次口令尚未提交/);
    assert.equal(attempts, 1);
    assertClean(events);
    now = NOW + 11;
    assert.equal((await f.redeem('next-code-fixture')).status, 'confirmed');
    assert.equal(attempts, 2);
    assertClean(events);
});

test('one reward mail can confirm at most one code even if the mailbox baseline misses it', async () => {
    const events = new EventEmitter();
    const f = fixture({ events, submit: async (_code, onSent) => { onSent(); events.emit('newEmail', mail()); } });
    assert.equal((await f.redeem('first-code')).status, 'confirmed');
    assert.equal((await f.redeem('second-code')).status, 'unconfirmed');
    assertClean(events);
});

test('an expired queued redemption never reads the mailbox or submits', async () => {
    const f = fixture({ nowMs: () => 5000 });
    await assert.rejects(f.redeem(CODE, 5000), /请求已过期/);
    assert.equal(f.mailboxCalls(), 0);
    assert.equal(f.submissions(), 0);
    assertClean(f.events);
});

test('deadline is checked after the baseline and again immediately before dispatch', async () => {
    let now = 4000;
    let submissions = 0;
    const f = fixture({ nowMs: () => now, submit: async (_code, _onSent, beforeSend) => {
        now = 5000;
        const blocked = beforeSend();
        if (blocked) throw blocked;
        submissions++;
    } });
    await assert.rejects(f.redeem(CODE, 5000), /请求已过期/);
    assert.equal(submissions, 0);
    assertClean(f.events);
    const g = fixture({ nowMs: () => now, getMailbox: async () => { now = 6000; return { emails: [] }; } });
    now = 5000;
    await assert.rejects(g.redeem(CODE, 6000), /请求已过期/);
    assert.equal(g.submissions(), 0);
    assertClean(g.events);
});

test('without an actual send marker, mailbox contents cannot produce confirmed status', async () => {
    let calls = 0;
    const f = fixture({ getMailbox: async () => ({ emails: ++calls === 1 ? [] : [mail()] }), submit: async () => {} });
    assert.equal((await f.redeem(CODE)).status, 'unconfirmed');
});
