/** 宠物游历插件。按账号在 Worker 的自动化互斥锁内执行。行程序号不是旅行状态。 */
const { TRAVEL_ACTIVITY_BEGIN_SEC, TRAVEL_ACTIVITY_END_SEC, isTravelActivityActive, isTravelUid, travelPluginConfig } = require('../config/travel-activity-window');

const TRAVEL_CHECK_INTERVAL_MS = 10 * 60 * 1000;
/** 与节令 19 / 神秘商人 37 / 稀有商店 7 分钟的相位错开。 */
const TRAVEL_CHECK_PHASE_MS = 3 * 60 * 1000;
/** 首跑避开登录后 150s 的节令/密友首跑。 */
const TRAVEL_INITIAL_DELAY_MS = 170_000;
const STEP_SPACER_MS = 800;
const MAX_LETTER_CLAIMS_PER_TICK = 5;
// 每个账号独立 Worker；定时轮次间复用本趟尝试记录，避免结果未同步时重复发送。
const autoInviteAttempts = new Set<string>();
const skipLogged = new Map<string, string>();
const cardUnlockAttempts = new Set<string>();
let lastTravelDogId = '';
const CURRENCY_SWITCH: Record<string, string> = { '1001': 'travel_auto_buy_allow_gold' };

const TRAVEL_AUTOMATION_KEYS = [
    'travel_auto_claim_letter',
    'travel_auto_claim_settle',
    'travel_auto_claim_pass',
    'travel_auto_claim_card_rewards',
    'travel_auto_start_trip',
    'travel_auto_invite',
] as const;

