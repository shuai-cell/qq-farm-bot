/**
 * 宠物旅行自动化单测：选狗 / 选食物 / 选玩具 / 领奖 / 出发顺序。
 * 状态与依赖全部注入，不发任何真实请求。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const auto = require('../dist/services/travel-auto');
const {
    runTravelAutomation,
    isTravelAutomationEnabled,
    rankTravelDogs,
    canTravel,
    canGuard,
    pickTravelFood,
    pickTravelToy,
    isTraveling,
    selectTravelDog,
    canGuardForSwap,
    resetTravelAutomationState,
} = auto;

function dog(id, extra = {}) {
    return {
        id: String(id),
        name: `狗${id}`,
        unlocked: true,
        speed: 100,
        speedBonus: 1,
        busy: false,
        resting: false,
        restRemainingSec: 0,
        fatigued: false,
        guarding: false,
        state: 0,
        ...extra,
    };
}
function food(id, extra = {}) {
    return {
        id: String(id),
        name: `食物${id}`,
        unlocked: true,
        level: 1,
        unlockLevel: 1,
        rarity: 1,
        owned: 0,
        price: 10000,
        currency: '金币',
        shop: { goodsId: `3000${id}`, currency_id: '1001', price: 10000 },
        ...extra,
    };
}
function toy(id, count, rarity = 1) {
    return { id: String(id), name: `玩具${id}`, count, rarity };
}
function receivedInvite(uid, extra = {}) {
    return { uid, state: 1, inviteUuid: 'fixture-invite', tripSeq: '1',
        beginTime: 1796980000 - 600, endTime: 1796980000 + 1800, remainingSec: 1800, ...extra };
}

const DEFAULT_FLAGS = {
    travel_auto_enabled: true,
    travel_auto_claim_letter: true,
    travel_auto_claim_settle: true,
    travel_auto_claim_pass: true,
    travel_auto_start_trip: true,
    travel_auto_buy_food: true,
    travel_auto_buy_allow_gold: true,
    travel_auto_buy_allow_coupon: false,
    travel_auto_buy_allow_diamond: false,
    travel_auto_guard_swap: true,
    travel_auto_invite: false,
    travel_auto_wait_friend: false,
    travel_auto_prefer_owned_diamond_food: true,
    travel_auto_strategy: 'smart',
    travel_auto_take_toy: true,
    travel_auto_join_mode: 'off',
    travel_auto_join_max_minutes: 30,
    travel_auto_unlock_card_id: '',
    travel_auto_invite_account_uids: [],
    travel_auto_invite_friend_uids: [],
};

test('卡册领奖独立排程，默认关闭，已过期或更改配置时不发请求', async () => {
    const { travelPluginConfig } = require('../dist/config/travel-activity-window');
    const flags = { travel_auto_enabled: true, travel_auto_claim_card_rewards: true };
    assert.equal(travelPluginConfig({}, 1796980000).travel_auto_claim_card_rewards, false);
    assert.equal(travelPluginConfig(flags, 1796980000).travel_auto_claim_card_rewards, true);
    assert.equal(travelPluginConfig(flags, auto.TRAVEL_ACTIVITY_END_SEC + 1).travel_auto_claim_card_rewards, false);
    assert.equal(isTravelAutomationEnabled(flags, auto.TRAVEL_ACTIVITY_END_SEC + 1), false);
    const h = harness(baseState({ cardBookAvailable: true, collection: { rewards: [{ state: 'claimable' }] } }));
    await runTravelAutomation({ travel_auto_enabled: true, travel_auto_claim_pass: true }, { ...h.deps, getTravelPass: async () => ({ claimable: [] }) });
    await runTravelAutomation(flags, { ...h.deps, isCurrent: () => false });
    assert.deepEqual(h.names(), []);
});

test('卡册两档一次合领，检查最新状态，忽略已领、未达成和未知档位', async () => {
    const flags = { travel_auto_enabled: true, travel_auto_claim_card_rewards: true };
    const state = baseState({ cardBookAvailable: true, collection: { rewards: [{ state: 'claimable' }, { state: 'claimable' }] } });
    const h = harness(state, {
        'claim-card-rewards': () => baseState({ cardBookAvailable: true, collection: { rewards: [{ state: 'claimed' }, { state: 'locked' }, { state: 'unknown' }] } }),
    });
    const result = await runTravelAutomation(flags, h.deps);
    assert.equal(result.cardRewards, 1);
    assert.ok(h.logs.some(entry => entry.message.includes('点券×400')));
    await runTravelAutomation(flags, h.deps);
    assert.deepEqual(h.names(), ['claim-card-rewards']);
    const unavailable = harness({ ...state, cardBookAvailable: false });
    await runTravelAutomation(flags, unavailable.deps);
    assert.deepEqual(unavailable.names(), []);
    const stale = harness(state, { cardResult: { ok: true, skipped: true, rewards: [] } });
    assert.equal((await runTravelAutomation(flags, stale.deps)).cardRewards, 0);
    const failed = harness(state, { fail: ['claim-card-rewards'] });
    assert.equal((await runTravelAutomation(flags, failed.deps)).errors, 1);
    assert.deepEqual(failed.names(), ['claim-card-rewards']);
});

function baseState(extra = {}) {
    return {
        serverTime: 1796980000,
        trip: { status: 0, endTime: 0, remainingSec: 0, settlePending: false },
        settlePending: false,
        guardDogId: '',
        guardAvailable: true,
        dogs: [dog(90003, { speed: 200, speedBonus: 2 }), dog(90031, { speed: 500, speedBonus: 5 })],
        foods: [food(1), food(5, { level: 5, unlockLevel: 21, owned: 2 })],
        toys: [toy(70110003, 0), toy(70110004, 2, 2)],
        letters: [],
        ...extra,
    };
}

/** 注入依赖；action 的 hook 可以改 cur 模拟服务端状态变化。 */
function harness(initial, hooks = {}) {
    const calls = [];
    const logs = [];
    let cur = initial;
    const record = (name, value = {}) => {
        calls.push({ name, value });
        if (hooks[name]) cur = hooks[name](cur, value) || cur;
        return value;
    };
    const deps = {
        getTravelActivity: async () => cur,
        getTravelPass: async () => (hooks.passState ? hooks.passState() : { claimable: [1, 2] }),
        claimTravelLetter: async () => record('claim-letter', { rewards: [{ id: '1005', count: 20 }] }),
        claimTravelSettle: async () => record('claim-settle', hooks.settleResult || { ok: true }),
        claimTravelPass: async () => record('claim-pass', { claimed: [1, 2], rewards: [] }),
        claimTravelCardRewards: async () => record('claim-card-rewards', hooks.cardResult || { ok: true, rewards: [{ name: '点券', count: 400 }] }),
        buyTravelFood: async (goodsId, count) => record('buy-food', { goodsId, count }),
        placeTravelItem: async (input) => record('place-item', input),
        withdrawTravelDog: async () => record('withdraw-guard', { ok: true }),
        deployTravelDog: async (dogId) => record('deploy-guard', { dogId }),
        sendTravelInvite: async (uid) => record('send-invite', { uid }),
        unlockTravelCard: async (cardId) => record('unlock-card', { cardId }),
        getServerTimeSec: () => 1796980000,
        log: (_module, message, meta) => logs.push({ message, meta }),
        sleep: async () => {},
    };
    if (hooks.fail) {
        const DEP_KEY = {
            'claim-letter': 'claimTravelLetter',
            'claim-settle': 'claimTravelSettle',
            'claim-pass': 'claimTravelPass',
            'claim-card-rewards': 'claimTravelCardRewards',
            'buy-food': 'buyTravelFood',
            'place-item': 'placeTravelItem',
            'withdraw-guard': 'withdrawTravelDog',
            'deploy-guard': 'deployTravelDog',
            'unlock-card': 'unlockTravelCard',
        };
        for (const name of hooks.fail) {
            const key = DEP_KEY[name] || name;
            deps[key] = async (...args) => {
                calls.push({ name, value: args });
                throw new Error(`${name} 被服务端拒绝`);
            };
        }
    }
    return { calls, logs, names: () => calls.map(call => call.name), deps };
}

