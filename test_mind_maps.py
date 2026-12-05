import copy
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from unittest.mock import patch

import test_http
from server import Repository
from workbench import mind_maps
from workbench.write_coordinator import RevisionConflict


def candidate():
    root = str(uuid4())
    return {'kind': 'mind_map', 'version': 1, 'creation_key': uuid4().hex,
            'title': '中心', 'root_id': root, 'layout': 'balanced',
            'viewport': {'x': 0, 'y': 0, 'zoom': 1},
            'nodes': [
                {'id': root, 'text': '中心', 'children': ['b', 'a'], 'collapsed': False},
                {'id': 'a', 'text': '分支 A', 'children': ['leaf'], 'collapsed': True, 'side': 'left'},
                {'id': 'b', 'text': '分支 B', 'children': [], 'collapsed': False, 'side': 'right'},
                {'id': 'leaf', 'text': '🧭', 'children': [], 'collapsed': False},
            ]}


class MindMapTests(unittest.TestCase):
    def setUp(self):
        harness = test_http.HTTPIntegrationTests()
        harness.setUp()
        self.addCleanup(harness.tearDown)
        self.request = harness.request_json
        self.repo = harness.repo

    def checked_request(self, method, path, payload, expected):
        status, _, body = self.request(method, path, payload)
        self.assertEqual(status, expected, body)
        return body

    def test_create_round_trip_and_conditional_history(self):
        data = candidate()
        collection = '/api/mind-maps'
        created = self.checked_request('POST', collection, data, 201)
        map_id = 'MMAP-' + data['creation_key']
        self.assertEqual(created['id'], map_id)
        path = f'{collection}/{map_id}'
        source = self.repo.mind_maps_dir / f'{map_id}.json'
        before = source.read_bytes()
        self.assertEqual(Repository(self.repo.root).get_mind_map(map_id), created)
        summary, = self.checked_request('GET', collection, None, 200)
        self.assertEqual((summary['node_count'], summary['edge_count']), (4, 3))
        renamed = copy.deepcopy(created)
        renamed['title'] = renamed['nodes'][0]['text'] = '中心改名'
        renamed['nodes'][-1]['text'] *= 500
        self.checked_request('PATCH', path, renamed, 409)
        renamed['expected_revision'] = created['revision']
        saved = self.checked_request('PATCH', path, renamed, 200)
        self.assertEqual(saved['nodes'][0]['children'], ['b', 'a'])
        self.assertEqual(saved['nodes'][1]['side'], 'left')
        self.assertEqual(saved['nodes'][-1]['text'], renamed['nodes'][-1]['text'])
        self.checked_request('PATCH', path, renamed, 409)
        entry, = self.checked_request('GET', path + '/history', None, 200)
        self.assertEqual((self.repo.history_dir / map_id / (entry['version'] + '.json')).read_bytes(), before)
        version_path = path + '/history/' + entry['version']
        self.assertEqual(self.checked_request('GET', version_path, None, 200), created)
        self.checked_request('POST', version_path + '/restore', {'expected_revision': created['revision']}, 409)
        restored = self.checked_request('POST', version_path + '/restore', {'expected_revision': saved['revision']}, 200)
        self.assertEqual(restored['nodes'], created['nodes'])
        self.assertEqual(len(self.repo.list_mind_map_history(map_id)), 2)

    def test_format_and_layout_round_trip_with_v1_downgrade_protection(self):
        original = self.repo.create_mind_map(candidate())
        map_id = original['id']
        path = f'/api/mind-maps/{map_id}'
        formatted = copy.deepcopy(original) | {
            'version': 2, 'layout': 'left', 'theme': 'forest', 'font': 'mono',
            'palette': {'colors': ['#ABCDEF'] * 6, 'background': '#123ABC'},
            'expected_revision': original['revision'],
        }
        formatted['nodes'][1]['style'] = {
            'text_color': '#123ABC', 'fill_color': '#ABCDEF', 'font_size': 36,
            'shape': 'pill', 'bold': True, 'italic': False,
        }
        formatted['nodes'][1]['floating'] = {'x': -1_000_000, 'y': 647.5}
        formatted['nodes'][0]['boundary'] = True
        formatted['nodes'][1]['summary'] = '  一级概要  '
        formatted['nodes'][-1]['summary'] = '深层概要'
        formatted['relationships'] = [
            {'id': 'relation-a', 'from': 'a', 'to': 'b', 'label': '  关系  '},
            {'id': 'relation-b', 'from': 'b', 'to': 'leaf', 'label': ''},
        ]
        saved = self.checked_request('PATCH', path, formatted, 200)
        self.assertEqual(saved['palette']['background'], '#123abc')
        self.assertEqual(saved['nodes'][1]['style'], {
            'text_color': '#123abc', 'fill_color': '#abcdef', 'font_size': 36,
            'shape': 'pill', 'bold': True, 'italic': False,
        })
        self.assertEqual(saved['nodes'][1]['floating'], {'x': -1_000_000, 'y': 647.5})
        self.assertIs(saved['nodes'][0]['boundary'], True)
        self.assertEqual(saved['nodes'][1]['summary'], '一级概要')
        self.assertEqual(saved['nodes'][-1]['summary'], '深层概要')
        self.assertEqual(saved['relationships'], [
            {'id': 'relation-a', 'from': 'a', 'to': 'b', 'label': '关系'},
            {'id': 'relation-b', 'from': 'b', 'to': 'leaf', 'label': ''},
        ])
        self.assertEqual(Repository(self.repo.root).get_mind_map(map_id), saved)
        summary, = self.repo.list_mind_maps()
        self.assertEqual((summary['node_count'], summary['edge_count']), (4, 4))
        history, = self.repo.list_mind_map_history(map_id)
        self.checked_request('PATCH', path, original | {'expected_revision': saved['revision']}, 409)
        alternate = saved | {'layout': 'down', 'expected_revision': saved['revision']}
        saved = self.checked_request('PATCH', path, alternate, 200)
        self.assertEqual(saved['layout'], 'down')
        formatted_snapshot = next(entry['version'] for entry in self.repo.list_mind_map_history(map_id)
                                  if entry['revision'] == alternate['expected_revision'])
        snapshot = self.repo.get_mind_map_history(map_id, formatted_snapshot)
        self.assertIs(snapshot['nodes'][0]['boundary'], True)
        self.assertEqual(snapshot['nodes'][-1]['summary'], '深层概要')
        restored = self.checked_request('POST', path + '/history/' + history['version'] + '/restore',
                                        {'expected_revision': saved['revision']}, 200)
        self.assertEqual(restored['version'], 1)
        self.assertNotIn('theme', restored)
        self.assertNotIn('style', restored['nodes'][1])
        self.assertNotIn('floating', restored['nodes'][1])
        self.assertNotIn('relationships', restored)
        self.assertNotIn('boundary', restored['nodes'][0])
        self.assertNotIn('summary', restored['nodes'][1])

    def test_invalid_relationships_are_rejected_without_writes(self):
        made = self.repo.create_mind_map(candidate())
        map_id = made['id']
        path = f'/api/mind-maps/{map_id}'
        relation = {'id': 'r', 'from': 'a', 'to': 'b', 'label': '关联'}
        invalid = (
            (1, [relation]),
            (2, [relation] * 501),
            (2, [relation | {'to': 'missing'}]),
            (2, [relation | {'to': 'a'}]),
            (2, [relation | {'label': '关联' * 61}]),
            (2, [relation | {'label': 3}]),
            (2, [relation, relation | {'to': 'leaf'}]),
            (2, [relation, relation | {'id': 'r2', 'from': 'b', 'to': 'a'}]),
        )
        for version, relationships in invalid:
            with self.subTest(version=version, relationships=len(relationships)):
                self.checked_request('PATCH', path, made | {
                    'version': version, 'relationships': relationships, 'expected_revision': made['revision'],
                }, 400)
                self.assertEqual(self.repo.get_mind_map(map_id), made)
                self.assertEqual(self.repo.list_mind_map_history(map_id), [])

    def test_multi_topic_boundary_round_trip_and_history(self):
        data = candidate() | {'version': 2, 'theme': 'forest'}
        data['nodes'][0]['children'] = ['a', 'b', 'c', 'd']
        for node_id in ('c', 'd'):
            data['nodes'].append({'id': node_id, 'side': 'left', 'text': node_id,
                                  'children': [], 'collapsed': False})
        original = self.repo.create_mind_map(data)
        map_id = original['id']
        path = f'/api/mind-maps/{map_id}'
        group = {'id': 'boundary-a', 'topics': ['a', 'c']}
        mixed = {'id': 'boundary-b', 'topics': ['a', 'b']}
        draft = original | {'version': 3, 'expected_revision': original['revision']}
        valid = draft | {'boundaries': [group, mixed], 'layout': 'right'}
        invalid = [draft, valid | {'version': 2}, valid | {'boundaries': [group] * 501},
                   valid | {'boundaries': [group, group | {'id': 'boundary-b'}]},
                   valid | {'boundaries': [group, group | {'topics': ['c', 'd']}]},
                   valid | {'boundaries': [group | {'extra': True}]}]
        for topics in (['a'], ['b', 'd'], ['a', 'leaf'], ['a', 'd'], ['c', 'a'],
                       ['a', 'a'], ['a', 'missing'], [original['root_id'], 'a']):
            invalid.append(valid | {'boundaries': [group | {'topics': topics}]})
        floating = copy.deepcopy(valid)
        floating['nodes'][1]['floating'] = {'x': 10, 'y': 20}
        invalid.append(floating)
        for payload in invalid:
            self.checked_request('PATCH', path, payload, 400)
            self.assertEqual(self.repo.get_mind_map(map_id), original)
            self.assertEqual(self.repo.list_mind_map_history(map_id), [])
        saved = self.checked_request('PATCH', path, valid, 200)
        self.assertEqual(saved['boundaries'], [group, mixed])
        self.assertEqual(saved['theme'], 'forest')
        self.assertEqual(Repository(self.repo.root).get_mind_map(map_id), saved)
        self.checked_request('PATCH', path, original | {'expected_revision': saved['revision']}, 409)
        saved = self.checked_request('PATCH', path, saved | {'layout': 'balanced', 'expected_revision': saved['revision']}, 200)
        self.assertEqual(saved['boundaries'], [group, mixed])
        empty = self.checked_request('PATCH', path, saved | {'boundaries': [], 'expected_revision': saved['revision']}, 200)
        snapshot = next(entry for entry in self.repo.list_mind_map_history(map_id) if entry['revision'] == saved['revision'])
        restored = self.checked_request('POST', path + '/history/' + snapshot['version'] + '/restore',
                                        {'expected_revision': empty['revision']}, 200)
        self.assertEqual(restored['boundaries'], [group, mixed])

    def test_invalid_tree_and_versions_leave_files_untouched(self):
        made = self.repo.create_mind_map(candidate())
        path = f"/api/mind-maps/{made['id']}"
        source = self.repo.mind_maps_dir / (made['id'] + '.json')
        before = source.read_bytes()
        variants = (
            lambda p: p['nodes'].append(p['nodes'][1]),
            lambda p: p['nodes'][0]['children'].append('a'),
            lambda p: p['nodes'][0]['children'].append('missing'),
            lambda p: p['nodes'][0]['children'].remove('a'),
            lambda p: p['nodes'][2]['children'].append(p['root_id']),
            lambda p: p['nodes'][-1]['children'].append('leaf'),
            lambda p: p['nodes'][1]['children'].append('b'),
            lambda p: p['nodes'][0]['children'].remove('a') or p['nodes'][-1]['children'].append('a'),
            lambda p: p.update(title='不同标题'),
            lambda p: p['nodes'][-1].update(text='🧭' * 501),
            lambda p: p['nodes'][0].update(text='🧭' * 121),
            lambda p: p['viewport'].update(zoom=0.19),
            lambda p: p['nodes'][1].update(side='down'),
            lambda p: p.update(layout='left'),
            lambda p: p.update(version=2, palette={'colors': [], 'background': '#ffffff'}),
            lambda p: p.update(version=2, font='system'),
            lambda p: p.update(version=2, theme='light'),
            lambda p: p.update(version=2) or p['nodes'][1].update(style={'font_size': True}),
            lambda p: p.update(version=2) or p['nodes'][1].update(style={'text_color': 'red'}),
            lambda p: p.update(version=2) or p['nodes'][1].update(style={'shape': 'ellipse'}),
            lambda p: p.update(version=2) or p['nodes'][1].update(style={'bold': 1}),
            lambda p: p.update(version=2) or p['nodes'][1].update(style={'italic': 'false'}),
            lambda p: p['nodes'][1].update(floating={'x': 0, 'y': 0}),
            lambda p: p.update(version=2) or p['nodes'][0].update(floating={'x': 0, 'y': 0}),
            lambda p: p.update(version=2) or p['nodes'][-1].update(floating={'x': 0, 'y': 0}),
            lambda p: p.update(version=2) or p['nodes'][1].update(floating={'x': 1_000_001, 'y': 0}),
            lambda p: p.update(version=2) or p['nodes'][1].update(floating={'x': True, 'y': 0}),
            lambda p: p.update(version=2) or p['nodes'][1].update(floating={'x': '10', 'y': 0}),
            lambda p: p['nodes'][1].update(boundary=True),
            lambda p: p['nodes'][1].update(summary='旧版不支持'),
            lambda p: p.update(version=2) or p['nodes'][1].update(boundary=False),
            lambda p: p.update(version=2) or p['nodes'][1].update(boundary=1),
            lambda p: p.update(version=2) or p['nodes'][1].update(summary='  '),
            lambda p: p.update(version=2) or p['nodes'][1].update(summary='字' * 121),
            lambda p: p.update(version=4),
        )
        for corrupt in variants:
            with self.subTest(corrupt=corrupt):
                malformed = copy.deepcopy(made) | {'expected_revision': made['revision']}
                corrupt(malformed)
                self.checked_request('PATCH', path, malformed, 400)
                self.assertEqual(source.read_bytes(), before)
                self.assertEqual(self.repo.list_mind_map_history(made['id']), [])
        valid = copy.deepcopy(made) | {'expected_revision': made['revision']}
        valid['title'] = valid['nodes'][0]['text'] = '🧭' * 120
        accepted = self.checked_request('PATCH', path, valid, 200)
        history, = self.repo.list_mind_map_history(made['id'])
        unknown = json.loads(before) | {'version': 4}
        snapshot = self.repo.history_dir / made['id'] / (history['version'] + '.json')
        snapshot.write_text(json.dumps(unknown), encoding='utf-8')
        self.checked_request('POST', path + '/history/' + history['version'] + '/restore',
                             {'expected_revision': accepted['revision']}, 400)
        self.assertEqual(self.repo.get_mind_map(made['id']), accepted)
        source.write_text(json.dumps(unknown), encoding='utf-8')
        unknown_bytes = source.read_bytes()
        self.checked_request('PATCH', path, valid, 400)
        self.assertEqual(source.read_bytes(), unknown_bytes)
        self.assertEqual(len(self.repo.list_mind_map_history(made['id'])), 1)

    def test_creation_id_is_fixed_across_concurrency_delete_and_purge(self):
        data = candidate()
        for bad_key in ('A' * 32, str(uuid4()), '0' * 31, '../' + '0' * 29):
            self.checked_request('POST', '/api/mind-maps', data | {'creation_key': bad_key}, 400)
        self.assertEqual(list(self.repo.mind_maps_dir.iterdir()), [])
        with ThreadPoolExecutor(max_workers=2) as workers:
            first, second = workers.map(self.repo.create_mind_map, (data, data))
        self.assertEqual(first, second)
        self.assertEqual(len(list(self.repo.mind_maps_dir.iterdir())), 1)
        self.checked_request('POST', '/api/mind-maps', candidate() | {'creation_key': data['creation_key']}, 409)
        with self.assertRaises(RevisionConflict):
            self.repo.delete_mind_map(first['id'], {})
        deleted = self.checked_request('DELETE', '/api/mind-maps/' + first['id'],
                                       {'expected_revision': first['revision']}, 200)
        self.checked_request('GET', '/api/mind-maps/' + first['id'], None, 404)
        self.checked_request('POST', '/api/mind-maps', data, 409)
        self.repo.restore_trash(deleted['token'])
        self.assertEqual(self.repo.get_mind_map(first['id']), first)
        deleted = self.repo.delete_mind_map(first['id'], {'expected_revision': first['revision']})
        self.repo.purge_trash(deleted['token'])
        with self.assertRaises(RevisionConflict):
            Repository(self.repo.root).create_mind_map(data)
        replacement = self.repo.create_mind_map(data | {'creation_key': uuid4().hex})
        self.assertNotEqual(first['id'], replacement['id'])

    def test_maximum_nodes_and_failure_after_history(self):
        data = candidate()
        root = data['nodes'][0]
        children = [{'id': f'node-{index}', 'text': '子', 'children': [], 'collapsed': False, 'side': 'right'}
                    for index in range(500)]
        root['children'] = [node['id'] for node in children]
        data['nodes'] = [root, *children]
        self.checked_request('POST', '/api/mind-maps', data, 400)
        root['children'].pop()
        data['nodes'].pop()
        created = self.repo.create_mind_map(data)
        self.assertEqual(len(created['nodes']), 500)
        target = self.repo.mind_maps_dir / (created['id'] + '.json')
        before = target.read_bytes()
        revised = copy.deepcopy(created) | {'expected_revision': created['revision']}
        revised['nodes'][-1]['text'] = '更新'
        write = mind_maps.atomic_write_bytes

        def stop_before_publish(path, raw):
            if path == target:
                raise OSError('模拟正文写入失败')
            write(path, raw)

        with patch.object(mind_maps, 'atomic_write_bytes', stop_before_publish):
            with self.assertRaises(OSError):
                self.repo.update_mind_map(created['id'], revised)
        self.assertEqual(self.repo.get_mind_map(created['id']), created)
        snapshot, = self.repo.list_mind_map_history(created['id'])
        self.assertEqual(snapshot['revision'], created['revision'])
        self.assertEqual(target.read_bytes(), before)
        saved = self.repo.update_mind_map(created['id'], revised)
        self.assertEqual(Repository(self.repo.root).get_mind_map(created['id']), saved)
