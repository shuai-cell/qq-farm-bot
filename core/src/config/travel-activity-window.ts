/** 川蜀纪行：UTC+8 服务端秒，开始秒和结束秒均计入活动期。此模块由 Web 共用，不依赖 Node。 */
export const TRAVEL_ACTIVITY_BEGIN_SEC = 1796954400;
export const TRAVEL_ACTIVITY_END_SEC = 1799510399;

export function isTravelActivityActive(nowSec: number): boolean {
    return Number.isFinite(nowSec) && nowSec >= TRAVEL_ACTIVITY_BEGIN_SEC && nowSec < TRAVEL_ACTIVITY_END_SEC + 1;
}

export const TRAVEL_AUTOMATION_DEFAULTS = {
    travel_auto_enabled: false,
    travel_auto_claim_letter: true,
    travel_auto_claim_settle: true,
    travel_auto_claim_pass: true,
    travel_auto_claim_card_rewards: false,
    travel_auto_start_trip: true,
    travel_auto_buy_food: true,
    travel_auto_buy_allow_gold: true,
    travel_auto_buy_allow_coupon: false,
    travel_auto_buy_allow_diamond: false,
    travel_auto_guard_swap: true,
    travel_auto_invite: false,
    travel_auto_wait_friend: false,
    travel_auto_prefer_owned_diamond_food: true,
    travel_auto_take_toy: true,
};

export type TravelAutomationSwitch = keyof typeof TRAVEL_AUTOMATION_DEFAULTS;
export type TravelAutomationConfig = Record<TravelAutomationSwitch, boolean> & {
    travel_auto_strategy: 'smart' | 'speed' | 'idle';
    travel_auto_join_mode: 'off' | 'faster' | 'selected';
    travel_auto_join_max_minutes: number;
    travel_auto_invite_account_uids: string[];
    travel_auto_invite_friend_uids: string[];
    travel_auto_unlock_card_id: string;
};
export const TRAVEL_AUTOMATION_SWITCHES = Object.keys(TRAVEL_AUTOMATION_DEFAULTS) as TravelAutomationSwitch[];

export function travelPluginDefaults(): TravelAutomationConfig {
    return {
        ...TRAVEL_AUTOMATION_DEFAULTS,
        travel_auto_strategy: 'smart',
        travel_auto_join_mode: 'off',
        travel_auto_join_max_minutes: 30,
        travel_auto_invite_account_uids: [],
        travel_auto_invite_friend_uids: [],
        travel_auto_unlock_card_id: '',
    };
}

export function isTravelUid(value: unknown): value is string {
    return typeof value === 'string' && /^[1-9]\d{4,18}$/.test(value)
        && (value.length < 19 || value <= '9223372036854775807');
}

function inviteUids(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const uids = new Set<string>();
    for (const value of raw) {
        const uid = typeof value === 'string' ? value.trim() : Number.isSafeInteger(value) ? String(value) : '';
        if (isTravelUid(uid)) uids.add(uid);
        if (uids.size === 100) break;
    }
    return [...uids];
}

/** 全量读取、旧账号迁移与按字段保存只使用这一套类型约束。不要将策略名或名单强转为布尔值。 */
export function normalizeTravelSwitches(automation: Partial<TravelAutomationConfig>, nowSec: number): void {
    const active = isTravelActivityActive(nowSec);
    for (const key of TRAVEL_AUTOMATION_SWITCHES) {
        automation[key] = active && key !== 'travel_auto_buy_allow_diamond' && key !== 'travel_auto_buy_allow_coupon' && automation[key] === true;
    }
    if ('travel_auto_strategy' in automation && automation.travel_auto_strategy !== 'speed' && automation.travel_auto_strategy !== 'idle')
        automation.travel_auto_strategy = 'smart';
    if ('travel_auto_join_mode' in automation && (!active || (automation.travel_auto_join_mode !== 'faster' && automation.travel_auto_join_mode !== 'selected')))
        automation.travel_auto_join_mode = 'off';
    if ('travel_auto_join_max_minutes' in automation) {
        const minutes = automation.travel_auto_join_max_minutes;
        automation.travel_auto_join_max_minutes = typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 1 && minutes <= 60 ? minutes : 30;
    }
    if ('travel_auto_invite_account_uids' in automation)
        automation.travel_auto_invite_account_uids = inviteUids(automation.travel_auto_invite_account_uids);
    if ('travel_auto_invite_friend_uids' in automation) {
        const priority = new Set(automation.travel_auto_invite_account_uids);
        automation.travel_auto_invite_friend_uids = inviteUids(automation.travel_auto_invite_friend_uids).filter(uid => !priority.has(uid));
    }
    if ('travel_auto_unlock_card_id' in automation && (!active || typeof automation.travel_auto_unlock_card_id !== 'string' || !/^[1-9]\d{0,9}$/.test(automation.travel_auto_unlock_card_id)))
        automation.travel_auto_unlock_card_id = '';
}

/** 只取插件拥有的字段，避免覆盖同账号的农场、牧场或其他插件设置。 */
export function travelPluginConfig(input: Partial<TravelAutomationConfig>, nowSec: number): TravelAutomationConfig {
    const config = travelPluginDefaults();
    for (const key of Object.keys(config) as (keyof TravelAutomationConfig)[]) {
        if (input[key] !== undefined) Object.assign(config, { [key]: input[key] });
    }
    normalizeTravelSwitches(config, nowSec);
    return config;
}
