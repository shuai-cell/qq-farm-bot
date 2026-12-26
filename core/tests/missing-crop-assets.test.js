const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const protobuf = require('protobufjs');
const config = require('../dist/config/gameConfig');

// 固定官方表中的名称、ID 和图鉴排序；不从待测配置生成期望值。
const CROPS = [
    { fruitId: 41159, seedId: 21159, name: '花椒', sort: 20040, goldenId: 1041159 },
    { fruitId: 42990, seedId: 22990, name: '儿菜', sort: 20043, goldenId: 1042990 },
    { fruitId: 40533, seedId: 20533, name: '金魔方', sort: 30040 },
    { fruitId: 46024, seedId: 26024, name: '木芙蓉', sort: 20039, goldenId: 1046024 },
    { fruitId: 41394, seedId: 21394, name: '绿萼梅', sort: 30042, goldenId: 1041394 },
    { fruitId: 49007, seedId: 29007, name: '珙桐', sort: 20038, goldenId: 1049007 },
    { fruitId: 46086, seedId: 26086, name: '鹤望兰', sort: 30041, goldenId: 1046086 },
    { fruitId: 41467, seedId: 21467, name: '腊梅花', sort: 30044, goldenId: 1041467 },
    { fruitId: 49011, seedId: 29011, name: '川芎', sort: 20042, goldenId: 1049011 },
    { fruitId: 40441, seedId: 20441, name: '红豆', sort: 30043, goldenId: 1040441 },
    { fruitId: 49010, seedId: 29010, name: '蒙顶山茶', sort: 20041, goldenId: 1049010 },
];
const ITEMS = CROPS.flatMap(crop => [
    { id: crop.seedId, name: `${crop.name}种子`, type: 5, category: 'seed' },
    { id: crop.fruitId, name: crop.name, type: 6, category: 'fruit' },
    ...(crop.goldenId ? [{ id: crop.goldenId, name: `黄金·${crop.name}`, type: 17, category: 'mutant' }] : []),
]).concat([
    { id: 6011, name: '小兔子', type: 23, category: 'item' },
    { id: 6012, name: '发疯大葱', type: 23, category: 'item' },
    { id: 1056, name: '祈愿券', type: 19, category: 'item' },
]);
const imageRoot = path.join(__dirname, '../src/gameConfig/seed_images_named');
const imageFor = id => `/game-config/seed_images_named/seed_images/${id}.png`;
const readConfig = name => JSON.parse(fs.readFileSync(path.join(__dirname, `../src/gameConfig/${name}.json`), 'utf8'));

// 直接读本地协议生成响应，所有 RPC、状态模块和商城种子查询均由固定夹具替代。
const root = new protobuf.Root().loadSync([
    path.join(__dirname, '../src/proto/itempb.proto'),
    path.join(__dirname, '../src/proto/illustratedpb.proto'),
], { keepCase: true });
const types = Object.fromEntries([
    ['BagRequest', 'gamepb.itempb.BagRequest'],
    ['BagReply', 'gamepb.itempb.BagReply'],
    ['GetIllustratedListV2Request', 'gamepb.illustratedpb.GetIllustratedListV2Request'],
    ['GetIllustratedListV2Reply', 'gamepb.illustratedpb.GetIllustratedListV2Reply'],
    ['GetIllustratedLevelListV2Request', 'gamepb.illustratedpb.GetIllustratedLevelListV2Request'],
    ['GetIllustratedLevelListV2Reply', 'gamepb.illustratedpb.GetIllustratedLevelListV2Reply'],
].map(([name, fullName]) => [name, root.lookupType(fullName)]));

