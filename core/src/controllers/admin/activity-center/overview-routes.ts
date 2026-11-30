import type { ActivityRouteContext } from './types';

export function mountActivityOverviewRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/activities', 'getActivityDirectorySnapshot');
    mountGet('/api/activity-center/sweet-potato', 'getSweetPotatoActivity');
    app.post('/api/activity-center/sweet-potato/seed/claim', withAccount(accountId => ctx.provider.claimSweetPotatoSeed(accountId)));
    app.get('/api/activity-center/sweet-potato/shop', withAccount((accountId, req) => {
        const target = req.query.shareToken ?? req.query.shopGid;
        const arkToken = req.query.arkToken;
        return arkToken !== undefined
            ? ctx.provider.getSweetPotatoShop(accountId, target, arkToken)
            : ctx.provider.getSweetPotatoShop(accountId, target);
    }));
    mountGet('/api/activity-center/sweet-potato/catalog', 'getSweetPotatoCatalog');
    mountGet('/api/activity-center/sweet-potato/records', 'getSweetPotatoRecords');
    app.post('/api/activity-center/sweet-potato/share', withAccount(accountId => ctx.provider.shareSweetPotatoShop(accountId)));
    app.post('/api/activity-center/sweet-potato/sell', withAccount((accountId, req) => {
        const target = req.body?.shareToken ?? req.body?.shopGid;
        const arkToken = req.body?.arkToken;
        return arkToken !== undefined
            ? ctx.provider.sellSweetPotato(accountId, target, req.body?.count, arkToken)
            : ctx.provider.sellSweetPotato(accountId, target, req.body?.count);
    }));
    app.post('/api/activity-center/sweet-potato/exchange', withAccount((accountId, req) => ctx.provider.exchangeSweetPotato(accountId, req.body?.index, req.body?.count)));
    app.post('/api/activity-center/sweet-potato/commission/claim', withAccount(accountId => ctx.provider.claimSweetPotatoCommission(accountId)));
    mountGet('/api/activity-center/ranch-activities', 'getRanchActivityDirectorySnapshot');
    mountGet('/api/activity-center/snapshot', 'getActivityCenterSnapshot');
}
