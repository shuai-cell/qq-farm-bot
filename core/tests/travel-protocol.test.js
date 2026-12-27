const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { createTravelService } = require('../dist/services/activity-center/travel');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/travel-capture.json'), 'utf8'));
const hex = (value) => Buffer.from(String(value || ''), 'hex');
const pack = (type, value) => Buffer.from(type.encode(type.fromObject(value)).finish()).toString('hex');

const TYPE_NAMES = [
    'TravelData',
    'GetTravelInfoReply',
    'GetTravelRedDotReply',
    'GetTravelRedDotRequest', 'MarkRedDotRequest', 'MarkRedDotReply',
    'ClaimInitialItemReply',
    'GetMapRequest',
    'GetMapReply',
    'GetDiariesRequest',
    'GetDiariesReply',
    'ListSentInvitesReply',
    'ListReceivedInvitesReply',
    'PlaceItemRequest',
    'PlaceItemReply',
    'SendInviteRequest',
    'SendInviteReply',
    'ClaimLetterRequest',
    'ClaimLetterReply',
    'ClaimSettleRequest',
    'ClaimSettleReply',
    'GrowthFundOperateRequest', 'GrowthFundOperateExtension', 'GrowthFundOperateCursor',
];

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/travelpb.proto'),
        path.join(__dirname, '../src/proto/dogpb.proto'),
        path.join(__dirname, '../src/proto/cardbookpb.proto'),
    ], { keepCase: true });
    const types = {};
    for (const name of TYPE_NAMES) types[`Travel${name}`] = root.lookupType(`gamepb.travelpb.${name}`);
    for (const name of [
        'GetDailyQuotaRequest', 'GetFriendCardCountsRequest', 'GetFriendCardCountsReply', 'ClearNewCardsRequest', 'ClearNewCardsReply',
        'GiftCardRequest', 'GiftCardReply', 'CardBookChangedNotify', 'CardBookRedDotNotify',
        'GetCardBookReply', 'GetDailyQuotaReply', 'CardGiftReceivedNotify', 'GetCardInboxRequest', 'ClaimCardGiftRequest',
        'GetCardInboxReply', 'RequestCardRequest', 'RequestCardReply', 'AgreeCardRequestRequest', 'AgreeCardRequestReply',
        'RejectCardRequestRequest', 'RejectCardRequestReply', 'ClaimBookProgressRewardRequest', 'ClaimBookProgressRewardReply',
        'UnlockCardByFragmentRequest', 'UnlockCardByFragmentReply',
    ]) types[`CardBook${name}`] = root.lookupType(`gamepb.cardbookpb.${name}`);
    // 收回守护宠物用的是 DogService 的类型，key 不加 Travel 前缀
    for (const name of [
        'GetDogInfoRequest', 'GetDogInfoReply',
        'WithdrawDogRequest', 'WithdrawDogReply',
        'DeployDogRequest', 'DeployDogReply',
    ])
        types[name] = root.lookupType(`gamepb.dogpb.${name}`);
    return types;
}

const decode = (types, name, body) => types[`Travel${name}`].toObject(
    types[`Travel${name}`].decode(body),
    { longs: String, arrays: true },
);

/** 把 DTO 从依赖里解耦：只需要 sendMsgAsync 回放 fixture，其余给最小实现。 */
function buildHarness(types, replies, errors = {}, now = 1796960000, items = []) {
    const sent = [];
    const service = createTravelService({
        types,
        sendMsgAsync: async (serviceName, method, body) => {
            sent.push({ serviceName, method, body: Buffer.from(body) });
            const failure = errors[method];
            if (failure) return { body: Buffer.alloc(0), meta: { error_code: failure.code, error_message: failure.message || '' } };
            const replySource = replies[method];
            if (replySource == null) throw new Error(`fixture 缺少 ${method} 回包`);
            const body_ = typeof replySource === 'function' ? replySource(sent) : replySource;
            return { body: hex(body_), meta: { error_code: 0 } };
        },
        getBag: async () => ({ items }),
        getBagItems: (bag) => bag.items || [],
        getServerTimeSec: () => now,
        int64String: (value) => (value == null ? '0' : String(value)),
        int64Number: (value) => Number(value || 0),
        itemDto: (item) => ({
            id: String(item?.id ?? '0'),
            count: String(item?.count ?? '0'),
            name: '',
            image: '',
            rarity: 0,
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: (operation) => operation(),
    });
    return { service, sent };
}

const replies = {
    GetTravelInfo: fixture.replies.GetTravelInfo,
    ListSentInvites: fixture.replies.ListSentInvites,
    ListReceivedInvites: '',
    PlaceItem: fixture.replies.PlaceItem,
    SendInvite: fixture.replies.SendInvite,
    ClaimInitialItem: fixture.replies.ClaimInitialItem,
};

test('TravelInfo 的字段号与抓包一致', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex(fixture.replies.GetTravelInfo));
    const data = reply.data;
    assert.equal((data.foods || []).length, 10, '食物图鉴应为 10 条');
    assert.equal(String(data.foods[0].food_id), '8010011');
    assert.equal(String(data.foods[0].entry_id), '30001');
    assert.equal(String(data.foods[0].tier.field_1), '4');
    assert.equal(String(data.foods[0].tier.field_2), '1');
    // 未设置时间 = DateTime.MinValue 折成 Unix 秒，解出来是负数
    assert.equal(String(data.foods[0].field_12), '-62135596800');
    assert.deepEqual(
        { title: data.foods[0].condition.title, value: data.foods[0].condition.value },
        { title: '最低等级', value: '30' },
    );
    // proto3 不写默认值：初始状态 status=0 时字段缺失
    assert.equal(Number(data.status || 0), 0);
});

test('出发后的 TravelInfo 带 status=1、行程时间与邀请码', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex(fixture.replies['GetTravelInfo#2']));
    const data = reply.data;
    assert.equal(Number(data.status), 1);
    // field 1/2 是 repeated：拥有列表 + 每只狗的状态（0 空闲 / 2 旅行中）
    assert.deepEqual((data.trip.owned_dogs || []).map(slot => String(slot.dog_id)), ['90031']);
    const travelingDog = (data.trip.dog_states || []).find(slot => Number(slot.state) === 2);
    assert.equal(String(travelingDog && travelingDog.dog_id), '90031');
    assert.equal(Number(data.trip.begin_time), 1796959048);
    assert.equal(Number(data.trip.end_time), 1796972728);
    assert.equal(data.trip_uuid, 'cc29ddc1-1aa5-4d6e-976c-7222cd9c790d');
});

test('ListSentInvites 解出已完成邀请的好友', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'ListSentInvitesReply', hex(fixture.replies.ListSentInvites));
    assert.equal((reply.invites || []).length, 5);
    assert.equal(String(reply.invites[0].friend.uid), '1006806548');
    assert.equal(reply.invites[0].friend.nickname, '风筝有风');
    assert.equal(Number(reply.total), 5);
});

test('SendInvite 的 uid 使用 bytes-varint，且后端复核邀请窗口与明确可邀状态', async () => {
    const types = await loadTypes();
    const now = 1796960000;
    const ListReply = types.TravelListSentInvitesReply;
    const invitable = Buffer.from(ListReply.encode(ListReply.fromObject({
        invites: [{ friend: { uid: '1006806548', nickname: '风筝有风' }, state: 1 }], total: 1,
    })).finish()).toString('hex');
    const info = travelInfoHex(types, { settle: 'none', status: 1, beginTime: now - 120, endTime: now + 3600 });
    const { service, sent } = buildHarness(types, { ...replies, GetTravelInfo: info, ListSentInvites: invitable });
    const result = await service.sendTravelInvite(undefined, '1006806548');
    assert.equal(result.tripSeq, 1);
    assert.equal(result.expireMinutes, 30);
    assert.equal(result.tripUuid, 'cc29ddc1-1aa5-4d6e-976c-7222cd9c790d');

    const call = sent.find(entry => entry.method === 'SendInvite');
    assert.ok(call, '应发出 SendInvite 请求');
    // 抓包实测请求体 7 字节：0A 05 94 CC 8A E0 03
    assert.equal(call.body.toString('hex'), '0a0594cc8ae003');
    assert.equal(call.body.toString('hex'), fixture.requests.SendInvite, '应与抓包请求体逐字节一致');
});

