import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';

const { getAccId, handleApiError } = require('./middleware');

export function mountMailboxRoutes(app: Application, ctx: AdminContext): void {
    const mailbox = (action: 'list' | 'read' | 'claim') => async (req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-store');
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: '请选择当前用户的账号' });
        const writes = action !== 'list';
        const { sceneId, boxType, emailId } = (writes ? req.body : req.query) || {};
        const valid = (value: unknown) => value === 1 || value === 2 || value === '1' || value === '2';
        if (!valid(sceneId) || !valid(boxType)) return res.status(400).json({ ok: false, error: '邮箱场景或箱型无效' });
        if (writes && (typeof emailId !== 'string' || !emailId.trim() || emailId.length > 256)) {
            return res.status(400).json({ ok: false, error: '邮件编号无效' });
        }
        try {
            const data = action === 'read'
                ? await ctx.provider.readMailbox(accountId, Number(boxType), Number(sceneId), emailId)
                : action === 'claim'
                    ? await ctx.provider.claimMailbox(accountId, Number(boxType), Number(sceneId), emailId)
                    : await ctx.provider.getMailbox(accountId, Number(boxType), Number(sceneId));
            res.json({ ok: true, data });
        } catch (error: any) { handleApiError(res, error); }
    };
    app.get('/api/mailbox', mailbox('list'));
    app.post('/api/mailbox/read', mailbox('read'));
    app.post('/api/mailbox/claim', mailbox('claim'));
}
