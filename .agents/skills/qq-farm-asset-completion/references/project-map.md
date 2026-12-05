# 资源链路与入库约定

本文中的项目路径以确认后的仓库根目录为准。先读取当前文件再复用，路径与接口可能随项目演进变化。只在相应环节读取所需实现。

## 维护入口

| 目标 | 实现或示例 |
| --- | --- |
| 官方表、名称、编号、Cocos 路径调查 | [tools/inspect-cdn.js](../../../../tools/inspect-cdn.js)；`core` 的 `inspect:cdn` script |
| 官方整表下载、TextAsset 提取与解码 | [tools/download-game-config.js](../../../../tools/download-game-config.js) |
| 精确图片映射、PNG 校验、下载 | [tools/download-game-images.js](../../../../tools/download-game-images.js) |
| 本地配置加载及图片 ID 查询 | [core/src/config/gameConfig.ts](../../../../core/src/config/gameConfig.ts) |
| 资源根目录，特别是源码/编译布局 | [core/src/config/runtime-paths.ts](../../../../core/src/config/runtime-paths.ts) |
| 图鉴 fruit_id → 名称、图片与购买种子 | [core/src/services/illustrated.ts](../../../../core/src/services/illustrated.ts) |
| 背包 ItemInfo → 名称、type、category 与图片 | [core/src/services/warehouse.ts](../../../../core/src/services/warehouse.ts) |
| 官方来源、图片 SHA-256 示例 | [missing-assets-manifest.json](../../../../core/src/gameConfig/seed_images_named/missing-assets-manifest.json) |
| 真实配置、背包/图鉴离线夹具示例 | [missing-crop-assets.test.js](../../../../core/tests/missing-crop-assets.test.js) |
| 工具发现、解析与离线依赖夹具 | [cdn-inspector.test.js](../../../../core/tests/cdn-inspector.test.js) |
| 工具详细用法 | [docs/tools.md](../../../../docs/tools.md) |
| 已完成案例，仅作样例 | [2026-12-06 补齐记录](../../../../docs/missing-crop-assets-20261206.md) |

## 官方来源选择

默认根目录为 `%APPDATA%\QQEX\miniapp\temps\miniapp_src`，候选 `1112386029_3_*`，同时确认 `game.js`、`game.json`、`tsdk/tsdk.wasm` 和 `assets/` 存在。按 WASM 修改时间选择最新完整包，不硬编码某次包哈希。

调查工具把 `src/settings*.json` 复制到系统临时目录，再读取 `assets.server`、`assets.remoteBundles` 与 `assets.bundleVers`。CDN 地址、各 bundle 名称和版本、导入及原生 hash 都从本轮证据获取，不沿用历史值。返回的 `source.snapshotSource` 可作为下载脚本的 `--source` 工作副本。

需要整表时把输出放临时目录：

```powershell
# SNAPSHOT_SOURCE 来自本轮 inspect 输出，CONFIG_OUTPUT 是系统临时目录。
node tools/download-game-config.js --source SNAPSHOT_SOURCE --output CONFIG_OUTPUT
```

整表下载会检查跨表引用；只拷贝本批相关、已核验的记录进入项目。每轮记下官方表 URL、source/bundle 版本和解码后摘要。配置缓存与下载工作副本是调查产物，项目运行使用已入库的静态数据。

## 图片 API 与选择性下载

现有图片工具的导出 API（使用前核对当前实现）：

- `readSettings(sourceDir)` 读取工作副本。
- `loadManifests(settings, retries)` 加载 remote bundle 清单。
- `buildPathIndex(manifests)` 建立精确路径索引。
- `mapAll(inputs, pathIndex, manifests, settings)` 映射物品与植物。
- `createMappingRecord(...)` 支持已确认的单个资源路径。
- `downloadImages(records, { output, concurrency, retries })` 校验并保存已映射图片。

`mapAll` 的最小输入：

```javascript
const inputs = {
  itemInput: { value: selectedItems },
  plantInput: { value: selectedPlants },
  itemById: new Map(allRequiredItems.map((item, index) => [item.id, { item, index }])),
};
```

`itemById` 包含所有所选植物的种子/果实引用，不限于本批准备下载的物品。先检查每条 mapping 状态，全部命中项下载到临时目录并校验，再入库。

图片规则：

