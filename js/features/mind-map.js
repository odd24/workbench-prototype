(function (global) {
  'use strict';
  const model = global.Workbench.mindMapModel;
  const uuid = () => global.crypto.randomUUID();
  const colors = ['#3476ce', '#16816e', '#a35c20', '#8756c4', '#b84771', '#54762a'];
  const fills = ['#e2edff', '#dbf2eb', '#f9ead9', '#eee6fa', '#fae5ee', '#eaf1da'];
  const svg = name => document.createElementNS('http://www.w3.org/2000/svg', name);
  const path = id => '/mind-maps/' + encodeURIComponent(id);
  const request = (method, value) => ({method, body:JSON.stringify(value)});
  const layoutLabels = {balanced:'左右展开', right:'向右展开', left:'向左展开', down:'向下展开'};
  const commandKey = /Mac|iPhone|iPad/.test(global.navigator.userAgentData?.platform || global.navigator.platform) ? '⌘' : 'Ctrl+';
  const keyboardGuide = [
    ['选中单个主题', [
      ['Tab / Insert', '添加子主题'],
      ['Enter', '添加同级主题，中心主题则添加分支'],
      ['Shift+Enter', '在当前分支前插入主题'],
      [commandKey + 'Enter', '为当前分支插入父主题'],
      ['F2 / 空格', '编辑主题'],
      ['Delete', '删除分支'],
      ['Alt+↑ / ↓', '上移或下移分支'],
      ['方向键', '在父主题、子主题和同级主题间移动，方向随结构变化'],
      [commandKey + 'C', '复制整个分支'],
      [commandKey + 'X', '剪切整个分支'],
      [commandKey + 'V', '将分支粘贴到当前主题下，也可粘贴多行文本'],
      ['Esc', '收起主题工具或取消添加联系'],
    ]],
    ['编辑主题文字', [
      ['Enter', '保存并添加同级主题，中心主题则添加分支'],
      ['Tab / Insert', '保存并添加子主题'],
      ['Shift+Enter', '换行'],
      [commandKey + 'Enter', '保存文字'],
      ['Esc', '取消本次编辑'],
    ]],
    ['概要和联系线', [
      ['直接键入文字', '替换已选概要的文字'],
      ['Enter / 空格', '聚焦概要或联系线后，打开编辑'],
      ['Delete', '删除选中的概要或聚焦的联系线'],
      ['Enter / Tab / Insert', '编辑概要时保存文字，也可用 ' + commandKey + 'Enter'],
      ['Shift+Enter', '编辑概要时换行'],
      ['Esc', '取消编辑概要，或退出概要选择'],
    ]],
    ['撤销和重做', [
      [commandKey + 'Z', '撤销图上操作'],
      [commandKey + 'Shift+Z / ' + commandKey + 'Y', '重做图上操作'],
    ]],
    ['查找和定位', [
      [commandKey + 'F', '打开大纲并查找主题（焦点在画布或按钮时）'],
      ['↑ / ↓', '在大纲搜索框与列表内定位匹配项'],
      ['Enter', '从搜索框跳到首个匹配主题，从列表跳到当前项'],
      ['Esc', '关闭大纲'],
    ]],
    ['拖动和多选', [
      [commandKey + '点击主题', '逐个选中或取消选中主题'],
      [commandKey + 'C', '按树序复制所选分支，已选后代不重复'],
      [commandKey + 'V', '先单选一个目标，再粘贴全部分支'],
      [commandKey + 'Z', '一次撤销整批粘贴，编辑文字时只撤销文字'],
      ['Shift+拖动画布空白处', '框选主题'],
      ['Alt+拖动到画布空白处', '转为自由主题'],
      ['Esc', '取消拖动'],
    ]],
  ];
  const curve = ({x1, x2, y1, y2, vertical}) => vertical
    ? [x1, (y1 + y2) / 2, x2, (y1 + y2) / 2]
    : [(x1 + x2) / 2, y1, (x1 + x2) / 2, y2];

  function create({root, api, confirmDialog, promptDialog, onClose, onSaved, spaceKey = () => ''}) {
    root.classList.add('mind-map-overlay');
    root.innerHTML = `
      <header class="mind-map-toolbar">
        <div class="mind-map-file">
          <button data-action="back" title="返回图库">返回图库</button>
          <div><strong data-role="title"></strong><span data-role="status" role="status"></span></div>
          <button data-action="retry" hidden>重试保存</button><button data-action="conflict" hidden>处理冲突</button>
        </div>
        <div class="mind-map-insert" role="group" aria-label="添加主题">
          <button data-action="toolbar-child" title="添加子主题（Tab / Insert）" aria-keyshortcuts="Tab Insert">＋ 子主题 <kbd aria-hidden="true">Tab</kbd></button>
          <button data-action="toolbar-sibling" title="添加同级主题（Enter）" aria-keyshortcuts="Enter">＋ 同级主题 <kbd aria-hidden="true">Enter</kbd></button>
        </div>
        <div class="mind-map-commands" role="group" aria-label="画布操作">
          <button data-action="undo" title="撤销（${commandKey}Z）">撤销</button>
          <button data-action="redo" title="重做（${commandKey}Shift+Z）">重做</button>
          <button data-action="layout" title="切换左右展开或向右展开"></button>
          <button data-action="outline" aria-expanded="false">大纲</button>
          <button data-action="relation" aria-pressed="false" title="将选中主题与另一个主题用联系线连接">联系</button>
          <button data-action="group-boundary" hidden>添加共有外框</button>
          <button data-action="format" aria-expanded="false" aria-controls="mind-map-format">格式</button>
          <button data-action="keyboard-guide" aria-haspopup="dialog" aria-expanded="false" aria-controls="mind-map-keyboard-guide">快捷键</button>
          <details><summary>更多</summary><div>
            <button data-action="relation-list">联系列表</button>
            <button data-action="history">版本历史</button>
            <div class="mind-map-export-options" role="group" aria-label="导出">
              <button data-action="png">导出 PNG</button>
              <button data-action="png-small">缩小导出 PNG</button>
              <button data-action="json">导出 JSON</button>
            </div>
          </div></details>
        </div>
      </header>
      <div class="mind-map-canvas" tabindex="0" aria-label="思维导图画布" aria-description="拖动空白处平移，按住 Shift 拖动可框选主题">
        <div class="mind-map-world"><svg aria-label="主题连线"></svg><div data-role="nodes"></div></div>
        <aside id="mind-map-format" class="mind-map-format" aria-label="格式" hidden>
          <header><strong>格式</strong><button data-action="format-close" aria-label="关闭格式">×</button></header>
          <div class="mind-map-format-tabs" role="group" aria-label="格式范围">
            <button data-action="format-map" aria-pressed="true">全图</button>
            <button data-action="format-node" aria-pressed="false">选中主题</button>
          </div>
          <fieldset data-role="map-format" aria-label="全图格式">
            <div>主题</div>
            <div class="mind-map-theme-options" role="group" aria-label="主题">
              ${model.themes.map(({id, label, colors}) => `<button data-action="format-theme" data-theme="${id}" aria-pressed="false">
                <span class="mind-map-theme-sample" aria-hidden="true">${[0, 1, 2, 3].map(index => `<i style="--swatch:${colors[index] || ['#273b68', '#557acc', '#bd7254', '#428576'][index]}"></i>`).join('')}</span>${label}</button>`).join('')}
            </div>
            <label>字体<select data-format="font"><option value="sans">无衬线</option><option value="serif">衬线</option><option value="mono">等宽</option></select></label>
            <label>结构<select data-format="layout">${Object.entries(layoutLabels).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
            <details class="mind-map-custom-colors"><summary>自定义配色</summary>
              <label>画布背景<input data-palette="background" type="color"></label>
              ${colors.map((_, index) => `<label>分支色 ${index + 1}<input data-palette="${index}" type="color"></label>`).join('')}
            </details>
          </fieldset>
          <fieldset data-role="node-format" aria-label="选中主题格式" hidden>
            <p data-role="format-name"></p>
            <label>文字颜色<input data-format="text_color" type="color"></label>
            <label>填充颜色<input data-format="fill_color" type="color"></label>
            <label>字号<select data-format="font_size"><option value="">跟随主题</option>${Array.from({length:25}, (_, i) => `<option value="${i + 12}">${i + 12} px</option>`).join('')}</select></label>
            <label>形状<select data-format="shape"><option value="">跟随主题</option><option value="rounded">圆角矩形</option><option value="pill">胶囊形</option><option value="box">矩形</option><option value="underline">下划线</option></select></label>
            <label>粗体<select data-format="bold"><option value="">跟随主题</option><option value="true">开启</option><option value="false">关闭</option></select></label>
            <label>斜体<select data-format="italic"><option value="">跟随主题</option><option value="true">开启</option><option value="false">关闭</option></select></label>
            <div class="mind-map-format-actions">
              <button data-action="format-copy">复制样式</button>
              <button data-action="format-paste">粘贴样式</button>
            </div>
            <button data-action="format-reset">重置主题格式</button>
          </fieldset>
        </aside>
        <div class="mind-map-zoom" role="group" aria-label="视图缩放">
          <button data-action="zoom-out" title="缩小" aria-label="缩小">−</button><button data-role="zoom" data-action="actual-size" title="恢复实际大小（100%）并居中选中主题" aria-label="当前缩放比例 100%，恢复实际大小">100%</button><button data-action="zoom-in" title="放大" aria-label="放大">＋</button>
          <button data-action="fit" title="适应画布">适应画布</button>
        </div>
      </div>
      <dialog id="mind-map-keyboard-guide" class="mind-map-keyboard-guide" aria-labelledby="mind-map-keyboard-title">
        <header><strong id="mind-map-keyboard-title">快捷键</strong><button data-action="close-keyboard-guide" aria-label="关闭快捷键" autofocus>×</button></header>
        <div class="mind-map-keyboard-list" tabindex="0" role="region" aria-label="快捷键列表">
          ${keyboardGuide.map(([label, rows]) => `<section><h3>${label}</h3><dl>
            ${rows.map(([key, meaning]) => `<div><dt><kbd>${key}</kbd></dt><dd>${meaning}</dd></div>`).join('')}
          </dl></section>`).join('')}
          <p>中心主题固定，支持编辑、复制和添加分支。多选时可复制、撤销、重做、拖动和批量调整格式。</p>
        </div>
      </dialog>`;
    const role = name => root.querySelector(`[data-role="${name}"]`);
    const action = name => root.querySelector(`[data-action="${name}"]`);
    const canvas = root.querySelector('.mind-map-canvas');
    const world = root.querySelector('.mind-map-world');
    const connections = world.querySelector('svg');
    const nodesHost = role('nodes');
    const format = root.querySelector('.mind-map-format');
    const guide = root.querySelector('.mind-map-keyboard-guide');
    const guideButton = action('keyboard-guide');
    const outline = global.Workbench.mindMapOutline?.create(root, {navigate:navigateOutline});
    const measure = document.createElement('canvas').getContext('2d');
    let measuredFont;
    let state, selected, editor, geometry, drag, pan, preview;
    let focusBeforeGuide;
    let suppressDragClick = false;
    let selectedSummary;
    const selection = new Set();
    let selectionCleared = false;
    let marquee;
    let openGeneration = 0;
    let commandFocus = true;
    let formatScope = 'map';
    let relationSource = null;
    let copiedStyle;
    const status = value => { role('status').textContent = value; };
    const portability = graph => {
      const {revision, expected_revision, ...portable} = graph;
      return portable;
    };
    const draftPrefix = space => `workbench-mind-map-draft:3:${encodeURIComponent(space)}:`;
    const draftKey = s => draftPrefix(s.space) + s.session + ':' + (s.graph.id || 'new-' + s.creationKey);
    const handoffKey = 'workbench-mind-map-handoff';

    function retireDraft(record) {
      if (record && localStorage.getItem(record.key) === record.raw) localStorage.removeItem(record.key);
    }

    function persistDraft(s = state, leaving = false) {
      if (!s || s !== state || s.seq === s.saved && !editor && !s.conflict) return;
      try {
        const previous = s.draft;
        let key = draftKey(s);
        // A duplicated tab can inherit sessionStorage. Only this open instance
        // may update its own last verified bytes, never a different copy.
        const current = localStorage.getItem(key);
        if (current !== null && (previous?.key !== key || previous.raw !== current)) {
          s.session = uuid();
          key = draftKey(s);
        }
        const handoff = leaving ? uuid() : undefined;
        const raw = JSON.stringify({
          schema:3, session:s.session, serial:++s.serial, time:Date.now(), handoff,
          graph:portability(s.graph), base:s.graph.revision, conflict:Boolean(s.conflict), dirty:s.seq !== s.saved,
          creationKey:s.creationKey, original:s.original, retryTarget:s.retryTarget, edit:editor
            ? {id:editor.id, add:editor.add, value:editor.input.value, ...(editor.summary ? {summary:true} : {})} : null,
        });
        localStorage.setItem(key, raw);
        if (localStorage.getItem(key) !== raw) throw new Error('草稿写入未确认');
        s.draft = {key, raw};
        s.draftFailed = false;
        if (previous && previous.key !== key) retireDraft(previous);
        if (s.source) {
          retireDraft(s.source);
          s.source = null;
        }
        if (handoff) sessionStorage.setItem(handoffKey, handoff);
      } catch {
        s.draftFailed = true;
        status('本地草稿保存失败，请先保留输入');
      }
    }

    function readDraft(s) {
      const records = [];
      try {
        const legacy = `workbench-mind-map-draft:${s.space}:${s.graph.id || 'new'}`;
        for (const key of Object.keys(localStorage)) {
          if (key !== legacy && !key.startsWith(draftPrefix(s.space))) continue;
          const raw = localStorage.getItem(key);
          let draft;
          try { draft = JSON.parse(raw); } catch { continue; }
          const graph = draft?.graph;
          if (graph?.kind !== 'mind_map' || graph.id !== s.graph.id || !Array.isArray(graph.nodes) ||
              (graph.id ? graph.root_id !== s.graph.root_id : !/^[0-9a-f]{32}$/.test(draft.creationKey))) continue;
          if (key === legacy ? ![1, 2].includes(draft.schema)
            : draft.schema !== 3 || !draft.session || key !== draftKey({...draft, space:s.space})) continue;
          records.push({key, raw, draft, legacy:key === legacy});
        }
      } catch { status('无法读取本地草稿'); }
      return records.sort((a, b) => (b.draft.time || 0) - (a.draft.time || 0));
    }

    function clearDraft(s) {
      try {
        retireDraft(s.draft);
        s.draft = null;
        s.source = null;
        s.draftFailed = false;
      } catch { status('本地草稿未能清除'); }
    }

    function currentView() {
      return editor?.view || state.graph.viewport;
    }

    function viewport() {
      const {x, y, zoom} = currentView();
      world.style.transform = `translate(${x}px,${y}px) scale(${zoom})`;
      const output = role('zoom'), percentage = `${Math.round(zoom * 100)}%`;
      if (output.textContent !== percentage) {
        output.textContent = percentage;
        output.setAttribute('aria-label', `当前缩放比例 ${percentage}，恢复实际大小`);
      }
      positionTools();
    }

    function positionTools() {
      if (!state || !commandFocus || drag?.marker) return;
      const tools = nodesHost.querySelector('.mind-map-node-tools');
      if (!tools) return;
      const zoom = currentView().zoom;
      const available = canvas.getBoundingClientRect();
      tools.classList.remove('above', 'beside');
      tools.style.setProperty('--mind-tool-scale', 1 / zoom);
      tools.style.setProperty('--mind-tool-offset', '0px');
      const bounds = tools.getBoundingClientRect();
      const formatLeft = format.hidden ? available.right : format.getBoundingClientRect().left;
      const edge = formatLeft - available.left >= bounds.width + 8 ? formatLeft : available.right;
      const clampedLeft = Math.max(available.left + 4, Math.min(bounds.left, edge - bounds.width - 4));
      const dx = clampedLeft - bounds.left;
      const selectedBox = geometry.boxes.get(selected);
      const view = currentView();
      const originX = available.left + view.x, originY = available.top + view.y;
      const positionMenu = () => {
        const menu = tools.querySelector('details[open] .mind-map-tool-menu');
        if (!menu) return;
        const bar = tools.getBoundingClientRect();
        const width = menu.getBoundingClientRect().width;
        const menuEdge = formatLeft - available.left >= width + 8 ? formatLeft : available.right;
        const left = Math.max(available.left + 4, Math.min(bar.right - width, menuEdge - width - 4));
        const zoomBox = root.querySelector('.mind-map-zoom').getBoundingClientRect();
        const floor = left + width > zoomBox.left && left < zoomBox.right ? zoomBox.top : available.bottom;
        const below = floor - bar.bottom - 9;
        const above = bar.top - available.top - 9;
        const openAbove = below < Math.min(menu.scrollHeight, 360) && above > below;
        menu.classList.toggle('above', openAbove);
        tools.style.setProperty('--mind-tool-menu-offset', `${left - bar.left - tools.clientLeft}px`);
        tools.style.setProperty('--mind-tool-menu-height', `${Math.max(0, openAbove ? above : below)}px`);
      };
      if (state.graph.layout === 'down' && selectedBox) {
        const right = originX + (selectedBox.x + selectedBox.width + 6) * zoom;
        const left = originX + (selectedBox.x - 6) * zoom - bounds.width;
        const sideX = right + bounds.width <= edge - 4 ? right : left >= available.left + 4 ? left : null;
        if (sideX !== null) {
          tools.classList.add('beside');
          tools.style.setProperty('--mind-tool-offset', `${(sideX - bounds.left) / zoom}px`);
          positionMenu();
          return;
        }
      }
      const score = top => {
        const bottom = top + bounds.height;
        let covered = Math.max(0, available.top + 4 - top, bottom - available.bottom + 4) * bounds.width;
        for (const box of geometry.boxes.values()) {
          if (box === selectedBox) continue;
          const left = originX + box.x * zoom, y = originY + box.y * zoom;
          const width = Math.min(left + box.width * zoom, bounds.right + dx) - Math.max(left, bounds.left + dx);
          const height = Math.min(y + box.height * zoom, bottom) - Math.max(y, top);
          if (width > 0 && height > 0) covered += width * height;
        }
        return covered;
      };
      const above = selectedBox && score(originY + (selectedBox.y - 5) * zoom - bounds.height) < score(bounds.top);
      if (above) {
        tools.classList.add('above');
      }
      tools.style.setProperty('--mind-tool-offset', `${dx / zoom}px`);
      positionMenu();
    }

    function fit(mark = true) {
      const {minX, minY, maxX, maxY} = geometry;
      const width = !format.hidden && format.offsetLeft >= 360 ? format.offsetLeft : canvas.clientWidth;
      const zoom = Math.max(.2, Math.min(1, (width - 90) / (maxX - minX), (canvas.clientHeight - 105) / (maxY - minY)));
      state.graph.viewport = {zoom, x:width / 2 - (minX + maxX) * zoom / 2, y:canvas.clientHeight / 2 - (minY + maxY) * zoom / 2};
      viewport();
      if (mark && state.graph.title && !preview) changed();
    }

    function actualSize() {
      const box = geometry.boxes.get(selected) || geometry.boxes.get(state.graph.root_id);
      state.graph.viewport = {zoom:1, x:canvas.clientWidth / 2 - box.x - box.width / 2, y:canvas.clientHeight / 2 - box.y - box.height / 2};
      viewport();
      if (state.graph.title && !preview) changed();
    }

    function reveal(id = selected) {
      const box = geometry.boxes.get(id);
      if (!box) return;
      const view = state.graph.viewport;
      const x = view.x + (box.x + box.width / 2) * view.zoom, y = view.y + (box.y + box.height / 2) * view.zoom;
      const panelEdge = format.hidden ? canvas.clientWidth : format.offsetLeft;
      const rightBound = panelEdge >= 100 ? panelEdge : canvas.clientWidth;
      if (x >= 32 && x <= rightBound - 32 && y >= 25 && y <= canvas.clientHeight - 38) return;
      view.x += rightBound / 2 - x;
      view.y += canvas.clientHeight / 2 - y;
      viewport();
    }

    function button(text, name, title = text) {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = text;
      element.title = title;
      element.dataset.action = name;
      return element;
    }

    function styleNode(element, level, color, style) {
      element.classList.add(`mind-map-node-${level}`);
      element.classList.toggle('mind-map-node-underline', style.underline);
      const variables = {
        '--branch':color === -1 ? 'var(--mind-root-fill)' : `var(--mind-branch-${color}, ${colors[color]})`,
        '--branch-fill':`var(--mind-branch-fill-${color}, ${fills[color] || 'transparent'})`,
        '--node-ink':style.ink || (level === 'root' && !style.underline ? 'var(--mind-root-ink, #fff)' : 'var(--mind-topic-ink, var(--mind-text, var(--text)))'),
        '--node-fill':style.fill || (style.underline ? 'transparent' : level === 'root' ? 'var(--mind-root-fill)' : 'var(--branch-fill)'),
        '--node-font':style.font,
        '--node-line-height':`${style.lineHeight}px`,
        '--node-pad-x':`${style.padX}px`,
        '--node-pad-y':`${style.padY}px`,
        '--node-radius':`${style.radius}px`,
        '--node-align':style.align,
      };
      for (const [name, value] of Object.entries(variables)) element.style.setProperty(name, value);
    }

    function showFormat(open) {
      format.hidden = !open;
      action('format').setAttribute('aria-expanded', String(open));
      if (open) {
        updateFormat(preview || state.graph);
        if (!preview) {
          const view = state.graph.viewport;
          const left = view.x + geometry.minX * view.zoom, right = view.x + geometry.maxX * view.zoom;
          if (format.offsetLeft >= 360 && left >= 0 && right <= canvas.clientWidth && right > format.offsetLeft - 12) {
            fit(false);
          } else reveal();
        }
      }
      positionTools();
    }

    function toHex(color, fallback) {
      if (/^#[0-9a-f]{6}$/i.test(color)) return color;
      if (typeof color !== 'string') return fallback;
      const channels = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1);
      return channels ? '#' + channels.map(value => Number(value).toString(16).padStart(2, '0')).join('') : fallback;
    }

    function currentPalette() {
      const computed = getComputedStyle(canvas);
      return {
        background:toHex(computed.backgroundColor, '#ffffff'),
        colors:colors.map((fallback, index) => toHex(computed.getPropertyValue(`--mind-branch-${index}`).trim(), fallback)),
      };
    }

    function updateFormat(graph) {
      if (format.hidden) return;
      const graphScope = formatScope === 'map';
      for (const scope of ['map', 'node']) {
        action('format-' + scope).setAttribute('aria-pressed', String(formatScope === scope));
      }
      role('map-format').hidden = !graphScope;
      role('node-format').hidden = graphScope;
      role('map-format').disabled = Boolean(preview);
      const activeTheme = model.themes.some(theme => theme.id === graph.theme) ? graph.theme : 'classic';
      for (const item of format.querySelectorAll('[data-theme]')) item.setAttribute('aria-pressed', String(!graph.palette && item.dataset.theme === activeTheme));
      format.querySelector('[data-format="font"]').value = graph.font || 'sans';
      format.querySelector('[data-format="layout"]').value = graph.layout;
      const palette = currentPalette();
      for (const input of format.querySelectorAll('[data-palette]')) {
        input.value = input.dataset.palette === 'background' ? palette.background : palette.colors[Number(input.dataset.palette)];
      }
      const box = selectionCleared || selectedSummary ? null : geometry?.boxes.get(selected);
      role('node-format').disabled = Boolean(preview) || !box;
      role('format-name').textContent = selection.size > 1 ? `已选择 ${selection.size} 个主题` : box?.node.text || '请选择主题';
      if (!box) return;
      const computed = getComputedStyle(nodesHost.querySelector('.mind-map-node.selected .mind-map-label') || canvas);
      format.querySelector('[data-format="text_color"]').value = box.style.ink || toHex(computed.color, '#273346');
      format.querySelector('[data-format="fill_color"]').value = box.style.fill || toHex(computed.backgroundColor, toHex(getComputedStyle(canvas).backgroundColor, '#ffffff'));
      format.querySelector('[data-format="font_size"]').value = box.node.style?.font_size || '';
      for (const field of ['shape', 'bold', 'italic']) {
        format.querySelector(`[data-format="${field}"]`).value = box.node.style?.[field] ?? '';
      }
      action('format-paste').disabled = !copiedStyle;
      action('format-copy').disabled = selection.size > 1;
      action('format-reset').disabled = !styleTargets().some(node => Object.keys(node.style || {}).length);
    }

    function styleTargets() {
      const nodes = model.byId(state.graph);
      return [...(selection.size > 1 ? selection : [selected])].map(id => nodes.get(id)).filter(Boolean);
    }

    function updateInsertTools(graph) {
      const canActOnTopic = !preview && !selectionCleared && !selectedSummary && selection.size < 2;
      const canAdd = canActOnTopic && graph.nodes.length < 500;
      action('toolbar-child').disabled = !canAdd;
      action('toolbar-sibling').disabled = !canAdd || (editor?.id ?? selected) === graph.root_id;
      action('relation').disabled = !canActOnTopic;
      const boundary = action('group-boundary');
      const existing = !preview && selectedBoundary(graph);
      boundary.hidden = !existing && (preview || selection.size < 2 || !model.boundaryTopics(graph, [...selection]));
      boundary.textContent = existing ? '移除共有外框' : '添加共有外框';
    }

    function selectedBoundary(graph) {
      return graph.boundaries?.find(item => item.topics.length === selection.size &&
        item.topics.every(id => selection.has(id)));
    }

    function addControls(box, element, graph) {
      const nodes = box.node.id === graph.root_id || box.node.collapsed ? model.byId(graph) : null;
      const children = box.node.id === graph.root_id ? box.node.children.filter(id => !nodes.get(id).floating) : box.node.children;
      if (children.length) {
        const count = box.node.collapsed ? children.reduce((sum, id) => sum + model.branch(nodes, id).length, 0) : 0;
        const text = box.node.collapsed ? `展开，含 ${count} 个隐藏主题` : '折叠分支';
        const fold = button('', 'fold', text);
        fold.className = 'mind-map-fold';
        fold.disabled = selection.size > 1;
        fold.dataset.direction = graph.layout === 'down' ? 'down'
          : graph.layout === 'left' || box.side === 'left' ? 'left' : 'right';
        const mark = document.createElement('span');
        mark.className = 'mind-map-fold-mark';
        mark.setAttribute('aria-hidden', 'true');
        if (box.node.collapsed) mark.textContent = count;
        fold.append(mark);
        fold.setAttribute('aria-label', text);
        fold.setAttribute('aria-expanded', String(!box.node.collapsed));
        element.append(fold);
      }
      if (commandFocus && selection.size < 2 && box.node.id === selected && !editor) addTools(box, element, graph);
    }

    function addTools(box, element, graph) {
      const controls = document.createElement('div');
      controls.className = 'mind-map-node-tools';
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', '主题快捷操作');
      controls.append(button('＋ 子主题', 'child', '添加子主题（Tab）'), button('改名', 'rename', '编辑主题（双击、空格或 F2）'));
      const more = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '节点操作';
      const menu = document.createElement('div');
      menu.className = 'mind-map-tool-menu';
      menu.addEventListener('wheel', event => {
        event.preventDefault();
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? menu.clientHeight
          : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        menu.scrollTop += event.deltaY * unit;
      }, {passive:false});
      more.append(summary, menu);
      const withShortcut = (item, shortcut, keys = shortcut) => {
        const key = document.createElement('kbd');
        key.textContent = shortcut;
        key.setAttribute('aria-hidden', 'true');
        item.setAttribute('aria-keyshortcuts', keys);
        item.append(key);
        return item;
      };
      const group = (label, ...items) => {
        const section = document.createElement('div');
        section.className = 'mind-map-tool-group';
        section.setAttribute('role', 'group');
        section.setAttribute('aria-label', label);
        const heading = document.createElement('span');
        heading.textContent = label;
        heading.setAttribute('aria-hidden', 'true');
        section.append(heading, ...items);
        menu.append(section);
      };
      const edit = [withShortcut(button('编辑主题', 'rename'), 'F2 / 空格', 'F2 Space'),
        withShortcut(button('添加子主题', 'child'), 'Tab / Insert', 'Tab Insert')];
      if (box.node.id !== graph.root_id) {
        const handle = button('拖动', 'drag', '拖动整枝');
        edit.push(withShortcut(button('添加同级主题', 'sibling'), 'Enter'),
          withShortcut(button('在前面插入主题', 'insert-before'), 'Shift+Enter'),
          withShortcut(button('插入父主题', 'insert-parent'), commandKey + 'Enter', 'Control+Enter Meta+Enter'));
        controls.append(button('＋ 同级', 'sibling', '添加同级主题（Enter）'), handle);
      }
      group('主题', ...edit);
      if (box.node.id !== graph.root_id) {
        group('分支顺序', withShortcut(button('上移', 'up'), 'Alt+↑', 'Alt+ArrowUp'),
          withShortcut(button('下移', 'down'), 'Alt+↓', 'Alt+ArrowDown'), button('选择新父主题', 'parent'));
      }
      const decorations = [];
      if (box.node.boundary || box.node.children.length) {
        decorations.push(button(box.node.boundary ? '移除分支外框' : '添加分支外框', 'toggle-boundary'));
      }
      decorations.push(button(box.node.summary ? '编辑概要' : '添加概要', 'edit-summary'));
      if (box.node.summary) decorations.push(button('移除概要', 'remove-summary'));
      group('外框与概要', ...decorations);
      if (box.node.id !== graph.root_id) {
        const remove = document.createElement('div');
        remove.className = 'mind-map-tool-group';
        remove.append(withShortcut(button('删除分支', 'delete'), 'Delete'));
        menu.append(remove);
      }
      more.addEventListener('toggle', positionTools);
      controls.append(more);
      element.append(controls);
    }

    function applyPalette(graph) {
      canvas.dataset.layout = graph.layout;
      const preset = model.themes.find(theme => theme.id === graph.theme)?.colors || [];
      const palette = graph.palette?.colors || preset.slice(1);
      canvas.style.removeProperty('--mind-root-fill');
      canvas.style.removeProperty('--mind-paper');
      canvas.style.removeProperty('--mind-text');
      canvas.style.removeProperty('--mind-topic-ink');
      if (preset.length) canvas.style.setProperty('--mind-root-fill', preset[0]);
      if (graph.palette?.background) canvas.style.setProperty('--mind-paper', graph.palette.background);
      const paper = toHex(getComputedStyle(canvas).backgroundColor, '#ffffff');
      if (graph.palette?.background) {
        const linear = paper.slice(1).match(/../g).map(value => {
          const channel = parseInt(value, 16) / 255;
          return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
        });
        const luminance = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
        const ink = luminance > .18 ? '#181c24' : '#fff';
        canvas.style.setProperty('--mind-text', ink);
        canvas.style.setProperty('--mind-topic-ink', ink);
      }
      for (let index = 0; index < colors.length; index++) {
        canvas.style.removeProperty(`--mind-branch-${index}`);
        canvas.style.removeProperty(`--mind-branch-fill-${index}`);
        const branchColor = toHex(palette[index], '');
        if (!branchColor) continue;
        canvas.style.setProperty(`--mind-branch-${index}`, branchColor);
        const fill = branchColor.slice(1).match(/../g).map((channel, i) => {
          const base = parseInt(paper.slice(i * 2 + 1, i * 2 + 3), 16);
          return Math.round(base * .75 + parseInt(channel, 16) * .25).toString(16).padStart(2, '0');
        }).join('');
        canvas.style.setProperty(`--mind-branch-fill-${index}`, '#' + fill);
      }
      return paper;
    }

    function measureText(value, font) {
      if (measuredFont !== font) measuredFont = measure.font = font;
      return measure.measureText(value).width;
    }

    function linkPath(link) {
      return `M${link.x1} ${link.y1} C${curve(link).join(' ')} ${link.x2} ${link.y2}`;
    }

    function underlinePath(line) {
      return `M${line.x1} ${line.y} H${line.x2}`;
    }

    // Text-only edits keep topology, link order and controls. Compare the
    // complete layout so a changed ancestor span also repositions siblings.
    function updateTyping(previous, groups, annotations) {
      const paint = geometry.paint = previous.paint;
      for (const [id, box] of geometry.boxes) {
        const old = previous.boxes.get(id);
        const {style} = paint.nodes.get(id);
        if (old.x !== box.x) style.left = box.x + 'px';
        if (old.y !== box.y) style.top = box.y + 'px';
        if (old.width !== box.width) style.width = box.width + 'px';
        if (old.height !== box.height) style.height = box.height + 'px';
        const fill = paint.fills.get(id);
        if (fill) for (const key of ['x', 'y', 'width', 'height']) {
          if (old[key] !== box[key]) fill.setAttribute(key, box[key]);
        }
      }
      geometry.links.forEach((link, i) => {
        const old = previous.links[i];
        if (link.x1 !== old.x1 || link.x2 !== old.x2 || link.y1 !== old.y1 || link.y2 !== old.y2) {
          paint.links[i].setAttribute('d', linkPath(link));
        }
      });
      geometry.underlines.forEach((line, i) => {
        const old = previous.underlines[i];
        if (line.x1 !== old.x1 || line.x2 !== old.x2 || line.y !== old.y) {
          paint.underlines[i].setAttribute('d', underlinePath(line));
        }
      });
      for (const item of paint.annotations) item.remove();
      if (annotations.length) {
        if (paint.links.length) paint.links.at(-1).after(...annotations);
        else connections.prepend(...annotations);
      }
      if (groups.boundaries.length) connections.prepend(...groups.boundaries);
      paint.annotations = [...groups.boundaries, ...annotations];
      viewport();
    }

    function render({anchor, focus = false, typing = false} = {}) {
      const graph = preview || (editor ? model.copy(state.graph) : state.graph);
      if (editor && !editor.summary && !preview) {
        const {id, add, input} = editor;
        const label = [...input.value].slice(0, id === graph.root_id ? 120 : 500).join('');
        if (add) insertTopic(graph, id, add, label || input.placeholder);
        else model.byId(graph).get(id).text = label;
      }
      const activeId = editor?.id ?? selected;
      const previous = typing && editor && geometry?.input === editor.input ? geometry : null;
      const paper = previous ? previous.paper : applyPalette(graph);
      const before = anchor && geometry?.boxes.get(anchor);
      const strokeWidth = previous?.strokeWidth || Number(getComputedStyle(canvas).getPropertyValue('--mind-link-width')) || 2;
      geometry = model.layout(graph, measureText, strokeWidth, state.textCache);
      geometry.input = editor?.input;
      geometry.paper = paper;
      const groupModule = global.Workbench.mindMapGroup;
      if (relationSource && (preview || !geometry.boxes.has(relationSource))) setRelationSource(null);
      geometry.groups = groupModule.layout(graph, geometry);
      if (!preview && selectedSummary && !geometry.groups.summaries.some(item => item.id === selectedSummary)) {
        clearSummarySelection();
      }
      const groups = groupModule.elements(geometry.groups, getComputedStyle(canvas).color, paper, {
        interactive:!preview, selected:selectedSummary, editor:!preview && editor?.summary ? editor : null,
        measure:measureText,
      });
      const after = anchor && geometry.boxes.get(anchor);
      if (before && after) {
        const view = currentView();
        view.x += (before.x + before.width / 2 - after.x - after.width / 2) * view.zoom;
        view.y += (before.y + before.height / 2 - after.y - after.height / 2) * view.zoom;
      }
      const relations = global.Workbench.mindMapRelations;
      geometry.relations = relations.layout(graph, geometry, measureText);
      const annotations = [...geometry.relations.map(item => relations.element(item, !preview)), ...groups.summaries];
      if (previous && previous.links.length === geometry.links.length && previous.underlines.length === geometry.underlines.length &&
          previous.boxes.size === geometry.boxes.size && [...geometry.boxes.keys()].every(id => previous.paint.nodes.has(id))) {
        return updateTyping(previous, groups, annotations);
      }
      const paint = geometry.paint = {
        nodes:new Map(), fills:new Map(), underlines:[], annotations:[...groups.boundaries, ...annotations],
      };
      paint.links = geometry.links.map(link => {
        const line = svg('path');
        line.setAttribute('d', linkPath(link));
        line.style.stroke = `var(--mind-branch-${link.color}, ${colors[link.color]})`;
        line.style.strokeWidth = 'var(--mind-link-width, 2)';
        return line;
      });
      connections.replaceChildren(...groups.boundaries, ...paint.links, ...annotations);
      for (const box of geometry.boxes.values()) {
        if (!box.style.underline || !box.style.fill) continue;
        const rect = svg('rect');
        for (const key of ['x', 'y', 'width', 'height']) rect.setAttribute(key, box[key]);
        rect.setAttribute('fill', box.style.fill);
        paint.fills.set(box.node.id, rect);
        connections.append(rect);
      }
      for (const underline of geometry.underlines) {
        const {color} = underline;
        const line = svg('path');
        line.setAttribute('class', 'mind-map-underline');
        line.setAttribute('d', underlinePath(underline));
        paint.underlines.push(line);
        line.style.stroke = color === -1 ? 'var(--mind-root-fill)' : `var(--mind-branch-${color}, ${colors[color]})`;
        connections.append(line);
      }
      action('relation-list').disabled = Boolean(preview) || !geometry.relations.length;
      action('relation').disabled = Boolean(preview || state.graph.nodes.length < 2);
      const existing = new Map([...nodesHost.children].map(node => [node.dataset.node, node]));
      const elements = [];
      for (const box of geometry.boxes.values()) {
        const node = existing.get(box.node.id) || document.createElement('div');
        paint.nodes.set(box.node.id, node);
        node.className = 'mind-map-node';
        node.dataset.node = box.node.id;
        node.classList.toggle('selected', !preview && !selectionCleared && (box.node.id === activeId || selection.has(box.node.id)));
        node.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px`;
        styleNode(node, box.level, box.color, box.style);
        if (editor?.id === box.node.id && !editor.summary && !preview) {
          if (node.firstElementChild !== editor.input) node.replaceChildren(editor.input);
        } else {
          const label = node.querySelector('.mind-map-label') || button('', 'select');
          const text = box.lines.join('\n');
          if (label.textContent !== text) label.textContent = text;
          label.title = `${box.node.text}\n双击或按空格编辑 · ${commandKey}点击多选 · Shift 拖动空白处框选`;
          const decoration = [box.node.boundary && '带分支外框', box.node.summary && '概要：' + box.node.summary].filter(Boolean).join('。');
          if (decoration) label.setAttribute('aria-description', decoration);
          else label.removeAttribute('aria-description');
          label.className = 'mind-map-label';
          label.tabIndex = !preview && !selectionCleared && box.node.id === activeId ? 0 : -1;
          label.disabled = Boolean(preview);
          if (selection.size > 1) label.setAttribute('aria-pressed', String(selection.has(box.node.id)));
          else label.removeAttribute('aria-pressed');
          for (const child of [...node.children]) {
            if (child !== label) child.remove();
          }
          if (!label.parentElement) node.append(label);
          if (!preview) addControls(box, node, graph);
        }
        elements.push(node);
      }
      const current = new Set(elements);
      for (const node of [...nodesHost.children]) {
        if (!current.has(node)) node.remove();
      }
      let reference = nodesHost.firstElementChild;
      for (const node of elements) {
        if (node === reference) reference = node.nextElementSibling;
        else nodesHost.insertBefore(node, reference);
      }
      viewport();
      role('title').textContent = graph.title || '新建思维导图';
      action('layout').textContent = layoutLabels[graph.layout];
      action('layout').disabled = !graph.title || Boolean(preview);
      action('undo').disabled = !state.undo.length || Boolean(preview);
      action('redo').disabled = !state.redo.length || Boolean(preview);
      action('history').disabled = !graph.id || Boolean(preview);
      updateInsertTools(preview || state.graph);
      updateFormat(graph);
      outline?.update(preview || state.graph, selected);
      if (focus) focusSelected();
    }

    function focusSelected() {
      if (editor) editor.input.focus({preventScroll:true});
      else if (selectedSummary && summaryElement(selectedSummary)) summaryElement(selectedSummary).focus({preventScroll:true});
      else if (!commandFocus) canvas.focus({preventScroll:true});
      else {
        const node = [...nodesHost.children].find(element => element.dataset.node === selected);
        (node?.querySelector('.mind-map-label') || canvas).focus({preventScroll:true});
      }
    }

    function changed() {
      const s = state;
      s.seq += 1;
      status(s.conflict ? '磁盘版本已变化，当前输入已保留' : '有未保存修改');
      persistDraft();
      clearTimeout(s.timer);
      if (s.retryTarget) {
        status('输入已保留，重试保存时请重新选择归属');
        action('retry').hidden = Boolean(s.pending);
        return;
      }
      if (!s.conflict && !s.restoring && s.graph.title) s.timer = setTimeout(save, s.graph.id ? 650 : 0);
    }

    function mutation(update, next = selected, dropAnchor = null, focus = true) {
      if (preview) return;
      const previous = model.copy(state.graph);
      const previousSelection = selected;
      if (update() === false) return;
      model.pruneBoundaries(state.graph);
      if (JSON.stringify(previous) === JSON.stringify(state.graph)) return;
      if (previous.title) state.undo.push({graph:previous, selected:previousSelection});
      state.redo = [];
      if (next !== selected) {
        selection.clear();
        selectionCleared = false;
      }
      selected = next;
      render({anchor:dropAnchor || previousSelection, focus});
      if (!dropAnchor) reveal();
      changed();
    }

    // Crossing a disk-version choice restores a whole editing session. Never
    // attach the disk revision to the displaced branch or its pending input.
    function captureSession() {
      const {graph, conflict, seq, saved} = state;
      return {
        session:true, graph:model.copy(graph), selected, selection:[...selection], selectionCleared,
        selectedSummary, commandFocus, conflict:Boolean(conflict), dirty:seq !== saved,
        edit:editor && {
          id:editor.id, add:editor.add && model.copy(editor.add), summary:editor.summary, value:editor.input.value,
          start:editor.input.selectionStart, end:editor.input.selectionEnd, direction:editor.input.selectionDirection,
        },
      };
    }

    function restoreSession(entry) {
      const s = state;
      clearTimeout(s.timer);
      editor = null;
      clearSummarySelection();
      setRelationSource(null);
      s.graph = entry.graph;
      s.conflict = Boolean(entry.conflict);
      s.saved = ++s.seq;
      if (s.conflict && entry.dirty) s.seq += 1;
      selection.clear();
      for (const id of entry.selection || []) selection.add(id);
      selectionCleared = Boolean(entry.selectionCleared);
      selected = entry.selected;
      commandFocus = entry.commandFocus ?? true;
      action('conflict').hidden = !s.conflict;
      action('retry').hidden = true;
      render({focus:true});
      if (entry.selectedSummary) chooseSummary(entry.selectedSummary);
      if (entry.edit) {
        const {id, add, value, summary, start, end, direction} = entry.edit;
        startEdit(id, add, value, summary);
        editor.input.setSelectionRange(start, end, direction);
      }
      if (s.conflict) conflict(s);
      else if (entry.dirty) changed();
      else {
        clearDraft(s);
        status('已读取磁盘版');
      }
    }

    function undo(redo = false) {
      if (preview || editor) return;
      const from = redo ? state.redo : state.undo, to = redo ? state.undo : state.redo;
      const entry = from.at(-1);
      if (!entry?.graph.title) return;
      if (entry.session) {
        if (state.pending || state.resolving) return status('请在保存或冲突处理完成后重试');
        from.pop();
        to.push(captureSession());
        return restoreSession(entry);
      }
      setRelationSource(null);
      from.pop();
      to.push({graph:model.copy(state.graph), selected});
      const {id, created, updated, revision, version, viewport:currentView} = state.graph;
      state.graph = {...entry.graph, id, created, updated, revision,
        version:Math.max(version, entry.graph.version), viewport:currentView};
      if (state.graph.version === 3) state.graph.boundaries ||= [];
      selection.clear();
      selectionCleared = false;
      selected = entry.selected;
      render({focus:true});
      reveal();
      changed();
    }

    // Only the editor owns the magnified view. Drafts and in-flight saves
    // continue to see the user's viewport, even during composition.
    function revealInput(initial = false) {
      const {id, input, view, summary} = editor;
      const box = summary ? geometry.groups.summaries.find(item => item.id === id) : geometry.boxes.get(id);
      if (!box) return;
      const size = summary ? 13 : box.style.size;
      if (initial && view.zoom < Math.min(1, 14 / size)) {
        const next = Math.min(1, 14 / size);
        view.x += (box.x + box.width / 2) * (view.zoom - next);
        view.y += (box.y + box.height / 2) * (view.zoom - next);
        view.zoom = next;
      }
      const width = !format.hidden && format.offsetLeft >= 100 ? format.offsetLeft : canvas.clientWidth;
      const height = canvas.clientHeight;
      let {x, y, width:w, height:h} = box;
      if (!summary && (h * view.zoom > height - 64 || w * view.zoom > width - 32)) {
        const {lines, style} = box;
        const caret = input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
        let offset = caret;
        let line = 0;
        while (line < lines.length - 1 && offset > lines[line].length) {
          const length = lines[line++].length;
          offset -= length + (input.value[caret - offset + length] === '\n' ? 1 : 0);
        }
        y += style.padY + line * style.lineHeight;
        h = style.lineHeight;
        if (w * view.zoom > width - 32) {
          const start = style.align === 'center' ? (w - measureText(lines[line], style.font)) / 2 : style.padX;
          x += start + measureText(lines[line].slice(0, offset), style.font);
          w = 2;
        }
      }
      const keep = (origin, start, length, low, high) =>
        Math.max(low - start * view.zoom, Math.min(origin, high - (start + length) * view.zoom));
      view.x = keep(view.x, x, w, 16, width - 16);
      view.y = keep(view.y, y, h, 20, height - 44);
      viewport();
    }

    function startEdit(id, add = null, value, summary = false) {
      if (preview) return;
      const input = document.createElement('textarea');
      input.rows = summary ? 2 : 1;
      input.className = summary ? 'mind-map-summary-input' : add ? 'mind-map-input mind-map-addition' : 'mind-map-input';
      input.setAttribute('aria-label', summary ? '概要文字' : id === state.graph.root_id ? '中心主题' : '主题文字');
      input.placeholder = summary ? '输入概要' : id === state.graph.root_id ? '输入中心主题' : '输入主题';
      const topic = model.byId(state.graph).get(id);
      input.value = value ?? (summary ? topic?.summary : topic?.text) ?? '';
      editor = {
        id, add, input, summary, view:{...state.graph.viewport}, composing:false, composingKeys:new Set(), observedCandidate:false,
        unknownCandidateUntil:0, spaceCandidate:false, confirmAfterSpace:false,
      };
      input.addEventListener('selectionchange', () => {
        if (editor?.input === input && !editor.composing) revealInput();
      });
      input.addEventListener('compositionstart', () => {
        if (editor?.input !== input) return;
        editor.composing = true;
        editor.observedCandidate = false;
        editor.unknownCandidateUntil = 0;
        editor.spaceCandidate = false;
        editor.confirmAfterSpace = false;
      });
      input.addEventListener('compositionend', () => {
        if (editor?.input !== input) return;
        editor.composing = false;
        editor.confirmAfterSpace = editor.spaceCandidate;
        if (!editor.observedCandidate && !editor.confirmAfterSpace) editor.unknownCandidateUntil = performance.now() + 40;
        if (!summary) render({anchor:id, typing:true});
        revealInput();
        persistDraft();
      });
      input.addEventListener('input', event => {
        if (editor?.input !== input) return;
        if (!editor.composing && !event.isComposing &&
            !['insertCompositionText', 'insertFromComposition'].includes(event.inputType)) {
          editor.confirmAfterSpace = false;
        }
        if (!summary && !editor.composing && !event.isComposing) {
          const box = geometry.boxes.get(id);
          const fitsMinimum = box && box.width === box.style.minWidth && box.lines.length === 1 &&
            input.scrollHeight <= input.clientHeight && input.scrollWidth <= input.clientWidth;
          if (add || !fitsMinimum) render({anchor:id, typing:true});
          revealInput();
        }
        persistDraft();
      });
      render({anchor:add ? selected : null, focus:true});
      input.select();
      revealInput(true);
      persistDraft();
    }

    function insertTopic(graph, id, add, text) {
      const nodes = model.byId(graph), parent = nodes.get(add.parentId);
      const node = {id, text, children:[], collapsed:false};
      const relative = add.before || add.wrap;
      if (parent.id === graph.root_id) {
        node.side = relative ? nodes.get(relative).side : model.sideFor(nodes, parent);
        const floating = add.floating || (add.wrap && nodes.get(add.wrap).floating);
        if (floating) {
          node.floating = floating;
          graph.version = Math.max(graph.version, 2);
        }
      }
      const index = relative ? parent.children.indexOf(relative) : add.after ? parent.children.indexOf(add.after) + 1 : parent.children.length;
      if (add.wrap) {
        node.children.push(add.wrap);
        delete nodes.get(add.wrap).side;
        delete nodes.get(add.wrap).floating;
      }
      parent.children.splice(index, add.wrap ? 1 : 0, id);
      parent.collapsed = false;
      graph.nodes.push(node);
    }

    function commitEdit() {
      if (!editor) return true;
      const {id, add, input, composing} = editor;
      if (composing) return false;
      const text = input.value.trim();
      const limit = id === state.graph.root_id ? 120 : 500;
      if (!text || [...text].length > (editor.summary ? 120 : limit) || editor.summary && /\p{Surrogate}/u.test(text)) {
        status(editor.summary ? '概要文字须为 1–120 个字符' : text ? `主题文字最多 ${limit} 个字符` : '请输入主题文字，或按 Esc 取消');
        input.focus();
        return false;
      }
      const field = editor.summary ? 'summary' : 'text';
      // Preserve the insertion anchor at normal size. Temporary zoom itself
      // must never change the saved viewport.
      if (add && editor.view.zoom === state.graph.viewport.zoom) state.graph.viewport = editor.view;
      editor = null;
      commandFocus = true;
      const graph = state.graph, nodes = model.byId(graph);
      if (!add && nodes.get(id)[field] === text) {
        render({focus:true});
        if (state.seq === state.saved && !state.conflict) clearDraft(state); else persistDraft();
        return true;
      }
      mutation(() => {
        if (add) insertTopic(graph, id, add, text);
        else {
          nodes.get(id)[field] = text;
          if (field === 'text' && id === graph.root_id) graph.title = text;
        }
      }, id, add ? id : null);
      return true;
    }

    function cancelEdit() {
      const blankRoot = !state.graph.title, addition = editor?.add;
      if (blankRoot && (state.original || state.pending || state.graph.id)) {
        status('创建结果待核对，已保留原草稿');
        return;
      }
      editor = null;
      if (blankRoot) state.saved = state.seq;
      if (state.seq === state.saved && !state.conflict) clearDraft(state); else persistDraft();
      if (blankRoot) return back();
      render({focus:true});
      if (addition) reveal();
    }

    function discardEmptyAddition() {
      if (!editor?.add || editor.composing || editor.input.value.trim()) return false;
      cancelEdit();
      return true;
    }

    function finishPointerEdit() {
      return discardEmptyAddition() || commitEdit();
    }

    function add(child) {
      if (!commitEdit()) return;
      const graph = state.graph;
      if (graph.nodes.length >= 500) return status('每张思维导图最多 500 个主题');
      const after = !child && selected !== graph.root_id ? selected : null;
      const parentId = after ? model.parents(graph).get(after) : selected;
      startEdit(uuid(), {parentId, after});
    }

    function setSelection(ids, primary) {
      clearSummarySelection();
      selection.clear();
      for (const id of ids) selection.add(id);
      if (selection.size <= 1) selection.clear();
      selected = primary || selected;
      selectionCleared = !primary;
      commandFocus = !selectionCleared;
      if (selection.size > 1) formatScope = 'node';
      render({focus:true});
      if (selection.size > 1) status(`已选择 ${selection.size} 个主题，可在格式面板批量调整样式`);
    }

    function select(id, revealNode = false) {
      if (!geometry.boxes.has(id)) return;
      clearSummarySelection();
      if (selection.size || selectionCleared) {
        setSelection([], id);
        if (revealNode) reveal();
        return;
      }
      const old = nodesHost.querySelector('.mind-map-node.selected');
      if (old && selected !== id) {
        old.classList.remove('selected');
        old.querySelector('.mind-map-label').tabIndex = -1;
        old.querySelector('.mind-map-node-tools')?.remove();
      }
      selected = id;
      commandFocus = true;
      const element = [...nodesHost.children].find(node => node.dataset.node === id);
      if (!element.classList.contains('selected')) {
        element.classList.add('selected');
        element.querySelector('.mind-map-label').tabIndex = 0;
      }
      if (!element.querySelector('.mind-map-node-tools')) {
        addTools(geometry.boxes.get(id), element, state.graph);
      }
      focusSelected();
      updateInsertTools(state.graph);
      updateFormat(state.graph);
      outline?.update(state.graph, selected);
      if (revealNode) reveal();
      positionTools();
    }

    function dismissNodeTools() {
      if (selection.size) setSelection([], null);
      commandFocus = false;
      nodesHost.querySelector('.mind-map-node-tools')?.remove();
      root.querySelector('.mind-map-toolbar details[open]')?.removeAttribute('open');
      canvas.focus({preventScroll:true});
    }

    function navigateOutline(id, edit = false) {
      if (!state || !finishPointerEdit()) return false;
      const graph = preview || state.graph;
      const nodes = model.byId(graph), parents = model.parents(graph);
      if (!nodes.has(id) || (preview && !geometry.boxes.has(id))) return false;
      if (preview) {
        const box = geometry.boxes.get(id), view = state.graph.viewport;
        view.x = canvas.clientWidth / 2 - (box.x + box.width / 2) * view.zoom;
        view.y = canvas.clientHeight / 2 - (box.y + box.height / 2) * view.zoom;
        viewport();
        return true;
      }
      if (!geometry.boxes.has(id)) mutation(() => {
        for (let parent = parents.get(id); parent; parent = parents.get(parent)) nodes.get(parent).collapsed = false;
      }, id);
      select(id, true);
      if (edit) startEdit(id);
      return true;
    }

    function fold(id) {
      const graph = state.graph, nodes = model.byId(graph), node = nodes.get(id);
      if (!node?.children.length) return;
      const descendants = model.branch(nodes, id).slice(1);
      mutation(() => { node.collapsed = !node.collapsed; }, descendants.includes(selected) ? id : selected);
    }

    function visibleSelection(id) {
      return commandFocus && !selectionCleared && !selectedSummary && id === selected && geometry.boxes.has(id);
    }

    // A folded root can still display floating branches. Its other children
    // remain in the tree but cannot receive focus after a removal.
    function nextAfterRemoval(parent, index) {
      const siblings = parent.children;
      return siblings.slice(index + 1).find(id => geometry.boxes.has(id))
        || siblings.slice(0, index).reverse().find(id => geometry.boxes.has(id))
        || (geometry.boxes.has(parent.id) ? parent.id : state.graph.root_id);
    }

    async function remove() {
      const s = state, id = selected;
      if (!visibleSelection(id)) return;
      const nodes = model.byId(s.graph), parent = nodes.get(model.parents(s.graph).get(id));
      if (!parent) return status('中心主题不能删除');
      const ids = model.branch(nodes, id);
      const seq = s.seq;
      if (ids.length > 1 && !await confirmDialog({title:'删除分支？', message:`将删除「${nodes.get(id).text}」分支的 ${ids.length} 个主题。`, danger:true})) return;
      if (!currentSpace(s) || seq !== s.seq || editor || !visibleSelection(id)) return;
      const index = parent.children.indexOf(id);
      const next = nextAfterRemoval(parent, index);
      const deleted = new Set(ids);
      mutation(() => {
        parent.children.splice(index, 1);
        s.graph.nodes = s.graph.nodes.filter(node => !deleted.has(node.id));
        if (s.graph.relationships) s.graph.relationships = s.graph.relationships.filter(rel => !deleted.has(rel.from) && !deleted.has(rel.to));
      }, next);
    }

    function relocate(id, parent, before, side, dropAnchor) {
      mutation(() => model.move(state.graph, id, parent, before, side), id, dropAnchor);
    }

    function reorder(offset) {
      const graph = state.graph, parent = model.byId(graph).get(model.parents(graph).get(selected));
      if (!parent) return;
      const index = parent.children.indexOf(selected);
      if (!parent.children[index + offset]) return;
      if (model.byId(graph).get(selected).floating) {
        return mutation(() => {
          parent.children.splice(index, 1);
          parent.children.splice(index + offset, 0, selected);
        });
      }
      relocate(selected, parent.id, parent.children[index + (offset < 0 ? -1 : 2)]);
    }

    async function chooseParent() {
      const s = state, id = selected, seq = s.seq;
      const hidden = new Set(model.branch(model.byId(s.graph), id));
      const choices = s.graph.nodes.filter(node => !hidden.has(node.id)).map(node => ({value:node.id, label:node.text}));
      if (!choices.length) return;
      const parent = await promptDialog({title:'选择新父主题', input:{label:'父主题', readOnly:true, choices}});
      if (parent && state === s && s.seq === seq && !editor) relocate(id, parent);
    }

    function conflict(s) {
      clearTimeout(s.timer);
      s.conflict = true;
      status('磁盘版本已变化，当前输入已保留');
      action('conflict').hidden = false;
      action('retry').hidden = true;
      persistDraft(s);
    }

    const currentSpace = s => state === s && s.space === spaceKey();

    async function chooseCreationTarget(s, outgoing) {
      const field = s.retryTarget, project = field === 'project_id';
      const items = await api(project ? '/projects' : '/mind-map-categories');
      if (!currentSpace(s)) return false;
      const label = project ? '所属项目' : '分类';
      const choices = project
        ? [{value:'none', label:'未绑定项目', id:null}, ...items.map(item => ({
          value:'project:' + item.id, id:item.id,
          label:item.name + ' · ' + item.id + (item.status === 'archived' ? '（已归档）' : ''),
        }))]
        : items.map(name => ({value:name, label:name}));
      const selectedValue = await promptDialog({
        title:'重新选择导图' + label, message:`原${label}「${outgoing[field]}」已不可用，选择后将重试保存。`,
        detail:'取消会保留当前输入，可以稍后再点「重试保存」。',
        input:{label, readOnly:true, choices},
      });
      const choice = choices.find(item => item.value === selectedValue);
      if (!choice || !currentSpace(s)) return false;
      const value = project ? choice.id : choice.value;
      // Ownership is fixed at creation. Undoing a topic edit must not restore the rejected target.
      for (const entry of [...s.undo, ...s.redo]) entry.graph[field] = value;
      s.graph[field] = outgoing[field] = value;
      s.original = outgoing;
      s.retryTarget = undefined;
      persistDraft(s);
      return true;
    }

    async function createOriginal(s, outgoing) {
      while (currentSpace(s)) {
        let failure;
        if (!s.retryTarget) {
          try {
            return await api('/mind-maps', request('POST', {...outgoing,
              creation_key:s.creationKey, require_existing_category:true}));
          } catch (error) {
            if (!currentSpace(s)) throw error;
            failure = error;
            if (error.payload?.code === 'map_category_changed') s.retryTarget = 'category';
            else if (error.status === 404 && outgoing.project_id) s.retryTarget = 'project_id';
          }
        }
        // An ambiguous response may hide a successful creation. Only a confirmed
        // absence at the original key permits choosing a different destination.
        let found;
        try { found = await api(path('MMAP-' + s.creationKey)); }
        catch (error) {
          if (error.status !== 404 || !s.retryTarget) throw failure || error;
          if (!currentSpace(s)) throw error;
          clearTimeout(s.timer);
          persistDraft(s);
          if (!await chooseCreationTarget(s, outgoing)) throw new Error('已保留输入，请重试保存并重新选择归属');
          continue;
        }
        if (found.root_id !== outgoing.root_id) throw new Error('原导图编号已被占用，已保留输入');
        s.retryTarget = undefined;
        return found;
      }
      throw new Error('工作空间已切换，请返回原工作空间重试');
    }

    function sameTree(left, right) {
      const fields = graph => JSON.stringify([
        graph.title, graph.project_id, graph.category, graph.layout, graph.root_id, graph.theme, graph.font || 'sans', graph.palette || null,
        graph.viewport.x, graph.viewport.y, graph.viewport.zoom,
        graph.nodes.map(node => [node.id, node.text, node.children, node.collapsed, node.side, node.floating?.x, node.floating?.y,
          node.boundary, node.summary,
          ...['text_color', 'fill_color', 'font_size', 'shape', 'bold', 'italic'].map(field => node.style?.[field]),
        ]).sort((a, b) => a[0].localeCompare(b[0])),
        (graph.relationships || []).map(rel => [rel.id, rel.from, rel.to, rel.label]),
        (graph.boundaries || []).map(item => [item.id, item.topics]),
      ]);
      return fields(left) === fields(right);
    }

    async function saveExisting(outgoing, base) {
      try {
        return await api(path(outgoing.id), request('PATCH', {...outgoing, expected_revision:base}));
      } catch (error) {
        if (error.status && error.status < 500) throw error;
        let disk;
        try { disk = await api(path(outgoing.id)); } catch {}
        if (disk && disk.revision !== base) {
          if (sameTree(disk, outgoing)) return disk;
          throw Object.assign(new Error('保存结果待核查，磁盘版本已变化'), {status:409});
        }
        throw error;
      }
    }

    async function saveFailureMessage(error, outgoing) {
      const fallback = '保存失败：' + error.message;
      if (outgoing.version !== 3 || error.status !== 400 || error.message !== '思维导图版本尚不支持，请保留原文件') return fallback;
      try {
        const {ok, app_version:version} = await api('/health', {cache:'no-store', signal:AbortSignal.timeout(2000)});
        if (ok !== true || typeof version !== 'string' || !/^\d{4}\.(?:0[1-9]|1[0-2])\.(?:0[1-9]|[12]\d|3[01])\.\d+$/.test(version)) return fallback;
        const [year, month, day, patch] = version.split('.').map(Number);
        const date = year * 10000 + month * 100 + day;
        if (date < 20261205 || date === 20261205 && patch < 1) {
          return '保存失败：当前工作台服务版本过旧。请保留此页面，重启工作台服务后在当前页面点击「重试保存」。';
        }
      } catch {}
      return fallback;
    }

    async function save(confirmedDisk = null) {
      const s = state;
      if (!s || !currentSpace(s) || s.restoring || s.conflict && !confirmedDisk) return false;
      if (confirmedDisk && (!s.conflict || confirmedDisk.id !== s.graph.id || !confirmedDisk.revision)) return false;
      if (s.pending) return s.pending;
      if (s.seq === s.saved || !s.graph.title) return true;
      clearTimeout(s.timer);
      action('retry').hidden = true;
      const outgoing = portability(model.copy(s.graph)), seq = s.seq;
      if (!outgoing.id && !s.original) {
        s.original = outgoing;
        persistDraft();
      }
      status('正在保存…');
      s.pending = (async () => {
        try {
          const saved = outgoing.id ? await saveExisting(outgoing, confirmedDisk?.revision ?? s.graph.revision) : await createOriginal(s, outgoing);
          if (!currentSpace(s)) return false;
          if (confirmedDisk) {
            // A published local choice supersedes the previous disk redo.
            if (s.redo.some(entry => entry.session)) s.redo = [];
            s.conflict = false;
            action('conflict').hidden = true;
          }
          const {id, revision, created, updated} = saved;
          Object.assign(s.graph, {id, revision, created, updated});
          const unchanged = outgoing.id || sameTree(outgoing, saved);
          if (unchanged) s.saved = seq;
          else if (!sameTree(s.original, saved)) {
            conflict(s);
            return false;
          }
          if (s.seq > s.saved || editor) persistDraft(s); else clearDraft(s);
          if (!s.draftFailed) status(s.seq > s.saved ? '有未保存修改' : '已自动保存');
          action('history').disabled = false;
          if (s.seq > s.saved) s.timer = setTimeout(save, 80);
          onSaved?.(saved);
          return true;
        } catch (error) {
          if (currentSpace(s)) {
            if (error.status === 409 && outgoing.id) conflict(s);
            else {
              persistDraft(s);
              const message = await saveFailureMessage(error, outgoing);
              if (currentSpace(s)) {
                status(message);
                action('retry').hidden = Boolean(s.conflict);
              }
            }
          }
          return false;
        } finally {
          s.pending = null;
        }
      })();
      return s.pending;
    }

    async function flush() {
      const s = state;
      if (!s) {
        openGeneration += 1;
        return true;
      }
      if (preview || s.conflict || s.restoring || editor && !commitEdit()) return false;
      clearTimeout(s.timer);
      while (state === s && s.seq > s.saved) {
        const saved = s.saved, id = s.graph.id;
        if (!await save() || !currentSpace(s)) return false;
        clearTimeout(s.timer);
        // Reconciliation may recover a creation ID before the latest edits are saved.
        if (s.saved === saved && s.graph.id === id && !s.pending) {
          persistDraft(s);
          status('保存未完成，输入已保留，请核对后重试');
          return false;
        }
      }
      return currentSpace(s) && !editor && !s.conflict;
    }

    async function close() {
      const s = state;
      discardEmptyAddition();
      endMarquee();
      endPan();
      if (!await flush() || state !== s) return false;
      closeKeyboardGuide();
      openGeneration += 1;
      endDrag();
      outline?.close();
      showFormat(false);
      clearSummarySelection();
      state = null;
      editor = null;
      geometry = null;
      root.hidden = true;
      return true;
    }

    async function back() {
      const s = state;
      if (!s) return;
      if (!s.graph.title && editor) {
        if (!editor.input.value.trim()) return cancelEdit();
        if (!commitEdit()) return;
      }
      if (await close()) onClose?.({refresh:true, id:s.graph.id});
    }

    async function resolve() {
      const s = state;
      if (!s.graph.id || !s.conflict || s.pending || s.resolving || editor?.composing) return;
      s.resolving = true;
      // Opening the modal can reset the textarea selection before its close event.
      const input = editor?.input;
      const range = input && {start:input.selectionStart, end:input.selectionEnd, direction:input.selectionDirection};
      const value = input?.value;
      try {
        const choice = await promptDialog({title:'处理思维导图版本冲突', message:'可先导出当前 JSON，或继续编辑。', input:{label:'选择处理方式', readOnly:true, choices:[
          {value:'disk', label:'读取磁盘版（可撤销找回当前树和输入）'},
          {value:'local', label:'以当前树保存到最新磁盘版本'},
          {value:'edit', label:'继续编辑'},
        ]}});
        if (!currentSpace(s) || !['disk', 'local'].includes(choice) || editor?.composing) return;
        if (choice === 'local' && !commitEdit()) return;
        const seq = s.seq, editing = editor;
        const disk = await api(path(s.graph.id));
        if (!currentSpace(s) || seq !== s.seq || editing !== editor || editor?.composing) return;
        if (choice === 'disk') {
          const session = captureSession();
          if (input && editor?.input === input && input.value === value) Object.assign(session.edit, range);
          s.undo.push(session);
          s.redo = [];
          restoreSession({graph:disk, selected:disk.root_id});
        } else {
          if (!await confirmDialog({title:'保存当前树到磁盘？', message:`将替换「${disk.title}」。确认期间发生新修改时会再次提示冲突。`, danger:true})) return;
          if (!currentSpace(s) || seq !== s.seq || editor) return;
          // A confirmation authorizes just this PATCH. Keep the original base
          // and conflict in the draft until publication is proved.
          s.graph.version = Math.max(s.graph.version, disk.version);
          if (s.graph.version === 3) s.graph.boundaries ||= [];
          if (s.seq === s.saved) s.seq += 1;
          await save(disk);
        }
      } catch (error) {
        if (currentSpace(s)) status('处理冲突失败：' + error.message);
      } finally {
        s.resolving = false;
      }
    }

    async function restoreSnapshot(s, targetPath, historyPath, snapshot, base) {
      try {
        return await api(targetPath + '/restore', request('POST', {expected_revision:base}));
      } catch (error) {
        if (!currentSpace(s)) throw error;
        // A lost reply or a history-only write is not permission to retry.
        const [disk, versions] = await Promise.all([
          api(path(s.graph.id)).catch(() => null), api(historyPath).catch(() => null),
        ]);
        if (error.status !== 409 && disk?.id === snapshot.id && disk.revision !== base &&
            disk.version === snapshot.version && sameTree(disk, snapshot) &&
            versions?.some(item => item.available !== false && item.revision === base)) return disk;
        throw error;
      }
    }

    async function history() {
      const s = state;
      if (!s.graph.id || s.viewingHistory || !await flush() || !currentSpace(s) || s.viewingHistory) return;
      s.viewingHistory = true;
      const base = s.graph.revision, seq = s.seq, historyPath = path(s.graph.id) + '/history';
      const unchanged = () => currentSpace(s) && seq === s.seq && !editor && !s.conflict;
      try {
        const versions = await api(historyPath);
        if (!unchanged()) return;
        const choices = versions.filter(item => item.available !== false).map(item => ({value:item.version, label:`${item.version} · ${item.title}`}));
        if (!choices.length) return status('没有可恢复的历史版本');
        const version = await promptDialog({title:'思维导图历史', input:{label:'选择历史版本', readOnly:true, choices}});
        if (!version || !unchanged()) return;
        const targetPath = historyPath + '/' + encodeURIComponent(version);
        const snapshot = await api(targetPath);
        if (!unchanged() || drag || marquee || pan) return;
        const savedView = s.graph.viewport;
        let restored, movedView;
        preview = snapshot;
        try {
          render();
          fit(false);
          const fitted = JSON.stringify(s.graph.viewport);
          const accepted = await confirmDialog({title:`恢复「${snapshot.title}」？`, message:`当前画布显示历史预览，共 ${snapshot.nodes.length} 个主题。恢复前的磁盘版本将进入历史。`, confirmText:'恢复此版本'});
          if (!accepted || !unchanged()) return;
          s.restoring = true;
          status('正在恢复历史，可缩放或平移查看');
          restored = await restoreSnapshot(s, targetPath, historyPath, snapshot, base);
          if (JSON.stringify(s.graph.viewport) !== fitted) movedView = s.graph.viewport;
        } finally {
          if (state === s) {
            endPan();
            preview = null;
            s.graph.viewport = savedView;
            if (!restored || !unchanged()) render();
          }
        }
        if (!currentSpace(s)) return;
        if (!unchanged()) return conflict(s);
        s.undo.push({graph:model.copy(s.graph), selected});
        s.redo = [];
        clearSummarySelection();
        s.graph = movedView ? {...restored, viewport:movedView} : restored;
        selection.clear();
        selectionCleared = false;
        selected = restored.root_id;
        render({focus:true});
        status('已恢复历史');
        onSaved?.(restored);
      } catch (error) {
        if (!currentSpace(s)) return;
        if (s.restoring) {
          conflict(s);
          status('恢复结果需要核对，请处理冲突。当前内容已保留');
        } else status('历史操作失败：' + error.message);
      } finally {
        s.restoring = false;
        s.viewingHistory = false;
      }
    }

    function download(blob, suffix, title) {
      const anchor = document.createElement('a');
      const url = URL.createObjectURL(blob);
      anchor.href = url;
      anchor.download = (title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || '思维导图') + suffix;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    function exportMap(png, small = false) {
      if (!commitEdit() || !state.graph.title) return;
      const title = state.graph.title;
      if (!png) return download(new Blob([JSON.stringify(portability(state.graph), null, 2)], {type:'application/json'}), '.json', title);
      const bitmap = document.createElement('canvas'), padding = 32;
      const {minX, minY, maxX, maxY, links, boxes, underlines, strokeWidth} = geometry;
      const width = maxX - minX + padding * 2, height = maxY - minY + padding * 2;
      const scale = small ? Math.min(.5, 8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height))) : 1;
      if (width * scale > 8192 || height * scale > 8192 || width * height * scale * scale > 16000000) return status('导图超出 PNG 位图能力，请缩小导出或折叠后重试');
      bitmap.width = Math.ceil(width * scale);
      bitmap.height = Math.ceil(height * scale);
      const ctx = bitmap.getContext('2d');
      if (!ctx) return status('无法分配 PNG 位图');
      const theme = getComputedStyle(canvas);
      const token = (name, fallback) => theme.getPropertyValue(name).trim() || fallback;
      ctx.fillStyle = theme.backgroundColor;
      ctx.fillRect(0, 0, bitmap.width, bitmap.height);
      ctx.scale(scale, scale);
      ctx.translate(padding - minX, padding - minY);
      const groupModule = global.Workbench.mindMapGroup;
      groupModule.paint(ctx, geometry.groups, theme.color, theme.backgroundColor, 'boundaries');
      ctx.lineCap = 'round';
      ctx.lineWidth = strokeWidth;
      for (const link of links) {
        ctx.strokeStyle = token(`--mind-branch-${link.color}`, colors[link.color]);
        ctx.beginPath();
        ctx.moveTo(link.x1, link.y1);
        ctx.bezierCurveTo(...curve(link), link.x2, link.y2);
        ctx.stroke();
      }
      ctx.textBaseline = 'middle';
      global.Workbench.mindMapRelations.paint(ctx, geometry.relations, theme.color, theme.backgroundColor);
      for (const box of boxes.values()) {
        const {x, y, width:nodeWidth, height:nodeHeight, level, color, style} = box;
        if (style.fill || !style.underline) {
          ctx.fillStyle = style.fill || (level === 'root' ? token('--mind-root-fill', '#273b68') : token(`--mind-branch-fill-${color}`, fills[color]));
          ctx.beginPath();
          ctx.roundRect(x, y, nodeWidth, nodeHeight, style.radius);
          ctx.fill();
        }
        ctx.font = style.font;
        ctx.textAlign = style.align;
        ctx.fillStyle = style.ink || (level === 'root' && !style.underline ? token('--mind-root-ink', '#fff') : theme.color);
        const textX = x + (style.align === 'center' ? nodeWidth / 2 : style.padX);
        box.lines.forEach((line, index) => ctx.fillText(line, textX, y + style.padY + (index + .5) * style.lineHeight));
      }
      ctx.lineCap = 'butt';
      ctx.lineWidth = strokeWidth;
      for (const {x1, x2, y, color} of underlines) {
        ctx.strokeStyle = color === -1 ? token('--mind-root-fill', '#273b68') : token(`--mind-branch-${color}`, colors[color]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
      }
      groupModule.paint(ctx, geometry.groups, theme.color, theme.backgroundColor, 'summaries');
      const s = state;
      bitmap.toBlob(blob => {
        if (state !== s) return;
        if (blob) download(blob, '.png', title); else status('PNG 生成失败，请缩小导出');
      }, 'image/png');
    }

    function zoom(delta, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
      const view = currentView();
      const next = Math.max(.2, Math.min(3, view.zoom * delta));
      view.x = x - (x - view.x) * next / view.zoom;
      view.y = y - (y - view.y) * next / view.zoom;
      view.zoom = next;
      if (editor) state.graph.viewport = {...view};
      viewport();
      if (state.graph.title && !preview) changed();
    }

    function themeEntryKey(event) {
      if (['Enter', 'NumpadEnter', 'Tab', 'Insert'].includes(event.code)) return event.code;
      if (['Enter', 'Tab', 'Insert'].includes(event.key)) return event.key;
      return null;
    }

    function isCandidateDigit(event) {
      return /^[0-9]$/.test(event.key) || /^(Digit|Numpad)[0-9]$/.test(event.code);
    }

    function insertRelative(mode) {
      if (!commitEdit()) return;
      const graph = state.graph;
      const parentId = model.parents(graph).get(selected);
      if (!parentId) return status('中心主题没有上级或同级主题');
      if (graph.nodes.length >= 500) return status('每张思维导图最多 500 个主题');
      startEdit(uuid(), {parentId, [mode]:selected});
    }

    const branchMime = 'application/x-workbench-mind-map-branch';
    let cutBranch;

    function validClipboardStyle(style) {
      if (style === undefined) return true;
      if (!style || typeof style !== 'object' || Array.isArray(style)) return false;
      return Object.entries(style).every(([name, value]) => {
        if (name === 'font_size') return Number.isInteger(value) && value >= 12 && value <= 36;
        if (name === 'shape') return ['rounded', 'pill', 'box', 'underline'].includes(value);
        if (name === 'bold' || name === 'italic') return typeof value === 'boolean';
        return ['text_color', 'fill_color'].includes(name) && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
      });
    }

    function topicsFromText(text) {
      if (text.length > 2000000) throw new Error('剪贴板文字太长');
      const topics = [], levels = [];
      for (const line of text.split(/\r\n?|\n/)) {
        const title = line.trim();
        if (!title) continue;
        const depth = line.match(/^\t*/)[0].length;
        if (depth > levels.length) throw new Error('剪贴板文字的 Tab 缩进跳过了上级主题');
        if (topics.length === 500) throw new Error('每张思维导图最多 500 个主题');
        const parent = depth === 0 ? -1 : levels[depth - 1];
        levels.splice(depth, levels.length - depth, topics.length);
        topics.push({text:title, parent, collapsed:false});
      }
      return topics;
    }

    function validForest(topics, roots) {
      if (!Array.isArray(roots) || roots.length < 2 || roots.length > topics.length) return false;
      const path = [];
      let count = 0;
      for (const [index, item] of topics.entries()) {
        if (item.parent === -1) {
          if (roots[count++] !== index) return false;
          path.length = 0;
        } else {
          while (path.length && path.at(-1) !== item.parent) path.pop();
          if (!path.length) return false;
        }
        path.push(index);
      }
      return count === roots.length;
    }

    function branchClipboard(event) {
      if (!state || preview || editor || guide.open || !visibleSelection(selected) || event.defaultPrevented ||
          event.target !== canvas && !event.target.matches('.mind-map-label')) return;
      if (!event.clipboardData) return status('无法使用剪贴板');
      if (selection.size > 1 && event.type !== 'copy') {
        event.preventDefault();
        return status(event.type === 'paste' ? '请先选择一个粘贴目标' : '剪切时请先选择一个分支');
      }
      const graph = state.graph, nodes = model.byId(graph);
      const node = nodes.get(selected), parents = model.parents(graph);
      if (event.type === 'paste') {
        let raw, text, items, roots, relationships = [], boundaries = [];
        try {
          raw = event.clipboardData.getData(branchMime);
          if (!raw) text = event.clipboardData.getData('text/plain');
        } catch { return status('无法读取分支剪贴板'); }
        if (!raw && !text?.trim()) return;
        event.preventDefault();
        if (raw) {
          try {
            if (raw.length > 2000000) return status('剪贴板分支太大');
            const payload = JSON.parse(raw);
            if (payload.version === 2) {
              roots = payload.roots;
              if (!Array.isArray(roots)) return status('剪贴板中的分支格式无效');
            } else if (payload.version !== undefined || payload.roots !== undefined) return status('不支持的剪贴板分支版本');
            ({topics:items, relationships = [], boundaries = []} = payload);
          } catch { return status('剪贴板中的分支格式无效'); }
        } else {
          try { items = topicsFromText(text); }
          catch (error) { return status(error.message); }
        }
        if (!Array.isArray(items) || !items.length || items.length > 500 ||
            !items.every((item, index) => item && typeof item.text === 'string' && item.text.trim() === item.text &&
              item.text && [...item.text].length <= 500 && !/\p{Surrogate}/u.test(item.text) &&
              typeof item.collapsed === 'boolean' && validClipboardStyle(item.style) &&
              (item.boundary === undefined || item.boundary === true) &&
              (item.summary === undefined || typeof item.summary === 'string' && item.summary && item.summary.trim() === item.summary &&
                [...item.summary].length <= 120 && !/\p{Surrogate}/u.test(item.summary)) &&
              Number.isInteger(item.parent) && (item.parent === -1 ? !raw || roots || index === 0 : item.parent >= 0 && item.parent < index)) ||
            roots && !validForest(items, roots)) {
          return status('剪贴板中的分支格式无效');
        }
        if (graph.nodes.length + items.length > 500) return status('每张思维导图最多 500 个主题');
        if (!Array.isArray(relationships) || relationships.length > 500 ||
            !relationships.every(link => link && Number.isInteger(link.from) && Number.isInteger(link.to) &&
              link.from >= 0 && link.from < items.length && link.to >= 0 && link.to < items.length && link.from !== link.to &&
              typeof link.label === 'string' && link.label.trim() === link.label && [...link.label].length <= 120 && !/\p{Surrogate}/u.test(link.label))) {
          return status('剪贴板中的分支关系格式无效');
        }
        const linkPairs = relationships.map(({from, to}) => Math.min(from, to) + ':' + Math.max(from, to));
        if (new Set(linkPairs).size !== relationships.length) return status('剪贴板中的分支关系重复');
        if (!Array.isArray(boundaries) || boundaries.length + (graph.boundaries?.length || 0) > 500 ||
            !boundaries.every(topics => Array.isArray(topics) && topics.length >= 2 && topics.length <= items.length &&
              new Set(topics).size === topics.length &&
              topics.every(index => Number.isInteger(index) && index >= 0 && index < items.length) &&
              topics.every(index => items[index].parent === items[topics[0]].parent))) {
          return status('剪贴板中的分支外框格式无效');
        }
        const sameCutMap = cutBranch?.space === state.space && cutBranch.rootId === graph.root_id &&
          (cutBranch.creationKey && cutBranch.creationKey === state.creationKey || cutBranch.mapId && cutBranch.mapId === graph.id);
        const restoreIds = sameCutMap && cutBranch.raw === raw && cutBranch.ids.every(id => !nodes.has(id));
        const ids = restoreIds ? cutBranch.ids : items.map(() => uuid());
        const links = graph.relationships || [];
        const existingLinkIds = new Set(links.map(link => link.id));
        const finalNodeIds = new Set([...nodes.keys(), ...ids]);
        const copiedLinks = restoreIds
          ? cutBranch.links.filter(({id, from, to}) => !existingLinkIds.has(id) && finalNodeIds.has(from) && finalNodeIds.has(to))
          : relationships.map(({from, to, label}) => ({id:uuid(), from:ids[from], to:ids[to], label}));
        if (links.length + copiedLinks.length > 500) return status('每张思维导图最多 500 条关系');
        const copies = items.map(({text, collapsed, style, boundary, summary}, index) => ({
          id:ids[index], text, collapsed, children:[], ...(style === undefined ? {} : {style}),
          ...(boundary ? {boundary} : {}), ...(summary ? {summary} : {}),
        }));
        const top = [];
        for (let index = 0; index < copies.length; index += 1) {
          const parent = items[index].parent;
          if (parent === -1) top.push(copies[index]);
          else copies[parent].children.push(ids[index]);
        }
        if (node.id === graph.root_id && restoreIds && cutBranch.floating) top[0].floating = cutBranch.floating;
        const copiedBoundaries = boundaries.map((topics, index) => ({
          id:restoreIds ? cutBranch.boundaryIds[index] : uuid(),
          topics:topics.map(topic => ids[topic]),
        }));
        // Validate the complete result before touching the live tree or undo stack.
        const target = {...node, children:[...node.children], collapsed:false};
        for (const topic of top) {
          if (target.id === graph.root_id) topic.side = model.sideFor(nodes, target);
          target.children.push(topic.id);
          nodes.set(topic.id, topic);
        }
        const proposed = {...graph, nodes:graph.nodes.map(item => item === node ? target : item).concat(copies)};
        if (copies.some(item => item.floating || item.style || item.boundary || item.summary) || copiedLinks.length) {
          proposed.version = Math.max(graph.version, 2);
        }
        if (copiedLinks.length) proposed.relationships = links.concat(copiedLinks);
        if (copiedBoundaries.length) {
          proposed.version = 3;
          const all = [...(graph.boundaries || []), ...copiedBoundaries];
          proposed.boundaries = all;
          model.pruneBoundaries(proposed);
          if (JSON.stringify(proposed.boundaries) !== JSON.stringify(all) || new Set(all.map(item => item.id)).size !== all.length) {
            return status('剪贴板中的共有外框重复或成员不相邻，未粘贴');
          }
        }
        mutation(() => Object.assign(graph, proposed), ids[0]);
        if (restoreIds) cutBranch = null;
        return;
      }
      const cutting = event.type === 'cut';
      const parent = nodes.get(parents.get(selected));
      if (cutting && !parent) return status('中心主题不能剪切');
      const chosen = selection.size > 1 ? [...selection] : [selected];
      const roots = chosen.includes(graph.root_id) ? [graph.root_id] : model.moveRoots(graph, chosen, nodes);
      if (!roots.length || chosen.some(id => !geometry.boxes.has(id))) return status('请重新选择可见分支');
      const ids = roots.flatMap(id => model.branch(nodes, id));
      const indexes = new Map(ids.map((id, index) => [id, index]));
      const levels = [];
      const topics = ids.map((id, index) => {
        const {text, collapsed, style, boundary, summary} = nodes.get(id);
        const parent = indexes.get(parents.get(id)) ?? -1;
        levels[index] = parent === -1 ? 0 : levels[parent] + 1;
        return {text, collapsed, parent, style, boundary, summary};
      });
      const links = graph.relationships || [];
      const internal = links.filter(({from, to}) => indexes.has(from) && indexes.has(to))
        .map(({from, to, label}) => ({from:indexes.get(from), to:indexes.get(to), label}));
      const internalBoundaries = (graph.boundaries || []).filter(item => item.topics.every(id => indexes.has(id)));
      const boundaries = internalBoundaries.map(item => item.topics.map(id => indexes.get(id)));
      const forest = roots.length > 1 ? {version:2, roots:roots.map(id => indexes.get(id))} : {};
      const raw = JSON.stringify({...forest, topics, relationships:internal, boundaries, token:uuid()});
      try {
        event.clipboardData.setData(branchMime, raw);
        event.clipboardData.setData('text/plain', topics.map(({text}, index) =>
          text.split('\n').map(line => '\t'.repeat(levels[index]) + line).join('\n')).join('\n'));
        if (event.clipboardData.getData(branchMime) !== raw) return status('分支未写入剪贴板');
      } catch { return status('分支未写入剪贴板'); }
      event.preventDefault();
      if (!cutting) {
        cutBranch = null;
        return;
      }
      const removedLinks = links.filter(({from, to}) => indexes.has(from) || indexes.has(to));
      cutBranch = {
        raw, ids, space:state.space, mapId:graph.id, rootId:graph.root_id, creationKey:state.creationKey,
        floating:node.floating, links:removedLinks, boundaryIds:internalBoundaries.map(item => item.id),
      };
      const index = parent.children.indexOf(selected);
      const next = nextAfterRemoval(parent, index);
      mutation(() => {
        parent.children.splice(index, 1);
        graph.nodes = graph.nodes.filter(item => !indexes.has(item.id));
        if (removedLinks.length) graph.relationships = links.filter(({from, to}) => !indexes.has(from) && !indexes.has(to));
      }, next);
    }

    for (const name of ['copy', 'cut', 'paste']) root.addEventListener(name, branchClipboard);

    function setRelationSource(id) {
      relationSource = id;
      action('relation').setAttribute('aria-pressed', String(Boolean(id)));
    }

    async function editGroup(id, command) {
      const s = state, seq = s.seq, node = model.byId(s.graph).get(id);
      if (preview || !node) return;
      if (command === 'toggle-boundary' && !node.boundary && !node.children.length) return;
      let summary;
      if (command === 'edit-summary') {
        if (node.summary && summaryElement(id)) {
          chooseSummary(id);
          return startEdit(id, null, undefined, true);
        }
        const value = await promptDialog({title:'添加概要', message:node.text,
          input:{label:'概要文字', value:'', required:true}});
        if (state !== s || seq !== s.seq || preview || value == null || value === false) return;
        summary = value.trim();
        if (!summary || [...summary].length > 120 || /\p{Surrogate}/u.test(summary)) return status('概要文字须为 1–120 个字符');
      }
      mutation(() => {
        if (command === 'toggle-boundary') {
          if (node.boundary) delete node.boundary;
          else node.boundary = true;
        } else if (command === 'remove-summary') delete node.summary;
        else node.summary = summary;
        if (node.boundary || node.summary) s.graph.version = Math.max(s.graph.version, 2);
      }, id);
    }

    function summaryElement(id) {
      return connections.querySelector(`[data-summary="${CSS.escape(id)}"]`);
    }

    function clearSummarySelection() {
      if (!selectedSummary) return;
      summaryElement(selectedSummary)?.setAttribute('aria-pressed', 'false');
      selectedSummary = null;
      canvas.classList.remove('has-selected-summary');
      if (state) {
        updateInsertTools(state.graph);
        updateFormat(state.graph);
      }
    }

    function chooseSummary(id) {
      select(id);
      setRelationSource(null);
      selectedSummary = id;
      canvas.classList.add('has-selected-summary');
      updateInsertTools(state.graph);
      updateFormat(state.graph);
      const group = summaryElement(id);
      group?.setAttribute('aria-pressed', 'true');
      group?.focus({preventScroll:true});
    }

    function interactWithSummary(event, edit = false) {
      const id = event.target.closest('[data-summary]')?.dataset.summary;
      if (!id || !state || preview || event.target === editor?.input) return;
      event.preventDefault();
      event.stopPropagation();
      if (!finishPointerEdit()) return;
      chooseSummary(id);
      if (edit) startEdit(id, null, undefined, true);
    }

    async function editRelation(event, remove = false) {
      const group = event.target.closest('[data-relation]');
      if (!group || !state || preview) return;
      event.preventDefault();
      event.stopPropagation();
      if (!finishPointerEdit()) return;
      return editRelationById(group.dataset.relation, remove);
    }

    async function listRelations() {
      const s = state, seq = s.seq, nodes = model.byId(s.graph);
      const choices = geometry.relations.map(({relation:{id, from, to, label}}) => ({
        value:id, label:`${nodes.get(from).text} ↔ ${nodes.get(to).text} · ${label || '无说明'}`,
      }));
      const id = await promptDialog({title:'联系列表', message:'选择一条联系查看或编辑说明。',
        input:{label:'当前可见的联系', readOnly:true, choices}});
      if (id && currentSpace(s) && seq === s.seq && !editor && !preview) return editRelationById(id);
    }

    async function editRelationById(id, remove = false) {
      const s = state, seq = s.seq;
      const relation = s.graph.relationships?.find(item => item.id === id);
      if (!relation) return;
      const nodes = model.byId(s.graph);
      const endpoints = nodes.get(relation.from).text + ' ↔ ' + nodes.get(relation.to).text;
      const value = remove
        ? await confirmDialog({title:'删除联系线？', message:endpoints, danger:true})
        : await promptDialog({title:'编辑联系线', message:endpoints, input:{label:'说明', value:relation.label, required:false}});
      if (!currentSpace(s) || seq !== s.seq || preview || value == null || value === false) return;
      if (!remove && [...value.trim()].length > 120) return status('联系说明最多 120 个字符');
      mutation(() => {
        if (remove) s.graph.relationships = s.graph.relationships.filter(item => item.id !== relation.id);
        else relation.label = value.trim();
      });
    }

    connections.addEventListener('click', event => editRelation(event));
    connections.addEventListener('click', event => interactWithSummary(event));
    connections.addEventListener('dblclick', event => interactWithSummary(event, true));
    connections.addEventListener('contextmenu', event => editRelation(event, true));
    nodesHost.addEventListener('focusin', event => {
      if (event.target.matches('.mind-map-label')) clearSummarySelection();
    });
    connections.addEventListener('keydown', event => {
      if (event.target.matches('[data-summary]') && !event.isComposing && event.keyCode !== 229) {
        event.stopPropagation();
        const {key} = event, mod = event.ctrlKey || event.metaKey;
        if (mod && ['z', 'y'].includes(key.toLowerCase())) {
          event.preventDefault();
          undo(event.shiftKey || key.toLowerCase() === 'y');
        } else if (!mod && !event.altKey && (key === ' ' || key === 'Enter') && !event.repeat) interactWithSummary(event, true);
        else if (key === 'Escape') {
          event.preventDefault();
          clearSummarySelection();
          focusSelected();
        } else if (!mod && !event.altKey && !event.repeat && selectedSummary === event.target.dataset.summary) {
          if (key === 'Delete') {
            event.preventDefault();
            if (finishPointerEdit()) editGroup(selectedSummary, 'remove-summary');
          } else if ([...key].length === 1 && !/\p{C}/u.test(key) && finishPointerEdit()) {
            event.preventDefault();
            const id = selectedSummary;
            startEdit(id, null, key, true);
            editor.input.setSelectionRange(key.length, key.length);
          }
        }
        return;
      }
      if (['Enter', ' ', 'Delete'].includes(event.key)) editRelation(event, event.key === 'Delete');
    });

    function keyboard(event) {
      if (!state || preview || event.defaultPrevented) return;
      const {key} = event, mod = event.ctrlKey || event.metaKey;
      if (editor && event.target === editor.input) {
        const entryKey = themeEntryKey(event);
        if (event.isComposing || editor.composing || event.keyCode === 229) {
          if (entryKey) editor.composingKeys.add(entryKey);
          if (entryKey || isCandidateDigit(event)) editor.observedCandidate = true;
          if (editor.composing || event.isComposing) {
            editor.spaceCandidate = event.code === 'Space' || key === ' ';
          }
          return;
        }
        if (key === 'Enter' && event.shiftKey && !mod && !event.altKey) return;
        // A candidate key may be reported again after compositionend while still held.
        // Release it on keyup so a deliberate next key has no timing dependency.
        if (entryKey && editor.composingKeys.has(entryKey)) {
          event.preventDefault();
          return;
        }
        // A Space-confirmed candidate leaves the first plain Enter with the current
        // edit. Follow the key release so a held Enter cannot open a new topic.
        if (key === 'Enter' && !mod && !event.shiftKey && !event.altKey && editor.confirmAfterSpace) {
          editor.confirmAfterSpace = false;
          editor.composingKeys.add(entryKey);
          event.preventDefault();
          return;
        }
        // Some IMEs only expose compositionend and a standard Enter keydown.
        // Keep the short fallback for sequences with no observable candidate action.
        if (key === 'Enter' && !mod && performance.now() < editor.unknownCandidateUntil) {
          editor.unknownCandidateUntil = 0;
          editor.composingKeys.add(entryKey);
          event.preventDefault();
          return;
        }
        if (key === 'Tab' && !event.shiftKey || key === 'Insert' && !mod && !event.shiftKey && !event.altKey || key === 'Enter' || key === 'Escape') {
          event.preventDefault();
          if (key === 'Escape') cancelEdit();
          else if (editor.summary || key === 'Enter' && mod) commitEdit();
          else add(key === 'Tab' || key === 'Insert');
        }
        return;
      }
      if (editor || event.isComposing || event.keyCode === 229 || !commandFocus ||
          event.target !== canvas && !event.target.matches('.mind-map-label')) return;
      if (key === 'Escape') {
        event.preventDefault();
        dismissNodeTools();
        return;
      }
      if (selection.size > 1 && !(mod && ['z', 'y'].includes(key.toLowerCase()))) return;
      if (event.shiftKey && key === 'Tab') return;
      if (relationSource && key === 'Enter' && !mod && !event.shiftKey) {
        event.preventDefault();
        return nodesHost.querySelector('.mind-map-node.selected .mind-map-label')?.click();
      }
      if (event.altKey && !mod && (key === 'ArrowUp' || key === 'ArrowDown')) {
        event.preventDefault();
        reorder(key === 'ArrowUp' ? -1 : 1);
        return;
      }
      if (mod && key.toLowerCase() === 'z' || mod && key.toLowerCase() === 'y') {
        event.preventDefault();
        undo(event.shiftKey || key.toLowerCase() === 'y');
        return;
      }
      if (key === 'Enter' && !event.altKey && (mod && !event.shiftKey || !mod && event.shiftKey)) {
        event.preventDefault();
        return insertRelative(mod ? 'wrap' : 'before');
      }
      if (mod || !['Tab', 'Insert', 'Enter', 'Delete', 'F2', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
      if (key === 'Insert' && (event.shiftKey || event.altKey)) return;
      event.preventDefault();
      if (key === 'Tab' || key === 'Insert' || key === 'Enter') return add(key !== 'Enter');
      if (key === 'F2' || key === ' ') return startEdit(selected);
      if (key === 'Delete') {
        if (!event.repeat) remove();
        return;
      }
      const graph = state.graph, nodes = model.byId(graph);
      const node = nodes.get(selected), parentId = model.parents(graph).get(selected);
      const siblings = nodes.get(parentId)?.children || [];
      const down = graph.layout === 'down';
      if (key === (down ? 'ArrowDown' : 'ArrowRight')) {
        if (node.children.length) {
          if (node.collapsed) fold(node.id);
          select(node.children[0], true);
        }
        return;
      }
      const destination = key === (down ? 'ArrowUp' : 'ArrowLeft') ? parentId
        : siblings[siblings.indexOf(selected) + (key === (down ? 'ArrowRight' : 'ArrowDown') ? 1 : -1)];
      if (destination) select(destination, true);
    }

    format.addEventListener('change', event => {
      if (!state || preview || !finishPointerEdit()) return;
      const {format:field, palette:color} = event.target.dataset;
      const {value} = event.target;
      if (!field && color === undefined) return;
      mutation(() => {
        if (field !== 'layout' || value === 'left' || value === 'down') state.graph.version = Math.max(state.graph.version, 2);
        if (color !== undefined) {
          const palette = currentPalette();
          if (color === 'background') palette.background = value;
          else palette.colors[Number(color)] = value;
          state.graph.palette = palette;
        } else if (field === 'font' || field === 'layout') state.graph[field] = value;
        else if (field) for (const node of styleTargets()) {
          node.style ||= {};
          if (!value) delete node.style[field];
          else if (field === 'font_size') node.style[field] = Number(value);
          else if (field === 'bold' || field === 'italic') node.style[field] = value === 'true';
          else node.style[field] = value;
        }
      }, selected, null, false);
    });

    function closeKeyboardGuide() {
      if (!guide.open) return;
      guide.close();
      guideButton.setAttribute('aria-expanded', 'false');
      const focus = focusBeforeGuide?.isConnected ? focusBeforeGuide : guideButton;
      focusBeforeGuide = null;
      focus.focus({preventScroll:true});
    }

    guideButton.addEventListener('pointerdown', event => {
      if (event.button === 0) event.preventDefault();
    });
    guide.addEventListener('cancel', event => {
      event.preventDefault();
      closeKeyboardGuide();
    });
    guide.addEventListener('keydown', event => {
      event.stopPropagation();
    });
    root.addEventListener('click', event => {
      if (!state) return;
      const openCommands = root.querySelector('.mind-map-toolbar details[open]');
      if (openCommands && !openCommands.contains(event.target)) openCommands.open = false;
      const name = event.target.closest('[data-action]')?.dataset.action;
      if (guide.contains(event.target)) {
        if (name === 'close-keyboard-guide') closeKeyboardGuide();
        return;
      }
      if (name === 'keyboard-guide') {
        if (guide.open || editor?.composing) return;
        focusBeforeGuide = editor?.input || (root.contains(document.activeElement) ? document.activeElement : guideButton);
        guide.showModal();
        guideButton.setAttribute('aria-expanded', 'true');
        guide.querySelector('.mind-map-keyboard-list').scrollTop = 0;
        return;
      }
      if (name === 'format-close') {
        showFormat(false);
        action('format').focus({preventScroll:true});
        return;
      }
      if (name === 'outline' && finishPointerEdit()) {
        showFormat(false);
        return outline?.toggle();
      }
      if (name === 'format' && finishPointerEdit()) {
        outline?.close();
        return showFormat(format.hidden);
      }
      if (name === 'format-map' || name === 'format-node') {
        formatScope = name.slice(7);
        return updateFormat(preview || state.graph);
      }
      if (preview && !['fit', 'actual-size', 'zoom-in', 'zoom-out'].includes(name)) return;
      if (format.contains(event.target) && !['format-theme', 'format-reset', 'format-copy', 'format-paste'].includes(name)) return;
      const node = event.target.closest('[data-node]')?.dataset.node;
      if (editor && event.target === editor.input) return;
      const menu = nodesHost.querySelector('.mind-map-node-tools details[open]');
      if (menu && !menu.contains(event.target)) menu.open = false;
      if (name === 'back') return back();
      if (name === 'conflict') return resolve();
      if (!finishPointerEdit()) return;
      const toolbarMenu = event.target.closest('.mind-map-toolbar details[open]');
      if (name && toolbarMenu) toolbarMenu.open = false;
      if (name === 'group-boundary') {
        const graph = state.graph;
        const existing = selectedBoundary(graph);
        const topics = existing?.topics || model.boundaryTopics(graph, [...selection]);
        if (!topics) return;
        if (!existing && graph.boundaries?.length >= 500) return status('每张思维导图最多 500 个共有外框');
        return mutation(() => {
          if (existing) graph.boundaries = graph.boundaries.filter(item => item !== existing);
          else {
            graph.version = 3;
            graph.boundaries = [...(graph.boundaries || []), {id:uuid(), topics}];
          }
        }, selected, null, false);
      }
      if (name === 'format-theme') return mutation(() => {
        state.graph.version = Math.max(state.graph.version, 2);
        state.graph.theme = event.target.closest('[data-theme]').dataset.theme;
        delete state.graph.palette;
      }, selected, null, false);
      if (name === 'format-reset') return mutation(() => {
        for (const node of styleTargets()) delete node.style;
      }, selected, null, false);
      if (name === 'format-copy' && selection.size < 2) {
        copiedStyle = {...model.byId(state.graph).get(selected).style};
        updateFormat(state.graph);
        status('已复制主题样式');
        return;
      }
      if (name === 'format-paste' && copiedStyle) return mutation(() => {
        for (const node of styleTargets()) {
          if (Object.keys(copiedStyle).length) {
            state.graph.version = Math.max(state.graph.version, 2);
            node.style = {...copiedStyle};
          } else delete node.style;
        }
      }, selected, null, false);
      if (name === 'select' && (event.ctrlKey || event.metaKey)) {
        setRelationSource(null);
        const ids = new Set(selection.size ? selection : selectionCleared ? [] : [selected]);
        if (ids.has(node)) ids.delete(node);
        else ids.add(node);
        setSelection(ids, ids.has(node) ? node : [...ids].at(-1) || null);
        return;
      }
      if (selection.size > 1 && ['relation', 'toolbar-child', 'toolbar-sibling', 'fold'].includes(name)) return;
      if (name === 'relation') {
        if (!relationSource && (selectionCleared || selectedSummary || !geometry.boxes.has(selected))) return status('请先选择一个主题');
        setRelationSource(relationSource ? null : selected);
        if (relationSource) focusSelected();
        return status(relationSource ? '点击另一个主题建立联系，Esc 取消' : '已取消添加联系');
      }
      if (name === 'select' && relationSource) {
        const from = relationSource;
        setRelationSource(null);
        const nodes = model.byId(state.graph);
        if (![from, node].every(id => nodes.has(id) && geometry.boxes.has(id))) return status('主题已变化，请重新选择联系起点');
        const existing = state.graph.relationships || [];
        if (from === node || existing.some(rel => [rel.from, rel.to].includes(from) && [rel.from, rel.to].includes(node))) return status('请选择两个尚未建立联系的不同主题');
        if (existing.length >= 500) return status('每张导图最多 500 条联系线');
        return mutation(() => {
          state.graph.version = Math.max(state.graph.version, 2);
          state.graph.relationships = [...existing, {id:uuid(), from, to:node, label:''}];
        }, node);
      }
      if (relationSource) setRelationSource(null);
      if (name === 'select') {
        if (node === selected && commandFocus && !selection.size) return;
        return select(node);
      }
      if (name === 'fold') return fold(node);
      if (name === 'rename') return startEdit(node);
      if (name === 'insert-before' || name === 'insert-parent') return insertRelative(name === 'insert-before' ? 'before' : 'wrap');
      if (['toggle-boundary', 'edit-summary', 'remove-summary'].includes(name)) return editGroup(node, name);
      if (name === 'child' || name === 'sibling' || name === 'toolbar-child' || name === 'toolbar-sibling') return add(name.endsWith('child'));
      if (name === 'undo' || name === 'redo') return undo(name === 'redo');
      if (name === 'up' || name === 'down') return reorder(name === 'up' ? -1 : 1);
      if (name === 'parent') return chooseParent();
      if (name === 'delete') return remove();
      if (name === 'retry') return save();
      if (name === 'relation-list') return listRelations();
      if (name === 'history') return history();
      if (name === 'layout') return mutation(() => { state.graph.layout = state.graph.layout === 'balanced' ? 'right' : 'balanced'; });
      if (name === 'fit') return fit();
      if (name === 'actual-size') return actualSize();
      if (name === 'zoom-out' || name === 'zoom-in') return zoom(name === 'zoom-in' ? 1.2 : 1 / 1.2);
      if (['png', 'png-small', 'json'].includes(name)) exportMap(name !== 'json', name === 'png-small');
    });

    function canvasPoint(clientX, clientY) {
      const bounds = canvas.getBoundingClientRect();
      const view = state.graph.viewport;
      return {x:(clientX - bounds.left - view.x) / view.zoom, y:(clientY - bounds.top - view.y) / view.zoom};
    }

    canvas.addEventListener('dblclick', event => {
      const id = event.target.closest('.mind-map-label')?.closest('[data-node]')?.dataset.node;
      if (!state || preview || selection.size > 1 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (id && finishPointerEdit()) return startEdit(id);
      if (event.target !== canvas || !finishPointerEdit()) return;
      if (state.graph.nodes.length >= 500) return status('每张导图最多 500 个主题');
      const point = canvasPoint(event.clientX, event.clientY);
      if (Math.max(Math.abs(point.x), Math.abs(point.y)) <= 1000000) {
        startEdit(uuid(), {parentId:state.graph.root_id, floating:point});
      }
    });
    canvas.addEventListener('contextmenu', event => {
      const id = event.target.closest('.mind-map-label')?.closest('[data-node]')?.dataset.node;
      if (!id || !state || preview) return;
      event.preventDefault();
      if (!finishPointerEdit()) return;
      select(id);
      const menu = nodesHost.querySelector('.mind-map-node.selected .mind-map-node-tools details');
      menu.open = true;
      menu.querySelector('summary').focus({preventScroll:true});
      positionTools();
    });
    root.addEventListener('keydown', event => {
      if (relationSource && event.key === 'Escape') {
        event.preventDefault();
        setRelationSource(null);
        dismissNodeTools();
        status('已取消添加联系');
        return;
      }
      if (event.key === 'Escape' && !format.hidden && format.contains(event.target)) {
        event.preventDefault();
        showFormat(false);
        action('format').focus({preventScroll:true});
        return;
      }
      if (drag && event.key === 'Escape') {
        event.preventDefault();
        dismissNodeTools();
        endDrag();
        return;
      }
      if (!editor && event.key === 'Escape' && event.target.closest('.mind-map-node-tools, .mind-map-toolbar details[open]')) {
        event.preventDefault();
        dismissNodeTools();
        return;
      }
      keyboard(event);
    });
    global.addEventListener('keyup', event => {
      if (!editor) return;
      const entryKey = themeEntryKey(event);
      editor.composingKeys.delete(entryKey);
      if (entryKey || isCandidateDigit(event)) {
        editor.observedCandidate = true;
        editor.unknownCandidateUntil = 0;
      }
    }, true);
    global.addEventListener('pointerdown', event => {
      if (!editor || guide.contains(event.target) || guideButton.contains(event.target)) return;
      editor.observedCandidate = true;
      editor.unknownCandidateUntil = 0;
      editor.confirmAfterSpace = false;
    }, true);
    global.addEventListener('blur', () => {
      editor?.composingKeys.clear();
      if (editor) editor.unknownCandidateUntil = 0;
      endDrag();
      endMarquee();
      endPan(false);
    });
    canvas.addEventListener('wheel', event => {
      if (!state || event.target === editor?.input || event.target.closest('.mind-map-format, .mind-map-node-tools details[open]')) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoom(event.deltaY > 0 ? .9 : 1.1, event.clientX - rect.left, event.clientY - rect.top);
    }, {passive:false});

    function endDrag() {
      if (!drag) return;
      const wasDragging = Boolean(drag.marker);
      clearDrop();
      drag.marker?.remove();
      drag.line?.parentNode.remove();
      canvas.classList.remove('is-dragging');
      drag = null;
      if (wasDragging) {
        suppressDragClick = true;
        positionTools();
      }
    }

    function clearDrop() {
      setDropCue(null, null, null);
      drag.line?.removeAttribute('d');
      drag.target = null;
      drag.floating = null;
    }

    function setDropCue(element, cue, parentElement) {
      if (element !== drag.element || cue !== drag.cue) {
        drag.element?.classList.remove(drag.cue);
        element?.classList.add(cue);
        drag.element = element;
        drag.cue = cue;
      }
      if (parentElement !== drag.parentElement) {
        drag.parentElement?.classList.remove('drop-parent');
        parentElement?.classList.add('drop-parent');
        drag.parentElement = parentElement;
      }
    }

    function setDragMessage(message) {
      if (drag.selectionCount > 1) message = `${drag.selectionCount} 个选中主题 · ${message}`;
      if (drag.marker.textContent !== message) drag.marker.textContent = message;
    }

    function placeDragMarker(left, top, area, width = drag.marker.offsetWidth, height = drag.marker.offsetHeight) {
      const x = Math.max(area.left + 6, Math.min(left, area.right - width - 6));
      const y = Math.max(area.top + 6, Math.min(top, area.bottom - height - 6));
      drag.marker.style.left = `${x}px`;
      drag.marker.style.top = `${y}px`;
      return {x, y};
    }

    function drawDropLine(event, cue) {
      const {parentId, side} = drag.target;
      const parent = geometry.boxes.get(parentId);
      const {x, y, zoom} = state.graph.viewport;
      const origin = canvas.getBoundingClientRect();
      const vertical = state.graph.layout === 'down';
      const left = (side || parent.side) === 'left';
      const startX = x + (parent.x + parent.width * (vertical ? .5 : left ? 0 : 1)) * zoom;
      const offsetY = parent.style.underline
        ? parent.height - geometry.strokeWidth / 2
        : vertical ? parent.height : parent.height / 2;
      const startY = y + (parent.y + offsetY) * zoom;
      const bounds = drag.element.getBoundingClientRect();
      const before = cue === 'drop-before';
      const after = cue === 'drop-after';
      const slotX = before ? event.clientX - 12 : after ? event.clientX + 12 : event.clientX;
      const slotY = before ? event.clientY - 12 : after ? event.clientY + 12 : event.clientY;
      const outwardX = left
        ? bounds.left - 28 - (bounds.right - event.clientX) / 4
        : bounds.right + 28 + (event.clientX - bounds.left) / 4;
      let endX = vertical ? slotX - origin.left : left
        ? Math.min(startX - 40, outwardX - origin.left)
        : Math.max(startX + 40, outwardX - origin.left);
      let endY = vertical
        ? Math.max(startY + 40, bounds.bottom - origin.top + 28 + (event.clientY - bounds.top) / 4)
        : slotY - origin.top;
      const width = drag.marker.offsetWidth;
      const height = drag.marker.offsetHeight;
      const markerLeft = origin.left + endX - (vertical ? width / 2 : left ? width : 0);
      let markerTop = origin.top + endY - (vertical ? 0 : height / 2);
      const sideClipped = markerLeft < origin.left + 6 || markerLeft + width > origin.right - 6;
      const bottomClipped = markerTop + height > origin.bottom - 6;
      if ((!vertical && sideClipped) || (vertical && bottomClipped)) {
        markerTop = bounds.top - height - 16;
        if (!vertical && markerTop < origin.top + 6) markerTop = bounds.bottom + 16;
      }
      const marker = placeDragMarker(markerLeft, markerTop, origin, width, height);
      endX = marker.x - origin.left + (vertical ? width / 2 : left ? width : 0);
      endY = marker.y - origin.top + (vertical ? bottomClipped ? height : 0 : height / 2);
      const bendX = (startX + endX) / 2;
      const bendY = (startY + endY) / 2;
      drag.line.setAttribute('d', vertical
        ? `M ${startX} ${startY} C ${startX} ${bendY} ${endX} ${bendY} ${endX} ${endY}`
        : `M ${startX} ${startY} C ${bendX} ${startY} ${bendX} ${endY} ${endX} ${endY}`);
    }

    canvas.addEventListener('dragstart', event => {
      if (event.target.closest('.mind-map-label, [data-action="drag"]')) event.preventDefault();
    });

    canvas.addEventListener('click', event => {
      if (!suppressDragClick || !event.detail) return;
      suppressDragClick = false;
      event.stopPropagation();
    }, true);

    canvas.addEventListener('pointerdown', event => {
      suppressDragClick = false;
      if (!state || event.button !== 0 || drag || pan || marquee || event.target.closest('.mind-map-zoom, .mind-map-format, [data-relation], [data-summary]')) return;
      const grip = event.target.closest('.mind-map-label, [data-action="drag"]');
      const id = grip?.closest('[data-node]')?.dataset.node;
      const inSelection = selection.has(id);
      if (id && !preview && (inSelection || (!event.ctrlKey && !event.metaKey && id !== state.graph.root_id))) {
        event.preventDefault();
        drag = {id, pointer:event.pointerId, initialX:event.clientX, initialY:event.clientY};
        return;
      }
      if (event.target.closest('[data-node],button,textarea,details') || !finishPointerEdit() || !state) return;
      event.preventDefault();
      clearSummarySelection();
      if (event.shiftKey && !preview) {
        setRelationSource(null);
        const marker = document.createElement('div');
        marker.className = 'mind-map-selection-box';
        marker.hidden = true;
        canvas.append(marker);
        marquee = {pointer:event.pointerId, initialX:event.clientX, initialY:event.clientY, marker};
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      dismissNodeTools();
      const {x, y} = state.graph.viewport;
      pan = {pointer:event.pointerId, x, y, initialX:event.clientX, initialY:event.clientY};
      canvas.setPointerCapture(event.pointerId);
    });

    global.addEventListener('pointermove', event => {
      if (marquee?.pointer === event.pointerId) {
        if (!(event.buttons & 1)) return endMarquee();
        const bounds = canvas.getBoundingClientRect();
        const {initialX, initialY, marker} = marquee;
        marker.hidden = false;
        marker.style.left = `${Math.min(initialX, event.clientX) - bounds.left}px`;
        marker.style.top = `${Math.min(initialY, event.clientY) - bounds.top}px`;
        marker.style.width = `${Math.abs(event.clientX - initialX)}px`;
        marker.style.height = `${Math.abs(event.clientY - initialY)}px`;
        return;
      }
      if (pan?.pointer === event.pointerId) {
        if (!(event.buttons & 1)) return endPan();
        const view = state.graph.viewport;
        view.x = pan.x + event.clientX - pan.initialX;
        view.y = pan.y + event.clientY - pan.initialY;
        viewport();
        canvas.classList.add('is-panning');
      }
    });

    global.addEventListener('pointermove', event => {
      if (drag?.pointer !== event.pointerId) return;
      if (!(event.buttons & 1)) return endDrag();
      if (!drag.excluded) {
        if (Math.hypot(event.clientX - drag.initialX, event.clientY - drag.initialY) < 5) return;
        if (!finishPointerEdit()) return endDrag();
        const ids = selection.has(drag.id) ? [...selection] : [drag.id];
        drag.selectionCount = ids.length;
        drag.roots = model.moveRoots(state.graph, ids);
        drag.nodes = model.byId(state.graph);
        drag.parents = model.parents(state.graph);
        drag.excluded = new Set(drag.roots.flatMap(id => model.branch(drag.nodes, id)));
        drag.marker = document.createElement('div');
        drag.marker.className = 'mind-map-drag-preview';
        drag.marker.setAttribute('aria-hidden', 'true');
        root.append(drag.marker);
        const layer = svg('svg');
        layer.classList.add('mind-map-drop-line');
        layer.setAttribute('aria-hidden', 'true');
        drag.line = svg('path');
        layer.append(drag.line);
        canvas.append(layer);
        canvas.classList.add('is-dragging');
        if (!selection.has(drag.id)) select(drag.id);
      }
      updateDrop(event);
    });

    function dropNodeAt(hit, event) {
      if (hit !== canvas) return hit?.closest('.mind-map-label')?.closest('.mind-map-node');
      const point = canvasPoint(event.clientX, event.clientY);
      // Keep the catch area the same size on screen at every zoom level.
      let nearest = null, distanceSquared = (10 / state.graph.viewport.zoom) ** 2;
      for (const box of geometry.boxes.values()) {
        const dx = Math.max(box.x - point.x, 0, point.x - box.x - box.width);
        const dy = Math.max(box.y - point.y, 0, point.y - box.y - box.height);
        const distance = dx * dx + dy * dy;
        if (distance < distanceSquared) {
          distanceSquared = distance;
          nearest = box.node.id;
        }
      }
      return nearest && nodesHost.querySelector(`[data-node="${CSS.escape(nearest)}"]`);
    }

    function updateDrop(event) {
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      if (!drag.roots.length) {
        clearDrop();
        setDragMessage('中心主题固定，请取消选择中心主题后再拖动');
        placeDragMarker(event.clientX + 12, event.clientY + 12, canvas.getBoundingClientRect());
        return;
      }
      if (hit === canvas && (event.altKey || drag.roots.every(id => drag.nodes.get(id).floating))) {
        clearDrop();
        const zoom = state.graph.viewport.zoom;
        const dx = (event.clientX - drag.initialX) / zoom;
        const dy = (event.clientY - drag.initialY) / zoom;
        const positions = drag.roots.map(id => {
          const box = geometry.boxes.get(id);
          return [id, {x:box.x + dx, y:box.y + dy}];
        });
        if (positions.every(([, {x, y}]) => Math.max(Math.abs(x), Math.abs(y)) <= 1000000)) {
          drag.floating = positions;
        }
        setDragMessage(drag.floating ? '自由移动' : '无法放置');
        placeDragMarker(event.clientX + 12, event.clientY + 12, canvas.getBoundingClientRect());
        return;
      }
      const element = dropNodeAt(hit, event);
      if (!element || !nodesHost.contains(element) || drag.excluded.has(element.dataset.node)) {
        clearDrop();
        setDragMessage('无法放置');
        placeDragMarker(event.clientX + 12, event.clientY + 12, canvas.getBoundingClientRect());
        return;
      }
      const target = element.dataset.node, graph = state.graph, nodes = drag.nodes;
      const bounds = element.getBoundingClientRect();
      const vertical = graph.layout === 'down';
      drag.floating = null;
      const portion = vertical ? (event.clientX - bounds.left) / bounds.width : (event.clientY - bounds.top) / bounds.height;
      const parentId = drag.parents.get(target);
      let cue = 'drop-child';
      if (parentId && !nodes.get(target).floating && (portion < .23 || portion > .77)) {
        const siblings = nodes.get(parentId).children.filter(id => !drag.excluded.has(id));
        const before = siblings[siblings.indexOf(target) + (portion > .77 ? 1 : 0)];
        const side = parentId === graph.root_id && graph.layout === 'balanced' ? nodes.get(target).side : undefined;
        drag.target = {parentId, before, side, anchor:target};
        cue = portion > .77 ? 'drop-after' : 'drop-before';
      } else {
        const side = target === graph.root_id && graph.layout === 'balanced' ? (event.clientX < bounds.left + bounds.width / 2 ? 'left' : 'right') : undefined;
        drag.target = {parentId:target, side, anchor:target};
      }
      if (cue !== 'drop-child') {
        setDropCue(element, cue, nodesHost.querySelector(`[data-node="${CSS.escape(parentId)}"]`));
        const position = cue === 'drop-before' ? '之前' : '之后';
        setDragMessage(`排在「${nodes.get(target).text}」${position} · 父主题：${nodes.get(parentId).text}`);
      } else {
        setDropCue(element, cue, null);
        setDragMessage(`移入：${nodes.get(target).text}`);
      }
      drawDropLine(event, cue);
    }

    global.addEventListener('pointerup', event => {
      if (drag?.pointer === event.pointerId) {
        if (drag.marker) updateDrop(event);
        const {roots, target, floating} = drag;
        endDrag();
        if (floating) {
          mutation(() => {
            const graph = state.graph, nodes = model.byId(graph);
            const attached = roots.filter(id => !nodes.get(id).floating);
            if (attached.length && !model.moveMany(graph, attached, graph.root_id)) return false;
            graph.version = Math.max(graph.version, 2);
            for (const [id, position] of floating) nodes.get(id).floating = position;
          }, selected, state.graph.root_id);
        } else if (target) {
          mutation(() => model.moveMany(state.graph, roots, target.parentId, target.before, target.side),
            selected, target.anchor);
        }
      }
    });

    global.addEventListener('pointerup', event => {
      if (marquee?.pointer === event.pointerId) {
        const start = canvasPoint(marquee.initialX, marquee.initialY);
        const end = canvasPoint(event.clientX, event.clientY);
        endMarquee();
        if (Math.hypot(start.x - end.x, start.y - end.y) * state.graph.viewport.zoom < 5) return;
        const ids = [...geometry.boxes.values()].filter(box =>
          box.x < Math.max(start.x, end.x) && box.x + box.width > Math.min(start.x, end.x) &&
          box.y < Math.max(start.y, end.y) && box.y + box.height > Math.min(start.y, end.y))
          .map(box => box.node.id);
        setSelection(ids, ids.includes(selected) ? selected : ids[0] || null);
      }
      if (pan?.pointer === event.pointerId) endPan();
    });

    function endMarquee() {
      if (!marquee) return;
      const {pointer, marker} = marquee;
      marquee = null;
      marker.remove();
      if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    }

    function endPan(save = true) {
      if (!pan) return;
      const {pointer, x, y} = pan;
      pan = null;
      canvas.classList.remove('is-panning');
      if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
      const view = state.graph.viewport;
      if (view.x === x && view.y === y) return;
      if (!save) {
        Object.assign(view, {x, y});
        viewport();
      } else if (state.graph.title && !preview) changed();
    }

    function cancelPan(event) {
      if (marquee?.pointer === event.pointerId) endMarquee();
      if (pan?.pointer === event.pointerId) endPan(false);
    }
    global.addEventListener('pointercancel', cancelPan);
    global.addEventListener('pointercancel', event => {
      if (drag?.pointer === event.pointerId) endDrag();
    });
    canvas.addEventListener('pointerleave', event => {
      if (drag?.pointer !== event.pointerId) return;
      if (drag.marker) clearDrop();
      else endDrag();
    });
    canvas.addEventListener('lostpointercapture', event => {
      if (event.target === canvas) cancelPan(event);
    });
    global.addEventListener('lostpointercapture', event => {
      if (drag?.pointer === event.pointerId) endDrag();
      if (marquee?.pointer === event.pointerId) endMarquee();
    });
    new ResizeObserver(positionTools).observe(canvas);
    function refreshFonts() {
      if (!state) return;
      state.textCache.clear();
      measuredFont = null;
      if (!editor?.composing) render({anchor:selected});
    }
    document.fonts?.addEventListener('loadingdone', refreshFonts);
    document.fonts?.addEventListener('loadingerror', refreshFonts);

    function show(graph, creationKey) {
      closeKeyboardGuide();
      setRelationSource(null);
      outline?.close();
      showFormat(false);
      root.querySelector('.mind-map-toolbar details').open = false;
      formatScope = 'map';
      copiedStyle = undefined;
      state = {graph, creationKey, space:spaceKey(), session:uuid(), serial:0, textCache:new Map(), undo:[], redo:[], seq:0, saved:0};
      clearSummarySelection();
      selection.clear();
      selectionCleared = false;
      selected = graph.root_id;
      commandFocus = true;
      preview = null;
      editor = null;
      geometry = null;
      action('conflict').hidden = true;
      action('retry').hidden = true;
      root.hidden = false;
      status(graph.id ? '已读取' : '');
      render({focus:true});
      if (!graph.viewport.x && !graph.viewport.y && graph.viewport.zoom === 1) fit(false);
      return state;
    }

    async function recoverDraft(s, records) {
      if (!records.length) return false;
      let record = records[0];
      if (records.length > 1) {
        const choices = records.map(({draft}, i) => {
          const title = draft.edit?.value?.trim() || draft.graph.title || '未命名';
          const time = draft.time ? new Date(draft.time).toLocaleString() : '旧版';
          return {value:String(i), label:`${i + 1} · ${title.slice(0, 50)} · ${time} · ${draft.graph.nodes.length} 个主题`};
        });
        const choice = await promptDialog({title:'选择思维导图草稿', message:'取消会保留全部草稿。', input:{label:'本地副本', readOnly:true, choices}});
        if (!currentSpace(s) || !choices.some(item => item.value === choice)) return false;
        record = records[Number(choice)];
      }
      const {draft} = record;
      // Legacy drafts could lose their original base during an earlier reload.
      const stale = Boolean(s.graph.id && (draft.schema === 1 || draft.conflict !== false || draft.base !== s.graph.revision));
      const accepted = await confirmDialog({title:'恢复思维导图草稿？',
        message:stale ? '草稿与磁盘版本需要核对。恢复后请处理冲突，确认前不会自动覆盖。' : '本地有尚未保存的主题或画布修改。',
        detail:record.legacy ? '确认后将此旧版草稿迁移到当前窗口。' : '取消会保留原草稿。',
        confirmText:'恢复草稿'});
      if (!currentSpace(s) || !accepted) return false;
      // A handoff is generated only when the old document leaves, after
      // browser tab duplication would have copied its session storage.
      if (record.legacy) s.source = record;
      else if (draft.handoff) {
        try {
          if (sessionStorage.getItem(handoffKey) === draft.handoff) s.source = record;
        } catch {}
      }
      s.conflict = stale;
      const dirty = draft.graph.title && (!s.graph.id || draft.dirty !== false);
      if (dirty) s.seq += 1;
      s.graph = {...draft.graph, revision:draft.base};
      s.creationKey = draft.creationKey;
      s.original = draft.original;
      if (!s.graph.id && ['category', 'project_id'].includes(draft.retryTarget)) s.retryTarget = draft.retryTarget;
      selection.clear();
      selectionCleared = false;
      selected = s.graph.root_id;
      render({focus:true});
      if (draft.edit?.summary && summaryElement(draft.edit.id)) {
        chooseSummary(draft.edit.id);
        startEdit(draft.edit.id, null, draft.edit.value, true);
      } else if (draft.edit && !draft.edit.summary) startEdit(draft.edit.id, draft.edit.add, draft.edit.value);
      if (stale) conflict(s);
      else if (dirty) changed();
      else if (!editor && !s.graph.title) startEdit(s.graph.root_id);
      return true;
    }

    async function open(id) {
      if (state && !await close()) return false;
      const generation = ++openGeneration;
      const graph = await api(path(id));
      if (generation !== openGeneration) return false;
      const s = show(graph);
      await recoverDraft(s, readDraft(s));
      return state === s;
    }

    async function newMap(metadata = {}) {
      if (state && !await close()) return false;
      openGeneration += 1;
      const id = uuid(), graph = {
        version:1, kind:'mind_map', title:'', project_id:metadata.project_id || null, category:metadata.category || '未分类',
        root_id:id, layout:'balanced', viewport:{x:0, y:0, zoom:1}, nodes:[{id, text:'', children:[], collapsed:false}],
      };
      const s = show(graph, uuid().replaceAll('-', ''));
      if (!await recoverDraft(s, readDraft(s)) && state === s) startEdit(id);
      return state === s;
    }

    return {open, newMap, close, flush, persistDraft:({leaving} = {}) => persistDraft(state, leaving), isOpen:() => Boolean(state)};
  }

  global.Workbench.mindMap = {create, curve};
})(window);
