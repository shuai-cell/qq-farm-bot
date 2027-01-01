const assert = require('node:assert/strict');
const test = require('node:test');

const {
    FRIEND_FARM_SOCIAL_ITEMS,
    AUTO_FRIEND_FARM_SOCIAL_ITEM_IDS,
    farmSocialEventsFromReply,
    hasFarmSocialItem,
    isFarmSocialItemLimitReached,
    confirmedConsumedCount,
} = require('../dist/services/friend/social-items');
const { loadProto, types } = require('../dist/utils/proto');
const { networkEvents } = require('../dist/utils/network');

test.before(async () => {
    await loadProto();
});

test('农场级社交道具登记兔子为每农场一只且允许任意访客占位', () => {
    assert.deepEqual(FRIEND_FARM_SOCIAL_ITEMS.find(item => item.itemId === 6011), {
        itemId: 6011,
        targetKind: 'farm',
        protocol: 'item-use',
        maxPerFarm: 1,
        occupancyScope: 'any-visitor',
        autoPlace: true,
    });
    assert.equal(AUTO_FRIEND_FARM_SOCIAL_ITEM_IDS.has(6011), true);
});

test('FarmSocialEventsNotify 解码 FarmSocialEventInfo 的 owner、放置时间和过期时间', () => {
    // 脱敏后的捕获形状保留 item_id 与时间字段，只替换 owner/农场标识。
    const body = Buffer.from('0a1108fb2e100118f2a9d1d80620f292e1d8061002', 'hex');
    const notify = types.FarmSocialEventsNotify.decode(body);
    assert.equal(String(notify.host_gid), '2');
    assert.equal(notify.farm_social_events.length, 1);
    assert.equal(String(notify.farm_social_events[0].item_id), '6011');
    assert.equal(String(notify.farm_social_events[0].owner_id), '1');
    assert.equal(String(notify.farm_social_events[0].put_time), '1796494578');
    assert.equal(String(notify.farm_social_events[0].expire_at), '1796753778');
    assert.equal(Number(notify.farm_social_events[0].expire_at) - Number(notify.farm_social_events[0].put_time), 259200);
});

test('FarmSocialEventsNotify 事件可由监听器接收并判定占位（仅依赖已确认字段）', () => {
    const notifyBytes = types.FarmSocialEventsNotify.encode({
        farm_social_events: [{ item_id: 6011, owner_id: 301 }],
        host_gid: 9002,
        host_type: 0,
    }).finish();
    const notify = types.FarmSocialEventsNotify.decode(notifyBytes);
    let received;
    const listener = (events, hostGid) => {
        received = { events, hostGid };
    };

    networkEvents.once('farmSocialEventsChanged', listener);
    try {
        networkEvents.emit('farmSocialEventsChanged', notify.farm_social_events || [], Number(notify.host_gid));
    } finally {
        networkEvents.removeListener('farmSocialEventsChanged', listener);
    }

    assert.equal(received.hostGid, 9002);
    assert.equal(received.events.length, 1);
    assert.equal(String(received.events[0].item_id), '6011');
    assert.equal(String(received.events[0].owner_id), '301');
    assert.equal(hasFarmSocialItem(received.events, 6011), true);
});

test('成功解码的空 AllLands 社交事件按 proto3 repeated 语义视为空列表', () => {
    assert.deepEqual(farmSocialEventsFromReply({ lands: [] }), []);
    assert.deepEqual(farmSocialEventsFromReply({ farm_social_events: [] }), []);
    assert.deepEqual(farmSocialEventsFromReply({}), []);
    assert.equal(farmSocialEventsFromReply(null), null);
});

test('占位检查按 item_id 判断，不以 visitor_gid 限定放置者', () => {
    assert.equal(hasFarmSocialItem([{ item_id: '6011', visitor_gid: 'OTHER' }], 6011), true);
    assert.equal(hasFarmSocialItem([{ item_id: '6011', owner_id: 'OTHER' }], 6011), true);
    assert.equal(hasFarmSocialItem([{ itemId: 6011, visitorGid: 'SELF' }], '6011'), true);
    assert.equal(hasFarmSocialItem([{ item_id: 5005, visitor_gid: 'OTHER' }], 6011), false);
    assert.equal(hasFarmSocialItem(null, 6011), false);
    const rabbitRule = FRIEND_FARM_SOCIAL_ITEMS.find(item => item.itemId === 6011);
    assert.equal(isFarmSocialItemLimitReached([{ item_id: 6011, visitor_gid: 'OTHER' }], rabbitRule, 'SELF'), true);
    assert.equal(isFarmSocialItemLimitReached([], rabbitRule, 'SELF'), false);
    assert.equal(isFarmSocialItemLimitReached(
        [{ item_id: 6011, visitor_gid: 'OTHER' }],
        { itemId: 6011, maxPerFarm: 1, occupancyScope: 'self-visitor' },
        'SELF',
    ), false);
    assert.equal(isFarmSocialItemLimitReached(
        [{ item_id: 6011, owner_id: 'SELF' }],
        { itemId: 6011, maxPerFarm: 1, occupancyScope: 'self-visitor' },
        'SELF',
    ), true);
});

test('只把 UseReply 中明确确认的对应道具消耗计入库存变更', () => {
    assert.equal(confirmedConsumedCount({
        used_items: [
            { id: '6011', count: '1' },
            { id: '1011', count: '4' },
            { id: '6011', count: '2' },
        ],
    }, 6011), 3);
    assert.equal(confirmedConsumedCount({ used_items: [{ id: '1011', count: '4' }] }, 6011), 0);
    assert.equal(confirmedConsumedCount({}, 6011), 0);
});
