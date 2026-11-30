const test = require('node:test');
const assert = require('node:assert/strict');
const { buildActivityGameplayBindings, resolveActivityGameplays } = require('../dist/services/activity-gameplay-registry');
const { loadProto, types } = require('../dist/utils/proto');

test.before(async () => { await loadProto(); });

test('sweet potato group and child IDs resolve to their own gameplay without capturing Muge', () => {
    const bindings = buildActivityGameplayBindings({});
    for (const id of ['2026111707', '2026111708', '2026111709']) {
        const result = resolveActivityGameplays([id], bindings);
        assert.equal(result.gameplayKey, 'sweet-potato');
        assert.equal(result.detailTarget, 'sweet-potato');
    }
    for (const id of ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705']) {
        const result = resolveActivityGameplays([id], bindings);
        assert.equal(result.gameplayKey, 'muge');
        assert.equal(result.detailTarget, 'muge');
    }
});

test('sweet potato directory entry remains a single activity instance', () => {
    const { buildActivityDirectory } = require('../dist/services/activity-center');
    const rows = ['2026111707', '2026111708', '2026111709'].map(id => ({
        id, name: '以薯换福', beginTime: 100, endTime: 200,
    }));
    const entries = buildActivityDirectory(rows, null, null, null, null);
    const sweetPotato = entries.filter(entry => entry.gameplayKey === 'sweet-potato');
    assert.equal(sweetPotato.length, 1);
    assert.deepEqual(sweetPotato[0].activityIds, ['2026111707', '2026111708', '2026111709']);
    assert.equal(sweetPotato[0].detailTarget, 'sweet-potato');
});

test('query and daily seed claim use cmd-based recovered selectors', () => {
    const query = Buffer.from(types.YshfShopQueryRequest.encode({
        activity_id: '2026111708', cmd: 92, params: { shop_gid: '1000232619' },
    }).finish());
    assert.equal(query.toString('hex'), '08dc8590c607105c820c0608abadf9dc03');

    const claim = Buffer.from(types.YshfClaimSeedRequest.encode({
        activity_id: '2026111708', cmd: 91, params: {},
    }).finish());
    assert.equal(claim.toString('hex'), '08dc8590c607105bfa0b00');
});

test('captured red-potato plant and fruit IDs resolve in static crop config', () => {
    const config = require('../dist/config/gameConfig');
    const crop = config.getPlantBySeedId(20307);
    assert.equal(crop.id, 1020307);
    assert.equal(crop.name, '红薯');
    assert.equal(crop.fruit.id, 40307);
    assert.equal(crop.fruit.count, 48);

    const goldenCrop = config.getPlantByFruitId(1040307);
    assert.equal(goldenCrop.id, 1120307);
    assert.equal(goldenCrop.name, '黄金·红薯');

    const cases = [
        [40307, '红薯', 6],
        [1040307, '黄金·红薯', 17],
        [1032, '蜜薯', 19],
        [1033, '福气币', 19],
        [20307, '红薯种子', 5],
        [101627, '福气金豆礼包', 11],
        [204013, '七彩花弦', 18],
    ];
    for (const [id, name, type] of cases) {
        const item = config.getItemById(id);
        assert.ok(item, `missing ItemInfo for ${id}`);
        assert.equal(item.name, name);
        assert.equal(item.type, type);
        assert.equal(config.getItemImageById(id), `/game-config/seed_images_named/seed_images/${id}.png`);
    }
});