// ===== 纯函数 =====

test('按旅行加点降序排狗；休息倒计时、守护、旅行中、疲劳都不能出游', () => {
    const dogs = [
        dog(90001, { speedBonus: 1 }),
        dog(90031, { speedBonus: 5, guarding: true }),
        dog(90021, { speedBonus: 5, resting: true, restRemainingSec: 3600 }),
        dog(90003, { speedBonus: 2 }),
        dog(90011, { speedBonus: 2, state: 2, busy: true }),
        dog(90002, { speedBonus: 1, unlocked: false }),
    ];
    assert.deepEqual(rankTravelDogs(dogs).map(row => row.id), ['90031', '90021', '90011', '90003', '90001']);
    assert.equal(canTravel(dogs[0]), true);
    assert.equal(canTravel(dogs[1]), false, '守护中');
    assert.equal(canTravel(dogs[2]), false, '休息中');
    assert.equal(canTravel(dogs[4]), false, '旅行中');
    assert.equal(canTravel(dogs[5]), false, '未解锁');
    // state 已归 0 但休息倒计时还没走完，同样不能出游（真实抓包见 90003）
    assert.equal(canTravel(dog(90099, { restRemainingSec: 300 })), false);
    assert.equal(canGuard(dogs[0], '90031'), true);
    assert.equal(canGuard(dogs[0], '90001'), false, '不能让出游狗自己看护');
    assert.equal(canGuard(dogs[2], '90031'), false, '休息中的狗不能看护');

    assert.equal(isTraveling({ dogs: [dog(90031, { busy: true })], trip: {} }), true);
    assert.equal(isTraveling({ dogs: [dog(90031)], trip: { remainingSec: 1200 } }), true);
    assert.equal(isTraveling({ dogs: [dog(90031)], trip: { status: 2, remainingSec: 0 } }), false,
        'status 只是行程序号，不能当旅行中判据');
});

test('食物按已解锁的高等级优先，库存 0 只挑货币开关允许购买的那份', () => {
    const foods = [
        food(1, { owned: 3 }),
        food(5, { level: 5, unlockLevel: 21, currency: '钻石', shop: { goodsId: '30020', currency_id: '1004' } }),
        food(4, { level: 4, unlockLevel: 16, currency: '金币', shop: { goodsId: '30013', currency_id: '1001' } }),
        food(3, { level: 3, unlocked: false }),
    ];
    const state = { foods: foods.slice(1) };
    assert.equal(pickTravelFood({ foods }, DEFAULT_FLAGS).id, '1', '先消耗已有库存，缺货才买');
    // 默认只开金币：钻石的最高档不能买，落到 4 级金币食物
    assert.equal(pickTravelFood(state, DEFAULT_FLAGS).id, '4');
    // 即使旧配置显式开启钻石，付费币种也不进入自动购买候选。
    assert.equal(pickTravelFood(state, { ...DEFAULT_FLAGS, travel_auto_buy_allow_diamond: true }).id, '4');
    // 旅行自动购买当前仅允许核价后的金币白名单，点券和未知币种均跳过。
    const coupon = food(6, { level: 6, currency: '点券', shop: { goodsId: '30030', currency_id: '1002' } });
    const unknown = food(7, { level: 7, currency: '未知', shop: { goodsId: '30031', currency_id: '9999' } });
    assert.equal(pickTravelFood({ foods: [...state.foods, coupon, unknown] }, DEFAULT_FLAGS).id, '4');
    assert.equal(pickTravelFood({ foods: [...state.foods, coupon, unknown] }, { ...DEFAULT_FLAGS, travel_auto_buy_allow_coupon: true }).id, '4');
    // 旧钻石库存偏好不越过品质/等级排序，更不允许购买钻石。
    const carriedDiamond = food(8, { level: 1, owned: 1, currency: '钻石', shop: { goodsId: '30040', currency_id: '1004' } });
    assert.equal(pickTravelFood({ foods: [food(5, { level: 5, owned: 2 }), carriedDiamond] }, DEFAULT_FLAGS).id, '5');
    assert.equal(pickTravelFood({ foods: [food(5, { level: 5, owned: 2 }), carriedDiamond] }, { ...DEFAULT_FLAGS, travel_auto_prefer_owned_diamond_food: false }).id, '5');
    // 关掉购买：只从有库存的里挑
    assert.equal(pickTravelFood(state, { ...DEFAULT_FLAGS, travel_auto_buy_food: false }), null);
    assert.equal(pickTravelFood({ foods: [food(5, { unlocked: false })] }, DEFAULT_FLAGS), null);
});

