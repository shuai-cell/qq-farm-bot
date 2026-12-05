'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const inspector = require('../../tools/inspect-cdn');
const configTools = require('../../tools/download-game-config');

function createPackage(root, name, wasmMtime, complete = true) {
    const packagePath = path.join(root, name);
    fs.mkdirSync(packagePath, { recursive: true });
    fs.writeFileSync(path.join(packagePath, 'game.js'), 'fixture');
    fs.writeFileSync(path.join(packagePath, 'game.json'), '{}');
    if (complete) fs.mkdirSync(path.join(packagePath, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(packagePath, 'tsdk'), { recursive: true });
    const wasm = path.join(packagePath, 'tsdk', 'tsdk.wasm');
    fs.writeFileSync(wasm, 'fixture-wasm');
    fs.utimesSync(wasm, wasmMtime, wasmMtime);
    return packagePath;
}

function createSettingsSource(root) {
    const source = path.join(root, 'source');
    const src = path.join(source, 'src');
    fs.mkdirSync(src, { recursive: true });
    const settings = {
        assets: {
            server: 'https://cdn.example.invalid/release/',
            remoteBundles: ['mainscene'],
            bundleVers: { mainscene: 'abc12' },
        },
    };
    fs.writeFileSync(path.join(src, 'settings.fixture.json'), JSON.stringify(settings));
    return source;
}

test('parseArgs supports table, multiple IDs, name, path and single-image output', () => {
    const options = inspector.parseArgs(['--table', 'ItemInfo', '--id', '41159,42990,41159']);
    assert.equal(options.table, 'ItemInfo');
    assert.deepEqual(options.ids, [41159, 42990]);
    assert.throws(() => inspector.parseArgs(['--id', '0', '--table', 'ItemInfo']), /正整数/);
    assert.throws(() => inspector.parseArgs(['--id', '1']), /必须与 --table/);
    assert.throws(() => inspector.parseArgs(['--table', 'ItemInfo']), /需与 --id 或 --name/);
    assert.throws(() => inspector.parseArgs(['--path', 'foo', '--name', 'bar']), /独立查询/);
});

test('latest package discovery requires full structure and chooses newest WASM mtime', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cdn-inspector-discovery-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    createPackage(root, '1112386029_3_older', new Date('2026-12-01T00:00:00Z'));
    const latest = createPackage(root, '1112386029_3_latest', new Date('2026-12-05T00:00:00Z'));
    createPackage(root, '1112386029_3_incomplete', new Date('2026-12-06T00:00:00Z'), false);
    createPackage(root, 'other_3_not-farm', new Date('2026-12-07T00:00:00Z'));
    const found = inspector.findLatestCompleteSource({ sourceRoot: root });
    assert.equal(found.path, latest);
    assert.equal(found.selection, 'latest-complete-by-tsdk-mtime');
    assert.equal(found.wasmBytes, Buffer.byteLength('fixture-wasm'));
});

test('default QQEX source root follows miniapp/temps/miniapp_src', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cdn-inspector-qqex-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const expected = path.join(root, 'miniapp', 'temps', 'miniapp_src');
    fs.mkdirSync(expected, { recursive: true });
    assert.equal(inspector.findMiniappSourceRoot(root), expected);
});

test('settings are copied to a temp snapshot before the reusable parser reads them', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cdn-inspector-settings-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const source = createSettingsSource(root);
    const original = path.join(source, 'src', 'settings.fixture.json');
    const snapshot = inspector.copySettingsToTemp(source);
    t.after(() => fs.rmSync(snapshot.tempRoot, { recursive: true, force: true }));
    assert.notEqual(snapshot.snapshotSource, source);
    assert.equal(snapshot.copiedSettings.length, 1);
    assert.deepEqual(fs.readFileSync(snapshot.copiedSettings[0]), fs.readFileSync(original));
    const parsed = configTools.readSettings(snapshot.snapshotSource);
    assert.equal(parsed.server, 'https://cdn.example.invalid/release/');
    assert.equal(parsed.bundleVersion, 'abc12');
    assert.equal(parsed.filePath, snapshot.copiedSettings[0]);
});

