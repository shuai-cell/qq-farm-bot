# 川蜀纪行协议、宠物旅行读写与自动化：目标系统实现方案

> 面向目标仓库 `D:\home\qqfarm_new\qq-farm-bot`。本文是移植设计与实施顺序，不是对目标仓库现状的功能声明。目标仓库尚未接入川蜀纪行。协议参考当前会话中另一工作树 `F:\AI\open_source\Code\my_repository\about-qq-farm\qq-farm-bot-404-main` 的代码、夹具及 `docs/travel-protocols.md`；目标系统实施时仍以目标机当前 QQ 客户端、实测 HAR/WS 和官方生成编码器校核版本相关字段。跨工作树的路径仅用于本次移植定位，不是目标仓库的依赖。

> **2026-12-13 更新**　下文保留移植前的判断和计划。当前实现、插件入口、游历地图、未完成项及补样优先级见[川蜀纪行开发地图](chuanshu-development-map.md)。

## 1. 现状判断

### 1.1 目标仓库现状

只读检查目标仓库的 Git 与源码后，确认：

- Git 当前分支为 `master...origin/dev`；工作区已有 `AGENTS.md` 修改，本方案不覆盖或重置该修改。最近提交包含 `0bf6225` 等常规功能修复；目标仓库历史里未检出用户所贴 `feat(activity): 接入川蜀纪行协议、宠物旅行读写与自动化` 这条提交。
- 当前参考工作树没有 `.git` 元数据，无法核验用户提供的功能提交 SHA、作者、父提交及精确 diff；本方案用提交摘要作为模块范围说明，并以可读源码和 fixture 为细节依据。
- 目标 `core/src` 未发现 `TravelService`、旅行 service、旅行 API route、旅行自动化开关或旅行专用前端 store。
- 目标已有活动中心、`pet-diary` 活动 service、统一 `ActivityService` proto、账号 Worker IPC 和 Vue/Pinia 活动页面，可作为接线范式。
- 目标活动中心里 `travel` 是既有“千星游记/Season”页签语义的一部分。川蜀纪行应使用独立 `chuanshu` / `pet-travel` 名称，避免误绑定到 `SeasonService` 或污染千星游记。
- 目标存在的活动专用后台周期任务较少，不能只加配置字段；还要完成 Worker 启停、重配置、全局自动化互斥与活动窗口校验。

本文件参考的代码实现位于当前工作区（`F:\AI\open_source\Code\my_repository\about-qq-farm\qq-farm-bot-404-main`）的 `core/src/services/activity-center/travel.ts`、`core/src/services/travel-auto.ts`、`core/src/proto/travelpb.proto`、`core/src/proto/cardbookpb.proto` 和 `core/tests/`。用户提供的提交摘要与该实现的模块分层一致。目标仓库分支本身没有该提交；实现时请把这份文档和参考代码作为移植材料，不要把目标 `master` 当前状态误认为已带有这些功能。

### 1.2 技术接入路径

目标是 TypeScript/Node.js 后端、Express API、按账号隔离的 Worker/IPC，以及 Vue 3 + Pinia 前端。大致数据流为：

```text
Vue 页面 / Pinia store
  → Express activity-center routes（x-account-id）
  → runtime/data-provider.ts
  → worker-manager IPC → core/worker.ts method dispatch
  → activity-center service
  → protobufjs types + sendMsgAsync + 当前账号 WebSocket
  → QQ 服务端
```

自动化从已登录的账号 Worker 启动，通过同一 service/协议和 `runExclusiveAutomationTask` 执行；不从前端定时发写请求。

