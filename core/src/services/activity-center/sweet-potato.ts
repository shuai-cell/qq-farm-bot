/** 以薯换福：仅复用已抓包验证的 cmd/selector，所有写操作经账号级串行队列。 */
const GROUP_ID = '2026111707';
const ACTIVITY_ID = '2026111708';
const TEMPLATE: Record<number, [string, string, string]> = {
    1: ['204013', '七彩花弦', '1000000'], 2: ['101627', '福气金豆礼包', '60000'],
    3: ['40522', '金币果', '40000'], 4: ['40523', '经验蘑菇', '40000'],
    5: ['80011', '有机化肥(1小时)', '8500'], 6: ['101620', '南瓜种子礼包', '28000'],
    7: ['101621', '荷风种子礼包', '28000'], 8: ['101622', '千星种子礼包', '28000'],
    9: ['101623', '萌宠种子礼包', '35000'], 10: ['80001', '化肥(1小时)', '7000'],
};
const OPS: Record<number, [string, string]> = {
    91: ['YshfClaimSeedRequest', 'yshf_claim_seed'], 92: ['YshfShopQueryRequest', 'yshf_shop'],
    93: ['YshfSellRequest', 'yshf_sell'], 95: ['YshfRecordRequest', 'yshf_records'],
    96: ['YshfExchangeRequest', 'yshf_exchange'], 97: ['YshfCatalogRequest', 'yshf_catalog'],
    98: ['YshfShareRequest', 'yshf_share'], 99: ['YshfClaimCommissionRequest', 'yshf_commission'],
};
export function createSweetPotatoService(deps: any) {
    const { types, sendMsgAsync, getUserState, getServerTimeSec, getSystemDateKey = () => '', getSystemClockMinutes = () => -1,
        dailyClaimLedger, accountId = '', enterFriendFarm = async () => null, leaveFriendFarm = async () => {}, getBag, getBagItems,
        int64String: str, int64Number: num, positiveDecimal, businessError, serializeMutation,
        getContext = async () => ({}), itemDto } = deps;
    const fail = (message: string, code = 'SWEET_POTATO_INVALID') => { throw businessError(code, message); };
    const positive = (value: unknown, name: string) => positiveDecimal(value, 'SWEET_POTATO_INVALID_INPUT', name);
    const ownGid = () => positive(str(getUserState()?.gid), '铺子 GID');
    const gidOf = (value?: unknown) => value === undefined || value === null || value === '' ? ownGid() : positive(value, '铺子 GID');
    const normalizeArkToken = (value?: unknown) => {
        if (value === undefined || value === null) return '';
        const text = String(value).trim();
        if (!text) return '';
        if (text.length > 256 || /\s/.test(text)) fail('分享凭据 arkToken 格式无效', 'SWEET_POTATO_INVALID_INPUT');
        return text;
    };
    function parseShopTarget(shopGid?: unknown, arkToken?: unknown) {
        const raw = shopGid === undefined || shopGid === null ? '' : String(shopGid).trim();
        const explicitToken = normalizeArkToken(arkToken);
        if (!raw) return { gid: ownGid(), arkToken: explicitToken };
        const colonIndex = raw.indexOf(':');
        if (colonIndex !== -1) {
            const gidPart = raw.slice(0, colonIndex).trim();
            const tokenPart = raw.slice(colonIndex + 1).trim();
            const gid = positive(gidPart, '铺子 GID');
            const token = explicitToken || normalizeArkToken(tokenPart);
            if (!token) fail('分享凭据格式应为 gid:ark_token', 'SWEET_POTATO_INVALID_INPUT');
            return { gid, arkToken: token };
        }
        return { gid: positive(raw, '铺子 GID'), arkToken: explicitToken };
    }
    const has = (obj: any, key: string) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);
    const errorText = (err: any) => String(err?.message || err);
    async function operate(cmd: number, params: any = {}) {
        const [requestName, resultName] = OPS[cmd];
        const T = types[requestName];
        const body = Buffer.from(T.encode(T.create({ activity_id: ACTIVITY_ID, cmd, params })).finish());
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body);
        const reply = types.ActivityOperateReply.decode(response.body);
        if (str(reply.activity_id) !== ACTIVITY_ID || num(reply.operate_type) !== cmd)
            fail('以薯换福响应的活动或命令不匹配', 'SWEET_POTATO_RESPONSE_INVALID');
        // cmd95 无记录时服务端可能省略整个结果槽；写动作和其它读动作必须有匹配槽。
        if (!has(reply, resultName) && cmd !== 95)
            fail('以薯换福响应缺少操作结果，请刷新确认', 'SWEET_POTATO_RESPONSE_INVALID');
        return reply[resultName] || { records: [] };
    }
    function shopDto(result: any, gid: string) {
        const quote = result?.quote;
        if (!quote || str(quote.shop?.gid) !== gid) fail('铺子行情响应 GID 不匹配', 'SWEET_POTATO_RESPONSE_INVALID');
        const basePrice = str(quote.base_price); const bonusPrice = str(quote.bonus_price);
        const price = (BigInt(basePrice) + BigInt(bonusPrice)).toString();
        return { gid, name: String(quote.shop.name || ''), avatar: String(quote.shop.avatar || ''),
            level: num(quote.shop.level), basePrice, bonusPrice, price, priceKnown: BigInt(basePrice) > 0n,
            remaining: str(quote.quota), canSell: has(result, 'can_sell') ? result.can_sell === true : null };
    }
    const shopParams = (gid: string, arkToken = '') => ({ shop_gid: gid,
        ...(arkToken ? { ark_biz_param: { activity_id: ACTIVITY_ID, shop_gid: gid, token: arkToken } } : {}) });
    const queryShop = async (gid: string, arkToken = '') => shopDto(await operate(92, shopParams(gid, arkToken)), gid);
    async function withFriendVisit(gid: string, fn: (enterReply: any) => Promise<any>) {
        const numericGid = Number(gid);
        if (!Number.isSafeInteger(numericGid) || numericGid <= 0) fail('好友铺子 GID 无效', 'SWEET_POTATO_INVALID_INPUT');
        const enterReply = await enterFriendFarm(numericGid);
        try {
            const actualGid = str(enterReply?.basic?.gid);
            if (actualGid && actualGid !== '0' && actualGid !== gid) fail('进入的好友农场与所选 GID 不一致', 'SWEET_POTATO_FRIEND_MISMATCH');
            return await fn(enterReply);
        } finally {
            await leaveFriendFarm(numericGid);
        }
    }
    async function readGroup() {
        const body = types.GetGroupRequest.encode({ group_id: GROUP_ID }).finish();
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', body);
        const group = types.GetGroupReply.decode(response.body).group;
        if (str(group?.activity?.activity_id) !== GROUP_ID) fail('服务端未返回以薯换福活动组');
        const main = (group.children || []).find((entry: any) => str(entry.activity?.activity_id) === ACTIVITY_ID);
        if (!main?.yishuhuanfu) fail('服务端未返回以薯换福状态槽 130');
        return { group, main };
    }
    function windowOf(group: any, main: any) {
        // 主模块优先；缺少时间才使用同组时间，始终采用 [begin, end)。
        const startTime = num(main.activity.begin_time) || num(group.activity.begin_time);
        const endTime = num(main.activity.end_time) || num(group.activity.end_time);
        const serverTime = getServerTimeSec();
        return { startTime, endTime, serverTime, active: startTime > 0 && endTime > startTime && serverTime >= startTime && serverTime < endTime };
    }
    async function activeGroup() {
        const value = await readGroup();
        if (!windowOf(value.group, value.main).active) fail('以薯换福活动未开始或已结束', 'SWEET_POTATO_INACTIVE');
        return value;
    }
    async function bagBalances() {
        const map = new Map<string, string>();
        for (const item of getBagItems(await getBag())) {
            const id = str(item.id); const count = str(item.count);
            if (BigInt(count) < 0n) fail('背包余额无效');
            map.set(id, (BigInt(map.get(id) || '0') + BigInt(count)).toString());
        }
        return map;
    }
    function catalogDto(result: any) {
        return { goods: (result.goods || []).map((entry: any) => {
            const index = num(entry.index); const price = str(entry.price); const template = TEMPLATE[index];
            const matched = !!template && template[2] === price;
            const totalLimit = BigInt(str(entry.limit));
            // 官方 MapleMarketGoodsModel 按 limit_type 选择 daily / total；缺省计数即 0。
            // 活动总限购不得减 purchased_daily（跨日会清零）。未知类型保持库存未知。
            const limitType = num(entry.status);
            const known = limitType === 1 || limitType === 2;
            const exchangedCount = BigInt(str(limitType === 1 ? entry.purchased_daily : entry.purchased_total));
            const remainingCount = totalLimit > exchangedCount ? totalLimit - exchangedCount : 0n;
            return { index, itemId: matched ? template[0] : null, name: matched ? template[1] : '', nameKnown: matched,
                price, status: limitType, statusMeaningKnown: known, limitType,
                exchangeable: known && remainingCount > 0n && entry.exchangeable === true,
                limit: str(entry.limit), limitMeaning: limitType === 1 ? 'daily-cap' : limitType === 2 ? 'activity-total-cap' : 'unknown', totalLimit: totalLimit.toString(),
                exchangedCount: exchangedCount.toString(), exchangedToday: str(entry.purchased_daily),
                remainingCount: known ? remainingCount.toString() : null, remainingCountKnown: known,
                field6: str(entry.purchased_total), field7: entry.exchangeable === true ? '1' : '0',
                image: matched ? itemDto({ item_id: template[0], count: '1' }).image : '' };
        }), balance: has(result, 'field_2') ? str(result.field_2) : null };
    }
    const queryCatalog = async () => catalogDto(await operate(97));
    // 农田和公告仅为辅助展示，短缓存避免每个写操作前后再拉一遍整组无关 RPC。
    let contextCache: { at: number; data: any } | null = null;
    let contextRequest: Promise<any> | null = null;
    async function readContext() {
        if (contextCache && Date.now() - contextCache.at < 60_000) return contextCache.data;
        if (contextRequest) return contextRequest;
        contextRequest = Promise.resolve().then(getContext).then(data => {
            contextCache = { at: Date.now(), data }; return data;
        }).finally(() => { contextRequest = null; });
        return contextRequest;
    }
    const gate = (active: boolean, known: boolean, available: boolean, reason: string) => ({
        enabled: active && known && available, availabilityKnown: known, available,
        reason: !active ? '活动未开始或已结束' : !known ? '状态未知，请刷新' : available ? '' : reason,
    });
    async function getSweetPotatoActivity() {
        const { group, main } = await readGroup(); const state = main.yishuhuanfu;
        const window = windowOf(group, main); const gid = ownGid();
        const errors: Record<string, string> = {};
        const attempt = async (key: string, fn: () => Promise<any>) => { try { return await fn(); } catch (e) { errors[key] = errorText(e); return null; } };
        const [balances, shop, catalog, context] = await Promise.all([
            attempt('bag', bagBalances), attempt('activityQuery', () => queryShop(gid)),
            attempt('catalog', queryCatalog), attempt('context', readContext),
        ]);
        const balance = (id: string, name: string, override?: string) => ({ itemId: id, name,
            balance: override ?? (balances ? balances.get(id) || '0' : null), balanceKnown: override !== undefined || balances !== null });
        const seed = balance('20307', '红薯种子'); const sweetPotato = balance('1032', '蜜薯');
        const luckCoin = balance('1033', '福气币', has(state, 'luck_coin') ? str(state.luck_coin) : undefined);
        const claimsKnown = !!state.claims;
        const daily = { seedClaimed: state.claims?.seed_claimed === true, shared: state.claims?.share_claimed === true,
            canClaimSeed: window.active && claimsKnown && !state.claims.seed_claimed,
            canShare: window.active && claimsKnown && !state.claims.share_claimed };
        const pending = str(state.pending_commission);
        const commission = { pending, claimable: window.active && BigInt(pending) > 0n };
        const actions = {
            claimSeed: gate(window.active, claimsKnown, !daily.seedClaimed, '今日种子已领取'),
            share: gate(window.active, claimsKnown, !daily.shared, '今日已分享'),
            sell: gate(window.active, sweetPotato.balanceKnown && !!shop && shop.canSell !== null,
                !!shop?.priceKnown && shop?.canSell === true && (shop?.gid === gid || BigInt(shop?.remaining || '0') > 0n) && BigInt(sweetPotato.balance || '0') > 0n, '蜜薯不足或铺子暂停收购'),
            exchange: gate(window.active, luckCoin.balanceKnown && catalog !== null, BigInt(luckCoin.balance || '0') > 0n && !!catalog?.goods?.some((entry: any) => entry.exchangeable && entry.remainingCountKnown && BigInt(entry.remainingCount) > 0n), '福气币不足或目录为空'),
            claimCommission: gate(window.active, true, commission.claimable, '暂无可领提成'),
        };
        return { ...(context || {}), activityId: GROUP_ID, mainActivityId: ACTIVITY_ID, title: '以薯换福',
            ...window, groupFound: true, daily, seed, sweetPotato, luckCoin, commission, shop,
            catalog: catalog?.goods || [], actions,
            queryState: shop ? { ...shop, shopGid: shop.gid, shopName: shop.name, shopAvatarUrl: shop.avatar } : null,
            currency: [sweetPotato, luckCoin],
            errors: { ...(context?.errors || {}), ...errors },
            evidence: { ...(context?.evidence || {}), source: 'reference-repository-capture-verified-fixtures',
                stateField: 130, capturedHoneyItemId: '1032', luckCoinItemId: '1033',
                attribution: '对照参考仓库固定抓包夹具：cmd91/field191领种子；cmd92/field192.shop_gid查铺子；状态槽130。未连接真实账号。' } };
    }
    async function mutate(action: string, fn: (snapshot: any) => Promise<any>) {
        return serializeMutation(async () => {
            const snapshot = await getSweetPotatoActivity();
            if (!snapshot.active) fail('以薯换福活动未开始或已结束', 'SWEET_POTATO_INACTIVE');
            const result = await fn(snapshot);
            // 已验证写回包即已成交，后续读失败单独暴露，避免 UI 重试已成交操作。
            try { return { success: true, action, result, snapshot: await getSweetPotatoActivity(), refreshError: '' }; }
            catch (e) { return { success: true, action, result, snapshot: null, refreshError: errorText(e) }; }
        });
    }
    function requireGate(snapshot: any, action: string) {
        if (!snapshot.actions[action].enabled) fail(snapshot.actions[action].reason);
    }
    function grantDto(grant: any, expectedId?: string) {
        if (!grant || BigInt(str(grant.count)) <= 0n || BigInt(str(grant.item_id)) <= 0n || (expectedId && str(grant.item_id) !== expectedId))
            fail('活动响应奖励不完整，请刷新确认', 'SWEET_POTATO_RESPONSE_INVALID');
        return { itemId: str(grant.item_id), count: str(grant.count) };
    }
    return {
        getSweetPotatoActivity,
        getSweetPotatoShop: async (shopGid?: unknown, arkToken?: unknown) => {
            const { gid, arkToken: token } = parseShopTarget(shopGid, arkToken);
            await activeGroup();
            if (gid === ownGid()) return queryShop(gid);
            return token ? queryShop(gid, token) : withFriendVisit(gid, () => queryShop(gid));
        },
        claimSweetPotatoSeedInDailyWindow: async () => {
            const date = String(getSystemDateKey() || '');
            const minute = Number(getSystemClockMinutes());
            if (!date || minute < 1 || minute > 5) return { attempted: false, reason: 'outside-window', date };
            if (dailyClaimLedger?.attempted(accountId, date)) return { attempted: false, reason: 'already-attempted', date };
            const { group, main } = await readGroup();
            if (!windowOf(group, main).active) return { attempted: false, reason: 'inactive', date };
            if (main.yishuhuanfu.claims?.seed_claimed === true) {
                dailyClaimLedger?.markAttempt(accountId, date, 'already-claimed');
                return { attempted: false, reason: 'already-claimed', date };
            }
            // Persist before the RPC: timeout/uncertain outcomes must not trigger duplicate daily claims.
            dailyClaimLedger?.markAttempt(accountId, date, 'started');
            try {
                const result = await mutate('claimSeed', async snapshot => { requireGate(snapshot, 'claimSeed'); return { grant: grantDto((await operate(91)).grant, '20307') }; });
                dailyClaimLedger?.markAttempt(accountId, date, 'claimed');
                return { attempted: true, date, result };
            } catch (error) {
                dailyClaimLedger?.markAttempt(accountId, date, 'error');
                throw error;
            }
        },
        getSweetPotatoCatalog: async () => { await activeGroup(); return queryCatalog(); },
        getSweetPotatoRecords: async () => { await activeGroup(); const result = await operate(95); return { records: (result.records || []).map((entry: any) => ({
            timestamp: num(entry.timestamp), gid: str(entry.gid), count: str(entry.count), total: str(entry.total), name: String(entry.name || ''),
            avatar: String(entry.avatar || ''), level: num(entry.level), commission: str(entry.commission),
        })) }; },
        claimSweetPotatoSeed: () => mutate('claimSeed', async snapshot => { requireGate(snapshot, 'claimSeed'); return { grant: grantDto((await operate(91)).grant, '20307') }; }),
        shareSweetPotatoShop: () => mutate('share', async snapshot => { requireGate(snapshot, 'share'); const reply = await operate(98);
            const grant = grantDto(reply.grant, '20307');
            if (!reply.shop?.share_key || str(reply.shop.gid) !== ownGid()) fail('分享回包缺少本人铺子信息', 'SWEET_POTATO_RESPONSE_INVALID');
            let shareReported = false; let shareReportError = '';
            try {
                const checkBody = Buffer.from(types.CheckCanShareRequest.encode({}).finish());
                const check = await sendMsgAsync('gamepb.sharepb.ShareService', 'CheckCanShare', checkBody);
                if (types.CheckCanShareReply.decode(check.body).can_share) {
                    const reportBody = Buffer.from(types.ReportShareRequest.encode({ field_1: 28, field_4: 2017 }).finish());
                    await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', reportBody);
                    shareReported = true;
                } else shareReportError = '当前分享入口不可用（CheckCanShare=false）';
            } catch (error) { shareReportError = errorText(error); }
            return { stage: 'share-prepared', grant, bonusPrice: str(reply.price), shareKey: String(reply.shop.share_key),
                shareReported, shareReportError, message: shareReported ? '分享卡片已准备，服务端分享记录已上报；尚未确认外部分享完成' : '分享卡片已准备；服务端分享上报未确认' }; }),
        sellSweetPotato: (shopGid: unknown, count: unknown, arkToken?: unknown) => {
            const { gid, arkToken: token } = parseShopTarget(shopGid, arkToken);
            const amount = positive(count, '出售数量');
            return mutate('sell', async snapshot => {
                if (!snapshot.sweetPotato.balanceKnown) fail('蜜薯余额未知，请刷新');
                if (BigInt(amount) > BigInt(snapshot.sweetPotato.balance)) fail('蜜薯余额不足');
                const sellAtShop = async () => {
                    const shop = await queryShop(gid, gid === ownGid() ? '' : token);
                    if (!shop.priceKnown || shop.canSell !== true) fail('铺子收购状态未知或暂停收购');
                    if (gid !== ownGid() && BigInt(amount) > BigInt(shop.remaining)) fail('出售数量超过铺子剩余额度');
                    const reply = await operate(93, { ...shopParams(gid, gid === ownGid() ? '' : token), count: amount });
                    if (str(reply.count) !== amount || str(reply.price) !== shop.price || BigInt(str(reply.total)) !== BigInt(amount) * BigInt(str(reply.price)) || !has(reply, 'balance'))
                        fail('成交回包不完整或与订单不匹配，请刷新确认', 'SWEET_POTATO_RESPONSE_INVALID');
                    return { shopGid: gid, count: str(reply.count), price: str(reply.price), total: str(reply.total), balance: str(reply.balance), quota: str(reply.quota) };
                };
                return gid === ownGid() || token ? sellAtShop() : withFriendVisit(gid, sellAtShop);
            });
        },
        exchangeSweetPotato: (index: unknown, count: unknown) => {
            const indexText = positive(index, '商品序号'); const amount = positive(count, '兑换数量');
            if (BigInt(indexText) > BigInt(Number.MAX_SAFE_INTEGER)) fail('商品序号超出范围');
            return mutate('exchange', async snapshot => {
                requireGate(snapshot, 'exchange');
                const goods = snapshot.catalog.find((entry: any) => entry.index === Number(indexText));
                const remaining = goods?.remainingCountKnown ? BigInt(goods.remainingCount) : BigInt(goods?.limit || '0');
                if (!goods || !goods.exchangeable || BigInt(goods.price) <= 0n || remaining <= 0n) fail('该兑换档位不可兑换或已兑换完');
                if (BigInt(amount) > remaining) fail('兑换数量超过剩余库存');
                if (BigInt(goods.price) * BigInt(amount) > BigInt(snapshot.luckCoin.balance)) fail('福气币余额不足');
                const reply = await operate(96, { index: indexText, count: amount }); const grant = grantDto(reply.grant);
                if (BigInt(str(reply.price)) !== BigInt(goods.price) * BigInt(amount) || !has(reply, 'balance') || (goods.itemId && grant.itemId !== goods.itemId)) fail('兑换回包与商品不匹配，请刷新确认', 'SWEET_POTATO_RESPONSE_INVALID');
                return { index: Number(indexText), count: amount, price: goods.price, cost: str(reply.price), grant, balance: str(reply.balance) };
            });
        },
        claimSweetPotatoCommission: () => mutate('claimCommission', async snapshot => {
            requireGate(snapshot, 'claimCommission'); const reply = await operate(99);
            if (BigInt(str(reply.amount)) <= 0n || !has(reply, 'balance')) fail('提成领取回包不完整，请刷新确认', 'SWEET_POTATO_RESPONSE_INVALID');
            return { amount: str(reply.amount), balance: str(reply.balance) };
        }),
    };
}
