/* Offline-only SAZ/text activity evidence. No network or output-file writes.
 * pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js [--summary|--activity|--related|--resources|--text]
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createRequire } = require('node:module');
const req = createRequire(path.resolve(__dirname, '../core/package.json'));
const protobuf = req('protobufjs');
const cryptoWasm = require('../core/src/utils/crypto-wasm.ts');
const base = path.resolve(__dirname, '../docs/capture-analysis');
const args = new Set(process.argv.slice(2));
function zipEntries(file) {
  const b = fs.readFileSync(file); let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw Error('ZIP end missing');
  let p = b.readUInt32LE(end + 16); const count = b.readUInt16LE(end + 10), out = new Map();
  for (let i = 0; i < count; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw Error('ZIP directory malformed');
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), n = b.readUInt16LE(p + 28), extra = b.readUInt16LE(p + 30), comment = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + n).toString('utf8');
    const start = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28), packed = b.subarray(start, start + size);
    out.set(name, () => method === 0 ? packed : method === 8 ? zlib.inflateRawSync(packed) : (() => { throw Error('Unsupported ZIP method'); })());
    p += 46 + n + extra + comment;
  }
  return out;
}
function wsPayload(wire) {
  if (wire.length < 2) throw Error('short WS');
  let p = 2, n = wire[1] & 127;
  if (n === 126) { n = wire.readUInt16BE(p); p += 2; }
  else if (n === 127) { n = Number(wire.readBigUInt64BE(p)); p += 8; }
  const masked = !!(wire[1] & 128), mask = masked ? wire.subarray(p, p + 4) : null; if (masked) p += 4;
  if (p + n !== wire.length) throw Error(`WS length mismatch ${p}+${n}!=${wire.length}`);
  const b = Buffer.from(wire.subarray(p)); if (mask) for (let i = 0; i < b.length; i++) b[i] ^= mask[i % 4];
  return { bytes: b, opcode: wire[0] & 15, fin: !!(wire[0] & 128), masked };
}
function parseWsRecords(b) {
  const out = []; let p = 0;
  while (p < b.length) {
    while (b[p] === 13 || b[p] === 10) p++;
    if (p === b.length) break;
    const hEnd = b.indexOf('\r\n\r\n', p); if (hEnd < 0) throw Error('record header missing');
    const h = b.subarray(p, hEnd).toString('ascii'), len = h.match(/^(Request|Response)-Length: (\d+)/), id = h.match(/\bID: (\d+)/), time = h.match(/DoneRead: ([^\r\n]+)/);
    if (!len || !id) throw Error('record identity missing');
    const n = Number(len[2]), start = hEnd + 4, wire = b.subarray(start, start + n);
    if (wire.length !== n) throw Error('record truncated');
    out.push({ frame: Number(id[1]), direction: len[1] === 'Request' ? 'SEND' : 'RECV', time: time?.[1], wireLength: n, ...wsPayload(wire) });
    p = start + n;
  }
  return out;
}
function fields(b, depth = 0) {
  const r = protobuf.Reader.create(b), result = [];
  while (r.pos < r.len) {
    const tag = r.uint32(), f = tag >>> 3, w = tag & 7; if (!f) throw Error('zero field');
    const entry = { field: f, wire: w };
    if (w === 0) entry.value = r.uint64().toString();
    else if (w === 1) entry.value = r.fixed64().toString();
    else if (w === 5) entry.value = r.fixed32();
    else if (w === 2) {
      const v = Buffer.from(r.bytes()); entry.length = v.length;
      const s = v.toString('utf8');
      if (!s.includes('\uFFFD') && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) entry.text = s;
      if (depth < 8 && v.length) { try { const inner = fields(v, depth + 1); if (inner.length) entry.fields = inner; } catch {} }
      if (!entry.fields && entry.text === undefined && v.length <= 64) entry.hex = v.toString('hex');
    } else throw Error('unsupported wire ' + w);
    result.push(entry);
  }
  return result;
}
function safeKnown(value) {
  if (Array.isArray(value)) return value.map(safeKnown);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !/(?:^|_)(?:gid|uid|token|key|avatar|openid|open_id|nick|nickname|metadata)(?:$|_)/i.test(k) && !['shop','user','player','host','friend','self_shop'].includes(k)).map(([k,v]) => [k,safeKnown(v)]));
  return value;
}
function decodeKnown(root, service, method, mt, b) {
  const suffix = mt === 1 ? 'Request' : 'Reply', pkg = service.slice(0, service.lastIndexOf('.'));
  const overrides = { 'ActivityService.List': 'ActivityList', 'ActivityService.Operate': 'ActivityOperate' };
  const serviceShort = service.split('.').pop();
  const stem = overrides[`${serviceShort}.${method}`] || method;
  try { const t = root.lookupType(`${pkg}.${stem}${suffix}`); return safeKnown(t.toObject(t.decode(b), { longs: String, enums: String, bytes: String })); } catch { return null; }
}
function textEnvelope(b) {
  const r = protobuf.Reader.create(b), out = {};
  while (r.pos < r.len) {
    const t = r.uint32();
    if (t === 10) out.meta = Buffer.from(r.bytes());
    else if (t === 18) { const n = r.uint32(); out.bodyDeclared = n; out.body = b.subarray(r.pos, Math.min(r.pos + n, b.length)); out.bodyComplete = out.body.length === n; break; }
    else r.skipType(t & 7);
  }
  return out;
}
function prefixScalars(b) {
  const r = protobuf.Reader.create(b), out = [];
  try { while (r.pos < r.len) { const t = r.uint32(), f = t >>> 3, w = t & 7; if (w !== 0) break; out.push({ field: f, wire: w, value: r.uint64().toString() }); } } catch {}
  return out;
}
async function main() {
  const root = new protobuf.Root(); await root.load(fs.readdirSync(path.resolve(__dirname, '../core/src/proto')).filter(n => n.endsWith('.proto')).map(n => path.resolve(__dirname, '../core/src/proto', n)), { keepCase: true });
  const gate = root.lookupType('gatepb.Message'), metaType = root.lookupType('gatepb.Meta'), eventType = root.lookupType('gatepb.EventMessage');
  if (args.has('--text')) {
    const lines = fs.readFileSync(path.join(base, '抓包的帧.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
    const rows = []; for (const line of lines) {
      const m = line.match(/^#=(\d+); Sender=(\w+); Type=(\w+); Size=(\d+); Time=([^;]+); Message=(.*)$/); if (!m) { rows.push({ parseError: true }); continue; }
      const b = Buffer.from(m[6].replace(/-/g, ''), 'hex'); let meta = {}, env = {}, event;
      try { env = textEnvelope(b); if (env.meta) meta = metaType.toObject(metaType.decode(env.meta), { longs: String }); } catch {}
      let body = env.body;
      const row = { frame: +m[1], direction: m[2], declared: +m[4], actual: b.length, time: m[5], service: meta.service_name, method: meta.method_name, clientSeq: meta.client_seq, messageType: meta.message_type, bodyComplete: env.bodyComplete, bodyDeclared: env.bodyDeclared, bodyAvailable: body?.length };
      if (meta.message_type === 1 && env.bodyComplete && body?.length) { try { body = await cryptoWasm.decryptBuffer(body); row.requestDecrypted = true; } catch (e) { row.decryptError = e.message; } }
      if (meta.message_type === 3 && body) { try { const r = protobuf.Reader.create(body); if (r.uint32() === 10) event = r.string(); } catch {} row.event = event; if (env.bodyComplete && /activitypb|taskpb|itempb|bulletin/.test(event || '')) { try { const e = eventType.decode(body), t = root.lookupType(event); row.known = safeKnown(t.toObject(t.decode(e.body), { longs: String, enums: String, bytes: String })); } catch {} } }
      if (/activitypb/.test(row.service || '') && body) row.selectors = prefixScalars(body);
      if (/itempb/.test(row.service || '') && env.bodyComplete && body) row.known = decodeKnown(root, row.service, row.method, meta.message_type, body);
      rows.push(row);
    }
    console.log(JSON.stringify({ source: 'text', frames: rows.length, truncated: rows.filter(x => x.actual < x.declared).length, actualLengths: [...new Set(rows.map(x => x.actual))].sort((a,b)=>a-b), related: rows.filter(x => /activitypb|taskpb|itempb|bulletin|notify/i.test(x.service || x.event || '')), first: rows[0], last: rows.at(-1) })); cryptoWasm.destroyWasm(); return;
  }
  const zip = zipEntries(path.join(base, '2026-12-05-224136.saz'));
  if (args.has('--resources')) {
    const rows = [];
    for (const [name, get] of zip) if (/raw\/\d+_[cs]\.txt$/.test(name)) {
      const b = get(), delim = b.indexOf('\r\n\r\n'), head = b.subarray(0, Math.max(0, delim)).toString('utf8');
      const text = b.subarray(delim + 4).toString('utf8');
      if (/川蜀|纪行|sichuan|journey|Activity|Task|ItemInfo|config.*json|\.json|bulletin/i.test(head + text)) {
        const first = head.split('\r\n')[0].replace(/\?.*/, '?[query-redacted]');
        rows.push({ file: name, bytes: b.length, firstLine: first, contentType: head.match(/Content-Type: ([^\r\n]+)/i)?.[1], hits: [...text.matchAll(/.{0,50}(?:川蜀|纪行|sichuan|journey|Activity|Task|ItemInfo).{0,100}/gi)].slice(0,10).map(x=>x[0]) });
      }
    }
    console.log(JSON.stringify({ files: zip.size, resources: rows })); return;
  }
  const records = parseWsRecords(zip.get('raw/185_w.txt')());
  const decoded = [], requests = new Map(), errors = [];
  for (const f of records) {
    if (f.opcode !== 2) { errors.push({ frame: f.frame, opcode: f.opcode }); continue; }
    let g; try { g = gate.decode(f.bytes); } catch (e) { errors.push({ frame: f.frame, error: e.message }); continue; }
    const m = g.meta || {}, mt = Number(m.message_type), row = { frame: f.frame, time: f.time, direction: f.direction, size: f.bytes.length, wireLength: f.wireLength, clientSeq: m.client_seq?.toString(), service: m.service_name || '', method: m.method_name || '', messageType: mt, errorCode: m.error_code?.toString() || '0' };
    let b = Buffer.from(g.body || []);
    if (mt === 1 && b.length) { try { b = await cryptoWasm.decryptBuffer(b); } catch (e) { row.decryptError = e.message; } }
    if (mt === 1) requests.set(row.clientSeq, row);
    if (mt === 2) { const request = requests.get(row.clientSeq); if (request) { row.requestFrame = request.frame; row.pairMatch = request.service === row.service && request.method === row.method; } }
    if (mt === 3) { try { const e = eventType.decode(b); row.event = e.message_type; b = Buffer.from(e.body || []); row.known = safeKnown(root.lookupType(e.message_type).toObject(root.lookupType(e.message_type).decode(b), { longs: String, enums: String, bytes: String })); } catch {} }
    row.bodyBytes = b.length;
    const relevant = /activitypb|taskpb|itempb|bulletin/i.test(row.service || row.event || '');
    if (relevant) { if (mt !== 3) row.known = decodeKnown(root, row.service, row.method, mt, b); try { const raw = fields(b); if (/activitypb/.test(row.service)) { row.selectors = raw.filter(x => (x.field === 1 || x.field === 2) && x.wire === 0); if (row.method === 'List' && mt === 2) row.journeyRaw = raw.filter(x => x.field === 2 && x.fields?.some(y => y.field === 2 && y.text === '川蜀纪行')); } } catch (e) { row.rawError = e.message; } }
    decoded.push(row);
  }
  if (args.has('--self-test')) {
    const assert = require('node:assert/strict');
    assert.equal(records.length, 149); assert.deepEqual(errors, []);
    records.forEach((r,i) => { assert.equal(r.frame, i + 1); assert.equal(r.fin, true); assert.equal(r.masked, r.direction === 'SEND'); });
    assert.equal(decoded.filter(r => r.decryptError || r.pairMatch === false).length, 0);
    const hit = decoded.find(r => r.frame === 36); assert.equal(hit.requestFrame, 20); assert.equal(hit.clientSeq, '8'); assert.equal(hit.bodyBytes, 4164);
    const windows = hit.known.activity_windows.filter(w => w.name === '川蜀纪行');
    assert.deepEqual(windows.map(w => w.id), ['2026122500','2026122501']);
    windows.forEach(w => { assert.equal(w.begin_time, '1795831200'); assert.equal(w.end_time, '1800287999'); });
    assert.deepEqual(hit.known.activities.map(a => a.activity.activity_id), ['2026111707']);
    console.log(JSON.stringify({ test: 'PASS', records: records.length, frameLengthAndMaskChecks: 149, gateDecoded: decoded.length, pairedResponses: decoded.filter(r => r.pairMatch === true).length, journeyWindowIds: windows.map(w => w.id), journeyActivityDataCount: 0 }));
  }
  else if (args.has('--summary')) console.log(JSON.stringify({ source: 'SAZ raw/185_w.txt', records: records.length, first: records[0].time, last: records.at(-1).time, errors, methods: decoded.map(({ known, raw, ...r }) => r) }));
  else for (const row of decoded) { const key = row.service || row.event || ''; if (args.has('--activity') ? /activitypb/.test(key) : /activitypb|taskpb|itempb|bulletin/i.test(key)) console.log(JSON.stringify(row)); }
  cryptoWasm.destroyWasm();
}
main().catch(e => { console.error(e.stack); process.exitCode = 1; });
