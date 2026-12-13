const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const fs = require('node:fs');

require.extensions['.ts'] = (module, filename) => {
    const output = require('typescript').transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: require('typescript').ModuleKind.CommonJS, target: require('typescript').ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    module._compile(output, filename);
};
const travelSource = path.join(__dirname, '../src/services/activity-center/travel.ts');
require(travelSource);
require.cache[require.resolve('../dist/services/activity-center/travel')]
    = require.cache[require.resolve(travelSource)];
const { createTravelService } = require('../dist/services/activity-center/travel');

// 使用文档中给出的脱敏数值重建，而非登录账号或读取原始会话。
const root = new protobuf.Root().loadSync(['activitypb.proto', 'travelpb.proto']
    .map(name => path.join(__dirname, '../src/proto', name)), { keepCase: true }).resolveAll();
const types = Object.fromEntries(['ActivityListRequest', 'ActivityListReply', 'ActivityOperateReply', 'ActiviesChangeNotify']
    .map(name => [name, root.lookupType(`gamepb.activitypb.${name}`)]));
types.TravelGrowthFundOperateRequest = root.lookupType('gamepb.travelpb.GrowthFundOperateRequest');
const begin = 1796954400;
const end = 1799510399;
const activity = { activity_id: 2026122501, type: 23, begin_time: begin, end_time: end };
const free = { id: 206012, count: 1 };
const paid = { id: 209002, count: 1 };
const pack = (type, value) => type.encode(type.fromObject(value)).finish();
function makeFund() {
    return {
        progress: 240, achieved_tier: 1, field_6: 2, field_7: 10, field_8: 1009, field_9: { field_1: 1, field_2: 1 },
        unlock_cost: [{ id: 1004, count: 360 }],
        tiers: Array.from({ length: 40 }, (_, i) => ({
            tier_id: i + 1, state: i ? 1 : 3, free_claimed: i ? undefined : 1,
            conditions: [{ current_value: 240, target_value: i ? i * 1000 : undefined, reached: !i }],
            free_reward: [free], reward: [paid],
        })),
    };
}
function harness(fund, now = begin, receipt, head = activity, operateType = 76) {
    const calls = [];
    const list = pack(types.ActivityListReply, {
        activities: [{ activity: { activity_id: 2026122500 }, children: [{ activity: head, growth_fund: fund }] }],
    });
    const service = createTravelService({
        types, getServerTimeSec: () => now, int64String: String, int64Number: value => Number(value || 0),
        serializeMutation: fn => fn(), businessError: (code, message) => Object.assign(new Error(message), { code }),
        itemDto: item => ({ id: String(item.id), count: String(item.count) }),
        sendMsgAsync: async (serviceName, method, body) => {
            assert.equal(serviceName, 'gamepb.activitypb.ActivityService');
            calls.push(method);
            if (method === 'List') {
                assert.equal(body.toString('hex'), '0801');
                return { body: list };
            }
            assert.equal(method, 'Operate');
            const request = types.TravelGrowthFundOperateRequest.decode(body);
            assert.equal(String(request.activity_id), '2026122501');
            assert.equal(Number(request.operate_type), operateType);
            if (operateType === 76) assert.equal(body.length, 8);
            if (operateType === 101) {
                assert.deepEqual([Number(request.field_202.field_1.field_1), Number(request.field_202.field_1.field_2)], [1, fund.achieved_tier]);
            }
            return { body: pack(types.ActivityOperateReply, receipt) };
        },
    });
    return { list, service, calls };
}

test('川蜀纪行：List 和通知同构，40 档共享 240 积分，免费和进阶独立', async () => {
    const { service, list } = harness(makeFund());
    const notify = types.ActiviesChangeNotify.decode(list);
    const fund = notify.activities[0].children[0].growth_fund;
    assert.deepEqual([fund.progress, fund.achieved_tier, fund.field_6, fund.field_7, fund.field_8,
        fund.field_9.field_1, fund.field_9.field_2].map(Number), [240, 1, 2, 10, 1009, 1, 1]);
    assert.deepEqual(types.ActiviesChangeNotify.encode(notify).finish(), list);
    const pass = await service.getTravelPass();
    assert.equal(pass.progress, 240);
    assert.equal(pass.tiers.length, 40);
    assert.equal(pass.tiers[1].conditions[0].target - pass.progress, 760);
    assert.equal(pass.tiers[0].freeRewards[0].id, '206012');
    assert.equal(pass.tiers[0].freeClaimed, true);
    assert.equal(pass.tiers[0].rewards[0].id, '209002');
    assert.deepEqual(pass.costs, []);
    assert.deepEqual(pass.claimable, []);
});

test('川蜀纪行：积分优先使用 f4，缺省才回退条件；初始缺省为零', async () => {
    const fund = makeFund();
    fund.progress = 333;
    assert.equal((await harness(fund).service.getTravelPass()).progress, 333);
    delete fund.progress;
    assert.equal((await harness(fund).service.getTravelPass()).progress, 240);
    for (const tier of fund.tiers) delete tier.conditions[0].current_value;
    assert.equal((await harness(fund).service.getTravelPass()).progress, 0);
});

test('川蜀纪行：只取本次 f176 领奖回执，不累计历史档位或通用奖励', async () => {
    const fund = makeFund();
    fund.tiers[0].state = 2;
    delete fund.tiers[0].free_claimed;
    const receipt = {
        growth_fund_claim: { claimed_tier_ids: [1], awards: [free] }, rewards: [paid],
        data: { growth_fund: { tiers: [{ tier_id: 1, state: 3 }, { tier_id: 2, state: 3 }] } },
    };
    for (const now of [begin, end]) {
        const { service, calls } = harness(fund, now, receipt);
        assert.deepEqual(await service.claimTravelPass(), { claimed: [1], rewards: [{ id: '206012', count: '1' }] });
        assert.deepEqual(calls, ['List', 'Operate']);
    }
    await assert.rejects(harness(fund, begin, { data: receipt.data }).service.claimTravelPass(), { code: 'TRAVEL_PASS_UNCONFIRMED' });
});

test('川蜀纪行：活动期外、服务端提前结束、仅有未解锁奖励时阻止写入', async () => {
    const fund = makeFund();
    fund.tiers[0].state = 2;
    for (const now of [begin - 1, end + 1]) {
        const { service, calls } = harness(fund, now);
        await assert.rejects(service.claimTravelPass(), { code: 'TRAVEL_INACTIVE' });
        assert.deepEqual(calls, []);
    }
    const closed = harness(fund, end, null, { ...activity, end_time: end - 1 });
    await assert.rejects(closed.service.claimTravelPass(), { code: 'TRAVEL_INACTIVE' });
    assert.deepEqual(closed.calls, ['List']);
    const locked = harness(fund);
    await assert.rejects(locked.service.claimTravelPass(), { code: 'TRAVEL_PASS_NOT_READY' });
    assert.deepEqual(locked.calls, ['List']);
});

test('Operate(101) uses f202 to persist the achieved tier without claiming rewards', async () => {
    const fund = makeFund();
    fund.achieved_tier = 2;
    const receipt = { data: { growth_fund: { progress: 1248, achieved_tier: 2 } } };
    const { service, calls } = harness(fund, begin, receipt, activity, 101);
    assert.deepEqual(await service.markTravelPassViewed(), { achievedTier: 2, progress: 1248 });
    assert.deepEqual(calls, ['List', 'Operate']);
});
