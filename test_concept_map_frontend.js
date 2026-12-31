const assert = require('node:assert/strict');

const listeners = [];
const canvasShell = {addEventListener:(type, listener) => listeners.push({target:'canvas', type, listener})};
global.window = {addEventListener:(type, listener) => listeners.push({target:'window', type, listener})};
global.document = {
  addEventListener:(type, listener) => listeners.push({target:'document', type, listener}),
  querySelector:selector => selector === '#conceptMapCanvasShell' ? canvasShell : null,
};
global.localStorage = {getItem:() => null, setItem:() => {}};

const conceptMap = require('./concept-map.js');

assert.equal(typeof conceptMap.create, 'function');
assert.throws(() => conceptMap.create({}), /DOM, API, dialogs, and app state/);

require('./js/features/drawing-gallery-model.js');
require('./js/features/mind-map-library.js');
require('./js/features/drawing-gallery-dialogs.js');
require('./js/features/drawing-gallery-preview.js');
require('./js/features/drawing-gallery.js');

const nodes = new Map();
function node(selector) {
  if (!nodes.has(selector)) nodes.set(selector, {
    hidden:false, innerHTML:'', dataset:{}, addEventListener() {}, querySelector:node, querySelectorAll:() => [], replaceChildren() {},
  });
  return nodes.get(selector);
}
const library = node('#conceptMapLibrary'), workspace = node('#conceptMapWorkspace');
library.hidden = true;
const appState = {
  serverData:{conceptMaps:[{id:'stale'}]},
  uiState:{conceptMapSearch:''},
  editorState:{currentConceptMap:{id:'stale'}, conceptMapSelection:{type:'node', id:'old'}, conceptMapConnectSource:'old', conceptMapSaving:false},
  draftState:{conceptMapSaveTimer:null},
};
const requests = [];
const feature = conceptMap.create({
  dom:{
    $:node,
    $$:() => [],
    escapeHtml:value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'),
  },
  api:{request:async path => {
    requests.push(path);
    if (path === '/concept-maps') return [{id:'CMAP-1', title:'显式依赖', focus_question:'', category:'未分类', updated:'2026-09-17', node_count:1, edge_count:0}];
    if (path === '/concept-map-categories') return ['未分类'];
    if (path === '/mind-maps') return [];
    if (path === '/mind-map-categories') return ['未分类'];
    if (path === '/projects') return [];
    throw new Error(`Unexpected request: ${path}`);
  }},
  dialogs:{notify:() => {}, confirm:async () => true, prompt:async () => ''},
  appState,
});

assert.deepEqual(Object.keys(feature).sort(), ['flushSave', 'leave', 'open', 'renderLibrary', 'selectLibraryKind', 'suspendGallery']);

(async () => {
  await feature.renderLibrary();
  assert.deepEqual(requests, ['/concept-maps', '/concept-map-categories', '/mind-maps', '/mind-map-categories', '/projects']);
  assert.equal(workspace.hidden, true);
  assert.equal(library.hidden, false);
  assert.equal(node('#newDrawing').disabled, false, node('#galleryError').innerHTML);
  assert.equal(node('#drawingCount').textContent, '1 张');
  assert.match(node('[data-gallery-results]').innerHTML, /显式依赖/);
  feature.selectLibraryKind('mind');
  assert.equal(node('#drawingCount').textContent, '0 张');
  feature.selectLibraryKind('');
  assert.equal(node('#drawingCount').textContent, '1 张');
  assert.deepEqual(appState.serverData.conceptMaps.map(item => item.id), ['CMAP-1']);
  assert.equal(appState.editorState.currentConceptMap, null);
  assert.equal(appState.editorState.conceptMapSelection, null);
  assert.ok(listeners.some(item => item.target === 'canvas' && item.type === 'pointerdown'));
  assert.ok(listeners.some(item => item.target === 'document' && item.type === 'click'));
  console.log('Concept map frontend dependency contract tests passed.');
})().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
