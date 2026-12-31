const markdownCore = window.Workbench.markdown;
const domCore = window.Workbench.dom;
const apiCore = window.Workbench.api;
const dialogCore = window.Workbench.dialogs;
const stateCore = window.Workbench.state;
const resourceRefreshCore = window.Workbench.resourceRefresh;
const navigationCore = window.Workbench.navigation;
const applicationCore = window.Workbench.application;
const searchCore = window.Workbench.search;
const trashCore = window.Workbench.trash;
const manageCore = window.Workbench.manage;
const homeCore = window.Workbench.home;
const projectViewCore = window.Workbench.projectView;
const editorSessionCore = window.Workbench.editorSession;
const recordConflictCore = window.Workbench.recordConflict;
const knowledgeCore = window.Workbench.knowledge;
const conceptMapCore = window.Workbench.conceptMap;
const {$, $$, escapeHtml, safeColor, timestampHtml, timestampsHtml} = domCore;
const api = apiCore.request;
const notify = dialogCore.notify;
const openAppDialog = dialogCore.open;
const appConfirm = dialogCore.confirm;
const appPrompt = dialogCore.prompt;
const documentModelCore = window.Workbench.documentModel;
const editorSelectionCore = window.Workbench.editorSelection;
const editorBlocksCore = window.Workbench.editorBlocks;
const editorHostCore = window.Workbench.editorHost;

const recordEditorHost = editorHostCore.create({
  editor:$('.editor'),
  onChange:() => markEditorChanged(),
  renderOptions:() => ({renderReference:referenceTokenToHtml, renderLink:markdownAttachmentLinkHtml, renderImage:markdownImageHtml}),
});
const documentEditorHost = editorHostCore.create({
  editor:$('#documentVisualEditor'),
  onChange:() => markDocumentChanged(),
  renderOptions:() => ({renderReference:referenceTokenToHtml, renderLink:(label, source) => markdownAttachmentLinkHtml(label, source, currentDocument), renderImage:(alt, source) => markdownImageHtml(alt, source, currentDocument)}),
});
const editorHosts = new Map([[recordEditorHost.editor, recordEditorHost], [documentEditorHost.editor, documentEditorHost]]);
const recordSession = editorSessionCore.create({storage:localStorage, prefix:'workbench-editor-draft'});
const documentSession = editorSessionCore.create({storage:localStorage, prefix:'workbench-document-draft'});
const recordConflict = recordConflictCore.create({
  dialog:$('#conflictDialog'),
  localField:$('#localConflictContent'),
  externalField:$('#externalConflictContent'),
  mergedField:$('#mergedConflictContent'),
  diffContainer:$('#conflictDiff'),
  escapeHtml,
  getLocalContent:() => conflictKind === 'document' ? documentMarkdownContent() : localEditorContent(),
});

const sidebar = $('#sidebar');
const main = $('.main');
const overlay = $('#modalOverlay');
const createDialog = $('#createDialog');
const searchPanel = $('#searchPanel');
const detailDrawer = $('#detailDrawer');
const typeMap = {'问题':'issue', '待办':'todo', '信息':'info'};
const typeNames = {issue:'问题', todo:'待办', info:'信息'};
const typeIcons = {issue:'!', todo:'✓', info:'i'};
const boardStatuses = ['待处理', '分析中', '处理中', '已解决'];
const statusColors = {'待处理':'gray', '分析中':'blue', '处理中':'orange', '已解决':'green'};
const COLOR_THEME_PALETTE = ['#ffffff','#4e83fd','#14c0ff','#00d6b9','#34c724','#b3d600','#fff258','#ff8800','#f54a45','#f14ba9','#7f3bf5'];
const COLOR_SHADE_PALETTE = [
  ['#f8f9fa','#e1eaff','#d9f3fd','#d5f6f2','#d9f5d6','#eef6c6','#faf1d1','#fed4a4','#fbbfbc','#fdddef','#ece2fe'],
  ['#dee0e3','#bacefd','#7edafb','#64e8d6','#8ee085','#c3dd40','#fad355','#ffba6b','#f76964','#f57ac0','#ad82f7'],
  ['#8f959e','#3370ff','#049fd7','#04b49c','#2ea121','#8fac02','#ffc60a','#de7802','#d83931','#f01d94','#6425d0'],
  ['#373c43','#245bdb','#037eaa','#036356','#186010','#667901','#dc9b04','#8f4f04','#812520','#9e1361','#380d82'],
  ['#1f2329','#133c9a','#006185','#024b41','#124b0c','#495700','#795101','#6b3900','#621c18','#7a0f4b','#270561'],
];

function recentColors(storageKey) {
  try { return JSON.parse(localStorage.getItem(storageKey) || '[]').filter(value => /^#[0-9a-f]{6}$/i.test(value)).slice(0, 12); }
  catch { return []; }
}

function rememberRecentColor(storageKey, value) {
  if (!/^#[0-9a-f]{6}$/i.test(value || '')) return;
  const normalized = value.toLowerCase();
  localStorage.setItem(storageKey, JSON.stringify([normalized, ...recentColors(storageKey).filter(item => item !== normalized)].slice(0, 12)));
}
let selectedType = '问题';
let selectedProjectId = '';
let projectTab = 'issues';
let currentPage = 'home';
let projectViewMode = 'board';
let projectFilters = {status:'', tag:'', priority:''};
let projectFilterContext = '';
let timelineFilters = {type:[], project:[], status:[], priority:[], tag:[]};
let timelineSort = {field:'updated', direction:'desc'};
let editorMode = 'wysiwyg';
let projects = [];
let records = [];
let projectAssetLibrary = [];
let projectAssetCategories = [];
let projectAssetRecords = [];
let projectAssetProjectId = '';
let projectAssetCategoryFilter = '';
let projectAssetSearch = '';
let projectAssetSearchTimer = null;
let currentRecord = null;
let configData = null;
let apiAvailable = false;
let externalEditorData = null;
let draggedCard = null;
let draggedInfoCard = null;
let draggedInfoField = null;
let draggedColumn = null;
let draggedProjectLink = null;
let cardOrderChanged = false;
let cardDropHandled = false;
let draggedCardSourceStatus = '';
let selectedWorkflowId = 'standard';
let pendingImport = null;
let activeManagePage = '';
let savedManageSnapshot = null;
let projectEditSnapshot = null;
let unsavedPromptPromise = null;
let recordNavigationStack = [];
let editorExpanded = false;
let editorContentExpanded = false;
let createContext = {projectId:'', status:''};
let lastRecordSignature = '';
let documents = [];
let currentDocument = null;
let documentMode = 'read';
let documentVisualNeedsRender = false;
let documentFilters = {categoryQuery:''};
let documentCategoryFileQueries = {};
let documentOpenCategories = new Set();
let documentSelection = new Set();
let documentExportMode = false;
let knowledgeImportCategory = '';
let documentOutlineCollapsed = localStorage.getItem('workbench-document-outline-collapsed') === 'true';
let documentOutlineTimer = null;
let referenceTargets = [];
let referenceDialogContext = 'record-editor';
let referenceFilters = {type:'', project:'', category:''};
let conceptMaps = [];
let currentConceptMap = null;
let conceptMapSelection = null;
let conceptMapConnectSource = '';
let conceptMapSaveTimer = null;
let conceptMapSaving = false;
let conceptMapSearch = '';
const HOME_LAYOUT_STORAGE_KEY = 'workbench-home-layout-v2';
const HOME_LAYOUT_LEGACY_KEY = 'workbench-home-layout-v1';
let homeLayout = loadHomeLayout();
let homeLayoutDraft = null;
let draggedHomeItem = null;
let draggedStatusWatchRecordId = '';
let draggedHomeColumn = null;
let homeLayoutTargetColumnId = '';
let homeLayoutVisibleRecordIds = [];
const expandedHomeColumns = new Set();
let statusWatchDraft = new Set();
let statusWatchExpanded = false;

const appState = stateCore.create({
  serverData:{
    get projects() { return projects; }, set projects(value) { projects = value; },
    get records() { return records; }, set records(value) { records = value; },
    get config() { return configData; }, set config(value) { configData = value; },
    get documents() { return documents; }, set documents(value) { documents = value; },
    get referenceTargets() { return referenceTargets; }, set referenceTargets(value) { referenceTargets = value; },
    get conceptMaps() { return conceptMaps; }, set conceptMaps(value) { conceptMaps = value; },
    get projectAssets() { return projectAssetLibrary; }, set projectAssets(value) { projectAssetLibrary = value; },
    get projectAssetCategories() { return projectAssetCategories; }, set projectAssetCategories(value) { projectAssetCategories = value; },
    get projectAssetRecords() { return projectAssetRecords; }, set projectAssetRecords(value) { projectAssetRecords = value; },
  },
  uiState:{
    get selectedType() { return selectedType; }, set selectedType(value) { selectedType = value; },
    get selectedProjectId() { return selectedProjectId; }, set selectedProjectId(value) { selectedProjectId = value; },
    get projectTab() { return projectTab; }, set projectTab(value) { projectTab = value; },
    get currentPage() { return currentPage; }, set currentPage(value) { currentPage = value; },
    get projectViewMode() { return projectViewMode; }, set projectViewMode(value) { projectViewMode = value; },
    get activeManagePage() { return activeManagePage; }, set activeManagePage(value) { activeManagePage = value; },
    get conceptMapSearch() { return conceptMapSearch; }, set conceptMapSearch(value) { conceptMapSearch = value; },
  },
  editorState:{
    get currentRecord() { return currentRecord; }, set currentRecord(value) { currentRecord = value; },
    get currentDocument() { return currentDocument; }, set currentDocument(value) { currentDocument = value; },
    get currentConceptMap() { return currentConceptMap; }, set currentConceptMap(value) { currentConceptMap = value; },
    get conceptMapSelection() { return conceptMapSelection; }, set conceptMapSelection(value) { conceptMapSelection = value; },
    get conceptMapConnectSource() { return conceptMapConnectSource; }, set conceptMapConnectSource(value) { conceptMapConnectSource = value; },
    get conceptMapSaving() { return conceptMapSaving; }, set conceptMapSaving(value) { conceptMapSaving = value; },
    get recordMode() { return editorMode; }, set recordMode(value) { editorMode = value; },
    get recordDirty() { return recordSession.dirty; }, set recordDirty(value) { recordSession.dirty = value; },
    get recordConflict() { return recordConflict.current; }, set recordConflict(value) { recordConflict.current = value; },
    get documentMode() { return documentMode; }, set documentMode(value) { documentMode = value; },
    get documentDirty() { return documentSession.dirty; }, set documentDirty(value) { documentSession.dirty = value; },
    get documentSaving() { return documentSession.saving; }, set documentSaving(value) { documentSession.saving = value; },
  },
  draftState:{
    get recordSaveTimer() { return recordSession.timer; }, set recordSaveTimer(value) { if (value === null) recordSession.cancel(); },
    get documentSaveTimer() { return documentSession.timer; }, set documentSaveTimer(value) { if (value === null) documentSession.cancel(); },
    get documentOutlineTimer() { return documentOutlineTimer; }, set documentOutlineTimer(value) { documentOutlineTimer = value; },
    get documentOutlineCollapsed() { return documentOutlineCollapsed; }, set documentOutlineCollapsed(value) { documentOutlineCollapsed = value; },
    get homeLayoutDraft() { return homeLayoutDraft; }, set homeLayoutDraft(value) { homeLayoutDraft = value; },
    get statusWatchDraft() { return statusWatchDraft; }, set statusWatchDraft(value) { statusWatchDraft = value; },
    get conceptMapSaveTimer() { return conceptMapSaveTimer; }, set conceptMapSaveTimer(value) { conceptMapSaveTimer = value; },
  },
});
window.Workbench.appState = appState;
const requestRegistry = appState.requests;
const mindMapFeature = window.Workbench.mindMap.create({
  root:$('#mindMapOverlay'), api, confirmDialog:appConfirm, promptDialog:appPrompt,
  spaceKey:() => window.workbenchDataDir || '',
  onClose:async detail => {
    if (navigationFeature.readItemLink()?.kind === 'mind_map') navigationFeature.clearItemLink();
    $('#conceptMapLibrary').hidden = false;
    if (detail?.refresh) await conceptMapFeature.renderLibrary({kind:'mind', id:detail.id});
  },
});
const conceptMapFeature = conceptMapCore.create({dom:domCore, api:apiCore, dialogs:dialogCore, appState, categoryCommand, mindMapFeature});
const navigationFeature = navigationCore.create({storage:localStorage, location, history});

const PROJECT_CARD_COLLAPSE_LIMIT = 5;
const PROJECT_LIST_COLLAPSE_LIMIT = 12;
const EDITOR_COLLAPSE_HEIGHT = 420;

const safeExportName = knowledgeCore.safeExportName;

function exportDateStamp() {
  const date = new Date();
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

let exportLocationData = null;
let exportDirectoryBrowserData = null;
let exportDirectoryRequestId = 0;

async function loadExportDirectory() {
  exportLocationData = await api('/export-location');
  return exportLocationData;
}

function renderExportLocation() {
  const selected = Boolean(exportLocationData?.path);
  $('#exportLocationCard').classList.toggle('selected', selected);
  $('#exportLocationName').textContent = selected ? exportLocationData.name : '尚未选择位置';
  $('#exportLocationHint').textContent = selected ? exportLocationData.path : '选择一次后会记住，下次可直接导出';
  $('#chooseExportLocation').textContent = selected ? '更换位置' : '选择位置';
  $('#confirmExport').disabled = !selected;
}

async function chooseExportDirectory() {
  if (!exportLocationData) await loadExportDirectory();
  const dialog = $('#exportLocationDialog');
  $('#exportLocationChoices').innerHTML = (exportLocationData.common || []).map(item => `<button type="button" class="export-location-choice" data-export-path="${escapeHtml(item.path)}"><span>${item.id === 'downloads' ? '⇩' : item.id === 'desktop' ? '▣' : '▤'}</span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.path)}</small></button>`).join('');
  const firstExport = !$('#exportDialog').open;
  $('#saveExportLocation').dataset.defaultText = firstExport ? '选择此目录并导出' : '使用此位置';
  $('#saveExportLocation').textContent = $('#saveExportLocation').dataset.defaultText;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  await loadExportDirectoryBrowser(exportLocationData.path || '');
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once:true}));
}

async function loadExportDirectoryBrowser(path = '') {
  const list = $('#exportDirectoryList');
  const requestId = ++exportDirectoryRequestId;
  const hasExistingContent = Boolean(exportDirectoryBrowserData && list.children.length);
  let loadingTimer = setTimeout(() => {
    if (requestId !== exportDirectoryRequestId) return;
    list.classList.add('loading');
    list.setAttribute('aria-busy', 'true');
    if (!hasExistingContent) list.innerHTML = '<div class="export-directory-loading">正在读取文件夹…</div>';
  }, 120);
  try {
    const result = await api(`/directories?path=${encodeURIComponent(path)}`);
    if (requestId !== exportDirectoryRequestId) return false;
    exportDirectoryBrowserData = result;
    $('#exportLocationPath').value = exportDirectoryBrowserData.path;
    $('#exportDirectoryCurrent').textContent = exportDirectoryBrowserData.path;
    $('#exportDirectoryUp').disabled = !exportDirectoryBrowserData.parent;
    const roots = exportDirectoryBrowserData.roots || [];
    const rootButtons = roots.length > 1 ? `<div class="export-directory-roots">${roots.map(item => `<button type="button" data-directory-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}"><span>▣</span>${escapeHtml(item.name)}</button>`).join('')}</div>` : '';
    const folders = (exportDirectoryBrowserData.directories || []).map(item => `<button type="button" class="export-directory-item" data-directory-path="${escapeHtml(item.path)}" title="进入 ${escapeHtml(item.name)}"><span>▰</span><strong>${escapeHtml(item.name)}</strong><small>打开</small></button>`).join('');
    list.innerHTML = `${rootButtons}${folders || '<div class="export-directory-empty">当前文件夹中没有子文件夹，可直接选择这里。</div>'}`;
    return true;
  } catch (error) {
    if (requestId !== exportDirectoryRequestId) return false;
    list.innerHTML = `<div class="export-directory-empty error">${escapeHtml(error.message)}</div>`;
    notify('无法浏览该目录', error.message, true);
    return false;
  } finally {
    clearTimeout(loadingTimer);
    if (requestId === exportDirectoryRequestId) {
      list.classList.remove('loading');
      list.removeAttribute('aria-busy');
    }
  }
}

async function saveChosenExportDirectory() {
  const path = $('#exportLocationPath').value.trim();
  const button = $('#saveExportLocation');
  button.disabled = true;
  button.textContent = '正在验证…';
  try {
    exportLocationData = await api('/export-location', {method:'PUT', body:JSON.stringify({path})});
    renderExportLocation();
    $('#exportLocationDialog').close('confirm');
    notify('导出位置已保存', exportLocationData.path);
    return true;
  } catch (error) {
    notify('无法使用该导出位置', error.message, true);
    $('#exportLocationPath').focus();
    return false;
  } finally {
    button.disabled = false;
    button.textContent = button.dataset.defaultText || '使用此位置';
  }
}

async function browseExportDirectory() {
  const button = $('#browseExportLocation');
  button.disabled = true;
  button.textContent = '正在打开…';
  try {
    return await loadExportDirectoryBrowser($('#exportLocationPath').value.trim());
  } finally {
    button.disabled = false;
    button.textContent = '打开路径';
  }
}

async function confirmExportDetails({project, filename}) {
  await loadExportDirectory();
  const dialog = $('#exportDialog');
  $('#exportDialogTitle').textContent = project ? '导出当前项目' : '导出完整工作台';
  $('#exportDialogMessage').textContent = project
    ? `将项目「${project.name}」及其记录、附件打包为 ZIP。`
    : '将全部项目、记录、配置和附件打包为 ZIP 备份。';
  $('#exportFilename').textContent = filename;
  renderExportLocation();
  if (!exportLocationData.path) return chooseExportDirectory();
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once:true}));
}

async function exportArchive({project = null} = {}) {
  const projectNameValue = project?.name || '';
  const filename = project
    ? `${safeExportName(projectNameValue)}-${exportDateStamp()}.zip`
    : `workbench-backup-${exportDateStamp()}.zip`;
  if (!await confirmExportDetails({project, filename})) return false;
  try {
    notify('正在准备导出文件', project ? projectNameValue : '完整工作台备份');
    const result = await api('/export-file', {method:'POST', body:JSON.stringify({project_id:project?.id || null, filename})});
    notify('导出完成', result.path);
    return true;
  } catch (error) {
    notify('导出失败', error.message || '无法写入所选位置', true);
    return false;
  }
}

function formatDate(value) {
  if (!value) return '无截止日期';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('zh-CN', {month:'numeric', day:'numeric'}).format(date);
}

function projectName(projectId) {
  return projects.find(item => item.id === projectId)?.name || '未归属';
}

function projectChipHtml(projectId) {
  const project = projects.find(item => item.id === projectId);
  const color = safeColor(project?.color);
  return `<span class="project-color-chip" style="--project-color:${color}"><i></i>${escapeHtml(project?.name || '未归属')}</span>`;
}

function tagColor(tagName) {
  const configured = (configData?.tags || []).find(item => item.name === tagName)?.color;
  return safeColor(configured);
}

function segmentedColorGradient(colors, direction = 'to bottom') {
  const palette = colors.length ? colors.map(color => safeColor(color)) : ['#35a99a'];
  if (palette.length === 1) return palette[0];
  const stops = palette.flatMap((color, index) => {
    const start = (index / palette.length * 100).toFixed(2);
    const end = ((index + 1) / palette.length * 100).toFixed(2);
    return [`${color} ${start}%`, `${color} ${end}%`];
  });
  return `linear-gradient(${direction},${stops.join(',')})`;
}

function infoRecordPalette(record) {
  const tags = [...new Set(record?.tags || [])];
  const tagColors = tags.map(tagColor);
  const colors = tagColors.length ? tagColors : [safeColor(record?.info_color, '#35a99a')];
  return {
    colors,
    primary:colors[0],
    bar:segmentedColorGradient(colors),
    swatch:segmentedColorGradient(colors, 'to right'),
    tagDriven:Boolean(tagColors.length),
  };
}

function applyInfoRecordPalette(record = currentRecord) {
  if (!record || record.type !== 'info') return;
  const palette = infoRecordPalette(record);
  const list = $('#drawerInfoFieldList');
  if (list) {
    list.style.setProperty('--info-row-color', palette.primary);
    list.style.setProperty('--info-row-bar', palette.bar);
  }
  const label = $('.info-color-label', $('#infoFieldsPanel'));
  if (label) label.textContent = palette.tagDriven ? `标签配色 · ${palette.colors.length}` : '备用色条';
  const picker = $('#infoColorPicker');
  const trigger = $('.color-picker-trigger', picker);
  const swatch = $('.color-picker-trigger i', picker);
  if (picker) picker.classList.toggle('tag-driven', palette.tagDriven);
  if (trigger) {
    trigger.disabled = palette.tagDriven;
    trigger.title = palette.tagDriven ? '色条由当前标签颜色自动生成；移除全部标签后可设置备用颜色' : '设置无标签时使用的备用色条颜色';
  }
  if (swatch) swatch.style.background = palette.swatch;
}

function drawerTagHtml(tagName) {
  const color = tagColor(tagName);
  return `<span class="record-tag color-tag" style="--tag-color:${color}" title="标签颜色：${color.toUpperCase()}">${escapeHtml(tagName)} <button data-remove-tag="${escapeHtml(tagName)}" aria-label="移除标签 ${escapeHtml(tagName)}">×</button></span>`;
}

function projectTagHtml(tagName) {
  const color = tagColor(tagName);
  return `<span class="project-tag color-tag" style="--tag-color:${color}" title="${escapeHtml(tagName)} · ${color.toUpperCase()}">${escapeHtml(tagName)}</span>`;
}

function selectedCreateTags() {
  return $$('#createTagOptions input:checked').map(input => input.value);
}

function updateCreateTagSummary() {
  const selected = selectedCreateTags();
  $('#createSelectedTags').innerHTML = selected.map(name => {
    const color = safeColor((configData?.tags || []).find(tag => tag.name === name)?.color, '#64748b');
    return `<button type="button" class="document-selected-tag" data-remove-create-tag="${escapeHtml(name)}" style="--tag-color:${color}" title="移除标签"><i></i>${escapeHtml(name)}<b>×</b></button>`;
  }).join('');
  $('#toggleCreateTags').textContent = selected.length ? `＋ 继续选择 (${selected.length})` : '＋ 选择标签';
}

function renderCreateTagOptions(selectedTags = []) {
  const selected = new Set(selectedTags || []);
  const tags = configData?.tags || [];
  $('#createTagOptions').innerHTML = tags.length
    ? tags.map(tag => `<label class="document-tag-option" style="--tag-color:${safeColor(tag.color, '#64748b')}"><input type="checkbox" value="${escapeHtml(tag.name)}" ${selected.has(tag.name) ? 'checked' : ''}><span>${escapeHtml(tag.name)}</span></label>`).join('')
    : '<em>标签库中还没有标签，可在“标签管理”中创建</em>';
  $('#createTagOptions').hidden = true;
  updateCreateTagSummary();
}

function recordStatusMeta(record, statusName = record.status) {
  return statusesFor(record.type, record.project_id).find(item => item.name === statusName);
}

function recordStatusColor(record) {
  return safeColor(recordStatusMeta(record)?.color);
}

function overviewStatusMeta(statusName, projectRecords, index) {
  const configured = projectRecords
    .filter(record => record.status === statusName)
    .map(record => recordStatusMeta(record, statusName))
    .filter(Boolean);
  const colorCounts = new Map();
  configured.forEach(status => {
    const color = safeColor(status.color);
    colorCounts.set(color, (colorCounts.get(color) || 0) + 1);
  });
  const color = [...colorCounts].sort((a, b) => b[1] - a[1])[0]?.[0]
    || ['#87919e', '#4d78e8', '#e08b38', '#2ba477', '#7856c8'][index % 5];
  return {name:statusName, color, completed:configured.some(status => status.completed)};
}

function statusChipHtml(record) {
  const color = recordStatusColor(record);
  return `<span class="project-status-chip" style="--status-color:${color}"><i></i>${escapeHtml(record.status)}</span>`;
}

function priorityChipHtml(priority) {
  const className = priority === '紧急' ? 'urgent' : priority === '高' ? 'high' : priority === '低' ? 'low' : 'normal';
  return `<span class="priority ${className}">${escapeHtml(priority || '普通')}</span>`;
}

function typeChipHtml(record) {
  return `<span class="record-type-chip ${record.type}">${typeIcon(record)}${escapeHtml(typeNames[record.type] || record.type)}</span>`;
}

function infoFieldRowHtml(field = {}, scope = 'drawer') {
  const insertLabel = scope === 'create' ? '插入到补充说明' : '插入正文';
  return `<div class="info-field-row info-field-row-${scope}" data-info-field-row><button type="button" class="info-field-drag" draggable="true" aria-label="拖动调整字段顺序" title="拖动调整顺序">⠿</button><input data-info-field-name value="${escapeHtml(field.name || '')}" placeholder="字段名称，如：开启 ATCI、服务器地址" aria-label="信息字段名称"><textarea data-info-field-value rows="1" placeholder="字段内容，可输入多行命令或文本" aria-label="信息字段内容" spellcheck="false">${escapeHtml(field.value || '')}</textarea><label class="info-field-note-wrap"><span>补充说明</span><textarea data-info-field-note rows="1" placeholder="填写用途、限制或其他说明（可选）" aria-label="信息字段补充说明">${escapeHtml(field.note || '')}</textarea></label><button type="button" class="insert-info-field" data-insert-info-field title="将该字段及说明插入正文">${insertLabel}</button><button type="button" data-remove-info-field aria-label="删除字段" title="删除字段">×</button></div>`;
}

function infoFieldsFrom(root) {
  return $$('[data-info-field-row]', root).map(row => {
    const field = {name:$('[data-info-field-name]', row).value.trim(), value:$('[data-info-field-value]', row).value};
    const note = $('[data-info-field-note]', row)?.value;
    if (note) field.note = note;
    return field;
  }).filter(field => field.name || field.value);
}

function drawerInfoColor() {
  return $('#infoColorPicker input[type="color"]')?.value || currentRecord?.info_color || '#35a99a';
}

function drawerInfoPayload() {
  return {info_fields:infoFieldsFrom($('#drawerInfoFieldList')), info_color:drawerInfoColor()};
}

function renderCreateInfoFields(fields = [{name:'', value:''}]) {
  const visibleFields = fields.length ? fields : [{name:'', value:''}];
  $('#createInfoFieldList').innerHTML = visibleFields.map(field => infoFieldRowHtml(field, 'create')).join('');
  requestAnimationFrame(() => autoSizeInfoFieldTextareas($('#createInfoFieldList')));
}

function renderDrawerInfoFields(fields = []) {
  $('#drawerInfoFieldList').innerHTML = (fields.length ? fields : [{name:'', value:''}]).map(field => infoFieldRowHtml(field, 'drawer')).join('');
  requestAnimationFrame(() => autoSizeInfoFieldTextareas($('#drawerInfoFieldList')));
}

function autoSizeInfoFieldTextareas(root = document) {
  $$('[data-info-field-value], [data-info-field-note]', root).forEach(textarea => {
    const note = textarea.matches('[data-info-field-note]');
    const minimum = note ? 54 : 39;
    const maximum = note ? 220 : 180;
    textarea.style.height = `${minimum}px`;
    const height = Math.min(Math.max(textarea.scrollHeight, minimum), maximum);
    textarea.style.height = `${height}px`;
    textarea.style.overflowY = textarea.scrollHeight > maximum ? 'auto' : 'hidden';
  });
}

function infoCardHtml(record, index = 0) {
  const fields = record.info_fields || [];
  const palette = infoRecordPalette(record);
  const cardClass = index >= PROJECT_LIST_COLLAPSE_LIMIT ? ' auto-collapsed-record' : '';
  const style = `--card-order:${index};--info-color:${palette.primary};--info-color-bar:${palette.bar}`;
  const visibleFields = fields.slice(0, 8);
  return `<article class="info-display-card${cardClass}" draggable="true" style="${style}" data-record-id="${escapeHtml(record.id)}"><div class="info-card-title-row"><span class="info-card-drag" aria-hidden="true">⠿</span><h3>${escapeHtml(record.title)}</h3></div><div class="info-card-fields">${visibleFields.map(field => `<div class="info-card-field"><span title="${escapeHtml(field.name)}">${escapeHtml(field.name)}</span><div><strong title="${escapeHtml(`${field.value || ''}${field.note ? `\n说明：${field.note}` : ''}`)}">${escapeHtml(field.value || '—')}</strong><button type="button" data-copy-info-value="${encodeURIComponent(field.value || '')}" aria-label="复制 ${escapeHtml(field.name)}" title="复制字段内容">⧉</button></div></div>`).join('') || '<div class="info-card-empty">尚未填写结构化字段</div>'}${fields.length > visibleFields.length ? `<button type="button" class="info-more-fields" data-record-id="${escapeHtml(record.id)}">还有 ${fields.length - visibleFields.length} 个字段，查看全部</button>` : ''}</div></article>`;
}

function timelineFilterOptions(field) {
  const counts = new Map();
  const add = value => counts.set(value, (counts.get(value) || 0) + 1);
  if (field === 'tag') records.forEach(record => (record.tags || []).length ? record.tags.forEach(add) : add('__none__'));
  else records.forEach(record => add(field === 'project' ? (record.project_id || '__none__') : (record[field] ?? '__none__')));
  const labels = value => field === 'type' ? (typeNames[value] || value) : field === 'project' ? (value === '__none__' ? '（空白）' : projectName(value)) : value === '__none__' ? '（空白）' : value;
  const order = field === 'priority' ? ['紧急','高','普通','低'] : [...counts.keys()].sort((a, b) => labels(a).localeCompare(labels(b), 'zh-CN'));
  return order.filter(value => counts.has(value)).map(value => ({value, label:labels(value), count:counts.get(value)}));
}

function recordMatchesTimelineFilter(record, field) {
  const selected = timelineFilters[field] || [];
  if (!selected.length) return true;
  if (field === 'project') return selected.includes(record.project_id || '__none__');
  if (field === 'tag') return selected.some(value => value === '__none__' ? !(record.tags || []).length : (record.tags || []).includes(value));
  return selected.includes(record[field] ?? '__none__');
}

function hasTimelineFilters() {
  return Object.values(timelineFilters).some(values => values.length);
}

function closeTimelineFilter() {
  const popover = $('#timelineFilterPopover');
  if (!popover) return;
  popover.classList.remove('visible');
  popover.setAttribute('aria-hidden', 'true');
  $$('.timeline-filter-trigger[aria-expanded="true"]').forEach(button => button.setAttribute('aria-expanded', 'false'));
}

function openTimelineFilter(trigger) {
  const popover = $('#timelineFilterPopover');
  const field = trigger.dataset.timelineFilter;
  const names = {type:'类型', project:'项目', status:'状态', priority:'优先级', tag:'标签'};
  const options = timelineFilterOptions(field);
  const configured = timelineFilters[field] || [];
  const selected = new Set(configured.length ? configured : options.map(item => item.value));
  popover.dataset.field = field;
  popover.innerHTML = `<header><strong>${names[field]}筛选</strong><button type="button" data-timeline-filter-close aria-label="关闭">×</button></header><div class="timeline-filter-search"><span>⌕</span><input id="timelineFilterSearch" placeholder="搜索选项" autocomplete="off"></div><label class="timeline-filter-option timeline-filter-all"><input type="checkbox" id="timelineFilterSelectAll" ${selected.size === options.length ? 'checked' : ''}><span>全选</span><em>${options.reduce((sum,item) => sum + item.count, 0)}</em></label><div class="timeline-filter-values">${options.map(item => `<label class="timeline-filter-option" data-filter-search="${escapeHtml(item.label.toLowerCase())}"><input type="checkbox" value="${escapeHtml(item.value)}" ${selected.has(item.value) ? 'checked' : ''}><span>${escapeHtml(item.label)}</span><em>${item.count}</em></label>`).join('') || '<div class="timeline-filter-no-options">暂无可筛选项</div>'}</div><footer><button type="button" data-timeline-filter-clear>清除</button><span></span><button type="button" data-timeline-filter-close>取消</button><button type="button" class="primary-button" data-timeline-filter-apply>确认</button></footer>`;
  closeTimelineFilter();
  popover.classList.add('visible');
  popover.setAttribute('aria-hidden', 'false');
  trigger.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => {
    const rect = trigger.getBoundingClientRect();
    const width = popover.offsetWidth, height = popover.offsetHeight;
    popover.style.left = `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`;
    const below = rect.bottom + 7;
    popover.style.top = `${below + height <= window.innerHeight - 12 ? below : Math.max(12, rect.top - height - 7)}px`;
    $('#timelineFilterSearch')?.focus();
  });
}

function workflowForProject(projectId) {
  const project = projects.find(item => item.id === projectId);
  const workflows = configData?.workflow_templates || [];
  return workflows.find(item => item.id === (project?.workflow_template || 'standard')) || workflows[0] || {statuses:configData?.status_templates || {}};
}

function statusesFor(recordType, projectId) {
  return workflowForProject(projectId).statuses?.[recordType] || configData?.status_templates?.[recordType] || [];
}

function typeIcon(record) {
  return `<span class="type-icon ${record.type}">${typeIcons[record.type]}</span>`;
}

function inlineMarkdownToHtml(text) {
  return markdownCore.inlineMarkdownToHtml(text, {renderReference:referenceTokenToHtml, renderLink:markdownAttachmentLinkHtml, renderImage:markdownImageHtml});
}

function parseReferenceToken(token = '') {
  return markdownCore.parseReferenceToken(token);
}

function referenceTarget(id) {
  const normalized = String(id).toUpperCase();
  return referenceTargets.find(item => String(item.id).toUpperCase() === normalized)
    || documents.find(item => String(item.id).toUpperCase() === normalized)
    || records.find(item => String(item.id).toUpperCase() === normalized);
}

function referenceTokenDetails(token) {
  return markdownCore.referenceTokenDetails(token, referenceTarget);
}

function referenceTokenToHtml(token) {
  return markdownCore.referenceTokenToHtml(token, referenceTarget);
}

function markdownAttachmentForSource(source, resource = currentRecord) {
  if (!resource || !['issue', 'todo', 'info', 'document'].includes(resource.type) || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(source)) return null;
  let normalized = String(source).replace(/[?#].*$/, '');
  try { normalized = decodeURIComponent(normalized); } catch { /* Preserve legacy literal percent names. */ }
  const filename = normalized.split(/[\\/]/).at(-1);
  return (Array.isArray(resource.attachments) ? resource.attachments : []).map(item => {
    if (typeof item !== 'string') return item;
    try { return JSON.parse(item); } catch { return null; }
  }).find(item => item && (item.path === normalized || (resource.type !== 'document' && item.name === filename))) || null;
}

function markdownAttachmentLinkHtml(label, source, resource = currentRecord) {
  const attachment = markdownAttachmentForSource(source, resource);
  if (!attachment) return null;
  const url = `/api/attachments/${encodeURIComponent(resource.id)}/${encodeURIComponent(attachment.name)}`;
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer" data-markdown-src="${escapeHtml(source)}">${escapeHtml(label)}</a>`;
}

function markdownImageHtml(alt, source, resource = currentRecord) {
  const normalized = String(source || '').trim().replace(/^<|>$/g, '');
  const attachment = markdownAttachmentForSource(normalized, resource);
  let url = normalized;
  if (attachment) url = `/api/attachments/${encodeURIComponent(resource.id)}/${encodeURIComponent(attachment.name)}`;
  else if (resource && normalized && !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(normalized)) {
    url = `/api/markdown-images/${encodeURIComponent(resource.id)}?path=${encodeURIComponent(normalized)}`;
  }
  else if (!/^(?:https?:\/\/|\/api\/attachments\/|\.{0,2}\/)/i.test(normalized)) return `![${escapeHtml(alt)}](${escapeHtml(normalized)})`;
  return `<img class="editor-inline-image" src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" data-markdown-src="${escapeHtml(normalized)}">`;
}

function unescapeHtml(value) {
  return markdownCore.unescapeHtml(value);
}

function normalizeCodeLanguage(language = 'txt') {
  return markdownCore.normalizeCodeLanguage(language);
}

function syntaxHighlightCode(code, language = 'txt') {
  return markdownCore.syntaxHighlightCode(code, language);
}

function splitMarkdownTableRow(line) {
  return markdownCore.splitMarkdownTableRow(line);
}

function markdownTableAlignment(cell) {
  return markdownCore.markdownTableAlignment(cell);
}

function markdownTableHtml(lines, startIndex) {
  return markdownCore.markdownTableHtml(lines, startIndex, {renderReference:referenceTokenToHtml, renderLink:markdownAttachmentLinkHtml, renderImage:markdownImageHtml});
}

function markdownToHtml(markdown = '', interactive = false, resource = currentRecord) {
  return markdownCore.markdownToHtml(markdown, {interactive, renderReference:referenceTokenToHtml, renderLink:(label, source) => markdownAttachmentLinkHtml(label, source, resource), renderImage:(alt, source) => markdownImageHtml(alt, source, resource)});
}

function cssColorToHex(value = '') {
  return markdownCore.cssColorToHex(value);
}

function codeElementToText(root) {
  return documentModelCore.codeElementToText(root);
}

function hydrateEditorBlocks(editor) {
  return documentModelCore.hydrateEditorBlocks(editor);
}

function editorToMarkdown(editor) {
  return editorHosts.get(editor)?.serialize() || documentModelCore.serialize(editor);
}

function renderMarkdownEditor(editor, markdown, interactive = true) {
  return editorHosts.get(editor)?.render(markdown, interactive)
    || documentModelCore.render(editor, markdown, {interactive, renderReference:referenceTokenToHtml, renderLink:markdownAttachmentLinkHtml, renderImage:markdownImageHtml});
}

const slashCommands = [
  {id:'text', icon:'T', label:'正文', hint:'普通文本段落', keywords:'正文 文本 paragraph'},
  {id:'h1', icon:'H1', label:'一级标题', hint:'文档主章节', keywords:'标题 heading h1'},
  {id:'h2', icon:'H2', label:'二级标题', hint:'章节标题', keywords:'标题 heading h2'},
  {id:'h3', icon:'H3', label:'三级标题', hint:'小节标题', keywords:'标题 heading h3'},
  {id:'bullet', icon:'•', label:'无序列表', hint:'创建项目符号列表', keywords:'列表 无序 bullet list'},
  {id:'number', icon:'1.', label:'有序列表', hint:'创建编号列表', keywords:'列表 有序 编号 number list'},
  {id:'task', icon:'✓', label:'任务列表', hint:'创建可勾选事项', keywords:'任务 待办 checklist todo'},
  {id:'quote', icon:'❝', label:'引用', hint:'突出引用内容', keywords:'引用 quote'},
  {id:'code', icon:'</>', label:'代码块', hint:'插入 TXT 代码块', keywords:'代码 code'},
  {id:'divider', icon:'—', label:'分割线', hint:'分隔上下文', keywords:'分割线 横线 divider hr'},
  {id:'table', icon:'▦', label:'表格', hint:'插入 3 × 3 表格', keywords:'表格 table'},
];

let slashCommandState = null;

function slashCommandContext(editor) {
  const selection = selectionInsideEditor(editor);
  if (!selection || !selection.getRangeAt(0).collapsed) return null;
  const anchorElement = selection.anchorNode?.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode?.parentElement;
  let block = anchorElement === editor ? editor : closestEditorBlock(selection.anchorNode, editor);
  while (block && block !== editor && block.parentElement !== editor) block = block.parentElement;
  if (!block) return null;
  if (block === editor) {
    const rootIsPlainText = [...editor.childNodes].every(node => node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR');
    if (!rootIsPlainText) return null;
  } else if (!['P','DIV','H1','H2','H3','H4'].includes(block.nodeName)) return null;
  const match = block.textContent.replace(/\u200b/g, '').trim().match(/^\/([^\n]*)$/);
  if (!match) return null;
  const caretRect = selection.getRangeAt(0).getBoundingClientRect();
  const editorRect = editor.getBoundingClientRect();
  const anchorRect = caretRect.width || caretRect.height
    ? caretRect
    : block === editor
      ? {left:editorRect.left + 30, top:editorRect.top + 34, bottom:editorRect.top + 56}
      : block.getBoundingClientRect();
  return {editor, block, anchorRect, query:match[1].trim().toLowerCase()};
}

function hideSlashCommandMenu() {
  const menu = $('#slashCommandMenu');
  if (menu) menu.hidden = true;
  slashCommandState = null;
}

function updateSlashCommandActive() {
  if (!slashCommandState) return;
  $$('[data-slash-command]', $('#slashCommandMenu')).forEach((button, index) => {
    button.classList.toggle('active', index === slashCommandState.index);
    button.setAttribute('aria-selected', String(index === slashCommandState.index));
  });
}

function showSlashCommandMenu(editor) {
  const context = slashCommandContext(editor);
  if (!context) return hideSlashCommandMenu();
  const items = slashCommands.filter(item => !context.query || `${item.label} ${item.keywords}`.toLowerCase().includes(context.query));
  if (!items.length) return hideSlashCommandMenu();
  const menu = $('#slashCommandMenu');
  const host = editor.id === 'documentVisualEditor' ? $('#documentDialog') : document.body;
  if (menu.parentElement !== host) host.appendChild(menu);
  slashCommandState = {...context, items, index:0};
  menu.innerHTML = `<header><strong>快速插入</strong><span>↑↓ 选择 · Enter 插入</span></header>${items.map(item => `<button type="button" role="option" data-slash-command="${item.id}"><i>${item.icon}</i><span><strong>${item.label}</strong><small>${item.hint}</small></span></button>`).join('')}`;
  menu.hidden = false;
  const rect = context.anchorRect;
  const width = Math.min(320, window.innerWidth - 20);
  const height = Math.min(menu.scrollHeight, 390);
  menu.style.width = `${width}px`;
  menu.style.left = `${Math.max(10, Math.min(window.innerWidth - width - 10, rect.left))}px`;
  menu.style.top = `${rect.bottom + height + 10 < window.innerHeight ? rect.bottom + 6 : Math.max(10, rect.top - height - 6)}px`;
  updateSlashCommandActive();
}

function applySlashCommand(commandId) {
  const state = slashCommandState;
  if (!state?.block?.isConnected) return hideSlashCommandMenu();
  const {editor, block} = state;
  hideSlashCommandMenu();
  return editorHosts.get(editor)?.replaceWithStructure(block, commandId) || false;
}

function handleSlashCommandKeydown(event) {
  if (!slashCommandState || slashCommandState.editor !== event.currentTarget) return false;
  if (event.key === 'Escape') { event.preventDefault(); hideSlashCommandMenu(); return true; }
  if (!['ArrowDown','ArrowUp','Enter'].includes(event.key)) return false;
  event.preventDefault();
  if (event.key === 'Enter') applySlashCommand(slashCommandState.items[slashCommandState.index].id);
  else {
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    slashCommandState.index = (slashCommandState.index + direction + slashCommandState.items.length) % slashCommandState.items.length;
    updateSlashCommandActive();
    $('[data-slash-command].active', $('#slashCommandMenu'))?.scrollIntoView({block:'nearest'});
  }
  return true;
}

function insertTaskListBlock(editor, markChanged) {
  const host = editorHosts.get(editor);
  return host ? host.insertTaskList() : editorBlocksCore.insertTaskList(editor, {onChange:markChanged});
}

function selectionInsideEditor(editor = $('.editor')) {
  return editorSelectionCore.inside(editor);
}

function closestEditorBlock(node, editor = $('.editor')) {
  return editorSelectionCore.closestBlock(node, editor);
}

function restoreLastEditorSelection() {
  return recordEditorHost.restoreSelection();
}

function captureLastEditorSelection() {
  return recordEditorHost.captureSelection();
}

function placeCaret(node, atStart = true) {
  return editorSelectionCore.placeCaret(node, atStart);
}

function insertTextAtSelection(text, editor = $('.editor')) {
  return editorHosts.get(editor)?.insertText(text) || editorSelectionCore.insertText(text, editor);
}

function pastePlainTextAtSelection(text, editor = $('.editor')) {
  return editorHosts.get(editor)?.pastePlainText(text) || editorSelectionCore.pastePlainText(text, editor);
}

function wrapTextareaSelection(textarea, before, after = before) {
  const start = textarea.selectionStart ?? 0, end = textarea.selectionEnd ?? start;
  const selected = textarea.value.slice(start, end);
  textarea.setRangeText(`${before}${selected}${after}`, start, end, 'end');
  if (selected) { textarea.selectionStart = start + before.length; textarea.selectionEnd = start + before.length + selected.length; }
  textarea.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertText', data:selected}));
}

function markEditorChanged() {
  hydrateEditorBlocks($('.editor'));
  recordSession.dirty = true;
  scheduleEditorSave();
  updateEditorToolbarState();
}

function insertCodeBlock(language = $('#codeLanguage')?.value || 'txt') {
  return recordEditorHost.insertCodeBlock({language, mode:'replace-block'});
}

function toggleBlockquote(editor = $('.editor'), onChange = markEditorChanged) {
  return editorHosts.get(editor)?.toggleBlockquote() || editorBlocksCore.toggleBlockquote(editor, {onChange});
}

function updateEditorToolbarState() {
  const editor = $('.editor');
  if (!editor || !selectionInsideEditor(editor)) return;
  $$('[data-editor-command]', $('.editor-toolbar')).forEach(button => {
    const command = button.dataset.editorCommand;
    const stateful = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].includes(command);
    if (stateful) button.setAttribute('aria-pressed', String(document.queryCommandState(command)));
  });
  const selection = window.getSelection();
  const block = closestEditorBlock(selection.anchorNode, editor);
  const headingLevel = ['H1','H2','H3','H4'].includes(block.nodeName) ? block.nodeName.toLowerCase() : 'p';
  if ($('#editorHeadingLevel')) $('#editorHeadingLevel').value = headingLevel;
  const code = block.nodeName === 'PRE' ? block.querySelector('code') : block.closest?.('pre')?.querySelector('code');
  if (code && [...$('#codeLanguage').options].some(option => option.value === normalizeCodeLanguage(code.dataset.language))) $('#codeLanguage').value = normalizeCodeLanguage(code.dataset.language);
  $$('[data-editor-block]', $('.editor-toolbar')).forEach(button => {
    const tag = button.dataset.editorBlock.toLowerCase();
    const active = tag === 'blockquote' ? Boolean(block.closest?.('blockquote')) : block.nodeName?.toLowerCase() === tag;
    button.setAttribute('aria-pressed', String(active));
  });
}

function persistNavigationState() {
  navigationFeature.write({page:currentPage, projectId:selectedProjectId, projectTab});
}

async function setPage(page, options = {}) {
  if (!await mindMapFeature.close() || !await conceptMapFeature.leave()) return false;
  const managePages = navigationFeature.managePages;
  page = navigationFeature.resolvePage(page, projects, selectedProjectId);
  if (page !== 'agent_settings') agentSettingsFeature.deactivate();
  if (page !== 'agent_proposals') agentProposalsFeature.deactivate();
  currentPage = page;
  persistNavigationState();
  if (!options.preserveHash) navigationFeature.clearHash();
  if (!options.preserveItemLink) { requestRegistry.invalidate('item-link'); navigationFeature.clearItemLink(); }
  if (!['tags', 'status_templates', 'settings'].includes(page) || page !== activeManagePage) savedManageSnapshot = null;
  $$('.page').forEach(node => node.classList.remove('active'));
  $$('.nav-item').forEach(node => node.classList.toggle('active', page === 'project' ? node.dataset.projectId === selectedProjectId : node.dataset.page === (['agent_settings', 'agent_proposals'].includes(page) ? 'settings' : page)));
  if (page === 'home') $('#homePage').classList.add('active');
  else if (page === 'project') {
    $('#projectPage').classList.add('active');
    renderProjectPage();
  } else if (page === 'concept_maps') {
    $('#conceptMapPage').classList.add('active');
    await conceptMapFeature.renderLibrary().catch(error => notify('图库加载失败', error.message, true));
  } else if (managePages.includes(page)) {
    $('#managePage').classList.add('active');
    activeManagePage = page;
    renderManagePage(page).catch(error => {
      if (activeManagePage !== page) return;
      const titles = {tags:'标签管理', trash:'回收站'};
      $('#manageEyebrow').textContent = '本地数据连接';
      $('#manageTitle').textContent = titles[page] || '页面加载失败';
      $('#manageDescription').textContent = '页面已经打开，但本地数据服务未能响应。';
      $('#manageActions').innerHTML = '';
      const oldServer = error.message.includes('接口不存在');
      const startHint = location.protocol === 'file:'
        ? '请关闭当前页面，双击 start-workbench.cmd 后再使用工作台。直接双击 index.html 无法读取本地数据。'
        : oldServer
          ? '当前运行的是旧版工作台服务。请重新双击 start-workbench.cmd，它会自动关闭旧服务并启动最新版。'
          : '请确认本地工作台启动窗口仍在运行，然后重试。';
      $('#manageContent').innerHTML = `<div class="empty-state"><strong>数据加载失败</strong><p>${escapeHtml(startHint)}</p><button class="primary-button" data-retry-manage="${escapeHtml(page)}">重新加载</button></div>`;
      notify(`${titles[page] || '页面'}加载失败`, error.message, true);
    });
  } else {
    $('#placeholderTitle').textContent = '页面原型';
    $('#placeholderPage').classList.add('active');
  }
  sidebar.classList.remove('mobile-open');
}

function managePageSnapshot(page = activeManagePage) {
  if (page === 'tags') return JSON.stringify($$('.tag-edit').map(row => ({original:row.dataset.originalName || '', name:$('input[type="text"]', row)?.value || '', color:$('input[type="color"]', row)?.value || ''})));
  if (page === 'status_templates') return JSON.stringify({workflow:selectedWorkflowId, panels:$$('.template-panel').map(panel => ({type:panel.dataset.templateType, statuses:$$('.status-edit-row', panel).map(row => ({id:row.dataset.statusId || '', name:$('input[type="text"]', row)?.value || '', color:$('input[type="color"]', row)?.value || '', completed:Boolean($('.status-completed', row)?.checked)}))}))});
  if (page === 'settings') return JSON.stringify({dataDirectory:$('#dataDirectoryInput')?.value.trim() || ''});
  return null;
}

function captureManageSnapshot(page = activeManagePage) {
  savedManageSnapshot = managePageSnapshot(page);
}

function hasUnsavedManageChanges() {
  if (activeManagePage === 'agent_settings') return agentSettingsFeature.isDirty() || agentSettingsFeature.isBusy();
  return ['tags', 'status_templates', 'settings'].includes(activeManagePage) && savedManageSnapshot !== null && managePageSnapshot() !== savedManageSnapshot;
}

function askUnsavedChanges(pageName = ({tags:'标签管理', status_templates:'状态模板管理', settings:'设置与数据', agent_settings:'AI Agent 接入'}[activeManagePage] || '当前页面')) {
  const dialog = $('#unsavedChangesDialog');
  if (unsavedPromptPromise) return unsavedPromptPromise;
  $('#unsavedChangesMessage').textContent = `“${pageName}”还有尚未保存的修改。保存后再离开，可以避免刚才的编辑丢失。`;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  unsavedPromptPromise = new Promise(resolve => dialog.addEventListener('close', () => { const choice = dialog.returnValue || 'cancel'; unsavedPromptPromise = null; resolve(choice); }, {once:true}));
  return unsavedPromptPromise;
}

function currentProjectEditSnapshot() {
  return JSON.stringify({name:$('#projectEditName').value, description:$('#projectEditDescription').value, workflow:$('#projectWorkflow').value});
}

function hasUnsavedProjectEdit() {
  return $('#projectEditDialog').open && projectEditSnapshot !== null && currentProjectEditSnapshot() !== projectEditSnapshot;
}

async function confirmLeaveManagePage() {
  if (!await mindMapFeature.flush() || !await conceptMapFeature.flushSave()) return false;
  if (activeManagePage === 'agent_proposals' && agentProposalsFeature.isBusy()) { notify('请先等待或查询提案操作结果'); return false; }
  if (activeManagePage === 'agent_settings' && agentSettingsFeature.isBusy()) { notify('请先等待或查询上次接入操作结果'); return false; }
  if (!hasUnsavedManageChanges()) return true;
  const choice = await askUnsavedChanges();
  if (choice === 'cancel') return false;
  if (choice === 'discard') { if (activeManagePage === 'agent_settings') agentSettingsFeature.discard(); savedManageSnapshot = null; return true; }
  if (activeManagePage === 'agent_settings') return agentSettingsFeature.saveClient();
  const saved = activeManagePage === 'tags' ? await saveTags() : activeManagePage === 'status_templates' ? await saveTemplates() : await applyDataDirectory();
  return Boolean(saved);
}

function renderNavigation() {
  const activeProjects = projects.filter(project => project.status !== 'archived');
  const manualProjectOrder = (configData?.project_sort?.mode || 'custom') === 'custom';
  $('#projectLinks').innerHTML = activeProjects.map((project, index) => {
    const count = records.filter(record => record.project_id === project.id && !record.completed).length;
    return `<button class="nav-item project-nav-item" draggable="${manualProjectOrder}" data-page="project" data-project-id="${escapeHtml(project.id)}" title="${manualProjectOrder ? '拖动调整项目顺序' : '当前使用自动排序'}"><span class="project-drag-grip" aria-hidden="true">⠿</span><span class="project-dot ${index % 2 ? 'violet' : 'blue'}"></span><b title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</b><em>${count}</em></button>`;
  }).join('');
  $('#projectSortButton').classList.toggle('active', !manualProjectOrder);
  bindProjectNavigationDrag();
  $('#projectSelect').innerHTML = projects.map(project => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}${project.status === 'archived' ? '（已归档）' : ''}</option>`).join('');
  $('.storage-path').textContent = window.workbenchDataDir || 'workbench-data';
}

async function persistProjectOrder() {
  const visible = $$('.project-nav-item', $('#projectLinks')).map(item => item.dataset.projectId);
  const order = [...visible, ...projects.map(project => project.id).filter(id => !visible.includes(id))];
  try {
    configData.project_sort = await api('/project-sort', {method:'PUT', body:JSON.stringify({mode:'custom', order})});
    const positions = new Map(order.map((id, index) => [id, index]));
    projects.sort((a, b) => (positions.get(a.id) ?? 999999) - (positions.get(b.id) ?? 999999));
    notify('项目顺序已保存', '当前使用手动排序');
  } catch (error) { notify('项目顺序保存失败', error.message, true); await refreshData(); }
}

function bindProjectNavigationDrag() {
  const links = $$('.project-nav-item', $('#projectLinks'));
  if ((configData?.project_sort?.mode || 'custom') !== 'custom') return;
  let changed = false;
  links.forEach(link => {
    link.addEventListener('dragstart', event => { draggedProjectLink = link; changed = false; link.classList.add('project-link-dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', link.dataset.projectId); });
    link.addEventListener('dragover', event => {
      event.preventDefault();
      if (!draggedProjectLink || draggedProjectLink === link) return;
      const rect = link.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) link.before(draggedProjectLink); else link.after(draggedProjectLink);
      changed = true;
    });
    link.addEventListener('drop', async event => { event.preventDefault(); if (changed) await persistProjectOrder(); changed = false; });
    link.addEventListener('dragend', () => { link.classList.remove('project-link-dragging'); if (changed) persistProjectOrder(); draggedProjectLink = null; changed = false; });
  });
}

function loadHomeLayout() {
  return homeCore.load(localStorage, HOME_LAYOUT_STORAGE_KEY, HOME_LAYOUT_LEGACY_KEY);
}

function normalizeHomeLayout(layout) {
  return homeCore.normalizeLayout(layout);
}

function saveHomeLayout() {
  homeLayout = homeCore.save(localStorage, HOME_LAYOUT_STORAGE_KEY, homeLayout);
}

function createHomeColumnId() {
  return `home_column_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function homeLayoutItemCount(layout = homeLayout) {
  return homeCore.itemCount(layout);
}

function homeRecordIsOverdue(record) {
  if (!record.due || record.completed) return false;
  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return record.due < localToday;
}

function homeItemHtml(record) {
  const priorityClass = record.priority === '紧急' ? 'urgent' : record.priority === '高' ? 'high' : 'normal';
  const project = projects.find(item => item.id === record.project_id);
  const dueClass = homeRecordIsOverdue(record) ? ' overdue' : '';
  const completeButton = record.type === 'todo' ? `<button type="button" class="home-card-check" data-home-complete="${escapeHtml(record.id)}" aria-label="${record.completed ? '恢复待办' : '完成待办'}" title="${record.completed ? '恢复待办' : '标记为完成'}">✓</button>` : '';
  return `<div class="home-list-item ${record.completed ? 'completed' : ''}" draggable="true" data-record-id="${escapeHtml(record.id)}" data-home-item="${escapeHtml(record.id)}"><span class="home-item-grip" title="拖动条目">⠿</span>${completeButton || typeIcon(record)}<span class="home-item-content"><strong>${escapeHtml(record.title)}</strong><small><span><i class="project-dot" style="background:${safeColor(project?.color, '#4d78e8')}"></i>${escapeHtml(project?.name || '未归属')}</span><span class="home-item-due${dueClass}">◷ ${escapeHtml(formatDate(record.due))}</span></small></span><span class="priority ${priorityClass}">${escapeHtml(record.priority || '普通')}</span><button type="button" class="home-item-remove" data-home-remove="${escapeHtml(record.id)}" aria-label="移出首页" title="移出首页">×</button></div>`;
}

function statusWatchItemHtml(record) {
  const project = projects.find(item => item.id === record.project_id);
  const dueClass = homeRecordIsOverdue(record) ? ' overdue' : '';
  return `<div class="home-list-item status-watch-item ${record.completed ? 'completed' : ''}" draggable="true" data-record-id="${escapeHtml(record.id)}" data-status-watch-item="${escapeHtml(record.id)}" title="拖到右侧分栏，将此条目添加到首页布局"><span class="home-item-grip" aria-hidden="true">⠿</span>${typeIcon(record)}<span class="home-item-content"><strong>${escapeHtml(record.title)}</strong><small><span><i class="project-dot" style="background:${safeColor(project?.color, '#4d78e8')}"></i>${escapeHtml(project?.name || '未归属')}</span><span class="home-item-due${dueClass}">◷ ${escapeHtml(formatDate(record.due))}</span></small></span>${statusChipHtml(record)}</div>`;
}

function statusWatchOptions() {
  const options = new Map();
  const activeProjectIds = new Set(projects.filter(project => project.status !== 'archived').map(project => project.id));
  const add = (name, color = '#64748b') => {
    const normalized = String(name || '').trim();
    if (!normalized) return;
    const option = options.get(normalized) || {name:normalized, colors:new Map(), count:0};
    const safe = safeColor(color);
    option.colors.set(safe, (option.colors.get(safe) || 0) + 1);
    options.set(normalized, option);
  };
  (configData?.workflow_templates || []).forEach(workflow => {
    ['issue','todo'].forEach(type => (workflow.statuses?.[type] || []).forEach(status => add(status.name, status.color)));
  });
  records.filter(record => ['issue','todo'].includes(record.type) && activeProjectIds.has(record.project_id)).forEach(record => {
    add(record.status, recordStatusColor(record));
    if (record.status && options.has(record.status)) options.get(record.status).count += 1;
  });
  (homeLayout.statusWatch || []).forEach(status => add(status));
  return [...options.values()].map(option => ({
    name:option.name,
    count:option.count,
    color:[...option.colors].sort((a, b) => b[1] - a[1])[0]?.[0] || '#64748b',
  })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

function updateStatusWatchSelectionCount() {
  const selected = $$('#statusWatchOptions input:checked').length;
  $('#statusWatchSelectionCount').textContent = `已选择 ${selected} 个状态`;
}

function openStatusWatchDialog() {
  statusWatchDraft = new Set(homeLayout.statusWatch || []);
  const options = statusWatchOptions();
  $('#statusWatchOptions').innerHTML = options.length ? options.map(option => `<label class="status-watch-option" style="--status-color:${option.color}"><input type="checkbox" value="${escapeHtml(option.name)}" ${statusWatchDraft.has(option.name) ? 'checked' : ''}><i></i><span><strong>${escapeHtml(option.name)}</strong><small>${option.count} 个条目</small></span></label>`).join('') : '<div class="empty-state">还没有可选择的问题或待办状态</div>';
  updateStatusWatchSelectionCount();
  $('#statusWatchDialog').showModal();
}

function bindHomeLayoutDrag() {
  const board = $('#homeLayoutGrid');
  const persistFromBoard = () => {
    homeLayout = homeCore.fromBoard(homeLayout, $$('[data-home-column]', board).map(column => ({
      id:column.dataset.homeColumn,
      items:$$('[data-home-item]', column).map(item => item.dataset.homeItem),
    })));
    saveHomeLayout();
  };
  $$('[data-status-watch-item]', board).forEach(item => {
    item.addEventListener('dragstart', event => {
      draggedStatusWatchRecordId = item.dataset.statusWatchItem;
      item.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('text/plain', draggedStatusWatchRecordId);
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      $$('[data-home-column-items]', board).forEach(list => list.classList.remove('drag-over'));
      draggedStatusWatchRecordId = '';
    });
  });
  $$('[data-home-item]', board).forEach(item => {
    item.addEventListener('dragstart', event => {
      if (event.target.closest('button')) { event.preventDefault(); return; }
      draggedHomeItem = item;
      item.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', item.dataset.homeItem);
    });
    item.addEventListener('dragover', event => {
      event.preventDefault();
      if (!draggedHomeItem || draggedHomeItem === item) return;
      const rect = item.getBoundingClientRect();
      if (event.clientY > rect.top + rect.height / 2) item.after(draggedHomeItem); else item.before(draggedHomeItem);
    });
    item.addEventListener('dragend', () => {
      $$('.home-list-item', board).forEach(row => row.classList.remove('dragging'));
      persistFromBoard(); draggedHomeItem = null;
      renderDashboard();
    });
  });
  $$('[data-home-column-items]', board).forEach(list => {
    list.addEventListener('dragover', event => {
      if (draggedStatusWatchRecordId) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        list.classList.add('drag-over');
        return;
      }
      if (draggedHomeItem) { event.preventDefault(); list.classList.add('drag-over'); if (!event.target.closest('[data-home-item]')) list.append(draggedHomeItem); }
    });
    list.addEventListener('dragleave', event => { if (!list.contains(event.relatedTarget)) list.classList.remove('drag-over'); });
    list.addEventListener('drop', event => {
      event.preventDefault();
      list.classList.remove('drag-over');
      if (!draggedStatusWatchRecordId) return;
      const recordId = draggedStatusWatchRecordId;
      const targetColumn = homeLayout.columns.find(column => column.id === list.dataset.homeColumnItems);
      if (!targetColumn) return;
      homeLayout.columns.forEach(column => { column.items = column.items.filter(id => id !== recordId); });
      const targetItem = event.target.closest('[data-home-item]');
      const targetIndex = targetItem ? targetColumn.items.indexOf(targetItem.dataset.homeItem) : -1;
      if (targetIndex >= 0) {
        const rect = targetItem.getBoundingClientRect();
        targetColumn.items.splice(targetIndex + (event.clientY > rect.top + rect.height / 2 ? 1 : 0), 0, recordId);
      } else targetColumn.items.push(recordId);
      draggedStatusWatchRecordId = '';
      saveHomeLayout();
      renderDashboard();
      notify('已添加到首页分栏', `条目已放入「${targetColumn.title}」，状态关注栏保持不变`);
    });
  });
  $$('[data-home-column-drag]', board).forEach(handle => {
    const column = handle.closest('[data-home-column]');
    handle.addEventListener('dragstart', event => { if (event.target.closest('button')) { event.preventDefault(); return; } draggedHomeColumn = column; column.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', column.dataset.homeColumn); });
    handle.addEventListener('dragend', () => { $$('.home-column', board).forEach(item => item.classList.remove('dragging', 'drag-target')); persistFromBoard(); draggedHomeColumn = null; renderDashboard(); });
  });
  $$('[data-home-column]', board).forEach(column => column.addEventListener('dragover', event => {
    if (!draggedHomeColumn || draggedHomeColumn === column || draggedHomeItem) return;
    event.preventDefault(); column.classList.add('drag-target');
    const rect = column.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2 || (Math.abs(event.clientY - (rect.top + rect.height / 2)) < rect.height * .4 && event.clientX > rect.left + rect.width / 2);
    if (after) column.after(draggedHomeColumn); else column.before(draggedHomeColumn);
  }));
}

function renderDashboard() {
  const available = new Map(records.filter(record => ['issue', 'todo'].includes(record.type)).map(record => [record.id, record]));
  const selected = homeLayout.columns.flatMap(column => column.items.map(id => available.get(id)).filter(Boolean));
  const watchedStatuses = new Set(homeLayout.statusWatch || []);
  const activeProjectIds = new Set(projects.filter(project => project.status !== 'archived').map(project => project.id));
  const projectPositions = new Map(projects.map((project, index) => [project.id, index]));
  const watchedRecords = records.filter(record => ['issue','todo'].includes(record.type) && activeProjectIds.has(record.project_id) && watchedStatuses.has(record.status)).sort((a, b) => (projectPositions.get(a.project_id) ?? 999999) - (projectPositions.get(b.project_id) ?? 999999) || String(b.updated || '').localeCompare(String(a.updated || '')));
  const now = new Date();
  $('#homeDateLabel').textContent = new Intl.DateTimeFormat('zh-CN', {year:'numeric', month:'long', day:'numeric', weekday:'long'}).format(now);
  const overdue = selected.filter(homeRecordIsOverdue).length;
  const unfinished = selected.filter(record => !record.completed).length;
  $('#homeSummary').textContent = selected.length ? `首页放置了 ${selected.length} 项工作，${unfinished} 项尚未完成${overdue ? `，其中 ${overdue} 项已逾期` : ''}。` : '把重要的问题和待办放在这里，集中处理。';
  $('#homeLayoutCount').textContent = `${selected.length} 项内容`;
  const watchedVisible = statusWatchExpanded ? watchedRecords : watchedRecords.slice(0, 8);
  const watchedRemaining = Math.max(0, watchedRecords.length - 8);
  const watchedToggle = watchedRemaining ? `<button type="button" class="home-column-toggle" id="toggleStatusWatch" aria-expanded="${statusWatchExpanded}">${statusWatchExpanded ? '收起，仅显示前 8 条' : `展开其余 ${watchedRemaining} 条`}<span>${statusWatchExpanded ? '↑' : '↓'}</span></button>` : '';
  const watchedEmpty = watchedStatuses.size ? '当前没有符合所选状态的条目' : '选择需要关注的状态，自动汇总所有项目中的匹配条目';
  const watchedColumn = `<section class="home-column status-watch-column"><header><span class="status-watch-pin" aria-hidden="true">⌖</span><h3>状态关注</h3><em>${watchedRecords.length}</em><button type="button" class="secondary-button status-watch-configure" id="configureStatusWatch">配置状态</button></header><div class="status-watch-tags">${(homeLayout.statusWatch || []).map(status => `<span>${escapeHtml(status)}</span>`).join('') || '<small>尚未选择状态</small>'}</div><div class="home-column-items">${watchedVisible.map(statusWatchItemHtml).join('') || `<div class="home-column-empty">${watchedEmpty}<button type="button" class="secondary-button" id="emptyConfigureStatusWatch">立即配置</button></div>`}</div>${watchedToggle}</section>`;
  $('#homeLayoutGrid').innerHTML = watchedColumn + homeLayout.columns.map(column => {
    const columnRecords = column.items.map(id => available.get(id)).filter(Boolean);
    const expanded = expandedHomeColumns.has(column.id);
    const visibleRecords = expanded ? columnRecords : columnRecords.slice(0, 5);
    const remaining = Math.max(0, columnRecords.length - 5);
    const toggle = remaining ? `<button type="button" class="home-column-toggle" data-home-column-toggle="${escapeHtml(column.id)}" aria-expanded="${expanded}">${expanded ? '收起，仅显示前 5 条' : `展开其余 ${remaining} 条`}<span>${expanded ? '↑' : '↓'}</span></button>` : '';
    return `<section class="home-column ${expanded ? 'expanded' : ''}" data-home-column="${escapeHtml(column.id)}"><header draggable="true" data-home-column-drag><span class="home-column-grip">⠿</span><h3>${escapeHtml(column.title)}</h3><em>${columnRecords.length}</em><button type="button" class="home-column-add" data-home-column-add="${escapeHtml(column.id)}" aria-label="向此分栏添加条目" title="添加条目">＋</button><button type="button" class="column-menu-button home-column-menu" data-home-column-menu="${escapeHtml(column.id)}" aria-label="分栏操作" title="分栏操作">•••</button></header><div class="home-column-items" data-home-column-items="${escapeHtml(column.id)}">${visibleRecords.map(homeItemHtml).join('') || '<div class="home-column-empty">拖动条目到这里，或点击标题栏的“＋”添加</div>'}</div>${toggle}</section>`;
  }).join('');
  $('#homeLayoutGrid').hidden = false;
  $('#homeLayoutEmpty').hidden = true;
  bindHomeLayoutDrag();
}

function globalStatusGroups(recordType) {
  const typeRecords = records.filter(record => record.type === recordType);
  const groups = new Map();
  typeRecords.forEach(record => {
    const name = record.status || '未设置状态';
    const current = groups.get(name) || {name, count:0, colors:new Map()};
    const color = recordStatusColor(record);
    current.count += 1;
    current.colors.set(color, (current.colors.get(color) || 0) + 1);
    groups.set(name, current);
  });
  return [...groups.values()].map(group => ({
    name:group.name,
    count:group.count,
    color:[...group.colors].sort((a, b) => b[1] - a[1])[0]?.[0] || '#64748b',
    percent:typeRecords.length ? Math.round(group.count / typeRecords.length * 100) : 0,
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
}

function renderGlobalStats() {
  const workRecords = records.filter(record => ['issue', 'todo'].includes(record.type));
  const completed = workRecords.filter(record => record.completed).length;
  const completionRate = workRecords.length ? Math.round(completed / workRecords.length * 100) : 0;
  const activeProjects = projects.filter(project => project.status !== 'archived').length;
  const projectStatus = status => ({active:'进行中', paused:'已暂停', archived:'已归档'}[status] || status || '进行中');
  const projectStatusClass = status => status === 'archived' ? 'archived' : status === 'paused' ? 'paused' : 'active';
  const projectRows = projects.map(project => {
    const items = records.filter(record => record.project_id === project.id && ['issue', 'todo'].includes(record.type));
    const issueCount = items.filter(record => record.type === 'issue').length;
    const todoCount = items.filter(record => record.type === 'todo').length;
    const doneCount = items.filter(record => record.completed).length;
    const progress = items.length ? Math.round(doneCount / items.length * 100) : 0;
    return `<button type="button" class="global-project-row" data-global-stats-project="${escapeHtml(project.id)}"><span class="project-avatar" style="--project-color:${safeColor(project.color)}">${escapeHtml(project.name.slice(0, 1))}</span><span class="global-project-copy"><span><strong>${escapeHtml(project.name)}</strong><em class="global-project-status ${projectStatusClass(project.status)}">${escapeHtml(projectStatus(project.status))}</em></span><small>${issueCount} 个问题 · ${todoCount} 个待办 · ${doneCount} 项已完成</small><i><b style="width:${progress}%"></b></i></span><span class="global-project-progress"><strong>${progress}%</strong><small>完成度</small></span><span class="global-project-open">›</span></button>`;
  }).join('') || '<div class="global-stats-empty">还没有项目</div>';
  const statusSection = (recordType, title) => {
    const groups = globalStatusGroups(recordType);
    return `<section class="global-status-panel"><header><h3>${title}</h3><span>${groups.reduce((sum, group) => sum + group.count, 0)} 条</span></header><div>${groups.map(group => `<div class="global-status-row" style="--status-color:${safeColor(group.color)}"><span><i></i><strong>${escapeHtml(group.name)}</strong></span><b><i style="width:${group.percent}%"></i></b><em>${group.count}</em><small>${group.percent}%</small></div>`).join('') || '<div class="global-stats-empty">暂无记录</div>'}</div></section>`;
  };
  $('#globalStatsContent').innerHTML = `<div class="global-stats-summary"><div><strong>${projects.length}</strong><span>全部项目</span><small>${activeProjects} 个未归档</small></div><div><strong>${workRecords.filter(record => record.type === 'issue').length}</strong><span>问题</span><small>${workRecords.filter(record => record.type === 'issue' && !record.completed).length} 个未完成</small></div><div><strong>${workRecords.filter(record => record.type === 'todo').length}</strong><span>待办</span><small>${workRecords.filter(record => record.type === 'todo' && !record.completed).length} 个未完成</small></div><div><strong>${completionRate}%</strong><span>整体完成度</span><small>${completed} / ${workRecords.length} 项</small></div></div><section class="global-project-panel"><header><h3>项目情况</h3><span>点击项目查看详情</span></header><div class="global-project-list">${projectRows}</div></section><div class="global-status-grid">${statusSection('issue', '问题状态')}${statusSection('todo', '待办状态')}</div>`;
}

function openGlobalStats() {
  renderGlobalStats();
  $('#globalStatsDialog').showModal();
}

function renderHomeLayoutPicker() {
  const query = $('#homeLayoutSearch').value.trim().toLowerCase();
  const type = $('#homeLayoutType').value;
  const projectId = $('#homeLayoutProject').value;
  const statusSelect = $('#homeLayoutStatus');
  const previousStatus = statusSelect.value;
  const availableStatuses = [...new Set(records.filter(record => ['issue', 'todo'].includes(record.type) && (!projectId || record.project_id === projectId) && (!type || record.type === type)).map(record => record.status).filter(Boolean))];
  statusSelect.innerHTML = `<option value="">全部状态</option>${availableStatuses.map(status => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`).join('')}`;
  statusSelect.value = availableStatuses.includes(previousStatus) ? previousStatus : '';
  const status = statusSelect.value;
  const eligible = records.filter(record => ['issue', 'todo'].includes(record.type) && (!projectId || record.project_id === projectId) && (!type || record.type === type) && (!status || record.status === status) && (!query || `${record.title} ${record.id}`.toLowerCase().includes(query)));
  if (!homeLayoutDraft.columns.some(column => column.id === homeLayoutTargetColumnId)) homeLayoutTargetColumnId = homeLayoutDraft.columns[0]?.id || '';
  homeLayoutVisibleRecordIds = eligible.map(record => record.id);
  const assignment = new Map(homeLayoutDraft.columns.flatMap(column => column.items.map(id => [id, column.id])));
  const columnNames = new Map(homeLayoutDraft.columns.map(column => [column.id, column.title]));
  $('#homeLayoutTargetTabs').innerHTML = homeLayoutDraft.columns.map(column => `<button type="button" class="${column.id === homeLayoutTargetColumnId ? 'active' : ''}" data-home-target-column="${escapeHtml(column.id)}"><span>${escapeHtml(column.title)}</span><em>${column.items.length}</em></button>`).join('');
  $('#homeLayoutSelectedCount').textContent = `首页已选择 ${homeLayoutItemCount(homeLayoutDraft)} 项`;
  $('#homeLayoutVisibleCount').textContent = `当前显示 ${eligible.length} 项，点击整行即可快速选择`;
  const selectAll = $('#selectAllHomeItems');
  const assignedToTarget = eligible.filter(record => assignment.get(record.id) === homeLayoutTargetColumnId).length;
  selectAll.checked = Boolean(eligible.length) && assignedToTarget === eligible.length;
  selectAll.indeterminate = assignedToTarget > 0 && assignedToTarget < eligible.length;
  selectAll.disabled = !eligible.length || !homeLayoutTargetColumnId;
  $('#homeLayoutPicker').innerHTML = eligible.length ? eligible.map(record => {
    const columnId = assignment.get(record.id) || '';
    const inTarget = columnId === homeLayoutTargetColumnId;
    return `<label class="home-layout-option ${columnId ? 'selected' : ''} ${inTarget ? 'target-selected' : ''}"><input type="checkbox" data-home-quick-pick="${escapeHtml(record.id)}" ${inTarget ? 'checked' : ''}>${typeIcon(record)}<span><strong>${escapeHtml(record.title)}</strong><small>${escapeHtml(record.id)} · ${escapeHtml(projectName(record.project_id))} · ${escapeHtml(record.status || '')}</small></span><span class="home-layout-option-state"><em>${record.completed ? '已完成' : escapeHtml(record.priority || '普通')}</em><b>${columnId ? escapeHtml(columnNames.get(columnId) || '其他分栏') : '未加入'}</b></span></label>`;
  }).join('') : '<div class="empty-state">没有符合条件的问题或待办</div>';
}

function openHomeLayoutDialog(preferredColumnId = '') {
  if (!homeLayout.columns.length) { notify('请先新建分栏', '建立分栏后才能向首页添加内容', true); return; }
  homeLayoutDraft = JSON.parse(JSON.stringify(homeLayout));
  homeLayoutTargetColumnId = homeLayoutDraft.columns.some(column => column.id === preferredColumnId) ? preferredColumnId : (homeLayoutDraft.columns[0]?.id || '');
  $('#homeLayoutSearch').value = '';
  $('#homeLayoutType').value = '';
  $('#homeLayoutStatus').innerHTML = '<option value="">全部状态</option>';
  $('#homeLayoutProject').innerHTML = `<option value="">全部项目</option>${projects.filter(project => project.status !== 'archived').map(project => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`).join('')}`;
  renderHomeLayoutPicker();
  $('#homeLayoutDialog').showModal();
  setTimeout(() => $('#homeLayoutSearch').focus(), 20);
}

async function addHomeColumn() {
  const title = await appPrompt({title:'新增首页分栏', message:'分栏用于归纳不同阶段或主题的工作。', confirmText:'创建分栏', input:{label:'分栏名称', placeholder:'例如：本周重点、等待处理'}});
  if (!title?.trim()) return;
  homeLayout.columns.push({id:createHomeColumnId(), title:title.trim().slice(0, 30), items:[]});
  saveHomeLayout(); renderDashboard(); notify(`已创建分栏：${title.trim()}`, '可通过“自定义布局”向分栏添加内容');
}

function openHomeColumnMenu(button, columnId) {
  const column = homeLayout.columns.find(item => item.id === columnId);
  if (!column) return;
  showKanbanMenu(button, `<div class="context-menu-title">${escapeHtml(column.title)}</div><button data-home-menu-action="rename" data-home-menu-column="${escapeHtml(column.id)}"><i class="sort-rule-icon">✎</i>重命名分栏</button><div class="context-menu-separator"></div><button class="danger-item" data-home-menu-action="delete" data-home-menu-column="${escapeHtml(column.id)}">删除分栏</button>`);
}

async function renameHomeColumn(columnId) {
  const column = homeLayout.columns.find(item => item.id === columnId);
  if (!column) return;
  const title = await appPrompt({title:'重命名首页分栏', confirmText:'保存名称', input:{label:'分栏名称', value:column.title}});
  if (title?.trim()) { column.title = title.trim().slice(0, 30); saveHomeLayout(); renderDashboard(); }
}

async function deleteHomeColumn(columnId) {
  const column = homeLayout.columns.find(item => item.id === columnId);
  if (!column) return;
  const confirmed = await appConfirm({title:`删除分栏「${column.title}」？`, message:column.items.length ? `其中 ${column.items.length} 项内容将同时从首页移出。` : '这个分栏当前没有内容。', detail:'问题和待办记录本身不会被删除。', confirmText:'删除分栏', danger:true});
  if (confirmed) { homeLayout.columns = homeLayout.columns.filter(item => item.id !== column.id); expandedHomeColumns.delete(column.id); saveHomeLayout(); renderDashboard(); notify('首页分栏已删除', '记录本身未受影响'); }
}

function markdownToPlainText(markdown = '', maxLength = 110, title = '') {
  return markdownCore.markdownToPlainText(markdown, maxLength, title, referenceTarget);
}

function cardHtml(record, extraClass = '') {
  const priorityClass = record.priority === '紧急' ? 'urgent' : record.priority === '高' ? 'high' : 'normal';
  const summary = markdownToPlainText(record.body_preview ?? record.body, 110, record.title);
  return `<article class="kanban-card ${extraClass}" draggable="true" style="--status-color:${recordStatusColor(record)}" data-record-id="${record.id}"><div class="card-top"><span class="priority ${priorityClass}">${escapeHtml(record.priority)}</span><button type="button" class="card-menu-button" data-card-menu="${escapeHtml(record.id)}" aria-label="记录操作" title="记录操作">•••</button></div><h3>${escapeHtml(record.title)}</h3>${summary ? `<p>${escapeHtml(summary)}</p>` : ''}<div class="tag-row">${(record.tags || []).map(projectTagHtml).join('')}</div><footer><span class="${record.due ? 'overdue' : ''}">◷ ${formatDate(record.due)}</span><span>${record.id}</span></footer></article>`;
}

function recordSortKeys(tab = projectTab) {
  return projectViewCore.recordSortKeys(tab);
}

function sortRecordsByMode(items, mode, savedOrder = []) {
  return projectViewCore.sortRecords(items, mode, savedOrder);
}

function sortProjectRecords(items, project) {
  const keys = recordSortKeys();
  return keys ? sortRecordsByMode(items, project[keys.sort] || 'manual', Array.isArray(project[keys.order]) ? project[keys.order] : []) : items;
}

function formatFileSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

function assetIcon(mime = '', name = '') {
  if (mime.startsWith('image/')) return '▧';
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return '▶';
  if (/zip|rar|7z|tar|gzip/i.test(`${mime} ${name}`)) return '▦';
  if (/pdf|word|text|sheet|excel|presentation/i.test(mime)) return '▤';
  return '◇';
}

function browserCanPreviewAttachment(mime = '', name = '') {
  return /^(?:image|audio|video)\//i.test(mime)
    || mime.toLowerCase() === 'application/pdf'
    || /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|m4a|mp3|ogg|wav|mp4|webm|pdf)$/i.test(name);
}

async function openRecordAttachment(recordId, name, mime = '') {
  if (recordId.startsWith('DOC-')) { window.open(`/api/attachments/${encodeURIComponent(recordId)}/${encodeURIComponent(name)}`, '_blank'); return; }
  if (browserCanPreviewAttachment(mime, name)) {
    window.open(`/api/attachments/${encodeURIComponent(recordId)}/${encodeURIComponent(name)}`, '_blank');
    return;
  }
  try {
    const result = await api(`/records/${encodeURIComponent(recordId)}/attachments/${encodeURIComponent(name)}/open-external`, {method:'POST'});
    notify(`已使用${result.application}打开`, result.file);
  } catch (error) {
    notify('无法打开附件', error.message, true);
  }
}

async function openProjectAttachment(projectId, assetId, name, mime = '') {
  if (browserCanPreviewAttachment(mime, name)) {
    window.open(`/api/project-assets/${encodeURIComponent(projectId)}/${encodeURIComponent(assetId)}`, '_blank');
    return;
  }
  try {
    const result = await api(`/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/open-external`, {method:'POST'});
    notify(`已使用${result.application}打开`, result.file || name);
  } catch (error) {
    notify('无法打开附件', error.message, true);
  }
}

function recordAttachmentItems(projectRecords) {
  return projectRecords.flatMap(record => (record.attachments || []).map(raw => {
    try { const item = typeof raw === 'string' ? JSON.parse(raw) : raw; return {source:'record', record, item, category:item.category || ''}; }
    catch { return null; }
  }).filter(Boolean));
}

async function loadProjectAssets(projectId, {force = false} = {}) {
  if (!force && projectAssetProjectId === projectId) return projectAssetLibrary;
  const request = requestRegistry.begin('project-assets', projectId);
  try {
    const [library, categories, recordSummaries] = await Promise.all([
      api(`/projects/${encodeURIComponent(projectId)}/assets`),
      api(`/projects/${encodeURIComponent(projectId)}/asset-categories`),
      api(`/records?summary=1&project=${encodeURIComponent(projectId)}&attachments=1`),
    ]);
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return [];
    projectAssetProjectId = projectId;
    projectAssetLibrary = library;
    projectAssetCategories = categories;
    projectAssetRecords = recordSummaries;
  }
  catch (error) {
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return [];
    projectAssetProjectId = projectId;
    projectAssetLibrary = [];
    projectAssetCategories = [];
    projectAssetRecords = [];
    notify('无法读取项目附件', error.message, true);
  }
  return projectAssetLibrary;
}

function assetCategoryMeta(name) {
  return projectAssetCategories.find(item => item.name === name) || {name:name || '无分类', tag:''};
}

function assetCategoryColor(name) {
  const linkedTag = assetCategoryMeta(name).tag;
  return safeColor((configData?.tags || []).find(tag => tag.name === linkedTag)?.color, '#64748b');
}

function assetSelectionAttributes(entry) {
  if (entry.source === 'project') return `data-asset-source="project" data-asset-id="${escapeHtml(entry.item.id)}"`;
  return `data-asset-source="record" data-record-id="${escapeHtml(entry.record.id)}" data-asset-name="${escapeHtml(entry.item.name)}"`;
}

function assetCategoryRowHtml(category = null) {
  const tagOptions = [`<option value="">不关联标签</option>`, ...(configData?.tags || []).map(tag => `<option value="${escapeHtml(tag.name)}" ${tag.name === category?.tag ? 'selected' : ''}>${escapeHtml(tag.name)}</option>`)].join('');
  return `<div class="asset-category-editor-row" data-asset-category-row ${category ? `data-category-name="${escapeHtml(category.name)}"` : 'data-new-category="true"'}><span class="asset-category-color" style="--asset-category-color:${category ? assetCategoryColor(category.name) : '#64748b'}"></span>${category ? `<strong>${escapeHtml(category.name)}</strong>` : '<input class="asset-new-category-name" placeholder="输入分类名称" maxlength="40">'}<label><span>关联标签</span><select class="asset-category-tag">${tagOptions}</select></label><button type="button" class="icon-button remove-asset-category" aria-label="删除分类" title="删除分类">×</button></div>`;
}

function openAssetCategoryManager() {
  $('#assetCategoryEditor').innerHTML = projectAssetCategories.length ? projectAssetCategories.map(assetCategoryRowHtml).join('') : '<div class="empty-state asset-category-empty">还没有分类，可以创建第一个分类。</div>';
  $('#assetCategoryDialog').showModal();
}

async function changeIndependentAssetCategory() {
  const projectId = selectedProjectId;
  const rows = $$('[data-asset-category-row]', $('#assetCategoryEditor'));
  if (rows.length !== projectAssetCategories.length || rows.some((row, index) => row.dataset.categoryName !== projectAssetCategories[index]?.name || $('.asset-category-tag', row).value !== projectAssetCategories[index]?.tag)) {
    notify('请先保存或取消旧分类编辑', '独立附件操作会重新读取项目分类', true);
    return;
  }
  const actions = {create:'新建分类', rename:'重命名', delete:'删除分类', reorder:'调整顺序'};
  const choices = values => Object.entries(values).map(([value, label]) => ({value, label}));
  const operation = await appPrompt({title:'独立附件分类操作', input:{readOnly:true, choices:choices(actions)}});
  if (!operation) return;
  const names = projectAssetCategories.map(category => category.name);
  const chooseCategory = (title, available) => appPrompt({title, input:{readOnly:true, choices:available.map(name => ({value:name, label:name}))}});
  const name = operation === 'create' ? (await appPrompt({title:'新建独立附件分类', input:{label:'分类名称'}}))?.trim() : names.length ? await chooseCategory('选择具体分类', names) : null;
  if (!name) return;
  const selection = {family:'project_attachment_category', project_id:projectId, name};
  if (operation === 'rename') {
    selection.new_name = (await appPrompt({title:'重命名独立附件分类', input:{label:'新名称', value:name}}))?.trim();
    if (!selection.new_name || selection.new_name === name) return;
  } else if (operation === 'reorder') {
    if (names.length < 2) return;
    selection.anchor = await chooseCategory('选择相对位置的分类', names.filter(category => category !== name));
    if (!selection.anchor) return;
    selection.position = await appPrompt({title:'选择位置', input:{readOnly:true, choices:choices({before:'移到该分类前面', after:'移到该分类后面'})}});
    if (!selection.position) return;
  }
  if (selectedProjectId !== projectId) return;
  try {
    const result = await categoryCommand(operation, selection);
    if (!result || selectedProjectId !== projectId) return;
    $('#assetCategoryDialog').close();
    await reloadProjectAssetPage(projectId);
    if (selectedProjectId === projectId) openAssetCategoryManager();
  } catch (error) { notify('分类变更失败', error.message, true); }
}

async function saveAssetCategories() {
  const categories = $$('[data-asset-category-row]', $('#assetCategoryEditor')).map(row => ({
    name:row.dataset.categoryName || $('.asset-new-category-name', row)?.value.trim() || '',
    tag:$('.asset-category-tag', row)?.value || '',
  })).filter(item => item.name);
  const projectId = selectedProjectId;
  const request = requestRegistry.begin('project-asset-categories', projectId);
  const button = $('#saveAssetCategories'); button.disabled = true; button.textContent = '正在保存…';
  try {
    const savedCategories = await api(`/projects/${encodeURIComponent(projectId)}/asset-categories`, {method:'PUT', body:JSON.stringify({categories})});
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return true;
    projectAssetCategories = savedCategories;
    $('#assetCategoryDialog').close();
    await reloadProjectAssetPage(projectId);
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return true;
    notify('附件分类已保存', `当前共有 ${projectAssetCategories.length} 个分类`);
    return true;
  } catch (error) {
    if (requestRegistry.isCurrent(request) && selectedProjectId === projectId) notify('分类保存失败', error.message, true);
    return false;
  }
  finally { button.disabled = false; button.textContent = '保存分类'; }
}

function updateAssetBatchToolbar() {
  const selected = selectedAssetPayloads();
  const count = selected.length;
  const label = $('#assetSelectionCount'); if (label) label.textContent = count ? `已选择 ${count} 个附件` : '尚未选择附件';
  ['#batchAssetCategory','#applyBatchAssetCategory','#deleteSelectedAssets'].forEach(selector => { const element = $(selector); if (element) element.disabled = !count; });
  const all = $$('.project-asset-select');
  const selectAll = $('#selectAllProjectAssets');
  if (selectAll) { selectAll.checked = Boolean(all.length) && all.every(input => input.checked); selectAll.indeterminate = count > 0 && count < all.length; }
}

async function reloadProjectAssetPage(projectId = selectedProjectId) {
  await refreshData();
  if (selectedProjectId !== projectId) return;
  await loadProjectAssets(projectId, {force:true});
  if (selectedProjectId === projectId && projectTab === 'assets') renderProjectPage();
}

async function applyAssetCategory(selections, category) {
  const normalized = category === '__uncategorized__' ? '' : category;
  const projectId = selectedProjectId;
  const request = requestRegistry.begin('project-asset-mutation', projectId);
  const result = await api('/assets/batch', {method:'PATCH', body:JSON.stringify({project_id:projectId, selections, category:normalized})});
  if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return result;
  await reloadProjectAssetPage(projectId);
  if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return result;
  notify('附件分类已更新', `${result.updated} 个附件 → ${normalized || '无分类'}`);
  return result;
}

async function deleteAssetsWithConfirmation(selections) {
  if (!selections.length) return false;
  const confirmed = await appConfirm({title:selections.length > 1 ? `删除所选 ${selections.length} 个附件？` : '删除这个附件？', message:'附件文件将从项目目录中永久删除。', detail:'记录附件对应的 Markdown 引用也会同步移除，此操作无法从回收站恢复。', confirmText:'确认删除', danger:true});
  if (!confirmed) return false;
  const projectId = selectedProjectId;
  const request = requestRegistry.begin('project-asset-mutation', projectId);
  try {
    const result = await api('/assets/batch', {method:'DELETE', body:JSON.stringify({project_id:projectId, selections})});
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== projectId) return true;
    await reloadProjectAssetPage(projectId);
    if (requestRegistry.isCurrent(request) && selectedProjectId === projectId) notify(`已删除 ${result.deleted} 个附件`, '附件文件和关联信息已同步更新');
    return true;
  } catch (error) {
    if (requestRegistry.isCurrent(request) && selectedProjectId === projectId) notify('附件删除失败', error.message, true);
    return false;
  }
}

function selectedAssetPayloads() {
  return $$('.project-asset-select:checked').map(assetPayloadFromInput);
}

function assetPayloadFromInput(input) {
  return input.dataset.assetSource === 'project'
    ? {source:'project', id:input.dataset.assetId}
    : {source:'record', record_id:input.dataset.recordId, name:input.dataset.assetName};
}

function projectAssetCardHtml(entry, categories) {
  const item = entry.item;
  const category = entry.category || '';
  const color = assetCategoryColor(category);
  const options = [`<option value="" ${!category ? 'selected' : ''}>无分类</option>`, ...categories.map(meta => `<option value="${escapeHtml(meta.name)}" ${meta.name === category ? 'selected' : ''}>${escapeHtml(meta.name)}</option>`)].join('');
  const checkbox = `<input type="checkbox" class="project-asset-select" ${assetSelectionAttributes(entry)} aria-label="选择附件 ${escapeHtml(item.name)}">`;
  if (entry.source === 'project') {
    return `<article class="project-asset-card" data-project-asset-id="${escapeHtml(item.id)}" style="--asset-category-color:${color}">${checkbox}<div class="project-asset-icon">${assetIcon(item.mime, item.name)}</div><div class="project-asset-main"><strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</strong><div class="project-asset-meta"><span>项目附件</span><span>${formatFileSize(item.size)}</span><span title="${escapeHtml(item.mime || '未知类型')}">${escapeHtml(item.mime || '未知类型')}</span></div></div><select class="asset-category-select" data-project-asset-category="${escapeHtml(item.id)}" aria-label="附件分类">${options}<option value="__custom__">＋ 新建分类…</option></select><div class="asset-card-actions"><button type="button" class="secondary-button asset-open-button" data-open-project-asset="${escapeHtml(item.id)}" data-asset-name="${escapeHtml(item.name)}" data-asset-mime="${escapeHtml(item.mime || '')}">打开</button><button type="button" class="icon-button asset-delete-button" data-delete-single-asset aria-label="删除附件" title="删除附件">×</button></div></article>`;
  }
  return `<article class="project-asset-card record-source" data-record-id="${escapeHtml(entry.record.id)}" style="--asset-category-color:${color}">${checkbox}<div class="project-asset-icon">${assetIcon(item.mime, item.name)}</div><div class="project-asset-main"><strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</strong><div class="project-asset-meta"><span>记录附件</span><span>${formatFileSize(item.size)}</span><span title="${escapeHtml(entry.record.title)}">来自：${escapeHtml(entry.record.title)}</span></div></div><select class="asset-category-select" data-record-asset-category="${escapeHtml(entry.record.id)}" data-record-asset-name="${escapeHtml(item.name)}" aria-label="附件分类">${options}<option value="__custom__">＋ 新建分类…</option></select><div class="asset-card-actions"><button type="button" class="secondary-button asset-open-button" data-open-record-asset="${escapeHtml(entry.record.id)}" data-record-asset-name="${escapeHtml(item.name)}" data-asset-mime="${escapeHtml(item.mime || '')}">打开</button><button type="button" class="icon-button asset-delete-button" data-delete-single-asset aria-label="删除附件" title="删除附件">×</button></div></article>`;
}

function renderProjectAssets(project, projectRecords) {
  const content = $('#kanban');
  const independent = projectAssetLibrary.map(item => ({source:'project', item, category:item.category || ''}));
  const recordItems = recordAttachmentItems(projectRecords);
  const allItems = [...independent, ...recordItems];
  const categories = projectAssetCategories;
  const visible = projectViewCore.filterAssets(allItems, projectAssetCategoryFilter, projectAssetSearch);
  const totalSize = allItems.reduce((sum, entry) => sum + Number(entry.item.size || 0), 0);
  const categoryOptions = categories.map(meta => `<option value="${escapeHtml(meta.name)}">${escapeHtml(meta.name)}</option>`).join('');
  const grouped = new Map();
  visible.forEach(entry => { const name = entry.category || ''; if (!grouped.has(name)) grouped.set(name, []); grouped.get(name).push(entry); });
  const groups = [...grouped.entries()].map(([name, items]) => {
    const label = name || '无分类';
    const meta = assetCategoryMeta(name);
    const color = assetCategoryColor(name);
    const size = items.reduce((sum, entry) => sum + Number(entry.item.size || 0), 0);
    return `<details class="project-asset-group" open style="--asset-category-color:${color}"><summary><span class="asset-group-chevron">›</span><i></i><strong>${escapeHtml(label)}</strong>${meta.tag ? `<em>关联标签：${escapeHtml(meta.tag)}</em>` : ''}<small>${items.length} 个 · ${formatFileSize(size)}</small></summary><div class="project-assets-list">${items.map(entry => projectAssetCardHtml(entry, categories)).join('')}</div></details>`;
  }).join('');
  content.innerHTML = `<section class="project-assets-page"><header class="project-assets-summary"><div><p class="eyebrow">项目文件库</p><h2>附件与资料</h2><p>附件按分类集中收纳，分类可以关联工作台标签。</p></div><div class="project-assets-stats"><span><strong>${allItems.length}</strong>全部附件</span><span><strong>${independent.length}</strong>项目附件</span><span><strong>${recordItems.length}</strong>记录附件</span><span><strong>${formatFileSize(totalSize)}</strong>总大小</span></div></header><div class="project-assets-toolbar"><label class="asset-search"><span>⌕</span><input id="projectAssetSearch" value="${escapeHtml(projectAssetSearch)}" placeholder="搜索附件名称或所属记录"></label><select id="projectAssetCategoryFilter"><option value="">全部分类</option><option value="" disabled>────────</option>${categories.map(meta => `<option value="${escapeHtml(meta.name)}" ${meta.name === projectAssetCategoryFilter ? 'selected' : ''}>${escapeHtml(meta.name)}</option>`).join('')}<option value="__uncategorized__" ${projectAssetCategoryFilter === '__uncategorized__' ? 'selected' : ''}>无分类</option></select><button type="button" class="secondary-button" id="manageAssetCategories">管理分类</button><span class="toolbar-spacer"></span><label class="asset-upload-category"><span>上传到</span><input id="projectAssetUploadCategory" value="" list="projectAssetCategorySuggestions" placeholder="可不分类"><datalist id="projectAssetCategorySuggestions">${categoryOptions}</datalist></label><button type="button" class="primary-button" id="uploadProjectAsset">＋ 上传附件</button><input type="file" id="projectAssetInput" multiple hidden></div><div class="asset-batch-toolbar"><label><input type="checkbox" id="selectAllProjectAssets"> 全选当前结果</label><span id="assetSelectionCount">尚未选择附件</span><select id="batchAssetCategory" disabled><option value="">批量设置分类</option>${categoryOptions}<option value="__uncategorized__">设为无分类</option></select><button type="button" class="secondary-button" id="applyBatchAssetCategory" disabled>应用分类</button><button type="button" class="secondary-button danger-button" id="deleteSelectedAssets" disabled>删除所选</button></div><div class="project-assets-result"><span>显示 ${visible.length} / ${allItems.length} 个附件</span>${projectAssetCategoryFilter || projectAssetSearch ? '<button type="button" id="clearProjectAssetFilters">清除筛选</button>' : ''}</div><div class="project-asset-groups">${groups || '<div class="empty-state asset-empty-state">没有符合条件的附件。可以上传附件，或清除当前筛选。</div>'}</div></section>`;
}

function renderProjectPage() {
  const firstActive = projects.find(item => item.status !== 'archived') || projects[0];
  if (!selectedProjectId && firstActive) selectedProjectId = firstActive.id;
  const project = projects.find(item => item.id === selectedProjectId);
  if (!project) return;
  const filterContext = JSON.stringify([project.id, projectTab]);
  if (projectFilterContext !== filterContext) {
    projectFilters = {status:'', tag:'', priority:''};
    projectFilterContext = filterContext;
  }
  $('#projectPage').dataset.projectId = project.id;
  $('.project-heading .breadcrumb span:last-child').textContent = project.name;
  $('.project-heading .title-with-avatar h1').textContent = project.name;
  $('.project-heading .title-with-avatar .project-avatar').textContent = project.name.slice(0, 1);
  $('.project-heading .title-with-avatar .status-pill').textContent = project.status === 'archived' ? '已归档' : project.status === 'paused' ? '已暂停' : '进行中';
  $('.project-title-row p').textContent = project.description || '暂无项目描述';
  const workflowWarning = $('#projectWorkflowWarning');
  const binding = project.workflow_template || 'standard';
  workflowWarning.hidden = (configData?.workflow_templates || []).some(template => template.id === binding);
  workflowWarning.textContent = workflowWarning.hidden ? '' : `原工作流「${binding}」当前不可用。可在编辑资料中核对并切换工作流；原记录仍可查看。`;
  $('#projectTimes').innerHTML = timestampsHtml(project, true);
  $('#archiveProject').textContent = project.status === 'archived' ? '恢复项目' : '归档项目';
  const allProjectRecords = records.filter(record => record.project_id === project.id);
  const counts = {issues:allProjectRecords.filter(item => item.type === 'issue').length, todos:allProjectRecords.filter(item => item.type === 'todo').length, infos:allProjectRecords.filter(item => item.type === 'info').length};
  $$('.tabs [data-project-tab]').forEach(button => {
    button.classList.toggle('active', button.dataset.projectTab === projectTab);
    const count = button.querySelector('span'); if (count && counts[button.dataset.projectTab] !== undefined) count.textContent = counts[button.dataset.projectTab];
  });
  const typeForTab = {issues:'issue', todos:'todo', infos:'info'};
  let projectRecords = projectViewCore.selectRecords(records, project.id, projectTab);
  const toolbar = $('.board-toolbar');
  toolbar.style.display = projectTab === 'assets' ? 'none' : 'flex';
  $$('.view-switch [data-view-mode]').forEach(button => button.classList.toggle('active', button.dataset.viewMode === projectViewMode));
  const createLabel = projectTab === 'todos' ? '待办' : projectTab === 'infos' ? '信息' : '问题';
  const createButton = $('.board-toolbar [data-create-type]');
  if (createButton) { createButton.dataset.createType = createLabel; createButton.textContent = `＋ 新建${createLabel}`; }
  const rawStatuses = [...new Set(projectRecords.map(item => item.status).filter(Boolean))];
  const rawTags = [...new Set(projectRecords.flatMap(item => item.tags || []))];
  $('#filterStatus').innerHTML = `<option value="">状态：全部</option>${rawStatuses.map(value => `<option ${value === projectFilters.status ? 'selected' : ''}>${escapeHtml(value)}</option>`).join('')}`;
  $('#filterTag').innerHTML = `<option value="">标签：全部</option>${rawTags.map(value => `<option ${value === projectFilters.tag ? 'selected' : ''}>${escapeHtml(value)}</option>`).join('')}`;
  $('#filterPriority').value = projectFilters.priority;
  // Rebuilt selects may no longer contain a saved value after an external edit.
  projectFilters = {
    status:projectTab === 'infos' ? '' : $('#filterStatus').value,
    tag:$('#filterTag').value,
    priority:projectTab === 'infos' ? '' : $('#filterPriority').value,
  };
  $('#filterStatus').value = projectFilters.status;
  $('#filterTag').value = projectFilters.tag;
  $('#filterPriority').value = projectFilters.priority;
  const clearFiltersButton = $('#clearProjectFilters');
  const hasProjectFilters = Object.values(projectFilters).some(Boolean);
  clearFiltersButton.disabled = !hasProjectFilters;
  clearFiltersButton.classList.toggle('primary-button', hasProjectFilters);
  clearFiltersButton.classList.toggle('secondary-button', !hasProjectFilters);
  $('#filterStatus').style.display = projectTab === 'infos' ? 'none' : '';
  $('#filterPriority').style.display = projectTab === 'infos' ? 'none' : '';
  $('.view-switch').style.display = projectTab === 'infos' ? 'none' : 'flex';
  projectRecords = projectViewCore.selectRecords(records, project.id, projectTab, projectFilters);
  projectRecords = sortProjectRecords(projectRecords, project);
  const recordKeys = recordSortKeys();
  const recordSortMode = recordKeys ? (project[recordKeys.sort] || 'manual') : 'manual';
  const recordSortButton = $('#recordSortButton');
  if (recordSortButton) {
    recordSortButton.style.display = projectTab === 'infos' ? 'none' : '';
    recordSortButton.classList.toggle('active', recordSortMode !== 'manual');
    recordSortButton.title = `记录排序：${{manual:'手动排序',updated:'最近更新优先',priority:'优先级',due:'截止日期',title:'标题',created:'最新创建优先'}[recordSortMode] || '手动排序'}`;
  }
  const content = $('#kanban');
  const overviewHeading = projectTab === 'overview' ? `<div class="project-overview-board-heading"><div><h2>问题与待办</h2><p>在一个视图中按状态跟进项目记录</p></div><span>${projectRecords.length} 条记录</span></div>` : '';
  content.classList.toggle('project-overview-layout', projectTab === 'overview');
  content.classList.toggle('list-layout', projectViewMode === 'list' || ['assets', 'infos'].includes(projectTab));
  if (projectTab === 'assets') {
    if (projectAssetProjectId !== project.id) {
      content.innerHTML = '<div class="empty-state">正在读取项目附件…</div>';
      loadProjectAssets(project.id).then(() => {
        if (projectAssetProjectId === project.id && selectedProjectId === project.id && projectTab === 'assets') renderProjectPage();
      });
      return;
    }
    renderProjectAssets(project, projectAssetRecords);
    return;
  }
  if (projectTab === 'infos') {
    const hasMore = projectRecords.length > PROJECT_LIST_COLLAPSE_LIMIT;
    const indexedRecords = projectRecords.map((record, index) => ({record, index}));
    const cardLayout = projectRecords.length ? `<div class="info-card-column" data-info-card-column>${indexedRecords.filter(item => item.index % 2 === 0).map(item => infoCardHtml(item.record, item.index)).join('')}</div><div class="info-card-column" data-info-card-column>${indexedRecords.filter(item => item.index % 2 === 1).map(item => infoCardHtml(item.record, item.index)).join('')}</div>` : '<div class="empty-state info-card-empty-state">这个项目还没有信息，点击右上角“新建信息”开始记录。</div>';
    content.innerHTML = `<section class="info-card-section"><div class="info-card-grid">${cardLayout}</div>${hasMore ? `<button type="button" class="records-expand-toggle" aria-expanded="false">展开其余 ${projectRecords.length - PROJECT_LIST_COLLAPSE_LIMIT} 条信息⌄</button>` : ''}</section>`;
    bindInfoCardDragAndDrop();
    return;
  }
  if (projectViewMode === 'list') {
    const hasMore = projectRecords.length > PROJECT_LIST_COLLAPSE_LIMIT;
    content.innerHTML = `${overviewHeading}<div class="collapsible-record-list"><table class="data-table"><thead><tr><th>类型</th><th>标题</th><th>状态</th><th>优先级</th><th>截止日期</th><th>标签</th><th>创建时间</th></tr></thead><tbody>${projectRecords.map((record, index) => `<tr class="${index >= PROJECT_LIST_COLLAPSE_LIMIT ? 'auto-collapsed-record' : ''}" data-record-id="${record.id}"><td>${typeChipHtml(record)}</td><td><strong>${escapeHtml(record.title)}</strong></td><td>${statusChipHtml(record)}</td><td>${priorityChipHtml(record.priority)}</td><td>${formatDate(record.due)}</td><td><div class="tag-row">${(record.tags || []).map(projectTagHtml).join('')}</div></td><td>${timestampHtml(record.created)}</td></tr>`).join('')}</tbody></table>${hasMore ? `<button type="button" class="records-expand-toggle" aria-expanded="false">展开其余 ${projectRecords.length - PROJECT_LIST_COLLAPSE_LIMIT} 条记录⌄</button>` : ''}</div>`;
    return;
  }
  let statuses;
  if (projectTab === 'overview') {
    statuses = [...new Set(projectRecords.map(item => item.status))].map((name, index) => overviewStatusMeta(name, projectRecords, index));
  } else {
    const configuredStatuses = statusesFor(typeForTab[projectTab], project.id);
    const configuredNames = new Set(configuredStatuses.map(item => item.name));
    const unconfiguredStatuses = rawStatuses.filter(name => !configuredNames.has(name)).map(name => ({name, color:'#64748b', unconfigured:true}));
    statuses = [...configuredStatuses, ...unconfiguredStatuses];
  }
  const orderKey = {overview:'mixed_status_order', issues:'issue_status_order', todos:'todo_status_order'}[projectTab];
  const savedOrder = orderKey && Array.isArray(project[orderKey]) ? project[orderKey] : [];
  if (savedOrder.length) statuses = [...statuses].sort((a, b) => { const ai = savedOrder.indexOf(a.name), bi = savedOrder.indexOf(b.name); return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi); });
  content.dataset.orderKey = orderKey || '';
  content.dataset.recordSortKey = recordKeys?.sort || '';
  content.dataset.recordOrderKey = recordKeys?.order || '';
  content.dataset.statusRecordSortsKey = recordKeys?.statusSorts || '';
  content.dataset.recordSortMode = recordSortMode;
  const statusSorts = recordKeys && project[recordKeys.statusSorts] && typeof project[recordKeys.statusSorts] === 'object' ? project[recordKeys.statusSorts] : {};
  const sortLabels = {manual:'手动',updated:'最近更新',priority:'优先级',due:'截止日期',title:'标题',created:'最新创建'};
  const boardColumns = statuses.map(status => {
    const statusMode = statusSorts[status.name] || recordSortMode;
    const group = sortRecordsByMode(projectRecords.filter(record => record.status === status.name), statusMode, recordKeys && Array.isArray(project[recordKeys.order]) ? project[recordKeys.order] : []);
    const indicator = status.unconfigured ? '<span class="unconfigured-status-badge" title="此状态已不在当前模板中；记录仍被完整保留，可移动到其他状态">模板外</span>' : statusMode !== 'manual' ? `<span class="column-sort-indicator" title="当前按${sortLabels[statusMode]}排序">↕ ${sortLabels[statusMode]}</span>` : '';
    const color = safeColor(status.color);
    const hiddenCount = Math.max(0, group.length - PROJECT_CARD_COLLAPSE_LIMIT);
    const cards = group.map((record, index) => cardHtml(record, index >= PROJECT_CARD_COLLAPSE_LIMIT ? 'auto-collapsed-record' : '')).join('');
    return `<section class="kanban-column ${status.unconfigured ? 'unconfigured-status-column' : ''}" style="--status-color:${color}" data-status="${escapeHtml(status.name)}" data-completed="${Boolean(status.completed)}" data-record-sort-mode="${statusMode}"><header draggable="${!status.unconfigured}" title="${status.unconfigured ? '此状态已从模板移除，但其中记录仍被保留' : '拖动调整状态顺序'}"><span class="column-grip" aria-hidden="true">${status.unconfigured ? '!' : '⠿'}</span><span class="column-dot" style="background:${color}"></span><strong>${escapeHtml(status.name)}</strong><em>${group.length}</em>${indicator}<button type="button" draggable="false" class="column-menu-button" data-column-menu="${escapeHtml(status.name)}" aria-label="状态操作与排序" title="状态操作与排序">•••</button></header><div class="card-stack">${cards}</div>${hiddenCount ? `<button type="button" class="records-expand-toggle" aria-expanded="false">展开其余 ${hiddenCount} 条记录⌄</button>` : ''}${status.unconfigured ? '<div class="unconfigured-status-help">记录未被删除，请移动到现有状态</div>' : `<button class="add-card" data-create-type="${createLabel}">＋ 添加${createLabel}</button>`}</section>`;
  }).join('');
  content.innerHTML = overviewHeading + (boardColumns || '<div class="project-overview-empty empty-state"><strong>还没有问题或待办</strong><p>使用上方新建按钮添加第一条项目记录。</p></div>');
  bindDragAndDrop();
}

function showOverlay() { overlay.classList.add('visible'); }
function hideOverlayIfClear() {
  if (!searchPanel.classList.contains('visible') && !detailDrawer.classList.contains('visible') && !createDialog.open) overlay.classList.remove('visible');
}

function renderCreateStatusOptions(preferredStatus = '') {
  const field = $('#createStatusField');
  if (selectedType === '项目' || selectedType === '信息') { field.style.display = 'none'; return; }
  field.style.display = 'flex';
  const recordType = typeMap[selectedType];
  const projectId = $('#projectSelect').value || null;
  const fallback = {issue:['待处理'], todo:['待办']}[recordType] || [];
  const statuses = statusesFor(recordType, projectId);
  const options = statuses.length ? statuses : fallback.map(name => ({name, completed:false}));
  $('#createStatus').innerHTML = options.map(status => `<option value="${escapeHtml(status.name)}" data-completed="${Boolean(status.completed)}">${escapeHtml(status.name)}</option>`).join('');
  if (preferredStatus && options.some(status => status.name === preferredStatus)) $('#createStatus').value = preferredStatus;
}

function updateCreateFormForType() {
  const isProject = selectedType === '项目';
  const isInfo = selectedType === '信息';
  createDialog.classList.toggle('info-create-dialog', isInfo);
  $('#createInfoFields').style.display = isInfo ? 'block' : 'none';
  if (!isInfo) $('#createTagOptions').hidden = true;
  $('#createPriorityField').style.display = isProject || isInfo ? 'none' : 'flex';
  $('#createBodyField span').textContent = isInfo ? '补充说明（可选）' : '补充说明（可选）';
  $('#createTitle').placeholder = isProject ? '输入项目名称' : isInfo ? '输入信息名称，如：展锐调试命令、生产环境配置' : '用一句话描述这条记录';
  if (isInfo && !$('#createInfoFieldList').children.length) renderCreateInfoFields();
}

function openCreate(type = '问题', options = {}) {
  selectedType = type;
  const isProject = type === '项目';
  const inProjectPage = $('#projectPage').classList.contains('active');
  createContext = {
    projectId: options.projectId || (inProjectPage ? selectedProjectId : ''),
    status: options.status || '',
  };
  $('.type-picker').style.display = isProject ? 'none' : 'grid';
  $$('.type-picker button').forEach(button => button.classList.toggle('active', button.dataset.type === selectedType));
  $('#projectSelect').closest('label').style.display = isProject ? 'none' : 'flex';
  $('#projectSelect').closest('label').style.opacity = '1';
  $('.create-dialog h2').textContent = isProject ? '新建项目' : '新建记录';
  renderCreateTagOptions();
  if (type === '信息') renderCreateInfoFields();
  updateCreateFormForType();
  renderNavigation();
  if (createContext.projectId && projects.some(project => project.id === createContext.projectId)) $('#projectSelect').value = createContext.projectId;
  renderCreateStatusOptions(createContext.status);
  createDialog.showModal();
  setTimeout(() => $('#createTitle').focus(), 60);
}

function closeSearch() {
  searchFeature.close();
}
function openSearch() { searchFeature.open(); }

function updateExternalEditorButton() {
  const name = externalEditorData?.selected_name || '外部编辑器';
  $('#externalEditorButtonLabel').textContent = `${name} 打开`;
  $('#openExternalEditor').title = `使用 ${name} 打开当前 Markdown`;
  if ($('#documentExternalEditorLabel')) $('#documentExternalEditorLabel').textContent = `${name} 打开`;
  if ($('#openDocumentExternal')) $('#openDocumentExternal').title = `使用 ${name} 打开当前知识库 Markdown`;
}

async function loadExternalEditors() {
  externalEditorData = await api('/external-editors');
  updateExternalEditorButton();
  return externalEditorData;
}

function renderExternalEditorOptions() {
  const editors = [...(externalEditorData?.editors || [])];
  if (!editors.some(editor => editor.id === 'custom')) editors.push({id:'custom', name:'自定义编辑器', path:'', kind:'custom'});
  const selected = externalEditorData?.selected || 'system';
  $('#externalEditorOptions').innerHTML = editors.map(editor => `<label class="external-editor-option ${editor.id === selected ? 'selected' : ''}"><input type="radio" name="externalEditor" value="${escapeHtml(editor.id)}" ${editor.id === selected ? 'checked' : ''}><span class="external-editor-icon">${editor.kind === 'system' ? 'OS' : editor.id === 'custom' ? '＋' : escapeHtml(editor.name.slice(0, 1).toUpperCase())}</span><span><strong>${escapeHtml(editor.name)}</strong><small>${escapeHtml(editor.path || '使用操作系统中的 Markdown 默认程序')}</small></span></label>`).join('');
  const custom = editors.find(editor => editor.id === 'custom');
  $('#customEditorPath').value = custom?.path || '';
  $('#customEditorPathField').classList.toggle('visible', selected === 'custom');
}

async function refreshDocuments() {
  const request = requestRegistry.begin('document-refresh');
  const loaded = await api('/documents');
  if (!requestRegistry.isCurrent(request)) return null;
  documents = loaded;
  return loaded;
}

async function refreshRecords() {
  const request = requestRegistry.begin('record-refresh');
  const loaded = (await api('/records?summary=1')).filter(record => record.type !== 'idea');
  if (!requestRegistry.isCurrent(request)) return null;
  records = loaded;
  projectAssetProjectId = '';
  projectAssetRecords = [];
  lastRecordSignature = recordSignature(records);
  return loaded;
}

async function openExternalEditorDialog() {
  try {
    try { await loadExternalEditors(); }
    catch { externalEditorData = {selected:'system', selected_name:'外部编辑器', editors:[]}; updateExternalEditorButton(); }
    renderExternalEditorOptions();
    $('#externalEditorDialog').showModal();
  } catch (error) { notify('无法读取外部编辑器', error.message, true); }
}

async function openDrawer(recordId, options = {}) {
  if (!options.fromItemLink) requestRegistry.invalidate('item-link');
  if (!recordId || !apiAvailable) return;
  const request = requestRegistry.begin('record-detail', recordId);
  requestRegistry.invalidate('record-refresh');
  requestRegistry.invalidate('record-attachment');
  try {
    const loadedRecord = await api(`/records/${encodeURIComponent(recordId)}`);
    if (!requestRegistry.isCurrent(request)) return;
    if (options.fromReference && currentRecord?.id && currentRecord.id !== recordId) recordNavigationStack.push(currentRecord.id);
    else if (!detailDrawer.classList.contains('visible')) {
      recordNavigationStack = [];
      if (!options.fromUsage) usageFeature.clearReturnContext();
    }
    currentRecord = loadedRecord;
    requestRegistry.invalidate('record-save');
    recordSession.saving = false;
    recordSession.dirty = false;
    editorContentExpanded = false;
    $('.editor-area').classList.remove('content-collapsed');
    const recoveryDraft = readEditorDraft(currentRecord.id);
    if (recoveryDraft && (recoveryDraft.body !== currentRecord.body || recoveryDraft.title !== currentRecord.title || (currentRecord.type === 'info' && (JSON.stringify(recoveryDraft.info_fields || []) !== JSON.stringify(currentRecord.info_fields || []) || recoveryDraft.info_color !== currentRecord.info_color)))) {
      currentRecord.body = recoveryDraft.body;
      currentRecord.title = recoveryDraft.title || currentRecord.title;
      if (currentRecord.type === 'info' && Array.isArray(recoveryDraft.info_fields)) {
        currentRecord.info_fields = recoveryDraft.info_fields;
        currentRecord.info_color = recoveryDraft.info_color || currentRecord.info_color;
      }
      recordSession.dirty = true;
    } else if (recoveryDraft) clearEditorDraft(currentRecord.id);
    $('#drawerRecordId').textContent = currentRecord.id;
    $('#drawerRecordId').dataset.recordId = currentRecord.id;
    $('.detail-drawer .type-icon').className = `type-icon ${currentRecord.type}`;
    $('.detail-drawer .type-icon').textContent = typeIcons[currentRecord.type];
    updateRecordBackButton();
    $('.drawer-title').value = currentRecord.title;
    const isInfo = currentRecord.type === 'info';
    detailDrawer.classList.toggle('info-record', isInfo);
    $('#infoFieldsPanel').style.display = isInfo ? 'block' : 'none';
    if (isInfo) {
      renderDrawerInfoFields(currentRecord.info_fields || []);
      $('#infoColorPicker').innerHTML = colorPickerHtml(currentRecord.info_color || '#35a99a', '信息卡色条颜色');
      applyInfoRecordPalette(currentRecord);
    }
    else {
      const statusList = statusesFor(currentRecord.type, currentRecord.project_id);
      const statusNames = [...new Set([...statusList.map(item => item.name), currentRecord.status])];
      $('#drawerStatus').innerHTML = statusNames.map(name => `<option ${name === currentRecord.status ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('');
      $('#drawerPriority').value = currentRecord.priority;
    }
    $('#drawerProject').textContent = projectName(currentRecord.project_id);
    $('#drawerDue').value = (currentRecord.due || '').slice(0, 10);
    $('#drawerTags').innerHTML = `${(currentRecord.tags || []).map(drawerTagHtml).join('')}<button id="addRecordTag">＋ 添加标签</button>`;
    renderMarkdownEditor($('.editor'), currentRecord.body, true);
    $('.markdown-source').value = currentRecord.body;
    $('.markdown-preview').innerHTML = markdownToHtml(currentRecord.body);
    setEditorMode(editorMode);
    $('#saveOnLeave').checked = localStorage.getItem('workbench-save-on-leave') !== 'false';
    updateSaveIndicator();
    $('#convertRecord').textContent = currentRecord.type === 'todo' ? '转换为问题' : '转换为待办';
    $('#convertRecord').style.display = isInfo ? 'none' : '';
    renderRelations();
    renderAttachments();
    closeSearch(); showOverlay(); detailDrawer.classList.add('visible'); detailDrawer.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => requestAnimationFrame(updateEditorAutoCollapse));
    if (recordSession.dirty) notify('已恢复异常退出前的草稿', '草稿尚未写入 Markdown，请检查后手动保存');
  } catch (error) {
    if (requestRegistry.isCurrent(request)) notify('无法打开记录', error.message, true);
  }
}

function setEditorMode(mode) {
  editorMode = mode;
  const area = $('.editor-area');
  area.className = `editor-area unified-editor-canvas ${mode === 'wysiwyg' ? '' : mode}`.trim();
  $$('.editor-tabs [data-editor-mode]').forEach(button => button.classList.toggle('active', button.dataset.editorMode === mode));
  $('.editor-toolbar').classList.toggle('hidden', mode !== 'wysiwyg');
  if (mode !== 'wysiwyg') {
    const markdown = currentRecord ? currentRecord.body : editorToMarkdown($('.editor'));
    $('.markdown-source').value = markdown;
    $('.markdown-preview').innerHTML = markdownToHtml(markdown);
  }
  requestAnimationFrame(updateEditorAutoCollapse);
}

function updateEditorAutoCollapse() {
  const area = $('.editor-area');
  if (!currentRecord || editorContentExpanded || editorExpanded) {
    area.classList.remove('content-collapsed');
    return;
  }
  area.classList.remove('content-collapsed');
  const activeContent = editorMode === 'wysiwyg' ? $('.editor') : editorMode === 'markdown' ? $('.markdown-source') : $('.markdown-preview');
  const body = String(currentRecord.body || '');
  const isLong = (activeContent?.scrollHeight || 0) > EDITOR_COLLAPSE_HEIGHT || body.length > 1200 || body.split('\n').length > 18;
  area.classList.toggle('content-collapsed', isLong);
}

function expandEditorContent({focus = false} = {}) {
  const area = $('.editor-area');
  if (!area.classList.contains('content-collapsed')) return;
  editorContentExpanded = true;
  area.classList.remove('content-collapsed');
  if (focus) (editorMode === 'wysiwyg' ? $('.editor') : $('.markdown-source')).focus();
}

function localEditorContent() {
  return editorMode === 'wysiwyg' ? editorToMarkdown($('.editor')) : $('.markdown-source').value;
}

function insertInfoFieldIntoEditor(row) {
  const name = $('[data-info-field-name]', row).value.trim() || '未命名字段';
  const value = $('[data-info-field-value]', row).value.trim() || '—';
  const note = $('[data-info-field-note]', row).value.trim();
  const markdown = `\n\n### ${name}\n\n**值：** ${value}${note ? `\n\n> 说明：${note}` : ''}\n`;
  if (row.closest('#createInfoFieldList')) {
    const source = $('#createBodyField textarea');
    const start = source.selectionStart ?? source.value.length;
    const end = source.selectionEnd ?? start;
    source.value = `${source.value.slice(0, start)}${markdown}${source.value.slice(end)}`.trimStart();
    source.focus();
    source.selectionStart = source.selectionEnd = Math.min(start + markdown.length, source.value.length);
    notify('键值对已插入补充说明', note ? '字段值和说明已生成 Markdown 内容块' : '字段值已生成 Markdown 内容块');
    return;
  }
  if (editorMode === 'wysiwyg') {
    $('.editor').focus();
    if (!restoreLastEditorSelection()) placeCaret($('.editor'), false);
    document.execCommand('insertHTML', false, markdownToHtml(markdown, true));
  } else {
    const source = $('.markdown-source');
    const start = source.selectionStart ?? source.value.length;
    const end = source.selectionEnd ?? start;
    source.value = `${source.value.slice(0, start)}${markdown}${source.value.slice(end)}`;
    source.selectionStart = source.selectionEnd = start + markdown.length;
    $('.markdown-preview').innerHTML = markdownToHtml(source.value);
    source.focus();
  }
  markEditorChanged();
  notify('键值对已插入正文', note ? '字段值和说明已生成正文块' : '字段值已生成正文块');
}

let conflictKind = 'record';
function showDocumentConflict(latest) {
  conflictKind = 'document';
  recordConflict.show({...latest, body:latest.body});
  $('#localConflictContent').value = documentMarkdownContent();

}

function showConflict(latest) {
  conflictKind = 'record';
  recordConflict.show(latest);
}

function parsedAttachments() {
  return (currentRecord?.attachments || []).map(item => {
    if (typeof item !== 'string') return item;
    try { return JSON.parse(item); } catch { return null; }
  }).filter(Boolean);
}

function renderAttachments() {
  const attachments = parsedAttachments();
  $('#attachmentList').innerHTML = attachments.length ? attachments.map(item => `<button class="attachment-entry" data-attachment-name="${escapeHtml(item.name)}" data-attachment-mime="${escapeHtml(item.mime || '')}"><span class="attachment-icon">▧</span><span><strong>${escapeHtml(item.name)}</strong><small>${Math.max(1, Math.round((item.size || 0) / 1024))} KB · ${escapeHtml(item.mime)}</small></span><em>打开</em></button>`).join('') : '<div class="empty-state">暂无附件，可以粘贴截图或选择文件</div>';
}

function linkedReferenceTokens() {
  const markers = [...(currentRecord?.body || '').matchAll(/\[\[([A-Za-z]+-\d+(?:#(?:body|attachment)(?::[^\]]+)?)?)\]\]/g)].map(match => match[1]);
  return [...new Set([...(currentRecord?.links || []), ...markers])];
}

function renderRelations() {
  const linked = linkedReferenceTokens().map(referenceTokenDetails).filter(item => item.id);
  $('#relationList').innerHTML = linked.length ? linked.map(item => `<div class="attachment-entry"><span class="type-icon ${escapeHtml(item.target?.type || '')}">${item.kind === 'document' ? '▤' : item.kind === 'attachment' ? '▧' : escapeHtml(typeIcons[item.target?.type] || '•')}</span><span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.kind === 'document' ? `${item.id} · 知识库文档` : item.kind === 'attachment' ? `${item.id} · 附件 · ${item.attachmentName}` : `${item.id} · 正文`)}</small></span><button data-open-reference="${escapeHtml(item.token)}">打开</button><button data-remove-reference="${escapeHtml(item.token)}">×</button></div>`).join('') : '<div class="empty-state">暂无关联内容，可引用知识库文档、记录正文或附件</div>';
}

function renderRelationResults(query = '') {
  const needle = query.trim().toLowerCase();
  const candidates = referenceTargets.filter(target => {
    if (referenceDialogContext.startsWith('record') && target.id === currentRecord?.id) return false;
    if (referenceDialogContext === 'document-editor' && target.id === currentDocument?.id) return false;
    if (referenceFilters.type && target.type !== referenceFilters.type) return false;
    if (referenceFilters.project && target.project_id !== referenceFilters.project) return false;
    if (referenceFilters.category && (target.type !== 'document' || (target.category || '未分类') !== referenceFilters.category)) return false;
    const searchable = `${target.id} ${target.title} ${target.category || ''} ${projectName(target.project_id)} ${(target.attachments || []).map(item => item.name).join(' ')}`.toLowerCase();
    return !needle || searchable.includes(needle);
  });
  const visible = candidates.slice(0,40);
  $('#relationResultSummary').textContent = candidates.length > visible.length ? `显示前 ${visible.length} 条，共 ${candidates.length} 条` : `找到 ${candidates.length} 条可引用内容`;
  $('#relationResults').innerHTML = visible.map(target => {
    const isDocument = target.type === 'document';
    const icon = isDocument ? '▤' : typeIcons[target.type] || '•';
    const meta = isDocument ? `知识库文档 · ${target.category || '未分类'}` : `${typeNames[target.type]} · ${projectName(target.project_id)}`;
    const mainToken = isDocument ? target.id : `${target.id}#body`;
    const attachments = (target.attachments || []).filter(item => !needle || item.name.toLowerCase().includes(needle) || `${target.id} ${target.title}`.toLowerCase().includes(needle));
    return `<div class="reference-result"><span class="type-icon ${escapeHtml(target.type)}">${escapeHtml(icon)}</span><span class="reference-result-main"><strong>${escapeHtml(target.title)}</strong><small>${escapeHtml(target.id)} · ${escapeHtml(meta)}</small></span><span class="reference-result-actions"><button type="button" data-insert-reference="${escapeHtml(mainToken)}">＋ ${isDocument ? '引用文档' : '引用正文'}</button></span>${attachments.length ? `<div class="reference-attachments">${attachments.map(item => `<button type="button" class="reference-attachment" data-insert-reference="${escapeHtml(`${target.id}#attachment:${encodeURIComponent(item.name)}`)}"><span>▧ ${escapeHtml(item.name)}</span><small>${Math.max(1, Math.round((item.size || 0) / 1024))} KB · 引用附件</small></button>`).join('')}</div>` : ''}</div>`;
  }).join('') || '<div class="empty-state">没有找到可引用的内容</div>';
}

function renderReferenceFilters() {
  const projectIds = [...new Set(referenceTargets.map(item => item.project_id).filter(Boolean))];
  const categoryNames = [...new Set(referenceTargets.filter(item => item.type === 'document').map(item => item.category || '未分类'))];
  $('#relationProjectFilter').innerHTML = `<option value="">全部项目</option>${projectIds.map(id => `<option value="${escapeHtml(id)}">${escapeHtml(projectName(id))}</option>`).join('')}`;
  $('#relationCategoryFilter').innerHTML = `<option value="">全部分类</option>${categoryNames.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')}`;
  $('#relationTypeFilter').value = referenceFilters.type;
  $('#relationProjectFilter').value = referenceFilters.project;
  $('#relationCategoryFilter').value = referenceFilters.category;
}

function browserReferenceAttachments(items = []) {
  return items.map(item => {
    if (typeof item !== 'string') return item;
    try { return JSON.parse(item); } catch { return null; }
  }).filter(item => item?.name).map(item => ({
    name:String(item.name),
    size:Number(item.size || 0),
    mime:String(item.mime || 'application/octet-stream'),
  }));
}

async function loadReferenceTargets() {
  try {
    return await api('/reference-targets');
  } catch (error) {
    if (!/接口不存在|404/.test(error.message)) throw error;
  }
  const [documentItems, recordItems] = await Promise.all([api('/documents'), api('/records')]);
  return [
    ...documentItems.map(item => ({
      id:item.id, type:'document', title:item.title,
      category:item.category || '未分类', attachments:browserReferenceAttachments(item.attachments || []),
    })),
    ...recordItems.filter(item => ['issue', 'todo'].includes(item.type)).map(item => ({
      id:item.id, type:item.type, title:item.title, project_id:item.project_id,
      attachments:browserReferenceAttachments(item.attachments || []),
    })),
  ];
}

async function openReferenceDialog(context) {
  referenceDialogContext = context;
  referenceFilters = {type:'', project:'', category:''};
  if (context === 'record-editor') captureLastEditorSelection();
  if (context === 'document-editor') captureDocumentSelection();
  $('#relationDialogTitle').textContent = context === 'record-relation' ? '添加关联内容' : '引用工作台内容';
  $('#relationSearch').value = '';
  $('#relationResults').innerHTML = '<div class="empty-state">正在读取可引用内容…</div>';
  $('#relationDialog').showModal();
  try {
    referenceTargets = await loadReferenceTargets();
    renderReferenceFilters();
    renderRelationResults();
  } catch (error) {
    $('#relationResults').innerHTML = `<div class="empty-state">无法读取引用内容：${escapeHtml(error.message)}</div>`;
  }
  setTimeout(() => $('#relationSearch').focus(), 30);
}

function recordReferencesDocument(record, documentId) {
  const markers = [...String(record.body || '').matchAll(/\[\[([A-Za-z]+-\d+(?:#[^\]]+)?)\]\]/g)].map(match => match[1]);
  const links = Array.isArray(record.links) ? record.links : record.links ? [record.links] : [];
  return [...markers, ...links].some(token => String(token).split('#', 1)[0].toUpperCase() === String(documentId).toUpperCase());
}

async function loadDocumentBacklinks(documentId) {
  try {
    return await api(`/documents/${encodeURIComponent(documentId)}/backlinks`);
  } catch (error) {
    if (!/接口不存在|404|文档不存在/.test(error.message)) throw error;
  }
  const recordItems = await api('/records');
  return recordItems.filter(item => ['issue', 'todo'].includes(item.type) && recordReferencesDocument(item, documentId)).map(item => ({
    id:item.id, type:item.type, title:item.title, project_id:item.project_id,
    project_name:projectName(item.project_id), updated:item.updated,
  }));
}

function renderDocumentBacklinks(items = []) {
  const host = $('#documentBacklinks');
  if (!currentDocument || !items.length) {
    host.hidden = true;
    $('#documentBacklinkList').innerHTML = '';
    return;
  }
  host.hidden = false;
  $('#documentBacklinkList').innerHTML = items.map(item => `<button type="button" data-document-backlink="${escapeHtml(item.id)}"><span class="type-icon ${escapeHtml(item.type)}">${escapeHtml(typeIcons[item.type] || '•')}</span><span><strong>${escapeHtml(item.title || item.id)}</strong><small>${escapeHtml(item.project_name || projectName(item.project_id))} · ${escapeHtml(typeNames[item.type] || (item.type === 'document' ? '知识文档' : item.type))} · ${escapeHtml(item.id)}</small></span></button>`).join('');
}

async function refreshDocumentBacklinks(documentId) {
  const request = requestRegistry.begin('document-backlinks', documentId);
  renderDocumentBacklinks();
  if (!documentId) return;
  try {
    const items = await loadDocumentBacklinks(documentId);
    if (requestRegistry.isCurrent(request) && currentDocument?.id === documentId) renderDocumentBacklinks(items);
  } catch (error) {
    if (requestRegistry.isCurrent(request) && currentDocument?.id === documentId) notify('无法读取文档关联方', error.message, true);
  }
}

function insertReferenceAtSelection(token, editor, restoreSelection, onChange) {
  editor.focus();
  if (!restoreSelection()) placeCaret(editor, false);
  const host = editorHosts.get(editor);
  return host?.insertReference(referenceTokenToHtml(token))
    || editorBlocksCore.insertReference(editor, referenceTokenToHtml(token), {onChange});
}

async function insertSelectedReference(token) {
  if (!parseReferenceToken(token)) return;
  $('#relationDialog').close();
  if (referenceDialogContext === 'document-editor') {
    insertReferenceAtSelection(token, $('#documentVisualEditor'), restoreDocumentSelection, markDocumentChanged);
    return;
  }
  if (referenceDialogContext === 'record-editor') {
    if (editorMode === 'wysiwyg') insertReferenceAtSelection(token, $('.editor'), restoreLastEditorSelection, markEditorChanged);
    else {
      const source = $('.markdown-source');
      const start = source.selectionStart ?? source.value.length;
      const end = source.selectionEnd ?? start;
      const marker = `[[${token}]]`;
      source.value = `${source.value.slice(0, start)}${marker}${source.value.slice(end)}`;
      source.selectionStart = source.selectionEnd = start + marker.length;
      $('.markdown-preview').innerHTML = markdownToHtml(source.value);
      source.focus();
      markEditorChanged();
    }
    return;
  }
  if (!currentRecord) return;
  await saveEditorNow();
  const marker = `[[${token}]]`;
  const body = currentRecord.body.includes(marker) ? currentRecord.body : `${currentRecord.body.trim()}\n\n关联内容：${marker}\n`;
  await updateRecord(currentRecord.id, {body}, '关联内容已添加');
  await openDrawer(currentRecord.id);
}

async function openReferenceToken(token) {
  const detail = referenceTokenDetails(token);
  if (!detail.id) return;
  if (detail.kind === 'attachment') {
    const attachment = browserReferenceAttachments(detail.target?.attachments || []).find(item => item.name === detail.attachmentName);
    await openRecordAttachment(detail.id, detail.attachmentName, attachment?.mime || '');
    return;
  }
  if (detail.kind === 'document') {
    if (!documents.some(item => item.id === detail.id)) {
      try {
        const documentTarget = await api(`/documents/${encodeURIComponent(detail.id)}`);
        documents = [...documents.filter(item => item.id !== detail.id), documentTarget];
      } catch (error) {
        notify('无法打开引用文档', error.message, true);
        return;
      }
    }
    if ($('#documentDialog').open) {
      if (currentDocument?.id === detail.id) return;
      if (!await closeDocumentEditor()) return;
    }
    if (detailDrawer.classList.contains('visible') && !await confirmLeaveRecord()) return;
    openDocument(detail.id);
    return;
  }
  if ($('#documentDialog').open && !await closeDocumentEditor()) return;
  if (detailDrawer.classList.contains('visible') && detail.id !== currentRecord?.id && !await confirmLeaveRecord()) return;
  await openDrawer(detail.id, {fromReference:true});
}

async function renderManagePage(page) {
  if (page === 'agent_proposals') {
    $('#manageEyebrow').textContent = '本机接入'; $('#manageTitle').textContent = '提案管理'; $('#manageDescription').textContent = '查看完整提案并管理当前空间的候选内容。'; $('#manageActions').innerHTML = '<button type="button" class="secondary-button" data-page="agent_settings">返回 AI Agent 接入</button>';
    await agentProposalsFeature.load(); return;
  }
  if (page === 'agent_settings') {
    $('#manageEyebrow').textContent = '本机接入'; $('#manageTitle').textContent = 'AI Agent 接入'; $('#manageDescription').textContent = '管理当前工作空间的授权，生成 Codex 接入配置。'; $('#manageActions').innerHTML = '<button type="button" class="secondary-button" data-page="agent_proposals">提案管理</button><button type="button" class="secondary-button" data-page="settings">返回设置</button>';
    await agentSettingsFeature.load();
    return;
  }
  if (page === 'status_templates') {
    $('#manageEyebrow').textContent = '全局配置';
    $('#manageTitle').textContent = '状态模板';
    $('#manageDescription').textContent = '创建多套工作流，并为每个项目选择适合的状态流程。';
    const workflows = configData?.workflow_templates || [];
    if (!workflows.some(item => item.id === selectedWorkflowId)) selectedWorkflowId = workflows[0]?.id;
    const selectedWorkflow = workflows.find(item => item.id === selectedWorkflowId) || workflows[0];
    $('#manageActions').innerHTML = `<select class="filter-button" id="workflowSelector">${workflows.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === selectedWorkflowId ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select><button class="secondary-button" id="statusUsageOverview">使用统计</button><button class="secondary-button" id="newWorkflow">＋ 新建</button><button class="secondary-button" id="duplicateWorkflow">复制</button><button class="secondary-button" id="renameWorkflow" ${selectedWorkflowId === 'standard' ? 'disabled' : ''}>重命名</button><button class="secondary-button danger-button" id="deleteWorkflow" ${selectedWorkflowId === 'standard' ? 'disabled' : ''}>删除</button><button class="primary-button" id="saveTemplates">保存工作流</button>`;
    const names = {issue:'问题状态', todo:'待办状态'};
    $('#manageContent').innerHTML = `<div class="status-batch-bar"><label><input type="checkbox" id="selectAllStatuses"><span>全选</span></label><strong id="statusSelectionCount">已选择 0 个状态</strong><button type="button" class="secondary-button danger-button" id="batchDeleteStatuses" disabled>批量删除</button></div><div class="template-grid">${Object.entries(selectedWorkflow?.statuses || {}).filter(([type]) => type !== 'idea').map(([type, statuses]) => `<section class="template-panel" data-template-type="${type}"><header><h2>${names[type]}</h2><span class="count-badge">${statuses.length}</span></header><div class="status-edit-list">${statuses.map(status => statusEditorHtml(status, type)).join('')}</div><button class="add-status" data-add-status="${type}">＋ 添加状态</button></section>`).join('')}</div>`;
    captureManageSnapshot(page);
    return;
  }
  if (page === 'archive') {
    const archived = projects.filter(project => project.status === 'archived');
    $('#manageEyebrow').textContent = '项目管理'; $('#manageTitle').textContent = '已归档项目'; $('#manageDescription').textContent = '归档项目仍可查看、搜索和添加新记录。'; $('#manageActions').innerHTML = '';
    $('#manageContent').innerHTML = archived.length ? `<div class="management-grid">${archived.map(project => `<article class="management-card"><h3>${escapeHtml(project.name)}</h3><p>${escapeHtml(project.description || '暂无项目描述')}</p><footer><span>${records.filter(item => item.project_id === project.id).length} 条记录</span><div><button class="secondary-button" data-open-project="${escapeHtml(project.id)}">打开</button> <button class="secondary-button" data-restore-project="${escapeHtml(project.id)}">恢复</button></div></footer></article>`).join('')}</div>` : '<div class="empty-state">暂无已归档项目</div>';
    return;
  }
  if (page === 'documents') {
    $('#manageEyebrow').textContent = '知识沉淀'; $('#manageTitle').textContent = '知识库'; $('#manageDescription').textContent = '使用自定义分类集中收纳与维护文档。'; $('#manageActions').innerHTML = '<button class="secondary-button" id="importKnowledgeDocuments">导入文档</button><button class="secondary-button" id="startDocumentExport">导出</button><button class="secondary-button" id="newDocumentCategory">＋ 新建分类</button><button class="primary-button" id="newDocument">＋ 新建文档</button>';
    $('#manageContent').innerHTML = '<div class="empty-state">正在加载文档…</div>';
    try { await refreshDocuments(); }
    catch {
      const index = documents.findIndex(item => item.id === saved.id);
      if (index >= 0) documents[index] = saved; else documents.unshift(saved);
    }
    if (activeManagePage !== page) return;
    renderDocumentsPage();
    return;
  }
  if (page === 'timeline') {
    let visibleRecords = records.filter(record => ['type','project','status','priority','tag'].every(field => recordMatchesTimelineFilter(record, field)));
    const priorityRank = {紧急:4, 高:3, 普通:2, 低:1};
    const sortValue = record => {
      if (timelineSort.field === 'updated' || timelineSort.field === 'created') return Date.parse(record[timelineSort.field] || '') || 0;
      if (timelineSort.field === 'priority') return priorityRank[record.priority] || 0;
      if (timelineSort.field === 'project') return projectName(record.project_id);
      if (timelineSort.field === 'type') return typeNames[record.type] || record.type;
      return String(record[timelineSort.field] || '');
    };
    const direction = timelineSort.direction === 'asc' ? 1 : -1;
    visibleRecords = visibleRecords.map((record, index) => ({record, index})).sort((a, b) => {
      const av = sortValue(a.record), bv = sortValue(b.record);
      const compared = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'zh-CN');
      return compared * direction || a.index - b.index;
    }).map(item => item.record);
    $('#manageEyebrow').textContent = '全部工作'; $('#manageTitle').textContent = '全部记录'; $('#manageDescription').textContent = `当前显示 ${visibleRecords.length} / ${records.length} 条记录，可组合多个条件筛选。`;
    $('#manageActions').innerHTML = '<button class="primary-button" data-create-type="问题">＋ 新建记录</button>';
    const sortButton = (field, label) => `<button type="button" class="timeline-column-sort ${timelineSort.field === field ? 'active' : ''}" data-timeline-sort="${field}" title="按${label}排序">${escapeHtml(label)}<span>${timelineSort.field === field ? (timelineSort.direction === 'asc' ? '↑' : '↓') : '↕'}</span></button>`;
    const filterButton = (field, label) => `<button type="button" class="timeline-filter-trigger ${(timelineFilters[field] || []).length ? 'active' : ''}" data-timeline-filter="${field}" aria-label="筛选${label}" aria-expanded="false" title="筛选${label}"><i></i>${(timelineFilters[field] || []).length ? `<em>${timelineFilters[field].length}</em>` : ''}</button>`;
    const tableHeaders = `<tr><th><div class="timeline-column-head">${sortButton('type','类型')}${filterButton('type','类型')}</div></th><th><div class="timeline-column-head">${sortButton('title','标题')}</div></th><th><div class="timeline-column-head">${sortButton('project','项目')}${filterButton('project','项目')}</div></th><th><div class="timeline-column-head">${sortButton('status','状态')}${filterButton('status','状态')}</div></th><th><div class="timeline-column-head">${sortButton('priority','优先级')}${filterButton('priority','优先级')}</div></th><th><div class="timeline-column-head"><span class="timeline-column-label">标签</span>${filterButton('tag','标签')}${hasTimelineFilters() ? '<button type="button" class="timeline-filter-reset" id="resetTimelineFilters" title="清除全部筛选">清除</button>' : ''}</div></th><th><div class="timeline-column-head">${sortButton('created','创建时间')}</div></th></tr>`;
    const rows = visibleRecords.map(record => `<tr data-record-id="${record.id}"><td>${typeChipHtml(record)}</td><td><strong>${escapeHtml(record.title)}</strong><small class="record-table-id">${escapeHtml(record.id)}</small></td><td>${projectChipHtml(record.project_id)}</td><td>${record.type === 'info' ? '<span class="no-field-value">—</span>' : statusChipHtml(record)}</td><td>${record.type === 'info' ? '<span class="no-field-value">—</span>' : priorityChipHtml(record.priority)}</td><td><div class="tag-row">${(record.tags || []).map(projectTagHtml).join('') || '<span class="no-field-value">—</span>'}</div></td><td>${timestampHtml(record.created)}</td></tr>`).join('');
    $('#manageContent').innerHTML = records.length ? `<div class="timeline-table-wrap"><table class="data-table timeline-table"><thead>${tableHeaders}</thead><tbody>${rows || '<tr class="timeline-empty-row"><td colspan="7">没有符合当前筛选条件的记录</td></tr>'}</tbody></table></div>` : '<div class="empty-state">还没有任何记录</div>';
    return;
  }
  if (page === 'tags') {
    $('#manageEyebrow').textContent = '全局分类'; $('#manageTitle').textContent = '标签管理'; $('#manageDescription').textContent = '标签全局统一；正在被记录使用的标签需要先解除引用，才能删除。'; $('#manageActions').innerHTML = '<button class="secondary-button" id="tagUsageOverview">使用统计</button><button class="primary-button" id="saveTags">保存标签</button>';
    $('#manageContent').innerHTML = '<div class="empty-state">正在加载标签…</div>';
    const tags = await api('/tags');
    if (activeManagePage !== page) return;
    configData.tags = tags;
    $('#manageContent').innerHTML = `<div class="tag-batch-bar"><label><input type="checkbox" id="selectAllTags"><span>全选</span></label><strong id="tagSelectionCount">已选择 0 个标签</strong><button type="button" class="secondary-button danger-button" id="batchDeleteTags" disabled>批量删除</button></div><div class="tag-manager">${tags.map(tag => tagEditorHtml(tag)).join('')}<button type="button" class="add-config-card" id="addGlobalTag"><span>＋</span><strong>新建标签</strong></button></div>`;
    captureManageSnapshot(page);
    return;
  }
  if (page === 'trash') {
    $('#manageEyebrow').textContent = '数据保护'; $('#manageTitle').textContent = '回收站'; $('#manageDescription').textContent = '删除的项目和记录可以恢复，永久删除后无法找回。';
    await trashFeature.load();
    return;
  }
  if (page === 'settings') {
    $('#manageEyebrow').textContent = '本地数据'; $('#manageTitle').textContent = '设置与数据'; $('#manageDescription').textContent = '查看数据位置，导入 Markdown 或导出完整备份。'; $('#manageActions').innerHTML = '';
    $('#manageContent').innerHTML = `<div class="settings-stack"><section class="settings-card"><h2>AI Agent 接入</h2><p>管理客户端授权，生成 Codex 接入命令并查看连接检查。</p><button type="button" class="secondary-button" data-page="agent_settings">管理 AI Agent 接入</button></section><section class="settings-card"><h2>Markdown 数据目录</h2><p>可修改为当前电脑上的其他目录。切换成功后，新记录会自动保存到新位置。</p><label class="data-directory-field"><span>完整目录路径</span><input id="dataDirectoryInput" value="${escapeHtml(configData.data_dir)}" spellcheck="false" placeholder="例如 E:\\WorkBenchData"></label><div class="data-directory-actions"><select id="dataDirectoryMode"><option value="migrate">复制当前全部数据并切换（推荐）</option><option value="existing">直接使用已有工作台目录</option></select><button class="primary-button" id="saveDataDirectory">应用新目录</button></div><small class="settings-hint">复制模式要求目标目录为空，原目录会保留作为备份；直接使用模式不会删除或覆盖已有文件。</small></section><section class="settings-card"><h2>导入与导出</h2><p>导入单个 Markdown 文件、完整项目目录，或将整个工作台打包成 ZIP。</p><div class="settings-actions"><button class="primary-button" id="importMarkdown">导入 Markdown</button><input type="file" id="importMarkdownInput" accept=".md,text/markdown" hidden><button class="secondary-button" id="importDirectory">导入项目目录</button><input type="file" id="importDirectoryInput" accept=".md,text/markdown" webkitdirectory multiple hidden><button class="secondary-button" id="exportAll">导出全部数据</button></div></section><section class="settings-card"><h2>附件清理</h2><p>扫描记录、文档、正文、历史和回收站的受控引用，确认后再从磁盘删除。</p><div class="settings-actions"><button class="secondary-button" id="reportDocumentUploads">查看文档上传操作</button><button class="secondary-button" id="recoverDocumentUploads">恢复文档上传</button><button class="secondary-button" id="cleanupDocumentUploads">回收终结上传暂存</button></div><div id="documentUploadReport" role="status"></div><div class="settings-actions"><button class="secondary-button" id="scanOrphanAssets">扫描无引用附件</button><span id="orphanAssetResult"></span></div></section><section class="settings-card"><h2>当前数据</h2><div class="stat-grid"><div class="stat-card"><strong>${projects.length}</strong><span>项目</span></div><div class="stat-card"><strong>${records.filter(item=>item.type==='issue').length}</strong><span>问题</span></div><div class="stat-card"><strong>${records.filter(item=>item.type==='todo').length}</strong><span>待办</span></div><div class="stat-card"><strong>${records.filter(item=>item.type==='info').length}</strong><span>信息</span></div></div></section></div>`;
    captureManageSnapshot(page);
  }
}

function renderDocumentsPage() {
  $$('.document-category-group', $('#manageContent')).forEach(group => {
    if (group.open) documentOpenCategories.add(group.dataset.documentCategory);
    else documentOpenCategories.delete(group.dataset.documentCategory);
  });
  const sortConfig = knowledgeSortConfig();
  const categoryQuery = documentFilters.categoryQuery.trim().toLowerCase();
  const categoryEntries = knowledgeCore.buildCategoryEntries(documents, configData?.document_categories || [], sortConfig, categoryQuery, documentCategoryFileQueries);
  const visible = categoryEntries.flatMap(entry => entry.items);
  documentSelection = new Set([...documentSelection].filter(id => documents.some(item => item.id === id)));
  renderDocumentActions();
  const hasFileFilters = Object.values(documentCategoryFileQueries).some(value => value.trim());
  const categoryDrag = sortConfig.category_mode === 'manual' && !categoryQuery && !hasFileFilters && !documentExportMode;
  const documentDrag = !categoryQuery && !hasFileFilters && !documentExportMode;
  const cardHtml = item => `<article class="document-card ${documentSelection.has(item.id) ? 'selected' : ''}" data-document-card="${escapeHtml(item.id)}" data-document-sort-id="${escapeHtml(item.id)}" draggable="${documentDrag}" title="${documentDrag ? '拖到其他分类条目可更改分类' : '清除筛选后可拖动文档'}">${documentExportMode ? `<label class="document-card-select" title="选择文档"><input type="checkbox" data-document-select="${escapeHtml(item.id)}" ${documentSelection.has(item.id) ? 'checked' : ''}><span>选择</span></label>` : ''}<button type="button" class="document-card-open" data-document-id="${escapeHtml(item.id)}"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(markdownToPlainText(item.body, 110, item.title))}</p>${(item.tags || []).length ? `<div class="document-card-tags">${item.tags.map(tag => `<span style="--tag-color:${safeColor((configData.tags || []).find(item => item.name === tag)?.color, '#64748b')}">${escapeHtml(tag)}</span>`).join('')}</div>` : ''}<footer><span>${escapeHtml(item.id)}</span></footer></button><button type="button" class="document-card-more" data-document-card-menu="${escapeHtml(item.id)}" title="更多操作" aria-label="${escapeHtml(item.title)}的更多操作" draggable="false">•••</button></article>`;
  const categoryLabels = {manual:'手动排序', name:'分类名称', count:'文档数量', updated:'最近更新'};
  const fileLabels = {manual:'手动排序', updated:'最近更新', title:'文档标题', created:'最新创建'};
  $('#manageContent').innerHTML = `<div class="knowledge-filter-panel category-only"><div class="knowledge-filter-row"><span class="knowledge-filter-level">分类</span><label class="document-search"><span>⌕</span><input id="documentCategorySearch" value="${escapeHtml(documentFilters.categoryQuery)}" placeholder="筛选分类名称"></label><button type="button" class="secondary-button document-sort-button ${sortConfig.category_mode === 'manual' ? '' : 'active'}" id="documentCategorySortButton" title="分类排序：${categoryLabels[sortConfig.category_mode]}">↕ <span>${categoryLabels[sortConfig.category_mode]}</span></button>${categoryQuery ? '<button type="button" class="knowledge-filter-clear" id="clearDocumentCategoryFilter">清除</button>' : ''}</div><p>分类条目支持直接新建文档、导入、重命名和删除；删除分类后，其中的文档会移入“未分类”。</p></div>${documentExportMode ? `<div class="document-batch-bar"><label><input type="checkbox" id="selectVisibleDocuments" data-visible-ids="${escapeHtml(visible.map(item => item.id).join(','))}"> 全选当前结果</label><span id="documentSelectionCount">已选择 ${documentSelection.size} 篇</span><button type="button" class="secondary-button" id="clearDocumentSelection" ${documentSelection.size ? '' : 'disabled'}>清除选择</button></div>` : ''}<div class="document-result-count">显示 ${categoryEntries.length} 个分类 · ${visible.length} / ${documents.length} 篇文档</div><div class="document-category-list">${categoryEntries.map(entry => { const open = documentExportMode || Boolean(entry.fileQuery) || documentOpenCategories.has(entry.name); const actions = `<span class="category-entry-actions document-category-actions"><button type="button" data-new-document-category="${escapeHtml(entry.name)}">新建文档</button><button type="button" data-import-document-category="${escapeHtml(entry.name)}">导入</button>${entry.name === '未分类' ? '' : `<button type="button" data-rename-document-category="${escapeHtml(entry.name)}">重命名</button><button type="button" class="danger" data-delete-document-category="${escapeHtml(entry.name)}">删除</button>`}</span>`; const draggable = categoryDrag && entry.name !== '未分类'; return `<details class="category-entry document-category-group" data-document-category="${escapeHtml(entry.name)}" draggable="${draggable}" ${open ? 'open' : ''}><summary class="category-entry-summary"><span class="document-category-drag" title="${draggable ? '拖动分类调整顺序' : entry.name === '未分类' ? '未分类固定在最后' : '切换为手动排序后可拖动'}">⠿</span><span class="category-entry-chevron document-category-chevron">›</span><span class="category-entry-icon document-category-icon">▤</span><strong>${escapeHtml(entry.name)}</strong><em>${entry.items.length}${entry.fileQuery ? ` / ${entry.allItems.length}` : ''} 篇</em><div class="document-category-file-tools"><label><span>⌕</span><input data-document-file-search="${escapeHtml(entry.name)}" value="${escapeHtml(documentCategoryFileQueries[entry.name] || '')}" placeholder="筛选文档"></label>${entry.fileQuery ? `<button type="button" class="category-file-clear" data-clear-document-file-filter="${escapeHtml(entry.name)}" title="清除文档筛选">×</button>` : ''}<button type="button" class="category-file-sort ${entry.fileMode === 'manual' ? '' : 'active'}" data-document-file-sort="${escapeHtml(entry.name)}" title="文档排序：${fileLabels[entry.fileMode]}">↕ <span>${fileLabels[entry.fileMode]}</span></button></div><small class="document-category-drop-hint">拖入文档以分类</small>${actions}</summary><div class="document-grid" data-document-category-grid="${escapeHtml(entry.name)}">${entry.items.map(cardHtml).join('') || '<div class="empty-state document-empty">此分类中没有符合条件的文档</div>'}</div></details>`; }).join('') || '<div class="empty-state document-empty">没有符合当前条件的分类</div>'}</div>`;
  updateDocumentSelectionUI();
  bindKnowledgeDragAndDrop();
}

function renderDocumentActions() {
  if (documentExportMode) {
    $('#manageActions').innerHTML = `<span class="document-export-count" id="documentExportCount">已选 ${documentSelection.size} 篇</span><button class="primary-button" id="exportSelectedKnowledge" ${documentSelection.size ? '' : 'disabled'}>导出所选</button><button class="secondary-button" id="cancelDocumentExport">取消</button>`;
  } else {
    $('#manageActions').innerHTML = '<button class="secondary-button" id="importKnowledgeDocuments">导入文档</button><button class="secondary-button" id="startDocumentExport">导出</button><button class="secondary-button" id="newDocumentCategory">＋ 新建分类</button><button class="primary-button" id="newDocument">＋ 新建文档</button>';
  }
}

async function categoryCommand(operation, selection) {
  const directory = window.workbenchDataDir;
  const preview = await api('/category-operations/preview', {method:'POST', body:JSON.stringify({operation, selection})});
  if (directory !== window.workbenchDataDir) return null;
  const labels = {create:'新建分类', rename:'重命名分类', delete:'删除分类', reorder:'调整分类顺序'};
  const approved = await appConfirm({title:labels[operation], message:`请核对「${selection.name}」的完整变更计划。`,
    detail:JSON.stringify({影响:preview.impact, 本机计划:preview.local}, null, 2), confirmText:labels[operation], danger:operation === 'delete'});
  if (!approved || directory !== window.workbenchDataDir) return null;
  const approval = {method:'POST', body:JSON.stringify({ticket:preview.ticket})};
  try {
    await api('/category-operations/approve', approval);
  } catch (error) {
    if (directory !== window.workbenchDataDir || error.status && error.payload?.code !== 'recovery_required') throw error;
    await api('/category-operations/approve', approval);
  }
  if (directory !== window.workbenchDataDir) return null;
  const changed = preview.impact.members.filter(member => member.before.category !== member.after.category).length;
  return {categories:preview.local.configuration.after, document_sort:preview.local.ordering.after,
    updated_documents:changed, updated_maps:changed};
}

async function workflowCommand(operation, selection, projectPatch) {
  const directory = window.workbenchDataDir;
  const labels = {create:'新建工作流', copy:'复制工作流', rename:'重命名工作流', delete_status:'删除状态并迁移',
    switch:'切换项目工作流', compat_catalogue:'保存工作流', compat_status:'保存全局状态'};
  const label = labels[operation] || '变更工作流';
  let command = selection;
  for (;;) {
    const review = await api('/workflow-operations/preview', {method:'POST', body:JSON.stringify({
      operation, selection:command, ...(projectPatch ? {project_patch:projectPatch} : {})
    })});
    if (directory !== window.workbenchDataDir) return null;
    const detail = JSON.stringify({影响:review.impact, 本机计划:review.local}, null, 2);
    if (review.approvable) {
      const approved = await appConfirm({title:label, message:'核对完整状态映射、记录、看板排序和历史后批准。',
        detail, confirmText:label, danger:operation === 'delete_status'});
      if (!approved || directory !== window.workbenchDataDir) return null;
      const approval = {method:'POST', body:JSON.stringify({ticket:review.ticket})};
      try { await api('/workflow-operations/approve', approval); }
      catch (error) {
        if (directory !== window.workbenchDataDir || error.status && error.payload?.code !== 'recovery_required') throw error;
        await api('/workflow-operations/approve', approval);
      }
      if (directory !== window.workbenchDataDir) return null;
      const loadedConfig = await api('/config');
      if (directory !== window.workbenchDataDir || loadedConfig.data_dir !== directory) return null;
      configData = loadedConfig;
      return review;
    }
    if (!['switch','delete_status'].includes(operation)) {
      await appConfirm({title:'工作流仍有未映射状态', message:'请先用单个状态的删除按钮选择迁移目标，再保存剩余改动。', detail});
      return null;
    }
    if (!await appConfirm({title:'需要选择状态映射', message:'请核对未映射状态。补齐后会重新生成完整预览。',
      detail, confirmText:'选择迁移目标'})) return null;
    const missing = new Map(review.impact.unmapped.map(row => [JSON.stringify([row.record_type,row.source_status]), row]));
    const mapping = [...(command.mapping || [])];
    const target = operation === 'switch' ? review.impact.projects[0].template_after : review.impact.templates.after;
    for (const {record_type, source_status} of missing.values()) {
      if (directory !== window.workbenchDataDir) return null;
      const choices = target.statuses[record_type].map(status => ({value:status.id, label:status.name, color:status.color}));
      const replacement = await appPrompt({title:`选择「${source_status}」的新状态`, input:{readOnly:true, choices}});
      if (!replacement) return null;
      if (operation === 'switch') mapping.push({record_type, source_status, target_status_id:replacement});
      else command = {...command, target_status_id:replacement};
    }
    if (operation === 'switch') command = {...command, mapping};
  }
}

function relativeCategoryMove(order, name) {
  const index = order.indexOf(name);
  if (index < 0 || order.length < 2) return null;
  return index + 1 < order.length ? {anchor:order[index + 1], position:'before'} : {anchor:order[index - 1], position:'after'};
}

async function createDocumentCategory() {
  const name = await appPrompt({title:'新建知识库分类', message:'新分类可以先保持为空，也可以直接拖入文档。', confirmText:'创建分类', input:{label:'分类名称', placeholder:'例如：产品设计'}});
  const category = name?.trim();
  if (!category) return;
  const currentCategories = configData?.document_categories || [];
  if (currentCategories.includes(category)) { notify('分类已存在', `「${category}」已经在知识库中`, true); return; }
  try {
    const result = await categoryCommand('create', {family:'document_category', name:category});
    if (!result) return;
    configData.document_categories = result.categories;
    configData.document_sort = result.document_sort;
    documentOpenCategories.add(category);
    renderDocumentsPage();
    notify('分类已创建', `「${category}」现在可以接收文档`);
  } catch (error) { notify('创建分类失败', error.message, true); }
}

async function renameDocumentCategory(oldName) {
  const value = await appPrompt({title:'重命名知识库分类', message:`分类中的文档会一起迁移，不会改变文档内容。`, confirmText:'保存名称', input:{label:'新分类名称', value:oldName}});
  const newName = value?.trim();
  if (!newName || newName === oldName) return;
  try {
    const result = await categoryCommand('rename', {family:'document_category', name:oldName, new_name:newName});
    if (!result) return;
    configData.document_categories = result.categories;
    configData.document_sort = result.document_sort;
    await refreshDocuments();
    if (Object.hasOwn(documentCategoryFileQueries, oldName)) {
      documentCategoryFileQueries[newName] = documentCategoryFileQueries[oldName];
      delete documentCategoryFileQueries[oldName];
    }
    if (documentOpenCategories.delete(oldName)) documentOpenCategories.add(newName);
    if (documentFilters.categoryQuery && oldName.toLowerCase().includes(documentFilters.categoryQuery.toLowerCase()) && !newName.toLowerCase().includes(documentFilters.categoryQuery.toLowerCase())) documentFilters.categoryQuery = '';
    renderDocumentsPage();
    notify('分类已重命名', `${oldName} → ${newName} · 已同步 ${result.updated_documents} 篇文档`);
  } catch (error) { notify('分类重命名失败', error.message, true); }
}

async function deleteDocumentCategory(name) {
  try {
    const result = await categoryCommand('delete', {family:'document_category', name});
    if (!result) return;
    configData.document_categories = result.categories;
    configData.document_sort = result.document_sort;
    await refreshDocuments();
    delete documentCategoryFileQueries[name]; documentOpenCategories.delete(name);
    renderDocumentsPage();
    notify('分类已删除', result.updated_documents ? `${result.updated_documents} 篇文档已移动到“未分类”` : '文档内容未受影响');
  } catch (error) { notify('删除分类失败', error.message, true); }
}

function knowledgeSortConfig() {
  return knowledgeCore.normalizeSortConfig(configData?.document_sort || {});
}

function openDocumentCategorySortMenu(button) {
  const current = knowledgeSortConfig().category_mode;
  const rules = [['manual','⠿','手动拖动排序'],['name','A','按分类名称'],['count','#','文档数量多优先'],['updated','◷','最近更新优先']];
  showKanbanMenu(button, `<div class="context-menu-title">分类条目排序</div><div class="context-menu-label">仅调整分类条目的显示顺序</div>${rules.map(([mode, icon, label]) => `<button data-menu-action="sort-document-categories" data-sort-mode="${mode}"><i class="sort-rule-icon">${icon}</i>${label}${current === mode ? '<span>✓</span>' : ''}</button>`).join('')}<div class="context-menu-note">选择手动排序后，可上下拖动整个分类条目。</div>`);
}

function openDocumentSortMenu(button) {
  const category = button.dataset.documentFileSort;
  const config = knowledgeSortConfig();
  const current = config.file_modes[category] || config.file_mode;
  const rules = [['manual','⠿','手动拖动排序'],['updated','◷','最近更新优先'],['title','A','按标题名称'],['created','＋','最新创建优先']];
  showKanbanMenu(button, `<div class="context-menu-title">${escapeHtml(category)} · 文档排序</div><div class="context-menu-label">只调整这个分类中的文件顺序</div>${rules.map(([mode, icon, label]) => `<button data-menu-action="sort-documents" data-document-category="${escapeHtml(category)}" data-sort-mode="${mode}"><i class="sort-rule-icon">${icon}</i>${label}${current === mode ? '<span>✓</span>' : ''}</button>`).join('')}<div class="context-menu-note">选择手动排序后，可在该分类中拖动文档卡片。</div>`);
}

function openDocumentCardMenu(button, documentId) {
  const item = documents.find(document => document.id === documentId); if (!item) return;
  showKanbanMenu(button, `<button data-menu-action="open-document-card" data-document="${escapeHtml(documentId)}">打开文档</button><button data-menu-action="document-card-categories" data-document="${escapeHtml(documentId)}">所属分类</button><button class="danger-item" data-menu-action="delete-document-card" data-document="${escapeHtml(documentId)}">删除文档</button>`);
}

function showDocumentCategorySubmenu(trigger, documentId) {
  $('.document-card-submenu')?.remove();
  $('#kanbanContextMenu [data-menu-action="document-card-categories"]')?.classList.remove('submenu-open');
  const item = documents.find(document => document.id === documentId), parent = $('#kanbanContextMenu');
  if (!item || !parent.classList.contains('visible')) return;
  trigger.classList.add('submenu-open');
  const categories = [...new Set([...(configData?.document_categories || []), ...documents.map(document => document.category || '未分类')])];
  const category = item.category || '未分类', submenu = document.createElement('div');
  submenu.className = 'context-menu visible document-card-submenu'; submenu.setAttribute('aria-hidden', 'false');
  submenu.innerHTML = `<div class="context-menu-label">选择分类</div>${categories.map(name => `<button data-menu-action="set-document-category" data-document="${escapeHtml(documentId)}" data-category="${escapeHtml(name)}" ${name === category ? 'disabled' : ''}>${escapeHtml(name)}${name === category ? '<span>当前</span>' : ''}</button>`).join('')}`;
  document.body.appendChild(submenu);
  const parentRect = parent.getBoundingClientRect(), submenuRect = submenu.getBoundingClientRect(), gap = 7;
  const right = parentRect.right + gap;
  const left = right + submenuRect.width <= innerWidth - 12 ? right : Math.max(12, parentRect.left - submenuRect.width - gap);
  const top = Math.max(12, Math.min(parentRect.top, innerHeight - submenuRect.height - 12));
  submenu.style.left = `${left}px`; submenu.style.top = `${top}px`;
}

async function saveKnowledgeSort(patch, title, detail) {
  try {
    configData.document_sort = await api('/document-sort', {method:'PUT', body:JSON.stringify({...knowledgeSortConfig(), ...patch})});
    renderDocumentsPage();
    notify(title, detail);
  } catch (error) { notify('文档排序设置失败', error.message, true); }
}

function bindKnowledgeDragAndDrop() {
  const sortConfig = knowledgeSortConfig();
  const filtersActive = Boolean(documentFilters.categoryQuery || Object.values(documentCategoryFileQueries).some(value => value.trim()) || documentExportMode);
  let draggedDocument = null;
  let sourceDocumentCategory = '';
  if (!filtersActive) {
    $$('[data-document-sort-id]').forEach(card => {
      card.addEventListener('dragstart', event => {
        if (event.target.closest('.document-card-more')) { event.preventDefault(); return; }
        draggedDocument = card;
        sourceDocumentCategory = card.closest('[data-document-category-grid]')?.dataset.documentCategoryGrid || '';
        card.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', card.dataset.documentSortId);
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        $$('.document-category-drop-target').forEach(item => item.classList.remove('document-category-drop-target'));
        draggedDocument = null; sourceDocumentCategory = '';
      });
    });
  }

  const moveDocumentToCategory = async targetCategory => {
    if (!draggedDocument || !targetCategory || targetCategory === sourceDocumentCategory) return false;
    const documentId = draggedDocument.dataset.documentSortId;
    const item = documents.find(document => document.id === documentId);
    if (!item) return false;
    try {
      await api(`/documents/${encodeURIComponent(documentId)}`, {method:'PATCH', body:JSON.stringify({category:targetCategory})});
      await refreshDocuments();
      const current = knowledgeSortConfig();
      const fileOrders = Object.fromEntries(Object.entries(current.file_orders).map(([category, order]) => [category, order.filter(id => id !== documentId)]));
      fileOrders[targetCategory] = [...(fileOrders[targetCategory] || []), documentId];
      configData.document_sort = await api('/document-sort', {method:'PUT', body:JSON.stringify({...current, file_orders:fileOrders})});
      documentOpenCategories.add(targetCategory);
      renderDocumentsPage();
      notify('文档分类已更新', `「${item.title}」已移动到「${targetCategory}」`);
      return true;
    } catch (error) {
      notify('文档分类移动失败', error.message, true);
      renderDocumentsPage();
      return false;
    }
  };

  if (!filtersActive) {
    $$('.document-category-group', $('#manageContent')).forEach(group => {
      group.addEventListener('toggle', () => {
        if (group.open) documentOpenCategories.add(group.dataset.documentCategory);
        else documentOpenCategories.delete(group.dataset.documentCategory);
      });
      const summary = $('summary', group);
      summary.addEventListener('dragover', event => {
        if (!draggedDocument || group.dataset.documentCategory === sourceDocumentCategory) return;
        event.preventDefault(); event.stopPropagation();
        group.classList.add('document-category-drop-target');
        event.dataTransfer.dropEffect = 'move';
      });
      summary.addEventListener('dragleave', event => {
        if (!summary.contains(event.relatedTarget)) group.classList.remove('document-category-drop-target');
      });
      summary.addEventListener('drop', async event => {
        if (!draggedDocument) return;
        event.preventDefault(); event.stopPropagation();
        group.classList.remove('document-category-drop-target');
        await moveDocumentToCategory(group.dataset.documentCategory);
      });
    });
  }

  if (sortConfig.category_mode === 'manual' && !filtersActive) {
    let draggedCategory = null;
    $$('.document-category-group', $('#manageContent')).forEach(group => {
      group.addEventListener('dragstart', event => {
        if (event.target.closest('[data-document-sort-id]')) return;
        draggedCategory = group; group.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', group.dataset.documentCategory);
      });
      group.addEventListener('dragend', () => { group.classList.remove('dragging'); draggedCategory = null; });
      group.addEventListener('dragover', event => {
        if (!draggedCategory || draggedCategory === group) return;
        event.preventDefault();
        if (group.dataset.documentCategory === '未分类') { group.parentElement.insertBefore(draggedCategory, group); return; }
        const rect = group.getBoundingClientRect();
        group.parentElement.insertBefore(draggedCategory, event.clientY < rect.top + rect.height / 2 ? group : group.nextSibling);
      });
      group.addEventListener('drop', async event => {
        if (!draggedCategory) return;
        event.preventDefault();
        const currentOrder = $$('.document-category-group', $('#manageContent')).map(item => item.dataset.documentCategory);
        const order = [...currentOrder.filter(name => name !== '未分类'), ...currentOrder.filter(name => name === '未分类')];
        const name = draggedCategory.dataset.documentCategory;
        const move = relativeCategoryMove(order, name);
        try {
          const result = move && await categoryCommand('reorder', {family:'document_category', name, ...move});
          if (result) { configData.document_sort = result.document_sort; notify('分类顺序已保存', '可继续拖动分类调整位置'); }
        } catch (error) { notify('分类顺序保存失败', error.message, true); }
        renderDocumentsPage();
      });
    });
  }
  if (filtersActive) return;
  $$('[data-document-category-grid]', $('#manageContent')).forEach(grid => {
    const fileMode = sortConfig.file_modes[grid.dataset.documentCategoryGrid] || sortConfig.file_mode;
    grid.addEventListener('dragover', event => {
      if (!draggedDocument) return;
      if (sourceDocumentCategory !== grid.dataset.documentCategoryGrid) {
        event.preventDefault();
        grid.closest('.document-category-group')?.classList.add('document-category-drop-target');
        return;
      }
      if (fileMode !== 'manual' || draggedDocument.parentElement !== grid) return;
      event.preventDefault();
      const target = event.target.closest('[data-document-sort-id]');
      if (!target || target === draggedDocument) return;
      const rect = target.getBoundingClientRect();
      const before = event.clientY < rect.top + rect.height / 2 || (Math.abs(event.clientY - (rect.top + rect.height / 2)) < rect.height / 4 && event.clientX < rect.left + rect.width / 2);
      grid.insertBefore(draggedDocument, before ? target : target.nextSibling);
    });
    grid.addEventListener('drop', async event => {
      if (!draggedDocument) return;
      event.preventDefault();
      const category = grid.dataset.documentCategoryGrid;
      if (category !== sourceDocumentCategory) { await moveDocumentToCategory(category); return; }
      if (fileMode !== 'manual' || draggedDocument.parentElement !== grid) return;
      const order = $$('[data-document-sort-id]', grid).map(card => card.dataset.documentSortId);
      await saveKnowledgeSort({file_modes:{...sortConfig.file_modes, [category]:'manual'}, file_orders:{...sortConfig.file_orders, [category]:order}}, '文档顺序已保存', `已更新「${category}」内的文件顺序`);
    });
  });
}

function updateDocumentSelectionUI() {
  const count = documentSelection.size;
  if ($('#documentSelectionCount')) $('#documentSelectionCount').textContent = `已选择 ${count} 篇`;
  if ($('#documentExportCount')) $('#documentExportCount').textContent = `已选 ${count} 篇`;
  if ($('#exportSelectedKnowledge')) $('#exportSelectedKnowledge').disabled = !count;
  if ($('#clearDocumentSelection')) $('#clearDocumentSelection').disabled = !count;
  $$('[data-document-card]').forEach(card => card.classList.toggle('selected', documentSelection.has(card.dataset.documentCard)));
  const visibleToggle = $('#selectVisibleDocuments');
  if (visibleToggle) {
    const ids = (visibleToggle.dataset.visibleIds || '').split(',').filter(Boolean);
    const selected = ids.filter(id => documentSelection.has(id)).length;
    visibleToggle.checked = Boolean(ids.length) && selected === ids.length;
    visibleToggle.indeterminate = selected > 0 && selected < ids.length;
  }
}

function documentOutlineItems() {
  const container = documentMode === 'read' ? $('#documentReadPane') : $('#documentVisualEditor');
  return $$('h1,h2,h3,h4', container).map((heading, index) => {
    heading.dataset.documentOutlineIndex = String(index);
    heading.id = `document-section-${index}`;
    return {level:Number(heading.nodeName.slice(1)), text:heading.textContent.trim(), index};
  }).filter(item => item.text);
}

function updateDocumentOutline() {
  const outline = $('#documentOutline');
  if (!outline) return;
  outline.classList.toggle('collapsed', documentOutlineCollapsed);
  $('#documentDialog').classList.toggle('outline-collapsed', documentOutlineCollapsed);
  $('#toggleDocumentOutline').textContent = documentOutlineCollapsed ? '›' : '‹';
  $('#toggleDocumentOutline').title = documentOutlineCollapsed ? '展开导航' : '收起导航';
  $('#toggleDocumentOutline').setAttribute('aria-label', documentOutlineCollapsed ? '展开文档导航' : '收起文档导航');
  $('#documentOutlineTitle').textContent = $('#documentTitle').value.trim() || currentDocument?.title || '新建文档';
  const items = documentOutlineItems();
  $('#documentOutlineNav').innerHTML = items.length ? items.map((item, index) => `<button type="button" data-document-outline-index="${item.index ?? index}" data-document-outline-offset="${item.offset ?? ''}" style="--outline-indent:${Math.max(0, item.level - 1) * 13}px" title="${escapeHtml(item.text)}"><span>${escapeHtml(item.text)}</span></button>`).join('') : '<p>添加标题后将自动生成导航</p>';
}

function scheduleDocumentOutlineUpdate() {
  clearTimeout(documentOutlineTimer);
  documentOutlineTimer = setTimeout(updateDocumentOutline, 120);
}

function navigateDocumentOutline(button) {
  const index = Number(button.dataset.documentOutlineIndex);
  const container = documentMode === 'read' ? $('#documentReadPane') : $('#documentVisualEditor');
  const heading = $(`[data-document-outline-index="${index}"]`, container);
  heading?.scrollIntoView({behavior:'smooth', block:'start'});
}

function setDocumentMode(mode, {reset = false} = {}) {
  mode = mode === 'read' ? 'read' : 'visual';
  if (!reset && documentMode === 'visual' && mode === 'read') {
    $('#documentBody').value = editorToMarkdown($('#documentVisualEditor'));
  }
  documentMode = mode;
  $('#documentSelectionToolbar').classList.remove('visible');
  $('#documentColorPalette').hidden = true;
  const reading = mode === 'read';
  $('#documentEditPane').hidden = reading;
  $('#documentReadPane').style.display = reading ? 'block' : 'none';
  $('.document-editor-shell').style.display = reading ? 'none' : '';
  $('#saveDocument').style.display = reading ? 'none' : '';
  $('#toggleDocumentMode').textContent = reading ? '编辑模式' : '阅读模式';
  $('#documentVisualEditor').style.display = mode === 'visual' ? 'block' : 'none';
  $('#documentBody').style.display = 'none';
  $('#documentFormatToolbar').style.display = mode === 'visual' ? 'flex' : 'none';
  if (reset) renderLoadedDocumentBody();
  else if (reading) $('#documentReadPane').innerHTML = markdownToHtml($('#documentBody').value, false, currentDocument);
  else if (documentVisualNeedsRender) renderLoadedDocumentBody();
  requestAnimationFrame(updateDocumentOutline);
}

function renderLoadedDocumentBody() {
  const body = $('#documentBody').value;
  if (documentMode === 'read') {
    documentVisualNeedsRender = true;
    $('#documentVisualEditor').replaceChildren();
    $('#documentReadPane').innerHTML = markdownToHtml(body, false, currentDocument);
  } else {
    renderMarkdownEditor($('#documentVisualEditor'), body, true);
    documentVisualNeedsRender = false;
  }
}

function documentMarkdownContent() {
  if (documentMode === 'visual') $('#documentBody').value = editorToMarkdown($('#documentVisualEditor'));
  return $('#documentBody').value;
}

function restoreDocumentSelection() {
  // Toolbar selects and dialogs can move focus; refocus without scrolling before restoring the range.
  $('#documentVisualEditor').focus({preventScroll:true});
  return documentEditorHost.restoreSelection();
}

function captureDocumentSelection() {
  return documentEditorHost.captureSelection();
}

function insertDocumentCodeBlock() {
  const editor = $('#documentVisualEditor');
  if (!restoreDocumentSelection()) placeCaret(editor, false);
  return documentEditorHost.insertCodeBlock({
    language:$('#documentCodeLanguage')?.value || 'txt',
    mode:'split-selection',
    highlight:true,
  });
}

function renderDocumentTagOptions(selectedTags = []) {
  const selected = new Set(selectedTags || []);
  const tags = configData?.tags || [];
  $('#documentTagOptions').innerHTML = tags.length
    ? tags.map(tag => `<label class="document-tag-option" style="--tag-color:${safeColor(tag.color, '#64748b')}"><input type="checkbox" value="${escapeHtml(tag.name)}" ${selected.has(tag.name) ? 'checked' : ''}><span>${escapeHtml(tag.name)}</span></label>`).join('')
    : '<em>标签管理中还没有标签</em>';
  $('#documentTagOptions').hidden = true;
  updateDocumentTagSummary();
}

function selectedDocumentTags() {
  return $$('#documentTagOptions input:checked').map(input => input.value);
}

let documentColorDefaults = {
  foreColor: localStorage.getItem('workbench-document-text-color') || '#2563eb',
  hiliteColor: localStorage.getItem('workbench-document-background-color') || '#fef9c3',
};

function updateDocumentColorButtons() {
  $$('[data-document-color-apply]').forEach(button => {
    const value = documentColorDefaults[button.dataset.documentColorApply];
    button.style.setProperty('--current-color', ['transparent','inherit'].includes(value) ? 'transparent' : value);
  });
}

function openDocumentColorPalette(trigger, command) {
  const palette = $('#documentColorPalette');
  const clearValue = command === 'hiliteColor' ? 'transparent' : 'inherit';
  const recent = recentColors(`workbench-document-recent-${command}`);
  const swatch = value => `<button type="button" data-document-color-value="${value}" title="${value.toUpperCase()}" aria-label="颜色 ${value}" class="${documentColorDefaults[command] === value ? 'selected' : ''}" style="--swatch:${value}"></button>`;
  palette.dataset.command = command;
  palette.innerHTML = `<div class="document-theme-colors"><button type="button" data-document-color-value="${clearValue}" title="${command === 'hiliteColor' ? '无填充' : '默认色'}" aria-label="${command === 'hiliteColor' ? '无填充' : '默认色'}" class="clear-color ${documentColorDefaults[command] === clearValue ? 'selected' : ''}"></button>${COLOR_THEME_PALETTE.slice(1).map(swatch).join('')}</div><div class="document-shade-colors">${COLOR_SHADE_PALETTE.flat().map(swatch).join('')}</div>${recent.length ? `<span class="color-section-label">最近使用</span><div class="document-recent-colors">${recent.map(swatch).join('')}</div>` : ''}<label class="document-more-color"><input type="color" value="${/^#[0-9a-f]{6}$/i.test(documentColorDefaults[command]) ? documentColorDefaults[command] : '#2563eb'}" data-document-custom-color="${command}"><i></i><span>更多颜色</span><b>›</b></label>`;
  palette.hidden = false;
  const rect = trigger.getBoundingClientRect();
  const width = palette.offsetWidth || 306;
  const height = palette.offsetHeight || 410;
  palette.style.left = `${Math.max(10, Math.min(window.innerWidth - width - 10, rect.left))}px`;
  palette.style.top = `${rect.bottom + height + 10 <= window.innerHeight ? rect.bottom + 7 : Math.max(10, rect.top - height - 7)}px`;
}

function documentColorElement(node, command, editor = $('#documentVisualEditor')) {
  let element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  while (element && element !== editor) {
    const matches = command === 'hiliteColor'
      ? Boolean(element.style?.backgroundColor || element.getAttribute?.('bgcolor'))
      : Boolean(element.style?.color || (element.nodeName === 'FONT' && element.getAttribute('color')));
    if (matches) return element;
    element = element.parentElement;
  }
  return null;
}

function moveCaretOutsideDocumentColor(command) {
  const editor = $('#documentVisualEditor');
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  selection.collapseToEnd();
  let probe = selection.focusNode;
  if (probe?.nodeType === Node.ELEMENT_NODE) {
    probe = probe.childNodes[Math.max(0, selection.focusOffset - 1)] || probe;
    while (probe?.lastChild) probe = probe.lastChild;
  }
  const colorElement = documentColorElement(probe, command, editor);
  if (!colorElement || !editor.contains(colorElement)) return;
  const marker = document.createElement('span');
  marker.dataset.documentColorBoundary = command;
  if (command === 'hiliteColor') marker.style.backgroundColor = 'transparent';
  else marker.style.color = 'inherit';
  marker.appendChild(document.createTextNode('\u200b'));
  colorElement.after(marker);
  const range = document.createRange();
  range.setStart(marker.firstChild, 1); range.collapse(true);
  selection.removeAllRanges(); selection.addRange(range);
  documentEditorHost.setSelection(range);
}

function finishDocumentColorBoundaryInput() {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const marker = (selection.anchorNode?.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode?.parentElement)?.closest?.('[data-document-color-boundary]');
  if (!marker) return;
  const text = marker.firstChild?.nodeType === Node.TEXT_NODE ? marker.firstChild : marker.appendChild(document.createTextNode(''));
  text.data = text.data.replace(/\u200b/g, '');
  marker.removeAttribute('data-document-color-boundary');
  const range = document.createRange();
  range.setStart(text, text.length); range.collapse(true);
  selection.removeAllRanges(); selection.addRange(range);
  documentEditorHost.setSelection(range);
}

function applyDocumentColor(value, command = $('#documentColorPalette').dataset.command || 'foreColor', remember = true) {
  const palette = $('#documentColorPalette');
  restoreDocumentSelection();
  const selection = window.getSelection();
  const hadSelectedText = Boolean(selection?.rangeCount && !selection.getRangeAt(0).collapsed);
  const clearing = ['transparent','inherit'].includes(value);
  if (clearing && !hadSelectedText) moveCaretOutsideDocumentColor(command);
  else {
    const applied = document.execCommand(command, false, value);
    if (!applied && command === 'hiliteColor') document.execCommand('backColor', false, value);
  }
  if (remember) {
    documentColorDefaults[command] = value;
    localStorage.setItem(command === 'hiliteColor' ? 'workbench-document-background-color' : 'workbench-document-text-color', value);
    rememberRecentColor(`workbench-document-recent-${command}`, value);
    updateDocumentColorButtons();
  }
  palette.hidden = true;
  if (hadSelectedText) moveCaretOutsideDocumentColor(command);
  else captureDocumentSelection();
  markDocumentChanged();
}

function documentDraftKey(documentId = currentDocument?.id || 'new') {
  return documentSession.key(documentId);
}

function clearDocumentDraft(documentId = currentDocument?.id || 'new') {
  documentSession.clear(documentId);
}

function persistDocumentDraft() {
  if (!documentSession.dirty || !$('#documentDialog')?.open) return;
  documentSession.write(currentDocument?.id || 'new', {
    title:$('#documentTitle').value,
    category:$('#documentCategory').value,
    tags:selectedDocumentTags(),
    body:documentMarkdownContent(),
    savedAt:new Date().toISOString(),
    attachmentOperation:readDocumentUpload(),
  });
}

function readDocumentDraft(documentId = currentDocument?.id || 'new') {
  return documentSession.read(documentId);
}

function updateDocumentSaveState(message = '') {
  $('#documentTimes').innerHTML = timestampsHtml(currentDocument, true);
  const state = $('#documentSaveState');
  if (state) state.textContent = message || (documentSession.dirty ? '● 有未保存的修改' : '✓ 已保存');
  if (state) state.classList.toggle('saving', documentSession.dirty || documentSession.saving || /正在|失败/.test(message));
  const button = $('#saveDocument');
  if (button) button.disabled = !documentSession.dirty || documentSession.saving || documentUploadBlocked();
  if ($('#uploadDocumentAttachment')) $('#uploadDocumentAttachment').disabled = Boolean(documentUploadActive) || Boolean(readDocumentUpload());
  if ($('#resolveDocumentUpload')) $('#resolveDocumentUpload').style.display = readDocumentUpload() ? '' : 'none';
}

function markDocumentChanged() {
  hydrateEditorBlocks($('#documentVisualEditor'));
  documentSession.dirty = true;
  persistDocumentDraft();
  updateDocumentSaveState();
  updateDocumentToolbarState();
  scheduleDocumentOutlineUpdate();
  documentSession.cancel();
  if (currentDocument && !documentUploadBlocked()) documentSession.schedule(() => saveDocument({readAfterSave:false, notifyUser:false}));
}

function updateDocumentToolbarState() {
  const editor = $('#documentVisualEditor');
  const selection = selectionInsideEditor(editor);
  if (!selection) return;
  $$('[data-document-command]', $('#documentFormatToolbar')).forEach(button => {
    const command = button.dataset.documentCommand;
    if (['bold','italic','underline','strikeThrough','insertUnorderedList','insertOrderedList','justifyLeft','justifyCenter','justifyRight'].includes(command)) {
      try { button.setAttribute('aria-pressed', String(document.queryCommandState(command))); } catch { button.setAttribute('aria-pressed', 'false'); }
    }
  });
  const block = closestEditorBlock(selection.anchorNode, editor);
  const heading = ['H1','H2','H3','H4'].includes(block.nodeName) ? block.nodeName.toLowerCase() : 'p';
  $('#documentHeading').value = heading;
  const code = block.nodeName === 'PRE' ? block.querySelector('code') : block.closest?.('pre')?.querySelector('code');
  const codeLanguage = normalizeCodeLanguage(code?.dataset.language || 'txt');
  if (code && [...$('#documentCodeLanguage').options].some(option => option.value === codeLanguage)) $('#documentCodeLanguage').value = codeLanguage;
  const quoteButton = $('[data-document-block="blockquote"]', $('#documentFormatToolbar'));
  if (quoteButton) quoteButton.setAttribute('aria-pressed', String(Boolean(block.closest?.('blockquote'))));
}

function updateDocumentTagSummary() {
  const selected = selectedDocumentTags();
  $('#documentSelectedTags').innerHTML = selected.map(name => {
    const color = safeColor((configData?.tags || []).find(tag => tag.name === name)?.color, '#64748b');
    return `<button type="button" class="document-selected-tag" data-remove-document-tag="${escapeHtml(name)}" style="--tag-color:${color}" title="移除标签"><i></i>${escapeHtml(name)}<b>×</b></button>`;
  }).join('');
  $('#toggleDocumentTags').textContent = selected.length ? `＋ 继续选择 (${selected.length})` : '＋ 选择标签';
}

function updateDocumentSelectionToolbar() {
  const toolbar = $('#documentSelectionToolbar');
  const selection = window.getSelection();
  if (documentMode !== 'visual' || !selection?.rangeCount || !$('#documentVisualEditor').contains(selection.anchorNode)) {
    toolbar.classList.remove('visible'); toolbar.setAttribute('aria-hidden', 'true'); return;
  }
  documentEditorHost.captureSelection(selection);
  if (selection.isCollapsed) {
    toolbar.classList.remove('visible'); toolbar.setAttribute('aria-hidden', 'true'); return;
  }
  const rect = documentEditorHost.savedSelection().getBoundingClientRect();
  const width = toolbar.offsetWidth || 310;
  toolbar.style.left = `${Math.max(12, Math.min(window.innerWidth - width - 12, rect.left + rect.width / 2 - width / 2))}px`;
  toolbar.style.top = `${Math.max(12, rect.top - 50)}px`;
  toolbar.classList.add('visible'); toolbar.setAttribute('aria-hidden', 'false');
}

function openDocument(documentId = '', initialCategory = '', options = {}) {
  if (documentUploadActive) { notify('附件正在上传', '请等待上传结束后再切换文档'); return; }
  if (!options.fromItemLink) requestRegistry.invalidate('item-link');
  requestRegistry.invalidate('document-save');
  requestRegistry.invalidate('document-refresh');
  currentDocument = documents.find(item => item.id === documentId) || null;
  documentSession.dirty = false;
  documentSession.saving = false;
  const draft = readDocumentDraft(currentDocument?.id || 'new');
  if (draft?.attachmentOperation && draft.attachmentOperation.directory === configData.data_dir) localStorage.setItem(documentUploadStorageKey(currentDocument?.id), JSON.stringify(draft.attachmentOperation));
  const base = {title:currentDocument?.title || '', category:currentDocument?.category || '', tags:currentDocument?.tags || [], body:currentDocument?.body || ''};
  const hasRecoveryDraft = Boolean(draft && (draft.title !== base.title || draft.category !== base.category || draft.body !== base.body || JSON.stringify(draft.tags || []) !== JSON.stringify(base.tags || [])));
  const content = hasRecoveryDraft ? {...base, ...draft} : base;
  if (!currentDocument && initialCategory) content.category = initialCategory;
  if (draft && !hasRecoveryDraft) clearDocumentDraft(currentDocument?.id || 'new');
  documentSession.dirty = hasRecoveryDraft;
  $('#documentDialogTitle').textContent = currentDocument ? currentDocument.title : '新建文档';
  $('#documentTitle').value = content.title;
  $('#documentCategory').value = content.category;
  renderDocumentTagOptions(content.tags || []);
  $('#documentBody').value = content.body;
  $('#documentCategoryOptions').innerHTML = [...new Set([...(configData?.document_categories || []), ...documents.map(item => item.category).filter(Boolean)])].map(value => `<option value="${escapeHtml(value)}"></option>`).join('');
  $('#deleteDocument').style.display = currentDocument ? '' : 'none';
  $('#exportDocument').style.display = currentDocument ? '' : 'none';
  $('#showDocumentHistory').style.display = currentDocument ? '' : 'none';
  $('.document-external-editor').style.display = currentDocument ? 'inline-flex' : 'none';
  updateDocumentSaveState(documentSession.dirty ? '' : currentDocument ? '✓ 已保存' : '将保存为本地 Markdown');
  $('#documentDialog').classList.remove('expanded');
  $('#documentDialog').classList.toggle('outline-collapsed', documentOutlineCollapsed);
  setDocumentMode(currentDocument ? 'read' : 'visual', {reset:true});
  $('#documentDialog').showModal();
  refreshDocumentBacklinks(currentDocument?.id || '');
  if (!currentDocument) setTimeout(() => $('#documentTitle').focus(), 30);
  if (hasRecoveryDraft) notify('已恢复未保存的文档草稿', '草稿尚未写入 Markdown，请检查后手动保存');
}

function documentEditorPayload() {
  return {title:$('#documentTitle').value.trim(), category:$('#documentCategory').value.trim() || '未分类', tags:selectedDocumentTags(), body:documentMarkdownContent()};
}

let documentUploadActive = null;
const documentUploadStorageKey = id => `workbench-document-upload:${configData?.data_dir || ''}:${id || 'new'}`;

function readDocumentUpload() {
  try { return JSON.parse(localStorage.getItem(documentUploadStorageKey(currentDocument?.id)) || 'null'); }
  catch { return null; }
}

function documentUploadBlocked() {
  return Boolean(documentUploadActive && documentUploadActive.phase !== 'saving') || Boolean(readDocumentUpload());
}

function documentAttachmentMarkdown(attachment) {
  const label = markdownCore.escapeLinkLabel(attachment.name);
  const path = attachment.path.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
  return `${attachment.mime.startsWith('image/') ? '!' : ''}[${label}](${path})`;
}

async function finishDocumentUpload(operation, result) {
  if (currentDocument?.id !== operation.documentId || configData.data_dir !== operation.directory) return;
  if (['failed', 'abandoned'].includes(result.state)) {
    localStorage.removeItem(documentUploadStorageKey(operation.documentId));
    notify('附件上传未完成', '未插入链接，当前输入仍保留。可重新选择文件上传。', true);
    return;
  }
  if (result.state !== 'completed' || !result.receipt) throw new Error('上传仍在进行，请稍后查询原操作');
  const receipt = result.receipt;
  const latest = await api(`/documents/${encodeURIComponent(operation.documentId)}`);
  if (currentDocument?.id !== operation.documentId || configData.data_dir !== operation.directory) return;
  if (![operation.baseRevision, receipt.revision].includes(currentDocument.revision) || latest.revision !== receipt.revision) {
    persistDocumentDraft();
    localStorage.removeItem(documentUploadStorageKey(operation.documentId));
    showDocumentConflict(latest);
    notify('附件已存入，文档还有其他修改', '请在冲突窗口核对正文及附件链接，当前输入没有被覆盖', true);
    return;
  }
  const link = documentAttachmentMarkdown(receipt.attachment);
  let body = documentMarkdownContent();
  if (!body.includes(link)) body += `${body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n'}${link}\n`;
  // Only the current editor body is merged. The server's older body is never
  // used as the current editor payload or declared saved.
  currentDocument = {...currentDocument, attachments:latest.attachments, revision:receipt.revision, file_mtime:latest.file_mtime};
  $('#documentBody').value = body;
  renderLoadedDocumentBody();
  documentSession.dirty = true;
  persistDocumentDraft();
  localStorage.removeItem(documentUploadStorageKey(operation.documentId));
  notify('附件已存入', receipt.attachment.name);
}

async function resolveDocumentUpload() {
  const operation = readDocumentUpload();
  if (!operation || documentUploadActive) return;
  documentUploadActive = {...operation, phase:'query'};
  updateDocumentSaveState('正在查询原上传…');
  try { await finishDocumentUpload(operation, await api(operation.path)); }
  catch (error) {
    persistDocumentDraft();
    if (error.status === 404 && error.payload?.code === 'document_upload_not_found' && currentDocument?.id === operation.documentId && configData.data_dir === operation.directory) {
      localStorage.removeItem(documentUploadStorageKey(operation.documentId));
      const latest = await api(`/documents/${encodeURIComponent(operation.documentId)}`);
      if (currentDocument?.id === operation.documentId) showDocumentConflict(latest);
      notify('原上传未被接收', '当前输入仍保留，请处理文档冲突后重新选择附件', true);
    } else notify('上传结果待查询', `${error.message}。请保留当前操作，不要重复上传。`, true);
  }
  finally {
    documentUploadActive = null;
    updateDocumentSaveState(readDocumentUpload() ? '上传结果待查询 · 输入已保留草稿' : '');
    if (documentSession.dirty && !readDocumentUpload()) documentSession.schedule(() => saveDocument({readAfterSave:false, notifyUser:false}));
  }
}

async function uploadDocumentAttachment(file) {
  if (!file || documentUploadActive || readDocumentUpload()) return;
  if (file.size > 100 * 1024 * 1024) { notify('附件过大', '单文件上限100 MiB', true); return; }
  documentUploadActive = {phase:'saving'};
  const originalId = currentDocument?.id;
  const directory = configData.data_dir;
  let operation;
  try {
    const deadline = Date.now() + 60_000;
    while (documentSession.saving && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    if (documentSession.saving || originalId !== currentDocument?.id) throw new Error('请等待当前保存完成');
    const saved = await saveDocument({readAfterSave:false, notifyUser:false});
    if (!saved) throw new Error('请先处理文档保存或冲突，附件尚未上传');
    documentSession.cancel();
    const operationId = crypto.randomUUID();
    operation = {operationId, documentId:saved.id, baseRevision:saved.revision, directory,
      path:`/documents/${encodeURIComponent(saved.id)}/attachments/uploads/${operationId}`};
    localStorage.setItem(documentUploadStorageKey(saved.id), JSON.stringify(operation));
    documentUploadActive = {...operation, phase:'uploading'};
    persistDocumentDraft();
    updateDocumentSaveState('附件正在上传 · 可继续输入，自动保存暂停');
    const response = await fetch(`/api${operation.path}?name=${encodeURIComponent(file.name)}&expected_revision=${encodeURIComponent(saved.revision)}`, {method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:file});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '附件上传失败');
    await finishDocumentUpload(operation, result);
  } catch (error) { persistDocumentDraft(); notify(operation ? '上传结果待查询' : '附件尚未上传', error.message, true); }
  finally {
    documentUploadActive = null;
    updateDocumentSaveState(readDocumentUpload() ? '上传结果待查询 · 输入已保留草稿' : '');
    if (documentSession.dirty && !readDocumentUpload()) documentSession.schedule(() => saveDocument({readAfterSave:false, notifyUser:false}));
  }
}

async function saveDocument({readAfterSave = false, notifyUser = true} = {}) {
  documentSession.cancel();
  if (documentUploadBlocked()) { persistDocumentDraft(); return null; }
  if (documentSession.saving) return null;
  if (!documentSession.dirty && currentDocument) return currentDocument;
  const title = $('#documentTitle').value.trim();
  if (!title) { $('#documentTitle').focus(); notify('文档标题不能为空', '请输入标题后再保存', true); return null; }
  const editable = documentEditorPayload();
  const signature = JSON.stringify(editable);
  const payload = {...editable, expected_revision:currentDocument?.revision};
  const previousDraftId = currentDocument?.id || 'new';
  const documentId = currentDocument?.id || '';
  const request = requestRegistry.begin('document-save', previousDraftId);
  requestRegistry.invalidate('document-refresh');
  documentSession.saving = true;
  updateDocumentSaveState('正在保存…');
  try {
    const saved = await api(documentId ? `/documents/${encodeURIComponent(documentId)}` : '/documents', {method:documentId ? 'PATCH' : 'POST', body:JSON.stringify(payload)});
    if (!requestRegistry.isCurrent(request)) return null;
    const latestDocuments = await refreshDocuments();
    if (!requestRegistry.isCurrent(request)) return null;
    const hasNewChanges = JSON.stringify(documentEditorPayload()) !== signature;
    currentDocument = saved;
    documentSession.dirty = hasNewChanges;
    if (hasNewChanges) persistDocumentDraft();
    else clearDocumentDraft(saved.id);
    if (previousDraftId !== saved.id) clearDocumentDraft(previousDraftId);
    documents = latestDocuments || documents;
    documentOpenCategories.add(saved.category || '未分类');
    renderDocumentsPage();
    refreshDocumentBacklinks(saved.id);
    if (readAfterSave && !hasNewChanges) setDocumentMode('read');
    $('#documentDialogTitle').textContent = $('#documentTitle').value.trim() || saved.title;
    $('#documentOutlineTitle').textContent = $('#documentDialogTitle').textContent;
    $('#deleteDocument').style.display = '';
    $('#exportDocument').style.display = '';
    $('#showDocumentHistory').style.display = '';
    $('.document-external-editor').style.display = 'inline-flex';
    updateDocumentSaveState(hasNewChanges ? '● 仍有未保存的修改' : '✓ 已保存 · 刚刚');
    if (hasNewChanges) documentSession.schedule(() => saveDocument({readAfterSave:false, notifyUser:false}));
    if (notifyUser && !hasNewChanges) notify('文档已保存', saved.category);
    return hasNewChanges ? null : saved;
  } catch (error) {
    if (!requestRegistry.isCurrent(request)) return null;
    documentSession.dirty = true;
    persistDocumentDraft();
    updateDocumentSaveState('保存失败，请重试');
    if (error.status === 409 && currentDocument?.id === documentId) showDocumentConflict(await api(`/documents/${encodeURIComponent(documentId)}`));
    else notify('文档保存失败', error.message, true);
    return null;
  } finally {
    if (requestRegistry.isCurrent(request)) {
      documentSession.saving = false;
      updateDocumentSaveState($('#documentSaveState').textContent);
    }
  }
}

async function openCurrentDocumentExternal() {
  if (!currentDocument) return;
  if (documentSession.dirty && !await saveDocument({readAfterSave:false, notifyUser:false})) return;
  const button = $('#openDocumentExternal');
  const label = $('#documentExternalEditorLabel');
  const original = label.textContent;
  button.disabled = true; label.textContent = '正在打开…';
  try {
    const result = await api(`/documents/${encodeURIComponent(currentDocument.id)}/open-external`, {method:'POST'});
    notify(`已使用${result.editor}打开`, `${result.file} · 外部保存后工作台会自动检测修改`);
  } catch (error) { notify('无法打开外部编辑器', error.message, true); }
  finally { button.disabled = false; label.textContent = original; }
}

function documentHasUnsavedChanges() {
  return documentSession.dirty;
}

async function closeDocumentEditor(options = {}) {
  if (documentUploadActive) { persistDocumentDraft(); notify('附件正在上传', '当前输入已保留草稿，请等待上传结束'); return false; }
  documentSession.cancel();
  if (documentHasUnsavedChanges()) {
    const choice = await askUnsavedChanges(`文档「${$('#documentTitle').value.trim() || '未命名文档'}」`);
    if (choice === 'cancel') return false;
    if (choice === 'save' && !await saveDocument({readAfterSave:false, notifyUser:false})) return false;
    if (choice === 'discard') { clearDocumentDraft(); documentSession.dirty = false; }
  }
  $('#documentDialog').close();
  if (!options.preserveItemLink) requestRegistry.invalidate('item-link');
  requestRegistry.invalidate('document-backlinks');
  requestRegistry.invalidate('document-save');
  requestRegistry.invalidate('document-refresh');
  renderDocumentBacklinks();
  $('#documentColorPalette').hidden = true;
  documentEditorHost.clearSelection();
  return true;
}

function reloadCurrentDocumentFromDisk(latest) {
  if (!latest || !currentDocument || latest.id !== currentDocument.id) return;
  currentDocument = latest;
  documentSession.dirty = false;
  clearDocumentDraft(latest.id);
  $('#documentDialogTitle').textContent = latest.title;
  $('#documentTitle').value = latest.title;
  $('#documentCategory').value = latest.category || '';
  renderDocumentTagOptions(latest.tags || []);
  $('#documentBody').value = latest.body || '';
  renderLoadedDocumentBody();
  scheduleDocumentOutlineUpdate();
  updateDocumentSaveState('✓ 已同步外部修改');
  delete $('#documentDialog').dataset.pendingExternalMtime;
  notify('已同步外部 Markdown 修改', latest.title);
}

async function deleteDocument() {
  if (!currentDocument || !await appConfirm({title:'将文档移入回收站？', message:`「${currentDocument.title}」`, detail:'稍后可以在回收站中恢复。', confirmText:'移入回收站', danger:true})) return;
  try {
    await api(`/documents/${encodeURIComponent(currentDocument.id)}`, {method:'DELETE'});
    clearDocumentDraft(currentDocument.id); documentSession.dirty = false;
    $('#documentDialog').close(); currentDocument = null; await refreshDocuments(); renderDocumentsPage(); notify('文档已移入回收站');
  } catch (error) { notify('文档删除失败', error.message, true); }
}

function downloadKnowledgeFile(path) {
  const link = document.createElement('a');
  link.href = `/api${path}`;
  link.download = '';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function exportSelectedDocuments() {
  const documentIds = [...documentSelection];
  if (!documentIds.length) return;
  try {
    const response = await fetch('/api/documents/export', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({document_ids:documentIds})});
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `导出失败 (${response.status})`);
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a'); link.href = url; link.download = 'knowledge-documents.zip'; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`正在导出 ${documentIds.length} 篇文档`, '所选文档将打包为 ZIP');
    documentSelection.clear(); documentExportMode = false; renderDocumentsPage();
  } catch (error) { notify('文档导出失败', error.message, true); }
}

function knowledgeImportCategories() {
  return knowledgeCore.categoryNames(documents, configData?.document_categories || []);
}

async function chooseKnowledgeImportCategory() {
  const categories = knowledgeImportCategories();
  return appPrompt({
    title:'导入知识库文档',
    message:'先选择目标分类，再选择一个或多个 Markdown 文件。',
    detail:'所选分类会覆盖文档内原有的分类元数据。',
    confirmText:'下一步',
    input:{
      label:'目标分类', placeholder:'请选择分类', readOnly:true, select:false,
      choices:categories.map(name => ({label:name, value:name, color:'#64748b'})),
    },
  });
}

async function startKnowledgeImport(category = '') {
  const targetCategory = category || await chooseKnowledgeImportCategory();
  if (!targetCategory) return;
  knowledgeImportCategory = targetCategory;
  $('#knowledgeImportInput').click();
}

async function importKnowledgeDocuments(files, category = '未分类') {
  const markdownFiles = [...files].filter(file => file.name.toLowerCase().endsWith('.md'));
  if (!markdownFiles.length) return notify('没有可导入的 Markdown 文档', '请选择 .md 文件', true);
  let imported = 0;
  try {
    for (const file of markdownFiles) {
      await api('/documents/import', {method:'POST', body:JSON.stringify({name:file.name, content:await file.text(), category})});
      imported += 1;
    }
    await refreshDocuments();
    documentOpenCategories.add(category);
    renderDocumentsPage();
    notify(`已导入 ${imported} 篇文档`, `已保存到「${category}」`);
  } catch (error) {
    await refreshDocuments(); renderDocumentsPage();
    notify('文档导入未全部完成', `${imported ? `「${category}」中已导入 ${imported} 篇；` : ''}${error.message}`, true);
  }
}

const trashFeature = trashCore.create({
  root:$('#managePage'),
  actions:$('#manageActions'),
  content:$('#manageContent'),
  api,
  confirm:appConfirm,
  notify,
  escapeHtml,
  refreshData,
  isActive:() => activeManagePage === 'trash',
});

const agentSettingsFeature = window.Workbench.agentSettings.create({
  root:$('#manageContent'), api, escapeHtml, confirm:appConfirm, notify,
  isActive:() => currentPage === 'agent_settings',
});

const agentProposalsFeature = window.Workbench.agentProposals.create({
  root:$('#manageContent'), api, escapeHtml, confirm:appConfirm, notify,
  renderMarkdown:(body, resource) => markdownToHtml(body, false, resource),
  isActive:() => currentPage === 'agent_proposals',
  openItemLink:async link => {
    if (!await openItemLink(link)) return false;
    history.replaceState(null, '', `/?item=${encodeURIComponent(link.kind)}&itemId=${encodeURIComponent(link.itemId)}`);
    return true;
  },
});

function tagUsageRecords(tagName) {
  return [
    ...records.filter(record => (record.tags || []).includes(tagName)),
    ...documents.filter(item => (item.tags || []).includes(tagName)).map(item => ({...item, type:'document'})),
  ];
}

function statusUsageRecords(recordType, statusName, statusId = '') {
  const workflow = (configData?.workflow_templates || []).find(item => item.id === selectedWorkflowId);
  const originalName = workflow?.statuses?.[recordType]?.find(item => item.id === statusId)?.name || statusName;
  return records.filter(record => record.type === recordType && record.status === originalName && workflowForProject(record.project_id)?.id === selectedWorkflowId);
}

function statusTemplateColor(recordType, statusId, statusName) {
  const workflow = (configData?.workflow_templates || []).find(item => item.id === selectedWorkflowId);
  return safeColor(workflow?.statuses?.[recordType]?.find(item => item.id === statusId || item.name === statusName)?.color);
}

const usageFeature = manageCore.createUsageNavigator({
  dialog:$('#usageDialog'),
  manageRoot:$('#managePage'),
  recordBackButton:$('#recordBack'),
  escapeHtml,
  typeIcons,
  typeNames,
  projectName,
  tagColor,
  statusColor:statusTemplateColor,
  tagUsage:tagUsageRecords,
  statusUsage:statusUsageRecords,
  openRecord:recordId => openDrawer(recordId, {fromUsage:true}),
  openDocument:documentId => openDocument(documentId),
});

function updateRecordBackButton() {
  usageFeature.updateRecordBack(recordNavigationStack.length);
}

function openUsageDetail(detail, options = {}) { usageFeature.openDetail(detail, options); }
function openUsageOverview(kind, options = {}) { usageFeature.openOverview(kind, options); }
function closeUsageDialog() { usageFeature.close(); }

function tagEditorHtml(tag) {
  const usageName = tag.original_name ?? tag.name ?? '';
  const originalColor = safeColor(tag.color || '#64748b');
  const count = usageName ? tagUsageRecords(usageName).length : 0;
  const actions = usageName
    ? `<button type="button" class="usage-button tag-usage-button ${count ? 'in-use' : ''}" title="查看使用此标签的记录">${count} 条</button><button class="remove-global-tag" aria-label="删除标签" title="删除标签">✕</button>`
    : '<button type="button" class="tag-row-save" data-save-tag-row title="保存新标签">保存</button><button type="button" class="tag-row-cancel" data-cancel-tag-row title="取消新建">取消</button>';
  return `<div class="tag-edit ${usageName ? '' : 'tag-row-dirty'}" data-original-name="${escapeHtml(usageName)}" data-original-color="${originalColor}"><label class="tag-select" title="选择标签"><input type="checkbox" data-tag-select aria-label="选择标签 ${escapeHtml(tag.name)}"><span></span></label>${colorPickerHtml(originalColor, '标签颜色')}<input type="text" value="${escapeHtml(tag.name)}" aria-label="标签名称"><div class="tag-edit-actions">${actions}</div></div>`;
}

function updateTagBatchUI() {
  const inputs = $$('[data-tag-select]');
  const selected = inputs.filter(input => input.checked);
  const selectAll = $('#selectAllTags');
  if (selectAll) {
    selectAll.checked = Boolean(inputs.length) && selected.length === inputs.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < inputs.length;
  }
  if ($('#tagSelectionCount')) $('#tagSelectionCount').textContent = `已选择 ${selected.length} 个标签`;
  if ($('#batchDeleteTags')) $('#batchDeleteTags').disabled = !selected.length;
}

async function deleteSelectedTags() {
  const rows = $$('[data-tag-select]:checked').map(input => input.closest('.tag-edit'));
  if (!rows.length) return;
  const blocked = rows.filter(row => tagUsageRecords(row.dataset.originalName || $('input[type="text"]', row).value.trim()).length);
  const removable = rows.filter(row => !blocked.includes(row));
  if (!removable.length) {
    notify('所选标签均在使用中', '请先从相关记录或知识库文档中移除引用', true);
    return;
  }
  const names = removable.map(row => row.dataset.originalName || $('input[type="text"]', row).value.trim()).filter(Boolean);
  const detail = blocked.length ? `另有 ${blocked.length} 个正在使用的标签将被跳过。` : '删除后会立即更新标签库，此操作无法撤销。';
  if (!await appConfirm({title:`删除所选 ${removable.length} 个标签？`, message:names.join('、'), detail, confirmText:'批量删除', danger:true})) return;
  removable.forEach(row => row.remove());
  await saveTags();
}

function updateTagRowDirtyState(row) {
  if (!row) return;
  const originalName = row.dataset.originalName || '';
  const originalColor = (row.dataset.originalColor || '#64748b').toLowerCase();
  const name = $('input[type="text"]', row).value;
  const color = $('input[type="color"]', row).value.toLowerCase();
  const dirty = !originalName || name !== originalName || color !== originalColor;
  row.classList.toggle('tag-row-dirty', dirty);
  const actions = $('.tag-edit-actions', row);
  if (!actions) return;
  if (dirty) {
    actions.innerHTML = '<button type="button" class="tag-row-save" data-save-tag-row title="保存此标签修改">保存</button><button type="button" class="tag-row-cancel" data-cancel-tag-row title="取消此标签修改">取消</button>';
    return;
  }
  const count = tagUsageRecords(originalName).length;
  actions.innerHTML = `<button type="button" class="usage-button tag-usage-button ${count ? 'in-use' : ''}" title="查看使用此标签的记录">${count} 条</button><button class="remove-global-tag" aria-label="删除标签" title="删除标签">✕</button>`;
}

async function saveTags() {
  const rows = $$('.tag-edit');
  const tags = rows.map(row => ({name:$('input[type="text"]', row).value.trim(), color:$('input[type="color"]', row).value, original:row.dataset.originalName})).filter(item => item.name);
  const renames = Object.fromEntries(tags.filter(item => item.original && item.original !== item.name).map(item => [item.original,item.name]));
  const remainingOriginals = new Set(tags.map(item => item.original).filter(Boolean));
  const removed = (configData.tags || []).map(item => item.name).filter(name => !remainingOriginals.has(name) && !renames[name]);
  try {
    configData.tags = await api('/tags', {method:'PUT', body:JSON.stringify({tags:tags.map(({name,color}) => ({name,color})), renames, removed})});
    await Promise.allSettled([refreshRecords(), refreshDocuments()]);
    if (activeManagePage === 'tags') {
      const savedByName = new Map(configData.tags.map(tag => [tag.name, tag]));
      const seen = new Set();
      $$('.tag-edit').forEach(row => {
        const name = $('input[type="text"]', row).value.trim();
        const saved = savedByName.get(name);
        if (!saved || seen.has(saved.name)) { row.remove(); return; }
        seen.add(saved.name);
        row.dataset.originalName = saved.name;
        row.dataset.originalColor = safeColor(saved.color || '#64748b');
        $('input[type="text"]', row).value = saved.name;
        syncColorPicker($('[data-color-picker]', row), row.dataset.originalColor);
        row.classList.remove('new-config-row');
        updateTagRowDirtyState(row);
      });
      const addButton = $('#addGlobalTag');
      configData.tags.filter(tag => !seen.has(tag.name)).forEach(tag => addButton?.insertAdjacentHTML('beforebegin', tagEditorHtml(tag)));
      updateTagBatchUI();
      captureManageSnapshot('tags');
    }
    notify('标签库已保存', '标签重命名、合并或删除已同步到记录和知识库文档');
    return true;
  }
  catch (error) { notify('标签保存失败', error.message, true); return false; }
}

function statusEditorHtml(status, recordType = '', options = {}) {
  const count = recordType ? statusUsageRecords(recordType, status.name, status.id).length : 0;
  const color = safeColor(status.color || '#64748b');
  const actions = options.newItem
    ? '<button type="button" class="status-row-save" data-save-status-row title="保存新状态">保存</button><button type="button" class="status-row-cancel" data-cancel-status-row title="取消新建">取消</button>'
    : `<button type="button" class="usage-button status-usage-button ${count ? 'in-use' : ''}" title="查看使用此状态的记录">${count} 条</button><button class="remove-status" aria-label="删除状态" title="删除状态">✕</button>`;
  return `<div class="status-edit-row ${options.newItem ? 'status-row-dirty' : ''}" data-status-id="${escapeHtml(status.id)}" data-original-name="${escapeHtml(options.newItem ? '' : status.name)}" data-original-color="${color}" data-original-completed="${Boolean(status.completed)}"><label class="status-select" title="选择状态"><input type="checkbox" data-status-select aria-label="选择状态 ${escapeHtml(status.name)}"><span></span></label>${colorPickerHtml(color, '状态颜色')}<input type="text" value="${escapeHtml(status.name)}" aria-label="状态名称"><label class="status-completed-label" title="完成状态"><input class="status-completed" type="checkbox" ${status.completed ? 'checked' : ''}></label><div class="status-edit-actions">${actions}</div></div>`;
}

function updateStatusRowDirtyState(row) {
  if (!row) return;
  const dirty = !row.dataset.originalName
    || $('input[type="text"]', row).value !== row.dataset.originalName
    || $('input[type="color"]', row).value.toLowerCase() !== (row.dataset.originalColor || '#64748b').toLowerCase()
    || $('.status-completed', row).checked !== (row.dataset.originalCompleted === 'true');
  row.classList.toggle('status-row-dirty', dirty);
  const actions = $('.status-edit-actions', row);
  if (!actions) return;
  if (dirty) {
    actions.innerHTML = '<button type="button" class="status-row-save" data-save-status-row title="保存此状态修改">保存</button><button type="button" class="status-row-cancel" data-cancel-status-row title="取消此状态修改">取消</button>';
    return;
  }
  const type = row.closest('.template-panel')?.dataset.templateType || '';
  const count = statusUsageRecords(type, row.dataset.originalName, row.dataset.statusId || '').length;
  actions.innerHTML = `<button type="button" class="usage-button status-usage-button ${count ? 'in-use' : ''}" title="查看使用此状态的记录">${count} 条</button><button class="remove-status" aria-label="删除状态" title="删除状态">✕</button>`;
}

function updateStatusBatchUI() {
  const inputs = $$('[data-status-select]');
  const selected = inputs.filter(input => input.checked);
  const selectAll = $('#selectAllStatuses');
  if (selectAll) { selectAll.checked = Boolean(inputs.length) && selected.length === inputs.length; selectAll.indeterminate = selected.length > 0 && selected.length < inputs.length; }
  if ($('#statusSelectionCount')) $('#statusSelectionCount').textContent = `已选择 ${selected.length} 个状态`;
  if ($('#batchDeleteStatuses')) $('#batchDeleteStatuses').disabled = !selected.length;
}

async function deleteSelectedStatuses() {
  const rows = $$('[data-status-select]:checked').map(input => input.closest('.status-edit-row'));
  if (!rows.length) return;
  const usage = row => statusUsageRecords(row.closest('.template-panel')?.dataset.templateType, row.dataset.originalName || $('input[type="text"]', row).value.trim(), row.dataset.statusId || '');
  const blocked = rows.filter(row => usage(row).length);
  const removable = rows.filter(row => !blocked.includes(row));
  if (!removable.length) { notify('所选状态均在使用中', '请先把相关记录移动到其他状态', true); return; }
  const names = removable.map(row => $('input[type="text"]', row).value.trim()).filter(Boolean);
  const detail = blocked.length ? `另有 ${blocked.length} 个正在使用的状态将被跳过。` : '删除后会立即更新当前工作流，此操作无法撤销。';
  if (!await appConfirm({title:`删除所选 ${removable.length} 个状态？`, message:names.join('、'), detail, confirmText:'批量删除', danger:true})) return;
  removable.forEach(row => row.remove());
  await saveTemplates();
}

function colorPickerHtml(color, label) {
  const value = /^#[0-9a-f]{6}$/i.test(color || '') ? color.toLowerCase() : '#64748b';
  const recent = recentColors('workbench-recent-management-colors');
  const swatch = colorValue => `<button type="button" data-color-value="${colorValue}" aria-label="颜色 ${colorValue}" title="${colorValue.toUpperCase()}"><i style="background:${colorValue}"></i></button>`;
  return `<div class="color-picker" data-color-picker><button type="button" class="color-picker-trigger" aria-label="选择${escapeHtml(label)}" aria-expanded="false" title="${escapeHtml(label)}：${value}"><i style="background:${value}"></i></button><div class="color-picker-popover" role="dialog" aria-label="${escapeHtml(label)}选项"><div class="color-palette color-theme-palette">${COLOR_THEME_PALETTE.map(swatch).join('')}</div><div class="color-palette color-shade-palette">${COLOR_SHADE_PALETTE.flat().map(swatch).join('')}</div>${recent.length ? `<span class="color-section-label">最近使用</span><div class="color-palette color-recent-palette">${recent.map(swatch).join('')}</div>` : ''}<label class="custom-color-row"><input type="color" value="${value}" aria-label="自定义${escapeHtml(label)}"><i></i><span>更多颜色</span><code>${value.toUpperCase()}</code><b>›</b></label></div></div>`;
}

function syncColorPicker(picker, value) {
  if (!picker) return;
  const normalized = value.toLowerCase();
  const input = $('input[type="color"]', picker);
  input.value = normalized;
  $('.color-picker-trigger i', picker).style.background = normalized;
  $('.color-picker-trigger', picker).title = `${input.getAttribute('aria-label').replace(/^自定义/, '')}：${normalized}`;
  $('code', picker).textContent = normalized.toUpperCase();
  $$('[data-color-value]', picker).forEach(button => button.classList.toggle('selected', button.dataset.colorValue === normalized));
}

async function saveTemplates() {
  const workflow = configData.workflow_templates.find(item => item.id === selectedWorkflowId);
  if (!workflow) return false;
  const statuses = {...workflow.statuses};
  $$('.template-panel').forEach(panel => {
    const type = panel.dataset.templateType;
    statuses[type] = $$('.status-edit-row', panel).map((row, index) => {
      const id = row.dataset.statusId || `${type}_${Date.now()}_${index}`;
      const original = workflow.statuses[type]?.find(status => status.id === id);
      return {...original, id, name:$('input[type="text"]', row).value.trim(), color:$('input[type="color"]', row).value,
        completed:$('.status-completed', row).checked};
    }).filter(status => status.name);
  });
  try {
    const templates = configData.workflow_templates.map(item => item.id === workflow.id ? {...item, statuses} : item);
    if (!await workflowCommand('compat_catalogue', {templates})) return false;
    await refreshData();
    if (activeManagePage === 'status_templates') await renderManagePage('status_templates');
    notify('工作流已保存', '使用此模板的项目已同步');
    return true;
  } catch (error) { notify('模板保存失败', error.message, true); return false; }
}

async function applyDataDirectory() {
  if (documentUploadActive) { notify('附件正在上传', '请等待上传结束后切换目录'); return false; }
  const path = $('#dataDirectoryInput')?.value.trim() || '';
  const mode = $('#dataDirectoryMode')?.value || 'migrate';
  if (!path) { $('#dataDirectoryInput')?.focus(); notify('目录不能为空', '请输入当前电脑上的完整目录路径', true); return false; }
  if (path === configData.data_dir) { captureManageSnapshot('settings'); notify('目录没有变化', path); return true; }
  const description = mode === 'migrate'
    ? '工作台会把当前全部数据复制到新目录，原目录将保留作为备份。确定继续吗？'
    : '工作台将立即读取该目录中的内容，不会复制当前数据。确定继续吗？';
  if (!await appConfirm({title:'切换数据目录？', message:description, detail:'切换前请确认目标目录与当前工作台数据均已妥善备份。', confirmText:'确认切换'})) return false;
  const button = $('#saveDataDirectory');
  if (button) { button.disabled = true; button.textContent = '正在切换…'; }
  try {
    configData = await api('/data-directory', {method:'PUT', body:JSON.stringify({path, mode})});
    window.workbenchDataDir = configData.data_dir;
    conceptMapFeature.suspendGallery();
    selectedProjectId = '';
    await refreshData();
    await renderManagePage('settings');
    notify('数据目录已切换', configData.data_dir);
    return true;
  } catch (error) {
    if (button) { button.disabled = false; button.textContent = '应用新目录'; }
    notify('目录切换失败', error.message, true);
    return false;
  }
}

let historyKind = 'record';
let historyItem = null;
async function showHistory(kind = 'record') {
  const item = kind === 'document' ? currentDocument : currentRecord;
  if (!item) return;
  if (kind === 'document' ? documentSession.dirty : recordSession.dirty) {
    notify('请先保存当前修改', '历史恢复前需要处理未保存内容', true);
    return;
  }
  historyKind = kind;
  historyItem = item;
  try {
    const versions = await api(`/${kind === 'document' ? 'documents' : 'records'}/${encodeURIComponent(item.id)}/history`);
    $('#historyList').innerHTML = versions.length ? versions.map(version => `<div class="history-row"><div><strong>${escapeHtml(version.title || item.title)}</strong><small>${escapeHtml(version.updated || version.version)} · ${escapeHtml(version.status || '')}</small></div><button data-preview-version="${escapeHtml(version.version)}">查看此版</button><button data-restore-version="${escapeHtml(version.version)}">恢复此版</button><p>${escapeHtml(version.preview || '')}</p></div>`).join('') : '<div class="empty-state">还没有历史版本；首次修改后会自动生成。</div>';
    $('#historyDialog').showModal();
  } catch (error) { notify('历史记录加载失败', error.message, true); }
}

function createPastedImageInsertion(target) {
  if (target.closest('.editor')) {
    const editor = $('.editor');
    editor.focus();
    const selection = selectionInsideEditor(editor);
    if (!selection) placeCaret(editor, false);
    const activeSelection = selectionInsideEditor(editor), range = activeSelection.getRangeAt(0);
    const placeholder = document.createElement('span');
    placeholder.className = 'editor-image-uploading'; placeholder.contentEditable = 'false'; placeholder.textContent = '图片上传中…';
    range.deleteContents(); range.insertNode(placeholder); range.setStartAfter(placeholder); range.collapse(true);
    activeSelection.removeAllRanges(); activeSelection.addRange(range);
    return {mode:'visual', placeholder};
  }
  const source = $('.markdown-source'), token = `{{WORKBENCH_IMAGE_${Date.now()}_${Math.random().toString(36).slice(2)}}}`;
  const start = source.selectionStart ?? source.value.length, end = source.selectionEnd ?? start;
  source.value = `${source.value.slice(0, start)}${token}${source.value.slice(end)}`;
  source.selectionStart = source.selectionEnd = start + token.length;
  return {mode:'markdown', source, token};
}

function finishPastedImageInsertion(insertion, attachment) {
  const markdown = `![${attachment.name}](${attachment.path})`;
  if (insertion.mode === 'visual') {
    const wrapper = document.createElement('div'); wrapper.innerHTML = markdownToHtml(markdown, true);
    insertion.placeholder.replaceWith(wrapper.querySelector('img'));
  } else {
    insertion.source.value = insertion.source.value.replace(insertion.token, markdown);
    $('.markdown-preview').innerHTML = markdownToHtml(insertion.source.value);
    const position = insertion.source.value.indexOf(markdown) + markdown.length;
    insertion.source.selectionStart = insertion.source.selectionEnd = position;
  }
  markEditorChanged();
}

function cancelPastedImageInsertion(insertion) {
  if (!insertion) return;
  if (insertion.mode === 'visual') insertion.placeholder.remove();
  else insertion.source.value = insertion.source.value.replace(insertion.token, '');
}

async function uploadAttachment(file, options = {}) {
  if (!currentRecord || !file) return;
  const insertion = options.insertion || null;
  if (!insertion && recordSession.dirty && !await saveEditorNow()) return;
  if (!currentRecord) return;
  const recordId = currentRecord.id;
  const request = requestRegistry.begin('record-attachment', recordId);
  try {
    const append = insertion ? '0' : '1';
    const response = await fetch(`/api/records/${encodeURIComponent(recordId)}/attachments/upload?name=${encodeURIComponent(file.name)}&append=${append}`, {method:'POST', headers:{'Content-Type':file.type || 'application/octet-stream'}, body:file});
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `上传失败 (${response.status})`);
    if (!requestRegistry.isCurrent(request) || currentRecord?.id !== recordId) return result;
    const latest = await api(`/records/${encodeURIComponent(recordId)}`);
    if (!requestRegistry.isCurrent(request) || currentRecord?.id !== recordId) return result;
    if (insertion) {
      currentRecord.attachments = latest.attachments;
      finishPastedImageInsertion(insertion, result);
    } else {
      currentRecord = latest;
      renderMarkdownEditor($('.editor'), currentRecord.body, true);
      $('.markdown-source').value = currentRecord.body;
      $('.markdown-preview').innerHTML = markdownToHtml(currentRecord.body);
    }
    renderAttachments();
    if (projectAssetProjectId === latest.project_id) {
      projectAssetProjectId = '';
      projectAssetRecords = [];
      if ($('#projectPage').classList.contains('active') && projectTab === 'assets') renderProjectPage();
    }
    notify(`附件已保存：${file.name}`, insertion ? '图片已插入当前光标位置，保存正文后写入 Markdown' : 'Markdown 正文已加入相对路径引用');
    return result;
  } catch (error) {
    if (!requestRegistry.isCurrent(request) || currentRecord?.id !== recordId) return null;
    cancelPastedImageInsertion(insertion);
    notify('附件上传失败', error.message, true);
    return null;
  }
}

async function uploadProjectAssets(files) {
  const project = projects.find(item => item.id === selectedProjectId);
  if (!project || !files?.length) return false;
  const request = requestRegistry.begin('project-asset-upload', project.id);
  const category = ($('#projectAssetUploadCategory')?.value || '').trim();
  const validFiles = [...files];
  if (!validFiles.length) return false;
  const uploadButton = $('#uploadProjectAsset');
  if (uploadButton) { uploadButton.disabled = true; uploadButton.textContent = `上传中 0/${validFiles.length}`; }
  let completed = 0;
  try {
    for (const file of validFiles) {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/assets/upload?name=${encodeURIComponent(file.name)}&category=${encodeURIComponent(category)}`, {method:'POST', headers:{'Content-Type':file.type || 'application/octet-stream'}, body:file});
      const item = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(item.error || `上传失败 (${response.status})`);
      completed += 1;
      if (uploadButton) uploadButton.textContent = `上传中 ${completed}/${validFiles.length}`;
    }
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== project.id) return true;
    await loadProjectAssets(project.id, {force:true});
    if (!requestRegistry.isCurrent(request) || selectedProjectId !== project.id) return true;
    renderProjectPage();
    notify(`已上传 ${completed} 个项目附件`, category ? `分类：${category}` : '未设置分类');
    return true;
  } catch (error) {
    if (requestRegistry.isCurrent(request) && selectedProjectId === project.id) {
      await loadProjectAssets(project.id, {force:true});
      if (requestRegistry.isCurrent(request) && selectedProjectId === project.id) {
        renderProjectPage();
        notify('项目附件上传失败', `${completed ? `已完成 ${completed} 个；` : ''}${error.message}`, true);
      }
    }
    return false;
  } finally {
    if (uploadButton?.isConnected) { uploadButton.disabled = false; uploadButton.textContent = '＋ 上传附件'; }
  }
}

function editorDraftKey(recordId) {
  return recordSession.key(recordId);
}

function readEditorDraft(recordId) {
  return recordSession.read(recordId);
}

function clearEditorDraft(recordId = currentRecord?.id) {
  if (recordId) recordSession.clear(recordId);
}

function persistEditorDraft() {
  if (!currentRecord || !recordSession.dirty) return;
  recordSession.write(currentRecord.id, {
    title:$('.drawer-title').value,
    body:localEditorContent(),
    info_fields:currentRecord.type === 'info' ? infoFieldsFrom($('#drawerInfoFieldList')) : undefined,
    info_color:currentRecord.type === 'info' ? drawerInfoColor() : undefined,
    savedAt:new Date().toISOString()
  });
}

function updateSaveIndicator(message = '') {
  $('#drawerTimes').innerHTML = timestampsHtml(currentRecord, true);
  const indicator = $('.save-indicator');
  indicator.textContent = message || (recordSession.dirty ? '● 有未保存的修改' : '✓ 已保存');
  indicator.classList.toggle('saving', recordSession.dirty || /正在|失败/.test(message));
  $('#saveRecord').disabled = !recordSession.dirty || recordSession.saving;
}

function scheduleEditorSave() {
  recordSession.cancel();
  persistEditorDraft();
  updateSaveIndicator();
  if (autoSaveOnLeaveEnabled() && currentRecord && !recordConflict.current) recordSession.schedule(() => saveEditorNow());
}

function recordEditorPayload() {
  const changes = {title:$('.drawer-title').value.trim(), body:localEditorContent()};
  if (currentRecord?.type === 'info') {
    changes.info_fields = infoFieldsFrom($('#drawerInfoFieldList'));
    changes.info_color = drawerInfoColor();
  }
  return changes;
}

async function saveEditorNow() {
  recordSession.cancel();
  if (recordSession.saving) return false;
  if (!currentRecord || !recordSession.dirty || recordConflict.current) return !recordSession.dirty;
  const recordId = currentRecord.id;
  const title = $('.drawer-title').value.trim();
  if (!title) {
    notify('标题不能为空', '请输入标题后再保存', true);
    $('.drawer-title').focus();
    return false;
  }
  const changes = recordEditorPayload();
  const signature = JSON.stringify(changes);
  const request = requestRegistry.begin('record-save', recordId);
  $('.save-indicator').textContent = '正在保存…';
  $('.save-indicator').classList.add('saving');
  $('#saveRecord').disabled = true;
  recordSession.saving = true;
  requestRegistry.invalidate('record-refresh');
  try {
    await updateRecord(recordId, changes, undefined, request);
    if (!requestRegistry.isCurrent(request) || currentRecord?.id !== recordId) return false;
    const hasNewChanges = JSON.stringify(recordEditorPayload()) !== signature;
    renderRelations();
    if (currentRecord?.type === 'info') {
      $('#drawerTags').innerHTML = `${(currentRecord.tags || []).map(drawerTagHtml).join('')}<button id="addRecordTag">＋ 添加标签</button>`;
      if (!hasNewChanges) applyInfoRecordPalette(currentRecord);
    }
    recordSession.dirty = hasNewChanges;
    if (hasNewChanges) persistEditorDraft();
    else clearEditorDraft(recordId);
    updateSaveIndicator(hasNewChanges ? '● 仍有未保存的修改' : '✓ 已保存 · 刚刚');
    if (hasNewChanges && autoSaveOnLeaveEnabled()) recordSession.schedule(() => saveEditorNow());
    return !hasNewChanges;
  } catch {
    if (!requestRegistry.isCurrent(request) || currentRecord?.id !== recordId) return false;
    recordSession.dirty = true;
    persistEditorDraft();
    updateSaveIndicator('保存失败，请重试');
    return false;
  } finally {
    if (requestRegistry.isCurrent(request) && currentRecord?.id === recordId) {
      recordSession.saving = false;
      updateSaveIndicator($('.save-indicator').textContent);
    }
  }
}

function autoSaveOnLeaveEnabled() {
  return Boolean($('#saveOnLeave')?.checked);
}

async function confirmLeaveRecord() {
  if (!recordSession.dirty) return true;
  if (autoSaveOnLeaveEnabled()) return saveEditorNow();
  const choice = await askUnsavedChanges(`记录「${$('.drawer-title').value.trim() || currentRecord?.id}」`);
  if (choice === 'cancel') return false;
  if (choice === 'save') return saveEditorNow();
  clearEditorDraft();
  recordSession.dirty = false;
  return true;
}

async function closeDrawer(options = {}) {
  if (!await confirmLeaveRecord()) return false;
  if (!options.preserveItemLink) requestRegistry.invalidate('item-link');
  requestRegistry.invalidate('record-detail');
  requestRegistry.invalidate('record-attachment');
  detailDrawer.classList.remove('visible'); detailDrawer.setAttribute('aria-hidden', 'true');
  detailDrawer.classList.remove('editor-expanded');
  editorExpanded = false;
  $('#toggleEditorExpand').setAttribute('aria-pressed', 'false');
  $('#toggleEditorExpand').textContent = '⛶ 展开编辑';
  $('#toggleEditorExpand').title = '展开编辑区域';
  recordNavigationStack = [];
  if (!options.preserveUsageContext) usageFeature.clearReturnContext();
  updateRecordBackButton();
  hideOverlayIfClear();
  return true;
}

async function returnToUsage() {
  if (!usageFeature.hasReturnContext()) return closeDrawer();
  if (!await closeDrawer({preserveUsageContext:true})) return false;
  return usageFeature.restoreReturnContext();
}

async function closeRecordView() {
  return usageFeature.hasReturnContext() ? returnToUsage() : closeDrawer();
}

async function refreshData() {
  const projectRequest = requestRegistry.begin('project-refresh');
  const loaded = await Promise.all([api('/projects'), refreshRecords()]);
  if (requestRegistry.isCurrent(projectRequest)) projects = loaded[0];
  if (!projects.some(project => project.id === selectedProjectId)) selectedProjectId = projects.find(project => project.status !== 'archived')?.id || projects[0]?.id || '';
  renderNavigation(); renderDashboard();
  if ($('#projectPage').classList.contains('active')) renderProjectPage();
  persistNavigationState();
}

function recordSignature(items) {
  return items.map(item => `${item.id}:${item.file_mtime || item.updated}`).sort().join('|');
}

async function updateRecord(recordId, changes, successMessage, saveRequest = null) {
  try {
    requestRegistry.invalidate('record-refresh');
    const base = currentRecord?.id === recordId ? currentRecord : records.find(item => item.id === recordId);
    const updated = await api(`/records/${encodeURIComponent(recordId)}`, {method:'PATCH', body:JSON.stringify({expected_revision:base?.revision, ...changes})});
    if (saveRequest && !requestRegistry.isCurrent(saveRequest)) return updated;
    const index = records.findIndex(item => item.id === recordId);
    if (index >= 0) records[index] = updated;
    lastRecordSignature = recordSignature(records);
    if (currentRecord?.id === recordId) { currentRecord = updated; updateSaveIndicator(); }
    if (projectAssetProjectId === updated.project_id) {
      projectAssetProjectId = '';
      projectAssetRecords = [];
    }
    renderDashboard();
    if ($('#projectPage').classList.contains('active')) renderProjectPage();
    if (successMessage) notify(successMessage);
    return updated;
  } catch (error) {
    if (saveRequest && !requestRegistry.isCurrent(saveRequest)) throw error;
    if (error.status === 409 && currentRecord?.id === recordId) showConflict(await api(`/records/${encodeURIComponent(recordId)}`));
    else notify('保存失败', error.message, true);
    throw error;
  }
}

async function createItem() {
  const title = $('#createTitle').value.trim();
  if (!title) { $('#createTitle').focus(); $('#createTitle').style.borderColor = '#df4b4b'; return; }
  $('#createTitle').style.borderColor = '';
  const submitButton = $('#createSubmit');
  if (submitButton.disabled) return;
  submitButton.disabled = true;
  try {
    if (selectedType === '项目') {
      const project = await api('/projects', {method:'POST', body:JSON.stringify({name:title, description:$('#createBodyField textarea').value})});
      selectedProjectId = project.id;
    } else {
      const recordType = typeMap[selectedType];
      const statusOption = $('#createStatus').selectedOptions[0];
      const payload = {type:recordType, title, project_id:$('#projectSelect').value || null, body:$('#createBodyField textarea').value};
      if (recordType === 'info') {
        payload.info_fields = infoFieldsFrom($('#createInfoFieldList'));
        payload.tags = selectedCreateTags();
        if (!payload.info_fields.length) { notify('请填写至少一个信息字段', '输入字段名称和对应内容后再创建', true); $('[data-info-field-name]', $('#createInfoFieldList')).focus(); return; }
      }
      else Object.assign(payload, {status:$('#createStatus').value, completed:statusOption?.dataset.completed === 'true', priority:$('#createPriority').value});
      await api('/records', {method:'POST', body:JSON.stringify(payload)});
    }
    createDialog.close();
    $('#createTitle').value = ''; $('#createBodyField textarea').value = ''; renderCreateInfoFields(); renderCreateTagOptions();
    await refreshData();
    notify(`已创建${selectedType}：${title}`, selectedType === '项目' ? '项目目录与 README.md 已生成' : 'Markdown 文件已保存到本地目录');
  } catch (error) { notify('创建失败', error.message, true); }
  finally { submitButton.disabled = false; }
}

function prepareImportPreview(name, content) {
  const parsed = knowledgeCore.parseMarkdownImport(name, content);
  pendingImport = {name, content};
  $('#importType').value = parsed.type;
  $('#importTitle').value = parsed.title;
  $('#importProject').innerHTML = `<option value="">不属于项目</option>${projects.map(project => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`).join('')}`;
  $('#importProject').value = projects.some(item => item.id === parsed.projectId) ? parsed.projectId : (selectedProjectId || '');
  $('#importContentPreview').value = parsed.body.slice(0, 4000);
  $('#importSourceName').textContent = name;
  $('#importPreviewDialog').showModal();
}

const searchFeature = searchCore.create({
  panel:searchPanel,
  trigger:$('#searchTrigger'),
  api,
  notify,
  escapeHtml,
  getProjects:() => projects,
  projectName,
  typeNames,
  typeIcon,
  summary:record => record.type === 'info'
    ? (record.info_fields || []).map(field => `${field.name}：${field.value}`).join(' · ').slice(0, 65)
    : markdownToPlainText(record.body, 65, record.title),
  showOverlay,
  hideOverlay:hideOverlayIfClear,
  isAvailable:() => apiAvailable,
});

function closeKanbanMenu() {
  const menu = $('#kanbanContextMenu');
  menu.classList.remove('visible'); menu.setAttribute('aria-hidden', 'true'); menu.innerHTML = '';
  $('.document-card-submenu')?.remove();
}

function showKanbanMenu(anchor, html) {
  $('.document-card-submenu')?.remove();
  const menu = $('#kanbanContextMenu');
  menu.innerHTML = html; menu.classList.add('visible'); menu.setAttribute('aria-hidden', 'false');
  const anchorRect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const left = Math.min(window.innerWidth - menuRect.width - 12, Math.max(12, anchorRect.right - menuRect.width));
  const below = anchorRect.bottom + 6;
  const top = below + menuRect.height <= window.innerHeight - 12 ? below : Math.max(12, anchorRect.top - menuRect.height - 6);
  menu.style.left = `${left}px`; menu.style.top = `${top}px`;
}

function openProjectSortMenu(button) {
  const current = configData?.project_sort?.mode || 'custom';
  const rules = [
    ['custom', '⠿', '手动拖动排序'],
    ['updated', '◷', '最近更新优先'],
    ['name', 'A', '按项目名称'],
    ['created', '＋', '最新创建优先'],
    ['record_count', '#', '记录数量多优先'],
  ];
  showKanbanMenu(button, `<div class="context-menu-title">项目排序</div><div class="context-menu-label">选择排序规则</div>${rules.map(([mode, icon, label]) => `<button data-menu-action="sort-projects" data-sort-mode="${mode}"><i class="sort-rule-icon">${icon}</i>${label}${current === mode ? '<span>✓</span>' : ''}</button>`).join('')}<div class="context-menu-note">选择“手动拖动排序”后，可直接上下拖动侧边栏项目。</div>`);
}

function openRecordSortMenu(button) {
  const project = projects.find(item => item.id === selectedProjectId);
  const keys = recordSortKeys();
  if (!project || !keys) return;
  const current = project[keys.sort] || 'manual';
  const rules = [
    ['manual', '⠿', '手动拖动排序'],
    ['updated', '◷', '最近更新优先'],
    ['priority', '!', '按优先级'],
    ['due', '▣', '截止日期临近优先'],
    ['title', 'A', '按标题名称'],
    ['created', '＋', '最新创建优先'],
  ];
  showKanbanMenu(button, `<div class="context-menu-title">记录排序</div><div class="context-menu-label">当前记录类型的排序规则</div>${rules.map(([mode, icon, label]) => `<button data-menu-action="sort-records" data-sort-mode="${mode}"><i class="sort-rule-icon">${icon}</i>${label}${current === mode ? '<span>✓</span>' : ''}</button>`).join('')}<div class="context-menu-note">手动模式下，可在状态内调整位置，也可拖到其他状态的指定位置。</div>`);
}

function openCardMenu(button, recordId) {
  const record = records.find(item => item.id === recordId);
  if (!record) return;
  const statuses = statusesFor(record.type, record.project_id);
  showKanbanMenu(button, `<div class="context-menu-title">${escapeHtml(record.id)}</div><button data-menu-action="open-record" data-record="${escapeHtml(record.id)}">打开编辑</button><button data-menu-action="copy-record-id" data-record="${escapeHtml(record.id)}">复制记录 ID</button><div class="context-menu-separator"></div><div class="context-menu-label">移动到状态</div>${statuses.map(status => `<button data-menu-action="move-record" data-record="${escapeHtml(record.id)}" data-status="${escapeHtml(status.name)}" data-completed="${Boolean(status.completed)}" ${status.name === record.status ? 'disabled' : ''}><i class="column-dot" style="background:${escapeHtml(status.color || '#87919e')}"></i>${escapeHtml(status.name)}${status.name === record.status ? '<span>当前</span>' : ''}</button>`).join('')}<div class="context-menu-separator"></div><button class="danger-item" data-menu-action="delete-record" data-record="${escapeHtml(record.id)}">移入回收站</button>`);
}

function openColumnMenu(button) {
  const column = button.closest('.kanban-column');
  const columns = $$('.kanban-column', $('#kanban'));
  const index = columns.indexOf(column);
  const rules = [['manual','⠿','手动拖动'],['updated','◷','最近更新'],['priority','!','优先级'],['due','▣','截止日期'],['title','A','标题名称'],['created','＋','最新创建']];
  showKanbanMenu(button, `<div class="context-menu-title">${escapeHtml(column.dataset.status)}</div><button data-menu-action="new-in-column" data-status="${escapeHtml(column.dataset.status)}">＋ 在此状态中新建</button><div class="context-menu-separator"></div><div class="context-menu-label">此状态内的记录排序</div>${rules.map(([mode, icon, label]) => `<button data-menu-action="sort-status-records" data-status="${escapeHtml(column.dataset.status)}" data-sort-mode="${mode}"><i class="sort-rule-icon">${icon}</i>${label}${column.dataset.recordSortMode === mode ? '<span>✓</span>' : ''}</button>`).join('')}<div class="context-menu-separator"></div><button data-menu-action="move-column-left" data-status="${escapeHtml(column.dataset.status)}" ${index <= 0 ? 'disabled' : ''}>← 向左移动状态</button><button data-menu-action="move-column-right" data-status="${escapeHtml(column.dataset.status)}" ${index >= columns.length - 1 ? 'disabled' : ''}>→ 向右移动状态</button><div class="context-menu-separator"></div><button data-menu-action="manage-statuses">管理状态与颜色</button>`);
}

async function persistColumnOrder() {
  const board = $('#kanban');
  const orderKey = board.dataset.orderKey;
  if (!orderKey || !selectedProjectId) return;
  const order = $$('.kanban-column', board).map(column => column.dataset.status);
  try {
    const updated = await api(`/projects/${encodeURIComponent(selectedProjectId)}`, {method:'PATCH', body:JSON.stringify({[orderKey]:order})});
    const index = projects.findIndex(item => item.id === selectedProjectId);
    if (index >= 0) projects[index] = updated;
    notify('状态顺序已保存', order.join(' → '));
  } catch (error) { notify('状态顺序保存失败', error.message, true); renderProjectPage(); }
}

async function persistRecordOrder(visibleOrder, manualStatuses = [], quiet = false) {
  const board = $('#kanban');
  const project = projects.find(item => item.id === selectedProjectId);
  const sortKey = board.dataset.recordSortKey;
  const orderKey = board.dataset.recordOrderKey;
  const statusSortsKey = board.dataset.statusRecordSortsKey;
  if (!project || !sortKey || !orderKey || !statusSortsKey) return;
  const displayed = visibleOrder || $$('.kanban-card', board).map(card => card.dataset.recordId);
  const tabType = {issues:'issue', todos:'todo'}[projectTab];
  const eligible = records.filter(record => record.project_id === selectedProjectId && (projectTab === 'overview' ? ['issue', 'todo'].includes(record.type) : (!tabType || record.type === tabType))).map(record => record.id);
  const merged = projectViewCore.mergeVisibleOrder(project[orderKey], eligible, displayed);
  const statusSorts = {...(project[statusSortsKey] || {})};
  manualStatuses.filter(Boolean).forEach(status => { statusSorts[status] = 'manual'; });
  const updated = await api(`/projects/${encodeURIComponent(selectedProjectId)}`, {method:'PATCH', body:JSON.stringify({[orderKey]:merged, [statusSortsKey]:statusSorts})});
  const index = projects.findIndex(item => item.id === selectedProjectId);
  if (index >= 0) projects[index] = updated;
  if (!quiet) notify('记录顺序已保存');
}

function currentInfoCardOrder() {
  const columns = $$('[data-info-card-column]', $('#kanban')).map(column => $$('.info-display-card', column).map(card => card.dataset.recordId));
  const order = [];
  const length = Math.max(0, ...columns.map(column => column.length));
  for (let index = 0; index < length; index += 1) columns.forEach(column => { if (column[index]) order.push(column[index]); });
  return order;
}

async function persistInfoCardOrder() {
  const project = projects.find(item => item.id === selectedProjectId);
  if (!project) return;
  const displayed = currentInfoCardOrder();
  const eligible = records.filter(record => record.project_id === selectedProjectId && record.type === 'info').map(record => record.id);
  const merged = projectViewCore.mergeVisibleOrder(project.info_record_order, eligible, displayed);
  try {
    const updated = await api(`/projects/${encodeURIComponent(selectedProjectId)}`, {method:'PATCH', body:JSON.stringify({info_record_sort:'manual', info_record_order:merged})});
    const projectIndex = projects.findIndex(item => item.id === selectedProjectId);
    if (projectIndex >= 0) projects[projectIndex] = updated;
    notify('信息卡片顺序已保存');
    renderProjectPage();
  } catch (error) { notify('信息卡片排序保存失败', error.message, true); renderProjectPage(); }
}

function bindInfoCardDragAndDrop() {
  const section = $('.info-card-section', $('#kanban'));
  if (!section) return;
  $$('.info-display-card', section).forEach(card => {
    card.addEventListener('dragstart', event => {
      if (event.target.closest('button')) { event.preventDefault(); return; }
      draggedInfoCard = card;
      card.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', card.dataset.recordId);
    });
    card.addEventListener('dragover', event => {
      if (!draggedInfoCard || draggedInfoCard === card) return;
      event.preventDefault();
      const rect = card.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) card.before(draggedInfoCard); else card.after(draggedInfoCard);
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      $$('[data-info-card-column]', section).forEach(column => column.classList.remove('drag-over'));
      draggedInfoCard = null;
    });
  });
  $$('[data-info-card-column]', section).forEach(column => {
    column.addEventListener('dragover', event => {
      if (!draggedInfoCard) return;
      event.preventDefault();
      column.classList.add('drag-over');
      if (!event.target.closest('.info-display-card')) column.appendChild(draggedInfoCard);
    });
    column.addEventListener('dragleave', event => { if (!column.contains(event.relatedTarget)) column.classList.remove('drag-over'); });
    column.addEventListener('drop', event => {
      if (!draggedInfoCard) return;
      event.preventDefault();
      const card = draggedInfoCard;
      card.classList.remove('dragging');
      draggedInfoCard = null;
      column.classList.remove('drag-over');
      persistInfoCardOrder();
    });
  });
}

function bindDragAndDrop() {
  $$('.kanban-card').forEach(card => {
    card.addEventListener('dragstart', event => { draggedCard = card; draggedCardSourceStatus = card.closest('.kanban-column')?.dataset.status || ''; draggedColumn = null; cardOrderChanged = false; cardDropHandled = false; card.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.stopPropagation(); });
    card.addEventListener('dragover', event => {
      if (!draggedCard || draggedCard === card) return;
      event.preventDefault(); event.stopPropagation();
      const rect = card.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) card.before(draggedCard); else card.after(draggedCard);
      cardOrderChanged = true;
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging'); $$('.kanban-column').forEach(column => column.classList.remove('drag-over'));
      const shouldRestore = cardOrderChanged && !cardDropHandled;
      draggedCard = null;
      if (shouldRestore) renderProjectPage();
    });
  });
  let columnOrderChanged = false;
  $$('.kanban-column').forEach(column => {
    const header = $('header', column);
    header.addEventListener('dragstart', event => {
      if (event.target.closest('button')) { event.preventDefault(); return; }
      draggedColumn = column; draggedCard = null; columnOrderChanged = false;
      column.classList.add('column-dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', column.dataset.status);
    });
    header.addEventListener('dragend', () => {
      column.classList.remove('column-dragging'); $$('.kanban-column').forEach(item => item.classList.remove('column-drop-target'));
      if (columnOrderChanged) persistColumnOrder();
      draggedColumn = null; columnOrderChanged = false;
    });
    column.addEventListener('dragover', event => {
      event.preventDefault();
      if (draggedColumn) {
        if (draggedColumn === column) return;
        column.classList.add('column-drop-target');
        const rect = column.getBoundingClientRect();
        if (event.clientX < rect.left + rect.width / 2) column.before(draggedColumn); else column.after(draggedColumn);
        columnOrderChanged = true;
        return;
      }
      if (!draggedCard) return;
      column.classList.add('drag-over');
      const stack = $('.card-stack', column);
      if (event.target === stack) {
        stack.appendChild(draggedCard); cardOrderChanged = true;
      }
    });
    column.addEventListener('dragleave', event => { if (!column.contains(event.relatedTarget)) column.classList.remove('drag-over'); });
    column.addEventListener('drop', async event => {
      event.preventDefault(); column.classList.remove('drag-over', 'column-drop-target');
      if (draggedColumn) { if (columnOrderChanged) await persistColumnOrder(); columnOrderChanged = false; return; }
      if (!draggedCard) return;
      const id = draggedCard.dataset.recordId;
      cardDropHandled = true;
      const stack = $('.card-stack', column);
      if (!stack.contains(draggedCard)) stack.appendChild(draggedCard);
      const visibleOrder = $$('.kanban-card', $('#kanban')).map(card => card.dataset.recordId);
      try {
        await persistRecordOrder(visibleOrder, [draggedCardSourceStatus, column.dataset.status], true);
        const record = records.find(item => item.id === id);
        const targetStatus = record && recordStatusMeta(record, column.dataset.status);
        await updateRecord(id, {status:column.dataset.status, completed:targetStatus ? Boolean(targetStatus.completed) : column.dataset.completed === 'true'}, `位置与状态已更新为「${column.dataset.status}」`);
      } catch (error) { notify('记录排序保存失败', error.message, true); renderProjectPage(); }
    });
  });
}

document.addEventListener('click', async event => {
  const codeCopyButton = event.target.closest('[data-copy-code]');
  if (codeCopyButton) {
    const code = codeCopyButton.closest('pre')?.querySelector('code')
      || codeCopyButton.closest('.code-block')?.querySelector('pre code');
    if (!code) return;
    const value = code.textContent || '';
    try {
      await navigator.clipboard.writeText(value);
      codeCopyButton.dataset.copyLabel = '已复制';
      codeCopyButton.classList.add('copied');
      setTimeout(() => {
        codeCopyButton.dataset.copyLabel = '复制';
        codeCopyButton.classList.remove('copied');
      }, 1600);
    } catch {
      await appPrompt({title:'复制代码块', message:'浏览器未允许自动复制，请从下方手动复制：', confirmText:'完成', cancelText:'关闭', input:{label:'代码内容', value, readOnly:true}});
    }
    return;
  }
  if (event.target.closest('#openGlobalStats')) { openGlobalStats(); return; }
  if (event.target.closest('#closeGlobalStats') || event.target.closest('#dismissGlobalStats')) { $('#globalStatsDialog').close(); return; }
  const globalStatsProject = event.target.closest('[data-global-stats-project]');
  if (globalStatsProject) {
    $('#globalStatsDialog').close();
    selectedProjectId = globalStatsProject.dataset.globalStatsProject;
    projectTab = 'overview';
    await setPage('project');
    return;
  }
  if (event.target.closest('#manageHome')) { openHomeLayoutDialog(); return; }
  if (event.target.closest('#configureStatusWatch') || event.target.closest('#emptyConfigureStatusWatch')) { openStatusWatchDialog(); return; }
  if (event.target.closest('#closeStatusWatch') || event.target.closest('#cancelStatusWatch')) { $('#statusWatchDialog').close('cancel'); return; }
  if (event.target.closest('#clearStatusWatch')) {
    $$('#statusWatchOptions input').forEach(input => { input.checked = false; });
    updateStatusWatchSelectionCount();
    return;
  }
  if (event.target.closest('#saveStatusWatch')) {
    homeLayout.statusWatch = $$('#statusWatchOptions input:checked').map(input => input.value);
    saveHomeLayout();
    $('#statusWatchDialog').close('confirm');
    statusWatchExpanded = false;
    renderDashboard();
    notify('关注状态已保存', homeLayout.statusWatch.length ? `已关注 ${homeLayout.statusWatch.length} 个状态` : '固定栏已清空');
    return;
  }
  if (event.target.closest('#toggleStatusWatch')) { statusWatchExpanded = !statusWatchExpanded; renderDashboard(); return; }
  if (event.target.closest('#addHomeColumn') || event.target.closest('#emptyAddHomeColumn')) { await addHomeColumn(); return; }
  const homeColumnAdd = event.target.closest('[data-home-column-add]');
  if (homeColumnAdd) { event.preventDefault(); event.stopPropagation(); closeKanbanMenu(); openHomeLayoutDialog(homeColumnAdd.dataset.homeColumnAdd); return; }
  const homeColumnToggle = event.target.closest('[data-home-column-toggle]');
  if (homeColumnToggle) {
    const columnId = homeColumnToggle.dataset.homeColumnToggle;
    if (expandedHomeColumns.has(columnId)) expandedHomeColumns.delete(columnId); else expandedHomeColumns.add(columnId);
    renderDashboard();
    return;
  }
  const homeColumnMenu = event.target.closest('[data-home-column-menu]');
  if (homeColumnMenu) { event.preventDefault(); event.stopPropagation(); openHomeColumnMenu(homeColumnMenu, homeColumnMenu.dataset.homeColumnMenu); return; }
  const homeMenuAction = event.target.closest('[data-home-menu-action]');
  if (homeMenuAction) {
    const columnId = homeMenuAction.dataset.homeMenuColumn;
    closeKanbanMenu();
    if (homeMenuAction.dataset.homeMenuAction === 'rename') await renameHomeColumn(columnId);
    if (homeMenuAction.dataset.homeMenuAction === 'delete') await deleteHomeColumn(columnId);
    return;
  }
  const homeTargetColumn = event.target.closest('[data-home-target-column]');
  if (homeTargetColumn) { homeLayoutTargetColumnId = homeTargetColumn.dataset.homeTargetColumn; renderHomeLayoutPicker(); return; }
  if (event.target.closest('#closeHomeLayout') || event.target.closest('#cancelHomeLayout')) { $('#homeLayoutDialog').close('cancel'); return; }
  if (event.target.closest('#clearHomeLayout')) { homeLayoutDraft.columns.forEach(column => { column.items = []; }); renderHomeLayoutPicker(); return; }
  if (event.target.closest('#saveHomeLayout')) {
    homeLayout = normalizeHomeLayout(homeLayoutDraft);
    saveHomeLayout();
    $('#homeLayoutDialog').close('confirm');
    renderDashboard();
    notify('首页布局已保存', `已放置 ${homeLayoutItemCount()} 项内容`);
    return;
  }
  const homeRemove = event.target.closest('[data-home-remove]');
  if (homeRemove) {
    event.preventDefault(); event.stopPropagation();
    homeLayout.columns.forEach(column => { column.items = column.items.filter(id => id !== homeRemove.dataset.homeRemove); });
    saveHomeLayout(); renderDashboard(); notify('已从首页移出', '记录本身不会被删除'); return;
  }
  const homeComplete = event.target.closest('[data-home-complete]');
  if (homeComplete) {
    event.preventDefault(); event.stopPropagation();
    const record = records.find(item => item.id === homeComplete.dataset.homeComplete);
    if (record) await updateRecord(record.id, {completed:!record.completed, status:record.completed ? '待办' : '已完成'}, record.completed ? '待办已恢复' : '待办已完成');
    return;
  }
  const documentColorMenu = event.target.closest('[data-document-color-menu]');
  if (documentColorMenu) { openDocumentColorPalette(documentColorMenu, documentColorMenu.dataset.documentColorMenu); return; }
  const documentColorApply = event.target.closest('[data-document-color-apply]');
  if (documentColorApply) { const command = documentColorApply.dataset.documentColorApply; applyDocumentColor(documentColorDefaults[command], command, false); return; }
  const documentColorValue = event.target.closest('[data-document-color-value]');
  if (documentColorValue) { applyDocumentColor(documentColorValue.dataset.documentColorValue); return; }
  if (!event.target.closest('#documentColorPalette')) $('#documentColorPalette').hidden = true;
  if (event.target.closest('#toggleDocumentTags')) { $('#documentTagOptions').hidden = !$('#documentTagOptions').hidden; return; }
  const removeDocumentTag = event.target.closest('[data-remove-document-tag]');
  if (removeDocumentTag) {
    const input = $$('#documentTagOptions input').find(item => item.value === removeDocumentTag.dataset.removeDocumentTag);
    if (input) input.checked = false;
    updateDocumentTagSummary();
    markDocumentChanged();
    return;
  }
  if (!event.target.closest('.document-tag-picker') && $('#documentTagOptions')) $('#documentTagOptions').hidden = true;
  if (event.target.closest('#toggleCreateTags')) { $('#createTagOptions').hidden = !$('#createTagOptions').hidden; return; }
  const removeCreateTag = event.target.closest('[data-remove-create-tag]');
  if (removeCreateTag) {
    const input = $$('#createTagOptions input').find(item => item.value === removeCreateTag.dataset.removeCreateTag);
    if (input) input.checked = false;
    updateCreateTagSummary();
    return;
  }
  if (!event.target.closest('.create-tag-picker') && $('#createTagOptions')) $('#createTagOptions').hidden = true;
  if (event.target.closest('#openDocumentExternal')) { await openCurrentDocumentExternal(); return; }
  if (event.target.closest('#chooseDocumentExternal')) { await openExternalEditorDialog(); return; }
  if (event.target.closest('#newDocument')) { openDocument(); return; }
  if (event.target.closest('#newDocumentCategory')) { await createDocumentCategory(); return; }
  const categoryNewDocumentButton = event.target.closest('[data-new-document-category]');
  if (categoryNewDocumentButton) {
    event.preventDefault();
    openDocument('', categoryNewDocumentButton.dataset.newDocumentCategory);
    return;
  }
  const renameDocumentCategoryButton = event.target.closest('[data-rename-document-category]');
  if (renameDocumentCategoryButton) { event.preventDefault(); await renameDocumentCategory(renameDocumentCategoryButton.dataset.renameDocumentCategory); return; }
  const deleteDocumentCategoryButton = event.target.closest('[data-delete-document-category]');
  if (deleteDocumentCategoryButton) { event.preventDefault(); await deleteDocumentCategory(deleteDocumentCategoryButton.dataset.deleteDocumentCategory); return; }
  if (event.target.closest('#importKnowledgeDocuments')) { await startKnowledgeImport(); return; }
  const categoryImportButton = event.target.closest('[data-import-document-category]');
  if (categoryImportButton) {
    event.preventDefault();
    await startKnowledgeImport(categoryImportButton.dataset.importDocumentCategory);
    return;
  }
  if (event.target.closest('#startDocumentExport')) { documentExportMode = true; documentSelection.clear(); renderDocumentsPage(); return; }
  if (event.target.closest('#cancelDocumentExport')) { documentExportMode = false; documentSelection.clear(); renderDocumentsPage(); return; }
  if (event.target.closest('#exportSelectedKnowledge')) { await exportSelectedDocuments(); return; }
  if (event.target.closest('#clearDocumentSelection')) { documentSelection.clear(); $$('[data-document-select]').forEach(input => { input.checked = false; }); updateDocumentSelectionUI(); return; }
  if (event.target.closest('#exportDocument') && currentDocument) { downloadKnowledgeFile(`/documents/${encodeURIComponent(currentDocument.id)}/export`); notify('正在导出文档', `${currentDocument.title}.md`); return; }
  const documentCardMenu = event.target.closest('[data-document-card-menu]');
  if (documentCardMenu) { event.preventDefault(); event.stopPropagation(); openDocumentCardMenu(documentCardMenu, documentCardMenu.dataset.documentCardMenu); return; }
  const documentCard = event.target.closest('[data-document-id]');
  if (documentCard) {
    if (documentExportMode) {
      const id = documentCard.dataset.documentId;
      if (documentSelection.has(id)) documentSelection.delete(id); else documentSelection.add(id);
      const input = $(`[data-document-select="${id}"]`); if (input) input.checked = documentSelection.has(id);
      updateDocumentSelectionUI(); return;
    }
    openDocument(documentCard.dataset.documentId); return;
  }
  if (event.target.closest('#toggleDocumentOutline')) {
    documentOutlineCollapsed = !documentOutlineCollapsed;
    localStorage.setItem('workbench-document-outline-collapsed', String(documentOutlineCollapsed));
    updateDocumentOutline();
    return;
  }
  const documentOutlineLink = event.target.closest('#documentOutlineNav [data-document-outline-index]');
  if (documentOutlineLink) { navigateDocumentOutline(documentOutlineLink); return; }
  if (event.target.closest('#closeDocumentDialog')) { await closeDocumentEditor(); return; }
  if (event.target.closest('#toggleDocumentMode')) { setDocumentMode(documentMode === 'read' ? 'visual' : 'read'); return; }
  const documentCommand = event.target.closest('[data-document-command]');
  if (documentCommand) { restoreDocumentSelection(); document.execCommand(documentCommand.dataset.documentCommand, false); markDocumentChanged(); return; }
  if (event.target.closest('[data-document-block="blockquote"]')) { restoreDocumentSelection(); toggleBlockquote($('#documentVisualEditor'), markDocumentChanged); return; }
  if (event.target.closest('#documentChecklist')) { restoreDocumentSelection(); insertTaskListBlock($('#documentVisualEditor'), markDocumentChanged); return; }
  if (event.target.closest('#documentCodeBlock')) {
    insertDocumentCodeBlock(); return;
  }
  if (event.target.closest('#documentLink')) {
    const url = await appPrompt({title:'插入链接', confirmText:'插入', input:{label:'链接地址', placeholder:'https://example.com'}});
    if (url?.trim()) { restoreDocumentSelection(); document.execCommand('createLink', false, /^(https?:|mailto:)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`); markDocumentChanged(); }
    return;
  }
  if (event.target.closest('#documentContentReference')) {
    await openReferenceDialog('document-editor');
    return;
  }
  if (event.target.closest('#documentSelectionLink')) {
    const url = await appPrompt({title:'插入链接', confirmText:'插入', input:{label:'链接地址', placeholder:'https://example.com'}});
    if (url?.trim()) { restoreDocumentSelection(); document.execCommand('createLink', false, /^(https?:|mailto:)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`); markDocumentChanged(); }
    return;
  }
  if (event.target.closest('#documentSelectionCode')) {
    const text = documentEditorHost.savedSelection()?.toString() || '代码'; restoreDocumentSelection(); document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>`); markDocumentChanged(); return;
  }
  if (event.target.closest('#saveDocument')) { await saveDocument(); return; }
  if (event.target.closest('#deleteDocument')) { await deleteDocument(); return; }
  const manageSave = event.target.closest('[data-save-manage]');
  if (manageSave) {
    if (manageSave.disabled) return;
    const originalText = manageSave.textContent;
    manageSave.disabled = true;
    manageSave.textContent = '保存中…';
    let saved = false;
    if (manageSave.dataset.saveManage === 'tags') saved = await saveTags();
    else if (manageSave.dataset.saveManage === 'status_templates') saved = await saveTemplates();
    if (!saved && manageSave.isConnected) {
      manageSave.disabled = false;
      manageSave.textContent = originalText;
    }
    return;
  }
  if (event.target.closest('#uploadProjectAsset')) { $('#projectAssetInput')?.click(); return; }
  if (event.target.closest('#manageAssetCategories')) { openAssetCategoryManager(); return; }
  if (event.target.closest('#changeIndependentAssetCategory')) { await changeIndependentAssetCategory(); return; }
  if (event.target.closest('#addAssetCategory')) {
    const editor = $('#assetCategoryEditor');
    $('.asset-category-empty', editor)?.remove();
    editor.insertAdjacentHTML('beforeend', assetCategoryRowHtml());
    $('.asset-new-category-name', editor.lastElementChild)?.focus();
    return;
  }
  const removeAssetCategory = event.target.closest('.remove-asset-category');
  if (removeAssetCategory) {
    const row = removeAssetCategory.closest('[data-asset-category-row]');
    const name = row.dataset.categoryName;
    if (name && !await appConfirm({title:`删除分类「${name}」？`, message:'分类中的附件不会被删除，将自动变为“无分类”。', confirmText:'删除分类', danger:true})) return;
    row.remove();
    if (!$('#assetCategoryEditor').children.length) $('#assetCategoryEditor').innerHTML = '<div class="empty-state asset-category-empty">还没有分类，可以创建第一个分类。</div>';
    return;
  }
  if (event.target.closest('#saveAssetCategories')) { await saveAssetCategories(); return; }
  if (event.target.closest('#applyBatchAssetCategory')) {
    const selections = selectedAssetPayloads(), category = $('#batchAssetCategory').value;
    if (!category && category !== '__uncategorized__') { notify('请选择目标分类', '也可以选择“设为无分类”', true); return; }
    try { await applyAssetCategory(selections, category); } catch (error) { notify('批量分类失败', error.message, true); }
    return;
  }
  if (event.target.closest('#deleteSelectedAssets')) { await deleteAssetsWithConfirmation(selectedAssetPayloads()); return; }
  const deleteSingleAsset = event.target.closest('[data-delete-single-asset]');
  if (deleteSingleAsset) {
    event.preventDefault(); event.stopPropagation();
    const input = $('.project-asset-select', deleteSingleAsset.closest('.project-asset-card'));
    if (input) await deleteAssetsWithConfirmation([assetPayloadFromInput(input)]);
    return;
  }
  if (event.target.closest('#clearProjectAssetFilters')) {
    projectAssetCategoryFilter = ''; projectAssetSearch = ''; renderProjectPage(); return;
  }
  const openProjectAsset = event.target.closest('[data-open-project-asset]');
  if (openProjectAsset) {
    event.preventDefault(); event.stopPropagation();
    await openProjectAttachment(selectedProjectId, openProjectAsset.dataset.openProjectAsset, openProjectAsset.dataset.assetName, openProjectAsset.dataset.assetMime);
    return;
  }
  const openRecordAsset = event.target.closest('[data-open-record-asset]');
  if (openRecordAsset) {
    event.preventDefault(); event.stopPropagation();
    await openRecordAttachment(openRecordAsset.dataset.openRecordAsset, openRecordAsset.dataset.recordAssetName, openRecordAsset.dataset.assetMime);
    return;
  }
  const timelineFilterTrigger = event.target.closest('[data-timeline-filter]');
  if (timelineFilterTrigger) {
    event.preventDefault();
    const popover = $('#timelineFilterPopover');
    if (popover.classList.contains('visible') && popover.dataset.field === timelineFilterTrigger.dataset.timelineFilter) closeTimelineFilter();
    else openTimelineFilter(timelineFilterTrigger);
    return;
  }
  const timelinePopover = event.target.closest('#timelineFilterPopover');
  if (timelinePopover) {
    if (event.target.closest('[data-timeline-filter-apply]')) {
      const field = timelinePopover.dataset.field;
      const options = $$('.timeline-filter-values input[type="checkbox"]', timelinePopover);
      const selected = options.filter(input => input.checked).map(input => input.value);
      timelineFilters[field] = selected.length === options.length ? [] : selected;
      closeTimelineFilter();
      renderManagePage('timeline');
    } else if (event.target.closest('[data-timeline-filter-clear]')) {
      timelineFilters[timelinePopover.dataset.field] = [];
      closeTimelineFilter();
      renderManagePage('timeline');
    } else if (event.target.closest('[data-timeline-filter-close]')) closeTimelineFilter();
    return;
  }
  closeTimelineFilter();
  const colorTrigger = event.target.closest('.color-picker-trigger');
  if (colorTrigger) {
    event.preventDefault();
    const picker = colorTrigger.closest('[data-color-picker]');
    const willOpen = !picker.classList.contains('open');
    $$('[data-color-picker].open').forEach(item => { item.classList.remove('open'); $('.color-picker-trigger', item).setAttribute('aria-expanded', 'false'); });
    picker.classList.toggle('open', willOpen);
    colorTrigger.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) syncColorPicker(picker, $('input[type="color"]', picker).value);
    return;
  }
  const paletteColor = event.target.closest('[data-color-value]');
  if (paletteColor) {
    event.preventDefault();
    const picker = paletteColor.closest('[data-color-picker]');
    syncColorPicker(picker, paletteColor.dataset.colorValue);
    rememberRecentColor('workbench-recent-management-colors', paletteColor.dataset.colorValue);
    updateTagRowDirtyState(picker.closest('.tag-edit'));
    updateStatusRowDirtyState(picker.closest('.status-edit-row'));
    picker.classList.remove('open');
    $('.color-picker-trigger', picker).setAttribute('aria-expanded', 'false');
    if (picker.closest('#infoColorPicker')) {
      applyInfoRecordPalette({...currentRecord, info_color:drawerInfoColor()});
      markEditorChanged();
    }
    return;
  }
  if (!event.target.closest('[data-color-picker]')) {
    $$('[data-color-picker].open').forEach(item => { item.classList.remove('open'); $('.color-picker-trigger', item).setAttribute('aria-expanded', 'false'); });
  }
  const recordSortButton = event.target.closest('#recordSortButton');
  if (recordSortButton) { event.preventDefault(); openRecordSortMenu(recordSortButton); return; }
  const projectSortButton = event.target.closest('#projectSortButton');
  if (projectSortButton) { event.preventDefault(); openProjectSortMenu(projectSortButton); return; }
  const documentCategorySortButton = event.target.closest('#documentCategorySortButton');
  if (documentCategorySortButton) { event.preventDefault(); openDocumentCategorySortMenu(documentCategorySortButton); return; }
  const documentSortButton = event.target.closest('[data-document-file-sort]');
  if (documentSortButton) { event.preventDefault(); openDocumentSortMenu(documentSortButton); return; }
  if (event.target.closest('#clearDocumentCategoryFilter')) { documentFilters.categoryQuery = ''; renderDocumentsPage(); $('#documentCategorySearch')?.focus(); return; }
  const clearDocumentFileFilter = event.target.closest('[data-clear-document-file-filter]');
  if (clearDocumentFileFilter) { const category = clearDocumentFileFilter.dataset.clearDocumentFileFilter; documentCategoryFileQueries[category] = ''; renderDocumentsPage(); $(`[data-document-file-search="${CSS.escape(category)}"]`)?.focus(); return; }
  const cardMenuButton = event.target.closest('[data-card-menu]');
  if (cardMenuButton) { event.preventDefault(); event.stopPropagation(); openCardMenu(cardMenuButton, cardMenuButton.dataset.cardMenu); return; }
  const columnMenuButton = event.target.closest('[data-column-menu]');
  if (columnMenuButton) { event.preventDefault(); event.stopPropagation(); openColumnMenu(columnMenuButton); return; }
  const menuAction = event.target.closest('[data-menu-action]');
  if (menuAction) {
    const action = menuAction.dataset.menuAction;
    const recordId = menuAction.dataset.record;
    const menuDocumentId = menuAction.dataset.document;
    if (action === 'document-card-categories') { showDocumentCategorySubmenu(menuAction, menuDocumentId); return; }
    closeKanbanMenu();
    if (action === 'open-document-card') { openDocument(menuDocumentId); return; }
    if (action === 'set-document-category') {
      const category = menuAction.dataset.category;
      try {
        await api(`/documents/${encodeURIComponent(menuDocumentId)}`, {method:'PATCH', body:JSON.stringify({category})});
        await refreshDocuments(); documentOpenCategories.add(category); renderDocumentsPage(); notify('文档分类已更新', `已移动到「${category}」`);
      } catch (error) { notify('文档分类更新失败', error.message, true); }
      return;
    }
    if (action === 'delete-document-card') {
      const item = documents.find(document => document.id === menuDocumentId);
      if (item && await appConfirm({title:'将文档移入回收站？', message:`「${item.title}」`, detail:'稍后可以在回收站中恢复。', confirmText:'移入回收站', danger:true})) {
        try { await api(`/documents/${encodeURIComponent(menuDocumentId)}`, {method:'DELETE'}); documentSelection.delete(menuDocumentId); await refreshDocuments(); renderDocumentsPage(); notify('文档已移入回收站'); }
        catch (error) { notify('文档删除失败', error.message, true); }
      }
      return;
    }
    if (action === 'sort-projects') {
      const mode = menuAction.dataset.sortMode;
      const existingOrder = configData?.project_sort?.order?.length ? configData.project_sort.order : projects.map(project => project.id);
      try {
        configData.project_sort = await api('/project-sort', {method:'PUT', body:JSON.stringify({mode, order:existingOrder})});
        await refreshData();
        const labels = {custom:'手动拖动排序', updated:'最近更新优先', name:'按项目名称', created:'最新创建优先', record_count:'记录数量多优先'};
        notify('项目排序规则已更新', labels[mode]);
      } catch (error) { notify('项目排序设置失败', error.message, true); }
    }
    if (action === 'sort-documents') {
      const mode = menuAction.dataset.sortMode;
      const category = menuAction.dataset.documentCategory;
      const labels = {manual:'手动拖动排序', updated:'最近更新优先', title:'按标题名称', created:'最新创建优先'};
      const config = knowledgeSortConfig();
      documentOpenCategories.add(category);
      await saveKnowledgeSort({file_modes:{...config.file_modes, [category]:mode}}, `「${category}」文档排序已更新`, labels[mode]);
    }
    if (action === 'sort-document-categories') {
      const mode = menuAction.dataset.sortMode;
      const labels = {manual:'手动拖动排序', name:'按分类名称', count:'文档数量多优先', updated:'最近更新优先'};
      await saveKnowledgeSort({category_mode:mode}, '分类条目排序已更新', labels[mode]);
    }
    if (action === 'sort-records') {
      const project = projects.find(item => item.id === selectedProjectId);
      const keys = recordSortKeys();
      const mode = menuAction.dataset.sortMode;
      if (project && keys) {
        const tabType = {issues:'issue', todos:'todo'}[projectTab];
        const existingOrder = Array.isArray(project[keys.order]) && project[keys.order].length
          ? project[keys.order]
          : records.filter(record => record.project_id === selectedProjectId && (projectTab === 'overview' ? ['issue', 'todo'].includes(record.type) : (!tabType || record.type === tabType))).map(record => record.id);
        try {
          const updated = await api(`/projects/${encodeURIComponent(selectedProjectId)}`, {method:'PATCH', body:JSON.stringify({[keys.sort]:mode, [keys.order]:existingOrder, [keys.statusSorts]:{}})});
          const index = projects.findIndex(item => item.id === selectedProjectId);
          if (index >= 0) projects[index] = updated;
          renderProjectPage();
          const labels = {manual:'手动拖动排序', updated:'最近更新优先', priority:'按优先级', due:'截止日期临近优先', title:'按标题名称', created:'最新创建优先'};
          notify('记录排序规则已更新', labels[mode]);
        } catch (error) { notify('记录排序设置失败', error.message, true); }
      }
    }
    if (action === 'sort-status-records') {
      const project = projects.find(item => item.id === selectedProjectId);
      const keys = recordSortKeys();
      const status = menuAction.dataset.status;
      const mode = menuAction.dataset.sortMode;
      if (project && keys && status) {
        const statusSorts = {...(project[keys.statusSorts] || {}), [status]:mode};
        try {
          const updated = await api(`/projects/${encodeURIComponent(selectedProjectId)}`, {method:'PATCH', body:JSON.stringify({[keys.statusSorts]:statusSorts})});
          const index = projects.findIndex(item => item.id === selectedProjectId);
          if (index >= 0) projects[index] = updated;
          renderProjectPage();
          const labels = {manual:'手动拖动',updated:'最近更新',priority:'优先级',due:'截止日期',title:'标题名称',created:'最新创建'};
          notify(`「${status}」排序已更新`, labels[mode]);
        } catch (error) { notify('状态排序设置失败', error.message, true); }
      }
    }
    if (action === 'open-record') await openDrawer(recordId);
    if (action === 'copy-record-id') {
      try { await navigator.clipboard.writeText(recordId); notify('记录 ID 已复制', recordId); }
      catch { await appPrompt({title:'复制记录 ID', message:'浏览器未授权自动复制，请手动复制下面的编号。', confirmText:'完成', cancelText:'关闭', input:{label:'记录编号', value:recordId, readOnly:true}}); }
    }
    if (action === 'move-record') await updateRecord(recordId, {status:menuAction.dataset.status, completed:menuAction.dataset.completed === 'true'}, `已移动到「${menuAction.dataset.status}」`);
    if (action === 'delete-record') {
      const record = records.find(item => item.id === recordId);
      if (record && await appConfirm({title:'将记录移入回收站？', message:`「${record.title}」`, detail:'记录文件不会立即永久删除，可稍后从回收站恢复。', confirmText:'移入回收站', danger:true})) {
        try { await api(`/records/${encodeURIComponent(recordId)}`, {method:'DELETE'}); await refreshData(); notify('记录已移入回收站'); }
        catch (error) { notify('删除失败', error.message, true); }
      }
    }
    if (action === 'new-in-column') {
      const type = projectTab === 'todos' ? '待办' : '问题';
      openCreate(type, {projectId:selectedProjectId, status:menuAction.dataset.status});
    }
    if (action === 'move-column-left' || action === 'move-column-right') {
      const column = $$('.kanban-column', $('#kanban')).find(item => item.dataset.status === menuAction.dataset.status);
      if (column) {
        if (action === 'move-column-left' && column.previousElementSibling) column.previousElementSibling.before(column);
        if (action === 'move-column-right' && column.nextElementSibling) column.nextElementSibling.after(column);
        await persistColumnOrder();
      }
    }
    if (action === 'manage-statuses') {
      const project = projects.find(item => item.id === selectedProjectId);
      selectedWorkflowId = project?.workflow_template || 'standard'; await setPage('status_templates');
    }
    return;
  }
  if (!event.target.closest('#kanbanContextMenu,.document-card-submenu')) closeKanbanMenu();
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) {
    if ($('#managePage').classList.contains('active') && pageButton.dataset.page === activeManagePage && !pageButton.dataset.projectId) return;
    if (!await confirmLeaveManagePage()) return;
    if (pageButton.dataset.projectId) selectedProjectId = pageButton.dataset.projectId;
    await setPage(pageButton.dataset.page);
    return;
  }
  const pageLink = event.target.closest('[data-page-link]');
  if (pageLink) { if (await confirmLeaveManagePage()) await setPage(pageLink.dataset.pageLink); return; }
  const retryManage = event.target.closest('[data-retry-manage]');
  if (retryManage) { if (await confirmLeaveManagePage()) await setPage(retryManage.dataset.retryManage); return; }
  const createButton = event.target.closest('[data-create-type]');
  if (createButton) {
    const column = createButton.closest('.kanban-column');
    const projectPage = createButton.closest('#projectPage');
    openCreate(createButton.dataset.createType, {
      projectId: projectPage ? selectedProjectId : '',
      status: column?.dataset.status || '',
    });
  }
  const removeInfoField = event.target.closest('[data-remove-info-field]');
  if (removeInfoField) {
    const list = removeInfoField.closest('#createInfoFieldList, #drawerInfoFieldList');
    removeInfoField.closest('[data-info-field-row]').remove();
    if (!list.children.length) list.insertAdjacentHTML('beforeend', infoFieldRowHtml({}, list.id === 'createInfoFieldList' ? 'create' : 'drawer'));
    if (list.id === 'drawerInfoFieldList') markEditorChanged();
    return;
  }
  const insertInfoField = event.target.closest('[data-insert-info-field]');
  if (insertInfoField) {
    insertInfoFieldIntoEditor(insertInfoField.closest('[data-info-field-row]'));
    return;
  }
  const recordsToggle = event.target.closest('.records-expand-toggle');
  if (recordsToggle) {
    const container = recordsToggle.closest('.kanban-column, .collapsible-record-list, .info-card-section');
    const expanded = !container.classList.contains('records-expanded');
    container.classList.toggle('records-expanded', expanded);
    recordsToggle.setAttribute('aria-expanded', String(expanded));
    const hiddenCount = $$('.auto-collapsed-record', container).length;
    recordsToggle.textContent = expanded ? '收起记录⌃' : `展开其余 ${hiddenCount} 条记录⌄`;
    return;
  }
  const copyInfoValue = event.target.closest('[data-copy-info-value]');
  if (copyInfoValue) {
    event.preventDefault();
    event.stopPropagation();
    const value = decodeURIComponent(copyInfoValue.dataset.copyInfoValue || '');
    try {
      await navigator.clipboard.writeText(value);
      notify('字段内容已复制', value || '空内容');
    } catch {
      await appPrompt({title:'复制字段内容', message:'浏览器未允许自动复制，请从下方复制：', value});
    }
    return;
  }
  if (event.target.closest('#resetTimelineFilters')) {
    timelineFilters = {type:[], project:[], status:[], priority:[], tag:[]};
    renderManagePage('timeline');
    return;
  }
  const timelineSortButton = event.target.closest('[data-timeline-sort]');
  if (timelineSortButton) {
    const field = timelineSortButton.dataset.timelineSort;
    if (timelineSort.field === field) timelineSort.direction = timelineSort.direction === 'asc' ? 'desc' : 'asc';
    else {
      timelineSort.field = field;
      timelineSort.direction = ['updated','created','priority'].includes(field) ? 'desc' : 'asc';
    }
    renderManagePage('timeline');
    return;
  }
  const internalReference = event.target.closest('[data-reference-id]');
  if (internalReference) {
    event.preventDefault();
    await openReferenceToken(internalReference.dataset.referenceToken || internalReference.dataset.referenceId);
  }
  const recordButton = event.target.closest('[data-record-id]:not(.todo-row)');
  if (recordButton && !internalReference && !event.target.closest('input, select') && !event.target.closest('#drawerRecordId') && !event.target.closest('.card-menu-button')) {
    if (detailDrawer.classList.contains('visible') && recordButton.dataset.recordId !== currentRecord?.id && !await confirmLeaveRecord()) return;
    openDrawer(recordButton.dataset.recordId);
  }
  const attachment = event.target.closest('[data-attachment-name]');
  if (attachment && currentRecord) await openRecordAttachment(currentRecord.id, attachment.dataset.attachmentName, attachment.dataset.attachmentMime);
  const addStatus = event.target.closest('[data-add-status]');
  if (addStatus) {
    const list = $('.status-edit-list', addStatus.closest('.template-panel'));
    list.insertAdjacentHTML('beforeend', statusEditorHtml({id:`${addStatus.dataset.addStatus}_${Date.now()}`, name:'新状态', color:'#87919e'}, addStatus.dataset.addStatus, {newItem:true}));
    const row = list.lastElementChild;
    row.classList.add('new-config-row');
    $('input[type="text"]', row)?.select();
    row.scrollIntoView({block:'center', behavior:'smooth'});
    return;
  }
  const statusUsageButton = event.target.closest('.status-usage-button');
  if (statusUsageButton) {
    const row = statusUsageButton.closest('.status-edit-row');
    openUsageDetail({kind:'status', name:$('input[type="text"]', row).value.trim(), recordType:row.closest('.template-panel').dataset.templateType, statusId:row.dataset.statusId || ''});
    return;
  }
  const saveStatusRow = event.target.closest('[data-save-status-row]');
  if (saveStatusRow) {
    const row = saveStatusRow.closest('.status-edit-row');
    if (!$('input[type="text"]', row).value.trim()) { notify('请输入状态名称', '状态名称不能为空', true); $('input[type="text"]', row).focus(); return; }
    saveStatusRow.disabled = true; saveStatusRow.textContent = '保存中…';
    if (!await saveTemplates() && saveStatusRow.isConnected) { saveStatusRow.disabled = false; saveStatusRow.textContent = '保存'; }
    return;
  }
  const cancelStatusRow = event.target.closest('[data-cancel-status-row]');
  if (cancelStatusRow) {
    const row = cancelStatusRow.closest('.status-edit-row');
    if (!row.dataset.originalName) { row.remove(); updateStatusBatchUI(); return; }
    $('input[type="text"]', row).value = row.dataset.originalName;
    $('.status-completed', row).checked = row.dataset.originalCompleted === 'true';
    syncColorPicker($('[data-color-picker]', row), row.dataset.originalColor || '#64748b');
    updateStatusRowDirtyState(row);
    return;
  }
  const removeStatus = event.target.closest('.remove-status');
  if (removeStatus) {
    const row = removeStatus.closest('.status-edit-row');
    const recordType = removeStatus.closest('.template-panel')?.dataset.templateType;
    const workflow = configData.workflow_templates.find(item => item.id === selectedWorkflowId);
    const statusId = row.dataset.statusId;
    if (!workflow?.statuses[recordType]?.some(status => status.id === statusId)) {
      row.remove(); updateStatusBatchUI(); return;
    }
    if (hasUnsavedManageChanges()) {
      notify('请先处理未保存的工作流改动', '单个状态删除需要使用已保存的工作流版本', true);
      return;
    }
    try {
      if (await workflowCommand('delete_status', {template_id:workflow.id, record_type:recordType, status_id:statusId})) {
        await refreshData();
        await renderManagePage('status_templates');
        notify('状态已删除', '已同步受影响的记录和看板');
      }
    } catch (error) { notify('删除状态失败', error.message, true); }
    return;
  }
  if (event.target.closest('#batchDeleteStatuses')) { await deleteSelectedStatuses(); return; }
  if (event.target.closest('#saveTemplates')) { await saveTemplates(); return; }
  const workflowAction = event.target.closest('#newWorkflow, #duplicateWorkflow, #renameWorkflow, #deleteWorkflow');
  if (workflowAction) {
    if (!await confirmLeaveManagePage()) return;
    const selected = configData.workflow_templates.find(item => item.id === selectedWorkflowId);
    const operation = {newWorkflow:'create', duplicateWorkflow:'copy', renameWorkflow:'rename', deleteWorkflow:'compat_catalogue'}[workflowAction.id];
    if (operation !== 'create' && !selected) return;
    let selection;
    if (operation === 'compat_catalogue') {
      selection = {templates:configData.workflow_templates.filter(item => item.id !== selected.id)};
    } else {
      const title = {create:'新建工作流', copy:'复制工作流', rename:'重命名工作流'}[operation];
      const initial = operation === 'copy' ? `${selected.name} 副本` : operation === 'rename' ? selected.name : '';
      const name = (await appPrompt({title, input:{label:'工作流名称', value:initial}}))?.trim();
      if (!name) return;
      selection = {name, ...(operation === 'create' ? {} : {template_id:selected.id})};
    }
    try {
      const review = await workflowCommand(operation, selection);
      if (review) {
        selectedWorkflowId = review.impact.allocated_id || selectedWorkflowId;
        await refreshData();
        await renderManagePage('status_templates');
        notify('工作流已更新');
      }
    } catch (error) { notify('工作流变更失败', error.message, true); }
    return;
  }
  const previewVersion = event.target.closest('[data-preview-version]');
  if (previewVersion && historyItem) {
    try {
      const snapshot = await api(`/${historyKind === 'document' ? 'documents' : 'records'}/${encodeURIComponent(historyItem.id)}/history/${encodeURIComponent(previewVersion.dataset.previewVersion)}`);
      let preview = $('#historySnapshot');
      if (!preview) { preview = document.createElement('section'); preview.id = 'historySnapshot'; preview.className = 'markdown-preview'; $('#historyList').append(preview); }
      preview.innerHTML = `<h3>${escapeHtml(snapshot.title || historyItem.title)}</h3><small>${escapeHtml(snapshot.updated || snapshot.version)}</small>${markdownToHtml(snapshot.body || '', false, snapshot)}`;
    } catch (error) { notify('历史版本加载失败', error.message, true); }
    return;
  }
  const restoreButton = event.target.closest('[data-restore-version]');
  if (restoreButton && historyItem) {
    const item = historyItem, kind = historyKind, directory = window.workbenchDataDir;
    if (!await appConfirm({title:'恢复此历史版本？', message:'当前内容会先保存为历史版本。', confirmText:'恢复此版'})) return;
    try {
      if (directory !== window.workbenchDataDir || item !== historyItem) return;
      const route = `/${kind === 'document' ? 'documents' : 'records'}/${encodeURIComponent(item.id)}/restore`;
      const payload = {version:restoreButton.dataset.restoreVersion, expected_revision:item.revision};
      const restore = body => api(route, {method:'POST', body:JSON.stringify(body)});
      let restored;
      try { restored = await restore(payload); }
      catch (error) {
        if (error.payload?.code !== 'history_workflow_resolution_required' || directory !== window.workbenchDataDir || item !== historyItem) throw error;
        const {historical_status, current_status, statuses} = error.payload.details;
        const keep = {value:'keep', label:`保留当前状态「${current_status || '未设置'}」，仅恢复其它内容`};
        const choice = await appPrompt({title:'选择历史恢复状态', message:`旧状态「${historical_status || '未设置'}」不适用于当前工作流。`,
          input:{readOnly:true, choices:[keep, ...statuses.map(status => ({value:`replace:${status.id}`, label:status.name}))]}});
        if (!choice || directory !== window.workbenchDataDir || item !== historyItem) return;
        const statusResolution = choice === 'keep' ? {mode:'keep_current'} : {mode:'replace', status_id:choice.slice(8)};
        restored = await restore({...payload, status_resolution:statusResolution});
      }
      if (directory !== window.workbenchDataDir || item !== historyItem) return;
      $('#historyDialog').close();
      if (kind === 'document') { reloadCurrentDocumentFromDisk(restored); await refreshDocuments(); }
      else { currentRecord = restored; await refreshData(); await openDrawer(restored.id); }
      notify('历史版本已恢复');
    } catch (error) { notify('恢复失败', error.message, true); }
    return;
  }
  if (event.target.closest('#clearProjectFilters')) {
    projectFilters = {status:'', tag:'', priority:''};
    renderProjectPage();
    return;
  }
  const projectTabButton = event.target.closest('[data-project-tab]');
  if (projectTabButton) { projectTab = projectTabButton.dataset.projectTab; persistNavigationState(); renderProjectPage(); }
  const viewButton = event.target.closest('[data-view-mode]');
  if (viewButton) { projectViewMode = viewButton.dataset.viewMode; renderProjectPage(); }
  const editorButton = event.target.closest('[data-editor-mode]');
  if (editorButton) {
    if (editorMode === 'wysiwyg') { currentRecord.body = editorToMarkdown($('.editor')); $('.markdown-source').value = currentRecord.body; }
    else { currentRecord.body = $('.markdown-source').value; renderMarkdownEditor($('.editor'), currentRecord.body, true); }
    setEditorMode(editorButton.dataset.editorMode);
  }
  const editorCommand = event.target.closest('[data-editor-command]');
  if (editorCommand) {
    $('.editor').focus();
    document.execCommand(editorCommand.dataset.editorCommand, false);
    markEditorChanged();
  }
  const editorBlock = event.target.closest('[data-editor-block]');
  if (editorBlock) {
    $('.editor').focus();
    if (editorBlock.dataset.editorBlock === 'blockquote') toggleBlockquote();
    else {
      const selection = selectionInsideEditor();
      const currentBlock = selection && closestEditorBlock(selection.anchorNode);
      const nextBlock = currentBlock?.nodeName.toLowerCase() === editorBlock.dataset.editorBlock.toLowerCase() ? 'p' : editorBlock.dataset.editorBlock;
      document.execCommand('formatBlock', false, nextBlock);
      markEditorChanged();
    }
  }
  if (event.target.closest('#insertChecklist')) {
    $('.editor').focus();
    restoreLastEditorSelection();
    insertTaskListBlock($('.editor'), markEditorChanged);
  }
  if (event.target.closest('#insertCodeBlock')) {
    $('.editor').focus();
    insertCodeBlock();
  }
  if (event.target.closest('#toggleEditorExpand')) {
    editorExpanded = !editorExpanded;
    detailDrawer.classList.toggle('editor-expanded', editorExpanded);
    $('#toggleEditorExpand').setAttribute('aria-pressed', String(editorExpanded));
    $('#toggleEditorExpand').textContent = editorExpanded ? '⤢ 收起编辑' : '⛶ 展开编辑';
    $('#toggleEditorExpand').title = editorExpanded ? '收起编辑区域' : '展开编辑区域';
    requestAnimationFrame(updateEditorAutoCollapse);
  }
  if (event.target.closest('#insertEditorLink')) {
    const url = await appPrompt({title:'添加网页链接', message:'为当前选中的文字设置链接地址，可省略 https://。', confirmText:'添加链接', input:{label:'网页地址', placeholder:'example.com'}});
    if (url?.trim()) {
      const normalized = /^https?:\/\/|^mailto:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
      $('.editor').focus(); restoreLastEditorSelection(); document.execCommand('createLink', false, normalized);
      markEditorChanged();
    }
  }
  if (event.target.closest('#insertRecordReference')) {
    await openReferenceDialog('record-editor');
  }
  if (event.target.closest('#copyRecordId') || event.target.closest('#drawerRecordId')) {
    const id = currentRecord?.id;
    if (id) {
      try { await navigator.clipboard.writeText(id); notify('记录 ID 已复制', id); }
      catch { await appPrompt({title:'复制记录 ID', message:'浏览器未授权自动复制，请手动复制下面的编号。', confirmText:'完成', cancelText:'关闭', input:{label:'记录编号', value:id, readOnly:true}}); }
    }
  }
  if (event.target.closest('#recordBack')) {
    if (recordNavigationStack.length) {
      if (!await confirmLeaveRecord()) return;
      const previousId = recordNavigationStack.pop();
      await openDrawer(previousId, {preserveStack:true});
    } else if (usageFeature.hasReturnContext()) await returnToUsage();
    return;
  }
  const openProject = event.target.closest('[data-open-project]');
  if (openProject) { selectedProjectId = openProject.dataset.openProject; await setPage('project'); }
  const restoreProject = event.target.closest('[data-restore-project]');
  if (restoreProject) api(`/projects/${encodeURIComponent(restoreProject.dataset.restoreProject)}`, {method:'PATCH', body:JSON.stringify({status:'active'})}).then(async () => { await refreshData(); renderManagePage('archive'); notify('项目已恢复'); }).catch(error => notify('恢复失败', error.message, true));
  if (event.target.closest('#addGlobalTag')) {
    const manager = $('.tag-manager');
    $('#addGlobalTag').insertAdjacentHTML('beforebegin', tagEditorHtml({name:'新标签', color:'#60748a', original_name:''}));
    const row = $('#addGlobalTag').previousElementSibling;
    row.classList.add('new-config-row');
    $('input[type="text"]', row)?.select();
    row.scrollIntoView({block:'center', behavior:'smooth'});
    return;
  }
  const tagUsageButton = event.target.closest('.tag-usage-button');
  if (tagUsageButton) {
    const row = tagUsageButton.closest('.tag-edit');
    openUsageDetail({kind:'tag', name:row.dataset.originalName || $('input[type="text"]', row).value.trim()});
    return;
  }
  const saveTagRow = event.target.closest('[data-save-tag-row]');
  if (saveTagRow) {
    const row = saveTagRow.closest('.tag-edit');
    if (!$('input[type="text"]', row).value.trim()) { notify('请输入标签名称', '标签名称不能为空', true); $('input[type="text"]', row).focus(); return; }
    saveTagRow.disabled = true;
    saveTagRow.textContent = '保存中…';
    if (!await saveTags() && saveTagRow.isConnected) { saveTagRow.disabled = false; saveTagRow.textContent = '保存'; }
    return;
  }
  const cancelTagRow = event.target.closest('[data-cancel-tag-row]');
  if (cancelTagRow) {
    const row = cancelTagRow.closest('.tag-edit');
    if (!row.dataset.originalName) { row.remove(); return; }
    $('input[type="text"]', row).value = row.dataset.originalName;
    syncColorPicker($('[data-color-picker]', row), row.dataset.originalColor || '#64748b');
    updateTagRowDirtyState(row);
    return;
  }
  const removeGlobalTag = event.target.closest('.remove-global-tag');
  if (removeGlobalTag) {
    const row = removeGlobalTag.closest('.tag-edit');
    const name = row.dataset.originalName || $('input[type="text"]', row).value.trim();
    const affected = tagUsageRecords(name);
    if (affected.length) {
      openUsageDetail({kind:'tag', name});
      notify('无法删除正在使用的标签', `仍有 ${affected.length} 条内容，请先从记录或知识库文档中移除此标签`, true);
    } else if (await appConfirm({title:`删除标签「${name}」？`, message:'标签将从全局标签库中移除。', detail:'删除后无法撤销。', confirmText:'删除标签', danger:true})) {
      row.remove();
      await saveTags();
    }
    return;
  }
  if (event.target.closest('#batchDeleteTags')) { await deleteSelectedTags(); return; }
  if (event.target.closest('#saveTags')) { await saveTags(); return; }
  if (event.target.closest('#saveDataDirectory')) {
    await applyDataDirectory();
    return;
  }
  if (event.target.closest('#exportAll')) await exportArchive();
  if (event.target.closest('#importMarkdown')) $('#importMarkdownInput').click();
  if (event.target.closest('#importDirectory')) $('#importDirectoryInput').click();
  if (event.target.closest('#reportDocumentUploads,#recoverDocumentUploads,#cleanupDocumentUploads')) {
    const route = event.target.closest('#recoverDocumentUploads') ? '/document-uploads/recover' : event.target.closest('#cleanupDocumentUploads') ? '/document-uploads/cleanup' : '/document-uploads';
    try {
      const report = await api(route, route === '/document-uploads' ? {} : {method:'POST', body:'{}'});
      const uploadStates = {receiving:'接收中', failed:'上传失败', prepared:'已受理待提交', applying:'提交中', completed:'已完成', abandoned:'已放弃'};
      $('#documentUploadReport').innerHTML = [...report.items.map(item => `<p>${escapeHtml(item.operation_id)} · ${escapeHtml(item.document_id)} · <span data-document-upload-state="${escapeHtml(item.state)}">${escapeHtml(uploadStates[item.state] || item.state)}</span>${!['completed','abandoned'].includes(item.state) ? ` <button class="secondary-button" data-abandon-document-upload="${escapeHtml(item.operation_id)}" data-document-id="${escapeHtml(item.document_id)}">放弃此操作</button>` : ''}</p>`), ...report.errors.map(item => `<p>${escapeHtml(item.operation_id)} · ${escapeHtml(item.message)}${item.operation_id !== '(未知条目)' ? ` <button class="secondary-button" data-abandon-document-upload="${escapeHtml(item.operation_id)}">放弃空初始化</button>` : ''}</p>`)].join('') || '暂无文档上传操作';
    } catch (error) { notify('文档上传维护未完成', error.message, true); }
  }
  const abandonUpload = event.target.closest('[data-abandon-document-upload]');
  if (abandonUpload && await appConfirm({title:'放弃此文档上传？', message:abandonUpload.dataset.abandonDocumentUpload, detail:'不回滚已发布文件。未知或含文件的初始化目录需人工核查；空初始化可保留标识墓碑。', confirmText:'明确放弃'})) {
    try { await api('/document-uploads/abandon', {method:'POST', body:JSON.stringify({operation_id:abandonUpload.dataset.abandonDocumentUpload, document_id:abandonUpload.dataset.documentId || null, approved:true})}); $('#reportDocumentUploads').click(); }
    catch (error) { notify('放弃操作未完成', error.message, true); }
  }
  if (event.target.closest('#scanOrphanAssets')) api('/orphan-assets?report=1').then(report => { const items = report.orphans; if (report.warnings.length) { $('#orphanAssetResult').textContent = report.warnings.join('；'); return; } $('#orphanAssetResult').innerHTML = items.length ? `发现 ${items.length} 个，共 ${Math.max(1,Math.round(items.reduce((sum,item)=>sum+item.size,0)/1024))} KB　<button class="secondary-button danger-button" id="cleanupOrphanAssets">确认清理</button>` : '未发现无引用附件'; }).catch(error => notify('附件扫描失败', error.message, true));
  if (event.target.closest('#cleanupOrphanAssets') && await appConfirm({title:'永久清理无引用附件？', message:'已核对记录、文档、正文、历史、回收站及在途操作的受控引用。', detail:'清理后文件将从磁盘永久删除，无法通过回收站恢复。', confirmText:'确认清理', danger:true})) api('/orphan-assets', {method:'DELETE'}).then(result => { $('#orphanAssetResult').textContent = result.warnings?.length ? result.warnings.join('；') : `已清理 ${result.removed} 个附件`; notify('无引用附件已清理'); }).catch(error => notify('清理失败', error.message, true));
  if (event.target.closest('#exportProject')) {
    const project = projects.find(item => item.id === selectedProjectId);
    if (project) await exportArchive({project});
  }
  if (event.target.closest('#editProject')) {
    const project = projects.find(item => item.id === selectedProjectId);
    if (project) { $('#projectEditName').value = project.name; $('#projectEditDescription').value = project.description || ''; $('#projectWorkflow').innerHTML = (configData.workflow_templates || []).map(item => `<option value="${escapeHtml(item.id)}" ${item.id === (project.workflow_template || 'standard') ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join(''); projectEditSnapshot = currentProjectEditSnapshot(); $('#projectEditDialog').showModal(); }
  }
  if (event.target.closest('#archiveProject')) {
    const project = projects.find(item => item.id === selectedProjectId);
    const status = project?.status === 'archived' ? 'active' : 'archived';
    api(`/projects/${encodeURIComponent(selectedProjectId)}`, {method:'PATCH', body:JSON.stringify({status})}).then(async () => { await refreshData(); renderProjectPage(); notify(status === 'archived' ? '项目已归档' : '项目已恢复'); }).catch(error => notify('项目更新失败', error.message, true));
  }
  const removeTag = event.target.closest('[data-remove-tag]');
  if (removeTag && currentRecord) updateRecord(currentRecord.id, {tags:(currentRecord.tags || []).filter(tag => tag !== removeTag.dataset.removeTag)}, '标签已移除').then(() => openDrawer(currentRecord.id));
  if (event.target.closest('#addRecordTag') && currentRecord) {
    try { configData.tags = await api('/tags'); }
    catch (error) { notify('无法读取标签库', error.message, true); }
    const selected = new Set(currentRecord.tags || []);
    const choices = (configData?.tags || []).filter(tag => !selected.has(tag.name)).map(tag => ({label:tag.name, value:tag.name, color:tag.color}));
    const result = await openAppDialog({title:'添加标签', message:choices.length ? '可连续选择多个已有标签，也可以输入一个新标签。' : '当前没有其他可选标签，也可以直接创建新标签。', detail:choices.length ? '点击标签切换选中状态，完成后点击“添加所选”。' : '取消、右上角关闭和 Esc 均可直接退出。', confirmText:'添加所选', input:{label:'新标签名称（可选）', placeholder:'例如：前端、紧急、待确认', choices, multiple:true, required:false}});
    const typed = result.value?.trim();
    const additions = [...(result.values || []), ...(typed ? [typed] : [])];
    if (result.confirmed && additions.length) updateRecord(currentRecord.id, {tags:[...new Set([...(currentRecord.tags || []), ...additions])]}, additions.length > 1 ? `已添加 ${additions.length} 个标签` : '标签已添加').then(async () => { configData.tags = await api('/tags'); await openDrawer(currentRecord.id); });
  }
  if (event.target.closest('#addRelation') && currentRecord) { await openReferenceDialog('record-relation'); }
  const openRelated = event.target.closest('[data-open-related]');
  if (openRelated) { if (await confirmLeaveRecord()) await openDrawer(openRelated.dataset.openRelated, {fromReference:true}); }
  const insertReference = event.target.closest('[data-insert-reference]');
  if (insertReference) { await insertSelectedReference(insertReference.dataset.insertReference); return; }
  const openReference = event.target.closest('[data-open-reference]');
  if (openReference) { await openReferenceToken(openReference.dataset.openReference); return; }
  const documentBacklink = event.target.closest('[data-document-backlink]');
  if (documentBacklink) { await openReferenceToken(documentBacklink.dataset.documentBacklink.startsWith('DOC-') ? documentBacklink.dataset.documentBacklink : `${documentBacklink.dataset.documentBacklink}#body`); return; }
  const removeReference = event.target.closest('[data-remove-reference]');
  if (removeReference && currentRecord) {
    const token = removeReference.dataset.removeReference;
    const parsed = parseReferenceToken(token);
    const links = (currentRecord.links || []).filter(item => item !== token && item !== parsed?.id);
    const body = currentRecord.body.replaceAll(`[[${token}]]`, '').replace(/\n{3,}/g, '\n\n').trim();
    updateRecord(currentRecord.id, {links, body}, '关联内容已移除').then(() => openDrawer(currentRecord.id));
  }
});

$('#sidebarToggle').addEventListener('click', () => {
  const collapsed = sidebar.classList.toggle('collapsed');
  main.classList.toggle('sidebar-collapsed', collapsed);
  $('#sidebarToggle').textContent = collapsed ? '›' : '‹';
  $('#sidebarToggle').setAttribute('aria-label', collapsed ? '展开侧栏' : '折叠侧栏');
  $('#sidebarToggle').title = collapsed ? '展开侧栏' : '折叠侧栏';
});
$('#mobileMenu').addEventListener('click', () => { sidebar.classList.add('mobile-open'); showOverlay(); });
$('#themeToggle').addEventListener('click', () => {
  document.body.classList.toggle('dark');
  $('#themeToggle').textContent = document.body.classList.contains('dark') ? '☀' : '☾';
  localStorage.setItem('workbench-theme', document.body.classList.contains('dark') ? 'dark' : 'light');
});
if (localStorage.getItem('workbench-theme') === 'dark') { document.body.classList.add('dark'); $('#themeToggle').textContent = '☀'; }

$('#quickCreate').addEventListener('click', () => openCreate());
$$('.type-picker button').forEach(button => button.addEventListener('click', () => {
  const currentProject = $('#projectSelect').value || createContext.projectId;
  selectedType = button.dataset.type;
  $$('.type-picker button').forEach(item => item.classList.toggle('active', item === button));
  $('#projectSelect').closest('label').style.opacity = '1';
  updateCreateFormForType();
  renderNavigation();
  if (currentProject && projects.some(project => project.id === currentProject)) $('#projectSelect').value = currentProject;
  renderCreateStatusOptions();
}));
$('#addCreateInfoField').addEventListener('click', () => $('#createInfoFieldList').insertAdjacentHTML('beforeend', infoFieldRowHtml({}, 'create')));
$('#addDrawerInfoField').addEventListener('click', () => { $('#drawerInfoFieldList').insertAdjacentHTML('beforeend', infoFieldRowHtml()); markEditorChanged(); });
$('#drawerInfoFieldList').addEventListener('input', markEditorChanged);
document.addEventListener('dragstart', event => {
  const handle = event.target.closest('.info-field-drag');
  if (!handle) return;
  draggedInfoField = handle.closest('[data-info-field-row]');
  draggedInfoField.classList.add('dragging');
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', 'info-field');
});
document.addEventListener('dragover', event => {
  if (!draggedInfoField) return;
  const row = event.target.closest('[data-info-field-row]');
  const list = event.target.closest('#createInfoFieldList, #drawerInfoFieldList');
  if (!list) return;
  event.preventDefault();
  if (row && row !== draggedInfoField) {
    const rect = row.getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) row.before(draggedInfoField); else row.after(draggedInfoField);
  } else if (!row) list.appendChild(draggedInfoField);
});
document.addEventListener('drop', event => {
  if (!draggedInfoField || !event.target.closest('#createInfoFieldList, #drawerInfoFieldList')) return;
  event.preventDefault();
  const list = draggedInfoField.closest('#createInfoFieldList, #drawerInfoFieldList');
  draggedInfoField.classList.remove('dragging');
  draggedInfoField = null;
  if (list?.id === 'drawerInfoFieldList') markEditorChanged();
});
document.addEventListener('dragend', () => {
  if (!draggedInfoField) return;
  draggedInfoField.classList.remove('dragging');
  draggedInfoField = null;
});
$('#projectSelect').addEventListener('change', () => renderCreateStatusOptions());
createDialog.addEventListener('close', hideOverlayIfClear);
createDialog.addEventListener('keydown', event => dialogCore.submitOnEnter(event, $('#createSubmit')));
$('#createSubmit').addEventListener('click', createItem);
$('#chooseExportLocation').addEventListener('click', chooseExportDirectory);
$('#saveExportLocation').addEventListener('click', saveChosenExportDirectory);
$('#browseExportLocation').addEventListener('click', browseExportDirectory);
$('#exportLocationChoices').addEventListener('click', event => {
  const choice = event.target.closest('[data-export-path]');
  if (!choice) return;
  $$('.export-location-choice', $('#exportLocationChoices')).forEach(button => button.classList.toggle('selected', button === choice));
  loadExportDirectoryBrowser(choice.dataset.exportPath);
});
$('#exportLocationPath').addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); browseExportDirectory(); }
});
$('#exportDirectoryUp').addEventListener('click', () => {
  if (exportDirectoryBrowserData?.parent) loadExportDirectoryBrowser(exportDirectoryBrowserData.parent);
});
$('#exportDirectoryList').addEventListener('click', event => {
  const directory = event.target.closest('[data-directory-path]');
  if (directory) loadExportDirectoryBrowser(directory.dataset.directoryPath);
});
$('#closeDrawer').addEventListener('click', closeRecordView);
$('#saveRecord').addEventListener('click', async () => {
  if (await saveEditorNow()) notify('记录内容已保存', '标题和正文已写入 Markdown 文件');
});
$('#openExternalEditor').addEventListener('click', async () => {
  if (!currentRecord) return;
  if (recordSession.dirty && !await saveEditorNow()) return;
  const button = $('#openExternalEditor');
  const label = $('#externalEditorButtonLabel');
  button.disabled = true;
  const originalText = label.textContent;
  label.textContent = '正在打开…';
  try {
    const result = await api(`/records/${encodeURIComponent(currentRecord.id)}/open-external`, {method:'POST'});
    notify(`已使用${result.editor}打开`, `${result.file} · 保存后工作台会自动同步修改`);
  } catch (error) { notify('无法打开外部编辑器', error.message, true); }
  finally { button.disabled = false; label.textContent = originalText; }
});
$('#chooseExternalEditor').addEventListener('click', openExternalEditorDialog);
$('#closeExternalEditorDialog').addEventListener('click', () => $('#externalEditorDialog').close());
$('#cancelExternalEditor').addEventListener('click', () => $('#externalEditorDialog').close());
$('#externalEditorOptions').addEventListener('change', event => {
  if (!event.target.matches('input[name="externalEditor"]')) return;
  $$('.external-editor-option', $('#externalEditorOptions')).forEach(option => option.classList.toggle('selected', Boolean($('input', option)?.checked)));
  $('#customEditorPathField').classList.toggle('visible', event.target.value === 'custom');
  if (event.target.value === 'custom') $('#customEditorPath').focus();
});
$('#saveExternalEditor').addEventListener('click', async () => {
  const selected = $('input[name="externalEditor"]:checked', $('#externalEditorOptions'))?.value;
  if (!selected) return;
  const button = $('#saveExternalEditor');
  button.disabled = true;
  try {
    externalEditorData = await api('/external-editor', {method:'PUT', body:JSON.stringify({id:selected, path:$('#customEditorPath').value.trim()})});
    updateExternalEditorButton();
    $('#externalEditorDialog').close();
    notify(`默认编辑器已设为 ${externalEditorData.selected_name}`);
  } catch (error) { notify('外部编辑器设置失败', error.message, true); }
  finally { button.disabled = false; }
});
$('#saveOnLeave').addEventListener('change', event => {
  localStorage.setItem('workbench-save-on-leave', String(event.target.checked));
  if (event.target.checked && recordSession.dirty) scheduleEditorSave();
  else recordSession.cancel();
  notify(event.target.checked ? '已开启自动保存' : '已关闭自动保存', event.target.checked ? '停止输入片刻后会自动写入 Markdown' : '未保存修改离开前会询问你');
});
$('#showHistory').addEventListener('click', () => showHistory());
$('#showDocumentHistory').addEventListener('click', () => showHistory('document'));
$('#closeHistory').addEventListener('click', () => $('#historyDialog').close());
$('#closeRelation').addEventListener('click', () => $('#relationDialog').close());
$('#relationSearch').addEventListener('input', event => renderRelationResults(event.target.value));
$('#relationTypeFilter').addEventListener('change', event => {
  referenceFilters.type = event.target.value;
  if (referenceFilters.type === 'document') referenceFilters.project = '';
  if (['issue', 'todo'].includes(referenceFilters.type)) referenceFilters.category = '';
  renderReferenceFilters(); renderRelationResults($('#relationSearch').value);
});
$('#relationProjectFilter').addEventListener('change', event => {
  referenceFilters.project = event.target.value;
  if (referenceFilters.project) referenceFilters.category = '';
  renderReferenceFilters(); renderRelationResults($('#relationSearch').value);
});
$('#relationCategoryFilter').addEventListener('change', event => {
  referenceFilters.category = event.target.value;
  if (referenceFilters.category) { referenceFilters.type = 'document'; referenceFilters.project = ''; }
  renderReferenceFilters(); renderRelationResults($('#relationSearch').value);
});
$('#clearRelationFilters').addEventListener('click', () => {
  referenceFilters = {type:'', project:'', category:''};
  $('#relationSearch').value = '';
  renderReferenceFilters(); renderRelationResults(); $('#relationSearch').focus();
});
$('#uploadDocumentAttachment').addEventListener('click', () => $('#documentAttachmentInput').click());
$('#documentAttachmentInput').addEventListener('change', event => { uploadDocumentAttachment(event.target.files[0]); event.target.value = ''; });
$('#resolveDocumentUpload').addEventListener('click', resolveDocumentUpload);
$('#addAttachment').addEventListener('click', () => $('#attachmentInput').click());
$('#attachmentInput').addEventListener('change', event => { uploadAttachment(event.target.files[0]); event.target.value = ''; });
$('#drawerStatus').addEventListener('change', event => { if (currentRecord) { const statusMeta = statusesFor(currentRecord.type, currentRecord.project_id).find(item => item.name === event.target.value); updateRecord(currentRecord.id, {status:event.target.value, completed:Boolean(statusMeta?.completed)}, '状态已保存'); } });
$('#drawerPriority').addEventListener('change', event => { if (currentRecord) updateRecord(currentRecord.id, {priority:event.target.value}, '优先级已保存'); });
$('#drawerDue').addEventListener('change', event => { if (currentRecord) updateRecord(currentRecord.id, {due:event.target.value || null}, '截止日期已保存'); });
$('#convertRecord').addEventListener('click', async () => {
  if (!currentRecord) return;
  const targetType = currentRecord.type === 'todo' ? 'issue' : 'todo';
  if (recordSession.dirty && !await saveEditorNow()) return;
  const recordId = currentRecord.id;
  try {
    const converted = await api(`/records/${encodeURIComponent(recordId)}/convert`, {method:'POST', body:JSON.stringify({type:targetType})});
    await refreshData(); await openDrawer(converted.id);
    notify(`已转换为${typeNames[targetType]}`, `${converted.status || '原状态'}已保留`);
  } catch (error) { notify('转换失败', error.message, true); }
});
$('#deleteRecord').addEventListener('click', async () => {
  if (!currentRecord || !await appConfirm({title:'将记录移入回收站？', message:`「${currentRecord.title}」`, detail:'记录文件不会立即永久删除，可稍后从回收站恢复。', confirmText:'移入回收站', danger:true})) return;
  try { const deletedId = currentRecord.id; await api(`/records/${deletedId}`, {method:'DELETE'}); clearEditorDraft(deletedId); recordSession.dirty = false; await closeDrawer(); currentRecord = null; await refreshData(); notify('记录已移入回收站'); }
  catch (error) { notify('删除失败', error.message, true); }
});
$('#deleteProject').addEventListener('click', async () => {
  const project = projects.find(item => item.id === selectedProjectId);
  if (!project || !await appConfirm({title:'删除整个项目？', message:`项目「${project.name}」及其中的全部记录将移入回收站。`, detail:'项目目录不会立即永久删除，可在回收站中恢复。', confirmText:'删除项目', danger:true})) return;
  try { await api(`/projects/${encodeURIComponent(project.id)}`, {method:'DELETE'}); selectedProjectId = ''; await refreshData(); await setPage('home'); notify('项目已移入回收站'); }
  catch (error) { notify('项目删除失败', error.message, true); }
});
async function saveProjectEdit() {
  try {
    const projectId = selectedProjectId;
    const current = projects.find(item => item.id === projectId);
    const target = $('#projectWorkflow').value;
    const patch = {name:$('#projectEditName').value.trim(), description:$('#projectEditDescription').value};
    if (target !== (current?.workflow_template || 'standard')) {
      if (!await workflowCommand('switch', {project_id:projectId, target_template_id:target}, patch) || projectId !== selectedProjectId) return false;
    } else {
      await api(`/projects/${encodeURIComponent(projectId)}`, {method:'PATCH', body:JSON.stringify(patch)});
    }
    projectEditSnapshot = currentProjectEditSnapshot();
    $('#projectEditDialog').close(); await refreshData(); renderProjectPage(); notify('项目资料已保存'); return true;
  } catch (error) { notify('项目保存失败', error.message, true); return false; }
}
$('#saveProjectEdit').addEventListener('click', saveProjectEdit);
$('#projectEditDialog').addEventListener('click', async event => {
  const cancelButton = event.target.closest('button[value="cancel"]');
  if (!cancelButton || !hasUnsavedProjectEdit()) return;
  event.preventDefault();
  const choice = await askUnsavedChanges('项目资料');
  if (choice === 'save') await saveProjectEdit();
  else if (choice === 'discard') { projectEditSnapshot = null; $('#projectEditDialog').close(); }
});
$('#projectEditDialog').addEventListener('cancel', async event => {
  if (!hasUnsavedProjectEdit()) return;
  event.preventDefault();
  const choice = await askUnsavedChanges('项目资料');
  if (choice === 'save') await saveProjectEdit();
  else if (choice === 'discard') { projectEditSnapshot = null; $('#projectEditDialog').close(); }
});

async function dismissDialogFromBackdrop(dialog) {
  // 冲突合并必须明确选择处理方式，避免误点遮罩丢失尚未合并的内容。
  if (dialog.id === 'conflictDialog') return;
  if (dialog.id === 'projectEditDialog' && hasUnsavedProjectEdit()) {
    const choice = await askUnsavedChanges('项目资料');
    if (choice === 'save') await saveProjectEdit();
    else if (choice === 'discard') { projectEditSnapshot = null; dialog.close('cancel'); }
    return;
  }
  if (dialog.id === 'documentDialog') { await closeDocumentEditor(); return; }
  if (dialog.id === 'usageDialog') closeUsageDialog();
  else dialog.close('cancel');
}

$$('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  if (event.target !== dialog || !dialog.open) return;
  const rect = dialog.getBoundingClientRect();
  const outside = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  if (outside) dismissDialogFromBackdrop(dialog);
}));
async function resolveDocumentConflict(mode) {
  const latest = recordConflict.current;
  if (!latest || !currentDocument || latest.id !== currentDocument.id) return;
  try {
    if (mode === 'external') {
      reloadCurrentDocumentFromDisk(latest);
      clearDocumentDraft(latest.id);
    } else {
      const body = $(mode === 'merged' ? '#mergedConflictContent' : '#localConflictContent').value;
      if (mode === 'copy') {
        await api('/documents', {method:'POST', body:JSON.stringify({title:`${$('#documentTitle').value}（冲突副本）`, category:$('#documentCategory').value, tags:selectedDocumentTags(), body})});
        reloadCurrentDocumentFromDisk(latest);
      } else {
        const saved = await api(`/documents/${encodeURIComponent(latest.id)}`, {method:'PATCH', body:JSON.stringify({title:$('#documentTitle').value, category:$('#documentCategory').value, tags:selectedDocumentTags(), body, expected_revision:latest.revision})});
        reloadCurrentDocumentFromDisk(saved);
      }
      clearDocumentDraft(latest.id);
    }
    recordConflict.close();
    await refreshDocuments();
    notify('文档冲突已处理');
  } catch (error) {
    documentSession.dirty = true;
    persistDocumentDraft();
    if (error.status === 409) showDocumentConflict(await api(`/documents/${encodeURIComponent(latest.id)}`));
    else notify('冲突处理失败', error.message, true);
  }
}

$('#conflictExternal').addEventListener('click', async () => {
  if (conflictKind === 'document') { await resolveDocumentConflict('external'); return; }
  if (!recordConflict.current) return; const id = recordConflict.current.id; recordSession.dirty = false; clearEditorDraft(id); recordConflict.close(); await refreshData(); await openDrawer(id); notify('已载入磁盘版本');
});
$('#conflictLocal').addEventListener('click', async () => {
  if (conflictKind === 'document') { await resolveDocumentConflict('local'); return; }
  if (!recordConflict.current || !currentRecord) return;
  const id = currentRecord.id;
  const changes = {body:$('#localConflictContent').value, expected_revision:recordConflict.current.revision, ...(currentRecord.type === 'info' ? drawerInfoPayload() : {})};
  try {
    await updateRecord(id, changes, '已保留工作台版本');
    recordConflict.close(); recordSession.dirty = false; clearEditorDraft(id); await openDrawer(id);
  } catch { recordSession.dirty = true; persistEditorDraft(); }
});
$('#conflictCopy').addEventListener('click', async () => {
  if (conflictKind === 'document') { await resolveDocumentConflict('copy'); return; }
  if (!recordConflict.current || !currentRecord) return;
  try {
    const copyPayload = {type:currentRecord.type, title:`${currentRecord.title}（冲突副本）`, project_id:currentRecord.project_id, tags:currentRecord.tags || [], body:$('#localConflictContent').value, links:[currentRecord.id], ...(currentRecord.type === 'info' ? drawerInfoPayload() : {status:currentRecord.status, priority:currentRecord.priority})};
    const copy = await api('/records', {method:'POST', body:JSON.stringify(copyPayload)});
    const originalId = recordConflict.current.id; recordSession.dirty = false; clearEditorDraft(originalId); recordConflict.close(); await refreshData(); await openDrawer(originalId); notify(`已保留两个版本`, `工作台内容已另存为 ${copy.id}`);
  } catch (error) { notify('副本保存失败', error.message, true); }
});
$('#conflictMerged').addEventListener('click', async () => {
  if (conflictKind === 'document') { await resolveDocumentConflict('merged'); return; }
  if (!recordConflict.current || !currentRecord) return;
  const id = currentRecord.id;
  const changes = {body:$('#mergedConflictContent').value, expected_revision:recordConflict.current.revision, ...(currentRecord.type === 'info' ? drawerInfoPayload() : {})};
  try {
    await updateRecord(id, changes, '合并结果已保存');
    recordConflict.close(); recordSession.dirty = false; clearEditorDraft(id); await openDrawer(id);
  } catch { recordSession.dirty = true; persistEditorDraft(); }
});
$('#confirmImport').addEventListener('click', async () => {
  if (!pendingImport) return;
  const type = $('#importType').value, projectId = $('#importProject').value || null;
  if (!projectId) return notify('请选择项目', '问题、待办和信息必须属于一个项目', true);
  try { const imported = await api('/import', {method:'POST', body:JSON.stringify({name:pendingImport.name, content:pendingImport.content, type, title:$('#importTitle').value.trim(), project_id:projectId})}); $('#importPreviewDialog').close(); pendingImport = null; await refreshData(); notify(`已导入：${imported.title}`); openDrawer(imported.id); }
  catch (error) { notify('导入失败', error.message, true); }
});
overlay.addEventListener('click', async () => {
  closeSearch();
  if (detailDrawer.classList.contains('visible') && !await closeRecordView()) return;
  sidebar.classList.remove('mobile-open');
  if (createDialog.open) createDialog.close();
  hideOverlayIfClear();
});

document.addEventListener('keydown', event => {
  if (event.defaultPrevented) return;
  if ($('#documentDialog').open && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveDocument(); return; }
  if (event.target.id === 'documentVisualEditor' && (event.ctrlKey || event.metaKey) && ['b','i'].includes(event.key.toLowerCase())) {
    event.preventDefault(); document.execCommand(event.key.toLowerCase() === 'b' ? 'bold' : 'italic', false); return;
  }
  if (event.key === 'Enter' && !event.isComposing && event.target.matches('.new-config-row input[type="text"]')) {
    const saveButton = event.target.closest('.new-config-row')?.querySelector('[data-save-manage]');
    if (saveButton && !saveButton.disabled) {
      event.preventDefault();
      saveButton.click();
      return;
    }
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') { event.preventDefault(); openCreate(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && detailDrawer.classList.contains('visible')) { event.preventDefault(); saveEditorNow().then(saved => { if (saved) notify('记录内容已保存', '标题和正文已写入 Markdown 文件'); }); }
  if (event.key === 'Escape') { closeSearch(); if (detailDrawer.classList.contains('visible')) closeRecordView(); sidebar.classList.remove('mobile-open'); }
});

$('.drawer-title').addEventListener('input', markEditorChanged);
$('.editor-toolbar').addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault(); });
$('#editorHeadingLevel').addEventListener('change', event => {
  $('.editor').focus();
  restoreLastEditorSelection();
  document.execCommand('formatBlock', false, event.target.value);
  markEditorChanged();
});
$('#codeLanguage').addEventListener('change', event => {
  $('.editor').focus();
  restoreLastEditorSelection();
  const selection = selectionInsideEditor();
  const element = selection && (selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode.parentElement);
  const code = element?.closest('pre')?.querySelector('code');
  if (!code) return;
  const language = normalizeCodeLanguage(event.target.value);
  const rawCode = codeElementToText(code);
  code.dataset.language = language;
  code.innerHTML = syntaxHighlightCode(rawCode, language) || '<br>';
  placeCaret(code, false);
  markEditorChanged();
});
$('.editor').addEventListener('keydown', event => {
  if (handleSlashCommandKeydown(event)) return;
  if (recordEditorHost.handleStructuralKeydown(event)) return;
  if (event.key === 'Tab' && !event.isComposing) {
    const selection = selectionInsideEditor();
    const element = selection && (selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode.parentElement);
    if (element?.closest('pre')) {
      event.preventDefault();
      insertTextAtSelection('  ');
      markEditorChanged();
      return;
    }
    if (element?.closest('li')) {
      event.preventDefault();
      document.execCommand(event.shiftKey ? 'outdent' : 'indent', false);
      markEditorChanged();
      return;
    }
  }
  if (!(event.ctrlKey || event.metaKey) || event.isComposing) return;
  const key = event.key.toLowerCase();
  const commands = {
    b:'bold',
    i:'italic',
    u:'underline',
    '7':event.shiftKey ? 'insertOrderedList' : '',
    '8':event.shiftKey ? 'insertUnorderedList' : ''
  };
  if (key === 'z' || key === 'y') {
    event.preventDefault();
    document.execCommand(key === 'y' || (key === 'z' && event.shiftKey) ? 'redo' : 'undo', false);
    markEditorChanged();
  } else if (event.shiftKey && key === 'x') {
    event.preventDefault();
    document.execCommand('strikeThrough', false);
    markEditorChanged();
  } else if (event.shiftKey && key === 'q') {
    event.preventDefault();
    toggleBlockquote();
  } else if (commands[key]) {
    event.preventDefault();
    document.execCommand(commands[key], false);
    markEditorChanged();
  }
});
$('.editor').addEventListener('input', event => { markEditorChanged(); showSlashCommandMenu(event.currentTarget); });
$('.editor').addEventListener('change', event => { if (event.target.matches('input[type="checkbox"]')) { recordSession.dirty = true; scheduleEditorSave(); } });
$('.markdown-source').addEventListener('input', event => { recordSession.dirty = true; $('.markdown-preview').innerHTML = markdownToHtml(event.target.value); scheduleEditorSave(); });
$('.markdown-source').addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.isComposing) return;
  const key = event.key.toLowerCase();
  const wrappers = {b:['**','**'], i:['*','*'], u:['<u>','</u>']};
  if (event.shiftKey && key === 'x') {
    event.preventDefault(); wrapTextareaSelection(event.currentTarget, '~~', '~~');
  } else if (wrappers[key]) {
    event.preventDefault(); wrapTextareaSelection(event.currentTarget, ...wrappers[key]);
  }
});
$('.editor-area').addEventListener('focusin', event => {
  if (event.target.matches('.editor, .markdown-source')) expandEditorContent();
});
$('.editor-area').addEventListener('click', event => {
  if (event.target.closest('[data-copy-code]')) return;
  if (event.target.closest('.editor-auto-expand, .editor, .markdown-source, .markdown-preview')) expandEditorContent({focus:Boolean(event.target.closest('.editor-auto-expand'))});
});
$('.editor-area').addEventListener('dragover', event => { event.preventDefault(); event.currentTarget.classList.add('drop-active'); });
$('.editor-area').addEventListener('dragleave', event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove('drop-active'); });
$('.editor-area').addEventListener('drop', event => { event.preventDefault(); event.currentTarget.classList.remove('drop-active'); if (event.dataTransfer.files[0]) uploadAttachment(event.dataTransfer.files[0]); });
$('.editor-area').addEventListener('paste', event => {
  const image = [...(event.clipboardData?.items || [])].find(item => item.type.startsWith('image/'))?.getAsFile();
  if (image) {
    event.preventDefault();
    const named = new File([image], `screenshot-${Date.now()}.${image.type.split('/')[1] || 'png'}`, {type:image.type});
    uploadAttachment(named, {insertion:createPastedImageInsertion(event.target)});
  } else if (event.target.closest('.editor') && Array.from(event.clipboardData?.types || []).some(type => type === 'text/plain' || type === 'text/html')) {
    event.preventDefault();
    if (pastePlainTextAtSelection(event.clipboardData.getData('text/plain'))) markEditorChanged();
  }
});
$('#documentCodeLanguage').addEventListener('change', event => {
  const editor = $('#documentVisualEditor');
  restoreDocumentSelection();
  const selection = selectionInsideEditor(editor);
  const element = selection && (selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode.parentElement);
  const code = element?.closest('pre')?.querySelector('code');
  if (!code) return;
  const language = normalizeCodeLanguage(event.target.value);
  const rawCode = codeElementToText(code);
  code.dataset.language = language;
  code.innerHTML = syntaxHighlightCode(rawCode, language) || '<br>';
  placeCaret(code, false);
  captureDocumentSelection();
  markDocumentChanged();
});
$('#documentVisualEditor').addEventListener('keydown', event => {
  if (handleSlashCommandKeydown(event)) return;
  if (documentEditorHost.handleStructuralKeydown(event)) return;
  if (event.key === 'Tab' && !event.isComposing) {
    const editor = event.currentTarget;
    const selection = selectionInsideEditor(editor);
    const element = selection && (selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode.parentElement);
    if (element?.closest('pre')) {
      event.preventDefault(); insertTextAtSelection('  ', editor); markDocumentChanged(); return;
    }
    if (element?.closest('li')) {
      event.preventDefault(); document.execCommand(event.shiftKey ? 'outdent' : 'indent', false); markDocumentChanged(); return;
    }
  }
  if (!(event.ctrlKey || event.metaKey) || event.isComposing) return;
  const key = event.key.toLowerCase();
  const commands = {b:'bold', i:'italic', u:'underline'};
  if (event.shiftKey && key === 'q') {
    event.preventDefault(); toggleBlockquote(event.currentTarget, markDocumentChanged);
  } else if (commands[key]) {
    event.preventDefault(); document.execCommand(commands[key], false); markDocumentChanged();
  }
});
$('#documentVisualEditor').addEventListener('input', event => { finishDocumentColorBoundaryInput(); markDocumentChanged(); showSlashCommandMenu(event.currentTarget); });
$('#documentVisualEditor').addEventListener('change', event => { if (event.target.matches('input[type="checkbox"]')) markDocumentChanged(); });
document.addEventListener('selectionchange', () => {
  const selection = selectionInsideEditor();
  if (!selection) return;
  recordEditorHost.captureSelection(selection);
  updateEditorToolbarState();
});
document.addEventListener('selectionchange', () => requestAnimationFrame(() => { updateDocumentSelectionToolbar(); updateDocumentToolbarState(); }));
function handleDocumentToolbarMouseDown(event) {
  if (event.target.closest('button')) event.preventDefault();
  // Pre-focus native selects so their default mouse action does not scroll the writing pane.
  if (event.target.matches('select')) event.target.focus({preventScroll:true});
}
$('#documentFormatToolbar').addEventListener('mousedown', handleDocumentToolbarMouseDown);
$('#documentSelectionToolbar').addEventListener('mousedown', handleDocumentToolbarMouseDown);
$('#documentColorPalette').addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault(); });
$('#slashCommandMenu').addEventListener('mousedown', event => event.preventDefault());
$('#slashCommandMenu').addEventListener('click', event => {
  const button = event.target.closest('[data-slash-command]');
  if (button) applySlashCommand(button.dataset.slashCommand);
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#slashCommandMenu, .editor, #documentVisualEditor')) hideSlashCommandMenu();
});
$('#documentDialog').addEventListener('cancel', event => { event.preventDefault(); closeDocumentEditor(); });
$('#knowledgeImportInput').addEventListener('cancel', () => { knowledgeImportCategory = ''; });
document.addEventListener('change', async event => {
  if (event.target.matches('#statusWatchOptions input')) { updateStatusWatchSelectionCount(); return; }
  if (event.target.id === 'selectAllHomeItems') {
    const target = homeLayoutDraft.columns.find(column => column.id === homeLayoutTargetColumnId);
    if (!target) return;
    const visible = new Set(homeLayoutVisibleRecordIds);
    if (event.target.checked) {
      homeLayoutVisibleRecordIds.forEach(id => {
        homeLayoutDraft.columns.forEach(column => { column.items = column.items.filter(item => item !== id); });
        target.items.push(id);
      });
    } else target.items = target.items.filter(id => !visible.has(id));
    renderHomeLayoutPicker();
    return;
  }
  if (event.target.matches('[data-home-quick-pick]')) {
    const id = event.target.dataset.homeQuickPick;
    const assignedColumn = homeLayoutDraft.columns.find(column => column.items.includes(id));
    if (event.target.checked) {
      homeLayoutDraft.columns.forEach(column => { column.items = column.items.filter(item => item !== id); });
      const target = homeLayoutDraft.columns.find(column => column.id === homeLayoutTargetColumnId);
      if (target) target.items.push(id);
    } else if (assignedColumn?.id === homeLayoutTargetColumnId) assignedColumn.items = assignedColumn.items.filter(item => item !== id);
    renderHomeLayoutPicker();
    return;
  }
  if (['homeLayoutProject','homeLayoutType','homeLayoutStatus'].includes(event.target.id)) { renderHomeLayoutPicker(); return; }
  if (event.target.id === 'knowledgeImportInput') {
    const files = [...event.target.files];
    const category = knowledgeImportCategory || '未分类';
    knowledgeImportCategory = '';
    event.target.value = '';
    await importKnowledgeDocuments(files, category);
    return;
  }
  if (event.target.id === 'selectAllStatuses') { $$('[data-status-select]').forEach(input => { input.checked = event.target.checked; }); updateStatusBatchUI(); return; }
  if (event.target.matches('[data-status-select]')) { updateStatusBatchUI(); return; }
  if (event.target.matches('.status-edit-row .status-completed')) { updateStatusRowDirtyState(event.target.closest('.status-edit-row')); return; }
  if (event.target.id === 'selectAllTags') { $$('[data-tag-select]').forEach(input => { input.checked = event.target.checked; }); updateTagBatchUI(); return; }
  if (event.target.matches('[data-tag-select]')) { updateTagBatchUI(); return; }
  if (event.target.matches('[data-document-custom-color]')) { applyDocumentColor(event.target.value, event.target.dataset.documentCustomColor); return; }
  if (event.target.id === 'selectVisibleDocuments') {
    const ids = (event.target.dataset.visibleIds || '').split(',').filter(Boolean);
    ids.forEach(id => event.target.checked ? documentSelection.add(id) : documentSelection.delete(id));
    $$('[data-document-select]').forEach(input => { input.checked = documentSelection.has(input.dataset.documentSelect); }); updateDocumentSelectionUI(); return;
  }
  if (event.target.matches('[data-document-select]')) {
    const id = event.target.dataset.documentSelect;
    if (event.target.checked) documentSelection.add(id); else documentSelection.delete(id);
    updateDocumentSelectionUI(); return;
  }
  if (event.target.id === 'documentHeading') { restoreDocumentSelection(); document.execCommand('formatBlock', false, event.target.value); markDocumentChanged(); return; }
  if (event.target.matches('[data-selection-heading]')) { restoreDocumentSelection(); document.execCommand('formatBlock', false, event.target.value); markDocumentChanged(); return; }
  if (event.target.matches('#documentTagOptions input')) { updateDocumentTagSummary(); markDocumentChanged(); return; }
  if (event.target.matches('#createTagOptions input')) { updateCreateTagSummary(); return; }
  if (event.target.id === 'projectAssetInput') {
    const files = [...event.target.files]; event.target.value = '';
    await uploadProjectAssets(files); return;
  }
  if (event.target.id === 'projectAssetCategoryFilter') {
    projectAssetCategoryFilter = event.target.value; renderProjectPage(); return;
  }
  if (event.target.id === 'selectAllProjectAssets') {
    $$('.project-asset-select').forEach(input => { input.checked = event.target.checked; }); updateAssetBatchToolbar(); return;
  }
  if (event.target.matches('.project-asset-select')) { updateAssetBatchToolbar(); return; }
  if (event.target.matches('[data-project-asset-category],[data-record-asset-category]')) {
    const select = event.target;
    const isProjectAsset = Boolean(select.dataset.projectAssetCategory);
    const asset = isProjectAsset
      ? projectAssetLibrary.find(item => item.id === select.dataset.projectAssetCategory)
      : {name:select.dataset.recordAssetName};
    if (!asset?.name) return;
    let category = select.value;
    if (category === '__custom__') {
      category = await appPrompt({title:'新建附件分类', message:`为「${asset.name}」设置新的分类。`, confirmText:'保存分类', input:{label:'分类名称', placeholder:'例如：会议纪要'}});
      if (!category?.trim()) { renderProjectPage(); return; }
    }
    try {
      const selection = isProjectAsset
        ? {source:'project', id:asset.id}
        : {source:'record', record_id:select.dataset.recordAssetCategory, name:select.dataset.recordAssetName};
      await applyAssetCategory([selection], category);
    } catch (error) { renderProjectPage(); notify('分类更新失败', error.message, true); }
    return;
  }
  if (event.target.id === 'timelineFilterSelectAll') {
    $$('.timeline-filter-values input[type="checkbox"]', $('#timelineFilterPopover')).forEach(input => { input.checked = event.target.checked; });
    return;
  }
  if (event.target.matches('#timelineFilterPopover .timeline-filter-values input[type="checkbox"]')) {
    const options = $$('.timeline-filter-values input[type="checkbox"]', $('#timelineFilterPopover'));
    $('#timelineFilterSelectAll').checked = options.length > 0 && options.every(input => input.checked);
    return;
  }
  if (event.target.id === 'workflowSelector') {
    const nextWorkflowId = event.target.value;
    if (!await confirmLeaveManagePage()) { event.target.value = selectedWorkflowId; return; }
    selectedWorkflowId = nextWorkflowId;
    renderManagePage('status_templates');
    return;
  }
  if (event.target.id === 'filterStatus' || event.target.id === 'filterTag' || event.target.id === 'filterPriority') {
    projectFilters = {status:$('#filterStatus').value, tag:$('#filterTag').value, priority:$('#filterPriority').value}; renderProjectPage(); return;
  }
  if (event.target.id === 'importDirectoryInput' && event.target.files.length) {
    const files = [...event.target.files].filter(file => file.name.toLowerCase().endsWith('.md'));
    const suggested = files[0]?.webkitRelativePath?.split('/')[0] || '导入项目'; const name = await appPrompt({title:'导入 Markdown 项目', message:`检测到 ${files.length} 个 Markdown 文件。`, confirmText:'开始导入', input:{label:'导入后的项目名称', value:suggested}});
    if (name?.trim()) (async () => { try { const project = await api('/projects', {method:'POST', body:JSON.stringify({name:name.trim(), description:'从本地 Markdown 目录导入'})}); let count = 0; for (const file of files) { await api('/import', {method:'POST', body:JSON.stringify({name:file.name, content:await file.text(), project_id:project.id})}); count += 1; } selectedProjectId = project.id; await refreshData(); notify(`已导入项目：${name.trim()}`, `共导入 ${count} 个 Markdown 文件`); await setPage('project'); } catch (error) { notify('目录导入失败', error.message, true); } })();
    event.target.value = ''; return;
  }
  if (event.target.id !== 'importMarkdownInput' || !event.target.files[0]) return;
  const file = event.target.files[0];
  file.text().then(content => prepareImportPreview(file.name, content)).catch(error => notify('文件读取失败', error.message, true));
  event.target.value = '';
});

async function openItemLink(link = navigationFeature.readItemLink()) {
  if (!link) return false;
  if (link.invalid || !['issue', 'document', 'todo', 'info', 'project', 'concept_map', 'mind_map', 'trash'].includes(link.kind) || link.kind === 'concept_map' && !/^CMAP-[0-9]+$/.test(link.itemId || '') || link.kind === 'mind_map' && !/^MMAP-[a-f0-9]{32}$/.test(link.itemId || '') || link.kind === 'trash' && !/^(?:record|document|concept-map|project)-agent-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[1-9][0-9]*$/.test(link.itemId || '')) {
    navigationFeature.clearItemLink();
    notify('打开链接无效', '请检查条目类型和编号', true);
    return false;
  }
  const request = requestRegistry.begin('item-link', link.itemId);
  try {
    if (link.kind === 'project' && !link.assetId) {
      const updatedProjects = await api('/projects');
      if (!requestRegistry.isCurrent(request)) return false;
      projects = updatedProjects;
    }
    const resource = {concept_map:'concept-maps', mind_map:'mind-maps', document:'documents'}[link.kind] || 'records';
    let item = link.kind === 'trash' ? {id:link.itemId, type:'trash'} : link.kind === 'project' ? {...projects.find(project => project.id === link.itemId), type:'project'} : await api(`/${resource}/${encodeURIComponent(link.itemId)}`);
    if (link.kind === 'concept_map') item = {...item, type:'concept_map'};
    if (link.kind === 'mind_map') item = {...item, type:item.kind};
    if (!requestRegistry.isCurrent(request)) return false;
    if (!item || item.type !== link.kind || (link.kind === 'project' && !item.id)) throw new Error('链接类型与条目不符或目标不存在');
    if (recordConflict.current || hasUnsavedProjectEdit() || recordSession.saving || documentSession.saving) {
      notify('请先处理当前编辑', '保存或处理当前冲突后再打开链接', true);
      return false;
    }
    if (!await confirmLeaveManagePage()) return false;
    if ($('#documentDialog').open && !await closeDocumentEditor({preserveItemLink:true})) return false;
    if (detailDrawer.classList.contains('visible') && !await closeDrawer({preserveItemLink:true})) return false;
    if (!requestRegistry.isCurrent(request)) return false;
    if (link.kind === 'trash') {
      if (await setPage('trash', {preserveItemLink:true}) === false || !requestRegistry.isCurrent(request)) return false;
      const row = document.querySelector(`[data-trash-row="${CSS.escape(link.itemId)}"]`);
      if (row) { row.tabIndex = -1; row.scrollIntoView({block:'center'}); row.focus({preventScroll:true}); }
      else notify('原回收条目已不在当前列表', '可能已经恢复或清理；原回执不会再次删除任何内容。');
      return currentPage === 'trash';
    }
    if (link.kind === 'concept_map') {
      if (item.id !== link.itemId) throw new Error('概念图稳定身份与链接不符');
      if (await setPage('concept_maps', {preserveItemLink:true}) === false || !requestRegistry.isCurrent(request)) return false;
      await conceptMapFeature.open(item.id);
      return requestRegistry.isCurrent(request) && currentConceptMap?.id === item.id && currentPage === 'concept_maps';
    }
    if (link.kind === 'mind_map') {
      if (item.id !== link.itemId) throw new Error('思维导图编号与链接不符');
      if (await setPage('concept_maps', {preserveItemLink:true}) === false || !requestRegistry.isCurrent(request)) return false;
      const opened = await mindMapFeature.open(item.id);
      if (opened && requestRegistry.isCurrent(request)) {
        conceptMapFeature.suspendGallery();
        $('#conceptMapLibrary').hidden = true;
      }
      return opened && requestRegistry.isCurrent(request);
    }
    if (link.kind === 'project') {
      if (!item.id) throw new Error('链接中的项目不存在');
      selectedProjectId = item.id;
      if (!link.assetId) {
        projectTab = 'overview';
        projectFilters = {status:'', tag:'', priority:''};
        return await setPage('project', {preserveItemLink:true}) !== false && requestRegistry.isCurrent(request);
      }
      projectTab = 'assets';
      projectAssetCategoryFilter = ''; projectAssetSearch = '';
      await loadProjectAssets(item.id, {force:true});
      if (!requestRegistry.isCurrent(request)) return false;
      if (await setPage('project', {preserveItemLink:true}) === false) return false;
      const button = document.querySelector(`[data-open-project-asset="${CSS.escape(link.assetId)}"]`);
      if (button) { button.scrollIntoView({block:'center'}); button.focus({preventScroll:true}); }
      else notify('附件已不存在', '当前项目仍可查看；原入库回执不会重建附件。', true);
      return Boolean(button);
    }
    if (link.kind === 'document') {
      documents = [...documents.filter(document => document.id !== item.id), item];
      if (await setPage('documents', {preserveItemLink:true}) === false) return false;
      openDocument(item.id, '', {fromItemLink:true});
    } else {
      selectedProjectId = item.project_id;
      projectTab = {issue:'issues', todo:'todos', info:'infos'}[link.kind];
      projectFilters = {status:'', tag:'', priority:''};
      if (await setPage('project', {preserveItemLink:true}) === false) return false;
      await openDrawer(item.id, {fromItemLink:true});
      return currentRecord?.id === item.id && detailDrawer.classList.contains('visible');
    }
    return true;
  } catch (error) {
    if (requestRegistry.isCurrent(request)) {
      navigationFeature.clearItemLink();
      notify('无法打开条目', error.message, true);
    }
    return false;
  }
}

async function initialize() {
  try {
    const [health, config] = await Promise.all([api('/health'), api('/config')]);
    apiAvailable = health.ok;
    configData = config;
    window.workbenchDataDir = config.data_dir;
    const navigation = navigationFeature.read();
    selectedProjectId = typeof navigation.projectId === 'string' ? navigation.projectId : '';
    const storedProjectId = selectedProjectId;
    projectTab = navigationFeature.normalizeProjectTab(navigation.projectTab);
    await refreshData();
    await loadExternalEditors();
    updateDocumentColorButtons();
    const requestedPage = location.hash.replace('#', '');
    const itemLink = navigationFeature.readItemLink();
    if (itemLink) { await setPage('home', {preserveItemLink:true}); await openItemLink(itemLink); }
    else if (requestedPage.startsWith('record/')) { await setPage('home', {preserveHash:true}); openDrawer(requestedPage.slice(7)); }
    else if (requestedPage) await setPage(requestedPage);
    else {
      const storedPage = typeof navigation.page === 'string' ? navigation.page : 'home';
      const missingStoredProject = storedPage === 'project' && storedProjectId && !projects.some(project => project.id === storedProjectId);
      await setPage(missingStoredProject ? 'home' : storedPage);
    }
    setInterval(async () => {
      if (!apiAvailable || document.hidden) return;
      try {
        if (!recordSession.saving) {
          const openRecordId = currentRecord?.id || '';
          const recordPollRequest = requestRegistry.begin('record-refresh', openRecordId);
          const signatures = (await api('/record-signatures')).filter(record => record.type !== 'idea');
          if (!requestRegistry.isCurrent(recordPollRequest)) return;
          const change = resourceRefreshCore.diff(records, signatures);
          if (change.changed) {
            const query = resourceRefreshCore.queryForIds(change.changedIds);
            const changedRecords = query ? (await api(`/records?summary=1&${query}`)).filter(record => record.type !== 'idea') : [];
            if (!requestRegistry.isCurrent(recordPollRequest)) return;
            const openChanged = openRecordId && change.changedIds.includes(openRecordId) && currentRecord?.id === openRecordId;
            let latestDetail = null;
            if (openChanged && detailDrawer.classList.contains('visible')) {
              latestDetail = await api(`/records/${encodeURIComponent(openRecordId)}`);
              if (!requestRegistry.isCurrent(recordPollRequest) || currentRecord?.id !== openRecordId) return;
            }
            records = resourceRefreshCore.reconcile(records, changedRecords, signatures, change);
            projectAssetProjectId = '';
            projectAssetRecords = [];
            lastRecordSignature = recordSignature(signatures);
            renderDashboard();
            if ($('#projectPage').classList.contains('active')) renderProjectPage();
            if (latestDetail && recordSession.dirty) showConflict(latestDetail);
            else if (latestDetail) await openDrawer(openRecordId);
            else if (!detailDrawer.classList.contains('visible')) notify('检测到外部 Markdown 修改', '工作台内容已重新载入');
          }
        }
        if (!documentSession.saving && !documentUploadBlocked() && ($('#documentDialog').open || activeManagePage === 'documents')) {
          const openDocumentId = currentDocument?.id || '';
          const documentPollRequest = requestRegistry.begin('document-refresh', openDocumentId);
          const signatures = await api('/document-signatures');
          if (!requestRegistry.isCurrent(documentPollRequest)) return;
          const change = resourceRefreshCore.diff(documents, signatures);
          const changedDocuments = change.changedIds.length
            ? await Promise.all(change.changedIds.map(id => api(`/documents/${encodeURIComponent(id)}`)))
            : [];
          if (!requestRegistry.isCurrent(documentPollRequest)) return;
          const latestOpenDocument = openDocumentId ? changedDocuments.find(item => item.id === openDocumentId) : null;
          const documentChanged = Boolean(latestOpenDocument && currentDocument?.id === openDocumentId);
          if (documentChanged && $('#documentDialog').open) {
            if (documentHasUnsavedChanges()) {
              const mtime = String(latestOpenDocument.file_mtime || '');
              if ($('#documentDialog').dataset.pendingExternalMtime !== mtime) {
                $('#documentDialog').dataset.pendingExternalMtime = mtime;
                showDocumentConflict(latestOpenDocument);
              }
            } else reloadCurrentDocumentFromDisk(latestOpenDocument);
          }
          if (change.changed) {
            documents = resourceRefreshCore.reconcile(documents, changedDocuments, signatures, change);
            if (activeManagePage === 'documents') renderDocumentsPage();
          }
        }
      } catch { /* 保持当前内容，下一次轮询重试 */ }
    }, 15_000);
  } catch (error) {
    apiAvailable = false;
    notify('当前为静态预览模式', '请运行 python server.py --seed-demo 启用 Markdown 文件保存', true);
  } finally {
    requestAnimationFrame(() => document.documentElement.classList.remove('navigation-restoring'));
  }
}

document.addEventListener('input', event => {
  if (event.target.id === 'homeLayoutSearch') { renderHomeLayoutPicker(); return; }
  if (event.target.matches('.tag-edit input[type="text"]')) { updateTagRowDirtyState(event.target.closest('.tag-edit')); return; }
  if (event.target.matches('.status-edit-row input[type="text"]')) { updateStatusRowDirtyState(event.target.closest('.status-edit-row')); return; }
  if (event.target.id === 'documentCategorySearch') { documentFilters.categoryQuery = event.target.value; renderDocumentsPage(); const input = $('#documentCategorySearch'); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); return; }
  if (event.target.matches('[data-document-file-search]')) { const category = event.target.dataset.documentFileSearch; documentCategoryFileQueries[category] = event.target.value; documentOpenCategories.add(category); renderDocumentsPage(); const input = $(`[data-document-file-search="${CSS.escape(category)}"]`); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); return; }
  if (['documentVisualEditor','documentBody','documentTitle','documentCategory'].includes(event.target.id)) {
    markDocumentChanged();
    if (event.target.id === 'documentTitle') $('#documentOutlineTitle').textContent = event.target.value.trim() || '新建文档';
    if (['documentVisualEditor','documentBody'].includes(event.target.id)) scheduleDocumentOutlineUpdate();
    return;
  }
  if (event.target.id === 'projectAssetSearch') {
    projectAssetSearch = event.target.value;
    clearTimeout(projectAssetSearchTimer);
    projectAssetSearchTimer = setTimeout(() => { if (projectTab === 'assets') renderProjectPage(); }, 120);
    return;
  }
  if (event.target.matches('[data-info-field-value], [data-info-field-note]')) autoSizeInfoFieldTextareas(event.target.closest('[data-info-field-row]'));
  if (event.target.matches('[data-color-picker] input[type="color"]')) {
    syncColorPicker(event.target.closest('[data-color-picker]'), event.target.value);
    rememberRecentColor('workbench-recent-management-colors', event.target.value);
    updateTagRowDirtyState(event.target.closest('.tag-edit'));
    updateStatusRowDirtyState(event.target.closest('.status-edit-row'));
    if (event.target.closest('#infoColorPicker')) {
      applyInfoRecordPalette({...currentRecord, info_color:drawerInfoColor()});
      markEditorChanged();
    }
  }
  if (event.target.id === 'timelineFilterSearch') {
    const needle = event.target.value.trim().toLowerCase();
    $$('.timeline-filter-values .timeline-filter-option', $('#timelineFilterPopover')).forEach(option => { option.hidden = Boolean(needle) && !option.dataset.filterSearch.includes(needle); });
  }
});

function handleBeforeUnload(event) {
  mindMapFeature.persistDraft();
  persistEditorDraft();
  persistDocumentDraft();
  if (recordSession.dirty && autoSaveOnLeaveEnabled() && currentRecord) {
    fetch(`/api/records/${encodeURIComponent(currentRecord.id)}`, {
      method:'PATCH',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({expected_revision:currentRecord.revision, title:$('.drawer-title').value.trim() || currentRecord.title, body:localEditorContent(), ...(currentRecord.type === 'info' ? drawerInfoPayload() : {})}),
      keepalive:true
    }).catch(() => {});
  }
  if (!documentUploadActive && !readDocumentUpload() && !(recordSession.dirty && !autoSaveOnLeaveEnabled()) && !documentSession.dirty && !hasUnsavedManageChanges() && !hasUnsavedProjectEdit()) return;
  event.preventDefault();
  event.returnValue = '';
}

function handlePageHide(event) {
  mindMapFeature.persistDraft({leaving:!event?.persisted});
  persistEditorDraft();
  persistDocumentDraft();
}

const applicationFeature = applicationCore.create({window, initialize, beforeUnload:handleBeforeUnload, pageHide:handlePageHide});
applicationFeature.start();
