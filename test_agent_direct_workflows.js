const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DevToolsClient, freePort, browserExecutable, waitForHttp, waitForPage, delay, stopProcess} = require('./test_editor_workflows.js');

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-direct-browser-'));
  const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-direct-shots-'));
  const data = path.join(base, 'data'), credentials = path.join(base, 'credentials');
  const port = await freePort(), debugPort = await freePort(), origin = `http://127.0.0.1:${port}`;
  const server = childProcess.spawn(process.env.PYTHON || 'python', ['server.py', '--data-dir', data, '--agent-config-dir', credentials,
    '--seed-demo', '--enable-agent', '--port', String(port)], {cwd:__dirname, stdio:'ignore', windowsHide:true});
  let browser, client;
  try {
    await waitForHttp(origin + '/api/health');
    async function json(route, method = 'GET', body, headers = {}) {
      const response = await fetch(origin + route, {method, headers:{'Content-Type':'application/json', ...headers},
        ...(body ? {body:JSON.stringify(body)} : {})});
      const value = await response.json();
      assert.ok(response.ok, `${route}: ${response.status} ${JSON.stringify(value)}`);
      return value;
    }
    const status = await json('/api/local/agent-management/status', 'GET', null, {'X-Workbench-Management':'1'});
    const managementHeaders = {'X-Workbench-Management':'1', 'X-Workbench-Management-Token':status.management_token, Origin:origin};
    const manage = (route, method = 'GET', body) => json('/api/local/agent-management/' + route, method, body, managementHeaders);
    const project = (await json('/api/projects'))[0];
    const created = await manage('clients', 'POST', {workspace_id:status.workspace_id, request_id:'direct-browser-client',
      name:'默认直接写入与完整执行记录客户端'.repeat(3), scopes:['read', 'propose', 'commit'], kinds:['issue', 'document', 'todo', 'info'],
      project_ids:[project.id], categories:[], minimum_confirmation_mode:'local_web'});
    const route = `clients/${created.client_id}/project-creation`;
    const grant = await manage(route + '/preview', 'POST', {workspace_id:status.workspace_id, expected_version:created.version});
    await manage(route + '/confirm', 'POST', {workspace_id:status.workspace_id, expected_version:created.version,
      preview_id:grant.preview_id, preview_digest:grant.preview_digest, approved:true, request_id:'direct-project-grant'});
    const config = JSON.parse(fs.readFileSync(path.join(credentials, status.workspace_id, `${created.client_id}.json`), 'utf8'));
    const agent = (route, method = 'GET', body) => json('/api/agent/v1/' + route, method, body,
      {Authorization:`Bearer ${config.token}`, 'X-Workbench-Workspace':status.workspace_id});
    const longBody = '# 完整事实\n\n<script>window.__directXss=true</script>\n\n' + '长中文原文，保留全部内容与换行。\n'.repeat(160) + '\n最后完整原文';
    const direct = await agent('proposals', 'POST', {request_id:'direct-browser-issue', kind:'issue', operation:'create',
      content:{project_id:project.id, title:'直接执行记录与长中文标题'.repeat(7), body:longBody}});
    assert.equal(direct.state, 'committed'); assert.equal(direct.review_state, 'not_requested');
    const projectRequest = {request_id:'direct-browser-project', kind:'project', operation:'create',
      content:{name:'默认创建的新项目', description:'完整项目说明\n第二行'}};
    const createdProject = await agent('proposals', 'POST', projectRequest);
    assert.equal(createdProject.state, 'committed');
    assert.equal((await agent('projects')).items.some(item => item.id === createdProject.target_id), false);
    const review = await agent('proposals', 'POST', {execution_mode:'review', request_id:'explicit-review-browser', kind:'issue',
      operation:'create', content:{project_id:project.id, title:'仍需完整批准的review', body:'完整review正文'}});
    assert.equal(review.state, 'draft');
    browser = childProcess.spawn(browserExecutable(), ['--headless', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--disable-background-networking', '--disable-sync', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(base, 'profile')}`, origin],
    {stdio:'ignore', windowsHide:true});
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    const pages = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(value => value.json());
    client = new DevToolsClient(pages.find(page => page.type === 'page' && page.url.startsWith(origin)).webSocketDebuggerUrl);
    await client.connect(); await client.call('Page.enable'); await client.call('Runtime.enable');
    await waitForPage(client, 'apiAvailable && projects.length > 0');
    await client.evaluate('applicationFeature.start().then(() => true)');
    await client.evaluate("setPage('agent_proposals').then(() => true)");
    const click = selector => client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const open = async proposal => {
      const selector = `[data-proposal-action=review][data-proposal-id="${proposal.proposal_id}"]`;
      await waitForPage(client, `!!document.querySelector(${JSON.stringify(selector)}) && !agentProposalsFeature.isBusy()`);
      await click(selector);
      await waitForPage(client, "$('#proposalPreviewDialog').open && !agentProposalsFeature.isBusy()");
    };
    await open(direct);
    assert.equal(await client.evaluate("!!document.querySelector('[data-direct-execution]') && !document.querySelector('[data-proposal-action=approve]')"), true);
    assert.equal(await client.evaluate("document.querySelector('[data-direct-record]').textContent.includes('最后完整原文') && !window.__directXss"), true);
    assert.equal(await client.evaluate("JSON.parse(document.querySelector('[data-direct-record]').textContent).normalized_content.body"), longBody);
    for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
      await client.call('Emulation.setDeviceMetricsOverride', {width, height:1000, deviceScaleFactor:1, mobile:false});
      await client.evaluate(`document.body.classList.toggle('dark', ${theme === 'dark'}); document.querySelector('[data-direct-record]').scrollIntoView({block:'start'});`);
      await delay(120);
      assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth + 1'), false);
      await client.evaluate("document.querySelector('[data-proposal-action=review]').focus()");
      fs.writeFileSync(path.join(shots, `direct-${theme}-${width}.png`), Buffer.from((await client.call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
    }
    await click('[data-proposal-action=close-preview]');
    await client.call('Emulation.setDeviceMetricsOverride', {width:1440, height:1000, deviceScaleFactor:1, mobile:false});
    await open(createdProject);
    await click('[data-proposal-action=project-access-preview]');
    await waitForPage(client, "!!document.querySelector('[data-project-access-full]') && !agentProposalsFeature.isBusy()");
    const access = await client.evaluate("JSON.parse(document.querySelector('[data-project-access-full]').textContent)");
    assert.equal(access.project_id, createdProject.target_id);
    assert.equal(access.already_covered, false);
    assert.equal(await client.evaluate("!document.querySelector('[data-proposal-action=approve]') && !!document.querySelector('[data-proposal-action=project-access-approve]')"), true);
    assert.equal((await agent('projects')).items.some(item => item.id === createdProject.target_id), false);
    await click('[data-proposal-action=close-preview]');
    await open(review);
    assert.equal(await client.evaluate("!!document.querySelector('[data-proposal-action=approve]') && !document.querySelector('[data-proposal-action=approve]').disabled"), true);
    assert.equal(await client.evaluate("!!document.querySelector('[data-proposal-fields]') && !document.querySelector('[data-direct-execution]')"), true);
    await click('[data-proposal-action=close-preview]');
    await client.evaluate("setPage('agent_settings').then(() => true)");
    await waitForPage(client, '!agentSettingsFeature.isBusy()');
    await click('[data-agent-action=new]');
    await waitForPage(client, "!!$('#agentClientForm')");
    assert.equal(await client.evaluate("$('#agentClientForm').textContent.includes('默认直接写入') && $('#agentClientForm').textContent.includes('预览模式及旧提案')"), true);
    await click('[data-agent-action=cancel-form]');
    await waitForPage(client, "!$('#agentClientForm') && !agentSettingsFeature.isBusy()");
    console.log(`Direct browser workflows passed: default-write,full-audit,no-business-approval,original-receipt,independent-project-access-preview,explicit-review,escaping,focus,light/dark,desktop/narrow. Screenshots: ${shots}`);
  } finally {
    if (client) await Promise.race([client.call('Browser.close').catch(() => {}), delay(1500)]);
    client?.close(); await delay(300); await stopProcess(browser); await stopProcess(server); await delay(500);
    assert.ok(path.resolve(base).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(base, {recursive:true, force:true, maxRetries:10, retryDelay:250});
  }
}
if (require.main === module) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = {main};
