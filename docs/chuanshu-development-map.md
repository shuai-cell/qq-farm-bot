# 川蜀纪行｜开发地图

> 核对日期：2026-12-14 · 依据：`qq-farm-bot` `05088b8` + 当前工作区、`farm-mobile` `428357d` + 当前工作区。
> 活动组 `2026122500` / 主活动 `2026122501`（type `23`，独立键 `chuanshu`，与千星游记 `travel` 隔离）。本期窗口：`2026-12-11 10:00:00 ~ 2027-01-09 23:59:59`（UTC+8，起止秒均包含）。
> 架构、协议要点与接口契约见[实现方案](chuanshu-travel-implementation.md)；v2.0 抓包核对见[协议文档](capture-analysis/20261213_002_接口文档_宠物游历川蜀纪行密友与邮件协议_v2.0.md)。

## 1. 功能实现现状

| 模块 | 状态 | 已实现内容 | 仍缺 / 注意事项 |
| --- | --- | --- | --- |
| 协议与后端服务 | ✅ 已实现 | 接入 `TravelService`、`DogService`、`CardBookService`、`ActivityService`、`EmailService`；同游回填 `trip_seq` 与定向 `invite_uuid`，支持无玩具出发；卡册好友持卡、清新卡标记、赠卡、读信、密友、看护犬换岗与访问原因均已落盘，局部查询失败返回 `warnings` | 图册领奖协议、卡册索要/收件箱业务仍待补抓包 |
| 后台自动化插件 | ✅ 已实现 | 账号 Worker 独立定时任务（每 10 分钟），19 项按账号配置；支持领回信、领结算、领基金、指定缺卡碎片兑换、三种派犬策略、先确认替补上岗再派原看护犬、缺货仅金币补粮、接邀同游、首小时窗口补邀；到期自动停任务并关开关 | 邀请/换卡尝试去重仅在 Worker 内存；接邀时长对比为单份食物基础时长估算 |
| Web 活动中心（战令） | ✅ 已实现 | 独立 `chuanshu` 卡片与成长基金页，区分免费/进阶两栏、积分进度条、一键领取可领档；45 秒可见轮询，活动期外置灰禁入；不开放付费解锁 | 时钟与目录页结束边界有 1 秒级细节差异（见第 2 节 #5） |
| Web 个人旅行面板 | ✅ 已实现 | 「个人 → 旅行」五页签（出游、同游、游历日记、游历地图、旅行纪念）；支持看护收回/部署、多份食物与可选玩具出发、金币买粮、领初始行囊/来信/结算、按页清红点、好友持卡查询与碎片换卡 | 冷启动直达空白、切页后轮询未停、地图足迹误判（见第 2 节 #2、#3） |
| Web 插件中心 | ✅ 已实现 | 「插件中心 → 宠物游历」内置配置弹窗（配置、规则、状态与日志、说明），支持局部保存、离线预配、跨账号同步基础策略（不复制开关/名单/采购与换卡目标） | 插件中心路由当前限制 `requiresAdmin: true` |
| 静态目录与素材 | ✅ 已实现 | [活动目录](../core/src/activity-data/travel-2026122501.json) 覆盖 11 城（含隐藏「熊猫基地」）、40 张明信片（10 张跨城共享、35 张 10/20 碎片可换、5 张不可换）、6 犬、10 食物、5 玩具、6 文创、30 级、19 技能；110 项活动素材与 63 条物品图均通过 SHA-256 校验 | 目录数据对应本期四川图册，跨期/新地区需另行同步 |
| Android 客户端 | ⚠️ 部分实现 | 活动中心有旅行简版（基础出发、收回看护、领奖、基金）；插件中心已接入 19 项配置与局部保存 | 存在数组解析与行程状态 Bug（见第 2 节 #1）；缺地图、日记、卡册、同游、消红点与插件日志；尚未编译验收 |
| 卡册互动与图册领奖 | 🟡 部分接入 | 已支持读卡册、查额度、好友真实持卡数、清除新卡标记、赠卡、碎片解锁与 5/10/20/30/40 档门槛展示 | 收赠卡/索要闭环与图册真实领奖状态仍待补抓包 |

