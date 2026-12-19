const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProto, types } = require('../dist/utils/proto');
const { createQingMeiActivityService } = require('../dist/services/activity-center/qingmei');
const { QINGMEI_BEGIN_SEC: start, QINGMEI_DAILY_END_SEC: daily, QINGMEI_END_SEC: end, normalizeQingMeiSwitches } = require('../dist/config/qingmei-activity-window');
test.before(async () => { await loadProto(); });

test('领种与点券到期后仍能酿造一天，旧收获开关不授权酿造', () => {
    for (const now of [start - 1, start, daily, daily + 1, end, end + 1, NaN]) {
        const config = { qingmei_auto_claim_seed: true, qingmei_auto_buy_coupon_seed: true, qingmei_auto_brew: true };
        normalizeQingMeiSwitches(config, now);
        assert.equal(config.qingmei_auto_claim_seed, now >= start && now <= daily);
        assert.equal(config.qingmei_auto_buy_coupon_seed, config.qingmei_auto_claim_seed);
        assert.equal(config.qingmei_auto_brew, now >= start && now <= end);
    }
    for (const value of [undefined, 'false', 1]) {
        const config = { qingmei_auto_harvest_fruit: true, qingmei_auto_brew: value };
        normalizeQingMeiSwitches(config, start);
        assert.equal(config.qingmei_auto_brew, false);
    }
});

test('账号分开保存，旧收获开关、非布尔值及活动截止后的写入不能启用酿造', () => {
    const { globalConfig } = require('../dist/models/store/shared-state');
    const { getAutomation, applyConfigSnapshot } = require('../dist/models/store/account-config');
    const accountId = '__qingmei_plugin_test__';
    const apply = automation => applyConfigSnapshot({ automation }, { accountId, persist: false });
    const original = Date.now;
    try {
        Date.now = () => start * 1000;
        apply({ qingmei_auto_harvest_fruit: true, qingmei_auto_brew: 'false', qingmei_auto_buy_coupon_seed: '1' });
        assert.equal(getAutomation(accountId).qingmei_auto_brew, false);
        assert.equal(getAutomation(accountId).qingmei_auto_buy_coupon_seed, false);
        assert.equal(getAutomation(accountId).qingmei_auto_harvest_fruit, undefined);
        apply({ qingmei_auto_brew: true, qingmei_auto_claim_seed: true });
        apply({ sell: true });
        assert.equal(getAutomation(accountId).qingmei_auto_brew, true);
        assert.equal(getAutomation('__other__').qingmei_auto_brew, false);
        Date.now = () => (daily + 1) * 1000;
        assert.equal(getAutomation(accountId).qingmei_auto_brew, true);
        assert.equal(getAutomation(accountId).qingmei_auto_claim_seed, false);
        Date.now = () => (end + 1) * 1000;
        apply({ qingmei_auto_brew: true });
        assert.equal(globalConfig.accountConfigs[accountId].automation.qingmei_auto_brew, false);
    } finally {
        Date.now = original;
        delete globalConfig.accountConfigs[accountId];
    }
});

function fixture(opts = {}) {
    const calls = [];
    const id = '2026121702';
    const automation = { qingmei_auto_brew: true, ...opts.automation };
    let round = opts.round ?? 0;
    let started = opts.round !== undefined;
    const bag = [{ id: 40017, count: 80, uid: '16220' }, { id: 40017, count: 12, uid: '16218' },
        { id: 40017, count: 9, uid: '5', locked: true }, { id: 41221, count: 42, uid: '6' }];
    const service = createQingMeiActivityService({
        types, getAutomation: () => automation, getServerTimeSec: () => opts.now ?? start,
        getActivityWindows: async () => [{ id, beginTime: start, endTime: end }, { id: '2026121701', beginTime: start, endTime: daily }],
        ...opts.deps,
        activityWindowIsActive: () => !opts.closed, serializeMutation: fn => fn(),
        getBag: async () => opts.empty ? [] : bag, getBagItems: items => items,
        isItemLocked: item => item.locked, getMutantEffectsByIds: () => [], itemDto: item => item,
        int64Number: n => Number(n || 0), int64String: n => String(n ?? 0), positiveDecimal: String,
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        reportActivityShare: async (source, scene) => {
            calls.push(['share', source, scene]);
            if (opts.failShare) throw new Error('分享失败');
            if (opts.stop) automation.qingmei_auto_brew = false;
        },
        sendMsgAsync: async (_, method, body) => {
            assert.equal(method, 'Operate');
            const request = types.QueryActivityRequest.decode(body);
            assert.equal(String(request.activity_id), id);
            const op = Number(request.operate_type);
            calls.push(op);
            const response = { activity_id: id, operate_type: op };
            if (op === 7) {
                response.data = { activity: { activity_id: id }, qingmei_brew: { base_gold: started ? 1220 : 0, current_round: round, max_rounds: 3, finished: round === 3 } };
            } else if (op === 14) {
                const { ingredients } = types.StartQingMeiBrewRequest.decode(body).params;
                assert.deepEqual(ingredients.map(item => [String(item.uid), Number(item.count)]), [['16220', 80], ['16218', 12]]);
                started = true;
                response.qingmei_brew_started = { base_gold: 1220 };
            } else if (op === 15) {
                round++;
                if (!opts.missing) response.qingmei_quote = { round, total_gold: 1771 };
            } else if (op === 16) {
                assert.equal(Number(types.SettleQingMeiBrewRequest.decode(body).params.settlement_mode), 2);
                response.qingmei_settlement = { settlement_mode: opts.mode ?? 2, total_gold: 2656 };
                started = false;
                round = 0;
                bag.length = 0;
            } else assert.fail('unexpected operation');
            return { body: types.ActivityOperateReply.encode(types.ActivityOperateReply.create(response)).finish() };
        },
    });
    return { calls, run: service.runQingMeiDailyAutomation };
}

