const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {withGallery} = require('./test_drawing_gallery_workflows');

async function seed({request}) {
  const node = (id, text, children = [], extra = {}) => ({id, text, children, collapsed:false, ...extra});
  const create = (title, layout, nodes, boundaries = [], relationships) => request('mind-maps', 'POST', {
    kind:'mind_map', version:3, creation_key:randomUUID().replaceAll('-', ''), title, root_id:'root',
    layout, viewport:{x:550, y:340, zoom:1}, nodes, boundaries, relationships,
  });
  const basic = await create('上线准备', 'down', [
    node('root', '上线准备', ['a', 'b']),
    node('a', '联调', [], {side:'right', summary:'确认接口字段以及异常处理'}),
    node('b', '测试', [], {side:'left', summary:'完成全量回归并核对测试报告'}),
  ]);
  const nested = await create('长概要', 'right', [
    node('root', '长概要', ['a', 'b', 'free']),
    node('a', '联调', ['inner'], {side:'right', summary:'接口检查'.repeat(25), boundary:true}),
    node('b', '测试', ['other'], {side:'left', summary:'回归报告'.repeat(25), boundary:true}),
    node('inner', '检查项', ['hidden'], {boundary:true, collapsed:true}),
    node('hidden', '折叠后代'), node('other', '测试项'),
    node('free', '屏外长标题'.repeat(12) + '尾字核验', [], {side:'right', floating:{x:1850, y:180}}),
  ], [{id:'shared', topics:['a', 'b']}]);
  const linked = await create('发布计划', 'right', [
    node('root', '发布计划', ['dev', 'middle', 'release']),
    node('dev', '开发', [], {side:'right'}), node('middle', '联调', [], {side:'right'}),
    node('release', '发布', [], {side:'right'}),
  ], [], [{id:'link', from:'dev', to:'release', label:'依赖'}]);
  return [basic, nested, linked];
}

async function observeGallery({client}) {
  await client.evaluate(`(() => {
    const group = Workbench.mindMapGroup, layout = group.layout;
    const prototype = CanvasRenderingContext2D.prototype, fill = prototype.fillText;
    prototype.fillText = function(text, x, y, ...args) {
      if (text === '依赖' && document.querySelector('#mindMapOverlay').hidden) window.galleryRelation = [x, y];
      return fill.call(this, text, x, y, ...args);
    };
    window.galleryBoxes = {};
    group.layout = function(graph, ...args) {
      const result = layout(graph, ...args);
      if (document.querySelector('#mindMapOverlay').hidden) {
        window.galleryBoxes[graph.revision] = result.summaries.map(({x,y,width,height}) => [x,y,width,height].map(Math.round));
      }
      return result;
    };
  })()`);
}

// Use the actual PNG blobs. Record the final glyph of each drawn line to locate its pixels.
async function inspectExports() {
  const prototype = CanvasRenderingContext2D.prototype;
  const anchor = HTMLAnchorElement.prototype, click = anchor.click, fill = prototype.fillText;
  const root = document.querySelector('#mindMapOverlay');
  let glyphs, resolve;
  function download(action) {
    glyphs = [];
    return new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error('Missing export: ' + action)), 5000);
      resolve = blob => { clearTimeout(timer); done(blob); };
      root.querySelector('[data-action="' + action + '"]').click();
    });
  }
  try {
    anchor.click = function() { resolve(fetch(this.href).then(response => response.blob())); };
    prototype.fillText = function(text, x, y, ...rest) {
      const width = this.measureText(text).width, end = x + width * (this.textAlign === 'center' ? .5 : 1);
      const point = this.getTransform().transformPoint({x:end - this.measureText(text.at(-1)).width / 2, y});
      glyphs.push({text, x:point.x, y:point.y, world:[x, y]});
      return fill.call(this, text, x, y, ...rest);
    };
    const images = [];
    for (const action of ['png', 'png-small']) {
      const bitmap = await createImageBitmap(await download(action));
      const {width, height} = bitmap;
      const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
      ctx.canvas.width = width;
      ctx.canvas.height = height;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const paper = ctx.getImageData(0, 0, 1, 1).data;
      for (const edge of [[0,0,width,3], [0,height-3,width,3], [0,0,3,height], [width-3,0,3,height]]) {
        if (ctx.getImageData(...edge).data.some((v, i) => v !== paper[i % 4])) throw new Error('Clipped ' + action);
      }
      const missing = glyphs.filter(({x, y}) => {
        if (x < 5 || y < 5 || x >= width - 5 || y >= height - 5) return true;
        const pixels = ctx.getImageData(x - 4, y - 4, 9, 9).data;
        return !pixels.some((channel, i) => i % 4 !== 3 && channel < 185);
      });
      images.push({width, height, text:glyphs.map(item => item.text).join(''), missing,
        label:glyphs.find(item => item.text === '依赖')?.world});
    }
    return {images, json:JSON.parse(await (await download('json')).text())};
  } finally {
    prototype.fillText = fill;
    anchor.click = click;
  }
}

