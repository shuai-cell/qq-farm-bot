# 松鼠集市松果兑换金券协议（2026-12-08）

## 分析范围与证据

本记录只分析 `session-1796739320392` 的新增帧 `001327-recv.bin`–`001352-recv.bin`（含其间所有帧）；未引用基线帧或 `001352` 之后的新增数据。时间取捕获帧 mtime（Asia/Shanghai）。`S#1336` 表示 `001336-send.bin`。客户端请求/服务端响应按 `service + method + client_seq` 配对，通知按捕获顺序独立记录。账号 gid 与背包实例 UID 不写入本文。

证据等级：A = 新增帧经项目解码器解码；B = 本地项目调用映射 / 配置定义；C = 根据前后帧作出的有限推断。松鼠集市名称及“每日”限制场景由用户描述提供；协议帧直接记录 shop、商品、限购数和已购数。

## 操作时间线

| 时间（+08:00） | 帧 / `client_seq` | 接口 / 事件 | 解码观察 | 等级 |
| --- | --- | --- | --- | --- |
| 22:58:43.579 | S#1328 / 636 → S#1329 | `AnimalService.GetRanchDetail` | 牧场详情读取；回包后进入商店相关交互。 | A |
| 22:58:52.750 | S#1330 / 637 → S#1331 | `ShopService.RotationShopInfo` | 请求 `shop_id=7`。回包表明 rotation shop 已开启且 present；返回的分类包含“便便特惠”“农场精选”“牧场好物”。商品 `goods_id=401` 为 `item_id=1007 ×40000`，兑换成本 `item_id=1008 ×80`；`limit_count=5`。此时该商品没有 `limit_used` 字段。 | A |
| 22:58:56.336 | S#1334 / 639 → S#1335 | `UserService.BatchClientReportFlow` | 客户端上报事件字符串 `MCHAMSTERSHOPUI_OPEN`，可作为商城 UI 已打开的旁证；它是遥测上报，不是商城 RPC。 | A |
| 22:58:58.382 | S#1336 / 640 → S#1337 | `ShopService.RotationBuyGoods` | 请求 `goods_id=401`、数量 `2`；还编码了 field 3=`1796659200`、field 4=`1`，当前本地 proto 未声明其语义。回包 error code 为 0；更新后的商品记录仍为 `limit_count=5`，`limit_used=2`。 | A |
| 22:58:58.393 | S#1338 | `ItemNotify` | 金券 `1007` 增量 `+80000`，松果 `1008` 增量 `−160`；解码器同时给出变动后的持有量：金券 `2,989,965`、松果 `52`，因此可由 delta 倒推出兑换前松果为 `212`。按单份价格计算，2 份各消耗 80 松果、各得 40,000 金券。 | A |
| 22:58:58.485 | S#1339 / 641 → S#1340 | `ItemService.GetBagTab` | 商城兑换后刷新背包分类。 | A |
| 22:59:07.010 | S#1343 / 643 → S#1344 | `HomesteadService.GetFacilityDetail` | 查询设施 ID `10002`（本地解码名“牧草机”）。 | A/B |
| 22:59:13.201 | S#1345 / 644 → S#1346 | `HomesteadService.UpgradeBuilding` | 这是一项后续设施升级请求，回包错误码 `1000019`、消息“金券不足”。它不是 `RotationBuyGoods` 的松果不足响应。 | A |
| 22:59:13.579 | S#1347 / 645 → S#1348 | `AnimalService.GetRanchDetail` | 升级失败后再次刷新牧场详情。 | A |

S#1327、S#1332–S#1333、S#1341–S#1342、S#1349–S#1352 是反作弊遥测、心跳或客户端报告等伴随帧，不是本次兑换接口。

## 端到端判定

