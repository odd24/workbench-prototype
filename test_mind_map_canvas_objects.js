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
    const mouse = (type, {x, y}, buttons, button, clickCount = 1, modifiers = 0) => client.call('Input.dispatchMouseEvent', {
      type, x, y, button, buttons, clickCount, modifiers,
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
      await waitForPage(client, find('#galleryContent:not([inert]) ' + gallery));
      await click(gallery);
      await waitForPage(client, `${find(node('root'))} && !document.querySelector('#mindMapOverlay').hidden`);
    }
    await click('[data-page=concept_maps]');
    await open();

    async function toggleTopic(id) {
      const point = await center(node(id));
      await mouse('mousePressed', point, 1, 'left', 1, 2);
      await mouse('mouseReleased', point, 0, 'left', 1, 2);
    }
    const selectedTopics = () => client.evaluate("Array.from(document.querySelectorAll('.mind-map-node.selected'), el => el.dataset.node).sort()");
    await click(node('left'));
    await toggleTopic('right');
    assert.deepEqual(await selectedTopics(), ['left', 'right']);
    await toggleTopic('right');
    assert.deepEqual(await selectedTopics(), ['left']);
    await click(node('right'));
    assert.deepEqual(await selectedTopics(), ['right']);
    const marquee = await client.evaluate(`(() => {
      const labels = ['root', 'right'].map(id =>
        document.querySelector('[data-node="' + id + '"] .mind-map-label').getBoundingClientRect());
      return {
        from:{x:Math.min(...labels.map(box => box.left)) - 10, y:Math.min(...labels.map(box => box.top)) - 12},
        to:{x:Math.max(...labels.map(box => box.right)) + 10, y:Math.max(...labels.map(box => box.bottom)) + 12}
      };
    })()`);
    const beforeDrag = await client.evaluate("document.querySelector('.mind-map-world').style.transform");
    await mouse('mousePressed', marquee.from, 1, 'left', 1, 8);
    await mouse('mouseMoved', marquee.to, 1, 'none', 1, 8);
    await mouse('mouseReleased', marquee.to, 0, 'left', 1, 8);
    assert.deepEqual(await selectedTopics(), ['right', 'root']);
    assert.equal(await client.evaluate("document.querySelector('.mind-map-world').style.transform"), beforeDrag);
    await click(action('format'));
    await click(action('format-node'));
    await client.evaluate(`const bold = document.querySelector('[data-format="bold"]');
      bold.value = 'true'; bold.dispatchEvent(new Event('change', {bubbles:true})); true`);
    await saved('批量设置粗体', graph => graph.nodes.filter(item => item.style?.bold).map(item => item.id).sort().join() === 'right,root');
    await click(action('format-close'));
    await click(action('undo'));
    await saved('一次撤销批量格式', graph => !graph.nodes.some(item => item.style?.bold));
    await click(node('left'));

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
    await click(action('back'));
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    const endpoint = origin + '/api/mind-maps/' + original.id;
    const existing = await fetch(endpoint).then(response => response.json());
    existing.nodes.find(item => item.id === 'right').summary = '已有概要';
    const update = await fetch(endpoint, {method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...existing, expected_revision:existing.revision})});
    assert.equal(update.status, 200);
    await open();
    const summaryBox = '[data-summary="right"] rect';
    const editingSummary = "document.activeElement.matches('.mind-map-summary-input')";
    await click(summaryBox);
    await waitForPage(client, find('[data-summary="right"][aria-pressed="true"]'));
    assert.equal(await client.evaluate(`getComputedStyle(${find('[data-summary="right"]')}).outlineStyle`), 'none');
    await key(' ', 32);
    await waitForPage(client, editingSummary);
    assert.deepEqual(await client.evaluate(`(() => {
      const input = document.activeElement;
      const box = ${find(summaryBox)}.getBoundingClientRect();
      const field = input.getBoundingClientRect();
      const style = getComputedStyle(input);
      return {
        offsets:['x', 'y', 'width', 'height'].map(key => Math.round(field[key] - box[key]) || 0),
        outline:style.outlineStyle,
        left:parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
        top:parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth),
      };
    })()`), {offsets:[0, 0, 0, 0], outline:'none', left:8, top:5});
    await client.evaluate('document.activeElement.select()');
    await client.call('Input.insertText', {text:'已有概要加字'});
    const grown = await client.evaluate(`(() => {
      const input = document.activeElement;
      const width = ${find(summaryBox)}.width.baseVal.value;
      return {width, clientWidth:input.clientWidth, clientHeight:input.clientHeight, value:input.value};
    })()`);
    assert.ok(grown.value === '已有概要加字' && grown.clientWidth > grown.width
      && grown.clientWidth < grown.width + 40 && grown.clientHeight <= 28,
      JSON.stringify(grown));
    await client.evaluate('document.activeElement.select()');
    const longSummary = '这是一段用于检查概要原位编辑尺寸的中文。'.repeat(5);
    await client.call('Input.insertText', {text:longSummary});
    assert.equal(await client.evaluate(`(() => {
      const input = document.activeElement;
      return input.matches('.mind-map-summary-input') && input.value === ${JSON.stringify(longSummary)}
        && input.clientHeight > 28 && input.scrollHeight <= input.clientHeight + 1;
    })()`), true);
    await client.evaluate('document.activeElement.select()');
    await client.call('Input.insertText', {text:'取消的输入'});
    await key('Escape', 27);
    assert.equal(await client.evaluate(`${find('[data-summary="right"] text')}.textContent`), '已有概要');
    await click(summaryBox, 2);
    await waitForPage(client, editingSummary);
    await client.evaluate('document.activeElement.select()');
    await client.call('Input.insertText', {text:'选中后编辑的概要'});
    await client.evaluate(`const input = document.activeElement;
      input.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
      input.dispatchEvent(new KeyboardEvent('keydown', {bubbles:true,key:'Enter',isComposing:true}));
      input.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true})); true`);
    assert.equal(await client.evaluate(editingSummary), true);
    await client.call('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await key('Enter', 13);
    const summaryText = graph => graph.nodes.find(item => item.id === 'right').summary;
    await saved('修改已有概要', graph => summaryText(graph) === '选中后编辑的概要');
    await click(action('undo'));
    await saved('撤销概要修改', graph => summaryText(graph) === '已有概要');
    await click(action('redo'));
    await saved('重做概要修改', graph => summaryText(graph) === '选中后编辑的概要');
    await click(action('back'));
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    await open();
    assert.equal(await client.evaluate(`${find('[data-summary="right"] text')}.textContent`), '选中后编辑的概要');
    await client.evaluate("document.body.classList.add('dark')");
    await client.call('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
    await click(action('fit'));
    await click(summaryBox);
    assert.equal(await client.evaluate(`getComputedStyle(${find('[data-summary="right"]')}).outlineStyle`), 'none');
    await key('x', 88);
    await waitForPage(client, editingSummary + " && document.activeElement.value === 'x'");
    await key('Escape', 27);
    await click(summaryBox);
    await key('Delete', 46);
    await saved('删除概要并保留主题', graph => !summaryText(graph));
    await click(action('undo'));
    await saved('撤销删除概要', graph => summaryText(graph) === '选中后编辑的概要');
    console.log('Mind-map canvas objects passed: multi-selection, summary editing, dragging, relations, reload, and undo.');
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
