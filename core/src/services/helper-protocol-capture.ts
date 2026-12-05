export {};
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const protobuf = require('protobufjs');
const { getResourcePath } = require('../config/runtime-paths');
const { TsdkRuntime } = require('../utils/tsdk-runtime');
const { mapExternalResources } = require('./helper-resource-mappings');

const FRAME_RE = /^\d+-(?:send|recv)\.bin$/;
const EVIDENCE_INDEX_SCHEMA_VERSION = 2;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_SESSION_BYTES = 512 * 1024 * 1024;
const MAX_FILES = 10000;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_INDEX_BYTES = 32 * 1024 * 1024;
const MANIFEST_FILE_PATTERN = /^\d+-(?:send|recv)\.bin$/;

const YSHF_CMD_SPECS: Record<number, { requestType: string; replySlot: string; label: string }> = {
    91: { requestType: 'gamepb.activitypb.YshfClaimSeedRequest', replySlot: 'yshf_claim_seed', label: '每日领种' },
    92: { requestType: 'gamepb.activitypb.YshfShopQueryRequest', replySlot: 'yshf_shop', label: '本人/好友报价' },
    93: { requestType: 'gamepb.activitypb.YshfSellRequest', replySlot: 'yshf_sell', label: '出售蜜薯' },
    95: { requestType: 'gamepb.activitypb.YshfRecordRequest', replySlot: 'yshf_records', label: '本人收购记录' },
    96: { requestType: 'gamepb.activitypb.YshfExchangeRequest', replySlot: 'yshf_exchange', label: '兑换下单' },
    97: { requestType: 'gamepb.activitypb.YshfCatalogRequest', replySlot: 'yshf_catalog', label: '兑换目录' },
    98: { requestType: 'gamepb.activitypb.YshfShareRequest', replySlot: 'yshf_share', label: '分享暴击' },
    99: { requestType: 'gamepb.activitypb.YshfClaimCommissionRequest', replySlot: 'yshf_commission', label: '提成领取' },
};

const RPC_TYPE_OVERRIDES: Record<string, { request?: string; response?: string }> = {
    'gamepb.activitypb.ActivityService.List': {
        request: 'gamepb.activitypb.ActivityListRequest',
        response: 'gamepb.activitypb.ActivityListReply',
    },
    'gamepb.activitypb.ActivityService.GetGroup': {
        request: 'gamepb.activitypb.GetGroupRequest',
        response: 'gamepb.activitypb.GetGroupReply',
    },
    'gamepb.activitypb.ActivityService.Operate': {
        response: 'gamepb.activitypb.ActivityOperateReply',
    },
    'gamepb.mallpb.MallService.GetMallListBySlotType': {
        request: 'gamepb.mallpb.GetMallListBySlotTypeRequest',
        response: 'gamepb.mallpb.GetMallListBySlotTypeResponse',
    },
    'gamepb.mallpb.MallService.Purchase': {
        request: 'gamepb.mallpb.PurchaseRequest',
        response: 'gamepb.mallpb.PurchaseResponse',
    },
    'gamepb.mysteryshoppb.MysteryShopService.Buy': {
        request: 'gamepb.mysteryshoppb.BuyRequest',
        response: 'gamepb.mysteryshoppb.BuyReply',
    },
};

const NOISE_RPC_KEYS = new Set([
    'gamepb.acepb.AceService.AntiData',
    'gamepb.userpb.UserService.Heartbeat',
    'gamepb.userpb.UserService.ReportForeground',
    'gamepb.userpb.UserService.ReportArkClick',
    'gamepb.userpb.UserService.BatchClientReportFlow',
]);

let rootPromise: Promise<any> | null = null;
function getRoot(): Promise<any> {
    if (!rootPromise) {
        rootPromise = (async () => {
            const root = new protobuf.Root();
            const protoDir = getResourcePath('proto');
            const files = fs.readdirSync(protoDir).filter((name: string) => name.endsWith('.proto')).map((name: string) => path.join(protoDir, name));
            await root.load(files, { keepCase: true });
            return root;
        })().catch((error: Error) => { rootPromise = null; throw error; });
    }
    return rootPromise;
}

const sha256 = (value: Buffer): string => crypto.createHash('sha256').update(value).digest('hex');
const cleanId = (value: unknown): string => String(value ?? '').replace(/[^\w.-]/g, '_').slice(0, 80);