| 职责 | 目标系统现有入口 | 拟新增/调整 |
| --- | --- | --- |
| 协议文件与类型注册 | `core/src/proto/`、`core/src/utils/proto.ts` | `travelpb.proto`、`cardbookpb.proto`；加入 loader 与 lookup 类型 |
| 旅行领域服务 | `core/src/services/activity-center/`、`core/src/services/activity-center.ts` | 新建 `travel.ts`；实例化 service 并导出读写方法 |
| 账号 IPC | `core/src/runtime/data-provider.ts`、`core/src/core/worker.ts`、`core/src/runtime/worker-manager.ts` | 每个旅行方法都补 provider 映射、Worker dispatch 和适当 API timeout |
| HTTP API | `core/src/controllers/admin/activity-center/` | 新建 `travel-routes.ts` 并在 `activity-center/index.ts` 挂载 |
| 活动目录与路由键 | `core/src/services/activity-gameplay-registry.ts`、`web/src/stores/activity-center.ts` | 添加唯一 `chuanshu` gameplay/detail target 与 ID 映射，不复用现有 `travel` |
| 活动中心 UI | `web/src/views/ActivityCenter.vue`、`web/src/views/activity-center/ActivityDirectoryPage.vue`、`web/src/components/activity/gameplays/` | 添加川蜀活动卡片、战令页和独立 store/组件 |
| 个人旅行 UI | `web/src/router/menu.ts`、个人页组件 | 新增常驻“个人 → 宠物旅行”入口与面板 |
| 自动设置 | `core/src/types/config.ts`、`core/src/models/store/shared-state.ts`、`core/src/config/account-config-rules.ts`、`web/src/stores/setting.ts`、`web/src/components/settings/AccountFeatureSettings.vue` | 增加按账号保存的旅行开关、默认值、窗口归一化和设置 UI |
| 周期任务 | `core/src/core/worker.ts`、`core/src/services/automation-lock.ts` | 新增 `travel-auto.ts` 与 Worker timer 生命周期接线 |
| 配置/素材 | `core/src/activity-data/`、`web/public/activity-assets/` | 添加旅行数据目录、素材索引与 SHA-256 清单 |

目标的 `activity-center-routes.ts` 是兼容转发入口，新增活动 route 应放在 `core/src/controllers/admin/activity-center/` 的模块注册体系，不要把业务处理塞进兼容文件。

## 2. 协议模型与已知证据

### 2.1 服务拆分

宠物旅行不是单一 `ActivityService`：

| 服务 | 作用 | 主要方法/用法 |
| --- | --- | --- |
| `gamepb.travelpb.TravelService` | 旅行状态、行程动作、信件、日记、邀请和食物购买 | `GetTravelInfo`、`GetTravelRedDot`、`ClaimInitialItem`、`GetDiaries`、`ListSentInvites`、`ListReceivedInvites`、`PlaceItem`、`SendInvite`、`ClaimLetter`、`ClaimSettle`、`BuyGoods` |
| `gamepb.dogpb.DogService` | 宠物犬守护状态 | `GetDogInfo`、`WithdrawDog`、`DeployDog`。目标已有 `dogpb.proto`，先核对现有类型能否直接复用 |
| `gamepb.cardbookpb.CardBookService` | 明信片册、每日赠送/索要配额、好友持卡和碎片解锁 | `GetCardBook`、`GetDailyQuota`、`GetFriendCardCounts`、`UnlockCardByFragment`。目标目前缺 `cardbookpb.proto` |
| `gamepb.activitypb.ActivityService` | 活动目录与川蜀纪行成长基金 | `List` 读取活动和 `growth_fund`；`Operate` 的 `operate_type=76` 实测用于领可领取档位 |

活动目录查询与旅行状态查询分开：`ActivityService.List` 识别活动/读取战令，`TravelService.GetTravelInfo` 才是旅行状态主数据源。地图、食物、宠物、明信片等静态描述来自本地活动配置，不应依赖运行时 CDN。

### 2.2 关键字段语义

实现 DTO 前先将这些容易误用的差异写入注释和测试：

