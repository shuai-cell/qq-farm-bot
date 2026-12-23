import { brewMinFruit, normalizeQingMeiSwitches } from '../../config/qingmei-activity-window';

function createQingMeiActivityService(deps: any) {
    const {
        types,
        sendMsgAsync,
        GatewayError,
        getBag,
        getBagItems,
        getServerTimeSec,
        isItemLocked,
        getMutantEffectsByIds,
        getActivityWindows,
        getSystemDateKey,
        reportActivityShare,
        int64String,
        int64Number,
        bytesToText,
        itemDto,
        textContent,
        businessError,
        positiveDecimal,
        activityWindowIsActive,
        serializeMutation,
        getActivityCenterSnapshot,
        getMallCatalog,
        purchaseMallProduct,
        getAutomation = () => ({}),
        dailyActionLedger,
    } = deps;

    const ACTIVITY_CONFIGS = [
        { groupId: '2026121700', dailyId: '2026121701', brewId: '2026121702', ingredientId: 40017, seedId: 20017, grantId: 5, name: '琼酿换万金', ingredientName: '黑布林', productName: '紫琼酿', currencyName: '金豆', couponGoodsId: 10007, readOnly: false },
        { groupId: '2026081200', dailyId: '2026081201', brewId: '2026081202', ingredientId: 41221, seedId: 0, grantId: 3, name: '青酿换万金', ingredientName: '青梅', productName: '青梅酿', currencyName: '金币', couponGoodsId: 0 },
    ] as const;
    const QUERY_QINGMEI_OPERATE_TYPE = 7;
    const CLAIM_QINGMEI_SEED_OPERATE_TYPE = 4;
    const START_QINGMEI_BREW_OPERATE_TYPE = 14;
    const CONTINUE_QINGMEI_BREW_OPERATE_TYPE = 15;
    const SELL_QINGMEI_BREW_OPERATE_TYPE = 16;
    const QINGMEI_SHARE_SOURCE = 11;
    const QINGMEI_SHARE_SCENE = 215;
    const QINGMEI_SHARED_SETTLEMENT_MODE = 2;
    // 黑布林礼包位于限时商城（slot_type=5），与普通商城 slot_type=1 分开。
    // subSlotType=1 与前端限时商城读取保持一致，确保自动流程和页面看到同一目录。
    const QINGMEI_MALL_SLOT_TYPE = 5;
    const QINGMEI_MALL_SUB_SLOT_TYPE = 1;
    const QINGMEI_DAILY_ALREADY_CLAIMED_CODE = 1034014;
    let qingMeiSeedClaimedDateKey = '';

    async function operateQingMei(requestType: any, payload: any, expectedErrorCodes: number[] = []): Promise<any> {
        const body = Buffer.from(requestType.encode(requestType.create(payload)).finish());
        const { body: replyBody } = await sendMsgAsync(
            'gamepb.activitypb.ActivityService',
            'Operate',
            body,
            { expectedErrorCodes },
        );
        const reply = types.ActivityOperateReply.decode(replyBody);
        const ids = [reply?.activity_id, reply?.data?.activity?.activity_id].map(int64String);
        const operation = int64Number(reply?.operate_type);
        if (ids.some(id => id !== '0' && id !== payload.activity_id) || (operation && operation !== payload.operate_type))
            throw businessError('QINGMEI_UNCONFIRMED', '活动或操作回执不匹配');
        return reply;
    }

    async function queryQingMeiReply(activityConfig: any): Promise<any> {
        return operateQingMei(types.QueryActivityRequest, {
            activity_id: activityConfig.brewId,
            operate_type: QUERY_QINGMEI_OPERATE_TYPE,
        });
    }

    function qingMeiIngredients(bagReply: any, activityConfig: any): any[] {
        return getBagItems(bagReply)
            .filter((item: any) => int64Number(item?.id) === activityConfig.ingredientId && !isItemLocked(item) && BigInt(int64String(item?.count)) > 0n)
            .map((item: any) => {
                const mutantTypes = (Array.isArray(item?.mutant_types) ? item.mutant_types : (Array.isArray(item?.mutantTypes) ? item.mutantTypes : []))
                    .map(int64String)
                    .filter((value: string) => value !== '0');
                const mutantEffects = getMutantEffectsByIds(mutantTypes);
                const uid = int64String(item?.uid);
                return {
                    ...itemDto(item),
                    uid,
                    mutantTypes,
                    mutantEffects,
                    mutantTypeNames: mutantEffects.map((effect: any) => effect.name),
                    key: `${uid}:${mutantTypes.join(',')}`,
                };
            });
    }

    function history(config: any, event?: { fruit: string } | { gold: string; rounds?: number }, automatic = false) {
        if (config.brewId !== '2026121702' || !deps.brewHistory) return undefined;
        try {
            const ledger = deps.brewHistory();
            if (!event) return ledger.snapshot();
            ledger.append({ ...event, at: getServerTimeSec() * 1000, automatic });
        } catch (error) {
            // 日志问题不能导致已成功的游戏操作重试。
            console.warn('琼酿换万金日志读写失败', error);
            return null;
        }
    }

    function qingMeiDto(reply: any, activityConfig: any, ingredients: any[] | null = null, seedPack: any = null) {
        const activity = reply?.data?.activity;
        const brew = reply?.data?.qingmei_brew || {};
        const quote = reply?.qingmei_quote || reply?.data?.qingmei_quote || null;
        const dailySeed = reply?.data?.qingmei_daily_seed || null;
        const currentRound = int64Number(brew.current_round);
        const started = int64Number(brew.base_gold) > 0;
        const maxRounds = Math.max(1, int64Number(brew.max_rounds) || 3);
        const quotePrices = (Array.isArray(brew.quote_prices) ? brew.quote_prices : []).map(int64String);
        const quoteTotals = (Array.isArray(brew.quote_totals) ? brew.quote_totals : []).map(int64String);
        const rules = textContent(activity?.extra);
        const dailySeedClaimed = qingMeiSeedClaimedDateKey === getSystemDateKey() || !!dailySeed?.claimed;
        return {
            activityId: int64String(activity?.activity_id) === '0' ? activityConfig.brewId : int64String(activity?.activity_id),
            brewHistory: history(activityConfig),
            dailyActivityId: activityConfig.dailyId,
            name: bytesToText(activity?.name) || activityConfig.name,
            title: bytesToText(activity?.name) || activityConfig.name,
            ingredientName: activityConfig.ingredientName,
            productName: activityConfig.productName,
            currencyName: activityConfig.currencyName,
            readOnly: activityConfig.readOnly === true,
            seedPack,
            startTime: int64String(activity?.begin_time),
            endTime: int64String(activity?.end_time),
            rules,
            ingredient: itemDto({ item_id: activityConfig.ingredientId, count: ingredients?.reduce((sum: bigint, item: any) => sum + BigInt(item.count), 0n).toString() || '0' }),
            ingredients: ingredients || [],
            balance: ingredients === null ? null : ingredients.reduce((sum: bigint, item: any) => sum + BigInt(item.count), 0n).toString(),
            balanceKnown: ingredients !== null,
            baseGold: int64String(brew.base_gold),
            basePrice: int64String(brew.base_price),
            guaranteedPrice: int64String(brew.guaranteed_price),
            currentRound,
            started,
            maxRounds,
            finished: !!brew.finished,
            quotePrices,
            quoteTotals,
            quote: quote ? {
                round: int64Number(quote.round),
                unitPrice: int64String(quote.unit_price),
                totalGold: int64String(quote.total_gold),
                doubled: !!quote.doubled,
            } : null,
            dailySeed: {
                claimed: dailySeedClaimed,
                grantId: dailySeed ? int64String(dailySeed?.grant?.grant_id) : String(activityConfig.grantId),
                reward: itemDto(dailySeed?.grant?.item),
            },
            actions: {
                claimSeed: { enabled: !dailySeedClaimed, available: !dailySeedClaimed },
                start: { enabled: ingredients === null || ingredients.length > 0, available: ingredients === null || ingredients.length > 0 },
                continue: { enabled: currentRound < maxRounds && !brew.finished && int64Number(brew.base_gold) > 0, available: currentRound < maxRounds && !brew.finished && int64Number(brew.base_gold) > 0 },
                settle: { enabled: quoteTotals.length > 0 || !!brew.finished, available: quoteTotals.length > 0 || !!brew.finished },
            },
        };
    }

    async function getCurrentQingMeiActivity() {
        const activityConfig = await getActiveActivityConfig();
        if (!activityConfig) return null;

        const reply = await queryQingMeiReply(activityConfig);
        let ingredients: any[] | null = null;
        try {
            ingredients = qingMeiIngredients(await getBag(), activityConfig);
        } catch {}
        let seedPack: any = null;
        if (activityConfig.couponGoodsId && typeof getMallCatalog === 'function') {
            try {
                const catalog = await getMallCatalog(1, 0);
                seedPack = catalog.goods.find((goods: any) => goods.id === activityConfig.couponGoodsId
                    && goods.rewards.some((item: any) => item.id === activityConfig.seedId)) || null;
            } catch {}
        }
        return qingMeiDto(reply, activityConfig, ingredients, seedPack);
    }

    async function getActiveActivityConfig(): Promise<any | null> {
        const activityWindows = await getActivityWindows();
        return ACTIVITY_CONFIGS.find((config) => {
            const ids = new Set<string>([config.groupId, config.dailyId, config.brewId]);
            return activityWindows.some((activity: any) => (
                ids.has(String(activity?.id || '')) && activityWindowIsActive(activity)
            ));
        }) || null;
    }

    function assertWritable(activityConfig: any): void {
        if (activityConfig.readOnly === true)
            throw businessError('QINGMEI_READ_ONLY', '当前活动页面仅展示已验证的数据与协议，操作入口暂不可用');
    }

    async function assertActivitySubWindow(activityConfig: any, id: string): Promise<void> {
        const windows = await getActivityWindows();
        const window = windows.find((entry: any) => String(entry?.id || '') === id);
        if (!window || !activityWindowIsActive(window)) throw businessError('QINGMEI_INACTIVE', '当前活动阶段未开放或已结束');
    }

    function switches() {
        const settings = { ...getAutomation() };
        normalizeQingMeiSwitches(settings, getServerTimeSec());
        return settings;
    }

    async function checkBrew(config: any, automatic: boolean) {
        assertWritable(config);
        await assertActivitySubWindow(config, config.brewId);
        if (automatic && !switches().qingmei_auto_brew) throw new Error('自动酿造已关闭或已过期');
    }

    async function advanceBrew(config: any, automatic: boolean) {
        await checkBrew(config, automatic);
        const reply = await operateQingMei(types.ContinueQingMeiBrewRequest, {
            activity_id: config.brewId, operate_type: CONTINUE_QINGMEI_BREW_OPERATE_TYPE, params: {},
        });
        return reply?.qingmei_quote || reply?.data?.qingmei_quote;
    }

    async function sellSharedBrew(config: any, automatic: boolean, rounds?: number) {
        await checkBrew(config, automatic);
        await reportActivityShare(QINGMEI_SHARE_SOURCE, QINGMEI_SHARE_SCENE);
        await checkBrew(config, automatic);
        const reply = await operateQingMei(types.SettleQingMeiBrewRequest, {
            activity_id: config.brewId, operate_type: SELL_QINGMEI_BREW_OPERATE_TYPE,
            params: { settlement_mode: QINGMEI_SHARED_SETTLEMENT_MODE },
        });
        const receipt = reply?.qingmei_settlement;
        if (int64Number(receipt?.settlement_mode) !== QINGMEI_SHARED_SETTLEMENT_MODE || int64Number(receipt?.total_gold) <= 0)
            throw businessError('QINGMEI_UNCONFIRMED', '分享结算结果未确认，请刷新活动状态');
        history(config, { gold: int64String(receipt.total_gold), rounds }, automatic);
        return reply;
    }

    // 每次最多一批。异常不重发；下次从服务端进度恢复，不用本地循环次数推断成功。
    async function autoBrew(config: any) {
        await checkBrew(config, true);
        const { data } = await queryQingMeiReply(config);
        const brew = data?.qingmei_brew;
        if (!brew || int64String(data.activity?.activity_id) !== config.brewId) throw new Error('酿造活动状态不匹配');
        const rounds = int64Number(brew.max_rounds) || 3;
        let round = int64Number(brew.current_round);
        const base = int64Number(brew.base_gold);
        if (rounds !== 3 || round < 0 || round > rounds || base < 0 || (brew.finished && round !== rounds)
            || (!base && (round || brew.quote_totals?.length || brew.quote_prices?.length))) throw new Error('酿造进度异常，已停止本批操作');
        if (!base) {
            const started = await submitBrew(config, null, true);
            if (!started) return null;
            if (int64Number(started.reply?.qingmei_brew_started?.base_gold) <= 0) throw new Error('未确认酿造开始');
        }
        while (round < rounds) {
            const quote = await advanceBrew(config, true);
            if (int64Number(quote?.round) !== round + 1 || int64Number(quote?.total_gold) <= 0)
                throw new Error(`未确认第 ${round + 1} 轮报价，等待重新读取`);
            round++;
        }
        const reply = await sellSharedBrew(config, true, round);
        return { settled: true, rounds, totalGold: int64String(reply.qingmei_settlement.total_gold) };
    }

    async function runQingMeiDailyAutomation(): Promise<any> {
        const automation = switches();
        const claimSeed = automation.qingmei_auto_claim_seed;
        const buyCouponSeed = automation.qingmei_auto_buy_coupon_seed;
        const brew = automation.qingmei_auto_brew;
        if (!claimSeed && !buyCouponSeed && !brew) return { attempted: false, reason: 'disabled' };

        const config = await getActiveActivityConfig();
        if (!config || config.brewId !== '2026121702') return { attempted: false, reason: 'inactive' };
        const result: any = { claimed: false, purchased: false, settled: false, errors: [] };
        if (brew) {
            try {
                Object.assign(result, await serializeMutation(() => autoBrew(config)));
            } catch (error: any) {
                result.errors.push(`自动酿造：${error.message}`);
            }
        }
        if (claimSeed || buyCouponSeed) {
            try {
                await runSeedActions(config, result);
            } catch (error: any) {
                result.errors.push(`种子任务：${error.message}`);
            }
        }
        result.attempted = result.claimed || result.purchased || result.settled;
        return result;
    }

    async function runSeedActions(config: any, result: any) {
        const ledger = dailyActionLedger();
        const date = getSystemDateKey();
        const shouldSkip = (key: string): boolean => {
            // Only a confirmed purchase/claim is terminal. A persisted submitted state
            // may be left by a process crash, so it must remain retryable after restart.
            if (typeof ledger.status === 'function') {
                const status = ledger.status(key, date);
                return status === 'ok';
            }
            return ledger.attempted(key, date);
        };
        const seedKey = `seed:${config.dailyId}`;
        if (switches().qingmei_auto_claim_seed && !shouldSkip(seedKey)) {
            await assertActivitySubWindow(config, config.dailyId);
            ledger.markAttempt(seedKey, date, 'submitted');
            try {
                await claimQingMeiDailySeed();
                ledger.markAttempt(seedKey, date, 'ok');
                result.claimed = true;
            } catch (error: any) {
                const explicitFailure = Number.isFinite(Number(error?.code)) && Number(error.code) !== 0;
                ledger.markAttempt(seedKey, date, explicitFailure ? 'failed' : 'unknown');
                result.errors.push(`领取种子：${error.message}`);
            }
        }

        const packKey = `coupon-pack:${config.couponGoodsId}`;
        if (switches().qingmei_auto_buy_coupon_seed && typeof getMallCatalog === 'function' && typeof purchaseMallProduct === 'function'
            && !shouldSkip(packKey)) {
            const catalog = await getMallCatalog(QINGMEI_MALL_SLOT_TYPE, QINGMEI_MALL_SUB_SLOT_TYPE);
            const pack = catalog.goods.find((goods: any) => goods.id === config.couponGoodsId
                && goods.price?.id === 1002 && goods.price?.count === 60
                && goods.rewards?.some((item: any) => item.id === config.seedId && item.count === 12));
            if (!pack?.purchasable || pack.limit?.remaining === 0) {
                result.purchaseReason = 'verified-coupon-pack-unavailable';
                return result;
            }
            await assertActivitySubWindow(config, config.dailyId);
            if (!switches().qingmei_auto_buy_coupon_seed || date !== getSystemDateKey()) return;
            ledger.markAttempt(packKey, date, 'submitted');
            try {
                await purchaseMallProduct(config.couponGoodsId, 1, QINGMEI_MALL_SLOT_TYPE, {
                    id: 1002,
                    count: 60,
                    rewards: [{ id: config.seedId, count: 12 }],
                });
                ledger.markAttempt(packKey, date, 'ok');
                result.attempted = true;
                result.purchased = true;
            } catch (error: any) {
                ledger.markAttempt(packKey, date, 'unknown');
                result.errors.push(`购买点券礼包：${error.message}`);
            }
        }
    }

    async function claimQingMeiDailySeed() {
        return serializeMutation(async () => {
            const activityConfig = await getActiveActivityConfig();
            if (!activityConfig) throw businessError('QINGMEI_INACTIVE', '活动未开始或已结束');
            assertWritable(activityConfig);
            if (!activityConfig.seedId) throw businessError('QINGMEI_SEED_UNSUPPORTED', '当前活动没有确认的种子物品配置');
            await assertActivitySubWindow(activityConfig, activityConfig.dailyId);
            let reply: any = null;
            let alreadyClaimed = false;
            try {
                reply = await operateQingMei(types.ClaimQingMeiDailySeedRequest, {
                    activity_id: activityConfig.dailyId,
                    operate_type: CLAIM_QINGMEI_SEED_OPERATE_TYPE,
                    params: { grant_id: activityConfig.grantId },
                }, [QINGMEI_DAILY_ALREADY_CLAIMED_CODE]);
            } catch (error: any) {
                if (!(error instanceof GatewayError) || error.code !== QINGMEI_DAILY_ALREADY_CLAIMED_CODE) {
                    throw error;
                }
                alreadyClaimed = true;
            }
            qingMeiSeedClaimedDateKey = getSystemDateKey();
            return {
                rewards: (Array.isArray(reply?.rewards) ? reply.rewards : []).map(itemDto),
                message: alreadyClaimed ? `今日${activityConfig.ingredientName}种子已经领取，无需重复领取` : `${activityConfig.ingredientName}种子领取成功`,
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    // 调用方已持有活动写队列；自动模式不递归排队，也不在每轮读取整个活动中心。
    async function submitBrew(config: any, input: unknown, automatic = false) {
        const candidates = qingMeiIngredients(await getBag({ fresh: true }), config);
        let requested: any[];
        if (automatic) {
            if (!candidates.length) return null;
            requested = candidates;
        } else if (Array.isArray(input)) {
            requested = input;
        } else {
            const count = positiveDecimal(input, 'INVALID_QINGMEI_COUNT', 'count');
            const candidate = candidates.find(item => BigInt(item.count) >= BigInt(count));
            requested = [{ uid: candidate?.uid, count }];
        }
        if (!requested.length) throw businessError('INVALID_QINGMEI_INGREDIENTS', `至少选择一组${config.ingredientName}`);
        const seen = new Set<string>();
        const ingredients = requested.map(entry => {
            const uid = positiveDecimal(entry?.uid, 'INVALID_QINGMEI_UID', 'uid');
            const count = positiveDecimal(entry?.count, 'INVALID_QINGMEI_COUNT', 'count');
            if (seen.has(uid)) throw businessError('DUPLICATE_QINGMEI_UID', `${config.ingredientName} UID 重复`);
            seen.add(uid);
            const candidate = candidates.find(item => item.uid === uid);
            if (!candidate || BigInt(candidate.count) < BigInt(count)) throw businessError('INSUFFICIENT_QINGMEI', `${config.ingredientName}数量不足`);
            return { uid, count };
        });
        await checkBrew(config, automatic);
        const total = ingredients.reduce((sum, item) => sum + BigInt(item.count), 0n);
        // 仅在新批次投料前检查最新门槛；已投料的批次不受剩余库存影响。
        if (automatic && total < BigInt(brewMinFruit(getAutomation().qingmei_auto_brew_min_fruit))) return null;
        const reply = await operateQingMei(types.StartQingMeiBrewRequest, {
            activity_id: config.brewId, operate_type: START_QINGMEI_BREW_OPERATE_TYPE, params: { ingredients },
        });
        const totalCount = total.toString();
        if (int64Number(reply?.qingmei_brew_started?.base_gold) > 0)
            history(config, { fruit: totalCount }, automatic);
        return { reply, totalCount };
    }

    async function startQingMeiBrew(input: unknown) {
        return serializeMutation(async () => {
            const activityConfig = await getActiveActivityConfig();
            if (!activityConfig) throw businessError('QINGMEI_INACTIVE', '活动未开始或已结束');
            const { reply, totalCount } = (await submitBrew(activityConfig, input))!;
            return {
                activity: qingMeiDto(reply, activityConfig),
                message: `已投入 ${totalCount} 个${activityConfig.ingredientName}开始酿造`,
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    async function continueQingMeiBrew() {
        return serializeMutation(async () => {
            const activityConfig = await getActiveActivityConfig();
            if (!activityConfig) throw businessError('QINGMEI_INACTIVE', '活动未开始或已结束');
            const quote = await advanceBrew(activityConfig, false);
            return {
                quote: quote ? {
                    round: int64Number(quote.round),
                    unitPrice: int64String(quote.unit_price),
                    totalGold: int64String(quote.total_gold),
                    doubled: !!quote.doubled,
                } : null,
                message: quote ? `第 ${int64Number(quote.round)} 轮报价：${int64String(quote.total_gold)} ${activityConfig.currencyName}` : '酿造进度已更新',
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    async function settleQingMeiBrew() {
        return serializeMutation(async () => {
            const activityConfig = await getActiveActivityConfig();
            if (!activityConfig) throw businessError('QINGMEI_INACTIVE', '活动未开始或已结束');
            const reply = await sellSharedBrew(activityConfig, false);
            const settlement = reply.qingmei_settlement;
            const totalGold = int64String(settlement.total_gold);
            return {
                rewards: settlement.reward ? [itemDto(settlement.reward)] : (reply.rewards || []).map(itemDto),
                settlement: { mode: int64Number(settlement.settlement_mode), totalGold },
                message: `分享出售成功（1.5倍），获得 ${totalGold} ${activityConfig.currencyName}`,
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    return {
        getCurrentQingMeiActivity,
        claimQingMeiDailySeed,
        startQingMeiBrew,
        continueQingMeiBrew,
        settleQingMeiBrew,
        runQingMeiDailyAutomation,
    };
}

module.exports = { createQingMeiActivityService };