test('PlaceItem 用配置 id 出发并回传行程', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, replies);
    const trip = await service.placeTravelItem(undefined, {
        foodId: '8010011',
        toyId: '70110003',
        dogId: '90031',
    });
    const call = sent.find(entry => entry.method === 'PlaceItem');
    assert.equal(call.body.toString('hex'), fixture.requests.PlaceItem, '应与抓包 28B 请求体一致');
    assert.equal(trip.status, 1);
    assert.equal(trip.dogId, '90031');
    // PlaceItem 回包的 3/4 都是出发时刻，结束时间要等下一条 GetTravelInfo
    assert.equal(trip.beginTime, 1796959048);
    assert.equal(trip.endTime, 0, '出发回执的 field_4 不是归家时刻');
    assert.equal(trip.travelMinutes, 0);
    assert.equal(trip.remaining.length, 2, '回包带扣减后的剩余库存');
});

// TravelData.status 是行程序号：第 1 次出发=1、第 2 次出发=2、领完结算=0。
// 2026-12-12 真实踩坑：拿 status!==1 判成败，把一天内第 2 次出发
// （服务端已受理、狗已在路上）误报成「出发未被服务端接受」。
test('第 2 次出发：回包 status=2（行程序号）不得误判失败', async () => {
    const types = await loadTypes();
    const PlaceItemReply = types.TravelPlaceItemReply;
    const replyBody = PlaceItemReply.encode(PlaceItemReply.fromObject({
        data: {
            status: 2,
            trip: { field_3: '1797100000' },
            remaining: [{ id: '8010011', count: '0' }],
        },
    })).finish();
    const { service } = buildHarness(types, { PlaceItem: replyBody.toString('hex') });
    const trip = await service.placeTravelItem(undefined, {
        foodId: '8010011',
        dogId: '90031',
    });
    assert.equal(trip.status, 2, '行程序号原样透传给前端');
    assert.equal(trip.beginTime, 1797100000, '出发时刻来自 trip.field_3');
});

test('PlaceItem 回包没有行程时间也没有旅行中的狗时仍判失败', async () => {
    const types = await loadTypes();
    const PlaceItemReply = types.TravelPlaceItemReply;
    const replyBody = PlaceItemReply.encode(PlaceItemReply.fromObject({
        data: { status: 0 },
    })).finish();
    const { service } = buildHarness(types, { PlaceItem: replyBody.toString('hex') });
    await assert.rejects(
        () => service.placeTravelItem(undefined, { foodId: '8010011', dogId: '90031' }),
        /出发未被服务端接受/,
    );
});

test('旅行中的 GetTravelInfo 给出完整时间窗', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.replies['GetTravelInfo#2'],
    });
    const activity = await harness.service.getTravelActivity(undefined);
    assert.equal(activity.trip.status, 1);
    assert.equal(activity.trip.beginTime, 1796959048);
    assert.equal(activity.trip.endTime, 1796972728);
    assert.equal(activity.trip.travelMinutes, 228);
    // 服务端时间 1796960000 落在行程内，剩余约 3.8 小时
    assert.equal(activity.trip.remainingSec, 12728);
    assert.equal(activity.trip.tripUuid, 'cc29ddc1-1aa5-4d6e-976c-7222cd9c790d');
});

test('活动 DTO 汇总配置表：11 城、10 食物、5 玩具、40 张明信片', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, replies);
    const activity = await service.getTravelActivity(undefined);
    assert.equal(activity.activityId, '2026122501');
    assert.equal(activity.cities.length, 11);
    assert.equal(activity.cities.filter(city => city.hidden).length, 1, '熊猫基地是隐藏地点');
    assert.equal(activity.foods.length, 10);
    assert.equal(activity.toys.length, 5);
    assert.equal(activity.collection.total, 40);
    assert.equal(activity.collection.owned, 0);
    assert.deepEqual(
        activity.collection.rewards.map(row => row.target),
        [5, 10, 20, 30, 40],
    );
    // 卡片星级来自 ItemInfo.rarity：茶馆 1★
    const teahouse = activity.collection.cards.find(card => card.name === '茶馆');
    assert.equal(teahouse.rarity, 1);
    assert.equal(teahouse.city, '成都');
    assert.equal(teahouse.owned, false);
    // 信纸模板来自 catalog.letters；真正的游记日记走 GetDiaries（夹具里未提供，为空）
    assert.equal(activity.letterTemplates.length, 20);
    assert.ok(Array.isArray(activity.diaries));
    assert.equal(activity.invites.sent.length, 5);
});

// 路由 → provider → worker 是两段手写白名单，漏一处就只会在运行时炸
// `ctx.provider[providerMethod] is not a function`（2026-12-11 真实踩过）。
// 这条用例把三处方法名钉在一起，新增路由时不用靠记性。
test('旅行路由用到的每个方法在 provider 与 worker 都有实现', () => {
    const routeSrc = fs.readFileSync(
        path.join(__dirname, '..', 'src', 'controllers', 'admin', 'activity-center', 'travel-routes.ts'),
        'utf8',
    );
    const providerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'data-provider.ts'), 'utf8');
    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'worker.ts'), 'utf8');

    const names = new Set();
    for (const match of routeSrc.matchAll(/mountGet\([^,]+,\s*'([A-Za-z0-9_]+)'/g)) names.add(match[1]);
    for (const match of routeSrc.matchAll(/ctx\.provider\.([A-Za-z0-9_]+)\(/g)) names.add(match[1]);

    assert.ok(names.size >= 10, `应解析出至少 10 个方法，实际 ${names.size}`);
    const missingProvider = [...names].filter(name => !new RegExp(`\\b${name}:`).test(providerSrc));
    const missingWorker = [...names].filter(name => !workerSrc.includes(`case '${name}':`));
    assert.deepEqual(missingProvider, [], 'data-provider 缺少这些方法');
    assert.deepEqual(missingWorker, [], 'worker 缺少这些 case');
});

// ===== 同游（2026-12-11 15:04 大小号实测，fixture.coop） =====

const coop = fixture.coop;

test('同游出发：旧客户端传入食物和玩具时也只发送宠物与邀请字段', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, { PlaceItem: coop.replies.PlaceItem, ListReceivedInvites: coop.replies.ListReceivedInvites });
    const trip = await service.placeTravelItem(undefined, {
        foodId: '8010011',
        toyId: '70110003',
        dogId: '90031',
        companionUid: '1220537209',
        inviteCode: '9c5cdb1e-3f0c-483b-8b7a-035e1e84c03b',
    });
    const call = sent.find(entry => entry.method === 'PlaceItem');
    const legacy = decode(types, 'PlaceItemRequest', hex(coop.requests.PlaceItem));
    const { food, toy, ...invitedTrip } = legacy;
    assert.ok(food && toy);
    assert.deepEqual(decode(types, 'PlaceItemRequest', call.body), invitedTrip);
    assert.equal(call.body.length, 50);
    assert.equal(trip.status, 1);
});

test('接受邀请仅需宠物和邀请信息，当前行程由实时邀请确定', async () => {
    const types = await loadTypes();
    const invite = { trip_seq: 92, uid: 1000000001, state: 1, duration_sec: 11376, elapsed_sec: 730,
        invite_uuid: '00000000-0000-4000-8000-000000000001' };
    const { service, sent } = buildHarness(types, {
        ListReceivedInvites: pack(types.TravelListReceivedInvitesReply, { invites: [invite] }),
        PlaceItem: pack(types.TravelPlaceItemReply, { data: { status: 4, trip: {
            dog_states: [{ dog_id: 90011, state: 2 }], begin_time: 1796980000, end_time: 1796990642,
        }, companions: [{ uid: invite.uid, flag: 2 }] } }),
    });
    const input = { dogId: '90011', companionUid: String(invite.uid), inviteUuid: invite.invite_uuid };
    await assert.rejects(service.placeTravelItem(null, { ...input, dogId: '0' }), /宠物犬不存在/);
    await service.placeTravelItem(null, input);
    assert.deepEqual(sent.map(row => row.method), ['ListReceivedInvites', 'PlaceItem']);
    assert.equal(sent[1].body.length, 50);
    assert.deepEqual(decode(types, 'PlaceItemRequest', sent[1].body), {
        dog_id: input.dogId, companion_uid: input.companionUid, trip_seq: '92', invite_uuid: input.inviteUuid,
    });
});

