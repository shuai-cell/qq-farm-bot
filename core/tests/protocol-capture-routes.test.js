const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mountProtocolCaptureRoutes } = require('../dist/controllers/admin/protocol-capture-routes');
const captureSettings = require('../dist/services/protocol-capture-settings');
const helperCapture = require('../dist/services/helper-protocol-capture');

function response() {
    return {
        statusCode: 200,
        headersSent: false,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; this.headersSent = true; return this; },
    };
}

test('share-probe routes keep raw credentials server-side for query and confirmed sale', { concurrency: false }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-share-probe-routes-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const priorSettingsFile = process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE;
    const priorRuntimeDir = process.env.FARM_RUNTIME_DIR;
    process.env.FARM_RUNTIME_DIR = path.join(root, 'runtime');
    process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE = path.join(root, 'protocol-capture-settings.json');
    t.after(() => {
        if (priorSettingsFile === undefined) delete process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE;
        else process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE = priorSettingsFile;
        if (priorRuntimeDir === undefined) delete process.env.FARM_RUNTIME_DIR;
        else process.env.FARM_RUNTIME_DIR = priorRuntimeDir;
    });
    captureSettings.saveSettings({ helperSessionDirectory: path.join(root, 'helper-session') });

    const secretGid = '987654321';
    const secretToken = 'f'.repeat(36);
    const originalExtract = helperCapture.extractYshfFriendShopCandidates;
    let candidates = [{ id: '0123456789abcdef01234567', timestamp: '2026-12-01T03:00:00.000Z', maskedShopGid: '98•••••21', shopGid: secretGid, arkToken: secretToken }];
    helperCapture.extractYshfFriendShopCandidates = async () => candidates;
    t.after(() => { helperCapture.extractYshfFriendShopCandidates = originalExtract; });

    const providerCalls = [];
    const provider = {
        getAccounts: () => ({ accounts: [{ id: 'account-1', ownerId: 'admin-user' }] }),
        getSweetPotatoShop: async (...args) => {
            providerCalls.push(['query', ...args]);
            return { gid: secretGid, name: 'private friend name', avatar: 'private-avatar', basePrice: '120', bonusPrice: '30', price: '150', priceKnown: true, remaining: '8000', canSell: true };
        },
        sellSweetPotato: async (...args) => {
            providerCalls.push(['sell', ...args]);
            return { shopGid: secretGid, count: args[2], price: '150', total: String(Number(args[2]) * 150), balance: '30', quota: '7998' };
        },
    };
    const routes = new Map();
    const app = {
        get: (route, ...handlers) => routes.set(`GET ${route}`, handlers),
        post: (route, ...handlers) => routes.set(`POST ${route}`, handlers),
        put: (route, ...handlers) => routes.set(`PUT ${route}`, handlers),
    };
    mountProtocolCaptureRoutes(app, { tokens: new Map(), app: null, server: null, io: null, provider });

    const adminReq = body => ({
        headers: { 'x-account-id': 'account-1' },
        user: { id: 'admin-user', username: 'admin', role: 'admin' },
        body,
    });
    const probeHandlers = routes.get('POST /api/plugins/qq-miniapp-share-probe/probe');
    const sellHandlers = routes.get('POST /api/plugins/qq-miniapp-share-probe/sell');
    assert.equal(probeHandlers.length, 3);
    assert.equal(sellHandlers.length, 3);

    const probeResponse = response();
    await probeHandlers[2](adminReq({}), probeResponse);
    assert.equal(probeResponse.statusCode, 200);
    assert.equal(probeResponse.body.data.status, 'queried');
    assert.equal(providerCalls[0][0], 'query');
    assert.deepEqual(providerCalls[0].slice(1), ['account-1', secretGid, secretToken]);
    assert.equal(JSON.stringify(probeResponse.body).includes(secretGid), false);
    assert.equal(JSON.stringify(probeResponse.body).includes(secretToken), false);
    assert.equal(JSON.stringify(probeResponse.body).includes('private friend name'), false);
    assert.equal(JSON.stringify(probeResponse.body).includes('private-avatar'), false);

    const originalGetShop = provider.getSweetPotatoShop;
    provider.getSweetPotatoShop = async () => { throw new Error(`invalid ${secretGid} ${secretToken}`); };
    const failedProbeResponse = response();
    await probeHandlers[2](adminReq({ candidateId: candidates[0].id }), failedProbeResponse);
    assert.equal(failedProbeResponse.statusCode, 400);
    assert.equal(JSON.stringify(failedProbeResponse.body).includes(secretGid), false);
    assert.equal(JSON.stringify(failedProbeResponse.body).includes(secretToken), false);
    provider.getSweetPotatoShop = originalGetShop;

    candidates = [
        ...candidates,
        { id: 'abcdef0123456789abcdef01', timestamp: '2026-12-01T02:00:00.000Z', maskedShopGid: '98•••••22', shopGid: '987654322', arkToken: 'g'.repeat(36) },
    ];
    const multipleResponse = response();
    await probeHandlers[2](adminReq({}), multipleResponse);
    assert.equal(multipleResponse.body.data.status, 'choose-candidate');
    assert.equal(providerCalls.filter(call => call[0] === 'query').length, 1);
    assert.equal(JSON.stringify(multipleResponse.body).includes(secretGid), false);
    assert.equal(JSON.stringify(multipleResponse.body).includes(secretToken), false);

    const sellResponse = response();
    await sellHandlers[2](adminReq({ candidateId: candidates[0].id, count: '2' }), sellResponse);
    assert.equal(sellResponse.statusCode, 200);
    assert.deepEqual(providerCalls.at(-1), ['sell', 'account-1', secretGid, '2', secretToken]);
    assert.equal(JSON.stringify(sellResponse.body).includes(secretGid), false);
    assert.equal(JSON.stringify(sellResponse.body).includes(secretToken), false);

    const originalSell = provider.sellSweetPotato;
    provider.sellSweetPotato = async () => { throw new Error(`failed ${secretGid} ${secretToken}`); };
    const failedSellResponse = response();
    await sellHandlers[2](adminReq({ candidateId: candidates[0].id, count: '2' }), failedSellResponse);
    assert.equal(failedSellResponse.statusCode, 400);
    assert.equal(JSON.stringify(failedSellResponse.body).includes(secretGid), false);
    assert.equal(JSON.stringify(failedSellResponse.body).includes(secretToken), false);
    provider.sellSweetPotato = originalSell;
});
