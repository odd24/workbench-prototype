# 绘图图库实施与验收记录

[实施方案与 G01—G13](DRAWING_GALLERY_PLAN.md) · 起点 `76ab1e3` · 2026-12-31

## 工作项

| 编号 | 状态 | 范围与验证 |
| --- | --- | --- |
| DG-01 | 已完成 | 独立查询和计数模型、固定样本。Node 验证 G01—G04 及旧页面回归。 |
| DG-02a | 已完成 | 仓储、HTTP、数据格式及 Python 测试，核对 G06—G09。 |
| DG-02b | 已完成 | 两类图库、应用装配、样式和页面资源，迁移浏览器工作流并验证 G01—G09。 |
| DG-03 | 已完成 | 网格与列表、只读缩略图、按需加载、资源释放、窄屏布局及 G10—G12。 |
| DG-04 | 已完成 | 综合浏览器验收、全量门禁、文档和发布核对。 |
| DG-05 | 已完成 | 单张存量概念图修改项目或解除绑定，核对旧图、版本、授权、历史与筛选。 |
| DG-06 | 已完成 | 两种图共用「更多」浮层，复查网格、列表、键盘、触控和归属操作。 |

## 实施日志

2026-12-31 在 `8c83c52` 上追加 DG-06。D7 将导图的行内展开和概念图的分级菜单合并为图库内的一个浮层。预计更新图库控制器、概念图入口、样式、资源版本、使用说明及浏览器测试。核验菜单互斥、卡片位置、项目与分类移动、回收确认、焦点和边界定位。保持两类图的写入路径和不可用项目的原始 ID。

DG-06 复核中发现已有概念图单独移动分类也会重建节点和边，旧图可能升级版本并丢失扩展字段。D8 先在概念图仓储修复带目录条件的单字段写入，沿用原接口和版本检查。用临时目录验证无版本、v1、v2 原图、历史、冲突和非法目标，再交付操作浮层。

2026-12-31 D8 已完成。修改 `workbench/concept_maps.py`、`workbench/http_api.py`、`test_concept_maps.py` 与数据格式说明。服务版本 `2026.12.31.3`。带目标目录条件的单图分类 PATCH 校验后只改分类和更新时间，保留原格式、扩展字段和原始字节历史。没有迁移数据、改变 API 或授权。无版本、v1、v2 三个子用例均先复现差异，修复后 HTTP 类 6 项通过。`python -m unittest -v test_concept_maps test_startup test_mind_map_gallery test_mind_maps test_agent_concept_maps` 共 79 项通过。Python 编译与差异检查通过。

2026-12-31 在 `16366ce` 上追加 DG-05。用户要求两类图都能从「更多」变更项目，取代初版对存量概念图的限制。D6 复用现有 PATCH 和版本前置条件，仅变更归属时保留旧图的版本与结构。预计修改图库控制器、概念图菜单与仓储、页面资源、使用说明及验收。用隔离 HTTP 和浏览器测试核对绑定、解除、失联、超长 ID、版本冲突、分类、历史和授权。不迁移存量数据。

2026-12-31 启动 DG-01。D1 采用按接口来源标记的只读摘要，项目、分类、类型和搜索相交，管理时保留类型边界。预计修改 `js/features/drawing-gallery-model.js` 和独立测试，暂不加载到页面。风险包括同名跨域、空目录、失联项目、异常占位和排序不稳。并行核对后续写入、浏览器选择器与缩略图依赖，按表中顺序集成。所有验收使用一次性目录及浏览器配置。

2026-12-31 并行准备 DG-03 的 `drawing-gallery-preview.js` 和 `test_drawing_gallery_preview.js`，只共享几何和只读 API，独立验证迟到响应与缓存上限。同步设计 DG-02b 的独立浏览器样本 `test_drawing_gallery_workflows.js`。新入口、旧测试迁移和预览接线按前置条件实施。

