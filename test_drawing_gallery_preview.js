const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {withGallery} = require('./test_drawing_gallery_workflows');

async function seed({request, createTree, data}) {
  const ids = Array.from({length:500}, () => randomUUID());
  const tree = await createTree('导图 000', null);
  // An existing viewport avoids the editor's intentional first-open auto-fit save.
  const chart = await request('concept-maps', 'POST', {title:'概念 000', viewport:{x:-5500, y:-3700, zoom:1}});
  // The server normalizes the two examples first. Only fixture IDs, titles and dates vary.
  for (const graph of [tree, chart]) {
    const mind = graph === tree;
    const directory = path.join(data, mind ? 'mind-maps' : 'concept-maps');
    const sample = JSON.parse(fs.readFileSync(path.join(directory, graph.id + '.json'), 'utf8'));
    for (let n = 0; n < 99; n++) {
      const id = n === 0 ? graph.id : mind ? 'MMAP-' + randomUUID().replaceAll('-', '') : 'CMAP-' + (1000 + n);
      const title = (mind ? '导图 ' : '概念 ') + String(n).padStart(3, '0');
      sample.nodes[0].text = title;
      const updated = new Date(Date.UTC(2020, 0, 1, 0, 0, 2 * n + Number(mind))).toISOString();
      fs.writeFileSync(path.join(directory, id + '.json'), JSON.stringify({...sample, id, title, updated}));
    }
  }
  const viewport = {x:20000, y:-4000, zoom:.2};
  const mind = await request('mind-maps', 'POST', {
    creation_key:randomUUID().replaceAll('-', ''), version:3, kind:'mind_map', title:'大图·树',
    root_id:ids[0], category:'未分类', layout:'balanced', viewport,
    nodes:ids.map((id, i) => ({
      id, text:i === 0 ? '大图·树' : '主题' + i, collapsed:i === 1,
      children:i === 0 ? ids.slice(1, 21) : i > 20 ? [] : ids.slice(21 + (i - 1) * 24, 21 + i * 24),
      ...(i && i <= 20 ? {side:i % 2 ? 'left' : 'right'} : {}),
      ...(i === 2 ? {summary:'分支概要'} : {}),
    })),
    boundaries:[{id:randomUUID(), topics:[ids[2], ids[4]]}],
    relationships:[{id:randomUUID(), from:ids[3], to:ids[4], label:'跨分支关系'}],
  });
  const concept = await request('concept-maps', 'POST', {
    title:'大图·关系', viewport,
    nodes:ids.map((id, i) => ({id, text:'概念' + i, type:i === 1 ? 'linking_phrase' : 'concept',
      x:i % 25 * 200, y:Math.floor(i / 25) * 90, width:108, height:38})),
    edges:ids.slice(1).map((to, i) => ({id:'e' + i, from:ids[i], to, label:'',
      ...(i === 3 ? {route_colors:['#123456', '#3478fe'], dashed:true, arrowhead:'both'} : {})})),
  });
  assert.equal(mind.nodes.length, 500);
  assert.equal(concept.nodes.length, 500);
  return {mind:mind.id, concept:concept.id, small:chart.id};
}

