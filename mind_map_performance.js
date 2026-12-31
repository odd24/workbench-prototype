// Run explicitly with node mind_map_performance.js. Each round has a fresh profile and data directory.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {withGallery} = require('./test_drawing_gallery_workflows');

function sample(size, repeat, shape) {
  const nodes = Array.from({length:size}, (_, i) => ({
    id:'n' + i, text:i ? '项目分析分支'.repeat(repeat) + i : '影响分析', children:[], collapsed:false,
  }));
  for (let i = 1; i < size; i += 1) {
    const parent = shape === 'wide' ? 0 : shape === 'deep' ? i - 1 : Math.floor((i - 1) / 6);
    nodes[parent].children.push(nodes[i].id);
    if (!parent) nodes[i].side = i % 2 ? 'right' : 'left';
  }
  return {creation_key:randomUUID().replaceAll('-', ''), version:1, kind:'mind_map',
    title:nodes[0].text, root_id:'n0', layout:'balanced', viewport:{x:0, y:0, zoom:1}, nodes};
}

// Runs entirely inside the page. Leave instrumentation out of the timed samples.
async function measureInput(count) {
  const input = document.activeElement;
  if (!input.matches('.mind-map-addition')) throw new Error('missing temporary topic');
  const overlay = document.querySelector('#mindMapOverlay');
  const frame = () => new Promise(requestAnimationFrame);
  function append(char) {
    input.value += char;
    const event = new InputEvent('input', {inputType:'insertText', data:char, bubbles:true});
    const start = performance.now();
    input.dispatchEvent(event);
    return start;
  }
  const sync = [], next = [];
  let first;
  await frame();
  for (let i = 0; i < count + 3; i += 1) {
    const start = append('新');
    const elapsed = performance.now() - start;
    if (!i) first = elapsed;
    if (count === 11) input.getBoundingClientRect();
    await frame();
    if (i >= 3) {
      sync.push(elapsed);
      next.push(performance.now() - start);
    }
  }
  const prototype = CanvasRenderingContext2D.prototype;
  const original = prototype.measureText;
  const lines = () => [...overlay.querySelectorAll('.mind-map-world > svg *')];
  const before = lines();
  let calls = 0;
  try {
    prototype.measureText = function (...args) {
      calls += 1;
      return original.apply(this, args);
    };
    append('增');
    await frame();
  } finally {
    prototype.measureText = original;
  }
  if (document.activeElement !== input || input.value !== '新'.repeat(count + 3) + '增') throw new Error('input lost');
  return {visible:overlay.querySelectorAll('[data-node]').length, first, sync, next, calls,
    svg:before.length, replaced:before.filter(node => !node.isConnected).length,
    zoom:overlay.querySelector('[data-role=zoom]').textContent, font:getComputedStyle(input).font};
}

function percentile(values, p = .5) {
  const sorted = [...values].sort((a, b) => a - b);
  return +sorted[Math.ceil(sorted.length * p) - 1].toFixed(2);
}

async function main() {
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd:__dirname, encoding:'utf8'}).trim();
  const samples = [[10, 1], [100, 1], [499, 1], [499, 4], [499, 16], [499, 1, 'wide'], [499, 1, 'deep']];
  const rows = [];
  for (let round = 1; round <= 3; round += 1) {
    await withGallery(async () => {}, async ({client, request, key}) => {
      const {product} = await client.call('Browser.getVersion');
      const info = await client.evaluate('document.fonts.ready.then(() => [navigator.userAgent, innerWidth, innerHeight, devicePixelRatio])');
      console.log(JSON.stringify({commit, round, product, info, gpu:false, warmup:3, inputs:30}));
      for (const [size, repeat, shape = 'six'] of samples) {
        const map = await request('mind-maps', 'POST', sample(size, repeat, shape));
        const resource = 'mind-maps/' + map.id;
        const open = await client.evaluate(`(async () => {
          const start = performance.now();
          if (!await mindMapFeature.open('${map.id}')) throw new Error('open failed');
          await new Promise(requestAnimationFrame);
          return performance.now() - start;
        })()`);
        const run = async count => {
          if (shape === 'deep') await client.evaluate(`document.querySelector('#mindMapOverlay [data-node="n498"] .mind-map-label').click()`);
          await key('Tab', 9);
          const result = await client.evaluate(`(${measureInput})(${count})`);
          assert.equal(result.visible, size + 1);
          await key('Escape', 27);
          return result;
        };
        const legacy = await run(11), result = await run(30);
        assert.equal(await client.evaluate('mindMapFeature.close()'), true);
        assert.deepEqual(await request(resource + '/history'), []);
        assert.equal((await request(resource)).revision, map.revision);
        const name = [shape, size + 1, repeat * 6].join('-');
        const row = {name, open:+open.toFixed(2), first:+legacy.first.toFixed(2),
          legacy:percentile(legacy.sync), legacyCalls:legacy.calls, median:percentile(result.sync),
          p95:percentile(result.sync, .95), frame:percentile(result.next), frame95:percentile(result.next, .95),
          calls:result.calls, replaced:result.replaced, svg:result.svg};
        rows.push(row);
        console.log(JSON.stringify({round, zoom:legacy.zoom, font:legacy.font, ...row}));
      }
    });
  }
  for (const name of new Set(rows.map(row => row.name))) {
    const group = rows.filter(row => row.name === name);
    const keys = Object.keys(group[0]).filter(key => key !== 'name');
    console.log(JSON.stringify({summary:name, ...Object.fromEntries(keys.map(k => [k, percentile(group.map(row => row[k]))]))}));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
