const test = require('node:test');
const assert = require('node:assert/strict');
const window = require('../dist/config/travel-activity-window');

test('川蜀活动窗口为服务端秒闭区间，精确边界遵守开始/结束时刻', () => {
  const { TRAVEL_ACTIVITY_BEGIN_SEC: begin, TRAVEL_ACTIVITY_END_SEC: end, isTravelActivityActive } = window;
  assert.equal(isTravelActivityActive(begin - 1), false);
  assert.equal(isTravelActivityActive(begin), true);
  assert.equal(isTravelActivityActive(end), true);
  assert.equal(isTravelActivityActive(end + 1), false);
  assert.equal(isTravelActivityActive(Number.NaN), false);
});

test('活动窗口外持久化归一化关闭所有开关，钻石始终关闭', () => {
  const switches = { ...window.TRAVEL_AUTOMATION_DEFAULTS, travel_auto_enabled: true, travel_auto_buy_allow_coupon: true, travel_auto_buy_allow_diamond: true };
  window.normalizeTravelSwitches(switches, window.TRAVEL_ACTIVITY_BEGIN_SEC);
  assert.equal(switches.travel_auto_enabled, true);
  assert.equal(switches.travel_auto_buy_allow_diamond, false);
  window.normalizeTravelSwitches(switches, window.TRAVEL_ACTIVITY_END_SEC + 1);
  assert.ok(Object.values(switches).every(value => value === false));
});

test('真实存储路径按账号保留策略、数组和数字，其他自动化局部保存不覆盖插件', () => {
    const { globalConfig } = require('../dist/models/store/shared-state');
    const { applyConfigSnapshot, getAutomation } = require('../dist/models/store/account-config');
    const originalNow = Date.now;
    const id = '__travel_plugin_config__';
    const apply = automation => applyConfigSnapshot({ automation }, { persist: false, accountId: id });
    try {
        Date.now = () => window.TRAVEL_ACTIVITY_BEGIN_SEC * 1000;
        const raw = { travel_auto_enabled: true, travel_auto_strategy: 'speed', travel_auto_join_max_minutes: 10,
            travel_auto_join_mode: 'selected', travel_auto_unlock_card_id: '1700001', travel_auto_invite: true, travel_auto_wait_friend: true,
            travel_auto_invite_account_uids: ['12345', '12345', '错误'], travel_auto_invite_friend_uids: ['12345', '9007199254740993'],
            travel_auto_buy_allow_diamond: true, travel_auto_buy_allow_coupon: true };
        apply(raw);
        apply({ farm: false, task: true });
        const a = getAutomation(id);
        assert.equal(a.travel_auto_enabled, true);
        assert.equal(a.travel_auto_strategy, 'speed');
        assert.equal(a.travel_auto_join_mode, 'selected');
        assert.equal(a.travel_auto_wait_friend, true);
        assert.equal(a.travel_auto_join_max_minutes, 10);
        assert.equal(a.travel_auto_unlock_card_id, '1700001');
        assert.equal(a.travel_auto_buy_allow_diamond, false);
        assert.equal(a.travel_auto_buy_allow_coupon, false);
        assert.deepEqual(a.travel_auto_invite_account_uids, ['12345']);
        assert.deepEqual(a.travel_auto_invite_friend_uids, ['9007199254740993']);
        a.travel_auto_invite_account_uids.push('23456');
        assert.deepEqual(getAutomation(id).travel_auto_invite_account_uids, ['12345']);
        assert.equal(getAutomation('__travel_other__').travel_auto_enabled, false);
        apply({ travel_auto_strategy: 'idle' });
        assert.equal(getAutomation(id).farm, false);
        assert.equal(getAutomation(id).task, true);
        Date.now = () => (window.TRAVEL_ACTIVITY_END_SEC + 1) * 1000;
        apply(raw);
        const expired = globalConfig.accountConfigs[id].automation;
        assert.ok(window.TRAVEL_AUTOMATION_SWITCHES.every(key => expired[key] === false));
        assert.equal(expired.travel_auto_join_mode, 'off');
        assert.equal(expired.travel_auto_unlock_card_id, '');
    } finally {
        Date.now = originalNow;
        delete globalConfig.accountConfigs[id];
    }
});

test('非法枚举、非布尔开关及不安全数字 UID 不产生新授权', () => {
    const settings = window.travelPluginConfig({ travel_auto_enabled: 'true', travel_auto_strategy: ['idle'],
        travel_auto_join_mode: 'any', travel_auto_join_max_minutes: -4, travel_auto_unlock_card_id: '123;45',
        travel_auto_invite_friend_uids: [null, 1e18, 'foo', {}, '98765', '98765'], farm: true }, window.TRAVEL_ACTIVITY_BEGIN_SEC);
    assert.equal(settings.travel_auto_enabled, false);
    assert.equal(settings.travel_auto_strategy, 'smart');
    assert.equal(settings.travel_auto_join_mode, 'off');
    assert.equal(settings.travel_auto_join_max_minutes, 30);
    assert.equal(settings.travel_auto_unlock_card_id, '');
    assert.deepEqual(settings.travel_auto_invite_friend_uids, ['98765']);
    assert.equal('farm' in settings, false);
});

test('指定好友等待开关默认关闭，仅接受布尔且按活动窗口关闭，旧同游字段保持兼容', () => {
    assert.equal(window.travelPluginDefaults().travel_auto_wait_friend, false);
    for (const raw of [true, false, 'true', 1, null]) {
        const config = window.travelPluginConfig({ travel_auto_wait_friend: raw, travel_auto_join_mode: 'selected', travel_auto_join_max_minutes: 20 }, window.TRAVEL_ACTIVITY_BEGIN_SEC);
        assert.equal(config.travel_auto_wait_friend, raw === true);
        assert.equal(config.travel_auto_join_mode, 'selected');
        assert.equal(config.travel_auto_join_max_minutes, 20);
    }
    const expired = window.travelPluginConfig({ travel_auto_wait_friend: true }, window.TRAVEL_ACTIVITY_END_SEC + 1);
    assert.equal(expired.travel_auto_wait_friend, false);
});
