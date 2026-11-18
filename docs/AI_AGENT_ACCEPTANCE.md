# 通用 AI Agent 验收记录

本文保留 AG-101～105 的业务接入验收；AG-107～111 设置 UI、凭据管理、诊断及最终兼容证据见 [接入管理验收](AGENT_SETTINGS_ACCEPTANCE.md)。首次默认关闭，新增本机偏好后普通启动可保持用户选择，不将下面旧阶段的“默认关闭”解释为忽略已保存偏好。

日期：2026-11-04。范围为 AG-101～105；阶段与提交事实见 [实施台账](AI_AGENT_PROGRESS.md)，启用步骤见 [接入说明](AGENT_INTEGRATION.md)。应用运行时仍只依赖 Python 标准库与原生浏览器 API，没有模型调用或新增包管理器。

## 功能与证据

| 范围 | 实现与验证 |
| --- | --- |
| 通用入口 | `agent_bridge.py` / `workbench/mcp_stdio.py` 提供 12 个 MCP tools，只调用本机服务；`test_mcp_stdio.py` 验证协议、Windows 含空格路径、UTF-8、EOF、消息限制、轮换和撤销 |
| 授权与访问边界 | `agent_security.py` / `agent_http.py` 校验凭据、工作空间、read/propose/commit 和项目/分类范围；`test_agent_api.py` 验证越权、限流、跨源、Host、静态文件与 Windows junction 逃逸 |
| 先预览再入库 | `agent_service.py` / `agent_proposals.py` 支持问题和知识文档新建、追加、更新；服务端保存完整候选、差异、版本和摘要。`test_agent_proposals.py` 验证旧确认、取消、过期、未知字段、并发和幂等 |
| 确认边界 | 由 Agent 展示完整预览并等待用户新消息，再提交声明；服务端校验提案版本/摘要，不声称独立验证人类批准。通用约束同时进入工具说明与 [AGENT_USAGE.md](AGENT_USAGE.md) |
| 持久化恢复 | `test_agent_recovery.py` 覆盖快照、manifest、历史、目标、回执和提案状态阶段失败，包括真实子进程在正文写入后退出；重启恢复不会重复入库或覆盖第三方内容，删除后的旧回执不会重建文件 |
| 共享保存链路 | 正式写入复用领域仓储、Markdown 和历史；`test_write_coordinator.py` 验证条件写入、文档 ID 并发、磁盘读一致性及 Windows 真实进程排他锁 |
| 网页工作流 | `test_agent_workflows.js` 用临时服务和真实 Edge 验证两类型入库、深链接/刷新、Markdown 往返、未保存取消、Agent/网页冲突、历史、无效链接和保存期间继续输入的草稿保留 |
| 原有行为 | `test_editor_workflows.js` 等完整 Node 契约验证记录/知识库、概念图、管理、筛选及编辑器生命周期；保留旧 Markdown、旧历史、导航和可选版本 API 的兼容 |
| 可移植性 | HTTP/启动测试覆盖 CLI 授权、目录切换/迁移、ZIP 排除 `.agent` 和机器配置；提案/回执迁移保留相对路径与工作空间身份，业务备份恢复重新授权 |

## 实际执行结果

- Windows 11、Python 3.14.3；`python -m unittest -q`：143 项通过，无跳过。
- 全部 17 个 `test*.js` Node 契约通过，包含真实浏览器流程；保存细节修正后再次运行两编辑器/Agent 浏览器专项。
- 所有 Git 跟踪的 Python/JavaScript 及新增 JavaScript 语法检查、文档本地链接/围栏、`git diff --check` 通过。
- `python codex_agent_acceptance.py`：真实 codex-cli **0.163.0-alpha.10.2**，MCP **2025-11-25**，12 个工具发现与调用通过。问题/文档新建、预览修改与确认、问题追加、文档更新、重复提交、取消、服务重启和撤销通过。
- Codex 验收使用独立 CODEX_HOME、临时项目/数据/凭据，通过 App Server MCP 工具调用接口进行；`model_turns_started=0`、`user_config_changed=false`。确认消息由测试夹具提供，不将自动化断言宣传为人类确认验证。
- 视觉：两主题 × 桌面/390 窄屏的 Agent 两类条目截图；修正窄屏页脚压缩、文档长引用换行及历史阅读显示。固定样本 32 张与空库 4 张视觉矩阵通过布局/数据断言，已目视检查代表页面；截图只保留在临时目录，不提交 Git。

## 大数据样本

`python performance_acceptance.py` 使用临时目录：12 项目、1200 记录、160 文档、120 附件、约 1 MiB Markdown、500 节点/499 边。文件摘要和 ZIP CRC（1620 个成员）通过。

