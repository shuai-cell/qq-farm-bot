# 川蜀纪行：本地抓包协议证据（2026-12-05）

## 最新结论（N# 新二进制会话，2026-12-05）

**最新覆盖仍只确认川蜀纪行出现在 `ActivityService.List` 的两条时间窗目录记录中；没有补齐任何川蜀玩法 `ActivityData`。** 新会话 `manifest.jsonl` 有 367 条连续序号（1–367），169 条 client→server、198 条 server→client；逐条核对 manifest 指向的二进制文件均存在且大小匹配。该核验说明目录与 manifest 内索引完整一致，不单独证明捕获过程没有遗漏帧。记录时间为 2026-12-05 23:49:41.791—23:53:07.236（UTC+08:00）。

新会话 `N#18→N#34` 的 `ActivityService.List` 请求/响应以 `client_seq=7` 配对，`error_code=0`；回包 `body=4164B`，`activities` 仅含“以薯换福”组 `2026111707` 及子项 `2026111708/2026111709`。川蜀仅出现在 `activity_windows` 两条目录记录中：ID `2026122500`、`2026122501`，名称均为“川蜀纪行”，时间戳均为 `1795831200` 至 `1800287999`（Asia/Shanghai：**2026-11-28 10:00:00 至 2027-01-18 23:59:59**）。每条原始记录为 32B，字段号/wire 为 `1/0, 2/2, 3/0, 4/0`；没有额外未知字段。

新会话确有 `GetGroup` 与 `Operate`，但请求 selector 均属于“以薯换福”：`N#79→N#80` 的 `GetGroup` 为组 `2026111707`；`N#68→N#70`、`N#81→N#82` 的 `Operate` 为 `2026111708 / 92`。三对均按方法与 `client_seq` 配对且 `error_code=0`。**本次没有以川蜀 ID 为 selector 的 `GetGroup`/`Operate`，也没有川蜀完整 `ActivityData`。**

关联请求只提供通用旁证：三次 `TaskInfo` 回包未见川蜀名称或目录 ID 关联；公告详情 `N#275→N#276` 是“游戏更新公告”，`N#285→N#286` 是“以薯换福”，两篇完整正文均未出现“川蜀/纪行”；另有一对 `ItemService.Use` 响应 `N#124` 的 `error_code=1033011`，错误文案为“互动道具同时存在数量已达上限”，与川蜀无已证关联。故川蜀服务器状态、任务、兑换、奖励、物品、操作命令及专属配置仍为**未见/未知**；不得从日期编号、其他活动或 UI 名称补造字段。

旧文本帧 `T#` 与旧 SAZ 记录 `S#` 的证据仍保留在后文，均为各自历史会话的独立资料；`N#` 仅表示本次新二进制会话 manifest 序号，不跨来源配对。

## 输入与会话隔离

| 输入 | 可确认边界 | 完整性 |
| --- | --- | --- |
| `抓包的帧.txt` | 267 条；显示时间 11:01:35.793 PM—11:03:07.717 PM，即 23:01:35.793—23:03:07.717；文本自身未附日期和时区 | 135 条 `Size` 大于实际十六进制字节数；实际数据上限 167 字节 |
| `2026-12-05-224136.saz` → `raw/185_w.txt` | 149 条；`DoneRead` 2026-12-05T22:39:36.4600311+08:00—2026-12-05T22:41:41.5520284+08:00 | 149 条 Fiddler 长度记录、WebSocket 长度和 mask 均通过；149 条 gate 解码，70 对请求/响应，9 条 Notify |
| `session-1796485702421` 二进制会话 | 367 条 manifest 序号 1–367；记录时间 2026-12-05T23:49:41.791+08:00—23:53:07.236+08:00 | 每个 manifest 引用文件均存在且实际大小匹配；序号无缺口；169 条 client→server、198 条 server→client。未读取握手 URL 文件 |

以上三份资料是**彼此独立的会话/导出**：帧号、时间、`client_seq` 与数据长度均不可混配。SAZ 不是文本导出的逐帧原件，新二进制会话也不是前两者的续帧。下文以 `T#` 表示文本帧，以 `S#` 表示旧 SAZ WebSocket 记录 ID，以 `N#` 表示新会话 manifest 序号；三种编号只在各自来源内有效，不跨来源配对。

## 最新新二进制会话：N# ActivityService 与关联请求

### 完整性与 ActivityService 覆盖