- `TravelData.status` 是行程序号：首次出发后可为 `1`，下一次出发可变成 `2`；它不是“旅行中”状态。旅行中判断以 `trip.dog_states[].state === 2` 为主，`end_time` / `remainingSec` 为辅。
- 结算待领不能由 `status` 单独判断。参考实现以 `settle.cities` 非空、未出现已领标记 `settle.field_1`（`0x65`）及未命中本进程已领取集合共同判定；服务端偶尔会对已领取结算返回旧数据。`ClaimSettle` 的 `1049013` / “没有可领取的结算”按“已处理”分支刷新状态，避免自动流程永久卡住。
- `trip.owned_dogs` 中的 `field 2` 是狗休息结束时间戳；`trip.dog_states[].field 2` 才是状态枚举。参考代码中状态 `0=空闲、2=旅行、3=休息、4=疲劳`，在目标当前协议/客户端版本上仍需 fixture 核对。
- 好友邀请项状态参考值：`1=可邀请、3=旅行中、4=疲劳、6=已同行`。收到邀请与已发送列表结构不同，分别建 DTO，不要将扁平 received invite 强转为 `{friend,state}`。
- `PlaceItem` 的请求字段 1/2/3 分别为食物、玩具、狗；同游参数在字段 4/5/6（邀请人 uid、标志位、邀请码）。无玩具时省略玩具子消息。
- `SendInviteRequest.uid` 是外层 `bytes`，内容为 uid 的 protobuf varint；这和 `int64 uid` 的常规编码不同，需要专门编码器及固定 HEX 测试。
- `GetTravelInfo` 的 `remaining` 是投入后的库存；宠物来信在 `TravelData.letters`；日记 `GetDiaries` 的 0 字节回包可表示空列表。
- 明信片是否已拥有要合并卡册数据与背包兜底：参考实现从 `GetCardBook` 读取持卡，从 `ItemService.Bag` 读取卡片/碎片/钱包；卡册为空时也可能收到 0 字节回包。
- `GetMap` 的空请求/空回包已在参考抓包观察到。地图目前应由本地 `TravelCity` 等配置表生成，再用日记中的城市补“已发现”状态；不要把空回包当服务故障，也不要声称地图数据来自动态接口。
- 日记正文带 `<b>` 与 `<color=#rrggbb>` 标记。服务端将其转为安全的文本 segment，前端以普通文本和样式展示，不直接插入原始 HTML。

### 2.3 川蜀纪行活动与战令

参考数据为活动组 `2026122500`、主活动 `2026122501`、类型 `23`。参考抓包中的时间为 `1796954400` 至 `1799510399`（UTC+8 对应 2026-12-11 至 2027-01-09）。这些是样本版本数据，不应作为永久活动时间写死：目标应优先解析 `ActivityService.List` 返回的 `begin_time/end_time`，并使用 `getServerTimeSec()`；若服务端不返回有效时间，再使用经过本版本核对的本地配置。

- 战令数据来自 `ActivityService.List` 返回节点的 `growth_fund`（参考协议 `ActivityData` 字段 122）。档位状态 `1=未达成、2=可领、3=已领`。
- `operate_type=76` 实测一次领取当前全部可领取档位，不能在面板里逐档构造请求。
- `operate_type=75` 是同类型成长基金解锁 selector 的参考映射，但川蜀该操作未在样本中实测，且样本需要钻石；不要在第一期自动化中实现或开放付费解锁。
- 参考样本中 `operate_type=101` 的语义和参数字段未确认。未有证据前不实现、不暴露、不自动尝试。
- `TravelService.AcceptInvite/RefuseInvite` 在参考代码中也是按同构假设暂接，方法名/参数未通过收到邀请的抓包验证。上线前将其保持显式标注/受控，并用待验证 invite fixture 验证；不要把猜测当成确证协议。

协议目录只涵盖样本版本确定的字段。添加字段时保留未知字段为 `field_N`，只根据抓包或官方 encoder 确认后再命名。静态协议重构、模拟响应、重编码相同不等于真实请求成功。

## 3. 服务 DTO 与 API 契约

建议旅行 service 负责把 protobuf/config/bag 聚合为稳定 DTO；route 只做 account 解析和参数转发；前端不直接解 protobuf，也不拼协议字段。

### 3.1 读取接口

| HTTP | 目的 |
| --- | --- |
| `GET /api/activity-center/travel` | 旅行主 DTO：活动状态、服务端时间、行程、狗、食物、玩具、来信、结算待领、邀请/同游、城市、明信片、卡册、藏品与钱包 |
| `GET /api/activity-center/travel/map` | 由配置与日记归一化的地图；无动态协议证据时使用本地数据 |
| `GET /api/activity-center/travel/diaries` | 日记列表、奖励、富文本 segments、城市与同游信息 |
| `GET /api/activity-center/travel/pass` | 活动战令 `growth_fund`：标题、时间、解锁状态、进度、档位状态/奖励/条件 |
| `GET /api/activity-center/travel/card/holders?cardId=<id>` | 查看某明信片好友持有数量，只读查询 |

