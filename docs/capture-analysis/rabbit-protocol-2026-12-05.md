# 兔子放置、状态与自家清理协议（2026-12-05）

本次只离线读取录制抓包及官方源码工作副本；未连接真实账号、未修改官方源、proto 或业务文件。本文用 `SELF`、`FRIEND` 和 `ITEM_UID` 替代账号及背包实例标识，不记录凭据、账号标识值、头像或昵称。

## 本次新增帧：好友放置到自家、随后自家清理（2026-12-08 22:26–22:27 +08:00）

本节只分析原先基线截止帧 `000258` 之后的新增帧；没有把基线帧纳入本次动作时间线。输入为 `session-1796739320392` 的连续帧，按文件序号标为 `S#`（例如 `S#404` = `000404-recv.bin`），与下文历史帧列表 `#N`、SAZ `#N` 及独立二进制会话 `N#` 分开编号。账号和好友标识统一用 `SELF` / `FRIEND`，不记录 gid、昵称、头像或凭据。

| 时间（Asia/Shanghai） | 新增帧 | 方向 / 接口 | 观察到的动作与结果 | 证据 |
| --- | --- | --- | --- | --- |
| 22:26:58.229 | S#404 | 服务端通知 `FarmSocialEventsNotify` | 通知的农场主为 `SELF`；其中新增一条 `item_id=6011` 兔子事件，放置者为 `FRIEND`。事件 field 4 与 field 3 相差 259200 秒（72 小时）。 | A：完整通知帧解码 |
| 22:27:02.122 | S#408 | 客户端请求 `gamepb.plantpb.PlantService.Farming`，`client_seq=189` | `host_gid=SELF`，field 5 packed 社交事件 ID 为 `[6011]`；未携带土地 ID，field 3、4 显式为 `0`。这是自家农场级兔子清理请求。 | A：请求帧完整解密、protobuf 解码 |
| 22:27:02.131 | S#409 | 服务端响应 `PlantService.Farming`，`client_seq=189` | `error_code=0`；`social_event_rewards` 包含 `item_id=6011`，奖励 `item_id=1101 ×30`。 | A：回包与请求按 seq 配对 |
| 22:27:02.133 | S#410 | 服务端通知 `ItemNotify` | 收到物品增加通知，与 Farming 回包所列奖励相符。 | A：通知帧 |
| 22:27:02.134 | S#411 | 服务端通知 `FarmSocialEventsNotify` | 通知仅带 `host_gid=SELF`，`social_events` 列表为空，确认自家农场该社交事件已清空。 | A：完整通知帧；本地 proto 注释说明空列表表示清空 |

**流程判定：**抓包直接记录了“好友兔子事件到达自家农场 → 客户端以 `Farming` field 5 指定 `6011` 清理 → 服务端成功并发放奖励 → 自家社交事件列表清空”。S#404 是服务端的放置结果通知，没有对应好友端 `ItemService.Use` 请求，因此“由好友在 UI 主动点击放置”的具体客户端操作由用户描述补充，不能从本组通知单独还原好友端请求帧。清理请求、成功回包和清空通知均为本次新增帧，未用历史基线帧补齐。

时间取各批次 `manifest.json` 的帧文件 mtime（Asia/Shanghai），不是解码器观察时间；S#404 至清理请求 S#408 相隔约 3.9 秒，帧编号和 `client_seq` 仅在本 session 内有效。S#405 `InteractNewRecordNotify`、S#407 `CloseFriendIntimacyChangeNotify` 是同一批新增的伴随通知，不作为兔子清理成功的核心证据。新增证据由项目[通用解码器](../../tools/decode-latest-protocols.js)的 `--all` 路径从基线之后的增量帧解码；S#404 来自增量批次 `0053`，S#408–S#411 来自 `0054`。未修改 proto、业务实现或原始捕获文件。

## 历史基线：独立二进制会话 N#（2026-12-05 23:49–23:53 +08:00）

新增输入为本机 `D:\0lishuai\download\protocol-captures\session-1796485702421`，仅离线读取 `manifest.jsonl` 及其中列出的顶层 `.bin`。未读取握手目录、握手 URL、token 或登录请求业务体；SELF 锚仅取 N#3 登录回包的 `BasicInfo` 数字 gid 路径，输出前转换为标签。