| 检查项 | 结果 |
| --- | --- |
| manifest | 367 条记录，序号连续为 1–367；每条记录指向的 `.bin` 均存在且文件大小等于记录值 |
| 方向统计 | 169 条 `client_to_server`，198 条 `server_to_client` |
| 时间范围 | 2026-12-05 23:49:41.791—23:53:07.236（UTC+08:00），取 manifest 首末记录；会话元数据所记的采集起始时刻不等同于首条帧时刻 |
| 核验边界 | 校验了 manifest 序号、引用关系和文件字节数；不据此推断捕获过程无丢帧。未读取 `handshakes/` 中的 URL 文件 |

以下仅列此会话内按同一 service、method、`client_seq` 及 SEND→RECV 顺序核实的 Activity RPC：

| 新会话配对 | `client_seq` | 请求 selector | 回复证据 | `error_code` |
| --- | ---: | --- | --- | ---: |
| N#18→N#34，`List` | 7 | 解密请求 `game_scene_id=1`；body 2B | 回复 body 4164B；`activities` 只有以薯换福组 `2026111707` 及子项 `2026111708/2026111709`；川蜀只在 `activity_windows` | 0 |
| N#79→N#80，`GetGroup` | 36 | `group_id=2026111707` | 返回以薯换福组及子项；reply body 1517B | 0 |
| N#68→N#70，`Operate` | 32 | 原始字段 `field1=2026111708`、`field2=92` | reply body 1537B；与川蜀无 selector 关联 | 0 |
| N#81→N#82，`Operate` | 37 | 原始字段 `field1=2026111708`、`field2=92` | reply body 1537B；与川蜀无 selector 关联 | 0 |

`N#34` 中两条川蜀 `ActivityWindow` 的通用 protobuf wire reader 结果：

| `ActivityWindow` 原始记录 | payload 长度 | field 1 / wire | field 2 / wire | field 3 / wire | field 4 / wire | 额外字段 |
| --- | ---: | --- | --- | --- | --- | --- |
| ID `2026122500` | 32B | `2026122500 / 0` | `川蜀纪行 / 2`（UTF-8 12B） | `1795831200 / 0` | `1800287999 / 0` | 未观察到 |
| ID `2026122501` | 32B | `2026122501 / 0` | `川蜀纪行 / 2`（UTF-8 12B） | `1795831200 / 0` | `1800287999 / 0` | 未观察到 |

字段语义以现有 `activitypb.proto` 的 `ActivityWindow` 定义为参照；原始记录中的字段号、wire 和值另行核实。这里的“无额外字段”只限定这两条 32B 目录记录，不外推到其他 `ActivityData`。全会话 ActivityService 元数据扫描仅命中上述 4 对 RPC（`List` 1 对、`GetGroup` 1 对、`Operate` 2 对）；没有以川蜀目录 ID 为 selector 的 `GetGroup`/`Operate`，没有川蜀完整 `ActivityData`。目录时间落在抓取时刻范围内只是时间比较，不是可参与、解锁或进行中状态证据。

### 关联请求与错误码

| 新会话配对/帧 | 结果 | 川蜀关联判断 |
| --- | --- | --- |
| N#48→N#63、N#87→N#98、N#175→N#185，`TaskInfo`，`client_seq=27/41/80` | 三个 reply 均 402B、`error_code=0`；每次解码为 4 条其他任务和 2 个活跃度项 | 任务描述/参数中未见“川蜀/纪行”或 `2026122500/2026122501`；不将通用任务归给川蜀 |
| N#275→N#276，`GetBulletinDetail`，`client_seq=125`，请求 id `26120401` | `error_code=0`；完整回复标题“游戏更新公告”，完整正文未命中“川蜀/纪行”字样 | 确认是泛更新公告；不作为川蜀玩法或公告佐证 |
| N#285→N#286，`GetBulletinDetail`，`client_seq=130`，请求 id `26112401` | `error_code=0`；完整回复标题“以薯换福”，完整正文未命中“川蜀/纪行”字样 | 属于另一活动；不作为川蜀证据 |
| `ItemService.Use`：N#123→N#124、N#139→N#140、N#164→N#165、N#309→N#310、N#314→N#315 | 按序号对应 `client_seq=58/66/76/142/144`；错误码依次为 `1033011/0/0/0/0`；N#124 文案为“互动道具同时存在数量已达上限” | 未确认与川蜀有关；不将该错误解释成川蜀活动状态 |

