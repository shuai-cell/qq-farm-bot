# 商店「稀有」协议：二进制会话证据（2026-12-05）

## 结论

该会话确认农场 `ShopProfiles` 返回新增「稀有」商店：`shop_id=8`、`shop_type=8`、名称「稀有」、场景 `[1]`。随后 `ShopService.RefreshShopInfo(shop_id=8)` 返回四条在售条目；`ShopService.RefreshShopBuy` 的四组成对请求/响应均成功，且后续 `ItemNotify` 确认获得条目物品并扣除货币 `item_id=1001`。

本会话**没有捕获** `ShopInfo(shop_id=8)`、广告观看/广告回调后刷新的完整链路，也没有捕获钻石消耗刷新链路；因此当前能说明稀有商店的目录查询和金币购买样例，尚不能恢复广告刷新、钻石刷新参数与限额。将捕获 item ID 与当前工作区 `ItemInfo.json`、`Plant.json` 交叉核对后，四项均对应可种植种子（见下文）；名称/作物关系属于配置交叉证据，不是 protobuf 明文携带的中文名。

## 输入与完整性

- 输入为 `session-1796485702421` 原始二进制会话；会话只读分析，未连接服务端。
- `manifest.jsonl` 共 367 条记录，单连接；169 条 client→server、198 条 server→client，总帧文件 155,920 字节。
- 时间范围：`2026-12-05T23:49:41.791+08:00` 至 `2026-12-05T23:53:07.236+08:00`。
- 清点核验：帧大小差异 0、方向/序号差异 0、manifest 外的顶层帧 0。
- `manifest.jsonl` SHA-256：`62cc3e51835b416afada48819aa1c68d0711ddb05892779747412b0502ef1131`。
- 下文 `N#` 均指本次二进制会话的 `sequence`，不可与其他抓包的编号混用。没有读取握手 URL、登录凭据或其他会话文件。

## 稀有商店目录

| 记录 | RPC | 请求/回包要点 | 结论 |
| --- | --- | --- | --- |
| N#22 → N#38 | `ShopService.ShopProfiles`，`seq=11`，错误码 0 | 请求 `global_scene_id=1`；回复 4 个商店 profile | profile 之一为 `shop_id=8`、名称「稀有」、`shop_type=8`、场景 `[1]` |
| N#21 → N#37 | `ShopService.ShopInfo`，`seq=10`，错误码 0 | 请求 `shop_id=4` | 普通商店查询，不是稀有商店 |
| N#204 → N#205 | `ShopService.ShopInfo`，`seq=93`，错误码 0 | 请求 `shop_id=3` | 普通商店查询，不是稀有商店 |
| N#208 → N#209 | `ShopService.ShopInfo`，`seq=95`，错误码 0 | 请求 `shop_id=2`；回复 152 条商品 | 普通商店查询，不是稀有商店 |
| N#212 → N#213、N#214 → N#215、N#252 → N#253 | `ShopService.ShopInfo`，错误码 0 | 请求分别为 `shop_id=4`、`3`、`2` | 本次所有 `ShopInfo` 请求中没有 `shop_id=8` |
| N#195 → N#196、N#216 → N#217 | `ShopService.RefreshShopInfo`，`seq=89/99`，错误码 0 | 两次请求均只观察到 `field1=8`；回复均含 4 个条目 | 是本会话稀有商店目录的直接返回证据；单凭方法名及请求体，无法区分首次加载、普通刷新、广告刷新或钻石刷新 |

`ShopProfile` 本地定义目前覆盖 field 1–6；稀有 profile 在 N#38 还出现 field 7，内部可见 field 1=`1`、field 4=`1796572800`。本次未恢复 field 7 的定义及语义，保持未知。

## 稀有商店条目和购买

N#196、N#217 的 `RefreshShopInfo` 回包都能看到以下四个条目。下表只列协议原始路径和值；`field2` 与购买响应、库存通知中的物品 ID 相符，其他字段不擅自命名。

