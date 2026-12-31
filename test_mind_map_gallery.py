import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from uuid import uuid4

import test_http
from server import Repository
from test_mind_maps import candidate
from workbench.agent_concept_maps import graph_catalog, read_graph
from workbench.agent_security import AgentError
from workbench.deletion_prepared import read_trash_index


class MindMapGalleryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve() / 'source'
        self.repo = Repository(self.root)

    def create_mind_map(self, category, project_id=None, *, branch_format=None):
        root_id = str(uuid4())
        branch_id = str(uuid4())
        return self.repo.create_mind_map({
            'creation_key': uuid4().hex,
            'version': 2 if branch_format else 1, 'kind': 'mind_map', 'root_id': root_id,
            'title': '同名', 'category': category, 'project_id': project_id,
            'layout': 'balanced', 'viewport': {'x': 0, 'y': 0, 'zoom': 1},
            'nodes': [
                {'id': root_id, 'text': '同名', 'children': [branch_id], 'collapsed': False},
                {'id': branch_id, 'text': '分支', 'children': [], 'collapsed': True, 'side': 'left',
                 **(branch_format or {})},
            ],
        })

    def test_separate_categories_and_portable_history(self):
        project = self.repo.create_project({'name': '项目一'})
        self.repo.save_concept_map_categories(['归档'])
        self.repo.save_mind_map_categories(['归档', '空分类'])
        first = self.create_mind_map('归档', project['id'], branch_format={'boundary': True, 'summary': '保留概要'})
        second = self.create_mind_map('未分类')
        self.assertNotEqual(first['id'], second['id'])
        self.assertEqual(self.repo.rename_mind_map_category('归档', '新分类')['updated_maps'], 1)
        self.assertEqual(self.repo.delete_mind_map_category('新分类')['updated_maps'], 1)
        self.assertIn('归档', self.repo.concept_map_categories())
        member = f"mind-maps/{first['id']}.json"
        with zipfile.ZipFile(io.BytesIO(self.repo.export_zip(project['id']))) as backup:
            self.assertNotIn(member, backup.namelist())
        destination = Path(self.temporary.name) / 'restored'
        with zipfile.ZipFile(io.BytesIO(self.repo.export_zip())) as backup:
            self.assertIsNone(backup.testzip())
            self.assertIn(member, backup.namelist())
            self.assertIn('config/mind-map-categories.json', backup.namelist())
            histories = sorted(name for name in backup.namelist() if name.startswith(f"history/{first['id']}/"))
            self.assertEqual(len(histories), 2)
            for name in [member, *histories]:
                self.assertEqual(backup.read(name), (self.root / name).read_bytes())
            backup.extractall(destination)
        restored = Repository(destination)
        self.assertIn('空分类', restored.mind_map_categories())
        self.assertNotIn('新分类', restored.mind_map_categories())
        summary = {item['id']: item for item in restored.list_mind_maps()}[first['id']]
        self.assertEqual(summary['project_id'], project['id'])
        self.assertEqual(summary['category'], '未分类')
        self.assertEqual(summary['version'], 2)
        self.assertEqual(restored.get_mind_map(first['id'])['nodes'], first['nodes'])
        self.assertEqual(len(restored.list_mind_map_history(first['id'])), 2)

    def test_local_trash_keeps_other_allocators_and_agent_catalog_operational(self):
        mind_map = self.create_mind_map('未分类', branch_format={'boundary': True, 'summary': '回收概要'})
        deleted = self.repo.delete_mind_map(mind_map['id'], {'expected_revision': mind_map['revision']})
        self.assertEqual(read_trash_index(self.root)[1][deleted['token']]['kind'], 'mind-map')
        project = self.repo.create_project({'name': '回收后创建项目'})
        concept = self.repo.create_concept_map({'title': '回收后创建概念图', 'project_id': project['id']})
        self.repo.restore_trash(deleted['token'])
        self.assertIn(mind_map['id'], {item['id'] for item in self.repo.list_mind_maps()})
        self.assertEqual(self.repo.get_mind_map(mind_map['id']), mind_map)
        self.assertEqual([item['id'] for item in graph_catalog(self.root)], [concept['id']])
        with self.assertRaises(AgentError) as denied:
            read_graph(self.root, mind_map['id'])
        self.assertEqual(denied.exception.status, 404)