本机本次结果：记录摘要 577.32 ms、签名 133.10 ms、文档 76.84 ms、搜索 154.16 ms、ZIP 2288.36 ms；浏览器首页 65.2 ms、项目 256.8 ms、知识库 352.1 ms、长文档 1250.2 ms、500 节点图 176.6 ms。数值是该机器单次样本，不是通用响应承诺。长 Markdown 最大事件循环延迟 1194.3 ms，仍是已知优化方向，未在本期引入渲染框架或虚拟化。

## 明确边界

- 本期只开放 issue/document，单提案单目标；不提供待办、结构化信息、删除、附件、任意文件路径、shell 或通用 HTTP 代理工具。
- 接入默认关闭，未自动登记真实用户客户端或修改 Codex 配置。正式使用需按指引授权并登记 MCP。
- 同用户恶意本机程序不属于 Agent API 的权限沙箱。旧无版本客户端保留兼容，外部编辑器不服从服务锁，校验与文件替换之间仍存在跨程序竞态。
- 幂等日志和恢复应对已测试的进程中断/写入失败，不能替代磁盘与文件系统保证或日常备份；不确定结果查询/恢复，不能换键重建。
- Windows 进程锁已实测；POSIX flock 分支有契约测试，本机无可用 Linux 内核环境，未宣称 Linux 实机验收。其他 MCP 客户端/协议版本仍需独立验证。
- 一次测试进程退出时的 Windows 管道清理阻塞已修正为原始管道和总超时，后续真实 Codex 复验通过。该次遗留临时目录的删除被自动审批以 `blocked by policy` 拒绝，保留目录；对应服务已停止、客户端已撤销，不含正式业务数据。

## AG-117 增量验收（2026-11-06）

待办三操作、日期与工作流、分段读取、元数据保留、并发幂等、创建八阶段及更新六阶段恢复通过。Agent 相关 Python 49 项通过，增加更新恢复测试后扩展专项 11 项复验通过。真实 Codex 隔离验收扩至三类型，12 工具通过，无模型/真实配置修改；真实 Edge 的三类型深链接、两主题两宽度、保存重开及既有冲突流程通过，管理浏览器亦通过。旧转换 todo 保留 ISSUE 编号且不生成不匹配链接；未声明 info/网页批准/远程完成。

## AG-118 增量验收（2026-11-06）

全量Python207项通过；真实Codex四类型/12工具、info字段原文及旧流程回归通过；真实Edge四类型深链接/刷新、浅深主题×1440/390、保存重开、info字段顺序/空格/草稿刷新恢复通过，代表截图目视检查未入Git。两编辑器完整回归首次清理临时目录EPERM导致退出失败，改善正常关闭后重跑通过；管理浏览器通过。所有数据/凭据/客户端配置均临时。限额200字段/名称200字符/value及note各64KiB/合计256KiB实际边界通过；原格式和旧字典兼容，无批量迁移。

## AG-120 独立批准验收（2026-11-06）

最终python -m unittest -v 226项与19个Node契约、57Python/45JS语法、文档/diff检查通过。真实Codex四类型与local_web拒绝自报→本机批准→同回执查询通过，无模型和用户配置变更。独立批准13项测试覆盖四类型三操作、旧schema1策略升级、票据/授权/目标失效、幂等/并发、各落盘阶段中断、真实进程写后退出和恢复CLI；真实Edge覆盖网页批准/丢响应刷新查询/秘密不存浏览器存储及主题宽度矩阵。早期全量轮次有Windows清理失败，专项及最终全量复验通过。

以上为2026-11-06各阶段验收事实。2026-11-07当前WorkBuddy5.9.3已实际完成四类型三操作、两确认路径、查询/协议/故障及取消撤销；CLI2.165.0原装连接/探针单列，旧版历史保留。第14轮原始段1确认汇总的项目名连字符为转写，原始空格正确，分段核实完成。最终235Python/19Node与真实Codex/生命周期通过，临时接入已清理；AG-121/126已完成。当前证据见[扩展验收](AI_AGENT_EXTENSION_ACCEPTANCE.md)与[客户端矩阵](AGENT_CLIENT_COMPATIBILITY.md)；远程项继续按用户用途取消。

## AG-144 默认直接写入验收

2026-11-18完成。用户范围仅既有16对：issue/todo/info/document的create/append/update、concept_map create/update、attachment/create、project/create。正常prepare/POST默认直接执行，先持久完整proposal4/接受依据/manifest4/execution9，再沿原领域Prepared发布；22工具不增加。显式review与旧提案保持原算法/确认，删除、所有分类/工作流仍默认且仅允许review。管理凭据、逐文件许可、共同附件策略、独立项目访问仍完整本机批准；免业务确认不要求为旧有效许可重新授权。方案与分阶段证据见[独立计划](AI_AGENT_DIRECT_WRITE_PLAN.md)及[实施台账](AI_AGENT_PROGRESS.md)。

