# Helper 协议会话与活动素材索引

> Helper 协议采集页面、分享链接探测插件及配套接口已移除。以下内容保留为历史协议核验记录，页面操作步骤不再适用于当前版本。

网页“协议采集”页面只读 `qq-farm-code-helper-main` 生成的 Helper 会话；不采集 `qq-farm-bot` 自身 WebSocket 流量。

## 页面操作

1. 在 Helper 的“协议模式”生成会话目录。在“协议采集”页面输入任意 `session-*` 目录路径（也可用“探测同级会话”一键切换同父目录下的其他会话目录），不绑定固定机器路径。
2. 登录 QQ 农场面板，左侧点“协议采集”→“扫描并分析会话”。扫描只读 `session.json`、`manifest.jsonl`、`connections.jsonl` 与编号 `NNNNNN-send/recv.bin`，绝不读取 `handshakes` 目录，也不读取外部分析报告作为运行时依据。
3. **抓包帧与调用证据工作台**：
   - **调用配对证据**：严格按 `connection_id + client_seq` 配对请求与响应（不按帧相邻关系猜测），标出穿插帧数、响应延迟、网关 `error_code`、缺失或歧义状态；对紧随响应的 `ItemNotify` / `BasicNotify` 仅作为时间邻近上下文提示。支持隐藏保活/反作弊噪音、仅看以薯换福、按状态与关键字筛选，并支持一键复制 Markdown 调用证据表。
   - **离线 TSDK 请求体解密**：复用项目已有 QQ `TsdkRuntime` 离线解密请求 body 并校验“解密再加密与原始密文一致”；不可解码或无对应 proto 定义时明确标注状态（`wire-only` / `request-body-transformed-or-opaque`），不伪装为明文解析结果。
   - **全量帧清单 / 服务端通知 / RPC 命令汇总 / 单帧详情抽屉**：支持从调用配对、通知、活动记录或命令汇总直接跳转到原帧，按需读取单帧完整 `wireSummary`、脱敏 JSON、重编码一致性及未知字段号。
4. 页面同时保留 `ActivityService.List`、`GetGroup` 与公告列表解析，活动 body 副本保存在 runtime 的 `protocol-captures/<会话路径哈希>/raw-bodies/`。
5. 活动 JSON 中出现的 URL 可直接进入独立下载流程。Cocos `resource path` 不是 URL；要将其精确映射为 CDN 地址，需提供同版本小程序 `settings.json` 中的 `assets.server`、bundle 名和 `bundleVers`，再用“解析 Cocos manifest”。manifest 精确命中且含 PNG native hash 时才得到 URL；没有对应 manifest 时保留未解析项。
6. 点“下载 HTTPS 素材”后，下载器按活动 ID / 版本 / SHA-256 去重，校验响应类型、大小和内容哈希，并保存到 runtime `protocol-captures/<会话路径哈希>/assets/`。页面显示资源清单及校验状态。

索引文件位于 runtime `protocol-captures/<会话路径哈希>/activity-index.json` 和 `resource-manifest.json`。保留天数、磁盘上限只作用于 bot 本地副本，当前所选会话的索引与 body 保留；Helper 原始会话只读，绝不清理。磁盘预算低于当前会话所需空间时，扫描会提示预算不足。

## 已验证的“以薯换福”会话

`session-1795624137192` 共 174 帧，扫描结果核验：

- `ActivityService.List`：活动组 `2026111707`，子活动 `2026111708`、`2026111709`。
- `ActivityService.GetGroup`：详情包含 `YiShuHuanFuMainUI` 与完整中文规则 JSON。
- `BulletinBoardService.GetBulletinList`：公告“以薯换福”，公告 ID `26112401`，图片 URL `https://cdn-resource.nqf.qq.com/uploads/gengxingonggao_bn.png`。

因此页面“素材为空”的一部分原因已修复：公告图片从 Bulletins 响应提取，而非仅从活动 GetGroup body 寻找 URL。GetGroup 提供的活动规则文本尚不含活动内图片的 Cocos 资源路径；页面可以显示资源引用，但补齐活动内图标/背景需匹配该小程序版本的 Cocos manifest。牧歌资产清单不会用于猜测以薯换福的资源。

## 以薯换福活动映射与素材

会话 `session-1795660033338` 的 `GetGroup` 规则确认：每日首次进入弹出今日售价并可领种子；种子种入普通农田，收获红薯并额外获得蜜薯；蜜薯可售予本人小铺，或通过好友分享的铺卡进入好友小铺售卖。好友售卖占用对方每日接收额度并给予好友福气币分红。每日首次成功分享本人小铺至 QQ/微信好友或群聊触发分享暴击，提升售价并于每日 0 点清零；每日 24:00 系统按本人当日最终收购价售出全部持有蜜薯，入账福气币后清零蜜薯。

同会话逐帧验证种植：`Plant(seed_id=20307)` 回包为红薯 `plant_id=1020307`、`fruit_id=40307`。该会话 Bag 数据曾被早期 DTO 标成蜜薯 `1033`；对照参考仓库 `core/src/services/activity-center/yishuhuanfu.ts` 的物品映射及另一组已核实活动夹具，`1032` 才是蜜薯、`1033` 是福气币。因此此处保留旧会话原始值与旧解释的分歧记录，不再将其作为蜜薯物品 ID 依据。静态植物配置补入活动作物；本会话没有验证黄金红薯的服务器 ID，黄金图仅作为独立展示素材，不映射未知 ID。

证据层级说明：本仓库此前记录的 `operate_type=92/98` 与 field 192/198 来自 `session-1795660033338` 的早期解码/解释。当前工作区并未找到该 Helper 会话目录的原始 `*-recv.bin`，故无法在本机重放其 raw protobuf 来重新断言其 wire bytes；该记录低于参考仓库 `yishuhuanfu-proto.test.js` 所列官方抓包固定 hex 与 proto 定义。后一组独立固定 hex 显示外层字段 2 为 `cmd`：领种子 `cmd=91` 参数 field 191（hex `...105bfa0b00`），铺子查询 `cmd=92` 参数 field 192 且嵌套 `shop_gid`（`...105c820c0608abadf9dc03`）；GetGroup 状态为主活动 field 130。实现已依该更强证据改用 `Yshf*` 请求/回包消息，拒绝使用旧 field198 领种子构造。完整证据来源与字段释义见参考仓库 `core/tests/yishuhuanfu-proto.test.js`、`core/src/proto/activitypb.proto`；缺失本地 raw 会话仍记为未复核，而不伪称完成原始证据重放。

参考仓库还提供 cmd 93 卖薯、95 收购记录、96 兑换、97 目录、98 分享、99 提成领取的固定夹具/消息定义。后端实现复用这些模型并做活动期、输入、余额、铺子额度和回包验证；固定hex回归见 `core/tests/sweet-potato-protocol.test.js`。

运行验收：`pnpm typecheck:web`、`pnpm -C web test`；后端 `pnpm -C core typecheck` 与定向 `node --test core/tests/sweet-potato-gameplay.test.js`。