- `icon_res` 非空时用实际 SpriteFrame 路径与同组 ImageAsset。
- 否则按当前工具对 `asset_name`、`bundle_name` 的规则映射；作物常见路径为 `model/v4/<asset_name>_Seed`，这里只是形状示例，实际以 manifest 唯一命中为准。
- 解析跨 bundle 的 `redirect`、`deps`、UUID 和 `versions.native`。
- `Plant` 图片依赖实际种子/果实物品的 `asset_name`。黄金资源路径往往不同，应查官方表，不复用普通图冒充黄金图。
- `PATH_NOT_FOUND`、`PATH_AMBIGUOUS`、`TRANSCODE_REQUIRED` 等结果保留原始原因，再转向准确来源或专项提取；HTTP 200 也须通过 PNG 内容校验。
- CLI 默认整批下载。对于少量缺项，使用单张 `inspect --download` 或筛选后的导出 API，避免下载整表数千张无关图片。

## 配置入库与消费者

常规物品图放 `core/src/gameConfig/seed_images_named/seed_images/<ID>.png`。图片路径由统一配置函数生成，常见静态 URL 为 `/game-config/seed_images_named/seed_images/<ID>.png`。改变名称或类型前确认消费者读取的是 ItemInfo、Plant 还是协议字段；仅补图片不能解决配置缺失引发的错误名称和分类。

物品 `type`、植物 `id/seed_id/fruit`、图鉴 `param/type/illustrated_type/sort` 一并核对。按实际消费者决定是否保存植物 ID 对应图片。新作物的 `size`、等级、售卖条件沿用官方字段和当前项目规则。活动静态图片放 `web/public/activity/<slug>/`，保留该活动已有 manifest 格式及协议路径文件名契约；下面的校验器专门处理普通物品/植物清单。

对已有配置建立修改前工作树快照。纯追加使用 JSON 前缀语义比较或按 ID 比较确认旧行完整保留；确需修改旧行时单独列出受影响字段，基线检查按批准的实际变更范围判断。

## 普通物品/植物 manifest 契约

普通物品/植物批次可沿用以下字段。`file` 相对 manifest 所在目录，路径不得跳出该目录。每个文件记录一次；多个本地文件来自同一官方 URL 是正常现象。

```json
{
  "schemaVersion": 1,
  "source": {
    "package": "本轮官方包标识",
    "bundles": { "mainscene": "本轮版本" }
  },
  "configuration": [
    {
      "table": "ItemInfo",
      "addedIds": [20533],
      "url": "https://OFFICIAL_CDN/config-import.json",
      "sha256": "解码后完整官方 JSON 文件的 SHA-256",
      "hashFormat": "decoded-json-file"
    }
  ],
  "records": [
    {
      "kind": "ItemInfo",
      "outputId": 20533,
      "name": "金魔方种子",
      "file": "seed_images/20533.png",
      "url": "https://OFFICIAL_CDN/native-image.png",
      "sha256": "本地图片实际字节的 SHA-256",
      "width": 100,
      "height": 100
    }
  ]
}
```

此片段仅说明字段形状，使用真实查询结果填写 URL、版本、摘要、名称和尺寸后才入库。实际来源清单宜保留工具产生的 mapping、declaring/owner bundle、UUID、hash 和 redirect 链。

附带 `scripts/verify-assets.cjs` 只读取本地文件：

```powershell
node .agents/skills/qq-farm-asset-completion/scripts/verify-assets.cjs --help
node .agents/skills/qq-farm-asset-completion/scripts/verify-assets.cjs --repo . --manifest core/src/gameConfig/seed_images_named/missing-assets-manifest.json
```

可选 `--baseline` 指向三张配置在修改前的工作树副本目录，用于严格的“旧行保持前缀不变”追加校验。可选 `--official-config` 指向本轮整表解码目录，核对新增行及 `decoded-json-file` 摘要。来源 JSON 摘要的真实性只有在提供对应官方工作副本时才会核验；没有该参数时仅检查摘要格式。脚本校验当前本地状态，不代表官方 CDN 最新状态或真实页面验收。

## 回归与交付

已有相关离线回归：

```powershell
pnpm -C core build
node --test core/tests/missing-crop-assets.test.js core/tests/cdn-inspector.test.js
```

根据本批目标增加测试，固定官方名称、type 和关键引用期望，避免从待测配置反向生成全部期望值。对图鉴/背包 API 使用现有 Protobuf 夹具和 mock；验证数量、UID 等无关字段保持，消除真实账号网络依赖。

需要扩大全量检查时运行 `node --test core/tests/*.test.js`。出现失败调查具体断言，用修改前工作树副本隔离数据变更；历史案例的通过/失败数量不是本轮结论。交付注明实际运行命令、结果和未执行的检查。前端布局、真实数据状态、账号操作和后端重启遵循当前项目约定及用户本轮要求。