| 检查 | 实际结果 |
| --- | --- |
| 终版Python完整发现 | `python -m unittest -v` 580项/1289.382s；579通过、1项Windows符号链接权限跳过。真实100MiB附件、暂存与网页流式路径均通过。 |
| 只读cap字段兼容补测 | 全量进程载入后补回旧project_creation.confirmation_mode，并明示仅review/旧提案；`test_agent_direct_entry test_agent_api test_mcp_stdio` 28项/45.367s通过，无执行或持久化变更。 |
| Node与真实浏览器 | 28文件最终均通过。首轮24通过；project/editor导航10秒超时，direct/settings业务断言完成后EPERM收尾。仅补有界30秒就绪/诊断与测试自有子进程退出，原业务断言保留。project/settings/editor复跑均0；direct最后取消临时客户端表单再退出后复跑0。未以末尾另一脚本成功遮盖前项失败。 |
| direct界面 | light/dark、1440/390、长中文、完整原文/原始JSON、转义、focus、独立项目访问展开、无业务批准控件；旧review继续完整预览/批准。两张终版截图人工检查无横向溢出或操作阻塞；完整视觉/大数据基线未额外运行。 |
| 真实Codex MCP | CLI0.167.0-alpha.3.2，协议2025-11-25，22工具。默认prepare单次入库、原回执重试/查询，默认delete/category/workflow仍local_web review；显式两确认及图/附件/项目独立访问、重启/撤销等旧路径通过。模型turn=0、user_config_changed=false；不将此解释为新的真实桌面/模型遵规实测。 |
| 语法与资源 | 156 Python、54 JavaScript及index加载清单检查通过；server.py/test_server.py编译、app.js/concept-map.js检查及diff通过。APP_VERSION=2026.11.18.3；两个Agent资源缓存20261118.1。 |
| 文档与记录 | 使用/接入分节明确direct与review，不复制旧“只预览”提示触发默认写；各试点固定请求明确review，旧case缺mode被relay拒绝。文档相对链接/锚点、UTF-8及代码围栏检查通过，最终条目数见台账。 |

首轮Python578项（1跳过）已通过，随后为覆盖新增错误归属与最终源码运行上述580项；不把较早结果冒作后补代码实测。真实Codex首轮因新增默认记录使search由4变5而夹具计数失败，修正仅计数后通过；后续把保留review的helper限定白名单，使delete/category/workflow实际省略mode并断言local_web，终版再通过。源码指纹较初次语法检查只变化验收/浏览器收尾文件，以及上述只读cap兼容字段；受影响专项已补测，不重复无关成功门禁。

原记录、无manifest查询不发布、CAS/当前权限、history后撤权、after与必要history证明、未知/第三方盘态保留、各阶段普通异常和os._exit、原回执不降状态/不重建，见B/C专项。默认HTTP接受后失败返回原proposal_id/request_id/state，可只读查询并同request重试；断连没有响应时用同request或列表查询。新图完全无改动且before==after时，仅新prepared走原授权/history步骤；不能凭字节相同跳过历史，也不放宽未知applying。

本轮日志、源码指纹、编译缓存和截图留在新系统临时证据目录，不入Git。关键SHA-256（完整字节）：

- Python完整日志：`ac62c4ac4d8cbfd0406547c9540e39f4cd946a33c0ea6bbb5e44062237df5994`。
- cap兼容专项：`76b96bad3af407b10199790b43c809853a014a1730c46556b6c597331fc34054`。
- 真实Codex终版：`e2e309005f408f4f7f632d03476c77ce34bacae84b2e700becdcd5f8717b8fe5`。
- Node原始/复跑/最终汇总：`0b4f6a829b5f55d76cc6cf7ad591b6c803da17cc5d7da88b36f2cb48887a75ae`。
- 最终语法报告：`d7a24f532aac922d20a35ac313e843025988a29b5e09ea57db3bd48b69159efa`。
- 最终源码指纹清单：`09604f46a7cef3f464a34bc93f97d5de7e9298e5c80432c4ab9f837063aa30ff`。

### 本轮临时目录独立遗留

以下为本轮失败收尾留下的新目录，与AG-143此前由用户删除并核实不存在的11处无关。只读复核真实子项如下，不将“未见命令行匹配”解释为全系统无句柄：

- `%TEMP%/workbench-direct-browser-juAW6k`：仅profile。
- `%TEMP%/workbench-direct-browser-V0wP9P`：仅profile。
- `%TEMP%/workbench-settings-browser-zCBSHg`：profile及本轮合成的“临时文件与长中文名称”重复4次的.txt文件。

对这3处的本机PowerShell清理命令在执行前被自动审批以`blocked by policy`拒绝，命令未执行，无重试或换工具绕过。它们是独立清理遗留，不阻塞已通过的功能范围，也不是测试清理已全盘成功。日志/截图/缓存是主动保留的验收证据，另行分类。未操作真实库、用户配置或个人附件，不新增后续模型任务或删除授权。