test('record selection prioritizes exact name and reports missing IDs', () => {
    const rows = [
        { id: 1, name: '黄金·花椒' },
        { id: 2, name: '花椒' },
        { id: 3, effect_name: '花椒变异' },
        { id: 4, title: '新手任务' },
    ];
    assert.deepEqual(inspector.findNameMatches(rows, '花椒').map(row => row.id), [2, 1, 3]);
    assert.deepEqual(inspector.findIdMatches(rows, [2, 99]), { rows: [rows[1]], missingIds: [99] });
});

test('table lookup is case-insensitive and resource mappings retain image evidence', () => {
    const resources = [
        { name: 'ItemInfo', path: 'config/ItemInfo', bundleName: 'mainscene' },
        { name: 'Plant', path: 'config/Plant', bundleName: 'mainscene' },
    ];
    assert.equal(inspector.selectTable(resources, 'iteminfo'), resources[0]);
    assert.throws(() => inspector.selectTable(resources, 'unknown'), /不存在/);
    assert.deepEqual(inspector.getResourceMapping({
        status: 'mapped', mapping: { field: 'asset_name', value: 'Crop_1159', manifestPath: 'model/v4/Crop_1159_Seed' },
        declaringBundle: 'plant', declaringBundleVersion: '3d517', uuid: 'uuid', hash: 'abc12', url: 'https://cdn.example.invalid/a.png',
    }), {
        status: 'mapped', field: 'asset_name', value: 'Crop_1159', manifestPath: 'model/v4/Crop_1159_Seed',
        bundle: 'plant', bundleVersion: '3d517', uuid: 'uuid', hash: 'abc12', url: 'https://cdn.example.invalid/a.png', error: undefined,
    });
});

test('inspect queries tables and attaches image URLs using offline dependency fixtures', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cdn-inspector-offline-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const source = createSettingsSource(root);
    const row = { id: 41159, name: '花椒', type: 6, asset_name: 'Crop_1159' };
    const resource = {
        name: 'ItemInfo', assetName: 'ItemInfo', path: 'config/ItemInfo', bundleName: 'mainscene',
        bundleVersion: 'abc12', url: 'https://cdn.example.invalid/iteminfo.json', selected: null,
    };
    const fakeConfig = {
        ...configTools,
        downloadJson: async url => url.endsWith('/config.abc12.json') ? { fixture: 'manifest' } : { text: JSON.stringify([row]) },
        resolveResources: () => [resource],
        extractTextAsset: payload => ({ text: payload.text }),
        decodeConfig: text => JSON.parse(text),
    };
    const fakeImages = {
        readSettings: () => ({ server: 'https://cdn.example.invalid/release/', remoteBundles: [{ name: 'plant', version: '3d517' }] }),
        loadManifests: async () => new Map([['plant', { name: 'plant', version: '3d517' }]]),
        buildPathIndex: () => new Map(),
        mapAll: ({ itemInput }) => itemInput.value.map(item => ({
            kind: 'ItemInfo', outputId: item.id, status: 'mapped',
            mapping: { field: 'asset_name', value: item.asset_name, manifestPath: 'model/v4/Crop_1159_Seed' },
            declaringBundle: 'plant', declaringBundleVersion: '3d517', uuid: 'fixture-uuid', hash: '12345',
            url: 'https://cdn.example.invalid/release/remote/plant/native/fixture.png',
        })),
    };
    const options = inspector.parseArgs(['--source', source, '--table', 'ItemInfo', '--id', '41159']);
    const result = await inspector.inspect(options, { configApi: fakeConfig, imageApi: fakeImages });
    assert.equal(result.resultCount, 1);
    assert.equal(result.results[0].record.name, '花椒');
    assert.equal(result.results[0].image.bundle, 'plant');
    assert.equal(result.results[0].image.manifestPath, 'model/v4/Crop_1159_Seed');
    assert.equal(result.results[0].image.url, 'https://cdn.example.invalid/release/remote/plant/native/fixture.png');
    assert.ok(result.cacheDir.startsWith(os.tmpdir()));
    t.after(() => fs.rmSync(path.dirname(result.cacheDir), { recursive: true, force: true }));
});

test('configuration downloader is importable without executing its CLI', () => {
    assert.equal(configTools.BUNDLE_NAME, 'mainscene');
    assert.equal(typeof configTools.resolveResources, 'function');
    assert.equal(typeof configTools.extractTextAsset, 'function');
    assert.equal(typeof configTools.decodeConfig, 'function');
});