async function withMockedService(serviceName, mocks, run) {
    const previous = new Map();
    const servicePath = require.resolve(`../dist/services/${serviceName}`);
    const modules = { ...mocks, [`services/${serviceName}`]: null };
    try {
        for (const [name, exports] of Object.entries(modules)) {
            const id = require.resolve(`../dist/${name}`);
            previous.set(id, require.cache[id]);
            if (exports === null) delete require.cache[id];
            else require.cache[id] = { id, filename: id, loaded: true, exports };
        }
        return await run(require(servicePath));
    } finally {
        for (const [id, cached] of previous) {
            if (cached) require.cache[id] = cached;
            else delete require.cache[id];
        }
    }
}
const utilsFixture = {
    toNum: value => Number(value) || 0,
    toLong: value => require('long').fromNumber(Number(value) || 0),
    toTimeSec: value => Number(value) || 0,
    log() {}, logWarn() {}, sleep: async () => {}, getSystemDateKey: () => '2026-12-06',
};

test('screenshot crop, golden fruit, seed and rabbit IDs resolve official names, types and local images', () => {
    const rows = readConfig('ItemInfo');
    for (const expected of ITEMS) {
        assert.equal(rows.filter(row => row.id === expected.id).length, 1, `duplicate/missing ItemInfo ${expected.id}`);
        const item = config.getItemById(expected.id);
        assert.ok(item, `missing ItemInfo ${expected.id}`);
        assert.equal(item.name, expected.name);
        assert.equal(item.type, expected.type);
        assert.equal(config.getItemImageById(expected.id), imageFor(expected.id));
        assert.ok(fs.existsSync(path.join(imageRoot, 'seed_images', `${expected.id}.png`)), `missing image ${expected.id}`);
    }
    assert.equal(config.getItemById(20533).name, '金魔方种子');
});

test('Snow Village share gift resolves mall reward 1056 to its official item and local icon', async () => {
    await withMockedService('commerce', {
        'utils/utils': { ...utilsFixture, getServerTimeSec: () => 1798190000 },
        'services/mystery-shop': {},
        'services/mall': {
            getMallListBySlotType: async slotType => {
                assert.equal(slotType, 1);
                return { goods_list: [{
                    goods_id: 1065,
                    name: '雪乡分享有礼',
                    is_available: true,
                    price: null,
                    reward_items: [{ id: 1056, count: 1 }],
                    purchase_limit: { limit_type: 1, limit_count: 1, bought_count: 0 },
                }] };
            },
        },
    }, async commerce => {
        const catalog = await commerce.getMallCatalog(1);
        const gift = catalog.goods.find(item => item.id === 1065);
        assert.ok(gift);
        assert.equal(gift.name, '雪乡分享有礼');
        assert.deepEqual(gift.rewards, [{ id: 1056, count: 1, name: '祈愿券', image: imageFor(1056), rarity: 5 }]);
    });
});

test('ordinary seed and fruit mappings preserve single-land plants and separate golden plants', () => {
    const rows = readConfig('Plant');
    for (const crop of CROPS) {
        const plant = config.getPlantBySeedId(crop.seedId);
        assert.ok(plant, `missing Plant for seed ${crop.seedId}`);
        assert.equal(plant.id, crop.seedId + 1000000);
        assert.equal(plant.name, crop.name);
        assert.equal(plant.fruit.id, crop.fruitId);
        assert.equal(plant.size, null, 'preserve official single-land size instead of inventing 2x2 metadata');
        assert.equal(config.getPlantByFruitId(crop.fruitId).id, plant.id);
        assert.equal(rows.filter(row => row.id === plant.id).length, 1);
        if (crop.goldenId) {
            const golden = config.getPlantByFruitId(crop.goldenId);
            assert.ok(golden, `missing golden Plant ${crop.goldenId}`);
            assert.equal(golden.id, plant.id + 100000);
            assert.equal(golden.name, `黄金·${crop.name}`);
            assert.equal(golden.seed_id, null, 'golden plant must not overwrite the ordinary seed mapping');
            assert.equal(config.getMutantDisplayPlantId(plant.id, [5]), golden.id);
            assert.equal(rows.filter(row => row.id === golden.id).length, 1);
        }
    }
});

