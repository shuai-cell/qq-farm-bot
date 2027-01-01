export {};

const { CONFIG } = require('../config/config');
const { getUserState, sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong } = require('../utils/utils');
const { parseSnowShareLink } = require('./snow-share-link');
const { getSnowShareState, isSnowShareActive } = require('./snow-share');

function getSnowShareIdentity(): any {
    const user = getUserState();
    if (CONFIG.platform !== 'qq' || !isSnowShareActive() || !user.gid) throw new Error('雪乡分享需要活动有效期内已登录的 QQ 农场账号');
    return { gid: String(user.gid) };
}

function inspectSnowShareLink(url: unknown): any {
    const link = parseSnowShareLink(url);
    const identity = getSnowShareIdentity();
    if (identity.gid !== link.sharerId || String(getUserState().openId || '') !== link.sharerOpenId) {
        throw new Error('分享链接不属于当前 A 账号');
    }
    return identity;
}

function assertDeadline(deadline: number): void {
    if (!Number.isFinite(deadline) || Date.now() >= deadline) throw new Error('雪乡分享任务已过期，未执行');
}

function dispatchGuard(deadline: number, checkIdentity: () => void): () => Error | null {
    return () => {
        try {
            assertDeadline(deadline);
            checkIdentity();
            return null;
        } catch { return new Error('雪乡分享任务已过期或账号上下文已变化，未发送'); }
    };
}

async function reportSnowShare(url: unknown, deadline: number): Promise<any> {
    assertDeadline(deadline);
    inspectSnowShareLink(url);
    const link = parseSnowShareLink(url);
    const state = await getSnowShareState();
    if (state.status !== 'waiting_share') return state;
    if (Number(state.share?.shareId) !== link.shareId) throw new Error('商城分享配置与保存的链接不一致');
    assertDeadline(deadline);
    const body = types.ReportShareRequest.encode(types.ReportShareRequest.create({ field_1: link.shareId, field_4: link.docId })).finish();
    const reply = await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', body, { beforeSend: dispatchGuard(deadline, () => { inspectSnowShareLink(url); }) });
    types.ReportShareReply.decode(reply.body);
    return { status: 'reported' };
}

async function reportSnowShareClick(url: unknown, expectedGid: string, deadline: number): Promise<any> {
    assertDeadline(deadline);
    const link = parseSnowShareLink(url);
    const identity = getSnowShareIdentity();
    if (identity.gid === link.sharerId || identity.gid !== expectedGid) throw new Error('B 账号身份已变化或与 A 为同一游戏账号');
    if (Number(getUserState().globalSceneId) !== link.gameSceneId) throw new Error('B 账号当前不在农场场景');
    const body = types.ReportArkClickRequest.encode(types.ReportArkClickRequest.create({
        sharer_id: toLong(link.sharerId),
        sharer_open_id: link.sharerOpenId,
        scene_id: link.sceneId,
        share_cfg_id: toLong(link.shareId),
        share_key: link.shareKey,
        game_scene_id: link.gameSceneId,
    })).finish();
    const reply = await sendMsgAsync('gamepb.userpb.UserService', 'ReportArkClick', body, {
        beforeSend: dispatchGuard(deadline, () => {
            const current = getSnowShareIdentity();
            if (current.gid !== expectedGid || Number(getUserState().globalSceneId) !== link.gameSceneId) throw new Error('点击账号上下文已变化');
        }),
    });
    types.ReportArkClickReply.decode(reply.body);
    return { status: 'reported' };
}

module.exports = { getSnowShareIdentity, inspectSnowShareLink, reportSnowShare, reportSnowShareClick };
