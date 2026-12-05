/*
 * Offline rabbit-only inspection of a protocol-captures binary session.
 * Run from the repository root:
 * pnpm -C core exec tsx ../tools/rabbit-binary-session-analysis.js <capture-dir>
 * Reads only manifest.jsonl and the top-level frame files it lists. No network.
 * Output is allowlisted: account labels SELF/FRIEND, instance label ITEM_UID.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const pb = coreRequire('protobufjs');
const wasm = require('../core/src/utils/crypto-wasm.ts');
const captureDir = path.resolve(process.argv[2] || '');

function wire(buffer) {
    const reader = pb.Reader.create(buffer);
    const result = [];
    while (reader.pos < reader.len) {
        const tag = reader.uint32();
        const n = tag >>> 3;
        const w = tag & 7;
        if (!n) throw new Error('Invalid protobuf field number');
        if (w === 0) result.push({ n, w, v: reader.uint64().toString() });
        else if (w === 2) result.push({ n, w, v: Buffer.from(reader.bytes()) });
        else reader.skipType(w);
    }
    return result;
}
const scalar = (entries, n) => entries.find(f => f.n === n && f.w === 0)?.v;
const chunks = (entries, n) => entries.filter(f => f.n === n && f.w === 2).map(f => f.v);
const one = (entries, n) => chunks(entries, n)[0];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const frame = row => `N#${row.record.sequence}`;
const output = value => console.log(JSON.stringify(value));
function packedIds(entries, n) {
    const result = entries.filter(f => f.n === n && f.w === 0).map(f => f.v);
    for (const chunk of chunks(entries, n)) {
        const reader = pb.Reader.create(chunk);
        while (reader.pos < reader.len) result.push(reader.uint64().toString());
    }
    return result;
}
function item(buffer) {
    const f = wire(buffer);
    return { id: scalar(f, 1), count: scalar(f, 2), ...(scalar(f, 6) === undefined ? {} : { uid: 'ITEM_UID' }) };
}
function reward(buffer) {
    const f = wire(buffer);
    return { item_id: scalar(f, 1), rewards: chunks(f, 2).map(item) };
}
function localTime(ms) {
    return new Date(ms + 8 * 3600000).toISOString().replace('Z', '+08:00');
}

async function main() {
    if (!process.argv[2]) throw new Error('Usage: rabbit-binary-session-analysis.js <capture-dir>');
    const manifestBytes = fs.readFileSync(path.join(captureDir, 'manifest.jsonl'));
    const records = manifestBytes.toString('utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
    const names = new Set();
    const sequences = new Set();
    const sizeMismatches = [];
    const directionMismatches = [];
    let totalBytes = 0;
    const protoDir = path.resolve(__dirname, '../core/src/proto');
    const root = await new pb.Root().load(fs.readdirSync(protoDir).filter(n => n.endsWith('.proto')).map(n => path.join(protoDir, n)), { keepCase: true });
    const gate = root.lookupType('gatepb.Message');
    const eventType = root.lookupType('gatepb.EventMessage');
    const rows = [];
    for (const record of records) {
        if (!/^\d{6}-(send|recv)\.bin$/.test(record.file) || sequences.has(record.sequence) || names.has(record.file)) {
            throw new Error('Manifest contains an invalid or duplicate frame reference');
        }
        sequences.add(record.sequence);
        names.add(record.file);
        const bytes = fs.readFileSync(path.join(captureDir, record.file));
        totalBytes += bytes.length;
        if (bytes.length !== record.size) sizeMismatches.push(`N#${record.sequence}`);
        const expected = record.file.endsWith('-send.bin') ? 'client_to_server' : 'server_to_client';
        if (record.direction !== expected || Number(record.file.slice(0, 6)) !== record.sequence) directionMismatches.push(`N#${record.sequence}`);
        // Gate tail fields and Login request bodies are never inspected or output.
        const message = gate.decode(bytes);
        const meta = message.meta || {};
        rows.push({ record, retained: bytes.length, type: Number(meta.message_type), service: String(meta.service_name || ''), method: String(meta.method_name || ''), seq: String(meta.client_seq ?? ''), error: Number(meta.error_code || 0), message, body: Buffer.from(message.body || []) });
    }
    const unlistedFrames = fs.readdirSync(captureDir).filter(n => /^\d{6}-(send|recv)\.bin$/.test(n) && !names.has(n));
    // Read only the numeric gid path LoginReply.field1.BasicInfo.field1.
    // Do not decode BasicInfo strings, extra_info, LoginRequest, or handshake files.
    const login = rows.find(r => r.type === 2 && r.service === 'gamepb.userpb.UserService' && ['Login', 'PlayerLogin'].includes(r.method) && !r.error);
    const basic = login && one(wire(login.body), 1);
    const selfId = basic && scalar(wire(basic), 1);
    if (!selfId) throw new Error('A successful LoginReply with a numeric SELF anchor is required');
    const label = id => id === selfId || id === '0' ? 'SELF' : 'FRIEND';
    const event = buffer => {
        const f = wire(buffer);
        const timestamp = scalar(f, 3);
        const field4 = scalar(f, 4);
        return { item_id: scalar(f, 1), visitor_gid: label(scalar(f, 2)), timestamp, ...(field4 === undefined ? {} : { field_4: field4, delta_seconds: timestamp === undefined ? undefined : String(BigInt(field4) - BigInt(timestamp)) }), fields: f.map(x => ({ field: x.n, wire: x.w })) };
    };
    const key = row => `${row.record.connection_id}|${row.seq}|${row.service}|${row.method}`;
    const requests = new Map();
    const pairs = new Map();
    for (const row of rows) {
        if (row.type === 1) {
            if (requests.has(key(row))) throw new Error(`Duplicate RPC request at ${frame(row)}`);
            requests.set(key(row), row);
        } else if (row.type === 2 && requests.has(key(row))) {
            const request = requests.get(key(row));
            pairs.set(row, request);
            pairs.set(request, row);
        }
    }
    const relevant = new Set(['gamepb.itempb.ItemService.Use', 'gamepb.plantpb.PlantService.Farming', 'gamepb.plantpb.PlantService.AllLands', 'gamepb.visitpb.VisitService.Enter']);
    const hostByRequest = new Map();
    const rabbitUse = new Set();
    const state = new Map();
    output({ session: path.basename(captureDir), namespace: 'N#', frames: rows.length, connections: [...new Set(records.map(r => r.connection_id))], send: records.filter(r => r.direction === 'client_to_server').length, recv: records.filter(r => r.direction === 'server_to_client').length, totalBytes, start: localTime(Math.min(...records.map(r => r.timestamp_ms))), end: localTime(Math.max(...records.map(r => r.timestamp_ms))), manifestSha256: sha(manifestBytes), sizeMismatches, directionMismatches, unlistedFrames, selfAnchor: frame(login) });
    for (const row of rows) {
        let eventName;
        let body = row.body;
        if (row.type === 3) {
            const e = eventType.decode(body);
            eventName = String(e.message_type || '');
            if (eventName !== 'gamepb.plantpb.FarmSocialEventsNotify') continue;
            body = Buffer.from(e.body || []);
        } else if (!relevant.has(`${row.service}.${row.method}`)) continue;
        if (row.type === 1 && body.length) body = await wasm.decryptBuffer(body);
        const f = wire(body);
        const pair = pairs.get(row);
        const out = { frame: frame(row), time: localTime(row.record.timestamp_ms), connection: row.record.connection_id, direction: row.type === 1 ? 'SEND' : row.type === 2 ? 'RECV' : 'NOTIFY', service: eventName || row.service, method: eventName ? undefined : row.method, seq: eventName ? undefined : row.seq, pair: pair && frame(pair), size: row.record.size, retained: row.retained, errorCode: eventName ? undefined : row.error };
        if (eventName) {
            const host = scalar(f, 2);
            out.host_gid = label(host);
            out.events = chunks(f, 1).map(event);
            out.sameHostAs = state.get(host)?.frame;
            state.set(host, { frame: frame(row), rabbitCount: out.events.filter(e => e.item_id === '6011').length });
        } else if (row.method === 'Use') {
            if (row.type === 1) {
                const used = one(f, 1);
                const target = one(f, 2);
                const usedItem = used && item(used);
                if (usedItem?.id !== '6011') continue;
                rabbitUse.add(row);
                out.item = usedItem;
                const t = target ? wire(target) : [];
                const host = scalar(t, 1);
                out.target = { host_gid: label(host), land_ids: packedIds(t, 2), use_config_id: scalar(t, 3) };
                out.lastObservedTargetState = state.get(host);
                hostByRequest.set(row, host);
            } else {
                if (!rabbitUse.has(pair)) continue;
                out.used_items = chunks(f, 1).map(item);
                out.social_reward = chunks(f, 6).map(reward);
                // The upper-limit message is an exact non-private allowlisted constant.
                if (row.error === 1033011 && row.message.meta.error_message === '互动道具同时存在数量已达上限') out.errorMessage = '互动道具同时存在数量已达上限';
            }
        } else if (row.method === 'Farming') {
            if (row.type === 1) {
                const host = scalar(f, 2);
                hostByRequest.set(row, host);
                out.host_gid = label(host);
                out.landCount = packedIds(f, 1).length;
                out.field_3 = scalar(f, 3);
                out.field_4 = scalar(f, 4);
                out.social_event_item_ids = packedIds(f, 5);
            } else {
                out.landCount = chunks(f, 1).length;
                out.resultCount = chunks(f, 3).length;
                out.social_event_rewards = chunks(f, 4).map(reward);
            }
        } else if (row.method === 'AllLands') {
            if (row.type === 1) {
                const host = scalar(f, 1) || '0';
                hostByRequest.set(row, host === '0' ? selfId : host);
                out.host_gid = label(host);
            } else {
                const host = hostByRequest.get(pair);
                out.host_gid = host ? label(host) : undefined;
                out.landCount = chunks(f, 1).length;
                out.events = chunks(f, 3).map(event);
                if (host) {
                    out.sameHostAs = state.get(host)?.frame;
                    state.set(host, { frame: frame(row), rabbitCount: out.events.filter(e => e.item_id === '6011').length });
                }
            }
        } else if (row.method === 'Enter') {
            if (row.type === 1) out.host_gid = label(scalar(f, 1));
            else out.landCount = chunks(f, 2).length;
        }
        output(out);
    }
    if (sizeMismatches.length || directionMismatches.length || unlistedFrames.length) process.exitCode = 1;
}
main().catch(() => {
    // Do not echo decoder exceptions that could contain captured private values.
    console.error('Rabbit binary analysis failed; inspect the local inputs without publishing raw data.');
    process.exitCode = 1;
}).finally(() => wasm.destroyWasm());
