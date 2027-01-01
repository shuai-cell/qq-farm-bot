import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { createAuthRequired, requireAdmin, getAccId, resolveAccId, handleApiError, isGatewayProtocolError } = require('./middleware');
const { normalizeGiftCode } = require('../../services/gift-code');

function mountPluginRoutes(app: Application, ctx: AdminContext): void {
    const auth = createAuthRequired(ctx);
    // Keep one redemption in flight per account across tabs and HTTP clients.
    const redeemingAccounts = new Set<string>();
    const snowShareClaimingAccounts = new Set<string>();

    app.get('/api/plugins/snow-share/automation', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的农场账号' });
        try { return res.json({ ok: true, data: await ctx.provider.getSnowShareAutomation(accountId) }); }
        catch (error: any) { return handleApiError(res, error); }
    });
    app.post('/api/plugins/snow-share/automation', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的农场账号' });
        const input = req.body;
        if (!input || (input.enabled !== false && input.helperAccountId && (!resolveAccId(ctx, input.helperAccountId, (req as any).user) || input.helperAccountId === accountId))) {
            return res.status(400).json({ ok: false, error: '请选择当前用户下不同于 A 的 B 账号' });
        }
        try { return res.json({ ok: true, data: await ctx.provider.saveSnowShareAutomation(accountId, input) }); }
        catch (error: any) { return handleApiError(res, error); }
    });
    app.post('/api/plugins/snow-share/automation/run', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的农场账号' });
        try { return res.json({ ok: true, data: await ctx.provider.runSnowShareAutomation(accountId) }); }
        catch (error: any) { return handleApiError(res, error); }
    });

    if (typeof (app as any).get === 'function') app.get('/api/plugins/snow-share', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的农场账号' });
        try {
            const data = await ctx.provider.getSnowShareState(accountId);
            return res.json({ ok: true, data });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    const claimSnowShare = async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的农场账号' });
        if (snowShareClaimingAccounts.has(accountId)) {
            return res.status(409).json({ ok: false, error: '雪乡分享礼正在领取，请等待当前结果' });
        }
        snowShareClaimingAccounts.add(accountId);
        try {
            const data = await ctx.provider.claimSnowShareGift(accountId);
            return res.json({ ok: true, data });
        } catch (error: any) {
            const message = String(error?.message || '');
            if (error?.outcomeUnknown === true || /API Timeout|Worker exited|会话.*断开|账号.*离线/u.test(message)) {
                return res.json({ ok: true, data: {
                    status: 'unknown',
                    reason: 'claim_outcome_unknown',
                    errorCode: 'SNOW_SHARE_OUTCOME_UNKNOWN',
                } });
            }
            return handleApiError(res, error);
        } finally {
            snowShareClaimingAccounts.delete(accountId);
        }
    };
    if (typeof (app as any).get === 'function') {
        app.post('/api/plugins/snow-share', auth, requireAdmin, claimSnowShare);
        app.post('/api/plugins/snow-share/claim', auth, requireAdmin, claimSnowShare);
    }

    app.post('/api/plugins/gift-code/redeem', auth, requireAdmin, async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的农场账号' });
        let code: string;
        try {
            code = normalizeGiftCode(req.body?.code);
        } catch (error: any) {
            return res.status(400).json({ ok: false, error: error.message });
        }
        if (redeemingAccounts.has(accountId)) {
            return res.status(409).json({ ok: false, error: '当前账号正在兑换口令，请等待邮件确认' });
        }
        redeemingAccounts.add(accountId);
        try {
            const result = await ctx.provider.redeemGiftCode(accountId, code);
            if (!result || !['confirmed', 'unconfirmed'].includes(result.status)) {
                throw new Error('兑换结果格式无效，请核对游戏邮箱');
            }
            const data: any = { status: result.status, code, message: String(result.message || '') };
            if (result.status === 'confirmed') {
                if (!result.mail?.id || !['notification', 'mailbox'].includes(result.confirmationSource)) {
                    throw new Error('兑换邮件证据缺失，请核对游戏邮箱');
                }
                data.mail = {
                    id: String(result.mail.id), title: String(result.mail.title || ''),
                    sentAt: String(result.mail.sentAt || ''),
                };
                data.confirmationSource = result.confirmationSource;
            }
            return res.json({ ok: true, data });
        } catch (error: any) {
            const message = String(error?.message || '');
            if (!isGatewayProtocolError(error)
                && (error?.outcomeUnknown === true || /API Timeout|请求超时|Worker exited|连接已断开|连接已关闭|账号已离线/u.test(message))) {
                return res.json({ ok: true, data: {
                    status: 'unconfirmed', code,
                    message: '兑换请求的最终结果尚未确认，请先核对游戏邮箱，再决定是否重试。',
                } });
            }
            return handleApiError(res, error);
        } finally {
            redeemingAccounts.delete(accountId);
        }
    });
}

module.exports = { mountPluginRoutes };
