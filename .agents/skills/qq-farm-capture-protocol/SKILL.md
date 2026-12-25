---
name: qq-farm-capture-protocol
description: 离线分析 QQ 农场小程序日志帧、Helper protocol-captures/session-* 抓包及仓库自采帧。用于按连接配对 send/recv，定位功能 RPC，解包 gatepb.Message 和通知，核对 protobuf 及活动配置，并用脱敏夹具修复页面。
---

# QQ 农场日志帧 → 协议 → 页面

先读 [AGENTS.md](../../../AGENTS.md) 和 [协议采集说明](../../../docs/protocol-capture.md)。从仓库根目录 `qq-farm-bot/` 执行，输入是**本地会话目录**和目标功能，不是登录信息。只读原会话和官方目录，不读 `handshakes/`，不连接账号、不回放请求、不执行游戏操作。禁止提交或打印 token、登录体、握手 URL、账号标识及原始帧。

## 1. 校验清单，先看元数据

Helper v2：`session.json` 描述格式，`manifest.jsonl` 每行有 `sequence / connection_id / timestamp_ms / direction / file / size`，`connections.jsonl` 用于核对连接。顶层 `000001-send.bin` 是请求（`client_to_server`），`000002-recv.bin` 是响应或通知（`server_to_client`）。仓库 `runtime/captures/<日期>/<sessionId>` 也可能是纯数字 `00000001.bin`；以清单和网关方向为准，`activities/` 中业务体不能当帧。

安装好工作区依赖后使用 `pnpm -C core exec -- tsx`，传**绝对路径**，因为 `-C core` 会改变工作目录。以下 PowerShell 例子针对 Helper v2：

```powershell
$capture = 'D:\path\to\protocol-captures\session-<timestamp>'
$rows = @(Get-Content -LiteralPath (Join-Path $capture 'manifest.jsonl') -Encoding UTF8 | ForEach-Object { $_ | ConvertFrom-Json })
$files = @(Get-ChildItem -LiteralPath $capture -File -Filter '*.bin')
if (!$rows.Count -or $rows.Count -ne $files.Count) { throw "帧数和清单不一致" }
$byFile = @{}
foreach ($r in $rows) {
  if ($r.file -notmatch '^(\d+)-(send|recv)\.bin$' -or [long]$Matches[1] -ne $r.sequence -or $byFile.ContainsKey($r.file)) { throw '清单文件名或序号异常' }
  $dir = if ($Matches[2] -eq 'send') { 'client_to_server' } else { 'server_to_client' }
  if ($dir -ne $r.direction -or (Get-Item -LiteralPath (Join-Path $capture $r.file) -ErrorAction Stop).Length -ne $r.size) { throw '方向或大小不符' }
  $byFile[$r.file] = $r
}
$frames = @(pnpm -C core exec tsx ../tools/decode-latest-protocols.js "$capture" --all --summary | ForEach-Object { $_ | ConvertFrom-Json })
if ($LASTEXITCODE -ne 0 -or $frames.Count -ne $rows.Count) { throw '检查缺失、损坏或非网关帧' }
$frames | Where-Object { $_.service -match 'solar' -or $_.event -match 'solar' } |
  Select-Object file, @{n="conn";e={$byFile[$_.file].connection_id}}, direction, service, method, event, clientSeq, errorCode
```

两个 CLI 都只遍历目录顶层 `.bin`，**不会**代查 manifest，且会跳过无法解码的网关帧。清单有重复序号、大小/方向不符或遗漏时先记录，勿将破损样本当成功。将 `solar` 换成英文功能关键词；无命中时按 `service, method, event` 分组，围绕用户操作时间查看 `ActivityService.List/GetGroup` 等。

## 2. 配对与解包

