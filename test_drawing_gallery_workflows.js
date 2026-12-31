const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');

// Shared by the gallery scenarios and the existing mind-map entry point tests.
function galleryControls(client) {
  const field = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const wait = expression => waitForPage(client, expression);
  const visible = selector => wait(`${field(selector)}?.getClientRects().length > 0`);
  const hidden = selector => wait(`!${field(selector)}?.getClientRects().length`);
  const value = selector => client.evaluate(`${field(selector)}.value`);
  const change = async (selector, text, event = 'change') => {
    await visible(selector);
    await wait(`!${field(selector)}.disabled && !${field(selector)}.closest('[inert]')`);
    await client.evaluate(`(() => {
      const input = ${field(selector)};
      input.value = ${JSON.stringify(text)};
      if (input.value !== ${JSON.stringify(text)}) throw new Error('找不到选项 ' + input.outerHTML);
      input.dispatchEvent(new Event('${event}', {bubbles:true}));
    })()`);
  };
  const click = async selector => {
    await visible(selector);
    await wait(`!${field(selector)}.disabled && !${field(selector)}.closest('[inert]')`);
    const point = await client.evaluate(`(async () => {
      const el = ${field(selector)};
      el.scrollIntoView({block:'nearest', behavior:'instant'});
      await new Promise(requestAnimationFrame);
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (el.disabled || !el.contains(hit)) throw Error('操作不可用 ' + el.outerHTML.slice(0, 240) + ' / ' + hit?.outerHTML.slice(0, 200));
      return {x,y};
    })()`);
    for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) {
      await client.call('Input.dispatchMouseEvent', {type, ...point, button:'left', buttons, clickCount:1});
    }
  };
  const quick = async (axis, key) => {
    const selector = `[data-quick-${axis}="${key}"]`;
    if (!await client.evaluate(`Boolean(${field(selector)}?.getClientRects().length)`)) await click('#galleryMore summary');
    await click(selector);
  };
  const confirm = async name => {
    await visible('#appDialog[open]');
    if (name) await change('#appDialogInput', name, 'input');
    await click('#appDialogConfirm');
    await hidden('#appDialog[open]');
  };
  const panel = async kind => {
    await click('#newDrawing');
    await visible('#drawingDialog[open]');
    if (await value('#drawingKind') !== kind) await change('#drawingKind', kind);
  };
  const newMind = async () => {
    await panel('mind');
    await click('#drawingCreate');
    await wait("document.activeElement.matches('.mind-map-input')");
  };
  const key = async (name, code, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await client.call('Input.dispatchKeyEvent', {type, key:name, code:name, windowsVirtualKeyCode:code, modifiers});
    }
  };
  return {field, wait, visible, hidden, value, change, click, quick, confirm, panel, newMind, key};
}

async function withGallery(seed, check, beforeOpen) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-gallery-'));
  const data = path.join(base, 'data');
  let server, browser, client;
  try {
    const port = await freePort(), origin = `http://127.0.0.1:${port}`;
    server = spawn(process.env.PYTHON || 'python', ['server.py', '--disable-agent', '--data-dir', data, '--port', String(port)],
      {cwd:__dirname, windowsHide:true, stdio:'ignore'});
    await waitForHttp(origin + '/api/health');
    const request = async (resource, method = 'GET', body) => {
      const response = await fetch(origin + '/api/' + resource, {
        method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
      });
      const result = await response.json();
      assert.ok(response.ok, `${method} ${resource}: ${response.status} ${JSON.stringify(result)}`);
      return result;
    };
    const createTree = (title, project_id, category = '未分类') => {
      const root_id = randomUUID();
      return request('mind-maps', 'POST', {
        creation_key:randomUUID().replaceAll('-', ''), version:1, kind:'mind_map', root_id, title, project_id,
        category, layout:'balanced', viewport:{x:0, y:0, zoom:1}, nodes:[{id:root_id, text:title, children:[], collapsed:false}],
      });
    };
    const fixture = await seed({request, createTree, data});
    const debug = await freePort(), devtools = `http://127.0.0.1:${debug}`;
    browser = spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      '--disable-extensions', `--remote-debugging-port=${debug}`, `--user-data-dir=${path.join(base, 'profile')}`, origin],
      {windowsHide:true, stdio:'ignore'});
    await waitForHttp(devtools + '/json/version');
    const pages = await fetch(devtools + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.type === 'page' && page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
    await waitForPage(client, 'apiAvailable');
    await client.evaluate('applicationFeature.start().then(() => true)');
    const controls = {...galleryControls(client), client, request, data, fixture};
    await beforeOpen?.(controls);
    await controls.click('[data-page=concept_maps]');
    await controls.visible('#newDrawing:enabled, #galleryError:not([hidden])');
    await check(controls);
    assert.deepEqual(client.navigationEvents.filter(event => event.method === 'Runtime.exceptionThrown'), []);
  } catch (error) {
    if (client) console.error(await client.evaluate('document.body.innerText.slice(-1650)').catch(() => ''));
    throw error;
  } finally {
    // Let the isolated browser release its profile before falling back to process termination.
    if (client && browser?.exitCode === null && browser.signalCode === null) {
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); browser.removeListener('close', finish); resolve(); };
        const timer = setTimeout(finish, 3000);
        browser.once('close', finish);
        client.call('Browser.close').catch(finish);
      });
    }
    client?.close();
    await stopProcess(browser);
    await stopProcess(server);
    assert.equal(path.dirname(path.resolve(base)), path.resolve(os.tmpdir()));
    await fs.promises.rm(base, {recursive:true, force:true, maxRetries:8, retryDelay:250});
  }
}

