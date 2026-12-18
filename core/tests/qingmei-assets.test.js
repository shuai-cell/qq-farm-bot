const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../dist/config/gameConfig');

const ROOT = path.join(__dirname, '../src/gameConfig');
const IMAGE_ROOT = path.join(ROOT, 'seed_images_named');
const readConfig = name => JSON.parse(fs.readFileSync(path.join(ROOT, `${name}.json`), 'utf8'));

test('琼酿换万金活动黑布林资源闭合', () => {
    const items = readConfig('ItemInfo');
    const seed = items.find(item => item.id === 20017);
    const fruit = items.find(item => item.id === 40017);
    assert.deepEqual(
        { id: seed.id, type: seed.type, name: seed.name, asset_name: seed.asset_name, activity_id: seed.activity_id },
        { id: 20017, type: 5, name: '黑布林种子', asset_name: 'Crop_17', activity_id: 2026121702 },
    );
    assert.deepEqual(
        { id: fruit.id, type: fruit.type, name: fruit.name, asset_name: fruit.asset_name, cond_sells: fruit.cond_sells },
        { id: 40017, type: 6, name: '黑布林', asset_name: 'Crop_17', cond_sells: '1005:1' },
    );
    assert.equal(config.getItemById(1005).name, '金豆豆');
    assert.equal(items.filter(item => item.id === 20017).length, 1);
    assert.equal(items.filter(item => item.id === 40017).length, 1);
    assert.equal(config.getItemImageById(20017), '/game-config/seed_images_named/seed_images/20017.png');
    assert.equal(config.getItemImageById(40017), '/game-config/seed_images_named/seed_images/40017.png');
    assert.equal(config.getItemImageById(1005), '/game-config/seed_images_named/seed_images/1005.png');
    assert.ok(fs.existsSync(path.join(IMAGE_ROOT, 'seed_images/1005.png')));

    const plant = config.getPlantBySeedId(20017);
    assert.ok(plant);
    assert.deepEqual({ id: plant.id, name: plant.name, fruit: plant.fruit, seed_id: plant.seed_id, size: plant.size }, {
        id: 1020017, name: '黑布林', fruit: { id: 40017, count: 10 }, seed_id: 20017, size: null,
    });
    assert.equal(config.getPlantByFruitId(40017).id, 1020017);

    const illustrated = readConfig('Illustrated').find(row => row.param === 40017);
    assert.deepEqual(illustrated, {
        id: 4001701, type: '普通果实', hide: 0, illustrated_type: '普通图鉴', param: 40017, show_guarantee: null, sort: 20044,
    });
    assert.equal(config.getIllustratedTypeByParam(40017), '普通果实');
    assert.equal(config.getIllustratedSortByParam(40017), 20044);
});

test('琼酿资源 manifest 与本地 PNG 摘要一致', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(IMAGE_ROOT, 'qingmei-assets-manifest.json'), 'utf8'));
    assert.deepEqual(manifest.configuration.map(entry => entry.table), ['ItemInfo', 'Plant', 'Illustrated']);
    for (const record of manifest.records) {
        const image = fs.readFileSync(path.join(IMAGE_ROOT, record.file));
        assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal(crypto.createHash('sha256').update(image).digest('hex'), record.sha256);
        assert.equal(image.readUInt32BE(16), record.width);
        assert.equal(image.readUInt32BE(20), record.height);
    }
    assert.deepEqual(manifest.configuration.find(entry => entry.table === 'ItemInfo').addedIds, [20017, 40017]);
    assert.deepEqual(manifest.configuration.find(entry => entry.table === 'Plant').addedIds, [1020017]);
    assert.deepEqual(manifest.configuration.find(entry => entry.table === 'Illustrated').addedIds, [4001701]);
});