**v2.0 已完成的关键修复**（无需重复处理）：
- 独立 `GetMap` 已解析真实已访问城市与到访次数，并与按页消红点（`MarkRedDot` / `POST /reminders/view`）分离。
- 结算明细（`TravelData.f5` / `ClaimSettleReply.f2`）与日记奖励分组（`f7`）已统一，不再把红点 `101` 当作结算已领标志。
- 成长基金已拆分免费/进阶两栏（`f5`/`f6`/`f3`）、接入总进度 `f4`，领奖回执只统计本次 `f176`，不再误汇总历史档位或显示「无门槛」。
- `ActivityBodyGrowthFund.f5` 以 `achieved_tier` 表示已达档位；`Operate(101)` 的 `f202` 请求已接入“战令已读游标”动作，并通过 1→2 嵌套字段夹具验证，不领取奖励。
- 同游出发改为实时回读收邀并回填 `TravelReceivedInvite.f1` 的 `trip_seq` 与 `f9` 的定向 `invite_uuid`；`SendInviteReply.f1` 按邀请方行程序号处理，不再按成功状态枚举；`state=6` 不作同行者兜底。
- `TravelDiary.f1`/`f11`、`TravelSettlement.f3`、`TravelMapCity.f2/f5`、`TravelRewardEntry.f2` 已按 v2.0 语义落盘；`readDiaries` 等辅助查询失败统一返回 `null` 并透出 `warnings`。
- `GetFriendCardCounts` 已按顶层己方数量、条目好友数量/拥有位解码；`ClearNewCards`、`GiftCard`、`ReadEmail`、`CloseFriend`、`DeployDog.f2` 与 `Visit.EnterReason=5` 已加入协议加载和后端调用链。

## 2. 接下来要改的代码

### 优先修复（影响正确性或可用性）

| 序号 | 问题 | 改法 | 涉及文件 |
| --- | --- | --- | --- |
| 1 | **Android 接口解析与行程判断错误**：`travelGet` 只按对象解 `data`，导致返回数组的 `/diaries`、`/card/holders` 读不到；行程状态仍按 `trip.status > 0` 判断（该字段是行程序号，不是旅行中标志） | 区分数组/对象响应或直接复用主响应数据；旅行中改按 `dogs[].busy` 判断 | `farm-mobile`: `FarmApiClient.kt`、`TravelActivityScreen.kt` |
| 2 | **Web 直达旅行空白与切走后继续轮询**：冷启动 `/personal?tab=travel` 时 `visitedTabs` 初始只有 `['farm']` 导致不渲染；切走页签后 `v-show` 仍保持 45 秒轮询 | 初始化把当前页签加入 `visitedTabs`；把激活状态传给面板，离开页签时暂停轮询、切回时刷新一次 | [Personal.vue](../web/src/views/Personal.vue)、[PetTravelPanel.vue](../web/src/components/pet/PetTravelPanel.vue) |
| 3 | **地图足迹与字段语义已修正**：持有跨城共享卡不会点亮未到访城市；卡与城按多对多展示；地图采用 `first_discovered_at` 与事件卡列表 | 维持 `GetMap/日记` 发现来源，熊猫基地详情展示 6 件文创（`730011–730016`） | [travel.ts](../core/src/services/activity-center/travel.ts)、[ChuanshuMapTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMapTab.vue) |
| 4 | **图册集卡领奖状态**：服务器领奖字段尚未捕获，避免把门槛误报为可领取 | 达门槛统一显示「已达门槛（领取状态未知）」 | [travel.ts](../core/src/services/activity-center/travel.ts)、[ChuanshuMemoryTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue) |

### 体验完善与端对齐

| 序号 | 问题 | 改法 | 涉及文件 |
| --- | --- | --- | --- |
| 5 | **前端时间窗细节未对齐**：目录页用 `>= endTime` 与核心闭区间（含结束秒）差 1 秒；战令页用浏览器本地时钟判断活动窗 | 统一按服务端时钟偏移与结束秒包含规则判断，直达入口同步校验有效期 | [ActivityDirectoryPage.vue](../web/src/views/activity-center/ActivityDirectoryPage.vue)、[ChuanShuActivityPanel.vue](../web/src/components/activity/ChuanShuActivityPanel.vue)、[ActivityCenter.vue](../web/src/views/ActivityCenter.vue) |
| 6 | **边界展示与防串号细节**：碎片成本区间未排除 5 张不可换卡（`cost=60`），前端 `canUnlock` 未判 `canExchange`；30 级满级 `exp=-1`；空好友列表提示「按 uid」邀请与后端名单校验冲突；`loadCardHolders` 未防切号回写 | 仅统计可换卡（10–20 碎片）并校验 `canExchange`；满级隐藏负分母；修正空名单提示；`loadCardHolders` 回写前核对当前账号 | [travel.ts](../core/src/services/activity-center/travel.ts)、[stores/travel.ts](../web/src/stores/travel.ts)、[ChuanshuMemoryTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue)、[ChuanshuTripTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue) |
| 7 | **Android 功能补齐与编译验收**：旅行页仅为简版，缺地图、日记详情、卡册与好友持卡、手动同游、玩具/份数与消红点；插件页缺状态日志与跨账号同步 | 按移动端交互逐步补齐，并在配置好 JDK 17 / Gradle / Android SDK 35 的环境完成构建验收 | `farm-mobile`: `TravelActivityScreen.kt`、`TravelAutomationPluginScreen.kt` |
| 8 | **人工视觉与权限复核**：Web 地图图钉按坐标极值归一化，尚未与游戏实机截图对齐；插件中心路由当前 `requiresAdmin: true` | 对照游戏截图人工验收桌面/移动端地图与排版；确认普通用户是否需要插件入口 | [ChuanshuMapTab.vue](../web/src/components/activity/gameplays/chuanshu/ChuanshuMapTab.vue)、[menu.ts](../web/src/router/menu.ts) |

