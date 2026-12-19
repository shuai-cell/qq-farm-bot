# 川蜀纪行｜开发地图

> 核对日期：2026-12-16 · 依据：`qq-farm-bot` 与 `farm-mobile` 当前工作区及离线测试；两仓均有未提交改动，状态仅代表当前文件核对结果。
> 活动组 `2026122500` / 主活动 `2026122501`（type `23`，独立键 `chuanshu`，与千星游记 `travel` 隔离）。本期窗口：`2026-12-11 10:00:00 ~ 2027-01-09 23:59:59`（UTC+8，起止秒均包含）。
> 架构、协议要点与接口契约见[实现方案](chuanshu-travel-implementation.md)；v2.0 抓包核对见[协议文档](capture-analysis/20261213_002_接口文档_宠物游历川蜀纪行密友与邮件协议_v2.0.md)。

## 1. 功能实现现状

| 模块 | 状态 | 已实现内容 | 仍缺 / 注意事项 |
| --- | --- | --- | --- |
| 协议与后端服务 | ✅ 已实现 / 🟡 部分接入 | 接入旅行、犬、卡册与活动服务；同游使用实时收到邀请的 `trip_seq` 与 `invite_uuid`；支持无玩具出发；好友持卡、清新卡、赠卡、碎片兑换、地图/日记/战令查询及卡册通知推送 | 收赠卡仅处理 Worker 已收到的 `CardGiftReceivedNotify`，手动领取后以卡册读回核实；不自动领取。非空 `GetCardInbox` wrapper 与 `AskCard` 协议未确认，索卡入口关闭；集卡领奖真实状态待抓包 |
| 后台自动化插件 | ✅ 已实现 | Worker 每 10 分钟检查；品质优先选犬，同品质再比较旅行加成；配对不高于犬品质的食物/玩具；有效邀请优先加入；指定好友剩余旅程 `<1小时` 时等待；单游后向名单内实时可邀好友补邀；守护互换先确认替补；自动购粮仅金币 | 守护替补状态是否均被服务端接受仍待规则样本；邀请去重仅在 Worker 内存 |
| Web 活动中心（战令） | ✅ 已实现 | 独立 `chuanshu` 卡片与成长基金页，区分免费/进阶两栏、积分进度条、一键领取可领档；45 秒可见轮询，活动期外置灰禁入；不开放付费解锁 | 时钟与目录页结束边界有 1 秒级细节差异（见第 2 节 #5） |
| Web 个人旅行面板 | ✅ 已实现 | 五页签支持出游、同游、地图、日记、好友持卡、碎片兑换、守护犬操作；新增赠卡通知刷新与手动领取 | 非空 Inbox 响应未确认，通知已知礼物可能不完整；索卡协议未知而禁用；视觉待人工验收 |
| Web 插件中心 | ✅ 已实现 | 「插件中心 → 宠物游历」内置配置弹窗（配置、规则、状态与日志、说明），支持局部保存、离线预配、跨账号同步基础策略（不复制开关/名单/采购与换卡目标） | 插件中心路由当前限制 `requiresAdmin: true` |
| 静态目录与素材 | ✅ 已实现 | [活动目录](../core/src/activity-data/travel-2026122501.json) 覆盖 11 城（含隐藏「熊猫基地」）、40 张明信片（10 张跨城共享、35 张 10/20 碎片可换、5 张不可换）、6 犬、10 食物、5 玩具、6 文创、30 级、19 技能；110 项活动素材与 63 条物品图均通过 SHA-256 校验 | 目录数据对应本期四川图册，跨期/新地区需另行同步 |
| Android 客户端 | 🟡 部分实现（最低运行待验收） | 活动入口、简版旅行页及插件配置页已接入；本轮修复日记数组兼容、按犬状态判断行程、辅助接口独立失败，并同步 `travel_auto_wait_friend` 与品质策略文案 | 本机缺 Gradle Wrapper/JDK 17，APK 尚未编译；地图/日记详情、同游操作、卡册及清红点未完成 |
| 卡册互动与图册领奖 | 🟡 部分接入 | 已支持持卡查询、额度、好友持卡、清新卡、赠卡、碎片兑换及门槛展示；新增通知已知赠卡的手动领取与读回核验 | 完整 Inbox 与索卡协议未确认，索卡关闭；图册真实领奖状态未实现 |