**编号约定：`N#123` 指本二进制会话的 `000123-send.bin`；历史“帧列表 #123”和“SAZ #123”仍各自独立。三个来源既不拼帧，也不互相补全截断字节。**

| 问题 | 最新结论 | 证据 / 等级 |
| --- | --- | --- |
| 放置是否再次命中 | 新会话有 3 组 `ItemService.Use` 的 `6011 ×1` 请求，目标均脱敏为 FRIEND；2 组成功、1 组失败 | N#123/124、N#139/140、N#164/165；A |
| 已有状态 / 上限失败 | 已直接捕获 `error_code=1033011`，文案为“互动道具同时存在数量已达上限” | N#123 → N#124，`client_seq=58`；A。错误确认服务端存在数量上限；具体上限为一仍结合用户规则与状态样本，不把通用文案单独解释为数值 1 |
| 成功消耗与奖励 | 两组成功回包均确认消耗 `6011 ×1`，`social_reward` 为 `1101 ×30` | N#139 → N#140，seq 66；N#164 → N#165，seq 76；`error_code=0`；A |
| 成功后状态 | 两条 `FarmSocialEventsNotify` 均为 FRIEND 农场的一条 `6011` 事件，`visitor_gid=SELF` | N#144、N#169；A。FRIEND 是统一脱敏标签，标签相同不代表同一好友 |
| 事件 field 4 | 新增 2 个 raw-wire 样本，均为 field 3 + `259200` 秒；本地 proto 仍未声明该字段 | N#144、N#169；A：field 4 的 varint 值及差值；C：截止/过期时间语义，官方名称仍待确认 |
| 新会话是否清理兔子 | **未捕获兔子清理**；本会话全部 `Farming` 请求的 field 5 社交事件列表为空，均属于普通地块务农 | 新会话的 `Farming` 定向读取；A。自家清理协议证据仍是下文历史帧列表 #260/#261/#263 |
| SELF 当前兔子查询 | 两次完整 `AllLands` 回包均为 24 块土地、空 `social_events` | N#94 → N#105，seq 48；N#181 → N#191，seq 86；A。空状态没有对应本会话清理前的非空状态，单凭它不构成清理证据 |

证据等级沿用：A = 捕获字节及离线解码直接确认，B = 官方生成代码 / 明确分支，C = 推断，U = 用户实测。新会话未恢复官方单只限制分支，因此不提升为 B。

### N# 输入完整性与请求配对

- `manifest.jsonl` 共 **367** 条，单连接 `connection_id=1`：客户端发送 **169**、服务端接收 **198**；帧字节合计 **155920**。
- 每条 manifest `size` 均与对应文件实存长度一致，**367/367 完整**；文件名序号 / 方向一致，无重复帧引用，无未列入 manifest 的顶层帧文件。此结论只覆盖本二进制会话，不改变历史帧列表 135 条截断的事实。
- manifest 捕获时间为 **2026-12-05T23:49:41.791+08:00 — 2026-12-05T23:53:07.236+08:00**。这是帧级时间范围，不用目录名时间代替首帧时间。
- manifest SHA-256：`62cc3e51835b416afada48819aa1c68d0711ddb05892779747412b0502ef1131`。
- 配对按 **connection + client_seq + service + method**，而不是只靠相邻帧。上述三组 Use 的完整 service 均为 `gamepb.itempb.ItemService`、method 均为 `Use`；查询配对 service 为 `gamepb.plantpb.PlantService`、method 为 `AllLands`。通知不参与 RPC seq 配对。

| N# 请求 / 回包 | client_seq | manifest size = 实存（请求 / 回包） | 结果 |
| --- | --- | --- | --- |
| N#123 / N#124 | 58 | 188 / 651 字节 | 1033011，上限失败 |
| N#139 / N#140 | 66 | 135 / 112 字节 | 0，成功；后续 N#144 通知完整 76 字节 |
| N#164 / N#165 | 76 | 144 / 112 字节 | 0，成功；后续 N#169 通知完整 76 字节 |

三条 Use 请求的业务结构相同，均显式携带实例字段及 `use_config_id=0`，均未携带土地 ID；这只说明本次样本的编码，不据此声明所有场景必填：

```json
{
  "item": { "id": "6011", "count": "1", "uid": "ITEM_UID" },
  "target": { "host_gid": "FRIEND", "land_ids": [], "use_config_id": "0" }
}
```