## 3. 仍需补充的游戏抓包

目前只剩以下几类未抓到的协议或规则，**正常游玩遇到时顺手保留脱敏业务记录即可，不要为补样刻意付费或消耗稀有道具**：

| 优先级 | 场景 | 需要保留的数据 | 解决什么问题 |
| --- | --- | --- | --- |
| P0 | **明信片索要与收赠卡** | B 缺卡向 A 索要 → A 同意/拒绝；B 收件箱领卡；前后持卡数与每日额度 | 已完成赠卡发送，仍需补齐索要/收件箱动作 |
| P0 | **图册集卡门槛领奖** | 持卡达到 5/10/20/30/40 档时，未领 → 正常领取 → 重进后的卡册与物品变化 | 拿到真实已领标志和领奖方法，消除图册奖励状态误标 |
| P1 | **碎片兑换成功回包** | 正常用 10 或 20 碎片换一张缺卡的前后回读（目前只有碎片不足报错样本） | 核对 `UnlockCardByFragment` 成功回包和入册字段 |
| P2 | **少量规则复核** | ① 休息中的犬能否接替看护位；② 已有 1 名同行好友时能否再邀第三人；③ 仅得跨城共享卡或收赠卡时游戏地图是否点亮未去过的城；④ 不同犬/多份食物的实际行程时长 | 校准换岗候选条件、同游人数上限、地图点亮规则与自动接邀估算 |

> **脱敏要求**：每组记录「操作前状态 → 单次界面动作 → 回包/报错 → 操作后回读」即可；提交前去除 Cookie、Token、真实账号标识、邀请码原值、头像链接及无关流量，好友双方用 `A/B` 代替。

## 4. 代码与测试索引

- **后端**：[路由](../core/src/controllers/admin/activity-center/travel-routes.ts) · [领域服务](../core/src/services/activity-center/travel.ts) · [自动化](../core/src/services/travel-auto.ts) · [活动窗口与配置](../core/src/config/travel-activity-window.ts) · [协议](../core/src/proto/travelpb.proto) / [卡册协议](../core/src/proto/cardbookpb.proto) / [基金结构](../core/src/proto/milk-tea.proto)
- **Web**：[Store](../web/src/stores/travel.ts) · [战令页](../web/src/components/activity/ChuanShuActivityPanel.vue) · [个人旅行面板](../web/src/components/pet/PetTravelPanel.vue) · [插件配置](../web/src/components/plugins/TravelAutomationPlugin.vue)
- **Android**：外部仓库 `farm-mobile` 下 `FarmApiClient.kt`、`ActivityCenterScreen.kt`、`TravelActivityScreen.kt`、`PluginCenterScreen.kt`、`TravelAutomationPluginScreen.kt`
- **专项测试实测（2026-12-14）**：
  - Core 川蜀与协议夹具：旅行协议/卡册 **45/45**、自动化 **28/28**、活动窗口 **4/4**、战令 **5/5**、邮箱 **7/7**、密友 **3/3**、访问/犬 **4/4**。
  - Web 川蜀专项：**10/10 通过**（`chuanshu-directory`、`travel-assets`、`travel-plugin`）；Vue TypeScript 检查通过。
  - Core TypeScript 检查通过（`pnpm exec tsc --noEmit --incremental false`）。
  - Web 生产构建因本机 esbuild 子进程 `spawn EPERM` 未完成；`pnpm run typecheck` 的增量缓存写入也被本机 `EPERM` 拦截，非增量 Vue 类型检查已通过。
  - Android：本机缺 JDK 17 / Gradle / Android SDK 35，尚未编译验收。
