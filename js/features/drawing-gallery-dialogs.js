(function (global) {
  'use strict';
  const label = kind => kind === 'mind' ? '思维导图' : '概念图';

  function create({dom, api, dialogs, categoryCommand, read, reload, open, report}) {
    const {$, escapeHtml:esc} = dom;
    const dialog = $('#drawingDialog'), manager = $('#drawingCategories');
    const kind = $('#drawingKind'), project = $('#drawingProject'), folder = $('#drawingCategory');
    const manageKind = $('#drawingManageKind'), rows = $('#drawingFolders');
    const submit = $('#drawingCreate'), add = $('#drawingAddCategory'), help = $('#drawingTargetHelp');
    let busy = false, dragging = '', pendingTitle = '';
    const option = (value, name, chosen) => `<option value="${esc(value)}"${chosen ? ' selected' : ''}>${esc(name)}</option>`;

    function targetFields(owner, category) {
      const {data} = read();
      const missing = owner && !data.owners.has(owner);
      const choices = data.projects.filter(p => !p.missing || p.id === owner);
      project.innerHTML = (missing ? option(owner, '项目不可用 · ' + owner, true) : '') +
        choices.map(p => option(p.id || '', p.label, (p.id || '') === owner)).join('');
      const names = data.folders[kind.value];
      folder.innerHTML = (names.includes(category) ? '' : option(category, category + ' · 此类型无此分类', true)) +
        names.map(name => option(name, name, category === name)).join('');
      validate();
    }

    function validate() {
      const {data} = read();
      const owner = data.owners.get(project.value || null);
      let error = '';
      if (!owner || owner.missing) error = '原项目不可用，请选择其他项目或未绑定项目。';
      else if (kind.value === 'concept' && [...project.value].length > 80) error = '项目编号超过 80 个字符，概念图无法保留原编号，请重新选择。';
      else if (!data.folders[kind.value].includes(folder.value)) error = '此类型没有所选分类，请选择已有分类或单独新建。';
      add.disabled = busy || !kind.value;
      submit.disabled = add.disabled || Boolean(error);
      help.textContent = error || (kind.value === 'mind' ? '在画布输入中心主题，即可创建思维导图。' :
        kind.value === 'concept' ? '下一步填写概念图标题。' : '请选择要绘制的图类型。');
    }

    function newDrawing(type, name) {
      pendingTitle = '';
      const {state} = read();
      kind.value = type || state.kind;
      targetFields(state.project || '', name || state.category || '未分类');
      dialog.showModal();
    }

    function renderFolders() {
      const {data} = read(), type = manageKind.value;
      const names = data.folders[type], mind = type === 'mind';
      const counts = new Map();
      for (const item of data.items) {
        if (item.kind === type) counts.set(item.category, (counts.get(item.category) || 0) + 1);
      }
      $('#drawingFolderAction').innerHTML = `<button type="button" class="secondary-button" ${mind ? 'data-action="create"' : 'id="newConceptMapCategory"'}>＋ 新建分类</button>`;
      rows.innerHTML = names.map((name,i) => {
        const fixed = name === '未分类', value = esc(name);
        const arrows = mind || fixed ? '' : `<button type="button" data-shift="-1" aria-label="上移${value}" ${i ? '' : 'disabled'}>↑</button>
          <button type="button" data-shift="1" aria-label="下移${value}" ${i < names.length-2 ? '' : 'disabled'}>↓</button>`;
        return `<div data-folder="${value}" ${mind ? 'data-group' : 'data-concept-map-category'}="${value}" draggable="${!mind && !fixed}">
          <strong>${value}</strong><span>${counts.get(name) || 0} 张</span>
          <div>${arrows}<button type="button" data-gallery-row-new="${value}">在此新建图</button>
          ${fixed ? '' : '<button type="button" data-action="rename">重命名</button><button type="button" class="danger" data-action="delete">删除</button>'}</div></div>`;
      }).join('');
    }

    function manage() {
      manageKind.value = read().state.kind || 'mind';
      renderFolders();
      manager.showModal();
    }

    // Confirm the typed directory operation independently of the new drawing.
    async function change(type, operation, original, move) {
      const before = read(), {data, state} = before;
      const current = () => read().active && read().data === data;
      const title = label(type) + '分类';
      let name = original, next;
      if (operation === 'create' || operation === 'rename') {
        const entry = (await dialogs.prompt({title:(original ? '重命名' : '新建') + title,
          message:'适用于所有项目中的' + label(type), input:{label:'分类名称', value:original || ''}}))?.trim();
        if (!entry || entry === original || !current()) return;
        if (data.folders[type].includes(entry)) throw new Error('该类型下已有此分类');
        if (original) next = entry;
        else name = entry;
      } else if (operation === 'delete' && type === 'mind') {
        if (!await dialogs.confirm({title:'删除' + title, message:`所有项目和独立导图中「${name}」的成员将移入未分类。`,
          danger:true, confirmText:'删除分类'}) || !current()) return;
      }
      const result = type === 'mind'
        ? await global.Workbench.mindMapLibrary.changeCategory(api, operation, name, next, current)
        : await categoryCommand(operation, {family:'concept_map_category', name, ...(next ? {new_name:next} : {}), ...move});
      if (!result || !current()) return;
      if (!await reload()) return;
      const after = read().data;
      if (state.category === original && (operation === 'delete' || operation === 'rename')) {
        if (after.folders[state.kind].includes(original)) {
          dialogs.notify(title + '已变更', '另一类型仍有同名分类，保留当前筛选');
        } else {
          state.category = next || '';
          if (!next) dialogs.notify('分类已删除', '原成员已转入未分类');
          read().render();
        }
      }
      if (manager.open) renderFolders();
      if (dialog.open) targetFields(project.value, name);
    }

    async function run(task) {
      if (busy) return;
      const {session} = read();
      busy = true;
      const surface = manager.open ? manager : dialog;
      surface.inert = true;
      try {
        await task();
      } catch (error) {
        if (read().session !== session || !read().active) return;
        const owner = project.value, category = folder.value;
        const message = error.message;
        if (await reload()) {
          if (manager.open) renderFolders();
          if (dialog.open) targetFields(owner, category);
        }
        if (read().session !== session) return;
        if (dialog.open) help.textContent = message;
        report('图库操作未完成', message);
      } finally {
        busy = false;
        surface.inert = false;
        if (dialog.open) {
          submit.disabled = false;
          validate();
        }
      }
    }

    dialog.addEventListener('click', event => {
      if (event.target.closest('[data-cancel-drawing]')) dialog.close();
      if (event.target.closest('#drawingAddCategory')) run(() => change(kind.value, 'create'));
    });
    kind.onchange = () => targetFields(project.value, folder.value);
    project.onchange = folder.onchange = validate;
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      if (submit.disabled) return;
      run(async () => {
        const type = kind.value, target = {category:folder.value, project_id:project.value || null};
        if (type === 'mind') {
          dialog.close();
          await open(type, null, target);
          return;
        }
        const snapshot = read();
        const title = (await dialogs.prompt({title:'新建概念图', message:'先写下这次思考的主题。', confirmText:'创建并开始',
          input:{label:'概念图标题', value:pendingTitle, placeholder:'例如：新产品增长路径'}}))?.trim();
        if (!title || !dialog.open || !read().active || read().data !== snapshot.data) return;
        pendingTitle = title;
        let item;
        try {
          item = await api('/concept-maps', {method:'POST', body:JSON.stringify({...target, title, focus_question:'', require_existing_category:true})});
        } catch (error) {
          if (!error.status || error.status >= 500) {
            dialog.close();
            throw new Error('创建结果不确定，请先核对图库，避免重复创建。');
          }
          throw error;
        }
        if (!read().active || read().session !== snapshot.session) return;
        dialog.close();
        await open(type, item.id, target);
      });
    };
    manageKind.onchange = renderFolders;
    manager.addEventListener('click', event => {
      const button = event.target.closest('button[type=button]');
      if (!button || busy) return;
      const type = manageKind.value, name = button.closest('[data-folder]')?.dataset.folder;
      if (button.hasAttribute('data-gallery-row-new')) {
        manager.close();
        newDrawing(type, name);
      } else if (button.dataset.shift) {
        const names = read().data.folders[type], shift = Number(button.dataset.shift);
        run(() => change(type, 'reorder', name, {anchor:names[names.indexOf(name)+shift], position:shift < 0 ? 'before' : 'after'}));
      } else run(() => change(type, button.dataset.action || 'create', name));
    });
    rows.ondragstart = event => {
      dragging = event.target.closest('[draggable=true]')?.dataset.folder;
      if (!dragging) return event.preventDefault();
      event.dataTransfer.setData('text/plain', dragging);
    };
    rows.ondragover = event => { if (dragging) event.preventDefault(); };
    rows.ondragend = () => { dragging = ''; };
    rows.ondrop = event => {
      if (!dragging) return;
      event.preventDefault();
      const row = event.target.closest('[data-folder]'), name = dragging;
      dragging = '';
      if (!row || manageKind.value !== 'concept' || row.dataset.folder === name) return;
      const rect = row.getBoundingClientRect();
      let anchor = row.dataset.folder, position = event.clientY < rect.top + rect.height/2 ? 'before' : 'after';
      if (anchor === '未分类') {
        anchor = read().data.folders.concept.at(-2);
        if (anchor === name) return;
        position = 'after';
      }
      run(() => change('concept', 'reorder', name, {anchor, position}));
    };
    return {newDrawing, manage, close() {
      if (dialog.open) dialog.close();
      if (manager.open) manager.close();
    }};
  }

  global.Workbench.drawingGalleryDialogs = {create};
})(window);
