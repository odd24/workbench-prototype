(function (global) {
  'use strict';

  function create(root, {navigate}) {
    const toggleButton = root.querySelector('[data-action="outline"]');
    const panel = document.createElement('aside');
    panel.className = 'mind-map-outline';
    panel.hidden = true;
    panel.setAttribute('aria-label', '思维导图大纲');
    panel.innerHTML = `
      <header><strong>大纲</strong><button type="button" aria-label="关闭大纲">×</button></header>
      <input type="search" placeholder="查找主题" aria-label="查找主题">
      <div role="list" aria-label="主题列表"></div>
      <p role="status"></p>`;
    root.querySelector('.mind-map-canvas').append(panel);
    const search = panel.querySelector('input');
    const list = panel.querySelector('[role="list"]');
    const message = panel.querySelector('[role="status"]');
    let graph, selected;

    function render() {
      if (panel.hidden || !graph) return;
      const nodes = new Map(graph.nodes.map(node => [node.id, node]));
      const filter = search.value.trim().toLocaleLowerCase();
      const entries = document.createDocumentFragment();
      const stack = [{id:graph.root_id, depth:0}];
      while (stack.length) {
        const {id, depth} = stack.pop();
        const node = nodes.get(id);
        for (let index = node.children.length - 1; index >= 0; index--) {
          stack.push({id:node.children[index], depth:depth + 1});
        }
        if (filter && !node.text.toLocaleLowerCase().includes(filter)) continue;
        const row = document.createElement('div');
        row.setAttribute('role', 'listitem');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.outlineId = id;
        button.style.setProperty('--depth', Math.min(depth, 8));
        button.textContent = node.text || '中心主题';
        button.title = button.textContent;
        if (id === selected) button.setAttribute('aria-current', 'true');
        row.append(button);
        entries.append(row);
      }
      list.replaceChildren(entries);
      message.textContent = list.childElementCount ? '' : '没有匹配的主题';
    }

    function close() {
      panel.hidden = true;
      search.value = '';
      toggleButton.setAttribute('aria-expanded', 'false');
      list.replaceChildren();
    }

    function toggle() {
      if (!panel.hidden) return close();
      panel.hidden = false;
      toggleButton.setAttribute('aria-expanded', 'true');
      render();
      search.focus();
    }

    function go(button) {
      if (!button) return;
      close();
      navigate(button.dataset.outlineId);
    }

    for (const type of ['pointerdown', 'wheel', 'dblclick']) {
      panel.addEventListener(type, event => event.stopPropagation());
    }
    panel.addEventListener('click', event => {
      event.stopPropagation();
      if (event.target.closest('header button')) {
        close();
        toggleButton.focus();
      } else go(event.target.closest('[data-outline-id]'));
    });
    search.addEventListener('input', render);
    panel.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      const rows = [...list.querySelectorAll('button')];
      if (event.key === 'Escape') {
        close();
        toggleButton.focus();
      } else if (event.key === 'Enter' && event.target === search) {
        go(rows[0]);
      } else if (rows.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        const index = rows.indexOf(event.target);
        rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
      } else return;
      event.preventDefault();
    });
    root.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'f' ||
          event.target.matches('input,textarea,[contenteditable="true"]') || toggleButton.disabled) return;
      event.preventDefault();
      if (panel.hidden) toggleButton.click();
      else search.focus();
    });
    return {toggle, close, update(value, id) { graph = value; selected = id; render(); }};
  }

  global.Workbench.mindMapOutline = {create};
})(window);
