const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');
const {galleryControls} = require('./test_drawing_gallery_workflows');

const overlay = '#mindMapOverlay';
const control = action => `${overlay} [data-action=${action}]`;
const saved = `document.querySelector('${overlay} [data-role=status]').textContent === '已自动保存'`;
const conflicted = `!document.querySelector('${control('conflict')}').hidden`;
const draftKeys = "Object.keys(localStorage).filter(key => key.startsWith('workbench-mind-map-draft:3:'))";
const draft = `${draftKeys}.map(key => JSON.parse(localStorage[key]))`;
const titleIs = title => `document.querySelector('${overlay} [data-role=title]').textContent === ${JSON.stringify(title)}`;

async function click(client, selector) {
  await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

async function key(client, name, code, modifiers = 0) {
  for (const type of ['keyDown', 'keyUp']) {
    await client.call('Input.dispatchKeyEvent', {type, key:name, code:name, windowsVirtualKeyCode:code, modifiers});
  }
}

async function bootGallery(client) {
  await waitForPage(client, 'typeof apiAvailable !== "undefined" && apiAvailable');
  await client.evaluate('applicationFeature.start().then(() => true)');
  await click(client, '[data-page=concept_maps]');
  await waitForPage(client, "document.querySelector('#newDrawing:enabled')");
}

async function rename(client, rootId, title) {
  await client.evaluate(`document.querySelector(${JSON.stringify(`${overlay} [data-node="${rootId}"] .mind-map-label`)}).dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))`);
  await waitForPage(client, `document.activeElement.matches('${overlay} input, ${overlay} textarea')`);
  await client.evaluate('document.activeElement.select()');
  await client.call('Input.insertText', {text:title});
  await key(client, 'Enter', 13, 2);
}

async function chooseConflict(client, choice) {
  await click(client, control('conflict'));
  const selector = `[data-app-dialog-choice=${choice}]`;
  await waitForPage(client, `document.querySelector('#appDialog').open && document.querySelector('${selector}')`);
  await click(client, selector);
  if (choice === 'local') {
    await waitForPage(client, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '保存当前树到磁盘？'");
  }
}

async function watchWrites(client) {
  await client.evaluate(`(() => {
    const original = window.beforeWatchWrites ||= window.fetch.bind(window);
    window.mapWrites = [];
    window.fetch = async (url, options) => {
      const method = options?.method || 'GET';
      if (method === 'GET' || !String(url).startsWith('/api/mind-maps')) return original(url, options);
      const entry = {method, url, base:JSON.parse(options.body).expected_revision};
      window.mapWrites.push(entry);
      if (window.dropPatch && method === 'PATCH') {
        window.dropPatch = false;
        entry.status = 'offline';
        throw new TypeError('simulated offline PATCH');
      }
      const response = await original(url, options);
      entry.status = response.status;
      if (window.holdConflict && response.status === 409) {
        window.holdConflict = false;
        await new Promise(resolve => { window.releaseConflict = resolve; });
      }
      return response;
    };
  })()`);
}

async function reloadDraft(client, id, legacy = null) {
  await client.evaluate('window.reloadingMindMapTest = true');
  await client.call('Page.reload');
  await waitForPage(client, '!window.reloadingMindMapTest');
  await bootGallery(client);
  await watchWrites(client);
  if (legacy) {
    // Replace this fixture's sole reloaded copy to model an upgrade from a single-key client.
    const keys = await client.evaluate(`${draftKeys}.filter(key => key.endsWith(':${id}'))`);
    assert.equal(keys.length, 1);
    await client.evaluate(`localStorage.removeItem(${JSON.stringify(keys[0])});
      localStorage.setItem('workbench-mind-map-draft:' + window.workbenchDataDir + ':${id}', JSON.stringify(${JSON.stringify(legacy)}))`);
  }
  const selector = `[data-tree="${id}"] [data-action=open]`;
  await waitForPage(client, `document.querySelector('${selector}')`);
  await click(client, selector);
  await waitForPage(client, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '恢复思维导图草稿？'");
  await click(client, '#appDialogConfirm');
  if (legacy) {
    await waitForPage(client, `localStorage.getItem('workbench-mind-map-draft:' + window.workbenchDataDir + ':${id}') === null`);
    assert.equal(await client.evaluate(`${draft}.find(item => item.graph.id === '${id}').schema`), 3);
  }
}

async function createSample(origin, version) {
  const fixture = {
    creation_key:randomUUID().replaceAll('-', ''), kind:'mind_map', version, title:'原图', category:'未分类',
    root_id:'root', layout:'right', viewport:{x:300, y:300, zoom:1},
    nodes:[
      {id:'root', text:'原图', children:['a', 'b'], collapsed:false},
      {id:'a', text:'分支甲', children:[], collapsed:false, side:'right'},
      {id:'b', text:'分支乙', children:[], collapsed:false, side:'right', ...(version === 2 ? {summary:'原概要'} : {})},
    ],
    ...(version === 3 ? {boundaries:[{id:'frame', topics:['a', 'b']}]} : {}),
  };
  const response = await fetch(origin + '/api/mind-maps', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fixture),
  });
  assert.equal(response.status, 201, await response.clone().text());
  return response.json();
}

// S1: keep the format unchanged, so a version upgrade cannot hide an incorrect base.
async function sameVersionConflict({first, second, origin, read, data}, version) {
  const fixture = await createSample(origin, version);
  const {id, revision:original} = fixture;
  const resource = '/api/mind-maps/' + id;
  const open = client => client.evaluate(`mindMapFeature.open('${id}')`);
  const patch = (base, status) => ({method:'PATCH', url:resource, base, status});
  const disk = async () => ({
    graph:await read(resource), bytes:fs.readFileSync(path.join(data, 'mind-maps', id + '.json')),
    history:await read(resource + '/history'),
  });
  const currentDraft = `${draft}.find(item => item.graph.id === '${id}')`;
  for (const client of [first, second]) {
    await watchWrites(client);
    assert.equal(await open(client), true);
  }
  await rename(first, 'root', '窗口甲');
  await waitForPage(first, saved);
  const firstWrite = await disk();
  assert.equal(firstWrite.graph.title, '窗口甲');
  assert.equal(firstWrite.graph.version, version);
  assert.deepEqual(firstWrite.history.map(item => item.revision), [original]);
  assert.deepEqual(await first.evaluate('window.mapWrites'), [patch(original, 200)]);
  await rename(second, 'root', '窗口乙');
  await waitForPage(second, conflicted);
  assert.deepEqual(await second.evaluate('window.mapWrites'), [patch(original, 409)]);
  assert.equal(await second.evaluate(`${currentDraft}.base`), original);

  async function checkBlocked(title, base = original, writes = []) {
    // Cover the 650 ms debounce as well as explicit attempts to leave the editor.
    await second.evaluate('new Promise(resolve => setTimeout(resolve, 1250))');
    assert.deepEqual(await second.evaluate('window.mapWrites'), writes);
    assert.ok(await second.evaluate(`${conflicted} && ${titleIs(title)}`));
    await click(second, control('back'));
    assert.equal(await second.evaluate("setPage('home')"), false);
    assert.equal(await second.evaluate('mindMapFeature.flush()'), false);
    assert.ok(await second.evaluate(`!document.querySelector('${overlay}').hidden && currentPage === 'concept_maps'`));
    const local = await second.evaluate(currentDraft);
    assert.equal(local.base, base);
    assert.equal(local.conflict, true);
    assert.equal(local.graph.title, title);
    assert.deepEqual(await second.evaluate('window.mapWrites'), writes);
    assert.deepEqual(await disk(), firstWrite);
  }
  for (let round = 0; round < 2; round++) {
    await reloadDraft(second, id);
    await checkBlocked('窗口乙');
  }
  await chooseConflict(second, 'edit');
  await rename(second, 'root', '窗口乙继续编辑');
  await checkBlocked('窗口乙继续编辑');
  const r1 = firstWrite.graph.revision;
  if (version === 3) {
    // Emulate the old client persisting the disk revision on an unresolved draft.
    const {graph} = await second.evaluate(currentDraft);
    await reloadDraft(second, id, {schema:1, graph, base:r1, edit:null});
    await checkBlocked('窗口乙继续编辑', r1);
    await reloadDraft(second, id);
    await checkBlocked('窗口乙继续编辑', r1);
    await chooseConflict(second, 'disk');
    await waitForPage(second, titleIs('窗口甲'));
    assert.deepEqual(await disk(), firstWrite);
  } else {
    await chooseConflict(second, 'local');
    await second.evaluate('window.dropPatch = true');
    await click(second, '#appDialogConfirm');
    await checkBlocked('窗口乙继续编辑', original, [patch(r1, 'offline')]);
    await reloadDraft(second, id);
    await checkBlocked('窗口乙继续编辑');
    await chooseConflict(second, 'local');
    await rename(first, 'root', '窗口甲再次保存');
    await waitForPage(first, saved);
    const latest = await disk();
    assert.deepEqual(await first.evaluate('window.mapWrites'), [patch(original, 200), patch(r1, 200)]);
    await click(second, '#appDialogConfirm');
    await waitForPage(second, `window.mapWrites[0]?.status === 409 && ${conflicted}`);
    assert.deepEqual(await second.evaluate('window.mapWrites'), [patch(r1, 409)]);
    assert.deepEqual(await disk(), latest);
    await chooseConflict(second, 'local');
    await click(second, '#appDialogConfirm');
    await waitForPage(second, saved);
    assert.deepEqual(await second.evaluate('window.mapWrites'), [patch(r1, 409), patch(latest.graph.revision, 200)]);
    const final = await disk();
    assert.equal(final.graph.title, '窗口乙继续编辑');
    assert.equal(final.history.length, latest.history.length + 1);
    const snapshot = final.history.find(item => item.revision === latest.graph.revision);
    assert.ok(snapshot);
    assert.deepEqual(fs.readFileSync(path.join(data, 'history', id, snapshot.version + '.json')), latest.bytes);
  }
  assert.equal(await second.evaluate(currentDraft), undefined);
  assert.equal(await second.evaluate('mindMapFeature.close()'), true);
  assert.equal(await open(second), true);
  const title = version === 3 ? '窗口甲' : '窗口乙继续编辑';
  assert.ok(await second.evaluate(titleIs(title)));
  const reopened = await read(resource);
  assert.deepEqual(reopened.nodes, fixture.nodes.map(node => node.id === 'root' ? {...node, text:title} : node));
  assert.deepEqual(reopened.boundaries, fixture.boundaries);
  console.log(`S1 v${version}: two reloads and continued editing produced no writes, ${firstWrite.history.length} history entry unchanged.`);
}

async function previewHistory(client, version) {
  await click(client, `${overlay} details summary`);
  await click(client, control('history'));
  await waitForPage(client, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '思维导图历史'");
  await click(client, `[data-app-dialog-choice="${version}"]`);
  await waitForPage(client, "document.querySelector('#appDialog').open && document.querySelector('#appDialogConfirm').textContent === '恢复此版本'");
}

// S3: the restore may already be on disk while the canvas still shows the previous tree.
async function restoreInFlight(client, origin, read, data) {
  const target = await createSample(origin, 1);
  const resource = '/api/mind-maps/' + target.id, history = resource + '/history';
  async function externalEdit(graph, title) {
    const response = await fetch(origin + resource, {method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...graph, title, expected_revision:graph.revision, version:3,
        nodes:graph.nodes.map(node => node.id === graph.root_id ? {...node, text:title} : node),
        boundaries:[{id:'frame', topics:['a', 'b']}]}),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const before = await externalEdit(target, '恢复前');
  const beforeBytes = fs.readFileSync(path.join(data, 'mind-maps', target.id + '.json'));
  const [original] = await read(history);
  assert.equal(await client.evaluate(`mindMapFeature.open('${target.id}')`), true);
  await client.evaluate(`(() => {
    const send = window.fetch.bind(window);
    window.restoreCalls = [];
    window.fetch = async (url, options) => {
      if (!String(url).startsWith('${resource}')) return send(url, options);
      const call = {url, method:options?.method || 'GET', body:options?.body && JSON.parse(options.body)};
      window.restoreCalls.push(call);
      if (url.endsWith('/restore') && window.restoreFault === 'offline') {
        call.status = 'offline';
        throw new TypeError('restore did not reach the server');
      }
      const response = await send(url, options);
      call.status = response.status;
      if (url.endsWith('/restore') && response.ok) {
        if (window.restoreFault === 'lost') throw new TypeError('simulated lost restore response');
        await new Promise(resolve => { window.releaseRestore = resolve; });
      }
      return response;
    };
  })()`);
  await previewHistory(client, original.version);
  await click(client, '#appDialogConfirm');
  await waitForPage(client, 'window.releaseRestore');
  assert.deepEqual((await read(resource)).nodes, target.nodes);
  await click(client, control('actual-size'));
  await click(client, control('zoom-in'));
  const view = `document.querySelector('${overlay} .mind-map-world').style.transform`;
  const zoomed = await client.evaluate(view);
  const top = await client.evaluate(`document.querySelector('${overlay} .mind-map-canvas').getBoundingClientRect().top`);
  for (const [type, x, buttons] of [['mousePressed', 35, 1], ['mouseMoved', 75, 1], ['mouseReleased', 75, 0]]) {
    await client.call('Input.dispatchMouseEvent', {type, x, y:top + 25, button:'left', buttons, clickCount:1});
  }
  const panned = await client.evaluate(view);
  assert.notEqual(panned, zoomed);
  await click(client, control('toolbar-child'));
  await key(client, 'F2', 113);
  await client.call('Input.insertText', {text:'在途误改'});
  await click(client, control('history'));
  assert.equal(await client.evaluate(`document.querySelector('${overlay} .mind-map-input, #appDialog[open]') === null`), true);
  assert.equal(await client.evaluate('mindMapFeature.close()'), false);
  await client.evaluate('window.releaseRestore()');
  const completed = `document.querySelector('${overlay} [data-role=status]').textContent === '已恢复历史'`;
  await waitForPage(client, `${completed} && ${titleIs(target.title)}`);
  assert.equal(await client.evaluate(`document.querySelector('${overlay} [data-role=zoom]').textContent`), '120%');
  assert.equal(await client.evaluate(view), panned);
  await client.evaluate('new Promise(resolve => setTimeout(resolve, 1250))');
  assert.equal(await client.evaluate('mindMapFeature.flush()'), true);
  const restored = await read(resource);
  assert.deepEqual(restored.nodes, target.nodes);
  assert.equal(restored.version, 1);
  const savedBefore = (await read(history)).find(item => item.revision === before.revision);
  assert.ok(savedBefore);
  assert.deepEqual(fs.readFileSync(path.join(data, 'history', target.id, savedBefore.version + '.json')), beforeBytes);
  const calls = await client.evaluate('window.restoreCalls');
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  for (const call of calls.filter(item => item.method === 'PATCH')) assert.deepEqual(call.body.nodes, target.nodes);

  await previewHistory(client, savedBefore.version);
  await client.evaluate("window.restoreCalls = []; window.restoreFault = 'lost'");
  await click(client, '#appDialogConfirm');
  await waitForPage(client, `window.restoreCalls[0]?.status === 200 && ${completed} && ${titleIs(before.title)}`);
  const recovered = await read(resource);
  assert.deepEqual(recovered.boundaries, before.boundaries);
  assert.deepEqual(recovered.nodes, before.nodes);
  const retry = await client.evaluate('window.restoreCalls');
  assert.deepEqual(retry.filter(call => call.method !== 'GET').map(call => call.status), [200]);
  for (const url of [resource, history]) assert.ok(retry.some(call => call.method === 'GET' && call.url === url));

  for (const status of ['offline', 409]) {
    await previewHistory(client, original.version);
    const expected = status === 409 ? await externalEdit(recovered, '外部修改') : recovered;
    const versions = await read(history);
    await client.evaluate(`window.restoreCalls = []; window.restoreFault = '${status}'`);
    await click(client, '#appDialogConfirm');
    await waitForPage(client, conflicted);
    assert.equal(await client.evaluate('mindMapFeature.flush()'), false);
    assert.deepEqual(await client.evaluate("window.restoreCalls.filter(call => call.method !== 'GET').map(call => call.status)"), [status]);
    assert.deepEqual(await read(resource), expected);
    assert.deepEqual(await read(history), versions);
    assert.ok(await client.evaluate(titleIs(before.title)));
    await chooseConflict(client, 'disk');
    await waitForPage(client, `!(${conflicted}) && ${titleIs(expected.title)}`);
  }
  console.log('S3: delayed v3 to v1 restore, zoom and pan, lost response, offline request and restore conflict passed.');
}

// S6: the first edit has reached the server while the second is still in a textarea.
async function undoDiskChoice(first, second, origin, read) {
  for (const kind of ['rename', 'addition', 'summary']) {
    const sample = await createSample(origin, 2);
    const resource = '/api/mind-maps/' + sample.id;
    for (const client of [first, second]) assert.equal(await client.evaluate(`mindMapFeature.open('${sample.id}')`), true);
    await rename(first, 'root', '外部修改');
    assert.equal(await first.evaluate('mindMapFeature.flush()'), true);
    const disk = await read(resource);
    const history = await read(resource + '/history');
    await watchWrites(second);
    await second.evaluate('window.releaseConflict = null; window.holdConflict = true');
    await rename(second, 'a', '本地已确认');
    await waitForPage(second, "typeof window.releaseConflict === 'function'");
    if (kind === 'summary') {
      await second.evaluate(`document.querySelector('${overlay} [data-summary="b"] rect')
        .dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))`);
    } else {
      await click(second, `${overlay} [data-node="b"] .mind-map-label`);
      if (kind === 'addition') await key(second, 'Tab', 9);
      else await key(second, 'F2', 113);
    }
    const selector = {rename:'.mind-map-input:not(.mind-map-addition)', addition:'.mind-map-addition', summary:'.mind-map-summary-input'}[kind];
    const input = `document.activeElement.matches('${selector}')`;
    await waitForPage(second, input);
    const text = ' 保留选区和空格 ';
    await second.call('Input.insertText', {text});
    await second.evaluate('window.releaseConflict()');
    await waitForPage(second, conflicted);
    if (kind === 'summary') {
      await second.evaluate("document.activeElement.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}))");
      await click(second, control('conflict'));
      assert.ok(await second.evaluate(`!document.querySelector('#appDialog').open && ${input}`));
      await second.evaluate("document.activeElement.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}))");
    }
    await second.evaluate("document.activeElement.setSelectionRange(1, 5, 'backward')");
    const currentDraft = `${draft}.find(item => item.graph.id === '${sample.id}')`;
    const pending = await second.evaluate(currentDraft);
    await chooseConflict(second, 'disk');
    await waitForPage(second, titleIs(disk.title));
    await key(second, 'z', 90, 2);
    assert.deepEqual(await second.evaluate(`[${input}, document.activeElement.value, document.activeElement.selectionStart,
      document.activeElement.selectionEnd, document.activeElement.selectionDirection]`), [true, text, 1, 5, 'backward'], kind);
    assert.ok(await second.evaluate(`${conflicted} && ${titleIs(sample.title)}`));
    const restored = await second.evaluate(currentDraft);
    assert.equal(restored.base, sample.revision);
    assert.equal(restored.conflict, true);
    assert.equal(restored.edit.id, pending.edit.id);
    assert.equal(restored.edit.value, text);
    assert.deepEqual(restored.edit.add, pending.edit.add);
    if (kind === 'addition') assert.equal(restored.edit.add.parentId, 'b');
    assert.deepEqual(restored.graph.nodes, sample.nodes.map(node => node.id === 'a' ? {...node, text:'本地已确认'} : node));
    assert.equal(await second.evaluate("setPage('home')"), false);
    assert.equal(await second.evaluate('mindMapFeature.flush()'), false);
    await second.evaluate('new Promise(resolve => setTimeout(resolve, 1250))');
    assert.ok(await second.evaluate(input));
    await key(second, 'Escape', 27);
    await key(second, 'y', 89, 2);
    assert.ok(await second.evaluate(`!(${conflicted}) && ${titleIs(disk.title)}`), kind);
    assert.equal(await second.evaluate('mindMapFeature.flush()'), true);
    assert.deepEqual(await second.evaluate('window.mapWrites'), [{method:'PATCH', url:resource, base:sample.revision, status:409}]);
    assert.deepEqual(await read(resource), disk);
    assert.deepEqual(await read(resource + '/history'), history);
  }
  console.log('S6: undo restored pending rename, insertion and summary with selection and focus. Esc and Ctrl+Y returned to disk without writes.');
}

// S7: both pages use the same origin and localStorage, including during recovery.
async function independentDrafts(first, second, origin, read) {
  const sample = await createSample(origin, 2);
  const {id} = sample, resource = '/api/mind-maps/' + id;
  const copies = (mapId = id) => first.evaluate(`${draftKeys}.map(key => ({key, ...JSON.parse(localStorage[key])}))
    .filter(item => (item.graph.id || null) === ${JSON.stringify(mapId)}).sort((a,b) => a.key.localeCompare(b.key))`);
  const dialog = (client, title) => waitForPage(client,
    `document.querySelector('#appDialog[open] #appDialogTitle')?.textContent === ${JSON.stringify(title)}`);
  const reload = async client => {
    await client.evaluate('window.reloadingDraftTest = true');
    await client.call('Page.reload');
    await waitForPage(client, '!window.reloadingDraftTest');
    await bootGallery(client);
    await watchWrites(client);
  };
  const open = `mindMapFeature.open('${id}')`;
  assert.equal(await first.evaluate(open), true);
  // A duplicated tab initially inherits sessionStorage, but must not own the original draft.
  await first.evaluate(`sessionStorage.setItem('workbench-mind-map-handoff', '${randomUUID()}')`);
  const cloned = await first.evaluate('JSON.stringify(sessionStorage)');
  await second.evaluate(`Object.assign(sessionStorage, ${cloned}); true`);
  await reload(second);
  assert.equal(await second.evaluate(open), true);
  await first.call('Page.bringToFront');
  await key(first, 'F2', 113);
  await first.call('Input.insertText', {text:'甲的输入'});
  const [original] = await copies();
  assert.equal(original.edit.value, '甲的输入');
  assert.ok(original.key.endsWith(':' + original.session + ':' + id));
  await click(second, control('zoom-in'));
  assert.equal(await second.evaluate('mindMapFeature.flush()'), true);
  const disk = await read(resource);
  assert.notEqual(disk.viewport.zoom, sample.viewport.zoom);
  assert.deepEqual(await copies(), [original]);
  await second.call('Page.bringToFront');
  await key(second, 'F2', 113);
  await second.call('Input.insertText', {text:'乙的输入'});
  assert.equal(await second.evaluate('document.activeElement.value'), '乙的输入');
  // The other renderer can receive the storage event after CDP acknowledges the input.
  await waitForPage(first, `${draft}.some(item => item.graph.id === '${id}' && item.edit?.value === '乙的输入')`);
  const both = await copies();
  assert.equal(new Set(both.map(item => item.session)).size, 2);
  assert.deepEqual(both.map(item => item.edit.value).sort(), ['乙的输入', '甲的输入']);

  // Simulate an interruption without allowing either normal exit handler to rewrite the draft.
  await first.evaluate(`window.removeEventListener('beforeunload', handleBeforeUnload);
    window.removeEventListener('pagehide', handlePageHide)`);
  await reload(first);
  // Chromium dispatches the dialog close event on a frame of the foreground tab.
  await first.call('Page.bringToFront');
  assert.deepEqual(await copies(), both);
  for (const cancel of [true, false]) {
    await first.evaluate(`window.openDraft = ${open}; true`);
    await dialog(first, '选择思维导图草稿');
    const labels = await first.evaluate("Array.from(document.querySelectorAll('#appDialogOptions button'), item => item.textContent)");
    assert.equal(labels.length, 2);
    if (cancel) {
      await click(first, '#appDialog footer [value=cancel]');
      await first.evaluate('window.openDraft');
      assert.deepEqual(await copies(), both);
      continue;
    }
    const index = labels.findIndex(label => label.includes('甲的输入'));
    assert.notEqual(index, -1);
    await click(first, `[data-app-dialog-choice="${index}"]`);
    await dialog(first, '恢复思维导图草稿？');
    await click(first, '#appDialogConfirm');
    assert.equal(await first.evaluate('window.openDraft'), true);
  }
  assert.equal(await first.evaluate('document.activeElement.value'), original.edit.value);
  assert.ok(await first.evaluate(conflicted));
  assert.equal(await first.evaluate('mindMapFeature.flush()'), false);
  assert.deepEqual(await first.evaluate('window.mapWrites'), []);
  await chooseConflict(first, 'disk');
  await waitForPage(first, `!(${conflicted})`);
  assert.deepEqual(await copies(), both);
  assert.deepEqual(await read(resource), disk);
  await key(second, 'Escape', 27);
  await waitForPage(first, `${draft}.filter(item => item.graph.id === '${id}').length === 1`);
  assert.deepEqual(await copies(), [original]);

  await first.evaluate('window.previousSpace = window.workbenchDataDir');
  assert.equal(await first.evaluate('mindMapFeature.close()'), true);
  await first.evaluate('window.workbenchDataDir += "-other"');
  await first.evaluate(`window.openDraft = ${open}; true`);
  await waitForPage(first, `!document.querySelector('${overlay}').hidden`);
  assert.equal(await first.evaluate("document.querySelector('#appDialog').open"), false);
  assert.equal(await first.evaluate('mindMapFeature.close()'), true);
  await first.evaluate('window.workbenchDataDir = window.previousSpace');
  assert.deepEqual(await copies(), [original]);

  assert.equal(await first.evaluate('mindMapFeature.newMap()'), true);
  await first.call('Input.insertText', {text:'新图甲'});
  await second.call('Page.bringToFront');
  await second.evaluate('window.openDraft = mindMapFeature.newMap(); true');
  await dialog(second, '恢复思维导图草稿？');
  await click(second, '#appDialog footer [value=cancel]');
  assert.equal(await second.evaluate('window.openDraft'), true);
  await second.call('Input.insertText', {text:'新图乙'});
  await waitForPage(first, `${draft}.some(item => !item.graph.id && item.edit?.value === '新图乙')`);
  const fresh = await copies(null);
  assert.equal(new Set(fresh.map(item => item.creationKey)).size, 2);
  for (const item of fresh) assert.ok(item.key.endsWith(':new-' + item.creationKey));
  const other = fresh.find(item => item.edit.value === '新图乙');
  await key(first, 'Escape', 27);
  await waitForPage(first, `document.querySelector('${overlay}').hidden`);
  assert.deepEqual(await copies(null), [other]);
  await key(second, 'Enter', 13, 2);
  assert.equal(await second.evaluate('mindMapFeature.flush()'), true);
  assert.equal((await read('/api/mind-maps/MMAP-' + other.creationKey)).title, '新图乙');
  assert.deepEqual(await copies(null), []);
  assert.deepEqual(await copies(), [original]);
  console.log('S7: isolated same-map input, cloned session, interrupted editing, choice, workspace and new-map drafts passed.');
}

async function draftStorageFailure(client, origin, read) {
  await client.call('Page.bringToFront');
  const {revision, ...graph} = await createSample(origin, 1);
  const space = await client.evaluate('window.workbenchDataDir');
  const oldKey = 'workbench-mind-map-draft:' + space + ':' + graph.id;
  const old = JSON.stringify({schema:2, graph, base:revision, conflict:true, edit:{id:'root', value:'旧草稿'}});
  const session = randomUUID();
  const unknownKey = 'workbench-mind-map-draft:3:' + encodeURIComponent(space) + ':' + session + ':' + graph.id;
  const unknown = JSON.stringify({schema:99, graph, session, serial:1});
  await client.evaluate(`localStorage.setItem(${JSON.stringify(oldKey)}, ${JSON.stringify(old)});
    localStorage.setItem(${JSON.stringify(unknownKey)}, ${JSON.stringify(unknown)});
    window.realSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (this === localStorage && key.startsWith('workbench-mind-map-draft:3:')) {
        throw new DOMException('simulated quota', 'QuotaExceededError');
      }
      return window.realSetItem.call(this, key, value);
    };`);
  try {
    await client.evaluate(`void mindMapFeature.open('${graph.id}')`);
    await waitForPage(client, "document.querySelector('#appDialog[open] #appDialogTitle')?.textContent === '恢复思维导图草稿？'");
    await click(client, '#appDialogConfirm');
    await waitForPage(client, `/失败|不足|未能/.test(document.querySelector('${overlay} [data-role=status]').textContent)`);
    for (const [key, value] of [[oldKey, old], [unknownKey, unknown]]) {
      assert.equal(await client.evaluate(`localStorage.getItem(${JSON.stringify(key)})`), value);
    }
    assert.equal((await read('/api/mind-maps/' + graph.id)).revision, revision);
  } finally {
    await client.evaluate('Storage.prototype.setItem = window.realSetItem');
  }
  console.log('S7: quota failure kept the legacy and unknown drafts intact.');
}

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-mind-map-save-'));
  const appPort = await freePort();
  const debugPort = await freePort();
  const origin = `http://127.0.0.1:${appPort}`;
  const debug = `http://127.0.0.1:${debugPort}`;
  const collection = '/api/mind-maps';
  const server = childProcess.spawn(process.env.PYTHON || 'python', ['server.py', '--data-dir', path.join(base, 'data'),
    '--port', String(appPort), '--disable-agent'], {cwd:__dirname, windowsHide:true, stdio:'ignore'});
  let browser;
  const clients = [];
  const read = async resource => {
    const response = await fetch(origin + resource);
    assert.ok(response.ok, `${resource}: HTTP ${response.status}`);
    return response.json();
  };
  async function connect(page) {
    const client = new DevToolsClient(page.webSocketDebuggerUrl);
    await client.connect();
    clients.push(client);
    await client.call('Page.enable');
    await client.call('Runtime.enable');
    await bootGallery(client);
    return client;
  }

  try {
    await waitForHttp(origin + '/api/health');
    browser = childProcess.spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run',
      '--disable-extensions', '--disable-background-networking', `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${path.join(base, 'profile')}`, origin], {stdio:'ignore', windowsHide:true});
    await waitForHttp(debug + '/json/version');
    const pages = await fetch(debug + '/json/list').then(response => response.json());
    const first = await connect(pages.find(page => page.type === 'page' && page.url.startsWith(origin)));

    await first.evaluate(`(() => {
      const originalFetch = window.fetch.bind(window);
      window.mindMapTraffic = [];
      window.fetch = async (url, options) => {
        const method = options?.method || 'GET';
        if (typeof url !== 'string' || !url.startsWith('/api/mind-maps')) return originalFetch(url, options);
        window.mindMapTraffic.push({method, url, body:options?.body ? JSON.parse(options.body) : null});
        const result = await originalFetch(url, options);
        if (method === 'POST' && url === '/api/mind-maps') {
          window.createPublished = result.status === 201;
          await new Promise(resolve => { window.releaseCreate = resolve; });
          throw new TypeError('simulated lost creation response');
        }
        return result;
      };
    })()`);
    await galleryControls(first).newMind();
    await waitForPage(first, `document.activeElement.closest('${overlay}')`);
    await first.call('Input.insertText', {text:'断线恢复'});
    await key(first, 'Tab', 9);
    await waitForPage(first, 'window.createPublished && window.releaseCreate');
    const [summary] = await read(collection);
    const resource = collection + '/' + summary.id;
    const initial = await read(resource);
    assert.equal(initial.nodes.length, 1);
    await first.call('Input.insertText', {text:'创建在途的分支'});
    await key(first, 'Enter', 13, 2);
    assert.equal(await first.evaluate(`${draft}.length`), 1);
    await first.evaluate('window.releaseCreate()');
    await waitForPage(first, saved);
    const created = await read(resource);
    const traffic = await first.evaluate('window.mindMapTraffic');
    const writes = traffic.filter(event => event.method !== 'GET');
    assert.deepEqual(writes.map(event => event.method), ['POST', 'PATCH']);
    assert.equal(summary.id, 'MMAP-' + writes[0].body.creation_key);
    assert.equal(writes[1].body.expected_revision, initial.revision);
    const recoveryRead = traffic.findIndex(event => event.method === 'GET' && event.url === resource);
    assert.ok(recoveryRead > 0 && recoveryRead < traffic.indexOf(writes[1]));
    assert.equal((await read(collection)).length, 1);
    assert.equal(created.root_id, initial.root_id);
    assert.deepEqual(created.nodes.map(node => node.text), ['断线恢复', '创建在途的分支']);
    assert.equal(await first.evaluate(`${draft}.length`), 0);

    const secondPage = await fetch(debug + '/json/new?' + encodeURIComponent(origin), {method:'PUT'}).then(response => response.json());
    const second = await connect(secondPage);
    await click(second, '[data-tree] [data-action=open]');
    await waitForPage(second, titleIs('断线恢复'));
    await click(first, control('format'));
    await click(first, overlay + ' [data-theme=ocean]');
    await click(first, control('format-close'));
    await rename(first, created.root_id, '窗口甲保存');
    await waitForPage(first, saved);
    const firstWrite = await read(resource);
    assert.equal(firstWrite.title, '窗口甲保存');
    assert.equal(firstWrite.version, 2);

    await rename(second, created.root_id, '窗口乙草稿');
    await waitForPage(second, conflicted);
    assert.equal((await read(resource)).revision, firstWrite.revision);
    assert.equal(await second.evaluate(`${draft}[0].graph.title`), '窗口乙草稿');
    assert.equal(await second.evaluate(`${draft}[0].base`), created.revision);
    await click(second, control('back'));
    await click(second, '[data-page=home]');
    await second.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.ok(await second.evaluate(`!document.querySelector('${overlay}').hidden && document.querySelector('[data-page=concept_maps]').classList.contains('active')`));

    await reloadDraft(second, summary.id);
    await waitForPage(second, conflicted);
    assert.ok(await second.evaluate(titleIs('窗口乙草稿')));

    await chooseConflict(second, 'local');
    await rename(first, created.root_id, '窗口甲再次保存');
    await waitForPage(first, saved);
    const latest = await read(resource);
    await click(second, '#appDialogConfirm');
    await waitForPage(second, `window.mapWrites[0]?.status === 409 && ${conflicted}`);
    assert.equal((await read(resource)).revision, latest.revision);
    assert.ok(await second.evaluate(titleIs('窗口乙草稿')));

    await chooseConflict(second, 'local');
    await click(second, '#appDialogConfirm');
    await waitForPage(second, saved);
    assert.equal((await read(resource)).title, '窗口乙草稿');
    assert.equal((await read(resource)).version, 2, 'explicit replacement of a newer map keeps the format version');
    assert.equal(await second.evaluate(`${draft}.length`), 0);

    const history = await read(resource + '/history');
    const selected = history.find(item => item.revision === firstWrite.revision);
    assert.ok(selected);
    await previewHistory(second, selected.version);
    assert.ok(await second.evaluate(`document.querySelector('${overlay} .mind-map-canvas').textContent.includes('窗口甲保存')`));
    assert.equal((await read(resource)).title, '窗口乙草稿');
    await click(second, '#appDialogConfirm');
    await waitForPage(second, `document.querySelector('${overlay} [data-role=status]').textContent === '已恢复历史'`);
    const restored = await read(resource);
    assert.deepEqual(restored.nodes, firstWrite.nodes);
    assert.equal((await read(resource + '/history')).length, history.length + 1);
    await click(second, control('back'));
    await waitForPage(second, `document.querySelector('${overlay}').hidden`);
    console.log('Real-browser mind map: lost create response, in-flight input, two-window conflict, draft reload, blocked navigation, conflict recheck, and historical restore passed.');
    for (const version of [1, 3]) {
      await sameVersionConflict({first, second, origin, read, data:path.join(base, 'data')}, version);
    }
    await restoreInFlight(second, origin, read, path.join(base, 'data'));
    await undoDiskChoice(first, second, origin, read);
    await independentDrafts(first, second, origin, read);
    await draftStorageFailure(first, origin, read);
  } catch (error) {
    for (const client of clients) {
      console.error(await client.evaluate(`({active:document.activeElement.outerHTML.slice(0,180), title:document.querySelector('${overlay} [data-role=title]')?.textContent, status:document.querySelector('${overlay} [data-role=status]')?.textContent, dialog:document.querySelector('#appDialog[open]')?.innerText})`).catch(() => null));
    }
    throw error;
  } finally {
    for (const client of clients) client.close();
    await stopProcess(browser);
    await stopProcess(server);
    assert.equal(path.dirname(base), os.tmpdir());
    fs.rmSync(base, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
