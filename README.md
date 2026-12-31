# 本地工作台

本地工作台是一个零运行时依赖、单用户、本地优先的项目与知识管理应用。Python 标准库提供 HTTP 服务，浏览器端使用原生 HTML、CSS 和 JavaScript；项目、记录和知识库正文以 Markdown 为事实源。

## 快速开始

需要 Python 3.11 或更高版本，以及现代 Edge、Chrome 或其他兼容浏览器。在仓库目录运行：

```powershell
python server.py --seed-demo --open
```

默认地址为 `http://127.0.0.1:4173`。`--seed-demo` 只在没有项目时创建演示数据，后续可直接运行 `python server.py`。Windows 也可以双击 `start-workbench.cmd`。

```text
--host <地址>       默认 127.0.0.1
--port <端口>       默认 4173
--data-dir <目录>   本次使用指定数据目录
--seed-demo         空目录时创建演示数据
--open              启动后打开浏览器
--replace           安全替换使用相同数据目录的旧服务
--enable-agent      本次启动开启 Agent 接口
--disable-agent     本次启动关闭 Agent，覆盖已保存的启动偏好
```

## 数据与备份

默认数据位于仓库下的 `workbench-data/`，可在设置中迁移，也可临时指定：

```powershell
$env:WORKBENCH_DATA_DIR = 'D:\MyWorkbenchData'
python server.py
```

主要数据包括项目 README、问题、待办、结构化信息、知识库文档、概念图、附件、历史和回收站。删除默认移入 `.trash`；永久删除不可恢复。完整目录和兼容契约见 [数据格式](docs/DATA_FORMAT.md)。

工作台支持项目或完整 ZIP 备份。完整备份不会携带本机绝对路径设置；恢复时应解压到新目录，再通过 `--data-dir` 或设置页打开。当前应用不提供 ZIP 一键导入。

## 主要能力

- 项目、条目及知识库文档只显示创建时间：项目概览与详情精确到秒，列表精确到分钟，卡片不显示时间。条目详情时间位于底部左侧，知识库详情位于底部右侧，按浏览器本地时区显示。旧数据缺失时间显示“未记录”，未保存文档显示“保存后生成”。Markdown 中的 `updated` 字段继续保留，供保存和最近更新排序使用。

- 项目记录支持状态、标签和优先级组合筛选及一键清除；切换项目或记录页签时自动清空筛选。
- 项目、问题、待办及无状态结构化信息；旧 `idea` 文件兼容读取，但不再从 UI 新建。
- 自定义工作流、状态、标签、排序、归档、回收站、历史版本和全局搜索。
- 记录与知识库共享的可视化/Markdown 编辑器，支持草稿恢复、内容版本检查、外部修改检测、三种冲突处理和历史查看/恢复。
- 记录和知识库可显示外部编辑器保存的相对路径图片，保存重开后保留原始图片路径。
- 稳定 `[[ID]]` 引用、反向链接、附件拖放/粘贴、流式大附件上传与孤儿清理；项目附件总览汇总项目及条目附件，图片、音视频和 PDF 可在浏览器预览，其余附件交给 Markdown 编辑器或系统默认应用打开。
- 独立知识库分类、分类内排序、批量 Markdown 导入和选择性 ZIP 导出。
- JSON 概念图，支持 500 个节点、撤销重做、自动保存、视口和导出。选中连接词可点「固定位置」，拖动概念框或自动布局时会保留该连接词的位置；再次选中可解除固定。「链路上色」支持按任意顺序点选增减节点、Shift 拖框追加和空白拖动平移。两端都选中的线段会预览上色；两个概念间唯一的无分叉连接词可自动选入，共用连接词须手动选中。选色应用后，共用线段和 PNG 导出显示并行色线；选中路线后可移除指定颜色。Windows 暂时拒绝替换概念图文件时，画布保留草稿并自动重试三次；持续失败时可点「立即重试」或「导出当前画布」。
- 浅色/深色主题与桌面/窄屏响应式布局。

## 绘图图库

打开「绘图图库」会看到两类图。点项目名，再选分类，就能查看交集。切换「项目 / 分类」只交换快捷栏和下拉框的位置。选「全部项目」能横向查看同一分类下各项目的图。「未绑定项目」和「未分类」可分别筛选。还可以搜索图名、分类或概念图焦点问题，按类型缩小范围。