本节针对性执行了现有 `tools/decode-latest-protocols.js` 的 `List`、`GetGroup`、`Operate`、`TaskInfo`、`GetBulletinDetail` 方法过滤，并用 `--all --summary` 清点相关 service/method 元数据；只向记录中写脱敏后的帧号、selector、长度、错误码与公告标题，不保存 decoder 明文输出。TS 源码加载通过 Node 内存 TypeScript 转译 hook 调用既有 decoder，没有生成工具或共享代码改动。本次未对完整会话运行兼容性 audit；主代理仅对商店相关帧做了子集 audit，结果见[稀有商店报告](./rare-shop-protocol-2026-12-05.md)，不外推到全会话。

输入 SHA-256：

```text
抓包的帧.txt
6E84F7075D9A148E446EE3C93729C82F2AE008C23D0EB679E007554B2019244C

2026-12-05-224136.saz
418684218F6766C7691A5E6AB0138E053F9DD695C63CB57045F4E82711C32F0A

session-1796485702421/manifest.jsonl
62CC3E51835B416AFADA48819AA1C68D0711DDB05892779747412B0502EF1131
```

### 文本截断的直接核验

| 帧 | 方法/事件 | 文本显示 Size | 实存字节 | 影响 |
| --- | --- | ---: | ---: | --- |
| T#34，23:01:37.558 | ActivityService.List response | 4267 | 167 | body 声明 4168B，仅存 68B；活动目录尾部缺失 |
| T#81，23:01:38.505 | ActivityService.GetGroup response | 1624 | 167 | body 声明 1521B，仅存 64B |
| T#82，23:01:38.516 | ActivityService.Operate response | 1646 | 167 | body 声明 1544B，仅存 65B |
| T#64，23:01:37.835 | TaskService.TaskInfo response | 497 | 167 | body 声明 402B，仅存 72B |
| T#57，23:01:37.814 | BulletinBoardService.GetBulletinList response | 238 | 167 | body 声明 119B，仅存 48B |
| T#228，23:02:51.767 | BulletinListChangedNTF | 175 | 167 | EventMessage 声明 168B，仅存 160B；通知尾部缺失 |

截断 gate 不等于其每一子字段都缺失：部分请求的加密 `body` 完整、仅 gate 的后续 token 被截断。分析器只在长度确认完整时解密该 `body`；不恢复、不输出 token，不以完整 gate 解码失败为由误丢可用请求。

## 历史 S# 川蜀窗口字段复核（保留）

本节对应旧 SAZ 会话；该会话的直接证据为 **S#36，2026-12-05T22:39:37.3978291+08:00**。gate 大小 `4263B`，WebSocket 记录大小 `4267B`，protobuf body `4164B`，`message_type=2`，`error_code=0`。

配对请求 **S#20，2026-12-05T22:39:37.3728295+08:00**，`ActivityService.List`，解密 body 为 `game_scene_id=1`。配对同时满足：同一 SAZ 会话、相同服务和方法、`client_seq=8`、请求先于响应。无须引用或输出 trace、token 或账号标识。

| protobuf 路径 | wire | 第 1 条真实值 | 第 2 条真实值 | 证据等级 |
| --- | ---: | --- | --- | --- |
| `ActivityListReply.field2[*].field1` / 本地定义 `ActivityWindow.id` | 0 | 2026122500 | 2026122501 | 确定 |
| `ActivityListReply.field2[*].field2` / `ActivityWindow.name` | 2 | 川蜀纪行 | 川蜀纪行 | 确定，UTF-8 长度 12B |
| `ActivityListReply.field2[*].field3` / `ActivityWindow.begin_time` | 0 | 1795831200 | 1795831200 | 确定 |
| `ActivityListReply.field2[*].field4` / `ActivityWindow.end_time` | 0 | 1800287999 | 1800287999 | 确定 |
| 每条目录记录的 payload 长度 | — | 32B | 32B | 确定 |

两条目录记录均只含上述四个字段，未观察到额外未知字段。字段名来自现有 `core/src/proto/activitypb.proto` 的 `ActivityListReply`/`ActivityWindow`，同时用通用 wire reader 核对字段号、wire 类型和值，不根据编号形态猜字段语义。

**推断边界（旧 SAZ）：**以明确的 UTC+08:00 换算，S#36 抓取时刻落在两条窗口起止时间之间；这是日历比较，**不是**服务端“可参与/已解锁/进行中”的状态字段。`2026122500` 与 `2026122501` 是否分别为活动组与子活动，该历史窗口记录没有 `group_id`，保持未知。也不得把 ID 中的 `1225` 当作开始日期。

## 历史 T#/S# ActivityService 覆盖（保留）

### SAZ：完整帧

