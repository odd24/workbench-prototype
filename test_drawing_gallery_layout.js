const assert = require('node:assert/strict');
const {withGallery} = require('./test_drawing_gallery_workflows');

const root = '#conceptMapLibrary', results = '[data-gallery-results]';
const project = '[data-gallery-axis=project]', category = '[data-gallery-axis=category]';
const search = '#conceptMapSearch', count = '#drawingCount', more = '#galleryMore';
const menu = '#drawingCardMenu';
const card = item => `[data-drawing-id="${item.id}"]`;
const trigger = item => card(item) + ' [data-drawing-more]';
const longTitle = '中文长标题' + '显示接口信号测试'.repeat(12);
const longProject = '外部屏幕联调项目'.repeat(8);
const folder = '横向比较' + '系统启动时序'.repeat(9);
const emptyFolder = '尚未整理' + '多种设备接入方案'.repeat(8);
const folders = [folder, ...Array.from({length:32}, (_, i) => '目录' + i), emptyFolder];

async function seed({request, createTree}) {
  const name = '同名项目';
  const first = await request('projects', 'POST', {name});
  const second = await request('projects', 'POST', {name});
  assert.notEqual(first.id, second.id);
  await request('projects', 'POST', {name:longProject});
  await request('concept-map-categories', 'PUT', {categories:folders});
  await request('mind-map-categories', 'PUT', {categories:['导图专用', '预留分类', folder]});
  const tree = await createTree('导图分支', second.id, folder);
  const concept = title => request('concept-maps', 'POST', {
    title, project_id:first.id, category:folder, focus_question:(title === longTitle ? '导图分支' : '') + '如何排查长时间运行后出现的信号抖动？'.repeat(6),
    nodes:[{id:'test', text:'测试', x:40, y:20}],
  });
  const long = await concept(longTitle);
  for (let i = 0; i < 32; i++) await concept('检查显示接口 ' + String(i).padStart(2, '0'));
  return {first, second, long, tree};
}

