const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProto, types } = require('../dist/utils/proto');
const { createSweetPotatoService } = require('../dist/services/activity-center/sweet-potato');
test.before(async () => { await loadProto(); });

function harness(options = {}) {
    const sent = [];
    const shopQueries = [];
    const sellParams = [];
    const group = { activity: { activity_id: '2026111707', begin_time: '100', end_time: '200' }, children: [{ activity: { activity_id: '2026111708', begin_time: '100', end_time: '200' }, yishuhuanfu: { claims: { seed_claimed: !!options.seedClaimed }, luck_coin: options.luckCoin || '100000', base_price: '100', bonus_price: '0' } }] };
    let tail = Promise.resolve();
    const visitLog = [];
    const ledgerState = new Map();
    const api = {
        types, int64String: value => value == null ? '0' : String(value), int64Number: value => Number(value == null ? 0 : String(value)),
        accountId: 'acct-test', getSystemDateKey: () => options.dateKey || '2026-11-27', getSystemClockMinutes: () => options.clockMinutes ?? 2,
        dailyClaimLedger: { attempted: (_id, date) => ledgerState.has(date), markAttempt: (_id, date, result) => ledgerState.set(date, result) },
        enterFriendFarm: async gid => { visitLog.push(`enter:${gid}`); return { basic: { gid: String(gid) } }; },
        leaveFriendFarm: async gid => { visitLog.push(`leave:${gid}`); },

        getUserState: () => ({ gid: '1000232619' }), getServerTimeSec: () => options.now ?? 150,
        getBag: async () => { if (options.bagError) throw new Error('bag unavailable'); return {}; },
        getBagItems: () => [{ id: '1032', count: options.balance ?? '5' }, { id: '1033', count: '100000' }],
        positiveDecimal: (value, code, name) => { const s = String(value ?? ''); if (!/^[1-9]\d*$/.test(s) || BigInt(s) > 9223372036854775807n) throw Object.assign(new Error(`${name} invalid`), { code }); return s; },
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => { const task = tail.then(fn, fn); tail = task.catch(() => {}); return task; },
        itemDto: () => ({ image: '' }),
        sendMsgAsync: async (_service, method, body) => {
            if (method === 'GetGroup') return { body: types.GetGroupReply.encode({ group }).finish() };
            const request = types.QueryActivityRequest.decode(body); const cmd = Number(request.operate_type);
            sent.push(cmd);
            if (options.throwCmd === cmd) throw new Error('remote failure');
            let slot = {};
            if (cmd === 91) { slot = { yshf_claim_seed: { grant: { item_id: '20307', count: '28' } } }; group.children[0].yishuhuanfu.claims.seed_claimed = true; }
            if (cmd === 92) {
                const params = types.YshfShopQueryRequest.decode(body).params;
                const gid = String(params.shop_gid);
                shopQueries.push({
                    gid,
                    arkBizParam: params.ark_biz_param ? {
                        activityId: String(params.ark_biz_param.activity_id),
                        shopGid: String(params.ark_biz_param.shop_gid),
                        token: String(params.ark_biz_param.token || ''),
                    } : null,
                });
                slot = { yshf_shop: { quote: { base_price: '100', bonus_price: '0', quota: options.quota ?? '0', shop: { gid, name: 'shop' } }, ...(options.unknownCanSell ? {} : { can_sell: options.canSell !== false }) } };
            }
            if (cmd === 97) {
                const sequence = sent.filter(value => value === 97).length;
                const goods = options.catalogSequence?.[sequence - 1] ?? options.goods ?? [{ index: '10', price: '7000', status: '2', limit: '50', exchangeable: true }];
                slot = { yshf_catalog: { goods, ...(options.catalogBalance !== false ? { field_2: options.luckCoin || '100000' } : {}) } };
            }
            if (cmd === 96) {
                const count = String(types.YshfExchangeRequest.decode(body).params.count);
                slot = { yshf_exchange: { price: options.exchangeCost || String(7000n * BigInt(count)), grant: { item_id: '80001', count }, balance: '93000' } };
            }
            if (cmd === 93) { const params = types.YshfSellRequest.decode(body).params; sellParams.push(params); const count = String(params.count); slot = { yshf_sell: { count, price: '100', total: String(BigInt(count) * 100n), quota: '8000', balance: '100500' } }; }
            if (options.emptySlot === cmd) slot = {};
            return { body: types.ActivityOperateReply.encode({ activity_id: '2026111708', operate_type: options.wrongCmd === cmd ? 1 : cmd, ...slot }).finish() };
        },
    };
    return { service: createSweetPotatoService(api), sent, visitLog, shopQueries, sellParams };
}
const writes = commands => commands.filter(cmd => [91, 93, 96, 98, 99].includes(cmd));

