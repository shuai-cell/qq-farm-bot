#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const TABLES = ['ItemInfo', 'Plant', 'Illustrated'];
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function parseArgs(argv) {
    const options = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') { options.help = true; continue; }
        if (!['--repo', '--manifest', '--baseline', '--official-config'].includes(arg)) throw new Error(`Unknown option: ${arg}`);
        const value = argv[++i];
        if (!value || value.startsWith('--')) throw new Error(`Missing value: ${arg}`);
        options[arg.slice(2)] = value;
    }
    if (!options.help && !options.manifest) throw new Error('--manifest is required');
    return options;
}

function locateRepo(explicit) {
    const roots = explicit ? [path.resolve(explicit)] : [process.cwd(), path.join(process.cwd(), 'qq-farm-bot')];
    for (const root of roots) {
        if (fs.existsSync(path.join(root, 'core', 'src', 'gameConfig', 'ItemInfo.json'))) return root;
    }
    throw new Error('Repository not found; pass --repo with the qq-farm-bot root');
}

function positiveId(value, label) {
    assert.ok(Number.isSafeInteger(value) && value > 0, `Invalid ID: ${label}`);
}

function httpsUrl(value, label) {
    assert.equal(typeof value, 'string', `Missing source URL: ${label}`);
    const url = new URL(value);
    assert.equal(url.protocol, 'https:', `Expected HTTPS: ${label}`);
    assert.ok(!url.username && !url.password, `URL contains credentials: ${label}`);
}

function checkedImagePath(root, relative) {
    assert.ok(typeof relative === 'string' && relative.length > 0 && !path.isAbsolute(relative), 'Expected relative image file');
    const resolved = path.resolve(root, relative);
    const local = path.relative(root, resolved);
    assert.ok(local && local !== '..' && !local.startsWith(`..${path.sep}`) && !path.isAbsolute(local), `Image path leaves manifest directory: ${relative}`);
    const actual = fs.realpathSync(resolved);
    const actualLocal = path.relative(fs.realpathSync(root), actual);
    assert.ok(actualLocal && actualLocal !== '..' && !actualLocal.startsWith(`..${path.sep}`) && !path.isAbsolute(actualLocal), `Image link leaves manifest directory: ${relative}`);
    assert.ok(fs.statSync(actual).isFile(), `Image is not a file: ${relative}`);
    return actual;
}

function loadTables(repo) {
    return new Map(TABLES.map(name => {
        const rows = readJson(path.join(repo, 'core', 'src', 'gameConfig', `${name}.json`));
        assert.ok(Array.isArray(rows), `Expected array: ${name}`);
        const index = new Map();
        for (const row of rows) {
            positiveId(row.id, `${name}.id`);
            assert.ok(!index.has(row.id), `Duplicate ${name} ID: ${row.id}`);
            index.set(row.id, row);
        }
        return [name, { rows, index }];
    }));
}

