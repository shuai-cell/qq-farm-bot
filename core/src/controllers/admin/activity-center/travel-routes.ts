import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

/** 川蜀纪行 · 宠物旅行（活动 2026122501）。 */
export function mountTravelActivityRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/travel', 'getTravelActivity');
    mountGet('/api/activity-center/travel/map', 'getTravelMap');
    mountGet('/api/activity-center/travel/diaries', 'getTravelDiaries');
    mountGet('/api/activity-center/travel/pass', 'getTravelPass');
    app.get('/api/activity-center/travel/card/holders', withAccount((accountId: string, req: Request) => (
        ctx.provider.getTravelCardHolders(accountId, req.query?.cardId)
    )));
    app.post('/api/activity-center/travel/pass/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelPass(accountId)
    )));
    app.post('/api/activity-center/travel/place', withAccount((accountId: string, req: Request) => (
        ctx.provider.placeTravelItem(accountId, {
            foodId: req.body?.foodId,
            foodCount: req.body?.foodCount,
            toyId: req.body?.toyId,
            toyCount: req.body?.toyCount,
            dogId: req.body?.dogId,
            companionUid: req.body?.companionUid,
            inviteCode: req.body?.inviteCode,
        })
    )));
    app.post('/api/activity-center/travel/invite/send', withAccount((accountId: string, req: Request) => (
        ctx.provider.sendTravelInvite(accountId, req.body?.uid)
    )));
    app.post('/api/activity-center/travel/initial/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelInitialItem(accountId)
    )));
    app.post('/api/activity-center/travel/letter/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelLetter(accountId)
    )));
    app.post('/api/activity-center/travel/settle/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelSettle(accountId)
    )));
    app.post('/api/activity-center/travel/food/buy', withAccount((accountId: string, req: Request) => (
        ctx.provider.buyTravelFood(accountId, req.body?.goodsId, req.body?.count)
    )));
    app.post('/api/activity-center/travel/dog/withdraw', withAccount((accountId: string) => (
        ctx.provider.withdrawTravelDog(accountId)
    )));
    app.post('/api/activity-center/travel/dog/deploy', withAccount((accountId: string, req: Request) => (
        ctx.provider.deployTravelDog(accountId, req.body?.dogId)
    )));
    app.post('/api/activity-center/travel/card/unlock', withAccount((accountId: string, req: Request) => (
        ctx.provider.unlockTravelCard(accountId, req.body?.cardId)
    )));
}
