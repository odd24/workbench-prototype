const assert = require('node:assert/strict');
const {initial, catalog, query} = require('./js/features/drawing-gallery-model');
const rows = [
  ['调试计划','G520','未分类'], ['显示时序','G520','显示调试'], ['显示时序','AresPro','显示调试'],
  ['启动依赖','G520','系统启动'], ['设备枚举','AresPro','硬件接口'], ['触控事件','LyraPro','硬件接口'],
  ['启动阶段',null,'系统启动'],
].map(([title,project_id,category],i) => Object.freeze({
  id:String(i+1), title, project_id, category, node_count:i+1, updated:'2026-12-2'+(9-i),
  created:'2026-12-1'+i, focus_question:i < 2 ? '如何核对像素时钟' : '',
}));
const seed = {trees:rows.slice(0,1), concepts:rows.slice(1), treeCategories:['待整理','个人笔记'],
  conceptCategories:['待整理'], projects:['G520','AresPro','LyraPro'].map(id => ({id,name:id}))};
const data = catalog(seed);
const get = (filters, source=data) => query(source, {...initial(), ...filters});
const ids = filters => get(filters).visible.map(row => row.id).join('');
assert.equal(ids({}), '1234567');
assert.equal(ids({project:'G520'}), '124');
for (const axis of ['project','category']) {
  const filters = {project:'G520',category:'显示调试',axis};
  assert.equal(ids(filters), '2');
  const {projectCounts, categoryCounts} = get(filters);
  assert.deepEqual([...projectCounts], [['',2],['G520',1],['AresPro',1]]);
  assert.equal(categoryCounts.get(''), 3);
  assert.equal(categoryCounts.get('系统启动'), 1);
}
assert.equal(ids({category:'显示调试'}), '23');
assert.equal(ids({project:null}), '7');
assert.equal(ids({category:'未分类'}), '1');
assert.equal(ids({query:'  像素时钟 '}), '2');
assert.equal(ids({query:'硬件接口'}), '56');
assert.equal(ids({query:'不存在'}), '');
assert.deepEqual(get({query:'待整理'}).emptyMatches, ['待整理']);
assert.equal(ids({project:'G520',kind:'mind'}), '1');
assert.equal(ids({project:'G520',kind:'concept'}), '24');
assert.equal(ids({sort:'created'}), '7654321');
assert.equal(ids({sort:'nodes'}), '7654321');
assert.equal(ids({sort:'title',query:'显示时序'}), '23');
assert.equal(data.folders[''].at(-1), '未分类');
assert.equal(data.folders.concept.includes('个人笔记'), false);
assert.deepEqual(seed.treeCategories, ['待整理','个人笔记']);
const edge = catalog({...seed, projects:[{id:'a',name:'甲'},{id:'b',name:'甲',status:'archived'}],
  trees:[{id:'1',available:false},{id:'m',project_id:'@none',title:'USB'}],
  concepts:[{id:'d'},{id:'b',updated:'2026-01-01T00:00:00Z'},{id:'a',updated:'2026-01-01T08:00:00+08:00'}]});
assert.deepEqual(get({project:null},edge).visible.map(row => row.id), ['a','b','d']);
assert.equal(edge.warnings.length,1);
assert.equal(edge.owners.get('@none').missing,true);
assert.match(edge.owners.get('b').label,/甲 · b（已归档）/);
assert.equal(get({query:'uSb'},edge).visible[0].id,'m');
console.log('Drawing gallery model G01–G04 passed.');
