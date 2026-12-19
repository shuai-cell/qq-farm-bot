const assert = require('node:assert/strict');
const test = require('node:test');
const { mountTravelActivityRoutes } = require('../dist/controllers/admin/activity-center/travel-routes');
const { createDataProvider } = require('../dist/runtime/data-provider');
const { loadProto, types } = require('../dist/utils/proto');

test('card routes preserve the selected account, UID precision, refusal and worker argument order', async () => {
    const routes = new Map();
    const provider = createDataProvider({
        getAccounts: () => ({ accounts: [{ id: '72' }] }),
        callWorkerApi: async (...args) => args,
    });
    mountTravelActivityRoutes({
        ctx: { provider }, mountGet() {}, withAccount: handler => handler,
        app: { get() {}, post: (url, handler) => routes.set(url, handler) },
    });
    const uid = '9007199254740993';
    const body = { accountId: '91', cardId: '1700001', targetUid: uid, giftId: 'inbox-id', accept: false };
    for (const [path, method, ...args] of [
        ['request', 'requestTravelCard', uid, body.cardId],
        ['respond', 'respondTravelCard', body.giftId, false],
        ['gift', 'giftTravelCard', uid, body.cardId],
        ['claim', 'claimTravelCardGift', body.giftId],
        ['unlock', 'unlockTravelCard', body.cardId],
        ['rewards/claim', 'claimTravelCardRewards'],
    ]) {
        const action = routes.get(`/api/activity-center/travel/card/${path}`);
        assert.deepEqual(await action('72', { body }), ['72', method, ...args]);
    }
});

test('production cardbook registry loads request/reply pairs and decodes a progress-only notification', async () => {
    await loadProto();
    for (const name of ['RequestCard', 'AgreeCardRequest', 'RejectCardRequest', 'ClaimBookProgressReward', 'GetCardInbox', 'UnlockCardByFragment']) {
        for (const suffix of ['Request', 'Reply']) {
            const key = `CardBook${name}${suffix}`;
            assert.ok(types[key], key);
        }
    }
    const notification = types.CardBookCardBookChangedNotify.decode(Buffer.from('1206080112020102', 'hex'));
    assert.equal(notification.cards.length, 0);
    assert.deepEqual(notification.progress[0].claimed_reward_ids.map(Number), [1, 2]);
});
