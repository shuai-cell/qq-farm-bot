export {};

const SNOW_SHARE_ID = 31;
const SNOW_SHARE_DOC_ID = 2002;
const SNOW_SHARE_SCENE_ID = '10002';

function parseSnowShareLink(input: unknown): any {
    const invalid = (): never => { throw new Error('分享链接无效，请提供包含 uid、openid、share_source、doc_id、share_key、swt 的雪乡原始分享参数'); };
    if (typeof input !== 'string' || input.length > 4096 || /[\s\\]/.test(input)) return invalid();
    let params: URLSearchParams;
    try {
        if (input.startsWith('?')) params = new URLSearchParams(input.slice(1));
        else {
            const url = new URL(input);
            if (url.protocol !== 'https:' || url.username || url.password || url.port
                || !/(?:^|\.)(?:qq\.com|url\.cn)$/.test(url.hostname)
                || /(?:^|\.)nqf\.qq\.com$/.test(url.hostname)) return invalid();
            params = url.searchParams;
        }
    } catch { return invalid(); }
    const value = (name: string): string => {
        if (params.getAll(name).length !== 1) return invalid();
        return params.get(name) || '';
    };
    if (['code', 'token', 'access_token', 'skey', 'p_skey', 'ticket'].some(name => params.has(name))) return invalid();
    const sharerId = value('uid');
    const sharerOpenId = value('openid');
    const shareKey = value('share_key');
    if (!/^[1-9]\d{0,18}$/.test(sharerId) || BigInt(sharerId) > 9223372036854775807n
        || !sharerOpenId || !shareKey || /[\s\x00-\x1f\x7f]/.test(sharerOpenId + shareKey)
        || value('share_source') !== String(SNOW_SHARE_ID)
        || value('doc_id') !== String(SNOW_SHARE_DOC_ID) || value('swt') !== '1') return invalid();
    return { sharerId, sharerOpenId, shareKey, shareId: SNOW_SHARE_ID, docId: SNOW_SHARE_DOC_ID, gameSceneId: 1, sceneId: SNOW_SHARE_SCENE_ID };
}

module.exports = { parseSnowShareLink, SNOW_SHARE_ID, SNOW_SHARE_DOC_ID, SNOW_SHARE_SCENE_ID };
