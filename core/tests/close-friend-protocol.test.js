const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/closefriendpb.proto'), { keepCase: true }).resolveAll();
const type = name => root.lookupType(`gamepb.closefriendpb.${name}`);
const encode = (name, input) => type(name).encode(type(name).fromObject(input)).finish();

test('密友服务覆盖 10 个已观测 RPC，申请已读使用 packed gid，领奖保留显式零', () => {
    const service = root.lookupService('gamepb.closefriendpb.CloseFriendService');
    const requests = {
        GetCloseFriends: [{}, ''], GetCloseFriendApplications: [{}, ''],
        MarkCloseFriendApplicationsViewed: [{ gids: [150] }, '0a029601'],
        AcceptCloseFriend: [{ gid: 150 }, '089601'], GetCloseFriendCandidates: [{}, ''],
        MarkCloseFriendCandidatesViewed: [{}, ''], GetCloseFriendInteractions: [{ field_1: 1 }, '0801'],
        MarkCloseFriendInteractionsViewed: [{ field_1: 1 }, '0801'],
        ClaimCloseFriendReward: [{ gid: 150, field_2: 0, field_3: 1 }, '08960110001801'],
        SetCloseFriendRemark: [{ gid: 150, remark: '搭子' }, '0896011206e690ade5ad90'],
    };
    for (const [method, [value, hex]] of Object.entries(requests)) {
        assert.equal(service.methods[method].requestType, `${method}Request`);
        assert.equal(service.methods[method].responseType, `${method}Reply`);
        assert.equal(encode(`${method}Request`, value).toString('hex'), hex);
    }
});

test('双端关系 f5 是单向备注，f15 为空；领奖前 f10=1，之后缺省', () => {
    for (const [gid, remark, pending] of [[1, '', true], [1, '搭子', false], [2, '', false]]) {
        const friend = protobuf.Writer.create().uint32(8).int64(gid).uint32(16).int32(4);
        if (remark) friend.uint32(42).string(remark);
        friend.uint32(56).int32(130).uint32(64).int32(400);
        if (pending) friend.uint32(80).int32(1);
        const wire = protobuf.Writer.create().uint32(10).bytes(friend.uint32(122).string('').finish()).finish();
        const reply = type('GetCloseFriendsReply').decode(wire);
        const entry = reply.friends[0];
        assert.equal(entry.remark, remark);
        assert.equal(entry.field_15, '');
        assert.equal(Object.hasOwn(entry, 'reward_flag'), pending);
        assert.deepEqual([Number(entry.field_7), Number(entry.field_8)], [130, 400]);
        assert.deepEqual(encode('GetCloseFriendsReply', reply), wire);
    }
});

test('密友四种通知的申请、关系和互动字段各自独立', () => {
    assert.equal(encode('CloseFriendCandidateAvailableNotify', { field_1: 1 }).toString('hex'), '0801');
    assert.equal(encode('CloseFriendApplicationReceivedNotify', { application: { gid: 1, applied_at: 150 }, field_2: 1 }).toString('hex'), '0a0508013096011001');
    assert.equal(encode('CloseFriendRelationChangeNotify', { gid: 1, relation_type: 4 }).toString('hex'), '08011004');
    assert.equal(encode('CloseFriendNewInteractionNotify', { field_1: 1, field_3: 1 }).toString('hex'), '08011801');
});
