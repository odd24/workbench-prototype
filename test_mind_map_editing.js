const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');

async function completedDownload(file, complete) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const data = fs.readFileSync(file);
      if (complete(data)) return data;
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error.code) && !(error instanceof SyntaxError)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('等待完整下载超时 ' + path.basename(file));
}

const completePng = bytes => bytes.length >= 12 && bytes.subarray(-8, -4).toString() === 'IEND';

async function main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-mind-map-editing-'));
  const appPort = await freePort(), debugPort = await freePort();
  const origin = 'http://127.0.0.1:' + appPort;
  const server = childProcess.spawn(process.env.PYTHON || 'python',
    ['server.py', '--data-dir', path.join(temporary, 'data'), '--port', String(appPort), '--disable-agent'],
    {windowsHide:true, stdio:'ignore'});
  let browser, client;
  try {
    await waitForHttp(origin + '/api/health');
    browser = childProcess.spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      '--remote-debugging-port=' + debugPort, '--user-data-dir=' + path.join(temporary, 'profile'), origin], {windowsHide:true, stdio:'ignore'});
    const debug = 'http://127.0.0.1:' + debugPort;
    await waitForHttp(debug + '/json/version');
    const pages = await fetch(debug + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
    await waitForPage(client, 'apiAvailable');
    const execute = expression => client.evaluate(expression);
    const click = selector => execute(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const toolbar = action => click(`#mindMapOverlay [data-action="${action}"]`);
    const count = () => execute("document.querySelectorAll('#mindMapOverlay [data-node]').length");
    const node = (id, action = 'select') => `#mindMapOverlay [data-node="${id}"] [data-action="${action}"]`;
    const key = async (name, code, modifiers = 0) => {
      for (const type of ['keyDown','keyUp']) await client.call('Input.dispatchKeyEvent', {type, key:name, code:name, windowsVirtualKeyCode:code, modifiers});
    };
    const fixtureNode = (id, text, children, side) => ({id, text, children, collapsed:false, side});
    const fixture = {
      creation_key:'80808080808080808080808080808080', version:1, kind:'mind_map', title:'思维导图编辑验收',
      project_id:null, category:'未分类', root_id:'11111111-2222-4333-8444-555555555555', layout:'balanced',
      viewport:{x:0, y:0, zoom:1},
      nodes:[
        fixtureNode('11111111-2222-4333-8444-555555555555', '思维导图编辑验收', ['right','left','last']),
        fixtureNode('right', '复现条件', ['one','two'], 'right'),
        fixtureNode('left', '日志证据', ['three','four'], 'left'),
        fixtureNode('last', '验证结果', ['five','six'], 'right'),
        fixtureNode('one', '环境信息'.repeat(60) + '尾字核验', []), fixtureNode('two', '连接频段', []),
        fixtureNode('three', '内核日志', []), fixtureNode('four', '系统日志', []),
        fixtureNode('five', '原版本', []), fixtureNode('six', '修复版本', []),
      ],
    };
    const created = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fixture)});
    assert.equal(created.status, 201, await created.clone().text());
    const {id} = await created.json();
    const read = () => fetch(origin + '/api/mind-maps/' + id).then(response => response.json());
    const persisted = async () => {
      assert.equal(await execute('mindMapFeature.flush()'), true);
      return read();
    };
    await execute(`(async () => { await applicationFeature.start(); await setPage('concept_maps'); await mindMapFeature.open(${JSON.stringify(id)}); })()`);
    assert.equal(await count(), 10);

    // MM-08c: grow one branch while its opposite branch and the tree topology stay unchanged.
    await click(node('right'));
    await key('F2', 113);
    const links = "Array.from(document.querySelectorAll('.mind-map-world svg > path:not(.mind-map-underline)'))";
    const geometry = () => execute(`${links}.map(path => path.getAttribute('d'))`);
    const initial = await geometry();
    assert.equal(initial.length, 9);
    await execute(`(() => {
      const input = document.activeElement, paths = ${links};
      const left = document.querySelector('#mindMapOverlay [data-node=left]');
      const label = left.querySelector('.mind-map-label'), fold = left.querySelector('.mind-map-fold');
      input.setSelectionRange(4, 4);
      window.inputProbe = () => [
        input === document.activeElement, input.value, input.selectionStart, input.selectionEnd,
        paths.every(path => path.isConnected), left.isConnected && label.isConnected && fold.isConnected,
      ];
    })()`);
    await client.call('Input.insertText', {text:'新'});
    assert.deepEqual(await execute('inputProbe()'), [true, '复现条件新', 5, 5, true, true]);
    const single = await geometry();
    assert.notDeepEqual(single, initial);
    const insertion = '长中文换行'.repeat(18) + '尾字';
    await execute(`(() => {
      const input = document.activeElement;
      input.setRangeText(${JSON.stringify(insertion)}, 2, 4, 'select');
      input.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertReplacementText'}));
    })()`);
    const edited = '复现' + insertion + '新';
    assert.deepEqual(await execute('inputProbe()'), [true, edited, 2, 2 + insertion.length, true, true]);
    const wrapped = await geometry();
    assert.notDeepEqual(wrapped, single);
    await key('Enter', 13, 2);
    assert.deepEqual(await geometry(), wrapped, 'committed paths match the live preview');
    assert.equal((await persisted()).nodes.find(item => item.id === 'right').text, edited);
    await key('z', 90, 2);
    assert.equal(await execute(`mindMapFeature.open(${JSON.stringify(id)})`), true);
    assert.equal((await read()).nodes.find(item => item.id === 'right').text, '复现条件');
    assert.equal(await execute(`document.querySelector(${JSON.stringify(node('right'))}).textContent`), '复现条件');
    await execute('delete window.inputProbe');

    const compositionCases = [
      {label:'Enter candidate held past compositionend', key:'Enter', candidate:{key:'Enter', code:'Enter', isComposing:true}},
      {label:'Process/229 and physical Enter, release reported as Process', key:'Enter', candidate:{key:'Process', code:'Enter', keyCode:229}},
      {label:'Tab candidate released before compositionend', key:'Tab', candidate:{key:'Process', code:'Tab', keyCode:229}, releaseFirst:true},
      {label:'mouse confirms candidate', key:'Enter', pointer:true},
      {label:'digit confirms candidate', key:'Enter', candidate:{key:'2', code:'Digit2', isComposing:true}, releaseFirst:true},
      {label:'IME hides confirmation keydown', key:'Enter', invisibleCandidate:true},
    ];
    for (const scenario of compositionCases) {
      await click(node('right'));
      await key('F2', 113);
      const result = await execute(`(async () => {
        const {key, candidate, releaseFirst, pointer, invisibleCandidate} = ${JSON.stringify(scenario)};
        const input = document.activeElement;
        function dispatch(type, properties) {
          const event = new KeyboardEvent(type, {...properties, bubbles:true, cancelable:true});
          input.dispatchEvent(event);
          return event.defaultPrevented;
        }
        input.value = '中文候选';
        input.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
        const yielded = !candidate || !dispatch('keydown', candidate);
        if (candidate && releaseFirst) dispatch('keyup', candidate);
        if (pointer) input.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        input.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true,data:input.value}));
        let held = true;
        if (candidate && !releaseFirst) {
          await new Promise(resolve => setTimeout(resolve, 80));
          held = dispatch('keydown', {key, code:key, repeat:false}) && document.activeElement === input;
          dispatch('keyup', {key:candidate.key, code:candidate.code});
        }
        if (invisibleCandidate) {
          held = dispatch('keydown', {key, code:key}) && document.activeElement === input;
          dispatch('keyup', {key, code:key});
        }
        const handled = dispatch('keydown', {key, code:key});
        const advanced = document.activeElement !== input && document.activeElement.matches('.mind-map-input');
        return {yielded, held, handled, advanced};
      })()`);
      assert.deepEqual(result, {yielded:true, held:true, handled:true, advanced:true}, scenario.label);
      await key('Escape', 27);
      assert.equal(await count(), 10);
      await toolbar('undo');
    }

    const spaceCases = [
      {label:'observed Space confirmation, then delayed Enter and Enter repeats', action:'confirm', delay:1600},
      {label:'later text input clears Space confirmation', action:'input'},
      {label:'new composition clears Space confirmation', action:'composition'},
      {label:'pointer reposition clears Space confirmation', action:'pointer'},
      {label:'Tab still adds a child', action:'tab'},
      {label:'Ctrl+Enter still commits to selection', action:'commit'},
    ];
    for (const scenario of spaceCases) {
      await click(node('right'));
      await key('F2', 113);
      const result = await execute(`(async () => {
        const {action, delay} = ${JSON.stringify(scenario)};
        const input = document.activeElement;
        function dispatch(type, properties) {
          const event = new KeyboardEvent(type, {...properties, bubbles:true, cancelable:true});
          input.dispatchEvent(event);
          return event.defaultPrevented;
        }
        function composition(action) {
          input.dispatchEvent(new CompositionEvent('composition' + action, {bubbles:true}));
        }
        composition('start');
        const space = {key:'Process', code:'Space', keyCode:229};
        const yielded = !dispatch('keydown', {...space, isComposing:true});
        input.dispatchEvent(new InputEvent('beforeinput', {bubbles:true, isComposing:true, inputType:'insertCompositionText'}));
        input.value = '空格选择候选';
        input.dispatchEvent(new InputEvent('input', {bubbles:true, isComposing:true, inputType:'insertCompositionText'}));
        composition('end');
        dispatch('keyup', space);
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        const enter = {key:'Enter', code:'Enter', keyCode:13};
        let held = true;
        if (action === 'confirm') {
          held = dispatch('keydown', enter) && document.activeElement === input && input.value === '空格选择候选';
          held = dispatch('keydown', {...enter, repeat:true}) && document.activeElement === input && held;
          dispatch('keyup', enter);
        } else if (action === 'input') {
          input.value += '!';
          input.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertText'}));
        } else if (action === 'composition') {
          composition('start');
          const digit = {key:'Process', code:'Digit2', keyCode:229};
          dispatch('keydown', {...digit, isComposing:true});
          composition('end');
          dispatch('keyup', digit);
        } else if (action === 'pointer') {
          input.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        }
        const command = action === 'tab' ? {key:'Tab', code:'Tab'} : {...enter, ctrlKey:action === 'commit'};
        const handled = dispatch('keydown', command);
        const expectedFocus = action === 'commit' ? '.mind-map-label' : '.mind-map-input';
        const advanced = document.activeElement !== input && document.activeElement.matches(expectedFocus);
        return {yielded, held, handled, advanced};
      })()`);
      assert.deepEqual(result, {yielded:true, held:true, handled:true, advanced:true}, scenario.label);
      if (scenario.action !== 'commit') await key('Escape', 27);
      assert.equal(await count(), 10);
      await toolbar('undo');
    }

    const drag = async (source, target, cue) => {
      await click(node(source));
      const center = selector => execute(`(() => {const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};})()`);
      const start = await center(node(source, 'drag'));
      const end = await center(node(target));
      const mouse = (type, point, buttons) => client.call('Input.dispatchMouseEvent', {type, ...point, button:buttons || type === 'mouseReleased' ? 'left' : 'none', buttons, clickCount:1});
      await mouse('mouseMoved', start, 0);
      await mouse('mousePressed', start, 1);
      await mouse('mouseMoved', end, 1);
      assert.equal(await execute("Boolean(document.querySelector('#mindMapOverlay .drop-child'))"), cue);
      await mouse('mouseReleased', end, 0);
      assert.equal(await execute("Boolean(document.querySelector('#mindMapOverlay .drop-child'))"), false);
    };
    await drag('right', 'two', false);
    assert.deepEqual((await persisted()).nodes.find(item => item.id === fixture.root_id).children, ['right','left','last']);
    await drag('left', 'right', true);
    let graph = await persisted();
    assert.deepEqual(graph.nodes.find(item => item.id === 'right').children, ['one','two','left']);
    assert.deepEqual(graph.nodes.find(item => item.id === 'left').children, ['three','four']);
    await toolbar('undo');
    assert.deepEqual((await persisted()).nodes.find(item => item.id === fixture.root_id).children, ['right','left','last']);

    await click(node('two'));
    await click('#mindMapOverlay [data-node=two] details summary');
    await click(node('two','up'));
    assert.deepEqual((await persisted()).nodes.find(item => item.id === 'right').children, ['two','one']);
    await toolbar('undo');
    await click('#mindMapOverlay [data-node=two] details summary');
    await click(node('two','parent'));
    await waitForPage(client, "document.querySelector('#appDialogOptions [data-app-dialog-choice=left]')");
    await click('#appDialogOptions [data-app-dialog-choice=left]');
    await waitForPage(client, "!document.querySelector('#appDialog').open");
    assert.deepEqual((await persisted()).nodes.find(item => item.id === 'left').children, ['three','four','two']);
    await toolbar('undo');

    await click(node('left','fold'));
    assert.equal(await count(), 8);
    assert.equal(await execute(`document.querySelector(${JSON.stringify(node('left','fold'))}).getAttribute('aria-label')`), '展开，含 2 个隐藏主题');
    await click(node('left'));
    await key('Delete', 46);
    await waitForPage(client, "document.querySelector('#appDialog').open");
    assert.match(await execute("document.querySelector('#appDialogMessage').textContent"), /3 个主题/);
    await click('#appDialogConfirm');
    await waitForPage(client, "document.querySelectorAll('#mindMapOverlay [data-node]').length === 7");
    await toolbar('undo');
    assert.equal(await count(), 8);
    await toolbar('redo');
    assert.equal(await count(), 7);
    await toolbar('undo');
    assert.equal(await count(), 8);
    await toolbar('layout');
    graph = await persisted();
    assert.equal(graph.layout, 'right');
    assert.equal(graph.nodes.find(item => item.id === 'left').side, 'left');
    assert.equal(graph.nodes.find(item => item.id === 'left').collapsed, true);

    const downloads = path.join(temporary, 'downloads');
    fs.mkdirSync(downloads);
    await client.call('Browser.setDownloadBehavior', {behavior:'allow', downloadPath:downloads});
    await client.call('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:1, mobile:false});
    const panY = await execute("document.querySelector('.mind-map-canvas').getBoundingClientRect().bottom - 8");
    await client.call('Input.dispatchMouseEvent', {type:'mousePressed', x:12, y:panY, button:'left', buttons:1, clickCount:1});
    await client.call('Input.dispatchMouseEvent', {type:'mouseMoved', x:370, y:panY, button:'left', buttons:1});
    await client.call('Input.dispatchMouseEvent', {type:'mouseReleased', x:370, y:panY, button:'left', buttons:0, clickCount:1});
    assert.equal(await execute(`(() => {
      const rect = document.querySelector(${JSON.stringify(node('one'))}).getBoundingClientRect();
      return rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight;
    })()`), true, 'the reference topic is outside the narrow canvas viewport');
    await toolbar('png');
    await toolbar('json');
    const png = path.join(downloads, fixture.title + '.png'), json = path.join(downloads, fixture.title + '.json');
    const bitmap = await completedDownload(png, completePng);
    assert.equal(bitmap.subarray(1, 4).toString(), 'PNG');
    assert.ok(bitmap.readUInt32BE(16) > 400);
    assert.ok(bitmap.readUInt32BE(20) > 600, 'long visible text occupies multiple lines in the export');
    const exported = JSON.parse(await completedDownload(json, bytes => Boolean(JSON.parse(bytes))));
    assert.equal(exported.nodes.length, 10);
    assert.equal(exported.nodes.find(item => item.id === 'left').collapsed, true);
    assert.equal(exported.nodes.find(item => item.id === 'one').text.endsWith('尾字核验'), true);
    assert.equal(Object.hasOwn(exported, 'revision'), false);

    const firstPng = path.join(downloads, 'collapsed.png');
    fs.renameSync(png, firstPng);
    await click(node('left','fold'));
    assert.equal(await count(), 10);
    await toolbar('png');
    const expanded = await completedDownload(png, completePng);
    assert.equal(expanded.subarray(1, 4).toString(), 'PNG');
    assert.ok(expanded.readUInt32BE(20) >= bitmap.readUInt32BE(20));
    assert.notDeepEqual(bitmap, expanded);
    const evidence = process.env.WORKBENCH_MIND_MAP_EVIDENCE;
    if (evidence) {
      fs.copyFileSync(firstPng, path.join(evidence, 'mind-map-collapsed.png'));
      fs.copyFileSync(png, path.join(evidence, 'mind-map-expanded.png'));
      fs.copyFileSync(json, path.join(evidence, 'mind-map-full-tree.json'));
    }

    await toolbar('history');
    await waitForPage(client, "document.querySelector('#appDialogOptions [data-app-dialog-choice]')");
    await click('#appDialogOptions [data-app-dialog-choice]:last-child');
    await waitForPage(client, "document.querySelector('#appDialogTitle').textContent.startsWith('恢复')");
    assert.equal(await count(), 10);
    assert.equal(await execute("document.querySelectorAll('#mindMapOverlay .mind-map-label:not(:disabled)').length"), 0);
    await click('#appDialogConfirm');
    await waitForPage(client, "document.querySelector('#mindMapOverlay [data-role=status]').textContent === '已恢复历史'");
    graph = await read();
    assert.equal(graph.layout, 'balanced');
    assert.equal(graph.nodes.length, 10);
    assert.equal(graph.nodes.find(item => item.id === 'left').collapsed, false);
    for (const width of [1440,390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:844, deviceScaleFactor:1, mobile:false});
      for (const dark of [false,true]) {
        await execute(`document.body.classList.toggle('dark', ${dark})`);
        await toolbar('fit');
        await click(node('right'));
        const inside = await execute(`(() => {
          const rect = document.querySelector(${JSON.stringify(node('right','child'))}).getBoundingClientRect();
          const canvas = document.querySelector('.mind-map-canvas').getBoundingClientRect();
          return rect.left >= canvas.left && rect.right <= canvas.right && rect.top >= canvas.top && rect.bottom <= canvas.bottom;
        })()`);
        assert.equal(inside, true, `add child control at ${width}px, dark=${dark}`);
        if (evidence) {
          const {data} = await client.call('Page.captureScreenshot', {format:'png'});
          fs.writeFileSync(path.join(evidence, `mind-map-${width}-${dark ? 'dark' : 'light'}.png`), Buffer.from(data, 'base64'));
        }
      }
    }

    // L4: editing can briefly change the on-screen transform without saving a new viewport.
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:900, deviceScaleFactor:1, mobile:false});
    const transform = "new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.mind-map-world')).transform)";
    const view = () => execute(`((m) => [m.e, m.f, m.a])(${transform})`);
    for (const zoom of [.2, 1, 3]) {
      const sample = {...fixture, creation_key:String(zoom * 100).padStart(32, '0'), title:'视野',
        viewport:{x:250, y:380, zoom}, root_id:'root', layout:'right',
        nodes:[fixtureNode('root', '视野', ['a']), fixtureNode('a', '原主题', [], 'right')]};
      const response = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(sample)});
      assert.equal(response.status, 201);
      const {id:mapId} = await response.json();
      const get = (suffix = '') => fetch(origin + '/api/mind-maps/' + mapId + suffix).then(result => result.json());
      const open = () => execute(`mindMapFeature.open('${mapId}')`);
      assert.equal(await open(), true);
      let changes = 0;
      for (const [command, code, target] of [['F2', 113, 'a'], ['Tab', 9, 'root']]) {
        for (const cancel of [true, false]) {
          const scenario = `${zoom} ${command} ${cancel ? 'cancel' : 'commit'}`;
          await click(node(target));
          const before = await view();
          await key(command, code);
          const prefix = '中文\n'.repeat(cancel ? 42 : 1);
          await client.call('Input.insertText', {text:prefix});
          await client.call('Input.imeSetComposition', {text:'选词', selectionStart:2, selectionEnd:2});
          await client.call('Input.insertText', {text:'选词'});
          const ending = command === 'F2' ? '\n改名' : '\n新增';
          await client.call('Input.insertText', {text:ending});
          const text = prefix + '选词' + ending;
          const state = await execute(`(() => {
            const input = document.activeElement, style = getComputedStyle(input);
            const bounds = document.querySelector('.mind-map-canvas').getBoundingClientRect();
            const rect = input.getBoundingClientRect(), scale = ${transform}.a;
            const line = input.value.split('\\n').length - 1;
            const y = rect.top + (parseFloat(style.paddingTop) + (line + .5) * parseFloat(style.lineHeight) - input.scrollTop) * scale;
            return {size:parseFloat(style.fontSize) * scale, text:input.value, caret:input.selectionEnd,
              visible:y >= bounds.top && y < bounds.bottom && rect.left >= bounds.left && rect.right <= bounds.right};
          })()`);
          assert.equal(state.text, text, scenario);
          assert.equal(state.caret, text.length, scenario);
          assert.ok(state.visible && state.size >= 13.99, scenario + ' ' + JSON.stringify(state));
          if (zoom >= 1) assert.equal(state.size, 18 * zoom, scenario);
          if (zoom === .2 && cancel) {
            await new Promise(resolve => setTimeout(resolve, 900));
            assert.equal((await get('/history')).length, changes, scenario);
            assert.deepEqual((await get()).viewport, sample.viewport, scenario);
          }
          if (cancel) await key('Escape', 27);
          else await key('Enter', 13, 2);
          assert.deepEqual(await view(), before, scenario);
          assert.equal(await execute('mindMapFeature.flush()'), true);
          if (!cancel) changes++;
          assert.equal((await get('/history')).length, changes, scenario);
          const result = await get();
          assert.deepEqual(result.viewport, sample.viewport, scenario);
          assert.equal(result.nodes.length, changes === 2 ? 3 : 2, scenario);
          if (!cancel) assert.equal(result.nodes.at(-1).text, text, scenario);
        }
      }
      assert.equal(await open(), true);
      assert.equal(await count(), 3);
      if (zoom === .2) {
        await click(node('a'));
        await key('F2', 113);
        const temporaryScale = (await view())[2];
        await client.call('Input.dispatchMouseEvent', {type:'mouseWheel', x:90, y:260, deltaX:0, deltaY:-100});
        await waitForPage(client, `${transform}.a > ${temporaryScale}`);
        const manual = await view();
        await key('Escape', 27);
        assert.deepEqual(await view(), manual);
        assert.equal(await execute('mindMapFeature.flush()'), true);
        assert.ok(Math.abs((await get()).viewport.zoom - manual[2]) < .00001);
        assert.equal((await get('/history')).length, changes + 1);
      }
    }
    console.log('Mind-map browser editing, exports and temporary edit zoom passed.');
  } finally {
    client?.close();
    await stopProcess(browser);
    await stopProcess(server);
    assert.equal(path.dirname(temporary), os.tmpdir());
    fs.rmSync(temporary, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
