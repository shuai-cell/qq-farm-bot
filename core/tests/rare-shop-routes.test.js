const test = require('node:test');
const assert = require('node:assert/strict');

function routes(provider) {
    const mock = (name, exports) => {
        const id = require.resolve(name);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('../dist/controllers/admin/middleware', { getAccId: (_ctx, req) => req.headers['x-account-id'] || '' });
    mock('../dist/models/store', {});
    const id = require.resolve('../dist/controllers/admin/commerce-routes');
    delete require.cache[id];
    const registered = new Map();
    const app = {
        get: (path, handler) => registered.set(`GET ${path}`, handler),
        post: (path, handler) => registered.set(`POST ${path}`, handler),
    };
    require(id).mountCommerceRoutes(app, { provider });
    return registered;
}

async function invoke(handler, { accountId = 'fixture-account', body = {} } = {}) {
    let response;
    const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(value) { response = value; return value; },
    };
    await handler({ headers: { 'x-account-id': accountId }, body, query: {} }, res);
    return { status: res.statusCode, body: response };
}

test('rare shop read and purchase routes forward the selected account and confirmed offer', async () => {
    const calls = [];
    const catalog = { shopId: 8, goods: [] };
    const handlers = routes({
        getRareShop: async (...args) => { calls.push(['read', ...args]); return catalog; },
        purchaseRareShop: async (...args) => { calls.push(['buy', ...args]); return { catalog }; },
    });
    const expectedOffer = { price: { id: 1001, count: 40000 }, rewards: [{ id: 21404, count: 1 }] };
    const read = await invoke(handlers.get('GET /api/rare-shop'));
    assert.deepEqual(read.body, { ok: true, data: catalog });
    const purchase = await invoke(handlers.get('POST /api/rare-shop/purchase'), { body: { goodsId: 1, count: 3, expectedOffer } });
    assert.equal(purchase.body.ok, true);
    assert.deepEqual(calls, [['read', 'fixture-account'], ['buy', 'fixture-account', 1, 3, expectedOffer]]);
    assert.equal(handlers.has('POST /api/rare-shop/refresh'), false);
});

test('rare shop routes require an account and preserve offline and gateway errors', async () => {
    let calls = 0;
    const handlers = routes({ getRareShop: async () => { calls++; throw new Error('账号未运行'); } });
    const missing = await invoke(handlers.get('GET /api/rare-shop'), { accountId: '' });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.ok, false);
    assert.equal(calls, 0);
    const offline = await invoke(handlers.get('GET /api/rare-shop'));
    assert.equal(offline.body.errorCode, 'ACCOUNT_OFFLINE');
    const failure = routes({ purchaseRareShop: async () => { throw Object.assign(new Error('server code=1000032'), { code: 1000032, errorMessage: '网络繁忙，请稍候再试。' }); } });
    const result = await invoke(failure.get('POST /api/rare-shop/purchase'));
    assert.equal(result.body.ok, false);
    assert.equal(result.body.errorCode, '1000032');
    assert.equal(result.body.errorMessage, '网络繁忙，请稍候再试。');
});
