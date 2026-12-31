const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');

async function main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-mind-map-commands-'));
  const port = await freePort(), debugPort = await freePort();
  const origin = 'http://127.0.0.1:' + port, debug = 'http://127.0.0.1:' + debugPort;
  const server = childProcess.spawn(process.env.PYTHON || 'python',
    ['server.py', '--data-dir', path.join(temporary, 'data'), '--port', String(port), '--disable-agent'],
    {windowsHide:true, stdio:'ignore'});
  let browser, client;
  try {
    await waitForHttp(origin + '/api/health');
    browser = childProcess.spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      '--remote-debugging-port=' + debugPort, '--user-data-dir=' + path.join(temporary, 'profile'), origin], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(debug + '/json/version', 30000);
    const pages = await fetch(debug + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    const rawCall = client.call.bind(client);
    client.call = async (method, params) => {
      let timer;
      try {
        return await Promise.race([rawCall(method, params), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('CDP timeout: ' + method + ' ' + JSON.stringify(params))), 10000);
        })]);
      } finally { clearTimeout(timer); }
    };
    await client.call('Page.enable');
    await client.call('Runtime.enable');
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
    await waitForPage(client, 'apiAvailable');
    const execute = expression => client.evaluate(expression);
    const select = id => execute(`document.querySelector('[data-node="${id}"] .mind-map-label').click()`);
    const menu = (id, command) => execute(`(() => {
      const node = document.querySelector('[data-node="${id}"]');
      node.querySelector('.mind-map-label').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}));
      node.querySelector('details[open] [data-action="${command}"]').click();
    })()`);
    const key = async (name, vk, modifiers = 0) => {
      for (const type of ['keyDown', 'keyUp']) await client.call('Input.dispatchKeyEvent',
        {type, key:name, code:name.length === 1 ? 'Key' + name.toUpperCase() : name, windowsVirtualKeyCode:vk, modifiers,
          ...(type === 'keyDown' && name === 'Enter' && modifiers === 8 ? {text:'\r'} : {})});
    };
    const type = value => client.call('Input.insertText', {text:value});
    const finish = () => key('Enter', 13, 2);
    const fixture = {
      creation_key:'30000000000000000000000000000000', version:2, kind:'mind_map', title:'主题命令', category:'未分类',
      root_id:'root', layout:'balanced', viewport:{x:0, y:0, zoom:1},
      relationships:[{id:'inside', from:'branch', to:'leaf', label:'内部说明'},
        {id:'outside', from:'leaf', to:'target', label:'外部说明'}],
      nodes:[
        {id:'root', text:'主题命令', children:['branch','target'], collapsed:false},
        {id:'branch', text:'原分支', children:['leaf'], collapsed:false, side:'left',
          style:{text_color:'#123456', fill_color:'#fedcba', font_size:20, shape:'pill', bold:true, italic:false}},
        {id:'leaf', text:'中文节点', children:[], collapsed:false},
        {id:'target', text:'粘贴目标', children:[], collapsed:false, side:'right'},
      ],
    };
    const created = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fixture)});
    assert.equal(created.status, 201, await created.clone().text());
    const {id} = await created.json();
    const read = async (mapId = id) => {
      assert.equal(await execute('mindMapFeature.flush()'), true);
      return fetch(origin + '/api/mind-maps/' + mapId).then(response => response.json());
    };
    const load = (mapId = id) => execute(`mindMapFeature.open(${JSON.stringify(mapId)})`);
    const find = (graph, id) => graph.nodes.find(node => node.id === id);
    await execute("(async () => { await applicationFeature.start(); await setPage('concept_maps'); })()");
    await load();
    await select('branch');
    await menu('branch', 'insert-parent');
    assert.equal(await execute("document.activeElement.matches('.mind-map-addition')"), true);
    await key('Escape', 27);
    await key('Enter', 13, 8);
    await type('前置主题');
    await finish();
    let graph = await read();
    const before = graph.nodes.find(node => node.text === '前置主题');
    assert.deepEqual(find(graph, 'root').children, [before.id, 'branch', 'target']);
    assert.equal(before.side, 'left');

    await select('branch');
    await finish();
    await type('插入上级');
    await finish();
    graph = await read();
    const wrapper = graph.nodes.find(node => node.text === '插入上级');
    assert.equal(wrapper.side, 'left');
    assert.equal(find(graph, 'branch').side, undefined);
    assert.deepEqual(wrapper.children, ['branch']);
    await key('z', 90, 2);
    assert.deepEqual(find(await read(), 'root').children, [before.id, 'branch', 'target']);
    await key('z', 90, 10);
    assert.deepEqual(find(await read(), wrapper.id).children, ['branch']);

    await select('target');
    await key('Insert', 45);
    await type('连续');
    await key('Enter', 13, 8);
    await type('换行');
    await finish();
    graph = await read();
    assert.equal(find(graph, find(graph, 'target').children[0]).text, '连续\n换行');

    await select('branch');
    await key('c', 67, 2);
    await select('target');
    await key('v', 86, 2);
    graph = await read();
    const clone = find(graph, find(graph, 'target').children.at(-1));
    assert.notEqual(clone.id, 'branch');
    assert.equal(clone.text, '原分支');
    assert.deepEqual(clone.style, fixture.nodes[1].style);
    assert.notEqual(clone.children[0], 'leaf');
    assert.equal(find(graph, clone.children[0]).text, '中文节点');
    const copiedLink = graph.relationships.find(link => link.from === clone.id);
    assert.equal(copiedLink.to, clone.children[0]);
    assert.equal(copiedLink.label, '内部说明');
    assert.notEqual(copiedLink.id, 'inside');
    assert.equal(graph.relationships.length, 3);

    await select('branch');
    await execute(`(() => {
      const event = new ClipboardEvent('cut', {bubbles:true, cancelable:true});
      Object.defineProperty(event, 'clipboardData', {value:{setData() { throw new Error('clipboard unavailable'); }}});
      document.activeElement.dispatchEvent(event);
    })()`);
    assert.ok(find(await read(), 'branch'), 'a clipboard failure retains the original branch');
    await key('x', 88, 2);
    graph = await read();
    assert.equal(find(graph, 'branch'), undefined);
    assert.deepEqual(graph.relationships, [copiedLink]);
    await select('target');
    await key('v', 86, 2);
    graph = await read();
    assert.equal(find(graph, 'target').children.at(-1), 'branch');
    assert.deepEqual(find(graph, 'branch').children, ['leaf']);
    for (const link of fixture.relationships) assert.deepEqual(graph.relationships.find(item => item.id === link.id), link);
    await load();
    assert.equal(await execute("document.querySelector('[data-node=leaf] .mind-map-label').textContent"), '中文节点');

    const pasteText = value => execute(`(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', ${JSON.stringify(value)});
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', {bubbles:true, cancelable:true, clipboardData}));
    })()`);
    await select('target');
    await pasteText('一号主题\r\n\t二级主题\r\n\t\t三级主题\r\n\r\n另一个主题');
    graph = await read();
    const added = find(graph, 'target').children.slice(-2).map(id => find(graph, id));
    assert.deepEqual(added.map(node => node.text), ['一号主题', '另一个主题']);
    assert.equal(find(graph, find(graph, added[0].children[0]).children[0]).text, '三级主题');
    await key('z', 90, 2);
    assert.ok(!(await read()).nodes.some(node => node.text === '一号主题'));
    await select('target');
    await pasteText('首行\n\t\t缺少上级');
    assert.match(await execute("document.querySelector('#mindMapOverlay [data-role=status]').textContent"), /缩进/);
    assert.ok(!(await read()).nodes.some(node => node.text === '首行'));

    await menu('branch', 'toggle-boundary');
    await menu('branch', 'edit-summary');
    await waitForPage(client, "document.activeElement.id === 'appDialogInput'");
    await type('复盘概要');
    assert.equal(await execute("document.querySelector('#appDialogInput').value"), '复盘概要');
    await execute("document.querySelector('#appDialogConfirm').click()");
    await waitForPage(client, "document.querySelector('[data-summary=branch]')?.textContent === '复盘概要'");
    graph = await read();
    assert.equal(find(graph, 'branch').boundary, true);
    assert.equal(find(graph, 'branch').summary, '复盘概要');
    await execute("document.querySelector('#mindMapOverlay [data-action=undo]').click()");
    assert.equal(find(await read(), 'branch').summary, undefined);
    await execute("document.querySelector('#mindMapOverlay [data-action=redo]').click()");
    assert.equal(find(await read(), 'branch').summary, '复盘概要');
    await menu('branch', 'edit-summary');
    await waitForPage(client, "document.activeElement.matches('.mind-map-summary-input')");
    await type('不应保存');
    await key('Escape', 27);
    assert.equal(find(await read(), 'branch').summary, '复盘概要');
    const boundaryWidth = () => execute("Number(document.querySelector('[data-boundary=branch]').getAttribute('width'))");
    const expandedWidth = await boundaryWidth();
    await execute("document.querySelector('[data-node=branch] [data-action=fold]').click()");
    assert.ok(await boundaryWidth() < expandedWidth);
    await execute(`(() => {
      const originalText = CanvasRenderingContext2D.prototype.fillText;
      const originalBlob = HTMLCanvasElement.prototype.toBlob;
      CanvasRenderingContext2D.prototype.fillText = function(value, ...args) {
        if (value === '复盘概要') window.summaryPainted = true;
        return originalText.call(this, value, ...args);
      };
      HTMLCanvasElement.prototype.toBlob = function(callback, ...args) {
        return originalBlob.call(this, blob => { window.summaryPng = blob?.size; }, ...args);
      };
      document.querySelector('#mindMapOverlay [data-action=png]').click();
    })()`);
    await waitForPage(client, 'window.summaryPainted && window.summaryPng > 100');
    await read();
    await load();
    assert.equal(await execute("document.querySelector('[data-summary=branch]')?.textContent"), '复盘概要');
    await menu('branch', 'remove-summary');
    await menu('branch', 'toggle-boundary');
    assert.equal(find(await read(), 'branch').summary, undefined);
    assert.equal(find(await read(), 'branch').boundary, undefined);

    const full = Array.from({length:499}, (_, index) => ({
      id:'node-' + index, text:'容量测试', children:[], collapsed:false, side:'right',
    }));
    const {relationships, ...baseFixture} = fixture;
    const fullFixture = {...baseFixture, creation_key:'40000000000000000000000000000000', version:1,
      nodes:[{...fixture.nodes[0], collapsed:true, children:full.map(node => node.id)}, ...full]};
    const fullResponse = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fullFixture)});
    assert.equal(fullResponse.status, 201, await fullResponse.clone().text());
    const fullId = (await fullResponse.json()).id;
    await execute(`mindMapFeature.open(${JSON.stringify(fullId)})`);
    await key('v', 86, 2);
    assert.match(await execute("document.querySelector('#mindMapOverlay [data-role=status]').textContent"), /500/);
    assert.equal((await fetch(origin + '/api/mind-maps/' + fullId).then(response => response.json())).nodes.length, 500);

    const boundaryFixture = {...baseFixture, creation_key:'50000000000000000000000000000000', layout:'right',
      nodes:[
        {id:'root', text:fixture.title, collapsed:false, children:['a','b','c']},
        {id:'a', text:'第一项', side:'right', collapsed:false, children:['detail']},
        {id:'detail', text:'第一项的子主题', collapsed:false, children:[]},
        {id:'b', text:'第二项', side:'right', collapsed:false, children:[]},
        {id:'c', text:'第三项', side:'right', collapsed:false, children:[]},
      ]};
    const grouped = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(boundaryFixture)});
    assert.equal(grouped.status, 201);
    const groupId = (await grouped.json()).id;
    const openGroup = () => execute(`mindMapFeature.open(${JSON.stringify(groupId)})`);
    const readGroup = async () => {
      assert.equal(await execute('mindMapFeature.flush()'), true);
      return fetch(origin + '/api/mind-maps/' + groupId).then(response => response.json());
    };
    const pointerClick = async (selector, modifiers = 0) => {
      const point = await execute(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        if (!el.contains(document.elementFromPoint(x, y))) throw new Error('Control is obscured: ' + ${JSON.stringify(selector)});
        return {x,y};
      })()`);
      for (const type of ['mousePressed','mouseReleased']) await client.call('Input.dispatchMouseEvent', {
        type, ...point, button:'left', buttons:type === 'mousePressed' ? 1 : 0, clickCount:1, modifiers,
      });
    };
    const pick = (id, modifiers = 0) => pointerClick(`[data-node="${id}"] .mind-map-label`, modifiers);
    const boundaryButton = '[data-action="group-boundary"]';
    await openGroup();
    const foldBranch = () => execute("document.querySelector('[data-node=a] [data-action=fold]').click()");
    await foldBranch();
    await pick('a');
    const beforeCancel = await readGroup();
    await key('Delete', 46);
    await waitForPage(client, "document.querySelector('#appDialog').open");
    assert.match(await execute("document.querySelector('#appDialogMessage').textContent"), /分支的 2 个主题/);
    await pointerClick('#appDialog footer [value=cancel]');
    await waitForPage(client, "!document.querySelector('#appDialog').open");
    assert.deepEqual(await readGroup(), beforeCancel);
    await foldBranch();
    await pick('b');
    assert.equal(await execute("Boolean(document.querySelector('[data-node=b] [data-action=toggle-boundary]'))"), false);
    await pick('a');
    await pick('b', 2);
    await execute(`(() => {
      const fetchOriginal = window.fetch.bind(window);
      window.simulatedMindMapServiceVersion = '2026.12.04.2';
      window.rejectedMindMapWrites = [];
      window.fetch = (url, options) => {
        const version = window.simulatedMindMapServiceVersion;
        if (version && url === '/api/health') return Promise.resolve(Response.json({ok:true, app_version:version}));
        if (version && url === '/api/mind-maps/${groupId}' && options?.method === 'PATCH') {
          window.rejectedMindMapWrites.push(JSON.parse(options.body));
          return Promise.resolve(Response.json({error:'思维导图版本尚不支持，请保留原文件'}, {status:400}));
        }
        return fetchOriginal(url, options);
      };
    })()`);
    await pointerClick(boundaryButton);
    const mapStatus = `document.querySelector('#mindMapOverlay [data-role=status]').textContent`;
    assert.equal(await execute('mindMapFeature.flush()'), false);
    assert.match(await execute(mapStatus), /请保留此页面，重启工作台服务后在当前页面点击「重试保存」/);
    assert.equal(await execute('window.rejectedMindMapWrites[0].version'), 3);
    const rejectedGraph = await fetch(origin + '/api/mind-maps/' + groupId).then(response => response.json());
    assert.equal(await execute('window.rejectedMindMapWrites[0].expected_revision'), rejectedGraph.revision);
    assert.equal(rejectedGraph.boundaries?.length || 0, 0);
    const prefix = 'workbench-mind-map-draft:3:' + encodeURIComponent(await execute('window.workbenchDataDir')) + ':';
    const copies = await execute(`Object.keys(localStorage).filter(key => key.startsWith(${JSON.stringify(prefix)}))
      .map(key => ({key, draft:JSON.parse(localStorage.getItem(key))}))
      .filter(({draft}) => draft.graph?.id === '${groupId}' && draft.base === '${rejectedGraph.revision}')`);
    assert.equal(copies.length, 1);
    const [{key:draftKey, draft}] = copies;
    assert.equal(draft.schema, 3);
    assert.match(draft.session, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.equal(draftKey, prefix + draft.session + ':' + groupId);
    assert.ok(Number.isSafeInteger(draft.serial) && draft.serial > 0);
    assert.deepEqual(draft.graph.boundaries, await execute('window.rejectedMindMapWrites[0].boundaries'));
    assert.deepEqual(draft.graph.boundaries.map(item => item.topics), [['a', 'b']]);
    const readDraft = () => execute(`JSON.parse(localStorage.getItem(${JSON.stringify(draftKey)}))`);
    await execute(`window.simulatedMindMapServiceVersion = '2026.12.06.1'`);
    await pointerClick('#mindMapOverlay [data-action="retry"]');
    assert.equal(await execute('mindMapFeature.flush()'), false);
    assert.equal(await execute(mapStatus), '保存失败：思维导图版本尚不支持，请保留原文件');
    assert.ok((await readDraft()).serial > draft.serial);
    await execute('window.simulatedMindMapServiceVersion = null');
    await pointerClick('#mindMapOverlay [data-action="retry"]');
    const stored = (await readGroup()).boundaries;
    assert.equal(await readDraft(), null);
    assert.equal(stored.length, 1);
    assert.deepEqual(stored[0].topics, ['a','b']);
    await openGroup();
    const border = `[data-boundary="${stored[0].id}"]`;
    assert.equal(await execute(`(() => {
      const box = document.querySelector(${JSON.stringify(border)}).getBoundingClientRect();
      const included = id => {
        const r = document.querySelector('[data-node="' + id + '"]').getBoundingClientRect();
        return box.left <= r.left && box.right >= r.right && box.top <= r.top && box.bottom >= r.bottom;
      };
      return ['a','b','detail'].every(included) && !included('root') && !included('c');
    })()`), true);
    await pick('a');
    await pick('b', 2);
    await pointerClick(boundaryButton);
    assert.equal((await readGroup()).boundaries?.length || 0, 0);
    await pointerClick('#mindMapOverlay [data-action="undo"]');
    assert.deepEqual((await readGroup()).boundaries, stored);
    await pick('root');
    await key('c', 67, 2);
    await pick('c');
    await key('v', 86, 2);
    const copiedGraph = await readGroup();
    const copiedRoot = find(copiedGraph, find(copiedGraph, 'c').children[0]);
    assert.equal(copiedGraph.boundaries.length, 2);
    assert.deepEqual(copiedGraph.boundaries[1].topics, copiedRoot.children.slice(0, 2));
    assert.notEqual(copiedGraph.boundaries[1].id, stored[0].id);

    // S2: a floating topic stays visible while its ordinary siblings are folded away.
    const folded = {...baseFixture, creation_key:'60000000000000000000000000000000', nodes:[
      {...fixture.nodes[0], collapsed:true, children:['a', 'b', 'c']},
      {id:'a', text:'A', side:'left', collapsed:false, children:[]},
      {id:'b', text:'B', side:'right', collapsed:false, children:[]},
      {id:'c', text:'C', side:'right', collapsed:false, children:[], floating:{x:260, y:120}},
    ]};
    const response = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(folded)});
    assert.equal(response.status, 201);
    const {id:foldedId, nodes:originalNodes} = await response.json();
    const remaining = [{...originalNodes[0], children:['a', 'b']}, ...originalNodes.slice(1, 3)];
    const focusedTopic = () => execute("document.activeElement.closest('.mind-map-node.selected')?.dataset.node");
    await load(foldedId);
    for (const operation of ['double delete', 'held delete', 'cut then delete']) {
      await pick('c');
      if (operation === 'held delete') {
        for (const [type, autoRepeat] of [['keyDown', false], ['keyDown', true], ['keyUp', false]]) {
          await client.call('Input.dispatchKeyEvent', {type, key:'Delete', code:'Delete', windowsVirtualKeyCode:46, autoRepeat});
        }
      } else {
        if (operation === 'cut then delete') {
          await key('x', 88, 2);
          assert.equal(await focusedTopic(), 'root', 'cut moves focus before Delete');
        } else await key('Delete', 46);
        await key('Delete', 46);
      }
      assert.deepEqual((await read(foldedId)).nodes, remaining, operation);
      assert.equal(await focusedTopic(), 'root', operation);
      await key('z', 90, 2);
      assert.deepEqual((await read(foldedId)).nodes, originalNodes, operation);
      assert.equal(await focusedTopic(), 'c', operation);
    }
    await key('z', 90, 10);
    assert.deepEqual((await read(foldedId)).nodes, remaining);
    await load(foldedId);
    assert.equal(await focusedTopic(), 'root');
    assert.deepEqual((await read(foldedId)).nodes, remaining);

    // S5: check the mode before the next click, which could itself cancel a stale source.
    const relationButton = '#mindMapOverlay [data-action="relation"]';
    const relationMode = () => execute(`document.querySelector('${relationButton}').getAttribute('aria-pressed')`);
    async function startRelation(source) {
      await pick(source);
      await pointerClick(relationButton);
      assert.equal(await relationMode(), 'true');
      assert.equal(await focusedTopic(), source);
    }
    async function openRelationFixture(index) {
      const sample = {...fixture, creation_key:String(700 + index).padEnd(32, '0')};
      const response = await fetch(origin + '/api/mind-maps', {method:'POST',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(sample)});
      assert.equal(response.status, 201);
      const graph = await response.json();
      assert.equal(await load(graph.id), true);
      return graph;
    }
    async function verifyRelations(mapId, nodes, links) {
      const stored = await read(mapId);
      assert.deepEqual(stored.nodes, nodes);
      assert.deepEqual(stored.relationships, links);
      assert.equal(await load(mapId), true);
      assert.equal(await relationMode(), 'false');
      assert.deepEqual(await read(mapId), stored);
    }
    for (const [index, operation] of ['delete-click', 'delete-enter', 'cut', 'undo'].entries()) {
      const sample = await openRelationFixture(index);
      if (operation === 'undo') {
        await pick('target');
        await key('Tab', 9);
        await type('待撤销的起点');
        await finish();
        const addedId = await focusedTopic();
        assert.ok(addedId && !find(sample, addedId));
        await startRelation(addedId);
        await key('z', 90, 2);
      } else {
        await startRelation('target');
        if (operation === 'cut') await key('x', 88, 2);
        else await key('Delete', 46);
      }
      assert.equal(await relationMode(), 'false', operation);
      if (operation === 'delete-enter') {
        await key('Enter', 13);
        assert.equal(await execute("document.activeElement.matches('.mind-map-addition')"), true);
        await key('Escape', 27);
      } else await pick('root');
      const [root, branch, leaf] = sample.nodes;
      const kept = operation === 'undo' ? sample.nodes : [{...root, children:['branch']}, branch, leaf];
      await verifyRelations(sample.id, kept, operation === 'undo' ? sample.relationships : [sample.relationships[0]]);
    }

    const linked = await openRelationFixture(4);
    for (const destination of ['target', 'leaf']) {
      await startRelation('target');
      await pick(destination);
      assert.equal(await relationMode(), 'false');
      assert.match(await execute(mapStatus), /尚未建立联系的不同主题/);
    }
    const foldLinked = async () => {
      await pick('branch');
      await pointerClick('[data-node="branch"] [data-action="fold"]');
    };
    const visibleLinks = () => execute("Array.from(document.querySelectorAll('#mindMapOverlay g[data-relation]'), el => el.dataset.relation).sort()");
    await foldLinked();
    assert.deepEqual(await visibleLinks(), []);
    await verifyRelations(linked.id, linked.nodes.map(item => item.id === 'branch' ? {...item, collapsed:true} : item), linked.relationships);
    assert.deepEqual(await visibleLinks(), []);
    await foldLinked();
    assert.deepEqual(await visibleLinks(), ['inside', 'outside']);
    await verifyRelations(linked.id, linked.nodes, linked.relationships);

    await pick('target');
    await key('Delete', 46);
    const deleted = await read(linked.id);
    await key('z', 90, 2);
    const beforeMenu = await read(linked.id);
    assert.deepEqual(beforeMenu.relationships, linked.relationships);
    const versions = await fetch(origin + '/api/mind-maps/' + linked.id + '/history').then(result => result.json());
    const snapshot = versions.find(item => item.revision === deleted.revision);
    assert.ok(snapshot);
    const ctrl = letter => key(letter, letter.toUpperCase().charCodeAt(0), 2);
    const copy = async source => { await pick(source); await ctrl('c'); };
    const paste = async target => { await pick(target); await ctrl('v'); };
    const pasteUndo = async () => { await ctrl('v'); await ctrl('z'); };
    // K3: neither the menu nor a history preview can receive tree commands.
    await copy('target');
    await startRelation('target');
    await pointerClick('#mindMapOverlay .mind-map-toolbar details summary');
    await pasteUndo();
    assert.deepEqual(await read(linked.id), beforeMenu);
    await pointerClick('#mindMapOverlay [data-action="history"]');
    await waitForPage(client, `document.querySelector('#appDialog[open] [data-app-dialog-choice="${snapshot.version}"]')`);
    await pointerClick(`[data-app-dialog-choice="${snapshot.version}"]`);
    await waitForPage(client, "document.querySelector('#appDialog[open] #appDialogConfirm')?.textContent === '恢复此版本'");
    assert.equal(await relationMode(), 'false');
    await pasteUndo();
    assert.equal(await execute("document.querySelectorAll('#mindMapOverlay [data-node]').length"), deleted.nodes.length);
    await pointerClick('#appDialogConfirm');
    await waitForPage(client, `${mapStatus} === '已恢复历史'`);
    assert.equal(await relationMode(), 'false');
    await pick('root');
    await verifyRelations(linked.id, deleted.nodes, deleted.relationships);
    console.log('S5: relation source removal, cut, undo, history restore, self/duplicate rejection and folded links passed.');

    // K1–K5: use real keyboard events and isolate each sequence in its own map.
    const disk = mapId => fetch(origin + '/api/mind-maps/' + mapId).then(response => response.json());
    const wifi = [
      ['root', 'Wi-Fi 断连排查', ['conditions', 'logs', 'results']],
      ['conditions', '复现条件', ['screen', 'frequency'], 'right'], ['screen', '屏幕状态'], ['frequency', '连接频段'],
      ['logs', '日志证据', ['kernel', 'system'], 'left'], ['kernel', '内核日志'], ['system', '系统日志'],
      ['results', '验证结果', ['old', 'fixed'], 'right'], ['old', '原版本'], ['fixed', '修复版本'],
    ].map(([id, text, children = [], side]) => ({id, text, children, side, collapsed:false}));
    async function sample(index, extra = {}) {
      const response = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...baseFixture, version:1, title:wifi[0].text, nodes:wifi, ...extra,
          creation_key:String(800 + index).padEnd(32, '0')})});
      assert.equal(response.status, 201);
      const item = await response.json();
      assert.equal(await load(item.id), true);
      await execute('window.shortcutWrites = []');
      return item;
    }
    await execute(`(() => {
      const send = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        if (options?.method !== 'PATCH' || !String(url).startsWith('/api/mind-maps/')) return send(url, options);
        const body = JSON.parse(options.body);
        const entry = {base:body.expected_revision, count:body.nodes.length};
        window.shortcutWrites.push(entry);
        const result = await send(url, options);
        entry.status = result.status;
        if (window.holdPaste && result.ok) {
          window.holdPaste = false;
          await new Promise(resolve => { window.releasePaste = resolve; });
        }
        return result;
      };
    })()`);
    const single = await sample(1);
    await copy('conditions');
    assert.deepEqual(await read(single.id), single);
    assert.deepEqual(await execute('window.shortcutWrites'), []);
    await paste('results');
    const pasted = await read(single.id);
    assert.equal(pasted.nodes.length, 13);
    assert.deepEqual(pasted.nodes.slice(0, 7), single.nodes.slice(0, 7));
    const copied = find(pasted, find(pasted, 'results').children.at(-1));
    assert.deepEqual([copied.id, ...copied.children], pasted.nodes.slice(10).map(item => item.id));
    assert.deepEqual(pasted.nodes.slice(10).map(item => item.text), wifi.slice(1, 4).map(item => item.text));
    for (const [letter, modifiers, expected] of [['z', 2, single], ['y', 2, pasted], ['z', 2, single], ['z', 10, pasted]]) {
      await key(letter, letter.toUpperCase().charCodeAt(0), modifiers);
      assert.deepEqual((await read(single.id)).nodes, expected.nodes);
    }
    assert.equal(await load(single.id), true);
    assert.deepEqual((await read(single.id)).nodes, pasted.nodes);
    await pick('conditions');
    await pointerClick('[data-node=conditions] [data-action=fold]');
    await copy('conditions');
    await paste('results');
    const foldedCopy = await read(single.id);
    assert.equal(foldedCopy.nodes.length, 16);
    assert.equal(find(foldedCopy, find(foldedCopy, 'results').children.at(-1)).collapsed, true);

    const multi = await sample(2, {version:3, boundaries:[{id:'pair', topics:['conditions', 'logs']}],
      relationships:[{id:'internal', from:'screen', to:'kernel', label:'取证'}, {id:'external', from:'system', to:'old', label:''}]});
    await copy('old');
    await pick('logs');
    await pick('conditions', 2);
    await pick('screen', 2);
    await ctrl('c');
    await ctrl('v');
    assert.match(await execute(mapStatus), /请先选择一个粘贴目标/);
    assert.deepEqual(await read(multi.id), multi);
    await paste('results');
    const forest = await read(multi.id);
    assert.equal(forest.nodes.length, 16);
    const appended = find(forest, 'results').children.slice(2);
    const [first, second] = appended.map(id => find(forest, id));
    assert.deepEqual([first.id, ...first.children, second.id, ...second.children], forest.nodes.slice(10).map(item => item.id));
    assert.deepEqual(forest.nodes.slice(10).map(item => item.text), wifi.slice(1, 7).map(item => item.text));
    assert.deepEqual(forest.boundaries.map(item => item.topics), [['conditions', 'logs'], appended]);
    assert.deepEqual(forest.relationships.map(({id, ...rest}) => rest), [
      ...multi.relationships.map(({id, ...rest}) => rest), {from:first.children[0], to:second.children[0], label:'取证'},
    ]);
    await ctrl('z');
    assert.deepEqual((await read(multi.id)).nodes, multi.nodes);
    await ctrl('y');
    assert.deepEqual((await read(multi.id)).nodes, forest.nodes);
    await verifyRelations(multi.id, forest.nodes, forest.relationships);
    await pick('screen');
    await pick('root', 2);
    await ctrl('c');
    await paste('old');
    assert.equal((await read(multi.id)).nodes.length, 32);

    const textMap = await sample(3, {version:2, nodes:wifi.map(item => item.id === 'old' ? {...item, summary:'验收概要'} : item)});
    const value = () => execute('document.activeElement.value');
    async function textUndo(original) {
      assert.equal(await value(), original);
      await execute('document.activeElement.setSelectionRange(0, 2)');
      await ctrl('c');
      await key('End', 35);
      await ctrl('v');
      assert.equal(await value(), original + original.slice(0, 2));
      await ctrl('z');
      assert.equal(await value(), original);
    }
    await pick('conditions');
    await key('F2', 113);
    await textUndo('复现条件');
    await execute("document.activeElement.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}))");
    await pasteUndo();
    await execute("document.activeElement.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}))");
    assert.equal(await value(), '复现条件');
    await type('甲');
    await finish();
    assert.equal(find(await read(textMap.id), 'conditions').text, '复现条件甲');
    await ctrl('z');
    assert.deepEqual((await read(textMap.id)).nodes, textMap.nodes);
    await pointerClick('[data-summary=old] rect');
    await key(' ', 32);
    await textUndo('验收概要');
    await key('Escape', 27);
    await pointerClick('#mindMapOverlay [data-action=outline]');
    await type('验证结果');
    await textUndo('验证结果');
    await key('Escape', 27);
    assert.deepEqual((await read(textMap.id)).nodes, textMap.nodes);

    const plain = '一级\n\t二级\n另一项';
    await pick('results');
    await key('F2', 113);
    await type(plain);
    await ctrl('a');
    await ctrl('c');
    await key('Escape', 27);
    await key('F2', 113);
    await ctrl('v');
    assert.equal(await value(), plain);
    await key('Escape', 27);
    await ctrl('v');
    const outline = await read(textMap.id);
    assert.equal(outline.nodes.length, 13);
    const [one, two, three] = outline.nodes.slice(-3);
    assert.deepEqual(find(outline, 'results').children.slice(-2), [one.id, three.id]);
    assert.deepEqual(one.children, [two.id]);
    const topics = ['甲', '乙'].map(text => ({text, parent:-1, collapsed:false}));
    for (const invalid of [{roots:[1, 0]}, {relationships:[{from:0, to:2, label:''}]}, {boundaries:[[1, 0]]}]) {
      await execute(`(() => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('application/x-workbench-mind-map-branch', ${JSON.stringify(JSON.stringify({version:2, roots:[0,1], topics, ...invalid}))});
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', {bubbles:true, cancelable:true, clipboardData}));
      })()`);
      assert.match(await execute(mapStatus), /剪贴板/);
      assert.deepEqual(await read(textMap.id), outline);
    }
    await ctrl('z');
    assert.deepEqual((await read(textMap.id)).nodes, textMap.nodes);
    await key('F2', 113);
    await type('分叉');
    await finish();
    await ctrl('y');
    assert.equal(find(await read(textMap.id), 'results').text, '分叉');

    await copy('conditions');
    await pointerClick('#mindMapOverlay [data-action=back]');
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    await pointerClick('[data-page=home]');
    await pasteUndo();
    assert.equal(find(await disk(textMap.id), 'results').text, '分叉');
    await pointerClick('[data-page=concept_maps]');
    await waitForPage(client, "document.querySelector('#newDrawing:enabled')");

    const delayed = await sample(5);
    await copy('conditions');
    await execute('window.holdPaste = true');
    await paste('results');
    await waitForPage(client, "typeof window.releasePaste === 'function'");
    const published = await disk(delayed.id);
    assert.equal(published.nodes.length, 13);
    await ctrl('z');
    await execute('window.releasePaste()');
    assert.deepEqual((await read(delayed.id)).nodes, delayed.nodes);
    assert.deepEqual(await execute('window.shortcutWrites'), [
      {base:delayed.revision, count:13, status:200}, {base:published.revision, count:10, status:200},
    ]);
    assert.equal(await load(delayed.id), true);
    assert.deepEqual((await read(delayed.id)).nodes, delayed.nodes);

    const conflict = await sample(6);
    await copy('conditions');
    const external = await fetch(origin + '/api/mind-maps/' + conflict.id, {method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...conflict, expected_revision:conflict.revision, nodes:conflict.nodes.map(node => node.id === 'fixed' ? {...node, text:'外部修改'} : node)})});
    assert.equal(external.status, 200);
    const latest = await external.json();
    await paste('results');
    assert.equal(await execute('mindMapFeature.flush()'), false);
    await ctrl('z');
    assert.equal(await execute('mindMapFeature.close()'), false);
    await new Promise(resolve => setTimeout(resolve, 1250));
    const pending = await execute(`Object.keys(localStorage).filter(k => k.startsWith(${JSON.stringify(prefix)}))
      .map(k => JSON.parse(localStorage[k])).find(draft => draft.graph.id === '${conflict.id}')`);
    assert.equal(pending.base, conflict.revision);
    assert.equal(pending.conflict, true);
    assert.deepEqual(pending.graph.nodes, conflict.nodes);
    assert.deepEqual(await disk(conflict.id), latest);
    assert.deepEqual(await execute('window.shortcutWrites'), [{base:conflict.revision, count:13, status:409}]);
    console.log('K1–K5: single and multi-branch clipboard, native text undo, invalid paste, delayed save and conflict passed.');
    console.log('Mind-map keyboard structure, clipboard, branch groups and PNG export passed.');
  } finally {
    client?.close();
    await stopProcess(browser);
    await stopProcess(server);
    fs.rmSync(temporary, {recursive:true, force:true, maxRetries:10, retryDelay:100});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