默认网格按需显示已保存的图形缩略图。点搜索栏旁的列表图标可以紧凑浏览。两种视图共用排序和筛选条件，关闭画布后会定位到原图。若新图不符合当前条件，可点「在图库中查看」。切换数据目录或整页刷新后从全部图开始。

点「＋ 新建图」选择图类型，核对沿用的项目和分类。在「分类」快捷栏打开「管理分类」可分别整理两类图的目录。同名分类可一起查看，改名和删除只影响所选图类型。卡片「更多」可移动分类、移入回收站，思维导图还可修改或解除项目绑定。详见[图库方案](docs/DRAWING_GALLERY_PLAN.md)和[验收记录](docs/DRAWING_GALLERY_ACCEPTANCE.md)。

## 网页内思维导图

在导图画布点击「快捷键」，可以查到选中主题、编辑文字、概要和多选等操作。按 Esc 关闭提示后可继续编辑。双击主题改字，按 Tab 加子主题。新主题会先排好位置并显示与父主题的连线，按 Esc 可取消。选中状态下，Enter 添加同级，Shift+Enter 在前面插入同级，Ctrl+Enter 插入上级。编辑文字时 Shift+Enter 换行，Ctrl+Enter 完成编辑。选中分支后可用 Ctrl+C、Ctrl+X、Ctrl+V 复制或移动整枝。用「大纲」或 Ctrl+F 输入关键词，可以直接定位到深层主题。选中主题时还可以粘贴多行文本，每行生成一个主题，Tab 缩进表示父子层级。

豆包输入法空格选词后，第一次 Enter 留在原主题，第二次 Enter 新增。完整流程见[思维导图方案](docs/MIND_MAP_PLAN.md)和[验收记录](docs/MIND_MAP_ACCEPTANCE.md)。

双击主题可在原节点内改字。将指针移到有子主题的节点上，点击分支出口的小圆标即可折叠；折叠后点击隐藏主题数量可展开。

单击画布空白处会收起节点工具栏和展开的菜单。按住空白处拖动鼠标左键可以平移整张图。双击空白处可创建自由主题。拖动自由主题可以调整位置。将普通分支拖到另一主题或其边缘附近时，预览线和提示会显示松手后的父主题或同级插入位置。按住 Alt 将普通分支拖到空白处可以转为自由主题。「联系」连接两个已有主题；点击线可以写说明，右键可以删除。有子主题的分支可在「节点操作」中把整枝加上外框；独立的叶节点可以和相邻主题一起加入外框。按住 Ctrl（macOS 用 ⌘）点击主题可逐个加入或移出选区，按住 Shift 从画布空白处拖动可框选。在同一父主题下选择同侧连续的两个或更多主题，可用画布工具栏的外框按钮把它们和各自的子主题圈在一起。切换布局后，若成员分到两侧或中间出现其他分支，外框会分段显示；切回原布局会重新合并。再次选中该组全部成员即可移除外框。多选后打开「格式 → 选中主题」可统一调整样式。从任意已选主题按住拖动，拖到目标主题中间可整组移入，拖到边缘可按原顺序插入同级。子主题会随分支一起移动；一次撤销可恢复整组。按住 Alt 拖到空白处可将选中的分支转为自由主题，已是自由主题的选区可直接拖动。单击概要文字或括线可选中概要，双击文字或选中后按空格可原位编辑；Enter 确认，Esc 取消。

右上角「格式 → 全图」可选择内置主题、自定义六种分支颜色和背景、设置字体及展开方向。「选中主题」可调整字号、粗体、斜体、形状、填充和文字颜色，并将样式复制给其他主题。颜色、字体和布局随图保存，导出的 PNG 使用当前画布样式。

## 开发与维护

在“设置 → AI Agent 接入”可开启/关闭接入、保存启动偏好、管理客户端授权，并通过“接入向导 → 检查并接入本机 Codex”预览、确认登记和自动检查连接，无需打开终端。同名冲突可改名或明确选择替换；写入前保留原配置备份。首次默认关闭；检查通过不代表当前聊天已加载工具。设计与阶段状态见 [实施与维护方案](docs/AGENT_SETTINGS_PLAN.md) 和 [台账](docs/AI_AGENT_PROGRESS.md)。

