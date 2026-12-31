'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const model = require('./js/features/mind-map-model');

const node = (id, children = [], side) => ({id, text:id, children, side, collapsed:false});
const tree = {
  root_id:'root', layout:'balanced',
  nodes:[node('root',['right','left','last']), node('right',['one','two'],'right'), node('left',['three','four'],'left'),
    node('last',['five','six'],'right'), ...['one','two','three','four','five','six'].map(id => node(id))],
};
const geometry = graph => model.layout(graph, text => [...text].length * 15);
const initial = geometry(tree);

// P2: compare all boxes, wrapped lines, connector endpoints, underlines and bounds.
function checkMeasurementCache(graph) {
  const cache = new Map();
  let fontScale = 1;
  function measure(text, font) {
    const size = Number(/(\d+)px/.exec(font)[1]);
    const advance = size + Number(font.includes('italic')) + Number(font.includes('700 ')) + Number(font.includes('Georgia'));
    return [...text].length * advance * fontScale;
  }
  function compare(label, current = graph, stroke = 2) {
    const reference = model.layout(current, measure, stroke);
    let calls = 0;
    const result = model.layout(current, (text, font) => {
      calls++;
      return measure(text, font);
    }, stroke, cache);
    assert.deepEqual(result, reference, label);
    for (const item of current.nodes) {
      if (result.boxes.has(item.id)) assert.equal(result.boxes.get(item.id).node, item, label);
    }
    return calls;
  }
  const topic = model.byId(graph).get('one');
  topic.text = '屏幕状态和连接频段'.repeat(6) + '\n\n尾字🌲';
  const cold = compare('initial wrap');
  assert.ok(cold > 0);
  assert.equal(compare('unchanged'), 0);
  topic.text = topic.text.replace('\n\n', '\n');
  const edit = compare('explicit line break');
  assert.ok(edit > 0 && edit < cold);
  topic.style = {text_color:'#123456', fill_color:'#fefefe'};
  assert.equal(compare('only colors changed'), 0);
  for (const style of [{font_size:23}, {bold:true}, {italic:true}]) {
    Object.assign(topic.style, style);
    assert.ok(compare('font override') > 0);
  }
  const sibling = model.byId(graph).get('two');
  sibling.style = {...topic.style};
  assert.ok(compare('paste style') > 0);
  sibling.text = topic.text;
  assert.equal(compare('same text and font on a different topic'), 0);
  graph.font = 'serif';
  assert.ok(compare('font family') > 0);
  const beforeMove = structuredClone(graph);
  // Explicit font overrides survive the promotion, but wrapping and padding change.
  assert.ok(model.move(graph, 'one', 'root', 'left', 'left'));
  assert.ok(compare('promote to branch') > 0);
  for (const layout of ['right', 'left', 'down', 'balanced']) {
    graph.layout = layout;
    assert.equal(compare(layout, graph, 3), 0);
  }
  assert.equal(compare('undo', beforeMove), 0);
  assert.equal(compare('redo', graph), 0);
  const other = structuredClone(graph);
  model.byId(other).get('one').text = '同编号的另一张图';
  model.byId(other).get('right').collapsed = true;
  compare('same IDs on another map', other);
  assert.equal(compare('return to previous map'), 0);
  fontScale = 1.25;
  cache.clear();
  assert.ok(compare('font loaded') > 0);
  const single = {root_id:'root', layout:'balanced', nodes:[node('root')]};
  single.nodes[0].text = '';
  compare('empty root', single);
  assert.equal(model.layout(single, measure, 2, cache).boxes.get('root').width, 224);
  for (let i = 0; i < 1030; i++) {
    single.nodes[0].text = '中心主题' + i;
    model.layout(single, measure, 2, cache);
    assert.ok(cache.size <= 1024);
  }
  assert.equal(compare('recent entry after eviction', single), 0);
  assert.ok(compare('remeasure evicted entries') > 0);
}
checkMeasurementCache(structuredClone(tree));