N#123 的 `6011 ×1` 请求与同 service/method/seq 的 N#124 失败回包，是历史“尚无失败帧”缺口的新证据；失败回包不作为成功消耗、覆盖或延长有效期的证据。统一规则仍应是先读现场状态，有有效 `6011` 时跳过；状态未知时先查询。N#33、N#116、N#130 均为 `VisitService.Enter` 回包，其本地可读内容包含 24 块土地，不能误称为 AllLands 回包，也没有在本次结果中提供失败前目标的直接兔子事件列表。因此需区分“服务端返回上限错误”与“捕获中直接看见失败目标的先前一只兔子”；也不从两次成功的 FRIEND 标签推断两次针对同一目标。

本会话全部 6 条 `PlantService.Farming` 请求如下。field 1 均有普通土地、field 5 均为空；没有历史兔子清理请求那样的 `[6011]`。field 4 新见值 `1`，与另两类 `0` / `2` 一起原样记录，不据此猜测具体场景名称。

| N# Farming 请求 | client_seq | field 1 土地数量 | field 3 | field 4 | field 5 社交事件 ID |
| --- | --- | --- | --- | --- | --- |
| N#109 | 51 | 1 | 0 | 0 | `[]` |
| N#119 | 56 | 1 | 0 | 1 | `[]` |
| N#135 | 64 | 8 | 0 | 2 | `[]` |
| N#158 | 73 | 2 | 0 | 2 | `[]` |
| N#267 | 121 | 1 | 0 | 0 | `[]` |
| N#353 | 163 | 1 | 0 | 0 | `[]` |

### N# 的 field 4：新值与历史值分栏

| 新会话来源 | item_id | field 3 timestamp | 未命名 field 4（wire 0） | 差值 |
| --- | --- | --- | --- | --- |
| N#144 `FarmSocialEventsNotify` | 6011 | 1796485794 | 1796744994 | 259200 秒 |
| N#169 `FarmSocialEventsNotify` | 6011 | 1796485801 | 1796745001 | 259200 秒 |

加上下文历史 3 个样本，目前列出的 **5 个兔子事件样本**差值均为 72 小时；这提高了“截止/过期时间”解释的一致性，但仍未观察到期瞬间行为，也未恢复官方字段名。事件 field 4 与 `FarmingRequest.field_4` 处于不同消息类型，不能混为同一语义。新会话没有 field 5=`[6011]` 的 Farming，因此本次没有新的兔子清理成功回包或清空通知。

### N# 专用工具与验证（全离线）

先读 [AGENTS.md](../../AGENTS.md)、现有本文、[通用解码工具](../../tools/decode-latest-protocols.js)、[兼容性 audit](../../tools/audit-capture-compatibility.js) 及[历史兔子工具](../../tools/rabbit-capture-analysis.js)。workspace `**/SKILL.md` 搜索为空；本次客户端没有 skill 加载工具。MCP 检索未发现本地 protobuf/capture 解码器；现成解码 CLI 是匹配工具，先尝试其 `Use` / `Farming` / `FarmSocialEventsNotify` 方法级 `--summary`。主代理另行运行全会话 RPC 摘要；兼容性 audit 限定在商店相关帧子集，结果见[稀有商店报告](./rare-shop-protocol-2026-12-05.md)，并非全会话 audit。本文仅记录兔子定向证据。

新增独立 [rabbit-binary-session-analysis.js](../../tools/rabbit-binary-session-analysis.js)，不修改共享解码器、schema 或业务代码。它核对 manifest 长度 / 方向 / 列表，按上述复合键配对，客户端业务体通过项目 WASM 离线解密；只输出白名单的兔子 Use、Farming、AllLands、Enter 概要与社交事件通知，账号固定 SELF/FRIEND，实例固定 ITEM_UID，不输出 body hex 或未知字符串。登录仅对 `Login` / `PlayerLogin` 成功回包读取 `field1.BasicInfo.field1` 的数字 SELF 锚，不解码基本信息字符串或 extra_info，不解密登录请求。

标准复跑入口（仓库根目录）：

```powershell
$capture = 'D:\0lishuai\download\protocol-captures\session-1796485702421'
node --check tools/rabbit-binary-session-analysis.js
pnpm -C core exec tsx ../tools/rabbit-binary-session-analysis.js $capture
```