class GalleryMindMapHTTPTests(unittest.TestCase):
    setUp = test_http.HTTPIntegrationTests.setUp
    tearDown = test_http.HTTPIntegrationTests.tearDown
    request = test_http.HTTPIntegrationTests.request
    request_json = test_http.HTTPIntegrationTests.request_json

    def test_mind_map_keeps_complete_project_id_and_damaged_catalogues_are_not_replaced(self):
        self.repo.create_project({'name': 'p' * 80})
        project = self.repo.create_project({'name': 'p' * 80 + 'B'})
        self.assertGreater(len(project['id']), 80)
        guarded = {'category': '未分类', 'require_existing_category': True}
        status, _, mind = self.request_json('POST', '/api/mind-maps', candidate() | guarded | {'project_id': project['id']})
        self.assertEqual((status, mind['project_id']), (201, project['id']))
        for kind, body in (('mind-map', candidate()), ('concept-map', {'title': '不能覆盖坏目录'})):
            path = self.repo.config_dir / (kind + '-categories.json')
            for damaged in (b'{', b'{}', b'[null]'):
                path.write_bytes(damaged)
                self.assertEqual(self.request_json('POST', '/api/' + kind + 's', body | guarded)[0], 400)
                self.assertEqual(path.read_bytes(), damaged)
        self.assertFalse((self.repo.config_dir / 'concept-map-ids.json').exists())
        self.assertEqual(self.repo.list_concept_maps(), [])
        self.assertEqual(len(self.repo.list_mind_maps()), 1)
        self.assertEqual(self.repo.get_mind_map(mind['id']), mind)

    def test_original_creation_precedes_category_and_project_rechecks(self):
        collection = '/api/mind-maps'
        self.repo.save_mind_map_categories(['待整理'])
        payload = candidate() | {'category': '待整理', 'project_id': self.project['id'],
                                 'require_existing_category': True}
        status, _, first = self.request_json('POST', collection, payload)
        self.assertEqual(status, 201)
        self.assertNotIn('require_existing_category', first)
        self.repo.rename_mind_map_category('待整理', '已改名')
        self.repo.delete_project(self.project['id'])
        status, _, retry = self.request_json('POST', collection, payload)
        self.assertEqual((status, retry['id'], retry['category']), (201, first['id'], '已改名'))
        self.assertNotIn('待整理', self.repo.mind_map_categories())
        self.assertEqual(len(self.repo.list_mind_maps()), 1)
        history, = self.repo.list_mind_map_history(first['id'])
        self.assertEqual(self.repo.get_mind_map_history(first['id'], history['version']), first)
        missing_project = payload | {'creation_key': uuid4().hex, 'category': '已改名'}
        self.assertEqual(self.request_json('POST', collection, missing_project)[0], 404)
        self.assertEqual(Repository(self.repo.root).get_mind_map(first['id']), retry)

    def test_deleted_target_fails_closed_for_create_and_move(self):
        collection = '/api/mind-maps'
        self.repo.save_concept_map_categories(['待整理'])
        self.repo.save_mind_map_categories(['待整理', '可移动'])
        payload = candidate() | {'category': '待整理', 'require_existing_category': True}
        self.repo.delete_mind_map_category('待整理')
        status, _, item = self.request_json('POST', collection, candidate())
        self.assertEqual(status, 201)
        path = collection + '/' + item['id']
        move = item | {'expected_revision': item['revision'], 'category': '待整理',
                       'require_existing_category': True}
        for method, url, data in (('POST', collection, payload), ('PATCH', path, move)):
            status, _, error = self.request_json(method, url, data)
            self.assertEqual((status, error['code']), (409, 'map_category_changed'))
            for invalid in ({'category': ' 可移动'}, {'category': None}, {'require_existing_category': 1}):
                self.assertEqual(self.request_json(method, url, data | invalid)[0], 400)
        self.assertNotIn('待整理', self.repo.mind_map_categories())
        self.assertIn('待整理', self.repo.concept_map_categories())
        self.assertEqual(len(self.repo.list_mind_maps()), 1)
        self.assertEqual(self.repo.get_mind_map(item['id']), item)
        self.assertEqual(self.repo.list_mind_map_history(item['id']), [])
        move.update(category='可移动', project_id=self.project['id'])
        status, _, saved = self.request_json('PATCH', path, move)
        self.assertEqual((status, saved['category'], saved['project_id']), (200, '可移动', self.project['id']))
        self.assertEqual(self.request_json('PATCH', path, move)[0], 409)
        self.assertEqual(saved['nodes'], item['nodes'])
        self.assertNotIn('require_existing_category', saved)
        fresh = Repository(self.repo.root)
        self.assertEqual(fresh.get_mind_map(saved['id']), saved)
        history, = fresh.list_mind_map_history(item['id'])
        self.assertEqual(fresh.get_mind_map_history(item['id'], history['version']), item)
        legacy = payload | {'require_existing_category': False, 'category': '旧调用分类'}
        self.assertEqual(self.request_json('POST', collection, legacy)[0], 201)
        self.assertIn('旧调用分类', self.repo.mind_map_categories())