test('screenshot fruit illustrated entries preserve official book types and sort positions', () => {
    const rows = readConfig('Illustrated');
    for (const crop of CROPS) {
        for (const [id, type, book] of [
            [crop.fruitId, '普通果实', '普通图鉴'],
            ...(crop.goldenId ? [[crop.goldenId, '黄金果实', '超变图鉴']] : []),
        ]) {
            const entries = rows.filter(row => row.param === id);
            assert.equal(entries.length, 1, `duplicate/missing Illustrated ${id}`);
            assert.equal(entries[0].illustrated_type, book);
            assert.equal(config.getIllustratedTypeByParam(id), type);
            assert.equal(config.getIllustratedSortByParam(id), crop.sort);
        }
    }
});

test('warehouse fixture classifies all screenshot items with official names and images without network', async () => {
    let requests = 0;
    await withMockedService('warehouse', {
        'utils/proto': { types },
        'utils/utils': utilsFixture,
        'models/store': { isAutomationOn: () => false },
        'services/status': { updateStatusGold() {} },
        'services/activity-windows': { getSellConditionContext: async () => ({ nowSec: 1796486400, activityWindows: new Map(), activityWindowsLoaded: false }) },
        'utils/network': {
            networkEvents: { on() {}, off() {}, emit() {} },
            getUserState: () => ({ gold: 0, exp: 0 }),
            sendMsgAsync: async (service, method) => {
                requests += 1;
                assert.equal(service, 'gamepb.itempb.ItemService');
                assert.equal(method, 'Bag');
                return { body: types.BagReply.encode(types.BagReply.create({
                    item_bag: { items: ITEMS.map((item, index) => ({ id: item.id, uid: 70000 + index, count: index + 1 })) },
                })).finish() };
            },
        },
    }, async warehouse => {
        const detail = await warehouse.getBagDetail();
        const byId = new Map(detail.items.map(item => [item.id, item]));
        assert.equal(detail.totalKinds, ITEMS.length);
        for (const [index, expected] of ITEMS.entries()) {
            const item = byId.get(expected.id);
            assert.ok(item, `missing bag item ${expected.id}`);
            assert.equal(item.name, expected.name);
            assert.equal(item.itemType, expected.type);
            assert.equal(item.category, expected.category);
            assert.equal(item.image, imageFor(expected.id));
            assert.equal(item.uid, 70000 + index);
            assert.equal(item.count, index + 1);
        }
        assert.equal(byId.get(6011).sellable, false);
        assert.equal(requests, 1);
    });
});

test('illustrated fixture resolves fruit names and images before remapping ordinary purchase seed IDs', async () => {
    const calls = [];
    await withMockedService('illustrated', {
        'utils/proto': { types },
        'utils/utils': utilsFixture,
        'services/farm': { getAvailableSeeds: async () => [] },
        'utils/network': { sendMsgAsync: async (service, method, body) => {
            assert.equal(service, 'gamepb.illustratedpb.IllustratedService');
            const type = method === 'GetIllustratedListV2'
                ? types.GetIllustratedListV2Request.decode(body).type
                : types.GetIllustratedLevelListV2Request.decode(body).type;
            calls.push({ method, type });
            if (method === 'GetIllustratedListV2') {
                const list = [...CROPS].reverse().flatMap(crop => {
                    const id = type === 1 ? crop.fruitId : crop.goldenId;
                    return id ? [{ fruit_id: id, unlocked: true, progress: 1 }] : [];
                });
                return { body: types.GetIllustratedListV2Reply.encode(types.GetIllustratedListV2Reply.create({ list })).finish() };
            }
            assert.equal(method, 'GetIllustratedLevelListV2');
            return { body: types.GetIllustratedLevelListV2Reply.encode(types.GetIllustratedLevelListV2Reply.create({ level_list: [] })).finish() };
        } },
    }, async illustrated => {
        const snapshot = await illustrated.getIllustratedSnapshot();
        assert.equal(snapshot.crop.items.length, CROPS.length);
        assert.equal(snapshot.mutant.items.length, CROPS.filter(crop => crop.goldenId).length);
        for (const crop of CROPS) {
            const item = snapshot.crop.items.find(entry => entry.fruitId === crop.fruitId);
            assert.equal(item.name, crop.name);
            assert.equal(item.image, imageFor(crop.fruitId));
            assert.equal(item.seedId, crop.seedId);
            assert.equal(item.sort, crop.sort);
            if (crop.goldenId) {
                const golden = snapshot.mutant.items.find(entry => entry.fruitId === crop.goldenId);
                assert.equal(golden.name, `黄金·${crop.name}`);
                assert.equal(golden.image, imageFor(crop.goldenId));
                assert.equal(golden.group, 'gold');
                assert.equal(golden.sort, crop.sort);
            }
        }
        for (const book of [snapshot.crop, snapshot.mutant]) {
            assert.deepEqual(book.items.map(item => item.sort), book.items.map(item => item.sort).sort((a, b) => a - b));
        }
        assert.deepEqual(calls.map(call => call.type), [1, 1, 2, 2]);
    });
});