本次子任务内 `tsx` 的 esbuild 子进程遭遇沙箱 `EPERM`，扩权重跑被自动审批拒绝，已停止该启动路径。主代理使用其已有的 Node runner，将唯一的 `crypto-wasm.ts` 模块请求映射到已有编译产物 `core/dist/utils/crypto-wasm.js`，运行同一现成入口及本独立工具；未改共享代码。独立工具经主代理运行成功，上述输入统计、配对及 field 4 均来自该次实际输出；stderr 仅有 TSDK host limitation / 初始化日志。修正过一次登录方法识别：本会话为 `PlayerLogin`，SELF 锚 N#3；随后成功复跑。可复跑该已验证启动方式：

```powershell
node -e 'const M=require("node:module"),P=require("node:path"),load=M._load; M._load=function(r,p,m){if(r.endsWith("core/src/utils/crypto-wasm.ts"))return load.call(this,P.join(process.cwd(),"core/dist/utils/crypto-wasm.js"),p,m);return load.call(this,r,p,m)};process.argv=[process.execPath,"tools/rabbit-binary-session-analysis.js",process.argv[1]];require("./tools/rabbit-binary-session-analysis.js")' $capture
```

未复制、上传或提交原始捕获。历史工具和原始证据保留如下。

## 历史证据（旧帧列表与 SAZ，2026-12-05）

以下保留原两份材料的结论、帧号及复跑记录；本节“本次”“尚无”“3 个样本”等表述仅对旧材料成立。新二进制会话另用 `N#` 编号，最新结论见本文前部；不要把历史 #186 / #260 与 N#186 / N#260 混用。

### 结论与证据等级

| 问题 | 结论 | 证据 / 等级 |
| --- | --- | --- |
| 向好友农场放兔子 | `gamepb.itempb.ItemService.Use`，道具 `6011`，数量 `1`，目标是好友农场主 | 帧列表 #186 请求 / #188 成功回包 / #191 状态通知；A |
| 自家农场清理兔子 | `gamepb.plantpb.PlantService.Farming`，field 5 packed 列表传 `6011`，host 为 SELF，未传土地 ID | 帧列表 #260 请求 / #261 成功回包 / #263 清空通知；A（#260 的业务 body 完整，外层末尾被截断） |
| 查询当前兔子 | `PlantService.AllLands` 回包 field 3 `social_events` 中有 `item_id=6011` | SAZ 会话 #88 / #99；A |
| 状态变化 | `gamepb.plantpb.FarmSocialEventsNotify`，field 1 为事件列表，field 2 为农场主 | 帧列表 #191 / #229 / #263；A |
| 每个目标农场同时最多一只，已有时跳过放置 | 按用户本次实测规则作为实现前置条件；样本中的每次兔子状态均只有一条 `6011` 事件 | U：用户实测；A：单条事件的旁证。尚无“已有兔子再次放置”的失败帧，未确认服务端错误码或官方判断分支 |
| 事件 field 4 | varint 整数；3 个样本均为 field 3 + `259200` 秒（72 小时），推断为截止/过期时间 | A：字段号、值及差值；C：字段名称与用途。当前本地 proto 未声明，尚未恢复官方字段名 |

等级：A = 捕获字节及本地离线解码直接确认；B = 官方生成代码或明确判断分支确认；C = 推断；U = 用户提供的实测规则。本次未将任何未恢复的官方代码分支标为 B。

### 输入完整性：两份历史材料是不同会话

- [抓包帧列表](./抓包的帧.txt)：267 条，时间为 `11:01:35.793 PM` 至 `11:03:07.717 PM`；文件没有日期/时区字段，按本次任务日期归档，时钟文字原样保留。132 条的保留长度与 `Size` 完全一致；另 135 条均只保留前 **167 字节**。这不仅是工具显示截断，文件内容本身已截断。
- [SAZ 展开 WebSocket 数据](./2026-12-05-224136/raw/185_w.txt)：实际是混合文本头与二进制 WebSocket 帧，虽扩展名为 `.txt`，应按字节解析。共 149 条记录，每条 `Request-Length` / `Response-Length` 指定的 WebSocket 字节及其 payload 均完整。会话开始于 `2026-12-05T22:39:36.4600311+08:00`。其中没有 `Use` 或 `Farming` 动作；提供了 `AllLands` 的完整兔子状态。
- 因此，本文“帧列表 #N”与“SAZ #N”是两套编号。SAZ #99 不是帧列表 #99；SAZ 也不补全 23 点会话的截断帧。

