export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');

const RARE_SHOP_ID = 8;
const SERVICE = 'gamepb.shoppb.ShopService';

// Official ShopEnterSystem.requestShopData(RARE_SEED) queries RefreshShopInfo.
// RefreshShopRefresh is a separate stock-changing operation and is not exposed here.
async function getInfo(): Promise<any> {
    const request = types.RefreshShopInfoRequest;
    const body = request.encode(request.create({ shop_id: RARE_SHOP_ID })).finish();
    const { body: replyBody } = await sendMsgAsync(SERVICE, 'RefreshShopInfo', body);
    return types.RefreshShopInfoReply.decode(replyBody);
}

async function buy(version: number, slot: number, count: number): Promise<any> {
    const request = types.RefreshShopBuyRequest;
    const body = request.encode(request.create({
        shop_id: RARE_SHOP_ID,
        version,
        slot,
        item_count: count,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(SERVICE, 'RefreshShopBuy', body);
    return types.RefreshShopBuyReply.decode(replyBody);
}

module.exports = { getInfo, buy };
