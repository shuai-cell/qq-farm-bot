const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const test = require('node:test');

const sourcePath = path.resolve(__dirname, '../src/services/ranch');
const plain = value => JSON.parse(JSON.stringify(value));

function loadSource(name, imports, extra = {}) {
    const filename = path.join(sourcePath, `${name}.ts`);
    const source = fs.readFileSync(filename, 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const module = { exports: {} };
    vm.runInNewContext(compiled, {
        ...extra,
        module,
        exports: module.exports,
        require(id) {
            assert.ok(id in imports, `unexpected dependency ${id} in ${name}`);
            return imports[id];
        },
    }, { filename });
    return module.exports;
}

function makeGoods(overrides = {}) {
    return {
        goods_id: '2013',
        is_free: true,
        price: {},
        purchase_limit: { limit_type: 1, limit_count: '1', bought_count: '0' },
        is_available: true,
        is_owned: false,
        ad_only: false,
        reward_items: [{ id: 80021, count: '5' }],
        ...overrides,
    };
}

function benefitHarness(goods) {
    const calls = [];
    const spendCalls = [];
    const lockCalls = [];
    let purchaseResponse = {
        success: true,
        goods_id: '2013',
        reward_items: [{ id: 80021, count: '5' }],
        purchase_limit: { limit_type: 1, limit_count: '1', bought_count: '1' },
    };
    const imports = {
        './transport': {
            rpc: async (...args) => {
                calls.push(args);
                return args[0] === 'canShop' ? { goods_list: goods } : purchaseResponse;
            },
            inScene: async run => run(),
        },
        './model': {
            quantity: value => value == null ? '0' : String(value),
            itemDto: item => ({ id: Number(item.id), count: String(item.count) }),
            signature: items => items.map(item => `${item.id}:${item.count}`).sort().join('|'),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        './operation-state': {
            forCurrentAccount: () => ({
                withLock: async run => { lockCalls.push('withLock'); return run(); },
                spend: async (plan, run) => { spendCalls.push(plan); return run(); },
            }),
        },
        '../../utils/utils': { getSystemDateKey: () => '2026-12-09' },
    };
    const service = loadSource('daily-benefit', imports);
    return { service, calls, spendCalls, lockCalls, setPurchaseResponse: value => { purchaseResponse = value; } };
}

test('每日福利目录请求使用 2013 与 is_manual_open=false，空价格免费商品可领取', async () => {
    const h = benefitHarness([makeGoods()]);
    const state = await h.service.read();

    assert.deepEqual(plain(h.calls[0]), ['canShop', { slot_type: 6, is_manual_open: false, global_scene_id: 2 }]);
    assert.equal(state.available, true);
    assert.equal(state.claimed, false);
    assert.equal(state.hasGift, true);
    assert.deepEqual(plain(state.rewards), [{ id: 80021, count: '5' }]);
});

test('领取沿用锁与 spend 保护，并用成功回包和奖励核对确认结果', async () => {
    const h = benefitHarness([makeGoods()]);
    const result = await h.service.claim();

    assert.deepEqual(h.lockCalls, ['withLock']);
    assert.equal(h.spendCalls.length, 1);
    assert.deepEqual(plain(h.spendCalls[0]), {
        target: 'ranch:dailyBenefit:2026-12-09', label: '领取牧场每日福利', costs: [], balances: [],
    });
    assert.deepEqual(plain(h.calls[1]), ['buyCan', { goods_id: '2013', count: 1 }, true]);
    assert.equal(result.claimed, true);
    assert.deepEqual(plain(result.rewards), [{ id: 80021, count: '5' }]);
    assert.equal(h.service.getCachedState().claimed, true);
});

test('商品暂时缺失或价格非零时跳过，随后出现时仍可领取', async () => {
    const goods = [];
    const h = benefitHarness(goods);
    const missing = await h.service.claim();
    assert.equal(missing.skipped, true);
    assert.equal(missing.claimed, false);
    assert.equal(h.calls.length, 1);
    goods.push(makeGoods({ price: null }));
    const later = await h.service.claim();
    assert.equal(later.claimed, true);
    assert.equal(later.skipped, false);

    const hWithPaidPrice = benefitHarness([makeGoods({ price: { count: '1' } })]);
    const paid = await hWithPaidPrice.service.claim();
    assert.equal(paid.skipped, true);
    assert.equal(paid.claimed, false);
    assert.equal(hWithPaidPrice.calls.length, 1);
});

test('缺商品的自动例程不标记整天完成，并安排稍后重查', async () => {
    const logEntries = [];
    const imports = {
        './transport': { isUnlocked: () => true },
        './actions': { prepareAction: async () => ({ skipped: true }), operate: async () => ({}) },
        './daily-benefit': {
            claim: async () => ({ skipped: true, claimed: false, rewards: [] }),
            getCachedState: () => null,
        },
        '../../utils/utils': { getSystemDateKey: () => '2026-12-09', log: (...args) => logEntries.push(args) },
        '../../models/store': { getAutomation: () => ({ ranch_check_minutes: 10 }) },
    };
    const daily = loadSource('daily', imports);
    const before = Date.now();

    await daily.claimBenefit();

    const routine = daily.getBenefitRoutineState();
    assert.equal(routine.doneToday, false);
    assert.ok(routine.nextCheckAt >= before + 10 * 60 * 1000 - 1000);
    const gift = daily.getOverview(true).gifts.find(row => row.key === 'mall_free_gifts');
    assert.equal(gift.doneToday, false);
    assert.equal(gift.result, 'none');
    assert.ok(logEntries.length === 0);
});

test('限购 bought_count 达到 1 后按已领处理，不再下单', async () => {
    const h = benefitHarness([makeGoods({
        purchase_limit: { limit_type: 1, limit_count: '1', bought_count: '2' },
    })]);

    const result = await h.service.claim();

    assert.equal(result.skipped, true);
    assert.equal(result.claimed, true);
    assert.equal(h.calls.length, 1);
    assert.equal(h.service.getCachedState().claimed, true);
});

test('领取回包不匹配时保留未知结果确认错误', async () => {
    const h = benefitHarness([makeGoods()]);
    h.setPurchaseResponse({
        success: true,
        goods_id: '2013',
        reward_items: [{ id: 80021, count: '4' }],
        purchase_limit: { limit_type: 1, limit_count: '1', bought_count: '1' },
    });

    await assert.rejects(h.service.claim(), error => error.code === 'RANCH_RESULT_UNKNOWN');
});