// Sample the actual SVG in screen coordinates, including fitted historical previews.
function checkRelation(layout) {
  const canvas = document.querySelector('#mindMapOverlay .mind-map-canvas');
  const group = canvas.querySelector('g[data-relation="link"]'), label = group.querySelector('text');
  const path = group.querySelector('path:not(.mind-map-relation-hit)');
  const middle = canvas.querySelector('[data-node="middle"]').getBoundingClientRect();
  const box = label.getBoundingClientRect(), matrix = path.getScreenCTM();
  if (canvas.dataset.layout !== layout || label.textContent !== '依赖' || !box.width || !box.height) throw new Error('Missing relation label');
  const hit = group.querySelector('rect').getBoundingClientRect();
  if (hit.left > box.left || hit.right < box.right || hit.top > box.top || hit.bottom < box.bottom) throw new Error('Incomplete label hit area');
  if (box.right > middle.left && box.left < middle.right && box.bottom > middle.top && box.top < middle.bottom) {
    throw new Error(layout + ': label overlaps the middle topic');
  }
  if (path.getAttribute('d') !== group.querySelector('.mind-map-relation-hit').getAttribute('d')) throw new Error('Wrong hit path');
  const length = path.getTotalLength();
  if (!length) throw new Error('Missing relation path');
  for (let i = 0; i <= length; i += .5) {
    const {x,y} = path.getPointAtLength(i).matrixTransform(matrix);
    if (x > middle.left && x < middle.right && y > middle.top && y < middle.bottom) {
      throw new Error(layout + ': path crosses the middle topic');
    }
  }
  return ['x', 'y'].map(name => Number(label.getAttribute(name)));
}

async function editRelation({client, request, wait, click, key, confirm}, resource) {
  const label = '#mindMapOverlay g[data-relation="link"] text';
  const save = async text => {
    await confirm(text);
    await wait(`document.querySelector('${label}')?.textContent === '${text}'`);
    assert.ok(await client.evaluate('mindMapFeature.flush()'));
    assert.deepEqual((await request(resource)).relationships, [{id:'link', from:'dev', to:'release', label:text}]);
  };
  await key('Escape', 27);
  await click(label);
  const longText = '发布依赖'.repeat(30);
  await save(longText);
  await click('#mindMapOverlay .mind-map-toolbar details summary');
  await click('#mindMapOverlay [data-action=relation-list]');
  const choice = '#appDialog[open] [data-app-dialog-choice=link]';
  await wait(`document.querySelector('${choice}')`);
  assert.ok((await client.evaluate(`document.querySelector('${choice}').textContent`)).includes(longText));
  await click(choice);
  await wait(`document.querySelector('#appDialog[open] #appDialogInput')?.value === '${longText}'`);
  await save('依赖');
  for (const visible of [false, true]) {
    await client.evaluate("document.querySelector('[data-node=root] [data-action=fold]').click()");
    assert.equal(await client.evaluate(`Boolean(document.querySelector('${label}'))`), visible);
    assert.equal(await client.evaluate("document.querySelector('[data-action=relation-list]').disabled"), !visible);
    assert.ok(await client.evaluate('mindMapFeature.flush()'));
    assert.equal((await request(resource)).relationships[0].label, '依赖');
  }
}

