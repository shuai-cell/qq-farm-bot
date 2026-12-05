'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const configTools = require('./download-game-config');
const imageTools = require('./download-game-images');

const APP_ID = '1112386029';
const PACKAGE_PREFIX = `${APP_ID}_3_`;
const CONFIG_CONCURRENCY = 6;
const IMAGE_RETRIES = 2;
const IMAGE_SUCCESS = new Set(['downloaded', 'updated', 'replaced-invalid', 'skipped-identical']);

function printUsage() {
    console.log(`用法：
  node tools/inspect-cdn.js --list-tables
  node tools/inspect-cdn.js --table ItemInfo --id 41159,42990
  node tools/inspect-cdn.js --name 花椒
  node tools/inspect-cdn.js --path gui/texture/icon/example/spriteFrame
  node tools/inspect-cdn.js --table ItemInfo --id 41159 --download <输出文件>

选项：
  --source <已解包源码目录>  默认按 tsdk/tsdk.wasm 修改时间自动发现最新完整 QQEX 包
  --list-tables              列出 mainscene manifest 中的 config/* 表
  --table <表名>             配置表名，可与 --id 或 --name 合用
  --id <ID[,ID...]>          按 id 查询一个或多个记录
  --name <文本>              匹配 name、effect_name、title，精确匹配优先
  --path <Cocos资源路径>      解析 bundle、UUID 和官方 CDN 图片 URL
  --download <文件>          仅下载唯一匹配的一张 PNG 到指定文件`);
}

function parseArgs(argv) {
    const options = { source: null, listTables: false, table: null, ids: null, name: null, resourcePath: null, download: null, help: false };
    const valueOptions = new Map([
        ['--source', 'source'], ['--table', 'table'], ['--id', 'ids'], ['--name', 'name'], ['--path', 'resourcePath'], ['--download', 'download'],
    ]);
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--help' || arg === '-h') { options.help = true; continue; }
        if (arg === '--list-tables') { options.listTables = true; continue; }
        const key = valueOptions.get(arg);
        if (!key) throw new Error(`未知参数: ${arg}`);
        const value = argv[++index];
        if (!value || value.startsWith('--')) throw new Error(`${arg} 缺少参数`);
        options[key] = value;
    }
    if (options.ids !== null) {
        const values = options.ids.split(',').map(value => value.trim());
        if (values.length === 0 || values.some(value => !/^\d+$/.test(value) || Number(value) <= 0 || !Number.isSafeInteger(Number(value)))) {
            throw new Error('--id 需要一个或多个正整数，以逗号分隔');
        }
        options.ids = [...new Set(values.map(Number))];
    }
    if (options.download) options.download = path.resolve(options.download);
    if (options.source) options.source = path.resolve(options.source);
    if (options.listTables && (options.table || options.ids || options.name || options.resourcePath || options.download)) {
        throw new Error('--list-tables 不能与查询或下载选项同时使用');
    }
    if (options.ids && !options.table) throw new Error('--id 必须与 --table 同用');
    if (options.resourcePath && (options.table || options.ids || options.name)) throw new Error('--path 作为独立查询使用');
    if (options.table && !options.ids && !options.name) throw new Error('--table 需与 --id 或 --name 同用');
    if (!options.help && !options.listTables && !options.table && !options.name && !options.resourcePath) {
        throw new Error('请指定 --list-tables、--table/--id、--name 或 --path');
    }
    return options;
}

function findMiniappSourceRoot(qqexRoot = path.join(process.env.APPDATA || '', 'QQEX')) {
    const direct = path.join(qqexRoot, 'miniapp', 'temps', 'miniapp_src');
    if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) return direct;
    const queue = [qqexRoot];
    while (queue.length) {
        const current = queue.shift();
        let entries;
        try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const child = path.join(current, entry.name);
            if (entry.name === 'miniapp_src' && /[\\/]miniapp[\\/]temps[\\/]miniapp_src$/i.test(child)) return child;
            queue.push(child);
        }
    }
    throw new Error(`QQEX 下未找到 miniapp\\temps\\miniapp_src: ${qqexRoot}`);
}

function isCompletePackage(packagePath) {
    const required = [
        ['game.js', 'file'], ['game.json', 'file'], [path.join('tsdk', 'tsdk.wasm'), 'file'], ['assets', 'directory'],
    ];
    return required.every(([relative, type]) => {
        try {
            const stat = fs.statSync(path.join(packagePath, relative));
            return type === 'file' ? stat.isFile() : stat.isDirectory();
        } catch { return false; }
    });
}

