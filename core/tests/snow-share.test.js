const assert = require('node:assert/strict');
const test = require('node:test');

function mock(name, exports) {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports };
}

function goods({
    id = 1065,
    shareId = 31,
    shareStatus = 1,
    shareOnly = true,
    isFree = true,
    priceId = 0,
    priceCount = 0,
    limitRemaining = 1,
    limitBought = 0,
    limit = 'default',
    purchaseStatus = shareStatus === 1 ? 'share_required' : 'available',
    purchasable = shareStatus !== 1,
    rewards = [{ id: 9001, count: 1 }],
    withShare = true,
} = {}) {
    const limitSnapshot = limit === 'default'
        ? { type: 1, bought: limitBought, max: limitBought + limitRemaining, remaining: limitRemaining }
        : limit;
    return {
        id,
        share: withShare ? {
            shareId,
            shareStatus,
            shareFreeCount: shareStatus === 2 ? 1 : 0,
            shareOnly,
        } : null,
        price: { id: priceId, count: priceCount },
        isFree,
        limit: limitSnapshot,
        rewards,
        purchaseStatus,
        purchasable,
    };
}

function harness({ catalogs, purchaseError = null, accountId = 'snow-share-test' }) {
    process.env.FARM_ACCOUNT_ID = accountId;
    let catalogCalls = 0;
    const purchaseCalls = [];
    const list = Array.isArray(catalogs) ? catalogs : [];
    mock('../dist/services/commerce', {
        getMallCatalog: async () => {
            const entry = list[Math.min(catalogCalls, Math.max(0, list.length - 1))];
            catalogCalls += 1;
            return { goods: entry ? [entry] : [] };
        },
        purchaseMallProduct: async (...args) => {
            purchaseCalls.push(args);
            if (purchaseError) throw purchaseError;
            return { purchase: { goodsId: 1065, count: 1, rewards: [] } };
        },
    });
    mock('../dist/utils/utils', { log: () => {} });
    const id = require.resolve('../dist/services/snow-share');
    delete require.cache[id];
    return {
        api: require(id),
        purchaseCalls,
        get catalogCalls() { return catalogCalls; },
    };
}

function commerceHarness() {
    mock('../dist/config/gameConfig', {
        getItemById: id => ({ name: `item-${id}` }),
        getItemImageById: () => '',
        getShopGoodsById: () => null,
    });
    mock('../dist/utils/utils', { getServerTimeSec: () => 1798500000, toNum: value => Number(value) || 0 });
    mock('../dist/services/mystery-shop', {});
    mock('../dist/services/warehouse', { getBag: async () => [], getBagItems: value => value });
    mock('../dist/services/mall', {
        getMallListBySlotType: async () => ({ goods_list: [{
            goods_id: 1065,
            name: 'snow share gift',
            goods_type: 1,
            reward_items: [{ id: 9001, count: 1 }],
            price: { id: 0, count: 0 },
            is_free: true,
            is_available: true,
            purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 1 },
            share: { share_id: 31, share_free_count: 1, share_status: 2, share_only: true },
        }] }),
    });
    const id = require.resolve('../dist/services/commerce');
    delete require.cache[id];
    return require(id);
}

test('snow share state machine distinguishes missing, waiting, claimable, claimed and unknown', async () => {
    const cases = [
        { name: 'missing', catalog: null, status: 'missing' },
        { name: 'waiting_share', catalog: goods({ shareStatus: 1 }), status: 'waiting_share' },
        { name: 'claimable', catalog: goods({ shareStatus: 2 }), status: 'claimable' },
        { name: 'claimed_status', catalog: goods({ shareStatus: 3 }), status: 'claimed' },
        { name: 'claimed_limit', catalog: goods({ shareStatus: 2, limitRemaining: 0 }), status: 'claimed' },
        { name: 'unknown_metadata', catalog: goods({ withShare: false }), status: 'unknown' },
        { name: 'unknown_status', catalog: goods({ shareStatus: 0 }), status: 'unknown' },
    ];
    for (const item of cases) {
        const h = harness({ catalogs: [item.catalog], accountId: `snow-state-${item.name}` });
        const state = await h.api.getSnowShareState();
        assert.equal(state.status, item.status, item.name);
    }
});