1. S#1330–S#1331 打开并读取 `shop_id=7` 的 rotation shop，商品 `401` 的兑换关系为 **花费松果 `1008 ×80`，获得金券 `1007 ×40000`**。
2. S#1336 请求兑换数量为 2；S#1337 成功回包将已购数量更新为 2，上限为 5。
3. S#1338 独立库存通知确认本次累计花费 `160` 松果、获得 `80,000` 金券。变动后松果余额为 `52`，小于下一份所需的 `80`；因此**本次两份兑换成功，但按通知中的余额已不足以再换下一份**。本组帧未捕获因松果不足而失败的 `RotationBuyGoods` 请求/回包。
4. 同一帧段随后有 `UpgradeBuilding` 的“金券不足”失败。该错误针对后续升级操作，不能记作兑换松果不足。

按用户提供的“每日限购 5 个”场景说明，抓包可直接确认商品上限字段为 5、兑换后已购字段为 2（当前周期尚余 3 个名额）；但当时松果余额 52 低于单份价格 80，余额/单价对照显示当下不足以再买一份。该不足结论来自库存通知与商品价格的算术核对，本组帧未捕获因松果不足而拒绝的兑换响应。`RotationShopInfo` / `RotationBuyGoods` 的旋转商店业务消息在当前本地 `shoppb.proto` 中没有完整字段定义，因此 `limit_count` / `limit_used` 等名称依据仓库消费者 `state.ts` 对响应字段的读取方式；未将未命名 field 3、field 4 擅自赋予含义。

## 字段与实现映射

| 协议项 | 本次捕获值 | 解释依据 |
| --- | --- | --- |
| rotation shop 查询 | `ShopService.RotationShopInfo`，`shop_id=7` | S#1330/S#1331；仓库 `transport.ts` 的 `market` 路由映射到该 RPC。 |
| 商品与兑换比率 | `goods_id=401`；`item_id=1007` 数量 40,000；`cost_item_id=1008` 数量 80 | S#1331 商品记录；本地 [`ItemInfo.json`](../../core/src/gameConfig/ItemInfo.json) 将 1007 标为“金券”、1008 标为“松果”；`state.ts` 将 `item_id/item_count` 作为奖励、`cost_item_id/cost_count` 作为花费。 |
| 限购状态 | `limit_count=5`；成功回包 `limit_used=2` | S#1331 商品目录与 S#1337 更新回包。每日周期标签采用用户对 UI 的说明，协议自身只在此处确认上限及已购数。 |
| 兑换请求 | field 1=`401`；field 2=`2`；field 3=`1796659200`；field 4=`1` | S#1336 原始 wire 解码；本地 schema 未声明 field 3/4 语义。 |
| 兑换结果 | 金券 `+80,000`；松果 `−160`；余额 2,989,965 与 52 | S#1338 `ItemNotify`；与每份花费 80 / 获得 40,000 及两份兑换吻合。 |
| 后续操作错误 | `UpgradeBuilding` error code `1000019`，“金券不足” | S#1345/S#1346；与兑换请求属于不同 RPC。 |

仓库消费者把 `market`、`exchange` 分别映射到 `RotationShopInfo`、`RotationBuyGoods`，见 [`transport.ts`](../../core/src/services/ranch/transport.ts)；商品展示字段转换见 [`state.ts`](../../core/src/services/ranch/state.ts)。当前 [`shoppb.proto`](../../core/src/proto/shoppb.proto) 只声明基础商城与稀有商店结构，没有本次 rotation RPC 的完整消息定义；本文保留 raw-wire 可确认内容，不补写未经定义的字段名。

## 可复核方式

输入范围固定为 `001327`–`001352`，使用项目 `tools/decode-latest-protocols.js` 的 `--all` 解码 rotation RPC，并用 `tools/decode-shop-protocols.js` 解码 S#1338 的 `ItemNotify`；名称 1007/1008 对照 `core/src/gameConfig/ItemInfo.json`。临时分析副本在复核后清理，原始 captures 未修改。关键帧：S#1330/1331、S#1334/1335、S#1336/1337、S#1338、S#1345/1346。