test('同游出发缺少定向邀请码时直接拒绝，不发请求', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, { PlaceItem: coop.replies.PlaceItem });
    await assert.rejects(
        () => service.placeTravelItem(undefined, {
            foodId: '8010011', toyId: '70110003', dogId: '90031', companionUid: '1220537209',
        }),
        /缺少.*邀请码/,
    );
    assert.equal(sent.length, 0);
});

test('收到邀请是扁平结构：uid / 昵称 / 总时长 / 邀请码', async () => {
    const types = await loadTypes();
    const decoded = decode(types, 'ListReceivedInvitesReply', hex(coop.replies.ListReceivedInvites));
    const row = decoded.invites[0];
    assert.equal(String(row.uid), '1220537209');
    assert.equal(row.nickname, '沐月');
    assert.equal(String(row.duration_sec), '11952', '总秒数，界面显示「总时长 3.3时」');
    assert.equal(String(row.duration_min), '240', '与出发页「约 4 小时」一致');
    assert.equal(row.invite_uuid, '9c5cdb1e-3f0c-483b-8b7a-035e1e84c03b');
});

test('好友状态位：3=好友旅行中，带出发/归家时刻，顺序按可邀请优先', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, {
        GetTravelInfo: coop.replies.PlaceItem,
        ListSentInvites: coop.replies.ListSentInvites,
        ListReceivedInvites: coop.replies.ListReceivedInvites,
    });
    const activity = await service.getTravelActivity(undefined);
    const rows = activity.invites.sent;
    assert.equal(rows.length, 4);

    const traveling = rows.filter(row => row.state === 3);
    assert.equal(traveling.length, 1);
    assert.equal(traveling[0].nickname, '沐月');
    assert.equal(traveling[0].beginTime, 1796972487);
    assert.equal(traveling[0].endTime, 1796984439);

    // 可邀请的必须排在旅行中的前面（与客户端列表一致）
    const firstTraveling = rows.findIndex(row => row.state === 3);
    const lastInvitable = rows.map(row => row.state).lastIndexOf(1);
    assert.ok(firstTraveling > lastInvitable, '可邀请的好友应排在旅行中的好友之前');

    assert.equal(activity.invites.received[0].uid, '1220537209');
    assert.equal(activity.invites.received[0].durationSec, 11952);
    assert.equal(activity.invites.inviteWindowSec, 3600, 'TravelBase.invite_minutes = 60');
    assert.equal(activity.invites.inviteDeadline, activity.trip.beginTime + 3600);
});

test('旅行归来 status=2 待结算，trip 的两份狗列表都是 repeated', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex(fixture.settle.replies.GetTravelInfo));
    const data = reply.data;
    assert.equal(Number(data.status), 2, '2 = 已归家待领取');
    assert.deepEqual((data.trip.owned_dogs || []).map(slot => String(slot.dog_id)), ['90002', '90031']);
    const traveling = (data.trip.dog_states || []).find(slot => Number(slot.state) === 2);
    assert.equal(String(traveling && traveling.dog_id), '90002', '旅行中的是牧羊犬，另一只空闲');
});


test('TravelData.basic = 宠物游历等级 + 当前等级内经验（结算 259 经验后 1→2、余 59）', async () => {
    // 2026-12-11 15:21 结算后的 GetTravelInfo：basic = {level:2, exp:59}
    //   0a 06            data
    //     0a 04          basic
    //       08 02        level 2
    //       10 3b        exp 59
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex('0a060a040802103b'));
    assert.equal(Number(reply.data.basic.level), 2);
    assert.equal(Number(reply.data.basic.exp), 59);
    // 等级表：1 级升 2 级需 200 经验，259 - 200 = 59，与回包完全吻合
    assert.equal(259 - 200, Number(reply.data.basic.exp));
});

test('DTO：等级/经验、宠物特长与旅行加快百分比', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: '0a060a040802103b',
        GetDogInfo: '',
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.level, 2);
    assert.equal(dto.exp, 59);
    assert.ok(dto.nextLevelExp > 0);
    const bixiong = dto.dogs.find(dog => dog.id === '90031');
    assert.equal(bixiong.name, '比熊犬');
    assert.equal(bixiong.speedBonus, 5, '速度 500 → 旅行加快 +5%');
    assert.deepEqual(bixiong.skillList.map(skill => skill.name), ['长见识', '伴手礼']);
    const jianmei = dto.dogs.find(dog => dog.id === '90001');
    assert.deepEqual(jianmei.skillList.map(skill => skill.name), ['导航仪']);
});

test('出行宠物名用配置真名：90002 → 牧羊犬（不再拼「宠物犬 90002（速度 100）」）', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.settle.replies.GetTravelInfo,
        GetDogInfo: '',
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.trip.dogId, '90002');
    assert.equal(dto.trip.dogName, '牧羊犬');
    assert.ok(!dto.trip.dogName.includes('速度'), '界面顶部只显示狗名，速度在卡片上以百分比展示');
});

test('启用看护：DeployDog 请求 {dog_id} 逐字节对齐抓包，另一只狗在旅行中也能启用', async () => {
    // 2026-12-11「看护和收回.har」：请求 `08 af bf 05`（bodyLen 4），回包同值 90031。
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.settle.replies.GetTravelInfo, // status=2，90002 在路上
        DeployDog: '08afbf05',
    });
    const result = await service.deployTravelDog('acc', '90031');
    const call = sent.find(item => item.method === 'DeployDog');
    assert.equal(call.serviceName, 'gamepb.dogpb.DogService');
    assert.equal(call.body.toString('hex'), '08afbf05');
    assert.equal(result.dogId, '90031');
    assert.equal(result.guardDogId, '90031');
    assert.equal(result.name, '比熊犬');
    await assert.rejects(() => service.deployTravelDog('acc', ''), /宠物犬 id 无效/);
    await assert.rejects(() => service.deployTravelDog('acc', '123456'), /宠物犬不存在/);
});

test('同行名单不再用 ListSentInvites state=6 兜底，且 state=6 不排在可邀请好友前', async () => {
    const types = await loadTypes();
    const body = Buffer.from(types.TravelListSentInvitesReply.encode(
        types.TravelListSentInvitesReply.fromObject({
            invites: [
                // 低等级未开启同游活动的好友会长期返回 state=6，不能当作当前同行
                { friend: { uid: 1224669173, nickname: '非仙', avatar: 'https://example.test/a.png' }, state: 6 },
                { friend: { uid: 1006806548, nickname: '风筝有风' }, state: 4 },
                { friend: { uid: 1114274209, nickname: 'Hello' }, state: 3, begin_time: 1796962309 },
                { friend: { uid: 1256214995, nickname: '梦玩c' }, state: 1 },
            ],
        }),
    ).finish()).toString('hex');
    const info = pack(types.TravelGetTravelInfoReply, { data: { status: 1, trip: { dog_states: [] }, companions: [] } });
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: info,
        ListSentInvites: body,
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.invites.companions.length, 0, '当前同行者名单只来自 TravelData.companions');
    assert.equal(dto.invites.alreadyCompanion, false, '陌生 state=6 不能表示当前行程同行关系');
    assert.deepEqual(dto.invites.sent.map(row => row.state), [1, 3, 4, 6], '可邀请 → 旅行中 → 疲劳中 → 其它不可邀请状态');
});