async function previewLifecycle() {
  const wait = async condition => {
    const until = performance.now() + 7000;
    while (!condition()) {
      if (performance.now() > until) throw new Error('预览状态未达到预期 ' + condition);
      await new Promise(requestAnimationFrame);
    }
  };
  const board = document.createElement('section');
  board.style.cssText = 'position:fixed;top:0;left:0;z-index:9;width:500px;display:grid;grid-template-columns:repeat(10,50px)';
  document.body.append(board);
  const items = Array.from({length:65}, (_, i) => ({id:'m' + i, kind:'mind', revision:'r0'}));
  const first = items[0], last = items.at(-1);
  let space = 'A', hold, mode, refreshes = 0;
  const requests = [];
  const preview = Workbench.drawingGalleryPreview.create({
    currentSpace:() => space, onStale:() => { refreshes++; },
    api:async (url, {signal}) => {
      const id = url.split('/').at(-1);
      requests.push({id, signal});
      if (mode === 'hold') await new Promise(resolve => { hold = resolve; });
      if (mode === 'reject') throw new Error('模拟单图加载失败');
      if (mode === 'malformed') return {id, revision:'r0', version:1, nodes:[{}]};
      const concept = url.startsWith('/concept-maps/');
      return {id, version:mode === 'future' ? 88 : 1, revision:mode === 'stale' ? 'r1' : 'r0',
        ...(concept ? {nodes:[{id:'n', x:0, y:0, width:90, height:38, text:'独立图'}], edges:[]}
          : {kind:'mind_map', layout:'balanced', root_id:'n', nodes:[{id:'n', children:[], text:'主题'}]}),
      };
    },
  });
  const render = entries => {
    board.replaceChildren(...entries.map(item => {
      const tile = document.createElement('span');
      tile.style.cssText = 'display:block;width:48px;height:40px;overflow:hidden';
      tile.dataset.galleryPreview = item.id;
      tile.dataset.kind = item.kind;
      return tile;
    }));
    preview.observe(board, entries, space);
  };
  const count = state => board.querySelectorAll('[data-preview-state=' + state + ']').length;
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  try {
    render(items);
    await wait(() => count('ready') === items.length);
    check(requests.length === 65 && preview.stats().cached === 64, '缓存没有限制在 64 张');
    render([last]);
    await wait(() => count('ready') === 1);
    check(requests.length === 65, '关闭并返回时未命中最新图');
    render([first]);
    await wait(() => count('ready') === 1);
    check(requests.length === 66, '未淘汰最早的预览');
    render([{...first, kind:'concept'}]);
    await wait(() => count('ready') === 1);
    check(requests.length === 67, '同名标识跨图类型复用');
    board.firstChild.style.width = '42px';
    await wait(() => board.querySelector('canvas')?.width === 84);
    check(requests.length === 68, '尺寸变化未重新预览');
    mode = 'hold';
    render([{...first, revision:'r1'}]);
    await wait(() => hold);
    const stale = board.firstChild, oldRequest = requests.at(-1);
    space = 'B';
    mode = null;
    render([first]);
    await wait(() => count('ready') === 1);
    hold();
    await wait(() => !preview.stats().active);
    check(oldRequest.signal.aborted && !stale.childElementCount && preview.stats().cached === 1 && requests.length === 70, '旧工作空间响应串图或未取消');
    for (mode of ['reject', 'malformed', 'future', 'stale', 'stale']) {
      render([first, last, {...items[1], available:false}]);
      await wait(() => count('error') === 1 && count('ready') === 1);
      check(!board.lastChild.dataset.previewState, '异常条目不应请求详情');
    }
    check(refreshes === 1 && requests.length === 75, '版本冲突重复刷新、失败缓存或请求异常条目');
    preview.clear();
    check(!Object.values(preview.stats()).some(Boolean), '销毁后未释放资源');
  } finally {
    preview.clear();
    board.remove();
  }
}

function trackRequests() {
  const original = window.fetch;
  const send = async (url, init) => {
    const pending = trace.pendingReads;
    const response = await original(url, init);
    if (pending?.has(url)) {
      const read = response.json.bind(response);
      response.json = async () => {
        const result = await read();
        pending.delete(url);
        return result;
      };
    }
    return response;
  };
  const trace = window.previewTest = {
    urls:[], fullReads:0, writes:[], active:0, peak:0, summaries:0, blocked:new Map(),
    visible:() => [...document.querySelectorAll('[data-gallery-results] [data-gallery-preview]')].filter(tile => {
      const {top, bottom, width} = tile.getBoundingClientRect();
      const frame = document.getElementById('conceptMapLibrary').getBoundingClientRect();
      return width && bottom > Math.max(0, frame.top) && top < Math.min(innerHeight, frame.bottom);
    }),
    block(key) {
      const gate = {};
      gate.ready = new Promise(resolve => { gate.resolve = resolve; });
      this.blocked.set(key, gate);
    },
    release(key) {
      this.blocked.get(key).resolve();
      this.blocked.delete(key);
    },
  };
  const gallery = document.querySelector('[data-page=concept_maps]');
  gallery.addEventListener('click', () => { trace.started = performance.now(); }, {once:true, capture:true});
  const appearance = new MutationObserver(() => {
    if (!document.querySelector('[data-gallery-preview]') || document.querySelector('#newDrawing').disabled) return;
    trace.elapsed = Math.round(performance.now() - trace.started);
    trace.height = document.querySelector('[data-gallery-preview]').getBoundingClientRect().height;
    appearance.disconnect();
  });
  appearance.observe(document.getElementById('conceptMapLibrary'), {subtree:true, childList:true, attributes:true});
  trace.block('first');
  window.fetch = async (url, init = {}) => {
    const route = String(url);
    if (!/^\/api\/(mind|concept)-maps(\/|$)/.test(route)) return send(url, init);
    if (init.method && init.method !== 'GET') trace.writes.push(route);
    if (route === '/api/mind-maps') {
      trace.summaries++;
      if (trace.failSummary) throw new Error('模拟摘要接口失败');
      const blocked = trace.blocked.get('summary');
      if (blocked) {
        const response = await send(url, init);
        await blocked.ready;
        return response;
      }
    }
    if (!/^\/api\/(mind|concept)-maps\/[^/]+$/.test(route)) return send(url, init);
    if (!init.signal) {
      trace.fullReads++;
      return send(url, init);
    }
    trace.urls.push(route);
    trace.peak = Math.max(trace.peak, ++trace.active);
    try {
      const gate = trace.blocked.get('first') || trace.blocked.get('slow');
      if (gate) await gate.ready;
      if (trace.failCard && route.endsWith(trace.failCard)) throw new Error('模拟单卡预览失败');
      return await send(url, init);
    } finally {
      trace.active--;
    }
  };
}