- 按 [game.proto](../../../core/src/proto/game.proto) 先解 `gatepb.Message`，仅取 `meta=1` 和 `body=2`。`meta.message_type=1/2/3` 分别是请求、响应、通知。核对清单方向；错误码非零只记为网关失败，不解作成功结果。
- 用 `connection_id + client_seq` 配对，再核对 `service_name + method_name`；重连可复用序号，不能跨连接或按帧相邻猜测。分别记录缺失、重复、非零错误和成功。不要把 int64 标识符转成不安全的 JS Number。
- 通知解 `gatepb.EventMessage` 后按 `message_type` 完整名找内层类型；只说明状态变化，不能替代 RPC 成功证据。`--service` 包含该服务的 RPC 与通知；未限定服务时，用 `--all --summary` 粗查全会话通知。
- 空请求体是常见合法值。响应、通知直接按 protobuf 读取。对非空请求只使用项目现有支持，无法正常读取就标记 opaque，停止推断；不要尝试绕过保护。登录请求和响应不做业务分析。

## 3. 缩小范围并审计

```powershell
$svc = 'gamepb.solartermspb.SolarTermsV2Service'
$method = 'GetSolarTermsV2'
pnpm -C core exec tsx ../tools/decode-latest-protocols.js "$capture" "--service=$svc" --summary
pnpm -C core exec tsx ../tools/audit-capture-compatibility.js "$capture" "--service=$svc"
if ($LASTEXITCODE -ne 0) { throw '定向审计不通过，请先核对映射和帧' }
# 完整结果仅在本地管道内处理。按目标方法选择允许展示的字段。
pnpm -C core exec tsx ../tools/decode-latest-protocols.js "$capture" "--service=$svc" $method |
  ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.direction -eq 'RECV' -and $_.errorCode -eq '0' } |
  Select-Object file, clientSeq, @{n="events";e={$_.known.events.Count}}, @{n="seasons";e={$_.known.seasons.Count}}, @{n="default";e={$_.known.default_event_id}}
```

- [解码器](../../../tools/decode-latest-protocols.js) 默认只查 `selected`；`--all` 放开方法白名单；`--service=<完整服务名>` 精确限定 RPC；位置参数是方法名。`--summary` 不展开业务体；`--shape` **含样本值**，非脱敏输出。完整结果包含 `bodyHex`、`raw`、`known`，不要直接贴到报告。
- `known=null` 先查 `knownType`，有 `known.error` 先核对方向与定义；`ActivityService.Operate` 请求没有通用类型。类型加载使用 `keepCase: true`。解析成功不等于字段齐全，protobuf 可忽略未知字段。
- [审计器](../../../tools/audit-capture-compatibility.js) 的 `rpcTypes` 使用 `[Request, Reply]`；节令共用 [solar-rpc-types.js](../../../tools/solar-rpc-types.js)。`missing RPC mapping` 先补映射；`unknown field` 保留字段号；`wire X, expected Y` 查类型、嵌套与 packed 编码。不要删除旧字段凑通过。定向审计零命中也失败；通过只覆盖选中且实际出现的 wire 字段，不证明未出现字段、动作或全会话。

## 4. 恢复业务语义并交付

1. 回包决定时间窗口、奖励、状态、进度、归属和资格。题目、显示名等静态项用同版本官方配置核对；按 [AGENTS.md](../../../AGENTS.md) 定位 `miniapp_src` 的完整包和 `gamecaches/cacheList.json`。用 `game.js` 的生成定义确认字段号、类型、默认值；空帧不能证明字段不存在。活动列表另查 [activitypb.proto](../../../core/src/proto/activitypb.proto)，不要把 bytes 一律当 JSON。
2. 分开记录「实帧观测 / 客户端定义或配置 / 待核验」。交付帧号、连接、seq、RPC、响应码、按服务审计覆盖数和未覆盖项；只存最小脱敏夹具，勿将用户路径、账号进度硬编码到项目。
3. 变更 proto 同步加载器、两套映射、后端归一化及离线测试。检查 Web 与 Android 页面对空数据、未归组、状态边界、切号、刷新失败和并发操作的处理。遵循人工 UI 验收边界。
4. 节令示例见 [12 月会话核验](../../../docs/solar-calendar-20261016.md#2026-12-25-日志帧复核)。定向回归：`pnpm -C core run build:ts`，`node --test core/tests/solar-calendar.test.js web/tests/solar-calendar.test.mjs`，`pnpm -C web typecheck`，`pnpm -C web build`。