function decodeBytes(value: Buffer, depth = 0): unknown {
    if (depth > 24) return value.toString('base64');
    const text = value.toString('utf8');
    if (!text.includes('\uFFFD')) {
        try { if (/^\s*(?:\{|\[)/.test(text)) return decodeEmbedded(JSON.parse(text), depth + 1); } catch {}
    }
    return value.toString('base64');
}
function decodeEmbedded(value: unknown, depth = 0): unknown {
    if (depth > 24 || value == null) return value;
    if (Buffer.isBuffer(value)) return decodeBytes(value, depth + 1);
    if (typeof value === 'string') {
        if (value.length > 100000) return `${value.slice(0, 100000)}…[truncated]`;
        if (value.length >= 8 && value.length % 4 === 0 && /^[\w+/]+={0,2}$/.test(value)) {
            try {
                const bytes = Buffer.from(value, 'base64'); const text = bytes.toString('utf8');
                if (!text.includes('\uFFFD') && /^\s*(?:\{|\[)/.test(text)) return decodeEmbedded(JSON.parse(text), depth + 1);
            } catch {}
        }
        return value;
    }
    if (Array.isArray(value)) return value.map(item => decodeEmbedded(item, depth + 1));
    if (typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, decodeEmbedded(child, depth + 1)]));
    return value;
}
function redact(value: unknown, key = '', depth = 0): unknown {
    if (depth > 24) return '[depth-limit]';
    if (/(?:^|_)(?:token|cookie|password|secret|authorization|open.?id|gid|qq|code|share.?key|avatar|nick|name|phone|device.?id|oaid|caid|session.?key)(?:_|$)/i.test(key)) {
        // Keep activity/item/plant names while redacting player/friend profile names only when obviously user-identifying.
        if (!/^name$/i.test(key)) return '[redacted]';
    }
    if (Array.isArray(value)) return value.map(item => redact(item, key, depth + 1));
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        const looksLikeUserProfile = Object.prototype.hasOwnProperty.call(record, 'gid')
            || Object.prototype.hasOwnProperty.call(record, 'open_id')
            || Object.prototype.hasOwnProperty.call(record, 'avatar')
            || Object.prototype.hasOwnProperty.call(record, 'avatar_url');
        return Object.fromEntries(Object.entries(record).map(([childKey, child]) => {
            if (looksLikeUserProfile && /^(?:name|nick|nickname|remark)$/i.test(childKey)) return [childKey, '[redacted]'];
            return [childKey, redact(child, childKey, depth + 1)];
        }));
    }
    if (typeof value === 'string' && value.length > 100000) return `${value.slice(0, 100000)}…[truncated]`;
    return value;
}
function discoverResources(value: unknown, depth = 0): { urls: string[]; resourcePaths: string[] } {
    const urls = new Set<string>(); const paths = new Set<string>();
    const visit = (item: any, key = '', level = depth) => {
        if (level > 24 || item == null) return;
        if (typeof item === 'string') {
            for (const raw of item.match(/https?:\/\/[^\s"'<>\\]+/g) || []) {
                try { const url = new URL(raw); if (url.protocol === 'https:' && !url.username && !url.password) urls.add(url.toString()); } catch {}
            }
            if (/(?:^|_)(?:res|resource|icon|image|path)(?:_|$)|(?:url|uri)$/i.test(key) && item.length < 1024 && !/^https?:\/\//i.test(item) && /^[\w./-]+$/.test(item)) paths.add(item);
        } else if (Array.isArray(item)) item.forEach(child => visit(child, key, level + 1));
        else if (typeof item === 'object') Object.entries(item).forEach(([childKey, child]) => visit(child, childKey, level + 1));
    };
    visit(value);
    return { urls: [...urls], resourcePaths: [...paths] };
}
function collectIds(value: any, ids = new Set<string>(), depth = 0): Set<string> {
    if (depth > 24 || !value || typeof value !== 'object') return ids;
    for (const key of ['activity_id', 'id']) if (value[key] !== undefined && /^(?:\d{6,}|202\d)/.test(String(value[key]))) ids.add(cleanId(value[key]));
    Object.values(value).forEach(child => collectIds(child, ids, depth + 1));
    return ids;
}
function wireSummary(body: Buffer, depth = 0, maxDepth = 8): any[] {
    if (depth > maxDepth) return [{ depthLimit: true, byteLength: body.length }];
    const reader = protobuf.Reader.create(body); const fields: any[] = [];
    try {
        while (reader.pos < reader.len && fields.length < 256) {
            const tag = reader.uint32(); const field = tag >>> 3; const wire = tag & 7;
            if (!field) throw new Error('invalid protobuf field');
            if (wire === 0) fields.push({ field, wire, value: reader.uint64().toString() });
            else if (wire === 1) { const raw = Buffer.from(reader.buf.subarray(reader.pos, reader.pos + 8)); reader.fixed64(); fields.push({ field, wire, byteLength: 8, sha256: sha256(raw) }); }
            else if (wire === 2) {
                const raw = Buffer.from(reader.bytes()); const entry: any = { field, wire, byteLength: raw.length, sha256: sha256(raw) };
                const text = raw.toString('utf8');
                if (text && !text.includes('\uFFFD') && Array.from(text).filter((char: string) => /[\p{L}\p{N}\p{P}\p{S}\s]/u.test(char)).length / Array.from(text).length > 0.92) entry.textPreview = text.slice(0, 512);
                if (raw.length && depth < maxDepth) { try { entry.nested = wireSummary(raw, depth + 1, maxDepth); } catch {} }
                fields.push(entry);
            }
            else if (wire === 5) { const raw = Buffer.from(reader.buf.subarray(reader.pos, reader.pos + 4)); reader.fixed32(); fields.push({ field, wire, byteLength: 4, sha256: sha256(raw) }); }
            else throw new Error(`unsupported protobuf wire ${wire}`);
        }
    } catch (error) { return [{ parseError: String((error as Error).message), byteLength: body.length, sha256: sha256(body) }]; }
    return fields;
}

function shallowWireFields(body: Buffer): Array<{ field: number; wire: number; value?: string; byteLength?: number }> {
    if (!body.length) return [];
    const reader = protobuf.Reader.create(body);
    const fields: Array<{ field: number; wire: number; value?: string; byteLength?: number }> = [];
    try {
        while (reader.pos < reader.len && fields.length < 128) {
            const tag = reader.uint32();
            const field = tag >>> 3;
            const wire = tag & 7;
            if (!field) return [];
            if (wire === 0) fields.push({ field, wire, value: reader.uint64().toString() });
            else if (wire === 1) { reader.fixed64(); fields.push({ field, wire, byteLength: 8 }); }
            else if (wire === 2) { const raw = reader.bytes(); fields.push({ field, wire, byteLength: raw.length }); }
            else if (wire === 5) { reader.fixed32(); fields.push({ field, wire, byteLength: 4 }); }
            else return [];
        }
    } catch {
        return [];
    }
    return fields;
}

function isCleanProtobufWire(body: Buffer): boolean {
    if (!body.length) return true;
    const reader = protobuf.Reader.create(body);
    let count = 0;
    try {
        while (reader.pos < reader.len && count < 256) {
            const tag = reader.uint32();
            const field = tag >>> 3;
            const wire = tag & 7;
            if (!field || field > 536870911) return false;
            if (wire === 0) reader.uint64();
            else if (wire === 1) reader.fixed64();
            else if (wire === 2) reader.bytes();
            else if (wire === 5) reader.fixed32();
            else return false;
            count++;
        }
        return reader.pos === reader.len;
    } catch {
        return false;
    }
}

function lookupTypeSafe(root: any, fullName: string): any | null {
    if (!fullName) return null;
    try { return root.lookupType(fullName); } catch { return null; }
}

function extractPackageFromService(service: string): string {
    const idx = service.lastIndexOf('.');
    return idx > 0 ? service.slice(0, idx) : '';
}

function detectUnknownFields(body: Buffer, type: any): number[] {
    if (!body.length || !type?.fieldsById) return [];
    const wire = shallowWireFields(body);
    const unknown = new Set<number>();
    for (const item of wire) {
        if (!type.fieldsById[item.field]) unknown.add(item.field);
    }
    return [...unknown].sort((a, b) => a - b);
}

function resolveRpcType(root: any, service: string, method: string, isRequest: boolean, body: Buffer): { type: any | null; typeName: string; cmd: number | null; activityId: string } {
    const rpcKey = `${service}.${method}`;
    let cmd: number | null = null;
    let activityId = '';

    if (rpcKey === 'gamepb.activitypb.ActivityService.Operate') {
        const wire = shallowWireFields(body);
        const f1 = wire.find(item => item.field === 1 && item.wire === 0);
        const f2 = wire.find(item => item.field === 2 && item.wire === 0);
        if (f1?.value) activityId = f1.value;
        if (f2?.value && Number.isFinite(Number(f2.value))) cmd = Number(f2.value);

        if (isRequest) {
            if (cmd !== null && YSHF_CMD_SPECS[cmd]) {
                const typeName = YSHF_CMD_SPECS[cmd].requestType;
                return { type: lookupTypeSafe(root, typeName), typeName, cmd, activityId };
            }
            const candidates = [
                'gamepb.activitypb.AutumnOperateRequest',
                'gamepb.activitypb.MilkTeaOperateRequest',
                'gamepb.activitypb.MugeOperateRequest',
                'gamepb.activitypb.PetDiaryOperateRequest',
                'gamepb.activitypb.WeatherResearchOperateRequest',
                'gamepb.activitypb.WeatherTaskOperateRequest',
                'gamepb.activitypb.CharityRedFlowerOperateRequest',
            ];
            for (const candidate of candidates) {
                const type = lookupTypeSafe(root, candidate);
                if (!type) continue;
                const unknown = detectUnknownFields(body, type);
                if (unknown.length === 0) return { type, typeName: candidate, cmd, activityId };
            }
            return { type: null, typeName: '', cmd, activityId };
        }
        const replyType = lookupTypeSafe(root, 'gamepb.activitypb.ActivityOperateReply');
        return { type: replyType, typeName: replyType ? 'gamepb.activitypb.ActivityOperateReply' : '', cmd, activityId };
    }

    const override = RPC_TYPE_OVERRIDES[rpcKey];
    const overrideName = isRequest ? override?.request : override?.response;
    if (overrideName) {
        const type = lookupTypeSafe(root, overrideName);
        if (type) return { type, typeName: overrideName, cmd, activityId };
    }

    const pkg = extractPackageFromService(service);
    if (!pkg || !method) return { type: null, typeName: '', cmd, activityId };
    const suffixes = isRequest ? ['Request', 'Req'] : ['Reply', 'Response', 'Rsp'];
    for (const suffix of suffixes) {
        const typeName = `${pkg}.${method}${suffix}`;
        const type = lookupTypeSafe(root, typeName);
        if (type) return { type, typeName, cmd, activityId };
    }
    return { type: null, typeName: '', cmd, activityId };
}

function summarizePayload(rpcKey: string, direction: string, cmd: number | null, decoded: any, eventName: string): string {
    if (!decoded || typeof decoded !== 'object') return '';
    const parts: string[] = [];

    if (eventName === 'gamepb.itempb.ItemNotify' && Array.isArray(decoded.items)) {
        for (const entry of decoded.items.slice(0, 3)) {
            const id = entry?.item?.id;
            const count = entry?.item?.count ?? '0';
            const delta = entry?.delta;
            parts.push(`item=${id ?? '?'} delta=${delta ?? '?'} count=${count}`);
        }
        return parts.join('; ');
    }
    if (eventName === 'gamepb.userpb.BasicNotify' && decoded.basic) {
        const shareInfos = decoded.basic.share_infos;
        if (shareInfos && typeof shareInfos === 'object') {
            const active = Object.values(shareInfos).filter((v: any) => v && Number(v.share_count) > 0).map((v: any) => `share_count=${v.share_count}`);
            if (active.length) parts.push(active.join(', '));
        }
        if (decoded.basic.gold !== undefined) parts.push(`gold=${decoded.basic.gold}`);
        if (decoded.basic.level !== undefined) parts.push(`lv=${decoded.basic.level}`);
        return parts.join(' · ');
    }
    if (eventName === 'gamepb.plantpb.LandsNotify' && Array.isArray(decoded.lands)) {
        return `lands=${decoded.lands.length}`;
    }

    if (rpcKey === 'gamepb.visitpb.VisitService.Enter') {
        if (direction === 'request') {
            return `host_gid=${decoded.host_gid ?? '[redacted]'} reason=${decoded.reason ?? 0}`;
        }
        const lands = Array.isArray(decoded.lands) ? decoded.lands.length : 0;
        return `lands=${lands}`;
    }
    if (rpcKey === 'gamepb.visitpb.VisitService.Leave') {
        return direction === 'request' ? `host_gid=${decoded.host_gid ?? '[redacted]'}` : '离开好友农场';
    }
    if (rpcKey === 'gamepb.activitypb.ActivityService.GetGroup') {
        if (direction === 'request') return `group_id=${decoded.group_id ?? ''}`;
        const groupId = decoded.group?.activity?.activity_id || '';
        const name = decoded.group?.activity?.name || '';
        const yshf = (decoded.group?.children || []).find((c: any) => c?.yishuhuanfu)?.yishuhuanfu;
        if (yshf) {
            return `${name || groupId} · base=${yshf.base_price ?? '?'} bonus=${yshf.bonus_price ?? 0} coin=${yshf.luck_coin ?? '?'}`;
        }
        return [groupId, name].filter(Boolean).join(' · ');
    }
    if (rpcKey === 'gamepb.activitypb.ActivityService.List') {
        const count = Array.isArray(decoded.activities) ? decoded.activities.length : Array.isArray(decoded.groups) ? decoded.groups.length : 0;
        return count ? `activities=${count}` : '';
    }
    if (rpcKey === 'gamepb.activitypb.ActivityService.Operate') {
        const spec = cmd !== null ? YSHF_CMD_SPECS[cmd] : null;
        if (direction === 'request') {
            const p = decoded.params;
            if (cmd === 93 && p) return `cmd 93 出售 count=${p.count ?? '?'}`;
            if (cmd === 96 && p) return `cmd 96 兑换 index=${p.index ?? '?'} count=${p.count ?? '?'}`;
            return `cmd ${cmd ?? '?'}${spec ? ` ${spec.label}` : ''}`;
        }
        if (cmd === 91 && decoded.yshf_claim_seed?.grant) {
            const g = decoded.yshf_claim_seed.grant;
            return `领种 item=${g.item_id} ×${g.count}`;
        }
        if (cmd === 92 && decoded.yshf_shop?.quote) {
            const q = decoded.yshf_shop.quote;
            return `基础价=${q.base_price ?? '?'} 加价=${q.bonus_price ?? 0} 额度=${q.quota ?? '?'} can_sell=${decoded.yshf_shop.can_sell ?? '?'}`;
        }
        if (cmd === 93 && decoded.yshf_sell) {
            const s = decoded.yshf_sell;
            return `卖出 ${s.count ?? '?'} 单价=${s.price ?? '?'} 总额=${s.total ?? '?'} 剩余额度=${s.quota ?? '?'} 余额=${s.balance ?? '?'}`;
        }
        if (cmd === 95 && decoded.yshf_records) {
            const recs = Array.isArray(decoded.yshf_records.records) ? decoded.yshf_records.records : [];
            return `收购记录 ${recs.length} 条`;
        }
        if (cmd === 96 && decoded.yshf_exchange) {
            const ex = decoded.yshf_exchange;
            return `兑换 单价=${ex.price ?? '?'} item=${ex.grant?.item_id ?? '?'}×${ex.grant?.count ?? '?'} 余额=${ex.balance ?? '?'}`;
        }
        if (cmd === 97 && decoded.yshf_catalog) {
            const goods = Array.isArray(decoded.yshf_catalog.goods) ? decoded.yshf_catalog.goods : [];
            return `兑换目录 ${goods.length} 项`;
        }
        if (cmd === 98 && decoded.yshf_share) {
            const sh = decoded.yshf_share;
            const bonusPart = sh.price !== undefined ? ` 加价=${sh.price}` : '';
            const grantPart = sh.grant?.count !== undefined ? ` 额外种子×${sh.grant.count}` : '';
            const f3Part = sh.field_3 !== undefined ? ` field_3=${sh.field_3}` : '';
            return `分享暴击${grantPart}${bonusPart}${f3Part}`;
        }
        if (cmd === 99 && decoded.yshf_commission) {
            const cm = decoded.yshf_commission;
            return `领提成 amount=${cm.amount ?? '?'} 余额=${cm.balance ?? '?'}`;
        }
        return `activity=${decoded.activity_id ?? ''} cmd=${decoded.operate_type ?? cmd ?? '?'}`;
    }
    if (rpcKey === 'gamepb.sharepb.ShareService.CheckCanShare') {
        return direction === 'response' ? `can_share=${decoded.can_share}` : '空请求';
    }
    if (rpcKey === 'gamepb.sharepb.ShareService.ReportShare') {
        return direction === 'request'
            ? `field_1=${decoded.field_1 ?? ''} field_4=${decoded.field_4 ?? ''}`
            : `result=${typeof decoded.result === 'string' ? `${decoded.result.slice(0, 16)}` : 'opaque'}`;
    }
    return '';
}

interface OfflineTsdkContext {
    available: boolean;
    platform: string;
    wasmSha256: string;
    error: string;
    decrypt: (body: Buffer) => { ok: boolean; bytes: Buffer; roundtripIdentical: boolean; error?: string };
    cleanup: () => void;
}

async function createOfflineTsdkContext(): Promise<OfflineTsdkContext> {
    let tempDir = '';
    let runtime: any = null;
    try {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-capture-tsdk-'));
        runtime = new TsdkRuntime({ platform: 'qq', accountId: 'offline-capture', dataDir: tempDir });
        await runtime.init();
        const diag = runtime.getDiagnostics?.() || {};
        return {
            available: true,
            platform: 'qq',
            wasmSha256: String(diag.wasmSha256 || ''),
            error: '',
            decrypt(body: Buffer) {
                if (!body.length) return { ok: true, bytes: Buffer.alloc(0), roundtripIdentical: true };
                try {
                    const plain = runtime.transform(body, true);
                    const reencrypted = runtime.transform(plain, false);
                    return { ok: true, bytes: plain, roundtripIdentical: body.equals(reencrypted) };
                } catch (err: any) {
                    return { ok: false, bytes: body, roundtripIdentical: false, error: String(err?.message || err) };
                }
            },
            cleanup() {
                try { runtime?.destroy?.(); } catch {}
                if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {} }
            },
        };
    } catch (err: any) {
        try { runtime?.destroy?.(); } catch {}
        if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {} }
        return {
            available: false,
            platform: 'qq',
            wasmSha256: '',
            error: String(err?.message || err),
            decrypt: (body: Buffer) => ({ ok: false, bytes: body, roundtripIdentical: false, error: 'TSDK 离线解密不可用' }),
            cleanup: () => {},
        };
    }
}

function parseFrame(bytes: Buffer, filename: string, row: any, types: any): any | null {
    if (!bytes.length || bytes.length > MAX_FRAME_BYTES) return null;
    let message: any;
    try { message = types.GateMessage.decode(bytes); } catch { return null; }
    const meta = message.meta || {};
    if (Number(meta.message_type) !== 2 || (Number(meta.error_code) || 0) !== 0) return null;
    const service = String(meta.service_name || ''); const method = String(meta.method_name || '');
    const activityMessage = service === 'gamepb.activitypb.ActivityService' && ['List', 'GetGroup'].includes(method);
    const bulletinMessage = service === 'gamepb.bulletinboardpb.BulletinBoardService' && method === 'GetBulletinList';
    if (!activityMessage && !bulletinMessage) return null;
    const body = Buffer.from(message.body || []);
    if (!body.length) return null;
    let decoded: any; let alternate: any = null;
    try {
        const type = bulletinMessage ? types.BulletinListReply : method === 'List' ? types.ActivityListReply : types.GetGroupReply;
        decoded = type.toObject(type.decode(body), { longs: String, enums: String, bytes: String });
    } catch { return null; }
    if (method === 'List') {
        try {
            const muge = types.MugeListReply.toObject(types.MugeListReply.decode(body), { longs: String, enums: String, bytes: String });
            if (Array.isArray(muge.groups) && muge.groups.some((group: any) => String(group.head?.id || '').startsWith('20261117'))) alternate = muge;
        } catch {}
    }
    const expanded = decodeEmbedded(decoded); const expandedAlternate = alternate ? decodeEmbedded(alternate) : null;
    const ids = new Set([...collectIds(expanded), ...collectIds(expandedAlternate)]);
    const found = discoverResources(expanded); const alt = discoverResources(expandedAlternate);
    const bulletinExtra = (expanded as any)?.bulletins || [];
    for (const item of bulletinExtra) if (item?.image_url) found.urls.push(item.image_url);
    const wireText = body.toString('utf8');
    const wireUrls = (wireText.match(/https?:\/\/[^\s"'<>\\]+/g) || []).flatMap((raw: string) => { try { const parsed = new URL(raw); return parsed.protocol === 'https:' ? [parsed.toString()] : []; } catch { return []; } });
    const timestamp = Number(row?.timestamp_ms) || 0;
    return {
        sequence: Number(row?.sequence) || Number(filename.match(/^(\d+)/)?.[1]) || 0,
        connectionId: Number(row?.connection_id) || 0,
        timestamp: timestamp ? new Date(timestamp).toISOString() : '',
        direction: String(row?.direction || 'server_to_client'), file: filename, service, method,
        clientVersion: '', activityIds: [...ids], bodyBytes: body.length, bodySha256: sha256(body), bodyBase64: body.toString('base64'),
        rawWireFields: wireSummary(body), urls: [...new Set([...found.urls, ...alt.urls, ...wireUrls])], resourcePaths: [...new Set([...found.resourcePaths, ...alt.resourcePaths])],
        bulletins: bulletinExtra.map((item: any) => ({ id: String(item.id || ''), title: item.title || '', resourceUrl: item.image_url || '' })).filter((item: any) => item.resourceUrl),
        decoded: redact(expanded), alternateDecoded: expandedAlternate ? redact(expandedAlternate) : null,
    };
}

function decodeProtoBody(
    body: Buffer,
    type: any | null,
    typeName: string,
    isRequest: boolean,
    tsdkDecrypted: boolean,
    captureDecoded?: (decoded: unknown) => void,
): {
    decodeStatus: string;
    protobufType: string;
    decoded: any | null;
    unknownFields: number[];
    reencodedIdentical: boolean | null;
    bodyWire: Array<{ field: number; wire: number; value?: string; byteLength?: number }>;
    decodeError?: string;
} {
    const bodyWire = shallowWireFields(body);
    if (!body.length) {
        return {
            decodeStatus: type ? 'decoded-empty' : 'empty-body',
            protobufType: typeName,
            decoded: type ? {} : null,
            unknownFields: [],
            reencodedIdentical: type ? true : null,
            bodyWire: [],
        };
    }
    if (!type) {
        return {
            decodeStatus: isRequest && !tsdkDecrypted ? 'request-body-transformed-or-opaque' : 'wire-only',
            protobufType: '',
            decoded: null,
            unknownFields: [],
            reencodedIdentical: null,
            bodyWire,
        };
    }
    try {
        const message = type.decode(body);
        const rawObj = type.toObject(message, { longs: String, enums: String, bytes: String });
        const expanded = decodeEmbedded(rawObj);
        captureDecoded?.(expanded);
        const reencoded = Buffer.from(type.encode(message).finish());
        const unknownFields = detectUnknownFields(body, type);
        return {
            decodeStatus: tsdkDecrypted ? 'decoded-tsdk-protobuf' : 'decoded-protobuf',
            protobufType: typeName,
            decoded: redact(expanded),
            unknownFields,
            reencodedIdentical: body.equals(reencoded),
            bodyWire,
        };
    } catch (err: any) {
        return {
            decodeStatus: isRequest && !tsdkDecrypted ? 'request-body-transformed-or-opaque' : 'protobuf-decode-failed',
            protobufType: typeName,
            decoded: null,
            unknownFields: [],
            reencodedIdentical: false,
            bodyWire,
            decodeError: String(err?.message || err).slice(0, 200),
        };
    }
}

function analyzeFrame(
    bytes: Buffer,
    gate: any | null,
    filename: string,
    row: any,
    root: any,
    types: any,
    tsdk: OfflineTsdkContext,
    captureShareQueryCredentials = false,
): any {
    const sequence = Number(row?.sequence) || Number(filename.match(/^(\d+)/)?.[1]) || 0;
    const connectionId = Number(row?.connection_id) || 0;
    const timestampMs = Number(row?.timestamp_ms) || 0;
    const timestamp = timestampMs ? new Date(timestampMs).toISOString() : '';
    const direction = String(row?.direction || (/-send\.bin$/.test(filename) ? 'client_to_server' : 'server_to_client'));
    const rawSha256 = sha256(bytes);

    if (!gate) {
        return {
            sequence, connectionId, timestampMs, timestamp, direction, file: filename,
            frameBytes: bytes.length, rawSha256,
            messageType: 0, kind: 'unknown', service: '', method: '', rpcKey: '',
            eventName: '', clientSeq: '0', serverSeq: '0', errorCode: '0', errorMessage: '',
            cmd: null, activityId: '', protobufType: '',
            bodyBytes: 0, bodySha256: '',
            tsdkStatus: 'not-applicable', tsdkRoundtripIdentical: null,
            decodeStatus: 'gate-decode-failed', unknownFields: [], reencodedIdentical: null,
            summary: '', bodyWire: [], decoded: null, isNoise: false,
        };
    }

    const meta = gate.meta || {};
    const rawBody = Buffer.from(gate.body || []);
    const messageType = Number(meta.message_type) || 0;
    const service = String(meta.service_name || '');
    const method = String(meta.method_name || '');
    const rpcKey = service && method ? `${service}.${method}` : '';
    const clientSeq = String(meta.client_seq || '0');
    const serverSeq = String(meta.server_seq || '0');
    const errorCode = String(meta.error_code || '0');
    const errorMessage = String(meta.error_message || '');
    const kind = messageType === 1 ? 'request' : messageType === 2 ? 'response' : messageType === 3 ? 'notify' : 'unknown';

    let eventName = '';
    let workingBody = rawBody;
    let tsdkStatus = 'not-applicable';
    let tsdkRoundtripIdentical: boolean | null = null;
    let protobufType = '';
    let cmd: number | null = null;
    let activityId = '';
    let sensitiveDecoded: unknown;
    let decodeResult: ReturnType<typeof decodeProtoBody> = {
        decodeStatus: 'metadata-only',
        protobufType: '',
        decoded: null,
        unknownFields: [],
        reencodedIdentical: null,
        bodyWire: [],
    };

    if (messageType === 3) {
        if (rawBody.length) {
            try {
                const ev = types.EventMessage.decode(rawBody);
                eventName = String(ev.message_type || '');
                const evBody = Buffer.from(ev.body || []);
                workingBody = evBody;
                const evType = lookupTypeSafe(root, eventName);
                decodeResult = decodeProtoBody(evBody, evType, evType ? eventName : '', false, false);
                protobufType = decodeResult.protobufType;
            } catch (err: any) {
                decodeResult = {
                    decodeStatus: 'event-decode-failed',
                    protobufType: 'gatepb.EventMessage',
                    decoded: null,
                    unknownFields: [],
                    reencodedIdentical: false,
                    bodyWire: shallowWireFields(rawBody),
                    decodeError: String(err?.message || err).slice(0, 200),
                };
            }
        } else {
            decodeResult.decodeStatus = 'empty-body';
        }
    } else if (messageType === 1) {
        let decrypted = false;
        if (!rawBody.length) {
            tsdkStatus = 'empty';
            tsdkRoundtripIdentical = true;
            const resolved = resolveRpcType(root, service, method, true, rawBody);
            cmd = resolved.cmd;
            activityId = resolved.activityId;
            decodeResult = decodeProtoBody(rawBody, resolved.type, resolved.typeName, true, false,
                captureShareQueryCredentials && resolved.cmd === 92 ? decoded => { sensitiveDecoded = decoded; } : undefined);
            protobufType = decodeResult.protobufType;
        } else if (tsdk.available) {
            const dec = tsdk.decrypt(rawBody);
            if (dec.ok && isCleanProtobufWire(dec.bytes)) {
                const resolvedDec = resolveRpcType(root, service, method, true, dec.bytes);
                const attemptDec = decodeProtoBody(dec.bytes, resolvedDec.type, resolvedDec.typeName, true, true,
                    captureShareQueryCredentials && resolvedDec.cmd === 92 ? decoded => { sensitiveDecoded = decoded; } : undefined);
                if (attemptDec.decodeStatus === 'decoded-tsdk-protobuf' || attemptDec.decodeStatus === 'wire-only') {
                    workingBody = dec.bytes;
                    decrypted = true;
                    tsdkStatus = 'decrypted';
                    tsdkRoundtripIdentical = dec.roundtripIdentical;
                    cmd = resolvedDec.cmd;
                    activityId = resolvedDec.activityId;
                    decodeResult = attemptDec;
                    protobufType = decodeResult.protobufType;
                }
            }
            if (!decrypted) {
                if (isCleanProtobufWire(rawBody)) {
                    const resolvedPlain = resolveRpcType(root, service, method, true, rawBody);
                    const attemptPlain = decodeProtoBody(rawBody, resolvedPlain.type, resolvedPlain.typeName, true, false,
                        captureShareQueryCredentials && resolvedPlain.cmd === 92 ? decoded => { sensitiveDecoded = decoded; } : undefined);
                    if (attemptPlain.decodeStatus === 'decoded-protobuf') {
                        tsdkStatus = 'plaintext';
                        cmd = resolvedPlain.cmd;
                        activityId = resolvedPlain.activityId;
                        decodeResult = attemptPlain;
                        protobufType = decodeResult.protobufType;
                    } else {
                        tsdkStatus = dec.ok ? 'decrypted-unmatched' : 'decrypt-failed';
                        tsdkRoundtripIdentical = dec.ok ? dec.roundtripIdentical : false;
                        workingBody = dec.ok ? dec.bytes : rawBody;
                        decodeResult = {
                            decodeStatus: 'request-body-transformed-or-opaque',
                            protobufType: resolvedPlain.typeName,
                            decoded: null,
                            unknownFields: [],
                            reencodedIdentical: null,
                            bodyWire: shallowWireFields(workingBody),
                        };
                    }
                } else {
                    tsdkStatus = dec.ok ? 'decrypt-non-protobuf' : 'decrypt-failed';
                    tsdkRoundtripIdentical = dec.ok ? dec.roundtripIdentical : false;
                    decodeResult = {
                        decodeStatus: 'request-body-transformed-or-opaque',
                        protobufType: '',
                        decoded: null,
                        unknownFields: [],
                        reencodedIdentical: null,
                        bodyWire: [],
                    };
                }
            }
        } else {
            tsdkStatus = 'tsdk-unavailable';
            const resolvedPlain = resolveRpcType(root, service, method, true, rawBody);
            const attemptPlain = isCleanProtobufWire(rawBody)
                ? decodeProtoBody(rawBody, resolvedPlain.type, resolvedPlain.typeName, true, false,
                    captureShareQueryCredentials && resolvedPlain.cmd === 92 ? decoded => { sensitiveDecoded = decoded; } : undefined)
                : null;
            if (attemptPlain && attemptPlain.decodeStatus === 'decoded-protobuf') {
                tsdkStatus = 'plaintext';
                cmd = resolvedPlain.cmd;
                activityId = resolvedPlain.activityId;
                decodeResult = attemptPlain;
                protobufType = decodeResult.protobufType;
            } else {
                decodeResult = {
                    decodeStatus: 'request-body-transformed-or-opaque',
                    protobufType: resolvedPlain.typeName,
                    decoded: null,
                    unknownFields: [],
                    reencodedIdentical: null,
                    bodyWire: [],
                };
            }
        }
    } else if (messageType === 2) {
        tsdkStatus = 'plaintext';
        if (Number(errorCode) !== 0) {
            decodeResult = {
                decodeStatus: 'gateway-error',
                protobufType: '',
                decoded: null,
                unknownFields: [],
                reencodedIdentical: null,
                bodyWire: shallowWireFields(rawBody),
            };
        } else {
            const resolved = resolveRpcType(root, service, method, false, rawBody);
            cmd = resolved.cmd;
            activityId = resolved.activityId;
            decodeResult = decodeProtoBody(rawBody, resolved.type, resolved.typeName, false, false);
            protobufType = decodeResult.protobufType;
        }
    } else {
        decodeResult.decodeStatus = 'unknown-message-type';
    }

    const summary = summarizePayload(rpcKey, kind, cmd, decodeResult.decoded, eventName);
    const isNoise = NOISE_RPC_KEYS.has(rpcKey);
    const isYshf = activityId === '2026111708'
        || activityId === '2026111707'
        || (cmd !== null && !!YSHF_CMD_SPECS[cmd])
        || String(decodeResult.decoded?.group_id || '') === '2026111707'
        || String(decodeResult.decoded?.group?.activity?.activity_id || '') === '2026111707';

    return {
        sequence,
        connectionId,
        timestampMs,
        timestamp,
        direction,
        file: filename,
        frameBytes: bytes.length,
        rawSha256,
        messageType,
        kind,
        service,
        method,
        rpcKey,
        eventName,
        clientSeq,
        serverSeq,
        errorCode,
        errorMessage,
        cmd,
        cmdLabel: cmd !== null && YSHF_CMD_SPECS[cmd] ? YSHF_CMD_SPECS[cmd].label : '',
        activityId,
        protobufType,
        bodyBytes: rawBody.length,
        bodySha256: sha256(rawBody),
        tsdkStatus,
        tsdkRoundtripIdentical,
        decodeStatus: decodeResult.decodeStatus,
        decodeError: decodeResult.decodeError || '',
        unknownFields: decodeResult.unknownFields,
        reencodedIdentical: decodeResult.reencodedIdentical,
        summary,
        bodyWire: decodeResult.bodyWire,
        decoded: decodeResult.decoded,
        isNoise,
        isYshf,
        ...(captureShareQueryCredentials && sensitiveDecoded !== undefined ? { sensitiveDecoded } : {}),
    };
}

function pairFrameEvidence(frames: any[]): { rpcPairs: any[]; notifications: any[]; methodSummary: any[] } {
    const buckets = new Map<string, any[]>();
    const notifications: any[] = [];
    const rpcByKey = new Map<string, {
        rpcKey: string;
        service: string;
        method: string;
        cmd: number | null;
        cmdLabel: string;
        requestCount: number;
        responseCount: number;
        pairedCount: number;
        errorCount: number;
        decodedCount: number;
        isNoise: boolean;
        isYshf: boolean;
        sampleClientSeqs: string[];
        sampleFrames: number[];
    }>();

    const bumpSummary = (frame: any) => {
        if (!frame.rpcKey) return;
        const summaryKey = frame.cmd !== null ? `${frame.rpcKey}#cmd${frame.cmd}` : frame.rpcKey;
        let row = rpcByKey.get(summaryKey);
        if (!row) {
            row = {
                rpcKey: frame.rpcKey,
                service: frame.service,
                method: frame.method,
                cmd: frame.cmd,
                cmdLabel: frame.cmdLabel || '',
                requestCount: 0,
                responseCount: 0,
                pairedCount: 0,
                errorCount: 0,
                decodedCount: 0,
                isNoise: frame.isNoise,
                isYshf: frame.isYshf,
                sampleClientSeqs: [],
                sampleFrames: [],
            };
            rpcByKey.set(summaryKey, row);
        }
        if (frame.messageType === 1) row.requestCount++;
        if (frame.messageType === 2) {
            row.responseCount++;
            if (Number(frame.errorCode) !== 0) row.errorCount++;
        }
        if (frame.decodeStatus === 'decoded-protobuf' || frame.decodeStatus === 'decoded-tsdk-protobuf' || frame.decodeStatus === 'decoded-empty') {
            row.decodedCount++;
        }
        if (frame.isYshf) row.isYshf = true;
        if (frame.clientSeq && frame.clientSeq !== '0' && row.sampleClientSeqs.length < 8 && !row.sampleClientSeqs.includes(frame.clientSeq)) {
            row.sampleClientSeqs.push(frame.clientSeq);
        }
        if (row.sampleFrames.length < 8) row.sampleFrames.push(frame.sequence);
    };

    for (const frame of frames) {
        if (frame.messageType === 3) {
            notifications.push({
                sequence: frame.sequence,
                connectionId: frame.connectionId,
                timestamp: frame.timestamp,
                timestampMs: frame.timestampMs,
                file: frame.file,
                eventName: frame.eventName,
                protobufType: frame.protobufType,
                decodeStatus: frame.decodeStatus,
                summary: frame.summary,
                bodyBytes: frame.bodyBytes,
                bodySha256: frame.bodySha256,
                decoded: frame.decoded,
                bodyWire: frame.bodyWire,
                unknownFields: frame.unknownFields,
                reencodedIdentical: frame.reencodedIdentical,
            });
            continue;
        }
        if (![1, 2].includes(frame.messageType)) continue;
        bumpSummary(frame);
        if (!frame.clientSeq || frame.clientSeq === '0') {
            const orphanKey = `missing-seq|${frame.connectionId}|${frame.sequence}`;
            buckets.set(orphanKey, [frame]);
            continue;
        }
        const key = `${frame.connectionId}|${frame.clientSeq}`;
        const bucket = buckets.get(key) || [];
        bucket.push(frame);
        buckets.set(key, bucket);
    }

    const rpcPairs = [...buckets.values()].map((bucket: any[]) => {
        const requests = bucket.filter(frame => frame.messageType === 1).sort((a, b) => a.sequence - b.sequence);
        const responses = bucket.filter(frame => frame.messageType === 2).sort((a, b) => a.sequence - b.sequence);
        const request = requests.length === 1 ? requests[0] : null;
        const response = responses.length === 1 ? responses[0] : null;
        const missingSeq = !bucket[0].clientSeq || bucket[0].clientSeq === '0';
        const status = missingSeq
            ? 'missing-client-seq'
            : requests.length === 1 && responses.length === 1
                ? (request.service === response.service && request.method === response.method ? 'paired' : 'service-method-mismatch')
                : requests.length > 1 || responses.length > 1
                    ? 'ambiguous'
                    : requests.length ? 'request-only' : 'response-only';

        const primary = response || request || bucket[0];
        const cmd = response?.cmd ?? request?.cmd ?? null;
        const cmdLabel = response?.cmdLabel || request?.cmdLabel || '';
        const service = primary.service || request?.service || response?.service || '';
        const method = primary.method || request?.method || response?.method || '';
        const rpcKey = service && method ? `${service}.${method}` : '';
        const summaryKey = cmd !== null ? `${rpcKey}#cmd${cmd}` : rpcKey;
        if (status === 'paired' && rpcByKey.has(summaryKey)) {
            rpcByKey.get(summaryKey)!.pairedCount++;
        }

        const latencyMs = request && response && request.timestampMs && response.timestampMs
            ? Math.max(0, response.timestampMs - request.timestampMs)
            : null;

        // Nearby notifications are attached purely as temporal context (within 200ms and +3 frames after response)
        // and explicitly marked as proximity hints, never treated as client_seq-paired.
        const nearbyNotifications = response
            ? notifications
                .filter(n => n.connectionId === response.connectionId
                    && n.sequence > response.sequence
                    && n.sequence <= response.sequence + 3
                    && (!response.timestampMs || !n.timestampMs || Math.abs(n.timestampMs - response.timestampMs) <= 500))
                .map(n => ({
                    sequence: n.sequence,
                    file: n.file,
                    eventName: n.eventName,
                    summary: n.summary,
                    decodeStatus: n.decodeStatus,
                }))
            : [];

        const interleavedCount = request && response && response.sequence > request.sequence
            ? response.sequence - request.sequence - 1
            : 0;

        return {
            id: `${bucket[0].connectionId}:${bucket[0].clientSeq}:${request?.sequence ?? 0}-${response?.sequence ?? 0}`,
            connectionId: bucket[0].connectionId,
            clientSeq: bucket[0].clientSeq,
            status,
            service,
            method,
            rpcKey,
            cmd,
            cmdLabel,
            activityId: response?.activityId || request?.activityId || '',
            errorCode: response ? response.errorCode : '0',
            errorMessage: response ? response.errorMessage : '',
            latencyMs,
            interleavedCount,
            isNoise: Boolean(request?.isNoise || response?.isNoise),
            isYshf: Boolean(request?.isYshf || response?.isYshf),
            requestSummary: request?.summary || '',
            responseSummary: response?.summary || '',
            request: request ? {
                sequence: request.sequence,
                file: request.file,
                service: request.service,
                method: request.method,
                timestamp: request.timestamp,
                bodyBytes: request.bodyBytes,
                bodySha256: request.bodySha256,
                protobufType: request.protobufType,
                tsdkStatus: request.tsdkStatus,
                tsdkRoundtripIdentical: request.tsdkRoundtripIdentical,
                decodeStatus: request.decodeStatus,
                unknownFields: request.unknownFields,
                reencodedIdentical: request.reencodedIdentical,
                summary: request.summary,
            } : null,
            response: response ? {
                sequence: response.sequence,
                file: response.file,
                service: response.service,
                method: response.method,
                timestamp: response.timestamp,
                errorCode: response.errorCode,
                errorMessage: response.errorMessage,
                bodyBytes: response.bodyBytes,
                bodySha256: response.bodySha256,
                protobufType: response.protobufType,
                decodeStatus: response.decodeStatus,
                unknownFields: response.unknownFields,
                reencodedIdentical: response.reencodedIdentical,
                summary: response.summary,
            } : null,
            nearbyNotifications,
            candidateFrames: status === 'ambiguous' || status === 'service-method-mismatch'
                ? bucket.map(frame => ({
                    sequence: frame.sequence,
                    file: frame.file,
                    messageType: frame.messageType,
                    service: frame.service,
                    method: frame.method,
                }))
                : undefined,
            sortOrder: request?.sequence ?? response?.sequence ?? bucket[0].sequence,
        };
    }).sort((a, b) => a.sortOrder - b.sortOrder);

    const methodSummary = [...rpcByKey.values()].sort((a, b) => {
        if (a.isYshf !== b.isYshf) return a.isYshf ? -1 : 1;
        if (a.isNoise !== b.isNoise) return a.isNoise ? 1 : -1;
        return (b.requestCount + b.responseCount) - (a.requestCount + a.responseCount);
    });

    return { rpcPairs, notifications, methodSummary };
}

function shanghaiDateKey(timestampMs: number): string {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(timestampMs));
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function positiveShopGid(value: unknown): string {
    const text = String(value ?? '').trim();
    if (!/^[1-9]\d{0,18}$/.test(text)) return '';
    try { return BigInt(text) <= 9223372036854775807n ? text : ''; } catch { return ''; }
}

function maskedShopGid(shopGid: string): string {
    if (shopGid.length < 5) return '••••';
    return `${shopGid.slice(0, 2)}${'•'.repeat(Math.min(6, shopGid.length - 4))}${shopGid.slice(-2)}`;
}

function collectYshfFriendShopCandidates(frames: any[], rpcPairs: any[], sessionStartedAtMs: number, nowMs: number): any[] {
    const today = shanghaiDateKey(nowMs);
    if (!today) return [];

    const frameBySequence = new Map<number, any>(frames.map(frame => [frame.sequence, frame]));
    const latestByTarget = new Map<string, any>();
    for (const pair of rpcPairs) {
        if (pair.status !== 'paired'
            || pair.rpcKey !== 'gamepb.activitypb.ActivityService.Operate'
            || Number(pair.cmd) !== 92
            || Number(pair.errorCode) !== 0
            || !pair.request) continue;

        const request = frameBySequence.get(Number(pair.request.sequence));
        if (!request || request.messageType !== 1 || request.cmd !== 92 || !request.sensitiveDecoded) continue;
        if (shanghaiDateKey(request.timestampMs) !== today) continue;

        const decoded = request.sensitiveDecoded as any;
        const params = decoded?.params;
        const ark = params?.ark_biz_param;
        const shopGid = positiveShopGid(params?.shop_gid);
        const arkShopGid = positiveShopGid(ark?.shop_gid);
        const activityId = String(request.activityId || '');
        const arkActivityId = String(ark?.activity_id || '');
        const token = String(ark?.token ?? '').trim();
        if (!shopGid || shopGid !== arkShopGid || !activityId || activityId !== arkActivityId
            || !token || token.length > 256 || /\s/.test(token)) continue;

        const targetKey = `${shopGid}\u0000${token}`;
        const previous = latestByTarget.get(targetKey);
        if (previous && previous.timestampMs >= request.timestampMs) continue;

        const requestId = [sessionStartedAtMs, request.connectionId, request.clientSeq, request.sequence, request.timestampMs].join('|');
        const id = crypto.createHash('sha256').update(requestId).digest('hex').slice(0, 24);
        latestByTarget.set(targetKey, {
            id,
            timestamp: request.timestamp,
            timestampMs: request.timestampMs,
            requestSequence: request.sequence,
            connectionId: request.connectionId,
            clientSeq: request.clientSeq,
            maskedShopGid: maskedShopGid(shopGid),
            shopGid,
            arkToken: token,
        });
    }

    return [...latestByTarget.values()].sort((a, b) => b.timestampMs - a.timestampMs || b.requestSequence - a.requestSequence);
}

function readManifest(sessionDirectory: string): Map<string, any> {
    const manifestPath = path.join(sessionDirectory, 'manifest.jsonl');
    if (!fs.existsSync(manifestPath)) return new Map();
    const stat = fs.statSync(manifestPath);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) throw new Error('Helper manifest 超过扫描上限');
    const rows = new Map<string, any>();
    for (const line of fs.readFileSync(manifestPath, 'utf8').split(/\r?\n/).slice(-MAX_FILES)) {
        if (!line) continue;
        try { const row = JSON.parse(line); if (typeof row.file === 'string' && FRAME_RE.test(row.file)) rows.set(row.file, row); } catch {}
    }
    return rows;
}

async function scanHelperSessionInternal(inputPath: string, captureShareQueryCredentials = false, nowMs = Date.now()) {
    const sessionDirectory = path.resolve(String(inputPath || '').trim());
    if (!fs.existsSync(sessionDirectory) || !fs.statSync(sessionDirectory).isDirectory()) throw new Error('Helper 会话目录不存在');
    const sessionMetadata = (() => { try { return JSON.parse(fs.readFileSync(path.join(sessionDirectory, 'session.json'), 'utf8')); } catch { return {}; } })();
    if (Number(sessionMetadata.format_version) !== 2 || !String(sessionMetadata.content || '').includes('双向二进制消息')) throw new Error('目录不是 QQ Farm Code Helper v2 协议会话');
    const manifest = readManifest(sessionDirectory);
    if (!manifest.size) throw new Error('Helper manifest 中没有可解析的二进制帧记录');
    const root = await getRoot();
    const types = {
        GateMessage: root.lookupType('gatepb.Message'),
        EventMessage: root.lookupType('gatepb.EventMessage'),
        ActivityListReply: root.lookupType('gamepb.activitypb.ActivityListReply'),
        GetGroupReply: root.lookupType('gamepb.activitypb.GetGroupReply'),
        BulletinListReply: root.lookupType('gamepb.bulletinboardpb.GetBulletinListReply'),
        MugeListReply: root.lookupType('gamepb.activitypb.MugeListReply'),
        ActivityOperateReply: root.lookupType('gamepb.activitypb.ActivityOperateReply'),
    };
    const tsdk = await createOfflineTsdkContext();
    try {
        const files = fs.readdirSync(sessionDirectory).filter((name: string) => FRAME_RE.test(name)).sort((a: string, b: string) => Number(a.match(/^\d+/)?.[0]) - Number(b.match(/^\d+/)?.[0])).slice(-MAX_FILES);
        const activities: any[] = [];
        const frames: any[] = [];
        let frameCount = 0; let totalBytes = 0; let frameErrors = 0;
        const trafficStats = { activityListReplies: 0, activityGroupReplies: 0, activityOperateRequests: 0, plantRequests: 0, harvestRequests: 0, itemSellRequests: 0 };
        for (const filename of files) {
            const fullPath = path.join(sessionDirectory, filename);
            const parent = path.resolve(path.dirname(fullPath));
            if (parent !== path.resolve(sessionDirectory)) { frameErrors++; continue; }
            const stat = fs.statSync(fullPath);
            if (!stat.isFile() || stat.size > MAX_FRAME_BYTES) continue;
            if (totalBytes + stat.size > MAX_SESSION_BYTES) { frameErrors++; continue; }
            const manifestRow = manifest.get(filename);
            if (!manifestRow || !MANIFEST_FILE_PATTERN.test(String(manifestRow.file || ''))) { frameErrors++; continue; }
            frameCount++; totalBytes += stat.size;
            try {
                const bytes = fs.readFileSync(fullPath);
                let gate: any = null;
                try { gate = types.GateMessage.decode(bytes); } catch {}
                const method = String(gate?.meta?.method_name || '');
                const service = String(gate?.meta?.service_name || '');
                const messageType = Number(gate?.meta?.message_type);
                if (service === 'gamepb.activitypb.ActivityService' && method === 'List' && messageType === 2) trafficStats.activityListReplies++;
                if (service === 'gamepb.activitypb.ActivityService' && method === 'GetGroup' && messageType === 2) trafficStats.activityGroupReplies++;
                if (service === 'gamepb.activitypb.ActivityService' && method === 'Operate' && messageType === 1) trafficStats.activityOperateRequests++;
                if (service === 'gamepb.plantpb.PlantService' && method === 'Plant' && messageType === 1) trafficStats.plantRequests++;
                if (service === 'gamepb.plantpb.PlantService' && method === 'Harvest' && messageType === 1) trafficStats.harvestRequests++;
                if (service === 'gamepb.itempb.ItemService' && method === 'Sell' && messageType === 1) trafficStats.itemSellRequests++;
                const frameRecord = analyzeFrame(bytes, gate, filename, manifestRow, root, types, tsdk, captureShareQueryCredentials);
                frames.push(frameRecord);
                const activity = parseFrame(bytes, filename, manifestRow, types);
                if (activity) activities.push(activity);
            } catch { frameErrors++; }
        }
        if (!frameCount) throw new Error('Helper manifest 中没有匹配到安全的帧文件');
        const contextualBulletins = activities.filter(activity => activity.method === 'GetBulletinList').flatMap((activity: any) => activity.bulletins || []);
        const announcementByTitle = new Map<string, any>(contextualBulletins.map((item: any) => [String(item.title || '').replace(/[\s\p{P}]/gu, ''), item]));
        for (const activity of activities.filter(activity => activity.method === 'GetGroup')) {
            const detailName = String(activity.decoded?.group?.activity?.name || '');
            const announcement = announcementByTitle.get(detailName.replace(/[\s\p{P}]/gu, ''));
            if (announcement) activity.bulletins = [announcement];
        }
        const resourceManifest = mapExternalResources({ activities });
        const startedAtMs = Number(sessionMetadata.started_at_ms) || 0;
        const connections = (() => {
            const file = path.join(sessionDirectory, 'connections.jsonl');
            if (!fs.existsSync(file) || fs.statSync(file).size > MAX_INDEX_BYTES) return [];
            return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-100).flatMap((line: string) => { try { const row = JSON.parse(line); return [{ connectionId: Number(row.connection_id) || 0, timestamp: row.timestamp_ms ? new Date(Number(row.timestamp_ms)).toISOString() : '', codePresent: row.contains_code === true }]; } catch { return []; } });
        })();

        const { rpcPairs, notifications, methodSummary } = pairFrameEvidence(frames);
        const shareCandidates = captureShareQueryCredentials
            ? collectYshfFriendShopCandidates(frames, rpcPairs, startedAtMs, nowMs)
            : [];
        const frameStats = {
            total: frames.length,
            requests: frames.filter(f => f.messageType === 1).length,
            responses: frames.filter(f => f.messageType === 2).length,
            notifications: notifications.length,
            unknown: frames.filter(f => ![1, 2, 3].includes(f.messageType)).length,
            pairedCalls: rpcPairs.filter(p => p.status === 'paired').length,
            unpairedCalls: rpcPairs.filter(p => p.status !== 'paired').length,
            ambiguousCalls: rpcPairs.filter(p => p.status === 'ambiguous' || p.status === 'service-method-mismatch').length,
            decodedFrames: frames.filter(f => ['decoded-protobuf', 'decoded-tsdk-protobuf', 'decoded-empty'].includes(f.decodeStatus)).length,
            tsdkDecryptedRequests: frames.filter(f => f.messageType === 1 && f.tsdkStatus === 'decrypted').length,
            yshfCalls: rpcPairs.filter(p => p.isYshf).length,
            businessCalls: rpcPairs.filter(p => !p.isNoise).length,
            gatewayErrors: frames.filter(f => f.messageType === 2 && Number(f.errorCode) !== 0).length,
        };
        const compactFrames = frames.map(frame => {
            const publicFrame = { ...frame };
            delete publicFrame.sensitiveDecoded;
            if (!publicFrame.isNoise) return publicFrame;
            return { ...publicFrame, decoded: null, bodyWire: publicFrame.bodyWire.slice(0, 12) };
        });

        const session = {
            indexSchemaVersion: EVIDENCE_INDEX_SCHEMA_VERSION,
            source: 'qq-farm-code-helper',
            directory: sessionDirectory,
            id: path.basename(sessionDirectory),
            startedAt: startedAtMs ? new Date(startedAtMs).toISOString() : '',
            formatVersion: Number(sessionMetadata.format_version) || 0,
            frameCount,
            activityCount: activities.length,
            bytes: totalBytes,
            frameErrors,
            trafficStats,
            frameStats,
            decoderMeta: {
                tsdkAvailable: tsdk.available,
                tsdkPlatform: tsdk.platform,
                tsdkWasmSha256: tsdk.wasmSha256,
                tsdkError: tsdk.error,
                sourcePolicy: '仅依据会话目录中的 session.json、manifest.jsonl、connections.jsonl 与编号 .bin 帧；不读取 handshakes 握手 URL',
            },
            connections,
            activities: activities.sort((a, b) => b.sequence - a.sequence),
            frames: compactFrames,
            rpcPairs,
            notifications,
            methodSummary,
            resources: resourceManifest,
        };
        return { session, shareCandidates };
    } finally {
        tsdk.cleanup();
    }
}

async function scanHelperSession(inputPath: string) {
    const { session } = await scanHelperSessionInternal(inputPath);
    return session;
}

async function extractYshfFriendShopCandidates(inputPath: string, nowMs = Date.now()) {
    const { shareCandidates } = await scanHelperSessionInternal(inputPath, true, nowMs);
    return shareCandidates;
}

async function inspectSingleFrame(inputPath: string, filenameOrSeq: string | number) {
    const sessionDirectory = path.resolve(String(inputPath || '').trim());
    if (!fs.existsSync(sessionDirectory) || !fs.statSync(sessionDirectory).isDirectory()) throw new Error('Helper 会话目录不存在');
    const manifest = readManifest(sessionDirectory);
    let filename = '';
    if (typeof filenameOrSeq === 'number' || /^\d+$/.test(String(filenameOrSeq))) {
        const seq = Number(filenameOrSeq);
        for (const [name, row] of manifest.entries()) {
            if (Number(row.sequence) === seq) { filename = name; break; }
        }
    } else if (FRAME_RE.test(String(filenameOrSeq))) {
        filename = String(filenameOrSeq);
    }
    if (!filename || !manifest.has(filename)) throw new Error('指定帧在 Helper manifest 中不存在');
    const fullPath = path.join(sessionDirectory, filename);
    if (path.resolve(path.dirname(fullPath)) !== sessionDirectory) throw new Error('非法帧路径');
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size > MAX_FRAME_BYTES) throw new Error('帧文件超过读取上限');
    const bytes = fs.readFileSync(fullPath);
    const root = await getRoot();
    const types = {
        GateMessage: root.lookupType('gatepb.Message'),
        EventMessage: root.lookupType('gatepb.EventMessage'),
    };
    const tsdk = await createOfflineTsdkContext();
    try {
        let gate: any = null;
        try { gate = types.GateMessage.decode(bytes); } catch {}
        const record = analyzeFrame(bytes, gate, filename, manifest.get(filename), root, types, tsdk);
        const rawBody = Buffer.from(gate?.body || []);
        let wireTarget = rawBody;
        if (record.messageType === 3 && rawBody.length) {
            try { wireTarget = Buffer.from(types.EventMessage.decode(rawBody).body || []); } catch {}
        } else if (record.messageType === 1 && record.tsdkStatus === 'decrypted' && tsdk.available) {
            const dec = tsdk.decrypt(rawBody);
            if (dec.ok) wireTarget = dec.bytes;
        }
        return {
            ...record,
            detailedWireFields: wireTarget.length ? wireSummary(wireTarget, 0, 5) : [],
        };
    } finally {
        tsdk.cleanup();
    }
}

module.exports = {
    EVIDENCE_INDEX_SCHEMA_VERSION,
    scanHelperSession,
    extractYshfFriendShopCandidates,
    inspectSingleFrame,
    discoverResources,
    decodeEmbedded,
    decodeEmbeddedJson: decodeEmbedded,
    pairFrameEvidence,
};
