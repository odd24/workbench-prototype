(function (global) {
  'use strict';
  const model = global.Workbench.mindMapModel;
  const uuid = () => global.crypto.randomUUID();
  const colors = ['#3476ce', '#16816e', '#a35c20', '#8756c4', '#b84771', '#54762a'];
  const fills = ['#e2edff', '#dbf2eb', '#f9ead9', '#eee6fa', '#fae5ee', '#eaf1da'];
  const svg = name => document.createElementNS('http://www.w3.org/2000/svg', name);
  const path = id => '/mind-maps/' + encodeURIComponent(id);
  const request = (method, value) => ({method, body:JSON.stringify(value)});
  const curve = link => (link.x1 + link.x2) / 2;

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
          <button data-action="toolbar-child" title="添加子主题（Tab）" aria-keyshortcuts="Tab">＋ 子主题</button>
          <button data-action="toolbar-sibling" title="添加同级主题（Enter）" aria-keyshortcuts="Enter">＋ 同级主题</button>
        </div>
        <div class="mind-map-commands" role="group" aria-label="画布操作">
          <button data-action="undo" title="撤销（Ctrl/Cmd+Z）">撤销</button>
          <button data-action="redo" title="重做（Ctrl/Cmd+Shift+Z）">重做</button>
          <button data-action="layout" title="切换左右展开或向右展开"></button>
          <details><summary>更多</summary><div>
            <button data-action="history">历史</button><button data-action="png">导出 PNG</button>
            <button data-action="png-small">缩小导出 PNG</button><button data-action="json">导出 JSON</button>
          </div></details>
        </div>
      </header>
      <div class="mind-map-canvas" tabindex="0" aria-label="思维导图画布">
        <div class="mind-map-world"><svg aria-hidden="true"></svg><div data-role="nodes"></div></div>
        <div class="mind-map-zoom" role="group" aria-label="视图缩放">
          <button data-action="zoom-out" title="缩小" aria-label="缩小">−</button><button data-role="zoom" data-action="actual-size" title="恢复实际大小（100%）并居中选中主题" aria-label="当前缩放比例 100%，恢复实际大小">100%</button><button data-action="zoom-in" title="放大" aria-label="放大">＋</button>
          <button data-action="fit" title="适应画布">适应画布</button>
        </div>
      </div>`;
    const role = name => root.querySelector(`[data-role="${name}"]`);
    const action = name => root.querySelector(`[data-action="${name}"]`);
    const canvas = root.querySelector('.mind-map-canvas');
    const world = root.querySelector('.mind-map-world');
    const connections = world.querySelector('svg');
    const nodesHost = role('nodes');
    const measure = document.createElement('canvas').getContext('2d');
    let measuredFont;
    let state, selected, editor, geometry, drag, pan, preview;
    let openGeneration = 0;
    let commandFocus = true;
    const status = value => { role('status').textContent = value; };
    const portability = graph => {
      const {revision, expected_revision, ...portable} = graph;
      return portable;
    };
    const draftKey = s => `workbench-mind-map-draft:${s.space}:${s.graph.id || 'new'}`;

    function persistDraft(s = state) {
      if (!s || s.seq === s.saved && !editor) return;
      try {
        localStorage.setItem(draftKey(s), JSON.stringify({
          schema:1, graph:portability(s.graph), base:s.graph.revision,
          creationKey:s.creationKey, original:s.original, edit:s === state && editor ? {id:editor.id, add:editor.add, value:editor.input.value} : null,
        }));
      } catch { status('本地草稿保存失败，请导出 JSON'); }
    }

    function readDraft(s) {
      try {
        const draft = JSON.parse(localStorage.getItem(draftKey(s)) || 'null');
        return draft?.schema === 1 && draft.graph?.kind === 'mind_map' ? draft : null;
      } catch { return null; }
    }

    function clearDraft(s) {
      try { localStorage.removeItem(draftKey(s)); }
      catch { status('磁盘已保存，本地草稿未能清除'); }
    }

    function viewport() {
      const {x, y, zoom} = state.graph.viewport;
      world.style.transform = `translate(${x}px,${y}px) scale(${zoom})`;
      const output = role('zoom'), percentage = `${Math.round(zoom * 100)}%`;
      if (output.textContent !== percentage) {
        output.textContent = percentage;
        output.setAttribute('aria-label', `当前缩放比例 ${percentage}，恢复实际大小`);
      }
      positionTools();
    }

    function positionTools() {
      if (!state) return;
      const tools = nodesHost.querySelector('.mind-map-node-tools');
      if (!tools) return;
      const zoom = state.graph.viewport.zoom;
      const available = canvas.getBoundingClientRect();
      tools.classList.remove('above');
      tools.style.setProperty('--mind-tool-scale', 1 / zoom);
      tools.style.setProperty('--mind-tool-offset', '0px');
      const bounds = tools.getBoundingClientRect();
      const dx = Math.min(0, available.right - bounds.right - 4) + Math.max(0, available.left + 4 - bounds.left);
      const selectedBox = geometry.boxes.get(selected);
      const view = state.graph.viewport;
      const originX = available.left + view.x, originY = available.top + view.y;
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
      if (selectedBox && score(originY + (selectedBox.y - 5) * zoom - bounds.height) < score(bounds.top)) {
        tools.classList.add('above');
      }
      tools.style.setProperty('--mind-tool-offset', `${dx / zoom}px`);
    }

    function fit(mark = true) {
      const {minX, minY, maxX, maxY} = geometry;
      const zoom = Math.max(.2, Math.min(1, (canvas.clientWidth - 90) / (maxX - minX), (canvas.clientHeight - 105) / (maxY - minY)));
      state.graph.viewport = {zoom, x:canvas.clientWidth / 2 - (minX + maxX) * zoom / 2, y:canvas.clientHeight / 2 - (minY + maxY) * zoom / 2};
      viewport();
      if (mark && state.graph.title && !preview) changed();
    }

    function actualSize() {
      const box = geometry.boxes.get(selected) || geometry.boxes.get(state.graph.root_id);
      state.graph.viewport = {zoom:1, x:canvas.clientWidth / 2 - box.x - box.width / 2, y:canvas.clientHeight / 2 - box.y - box.height / 2};
      viewport();
      if (state.graph.title) changed();
    }

    function reveal() {
      const box = geometry.boxes.get(selected);
      if (!box) return;
      const view = state.graph.viewport;
      const x = view.x + (box.x + box.width / 2) * view.zoom, y = view.y + (box.y + box.height / 2) * view.zoom;
      if (x >= 32 && x <= canvas.clientWidth - 32 && y >= 25 && y <= canvas.clientHeight - 38) return;
      view.x += canvas.clientWidth / 2 - x;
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

    function styleNode(element, level, color = -1) {
      const style = model.appearance[level];
      element.classList.add(`mind-map-node-${level}`);
      const variables = {
        '--branch':`var(--mind-branch-${color}, ${colors[color] || '#273b68'})`,
        '--branch-fill':`var(--mind-branch-fill-${color}, ${fills[color] || 'transparent'})`,
        '--node-ink':level === 'root' ? 'var(--mind-root-ink, #fff)' : 'var(--mind-topic-ink, var(--mind-text, var(--text)))',
        '--node-font':style.font,
        '--node-line-height':`${style.lineHeight}px`,
        '--node-pad-x':`${style.padX}px`,
        '--node-pad-y':`${style.padY}px`,
        '--node-radius':`${style.radius}px`,
      };
      for (const [name, value] of Object.entries(variables)) element.style.setProperty(name, value);
    }

    function updateInsertTools(graph) {
      const canAdd = !preview && graph.nodes.length < 500;
      action('toolbar-child').disabled = !canAdd;
      action('toolbar-sibling').disabled = !canAdd || (editor?.id ?? selected) === graph.root_id;
    }

    function addControls(box, element, graph) {
      if (box.node.children.length) {
        const count = box.node.collapsed ? model.branch(model.byId(graph), box.node.id).length - 1 : 0;
        const text = box.node.collapsed ? `展开，含 ${count} 个隐藏主题` : '折叠分支';
        const fold = button(box.node.collapsed ? `＋${count}` : '−', 'fold', text);
        fold.className = 'mind-map-fold';
        fold.setAttribute('aria-label', text);
        fold.setAttribute('aria-expanded', String(!box.node.collapsed));
        element.append(fold);
      }
      if (box.node.id === selected) addTools(box, element, graph);
    }

    function addTools(box, element, graph) {
      const controls = document.createElement('div');
      controls.className = 'mind-map-node-tools';
      controls.append(button('＋ 子主题', 'child'), button('改名', 'rename', '编辑主题（双击、空格或 F2）'));
      const more = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '节点操作';
      more.append(summary, button('编辑主题', 'rename'), button('添加子主题', 'child'));
      if (box.node.id !== graph.root_id) {
        const handle = button('拖动', 'drag', '拖动整枝');
        more.append(button('添加同级主题', 'sibling'), button('上移', 'up'), button('下移', 'down'), button('选择新父主题', 'parent'), button('删除分支', 'delete'));
        controls.append(button('＋ 同级', 'sibling'), handle);
      }
      more.addEventListener('toggle', positionTools);
      controls.append(more);
      element.append(controls);
    }

    function render({anchor, focus = false} = {}) {
      const graph = preview || state.graph;
      const before = anchor && geometry?.boxes.get(anchor);
      geometry = model.layout(graph, (text, font) => {
        if (measuredFont !== font) {
          measure.font = font;
          measuredFont = font;
        }
        return measure.measureText(text).width;
      });
      const after = anchor && geometry.boxes.get(anchor);
      if (before && after) {
        const view = state.graph.viewport;
        view.x += (before.x + before.width / 2 - after.x - after.width / 2) * view.zoom;
        view.y += (before.y + before.height / 2 - after.y - after.height / 2) * view.zoom;
      }
      connections.replaceChildren(...geometry.links.map(link => {
        const line = svg('path'), middle = curve(link);
        line.setAttribute('d', `M${link.x1} ${link.y1} C${middle} ${link.y1},${middle} ${link.y2},${link.x2} ${link.y2}`);
        line.style.stroke = `var(--mind-branch-${link.color}, ${colors[link.color]})`;
        line.style.strokeWidth = 'var(--mind-link-width, 2)';
        return line;
      }));
      const existing = new Map([...nodesHost.children].map(node => [node.dataset.node, node]));
      const elements = [];
      for (const box of geometry.boxes.values()) {
        const node = existing.get(box.node.id) || document.createElement('div');
        node.className = 'mind-map-node';
        node.dataset.node = box.node.id;
        node.classList.toggle('selected', !preview && box.node.id === selected);
        node.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px`;
        styleNode(node, box.level, box.color);
        if (editor?.id === box.node.id && !preview) {
          if (node.firstElementChild !== editor.input) node.replaceChildren(editor.input);
        } else {
          const label = node.querySelector('.mind-map-label') || button('', 'select');
          const text = box.lines.join('\n');
          if (label.textContent !== text) label.textContent = text;
          label.title = `${box.node.text}\n双击或按空格编辑`;
          label.className = 'mind-map-label';
          label.tabIndex = !preview && box.node.id === selected ? 0 : -1;
          label.disabled = Boolean(preview);
          for (const child of [...node.children]) {
            if (child !== label) child.remove();
          }
          if (!label.parentElement) node.append(label);
          if (!preview) addControls(box, node, graph);
        }
        elements.push(node);
      }
      if (editor?.add) elements.push(editor.input);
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
      action('layout').textContent = graph.layout === 'balanced' ? '左右展开' : '向右展开';
      action('layout').disabled = !graph.title || Boolean(preview);
      action('undo').disabled = !state.undo.length || Boolean(preview);
      action('redo').disabled = !state.redo.length || Boolean(preview);
      action('history').disabled = !graph.id || Boolean(preview);
      updateInsertTools(graph);
      if (focus) focusSelected();
    }

    function focusSelected() {
      if (editor) editor.input.focus({preventScroll:true});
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
      if (!s.conflict && !s.restoring && s.graph.title) s.timer = setTimeout(save, s.graph.id ? 650 : 0);
    }

    function mutation(update, next = selected, dropAnchor = null) {
      const previous = model.copy(state.graph);
      const selection = selected;
      if (update() === false || JSON.stringify(previous) === JSON.stringify(state.graph)) return;
      if (previous.title) state.undo.push({graph:previous, selected:selection});
      state.redo = [];
      selected = next;
      render({anchor:dropAnchor || selection, focus:true});
      if (!dropAnchor) reveal();
      changed();
    }

    function undo(redo = false) {
      if (editor) return;
      const from = redo ? state.redo : state.undo, to = redo ? state.undo : state.redo;
      const entry = from.at(-1);
      if (!entry?.graph.title) return;
      from.pop();
      to.push({graph:model.copy(state.graph), selected});
      const {id, created, updated, revision, viewport:currentView} = state.graph;
      state.graph = {...entry.graph, id, created, updated, revision, viewport:currentView};
      selected = entry.selected;
      render({focus:true});
      reveal();
      changed();
    }

    function startEdit(id, add = null, value) {
      const input = document.createElement('textarea');
      input.rows = 1;
      input.className = 'mind-map-input';
      input.setAttribute('aria-label', id === state.graph.root_id ? '中心主题' : '主题文字');
      input.placeholder = id === state.graph.root_id ? '输入中心主题' : '输入主题';
      input.value = value ?? model.byId(state.graph).get(id)?.text ?? '';
      editor = {
        id, add, input, composing:false, composingKeys:new Set(), observedCandidate:false,
        unknownCandidateUntil:0, spaceCandidate:false, confirmAfterSpace:false,
      };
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
        persistDraft();
      });
      input.addEventListener('input', event => {
        if (editor?.input === input && !editor.composing && !event.isComposing &&
            !['insertCompositionText', 'insertFromComposition'].includes(event.inputType)) {
          editor.confirmAfterSpace = false;
        }
        resizeInput(input);
        persistDraft();
      });
      render({focus:true});
      if (add) positionAddition(input, add);
      resizeInput(input);
      input.select();
    }

    function resizeInput(input) {
      const bounds = getComputedStyle(input);
      const border = parseFloat(bounds.borderTopWidth) + parseFloat(bounds.borderBottomWidth);
      const line = parseFloat(bounds.lineHeight) || 22;
      input.style.height = '0px';
      input.style.height = `${Math.max(30, line, input.scrollHeight + border)}px`;
    }

    function positionAddition(input, {parentId, after}) {
      const target = geometry.boxes.get(after || parentId);
      if (!target) return;
      const graph = state.graph, nodes = model.byId(graph);
      const level = parentId === graph.root_id ? 'branch' : 'topic';
      const side = level === 'branch' ? graph.layout === 'right' ? 'right' : model.sideFor(nodes, nodes.get(graph.root_id)) : target.side;
      const left = side === 'left';
      const width = level === 'branch' ? 184 : 158;
      const siblings = nodes.get(parentId).children;
      const color = level === 'branch' ? (after ? siblings.indexOf(after) + 1 : siblings.length) % colors.length : target.color;
      const onSameSide = after && side === target.side;
      const anchor = onSameSide ? target : geometry.boxes.get(parentId);
      input.classList.add('mind-map-addition');
      styleNode(input, level, color);
      const view = state.graph.viewport;
      const x = onSameSide ? target.x : left ? anchor.x - width - 48 : anchor.x + anchor.width + 48;
      const y = anchor.y + (onSameSide ? anchor.height + 12 : 0);
      input.style.left = x + 'px';
      input.style.top = y + 'px';
      input.style.width = width + 'px';
      if (view.x + x * view.zoom < 0 || view.x + (x + width) * view.zoom > canvas.clientWidth || view.y + (y + 40) * view.zoom > canvas.clientHeight) {
        view.x = canvas.clientWidth / 2 - (x + width / 2) * view.zoom;
        view.y = canvas.clientHeight / 2 - (y + 20) * view.zoom;
        viewport();
      }
    }

    function commitEdit() {
      if (!editor) return true;
      const {id, add, input, composing} = editor;
      if (composing) return false;
      const text = input.value.trim();
      const limit = id === state.graph.root_id ? 120 : 500;
      if (!text || [...text].length > limit) {
        status(text ? `主题文字最多 ${limit} 个字符` : '请输入主题文字，或按 Esc 取消');
        input.focus();
        return false;
      }
      editor = null;
      const graph = state.graph, nodes = model.byId(graph);
      if (!add && nodes.get(id).text === text) {
        render({focus:true});
        if (state.seq === state.saved) clearDraft(state); else persistDraft();
        return true;
      }
      mutation(() => {
        if (add) {
          const parent = nodes.get(add.parentId);
          const node = {id, text, children:[], collapsed:false};
          if (parent.id === graph.root_id) node.side = model.sideFor(nodes, parent);
          parent.children.splice(add.after ? parent.children.indexOf(add.after) + 1 : parent.children.length, 0, id);
          parent.collapsed = false;
          graph.nodes.push(node);
        } else {
          nodes.get(id).text = text;
          if (id === graph.root_id) graph.title = text;
        }
      }, id);
      return true;
    }

    function cancelEdit() {
      const blankRoot = !state.graph.title;
      editor = null;
      if (state.seq === state.saved) clearDraft(state); else persistDraft();
      if (blankRoot) return back();
      render({focus:true});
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

    function select(id, revealNode = false) {
      if (!geometry.boxes.has(id)) return;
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
        addTools(geometry.boxes.get(id), element, state.graph);
      }
      focusSelected();
      updateInsertTools(state.graph);
      if (revealNode) reveal();
      positionTools();
    }

    function fold(id) {
      const graph = state.graph, nodes = model.byId(graph), node = nodes.get(id);
      if (!node?.children.length) return;
      const descendants = model.branch(nodes, id).slice(1);
      mutation(() => { node.collapsed = !node.collapsed; }, descendants.includes(selected) ? id : selected);
    }

    async function remove() {
      const s = state, id = selected;
      const nodes = model.byId(s.graph), parent = nodes.get(model.parents(s.graph).get(id));
      if (!parent) return status('中心主题不能删除');
      const ids = model.branch(nodes, id);
      const seq = s.seq;
      if (ids.length > 1 && !await confirmDialog({title:'删除分支？', message:`将删除「${nodes.get(id).text}」分支的 ${ids.length} 个主题。`, danger:true})) return;
      if (state !== s || seq !== s.seq || editor) return;
      const index = parent.children.indexOf(id);
      const next = parent.children[index + 1] || parent.children[index - 1] || parent.id;
      const deleted = new Set(ids);
      mutation(() => {
        parent.children.splice(index, 1);
        s.graph.nodes = s.graph.nodes.filter(node => !deleted.has(node.id));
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
      s.conflict = true;
      persistDraft(s);
      status('磁盘版本已变化，当前输入已保留');
      action('conflict').hidden = false;
    }

    async function createOriginal(s, outgoing) {
      try {
        return await api('/mind-maps', request('POST', {...outgoing, creation_key:s.creationKey}));
      } catch (error) {
        try {
          const found = await api(path('MMAP-' + s.creationKey));
          if (found.root_id === outgoing.root_id) return found;
        } catch {}
        throw error;
      }
    }

    function sameTree(left, right) {
      const fields = graph => JSON.stringify([
        graph.title, graph.project_id, graph.category, graph.layout, graph.root_id,
        graph.viewport.x, graph.viewport.y, graph.viewport.zoom,
        graph.nodes.map(node => [node.id, node.text, node.children, node.collapsed, node.side]).sort((a, b) => a[0].localeCompare(b[0])),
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

    async function save() {
      const s = state;
      if (!s || s.conflict || s.restoring) return false;
      if (s.pending) return s.pending;
      if (s.seq === s.saved || !s.graph.title) return true;
      clearTimeout(s.timer);
      action('retry').hidden = true;
      const outgoing = portability(model.copy(s.graph)), seq = s.seq;
      if (!outgoing.id && !s.original) {
        s.original = outgoing;
        persistDraft();
      }
      const originalKey = draftKey(s);
      status('正在保存…');
      s.pending = (async () => {
        try {
          const saved = outgoing.id ? await saveExisting(outgoing, s.graph.revision) : await createOriginal(s, outgoing);
          if (state !== s) return false;
          const {id, revision, created, updated} = saved;
          Object.assign(s.graph, {id, revision, created, updated});
          const unchanged = outgoing.id || sameTree(outgoing, saved);
          if (unchanged) s.saved = seq;
          else if (!sameTree(s.original, saved)) {
            persistDraft(s);
            try { localStorage.removeItem(originalKey); } catch {}
            conflict(s);
            return false;
          }
          if (originalKey !== draftKey(s)) {
            if (s.seq > s.saved || editor) persistDraft(s);
            try { localStorage.removeItem(originalKey); } catch {}
          }
          if (s.seq > s.saved || editor) persistDraft(s); else clearDraft(s);
          status(s.seq > s.saved ? '有未保存修改' : '已自动保存');
          action('history').disabled = false;
          if (s.seq > s.saved) s.timer = setTimeout(save, 80);
          onSaved?.(saved);
          return true;
        } catch (error) {
          if (state === s) {
            if (error.status === 409 && outgoing.id) conflict(s);
            else {
              status('保存失败：' + error.message);
              action('retry').hidden = false;
              persistDraft(s);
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
        if (!await save()) return false;
        clearTimeout(s.timer);
      }
      return true;
    }

    async function close() {
      discardEmptyAddition();
      if (!await flush()) return false;
      openGeneration += 1;
      endDrag();
      state = null;
      editor = null;
      geometry = null;
      pan = null;
      root.hidden = true;
      return true;
    }

    async function back() {
      if (!state?.graph.title && editor) {
        if (editor.input.value.trim() && !commitEdit()) return;
        if (!state.graph.title) cancelEdit();
        else if (await close()) onClose?.({refresh:true});
        return;
      }
      if (await close()) onClose?.({refresh:true});
    }

    async function resolve() {
      const s = state;
      if (!s.graph.id || s.pending) return;
      const choice = await promptDialog({title:'处理思维导图版本冲突', message:'可先导出当前 JSON，或继续编辑。', input:{label:'选择处理方式', readOnly:true, choices:[
        {value:'disk', label:'读取磁盘版（可用撤销恢复当前树）'},
        {value:'local', label:'以当前树保存到最新磁盘版本'},
        {value:'edit', label:'继续编辑'},
      ]}});
      if (state !== s || !['disk', 'local'].includes(choice)) return;
      try {
        const disk = await api(path(s.graph.id));
        if (state !== s) return;
        if (choice === 'local' && !await confirmDialog({title:'保存当前树到磁盘？', message:`将替换「${disk.title}」。确认期间发生新修改时会再次提示冲突。`, danger:true})) return;
        if (state !== s) return;
        s.conflict = false;
        action('conflict').hidden = true;
        if (choice === 'disk') {
          s.undo.push({graph:model.copy(s.graph), selected});
          s.redo = [];
          editor = null;
          s.graph = disk;
          s.saved = s.seq;
          selected = disk.root_id;
          render({focus:true});
          clearDraft(s);
          status('已读取磁盘版');
        } else {
          s.graph.revision = disk.revision;
          if (s.seq === s.saved) s.seq += 1;
          if (commitEdit()) await save();
        }
      } catch (error) { status('处理冲突失败：' + error.message); }
    }

    async function history() {
      const s = state;
      if (!s.graph.id || !await flush() || state !== s) return;
      const base = s.graph.revision, seq = s.seq, historyPath = path(s.graph.id) + '/history';
      try {
        const versions = await api(historyPath);
        const choices = versions.filter(item => item.available !== false).map(item => ({value:item.version, label:`${item.version} · ${item.title}`}));
        if (!choices.length) return status('没有可恢复的历史版本');
        const version = await promptDialog({title:'思维导图历史', input:{label:'选择历史版本', readOnly:true, choices}});
        if (!version || state !== s || seq !== s.seq) return;
        const targetPath = historyPath + '/' + encodeURIComponent(version);
        const snapshot = await api(targetPath);
        if (state !== s || seq !== s.seq || editor) return;
        const savedView = model.copy(s.graph.viewport);
        preview = snapshot;
        render();
        fit(false);
        let accepted;
        try {
          accepted = await confirmDialog({title:`恢复「${snapshot.title}」？`, message:`当前画布显示历史预览，共 ${snapshot.nodes.length} 个主题。恢复前的磁盘版本将进入历史。`, confirmText:'恢复此版本'});
        } finally {
          preview = null;
          s.graph.viewport = savedView;
          render();
        }
        if (!accepted || state !== s || seq !== s.seq) return;
        s.restoring = true;
        const restored = await api(targetPath + '/restore', request('POST', {expected_revision:base}));
        if (state !== s) return;
        if (s.seq !== seq || editor) {
          s.graph.revision = restored.revision;
          if (s.seq === seq) s.seq += 1;
          persistDraft(s);
          return;
        }
        s.undo.push({graph:model.copy(s.graph), selected});
        s.redo = [];
        s.graph = restored;
        selected = restored.root_id;
        render({focus:true});
        status('已恢复历史');
        onSaved?.(restored);
      } catch (error) {
        if (error.status === 409 && state === s) conflict(s);
        else status('历史操作失败：' + error.message);
      } finally {
        s.restoring = false;
        if (state === s && !s.conflict && s.seq > s.saved) s.timer = setTimeout(save, 80);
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
      const {minX, minY, maxX, maxY, links, boxes} = geometry;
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
      ctx.lineCap = 'round';
      ctx.lineWidth = Number(token('--mind-link-width', 2));
      for (const link of links) {
        const middle = curve(link);
        ctx.strokeStyle = token(`--mind-branch-${link.color}`, colors[link.color]);
        ctx.beginPath();
        ctx.moveTo(link.x1, link.y1);
        ctx.bezierCurveTo(middle, link.y1, middle, link.y2, link.x2, link.y2);
        ctx.stroke();
      }
      ctx.textBaseline = 'middle';
      for (const box of boxes.values()) {
        const {x, y, width:nodeWidth, height:nodeHeight, level, color, style} = box;
        if (level === 'topic') {
          ctx.fillStyle = token(`--mind-branch-${color}`, colors[color]);
          ctx.fillRect(x, y + nodeHeight - ctx.lineWidth, nodeWidth, ctx.lineWidth);
        } else {
          ctx.fillStyle = level === 'root' ? token('--mind-root-fill', '#273b68') : token(`--mind-branch-fill-${color}`, fills[color]);
          ctx.beginPath();
          ctx.roundRect(x, y, nodeWidth, nodeHeight, style.radius);
          ctx.fill();
        }
        ctx.font = style.font;
        ctx.textAlign = style.align;
        ctx.fillStyle = level === 'root' ? token('--mind-root-ink', '#fff') : token('--mind-topic-ink', theme.color);
        const textX = x + (style.align === 'center' ? nodeWidth / 2 : style.padX);
        box.lines.forEach((line, index) => ctx.fillText(line, textX, y + style.padY + (index + .5) * style.lineHeight));
      }
      const s = state;
      bitmap.toBlob(blob => {
        if (state !== s) return;
        if (blob) download(blob, '.png', title); else status('PNG 生成失败，请缩小导出');
      }, 'image/png');
    }

    function zoom(delta, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
      const view = state.graph.viewport;
      const next = Math.max(.2, Math.min(3, view.zoom * delta));
      view.x = x - (x - view.x) * next / view.zoom;
      view.y = y - (y - view.y) * next / view.zoom;
      view.zoom = next;
      viewport();
      if (state.graph.title && !preview) changed();
    }

    function themeEntryKey(event) {
      if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Tab') return event.code;
      if (event.key === 'Enter' || event.key === 'Tab') return event.key;
      return null;
    }

    function isCandidateDigit(event) {
      return /^[0-9]$/.test(event.key) || /^(Digit|Numpad)[0-9]$/.test(event.code);
    }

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
        if (key === 'Tab' && !event.shiftKey || key === 'Enter' || key === 'Escape') {
          event.preventDefault();
          if (key === 'Escape') cancelEdit();
          else if (key === 'Enter' && mod) commitEdit();
          else add(key === 'Tab');
        }
        return;
      }
      if (editor || event.isComposing || event.keyCode === 229 || !commandFocus ||
          event.target !== canvas && !event.target.matches('.mind-map-label')) return;
      if (key === 'Escape') {
        event.preventDefault();
        commandFocus = false;
        canvas.focus();
        return;
      }
      if (event.shiftKey && key === 'Tab') return;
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
      if (mod || !['Tab', 'Enter', 'Delete', 'F2', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
      event.preventDefault();
      if (key === 'Tab' || key === 'Enter') return add(key === 'Tab');
      if (key === 'F2' || key === ' ') return startEdit(selected);
      if (key === 'Delete') return remove();
      const graph = state.graph, nodes = model.byId(graph);
      const node = nodes.get(selected), parentId = model.parents(graph).get(selected);
      const siblings = nodes.get(parentId)?.children || [];
      if (key === 'ArrowRight') {
        if (node.children.length) {
          if (node.collapsed) fold(node.id);
          select(node.children[0], true);
        }
        return;
      }
      const destination = key === 'ArrowLeft' ? parentId : siblings[siblings.indexOf(selected) + (key === 'ArrowDown' ? 1 : -1)];
      if (destination) select(destination, true);
    }

    root.addEventListener('click', event => {
      if (!state || preview) return;
      const name = event.target.closest('[data-action]')?.dataset.action;
      const node = event.target.closest('[data-node]')?.dataset.node;
      if (editor && event.target === editor.input) return;
      const menu = nodesHost.querySelector('.mind-map-node-tools details[open]');
      if (menu && !menu.contains(event.target)) menu.open = false;
      if (name === 'back') return back();
      if (name === 'conflict') return resolve();
      if (!finishPointerEdit()) return;
      if (name === 'select') {
        if (node === selected && commandFocus) return;
        return select(node);
      }
      if (name === 'fold') return fold(node);
      if (name === 'rename') return startEdit(node);
      if (name === 'child' || name === 'sibling' || name === 'toolbar-child' || name === 'toolbar-sibling') return add(name.endsWith('child'));
      if (name === 'undo' || name === 'redo') return undo(name === 'redo');
      if (name === 'up' || name === 'down') return reorder(name === 'up' ? -1 : 1);
      if (name === 'parent') return chooseParent();
      if (name === 'delete') return remove();
      if (name === 'retry') return save();
      if (name === 'history') return history();
      if (name === 'layout') return mutation(() => { state.graph.layout = state.graph.layout === 'balanced' ? 'right' : 'balanced'; });
      if (name === 'fit') return fit();
      if (name === 'actual-size') return actualSize();
      if (name === 'zoom-out' || name === 'zoom-in') return zoom(name === 'zoom-in' ? 1.2 : 1 / 1.2);
      if (['png', 'png-small', 'json'].includes(name)) exportMap(name !== 'json', name === 'png-small');
    });

    canvas.addEventListener('dblclick', event => {
      const id = event.target.closest('.mind-map-label')?.closest('[data-node]')?.dataset.node;
      if (id && !preview && finishPointerEdit()) startEdit(id);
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
      if (drag && event.key === 'Escape') {
        event.preventDefault();
        endDrag();
        return;
      }
      const menu = event.target.closest('.mind-map-node-tools details[open]');
      if (menu && event.key === 'Escape') {
        event.preventDefault();
        menu.open = false;
        focusSelected();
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
    global.addEventListener('pointerdown', () => {
      if (!editor) return;
      editor.observedCandidate = true;
      editor.unknownCandidateUntil = 0;
      editor.confirmAfterSpace = false;
    }, true);
    global.addEventListener('blur', () => {
      editor?.composingKeys.clear();
      if (editor) editor.unknownCandidateUntil = 0;
      endDrag();
    });
    canvas.addEventListener('wheel', event => {
      if (!state || event.target === editor?.input) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoom(event.deltaY > 0 ? .9 : 1.1, event.clientX - rect.left, event.clientY - rect.top);
    }, {passive:false});

    function endDrag() {
      if (!drag) return;
      drag.element?.classList.remove('drop-child', 'drop-before', 'drop-after');
      drag.marker?.remove();
      canvas.classList.remove('is-dragging');
      drag = null;
    }

    canvas.addEventListener('pointerdown', event => {
      if (!state || event.button !== 0 || drag || pan || event.target.closest('.mind-map-zoom')) return;
      const grip = event.target.closest('.mind-map-label, [data-action="drag"]');
      const id = grip?.closest('[data-node]')?.dataset.node;
      if (id && !preview && id !== state.graph.root_id) {
        drag = {id, pointer:event.pointerId, initialX:event.clientX, initialY:event.clientY};
        return;
      }
      if (event.target.closest('[data-node],button,textarea,details') || !finishPointerEdit()) return;
      commandFocus = false;
      canvas.focus({preventScroll:true});
      const {x, y} = state.graph.viewport;
      pan = {pointer:event.pointerId, x, y, initialX:event.clientX, initialY:event.clientY};
      canvas.setPointerCapture(event.pointerId);
    });

    canvas.addEventListener('pointermove', event => {
      if (pan?.pointer === event.pointerId) {
        const view = state.graph.viewport;
        view.x = pan.x + event.clientX - pan.initialX;
        view.y = pan.y + event.clientY - pan.initialY;
        viewport();
      }
    });

    global.addEventListener('pointermove', event => {
      if (drag?.pointer !== event.pointerId) return;
      if (!(event.buttons & 1)) return endDrag();
      if (!drag.excluded) {
        if (Math.hypot(event.clientX - drag.initialX, event.clientY - drag.initialY) < 5) return;
        if (!finishPointerEdit()) return endDrag();
        select(drag.id);
        drag.nodes = model.byId(state.graph);
        drag.parents = model.parents(state.graph);
        drag.excluded = new Set(model.branch(drag.nodes, drag.id));
        drag.marker = document.createElement('div');
        drag.marker.className = 'mind-map-drag-preview';
        drag.marker.textContent = drag.nodes.get(drag.id).text;
        drag.marker.setAttribute('aria-hidden', 'true');
        root.append(drag.marker);
        canvas.classList.add('is-dragging');
      }
      drag.marker.style.left = `${event.clientX + 12}px`;
      drag.marker.style.top = `${event.clientY + 12}px`;
      drag.element?.classList.remove('drop-child', 'drop-before', 'drop-after');
      drag.element = null;
      drag.target = null;
      const element = document.elementsFromPoint(event.clientX, event.clientY)
        .find(candidate => candidate.matches('.mind-map-label'))?.closest('.mind-map-node');
      if (!element || !nodesHost.contains(element)) return;
      const target = element.dataset.node, graph = state.graph, nodes = drag.nodes;
      if (drag.excluded.has(target)) return;
      const bounds = element.getBoundingClientRect();
      const portion = (event.clientY - bounds.top) / bounds.height;
      const parentId = drag.parents.get(target);
      let cue = 'drop-child';
      if (parentId && (portion < .23 || portion > .77)) {
        const siblings = nodes.get(parentId).children.filter(id => id !== drag.id);
        const before = siblings[siblings.indexOf(target) + (portion > .77 ? 1 : 0)];
        const side = parentId === graph.root_id && graph.layout === 'balanced' ? nodes.get(target).side : undefined;
        drag.target = {parentId, before, side, anchor:target};
        cue = portion > .77 ? 'drop-after' : 'drop-before';
      } else {
        const side = target === graph.root_id && graph.layout === 'balanced' ? (event.clientX < bounds.left + bounds.width / 2 ? 'left' : 'right') : undefined;
        drag.target = {parentId:target, side, anchor:target};
      }
      drag.element = element;
      element.classList.add(cue);
    });

    global.addEventListener('pointerup', event => {
      if (drag?.pointer === event.pointerId) {
        const {id, target} = drag;
        endDrag();
        if (target) relocate(id, target.parentId, target.before, target.side, target.anchor);
      }
    });

    canvas.addEventListener('pointerup', event => {
      if (pan?.pointer === event.pointerId) {
        const {x, y} = state.graph.viewport;
        const moved = x !== pan.x || y !== pan.y;
        pan = null;
        if (moved && state.graph.title && !preview) changed();
      }
    });
    function cancelPan(event) {
      if (pan?.pointer === event.pointerId) {
        Object.assign(state.graph.viewport, {x:pan.x, y:pan.y});
        pan = null;
        viewport();
      }
    }
    canvas.addEventListener('pointercancel', cancelPan);
    global.addEventListener('pointercancel', event => {
      if (drag?.pointer === event.pointerId) endDrag();
    });
    canvas.addEventListener('pointerleave', event => {
      if (drag?.pointer === event.pointerId && !drag.marker) endDrag();
    });
    canvas.addEventListener('lostpointercapture', event => {
      if (event.target === canvas) cancelPan(event);
    });
    global.addEventListener('lostpointercapture', event => {
      if (drag?.pointer === event.pointerId) endDrag();
    });
    new ResizeObserver(positionTools).observe(canvas);

    function show(graph, creationKey) {
      state = {graph, creationKey, space:spaceKey(), undo:[], redo:[], seq:0, saved:0};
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

    async function recoverDraft(s, draft) {
      if (!draft || draft.graph.id !== s.graph.id || draft.graph.root_id !== s.graph.root_id && s.graph.id) return false;
      const stale = Boolean(s.graph.id && draft.base !== s.graph.revision);
      const accepted = await confirmDialog({title:'恢复思维导图草稿？', message:stale ? '磁盘版本已变化。草稿恢复到画布后，可选择如何处理冲突。' : '本地有尚未保存的主题或画布修改。', confirmText:'恢复草稿'});
      if (state !== s) return false;
      if (!accepted) {
        clearDraft(s);
        return false;
      }
      const disk = s.graph;
      s.graph = {...draft.graph, revision:disk.revision};
      s.creationKey = draft.creationKey;
      s.original = draft.original;
      selected = s.graph.root_id;
      render({focus:true});
      if (draft.edit) startEdit(draft.edit.id, draft.edit.add, draft.edit.value);
      if (stale) conflict(s);
      changed();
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

    return {open, newMap, close, flush, persistDraft, isOpen:() => Boolean(state)};
  }

  global.Workbench.mindMap = {create};
})(window);
