const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, stopProcess} = require('./test_editor_workflows');

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-tree-library-'));
  let server, browser, client;
  try {
    const port = await freePort();
    const debug = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const devtools = `http://127.0.0.1:${debug}`;
    server = spawn('python', ['server.py', '--data-dir', path.join(base, 'data'), '--port', String(port), '--disable-agent'], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(origin + '/api/health');
    const request = async (resource, method = 'GET', body) => {
      const response = await fetch(origin + '/api/' + resource, {
        method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
      });
      const result = await response.json();
      assert.ok(response.ok, JSON.stringify(result));
      return result;
    };
    const createTree = (title, project_id) => {
      const root_id = randomUUID();
      return request('mind-maps', 'POST', {
        creation_key:randomUUID().replaceAll('-', ''), version:1, kind:'mind_map', root_id, title, project_id,
        category:'未分类', layout:'balanced', viewport:{x:0, y:0, zoom:1},
        nodes:[{id:root_id, text:title, children:[], collapsed:false}],
      });
    };
    const firstProject = await request('projects', 'POST', {name:'项目甲'});
    const secondProject = await request('projects', 'POST', {name:'项目乙'});
    await request('concept-map-categories', 'PUT', {categories:['归档']});
    const concept = await request('concept-maps', 'POST', {title:'产品架构', focus_question:'如何安排模块？', category:'归档'});
    const first = await createTree('B 同名', firstProject.id);
    const second = await createTree('B 同名', secondProject.id);
    const alpha = await createTree('A 搜索定位', firstProject.id);

    browser = spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      `--remote-debugging-port=${debug}`, `--user-data-dir=${path.join(base, 'profile')}`, origin], {windowsHide:true, stdio:'ignore'});
    await waitForHttp(devtools + '/json/version');
    const pages = await fetch(devtools + '/json/list').then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect();
    await client.call('Runtime.enable');
    await waitForPage(client, 'apiAvailable');
    await client.evaluate('applicationFeature.start().then(() => true)');
    const selector = value => `document.querySelector(${JSON.stringify(value)})`;
    const displayed = value => waitForPage(client, selector(value));
    const absent = value => waitForPage(client, `!${selector(value)}`);
    const click = value => client.evaluate(`${selector(value)}.click()`);
    const change = (value, text, event = 'change') => client.evaluate(`(() => {
      const field = ${selector(value)};
      field.value = ${JSON.stringify(text)};
      field.dispatchEvent(new Event(${JSON.stringify(event)}, {bubbles:true}));
      return true;
    })()`);
    const confirm = async name => {
      await displayed('#appDialog[open]');
      if (name) await change('#appDialogInput', name, 'input');
      await click('#appDialogConfirm');
      await absent('#appDialog[open]');
    };
    const card = id => `[data-tree="${id}"]`;
    const group = name => `[data-group="${name}"]`;
    const gallery = '[data-page=concept_maps]';
    await click(gallery);
    await displayed(card(first.id));
    await client.call('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await waitForPage(client, 'innerWidth === 390');
    assert.equal(await client.evaluate("document.querySelector('#conceptMapWorkspace').getClientRects().length"), 0);
    const pointerClick = async control => {
      await client.evaluate(`${selector(control)}.scrollIntoView({block:'nearest'})`);
      const point = await client.evaluate(`(() => {
        const el = ${selector(control)}, r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (!el.contains(document.elementFromPoint(x,y))) throw Error('图库控件被遮挡：' + el.outerHTML);
        return {x,y};
      })()`);
      for (const [type,buttons] of [['mousePressed',1],['mouseReleased',0]])
        await client.call('Input.dispatchMouseEvent', {type,...point,button:'left',buttons,clickCount:1});
    };
    const switchKind = kind => pointerClick(`#conceptMapLibrary [data-gallery-kind="${kind}"]`);
    await switchKind('concept');
    await displayed(`[data-open-concept-map="${concept.id}"]`);
    await absent(card(first.id));
    await displayed('#newConceptMapCategory');
    const rowSearch = name => `[data-gallery-row-search="${name}"]`;
    const rowSort = name => `[data-gallery-row-sort="${name}"]`;
    const rowNew = name => `[data-gallery-row-new="${name}"]`;
    await pointerClick(rowNew('归档'));
    await confirm('分类行新概念图');
    await waitForPage(client, "document.querySelector('#conceptMapTitle').value === '分类行新概念图'");
    const addedConcept = (await request('concept-maps')).find(map => map.title === '分类行新概念图');
    assert.equal(addedConcept.category, '归档');
    await click('#closeConceptMap');
    await displayed(`[data-open-concept-map="${addedConcept.id}"]`);
    await change(rowSearch('归档'), '产品', 'input');
    await displayed(`[data-open-concept-map="${concept.id}"]`);
    await change(rowSearch('归档'), '', 'input');
    await click(`[data-open-concept-map="${concept.id}"]`);
    await waitForPage(client, "document.querySelector('#conceptMapTitle').value === '产品架构'");
    assert.equal(await client.evaluate("document.querySelector('#conceptMapLibrary').getClientRects().length"), 0);
    await click('#closeConceptMap');
    await waitForPage(client, "document.querySelector('#conceptMapWorkspace').getClientRects().length === 0 && !!document.querySelector('#newConceptMap')");
    await change('#conceptMapSearch', '不存在的焦点问题', 'input');
    await absent(`[data-open-concept-map="${concept.id}"]`);
    await switchKind('mind');
    await displayed(card(first.id));
    await absent(`[data-open-concept-map="${concept.id}"]`);
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await change('#conceptMapSortMode', 'title');
    await waitForPage(client, `document.querySelector('[data-tree]').dataset.tree === ${JSON.stringify(alpha.id)}`);
    await change('#conceptMapSearch', '搜索定位', 'input');
    await absent(card(second.id));
    await displayed(card(alpha.id));
    await change('#conceptMapSearch', '', 'input');
    await displayed(card(second.id));
    await change('[data-project-filter]', firstProject.id);
    await absent(card(second.id));
    await displayed(card(first.id));
    await change('[data-project-filter]', secondProject.id);
    await absent(card(first.id));
    await displayed(card(second.id));
    await change('[data-project-filter]', '');
    await displayed(card(first.id));

    await click('[data-action=create]');
    await confirm('归档');
    await displayed(group('归档'));
    await change('#conceptMapSearch', '归档', 'input');
    await displayed(group('归档'));
    await absent(group('未分类'));
    await change('#conceptMapSearch', '', 'input');
    await change('[data-filter]', '归档');
    await displayed(`${group('归档')} [data-action=rename]`);
    await absent(card(first.id));
    await change('[data-filter]', '');
    await displayed(card(first.id));
    await click(`${card(first.id)} details summary`);
    await change(`${card(first.id)} [data-move]`, '归档');
    await displayed(`${group('归档')} ${card(first.id)}`);
    await pointerClick(rowNew('归档'));
    await waitForPage(client, "document.activeElement.matches('.mind-map-input')");
    await client.call('Input.insertText', {text:'Z 分类行新思维导图'});
    for (const type of ['keyDown','keyUp']) {
      await client.call('Input.dispatchKeyEvent', {type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:2});
    }
    await click('#mindMapOverlay [data-action=back]');
    await waitForPage(client, "document.querySelector('#mindMapOverlay').hidden && [...document.querySelectorAll('[data-tree] h3')].some(el => el.textContent === 'Z 分类行新思维导图')");
    const added = (await request('mind-maps')).find(map => map.title === 'Z 分类行新思维导图');
    assert.equal(added.category, '归档');
    await change(rowSearch('归档'), '分类行', 'input');
    await absent(card(first.id));
    await displayed(card(added.id));
    await displayed(card(second.id));
    await change(rowSearch('归档'), '', 'input');
    await change(rowSort('归档'), 'title');
    assert.ok(await client.evaluate(`${selector(group('归档'))}.querySelector('[data-tree]').dataset.tree === ${JSON.stringify(first.id)}`));
    await change('[data-filter]', '归档');
    await absent(card(second.id));
    await change('[data-filter]', '');
    await displayed(card(second.id));
    await click(`${group('归档')} [data-action=rename]`);
    await confirm('新分类');
    await displayed(`${group('新分类')} ${card(first.id)}`);
    await click(`${group('新分类')} [data-action=delete]`);
    await confirm();
    await absent(group('新分类'));
    await displayed(`${group('未分类')} ${card(first.id)}`);
    assert.ok((await request('concept-map-categories')).includes('归档'));
    assert.equal((await request('mind-maps/' + first.id)).project_id, firstProject.id);

    await click(`${card(first.id)} details summary`);
    await click(`${card(first.id)} [data-action=trash]`);
    await confirm();
    await absent(card(first.id));
    await click('[data-page=trash]');
    await displayed('[data-trash-row]');
    assert.ok((await client.evaluate(`${selector('[data-trash-row]')}.innerText`)).includes(first.id));
    await click('[data-restore-trash]');
    await absent('[data-trash-row]');
    await click(gallery);
    await displayed(card(first.id));
    await click(`${card(first.id)} [data-action=open]`);
    await waitForPage(client, "!document.querySelector('#mindMapOverlay').hidden");
    assert.equal((await request('mind-maps/' + first.id)).root_id, first.root_id);
    assert.equal((await request('mind-maps/' + first.id + '/history')).length, 3);
    console.log('Mind-map gallery browser workflow passed: sort, search, project/category filters, category lifecycle, trash and fixed-ID restore.');
  } catch (error) {
    if (client) console.error(await client.evaluate('document.body.innerText.slice(-1600)').catch(() => ''));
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
