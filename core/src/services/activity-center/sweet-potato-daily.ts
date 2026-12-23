export {};

const { readJsonFile, writeJsonFileAtomic } = require('../json-db');

/** local-time window inclusive from 00:01 through 00:05. */
function isInClaimWindow(clockMinutes: number): boolean {
    return Number.isInteger(clockMinutes) && clockMinutes >= 1 && clockMinutes <= 5;
}

function minutesUntilNextWindow(clockMinutes: number): number {
    const minute = Number(clockMinutes);
    if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) return 60_000;
    const target = minute < 1 ? 1 : 1441;
    return Math.max(1000, (target - minute) * 60_000);
}

function accountToken(accountId: unknown): string {
    const id = String(accountId || '').trim();
    if (!id) throw new Error('每日领种记录缺少账号 ID');
    return /^\d+$/.test(id) ? id : `id-${Buffer.from(id, 'utf8').toString('hex')}`;
}

function createDailyClaimLedger(filePath: string) {
    function read(): Record<string, any> {
        const value = readJsonFile(filePath, () => ({}));
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    }
    function attempted(accountId: unknown, dateKey: string): boolean {
        return read()[accountToken(accountId)]?.dateKey === dateKey;
    }
    /** Return the persisted result so callers can retry transient/unknown outcomes. */
    function status(accountId: unknown, dateKey: string): string | null {
        const entry = read()[accountToken(accountId)];
        return entry?.dateKey === dateKey && typeof entry.result === 'string' ? entry.result : null;
    }
    function markAttempt(accountId: unknown, dateKey: string, result: string): void {
        const state = read();
        state[accountToken(accountId)] = { dateKey, result, attemptedAt: Date.now() };
        writeJsonFileAtomic(filePath, state);
    }
    return { attempted, status, markAttempt };
}

module.exports = { isInClaimWindow, minutesUntilNextWindow, createDailyClaimLedger };