### 3.2 写接口

所有路由继续使用目标现有的 `withAccount` 和 `x-account-id` 约定；动作统一进入同一个领域 service 和写请求串行器。

| HTTP | 请求体/动作 | 后端复核 |
| --- | --- | --- |
| `POST /api/activity-center/travel/place` | `{foodId, toyId?, dogId, foodCount?, toyCount?, companionUid?, inviteCode?}` | 活动有效、食物/狗存在；守护狗先收回；同游参数完整；由服务端响应确认已出发 |
| `POST /api/activity-center/travel/invite/send` | `{uid}` | 正整数 uid；非 `status=1` 时回读邀请列表确认是否已创建 |
| `POST /api/activity-center/travel/invite/accept` / `refuse` | `{uid}` | 按目标版本验证实际方法名与回包结构；未验证前标记为待验证功能 |
| `POST /api/activity-center/travel/initial/claim` | 无 | 幂等领取初始道具，完成后更新旅行状态 |
| `POST /api/activity-center/travel/letter/claim` | 无 | 仅有 `state=1` 待领信件时发送 `ClaimLetter` |
| `POST /api/activity-center/travel/settle/claim` | 无 | 仅有待领结算时发送 `ClaimSettle`；处理已领错误码后刷新 |
| `POST /api/activity-center/travel/pass/claim` | 无 | 仅 `state=2` 时 `ActivityService.Operate` 76 领取；结果回读档位 |
| `POST /api/activity-center/travel/food/buy` | `{goodsId, count}` | 商品须来自配置/服务端目录，数量不超限；按真实货币和库存校验，不默认钻石 |
| `POST /api/activity-center/travel/dog/withdraw` / `deploy` | deploy 为 `{dogId}` | `DogService` 守护互斥和宠物校验；之后回读狗状态 |
| `POST /api/activity-center/travel/card/unlock` | `{cardId}` | 明信片必须存在于卡册配置；碎片数量由服务端判定；失败保留中文原因 |

参考实现错误层将服务端 `error_code/error_message` 映射成活动业务错误，并把中文业务原因透传到界面。目标错误处理要沿用 `handleActivityApiError`，不能把业务拒绝吞成空 DTO。

### 3.3 归一化对象

最低限度的主 DTO 建议包含：

```text
activityId/groupId/title/active/startTime/endTime/serverTime
trip(status,dogId,beginTime,endTime,remainingSec,food,toy,remaining,settlePending)
dogs(id,name,speed,state,unlocked,busy,restEndTime,restRemainingSec,fatigued,guarding)
foods(id,level,unlockLevel,unlocked,owned,travelMinutes,price,currency,shop)
toys(id,count,rarity)
letters(state,letterId,createdAt,rewards)
invites(sent,received,companions,inviteCode,inviteDeadline,inviteOpen)
cities/cards/collection/diaries/cardChip/cardQuota/wallet
```

配置项名称、图片路径、物品 ID 和奖励必须来自当前官方配置/资源，而非手写猜测。未知字段可以在 service 的私有解析结构中保留，但不必暴露给 UI。

## 4. 自动化流程

### 4.1 按账号配置

建议在目标 `AutomationConfig` 增加以下字段（名称可按现有命名调整，但 server/store/UI/worker 必须一致）：

```text
travel_auto_enabled                 主开关，默认 false
travel_auto_claim_letter            自动领宠物来信
travel_auto_claim_settle            自动领游历结算
travel_auto_claim_pass              自动领战令
travel_auto_start_trip              自动出发
travel_auto_buy_food                为出发自动购买缺货食物
travel_auto_buy_allow_gold          允许金币，默认 true
travel_auto_buy_allow_coupon        允许点券，默认 false
travel_auto_buy_allow_diamond       允许钻石，默认 false
travel_auto_guard_swap              高旅行加成狗正在守护时收回并在出发后补另一只狗看护
```