高级手工接入仍可选择 CMD 或 PowerShell；检测到 Codex 后使用绝对路径生成命令，避免终端 PATH 差异。Windows 默认 CMD；通用 MCP 可复制程序与参数。

长期整理可在客户端授权中选择“整个工作台”和“日常整理”，覆盖现有及未来新增项目和知识库分类中的问题、待办、结构化信息和知识文档。已获授权的新建、追加和修改默认直接入库，并保留完整提案和回执。只读客户端和指定范围可单独设置。启用与登记见 [接入说明](docs/AGENT_INTEGRATION.md)，操作规则见 [使用指引](docs/AGENT_USAGE.md)，验证记录见 [管理 UI 验收](docs/AGENT_SETTINGS_ACCEPTANCE.md)。

前期 AI 接入扩展见 [详细执行方案](docs/AI_AGENT_EXTENSION_PLAN.md)：AG-116～121、AG-126 已完成，覆盖待办/结构化信息、提案管理、网页独立批准和本机客户端兼容；远程 AG-122～125 已取消且未实现。当前状态以 [实施台账](docs/AI_AGENT_PROGRESS.md) 和 [扩展验收](docs/AI_AGENT_EXTENSION_ACCEPTANCE.md) 为准。

附件上传、本机文件读取、概念图、删除、项目创建及分类/工作流变更见 [本机能力扩展执行方案](docs/AI_AGENT_LOCAL_CAPABILITIES_PLAN.md)。AG-127 仅为文档规划，用户已于 2026-11-09 授权执行。各能力的验收状态以 [实施台账](docs/AI_AGENT_PROGRESS.md) 为准。

项目没有包管理器或构建步骤。架构和模块职责见 [架构说明](docs/ARCHITECTURE.md)，日常修改、测试和发布步骤见 [维护说明](docs/MAINTENANCE.md)。重构执行事实记录在 [进度台账](docs/REFACTORING_PROGRESS.md)。

```powershell
python -m unittest -v
node test_editor_workflows.js
node test_timestamp_workflows.js
node test_agent_workflows.js
node test_agent_settings.js
node test_agent_attachment_workflows.js
python codex_agent_acceptance.py
python performance_acceptance.py
```

性能脚本只使用系统临时目录。默认规模与机器基线见 [大数据性能验收](docs/PERFORMANCE_ACCEPTANCE.md)。任何手工验收也应使用一次性目录，不要在真实 `workbench-data/` 上执行迁移、清理或压力测试。

