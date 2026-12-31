/* Local concept-map workspace with explicit application dependencies. */
(function initializeConceptMapModule(global) {
'use strict';

let conceptPreviewSequence = 0;
const conceptColor = (value, fallback) => /^#[a-f0-9]{6}$/i.test(value || '') ? value : fallback;

function conceptMapGeometry(from, to) {
  if (!from || !to) return null;
  const fromCenter = {x:from.x + from.width / 2, y:from.y + from.height / 2};
  const toCenter = {x:to.x + to.width / 2, y:to.y + to.height / 2};
  const boundary = (node, center, toward) => {
    const dx = toward.x - center.x, dy = toward.y - center.y;
    if (!dx && !dy) return {...center};
    const scale = 1 / Math.max(Math.abs(dx) / Math.max(1, node.width / 2), Math.abs(dy) / Math.max(1, node.height / 2));
    return {x:center.x + dx * scale, y:center.y + dy * scale};
  };
  const start = boundary(from, fromCenter, toCenter), end = boundary(to, toCenter, fromCenter);
  const mid = {x:(start.x + end.x) / 2, y:(start.y + end.y) / 2};
  return {d:`M ${start.x} ${start.y} L ${end.x} ${end.y}`, start, c1:start, c2:start, end, mid};
}

function conceptNodeMarkup(node, esc, {primary = false, multi = false, readOnly = false} = {}) {
  const ports = readOnly ? '' : ['top', 'right', 'bottom', 'left'].map((side, index) => `<button type="button" class="concept-port ${side}" data-concept-port="${side}" aria-label="向${['上', '右', '下', '左'][index]}扩展">${['↑', '→', '↓', '←'][index]}</button>`).join('');
  const phrase = node.type === 'linking_phrase';
  const lockMark = phrase && node.position_locked ? '<span class="concept-lock-mark" role="img" aria-label="位置已固定">🔒</span>' : '';
  const lockButton = phrase && !readOnly ? `<button type="button" class="concept-lock-toggle" aria-pressed="${!!node.position_locked}">${node.position_locked ? '解除固定' : '固定位置'}</button>` : '';
  return `<article class="concept-node ${node.type === 'linking_phrase' ? 'linking-phrase' : 'concept'} ${esc(node.shape)} ${primary ? 'selected' : ''} ${multi ? 'multi-selected' : ''}" data-concept-${readOnly ? 'readonly-node' : 'node'}="${esc(node.id)}" data-concept-node-type="${esc(node.type || 'concept')}" style="left:${node.x}px;top:${node.y}px;width:${node.width}px;height:${node.height}px;background:${esc(conceptColor(node.color, '#f4f8fa'))};--concept-preview-background:${esc(conceptColor(node.color, '#f4f8fa'))};--concept-border:${esc(conceptColor(node.border_color, '#9eb4c7'))}"><strong style="color:${esc(conceptColor(node.text_color, '#213044'))};font-size:${node.font_size || 13}px;font-weight:${node.font_weight || 400}">${esc(node.text)}</strong>${ports}${lockMark}${lockButton}</article>`;
}

function conceptEdgeLanes(edge, path) {
  const colors = edge.route_colors || [edge.color];
  const dx = path.end.x - path.start.x, dy = path.end.y - path.start.y;
  const length = Math.hypot(dx, dy) || 1;
  return colors.map((color, index) => {
    const offset = (index - (colors.length - 1) / 2) * 4;
    return {color:conceptColor(color, '#687b8e'), x:-dy * offset / length, y:dx * offset / length};
  });
}

function conceptEdgeMarkup(edge, nodes, esc, {selected = false, prefix = 'concept-arrow', readOnly = false} = {}) {
  const from = nodes.find(node => node.id === edge.from), to = nodes.find(node => node.id === edge.to);
  const path = conceptMapGeometry(from, to);
  if (!path) return '';
  const arrow = edge.arrowhead || (to.type === 'linking_phrase' ? 'none' : 'to');
  const lines = conceptEdgeLanes(edge, path).map(({color, x, y}, index) => {
    const markerId = esc(`${prefix}-${edge.id}-lane-${index}`);
    const markers = `${['from', 'both'].includes(arrow) ? ` marker-start="url(#${markerId}-from)"` : ''}${['to', 'both'].includes(arrow) ? ` marker-end="url(#${markerId}-to)"` : ''}`;
    return `<defs><marker id="${markerId}-from" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M10 0 L0 5 L10 10z" fill="${color}"/></marker><marker id="${markerId}-to" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="${color}"/></marker></defs><path class="concept-map-edge-line" transform="translate(${x} ${y})" d="${path.d}" stroke="${color}" stroke-dasharray="${edge.dashed ? '6 5' : 'none'}"${markers}/>`;
  }).join('');
  const label = readOnly && edge.label ? `<text class="concept-preview-edge-label" x="${path.mid.x}" y="${path.mid.y}" text-anchor="middle">${String(edge.label).split('\n').map((line, index) => `<tspan x="${path.mid.x}" dy="${index ? '1.2em' : '-.5em'}">${esc(line)}</tspan>`).join('')}</text>` : '';
  return `<g class="concept-map-edge-group ${selected ? 'selected' : ''}" data-concept-${readOnly ? 'readonly-edge' : 'edge'}="${esc(edge.id)}"><path class="concept-map-edge-hit" d="${path.d}"/>${lines}${label}</g>`;
}

function createConceptMapPreview({root, graph, escapeHtml:esc}) {
  if (!root || typeof esc !== 'function' || !graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error('完整图预览依赖无效');
  const snapshot = JSON.parse(JSON.stringify(graph));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const color = value => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
  const nodeIds = new Set(snapshot.nodes.map(node => node?.id));
  if (snapshot.version !== 2 || snapshot.nodes.length > 500 || snapshot.edges.length > 1000 || !snapshot.viewport || !['x', 'y', 'zoom'].every(key => finite(snapshot.viewport[key])) || snapshot.viewport.zoom <= 0 || nodeIds.size !== snapshot.nodes.length || snapshot.nodes.some(node => !node || !/^[A-Za-z0-9_-]{1,80}$/.test(node.id) || !['concept', 'linking_phrase'].includes(node.type) || !['rounded', 'rectangle', 'pill', 'ellipse'].includes(node.shape) || typeof node.text !== 'string' || typeof node.note !== 'string' || !['x', 'y', 'width', 'height', 'font_size', 'font_weight'].every(key => finite(node[key])) || !['color', 'border_color', 'text_color'].every(key => color(node[key]))) || new Set(snapshot.edges.map(edge => edge?.id)).size !== snapshot.edges.length || snapshot.edges.some(edge => !edge || !/^[A-Za-z0-9_-]{1,80}$/.test(edge.id) || !nodeIds.has(edge.from) || !nodeIds.has(edge.to) || !color(edge.color) || (edge.route_colors !== undefined && (!Array.isArray(edge.route_colors) || !edge.route_colors.length || edge.route_colors.length > 6 || !edge.route_colors.every(color) || new Set(edge.route_colors).size !== edge.route_colors.length)) || typeof edge.label !== 'string' || typeof edge.dashed !== 'boolean' || !['none', 'from', 'to', 'both'].includes(edge.arrowhead))) throw new Error('完整图字段不能安全显示，请重新读取；不能批准残缺图预览');
  const controller = new AbortController();
  const prefix = `concept-preview-${++conceptPreviewSequence}`;
  let disposed = false, gesture = null, frame = null, settle;
  let viewport = {...snapshot.viewport};
  const ready = new Promise(resolve => { settle = resolve; });
  const listen = (node, type, callback, options = {}) => node.addEventListener(type, callback, {...options, signal:controller.signal});
  root.setAttribute('data-concept-readonly', prefix);
  root.innerHTML = `<div class="settings-actions"><button type="button" class="secondary-button" data-concept-view="fit">适应全图</button><button type="button" class="secondary-button" data-concept-view="original">保存的视口</button><button type="button" class="secondary-button" data-concept-view="out" aria-label="缩小图预览">−</button><output data-concept-view-zoom></output><button type="button" class="secondary-button" data-concept-view="in" aria-label="放大图预览">＋</button></div><div class="concept-map-canvas-shell concept-preview-shell" tabindex="0" role="region" aria-label="完整只读概念图，可拖动平移、滚轮缩放，F适应全图"><div class="concept-map-canvas"><svg class="concept-map-edges" width="12000" height="8000" aria-label="全部关系">${snapshot.edges.map(edge => conceptEdgeMarkup(edge, snapshot.nodes, esc, {prefix, readOnly:true})).join('')}</svg><div class="concept-map-nodes">${snapshot.nodes.map(node => conceptNodeMarkup(node, esc, {readOnly:true})).join('')}</div></div></div>`;
  const shell = root.querySelector('.concept-preview-shell'), canvas = root.querySelector('.concept-map-canvas');
  function apply() {
    if (disposed) return;
    canvas.style.transform = `translate(${viewport.x}px,${viewport.y}px) scale(${viewport.zoom})`;
    root.querySelector('[data-concept-view-zoom]').textContent = `${(viewport.zoom * 100).toFixed(viewport.zoom < .1 ? 2 : 0)}%`;
  }
  function fit() {
    if (disposed) return;
    const nodes = snapshot.nodes, rect = shell.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = nodes.length ? Math.min(...nodes.map(node => node.x)) : 0, y = nodes.length ? Math.min(...nodes.map(node => node.y)) : 0;
    const width = nodes.length ? Math.max(...nodes.map(node => node.x + node.width)) - x : 300;
    const height = nodes.length ? Math.max(...nodes.map(node => node.y + node.height)) - y : 180;
    const zoom = Math.max(.0005, Math.min(1.5, (rect.width - 48) / Math.max(1, width), (rect.height - 48) / Math.max(1, height)));
    viewport = {x:(rect.width - width * zoom) / 2 - x * zoom, y:(rect.height - height * zoom) / 2 - y * zoom, zoom}; apply();
  }
  function zoom(scale, x = shell.clientWidth / 2, y = shell.clientHeight / 2) {
    const next = Math.max(.0005, Math.min(8, viewport.zoom * scale));
    viewport = {x:x - (x - viewport.x) * next / viewport.zoom, y:y - (y - viewport.y) * next / viewport.zoom, zoom:next}; apply();
  }
  listen(root, 'click', event => {
    const action = event.target.closest('[data-concept-view]')?.dataset.conceptView;
    if (!action) return;
    if (action === 'fit') fit();
    else if (action === 'original') { viewport = {...snapshot.viewport}; apply(); }
    else zoom(action === 'in' ? 1.2 : 1 / 1.2);
  });
  listen(shell, 'pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault(); shell.focus({preventScroll:true}); shell.setPointerCapture(event.pointerId);
    gesture = {id:event.pointerId, x:event.clientX, y:event.clientY, viewport:{...viewport}};
  });
  listen(shell, 'pointermove', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    viewport = {...viewport, x:gesture.viewport.x + event.clientX - gesture.x, y:gesture.viewport.y + event.clientY - gesture.y}; apply();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(shell, event, () => { gesture = null; });
  listen(shell, 'wheel', event => { event.preventDefault(); const rect = shell.getBoundingClientRect(); zoom(event.deltaY > 0 ? 1 / 1.15 : 1.15, event.clientX - rect.left, event.clientY - rect.top); }, {passive:false});
  listen(shell, 'keydown', event => {
    if (event.key.toLowerCase() === 'f') { event.preventDefault(); fit(); }
    else if (['+', '=', '-'].includes(event.key)) { event.preventDefault(); zoom(event.key === '-' ? 1 / 1.2 : 1.2); }
    else if (event.key.startsWith('Arrow')) { event.preventDefault(); viewport.x += event.key === 'ArrowLeft' ? 30 : event.key === 'ArrowRight' ? -30 : 0; viewport.y += event.key === 'ArrowUp' ? 30 : event.key === 'ArrowDown' ? -30 : 0; apply(); }
    event.stopPropagation();
  });
  frame = requestAnimationFrame(() => {
    frame = null;
    if (disposed) return;
    fit();
    const complete = root.isConnected && shell.clientWidth > 0 && shell.clientHeight > 0 && root.querySelectorAll('[data-concept-readonly-node]').length === snapshot.nodes.length && root.querySelectorAll('[data-concept-readonly-edge]').length === snapshot.edges.length;
    settle(complete);
  });
  return Object.freeze({ready, fit, dispose:() => { if (disposed) return; disposed = true; controller.abort(); if (frame !== null) cancelAnimationFrame(frame); gesture = null; settle(false); root.innerHTML = ''; root.removeAttribute('data-concept-readonly'); }});
}

function createConceptMapFeature(options) {
  if (options?.readOnly === true) return createConceptMapPreview(options);
  const {dom, api:apiClient, dialogs, appState, categoryCommand} = options;
  if (!dom || !apiClient || !dialogs || !appState) throw new Error('Concept map requires DOM, API, dialogs, and app state dependencies');
  const {$, $$, escapeHtml} = dom;
  const api = typeof apiClient === 'function' ? apiClient : apiClient.request;
  const {notify, confirm:appConfirm, prompt:appPrompt} = dialogs;
  if (typeof api !== 'function' || typeof notify !== 'function' || typeof appConfirm !== 'function' || typeof appPrompt !== 'function') {
    throw new Error('Concept map dependencies do not implement the required interface');
  }
  const conceptState = {
    get maps() { return appState.serverData.conceptMaps; },
    set maps(value) { appState.serverData.conceptMaps = value; },
    get current() { return appState.editorState.currentConceptMap; },
    set current(value) { appState.editorState.currentConceptMap = value; },
    get selection() { return appState.editorState.conceptMapSelection; },
    set selection(value) { appState.editorState.conceptMapSelection = value; },
    get connectSource() { return appState.editorState.conceptMapConnectSource; },
    set connectSource(value) { appState.editorState.conceptMapConnectSource = value; },
    get saveTimer() { return appState.draftState.conceptMapSaveTimer; },
    set saveTimer(value) { appState.draftState.conceptMapSaveTimer = value; },
    get saving() { return appState.editorState.conceptMapSaving; },
    set saving(value) { appState.editorState.conceptMapSaving = value; },
  };
let route = null;

function endRoute() {
  if (!route) return;
  route.cancelMarquee?.();
  route = null;
  $('#conceptRoutePanel').hidden = true;
  $('#conceptRouteStart').setAttribute('aria-pressed', 'false');
  $('#conceptMapCanvasShell').classList.remove('selecting-route');
  $$('[data-concept-node].route-waypoint', $('#conceptMapNodes')).forEach(node => node.classList.remove('route-waypoint'));
  renderConceptMapEdges();
}

function beginRoute() {
  if (route) { endRoute(); return; }
  const graph = conceptState.current;
  const concepts = new Set(graph.nodes.filter(node => node.type === 'concept').map(node => node.id));
  const neighbors = new Map(graph.nodes.filter(node => node.type === 'linking_phrase').map(node => [node.id, []]));
  for (const edge of graph.edges) {
    neighbors.get(edge.from)?.push(edge.to);
    neighbors.get(edge.to)?.push(edge.from);
  }
  const bridges = new Map();
  for (const [phrase, ends] of neighbors) {
    if (ends.length !== 2 || ends[0] === ends[1] || !ends.every(id => concepts.has(id))) continue;
    const key = [...ends].sort().join(':');
    bridges.set(key, bridges.has(key) ? null : {phrase, ends});
  }
  route = {nodes:new Set(), excluded:new Set(), effective:new Set(), selected:new Set(),
    bridges:[...bridges.values()].filter(Boolean)};
  conceptState.selection = null; conceptMapMultiSelection.clear(); updateConceptMapSelectionUi();
  $('#conceptRouteStart').setAttribute('aria-pressed', 'true');
  $('#conceptMapCanvasShell').classList.add('selecting-route');
  $('#conceptRoutePanel').hidden = false;
  refreshRoute();
}

function refreshRoute(message) {
  route.effective = new Set(route.nodes);
  for (const {phrase, ends} of route.bridges) {
    if (!route.excluded.has(phrase) && ends.every(id => route.nodes.has(id))) route.effective.add(phrase);
  }
  route.selected = new Set(conceptState.current.edges.filter(edge =>
    route.effective.has(edge.from) && route.effective.has(edge.to)).map(edge => edge.id));
  for (const node of $$('[data-concept-node]', $('#conceptMapNodes'))) {
    node.classList.toggle('route-waypoint', route.effective.has(node.dataset.conceptNode));
  }
  for (const group of $$('[data-concept-edge]', $('#conceptMapEdges'))) {
    group.classList.toggle('selected', route.selected.has(group.dataset.conceptEdge));
  }
  $('#conceptMapCanvasShell').style.setProperty('--concept-route-color', $('#conceptRouteColor').value);
  $('#conceptRouteStatus').textContent = message || `已选 ${route.effective.size} 个节点 · 涉及 ${route.selected.size} 段连线`;
  $('[data-route-action=clear]').disabled = !route.effective.size && !route.excluded.size;
  for (const action of ['apply', 'remove']) $(`[data-route-action=${action}]`).disabled = !route.selected.size;
}

function toggleRouteNode(id) {
  if (route.effective.has(id)) {
    route.nodes.delete(id);
    if (conceptNode(id).type === 'linking_phrase') route.excluded.add(id);
  } else {
    route.nodes.add(id);
    route.excluded.delete(id);
  }
  refreshRoute();
}

function changeRouteColor(remove) {
  const color = $('#conceptRouteColor').value.toLowerCase();
  const edges = conceptState.current.edges.filter(edge => route.selected.has(edge.id));
  if (!remove && edges.some(edge => edge.route_colors?.length >= 6 && !edge.route_colors.includes(color))) {
    refreshRoute('这段线已有六种颜色，请先移除一种'); return;
  }
  let changed = false;
  for (const edge of edges) {
    const colors = edge.route_colors || [];
    if (colors.includes(color) !== remove) continue;
    const next = remove ? colors.filter(item => item !== color) : [...colors, color];
    if (next.length) edge.route_colors = next;
    else delete edge.route_colors;
    changed = true;
  }
  if (!changed) { refreshRoute(remove ? '所选链路没有这种颜色' : '所选链路已有这种颜色'); return; }
  endRoute(); scheduleConceptMapSave();
}

let conceptMapSpacePressed = false;
let conceptMapLinkGesture = null;
let conceptMapLinkGestureBlockedUntil = 0;
let conceptMapRevision = 0;
let conceptMapSavedRevision = 0;
let conceptMapSavePromise = null;
let conceptMapSavePaused = false;
let deniedConceptSave = null;
const conceptSaveRetryDelays = [500, 1000, 2000];
let conceptMapConflict = false;
let conceptMapRestoring = false;
let conceptMapOpenRequest = 0;
function conceptFrame(callback) {
  const owner = conceptState.current, request = conceptMapOpenRequest;
  return global.requestAnimationFrame(() => {
    if (owner !== conceptState.current || request !== conceptMapOpenRequest || ($('#conceptMapPage') && !$('#conceptMapPage').classList.contains('active'))) return;
    callback();
  });
}
let conceptMapMultiSelection = new Set();
let conceptMapHistory = [];
let conceptMapHistoryIndex = -1;
let conceptMapClipboard = null;
let conceptMapEdgeToolbarAnchor = null;
const CONCEPT_MAP_WIDTH = 12000;
const CONCEPT_MAP_HEIGHT = 8000;
const CONCEPT_MAP_HISTORY_LIMIT = 100;

const gallery = global.Workbench.drawingGallery.create({
  dom, api, dialogs, appState, categoryCommand, mindMapFeature:options.mindMapFeature,
  openConceptMap, closeMenus:closeConceptMapMenus, conceptMapGeometry, conceptEdgeLanes,
});

async function renderConceptMapLibrary(returning) {
  if (!await flushConceptMapSave()) return false;
  endRoute();
  conceptMapOpenRequest += 1;
  conceptMapHistory = [];
  conceptMapHistoryIndex = -1;
  if (!returning && conceptState.current) returning = {kind:'concept', id:conceptState.current.id};
  conceptState.current = null;
  conceptState.selection = null;
  conceptMapMultiSelection.clear();
  $('#conceptMapWorkspace').hidden = true;
  $('#conceptMapLibrary').hidden = false;
  await gallery.load(returning);
}

async function openConceptMap(mapId, {centerInitial = false} = {}) {
  endRoute();
  if (!await flushConceptMapSave()) return false;
  const request = ++conceptMapOpenRequest, space = window.workbenchDataDir;
  const loaded = await api(`/concept-maps/${encodeURIComponent(mapId)}`);
  if (request !== conceptMapOpenRequest || space !== window.workbenchDataDir) return false;
  if (conceptMapRestoring || conceptMapConflict || conceptMapSavedRevision < conceptMapRevision) {
    notify('当前画布仍有未保存内容', '请先保存或处理冲突，再打开其他概念图', true);
    return false;
  }
  gallery.suspend();
  conceptState.current = loaded;
  deniedConceptSave = null;
  conceptMapSavePaused = false;
  showConceptSaveActions(false);
  $('#conceptMapSaveState').textContent = '已保存';
  $('#conceptMapSaveState').classList.remove('saving');
  conceptMapConflict = false;
  $('#conceptMapResolveConflict').hidden = true;
  conceptState.current.nodes = conceptState.current.nodes.map(node => {
    const legacySize = !node.border_color && node.width === 180 && node.height === 72;
    const type = node.type === 'linking_phrase' ? 'linking_phrase' : 'concept';
    const normalized = {...node, type, color:node.color || (type === 'linking_phrase' ? '#eef0f2' : '#f4f8fa'), border_color:node.border_color || (type === 'linking_phrase' ? '#eef0f2' : '#9eb4c7'), text_color:node.text_color || '#213044', font_size:node.font_size || (type === 'linking_phrase' ? 11 : 13), font_weight:node.font_weight || 400};
    if (legacySize) Object.assign(normalized, conceptNodeNaturalSize(normalized.text, normalized.font_size, type));
    return normalized;
  });
  const migrated = migrateConceptMapLinkingPhrases();
  conceptState.selection = null;
  conceptMapMultiSelection.clear();
  conceptState.connectSource = '';
  conceptMapRevision = 0;
  conceptMapSavedRevision = 0;
  conceptMapSavePromise = null;
  $('#conceptMapLibrary').hidden = true;
  $('#conceptMapWorkspace').hidden = false;
  $('#conceptMapTitle').value = conceptState.current.title;
  $('#conceptMapFocus').value = conceptState.current.focus_question || '';
  if (centerInitial && conceptState.current.nodes[0]) {
    const shell = $('#conceptMapCanvasShell'), node = conceptState.current.nodes[0];
    conceptState.current.viewport = {zoom:1, x:shell.clientWidth / 2 - node.x - node.width / 2, y:shell.clientHeight / 2 - node.y - node.height / 2};
  }
  resetConceptMapHistory();
  renderConceptMap();
  const draft = readConceptMapDraft(mapId);
  if (draft && await appConfirm({title:'恢复未保存的概念图？', message:'此浏览器保存了上次未完成的画布。', detail:'恢复后保留磁盘版本作为撤销起点；磁盘已变化时先处理冲突。', confirmText:'恢复画布', cancelText:'使用磁盘版'})) {
    if (request !== conceptMapOpenRequest) return false;
    const base = conceptState.current.revision;
    Object.assign(conceptState.current, draft.canvas, {id:mapId, revision:base});
    $('#conceptMapTitle').value = conceptState.current.title;
    $('#conceptMapFocus').value = conceptState.current.focus_question || '';
    recordConceptMapHistory(); conceptMapRevision += 1;
    conceptMapConflict = draft.base !== base;
    if (conceptMapConflict) showConceptMapConflict();
    else scheduleConceptMapSave();
    renderConceptMap();
  } else if (draft) clearConceptMapDraft(mapId);
  if (request !== conceptMapOpenRequest) return false;
  if (migrated || centerInitial) scheduleConceptMapSave();
  conceptFrame(() => conceptState.current.nodes.length === 1 && !conceptState.current.viewport.x && !conceptState.current.viewport.y ? fitConceptMap() : applyConceptMapViewport());
}

function conceptNode(nodeId) { return conceptState.current?.nodes.find(item => item.id === nodeId); }
function conceptEdge(edgeId) { return conceptState.current?.edges.find(item => item.id === edgeId); }
function nextConceptElementId(prefix, items) {
  let id;
  do { id = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`; } while (items.some(item => item.id === id));
  return id;
}

function conceptNodeNaturalSize(text, fontSize = 13, type = 'concept') {
  const lines = String(text || '???').split('\n'), longest = Math.max(...lines.map(line => [...line].reduce((width, char) => width + (/[^\x00-\xff]/.test(char) ? 1 : .58), 0)));
  if (type === 'linking_phrase') return {width:Math.max(34, Math.min(240, Math.ceil(longest * fontSize + 14))), height:Math.max(22, Math.min(120, Math.ceil(lines.length * fontSize * 1.35 + 7)))};
  return {width:Math.max(72, Math.min(280, Math.ceil(longest * fontSize + 22))), height:Math.max(30, Math.min(180, Math.ceil(lines.length * fontSize * 1.4 + 12)))};
}

function conceptMapPathBetween(from, to) { return conceptMapGeometry(from, to); }

function conceptMapPath(edge) { return conceptMapPathBetween(conceptNode(edge.from), conceptNode(edge.to)); }

function recenterLinkingPhrase(phrase) {
  if (!phrase || phrase.type !== 'linking_phrase' || phrase.position_locked) return false;
  const adjacentIds = new Set();
  conceptState.current.edges.forEach(edge => {
    if (edge.from === phrase.id && conceptNode(edge.to)?.type === 'concept') adjacentIds.add(edge.to);
    if (edge.to === phrase.id && conceptNode(edge.from)?.type === 'concept') adjacentIds.add(edge.from);
  });
  const concepts = [...adjacentIds].map(conceptNode).filter(Boolean);
  if (concepts.length < 2) return false;
  let center;
  if (concepts.length === 2) center = conceptMapPathBetween(concepts[0], concepts[1]).mid;
  else center = {x:concepts.reduce((sum, node) => sum + node.x + node.width / 2, 0) / concepts.length, y:concepts.reduce((sum, node) => sum + node.y + node.height / 2, 0) / concepts.length};
  const nextX = Math.max(0, Math.min(CONCEPT_MAP_WIDTH - phrase.width, center.x - phrase.width / 2));
  const nextY = Math.max(0, Math.min(CONCEPT_MAP_HEIGHT - phrase.height, center.y - phrase.height / 2));
  if (Math.abs(phrase.x - nextX) < .01 && Math.abs(phrase.y - nextY) < .01) return false;
  phrase.x = nextX; phrase.y = nextY;
  return true;
}

function recenterLinkingPhrasesForConcept(conceptId, excludedIds = new Set()) {
  const phraseIds = new Set();
  conceptState.current.edges.forEach(edge => {
    if (edge.from === conceptId && conceptNode(edge.to)?.type === 'linking_phrase') phraseIds.add(edge.to);
    if (edge.to === conceptId && conceptNode(edge.from)?.type === 'linking_phrase') phraseIds.add(edge.from);
  });
  return [...phraseIds].filter(id => !excludedIds.has(id)).map(conceptNode).filter(phrase => recenterLinkingPhrase(phrase));
}

function recenterAllLinkingPhrases() {
  return conceptState.current.nodes.filter(node => node.type === 'linking_phrase' && recenterLinkingPhrase(node));
}

function conceptEdgeArrowEnds(edge) {
  const arrowhead = edge.arrowhead || (conceptNode(edge.to)?.type === 'linking_phrase' ? 'none' : 'to');
  return {from:arrowhead === 'from' || arrowhead === 'both', to:arrowhead === 'to' || arrowhead === 'both'};
}

function conceptRelationEdges(edge) {
  if (!edge || !conceptState.current) return [];
  const phraseId = conceptNode(edge.from)?.type === 'linking_phrase' ? edge.from : conceptNode(edge.to)?.type === 'linking_phrase' ? edge.to : '';
  return phraseId ? conceptState.current.edges.filter(item => item.from === phraseId || item.to === phraseId) : [edge];
}

function conceptEdgeArrowType(edge) {
  const relationEdges = conceptRelationEdges(edge);
  if (relationEdges.length === 1 && !relationEdges.some(item => conceptNode(item.from)?.type === 'linking_phrase' || conceptNode(item.to)?.type === 'linking_phrase')) return relationEdges[0].arrowhead === 'both' ? 'both' : 'to';
  return relationEdges.some(item => item.arrowhead === 'from' || item.arrowhead === 'both') ? 'both' : 'to';
}

function setConceptEdgeArrowType(edgeId, arrowType) {
  const edge = conceptEdge(edgeId); if (!edge || !['to', 'both'].includes(arrowType)) return;
  const relationEdges = conceptRelationEdges(edge), phrase = [conceptNode(edge.from), conceptNode(edge.to)].find(node => node?.type === 'linking_phrase');
  if (!phrase) edge.arrowhead = arrowType;
  else relationEdges.forEach(item => { item.arrowhead = item.to === phrase.id ? (arrowType === 'both' ? 'from' : 'none') : 'to'; });
  renderConceptMapEdges(); showConceptEdgeToolbar(edgeId); scheduleConceptMapSave();
}

function showConceptEdgeToolbar(edgeId, clientX = null, clientY = null) {
  const edge = conceptEdge(edgeId), shell = $('#conceptMapCanvasShell');
  if (!edge || !shell) return;
  if (clientX !== null && clientY !== null) conceptMapEdgeToolbarAnchor = {clientX, clientY};
  if (!conceptMapEdgeToolbarAnchor) return;
  $('#conceptEdgeToolbar')?.remove();
  const rect = shell.getBoundingClientRect(), toolbar = document.createElement('div'), arrowType = conceptEdgeArrowType(edge);
  toolbar.id = 'conceptEdgeToolbar'; toolbar.className = 'concept-edge-toolbar'; toolbar.setAttribute('role', 'toolbar'); toolbar.setAttribute('aria-label', '箭头类型');
  toolbar.style.left = `${Math.max(92, Math.min(rect.width - 92, conceptMapEdgeToolbarAnchor.clientX - rect.left))}px`;
  toolbar.style.top = `${Math.max(48, Math.min(rect.height - 12, conceptMapEdgeToolbarAnchor.clientY - rect.top - 12))}px`;
  toolbar.innerHTML = `<button type="button" data-concept-edge-arrow="to" data-edge-id="${escapeHtml(edgeId)}" class="${arrowType === 'to' ? 'active' : ''}" aria-pressed="${arrowType === 'to'}">→ 单向箭头</button><button type="button" data-concept-edge-arrow="both" data-edge-id="${escapeHtml(edgeId)}" class="${arrowType === 'both' ? 'active' : ''}" aria-pressed="${arrowType === 'both'}">↔ 双向箭头</button>`;
  shell.appendChild(toolbar);
}

function migrateConceptMapLinkingPhrases() {
  if (!conceptState.current || (Object.hasOwn(conceptState.current, 'version') && conceptState.current.version !== 1)) return false;
  const migratedEdges = [], linkingPhrases = [];
  conceptState.current.edges.forEach(edge => {
    const from = conceptNode(edge.from), to = conceptNode(edge.to);
    if (!from || !to) return;
    if (!edge.label || from.type === 'linking_phrase' || to.type === 'linking_phrase') {
      migratedEdges.push({...edge, label:'', arrowhead:edge.arrowhead || (to.type === 'linking_phrase' ? 'none' : 'to')});
      return;
    }
    const path = conceptMapPathBetween(from, to), size = conceptNodeNaturalSize(edge.label, 11, 'linking_phrase');
    let phraseId = `link-${edge.id}`;
    while (conceptState.current.nodes.some(node => node.id === phraseId) || linkingPhrases.some(node => node.id === phraseId)) phraseId += 'x';
    linkingPhrases.push({id:phraseId, type:'linking_phrase', text:edge.label, note:'', x:path.mid.x - size.width / 2, y:path.mid.y - size.height / 2, ...size, color:'#eef0f2', border_color:'#eef0f2', text_color:'#44505e', font_size:11, font_weight:400, shape:'rectangle'});
    migratedEdges.push({id:`${edge.id}-in`, from:edge.from, to:phraseId, label:'', color:edge.color || '#687b8e', dashed:!!edge.dashed, arrowhead:'none'});
    migratedEdges.push({...edge, from:phraseId, label:'', arrowhead:'to'});
  });
  conceptState.current.nodes.push(...linkingPhrases);
  conceptState.current.edges = migratedEdges;
  conceptState.current.version = 2;
  return true;
}

function renderConceptMapEdges() {
  if (!conceptState.current) return;
  $('#conceptMapEdges').innerHTML = conceptState.current.edges.map(edge => conceptEdgeMarkup(edge, conceptState.current.nodes, escapeHtml, {selected:route?.selected.has(edge.id) || (conceptState.selection?.type === 'edge' && conceptState.selection.id === edge.id)})).join('');
}

function renderConceptMapLabels() {
  if (!conceptState.current) return;
  const root = $('#conceptMapLabels');
  root.innerHTML = conceptState.current.edges.filter(edge => edge.label).map(edge => {
    const path = conceptMapPath(edge);
    if (!path) return '';
    return `<span class="concept-link-word ${conceptState.selection?.type === 'edge' && conceptState.selection.id === edge.id ? 'selected' : ''}" data-concept-edge-label="${escapeHtml(edge.id)}" style="left:${path.mid.x}px;top:${path.mid.y}px">${escapeHtml(edge.label)}</span>`;
  }).join('');
  $$('[data-concept-edge-label]', root).forEach(label => {
    label.addEventListener('pointerdown', event => {
      event.stopPropagation(); conceptMapMultiSelection.clear(); conceptState.selection = {type:'edge', id:label.dataset.conceptEdgeLabel};
      updateConceptMapSelectionUi(); showConceptEdgeToolbar(label.dataset.conceptEdgeLabel, event.clientX, event.clientY);
    });
    label.addEventListener('dblclick', event => { event.stopPropagation(); beginConceptEdgeEdit(label.dataset.conceptEdgeLabel); });
  });
}

function renderConceptMapNodes() {
  if (!conceptState.current) return;
  $('#conceptMapNodes').innerHTML = conceptState.current.nodes.map(node => conceptNodeMarkup(node, escapeHtml, {primary:conceptState.selection?.type === 'node' && conceptState.selection.id === node.id, multi:conceptMapMultiSelection.has(node.id)})).join('');
  $$('[data-concept-node]', $('#conceptMapNodes')).forEach(bindConceptNode);
  $$('[data-concept-port]', $('#conceptMapNodes')).forEach(bindConceptPort);
}

function renderConceptMap() {
  renderConceptMapNodes(); renderConceptMapEdges(); renderConceptMapLabels(); renderConceptMapMiniMap(); applyConceptMapViewport();
}

function updateConceptMapSelectionUi() {
  $$('[data-concept-node]', $('#conceptMapNodes')).forEach(element => {
    element.classList.toggle('selected', conceptState.selection?.type === 'node' && conceptState.selection.id === element.dataset.conceptNode);
    element.classList.toggle('multi-selected', conceptMapMultiSelection.has(element.dataset.conceptNode));
  });
  renderConceptMapEdges();
  $$('[data-concept-edge-label]', $('#conceptMapLabels')).forEach(element => element.classList.toggle('selected', conceptState.selection?.type === 'edge' && conceptState.selection.id === element.dataset.conceptEdgeLabel));
  if (conceptState.selection?.type !== 'edge') { $('#conceptEdgeToolbar')?.remove(); conceptMapEdgeToolbarAnchor = null; }
}

function applyConceptMapViewport() {
  if (!conceptState.current) return;
  const viewport = conceptState.current.viewport || (conceptState.current.viewport = {x:0, y:0, zoom:1});
  const stage = $('#conceptMapStage'), pixelRatio = window.devicePixelRatio || 1;
  const snappedX = Math.round(viewport.x * pixelRatio) / pixelRatio, snappedY = Math.round(viewport.y * pixelRatio) / pixelRatio;
  stage.style.left = `${snappedX / viewport.zoom}px`;
  stage.style.top = `${snappedY / viewport.zoom}px`;
  stage.style.zoom = viewport.zoom;
  stage.style.transform = 'none';
  stage.style.setProperty('--concept-map-inverse-zoom', 1 / viewport.zoom);
  stage.style.setProperty('--concept-map-hairline', `${1 / viewport.zoom}px`);
  stage.style.setProperty('--concept-map-focus-ring', `${3 / viewport.zoom}px`);
  $('#conceptMapZoomValue').textContent = `${Math.round(viewport.zoom * 100)}%`;
  renderConceptMapMiniMap();
}

function conceptMapPoint(clientX, clientY) {
  const rect = $('#conceptMapStage').getBoundingClientRect(), zoom = conceptState.current.viewport.zoom;
  // Use the rendered origin: viewport translation is snapped to device pixels.
  return {x:(clientX - rect.left) / zoom, y:(clientY - rect.top) / zoom};
}

function addConceptNodeAt(x, y, text = '???', edit = true, persist = true) {
  if (!conceptState.current) return;
  const size = conceptNodeNaturalSize(text);
  const node = {id:nextConceptElementId('node', conceptState.current.nodes), type:'concept', text, note:'', x:Math.max(0, Math.min(CONCEPT_MAP_WIDTH - size.width, x - size.width / 2)), y:Math.max(0, Math.min(CONCEPT_MAP_HEIGHT - size.height, y - size.height / 2)), ...size, color:'#f4f8fa', border_color:'#9eb4c7', text_color:'#213044', font_size:13, font_weight:400, shape:'rounded'};
  conceptState.current.nodes.push(node); conceptMapMultiSelection.clear(); conceptState.selection = {type:'node', id:node.id}; renderConceptMap();
  if (persist) scheduleConceptMapSave();
  if (edit) conceptFrame(() => beginConceptNodeEdit(node.id));
  return node;
}

function bindConceptNode(element) {
  const toggle = $('.concept-lock-toggle', element);
  if (toggle) {
    toggle.addEventListener('pointerdown', event => { event.stopPropagation(); event.preventDefault(); });
    toggle.addEventListener('dblclick', event => event.stopPropagation());
    toggle.addEventListener('click', event => {
      event.stopPropagation();
      document.activeElement?.closest('[data-concept-node] strong[contenteditable="true"]')?.blur();
      const node = conceptNode(element.dataset.conceptNode);
      node.position_locked = !node.position_locked;
      renderConceptMap(); scheduleConceptMapSave();
      $(`[data-concept-node="${node.id}"] .concept-lock-toggle`).focus({preventScroll:true});
    });
  }
  element.addEventListener('pointerdown', event => {
    if (conceptMapSpacePressed || event.button !== 0 || event.target.closest('.concept-port') || event.target.isContentEditable) return;
    event.stopPropagation();
    const node = conceptNode(element.dataset.conceptNode);
    const moveIds = conceptMapMultiSelection.has(node.id) && conceptMapMultiSelection.size > 1 ? new Set(conceptMapMultiSelection) : new Set([node.id]);
    if (moveIds.size === 1) conceptMapMultiSelection.clear();
    conceptState.selection = {type:'node', id:node.id}; updateConceptMapSelectionUi();
    const movedNodes = [...moveIds].map(conceptNode).filter(item => item && !item.position_locked);
    if (!movedNodes.length) return;
    const positions = new Map(movedNodes.map(item => [item.id, {x:item.x, y:item.y}]));
    const limits = {
      minX:Math.min(...movedNodes.map(item => item.x)), minY:Math.min(...movedNodes.map(item => item.y)),
      maxX:Math.max(...movedNodes.map(item => item.x + item.width)), maxY:Math.max(...movedNodes.map(item => item.y + item.height))
    };
    const start = {x:event.clientX, y:event.clientY};
    const gesture = {pointerId:event.pointerId, moved:false, finished:false};
    // Inline-editor blur can replace every node; the canvas remains mounted.
    const capture = $('#conceptMapCanvasShell');
    const move = moveEvent => {
      if (moveEvent.pointerId !== gesture.pointerId || gesture.finished) return;
      const rawDx = (moveEvent.clientX - start.x) / conceptState.current.viewport.zoom, rawDy = (moveEvent.clientY - start.y) / conceptState.current.viewport.zoom;
      const dx = Math.max(-limits.minX, Math.min(CONCEPT_MAP_WIDTH - limits.maxX, rawDx));
      const dy = Math.max(-limits.minY, Math.min(CONCEPT_MAP_HEIGHT - limits.maxY, rawDy));
      if (Math.abs(dx) + Math.abs(dy) > 2 && !gesture.moved) { gesture.moved = true; capture.setPointerCapture(gesture.pointerId); scheduleConceptMapSave(); }
      movedNodes.forEach(item => { const original = positions.get(item.id); item.x = original.x + dx; item.y = original.y + dy; });
      const movedPhrases = new Map();
      movedNodes.filter(item => item.type === 'concept').forEach(item => recenterLinkingPhrasesForConcept(item.id, moveIds).forEach(phrase => movedPhrases.set(phrase.id, phrase)));
      [...movedNodes, ...movedPhrases.values()].forEach(item => { const itemElement = $(`[data-concept-node="${item.id}"]`); if (itemElement) { itemElement.style.left = `${item.x}px`; itemElement.style.top = `${item.y}px`; } });
      renderConceptMapEdges(); renderConceptMapLabels(); renderConceptMapMiniMap();
    };
    const finish = finishEvent => {
      if (finishEvent.pointerId !== gesture.pointerId || gesture.finished) return;
      gesture.finished = true;
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', finish); document.removeEventListener('pointercancel', finish); capture.removeEventListener('lostpointercapture', finish);
      if (gesture.moved) { renderConceptMapEdges(); renderConceptMapLabels(); scheduleConceptMapSave(); }
      else { conceptState.selection = {type:'node', id:node.id}; updateConceptMapSelectionUi(); }
    };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', finish); document.addEventListener('pointercancel', finish); capture.addEventListener('lostpointercapture', finish);
  });
  element.addEventListener('dblclick', event => { event.stopPropagation(); beginConceptNodeEdit(element.dataset.conceptNode); });
}

function beginConceptNodeEdit(nodeId) {
  const node = conceptNode(nodeId), element = $(`[data-concept-node="${nodeId}"]`), text = $('strong', element);
  if (!node || !element || text.isContentEditable) return;
  conceptMapMultiSelection.clear(); conceptState.selection = {type:'node', id:nodeId}; updateConceptMapSelectionUi(); element.classList.add('editing'); text.contentEditable = 'true'; text.focus({preventScroll:true});
  const selection = window.getSelection(), range = document.createRange(); range.selectNodeContents(text); selection.removeAllRanges(); selection.addRange(range);
  const finish = () => {
    text.contentEditable = 'false'; element.classList.remove('editing'); node.text = text.textContent.trim() || '???';
    Object.assign(node, conceptNodeNaturalSize(node.text, node.font_size, node.type)); if (node.type === 'concept') recenterLinkingPhrasesForConcept(node.id); renderConceptMap(); scheduleConceptMapSave();
  };
  text.addEventListener('blur', finish, {once:true});
  text.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); text.blur(); } if (event.key === 'Escape') { event.preventDefault(); text.textContent = node.text; text.blur(); } });
}

function beginConceptEdgeEdit(edgeId) {
  const edge = conceptEdge(edgeId), label = $$('[data-concept-edge-label]', $('#conceptMapLabels')).find(node => node.dataset.conceptEdgeLabel === edgeId); if (!edge || !label || label.isContentEditable) return;
  conceptState.selection = {type:'edge', id:edgeId}; updateConceptMapSelectionUi(); label.contentEditable = 'true'; label.focus({preventScroll:true});
  const selection = window.getSelection(), range = document.createRange(); range.selectNodeContents(label); selection.removeAllRanges(); selection.addRange(range);
  const finish = () => { label.contentEditable = 'false'; edge.label = label.textContent.trim(); renderConceptMapLabels(); scheduleConceptMapSave(); };
  label.addEventListener('blur', finish, {once:true}); label.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); label.blur(); } });
}

function addLinkingPhraseAt(x, y, text = '连接') {
  const size = conceptNodeNaturalSize(text, 11, 'linking_phrase');
  const node = {id:nextConceptElementId('link', conceptState.current.nodes), type:'linking_phrase', text, note:'', x:Math.max(0, x - size.width / 2), y:Math.max(0, y - size.height / 2), ...size, color:'#eef0f2', border_color:'#eef0f2', text_color:'#44505e', font_size:11, font_weight:400, shape:'rectangle'};
  conceptState.current.nodes.push(node);
  return node;
}

function createDirectConceptEdge(fromId, toId, arrowhead = 'to') {
  if (fromId === toId) return null;
  const edge = {id:nextConceptElementId('edge', conceptState.current.edges), from:fromId, to:toId, label:'', color:'#687b8e', dashed:false, arrowhead};
  conceptState.current.edges.push(edge);
  return edge;
}

function createConceptEdge(fromId, toId, label = '连接') {
  if (fromId === toId) return null;
  const from = conceptNode(fromId), to = conceptNode(toId);
  if (!from || !to) return null;
  if (!label || from.type === 'linking_phrase' || to.type === 'linking_phrase') {
    createDirectConceptEdge(fromId, toId, to.type === 'linking_phrase' ? 'none' : 'to');
    return null;
  }
  const path = conceptMapPathBetween(from, to), phrase = addLinkingPhraseAt(path.mid.x, path.mid.y, label);
  createDirectConceptEdge(fromId, phrase.id, 'none');
  createDirectConceptEdge(phrase.id, toId, 'to');
  conceptState.selection = {type:'node', id:phrase.id};
  return phrase;
}

function branchPosition(node, direction, distance = 90) {
  const center = {x:node.x + node.width / 2, y:node.y + node.height / 2};
  if (direction === 'top') center.y -= distance; if (direction === 'bottom') center.y += distance;
  if (direction === 'left') center.x -= distance + node.width / 2; if (direction === 'right') center.x += distance + node.width / 2;
  return center;
}

function bindConceptPort(port) {
  port.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
  port.addEventListener('pointerdown', event => {
    if (event.button !== 0 || conceptMapLinkGesture || performance.now() < conceptMapLinkGestureBlockedUntil) return;
    event.preventDefault(); event.stopPropagation();
    const sourceElement = port.closest('[data-concept-node]'), source = conceptNode(sourceElement.dataset.conceptNode), start = {x:event.clientX, y:event.clientY};
    const gesture = {pointerId:event.pointerId, sourceId:source.id, moved:false, finished:false, direct:event.ctrlKey && event.shiftKey};
    const capture = $('#conceptMapCanvasShell');
    conceptMapLinkGesture = gesture; capture.setPointerCapture(event.pointerId);
    const sourceCenter = {x:source.x + source.width / 2, y:source.y + source.height / 2};
    const move = moveEvent => {
      if (moveEvent.pointerId !== gesture.pointerId || gesture.finished) return;
      if (Math.abs(moveEvent.clientX - start.x) + Math.abs(moveEvent.clientY - start.y) > 4) gesture.moved = true;
      const target = conceptDropTarget(moveEvent.clientX, moveEvent.clientY, source.id);
      $$('.concept-node.drop-target', $('#conceptMapNodes')).forEach(element => element.classList.remove('drop-target'));
      if (target) target.classList.add('drop-target');
      const targetNode = target ? conceptNode(target.dataset.conceptNode) : null;
      const point = targetNode ? {x:targetNode.x + targetNode.width / 2, y:targetNode.y + targetNode.height / 2} : conceptMapPoint(moveEvent.clientX, moveEvent.clientY);
      $('#conceptMapDraftEdge')?.remove(); $('#conceptMapEdges').insertAdjacentHTML('beforeend', `<path id="conceptMapDraftEdge" class="concept-map-draft-line" vector-effect="non-scaling-stroke" d="M ${sourceCenter.x} ${sourceCenter.y} L ${point.x} ${point.y}"/>`);
    };
    const cleanup = () => {
      capture.removeEventListener('pointermove', move); capture.removeEventListener('pointerup', up); capture.removeEventListener('pointercancel', cancel); capture.removeEventListener('lostpointercapture', cancel);
      $('#conceptMapDraftEdge')?.remove(); $$('.concept-node.drop-target', $('#conceptMapNodes')).forEach(element => element.classList.remove('drop-target'));
      conceptMapLinkGesture = null; conceptMapLinkGestureBlockedUntil = performance.now() + 180;
    };
    const up = upEvent => {
      if (upEvent.pointerId !== gesture.pointerId || gesture.finished) return;
      gesture.finished = true;
      const targetElement = conceptDropTarget(upEvent.clientX, upEvent.clientY, source.id);
      cleanup();
      // Blur may resize a node and recenter its phrases before the canvas is redrawn.
      document.activeElement?.closest('[data-concept-node] strong[contenteditable="true"]')?.blur();
      if (gesture.moved) {
        if (!targetElement) {
          const dropPoint = conceptMapPoint(upEvent.clientX, upEvent.clientY), target = addConceptNodeAt(dropPoint.x, dropPoint.y, '???', false, false);
          createConceptEdge(source.id, target.id, gesture.direct ? '' : '连接'); recenterLinkingPhrasesForConcept(source.id); renderConceptMap(); scheduleConceptMapSave(); conceptFrame(() => beginConceptNodeEdit(target.id));
          return;
        }
        const phrase = createConceptEdge(source.id, targetElement.dataset.conceptNode, gesture.direct ? '' : '连接'); renderConceptMap(); scheduleConceptMapSave();
        if (phrase) conceptFrame(() => beginConceptNodeEdit(phrase.id));
        return;
      }
      const point = branchPosition(source, port.dataset.conceptPort), target = addConceptNodeAt(point.x, point.y, '???', false, false);
      createConceptEdge(source.id, target.id, gesture.direct ? '' : '连接'); renderConceptMap(); scheduleConceptMapSave(); conceptFrame(() => beginConceptNodeEdit(target.id));
    };
    const cancel = cancelEvent => { if (cancelEvent.pointerId !== gesture.pointerId || gesture.finished) return; gesture.finished = true; cleanup(); renderConceptMapEdges(); };
    capture.addEventListener('pointermove', move); capture.addEventListener('pointerup', up); capture.addEventListener('pointercancel', cancel); capture.addEventListener('lostpointercapture', cancel);
  });
}

function conceptDropTarget(clientX, clientY, sourceId, tolerance = 14) {
  const point = conceptMapPoint(clientX, clientY), zoom = conceptState.current.viewport.zoom;
  clientX = point.x; clientY = point.y; tolerance /= zoom;
  const candidates = $$('[data-concept-node]', $('#conceptMapNodes')).filter(element => element.dataset.conceptNode !== sourceId).map(element => {
    const node = conceptNode(element.dataset.conceptNode);
    return {element, rect:{left:node.x, top:node.y, right:node.x + element.offsetWidth, bottom:node.y + element.offsetHeight}};
  });
  const exact = candidates.find(({rect}) => clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom);
  if (exact) return exact.element;
  const nearby = candidates.filter(({rect}) => clientX >= rect.left - tolerance && clientX <= rect.right + tolerance && clientY >= rect.top - tolerance && clientY <= rect.bottom + tolerance);
  nearby.sort((a, b) => Math.hypot(clientX - (a.rect.left + a.rect.right) / 2, clientY - (a.rect.top + a.rect.bottom) / 2) - Math.hypot(clientX - (b.rect.left + b.rect.right) / 2, clientY - (b.rect.top + b.rect.bottom) / 2));
  return nearby[0]?.element || null;
}

function renderConceptMapMiniMap() {
  const minimap = $('#conceptMapMiniMap'); if (!conceptState.current?.nodes.length || !minimap) return;
  const minX = Math.min(...conceptState.current.nodes.map(node => node.x)) - 80, minY = Math.min(...conceptState.current.nodes.map(node => node.y)) - 80;
  const maxX = Math.max(...conceptState.current.nodes.map(node => node.x + node.width)) + 80, maxY = Math.max(...conceptState.current.nodes.map(node => node.y + node.height)) + 80;
  const width = maxX - minX, height = maxY - minY, scale = Math.min(140 / width, 82 / height), offsetX = (150 - width * scale) / 2, offsetY = (92 - height * scale) / 2;
  const viewport = conceptState.current.viewport || {x:0,y:0,zoom:1}, shell = $('#conceptMapCanvasShell');
  const viewX = (-viewport.x / viewport.zoom - minX) * scale + offsetX, viewY = (-viewport.y / viewport.zoom - minY) * scale + offsetY;
  const viewWidth = shell.clientWidth / viewport.zoom * scale, viewHeight = shell.clientHeight / viewport.zoom * scale;
  minimap.innerHTML = conceptState.current.nodes.map(node => `<i class="concept-map-minimap-node" style="left:${(node.x - minX) * scale + offsetX}px;top:${(node.y - minY) * scale + offsetY}px;width:${Math.max(3,node.width * scale)}px;height:${Math.max(2,node.height * scale)}px"></i>`).join('') + `<b class="concept-map-minimap-viewport" style="left:${viewX}px;top:${viewY}px;width:${viewWidth}px;height:${viewHeight}px"></b>`;
}

function deleteSelectedConceptElement() {
  if (!conceptState.current || !conceptState.selection) return;
  if (conceptState.selection.type === 'node') {
    const ids = conceptMapMultiSelection.size > 1 ? new Set(conceptMapMultiSelection) : new Set([conceptState.selection.id]);
    conceptState.current.nodes = conceptState.current.nodes.filter(item => !ids.has(item.id));
    conceptState.current.edges = conceptState.current.edges.filter(item => !ids.has(item.from) && !ids.has(item.to));
    if (ids.has(conceptState.connectSource)) conceptState.connectSource = '';
  } else conceptState.current.edges = conceptState.current.edges.filter(item => item.id !== conceptState.selection.id);
  pruneOrphanLinkingPhrases();
  conceptMapMultiSelection.clear(); conceptState.selection = null; renderConceptMap(); scheduleConceptMapSave();
}

function pruneOrphanLinkingPhrases() {
  let removed = true;
  while (removed) {
    removed = false;
    const orphanIds = conceptState.current.nodes.filter(node => {
      if (node.type !== 'linking_phrase') return false;
      return !conceptState.current.edges.some(edge => edge.to === node.id) || !conceptState.current.edges.some(edge => edge.from === node.id);
    }).map(node => node.id);
    if (orphanIds.length) {
      removed = true;
      conceptState.current.nodes = conceptState.current.nodes.filter(node => !orphanIds.includes(node.id));
      conceptState.current.edges = conceptState.current.edges.filter(edge => !orphanIds.includes(edge.from) && !orphanIds.includes(edge.to));
    }
  }
}

function conceptMapHistorySnapshot() {
  if (!conceptState.current) return '';
  return JSON.stringify({
    title:conceptState.current.title,
    focus_question:conceptState.current.focus_question || '',
    theme:conceptState.current.theme || 'light',
    nodes:conceptState.current.nodes,
    edges:conceptState.current.edges
  });
}

function resetConceptMapHistory() {
  const snapshot = conceptMapHistorySnapshot();
  conceptMapHistory = snapshot ? [snapshot] : [];
  conceptMapHistoryIndex = conceptMapHistory.length - 1;
}

function recordConceptMapHistory() {
  const snapshot = conceptMapHistorySnapshot();
  if (!snapshot || conceptMapHistory[conceptMapHistoryIndex] === snapshot) return;
  conceptMapHistory = conceptMapHistory.slice(0, conceptMapHistoryIndex + 1);
  conceptMapHistory.push(snapshot);
  if (conceptMapHistory.length > CONCEPT_MAP_HISTORY_LIMIT) conceptMapHistory.shift();
  conceptMapHistoryIndex = conceptMapHistory.length - 1;
}

function applyConceptMapHistory(index) {
  if (!conceptState.current || index < 0 || index >= conceptMapHistory.length || index === conceptMapHistoryIndex) return false;
  const state = JSON.parse(conceptMapHistory[index]);
  conceptMapHistoryIndex = index;
  Object.assign(conceptState.current, state);
  conceptMapMultiSelection.clear(); conceptState.selection = null; conceptState.connectSource = '';
  $('#conceptMapTitle').value = conceptState.current.title;
  $('#conceptMapFocus').value = conceptState.current.focus_question || '';
  renderConceptMap(); scheduleConceptMapSave({recordHistory:false});
  return true;
}

function undoConceptMap() { return applyConceptMapHistory(conceptMapHistoryIndex - 1); }
function redoConceptMap() { return applyConceptMapHistory(conceptMapHistoryIndex + 1); }

function selectedConceptNodeIds() {
  if (conceptState.selection?.type !== 'node') return [];
  const ids = conceptMapMultiSelection.size > 1 ? [...conceptMapMultiSelection] : [conceptState.selection.id];
  return ids.filter(id => conceptNode(id));
}

function copyConceptMapSelection() {
  const ids = selectedConceptNodeIds();
  if (!ids.length) return false;
  const selected = new Set(ids);
  conceptMapClipboard = {
    nodes:conceptState.current.nodes.filter(node => selected.has(node.id)).map(node => structuredClone(node)),
    edges:conceptState.current.edges.filter(edge => selected.has(edge.from) && selected.has(edge.to)).map(edge => structuredClone(edge))
  };
  return true;
}

function pasteConceptMapSelection() {
  if (!conceptState.current || !conceptMapClipboard?.nodes.length) return false;
  const idMap = new Map(), pastedIds = [];
  conceptMapClipboard.nodes.forEach(source => {
    const node = structuredClone(source), prefix = node.type === 'linking_phrase' ? 'link' : 'node';
    node.id = nextConceptElementId(prefix, conceptState.current.nodes); idMap.set(source.id, node.id); pastedIds.push(node.id);
    node.x = Math.max(0, Math.min(CONCEPT_MAP_WIDTH - node.width, node.x + 32));
    node.y = Math.max(0, Math.min(CONCEPT_MAP_HEIGHT - node.height, node.y + 32));
    conceptState.current.nodes.push(node);
  });
  conceptMapClipboard.edges.forEach(source => {
    if (!idMap.has(source.from) || !idMap.has(source.to)) return;
    const edge = structuredClone(source); edge.id = nextConceptElementId('edge', conceptState.current.edges); edge.from = idMap.get(source.from); edge.to = idMap.get(source.to);
    conceptState.current.edges.push(edge);
  });
  conceptMapMultiSelection = new Set(pastedIds);
  conceptState.selection = {type:'node', id:pastedIds[0]};
  renderConceptMap(); scheduleConceptMapSave();
  return true;
}

function nudgeConceptMapSelection(dx, dy) {
  const ids = selectedConceptNodeIds();
  if (!ids.length) return false;
  const selected = new Set(ids), nodes = ids.map(conceptNode).filter(node => node && !node.position_locked);
  if (!nodes.length) return true;
  const minX = Math.min(...nodes.map(node => node.x)), minY = Math.min(...nodes.map(node => node.y));
  const maxX = Math.max(...nodes.map(node => node.x + node.width)), maxY = Math.max(...nodes.map(node => node.y + node.height));
  const moveX = Math.max(-minX, Math.min(CONCEPT_MAP_WIDTH - maxX, dx)), moveY = Math.max(-minY, Math.min(CONCEPT_MAP_HEIGHT - maxY, dy));
  nodes.forEach(node => { node.x += moveX; node.y += moveY; });
  nodes.filter(node => node.type === 'concept').forEach(node => recenterLinkingPhrasesForConcept(node.id, selected));
  renderConceptMap(); scheduleConceptMapSave();
  return true;
}

function conceptMapDraftKey(id) {
  return `workbench-concept-map-draft:${window.workbenchDataDir || ''}:${id}`;
}

function conceptMapPortable() {
  const {revision, expected_revision, ...canvas} = conceptState.current;
  return canvas;
}

function readConceptMapDraft(id) {
  try {
    const value = JSON.parse(localStorage.getItem(conceptMapDraftKey(id)) || 'null');
    return value?.schema === 1 && value.canvas?.id === id && Array.isArray(value.canvas.nodes) && Array.isArray(value.canvas.edges) ? value : null;
  } catch { return null; }
}

function clearConceptMapDraft(id) {
  try { localStorage.removeItem(conceptMapDraftKey(id)); }
  catch { notify('未能清除概念图本地草稿', '磁盘内容已保存；下次恢复前请检查版本', true); }
}

function persistConceptMapDraft() {
  if (!conceptState.current || conceptMapSavedRevision >= conceptMapRevision) return;
  try {
    localStorage.setItem(conceptMapDraftKey(conceptState.current.id), JSON.stringify({schema:1, base:conceptState.current.revision, canvas:conceptMapPortable()}));
  } catch {
    $('#conceptMapSaveState').textContent = '本地草稿保存失败，请导出 JSON';
    notify('概念图草稿保存失败', '当前画布仍在页面中，请导出 JSON 后再离开', true);
  }
}

function showConceptMapConflict() {
  deniedConceptSave = null;
  conceptMapSavePaused = false;
  showConceptSaveActions(false);
  conceptMapConflict = true;
  if (conceptMapSavedRevision >= conceptMapRevision) conceptMapRevision += 1;
  clearTimeout(conceptState.saveTimer);
  $('#conceptMapSaveState').textContent = '磁盘版本已变化，当前画布未覆盖';
  $('#conceptMapResolveConflict').hidden = false;
  persistConceptMapDraft();
}

async function resolveConceptMapConflict() {
  if (!conceptState.current || conceptMapSavePromise) return;
  const id = conceptState.current.id;
  const choice = await appPrompt({title:'处理概念图版本冲突', message:'当前画布和撤销记录仍保留。可先从更多操作导出当前 JSON。', input:{label:'选择处理方式', readOnly:true, choices:[{value:'disk', label:'读取磁盘版（当前画布可撤销恢复）'}, {value:'local', label:'用当前画布覆盖最新磁盘版'}, {value:'edit', label:'继续编辑，暂不保存'}]}});
  if (conceptState.current?.id !== id || !['disk', 'local'].includes(choice)) return;
  try {
    const disk = await api(`/concept-maps/${encodeURIComponent(id)}`);
    if (conceptState.current?.id !== id) return;
    if (choice === 'local' && !await appConfirm({title:'覆盖最新磁盘版？', message:`将用当前完整画布替换“${disk.title}”。`, detail:'磁盘版先进入历史；确认期间再变化仍会拒绝覆盖。', confirmText:'确认覆盖', danger:true})) return;
    if (conceptState.current?.id !== id) return;
    if (choice === 'disk') {
      recordConceptMapHistory();
      conceptState.current = disk;
      recordConceptMapHistory();
      conceptMapRevision += 1; conceptMapSavedRevision = conceptMapRevision;
      $('#conceptMapTitle').value = disk.title; $('#conceptMapFocus').value = disk.focus_question || '';
      renderConceptMap(); clearConceptMapDraft(id);
    } else {
      conceptState.current.revision = disk.revision;
    }
    conceptMapConflict = false; $('#conceptMapResolveConflict').hidden = true;
    $('#conceptMapSaveState').textContent = '已读取磁盘版';
    if (choice === 'local') await saveConceptMap();
  } catch (error) { notify('概念图冲突尚未解决', error.message, true); }
}

async function restoreConceptMapVersion() {
  if (!conceptState.current || !await flushConceptMapSave()) return;
  const id = conceptState.current.id;
  try {
    const versions = await api(`/concept-maps/${encodeURIComponent(id)}/history`);
    if (conceptState.current?.id !== id) return;
    const available = versions.filter(item => item.available);
    if (!available.length) { notify('没有可恢复的历史', versions.length ? '未知或损坏的历史文件已保留' : '首次修改后会保存原图快照'); return; }
    const version = await appPrompt({title:'概念图历史', message:'恢复会先保存当前磁盘图到历史。', input:{label:'选择历史版本', readOnly:true, choices:available.map(item => ({value:item.version, label:`${item.version} · ${item.title}`}))}});
    if (!version || conceptState.current?.id !== id) return;
    const snapshot = await api(`/concept-maps/${encodeURIComponent(id)}/history/${encodeURIComponent(version)}`);
    if (conceptState.current?.id !== id) return;
    // Restore through the same conditional domain write as ordinary canvas saves.
    if (!await appConfirm({title:`恢复历史：${snapshot.title}？`, message:`${snapshot.nodes.length} 个节点，${snapshot.edges.length} 条关系。`, detail:'恢复后可通过撤销回到当前画布；磁盘并发修改仍会阻止恢复。', confirmText:'恢复此版本'})) return;
    if (conceptState.current?.id !== id) return;
    const restoringRevision = conceptMapRevision;
    conceptMapRestoring = true;
    const saved = await api(`/concept-maps/${encodeURIComponent(id)}/history/${encodeURIComponent(version)}/restore`, {method:'POST', body:JSON.stringify({expected_revision:conceptState.current.revision})});
    if (conceptState.current?.id !== id) return;
    if (conceptMapRevision !== restoringRevision) {
      conceptState.current.revision = saved.revision;
      persistConceptMapDraft();
      $('#conceptMapSaveState').textContent = '历史已恢复，正在保存继续输入的画布';
      return;
    }
    recordConceptMapHistory(); conceptState.current = saved; recordConceptMapHistory();
    conceptMapRevision += 1; conceptMapSavedRevision = conceptMapRevision;
    $('#conceptMapTitle').value = saved.title; $('#conceptMapFocus').value = saved.focus_question || ''; renderConceptMap();
    clearConceptMapDraft(id); $('#conceptMapSaveState').textContent = '已恢复历史';
  } catch (error) {
    if (error.status === 409) showConceptMapConflict();
    notify('恢复历史失败', error.message, true);
  } finally {
    conceptMapRestoring = false;
    if (conceptState.current?.id === id && !conceptMapConflict && conceptMapRevision > conceptMapSavedRevision) {
      clearTimeout(conceptState.saveTimer); conceptState.saveTimer = setTimeout(saveConceptMap, 80);
    }
  }
}

function scheduleConceptMapSave({recordHistory = true} = {}) {
  if (!conceptState.current) return;
  if (recordHistory) recordConceptMapHistory();
  conceptMapRevision += 1;
  if (conceptMapSavePromise || conceptMapSavePaused || conceptMapConflict || conceptMapRestoring) {
    persistConceptMapDraft();
    return;
  }
  clearTimeout(conceptState.saveTimer);
  $('#conceptMapSaveState').textContent = '有未保存修改'; $('#conceptMapSaveState').classList.add('saving');
  persistConceptMapDraft();
  conceptState.saveTimer = setTimeout(saveConceptMap, 650);
}

function showConceptSaveActions(visible, detail = '') {
  $('#conceptMapRetrySave').hidden = !visible;
  $('#conceptMapExportUnsaved').hidden = !visible;
  const details = $('#conceptMapSaveDetails');
  details.hidden = !visible;
  if (!visible) details.open = false;
  $('span', details).textContent = detail;
  $('#conceptMapSaveState').title = detail;
}

async function saveConceptMap() {
  if (!conceptState.current || conceptMapConflict || conceptMapRestoring || conceptMapSavePaused) return false;
  if (conceptMapSavePromise) return conceptMapSavePromise;
  clearTimeout(conceptState.saveTimer);
  const mapId = conceptState.current.id, url = `/concept-maps/${encodeURIComponent(mapId)}`;
  const status = $('#conceptMapSaveState');
  conceptState.saving = true; $('#conceptMapResolveConflict').disabled = true;
  showConceptSaveActions(false);
  conceptMapSavePromise = (async () => {
    let succeeded = false, retries = 0;
    try {
      while (conceptState.current?.id === mapId) {
        conceptState.current.title = $('#conceptMapTitle').value.trim() || conceptState.current.title;
        conceptState.current.focus_question = $('#conceptMapFocus').value.trim();
        let savingRevision = conceptMapRevision;
        let lockedIds = conceptState.current.nodes.filter(node => node.position_locked).map(node => node.id);
        let painted = conceptState.current.edges.filter(edge => edge.route_colors).map(edge => [edge.id, edge.route_colors.join(',')]);
        const payload = JSON.stringify({...conceptMapPortable(), expected_revision:conceptState.current.revision});
        let saved;
        status.textContent = '正在保存…';
        try {
          saved = await api(url, {method:'PATCH', body:payload});
        } catch (error) {
          if (error.status === 503 && error.payload?.code === 'concept_map_replace_denied') {
            deniedConceptSave = {attempted:error.payload.attempted_revision, savingRevision, lockedIds, painted};
            const detail = `${new Date().toLocaleTimeString()} · ${error.message} · 已重试 ${retries} 次`;
            if (retries === conceptSaveRetryDelays.length) {
              conceptMapSavePaused = true;
              showConceptSaveActions(true, detail);
              throw error;
            }
            status.title = detail;
            status.textContent = `文件暂时无法替换，正在重试（${retries + 1}/${conceptSaveRetryDelays.length}）…`;
            await new Promise(resolve => setTimeout(resolve, conceptSaveRetryDelays[retries++]));
            continue;
          }
          if (error.status !== 409 || !deniedConceptSave) throw error;
          saved = await api(url);
          if (saved.revision !== deniedConceptSave.attempted) throw error;
          ({savingRevision, lockedIds, painted} = deniedConceptSave);
        }
        if (conceptState.current?.id !== mapId) return false;
        deniedConceptSave = null;
        conceptState.current.revision = saved.revision;
        conceptState.current.updated = saved.updated;
        conceptState.current.version = saved.version;
        if (painted.length) {
          const colors = new Map(saved.edges.map(edge => [edge.id, edge.route_colors?.join(',')]));
          if (painted.some(([id, value]) => colors.get(id) !== value)) {
            persistConceptMapDraft();
            throw new Error('服务未保存链路颜色，请重启工作台服务后重试。');
          }
        }
        if (lockedIds.length) {
          const savedLocks = new Set(saved.nodes.filter(node => node.position_locked === true).map(node => node.id));
          if (lockedIds.some(id => !savedLocks.has(id))) {
            persistConceptMapDraft();
            throw new Error('服务未保存连接词的固定位置。请重新启动工作台服务，再保存当前画布。');
          }
        }
        conceptMapSavedRevision = Math.max(conceptMapSavedRevision, savingRevision);
        succeeded = true;
        showConceptSaveActions(false);
        return true;
      }
      return false;
    } catch (error) {
      if (conceptState.current?.id === mapId) {
        if (error.status === 409) showConceptMapConflict();
        else {
          status.textContent = '尚未保存';
          if (!conceptMapSavePaused) showConceptSaveActions(true, error.message);
          persistConceptMapDraft();
        }
        notify('概念图保存失败', error.message, true);
      }
      return false;
    } finally {
      conceptState.saving = false; $('#conceptMapResolveConflict').disabled = false;
      conceptMapSavePromise = null;
      if (conceptState.current?.id !== mapId) return;
      if (succeeded && conceptMapRevision > conceptMapSavedRevision) {
        persistConceptMapDraft();
        $('#conceptMapSaveState').textContent = '有未保存修改'; $('#conceptMapSaveState').classList.add('saving');
        clearTimeout(conceptState.saveTimer); conceptState.saveTimer = setTimeout(saveConceptMap, 80);
      } else if (succeeded) {
        clearConceptMapDraft(mapId);
        $('#conceptMapSaveState').textContent = '已自动保存'; $('#conceptMapSaveState').classList.remove('saving');
      }
    }
  })();
  return conceptMapSavePromise;
}

async function flushConceptMapSave() {
  if (conceptMapConflict || conceptMapRestoring) return false;
  clearTimeout(conceptState.saveTimer);
  while (conceptState.current && conceptMapSavedRevision < conceptMapRevision) {
    const succeeded = await saveConceptMap();
    if (!succeeded) return false;
  }
  return true;
}

function changeConceptMapZoom(nextZoom, anchorX = null, anchorY = null) {
  const shell = $('#conceptMapCanvasShell'), rect = shell.getBoundingClientRect(), viewport = conceptState.current.viewport;
  const zoom = Math.min(3, Math.max(.2, nextZoom)), px = anchorX ?? rect.left + rect.width / 2, py = anchorY ?? rect.top + rect.height / 2;
  const point = conceptMapPoint(px, py);
  // Fold any native scrolling into the viewport without moving the zoom anchor.
  viewport.x = px - rect.left - point.x * zoom; viewport.y = py - rect.top - point.y * zoom; viewport.zoom = zoom;
  shell.scrollLeft = 0; shell.scrollTop = 0;
  applyConceptMapViewport(); scheduleConceptMapSave();
}

function fitConceptMap() {
  if (!conceptState.current?.nodes.length) return;
  const shell = $('#conceptMapCanvasShell'), minX = Math.min(...conceptState.current.nodes.map(node => node.x)), minY = Math.min(...conceptState.current.nodes.map(node => node.y));
  const maxX = Math.max(...conceptState.current.nodes.map(node => node.x + node.width)), maxY = Math.max(...conceptState.current.nodes.map(node => node.y + node.height));
  const zoom = Math.min(1, Math.max(.25, Math.min((shell.clientWidth - 100) / Math.max(1, maxX - minX), (shell.clientHeight - 100) / Math.max(1, maxY - minY))));
  conceptState.current.viewport = {zoom, x:(shell.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom, y:(shell.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom};
  applyConceptMapViewport(); scheduleConceptMapSave();
}

function layoutConceptMap() {
  if (!conceptState.current?.nodes.length) return;
  const incoming = new Map(conceptState.current.nodes.map(node => [node.id, 0]));
  conceptState.current.edges.forEach(edge => incoming.set(edge.to, (incoming.get(edge.to) || 0) + 1));
  const depth = new Map(), queue = conceptState.current.nodes.filter(node => !incoming.get(node.id)).map(node => (depth.set(node.id, 0), node.id));
  if (!queue.length) { queue.push(conceptState.current.nodes[0].id); depth.set(queue[0], 0); }
  for (let i = 0; i < queue.length; i += 1) conceptState.current.edges.filter(edge => edge.from === queue[i]).forEach(edge => { if (!depth.has(edge.to)) { depth.set(edge.to, (depth.get(queue[i]) || 0) + 1); queue.push(edge.to); } });
  conceptState.current.nodes.forEach(node => { if (!depth.has(node.id)) depth.set(node.id, Math.max(0, ...depth.values()) + 1); });
  const columns = new Map(); conceptState.current.nodes.forEach(node => { const level = depth.get(node.id); if (!columns.has(level)) columns.set(level, []); columns.get(level).push(node); });
  [...columns.entries()].sort(([a], [b]) => a - b).forEach(([level, nodes]) => nodes.forEach((node, index) => { if (node.position_locked) return; node.x = 180 + level * 205; node.y = 150 + index * 90; }));
  recenterAllLinkingPhrases();
  renderConceptMap(); fitConceptMap(); scheduleConceptMapSave();
}

function exportConceptMapPng() {
  if (!conceptState.current?.nodes.length) return;
  let minX = Math.min(...conceptState.current.nodes.map(node => node.x)) - 60, minY = Math.min(...conceptState.current.nodes.map(node => node.y)) - 60;
  let maxX = Math.max(...conceptState.current.nodes.map(node => node.x + node.width)) + 60, maxY = Math.max(...conceptState.current.nodes.map(node => node.y + node.height)) + 60;
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
  context.font = '400 11px Microsoft YaHei';
  conceptState.current.edges.forEach(edge => {
    const data = conceptMapPath(edge); if (!data || !edge.label) return;
    const lines = edge.label.split('\n'), halfWidth = Math.max(...lines.map(line => context.measureText(line).width)) / 2;
    minX = Math.min(minX, data.mid.x - halfWidth - 60); maxX = Math.max(maxX, data.mid.x + halfWidth + 60);
    minY = Math.min(minY, data.mid.y - 60); maxY = Math.max(maxY, data.mid.y + lines.length * 14 + 60);
  });
  const width = maxX - minX, height = maxY - minY, scale = Math.min(2, 5000 / Math.max(width, height));
  canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
  context.scale(scale, scale); context.translate(-minX, -minY); context.fillStyle = '#eef0f2'; context.fillRect(minX, minY, width, height);
  context.textAlign = 'center'; context.textBaseline = 'middle';
  const drawArrow = (point, angle, color) => { context.beginPath(); context.moveTo(point.x, point.y); context.lineTo(point.x - 8 * Math.cos(angle - .45), point.y - 8 * Math.sin(angle - .45)); context.lineTo(point.x - 8 * Math.cos(angle + .45), point.y - 8 * Math.sin(angle + .45)); context.closePath(); context.fillStyle = color; context.fill(); };
  conceptState.current.edges.forEach(edge => {
    const data = conceptMapPath(edge); if (!data) return;
    const arrows = conceptEdgeArrowEnds(edge), angle = Math.atan2(data.end.y - data.start.y, data.end.x - data.start.x);
    for (const lane of conceptEdgeLanes(edge, data)) {
      context.save(); context.translate(lane.x, lane.y);
      context.strokeStyle = lane.color; context.lineWidth = 1.35; context.setLineDash(edge.dashed ? [6, 5] : []);
      context.stroke(new Path2D(data.d)); context.setLineDash([]);
      if (arrows.from) drawArrow(data.start, angle + Math.PI, lane.color);
      if (arrows.to) drawArrow(data.end, angle, lane.color);
      context.restore();
    }
    if (edge.label) {
      context.font = '400 11px Microsoft YaHei'; context.fillStyle = '#44505e'; context.strokeStyle = '#eef0f2'; context.lineWidth = 4;
      edge.label.split('\n').forEach((line, index) => { context.strokeText(line, data.mid.x, data.mid.y - 7 + index * 14); context.fillText(line, data.mid.x, data.mid.y - 7 + index * 14); });
    }
  });
  conceptState.current.nodes.forEach(node => { if (node.type !== 'linking_phrase') { context.fillStyle = node.color; context.strokeStyle = node.border_color || '#9eb4c7'; context.lineWidth = 1; context.beginPath(); const radius = node.shape === 'rectangle' ? 2 : node.shape === 'pill' ? node.height / 2 : node.shape === 'ellipse' ? Math.min(node.width, node.height) / 2 : 4; context.roundRect(node.x, node.y, node.width, node.height, radius); context.fill(); context.stroke(); } else { context.fillStyle = '#eef0f2'; context.fillRect(node.x, node.y, node.width, node.height); } context.fillStyle = node.text_color || '#213044'; context.font = `${node.font_weight || 400} ${node.font_size || 13}px Microsoft YaHei`; context.fillText(node.text.slice(0, 40), node.x + node.width / 2, node.y + node.height / 2, node.width - (node.type === 'linking_phrase' ? 4 : 16)); });
  const link = document.createElement('a'); link.download = `${conceptState.current.id}-${conceptState.current.title.replace(/[\\/:*?"<>|]/g, '-')}.png`; link.href = canvas.toDataURL('image/png'); link.click(); notify('概念图已导出', link.download);
}

function exportConceptMapJson() {
  const blob = new Blob([JSON.stringify(conceptMapPortable(), null, 2)], {type:'application/json'}), link = document.createElement('a');
  link.download = `${conceptState.current.id}.concept-map.json`; link.href = URL.createObjectURL(blob); link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function closeConceptMapMenus() {
  $$('.concept-map-menu').forEach(menu => menu.remove());
  $$('[data-concept-map-card-more]').forEach(item => item.setAttribute('aria-expanded', 'false'));
}

function showConceptMapMenu(button) {
  closeConceptMapMenus();
  const rect = button.getBoundingClientRect(), menu = document.createElement('div'); menu.className = 'concept-map-menu'; menu.style.top = `${rect.bottom + 5}px`; menu.style.right = `${innerWidth - rect.right}px`;
  menu.innerHTML = '<button type="button" data-start-route>链路上色</button><button type="button" data-concept-history>查看历史</button><button type="button" data-export-concept-json>导出原始 JSON</button><button type="button" class="danger" data-delete-concept-map>删除这张概念图</button>'; document.body.appendChild(menu);
}

function showConceptMapCardMenu(button, mapId) {
  closeConceptMapMenus();
  $$('[data-concept-map-card-more]').forEach(item => item.setAttribute('aria-expanded', 'false')); button.setAttribute('aria-expanded', 'true');
  const item = conceptState.maps.find(map => map.id === mapId); if (!item) return;
  const rect = button.getBoundingClientRect(), menu = document.createElement('div'); menu.className = 'concept-map-menu concept-map-card-menu';
  menu.style.top = `${rect.bottom + 5}px`; menu.style.left = `${Math.max(8, Math.min(innerWidth - 218, rect.right - 210))}px`;
  const card = {...item, kind:'concept'};
  menu.innerHTML = `<button type="button" data-open-concept-map="${escapeHtml(mapId)}">打开概念图</button>
    <button type="button" data-concept-card-menu-categories="${escapeHtml(mapId)}">所属分类</button>
    <div class="concept-map-menu-field"><label>所属项目${gallery.projectSelect(card)}</label></div>
    <button type="button" class="danger" data-delete-concept-card="${escapeHtml(mapId)}">删除概念图</button>`;
  $('[data-project]', menu).addEventListener('change', event => {
    const project_id = event.target.value || null;
    if (project_id === (card.project_id || null)) return;
    closeConceptMapMenus();
    gallery.changeCard(card, {project_id});
  });
  const detail = document.createElement('p');
  detail.textContent = [item.focus_question, `${item.node_count || 0} 个概念 · ${item.relation_count ?? item.edge_count ?? 0} 个连接词`].filter(Boolean).join(' · ');
  menu.prepend(detail);
  document.body.appendChild(menu);
  const menuRect = menu.getBoundingClientRect(); if (menuRect.bottom > innerHeight - 8) menu.style.top = `${Math.max(8, rect.top - menuRect.height - 5)}px`;
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeConceptMapMenus();
    button.focus({preventScroll:true});
  });
  $('button', menu).focus({preventScroll:true});
}

function showConceptMapCategorySubmenu(trigger, mapId) {
  const conceptMapCategories = gallery.categories();
  $('.concept-map-card-submenu')?.remove();
  $('.concept-map-card-menu [data-concept-card-menu-categories]')?.classList.remove('submenu-open');
  const item = conceptState.maps.find(map => map.id === mapId), parent = trigger.closest('.concept-map-card-menu');
  if (!item || !parent) return;
  trigger.classList.add('submenu-open');
  const category = item.category || '未分类', submenu = document.createElement('div');
  submenu.className = 'concept-map-menu concept-map-card-submenu';
  submenu.innerHTML = `<div class="concept-map-menu-label">选择分类</div>${conceptMapCategories.map(name => `<button type="button" data-set-concept-map-category="${escapeHtml(mapId)}" data-category="${escapeHtml(name)}" ${name === category ? 'disabled' : ''}>${escapeHtml(name)}${name === category ? '<span class="menu-tail">当前</span>' : ''}</button>`).join('')}`;
  document.body.appendChild(submenu);
  const parentRect = parent.getBoundingClientRect(), submenuRect = submenu.getBoundingClientRect(), gap = 7;
  const right = parentRect.right + gap;
  const left = right + submenuRect.width <= innerWidth - 8 ? right : Math.max(8, parentRect.left - submenuRect.width - gap);
  const top = Math.max(8, Math.min(parentRect.top, innerHeight - submenuRect.height - 8));
  submenu.style.left = `${left}px`; submenu.style.top = `${top}px`;
  submenu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    submenu.remove();
    trigger.classList.remove('submenu-open');
    trigger.focus({preventScroll:true});
  });
  submenu.tabIndex = -1;
  ($('button:enabled', submenu) || submenu).focus({preventScroll:true});
}

const conceptMapCanvasShell = document.querySelector('#conceptMapCanvasShell');
conceptMapCanvasShell.addEventListener('pointerdown', event => {
  if (!route) return;
  if (event.target.closest('#conceptRoutePanel')) { event.stopPropagation(); return; }
  const node = event.target.closest('[data-concept-node]');
  if (event.button !== 0 || event.target.closest('.concept-map-zoom,.concept-map-minimap')) return;
  if (event.shiftKey) {
    event.stopImmediatePropagation();
    beginConceptMapMarquee(event);
  } else if (node) {
    event.preventDefault(); event.stopPropagation();
    toggleRouteNode(node.dataset.conceptNode);
  }
}, true);
conceptMapCanvasShell.addEventListener('dblclick', event => {
  if (route) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);

function beginConceptMapMarquee(event) {
  event.preventDefault();
  const shellRect = conceptMapCanvasShell.getBoundingClientRect(), start = {x:event.clientX, y:event.clientY};
  const gesture = {pointerId:event.pointerId, moved:false, finished:false};
  const marquee = document.createElement('div'); marquee.className = 'concept-map-marquee'; conceptMapCanvasShell.appendChild(marquee);
  const routeOwner = route;
  const initialNodes = routeOwner && new Set(route.nodes), initialExcluded = routeOwner && new Set(route.excluded);
  const startNode = event.target.closest('[data-concept-node]')?.dataset.conceptNode;
  if (!routeOwner) { conceptMapMultiSelection.clear(); conceptState.selection = null; updateConceptMapSelectionUi(); }
  conceptMapCanvasShell.classList.add('marquee-selecting'); conceptMapCanvasShell.setPointerCapture(event.pointerId);
  const move = moveEvent => {
    if (moveEvent.pointerId !== gesture.pointerId || gesture.finished) return;
    const left = Math.max(shellRect.left, Math.min(start.x, moveEvent.clientX));
    const top = Math.max(shellRect.top, Math.min(start.y, moveEvent.clientY));
    const right = Math.min(shellRect.right, Math.max(start.x, moveEvent.clientX));
    const bottom = Math.min(shellRect.bottom, Math.max(start.y, moveEvent.clientY));
    if (!gesture.moved && Math.abs(moveEvent.clientX - start.x) + Math.abs(moveEvent.clientY - start.y) > 3) gesture.moved = true;
    marquee.style.left = `${left - shellRect.left}px`; marquee.style.top = `${top - shellRect.top}px`;
    marquee.style.width = `${Math.max(0, right - left)}px`; marquee.style.height = `${Math.max(0, bottom - top)}px`;
    const hits = $$('[data-concept-node]', $('#conceptMapNodes')).filter(item => {
      const rect = item.getBoundingClientRect();
      return rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom;
    }).map(item => item.dataset.conceptNode);
    if (routeOwner) {
      route.nodes = new Set([...initialNodes, ...hits]);
      route.excluded = new Set(initialExcluded);
      hits.forEach(id => route.excluded.delete(id));
      refreshRoute(); return;
    }
    conceptMapMultiSelection = new Set(hits);
    conceptState.selection = hits.length ? {type:'node', id:hits[0]} : null;
    updateConceptMapSelectionUi();
  };
  const finish = finishEvent => {
    if (finishEvent.pointerId !== gesture.pointerId || gesture.finished) return;
    gesture.finished = true; marquee.remove(); conceptMapCanvasShell.classList.remove('marquee-selecting');
    conceptMapCanvasShell.removeEventListener('pointermove', move); conceptMapCanvasShell.removeEventListener('pointerup', finish); conceptMapCanvasShell.removeEventListener('pointercancel', finish);
    conceptMapCanvasShell.removeEventListener('lostpointercapture', finish);
    if (routeOwner) {
      routeOwner.cancelMarquee = null;
      if (finishEvent.type !== 'pointerup' || !gesture.moved) {
        routeOwner.nodes = initialNodes; routeOwner.excluded = initialExcluded;
        if (finishEvent.type === 'pointerup' && startNode) toggleRouteNode(startNode);
        else refreshRoute();
      }
      return;
    }
    if (conceptMapMultiSelection.size < 2) conceptMapMultiSelection.clear();
    if (!gesture.moved) conceptState.selection = null;
    updateConceptMapSelectionUi();
  };
  if (routeOwner) {
    routeOwner.cancelMarquee = () => finish({pointerId:event.pointerId, type:'pointercancel'});
  }
  conceptMapCanvasShell.addEventListener('lostpointercapture', finish);
  conceptMapCanvasShell.addEventListener('pointermove', move); conceptMapCanvasShell.addEventListener('pointerup', finish, {once:true}); conceptMapCanvasShell.addEventListener('pointercancel', finish, {once:true});
}

conceptMapCanvasShell.addEventListener('pointerdown', event => {
  if (!conceptState.current) return;
  const interactive = event.target.closest('[data-concept-node],[data-concept-edge],[data-concept-edge-label],.concept-edge-toolbar,.concept-map-zoom,.concept-map-minimap');
  if (!interactive && event.button === 0 && event.shiftKey && !conceptMapSpacePressed) { beginConceptMapMarquee(event); return; }
  const spacePan = conceptMapSpacePressed && event.button === 0, middlePan = event.button === 1, blankPan = !interactive && event.button === 0;
  const wantsPan = spacePan || middlePan || blankPan;
  if (!wantsPan || (interactive && !spacePan && !middlePan)) return;
  if (!interactive) { conceptMapMultiSelection.clear(); conceptState.selection = null; updateConceptMapSelectionUi(); }
  if (spacePan || middlePan) event.preventDefault();
  const viewport = conceptState.current.viewport, start = {x:event.clientX, y:event.clientY, vx:viewport.x, vy:viewport.y};
  const gesture = {pointerId:event.pointerId, moved:false, finished:false};
  conceptMapCanvasShell.setPointerCapture(event.pointerId);
  const move = moveEvent => {
    if (moveEvent.pointerId !== gesture.pointerId || gesture.finished) return;
    const dx = moveEvent.clientX - start.x, dy = moveEvent.clientY - start.y;
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) > 3) { gesture.moved = true; conceptMapCanvasShell.classList.add('panning'); scheduleConceptMapSave(); }
    if (!gesture.moved) return;
    moveEvent.preventDefault(); viewport.x = start.vx + dx; viewport.y = start.vy + dy; applyConceptMapViewport();
  };
  const finish = finishEvent => {
    if (finishEvent.pointerId !== gesture.pointerId || gesture.finished) return;
    gesture.finished = true; conceptMapCanvasShell.classList.remove('panning');
    conceptMapCanvasShell.removeEventListener('pointermove', move); conceptMapCanvasShell.removeEventListener('pointerup', finish); conceptMapCanvasShell.removeEventListener('pointercancel', finish);
    if (gesture.moved) scheduleConceptMapSave();
  };
  conceptMapCanvasShell.addEventListener('pointermove', move); conceptMapCanvasShell.addEventListener('pointerup', finish, {once:true}); conceptMapCanvasShell.addEventListener('pointercancel', finish, {once:true});
});
conceptMapCanvasShell.addEventListener('dblclick', event => { if (!event.target.closest('[data-concept-node],[data-concept-edge],[data-concept-edge-label],.concept-edge-toolbar,.concept-map-minimap')) { const point = conceptMapPoint(event.clientX, event.clientY); addConceptNodeAt(point.x, point.y); } });
conceptMapCanvasShell.addEventListener('wheel', event => { if (!conceptState.current) return; event.preventDefault(); changeConceptMapZoom(conceptState.current.viewport.zoom * (event.deltaY > 0 ? .9 : 1.1), event.clientX, event.clientY); }, {passive:false});

document.addEventListener('pointerdown', event => {
  if (event.target.closest?.('[data-concept-readonly]')) return;
  const edgeGroup = event.target.closest('[data-concept-edge]');
  if (route && edgeGroup) return;
  if (edgeGroup && conceptState.current) { event.stopPropagation(); conceptMapMultiSelection.clear(); conceptState.selection = {type:'edge', id:edgeGroup.dataset.conceptEdge}; updateConceptMapSelectionUi(); showConceptEdgeToolbar(edgeGroup.dataset.conceptEdge, event.clientX, event.clientY); }
  if (!event.target.closest('.concept-map-menu,#conceptMapMore,.concept-map-card-more')) closeConceptMapMenus();
});

document.addEventListener('input', event => {
  if (event.target.closest?.('[data-concept-readonly]')) return;
  if (!conceptState.current) return;
  if (route && event.target.id === 'conceptRouteColor') { refreshRoute(); return; }
  if (event.target.id === 'conceptMapTitle') { conceptState.current.title = event.target.value; scheduleConceptMapSave(); return; }
  if (event.target.id === 'conceptMapFocus') { conceptState.current.focus_question = event.target.value; scheduleConceptMapSave(); return; }
});

document.addEventListener('click', async event => {
  if (event.target.closest?.('[data-concept-readonly]')) return;
  if (event.target.closest('#conceptRouteStart,[data-start-route]')) { closeConceptMapMenus(); beginRoute(); return; }
  if (route && event.target.closest('#conceptRoutePanel')) {
    const action = event.target.closest('[data-route-action]')?.dataset.routeAction;
    if (action === 'cancel') endRoute();
    if (action === 'clear') { route.nodes.clear(); route.excluded.clear(); refreshRoute(); }
    if (action === 'apply' || action === 'remove') changeRouteColor(action === 'remove');
    return;
  }
  if (route && event.target.closest('.concept-map-tools, #conceptMapResolveConflict')) endRoute();
  const edgeArrow = event.target.closest('[data-concept-edge-arrow]');
  if (edgeArrow) { setConceptEdgeArrowType(edgeArrow.dataset.edgeId, edgeArrow.dataset.conceptEdgeArrow); return; }
  const cardMore = event.target.closest('[data-concept-map-card-more]');
  if (cardMore) { showConceptMapCardMenu(cardMore, cardMore.dataset.conceptMapCardMore); return; }
  const cardCategories = event.target.closest('[data-concept-card-menu-categories]');
  if (cardCategories) { showConceptMapCategorySubmenu(cardCategories, cardCategories.dataset.conceptCardMenuCategories); return; }
  const setCardCategory = event.target.closest('[data-set-concept-map-category]');
  if (setCardCategory) {
    const item = conceptState.maps.find(map => map.id === setCardCategory.dataset.setConceptMapCategory);
    if (item) await gallery.changeCard({...item, kind:'concept'}, {category:setCardCategory.dataset.category});
    closeConceptMapMenus();
    return;
  }
  const deleteCard = event.target.closest('[data-delete-concept-card]');
  if (deleteCard) {
    const item = conceptState.maps.find(map => map.id === deleteCard.dataset.deleteConceptCard);
    closeConceptMapMenus();
    if (item) await gallery.changeCard({...item, kind:'concept'});
    return;
  }
  const open = event.target.closest('[data-open-concept-map]');
  if (open) { closeConceptMapMenus(); await gallery.open('concept', open.dataset.openConceptMap); return; }
  if (event.target.closest('#closeConceptMap')) { if (await flushConceptMapSave()) await renderConceptMapLibrary(); return; }
  if (event.target.closest('#conceptMapRetrySave')) { conceptMapSavePaused = false; await saveConceptMap(); return; }
  if (event.target.closest('#conceptMapExportUnsaved')) { exportConceptMapJson(); return; }
  if (event.target.closest('#conceptMapResolveConflict')) { await resolveConceptMapConflict(); return; }
  if (event.target.closest('[data-concept-history]')) { closeConceptMapMenus(); await restoreConceptMapVersion(); return; }
  if (event.target.closest('#addConceptNode')) { const shell = $('#conceptMapCanvasShell'), rect = shell.getBoundingClientRect(), point = conceptMapPoint(rect.left + rect.width / 2, rect.top + rect.height / 2); addConceptNodeAt(point.x, point.y); return; }
  if (event.target.closest('#layoutConceptMap')) { layoutConceptMap(); return; }
  if (event.target.closest('#fitConceptMap,#conceptMapZoomValue')) { fitConceptMap(); return; }
  if (event.target.closest('#conceptMapMiniMap')) { fitConceptMap(); return; }
  if (event.target.closest('#conceptMapZoomIn')) { changeConceptMapZoom(conceptState.current.viewport.zoom * 1.15); return; }
  if (event.target.closest('#conceptMapZoomOut')) { changeConceptMapZoom(conceptState.current.viewport.zoom / 1.15); return; }
  if (event.target.closest('#exportConceptMap')) { exportConceptMapPng(); return; }
  if (event.target.closest('#conceptMapMore')) { showConceptMapMenu($('#conceptMapMore')); return; }
  if (event.target.closest('[data-export-concept-json]')) { exportConceptMapJson(); closeConceptMapMenus(); return; }
  if (event.target.closest('[data-delete-concept-map]') && conceptState.current) {
    const approved = await appConfirm({title:'删除这张概念图？', message:`“${conceptState.current.title}”将移入回收站。`, confirmText:'移入回收站', danger:true});
    if (approved && await flushConceptMapSave()) { await api(`/concept-maps/${encodeURIComponent(conceptState.current.id)}`, {method:'DELETE'}); closeConceptMapMenus(); notify('概念图已移入回收站'); await renderConceptMapLibrary(); }
  }
});

document.addEventListener('keydown', event => {
  if (event.target.closest?.('[data-concept-readonly]')) return;
  if (!conceptState.current || $('#conceptMapWorkspace').hidden || ($('#conceptMapPage') && !$('#conceptMapPage').classList.contains('active'))) return;
  if (route) {
    if (event.key === 'Escape') { event.preventDefault(); endRoute(); }
    return;
  }
  const editable = event.target.matches('input,textarea,select,[contenteditable="true"]'), modifier = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
  if (!editable && modifier && key === 'z') { event.preventDefault(); event.shiftKey ? redoConceptMap() : undoConceptMap(); return; }
  if (!editable && modifier && key === 'y') { event.preventDefault(); redoConceptMap(); return; }
  if (!editable && modifier && key === 'a') {
    event.preventDefault(); conceptMapMultiSelection = new Set(conceptState.current.nodes.map(node => node.id));
    conceptState.selection = conceptState.current.nodes[0] ? {type:'node', id:conceptState.current.nodes[0].id} : null; updateConceptMapSelectionUi(); return;
  }
  if (!editable && modifier && key === 'c' && copyConceptMapSelection()) { event.preventDefault(); return; }
  if (!editable && modifier && key === 'x' && copyConceptMapSelection()) { event.preventDefault(); deleteSelectedConceptElement(); return; }
  if (!editable && modifier && key === 'v' && pasteConceptMapSelection()) { event.preventDefault(); return; }
  if (!editable && modifier && key === 'd' && copyConceptMapSelection()) { event.preventDefault(); pasteConceptMapSelection(); return; }
  if (!editable && !modifier && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
    const distance = event.shiftKey ? 10 : 1, dx = event.key === 'ArrowLeft' ? -distance : event.key === 'ArrowRight' ? distance : 0, dy = event.key === 'ArrowUp' ? -distance : event.key === 'ArrowDown' ? distance : 0;
    if (nudgeConceptMapSelection(dx, dy)) event.preventDefault();
    return;
  }
  if (!editable && event.key === 'Escape') { conceptMapMultiSelection.clear(); conceptState.selection = null; conceptState.connectSource = ''; updateConceptMapSelectionUi(); return; }
  if (event.code === 'Space' && !editable && !event.target.closest('.concept-lock-toggle')) { conceptMapSpacePressed = true; conceptMapCanvasShell.classList.add('space-pan'); event.preventDefault(); }
  if ((event.key === 'Delete' || event.key === 'Backspace') && conceptState.selection && !editable) deleteSelectedConceptElement();
  if (modifier && event.key === 'Enter' && !editable) { event.preventDefault(); const shell = $('#conceptMapCanvasShell'), rect = shell.getBoundingClientRect(), point = conceptMapPoint(rect.left + rect.width / 2, rect.top + rect.height / 2); addConceptNodeAt(point.x, point.y); }
});

document.addEventListener('keyup', event => {
  if (event.target.closest?.('[data-concept-readonly]')) return; if (event.code === 'Space') { conceptMapSpacePressed = false; conceptMapCanvasShell.classList.remove('space-pan'); } });
window.addEventListener('blur', () => { conceptMapSpacePressed = false; conceptMapCanvasShell.classList.remove('space-pan'); });
document.addEventListener('paste', event => {
  if (event.target.closest?.('[data-concept-readonly]')) return;
  if (!conceptState.current || $('#conceptMapWorkspace').hidden || event.target.matches('input,textarea,[contenteditable="true"]')) return;
  if (route) return;
  const text = event.clipboardData?.getData('text/plain').trim(); if (!text) return; event.preventDefault();
  const shell = $('#conceptMapCanvasShell'), rect = shell.getBoundingClientRect(), point = conceptMapPoint(rect.left + rect.width / 2, rect.top + rect.height / 2); addConceptNodeAt(point.x, point.y, text.slice(0, 500));
});

window.addEventListener('beforeunload', event => {
  if (!conceptState.current || conceptMapSavedRevision >= conceptMapRevision) return;
  persistConceptMapDraft(); event.preventDefault(); event.returnValue = '';
});
window.addEventListener('pagehide', persistConceptMapDraft);

  async function leaveConceptMap() {
    if (!await flushConceptMapSave()) return false;
    endRoute();
    conceptMapOpenRequest += 1;
    gallery.suspend();
    return true;
  }

  return Object.freeze({
    leave:leaveConceptMap,
    flushSave:flushConceptMapSave,
    open:openConceptMap,
    renderLibrary:renderConceptMapLibrary,
    selectLibraryKind:gallery.selectKind,
    suspendGallery:gallery.suspend,
  });
}

const conceptMapModule = Object.freeze({create:createConceptMapFeature});
global.Workbench = global.Workbench || {};
global.Workbench.conceptMap = conceptMapModule;
if (typeof module !== 'undefined' && module.exports) module.exports = conceptMapModule;
})(typeof window !== 'undefined' ? window : globalThis);
