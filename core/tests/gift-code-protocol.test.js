const test = require('node:test');
const assert = require('node:assert/strict');
const protobuf = require('protobufjs');
const { loadProto, types } = require('../dist/utils/proto');

test.before(async () => { await loadProto(); });

test('OP002 redemption request matches the documented field-1 UTF-8 hex exactly', () => {
    const hex = '0a12e69da5e9ad94e696b9e8bdace4b880e8bdac';
    const request = types.RedeemGiftCodeRequest;
    assert.equal(request.decode(Buffer.from(hex, 'hex')).code, '来魔方转一转');
    assert.equal(Buffer.from(request.encode(request.create({ code: '来魔方转一转' })).finish()).toString('hex'), hex);
    assert.equal(Buffer.from(types.RedeemGiftCodeReply.encode({}).finish()).length, 0);
    assert.doesNotThrow(() => types.RedeemGiftCodeReply.decode(Buffer.alloc(0)));
});

test('NewEmailNotify decodes the captured EmailItem field layout without inventing attachments', () => {
    // Build the fixture from captured wire field numbers, independently of the schema.
    const item = protobuf.Writer.create()
        .uint32(10).string('giftcode_26120302_fixture_0')
        .uint32(16).int32(1)
        .uint32(26).string('礼包码奖励')
        .uint32(40).bool(true)
        .uint32(48).int64(1796314945)
        .uint32(64).int64(1798906945).finish();
    const raw = protobuf.Writer.create().uint32(10).bytes(item).finish();
    const decoded = types.NewEmailNotify.decode(raw);
    assert.equal(decoded.email.id, 'giftcode_26120302_fixture_0');
    assert.equal(decoded.email.mail_type, 1);
    assert.equal(decoded.email.title, '礼包码奖励');
    assert.equal(decoded.email.has_reward, true);
    assert.equal(decoded.email.sent_at.toString(), '1796314945');
    assert.equal(decoded.email.status_time.toString(), '1798906945');
    assert.equal(Object.hasOwn(decoded.email, 'claimed'), false);
    assert.equal(decoded.email.items, undefined);
    assert.deepEqual(Buffer.from(types.NewEmailNotify.encode(decoded).finish()), Buffer.from(raw));
});
