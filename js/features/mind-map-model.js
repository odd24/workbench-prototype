(function (global) {
  'use strict';
  const font = '600 15px "Microsoft YaHei", sans-serif';
  const lineHeight = 22;
  const copy = value => JSON.parse(JSON.stringify(value));
  const byId = graph => new Map(graph.nodes.map(node => [node.id, node]));
  const parents = graph => new Map(graph.nodes.flatMap(node => node.children.map(id => [id, node.id])));

  function branch(nodes, id) {
    const result = [], pending = [id];
    while (pending.length) {
      const current = pending.pop();
      result.push(current);
      const children = nodes.get(current).children;
      for (let i = children.length - 1; i >= 0; i -= 1) pending.push(children[i]);
    }
    return result;
  }

  function sideFor(nodes, root, exclude) {
    const sides = root.children.filter(id => id !== exclude).map(id => nodes.get(id).side);
    return sides.filter(side => side === 'right').length > sides.filter(side => side === 'left').length ? 'left' : 'right';
  }

  function move(graph, id, parentId, before, side) {
    const nodes = byId(graph), parentById = parents(graph), target = nodes.get(parentId), parent = nodes.get(parentById.get(id));
    if (!target || !parent || branch(nodes, id).includes(parentId) || before === id || (before && !target.children.includes(before))) return false;
    const node = nodes.get(id);
    parent.children.splice(parent.children.indexOf(id), 1);
    if (parentId === graph.root_id) node.side = side || node.side || sideFor(nodes, target, id);
    else delete node.side;
    target.children.splice(before ? target.children.indexOf(before) : target.children.length, 0, id);
    for (let ancestorId = parentId; ancestorId; ancestorId = parentById.get(ancestorId)) {
      nodes.get(ancestorId).collapsed = false;
    }
    return true;
  }

  function layout(graph, measure) {
    const nodes = byId(graph), root = nodes.get(graph.root_id), boxes = new Map(), links = [];
    const gap = 20, step = 58;
    function size(node, side, color) {
      const lines = [];
      let line = '';
      for (const character of node.text || ' ') {
        if (character === '\n' || (line && measure(line + character) > 214)) {
          lines.push(line);
          line = '';
        }
        if (character !== '\n') line += character;
      }
      lines.push(line);
      const box = {node, side, color, lines, width:Math.max(102, ...lines.map(value => Math.ceil(measure(value)) + 32)), height:lines.length * lineHeight + 20};
      boxes.set(node.id, box);
      return box;
    }
    function height(group) {
      return group.reduce((sum, item) => sum + item.total, 0) + gap * Math.max(0, group.length - 1);
    }
    function measureBranch(id, side, color) {
      const node = nodes.get(id), box = size(node, side, color);
      box.children = node.collapsed ? [] : node.children.map(child => measureBranch(child, side, color));
      box.total = Math.max(box.height, height(box.children));
      return box;
    }
    function place(parent, group, center) {
      let top = center - height(group) / 2;
      for (const box of group) {
        const middle = top + box.total / 2;
        const right = box.side === 'right';
        box.x = right ? parent.x + parent.width + step : parent.x - step - box.width;
        box.y = middle - box.height / 2;
        const x1 = right ? parent.x + parent.width : parent.x;
        const x2 = right ? box.x : box.x + box.width;
        links.push({x1, y1:parent.y + parent.height / 2, x2, y2:middle, color:box.color});
        place(box, box.children, middle);
        top += box.total + gap;
      }
    }
    const center = size(root, 'right', -1);
    center.x = -center.width / 2;
    center.y = -center.height / 2;
    const branches = root.collapsed ? [] : root.children.map((id, i) => measureBranch(id, graph.layout === 'right' ? 'right' : nodes.get(id).side, i % 6));
    place(center, branches.filter(box => box.side === 'left'), 0);
    place(center, branches.filter(box => box.side === 'right'), 0);
    const visible = [...boxes.values()];
    return {boxes, links, minX:Math.min(...visible.map(b => b.x)), minY:Math.min(...visible.map(b => b.y)), maxX:Math.max(...visible.map(b => b.x + b.width)), maxY:Math.max(...visible.map(b => b.y + b.height))};
  }

  const model = {copy, byId, parents, branch, sideFor, move, layout, font, lineHeight};
  global.Workbench ||= {};
  global.Workbench.mindMapModel = model;
  if (typeof module !== 'undefined') module.exports = model;
})(typeof window === 'undefined' ? globalThis : window);
