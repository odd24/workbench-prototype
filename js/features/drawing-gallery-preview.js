(function (global) {
  'use strict';

  const maxActive = 3, maxCached = 64;
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  const identity = (kind, id) => JSON.stringify([kind, id]);
  const theme = () => document.body.classList.contains('dark') ? 'dark' : 'light';

  // Fit saved content, independent of the editor's zoom, pan, selection and drafts.
  function fit(ctx, {minX, minY, maxX, maxY}, {width, height, ratio}) {
    const scale = Math.min(1.15, width * .9 / (maxX - minX), height * .8 / (maxY - minY));
    if (!(scale > 0)) throw new Error('图形范围无效');
    ctx.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
    ctx.scale(scale * ratio, scale * ratio);
    ctx.translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineCap = 'round';
    return scale;
  }

  function paintMind(ctx, graph, size, token) {
    const {mindMapModel, mindMapGroup, mindMapRelations, mindMap} = global.Workbench;
    let font;
    const measure = (value, next) => {
      if (font !== next) font = ctx.font = next;
      return ctx.measureText(value).width;
    };
    const geometry = mindMapModel.layout(graph, measure);
    const groups = mindMapGroup.layout(graph, geometry);
    geometry.groups = groups;
    const relations = mindMapRelations.layout(graph, geometry, measure);
    const preset = mindMapModel.themes.find(item => item.id === graph.theme)?.colors || [];
    const palette = graph.palette?.colors || preset.slice(1);
    const root = preset[0] || token('--mind-root-fill', '#273b68');
    const paper = color(graph.palette?.background, token('--mind-paper', '#ffffff'));
    let ink = token('--mind-text', '#273346');
    if (graph.palette?.background) {
      const [r, g, b] = paper.slice(1).match(/../g).map(value => parseInt(value, 16));
      ink = .299 * r + .587 * g + .114 * b > 145 ? '#181c24' : '#fff';
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    const branch = index => color(palette[index], token('--mind-branch-' + index, '#557acc'));
    const scale = fit(ctx, geometry, size);
    mindMapGroup.paint(ctx, groups, ink, paper, 'boundaries');
    ctx.lineWidth = Math.max(geometry.strokeWidth, .9 / scale);
    for (const link of geometry.links) {
      ctx.strokeStyle = branch(link.color);
      ctx.beginPath();
      ctx.moveTo(link.x1, link.y1);
      ctx.bezierCurveTo(...mindMap.curve(link), link.x2, link.y2);
      ctx.stroke();
    }
    mindMapRelations.paint(ctx, relations, ink, paper);
    for (const {x, y, width, height, level, style, lines, color:index} of geometry.boxes.values()) {
      if (style.fill || !style.underline) {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, style.radius);
        ctx.fillStyle = style.fill || (level === 'root' ? root : token('--mind-branch-fill-' + index, '#e6edfc'));
        if (palette[index] && !style.fill) {
          ctx.fillStyle = paper;
          ctx.fill();
          ctx.fillStyle = branch(index);
          ctx.globalAlpha = .25;
        }
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (style.size * scale < 4) continue;
      ctx.fillStyle = style.ink || (level === 'root' && !style.underline ? '#fff' : ink);
      ctx.font = style.font;
      ctx.textAlign = style.align;
      const left = x + (style.align === 'center' ? width / 2 : style.padX);
      lines.forEach((line, i) => ctx.fillText(line, left, y + style.padY + (i + .5) * style.lineHeight));
    }
    for (const {x1, x2, y, color:index} of geometry.underlines) {
      ctx.strokeStyle = index === -1 ? root : branch(index);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
    }
    mindMapGroup.paint(ctx, groups, ink, paper, 'summaries');
  }

  function paintConcept(ctx, graph, size, token, {conceptMapGeometry, conceptEdgeLanes}) {
    const {nodes, edges} = graph;
    if (!Array.isArray(edges) || edges.length > 1000) throw new Error('概念图关系无效');
    if (!nodes.every(node => [node.x, node.y, node.width, node.height].every(Number.isFinite) &&
        node.width > 0 && node.height > 0)) throw new Error('概念图节点位置无效');
    const byId = new Map(nodes.map(node => [node.id, node]));
    const bounds = {
      minX:Math.min(...nodes.map(node => node.x)), minY:Math.min(...nodes.map(node => node.y)),
      maxX:Math.max(...nodes.map(node => node.x + node.width)), maxY:Math.max(...nodes.map(node => node.y + node.height)),
    };
    const scale = fit(ctx, bounds, size);
    const ink = token('--text', '#213044'), paper = token('--surface-2', '#f8fafb');
    for (const edge of edges) {
      const to = byId.get(edge.to), path = conceptMapGeometry(byId.get(edge.from), to);
      if (!path || (edge.route_colors && (!Array.isArray(edge.route_colors) || edge.route_colors.length > 6))) {
        throw new Error('概念图连线无效');
      }
      const arrow = edge.arrowhead || (to.type === 'linking_phrase' ? 'none' : 'to');
      const angle = Math.atan2(path.end.y - path.start.y, path.end.x - path.start.x);
      for (const lane of conceptEdgeLanes(edge, path)) {
        ctx.save();
        ctx.translate(lane.x, lane.y);
        ctx.lineWidth = Math.max(1.35, .8 / scale);
        ctx.strokeStyle = lane.color;
        if (edge.dashed) ctx.setLineDash([6, 5]);
        ctx.stroke(new Path2D(path.d));
        for (const end of ['from', 'to']) {
          if (arrow !== 'both' && arrow !== end) continue;
          const {x, y} = end === 'from' ? path.start : path.end;
          const direction = angle + (end === 'from' ? Math.PI : 0);
          ctx.fillStyle = lane.color;
          ctx.beginPath();
          ctx.moveTo(x, y);
          for (const a of [direction - .45, direction + .45]) ctx.lineTo(x - 8 * Math.cos(a), y - 8 * Math.sin(a));
          ctx.fill();
        }
        ctx.restore();
      }
      if (edge.label && scale * 11 >= 4) {
        ctx.fillStyle = ink;
        ctx.font = '11px "Microsoft YaHei UI", sans-serif';
        ctx.fillText(edge.label.slice(0, 40), path.mid.x, path.mid.y - 8, Math.max(54, Math.abs(path.end.x - path.start.x)));
      }
    }
    for (const node of nodes) {
      const {x, y, width, height} = node;
      const phrase = node.type === 'linking_phrase';
      const radius = node.shape === 'pill' || node.shape === 'ellipse' ? height / 2 : node.shape === 'rectangle' ? 2 : 5;
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, radius);
      ctx.fillStyle = phrase ? paper : color(node.color, '#f4f8fa');
      ctx.fill();
      if (!phrase) {
        ctx.lineWidth = Math.max(1, .8 / scale);
        ctx.strokeStyle = color(node.border_color, '#9eb4c7');
        ctx.stroke();
      }
      const fontSize = Math.max(10, Math.min(32, Number(node.font_size) || 13));
      if (fontSize * scale < 4) continue;
      ctx.font = `${[600, 700].includes(node.font_weight) ? node.font_weight : 400} ${fontSize}px "Microsoft YaHei UI", sans-serif`;
      ctx.fillStyle = phrase ? ink : color(node.text_color, '#213044');
      ctx.fillText(node.text.slice(0, 40), x + width / 2, y + height / 2, width - (phrase ? 4 : 12));
    }
  }

  function draw({host, item, size}, graph, options) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(size.width * size.ratio);
    canvas.height = Math.round(size.height * size.ratio);
    canvas.setAttribute('aria-hidden', 'true');
    const ctx = canvas.getContext('2d');
    const style = getComputedStyle(host);
    const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    if (item.kind === 'mind') paintMind(ctx, graph, size, token);
    else paintConcept(ctx, graph, size, token, options);
    return canvas;
  }

  function create(options) {
    const {api, onStale, currentSpace = () => global.workbenchDataDir} = options;
    const cache = new Map(), pending = new Set(), cards = new Map(), stale = new Set();
    let active = 0, space, observer, resize, changes;

    function valid(job) {
      const {host, item, revision, size} = job;
      return cards.get(host) === job && host.isConnected && currentSpace() === space &&
        host.dataset.galleryPreview === item.id && host.dataset.kind === item.kind && item.revision === revision &&
        host.clientWidth === size.width && host.clientHeight === size.height && size.theme === theme();
    }

    function show(job, canvas) {
      cache.delete(job.key);
      cache.set(job.key, canvas);
      if (cache.size > maxCached) cache.delete(cache.keys().next().value);
      stale.delete(job.identity);
      job.host.replaceChildren(canvas);
      job.host.dataset.previewState = 'ready';
    }

    function fail(job, reason) {
      job.host.textContent = job.label + ' · ' + reason;
      job.host.dataset.previewState = 'error';
    }

    async function load(job) {
      active++;
      const {item} = job;
      const mind = item.kind === 'mind';
      job.controller = new AbortController();
      try {
        const path = (mind ? '/mind-maps/' : '/concept-maps/') + encodeURIComponent(item.id);
        const graph = await api(path, {signal:job.controller.signal});
        if (!valid(job)) return;
        if (graph.id !== item.id || !graph.revision) return fail(job, '预览不可用');
        if (graph.revision !== job.revision) {
          fail(job, '图已更新');
          // A second mismatch after the automatic refresh must not start a refresh loop.
          if (!stale.has(job.identity)) {
            stale.add(job.identity);
            await onStale?.();
          }
          return;
        }
        if (!(mind ? [1, 2, 3].includes(graph.version) : [undefined, 1, 2].includes(graph.version))) return fail(job, '暂不支持此版本');
        if (!Array.isArray(graph.nodes) || graph.nodes.length > 500) return fail(job, '预览不可用');
        if (!graph.nodes.length) return fail(job, '空白图');
        show(job, draw(job, graph, options));
      } catch {
        if (valid(job)) fail(job, '预览加载失败');
      } finally {
        job.controller = null;
        active--;
        pump();
      }
    }

    function pump() {
      while (pending.size && active < maxActive) {
        const job = pending.values().next().value;
        pending.delete(job);
        if (valid(job)) load(job);
      }
    }

    function release(job) {
      pending.delete(job);
      job.controller?.abort();
      // Cached canvases must not keep detached cards and their listeners alive.
      job.host.textContent = job.label;
      delete job.host.dataset.previewState;
    }

    function update(host, visible) {
      const old = cards.get(host);
      if (!old || currentSpace() !== space || (!visible && !old.key)) return;
      const width = host.clientWidth, height = host.clientHeight;
      const size = {width, height, theme:theme(), ratio:Math.min(2, 640 / width, 360 / height)};
      const {item, label, identity, revision} = old;
      const key = visible && width && height ? JSON.stringify([space, identity, revision, size]) : null;
      if (key === old.key) return;
      if (old.key) release(old);
      const job = {host, item, identity, label, revision, size, key};
      cards.set(host, job);
      if (!key || !valid(job)) return;
      if (cache.has(key)) return show(job, cache.get(key));
      host.dataset.previewState = 'loading';
      pending.add(job);
      pump();
    }

    function disconnect() {
      observer?.disconnect();
      resize?.disconnect();
      changes?.disconnect();
      observer = resize = changes = null;
      for (const job of cards.values()) if (job.key) release(job);
      cards.clear();
    }

    function clear() {
      disconnect();
      cache.clear();
      stale.clear();
    }

    function observe(root, items, nextSpace) {
      if (nextSpace !== space) clear();
      else disconnect();
      space = nextSpace;
      const byId = new Map(items.map(item => [identity(item.kind, item.id), item]));
      if (!global.IntersectionObserver || !global.ResizeObserver || !global.MutationObserver) {
        for (const host of root.querySelectorAll('[data-gallery-preview]')) {
          fail({host, label:host.textContent}, '浏览器不支持预览');
        }
        return;
      }
      resize = new ResizeObserver((entries, source) => {
        if (resize === source) for (const {target} of entries) update(target, true);
      });
      changes = new MutationObserver((entries, source) => {
        if (changes === source) for (const job of cards.values()) if (job.key) update(job.host, true);
      });
      changes.observe(document.body, {attributes:true, attributeFilter:['class']});
      observer = new IntersectionObserver((entries, source) => {
        if (observer !== source) return;
        for (const {target, intersectionRatio} of entries) {
          if (intersectionRatio > 0) resize.observe(target);
          else resize.unobserve(target);
          update(target, intersectionRatio > 0);
        }
      }, {threshold:.0001});
      for (const host of root.querySelectorAll('[data-gallery-preview]')) {
        const id = identity(host.dataset.kind, host.dataset.galleryPreview), item = byId.get(id);
        if (!item || item.available === false || !['mind', 'concept'].includes(item.kind)) continue;
        const job = {host, item, identity:id, label:item.kind === 'mind' ? '思维导图' : '概念图', revision:item.revision, key:null};
        if (!item.revision) {
          fail(job, '预览不可用');
          continue;
        }
        cards.set(host, job);
        observer.observe(host);
      }
    }

    return {observe, disconnect, clear, stats:() => ({active, queued:pending.size, cached:cache.size})};
  }

  global.Workbench.drawingGalleryPreview = {create};
})(window);