async function verify(controls) {
  const {client, request, fixture, wait, click} = controls;
  const run = code => client.evaluate(code);
  for (const map of fixture) await wait(`document.querySelector('[data-gallery-preview="${map.id}"][data-preview-state=ready]')`);
  assert.equal(await run("mindMapFeature.isOpen() || Object.keys(localStorage).some(k => k.startsWith('workbench-mind-map-draft:'))"), false);
  for (const map of fixture) {
    const resource = 'mind-maps/' + map.id;
    const open = () => run(`mindMapFeature.open('${map.id}')`);
    const boxes = async layout => {
      if (map.relationships) return run(`(${checkRelation})('${layout}')`);
      const result = await run(`(() => {
        const canvas = document.querySelector('#mindMapOverlay .mind-map-canvas');
        const summaries = [...canvas.querySelectorAll('[data-summary]')];
        return {
          layout:canvas.dataset.layout, text:summaries.map(el => el.textContent),
          frames:[...canvas.querySelectorAll('[data-boundary]')].map(el => el.dataset.boundary).sort(),
          boxes:summaries.map(el => { const {x,y,width,height} = el.querySelector('rect').getBBox(); return [x,y,width,height]; }),
        };
      })()`);
      assert.equal(result.layout, layout);
      assert.deepEqual(result.text, map.nodes.filter(node => node.summary).map(node => node.summary));
      const [[x,y,w,h], [a,b,c,d]] = result.boxes;
      assert.ok(x + w <= a || a + c <= x || y + h <= b || b + d <= y, JSON.stringify(result));
      if (map.boundaries.length) assert.deepEqual(result.frames,
        ['a', 'b', 'inner', 'shared', ...(layout === 'balanced' ? ['shared'] : [])]);
      return result.boxes.map(rect => rect.map(Math.round));
    };
    assert.ok(await open());
    let current = map;
    const initial = await boxes(map.layout);
    assert.deepEqual(await run(map.relationships ? 'window.galleryRelation' : `window.galleryBoxes['${map.revision}']`), initial);
    if (map.boundaries.length) {
      assert.ok(await run("document.querySelector('[data-node=free]').getBoundingClientRect().left > innerWidth"));
      for (const expanded of [true, false]) {
        await run("document.querySelector('[data-node=inner] [data-action=fold]').click()");
        assert.equal(await run("Boolean(document.querySelector('[data-node=hidden]'))"), expanded);
        await boxes(map.layout);
      }
      assert.ok(await run('mindMapFeature.flush()'));
      current = await request(resource);
      assert.deepEqual(current.nodes, map.nodes);
    }
    for (const layout of ['down', 'right', 'balanced', 'left'].filter(item => item !== map.layout).concat(map.layout)) {
      const previous = current;
      await run(`(() => {
        const select = document.querySelector('#mindMapOverlay [data-format=layout]');
        select.value = '${layout}';
        select.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      assert.equal(await run('mindMapFeature.flush()'), true);
      current = await request(resource);
      assert.equal(current.layout, layout);
      assert.deepEqual(current.nodes, map.nodes);
      assert.deepEqual(current.boundaries, map.boundaries);
      assert.deepEqual(current.relationships, map.relationships);
      assert.ok(await open());
      const positions = await boxes(layout);
      const snapshot = (await request(resource + '/history')).find(item => item.revision === previous.revision);
      assert.ok(snapshot);
      await click('#mindMapOverlay .mind-map-toolbar details summary');
      await click('#mindMapOverlay [data-action=history]');
      await click(`[data-app-dialog-choice="${snapshot.version}"]`);
      await wait("document.querySelector('#appDialog[open] #appDialogConfirm')?.textContent === '恢复此版本'");
      await boxes(previous.layout);
      await click('#appDialog[open] [value=cancel]');
      await wait(`document.querySelector('.mind-map-canvas').dataset.layout === '${layout}'`);
      const {images, json} = await run(`(${inspectExports})()`);
      assert.deepEqual(json.nodes, map.nodes);
      assert.deepEqual(json.boundaries, map.boundaries);
      assert.deepEqual(json.relationships, map.relationships);
      assert.equal(json.layout, layout);
      assert.ok(!Object.hasOwn(json, 'revision'));
      for (const image of images) {
        assert.deepEqual(image.missing, []);
        for (const node of map.nodes.filter(item => item.summary)) assert.ok(image.text.includes(node.summary));
        if (map.relationships) assert.deepEqual(image.label, positions);
        if (map.boundaries.length) assert.ok(image.text.includes('尾字核验') && !image.text.includes('折叠后代'));
      }
      for (const key of ['width', 'height']) assert.equal(images[1][key], Math.ceil(images[0][key] / 2));
      assert.equal((await request(resource)).revision, current.revision);
    }
    if (map.relationships) await editRelation(controls, resource);
  }
  console.log('L1–L3: summaries, relation avoidance and editing, four layouts, boundaries, gallery, history, decoded PNG pairs and complete JSON passed.');
}

if (require.main === module) withGallery(seed, verify, observeGallery).catch(error => { console.error(error); process.exitCode = 1; });
