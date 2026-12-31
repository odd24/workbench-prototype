const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');
const {galleryControls} = require('./test_drawing_gallery_workflows');

async function main() {
  const shots = process.argv[2] && path.resolve(process.argv[2]);
  if (shots) fs.mkdirSync(shots, {recursive:true});
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-map-presentation-'));
  let server, browser, client;
  try {
    const port = await freePort();
    const debug = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const debuggerOrigin = `http://127.0.0.1:${debug}`;
    server = spawn('python', ['server.py', '--disable-agent', '--port', String(port), '--data-dir', path.join(base, 'data')], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(origin + '/api/health');
    browser = spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      `--remote-debugging-port=${debug}`, `--user-data-dir=${path.join(base, 'profile')}`, origin], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(debuggerOrigin + '/json/version');
    const pages = await fetch(debuggerOrigin + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await waitForPage(client, 'apiAvailable');
    await client.evaluate('applicationFeature.start().then(() => true)');
    const select = selector => `document.querySelector(${JSON.stringify(selector)})`;
    const click = selector => client.evaluate(`${select(selector)}.click()`);
    const pointerClick = async selector => {
      const point = await client.evaluate(`(() => {
        const bounds = ${select(selector)}.getBoundingClientRect();
        return {x:bounds.left + bounds.width / 2, y:bounds.top + bounds.height / 2};
      })()`);
      await client.call('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', clickCount:1});
      await client.call('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', clickCount:1});
    };
    const button = action => `#mindMapOverlay [data-action="${action}"]`;
    const text = value => client.call('Input.insertText', {text:value});
    const key = async (name, code, modifiers = 0) => {
      for (const type of ['keyDown', 'keyUp']) await client.call('Input.dispatchKeyEvent', {type, key:name, code:name, windowsVirtualKeyCode:code, modifiers});
    };
    const enter = () => key('Enter', 13, 2);
    const guide = '#mindMapOverlay .mind-map-keyboard-guide';
    const guideVisible = `${select(guide)}.getBoundingClientRect().width > 0`;
    await click('[data-page=concept_maps]');
    await waitForPage(client, select('#newDrawing:enabled'));
    assert.deepEqual(await fetch(origin + '/api/mind-maps').then(response => response.json()), []);
    await galleryControls(client).newMind();
    await waitForPage(client, "document.activeElement.matches('.mind-map-input')");
    assert.ok(await client.evaluate(`${select(button('toolbar-sibling'))}.disabled`), 'root cannot have a sibling');
    await text('产品发布计划');
    await client.evaluate('document.activeElement.setSelectionRange(1, 3)');
    await pointerClick(button('keyboard-guide'));
    await waitForPage(client, guideVisible);
    const guideText = await client.evaluate(`${select(guide)}.innerText`);
    for (const term of ['Tab','Enter','Shift','Esc','概要','多选']) assert.ok(guideText.includes(term), term);
    await key('Escape', 27);
    assert.deepEqual(await client.evaluate(`(() => {
      const el = document.activeElement;
      return [el.matches('.mind-map-input'), el.value, el.selectionStart, el.selectionEnd];
    })()`), [true,'产品发布计划',1,3], 'consulting shortcuts preserves the draft and text selection');
    await pointerClick(button('toolbar-child'));
    await waitForPage(client, "document.activeElement.matches('.mind-map-input') && document.querySelector('#mindMapOverlay [data-role=title]').textContent === '产品发布计划'");
    for (const [index, [branch, first, second]] of [
      ['发布准备', '产品与文档核对', '上线检查清单'],
      ['推广沟通', '客户通知', '团队培训'],
      ['上线验证', '核心流程巡检', '反馈收集与复盘'],
    ].entries()) {
      if (index) await pointerClick(button('toolbar-sibling'));
      await text(branch);
      await pointerClick(button('toolbar-child'));
      await text(first);
      await pointerClick(button('toolbar-sibling'));
      await text(second);
      await enter();
      await key('ArrowLeft', 37);
    }
    await click(button('back'));
    await waitForPage(client, select('[data-tree]'));
    const [summary] = await fetch(origin + '/api/mind-maps').then(response => response.json());
    const map = await fetch(origin + '/api/mind-maps/' + summary.id).then(response => response.json());
    const nodes = new Map(map.nodes.map(node => [node.id, node]));
    const branches = nodes.get(map.root_id).children.map(id => nodes.get(id));
    assert.equal(nodes.size, 10);
    assert.deepEqual(branches.map(node => [node.text, node.children.length, node.side]), [
      ['发布准备', 2, 'right'], ['推广沟通', 2, 'left'], ['上线验证', 2, 'right'],
    ]);
    await click('[data-tree] [data-action=open]');
    await waitForPage(client, "!document.querySelector('#mindMapOverlay').hidden && document.querySelectorAll('#mindMapOverlay [data-node]').length === 10");
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await click(`.mind-map-node[data-node="${branches[1].children[0]}"] .mind-map-label`);
    await key(' ', 32);
    await client.evaluate("document.querySelector('.mind-map-world svg path').dataset.reflowProbe = 'present'");
    await text('短文');
    assert.ok(await client.evaluate("document.querySelector('.mind-map-world svg path[data-reflow-probe]')?.isConnected"),
      'short text that fits the minimum node width preserves the current layout');
    await key('Escape', 27);
    async function draftPlacement() {
      return client.evaluate(`(() => {
        const input = document.activeElement;
        if (!input.matches('.mind-map-input')) throw new Error('New topic lost editing focus');
        const rect = input.getBoundingClientRect();
        const labels = [...document.querySelectorAll('#mindMapOverlay .mind-map-label')];
        const overlaps = labels.filter(label => {
          const other = label.getBoundingClientRect();
          return Math.min(rect.right,other.right) > Math.max(rect.left,other.left) + 1 &&
            Math.min(rect.bottom,other.bottom) > Math.max(rect.top,other.top) + 1;
        }).map(label => label.textContent);
        const connected = [...document.querySelectorAll('.mind-map-world svg > path:not(.mind-map-underline)')].some(line => {
          const end = line.getPointAtLength(line.getTotalLength()).matrixTransform(line.getScreenCTM());
          return end.x >= rect.left - 3 && end.x <= rect.right + 3 && end.y >= rect.top - 3 && end.y <= rect.bottom + 3;
        });
        return {overlaps,connected};
      })()`);
    }
    for (const layout of ['balanced','right','left','down']) {
      await pointerClick(button('format'));
      await client.evaluate(`(() => {
        const control = document.querySelector('[data-format="layout"]');
        control.value = ${JSON.stringify(layout)};
        control.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      await pointerClick(button('format-close'));
      await click(button('fit'));
      await pointerClick('.mind-map-node-root .mind-map-label');
      const edgeCount = () => client.evaluate("document.querySelectorAll('.mind-map-world svg > path:not(.mind-map-underline)').length");
      const priorEdges = await edgeCount();
      await key('Tab', 9);
      assert.deepEqual(await draftPlacement(), {overlaps:[],connected:true}, layout + ' empty child');
      assert.equal(await edgeCount(), priorEdges + 1, layout + ' previews an additional tree edge');
      await text('待确认的子主题'.repeat(12));
      assert.deepEqual(await draftPlacement(), {overlaps:[],connected:true}, layout + ' wrapped child');
      if (layout === 'down') {
        const at = await client.evaluate("document.activeElement.closest('[data-node]').getBoundingClientRect().toJSON()");
        await enter();
        const after = await client.evaluate("document.querySelector('.mind-map-node.selected').getBoundingClientRect().toJSON()");
        assert.ok(Math.max(Math.abs(at.x-after.x), Math.abs(at.y-after.y), Math.abs(at.width-after.width), Math.abs(at.height-after.height)) <= 1,
          'committed topic keeps the location and size of its draft');
        await click(button('undo'));
      } else await key('Escape', 27);
      assert.equal(await edgeCount(), priorEdges);
      assert.equal(await client.evaluate("document.querySelectorAll('.mind-map-node').length"), 10);
    }
    await pointerClick(button('format'));
    await client.evaluate("(() => {const s = document.querySelector('[data-format=layout]'); s.value='balanced'; s.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await pointerClick(button('format-close'));
    for (const width of [1440, 390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:900, deviceScaleFactor:1, mobile:width < 500});
      await waitForPage(client, `innerWidth === ${width} && innerHeight === 900`);
      await click(button('fit'));
      await waitForPage(client, "/已自动保存|已读取/.test(document.querySelector('#mindMapOverlay [role=status]').textContent)");
      const outside = await client.evaluate(`(() => {
        const canvas = document.querySelector('.mind-map-canvas').getBoundingClientRect();
        return [...document.querySelectorAll('#mindMapOverlay .mind-map-node')].flatMap(node => {
          const bounds = node.getBoundingClientRect();
          if (bounds.left >= canvas.left && bounds.right <= canvas.right
            && bounds.top >= canvas.top && bounds.bottom <= canvas.bottom) return [];
          return [{node:node.textContent, bounds:bounds.toJSON(), canvas:canvas.toJSON()}];
        });
      })()`);
      assert.deepEqual(outside, [], `node boxes outside the ${width}px fitted canvas`);
      for (const dark of [false, true]) {
        await client.evaluate(`document.body.classList.toggle('dark', ${dark})`);
        await client.evaluate('document.fonts.ready.then(() => true)');
        const typeSizes = await client.evaluate(`['root','branch','topic'].map(type =>
          getComputedStyle(document.querySelector('.mind-map-node-' + type + ' .mind-map-label')).fontSize)`);
        assert.deepEqual(typeSizes, ['24px', '18px', '15px']);
        assert.ok(await client.evaluate("document.querySelector('.mind-map-zoom').getBoundingClientRect().width > 0"), 'zoom controls are visible');
        assert.ok(await client.evaluate("document.querySelector('.mind-map-canvas').clientHeight > 350"), 'canvas remains usable under toolbar');
        assert.ok(await client.evaluate("document.querySelector('#mindMapOverlay').getBoundingClientRect().right === innerWidth"), 'overlay fills viewport width');
        await pointerClick(button('keyboard-guide'));
        await waitForPage(client, guideVisible);
        assert.ok(await client.evaluate(`(() => {
          const panel = ${select(guide)};
          const rect = panel.getBoundingClientRect();
          return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1;
        })()`), `shortcut guide fits ${width}px dark=${dark}`);
        const guideList = select(guide + ' .mind-map-keyboard-list');
        await client.evaluate(`${guideList}.focus()`);
        await key('End', 35);
        await waitForPage(client, `${guideList}.scrollTop + ${guideList}.clientHeight >= ${guideList}.scrollHeight - 2`);
        await pointerClick(button('close-keyboard-guide'));
        await waitForPage(client, `!(${guideVisible})`);
        if (shots) {
          const screenshot = await client.call('Page.captureScreenshot', {format:'png'});
          fs.writeFileSync(path.join(shots, `mind-map-${width}-${dark ? 'dark' : 'light'}.png`), Buffer.from(screenshot.data, 'base64'));
        }
      }
    }

    await pointerClick('.mind-map-node-branch .mind-map-label');
    await pointerClick(button('actual-size'));
    assert.equal(await client.evaluate(select(button('actual-size')) + '.textContent'), '100%');
    const offset = await client.evaluate(`(() => {
      const topic = document.querySelector('.mind-map-node-branch.selected').getBoundingClientRect();
      const canvas = document.querySelector('.mind-map-canvas').getBoundingClientRect();
      return Math.max(Math.abs(topic.left + topic.width / 2 - canvas.left - canvas.width / 2),
        Math.abs(topic.top + topic.height / 2 - canvas.top - canvas.height / 2));
    })()`);
    assert.ok(offset <= 1, 'actual size centers the selected branch');

    const downloads = path.join(base, 'downloads');
    fs.mkdirSync(downloads);
    await client.call('Browser.setDownloadBehavior', {behavior:'allow', downloadPath:downloads});
    await client.evaluate("document.body.classList.remove('dark')");
    await click('#mindMapOverlay .mind-map-toolbar details summary');
    await click(button('png'));
    await client.evaluate(`if (!${select('#mindMapOverlay .mind-map-toolbar details')}.open) ${select('#mindMapOverlay .mind-map-toolbar details summary')}.click()`);
    await click(button('json'));
    const png = path.join(downloads, '产品发布计划.png');
    const json = path.join(downloads, '产品发布计划.json');
    const completedDownload = async (file, parse) => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        try {
          const parsed = parse(fs.readFileSync(file));
          if (parsed) return parsed;
        } catch (error) {
          if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('Download did not finish: ' + file);
    };
    const pixels = await completedDownload(png, bytes => bytes.subarray(-8, -4).toString() === 'IEND' && bytes);
    assert.equal(pixels.subarray(1, 4).toString(), 'PNG');
    assert.ok(pixels.readUInt32BE(16) > 390);
    const portable = await completedDownload(json, bytes => JSON.parse(bytes));
    assert.deepEqual(portable.nodes, map.nodes);
    assert.equal(Object.hasOwn(portable, 'revision'), false);
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
    const formatValue = (selector, value) => client.evaluate(`(() => {
      const control = ${select(selector)};
      control.value = ${JSON.stringify(value)};
      control.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await pointerClick(button('outline'));
    await text('上线检查');
    await waitForPage(client, "document.querySelectorAll('.mind-map-outline [data-outline-id]').length === 1");
    await key('Enter', 13);
    const active = await client.evaluate("document.querySelector('.mind-map-node.selected').dataset.node");
    assert.equal(nodes.get(active).text, '上线检查清单');
    await pointerClick(button('format'));
    await pointerClick('#mindMapOverlay [data-theme="forest"]');
    await formatValue('[data-format="font"]', 'serif');
    await formatValue('[data-format="layout"]', 'down');
    await click('.mind-map-custom-colors summary');
    await formatValue('[data-palette="background"]', '#f3f7f2');
    await formatValue('[data-palette="0"]', '#226694');
    await pointerClick(button('format-node'));
    await formatValue('[data-format="font_size"]', '28');
    await formatValue('[data-format="text_color"]', '#0a2040');
    await formatValue('[data-format="fill_color"]', '#e4ecff');
    await formatValue('[data-format="shape"]', 'pill');
    await formatValue('[data-format="bold"]', 'true');
    await formatValue('[data-format="italic"]', 'true');
    await pointerClick(button('format-copy'));
    const other = map.nodes.find(node => node.text === '上线验证');
    await click(`.mind-map-node[data-node="${other.id}"] .mind-map-label`);
    await pointerClick(button('format-paste'));
    await pointerClick(button('format-close'));
    await click(button('back'));
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    const styled = await fetch(origin + '/api/mind-maps/' + summary.id).then(response => response.json());
    assert.equal(styled.font, 'serif');
    assert.equal(styled.layout, 'down');
    assert.equal(styled.theme, 'forest');
    assert.equal(styled.palette.background, '#f3f7f2');
    assert.equal(styled.palette.colors[0], '#226694');
    assert.deepEqual(styled.nodes.find(node => node.id === active).style,
      {font_size:28, text_color:'#0a2040', fill_color:'#e4ecff', shape:'pill', bold:true, italic:true});
    assert.deepEqual(styled.nodes.find(node => node.id === other.id).style, styled.nodes.find(node => node.id === active).style);
    await waitForPage(client, select('#galleryContent:not([inert]) [data-tree]'));
    await click('[data-tree] [data-action=open]');
    await waitForPage(client, "!document.querySelector('#mindMapOverlay').hidden && document.querySelectorAll('.mind-map-node').length === 10");
    const label = `.mind-map-node[data-node="${active}"] .mind-map-label`;
    assert.equal(await client.evaluate(`getComputedStyle(${select(label)}).fontSize`), '28px');
    assert.equal(await client.evaluate(`getComputedStyle(${select(label)}).color`), 'rgb(10, 32, 64)');
    assert.equal(await client.evaluate(`getComputedStyle(${select(label)}).fontStyle`), 'italic');
    const edited = '上线检查清单，包含一段需要在原主题内换行的中文补充说明'.repeat(3);
    const appearance = `(element => {
      const css = getComputedStyle(element);
      return [css.width, css.height, css.borderRadius, css.backgroundColor, css.color,
        css.font, css.padding, css.textAlign];
    })`;
    await click(label);
    const beforeEdit = await client.evaluate(`${appearance}(${select(label)})`);
    await key(' ', 32);
    const input = `.mind-map-node[data-node="${active}"] .mind-map-input`;
    assert.deepEqual(await client.evaluate(`${appearance}(${select(input)})`), beforeEdit);
    assert.deepEqual(await client.evaluate(`(() => {
      const input = ${select(input)};
      const css = getComputedStyle(input);
      return [input === document.activeElement, input.selectionStart, input.selectionEnd,
        css.borderTopWidth, css.outlineWidth, Boolean(input.parentElement.querySelector('.mind-map-node-tools'))];
    })()`), [true, 0, '上线检查清单'.length, '0px', '1px', false]);
    await text(edited);
    assert.ok(await client.evaluate(`(() => {
      const input = ${select(input)};
      const css = getComputedStyle(input);
      return input === document.activeElement && input.selectionStart === input.value.length &&
        input.offsetHeight === input.parentElement.offsetHeight &&
        input.offsetWidth === input.parentElement.offsetWidth &&
        input.offsetHeight > parseFloat(${JSON.stringify(beforeEdit[1])}) &&
        input.scrollHeight <= input.clientHeight + 1;
    })()`), 'long text reflows the topic and remains visible in the matching textarea');
    await enter();
    await click(button('back'));
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    await waitForPage(client, select('#galleryContent:not([inert]) [data-tree]'));
    await click('[data-tree] [data-action=open]');
    await waitForPage(client, `!document.querySelector('#mindMapOverlay').hidden && ${select(label)}?.textContent.replaceAll('\\n', '') === ${JSON.stringify(edited)}`);
    const styledDownloads = path.join(base, 'styled-downloads');
    fs.mkdirSync(styledDownloads);
    await client.call('Browser.setDownloadBehavior', {behavior:'allow', downloadPath:styledDownloads});
    await click('#mindMapOverlay .mind-map-toolbar details summary');
    await click(button('png'));
    const styledPng = await completedDownload(path.join(styledDownloads, '产品发布计划.png'), bytes => bytes.subarray(-8, -4).toString() === 'IEND' && bytes);
    const sample = await client.evaluate(`(async () => {
      const img = new Image();
      img.src = 'data:image/png;base64,${styledPng.toString('base64')}';
      await img.decode();
      const context = document.createElement('canvas').getContext('2d');
      context.drawImage(img, 0, 0);
      return [...context.getImageData(0, 0, 1, 1).data];
    })()`);
    assert.deepEqual(sample, [243,247,242,255], 'PNG uses the custom paper color');
    await pointerClick(button('fit'));
    if (shots) {
      await pointerClick(button('format'));
      const capture = await client.call('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(path.join(shots, 'styled-map.png'), Buffer.from(capture.data, 'base64'));
    }
    await client.call('Emulation.setDeviceMetricsOverride', {width:390, height:780, deviceScaleFactor:1, mobile:true});
    if (await client.evaluate("document.querySelector('.mind-map-format').hidden")) await pointerClick(button('format'));
    const bounds = await client.evaluate("document.querySelector('.mind-map-format').getBoundingClientRect().toJSON()");
    assert.ok(bounds.left >= 0 && bounds.right <= 390 && bounds.bottom <= 780);
    await pointerClick(button('outline'));
    assert.ok(await client.evaluate("document.querySelector('.mind-map-format').hidden && !document.querySelector('.mind-map-outline').hidden"));
    await waitForPage(client, "document.querySelector('#mindMapOverlay [data-role=status]').textContent === '已自动保存'");
    await client.evaluate('window.previousMapPage = true');
    await client.call('Page.navigate', {url:origin + '/?item=mind_map&itemId=' + summary.id});
    await waitForPage(client, "!window.previousMapPage && !document.querySelector('#mindMapOverlay').hidden && document.querySelectorAll('.mind-map-node').length === 10 && !document.querySelector('#appDialog').open");
    await pointerClick(button('back'));
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden && !location.search.includes('itemId=')");
    console.log('Mind-map presentation passed: gallery, outline, four display combinations, formatted nodes, layout, style copy, save/reopen and PNG colors.');
    if (shots) {
      fs.writeFileSync(path.join(shots, '产品发布计划.png'), pixels);
      console.log(shots);
    }
  } catch (error) {
    if (client) console.error(await client.evaluate("({active:document.activeElement.outerHTML.slice(0,300), text:document.body.innerText.slice(-1800)})").catch(() => ''));
    throw error;
  } finally {
    client?.close();
    await stopProcess(browser);
    await stopProcess(server);
    assert.equal(path.dirname(base), os.tmpdir());
    fs.rmSync(base, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
