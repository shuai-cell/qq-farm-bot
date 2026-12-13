# 川蜀纪行与宠物旅行：实现方案

> 面向 `qq-farm-bot`（Android 端对应外部仓库 `farm-mobile`）。本文描述川蜀纪行已落地的架构、协议要点、HTTP 接口与自动化机制；功能现状、已知问题与待补抓包见[开发地图](chuanshu-development-map.md)。

- **活动标识**：活动组 `2026122500`、主活动 `2026122501`（type `23`）。玩法与路由键统一为 `chuanshu`，与千星游记（`SeasonService` / `travel`）完全隔离。
- **活动窗口**：本期为 `2026-12-11 10:00:00 ~ 2027-01-09 23:59:59`（UTC+8，服务端秒闭区间，起止秒均包含），集中定义在 [travel-activity-window.ts](../core/src/config/travel-activity-window.ts)。

## 1. 整体架构与代码分层

```text
Web / Android 页面
  → Express /api/activity-center/travel/* (x-account-id)
  → runtime/data-provider.ts → worker-manager IPC → core/worker.ts
  → services/activity-center/travel.ts（DTO 聚合 + 串行写锁）
  → protobufjs + sendMsgAsync → QQ 服务端
```

后台自动化直接运行在已登录的账号 Worker 内，复用同一领域服务并通过 `runExclusiveAutomationTask('travel')` 互斥，不依赖前端页面保持打开。

| 层 | 核心文件 | 职责 |
| --- | --- | --- |
| 协议定义 | [travelpb.proto](../core/src/proto/travelpb.proto)、[cardbookpb.proto](../core/src/proto/cardbookpb.proto)、[dogpb.proto](../core/src/proto/dogpb.proto)、[activitypb.proto](../core/src/proto/activitypb.proto)、[milk-tea.proto](../core/src/proto/milk-tea.proto)、[proto.ts](../core/src/utils/proto.ts) | 仅定义已实测字段，未知字段保留 `field_N` |
| 领域服务 | [travel.ts](../core/src/services/activity-center/travel.ts)、[activity-center.ts](../core/src/services/activity-center.ts) | 聚合状态、映射 DTO、串行写操作与中文业务错误透传 |
| 路由与 IPC | [travel-routes.ts](../core/src/controllers/admin/activity-center/travel-routes.ts)、[data-provider.ts](../core/src/runtime/data-provider.ts)、[worker.ts](../core/src/core/worker.ts)、[worker-manager.ts](../core/src/runtime/worker-manager.ts) | `withAccount` 鉴权、账号分发与方法级超时 |
| 窗口与配置 | [travel-activity-window.ts](../core/src/config/travel-activity-window.ts)、[shared-state.ts](../core/src/models/store/shared-state.ts)、[account-config.ts](../core/src/models/store/account-config.ts) | 活动期判断、19 项插件配置归一化、过期自动停用与持久化清理 |
| 后台自动化 | [travel-auto.ts](../core/src/services/travel-auto.ts) | 依赖注入式单轮执行器与 Worker 调度器 |
| Web 前端 | [stores/travel.ts](../web/src/stores/travel.ts)、[ChuanShuActivityPanel.vue](../web/src/components/activity/ChuanShuActivityPanel.vue)、[PetTravelPanel.vue](../web/src/components/pet/PetTravelPanel.vue)、[TravelAutomationPlugin.vue](../web/src/components/plugins/TravelAutomationPlugin.vue) | 独立 Store；活动中心战令页、个人页旅行五页签、插件中心配置弹窗三处入口 |
| 数据与素材 | [travel-2026122501.json](../core/src/activity-data/travel-2026122501.json)、`web/public/activity/travel/`、[assets.ts](../web/src/components/activity/gameplays/chuanshu/assets.ts) | 静态目录与 110 项活动素材、63 条物品图，全部随仓库提交并做 SHA-256 校验 |

## 2. 协议分工与关键防坑点

### 2.1 四个关联服务

