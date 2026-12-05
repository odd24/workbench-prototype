(function (global) {
  let categoryFilter = '';
  let projectFilter = '';

  function render({root, filters, actions, trees, categories, projects, query, api, dialogs, escapeHtml: esc, refresh, redraw, open, rows, sort, sortOptions, mode}) {
    if (!categories.includes(categoryFilter)) categoryFilter = '';
    const projectNames = new Map(projects.map(project => [project.id, project.name]));
    for (const tree of trees) {
      if (tree.project_id && !projectNames.has(tree.project_id)) projectNames.set(tree.project_id, tree.project_id);
    }
    if (!projectNames.has(projectFilter)) projectFilter = '';
    const projectOptions = selected => [...projectNames].map(([id, name]) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
    const choices = selected => categories.map(name => `<option value="${esc(name)}" ${name === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
    filters.querySelector('[data-gallery-sort]').before(document.createRange().createContextualFragment(
      `<label><span>分类</span><select id="conceptMapCategoryFilter" data-filter><option value="">全部分类</option>${choices(categoryFilter)}</select></label>
      <label><span>项目</span><select data-project-filter><option value="">全部项目</option>${projectOptions(projectFilter)}</select></label>`
    ));
    const createButton = document.createElement('button');
    createButton.type = 'button';
    createButton.className = 'secondary-button';
    createButton.dataset.action = 'create';
    createButton.textContent = '＋ 新建分类';
    actions.querySelector('#newMindMap').before(createButton);

    const card = item => {
      const project = projectNames.get(item.project_id);
      const date = item.updated && new Date(item.updated);
      const updated = date && Number.isFinite(date.valueOf()) ? date.toLocaleDateString('zh-CN') : '';
      return `<article class="concept-map-card" data-tree="${esc(item.id)}">
      <button type="button" class="concept-map-card-open" data-action="open"><div class="concept-map-card-copy"><h3 title="${esc(item.title)}">${esc(item.title)}</h3><footer><span>${Number(item.node_count)} 个主题 · ${Number(item.edge_count)} 条连线</span>${updated ? `<time datetime="${esc(date.toISOString())}">更新于 ${esc(updated)}</time>` : ''}</footer>${project ? `<small>${esc(project)}</small>` : ''}${item.warning ? `<span class="mind-map-card-warning">${esc(item.warning)}</span>` : ''}</div></button>
      <details class="mind-map-card-management"><summary class="concept-map-card-more" aria-label="管理思维导图：${esc(item.title)}" title="管理思维导图">⋯</summary><div class="mind-map-card-management-fields"><label>分类 <select data-move>${choices(item.category)}</select></label><label>项目 <select data-project><option value="">未绑定项目</option>${projectOptions(item.project_id)}</select></label><button type="button" data-action="trash">移入回收站</button></div></details></article>`;
    };
    const visible = trees.filter(item => (!categoryFilter || item.category === categoryFilter) &&
      (!projectFilter || item.project_id === projectFilter) &&
      (item.title + ' ' + item.category).toLocaleLowerCase('zh-CN').includes(query));
    const filtering = Boolean(query || categoryFilter || projectFilter);
    const matchingCategories = new Set(visible.map(item => item.category));
    const shownCategories = categories.filter(name => (!categoryFilter || name === categoryFilter) &&
      (matchingCategories.has(name) || (!projectFilter && name.toLocaleLowerCase('zh-CN').includes(query))));
    const byCategory = new Map(shownCategories.map(name => [name, []]));
    for (const item of visible) byCategory.get(item.category)?.push(item);
    const firstPopulated = shownCategories.find(name => byCategory.get(name).length) || shownCategories[0];
    root.innerHTML = `<div class="concept-map-result-count">显示 ${visible.length} / ${trees.length} 张思维导图 · ${shownCategories.length} 个分类</div>
      <div class="concept-map-category-list">${shownCategories.map(name => {
        const members = byCategory.get(name);
        return `<details class="category-entry concept-map-category-group" data-group="${esc(name)}" ${filtering || rows.isOpen(name, name === firstPopulated) ? 'open' : ''}>
          <summary class="category-entry-summary"><span class="category-entry-chevron" aria-hidden="true">›</span><span class="category-entry-icon" aria-hidden="true">▤</span><strong>${esc(name)}</strong><em>${members.length} 张</em>
          ${rows.controls(name, sortOptions, '思维导图', mode)}${name === '未分类' ? '' : '<span class="category-entry-actions"><button type="button" data-action="rename">重命名</button><button type="button" class="danger" data-action="delete">删除</button></span>'}</summary>
          <div class="concept-map-grid"></div></details>`;
      }).join('') || '<div class="concept-map-empty"><p>没有符合条件的思维导图</p></div>'}</div>`;
    const fail = error => dialogs.notify('思维导图操作失败', error.message, true);
    root.querySelectorAll('[data-group]').forEach(group => {
      const name = group.dataset.group;
      rows.bind(group, name, {
        items:byCategory.get(name), card, sort, globalSort:mode, create:category => open(null, category),
        emptyText:'此分类没有匹配的思维导图', fail,
        onToggle(open) { if (!filtering) rows.setOpen(name, open); },
      });
    });
    filters.querySelector('[data-filter]').onchange = event => {
      categoryFilter = event.target.value;
      redraw('#conceptMapCategoryFilter');
    };
    filters.querySelector('[data-project-filter]').onchange = event => {
      projectFilter = event.target.value;
      redraw('[data-project-filter]');
    };
    root.onchange = async event => {
      const control = event.target;
      if (!control.matches('[data-move],[data-project]')) return;
      const id = control.closest('[data-tree]').dataset.tree;
      const change = control.hasAttribute('data-move') ? {category:control.value} : {project_id:control.value || null};
      try {
        const item = await api('/mind-maps/' + id);
        await api('/mind-maps/' + id, {method:'PATCH', body:JSON.stringify({...item, ...change, expected_revision:item.revision})});
        await refresh();
      } catch (error) {
        const item = trees.find(tree => tree.id === id);
        control.value = control.hasAttribute('data-move') ? item.category : item.project_id || '';
        fail(error);
      }
    };
    const handleAction = async event => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (!action) return;
      event.preventDefault();
      const id = event.target.closest('[data-tree]')?.dataset.tree;
      const old = event.target.closest('[data-group]')?.dataset.group;
      try {
        if (action === 'open') return await open(id);
        if (action === 'trash') {
          const item = trees.find(tree => tree.id === id);
          if (!await dialogs.confirm({title:'移入回收站', message:item.title, confirmText:'移入回收站'})) return;
          await api('/mind-maps/' + id, {method:'DELETE', body:JSON.stringify({expected_revision:item.revision})});
        } else if (action === 'delete') {
          if (!await dialogs.confirm({title:'删除思维导图分类', message:`「${old}」中的导图将移入未分类。`, confirmText:'删除分类'})) return;
          await api('/mind-map-categories/' + encodeURIComponent(old), {method:'DELETE'});
          rows.remove(old);
        } else {
          const name = (await dialogs.prompt({title:action === 'rename' ? '重命名思维导图分类' : '新建思维导图分类', input:{label:'分类名', value:old || ''}}))?.trim();
          if (!name || name === old) return;
          if (categories.includes(name)) throw new Error('分类已存在');
          if (action === 'rename') {
            await api('/mind-map-categories/rename', {method:'PATCH', body:JSON.stringify({old_name:old, new_name:name})});
            rows.rename(old, name);
            if (categoryFilter === old) categoryFilter = name;
          } else {
            await api('/mind-map-categories', {method:'PUT', body:JSON.stringify({categories:[...categories, name]})});
          }
        }
        await refresh();
      } catch (error) { fail(error); }
    };
    createButton.onclick = handleAction;
    root.onclick = handleAction;
  }

  global.Workbench.mindMapLibrary = {
    render,
    hasFilters: () => Boolean(categoryFilter || projectFilter),
    clearFilters() {
      categoryFilter = '';
      projectFilter = '';
    },
  };
})(window);