const boundaryTree = structuredClone(tree);
assert.deepEqual(model.boundaryTopics(boundaryTree, ['last', 'right']), ['right', 'last']);
assert.equal(model.boundaryTopics(boundaryTree, ['left', 'right']), null);
for (const layout of ['left', 'right', 'down']) {
  assert.deepEqual(model.boundaryTopics({...boundaryTree, layout}, ['left', 'right']), ['right', 'left']);
  assert.equal(model.boundaryTopics({...boundaryTree, layout}, ['right', 'last']), null);
}
assert.equal(model.boundaryTopics(boundaryTree, ['one', 'six']), null);
boundaryTree.nodes[0].children.push('extra');
boundaryTree.nodes.push(node('extra', [], 'right'));
boundaryTree.boundaries = [{id:'group', topics:['right', 'last', 'extra']}, {id:'second', topics:['right', 'last']}];
assert.equal(model.boundaryTopics(boundaryTree, ['right', 'extra']), null);
boundaryTree.layout = 'right';
model.pruneBoundaries(boundaryTree);
assert.equal(boundaryTree.boundaries.length, 2);
boundaryTree.layout = 'balanced';
const mixedSides = {...boundaryTree, boundaries:[{id:'mixed', topics:['right', 'left']}]};
model.pruneBoundaries(mixedSides);
assert.deepEqual(mixedSides.boundaries, [{id:'mixed', topics:['right', 'left']}]);
model.byId(boundaryTree).get('extra').floating = {x:0, y:0};
model.pruneBoundaries(boundaryTree);
assert.deepEqual(boundaryTree.boundaries, [{id:'group', topics:['right', 'last']}]);
boundaryTree.nodes[0].children.reverse();
model.pruneBoundaries(boundaryTree);
assert.deepEqual(boundaryTree.boundaries, [{id:'group', topics:['last', 'right']}]);
model.byId(boundaryTree).get('last').side = 'left';
model.pruneBoundaries(boundaryTree);
assert.deepEqual(boundaryTree.boundaries, []);

