(function (global) {
  'use strict';
  const fonts = {
    sans:'"Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    serif:'Georgia, "SimSun", serif',
    mono:'Consolas, "Microsoft YaHei UI", monospace',
  };
  const family = fonts.sans;
  const appearance = {
    root:{font:`700 24px ${family}`, lineHeight:34, padX:24, padY:13, minWidth:156, wrapWidth:300, radius:10, align:'center'},
    branch:{font:`650 18px ${family}`, lineHeight:27, padX:16, padY:8, minWidth:104, wrapWidth:260, radius:8, align:'center'},
    topic:{font:`500 15px ${family}`, lineHeight:22, padX:10, padY:4, minWidth:88, wrapWidth:228, radius:0, align:'left'},
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const byId = graph => new Map(graph.nodes.map(node => [node.id, node]));
  const parents = graph => new Map(graph.nodes.flatMap(node => node.children.map(id => [id, node.id])));
  const hexColor = value => /^#[0-9a-f]{6}$/i.test(value) ? value : '';
  const themes = [
    ['classic', '经典', ''],
    ['ocean', '海蓝', '#176b90 #007ca2 #a94352 #3e63a3 #087e70 #725d9c #8e6615'],
    ['forest', '森林', '#315f44 #457646 #98602f #3e7770 #6f781c #75598c #a14f50'],
    ['ink', '墨灰', '#26313b #546776 #675d69 #526c63 #526477 #796047 #655b7c'],
    ['sunset', '落日', '#8c3c53 #af4d4e #9e5b29 #854e96 #8d6627 #397675 #a44272'],
  ].map(([id, label, colors]) => ({id, label, colors:colors ? colors.split(' ') : []}));

  function nodeAppearance(graph, level, node) {
    const base = appearance[level];
    const match = /^(\d+) (\d+)px /.exec(base.font);
    const overrides = node?.style || {};
    const size = Number.isInteger(overrides.font_size) && overrides.font_size >= 12 && overrides.font_size <= 36
      ? overrides.font_size : Number(match[2]);
    const family = Object.hasOwn(fonts, graph.font) ? fonts[graph.font] : fonts.sans;
    const weight = overrides.bold === true ? 700 : overrides.bold === false ? 400 : match[1];
    const shape = overrides.shape || (level === 'topic' ? 'underline' : 'rounded');
    return {...base, size, font:`${overrides.italic ? 'italic ' : ''}${weight} ${size}px ${family}`,
      lineHeight:Math.round(size * base.lineHeight / Number(match[2])),
      radius:shape === 'pill' ? 999 : shape === 'rounded' ? Math.max(base.radius, 8) : 0,
      underline:shape === 'underline',
      ink:hexColor(overrides.text_color), fill:hexColor(overrides.fill_color)};
  }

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
    const sides = root.children.filter(id => id !== exclude && !nodes.get(id).floating).map(id => nodes.get(id).side);
    return sides.filter(side => side === 'right').length > sides.filter(side => side === 'left').length ? 'left' : 'right';
  }

  function orderedBoundaryTopics(ids, layout, nodes, parentById) {
    const members = new Set(ids);
    const parent = nodes.get(parentById.get(ids[0]));
    if (members.size < 2 || members.size !== ids.length || !parent) return null;
    const side = nodes.get(ids[0]).side;
    const siblings = parent.children.filter(id => !nodes.get(id).floating &&
      (layout !== 'balanced' || nodes.get(id).side === side));
    const start = siblings.findIndex(id => members.has(id));
    const topics = siblings.slice(start, start + members.size);
    return start >= 0 && topics.length === members.size && topics.every(id => members.has(id)) ? topics : null;
  }

  function boundaryTopics(graph, ids) {
    return orderedBoundaryTopics(ids, graph.layout, byId(graph), parents(graph));
  }

  function pruneBoundaries(graph) {
    if (!graph.boundaries?.length) return;
    const nodes = byId(graph), parentById = parents(graph), groups = new Set();
    graph.boundaries = graph.boundaries.flatMap(boundary => {
      const surviving = boundary.topics.filter(id => nodes.has(id) && !nodes.get(id).floating);
      const topics = orderedBoundaryTopics(surviving, 'balanced', nodes, parentById) ||
        orderedBoundaryTopics(surviving, 'right', nodes, parentById);
      if (!topics) return [];
      const key = topics.join(',');
      if (groups.has(key)) return [];
      groups.add(key);
      return [{...boundary, topics}];
    });
  }

  function moveRoots(graph, ids, nodes = byId(graph)) {
    const selected = new Set(ids);
    if (selected.has(graph.root_id) || [...selected].some(id => !nodes.has(id))) return [];
    const roots = [], pending = [graph.root_id];
    while (pending.length) {
      const id = pending.pop();
      if (selected.has(id)) {
        roots.push(id);
        continue;
      }
      const children = nodes.get(id).children;
      for (let i = children.length - 1; i >= 0; i -= 1) pending.push(children[i]);
    }
    return roots;
  }

  function moveMany(graph, ids, parentId, before, side) {
    const nodes = byId(graph), parentById = parents(graph), target = nodes.get(parentId);
    const roots = moveRoots(graph, ids, nodes), moving = new Set(roots);
    if (!target || !roots.length || (before && (moving.has(before) || !target.children.includes(before)))) return false;
    for (let ancestorId = parentId; ancestorId; ancestorId = parentById.get(ancestorId)) {
      if (moving.has(ancestorId)) return false;
    }
    const previousParents = new Set(roots.map(id => parentById.get(id)));
    for (const previousId of previousParents) {
      const previous = nodes.get(previousId);
      previous.children = previous.children.filter(id => !moving.has(id));
    }
    const insertAt = before ? target.children.indexOf(before) : target.children.length;
    let targetSide;
    if (parentId === graph.root_id) {
      const originalSide = nodes.get(roots[0]).side;
      const sharedSide = roots.every(id => nodes.get(id).side === originalSide) ? originalSide : undefined;
      targetSide = side || sharedSide || sideFor(nodes, target);
    }
    target.children.splice(insertAt, 0, ...roots);
    for (const id of roots) {
      const node = nodes.get(id);
      delete node.floating;
      if (targetSide) node.side = targetSide;
      else delete node.side;
    }
    for (let ancestorId = parentId; ancestorId; ancestorId = parentById.get(ancestorId)) {
      nodes.get(ancestorId).collapsed = false;
    }
    return true;
  }

  function move(graph, id, parentId, before, side) {
    return moveMany(graph, [id], parentId, before, side);
  }

  // The canvas owns this bounded cache. Geometry and node styles are always
  // recomputed, including when a topic changes level without changing text.
  function measureLines(text, style, measure, cache) {
    const key = cache && JSON.stringify([style.font, style.wrapWidth, text]);
    if (cache?.has(key)) return cache.get(key);
    const lines = [];
    let line = '';
    for (const character of text || ' ') {
      if (character === '\n' || (line && measure(line + character, style.font) > style.wrapWidth)) {
        lines.push(line);
        line = '';
      }
      if (character !== '\n') line += character;
    }
    lines.push(line);
    const result = Object.freeze({
      lines:Object.freeze(lines),
      width:Math.max(...lines.map(value => Math.ceil(measure(value, style.font)))),
    });
    if (cache) {
      if (cache.size >= 1024) cache.delete(cache.keys().next().value);
      cache.set(key, result);
    }
    return result;
  }

  const summaryStyle = {font:'13px "Microsoft YaHei UI", sans-serif', wrapWidth:240, lineHeight:18};

  function layout(graph, measure, strokeWidth = 2, cache) {
    const nodes = byId(graph), root = nodes.get(graph.root_id), boxes = new Map(), links = [];
    const gap = 22, step = 64;
    const framed = new Set((graph.boundaries || []).flatMap(item => item.topics));
    function size(node, side, color, level) {
      const style = nodeAppearance(graph, level, node);
      const {lines, width} = measureLines(node.text, style, measure, cache);
      const box = {
        node, side, color, lines, level, style,
        width:Math.max(!node.text && level === 'root' ? 224 : style.minWidth,
          width + style.padX * 2),
        height:lines.length * style.lineHeight + style.padY * 2,
      };
      if (node.summary) {
        const summary = measureLines(node.summary, summaryStyle, measure, cache);
        box.summary = {lines:summary.lines, wrapWidth:summaryStyle.wrapWidth, width:Math.max(48, summary.width + 16),
          height:summary.lines.length * summaryStyle.lineHeight + 10};
      }
      boxes.set(node.id, box);
      return box;
    }
    const vertical = graph.layout === 'down';
    function span(group) {
      return group.reduce((sum, item) => sum + item.total, 0) + gap * Math.max(0, group.length - 1);
    }
    function measureBranch(id, side, color, level) {
      const node = nodes.get(id), box = size(node, side, color, level);
      box.children = node.collapsed ? [] : node.children.map(child => measureBranch(child, side, color, 'topic'));
      // Brackets extend along the growth axis. On the other axis the label
      // and frame must fit in this subtree's slot, even when it is folded.
      box.total = Math.max(vertical ? box.width : box.height, span(box.children));
      if (node.boundary) box.total += 16;
      if (box.summary) box.total = Math.max(box.total, vertical ? box.summary.width : box.summary.height);
      if (framed.has(id)) box.total += 16;
      return box;
    }
    function connectionY(box) {
      return box.y + (box.style.underline ? box.height - strokeWidth / 2 : box.height / 2);
    }
    function place(parent, group, center) {
      let start = center - span(group) / 2;
      for (const box of group) {
        const middle = start + box.total / 2;
        if (vertical) {
          box.x = middle - box.width / 2;
          box.y = parent.y + parent.height + step;
          links.push({x1:parent.x + parent.width / 2, y1:parent.style.underline ? connectionY(parent) : parent.y + parent.height,
            x2:middle, y2:box.y, vertical:true, color:box.color});
        } else {
          const right = box.side === 'right';
          box.x = right ? parent.x + parent.width + step : parent.x - step - box.width;
          box.y = middle - box.height / 2;
          const x1 = right ? parent.x + parent.width : parent.x;
          const x2 = right ? box.x : box.x + box.width;
          links.push({x1, y1:connectionY(parent), x2, y2:connectionY(box), color:box.color});
        }
        place(box, box.children, middle);
        start += box.total + gap;
      }
    }
    const center = size(root, 'right', -1, 'root');
    center.x = -center.width / 2;
    center.y = -center.height / 2;
    const branches = [], floatingBoxes = [];
    root.children.forEach((id, index) => {
      const node = nodes.get(id);
      if (root.collapsed && !node.floating) return;
      const side = graph.layout === 'balanced' ? node.side : graph.layout;
      const box = measureBranch(id, side, index % 6, 'branch');
      if (node.floating) {
        Object.assign(box, node.floating);
        place(box, box.children, vertical ? box.x + box.width / 2 : box.y + box.height / 2);
        floatingBoxes.push(box, ...branch(nodes, id).slice(1).map(child => boxes.get(child)).filter(Boolean));
      } else branches.push(box);
    });
    function placeRootBranches(group) {
      const linkStart = links.length;
      place(center, group, 0);
      if (!floatingBoxes.length) return;
      const axis = vertical ? 'x' : 'y', extent = vertical ? 'width' : 'height';
      const cross = vertical ? 'y' : 'x', depth = vertical ? 'height' : 'width';
      const blocked = [];
      const pending = [...group];
      while (pending.length) {
        const box = pending.pop();
        pending.push(...box.children);
        for (const fixed of floatingBoxes) {
          if (box[cross] >= fixed[cross] + fixed[depth] || fixed[cross] >= box[cross] + box[depth]) continue;
          blocked.push([fixed[axis] - box[axis] - box[extent] - gap, fixed[axis] + fixed[extent] - box[axis] + gap]);
        }
      }
      if (!blocked.some(([start, end]) => start < 0 && end > 0)) return;
      // Find the nearest offset outside the overlapping intervals around zero.
      blocked.sort((a, b) => a[0] - b[0]);
      let start = blocked[0][0], end = blocked[0][1];
      for (const [nextStart, nextEnd] of blocked.slice(1)) {
        if (nextStart >= end) {
          if (end > 0) break;
          start = nextStart;
          end = nextEnd;
        } else end = Math.max(end, nextEnd);
      }
      links.length = linkStart;
      place(center, group, Math.abs(start) < end ? start : end);
    }
    if (vertical) placeRootBranches(branches);
    else {
      placeRootBranches(branches.filter(box => box.side === 'left'));
      placeRootBranches(branches.filter(box => box.side === 'right'));
    }
    const visible = [...boxes.values()];
    const underlines = visible.filter(box => box.style.underline).map(box => ({
      x1:box.x, x2:box.x + box.width, y:connectionY(box), color:box.color,
    }));
    return {boxes, links, underlines, strokeWidth, minX:Math.min(...visible.map(b => b.x)), minY:Math.min(...visible.map(b => b.y)), maxX:Math.max(...visible.map(b => b.x + b.width)), maxY:Math.max(...visible.map(b => b.y + b.height))};
  }

  const model = {copy, byId, parents, branch, sideFor, boundaryTopics, pruneBoundaries,
    move, moveRoots, moveMany, layout, appearance, nodeAppearance, themes, fonts};
  global.Workbench ||= {};
  global.Workbench.mindMapModel = model;
  if (typeof module !== 'undefined') module.exports = model;
})(typeof window === 'undefined' ? globalThis : window);
