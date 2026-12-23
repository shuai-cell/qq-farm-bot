export {};

/**
 * 牧场每日礼包与任务的自动领取。
 * 由 Worker 现有的每日例程触发，不另开定时器；
 * 写入沿用牧场服务的报价 → 确认流程（账号队列、资源锁、回包核对），结果未知时当日不再重发。
 */

const { isUnlocked } = require('./transport');
const { prepareAction, operate } = require('./actions');
const dailyBenefit = require('./daily-benefit');
const { getSystemDateKey, log } = require('../../utils/utils');
const { getAutomation } = require('../../models/store');
const gameDate = () => getSystemDateKey();

/** 失败后的重试间隔；每日任务完成进度随时变化，按较长间隔复查可领奖励，避免频繁切换场景。 */
const RETRY_MS = 10 * 60 * 1000;
const taskCheckMs = () => getAutomation().ranch_check_minutes * 60 * 1000;

interface RoutineState {
    dateKey: string;
    doneToday: boolean;
    lastAt: number;
    nextCheckAt: number;
    result: string;
    lastError: string;
}

function emptyState(): RoutineState {
    return { dateKey: gameDate(), doneToday: false, lastAt: 0, nextCheckAt: 0, result: '', lastError: '' };
}

let tasks: RoutineState = emptyState();
let benefit: RoutineState = emptyState();

function today(state: RoutineState): RoutineState {
    return state.dateKey === gameDate() ? state : emptyState();
}

function rewardText(rewards: any[]): string {
    return (rewards || []).map((item: any) => `${item.name} ×${item.count}`).join('、');
}

/** 回包无法确认时不自动重发，当日停止，等待人工刷新核对。 */
function isUnknown(error: any): boolean {
    return error?.outcomeUnknown === true || ['RANCH_RESULT_UNKNOWN', 'PENDING_CONFIRMATION'].includes(error?.code);
}

/**
 * 牧场成长任务里由客户端上报进度完成的任务直接调用上报接口。
 */
async function reportProgressTasks(): Promise<void> {
    const quote = await prepareAction('reportEntry', { entry: 'friends' });
    if (quote.skipped) return;
    const outcome = await operate('reportEntry', { entry: 'friends', expected: quote.expected });
    if (outcome.status === 'confirmed')
        log('牧场', `牧场成长任务进度已上报 ${quote.count} 项`, { module: 'ranch', event: 'ranch_task_report', result: 'ok', count: quote.count });
}

async function claimTasks(): Promise<void> {
    tasks = today(tasks);
    if (!isUnlocked()) {
        tasks = { ...tasks, doneToday: true, result: 'locked', lastError: '' };
        return;
    }
    const now = Date.now();
    try {
        try {
            await reportProgressTasks();
        } catch (error: any) {
            log('牧场', `牧场成长任务进度上报失败：${String(error?.message || error)}`, { module: 'ranch', event: 'ranch_task_report', result: 'error' });
        }
        const quote = await prepareAction('claimTasks', { all: true });
        if (quote.skipped) {
            // 本次已经完整读取任务列表但没有可领取项。不要把它当成当天完成，
            // 因为好友互动/进度上报可能在稍后使任务变为可领取；按配置间隔复查。
            tasks = { ...tasks, nextCheckAt: now + taskCheckMs(), result: 'none', lastError: '' };
            return;
        }
        const outcome = await operate('claimTasks', { all: true, expected: quote.expected });
        const completed = Number(outcome.completed ?? quote.count);
        // 领取成功后再做一次只读确认：只有服务端已没有任何可领取任务时，
        // 才结束当天例程；否则保留轮询，避免漏掉随后完成的任务。
        let noRemaining = false;
        try { noRemaining = (await prepareAction('claimTasks', { all: true })).skipped === true; } catch { /* 保留后续重查 */ }
        tasks = { ...tasks, doneToday: noRemaining, lastAt: Date.now(), nextCheckAt: noRemaining ? 0 : Date.now() + taskCheckMs(), result: 'ok', lastError: '' };
        log('牧场', `领取牧场任务奖励 ${completed} 项：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_task_claim', result: 'ok' });
    } catch (error: any) {
        const unknown = isUnknown(error);
        tasks = { ...tasks, doneToday: unknown, lastAt: now, nextCheckAt: unknown ? 0 : now + RETRY_MS, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `牧场任务奖励领取失败：${tasks.lastError}`, { module: 'ranch', event: 'ranch_task_claim', result: 'error' });
    }
}

async function claimBenefit(): Promise<void> {
    benefit = today(benefit);
    const now = Date.now();
    try {
        const outcome = await dailyBenefit.claim();
        benefit = { ...benefit, doneToday: !!outcome.claimed, lastAt: outcome.claimed && !outcome.skipped ? now : 0,
            nextCheckAt: outcome.claimed ? 0 : now + RETRY_MS, result: outcome.claimed ? 'ok' : 'none', lastError: '' };
        if (!outcome.skipped) log('牧场', `每日福利已领取：${rewardText(outcome.rewards)}`, { module: 'ranch', event: 'ranch_daily_benefit', result: 'ok' });
    } catch (error: any) {
        const unknown = isUnknown(error);
        benefit = { ...benefit, doneToday: unknown, lastAt: now, nextCheckAt: unknown ? 0 : now + RETRY_MS, result: 'error', lastError: String(error?.message || error) };
        log('牧场', `每日福利领取失败：${benefit.lastError}`, { module: 'ranch', event: 'ranch_daily_benefit', result: 'error' });
    }
}

function getBenefitRoutineState(): { doneToday: boolean, nextCheckAt: number } {
    benefit = today(benefit);
    return { doneToday: benefit.doneToday || !isUnlocked() || !!dailyBenefit.getCachedState()?.claimed, nextCheckAt: benefit.nextCheckAt };
}

function getTaskRoutineState(): { doneToday: boolean, nextCheckAt: number } {
    tasks = today(tasks);
    return { doneToday: tasks.doneToday || !isUnlocked(), nextCheckAt: tasks.nextCheckAt };
}

/** 每日礼包页的牧场部分：键名与农场一致，前端用同一套格子展示。 */
function getOverview(taskEnabled: boolean, benefitEnabled = true): any {
    tasks = today(tasks);
    benefit = today(benefit);
    const unlocked = isUnlocked();
    return {
        unlocked,
        gifts: [
            { key: 'mall_free_gifts', label: '每日福利', enabled: benefitEnabled, doneToday: !!dailyBenefit.getCachedState()?.claimed || benefit.doneToday && benefit.result !== 'error', lastAt: benefit.lastAt, result: ['error', 'none'].includes(benefit.result) ? benefit.result : '', lastError: benefit.lastError },
            { key: 'task_claim', label: '每日任务', enabled: taskEnabled, lastAt: tasks.lastAt, result: tasks.result === 'error' ? 'error' : '', lastError: tasks.lastError },
        ],
    };
}

function markTasksChanged(): void {
    tasks = today(tasks);
    if (tasks.result !== 'error') tasks.nextCheckAt = 0;
}

module.exports = { claimTasks, claimBenefit, getBenefitRoutineState, getTaskRoutineState, getOverview, markTasksChanged };