2026-12-31 DG-01 完成。新增查询模型及 `test_drawing_gallery_model.js`。`node test_drawing_gallery_model.js` 验证固定样本 7→3→1→2、跨类型、空项、同名、时区和失联归属，`node test_mind_map_library_workflows.js` 旧版真实浏览器通过。未改变运行页面、文件与 API。

2026-12-31 启动 DG-02a。D2 在 `workbench/` 两类图仓储和 HTTP 层对网页显式传入的 `require_existing_category` 执行目标存在检查，并在概念图普通创建前检查原项目 ID。风险是旧图、重试和历史恢复受影响，需以 Python 领域及 HTTP 用例核对，更新数据格式和服务版本。并行准备 DG-02b 前端，后端通过后集成。

2026-12-31 启动 DG-02b 的页面准备。D3 图库控制器和对话框在 `js/features/`，保留概念图工厂、导图库写入适配和页面路由。预计修改 index、app、两类图 JS/CSS、响应式及受入口影响的 Node 用例。重点核对选中态和返回、确认流、失效分类与草稿、实际鼠标及窄屏。只在 DG-02a 验证后发布入口。

2026-12-31 DG-02a 完成。修改 `workbench/{concept_maps,mind_maps,repository,http_api,map_ownership}.py`、数据格式和两组领域及 HTTP 测试。服务版本 2026.12.31.1。可选布尔条件不落盘，原键重试仍优先识别原件。概念图新归属不再截短，未改归属的失联旧图和历史恢复保留原值。分类检查证明提交时名称存在，无法识别同名重建或阻止服务锁外写入。

`python -m unittest -v test_mind_map_gallery test_mind_maps test_concept_maps test_agent_concept_maps test_concept_map_ids test_category_changes` 86 项通过。补充坏目录及导图长 ID 用例后，`python -m unittest -v test_mind_map_gallery test_concept_maps` 22 项通过。后续接入网页创建及移动。

2026-12-31 DG-02b 完成。接入 `drawing-gallery.js`、`drawing-gallery-dialogs.js`，同步两类图的 JS、应用入口、HTML、样式与资源版本，更新 README、架构和仓库指引。原 API 上增加网页调用条件，导图草稿可保留失效目标的重选状态。G01—G09 的 7 张混合样本、同名目标、取消、重选、分类批准、返回和保存回归通过。浏览器使用临时数据，当时未开放存量概念图改绑，后由 DG-05 补齐。窄屏摘要页面实看 390 和 320 像素，预览集成后继续复查。

逐项运行 `node` 加以下脚本通过。`test_drawing_gallery_workflows.js`、`test_mind_map_create_target.js`、`test_mind_map_library_workflows.js`、`test_agent_category_workflows.js`、`test_mind_map_workflows.js`、`test_mind_map_presentation.js`、`test_mind_map_save_workflows.js`、`test_concept_map_frontend.js`、`test_concept_map_workflows.js`、`test_styles.js`。导图库脚本一次并行启动未就绪，独立复跑与六脚本顺序复跑通过。

2026-12-31 DG-03 完成。D4 在 `drawing-gallery-preview.js` 复用概念图连线、导图布局、分组和关系线绘制，在独立 Canvas 上展示保存版本。未增加持久化文件、API 或运行时依赖。修改图库模型、控制器、入口、两类图样式、布局、响应式与资源版本。网格只排队可见图，切到列表、打开画布或离开会取消任务，换库清空缓存。版本变化只触发有限刷新，中文输入和新建面板保留上下文。修正概念图菜单键盘焦点、过长项目名与分类名裁切、连续空格导致移动分类值失真。异常摘要单独提示。

