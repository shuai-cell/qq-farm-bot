# Repository Agent Notes (Windows 11)

本文档面向 Windows 11 开发环境。路径示例使用 PowerShell；除非明确标注，命令均从仓库根目录执行。QQ 官方文件只读，所有分析在工作副本中进行。

## QQ 农场官方源码位置（Windows 11）

QQ 农场小程序源码位置已在本机 Windows 11（QQEX）实测确认：

```text
%APPDATA%\QQEX\miniapp\temps\miniapp_src
```

本机展开为：

```text
C:\Users\Administrator\AppData\Roaming\QQEX\miniapp\temps\miniapp_src
```

历史核验时的农场包目录（当时 QQEX 正在运行，该目录为当时最新完整展开包。仅凭目录时间和文件存在无法断言运行时已加载的哈希版本）：

```text
1112386029_3_4477a59ac764d13208d9e17426152d81
```

完整路径：

```text
C:\Users\Administrator\AppData\Roaming\QQEX\miniapp\temps\miniapp_src\1112386029_3_4477a59ac764d13208d9e17426152d81
```

本机核验依据：QQ 进程启动参数包含 `--user-data-dir="C:\Users\Administrator\AppData\Roaming\QQEX"`；目标目录存在，且含 `game.js`、`game.json`、`tsdk\tsdk.wasm` 和 `assets`。该包 `tsdk\tsdk.wasm` 修改时间为 2026-11-26 23:21:40，大小 161127 字节；检查时它是 `1112386029_3_*` 候选中时间最新且结构完整的目录。版本哈希会随更新变化；“最新且完整”用于定位当前应分析的包，不能单凭文件存在证明某目录此刻仍被运行进程加载。

跨账号/机器不要硬编码 `C:\Users\Administrator`。通过 `%APPDATA%` 推导 QQEX 数据根目录，并在其中查找源码根目录：

```powershell
$qqexRoot = Join-Path $env:APPDATA 'QQEX'
$miniappSrc = Join-Path $qqexRoot 'miniapp\temps\miniapp_src'
if (-not (Test-Path -LiteralPath $miniappSrc -PathType Container)) {
  $miniappSrc = Get-ChildItem -LiteralPath $qqexRoot -Directory -Filter 'miniapp_src' -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '[\\/]miniapp[\\/]temps[\\/]miniapp_src$' } |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $miniappSrc) { throw 'QQEX 下尚未找到 miniapp_src；先启动 QQ 农场并等待资源加载，再重试。' }

# 按 tsdk/tsdk.wasm 的修改时间排序，并优先核对结构完整的包
Get-ChildItem -LiteralPath $miniappSrc -Directory -Filter '1112386029_3_*' |
  ForEach-Object {
    $wasm = Join-Path $_.FullName 'tsdk\tsdk.wasm'
    $gameJs = Join-Path $_.FullName 'game.js'
    $gameJson = Join-Path $_.FullName 'game.json'
    $assets = Join-Path $_.FullName 'assets'
    if ((Test-Path -LiteralPath $wasm -PathType Leaf) -and
        (Test-Path -LiteralPath $gameJs -PathType Leaf) -and
        (Test-Path -LiteralPath $gameJson -PathType Leaf) -and
        (Test-Path -LiteralPath $assets -PathType Container)) {
      $file = Get-Item -LiteralPath $wasm
      [pscustomobject]@{ LastWriteTime = $file.LastWriteTime; Length = $file.Length; Path = $_.FullName }
    }
  } | Sort-Object LastWriteTime -Descending | Format-Table -AutoSize
```

若位置变化，先取 QQ 主进程或 QQEX renderer 命令行中的 `--user-data-dir` 作为实际用户数据根目录；通常为 `%APPDATA%\QQEX`。再在该根目录下定位 `miniapp\temps\miniapp_src`，并用 AppID 前缀、必需文件以及 `tsdk\tsdk.wasm` 修改时间复核。若进程启动参数和目录结构与此不同，以当前进程参数与本机文件实测为准，不套用 macOS 的 `~/Library/Containers/...` 路径。

QQ 农场 AppID：

```text
1112386029
```

农场源码版本目录匹配：

```text
1112386029_3_*
```

