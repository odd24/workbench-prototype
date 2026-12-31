(function (global) {
  'use strict';
  const font = '13px "Microsoft YaHei UI", sans-serif';
  function route(relation, from, to, bend) {
    const ax = from.x + from.width / 2, ay = from.y + from.height / 2;
    const bx = to.x + to.width / 2, by = to.y + to.height / 2;
    const dx = bx - ax, dy = by - ay, distance = Math.hypot(dx, dy) || 1;
    const cx = (ax + bx) / 2 + dy / distance * bend;
    const cy = (ay + by) / 2 - dx / distance * bend;
    function edge(x, y, box) {
      const factor = Math.max(1, Math.abs(cx - x) * 2 / box.width, Math.abs(cy - y) * 2 / box.height);
      return [x + (cx - x) / factor, y + (cy - y) / factor];
    }
    const [x1, y1] = edge(ax, ay, from), [x2, y2] = edge(bx, by, to);
    return {relation, x1, y1, x2, y2, cx, cy};
  }

  // Subdivide only the parts of the quadratic whose hull overlaps the obstacle.
  function crosses(box, x1, y1, cx, cy, x2, y2, depth = 0) {
    if (Math.max(x1, cx, x2) < box.x - 3 || Math.min(x1, cx, x2) > box.x + box.width + 3 ||
        Math.max(y1, cy, y2) < box.y - 3 || Math.min(y1, cy, y2) > box.y + box.height + 3) return false;
    const x = (x1 + 2 * cx + x2) / 4, y = (y1 + 2 * cy + y2) / 4;
    if (depth >= 10 || x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) return true;
    return crosses(box, x1, y1, (x1 + cx) / 2, (y1 + cy) / 2, x, y, depth + 1) ||
      crosses(box, x, y, (x2 + cx) / 2, (y2 + cy) / 2, x2, y2, depth + 1);
  }

  function position(curve, width, height, obstacles) {
    for (const t of [.5, .34, .66, .2, .8]) {
      const u = 1 - t;
      const x = u * u * curve.x1 + 2 * u * t * curve.cx + t * t * curve.x2;
      const y = u * u * curve.y1 + 2 * u * t * curve.cy + t * t * curve.y2;
      if (!width || !obstacles.some(box => x + width / 2 + 3 > box.x && x - width / 2 - 3 < box.x + box.width &&
          y + height / 2 + 3 > box.y && y - height / 2 - 3 < box.y + box.height)) return {x, y};
    }
    return null;
  }

  function layout(graph, geometry, measure) {
    const curves = [];
    if (!graph.relationships?.length) return curves;
    const obstacles = [...geometry.boxes.values(), ...(geometry.groups?.summaries || [])];
    const labels = [...obstacles, ...(geometry.groups?.boundaries || [])];
    for (const relation of graph.relationships) {
      const from = geometry.boxes.get(relation.from), to = geometry.boxes.get(relation.to);
      if (!from || !to) continue;
      const width = relation.label ? Math.ceil(measure(relation.label, font)) + 8 : 0;
      const height = relation.label ? 22 : 0;
      const bend = Math.min(96, Math.max(36, Math.hypot(to.x - from.x, to.y - from.y) / 5));
      let best, score = Infinity;
      for (const amount of [bend, -bend, 110, -110, 180, -180, 320, -320, 540, -540]) {
        const curve = route(relation, from, to, amount);
        const {x1, y1, cx, cy, x2, y2} = curve;
        const blocked = obstacles.some(box => box !== from && box !== to && crosses(box, x1, y1, cx, cy, x2, y2));
        const label = position(curve, width, height, labels);
        const cost = (blocked ? 1 : 0) + (label ? 0 : 2);
        if (cost < score) {
          best = {...curve, width, height, x:(x1 + 2 * cx + x2) / 4, y:(y1 + 2 * cy + y2) / 4, ...label};
          score = cost;
        }
        if (!score) break;
      }
      const {x, y, cx, cy} = best;
      if (width) labels.push({x:x - width / 2, y:y - height / 2, width, height});
      geometry.minX = Math.min(geometry.minX, x - width / 2, cx - 4);
      geometry.maxX = Math.max(geometry.maxX, x + width / 2, cx + 4);
      geometry.minY = Math.min(geometry.minY, y - height / 2, cy - 4);
      geometry.maxY = Math.max(geometry.maxY, y + height / 2, cy + 4);
      curves.push(best);
    }
    return curves;
  }
  function svg(type) { return document.createElementNS('http://www.w3.org/2000/svg', type); }
  function element({relation, x1, y1, x2, y2, cx, cy, x, y, width, height}, editable) {
    const group = svg('g'), path = svg('path'), hit = svg('path'), title = svg('title');
    group.dataset.relation = relation.id;
    group.setAttribute('aria-label', relation.label || '联系线');
    if (editable) {
      group.setAttribute('role', 'button');
      group.setAttribute('tabindex', '0');
    }
    title.textContent = (relation.label || '联系线') + ' · 点击编辑，右键删除';
    path.setAttribute('d', `M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}`);
    hit.setAttribute('d', path.getAttribute('d'));
    hit.classList.add('mind-map-relation-hit');
    group.append(title, hit, path);
    if (relation.label) {
      const area = svg('rect');
      area.setAttribute('x', x - width / 2);
      area.setAttribute('y', y - height / 2);
      area.setAttribute('width', width);
      area.setAttribute('height', height);
      area.setAttribute('fill', 'transparent');
      area.setAttribute('pointer-events', editable ? 'all' : 'none');
      group.append(area);
      const label = svg('text');
      label.setAttribute('dominant-baseline', 'central');
      label.setAttribute('x', x);
      label.setAttribute('y', y);
      label.setAttribute('text-anchor', 'middle');
      label.textContent = relation.label;
      group.append(label);
    }
    return group;
  }
  function paint(ctx, curves, ink, paper) {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const {relation, x1, y1, x2, y2, cx, cy, x, y} of curves) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cx, cy, x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = paper;
      ctx.lineWidth = 3;
      ctx.strokeText(relation.label, x, y);
      ctx.fillStyle = ink;
      ctx.fillText(relation.label, x, y);
    }
    ctx.restore();
  }
  global.Workbench.mindMapRelations = {layout, element, paint};
})(window);
