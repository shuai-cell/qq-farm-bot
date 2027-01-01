const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const root = new protobuf.Root().loadSync(['visitpb.proto', 'dogpb.proto']
    .map(name => path.join(__dirname, '../src/proto', name)), { keepCase: true }).resolveAll();
const type = name => root.lookupType(`gamepb.${name}`);

test('直接换岗返回新旧两只犬，未发生替换时 f2 缺省', () => {
    const reply = type('dogpb.DeployDogReply');
    const wire = protobuf.Writer.create().uint32(8).int64(90031).uint32(16).int64(90001).finish();
    const result = reply.decode(wire);
    assert.equal(Number(result.dog_id), 90031);
    assert.equal(Number(result.previous_dog_id), 90001);
    assert.deepEqual(reply.encode(result).finish(), wire);
    assert.equal(Object.hasOwn(reply.decode(wire.subarray(0, 4)), 'previous_dog_id'), false);
});

test('犬装扮通知、犬详情、查看新犬回执各自独立', () => {
    const skin = protobuf.Writer.create().uint32(8).int64(90042).uint32(24).int32(1).finish();
    const notify = type('dogpb.DogSkinChangeNotify').decode(protobuf.Writer.create().uint32(8).int64(90031).uint32(18).bytes(skin).finish());
    assert.equal(Number(notify.dog_id), 90031);
    assert.equal(Number(notify.skin.skin_id), 90042);
    const info = type('dogpb.DogInfo').decode(protobuf.Writer.create().uint32(98).bytes(skin).uint32(106).bytes([32, 3]).finish());
    assert.deepEqual(info.skin, notify.skin);
    assert.equal(Number(info.field_13.field_4), 3);
    assert.deepEqual(type('dogpb.ViewDogRequest').encode({ dog_id: 90003 }).finish(), protobuf.Writer.create().uint32(8).int64(90003).finish());
    assert.equal(type('dogpb.ViewDogReply').encode({}).finish().length, 0);
});

test('访问原因 5 独立于农场社交事件 f4 的 72 小时差值', () => {
    assert.equal(root.lookupEnum('gamepb.visitpb.EnterReason').values.ENTER_REASON_5, 5);
    const event = type('plantpb.FarmSocialEventInfo').decode(protobuf.Writer.create().uint32(8).int64(6011)
        .uint32(24).int64(1797091076).uint32(32).int64(1797350276).finish());
    assert.equal(Number(event.expire_at) - Number(event.put_time), 259200);
});

test('好友帮工按本次入口发送 f4，缺省仍为普通好友 2', async () => {
    const ts = require('typescript');
    require.extensions['.ts'] = (module, filename) => {
        const source = require('node:fs').readFileSync(filename, 'utf8');
        const output = ts.transpileModule(source, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
        }).outputText;
        module._compile(output, filename);
    };
    const calls = [];
    const types = {
        VisitEnterRequest: type('visitpb.EnterRequest'), VisitEnterReply: type('visitpb.EnterReply'),
        FarmingRequest: type('plantpb.FarmingRequest'), FarmingReply: type('plantpb.FarmingReply'),
    };
    const mock = (name, exports) => { require.cache[require.resolve(`../src/${name}`)] = { loaded: true, exports }; };
    mock('utils/proto', { types });
    mock('utils/network', {
        networkEvents: new (require('node:events').EventEmitter)(),
        getUserState: () => ({ exp: 0 }),
        sendMsgAsync: async (_service, method, body) => {
            calls.push([method, body]);
            return { body: Buffer.alloc(0) };
        },
    });
    mock('utils/utils', { toLong: Number, toNum: Number });
    mock('config/config', {});
    mock('services/dog-skill-gifts', { getFarmingSkillGiftCount: () => 0 });
    mock('services/friend/gid-manager', {});
    mock('services/friend/pet-cache', { recordFriendDogFromEnterReply() {} });
    mock('services/friend/scheduler', { updateOperationLimits() {} });
    const { enterFriendFarm, helpFarming } = require('../src/services/friend/api');
    for (const reason of [5, 1, undefined]) {
        await enterFriendFarm(17, 'normal', reason);
        await helpFarming(17, [3, 4], false, reason);
        const [[enter, request], [farm, action]] = calls.splice(0);
        assert.deepEqual([enter, farm], ['Enter', 'Farming']);
        assert.equal(types.VisitEnterRequest.decode(request).reason, reason ?? 2);
        const decoded = types.FarmingRequest.decode(action);
        assert.equal(decoded.reason, reason ?? 2);
        assert.equal(decoded.host_type, 0);
        assert.deepEqual(decoded.clear_farm_social_item_ids, []);
    }
});
