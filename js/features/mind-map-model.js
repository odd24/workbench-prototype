(function (global) {
  'use strict';
  const family = '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
  const appearance = {
    root:{font:`700 24px ${family}`, lineHeight:34, padX:24, padY:13, minWidth:156, wrapWidth:300, radius:10, align:'center'},
    branch:{font:`650 18px ${family}`, lineHeight:27, padX:16, padY:8, minWidth:104, wrapWidth:260, radius:8, align:'center'},
    topic:{font:`500 15px ${family}`, lineHeight:22, padX:10, padY:4, minWidth:88, wrapWidth:228, radius:0, align:'left'},
  };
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
    const gap = 22, step = 64;
    function size(node, side, color, level) {
      const style = appearance[level];
      const lines = [];
      let line = '';
      for (const character of node.text || ' ') {
        if (character === '\n' || (line && measure(line + character, style.font) > style.wrapWidth)) {
          lines.push(line);
          line = '';
        }
        if (character !== '\n') line += character;
      }
      lines.push(line);
      const box = {
        node, side, color, lines, level, style,
        width:Math.max(!node.text && level === 'root' ? 224 : style.minWidth,
          ...lines.map(value => Math.ceil(measure(value, style.font)) + style.padX * 2)),
        height:lines.length * style.lineHeight + style.padY * 2,
      };
      boxes.set(node.id, box);
      return box;
    }
    function height(group) {
      return group.reduce((sum, item) => sum + item.total, 0) + gap * Math.max(0, group.length - 1);
    }
    function measureBranch(id, side, color, level) {
      const node = nodes.get(id), box = size(node, side, color, level);
      box.children = node.collapsed ? [] : node.children.map(child => measureBranch(child, side, color, 'topic'));
      box.total = Math.max(box.height, height(box.children));
      return box;
    }
    function connectionY(box) {
      return box.y + (box.level === 'topic' ? box.height - 1 : box.height / 2);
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
        links.push({x1, y1:connectionY(parent), x2, y2:connectionY(box), color:box.color});
        place(box, box.children, middle);
        top += box.total + gap;
      }
    }
    const center = size(root, 'right', -1, 'root');
    center.x = -center.width / 2;
    center.y = -center.height / 2;
    const branches = root.collapsed ? [] : root.children.map((id, i) => measureBranch(id, graph.layout === 'right' ? 'right' : nodes.get(id).side, i % 6, 'branch'));
    place(center, branches.filter(box => box.side === 'left'), 0);
    place(center, branches.filter(box => box.side === 'right'), 0);
    const visible = [...boxes.values()];
    return {boxes, links, minX:Math.min(...visible.map(b => b.x)), minY:Math.min(...visible.map(b => b.y)), maxX:Math.max(...visible.map(b => b.x + b.width)), maxY:Math.max(...visible.map(b => b.y + b.height))};
  }

  const model = {copy, byId, parents, branch, sideFor, move, layout, appearance};
  global.Workbench ||= {};
  global.Workbench.mindMapModel = model;
  if (typeof module !== 'undefined') module.exports = model;
})(typeof window === 'undefined' ? globalThis : window);