test('玩具只挑有库存且稀有度高的，全没库存返回 null', () => {
    const state = { toys: [toy(1, 0, 4), toy(2, 2, 1), toy(3, 1, 2)] };
    assert.equal(pickTravelToy(state).id, '3');
    assert.equal(pickTravelToy({ toys: [toy(1, 0), toy(2, 0)] }), null);
});

test('总开关与功能开关', () => {
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS, 1796980000), true);
    assert.equal(isTravelAutomationEnabled({ ...DEFAULT_FLAGS, travel_auto_enabled: false }, 1796980000), false);
    assert.equal(isTravelAutomationEnabled({ travel_auto_enabled: true }, 1796980000), false);
    assert.equal(isTravelAutomationEnabled({ travel_auto_enabled: true, travel_auto_start_trip: true }, 1796980000), true);
    // 活动开始前、结束后、边界时刻都不排程，即便历史配置里开关仍开着。
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS, auto.TRAVEL_ACTIVITY_BEGIN_SEC - 1), false);
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS, auto.TRAVEL_ACTIVITY_BEGIN_SEC), true);
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS, auto.TRAVEL_ACTIVITY_END_SEC), true);
    assert.equal(isTravelAutomationEnabled(DEFAULT_FLAGS, auto.TRAVEL_ACTIVITY_END_SEC + 1), false);
});

// ===== 一轮自动化 =====

test('默认全开：领信 → 结算 → 战令 → 缺货采购 → 收回看护 → 确认换岗 → 出发', async () => {
    const state = baseState({
        settlePending: true,
        trip: { status: 1, endTime: 0, remainingSec: 0, settlePending: true },
        guardDogId: '90031',
        dogs: [dog(90003, { speed: 200, speedBonus: 2 }), dog(90031, { speed: 500, speedBonus: 5, guarding: true })],
        foods: [food(1), food(5, { level: 5, unlockLevel: 21, owned: 0 })],
        toys: [toy(70110003, 0)],
        letters: [{ state: 1, letterId: '5', createdAt: 1, rewards: [{ id: '1005', count: 20 }] }],
    });
    const h = harness(state, {
        'claim-settle': cur => ({ ...cur, settlePending: false, trip: { ...cur.trip, status: 0, settlePending: false } }),
        'claim-letter': cur => ({ ...cur, letters: [] }),
        'withdraw-guard': cur => ({
            ...cur,
            guardDogId: '',
            dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, guarding: false } : row),
        }),
        'deploy-guard': (cur, value) => ({
            ...cur,
            guardDogId: String(value.dogId),
            dogs: cur.dogs.map(row => ({ ...row, guarding: row.id === String(value.dogId) })),
        }),
        'buy-food': cur => ({
            ...cur,
            foods: cur.foods.map(row => row.id === '5' ? { ...row, owned: 1 } : row),
        }),
        'place-item': cur => ({
            ...cur,
            dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row),
        }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), [
        'claim-letter', 'claim-settle', 'claim-pass', 'buy-food', 'withdraw-guard', 'deploy-guard', 'place-item',
    ]);
    assert.equal(result.letters, 1);
    assert.equal(result.settle, 1);
    assert.equal(result.pass, 1);
    assert.equal(result.bought, 1);
    assert.equal(result.trip, 1);
    assert.equal(result.guard, 1);

    const buy = h.calls.find(call => call.name === 'buy-food').value;
    assert.equal(buy.goodsId, '30005');
    assert.equal(buy.count, 1);
    const place = h.calls.find(call => call.name === 'place-item').value;
    assert.equal(place.dogId, '90031', '优先加点最高的比熊犬');
    assert.equal(place.foodId, '5', '优先已解锁的高等级食物');
    assert.equal(place.toyId, '', '玩具没库存就不带');
    assert.equal(h.calls.find(call => call.name === 'deploy-guard').value.dogId, '90003');
});

test('已有旅行中的狗：跳过整个出发流程，领取照常执行', async () => {
    const state = baseState({
        trip: { status: 2, endTime: 1796987200, remainingSec: 7200 },
        dogs: [dog(90031, { busy: true, state: 2 }), dog(90003)],
        letters: [{ state: 1, letterId: '7', createdAt: 2 }],
    });
    const h = harness(state, { 'claim-letter': cur => ({ ...cur, letters: [] }) });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.deepEqual(h.names(), ['claim-letter', 'claim-pass']);
    assert.equal(result.trip, 0);
    assert.equal(result.settle, 0, '旅行途中不能误领结算');
    assert.ok(h.logs.some(row => /已有宠物犬在旅行中/.test(row.message)));
});