- G10、G12 使用 `node test_drawing_gallery_preview.js`。1440 × 900 下两类各 100 张，各含 1 张 500 节点图。四轮首次可操作分别为 1296、1298、1159、1373 ms。均仅请求首屏可见的 12 张详情，峰值 3，独立 65 卡测试中缓存保持 64 张并淘汰旧项。列表没有详情请求。验证滚动、主题、尺寸、版本变化、迟到响应、单卡失败、列表失败重试、慢请求中直接开图和模拟切库。计时为本机隔离库样本，不能推算其他机器的耗时。
- G11 使用 `node test_drawing_gallery_layout.js`。空库和 34 张图，1440 × 900、390 × 844 浅深两种主题，覆盖同名项目、长中文、键盘、触控、悬停、禁用、菜单逐级 Esc、切视图与开图返回。滚动锚点误差小于 2 像素。另实看 320 像素布局与新建、分类管理对话框。
- 复跑 `node test_mind_map_library_workflows.js`，仅相差一个空格的分类在移动、回填、移入回收站及恢复后保持原值和历史。复跑 `node test_drawing_gallery_workflows.js`，坏文件和非法项目字段单列提示，其余图仍可用，无预览误读。模型、样式和概念图前端契约通过。

2026-12-31 启动 DG-04。按维护文档完成 Python、Node、全文件语法和差异检查。补查权限、历史、备份与原有画布回归，对照最终入口更新 README、架构、实施方案状态和本记录。Windows 浏览器进程回收与页面就绪时间可能影响回归，失败逐项核实。

2026-12-31 DG-04 返回流程复验。D5 前景刷新期间保留上次卡片，标题显示「正在更新…」，旧卡片暂时不可操作。仅预览版本变化触发的后台刷新不阻止输入。修改 `drawing-gallery.js`、`index.html`、图库预览与浏览脚本，以及画布对象、指针、展示三个导图工作流。原测试在画布隐藏后立即点击尚未刷新的卡片，复现点击命中图库容器。现等待真实入口恢复可用，再核验鼠标命中和磁盘重读。链接直达导图再回到概念图筛选时，核验相邻项焦点、提示和结果数。

复跑 `test_mind_map_canvas_objects.js`、`test_mind_map_pointer.js`、`test_mind_map_presentation.js`、`test_mind_map_library_workflows.js`、`test_drawing_gallery_layout.js`、`test_drawing_gallery_workflows.js`、`test_drawing_gallery_preview.js`、`test_concept_map_frontend.js` 和 `test_styles.js` 均通过。新增提示后，直达返回脚本第一次读到了更新中的标题，改为等待返回焦点后再次通过。最后一次 G12 首次可操作 987 ms，首屏 12、峰值 3、缓存 64。

## 综合验收

2026-12-31 DG-04 完成。Windows 本地临时工作库、独立浏览器配置、无头 Edge。起点 `76ab1e3`。按下列顺序交付，实施与验收文档和 ZIP 断言在本次收尾提交。

| 步骤与提交 | 验收结果 |
| --- | --- |
| DG-01 · `3d24aaa` | G01—G04。混合 7 张，点 G520 得 3 张，选显示调试得 1 张，切换维度仍为 1 张，解除项目后为 2 张。同名图打开到各自的 ID。未绑定、未分类、焦点问题、空分类、组合排序与计数通过。 |
| DG-02a · `9a3b42f` | G06—G09。对 80 字符原 ID 和追加后缀的超长 ID 做写入及重读验证。超长 ID 拒绝，项目缺失和分类变更分别返回 404、409。正常图、旧格式、失联项目与原历史保持可读。 |
| DG-02b · `fd75e42` | G01—G09。两类图统一入口、项目和分类继承、取消、重复提交、失效重选、响应丢失、分类型管理、目录排序、审批取消、分类移动冲突、回收恢复和草稿重开通过。验证精确图、项目范围、独立图分类的原授权边界。 |
| DG-03 · `b825fbd` | G10—G12。网格与列表、慢请求、失效和缓存、窗口宽度、主题与 200 张图的实测见上文。 |
| DG-04 · `d2a08e1` 及本次记录 | G05、G09、G10 及综合回归。返回可操作状态复验通过。`test_concept_maps.py` 补强完整 ZIP 检查，回收恢复后正式图与盘上原件一致，3 份历史与移入回收站前的字节一致。导图完整 ZIP 与历史重读见 `test_mind_map_gallery.py`。同步 README、架构、方案、测试和验收记录。 |

