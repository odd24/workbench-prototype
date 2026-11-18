const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, delay} = require('./test_editor_workflows.js');

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-agent-delete-'));
  const screenshots = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-agent-delete-shots-'));
  const data = path.join(base, 'data'), credentials = path.join(base, 'credentials');
  const port = await freePort(), debugPort = await freePort(), origin = `http://127.0.0.1:${port}`;
  const server = childProcess.spawn(process.env.PYTHON || 'python', ['server.py', '--data-dir', data, '--agent-config-dir', credentials, '--seed-demo', '--enable-agent', '--port', String(port)], {cwd:__dirname, stdio:'ignore', windowsHide:true});
  let browser, client;
  const browserEvents = [];
  const reloadDiagnostics = {};
  try {
    await waitForHttp(`${origin}/api/health`);
    async function json(route, options = {}) {
      const response = await fetch(origin + route, {...options, headers:{'Content-Type':'application/json', ...options.headers}});
      const value = await response.json();
      assert.ok(response.ok, `${route}: ${response.status} ${JSON.stringify(value)}`);
      return value;
    }
    const status = await json('/api/local/agent-management/status', {headers:{'X-Workbench-Management':'1'}});
    const managementHeaders = {'X-Workbench-Management':'1', 'X-Workbench-Management-Token':status.management_token, Origin:origin};
    const management = (route, method = 'GET', value) => json(`/api/local/agent-management/${route}`, {method, headers:managementHeaders, ...(value ? {body:JSON.stringify(value)} : {})});
    const project = (await json('/api/projects'))[0];
    await json('/api/documents', {method:'POST', body:JSON.stringify({title:'建立本轮已有分类', category:'未分类', body:'合成验收资料'})});
    const created = await management('clients', 'POST', {workspace_id:status.workspace_id, request_id:'browser-delete-client', name:'完整删除授权长中文'.repeat(5), scopes:['read', 'propose', 'commit'], kinds:['issue', 'todo', 'info', 'document'], project_ids:[project.id], categories:['未分类'], minimum_confirmation_mode:'agent_attested'});
    const graphGrant = {schema_version:1, grants:[{capability:'concept_maps.read', operations:['read'], resources:[{type:'project', id:project.id}], minimum_confirmation_mode:'agent_attested'}]};
    const graphPreview = await management(`clients/${created.client_id}/concept-maps/preview`, 'POST', {workspace_id:status.workspace_id, expected_version:created.version, grants:graphGrant});
    await management(`clients/${created.client_id}/concept-maps/confirm`, 'POST', {workspace_id:status.workspace_id, expected_version:created.version, preview_id:graphPreview.preview_id, preview_digest:graphPreview.preview_digest, request_id:'browser-delete-graph-read', approved:true});
    const config = JSON.parse(fs.readFileSync(path.join(credentials, status.workspace_id, `${created.client_id}.json`), 'utf8'));
    const agentHeaders = {Authorization:`Bearer ${config.token}`, 'X-Workbench-Workspace':status.workspace_id};
    const agent = (route, method = 'GET', value) => json(`/api/agent/v1/${route}`, {method, headers:agentHeaders, ...(value ? {body:JSON.stringify(value)} : {})});
    let info = await json('/api/records', {method:'POST', body:JSON.stringify({type:'info', title:'完整结构化信息删除'.repeat(5), project_id:project.id, body:'原文与多行\n<script>window.__deleteXss=true</script>', info_fields:[{name:'只记录不执行', value:'echo "one"\n  echo two', note:'命令不执行'}]})});
    const attachment = await json(`/api/records/${info.id}/attachments/upload?name=${encodeURIComponent('共享附件 [原始].txt')}&append=0`, {method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:Buffer.from('SYNTHETIC RETAINED ASSET')});
    info = await json(`/api/records/${info.id}`);
    const infoPath = info.file_path;
    assert.ok(fs.realpathSync.native(infoPath).toLowerCase().startsWith(fs.realpathSync.native(data).toLowerCase() + path.sep));
    const assetPath = path.resolve(path.dirname(infoPath), attachment.path), assetBytes = fs.readFileSync(assetPath);
    const referringDocument = await json('/api/documents', {method:'POST', body:JSON.stringify({title:'完整潜在断链来源', category:'未分类', body:`引用 [[${info.id}#body]]\n保留这个来源的完整正文 <img src=x onerror=window.__deleteXss=true>`})});
    const targetGraph = await json('/api/concept-maps', {method:'POST', body:JSON.stringify({title:'图删除完整原图', project_id:project.id, nodes:[{id:'a', text:'长中文概念', note:'完整说明\n保留空格  '}, {id:'b', text:'第二概念', x:400, y:200}], edges:[{id:'e', from:'a', to:'b', label:'完整关系文字', dashed:true, arrowhead:'both'}]})});
    const referencingGraph = await json('/api/concept-maps', {method:'POST', body:JSON.stringify({title:'图内潜在引用', project_id:project.id, nodes:[{id:'c', text:`[[${targetGraph.id}]]`, note:'完整图引用来源'}]})});
    const background = await json('/api/concept-maps', {method:'POST', body:JSON.stringify({title:'后台未被预览改动', project_id:project.id})});
    browser = childProcess.spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-sync', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(base, 'profile')}`, origin], {stdio:'ignore', windowsHide:true});
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    const pages = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(response => response.json());
    client = new DevToolsClient(pages.find(page => page.type === 'page' && page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect(); await client.call('Page.enable'); await client.call('Runtime.enable');
    await client.call('Network.enable');
    client.socket.addEventListener('message', event => {
      const value = JSON.parse(String(event.data));
      if (value.method === 'Runtime.exceptionThrown') browserEvents.push({event:value.method, text:value.params.exceptionDetails.exception?.description || value.params.exceptionDetails.text});
      if (value.method === 'Network.loadingFailed') browserEvents.push({event:value.method, type:value.params.type, error:value.params.errorText});
      if (value.method === 'Page.frameNavigated') browserEvents.push({event:value.method, url:value.params.frame.url});
      if (value.method === 'Page.javascriptDialogOpening') browserEvents.push({event:value.method, type:value.params.type});
      if (value.method === 'Runtime.executionContextCreated') browserEvents.push({event:value.method, id:value.params.context.id, origin:value.params.context.origin});
      if (value.method === 'Runtime.executionContextDestroyed') browserEvents.push({event:value.method, id:value.params.executionContextId});
      if (value.method === 'Page.lifecycleEvent') browserEvents.push({event:value.method, name:value.params.name, loader:value.params.loaderId});
      if (value.method === 'Network.responseReceived' && value.params.response.url.startsWith(origin)) browserEvents.push({event:value.method, path:new URL(value.params.response.url).pathname, status:value.params.response.status});
    });
    await client.call('Page.setLifecycleEventsEnabled', {enabled:true});
    await client.call('Page.addScriptToEvaluateOnNewDocument', {source:"(() => { window.__deleteStartupRequests = []; const startupFetch = window.fetch; window.fetch = async (...args) => { const entry = {path:String(args[0]).split('?')[0]}; window.__deleteStartupRequests.push(entry); try { const response = await startupFetch(...args); entry.status = response.status; return response; } catch (error) { entry.error = error.name; throw error; } }; document.addEventListener('DOMContentLoaded', () => { if (typeof applicationFeature !== 'undefined') applicationFeature.start().then(() => { window.__deleteAppStartComplete = true; }); }, {once:true}); })();"});
    await waitForPage(client, 'apiAvailable && projects.length > 0');
    await client.evaluate('applicationFeature.start().then(() => { window.__deleteAppStartComplete = true; })');
    const click = selector => client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const confirm = async () => { await waitForPage(client, "$('#appDialog').open"); await click('#appDialogConfirm'); };
    await client.evaluate("setPage('agent_settings').then(() => true)");
    await waitForPage(client, `!!document.querySelector('[data-agent-action=delete-grants][data-client-id="${created.client_id}"]')`);
    await click(`[data-agent-action=delete-grants][data-client-id="${created.client_id}"]`);
    await waitForPage(client, "!!$('#agentDeleteGrantsPanel')");
    for (const resource of [{type:'project', id:project.id}, {type:'document_category', name:'未分类'}]) {
      await client.evaluate(`$('#agentDeleteGrantResource').value = ${JSON.stringify(JSON.stringify(resource))}`);
      await click('[data-agent-action=delete-add]');
    }
    const registryPath = path.join(credentials, status.workspace_id, 'clients.json');
    const beforeApproval = fs.readFileSync(registryPath, 'utf8');
    await click('[data-agent-action=delete-preview]');
    await waitForPage(client, "!!$('#agentDeleteGrantPreview')");
    assert.equal(fs.readFileSync(registryPath, 'utf8'), beforeApproval);
    assert.equal(await client.evaluate(`$('#agentDeleteGrantPreview').textContent.includes(${JSON.stringify(info.id)})`), true);
    await click('[data-agent-action=delete-cancel-preview]');
    assert.equal(fs.readFileSync(registryPath, 'utf8'), beforeApproval);
    await click('[data-agent-action=delete-preview]'); await waitForPage(client, "!!$('#agentDeleteGrantPreview')");
    for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:1000, deviceScaleFactor:1, mobile:false});
      await client.evaluate(`document.body.classList.toggle('dark', ${theme === 'dark'}); $('#agentDeleteGrantPreview').scrollIntoView({block:'start'});`);
      await waitForPage(client, `Math.abs(document.querySelector('.main').getBoundingClientRect().left - ${width <= 760 ? 0 : 244}) < 1`);
      await delay(100);
      assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth + 1'), false);
      fs.writeFileSync(path.join(screenshots, `grants-${theme}-${width}.png`), Buffer.from((await client.call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
    }
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:1000, deviceScaleFactor:1, mobile:false});
    await client.evaluate(`window.__deleteGrantLossStatus = null; window.__deleteGrantFetch = window.fetch; window.fetch = async (...args) => { const response = await window.__deleteGrantFetch(...args); if (String(args[0]).endsWith('/clients/${created.client_id}/deletions/confirm') && args[1]?.method === 'POST') { const result = await response.clone().json(); window.__deleteGrantLossStatus = response.status; window.__deleteGrantObservation = {client_id:result.client_id, operation_id:result.operation_id, request_id:JSON.parse(args[1].body).request_id}; window.fetch = window.__deleteGrantFetch; throw new Error('synthetic grant response loss'); } return response; };`);
    await click('[data-agent-action=delete-confirm]'); await confirm();
    await waitForPage(client, "window.__deleteGrantLossStatus === 200 && !!document.querySelector('[data-agent-action=delete-resolve]') && !document.querySelector('[data-agent-action=delete-resolve]').disabled && agentSettingsFeature.isBusy()");
    assert.equal(await client.evaluate("JSON.parse(localStorage.getItem('workbench-navigation-state')).page"), 'agent_settings');
    const observation = await client.evaluate('window.__deleteGrantObservation');
    assert.equal(observation.client_id, created.client_id);
    assert.equal(observation.operation_id, crypto.createHash('sha256').update(observation.request_id).digest('hex'));
    reloadDiagnostics.before = await client.evaluate(`({url:location.href, hash:location.hash, ready:document.readyState, page:currentPage, startComplete:window.__deleteAppStartComplete, navigation:JSON.parse(localStorage.getItem('workbench-navigation-state')), pending:JSON.parse(sessionStorage.getItem('workbench.agentDeleteGrants.pending.${status.workspace_id}'))})`);
    await client.evaluate('window.__deleteBeforeReload = true'); await client.call('Page.reload');
    await waitForPage(client, "!window.__deleteBeforeReload && document.readyState === 'complete' && window.__deleteAppStartComplete === true");
    reloadDiagnostics.after = await client.evaluate(`({url:location.href, hash:location.hash, ready:document.readyState, page:currentPage, apiAvailable, startComplete:window.__deleteAppStartComplete, navigation:JSON.parse(localStorage.getItem('workbench-navigation-state')), pending:JSON.parse(sessionStorage.getItem('workbench.agentDeleteGrants.pending.${status.workspace_id}')), requests:window.__deleteStartupRequests})`);
    assert.equal(reloadDiagnostics.after.page, 'agent_settings');
    assert.equal(reloadDiagnostics.after.apiAvailable, true);
    assert.deepEqual(reloadDiagnostics.after.pending, reloadDiagnostics.before.pending);
    await waitForPage(client, "!!document.querySelector('[data-agent-action=delete-resolve]')");
    await click('[data-agent-action=delete-resolve]');
    await waitForPage(client, "!!$('#agentDeleteGrantsPanel') && !agentSettingsFeature.isBusy() && !document.querySelector('[data-agent-action=delete-resolve]')");
    let registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    assert.equal(registry.schema_version, 5); assert.equal(registry.clients[created.client_id].authorization_schema_version, 6);
    assert.equal(registry.clients[created.client_id].delete_grants.grants.length, 2);
    const proposal = await agent('proposals', 'POST', {execution_mode:'review', request_id:'delete-info-browser', kind:'info', operation:'delete', target_id:info.id, base_revision:info.revision, source_note:'本轮合成删除预览'});
    const preview = await agent(`proposals/${proposal.proposal_id}/preview`);
    assert.equal(preview.confirmation_mode, 'local_web'); assert.equal(preview.content.impacts.length, 1);
    assert.equal(preview.content.impacts[0].source.item.id, referringDocument.id);
    const infoBefore = fs.readFileSync(infoPath);
    await client.evaluate(`setPage('concept_maps').then(() => conceptMapFeature.open(${JSON.stringify(background.id)})).then(() => setPage('agent_proposals')).then(() => true)`);
    await waitForPage(client, `!!document.querySelector('[data-proposal-id="${proposal.proposal_id}"]')`);
    await client.evaluate("$('#conceptMapTitle').value = '后台输入须在结果导航时保存'; $('#conceptMapTitle').dispatchEvent(new Event('input',{bubbles:true})); clearTimeout(Workbench.appState.draftState.conceptMapSaveTimer); Workbench.appState.draftState.conceptMapSaveTimer = null; window.__deleteBackground = JSON.stringify(Workbench.appState.editorState.currentConceptMap); window.__deleteDrafts = JSON.stringify({...localStorage});");
    const review = async id => {
      await click(`[data-proposal-action=review][data-proposal-id="${id}"]`);
      await waitForPage(client, "document.querySelector('[data-deletion-state]')?.textContent.includes('已完整载入')");
    };
    await review(proposal.proposal_id);
    assert.equal(await client.evaluate("document.querySelectorAll('[data-deletion-source]').length"), 2);
    assert.equal(await client.evaluate("document.querySelector('[data-proposal-action=approve]').disabled"), false);
    assert.equal(await client.evaluate("window.__deleteXss === true"), false);
    assert.deepEqual(fs.readFileSync(infoPath), infoBefore);
    assert.deepEqual(fs.readFileSync(assetPath), assetBytes);
    assert.equal(await client.evaluate('JSON.stringify(Workbench.appState.editorState.currentConceptMap) === window.__deleteBackground'), true);
    assert.equal(await client.evaluate('JSON.stringify({...localStorage}) === window.__deleteDrafts'), true);
    await click('[data-proposal-action=approve]');
    await waitForPage(client, "$('#appDialog').open");
    await click('#appDialog button[value=cancel]');
    await waitForPage(client, "!$('#appDialog').open && !agentProposalsFeature.isBusy()");
    assert.deepEqual(fs.readFileSync(infoPath), infoBefore);
    await client.evaluate(`window.__deleteBusinessLossStatus = null; window.__beforeDeleteApprove = window.fetch; window.fetch = async (...args) => { const response = await window.__beforeDeleteApprove(...args); if (String(args[0]).endsWith('/${proposal.proposal_id}/approve') && args[1]?.method === 'POST') { await response.clone().text(); window.__deleteBusinessLossStatus = response.status; window.fetch = window.__beforeDeleteApprove; throw new Error('synthetic deletion response loss'); } return response; };`);
    await click('[data-proposal-action=approve]'); await confirm();
    await waitForPage(client, "window.__deleteBusinessLossStatus === 200 && !!document.querySelector('[data-proposal-action=resolve]') && !document.querySelector('[data-proposal-action=resolve]').disabled && agentProposalsFeature.isBusy()");
    assert.equal(fs.existsSync(infoPath), false);
    await click('[data-proposal-action=resolve]');
    await waitForPage(client, "!!document.querySelector('[data-proposal-trash-result]') && !agentProposalsFeature.isBusy()");
    const completed = await agent(`proposals/${proposal.proposal_id}`);
    assert.deepEqual(fs.readFileSync(path.join(data, '.trash', completed.receipt.trash_token)), infoBefore);
    assert.deepEqual(fs.readFileSync(assetPath), assetBytes);
    await click('[data-proposal-trash-result]');
    await waitForPage(client, `currentPage === 'trash' && !!document.querySelector('[data-restore-trash="${completed.receipt.trash_token}"]')`);
    assert.equal((await json(`/api/concept-maps/${background.id}`)).title, '后台输入须在结果导航时保存');
    await click(`[data-restore-trash="${completed.receipt.trash_token}"]`);
    await waitForPage(client, `!document.querySelector('[data-trash-row="${completed.receipt.trash_token}"]')`);
    assert.deepEqual(fs.readFileSync(infoPath), infoBefore);
    const replay = await agent(`proposals/${proposal.proposal_id}/commit`, 'POST', {version:1, preview_digest:preview.preview_digest, confirmation:{mode:'agent_attested', user_confirmed:true}});
    assert.deepEqual(replay, completed.receipt); assert.equal(fs.existsSync(infoPath), true);
    const graphProposal = await agent('proposals', 'POST', {execution_mode:'review', request_id:'delete-graph-browser', kind:'concept_map', operation:'delete', target_id:targetGraph.id, base_revision:targetGraph.revision});
    await agent(`proposals/${graphProposal.proposal_id}/preview`);
    await client.evaluate("setPage('agent_proposals').then(() => true)");
    await waitForPage(client, `!!document.querySelector('[data-proposal-id="${graphProposal.proposal_id}"]')`);
    await review(graphProposal.proposal_id);
    assert.equal(await client.evaluate("document.querySelectorAll('[data-deletion-canvas][data-concept-readonly]').length"), 2);
    assert.equal(await client.evaluate("document.querySelectorAll('[data-deletion-node]').length"), 3);
    assert.equal(await client.evaluate("document.querySelectorAll('[data-deletion-edge]').length"), 1);
    for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:1000, deviceScaleFactor:1, mobile:false});
      await client.evaluate(`document.body.classList.toggle('dark', ${theme === 'dark'}); document.querySelector('[data-deletion-canvas]').scrollIntoView({block:'start'}); document.querySelectorAll('[data-concept-view=fit]').forEach(node => node.click());`);
      await waitForPage(client, `Math.abs(document.querySelector('.main').getBoundingClientRect().left - ${width <= 760 ? 0 : 244}) < 1`);
      await delay(100);
      assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth + 1'), false);
      fs.writeFileSync(path.join(screenshots, `preview-${theme}-${width}.png`), Buffer.from((await client.call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
    }
    await click('[data-proposal-action=close-preview]');
    assert.equal(await client.evaluate("document.querySelectorAll('[data-concept-readonly]').length"), 0);
    await review(graphProposal.proposal_id);
    await click('[data-proposal-action=approve]'); await confirm();
    await waitForPage(client, "!!document.querySelector('[data-proposal-trash-result]') && !agentProposalsFeature.isBusy()");
    assert.equal(fs.existsSync(path.join(data, 'concept-maps', `${targetGraph.id}.json`)), false);
    assert.equal(fs.existsSync(path.join(data, 'concept-maps', `${referencingGraph.id}.json`)), true);
    assert.deepEqual(fs.readFileSync(assetPath), assetBytes);
    await click('[data-proposal-action=close-preview]');
    await client.evaluate("setPage('agent_settings').then(() => true)");
    await waitForPage(client, `!!document.querySelector('[data-agent-action=delete-grants][data-client-id="${created.client_id}"]') && !agentSettingsFeature.isBusy()`);
    await click(`[data-agent-action=delete-grants][data-client-id="${created.client_id}"]`);
    await waitForPage(client, "!!$('#agentDeleteGrantsPanel') && !agentSettingsFeature.isBusy()");
    await client.evaluate(`window.__deleteRevokeFetch = window.fetch; window.__deleteRevoke = null; window.fetch = async (...args) => { const response = await window.__deleteRevokeFetch(...args); if (String(args[0]).endsWith('/clients/${created.client_id}/deletions') && args[1]?.method === 'DELETE') { window.__deleteRevoke = {status:response.status, result:await response.clone().json()}; } return response; };`);
    await click('[data-agent-action=delete-revoke]'); await confirm();
    await waitForPage(client, "window.__deleteRevoke?.status === 200 && !$('#appDialog').open && !agentSettingsFeature.isBusy() && !document.querySelector('[data-agent-action=delete-resolve]') && !!$('#agentDeleteGrantsPanel') && $('#agentDeleteGrantsPanel').textContent.includes('尚未选择范围')");
    const revoked = await client.evaluate('window.__deleteRevoke.result');
    const currentGrant = await management(`clients/${created.client_id}/deletions`);
    assert.equal(currentGrant.expected_version, revoked.version);
    assert.deepEqual(currentGrant.grants.grants, []);
    registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    assert.deepEqual(registry.clients[created.client_id].delete_grants.grants, []);
    assert.equal(registry.clients[created.client_id].concept_map_grants.grants.length, 1);
    await client.evaluate('window.fetch = window.__deleteRevokeFetch');
    const childGrants = {schema_version:1, grants:[{capability:'items.delete', operations:['delete'],
      minimum_confirmation_mode:'local_web', resources:[{type:'project', id:project.id}]}]};
    const childPreview = await management(`clients/${created.client_id}/deletions/preview`, 'POST', {
      workspace_id:status.workspace_id, expected_version:currentGrant.expected_version, grants:childGrants});
    await management(`clients/${created.client_id}/deletions/confirm`, 'POST', {workspace_id:status.workspace_id,
      expected_version:childPreview.expected_version, preview_id:childPreview.preview_id,
      preview_digest:childPreview.preview_digest, request_id:'cascade-child-grant', approved:true});
    const standalone = await json(`/api/projects/${encodeURIComponent(project.id)}/assets/upload?name=${encodeURIComponent('独立附件.txt')}`, {
      method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:Buffer.from('CASCADE TEST')});
    await client.evaluate('agentSettingsFeature.load().then(() => true)');
    await click(`[data-agent-action=project-creation-delete][data-client-id="${created.client_id}"]`);
    await waitForPage(client, "!!$('#agentProjectDeletionPanel') && !agentSettingsFeature.isBusy()");
    await click('[data-agent-action=project-creation-assets]');
    await waitForPage(client, `!!document.querySelector('[data-project-delete-asset][value="${standalone.id}"]')`);
    await click(`[data-project-delete-asset][value="${standalone.id}"]`);
    await click('#agentProjectDeletionPanel [data-agent-action=project-creation-preview]');
    await waitForPage(client, "!!$('#agentProjectCreationFull') && !agentSettingsFeature.isBusy()");
    for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:1000, deviceScaleFactor:1, mobile:false});
      await client.evaluate(`document.body.classList.toggle('dark', ${theme === 'dark'}); $('#agentProjectDeletionPanel').scrollIntoView({block:'start'});`);
      await waitForPage(client, `Math.abs(document.querySelector('.main').getBoundingClientRect().left - ${width <= 760 ? 0 : 244}) < 1`);
      assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth + 1'), false);
      fs.writeFileSync(path.join(screenshots, `cascade-grant-${theme}-${width}.png`), Buffer.from((await client.call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
    }
    await click('#agentProjectDeletionPanel [data-agent-action=project-creation-confirm]'); await confirm();
    await waitForPage(client, "!!document.querySelector('#agentProjectDeletionPanel [data-agent-action=project-creation-revoke]') && !agentSettingsFeature.isBusy()");
    assert.deepEqual((await agent('capabilities')).kind_operations.project, ['delete']);
    const listedProject = (await agent('projects')).items.find(item => item.id === project.id);
    const cascade = await agent('proposals', 'POST', {execution_mode:'review', request_id:'cascade-project', kind:'project', operation:'delete', target_id:project.id, base_revision:listedProject.revision});
    const retainedGraphPath = path.join(data, 'concept-maps', `${referencingGraph.id}.json`);
    const retainedGraph = fs.readFileSync(retainedGraphPath);
    await client.evaluate("setPage('agent_proposals').then(() => true)");
    await waitForPage(client, `!!document.querySelector('[data-proposal-id="${cascade.proposal_id}"]')`);
    await review(cascade.proposal_id);
    assert.equal(await client.evaluate("!!document.querySelector('[data-project-deletion-fields]')"), true);
    assert.ok(await client.evaluate("document.querySelectorAll('[data-deletion-canvas][data-concept-readonly]').length >= 2"));
    for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:1000, deviceScaleFactor:1, mobile:false});
      await client.evaluate(`document.body.classList.toggle('dark', ${theme === 'dark'}); document.querySelector('[data-project-deletion-inventory]').scrollIntoView({block:'start'});`);
      await waitForPage(client, `Math.abs(document.querySelector('.main').getBoundingClientRect().left - ${width <= 760 ? 0 : 244}) < 1`);
      assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth + 1'), false);
      assert.equal(await client.evaluate("[...document.querySelectorAll('[data-project-deletion-fields]')].some(node => node.scrollWidth > node.clientWidth + 1)"), false);
      fs.writeFileSync(path.join(screenshots, `cascade-${theme}-${width}.png`), Buffer.from((await client.call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
    }
    await click('[data-proposal-action=approve]'); await confirm();
    await waitForPage(client, "!!document.querySelector('[data-proposal-trash-result]') && !agentProposalsFeature.isBusy()");
    const cascadeReceipt = (await agent(`proposals/${cascade.proposal_id}`)).receipt;
    assert.equal(fs.existsSync(path.join(data, 'projects', project.id)), false);
    assert.deepEqual(fs.readFileSync(retainedGraphPath), retainedGraph);
    await click('[data-proposal-trash-result]');
    await waitForPage(client, `currentPage === 'trash' && !!document.querySelector('[data-restore-trash="${cascadeReceipt.trash_token}"]')`);
    await click(`[data-restore-trash="${cascadeReceipt.trash_token}"]`);
    await waitForPage(client, `!document.querySelector('[data-trash-row="${cascadeReceipt.trash_token}"]')`);
    assert.equal(fs.existsSync(infoPath), true);
    assert.deepEqual(fs.readFileSync(retainedGraphPath), retainedGraph);
    console.log('AG-138 browser passed: project and explicit asset authorization, complete cascade/graph preview, fixed trash result and restore');
    console.log('AG-136 browser passed: fresh deletion grant/full preview/cancel/lost-response/reload-query; full info/attachment/active sources; two graph canvases/all fields; local-web-only delete/receipt/restore/old replay; background draft and navigation flush; light/dark desktop/narrow');
    console.log(`Screenshots: ${screenshots}`);
  } catch (error) {
    if (client) console.error('Delete startup snapshot:', await client.evaluate("({url:location.href, ready:document.readyState, navigation:localStorage.getItem('workbench-navigation-state'), requests:window.__deleteStartupRequests, text:document.body?.innerText.slice(-800)})").catch(() => 'context unavailable'));
    console.error('Delete browser events:', browserEvents.slice(-20));
    if (client) console.error('Delete UI state:', await client.evaluate("({page:currentPage, apiAvailable, busy:agentProposalsFeature.isBusy(), approveDisabled:document.querySelector('[data-proposal-action=approve]')?.disabled, navigation:localStorage.getItem('workbench-navigation-state'), requests:window.__deleteStartupRequests, feedback:document.querySelector('[data-proposal-feedback]')?.textContent || $('#agentFeedback')?.textContent, dialog:$('#appDialog').open, deleteState:document.querySelector('[data-deletion-state]')?.textContent})").catch(() => 'page unavailable'));
    throw error;
  } finally {
    fs.writeFileSync(path.join(screenshots, 'reload-diagnostics.json'), JSON.stringify({reloadDiagnostics, browserEvents}, null, 2));
    if (client) await client.evaluate('if (window.__deleteRevokeFetch) window.fetch = window.__deleteRevokeFetch; else if (window.__beforeDeleteApprove) window.fetch = window.__beforeDeleteApprove; else if (window.__deleteGrantFetch) window.fetch = window.__deleteGrantFetch;').catch(() => {});
    client?.close(); browser?.kill(); server.kill(); await delay(200);
    assert.ok(path.resolve(base).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(base, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}

if (require.main === module) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = {main};
