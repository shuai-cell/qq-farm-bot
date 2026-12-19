import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

/** 川蜀纪行 · 宠物旅行（活动 2026122501）。 */
export function mountTravelActivityRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/travel', 'getTravelActivity');
    mountGet('/api/activity-center/travel/map', 'getTravelMap');
    app.post('/api/activity-center/travel/reminders/view', withAccount((id, req) => (
        ctx.provider.markTravelRedDots(id, req.body?.section)
    )));
    mountGet('/api/activity-center/travel/diaries', 'getTravelDiaries');
    mountGet('/api/activity-center/travel/pass', 'getTravelPass');
    app.get('/api/activity-center/travel/card/holders', withAccount((accountId: string, req: Request) => (
        ctx.provider.getTravelCardHolders(accountId, req.query?.cardId)
    )));
    app.get('/api/activity-center/travel/card/inbox', withAccount((accountId: string) => (
        ctx.provider.getTravelCardInbox(accountId)
    )));
    app.post('/api/activity-center/travel/card/claim', withAccount((accountId: string, req: Request) => (
        ctx.provider.claimTravelCardGift(accountId, req.body?.giftId)
    )));
    app.post('/api/activity-center/travel/card/clear-new', withAccount((accountId: string, req: Request) => (
        ctx.provider.clearTravelNewCards(accountId, req.body?.cardIds)
    )));
    app.post('/api/activity-center/travel/card/gift', withAccount((accountId: string, req: Request) => (
        ctx.provider.giftTravelCard(accountId, req.body?.targetUid, req.body?.cardId)
    )));
    app.post('/api/activity-center/travel/card/request', withAccount((accountId: string, req: Request) => (
        ctx.provider.requestTravelCard(accountId, req.body?.targetUid, req.body?.cardId)
    )));
    app.post('/api/activity-center/travel/card/respond', withAccount((accountId: string, req: Request) => (
        ctx.provider.respondTravelCard(accountId, req.body?.giftId, req.body?.accept)
    )));
    app.post('/api/activity-center/travel/card/rewards/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelCardRewards(accountId)
    )));
    app.post('/api/activity-center/travel/pass/claim', withAccount((accountId: string) => (
        ctx.provider.claimTravelPass(accountId)
    )));
    app.post('/api/activity-center/travel/pass/viewed', withAccount((accountId: string) => (
        ctx.provider.markTravelPassViewed(accountId)
    )));
    app.post('/api/activity-center/travel/place', withAccount((accountId: string, req: Request) => (
        ctx.provider.placeTravelItem(accountId, {
            foodId: req.body?.foodId,
            foodCount: req.body?.foodCount,
            toyId: req.body?.toyId,
            toyCount: req.body?.toyCount,
            dogId: req.body?.dogId,
            companionUid: req.body?.companionUid,
            inviteUuid: req.body?.inviteUuid ?? req.body?.inviteCode,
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
