/* Read-only Helper v2 capture analyzer for activity and related farm actions. */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const crypto = require('node:crypto');
const coreRequire = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = coreRequire('protobufjs');
const cryptoWasm = require('../core/dist/utils/crypto-wasm.js');

const captureDir = path.resolve(process.argv[2] || 'D:/0lishuai/download/protocol-captures/session-1795655800166');
const relevant = new Set(['Plant', 'Harvest', 'Sell', 'Use', 'BatchUse', 'GetBulletinList', 'GetBulletinDetail', 'List', 'GetGroup', 'Operate', 'AllLands', 'Bag']);
const activityIds = new Set(['2026111707', '2026111708', '2026111709']);
const importantItems = new Set(['20002', '20003', '40416', '1001', '10009', '1101']);
const scalar = value => value == null ? '' : String(value?.toString?.() ?? value);

function summary(value, depth = 0) {
    if (depth > 10 || value == null) return value;
    if (Buffer.isBuffer(value)) {
        const text = value.toString('utf8');
        if (!text.includes('\uFFFD') && /^[\s]*[\[{]/.test(text)) { try { return summary(JSON.parse(text), depth + 1); } catch {} }
        return { base64: value.toString('base64'), bytes: value.length };
    }
    if (Array.isArray(value)) return value.map(item => summary(item, depth + 1));
    if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, summary(child, depth + 1)]));
    if (typeof value === 'string' && value.length >= 8 && value.length % 4 === 0 && /^[\w+/]+={0,2}$/.test(value)) {
        try { const decoded = Buffer.from(value, 'base64'); const text = decoded.toString('utf8'); if (!text.includes('\uFFFD') && /^[\s]*[\[{]/.test(text)) return summary(JSON.parse(text), depth + 1); } catch {}
    }
    return value;
}
function walk(value, pathLabel = '', out = [], depth = 0) {
    if (depth > 12 || value == null) return out;
    if (Buffer.isBuffer(value)) { out.push({ path: pathLabel, ...summary(value) }); return out; }
    if (Array.isArray(value)) { value.forEach((item, i) => walk(item, `${pathLabel}[${i}]`, out, depth + 1)); return out; }
    if (typeof value === 'object') Object.entries(value).forEach(([key, item]) => walk(item, pathLabel ? `${pathLabel}.${key}` : key, out, depth + 1));
    else if (typeof value === 'string' && /https?:\/\//i.test(value)) out.push({ path: pathLabel, url: value });
    return out;
}
function intersectInteresting(value) {
    const found = new Set();
    const visit = (node, depth = 0) => {
        if (depth > 12 || node == null) return;
        if (typeof node === 'object') {
            if (node.id != null && importantItems.has(scalar(node.id))) found.add(scalar(node.id));
            if (node.item_id != null && importantItems.has(scalar(node.item_id))) found.add(scalar(node.item_id));
            Object.values(node).forEach(child => visit(child, depth + 1));
        }
    };
    visit(value);
    return [...found];
}

async function main() {
    const root = new protobuf.Root();
    const protoDir = path.resolve(__dirname, '../core/src/proto');
    await root.load(fs.readdirSync(protoDir).filter(name => name.endsWith('.proto')).map(name => path.join(protoDir, name)), { keepCase: true });
    const gate = root.lookupType('gatepb.Message');
    const event = root.lookupType('gatepb.EventMessage');
    const types = {
        activityList: root.lookupType('gamepb.activitypb.ActivityListReply'),
        mugeList: root.lookupType('gamepb.activitypb.MugeListReply'),
        getGroup: root.lookupType('gamepb.activitypb.GetGroupReply'),
        getBulletinList: root.lookupType('gamepb.bulletinboardpb.GetBulletinListReply'),
        getBulletinDetail: root.lookupType('gamepb.bulletinboardpb.GetBulletinDetailReply'),
        plantRequest: root.lookupType('gamepb.plantpb.PlantRequest'),
        plantReply: root.lookupType('gamepb.plantpb.PlantReply'),
        harvestRequest: root.lookupType('gamepb.plantpb.HarvestRequest'),
        harvestReply: root.lookupType('gamepb.plantpb.HarvestReply'),
        sellRequest: root.lookupType('gamepb.itempb.SellRequest'),
        sellReply: root.lookupType('gamepb.itempb.SellReply'),
        bagReply: root.lookupType('gamepb.itempb.BagReply'),
        batchUseRequest: root.lookupType('gamepb.itempb.BatchUseRequest'),
        batchUseReply: root.lookupType('gamepb.itempb.BatchUseReply'),
        operateRequest: root.lookupType('gamepb.activitypb.QueryActivityRequest'),
        operateReply: root.lookupType('gamepb.activitypb.ActivityOperateReply'),
        fertilizeRequest: root.lookupType('gamepb.plantpb.FertilizeRequest'),
        fertilizeReply: root.lookupType('gamepb.plantpb.FertilizeReply'),
    };
    const manifest = new Map();
    for (const line of fs.readFileSync(path.join(captureDir, 'manifest.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean)) { try { const item = JSON.parse(line); manifest.set(item.file, item); } catch {} }
    const files = fs.readdirSync(captureDir).filter(name => /^\d+-(?:send|recv)\.bin$/.test(name)).sort((a, b) => Number(a.match(/^\d+/)[0]) - Number(b.match(/^\d+/)[0]));
    const records = [];
    for (const file of files) {
        const metaRow = manifest.get(file) || {};
        let wire; try { wire = gate.decode(fs.readFileSync(path.join(captureDir, file))); } catch { continue; }
        const meta = wire.meta || {}; let service = String(meta.service_name || ''); let method = String(meta.method_name || '');
        const messageType = Number(meta.message_type); let body = Buffer.from(wire.body || []);
        if (messageType === 3) { try { const notify = event.decode(body); method = String(notify.message_type || ''); service = method.split('.').slice(0, -1).join('.'); body = Buffer.from(notify.body || []); } catch {} }
        if (!relevant.has(method) && !(messageType === 3 && /activity/i.test(method))) continue;
        if (messageType === 1 && body.length) { try { body = await cryptoWasm.decryptBuffer(body); } catch { continue; } }
        let decoded = null;
        if (service.includes('activitypb')) {
            if (method === 'Operate') {
                try { decoded = types.operateReply.toObject(types.operateReply.decode(body), { longs: String, enums: String, bytes: String }); }
                catch { try { decoded = types.operateRequest.toObject(types.operateRequest.decode(body), { longs: String }); } catch {} }
            } else if (method === 'List') {
                try { decoded = types.activityList.toObject(types.activityList.decode(body), { longs: String, enums: String, bytes: String }); } catch {}
                try { const maybe = types.mugeList.toObject(types.mugeList.decode(body), { longs: String, enums: String, bytes: String }); if (maybe.groups?.some(group => String(group.head?.id || '').startsWith('20261117'))) decoded = { ...(decoded || {}), muge_groups: maybe.groups }; } catch {}
            } else if (method === 'GetGroup') { try { decoded = types.getGroup.toObject(types.getGroup.decode(body), { longs: String, enums: String, bytes: String }); } catch {} }
        } else if (service.includes('bulletinboardpb')) {
            const type = method === 'GetBulletinList' ? types.getBulletinList : method === 'GetBulletinDetail' ? types.getBulletinDetail : null;
            if (type) { try { decoded = type.toObject(type.decode(body), { longs: String, enums: String, bytes: String }); } catch {} }
        } else {
            const key = method === 'Plant' ? (messageType === 1 ? 'plantRequest' : 'plantReply')
                : method === 'Harvest' ? (messageType === 1 ? 'harvestRequest' : 'harvestReply')
                    : method === 'Sell' ? (messageType === 1 ? 'sellRequest' : 'sellReply')
                        : method === 'Bag' ? 'bagReply'
                            : method === 'BatchUse' ? (messageType === 1 ? 'batchUseRequest' : 'batchUseReply')
                                : method === 'Fertilize' ? (messageType === 1 ? 'fertilizeRequest' : 'fertilizeReply') : '';
            if (key && types[key]) { try { decoded = types[key].toObject(types[key].decode(body), { longs: String, enums: String, bytes: String }); } catch {} }
        }
        const asJson = summary(decoded);
        const joined = JSON.stringify(asJson || {});
        const hasActivity = [...activityIds].some(id => joined.includes(id));
        const plantIds = intersectInteresting(decoded);
        const relatedFarmAction = ['Plant', 'Harvest', 'Sell', 'Fertilize', 'BatchUse', 'AllLands', 'Bag'].includes(method);
        if (!hasActivity && !relatedFarmAction && !method.startsWith('GetBulletin')) continue;
        records.push({ file, sequence: metaRow.sequence, connectionId: metaRow.connection_id, timestampMs: metaRow.timestamp_ms, direction: messageType === 1 ? 'send' : messageType === 2 ? 'recv' : messageType === 3 ? 'notify' : '', service, method, clientSeq: scalar(meta.client_seq), errorCode: scalar(meta.error_code), errorMessage: String(meta.error_message || ''), activityRelated: hasActivity || method.startsWith('GetBulletin'), possibleItemIds: plantIds, sha256: crypto.createHash('sha256').update(body).digest('hex'), bodyHex: body.toString('hex'), decoded: asJson, textAndUrls: walk(decoded) });
    }
    console.log(JSON.stringify(records, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