test('status=1 但仍在旅行中时不发 ClaimSettle（status 只是行程序号）', async () => {
    const state = baseState({
        trip: { status: 1, endTime: 1796987200, remainingSec: 7200 },
        dogs: [dog(90031, { busy: true, state: 2 })],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(!h.names().includes('claim-settle'));
    assert.ok(!h.names().includes('place-item'));
});

test('服务端说结算已领过（1049013）时，本轮仍继续出发，不再被待领状态卡死', async () => {
    const state = baseState({
        settlePending: true,
        trip: { status: 1, settlePending: true },
        foods: [food(5, { level: 5, owned: 1 })],
    });
    // 状态接口故意一直返回 settlePending=true，模拟服务端标记丢失
    const h = harness(state, {
        settleResult: { ok: true, alreadyClaimed: true },
        passState: () => ({ claimable: [] }),
        'place-item': cur => ({ ...cur, dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row) }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(h.names().includes('claim-settle'));
    assert.ok(h.names().includes('place-item'), '结算已领过就该继续出发');
    assert.equal(result.settle, 0, '不能把已领过的结算算成本轮领奖');
    assert.equal(result.trip, 1);
    assert.ok(h.logs.some(row => /服务端已领取/.test(row.message)));
});

test('领完结算但状态仍判待领时，本轮继续出发（不靠下一轮解锁）', async () => {
    const state = baseState({
        settlePending: true,
        trip: { status: 1, settlePending: true },
        foods: [food(5, { level: 5, owned: 1 })],
    });
    const h = harness(state, {
        passState: () => ({ claimable: [] }),
        'place-item': cur => ({ ...cur, dogs: cur.dogs.map(row => row.id === '90031' ? { ...row, busy: true, state: 2 } : row) }),
    });
    const result = await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(h.names().includes('place-item'));
    assert.equal(result.settle, 1);
    assert.equal(result.trip, 1);
});

test('结算待领但领取开关关闭：不出发，避免服务端拒绝', async () => {
    const state = baseState({ settlePending: true, trip: { status: 1, settlePending: true } });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_claim_settle: false }, h.deps);
    assert.ok(!h.names().includes('claim-settle'));
    assert.ok(!h.names().includes('place-item'));
    assert.ok(h.logs.some(row => /游历结算待领取/.test(row.message)));
});

test('只开金币购买：钻石高档食物跳过，买下一档金币食物', async () => {
    const state = baseState({
        foods: [
            food(5, { level: 5, currency: '钻石', shop: { goodsId: '30020', currency_id: '1004' } }),
            food(4, { level: 4, currency: '金币', shop: { goodsId: '30013', currency_id: '1001' } }),
        ],
        toys: [],
    });
    const h = harness(state, {
        'buy-food': cur => ({ ...cur, foods: cur.foods.map(row => row.id === '4' ? { ...row, owned: 1 } : row) }),
        passState: () => ({ claimable: [] }),
    });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    const buy = h.calls.find(call => call.name === 'buy-food');
    assert.equal(buy.value.goodsId, '30013');
    assert.equal(h.calls.find(call => call.name === 'place-item').value.foodId, '4');
});

test('关掉购买开关时，库存为 0 的高等级食物不会触发 BuyGoods', async () => {
    const state = baseState({
        foods: [food(5, { level: 5 }), food(1, { owned: 2 })],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_buy_food: false }, h.deps);
    assert.ok(!h.names().includes('buy-food'));
    assert.equal(h.calls.find(call => call.name === 'place-item').value.foodId, '1');
});

test('休息倒计时未结束的狗不出发，跳过说明带剩余分钟', async () => {
    const state = baseState({
        dogs: [dog(90031, { speedBonus: 5, resting: true, restRemainingSec: 3540 })],
        toys: [],
    });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation(DEFAULT_FLAGS, h.deps);
    assert.ok(!h.names().includes('place-item'));
    assert.ok(h.logs.some(row => /休息剩余 59 分钟/.test(row.message)));
});

test('购买后库存仍为 0 或出发失败时不继续发写请求', async () => {
    const noStock = baseState({ foods: [food(5, { level: 5 })] });
    const h1 = harness(noStock, { passState: () => ({ claimable: [] }) });
    const one = await runTravelAutomation(DEFAULT_FLAGS, h1.deps);
    assert.deepEqual(h1.names(), ['buy-food']);
    assert.ok(one.errors > 0);

    const h2 = harness(noStock, { fail: ['place-item'], passState: () => ({ claimable: [] }), 'buy-food': cur => ({
        ...cur, foods: cur.foods.map(row => ({ ...row, owned: 1 })),
    }) });
    const two = await runTravelAutomation(DEFAULT_FLAGS, h2.deps);
    assert.ok(!h2.names().includes('deploy-guard'));
    assert.ok(two.errors > 0);
});

test('关闭总开关或自动出游开关：不发任何写请求', async () => {
    const h1 = harness(baseState());
    const off = await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_enabled: false }, h1.deps);
    assert.equal(off.skipped, true);
    assert.deepEqual(h1.names(), []);

    const h2 = harness(baseState(), { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_start_trip: false }, h2.deps);
    assert.deepEqual(h2.names(), []);
});

test('旅行中按邀请窗口持续补邀：单轮发完明确白名单中的所有可邀请好友并防重复', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const tripBegin = now - 600;
    const state = baseState({
        serverTime: now,
        trip: { beginTime: tripBegin, endTime: now + 3600, remainingSec: 3600, settlePending: false },
        dogs: [dog(90031, { busy: true, state: 2 })],
        invites: {
            inviteOpen: true, inviteDeadline: tripBegin + 3600, sentAvailable: true,
            sent: [
                { uid: '100000001', nickname: '旅行中的好友', state: 3 },
                { uid: '100000002', nickname: '可邀好友甲', state: 1 },
                { uid: '100000003', nickname: '可邀好友乙', state: 1 },
            ],
            received: [], companions: [], companionCount: 0, alreadyCompanion: false,
        },
    });
    const flags = {
        ...DEFAULT_FLAGS, travel_auto_start_trip: false, travel_auto_claim_letter: false,
        travel_auto_claim_settle: false, travel_auto_claim_pass: false, travel_auto_invite: true,
        travel_auto_invite_account_uids: ['100000001'],
        travel_auto_invite_friend_uids: ['100000002', '100000003'],
    };
    const first = harness(state);
    const result1 = await runTravelAutomation(flags, first.deps);
    assert.equal(result1.invites, 2);
    assert.deepEqual(first.calls.filter(call => call.name === 'send-invite').map(call => call.value.uid), ['100000002', '100000003']);

    // 让第一位从可邀转为等待响应，下一 tick 会越过旅行中的账号，并补邀下一位白名单好友。
    const nextState = { ...state, invites: { ...state.invites, sent: [
        { uid: '100000001', nickname: '旅行中的好友', state: 3 },
        { uid: '100000002', nickname: '可邀好友甲', state: 2 },
        { uid: '100000003', nickname: '可邀好友乙', state: 1 },
    ] } };
    const second = harness(nextState);
    const result2 = await runTravelAutomation(flags, second.deps);
    assert.equal(result2.invites, 0);
    assert.deepEqual(second.calls.filter(call => call.name === 'send-invite'), []);
});