test('warehouse getBagDetail classifies and resolves images for sweet-potato items', async () => {
    const networkPath = require.resolve('../dist/utils/network');
    const windowsPath = require.resolve('../dist/services/activity-windows');
    const warehousePath = require.resolve('../dist/services/warehouse');
    const prevNetwork = require.cache[networkPath];
    const prevWindows = require.cache[windowsPath];
    const prevWarehouse = require.cache[warehousePath];
    try {
        delete require.cache[warehousePath];
        require.cache[networkPath] = {
            id: networkPath, filename: networkPath, loaded: true,
            exports: {
                networkEvents: { on() {}, off() {}, emit() {} },
                getUserState: () => ({ gold: 0, exp: 0 }),
                sendMsgAsync: async (_service, method) => {
                    assert.equal(method, 'Bag');
                    return {
                        body: types.BagReply.encode(types.BagReply.create({
                            item_bag: {
                                items: [
                                    { id: 40307, count: 10, uid: 12957 },
                                    { id: 1040307, count: 2, uid: 12860 },
                                    { id: 1033, count: 500, uid: 12890 },
                                    { id: 101627, count: 1, uid: 12948 },
                                    { id: 20307, count: 28, uid: 12999 },
                                ],
                            },
                        })).finish(),
                    };
                },
            },
        };
        require.cache[windowsPath] = {
            id: windowsPath, filename: windowsPath, loaded: true,
            exports: { getSellConditionContext: async () => ({ nowSec: 1795970000, activityWindows: new Map(), activityWindowsLoaded: false }) },
        };
        const { getBagDetail } = require('../dist/services/warehouse');
        const detail = await getBagDetail();
        const byId = new Map(detail.items.map(item => [item.id, item]));
        assert.equal(byId.get(40307).name, '红薯');
        assert.equal(byId.get(40307).itemType, 6);
        assert.equal(byId.get(40307).category, 'fruit');
        assert.equal(byId.get(40307).image, '/game-config/seed_images_named/seed_images/40307.png');
        assert.equal(byId.get(40307).sellable, true);

        assert.equal(byId.get(1040307).name, '黄金·红薯');
        assert.equal(byId.get(1040307).itemType, 17);
        assert.equal(byId.get(1040307).category, 'mutant');
        assert.equal(byId.get(1040307).image, '/game-config/seed_images_named/seed_images/1040307.png');
        assert.equal(byId.get(1040307).sellable, true);
        assert.equal(byId.get(1040307).priceUnit, '金豆豆');

        assert.equal(byId.get(1033).name, '福气币');
        assert.equal(byId.get(1033).itemType, 19);
        assert.equal(byId.get(1033).category, 'item');
        assert.equal(byId.get(1033).image, '/game-config/seed_images_named/seed_images/1033.png');

        assert.equal(byId.get(101627).name, '福气金豆礼包');
        assert.equal(byId.get(101627).itemType, 11);
        assert.equal(byId.get(101627).category, 'item');
        assert.equal(byId.get(101627).image, '/game-config/seed_images_named/seed_images/101627.png');

        assert.equal(byId.get(20307).name, '红薯种子');
        assert.equal(byId.get(20307).itemType, 5);
        assert.equal(byId.get(20307).category, 'seed');
        assert.equal(byId.get(20307).image, '/game-config/seed_images_named/seed_images/20307.png');
    } finally {
        if (prevNetwork) require.cache[networkPath] = prevNetwork; else delete require.cache[networkPath];
        if (prevWindows) require.cache[windowsPath] = prevWindows; else delete require.cache[windowsPath];
        if (prevWarehouse) require.cache[warehousePath] = prevWarehouse; else delete require.cache[warehousePath];
    }
});

test('captured shop quote response decodes price, quota, profile and sellability', () => {
    const quote = types.YshfShopQueryReply.decode(Buffer.from('0aa401086f102118c03e229a0108abadf9dc031206e6b290e69c881a860168747470733a2f2f746869726477782e716c6f676f2e636e2f6d6d6f70656e2f76695f33322f51306a345477475466544c6963567557324d546c31415837687335323870774b735649636962556963745957696373384a335374486a5135707531626b585a5138755869634c58596671586a7056314d584f76526961714b4a4c58672f313332208f011001', 'hex'));
    assert.equal(quote.quote.base_price.toString(), '111');
    assert.equal(quote.quote.bonus_price.toString(), '33');
    assert.equal(quote.quote.quota.toString(), '8000');
    assert.equal(quote.quote.shop.gid.toString(), '1000232619');
    assert.equal(quote.quote.shop.name, '沐月');
    assert.equal(quote.can_sell, true);
});
