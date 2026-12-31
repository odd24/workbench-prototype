const assert = require('node:assert/strict');
const {withGallery} = require('./test_drawing_gallery_workflows');

async function seed({request}) {
  const project = name => request('projects', 'POST', {name});
  const first = await project('同名项目'), second = await project('同名项目');
  const limit = await project('p'.repeat(80)), tooLong = await project(limit.name + 'B');
  assert.equal(tooLong.id, limit.id + '-2');
  const removed = await project('None');
  assert.equal(removed.id, 'None');
  const create = (title, project_id = null) => request('concept-maps', 'POST', {
    title, project_id, category:'硬件接口', focus_question:'接口怎样连接？',
    nodes:[{id:'in', text:'输入', x:10, y:50}, {id:'out', text:'输出', x:300, y:50}],
    edges:[{id:'edge', from:'in', to:'out', arrowhead:'to'}], viewport:{x:12, y:15, zoom:0.8},
  });
  const bound = await create('显示接口', first.id);
  const independent = await create('独立资料');
  const disappearing = await project('操作中移除的项目');
  const orphan = await create('失联资料', removed.id);
  await request('projects/' + removed.id, 'DELETE');
  return {first, second, limit, tooLong, bound, independent, orphan, disappearing};
}

async function exercise({client, fixture, request, field, click, quick, change, visible, hidden, wait, value}) {
  const {first, second, limit, tooLong, bound, independent, orphan} = fixture;
  const path = item => 'concept-maps/' + item.id;
  const card = item => `[data-drawing-id="${item.id}"]`;
  const trigger = item => card(item) + ' [data-drawing-more]';
  const select = '#drawingCardMenu [data-project]';
  const menu = async item => {
    await click(trigger(item));
    await visible(select);
    await hidden('#conceptMapWorkspace');
    assert.equal(await value(select), item.project_id || '');
  };
  const assign = async (item, owner, status = 200) => {
    // Observe the real conditional PATCH and wait for the gallery to reread its summaries.
    await client.evaluate(`(() => {
      const send = window.fetch;
      window.oldCard = ${field(card(item))};
      window.assignment = null;
      window.fetch = async (url, init) => {
        const response = await send(url, init);
        if (url === '/api/${path(item)}' && init?.method === 'PATCH') {
          window.fetch = send;
          window.assignment = {body:JSON.parse(init.body), status:response.status};
        }
        return response;
      };
    })()`);
    await change(select, owner || '');
    await wait('window.assignment && !window.oldCard.isConnected');
    await hidden(select);
    assert.deepEqual(await client.evaluate('window.assignment'),
      {body:{project_id:owner, expected_revision:item.revision}, status});
    const saved = await request(path(item));
    if (status === 200) {
      const target = await client.evaluate(`Boolean(${field(card(item))})`) ? trigger(item) : '#clearConceptMapFilters';
      await wait(`document.activeElement === ${field(target)}`);
      assert.notEqual(saved.revision, item.revision);
      assert.deepEqual(saved, {...item, project_id:owner, updated:saved.updated, revision:saved.revision});
    }
    return saved;
  };

  await quick('project', first.id);
  await menu(bound);
  const options = await client.evaluate(`Array.from(${field(select)}.options, o => ({id:o.value, label:o.text, disabled:o.disabled}))`);
  const option = project => options.find(o => o.id === project.id);
  for (const project of [first, second]) assert.ok(option(project).label.includes(project.id));
  assert.notEqual(option(first).label, option(second).label);
  assert.equal(option(limit).disabled, false);
  assert.equal(option(tooLong).disabled, true);
  const moved = await assign(bound, second.id);
  await hidden(card(bound));
  await visible('#drawingNotice');
  const notice = await client.evaluate(`${field('#drawingNotice')}.innerText`);
  assert.ok(notice.includes(bound.title) && notice.includes(second.id) && notice.includes('已移出当前筛选结果'));
  await visible(`[data-quick-project="${first.id}"][aria-pressed=true]`);
  assert.equal(await client.evaluate(`${field('#drawingCount')}.textContent`), '0 张');
  await quick('project', '');
  await click('[data-gallery-view=list]');
  await menu(moved);
  const loose = await assign(moved, null);
  await quick('project', '@none');
  await visible(card(independent));
  await hidden(card(orphan));
  await menu(loose);
  const rebound = await assign(loose, first.id);
  await hidden(card(bound));
  await quick('project', '');
  await visible('[data-gallery-view=list][aria-pressed=true]');
  await menu(orphan);
  assert.equal(await client.evaluate(`${field(select)}.selectedOptions[0].text`), '项目不可用 · None');
  assert.match(await client.evaluate(`${field('#drawingCardMenu small')}.textContent`), /未绑定项目/);
  await assign(orphan, null);
  await menu(independent);
  await request('projects/' + fixture.disappearing.id, 'DELETE');
  assert.deepEqual(await assign(independent, fixture.disappearing.id, 404), independent);
  assert.equal((await request(path(independent) + '/history')).length, 0);
  await menu(independent);
  assert.equal(await client.evaluate(`[...${field(select)}.options].some(o => o.value === ${JSON.stringify(fixture.disappearing.id)})`), false);
  await assign(independent, limit.id);

  await menu(rebound);
  const external = await request(path(bound), 'PATCH', {focus_question:'其他窗口的修改', expected_revision:rebound.revision});
  assert.deepEqual(await assign(rebound, second.id, 409), external);
  assert.equal((await request(path(bound) + '/history')).length, 4);
  await click(`[data-open-concept-map="${bound.id}"]`);
  await wait(`currentConceptMap?.id === '${bound.id}'`);
  assert.equal(await client.evaluate('currentConceptMap.focus_question'), external.focus_question);
  await click('#closeConceptMap');
  await visible(card(bound));
  await menu(external);
  assert.deepEqual(await request(path(bound)), external);
  console.log('Concept-map project changes passed: assign, move, unlink, orphan, ID limits, revision conflict and reopen.');
}

if (require.main === module) withGallery(seed, exercise).catch(error => { console.error(error); process.exitCode = 1; });