输入 SHA-256：

```text
抓包的帧.txt
6e84f7075d9a148e446ee3c93729c82f2ae008c23d0eb679e007554b2019244c
2026-12-05-224136/raw/185_w.txt
757b5d881ccf657ec66db842e8d36f27992a9085784b249a8b3ce054e7826eeb
```

### 好友农场放置：完整请求与响应

帧列表 #180 为进入好友，#186 在 `11:02:21.928 PM` 发出 `ItemService.Use`，`client_seq=89`。该帧 `Size=138`、实存 138 字节，完整。请求 body 先经过项目 WASM 离线解密，随后按 protobuf 读取；不是把加密 body 当作 protobuf 明文。

脱敏业务内容：

```json
{
  "item": { "id": "6011", "count": "1", "uid": "ITEM_UID" },
  "target": { "host_gid": "FRIEND", "use_config_id": "0" }
}
```

| 层级 | 字段号 / wire | 已见含义 |
| --- | --- | --- |
| `UseRequest` | 1 / 2 | `item` 子消息 |
| `item` | 1 / 0 | `id=6011` |
| `item` | 2 / 0 | `count=1` |
| `item` | 6 / 0 | `uid=ITEM_UID`，本次捕获带了该值，不据此推定所有请求必填 |
| `UseRequest` | 2 / 2 | `target` 子消息 |
| `target` | 1 / 0 | `host_gid=FRIEND` |
| `target` | 3 / 0 | `use_config_id=0`，显式编码 |
| `target` | 2 | 本次未出现 `land_ids`，对应农场级事件 |

#188 在 `11:02:21.963 PM` 回应同一 `client_seq=89`，`error_code=0`。回包 field 1 `used_items` 确认消耗 `6011 ×1`，field 6 `social_reward` 为：

```json
{ "item_id": "6011", "items": [{ "id": "1101", "count": "30" }] }
```

#191 在 `11:02:21.965 PM` 推送好友农场的一条 `6011` 事件，`visitor_gid=SELF`，`host_gid=FRIEND`。这使“放置到好友农场”的语义同时获得目标、消耗、奖励、状态更新四项支持。

### 自家清理：业务请求完整，外层末尾截断

帧列表 #229 在 `11:02:54.090 PM` 推送 `host_gid=SELF` 的一条 `6011` 事件，放置者为 FRIEND。#260 在 `11:03:05.169 PM` 发出 `PlantService.Farming`，`client_seq=119`：

```json
{
  "host_gid": "SELF",
  "field_3": 0,
  "field_4": 0,
  "social_event_item_ids": ["6011"]
}
```

| 字段号 / wire | 已见值及结论 |
| --- | --- |
| 1 | 未出现 `land_ids`，本次只清农场级事件 |
| 2 / 0 | `host_gid=SELF` |
| 3 / 0 | 显式 `0`；保留现有占位名称，不猜语义 |
| 4 / 0 | 显式 `0`；保留现有占位名称，不猜语义 |
| 5 / 2 | packed int64 列表 `[6011]`，packed 数据为 `fb2e`，完整字段片段为 `2a02fb2e` |

#260 的声明长度为 **184**，帧列表只保留 **167** 字节；但 gate 内层 `body` 的声明长度为 **14 字节**，完整结束于已保留范围内。离线解密及全部 protobuf 字段均读取成功。截断位于 body 后的外层尾部字段。因此证据支持上述业务请求内容，同时不宣称该 gate 整帧完整。

#261 在 `11:03:05.194 PM` 回应 `client_seq=119`，`error_code=0`。完整业务 body 的 hex 为 `220a08fb2e120508cd08101e`，即 `FarmingReply` field 4：

```json
{ "social_event_rewards": [{ "item_id": "6011", "reward": { "id": "1101", "count": "30" } }] }
```

#262 同时出现物品增加通知；#263 在同一时刻推送 `FarmSocialEventsNotify`，仅带 `host_gid=SELF`，不带 field 1 列表。结合 #229 的非空事件与 #261 的清理奖励，确认本次兔子事件已清空。