**v2.0 已完成的关键修复**（无需重复处理）：
- 独立 `GetMap` 已解析真实已访问城市与到访次数，并与按页消红点（`MarkRedDot` / `POST /reminders/view`）分离。
- 结算明细（`TravelData.f5` / `ClaimSettleReply.f2`）与日记奖励分组（`f7`）已统一，不再把红点 `101` 当作结算已领标志。
- 成长基金已拆分免费/进阶两栏（`f5`/`f6`/`f3`）、接入总进度 `f4`，领奖回执只统计本次 `f176`，不再误汇总历史档位或显示「无门槛」。
- `ActivityBodyGrowthFund.f5` 以 `achieved_tier` 表示已达档位；`Operate(101)` 的 `f202` 请求已接入“战令已读游标”动作，并通过 1→2 嵌套字段夹具验证，不领取奖励。
- 同游出发改为实时回读收邀并回填 `TravelReceivedInvite.f1` 的 `trip_seq` 与 `f9` 的定向 `invite_uuid`；`SendInviteReply.f1` 按邀请方行程序号处理，不再按成功状态枚举；`state=6` 不作同行者兜底。
- `TravelDiary.f1`/`f11`、`TravelSettlement.f3`、`TravelMapCity.f2/f5`、`TravelRewardEntry.f2` 已按 v2.0 语义落盘；`readDiaries` 等辅助查询失败统一返回 `null` 并透出 `warnings`。
- `GetFriendCardCounts` 已按顶层己方数量、条目好友数量/拥有位解码；`ClearNewCards`、`GiftCard`、`ReadEmail`、`CloseFriend`、`DeployDog.f2` 与 `Visit.EnterReason=5` 已加入协议加载和后端调用链。

## 2. 接下来要改的代码

### 2026-12-16 本轮新增与状态复核

- **Core/Web 已新增**：狗品质优先；食物/玩具按犬品质上限选择；有效收到邀请优先同游；指定好友剩余旅程严格 `<3600s` 等待；单人出发后邀请白名单中实时可邀好友。自动化与卡册协议夹具、Web 类型检查和离线测试已有本机结果，见第 4 节。
- **赠卡刷新已接通**：`CardGiftReceivedNotify` 触发账号级 `travel:update`，个人面板重读状态；新赠卡需要用户点领取，后端再读卡册确认数量变化。
- **能力边界**：`AskCard` 请求字段和非空 `GetCardInbox` wrapper 均未有协议证据；API 的 `cardCapabilities.askCard=false`，索卡按钮禁用；通知缓存不是完整收件箱。
- **Android 本轮已落盘、待构建验收**：已修改 `FarmApiClient.kt`（`travel_auto_wait_friend` 白名单、日记数组兼容）、`TravelActivityScreen.kt`（辅助接口独立失败、按 `dogs[].busy/state=2` 判断行程）、`TravelAutomationPluginScreen.kt`（等待好友开关与品质策略文案）；本机仅有 JDK 8，且仓库无 Gradle Wrapper，尚未完成 APK 编译。

### 优先修复（影响正确性或可用性）

| 序号 | 问题 | 改法 | 涉及文件 |
| --- | --- | --- | --- |
| 1 | **Android 最低运行链路源码修复已完成，APK 验收待工具链**：日记数组解析、`trip.status` 行程序号误判和辅助接口失败覆盖主状态均已修复 | 保持顶层数组/包装对象兼容；按 `dogs[].busy/state=2` 判旅行；主状态与辅助接口失败隔离。待在 JDK17/Gradle8.11.1/SDK35 环境执行 `assembleDebug` | `farm-mobile`: `FarmApiClient.kt`、`TravelActivityScreen.kt` |
| 2 | **Web 直达旅行空白与切走后继续轮询**：冷启动 `/personal?tab=travel` 时 `visitedTabs` 初始只有 `['farm']` 导致不渲染；切走页签后 `v-show` 仍保持 45 秒轮询 | 初始化把当前页签加入 `visitedTabs`；把激活状态传给面板，离开页签时暂停轮询、切回时刷新一次 | [Personal.vue](../web/src/views/Personal.vue)、[PetTravelPanel.vue](../web/src/components/pet/PetTravelPanel.vue) |
| 3 | **地图足迹与字段语义已修正**：持有跨城共享卡不会点亮未到访城市；卡与城按多对多展示；地图采用 `first_discovered_at` 与事件卡列表 | 维持 `GetMap/日记` 发现来源，熊猫基地详情展示 6 件文创（`730011–730016`） | [travel.ts](../core/src/services/activity-center/travel.ts)、[ChuanshuMapTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMapTab.vue) |
| 4 | **图册集卡领奖状态**：服务器领奖字段尚未捕获，避免把门槛误报为可领取 | 达门槛统一显示「已达门槛（领取状态未知）」 | [travel.ts](../core/src/services/activity-center/travel.ts)、[ChuanshuMemoryTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue) |

### 体验完善与端对齐

