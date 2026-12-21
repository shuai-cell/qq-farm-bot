/** 琼酿换万金（2026121700）：服务端秒，起止秒均含；领种比酿造早一天结束。 */
export const QINGMEI_BEGIN_SEC = 1797573600;
export const QINGMEI_DAILY_END_SEC = 1798127999;
export const QINGMEI_END_SEC = 1798214399;

export const QINGMEI_DEFAULT_MIN_FRUIT = 300;
export const QINGMEI_MAX_MIN_FRUIT = 2147483647;
export function brewMinFruit(value: unknown): number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= QINGMEI_MAX_MIN_FRUIT
        ? value : QINGMEI_DEFAULT_MIN_FRUIT;
}

export const QINGMEI_SWITCHES = ['qingmei_auto_claim_seed', 'qingmei_auto_buy_coupon_seed', 'qingmei_auto_brew'] as const;
type Switch = typeof QINGMEI_SWITCHES[number];

export function isQingMeiActive(now: number, end = QINGMEI_END_SEC): boolean {
    return Number.isFinite(now) && now >= QINGMEI_BEGIN_SEC && now < end + 1;
}

export function normalizeQingMeiSwitches(automation: Partial<Record<Switch, boolean>>, now: number): void {
    for (const key of QINGMEI_SWITCHES) {
        const end = key === 'qingmei_auto_brew' ? QINGMEI_END_SEC : QINGMEI_DAILY_END_SEC;
        automation[key] = automation[key] === true && isQingMeiActive(now, end);
    }
}