test('missing asset manifest covers added config rows with local PNGs and matching sha256', () => {
    const manifests = ['missing-assets-manifest.json', 'snow-village-gift-2026-12-25-assets-manifest.json']
        .map(file => JSON.parse(fs.readFileSync(path.join(imageRoot, file), 'utf8')));
    const eventManifest = manifests[1];
    const manifest = {
        records: manifests.flatMap(entry => entry.records || []),
        configuration: manifests[0].configuration,
    };
    assert.deepEqual(eventManifest.configuration.find(entry => entry.table === 'ItemInfo')?.addedIds, [1056]);
    assert.equal(eventManifest.activityContext.id, 1065);
    assert.equal(eventManifest.activityContext.name, '雪乡分享有礼');
    assert.equal(eventManifest.activityContext.items, '1056:1');
    assert.ok(Array.isArray(manifest.records));
    assert.ok(Array.isArray(manifest.configuration));
    const fileKeys = new Set();
    for (const record of manifest.records) {
        assert.ok(['ItemInfo', 'Plant'].includes(record.kind), `unexpected kind ${record.kind}`);
        assert.equal(record.file, `seed_images/${record.outputId}.png`);
        assert.ok(!fileKeys.has(record.file), `duplicate asset ${record.file}`);
        fileKeys.add(record.file);
        assert.equal(new URL(record.url).protocol, 'https:');
        assert.match(record.sha256, /^[a-f0-9]{64}$/);
        const image = fs.readFileSync(path.join(imageRoot, record.file));
        assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `invalid PNG ${record.file}`);
        assert.equal(crypto.createHash('sha256').update(image).digest('hex'), record.sha256, `sha256 mismatch ${record.file}`);
        assert.equal(image.readUInt32BE(16), record.width, `PNG width ${record.file}`);
        assert.equal(image.readUInt32BE(20), record.height, `PNG height ${record.file}`);
    }
    for (const item of ITEMS) {
        assert.ok(manifest.records.some(record => record.kind === 'ItemInfo' && record.outputId === item.id && record.name === item.name), `missing item provenance ${item.id}`);
    }
    for (const crop of CROPS) {
        for (const fruitId of [crop.fruitId, ...(crop.goldenId ? [crop.goldenId] : [])]) {
            const plant = config.getPlantByFruitId(fruitId);
            assert.ok(manifest.records.some(record => record.kind === 'Plant' && record.outputId === plant.id && record.name === plant.name), `missing plant provenance ${plant.id}`);
        }
    }
    for (const table of ['ItemInfo', 'Plant', 'Illustrated']) {
        const source = manifest.configuration.find(entry => entry.table === table);
        assert.ok(source, `missing configuration provenance ${table}`);
        assert.equal(new URL(source.url).protocol, 'https:');
        assert.match(source.sha256, /^[a-f0-9]{64}$/);
        assert.ok(Array.isArray(source.addedIds) && source.addedIds.length > 0);
        const rows = readConfig(table);
        for (const id of source.addedIds) {
            assert.equal(rows.filter(row => row.id === id).length, 1, `missing/duplicate source row ${table} ${id}`);
            if (table !== 'Illustrated') assert.ok(manifest.records.some(record => record.kind === table && record.outputId === id), `missing image provenance ${table} ${id}`);
        }
    }
});