| 回包重复 field 2 的序号 | 内层观察到的字段 | 对应购买请求 / 成功回包 | 后续 `ItemNotify` |
| ---: | --- | --- | --- |
| 1 | `field1=1, field2=21404, field3=3, field4=1001, field5=40000, field7=3` | N#218 → N#219，`seq=100`；请求 `shop_id=8, field2=1, field3=1, field4=3`，错误码 0 | N#220：物品 `21404 +3`，货币 `1001 -120000` |
| 2 | `field1=2, field2=20528, field3=7, field4=1001, field5=10000, field7=7, field8="5"` | N#225 → N#226，`seq=103`；请求 `shop_id=8, field2=1, field3=2, field4=7`，错误码 0 | N#227：物品 `20528 +7`，货币 `1001 -70000` |
| 3 | `field1=3, field2=20021, field3=7, field4=1001, field5=10000, field7=7, field8="5"` | N#230 → N#231，`seq=105`；请求 `shop_id=8, field2=1, field3=3, field4=7`，错误码 0 | N#232：物品 `20021 +7`，货币 `1001 -70000` |
| 4 | `field1=4, field2=20184, field3=7, field4=1001, field5=20000, field7=7` | N#233 → N#234，`seq=106`；请求 `shop_id=8, field2=1, field3=4, field4=7`，错误码 0 | N#235：物品 `20184 +7`，货币 `1001 -140000` |

直接可确认：四个 `RefreshShopBuy` 请求都以 `shop_id=8` 为目标；其 field 3 按 1–4 变化，field 4 为本次请求的 3 或 7；响应和通知对应确认所获物品与资源变化。样本支持“该请求购买稀有商店条目”的解释；field 2、field 3、field 4 的正式字段名、单位与限额仍须通过官方生成协议确认。结合下文工作区配置，四个库存 ID 均为种子。

## 刷新与作物映射的证据边界