test('收回守护宠物：WithdrawDog 请求体为空，回包 dog_id = 刚刚收回的那只', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, { ...replies, WithdrawDog: '08afbf05' });
    const result = await service.withdrawTravelDog('acc');
    const call = sent.find(item => item.method === 'WithdrawDog');
    assert.equal(call.serviceName, 'gamepb.dogpb.DogService');
    assert.equal(call.body.length, 0, '抓包三例 WithdrawDog 请求体都是空');
    assert.equal(result.dogId, '90031');
});


test('好友状态：state 4 = 疲劳中，排在可邀请/已同行/旅行中之后', async () => {
    // 2026-12-11「疲劳中.har」实测：1006806548 的状态从 1 变成 4，界面按钮变灰「疲劳中」。
    // 客户端没有状态码枚举表，这里锁住我们的排序与透传行为。
    const types = await loadTypes();
    const encode = (invites) => Buffer.from(types.TravelListSentInvitesReply.encode(
        types.TravelListSentInvitesReply.fromObject({ invites }),
    ).finish()).toString('hex');
    const body = encode([
        { friend: { uid: 1006806548, nickname: '风筝有风' }, state: 4 },
        { friend: { uid: 1256214995, nickname: '梦玩c' }, state: 1 },
        { friend: { uid: 1114274209, nickname: 'Hello' }, state: 3, begin_time: 1796962309 },
    ]);
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.replies.GetTravelInfo,
        ListSentInvites: body,
    });
    const dto = await service.getTravelActivity();
    const rows = dto.invites.sent;
    assert.deepEqual(rows.map(row => row.state), [1, 3, 4], '可邀请 → 旅行中 → 疲劳中');
    assert.equal(rows[2].nickname, '风筝有风');
});


test('信件：TravelData.field 9 解出 dog/奖励（抓包 20 金豆豆），ClaimLetter 请求 0801', async () => {
    // 2026-12-11「信.har」TravelData.field 9 =
    //   {1:1 待领取, 2:5, 3:1796978433, 4:[{1005,20}], 5:90003, 6:1796972487}
    const types = await loadTypes();
    const data = types.TravelTravelData.encode(types.TravelTravelData.fromObject({
        letters: [{
            state: 1,
            letter_id: 5,
            created_at: 1796978433,
            rewards: [{ id: 1005, count: 20 }],
            dog_id: 90003,
            begin_time: 1796972487,
        }],
    })).finish();
    // GetTravelInfoReply{ data = field 1 }
    const replyHex = Buffer.concat([Buffer.from([0x0a, data.length]), Buffer.from(data)]).toString('hex');

    const { service, sent } = buildHarness(types, {
        ...replies,
        GetTravelInfo: replyHex,
        ClaimLetter: '0a0508ed071014',
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.letters.length, 1);
    assert.equal(dto.letters[0].state, 1);
    assert.equal(dto.letters[0].letterId, '5');
    assert.equal(dto.letters[0].dogId, '90003');
    assert.equal(dto.letters[0].dogName, '斑点狗');
    assert.deepEqual(dto.letters[0].rewards, [{ id: '1005', count: 20, name: '金豆豆' }]);

    const result = await service.claimTravelLetter('acc');
    const call = sent.find(item => item.method === 'ClaimLetter');
    assert.equal(call.serviceName, 'gamepb.travelpb.TravelService');
    assert.equal(call.body.toString('hex'), '0801', '抓包请求 {letter_state:1}');
    assert.deepEqual(result.rewards, [{ id: '1005', count: 20 }]);
});

test('同行名单：TravelData.field 11 是 repeated 好友，人数 = 列表长度', async () => {
    const types = await loadTypes();
    const data = types.TravelTravelData.encode(types.TravelTravelData.fromObject({
        companions: [
            { uid: 1224669173, nickname: '非仙', avatar: 'https://example.test/f.png', flag: 1 },
            { flag: 1 },
        ],
    })).finish();
    const replyHex = Buffer.concat([Buffer.from([0x0a, data.length]), Buffer.from(data)]).toString('hex');
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: replyHex,
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.invites.companions.length, 1);
    assert.equal(dto.invites.companions[0].nickname, '非仙');
    assert.equal(dto.invites.companionCount, 1);
    assert.equal(dto.invites.alreadyCompanion, true);
});

test('行囊购买：BuyGoodsRequest {goods_id:30001,num:1} 与抓包字节一致', async () => {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    const request = root.lookupType('gamepb.shoppb.BuyGoodsRequest');
    const bytes = request.encode(request.fromObject({ goods_id: 30001, num: 1 })).finish();
    // 2026-12-11「购买行囊食物2.har」SEND 解密后的 6 字节真实请求体
    assert.equal(bytes.toString('hex'), '08b1ea011001');
    const decoded = request.decode(bytes);
    assert.equal(String(decoded.goods_id), '30001');
    assert.equal(String(decoded.num), '1');

    // 回包 get_items / cost_items 是 repeated corepb.Item，字段号与项目内其他奖励一致
    const reply = root.lookupType('gamepb.shoppb.BuyGoodsReply');
    const replyBytes = reply.encode(reply.fromObject({
        get_items: [{ id: 8010011, count: 1 }],
        cost_items: [{ id: 1001, count: 10000 }],
    })).finish();
    const replyDecoded = reply.decode(replyBytes);
    assert.equal(String(replyDecoded.get_items[0].id), '8010011');
    assert.equal(String(replyDecoded.cost_items[0].count), '10000');
});

// ===== 游历结算 / 不带玩具出发（2026-12-11 15:21 抓包 + 逐帧对照） =====

/** 归家后有 f5；领完只剩 f6 红点。 */
function travelInfoHex(types, { settle = 'pending', status = 1, beginTime = 0, endTime = 0 } = {}) {
    const replyType = types.TravelGetTravelInfoReply;
    const settleData = settle === 'none' ? undefined : {
        ids: settle === 'claimed' ? [101] : [],
        cities: [{ city_id: 4010101, first_discovered_at: 1796972728, visit_count: 1, is_new: 1 }],
        diary_ids: [1],
    };
    const bytes = replyType.encode(replyType.fromObject({
        data: {
            status,
            basic: { level: 2, exp: 59 },
            trip: {
                owned_dogs: [{ dog_id: 90031, state: 1796987128 }],
                dog_states: [{ dog_id: 90031, state: 3 }],
                ...(beginTime > 0 ? { begin_time: String(beginTime) } : {}),
                ...(endTime > 0 ? { end_time: String(endTime) } : {}),
            },
            settlement: settle === 'pending' ? { groups: [{ category: 5, entries: [{ item: { id: 1103, count: 288 } }] }] } : undefined,
            red_dots: settleData,
        },
    })).finish();
    return Buffer.from(bytes).toString('hex');
}

test('游历结算待领判据：归家有明细，领取后仅余红点', async () => {
    const types = await loadTypes();
    // status 不是状态枚举（归家待结算时仍保留上一次行程序号 1），不能拿来判「旅行中」；
    // 但 status=0 表示这一程已结算完，可作为「绝不可能待领」的兜底。
    const pending = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }) });
    assert.equal((await pending.service.getTravelActivity(undefined)).settlePending, true);

    const claimed = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'claimed', status: 0 }) });
    assert.equal((await claimed.service.getTravelActivity(undefined)).settlePending, false);

    const traveling = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2 }) });
    assert.equal((await traveling.service.getTravelActivity(undefined)).settlePending, false);
});

test('同游邀请窗口：第 2 次出发（status=2）且出发未超 1 小时可邀请', async () => {
    const types = await loadTypes();
    // harness 注入的 getServerTimeSec 固定值（见 buildHarness），时间锚点必须用它
    const now = 1796960000;
    // 刚出发 2 分钟（行程序号 2）：TravelData.status 不是状态枚举，判定只能看时间窗
    const fresh = buildHarness(types, {
        ...replies,
        GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2, beginTime: now - 120, endTime: now + 3600 }),
    });
    assert.equal((await fresh.service.getTravelActivity(undefined)).invites.inviteOpen, true, '窗口内可邀请');

    // 出发已超 1 小时：窗口关闭
    const stale = buildHarness(types, {
        ...replies,
        GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2, beginTime: now - 4000, endTime: now + 3600 }),
    });
    assert.equal((await stale.service.getTravelActivity(undefined)).invites.inviteOpen, false, '超时窗口关闭');
});