async function seedSeven({request, createTree, data}) {
  const project = name => request('projects', 'POST', {name});
  const g = await project('G520'), a = await project('AresPro'), l = await project('LyraPro');
  await request('mind-map-categories', 'PUT', {categories:['待整理', '个人笔记']});
  await request('concept-map-categories', 'PUT', {categories:['显示调试', '系统启动', '硬件接口', '待整理']});
  const concept = (title, owner, category, focus_question = '', count = 1) => request('concept-maps', 'POST', {
    title, project_id:owner?.id || null, category, focus_question,
    viewport:{x:12, y:12, zoom:1},
    nodes:Array.from({length:count}, (_, i) => ({id:'node-' + i, text:title + i, x:500 + i * 200, y:300})),
  });
  const items = [
    await createTree('调试计划', g.id),
    await concept('显示时序', g, '显示调试', '如何核对像素时钟', 2),
    await concept('显示时序', a, '显示调试'),
    await concept('启动依赖', g, '系统启动'),
    await concept('设备枚举', a, '硬件接口', '', 3),
    await concept('触控事件', l, '硬件接口'),
    await concept('启动阶段', null, '系统启动'),
  ];
  // Keep fixture ordering independent of timestamp resolution, time zone and server speed.
  for (const [index, item] of items.entries()) {
    const file = path.join(data, index === 0 ? 'mind-maps' : 'concept-maps', item.id + '.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.created = `2025-01-0${index + 1}T08:00:00+08:00`;
    raw.updated = `2025-02-0${7 - index}T08:00:00+08:00`;
    fs.writeFileSync(file, JSON.stringify(raw));
  }
  return {g, a, l, items};
}

const card = item => item.id.startsWith('MMAP-') ? `[data-tree="${item.id}"] [data-action=open]` : `[data-open-concept-map="${item.id}"]`;
const ids = `Array.from(document.querySelectorAll('[data-gallery-results] [data-drawing-id]'), el => el.dataset.drawingId)`;
const categoryAxis = '[data-gallery-axis=category]', projectAxis = '[data-gallery-axis=project]';
const search = '#conceptMapSearch', category = '#conceptMapCategoryFilter', clear = '#clearConceptMapFilters';

async function browse({client, fixture, click, change, quick, value, visible, hidden, wait}) {
  const {g, a, items} = fixture;
  const expect = async (...numbers) => {
    assert.deepEqual(await client.evaluate(ids), numbers.map(n => items[n - 1].id));
    assert.equal(await client.evaluate("document.querySelector('#drawingCount').textContent"), numbers.length + ' 张');
  };
  const all = () => expect(1, 2, 3, 4, 5, 6, 7);
  const focused = item => wait(`document.activeElement.matches(${JSON.stringify(card(item))})`);
  await all();
  assert.equal(await value('#galleryKind'), '');
  assert.equal(await value('#conceptMapSortMode'), 'updated');
  assert.equal(await client.evaluate("document.querySelectorAll('[data-gallery-row-search], [data-gallery-row-sort]').length"), 0);
  await click(categoryAxis);
  await all();
  await click(projectAxis);
  await quick('project', g.id);
  await expect(1, 2, 4);
  await change(category, '显示调试');
  await expect(2);
  await click(categoryAxis);
  assert.equal(await value('[data-project-filter]'), g.id);
  await expect(2);
  await change('[data-project-filter]', '');
  await expect(2, 3);
  for (const item of [items[1], items[2]]) {
    await click(card(item));
    await wait(`currentConceptMap?.id === '${item.id}'`);
    await hidden('#conceptMapLibrary');
    await click('#closeConceptMap');
    await focused(item);
    assert.equal(await value('#galleryKind'), '');
    await expect(2, 3);
  }
  await click(clear);
  await click(projectAxis);
  await quick('project', '@none');
  await expect(7);
  await click(clear);
  await change(category, '未分类');
  await expect(1);
  await click(clear);
  await client.evaluate(`(() => {
    const input = document.querySelector('#conceptMapSearch');
    input.focus();
    input.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
    input.value = 'xiang su';
    input.dispatchEvent(new InputEvent('input', {bubbles:true, isComposing:true}));
  })()`);
  await all();
  assert.equal(await client.evaluate("document.activeElement.id"), 'conceptMapSearch');
  await client.evaluate(`(() => {
    const input = document.activeElement;
    input.value = '像素时钟';
    input.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true, data:input.value}));
  })()`);
  await expect(2);
  await change(search, '不存在的词', 'input');
  await expect();
  await click(clear);
  await all();
  await change(search, '待整理', 'input');
  await expect();
  await click('[data-empty-folder="待整理"]');
  assert.equal(await value('#drawingCategory'), '待整理');
  await click('#drawingDialog [data-cancel-drawing]');
  await click(clear);
  await quick('project', g.id);
  await change('#galleryKind', 'mind');
  await expect(1);
  await change('#galleryKind', 'concept');
  await expect(2, 4);
  const count = id => client.evaluate(`document.querySelector('[data-quick-project="${id}"] small').textContent`);
  assert.equal(await count(g.id), '2');
  assert.equal(await count(a.id), '2');
  assert.equal(await count(''), '6');
  await change('#conceptMapSortMode', 'created');
  await expect(4, 2);
  await click(clear);
  assert.equal(await value('#conceptMapSortMode'), 'created');
  await expect(7, 6, 5, 4, 3, 2, 1);
  await change('#conceptMapSortMode', 'nodes');
  await expect(5, 2, 1, 3, 4, 6, 7);
  await change('#conceptMapSortMode', 'title');
  const byTitle = items.slice().sort((x, y) => x.title.localeCompare(y.title, 'zh-CN')).map(item => item.id);
  assert.deepEqual(await client.evaluate(ids), byTitle);
  await click(categoryAxis);
  assert.deepEqual(await client.evaluate(ids), byTitle);
  await click(projectAxis);
  await change('#conceptMapSortMode', 'updated');
  await all();
  await quick('project', g.id);
  await click(card(items[0]));
  await visible('#mindMapOverlay');
  await click('#mindMapOverlay [data-action=back]');
  await focused(items[0]);
  await expect(1, 2, 4);
  await change('#galleryKind', 'concept');
  assert.ok(await client.evaluate(`openItemLink({kind:'mind_map', itemId:'${items[0].id}'})`));
  await visible('#mindMapOverlay');
  await click('#mindMapOverlay [data-action=back]');
  await focused(items[1]);
  await visible('#drawingNotice button');
  await expect(2, 4);
  assert.equal(await value('#galleryKind'), 'concept');
  await click(clear);
  await change(category, '个人笔记');
  await change('#galleryKind', 'concept');
  await expect();
  assert.match(await client.evaluate("document.querySelector('#conceptMapCategoryFilter').selectedOptions[0].textContent"), /个人笔记.*此类型无此分类/);
  await click('[data-new-in-folder]');
  assert.equal(await value('#drawingKind'), 'concept');
  assert.equal(await value('#drawingCategory'), '个人笔记');
  assert.ok(await client.evaluate("document.querySelector('#drawingCreate').disabled"));
  await change('#drawingCategory', '未分类');
  assert.ok(!await client.evaluate("document.querySelector('#drawingCreate').disabled"));
  await click('#drawingDialog [data-cancel-drawing]');
  await change(category, '');
  await expect(2, 3, 4, 5, 6, 7);
}

async function createBoth({fixture, click, change, quick, value, wait, client, confirm, request, key, visible}) {
  const {g} = fixture;
  await quick('project', g.id);
  await change(category, '待整理');
  const choose = async kind => {
    await click('#newDrawing');
    await visible('#drawingDialog[open]');
    assert.equal(await value('#drawingKind'), '');
    await change('#drawingKind', kind);
    assert.equal(await value('#drawingProject'), g.id);
    assert.equal(await value('#drawingCategory'), '待整理');
  };
  await choose('concept');
  await click('#drawingDialog [data-cancel-drawing]');
  await choose('concept');
  await click('#drawingCreate');
  await click('#appDialog[open] button[value=cancel]');
  await click('#drawingDialog [data-cancel-drawing]');
  assert.equal((await request('concept-maps')).length, 6);

  await choose('mind');
  await click('#drawingCreate');
  await wait("document.activeElement.matches('.mind-map-input')");
  await client.call('Input.insertText', {text:'归档导图'});
  await key('Enter', 13, 2);
  await click('#mindMapOverlay [data-action=back]');
  await wait(`${ids}.length === 1`);
  const [tree] = await client.evaluate(ids);
  const saved = await request('mind-maps/' + tree);
  assert.deepEqual([saved.title, saved.project_id, saved.category], ['归档导图', g.id, '待整理']);
  await choose('concept');
  await click('#drawingCreate');
  await confirm('归档概念');
  await wait("currentConceptMap?.title === '归档概念'");
  const concept = await client.evaluate('currentConceptMap.id');
  await click('#closeConceptMap');
  await wait(`${ids}.length === 2`);
  assert.deepEqual((await client.evaluate(ids)).sort(), [tree, concept].sort());
  const stored = await request('concept-maps/' + concept);
  assert.deepEqual([stored.title, stored.project_id, stored.category], ['归档概念', g.id, '待整理']);
  assert.equal(await value('#galleryKind'), '');
  assert.equal(await value(category), '待整理');
  await click(card(saved));
  await visible('#mindMapOverlay');
  await key('F2', 113);
  await wait("document.activeElement.matches('.mind-map-input')");
  await client.evaluate('document.activeElement.select()');
  await client.call('Input.insertText', {text:'归档导图修订'});
  await key('Enter', 13, 2);
  await click('#mindMapOverlay [data-action=back]');
  await visible(card(saved));
  assert.equal((await request('mind-maps/' + tree)).title, '归档导图修订');
  await click(card(stored));
  await change('#conceptMapTitle', '归档概念修订', 'input');
  await click('#closeConceptMap');
  await visible(card(stored));
  assert.equal((await request('concept-maps/' + concept)).title, '归档概念修订');
  assert.deepEqual((await client.evaluate(ids)).sort(), [tree, concept].sort());
}

async function lostCreation({client, panel, click, change, wait, request}) {
  await client.evaluate(`(() => {
    const send = window.fetch;
    window.galleryCreates = 0;
    window.fetch = async (url, init) => {
      if (url !== '/api/concept-maps' || init?.method !== 'POST') return send(url, init);
      window.galleryCreates++;
      const response = await send(url, init);
      window.committedMap = await response.json();
      await new Promise(resolve => { window.loseResponse = resolve; });
      throw new TypeError('Synthetic response loss after publishing');
    };
  })()`);
  await panel('concept');
  await click('#drawingCreate');
  await change('#appDialogInput', '显示时序', 'input');
  await click('#appDialogConfirm');
  await wait('window.loseResponse && window.committedMap.id');
  await client.evaluate("document.querySelector('#drawingCreate')?.click(); window.loseResponse()");
  await wait("document.querySelector('#toast')?.innerText.includes('创建结果不确定')");
  assert.equal(await client.evaluate('window.galleryCreates'), 1);
  assert.equal(await client.evaluate('currentConceptMap?.id || null'), null);
  const published = await client.evaluate('window.committedMap.id');
  const matches = (await request('concept-maps')).filter(item => item.title === '显示时序');
  assert.equal(matches.length, 3);
  assert.ok(matches.some(item => item.id === published));
}

async function staleTargets({client, request, fixture, quick, change, panel, click, wait, visible, value, confirm}) {
  const {g} = fixture;
  await quick('project', g.id);
  await change(category, '待整理');
  await panel('concept');
  await request('concept-map-categories/rename', 'PATCH', {old_name:'待整理', new_name:'对端改名'});
  await click('#drawingCreate');
  await confirm('失效分类不可复活');
  await wait("document.querySelector('#drawingCreate').disabled && !document.querySelector('#drawingDialog').inert");
  assert.equal(await value('#drawingCategory'), '待整理');
  assert.ok(!(await request('concept-map-categories')).includes('待整理'));
  assert.equal((await request('concept-maps')).length, 6);
  await change('#drawingCategory', '对端改名');
  await request('projects/' + g.id, 'DELETE');
  await click('#drawingCreate');
  await visible('#appDialog[open] #appDialogInput');
  assert.equal(await value('#appDialogInput'), '失效分类不可复活');
  await confirm('失联项目不可改绑');
  await wait("document.querySelector('#drawingDialog[open]') && !document.querySelector('#drawingDialog').inert");
  assert.equal(await value('#drawingProject'), g.id);
  assert.ok(await client.evaluate("document.querySelector('#drawingCreate').disabled"));
  assert.equal((await request('concept-maps')).length, 6);
  await change('#drawingProject', '');
  await click('#drawingCreate');
  await visible('#appDialog[open] #appDialogInput');
  assert.equal(await value('#appDialogInput'), '失联项目不可改绑');
  await confirm('手动解除归属');
  await wait("currentConceptMap?.title === '手动解除归属'");
  const id = await client.evaluate('currentConceptMap.id');
  await click('#closeConceptMap');
  await wait("document.querySelector('#drawingNotice').innerText.includes('新图不在当前筛选范围')");
  const item = await request('concept-maps/' + id);
  assert.deepEqual([item.category, item.project_id], ['对端改名', null]);
  await click('#drawingNotice button');
  await wait(`document.activeElement.matches(${JSON.stringify(card(item))})`);
}

async function seedLegacy({request, data}) {
  const project = await request('projects', 'POST', {name:'保留项目', status:'archived'});
  await request('mind-map-categories', 'PUT', {categories:['空导图目录']});
  const archived = await request('concept-maps', 'POST', {title:'归档的图', project_id:project.id});
  const old = await request('concept-maps', 'POST', {title:'独立图'});
  const orphan = await request('concept-maps', 'POST', {title:'原项目已删除'});
  const invalid = await request('concept-maps', 'POST', {title:'损坏的归属'});
  const broken = 'MMAP-' + randomUUID().replaceAll('-', '');
  fs.mkdirSync(path.join(data, 'mind-maps'), {recursive:true});
  fs.writeFileSync(path.join(data, 'mind-maps', broken + '.json'), '{');
  for (const item of [old, orphan, invalid]) {
    const file = path.join(data, 'concept-maps', item.id + '.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (item === invalid) raw.project_id = 12;
    else if (item === orphan) raw.project_id = 'missing-project';
    else {
      delete raw.project_id;
      delete raw.category;
      delete raw.version;
    }
    fs.writeFileSync(file, JSON.stringify(raw));
  }
  const snapshot = () => ['config/mind-map-categories.json', 'config/concept-map-categories.json', 'mind-maps/' + broken + '.json',
    ...[archived, old, orphan, invalid].map(item => 'concept-maps/' + item.id + '.json')].map(file => fs.readFileSync(path.join(data, file), 'utf8'));
  return {archived, old, orphan, invalid, broken, snapshot, before:snapshot()};
}

async function legacy({client, fixture, visible, click, quick, change}) {
  const {archived, old, orphan, broken, snapshot, before} = fixture;
  await visible(`[data-gallery-warning="${broken}"]`);
  await visible(`[data-gallery-warning="${fixture.invalid.id}"]`);
  const text = () => client.evaluate("document.querySelector('#conceptMapLibrary').innerText");
  assert.match(await text(), /文件损坏/);
  assert.match(await text(), /已归档/);
  assert.match(await text(), /项目不可用.*missing-project/);
  assert.equal((await client.evaluate(ids)).length, 3);
  await quick('project', '@none');
  assert.deepEqual(await client.evaluate(ids), [old.id]);
  await click(categoryAxis);
  await change('[data-project-filter]', 'missing-project');
  assert.deepEqual(await client.evaluate(ids), [orphan.id]);
  await change('[data-project-filter]', archived.project_id);
  assert.deepEqual(await client.evaluate(ids), [archived.id]);
  await click(clear);
  assert.equal(await client.evaluate(`performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/mind-maps/${broken}'))`), false);
  assert.equal(await client.evaluate(`performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/concept-maps/${fixture.invalid.id}'))`), false);
  assert.deepEqual(snapshot(), before, 'browsing preserves original JSON bytes and directory order');
}

async function main() {
  await withGallery(seedSeven, browse, ({client}) => client.evaluate(
    "localStorage.setItem('workbench-concept-map-collapsed-categories', JSON.stringify(['显示调试', '系统启动']))"));
  await withGallery(seedSeven, createBoth);
  await withGallery(seedSeven, lostCreation);
  await withGallery(seedSeven, staleTargets);
  await withGallery(seedLegacy, legacy);
  console.log('Drawing gallery passed: mixed results, counts, IME, navigation, project/category inheritance, lost response and legacy files.');
}

module.exports = {galleryControls, withGallery};
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