test('daily seed uses cmd91, validates reply and blocks repeated claims through shared queue', async () => {
    const h = harness();
    const results = await Promise.allSettled([h.service.claimSweetPotatoSeed(), h.service.claimSweetPotatoSeed()]);
    assert.equal(results[0].value.success, true); assert.equal(results[1].status, 'rejected');
    assert.deepEqual(writes(h.sent), [91]);
    const mismatched = harness({ wrongCmd: 91 });
    await assert.rejects(mismatched.service.claimSweetPotatoSeed(), /命令不匹配/);
    const empty = harness({ emptySlot: 91 });
    await assert.rejects(empty.service.claimSweetPotatoSeed(), /缺少操作结果/);
});

test('automatic seed claim honors daily window, server activity bounds and persisted idempotency', async () => {
    const outside = harness({ clockMinutes: 6 });
    assert.equal((await outside.service.claimSweetPotatoSeedInDailyWindow()).reason, 'outside-window');
    assert.deepEqual(writes(outside.sent), []);
    const inactive = harness({ now: 200 });
    assert.equal((await inactive.service.claimSweetPotatoSeedInDailyWindow()).reason, 'inactive');
    assert.deepEqual(writes(inactive.sent), []);
    const already = harness({ seedClaimed: true });
    assert.equal((await already.service.claimSweetPotatoSeedInDailyWindow()).reason, 'already-claimed');
    assert.deepEqual(writes(already.sent), []);
    const eligible = harness();
    const claimed = await eligible.service.claimSweetPotatoSeedInDailyWindow();
    assert.equal(claimed.attempted, true);
    assert.deepEqual(writes(eligible.sent), [91]);
    assert.equal((await eligible.service.claimSweetPotatoSeedInDailyWindow()).reason, 'already-attempted');
    assert.deepEqual(writes(eligible.sent), [91]);
});

test('activity time window includes start and excludes end, blocking all writes outside', async () => {
    const begin = harness({ now: 100 }); assert.equal((await begin.service.getSweetPotatoActivity()).active, true);
    for (const now of [99, 200, 201]) {
        const h = harness({ now }); await assert.rejects(h.service.claimSweetPotatoSeed(), /未开始或已结束/);
        assert.deepEqual(writes(h.sent), []);
    }
});

test('unknown Bag balance disables selling; self shop quota differs from friend quota', async () => {
    const unknown = harness({ bagError: true }); const snapshot = await unknown.service.getSweetPotatoActivity();
    assert.equal(snapshot.sweetPotato.balance, null); assert.equal(snapshot.actions.sell.enabled, false);
    await assert.rejects(unknown.service.sellSweetPotato(undefined, 1), /余额未知/);
    const own = harness({ quota: '0' }); assert.equal((await own.service.sellSweetPotato(undefined, 5)).success, true);
    const friend = harness({ quota: '0' }); await assert.rejects(friend.service.sellSweetPotato('1000232620', 1), /剩余额度/);
    assert.deepEqual(writes(friend.sent), []);
    assert.deepEqual(friend.visitLog, ['enter:1000232620', 'leave:1000232620']);
    const friendShop = harness();
    const quote = await friendShop.service.getSweetPotatoShop('1000232620');
    assert.equal(quote.gid, '1000232620');
    assert.deepEqual(friendShop.visitLog, ['enter:1000232620', 'leave:1000232620']);
    const denied = harness({ canSell: false }); await assert.rejects(denied.service.sellSweetPotato(undefined, 1), /暂停收购/);
    const tooMany = harness(); await assert.rejects(tooMany.service.sellSweetPotato(undefined, 6), /余额不足/);
});

test('catalog remaining inventory reflects purchased_total redeemed count and changes after a new cmd97', async () => {
    const h = harness({ catalogSequence: [
        [{ index: '10', price: '7000', status: '2', limit: '50', exchangeable: true, purchased_total: '7' }],
        [{ index: '10', price: '7000', status: '2', limit: '50', exchangeable: true, purchased_total: '8' }],
    ] });
    const before = await h.service.getSweetPotatoCatalog();
    assert.equal(before.goods[0].totalLimit, '50');
    assert.equal(before.goods[0].exchangedCount, '7');
    assert.equal(before.goods[0].remainingCount, '43');
    assert.equal(before.goods[0].exchangeable, true);
    const after = await h.service.getSweetPotatoCatalog();
    assert.equal(after.goods[0].remainingCount, '42');
    const exhausted = harness({ goods: [{ index: '10', price: '7000', status: '2', limit: '50', exchangeable: true, purchased_total: '50' }] });
    const stock = (await exhausted.service.getSweetPotatoCatalog()).goods[0];
    assert.equal(stock.remainingCount, '0');
    assert.equal(stock.exchangeable, false);
});

test('successful exchange snapshot carries the newly reduced directory stock immediately', async () => {
    const h = harness({ catalogSequence: [
        [{ index: '10', price: '7000', status: '2', limit: '50', exchangeable: true, purchased_total: '7' }],
        [{ index: '10', price: '7000', status: '2', limit: '50', exchangeable: true, purchased_total: '8' }],
    ] });
    const result = await h.service.exchangeSweetPotato(10, 1);
    assert.equal(result.success, true);
    assert.equal(result.snapshot.catalog[0].totalLimit, '50');
    assert.equal(result.snapshot.catalog[0].exchangedCount, '8');
    assert.equal(result.snapshot.catalog[0].remainingCount, '42');
    assert.deepEqual(writes(h.sent), [96]);
});

