export {};

const { parseSnowShareLink } = require('../services/snow-share-link');

const START_MS = Date.parse('2026-12-24T10:00:00+08:00');
const END_MS = Date.parse('2027-01-11T00:00:00+08:00');
const defaults = { enabled: false, helperAccountId: '', start: '09:00', end: '12:00', url: '' };
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

interface SnowShareOptions {
    getAccounts: () => any;
    callWorkerApi: (accountId: string, method: string, ...args: any[]) => Promise<any>;
    isOnline: (accountId: string) => boolean;
    canUseOwner: (ownerId: string) => boolean;
    read: () => any;
    write: (data: any) => void;
    scheduler: any;
    log: (tag: string, message: string, extra?: any) => void;
    now?: () => number;
    wait?: (delay: number) => Promise<void>;
}

function createSnowShareAutomation(options: SnowShareOptions): any {
    const now = options.now || Date.now;
    const wait = options.wait || ((delay: number) => new Promise<void>(resolve => setTimeout(resolve, delay)));
    let records: Record<string, any> | null = null;
    let stopped = false;
    const running = new Map<string, Promise<any>>();
    const busyHelpers = new Set<string>();

    function load(): Record<string, any> {
        if (records) return records;
        const data = options.read();
        if (!data || data.version !== 1 || !data.accounts || typeof data.accounts !== 'object' || Array.isArray(data.accounts)) {
            throw new Error('雪乡分享配置文件损坏，未覆盖原有数据');
        }
        for (const record of Object.values(data.accounts) as any[]) {
            const config = record?.config;
            const last = record?.lastAttempt;
            if (!config || typeof config.enabled !== 'boolean' || typeof config.helperAccountId !== 'string' || typeof config.url !== 'string'
                || !timePattern.test(config.start) || !timePattern.test(config.end) || config.start >= config.end
                || (last && (typeof last.day !== 'string' || typeof last.attempted !== 'boolean' || typeof last.status !== 'string' || typeof last.message !== 'string'))) {
                throw new Error('雪乡分享配置文件损坏，未覆盖原有数据');
            }
        }
        records = data.accounts;
        return records!;
    }

    function update(accountId: string, record: any): void {
        const next = { ...load(), [accountId]: record };
        options.write({ version: 1, accounts: next });
        records = next;
    }

    function accounts(): any[] {
        return options.getAccounts().accounts || [];
    }

    function owned(accountId: string): any {
        const account = accounts().find(item => String(item.id) === accountId);
        if (!account?.ownerId || !options.canUseOwner(String(account.ownerId))) throw new Error('账号不存在或无权执行雪乡分享');
        return account;
    }

    function pair(accountId: string, config: any): any {
        const account = owned(accountId);
        const helper = owned(String(config.helperAccountId));
        if (accountId === String(helper.id) || account.ownerId !== helper.ownerId) throw new Error('请选择同一用户下不同于 A 的 B 账号');
        if ((account.platform || 'qq') !== 'qq' || (helper.platform || 'qq') !== 'qq') throw new Error('A、B 均须为 QQ 账号');
        return helper;
    }

    function expire(): void {
        if (now() < END_MS) return;
        for (const [accountId, record] of Object.entries(load())) {
            if (record?.config?.enabled) update(accountId, { ...record, config: { ...record.config, enabled: false } });
        }
        options.scheduler.clear('daily');
    }

    function get(accountId: string): any {
        owned(accountId);
        expire();
        const record = load()[accountId] || {};
        const config = { ...defaults, ...record.config };
        return { config: { enabled: config.enabled, helperAccountId: config.helperAccountId, start: config.start, end: config.end, hasLink: !!config.url }, lastAttempt: record.lastAttempt || null, running: running.has(accountId) };
    }

    function save(accountId: string, input: any): any {
        owned(accountId);
        expire();
        const previous = load()[accountId] || {};
        if (running.has(accountId) && input?.enabled !== false) throw new Error('雪乡分享执行中，仅允许关闭任务');
        if (!input || typeof input.enabled !== 'boolean' || typeof input.helperAccountId !== 'string') throw new Error('雪乡分享配置格式无效');
        if (typeof input.start !== 'string' || typeof input.end !== 'string' || !timePattern.test(input.start) || !timePattern.test(input.end) || input.start >= input.end) throw new Error('请设置同一天内有效的开始、结束时间');
        const config = { enabled: input.enabled, helperAccountId: input.helperAccountId, start: input.start, end: input.end, url: previous.config?.url || '' };
        if (input.url !== undefined && typeof input.url !== 'string') throw new Error('分享链接格式无效');
        if (input.url) { parseSnowShareLink(input.url); config.url = input.url; }
        if (input.clearLink === true) config.url = '';
        if (config.enabled) {
            if (now() < START_MS || now() >= END_MS) throw new Error('雪乡活动当前不在有效期内');
            pair(accountId, config);
            parseSnowShareLink(config.url);
        }
        update(accountId, { ...previous, config });
        return get(accountId);
    }

    function clock(): { day: string; time: string } {
        const value = new Date(now() + 8 * 3600000).toISOString();
        return { day: value.slice(0, 10), time: value.slice(11, 16) };
    }

    function recordResult(accountId: string, day: string, status: string, message: string, attempted: boolean): any {
        const current = load()[accountId] || {};
        attempted = attempted || (current.lastAttempt?.day === day && current.lastAttempt.attempted === true);
        if (status === 'blocked' && attempted) {
            status = 'unconfirmed';
            message = '今日已发起分享或点击，当前状态未确认；今日不自动重发';
        }
        update(accountId, { ...current, lastAttempt: { day, status, message, attempted, updatedAt: now() } });
        if (['confirmed', 'claimed', 'unconfirmed', 'failed'].includes(status)) {
            options.log('雪乡分享', message, { accountId, module: 'snow-share', result: status });
        }
        return get(accountId);
    }

    async function execute(accountId: string, scheduled: boolean): Promise<any> {
        expire();
        const config = load()[accountId]?.config;
        owned(accountId);
        if (stopped || !config?.enabled || now() < START_MS || now() >= END_MS) return get(accountId);
        const { day, time } = clock();
        if (scheduled && (time < config.start || time >= config.end)) return get(accountId);
        const windowEnd = scheduled ? Date.parse(`${day}T${config.end}:00+08:00`) : Date.parse(`${day}T00:00:00+08:00`) + 86400000;
        const deadline = (): number => Math.min(now() + 10000, END_MS, windowEnd);
        let helperId = '';
        let helperReserved = false;
        let attempted = false;
        const current = (): void => {
            if (stopped || load()[accountId]?.config !== config || !config.enabled || now() < START_MS || now() >= END_MS || clock().day !== day || now() >= windowEnd) {
                throw new Error('雪乡分享已取消或活动已结束');
            }
            pair(accountId, config);
            if (!options.isOnline(accountId) || !options.isOnline(helperId)) throw new Error('A 或 B 账号未连接');
        };
        try {
            helperId = String(pair(accountId, config).id);
            parseSnowShareLink(config.url);
            if (busyHelpers.has(helperId)) return get(accountId);
            busyHelpers.add(helperId);
            helperReserved = true;
            current();
            const state = await options.callWorkerApi(accountId, 'getSnowShareState', true);
            current();
            if (state?.status === 'claimable' || state?.status === 'claimed') {
                const status = state.status === 'claimable' ? 'confirmed' : 'claimed';
                if (load()[accountId]?.lastAttempt?.day === day && load()[accountId]?.lastAttempt?.status === status) return get(accountId);
                return recordResult(accountId, day, status, status === 'confirmed' ? '商城已确认可领取；请手动领取分享礼' : '今日分享礼已领取', false);
            }
            const previous = load()[accountId]?.lastAttempt;
            if (previous?.day === day && (previous.attempted || ['confirmed', 'claimed'].includes(previous.status))) return get(accountId);
            if (state?.status !== 'waiting_share') return recordResult(accountId, day, 'blocked', '商城状态不明确，未发送分享或点击', false);
            const sharer = await options.callWorkerApi(accountId, 'inspectSnowShareLink', config.url);
            current();
            const helper = await options.callWorkerApi(helperId, 'getSnowShareIdentity');
            if (!sharer?.gid || !helper?.gid || String(sharer.gid) === String(helper.gid)) throw new Error('A、B 必须是不同游戏身份');
            current();
            recordResult(accountId, day, 'sharing', '正在上报雪乡分享', true);
            attempted = true;
            const report = await options.callWorkerApi(accountId, 'reportSnowShare', config.url, deadline());
            current();
            if (!['reported', 'claimable', 'claimed'].includes(report?.status)) throw new Error('分享状态发生变化');
            if (report.status === 'reported') {
                recordResult(accountId, day, 'clicking', '正在由指定 B 账号上报点击', true);
                await options.callWorkerApi(helperId, 'reportSnowShareClick', config.url, String(helper.gid), deadline());
            }
            for (let attempt = 0; attempt < 3; attempt++) {
                if (attempt) await wait(1500);
                current();
                const after = await options.callWorkerApi(accountId, 'getSnowShareState', true);
                current();
                if (after?.status === 'claimable' || after?.status === 'claimed') {
                    return recordResult(accountId, day, after.status === 'claimable' ? 'confirmed' : 'claimed', after.status === 'claimable' ? '商城已确认可领取；请手动领取分享礼' : '今日分享礼已领取', true);
                }
            }
            return recordResult(accountId, day, 'unconfirmed', '点击已上报，但商城尚未确认资格；今日不自动重发，请核对链接或服务端限制', true);
        } catch {
            if (!load()[accountId]) throw new Error('雪乡分享任务不存在');
            return recordResult(accountId, day, attempted ? 'unconfirmed' : 'blocked', attempted
                ? '分享或点击结果未确认（可能超时、离线、配置变更或活动结束）；今日不自动重发'
                : '未发送操作：请检查 A/B 在线状态、账号权限及链接是否属于 A', attempted);
        } finally {
            if (helperReserved) busyHelpers.delete(helperId);
        }
    }

    function run(accountId: string, scheduled = false): Promise<any> {
        owned(accountId);
        const existing = running.get(accountId);
        if (existing) return existing;
        const result = Promise.resolve().then(() => execute(accountId, scheduled));
        running.set(accountId, result);
        void result.finally(() => running.delete(accountId)).catch(() => undefined);
        return result;
    }

    function trigger(accountId: string): any {
        owned(accountId);
        void run(accountId).catch(() => options.log('雪乡分享', '雪乡分享执行失败，请检查配置存储', { accountId, result: 'failed' }));
        return get(accountId);
    }

    async function tick(): Promise<void> {
        expire();
        for (const [accountId, record] of Object.entries(load())) {
            if (stopped) break;
            if (record?.config?.enabled) {
                try { await run(accountId, true); }
                catch { options.log('雪乡分享', '雪乡分享任务受阻，请检查账号权限或配置存储', { accountId, result: 'failed' }); }
            }
        }
    }

    function start(): void {
        stopped = false;
        load();
        expire();
        if (now() >= END_MS) return;
        options.scheduler.setIntervalTask('daily', 60000, tick, { preventOverlap: true });
        void tick().catch(() => options.log('雪乡分享', '雪乡分享启动检查失败', { result: 'failed' }));
    }

    function stop(): void {
        stopped = true;
        options.scheduler.clear('daily');
    }

    return { get, save, run, trigger, tick, start, stop };
}

module.exports = { createSnowShareAutomation, SNOW_SHARE_AUTOMATION_START_MS: START_MS, SNOW_SHARE_AUTOMATION_END_MS: END_MS };