test('only goods id 1065 is eligible; product id 1097 is never mapped to the gift', async () => {
    const h = harness({ catalogs: [goods({ id: 1097, shareStatus: 2 })], accountId: 'snow-id-guard' });
    const state = await h.api.getSnowShareState();
    assert.equal(state.status, 'missing');
    assert.equal(state.goodsId, 1065);
});

test('claim succeeds only after a second catalog refresh confirms claimed state', async () => {
    const h = harness({
        catalogs: [goods({ shareStatus: 2 }), goods({ shareStatus: 3 })],
        accountId: 'snow-confirmed-claim',
    });
    const result = await h.api.claimSnowShareGift();
    assert.equal(result.status, 'claimed');
    assert.equal(result.confirmed, true);
    assert.equal(h.purchaseCalls.length, 1);
    assert.equal(h.catalogCalls, 2);
});

test('unknown purchase outcome is not automatically retried, including concurrent claims', async () => {
    const timeout = Object.assign(new Error('API Timeout'), { outcomeUnknown: true });
    const h = harness({
        catalogs: [goods({ shareStatus: 2 }), goods({ shareStatus: 2 }), goods({ shareStatus: 2 })],
        purchaseError: timeout,
        accountId: 'snow-unknown-outcome',
    });
    const [first, second] = await Promise.all([
        h.api.claimSnowShareGift(),
        h.api.claimSnowShareGift(),
    ]);
    assert.equal(h.purchaseCalls.length, 1);
    assert.equal(first.status, 'unknown');
    assert.equal(first.errorCode, 'SNOW_SHARE_OUTCOME_UNKNOWN');
    assert.equal(second.status, 'unknown');
    assert.equal(second.errorCode, 'SNOW_SHARE_CLAIM_ATTEMPTED');
});

test('claimable requires share_only, free zero price and a complete limit/reward snapshot', async () => {
    const notShareOnly = harness({ catalogs: [goods({ shareStatus: 2, shareOnly: false })], accountId: 'snow-not-share-only' });
    assert.equal((await notShareOnly.api.getSnowShareState()).status, 'blocked');

    const paid = harness({ catalogs: [goods({ shareStatus: 2, priceCount: 1 })], accountId: 'snow-paid-gift' });
    assert.equal((await paid.api.getSnowShareState()).status, 'blocked');

    const incomplete = harness({ catalogs: [goods({ shareStatus: 2, limit: null })], accountId: 'snow-incomplete' });
    assert.equal((await incomplete.api.getSnowShareState()).status, 'unknown');
});

test('commerce DTO preserves the mall share metadata needed by snow-share', async () => {
    const commerce = commerceHarness();
    const catalog = await commerce.getMallCatalog(1, 0);
    assert.deepEqual(catalog.goods[0].share, {
        shareId: 31,
        shareFreeCount: 1,
        shareStatus: 2,
        shareOnly: true,
    });
});

test('activity window is enforced at both boundaries and prevents purchase outside it', async () => {
    const realNow = Date.now;
    try {
        const before = harness({ catalogs: [goods({ shareStatus: 2 })], accountId: 'snow-before-window' });
        Date.now = () => before.api.SNOW_SHARE_START_MS - 1;
        const beforeState = await before.api.getSnowShareState();
        assert.equal(beforeState.status, 'blocked');
        assert.equal(beforeState.errorCode, 'SNOW_SHARE_ACTIVITY_INACTIVE');
        const beforeClaim = await before.api.claimSnowShareGift();
        assert.equal(beforeClaim.status, 'blocked');
        assert.equal(before.purchaseCalls.length, 0);

        const atStart = harness({ catalogs: [goods({ shareStatus: 2 }), goods({ shareStatus: 3 })], accountId: 'snow-at-start' });
        Date.now = () => atStart.api.SNOW_SHARE_START_MS;
        assert.equal((await atStart.api.getSnowShareState()).status, 'claimable');

        const atEnd = harness({ catalogs: [goods({ shareStatus: 2 })], accountId: 'snow-at-end' });
        Date.now = () => atEnd.api.SNOW_SHARE_END_MS;
        const endState = await atEnd.api.getSnowShareState();
        assert.equal(endState.status, 'blocked');
        assert.equal((await atEnd.api.claimSnowShareGift()).status, 'blocked');
        assert.equal(atEnd.purchaseCalls.length, 0);
    } finally {
        Date.now = realNow;
    }
});
