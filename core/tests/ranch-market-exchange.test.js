const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const protobuf = require('protobufjs');
const test = require('node:test');

const ranchProto = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/ranchpb.proto'), { keepCase: true });
const RotationBuyGoodsRequest = ranchProto.lookupType('gamepb.ranchpb.RotationBuyGoodsRequest');

const config = require('../dist/config/ranch-automation');

const ROTATION = { period_day: '20261209', round_index: 2, shop_start_time: 1_000, shop_end_time: 2_000, present: true };

function fixture(options = {}) {
    let automation = {
        ranch_check_minutes: 1,
        ranch_market_organic: false,
        ranch_market_organic_poop: false,
        ranch_market_organic_pinecone: false,
        ranch_market_coupon_pinecone: false,
        ...options.automation,
    };
    const raw = { cells: { facilities: [] }, bag: { balances: { 7002: 0, 1008: 0 }, inventory: [] } };
    const offers = (options.offers || []).map(good => ({ available: true, remaining: null, ...good,
        price: { id: good.currencyId, count: String(good.priceCount ?? 1) },
        reward: { id: good.rewardId, count: '1' },
    }));
    const rotation = options.rotation === undefined ? ROTATION : options.rotation;
    const exchangeCalls = [];
    const reserved = options.reserved || {};
    let rotationReads = 0;
    let marketReads = 0;
    const imports = {
        './friend-roster': { getRanchFriendList: async () => [], refreshRanchFriendStatus: async () => [] },
        '../friend/gid-manager': { postToMaster: () => true },
        '../../config/ranch-automation': config,
        '../../models/store': { getAutomation: () => automation, getRanchFriendBlacklist: () => [] },
        './transport': { inScene: async run => run({}), isUnlocked: () => true },
        './state': {
            loadRaw: async () => raw,
            isPendingShed: () => false,
            shedAwaitingActivation: () => null,
            snapshot: () => ({ facilities: [], serverTime: Date.now() }),
            inventory: () => [],
            catalog: async () => ({ goods: [] }),
            market: async () => { marketReads++; return { opened: true, present: true, periodDay: String(rotation.period_day), roundIndex: rotation.round_index, goods: offers }; },
            readMarketRotation: async () => { rotationReads++; return rotation; },
            balance: (bag, id) => ({ total: bag.balances[id] ?? 0, locked: bag.locked?.[id] ?? 0 }),
        },
        './model': { cubMap: new Map(), quantity: value => String(value ?? 0) },
        './actions': {
            prepareAction: async (action, input) => {
                const offer = offers.find(item => item.id === input.goodsId);
                return {
                    label: `exchange-${offer.reward.id}`,
                    expected: {},
                    skipped: false,
                    costItems: [{ id: offer.price.id, count: String(Number(offer.price.count) * input.count) }],
                    rewards: [{ id: offer.reward.id, count: String(input.count) }],
                };
            },
            operate: async (action, input) => {
                const offer = offers.find(item => item.id === input.goodsId);
                exchangeCalls.push({ id: offer.id, rewardId: offer.reward.id, currencyId: offer.price.id, count: input.count });
                raw.bag.balances[offer.price.id] -= Number(offer.price.count) * input.count;
                return { status: 'ok' };
            },
        },
        '../../utils/utils': { getServerTimeSec: () => options.nowSec ?? 1_500, log() {}, randomDelay: async () => {} },
        '../../config/gameConfig': { getShopGoodsById: () => null },
        './operation-state': { forCurrentAccount: () => ({ reserved: key => reserved[key.slice('item:'.length)] ?? 0 }) },
        './context': { getAmbientSendContext: () => null, runWithSendContext: async (_context, run) => run() },
        './daily': {
            getTaskRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }),
            getBenefitRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }),
            markTasksChanged() {}, claimTasks: async () => {}, claimBenefit: async () => {},
        },
        './friends': { getInteractionQuotaResetAt: () => 0, getInteractionTimes: async () => ({}), automateFriend: async () => ({}) },
    };
    const source = fs.readFileSync(path.join(__dirname, '../dist/services/ranch/automation.js'), 'utf8');
    const module = { exports: {} };
    vm.runInNewContext(source, {
        exports: module.exports,
        module,
        process: { env: {} },
        Date,
        BigInt,
        Map,
        Set,
        Math,
        Number,
        String,
        Object,
        Array,
        Error,
        JSON,
        Infinity,
        require: name => {
            assert.ok(name in imports, `unexpected dependency: ${name}`);
            return imports[name];
        },
    });
    return {
        api: module.exports,
        raw,
        exchangeCalls,
        counts: () => ({ rotationReads, marketReads }),
        setAutomation: value => { automation = value; },
    };
}

function offer(id, currencyId, rewardId, priceCount = 1, remaining = null) {
    return { id, currencyId, rewardId, priceCount, remaining };
}

function setBalance(f, currencyId, amount) { f.raw.bag.balances[currencyId] = amount; }

test('market defaults, legacy migration, and currency helper keep coupon independent', () => {
    assert.equal(config.RANCH_AUTOMATION_DEFAULTS.ranch_market_coupon_pinecone, false);
    assert.deepEqual(config.migrateRanchMarketAutomation({ ranch_market_organic: true }), {
        ranch_market_organic: true,
        ranch_market_organic_poop: true,
        ranch_market_organic_pinecone: true,
    });
    assert.deepEqual(config.migrateRanchMarketAutomation({ ranch_market_organic: true, ranch_market_organic_poop: false }), {
        ranch_market_organic: true,
        ranch_market_organic_poop: false,
        ranch_market_organic_pinecone: true,
    });
    assert.equal(config.isRanchMarketCurrencyEnabled({ ranch_market_organic: true, ranch_market_organic_poop: false }, 7002), false);
    assert.equal(config.isRanchMarketCurrencyEnabled({ ranch_market_coupon_pinecone: true }, 1008), true);
    assert.equal(config.isRanchMarketCurrencyEnabled({ ranch_market_coupon_pinecone: false }, 1008), false);
});