test('exchange checks known funds, limit type and server exchangeable flag', async () => {
    const h = harness({ goods: [{ index: '10', price: '7000', status: '9', limit: '50', purchased_total: '1', exchangeable: true }] });
    const unknown = (await h.service.getSweetPotatoCatalog()).goods[0];
    assert.equal(unknown.remainingCountKnown, false);
    assert.equal(unknown.remainingCount, null);
    await assert.rejects(h.service.exchangeSweetPotato(10, 1), /目录为空|不可兑换/);
    assert.deepEqual(writes(h.sent), []);
    const denied = harness({ goods: [{ index: '10', price: '7000', status: '2', limit: '50', purchased_total: '1' }] });
    await assert.rejects(denied.service.exchangeSweetPotato(10, 1), /目录为空|不可兑换/);
    assert.deepEqual(writes(denied.sent), []);
    const funds = harness(); await assert.rejects(funds.service.exchangeSweetPotato(10, 50), /余额不足/); assert.deepEqual(writes(funds.sent), []);
    const cap = harness(); await assert.rejects(cap.service.exchangeSweetPotato(10, 51), /剩余库存/);
    const empty = harness({ emptySlot: 96 }); await assert.rejects(empty.service.exchangeSweetPotato(10, 1), /缺少操作结果/);
});

test('daily caps use purchased_daily while permanent caps keep the total across days', async () => {
    const permanent = harness({ goods: [{ index: '10', price: '7000', status: '2', limit: '50', purchased_daily: '0', purchased_total: '50' }] });
    const snapshot = await permanent.service.getSweetPotatoActivity();
    assert.equal(snapshot.catalog[0].remainingCount, '0');
    assert.equal(snapshot.catalog[0].exchangedCount, '50');
    assert.equal(snapshot.actions.exchange.enabled, false);
    await assert.rejects(permanent.service.exchangeSweetPotato(10, 1), /目录为空|不可兑换/);
    assert.deepEqual(writes(permanent.sent), []);
    const daily = harness({ goods: [{ index: '10', price: '7000', status: '1', limit: '5', purchased_daily: '2', purchased_total: '17', exchangeable: true }] });
    const goods = (await daily.service.getSweetPotatoCatalog()).goods[0];
    assert.equal(goods.limitMeaning, 'daily-cap');
    assert.equal(goods.remainingCount, '3');
});

test('multi-item exchange validates total cost instead of comparing it to unit price', async () => {
    const h = harness();
    const result = await h.service.exchangeSweetPotato(10, 3);
    assert.equal(result.success, true);
    assert.equal(result.result.price, '7000');
    assert.equal(result.result.cost, '21000');
    assert.equal(result.result.grant.count, '3');
    const wrong = harness({ exchangeCost: '7000' });
    await assert.rejects(wrong.service.exchangeSweetPotato(10, 3), /回包与商品不匹配/);
});

test('invalid amounts and int64 overflow fail before any write', async () => {
    for (const value of [0, -1, '1.5', '1e2', '9223372036854775808']) {
        const h = harness(); await assert.rejects(async () => h.service.sellSweetPotato(undefined, value), /invalid/); assert.deepEqual(writes(h.sent), []);
    }
});

test('UUID gid:ark_token query uses field 2 and sell preserves credentials at field 3', async () => {
    const shopGid = '1000232620';
    const token = '00000000-0000-4000-8000-000000000001';
    const h = harness({ quota: '8000' });
    const quote = await h.service.getSweetPotatoShop(`${shopGid}:${token}`);
    assert.equal(quote.gid, shopGid);
    assert.deepEqual(h.visitLog, []);
    assert.deepEqual(h.shopQueries.at(-1), {
        gid: shopGid,
        arkBizParam: { activityId: '2026111708', shopGid, token },
    });

    const sold = await h.service.sellSweetPotato(`${shopGid}:${token}`, 3);
    assert.equal(sold.success, true);
    assert.equal(sold.result.shopGid, shopGid);
    assert.equal(String(h.sellParams[0].ark_biz_param.activity_id), '2026111708');
    assert.equal(String(h.sellParams[0].ark_biz_param.shop_gid), shopGid);
    assert.equal(h.sellParams[0].ark_biz_param.token, token);
    assert.deepEqual(h.visitLog, []);
    assert.deepEqual(h.shopQueries.find(item => item.gid === shopGid && item.arkBizParam?.token === token), {
        gid: shopGid,
        arkBizParam: { activityId: '2026111708', shopGid, token },
    });

    const explicit = await h.service.getSweetPotatoShop(shopGid, token);
    assert.equal(explicit.gid, shopGid);
    assert.equal(h.shopQueries.at(-1).arkBizParam.token, token);
    await assert.rejects(h.service.getSweetPotatoShop(`${shopGid}:`), /gid:ark_token/);
});