| 配对 | 时间，2026-12-05 UTC+08:00 | seq | 解密请求 selector | 回复证据 |
| --- | --- | ---: | --- | --- |
| S#20→S#36 | 22:39:37.3728295→22:39:37.3978291 | 8 | List：`game_scene_id=1` | `activities` 仅以薯换福组 `2026111707`，子项 `2026111708/2026111709`；川蜀只在 `activity_windows` 两条中出现 |
| S#105→S#107 | 22:39:43.2473345→22:39:43.2817530 | 49 | GetGroup：`group_id=2026111707` | 返回以薯换福；body 1517B |
| S#106→S#108 | 22:39:43.2717460→22:39:43.2900340 | 50 | Operate：field1=`2026111708`，field2=`92` | 回复回显相同 selector；body 1536B；不属于川蜀 |
| S#109→S#110 | 22:39:44.7657686→22:39:44.7858683 | 51 | Operate：field1=`2026111708`，field2=`97` | 回复回显相同 selector；body 1572B；兑换目录属于以薯换福 |
| S#115→S#116 | 22:39:54.4384441→22:39:54.4545991 | 54 | Operate：field1=`2026111708`，field2=`96` | 回复回显相同 selector；body 1458B；兑换动作属于以薯换福 |

以上每对均为服务、方法和 seq 三者相同，且方向、顺序相符，错误码为 0。该历史 SAZ 会话中没有以 `2026122500/2026122501` 为 selector 的 GetGroup 或 Operate，也没有活动专属 Notify。

### 文本：可恢复 selector，回复仅前缀

| 配对 | 请求→回复显示时间 | seq | 可确认 selector |
| --- | --- | ---: | --- |
| T#18→T#34 | 23:01:37.543→23:01:37.558 | 7 | List：`game_scene_id=1`；回复目录缺失，不能据此判定是否含川蜀 |
| T#69→T#71 | 23:01:38.036→23:01:38.055 | 32 | Operate：2026111708 / 92 |
| T#79→T#81 | 23:01:38.471→23:01:38.505 | 36 | GetGroup：2026111707 |
| T#80→T#82 | 23:01:38.494→23:01:38.516 | 37 | Operate：2026111708 / 92 |
| T#135→T#137 | 23:01:48.800→23:01:48.823 | 64 | GetGroup：2026111707 |
| T#136→T#138 | 23:01:48.811→23:01:48.834 | 65 | Operate：2026111708 / 92 |
| T#139→T#140 | 23:01:49.801→23:01:49.818 | 66 | Operate：2026111708 / 97 |
| T#147→T#148 | 23:01:59.205→23:01:59.246 | 70 | Operate：2026111708 / 96 |
| T#154→T#155 | 23:02:04.366→23:02:04.413 | 73 | Operate：2026111708 / 92 |
| T#157→T#159 | 23:02:05.873→23:02:05.893 | 75 | Operate：2026111708 / 97 |

所有列出的请求 body 均完整并成功解密；回复的 Operate selector 是实存明文前缀。GetGroup 的目标来自该会话自己的请求，不用 SAZ 的数据代填。文本也没有川蜀 selector；未捕获不等于服务端不存在。

## 历史 T#/S# Task、Item、公告、通知与资源（保留）