test('SendInviteReply.f1 作为行程序号与 TravelData.f3 对照校验', async () => {
    const types = await loadTypes();
    const SendReply = types.TravelSendInviteReply;
    const ListReply = types.TravelListSentInvitesReply;
    const sendHex = Buffer.from(SendReply.encode(SendReply.fromObject({ trip_seq: 3, expire_minutes: 30 })).finish()).toString('hex');
    const sentHex = (state) => Buffer.from(ListReply.encode(ListReply.fromObject({
        invites: [{ friend: { uid: '1006806548', nickname: '风筝有风' }, state }],
        total: 1,
    })).finish()).toString('hex');

    const now = 1796960000;
    const info = travelInfoHex(types, { settle: 'none', status: 3, beginTime: now - 120, endTime: now + 3600 });
    // 窗口状态和发送前名单 state=1 均通过；SendInvite 后列表切换 state=2，确认请求已建立。
    const ok = buildHarness(types, {
        ...replies,
        GetTravelInfo: info,
        SendInvite: sendHex,
        ListSentInvites: calls => sentHex(calls.some(call => call.method === 'SendInvite') ? 2 : 1),
    });
    const result = await ok.service.sendTravelInvite('acc1', '1006806548');
    assert.equal(result.tripSeq, 3);
    assert.equal(result.tripUuid, '', '旧回包未带 trip_uuid 时保持兼容');

    // 回包 trip_seq 与当前行程序号不符时拒绝确认。
    const mismatched = Buffer.from(SendReply.encode(SendReply.fromObject({ trip_seq: 2, expire_minutes: 30 })).finish()).toString('hex');
    const bad = buildHarness(types, { ...replies, GetTravelInfo: info, SendInvite: mismatched, ListSentInvites: sentHex(1) });
    await assert.rejects(
        () => bad.service.sendTravelInvite('acc1', '1006806548'),
        err => /行程序号与当前行程不一致/.test(err.message),
    );
});

test('ClaimSettle 请求体为空，回包是全量 TravelData（与 GetTravelInfo 同构）', async () => {
    const types = await loadTypes();
    const replyType = types.TravelClaimSettleReply;
    const bytes = replyType.encode(replyType.fromObject({
        data: {
            status: 0,
            basic: { level: 2, exp: 59 },
            trip: { dog_states: [{ dog_id: 90031, state: 0 }] },
            red_dots: {
                ids: [101],
                cities: [{ city_id: 4010101, first_discovered_at: 1796972728 }],
            },
        },
    })).finish();
    const harness = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types), ClaimSettle: Buffer.from(bytes).toString('hex') });
    const result = await harness.service.claimTravelSettle(undefined);
    const call = harness.sent.find(entry => entry.method === 'ClaimSettle');
    assert.ok(call, '应发出 ClaimSettle');
    assert.equal(call.serviceName, 'gamepb.travelpb.TravelService');
    assert.equal(call.body.length, 0, '抓包实测请求体 0 字节');
    assert.equal(result.ok, true);
    assert.equal(result.trip.status, 0, '领完结算 status 回到 0');
});

/** 构造 ClaimSettle 回包：领取后仍有红点、status=0。 */
function claimSettleHex(types, { claimed = true, status = 0 } = {}) {
    const replyType = types.TravelClaimSettleReply;
    const bytes = replyType.encode(replyType.fromObject({
        data: {
            status,
            basic: { level: 2, exp: 59 },
            red_dots: {
                ids: claimed ? [101] : [],
                cities: [{ city_id: 4010101, first_discovered_at: 1796972728, visit_count: 1, is_new: 1 }],
                diary_ids: [1],
            },
        },
    })).finish();
    return Buffer.from(bytes).toString('hex');
}

test('结算标记丢失不再误判待领：status=0 与已领结算单标识兜底', async () => {
    const types = await loadTypes();
    // 领完结算 status 归 0；即使结算单仍不带 0x65，也不能再领
    const settled = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 0 }) });
    assert.equal((await settled.service.getTravelActivity(undefined)).settlePending, false);

    // 领成功后服务端又下发同一份结算单、却丢掉 0x65（运行日志里 1049013 的场景）
    const map = { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }) };
    const h = buildHarness(types, map);
    assert.equal((await h.service.getTravelActivity(undefined)).settlePending, true);
    map.ClaimSettle = claimSettleHex(types);
    await h.service.claimTravelSettle(undefined);
    map.GetTravelInfo = travelInfoHex(types, { settle: 'pending', status: 1 });
    assert.equal((await h.service.getTravelActivity(undefined)).settlePending, false, '已领结算单标识生效');
    assert.equal((await h.service.getTravelActivity(undefined)).trip.settlePending, false);
});

test('ClaimSettle 返回 1049013 视为已领：alreadyClaimed 且清除待领状态', async () => {
    const types = await loadTypes();
    const map = { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }) };
    const h = buildHarness(types, map, { ClaimSettle: { code: 1049013, message: '没有可领取的结算' } });
    const result = await h.service.claimTravelSettle(undefined);
    assert.equal(result.ok, true);
    assert.equal(result.alreadyClaimed, true);
    assert.equal((await h.service.getTravelActivity(undefined)).settlePending, false, '服务端已领后不再重复判待领');
});

test('玩具没库存时出发请求省略 toy 子消息', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, replies);
    await harness.service.placeTravelItem(undefined, { foodId: '8010011', toyId: '', dogId: '90031' });
    const call = harness.sent.find(entry => entry.method === 'PlaceItem');
    const decoded = types.TravelPlaceItemRequest.toObject(
        types.TravelPlaceItemRequest.decode(call.body), { longs: String },
    );
    assert.equal(String(decoded.food.id), '8010011');
    assert.equal(String(decoded.dog_id), '90031');
    assert.equal(decoded.toy, undefined, '没玩具就不发 field 2');
    assert.ok(!call.body.includes(0x12), '请求体里不应有 toy 的字段键');
});

test('旅行食物购买拒绝钻石货币，不发服务端请求', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, replies);
    await assert.rejects(
        harness.service.buyTravelFood(undefined, '30004', 1),
        error => error.code === 'TRAVEL_CURRENCY_UNAVAILABLE',
    );
    assert.equal(harness.sent.length, 0);
});

test('活动有效窗口之外的写操作直接拦截', async () => {
    const types = await loadTypes();
    const before = buildHarness(types, replies, {}, 1796954399);
    await assert.rejects(before.service.claimTravelInitialItem(), error => error.code === 'TRAVEL_INACTIVE');
    assert.equal(before.sent.length, 0);
    const after = buildHarness(types, replies, {}, 1799510400);
    await assert.rejects(after.service.claimTravelPass(undefined), error => error.code === 'TRAVEL_INACTIVE');
    assert.equal(after.sent.length, 0);
});

test('邀请发送前复核行程开始、截止、授权名单状态；任一不满足均不提交', async () => {
    const types = await loadTypes();
    const now = 1796960000;
    const target = '1006806548';
    const list = types.TravelListSentInvitesReply;
    const sentHex = (state, uid = target) => Buffer.from(list.encode(list.fromObject({
        invites: [{ friend: { uid }, state }], total: 1,
    })).finish()).toString('hex');
    for (const [age, state, errors, uid] of [
        [-5, 1, {}], [3600, 1, {}], [120, 2, {}], [120, 3, {}], [120, 4, {}], [120, 6, {}],
        [120, 1, { ListSentInvites: { code: 500 } }], [120, 1, {}, '100009999'],
    ]) {
        const h = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, {
            settle: 'none', status: 2, beginTime: now - age, endTime: now + 7200,
        }), ListSentInvites: sentHex(state, uid) }, errors, now);
        await assert.rejects(() => h.service.sendTravelInvite('acc', target), error => error.code.startsWith('TRAVEL_INVITE_'));
        assert.equal(h.sent.some(call => call.method === 'SendInvite'), false);
    }
});