test('自动邀请在窗口关闭、名单读取失败、目标已同行或无白名单时保持只读', async () => {
    const now = 1796980000;
    const beginTime = now - 600;
    const state = baseState({
        trip: { beginTime, endTime: now + 600, remainingSec: 600 },
        dogs: [dog(90031, { busy: true, state: 2 })],
        invites: { inviteOpen: true, inviteDeadline: beginTime + 3600, sentAvailable: true,
            sent: [{ uid: '100000002', state: 1 }], companions: [], companionCount: 0 },
    });
    const flags = { ...DEFAULT_FLAGS, travel_auto_start_trip: false, travel_auto_claim_letter: false,
        travel_auto_claim_settle: false, travel_auto_claim_pass: false, travel_auto_invite: true,
        travel_auto_invite_friend_uids: ['100000002'] };
    const cases = [
        { state: { ...state, invites: { ...state.invites, inviteOpen: false } }, flags },
        { state: { ...state, invites: { ...state.invites, sentAvailable: false } }, flags },
        { state: { ...state, invites: { ...state.invites, companions: [{ uid: '100000002' }], companionCount: 1, alreadyCompanion: true } }, flags },
        { state, flags: { ...flags, travel_auto_invite_friend_uids: [] } },
    ];
    for (const sample of cases) {
        const h = harness(sample.state);
        await runTravelAutomation(sample.flags, h.deps);
        assert.ok(!h.names().includes('send-invite'));
    }
});

test('活动结束后把旅行开关归一化为关闭，边界时刻保持原值', () => {
    const { normalizeTravelSwitches, isTravelActivityActive, TRAVEL_ACTIVITY_BEGIN_SEC, TRAVEL_ACTIVITY_END_SEC } =
        require('../dist/config/travel-activity-window');
    const flags = {
        travel_auto_enabled: true,
        travel_auto_claim_letter: true,
        travel_auto_start_trip: true,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_diamond: false,
        star_solar_claim: true,
    };
    normalizeTravelSwitches(flags, TRAVEL_ACTIVITY_END_SEC);
    assert.equal(flags.travel_auto_enabled, true, '结束时刻仍有效');
    normalizeTravelSwitches(flags, TRAVEL_ACTIVITY_END_SEC + 1);
    for (const key of ['travel_auto_enabled', 'travel_auto_claim_letter', 'travel_auto_start_trip', 'travel_auto_buy_allow_gold'])
        assert.equal(flags[key], false, `${key} 应被归一化关闭`);
    assert.equal(flags.star_solar_claim, true, '其它活动开关不受影响');
    assert.equal(isTravelActivityActive(TRAVEL_ACTIVITY_BEGIN_SEC - 1), false);
    assert.equal(isTravelActivityActive(TRAVEL_ACTIVITY_BEGIN_SEC), true);
    assert.equal(isTravelActivityActive(TRAVEL_ACTIVITY_END_SEC), true);
    assert.equal(isTravelActivityActive(TRAVEL_ACTIVITY_END_SEC + 1), false);
});

test('smart 同速轮换避开上次出游犬，speed 仍按速度优先，idle 只选可出游犬', () => {
    resetTravelAutomationState();
    const dogs = [dog(90001, { speed: 100, speedBonus: 1 }), dog(90002, { speed: 100, speedBonus: 1 })];
    assert.equal(selectTravelDog(dogs, 'smart', '90001').id, '90002');
    assert.equal(selectTravelDog(dogs, 'speed', '90001').id, '90002');
    const guarding = dog(90003, { speedBonus: 5, guarding: true });
    assert.equal(selectTravelDog([guarding, dogs[0]], 'idle').id, '90001');
    assert.equal(canGuardForSwap(dog(90004, { state: 3, resting: true, restRemainingSec: 300 }), '90001'), true);
    assert.equal(canGuardForSwap(dog(90005, { state: 2, busy: true }), '90001'), false);
});

test('travel_auto_take_toy=false 时 PlaceItem 不带玩具', async () => {
    resetTravelAutomationState();
    const h = harness(baseState({ foods: [food(5, { owned: 1 })] }), { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_take_toy: false, travel_auto_claim_letter: false, travel_auto_claim_settle: false, travel_auto_claim_pass: false }, h.deps);
    const place = h.calls.find(call => call.name === 'place-item');
    assert.equal(place.value.toyId, '');
    assert.equal(place.value.toyCount, 0);
});

test('换岗先核实食物与替补，先部署替补再出发；失败时回读恢复原守护犬', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const tripBegin = now - 600;
    const state = baseState({
        serverTime: now,
        guardDogId: '90031',
        dogs: [dog(90003, { speed: 200, speedBonus: 2 }), dog(90031, { speed: 500, speedBonus: 5, guarding: true })],
        foods: [food(5, { owned: 1 })],
    });
    const h = harness(state, {
        'withdraw-guard': cur => ({ ...cur, guardDogId: '', dogs: cur.dogs.map(row => ({ ...row, guarding: false })) }),
    });
    h.state = state;
    h.deps.getTravelActivity = async () => h.state;
    h.deps.withdrawTravelDog = async () => {
        h.calls.push({ name: 'withdraw-guard', value: {} });
        h.state = { ...h.state, guardDogId: '', dogs: h.state.dogs.map(row => ({ ...row, guarding: false })) };
        return { ok: true };
    };
    const realDeploy = h.deps.deployTravelDog;
    let attempts = 0;
    h.deps.deployTravelDog = async (id) => {
        attempts++;
        h.calls.push({ name: attempts === 1 ? 'deploy-fail' : 'restore-guard', value: { dogId: id } });
        if (attempts === 1) throw new Error('fixture deploy failed');
        h.setState({ ...h.getState(), guardDogId: String(id), dogs: h.getState().dogs.map(row => ({ ...row, guarding: row.id === String(id) })) });
        return realDeploy(id);
    };
    h.getState = () => h.state;
    h.setState = value => { h.state = value; };
    // Harness getTravelActivity reads the closed-over snapshot, so this case uses a custom read over h.state.
    h.state = state;
    h.deps.getTravelActivity = async () => h.state;
    await runTravelAutomation({ ...DEFAULT_FLAGS, travel_auto_claim_letter: false, travel_auto_claim_settle: false, travel_auto_claim_pass: false }, h.deps);
    assert.deepEqual(h.names().slice(0, 3), ['withdraw-guard', 'deploy-fail', 'restore-guard']);
    assert.ok(h.names().indexOf('deploy-fail') < h.names().indexOf('restore-guard'));
    assert.ok(!h.names().includes('place-item'));
    assert.equal(h.calls.find(call => call.name === 'restore-guard').value.dogId, '90031');
});

