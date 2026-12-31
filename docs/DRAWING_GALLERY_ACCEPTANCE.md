# 绘图图库实施与验收记录

[实施方案与 G01—G12](DRAWING_GALLERY_PLAN.md) · 起点 `76ab1e3` · 2026-12-31

## 工作项

| 编号 | 状态 | 范围与验证 |
| --- | --- | --- |
| DG-01 | 已完成 | 独立查询和计数模型、固定样本。Node 验证 G01—G04 及旧页面回归。 |
| DG-02a | 已完成 | 仓储、HTTP、数据格式及 Python 测试，核对 G06—G09。 |
| DG-02b | 已完成 | 两类图库、应用装配、样式和页面资源，迁移浏览器工作流并验证 G01—G09。 |
| DG-03 | 已完成 | 网格与列表、只读缩略图、按需加载、资源释放、窄屏布局及 G10—G12。 |
| DG-04 | 进行中 | 综合浏览器验收、全量门禁、文档和发布核对。 |

## 实施日志

2026-12-31 启动 DG-01。D1 采用按接口来源标记的只读摘要，项目、分类、类型和搜索相交，管理时保留类型边界。预计修改 `js/features/drawing-gallery-model.js` 和独立测试，暂不加载到页面。风险包括同名跨域、空目录、失联项目、异常占位和排序不稳。并行核对后续写入、浏览器选择器与缩略图依赖，按表中顺序集成。所有验收使用一次性目录及浏览器配置。

2026-12-31 并行准备 DG-03 的 `drawing-gallery-preview.js` 和 `test_drawing_gallery_preview.js`，只共享几何和只读 API，独立验证迟到响应与缓存上限。同步设计 DG-02b 的独立浏览器样本 `test_drawing_gallery_workflows.js`。新入口、旧测试迁移和预览接线按前置条件实施。

2026-12-31 DG-01 完成。新增查询模型及 `test_drawing_gallery_model.js`。`node test_drawing_gallery_model.js` 验证固定样本 7→3→1→2、跨类型、空项、同名、时区和失联归属，`node test_mind_map_library_workflows.js` 旧版真实浏览器通过。未改变运行页面、文件与 API。

2026-12-31 启动 DG-02a。D2 在 `workbench/` 两类图仓储和 HTTP 层对网页显式传入的 `require_existing_category` 执行目标存在检查，并在概念图普通创建前检查原项目 ID。风险是旧图、重试和历史恢复受影响，需以 Python 领域及 HTTP 用例核对，更新数据格式和服务版本。并行准备 DG-02b 前端，后端通过后集成。

2026-12-31 启动 DG-02b 的页面准备。D3 图库控制器和对话框在 `js/features/`，保留概念图工厂、导图库写入适配和页面路由。预计修改 index、app、两类图 JS/CSS、响应式及受入口影响的 Node 用例。重点核对选中态和返回、确认流、失效分类与草稿、实际鼠标及窄屏。只在 DG-02a 验证后发布入口。

2026-12-31 DG-02a 完成。修改 `workbench/{concept_maps,mind_maps,repository,http_api,map_ownership}.py`、数据格式和两组领域及 HTTP 测试。服务版本 2026.12.31.1。可选布尔条件不落盘，原键重试仍优先识别原件。概念图新归属不再截短，未改归属的失联旧图和历史恢复保留原值。分类检查证明提交时名称存在，无法识别同名重建或阻止服务锁外写入。

`python -m unittest -v test_mind_map_gallery test_mind_maps test_concept_maps test_agent_concept_maps test_concept_map_ids test_category_changes` 86 项通过。补充坏目录及导图长 ID 用例后，`python -m unittest -v test_mind_map_gallery test_concept_maps` 22 项通过。后续接入网页创建及移动。

2026-12-31 DG-02b 完成。接入 `drawing-gallery.js`、`drawing-gallery-dialogs.js`，同步两类图的 JS、应用入口、HTML、样式与资源版本，更新 README、架构和仓库指引。原 API 上增加网页调用条件，导图草稿可保留失效目标的重选状态。G01—G09 的 7 张混合样本、同名目标、取消、重选、分类批准、返回和保存回归通过。浏览器使用临时数据，概念图存量项目不开放改绑。窄屏摘要页面实看 390 和 320 像素，预览集成后继续复查。

