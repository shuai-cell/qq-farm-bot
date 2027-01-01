export {};

const commerce = require('./commerce');
const { log } = require('../utils/utils');

const SNOW_SHARE_GOODS_ID = 1065;
const CLAIM_COUNT = 1;
const SNOW_SHARE_START_MS = Date.parse('2026-12-24T10:00:00+08:00');
const SNOW_SHARE_END_MS = Date.parse('2027-01-11T00:00:00+08:00');

export type SnowShareStatus = 'missing' | 'waiting_share' | 'claimable' | 'claimed' | 'blocked' | 'unknown';

const claimTails = new Map<string, Promise<any>>();
const attemptedShares = new Map<string, { shareId: number; attemptedAt: number }>();
const lastStates = new Map<string, any>();

function accountKey(): string {
    return String(process.env.FARM_ACCOUNT_ID || 'default');
}

function attemptedFor(key = accountKey()): { shareId: number; attemptedAt: number } | null {
    return attemptedShares.get(key) || null;
}

function lastStateFor(key = accountKey()): any {
    return lastStates.get(key) || { status: 'unknown', goodsId: SNOW_SHARE_GOODS_ID, reason: 'not_checked' };
}

function isSnowShareActive(now = Date.now()): boolean {
    return now >= SNOW_SHARE_START_MS && now < SNOW_SHARE_END_MS;
}

function inactiveState(): any {
    const state = {
        ...lastStateFor(),
        goodsId: SNOW_SHARE_GOODS_ID,
        status: 'blocked',
        reason: 'activity_inactive',
        errorCode: 'SNOW_SHARE_ACTIVITY_INACTIVE',
        activityStart: SNOW_SHARE_START_MS,
        activityEnd: SNOW_SHARE_END_MS,
    };
    lastStates.set(accountKey(), state);
    return state;
}