/** 川蜀纪行窗口：未开始或已结束都不排程任何旅行写动作。 */
function isTravelAutomationEnabled(automation: any = {}, nowSec?: number): boolean {
    if (nowSec === undefined) nowSec = require('../utils/utils').getServerTimeSec();
    if (!isTravelActivityActive(nowSec)) return false;
    return automation?.travel_auto_enabled === true
        && (TRAVEL_AUTOMATION_KEYS.some(key => automation[key] === true)
            || !!String(automation.travel_auto_unlock_card_id || '').trim());
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function number(value: any): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

/**
 * 是否已有旅行中：狗状态 state=2 是权威判据，行程剩余时间做兜底。
 * 不能用 trip.status 判——它是行程序号（第 1 次=1、第 2 次=2，领完结算=0），
 * 归家待结算时仍保留上一次的序号。settlePending 由服务层按结算单算好下发。
 */
function isTraveling(state: any): boolean {
    return (state?.dogs || []).some((dog: any) => dog?.busy === true || number(dog?.state) === 2)
        || number(state?.trip?.remainingSec) > 0;
}

/** 品质始终优先，同品质再比较旅行加点、速度和 id。 */
export function rankTravelDogs(dogs: any[]): any[] {
    return (Array.isArray(dogs) ? dogs : [])
        .filter(dog => dog && dog.unlocked === true)
        .slice()
        .sort((a: any, b: any) =>
            number(b.rarity) - number(a.rarity)
            || number(b.speedBonus) - number(a.speedBonus)
            || number(b.speed) - number(a.speed)
            || number(b.id) - number(a.id));
}

/**
 * 能出游的狗：已解锁、状态空闲、不在休息倒计时、不疲劳、不在守护。
 * 休息判定同时看 state 与 restRemainingSec：服务端休息结束时间戳是权威值，
 * state 有可能先归 0 而倒计时还没走完（或反过来），两处任一命中都不出游。
 */
export function canTravel(dog: any): boolean {
    if (!dog || dog.unlocked !== true) return false;
    if (dog.busy === true || number(dog.state) === 2) return false;
    if (dog.resting === true || number(dog.state) === 3 || number(dog.restRemainingSec) > 0) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    if (dog.guarding === true) return false;
    return number(dog.state) === 0;
}

/** 能看护的狗：除出游狗之外、已解锁且不在旅行/休息/疲劳中的空闲狗。 */
export function canGuard(dog: any, tripDogId: string): boolean {
    if (!dog || dog.unlocked !== true || String(dog.id) === String(tripDogId)) return false;
    if (dog.busy === true || number(dog.state) === 2) return false;
    if (dog.resting === true || number(dog.state) === 3 || number(dog.restRemainingSec) > 0) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    return number(dog.state) === 0;
}

/** 换岗时服务端是看护状态最终裁定；允许候选犬处于休息，排除旅行/疲劳。 */
function canGuardForSwap(dog: any, tripDogId: string): boolean {
    if (!dog || dog.unlocked !== true || String(dog.id) === String(tripDogId)) return false;
    if (dog.busy === true || number(dog.state) === 2 || dog.fatigued === true || number(dog.state) === 4) return false;
    return dog.guarding !== true && [0, 3].includes(Number(dog.state));
}

function dogHasCompanionRewardSkill(dog: any): boolean {
    const skills = Array.isArray(dog?.skillList) ? dog.skillList : [];
    return skills.some((skill: any) => /同游|同行|结伴.{0,4}(奖励|收益)|同伴.{0,4}(奖励|收益)/.test(String(skill?.name || '') + String(skill?.desc || '')));
}

function selectTravelDog(dogs: any[], strategy = 'smart', skipDogId = '', joining = false, allowGuard = false): any | null {
    const candidates = rankTravelDogs(dogs).filter((dog: any) => canTravel(dog)
        || (strategy !== 'idle' && allowGuard && dog.guarding === true && canTravel({ ...dog, guarding: false })));
    if (strategy === 'idle') return candidates[0] || null;
    const compareBySpeed = (a: any, b: any) =>
        number(b.rarity) - number(a.rarity)
        || number(b.speedBonus) - number(a.speedBonus)
        || number(b.speed) - number(a.speed)
        || number(b.id) - number(a.id);
    candidates.sort((a: any, b: any) => {
        const sameTier = number(a.rarity) === number(b.rarity)
            && number(a.speedBonus) === number(b.speedBonus) && number(a.speed) === number(b.speed);
        if (sameTier && strategy === 'smart' && joining) {
            const companionRank = Number(dogHasCompanionRewardSkill(b)) - Number(dogHasCompanionRewardSkill(a));
            if (companionRank) return companionRank;
        }
        if (sameTier && strategy === 'smart' && skipDogId) {
            const rotationRank = Number(String(a.id) === String(skipDogId)) - Number(String(b.id) === String(skipDogId));
            if (rotationRank) return rotationRank;
        }
        return compareBySpeed(a, b);
    });
    return candidates[0] || null;
}

/** 不消耗超过出游犬品质的物资；旧调用未传犬或犬品质未知时保留完整候选。 */
function withinDogTier(item: any, dog?: any): boolean {
    return number(dog?.rarity) <= 0 || number(item?.rarity) <= number(dog.rarity);
}

/** 先消耗库存，同库存层按犬品质上限内的最高品质/等级选择；缺货只买金币。 */
export function pickTravelFood(state: any, automation: any, dog?: any): any | null {
    const foods = (state?.foods || [])
        .filter((food: any) => food && food.unlocked === true && withinDogTier(food, dog))
        .slice()
        .sort((a: any, b: any) => {
            const preferOwnedDiamond = automation?.travel_auto_prefer_owned_diamond_food === true;
            const aOwnedDiamond = preferOwnedDiamond && number(a.owned) > 0 && String(a.shop?.currency_id || a.shop?.currencyId || '') === '1004';
            const bOwnedDiamond = preferOwnedDiamond && number(b.owned) > 0 && String(b.shop?.currency_id || b.shop?.currencyId || '') === '1004';
            return number(b.rarity) - number(a.rarity)
                || number(b.level) - number(a.level)
                || number(b.unlockLevel) - number(a.unlockLevel)
                || Number(bOwnedDiamond) - Number(aOwnedDiamond)
                || number(b.id) - number(a.id);
        });
    const stock = foods.find((food: any) => number(food.owned) > 0);
    if (stock) return stock;
    if (automation?.travel_auto_buy_food !== true || automation.travel_auto_buy_allow_gold !== true || state?.bagAvailable === false) return null;
    return foods.find((food: any) => food.shop?.goodsId && String(food.shop.currencyId ?? food.shop.currency_id) === '1001') || null;
}

/** 玩具只从有库存的里挑，优先稀有度高的；全没库存就返回 null（不带玩具出发）。 */
export function pickTravelToy(state: any, dog?: any): any | null {
    return (state?.toys || [])
        .filter((toy: any) => toy && number(toy.count) > 0 && withinDogTier(toy, dog))
        .slice()
        .sort((a: any, b: any) => number(b.rarity) - number(a.rarity) || number(b.id) - number(a.id))[0] || null;
}

function selectedInviteUids(automation: any): string[] {
    const accountUids = Array.isArray(automation?.travel_auto_invite_account_uids) ? automation.travel_auto_invite_account_uids : [];
    const friendUids = Array.isArray(automation?.travel_auto_invite_friend_uids) ? automation.travel_auto_invite_friend_uids : [];
    return [...new Set<string>([...accountUids, ...friendUids].filter(isTravelUid))];
}

/** 邀请窗口内尽快发完明确名单；每次发送后回读，不沿用过时好友状态。 */
async function sendWindowInvite(automation: any, state: any, deps: any): Promise<void> {
    const { sendTravelInvite, getServerTimeSec, tlog, skip, run, pause, refresh, summary } = deps;
    const invites = state?.invites || {};
    const beginTime = number(state?.trip?.beginTime);
    const deadline = number(invites.inviteDeadline) || (beginTime > 0 ? beginTime + 3600 : 0);
    const serverTime = number(getServerTimeSec?.()) || number(state?.serverTime);

    if (!isTravelActivityActive(serverTime) || !isTraveling(state) || beginTime <= 0) {
        skip('invite-no-trip', '当前没有进行中的宠物旅行，跳过同游邀请');
        return;
    }
    if (invites.inviteOpen !== true || beginTime > serverTime || !deadline || serverTime >= Math.min(deadline, number(state.trip.endTime))) {
        skip('invite-window-closed', '本次旅行的同游邀请窗口已关闭');
        return;
    }
    if (invites.sentAvailable !== true) {
        skip('invite-state-unavailable', '好友邀请名单读取失败，暂不自动邀请');
        return;
    }
    if (invites.alreadyCompanion === true || number(invites.companionCount) > 0) {
        skip('invite-already-companion', '本次旅行已有同行好友，自动邀请等待本趟结束');
        return;
    }
    const targets = selectedInviteUids(automation);
    if (!targets.length) {
        skip('invite-no-target', '尚未选择自动同游账号或好友');
        return;
    }

    const tripKey = String(beginTime);
    // 当前 Worker 仅服务自己的账号；新行程开始后清理旧行程的去重记录。
    for (const key of autoInviteAttempts.keys()) {
        if (!key.startsWith(`${tripKey}:`)) autoInviteAttempts.delete(key);
    }
    let attempted = false;
    for (const candidate of targets) {
        const current = state?.invites || {};
        const now = number(getServerTimeSec?.()) || number(state?.serverTime);
        if (String(number(state?.trip?.beginTime)) !== tripKey || !isTraveling(state)
            || current.sentAvailable !== true || current.inviteOpen !== true
            || now >= Math.min(number(current.inviteDeadline) || beginTime + 3600, number(state?.trip?.endTime))) break;
        const row = current.sent?.find((item: any) => String(item?.uid) === candidate);
        const companion = current.companions?.some((item: any) => String(item?.uid) === candidate);
        if (!row || row.sent || number(row.state) !== 1 || companion || autoInviteAttempts.has(`${tripKey}:${candidate}`)) continue;
        attempted = true;
        // 结果不确定时也不重发同一行程同一 UID；其他候选仍可继续。
        autoInviteAttempts.add(`${tripKey}:${candidate}`);
        const result = await run('发送同游邀请', 'send-invite', () => sendTravelInvite(candidate));
        if (result) {
            summary.invites++;
            tlog(`已向「${row.nickname || '已选好友'}」发送同游邀请`, 'success', { action: 'send-invite' });
        }
        await pause(STEP_SPACER_MS);
        try { state = await refresh(); }
        catch (error: any) {
            summary.errors++;
            tlog(`发送同游邀请后状态刷新失败: ${error?.message || error}`, 'error', { action: 'invite-refresh' });
            return;
        }
    }
    if (!attempted) {
        skip('invite-no-eligible-target', '邀请窗口内暂无已选且状态可邀请的好友；下轮会重新检查');
    }
}

/** received 的定向 UUID、tripSeq 和倒计时是接邀依据；任何有效收到邀请均优先于单游。 */
function findJoinInvite(_automation: any, state: any, nowSec: number, _food?: any): any | null {
    const invites = state?.invites;
    if (invites?.receivedAvailable !== true) return null;
    return (Array.isArray(invites.received) ? invites.received : []).find((row: any) =>
        isTravelUid(row?.uid) && number(row.state) === 1 && String(row.inviteUuid || row.inviteCode || '').trim()
        && /^[1-9]\d*$/.test(String(row.tripSeq || '')) && number(row.remainingSec) > 0
        && number(row.beginTime) > 0 && number(row.beginTime) <= nowSec && number(row.endTime) > nowSec) || null;
}

/** 指定好友即将归家时留到下轮；未知/疲劳/无有效时刻不推测，回退普通出游。 */
function shouldWaitForFriend(automation: any, state: any, nowSec: number): boolean {
    if (automation?.travel_auto_wait_friend !== true || state?.invites?.sentAvailable !== true) return false;
    const targets = new Set(selectedInviteUids(automation));
    return (state.invites.sent || []).some((row: any) => targets.has(String(row?.uid)) && number(row.state) === 3
        && number(row.beginTime) > 0 && number(row.beginTime) <= nowSec && number(row.endTime) > nowSec
        && number(row.endTime) - nowSec < 3600);
}

async function tryUnlockTravelCard(automation: any, state: any, deps: any, ctx: any): Promise<any> {
    const cardId = String(automation?.travel_auto_unlock_card_id || '').trim();
    const nowSec = number(deps.getServerTimeSec?.()) || number(state?.serverTime);
    if (!cardId || state?.cardBookAvailable !== true || state?.bagAvailable !== true || !isTravelActivityActive(nowSec)) return state;
    const card = (state?.collection?.cards || []).find((row: any) => String(row?.id) === cardId);
    const chips = number(state?.cardChip?.count);
    if (!card || card.owned !== false || card.canExchange !== true || number(card.cost) <= 0 || chips < number(card.cost)) return state;
    const key = cardId;
    if (cardUnlockAttempts.has(key)) return state;
    // Mark before request: a timeout/rejected connection may have reached the server, so never auto-retry a potentially charged unlock.
    cardUnlockAttempts.add(key);
    const result = await ctx.run('解锁指定旅行明信片', 'unlock-card', () => deps.unlockTravelCard(cardId));
    if (!result) return null;
    ctx.summary.cards++;
    ctx.tlog('已使用碎片解锁「' + (card.name || card.id) + '」', 'success', { action: 'unlock-card' });
    await ctx.pause(STEP_SPACER_MS);
    try { return await ctx.refresh(); }
    catch (error: any) {
        ctx.summary.errors++;
        ctx.tlog(`解锁明信片后刷新失败: ${error?.message || error}`, 'error', { action: 'unlock-refresh' });
        return null;
    }
}

/** 一轮自动化；依赖全部注入，便于单测且不直接绑定 worker。 */
async function runTravelAutomation(automation: any, deps: any): Promise<any> {
    const {
        getTravelActivity,
        getTravelPass,
        claimTravelLetter,
        claimTravelSettle,
        claimTravelPass,
        sendTravelInvite,
        unlockTravelCard,
        getServerTimeSec,
        log,
        sleep: pause = sleep,
    } = deps;

    const todayKey = () => new Date((number(getServerTimeSec?.()) + 8 * 3600) * 1000).toISOString().slice(0, 10);

    const tlog = (message: string, result: string, meta: any = {}) => {
        log('活动', message, { module: 'activity', event: '宠物旅行自动', result, ...meta });
    };
    const skip = (key: string, message: string, meta: any = {}) => {
        const day = todayKey();
        if (skipLogged.get(key) === day) return;
        skipLogged.set(key, day);
        tlog(message, 'skip', { action: key, ...meta });
    };
    const summary: any = { letters: 0, settle: 0, pass: 0, bought: 0, trip: 0, guard: 0, invites: 0, cards: 0, cardRewards: 0, errors: 0 };
    let state: any;
    const enabled = () => isTravelAutomationEnabled(automation, getServerTimeSec())
        && state?.active !== false && (!deps.isCurrent || deps.isCurrent());
    const run = async (title: string, action: string, fn: () => Promise<any>) => {
        if (!enabled()) return null;
        try {
            return await fn();
        } catch (error: any) {
            summary.errors++;
            tlog(`${title}失败: ${error?.message || error}`, 'error', { action });
            return null;
        }
    };

    if (!isTravelAutomationEnabled(automation, getServerTimeSec?.())) {
        skip('disabled', '宠物旅行自动化开关未开启，跳过本轮');
        return { ...summary, skipped: true, reason: 'disabled' };
    }

    try {
        state = await getTravelActivity();
        if (!state || !enabled()) return { ...summary, skipped: true, reason: 'inactive' };
    } catch (error: any) {
        tlog(`旅行状态读取失败: ${error?.message || error}`, 'error', { action: 'read-state' });
        return { skipped: true, reason: 'read-failed', ...summary, errors: 1 };
    }
    const refresh = async () => {
        state = await getTravelActivity();
        if (!state || !enabled()) throw new Error('活动状态或插件配置已变化');
        return state;
    };
    const ctx = { summary, tlog, skip, run, pause, refresh, enabled };

    // 1) 领宠物寄回的信：ClaimLetter 请求固定 {letter_state:1}，一封一领，领完重读。
    if (automation.travel_auto_claim_letter === true) {
        for (let i = 0; i < MAX_LETTER_CLAIMS_PER_TICK; i++) {
            const pending = (state?.letters || []).filter((letter: any) => number(letter?.state) === 1);
            if (!pending.length) {
                if (i === 0) skip('no-letter', '当前没有待领取的宠物来信');
                break;
            }
            const result = await run('领取信件奖励', 'claim-letter', () => claimTravelLetter());
            if (!result) break;
            const rewards = (result.rewards || []).map((item: any) => `${item.id}×${item.count}`).join('、');
            summary.letters++;
            tlog(`已领取宠物来信${rewards ? `，获得 ${rewards}` : ''}`, 'success', { action: 'claim-letter' });
            await pause(STEP_SPACER_MS);
            try { await refresh(); }
            catch (error: any) {
                summary.errors++;
                tlog(`领信后刷新状态失败: ${error?.message || error}，本轮剩余领取留到下一轮`, 'error', { action: 'refresh' });
                return { skipped: true, reason: 'refresh-failed', ...summary };
            }
        }
    }

    // 本轮已经处理过结算（领成功 / 服务端说已领过），后面不再用同一份状态把出发卡死。
    let settleClearedThisTick = false;

    // 2) 领游历结算（游历日记那次旅行的奖励）：服务端按结算单算出 settlePending。
    //    本次旅行还在路上时 settle 是空的，绝不会误发 ClaimSettle。
    if (automation.travel_auto_claim_settle === true) {
        if (state?.settlePending === true || state?.trip?.settlePending === true) {
            const result = await run('领取游历结算', 'claim-settle', () => claimTravelSettle());
            if (result) {
                if (result.alreadyClaimed === true) {
                    tlog('游历结算服务端已领取，刷新状态后继续出发', 'skip', { action: 'settle-already-claimed' });
                } else {
                    summary.settle++;
                    tlog('已领取游历结算（基础 / 随机 / 事件 / 剩余道具奖励）', 'success', { action: 'claim-settle' });
                }
                settleClearedThisTick = true;
                await pause(STEP_SPACER_MS);
                try { await refresh(); }
                catch (error: any) {
                    summary.errors++;
                    tlog(`结算后刷新状态失败: ${error?.message || error}，本轮不再出发`, 'error', { action: 'refresh' });
                    return { skipped: true, reason: 'refresh-failed', ...summary };
                }
            }
        } else {
            skip('no-settle', '当前没有待领取的游历结算');
        }
    }

    // 3) 领川蜀纪行战令：一次 Operate 76 领掉所有可领档位。
    if (automation.travel_auto_claim_pass === true) {
        const pass = await run('读取川蜀纪行战令', 'read-pass', () => getTravelPass());
        if (pass?.active !== false && pass?.claimable?.length) {
            const result = await run('领取川蜀纪行战令', 'claim-pass', () => claimTravelPass());
            if (result) {
                summary.pass++;
                const count = (result.claimed || []).length || (result.rewards || []).length;
                tlog(`已领取川蜀纪行奖励（${count} 份）`, 'success', { action: 'claim-pass' });
                await pause(STEP_SPACER_MS);
            }
        } else if (pass) {
            skip('no-pass', '川蜀纪行当前没有可领取的战令档位');
        }
    }

    // 可选精确卡片解锁不依赖自动出游；不确定响应按唯一尝试记账，防止重扣。
    if (automation.travel_auto_unlock_card_id) state = await tryUnlockTravelCard(automation, state, { ...deps, unlockTravelCard }, ctx);

    if (!state || !enabled()) return { skipped: true, reason: 'state-changed', ...summary };

    // 兑换后使用刷新过的卡册。服务端一次合领所有已达成档位，物品数不等于档位数。
    if (automation.travel_auto_claim_card_rewards === true) {
        const rewards = state.collection?.rewards;
        if (state.cardBookAvailable !== true || !Array.isArray(rewards)) {
            skip('card-book-unavailable', '卡册状态不可用，暂不领取搜集奖励');
        } else if (rewards.some(row => row?.state === 'claimable')) {
            const result = await run('领取卡册搜集奖励', 'claim-card-rewards', () => deps.claimTravelCardRewards());
            if (result && !result.skipped) {
                summary.cardRewards++;
                const items = (result.rewards || []).map((item: any) => `${item.name || item.id}×${item.count}`).join('、');
                tlog(`已领取卡册搜集奖励${items ? `，获得 ${items}` : ''}`, 'success', { action: 'claim-card-rewards' });
                await pause(STEP_SPACER_MS);
            }
        }
    }

    // 自动出游、同游加入共用同一准备/选狗/换岗/PlaceItem 单轮。
    if (automation.travel_auto_start_trip === true) {
        const traveling = isTraveling(state);
        if (traveling) {
            const left = number(state?.trip?.remainingSec);
            skip('traveling', `已有宠物犬在旅行中${left > 0 ? `（剩余 ${Math.ceil(left / 60)} 分钟）` : ''}，跳过本次出发`);
        } else if (!settleClearedThisTick && (state?.settlePending === true || state?.trip?.settlePending === true)) {
            skip('settle-pending', '游历结算待领取，先结算再出发');
        } else {
            try { await refresh(); }
            catch (error: any) {
                summary.errors++;
                tlog(`出发前刷新状态失败: ${error?.message || error}`, 'error', { action: 'refresh' });
                return { ...summary, skipped: true, reason: 'refresh-failed' };
            }
            if (isTraveling(state)) {
                skip('traveling', '出发前复查发现已有宠物犬在旅行中，跳过本次出发');
            } else if (!settleClearedThisTick && (state?.settlePending === true || state?.trip?.settlePending === true)) {
                skip('settle-pending', '出发前复查发现游历结算待领取，先结算再出发');
            } else if (state) {
                await startTrip(automation, deps, state, { ...ctx, settleClearedThisTick });
            }
        }
    }

    if (automation.travel_auto_invite === true || automation.travel_auto_wait_friend === true) {
        let canInvite = summary.joined !== true;
        if (summary.trip > 0 && canInvite) {
            // 新出发后必须回读成功，确认本趟 begin/end、名单与窗口；失败绝不沿用旧快照。
            try { await refresh(); }
            catch (error: any) {
                canInvite = false;
                summary.errors++;
                tlog(`出发后读取邀请状态失败: ${error?.message || error}，本轮暂不邀请`, 'error', { action: 'invite-refresh' });
            }
        }
        if (canInvite && isTravelActivityActive(number(getServerTimeSec?.()) || number(state?.serverTime))) {
            await sendWindowInvite(automation, state, {
                sendTravelInvite, getServerTimeSec, tlog, skip, run, pause, refresh,
                summary,
            });
        }
    }

    tlog(`宠物旅行自动化本轮结束：领信 ${summary.letters}、结算 ${summary.settle}、战令 ${summary.pass}、购买 ${summary.bought}、出发 ${summary.trip}、邀请 ${summary.invites}、换岗 ${summary.guard}、解锁 ${summary.cards}、搜集领奖 ${summary.cardRewards}、异常 ${summary.errors}`,
        summary.errors ? 'error' : 'ok', summary);
    return { skipped: false, ...summary };
}

/** 单游和同游只提交一次出发。看护犬出游之前必须确认替补已经上岗。 */
async function startTrip(automation: any, deps: any, initialState: any, ctx: any): Promise<void> {
    const { summary, tlog, skip, run, pause, refresh, enabled } = ctx;
    let state = initialState;
    const ready = () => enabled() && !isTraveling(state) && state.guardAvailable !== false
        && (ctx.settleClearedThisTick || (!state.settlePending && !state.trip?.settlePending));
    if (!ready()) return;
    const strategy = automation.travel_auto_strategy || 'smart';
    const invite = () => findJoinInvite(automation, state, deps.getServerTimeSec());
    let join = invite();
    if (!join && shouldWaitForFriend(automation, state, deps.getServerTimeSec())) {
        summary.waitingFriend = true;
        skip('wait-friend', '指定好友将在一小时内归家，本轮等待下次检查');
        return;
    }
    const allowSwap = strategy !== 'idle' && automation.travel_auto_guard_swap === true && state.guardAvailable === true;
    const ranked = rankTravelDogs(state.dogs);
    let dog = selectTravelDog(ranked, strategy, lastTravelDogId, !!join, allowSwap);
    let replacement: any;
    if (dog?.guarding) {
        replacement = ranked.filter(row => canGuardForSwap(row, dog.id))
            .sort((a, b) => number(b.rarity) - number(a.rarity))[0];
        if (!replacement) dog = selectTravelDog(ranked, strategy, lastTravelDogId, !!join);
    }
    if (!dog) {
        const resting = ranked.find(row => number(row.restRemainingSec) > 0);
        skip('no-dog', resting ? `没有可出游的宠物犬（休息剩余 ${Math.ceil(resting.restRemainingSec / 60)} 分钟）` : '没有可出游或可安全换岗的宠物犬');
        return;
    }
    const food = join ? null : pickTravelFood(state, automation, dog);
    if (!join && !food) {
        skip('no-food', '没有符合出游犬品质且可用的旅行食物，跳过出发');
        return;
    }
    const findDog = (id: string) => state.dogs?.find((row: any) => String(row.id) === String(id));
    const stocked = () => state.foods?.some((row: any) => row.id === food.id && row.unlocked && number(row.owned) > 0);
    // 换岗期间可以改为接受新邀请。已选的邀请失效时停止，避免改成消耗行囊的单游。
    const confirmDeparture = () => {
        const current = invite();
        if (!join) join = current;
        if (!join) return stocked();
        return current?.uid === join.uid && String(current?.inviteUuid || current?.inviteCode || '') === String(join.inviteUuid || join.inviteCode || '');
    };
    async function reread() {
        await pause(STEP_SPACER_MS);
        try { state = await refresh(); return true; }
        catch (error: any) {
            summary.errors++;
            tlog(`出游准备状态读取失败：${error?.message || error}`, 'error', { action: 'refresh' });
            return false;
        }
    }
    if (food && number(food.owned) <= 0) {
        const bought = await run(`购买「${food.name || food.id}」`, 'buy-food', () => deps.buyTravelFood(food.shop.goodsId, 1));
        if (!bought) return;
        summary.bought++;
        if (!await reread() || !ready()) return;
        join = invite();
        if (!join && !stocked()) {
            summary.errors++;
            tlog('购买后旅行食物库存未确认，本轮停止', 'error', { action: 'buy-food' });
            return;
        }
    }
    if (!confirmDeparture()) return;
    if (dog.guarding && replacement) {
        const currentDog = findDog(dog.id);
        if (String(state.guardDogId) !== dog.id || !currentDog?.guarding || !canTravel({ ...currentDog, guarding: false })
            || !canGuardForSwap(findDog(replacement.id), dog.id)) return;
        const restoreIfVacant = async () => {
            if (!ready() || !state.guardAvailable || state.guardDogId !== '' || !canGuardForSwap(findDog(dog.id), '')) return;
            const restored = await run('恢复原看护宠物', 'restore-guard', () => deps.deployTravelDog(dog.id));
            if (restored) tlog('已恢复原看护宠物', 'success', { action: 'restore-guard' });
        };
        const withdrawn = await run('收回待出游宠物犬的守护', 'withdraw-guard', () => deps.withdrawTravelDog());
        if (!await reread()) return;
        if (!withdrawn || !ready() || !state.guardAvailable || state.guardDogId !== '' || !canTravel(findDog(dog.id))
            || !canGuardForSwap(findDog(replacement.id), dog.id) || !confirmDeparture()) {
            await restoreIfVacant();
            return;
        }
        const deployed = await run('启用换岗替补宠物', 'deploy-guard', () => deps.deployTravelDog(replacement.id));
        if (!await reread()) return;
        if (!deployed || !state.guardAvailable || String(state.guardDogId) !== String(replacement.id)) {
            await restoreIfVacant();
            tlog('未确认替补上岗，已停止出发', 'error', { action: 'deploy-guard' });
            return;
        }
        summary.guard++;
        tlog(`已由「${replacement.name}」接替看护`, 'success', { action: 'deploy-guard' });
    }
    // 没有确认出发时不重复提交，也不撤下已经确认在岗的替补。
    if (!ready() || !canTravel(findDog(dog.id)) || !confirmDeparture()) return;
    if (!join && shouldWaitForFriend(automation, state, deps.getServerTimeSec())) return;
    const toy = join || automation.travel_auto_take_toy === false ? null : pickTravelToy(state, dog);
    const input = join
        ? { dogId: dog.id, companionUid: join.uid, inviteUuid: join.inviteUuid || join.inviteCode }
        : { dogId: dog.id, foodId: food.id, foodCount: 1, toyId: toy?.id || '', toyCount: toy ? 1 : 0 };
    const trip = await run(join ? '加入同游行程' : '自动出发', join ? 'join-trip' : 'place-item', () => deps.placeTravelItem(input));
    if (!trip) return;
    summary.trip++;
    summary.joined = !!join;
    lastTravelDogId = String(dog.id);
    if (join) {
        tlog(`「${dog.name}」已结伴出发`, 'success', { action: 'join-trip', dogId: dog.id });
    } else {
        tlog(`「${dog.name}」已单独出发，携带「${food.name}」${toy ? `和「${toy.name}」` : ''}`,
            'success', { action: 'place-item', dogId: dog.id, foodId: food.id, toyId: toy?.id || '' });
    }
}

let lastIntervalMs = 0;

/** 进入锁后再取配置。热更新、停机或过期时，已在执行的一轮也必须停止后续写操作。 */
async function runTravelTick(scheduler: any, isReady: () => boolean): Promise<void> {
    const { log, getServerTimeSec } = require('../utils/utils');
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const service = require('./activity-center');
    if (!isReady() || !isTravelAutomationEnabled(getAutomation())) {
        scheduler.clear('travel_initial');
        scheduler.clear('travel_interval');
        lastIntervalMs = 0;
        return;
    }
    await runExclusiveAutomationTask('travel', async () => {
        if (!isReady()) return;
        const settings = () => travelPluginConfig(getAutomation(), getServerTimeSec());
        const config = settings();
        const version = JSON.stringify(config);
        try {
            await runTravelAutomation(config, {
                getTravelActivity: () => service.getTravelActivity(),
                getTravelPass: () => service.getTravelPass(),
                claimTravelLetter: () => service.claimTravelLetter(),
                claimTravelSettle: () => service.claimTravelSettle(),
                claimTravelPass: () => service.claimTravelPass(),
                claimTravelCardRewards: () => service.claimTravelCardRewards(undefined),
                buyTravelFood: (goodsId: unknown, count: unknown) => service.buyTravelFood(undefined, goodsId, count),
                placeTravelItem: (input: any) => service.placeTravelItem(undefined, input),
                withdrawTravelDog: () => service.withdrawTravelDog(),
                deployTravelDog: (dogId: unknown) => service.deployTravelDog(undefined, dogId),
                sendTravelInvite: (uid: unknown) => service.sendTravelInvite(undefined, uid),
                unlockTravelCard: (cardId: unknown) => service.unlockTravelCard(undefined, cardId),
                isCurrent: () => isReady() && JSON.stringify(settings()) === version,
                getServerTimeSec,
                log,
            });
        } catch (error: any) {
            log('活动', '宠物旅行自动化本轮异常: ' + (error?.message || error), {
                module: 'activity', event: '宠物旅行自动', result: 'error',
            });
        }
    });
}

function startTravelTimer(scheduler: any, isReady: () => boolean): void {
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    if (!isTravelAutomationEnabled(getAutomation())) {
        scheduler.clear('travel_initial');
        scheduler.clear('travel_interval');
        lastIntervalMs = 0;
        return;
    }
    if (typeof scheduler.has === 'function' && scheduler.has('travel_interval') && lastIntervalMs === TRAVEL_CHECK_INTERVAL_MS) return;
    scheduler.clear('travel_initial');
    scheduler.clear('travel_interval');
    lastIntervalMs = TRAVEL_CHECK_INTERVAL_MS;
    scheduler.setTimeoutTask('travel_initial', TRAVEL_INITIAL_DELAY_MS, () => {
        runTravelTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('travel_interval', TRAVEL_CHECK_INTERVAL_MS, () => {
        runTravelTick(scheduler, isReady).catch(() => null);
    }, { phaseMs: TRAVEL_CHECK_PHASE_MS });
}

function resetTravelAutomationState(): void {
    autoInviteAttempts.clear();
    skipLogged.clear();
    cardUnlockAttempts.clear();
    lastTravelDogId = '';
}

module.exports = {
    runTravelAutomation,
    resetTravelAutomationState,
    selectTravelDog,
    canGuardForSwap,
    findJoinInvite,
    shouldWaitForFriend,
    startTravelTimer,
    isTravelAutomationEnabled,
    rankTravelDogs,
    canTravel,
    canGuard,
    pickTravelFood,
    pickTravelToy,
    isTraveling,
    TRAVEL_AUTOMATION_KEYS,
    TRAVEL_CHECK_INTERVAL_MS,
    TRAVEL_CHECK_PHASE_MS,
    TRAVEL_INITIAL_DELAY_MS,
    TRAVEL_ACTIVITY_BEGIN_SEC,
    TRAVEL_ACTIVITY_END_SEC,
    CURRENCY_SWITCH,
};