async function integrated({client, wait, fixture, request, click, change, visible, hidden, value, key}) {
  const run = code => client.evaluate(code);
  const all = '[data-gallery-results] [data-gallery-preview]';
  const card = id => `[data-gallery-preview="${id}"]`;
  const current = 'previewTest.visible()';
  const settled = `!previewTest.active && ${current}.length && ${current}.every(tile => tile.dataset.previewState === 'ready')`;
  const search = term => change('#conceptMapSearch', term, 'input');
  const mode = view => click(`[data-gallery-view=${view}]`);
  const requests = () => run('previewTest.urls.length');

  await wait('previewTest.active === 3');
  assert.equal(await run(`document.querySelectorAll('${all}').length`), 200);
  assert.equal(await run("Boolean(document.querySelector('#conceptMapSearch:enabled'))"), true);
  const elapsed = await run('previewTest.elapsed');
  await run("previewTest.release('first')");
  await wait(settled);
  const initial = await requests();
  assert.ok(initial < 30 && initial > 0);
  assert.equal(initial, await run(`${current}.length`), '首屏只取可见卡片');
  assert.ok(await run(`document.querySelector('${card(fixture.mind)}').getBoundingClientRect().height === previewTest.height`));
  for (const id of [fixture.mind, fixture.concept]) {
    assert.ok(await run(`(() => {
      const c = document.querySelector('${card(id)} canvas');
      return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(channel => channel > 0);
    })()`), '500 节点预览为空');
  }

  await mode('list');
  await search('大图·');
  assert.equal(await run(`document.querySelectorAll('${all}').length`), 0);
  assert.equal(await requests(), initial, '列表加载了预览');
  assert.equal(await run('previewTest.fullReads'), 0, '列表意外获取完整图');
  await search('');
  await mode('grid');
  await wait(settled);
  assert.equal(await requests(), initial, '同版本返回未命中缓存');

  await run(`previewTest.failCard = '${fixture.mind}'`);
  await click('#themeToggle');
  await wait(`document.querySelector('${card(fixture.mind)}')?.dataset.previewState === 'error' && !previewTest.active`);
  assert.equal(await run(`document.querySelectorAll('${all}[data-preview-state=error]').length`), 1);
  await visible(`${card(fixture.concept)} canvas`);
  await run('previewTest.failCard = null');
  await click('#themeToggle');
  await wait(settled);

  // Skip whole screens between samples to exercise cancellation and cache eviction.
  for (let i = 12; i <= 120; i += 9) {
    const tile = `document.querySelectorAll('${all}')[${i}]`;
    await run(`${tile}.scrollIntoView({block:'center', behavior:'instant'})`);
    await wait(`${tile}.dataset.previewState === 'ready' && ${settled}`);
  }
  await run(`document.querySelector('${all}').scrollIntoView({block:'center', behavior:'instant'})`);
  await wait(`document.querySelector('${card(fixture.mind)} canvas') && ${settled}`);
  assert.ok(await run(`previewTest.urls.filter(url => url.endsWith('${fixture.mind}')).length >= 3`), '滚动后最旧预览没有淘汰');

  // The visible saved revision changes between reading the summary and opening the card.
  const path = 'concept-maps/' + fixture.small;
  const old = await request(path);
  const summaries = await run('previewTest.summaries');
  await request(path, 'PATCH', {title:'概念 000 更新', expected_revision:old.revision});
  await run("previewTest.block('summary')");
  await search('概念 000');
  await wait(`previewTest.summaries > ${summaries}`);
  await run(`(() => {
    const input = document.querySelector('#conceptMapSearch');
    input.focus();
    input.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
    input.value = '概念 000 geng';
    input.dispatchEvent(new InputEvent('input', {bubbles:true, isComposing:true}));
    previewTest.release('summary');
  })()`);
  await wait(`previewTest.summaries > ${summaries} && document.querySelector('${card(fixture.small)} canvas')`);
  assert.equal(await run('previewTest.summaries'), summaries + 1);
  assert.equal(await value('#conceptMapSearch'), '概念 000 geng');
  await run(`(() => {
    const input = document.querySelector('#conceptMapSearch');
    input.value = '概念 000 更新';
    input.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}));
  })()`);
  assert.ok(await run("document.querySelector('[data-gallery-results]').innerText.includes('概念 000 更新')"));

  // A delayed refresh must leave a focused menu intact, then refresh and restore its trigger.
  const other = await request('concept-maps/CMAP-1001');
  await request('concept-maps/' + other.id, 'PATCH', {title:'概念 001 更新', expected_revision:other.revision});
  const count = await run('previewTest.summaries');
  await run(`previewTest.pendingReads = new Set(['/api/mind-maps','/api/concept-maps','/api/mind-map-categories',
    '/api/concept-map-categories','/api/projects']); previewTest.block('summary')`);
  await search('概念 001');
  await wait(`previewTest.summaries > ${count}`);
  await click('[data-drawing-more]');
  await key('Tab', 9);
  await run("previewTest.release('summary')");
  await wait('!previewTest.pendingReads.size');
  assert.ok(await run("document.activeElement.matches('#drawingCardMenu [data-project]')"));
  await key('Escape', 27);
  await wait(settled);
  assert.equal(await run('previewTest.summaries'), count + 2);
  assert.ok(await run("document.activeElement.matches('[data-drawing-more]')"));
  assert.ok(await run("document.querySelector('[data-gallery-results]').innerText.includes('概念 001 更新')"));

  await run(`previewTest.block('slow')`);
  await search('概念 002');
  await wait('previewTest.active > 0');
  await search('导图 016');
  await mode('list');
  await run(`previewTest.release('slow')`);
  await wait('!previewTest.active');
  assert.equal(await run(`document.querySelectorAll('${all}').length`), 0);

  await search('概念 004');
  await run(`previewTest.block('slow')`);
  await mode('grid');
  await wait('previewTest.active > 0');
  await click('[data-open-concept-map]');
  await visible('#conceptMapWorkspace');
  await run(`previewTest.release('slow')`);
  await wait('!previewTest.active');
  await click('#closeConceptMap');
  await wait(settled);
  assert.equal(await value('#conceptMapSearch'), '概念 004');

  await click('[data-page=home]');
  await run('previewTest.failSummary = true');
  await click('[data-page=concept_maps]');
  await visible('#galleryError [data-retry-gallery]');
  await visible('#newDrawing:disabled');
  assert.equal(await value('#conceptMapSearch'), '概念 004');
  await run("previewTest.failSummary = false; previewTest.block('summary')");
  const before = await run('previewTest.summaries');
  await click('[data-retry-gallery]');
  await wait(`previewTest.summaries > ${before}`);
  assert.equal(await run("document.querySelector('#drawingCount').textContent"), '正在更新…');
  assert.equal(await run("document.querySelector('#galleryContent').inert"), true);
  await click('[data-page=home]');
  await run("previewTest.release('summary')");
  await hidden('#conceptMapPage');
  await click('[data-page=concept_maps]');
  await hidden('#galleryError');
  await wait(settled);
  assert.equal(await value('#conceptMapSearch'), '概念 004');
  // Simulate the application switching spaces without writing the machine's directory setting.
  await run("previewTest.block('slow')");
  await search('概念 005');
  await wait('previewTest.active > 0');
  await click('[data-page=home]');
  await hidden('#conceptMapPage');
  const previous = await requests();
  await run("previewTest.space = window.workbenchDataDir; window.workbenchDataDir += '#B'");
  await click('[data-page=concept_maps]');
  await visible('#newDrawing:enabled');
  await run("previewTest.release('slow')");
  await wait(settled);
  assert.equal(await value('#conceptMapSearch'), '');
  assert.equal(await run(`document.querySelectorAll('${all}').length`), 200);
  assert.ok(await requests() > previous, '切换工作空间后仍复用旧库预览');
  await run('window.workbenchDataDir = previewTest.space');
  assert.deepEqual(await run('previewTest.writes'), []);
  assert.equal(await run('previewTest.peak'), 3);
  console.log(`Gallery preview, 1440 × 900, 200 drawings including 2 × 500 nodes. First actionable ${elapsed} ms, ${initial} visible details, peak 3, isolated LRU limit 64.`);
}

withGallery(seed, integrated, async ({client}) => {
  await client.evaluate('(' + previewLifecycle.toString() + ')()');
  await client.evaluate('(' + trackRequests.toString() + ')()');
}).catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