function findLatestCompleteSource({ sourceRoot, qqexRoot } = {}) {
    const root = sourceRoot || findMiniappSourceRoot(qqexRoot);
    const candidates = fs.readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && entry.name.startsWith(PACKAGE_PREFIX))
        .map(entry => path.join(root, entry.name))
        .filter(isCompletePackage)
        .map(packagePath => {
            const wasmPath = path.join(packagePath, 'tsdk', 'tsdk.wasm');
            const stat = fs.statSync(wasmPath);
            return { path: packagePath, wasmPath, wasmMtimeMs: stat.mtimeMs, wasmBytes: stat.size };
        })
        .sort((left, right) => right.wasmMtimeMs - left.wasmMtimeMs);
    if (candidates.length === 0) throw new Error(`未找到包含 game.js、game.json、tsdk\\tsdk.wasm、assets 的完整 ${PACKAGE_PREFIX}* 包: ${root}`);
    return { ...candidates[0], sourceRoot: root, selection: 'latest-complete-by-tsdk-mtime' };
}

function copySettingsToTemp(sourcePath) {
    const sourceSettingsDir = path.join(sourcePath, 'src');
    let names;
    try {
        names = fs.readdirSync(sourceSettingsDir).filter(name => /^settings(?:\.[^.]+)?\.json$/i.test(name)).sort();
    } catch (error) {
        throw new Error(`读取 settings 文件名失败: ${sourceSettingsDir}: ${error.message}`);
    }
    if (names.length === 0) throw new Error(`源码目录没有 src/settings*.json: ${sourceSettingsDir}`);
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-inspect-cdn-'));
    const snapshotSource = path.join(tempRoot, 'source');
    const snapshotSettingsDir = path.join(snapshotSource, 'src');
    fs.mkdirSync(snapshotSettingsDir, { recursive: true });
    for (const name of names) fs.copyFileSync(path.join(sourceSettingsDir, name), path.join(snapshotSettingsDir, name));
    return { tempRoot, snapshotSource, copiedSettings: names.map(name => path.join(snapshotSettingsDir, name)), cacheDir: path.join(tempRoot, 'config-cache') };
}

function tableName(resource) {
    return resource.path.split('/').filter(Boolean).at(-1) || resource.name;
}

function selectTable(resources, name) {
    const key = String(name).toLowerCase();
    const matches = resources.filter(resource => tableName(resource).toLowerCase() === key || resource.name.toLowerCase() === key);
    if (matches.length === 0) throw new Error(`配置表不存在: ${name}`);
    if (matches.length > 1) throw new Error(`配置表名称不唯一: ${name}; paths=${matches.map(item => item.path).join(', ')}`);
    return matches[0];
}

function rowsFromConfig(data) {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object') return Object.values(data).filter(value => value && typeof value === 'object');
    return [];
}

function nameMatchRank(row, query) {
    const needle = String(query).trim().toLocaleLowerCase();
    return ['name', 'effect_name', 'title'].some(field => typeof row?.[field] === 'string' && row[field].toLocaleLowerCase() === needle) ? 0 : 1;
}

function findNameMatches(rows, query) {
    const needle = String(query).trim().toLocaleLowerCase();
    if (!needle) throw new Error('--name 不能为空');
    const fields = ['name', 'effect_name', 'title'];
    const matches = rows.map(row => {
        const values = fields.map(field => row?.[field]).filter(value => typeof value === 'string');
        const exact = values.some(value => value.toLocaleLowerCase() === needle);
        const partial = values.some(value => value.toLocaleLowerCase().includes(needle));
        return { row, exact, partial };
    }).filter(item => item.exact || item.partial);
    return matches.sort((left, right) => Number(right.exact) - Number(left.exact)).map(item => item.row);
}

function findIdMatches(rows, ids) {
    const byId = new Map(rows.filter(row => Number.isSafeInteger(row?.id)).map(row => [row.id, row]));
    return { rows: ids.map(id => byId.get(id)).filter(Boolean), missingIds: ids.filter(id => !byId.has(id)) };
}

function getResourceMapping(record) {
    if (!record) return null;
    return {
        status: record.status,
        field: record.mapping?.field,
        value: record.mapping?.value,
        manifestPath: record.manifestPath || record.mapping?.manifestPath,
        bundle: record.declaringBundle || record.ownerBundle,
        bundleVersion: record.declaringBundleVersion || record.ownerBundleVersion,
        uuid: record.uuid,
        hash: record.hash,
        url: record.url,
        error: record.error,
    };
}

async function withMutedLogs(callback) {
    const log = console.log;
    const error = console.error;
    console.log = () => {};
    console.error = () => {};
    try { return await callback(); } finally { console.log = log; console.error = error; }
}

