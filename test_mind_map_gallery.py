import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from uuid import uuid4

from server import Repository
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
