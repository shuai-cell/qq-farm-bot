const test = require('node:test');
const assert = require('node:assert/strict');
const protobuf = require('protobufjs');
const { loadProto, types } = require('../dist/utils/proto');

test.before(async () => { await loadProto(); });

test('snow click matches independent wire field numbers, including scene string at 3 and share id at 4', () => {
    const wire = protobuf.Writer.create()
        .uint32(8).int64(1001).uint32(18).string('fixture-openid')
        .uint32(26).string('10002').uint32(32).int64(31)
        .uint32(42).string('fixture-key').uint32(64).int32(1).finish();
    const request = types.ReportArkClickRequest.decode(wire);
    assert.equal(request.sharer_id.toString(), '1001');
    assert.equal(request.scene_id, '10002');
    assert.equal(request.share_cfg_id.toString(), '31');
    assert.equal(request.share_key, 'fixture-key');
    assert.equal(request.game_scene_id, 1);
    assert.deepEqual(Buffer.from(types.ReportArkClickRequest.encode(request).finish()), Buffer.from(wire));
    assert.doesNotThrow(() => types.ReportArkClickReply.decode(Buffer.alloc(0)));
});

function harness() {
    const calls = [];
    const user = { gid: 1001, openId: 'fixture-openid', globalSceneId: 1 };
    const config = { platform: 'qq' };
    let status = 'waiting_share';
    let shareId = 31;
    let active = true;
    const mocks = {
        '../dist/config/config': { CONFIG: config },
        '../dist/utils/network': { getUserState: () => user, sendMsgAsync: async (...args) => {
            const blocked = args[3]?.beforeSend?.();
            if (blocked) throw blocked;
            calls.push(args);
            return { body: Buffer.alloc(0) };
        } },
        '../dist/utils/utils': { toLong: value => require('long').fromString(String(value)) },
        '../dist/services/snow-share': { isSnowShareActive: () => active, getSnowShareState: async () => ({ status, share: { shareId } }) },
    };
    for (const [name, exports] of Object.entries(mocks)) {
        const id = require.resolve(name);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    }
    const id = require.resolve('../dist/services/snow-share-protocol');
    delete require.cache[id];
    return { api: require(id), calls, user, config, setStatus: value => { status = value; }, setShareId: value => { shareId = value; }, setActive: value => { active = value; } };
}
const link = '?uid=1001&openid=fixture-openid&share_source=31&doc_id=2002&share_key=fixture-key&swt=1';

test('A share reports the snow parameters and B click uses its own session and full link context', async () => {
    const fixture = harness();
    await fixture.api.reportSnowShare(link, Date.now() + 10000);
    assert.equal(fixture.calls[0][1], 'ReportShare');
    const share = types.ReportShareRequest.decode(fixture.calls[0][2]);
    assert.equal(share.field_1, 31);
    assert.equal(share.field_4, 2002);
    fixture.user.gid = 2002;
    fixture.user.openId = 'fixture-helper';
    await fixture.api.reportSnowShareClick(link, '2002', Date.now() + 10000);
    const click = types.ReportArkClickRequest.decode(fixture.calls[1][2]);
    assert.equal(fixture.calls[1][1], 'ReportArkClick');
    assert.equal(click.sharer_id.toString(), '1001');
    assert.equal(click.share_cfg_id.toString(), '31');
    assert.equal(click.scene_id, '10002');
    assert.equal(click.share_key, 'fixture-key');
    assert.equal(click.game_scene_id, 1);
});

test('identity, platform, scene, deadline and activity checks reject before any RPC', async () => {
    const fixture = harness();
    await assert.rejects(fixture.api.reportSnowShareClick(link, '1001', Date.now() + 1000));
    fixture.user.gid = 2002;
    await assert.rejects(fixture.api.reportSnowShare(link, Date.now() + 1000), /不属于/);
    await assert.rejects(fixture.api.reportSnowShareClick(link, '3003', Date.now() + 1000));
    fixture.user.globalSceneId = 2;
    await assert.rejects(fixture.api.reportSnowShareClick(link, '2002', Date.now() + 1000), /场景/);
    fixture.user.globalSceneId = 1;
    await assert.rejects(fixture.api.reportSnowShareClick(link, '2002', Date.now() - 1), /过期/);
    fixture.config.platform = 'wx';
    await assert.rejects(fixture.api.reportSnowShareClick(link, '2002', Date.now() + 1000));
    fixture.config.platform = 'qq';
    fixture.setActive(false);
    await assert.rejects(fixture.api.reportSnowShareClick(link, '2002', Date.now() + 1000));
    assert.equal(fixture.calls.length, 0);
});

test('existing invite caller retains semantic scene/share fields after schema correction', async () => {
    const fixture = harness();
    const inviteId = require.resolve('../dist/services/invite');
    delete require.cache[inviteId];
    const invite = require(inviteId);
    await invite.sendReportArkClick('1001', 'fixture-openid', '31');
    const request = types.ReportArkClickRequest.decode(fixture.calls[0][2]);
    assert.equal(request.scene_id, '1256');
    assert.equal(request.share_cfg_id.toString(), '31');
    assert.equal(Object.hasOwn(request, 'share_key'), false);
});

test('A rechecks current entitlement and refuses a changed share configuration before reporting', async () => {
    const fixture = harness();
    for (const status of ['claimable', 'claimed', 'blocked', 'unknown']) {
        fixture.setStatus(status);
        const result = await fixture.api.reportSnowShare(link, Date.now() + 1000);
        assert.equal(result.status, status);
    }
    fixture.setStatus('waiting_share');
    fixture.setShareId(32);
    await assert.rejects(fixture.api.reportSnowShare(link, Date.now() + 1000), /不一致/);
    assert.equal(fixture.calls.length, 0);
});

test('dispatch hooks recheck activity, identity, scene and deadline after the network queue', async () => {
    const fixture = harness();
    const deadline = Date.now() + 10000;
    await fixture.api.reportSnowShare(link, deadline);
    const shareGuard = fixture.calls[0][3].beforeSend;
    assert.equal(shareGuard(), null);
    fixture.user.openId = 'changed-context';
    assert.ok(shareGuard() instanceof Error);
    fixture.user.gid = 2002;
    await fixture.api.reportSnowShareClick(link, '2002', deadline);
    const clickGuard = fixture.calls[1][3].beforeSend;
    assert.equal(clickGuard(), null);
    fixture.user.globalSceneId = 2;
    assert.ok(clickGuard() instanceof Error);
    fixture.user.globalSceneId = 1;
    fixture.setActive(false);
    assert.ok(clickGuard() instanceof Error);
    fixture.setActive(true);
    const realNow = Date.now;
    try {
        Date.now = () => deadline;
        assert.ok(clickGuard() instanceof Error);
    } finally { Date.now = realNow; }
});
