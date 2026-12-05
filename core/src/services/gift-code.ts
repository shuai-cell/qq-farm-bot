import type { EventEmitter } from 'node:events';
export {};

interface GiftCodeMail {
    id: string;
    title: string;
    sentAt: string;
}

interface GiftCodeResult {
    status: 'confirmed' | 'unconfirmed';
    code: string;
    message: string;
    mail?: GiftCodeMail;
    confirmationSource?: 'notification' | 'mailbox';
}

interface GiftCodeDependencies {
    events: EventEmitter;
    getMailbox: () => Promise<any>;
    submit: (code: string, onSent: () => void, beforeSend: () => Error | null) => Promise<void>;
    nowSec: () => number;
    nowMs?: () => number;
    notificationWaitMs?: number;
}

/** Preserve case and the entered phrase; only trim surrounding whitespace. */
function normalizeGiftCode(value: unknown): string {
    if (typeof value !== 'string') throw new Error('请输入兑换口令');
    const code = value.trim();
    if (!code) throw new Error('请输入兑换口令');
    if (Buffer.byteLength(code, 'utf8') > 256) throw new Error('兑换口令过长，请检查后重试');
    if (Array.from(code).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
        throw new Error('兑换口令含有无效控制字符');
    }
    return code;
}

/**
 * OP002: an empty successful RPC reply only means the request was accepted.
 * Confirm using a new giftcode_ reward email. The email carries no client_seq,
 * so use the pre-submit ID baseline, actual send time, title and reward marker.
 */