AG-144：已有问题/待办/信息/文档的新建、追加与更新，概念图新建/更新，附件创建和项目创建，默认一次prepare直接写入并保留完整提案、执行依据和原回执；无需业务预览或额外确认，也不要求为免确认重新授权。显式`execution_mode=review`保留原流程；删除、分类和工作流始终完整预览及批准。现有范围/操作许可和管理授权继续校验，未知结果先查原提案。提案管理可查看完整“执行记录”。[使用规则](docs/AGENT_USAGE.md#ag-144-直接执行记录)

以下AG-116～143段落保留各阶段历史范围；涉及逐业务预览/确认的表述在AG-144后仅适用于旧提案和显式review，授权管理批准不变。

AG-116 类型授权：管理页可显式选择 issue/document/todo/info，CLI 创建支持重复 `--agent-kind`。旧客户端及省略该字段仍仅 issue/document；AG-116 阶段仅开放 issue/document；AG-117 已开放 todo，info 已于 AG-118 开放，先查 capabilities。实施状态见 docs/AI_AGENT_PROGRESS.md。

AG-117 已开放受 kinds 授权的待办查询、新建、正文追加与更新，支持工作流、截止日期和 todo 深链接；info 已于 AG-118 开放。未授权 todo 的旧客户端权限不变。

AG-118 已开放 info 查询、新建、仅正文追加和字段更新。四类型均先生成完整提案预览并确认；info 字段保持顺序、换行、引号和首尾空格，只存储/复制命令文本。

AG-119：设置 → AI Agent 接入 → 提案管理，可按客户端/类型/状态/操作筛选当前空间提案，查看完整内容/差异、取消未提交版本并打开入库结果。网页批准已于AG-120开放，需local_web提案和当前完整预览。

提案管理的“查看恢复报告”可读取待核查与已放弃的事务状态。批准响应丢失时用“查询提案操作结果”找原回执。恢复和接受当前盘态仍使用停服维护命令。[维护说明](docs/MAINTENANCE.md)
完整预览在大弹窗内展示，支持本页上一条/下一条；关闭后保留筛选、页码与列表位置。窄屏使用全屏预览。

AG-120：客户端可设置最低确认方式为“本机网页独立批准”（CLI --agent-confirmation-mode local_web）。Agent 可请求同等或更严格策略，网页完整预览后点击批准入库；Agent自报确认不能绕过。批准响应丢失先查询原操作，不重复创建。

WorkBuddy桌面5.9.3(d4692421)已在临时库实测四类型新建/追加/更新、两确认路径、权限拒绝、分页/分段、幂等取消、丢响应查询、服务重启及轮换/撤销等故障。原装CLI2.165.0可运行python workbuddy_agent_acceptance.py核对连接与当前工具目录（旧12工具桌面证据不代表新能力矩阵），追加--protocol-faults显式测试固定服务端ping/未知方法响应（不调用模型、不写业务数据）；lite-only安装由原装入口自动选择固定lite开关。桌面和CLI证据分别记录，旧5.1.5历史不改写；结果和限制见[客户端兼容验收](docs/AGENT_CLIENT_COMPATIBILITY.md)。

按单机本地用途，远程接入已移出当前实施范围；不需要准备TLS/IdP/代理。[远程设计](docs/AGENT_REMOTE_DESIGN.md)仅保留历史参考，远程未实现。

AG-142 隔离验收可用 `python codex_pilot_anchor.py --init <新绝对目录>` 初始化专用空项目。图和附件试点的 `--anchor` 选项可复用该目录，各轮数据及凭据仍独立。仅用于合成验收，步骤与真实桌面限制见[客户端兼容验收](docs/AGENT_CLIENT_COMPATIBILITY.md)。

混合备份、停用、旧版围栏及脱敏隔离验收运行 `python extension_lifecycle_acceptance.py`；固定 NTFS 临时库、私人根和真实服务子进程均由脚本管理，不启动模型或修改用户配置。AG-142 当前最低真实客户端矩阵与 AG-143 本机运维验收已于 2026-11-18 完成，此前列出的 10 个历史纯残根和本轮证据目录已由用户手工删除并经监督只读核实不存在，保留项目及未核实旧测试根分类不变；范围与门禁见[本机能力验收](docs/AI_AGENT_LOCAL_CAPABILITIES_ACCEPTANCE.md#ag-143-兼容备份与运维验收)及[维护入口](docs/MAINTENANCE.md)。

单条 issue 和项目级联删除分别使用 `python issue_delete_pilot.py --check` 和 `python project_delete_pilot.py --check`。两者均在新临时空间以零模型验证独立本机批准、原字节回收、回执和收尾。 两者均可加 `--client workbuddy`，按[单条删除交接](docs/AGENT_CLIENT_COMPATIBILITY.md#workbuddy-单条删除用户自操作交接)或[项目级联删除交接](docs/AGENT_CLIENT_COMPATIBILITY.md#workbuddy-项目级联删除用户自操作交接)选择当轮入口。

项目创建使用 `python project_create_pilot.py --check` 或 `python project_create_pilot.py --client workbuddy --check`，在新临时空间验证完整排序预览、创建回执和独立的项目访问批准。WorkBuddy 普通启动和用户操作停点见[兼容验收](docs/AGENT_CLIENT_COMPATIBILITY.md#workbuddy-项目创建与独立访问用户自操作交接)。

分类改名使用 `python category_pilot.py --domain <document|concept-map|project-attachment> --check`，WorkBuddy 加 `--client workbuddy`。每轮验证所选域和另外两个域的磁盘结果。WorkBuddy 普通启动和各域停点见[兼容验收](docs/AGENT_CLIENT_COMPATIBILITY.md#workbuddy-三域分类改名用户自操作交接)。

使用中工作流状态的显式迁移使用 `python workflow_pilot.py --check` 或 `python workflow_pilot.py --client workbuddy --check`，验证映射、项目排序、原历史和回执。WorkBuddy 普通启动、固定提示和批准停点见[兼容验收](docs/AGENT_CLIENT_COMPATIBILITY.md#workbuddy-工作流状态迁移用户自操作交接)。

概念图新建或更新的后续新消息确认使用 `python concept_map_pilot.py --client <codex|workbuddy> --operation <create|update> --confirmation-mode agent_attested --check`。真实桌面普通启动和精确绑定停点见[概念图确认交接](docs/AGENT_CLIENT_COMPATIBILITY.md#两端共用的概念图后续新消息确认)。

图更新丢响应和重启重放使用 `python recovery_pilot.py --check` 做零模型对照。真实桌面普通启动与逐阶段停点见[操作者交接](docs/AGENT_CLIENT_COMPATIBILITY.md#普通启动和操作者交接)。

当前本机扩展已交付：AG-116～121、AG-126已完成；AG-122～125按用户用途取消，远程未实现。最终235项Python、19项Node、全文件语法、真实客户端及备份恢复验收通过，临时接入已清理。详见[扩展验收与本地提交](docs/AI_AGENT_EXTENSION_ACCEPTANCE.md)。

AG-128已支持后续能力的休眠授权管理和能力协商；休眠配置尚不可使用，未来启用必须重新授权。实际测试和兼容边界见[本机能力验收](docs/AI_AGENT_LOCAL_CAPABILITIES_ACCEPTANCE.md)。

AG-129已增加新提案保存计划与逐步持久恢复，旧提案摘要兼容保留；该阶段未开放新增业务能力。执行依据、故障复验和边界见[本机能力验收](docs/AI_AGENT_LOCAL_CAPABILITIES_ACCEPTANCE.md)。

AG-130增加具体本机文件授权：设置→AI Agent接入→具体文件授权，先完整预览属性、再明确批准。可创建无旧业务范围的文件专用客户端。仅Windows固定NTFS普通文件，默认10MiB/1小时；Agent凭file_id分段只读，父路径不外传，文件不会自动入库。客户端可能把内容发往外部模型服务；附件来源本身只是意向。用法和限制见[接入使用](docs/AGENT_USAGE.md)。AG-130阶段固定工具15项；历史客户端12工具验收记录不代表新文件能力已由该客户端验收。

AG-131增加独立“上传暂存授权”：按客户端、具体目标、来源文件或原始流完整预览批准，旧意向不自动生效。普通MCP可用批准file_id让服务流式暂存，具备HTTP认证能力的客户端可用专用原始字节通道；不传整文件base64。单文件100MiB/client500MiB/空间1GiB，24h保留与安全恢复/清理。AG-131阶段固定19工具且不正式写入；正式附件于AG-132按独立共同许可开放。见[接入使用](docs/AGENT_USAGE.md)及[本机验收](docs/AI_AGENT_LOCAL_CAPABILITIES_ACCEPTANCE.md)。


AG-132支持既有问题/待办/信息及项目独立附件创建：在暂存面板明确共同批准具体目标的暂存+附件创建及最低确认方式，再新建ready暂存、生成正式附件提案并完整预览确认；旧授权不自动扩权。该阶段20工具，get_attachment_target仅元数据，不下载字节；知识库附件由AG-133补齐，替换/删除仍未开放。支持有界复制、逐阶段恢复、正式回执后安全退休源暂存及原回执幂等查询。详见[使用步骤](docs/AGENT_USAGE.md)、[本机能力验收](docs/AI_AGENT_LOCAL_CAPABILITIES_ACCEPTANCE.md)。

AG-133新增知识库附件：文档内“上传附件”先保存当前内容，再流式上传并插入受控相对链接；上传期间可继续输入，当前输入保留草稿，结果待定时先“查询附件结果”，不要重复上传。设置页“查看文档上传操作 / 恢复文档上传 / 回收终结上传暂存”可发现其他浏览器或重启留下的操作。Agent需为具体document重新共同批准，category使用文档原分类；该阶段仍为20工具，无任意二进制下载。文档导出单个.md不带附件；选择文档ZIP包含受控资源且只改副本路径，完整数据ZIP包含正式全局assets，操作证据不进入可移植ZIP。详见[数据格式](docs/DATA_FORMAT.md)与[维护](docs/MAINTENANCE.md)。

概念图版本与历史（AG-134已完成）：新页面按磁盘版本条件自动保存，旧缓存页面收到409时先刷新重读；冲突处理保留当前画布和撤销，可先导出JSON，再明确选择磁盘版或确认覆盖。更多操作可查看并恢复历史，恢复仍检查并发修改。关闭/切页前等待保存成功，刷新草稿为尽力恢复；草稿保存失败请先导出。概念图JSON历史全部保留，长期使用需留意磁盘增长；AG-135图接点见下文，已完成独立验收。详见[格式](docs/DATA_FORMAT.md)及[维护](docs/MAINTENANCE.md)。

概念图 Agent 接点（AG-135已完成）：设置→AI Agent 接入→客户端“概念图授权”，选择具体项目图、独立图分类或已有图，完整预览范围与资源版本后明确批准；旧通配范围和休眠配置不会生效。当前22工具，新增list_concept_maps/get_concept_map；图只接受完整create/update候选，提交前展示完整画布、全部节点/关系字段、原图、差异与警告，并依最严格策略对话确认或本机独立批准。新图预览已固定ID，取消不复用；时间由服务在接受确认时固定。保存失败先查询原提案；入库结果链接使用现有画布的保存/离开与冲突保护。

Agent 删除接点（AG-136已完成）：客户端“删除授权”需独立完整预览并批准具体范围，原读取权限也必须满足。四种Markdown条目和概念图只可生成单条删除提案，完整查看原文、全部潜在活动引用、附件保留及图结构后，在本机提案管理批准移入回收站；对话自报确认不能替代。默认回收站保留30天，本机可提前永久删除，Agent无恢复或永久删除能力。附件、历史和排序原样保留；操作不确定先查询原提案，旧提交不会再次删除已恢复条目。首期仅支持Windows固定NTFS普通文件，大小和扫描限制见[使用说明](docs/AGENT_USAGE.md)。

图编号单调游标config/concept-map-ids.json随完整备份/迁移保留，请勿手工删除或部分恢复。坏格式或未知占用停止分配，不归零；升级前已永久删除无证据ID无法追溯。v2带关系文字的图打开后保留节点/边ID，不再自动拆边；仅旧v1/缺version保留兼容迁移。图恢复遇同一固定ID占用返回409，不自动改文件名。边界见[数据格式](docs/DATA_FORMAT.md)、[使用](docs/AGENT_USAGE.md)、[维护](docs/MAINTENANCE.md)及[本机验收](docs/AI_AGENT_LOCAL_CAPABILITIES_ACCEPTANCE.md)。

项目创建 Agent 接点（AG-137 已完成）：设置→AI Agent 接入→客户端“项目创建授权”，独立批准后才可生成单个新项目提案。完整预览固定编号、说明、模板、目录及排序；正式目录只在本机批准后发布。创建不会新增项目访问范围；已有通配仍按旧规则。可从创建回执另行预览、批准原客户端的精确项目范围，两个结果分别查询。仅支持 Windows 固定 NTFS，详见[使用说明](docs/AGENT_USAGE.md)。

项目级联删除（AG-138）使用客户端的“项目级联删除授权”，选择具体项目并逐个批准独立附件。每条实际子记录都需既有读取和删除权限。每次移入回收站前，本机提案管理页完整展示原项目、全部子记录与目录、外部引用和保留原归属的关联图。项目外存在指向将移动附件的活动引用时拒绝整案。本机可从原回执打开回收站并以原 ID 恢复。详见[使用说明](docs/AGENT_USAGE.md)。

知识库、概念图和项目独立附件支持新建、重命名、删除和重排分类。确认前可查看成员、配置和排序变化。删除分类将成员迁入对应默认分类并保留内容和文件。Agent 需要在设置中取得具体分类、具体操作的授权，每次变更仍须本机独立批准。详见[使用说明](docs/AGENT_USAGE.md)。

工作流模板支持新建、复制、重命名及维护状态。删除使用中的状态或切换项目模板时，网页会列出需要映射的状态，并在批准前显示记录、完成语义和看板排序的变化。待办完成值由目标状态推导。Agent 每次变更需要精确工作流许可和独立本机批准。[使用说明](docs/AGENT_USAGE.md)