建议默认：主开关 `false`；领奖/出发子开关可默认 `true`（仍受主开关约束）；允许货币仅金币。钻石与点券明确默认 `false`。所有自动购买在后端重新检查商品、报价、货币、余额和单次上限；前端禁用态不是安全校验。

字段要同时补到 `core/src/types/config.ts`、`core/src/models/store/shared-state.ts` 的 `DEFAULT_ACCOUNT_CONFIG.automation`、配置校验/归一化、Web settings 类型/默认值和账号设置表单。目标 `ALLOWED_AUTOMATION_KEYS` 从默认对象生成，因此默认对象及配置迁移兼容也要一起检查。字段持久化到账号配置，不放全局配置。

### 4.2 单轮执行顺序

旅行自动化应是独立的 `core/src/services/travel-auto.ts`，依赖 service 方法注入，保持可单测；顺序参考：

1. 检查 Worker 已登录、账号仍有效、旅行主开关/对应子开关开启、服务端时间位于活动有效窗口。
2. 读取全量旅行 DTO；状态读取失败时终止本轮，不发送写请求。
3. 若开启领信，最多逐封处理一轮上限（参考值 5 封），每次成功后间隔约 800ms 并重读状态。
4. 若有待领结算且结算开关开启，调用 `ClaimSettle`。若成功或服务端报告“已领”，重新读状态；读取失败则本轮停止，不再出发。
5. 若战令有 `state=2` 档位且自动领奖开启，调用 selector 76；按回包重读战令/活动状态。
6. 若开启出发：再次刷新，确认没有 `dog.state=2` 或有效旅行剩余时长，没有待领结算，且活动仍有效。
7. 从已解锁且可出发（空闲、未旅行、非休息、非疲劳、非守护）的狗中按 `speed`/配置旅行加点降序选一只。高加成狗在守护时，仅在 `travel_auto_guard_swap` 开启时先 `WithdrawDog`，之后重读状态。
8. 选择已解锁食物中等级/品质较高的一种；库存为零时，只有自动购买和该商品货币白名单都开启才买。买完重读背包核实库存仍足够，并再次确认被选的狗状态未变化。
9. 选有库存的玩具（优先品质高者）；全无库存时不带玩具。调用 `PlaceItem` 后再次读旅行状态，确认服务端已接受出发。若刚才收回守护狗且换岗开关开启，出发后重读，再选择另一只空闲狗 `DeployDog` 补看护。
10. 记录每步成功/跳过/失败及原因；同一天相同 skip reason 去重。单步写失败不自动对同一请求重试，留到下一轮状态确认后处理。

### 4.3 计时器、互斥和活动结束

参考实现采用每 10 分钟一轮、相位错开 3 分钟、登录后首次延迟约 170 秒，并与 `runExclusiveAutomationTask` 共享全局任务互斥。目标可以据现有网络节奏调整周期，但应满足：

- 在 `core/src/core/worker.ts` 的业务循环启动处仅对登录就绪账号注册 timer；遵循 `workerScheduler` 生命周期。
- 自动配置从主进程热更新后，立即重建/清理 travel timer；不能等 Worker 重启或保留旧 interval。
- 每次 tick、排程注册、账号启动/配置加载时重复校验活动时间及开关。活动开始前或结束后不得排程/发送写操作。
- 窗口规则集中定义于 `core/src/config/travel-activity-window.ts`，同时用于 DTO、服务动作、配置归一化、设置页入口显隐、路由/直达访问与 timer。时间使用服务端秒，不靠浏览器本地猜测时区。
- 活动结束时把所有旅行开关持久化归一化为 `false` 并取消现有 timer；应用启动和配置重载时再次执行归一化，防止历史配置恢复后自动重启。
- 注册前明确 `begin/end` 的包含关系、秒/毫秒单位、无效/缺失时间行为，并为 `begin-1 / begin / end / end+1` 写边界测试。活动列表保留历史卡片，结束后置灰禁入，不因隐藏自动化设置而删除卡片。

## 5. 前端页面与素材

### 5.1 独立 store 和入口