逐项运行 `node` 加以下脚本通过。`test_drawing_gallery_workflows.js`、`test_mind_map_create_target.js`、`test_mind_map_library_workflows.js`、`test_agent_category_workflows.js`、`test_mind_map_workflows.js`、`test_mind_map_presentation.js`、`test_mind_map_save_workflows.js`、`test_concept_map_frontend.js`、`test_concept_map_workflows.js`、`test_styles.js`。导图库脚本一次并行启动未就绪，独立复跑与六脚本顺序复跑通过。

2026-12-31 DG-03 完成。D4 在 `drawing-gallery-preview.js` 复用概念图连线、导图布局、分组和关系线绘制，在独立 Canvas 上展示保存版本。未增加文件、API 或运行时依赖。修改图库模型、控制器、入口、两类图样式、布局、响应式与资源版本。网格只排队可见图，切到列表、打开画布或离开会取消任务，换库清空缓存。版本变化只触发有限刷新，中文输入和新建面板保留上下文。修正概念图菜单键盘焦点、过长项目名与分类名裁切、连续空格导致移动分类值失真。异常摘要单独提示。

- G10、G12 使用 `node test_drawing_gallery_preview.js`。1440 × 900 下两类各 100 张，各含 1 张 500 节点图。四轮首次可操作分别为 1296、1298、1159、1373 ms。均仅请求首屏可见的 12 张详情，峰值 3，独立 65 卡测试中缓存保持 64 张并淘汰旧项。列表没有详情请求。验证滚动、主题、尺寸、版本变化、迟到响应、单卡失败、列表失败重试、慢请求中直接开图和模拟切库。计时为本机隔离库样本，不能推算其他机器的耗时。
- G11 使用 `node test_drawing_gallery_layout.js`。空库和 34 张图，1440 × 900、390 × 844 浅深两种主题，覆盖同名项目、长中文、键盘、触控、悬停、禁用、菜单逐级 Esc、切视图与开图返回。滚动锚点误差小于 2 像素。另实看 320 像素布局与新建、分类管理对话框。
- 复跑 `node test_mind_map_library_workflows.js`，仅相差一个空格的分类在移动、回填、移入回收站及恢复后保持原值和历史。复跑 `node test_drawing_gallery_workflows.js`，坏文件和非法项目字段单列提示，其余图仍可用，无预览误读。模型、样式和概念图前端契约通过。

2026-12-31 启动 DG-04。按维护文档完成 Python、Node、全文件语法和差异检查。补查权限、历史、备份与原有画布回归，对照最终入口更新 README、架构、实施方案状态和本记录。Windows 浏览器进程回收与页面就绪时间可能影响回归，失败逐项核实。

2026-12-31 DG-04 返回流程复验。D5 前景刷新期间保留上次卡片，标题显示「正在更新…」，旧卡片暂时不可操作。仅预览版本变化触发的后台刷新不阻止输入。修改 `drawing-gallery.js`、`index.html`、图库预览与浏览脚本，以及画布对象、指针、展示三个导图工作流。原测试在画布隐藏后立即点击尚未刷新的卡片，复现点击命中图库容器。现等待真实入口恢复可用，再核验鼠标命中和磁盘重读。链接直达导图再回到概念图筛选时，核验相邻项焦点、提示和结果数。

复跑 `test_mind_map_canvas_objects.js`、`test_mind_map_pointer.js`、`test_mind_map_presentation.js`、`test_mind_map_library_workflows.js`、`test_drawing_gallery_layout.js`、`test_drawing_gallery_workflows.js`、`test_drawing_gallery_preview.js`、`test_concept_map_frontend.js` 和 `test_styles.js` 均通过。新增提示后，直达返回脚本第一次读到了更新中的标题，改为等待返回焦点后再次通过。最后一次 G12 首次可操作 987 ms，首屏 12、峰值 3、缓存 64。
