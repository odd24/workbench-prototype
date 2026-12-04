(function (global) {
  'use strict';
  const font = '13px "Microsoft YaHei UI", sans-serif';
  function layout(graph, geometry, measure) {
    const curves = [];
    for (const relation of graph.relationships || []) {
      const from = geometry.boxes.get(relation.from), to = geometry.boxes.get(relation.to);
      if (!from || !to) continue;
      const ax = from.x + from.width / 2, ay = from.y + from.height / 2;
      const bx = to.x + to.width / 2, by = to.y + to.height / 2;
      const dx = bx - ax, dy = by - ay, distance = Math.hypot(dx, dy) || 1;
      const bend = Math.min(96, Math.max(36, distance / 5));
      const cx = (ax + bx) / 2 + dy / distance * bend;
      const cy = (ay + by) / 2 - dx / distance * bend;
      function edge(x, y, box) {
        const factor = Math.max(1, Math.abs(cx - x) * 2 / box.width, Math.abs(cy - y) * 2 / box.height);
        return [x + (cx - x) / factor, y + (cy - y) / factor];
      }
      const [x1, y1] = edge(ax, ay, from), [x2, y2] = edge(bx, by, to);
      const x = (x1 + 2 * cx + x2) / 4, y = (y1 + 2 * cy + y2) / 4;
      const width = measure(relation.label, font);
      geometry.minX = Math.min(geometry.minX, x - width / 2, cx);
      geometry.maxX = Math.max(geometry.maxX, x + width / 2, cx);
      geometry.minY = Math.min(geometry.minY, y - 16, cy);
      geometry.maxY = Math.max(geometry.maxY, y + 8, cy);
      curves.push({relation, x1, y1, x2, y2, cx, cy, x, y});
    }
    return curves;
  }
  function svg(type) { return document.createElementNS('http://www.w3.org/2000/svg', type); }
  function element({relation, x1, y1, x2, y2, cx, cy, x, y}, editable) {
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
      const label = svg('text');
      label.setAttribute('x', x);
      label.setAttribute('y', y - 4);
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
      ctx.strokeText(relation.label, x, y - 4);
      ctx.fillStyle = ink;
      ctx.fillText(relation.label, x, y - 4);
    }
    ctx.restore();
  }
  global.Workbench.mindMapRelations = {layout, element, paint};
})(window);
