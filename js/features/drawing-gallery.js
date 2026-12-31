(function (global) {
  'use strict';
  const model = global.Workbench.drawingGalleryModel;
  // A real project can itself be named "@none".
  const encodeOwner = value => value === null ? '@none' : value.replace(/^@/, '@@');
  const decodeOwner = value => value === '@none' ? null : value.replace(/^@@/, '@');
  const labels = {mind:'思维导图', concept:'概念图'};

  function create({dom, api, dialogs, appState, categoryCommand, mindMapFeature, openConceptMap, closeMenus,
    conceptMapGeometry, conceptEdgeLanes}) {
    const {$, $$, escapeHtml:esc, safeColor} = dom;
    const root = $('#conceptMapLibrary'), search = $('#conceptMapSearch');
    const options = $('#drawingOptions'), results = $('[data-gallery-results]', root);
    const failure = $('#galleryError'), notice = $('#drawingNotice');
    let state = model.initial(), data, space, session = 0, generation = 0;
    let active = false, locked = false, anchor, created = false, composing = false;
    const live = () => active && space === global.workbenchDataDir;
    const read = () => ({data, state, session, active:live(), render});
    let refreshing = false, refreshDeferred = false;
    const preview = global.Workbench.drawingGalleryPreview.create({
      api, conceptMapGeometry, conceptEdgeLanes,
      onStale() {
        if (live() && !refreshing && !$('#galleryContent').inert) return reload(false, true);
      },
    });
    const forms = global.Workbench.drawingGalleryDialogs.create({
      dom, api, dialogs, categoryCommand, read, reload, open, report:(title, message) => dialogs.notify(title, message, true),
    });

    function projectDot(owner) {
      return owner?.color ? `<i aria-hidden="true" style="background:${safeColor(owner.color)}"></i>` : '';
    }

    function facets(axis, output) {
      const isProject = axis === 'project', counts = isProject ? output.projectCounts : output.categoryCounts;
      const entries = isProject ? data.projects.map(owner => ({...owner, value:encodeOwner(owner.id)}))
        : data.folders[state.kind].map(id => ({id, label:id, value:id}));
      const selected = state[axis];
      if (selected && !entries.some(row => row.id === selected)) {
        entries.unshift({id:selected, value:isProject ? encodeOwner(selected) : selected,
          label:isProject ? '项目不可用 · ' + selected : selected + ' · 此类型无此分类'});
      }
      entries.unshift({id:'', value:'', label:isProject ? '全部项目' : '全部分类'});
      return entries.map(row => ({...row, selected:selected === row.id, count:counts.get(row.id) || 0}));
    }

    const quickLimit = () => root.clientWidth < 520 ? 3 : root.clientWidth < 920 ? 5 : 7;
    let lastLimit;
    function quickButtons(output) {
      const axis = state.axis, project = axis === 'project';
      for (const button of $$('[data-gallery-axis]',root)) button.setAttribute('aria-pressed', button.dataset.galleryAxis === axis);
      $('#manageDrawingCategories').hidden = project;
      const rows = facets(axis, output);
      lastLimit = quickLimit();
      // Preserve catalogue order, but keep empty folders from filling a narrow shortcut bar.
      const includeEmpty = !project && (rows.length <= lastLimit || !output.categoryCounts.size);
      const quick = rows.filter(row => includeEmpty || row.id === '' || row.id === null || row.count || row.selected).slice(0, lastLimit);
      const current = rows.find(row => row.selected);
      if (current && !quick.includes(current)) quick[quick.length-1] = current;
      const extra = rows.filter(row => !quick.includes(row));
      const button = row => `<button type="button" data-quick-${axis}="${esc(row.value)}" aria-pressed="${row.selected}" title="${esc(row.label)}">
        ${projectDot(row)}<span>${row.id === '' ? '全部' : esc(row.label)}</span><small>${row.count}</small></button>`;
      options.innerHTML = quick.map(button).join('') + (!extra.length ? '' : `<details id="galleryMore"><summary>更多${project ? '项目' : '分类'}</summary>
        <div><input type="search" placeholder="查找选项" aria-label="查找更多选项">${extra.map(button).join('')}</div></details>`);
      const other = project ? 'category' : 'project';
      const attrs = project ? 'id="conceptMapCategoryFilter" aria-label="分类"' : 'data-project-filter aria-label="项目"';
      $('#drawingFilter').innerHTML = `<select ${attrs}>${facets(other, output).map(row =>
        `<option value="${esc(row.value)}"${row.selected ? ' selected' : ''}>${esc(row.label)} · ${row.count}</option>`).join('')}</select>`;
    }

    if (global.ResizeObserver) {
      new ResizeObserver(() => {
        if (live() && data && root.clientWidth && lastLimit !== quickLimit()) quickButtons(model.query(data,state));
      }).observe(root);
    }

    function projectSelect(item) {
      const current = item.project_id || null;
      const owners = data.projects.filter(p => !p.missing || p.id === current).map(p => {
        const tooLong = item.kind === 'concept' && [...(p.id || '')].length > 80;
        const name = p.label + (tooLong ? '（项目编号过长）' : '');
        return `<option value="${esc(p.id || '')}"${current === p.id ? ' selected' : ''}${p.missing || tooLong ? ' disabled' : ''}>${esc(name)}</option>`;
      });
      return `<select data-project aria-label="所属项目">${owners.join('')}</select>`;
    }

    let floating;
    function closeCardMenu(restoreFocus = false) {
      if (!floating) return;
      const {trigger, panel, events} = floating;
      floating = null;
      events.abort();
      panel.remove();
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-controls');
      if (restoreFocus) trigger.focus({preventScroll:true});
      if (refreshDeferred) queueMicrotask(resumeRefresh);
    }

    function toggleCardMenu(trigger, item) {
      if (floating?.trigger === trigger) return closeCardMenu(true);
      closeCardMenu();
      if (locked || !item) return;
      const panel = document.createElement('div');
      const events = new AbortController(), {signal} = events;
      floating = {trigger, panel, events, item};
      panel.id = 'drawingCardMenu';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', labels[item.kind] + '操作：' + item.title);
      const summary = item.kind === 'mind'
        ? `${Number(item.node_count)} 个主题 · ${Number(item.edge_count)} 条连线`
        : `${Number(item.node_count)} 个概念 · ${Number(item.relation_count ?? item.edge_count ?? 0)} 个连接词`;
      const choices = data.folders[item.kind].map(name =>
        `<option value="${esc(name)}"${item.category === name ? ' selected' : ''}>${esc(name)}</option>`);
      const missing = data.owners.get(item.project_id)?.missing;
      panel.innerHTML = `<header>${labels[item.kind]} · ${summary}</header>
        ${item.focus_question ? `<p>${esc(item.focus_question)}</p>` : ''}
        <button type="button" data-action="open"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M14 4h6v6m0-6-10 10m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/></svg>打开</button>
        <div>
          <label>所属项目${projectSelect(item)}</label>
          ${missing ? '<small>可换项目，或选「未绑定项目」解除绑定。</small>' : ''}
          <label>所属分类<select data-move>${choices.join('')}</select></label>
        </div>
        <button type="button" data-action="trash"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/></svg>移入回收站</button>`;
      for (const select of $$('select', panel)) select.title = select.selectedOptions[0]?.textContent || '';
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', panel.id);
      // Keep the tab order next to the trigger and the panel out of the grid layout.
      trigger.after(panel);
      if (panel.showPopover) {
        panel.popover = 'manual';
        panel.showPopover();
      }
      function position() {
        const rect = trigger.getBoundingClientRect(), viewport = root.getBoundingClientRect();
        if (rect.bottom <= Math.max(0, viewport.top) || rect.top >= Math.min(innerHeight, viewport.bottom)) {
          return closeCardMenu();
        }
        const gap = 6, edge = 8;
        const above = rect.top - gap - edge, below = innerHeight - rect.bottom - gap - edge;
        const card = trigger.parentElement.getBoundingClientRect();
        panel.style.maxWidth = (rect.right - card.left - edge) + 'px';
        panel.style.maxHeight = Math.max(above, below) + 'px';
        const {width, height} = panel.getBoundingClientRect();
        const top = below >= height || below >= above ? rect.bottom + gap : rect.top - height - gap;
        panel.style.left = Math.max(edge, Math.min(rect.right - width, innerWidth - width - edge)) + 'px';
        panel.style.top = top + 'px';
      }
      const dismiss = event => {
        if (!trigger.contains(event.target) && !panel.contains(event.target)) closeCardMenu();
      };
      document.addEventListener('pointerdown', dismiss, {signal, capture:true});
      document.addEventListener('focusin', dismiss, {signal});
      document.addEventListener('scroll', event => {
        if (!panel.contains(event.target)) position();
      }, {signal, capture:true});
      global.addEventListener('resize', position, {signal});
      position();
      $('button', panel).focus({preventScroll:true});
    }

    function card(item) {
      const tree = item.kind === 'mind', owner = data.owners.get(item.project_id);
      const id = esc(item.id), title = esc(item.title), label = labels[item.kind];
      const date = new Date(item.updated);
      const stamp = Number.isFinite(date.valueOf()) ? date.toLocaleDateString('zh-CN') : '';
      const more = `<button type="button" class="concept-map-card-more" data-drawing-more aria-haspopup="dialog"
        aria-expanded="false" aria-label="管理${label}：${title}">⋯</button>`;
      return `<article class="concept-map-card" data-kind="${item.kind}" data-drawing-id="${id}" ${tree ? 'data-tree' : 'data-concept-map-card'}="${id}">
        <button type="button" class="concept-map-card-open" ${tree ? 'data-action="open"' : `data-open-concept-map="${id}"`} title="${title}">
          ${state.view === 'grid' ? `<span data-gallery-preview="${id}" data-kind="${item.kind}" aria-hidden="true">${label}</span>` : ''}
          <div class="concept-map-card-copy">
            <h3>${title}</h3>
            <span class="gallery-owner">${projectDot(owner)}${esc(owner.label)} · ${esc(item.category)}</span>
            <footer><span>${label}</span><time>${esc(stamp)}</time></footer>
          </div>
        </button>${more}</article>`;
    }

    function render() {
      if (!live() || !data) return;
      closeCardMenu();
      closeMenus();
      const output = model.query(data, state), {visible, filtered, emptyMatches} = output;
      appState.uiState.conceptMapSearch = state.query;
      $('#drawingCount').textContent = visible.length + ' 张';
      $('#galleryKind').value = state.kind;
      $('#conceptMapSortMode').value = state.sort;
      $('#conceptMapSortMode option[value=nodes]').textContent = {mind:'主题数量', concept:'概念数量'}[state.kind] || '节点数量';
      $('#clearConceptMapFilters').hidden = !filtered;
      if (!composing && search.value !== state.query) search.value = state.query;
      quickButtons(output);
      const warnings = !filtered ? data.warnings.map(item =>
        `<p class="mind-map-card-warning" data-gallery-warning="${esc(item.id)}">${esc(item.id)} · ${esc(item.warning)}</p>`).join('') : '';
      const matches = emptyMatches.map(name => `<button class="secondary-button" type="button" data-empty-folder="${esc(name)}">在「${esc(name)}」新建图</button>`).join('');
      const empty = filtered ? '没有符合条件的图' : data.warnings.length ? '暂无可用图' : '还没有图';
      const terms = [data.owners.get(state.project)?.label, state.category, labels[state.kind], state.query.trim()].filter(Boolean);
      const blank = `<div class="concept-map-empty"><h2>${empty}</h2><p>${esc(terms.join(' · '))}</p>
        ${filtered ? '<button type="button" class="secondary-button" data-clear-drawings>清除筛选</button>' : ''}
        ${state.category && !matches ? '<button type="button" class="secondary-button" data-new-in-folder>在此分类新建图</button>' : ''}</div>`;
      for (const button of $$('[data-gallery-view]', root)) button.setAttribute('aria-pressed', button.dataset.galleryView === state.view);
      results.dataset.view = state.view;
      results.innerHTML = warnings + (visible.length ? `<div class="concept-map-grid">${visible.map(card).join('')}</div>` : blank) + matches;
      if (state.view === 'grid') preview.observe(results, visible, space);
      else preview.disconnect();
      notice.hidden = true;
    }

    function remember(button) {
      const cards = $$('[data-drawing-id]', results);
      const element = button?.closest('[data-drawing-id]') || cards.find(card => card.getBoundingClientRect().bottom > root.getBoundingClientRect().top);
      anchor = element && {id:element.dataset.drawingId, kind:element.dataset.kind, index:cards.indexOf(element),
        offset:element.getBoundingClientRect().top - root.getBoundingClientRect().top};
    }

    function locate(item, focus) {
      const cards = $$('[data-drawing-id]', results);
      let target = cards.find(card => card.dataset.kind === item.kind && card.dataset.drawingId === item.id);
      if (!target && focus) {
        notice.hidden = false;
        notice.textContent = created ? '新图不在当前筛选范围。' : '原图已移出当前结果。';
        if (data.items.some(row => row.kind === item.kind && row.id === item.id)) {
          const show = document.createElement('button');
          show.type = 'button';
          show.className = 'secondary-button';
          show.textContent = '在图库中查看';
          show.onclick = () => { clear(); locate(item, true); };
          notice.append(show);
        }
        target = cards[Math.min(item.index || 0, cards.length-1)];
      }
      if (!target) { root.scrollTop = 0; return; }
      root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top - Math.max(0,item.offset || 0);
      if (focus) $('.concept-map-card-open', target).focus({preventScroll:true});
    }

    function suspend() {
      active = false;
      preview.disconnect();
      refreshing = false;
      refreshDeferred = false;
      generation++;
      session++;
      locked = false;
      forms.close();
      closeCardMenu();
      closeMenus();
      resetSpace();
    }

    function resetSpace() {
      const next = global.workbenchDataDir;
      if (space !== next) {
        preview.clear();
        data = anchor = null;
        composing = false;
        state = model.initial();
        space = next;
        appState.uiState.conceptMapSearch = search.value = '';
        appState.serverData.conceptMaps = [];
        options.replaceChildren();
        $('#drawingFilter').replaceChildren();
        results.replaceChildren();
        root.scrollTop = 0;
        created = false;
      }
    }

    async function load(returning) {
      resetSpace();
      active = true;
      if (returning?.id) anchor = {...anchor, ...returning};
      await reload(true);
    }

    async function reload(restore = false, background = false) {
      if (!live()) return false;
      const ticket = ++generation;
      refreshing = true;
      refreshDeferred = false;
      failure.hidden = true;
      if (!background) {
        closeCardMenu();
        preview.disconnect();
        $('#newDrawing').disabled = true;
        $('#galleryContent').inert = true;
        $('#drawingCount').textContent = data ? '正在更新…' : '正在加载…';
      }
      $('#galleryContent').hidden = !data;
      try {
        const [concepts, conceptCategories, trees, treeCategories, projects] = await Promise.all([
          api('/concept-maps'), api('/concept-map-categories'), api('/mind-maps'), api('/mind-map-categories'), api('/projects'),
        ]);
        if (!live() || ticket !== generation) return false;
        // A late preview refresh must not dismiss a form or replace its target mid-action.
        if (background && busy()) {
          refreshDeferred = true;
          return false;
        }
        const focused = background && document.activeElement.closest('[data-drawing-more]')?.parentElement.dataset;
        data = model.catalog({concepts, conceptCategories, trees, treeCategories, projects});
        appState.serverData.conceptMaps = concepts;
        $('#galleryContent').hidden = false;
        $('#galleryContent').inert = false;
        $('#newDrawing').disabled = false;
        render();
        if (focused) findCard(focused.kind, focused.drawingId)?.querySelector('[data-drawing-more]')?.focus({preventScroll:true});
        if (restore) {
          if (anchor) locate(anchor, true);
          anchor = null;
          created = false;
        }
        return true;
      } catch (error) {
        if (!live() || ticket !== generation) return false;
        $('#drawingCount').textContent = data ? '未更新' : '';
        failure.innerHTML = `图库加载失败，${data ? '仍显示上次结果。' : ''}${esc(error.message)} <button type="button" class="secondary-button" data-retry-gallery>重试</button>`;
        failure.hidden = false;
        return false;
      } finally {
        if (ticket === generation) refreshing = false;
      }
    }

    function clear() {
      Object.assign(state, {project:'', category:'', kind:'', query:''});
      render();
      root.scrollTop = 0;
      search.focus({preventScroll:true});
    }

    function findCard(kind, id) {
      return $$('[data-drawing-id]', results).find(el => el.dataset.drawingId === id && el.dataset.kind === kind);
    }

    async function open(kind, id, target) {
      if (locked || !live()) return;
      const operation = session;
      locked = true;
      created = Boolean(target);
      remember(findCard(kind, id));
      try {
        if (kind === 'concept') {
          await openConceptMap(id, {centerInitial:created});
        } else {
          if (id) await mindMapFeature.open(id);
          else await mindMapFeature.newMap(target);
          if (live() && session === operation && mindMapFeature.isOpen()) {
            suspend();
            root.hidden = true;
          }
        }
      } catch (error) {
        if (live() && session === operation) {
          anchor = null;
          dialogs.notify('打开图失败',error.message,true);
          await reload();
        }
      } finally {
        if (session === operation) {
          locked = false;
          resumeRefresh();
        }
      }
    }

    async function changeCard(item, patch) {
      if (locked || !item || !live()) return;
      const operation = session, current = () => live() && session === operation;
      const tree = item.kind === 'mind';
      const url = (tree ? '/mind-maps/' : '/concept-maps/') + encodeURIComponent(item.id);
      locked = true;
      try {
        if (!patch) {
          const approved = await dialogs.confirm({title:'移入回收站', message:item.title, confirmText:'移入回收站', danger:true});
          if (!approved || !current()) return;
          await api(url, {method:'DELETE', ...(tree ? {body:JSON.stringify({expected_revision:item.revision})} : {})});
        } else if (tree) {
          await global.Workbench.mindMapLibrary.move(api,item,patch,current);
        } else {
          const body = {...patch, expected_revision:item.revision};
          if ('category' in patch) body.require_existing_category = true;
          await api(url, {method:'PATCH', body:JSON.stringify(body)});
        }
        if (!current() || !await reload() || !current()) return;
        if (patch) {
          const card = findCard(item.kind, item.id);
          if (card) {
            card.scrollIntoView({block:'nearest'});
            $('.concept-map-card-more', card).focus({preventScroll:true});
          } else {
            notice.hidden = false;
            const target = data.owners.get(patch.project_id)?.label || patch.project_id;
            const action = 'category' in patch ? `已移至分类「${patch.category}」`
              : patch.project_id ? `已移至项目「${target}」` : '已解除项目绑定';
            notice.textContent = `「${item.title}」${action}，已移出当前筛选结果。`;
            $('#clearConceptMapFilters').focus();
          }
        }
      } catch (error) {
        if (current()) {
          const message = error.status === 404 && patch && 'project_id' in patch
            ? '图或所属项目已不存在，请核对最新图库后重试。' : error.message;
          dialogs.notify('图库操作未完成', message, true);
          await reload();
        }
      } finally {
        if (session === operation) {
          locked = false;
          resumeRefresh();
        }
      }
    }

    const busy = () => locked || floating || $('#drawingDialog').open || $('#drawingCategories').open;
    function resumeRefresh() {
      if (refreshDeferred && live() && !busy()) reload(false, true);
    }
    for (const dialog of [$('#drawingDialog'), $('#drawingCategories')]) {
      dialog.addEventListener('close', resumeRefresh);
    }
    function runSearch() {
      if (state.query === search.value) return;
      state.query = search.value;
      render();
    }
    search.oninput = event => { if (!event.isComposing && !composing) runSearch(); };
    search.addEventListener('compositionstart', () => { composing = true; });
    search.addEventListener('compositionend', () => { composing = false; runSearch(); });
    options.oninput = event => {
      if (!event.target.matches('#galleryMore input')) return;
      const term = event.target.value.toLocaleLowerCase('zh-CN');
      for (const button of $$('#galleryMore button', options)) button.hidden = !button.title.toLocaleLowerCase('zh-CN').includes(term);
    };
    root.addEventListener('change', event => {
      const el = event.target;
      if (floating?.panel.contains(el)) {
        const {item} = floating;
        const project = el.matches('[data-project]');
        const patch = project ? {project_id:el.value || null} : {category:el.value};
        closeCardMenu(true);
        if (project ? patch.project_id === item.project_id : patch.category === item.category) return;
        return changeCard(item, patch);
      }
      const cross = el.closest('#drawingFilter');
      if (el === $('#galleryKind')) state.kind = el.value;
      else if (el === $('#conceptMapSortMode')) state.sort = el.value;
      else if (el.matches('[data-project-filter]')) state.project = decodeOwner(el.value);
      else if (el.id === 'conceptMapCategoryFilter') state.category = el.value;
      else return;
      render();
      if (cross) $('select', cross).focus({preventScroll:true});
    });
    root.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !live()) return;
      const attr = button.dataset;
      if ('retryGallery' in attr) return reload(true);
      if (button.id === 'newDrawing' || 'newInFolder' in attr) return forms.newDrawing();
      if (button.id === 'manageDrawingCategories') return forms.manage();
      if ('emptyFolder' in attr) return forms.newDrawing(state.kind, attr.emptyFolder);
      if (button.id === 'clearConceptMapFilters' || 'clearDrawings' in attr) return clear();
      if (floating?.panel.contains(button)) {
        const {item} = floating;
        closeCardMenu(true);
        if (attr.action === 'open') return open(item.kind, item.id);
        if (attr.action === 'trash') return changeCard(item);
      }
      const card = button.closest('[data-drawing-id]');
      if (card) {
        const {kind, drawingId} = card.dataset;
        if ('drawingMore' in attr) return toggleCardMenu(button, data.items.find(row => row.kind === kind && row.id === drawingId));
        return open(kind, drawingId);
      }
      if (attr.galleryView) {
        if (state.view === attr.galleryView) return;
        remember();
        state.view = attr.galleryView;
        render();
        if (anchor) locate(anchor, false);
        anchor = null;
        return;
      }
      if (attr.galleryAxis) state.axis = attr.galleryAxis;
      else if ('quickProject' in attr) state.project = decodeOwner(attr.quickProject);
      else if ('quickCategory' in attr) state.category = attr.quickCategory;
      else return;
      render();
      if (!attr.galleryAxis) $('button[aria-pressed=true]', options)?.focus({preventScroll:true});
    });
    root.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (floating) {
        event.preventDefault();
        return closeCardMenu(true);
      }
      const group = event.target.closest('details[open]');
      if (group) { group.open = false; $('summary', group).focus(); }
    });
    document.addEventListener('click', event => {
      if (!live()) return;
      for (const group of $$('details[open]',root)) if (!group.contains(event.target)) group.open = false;
    });
    return {load, suspend,
      selectKind(kind) {
        if (['mind', 'concept', ''].includes(kind)) { state.kind = kind; render(); }
      }};
  }

  global.Workbench.drawingGallery = {create};
})(window);