function numberOrNull(value: any): number | null {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function safeShare(share: any): any {
    if (!share || typeof share !== 'object') return null;
    const value = (camel: string, snake: string): any => share[camel] ?? share[snake];
    return {
        shareId: numberOrNull(value('shareId', 'share_id')),
        shareStatus: numberOrNull(value('shareStatus', 'share_status')),
        shareFreeCount: numberOrNull(value('shareFreeCount', 'share_free_count')),
        shareOnly: value('shareOnly', 'share_only') === true,
    };
}

function safeLimit(limit: any): any {
    if (!limit || typeof limit !== 'object') return null;
    const value = (camel: string, snake: string): any => limit[camel] ?? limit[snake];
    return {
        type: numberOrNull(value('type', 'limit_type')),
        bought: numberOrNull(value('bought', 'bought_count')),
        max: numberOrNull(value('max', 'limit_count')),
        remaining: numberOrNull(value('remaining', 'remaining_count')),
    };
}

function safeRewards(rewards: any): any[] {
    if (!Array.isArray(rewards)) return [];
    return rewards.map((item: any) => ({
        id: numberOrNull(item?.id),
        count: numberOrNull(item?.count),
    }));
}

function hasCompleteSnapshot(goods: any): boolean {
    if (!goods || !goods.price || !Array.isArray(goods.rewards) || goods.rewards.length === 0) return false;
    const priceId = numberOrNull(goods.price.id);
    const priceCount = numberOrNull(goods.price.count);
    if (priceId === null || priceCount === null) return false;
    return goods.rewards.every((item: any) => numberOrNull(item?.id) !== null && numberOrNull(item?.count) !== null)
        && !!goods.limit;
}

function blockedStatus(goods: any): boolean {
    return ['owned', 'sold_out', 'ad_required', 'unavailable', 'svip_required'].includes(String(goods?.purchaseStatus || ''))
        || goods?.purchasable === false;
}

function buildState(goods: any): any {
    const attempted = attemptedFor();
    const base = {
        goodsId: SNOW_SHARE_GOODS_ID,
        share: safeShare(goods?.share),
        price: goods?.price ? { id: numberOrNull(goods.price.id), count: numberOrNull(goods.price.count) } : null,
        isFree: goods?.isFree === true,
        limit: safeLimit(goods?.limit),
        rewards: safeRewards(goods?.rewards),
        purchaseStatus: String(goods?.purchaseStatus || ''),
        attemptedAt: attempted?.attemptedAt || null,
    };

    if (!goods) return { ...base, status: 'missing', reason: 'goods_not_found' };
    if (!goods.share || base.share?.shareId === null || base.share?.shareStatus === null) {
        return { ...base, status: 'unknown', reason: 'share_metadata_missing', errorCode: 'SNOW_SHARE_METADATA_UNKNOWN' };
    }

    const shareStatus = base.share.shareStatus;
    const limit = base.limit;
    if (shareStatus === 3 || (limit && limit.remaining === 0)) {
        return { ...base, status: 'claimed', reason: 'already_claimed' };
    }

    if (shareStatus === 1) {
        return { ...base, status: 'waiting_share', reason: 'share_requirement_pending' };
    }

    if (shareStatus === 2) {
        if (base.share.shareOnly !== true) {
            return { ...base, status: 'blocked', reason: 'share_requirement_not_required' };
        }
        if (base.isFree !== true || base.price?.count !== 0) {
            return { ...base, status: 'blocked', reason: 'gift_is_not_free' };
        }
        if (blockedStatus(goods)) return { ...base, status: 'blocked', reason: String(goods?.unavailableReason || goods?.purchaseStatus || 'goods_blocked') };
        if (!hasCompleteSnapshot(goods)) {
            return { ...base, status: 'unknown', reason: 'claim_snapshot_incomplete', errorCode: 'SNOW_SHARE_METADATA_UNKNOWN' };
        }
        return { ...base, status: 'claimable', reason: 'share_requirement_satisfied' };
    }

    return { ...base, status: 'unknown', reason: 'share_status_unknown', errorCode: 'SNOW_SHARE_METADATA_UNKNOWN' };
}

function unknownState(reason: string, errorCode: string): any {
    const attempted = attemptedFor();
    return {
        ...lastStateFor(),
        goodsId: SNOW_SHARE_GOODS_ID,
        status: 'unknown',
        reason,
        errorCode,
        attemptedAt: attempted?.attemptedAt || null,
    };
}

async function getSnowShareState(): Promise<any> {
    if (!isSnowShareActive()) return inactiveState();
    try {
        const catalog = await commerce.getMallCatalog(1, 0);
        const goods = Array.isArray(catalog?.goods) ? catalog.goods.find((item: any) => Number(item?.id) === SNOW_SHARE_GOODS_ID) : null;
        const state = buildState(goods);
        lastStates.set(accountKey(), state);
        return state;
    } catch (error: any) {
        const state = unknownState('mall_catalog_unavailable', 'SNOW_SHARE_CATALOG_UNKNOWN');
        lastStates.set(accountKey(), state);
        log('mall', 'snow share catalog state unknown', { module: 'snow-share', result: 'unknown' });
        return state;
    }
}

function isUnknownOutcome(error: any): boolean {
    if (error?.outcomeUnknown === true) return true;
    const code = String(error?.code || '');
    const name = String(error?.name || '');
    const message = String(error?.message || '');
    return code === 'API_TIMEOUT' || name === 'GatewayTimeoutError'
        || /API Timeout|Worker exited|session.*disconnect|connection.*closed/i.test(message);
}

async function claimSnowShareGift(): Promise<any> {
    const run = async (): Promise<any> => {
        if (!isSnowShareActive()) return inactiveState();
        const before = await getSnowShareState();
        if (before.status !== 'claimable') return before;

        const shareId = Number(before.share?.shareId || 0);
        if (shareId <= 0) return unknownState('share_id_unknown', 'SNOW_SHARE_METADATA_UNKNOWN');
        const attempted = attemptedFor();
        if (attempted?.shareId === shareId) {
            return { ...before, status: 'unknown', reason: 'claim_already_attempted', errorCode: 'SNOW_SHARE_CLAIM_ATTEMPTED', attemptedAt: attempted.attemptedAt };
        }
        attemptedShares.set(accountKey(), { shareId, attemptedAt: Date.now() });

        const expectedPrice = {
            id: before.price?.id,
            count: before.price?.count,
            rewards: before.rewards,
        };
        let purchase: any = null;
        try {
            purchase = await commerce.purchaseMallProduct(SNOW_SHARE_GOODS_ID, CLAIM_COUNT, 1, expectedPrice);
        } catch (error: any) {
            const afterError = await getSnowShareState();
            if (afterError.status === 'claimed') return { ...afterError, confirmed: true, purchase: null };
            if (isUnknownOutcome(error)) return { ...afterError, status: 'unknown', reason: 'claim_outcome_unknown', errorCode: 'SNOW_SHARE_OUTCOME_UNKNOWN', purchase: null };
            return { ...afterError, errorCode: String(error?.code || 'SNOW_SHARE_CLAIM_FAILED'), purchase: null };
        }

        const after = await getSnowShareState();
        if (after.status === 'claimed') return { ...after, confirmed: true, purchase };
        return { ...after, status: 'unknown', reason: 'claim_not_confirmed', errorCode: 'SNOW_SHARE_CONFIRMATION_UNKNOWN', purchase };
    };

    const key = accountKey();
    const tail = claimTails.get(key) || Promise.resolve();
    const result = tail.then(run, run);
    claimTails.set(key, result.then(() => undefined, () => undefined));
    return result;
}

module.exports = {
    SNOW_SHARE_GOODS_ID,
    SNOW_SHARE_START_MS,
    SNOW_SHARE_END_MS,
    isSnowShareActive,
    getSnowShareState,
    claimSnowShareGift,
};
