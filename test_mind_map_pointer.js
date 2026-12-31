const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');

async function main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-tree-pointer-'));
  const baseline = process.argv.includes('--baseline');
  let server, browser, client;
  try {
    const port = await freePort();
    const debug = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const devtools = `http://127.0.0.1:${debug}`;
    server = spawn('python', ['server.py', '--disable-agent', '--port', String(port), '--data-dir', path.join(temporary, 'data')], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(origin + '/api/health');
    const fixture = {
      creation_key:randomUUID().replaceAll('-', ''), version:1, kind:'mind_map', title:'鼠标编辑验收',
      root_id:'root', project_id:null, category:'未分类', layout:'balanced', viewport:{x:0,y:0,zoom:1},
      nodes:[
        {id:'root', text:'鼠标编辑验收', children:['right','left'], collapsed:false},
        {id:'right', text:'右侧主题', children:['leaf'], collapsed:false, side:'right'},
        {id:'left', text:'左侧主题', children:[], collapsed:false, side:'left'},
        {id:'leaf', text:'原有叶节点', children:[], collapsed:false},
      ],
    };
    const creation = await fetch(origin + '/api/mind-maps', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fixture),
    });
    assert.equal(creation.status, 201);
    const original = await creation.json();
    const read = () => fetch(origin + '/api/mind-maps/' + original.id).then(response => response.json());
    async function persisted(check) {
      const deadline = Date.now() + 10000;
      let current;
      do {
        current = await read();
        if (check(current)) return current;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      throw new Error('Timed out waiting for saved graph ' + JSON.stringify(current.nodes));
    }
    browser = spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      `--remote-debugging-port=${debug}`, `--user-data-dir=${path.join(temporary, 'profile')}`, origin], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(devtools + '/json/version');
    const pages = await fetch(devtools + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await waitForPage(client, 'apiAvailable');
    await client.evaluate('applicationFeature.start().then(() => true)');
    const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
    async function center(selector) {
      return client.evaluate(`(() => {
        const element = ${find(selector)};
        const box = element.getBoundingClientRect();
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        if (!element.contains(document.elementFromPoint(x, y))) throw new Error('Element center is obscured: ' + ${JSON.stringify(selector)});
        return {x,y};
      })()`);
    }
    const mouse = (type, point, buttons, clickCount = 1, modifiers = 0) => client.call('Input.dispatchMouseEvent', {
      type, ...point, button:type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount, modifiers,
    });
    async function click(point, count = 1) {
      if (typeof point === 'string') point = await center(point);
      await mouse('mouseMoved', point, 0);
      for (let n = 1; n <= count; n++) {
        await mouse('mousePressed', point, 1, n);
        await mouse('mouseReleased', point, 0, n);
      }
    }
    async function contextClick(selector) {
      const point = await center(selector);
      await mouse('mouseMoved', point, 0);
      for (const [type, buttons] of [['mousePressed', 2], ['mouseReleased', 0]]) {
        await client.call('Input.dispatchMouseEvent', {type, ...point, button:'right', buttons, clickCount:1});
      }
    }
    async function keyPress(key, code, windowsVirtualKeyCode, modifiers = 0) {
      for (const type of ['keyDown', 'keyUp']) {
        await client.call('Input.dispatchKeyEvent', {
          type, key, code, windowsVirtualKeyCode, modifiers,
          ...(key === 'Enter' && type === 'keyDown' ? {text:'\r', unmodifiedText:'\r'} : {}),
        });
      }
    }
    const node = id => `#mindMapOverlay .mind-map-node[data-node="${id}"] .mind-map-label`;
    const button = action => `#mindMapOverlay .mind-map-toolbar [data-action="${action}"]`;
    const nodeTools = '#mindMapOverlay .mind-map-node-tools';
    const more = '#mindMapOverlay .mind-map-toolbar details';
    const inputFocused = "document.activeElement.matches('.mind-map-input')";
    async function selectText() {
      await keyPress('a', 'KeyA', 65, 2);
    }
    async function drag(fromId, toId, portion = .5, modifiers = 0) {
      const from = await center(node(fromId));
      const to = await center(node(toId));
      const bounds = await client.evaluate(`${find(node(toId))}.getBoundingClientRect().toJSON()`);
      to.y = bounds.top + bounds.height * portion;
      await client.evaluate(`(() => {
        window.mouseTrace = [];
        const trace = new AbortController();
        for (const type of ['pointerdown','pointermove','pointerleave','pointerup','pointercancel','gotpointercapture','lostpointercapture','dragstart']) {
          document.addEventListener(type, event => window.mouseTrace.push([type,event.button,event.buttons,event.pointerId,event.target.className]), {capture:true, signal:trace.signal});
        }
        window.stopMouseTrace = () => trace.abort();
        return true;
      })()`);
      await mouse('mouseMoved', from, 0);
      await mouse('mousePressed', from, 1, 1, modifiers);
      for (const fraction of [.04,.2,.55,.85,1]) {
        await mouse('mouseMoved', {x:from.x + (to.x-from.x)*fraction, y:from.y + (to.y-from.y)*fraction}, 1, 1, modifiers);
      }
      const observed = await client.evaluate(`(() => ({
        cue:document.querySelector('#mindMapOverlay .drop-child')?.dataset.node,
        before:document.querySelector('#mindMapOverlay .drop-before')?.dataset.node,
        parent:document.querySelector('#mindMapOverlay .drop-parent')?.dataset.node,
        hover:document.elementsFromPoint(${to.x},${to.y}).slice(0,4).map(item => item.className),
        marker:Boolean(document.querySelector('#mindMapOverlay .mind-map-drag-preview')),
        status:document.querySelector('#mindMapOverlay .mind-map-drag-preview')?.textContent,
        ghost:document.querySelector('#mindMapOverlay .mind-map-drag-preview')?.getBoundingClientRect().toJSON(),
        line:document.querySelector('#mindMapOverlay .mind-map-drop-line path')?.getAttribute('d'),
        origin:document.querySelector('#mindMapOverlay .mind-map-canvas').getBoundingClientRect().toJSON(),
        trace:window.mouseTrace,
      }))()`);
      await mouse('mouseReleased', to, 0, 1, modifiers);
      await client.evaluate('window.stopMouseTrace()');
      assert.equal(await client.evaluate("Boolean(document.querySelector('#mindMapOverlay .drop-child'))"), false);
      assert.equal(await client.evaluate("Boolean(document.querySelector('#mindMapOverlay .mind-map-drop-line'))"), false);
      return {...observed, to};
    }
    const ready = () => waitForPage(client, "!document.querySelector('#mindMapOverlay').hidden && document.querySelectorAll('#mindMapOverlay .mind-map-node').length >= 4");
    await click('[data-page=concept_maps]');
    const gallery = `[data-tree="${original.id}"] [data-action="open"]`;
    await waitForPage(client, find(gallery));
    await click(gallery);
    await ready();
    const outcomes = [];
    async function check(label, run) {
      try {
        await run();
        outcomes.push([label, 'PASS']);
      } catch (error) {
        if (!baseline) throw error;
        outcomes.push([label, error.message]);
      }
    }
    async function commitAtBlank() {
      const point = await client.evaluate(`(() => {
        const box = document.querySelector('.mind-map-canvas').getBoundingClientRect();
        const x = box.left + 35, y = box.top + 35;
        if (!document.elementFromPoint(x,y).matches('.mind-map-canvas')) throw new Error('Commit point is not blank canvas');
        return {x,y};
      })()`);
      await click(point);
      assert.equal(await client.evaluate(inputFocused), false);
    }
    await check('double-click unselected existing node, type, click blank and save', async () => {
      await click(node('right'), 2);
      await waitForPage(client, inputFocused, 1500);
      await selectText();
      await client.call('Input.insertText', {text:'已改名的右侧主题'});
      await commitAtBlank();
      await persisted(map => map.nodes.some(item => item.id === 'right' && item.text === '已改名的右侧主题'));
    });
    await check('drag unselected node body onto destination and save new parent', async () => {
      const observed = await drag('leaf', 'left');
      assert.equal(observed.cue, 'left', 'drop destination cue on target ' + JSON.stringify(observed));
      if (!baseline) {
        assert.ok(observed.line, 'drop destination shows a live connection');
        assert.equal(observed.status, '移入：左侧主题');
        const [endX, endY] = observed.line.split(' ').slice(-2).map(Number);
        assert.ok(Math.abs(endX + observed.origin.left - observed.ghost.right) <= 2,
          'leftward connection ends at the ghost edge');
        assert.ok(Math.abs(endY + observed.origin.top - observed.to.y) <= 2,
          'live connection follows the pointer along the target');
        const after = await center(node('left'));
        assert.ok(Math.hypot(after.x - observed.to.x, after.y - observed.to.y) <= 1, 'receiving parent stays at the drop point');
      }
      const map = await persisted(value => value.nodes.find(item => item.id === 'left').children.includes('leaf'));
      assert.deepEqual(map.nodes.find(item => item.id === 'right').children, []);
      await click('#mindMapOverlay [data-action="fit"]');
    });
    await check('toolbar add child and click blank to save', async () => {
      await click(node('right'));
      await click(button('toolbar-child'));
      await waitForPage(client, inputFocused, 1500);
      await client.call('Input.insertText', {text:'从工具栏添加'});
      await commitAtBlank();
      const map = await persisted(value => value.nodes.some(item => item.text === '从工具栏添加'));
      assert.ok(map.nodes.find(item => item.id === 'right').children.includes(map.nodes.find(item => item.text === '从工具栏添加').id));
    });
    await check('node separate add control and click blank to save', async () => {
      await click(node('left'));
      await click('#mindMapOverlay [data-action="child"]');
      await waitForPage(client, inputFocused, 1500);
      await client.call('Input.insertText', {text:'从节点旁添加'});
      await commitAtBlank();
      const map = await persisted(value => value.nodes.some(item => item.text === '从节点旁添加'));
      assert.ok(map.nodes.find(item => item.id === 'left').children.includes(map.nodes.find(item => item.text === '从节点旁添加').id));
    });
    if (!baseline) {
      await check('blank click and Escape dismiss menus until the node is selected again', async () => {
        await click(node('root'));
        assert.ok(await client.evaluate(`Boolean(${find(nodeTools)})`));
        await click(more + ' summary');
        assert.ok(await client.evaluate(`${find(more)}.open`));
        await commitAtBlank();
        assert.equal(await client.evaluate(`${find(more)}.open`), false);
        assert.equal(await client.evaluate(`Boolean(${find(nodeTools)})`), false);
        await keyPress('Enter', 'Enter', 13);
        assert.equal(await client.evaluate(inputFocused), false);
        await click(node('root'));
        await contextClick(node('root'));
        assert.ok(await client.evaluate(`Boolean(${find(nodeTools + ' details[open]')})`));
        await keyPress('Escape', 'Escape', 27);
        assert.equal(await client.evaluate(`Boolean(${find(nodeTools)})`), false);
        await click(node('root'));
        assert.ok(await client.evaluate(`Boolean(${find(nodeTools)})`));
        await keyPress('Escape', 'Escape', 27);
        assert.equal(await client.evaluate(`Boolean(${find(nodeTools)})`), false);
      });
      await check('blank canvas pans across the toolbar and saves on release', async () => {
        await click(node('root'));
        assert.ok(await client.evaluate(`Boolean(${find(nodeTools)})`));
        const canvasSelector = '#mindMapOverlay .mind-map-canvas';
        const worldSelector = '#mindMapOverlay .mind-map-world';
        const start = await client.evaluate(`(() => {
          const canvas = ${find(canvasSelector)};
          const box = canvas.getBoundingClientRect();
          const x = box.left + box.width * .6, y = box.top + 38;
          if (document.elementFromPoint(x, y) !== canvas) throw new Error('Expected a blank canvas hit');
          return {x,y};
        })()`);
        const finish = {x:start.x + 74, y:start.y - 64};
        const position = () => client.evaluate(`(() => {
          const {m41, m42} = new DOMMatrix(getComputedStyle(${find(worldSelector)}).transform);
          return {x:m41,y:m42};
        })()`);
        const before = await position();
        await mouse('mouseMoved', start, 0);
        await mouse('mousePressed', start, 1);
        assert.equal(await client.evaluate(`Boolean(${find(nodeTools)})`), false);
        await mouse('mouseMoved', finish, 1);
        assert.ok(await client.evaluate(`${find(canvasSelector)}.classList.contains('is-panning')`));
        const after = await position();
        assert.ok(Math.abs(after.x - before.x - 74) < 1 && Math.abs(after.y - before.y + 64) < 1);
        assert.equal(await client.evaluate('window.getSelection().toString()'), '');
        await mouse('mouseReleased', finish, 0);
        assert.equal(await client.evaluate(`${find(canvasSelector)}.classList.contains('is-panning')`), false);
        await persisted(map => Math.abs(map.viewport.x - after.x) < 1 && Math.abs(map.viewport.y - after.y) < 1);
        assert.equal(await client.evaluate(`Boolean(${find(nodeTools)})`), false);
        await mouse('mouseMoved', start, 0);
        await mouse('mousePressed', start, 1);
        await mouse('mouseMoved', finish, 1);
        await client.evaluate("window.dispatchEvent(new Event('blur'))");
        assert.deepEqual(await position(), after);
        assert.equal(await client.evaluate(`${find(canvasSelector)}.classList.contains('is-panning')`), false);
        await mouse('mouseReleased', finish, 0);
        await click(start, 2);
        await waitForPage(client, inputFocused, 1500);
        await keyPress('Escape', 'Escape', 27);
        await click('#mindMapOverlay [data-action="fit"]');
      });
      await check('root and self-descendant drags never propose a drop', async () => {
        for (const observed of [await drag('root', 'left'), await drag('left', 'leaf')]) {
          assert.equal(observed.cue, undefined);
          assert.ok(!observed.line);
          assert.ok(!observed.trace.some(([event]) => event === 'dragstart'));
          assert.equal(await client.evaluate('window.getSelection().toString()'), '');
        }
      });
      await check('sibling drop indicates insertion and receiving parent', async () => {
        const graph = await read();
        const sibling = graph.nodes.find(item => item.text === '从工具栏添加').id;
        const observed = await drag(sibling, 'leaf', .18);
        assert.equal(observed.before, 'leaf');
        assert.equal(observed.parent, 'left');
        assert.match(observed.status, /排在「原有叶节点」之前 · 父主题：左侧主题/);
        assert.ok(observed.line);
        await persisted(map => {
          const children = map.nodes.find(item => item.id === 'left').children;
          return children.indexOf(sibling) >= 0 && children.indexOf(sibling) + 1 === children.indexOf('leaf');
        });
        await click(button('undo'));
        await persisted(map => map.nodes.find(item => item.id === 'right').children.includes(sibling));
      });
      await check('click an existing topic to discard a blank temporary child', async () => {
        await click(node('right'));
        await click(button('toolbar-child'));
        await waitForPage(client, inputFocused, 1500);
        await click(node('left'));
        assert.equal(await client.evaluate(inputFocused), false);
        assert.ok(await client.evaluate(`${find(node('left'))}.closest('.mind-map-node').classList.contains('selected')`));
        assert.equal(await client.evaluate("document.querySelectorAll('#mindMapOverlay .mind-map-node').length"), 6);
      });
      await check('double-click another existing topic from a blank temporary child', async () => {
        await click(node('right'));
        await click(button('toolbar-child'));
        await waitForPage(client, inputFocused, 1500);
        await click(node('left'), 2);
        await waitForPage(client, inputFocused, 1500);
        assert.equal(await client.evaluate('document.activeElement.value'), '左侧主题');
        await keyPress('Escape', 'Escape', 27);
        assert.equal(await client.evaluate("document.querySelectorAll('#mindMapOverlay .mind-map-node').length"), 6);
      });
      await check('use node rename control and keep empty edits focused until valid', async () => {
        await click(node('left'));
        await click('#mindMapOverlay [data-action="rename"]');
        await waitForPage(client, inputFocused, 1500);
        await selectText();
        await keyPress('Backspace', 'Backspace', 8);
        await click(node('right'));
        assert.equal(await client.evaluate(inputFocused), true);
        await client.call('Input.insertText', {text:'已用改名按钮'});
        await commitAtBlank();
        await persisted(map => map.nodes.some(item => item.id === 'left' && item.text === '已用改名按钮'));
      });
      await check('right-click existing topic to rename, and right-click root to add', async () => {
        await contextClick(node('left'));
        await click('#mindMapOverlay [data-node="left"] details[open] [data-action="rename"]');
        await waitForPage(client, inputFocused, 1500);
        await client.call('Input.insertText', {text:'右键改名的主题'});
        await commitAtBlank();
        await persisted(map => map.nodes.some(item => item.id === 'left' && item.text === '右键改名的主题'));
        await contextClick(node('root'));
        await click('#mindMapOverlay [data-node="root"] details[open] [data-action="child"]');
        await waitForPage(client, inputFocused, 1500);
        await client.call('Input.insertText', {text:'右键新增的根子主题'});
        await commitAtBlank();
        const map = await persisted(value => value.nodes.some(item => item.text === '右键新增的根子主题'));
        assert.ok(map.nodes.find(item => item.id === 'root').children.includes(map.nodes.find(item => item.text === '右键新增的根子主题').id));
      });
      await check('use Space to edit, Shift+Enter for a literal newline, and Alt arrows to reorder', async () => {
        await click(node('leaf'));
        await keyPress(' ', 'Space', 32);
        await waitForPage(client, inputFocused, 1500);
        await client.call('Input.insertText', {text:'首行'});
        await keyPress('Enter', 'Enter', 13, 8);
        assert.equal(await client.evaluate('document.activeElement.value'), '首行\n');
        await client.call('Input.insertText', {text:'末行'});
        await commitAtBlank();
        await persisted(map => map.nodes.some(item => item.id === 'leaf' && item.text === '首行\n末行'));
        await click(node('leaf'));
        await keyPress('ArrowDown', 'ArrowDown', 40, 1);
        await persisted(map => map.nodes.find(item => item.id === 'left').children[1] === 'leaf');
        await keyPress('ArrowUp', 'ArrowUp', 38, 1);
        await persisted(map => map.nodes.find(item => item.id === 'left').children[0] === 'leaf');
      });
      await check('adding a child to a collapsed branch expands it and keeps earlier children', async () => {
        const fold = '#mindMapOverlay [data-node="right"] [data-action="fold"]';
        await mouse('mouseMoved', await center(node('right')), 0);
        assert.ok(await client.evaluate(`(() => {
          const button = ${find(fold)}, mark = button.firstElementChild.getBoundingClientRect();
          const hit = button.getBoundingClientRect(), label = ${find(node('right'))}.getBoundingClientRect();
          return getComputedStyle(button).opacity === '1' && hit.left >= label.right - 1
            && mark.height < hit.height && Math.abs((mark.top + mark.bottom - label.top - label.bottom) / 2) < 1;
        })()`));
        await click(fold);
        const before = await persisted(map => map.nodes.find(item => item.id === 'right').collapsed);
        const branch = before.nodes.find(item => item.id === 'right');
        assert.ok(await client.evaluate(`Number(${find(fold)}.textContent) >= 1 && ${find(fold)}.getAttribute('aria-expanded') === 'false'`));
        await click(node('right'));
        await click('#mindMapOverlay [data-node="right"] [data-action="child"]');
        await waitForPage(client, inputFocused, 1500);
        await client.call('Input.insertText', {text:'收起后新增'});
        await commitAtBlank();
        const after = await persisted(map => map.nodes.some(item => item.text === '收起后新增'));
        const updated = after.nodes.find(item => item.id === 'right');
        assert.equal(updated.collapsed, false);
        assert.deepEqual(updated.children, [...branch.children, after.nodes.find(item => item.text === '收起后新增').id]);
      });
      await check('right-click the node menu and choose rename at 390 pixels', async () => {
        await client.call('Emulation.setDeviceMetricsOverride', {width:390,height:900,deviceScaleFactor:1,mobile:true});
        await waitForPage(client, 'innerWidth === 390');
        await click('#mindMapOverlay [data-action="fit"]');
        await contextClick(node('root'));
        const fits = await client.evaluate(`(() => {
          const bar = document.querySelector('.mind-map-node-tools').getBoundingClientRect();
          const menu = document.querySelector('.mind-map-tool-menu').getBoundingClientRect();
          const canvas = document.querySelector('.mind-map-canvas').getBoundingClientRect();
          return bar.height < 50 && (menu.top >= bar.bottom || menu.bottom <= bar.top)
            && menu.left >= canvas.left && menu.right <= canvas.right
            && menu.top >= canvas.top && menu.bottom <= canvas.bottom;
        })()`);
        assert.ok(fits, 'open menu fits the canvas and keeps the toolbar to one row');
        await click('#mindMapOverlay [data-node="root"] details[open] [data-action="rename"]');
        await waitForPage(client, inputFocused, 1500);
        assert.equal(await client.evaluate('document.activeElement.value'), original.title);
        await keyPress('Escape', 'Escape', 27);
        await client.call('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
        await waitForPage(client, 'innerWidth === 1440');
        await click('#mindMapOverlay [data-action="fit"]');
      });
    }
    await check('return to gallery and reopen saved graph', async () => {
      await click(button('back'));
      await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
      await waitForPage(client, find('#galleryContent:not([inert]) ' + gallery));
      await click(gallery);
      await ready();
      const map = await read();
      assert.ok(map.nodes.some(item => item.id === 'right' && item.text === '已改名的右侧主题'));
      const left = map.nodes.find(item => item.id === 'left');
      assert.ok(left.children.includes('leaf'));
      for (const label of ['从工具栏添加','从节点旁添加']) {
        assert.ok(map.nodes.some(item => item.text === label));
        assert.ok((await client.evaluate("document.querySelector('#mindMapOverlay').innerText")).includes(label));
      }
    });
    await check('move a multi-selection as ordered branches, including descendants and shared boundary', async () => {
      await click(button('back'));
      const grouped = {...fixture, creation_key:randomUUID().replaceAll('-', ''), version:3,
        boundaries:[{id:'pair', topics:['alpha','beta']}],
        nodes:[
          {...fixture.nodes[0], children:['source','destination']},
          {id:'source', text:'来源', children:['alpha','beta','gamma'], collapsed:false, side:'right'},
          {id:'destination', text:'目标', children:[], collapsed:false, side:'left'},
          {id:'alpha', text:'甲', children:['detail'], collapsed:false},
          {id:'detail', text:'明细', children:[], collapsed:false},
          {id:'beta', text:'乙', children:[], collapsed:false},
          {id:'gamma', text:'丙', children:[], collapsed:false},
        ]};
      const response = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(grouped)});
      assert.equal(response.status, 201);
      const {id} = await response.json();
      const open = () => client.evaluate(`mindMapFeature.open(${JSON.stringify(id)})`);
      const disk = async () => {
        assert.equal(await client.evaluate('mindMapFeature.flush()'), true);
        return fetch(origin + '/api/mind-maps/' + id).then(result => result.json());
      };
      const children = (graph, id) => graph.nodes.find(item => item.id === id).children;
      const toggle = async id => {
        const point = await center(node(id));
        for (const type of ['mousePressed','mouseReleased']) await client.call('Input.dispatchMouseEvent', {
          ...point, type, button:'left', buttons:type === 'mousePressed' ? 1 : 0, clickCount:1, modifiers:2,
        });
      };
      const selected = () => client.evaluate("Array.from(document.querySelectorAll('.mind-map-node.selected'), el => el.dataset.node).sort()");
      await open();
      await click(node('beta'));
      await toggle('alpha');
      assert.deepEqual(await selected(), ['alpha','beta']);
      const blocked = await drag('beta', 'detail');
      assert.ok(!blocked.cue && !blocked.line);
      assert.deepEqual(children(await disk(), 'source'), ['alpha','beta','gamma']);
      const reorder = await drag('alpha', 'gamma', .85, 2);
      assert.equal(reorder.parent, 'source');
      assert.ok(reorder.line);
      assert.deepEqual(children(await disk(), 'source'), ['gamma','alpha','beta']);
      await click(button('undo'));
      assert.deepEqual(children(await disk(), 'source'), ['alpha','beta','gamma']);
      await click(node('beta'));
      await toggle('alpha');
      const move = await drag('beta', 'destination');
      assert.equal(move.cue, 'destination');
      assert.ok(move.line);
      assert.match(move.status, /2/);
      const after = await disk();
      assert.deepEqual(children(after, 'destination'), ['alpha','beta']);
      assert.deepEqual(children(after, 'source'), ['gamma']);
      assert.deepEqual(children(after, 'alpha'), ['detail']);
      assert.deepEqual(after.boundaries, grouped.boundaries);
      assert.deepEqual(await selected(), ['alpha','beta']);
      await click(button('undo'));
      assert.deepEqual((await disk()).nodes, grouped.nodes);
      await click(button('redo'));
      await disk();
      await open();
      assert.deepEqual(children(await disk(), 'destination'), ['alpha','beta']);
      await client.call('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
      await client.evaluate("document.body.classList.add('dark')");
      await click('#mindMapOverlay [data-action="fit"]');
      await click(node('alpha'));
      await toggle('beta');
      async function dragIntoBlank(modifiers = 0) {
        const from = await center(node('beta'));
        const to = await client.evaluate(`(() => {
          const canvas = document.querySelector('.mind-map-canvas');
          const rect = canvas.getBoundingClientRect();
          for (const dx of [90,-90,140,-140]) {
            const point = {x:${from.x} + dx,y:${from.y} + 40};
            if (point.x > rect.left && point.x < rect.right && point.y < rect.bottom &&
                document.elementFromPoint(point.x, point.y) === canvas) return point;
          }
          throw new Error('No blank drop point');
        })()`);
        for (const [type, point, buttons] of [['mousePressed',from,1],['mouseMoved',to,1],['mouseReleased',to,0]]) {
          await client.call('Input.dispatchMouseEvent', {type, ...point, button:type === 'mouseMoved' ? 'none' : 'left',
            buttons, modifiers, clickCount:1});
        }
      }
      await dragIntoBlank(1);
      const positions = graph => ['alpha','beta'].map(id => graph.nodes.find(item => item.id === id).floating);
      const first = positions(await disk());
      assert.ok(first.every(Boolean));
      await dragIntoBlank();
      const second = positions(await disk());
      assert.ok(Math.abs(second[0].x - first[0].x) > 10);
      assert.ok(Math.abs((second[0].x - first[0].x) - (second[1].x - first[1].x)) < .01);
      assert.ok(Math.abs((second[0].y - first[0].y) - (second[1].y - first[1].y)) < .01);
    });
    for (const [label, result] of outcomes) console.log(`${label}: ${result}`);
  } catch (error) {
    if (client?.navigationEvents.length) console.error(client.navigationEvents);
    throw error;
  } finally {
    client?.close();
    await stopProcess(browser);
    await stopProcess(server);
    assert.equal(path.dirname(temporary), os.tmpdir());
    fs.rmSync(temporary, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
