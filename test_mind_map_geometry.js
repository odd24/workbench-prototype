const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {withGallery} = require('./test_drawing_gallery_workflows');

async function seed({request}) {
  const node = (id, text, children = [], extra = {}) => ({id, text, children, collapsed:false, ...extra});
  const create = (title, layout, nodes, boundaries = []) => request('mind-maps', 'POST', {
    kind:'mind_map', version:3, creation_key:randomUUID().replaceAll('-', ''), title, root_id:'root',
    layout, viewport:{x:550, y:340, zoom:1}, nodes, boundaries,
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
  return [basic, nested];
}

async function observeGallery({client}) {
  await client.evaluate(`(() => {
    const group = Workbench.mindMapGroup, layout = group.layout;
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
      glyphs.push({text, x:point.x, y:point.y});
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
      images.push({width, height, text:glyphs.map(item => item.text).join(''), missing});
    }
    return {images, json:JSON.parse(await (await download('json')).text())};
  } finally {
    prototype.fillText = fill;
    anchor.click = click;
  }
}

async function verify({client, request, fixture, wait, click}) {
  const run = code => client.evaluate(code);
  for (const map of fixture) await wait(`document.querySelector('[data-gallery-preview="${map.id}"][data-preview-state=ready]')`);
  assert.equal(await run("mindMapFeature.isOpen() || Object.keys(localStorage).some(k => k.startsWith('workbench-mind-map-draft:'))"), false);
  for (const map of fixture) {
    const resource = 'mind-maps/' + map.id;
    const open = () => run(`mindMapFeature.open('${map.id}')`);
    const boxes = async layout => {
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
    assert.deepEqual(await run(`window.galleryBoxes['${map.revision}']`), initial);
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
      assert.ok(await open());
      await boxes(layout);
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
      assert.equal(json.layout, layout);
      assert.ok(!Object.hasOwn(json, 'revision'));
      for (const image of images) {
        assert.deepEqual(image.missing, []);
        for (const node of map.nodes.filter(item => item.summary)) assert.ok(image.text.includes(node.summary));
        if (map.boundaries.length) assert.ok(image.text.includes('尾字核验') && !image.text.includes('折叠后代'));
      }
      for (const key of ['width', 'height']) assert.equal(images[1][key], Math.ceil(images[0][key] / 2));
      assert.equal((await request(resource)).revision, current.revision);
    }
  }
  console.log('L1/L3: separated summaries, four layouts, nested and split boundaries, gallery, history, decoded PNG pairs and complete JSON passed.');
}

if (require.main === module) withGallery(seed, verify, observeGallery).catch(error => { console.error(error); process.exitCode = 1; });
