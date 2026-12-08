# 牧场进场、商场每日福利协议（2026-12-08）

## 分析范围与口径

本记录仅依据抓包 `session-1796739320392` 中基线 `000258` 之后、截至 `000606-recv.bin` 的新增帧。为便于定向复核，分析工作副本只收录 `000522`–`000606`；未把基线帧或 `000606` 之后的帧用于本次动作判定。表中时间取捕获文件 mtime（Asia/Shanghai），不是解码器的观察时间。账号标识统一记为 `SELF`，不输出 gid、登录信息或账号资料。

帧编号约定：`S#522` 指 `000522-send.bin`；帧号只在该 session 内有效。请求与响应按 `service + method + client_seq` 配对，服务端通知单独记录。证据等级：A = 新增捕获字节经 `qq-farm-bot` 解码器直接确认；B = 本地 proto / 调用映射定义；C = 结合上下文推断。

## 操作时间线

| 时间（+08:00） | 帧 / client_seq | 接口 | 解码结果与说明 | 级别 |
| --- | --- | --- | --- | --- |
| 22:37:45.002 | S#522 / 245 → S#523 | `GlobalSceneService.PlayerSceneLogin` | 请求 `global_scene_id=2`，回包 `global_scene_id=2`。随后开始牧场场景数据读取；与项目 Ranch scene 检查所用场景 ID 相同。 | A/B |
| 22:37:45.091 | S#548 / 259 → S#553 | `RanchService.GetRanchOpTimes` | 请求 `op_ids=[]`，即请求操作次数列表；回包列出 `11003`、`11008`、`11009` 三个 op_id 的次数状态。`11003`: limit=100、used=100、remaining 字段未出现；`11008`: limit=20、used 字段未出现、remaining=20；`11009`: limit=10、used=9、remaining=1。 | A |
| 22:37:45–22:37:49 | S#550、S#554、S#555、S#559 等 | 背包、图鉴、任务及牧场状态读取 | 进场后的状态刷新，包括 `ItemService.GetBag`、`IllustratedService.GetRanchWeightScoreV2`、`TaskService.TaskInfo`。这是进场初始化，不等同于福利领取。 | A |
| 22:37:47.770 | S#574 / 270 → S#575 | `RanchService.CleanAllRanch` | 请求仅出现空的 `ranch_inst_ids` 列表，未显式编码 `host_gid`；回包 `error_code=0` 并返回 ranch/op 结果。随后 S#576 `ItemNotify` 增加 `7002 ×1` 与 `1102 ×5`，S#577 推送设施状态。这个清理调用位于进场刷新之后、浏览商城之前；捕获证明调用和结果，未单凭帧推断按钮入口。 | A |
| 22:37:49.502 | S#580 / 272 → S#582 | `MallService.GetMallListBySlotType` | 请求 `slot_type=7`、`is_manual_open=false`、`global_scene_id=2`；回包列出 4 件 `goods_type=7` 商品，均有价格。这是先行的另一类商城目录查询，不是每日福利。 | A |
| 22:37:51.071 | S#589 / 276 → S#590 | `MallService.GetMallListBySlotType` | 请求 `slot_type=6`、`is_manual_open=false`、`global_scene_id=2`。回包商品中有 `goods_id=2013`、名称“每日福利”、`is_free=true`、空价格、奖励 `80021 ×5`、`purchase_limit.limit_type=1`、`limit_count=1`、`is_available=true`。 | A |
| 22:37:52.830 | S#591 / 277 → S#592 | `MallService.Purchase` | 请求 `goods_id=2013`、`count=1`；回包 `success=true`，奖励 `80021 ×5`，限购状态 `bought_count=1 / limit_count=1`。 | A |
| 22:37:52.840 | S#593 | `ItemNotify` | 再次确认 `80021` 的物品增量为 5。 | A |
| 22:37:52.842 | S#594 | `NeedNotify` 通知 | 通知 body 为空；与领取完成后的商城需求刷新通知相符。 | A |
| 22:38:15.020 | S#603 / 282 → S#604 | `AnimalService.GetRanchDetail` | 领取后重新请求牧场详情；请求的 `host_gid` 与 ranch 实例列表均未显式编码，回包返回 ranch 状态。 | A |
| 22:38:15.094 | S#606 / 283 | `AceService.AntiData` | 这是本次指定终点帧；空响应，无牧场或商城业务语义。 | A |

### 端到端判定

新增帧支持的协议链为：

