# 稀有商店：官方生成协议核对与页面接入（2026-12-06）

本次为本地官方代码静态核对与项目接入，没有新增真实账号请求。历史二进制证据保持在 [2026-12-05 会话报告](rare-shop-protocol-2026-12-05.md)，此处的正式字段名和客户端语义来自独立的官方代码证据，不将静态恢复称为新增明文抓包。

## 来源

按仓库 `AGENTS.md` 的结构完整性和 WASM 修改时间规则，从 `%APPDATA%/QQEX/miniapp/temps/miniapp_src/` 选择目录：

- 包目录：`1112386029_3_bf968c0b46a897d084a1de0ed86e5072`。
- `tsdk/tsdk.wasm` 修改时间：`2026-12-05T23:49:36.7469254+08:00`，大小 `161070` 字节。
- 根 `game.js` SHA-256：`389a0730deb0929b9753e6e31add34503b0dd77babc75f49c7eb633931d1d056`。

官方目录只读，复制脚本到临时目录后，纯静态解码其字符串表；核对 protobufjs 生成的 encode/decode、`ShopEnterSystem` 调用点和 `ShopRefreshGoodsModel` / `ShopRareItem`。没有执行官方应用代码。包的选择只确定静态分析来源，不证明 QQ 运行进程加载了这个哈希版本。

## 已核对的正式字段与语义

| 消息/字段 | 正式定义与客户端用途 |
| --- | --- |
| `ShopType` 数值 `8` | `REFRESH_SHOP`，替换仓库旧误名 `TRAVEL_SHOP`；wire 数值不变。 |
| `ShopProfile.field7` | `RefreshShopState refresh_state`。 |
| `RefreshShopInfoRequest.field1` | `int64 shop_id`；本页固定 `8`。 |
| `RefreshShopInfoReply` | `int32 version=1`；`repeated RefreshGoodsCard slots=2`；`repeated RefreshChannelState channels=3`；`RefreshShopState refresh_state=4`；`bool show_intro=5`；`int64 ad_id=6`。 |
| `RefreshGoodsCard` | `int32 slot=1`；`int64 item_id=2`；`int64 item_count=3`；`int64 cost_item_id=4`；`int64 unit_price=5`；`bool need=6`；`int64 max_item_count=7`；`string discount=8`。 |
| 商品 `item_count` | 客户端 `leftNum`，即剩余库存；零库存显示“已售罄”。 |
| `max_item_count` | 客户端 `limitCount`，本架该槽位总量；已购数量 `buyNum=max_item_count-item_count`。 |
| `need` | 客户端 `isNew` / 红点标记，不参与售罄或解锁判定。 |
| `discount` | 客户端直接赋给折扣展示文本；保留原字符串，实际结算仅使用 `unit_price`，不自行追加“折”或重复折价。 |
| `RefreshShopBuyRequest` | `int64 shop_id=1`；`int32 version=2`；`int32 slot=3`；`int64 item_count=4`。客户端从当前商店模型取版本，不能固定为样本中的 `1`。 |
| `RefreshShopBuyReply` | `RefreshGoodsCard card=1`；`repeated corepb.Item get_items=2`；`repeated corepb.Item cost_items=3`；`RefreshShopState refresh_state=4`。 |
| `RefreshShopState` | `bool period_new=1`；`bool remind_unsold=2`；`bool remind_ad=3`；`int64 next_refresh_time=4`。 |
| `RefreshChannelState` | `int32 channel=1`；`int32 used=2`；`int32 limit=3`；`repeated ItemCost costs=4`。`ItemCost` 为 `int64 item_id=1`、`int64 count=2`。 |

`ShopEnterSystem.requestShopData(RARE_SEED)` 使用 `ShopService.RefreshShopInfo` 读取目录。主动换货为单独的 `ShopService.RefreshShopRefresh`（`shop_id` 和 `version`），广告另走 `AdControl`；本次页面仅实现读取目录与已确认的金币购买，不暴露主动换货接口。服务端初始化和跨周期自动更新行为未作新增动态验证。

## 页面与接口

- 入口：`/game-mall?tab=rare`，标签“稀有商店”。
- `GET /api/rare-shop`：按当前账号归一到现有商城 DTO，含 `shopId=8`、`version`、货币余额和商品。
- `POST /api/rare-shop/purchase`：接收 `{goodsId,count,expectedOffer:{version,price:{id,count},rewards:[{id,count}]}}`。`goodsId` 对应槽位；单件奖励数量为 `1`，库存独立放在 `limit` 中。
- 购买走现有串行队列。下单前重新读取商品与余额，并校验版本、奖励、金币单价、库存、正整数数量和可用未锁定金币。未知报价/库存、非金币商品不开放购买。
- 验证回包获得物品与消耗，再返回最新列表；已确认购买后的目录读取失败仍返回成功与 `refreshRequired=true`，避免误导重复下单。
- “重新读取”使用目录查询，无广告刷新、钻石刷新或推测出来的倒计时。切换账号/分页时旧响应不得覆盖当前页面。

## 离线复核

- `core/tests/rare-shop-protocol.test.js`：独立 wire 夹具与正式 schema、样本购买字段、动态 version、只读/购买 RPC 分流。夹具根据报告字段表重建，未标为原始抓包文件。
- `core/tests/rare-shop-service.test.js`：单价/库存归一、已购/售罄、旧版本、内容与价格变化、金币与锁定余额、回包核对、串行购买及购买后读取失败。
- `core/tests/rare-shop-routes.test.js`：账号透传、缺失账号、业务和网关错误。
- `web/tests/rare-shop.test.mjs`：标签分流、版本确认、账号/分页响应隔离、并发保护和购买后数据更新。

布局、移动端卡片、实际运行中的库存状态与购买交互由人工验收。本次自动验证不连接真实游戏服务端。