test('exchanges poop and organic pinecone priorities before coupon pinecone', async () => {
    const f = fixture({
        automation: { ranch_market_organic_poop: true, ranch_market_organic_pinecone: true, ranch_market_coupon_pinecone: true },
        offers: [
            offer(11, 1008, 80011, 1, 1), offer(12, 1008, 80012, 1, 1), offer(13, 1008, 80013, 1, 1), offer(14, 1008, 1007, 1, 1),
            offer(21, 7002, 80011, 1, 1), offer(22, 7002, 80012, 1, 1),
        ],
    });
    setBalance(f, 7002, 5);
    setBalance(f, 1008, 6);

    await f.api.run();

    assert.deepEqual(f.exchangeCalls.map(call => call.id), [22, 21, 13, 12, 11, 14]);
    assert.deepEqual(f.exchangeCalls.map(call => call.rewardId), [80012, 80011, 80013, 80012, 80011, 1007]);
});

test('coupon-only setting runs market checks and never enables organic exchanges', async () => {
    const f = fixture({ automation: { ranch_market_coupon_pinecone: true }, offers: [
        offer(1, 1008, 80013), offer(2, 1008, 80012), offer(3, 1008, 80011), offer(4, 1008, 1007),
    ] });
    setBalance(f, 1008, 4);

    assert.equal(f.api.getRoutineState().doneToday, false);
    await f.api.run();

    assert.deepEqual(f.exchangeCalls.map(call => call.id), [4]);
    assert.equal(f.counts().marketReads, 1);
});

test('balance and purchase limit cap coupon exchange count, including already-used limit', async () => {
    const f = fixture({ automation: { ranch_market_coupon_pinecone: true }, offers: [offer(401, 1008, 1007, 80, 5)] });
    setBalance(f, 1008, 212);

    await f.api.run();

    assert.deepEqual(f.exchangeCalls, [{ id: 401, rewardId: 1007, currencyId: 1008, count: 2 }]);
    assert.equal(f.raw.bag.balances[1008], 52);

    // used=2 / limit=5 体现为当前剩余购买次数 3。
    const limited = fixture({ automation: { ranch_market_coupon_pinecone: true }, offers: [offer(401, 1008, 1007, 80, 3)] });
    setBalance(limited, 1008, 1_000);
    await limited.api.run();
    assert.deepEqual(limited.exchangeCalls, [{ id: 401, rewardId: 1007, currencyId: 1008, count: 3 }]);

    const protectedFunds = fixture({ automation: { ranch_market_coupon_pinecone: true }, reserved: { 1008: 1 }, offers: [offer(402, 1008, 1007)] });
    setBalance(protectedFunds, 1008, 2);
    protectedFunds.raw.bag.locked = { 1008: 1 };
    await protectedFunds.api.run();
    assert.deepEqual(protectedFunds.exchangeCalls, []);
});

test('closed, absent, and expired rotations do not query or exchange market goods', async t => {
    for (const [name, rotation, nowSec] of [
        ['closed', { ...ROTATION, present: false }, 1_500],
        ['not arrived', { ...ROTATION, shop_start_time: 1_600 }, 1_500],
        ['expired', { ...ROTATION, shop_end_time: 1_500 }, 1_500],
    ]) {
        await t.test(name, async () => {
            const f = fixture({ automation: { ranch_market_coupon_pinecone: true }, rotation, nowSec,
                offers: [offer(1, 1008, 1007)] });
            setBalance(f, 1008, 3);
            await f.api.run();
            assert.equal(f.counts().marketReads, 0);
            assert.deepEqual(f.exchangeCalls, []);
        });
    }
});

test('disabled switches and changed switches are respected at each visit', async () => {
    const f = fixture({ automation: { ranch_market_coupon_pinecone: true }, offers: [offer(1, 1008, 1007)] });
    setBalance(f, 1008, 2);
    await f.api.run();
    f.setAutomation({ ranch_check_minutes: 1, ranch_market_coupon_pinecone: false });
    f.api.requestMarketCheck();
    await f.api.run();
    assert.equal(f.exchangeCalls.length, 1);
});

test('RotationBuyGoodsRequest encodes and decodes the four market fields', () => {
    const value = { goods_id: '401', count: 2, period_day: '1796659200', round_index: 1 };
    const bytes = RotationBuyGoodsRequest.encode(RotationBuyGoodsRequest.create(value)).finish();
    const decoded = RotationBuyGoodsRequest.toObject(RotationBuyGoodsRequest.decode(bytes), { longs: String });
    assert.deepEqual(decoded, value);
});

test('each cycle rechecks market and resetSchedule resets cached rotation/balances', async () => {
    const f = fixture({ automation: { ranch_market_coupon_pinecone: true }, offers: [offer(1, 1008, 1007)] });
    setBalance(f, 1008, 4);
    await f.api.run();
    assert.equal(f.api.getRoutineState().doneToday, false);
    assert.ok(Number.isFinite(f.api.getRoutineState().nextCheckAt));
    await f.api.run();
    assert.equal(f.counts().rotationReads, 2);
    assert.equal(f.counts().marketReads, 2);

    f.api.resetSchedule();
    await f.api.run();
    assert.equal(f.counts().rotationReads, 3);
    assert.equal(f.counts().marketReads, 3);
});