1. **商店目录：已见。** `ShopProfiles` 证明稀有 profile 存在；`RefreshShopInfo(8)` 返回 4 条列表。当前本地 `shoppb.proto` 没有 `RefreshShopInfo`、`RefreshShopBuy` 的 RPC/消息定义，N#196/N#219 等按原始 protobuf wire 读取，不能据此宣称已有 schema 兼容。
2. **购买：已见。** 四组 `RefreshShopBuy` 请求/响应 error code 均为 0；后续 `ItemNotify` 分别确认物品 ID/数量增加及 `1001` 货币扣除。当前工作区 `ItemInfo.json` 将 `1001` 映射为“金币”（捕获字节本身只给出 ID）；本样本没有其他支付币种购买这些条目的证据。
3. **作物/种子身份：配置交叉确认。** 捕获中的四个库存 item ID 均能在当前工作区 `ItemInfo` 找到种子定义，并在 `Plant` 中对应作物记录：

   | 捕获 item/seed ID | `ItemInfo` 名称 | Plant ID → fruit ID/基础数量 | 本地配置证据 |
   | ---: | --- | --- | --- |
   | 21404 | 月光花种子 | 1021404 → 41404 / 48 | [`ItemInfo.json`](../../core/src/gameConfig/ItemInfo.json#L12682-L12697)、[`Plant.json`](../../core/src/gameConfig/Plant.json#L9243-L9255) |
   | 20528 | 森野红柚种子 | 1020528 → 40528 / 10 | [`ItemInfo.json`](../../core/src/gameConfig/ItemInfo.json#L13408-L13424)、[`Plant.json`](../../core/src/gameConfig/Plant.json#L8363-L8375) |
   | 20021 | 森野可可豆种子 | 1020021 → 40021 / 10 | [`ItemInfo.json`](../../core/src/gameConfig/ItemInfo.json#L13441-L13456)、[`Plant.json`](../../core/src/gameConfig/Plant.json#L8407-L8419) |
   | 20184 | 卡特兰种子 | 1020184 → 40184 / 48 | [`ItemInfo.json`](../../core/src/gameConfig/ItemInfo.json#L11504-L11519)、[`Plant.json`](../../core/src/gameConfig/Plant.json#L7131-L7143) |

   以上是工作区配置与捕获 item ID 的交叉映射；`ItemNotify` 本身只带 item ID/数量，不含名称。当前工作区 `ItemInfo` 也将消耗 ID `1001` 映射为“金币”（[`ItemInfo.json`](../../core/src/gameConfig/ItemInfo.json#L22-L31)）。会话未携带 `ItemInfo` / `Plant` 配置版本或摘要，因此映射只对当前工作区配置成立。是否可种、活动时间限制和其他服务端前置条件仍由运行时规则决定。
4. **广告刷新：未捕获。** 会话没有可与 `RefreshShopInfo` 明确配对的广告请求、广告完成回调/通知或广告次数变化；因此 N#195/N#216 不能单独标注为“看广告刷新”。
5. **钻石刷新：未捕获。** 四次已见购买仅显示货币 ID 1001 的扣减；没有稀有商店刷新后的钻石扣款证据。不能把 `RefreshShopInfo` 普通请求解释成钻石刷新，也不能从 profile 的未知 field 7 推断价格或次数。

另有 `MallService.GetMallListBySlotType(slot_type=5)` N#238 → N#240 与 N#258 → N#260，返回限时商城类商品及 `refresh_countdown`。它的服务、方法与 `ShopService` 的 `shop_id=8` 不同，不能混作「稀有」商店列表或购买链路。

## 后续抓取建议

在新的完整二进制会话中依次记录并分开标注动作：

1. 进入商店时抓 `ShopProfiles`；点开「稀有」后抓 `ShopInfo(shop_id=8)` 与 `RefreshShopInfo(shop_id=8)`，确认 UI 首次加载与主动刷新各自是否调用不同方法。
2. 先保存刷新前列表；单独完成一次广告观看刷新，记录从广告调用/回调到刷新请求、响应和服务端库存变化的完整链，并核对广告剩余次数/奖励状态通知。
3. 重新获取当前列表后，单独触发一次钻石刷新；保存请求、响应、刷新前后商品差异、钻石余额 `ItemNotify` 及失败/限次提示。
4. 选一个已确认映射到作物/种子的条目购买一次，记录数量输入、请求、响应、物品通知、库存/限购变化；避免同一时间夹杂广告刷新、钻石刷新或别的购买动作。
5. 使用同版本配置表校验 item ID→名称→seed/plant/fruit ID，并记录配置版本/来源。不要以图标、稀有标签或单个物品 ID 代替映射证据。

抓取时无需导出握手 URL、账号资料、头像或原始凭据；报告只留去标识后的 RPC/字段证据。

## 解析与复核

- 普通商城消息及物品通知：`node tools/decode-shop-protocols.js "<capture-dir>"`（脚本读取 `.bin` 帧并将请求 body 离线解密；本次只将选定 RPC 的结果用于本报告）。
- 字段编号与原始 nested wire：使用项目 `decode-latest-protocols.js` 对 `ShopProfiles`、`RefreshShopInfo`、`RefreshShopBuy` 定向解析；本次 Node 环境的 `tsx/esbuild` 服务启动曾遇 `spawn EPERM`，复核时通过本地已有 `core/dist/utils/crypto-wasm.js` 加载同一解密入口，没有更改 `core/src/proto` 或业务代码。
- 已比对 `core/src/proto/shoppb.proto`：`ShopProfiles`、`ShopInfo` 与基础 `GoodsInfo` 有现存定义；本次新增的 `RefreshShopInfo`、`RefreshShopBuy`、`ShopProfile.field7` 尚无定义。仅对本会话商店相关二进制帧（`ShopInfo`、`ShopProfiles`、两种 Refresh RPC、相关 `ItemNotify`）运行了兼容性 audit，不含登录及其他业务帧：共审计 18 帧、2 种已映射消息类型；`ShopInfo` 与 `ItemNotify` 未报字段/wire 问题。audit 退出码为 1，原因是 audit 映射表缺少 `ShopService.ShopProfiles`、`RefreshShopInfo`、`RefreshShopBuy` 三种 RPC；`ShopProfiles` 的基础 proto message 虽存在，audit 尚未关联该服务方法。