function createGiftCodeRedeemer(deps: GiftCodeDependencies) {
    let busy = false;
    let lastUnconfirmedSentAt: number | null = null;
    const confirmedIds = new Set<string>();
    const waitMs = Math.max(0, deps.notificationWaitMs ?? 6000);

    return async function redeemGiftCode(value: unknown, expiresAt: number = Infinity): Promise<GiftCodeResult> {
        const code = normalizeGiftCode(value);
        const nowMs = deps.nowMs || Date.now;
        const expirationError = () => nowMs() >= expiresAt ? new Error('兑换请求已过期，口令尚未提交，请重新操作') : null;
        const expired = expirationError();
        if (expired) throw expired;
        if (busy) throw new Error('当前账号正在兑换口令，请等待邮件确认');
        // No request/code identifier exists in NewEmailNotify. Avoid overlapping
        // timestamp windows after an uncertain send, especially an early disconnect.
        if (lastUnconfirmedSentAt !== null && deps.nowSec() <= lastUnconfirmedSentAt + 10) {
            const seconds = Math.max(1, Math.ceil(lastUnconfirmedSentAt + 11 - deps.nowSec()));
            throw new Error(`前次兑换结果待确认，本次口令尚未提交。请先核对邮箱，${seconds} 秒后再试`);
        }
        busy = true;
        const existingIds = new Set<string>();
        let sentAtSec: number | null = null;
        let notification: GiftCodeMail | null = null;
        let disconnected = false;
        let wake: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;

        function confirmedMail(email: any): GiftCodeMail | null {
            const id = String(email?.id || '');
            const sentAt = Number(String(email?.sent_at ?? 0));
            if (sentAtSec === null || disconnected || existingIds.has(id) || confirmedIds.has(id)
                || !id.startsWith('giftcode_') || email?.title !== '礼包码奖励'
                || Number(email?.mail_type) !== 1 || email?.has_reward !== true
                || !Number.isFinite(sentAt) || sentAt <= 0
                // Captured mail timestamps precede the send by ~3 seconds.
                || sentAt < sentAtSec - 5 || sentAt > deps.nowSec() + 5) return null;
            return { id, title: email.title, sentAt: new Date(sentAt * 1000).toISOString() };
        }

        function onNewEmail(email: any): void {
            if (sentAtSec === null) {
                if (email?.id) existingIds.add(String(email.id));
                return;
            }
            const mail = confirmedMail(email);
            if (mail) {
                notification = mail;
                wake?.();
            }
        }

        function onDisconnected(): void {
            disconnected = true;
            wake?.();
        }

        function unconfirmed(message: string): GiftCodeResult {
            if (sentAtSec !== null) lastUnconfirmedSentAt = sentAtSec;
            return { status: 'unconfirmed', code, message };
        }

        function success(mail: GiftCodeMail, source: 'notification' | 'mailbox'): GiftCodeResult {
            confirmedIds.add(mail.id);
            if (confirmedIds.size > 200) confirmedIds.delete(confirmedIds.values().next().value!);
            return {
                status: 'confirmed', code,
                message: '兑换成功，已确认新的礼包码奖励邮件。奖励领取状态以游戏邮箱为准。',
                mail, confirmationSource: source,
            };
        }

        // Subscribe before even reading the baseline: notifications received while
        // waiting in the gateway queue must never be assigned to this submission.
        deps.events.on('newEmail', onNewEmail);
        deps.events.on('disconnected', onDisconnected);
        deps.events.on('kickout', onDisconnected);
        try {
            const before = await deps.getMailbox();
            if (!before || !Array.isArray(before.emails)) throw new Error('兑换前邮箱数据格式无效，口令尚未提交');
            for (const email of before.emails) {
                if (email?.id) existingIds.add(String(email.id));
            }
            if (disconnected) throw new Error('账号连接已断开，口令尚未提交');
            const beforeSend = () => expirationError()
                || (disconnected ? new Error('账号连接已断开，口令尚未提交') : null);
            const blocked = beforeSend();
            if (blocked) throw blocked;

            try {
                await deps.submit(code, () => {
                    if (sentAtSec === null) sentAtSec = deps.nowSec();
                }, beforeSend);
            } catch (error: any) {
                // A business error is definitive; transport loss after the send
                // marker is not. Never invite an automatic replay of such a code.
                if (sentAtSec === null || error?.name === 'GatewayError') throw error;
                return unconfirmed('口令可能已提交，但兑换回包因超时或连接中断尚未确认。请先核对游戏邮箱，再决定是否重试。');
            }
            // A notification may have arrived in the same packet batch as the RPC
            // reply. Do not declare success until submit has resolved successfully.
            if (notification) return success(notification, 'notification');

            await new Promise<void>((resolve) => {
                if (notification || disconnected || waitMs === 0) return resolve();
                wake = resolve;
                timer = setTimeout(resolve, waitMs);
            });
            if (timer !== undefined) clearTimeout(timer);
            timer = undefined;
            wake = undefined;
            if (notification) return success(notification, 'notification');

            // Missed pushes can be recovered by a post-submit mailbox read, using
            // precisely the same ID/time/reward checks. Never repeat RedeemGiftCode.
            let mailboxFailed = false;
            if (!disconnected) {
                try {
                    const after = await deps.getMailbox();
                    if (!after || !Array.isArray(after.emails)) throw new Error('邮箱数据格式无效');
                    if (notification) return success(notification, 'notification');
                    for (const email of after.emails) {
                        const mail = confirmedMail(email);
                        if (mail) return success(mail, 'mailbox');
                    }
                } catch {
                    mailboxFailed = true;
                }
            }
            if (notification) return success(notification, 'notification');
            return unconfirmed(disconnected
                ? '兑换请求已受理，但账号连接已断开，奖励邮件尚未确认。请核对游戏邮箱后再决定是否重试。'
                : mailboxFailed
                    ? '兑换请求已受理，但邮箱复查失败，奖励邮件尚未确认。请核对游戏邮箱后再决定是否重试。'
                    : '兑换请求已受理，暂未检测到新的礼包码奖励邮件，兑换结果待确认。请核对游戏邮箱后再决定是否重试。');
        } finally {
            if (timer !== undefined) clearTimeout(timer);
            wake = undefined;
            deps.events.off('newEmail', onNewEmail);
            deps.events.off('disconnected', onDisconnected);
            deps.events.off('kickout', onDisconnected);
            busy = false;
        }
    };
}

let defaultRedeemer: ReturnType<typeof createGiftCodeRedeemer> | undefined;

function redeemGiftCode(value: unknown, expiresAt: number = Infinity): Promise<GiftCodeResult> {
    if (!defaultRedeemer) {
        const { networkEvents, sendMsgAsync } = require('../utils/network');
        const { types } = require('../utils/proto');
        const { getServerTimeSec } = require('../utils/utils');
        const { getEmailList } = require('./email');
        defaultRedeemer = createGiftCodeRedeemer({
            events: networkEvents,
            nowSec: getServerTimeSec,
            getMailbox: () => getEmailList(1, { timeoutMs: 6000 }),
            submit: async (code, onSent, beforeSend) => {
                const body = types.RedeemGiftCodeRequest.encode(types.RedeemGiftCodeRequest.create({ code })).finish();
                const reply = await sendMsgAsync('gamepb.giftcode.GiftCodeService', 'RedeemGiftCode', body, {
                    timeoutMs: 10000, onSent, beforeSend,
                });
                types.RedeemGiftCodeReply.decode(reply.body || Buffer.alloc(0));
            },
        });
    }
    return defaultRedeemer(value, expiresAt);
}

module.exports = { normalizeGiftCode, createGiftCodeRedeemer, redeemGiftCode };