test('12-13 归家：日记、结算明细与回执共享 5 组，红点 101 不代表已领', async () => {
    const types = await loadTypes();
    const groups = [[5, 1103, 288], [1, 70110003, 1], [6, 70110003, 1], [3, 1005, 88], [7, 1005, 90]]
        .map(([category, id, count]) => ({ category, entries: [{ item: { id, count } }] }));
    const settlement = { event_ids: [700023], groups, field_6: [4010102, 4010102], field_7: [4010601] };
    const trip = { dog_states: [{ dog_id: 90031, state: 3 }], owned_dogs: [{ dog_id: 90031, state: 1797116270 }] };
    const red_dots = { ids: [101], diary_ids: [1] };
    const source = {
        ...replies,
        GetTravelInfo: pack(types.TravelGetTravelInfoReply, { data: { trip, status: 1, settlement, red_dots } }),
        GetDiaries: pack(types.TravelGetDiariesReply, { diaries: [{ diary_id: 1, end_time: 1797101870, groups, city: '都江堰', second_city: '熊猫基地', field_9: 4010601, event_ids: [700023] }] }),
        ClaimSettle: pack(types.TravelClaimSettleReply, { data: { red_dots }, settlement }),
    };
    const { service, sent } = buildHarness(types, source, {}, 1797144062);
    const activity = await service.getTravelActivity();
    assert.ok(activity.settlePending);
    assert.deepEqual(activity.redDots.ids, ['101']);
    assert.deepEqual(activity.settlement.locations, [['4010102', '4010102'], ['4010601']]);
    assert.deepEqual(activity.settlement.eventIds, ['700023']);
    const diary = activity.diaries[0];
    assert.equal(diary.diaryId, 1);
    assert.equal(diary.createdAt, 1797101870);
    assert.deepEqual(diary.eventIds, ['700023']);
    assert.equal(diary.secondCity, '熊猫基地');
    assert.deepEqual(diary.groups, activity.settlement.groups);
    assert.equal(diary.rewards.length, 5);
    const totals = {};
    for (const { id, count } of diary.rewards) totals[id] = (totals[id] || 0) + Number(count);
    assert.deepEqual(totals, { 1103: 288, 70110003: 2, 1005: 178 });
    assert.deepEqual((await service.claimTravelSettle()).settlement, activity.settlement);
    assert.equal((await service.claimTravelSettle()).alreadyClaimed, true);
    assert.equal(sent.filter(row => row.method === 'ClaimSettle').length, 1);
    source.GetTravelInfo = pack(types.TravelGetTravelInfoReply, { data: { status: 2, red_dots: { cities: [{ city_id: 4010102 }] } } });
    assert.equal((await service.getTravelActivity()).settlePending, false);
});

test('红点按页清除，空子消息、5/0 显式零与地图历史分离', async () => {
    const types = await loadTypes();
    const cities = [4010102, 4010601].map((city_id, i) => ({ city_id, first_discovered_at: 1797101870, visit_count: 2 - i }));
    const { service, sent } = buildHarness(types, {
        ...replies, GetMap: pack(types.TravelGetMapReply, { cities }), GetDiaries: '',
        GetTravelRedDot: pack(types.TravelGetTravelRedDotReply, { red_dots: { cities, ids: [101], diary_ids: [1], field_5: 1 } }),
        MarkRedDot: '0a00',
    });
    for (const section of ['coop', 'diary', 'map', 'trip']) {
        assert.deepEqual(await service.markTravelRedDots(section), { ids: [], cities: [], diaries: [], invitation: false });
    }
    const calls = sent.filter(row => row.method === 'MarkRedDot');
    assert.equal(calls[0].body.toString('hex'), '0a0408051000');
    assert.equal(calls[1].body.toString('hex'), '0a0408031001');
    assert.deepEqual(decode(types, 'MarkRedDotRequest', calls[2].body).marks, [{ kind: '2', id: '4010102' }, { kind: '2', id: '4010601' }]);
    assert.equal(calls[3].body.toString('hex'), '0a0408011065');
    const map = await service.getTravelMap();
    assert.deepEqual(map.cities.map(city => city.visitCount), [2, 1]);
    assert.deepEqual(map.cities.map(city => city.firstDiscoveredAt), [1797101870, 1797101870]);
    assert.deepEqual(map.cities.map(city => city.cardIds), [[], []]);
    const view = await service.getTravelActivity();
    assert.equal(view.cities.filter(city => city.discovered && !city.isNew).length, 2);
    assert.throws(() => service.markTravelRedDots('unknown'), /未知/);
    const empty = buildHarness(types, { GetTravelRedDot: '0a00' });
    await empty.service.markTravelRedDots('diary');
    assert.deepEqual(empty.sent.map(row => row.method), ['GetTravelRedDot']);
});

test('初始行囊对照领取前后快照，空行囊不重复提交', async () => {
    const types = await loadTypes();
    const items = [{ id: 8010011, count: 3 }, { id: 70110003, count: 3 }];
    const source = {
        ...replies,
        GetTravelInfo: pack(types.TravelGetTravelInfoReply, { data: { field_10: { field_1: 1, items }, companions: [{ flag: 1 }] } }),
        ClaimInitialItem: pack(types.TravelClaimInitialItemReply, { data: { remaining: items } }),
        ListSentInvites: '',
    };
    const { service, sent } = buildHarness(types, source);
    const view = await service.getTravelActivity();
    assert.equal(view.invites.companionCount, 0);
    assert.equal(view.initialItemsPending, true);
    assert.deepEqual(view.initialItems.map(row => row.id), ['8010011', '70110003']);
    assert.deepEqual((await service.claimTravelInitialItem()).remaining, view.initialItems);
    source.GetTravelInfo = source.ClaimInitialItem;
    assert.equal((await service.getTravelActivity()).initialItemsPending, false);
    await assert.rejects(service.claimTravelInitialItem(), /没有待领/);
    assert.equal(sent.filter(row => row.method === 'ClaimInitialItem').length, 1);
});

test('同游实时校验 f8，回填非固定槽位 4，已接受、过期和失配均不出发', async () => {
    const types = await loadTypes();
    const invite = { trip_seq: 4, uid: 123456, state: 1, duration_sec: 12816, elapsed_sec: 1890, invite_uuid: 'test-invite' };
    const received = row => pack(types.TravelListReceivedInvitesReply, { invites: [row] });
    const source = { ...replies, ListReceivedInvites: received(invite) };
    const { service, sent } = buildHarness(types, source);
    const input = { foodId: '8010011', dogId: '90031', companionUid: '123456', inviteCode: 'test-invite' };
    const row = (await service.getTravelActivity()).invites.received[0];
    assert.equal(row.state, 1);
    assert.equal(row.elapsedSec, 1890);
    assert.equal(row.remainingSec, 10926);
    await service.placeTravelItem(null, input);
    assert.equal(decode(types, 'PlaceItemRequest', sent.at(-1).body).trip_seq, '4');
    for (const patch of [{ state: 2 }, { elapsed_sec: 12816 }, { invite_uuid: 'changed' }, { trip_seq: 0 }]) {
        source.ListReceivedInvites = received({ ...invite, ...patch });
        await assert.rejects(service.placeTravelItem(null, input), /同游邀请/);
    }
    assert.equal(sent.filter(row => row.method === 'PlaceItem').length, 1);
});