参考实现使用 `web/src/stores/travel.ts` 管理旅行 DTO、请求、写操作、账户切换版本号和待处理动作，不把所有字段塞进目标已有的巨型活动快照。Store 的 API base 使用 `/api/activity-center/travel`，统一附 `x-account-id`，写成功后重读状态或使用服务端回传 snapshot。

界面分两处：

- **个人 → 宠物旅行**：常驻入口，呈现出发/同游、游历地图、旅行纪念、游历日记；具体可用页签按目标现有布局整合。页面只消费 DTO，所有写操作走后端上述 route。
- **活动中心 → 川蜀纪行**：按 `2026122501` / 组 `2026122500` 识别活动卡片，提供战令档位、奖励与可领取状态。页面展示完整开始/结束日期和服务端时间；未开始/结束置灰并阻断详情直达。

目标 `activity-gameplay-registry.ts` 应增加独立 gameplay `chuanshu` 和 `detailTarget='chuanshu'`；Web 的 activity DTO normalizer、目录适配器、gameplay module registry、`ActivityCenter.vue` 及路由都要同步识别。别用现有 `travel` 值代替，因为那指向 Season/千星游记页面。

页面要分别处理无账号、加载、无数据、协议读取失败、活动未开始/进行中/已结束；按钮在 mutation pending 时禁用。切换账号/离开页面后忽略旧请求响应，成功写操作刷新服务端数据，避免旧 snapshot 覆盖真实状态。

### 5.2 目录数据与图片

旅行配置建议新增 `core/src/activity-data/travel-2026122501.json`，参考表包含城市、宠物犬、食物、玩具、技能、明信片、藏品、奖励和文本模板。参考工作树当前 JSON/测试覆盖 11 城、40 张明信片、10 种食物、5 种玩具；其 `docs/travel-protocols.md` 旧表格写 4 种玩具，属于文档与代码/测试漂移。旧文档还提及 `tools/build-travel-data.js`，当前工作树未找到该生成脚本及其 `Travel*.json` 输入源；迁移时以已检视 JSON 和固定测试为实际依据，需自行维护可复现的生成流程或将静态 JSON 视为源文件。目标要用当前官方配置重新核实 ID/名称/数量，而非把样本数量当协议约束。

素材按目标 `AGENTS.md` 规定落入 `web/public/activity/<slug>/`，同时目标参考代码/已有 static server 约定可能使用 `web/public/activity-assets/<slug>/`。实施前先核对目标的实际 public URL 映射，选定单一目录和 URL 前缀，并令 DTO、资源映射和前端组件一致。不能把两个路径混用。协议路径动态映射的本地文件名属于契约；保留前缀、目录映射，记录每张图的来源 URL 和 SHA-256，运行完整性测试。

参考脚本入口为 `tools/download-travel-assets.js`，素材路径解算可参考 `web/src/components/activity/gameplays/chuanshu/assets.ts`。页面/自动化运行时不联网下载素材。

## 6. 实施分期与目标文件清单

### 阶段 A：补协议与回放证据

1. 按目标当前 QQ 小程序版本取得一份脱敏的旅行状态、出发、结算、来信、邀请、宠物守护、卡册与战令样本；说明 QQ/微信平台、客户端版本与捕获时间。
2. 在 `core/src/proto/travelpb.proto` 和 `cardbookpb.proto` 中只定义有证据的字段，依赖 `corepb.proto` 的公共 Item；未知字段保留 `field_N`。
3. 修改 `core/src/utils/proto.ts`：加入文件加载顺序和 `root.lookupType` 注册；验证包含 import 的 proto 都能加载。
4. 添加脱敏固定 HEX 到 `core/tests/fixtures/travel-capture.json` 或目标约定夹具；验证请求编码、回包字段及关键 `roundtrip`。Invite 接受/拒绝及成长基金付费解锁缺实测时应标成待确认，不纳入第一阶段。

### 阶段 B：后端只读与写 service