test('点券购买独立开关、同日不重复，礼包变成钻石时跳过，仍接续酿造', async () => {
    const pack = { id: 10007, price: { id: 1004, count: 60 }, rewards: [{ id: 20017, count: 12 }], purchasable: true };
    const bought = [];
    const ledger = new Map();
    const h = fixture({ round: 2, automation: { qingmei_auto_buy_coupon_seed: true }, deps: {
        getSystemDateKey: () => '2026-12-19',
        dailyActionLedger: () => ({ attempted: key => ledger.has(key), markAttempt: (key, date, status) => ledger.set(key, status) }),
        getMallCatalog: async () => ({ goods: [pack] }),
        purchaseMallProduct: async (...args) => bought.push(args),
    } });
    assert.equal((await h.run()).settled, true);
    assert.equal(bought.length, 0);
    pack.price.id = 1002;
    assert.equal((await h.run()).purchased, true);
    assert.equal((await h.run()).purchased, false);
    assert.deepEqual(bought, [[10007, 1, 1, { id: 1002, count: 60, rewards: [{ id: 20017, count: 12 }] }]]);
});

const share = ['share', 11, 215];
test('只投入未锁定的黑布林，逐轮确认，先分享再按模式 2 结算，以回执金豆为准', async () => {
    const h = fixture();
    const result = await h.run();
    assert.deepEqual(result.errors, []);
    assert.deepEqual(h.calls, [7, 14, 15, 15, 15, share, 16]);
    assert.equal(result.totalGold, '2656');
});

test('续酿不重复投料，已满三轮不再询价，末日不执行种子任务', async () => {
    for (const round of [0, 1, 2, 3]) {
        const h = fixture({ round, now: end, automation: { qingmei_auto_claim_seed: true, qingmei_auto_buy_coupon_seed: true } });
        const result = await h.run();
        assert.deepEqual(result.errors, []);
        assert.deepEqual(h.calls, [7, ...Array(3 - round).fill(15), share, 16]);
    }
});

test('过期、关闭或无原料不写入，缺报价时下一次先重读再续酿', async () => {
    for (const opts of [{ now: end + 1 }, { closed: true }, { automation: { qingmei_auto_brew: false, qingmei_auto_harvest_fruit: true } }, { empty: true }]) {
        const h = fixture(opts);
        assert.equal((await h.run()).attempted, false);
        assert.deepEqual(h.calls, opts.empty ? [7] : []);
    }
    const opts = { missing: true };
    const h = fixture(opts);
    assert.equal((await h.run()).errors.length, 1);
    opts.missing = false;
    assert.equal((await h.run()).settled, true);
    assert.deepEqual(h.calls, [7, 14, 15, 7, 15, 15, share, 16]);
});

test('分享失败或中途关闭不出售，非分享回执不报成功', async () => {
    for (const opts of [{ failShare: true }, { stop: true }, { mode: 1 }]) {
        const h = fixture({ round: 3, ...opts });
        const result = await h.run();
        assert.equal(result.settled, false);
        assert.equal(result.errors.length, 1);
        assert.deepEqual(h.calls, opts.mode ? [7, share, 16] : [7, share]);
    }
});