test('v2 同游字段：邀请方 trip UUID 与定向 invite UUID 独立，接收方回填 trip_seq 与 invite_uuid', async () => {
    const types = await loadTypes();
    const tripUuid = 'TRIP_UUID_A';
    const inviteUuid = 'INVITE_UUID_A_TO_B';
    assert.notEqual(tripUuid, inviteUuid);
    const sendReply = pack(types.TravelSendInviteReply, { trip_seq: 3, expire_minutes: 30, trip_uuid: tripUuid });
    const received = pack(types.TravelListReceivedInvitesReply, {
        invites: [{ trip_seq: 3, uid: 1220537209, state: 1, invite_uuid: inviteUuid }],
    });
    const sent = pack(types.TravelPlaceItemRequest, {
        food: { id: 8010011, count: 1 }, dog_id: 90031,
        companion_uid: 1220537209, trip_seq: 3, invite_uuid: inviteUuid,
    });
    const decodedSend = decode(types, 'SendInviteReply', hex(sendReply));
    const decodedReceived = decode(types, 'ListReceivedInvitesReply', hex(received)).invites[0];
    const decodedPlace = decode(types, 'PlaceItemRequest', hex(sent));
    assert.equal(String(decodedSend.trip_seq), '3');
    assert.equal(decodedSend.trip_uuid, tripUuid);
    assert.equal(String(decodedReceived.trip_seq), '3');
    assert.equal(decodedReceived.invite_uuid, inviteUuid);
    assert.equal(String(decodedPlace.trip_seq), '3');
    assert.equal(decodedPlace.invite_uuid, inviteUuid);
    assert.equal(decodedPlace.invite_uuid === decodedSend.trip_uuid, false);
    assert.equal(decodedPlace.toy, undefined, '无玩具时省略 PlaceItem.f2');
});

test('v2 结算、日记、地图与红点字段按抓包语义解码', async () => {
    const types = await loadTypes();
    const groups = [{ category: 2, entries: [{ item: { id: 1700003, count: 1 }, is_new: true }] }];
    const settlement = decode(types, 'ClaimSettleReply', hex(pack(types.TravelClaimSettleReply, {
        settlement: { event_ids: [700023], groups, field_6: [4010102, 4010102], field_7: [4010601] },
    })));
    assert.deepEqual(settlement.settlement.event_ids.map(String), ['700023']);
    assert.equal(settlement.settlement.groups[0].entries[0].is_new, true);
    assert.deepEqual(settlement.settlement.field_6.map(String), ['4010102', '4010102']);
    const diary = decode(types, 'GetDiariesReply', hex(pack(types.TravelGetDiariesReply, {
        diaries: [{ diary_id: 2, end_time: 1797168399, event_ids: [700022], groups }],
    }))).diaries[0];
    assert.equal(String(diary.diary_id), '2');
    assert.deepEqual(diary.event_ids.map(String), ['700022']);
    assert.equal(diary.groups[0].entries[0].is_new, true);
    const map = decode(types, 'GetMapReply', hex(pack(types.TravelGetMapReply, {
        cities: [{ city_id: 4010102, first_discovered_at: 1797062041, visit_count: 3, is_new: 1, card_ids: [1700002, 1700003] }],
    }))).cities[0];
    assert.equal(String(map.first_discovered_at), '1797062041');
    assert.deepEqual(map.card_ids.map(String), ['1700002', '1700003']);
    const redDots = decode(types, 'GetTravelRedDotReply', hex(pack(types.TravelGetTravelRedDotReply, {
        red_dots: { ids: [101], diary_ids: [2] },
    })));
    assert.deepEqual(redDots.red_dots.ids.map(String), ['101']);
    assert.deepEqual(redDots.red_dots.diary_ids.map(String), ['2']);
});

test('GrowthFund Operate(101) f202 嵌套结构编码为 {202:{1:{1,2}}}', async () => {
    const types = await loadTypes();
    const request = types.TravelGrowthFundOperateRequest.fromObject({
        activity_id: 2026122501,
        operate_type: 101,
        field_202: { field_1: { field_1: 1, field_2: 2 } },
    });
    const bytes = types.TravelGrowthFundOperateRequest.encode(request).finish();
    const decoded = types.TravelGrowthFundOperateRequest.toObject(
        types.TravelGrowthFundOperateRequest.decode(bytes), { longs: String },
    );
    assert.equal(String(decoded.operate_type), '101');
    assert.equal(String(decoded.field_202.field_1.field_1), '1');
    assert.equal(String(decoded.field_202.field_1.field_2), '2');
});

test('SendInvite 行程序号回读记录确认发送，不把顶层 f2 当成已发或已同行', async () => {
    const types = await loadTypes();
    let sentFlag = 0;
    const now = 1797144300;
    const source = {
        ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2, beginTime: now - 60, endTime: now + 8000 }),
        ListSentInvites: () => pack(types.TravelListSentInvitesReply, { invites: [{ friend: { uid: 123456 }, state: 1, sent_flag: sentFlag }], field_2: 1 }),
        SendInvite: () => { sentFlag = 1; return '0802101e'; },
    };
    const { service, sent } = buildHarness(types, source, {}, now);
    assert.equal((await service.sendTravelInvite(null, '123456')).tripSeq, 2);
    assert.equal((await service.getTravelActivity()).invites.alreadyCompanion, false);
    await assert.rejects(service.sendTravelInvite(null, '123456'), /已发送/);
    assert.equal(sent.filter(row => row.method === 'SendInvite').length, 1);
});

test('GetFriendCardCounts 使用己方顶层数量与好友真实数量/拥有位', async () => {
    const types = await loadTypes();
    const reply = pack(types.CardBookGetFriendCardCountsReply, {
        self_count: 2,
        counts: [
            { uid: 111, count: 3, field_3: 1, owned: 1 },
            { uid: 222, field_3: 1 },
            { uid: 333, count: 1, field_3: 1 },
        ],
    });
    const { service, sent } = buildHarness(types, { GetFriendCardCounts: reply });
    const result = await service.getTravelCardHolders('1700002');
    assert.equal(result.selfCount, 2);
    assert.deepEqual(result.holders, [{ uid: '111', count: 3, owned: true }]);
    assert.equal(sent[0].body.toString('hex'), '08a2e167');
});

test('ClearNewCards 与 GiftCard 按协议编码并回传剩余赠卡次数', async () => {
    const types = await loadTypes();
    const clear = pack(types.CardBookClearNewCardsReply, { card_ids: [1700003] });
    const gift = pack(types.CardBookGiftCardReply, {
        updated_card: { card_id: 1700002, count: 1, field_4: 1797067540, field_6: 90001 },
        give_left: 2,
    });
    const cards = pack(types.CardBookGetCardBookReply, { cards: [{ card_id: 1700002, count: 2 }] });
    const quota = pack(types.CardBookGetDailyQuotaReply, { give_left: 2, ask_left: 1 });
    const { service, sent } = buildHarness(types, {
        ClearNewCards: clear, GiftCard: gift, GetCardBook: cards, GetDailyQuota: quota,
    });
    assert.deepEqual(await service.clearTravelNewCards(undefined, ['1700003']), { cardIds: ['1700003'] });
    const result = await service.giftTravelCard(undefined, '1220537209', '1700002');
    assert.equal(result.giveLeft, 2);
    assert.equal(result.card.id, '1700002');
    const clearRequest = types.CardBookClearNewCardsRequest.decode(sent.find(row => row.method === 'ClearNewCards').body);
    assert.deepEqual(clearRequest.card_ids.map(String), ['1700003']);
    const giftRequest = types.CardBookGiftCardRequest.decode(sent.find(row => row.method === 'GiftCard').body);
    assert.match(giftRequest.uuid, /^[0-9a-f-]{36}$/i);
    assert.equal(String(giftRequest.target_uid), '1220537209');
    assert.equal(String(giftRequest.card_id), '1700002');
    const notifyType = types.CardBookCardBookChangedNotify;
    const notify = notifyType.decode(hex(pack(notifyType, { cards: [{ card_id: 1700002, count: 1, field_6: 90001 }] })));
    assert.deepEqual(notify.cards.map(card => String(card.card_id)), ['1700002']);
});