1. 新建 `core/src/services/activity-center/travel.ts`，通过依赖注入接入 `types/sendMsgAsync/getBag/getBagItems/getServerTimeSec/itemDto/businessError/serializeMutation`。
2. 先实现 `getTravelActivity`、`getTravelMap`、`getTravelDiaries`、`getTravelPass`。聚合 TravelInfo、背包、DogInfo、邀请、卡册、配额和目录时，单项可选查询失败应返回明确 `errors/warnings` 或 `null`，不得把读取失败伪装成库存全零。
3. 以 pure mapper 生成稳定 DTO；厘清 state、timestamp、未设置 int64 和空 body。使用目标的 long helper 将 int64 转成十进制字符串，避免 JS 精度丢失。
4. 再实现 `PlaceItem/SendInvite/ClaimLetter/ClaimSettle/BuyGoods/WithdrawDog/DeployDog/UnlockCardByFragment/Operate76`。所有写方法校验输入和活动窗口，通过串行 mutation helper；回包错误原样保留服务端中文消息。
5. 在 `core/src/services/activity-center.ts` 实例化并导出方法；新 route 模块由 `core/src/controllers/admin/activity-center/index.ts` 挂载。
6. 逐个把 endpoints 接入 `core/src/runtime/data-provider.ts`、`core/src/core/worker.ts` 的 method dispatch 和 `core/src/runtime/worker-manager.ts` 的 timeout 表。旅行综合读接口存在多个 RPC 时为其设置足够超时，但避免无限等待。

### 阶段 C：活动目录与前端

1. 添加活动 gameplay registry 新键 `chuanshu`，并处理名称/活动组/子活动 ID、时间、更新日期和活动卡片状态。
2. 建 `web/src/stores/travel.ts`，定义 DTO 类型、读取和 mutation 方法；写成功后刷新 server snapshot，按 account id 隔离 pending 请求。
3. 建宠物旅行面板、地图/纪念/日记/出发和战令组件，挂到个人页与 ActivityCenter。手工入口与自动化调用同一 API，不另写绕过限制的请求。
4. 加图片索引和摘要校验；组件在活动结束后停止刷新，页面重新可见时刷新状态，避免定时轮询覆盖手动刷新。
5. 增加时间窗、activity registry、API 路径、Store 接口、路由入口和素材 sha 的前端契约测试。

### 阶段 D：按账号自动化

1. 配置类型/默认值/归一化与账号设置 UI 增加第 4 节字段；主开关默认关，消费货币只默认允许金币。
2. 新建 `core/src/services/travel-auto.ts`，导出纯单轮函数和启动/停止 timer 函数；依赖以注入方式传入，避免单测启动 worker 或连接真实服务。
3. 在 Worker 登录完成的业务循环注册调度器；配置修改立即同步 start/stop；旅行任务以统一锁命名（例如 `travel`）运行，不与其它业务请求并发抢占。
4. 每一次写请求后回读；更新后的状态是下一项动作的唯一依据。至少记录动作、账号、结果码和简短原因，不记录凭据、完整 URL、邀请 token 或隐私字段。
5. 加活动有效期 normalize/stop：过期时清除持久化开关和 interval；对启动、配置加载、调度入口与单轮执行多处设防。

## 7. 测试与交付验收

建议测试层次如下，全部使用固定夹具或依赖注入模拟，不由测试自动连接真实游戏服务器：

| 层 | 必测内容 |
| --- | --- |
| Proto/协议回放 | `travelpb.proto` / `cardbookpb.proto` loader 成功；旅行/卡册关键 fixture 解码；`SendInvite` bytes-varint、`PlaceItem` 可选 toy 和 companion 字段、战令 76 请求 HEX 固定；int64 时间和空 body 边界 |
| Service DTO | 首次/旅行中/归家待结算/已领/休息/疲劳/守护；卡册持有与背包并集；空地图/空日记；宠物列表完整；活动 List 缺失、协议读取失败与中文 business error |
| Service mutation | 出发输入和库存校验、买食物金额/上限、没有允许货币时跳过、已领结算 1049013、宠物收回再出发、卡片碎片不足、写后读状态 |
| Worker/API | 所有 route 要 account header；provider→IPC→worker dispatch 方法名和参数一致；操作端点超时、错误返回、配置热更新 timer start/stop |
| 自动化单轮 | 顺序：领信→结算→战令→出发；每一步后重读；旅行中/结算待领/狗休息或疲劳/库存空/权限货币关闭均跳过；狗守护换岗；同一失败不重复发；skip 日志去重；单轮信件上限 |
| 活动边界/配置 | `begin-1/begin/end/end+1`；活动结束开关被归一化；历史开关不重启过期 timer；开始前不排程；账户切换和 Worker 重启 |
| Web | 五种页面入口/活动卡片状态、Store API 路径、账号切换后旧响应作废、mutation 防并发、空态/错误态/时间窗、图片路径和 SHA-256 |