| 序号 | 问题 | 改法 | 涉及文件 |
| --- | --- | --- | --- |
| 5 | **前端时间窗细节未对齐**：目录页用 `>= endTime` 与核心闭区间（含结束秒）差 1 秒；战令页用浏览器本地时钟判断活动窗 | 统一按服务端时钟偏移与结束秒包含规则判断，直达入口同步校验有效期 | [ActivityDirectoryPage.vue](../web/src/views/activity-center/ActivityDirectoryPage.vue)、[ChuanShuActivityPanel.vue](../web/src/components/activity/ChuanShuActivityPanel.vue)、[ActivityCenter.vue](../web/src/views/ActivityCenter.vue) |
| 6 | **边界展示与防串号细节**：碎片成本区间未排除 5 张不可换卡（`cost=60`），前端 `canUnlock` 未判 `canExchange`；30 级满级 `exp=-1`；空好友列表提示「按 uid」邀请与后端名单校验冲突；`loadCardHolders` 未防切号回写 | 仅统计可换卡（10–20 碎片）并校验 `canExchange`；满级隐藏负分母；修正空名单提示；`loadCardHolders` 回写前核对当前账号 | [travel.ts](../core/src/services/activity-center/travel.ts)、[stores/travel.ts](../web/src/stores/travel.ts)、[ChuanshuMemoryTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue)、[ChuanshuTripTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue) |
| 7 | **Android 后续能力与编译验收**：活动目录、主状态、基础出发/领取代码已接入；地图/日记详情、手动同游、玩具/份数、卡册及清红点未完成 | 在 JDK17/Gradle8.11.1/SDK35 环境完成 `gradle assembleDebug`；后续仅接已存在且协议确认的操作。插件页已同步 `travel_auto_wait_friend` | `farm-mobile`: `TravelActivityScreen.kt`、`FarmApiClient.kt`、`TravelAutomationPluginScreen.kt` |
| 8 | **人工视觉与权限复核**：Web 地图图钉按坐标极值归一化，尚未与游戏实机截图对齐；插件中心路由当前 `requiresAdmin: true` | 对照游戏截图人工验收桌面/移动端地图与排版；确认普通用户是否需要插件入口 | [ChuanshuMapTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMapTab.vue)、[menu.ts](../web/src/router/menu.ts) |

## 3. 仍需补充的游戏抓包

目前只剩以下几类未抓到的协议或规则，**正常游玩遇到时顺手保留脱敏业务记录即可，不要为补样刻意付费或消耗稀有道具**：

| 优先级 | 场景 | 需要保留的数据 | 解决什么问题 |
| --- | --- | --- | --- |
| P0 | **明信片索要与完整收赠卡** | B 缺卡向 A 索要 → A 同意/拒绝；B 完整收件箱与领取；前后持卡数及额度 | 赠卡通知刷新/手动领取已接入；`AskCard`、非空 Inbox wrapper 与同意/拒绝操作仍需捕获 |
| P0 | **图册集卡门槛领奖** | 持卡达到 5/10/20/30/40 档时，未领 → 正常领取 → 重进后的卡册与物品变化 | 拿到真实已领标志和领奖方法，消除图册奖励状态误标 |
| P1 | **碎片兑换成功回包** | 正常用 10 或 20 碎片换一张缺卡的前后回读（目前只有碎片不足报错样本） | 核对 `UnlockCardByFragment` 成功回包和入册字段 |
| P2 | **少量规则复核** | ① 休息中的犬能否接替看护位；② 已有 1 名同行好友时能否再邀第三人；③ 仅得跨城共享卡或收赠卡时游戏地图是否点亮未去过的城；④ 不同犬/多份食物的实际行程时长 | 校准换岗候选条件、同游人数上限、地图点亮规则与自动接邀估算 |

> **脱敏要求**：每组记录「操作前状态 → 单次界面动作 → 回包/报错 → 操作后回读」即可；提交前去除 Cookie、Token、真实账号标识、邀请码原值、头像链接及无关流量，好友双方用 `A/B` 代替。

## 4. 代码与测试索引

- **后端**：[路由](../core/src/controllers/admin/activity-center/travel-routes.ts) · [领域服务](../core/src/services/activity-center/travel.ts) · [自动化](../core/src/services/travel-auto.ts) · [活动窗口与配置](../core/src/config/travel-activity-window.ts) · [协议](../core/src/proto/travelpb.proto) / [卡册协议](../core/src/proto/cardbookpb.proto) / [基金结构](../core/src/proto/milk-tea.proto)
- **Web**：[Store](../web/src/stores/travel.ts) · [战令页](../web/src/components/activity/ChuanShuActivityPanel.vue) · [个人旅行面板](../web/src/components/pet/PetTravelPanel.vue) · [插件配置](../web/src/components/plugins/TravelAutomationPlugin.vue)
- **Android**：外部仓库 `farm-mobile` 下 `FarmApiClient.kt`、`ActivityCenterScreen.kt`、`TravelActivityScreen.kt`、`PluginCenterScreen.kt`、`TravelAutomationPluginScreen.kt`
- **专项测试实测（2026-12-14）**：
  - Core 川蜀与协议夹具：当前临时编译产物验证旅行协议/卡册 **47/47**、自动化 **33/33** 通过；Core 非增量 TypeScript 检查通过。
  - Web 川蜀专项：本轮卡册策略 **4/4**、插件 **6/6**，Vue 非增量 TypeScript 检查通过；全量 Web 单文件离线测试此前已逐个通过。
  - Core TypeScript 检查通过（`pnpm exec tsc --noEmit --incremental false`）。
  - Web 生产构建因本机 esbuild 子进程 `spawn EPERM` 未完成；`pnpm run typecheck` 的增量缓存写入也被本机 `EPERM` 拦截，非增量 Vue 类型检查已通过。
  - Android：本机仅检测到 JDK 8，仓库无 `gradlew`，无法执行 `gradle assembleDebug`；未完成 APK 编译验收。已完成源码差异审阅与 Kotlin 改动的 `git diff --check`。
