const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { scanHelperSession, extractYshfFriendShopCandidates } = require('../dist/services/helper-protocol-capture');
const captureSettings = require('../dist/services/protocol-capture-settings');
const { mapExternalResources } = require('../dist/services/helper-resource-mappings');
const { types, loadProto } = require('../dist/utils/proto');
let loadedTypes;
test.before(async () => { await loadProto(); loadedTypes = types; });

test('Helper capture settings persist the configurable session path and stay within limits', { concurrency: false }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-capture-settings-'));
    const priorFile = process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE;
    const priorRuntime = process.env.FARM_RUNTIME_DIR;
    try {
        process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
        delete process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE;
        const sessionPath = path.join(dir, 'session-fixture');
        const saved = captureSettings.saveSettings({ helperSessionDirectory: sessionPath, retentionDays: 99999, maxBytes: 42 });
        assert.equal(saved.helperSessionDirectory, sessionPath);
        assert.equal(saved.retentionDays, 3650);
        assert.equal(saved.maxBytes, 1024 * 1024);
        assert.equal(captureSettings.helperAssetDirectory(sessionPath), path.join(dir, 'runtime', 'protocol-captures', crypto.createHash('sha256').update(sessionPath.toLowerCase()).digest('hex').slice(0, 16), 'assets'));
        assert.deepEqual(captureSettings.getSettings(), saved);
    } finally {
        if (priorFile === undefined) delete process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE;
        else process.env.FARM_PROTOCOL_CAPTURE_SETTINGS_FILE = priorFile;
        if (priorRuntime === undefined) delete process.env.FARM_RUNTIME_DIR;
        else process.env.FARM_RUNTIME_DIR = priorRuntime;
    }
});

function makeSession(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-helper-capture-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.writeFileSync(path.join(directory, 'session.json'), JSON.stringify({ format_version: 2, started_at_ms: 1795624137192, content: '每条连接的完整 QQ 农场 WebSocket 握手 URL，以及已去除帧封装的双向二进制消息' }));
    fs.mkdirSync(path.join(directory, 'handshakes'));
    fs.writeFileSync(path.join(directory, 'connections.jsonl'), `${JSON.stringify({ connection_id: 1, timestamp_ms: 1795624684671, url_file: 'handshakes/connection-000001-url.txt', size: 120, contains_code: true })}\n`);
    fs.writeFileSync(path.join(directory, 'handshakes', 'connection-000001-url.txt'), 'sensitive handshake file is intentionally not read by scanner');
    return directory;
}
function gateResponse(method, body, seq = 1, service = 'gamepb.activitypb.ActivityService') {
    return Buffer.from(loadedTypes.GateMessage.encode({ meta: { service_name: service, method_name: method, message_type: 2, error_code: 0, server_seq: seq }, body }).finish());
}
function gateRequest(method, body, seq, service = 'gamepb.activitypb.ActivityService') {
    return Buffer.from(loadedTypes.GateMessage.encode({ meta: { service_name: service, method_name: method, message_type: 1, error_code: 0, client_seq: seq }, body }).finish());
}

