const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const root = new protobuf.Root().loadSync(path.resolve(__dirname, '../src/proto/shoppb.proto'), { keepCase: true });
const replyType = root.lookupType('gamepb.shoppb.RefreshShopInfoReply');
const buyType = root.lookupType('gamepb.shoppb.RefreshShopBuyReply');
const baseCards = () => [
    { slot: 1, item_id: 21404, item_count: 3, cost_item_id: 1001, unit_price: 40000, max_item_count: 3 },
    { slot: 2, item_id: 20528, item_count: 7, cost_item_id: 1001, unit_price: 10000, max_item_count: 7, discount: '5', need: true },
    { slot: 3, item_id: 20021, item_count: 7, cost_item_id: 1001, unit_price: 10000, max_item_count: 7, discount: '5' },
    { slot: 4, item_id: 20184, item_count: 7, cost_item_id: 1001, unit_price: 20000, max_item_count: 7 },
];
const names = { 21404: '月光花种子', 20528: '森野红柚种子', 20021: '森野可可豆种子', 20184: '卡特兰种子', 1001: '金币' };
function harness(options = {}) {
    const state = {
        version: 37, cards: baseCards(), bag: [{ id: 1001, count: 1000000 }], infoCalls: 0,
        bagFailure: false, refreshFailure: false, ...options,
    };
    const bought = [];
    const mock = (name, exports) => {
        const id = require.resolve(name);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('../dist/config/gameConfig', {
        getItemById: id => names[id] ? { name: names[id] } : null,
        getItemImageById: id => `/game-config/seed_images/${id}.png`,
    });
    mock('../dist/utils/utils', { toNum: value => Number(value) || 0, getServerTimeSec: () => 1796572800 });
    mock('../dist/services/mall', {});
    mock('../dist/services/mystery-shop', {});
    mock('../dist/services/pay', { getDiamondBalance: async () => 1000000 });
    mock('../dist/services/warehouse', {
        getBag: async () => { if (state.bagFailure) throw new Error('fixture bag unavailable'); return state.bag; },
        getBagItems: value => value,
        isItemLocked: item => item.locked === true,
    });
    mock('../dist/services/rare-shop', {
        getInfo: async () => {
            state.infoCalls++;
            if (state.refreshFailure && bought.length) throw new Error('fixture refresh unavailable');
            return replyType.decode(replyType.encode(replyType.create({ version: state.version, slots: state.cards })).finish());
        },
        buy: async (version, slot, count) => {
            bought.push({ version, slot, count });
            if (state.buyError) throw Object.assign(new Error('fixture gateway error'), { code: 1000032 });
            const card = state.cards.find(card => card.slot === slot);
            card.item_count -= count;
            const response = state.purchaseReply || {
                card,
                get_items: [{ id: card.item_id, count }],
                cost_items: [{ id: card.cost_item_id, count: card.unit_price * count }],
            };
            return buyType.decode(buyType.encode(buyType.create(response)).finish());
        },
    });
    const id = require.resolve('../dist/services/commerce');
    delete require.cache[id];
    return { service: require(id), state, bought };
}
const offer = (catalog, index = 0) => ({
    version: catalog.version,
    price: { id: catalog.goods[index].price.id, count: catalog.goods[index].price.count },
    rewards: catalog.goods[index].rewards.map(({ id, count }) => ({ id, count })),
});

test('rare catalog normalizes slot IDs, unit prices, seed names and remaining stock', async () => {
    const h = harness();
    const catalog = await h.service.getRareShop();
    assert.equal(catalog.shopId, 8);
    assert.equal(catalog.slotType, 0);
    assert.equal(catalog.version, 37);
    assert.deepEqual(catalog.goods.map(g => [g.id, g.name, g.rewards[0].id, g.rewards[0].count, g.price.count, g.limit.remaining]), [
        [1, '月光花种子', 21404, 1, 40000, 3],
        [2, '森野红柚种子', 20528, 1, 10000, 7],
        [3, '森野可可豆种子', 20021, 1, 10000, 7],
        [4, '卡特兰种子', 20184, 1, 20000, 7],
    ]);
    assert.equal(catalog.goods[1].discountText, '5');
    assert.equal(catalog.goods[1].purchasable, true, 'need is a red dot, not an availability restriction');
    assert.equal(catalog.currencies[0].count, 1000000);
    assert.equal(catalog.currencies[0].balanceKnown, true);
    assert.equal(catalog.refreshCountdown, 0);
});

test('rare purchase transmits current version and quantity, confirms rewards and reloads sold-out stock', async () => {
    const h = harness();
    const before = await h.service.getRareShop();
    const result = await h.service.purchaseRareShop(1, 3, offer(before));
    assert.deepEqual(h.bought, [{ version: 37, slot: 1, count: 3 }]);
    assert.equal(result.purchase.rewards[0].count, 3);
    assert.equal(result.purchase.rewards[0].id, 21404);
    assert.equal(result.catalog.goods[0].purchaseStatus, 'sold_out');
    assert.deepEqual(result.catalog.goods[0].limit, { type: 0, bought: 3, max: 3, remaining: 0 });
    assert.equal(result.refreshRequired, false);
});

test('rare shop rejects stale versions, changed prices and changed contents before sending a purchase', async () => {
    for (const change of [
        value => value.version++, value => value.price.count++, value => value.price.id = 1004,
        value => value.rewards[0].id++, value => value.rewards[0].count++,
        value => delete value.version, value => value.rewards = [],
    ]) {
        const h = harness();
        const expected = offer(await h.service.getRareShop());
        change(expected);
        await assert.rejects(h.service.purchaseRareShop(1, 1, expected), error => error.code === 'RARE_SHOP_OFFER_CHANGED');
        assert.equal(h.bought.length, 0);
    }
});

test('rare shop checks integer count and available stock, and the queue survives a rejected request', async () => {
    const h = harness();
    const expected = offer(await h.service.getRareShop());
    for (const count of [0, -1, 1.2, '1e2', '01', 10000, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(h.service.purchaseRareShop(1, count, expected), error => error.code === 'INVALID_PURCHASE_COUNT');
    }
    await assert.rejects(h.service.purchaseRareShop(1, 4, expected), error => error.code === 'PURCHASE_LIMIT_EXCEEDED');
    assert.equal(h.bought.length, 0);
    await h.service.purchaseRareShop(1, 1, expected);
    assert.equal(h.bought.length, 1);
});

test('invalid catalog values, missing versions, duplicate slots and non-gold offers stay read-only', async () => {
    const cases = [
        h => h.state.cards[0].item_count = 0,
        h => h.state.cards[0].item_count = 4,
        h => h.state.cards[0].max_item_count = 0,
        h => h.state.cards[0].unit_price = 0,
        h => h.state.cards[0].unit_price = -1,
        h => h.state.cards[0].cost_item_id = 1004,
        h => h.state.cards[0].item_id = 0,
        h => h.state.cards.push({ ...h.state.cards[0] }),
        h => h.state.version = undefined,
    ];
    for (const change of cases) {
        const h = harness(); change(h);
        const catalog = await h.service.getRareShop();
        assert.equal(catalog.goods[0].purchasable, false);
        await assert.rejects(h.service.purchaseRareShop(1, 1, offer(catalog)), error => error.code === 'GOODS_UNAVAILABLE');
        assert.equal(h.bought.length, 0);
    }
});

test('unknown balances, insufficient gold and locked currency never send a purchase', async () => {
    for (const options of [
        { bagFailure: true }, { bag: [{ id: 1001, count: 39999 }] },
        { bag: [{ id: 1001, count: 40000, locked: true }] },
    ]) {
        const h = harness(options);
        const catalog = await h.service.getRareShop();
        await assert.rejects(h.service.purchaseRareShop(1, 1, offer(catalog)), error => ['MALL_BALANCE_UNAVAILABLE', 'INSUFFICIENT_BALANCE'].includes(error.code));
        assert.equal(h.bought.length, 0);
    }
    const h = harness({ bag: [{ id: 1001, count: 20000 }, { id: 1001, count: 20000 }] });
    await h.service.purchaseRareShop(1, 1, offer(await h.service.getRareShop()));
    assert.equal(h.bought.length, 1);
});

test('receipt mismatches are not reported as success, and gateway failures are never retried', async () => {
    for (const purchaseReply of [
        {}, { get_items: [{ id: 21404, count: 2 }], cost_items: [{ id: 1001, count: 40000 }] },
        { get_items: [{ id: 20528, count: 1 }], cost_items: [{ id: 1001, count: 40000 }] },
        { get_items: [{ id: 21404, count: 1 }], cost_items: [{ id: 1004, count: 40000 }] },
        { get_items: [{ id: 21404, count: 1 }], cost_items: [{ id: 1001, count: 1 }] },
    ]) {
        const h = harness({ purchaseReply });
        await assert.rejects(h.service.purchaseRareShop(1, 1, offer(await h.service.getRareShop())), error => error.code === 'RARE_SHOP_RESULT_UNCONFIRMED');
        assert.equal(h.bought.length, 1);
    }
    const h = harness({ buyError: true });
    await assert.rejects(h.service.purchaseRareShop(1, 1, offer(await h.service.getRareShop())), error => error.code === 1000032);
    assert.equal(h.bought.length, 1);
});

test('confirmed purchase remains successful when the follow-up catalog query fails', async () => {
    const h = harness({ refreshFailure: true });
    const result = await h.service.purchaseRareShop(1, 1, offer(await h.service.getRareShop()));
    assert.equal(result.purchase.rewards[0].count, 1);
    assert.equal(result.catalog, null);
    assert.equal(result.refreshRequired, true);
    assert.equal(h.bought.length, 1);
});

test('concurrent rare purchases serialize stock validation and stop the second sold-out request', async () => {
    const h = harness({ cards: [{ ...baseCards()[0], item_count: 1, max_item_count: 1 }] });
    const expected = offer(await h.service.getRareShop());
    const results = await Promise.allSettled([h.service.purchaseRareShop(1, 1, expected), h.service.purchaseRareShop(1, 1, expected)]);
    assert.equal(results[0].status, 'fulfilled');
    assert.equal(results[1].status, 'rejected');
    assert.equal(results[1].reason.code, 'GOODS_UNAVAILABLE');
    assert.equal(h.bought.length, 1);
});