function verify(options) {
    const repo = locateRepo(options.repo);
    const manifestPath = path.resolve(repo, options.manifest);
    const imageRoot = path.dirname(manifestPath);
    const manifest = readJson(manifestPath);
    assert.ok(Array.isArray(manifest.records) && manifest.records.length > 0, 'Manifest has no image records');
    assert.ok(Array.isArray(manifest.configuration), 'Manifest configuration must be an array');
    const tables = loadTables(repo);
    const recordKeys = new Set();
    const files = new Set();
    const urls = new Set();
    const itemIndex = tables.get('ItemInfo').index;
    const plantIndex = tables.get('Plant').index;
    for (const record of manifest.records) {
        assert.ok(['ItemInfo', 'Plant'].includes(record.kind), `Unsupported image kind: ${record.kind}`);
        positiveId(record.outputId, 'record.outputId');
        const key = `${record.kind}:${record.outputId}`;
        assert.ok(!recordKeys.has(key), `Duplicate image record: ${key}`);
        recordKeys.add(key);
        const tableRow = tables.get(record.kind).index.get(record.outputId);
        assert.ok(tableRow, `Image has no config row: ${key}`);
        assert.equal(record.name, tableRow.name, `Name mismatch: ${key}`);
        const imageFile = checkedImagePath(imageRoot, record.file);
        const fileKey = process.platform === 'win32' ? imageFile.toLowerCase() : imageFile;
        assert.ok(!files.has(fileKey), `Duplicate image file: ${record.file}`);
        files.add(fileKey);
        httpsUrl(record.url, key);
        urls.add(record.url);
        assert.match(record.sha256 || '', /^[a-f0-9]{64}$/, `Invalid SHA-256: ${key}`);
        const bytes = fs.readFileSync(imageFile);
        assert.ok(bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE), `Invalid PNG: ${record.file}`);
        assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', `Missing PNG IHDR: ${record.file}`);
        assert.equal(bytes.readUInt32BE(8), 13, `Invalid PNG IHDR size: ${record.file}`);
        assert.ok(Number.isSafeInteger(record.width) && record.width > 0, `Invalid recorded width: ${key}`);
        assert.ok(Number.isSafeInteger(record.height) && record.height > 0, `Invalid recorded height: ${key}`);
        assert.equal(bytes.readUInt32BE(16), record.width, `Width mismatch: ${record.file}`);
        assert.equal(bytes.readUInt32BE(20), record.height, `Height mismatch: ${record.file}`);
        assert.equal(sha256(bytes), record.sha256, `SHA-256 mismatch: ${record.file}`);
    }
    const checkedTables = [];
    const seenTables = new Set();
    for (const source of manifest.configuration) {
        assert.ok(TABLES.includes(source.table), `Unsupported config table: ${source.table}`);
        assert.ok(!seenTables.has(source.table), `Duplicate source table: ${source.table}`);
        seenTables.add(source.table);
        httpsUrl(source.url, source.table);
        assert.match(source.sha256 || '', /^[a-f0-9]{64}$/, `Invalid config SHA-256: ${source.table}`);
        assert.ok(Array.isArray(source.addedIds), `Missing addedIds: ${source.table}`);
        assert.equal(new Set(source.addedIds).size, source.addedIds.length, `Duplicate addedIds: ${source.table}`);
        let officialIndex;
        if (options['official-config']) {
            const file = path.resolve(repo, options['official-config'], `${source.table}.json`);
            assert.equal(source.hashFormat, 'decoded-json-file', `Unsupported config hashFormat: ${source.table}`);
            const bytes = fs.readFileSync(file);
            assert.equal(sha256(bytes), source.sha256, `Official config SHA-256 mismatch: ${source.table}`);
            const rows = JSON.parse(bytes.toString('utf8'));
            assert.ok(Array.isArray(rows), `Expected official array: ${source.table}`);
            officialIndex = new Map(rows.map(row => [row.id, row]));
            assert.equal(officialIndex.size, rows.length, `Duplicate official IDs: ${source.table}`);
        }
        for (const id of source.addedIds) {
            positiveId(id, `${source.table}.addedIds`);
            const row = tables.get(source.table).index.get(id);
            assert.ok(row, `Missing added row: ${source.table}:${id}`);
            if (source.table !== 'Illustrated') assert.ok(recordKeys.has(`${source.table}:${id}`), `Missing image evidence: ${source.table}:${id}`);
            if (source.table === 'Plant') {
                assert.ok(itemIndex.has(row.fruit?.id), `Missing fruit reference: Plant:${id}`);
                if (row.seed_id != null) assert.ok(itemIndex.has(row.seed_id), `Missing seed reference: Plant:${id}`);
            }
            if (source.table === 'Illustrated') {
                assert.ok(itemIndex.has(row.param), `Missing illustrated item: ${id}`);
                assert.ok([...plantIndex.values()].some(plant => plant.fruit?.id === row.param), `Missing illustrated plant: ${id}`);
            }
            if (officialIndex) assert.deepEqual(row, officialIndex.get(id), `Official row mismatch: ${source.table}:${id}`);
        }
        checkedTables.push(source.table);
    }
    if (options.baseline) {
        for (const name of TABLES) {
            const before = readJson(path.resolve(repo, options.baseline, `${name}.json`));
            assert.ok(Array.isArray(before), `Expected baseline array: ${name}`);
            assert.deepEqual(tables.get(name).rows.slice(0, before.length), before, `Existing rows changed or reordered: ${name}`);
        }
    }
    return { ok: true, repo, manifest: manifestPath, images: files.size, uniqueSourceUrls: urls.size, checkedTables, baselineCompared: Boolean(options.baseline), officialCompared: Boolean(options['official-config']) };
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log('Usage: node verify-assets.cjs --manifest PATH [--repo DIR] [--baseline DIR] [--official-config DIR]\nRead-only verification of item/plant PNG evidence and added configuration rows.\n--baseline compares the unchanged original table prefix; --official-config checks decoded table hashes and added rows.');
        return;
    }
    console.log(JSON.stringify(verify(options), null, 2));
}

if (require.main === module) {
    try { main(); } catch (error) {
        console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
        process.exitCode = 1;
    }
}
module.exports = { parseArgs, verify };
