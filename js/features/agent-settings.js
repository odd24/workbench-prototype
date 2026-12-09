(function initializeAgentSettings(global) {
  'use strict';

  function create({root, api, escapeHtml:esc, confirm, notify, isActive}) {
    let status = null;
    let catalog = {items:[], projects:[], categories:[]};
    let selectedClientId = '';
    let showClientDetail = false;
    let draft = null;
    let original = '';
    let draftPolicies = [];
    let specifiedDraft = {};
    let draftConflict = '';
    let draftUnavailable = '';
    let advancedOpen = false;
    let kindsOpen = false;
    let epoch = 0;
    let busy = false;
    let pending = null;
    let pendingNotFound = false;
    const managementPendingKey = () => `workbench.agentManagement.pending.${status?.workspace_id}`;
    function rememberManagement(value) {
      pending = value;
      pendingNotFound = false;
      if (!status?.workspace_id) return;
      try {
        if (value) {
          const {route, method, authorization, guide, payload:{request_id}} = value;
          global.sessionStorage.setItem(managementPendingKey(), JSON.stringify({route, method, authorization, guide, payload:{request_id}, queryOnly:true}));
        }
        else global.sessionStorage.removeItem(managementPendingKey());
      } catch { /* The original request remains in this page. */ }
    }

    function managementPendingHtml() {
      if (!pending) return '';
      const next = pending.queryOnly ? button('dismiss-missing-management', '核对后结束查询') : button('retry-pending', '按原请求编号重试');
      return `<section class="settings-card"><p>授权管理操作结果待查询。请求编号 ${esc(pending.payload.request_id)}</p><div class="settings-actions">${button('resolve', '查询上次操作')}${pendingNotFound ? next : ''}</div></section>`;
    }
    let setup = null;
    let setupRequest = 0;
    let diagnostic = null;
    let pollTimer = null;
    let registration = null;
    let registrationResult = null;
    let registrationPending = null;
    let registrationConfirming = false;
    let files = null;
    let filePreview = null;
    let filePending = null;
    let fileRequest = 0;
    let uploadPanel = null;
    let uploadPreview = null;
    let uploadPending = null;
    let uploadRequest = 0;
    let graphPanel = null;
    let graphPreview = null;
    let graphPending = null;
    let graphRequest = 0;
    let deletePanel = null;
    let deletePreview = null;
    let deletePending = null;
    let deleteRequest = 0;
    let projectCreation = null;
    let projectCreationPreview = null;
    let projectCreationPending = null;
    let projectCreationConfirming = false;
    const projectCreationKey = () => `workbench.agentProjectCreation.pending.${status?.workspace_id}`;
    function rememberProjectCreation(value) {
      projectCreationPending = value;
      try {
        if (value) global.sessionStorage.setItem(projectCreationKey(), JSON.stringify(value));
        else global.sessionStorage.removeItem(projectCreationKey());
      } catch { /* The current page retains the original-operation query. */ }
    }
    function rememberDelete(value) {
      deletePending = value;
      try {
        const key = `workbench.agentDeleteGrants.pending.${status.workspace_id}`;
        if (value) global.sessionStorage.setItem(key, JSON.stringify(value));
        else global.sessionStorage.removeItem(key);
      } catch { /* The original-operation query remains available on page. */ }
    }
    function rememberGraph(value) {
      graphPending = value;
      try {
        const key = `workbench.agentGraphGrants.pending.${status.workspace_id}`;
        if (value) global.sessionStorage.setItem(key, JSON.stringify(value));
        else global.sessionStorage.removeItem(key);
      } catch { /* The original-operation query remains available on page. */ }
    }
    function rememberUpload(value) {
      uploadPending = value;
      try {
        const key = `workbench.agentUploadPolicy.pending.${status.workspace_id}`;
        if (value) global.sessionStorage.setItem(key, JSON.stringify(value));
        else global.sessionStorage.removeItem(key);
      } catch { /* The on-page original-operation query remains available. */ }
    }
    function rememberFile(value) {
      filePending = value;
      try {
        const key = `workbench.agentFiles.pending.${status.workspace_id}`;
        if (value) global.sessionStorage.setItem(key, JSON.stringify(value));
        else global.sessionStorage.removeItem(key);
      } catch { /* The on-page query remains available. */ }
    }
    const pendingKey = () => `workbench.agentRegistration.pending.${status.workspace_id}`;
    function rememberRegistration(value) {
      registrationPending = value;
      try {
        if (value) global.sessionStorage.setItem(pendingKey(), JSON.stringify(value));
        else global.sessionStorage.removeItem(pendingKey());
      } catch { /* The on-page query still works when session storage is unavailable. */ }
    }
    const find = selector => root.querySelector(selector);
    const id = () => global.crypto.randomUUID();
    const errorText = error => error.payload?.message || error.message;
    const permissionName = scopes => scopes.length === 1 && scopes[0] === 'read' ? '只读查询' : scopes.length === 3 ? '整理并写入' : `旧版权限：${scopes.join(' / ')}`;
    const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
    const authorizationFields = ['name', 'permission', 'minimum_confirmation_mode', 'kinds', 'project_ids', 'categories', 'grants'];
    const fieldChanged = (value, key) => {
      if (key === 'name') return value.name.trim() !== original.name.trim();
      if (['kinds', 'project_ids', 'categories'].includes(key)) return !sameMembers(value[key], original[key]);
      return !same(value[key], original[key]);
    };
    const isDirty = () => Boolean(draft && (!draft.client_id && draft.guide !== original.guide || authorizationFields.some(key => fieldChanged(draft, key))));
    const isBusy = () => busy || registrationConfirming || Boolean(pending) || Boolean(registrationPending) || Boolean(filePending) || Boolean(uploadPending) || Boolean(graphPending) || Boolean(deletePending) || Boolean(projectCreationPending) || projectCreationConfirming;
    const valid = version => isActive() && version === epoch;

    async function request(path, options = {}) {
      return api(`/local/agent-management/${path}`, {...options, headers:{
        'X-Workbench-Management':'1',
        ...(status?.management_token ? {'X-Workbench-Management-Token':status.management_token} : {}),
        ...(options.headers || {}),
      }, signal:AbortSignal.timeout(15000)});
    }

    function message(text, error = false) {
      const node = find('#agentFeedback');
      if (node) { node.textContent = text; node.classList.toggle('agent-error', error); }
    }

    function button(action, label, extra = '') {
      return `<button type="button" class="secondary-button" data-agent-action="${action}" ${busy ? 'disabled' : ''} ${extra}>${label}</button>`;
    }

    const dailyKinds = ['issue', 'todo', 'info', 'document'];
    const scopeKeys = ['project_ids', 'categories'];
    const scopeTitles = {project_ids:'项目范围', categories:'知识库分类'};
    const writeScopes = ['read', 'propose', 'commit'];
    const scopeMode = value => scopeKeys.every(key => same(value[key], ['*'])) ? 'whole'
      : scopeKeys.every(key => !value[key].includes('*')) ? 'specified' : 'custom';
    const sameMembers = (left, right) => same([...left].sort(), [...right].sort());
    function dailyPreset(value) {
      if (!sameMembers(value.kinds, dailyKinds) || scopeMode(value) === 'custom' || !['read', 'write'].includes(value.permission)) return 'custom';
      const hasInvalidScope = scopeKeys.some(key => {
        const available = new Set(scopeItems(key).map(item => item.value));
        return value[key].some(id => id !== '*' && !available.has(id));
      });
      return hasInvalidScope ? 'custom' : value.permission;
    }

    function scopeItems(key) {
      return key === 'project_ids' ? catalog.projects.map(item => ({value:item.id, label:item.name}))
        : catalog.categories.map(name => ({value:name, label:name}));
    }

    function formRange(key, values) {
      const names = new Map(scopeItems(key).map(item => [item.value, item.label]));
      const all = key === 'project_ids' ? '全部项目（含未来新增）' : '全部分类（含未来新增）';
      return values.map(value => value === '*' ? all : names.get(value) || `${value}（已失效）`).join('、') || '未授权';
    }

    function scopeField(key) {
      const values = draft[key];
      const all = values.includes('*');
      let items = scopeItems(key);
      const known = new Set(items.map(item => item.value));
      items = [...items, ...values.filter(value => value !== '*' && !known.has(value)).map(value => ({value, label:`${value}（已失效）`}))];
      const searchLabel = key === 'project_ids' ? '搜索项目' : '搜索分类';
      return `<fieldset class="agent-scope"><legend>${scopeTitles[key]}</legend><label><input type="checkbox" data-agent-all="${key}" ${all ? 'checked' : ''}>全部（包括未来新增）</label><label>${searchLabel}<input type="search" data-agent-search="${key}"></label><div class="agent-scope-options">${items.map(item => `<label><input type="checkbox" data-agent-scope="${key}" value="${esc(item.value)}" ${values.includes(item.value) ? 'checked' : ''} ${all ? 'disabled' : ''}>${esc(item.label)}</label>`).join('') || '<p class="settings-hint">暂无可选内容。</p>'}</div></fieldset>`;
    }

    const kindNames = {issue:'问题', document:'知识文档', todo:'待办', info:'结构化信息', concept_map:'概念图'};
    function kindsField() {
      return `<fieldset class="agent-scope"><legend>条目类型</legend><div class="agent-scope-options">${dailyKinds.map(kind => `<label><input type="checkbox" data-agent-kind="${kind}" ${draft.kinds.includes(kind) ? 'checked' : ''}>${kindNames[kind]}</label>`).join('')}</div></fieldset>`;
    }

    const capabilityNames = {'attachments.read':'读取附件', 'attachments.write':'新增附件', 'concept_maps.read':'读取概念图', 'concept_maps.write':'新建/更新概念图', 'items.delete':'删除条目', 'projects.create':'创建项目', 'projects.delete':'删除项目', 'categories.write':'修改分类', 'workflows.write':'修改工作流'};
    const operationNames = {read:'读取', create:'新建', update:'更新', delete:'删除', rename:'重命名', reorder:'排序', copy:'复制', add_status:'新增状态', rename_status:'重命名状态', delete_status:'删除状态', switch:'切换模板'};
    const resourceNames = {workspace:'当前工作空间', project:'指定项目', item:'指定条目', document_category:'知识库分类', concept_map:'指定概念图', concept_map_category:'独立概念图分类', project_attachment_category:'项目附件分类', workflow_template:'工作流模板'};
    function grantSummary(grant) {
      return `${capabilityNames[grant.capability] || grant.capability}：${grant.operations.map(operation => operationNames[operation] || operation).join(' / ')}；${grant.resources.map(resource => `${resourceNames[resource.type] || resource.type} ${resource.id || resource.name || ''}${resource.project_id ? `（${resource.project_id}）` : ''}${resource.kind ? `（${kindNames[resource.kind]}）` : ''}`).join('、')}；${grant.minimum_confirmation_mode === 'local_web' ? '本机网页批准' : '对话确认'}`;
    }
    function grantsField() {
      const entries = Object.entries(catalog.capability_catalog || {});
      const selected = draft.grantCapability || entries[0]?.[0];
      const spec = catalog.capability_catalog?.[selected];
      if (!spec) return '';
      const type = spec.resource_types.includes(draft.grantResource) ? draft.grantResource : spec.resource_types[0];
      return `<fieldset class="agent-scope"><legend>后续能力（休眠配置）</legend><p class="settings-hint">休眠配置仅供保留。实际办理请使用对应专项入口。只保存休眠配置时可清空日常条目类型与范围。</p><ul>${draft.grants.map((grant, index) => `<li>${esc(grantSummary(grant))} ${button('remove-grant', '移除', `data-grant-index="${index}"`)}</li>`).join('') || '<li>尚未配置</li>'}</ul><label>能力<select id="agentGrantCapability">${entries.map(([name]) => `<option value="${esc(name)}" ${name === selected ? 'selected' : ''}>${esc(capabilityNames[name])}</option>`).join('')}</select></label><div class="agent-scope-options">${spec.operations.map(operation => `<label><input type="checkbox" data-grant-operation="${esc(operation)}">${esc(operationNames[operation] || operation)}</label>`).join('')}</div><label>资源范围<select id="agentGrantResource">${spec.resource_types.map(name => `<option value="${esc(name)}" ${name === type ? 'selected' : ''}>${esc(resourceNames[name])}</option>`).join('')}</select></label>${type === 'item' ? `<label>条目类型<select id="agentGrantKind">${Object.entries(kindNames).map(([kind, label]) => `<option value="${kind}">${label}</option>`).join('')}</select></label>` : ''}${type === 'project_attachment_category' ? '<label>项目 ID<input id="agentGrantProject" maxlength="200"></label>' : ''}${type !== 'workspace' ? `<label>${type.includes('category') ? '分类名称' : '稳定 ID'}<input id="agentGrantValue" maxlength="200"></label>` : ''}<label>最低确认<select id="agentGrantMode"><option value="local_web">本机网页独立批准</option><option value="agent_attested">对话确认（删除及配置变更不可选）</option></select></label>${button('add-grant', '加入休眠配置')}</fieldset>`;
    }

    function authorizationSummary() {
      const projects = draft.kinds.filter(kind => ['issue', 'todo', 'info'].includes(kind)).map(kind => kindNames[kind]);
      const targets = [
        draft.project_ids.length && projects.length ? `${formRange('project_ids', draft.project_ids)}中的${projects.join('、')}` : '',
        draft.categories.length && draft.kinds.includes('document') ? `${formRange('categories', draft.categories)}中的知识文档` : '',
      ].filter(Boolean);
      if (!targets.length) return '日常条目范围为空。';
      if (draft.permission === 'legacy') return `${permissionName(draft.originalScopes)}，范围为${targets.join('，以及')}。`;
      return `可${draft.permission === 'write' ? '查看、新建、追加和修改' : '查看'}${targets.join('，以及')}。`;
    }

    function diffHtml() {
      if (!draft.client_id) return '';
      if (!isDirty()) return '<p class="settings-hint">授权无变化。</p>';
      const rows = scopeKeys.map(key => [scopeTitles[key], formRange(key, original[key]), formRange(key, draft[key])]);
      const kindsText = kinds => kinds.map(kind => kindNames[kind]).join('、') || '无';
      if (!same(draft.kinds, original.kinds)) rows.push(['条目类型', kindsText(original.kinds), kindsText(draft.kinds)]);
      if (draft.permission !== original.permission) rows.push(['操作权限', permissionName(formScopes(original)), permissionName(formScopes(draft))]);
      if (draft.name.trim() !== original.name) rows.push(['名称', original.name, draft.name.trim()]);
      if (draft.minimum_confirmation_mode !== original.minimum_confirmation_mode) {
        const names = {agent_attested:'对话确认', local_web:'本机网页独立批准'};
        rows.push(['最低确认', names[original.minimum_confirmation_mode], names[draft.minimum_confirmation_mode]]);
      }
      if (!same(draft.grants, original.grants)) rows.push(['休眠配置', original.grants.map(grantSummary).join('；') || '无', draft.grants.map(grantSummary).join('；') || '无']);
      return `<h3>保存前核对变化</h3><dl class="agent-status">${rows.map(([label, before, after]) => `<dt>${esc(label)}</dt><dd>${esc(before === after ? before : `${before} → ${after}`)}</dd>`).join('')}</dl>`;
    }

    function policyImpactHtml() {
      if (!draft.client_id || !isDirty()) return '';
      if (draftPolicies === null && !draftUnavailable) return '<p class="settings-hint" role="status">正在核对附件许可。</p>';
      if (!draftPolicies?.length) return '';
      return `<div class="agent-authorization-impact"><p>保存会使以下绑定当前授权版本的许可失效，继续使用须重新批准。</p><ul>${draftPolicies.map(policy => `<li>${esc(`${kindNames[policy.owner_kind] || '项目'} ${policy.owner_id}：${policy.attachment_write ? '附件暂存与正式上传' : '附件暂存'}`)} <small>${esc(policy.policy_id)}</small></li>`).join('')}</ul></div>`;
    }

    const formScopes = value => value.permission === 'write' ? writeScopes : value.permission === 'read' ? ['read'] : value.originalScopes;
    const saveLabel = () => draft.client_id ? '保存授权' : draft.fileAccessOnly ? '创建文件专用客户端'
      : draft.permission === 'write' ? '授权日常整理' : '授权只读查询';
    const saveDisabled = () => busy || pending || draftUnavailable || draftPolicies === null || draft.client_id && !isDirty();
    const isCustomDraft = () => !draft.fileAccessOnly && dailyPreset(draft) === 'custom';

    function updateFormSummary() {
      find('#agentAuthorizationSummary').textContent = authorizationSummary();
      find('#agentAuthorizationPreset').hidden = !isCustomDraft();
      find('#agentAuthorizationDiff').innerHTML = diffHtml();
      find('#agentAuthorizationImpact').innerHTML = policyImpactHtml();
      const submit = find('#agentClientForm button[type="submit"]');
      submit.textContent = saveLabel();
      submit.disabled = Boolean(saveDisabled());
    }

    function formHtml() {
      if (!draft) return '';
      const mode = scopeMode(draft);
      return `<section class="settings-card agent-client-form" aria-label="客户端授权表单"><h2>${draft.client_id ? '编辑授权' : '接入 AI 客户端'}</h2>
        <form id="agentClientForm"><label>客户端名称<input id="agentClientName" required maxlength="100" value="${esc(draft.name)}"></label>
        ${draft.client_id ? '' : `<label>接入方式<select id="agentGuideType"><option value="codex" ${draft.guide === 'codex' ? 'selected' : ''}>Codex</option><option value="generic" ${draft.guide === 'generic' ? 'selected' : ''}>通用 MCP</option></select></label>`}
        ${draft.fileAccessOnly ? '<p>保存后可在“读取本机文件”中逐个批准文件。</p>' : `
          <label>工作范围<select id="agentScopeMode"><option value="whole" ${mode === 'whole' ? 'selected' : ''}>整个工作台</option><option value="specified" ${mode === 'specified' ? 'selected' : ''}>指定项目或分类</option>${mode === 'custom' ? '<option value="custom" selected>自定义范围</option>' : ''}</select></label>
          <div class="agent-authorization-scopes" ${mode === 'whole' ? 'hidden' : ''}>${scopeKeys.map(scopeField).join('')}</div>
          <label>允许操作<select id="agentClientPermission"><option value="write" ${draft.permission === 'write' ? 'selected' : ''}>日常整理</option><option value="read" ${draft.permission === 'read' ? 'selected' : ''}>只读查询</option>${original.permission === 'legacy' ? `<option value="legacy" ${draft.permission === 'legacy' ? 'selected' : ''}>保留旧版权限组合</option>` : ''}</select></label>
          ${isCustomDraft() ? kindsField() : `<details id="agentAuthorizationKinds" ${kindsOpen ? 'open' : ''}><summary>自定义条目类型</summary>${kindsField()}</details>`}
          <details id="agentAuthorizationAdvanced" ${advancedOpen ? 'open' : ''}><summary>高级授权详情</summary><p class="settings-hint">日常编辑默认直接写入，并保留提案和回执。专项能力各自授权。</p><label>预览模式及旧提案的最低确认方式<select id="agentMinimumConfirmation"><option value="agent_attested" ${draft.minimum_confirmation_mode === 'agent_attested' ? 'selected' : ''}>对话内完整预览后确认</option><option value="local_web" ${draft.minimum_confirmation_mode === 'local_web' ? 'selected' : ''}>本机网页独立批准</option></select></label>${grantsField()}</details>`}
        <p class="agent-authorization-summary"><strong id="agentAuthorizationPreset" ${isCustomDraft() ? '' : 'hidden'}>自定义</strong> <span id="agentAuthorizationSummary" role="status">${esc(authorizationSummary())}</span></p>
        <div id="agentAuthorizationDiff" tabindex="-1">${diffHtml()}</div>
        <div id="agentAuthorizationImpact">${policyImpactHtml()}</div>
        ${draftConflict ? `<p role="status">${esc(draftConflict)}</p>` : ''}
        ${draftUnavailable ? `<p class="agent-error" role="alert">${esc(draftUnavailable)}</p>${button('reload-authorization', '重新载入授权')}` : ''}
        <div class="settings-actions"><button class="primary-button" type="submit" ${saveDisabled() ? 'disabled' : ''}>${saveLabel()}</button>${button('cancel-form', '取消')}</div></form></section>`;
    }

    const clientButton = (client, action, label) => button(action, label, `data-client-id="${esc(client.client_id)}"`);
    const formatTime = value => value ? new Date(value).toLocaleString() : '暂无记录';
    const diagnosticResultText = value => value ? `${{running:'检查中', failed:'检查失败', warning:'需要核对', passed:'检查通过'}[value.result]} · ${formatTime(value.started_at)}` : '尚无检查结果';

    function clientState(client) {
      if (client.recovery_required) return '需要恢复';
      if (!client.enabled) return '已撤销';
      return status.enabled ? '授权有效' : '接入已关闭';
    }

    function clientRange(values, isProject) {
      if (values.includes('*')) return '全部（含未来新增）';
      const names = isProject ? new Map(catalog.projects.map(item => [item.id, item.name])) : new Map(catalog.categories.map(name => [name, name]));
      return values.map(value => names.get(value) ?? `${value}（已失效）`).join('、') || '未授权';
    }

    function clientDetailHtml(client) {
      if (!client) return '';
      const canManage = client.enabled && !client.recovery_required;
      const hadPending = [registrationPending, filePending, uploadPending, graphPending, deletePending, projectCreationPending].some(operation => operation?.client_id === client.client_id);
      const graphGrants = client.concept_map_grants?.grants || [];
      const dormantGrants = client.capability_grants?.grants || [];
      const task = (action, title, text) => `<article class="agent-task">${clientButton(client, action, title)}<p class="settings-hint">${esc(text)}</p></article>`;
      return `<section class="settings-card agent-client" aria-labelledby="agentClientDetailTitle">
        <div class="agent-back-to-clients">${button('back-to-clients', '返回客户端列表')}</div>
        <div class="agent-section-head"><h2 id="agentClientDetailTitle" tabindex="-1">${esc(client.name)}</h2><span class="agent-client-state">${clientState(client)}</span></div>
        <section class="agent-detail-section"><h3>当前权限</h3><dl class="agent-status">
          <dt>项目范围</dt><dd>${esc(clientRange(client.project_ids, true))}</dd>
          <dt>知识库分类</dt><dd>${esc(clientRange(client.categories, false))}</dd>
          <dt>条目类型</dt><dd>${esc(client.kinds.map(kind => kindNames[kind] || kind).join('、') || '未授权')}</dd>
          <dt>允许操作</dt><dd>${esc(permissionName(client.scopes))}${client.scopes.includes('read') && client.scopes.includes('propose') && client.scopes.includes('commit') ? ' · 查看、新建、追加和更新' : ''}</dd>
          <dt>预览模式及旧提案</dt><dd>${client.minimum_confirmation_mode === 'local_web' ? '本机网页独立批准' : '对话内完整预览后确认'}</dd>
        </dl>${client.invalid_categories.length || client.invalid_project_ids.length ? '<p class="agent-error">部分授权范围已失效，请编辑授权重新核对。</p>' : ''}
        ${canManage ? `<div class="settings-actions">${clientButton(client, 'edit', '编辑授权')}${client.kinds.length && scopeMode(client) !== 'whole' ? clientButton(client, 'expand-scope', '改为整个工作台') : ''}</div>` : ''}</section>
        ${canManage ? `<section class="agent-detail-section"><h3>添加能力</h3><div class="agent-task-grid">
          ${task('upload-policy', '上传附件', '查看已登记的目标、暂存策略和正式附件许可。')}
          ${task('graph-grants', '编辑概念图', graphGrants.length ? `已批准 ${graphGrants.length} 项范围，打开查看详情。` : '待办理。选择图或分类后完整预览并批准。')}
          ${task('files', '读取本机文件', client.active_file_ids.length ? `已登记 ${client.active_file_ids.length} 个文件，打开查看用途及期限。` : '待办理。逐个选择文件、用途和期限。')}
          ${task('delete-grants', '删除条目', '选择目标范围。每次移入回收站都需要本机网页批准。')}
          ${task('project-creation-open', '创建项目', client.project_create_grant?.enabled ? '已独立批准。新项目访问取决于当前项目范围。' : '待办理。单独授权创建项目。')}
          ${task('project-creation-delete', '删除项目', '针对完整项目范围及独立附件办理。')}
          ${task('project-creation-category', '修改分类', '按分类和操作办理，变更时须完整预览及批准。')}
          ${task('project-creation-workflow', '修改工作流', '按模板和操作办理，变更时须完整预览及批准。')}
        </div></section>` : ''}
        <section class="agent-detail-section"><h3>待处理事项</h3>
          ${client.recovery_required ? '<p class="agent-error">该客户端有待恢复的管理操作。请按维护说明检查管理日志。</p>' : ''}
          ${hadPending || pending ? '<p>原操作结果待查询。使用本页的查询按钮查看原请求。</p>' : ''}
          ${!status.enabled && client.enabled ? '<p>接入已关闭。开启后，客户端可按当前许可访问工作台。</p>' : ''}
          <button type="button" class="secondary-button" data-page="agent_proposals">查看待批准提案和恢复报告</button>
        </section>
        <section class="agent-detail-section"><h3>接入与维护</h3><dl class="agent-status">
          <dt>客户端标识</dt><dd>${esc(client.client_id)}</dd>
          <dt>最近客户端请求</dt><dd>${esc(formatTime(client.last_client_request_at))}${client.last_client_request_at ? '（来源未独立验证）' : ''}</dd>
          <dt>最近连接检查</dt><dd id="agentLastDiagnostic">${esc(diagnosticResultText(client.last_diagnostic))}</dd>
          <dt>最近连接检查请求</dt><dd>${esc(formatTime(client.last_diagnostic_request_at))}</dd>
        </dl><div class="settings-actions">${canManage ? [['setup','接入向导'], ['diagnose','检查连接'], ['rotate','轮换凭据'], ['repair','更新服务地址'], ['revoke','撤销授权']].map(([name, label]) => clientButton(client, name, label)).join('') : ''}</div>
        ${dormantGrants.length ? `<details><summary>高级详情 · ${dormantGrants.length} 项休眠配置</summary><p>这些历史配置当前不生效。实际使用需要单独批准。</p><ul>${dormantGrants.map(grant => `<li>${esc(grantSummary(grant))}</li>`).join('')}</ul></details>` : ''}</section>
      </section>`;
    }

    function paint() {
      const client = catalog.items.find(item => item.client_id === selectedClientId) || catalog.items[0];
      selectedClientId = client?.client_id || '';
      const stateText = {enabled:'已开启', disabled:'已关闭', uninitialized:'尚未初始化'}[status.runtime_state] || '异常';
      const hasTask = Boolean(setup || diagnostic || files || uploadPanel || graphPanel || deletePanel || projectCreation || projectCreationPending);
      root.innerHTML = `<div class="settings-stack agent-settings"><section class="settings-card"><div class="agent-section-head"><div><h2>AI Agent 接入</h2><p>当前状态：<strong id="agentRuntimeState">${stateText}</strong></p></div>${button('refresh', '刷新')}</div>
        <div class="settings-actions">${button('toggle', status.enabled ? '关闭接入' : '开启接入')}<label><input id="agentStartupPreference" type="checkbox" ${status.startup_preference ? 'checked' : ''}>下次普通启动时开启</label>${button('preference', '保存启动偏好')}</div>
        <details><summary>接入设置详情</summary><dl class="agent-status"><dt>工作空间</dt><dd>${esc(status.workspace_id || '开启接入后初始化')}</dd><dt>服务地址</dt><dd>${esc(status.origin)}</dd><dt>运行设置来源</dt><dd>${esc({cli:'启动参数（本次覆盖）', preference:'本机启动偏好', ui:'本次界面设置'}[status.effective_source] || status.effective_source)}</dd></dl><p class="settings-hint">关闭接入保留授权与提案。显式启动参数只影响本次，保存的偏好用于下次普通启动。</p></details>${status.preference_error ? `<p class="agent-error">${esc(status.preference_error)}</p>` : ''}</section>
        <p id="agentFeedback" class="agent-feedback" role="status" aria-live="polite"></p>
        ${managementPendingHtml()}
        ${registrationPending ? `<section class="settings-card"><p>Codex 接入结果待查询。请求编号：${esc(registrationPending.request_id)}</p>${button('registration-resolve', '查询上次接入结果')}</section>` : ''}
        <div class="agent-client-layout ${client ? 'has-clients' : ''} ${showClientDetail || hasTask ? 'show-client-detail' : ''} ${draft || hasTask ? 'has-agent-task' : ''}">
          <section class="settings-card agent-client-sidebar"><div class="agent-section-head"><h2>客户端</h2><button type="button" class="${client ? 'secondary-button' : 'primary-button'}" data-agent-action="new" ${busy ? 'disabled' : ''}>接入 AI 客户端</button></div>
          <div class="agent-client-list">${catalog.items.map(item => button('select-client', `<strong>${esc(item.name)}</strong><small>${clientState(item)}</small>`, `data-client-id="${esc(item.client_id)}" ${item.client_id === selectedClientId ? 'aria-current="true"' : ''}`)).join('') || '<p class="empty-state">暂无客户端。接入时可以一起选择工作范围和用途。</p>'}</div>
          ${status.workspace_id ? button('new-file', '添加文件专用客户端') : ''}</section>
          <div class="agent-client-main">${formHtml()}${clientDetailHtml(client)}<div id="agentSetupPanel"></div><div id="agentDiagnosticsPanel"></div><div class="agent-task-panels settings-stack">${files ? filePanelHtml() : ''}${uploadPanel ? uploadPanelHtml() : ''}${graphPanel ? graphPanelHtml() : ''}${deletePanel ? deletePanelHtml() : ''}${projectCreation || projectCreationPending ? projectCreationHtml() : ''}</div></div>
        </div></div>`;
      if (setup) paintSetup();
      if (diagnostic) paintDiagnostic();
      if (busy) root.querySelectorAll('input, select, textarea, button').forEach(node => { node.disabled = true; });
    }

    async function load({preserveDraft = false} = {}) {
      const version = ++epoch;
      busy = true;
      if (!status || !find('.agent-settings')) root.innerHTML = '<div class="empty-state">正在加载接入设置…</div>';
      try {
        const loaded = await request('status');
        if (!valid(version)) return false;
        if (status && status.workspace_id !== loaded.workspace_id) {
          selectedClientId = ''; showClientDetail = false;
          draft = null; original = ''; setup = null; pending = null; diagnostic = null;
          files = null; filePreview = null; filePending = null;
          uploadPanel = null; uploadPreview = null; uploadPending = null;
          graphPanel = null; graphPreview = null; graphPending = null;
          deletePanel = null; deletePreview = null; deletePending = null;
          projectCreation = null; projectCreationPreview = null; projectCreationPending = null;
          registration = null; registrationResult = null; registrationPending = null;
          root.innerHTML = '<div class="empty-state">工作空间已变化，正在重新加载授权…</div>';
        }
        status = loaded;
        if (!pending && status.workspace_id) {
          try { pending = JSON.parse(global.sessionStorage.getItem(managementPendingKey()) || 'null'); } catch { pending = null; }
        }
        projectCreationPreview = null;
        if (!projectCreationPending && status.workspace_id) {
          try { projectCreationPending = JSON.parse(global.sessionStorage.getItem(projectCreationKey()) || 'null'); } catch { projectCreationPending = null; }
        }
        deletePreview = null;
        if (!deletePending && status.workspace_id) {
          try { deletePending = JSON.parse(global.sessionStorage.getItem(`workbench.agentDeleteGrants.pending.${status.workspace_id}`) || 'null'); } catch { deletePending = null; }
        }
        graphPreview = null;
        if (!graphPending && status.workspace_id) {
          try { graphPending = JSON.parse(global.sessionStorage.getItem(`workbench.agentGraphGrants.pending.${status.workspace_id}`) || 'null'); } catch { graphPending = null; }
        }
        if (!filePending && status.workspace_id) {
          try { filePending = JSON.parse(global.sessionStorage.getItem(`workbench.agentFiles.pending.${status.workspace_id}`) || 'null'); } catch { filePending = null; }
        }
        if (!uploadPending && status.workspace_id) {
          try { uploadPending = JSON.parse(global.sessionStorage.getItem(`workbench.agentUploadPolicy.pending.${status.workspace_id}`) || 'null'); } catch { uploadPending = null; }
        }
        if (!registrationPending && status.workspace_id) {
          try { registrationPending = JSON.parse(global.sessionStorage.getItem(pendingKey()) || 'null'); } catch { registrationPending = null; }
        }
        const clients = await request('clients');
        if (!valid(version)) return false;
        catalog = clients;
        const recovering = [projectCreationPending, deletePending, graphPending, uploadPending, filePending, registrationPending].find(operation =>
          operation && catalog.items.some(client => client.client_id === operation.client_id));
        if (recovering) {
          selectedClientId = recovering.client_id;
          showClientDetail = true;
        }
        if (!preserveDraft) { draft = null; original = ''; }
        busy = false;
        paint();
        if (filePending && !files) await fileAction('files', filePending.client_id);
        if (uploadPending && !uploadPanel) await uploadAction('upload-policy', uploadPending.client_id);
        if (graphPending && !graphPanel) await graphAction('graph-grants', graphPending.client_id);
        if (deletePending && !deletePanel) await deleteAction('delete-grants', deletePending.client_id);
        return true;
      } catch (error) {
        if (valid(version)) {
          busy = false;
          if (status && find('#agentFeedback')) message(errorText(error), true);
          else root.innerHTML = `<div class="settings-card"><p class="agent-error" role="alert">${esc(errorText(error))}</p>${button('refresh', '重新加载')}</div>`;
        }
        return false;
      } finally { if (version === epoch) busy = false; }
    }

    async function canReplaceForm() {
      return !isDirty() || confirm({title:'放弃尚未保存的授权？', message:'当前表单尚未保存，继续后将丢弃这些修改。', confirmText:'放弃修改'});
    }

    function clientDraft(client, fileOnly = false) {
      const scopes = client?.scopes || (fileOnly ? ['read'] : writeScopes);
      return {client_id:client?.client_id || '', expected_version:client?.version || '', name:client?.name || '', guide:'codex',
        permission:sameMembers(scopes, writeScopes) ? 'write' : sameMembers(scopes, ['read']) ? 'read' : 'legacy',
        originalScopes:[...scopes], minimum_confirmation_mode:client?.minimum_confirmation_mode || 'agent_attested',
        kinds:[...(client?.kinds || (fileOnly ? [] : dailyKinds))], project_ids:[...(client?.project_ids || (fileOnly ? [] : ['*']))],
        categories:[...(client?.categories || (fileOnly ? [] : ['*']))], grants:structuredClone(client?.capability_grants?.grants || []),
        authorizationSchema:client?.authorization_schema_version || 0, fileAccessOnly:fileOnly};
    }

    function rememberSpecifiedScopes(value) {
      specifiedDraft = Object.fromEntries(scopeKeys.map(key => [key, value[key].filter(id => id !== '*')]));
    }

    function setAllScope(key, all) {
      if (!draft[key].includes('*')) specifiedDraft[key] = draft[key];
      draft[key] = all ? ['*'] : specifiedDraft[key];
    }

    async function readPolicyImpact(value) {
      if (value.authorizationSchema < 4) return;
      const version = epoch;
      draftPolicies = null;
      try {
        const policies = await request(`clients/${encodeURIComponent(value.client_id)}/upload-policy`);
        if (!valid(version) || draft !== value) return;
        if (policies.expected_version !== value.expected_version) {
          draftUnavailable = '客户端授权已变化，请重新载入并核对差异。';
          paint();
          return;
        }
        draftPolicies = policies.items.filter(policy => policy.enabled && policy.client_version === value.expected_version && policy.expires_at * 1000 > Date.now());
        updateFormSummary();
      } catch (error) {
        if (!valid(version) || draft !== value) return;
        draftUnavailable = `暂时无法核对专项授权。 ${errorText(error)}`;
        paint();
      }
    }

    async function openForm(client = null, {expand = false, fileOnly = false} = {}) {
      if (!await canReplaceForm()) return;
      draft = clientDraft(client, fileOnly);
      original = structuredClone(draft);
      rememberSpecifiedScopes(draft);
      if (expand) for (const key of scopeKeys) draft[key] = ['*'];
      draftPolicies = draft.authorizationSchema >= 4 ? null : [];
      draftConflict = '';
      draftUnavailable = '';
      advancedOpen = false;
      kindsOpen = false;
      setup = null;
      paint();
      find(expand ? '#agentScopeMode' : '#agentClientName')?.focus();
      await readPolicyImpact(draft);
      return true;
    }

    async function reloadAuthorization() {
      if (!draft?.client_id) return;
      const before = draft;
      const edits = Object.fromEntries(authorizationFields.filter(key => fieldChanged(before, key)).map(key => [key, before[key]]));
      if (!await load({preserveDraft:true}) || draft !== before) return;
      const latest = catalog.items.find(client => client.client_id === before.client_id);
      if (!latest?.enabled || latest.recovery_required) {
        draftUnavailable = '当前客户端已撤销或需要恢复，表单输入已保留。';
        paint();
        return;
      }
      original = clientDraft(latest);
      draft = {...structuredClone(original), ...edits};
      rememberSpecifiedScopes(draft);
      draftUnavailable = '';
      draftConflict = '客户端授权已变化。已载入最新授权并保留本次修改，请重新核对差异。';
      draftPolicies = draft.authorizationSchema >= 4 ? null : [];
      paint();
      find('#agentAuthorizationDiff')?.focus();
      await readPolicyImpact(draft);
    }

    async function sendManagement(operation) {
      if (pending) { message('请先查询上次操作结果。', true); return null; }
      const version = epoch;
      let failure = '';
      let conflict = false;
      busy = true;
      rememberManagement(operation);
      paint();
      try {
        const result = await request(operation.route, {method:operation.method, body:JSON.stringify(operation.payload)});
        if (!valid(version)) return null;
        rememberManagement(null);
        return result;
      } catch (error) {
        if (valid(version)) {
          if (error.status && error.status < 500) rememberManagement(null);
          conflict = operation.authorization && operation.method === 'PATCH' && error.status === 409 && draft?.client_id;
          failure = `${errorText(error)}。 ${pending ? '请查询上次操作结果。' : '输入已保留。'}`;
        }
        return null;
      } finally {
        if (valid(version)) {
          busy = false;
          if (conflict) draftUnavailable = '授权已变化，请重新载入授权。';
          paint();
          if (failure) message(failure, true);
          if (conflict) await reloadAuthorization();
        }
      }
    }

    const perform = (route, method, payload) => sendManagement({route, method, payload:{...payload, request_id:id()}});

    async function finishAuthorization(operation, result) {
      const created = operation.method === 'POST';
      selectedClientId = result.client_id;
      showClientDetail = true;
      const impacted = draftPolicies?.map(policy => policy.policy_id) || [];
      const workspace = status.workspace_id;
      if (!await load() || status.workspace_id !== workspace || selectedClientId !== result.client_id) return;
      if (created) {
        notify('授权已保存', '客户端配置已保存到本机私人目录');
        await showSetup(result.client_id, operation.guide);
        return;
      }
      if (impacted.length) {
        const version = epoch;
        try {
          const policies = await request(`clients/${encodeURIComponent(result.client_id)}/upload-policy`);
          if (!valid(version) || selectedClientId !== result.client_id) return;
          const obsolete = policies.items.some(policy => impacted.includes(policy.policy_id) && policy.client_version !== policies.expected_version);
          message(obsolete ? '授权已保存，原附件许可已失效，可在“上传附件”中重新批准。' : '授权已保存。');
        } catch (error) {
          if (valid(version) && selectedClientId === result.client_id) message(`授权已保存。附件许可状态查询失败。 ${errorText(error)}`, true);
        }
      } else message('授权已保存。');
    }

    async function saveClient() {
      if (!draft || saveDisabled()) return false;
      if (!draft.name.trim() || (!draft.client_id && !draft.fileAccessOnly && !draft.grants.length && !draft.kinds.length)) {
        message('请填写名称并选择条目类型，或配置休眠能力。', true);
        return false;
      }
      const payload = {
        request_id:id(), workspace_id:status.workspace_id, ...(draft.client_id ? {expected_version:draft.expected_version} : {}), name:draft.name.trim(),
        ...(draft.fileAccessOnly && !draft.client_id ? {file_access_only:true} : {}),
        ...(!same(draft.grants, original.grants) ? {capability_grants:{schema_version:1, grants:draft.grants}} : {}),
        minimum_confirmation_mode:draft.minimum_confirmation_mode, scopes:formScopes(draft),
        ...Object.fromEntries(['kinds', ...scopeKeys].map(key => [key, fieldChanged(draft, key) ? draft[key] : original[key]])),
      };
      const operation = {route:draft.client_id ? `clients/${encodeURIComponent(draft.client_id)}` : 'clients', method:draft.client_id ? 'PATCH' : 'POST', payload, authorization:true, guide:draft.guide};
      const result = await sendManagement(operation);
      if (!result) return false;
      await finishAuthorization(operation, result);
      return true;
    }

    function filePreviewHtml() {
      const value = filePreview;
      const fields = {'客户端':`${value.client_name}（${value.client_id}）`, '文件名称':value.display_name, '完整本机路径':value.path,
        '源文件大小':`${value.identity.size} 字节`, '用途':value.purposes.map(purpose => purpose === 'text_read' ? '读取文本' : '仅作为后续附件来源').join('、'),
        '文本编码':value.encoding === 'auto' ? '自动识别 UTF8 / 带 BOM 的 UTF16' : value.encoding,
        '授权大小上限':`${value.max_bytes / 1048576} MiB`, '批准后有效期限':`${value.duration_seconds / 3600} 小时`};
      return `<div id="agentFilePreview"><h3>完整授权预览</h3><dl class="agent-status">${Object.entries(fields).map(([name, content]) => `<dt>${esc(name)}</dt><dd>${esc(content)}</dd>`).join('')}</dl><p>${esc(value.disclosure)}</p><details><summary>文件身份与授权版本依据</summary><pre>${esc(JSON.stringify({identity:value.identity, expected_version:value.expected_version, preview_digest:value.preview_digest}, null, 2))}</pre></details>${button('file-confirm', '明确批准当前文件授权')}${button('file-cancel', '取消预览')}</div>`;
    }

    function uploadPanelHtml() {
      const preview = uploadPreview;
      const stateNames = {created:'待传输', receiving:'传输/校验中', ready:'暂存已校验', consumed:'已消费', expired:'已过期', failed:'已终结'};
      const errorNames = {interrupted:'传输中断', cancelled:'已取消', expired:'已过期', verification_failed:'校验未通过', authorization_changed:'授权已变化', recovery_required:'需核查'};
      const sources = uploadPanel.files.filter(item => item.status === 'active' && item.purposes.includes('attachment_source') && item.expires_at * 1000 > Date.now());
      const policyState = policy => {
        if (!policy.enabled) return '已撤销';
        if (policy.expires_at * 1000 <= Date.now()) return '已过期';
        if (policy.client_version !== uploadPanel.expected_version) return '授权已变化，待重新批准';
        if (!status.enabled) return '接入已关闭';
        return '已批准，使用时校验目标及来源';
      };
      return `<section class="settings-card agent-setup" id="agentUploadPanel"><h2>上传附件 · ${esc(uploadPanel.name)}</h2><p>暂存策略允许上传到私人暂存区。创建正式附件需同时批准指定目标的附件许可，并具备该目标的业务读取权限。文件来源还须有对应的有效文件授权。</p><p>每客户端仅一个有效策略；新批准替代旧策略。任何客户端权限修改或凭据轮换都会使策略失效，需重新批准。</p><label>目标类型<select id="agentUploadOwnerKind">${Object.entries({project:'项目独立附件', issue:'问题', todo:'待办', info:'结构化信息', document:'知识文档'}).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label><label>目标稳定ID<input id="agentUploadOwner" maxlength="100" placeholder="填写已有项目或条目的稳定ID"></label><label><input id="agentUploadStream" type="checkbox" checked>允许专用loopback原始字节流（客户端须具备HTTP认证能力）</label><fieldset class="agent-scope"><legend>再次明确允许的本机附件来源</legend>${sources.map(item => `<label><input type="checkbox" data-agent-upload-source="${esc(item.file_id)}">${esc(item.display_name)}（${esc(item.file_id)}）</label>`).join('') || '<p>无有效附件来源。可先逐文件批准attachment_source用途；text_read不属于此用途。</p>'}</fieldset><label>单文件上限（MiB，最高100）<input id="agentUploadMax" type="number" min="1" max="100" value="100"></label><label>策略期限（小时，最长24）<input id="agentUploadDuration" type="number" min="1" max="24" value="1"></label><label><input id="agentAttachmentWrite" type="checkbox">同时明确授权此目标的正式附件创建（记录、项目或文档）</label><label>正式附件最低确认方式<select id="agentAttachmentConfirmation"><option value="agent_attested">对话内明确确认</option><option value="local_web">本机网页独立批准</option></select></label><p>共同授权后建立新的暂存，再提交附件提案。默认直接写入并保留完整提案及回执。显式预览按最低确认方式批准。客户端须有读取、提案和提交权限。</p>${button('upload-preview', '预览暂存及附件授权')}${preview ? `<div id="agentUploadPreview"><h3>完整暂存授权预览</h3><p>客户端：${esc(preview.client_name)}（${esc(preview.client_id)}）</p><p>目标：${esc(preview.owner.title)}（${esc(preview.owner.kind)} / ${esc(preview.owner.id)}）</p><p>字节流：${preview.policy.stream ? '允许' : '不允许'}；大小上限：${preview.policy.max_bytes / 1048576} MiB；到期：${esc(new Date(preview.policy.expires_at * 1000).toLocaleString())}</p><p>本机来源：${esc(preview.sources.map(item => `${item.display_name} / ${item.file_id} / ${item.source_revision}`).join('；') || '未授权')}</p><p>${preview.policy.attachment_write ? `正式附件：允许此目标 create；预览模式及旧提案最低确认：${preview.policy.attachment_write.minimum_confirmation_mode === 'local_web' ? '本机网页独立批准' : '对话内明确确认'}` : '正式附件：未授权'}</p><p>${esc(preview.disclosure)}</p><details><summary>完整字段和版本依据</summary><pre>${esc(JSON.stringify({policy:preview.policy, owner:preview.owner, expected_version:preview.expected_version, preview_digest:preview.preview_digest}, null, 2))}</pre></details>${button('upload-confirm', '明确批准此暂存策略')}${button('upload-cancel-preview', '取消预览')}</div>` : ''}${uploadPending ? `<p>原操作结果待查询：${esc(uploadPending.request_id)}</p>${button('upload-resolve', '查询原暂存授权结果')}` : ''}<h3>已登记策略</h3>${uploadPanel.items.map(policy => `<p>${esc(policy.policy_id)} · ${esc(policy.owner_kind)} / ${esc(policy.owner_id)} · ${policyState(policy)} · ${policy.attachment_write ? '含正式附件创建许可' : '仅暂存'} · ${esc(new Date(policy.expires_at * 1000).toLocaleString())}</p>`).join('') || '<p>尚无策略。</p>'}${button('upload-revoke', '撤销此客户端暂存策略')}<p>单文件100MiB、客户端500MiB、空间1GiB；并发2/客户端、4/空间。会话保留24小时；失败或删除未完成的占用不提前释放。原始流空闲5秒、总60秒；本机源仍有操作系统等待边界。</p><div class="settings-actions">${button('upload-report', '查看当前空间暂存状态')}${button('upload-recover', '恢复已接受暂存')}${button('upload-cleanup', '清理过期或已消费暂存')}</div>${uploadPanel.sessions ? `<div id="agentUploadSessions">${uploadPanel.sessions.map(item => `<p>${esc(item.filename)} · ${esc(item.upload_id)} · ${esc(stateNames[item.state] || item.state)} · ${item.sealed?.bytes ?? 0}/${item.declared_bytes} 字节 · ${item.binding ? '已绑定，受保护' : '未绑定'} · ${item.removed ? '已安全回收字节' : '仍计入预算'}${item.error ? ` · ${esc(errorNames[item.error] || item.error)}` : ''}</p>`).join('') || '<p>没有暂存会话。</p>'}</div>` : ''}${button('upload-close', '关闭暂存授权')}</section>`;
    }

    async function uploadAction(name, key) {
      const version = epoch;
      const panel = uploadPanel;
      if (name === 'upload-close') { if (!uploadPending) { uploadRequest += 1; uploadPanel = null; uploadPreview = null; paint(); } return; }
      if (name === 'upload-cancel-preview') { uploadPreview = null; paint(); return; }
      const clientId = name === 'upload-policy' ? key : uploadPanel?.client_id;
      if (!clientId) return;
      if (uploadPending && !['upload-policy', 'upload-resolve'].includes(name)) { message('请先查询原暂存授权操作。', true); return; }
      try {
        if (name === 'upload-policy') {
          const requestVersion = ++uploadRequest;
          if (uploadPending && uploadPending.client_id !== clientId) { message('请先查询原客户端的暂存授权操作。', true); return; }
          uploadPanel = null; uploadPreview = null; paint();
          const [value, fileList] = await Promise.all([request(`clients/${clientId}/upload-policy`), request(`clients/${clientId}/files`)]);
          if (!valid(version) || requestVersion !== uploadRequest) return;
          uploadPanel = {...value, files:fileList.items, client_id:clientId, name:catalog.items.find(item => item.client_id === clientId)?.name || clientId}; uploadPreview = null; paint();
        } else if (name === 'upload-preview') {
          const ids = [...root.querySelectorAll('[data-agent-upload-source]:checked')].map(node => node.dataset.agentUploadSource);
          const payload = {workspace_id:status.workspace_id, expected_version:uploadPanel.expected_version, owner_kind:find('#agentUploadOwnerKind').value, owner_id:find('#agentUploadOwner').value.trim(), stream:find('#agentUploadStream').checked,
            files:uploadPanel.files.filter(item => ids.includes(item.file_id)).map(item => ({file_id:item.file_id, source_revision:item.source_revision})), max_bytes:Number(find('#agentUploadMax').value) * 1048576, duration_seconds:Number(find('#agentUploadDuration').value) * 3600};
          if (find('#agentAttachmentWrite').checked) Object.assign(payload, {attachment_write:true, minimum_confirmation_mode:find('#agentAttachmentConfirmation').value});
          const preview = await request(`clients/${clientId}/upload-policy/preview`, {method:'POST', body:JSON.stringify(payload)});
          if (valid(version) && uploadPanel === panel) { uploadPreview = preview; paint(); }
        } else if (name === 'upload-confirm' && uploadPreview) {
          const preview = uploadPreview;
          if (!await confirm({title:'明确批准这个暂存策略？', message:`${preview.client_name} → ${preview.owner.title}`, detail:JSON.stringify({policy:preview.policy, sources:preview.sources, disclosure:preview.disclosure}, null, 2), confirmText:'批准暂存策略'})) return;
          if (!valid(version) || uploadPreview !== preview) return;
          const payload = {workspace_id:status.workspace_id, expected_version:preview.expected_version, preview_id:preview.preview_id, preview_digest:preview.preview_digest, request_id:id(), approved:true};
          rememberUpload({client_id:clientId, request_id:payload.request_id}); busy = true; paint();
          await request(`clients/${clientId}/upload-policy/confirm`, {method:'POST', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberUpload(null); uploadPreview = null; busy = false; await load(); await uploadAction('upload-policy', clientId);
        } else if (name === 'upload-resolve' && uploadPending) {
          const result = await request(`operations/${encodeURIComponent(uploadPending.request_id)}`);
          if (!valid(version)) return;
          if (['completed', 'abandoned'].includes(result.state)) { rememberUpload(null); uploadPreview = null; await load(); await uploadAction('upload-policy', clientId); }
          else message('原策略操作需要恢复，请保留日志按维护说明核查。', true);
        } else if (name === 'upload-revoke') {
          if (!await confirm({title:'撤销此客户端暂存策略？', message:'旧会话不能再发布ready或用于后续正式消费，已暂存字节仍按安全清理规则保留。', confirmText:'撤销暂存策略', danger:true})) return;
          if (!valid(version) || uploadPanel !== panel) return;
          const payload = {workspace_id:status.workspace_id, expected_version:uploadPanel.expected_version, request_id:id()};
          rememberUpload({client_id:clientId, request_id:payload.request_id});
          await request(`clients/${clientId}/upload-policy`, {method:'DELETE', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberUpload(null); uploadPreview = null; await load(); await uploadAction('upload-policy', clientId);
        } else if (['upload-report', 'upload-recover', 'upload-cleanup'].includes(name)) {
          if (name === 'upload-cleanup' && !await confirm({title:'清理过期或已消费暂存？', message:'处理已知过期未绑定暂存，以及正式回执已持久完成的已消费源暂存；在途、未完成消费和未知证据受保护。未知对象和第三方字节保留核查；删除未完成不释放预算。此操作覆盖当前空间所有客户端。', confirmText:'安全清理过期暂存'})) return;
          const result = await request('uploads/maintenance', name === 'upload-report' ? {} : {method:'POST', body:JSON.stringify({workspace_id:status.workspace_id, cleanup:name === 'upload-cleanup'})});
          if (valid(version) && uploadPanel === panel) { uploadPanel.sessions = result.items; paint(); }
        }
      } catch (error) {
        if (valid(version)) { if (name === 'upload-resolve' && error.status === 404) { rememberUpload(null); uploadPreview = null; } busy = false; paint(); message(`${errorText(error)}${uploadPending ? '；请查询原操作。' : ''}`, true); }
      }
    }

    function deletePanelHtml() {
      const options = [
        ...deletePanel.projects.map(item => ({resource:{type:'project', id:item.id}, label:`项目内条目及关联图：${item.name}（${item.id}）`})),
        ...deletePanel.document_categories.map(name => ({resource:{type:'document_category', name}, label:`知识库分类：${name}`})),
        ...deletePanel.concept_map_categories.map(name => ({resource:{type:'concept_map_category', name}, label:`独立概念图分类：${name}`})),
        ...deletePanel.items.map(item => ({resource:item.type === 'concept_map' ? {type:'concept_map', id:item.id} : {type:'item', kind:item.type, id:item.id}, label:`指定${kindNames[item.type] || item.type}：${item.title}（${item.id}）`})),
      ];
      return `<section class="settings-card agent-setup" id="agentDeleteGrantsPanel"><h2>删除授权 · ${esc(deletePanel.name)}</h2><p class="agent-error">独立新鲜授权；旧休眠items.delete不会生效。只允许移入回收站，每次仍须完整影响预览后本机网页批准，不增加读取权限或条目类型。仅Windows本机固定NTFS。</p><fieldset class="agent-scope"><legend>待批准删除范围</legend><label>具体资源<select id="agentDeleteGrantResource">${options.map(item => `<option value="${esc(JSON.stringify(item.resource))}">${esc(item.label)}</option>`).join('')}</select></label>${button('delete-add', '加入待批准范围')}<ol>${deletePanel.draft.grants.map((grant, index) => `<li><p>${esc(grantSummary(grant))}</p>${button('delete-remove', '移除此项', `data-grant-index="${index}"`)}</li>`).join('') || '<li>尚未选择范围。</li>'}</ol>${button('delete-preview', '查看完整删除授权预览')}</fieldset>${deletePreview ? `<div id="agentDeleteGrantPreview"><h3>完整删除授权预览</h3><p>${esc(deletePreview.client_name)} · ${esc(deletePreview.disclosure)}</p><pre>${esc(JSON.stringify(deletePreview, null, 2))}</pre>${button('delete-confirm', '明确批准此删除授权')}${button('delete-cancel-preview', '取消预览')}</div>` : ''}${deletePending ? `<p>原删除授权操作待查询：${esc(deletePending.request_id)}</p>${button('delete-resolve', '查询原删除授权结果')}` : ''}<div class="settings-actions">${button('delete-revoke', '撤销全部删除授权')}${button('delete-close', '关闭删除授权')}</div></section>`;
    }
    function projectCreationHtml() {
      if (projectCreation?.workflow || projectCreationPending?.workflow) return workflowGrantHtml();
      if (projectCreation?.category || projectCreationPending?.category) return categoryGrantHtml();
      if (projectCreation?.deletion || projectCreationPending?.deletion) return projectDeletionHtml();
      const client = catalog.items.find(item => item.client_id === projectCreation?.client_id);
      return `<section class="settings-card agent-setup" id="agentProjectCreationPanel"><h2>项目创建授权${client ? ' · ' + esc(client.name) : ''}</h2><p>本机批准此授权后，客户端可以提交新建项目提案。已授权全部项目的客户端可按原权限访问新项目；使用指定范围的客户端可在项目创建后单独获批访问。</p>${projectCreation ? `<p>当前：${projectCreation.grant.enabled ? '已启用' : '未启用'}</p>${button('project-creation-preview', '查看完整项目创建授权预览')}${projectCreation.grant.enabled ? button('project-creation-revoke','撤销项目创建授权') : ''}` : ''}${projectCreationPreview ? `<h3>完整项目创建授权预览</h3><p>${esc(projectCreationPreview.disclosure)}</p><pre id="agentProjectCreationFull">${esc(JSON.stringify(projectCreationPreview,null,2))}</pre>${button('project-creation-confirm','明确批准项目创建授权')}${button('project-creation-cancel','取消预览')}` : ''}${projectCreationPending ? button('project-creation-resolve','查询原项目创建授权结果') : button('project-creation-close','关闭项目创建授权')}</section>`;
    }
    function categoryGrantHtml() {
      const panel = projectCreation;
      const preview = projectCreationPreview;
      const choice = panel?.selection || {};
      const options = (values, selected) => Object.entries(values).map(([value, label]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
      return `<section class="settings-card agent-setup" id="agentCategoryGrantPanel"><h2>分类变更授权</h2><p>每次授予一个具体分类操作。变更仍须完整预览与本机独立批准。</p>${panel ? `<fieldset class="agent-scope"><legend>具体分类</legend><label>分类体系<select id="agentCategoryFamily">${options({document_category:'知识库', concept_map_category:'概念图', project_attachment_category:'项目独立附件'}, choice.family)}</select></label><label>项目（仅独立附件）<select id="agentCategoryProject"><option value="">请选择</option>${options(Object.fromEntries(panel.projects.map(item => [item.id, item.name])), choice.project_id)}</select></label><label>精确分类名称<input id="agentCategoryName" value="${esc(choice.name || '')}"></label><label>操作<select id="agentCategoryOperation">${options({create:'新建指定空缺名称', rename:'重命名', delete:'删除分类', reorder:'调整顺序'}, choice.operation)}</select></label>${button('project-creation-preview','查看完整分类授权预览')}</fieldset>${panel.grants.grants.length ? `<pre>${esc(JSON.stringify(panel.grants, null, 2))}</pre>${button('project-creation-revoke', '撤销全部分类变更授权')}` : ''}` : ''}${preview ? `<h3>完整分类授权预览</h3><pre id="agentProjectCreationFull">${esc(JSON.stringify(preview, null, 2))}</pre>${button('project-creation-confirm','明确批准分类授权')}${button('project-creation-cancel','取消预览')}` : ''}${projectCreationPending ? button('project-creation-resolve','查询原分类授权结果') : button('project-creation-close','关闭分类授权')}</section>`;
    }
    function projectDeletionHtml() {
      const panel = projectCreation;
      const preview = projectCreationPreview;
      const assets = panel?.assets || [];
      const projects = panel?.projects || [];
      const editor = panel && `<fieldset class="agent-scope"><legend>具体项目和独立附件</legend><label>项目<select id="agentProjectDeleteProject">${projects.map(project => `<option value="${esc(project.id)}" ${project.id === (panel.choice || panel.projectId) ? 'selected' : ''}>${esc(project.name)}（${esc(project.id)}）</option>`).join('')}</select></label>${button('project-creation-assets', '读取独立附件清单', projects.length ? '' : 'disabled')}${panel.projectId ? `<p>请明确勾选允许随项目移动的每个独立附件。</p>${assets.map(asset => `<label><input type="checkbox" data-project-delete-asset value="${esc(asset.id)}" ${panel.assetIds.includes(asset.id) ? 'checked' : ''}> ${esc(asset.name)} · ${esc(asset.id)} · ${esc(asset.size)} 字节</label>`).join('') || '<p>该项目没有独立附件。</p>'}${button('project-creation-preview', '查看完整项目级联授权预览')}` : ''}</fieldset>`;
      return `<section class="settings-card agent-setup" id="agentProjectDeletionPanel"><h2>项目级联删除授权</h2><p>按具体项目及逐个独立附件授权。子记录另需现有读、删权，每次移动均需本机完整预览和独立批准。</p>${editor || ''}${panel?.grants.grants.length ? `<p>现有级联范围</p><pre>${esc(JSON.stringify(panel.grants, null, 2))}</pre>${button('project-creation-revoke', '撤销全部项目级联授权')}` : ''}${preview ? `<h3>完整项目级联授权预览</h3><p>${esc(preview.disclosure)}</p><pre id="agentProjectCreationFull">${esc(JSON.stringify(preview, null, 2))}</pre>${button('project-creation-confirm', '明确批准此项目级联授权')}${button('project-creation-cancel', '取消预览')}` : ''}${projectCreationPending ? button('project-creation-resolve', '查询原项目级联授权结果') : button('project-creation-close', '关闭项目级联授权')}</section>`;
    }
    function workflowGrantHtml() {
      const panel = projectCreation, preview = projectCreationPreview;
      const choice = panel?.selection || {};
      const choices = (items, selected) => items.map(({id,name}) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
      const ops = {create:'新建模板',copy:'复制模板',rename:'重命名模板',add_status:'新增状态',rename_status:'重命名状态',
        delete_status:'删除状态',reorder:'调整状态顺序',switch:'切换项目工作流'};
      const operations = choices(Object.entries(ops).map(([id,name]) => ({id,name})), choice.operation);
      const editor = panel ? `<fieldset class="agent-scope"><legend>工作流许可范围</legend>
        <label>操作<select id="agentWorkflowOperation">${operations}</select></label>
        <label>源模板（新建和切换时由服务核验）<select id="agentWorkflowTemplate"><option value="">请选择</option>${choices(panel.templates,choice.template_id)}</select></label>
        <label>精确新名称（新建或复制）<input id="agentWorkflowName" value="${esc(choice.name || '')}"></label>
        <label>记录类型（状态操作）<select id="agentWorkflowKind">${choices([{id:'issue',name:'问题'},{id:'todo',name:'待办'}],choice.record_type)}</select></label>
        <label>具体项目（切换）<select id="agentWorkflowProject"><option value="">请选择</option>${choices(panel.projects,choice.project_id)}</select></label>
        <label>目标模板（切换）<select id="agentWorkflowTarget"><option value="">请选择</option>${choices(panel.templates,choice.target_template_id)}</select></label>
        ${button('project-creation-preview','查看完整工作流授权预览')}</fieldset>` : '';
      return `<section class="settings-card agent-setup" id="agentWorkflowGrantPanel"><h2>工作流变更授权</h2><p>状态许可覆盖同一模板和类型的当前及以后合法状态。每次变更仍需完整预览和本机独立批准。</p>${editor}${panel?.grants.grants.length ? `<pre>${esc(JSON.stringify(panel.grants,null,2))}</pre>${button('project-creation-revoke','撤销全部工作流授权')}` : ''}${preview ? `<h3>完整工作流授权预览</h3><p>${esc(preview.disclosure)}</p><pre id="agentProjectCreationFull">${esc(JSON.stringify(preview,null,2))}</pre>${button('project-creation-confirm','明确批准工作流授权')}${button('project-creation-cancel','取消预览')}` : ''}${projectCreationPending ? button('project-creation-resolve','查询原工作流授权结果') : button('project-creation-close','关闭工作流授权')}</section>`;
    }
    function workflowGrantSelection() {
      const operation = find('#agentWorkflowOperation').value;
      if (operation === 'switch') return {operation, project_id:find('#agentWorkflowProject').value, target_template_id:find('#agentWorkflowTarget').value};
      const choice = {operation};
      if (operation !== 'create') choice.template_id = find('#agentWorkflowTemplate').value;
      if (['create','copy'].includes(operation)) choice.name = find('#agentWorkflowName').value.trim();
      if (['add_status','rename_status','delete_status','reorder'].includes(operation)) choice.record_type = find('#agentWorkflowKind').value;
      return choice;
    }
    async function projectCreationAction(name, key) {
      if (name === 'project-creation-close' || name === 'project-creation-cancel') {
        if (projectCreationPending) return;
        projectCreationPreview = null;
        if (name === 'project-creation-close') projectCreation = null;
        paint(); return;
      }
      const clientId = key || projectCreation?.client_id || projectCreationPending?.client_id;
      const opening = ['project-creation-open', 'project-creation-delete', 'project-creation-category','project-creation-workflow'].includes(name);
      const category = opening ? name === 'project-creation-category' : Boolean(projectCreation?.category || projectCreationPending?.category);
      const deletion = opening ? name === 'project-creation-delete' : Boolean(projectCreation?.deletion || projectCreationPending?.deletion);
      const workflow = opening ? name === 'project-creation-workflow' : Boolean(projectCreation?.workflow || projectCreationPending?.workflow);
      const grantLabel = workflow ? '工作流变更授权' : category ? '分类变更授权' : deletion ? '项目级联删除授权' : '项目创建授权';
      const route = `clients/${encodeURIComponent(clientId)}/${workflow ? 'workflow-writes' : category ? 'category-writes' : deletion ? 'project-deletions' : 'project-creation'}`;
      const openAction = workflow ? 'project-creation-workflow' : category ? 'project-creation-category' : deletion ? 'project-creation-delete' : 'project-creation-open';
      const version = epoch;
      const panel = projectCreation, preview = projectCreationPreview;
      const confirmGrant = name === 'project-creation-confirm';
      const revokeGrant = name === 'project-creation-revoke';
      if (confirmGrant || revokeGrant) {
        if (confirmGrant && (!preview || find('#agentProjectCreationFull')?.textContent !== JSON.stringify(preview,null,2))) return;
        projectCreationConfirming = true;
        let approved;
        try { approved = await confirm({title:`${confirmGrant ? '明确批准' : '撤销'}${grantLabel}？`,
          message:catalog.items.find(item => item.client_id === clientId)?.name || clientId,
          detail:confirmGrant ? preview.disclosure : '后续应用会重新校验项目授权。',
          confirmText:`${confirmGrant ? '批准' : '撤销'}${grantLabel}`, danger:deletion || revokeGrant}); }
        finally { projectCreationConfirming = false; }
        if (!approved || !valid(version) || projectCreation !== panel || projectCreationPreview !== preview) return;
      }
      const projectId = deletion ? find('#agentProjectDeleteProject')?.value : null;
      const assetIds = deletion && name === 'project-creation-preview' ? [...root.querySelectorAll('[data-project-delete-asset]:checked')].map(node => node.value) : [];
      if (category && name === 'project-creation-preview') {
        const family = find('#agentCategoryFamily').value;
        panel.selection = {family, name:find('#agentCategoryName').value.trim(), operation:find('#agentCategoryOperation').value,
          project_id:family === 'project_attachment_category' ? find('#agentCategoryProject').value : null};
      }
      if (workflow && name === 'project-creation-preview') panel.selection = workflowGrantSelection();
      busy = true; paint();
      try {
        if (opening) {
          const value = await request(route);
          if (!valid(version)) return;
          projectCreation = workflow ? {...value, workflow:true} : category ? {...value, category:true} : deletion ? {...value, deletion:true, assetIds:[]} : value; projectCreationPreview = null;
        } else if (name === 'project-creation-preview' || name === 'project-creation-assets') {
          if (deletion && (!projectId || name === 'project-creation-preview' && panel.projectId !== projectId)) throw new Error('请先读取所选项目的独立附件清单');
          const selection = category || workflow ? {selection:panel.selection} : deletion ? {project_id:projectId, asset_ids:assetIds} : {};
          const value = await request(route + '/preview', {method:'POST',body:JSON.stringify({workspace_id:status.workspace_id,expected_version:panel.expected_version,...selection})});
          if (!valid(version) || panel !== projectCreation) return;
          if (deletion) projectCreation = {...panel, projectId, choice:projectId, assetIds, assets:[...value.selection.selected_assets, ...value.selection.unselected_assets]};
          projectCreationPreview = name === 'project-creation-preview' ? value : null;
        } else if (confirmGrant || revokeGrant) {
          const payload = {workspace_id:status.workspace_id,expected_version:panel.expected_version,request_id:id()};
          if (confirmGrant) Object.assign(payload,{preview_id:preview.preview_id,preview_digest:preview.preview_digest,approved:true});
          rememberProjectCreation({client_id:clientId,request_id:payload.request_id,...(workflow ? {workflow:true} : category ? {category:true} : deletion ? {deletion:true} : {})});
          const result = await request(route + (confirmGrant ? '/confirm' : ''), {method:confirmGrant ? 'POST' : 'DELETE',body:JSON.stringify(payload)});
          if (!valid(version)) return;
          if (result.client_id !== clientId) throw new Error('原授权回执客户端不一致');
          rememberProjectCreation(null); projectCreationPreview = null; busy = false;
          if (await load({preserveDraft:true})) await projectCreationAction(openAction,clientId);
          return;
        } else if (name === 'project-creation-resolve' && projectCreationPending) {
          const result = await request(`operations/${encodeURIComponent(projectCreationPending.request_id)}`);
          if (!valid(version)) return;
          if (['completed','abandoned'].includes(result.state) && result.client_id === clientId) {
            rememberProjectCreation(null); projectCreationPreview = null; busy = false;
            if (await load({preserveDraft:true})) await projectCreationAction(openAction,clientId);
            return;
          }
          busy = false; paint(); message(`原${grantLabel}需要恢复核查。`,true); return;
        }
        if (valid(version)) { busy = false; paint(); }
      } catch (error) {
        if (!valid(version)) return;
        if ((name === 'project-creation-resolve' && error.status === 404) || ((confirmGrant || revokeGrant) && error.status && error.status < 500)) rememberProjectCreation(null);
        busy = false; projectCreationPreview = null; paint(); message(errorText(error),true);
      }
    }

    async function deleteAction(name, key, index) {
      const version = epoch, panel = deletePanel;
      if (pending || registrationPending || filePending || uploadPending || graphPending) { message('请先查询尚未确定的原操作。', true); return; }
      if (name === 'delete-close') { if (!deletePending) { deleteRequest += 1; deletePanel = null; deletePreview = null; paint(); } return; }
      if (name === 'delete-cancel-preview') { deletePreview = null; paint(); return; }
      const clientId = name === 'delete-grants' ? key : deletePanel?.client_id;
      if (!clientId) return;
      if (deletePending && !['delete-grants', 'delete-resolve'].includes(name)) { message('请先查询原删除授权操作。', true); return; }
      try {
        if (name === 'delete-grants') {
          if (deletePending && deletePending.client_id !== clientId) { message('请先查询原客户端的删除授权操作。', true); return; }
          const generation = ++deleteRequest;
          deletePanel = null; deletePreview = null; paint();
          const value = await request(`clients/${clientId}/deletions`);
          if (!valid(version) || generation !== deleteRequest) return;
          deletePanel = {...value, draft:structuredClone(value.grants), name:catalog.items.find(item => item.client_id === clientId)?.name || clientId}; paint();
        } else if (name === 'delete-add') {
          const value = find('#agentDeleteGrantResource')?.value;
          if (!value) { message('请先建立具体资源。', true); return; }
          const grant = {capability:'items.delete', operations:['delete'], resources:[JSON.parse(value)], minimum_confirmation_mode:'local_web'};
          if (!deletePanel.draft.grants.some(old => JSON.stringify(old) === JSON.stringify(grant))) deletePanel.draft.grants.push(grant);
          deletePreview = null; paint();
        } else if (name === 'delete-remove') {
          deletePanel.draft.grants.splice(Number(index), 1); deletePreview = null; paint();
        } else if (name === 'delete-preview') {
          deletePreview = null; find('#agentDeleteGrantPreview')?.remove();
          const candidate = JSON.stringify(deletePanel.draft);
          const value = await request(`clients/${clientId}/deletions/preview`, {method:'POST', body:JSON.stringify({workspace_id:status.workspace_id, expected_version:deletePanel.expected_version, grants:deletePanel.draft})});
          if (valid(version) && deletePanel === panel && JSON.stringify(deletePanel.draft) === candidate) { deletePreview = value; paint(); }
        } else if (name === 'delete-confirm' && deletePreview) {
          const preview = deletePreview;
          if (!await confirm({title:'明确批准此完整删除授权？', message:preview.client_name, detail:JSON.stringify(preview, null, 2), confirmText:'批准删除授权', danger:true})) return;
          if (!valid(version) || deletePanel !== panel || deletePreview !== preview) return;
          const payload = {workspace_id:status.workspace_id, expected_version:preview.expected_version, preview_id:preview.preview_id, preview_digest:preview.preview_digest, request_id:id(), approved:true};
          rememberDelete({client_id:clientId, request_id:payload.request_id}); busy = true; paint();
          await request(`clients/${clientId}/deletions/confirm`, {method:'POST', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberDelete(null); deletePreview = null; busy = false; await load(); await deleteAction('delete-grants', clientId);
        } else if (name === 'delete-resolve' && deletePending) {
          const result = await request(`operations/${encodeURIComponent(deletePending.request_id)}`);
          if (!valid(version)) return;
          if (['completed', 'abandoned'].includes(result.state)) { rememberDelete(null); deletePreview = null; await load(); await deleteAction('delete-grants', clientId); }
          else message('原删除授权操作需要恢复，请保留日志核查。', true);
        } else if (name === 'delete-revoke') {
          if (!await confirm({title:'撤销全部删除授权？', message:'后续删除提案将按收窄后的权限校验，已入回收站条目保留。', confirmText:'撤销删除授权', danger:true})) return;
          if (!valid(version) || deletePanel !== panel) return;
          const payload = {workspace_id:status.workspace_id, expected_version:deletePanel.expected_version, request_id:id()};
          rememberDelete({client_id:clientId, request_id:payload.request_id}); busy = true; paint();
          await request(`clients/${clientId}/deletions`, {method:'DELETE', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberDelete(null); deletePreview = null; busy = false; await load(); await deleteAction('delete-grants', clientId);
        }
      } catch (error) {
        if (valid(version)) { if (name === 'delete-resolve' && error.status === 404) rememberDelete(null); deletePreview = null; busy = false; paint(); message(`${errorText(error)}${deletePending ? '；请查询原操作。' : ''}`, true); }
      }
    }

    function graphPanelHtml() {
      const grants = graphPanel.draft.grants;
      const resourceOptions = [
        ...graphPanel.projects.map(item => ({resource:{type:'project', id:item.id}, label:`项目图：${item.name}（${item.id}）`})),
        ...graphPanel.categories.map(name => ({resource:{type:'concept_map_category', name}, label:`独立图分类：${name}`})),
        ...graphPanel.maps.map(item => ({resource:{type:'concept_map', id:item.id}, label:`指定图：${item.title}（${item.id}）`})),
      ];
      const preview = graphPreview;
      return `<section class="settings-card agent-setup" id="agentGraphGrantsPanel"><h2>概念图授权 · ${esc(graphPanel.name)}</h2><p>单独明确授权，替代全部现有图权限。旧休眠图配置不会生效。项目范围仅含关联图，分类范围仅含独立图；两者包括以后加入的图。指定图不能新建或改变归属。项目正文、删除、项目及分类创建不在范围内。</p><fieldset class="agent-scope" id="agentGraphGrantEditor"><legend>待批准图范围</legend><label>具体资源<select id="agentGraphGrantResource">${resourceOptions.map(item => `<option value="${esc(JSON.stringify(item.resource))}">${esc(item.label)}</option>`).join('')}</select></label><label>操作<select id="agentGraphGrantOperation"><option value="read">仅读取</option><option value="update">读取并更新已有图</option><option value="create-update">读取、新建及更新（项目或独立图分类）</option></select></label><label>预览模式写入最低确认方式<select id="agentGraphGrantMode"><option value="agent_attested">对话内完整预览后确认</option><option value="local_web">本机网页独立批准</option></select></label>${button('graph-add', '加入待批准范围')}<ol>${grants.map((grant, index) => `<li><p>${esc(grantSummary(grant))}</p>${button('graph-remove', '移除此项', `data-grant-index="${index}"`)}</li>`).join('') || '<li>尚未选择范围。</li>'}</ol><p>写入必须同时满足读取、提案、提交及资源交集；新建/更新默认直接执行；显式预览模式（review）采用客户端与匹配图授权中最严格的确认方式。分类移除或重命名先撤去原分类授权；后续失败不恢复，也不会扩大到未分类。</p>${button('graph-preview', '查看完整授权预览')}</fieldset>${preview ? `<div id="agentGraphGrantPreview"><h3>完整图授权预览</h3><p>客户端：${esc(preview.client_name)}（${esc(preview.client_id)}）</p><p>基本权限：${esc(permissionName(preview.scopes))}；客户端预览模式及旧提案最低确认：${preview.minimum_confirmation_mode === 'local_web' ? '本机网页独立批准' : '对话内确认'}</p>${preview.grants.grants.map(grant => `<p>${esc(grantSummary(grant))}</p>`).join('')}${preview.resources.map(item => `<article><h4>${esc(resourceNames[item.resource.type])}：${esc(item.label)}</h4><p>当前 ${item.count} 张图；资源版本 ${esc(item.revision)}</p><ul>${item.maps.map(map => `<li>${esc(map.title)} · ${esc(map.id)} · 项目 ${esc(map.project_id || '无')} · 分类 ${esc(map.category)} · ${esc(map.revision)}</li>`).join('') || '<li>当前无图；范围内以后新增的图也适用。</li>'}</ul></article>`).join('')}<p>${esc(preview.disclosure)}</p><p>完整字段和版本依据：</p><pre>${esc(JSON.stringify(preview, null, 2))}</pre>${button('graph-confirm', '明确批准此图授权')}${button('graph-cancel-preview', '取消预览')}</div>` : ''}${graphPending ? `<p>原图授权操作待查询：${esc(graphPending.request_id)}</p>${button('graph-resolve', '查询原图授权结果')}` : ''}<div class="settings-actions">${button('graph-revoke', '撤销全部图授权')}${button('graph-close', '关闭图授权')}</div></section>`;
    }

    async function graphAction(name, key, index) {
      const version = epoch;
      const panel = graphPanel;
      if (name === 'graph-close') { if (!graphPending) { graphRequest += 1; graphPanel = null; graphPreview = null; paint(); } return; }
      if (name === 'graph-cancel-preview') { graphPreview = null; paint(); return; }
      const clientId = name === 'graph-grants' ? key : graphPanel?.client_id;
      if (!clientId) return;
      if (graphPending && !['graph-grants', 'graph-resolve'].includes(name)) { message('请先查询原图授权操作。', true); return; }
      try {
        if (name === 'graph-grants') {
          if (graphPending && graphPending.client_id !== clientId) { message('请先查询原客户端的图授权操作。', true); return; }
          const generation = ++graphRequest;
          graphPanel = null; graphPreview = null; paint();
          const value = await request(`clients/${clientId}/concept-maps`);
          if (!valid(version) || generation !== graphRequest) return;
          graphPanel = {...value, draft:structuredClone(value.grants), name:catalog.items.find(item => item.client_id === clientId)?.name || clientId};
          paint();
        } else if (name === 'graph-add') {
          const value = find('#agentGraphGrantResource')?.value;
          if (!value) { message('请先建立具体项目或概念图分类。', true); return; }
          const resource = JSON.parse(value);
          const operation = find('#agentGraphGrantOperation').value;
          if (resource.type === 'concept_map' && operation === 'create-update') { message('指定图不能授予创建，请选择项目或独立图分类。', true); return; }
          const read = {capability:'concept_maps.read', operations:['read'], resources:[resource], minimum_confirmation_mode:'agent_attested'};
          const additions = [read];
          if (operation !== 'read') additions.push({capability:'concept_maps.write', operations:operation === 'update' ? ['update'] : ['create', 'update'], resources:[resource], minimum_confirmation_mode:find('#agentGraphGrantMode').value});
          additions.forEach(grant => { if (!graphPanel.draft.grants.some(old => JSON.stringify(old) === JSON.stringify(grant))) graphPanel.draft.grants.push(grant); });
          graphPreview = null; paint();
        } else if (name === 'graph-remove') {
          graphPanel.draft.grants.splice(Number(index), 1); graphPreview = null; paint();
        } else if (name === 'graph-preview') {
          graphPreview = null; find('#agentGraphGrantPreview')?.remove();
          const candidate = JSON.stringify(graphPanel.draft);
          const preview = await request(`clients/${clientId}/concept-maps/preview`, {method:'POST', body:JSON.stringify({workspace_id:status.workspace_id, expected_version:graphPanel.expected_version, grants:graphPanel.draft})});
          if (valid(version) && graphPanel === panel && JSON.stringify(graphPanel.draft) === candidate) { graphPreview = preview; paint(); }
        } else if (name === 'graph-confirm' && graphPreview) {
          const preview = graphPreview;
          if (!await confirm({title:'明确批准此完整图授权？', message:preview.client_name, detail:JSON.stringify(preview, null, 2), confirmText:'批准图授权'})) return;
          if (!valid(version) || graphPanel !== panel || graphPreview !== preview) return;
          const payload = {workspace_id:status.workspace_id, expected_version:preview.expected_version, preview_id:preview.preview_id, preview_digest:preview.preview_digest, request_id:id(), approved:true};
          rememberGraph({client_id:clientId, request_id:payload.request_id}); busy = true; paint();
          await request(`clients/${clientId}/concept-maps/confirm`, {method:'POST', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberGraph(null); graphPreview = null; busy = false; await load(); await graphAction('graph-grants', clientId);
        } else if (name === 'graph-resolve' && graphPending) {
          const result = await request(`operations/${encodeURIComponent(graphPending.request_id)}`);
          if (!valid(version)) return;
          if (['completed', 'abandoned'].includes(result.state)) { rememberGraph(null); graphPreview = null; await load(); await graphAction('graph-grants', clientId); }
          else message('原图授权操作需要恢复，请按维护说明核查并保留日志。', true);
        } else if (name === 'graph-revoke') {
          if (!await confirm({title:'撤销全部图授权？', message:'后续图读取和提交会按收窄后的权限检查，已入库的图保留。', confirmText:'撤销图授权', danger:true})) return;
          if (!valid(version) || graphPanel !== panel) return;
          const payload = {workspace_id:status.workspace_id, expected_version:graphPanel.expected_version, request_id:id()};
          rememberGraph({client_id:clientId, request_id:payload.request_id}); busy = true; paint();
          await request(`clients/${clientId}/concept-maps`, {method:'DELETE', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberGraph(null); graphPreview = null; busy = false; await load(); await graphAction('graph-grants', clientId);
        }
      } catch (error) {
        if (valid(version)) {
          if (name === 'graph-resolve' && error.status === 404) rememberGraph(null);
          graphPreview = null; busy = false; paint(); message(`${errorText(error)}${graphPending ? '；请查询原操作。' : ''}`, true);
        }
      }
    }

    function fileGrantState(item) {
      const client = catalog.items.find(record => record.client_id === files.client_id);
      if (item.status === 'revoked') return '已撤销';
      if (item.expires_at * 1000 <= Date.now()) return '已过期';
      if (!client?.active_file_ids.includes(item.file_id)) return '待重新批准';
      if (!status.enabled || !client.enabled) return '接入暂不可用';
      return '已批准，读取时校验源文件';
    }

    function filePanelHtml() {
      return `<section class="settings-card agent-setup" id="agentFilesPanel"><h2>具体文件授权 · ${esc(files.name)}</h2><p>仅支持Windows固定NTFS卷上的普通文件。确认前只查看文件属性，不读取正文。客户端可能把读取内容发送到外部模型服务；文件不会自动入库。要将文件用于正式附件，请选择附件来源用途，再到“上传附件”办理目标的暂存策略和正式附件许可。</p><label>本机文件绝对路径<input id="agentFilePath" placeholder="输入盘符开头的完整文件路径" maxlength="240"></label><label>用途<select id="agentFilePurpose"><option value="text_read">读取文本</option><option value="attachment_source">仅作为后续附件来源</option></select></label><label>编码<select id="agentFileEncoding">${['auto', 'utf-8', 'utf-16-le', 'utf-16-be', 'ascii', 'gb18030', 'cp1252', 'binary'].map(value => `<option>${value}</option>`).join('')}</select></label><label>最大大小（MiB，默认10，最高100）<input id="agentFileMax" type="number" min="1" max="100" value="10"></label><label>期限（小时，默认1，最长24）<input id="agentFileDuration" type="number" min="1" max="24" value="1"></label>${button('file-preview', '检查文件属性并预览授权')}${filePreview ? filePreviewHtml() : ''}${filePending ? `<p>结果待查询，请勿重复授权。请求编号：${esc(filePending.request_id)}</p>${button('file-resolve', '查询文件授权结果')}` : ''}<p>每段最多读取64KiB原始字节，每段都会重新校验完整文件。5秒截止在读块之间检查，操作系统同步等待可能更长。撤销前已获发布许可的响应可能延后到达，已发送内容不能收回。</p>${files.items.map(item => `<article><p>${esc(item.path)} · ${esc(item.purposes.join(' / '))} · ${fileGrantState(item)} · 到期 ${esc(formatTime(item.expires_at * 1000))}</p><small>${esc(item.file_id)} / ${esc(item.source_revision)}</small>${item.status === 'active' ? button('file-revoke', '撤销文件授权', `data-client-id="${esc(item.file_id)}"`) : ''}</article>`).join('') || '<p>尚无具体文件授权。</p>'}${button('files-close', '关闭文件授权')}</section>`;
    }

    async function fileAction(name, key) {
      const version = epoch;
      if (name === 'files-close') { if (!filePending) { fileRequest += 1; files = null; filePreview = null; paint(); } return; }
      if (name === 'file-cancel') { filePreview = null; paint(); return; }
      const clientId = name === 'files' ? key : files?.client_id;
      if (!clientId) return;
      const client = catalog.items.find(item => item.client_id === clientId);
      try {
        if (name === 'files') {
          if (filePending && filePending.client_id !== clientId) { message('请先查询原客户端的文件授权操作。', true); return; }
          const requestVersion = ++fileRequest;
          files = null; filePreview = null; paint();
          const value = await request(`clients/${clientId}/files`);
          if (!valid(version) || requestVersion !== fileRequest) return;
          files = {...value, client_id:clientId, name:client.name}; filePreview = null; paint();
        } else if (name === 'file-preview' && !filePending) {
          const payload = {workspace_id:status.workspace_id, expected_version:files.expected_version, path:find('#agentFilePath').value, purposes:[find('#agentFilePurpose').value], encoding:find('#agentFileEncoding').value, max_bytes:Number(find('#agentFileMax').value) * 1048576, duration_seconds:Number(find('#agentFileDuration').value) * 3600};
          const value = await request(`clients/${clientId}/files/preview`, {method:'POST', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          filePreview = value; paint();
        } else if (name === 'file-confirm' && filePreview && !filePending) {
          const preview = filePreview;
          if (!await confirm({title:'明确批准读取这个文件？', message:`${preview.client_name}：${preview.path}`, detail:JSON.stringify(preview, null, 2), confirmText:'批准当前文件'})) return;
          if (!valid(version) || preview !== filePreview) return;
          const payload = {workspace_id:status.workspace_id, expected_version:preview.expected_version, preview_id:preview.preview_id, preview_digest:preview.preview_digest, request_id:id(), approved:true};
          rememberFile({request_id:payload.request_id, client_id:clientId}); busy = true; paint();
          await request(`clients/${clientId}/files/confirm`, {method:'POST', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberFile(null); filePreview = null; busy = false;
          await load(); await fileAction('files', clientId);
        } else if (name === 'file-resolve' && filePending) {
          const value = await request(`operations/${encodeURIComponent(filePending.request_id)}`);
          if (!valid(version)) return;
          if (value.state === 'completed' || value.state === 'abandoned') { rememberFile(null); filePreview = null; await load(); await fileAction('files', clientId); }
          else message('文件授权仍需恢复，请按维护说明查询日志。', true);
        } else if (name === 'file-revoke' && !filePending) {
          if (!await confirm({title:'撤销这个文件授权？', message:'后续响应许可将被拒绝，已获许可的数据无法收回。', confirmText:'撤销文件授权', danger:true})) return;
          const payload = {workspace_id:status.workspace_id, expected_version:files.expected_version, request_id:id()};
          rememberFile({request_id:payload.request_id, client_id:clientId});
          await request(`clients/${clientId}/files/${key}`, {method:'DELETE', body:JSON.stringify(payload)});
          if (!valid(version)) return;
          rememberFile(null); filePreview = null; await load(); await fileAction('files', clientId);
        }
      } catch (error) { if (valid(version)) { if (name === 'file-resolve' && error.status === 404) { rememberFile(null); filePreview = null; } busy = false; paint(); message(`${errorText(error)}${filePending ? '；先查询原请求结果。' : ''}`, true); } }
    }

    function paintSetup() {
      const node = find('#agentSetupPanel');
      if (!node) return;
      const terminal = setup.terminal || setup.default_terminal || 'powershell';
      const terminalName = terminal === 'cmd' ? 'CMD（命令提示符）' : 'PowerShell';
      const command = terminal === 'cmd' ? setup.cmd_command : setup.powershell_command;
      node.innerHTML = `<section class="settings-card agent-setup"><h2>接入向导</h2><p>Python ${esc(setup.python_version)} · 桥接脚本${setup.bridge_exists ? '已找到' : '未找到'} · Codex CLI ${setup.codex_executable ? '已找到' : '未在服务环境中找到'}</p>${!setup.origin_matches ? '<p class="agent-error">配置中的服务地址已过期，请先在该客户端点击“更新服务地址”。</p>' : ''}<label>接入方式<select id="agentSetupType"><option value="codex" ${setup.guide !== 'generic' ? 'selected' : ''}>Codex</option><option value="generic" ${setup.guide === 'generic' ? 'selected' : ''}>通用 MCP</option></select></label><label>MCP 登记名称<input id="agentRegistrationName" maxlength="64" value="${esc(setup.registrationName || setup.default_name)}"></label>${registrationHtml()}<details data-agent-manual ${setup.manualOpen || setup.guide === 'generic' ? 'open' : ''}><summary>高级：手工接入（CMD / PowerShell）</summary><div class="agent-setup"><label>执行终端<select id="agentTerminal"><option value="cmd" ${terminal === 'cmd' ? 'selected' : ''}>CMD（命令提示符）</option><option value="powershell" ${terminal === 'powershell' ? 'selected' : ''}>PowerShell</option></select></label><p class="settings-hint">C:\\Users\\…&gt; 通常是 CMD；PS C:\\Users\\…&gt; 是 PowerShell。请与实际终端一致。</p>${!setup.codex_executable ? '<p class="agent-error">未找到 Codex：请安装或从能找到 Codex 的环境重新启动工作台，再打开向导。当前命令仍依赖终端 PATH。</p>' : `<p class="settings-hint">Codex 程序：${esc(setup.codex_executable)}（使用绝对路径，无需修改 PATH）</p>`}<p class="settings-hint">先检查同名登记，避免覆盖另一工作空间；名称可改为 workbench_personal 等。</p>${button('generate', '生成命令')}<label>${terminalName} 登记命令<textarea id="agentSetupCommand" rows="5" readonly spellcheck="false">${esc(command || '')}</textarea></label>${terminal === 'cmd' && setup.cmd_error ? `<p class="agent-error">${esc(setup.cmd_error)}</p>` : ''}${button('copy', '复制命令', !command ? 'disabled' : '')}<details ${setup.guide === 'generic' ? 'open' : ''}><summary>通用 MCP 程序与参数</summary><pre>${esc(JSON.stringify({command:setup.command, args:setup.args}, null, 2))}</pre></details><ol><li>在 ${terminalName} 中执行上方命令，不要复制终端提示符。</li><li>重启 Codex 或开启新聊天。</li><li>要求调用工作台 capabilities、项目和分类，先做只读验证。</li></ol><p class="settings-hint">仅生成或复制命令不会修改 Codex 配置。</p></div></details></section>`;
    }

    function registrationHtml() {
      const result = registrationResult;
      const preview = registration;
      const stateNames = {absent:'将新增登记', identical:'已经是相同登记，无需重复写入', conflict:'同名登记不同，请改名或明确选择替换'};
      const resultNames = {completed:'配置已登记', not_applied:'确认未写入，可重新检查后接入', recovery_required:'配置有外部变更，请核查备份与维护说明'};
      return `<div class="agent-setup"><p>直接接入服务当前用户的 Codex，无需打开终端。</p>${button('registration-preview', '检查并接入本机 Codex', !setup.codex_executable || !setup.origin_matches || !status.enabled ? 'disabled' : '')}${preview ? `<div id="agentRegistrationPreview" class="agent-setup"><p><strong>${esc(stateNames[preview.state])}</strong></p><p>目标配置：${esc(preview.config_path)}</p><p>登记名称：${esc(preview.name)}</p>${preview.existing ? `<p>原登记（敏感值已隐藏）：${esc(preview.existing.transport)}，${preview.existing.argument_count} 个参数；字段：${esc(preview.existing.fields.join('、'))}。替换会移除原项中的其他设置。</p>` : ''}<label>完整新登记<pre>${esc(JSON.stringify(preview.desired, null, 2))}</pre></label>${preview.state === 'conflict' ? '<div class="settings-actions"><label><input id="agentReplaceRegistration" type="checkbox">替换同名登记（写入前保留原配置备份）</label></div>' : ''}${button('registration-confirm', preview.state === 'identical' ? '确认并检查连接' : '确认接入')}${button('registration-cancel', '取消')}</div>` : ''}${result ? `<div id="agentRegistrationResult" role="status"><strong>${esc(resultNames[result.state] || result.state)}</strong><p>${esc(result.config_path)}</p>${result.backup_path ? `<p>原配置备份：${esc(result.backup_path)}</p>` : ''}${result.registered && !result.configuration_unchanged ? '<p class="agent-error">登记后配置已有变化，请重新检查。</p>' : ''}<p>请求编号：${esc(result.request_id)}</p><p>配置登记与连接自检分别显示；当前 Codex 聊天可能仍需重启或开启新聊天才能加载工具。</p></div>` : ''}</div>`;
    }

    async function previewRegistration() {
      const version = epoch;
      const requestVersion = ++setupRequest;
      const name = find('#agentRegistrationName').value;
      const clientId = setup.client_id;
      busy = true;
      setup.registrationName = name;
      registration = null; registrationResult = null;
      paint();
      let failure = '';
      try {
        const value = await request(`clients/${clientId}/registration-preview`, {method:'POST', body:JSON.stringify({workspace_id:status.workspace_id, name})});
        if (valid(version) && requestVersion === setupRequest) registration = value;
      } catch (error) { if (valid(version)) failure = errorText(error); }
      finally { if (valid(version)) { busy = false; paint(); if (failure) message(failure, true); find('#agentRegistrationPreview')?.scrollIntoView({block:'nearest'}); } }
    }

    async function finishRegistration(result, version) {
      rememberRegistration(null);
      registrationResult = result;
      registration = null;
      busy = false;
      paint();
      if (!setup) message(result.registered ? '配置已登记；客户端可能已撤销，请重新核对授权。' : '已查到接入结果，请按维护说明核查私人回执。', !result.registered);
      if (result.registered && result.configuration_unchanged && valid(version)) await action('diagnose', result.client_id);
    }

    async function registerCodex() {
      if (!registration) return;
      if (find('#agentRegistrationName').value !== registration.name) { registration = null; paintSetup(); message('登记名称已变化，请重新检查。', true); return; }
      const replaceExisting = Boolean(find('#agentReplaceRegistration')?.checked);
      if (registration.state === 'conflict' && !replaceExisting) { message('请改名重新检查，或勾选替换同名登记。', true); return; }
      registrationConfirming = true;
      let approved;
      try { approved = await confirm({title:replaceExisting ? '替换同名 Codex 登记？' : '接入本机 Codex？', message:`${registration.name} → ${registration.config_path}`, detail:'将按当前预览写入本机配置并保留备份，然后自动执行只读连接检查。', confirmText:replaceExisting ? '替换并接入' : '接入并检查', danger:replaceExisting}); }
      finally { registrationConfirming = false; }
      if (!approved) return;
      const version = epoch;
      const clientId = registration.client_id;
      const payload = {workspace_id:status.workspace_id, name:registration.name, expected_version:registration.expected_version, replace_existing:replaceExisting, request_id:id()};
      rememberRegistration({request_id:payload.request_id, client_id:clientId});
      busy = true;
      paint();
      try {
        const value = await request(`clients/${clientId}/registration`, {method:'POST', body:JSON.stringify(payload)});
        if (valid(version)) await finishRegistration(value, version);
      } catch (error) {
        if (valid(version)) {
          // Even a 409 may follow a durable prepare. Always query this request first.
          busy = false;
          paint();
          message(`${errorText(error)}；请查询上次接入结果。`, true);
        }
      }
    }

    async function showSetup(clientId, guide = 'codex') {
      const version = epoch;
      const requestVersion = ++setupRequest;
      try {
        const value = await request(`clients/${clientId}/setup`);
        if (!valid(version) || requestVersion !== setupRequest) return;
        setup = {...value, guide};
        registration = null; registrationResult = null;
        paintSetup();
        find('#agentSetupPanel')?.scrollIntoView({block:'nearest'});
      } catch (error) { if (valid(version)) message(errorText(error), true); }
    }

    function paintDiagnostic() {
      const panel = find('#agentDiagnosticsPanel');
      if (!panel || !diagnostic) return;
      const client = catalog.items.find(item => item.client_id === diagnostic.client_id);
      if (client) client.last_diagnostic = {result:diagnostic.result, started_at:diagnostic.started_at};
      const summary = find('#agentLastDiagnostic');
      if (summary && client?.client_id === selectedClientId) summary.textContent = diagnosticResultText(client.last_diagnostic);
      const labels = {service:'服务', authorization:'授权', configuration:'配置', python:'Python 与桥接', codex:'Codex 环境', mcp:'MCP 握手与工具', read:'只读请求'};
      const states = {passed:'通过', failed:'失败', skipped:'未执行', warning:'需核对'};
      panel.innerHTML = `<section class="settings-card agent-diagnostic"><h2>连接检查 · ${diagnostic.state === 'running' ? '检查中…' : '检查完成'}</h2><p class="settings-hint">本机自检不会写入业务内容；握手成功不表示当前 Codex 聊天已加载工具。</p><p>开始时间：${esc(new Date(diagnostic.started_at).toLocaleString())}</p><ol>${diagnostic.steps.map(step => `<li><strong>${esc(labels[step.name] || step.name)}：${esc(states[step.state] || step.state)}</strong><p>${esc(step.message)}</p><small>${esc(new Date(step.checked_at).toLocaleString())}</small></li>`).join('') || '<li>正在运行有超时限制的环境与桥接检查…</li>'}</ol><p id="agentDiagnosticPolling" role="status"></p></section>`;
    }

    async function pollDiagnostic(operationId, version, attempt = 0) {
      if (!valid(version)) return;
      try {
        const result = await request(`diagnostics/${operationId}`);
        if (!valid(version)) return;
        diagnostic = result;
        paintDiagnostic();
        if (result.state === 'running' && attempt < 60) pollTimer = global.setTimeout(() => pollDiagnostic(operationId, version, attempt + 1), 300);
        else if (result.state === 'running') find('#agentDiagnosticPolling').textContent = '检查仍在运行，请稍后再次点击检查连接查询。';
      } catch (error) {
        if (valid(version)) {
          const node = find('#agentDiagnosticPolling');
          if (node) node.textContent = `${errorText(error)}；可重新发起检查。`;
        }
      }
    }

    async function action(name, clientId, grantIndex) {
      if (busy || registrationConfirming) return;
      if (projectCreationConfirming) return;
      if (name === 'select-client' || name === 'back-to-clients') {
        if (isBusy()) { message('请先查询原管理操作的结果。', true); return; }
        if (!await canReplaceForm()) return;
        if (name === 'select-client' && !catalog.items.some(item => item.client_id === clientId)) return;
        if (name === 'back-to-clients' || selectedClientId !== clientId) {
          epoch += 1;
          global.clearTimeout(pollTimer);
          draft = null; original = ''; setup = null; diagnostic = null;
          registration = null; registrationResult = null;
          files = null; filePreview = null;
          uploadPanel = null; uploadPreview = null;
          graphPanel = null; graphPreview = null;
          deletePanel = null; deletePreview = null;
          projectCreation = null; projectCreationPreview = null;
        }
        showClientDetail = name === 'select-client';
        if (showClientDetail) selectedClientId = clientId;
        paint();
        find(showClientDetail ? '#agentClientDetailTitle' : '[data-agent-action="select-client"][aria-current]')?.focus();
        return;
      }
      if (projectCreationPending && !['project-creation-resolve','refresh'].includes(name)) { message('请先查询原项目创建授权操作。',true); return; }
      if (name.startsWith('project-creation-')) {
        if (deletePending || graphPending || uploadPending || filePending || registrationPending || pending) { message('请先查询其他未确认的管理操作。',true); return; }
        return projectCreationAction(name,clientId);
      }
      if (deletePending && !['delete-grants', 'delete-resolve', 'refresh'].includes(name)) { message('请先查询原删除授权操作。', true); return; }
      if (name.startsWith('delete-')) return deleteAction(name, clientId, grantIndex);
      if (graphPending && !['graph-grants', 'graph-resolve', 'refresh'].includes(name)) { message('请先查询原概念图授权操作。', true); return; }
      if (name.startsWith('graph-')) return graphAction(name, clientId, grantIndex);
      if (name.startsWith('upload-')) return uploadAction(name, clientId);
      if (uploadPending && name !== 'refresh') { message('请先查询原暂存授权操作。', true); return; }
      if (name === 'files' || name.startsWith('file-') || name === 'files-close') return fileAction(name, clientId);
      if (filePending && name !== 'refresh') { message('请先查询文件授权原请求结果。', true); return; }
      if (name === 'new-file') {
        return openForm(null, {fileOnly:true});
      }
      if (name === 'remove-grant' && draft) {
        draft.grants.splice(Number(grantIndex), 1); paint(); return;
      }
      if (name === 'add-grant' && draft) {
        const capability = find('#agentGrantCapability').value;
        const type = find('#agentGrantResource').value;
        const resource = {type};
        if (type !== 'workspace') resource[type.includes('category') ? 'name' : 'id'] = find('#agentGrantValue').value.trim();
        if (type === 'item') resource.kind = find('#agentGrantKind').value;
        if (type === 'project_attachment_category') resource.project_id = find('#agentGrantProject').value.trim();
        const operations = [...root.querySelectorAll('[data-grant-operation]:checked')].map(node => node.dataset.grantOperation);
        if (!operations.length || Object.values(resource).some(value => !value)) { message('请选择操作并填写明确资源。', true); return; }
        const mode = find('#agentGrantMode').value;
        if (['items.delete', 'projects.create', 'projects.delete', 'categories.write', 'workflows.write'].includes(capability) && mode !== 'local_web') { message('该能力必须在本机网页独立批准。', true); return; }
        draft.grants.push({capability, operations, resources:[resource], minimum_confirmation_mode:mode});
        paint(); return;
      }
      if (name === 'registration-resolve' && registrationPending) {
        const version = epoch;
        try {
          const result = await request(`registrations/${encodeURIComponent(registrationPending.request_id)}`);
          if (!valid(version)) return;
          if (!setup || setup.client_id !== result.client_id) await showSetup(result.client_id);
          if (valid(version)) await finishRegistration(result, version);
        } catch (error) {
          if (!valid(version)) return;
          if (error.status === 404) { rememberRegistration(null); registration = null; paint(); message('未找到已接受的接入操作，请重新检查配置后接入。'); }
          else message(errorText(error), true);
        }
        return;
      }
      if (registrationPending && name !== 'refresh') { message('请先查询上次接入结果。', true); return; }
      if (name === 'registration-preview') return previewRegistration();
      if (name === 'registration-confirm') return registerCodex();
      if (name === 'registration-cancel') { registration = null; paintSetup(); return; }
      const client = catalog.items.find(item => item.client_id === clientId);
      if (name === 'new' && !status.workspace_id) {
        if (!await confirm({title:'开启 AI Agent 接入？', message:'开启后将在当前工作空间初始化本机接入。启动偏好保持原设置。', confirmText:'开启接入'})) return;
        const result = await perform('runtime', 'PATCH', {workspace_id:status.workspace_id, expected_version:status.version, enabled:true});
        if (result && await load()) await openForm();
        return;
      }
      if (name === 'new') return openForm();
      if (name === 'edit' && client) return openForm(client);
      if (name === 'expand-scope' && client && scopeMode(client) !== 'whole') return openForm(client, {expand:true});
      if (name === 'reload-authorization') return reloadAuthorization();
      if (name === 'cancel-form') { if (await canReplaceForm()) { draft = null; original = ''; paint(); } return; }
      if (name === 'refresh') { if (await canReplaceForm()) await load(); return; }
      if (name === 'setup') return showSetup(clientId);
      if (name === 'diagnose') {
        const version = epoch;
        global.clearTimeout(pollTimer);
        try {
          const result = await request('diagnostics', {method:'POST', body:JSON.stringify({workspace_id:status.workspace_id, client_id:clientId, request_id:id()})});
          if (!valid(version)) return;
          diagnostic = result;
          paintDiagnostic();
          find('#agentDiagnosticsPanel')?.scrollIntoView({block:'nearest'});
          await pollDiagnostic(result.operation_id, version);
        } catch (error) { if (valid(version)) message(errorText(error), true); }
        return;
      }
      if (name === 'copy') {
        try { await global.navigator.clipboard.writeText(find('#agentSetupCommand').value); message('命令已复制。'); }
        catch { find('#agentSetupCommand')?.select(); message('无法自动复制，已选中命令，请按 Ctrl+C。', true); }
        return;
      }
      if (name === 'generate') {
        const version = epoch;
        const requestVersion = ++setupRequest;
        const registrationName = find('#agentRegistrationName').value;
        const guide = find('#agentSetupType').value;
        const terminal = find('#agentTerminal').value;
        const manualOpen = find('[data-agent-manual]').open;
        try {
          const value = await request(`clients/${setup.client_id}/setup`, {method:'POST', body:JSON.stringify({workspace_id:status.workspace_id, name:registrationName, terminal})});
          if (valid(version) && requestVersion === setupRequest) { setup = {...value, registrationName, guide, terminal, manualOpen}; paintSetup(); message('命令已生成，请核对登记名称。'); }
        } catch (error) { if (valid(version) && requestVersion === setupRequest) message(errorText(error), true); }
        return;
      }
      if (name === 'resolve') {
        if (!pending) return;
        const operation = pending;
        const version = epoch;
        busy = true;
        paint();
        try {
          const result = await request(`operations/${encodeURIComponent(operation.payload.request_id)}`);
          if (!valid(version)) return;
          busy = false;
          if (result.state && result.state !== 'completed') {
            paint();
            message(result.state === 'abandoned' ? '原操作已放弃，请核对当前授权。' : '上次操作需要恢复，请按维护说明检查管理日志。', true);
            if (result.state === 'abandoned') { rememberManagement(null); await load({preserveDraft:true}); }
            return;
          }
          rememberManagement(null);
          if (operation.authorization && result.result?.client_id) await finishAuthorization(operation, result.result);
          else { await load({preserveDraft:true}); message('已查到上次操作结果。'); }
        } catch (error) {
          if (!valid(version)) return;
          busy = false;
          if (error.status === 404) {
            pendingNotFound = true;
            paint();
            message(operation.queryOnly ? '暂未找到原操作。请保留请求编号并继续查询。' : '暂未找到原操作。可继续查询或按原请求编号重试。');
          }
          else { paint(); message(errorText(error), true); }
        }
        return;
      }
      if (name === 'retry-pending' && pending && pendingNotFound && !pending.queryOnly) {
        const operation = pending;
        rememberManagement(null);
        const result = await sendManagement(operation);
        if (result && operation.authorization) await finishAuthorization(operation, result);
        else if (result) { await load({preserveDraft:true}); message('原操作已完成。'); }
        return;
      }
      if (name === 'dismiss-missing-management' && pendingNotFound && pending?.queryOnly) {
        const operation = pending;
        const version = epoch;
        if (!await confirm({title:'结束原操作查询？', message:'请核对客户端列表和当前授权。若原请求仍在服务端处理中，结束查询后它仍可能完成。',
          detail:`请求编号 ${operation.payload.request_id}`, confirmText:'结束查询'})) return;
        if (!valid(version) || pending !== operation || !pendingNotFound) return;
        rememberManagement(null);
        await load({preserveDraft:true});
        message('已结束查询，请核对当前授权后再提交。');
        return;
      }
      if (pending) { message('请先查询上次操作结果。', true); return; }
      if (name === 'toggle' || name === 'preference') {
        const preferred = find('#agentStartupPreference').checked;
        if (name === 'toggle' && !await confirm({title:status.enabled ? '关闭 Agent 接入？' : '开启 Agent 接入？', message:status.enabled ? '新 Agent 请求将停止，授权与提案保留，已接受提交不会撤销。' : '允许已授权的本机客户端访问当前工作空间。', confirmText:status.enabled ? '关闭接入' : '开启接入'})) return;
        const result = await perform('runtime', 'PATCH', {workspace_id:status.workspace_id, expected_version:status.version, ...(name === 'toggle' ? {enabled:!status.enabled} : {startup_preference:preferred})});
        if (result) { await load({preserveDraft:true}); message(result.preference_error || '设置已更新。', Boolean(result.preference_error)); }
        return;
      }
      if (['rotate', 'revoke', 'repair'].includes(name) && client) {
        const titles = {rotate:'轮换客户端凭据？', revoke:'撤销客户端授权？', repair:'更新客户端服务地址？'};
        const messages = {rotate:'旧令牌将失效。桥接每次重读配置，路径未变通常无需重新登记。', revoke:'客户端将失去访问权限；Codex 中的 MCP 登记不会自动移除。', repair:'将该客户端配置更新为当前工作台地址，保留令牌，不修改 Codex 登记。'};
        if (!await confirm({title:titles[name], message:messages[name], detail:client.name, confirmText:{rotate:'轮换凭据', revoke:'撤销授权', repair:'更新地址'}[name], danger:name === 'revoke'})) return;
        const result = await perform(`clients/${clientId}/${name}`, 'POST', {workspace_id:status.workspace_id, expected_version:client.version});
        if (result) { setup = null; await load({preserveDraft:true}); message('客户端设置已更新。'); }
      }
    }

    root.addEventListener('click', event => {
      if (!isActive()) return;
      const trigger = event.target.closest('[data-agent-action]');
      if (!trigger) return;
      event.preventDefault();
      const {agentAction, clientId, grantIndex} = trigger.dataset;
      const taskPanels = {files:'#agentFilesPanel', 'upload-policy':'#agentUploadPanel', 'graph-grants':'#agentGraphGrantsPanel', 'delete-grants':'#agentDeleteGrantsPanel',
        'project-creation-open':'#agentProjectCreationPanel', 'project-creation-delete':'#agentProjectDeletionPanel', 'project-creation-category':'#agentCategoryGrantPanel', 'project-creation-workflow':'#agentWorkflowGrantPanel'};
      action(agentAction, clientId, grantIndex).then(() => {
        if (!isActive() || clientId !== selectedClientId || !taskPanels[agentAction]) return;
        const heading = find(`${taskPanels[agentAction]} h2`);
        if (heading) { heading.tabIndex = -1; heading.focus(); }
      }).catch(error => message(errorText(error), true));
    });
    root.addEventListener('submit', event => {
      if (isActive() && event.target.id === 'agentClientForm') { event.preventDefault(); saveClient().catch(error => message(errorText(error), true)); }
    });
    root.addEventListener('input', event => {
      if (!isActive() || busy) return;
      if (event.target.id === 'agentRegistrationName' && setup) {
        setup.registrationName = event.target.value;
        registration = null;
        find('#agentRegistrationPreview')?.remove();
      }
      if (!draft) return;
      if (event.target.id === 'agentClientName') {
        draft.name = event.target.value;
        updateFormSummary();
      }
      if (event.target.dataset.agentSearch) {
        const key = event.target.dataset.agentSearch;
        const query = event.target.value.trim().toLocaleLowerCase();
        for (const input of root.querySelectorAll(`[data-agent-scope="${key}"]`)) {
          input.parentElement.hidden = !input.parentElement.textContent.toLocaleLowerCase().includes(query);
        }
      }
    });
    root.addEventListener('toggle', event => {
      if (setup && event.target.hasAttribute?.('data-agent-manual')) setup.manualOpen = event.target.open;
      if (draft && event.target.id === 'agentAuthorizationAdvanced') advancedOpen = event.target.open;
      if (draft && event.target.id === 'agentAuthorizationKinds') kindsOpen = event.target.open;
    }, true);
    root.addEventListener('change', event => {
      if (!isActive() || busy) return;
      const node = event.target;
      if (projectCreation?.workflow && node.closest('#agentWorkflowGrantPanel fieldset')) {
        projectCreation.selection = workflowGrantSelection();
        if (projectCreationPreview) {
          projectCreationPreview = null;
          paint();
        }
        return;
      }
      if (projectCreation?.category && node.closest('#agentCategoryGrantPanel fieldset')) {
        const family = find('#agentCategoryFamily').value;
        projectCreation.selection = {family, name:find('#agentCategoryName').value, operation:find('#agentCategoryOperation').value,
          project_id:family === 'project_attachment_category' ? find('#agentCategoryProject').value : null};
        if (projectCreationPreview) {
          projectCreationPreview = null;
          paint();
        }
        return;
      }
      if (projectCreation?.deletion && (node.id === 'agentProjectDeleteProject' || node.hasAttribute('data-project-delete-asset'))) {
        projectCreationPreview = null;
        if (node.id === 'agentProjectDeleteProject') {
          projectCreation = {...projectCreation, projectId:null, choice:node.value, assetIds:[], assets:[]};
        } else {
          projectCreation.assetIds = [...root.querySelectorAll('[data-project-delete-asset]:checked')].map(input => input.value);
        }
        paint();
        return;
      }
      if (node.closest('#agentGraphGrantEditor')) { graphPreview = null; find('#agentGraphGrantPreview')?.remove(); }
      if (node.id === 'agentSetupType' && setup) {
        setup.guide = node.value;
        paintSetup();
        return;
      }
      if (node.id === 'agentTerminal' && setup) {
        setup.registrationName = find('#agentRegistrationName').value;
        setup.guide = find('#agentSetupType').value;
        setup.terminal = node.value;
        paintSetup();
        action('generate').catch(error => message(errorText(error), true));
        return;
      }
      if (!draft) return;
      if (node.id === 'agentScopeMode') {
        for (const key of scopeKeys) setAllScope(key, node.value === 'whole');
        paint();
        find('#agentScopeMode')?.focus();
        return;
      }
      if (node.id === 'agentGrantCapability') { draft.grantCapability = node.value; paint(); return; }
      if (node.id === 'agentGrantResource') { draft.grantResource = node.value; paint(); return; }
      if (node.id === 'agentMinimumConfirmation') draft.minimum_confirmation_mode = node.value;
      if (node.id === 'agentClientPermission') draft.permission = node.value;
      if (node.id === 'agentGuideType') draft.guide = node.value;
      if (node.dataset.agentKind) {
        const kind = node.dataset.agentKind;
        draft.kinds = node.checked ? [...draft.kinds, kind] : draft.kinds.filter(value => value !== kind);
      }
      if (node.dataset.agentAll) {
        const key = node.dataset.agentAll;
        setAllScope(key, node.checked);
        paint();
        find(scopeMode(draft) === 'whole' ? '#agentScopeMode' : `[data-agent-all="${key}"]`)?.focus();
        return;
      }
      if (node.dataset.agentScope) {
        const key = node.dataset.agentScope;
        draft[key] = node.checked ? [...draft[key], node.value] : draft[key].filter(value => value !== node.value);
      }
      if (node.closest('#agentClientForm')) updateFormSummary();
    });
    return {load, isDirty, isBusy, saveClient, deactivate:() => { epoch += 1; busy = false; global.clearTimeout(pollTimer); }, discard:() => { draft = null; original = ''; }};
  }

  global.Workbench = global.Workbench || {};
  global.Workbench.agentSettings = {create};
})(typeof window !== 'undefined' ? window : globalThis);