test('卡册通知只暂存待领取 UUID；ClaimCardGift 用 UUID 并以卡册增量确认', async () => {
    const types = await loadTypes();
    const giftId = 'f5b17b66-748f-4855-a033-e0a3079a01c5';
    let count = 7;
    const book = () => pack(types.CardBookGetCardBookReply, { cards: [{ card_id: 1700003, count }] });
    const { service, sent } = buildHarness(types, {
        GetCardBook: book,
        ClaimCardGift: () => { count += 1; return ''; },
        GetCardInbox: '',
    });
    const notify = types.CardBookCardGiftReceivedNotify.fromObject({
        uuid: giftId, sender_uid: '1220537209', card_id: 1700003, created_at: 1797340000,
        sender_dog_id: 90011, sender_name: '好友', companion_dog_id: 90031,
    });
    service.rememberTravelCardGift(notify);
    const inbox = await service.getTravelCardInbox();
    assert.equal(inbox.available, false, '通知只代表礼物到达，不冒充已收录');
    assert.equal(inbox.gifts[0].giftId, giftId);
    assert.equal(inbox.gifts[0].cardId, '1700003');
    const result = await service.claimTravelCardGift(undefined, giftId);
    assert.deepEqual({ ok: result.ok, confirmed: result.confirmed, count: result.card.count }, { ok: true, confirmed: true, count: 8 });
    const claim = sent.find(row => row.method === 'ClaimCardGift');
    assert.equal(types.CardBookClaimCardGiftRequest.decode(claim.body).uuid, giftId);
    await assert.rejects(service.claimTravelCardGift(undefined, giftId), /未在当前通知中确认/);
});

test('索卡使用独立 UUID，保留无卡赠送目标并遵守每日限额', async () => {
    const types = await loadTypes();
    const data = {
        ...replies, GetDailyQuota: '08031001', RequestCard: '',
        GetFriendCardCounts: pack(types.CardBookGetFriendCardCountsReply, {
            counts: [{ uid: 10001, count: 2, owned: 1 }, { uid: 10002 }],
        }),
    };
    const { service, sent } = buildHarness(types, data);
    assert.equal((await service.getTravelActivity()).cardCapabilities.askCard, true);
    const counts = await service.getTravelCardHolders('1700001');
    assert.deepEqual(counts.recipients.map(row => row.uid), ['10001', '10002']);
    await assert.rejects(service.requestTravelCard(undefined, '10002', '1700001'), /未持有/);
    await service.requestTravelCard(undefined, '10001', '1700001');
    const request = types.CardBookRequestCardRequest.decode(sent.at(-1).body);
    assert.match(request.uuid, /^[a-f0-9-]{36}$/);
    assert.deepEqual([String(request.target_uid), String(request.card_id)], ['10001', '1700001']);
    data.GetDailyQuota = '';
    await assert.rejects(service.requestTravelCard(undefined, '10001', '1700001'), /次数已用完/);
    assert.equal(sent.filter(r => r.method === 'RequestCard').length, 1);
});

test('索要和赠卡隔离，同意失败 1050009 后阻止再次同意，允许用原 UUID 拒绝', async () => {
    const types = await loadTypes();
    const uuid = '00000000-0000-4000-8000-000000000001';
    const request = { uuid, field_2: 2, sender_uid: 12345, card_id: 1700001 };
    const gift = { ...request, field_2: 1, uuid: uuid.replace(/1$/, '2') };
    const data = {
        GetDailyQuota: '080110011801', RejectCardRequest: '',
        GetCardInbox: pack(types.CardBookGetCardInboxReply, { entries: [request, gift] }),
        GetCardBook: pack(types.CardBookGetCardBookReply, { cards: [{ card_id: 1700001, count: 2 }] }),
    };
    const { service, sent } = buildHarness(types, data, { AgreeCardRequest: { code: 1050009, message: '对方今日收取次数已达上限' } });
    const inbox = await service.getTravelCardInbox();
    assert.deepEqual(inbox.gifts.map(r => r.giftId), [gift.uuid]);
    assert.deepEqual(inbox.requests.map(r => r.giftId), [uuid]);
    await assert.rejects(service.respondTravelCard(undefined, gift.uuid, true), /失效/);
    await assert.rejects(service.respondTravelCard(undefined, uuid, 'false'), /无效/);
    await assert.rejects(service.respondTravelCard(undefined, uuid, true), /1050009/);
    await assert.rejects(service.respondTravelCard(undefined, uuid, true), /已提交/);
    await service.respondTravelCard(undefined, uuid, false);
    assert.deepEqual(sent.filter(row => /^(Agree|Reject)CardRequest$/.test(row.method)).map(row => row.body.toString('hex')),
        Array(2).fill('0a24' + Buffer.from(uuid).toString('hex')));
    data.GetCardInbox = pack(types.CardBookGetCardInboxReply, { entries: [gift, { ...request, uuid: gift.uuid }] });
    const conflict = await service.getTravelCardInbox();
    assert.equal(conflict.gifts.length + conflict.requests.length, 0);
});

test('无通知也可手动领取收件箱赠卡，已确认入册的旧消息不能重复领取', async () => {
    const types = await loadTypes();
    const uuid = '00000000-0000-4000-8000-000000000003';
    const gift = { uuid, field_2: 1, sender_uid: 12345, card_id: 1700001 };
    let count = 1;
    const { service, sent } = buildHarness(types, {
        GetCardInbox: pack(types.CardBookGetCardInboxReply, { entries: [gift] }),
        GetCardBook: () => pack(types.CardBookGetCardBookReply, { cards: [{ card_id: 1700001, count }] }),
        ClaimCardGift: () => { count++; return ''; },
    });
    assert.equal((await service.claimTravelCardGift(undefined, uuid)).confirmed, true);
    service.rememberTravelCardGift(gift);
    assert.equal((await service.getTravelCardInbox()).gifts.length, 0);
    await assert.rejects(service.claimTravelCardGift(undefined, uuid), /已提交领取/);
    assert.equal(sent.filter(row => row.method === 'ClaimCardGift').length, 1);
});

test('单档和两档奖励复用 08001001，合并点券，回读已领后不再发送', async () => {
    const types = await loadTypes();
    const cards = require('../src/activity-data/travel-2026122501.json').cards.slice(0, 10).map(row => ({ card_id: row.id, count: 10 }));
    for (const firstClaimed of [false, true]) {
        const before = pack(types.CardBookGetCardBookReply, { cards }) + (firstClaimed ? '12050801120101' : '');
        const data = {
            ...replies, GetCardBook: before,
            ClaimBookProgressReward: '0a1108ea0710' + (firstClaimed ? 'c801' : '9003') + '188092b8c398feffffff011206080112020102',
        };
        const { service, sent } = buildHarness(types, data);
        const view = await service.getTravelActivity();
        assert.deepEqual(view.collection.rewards.map(r => r.state), [firstClaimed ? 'claimed' : 'claimable', 'claimable', 'locked', 'locked', 'locked']);
        const result = await service.claimTravelCardRewards();
        assert.deepEqual(result.claimedIds, [1, 2]);
        assert.equal(result.rewards[0].count, firstClaimed ? '200' : '400');
        data.GetCardBook = pack(types.CardBookGetCardBookReply, { cards }) + '1206080112020102';
        assert.equal((await service.claimTravelCardRewards()).skipped, true);
        assert.deepEqual(sent.filter(r => r.method === 'ClaimBookProgressReward').map(r => r.body.toString('hex')), ['08001001']);
    }
});

test('松茸兑换使用实测回包，库存不足、赠送最后一张、过期操作均不发写请求', async () => {
    const types = await loadTypes();
    const data = { GetCardBook: '0a0608a1e1671001', GetDailyQuota: '0801', UnlockCardByFragment: '0a1108beaae7421001180120e28699d9062802' };
    const { service, sent } = buildHarness(types, data, {}, 1796960000, [{ id: 1010, count: 32 }]);
    await assert.rejects(service.giftTravelCard(undefined, '12345', '1700001'), /至少保留/);
    await assert.rejects(service.unlockTravelCard(undefined, '1700004'), /碎片不足/);
    const result = await service.unlockTravelCard(undefined, '140105022');
    assert.equal(result.card.isNew, true);
    assert.equal(result.card.id, '140105022');
    assert.deepEqual(sent.filter(r => r.method === 'UnlockCardByFragment').map(r => r.body.toString('hex')), ['08beaae742']);
    assert.equal(sent.some(r => r.method === 'GiftCard'), false);
    const closed = buildHarness(types, data, {}, 1800000000);
    await assert.rejects(closed.service.claimTravelCardRewards(), /已经结束/);
    assert.equal(closed.sent.length, 0);
});
