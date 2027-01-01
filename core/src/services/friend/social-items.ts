export {};

/**
 * 好友农场级社交道具能力表。
 * 将每个道具独立登记，避免把道具配置误判成地块 interaction_type。
 */
const FRIEND_FARM_SOCIAL_ITEMS = [
    {
        itemId: 6011,
        targetKind: 'farm',
        protocol: 'item-use',
        maxPerFarm: 1,
        occupancyScope: 'any-visitor',
        autoPlace: true,
    },
] as const;

const AUTO_FRIEND_FARM_SOCIAL_ITEM_IDS: Set<number> = new Set(
    FRIEND_FARM_SOCIAL_ITEMS.filter(item => item.autoPlace).map(item => item.itemId),
);

function farmSocialEventsFromReply(reply: any): any[] | null {
    if (!reply || typeof reply !== 'object') return null;
    // proto3 repeated fields are omitted on the wire when empty; a successfully decoded reply means [].
    if (Array.isArray(reply.farm_social_events)) return reply.farm_social_events;
    return Array.isArray(reply.social_events) ? reply.social_events : [];
}

function hasFarmSocialItem(eventsInput: unknown, itemIdInput: unknown): boolean {
    const itemId = String(itemIdInput ?? '').trim();
    if (!itemId) return false;
    const events = Array.isArray(eventsInput) ? eventsInput : [];
    return events.some((event: any) => String(event?.item_id ?? event?.itemId ?? '').trim() === itemId);
}

function isFarmSocialItemLimitReached(eventsInput: unknown, itemRule: any, visitorGidInput?: unknown): boolean {
    const maxPerFarm = Number(itemRule?.maxPerFarm) || 0;
    const itemId = String(itemRule?.itemId ?? '').trim();
    if (!itemId || maxPerFarm <= 0) return false;
    const events = Array.isArray(eventsInput) ? eventsInput : [];
    const visitorGid = String(visitorGidInput ?? '').trim();
    const occupiedCount = events.filter((event: any) => {
        if (String(event?.item_id ?? event?.itemId ?? '').trim() !== itemId) return false;
        if (itemRule?.occupancyScope !== 'self-visitor' || !visitorGid) return true;
        return String(event?.owner_id ?? event?.ownerId ?? event?.visitor_gid ?? event?.visitorGid ?? '').trim() === visitorGid;
    }).length;
    return occupiedCount >= maxPerFarm;
}

function confirmedConsumedCount(reply: any, itemIdInput: unknown): number {
    const itemId = String(itemIdInput ?? '').trim();
    if (!itemId || !Array.isArray(reply?.used_items)) return 0;
    return reply.used_items.reduce((sum: number, item: any) => {
        if (String(item?.id ?? item?.item_id ?? '').trim() !== itemId) return sum;
        const count = Number(item?.count) || 0;
        return Number.isSafeInteger(count) && count > 0 ? sum + count : sum;
    }, 0);
}

module.exports = {
    FRIEND_FARM_SOCIAL_ITEMS,
    AUTO_FRIEND_FARM_SOCIAL_ITEM_IDS,
    farmSocialEventsFromReply,
    hasFarmSocialItem,
    isFarmSocialItemLimitReached,
    confirmedConsumedCount,
};