相邻普通土地务农 #240 使用 field 1 的土地列表且未带 field 5；本次兔子清理无需虚构土地 ID。#259 的 `AllLands` 回包因截断而缺少尾部事件区，不用它证明清理前事件数量，清理前状态采用完整 #229 通知。

### 状态字段与本地 schema 缺口

[本地事件定义](../../core/src/proto/plantpb.proto) 的 `FarmSocialEvent` 当前仅声明 field 1–3；读取 raw wire 后确认存在 field 4。`AllLandsReply.social_events` 在 field 3；通知的 `social_events` 在 field 1、`host_gid` 在 field 2。

| 来源 | field 1 `item_id` | field 3 `timestamp` | 未命名 field 4 | 差值 |
| --- | --- | --- | --- | --- |
| SAZ #99 `AllLandsReply` | 6011 | 1796400930 | 1796660130 | 259200 秒 |
| 帧列表 #191 通知 | 6011 | 1796482936 | 1796742136 | 259200 秒 |
| 帧列表 #229 通知 | 6011 | 1796482968 | 1796742168 | 259200 秒 |

raw wire 保留了本地 schema 会丢弃的 field 4。将它解释为有效期结束时间具有一致性，但精确官方名称、过期后服务端如何处理仍待进一步证据。本次不修改 schema。

### “目标最多一只”的历史证据边界

用户指出“目标农场同时仅一只，已有时不可放置”，本次应作为前置规则采用：读目标农场现场社交事件；若已有有效 `item_id=6011` 则跳过放置；状态未知时先查询，不把缺失数据当作空列表。

抓包直接支持：三个可读状态样本各只有一条兔子事件；放置与清理均为农场级事件。抓包尚未覆盖：同一目标已有兔子时再次 `Use` 的失败请求/回包、对应错误码、是否允许覆盖或延长期限、兔子与其他社交事件是否互斥、field 4 到期瞬间行为。`repeated` 的协议结构表达多个社交事件，并不单独证明兔子能堆叠，也不单独证明上限为一。

### 历史官方源码调查与工具记录

已读取 [AGENTS.md](../../AGENTS.md)，检视 workspace `**/SKILL.md`（空）及常用用户技能目录。专项 `$qq-farm-activity-protocol-recovery` 未找到；host 未提供 skill 加载工具。本次读取可用的通用 `reverse-engineering` 技能，使用其指纹与证据分级方法。MCP 目录中没有匹配的本地 protobuf/SAZ 解码工具，采用现有 `read` / `grep` / `pwsh`、core `tsx`、`protobufjs`、项目 WASM。

按 AGENTS 完整包规则核对本机 QQEX，选出的最新完整候选为 `1112386029_3_6689c9482b6e6002f3835f583987ce9d`（`tsdk.wasm` 修改时间 `2026-12-05 22:29:49`，161028 字节），将 `game.js` 与 `assets` 复制到系统临时工作目录分析。`game.js` SHA-256 为 `445f9fca79efb1f6ae2fd3d3e9fb84e473ec963f637bbdd89051a3e992a9507f`。该包主模块为 `assets/main/index.4a24d.js`，字符串索引混淆，直接关键字检索未恢复本题协议字段或单只限制分支。本次字段结论来自捕获字节，不宣称已由官方编码器恢复；候选文件存在及时间也不证明当前运行进程已加载此包。

### 历史可复现步骤（全离线）

新增 [rabbit-capture-analysis.js](../../tools/rabbit-capture-analysis.js)，仅解析上述两个输入，不发网络请求、不写账号状态。SAZ 解析按每条记录长度切块，解开 WebSocket masking 后读 gate；帧列表按 hex 读取并核对实际长度；客户端 body 使用项目 WASM 离线解密，再同时读取已知 proto 与 raw wire。输出替换账号标识为 `SELF` / `FRIEND` / `GID`，替换物品实例标识为 `ITEM_UID`，不输出 gate 尾部凭据或头像。

```powershell
pnpm -C core exec tsx ../tools/rabbit-capture-analysis.js saz
pnpm -C core exec tsx ../tools/rabbit-capture-analysis.js list
```

已验证两次运行成功，SAZ 149 / 149 条长度完整、列表 132 / 267 条长度完整；关键请求 #186、#260 及对应回包/通知均完成业务字段解析。该辅助脚本用于此固定捕获分析，业务代码及 proto 由其他任务另行处理；未提交。