1. `PlayerSceneLogin(global_scene_id=2)` 切入牧场场景；随后读取牧场操作次数、背包、图鉴与任务状态。
2. 牧场会话期间出现 `CleanAllRanch` 请求/成功响应及物品、设施通知；该动作发生于商城请求之前。
3. 商城先查 `slot_type=7`，再查 `slot_type=6`。后者目录返回标为“每日福利”的免费商品 `goods_id=2013`。
4. 领取不是 `TaskService.ClaimDailyReward`，而是 `MallService.Purchase(goods_id=2013,count=1)`；成功回包与 `ItemNotify` 均确认获得 `80021 ×5`，并且每日限购计数达到 `1/1`。
5. 随后请求 `GetRanchDetail` 刷新牧场状态。S#606 是 `AntiData`，作为用户指定的抓包终点，不属于福利流程。

抓包证明的是请求、响应、通知与其顺序。具体哪个界面按钮触发 `CleanAllRanch` 或商城打开，单凭这些网络帧无法确定；“进入牧场—进入商场—领取每日福利”的界面动作名称以用户描述作为场景注记。

## 关键字段布局

| 接口 | 捕获中的关键字段 | 来源 / 含义 |
| --- | --- | --- |
| `PlayerSceneLoginRequest` | field 1 `global_scene_id=2` | `globalscenepb.proto`；回包 field 1 也为 2。 |
| `GetRanchOpTimesRequest` | field 1 packed `op_ids=[]` | `animalpb.proto`；回复中每项含 `op_id / times_limit / used_times / remaining_times`。 |
| `CleanAllRanchRequest` | field 1 `host_gid` 未编码；field 2 空 `ranch_inst_ids` | `animalpb.proto`；协议层视为默认零值及空列表，不将缺失字段写成显式 `SELF`。 |
| `GetMallListBySlotTypeRequest` | field 1 `slot_type`；field 2 `is_manual_open=false`；field 3 `global_scene_id=2` | `mallpb.proto`。两次请求分别为 slot 7 与 slot 6。 |
| `MallGoods`（每日福利） | `goods_id=2013`；`is_free=true`；price 空；limit type 1/count 1；reward `80021 ×5` | S#590 解码响应。字段定义见 `mallpb.proto`。 |
| `PurchaseRequest` | field 1 `goods_id=2013`；field 2 `count=1` | S#591 解码请求。 |
| `PurchaseResponse` | `success=true`；奖励 `80021 ×5`；`bought_count=1`、`limit_count=1` | S#592 解码回包。 |
| `ItemNotify` | `80021` delta `+5` | S#593 独立通知，与 S#592 奖励吻合。 |

## 与仓库当前实现的对应与差异

本地 [`transport.ts`](../../core/src/services/ranch/transport.ts) 将 `canShop` 映射到 `MallService.GetMallListBySlotType`，将 `buyCan` 映射到 `MallService.Purchase`，字段形状与本次抓包一致。当前 [`daily-benefit.ts`](../../core/src/services/ranch/daily-benefit.ts) 则配置 `GOODS_ID='2001'`，读取参数使用 `is_manual_open=true`；本次抓包实际返回并购买的是 `goods_id=2013`，目录请求中的 `is_manual_open=false`。因此，本次样本确认了“每日福利”商品及领取链，但它与当前文件中的商品 ID 和打开参数存在差异；这份证据本身不足以判断是产品配置变更、另一个入口还是旧实现，文档不据此修改业务代码。

另一个重要辨别点：当前代码中 `daily-benefit.ts` 对每日福利直接调用 `MallService.Purchase`；虽然 [`taskpb.proto`](../../core/src/proto/taskpb.proto) 另有 `ClaimDailyReward`（活跃度奖励）消息，本次 S#522–S#606 中没有该 RPC。不可把这两个领取路径合并解释。

## 可复核方式

本次从原始 captures 选取 `000522`–`000606` 范围内的相关新增帧作临时分析副本，未改原始 captures；完成解码后已清除临时帧副本及包含状态明细的中间输出。商场请求、商品、购买响应和通知由项目 [`decode-shop-protocols.js`](../../tools/decode-shop-protocols.js) 解码；牧场请求 / 回包由 [`decode-latest-protocols.js`](../../tools/decode-latest-protocols.js) 的 `--all` 路径配合 `core/dist/utils/crypto-wasm.js` 解密，按 `client_seq` 配对。可从原始 session 重新选取这些帧复核。关键帧：S#522/523、S#548/553、S#574/575、S#580/582、S#589/590、S#591/592、S#593/594、S#603/604、S#606。