交付至少包含：proto fixture + 后端单测 + API/worker 路由契约 + 自动化测试 + 类型检查 + 生产构建。可先运行：

```powershell
pnpm -C core typecheck
pnpm -C core test
pnpm -C web typecheck
pnpm -C web build
```

实际脚本名称以目标 `core/package.json` 和 `web/package.json` 为准。完成自动化检查后，桌面/移动端布局、素材裁切、真实账号数据表现与交互由用户人工验收；自动化测试只使用 fixtures。

## 8. 不要直接照搬的事项

1. **活动时间**：样本中的 2026-12-11 至 2027-01-09 只是特定版本；用服务端活动目录更新时间做依据，并记录活动更新日期。
2. **协议未知项**：`GetMap` 空回包不代表地图无配置；`AcceptInvite/RefuseInvite`、`operate_type=75/101` 的实测证据不足；不能按字段顺序或相近活动猜写。
3. **状态字段**：不能拿 `TravelData.status` 作为旅行中标记；结算标志不可只看一次状态；宠物休息时间与宠物 state 分属两组 repeated 字段。
4. **消费**：自动购买的后端货币白名单必须生效，钻石/点券默认关；手工购买同样要展示价格和货币，并使用同一校验。
5. **协议架构**：川蜀 `TravelService` 和卡册 `CardBookService` 不等于 `SeasonService`。可复用 UI 组件样式，不可未经协议确认复用别的活动 service。
6. **素材**：不要把素材改名或遗漏映射；不把 CDN 作为生产页面运行时依赖。
7. **历史配置**：只隐藏设置面板不足以停任务；持久化开关、Worker timer、配置重载路径与单轮写操作都要检查活动窗口。
8. **参考文档版本**：参考 `docs/travel-protocols.md` 的部分段落早于当前代码，例如旧方法表仍称归家领取未抓到，但当前 `travelpb.proto`/service 已包含 `ClaimLetter` 与 `ClaimSettle`；该文档旧表写 4 种玩具，当前数据/测试覆盖 5 种。文档不是唯一事实源，遇到差异时逐项记录并以当前代码、fixture 及最新运行证据复核。
9. **前端/配置剩余验收**：参考个人旅行面板操作后会由 Store reload，但未见常驻低频刷新、页面可见时立即刷新/隐藏时停止的完整同步策略；活动过期可清除 timer 且配置 normalize，但仍需对目标持久化文件断言“过期后重启不会恢复开关”。活动卡对 upcoming 的禁入也要单独测，不能只验结束状态。
10. **回归测试注释**：参考自动化测试有标题写“结算→领信”、但实际期望调用次序为“领信→结算”的漂移。目标单测应明确固化本文 4.2 的动作顺序；测试名、实现注释和测试断言保持一致。

## 9. 参考资料

- 参考协议文档：`F:\AI\open_source\Code\my_repository\about-qq-farm\qq-farm-bot-404-main\docs\travel-protocols.md`
- 参考后端：`F:\AI\open_source\Code\my_repository\about-qq-farm\qq-farm-bot-404-main\core\src\services\activity-center\travel.ts`、`core/src/services/travel-auto.ts`
- 参考协议：`core/src/proto/travelpb.proto`、`core/src/proto/cardbookpb.proto`
- 参考测试：`core/tests/travel-protocol.test.js`、`core/tests/travel-auto.test.js`、`core/tests/travel-activity-window.test.js`、`web/tests/travel-chuanshu.test.mjs`
- 目标接入范式：`D:\home\qqfarm_new\qq-farm-bot\core\src\services\activity-center\pet-diary.ts`、`core/src/controllers/admin/activity-center/pet-diary-routes.ts`、`core/src/runtime/data-provider.ts`、`core/src/core/worker.ts`
