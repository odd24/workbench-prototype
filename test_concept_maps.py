import hashlib
import json
import subprocess
import sys
import threading
from unittest.mock import patch

import tempfile
import unittest
from pathlib import Path

import server
from server import Repository
from workbench.concept_maps import CONCEPT_MAP_HEIGHT, CONCEPT_MAP_WIDTH, ConceptMapRepository


class ConceptMapRepositoryTests(unittest.TestCase):
    def test_repository_facade_uses_extracted_concept_map_repository(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Repository(Path(directory))
            created = repo.create_concept_map({"title": "模块边界"})

            self.assertIsInstance(repo._concept_map_repository, ConceptMapRepository)
            self.assertEqual(repo._concept_map_repository.get(created["id"])[0], repo.get_concept_map(created["id"])[0])
            self.assertEqual(server.CONCEPT_MAP_WIDTH, CONCEPT_MAP_WIDTH)
            self.assertEqual(server.CONCEPT_MAP_HEIGHT, CONCEPT_MAP_HEIGHT)

    def test_update_is_atomically_persisted_and_reloaded(self):
        with tempfile.TemporaryDirectory() as directory:
            data_dir = Path(directory)
            repo = Repository(data_dir)
            created = repo.create_concept_map({"title": "原子写入"})
            repo.update_concept_map(created["id"], {
                "viewport": {"x": 12, "y": -8, "zoom": 1.4},
                "nodes": [{"id": "stable-node", "text": "稳定节点", "x": 10, "y": 20}],
            })

            self.assertEqual(list(repo.concept_maps_dir.glob("*.tmp")), [])
            reloaded = Repository(data_dir).get_concept_map(created["id"])[0]
            self.assertEqual(reloaded["nodes"][0]["id"], "stable-node")
            self.assertEqual(reloaded["viewport"], {"x": 12.0, "y": -8.0, "zoom": 1.4})


class ConceptMapVersionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.repo = Repository(self.root)
        self.item = self.repo.create_concept_map({'title':'版本图', 'nodes':[{'id':'a','text':'甲'}, {'id':'b','type':'linking_phrase','text':'关系'}], 'edges':[{'id':'e','from':'a','to':'b','arrowhead':'none'}]})
        self.id = self.item['id']
        self.path = self.root / 'concept-maps' / f'{self.id}.json'

    def tearDown(self):
        self.temp.cleanup()

    def test_project_binding_preserves_orphaned_graph_edit_and_original_history(self):
        project = self.repo.create_project({'name': '已归档项目', 'status': 'archived'})
        item = self.repo.create_concept_map({'title': '归属', 'project_id': project['id']})
        self.repo.delete_project(project['id'])
        self.assertIsNone(self.repo.project(project['id']))
        changed = self.repo.update_concept_map(item['id'], {'title': '保留原归属', 'expected_revision': item['revision']})
        self.assertEqual(changed['project_id'], project['id'])
        unbound = self.repo.update_concept_map(item['id'], {'project_id': None, 'expected_revision': changed['revision']})
        version = self.repo.list_concept_map_history(item['id'])[0]['version']
        restored = self.repo.restore_concept_map_history(item['id'], version, {'expected_revision': unbound['revision']})
        self.assertEqual(restored['project_id'], project['id'])
        self.assertEqual(Repository(self.root).get_concept_map(item['id'])[0], restored)

    def test_bytes_revision_read_only_and_legacy_update(self):
        raw = self.path.read_bytes()
        self.assertEqual(self.item['revision'], hashlib.sha256(raw).hexdigest())
        self.assertNotIn('revision', json.loads(raw))
        self.assertFalse((self.root/'history'/self.id).exists())
        self.repo.get_concept_map(self.id); self.repo.list_concept_maps(); self.repo.list_concept_map_history(self.id)
        self.assertFalse((self.root/'history'/self.id).exists())
        self.assertEqual(self.repo.list_concept_maps()[0]['revision'], self.item['revision'])
        after = self.repo.update_concept_map(self.id, {'title':'旧Python调用'})
        self.assertEqual(Repository(self.root).get_concept_map(self.id)[0], after)
        version = self.repo.list_concept_map_history(self.id)[0]['version']
        self.assertEqual((self.root/'history'/self.id/f'{version}.json').read_bytes(), raw)
        self.assertNotEqual(after['revision'], self.item['revision'])

    def test_prepare_external_conflict_and_raw_history_restore(self):
        # Preserve noncanonical formatting in snapshots; hash exact disk bytes.
        old = json.loads(self.path.read_bytes()); old['custom'] = {'keep':True}
        raw = ('  '+json.dumps(old,ensure_ascii=False)+'\n').encode('utf-8');self.path.write_bytes(raw)
        current = self.repo.get_concept_map(self.id)[0]
        prepared = self.repo.prepare_concept_map_update(self.id, {'title':'准备', 'expected_revision':current['revision']})
        self.path.write_bytes(raw+b' ')
        with self.assertRaises(FileExistsError): self.repo.apply_concept_map_write(prepared)
        self.assertEqual(self.repo.list_concept_map_history(self.id), [])
        self.path.write_bytes(raw)
        updated = self.repo.apply_concept_map_write(prepared)
        versions = self.repo.list_concept_map_history(self.id)
        snapshot = self.repo.get_concept_map_history(self.id, versions[0]['version'])
        self.assertEqual(snapshot['custom'], {'keep':True})
        restored = self.repo.restore_concept_map_history(self.id, versions[0]['version'], {'expected_revision':updated['revision']})
        self.assertEqual(restored['title'], '版本图');self.assertEqual(restored['custom'], {'keep':True})
        self.assertEqual([n['id'] for n in restored['nodes']], ['a','b'])
        self.assertEqual(restored['edges'][0]['arrowhead'],'none')
        self.assertEqual(len(self.repo.list_concept_map_history(self.id)),2)

    def test_concurrent_cas_has_one_winner_and_no_stale_history(self):
        barrier = threading.Barrier(3); results=[]
        def write(title):
            barrier.wait()
            try: self.repo.update_concept_map(self.id, {'title':title,'expected_revision':self.item['revision']});results.append('ok')
            except FileExistsError: results.append('conflict')
        threads=[threading.Thread(target=write,args=(str(i),)) for i in range(2)]
        for t in threads:t.start()
        barrier.wait()
        for t in threads:t.join(5);self.assertFalse(t.is_alive())
        self.assertCountEqual(results,['ok','conflict'])
        self.assertEqual(len(self.repo.list_concept_map_history(self.id)),1)
        with self.assertRaises(FileExistsError):self.repo.update_concept_map(self.id,{'expected_revision':self.item['revision']})

    def test_history_failure_target_failure_and_post_replace_failure(self):
        prepared=self.repo.prepare_concept_map_update(self.id,{'title':'后图'})
        raw=self.path.read_bytes()
        with patch('workbench.concept_maps.save_concept_map_snapshot',side_effect=OSError('history disk full')):
            with self.assertRaises(OSError):self.repo.apply_concept_map_write(prepared)
        self.assertEqual(self.path.read_bytes(),raw)
        with patch('workbench.concept_maps.atomic_write_bytes',side_effect=OSError('target disk full')):
            with self.assertRaises(OSError):self.repo.apply_concept_map_write(prepared)
        self.assertEqual(self.path.read_bytes(),raw)
        self.assertEqual(len(self.repo.list_concept_map_history(self.id)),1)
        def fail(stage):
            if stage=='target':raise OSError('response interrupted after replace')
        with self.assertRaises(OSError):self.repo.apply_concept_map_write(prepared,fail)
        self.assertEqual(Repository(self.root).get_concept_map(self.id)[0]['revision'],hashlib.sha256(prepared.after).hexdigest())
        with self.assertRaises(FileExistsError):self.repo.apply_concept_map_write(prepared)
        self.assertEqual(len(self.repo.list_concept_map_history(self.id)),1)

    def test_real_exit_history_and_target_no_automatic_replay(self):
        for stage in ('history','target'):
            with self.subTest(stage=stage):
                raw=self.path.read_bytes()
                code="""import os,sys
from pathlib import Path
from server import Repository
r=Repository(Path(sys.argv[1]));p=r.prepare_concept_map_update(sys.argv[2],{'title':sys.argv[3]})
r.apply_concept_map_write(p,lambda stage:os._exit(73) if stage==sys.argv[4] else None)
"""
                result=subprocess.run([sys.executable,'-c',code,str(self.root),self.id,stage,stage],capture_output=True,timeout=20)
                self.assertEqual(result.returncode,73,result.stderr)
                after=Repository(self.root).get_concept_map(self.id)[0]
                self.assertEqual(after['title'],'版本图' if stage=='history' else 'target')
                self.assertEqual(any(p.read_bytes()==raw for p in (self.root/'history'/self.id).glob('*.json')),True)
                stable=self.path.read_bytes();Repository(self.root);self.assertEqual(self.path.read_bytes(),stable)

    def test_legacy_supported_and_future_unknown_evidence_preserved(self):
        legacy=json.loads(self.path.read_bytes());legacy.pop('version');legacy['extra']='保留'
        self.path.write_text(json.dumps(legacy),encoding='utf-8')
        after=self.repo.update_concept_map(self.id,{'focus_question':'旧图'})
        self.assertEqual(after['version'],2);self.assertEqual(after['extra'],'保留')
        future={**legacy,'version':999};self.path.write_text(json.dumps(future),encoding='utf-8');raw=self.path.read_bytes()
        with self.assertRaises(ValueError):self.repo.update_concept_map(self.id,{'title':'不能降级'})
        self.assertEqual(self.path.read_bytes(),raw)
        directory=self.root/'history'/self.id
        unknown=directory/'20990101-000000-000000-deadbeef.json';unknown.write_bytes(raw)
        damaged=directory/'20990102-000000-000000-deadbeef.json';damaged.write_text('{broken',encoding='utf-8')
        entries=self.repo.list_concept_map_history(self.id)
        self.assertEqual(sum(not v['available'] for v in entries),2)
        for version in (unknown.stem,damaged.stem,'../../other'):
            with self.assertRaises(ValueError):self.repo.restore_concept_map_history(self.id,version,{'expected_revision':after['revision']})
        self.assertEqual(unknown.read_bytes(),raw);self.assertEqual(damaged.read_text(),'{broken')

    def test_category_trash_export_and_old_canvas_conflict(self):
        after=self.repo.update_concept_map(self.id,{'category':'原分类'})
        self.repo.rename_concept_map_category('原分类','新分类')
        with self.assertRaises(FileExistsError):self.repo.update_concept_map(self.id,{'title':'旧页面','expected_revision':after['revision']})
        self.repo.delete_concept_map_category('新分类')
        self.assertEqual(len(self.repo.list_concept_map_history(self.id)),3)
        history = {p.relative_to(self.root).as_posix(): p.read_bytes()
                   for p in (self.root / 'history' / self.id).glob('*.json')}
        self.assertEqual(len(history), 3)
        entry=self.repo.delete_concept_map(self.id)
        self.repo.restore_trash(entry['token'])
        current=Repository(self.root).get_concept_map(self.id)[0]
        self.assertEqual(current['category'],'未分类')
        import io,zipfile
        with zipfile.ZipFile(io.BytesIO(self.repo.export_zip())) as z:
            data=json.loads(z.read(f'concept-maps/{self.id}.json'))
            self.assertNotIn('revision',data);self.assertEqual(data['version'],2)
            self.assertEqual(z.read(f'concept-maps/{self.id}.json'), self.path.read_bytes())
            for name, original in history.items():
                self.assertEqual(z.read(name), original)

    def test_external_write_during_history_does_not_get_overwritten(self):
        prepared=self.repo.prepare_concept_map_update(self.id,{'title':'候选'})
        original=self.path.read_bytes()
        def edit(stage):
            if stage=='history':self.path.write_bytes(original+b' ')
        with self.assertRaises(FileExistsError):self.repo.apply_concept_map_write(prepared,edit)
        self.assertEqual(self.path.read_bytes(),original+b' ')
        self.assertEqual((self.root/'history'/self.id/f'{prepared.history_version}.json').read_bytes(),original)

    def test_partial_category_failure_reports_error_and_keeps_each_graph_history(self):
        self.repo.update_concept_map(self.id,{'category':'批量'})
        other=self.repo.create_concept_map({'title':'第二张','category':'批量'})
        domain=self.repo._concept_map_repository;original=domain.update;calls=[]
        def fail_second(map_id,payload):
            calls.append(map_id)
            if len(calls)==2:raise OSError('second graph failed')
            return original(map_id,payload)
        with patch.object(domain,'update',side_effect=fail_second):
            with self.assertRaises(OSError):self.repo.rename_concept_map_category('批量','迁移')
        self.assertEqual(len(calls),2)
        cats=[self.repo.get_concept_map(i)[0]['category'] for i in (self.id,other['id'])]
        self.assertCountEqual(cats,['批量','迁移'])
        self.assertEqual(len(self.repo.list_concept_map_history(calls[0]))>=1,True)
        # Retry migrates only the remaining graph; no claim of a multi-file transaction.
        self.repo.rename_concept_map_category('批量','继续')
        self.assertNotIn('批量',[self.repo.get_concept_map(i)[0]['category'] for i in (self.id,other['id'])])

    def test_invalid_payload_limits_and_supported_normalization_unchanged(self):
        before=self.path.read_bytes()
        for payload in ({'nodes':[{}]*501},{'edges':[{}]*1001},{'title':''},{'expected_revision':'no'},{'nodes':{}},{'version':999},[]):
            with self.assertRaises(ValueError):self.repo.update_concept_map(self.id,payload)
            self.assertEqual(self.path.read_bytes(),before)
        after=self.repo.update_concept_map(self.id,{'nodes':[{'id':'dup','text':'x'*600,'x':999999,'color':'bad','width':9999},{'id':'dup','type':'unknown','font_size':999}], 'viewport':{'zoom':999}})
        self.assertEqual([n['id'] for n in after['nodes']],['dup','node-2'])
        self.assertEqual(len(after['nodes'][0]['text']),500);self.assertEqual(after['nodes'][0]['width'],420)
        self.assertEqual(after['nodes'][0]['color'],'#ffffff');self.assertEqual(after['nodes'][0]['x'],0)
        self.assertEqual(after['nodes'][1]['type'],'concept');self.assertEqual(after['viewport']['zoom'],3)


import test_http

class ConceptMapHTTPVersionTests(unittest.TestCase):
    setUp = test_http.HTTPIntegrationTests.setUp
    tearDown = test_http.HTTPIntegrationTests.tearDown
    request = test_http.HTTPIntegrationTests.request
    request_json = test_http.HTTPIntegrationTests.request_json

    def test_project_id_must_match_exactly_before_allocation_or_history(self):
        prefix = 'p' * 80
        first = self.repo.create_project({'name': prefix})
        second = self.repo.create_project({'name': prefix + 'B'})
        self.assertEqual((first['id'], second['id']), (prefix, prefix + '-2'))
        endpoint = '/api/concept-maps'
        status, _, item = self.request_json('POST', endpoint, {'title': '独立图'})
        self.assertEqual((status, item['project_id']), (201, None))
        cursor = self.repo.config_dir / 'concept-map-ids.json'
        categories = self.repo.config_dir / 'concept-map-categories.json'
        before = cursor.read_bytes(), categories.read_bytes()
        for project_id, expected in ((second['id'], 400), ('', 400), (prefix + ' ', 400),
                                     (0, 400), ([], 400), ('../x', 400), ('missing', 404),
                                     (prefix.upper(), 404)):
            with self.subTest(project_id=project_id):
                candidate = {'title': '不可误绑', 'category': '拒绝时不能补目录', 'project_id': project_id}
                self.assertEqual(self.request_json('POST', endpoint, candidate)[0], expected)
                candidate['expected_revision'] = item['revision']
                self.assertEqual(self.request_json('PATCH', endpoint + '/' + item['id'], candidate)[0], expected)
                binding = {'project_id': project_id, 'expected_revision': item['revision']}
                self.assertEqual(self.request_json('PATCH', endpoint + '/' + item['id'], binding)[0], expected)
        self.assertEqual((cursor.read_bytes(), categories.read_bytes()), before)
        self.assertEqual(self.repo.get_concept_map(item['id'])[0], item)
        self.assertEqual(self.repo.list_concept_map_history(item['id']), [])
        self.assertEqual(len(self.repo.list_concept_maps()), 1)
        for project_id in (prefix, None):
            status, _, created = self.request_json('POST', endpoint, {'title': '已确认', 'project_id': project_id})
            self.assertEqual((status, created['project_id']), (201, project_id))
            self.assertEqual(Repository(self.repo.root).get_concept_map(created['id'])[0], created)

    def test_gallery_moves_preserve_graph_and_raw_history(self):
        target = self.repo.create_project({'name': '归档目标', 'status': 'archived'})
        self.repo.save_concept_map_categories(['图库目标'])
        endpoint = '/api/concept-maps'
        self.repo.create_concept_map({'title': '带更新时间的图'})
        for index, version in enumerate((None, 1, 2), 1):
            with self.subTest(version=version):
                map_id = f'CMAP-900{index}'
                url = endpoint + '/' + map_id
                path = self.repo.concept_maps_dir / f'{map_id}.json'
                graph = {'id': map_id, 'title': '原图',
                         'nodes': [{'id': 'a', 'text': '甲', 'extra': 1}, {'id': 'b', 'text': '乙'}],
                         'edges': [{'id': 'e', 'from': 'a', 'to': 'b', 'label': '原连接词', 'extra': 2}]}
                if version is not None:
                    graph['version'] = version
                if version == 2:
                    graph.update(project_id=self.project['id'], category='原分类', viewport={'x': 12, 'y': 8, 'zoom': 1.5})
                path.write_bytes(json.dumps(graph, ensure_ascii=False).encode('utf-8'))
                status, _, summaries = self.request_json('GET', endpoint)
                self.assertEqual(status, 200)
                self.assertEqual(summaries[-1]['id'], map_id)
                snapshots = []
                expected = graph
                for change in ({'category': '图库目标'}, {'project_id': target['id']}, {'project_id': None}):
                    snapshots.append(path.read_bytes())
                    binding = change | {'expected_revision': hashlib.sha256(snapshots[-1]).hexdigest()}
                    if 'category' in change:
                        binding['require_existing_category'] = True
                    status, _, saved = self.request_json('PATCH', url, binding)
                    self.assertEqual(status, 200)
                    raw = path.read_bytes()
                    expected = expected | change | {'updated': saved['updated']}
                    self.assertEqual(json.loads(raw), expected)
                    self.assertEqual(saved, json.loads(raw) | {'revision': hashlib.sha256(raw).hexdigest()})
                    self.assertEqual(self.request_json('PATCH', url, binding)[0], 409)
                    self.assertEqual(path.read_bytes(), raw)
                history = self.repo.history_dir / map_id
                self.assertCountEqual([p.read_bytes() for p in history.glob('*.json')], snapshots)

    def test_gallery_moves_reject_invalid_graph_without_history(self):
        map_id = 'CMAP-9001'
        path = self.repo.concept_maps_dir / f'{map_id}.json'
        for invalid in ({'id': 'CMAP-9002'}, {'version': 999}, {'title': ''}, {'nodes': {}}):
            with self.subTest(invalid=invalid):
                raw = json.dumps({'id': map_id, 'title': '原图'} | invalid).encode('utf-8')
                path.write_bytes(raw)
                for change in ({'project_id': self.project['id']}, {'category': '未分类', 'require_existing_category': True}):
                    binding = change | {'expected_revision': hashlib.sha256(raw).hexdigest()}
                    self.assertEqual(self.request_json('PATCH', '/api/concept-maps/' + map_id, binding)[0], 400)
                self.assertEqual(path.read_bytes(), raw)
                self.assertEqual(self.repo.list_concept_map_history(map_id), [])

    def test_category_guard_rechecks_type_without_resurrecting_names(self):
        endpoint = '/api/concept-maps'
        self.repo.save_mind_map_categories(['待整理'])
        self.repo.save_concept_map_categories(['待整理'])
        candidate = {'title': '目标', 'category': '待整理', 'require_existing_category': True}
        status, _, source = self.request_json('POST', endpoint, {**candidate, 'category': '未分类'})
        self.assertEqual(status, 201)
        self.repo.rename_concept_map_category('待整理', '已改名')
        cursor = self.repo.config_dir / 'concept-map-ids.json'
        before = cursor.read_bytes()
        path = endpoint + '/' + source['id']
        for method, url in (('POST', endpoint), ('PATCH', path)):
            payload = {**candidate, 'expected_revision': source['revision']}
            status, _, error = self.request_json(method, url, payload)
            self.assertEqual((status, error['code']), (409, 'map_category_changed'))
            for invalid in ({'category': []}, {'category': ' 已改名 '}, {'category': ''},
                            {'require_existing_category': 1}, {'require_existing_category': 'true'}):
                self.assertEqual(self.request_json(method, url, payload | invalid)[0], 400)
        self.assertEqual(cursor.read_bytes(), before)
        self.assertNotIn('待整理', self.repo.concept_map_categories())
        self.assertIn('待整理', self.repo.mind_map_categories())
        self.assertEqual(self.repo.list_concept_map_history(source['id']), [])
        self.assertEqual(self.repo.get_concept_map(source['id'])[0], source)
        self.assertEqual(len(self.repo.list_concept_maps()), 1)
        move = {'category': '已改名', 'require_existing_category': True, 'expected_revision': source['revision']}
        status, _, moved = self.request_json('PATCH', path, move)
        self.assertEqual((status, moved['category']), (200, '已改名'))
        self.assertEqual(self.request_json('PATCH', path, move)[0], 409)
        fresh = Repository(self.repo.root)
        self.assertEqual(fresh.get_concept_map(source['id'])[0], moved)
        self.assertNotIn('require_existing_category', moved)
        history, = fresh.list_concept_map_history(source['id'])
        self.assertEqual(fresh.get_concept_map_history(source['id'], history['version']), source)
        self.assertEqual(self.request_json('POST', endpoint, {'title': '旧请求', 'category': '兼容分类'})[0], 201)
        self.assertIn('兼容分类', self.repo.concept_map_categories())

    def test_denied_replace_can_retry_with_latest_input_and_one_snapshot(self):
        _, _, item = self.request_json('POST', '/api/concept-maps', {'title':'开始'})
        endpoint = '/api/concept-maps/' + item['id']
        payload = {'title':'第一次编辑', 'expected_revision':item['revision']}

        def deny(path, content):
            error = PermissionError('test replacement denied')
            error.winerror = 5
            error.filename2 = str(path)
            raise error

        with patch('workbench.concept_maps.atomic_write_bytes', side_effect=deny):
            for _ in range(2):
                status, _, error = self.request_json('PATCH', endpoint, payload)
                self.assertEqual(status, 503)
                self.assertEqual(error['code'], 'concept_map_replace_denied')
                self.assertRegex(error['attempted_revision'], r'^[0-9a-f]{64}$')
        self.assertEqual(self.request_json('GET', endpoint)[2]['revision'], item['revision'])
        status, _, result = self.request_json('PATCH', endpoint, {**payload, 'title':'后续输入'})
        self.assertEqual((status, result['title']), (200, '后续输入'))
        self.assertEqual(len(self.request_json('GET', endpoint + '/history')[2]), 1)

    def test_cas_upgrade_history_restore_and_missing_resource(self):
        status,_,item=self.request_json('POST','/api/concept-maps',{'title':'HTTP图'})
        self.assertEqual(status,201)
        endpoint=f"/api/concept-maps/{item['id']}"
        for payload in ({'title':'旧缓存'}, {'title':'null','expected_revision':None}):
            status,_,error=self.request_json('PATCH',endpoint,payload)
            self.assertEqual(status,409);self.assertIn('刷新',error['error'])
        status,_,updated=self.request_json('PATCH',endpoint,{'title':'更新','expected_revision':item['revision']})
        self.assertEqual(status,200)
        self.assertEqual(self.request_json('PATCH',endpoint,{'title':'旧版本','expected_revision':item['revision']})[0],409)
        status,_,history=self.request_json('GET',endpoint+'/history');self.assertEqual(status,200)
        version=history[0]['version']
        self.assertEqual(self.request_json('POST',endpoint+f'/history/{version}/restore',{})[0],409)
        self.assertEqual(self.request_json('POST',endpoint+f'/history/{version}/restore',{'expected_revision':item['revision']})[0],409)
        status,_,restored=self.request_json('POST',endpoint+f'/history/{version}/restore',{'expected_revision':updated['revision']})
        self.assertEqual(status,200);self.assertEqual(restored['title'],item['title'])
        self.assertEqual(self.request_json('GET',endpoint+'/history/20000101-000000-000000')[0],404)
        self.assertEqual(self.request_json('PATCH',endpoint,{'title':'bad','expected_revision':'bad'})[0],400)


if __name__ == "__main__":
    unittest.main()
