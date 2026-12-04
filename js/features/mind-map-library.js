(function (global) {
  let categoryFilter = '';
  let projectFilter = '';
  function render({root, trees, categories, projects, query, api, dialogs, escapeHtml:esc, refresh, open}) {
    if (!categories.includes(categoryFilter)) categoryFilter = '';
    const projectNames = new Map(projects.map(project => [project.id, project.name]));
    for (const tree of trees) if (tree.project_id && !projectNames.has(tree.project_id)) projectNames.set(tree.project_id, tree.project_id);
    if (!projectNames.has(projectFilter)) projectFilter = '';
    const projectOptions = selected => [...projectNames].map(([id, name]) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
    const choices = selected => categories.map(name => `<option ${name === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
    const card = item => `<article class="concept-map-card" data-tree="${esc(item.id)}">
      <button type="button" class="concept-map-card-open" data-action="open"><div class="concept-map-card-copy"><h3>${esc(item.title)}</h3><footer>${Number(item.node_count)} 个主题 · ${Number(item.edge_count)} 条连线</footer><small>${esc(item.warning || projectNames.get(item.project_id) || '未绑定项目')}</small></div></button>
      <details><summary>管理导图</summary><label>分类 <select data-move>${choices(item.category)}</select></label><label>项目 <select data-project><option value="">未绑定项目</option>${projectOptions(item.project_id)}</select></label> <button data-action="trash">移入回收站</button></details></article>`;
    const visible = trees.filter(item => (!projectFilter || item.project_id === projectFilter) && (item.title + ' ' + item.category).toLocaleLowerCase('zh-CN').includes(query));
    root.innerHTML = `<header class="concept-map-library-header"><h2>思维导图</h2><div class="concept-map-library-actions"><label>导图分类 <select data-filter><option value="">全部分类</option>${choices(categoryFilter)}</select></label><label>项目 <select data-project-filter><option value="">全部项目</option>${projectOptions(projectFilter)}</select></label><button class="secondary-button" data-action="create">＋ 新建导图分类</button></div></header>` +
      categories.filter(name => !categoryFilter || name === categoryFilter).map(name => {
        const members = visible.filter(item => item.category === name);
        return `<details class="category-entry" data-group="${esc(name)}" open><summary class="category-entry-summary"><strong>${esc(name)}</strong><em>${members.length} 张</em></summary>
          ${name === '未分类' ? '' : '<div class="settings-actions"><button data-action="rename">重命名分类</button><button data-action="delete">删除分类</button></div>'}
          <div class="concept-map-grid">${members.map(card).join('') || '<div class="concept-map-category-empty">此分类没有匹配的思维导图</div>'}</div></details>`;
      }).join('');
    const fail = error => dialogs.notify('思维导图操作失败', error.message, true);
    root.onchange = async event => {
      const control = event.target;
      try {
        if (control.matches('[data-filter]')) categoryFilter = control.value;
        else if (control.matches('[data-project-filter]')) projectFilter = control.value;
        else if (control.matches('[data-move],[data-project]')) {
          const id = control.closest('[data-tree]').dataset.tree;
          const item = await api('/mind-maps/' + id);
          await api('/mind-maps/' + id, {method:'PATCH', body:JSON.stringify({...item, ...(control.hasAttribute('data-move') ? {category:control.value} : {project_id:control.value || null}), expected_revision:item.revision})});
        } else return;
        await refresh();
      } catch (error) { fail(error); }
    };
    root.onclick = async event => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (!action) return;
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
        } else {
          const name = (await dialogs.prompt({title:action === 'rename' ? '重命名导图分类' : '新建导图分类', input:{label:'分类名', value:old || ''}}))?.trim();
          if (!name || name === old) return;
          if (categories.includes(name)) throw new Error('分类已存在');
          if (action === 'rename') await api('/mind-map-categories/rename', {method:'PATCH', body:JSON.stringify({old_name:old, new_name:name})});
          else await api('/mind-map-categories', {method:'PUT', body:JSON.stringify({categories:[...categories, name]})});
        }
        await refresh();
      } catch (error) { fail(error); }
    };
  }
  global.Workbench.mindMapLibrary = {render};
})(window);