| 服务 | 作用 | 已接入方法 |
| --- | --- | --- |
| `gamepb.travelpb.TravelService` | 旅行状态、出游、邀请、来信、结算、地图、日记、红点、购粮 | `GetTravelInfo`、`GetTravelRedDot`、`MarkRedDot`、`ClaimInitialItem`、`GetMap`、`GetDiaries`、`ListSentInvites`、`ListReceivedInvites`、`PlaceItem`、`SendInvite`、`ClaimLetter`、`ClaimSettle`、`BuyGoods` |
| `gamepb.dogpb.DogService` | 农场看护位（与旅行互斥） | `GetDogInfo`、`WithdrawDog`、`DeployDog` |
| `gamepb.cardbookpb.CardBookService` | 四川明信片卡册与碎片解锁 | `GetCardBook`、`GetDailyQuota`、`GetFriendCardCounts`、`UnlockCardByFragment`（赠卡/索要/收件箱待抓包） |
| `gamepb.activitypb.ActivityService` | 活动目录与川蜀成长基金 | `List`（读 `growth_fund`）、`Operate(operate_type=76)` 一键领可领档（不开放付费解锁 `75`） |

### 2.2 必须遵守的字段语义

1. **行程序号 ≠ 旅行状态**：`TravelData.status` 是出行序号（第 1 次=1、第 2 次=2、结算后=0）。判断是否旅行中看 `trip.dog_states`（state `1/2`）与 `end_time`。
2. **结算与红点分开**：待领结算由 `status > 0`、`TravelData.settlement`（`f5`）非空、无旅行中犬只及进程去重键共同判定；`TravelData.red_dots`（`f6`，含编号 `101`）仅用于按页消红点，不是已领凭证。`ClaimSettle` 报 `1049013` 视为已领并刷新，避免卡死后续出发。
3. **犬只状态与休息时间戳**：`trip.owned_dogs.f2` 是休息结束时间戳，`trip.dog_states.f2` 才是状态（`0=空闲 / 1=刚出发 / 2=旅行中 / 3=休息 / 4=疲劳`）。判休息同时看 `state=3` 和剩余秒数。守护与旅行仅对同一只犬互斥。
4. **地图与日记**：`GetMap` 返回服务端已访问城市（含到访次数与新发现标记），与本地 11 城目录合并；日记 `f7` 与结算 `f4` 共享 `TravelRewardGroup` 分组结构。日记正文 `<b>` / `<color>` 在服务端拆成安全 `segments`，前端禁止 `v-html`。
5. **同游协议边界**：没有独立的接受/拒绝邀请接口，接收方通过 `PlaceItem` 带入 `companion_uid`、`invite_code` 和后端实时回读的 `invite_id` 加入。`SendInvite.uid` 是 `bytes` 内嵌 varint；回包非 `status=1` 时回读列表 `sent_flag`（记录 `f2`）复核。`companions` 过滤无 `uid` 的占位项。
6. **成长基金双栏与回执**：基金位于 `ActivityData.f122`，总进度取 `f4`，每档免费奖励 `f5`（`free_claimed=f6`）与进阶奖励 `f3` 分离。`Operate(76)` 领奖后只读本次回执 `f176`（`growth_fund_claim`），不从历史档位汇总。
7. **辅助查询容错**：明信片持卡取 `GetCardBook` 与背包并集。背包、看护、卡册、日记、地图、邀请等任一辅助读取失败时返回 `null` 并写入 `warnings`，不把读取失败伪装成库存全零。

## 3. HTTP 接口契约

所有接口挂载在 `/api/activity-center/travel`，需带 `x-account-id`；所有写操作经 `serializeMutation` 串行执行并复核活动有效窗口。

- **读取（5 个）**：
  - `GET /`：旅行主快照（活动窗、行程、犬、食物、玩具、城市、日记、明信片、文创、来信、结算、红点、邀请、钱包、`warnings`）
  - `GET /map`：服务端已访问地点记录
  - `GET /diaries`：游历日记数组
  - `GET /pass`：成长基金档位、进度与可领列表
  - `GET /card/holders?cardId=<id>`：好友持卡数量数组（只读，不扣索要次数）
