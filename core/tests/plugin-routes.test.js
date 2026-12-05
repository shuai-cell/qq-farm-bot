const test = require('node:test');
const assert = require('node:assert/strict');
const { mountPluginRoutes } = require('../dist/controllers/admin/plugin-routes');

function response() {
    return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
function request(code, accountId = 'account-1') {
    return { headers: { 'x-account-id': accountId }, user: { id: 'fixture-user', role: 'admin' }, body: { code } };
}
function fixture(redeemGiftCode) {
    let handlers;
    const provider = {
        getAccounts: () => ({ accounts: [
            { id: 'account-1', ownerId: 'fixture-user' }, { id: 'account-2', ownerId: 'fixture-user' },
            { id: 'other-account', ownerId: 'other-user' },
        ] }),
        redeemGiftCode,
    };
    mountPluginRoutes({ post(path, ...callbacks) {
        assert.equal(path, '/api/plugins/gift-code/redeem');
        handlers = callbacks;
    } }, { provider, tokens: new Map() });
    return { handlers, handle: handlers[2] };
}
const unconfirmed = { status: 'unconfirmed', message: '待确认' };
const confirmed = { status: 'confirmed', message: '已确认', confirmationSource: 'notification',
    mail: { id: 'giftcode_fixture_0', title: '礼包码奖励', sentAt: '2026-12-03T16:22:25.000Z' } };

test('gift-code plugin uses admin middleware and owned account resolution', async () => {
    let calls = 0;
    const f = fixture(async () => { calls++; return unconfirmed; });
    assert.equal(f.handlers.length, 3);
    const denied = response();
    f.handlers[1]({ user: { role: 'user' } }, denied, () => assert.fail('non-admin reached handler'));
    assert.equal(denied.statusCode, 403);
    for (const accountId of ['', 'missing', 'other-account']) {
        const res = response();
        await f.handle(request('来魔方转一转', accountId), res);
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.ok, false);
    }
    assert.equal(calls, 0);
});

test('gift-code route validates code before provider call and preserves original case', async () => {
    const calls = [];
    const f = fixture(async (...args) => { calls.push(args); return unconfirmed; });
    for (const code of [undefined, null, {}, '', 'x'.repeat(257), 'a\nb']) {
        const res = response();
        await f.handle(request(code), res);
        assert.equal(res.statusCode, 400);
    }
    assert.equal(calls.length, 0);
    const res = response();
    await f.handle(request(' 一起玩才MOREFUN '), res);
    assert.deepEqual(calls, [['account-1', '一起玩才MOREFUN']]);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.data.code, '一起玩才MOREFUN');
    assert.equal(res.body.data.status, 'unconfirmed');
    assert.equal(res.body.data.mail, undefined);
});

test('gift-code route returns only confirmed mail evidence and public result fields', async () => {
    const f = fixture(async () => ({ ...confirmed, code: 'wrong', privateDebug: 'hidden', mail: { ...confirmed.mail, privateField: 'hidden' } }));
    const res = response();
    await f.handle(request('来魔方转一转'), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true, data: { ...confirmed, code: '来魔方转一转' } });
    assert.equal(JSON.stringify(res.body).includes('hidden'), false);
});

test('gift-code route blocks concurrent same-account submissions but permits other accounts', async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const calls = [];
    const f = fixture(async accountId => {
        calls.push(accountId);
        if (accountId === 'account-1') await pending;
        return unconfirmed;
    });
    const firstRes = response();
    const first = f.handle(request('来魔方转一转'), firstRes);
    const duplicate = response();
    await f.handle(request('魔方16岁生日快乐'), duplicate);
    assert.equal(duplicate.statusCode, 409);
    const other = response();
    await f.handle(request('魔方16岁生日快乐', 'account-2'), other);
    assert.equal(other.body.ok, true);
    assert.deepEqual(calls, ['account-1', 'account-2']);
    release();
    await first;
    const after = response();
    await f.handle(request('来魔方转一转'), after);
    assert.equal(after.body.ok, true);
    assert.equal(calls.length, 3);
});

test('gateway errors preserve business messages and release the per-account gate', async () => {
    let fail = true;
    const f = fixture(async () => {
        if (fail) throw Object.assign(new Error('gamepb.giftcode.GiftCodeService.RedeemGiftCode 错误: code=4321 该口令已兑换'), {
            name: 'GatewayError', errorMessage: '该口令已兑换', code: 4321,
        });
        return unconfirmed;
    });
    const res = response();
    await f.handle(request('来魔方转一转'), res);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, '该口令已兑换');
    assert.equal(res.body.errorCode, 4321);
    fail = false;
    const retry = response();
    await f.handle(request('来魔方转一转'), retry);
    assert.equal(retry.body.ok, true);
});

test('worker timeout and disconnect errors stay unconfirmed instead of inviting a replay', async () => {
    for (const message of ['API Timeout', 'Worker exited', '账号连接已断开', '会话宿主连接已关闭']) {
        const f = fixture(async () => { throw new Error(message); });
        const res = response();
        await f.handle(request('来魔方转一转'), res);
        assert.equal(res.body.ok, true);
        assert.equal(res.body.data.status, 'unconfirmed');
        assert.equal(res.body.data.mail, undefined);
    }
});

test('a confirmed result missing mail evidence is surfaced as an error', async () => {
    const f = fixture(async () => ({ status: 'confirmed' }));
    const res = response();
    await f.handle(request('来魔方转一转'), res);
    assert.equal(res.body.ok, false);
    assert.match(res.body.error, /邮件证据缺失/);
});