const groupMove = structuredClone(tree);
const groupNodes = model.byId(groupMove);
groupMove.boundaries = [{id:'pair', topics:['one', 'two'], title:'Pair'}];
groupNodes.get('last').collapsed = true;
assert.deepEqual(model.moveRoots(groupMove, ['two', 'six', 'right', 'three']), ['right', 'three', 'six']);
for (const [ids, parentId, before] of [
  [['right', 'three'], 'one'], [['root', 'three'], 'last'],
  [['one', 'two'], 'right', 'two'], [['one', 'two'], 'last', 'three'],
  [['one', 'missing'], 'last'],
]) {
  const unchanged = structuredClone(groupMove);
  assert.equal(model.moveMany(groupMove, ids, parentId, before), false);
  assert.deepEqual(groupMove, unchanged);
}
assert.equal(model.moveMany(groupMove, ['two', 'one'], 'last', 'six'), true);
assert.deepEqual(groupNodes.get('right').children, []);
assert.deepEqual(groupNodes.get('last').children, ['five', 'one', 'two', 'six']);
assert.equal(groupNodes.get('last').collapsed, false);
model.pruneBoundaries(groupMove);
assert.deepEqual(groupMove.boundaries, [{id:'pair', topics:['one', 'two'], title:'Pair'}]);
const inferredSideMove = structuredClone(tree);
assert.equal(model.moveMany(inferredSideMove, ['two', 'one'], 'root'), true);
assert.deepEqual(inferredSideMove.nodes[0].children, ['right', 'left', 'last', 'one', 'two']);
assert.deepEqual(inferredSideMove.nodes.filter(item => ['one', 'two'].includes(item.id)).map(item => item.side), ['left', 'left']);
assert.equal(model.moveMany(groupMove, ['two', 'one'], 'root', 'left', 'left'), true);
assert.deepEqual(groupNodes.get('root').children, ['right', 'one', 'two', 'left', 'last']);
assert.deepEqual(['one', 'two'].map(id => groupNodes.get(id).side), ['left', 'left']);
assert.equal(model.moveMany(groupMove, ['one', 'last', 'two'], 'right'), true);
assert.deepEqual(groupNodes.get('right').children, ['one', 'two', 'last']);
assert.deepEqual(groupNodes.get('last').children, ['five', 'six']);
model.pruneBoundaries(groupMove);
assert.deepEqual(groupMove.boundaries, [{id:'pair', topics:['one', 'two'], title:'Pair'}]);
assert.equal(initial.boxes.size, 10);
assert.equal(initial.links.length, 9);
assert.ok(initial.boxes.get('left').x < initial.boxes.get('root').x);
assert.equal(model.sideFor(model.byId(tree), tree.nodes[0]), 'left');
const linedTree = structuredClone(tree);
for (const id of ['right', 'left']) model.byId(linedTree).get(id).style = {shape:'underline'};
const layoutWithWideStrokes = layout => model.layout({...linedTree, layout}, text => text.length * 15, 3);
const lined = layoutWithWideStrokes('balanced');
for (const [id, side] of [['left', -1], ['right', 1]]) {
  const box = lined.boxes.get(id);
  const baseline = box.y + box.height - 1.5;
  const outer = side < 0 ? box.x : box.x + box.width;
  const inner = side < 0 ? box.x + box.width : box.x;
  assert.deepEqual(lined.underlines.find(line => line.color === box.color && line.x1 === box.x && line.y === baseline),
    {x1:box.x, x2:box.x + box.width, y:baseline, color:box.color});
  assert.equal(lined.links.filter(link => link.x1 === outer && link.y1 === baseline).length, 2);
  assert.equal(lined.links.filter(link => link.x2 === inner && link.y2 === baseline).length, 1);
}
const downLined = layoutWithWideStrokes('down');
const downParent = downLined.boxes.get('right');
const downBaseline = downParent.y + downParent.height - 1.5;
assert.equal(downLined.links.filter(link => link.x1 === downParent.x + downParent.width / 2 && link.y1 === downBaseline).length, 2);
model.byId(linedTree).get('right').collapsed = true;
const collapsedLined = layoutWithWideStrokes('right');
assert.equal(collapsedLined.underlines.length, lined.underlines.length - 2);
const withFloating = structuredClone(tree);
withFloating.nodes[0].children.push('floating');
withFloating.nodes.push({...node('floating', [], 'left'), floating:{x:-320,y:-165}});
assert.equal(model.sideFor(model.byId(withFloating), withFloating.nodes[0]), 'left', 'floating topics do not occupy a main branch slot');
for (const direction of ['balanced', 'down']) {
  const fixed = withFloating.nodes.at(-1);
  withFloating.layout = direction;
  const occupied = geometry({...tree,layout:direction}).boxes.get('one');
  fixed.floating = {x:occupied.x, y:occupied.y};
  const result = geometry(withFloating), obstacle = result.boxes.get('floating');
  assert.deepEqual({x:obstacle.x,y:obstacle.y}, fixed.floating);
  for (const box of result.boxes.values()) {
    if (box === obstacle) continue;
    assert.ok(box.x + box.width <= obstacle.x || box.x >= obstacle.x + obstacle.width ||
      box.y + box.height <= obstacle.y || box.y >= obstacle.y + obstacle.height, direction + ' overlaps free topic ' + box.node.id);
  }
}

tree.layout = 'right';
assert.ok(geometry(tree).boxes.get('left').x > initial.boxes.get('root').x);
tree.layout = 'left';
assert.ok(geometry(tree).boxes.get('right').x < initial.boxes.get('root').x);
tree.layout = 'down';
const vertical = geometry(tree);
assert.equal(vertical.links.length, 9);
assert.ok(vertical.links.every(link => link.vertical && link.y2 > link.y1));
const first = vertical.boxes.get('right');
const second = vertical.boxes.get('left');
assert.ok(first.x + first.width < second.x && first.y === second.y);
assert.ok(vertical.boxes.get('two').y > first.y + first.height);

const window = {Workbench:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('./js/features/mind-map-group'), 'utf8'), {window});
const groupLayout = window.Workbench.mindMapGroup.layout;
const encloses = (frame, box) => frame.x <= box.x && frame.y <= box.y &&
  frame.x + frame.width >= box.x + box.width && frame.y + frame.height >= box.y + box.height;

