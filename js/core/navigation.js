(function initializeNavigationCore(global) {
  'use strict';

  const STORAGE_KEY = 'workbench-navigation-state';
  const MANAGE_PAGES = Object.freeze(['status_templates', 'archive', 'documents', 'timeline', 'tags', 'trash', 'settings', 'agent_settings', 'agent_proposals']);
  const PAGE_NAMES = new Set(['home', 'project', 'concept_maps', ...MANAGE_PAGES]);
  const PROJECT_TABS = new Set(['overview', 'issues', 'todos', 'infos', 'assets']);

  function create({storage, location, history}) {
    function read() {
      try {
        const value = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      } catch { return {}; }
    }

    function write({page, projectId, projectTab}) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify({page, projectId, projectTab}));
        return true;
      } catch { return false; }
    }

    function normalizeProjectTab(value) {
      if (value === 'mixed') return 'overview';
      return PROJECT_TABS.has(value) ? value : 'overview';
    }

    function resolvePage(page, projects, selectedProjectId) {
      const resolved = PAGE_NAMES.has(page) ? page : 'home';
      if (resolved === 'project' && !projects.some(project => project.id === selectedProjectId)) return 'home';
      return resolved;
    }

    function clearHash() {
      if (!location.hash) return false;
      history.replaceState(null, '', `${location.pathname}${location.search}`);
      return true;
    }

    function readItemLink() {
      const params = new URLSearchParams(location.search);
      if (!params.has('item') && !params.has('itemId')) return null;
      const kind = params.get('item');
      const itemId = params.get('itemId');
      if (kind === 'trash') {
        if (params.getAll('item').length !== 1 || params.getAll('itemId').length !== 1 || [...params.keys()].some(key => !['item', 'itemId'].includes(key)) || !/^(?:record|document|concept-map|project)-agent-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[1-9][0-9]*$/.test(itemId || '')) return {invalid:true};
        return {kind, itemId};
      }
      if (kind === 'concept_map' || kind === 'mind_map') {
        const pattern = kind === 'mind_map' ? /^MMAP-[a-f0-9]{32}$/ : /^CMAP-[0-9]+$/;
        if (params.getAll('item').length !== 1 || params.getAll('itemId').length !== 1 || [...params.keys()].some(key => !['item', 'itemId'].includes(key)) || !pattern.test(itemId || '')) return {invalid:true};
        return {kind, itemId};
      }
      if (kind === 'project') {
        const assetId = params.get('assetId');
        if (!params.has('assetId')) {
          if (params.getAll('item').length !== 1 || params.getAll('itemId').length !== 1 || [...params.keys()].some(key => !['item', 'itemId'].includes(key)) || !itemId || itemId.length > 110 || /[\\/\x00-\x1f<>:"|?*]/.test(itemId) || /[ .]$/.test(itemId)) return {invalid:true};
          return {kind, itemId};
        }
        if (params.getAll('item').length !== 1 || params.getAll('itemId').length !== 1 || params.getAll('assetId').length !== 1 || !itemId || itemId.length > 100 || /[\\/\x00-\x1f]/.test(itemId) || ['.', '..'].includes(itemId) || !/^ASSET-[a-f0-9]{32}$/.test(assetId || '')) return {invalid:true};
        return {kind, itemId, assetId};
      }
      if (params.getAll('item').length !== 1 || params.getAll('itemId').length !== 1 ||
          !['issue', 'document', 'todo', 'info'].includes(kind) || !/^(?:ISSUE|TODO|INFO|IDEA|DOC)-\d+$/.test(itemId || '') ||
          (kind === 'document' && !itemId.startsWith('DOC-')) || (kind === 'todo' && !itemId.startsWith('TODO-')) || (kind === 'info' && !itemId.startsWith('INFO-'))) return {invalid:true};
      return {kind, itemId};
    }

    function clearItemLink() {
      const params = new URLSearchParams(location.search);
      if (!params.has('item') && !params.has('itemId')) return false;
      params.delete('item');
      params.delete('itemId');
      params.delete('assetId');
      const query = params.toString();
      history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash || ''}`);
      return true;
    }

    return Object.freeze({clearHash, clearItemLink, readItemLink, managePages:MANAGE_PAGES, normalizeProjectTab, read, resolvePage, write});
  }

  const navigation = Object.freeze({create});
  global.Workbench = global.Workbench || {};
  global.Workbench.navigation = navigation;
  if (typeof module !== 'undefined' && module.exports) module.exports = navigation;
})(typeof window !== 'undefined' ? window : globalThis);