function controls({client, field, key, click, wait, visible}) {
  const evaluate = expression => client.evaluate(expression);
  const text = selector => evaluate(`${field(selector)}.innerText`);
  const focus = selector => evaluate(`${field(selector)}.focus({preventScroll:true})`);
  const focused = selector => wait(`document.activeElement.matches(${JSON.stringify(selector)})`);
  const enter = async () => {
    // Chromium activates native buttons on the text event following keydown.
    const event = {key:'Enter', code:'Enter', windowsVirtualKeyCode:13};
    await client.call('Input.dispatchKeyEvent', {...event, type:'keyDown', text:'\r'});
    await client.call('Input.dispatchKeyEvent', {...event, type:'keyUp'});
  };
  const escape = () => key('Escape', 27);
  const activate = async selector => {
    await visible(selector);
    await focus(selector);
    await enter();
  };
  const tabTo = async (selector, limit = 10) => {
    for (let i = 0; i < limit; i++) {
      await key('Tab', 9);
      if (await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`)) return;
    }
    assert.fail('Tab 无法到达 ' + selector);
  };
  const point = async selector => {
    await visible(selector);
    return evaluate(`(async () => {
      const el = ${field(selector)};
      el.scrollIntoView({block:'nearest', behavior:'instant'});
      await new Promise(requestAnimationFrame);
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (!el.contains(document.elementFromPoint(x,y))) throw Error('控件被遮挡 ' + el.outerHTML.slice(0,120));
      return {x,y};
    })()`);
  };
  const touch = async selector => {
    await client.call('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[await point(selector)]});
    await client.call('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  };
  async function screen(width, dark) {
    const mobile = width === 390;
    await client.call('Emulation.setDeviceMetricsOverride', {width, height:mobile ? 844 : 900, deviceScaleFactor:1, mobile});
    await client.call('Emulation.setTouchEmulationEnabled', {enabled:mobile});
    await wait(`innerWidth === ${width} && ${field('.main')}.getBoundingClientRect().left === ${mobile ? 0 : 244}`);
    if (await evaluate("document.body.classList.contains('dark')") !== dark) await click('#themeToggle');
    await wait(`document.body.classList.contains('dark') === ${dark}`);
    return mobile ? touch : click;
  }
  async function fits(extra = '') {
    const check = [root, '#galleryContent', '#drawingOptions', '.concept-map-filter-panel', results,
      '[data-drawing-id]', '.concept-map-card-copy', '.gallery-owner', '.concept-map-empty', 'dialog[open]', extra]
      .filter(Boolean).join(',');
    const errors = await evaluate(`(() => {
      const out = [];
      for (const el of [document.documentElement, ...document.querySelectorAll(${JSON.stringify(check)})]) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        if (el.scrollWidth > el.clientWidth + 1 || r.left < -1 || r.right > innerWidth + 1 ||
          (el.matches('dialog,[role=menu],#drawingCardMenu,#galleryMore>div') && (r.top < -1 || r.bottom > innerHeight + 1))) {
          out.push({element:el.id || el.className || el.tagName, width:el.clientWidth, content:el.scrollWidth, box:r.toJSON()});
        }
      }
      return out.slice(0,4);
    })()`);
    assert.deepEqual(errors, [], 'gallery content should fit the viewport and open menus');
  }
  return {evaluate, text, focus, focused, enter, escape, activate, point, screen, fits, tabTo};
}

async function empty(ctx) {
  const {key, visible, hidden, wait, value, field, request} = ctx;
  const {text, activate, focused, escape, screen, fits, tabTo, enter} = controls(ctx);
  for (const dark of [false, true]) for (const width of [1440, 390]) {
    const tap = await screen(width, dark);
    assert.equal(await text(count), '0 张');
    assert.match(await text(results), /还没有图/);
    await hidden('#mindMapOverlay');
    await hidden('#conceptMapWorkspace');
    await fits();
    await tap('#newDrawing');
    await visible('#drawingDialog[open]');
    await wait(`${field('#drawingCreate')}.disabled`);
    assert.match(await text('#drawingTargetHelp'), /选择.*类型/);
    await fits();
    await tap('#drawingDialog footer [data-cancel-drawing]');
    await hidden('#drawingDialog[open]');
  }
  await screen(1440, false);
  await activate('#newDrawing');
  await key('Tab', 9);
  await focused('#drawingKind');
  await key('ArrowDown', 40);
  assert.equal(await value('#drawingKind'), 'mind');
  await tabTo('#drawingCreate:enabled');
  await enter();
  await focused('.mind-map-input');
  await escape();
  await hidden('#mindMapOverlay');
  assert.deepEqual(await request('mind-maps'), []);
}

async function checkViews(ctx, width) {
  const {change, field, value, visible, wait} = ctx;
  const {evaluate, fits, activate, focused} = controls(ctx);
  const view = name => `[data-gallery-view=${name}]`;
  const cards = `[...document.querySelectorAll('[data-drawing-id]')]`;
  const ids = () => evaluate(`${cards}.map(card => card.dataset.drawingId)`);
  await visible(view('grid') + '[aria-pressed=true]');
  await change(search, '检查显示接口', 'input');
  const rows = await ids();
  assert.equal(rows.length, 32);
  const columns = () => evaluate(`new Set(${cards}.map(el => el.getBoundingClientRect().left)).size`);
  assert.equal((await columns()) > 1, width === 1440);
  const first = await evaluate(`(() => {
    const gallery = ${field(root)}, cards = ${cards}, top = gallery.getBoundingClientRect().top;
    const target = cards[12];
    gallery.scrollTop += target.getBoundingClientRect().top - top - 4;
    return cards.find(card => card.getBoundingClientRect().bottom > top).dataset.drawingId;
  })()`);
  assert.notEqual(first, rows[0]);
  const card = `[data-drawing-id="${first}"]`, open = card + ' .concept-map-card-open';
  const offset = `${field(card)}.getBoundingClientRect().top - ${field(root)}.getBoundingClientRect().top`;
  const before = await evaluate(offset);
  for (const mode of ['list', 'grid']) {
    // Preserve scroll while keyboard focus is on the toolbar.
    await activate(view(mode));
    await focused(view(mode) + '[aria-pressed=true]');
    assert.equal(await value(search), '检查显示接口');
    assert.equal(await value('#conceptMapSortMode'), 'title');
    assert.deepEqual(await ids(), rows);
    assert.equal(await evaluate("document.querySelectorAll('[data-gallery-preview]').length"), mode === 'grid' ? rows.length : 0);
    assert.equal((await columns()) > 1, mode === 'grid' && width === 1440);
    assert.ok(Math.abs(await evaluate(offset) - before) < 2, 'same first visible card and offset after ' + mode);
    await fits();
  }
  await activate(open);
  await wait(`currentConceptMap?.id === '${first}'`);
  await activate('#closeConceptMap');
  await focused(open);
  assert.ok(Math.abs(await evaluate(offset) - before) < 2, 'return restores the opened card and its position');
  await activate('#clearConceptMapFilters');
}

async function checkMenu(ctx, item, tap) {
  const {field, hidden, key, value, visible} = ctx;
  const {evaluate, fits, focused, escape} = controls(ctx);
  const button = trigger(item);
  const height = () => evaluate(`${field(card(item))}.getBoundingClientRect().height`);
  const before = await height();
  await tap(button);
  await visible(menu);
  await focused(menu + ' [data-action=open]');
  assert.equal(await evaluate(`${field(button)}.getAttribute('aria-expanded')`), 'true');
  assert.equal(await evaluate(`${field(button)}.getAttribute('aria-controls')`), 'drawingCardMenu');
  await hidden('#conceptMapWorkspace');
  await hidden('#mindMapOverlay');
  assert.equal(await height(), before, 'the floating menu must not resize its card');
  await fits(menu);
  assert.ok(await evaluate(`(() => {
    const anchor = ${field(button)}.getBoundingClientRect();
    const bounds = ${field(card(item))}.getBoundingClientRect();
    const panel = ${field(menu)}.getBoundingClientRect();
    return panel.left >= bounds.left && panel.right <= bounds.right &&
      (panel.bottom <= anchor.top || panel.top >= anchor.bottom);
  })()`), 'the panel stays within its column without covering the trigger');
  assert.equal(await value(menu + ' [data-project]'), item.project_id);
  assert.equal(await value(menu + ' [data-move]'), folder);
  assert.equal(await evaluate(`${field(menu + ' [data-move]')}.title`), folder);
  assert.ok(await evaluate(`Array.from(${field(menu + ' [data-project]')}.options).some(o => o.text.includes('${longProject}'))`));
  assert.deepEqual(await evaluate(`[...${field(menu)}.querySelectorAll('button,select')]
    .filter(el => el.scrollHeight > el.clientHeight + 1).map(el => el.outerHTML.slice(0,90))`), []);
  for (const target of ['[data-project]', '[data-move]', '[data-action=trash]']) {
    await key('Tab', 9);
    await focused(menu + ' ' + target);
  }
  await escape();
  await hidden(menu);
  await focused(button);
  assert.equal(await evaluate(`${field(button)}.getAttribute('aria-expanded')`), 'false');
  assert.equal(await evaluate(`Boolean(${field(menu)})`), false);
  await tap(button);
  await visible(menu);
  await tap(button);
  await hidden(menu);
}

async function exercise(ctx) {
  const {client, fixture, field, change, click, visible, hidden, value, key, wait} = ctx;
  const {first, second, long, tree} = fixture;
  const {evaluate, text, focus, focused, enter, escape, activate, point, screen, fits, tabTo} = controls(ctx);
  const open = `[data-open-concept-map="${long.id}"]`, title = open + ' h3';
  const longButton = trigger(long);
  for (const owner of [first, second]) {
    assert.equal(await evaluate(`${field(`[data-quick-project="${owner.id}"]`)}.title`), owner.name + ' · ' + owner.id);
  }
  await change('#conceptMapSortMode', 'title');
  for (const dark of [false, true]) for (const width of [1440, 390]) {
    const tap = await screen(width, dark);
    assert.ok((await text('#projectLinks')).includes(longProject));
    assert.ok(await evaluate(`${field('.sidebar .nav')}.scrollWidth <= ${field('.sidebar .nav')}.clientWidth + 1`));
    await fits();
    await tap(category);
    await visible(`#drawingOptions>button[data-quick-category="${folder}"]`);
    await tap(more + ' summary');
    await visible(more + '[open] input');
    await fits(more + '>div');
    await change(more + ' input', '尚未整理', 'input');
    await tap(`[data-quick-category="${emptyFolder}"]`);
    await visible('[data-new-in-folder]');
    await fits();
    assert.match(await text(results), /没有符合条件的图/);
    assert.ok((await text(results)).includes(emptyFolder));
    await visible('#drawingOptions>button[aria-pressed=true][data-quick-category="' + emptyFolder + '"]');
    await tap('[data-new-in-folder]');
    await visible('#drawingDialog[open]');
    await change('#drawingKind', 'mind');
    assert.equal(await value('#drawingCategory'), emptyFolder);
    assert.match(await text('#drawingTargetHelp'), /没有所选分类/);
    assert.ok(await evaluate(`${field('#drawingCreate')}.disabled`));
    await fits();
    await tap('#drawingDialog footer [data-cancel-drawing]');
    await tap('[data-clear-drawings]');
    await focused(search);
    await tap(project);
    await change(search, '中文长标题', 'input');
    await visible(title);
    assert.equal(await text(title), longTitle);
    assert.equal(await evaluate(`${field(open)}.title`), longTitle);
    assert.ok(await evaluate(`${field(title)}.clientHeight <= 2 * parseFloat(getComputedStyle(${field(title)}).lineHeight) + 1`));
    await fits();
    await checkMenu(ctx, long, tap);
    await tap('[data-gallery-view=list]');
    await checkMenu(ctx, long, tap);
    await change(search, '导图分支', 'input');
    await checkMenu(ctx, tree, tap);
    await tap('[data-gallery-view=grid]');
    await checkMenu(ctx, tree, tap);
    await tap(trigger(tree));
    await visible(menu);
    await tap(count);
    await hidden(menu);
    if (width === 1440) {
      await tap(trigger(tree));
      await visible(menu);
      await tap(longButton);
      await focused(menu + ' [data-action=open]');
      assert.equal(await evaluate(`document.querySelectorAll('${menu}').length`), 1);
      assert.equal(await value(menu + ' [data-project]'), first.id);
      await tap(menu + ' [data-action=open]');
      await hidden(menu);
      await wait(`currentConceptMap?.id === '${long.id}'`);
      await tap('#closeConceptMap');
      await focused(open);
    }
    await checkViews(ctx, width);
  }
  await screen(1440, false);
  await click(search);
  await client.call('Input.insertText', {text:'中文长标题'});
  await visible(title);
  const color = `getComputedStyle(${field(longButton)}).backgroundColor`;
  const normal = await evaluate(color);
  await client.call('Input.dispatchMouseEvent', {type:'mouseMoved', ...await point(longButton)});
  await wait(`${field(longButton)}.matches(':hover') && ${color} !== ${JSON.stringify(normal)}`);
  await focus(longButton);
  await key('Tab', 9, 8);
  await focused(open + ':focus-visible');
  assert.ok(await evaluate(`parseFloat(getComputedStyle(${field(open)}).outlineWidth) > 0`));
  assert.ok(await evaluate(`${field(title)}.clientHeight >= ${field(title)}.scrollHeight - 1`));
  await enter();
  await visible('#conceptMapWorkspace');
  await activate('#closeConceptMap');
  await focused(open);
  assert.equal(await value(search), '中文长标题');
  await activate('#clearConceptMapFilters');
  await focused(search);
  await tabTo('#galleryKind');
  await key('ArrowDown', 40);
  await wait(`${field(count)}.innerText === '1 张'`);
  await visible(`[data-tree="${tree.id}"]`);
  await activate('#clearConceptMapFilters');
  await activate(category);
  await activate('#galleryMore summary');
  await key('Tab', 9);
  await focused('#galleryMore input');
  await escape();
  await focused('#galleryMore summary');
  await hidden('#galleryMore[open]');
}

async function main() {
  await withGallery(() => null, empty);
  await withGallery(seed, exercise);
  console.log('Drawing gallery layout passed: 1440/390, light/dark, empty states, long names, keyboard, pointer and touch.');
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
