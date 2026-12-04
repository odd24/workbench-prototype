'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');

async function main() {
  const temporaryRoot = fs.realpathSync(os.tmpdir());
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'workbench-tree-objects-'));
  let server, browser, client;
  try {
    const [port, debug] = await Promise.all([freePort(), freePort()]);
    const origin = `http://127.0.0.1:${port}`, devtools = `http://127.0.0.1:${debug}`;
    server = spawn('python', ['server.py', '--disable-agent', '--port', String(port), '--data-dir',
      path.join(temporary, 'data')], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(origin + '/api/health');
    const creation = await fetch(origin + '/api/mind-maps', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
        version:1, kind:'mind_map', creation_key:randomUUID().replaceAll('-', ''), title:'画布对象验收',
        root_id:'root', project_id:null, category:'未分类', layout:'balanced', viewport:{x:0,y:0,zoom:1},
        nodes:[
          {id:'root', text:'画布对象验收', children:['left', 'right'], collapsed:false},
          {id:'left', text:'左侧主题', children:[], collapsed:false, side:'left'},
          {id:'right', text:'右侧主题', children:[], collapsed:false, side:'right'},
        ],
      }),
    });
    assert.equal(creation.status, 201);
    const original = await creation.json();
    async function saved(description, predicate) {
      const deadline = Date.now() + 10000;
      let value;
      do {
        value = await fetch(origin + '/api/mind-maps/' + original.id).then(response => response.json());
        if (predicate(value)) return value;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      assert.fail(`${description}未保存。磁盘内容 ${JSON.stringify(value)}`);
    }
    browser = spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run',
      '--disable-background-networking', `--remote-debugging-port=${debug}`,
      `--user-data-dir=${path.join(temporary, 'profile')}`, origin], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(devtools + '/json/version');
    const pages = await fetch(devtools + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await waitForPage(client, 'apiAvailable');
    await client.evaluate('applicationFeature.start().then(() => true)');

    const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
    const node = id => `.mind-map-node[data-node="${id}"] .mind-map-label`;
    const action = name => `#mindMapOverlay [data-action="${name}"]`;
    const gallery = `[data-tree="${original.id}"] [data-action="open"]`;
    const center = selector => client.evaluate(`(() => {
      const element = ${find(selector)};
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      if (!element.contains(document.elementFromPoint(x, y))) {
        const hit = document.elementFromPoint(x, y);
        throw new Error('Element center is obscured: ' + ${JSON.stringify(selector)} + ' at ' + x + ', ' + y +
          ' by ' + (hit?.outerHTML.slice(0, 200) || 'viewport') + '; menu bounds ' +
          JSON.stringify(element.closest('details')?.getBoundingClientRect()));
      }
      return {x,y};
    })()`);
    const blank = (fractionX, fractionY) => client.evaluate(`(() => {
      const canvas = document.querySelector('.mind-map-canvas');
      const box = canvas.getBoundingClientRect();
      const x = box.left + box.width * ${fractionX}, y = box.top + box.height * ${fractionY};
      if (document.elementFromPoint(x, y) !== canvas) throw new Error('Point is not blank canvas');
      const view = new DOMMatrixReadOnly(getComputedStyle(canvas.querySelector('.mind-map-world')).transform);
      return {x,y,worldX:(x - box.left - view.e) / view.a,worldY:(y - box.top - view.f) / view.a,zoom:view.a};
    })()`);
    const mouse = (type, {x, y}, buttons, button, clickCount = 1) => client.call('Input.dispatchMouseEvent', {
      type, x, y, button, buttons, clickCount,
    });
    async function click(point, count = 1, button = 'left') {
      if (typeof point === 'string') point = await center(point);
      await mouse('mouseMoved', point, 0, 'none');
      for (let n = 1; n <= count; n++) {
        await mouse('mousePressed', point, button === 'left' ? 1 : 2, button, n);
        await mouse('mouseReleased', point, 0, button, n);
      }
    }
    async function drag(from, to) {
      await mouse('mouseMoved', from, 0, 'none');
      await mouse('mousePressed', from, 1, 'left');
      for (const ratio of [.12, .4, .8, 1]) {
        await mouse('mouseMoved', {x:from.x + (to.x - from.x) * ratio, y:from.y + (to.y - from.y) * ratio}, 1, 'none');
      }
      await mouse('mouseReleased', to, 0, 'left');
    }
    async function key(key, windowsVirtualKeyCode, modifiers = 0) {
      for (const type of ['keyDown', 'keyUp']) await client.call('Input.dispatchKeyEvent', {
        type, key, code:key, windowsVirtualKeyCode, modifiers,
      });
    }
    async function open() {
      await waitForPage(client, find(gallery));
      await click(gallery);
      await waitForPage(client, `${find(node('root'))} && !document.querySelector('#mindMapOverlay').hidden`);
    }
    await click('[data-page=concept_maps]');
    await open();

    const nearRight = await client.evaluate(`(() => {
      const rect = ${find(node('right'))}.getBoundingClientRect();
      const x = rect.right + 7, y = rect.top + rect.height / 2;
      if (document.elementFromPoint(x, y) !== document.querySelector('.mind-map-canvas'))
        throw new Error('Expected blank canvas beside the right topic');
      return {x, y};
    })()`);
    await drag(await center(node('left')), nearRight);
    await saved('拖到目标边缘即归入分支', graph => graph.nodes.find(item => item.id === 'right').children.includes('left'));
    await click(action('undo'));
    await saved('撤销边缘拖放', graph => graph.nodes.find(item => item.id === 'root').children.includes('left'));

    const start = await blank(.63, .25);
    await click(start, 2);
    await waitForPage(client, "document.activeElement.matches('.mind-map-addition')");
    await client.call('Input.insertText', {text:'自由主题'});
    await key('Enter', 13, 2);
    const added = await saved('创建自由主题', graph => graph.nodes.some(item => item.text === '自由主题'));
    const floating = added.nodes.find(item => item.text === '自由主题');
    assert.equal(added.version, 2);
    assert.ok(added.nodes.find(item => item.id === 'root').children.includes(floating.id));
    const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 2, `${actual} != ${expected}`);
    closeTo(floating.floating.x, start.worldX);
    closeTo(floating.floating.y, start.worldY);

    const from = await center(node(floating.id)), to = await blank(.75, .78);
    await drag(from, to);
    const moved = (await saved('移动自由主题', graph => graph.nodes.find(item => item.id === floating.id)
      ?.floating?.x !== floating.floating.x)).nodes.find(item => item.id === floating.id).floating;
    closeTo(moved.x, floating.floating.x + (to.x - from.x) / to.zoom);
    closeTo(moved.y, floating.floating.y + (to.y - from.y) / to.zoom);
    await drag(await center(node(floating.id)), await center(node('right')));
    const attached = await saved('自由主题移回树', graph => graph.nodes.find(item => item.id === 'right').children.includes(floating.id));
    assert.equal(attached.nodes.find(item => item.id === floating.id).floating, undefined);
    await click(action('undo'));
    await saved('撤销移回树', graph => graph.nodes.find(item => item.id === floating.id)?.floating?.y === moved.y);

    await click(node('left'));
    await click(action('relation'));
    await click(node(floating.id));
    const linked = await saved('新增联系', graph => graph.relationships?.length === 1);
    const [relation] = linked.relationships;
    assert.deepEqual([relation.from, relation.to], ['left', floating.id]);
    const group = `g[data-relation="${relation.id}"]`;
    const relationPoint = () => client.evaluate(`(() => {
      const group = ${find(group)};
      const path = group.querySelector('.mind-map-relation-hit');
      for (const fraction of [.5, .4, .6, .3, .7]) {
        const point = path.getPointAtLength(path.getTotalLength() * fraction).matrixTransform(path.getScreenCTM());
        if (group.contains(document.elementFromPoint(point.x, point.y))) return {x:point.x,y:point.y};
      }
      throw new Error('No clickable point on relationship');
    })()`);
    const dialog = '#appDialog[open]';
    const confirm = () => click(dialog + ' #appDialogConfirm');
    await click(await relationPoint());
    await waitForPage(client, find(dialog + ' #appDialogInput'));
    const input = find(dialog + ' #appDialogInput');
    await client.evaluate(`${input}.focus(); ${input}.select()`);
    await client.call('Input.insertText', {text:'相关验证'});
    await confirm();
    await saved('联系说明', graph => graph.relationships?.[0]?.label === '相关验证');
    await click(action('back'));
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    await open();
    assert.equal(await client.evaluate(`${find(group)}.getAttribute('aria-label')`), '相关验证');
    const reopened = (await saved('重开保留自由坐标', graph => graph.nodes.find(item => item.id === floating.id)?.floating?.y === moved.y))
      .nodes.find(item => item.id === floating.id).floating;
    assert.deepEqual(reopened, moved);

    await click(await relationPoint());
    await waitForPage(client, input);
    await client.evaluate(`${input}.focus(); ${input}.select()`);
    await key('Backspace', 8);
    await confirm();
    await saved('清空可选联系说明', graph => graph.relationships?.[0]?.label === '');

    await click(node(floating.id));
    await click(`[data-node="${floating.id}"] details summary`);
    const menu = find(`[data-node="${floating.id}"] details[open] .mind-map-tool-menu`);
    await waitForPage(client, `(() => {
      const popup = ${menu};
      const bounds = popup?.getBoundingClientRect();
      const canvas = document.querySelector('.mind-map-canvas').getBoundingClientRect();
      return Boolean(bounds && bounds.height > 0 && bounds.top >= canvas.top && bounds.bottom <= canvas.bottom &&
        popup.closest('.mind-map-node-tools').style.getPropertyValue('--mind-tool-menu-height'));
    })()`);
    const scroll = await client.evaluate(`(() => {
      const details = ${menu};
      const {left, top, width, height} = details.getBoundingClientRect();
      return details.scrollHeight > details.clientHeight ? {x:left + width / 2, y:top + height / 2} : null;
    })()`);
    if (scroll) {
      await mouse('mouseMoved', scroll, 0, 'none');
      await waitForPage(client, `${menu}.matches(':hover')`);
      await client.evaluate(`window.menuWheelReceived = new Promise(resolve => {
        document.addEventListener('wheel', event => resolve(${menu}.contains(event.target)), {once:true, passive:true});
      }); true`);
      await client.call('Input.dispatchMouseEvent', {type:'mouseWheel', ...scroll, deltaY:300, deltaX:0});
      assert.ok(await client.evaluate('Promise.race([window.menuWheelReceived, new Promise(r => setTimeout(() => r(false), 2000))])'),
        'wheel reaches the open topic menu');
      await waitForPage(client, `${menu}.scrollTop > 0`);
    }
    await click(`[data-node="${floating.id}"] details[open] [data-action="delete"]`);
    await saved('删除关联节点和联系', graph => !graph.nodes.some(item => item.id === floating.id) && !graph.relationships?.length);
    await click(action('undo'));
    await saved('撤销删除关联节点和联系', graph => graph.nodes.some(item => item.id === floating.id) && graph.relationships?.[0]?.id === relation.id);
    await click(await relationPoint(), 1, 'right');
    await waitForPage(client, find(dialog));
    await confirm();
    await saved('右键删除联系', graph => !graph.relationships?.length);
    assert.equal(await client.evaluate(`Boolean(${find(group)})`), false);
    console.log('Mind-map canvas objects passed: floating topics, dragging, relations, reload, and undo.');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    client?.close();
    await Promise.all([stopProcess(browser), stopProcess(server)]);
    assert.equal(path.dirname(fs.realpathSync(temporary)), temporaryRoot);
    fs.rmSync(temporary, {recursive:true, force:true, maxRetries:8, retryDelay:200});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