### 门禁与复跑

- `python -m unittest -v` 运行当时发现的 600 项，599 通过，1 项因 Windows 缺少创建符号链接权限跳过。新增目录异常用例后发现 601 项，未重复整套长测。按 DG-02a 同一六模块命令在更新后运行 87 项全过，补强 ZIP 断言后两模块再跑 22 项全过。测试子进程中设置 `GIT_CONFIG_COUNT=0`，避免 Windows 环境恢复时丢失临时 Git 选项，未修改机器配置。
- 按[维护门禁](MAINTENANCE.md)逐项执行全部 42 个 `test*.js`。首次 38 项通过。附件和分类工作流在业务断言通过后清理临时目录遇到 EPERM，设置页重载等待超时，三项顺序复跑通过。画布对象首次启动未就绪，复跑定位到前述返回时机问题。修正及补强后，42 个脚本均有成功结果。
- `python -m py_compile server.py test_server.py`、`node --check app.js`、`node --check concept-map.js` 及仓库全部 161 个 Python、78 个 JavaScript 文件语法检查通过。最终变动的浏览器脚本另行检查并运行。`git diff --check` 通过。

### 交付范围和限制

- 旧工作库无须迁移。网页和后端需配套更新，先重启服务再刷新原页面。旧请求不带新增分类条件时继续兼容。筛选、视图、位置和缩略图仅在当前页面会话中有效。验收中模拟切换工作空间及迟到响应，未操作真实数据目录、凭据或用户运行中的服务。
- 分类按名称核验，无法辨别删除后同名重建。已有导图空目录管理仍使用目录读取与整表写回，概念图移入回收站沿用原删除接口。创建和移动的条件检查不覆盖这些操作的并发竞态。
- DG-05 起允许逐张修改或解除两类图的项目绑定。预览读取已保存版本，部分损坏或不支持的图显示提示，不能替代实际画布或 Agent 完整审批预览。摘要接口未列出的文件不会由页面另行发现。

## DG-05 存量概念图的项目归属

2026-12-31 已完成。服务版本 `2026.12.31.2`。网格和列表均可在概念图「⋯ → 所属项目」中选择项目或「未绑定项目」。项目和分类相互独立。变更后保留原筛选与视图，图留在结果中时定位到该卡片，移出时提示新归属。失联项目显示原 ID 并允许换绑。同名项目显示 ID，概念图不能保存的超长编号不可选。

- 修改 `concept-map.js`、`js/features/drawing-gallery.js`、`css/concept-map.css` 和 `index.html`。概念图改绑复用原 PATCH，只传项目和版本。分类移动保留目录存在条件，思维导图保持完整树提交。
- 修改 `workbench/concept_maps.py`、`workbench/http_api.py`。旧图缺更新时间仍可混排。校验后只改项目和更新时间，保留原版结构与扩展字段，拒绝文件编号错配。原始字节历史、原子写、版本冲突和 Agent 授权规则不变。同步 README、数据格式、方案与验收记录。
- `test_concept_maps.py` 实测无版本、v1、v2，改绑归档项目、解绑、原始历史、并发更新及非法 ID。错误请求按 400、404、409 拒绝，无新增历史。隔离库另核对 Agent 列表与详情，A 项目图改绑到 B 再解除后，按 A、B、独立分类授权的可见性依次切换，精确 ID 授权始终可见。
- Python 按 78 个测试类并行运行 `python -m unittest -v`。初次发现 601 项，执行期间 HTTP 类新增 2 项，分组计数校验提示变化，类内实际 6 项通过。注册并发与图授权 HTTP 各出现一次忙或超时。串行复跑 `test_agent_registration.CodexRegistrationTests test_agent_concept_maps.GraphGrantHTTPTests test_concept_maps.ConceptMapHTTPVersionTests` 共 17 项通过。最终发现 603 项，合计 602 项通过，1 项因 Windows 符号链接权限跳过。另跑 `test_concept_maps test_startup test_agent_concept_maps.GraphGrantTests` 28 项通过。
- `node test_drawing_gallery_projects.js` 在隔离浏览器和临时工作库验证绑定、解除、目标消失、同名、失联、编号上限、冲突、筛选与重开。三次脚本清理临时配置目录遇到 Windows EPERM，已在 `test_drawing_gallery_workflows.js` 中先请求测试浏览器正常退出，保留超时回收。受影响的项目、布局和导图库脚本复跑通过。实看 1440 像素浅色网格、390 像素深色列表与解绑结果。
- 另通过 `test_drawing_gallery_{layout,model,preview,workflows}.js`、`test_mind_map_library_workflows.js`、`test_concept_map_{frontend,workflows}.js`、`test_agent_category_workflows.js`、`test_agent_concept_map_workflows.js`、`test_styles.js`。161 个 Python 和 79 个 JavaScript 文件语法检查及 `git diff --check` 通过。没有修改真实工作库。