test('默认优先任何有效收到邀请，使用 received UUID/行程且不泄漏邀请码', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const trip = { beginTime: now - 600, endTime: now + 1800 };
    const state = baseState({ serverTime: now, dogs: [dog(90003)], foods: [food(5, { owned: 1, travelMinutes: 240 })],
        invites: { receivedAvailable: true, sentAvailable: false,
            received: [receivedInvite('100000002', { nickname: '好友' })],
            sent: [{ uid: '100000002', state: 3, ...trip }], } });
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    const flags = { ...DEFAULT_FLAGS, travel_auto_start_trip: true, travel_auto_claim_letter: false, travel_auto_claim_settle: false,
        travel_auto_claim_pass: false, travel_auto_join_mode: 'off', travel_auto_join_max_minutes: 1,
        travel_auto_invite_friend_uids: [] };
    const result = await runTravelAutomation(flags, h.deps);
    assert.equal(result.trip, 1);
    const place = h.calls.find(call => call.name === 'place-item').value;
    assert.equal(place.companionUid, '100000002');
    assert.equal(place.inviteUuid, 'fixture-invite');
    assert.deepEqual(Object.keys(place).sort(), ['companionUid', 'dogId', 'inviteUuid']);
    assert.ok(!h.logs.some(row => JSON.stringify(row).includes('fixture-invite')));
});

test('接邀时跳过食物采购、库存复查和玩具选择，换岗后也能空手同游', async () => {
    const invites = { receivedAvailable: true, received: [receivedInvite('100000002')] };
    const flags = { ...DEFAULT_FLAGS, travel_auto_claim_pass: false };
    for (const foods of [[], [food(1, { owned: 0 })]]) {
        resetTravelAutomationState();
        const h = harness(baseState({ foods, toys: [], invites, dogs: [dog(90003)] }));
        const result = await runTravelAutomation(flags, h.deps);
        assert.equal(result.joined, true);
        assert.deepEqual(h.names(), ['place-item']);
        assert.deepEqual(h.calls[0].value, { dogId: '90003', companionUid: '100000002', inviteUuid: 'fixture-invite' });
    }
    resetTravelAutomationState();
    const state = baseState({ foods: [], toys: [], invites, guardDogId: '90031',
        dogs: [dog(90003, { speed: 200 }), dog(90031, { speed: 500, guarding: true, speedBonus: 5 })] });
    const swap = {
        'withdraw-guard': cur => ({ ...cur, guardDogId: '', dogs: cur.dogs.map(row => ({ ...row, guarding: false })) }),
        'deploy-guard': (cur, { dogId }) => ({ ...cur, guardDogId: dogId, dogs: cur.dogs.map(row => ({ ...row, guarding: row.id === dogId })) }),
    };
    const h = harness(state, swap);
    await runTravelAutomation(flags, h.deps);
    assert.deepEqual(h.names(), ['withdraw-guard', 'deploy-guard', 'place-item']);
    assert.deepEqual(h.calls.at(-1).value, { dogId: '90031', companionUid: '100000002', inviteUuid: 'fixture-invite' });

    resetTravelAutomationState();
    const late = harness({ ...state, invites: {}, foods: [food(1, { owned: 1 })] }, {
        ...swap,
        'withdraw-guard': cur => ({ ...swap['withdraw-guard'](cur), invites, foods: [] }),
    });
    await runTravelAutomation(flags, late.deps);
    assert.deepEqual(late.names(), h.names());
    assert.deepEqual(late.calls.at(-1).value, h.calls.at(-1).value);

    resetTravelAutomationState();
    const expired = harness({ ...state, foods: [food(1, { owned: 1 })] }, {
        ...swap,
        'withdraw-guard': cur => ({ ...swap['withdraw-guard'](cur), invites: {} }),
    });
    await runTravelAutomation(flags, expired.deps);
    assert.deepEqual(expired.names(), ['withdraw-guard', 'deploy-guard']);
    assert.equal(expired.calls.at(-1).value.dogId, '90031');
});

test('收到邀请读取失败、邀请码/行程序号缺失、UID 非法或行程已结束则回退单游', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const base = baseState({ serverTime: now, dogs: [dog(90003)], foods: [food(5, { owned: 1, travelMinutes: 240 })],
        invites: { receivedAvailable: true, sentAvailable: true,
            received: [receivedInvite('100000002')],
            sent: [{ uid: '100000002', state: 3, beginTime: now - 60, endTime: now + 600 }], } });
    const flags = { ...DEFAULT_FLAGS, travel_auto_start_trip: true, travel_auto_claim_letter: false, travel_auto_claim_settle: false,
        travel_auto_claim_pass: false, travel_auto_join_mode: 'selected', travel_auto_join_max_minutes: 30,
        travel_auto_invite_friend_uids: ['100000002'] };
    for (const state of [
        { ...base, invites: { ...base.invites, receivedAvailable: false } },
        { ...base, invites: { ...base.invites, received: [receivedInvite('100000002', { inviteUuid: '' })] } },
        { ...base, invites: { ...base.invites, received: [receivedInvite('100000002', { tripSeq: '' })] } },
        { ...base, invites: { ...base.invites, received: [receivedInvite('bad-uid')] } },
        { ...base, invites: { ...base.invites, received: [receivedInvite('100000002', { endTime: now - 1 })] } },
        { ...base, invites: { ...base.invites, received: [receivedInvite('100000002', { remainingSec: 0 })] } },
    ]) {
        const h = harness(state, { passState: () => ({ claimable: [] }) });
        await runTravelAutomation(flags, h.deps);
        const place = h.calls.find(call => call.name === 'place-item');
        assert.ok(place, '无有效邀请时按普通出游流程走');
        assert.equal(Object.hasOwn(place.value, 'companionUid'), false);
    }
});