| 范围 | 具体证据 | 与川蜀的关系/缺失 |
| --- | --- | --- |
| SAZ TaskInfo | S#62→S#64，seq28，22:39:37.6302881→22:39:37.6438241；S#81→S#92，seq38，22:39:40.7116120→22:39:40.7414900；两回复 body 均 402B | 两次均为通用任务：101061（等级提升至153级）、200020（采摘1次果实）、200021（在1个好友农场进行互动）、200019（每日登录游戏），另有日/周活跃奖励；没有川蜀名称、活动关联或专属任务 |
| 文本 TaskInfo | T#60→64、87→98、119→128、195→205、244→253；seq27/41/57/92/112 | 五个回复均声明497B、实存167B；任务主体缺失；不以 SAZ 任务代填 |
| SAZ ItemNotify | S#117，22:39:54.4551799；紧随 S#116 的以薯换福兑换回复 | 物品80011 delta +17；物品1033 delta -144500，且1033的限制明确引用2026111708；是以薯换福旁证，不归川蜀 |
| SAZ ItemUseDailyNotify | S#7，22:39:36.4862905，事件 body416B | 通用物品使用额度，无川蜀活动关联；SAZ 没有 ItemService RPC/Bag |
| 文本 ItemService.Use | T#186→T#188，23:02:21.928→23:02:21.963，seq89；两帧完整 | 使用6011×1，返回社交奖励1101×30；没有川蜀关联。请求的账号/目标标识不输出 |
| 文本 ItemNotify | T#149，23:01:59.246 | 80001 delta +16、1033 delta -112000；1033限制同样引用2026111708，属于以薯换福 |
| 文本其他 Item 通知 | T#190、T#262 可完整解码；T#5、T#189、T#231 的 ItemUseDailyNotify 截断 | 已见6011/1101变化或通用额度；无川蜀映射，不把通用通知当作川蜀奖励 |
| SAZ 公告列表 | S#56→S#59，22:39:37.6067464→22:39:37.6289332，seq25；回复body119B | 26120401“游戏更新公告”、26112401“以薯换福”，status=1/type=2；无“川蜀纪行”标题，无 GetBulletinDetail 请求。更新公告正文未捕获，正文是否涉及川蜀未知 |
| 文本公告 | T#54→T#57，23:01:37.797→23:01:37.814，seq24；T#228，23:02:51.767 的 BulletinListChangedNTF | 列表回复与变更通知均截断；尾部和可能的链接/正文缺失，不声称“公告无川蜀内容” |
| 活动静态配置/资源 | SAZ 共6个 ZIP条目，仅一个185会话的握手、元数据、WS记录及索引；逐条检查 `_c.txt/_s.txt` 无配置/JSON/活动资源HTTP内容 | 没有川蜀配置表、Prefab、资源URL/manifest或公告正文响应。没有发起CDN请求或账号网络请求 |
| 仓库已有定义/静态配置检索 | 历史分析对 core 内 `.proto/.json/.ts/.js/.md` 检索川蜀纪行、2026122500、2026122501，无命中 | 当时仓库未提供可交叉确认的川蜀字段/物品映射；该历史分析未改 proto，也未将候选字段号编入定义 |

## 历史 T#/S# 资料的确定、推断与未知清单

- **确定：**川蜀两条时间窗 ID、名称、开始秒、结束秒、对应字段号和 wire、S#20→S#36 配对，以及上述捕获覆盖/截断情况。
- **推断：**抓取时刻在窗口内。该判断仅由时间比较得出。
- **未知：**活动组/子活动父子关系、活动 `type`、可见/解锁/参与状态、业务进度、每日状态/重置机制、Task ID/条件/目标/当前进度、货币与物品 ID、兑换 goods ID/消耗/限额、奖励/领取状态、Operate 命令及参数槽、失败码语义、资源配置和UI界面。
- **仍需的本地证据：**包含川蜀完整 `ActivityData` 的 List/GetGroup 回包；以该活动真实 selector 发出的完整请求/响应；对应前后 Task/Item Notify；与川蜀相关的公告详情及活动配置/资源响应。优先提供原始 SAZ 或完整二进制，避免167B展示列导出。该历史分析未操作真实账号补抓。

## 方法、工具边界与本地复核

本轮先读取仓库根 `AGENTS.md`；workspace 内 `**/SKILL.md` 搜索无匹配，host skill 工具不可用；MCP 工具目录中无本地 decode/audit 工具，在线 Fiddler 会话工具与本地离线二进制分析无关。新会话只用本地现有 decoder 和文件校验，不启动浏览器、不查询账号会话。

历史 T#/S# 分析使用独立脚本 `tools/analyze-sichuan-journey.js`：仅读输入，以 Node 内建 ZIP central-directory/deflate 读取 SAZ，自解析 `raw/185_w.txt` 的 Request-Length/Response-Length 记录及 RFC6455 mask/扩展长度，依捕获顺序处理 SEND/RECV。请求 body 使用已有 `crypto-wasm.ts` 解密；Response/Notify 使用 `protobufjs` 和仓库已有 proto，川蜀目录字段另由通用 wire reader 复核；文本模式区分完整 body 与截断 gate。

本轮 N# 更新**只修改本川蜀报告**，没有修改分析脚本、其他文档、proto、共享代码、官方资源或输入抓包。以下命令与自检结果是既有 T#/S# 分析记录；新会话的定向 decoder 运行方式和结果列于前文 N# 小节。

### 历史 T#/S# 复核命令与结果

已运行：

```powershell
node --check tools/analyze-sichuan-journey.js
pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js --self-test
pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js --summary
pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js --activity
pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js --related
pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js --text
pnpm -C core exec tsx ../tools/analyze-sichuan-journey.js --resources
```

历史自检结果：`PASS`；149条长度/mask校验、149条gate解码、70对响应配对；两条川蜀窗口ID及全部四字段与预期相同，川蜀完整ActivityData计数为0。TSDK会输出Node小游戏完整性函数环境提示，tsx会输出DEP0205弃用提示；该历史会话解密与校验无失败。