// L1: space for summaries and nested frames must be reserved before siblings are placed.
const release = {
  root_id:'root', layout:'down',
  nodes:[
    {...node('root', ['integration', 'test']), text:'上线准备'},
    {...node('integration', [], 'right'), text:'联调', summary:'确认接口字段以及异常处理'},
    {...node('test', [], 'left'), text:'测试', summary:'完成全量回归并核对测试报告'},
  ],
};
const separate = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x ||
  a.y + a.height <= b.y || b.y + b.height <= a.y;
function checkSummaries(graph) {
  const before = structuredClone(graph);
  const result = geometry(graph);
  const {summaries, boundaries} = groupLayout(graph, result);
  assert.deepEqual(graph, before);
  assert.equal(summaries.length, 2);
  assert.ok(separate(...summaries), graph.layout + ' sibling summaries overlap');
  for (const item of summaries) {
    assert.equal(item.lines.join(''), result.boxes.get(item.id).node.summary);
    assert.ok([...result.boxes.values()].every(box => separate(item, box)));
  }
  for (const item of [...summaries, ...boundaries]) {
    assert.ok(result.minX <= item.x && result.minY <= item.y &&
      result.maxX >= item.x + item.width && result.maxY >= item.y + item.height);
  }
  return {result, summaries, boundaries};
}
checkSummaries(release);
const annotated = structuredClone(release);
for (const branch of annotated.nodes.slice(1)) branch.summary = branch.text.repeat(50);
checkSummaries({...annotated, layout:'right'});
annotated.boundaries = [{id:'shared', topics:['integration', 'test']}];
annotated.nodes[0].children.push('floating');
annotated.nodes.push({...node('floating', [], 'right'), floating:{x:900, y:900}});
for (const branch of annotated.nodes.slice(1, 3)) {
  const id = branch.id + '-detail';
  branch.boundary = true;
  branch.children.push(id);
  annotated.nodes.push({...node(id, [id + '-leaf']), boundary:true}, node(id + '-leaf'));
}
for (const layout of ['down', 'right', 'left', 'balanced']) {
  for (const collapsed of [false, true, false]) {
    annotated.nodes[1].collapsed = collapsed;
    const {result, summaries, boundaries} = checkSummaries({...annotated, layout});
    const shared = boundaries.filter(frame => frame.id === 'shared');
    assert.equal(shared.length, layout === 'balanced' ? 2 : 1);
    for (const summary of summaries) assert.ok(shared.some(frame => encloses(frame, summary)));
    const frame = id => boundaries.find(item => item.id === id);
    assert.ok(separate(frame('integration'), frame('test')));
    assert.equal(Boolean(frame('integration-detail')), !collapsed);
    if (!collapsed) assert.ok(encloses(frame('integration'), frame('integration-detail')));
    assert.ok(encloses(frame('test'), frame('test-detail')));
    const {x, y} = result.boxes.get('floating');
    assert.deepEqual({x, y}, {x:900, y:900});
  }
}

