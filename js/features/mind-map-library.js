(function (global) {
  'use strict';
  const json = (method, value) => ({method, body:JSON.stringify(value)});

  // Moving a tree requires the complete version the card was rendered from.
  async function move(api, item, patch, current) {
    const url = '/mind-maps/' + encodeURIComponent(item.id);
    const tree = await api(url);
    if (!current()) return;
    if (tree.revision !== item.revision) throw new Error('思维导图已变化，请核对最新内容后再移动');
    return api(url, json('PATCH', {...tree, ...patch, expected_revision:item.revision, require_existing_category:true}));
  }

  async function changeCategory(api, operation, name, next, current) {
    const url = '/mind-map-categories';
    if (operation === 'rename') return api(url + '/rename', json('PATCH', {old_name:name, new_name:next}));
    if (operation === 'delete') return api(url + '/' + encodeURIComponent(name), {method:'DELETE'});
    const categories = await api(url);
    if (!current()) return;
    if (categories.includes(name)) throw new Error('分类已存在，请核对目录');
    return api(url, json('PUT', {categories:[...categories, name]}));
  }

  global.Workbench.mindMapLibrary = Object.freeze({move, changeCategory});
})(window);