async function loadTableData(resource, settings, cacheDir, configApi = configTools) {
    const payload = await configApi.downloadJson(resource.url, configApi.MAX_ASSET_BYTES);
    const textAsset = configApi.extractTextAsset(payload, resource.assetName);
    const data = configApi.decodeConfig(textAsset.text, resource.path);
    fs.mkdirSync(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, `${resource.bundleName}-${tableName(resource)}.json`);
    fs.writeFileSync(cachePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    return { data, cachePath };
}

async function loadImageContext(snapshotSource, imageApi = imageTools) {
    const settings = imageApi.readSettings(snapshotSource);
    const manifests = await withMutedLogs(() => imageApi.loadManifests(settings, IMAGE_RETRIES));
    return { settings, manifests, pathIndex: imageApi.buildPathIndex(manifests) };
}

async function buildRecordImages(recordsByTable, snapshotSource, cacheDir, imageApi = imageTools, configApi = configTools) {
    const relevant = [...recordsByTable.entries()].filter(([name]) => ['iteminfo', 'plant'].includes(name.toLowerCase()));
    if (relevant.length === 0) return new Map();
    const context = await loadImageContext(snapshotSource, imageApi);
    const itemRows = recordsByTable.get('ItemInfo') || recordsByTable.get('iteminfo') || [];
    let plantRows = recordsByTable.get('Plant') || recordsByTable.get('plant') || [];
    let allItemRows = itemRows;
    if (plantRows.length > 0 && itemRows.length === 0) {
        const resource = selectTable(recordsByTable.resources, 'ItemInfo');
        allItemRows = rowsFromConfig((await loadTableData(resource, recordsByTable.settings, cacheDir, configApi)).data);
    }
    const itemById = new Map(allItemRows.filter(row => Number.isSafeInteger(row?.id)).map((item, index) => [item.id, { item, index }]));
    const itemInput = { value: itemRows, filePath: 'official-config/ItemInfo.json', sha256: '' };
    const plantInput = { value: plantRows, filePath: 'official-config/Plant.json', sha256: '' };
    const mapped = imageApi.mapAll({ itemInput, plantInput, itemById }, context.pathIndex, context.manifests, context.settings);
    const byKey = new Map();
    for (const record of mapped) byKey.set(`${String(record.kind).toLowerCase()}:${record.outputId}`, getResourceMapping(record));
    return byKey;
}

async function mapDirectPath(resourcePath, snapshotSource, imageApi = imageTools) {
    const context = await loadImageContext(snapshotSource, imageApi);
    const mode = resourcePath.endsWith('/spriteFrame') ? 'icon' : 'asset';
    const record = imageApi.createMappingRecord('Resource', 1, 0, {
        mode, field: 'path', value: resourcePath, manifestPath: resourcePath, bundleName: '',
    }, context.pathIndex, context.manifests, context.settings);
    return { record, context };
}

async function downloadSingleImage(record, destination, tempRoot, imageApi = imageTools) {
    if (!record || record.status !== 'mapped' || !record.url) throw new Error('所选记录没有唯一可解析的 PNG 图片 URL');
    const tempOutput = path.join(tempRoot, 'image-download');
    await withMutedLogs(() => imageApi.downloadImages([record], { output: tempOutput, concurrency: 1, retries: IMAGE_RETRIES }));
    if (!IMAGE_SUCCESS.has(record.status) || !record.outputPath || !fs.existsSync(record.outputPath)) {
        throw new Error(`单张图片下载失败: ${record.error?.message || record.status}`);
    }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const staging = `${destination}.${process.pid}.tmp`;
    try {
        fs.copyFileSync(record.outputPath, staging);
        fs.renameSync(staging, destination);
    } finally {
        try { if (fs.existsSync(staging)) fs.unlinkSync(staging); } catch {}
    }
    return destination;
}

async function inspect(options, dependencies = {}) {
    const configApi = dependencies.configApi || configTools;
    const imageApi = dependencies.imageApi || imageTools;
    const selectedSource = options.source
        ? { path: options.source, selection: 'explicit-source', wasmPath: path.join(options.source, 'tsdk', 'tsdk.wasm') }
        : findLatestCompleteSource(dependencies.discovery || {});
    const snapshot = copySettingsToTemp(selectedSource.path);
    const settings = configApi.readSettings(snapshot.snapshotSource);
    const manifestUrl = new URL(`remote/${configApi.BUNDLE_NAME}/config.${settings.bundleVersion}.json`, settings.server).href;
    const base = {
        source: {
            path: selectedSource.path,
            selection: selectedSource.selection,
            wasmPath: selectedSource.wasmPath,
            wasmMtime: Number.isFinite(selectedSource.wasmMtimeMs) ? new Date(selectedSource.wasmMtimeMs).toISOString() : null,
            wasmBytes: selectedSource.wasmBytes ?? null,
            copiedSettings: snapshot.copiedSettings,
            snapshotSource: snapshot.snapshotSource,
        },
        settings: {
            file: settings.filePath,
            server: settings.server,
            bundle: configApi.BUNDLE_NAME,
            bundleVersion: settings.bundleVersion,
            manifestUrl,
        },
        cacheDir: snapshot.cacheDir,
    };
    const manifest = await configApi.downloadJson(manifestUrl, configApi.MAX_MANIFEST_BYTES);
    const resources = configApi.resolveResources(manifest, settings.server, configApi.BUNDLE_NAME, settings.bundleVersion);
    if (options.listTables) {
        return { ...base, tableCount: resources.length, tables: resources.map(resource => ({ name: tableName(resource), path: resource.path, bundle: resource.bundleName, bundleVersion: resource.bundleVersion, configUrl: resource.url })) };
    }
    if (options.resourcePath) {
        const { record } = await mapDirectPath(options.resourcePath, snapshot.snapshotSource, imageApi);
        const result = { path: options.resourcePath, resource: getResourceMapping(record) };
        if (options.download) result.downloadedTo = await downloadSingleImage(record, options.download, snapshot.tempRoot, imageApi);
        return { ...base, results: [result] };
    }
    const selectedResources = options.table ? [selectTable(resources, options.table)] : resources;
    const tableData = new Map();
    await configApi.mapWithConcurrency(selectedResources, CONFIG_CONCURRENCY, async resource => {
        const loaded = await loadTableData(resource, settings, snapshot.cacheDir, configApi);
        const rows = rowsFromConfig(loaded.data);
        let selectedRows = rows;
        if (options.ids) selectedRows = findIdMatches(rows, options.ids).rows;
        if (options.name) selectedRows = findNameMatches(selectedRows, options.name);
        tableData.set(tableName(resource), { resource, rows: selectedRows, loadedRows: rows, cachePath: loaded.cachePath });
    });
    const recordRowsByTable = new Map([...tableData.entries()].map(([name, value]) => [name, value.rows]));
    recordRowsByTable.resources = resources;
    recordRowsByTable.settings = settings;
    const imageMap = await buildRecordImages(recordRowsByTable, snapshot.snapshotSource, snapshot.cacheDir, imageApi, configApi);
    const results = [];
    for (const [name, value] of tableData) {
        const records = options.name ? findNameMatches(value.rows, options.name) : value.rows;
        for (const record of records) {
            const image = imageMap.get(`${name.toLowerCase()}:${record.id}`) || null;
            results.push({ table: name, id: record.id ?? null, record, image, cacheFile: value.cachePath });
        }
    }
    if (options.name) {
        results.sort((left, right) => nameMatchRank(left.record, options.name) - nameMatchRank(right.record, options.name)
            || left.table.localeCompare(right.table, 'en') || Number(left.id || 0) - Number(right.id || 0));
    }
    const presentIds = new Set([...tableData.values()].flatMap(value => value.loadedRows.map(row => row?.id)));
    const missingIds = options.ids
        ? options.ids.filter(id => !presentIds.has(id))
        : [];
    if (options.download) {
        if (results.length !== 1) throw new Error(`--download 要求恰好命中一条记录；实际命中 ${results.length}`);
        const record = results[0];
        if (!record.image?.url) throw new Error('命中记录没有可解析的官方图片 URL');
        const rawImageRecord = { kind: record.table, outputId: record.id, status: 'mapped', url: record.image.url };
        record.downloadedTo = await downloadSingleImage(rawImageRecord, options.download, snapshot.tempRoot, imageApi);
    }
    return { ...base, tableCount: resources.length, resultCount: results.length, missingIds, results };
}

async function main(argv = process.argv.slice(2), dependencies = {}) {
    const options = parseArgs(argv);
    if (options.help) { printUsage(); return; }
    const result = await inspect(options, dependencies);
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch(error => {
        console.error(JSON.stringify({ error: error.message }, null, 2));
        process.exitCode = 1;
    });
}

module.exports = {
    APP_ID,
    PACKAGE_PREFIX,
    parseArgs,
    findMiniappSourceRoot,
    isCompletePackage,
    findLatestCompleteSource,
    copySettingsToTemp,
    tableName,
    selectTable,
    rowsFromConfig,
    findNameMatches,
    findIdMatches,
    getResourceMapping,
    loadTableData,
    inspect,
    main,
};
