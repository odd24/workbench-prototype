(function (global) {
  'use strict';
  const uncategorized = '未分类';
  const lower = value => String(value || '').toLocaleLowerCase('zh-CN');
  const initial = () => ({axis:'project', project:'', category:'', kind:'', query:'', sort:'updated', view:'grid'});

  function directory(names) {
    const values = new Set(names);
    values.delete(uncategorized);
    return [...values, uncategorized];
  }

  function catalog({trees, concepts, treeCategories, conceptCategories, projects}) {
    const items = [], warnings = [];
    const folders = {mind:treeCategories.slice(), concept:conceptCategories.slice()};
    const owners = new Map(projects.map(project => [project.id, project]));
    const titles = new Map();
    for (const project of projects) titles.set(project.name, (titles.get(project.name) || 0) + 1);
    const populated = new Set();
    for (const [kind, rows] of [['mind',trees], ['concept',concepts]]) {
      for (const row of rows) {
        if (typeof row?.id !== 'string' || !row.id ||
            [row.title, row.project_id, row.category, row.focus_question].some(value => value != null && typeof value !== 'string')) {
          warnings.push({kind, id:typeof row?.id === 'string' && row.id || '未知图', warning:'图的摘要字段异常，请检查原文件'});
          continue;
        }
        if (row.available === false) {
          warnings.push({...row, kind});
          continue;
        }
        const project = row.project_id || null;
        const category = row.category || uncategorized;
        const title = row.title || row.id;
        const question = kind === 'concept' ? row.focus_question : '';
        const fields = [title, category, question].map(lower);
        items.push({...row, kind, category, title, project_id:project, fields});
        folders[kind].push(category);
        populated.add(project);
        if (project && !owners.has(project)) owners.set(project, {id:project, missing:true});
      }
    }
    const options = [...owners.values()].map(({id, name, status, missing, color}) => ({
      id, color, missing,
      label:missing ? '项目不可用 · ' + id : name + (titles.get(name) > 1 ? ' · ' + id : '') + (status === 'archived' ? '（已归档）' : ''),
    })).sort((a,b) => Number(populated.has(b.id)) - Number(populated.has(a.id)));
    options.push({id:null, label:'未绑定项目'});
    folders.mind = directory(folders.mind);
    folders.concept = directory(folders.concept);
    folders[''] = directory([...folders.mind, ...folders.concept]);
    return {items, warnings, folders, projects:options, owners:new Map(options.map(row => [row.id, row]))};
  }

  function compare(mode) {
    const date = value => Date.parse(value) || 0;
    return (a,b) => {
      let diff = 0;
      if (mode === 'title') diff = a.title.localeCompare(b.title, 'zh-CN');
      if (mode === 'nodes') diff = (b.node_count ?? -1) - (a.node_count ?? -1);
      if (mode === 'created') diff = date(b.created) - date(a.created);
      return diff || date(b.updated) - date(a.updated) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id);
    };
  }

  function query(data, state) {
    const {project, category, kind, sort} = state;
    const term = lower(state.query.trim());
    const visible = [], projectCounts = new Map(), categoryCounts = new Map();
    function count(map, value) {
      map.set('', (map.get('') || 0) + 1);
      map.set(value, (map.get(value) || 0) + 1);
    }
    for (const item of data.items) {
      if (kind && kind !== item.kind || term && !item.fields.some(field => field.includes(term))) continue;
      const inProject = project === '' || item.project_id === project;
      const inCategory = !category || item.category === category;
      if (inProject) count(categoryCounts, item.category);
      if (inCategory) count(projectCounts, item.project_id);
      if (inProject && inCategory) visible.push(item);
    }
    const emptyMatches = term ? data.folders[kind].filter(name => lower(name).includes(term) &&
      (!category || name === category) && !categoryCounts.has(name)) : [];
    return {visible:visible.sort(compare(sort)), projectCounts, categoryCounts, emptyMatches,
      filtered:Boolean(project !== '' || category || kind || term)};
  }

  const model = Object.freeze({initial, catalog, query});
  global.Workbench = global.Workbench || {};
  global.Workbench.drawingGalleryModel = model;
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
})(typeof window !== 'undefined' ? window : globalThis);