test('指定卡片仅在卡册/背包可用、确切缺卡且碎片足量时尝试一次', async () => {
    resetTravelAutomationState();
    const state = baseState({ serverTime: 1796980000, cardBookAvailable: true, bagAvailable: true,
        cardChip: { count: 5 }, collection: { cards: [{ id: '140101011', owned: false, canExchange: true, cost: 5 }] } });
    const flags = { ...DEFAULT_FLAGS, travel_auto_start_trip: false, travel_auto_claim_letter: false, travel_auto_claim_settle: false,
        travel_auto_claim_pass: false, travel_auto_unlock_card_id: '140101011' };
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation(flags, h.deps);
    await runTravelAutomation(flags, h.deps);
    assert.equal(h.names().filter(name => name === 'unlock-card').length, 1);

    resetTravelAutomationState();
    const unavailable = harness({ ...state, bagAvailable: false }, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation(flags, unavailable.deps);
    assert.ok(!unavailable.names().includes('unlock-card'));
});

test('好友从旅行中恢复后窗口内补邀，已发、超时、未选和窗口截止不重发', async () => {
    const now = 1796980000;
    const flags = { travel_auto_enabled: true, travel_auto_invite: true, travel_auto_invite_friend_uids: ['100000001'] };
    const state = baseState({ trip: { beginTime: now - 200, endTime: now + 5000, remainingSec: 5000 },
        invites: { sentAvailable: true, inviteOpen: true, inviteDeadline: now + 3400,
            sent: [{ uid: '100000001', state: 3 }, { uid: '100000002', state: 1 }] } });
    for (const uncertain of [false, true]) {
        resetTravelAutomationState();
        state.invites.sent[0].state = 3;
        const h = harness(state);
        let attempts = 0;
        h.deps.sendTravelInvite = async (uid) => {
            assert.equal(uid, '100000001');
            attempts++;
            if (uncertain) throw new Error('timeout');
            return { status: 1 };
        };
        await runTravelAutomation(flags, h.deps);
        assert.equal(attempts, 0);
        state.invites.sent[0].state = 1;
        await runTravelAutomation(flags, h.deps);
        await runTravelAutomation(flags, h.deps);
        assert.equal(attempts, 1);
        resetTravelAutomationState();
        h.deps.getServerTimeSec = () => state.invites.inviteDeadline;
        await runTravelAutomation(flags, h.deps);
        assert.equal(attempts, 1);
    }
});

test('接邀不受旧模式/白名单/更快时长限制，按收到顺序优先，关闭出行不接邀', async () => {
    const now = 1796980000;
    const flags = { ...DEFAULT_FLAGS, travel_auto_join_mode: 'faster', travel_auto_join_max_minutes: 30,
        travel_auto_invite_account_uids: ['200000001'], travel_auto_invite_friend_uids: ['200000002'] };
    const ids = ['200000002', '200000001'];
    const state = baseState({ invites: { sentAvailable: true, receivedAvailable: true,
        received: ids.map(uid => receivedInvite(uid)),
        sent: ids.map(uid => ({ uid, state: 3, beginTime: now - 1800, endTime: now + 7200 })) } });
    const candidate = () => auto.findJoinInvite(flags, state, now, { travelMinutes: 180 });
    assert.equal(candidate().uid, '200000002');
    flags.travel_auto_join_mode = 'off';
    flags.travel_auto_invite_account_uids = [];
    flags.travel_auto_invite_friend_uids = [];
    assert.equal(candidate().uid, '200000002');
    const h = harness(state, { passState: () => ({ claimable: [] }) });
    await runTravelAutomation({ ...flags, travel_auto_start_trip: false }, h.deps);
    assert.deepEqual(h.names(), []);
});

test('仅空闲策略不换岗，无出游候选不采购，状态复查或热关闭失败不沿用旧快照', async () => {
    resetTravelAutomationState();
    const state = baseState({ guardDogId: '90031', dogs: [dog(90031, { guarding: true, speedBonus: 5 }), dog(90003)] });
    const flags = { ...DEFAULT_FLAGS, travel_auto_strategy: 'idle', travel_auto_claim_pass: false };
    const idle = harness(state);
    await runTravelAutomation(flags, idle.deps);
    assert.deepEqual(idle.names(), ['place-item']);
    assert.equal(idle.calls[0].value.dogId, '90003');
    const none = harness({ ...state, dogs: [state.dogs[0]], foods: [food(1)] });
    await runTravelAutomation(flags, none.deps);
    assert.deepEqual(none.names(), []);
    for (const reason of ['read', 'disabled', 'expired']) {
        const h = harness(state);
        let reads = 0;
        h.deps.getTravelActivity = async () => {
            reads++;
            if (reads === 2 && reason === 'read') throw new Error('状态不可用');
            return state;
        };
        h.deps.isCurrent = () => reason !== 'disabled' || reads < 2;
        h.deps.getServerTimeSec = () => reason === 'expired' && reads >= 2 ? auto.TRAVEL_ACTIVITY_END_SEC + 1 : 1796980000;
        await runTravelAutomation(flags, h.deps);
        assert.deepEqual(h.names(), []);
    }
});

test('同游失败不再次单游出发，出发回读失败不补邀', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const flags = { ...DEFAULT_FLAGS, travel_auto_invite: true, travel_auto_join_mode: 'selected',
        travel_auto_invite_account_uids: ['100000001'], travel_auto_claim_pass: false };
    const state = baseState({ invites: { sentAvailable: true, receivedAvailable: true,
        received: [receivedInvite('100000001')],
        sent: [{ uid: '100000001', state: 3, beginTime: now - 60, endTime: now + 600 }] } });
    const bad = harness(state, { fail: ['place-item'] });
    await runTravelAutomation(flags, bad.deps);
    assert.deepEqual(bad.names(), ['place-item']);
    const fresh = harness(baseState());
    fresh.deps.getTravelActivity = async () => {
        if (fresh.names().includes('place-item')) throw new Error('读取失败');
        return baseState();
    };
    const result = await runTravelAutomation(flags, fresh.deps);
    assert.equal(result.errors, 1);
    assert.deepEqual(fresh.names(), ['place-item']);
});

test('品质压过加点/速度/轮换和同游技能，只有高品质全部不可用才降级', () => {
    const high = dog(1, { rarity: 5, speedBonus: 1, speed: 10 });
    const low = dog(9, { rarity: 4, speedBonus: 99, speed: 999, skillList: [{ name: '同游奖励' }] });
    assert.deepEqual(rankTravelDogs([low, high]).map(row => row.id), ['1', '9']);
    for (const strategy of ['smart', 'speed', 'idle']) {
        assert.equal(selectTravelDog([low, high], strategy, high.id, true).id, high.id);
        assert.equal(selectTravelDog([low, { ...high, restRemainingSec: 1 }], strategy).id, low.id);
    }
    assert.equal(selectTravelDog([low, { ...high, guarding: true }], 'smart', '', false, true).id, high.id);
});

