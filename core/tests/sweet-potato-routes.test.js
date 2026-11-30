const test = require('node:test');
const assert = require('node:assert/strict');
const { mountActivityOverviewRoutes } = require('../dist/controllers/admin/activity-center/overview-routes');

function buildRoutes() {
    const registered = new Map();
    const calls = [];
    const app = {
        get: (path, handler) => registered.set(`GET ${path}`, handler),
        post: (path, handler) => registered.set(`POST ${path}`, handler),
    };
    const provider = new Proxy({}, { get: (_target, name) => (...args) => { calls.push([String(name), ...args]); return { name, args }; } });
    const ctx = { provider };
    const withAccount = handler => async (req, res) => {
        const accountId = req.headers?.['x-account-id'] || 'acct-1';
        try {
            const data = await handler(accountId, req, res);
            if (!res.headersSent) res.json({ ok: true, data });
        } catch (error) {
            res.status(500).json({ ok: false, error: error.message });
        }
    };
    const mountGet = (path, method) => registered.set(`GET ${path}`, async (req, res) => {
        const data = await provider[method](req.headers?.['x-account-id'] || 'acct-1');
        res.json({ ok: true, data });
    });
    mountActivityOverviewRoutes({ app, ctx, withAccount, mountGet });
    return { registered, calls };
}

async function invoke(handler, { query = {}, body = {}, accountId = 'acct-test' } = {}) {
    let response;
    const res = {
        headersSent: false,
        status(code) { this.statusCode = code; return this; },
        json(value) { response = value; this.headersSent = true; return value; },
    };
    await handler({ query, body, headers: { 'x-account-id': accountId } }, res);
    return response;
}

test('sweet-potato read and mutation routes are mounted under the documented API prefix', () => {
    const { registered } = buildRoutes();
    for (const route of [
        'GET /api/activity-center/sweet-potato',
        'GET /api/activity-center/sweet-potato/shop',
        'GET /api/activity-center/sweet-potato/catalog',
        'GET /api/activity-center/sweet-potato/records',
        'POST /api/activity-center/sweet-potato/seed/claim',
        'POST /api/activity-center/sweet-potato/share',
        'POST /api/activity-center/sweet-potato/sell',
        'POST /api/activity-center/sweet-potato/exchange',
        'POST /api/activity-center/sweet-potato/commission/claim',
    ]) assert.ok(registered.has(route), `missing ${route}`);
});

test('sweet-potato routes forward account, shop GID and action parameters unchanged', async () => {
    const { registered, calls } = buildRoutes();
    const paths = [
        ['GET /api/activity-center/sweet-potato/shop', { query: { shopGid: '1227066918' } }],
        ['POST /api/activity-center/sweet-potato/seed/claim', {}],
        ['POST /api/activity-center/sweet-potato/share', {}],
        ['POST /api/activity-center/sweet-potato/sell', { body: { shopGid: '12345', count: '7' } }],
        ['POST /api/activity-center/sweet-potato/exchange', { body: { index: 3, count: 2 } }],
        ['POST /api/activity-center/sweet-potato/commission/claim', {}],
    ];
    for (const [path, args] of paths) {
        const response = await invoke(registered.get(path), { ...args, accountId: 'farm-42' });
        assert.equal(response.ok, true, path);
    }
    assert.deepEqual(calls, [
        ['getSweetPotatoShop', 'farm-42', '1227066918'],
        ['claimSweetPotatoSeed', 'farm-42'],
        ['shareSweetPotatoShop', 'farm-42'],
        ['sellSweetPotato', 'farm-42', '12345', '7'],
        ['exchangeSweetPotato', 'farm-42', 3, 2],
        ['claimSweetPotatoCommission', 'farm-42'],
    ]);
});

test('sweet-potato shop and sell routes forward shareToken and arkToken credentials', async () => {
    const { registered, calls } = buildRoutes();
    const shopGid = '1000232620';
    const token = '00000000-0000-4000-8000-000000000001';
    await invoke(registered.get('GET /api/activity-center/sweet-potato/shop'), {
        query: { shareToken: `${shopGid}:${token}` },
        accountId: 'farm-42',
    });
    await invoke(registered.get('GET /api/activity-center/sweet-potato/shop'), {
        query: { shopGid, arkToken: token },
        accountId: 'farm-42',
    });
    await invoke(registered.get('POST /api/activity-center/sweet-potato/sell'), {
        body: { shareToken: `${shopGid}:${token}`, count: '10' },
        accountId: 'farm-42',
    });
    await invoke(registered.get('POST /api/activity-center/sweet-potato/sell'), {
        body: { shopGid, arkToken: token, count: '10' },
        accountId: 'farm-42',
    });
    assert.deepEqual(calls, [
        ['getSweetPotatoShop', 'farm-42', `${shopGid}:${token}`],
        ['getSweetPotatoShop', 'farm-42', shopGid, token],
        ['sellSweetPotato', 'farm-42', `${shopGid}:${token}`, '10'],
        ['sellSweetPotato', 'farm-42', shopGid, '10', token],
    ]);
});