更新后目录尾部哈希会变化。按第 45–59 行的完整包筛选结果，选 `tsdk\tsdk.wasm` 修改时间最新的候选；不再使用仅检查 WASM 存在的简化列表，以免把残缺目录列为最新版。

候选目录至少应包含：

```text
game.js
game.json
tsdk\tsdk.wasm
assets\
```

选择候选后确认完整性：

```powershell
$source = 'C:\path\to\1112386029_3_<hash>'
@('game.js', 'game.json', 'tsdk\tsdk.wasm', 'assets') | ForEach-Object {
  [pscustomobject]@{ Path = $_; Exists = Test-Path -LiteralPath (Join-Path $source $_) }
}
```

已知旧版 macOS 路径或历史目录只能作为线索，不能视为当前 Windows 机器上的实际路径。

## QQ 农场远程资源缓存（Windows 11）

活动界面、种子/作物贴图、Prefab、Spine 和其他远程 bundle 保存在 QQEX 小程序运行资源缓存。Windows 11 本机确认结构为 `QQEX\miniapp\fs\<账号或会话目录>\1112386029\usr\gamecaches`，映射文件为 `gamecaches\cacheList.json`。使用 QQEX 用户数据目录（与上一节从 QQ 进程 `--user-data-dir` 确认的目录相同）枚举，不要把根目录误写成 `%APPDATA%\Tencent\QQ`：

```powershell
$qqexRoot = Join-Path $env:APPDATA 'QQEX'
$miniappRoot = Join-Path $qqexRoot 'miniapp'
$gameCaches = Get-ChildItem -LiteralPath (Join-Path $miniappRoot 'fs') -Directory -ErrorAction SilentlyContinue |
  ForEach-Object {
    $farmRoot = Join-Path $_.FullName '1112386029'
    $cache = Join-Path $farmRoot 'usr\gamecaches'
    if (Test-Path -LiteralPath $cache -PathType Container) { $cache }
  }
$gameCaches
```

枚举资源 URL 映射记录：

```powershell
Get-ChildItem -LiteralPath (Join-Path $miniappRoot 'fs') -Filter 'cacheList.json' -File -Recurse -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match '[\\/]1112386029[\\/]usr[\\/]gamecaches[\\/]cacheList\.json$' } |
  Select-Object -ExpandProperty FullName
```

`fs` 下第一层是账号或会话目录，名称可能变化；通过 AppID 子目录与 `usr\gamecaches\cacheList.json` 结构识别，不要硬编码某个数字目录名。

本机确认的主要资源包目录包括：

```text
%APPDATA%\QQEX\miniapp\temps\miniapp_src\1112386029_3_<版本哈希>\assets\
%APPDATA%\QQEX\miniapp\fs\<账号或会话目录>\1112386029\usr\gamecaches\
```

源码展开包内的 `assets` 保存小程序自身随包发布的基础资源；大量运行时图片与远程 bundle 位于 `gamecaches`。常见 bundle 及用途：

