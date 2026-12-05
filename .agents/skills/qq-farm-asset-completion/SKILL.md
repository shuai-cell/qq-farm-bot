---
name: qq-farm-asset-completion
description: 补全 qq-farm-bot 项目中未知物品、种子、普通与黄金果实的名称、图鉴记录和本地图片。用于出现“种子编号”“物品编号”、图标占位或官方素材更新时，复用官方配置表与 CDN 调查工具，入库真实资源并验证来源摘要。
---

# QQ 农场素材补全

把用户指定的缺项补入项目统一配置和本地资源，交付可追溯、可验证的结果。只需查来源时停在只读调查；用户要求“补全项目”时完成配置、图片、来源清单与测试。

## 定位项目和工具

先确认工作目录。仓库根目录应同时包含 `core/package.json`、`tools/inspect-cdn.js` 和 `AGENTS.md`；工作区根目录可能还需要进入 `qq-farm-bot/`。通过用户级技能目录调用时，先解析该目录的 junction/符号链接真实路径，再定位项目。遵循当前仓库的 [AGENTS.md](../../../AGENTS.md)，检查工作树已有修改，保留其他任务的内容。

需要工具参数、目录、manifest 契约或批量映射方法时读取 [项目资源链路与入库约定](references/project-map.md)。复用仓库中现有下载和映射函数，先核对实际脚本和参数；文档提及的命令可能尚未接入。

## 从截图和编号调查

1. 整理用户给出的 ID、名称、页面与资源路径。区分背包物品、图鉴协议中的果实 ID、种子 ID 和植物 ID；占位文案中的“种子”不证明该编号是种子。
2. 读取本地 `ItemInfo`、`Plant`、`Illustrated` 及图片映射，检查是配置缺项、图片缺失，还是现有文件的大小写、静态路由或构建产物问题。已正确的条目保持原状。
3. 使用 `inspect:cdn` 查询官方记录。默认按 WASM 修改时间选择最新且结构完整的 QQEX 包，并先把设置文件复制到临时目录。记录本轮 source、bundle 版本、配置 URL。最新完整资源包只说明调查来源，运行时是否已加载需要独立证据。

在仓库根目录运行：

```powershell
npm --prefix core run inspect:cdn -- --list-tables
npm --prefix core run inspect:cdn -- --table ItemInfo --id '20533,6011'
npm --prefix core run inspect:cdn -- --table Plant --name '花椒'
npm --prefix core run inspect:cdn -- --path 'model/v4/Crop_1159_Seed'
```

这些编号只作调用示例，每轮替换成当前缺项。查询结果不足时读取对应官方整表工作副本，通过实际 `seed_id`、`fruit.id`、图鉴 `param` 扩展关联；避免按编号加减猜关系。保留官方原始名称、type、种植等级、售卖条件、图鉴类型和排序。

## 本地补全

- 官方源码和运行缓存只读；解析、解码和下载先放系统临时目录。对准备修改的项目配置建立**当前工作树**快照，不把 `HEAD` 自动视为当前基线。
- 从同一份官方设置定位配置与图片。独立 PNG 使用现有工具的精确路径、UUID、redirect 和 native hash 映射；按需下载命中项。阶段图、图集裁切、ASTC 和 Spine 转到已确认存在的专项提取器，保留来源和转换信息；没有确切来源的项列入未解决清单。
- 对物品/作物补齐所需 `ItemInfo`、普通与黄金 `Plant`、`Illustrated` 关联行。优先仅新增缺项；已有行确需更新时逐字段核对并限定范围。避免整表覆盖和格式化整个文件。
- 保留黄金植物实际 `seed_id`（通常为 null），防止覆盖普通种子的索引。占地 `size` 以官方记录为准，2x2 显式保留 `size: 2`。沿用项目大于等于 200 级的本地种植判断，不改官方等级以绕过校验。
- 常规图标沿用 `core/src/gameConfig/seed_images_named/seed_images/<ID>.png`，按实际消费者决定需要物品 ID 图、植物 ID 图或两者。活动图片沿用 `web/public/activity/<slug>/` 与既有映射命名契约。运行和构建继续使用本地资源。
- 每批保留独立来源 manifest，或有证据地增量扩展现有清单，保留历史记录。逐项记录官方 URL、SHA-256、实际文件、尺寸和映射；配置摘要明确指向原响应还是解码后的 JSON。具体格式见参考文档。

## 验证和交付

对本 Skill 的物品/植物 manifest，使用附带的**只读**校验器。脚本路径相对 Skill 目录；以下命令从仓库根目录运行：

```powershell
node .agents/skills/qq-farm-asset-completion/scripts/verify-assets.cjs --repo . --manifest core/src/gameConfig/seed_images_named/missing-assets-manifest.json
```

`--baseline <目录>` 可比较追加前配置是否保持不变；`--official-config <目录>` 可比较清单中的新增行及解码 JSON 摘要。先查看 `--help`。历史 manifest 中的完成数量不是新一轮的固定期望值。

根据本轮实际改动执行验证：

- 核对目标 ID 唯一、名称与分类正确，种子/普通/黄金植物和图鉴引用闭合，本地图片路径存在，PNG 内容、尺寸和摘要匹配。
- 给本轮新增 ID 补固定官方期望值的回归测试，覆盖真实配置加载与必要的背包/图鉴 DTO；使用本地夹具替代账号 RPC。
- 后端配置变更后构建后端并跑相关测试。已有基线命令见参考文档；新一轮补充本轮测试。改前端时按当前项目约定补类型检查与生产构建。
- 全量测试出现其他失败时，调查后用当前工作树修改前快照隔离比较，明确报告本次结果与基线失败；保留其他任务的代码。
- 用中文报告已解决 ID/名称、配置与图片数量、来源版本、校验结果、未解决项与生效步骤。配置常在后端启动时加载，说明是否已重启；遵守项目浏览器与真实账号人工验收边界。

当配置、所需图片和来源清单全部入库且相关验证完成，才报告本批补全完成。若有缺项，逐项说明已有证据和阻塞原因，保留已验证成果。
