const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');
const {galleryControls} = require('./test_drawing_gallery_workflows');

const overlay = '#mindMapOverlay';
const control = action => `${overlay} [data-action=${action}]`;
const saved = `document.querySelector('${overlay} [data-role=status]').textContent === '已自动保存'`;
const conflicted = `!document.querySelector('${control('conflict')}').hidden`;
const draft = `Object.keys(localStorage).filter(key => key.startsWith('workbench-mind-map-draft:')).map(key => JSON.parse(localStorage[key]))`;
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

    await second.evaluate('window.reloadingMindMapTest = true');
    await second.call('Page.reload');
    await waitForPage(second, '!window.reloadingMindMapTest');
    await bootGallery(second);
    await click(second, '[data-tree] [data-action=open]');
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '恢复思维导图草稿？'");
    await click(second, '#appDialogConfirm');
    await waitForPage(second, conflicted);
    assert.ok(await second.evaluate(titleIs('窗口乙草稿')));

    await click(second, control('conflict'));
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('[data-app-dialog-choice=local]')");
    await click(second, '[data-app-dialog-choice=local]');
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '保存当前树到磁盘？'");
    await rename(first, created.root_id, '窗口甲再次保存');
    await waitForPage(first, saved);
    const latest = await read(resource);
    await click(second, '#appDialogConfirm');
    await waitForPage(second, conflicted);
    assert.equal((await read(resource)).revision, latest.revision);
    assert.ok(await second.evaluate(titleIs('窗口乙草稿')));

    await click(second, control('conflict'));
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('[data-app-dialog-choice=local]')");
    await click(second, '[data-app-dialog-choice=local]');
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '保存当前树到磁盘？'");
    await click(second, '#appDialogConfirm');
    await waitForPage(second, saved);
    assert.equal((await read(resource)).title, '窗口乙草稿');
    assert.equal((await read(resource)).version, 2, 'explicit replacement of a newer map keeps the format version');
    assert.equal(await second.evaluate(`${draft}.length`), 0);

    const history = await read(resource + '/history');
    const selected = history.find(item => item.revision === firstWrite.revision);
    assert.ok(selected);
    await click(second, `${overlay} details summary`);
    await click(second, control('history'));
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '思维导图历史'");
    await click(second, `[data-app-dialog-choice="${selected.version}"]`);
    await waitForPage(second, "document.querySelector('#appDialog').open && document.querySelector('#appDialogConfirm').textContent === '恢复此版本'");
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