test('Helper session scan decodes actual ActivityData and Muge List reply schemas', async t => {
    const directory = makeSession(t);

    // Use a compact generated Muge List protobuf fixture with the same wire layout.
    const root = loadedTypes.GetGroupReply.root;
    const MugeListReply = root.lookupType('gamepb.activitypb.MugeListReply');
    const list = Buffer.from(MugeListReply.encode({ groups: [{ head: { id: '2026111707', name: '以薯换福' }, children: [{ head: { id: '2026111708', name: '以薯换福' }, extra: Buffer.from(JSON.stringify({ uid: 'YiShuHuanFuMainUI', tips: { title: '活动说明', txt: ['红薯种入普通农田，成熟后收获红薯和蜜薯。'] } })) }, { head: { id: '2026111709', name: '以薯换福' } }] }] }).finish());
    const GetGroupReply = root.lookupType('gamepb.activitypb.GetGroupReply');
    const detail = Buffer.from(GetGroupReply.encode({ group: { activity: { activity_id: '2026111707', name: '以薯换福' }, children: [{ activity: { activity_id: '2026111708', group_id: '2026111707', name: '以薯换福', type: 26, extra: Buffer.from(JSON.stringify({ uid: 'YiShuHuanFuMainUI', tips: { title: '活动说明', txt: ['红薯成熟后额外收获蜜薯。'] } })) } }, { activity: { activity_id: '2026111709', group_id: '2026111707', name: '以薯换福', type: 6 } }] } }).finish());
    const bulletinType = loadedTypes.GetBulletinListReply;
    const bulletin = Buffer.from(bulletinType.encode({ bulletins: [{ id: '26112401', title: '以薯换福', status: 1, type: 2, image_url: 'https://cdn-resource.nqf.qq.com/uploads/gengxingonggao_bn.png' }] }).finish());
    const frames = [gateResponse('List', list, 1), gateResponse('GetGroup', detail, 2), gateResponse('GetBulletinList', bulletin, 3, 'gamepb.bulletinboardpb.BulletinBoardService')];
    const rows = frames.map((body, index) => ({ sequence: index + 1, connection_id: 1, timestamp_ms: 1795624684844 + index, direction: 'server_to_client', file: `${String(index + 1).padStart(6, '0')}-recv.bin`, size: body.length }));
    frames.forEach((body, index) => fs.writeFileSync(path.join(directory, rows[index].file), body));
    fs.writeFileSync(path.join(directory, 'manifest.jsonl'), `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
    const result = await scanHelperSession(directory);
    assert.equal(result.source, 'qq-farm-code-helper');
    assert.equal(result.frameCount, 3);
    assert.equal(result.activityCount, 3);
    assert.equal(result.connections.length, 1);
    assert.equal(result.connections[0].codePresent, true);
    const listActivity = result.activities.find(row => row.method === 'List');
    const getGroup = result.activities.find(row => row.method === 'GetGroup');
    const bulletinActivity = result.activities.find(row => row.method === 'GetBulletinList');
    assert.ok(listActivity.activityIds.includes('2026111707'));
    assert.ok(listActivity.activityIds.includes('2026111708'));
    assert.equal(listActivity.alternateDecoded.groups[0].head.name, '以薯换福');
    assert.ok(getGroup.decoded.group.children[0].activity.extra.tips.txt[0].includes('蜜薯'));
    assert.equal(getGroup.bodyBase64.length > 0, true);
    assert.ok(getGroup.rawWireFields.length > 0);
    assert.equal(result.activities.some(row => JSON.stringify(row).includes('sensitive handshake')), false);
    assert.equal(listActivity.urls.length, 0);
    assert.equal(bulletinActivity.bulletins[0].title, '以薯换福');
    assert.equal(bulletinActivity.bulletins[0].resourceUrl, 'https://cdn-resource.nqf.qq.com/uploads/gengxingonggao_bn.png');
    assert.ok(result.resources.some(item => item.resourceUrl === 'https://cdn-resource.nqf.qq.com/uploads/gengxingonggao_bn.png'));
});

test('Helper resource paths remain explicitly unresolved until a matching client bundle manifest is supplied', () => {
    const resources = mapExternalResources({ activities: [{ activityIds: ['2026111708'], resourcePaths: ['gui/texture/yishuhuanfu/icon/spriteFrame'], urls: ['https://cdn-resource.nqf.qq.com/a.png'] }] });
    assert.equal(resources.find(item => item.resourcePath.includes('yishuhuanfu')).mappingSource, 'cocos-path-unresolved');
    assert.equal(resources.find(item => item.resourceUrl)?.resourceUrl, 'https://cdn-resource.nqf.qq.com/a.png');
});

test('Helper scanner rejects internal captures and incomplete manifests', async t => {
    const directory = makeSession(t);
    fs.writeFileSync(path.join(directory, 'manifest.jsonl'), `${JSON.stringify({ sequence: 1, connection_id: 1, timestamp_ms: 1, direction: 'server_to_client', file: 'bad.bin', size: 10 })}\n`);
    await assert.rejects(scanHelperSession(directory), /没有可解析的二进制帧记录/);
});

test('Helper scanner pairs frames strictly by client_seq, separates notifications, flags ambiguity, and decrypts TSDK requests', async t => {
    const { inspectSingleFrame } = require('../dist/services/helper-protocol-capture');
    const { TsdkRuntime } = require('../dist/utils/tsdk-runtime');
    const directory = makeSession(t);
    const tsdkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-helper-tsdk-test-'));
    t.after(() => fs.rmSync(tsdkDir, { recursive: true, force: true }));
    const tsdk = new TsdkRuntime({ platform: 'qq', accountId: 'fixture', dataDir: tsdkDir });
    await tsdk.init();
    t.after(() => tsdk.destroy());

    const root = loadedTypes.GetGroupReply.root;
    const YshfSellRequest = root.lookupType('gamepb.activitypb.YshfSellRequest');
    const ActivityOperateReply = root.lookupType('gamepb.activitypb.ActivityOperateReply');
    const ItemNotify = root.lookupType('gamepb.itempb.ItemNotify');
    const HeartbeatRequest = root.lookupType('gamepb.userpb.HeartbeatRequest');
    const HeartbeatReply = root.lookupType('gamepb.userpb.HeartbeatReply');

    const sellReqPlain = Buffer.from(YshfSellRequest.encode({ activity_id: '2026111708', cmd: 93, params: { shop_gid: '100861234', count: '660' } }).finish());
    const sellReqEnc = tsdk.transform(sellReqPlain, false);
    const sellReplyPlain = Buffer.from(ActivityOperateReply.encode({ activity_id: '2026111708', operate_type: 93, yshf_sell: { count: '660', price: '241', total: '159060', quota: '7340', balance: '226700' } }).finish());
    const itemNotifyBody = Buffer.from(loadedTypes.EventMessage.encode({ message_type: 'gamepb.itempb.ItemNotify', body: ItemNotify.encode({ items: [{ item: { id: '20307', count: '28' }, delta: '28' }] }).finish() }).finish());
    const hbReqEnc = tsdk.transform(Buffer.from(HeartbeatRequest.encode({ gid: '10001', client_version: '1.17.1' }).finish()), false);
    const hbReply = Buffer.from(HeartbeatReply.encode({ server_time: '1795708973' }).finish());

    const gate = (meta, body) => Buffer.from(loadedTypes.GateMessage.encode({ meta, body }).finish());
    const rawFrames = [
        // Interleaved: seq 121 request (frame 1), heartbeat seq 122 request/response (frames 2,3), seq 121 response (frame 4), ItemNotify (frame 5)
        { dir: 'client_to_server', file: '000001-send.bin', ts: 1795708973000, bytes: gate({ service_name: 'gamepb.activitypb.ActivityService', method_name: 'Operate', message_type: 1, client_seq: 121, error_code: 0 }, sellReqEnc) },
        { dir: 'client_to_server', file: '000002-send.bin', ts: 1795708973005, bytes: gate({ service_name: 'gamepb.userpb.UserService', method_name: 'Heartbeat', message_type: 1, client_seq: 122, error_code: 0 }, hbReqEnc) },
        { dir: 'server_to_client', file: '000003-recv.bin', ts: 1795708973010, bytes: gate({ service_name: 'gamepb.userpb.UserService', method_name: 'Heartbeat', message_type: 2, client_seq: 122, error_code: 0 }, hbReply) },
        { dir: 'server_to_client', file: '000004-recv.bin', ts: 1795708973020, bytes: gate({ service_name: 'gamepb.activitypb.ActivityService', method_name: 'Operate', message_type: 2, client_seq: 121, error_code: 0 }, sellReplyPlain) },
        { dir: 'server_to_client', file: '000005-recv.bin', ts: 1795708973025, bytes: gate({ service_name: '', method_name: '', message_type: 3, client_seq: 0, error_code: 0 }, itemNotifyBody) },
        // Unpaired request (seq 125) and ambiguous duplicate client_seq (seq 126)
        { dir: 'client_to_server', file: '000006-send.bin', ts: 1795708973030, bytes: gate({ service_name: 'gamepb.sharepb.ShareService', method_name: 'CheckCanShare', message_type: 1, client_seq: 125, error_code: 0 }, Buffer.alloc(0)) },
        { dir: 'client_to_server', file: '000007-send.bin', ts: 1795708973040, bytes: gate({ service_name: 'gamepb.sharepb.ShareService', method_name: 'CheckCanShare', message_type: 1, client_seq: 126, error_code: 0 }, Buffer.alloc(0)) },
        { dir: 'client_to_server', file: '000008-send.bin', ts: 1795708973045, bytes: gate({ service_name: 'gamepb.sharepb.ShareService', method_name: 'CheckCanShare', message_type: 1, client_seq: 126, error_code: 0 }, Buffer.alloc(0)) },
        // Opaque non-protobuf request body should not be misrepresented as plaintext protobuf
        { dir: 'client_to_server', file: '000009-send.bin', ts: 1795708973050, bytes: gate({ service_name: 'gamepb.unknownpb.UnknownService', method_name: 'Mystery', message_type: 1, client_seq: 127, error_code: 0 }, Buffer.from([0xff, 0xff, 0xff, 0xff, 0xfe])) },
    ];

    const manifestLines = rawFrames.map((item, index) => {
        fs.writeFileSync(path.join(directory, item.file), item.bytes);
        return JSON.stringify({ sequence: index + 1, connection_id: 1, timestamp_ms: item.ts, direction: item.dir, file: item.file, size: item.bytes.length });
    });
    fs.writeFileSync(path.join(directory, 'manifest.jsonl'), `${manifestLines.join('\n')}\n`);

    const result = await scanHelperSession(directory);
    assert.equal(result.frameCount, 9);
    assert.equal(result.frameStats.pairedCalls, 2);
    assert.equal(result.frameStats.notifications, 1);
    assert.equal(result.frameStats.ambiguousCalls, 1);

    const sellPair = result.rpcPairs.find(pair => pair.clientSeq === '121');
    assert.ok(sellPair);
    assert.equal(sellPair.status, 'paired');
    assert.equal(sellPair.cmd, 93);
    assert.equal(sellPair.request.sequence, 1);
    assert.equal(sellPair.response.sequence, 4);
    assert.equal(sellPair.interleavedCount, 2);
    assert.equal(sellPair.request.tsdkStatus, 'decrypted');
    assert.equal(sellPair.request.tsdkRoundtripIdentical, true);
    assert.equal(sellPair.request.decodeStatus, 'decoded-tsdk-protobuf');
    assert.equal(sellPair.response.decodeStatus, 'decoded-protobuf');
    assert.match(sellPair.responseSummary, /卖出 660/);
    assert.equal(sellPair.nearbyNotifications.length, 1);
    assert.equal(sellPair.nearbyNotifications[0].sequence, 5);

    // Ensure shop_gid is redacted in decoded request frame
    const reqFrame = result.frames.find(f => f.sequence === 1);
    assert.equal(reqFrame.decoded.params.shop_gid, '[redacted]');
    assert.equal(reqFrame.decoded.params.count, '660');

    const unpaired = result.rpcPairs.find(pair => pair.clientSeq === '125');
    assert.equal(unpaired.status, 'request-only');
    const ambiguous = result.rpcPairs.find(pair => pair.clientSeq === '126');
    assert.equal(ambiguous.status, 'ambiguous');
    assert.equal(ambiguous.candidateFrames.length, 2);
    const opaqueFrame = result.frames.find(f => f.sequence === 9);
    assert.equal(opaqueFrame.decodeStatus, 'request-body-transformed-or-opaque');
    assert.equal(opaqueFrame.decoded, null);

    const inspected = await inspectSingleFrame(directory, 1);
    assert.equal(inspected.file, '000001-send.bin');
    assert.equal(inspected.cmd, 93);
    assert.ok(Array.isArray(inspected.detailedWireFields));
    assert.ok(inspected.detailedWireFields.some(f => f.field === 193));
});

test('share-card probe extracts current-day successful cmd92 credentials while general scan keeps them redacted', async t => {
    const directory = makeSession(t);
    const tsdkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-helper-share-probe-'));
    t.after(() => fs.rmSync(tsdkDir, { recursive: true, force: true }));
    const { TsdkRuntime } = require('../dist/utils/tsdk-runtime');
    const tsdk = new TsdkRuntime({ platform: 'qq', accountId: 'share-probe-fixture', dataDir: tsdkDir });
    await tsdk.init();
    t.after(() => tsdk.destroy());

    const root = loadedTypes.GetGroupReply.root;
    const requestType = root.lookupType('gamepb.activitypb.YshfShopQueryRequest');
    const replyType = root.lookupType('gamepb.activitypb.ActivityOperateReply');
    const tokenOne = 'a'.repeat(36);
    const tokenTwo = 'b'.repeat(36);
    const targetOne = '987654321';
    const targetTwo = '987654322';
    const encodeRequest = (gid, token) => tsdk.transform(Buffer.from(requestType.encode({
        activity_id: '2026111708',
        cmd: 92,
        params: { shop_gid: gid, ark_biz_param: { activity_id: '2026111708', shop_gid: gid, token } },
    }).finish()), false);
    const encodeReply = gid => Buffer.from(replyType.encode({
        activity_id: '2026111708',
        operate_type: 92,
        yshf_shop: { quote: { shop: { gid, name: 'friend', level: 1 }, base_price: '120', bonus_price: '30', quota: '8000' }, can_sell: true },
    }).finish());
    const frameRows = [];
    const addCall = (sequence, clientSeq, timestampMs, gid, token, errorCode = 0, includeResponse = true) => {
        const requestFile = `${String(sequence).padStart(6, '0')}-send.bin`;
        const requestBytes = gateRequest('Operate', encodeRequest(gid, token), clientSeq);
        fs.writeFileSync(path.join(directory, requestFile), requestBytes);
        frameRows.push({ sequence, connection_id: 1, timestamp_ms: timestampMs, direction: 'client_to_server', file: requestFile, size: requestBytes.length });
        if (includeResponse) {
            const responseFile = `${String(sequence + 1).padStart(6, '0')}-recv.bin`;
            const responseBytes = Buffer.from(loadedTypes.GateMessage.encode({
                meta: { service_name: 'gamepb.activitypb.ActivityService', method_name: 'Operate', message_type: 2, error_code: errorCode, client_seq: clientSeq, server_seq: clientSeq },
                body: encodeReply(gid),
            }).finish());
            fs.writeFileSync(path.join(directory, responseFile), responseBytes);
            frameRows.push({ sequence: sequence + 1, connection_id: 1, timestamp_ms: timestampMs + 20, direction: 'server_to_client', file: responseFile, size: responseBytes.length });
        }
    };

    const now = Date.parse('2026-12-01T04:00:00.000Z');
    addCall(1, 101, Date.parse('2026-12-01T03:50:00.000Z'), targetOne, tokenOne);
    addCall(3, 102, Date.parse('2026-12-01T03:55:00.000Z'), targetOne, tokenOne);
    addCall(5, 103, Date.parse('2026-12-01T03:56:00.000Z'), targetTwo, tokenTwo);
    addCall(7, 104, Date.parse('2026-11-30T15:50:00.000Z'), '987654323', 'c'.repeat(36));
    addCall(9, 105, Date.parse('2026-12-01T03:57:00.000Z'), '987654324', 'd'.repeat(36), 17);
    addCall(11, 106, Date.parse('2026-12-01T03:58:00.000Z'), '987654325', 'e'.repeat(36), 0, false);
    fs.writeFileSync(path.join(directory, 'manifest.jsonl'), `${frameRows.map(row => JSON.stringify(row)).join('\n')}\n`);

    const candidates = await extractYshfFriendShopCandidates(directory, now);
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].shopGid, targetTwo);
    assert.equal(candidates[0].arkToken, tokenTwo);
    assert.equal(candidates[1].shopGid, targetOne);
    assert.equal(candidates[1].arkToken, tokenOne);
    assert.equal(candidates[1].requestSequence, 3);

    const generalScan = await scanHelperSession(directory);
    assert.equal(generalScan.frames.find(frame => frame.sequence === 3).decoded.params.ark_biz_param.token, '[redacted]');
    const serializedScan = JSON.stringify(generalScan);
    assert.equal(serializedScan.includes(tokenOne), false);
    assert.equal(serializedScan.includes(targetOne), false);
});
