const assert = require('node:assert/strict');
const {withGallery} = require('./test_drawing_gallery_workflows');

const action = name => `#mindMapOverlay [data-action="${name}"]`;
const dialog = '#appDialog[open]';
const saved = "document.querySelector('#mindMapOverlay [data-role=status]').textContent === '已自动保存'";

async function newDraft(client) {
  const space = await client.evaluate('window.workbenchDataDir');
  const prefix = 'workbench-mind-map-draft:3:' + encodeURIComponent(space) + ':';
  const copies = await client.evaluate(`(() => {
    const root = document.querySelector('#mindMapOverlay .mind-map-node-root').dataset.node;
    return Object.keys(localStorage).filter(key => key.startsWith(${JSON.stringify(prefix)}))
      .map(key => ({key, draft:JSON.parse(localStorage.getItem(key))}))
      .filter(({draft}) => draft.graph?.root_id === root && !draft.graph.id);
  })()`);
  assert.equal(copies.length, 1, 'expected a single new-map draft for this root in this workspace');
  const [{key, draft}] = copies;
  assert.equal(draft.schema, 3);
  assert.match(draft.session, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.ok(Number.isSafeInteger(draft.serial) && draft.serial > 0);
  assert.match(draft.creationKey, /^[a-f0-9]{32}$/);
  assert.equal(key, prefix + draft.session + ':new-' + draft.creationKey);
  return {key, ...draft};
}

const storedDraft = (client, key) => client.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}))`);

async function seed({request}) {
  const original = await request('projects', 'POST', {name:'原项目'});
  const other = await request('projects', 'POST', {name:'新项目'});
  await request('mind-map-categories', 'PUT', {categories:['原分类', '可用']});
  return {original, other};
}

async function start({panel, change, click, wait, fixture, request, client}) {
  await panel('mind');
  await change('#drawingProject', fixture.original.id);
  await change('#drawingCategory', '原分类');
  await click('#drawingCreate');
  await wait("document.activeElement.matches('.mind-map-input')");
  // A second client renames the category during the initial root edit.
  await request('mind-map-categories/rename', 'PATCH', {old_name:'原分类', new_name:'改名后'});
  await trackMapRequests(client);
  await client.call('Input.insertText', {text:'保留输入'});
  return newDraft(client);
}

async function trackMapRequests(client) {
  await client.evaluate(`(() => {
    const send = window.fetch.bind(window);
    window.mapTraffic = [];
    window.fetch = async (url, options) => {
      if (typeof url !== 'string' || !url.startsWith('/api/mind-maps')) return send(url, options);
      const method = options?.method || 'GET';
      window.mapTraffic.push({method, url, body:options?.body ? JSON.parse(options.body) : null});
      if (method === 'GET' && window.failLookup) {
        window.failLookup = false;
        throw new TypeError('模拟查询断线');
      }
      const result = await send(url, options);
      if (method === 'POST' && result.status === 409 && window.pauseRejected) {
        await new Promise(resolve => { window.releaseFailure = resolve; });
      }
      if (method === 'POST' && result.status === 201 && window.loseResponse) {
        await new Promise(resolve => { window.releaseSuccess = resolve; });
        throw new TypeError('模拟创建响应丢失');
      }
      return result;
    };
  })()`);
}

async function retryAfterCancellation(controls) {
  const {client, wait, key, click, visible, hidden, request, fixture} = controls;
  const initial = await start(controls);
  await client.evaluate('window.pauseRejected = window.failLookup = true');
  await key('Tab', 9);
  await wait('window.releaseFailure');
  await client.call('Input.insertText', {text:'失败前的分支'});
  await key('Enter', 13, 2);
  await client.evaluate('window.releaseFailure()');
  await visible(action('retry'));
  await hidden(dialog);
  const pending = await newDraft(client);
  assert.equal(pending.key, initial.key);
  assert.ok(pending.serial > initial.serial);
  assert.equal(pending.graph.nodes[1].text, '失败前的分支');
  await click(action('retry'));
  await click(dialog + ' button[value=cancel]');
  await visible(action('retry'));
  assert.equal((await storedDraft(client, pending.key)).retryTarget, 'category');
  assert.deepEqual(await request('mind-maps'), []);
  await click(action('retry'));
  await visible(dialog);
  await request('projects/' + encodeURIComponent(fixture.original.id), 'DELETE');
  await click('[data-app-dialog-choice="可用"]');
  await visible('[data-app-dialog-choice="none"]');
  await client.evaluate('window.loseResponse = true');
  await click(`[data-app-dialog-choice="project:${fixture.other.id}"]`);
  await wait('window.releaseSuccess');
  await click(action('toolbar-child'));
  await client.call('Input.insertText', {text:'重试中的新输入'});
  await key('Enter', 13, 2);
  await client.evaluate('window.releaseSuccess()');
  await wait(saved);
  const traffic = await client.evaluate('mapTraffic');
  const writes = traffic.filter(row => row.method !== 'GET');
  assert.deepEqual(writes.map(row => row.method), ['POST', 'POST', 'POST', 'PATCH']);
  const posts = writes.slice(0, 3).map(row => row.body);
  assert.ok(posts.every(body => body.creation_key === initial.creationKey && body.root_id === initial.graph.root_id));
  assert.equal(await storedDraft(client, initial.key), null);
  assert.ok(posts.every(body => body.require_existing_category === true));
  const id = 'MMAP-' + posts[0].creation_key;
  assert.deepEqual(traffic.slice(1, 4).map(row => row.url), Array(3).fill('/api/mind-maps/' + id));
  assert.deepEqual((await request('mind-maps')).map(item => item.id), [id]);
  const read = () => request('mind-maps/' + id);
  const tree = await read();
  assert.deepEqual(tree.nodes.map(node => node.text), ['保留输入', '失败前的分支', '重试中的新输入']);
  assert.deepEqual([tree.project_id, tree.category], [fixture.other.id, '可用']);
  for (const [command, count] of [['undo', 2], ['undo', 1], ['redo', 2]]) {
    await click(action(command));
    assert.equal(await client.evaluate('mindMapFeature.flush()'), true);
    const updated = await read();
    assert.deepEqual([updated.nodes.length, updated.project_id, updated.category], [count, fixture.other.id, '可用']);
  }
  assert.ok(!(await request('mind-map-categories')).includes('原分类'));
  await click(action('back'));
  await wait(`document.activeElement.closest('[data-tree="${id}"]')`);
}

async function concurrentCreation(controls) {
  const {client, key, visible, click, request} = controls;
  const initial = await start(controls);
  await key('Enter', 13, 2);
  await visible(dialog);
  const original = await client.evaluate('mapTraffic[0].body');
  assert.equal(original.creation_key, initial.creationKey);
  const existing = await request('mind-maps', 'POST', {...original, category:'改名后'});
  await click('[data-app-dialog-choice="可用"]');
  await visible(action('conflict'));
  const publishedKey = initial.key.replace(':new-' + initial.creationKey, ':' + existing.id);
  const moved = await storedDraft(client, publishedKey);
  assert.equal(moved.schema, 3);
  assert.equal(moved.session, initial.session);
  assert.equal(moved.graph.id, existing.id);
  assert.equal(moved.graph.root_id, initial.graph.root_id);
  assert.equal(moved.conflict, true);
  assert.equal(await storedDraft(client, initial.key), null);
  assert.equal(await client.evaluate("mapTraffic.some(row => row.method === 'PATCH')"), false);
  assert.deepEqual(await request('mind-maps/' + existing.id), existing);
}

async function reloadAndRecover({client, wait, click, panel}) {
  await client.evaluate('window.reloadingMapTargetTest = true');
  await client.call('Page.reload');
  await wait('!window.reloadingMapTargetTest && typeof apiAvailable !== "undefined" && apiAvailable');
  await client.evaluate('applicationFeature.start().then(() => true)');
  await click('[data-page=concept_maps]');
  await trackMapRequests(client);
  await panel('mind');
  await click('#drawingCreate');
  await wait("document.querySelector('#appDialog').open && document.querySelector('#appDialogTitle').textContent === '恢复思维导图草稿？'");
  await click('#appDialogConfirm');
}

async function recoverPendingChoice(controls) {
  const {client, key, click, visible, hidden, request} = controls;
  const initial = await start(controls);
  await key('Enter', 13, 2);
  await click(dialog + ' button[value=cancel]');
  await visible(action('retry'));
  await reloadAndRecover(controls);
  await visible(action('retry'));
  const recovered = await newDraft(client);
  assert.equal(recovered.creationKey, initial.creationKey);
  assert.equal(recovered.graph.root_id, initial.graph.root_id);
  await click(action('retry'));
  await visible('[data-app-dialog-choice="可用"]');
  // Simulate a workspace change before a late dialog answer, without moving any data.
  await client.evaluate('window.savedSpace = window.workbenchDataDir; window.workbenchDataDir += "-other"');
  await click('[data-app-dialog-choice="可用"]');
  await hidden(dialog);
  await client.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.deepEqual(await request('mind-maps'), []);
  assert.equal((await storedDraft(client, recovered.key)).graph.category, '原分类');
  await client.evaluate('window.workbenchDataDir = window.savedSpace');
  await click(action('back'));
  await click('[data-app-dialog-choice="可用"]');
  await hidden('#mindMapOverlay');
  const [created] = await request('mind-maps');
  assert.deepEqual([created.id, created.title, created.category], ['MMAP-' + initial.creationKey, '保留输入', '可用']);
  assert.equal(await storedDraft(client, recovered.key), null);
}

async function recoverUnconfirmedRoot(controls) {
  const {client, newMind, wait, key, click, hidden, request} = controls;
  // A never-ending flush can starve every timer in the renderer, including diagnostic reads.
  const call = client.call.bind(client);
  client.call = async (method, params) => {
    let timer;
    try {
      return await Promise.race([call(method, params), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('恢复未命名草稿后操作超时：' + method)), 8000);
      })]);
    } finally { clearTimeout(timer); }
  };
  for (const text of ['未确认的中心主题', '   ']) {
    await newMind();
    await client.call('Input.insertText', {text});
    const initial = await newDraft(client);
    assert.equal(initial.edit.value, text);
    await reloadAndRecover(controls);
    await wait("document.activeElement.matches('.mind-map-input')");
    assert.equal(await client.evaluate('document.activeElement.value'), text);
    const recovered = await newDraft(client);
    assert.equal(recovered.creationKey, initial.creationKey);
    assert.equal(recovered.edit.id, initial.graph.root_id);
    if (text.trim()) await key('Escape', 27);
    else await click(action('back'));
    await hidden('#mindMapOverlay');
    assert.equal(await storedDraft(client, recovered.key), null);
    assert.equal(await storedDraft(client, initial.key), null);
    assert.equal(await client.evaluate("mapTraffic.some(row => row.method !== 'GET')"), false);
    assert.deepEqual(await request('mind-maps'), []);
  }

  await newMind();
  await client.call('Input.insertText', {text:'确认后返回'});
  const pending = await newDraft(client);
  const id = 'MMAP-' + pending.creationKey;
  await client.evaluate('window.loseResponse = true');
  await click(action('back'));
  await wait('window.releaseSuccess');
  assert.equal((await newDraft(client)).key, pending.key);
  await client.evaluate('window.releaseSuccess()');
  await hidden('#mindMapOverlay');
  assert.equal(await storedDraft(client, pending.key), null);
  const traffic = await client.evaluate('mapTraffic');
  assert.deepEqual(traffic.filter(row => row.method !== 'GET').map(row => row.method), ['POST']);
  assert.ok(traffic.some(row => row.method === 'GET' && row.url === '/api/mind-maps/' + id));
  assert.deepEqual((await request('mind-maps')).map(item => [item.id, item.title]), [[id, '确认后返回']]);
}

async function main() {
  await withGallery(seed, recoverUnconfirmedRoot);
  await withGallery(seed, retryAfterCancellation);
  await withGallery(seed, concurrentCreation);
  await withGallery(seed, recoverPendingChoice);
  console.log('Mind-map creation targets passed: stale categories and projects, cancellation, lost responses, undo, simultaneous creation, draft reload and workspace isolation.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