- **写入（11 个）**：
  - 出行与看护：`POST /place`（单人或同游出发，同游时实时校验收邀并回填 `invite_id`）、`POST /dog/withdraw`、`POST /dog/deploy`、`POST /food/buy`（**后端硬限制仅金币 `1001`**，校验单次上限与余额）
  - 领取与提醒：`POST /initial/claim`、`POST /letter/claim`、`POST /settle/claim`、`POST /pass/claim`、`POST /reminders/view`（按 `trip` / `coop` / `diary` / `map` 消红点）
  - 同游与卡册：`POST /invite/send`（复核 60 分钟窗口、名单与 `sent_flag`）、`POST /card/unlock`（复核卡册/背包可用、未收录、`canExchange` 与碎片余额）
- **插件配置与日志**：复用 `GET /api/settings`、`POST /api/settings/save`（仅局部保存 `travel_auto_*` 白名单键）、`GET /api/logs?event=宠物旅行自动`。

## 4. 后台自动化机制

- **配置管理**：共 19 项（13 布尔 + 6 非布尔，详见 [travel-activity-window.ts](../core/src/config/travel-activity-window.ts)），按账号独立存储。主开关、自动邀请、自动接邀、指定碎片换卡默认关闭；钻石/点券购买强制归一化为 `false`。配置入口在「插件中心 → 宠物游历」，普通账号设置页保存时跳过 `travel_auto_*` 字段避免覆盖。
- **单轮执行顺序**（写操作间隔 800ms 并回读状态，状态未确认或配置变更立即终止）：
  1. 领宠物来信（单轮最多 5 封）。
  2. 领归家游历结算（`1049013` 视为已领后继续）。
  3. 领成长基金可领档位（只领已达成且已解锁栏位，不付费解锁）。
  4. 若指定了缺卡 ID，在卡册/背包确认且碎片足够时尝试兑换一次（防超时重扣）。
  5. 自动出游（兼顾接邀同游）：选已解锁高档食物（现货优先，缺货且开启金币买粮时买 1 份）→ 按策略（`smart` / `speed` / `idle`）选犬 → 若原看护犬出游且开启换岗，**先收回并确认替补上岗**（失败则恢复原看护犬并停止）→ 携带可选玩具调用 `PlaceItem`。
  6. 出发后首小时邀请窗口内、且尚无同行好友时，每轮最多向 1 位白名单内可邀请好友补邀（优先账号排在其他好友前）。
- **调度与过期停用**：Worker 登录就绪后 170s 首跑，之后每 10 分钟（相位错开 3 分钟）执行；配置热更新立即重建/清理 timer；活动结束后主进程定时器、启动加载与保存路径均把开关持久化归一化为 `false`，杜绝重启回启。

## 5. 素材契约与测试验证

- 目录数据（[travel-2026122501.json](../core/src/activity-data/travel-2026122501.json)）与静态图片全部随仓库提交，运行时不联网拉 CDN。前端通过 [assets.ts](../web/src/components/activity/gameplays/chuanshu/assets.ts) 按文件名前缀还原 `/activity/travel/<目录>/<图名>.png`，清单内 110 项活动图与 63 条物品图均由测试校验文件存在与 SHA-256。
- 所有自动化测试使用离线脱敏夹具或依赖注入，不连接真实服务端：

```powershell
pnpm -C core typecheck
pnpm -C core build:ts
node --test core/tests/travel-protocol.test.js core/tests/travel-auto.test.js core/tests/travel-activity-window.test.js core/tests/travel-pass.test.js
pnpm -C web typecheck
node --test web/tests/chuanshu-directory.test.mjs web/tests/travel-assets.test.mjs web/tests/travel-plugin.test.mjs
pnpm -C web build
```
