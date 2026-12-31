const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');
const {galleryControls} = require('./test_drawing_gallery_workflows');

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-tree-check-'));
  const port = await freePort(), debug = await freePort(), origin = `http://127.0.0.1:${port}`;
  const server = childProcess.spawn('python', ['server.py', '--data-dir', path.join(base, 'data'), '--port', String(port), '--disable-agent'], {windowsHide:true, stdio:'ignore'});
  const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-mind-map-shots-'));
  let browser, client;
  try {
    await waitForHttp(origin + '/api/health');
    browser = childProcess.spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking', `--remote-debugging-port=${debug}`, `--user-data-dir=${path.join(base, 'profile')}`, origin], {stdio:'ignore', windowsHide:true});
    await waitForHttp(`http://127.0.0.1:${debug}/json/version`);
    const pages = await fetch(`http://127.0.0.1:${debug}/json/list`).then(r => r.json());
    client = new DevToolsClient(pages.find(p => p.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await waitForPage(client, 'apiAvailable');
    await client.evaluate('applicationFeature.start().then(() => true)');
    await client.evaluate("document.querySelector('[data-page=concept_maps]').click()");
    const {newMind} = galleryControls(client);
    const click = selector => client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const key = async (name, code, modifiers = 0) => {
      for (const type of ['keyDown','keyUp']) await client.call('Input.dispatchKeyEvent', {type, key:name, code:name, windowsVirtualKeyCode:code, modifiers});
    };
    await newMind();
    await waitForPage(client, "document.activeElement.closest('#mindMapOverlay')");
    await client.call('Input.insertText', {text:'   '});
    await key('Enter', 13, 2);
    assert.match(await client.evaluate("document.querySelector('#mindMapOverlay [data-role=status]').textContent"), /请输入主题文字/);
    await key('Escape', 27);
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden");
    assert.deepEqual(await fetch(origin + '/api/mind-maps').then(r => r.json()), []);
    await newMind();
    await waitForPage(client, "document.activeElement.matches('.mind-map-input')");
    await client.call('Input.insertText', {text:'Wi-Fi 断连排查'});
    for (const [i, branch] of [['复现条件','屏幕状态','连接频段'],['日志证据','内核日志','系统日志'],['验证结果','原版本','修复版本']].entries()) {
      if (i) await key('ArrowLeft', 37);
      await key(i ? 'Enter' : 'Tab', i ? 13 : 9);
      await client.call('Input.insertText', {text:branch[0]});
      await key('Tab', 9);
      await client.call('Input.insertText', {text:branch[1]});
      await key('Enter', 13);
      await client.call('Input.insertText', {text:branch[2]});
      await key('Enter', 13, 2);
    }
    await click('#mindMapOverlay [data-action=back]');
    await waitForPage(client, "document.querySelector('[data-tree]')");
    const trees = await fetch(origin + '/api/mind-maps').then(r => r.json());
    assert.equal(trees.length, 1);
    const tree = await fetch(origin + '/api/mind-maps/' + trees[0].id).then(r => r.json());
    const nodes = new Map(tree.nodes.map(node => [node.id,node]));
    assert.equal(nodes.size, 10);
    assert.deepEqual(nodes.get(tree.root_id).children.map(id => nodes.get(id).side), ['right','left','right']);
    assert.equal(tree.title, 'Wi-Fi 断连排查');
    await click('[data-tree] [data-action=open]');
    await waitForPage(client, "!document.querySelector('#mindMapOverlay').hidden && document.querySelectorAll('#mindMapOverlay [data-node]').length === 10");
    for (const width of [1440,390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:844, deviceScaleFactor:1, mobile:width < 500});
      for (const dark of [true,false]) {
        await client.evaluate(`document.body.classList.toggle('dark', ${dark})`);
        assert.ok(await client.evaluate("document.querySelector('.mind-map-canvas').clientHeight > 200"));
        assert.ok(await client.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"));
        const capture = await client.call('Page.captureScreenshot', {format:'png'});
        fs.writeFileSync(path.join(shots, (dark ? 'dark-' : 'light-') + width + '.png'), Buffer.from(capture.data, 'base64'));
      }
    }
    for (const shape of ['chain','wide']) {
      const size = 500, creationKey = globalThis.crypto.randomUUID().replaceAll('-', '');
      const stress = {...tree, title:shape, root_id:'root', creation_key:creationKey};
      stress.nodes = Array.from({length:size}, (_, i) => ({id:i ? 'n' + i : 'root', text:i ? '主题 ' + i : shape,
        children:shape === 'chain' ? (i + 1 < size ? ['n' + (i + 1)] : []) : (i ? [] : Array.from({length:size - 1}, (_, j) => 'n' + (j + 1))),
        collapsed:false, ...(i && (i === 1 || shape === 'wide') ? {side:i % 2 ? 'right' : 'left'} : {})}));
      delete stress.id;
      const response = await fetch(origin + '/api/mind-maps', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(stress)});
      assert.equal(response.status, 201);
      const id = (await response.json()).id;
      const start = Date.now();
      assert.ok(await client.evaluate(`mindMapFeature.open(${JSON.stringify(id)})`));
      assert.equal(await client.evaluate("document.querySelectorAll('#mindMapOverlay [data-node]').length"), size);
      await click('#mindMapOverlay [data-action=fold]');
      assert.equal(await client.evaluate("document.querySelectorAll('#mindMapOverlay [data-node]').length"), 1);
      await click('#mindMapOverlay [data-action=fold]');
      await key('F2', 113);
      await client.call('Input.insertText', {text:shape + ' 已核验'});
      await key('Enter', 13, 2);
      await click('#mindMapOverlay [data-action=zoom-out]');
      assert.ok(await client.evaluate('mindMapFeature.close()'));
      assert.ok(await client.evaluate(`mindMapFeature.open(${JSON.stringify(id)})`));
      assert.equal(await client.evaluate("document.querySelectorAll('#mindMapOverlay [data-node]').length"), size);
      assert.equal(await client.evaluate("document.querySelector('#mindMapOverlay [data-role=title]').textContent"), shape + ' 已核验');
      console.log(shape, size, 'open/fold/expand/zoom/save/reopen milliseconds', Date.now() - start);
    }
    console.log('Screenshots:', shots);
    console.log('Real-browser mind map: ten keyboard topics, fixed identity, branch sides, gallery reopen, four theme/width combinations passed.');
  } catch (error) {
    if (client) console.error(await client.evaluate("({active:document.activeElement.outerHTML.slice(0,250), text:document.body.innerText.slice(-1200)})"), client.navigationEvents.slice(-3));
    throw error;
  } finally {
    client?.close();
    await stopProcess(browser);
    await stopProcess(server);
    assert.equal(path.dirname(base), os.tmpdir());
    fs.rmSync(base, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
