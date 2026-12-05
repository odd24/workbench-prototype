(function (global) {
  'use strict';
  const font = '13px "Microsoft YaHei UI", sans-serif';
  const lineHeight = 18;
  const maximumLineWidth = 240;
  const svg = type => document.createElementNS('http://www.w3.org/2000/svg', type);

  function include(bounds, x, y, right, bottom) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.maxX = Math.max(bounds.maxX, right);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxY = Math.max(bounds.maxY, bottom);
  }

  function summaryLines(value, measure) {
    const lines = [''];
    for (const character of value) {
      const current = lines.at(-1);
      if (character === '\n' || current && measure(current + character, font) > maximumLineWidth) {
        lines.push(character === '\n' ? '' : character);
      } else lines[lines.length - 1] += character;
    }
    return lines;
  }

  function layout(graph, geometry, measure) {
    const boundaries = [], summaries = [];
    const parents = new Map(graph.nodes.flatMap(node => node.children.map(id => [id, node.id])));
    const shared = new Map();
    for (const item of graph.boundaries || []) {
      const parent = parents.get(item.topics[0]);
      if (!shared.has(parent)) shared.set(parent, []);
      shared.get(parent).push(item);
    }
    function addBoundary(id, bounds) {
      include(bounds, bounds.minX - 8, bounds.minY - 8, bounds.maxX + 8, bounds.maxY + 8);
      boundaries.unshift({id, x:bounds.minX, y:bounds.minY, width:bounds.maxX - bounds.minX, height:bounds.maxY - bounds.minY});
    }
    function branch(id) {
      const box = geometry.boxes.get(id);
      if (!box) return null;
      const bounds = {minX:box.x, minY:box.y, maxX:box.x + box.width, maxY:box.y + box.height};
      const childBranches = new Map();
      for (const child of box.node.children) {
        const childBounds = branch(child);
        if (!childBounds) continue;
        childBranches.set(child, childBounds);
        include(bounds, childBounds.minX, childBounds.minY, childBounds.maxX, childBounds.maxY);
      }
      if (shared.has(id)) {
        const sides = new Map();
        for (const child of childBranches.keys()) {
          const childBox = geometry.boxes.get(child);
          if (childBox.node.floating) continue;
          if (!sides.has(childBox.side)) sides.set(childBox.side, []);
          sides.get(childBox.side).push(child);
        }
        for (const item of shared.get(id)) {
          const members = new Set(item.topics);
          for (const siblings of sides.values()) {
            let combined;
            for (const child of [...siblings, null]) {
              if (members.has(child)) {
                const member = childBranches.get(child);
                if (combined) include(combined, member.minX, member.minY, member.maxX, member.maxY);
                else combined = {...member};
              } else if (combined) {
                addBoundary(item.id, combined);
                include(bounds, combined.minX, combined.minY, combined.maxX, combined.maxY);
                combined = null;
              }
            }
          }
        }
      }
      if (box.node.boundary) addBoundary(id, bounds);
      if (box.node.summary) {
        const lines = summaryLines(box.node.summary, measure);
        const width = Math.max(48, ...lines.map(line => measure(line, font) + 16));
        const height = lines.length * lineHeight + 10;
        const left = box.side === 'left', down = graph.layout === 'down';
        const x = down ? (bounds.minX + bounds.maxX - width) / 2 : left ? bounds.minX - width - 22 : bounds.maxX + 22;
        const y = down ? bounds.maxY + 22 : (bounds.minY + bounds.maxY - height) / 2;
        const middleX = (bounds.minX + bounds.maxX) / 2, middleY = (bounds.minY + bounds.maxY) / 2;
        const bracket = down
          ? [[bounds.minX, bounds.maxY + 6], [bounds.minX, bounds.maxY + 12], [bounds.maxX, bounds.maxY + 12], [bounds.maxX, bounds.maxY + 6]]
          : [[left ? bounds.minX - 6 : bounds.maxX + 6, bounds.minY],
            [left ? bounds.minX - 12 : bounds.maxX + 12, bounds.minY],
            [left ? bounds.minX - 12 : bounds.maxX + 12, bounds.maxY],
            [left ? bounds.minX - 6 : bounds.maxX + 6, bounds.maxY]];
        const stem = down ? [[middleX, bounds.maxY + 12], [middleX, y]]
          : [[left ? bounds.minX - 12 : bounds.maxX + 12, middleY], [left ? x + width : x, middleY]];
        summaries.push({id, x, y, width, height, lines, bracket, stem, left:!down && left, value:box.node.summary});
        include(bounds, x, y, x + width, y + height);
      }
      return bounds;
    }
    const bounds = branch(graph.root_id);
    if (boundaries.length || summaries.length) include(geometry, bounds.minX - 2, bounds.minY - 2, bounds.maxX + 2, bounds.maxY + 2);
    return {boundaries, summaries};
  }

  function rectangle({x, y, width, height}, radius) {
    const shape = svg('rect');
    for (const [attribute, value] of Object.entries({x, y, width, height, rx:radius})) shape.setAttribute(attribute, value);
    return shape;
  }

  function elements(groups, ink, paper, {interactive, selected, editor, measure} = {}) {
    const boundaries = groups.boundaries.map(item => {
      const shape = rectangle(item, 12);
      shape.dataset.boundary = item.id;
      shape.setAttribute('fill', ink);
      shape.setAttribute('fill-opacity', '.05');
      shape.setAttribute('stroke', ink);
      shape.setAttribute('stroke-opacity', '.72');
      shape.setAttribute('stroke-dasharray', '6 4');
      return shape;
    });
    const summaries = groups.summaries.map(item => {
      const group = svg('g'), shape = rectangle(item, 6);
      group.dataset.summary = item.id;
      shape.classList.add('mind-map-summary-box');
      if (interactive && editor?.id !== item.id) {
        group.tabIndex = 0;
        group.setAttribute('role', 'button');
        group.setAttribute('aria-label', '概要：' + item.value);
        group.setAttribute('aria-pressed', String(selected === item.id));
      }
      shape.setAttribute('fill', paper);
      shape.setAttribute('stroke', ink);
      for (const points of [item.bracket, item.stem]) {
        const line = svg('polyline');
        line.setAttribute('points', points.map(point => point.join(',')).join(' '));
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke', ink);
        line.classList.add('mind-map-summary-line');
        if (group.hasAttribute('role')) {
          const hit = line.cloneNode();
          hit.setAttribute('class', 'mind-map-summary-hit');
          group.append(hit);
        }
        group.append(line);
      }
      group.append(shape);
      if (editor?.id === item.id) {
        const field = svg('foreignObject');
        const {input} = editor;
        for (const attribute of ['x', 'y', 'width', 'height']) field.setAttribute(attribute, item[attribute]);
        input.oninput = () => {
          let textWidth = 0;
          for (const line of input.value.split('\n')) {
            textWidth = Math.max(textWidth, measure(line, font));
            if (textWidth >= maximumLineWidth) break;
          }
          const width = Math.max(item.width, Math.ceil(Math.min(textWidth, maximumLineWidth)) + 17);
          const maximumHeight = Math.max(item.height, 12 * lineHeight + 10);
          field.setAttribute('width', width);
          if (item.left) field.setAttribute('x', item.x + item.width - width);
          field.setAttribute('height', item.height);
          input.style.overflowY = 'hidden';
          const contentHeight = input.scrollHeight + 2;
          field.setAttribute('height', Math.min(maximumHeight, contentHeight));
          input.style.overflowY = contentHeight > maximumHeight ? 'auto' : 'hidden';
        };
        field.append(input);
        group.append(field);
        return group;
      }
      for (const [index, line] of item.lines.entries()) {
        const text = svg('text');
        text.setAttribute('x', item.x + 8);
        text.setAttribute('y', item.y + 5 + (index + .5) * lineHeight);
        text.setAttribute('dominant-baseline', 'central');
        text.setAttribute('fill', ink);
        text.style.font = font;
        text.textContent = line;
        group.append(text);
      }
      return group;
    });
    return {boundaries, summaries};
  }

  function paint(ctx, groups, ink, paper, layer) {
    ctx.save();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    if (layer === 'boundaries') {
      ctx.fillStyle = ink;
      ctx.setLineDash([6, 4]);
      for (const {x, y, width, height} of groups.boundaries) {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, 12);
        ctx.globalAlpha = .05;
        ctx.fill();
        ctx.globalAlpha = .72;
        ctx.stroke();
      }
    } else {
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const {x, y, width, height, bracket, stem, lines} of groups.summaries) {
        for (const points of [bracket, stem]) {
          ctx.beginPath();
          ctx.moveTo(...points[0]);
          for (const point of points.slice(1)) ctx.lineTo(...point);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, 6);
        ctx.fillStyle = paper;
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = ink;
        lines.forEach((line, index) => ctx.fillText(line, x + 8, y + 5 + (index + .5) * lineHeight));
      }
    }
    ctx.restore();
  }

  global.Workbench.mindMapGroup = {layout, elements, paint};
})(window);
