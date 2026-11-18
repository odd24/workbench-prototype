# AG-144 已授权写入免预览执行

2026-11-18 用户明确：写入无需预览，但须保留提案；范围仅新增、追加和更新。AG-143 历史不改写，实施事实以独立台账为准。

## 默认范围与入口

直接执行白名单为现有 16 对类型/操作：四类 Markdown 的 create/append/update、concept_map 的 create/update、attachment/create、project/create。附件更新及项目更新未实现，不据此开放。删除、所有分类和工作流命令继续完整预览及本机独立批准。

沿现有 22 工具的 `prepare_proposal` / `POST /api/agent/v1/proposals` 增加 `execution_mode=direct|review`。新请求缺省对白名单取 direct，其余取 review；明确 direct 请求不在白名单则拒绝，不能靠操作名 create 扩展到 category/workflow。direct 一次调用先持久提案及服务接受证据，再经原领域 Prepared 执行，返回状态及唯一原回执。显式 review 保留原两种确认流程。工具说明、capabilities、正常提示及提案 UI 在实现完成后同步，未完成阶段不提前发布。

旧请求含 `confirmation_mode` 时仅作为直接请求的兼容选项信息记录，不代表发生人类确认。新直接客户端无需预览、用户之后的新消息、user_confirmed、preview_ticket 或本机业务批准。普通编辑器原有保存继续，不引入第二套编辑器或业务仓储。

## 授权及旧数据兼容

现有 read/propose/commit、类型/资源范围、图许可、共同附件策略/暂存和项目创建许可保持，每次仍校验服务端当前身份及相关依赖。凭据、具体文件与来源、附件共同策略、项目独立访问授予仍属管理边界，不由业务内容授予或绕过。直接项目创建不追加访问范围。旧休眠权限不激活。

旧凭据的 `minimum_confirmation_mode` 和各 grant 最低确认字段保留原格式；对旧 schema1～3 及显式 review 按旧语义执行。对白名单新 direct 请求采用用户新政策，不要求一次性配置或 fresh reauthorization；仅移除业务确认门槛，不扩大已授资源或操作，接受证据仍绑定当前 client_version。registry9/auth10/管理日志10/transport2 暂无变更需求。

原 request_id 命中旧提案时先返回原提案及其旧确认模式，不自动代提交；不转换原批准票据，不重新解释原 request_hash。旧 draft/previewed/committing/committed 及旧恢复全部保持。未知结果先查询原 ID，不能换 ID 重建。旧 pending 若需改用新流程须显式处理原提案状态，不能借默认模式变化自动执行。

## 新证据及恢复契约

使用 proposal4 / sha256-json-v4、manifest4、direct 执行契约9。直接记录包含规范内容、基础版本/原内容、原始相关依赖、当前授权版本、逻辑与具体计划、版本/状态及服务接受时间；不持久假 previewed_version、preview_digest、approval 或 user_confirmed。`requested_confirmation_mode` 只能解释为旧请求选项。

服务接受证据使用 schema1、`evidence_kind=service_acceptance`、政策 `direct-create-append-update@1`，绑定服务端鉴权所得 actor、提案/请求身份、规范候选、基础状态、依赖、授权版本和计划的 audit_digest。它证明服务接收已授权请求，不证明用户看过预览、独立批准或现实身份认证。

旧 execution1～8 与旧处理器语义冻结；新四家族版本化为 markdown@2/concept_map@2/attachment@2/project_create@2，委托同一领域 Prepared、CAS、history、ID 与原字节计划，不平行 CRUD。各阶段仅在对应执行器和恢复验证通过后发布支持；仅有接受证据不能替代领域计划验证、权限检查或磁盘落盘证明。

提案先落，再接受执行 manifest 和前后原字节证据。仅 proposal 已记录而 manifest 尚未受理时不能靠查询自动发布；重试须同 request_id 并重验当前授权/版本。manifest 已受理后复用同一恢复与原回执语义：已应用只补原回执，未知/第三方盘态保留，不能声称多文件事务或凭接受证据重新创建。原图/附件/项目的物理身份、在途保护和锁外长 I/O 契约不放宽。

## 实施边界

| 阶段 | 精确范围 | 当前状态 |
| --- | --- | --- |
| A | 直接操作白名单、服务接受证据严格校验、旧格式拒写保护 | 已完成 |
| B | 唯一 ProposalStore 的 v4/manifest4/Markdown Prepared 和恢复 | 已完成 |
| C | 图、附件、项目执行版本化与原计划/回执恢复 | 已完成 |
| D | 默认入口、工具规则、提案/设置 UI、文档、全家族门禁 | 已完成 |

历史A阶段不接管HTTP或现有store，也未发布runtime direct能力；B/C依次接入内部处理器，D统一切换正常入口。各阶段先更新台账再实施，相关验证通过后独立提交；工作项最终完成前不得声称全部新政策已生效。

## 验收

验证白名单及默认 mode、旧最低确认的分支、原内容/依赖/计划不可替换、无伪批准、未知版本/家族拒绝、重复请求、旧 pending 不代提交、CAS 和权限变化、并发、各阶段失败恢复及回执不重建。新增路径与旧 review 路径分别覆盖；删除/分类/工作流和管理家族继续完整原门禁。UI 变更才运行真实浏览器矩阵并同步缓存，最终执行维护规定的全量门禁与隔离真实 MCP，不以旧工具描述阻断用户的新授权。

2026-11-18全部阶段已完成，实际门禁与独立清理遗留见[AG-144验收](AI_AGENT_ACCEPTANCE.md#ag-144-默认直接写入验收)。