## DG-06 统一图卡操作

2026-12-31 已完成。D7 两类图在网格和列表里共用「打开」「所属项目」「所属分类」「移入回收站」。D8 的旧图保护见 `3d59e55`。未改动真实工作库。使用旧服务的工作台需重启服务并刷新页面。

- 更新 `js/features/drawing-gallery.js` 和 `concept-map.js`。删除两套卡片菜单和分类子菜单，画布工具保持原有入口。一次只开一个浮层。改归属后保留筛选，仍在结果内时焦点回到原图，移出时显示去向。失联的项目编号保留原值，包括字符串 `None`，可手动改绑或解除。
- 更新 `css/{components,concept-map,mind-map,responsive}.css`、`index.html` 的资源版本、README、架构与实施方案。实看隔离 Edge 的 1440 像素浅色网格与列表、390 像素深色列表，检查首列对齐、底部向上展开和失联项目提示。
- `node test_drawing_gallery_layout.js` 在 1440、390 像素和浅深两种主题下测试两类图、两种视图、长中文、空数据、真实点击、触控、键盘和焦点。打开浮层不改变卡片高度，不超出当前列，不遮住触发按钮。再次点击、点击外部、Esc 和切换目标均通过。
- `node test_drawing_gallery_projects.js` 与 `node test_mind_map_library_workflows.js` 验证改绑、解绑、失联项目、双空格分类、移出筛选、404、409 后重试、取消移入回收站、恢复原 ID 和重新打开。校验实际请求与重读结果。
- `node test_drawing_gallery_preview.js` 验证迟到的摘要不会中断下拉选择，收起后重读并恢复焦点。首次新增用例只等一路摘要返回就操作，改为等待五路数据读完后连续通过两次。200 张图含两张 500 节点样本，复跑首屏可操作时间 1025 毫秒，可见详情 12 个，峰值并发 3。
- 另通过 `test_drawing_gallery_{model,workflows}.js`、`test_concept_map_{frontend,workflows}.js`、`test_mind_map_{workflows,presentation}.js`、`test_agent_category_workflows.js` 和 `test_styles.js`。并行检查中一次图库启动缺少前端模块，分类测试两次在退出后清理浏览器配置目录遇到 Windows EPERM。分开复跑均正常退出。两份测试浏览器配置残留在系统临时目录，未纳入仓库。
- 本轮在 D8 修改前启动全量 Python 门禁，按 78 个测试类运行 `python -m unittest -v`，602 项通过，1 项因 Windows 无符号链接权限跳过。D8 修复后复跑相关 79 项通过。最终 161 个 Python 文件编译、79 个 JavaScript 文件语法检查及 `git diff --check` 通过。