- `mainscene\`：主界面和农场场景相关资源。
- `extraRes\`：额外及活动资源，常见图片图集、界面物件和活动素材。
- `plant\`：植物、种子、作物阶段等图片资源。
- `delayRes\`：延迟加载的大图、场景背景等资源。
- `mcRes\`：农场主场景相关的大型背景或图像资源。
- `petdog\`、`animal\`：宠物与动物资源。
- `commonRes\`：通用共享资源。
- `audio\`：音频资源。

图片常以时间戳文件名存储，也可能是一张图包含多个部件的图集；应结合对应 bundle 的配置文件、`cacheList.json` 映射和 Prefab/图集数据解析用途与裁切位置，不要仅凭文件名判断。不同账号/会话的缓存可能重复、缺项或版本不同；统计时分别记录目录来源，不把各目录文件数直接相加当作去重总量。

分析官方文件时只读源目录，先复制到临时目录再处理；不要直接修改 QQEX 源码展开目录或运行缓存。PowerShell 临时工作目录可用：

```powershell
$work = Join-Path $env:TEMP ('qq-farm-analysis-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
```

WASM 更新的完整发现、快照、比较、验证和回退流程见：

```text
core/docs/tsdk-update-runbook.md
```

## 官方配置表与 CDN 图片调查工具

遇到以下情况时，优先使用 `core` 中的 CDN 资源调查工具：

- 活动接口、背包、任务、商店或奖励中出现未知物品 ID、名称或图标。
- 新活动需要核对 `Plant`、`ItemInfo`、`MutantEffect`、`Goods`、`Task`、`TechTreeLine` 等官方配置表。
- 已知 `icon`、`icon_res`、`asset_name` 或 Cocos 资源路径，需要定位对应 bundle、UUID 和 CDN 图片 URL。
- 怀疑仓库内物品、植物或效果配置落后于最新版官方客户端，需要与最新远程配置表交叉核对。

在 PowerShell 中执行（`npm`、`npx`、`node` 应来自已安装的 Node.js 环境）：

```powershell
Push-Location .\core

# 列出最新版官方客户端可发现的配置表
npm run inspect:cdn -- --list-tables

# 按配置表和 ID 查询
npm run inspect:cdn -- --table ItemInfo --id '<物品ID>'

# 按 name、effect_name 或 title 查询，精确匹配优先
npm run inspect:cdn -- --name '<名称>'

# 已知 Cocos 资源路径时直接解析
npm run inspect:cdn -- --path '<Cocos资源路径>'

Pop-Location
```

工具默认复用 `activity-update-scanner` 的规则，按 `tsdk\tsdk.wasm` 修改时间选择最新且完整的 QQ 农场源码目录；也可用 `--source '<已解包目录>'` 显式指定来源。默认只查询并输出结构化结果和 CDN URL；仅在用户明确要求保存素材时使用 `--download '<文件>'`。远程配置缓存写入系统临时目录，不得写回或修改 QQ 官方源码和运行资源缓存。

该工具只用于配置和独立图片资源调查，不能替代以下流程：

- 植物阶段图、ASTC、Spine、图集纹理和裁切恢复仍使用 `npm run extract:plant-phases -- ...` 及现有专项提取脚本。
- 活动协议、字段号、命令字和动作语义仍需通过官方生成代码、HAR/WS、proto、Prefab 和服务端响应交叉确认；不能仅凭配置表或图片名称推断协议行为。
- CDN 查询结果不能直接成为运行时远程依赖。需要在页面或核心逻辑使用的数据仍应进入统一配置、补充配置或项目静态资源，并补对应测试。
- 活动静态素材统一放在 `web/public/activity/<活动 slug>/`。协议下发路径动态解析的素材，其本地文件名是契约，必须与映射表逐一对应，不得重命名或按体积裁剪。仅前端硬编码引用的素材才可自由重命名。
- 素材映射表记录每个文件的来源 URL 与 sha256；入库后校验文件存在且摘要匹配。素材随仓库提交，不在构建期或运行期联网拉取。

## 限时活动适配核心流程

新增或续接限时活动时，先厘清官方数据来源和协议边界，再落代码。优先从最新版 `miniapp_src`、运行资源缓存、HAR/WS 抓包和已有 proto/service 中交叉确认：

- 活动 ID、子活动 ID、命令字、活动开始/结束时间、服务端时区和状态字段。
- 活动货币、消耗品、奖励、装扮、礼包、特殊作物、特殊天气/效果等物品 ID 与图片资源。
- 每个动作的前置条件、每日/活动限额、返回字段和失败码；不要只凭 UI 文案猜协议。
- 作物大小、变异类型、天气状态、好友状态等可能影响核心自动化的隐含字段。

### 活动 Operate 协议静态恢复流程

遇到 `ActivityService.Operate` 字段不明、动态抓包没有命中、账号已无可操作次数，或仓库 proto 与客户端行为不一致时，若本仓已提供并确认适用，可使用项目 Skill `$qq-farm-activity-protocol-recovery`。缺少该技能时，依照本节的证据要求核对本仓已有定义，标明无法确认的字段并继续独立工作。不得猜测字段号，也不得把枚举或 hook 候选、官方编码器重构、加密抓包误报成 protobuf 明文抓包。官方 QQ 容器目录只读；真实账号只读请求仅在用户当前任务明确要求时执行，活动操作和真实账号验收由用户完成。

后端适配应先补齐可复用的数据模型和只读查询，再接入自动执行流程：

- 在活动 service 中标准化活动状态、任务进度、奖励、商店、研究/阶段等结构，前端只消费已归一化的数据。
- 新增协议或 proto 字段时同步补解析、脱敏检查和最小测试；不要把未知字段硬编码成一次性字符串拼接逻辑。
- 活动物品名称、图标、种子/作物、变异类型等进入统一配置或补充配置。
- 自动流程只在账号已启动、活动有效、对应账号开关开启、限额未耗尽且资源足够时执行；失败需可观测，不能阻塞其他常规任务。

前端活动页和设置页职责必须拆开：

- 活动页贴合游戏 UI 风格，可展示库存、天气/阶段、任务进度、奖励状态、限额和刷新入口，也可承载购买、领取、使用、解锁、赠送、采集等手工操作；操作应自解释，不写“去哪里操作/怎么使用”的流程说明。
- 手工操作入口复用与自动化相同的后端动作和前置校验，不得绕过限额、资源检查或活动有效期。涉及钻石等强付费资源的操作，后端已有的拒绝逻辑不得放宽。
- 可抽离成周期性后台动作的功能，还须在 `设置 → 账号设置 → 日常与活动` 提供自动化开关，按活动新建二级卡片；开关名称对应后台动作。纯前端状态标记和一次性配置项不建开关。
- 旧版自动控制页若仍有同类入口，与账号设置保持相同配置字段和显隐规则，避免打开过期任务。

### 活动页面 UI 与状态同步

活动页面以高频查看和快速判断为目标，不要把协议字段逐项堆成通用后台卡片。设计前从官方 Prefab、运行资源缓存和活动数据确认页面分区、阶段关系、状态名称及可用图片；优先使用真实活动素材，不臆造奖励、阶段关系或操作规则。

- 首屏优先展示活动名称、结束日期时间、核心环境状态及关键库存；每日剩余次数、当前可推进阶段等决策信息应醒目，同一数值不要重复作为主信息。
- 活动和临时效果结束时间包含日期与时间。服务端时间按确认的时区解析，不能由组件自行猜测。
- 每日任务展示明确的 `progress/target`、进度条和完成状态；`target` 缺失、为零或协议未确认时不得伪造分母。奖励来自归一化模型或统一配置。
- 有前置节点的研究、阶段、桥梁或通行证使用有序轨道/步骤/连接关系，区分已完成、当前可推进、未解锁，并明确当前节点消耗与奖励。
- 移动端首屏紧凑：固定格式的库存和状态项采用稳定网格或横向布局，文本、徽标和长物品名不得溢出或遮挡。桌面端增加列数时保持阅读顺序和阶段连接正确。
- 加载中、无账号、无数据、协议读取失败和活动失效分别呈现，不用全零数据伪装成功。刷新操作有加载/禁用反馈，防止并发请求。
- 后台动作完成后，活动页应同步服务端最新状态。页面可见时低频轮询或使用已有事件机制；恢复可见时立即刷新，隐藏时停止请求，并避免与手工刷新重叠。活动结束后停止同步。
- 官方 Prefab 按钮可作交互与视觉参照；实现的手工入口须走本项目已有后端动作与校验，不照搬官方请求或绕过资源、限额保护。

活动 UI 完成前应完成类型检查、生产构建和明显报错检查。进行中、已完成、未解锁、空数据和长文本样例的桌面与移动视口检查，以及后台动作后页面是否按约定周期更新，由用户人工验收。

### 抓包协议分析

``````bash
# 解码指定抓包目录中的协议帧
pnpm -C core exec tsx ../tools/decode-latest-protocols.js <capture-dir>

# 检查抓包 RPC 与本地 Protobuf 定义的兼容性
pnpm -C core exec tsx ../tools/audit-capture-compatibility.js <capture-dir>
``````



### Codex 与人工 UI 验收边界

Codex 修改前端页面后完成类型检查、生产构建和明显报错检查。仅在用户明确要求时使用隔离的本地浏览器和测试夹具。真实账号不用于自动验收。页面布局、素材裁切、实际数据状态和交互体验由用户人工验证；交付说明列明自动检查结果及待人工确认项。

不得调用 Computer Use 或浏览器对真实账号做视觉与交互验收，也不得用真实账号执行活动操作。可为纯逻辑部分补自动化测试，包括 store 状态机与并发保护、前置校验与限额判断、时间边界与时区解析、协议编解码往返；测试使用固定夹具或录制响应，不连接真实服务端。视觉、布局、素材裁切和真机交互由用户人工验收。

每次活动适配完成前至少验证：

- 后端活动查询、关键动作解析、活动边界和隐藏活动开关防回启测试。
- 手工操作入口与自动化动作复用同一后端校验，付费资源拒绝逻辑未被放宽。
- 协议下发路径素材映射表与本地文件逐一对应且 sha256 匹配。
- 前端类型检查/生产构建，以及核对活动页仅保留需求明确支持、已接入后端统一校验的手工操作入口，排除废弃、重复或绕过校验的入口。
- 过期、未开始、进行中、边界时刻、历史开关已开启但活动已结束等场景。

## 活动植物占地大小

向 `core/src/gameConfig/EventPlants.json` 补充活动植物时，同时核实占地大小。四格（2x2）作物显式填写：

```json
{ "id": 1029003, "seed_id": 29003, "fruit_id": 49003, "name": "星语铃花", "size": 2 }
```

省略 `size: 2` 会使活动作物按单格作物处理，无法进入 2x2 优先种植与土地预留流程，甚至被背包单格种植策略选中。新增或更新字段时确认 `core/src/config/gameConfig.js` 将 `size` 透传到植物配置，并测试 `getPlantBySeedId(seedId).size === 2`；必要时确认背包接口 `plantSize` 为 `2`。

## 种植等级判断中的大于等于 200 级例外

项目约定：所需等级大于等于 `200` 的作物种子不参与本地种植等级限制，此规则不限于 2x2 作物。保留官方配置原始等级，不将所有 2x2 作物或种子等级统一改为 `1`。低于 `200` 的等级（如 `31`、`199`）仍按账号等级判断；例外覆盖所有大于等于 `200` 的等级。新增或调整本地判断时复用 `isSeedLockedByLevel`，补充 >=200 豁免和普通等级边界测试。商城购买解锁条件及服务端种植校验不因本地规则放宽。

## 活动入口按时间状态管理

新增活动页面或活动控制开关卡片时，必须配置并使用活动开始和结束时间，根据当前时间控制入口状态。已登记活动卡片不因活动未开始或结束而隐藏：展示完整开始、结束日期时间；未开始或已结束时置灰、显示状态并禁止进入，仅有效期内允许进入详情。路由等直接访问入口复用同一套有效期判断。明确时间边界、时区以及缺失/无效配置时的行为。每个活动登记更新日期；列表按更新日期倒序，更新日期相同时按开始时间倒序，不依赖模板硬编码顺序。

设置页活动自动化开关和旧版自动控制入口仅在活动有效期内显示。活动列表历史留存与自动化入口显隐是两项职责，不因隐藏开关而移除活动记录。

活动结束后，自动关闭对应持久化任务开关，并停止、取消或阻止相关定时任务、轮询和后台执行逻辑。应用启动、配置加载和任务调度前校验活动有效期，防止历史配置重新启动过期任务。为开始前、进行中、结束后、边界时刻及“结束时开关仍开启”补充测试。

## Android 客户端功能同步

Android 客户端仓库位于 `F:\AI\open_source\Code\my_repository\about-qq-farm\farm-mobile`，使用 Kotlin、Jetpack Compose 原生实现。每次新增或扩展面向农场/牧场用户的网页端功能时，评估手机端是否也应支持；对适合手机使用且后端契约可用的能力，同步更新客户端功能、页面与交互，并检查加载、空数据、失败、刷新和操作结果状态。不要机械复制网页布局或把 Web 专属管理功能塞进客户端；若因后端支持、平台限制或交互不适合而暂不同步，应在交付说明中列明原因。新增/变更 API、字段或服务端校验时，先确认两端兼容和安全边界，不猜测协议、不绕过校验。完成后按两端项目现有脚本验证，并分别说明自动化结果和仍需人工验收的移动端体验。