test('食物和玩具以犬品质为上限，库存优先，库存内最高品质优先而非食物等级或钻石偏好', () => {
    const state = { foods: [
        food(1, { rarity: 1, level: 99, owned: 2 }),
        food(2, { rarity: 2, level: 1, owned: 1 }),
        food(3, { rarity: 3, level: 2, owned: 1 }),
        food(4, { rarity: 4, owned: 3, shop: { goodsId: '4', currencyId: '1004' } }),
        food(5, { rarity: 3, level: 5, owned: 0 }),
    ], toys: [toy(1, 3, 1), toy(2, 1, 2), toy(4, 1, 4)] };
    assert.equal(pickTravelFood(state, DEFAULT_FLAGS, dog(1, { rarity: 3 })).id, '3');
    assert.equal(pickTravelFood(state, DEFAULT_FLAGS, dog(1, { rarity: 2 })).id, '2');
    assert.equal(pickTravelFood(state, DEFAULT_FLAGS, dog(1, { rarity: 1 })).id, '1');
    assert.equal(pickTravelToy(state, dog(1, { rarity: 3 })).id, '2');
    assert.equal(pickTravelToy({ toys: [toy(4, 1, 4)] }, dog(1, { rarity: 3 })), null);
    assert.equal(pickTravelFood({ foods: [food(4, { rarity: 4, owned: 1 })] }, DEFAULT_FLAGS, dog(1, { rarity: 3 })), null);
    assert.equal(pickTravelFood({ foods: [food(1, { rarity: 1, owned: 1 }), food(3, { rarity: 3 })] }, DEFAULT_FLAGS, dog(1, { rarity: 3 })).id, '1');
    assert.equal(pickTravelFood({ foods: [food(1, { rarity: 1 }), food(3, { rarity: 3 })] }, DEFAULT_FLAGS, dog(1, { rarity: 3 })).id, '3');
});

test('指定好友旅行剩余严格小于3600秒才等待，未知/疲劳/不可邀回退；任何有效收到邀请优先', async () => {
    const now = 1796980000;
    const flags = { ...DEFAULT_FLAGS, travel_auto_wait_friend: true, travel_auto_claim_pass: false,
        travel_auto_invite_friend_uids: ['100000001'] };
    for (const sample of [
        { state: 3, beginTime: now - 60, endTime: now + 3599, wait: true },
        { state: 3, beginTime: now - 60, endTime: now + 3600, wait: false },
        { state: 3, beginTime: now - 60, endTime: now + 3601, wait: false },
        { state: 3, beginTime: 0, endTime: 0, wait: false },
        { state: 4, wait: false }, { state: 0, wait: false },
    ]) {
        resetTravelAutomationState();
        const h = harness(baseState({ invites: { sentAvailable: true, sent: [{ uid: '100000001', ...sample }] } }));
        const result = await runTravelAutomation(flags, h.deps);
        assert.equal(result.trip, sample.wait ? 0 : 1, JSON.stringify(sample));
        assert.equal(!!result.waitingFriend, sample.wait);
        assert.ok(!h.names().includes('buy-food'), '等待判定前不采购');
    }
    const h = harness(baseState({ invites: { sentAvailable: true, receivedAvailable: true,
        sent: [{ uid: '100000001', state: 3, beginTime: now - 60, endTime: now + 100 }],
        received: [receivedInvite('200000001')] } }));
    await runTravelAutomation(flags, h.deps);
    assert.equal(h.calls.find(row => row.name === 'place-item').value.companionUid, '200000001');
});

test('指定空闲好友先单游再立即批量邀请，刷新排除已发/同行/非空闲；接邀后不再发邀', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const targets = ['100000001', '100000002', '100000003', '100000004', '100000005'];
    const flags = { ...DEFAULT_FLAGS, travel_auto_wait_friend: true, travel_auto_invite: false,
        travel_auto_claim_pass: false, travel_auto_invite_friend_uids: targets };
    const initial = baseState({ invites: { sentAvailable: true, sent: targets.map(uid => ({ uid, state: 1 })) } });
    const h = harness(initial, { 'place-item': cur => ({ ...cur,
        trip: { beginTime: now, endTime: now + 7200, remainingSec: 7200 },
        dogs: cur.dogs.map(row => ({ ...row, state: 2, busy: true })),
        invites: { sentAvailable: true, inviteOpen: true, inviteDeadline: now + 3600,
            companions: [{ uid: targets[3] }], sent: [
                { uid: targets[0], state: 1 }, { uid: targets[1], state: 1 },
                { uid: targets[2], state: 1, sent: true }, { uid: targets[3], state: 1 }, { uid: targets[4], state: 3 },
            ] },
    }) });
    const result = await runTravelAutomation(flags, h.deps);
    assert.equal(result.invites, 2);
    assert.deepEqual(h.names(), ['place-item', 'send-invite', 'send-invite']);
    assert.deepEqual(h.calls.filter(row => row.name === 'send-invite').map(row => row.value.uid), targets.slice(0, 2));
    const joined = harness({ ...initial, invites: { ...initial.invites, receivedAvailable: true,
        received: [receivedInvite('200000001')] } });
    const joinedResult = await runTravelAutomation({ ...flags, travel_auto_invite: true }, joined.deps);
    assert.equal(joinedResult.joined, true);
    assert.deepEqual(joined.names(), ['place-item']);
});

test('批量邀请逐个读取最新状态，读取失败时停止后续候选', async () => {
    resetTravelAutomationState();
    const now = 1796980000;
    const state = baseState({ trip: { beginTime: now - 60, endTime: now + 7200, remainingSec: 7200 },
        invites: { sentAvailable: true, inviteOpen: true, inviteDeadline: now + 3540,
            sent: [{ uid: '100000001', state: 1 }, { uid: '100000002', state: 1 }] } });
    const flags = { travel_auto_enabled: true, travel_auto_invite: true, travel_auto_invite_friend_uids: ['100000001', '100000002'] };
    const h = harness(state, { 'send-invite': cur => ({ ...cur, invites: { ...cur.invites,
        sent: cur.invites.sent.map(row => ({ ...row, state: 3 })) } }) });
    await runTravelAutomation(flags, h.deps);
    assert.equal(h.calls.length, 1);
    resetTravelAutomationState();
    const failed = harness(state);
    failed.deps.getTravelActivity = async () => {
        if (failed.calls.length) throw new Error('fixture refresh failed');
        return state;
    };
    const result = await runTravelAutomation(flags, failed.deps);
    assert.equal(result.errors, 1);
    assert.equal(failed.calls.length, 1);
});
