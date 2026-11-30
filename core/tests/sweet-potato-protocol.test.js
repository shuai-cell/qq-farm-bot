const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProto, types } = require('../dist/utils/proto');
test.before(async () => { await loadProto(); });

test('YSHF fixed request hex pins cmd and action selector for every recovered command', () => {
    const enc = (type, cmd, params = {}) => Buffer.from(types[type].encode(types[type].create({ activity_id: '2026111708', cmd, params })).finish()).toString('hex');
    assert.equal(enc('YshfClaimSeedRequest', 91), '08dc8590c607105bfa0b00');
    assert.equal(enc('YshfShopQueryRequest', 92, { shop_gid: '1000232619' }), '08dc8590c607105c820c0608abadf9dc03');
    assert.equal(enc('YshfSellRequest', 93, { shop_gid: '1000232619', count: 480 }), '08dc8590c607105d8a0c0908abadf9dc0310e003');
    assert.equal(enc('YshfRecordRequest', 95), '08dc8590c607105f9a0c00');
    assert.equal(enc('YshfExchangeRequest', 96, { index: 10, count: 1 }), '08dc8590c6071060a20c04080a1001');
    assert.equal(enc('YshfCatalogRequest', 97), '08dc8590c6071061aa0c00');
    assert.equal(enc('YshfShareRequest', 98), '08dc8590c6071062b20c00');
    assert.equal(enc('YshfClaimCommissionRequest', 99), '08dc8590c6071063ba0c00');
});

test('YSHF cmd 92 encodes ark_biz_param (field 2) matching captured 69-byte Operate payload', () => {
    const T = types.YshfShopQueryRequest;
    const shopGid = '1000232620';
    const token = '00000000-0000-4000-8000-000000000001';
    const payload = T.encode(T.create({
        activity_id: '2026111708',
        cmd: 92,
        params: {
            shop_gid: shopGid,
            ark_biz_param: {
                activity_id: '2026111708',
                shop_gid: shopGid,
                token,
            },
        },
    })).finish();
    assert.equal(payload.length, 69);
    const decoded = T.decode(payload);
    assert.equal(String(decoded.params.shop_gid), shopGid);
    assert.equal(String(decoded.params.ark_biz_param.activity_id), '2026111708');
    assert.equal(String(decoded.params.ark_biz_param.shop_gid), shopGid);
    assert.equal(decoded.params.ark_biz_param.token, token);
});

test('YSHF GetGroup status field 130 decodes claims and balances', () => {
    const State = types.YshfState;
    const state = State.decode(Buffer.from('0a0408011001120c0821100118b19699d806200118809c0422021001286f302138ac65', 'hex'));
    assert.equal(state.claims.seed_claimed, true);
    assert.equal(state.claims.share_claimed, true);
    assert.equal(state.luck_coin.toString(), '69120');
    assert.equal(state.base_price.toString(), '111');
    assert.equal(state.bonus_price.toString(), '33');
});
