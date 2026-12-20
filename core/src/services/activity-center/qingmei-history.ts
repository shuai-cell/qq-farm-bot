const { readJsonFileStrict, writeJsonFileAtomic } = require('../json-db');

type BrewEvent = { at: number; automatic: boolean } & (
    { fruit: string } | { gold: string; rounds?: number }
);
interface History {
    totalFruit: string;
    totalGold: string;
    entries: BrewEvent[];
}

// 投料和结算是独立回执。续酿时协议不返回原料数量，不能用估值倒推或关联上一批。
export function createBrewHistory(filePath: string) {
    function read(): History {
        const data = readJsonFileStrict(filePath, () => ({ totalFruit: '0', totalGold: '0', entries: [] }));
        if (!Array.isArray(data?.entries) || !/^\d+$/.test(data.totalFruit) || !/^\d+$/.test(data.totalGold))
            throw new Error('酿造日志格式异常');
        return data;
    }
    function append(entry: BrewEvent) {
        const data = read();
        if ('fruit' in entry) data.totalFruit = String(BigInt(data.totalFruit) + BigInt(entry.fruit));
        else data.totalGold = String(BigInt(data.totalGold) + BigInt(entry.gold));
        data.entries = [entry, ...data.entries].slice(0, 100);
        writeJsonFileAtomic(filePath, data);
    }
    function snapshot() {
        const data = read();
        return {
            ...data,
            entries: data.entries.map(entry => ({
                ...entry,
                message: 'fruit' in entry ? `投入 ${entry.fruit} 个黑布林`
                    : `${entry.rounds ? `${entry.rounds} 轮 · ` : ''}分享出售（1.5 倍）获得 ${entry.gold} 金豆`,
            })),
        };
    }
    return { append, snapshot };
}
