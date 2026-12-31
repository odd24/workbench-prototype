# 绘图图库实施与验收记录

[实施方案与 G01—G12](DRAWING_GALLERY_PLAN.md) · 起点 `76ab1e3` · 2026-12-31

## 工作项

| 编号 | 状态 | 范围与验证 |
| --- | --- | --- |
| DG-01 | 已完成 | 独立查询和计数模型、固定样本。Node 验证 G01—G04 及旧页面回归。 |
| DG-02a | 进行中 | 仓储、HTTP、数据格式及 Python 测试，核对 G06—G09。 |
| DG-02b | 待开始 | 两类图库、应用装配、样式和页面资源，迁移浏览器工作流并验证 G01—G09。 |
| DG-03 | 进行中 | 独立准备预览模块，DG-02b 后集成网格与列表、按需加载及资源释放，实测 G10—G12。 |
| DG-04 | 待开始 | 综合浏览器验收、全量门禁、文档和发布核对。 |

## 实施日志

2026-12-31 启动 DG-01。D1 采用按接口来源标记的只读摘要，项目、分类、类型和搜索相交，管理时保留类型边界。预计修改 `js/features/drawing-gallery-model.js` 和独立测试，暂不加载到页面。风险包括同名跨域、空目录、失联项目、异常占位和排序不稳。并行核对后续写入、浏览器选择器与缩略图依赖，按表中顺序集成。所有验收使用一次性目录及浏览器配置。

2026-12-31 并行准备 DG-03 的 `drawing-gallery-preview.js` 和 `test_drawing_gallery_preview.js`，只共享几何和只读 API，独立验证迟到响应与缓存上限。同步设计 DG-02b 的独立浏览器样本 `test_drawing_gallery_workflows.js`。新入口、旧测试迁移和预览接线按前置条件实施。

2026-12-31 DG-01 完成。新增查询模型及 `test_drawing_gallery_model.js`。`node test_drawing_gallery_model.js` 验证固定样本 7→3→1→2、跨类型、空项、同名、时区和失联归属，`node test_mind_map_library_workflows.js` 旧版真实浏览器通过。未改变运行页面、文件与 API。

2026-12-31 启动 DG-02a。D2 在 `workbench/` 两类图仓储和 HTTP 层对网页显式传入的 `require_existing_category` 执行目标存在检查，并在概念图普通创建前检查原项目 ID。风险是旧图、重试和历史恢复受影响，需以 Python 领域及 HTTP 用例核对，更新数据格式和服务版本。并行准备 DG-02b 前端，后端通过后集成。