// L2: a first-to-last relation and its label must both clear the middle topic.
vm.runInNewContext(fs.readFileSync(require.resolve('./js/features/mind-map-relations'), 'utf8'), {window});
function relationGeometry(graph) {
  const result = geometry(graph);
  result.groups = groupLayout(graph, result);
  result.relations = window.Workbench.mindMapRelations.layout(graph, result, text => [...text].length * 13);
  return result;
}
for (const layout of ['right', 'left', 'balanced', 'down']) {
  const graph = {
    root_id:'root', layout,
    nodes:[
      {...node('root', ['dev', 'integration', 'publish']), text:'发布计划'},
      {...node('dev', [], 'right'), text:'开发'},
      {...node('integration', [], 'right'), text:'联调'},
      {...node('publish', [], 'right'), text:'发布'},
    ],
    relationships:[{id:'dependency', from:'dev', to:'publish', label:'依赖'}],
  };
  const original = structuredClone(graph);
  const result = relationGeometry(graph);
  assert.equal(result.relations.length, 1);
  const [{x1, y1, cx, cy, x2, y2, x, y, width, height}] = result.relations;
  const middle = result.boxes.get('integration');
  for (let i = 0; i <= 100; i++) {
    const t = i / 100, s = 1 - t;
    const px = s * s * x1 + 2 * s * t * cx + t * t * x2;
    const py = s * s * y1 + 2 * s * t * cy + t * t * y2;
    assert.ok(px <= middle.x || px >= middle.x + middle.width ||
      py <= middle.y || py >= middle.y + middle.height, layout + ' curve crosses middle topic at t=' + t);
  }
  assert.ok(width >= 26 && height > 0);
  const label = {x:x - width / 2, y:y - height / 2, width, height};
  assert.ok(separate(middle, label), layout + ' label overlaps middle topic');
  assert.ok(encloses({x:result.minX, y:result.minY, width:result.maxX - result.minX, height:result.maxY - result.minY}, label));
  graph.nodes[0].collapsed = true;
  assert.equal(relationGeometry(graph).relations.length, 0);
  graph.nodes[0].collapsed = false;
  assert.deepEqual(relationGeometry(graph).relations, result.relations);
  assert.deepEqual(graph, original);
}

for (const {topics, together, split, excluded} of [
  {topics:['right', 'last'], together:'balanced', split:'right', excluded:'left'},
  {topics:['right', 'left'], together:'down', split:'balanced', excluded:'last'},
]) {
  for (const layout of [together, split, together]) {
    const graph = {...tree, layout, boundaries:[{id:'shared', topics}]};
    const result = geometry(graph);
    const {boundaries} = groupLayout(graph, result);
    assert.equal(boundaries.length, layout === together ? 1 : 2);
    assert.ok(boundaries.every(frame => frame.id === 'shared' && !encloses(frame, result.boxes.get(excluded))));
    for (const id of topics) {
      const frame = boundaries.find(item => encloses(item, result.boxes.get(id)));
      assert.ok(frame, layout + ' encloses ' + id);
      for (const descendant of model.byId(graph).get(id).children) {
        assert.ok(encloses(frame, result.boxes.get(descendant)), layout + ' encloses ' + descendant);
      }
    }
  }
}
tree.layout = 'balanced';
assert.equal(geometry(tree).boxes.get('left').x, initial.boxes.get('left').x);
tree.nodes[2].collapsed = true;
assert.equal(geometry(tree).boxes.size, 8);
assert.equal(geometry(tree).links.length, 7);
assert.deepEqual(model.branch(model.byId(tree), 'left'), ['left','three','four']);

const previous = structuredClone(tree);
assert.equal(model.move(tree, 'right', 'one'), false);
assert.equal(model.move(tree, 'root', 'last'), false);
assert.deepEqual(tree, previous);
assert.equal(model.move(tree, 'left', 'right', 'two'), true);
assert.deepEqual(tree.nodes[1].children, ['one','left','two']);
assert.deepEqual(model.branch(model.byId(tree), 'left'), ['left','three','four']);
assert.equal(tree.nodes[2].side, undefined);
assert.equal(tree.nodes[2].collapsed, true);
assert.equal(model.move(tree, 'left', 'root', 'right', 'left'), true);
assert.equal(tree.nodes[2].side, 'left');
assert.deepEqual(tree.nodes[0].children, ['left','right','last']);

tree.nodes.at(-1).text = '文件系统掉线现场'.repeat(36) + '尾字核验';
const box = geometry(tree).boxes.get('six');
assert.equal(box.lines.join(''), tree.nodes.at(-1).text);
assert.ok(box.height > 100);

const deep = {
  root_id:'0', layout:'right',
  nodes:Array.from({length:500}, (_, i) => node(String(i), i < 499 ? [String(i + 1)] : [], i === 1 ? 'right' : undefined)),
};
const depth = geometry(deep);
assert.equal(depth.boxes.size, 500);
assert.equal(depth.links.length, 499);
assert.ok(depth.maxX > 70000);
console.log('Mind-map model passed: topology, sides, layout, collapsed descendants, whole-branch moves, full wrapping, and 500-node depth.');
