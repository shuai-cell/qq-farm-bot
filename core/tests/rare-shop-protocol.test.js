const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const root = new protobuf.Root().loadSync(path.resolve(__dirname, '../src/proto/shoppb.proto'), { keepCase: true });
const type = name => root.lookupType(`gamepb.shoppb.${name}`);

// Reconstructed minimal wire fixtures from the report's field table, not raw captured frames.
const cards = [
    [1, 21404, 3, 1001, 40000, 3, ''],
    [2, 20528, 7, 1001, 10000, 7, '5'],
    [3, 20021, 7, 1001, 10000, 7, '5'],
    [4, 20184, 7, 1001, 20000, 7, ''],
];
function cardWire([slot, item, remaining, currency, price, max, discount]) {
    const writer = protobuf.Writer.create().uint32(8).int32(slot).uint32(16).int64(item)
        .uint32(24).int64(remaining).uint32(32).int64(currency).uint32(40).int64(price)
        .uint32(48).bool(true).uint32(56).int64(max);
    if (discount) writer.uint32(66).string(discount);
    return writer.finish();
}

test('rare list schema decodes the four documented slots and independent state fields', () => {
    const wire = protobuf.Writer.create().uint32(8).int32(37);
    for (const card of cards) wire.uint32(18).bytes(cardWire(card));
    wire.uint32(34).bytes(protobuf.Writer.create().uint32(8).bool(true).uint32(32).int64(1796572800).finish());
    const reply = type('RefreshShopInfoReply').decode(wire.finish());
    assert.equal(reply.version, 37);
    assert.deepEqual(reply.slots.map(card => [card.slot, Number(card.item_id), Number(card.item_count), Number(card.cost_item_id), Number(card.unit_price), Number(card.max_item_count), card.discount]), cards);
    assert.ok(reply.slots.every(card => card.need === true));
    assert.equal(Number(reply.refresh_state.next_refresh_time), 1796572800);
    assert.equal(reply.refresh_state.period_new, true);
    const profile = type('ShopProfile').decode(protobuf.Writer.create().uint32(8).int64(8).uint32(24).int32(8)
        .uint32(58).bytes(protobuf.Writer.create().uint32(32).int64(1796572800).finish()).finish());
    assert.equal(Number(profile.shop_id), 8);
    assert.equal(Number(profile.refresh_state.next_refresh_time), 1796572800);
});

test('rare purchase encoder matches documented version/slot/count bytes and preserves new versions', () => {
    const request = type('RefreshShopBuyRequest');
    for (const [slot, count, hex] of [[1, 3, '0808100118012003'], [2, 7, '0808100118022007'], [3, 7, '0808100118032007'], [4, 7, '0808100118042007']]) {
        assert.equal(Buffer.from(request.encode(request.create({ shop_id: 8, version: 1, slot, item_count: count })).finish()).toString('hex'), hex);
    }
    const wire = request.encode(request.create({ shop_id: 8, version: 37, slot: 2, item_count: 1 })).finish();
    assert.equal(Buffer.from(wire).toString('hex'), '0808102518022001');
    assert.equal(request.decode(wire).version, 37);
    assert.equal(Buffer.from(type('RefreshShopInfoRequest').encode({ shop_id: 8 }).finish()).toString('hex'), '0808');
});

test('rare buy reply separates updated stock, rewards and positive currency costs', () => {
    const wire = protobuf.Writer.create().uint32(10).bytes(cardWire([1, 21404, 0, 1001, 40000, 3, '']))
        .uint32(18).bytes(protobuf.Writer.create().uint32(8).int64(21404).uint32(16).int64(3).finish())
        .uint32(26).bytes(protobuf.Writer.create().uint32(8).int64(1001).uint32(16).int64(120000).finish()).finish();
    const reply = type('RefreshShopBuyReply').decode(wire);
    assert.equal(Number(reply.card.item_count), 0);
    assert.equal(Number(reply.get_items[0].count), 3);
    assert.equal(Number(reply.cost_items[0].id), 1001);
    assert.equal(Number(reply.cost_items[0].count), 120000);
});

test('rare RPC adapter only queries Info and buys with the current version', async () => {
    const calls = [];
    const mock = (name, exports) => {
        const id = require.resolve(name);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    const names = ['RefreshShopInfoRequest', 'RefreshShopInfoReply', 'RefreshShopBuyRequest', 'RefreshShopBuyReply'];
    mock('../dist/utils/proto', { types: Object.fromEntries(names.map(name => [name, type(name)])) });
    mock('../dist/utils/network', { sendMsgAsync: async (service, method, body) => {
        calls.push({ service, method, hex: Buffer.from(body).toString('hex') });
        return { body: method === 'RefreshShopInfo' ? Buffer.from('0825', 'hex') : Buffer.alloc(0) };
    } });
    const id = require.resolve('../dist/services/rare-shop');
    delete require.cache[id];
    const service = require(id);
    assert.equal((await service.getInfo()).version, 37);
    await service.buy(37, 2, 1);
    assert.deepEqual(calls, [
        { service: 'gamepb.shoppb.ShopService', method: 'RefreshShopInfo', hex: '0808' },
        { service: 'gamepb.shoppb.ShopService', method: 'RefreshShopBuy', hex: '0808102518022001' },
    ]);
});
