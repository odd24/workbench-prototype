"""Local tree graphs, byte revisions, and original-byte history."""

import json
import math
import re
import sys
from datetime import datetime
from uuid import uuid4

from .document_attachments import safe_local_path
from .map_ownership import check_map_category
from .persistence import atomic_write_bytes
from .project_identity import identity_key
from .security import validate_category_name
from .markdown_io import now_iso
from .write_coordinator import RevisionConflict, content_revision


MAP_ID = r'MMAP-[a-f0-9]{32}'
NODE_ID = r'[A-Za-z0-9_-]{1,128}'
HISTORY_ID = r'[0-9]{8}-[0-9]{6}-[0-9]{6}-[a-f0-9]{8}'
HEX_COLOR = r'#[0-9a-fA-F]{6}'
THEMES = ('classic', 'ocean', 'forest', 'ink', 'sunset')
FONTS = ('sans', 'serif', 'mono')
NODE_SHAPES = ('rounded', 'pill', 'box', 'underline')
NODE_STYLE_FIELDS = {'text_color', 'fill_color', 'font_size', 'shape', 'bold', 'italic'}


def _matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def _checked_path(path):
    return safe_local_path(path.parent, path.name, (path.parent,), decode=False)


def _check_version(item):
    if not isinstance(item, dict) or item.get('kind') != 'mind_map':
        raise ValueError('思维导图数据类型无效')
    if type(item.get('version')) is not int or item['version'] not in (1, 2, 3):
        raise ValueError('思维导图版本尚不支持，请保留原文件')


def _text(value, limit, *, minimum=1):
    if not isinstance(value, str):
        raise ValueError('主题文字格式无效')
    value = value.strip()
    if not minimum <= len(value) <= limit or any('\ud800' <= char <= '\udfff' for char in value):
        raise ValueError(f'文字须为 {minimum}–{limit} 个 Unicode 字符')
    return value


def _relationships(item, by_id):
    raw = item['relationships']
    if item['version'] < 2 or not isinstance(raw, list) or len(raw) > 500:
        raise ValueError('思维导图关系线需要新版文件，且不能超过 500 条')
    result, ids, pairs = [], set(), set()
    for relation in raw:
        if not isinstance(relation, dict) or set(relation) != {'id', 'from', 'to', 'label'}:
            raise ValueError('思维导图关系线格式无效')
        key, start, end = relation['id'], relation['from'], relation['to']
        if not _matches(NODE_ID, key) or key in ids:
            raise ValueError('思维导图关系线标识无效或重复')
        if not all(_matches(NODE_ID, node) and node in by_id for node in (start, end)) or start == end:
            raise ValueError('思维导图关系线须连接两个不同的已有节点')
        pair = frozenset((start, end))
        if pair in pairs:
            raise ValueError('思维导图同一节点对只能有一条关系线')
        ids.add(key)
        pairs.add(pair)
        result.append({'id': key, 'from': start, 'to': end, 'label': _text(relation['label'], 120, minimum=0)})
    return result


def _boundaries(item, by_id, parents):
    raw = item.get('boundaries')
    if item['version'] < 3 or not isinstance(raw, list) or len(raw) > 500:
        raise ValueError('思维导图多主题边界需要新版文件，且不能超过 500 个')
    ids, groups = set(), set()
    for boundary in raw:
        if not isinstance(boundary, dict) or set(boundary) != {'id', 'topics'}:
            raise ValueError('思维导图多主题边界格式无效')
        key, topics = boundary['id'], boundary['topics']
        if not _matches(NODE_ID, key) or key in ids:
            raise ValueError('思维导图多主题边界标识无效或重复')
        ids.add(key)
        if (not isinstance(topics, list) or not 2 <= len(topics) < 500
                or not all(_matches(NODE_ID, node) and node in parents for node in topics)):
            raise ValueError('多主题边界需包含至少两个已有子主题')
        parent = parents[topics[0]]
        side = by_id[topics[0]].get('side')
        siblings = [node for node in by_id[parent]['children']
                    if 'floating' not in by_id[node]]
        same_side = [node for node in siblings if by_id[node].get('side') == side]
        for run in (siblings, same_side):
            if topics[0] in run:
                start = run.index(topics[0])
                if topics == run[start:start + len(topics)]:
                    break
        else:
            raise ValueError('多主题边界需按同一父主题的同侧相邻顺序填写，且不能包含自由主题')
        group = tuple(topics)
        if group in groups:
            raise ValueError('思维导图多主题边界的成员不能完全相同')
        groups.add(group)
    return raw


def _normalize(item):
    _check_version(item)
    version = item['version']
    formatting = {}
    if version == 1 and {'theme', 'font', 'palette'}.intersection(item):
        raise ValueError('思维导图格式需要新版文件')
    if version >= 2:
        for field, choices in (('theme', THEMES), ('font', FONTS)):
            if field in item:
                if item[field] not in choices:
                    raise ValueError('思维导图主题或字体无效')
                formatting[field] = item[field]
        palette = item.get('palette')
        if palette is not None:
            if (not isinstance(palette, dict) or set(palette) != {'colors', 'background'}
                    or not isinstance(palette['colors'], list) or len(palette['colors']) != 6
                    or not all(_matches(HEX_COLOR, color) for color in [*palette['colors'], palette['background']])):
                raise ValueError('思维导图自定义配色无效')
            formatting['palette'] = {'colors': [color.lower() for color in palette['colors']],
                                     'background': palette['background'].lower()}
    nodes = item.get('nodes')
    root_id = item.get('root_id')
    if not _matches(NODE_ID, root_id) or not isinstance(nodes, list) or not 1 <= len(nodes) <= 500:
        raise ValueError('思维导图须包含有效的中心主题及 1–500 个节点')
    by_id = {}
    parents = {}
    for node in nodes:
        if not isinstance(node, dict) or not _matches(NODE_ID, node.get('id')):
            raise ValueError('主题标识无效')
        node_id = node['id']
        if node_id in by_id:
            raise ValueError('主题标识重复')
        children = node.get('children')
        collapsed = node.get('collapsed')
        if not isinstance(children, list) or len(children) >= 500 or type(collapsed) is not bool:
            raise ValueError('子主题或折叠状态格式无效')
        for child in children:
            if not _matches(NODE_ID, child) or child in parents or child == root_id:
                raise ValueError('子主题标识重复或中心主题归属无效')
            parents[child] = node_id
        normalized = {'id': node_id, 'text': _text(node.get('text'), 120 if node_id == root_id else 500),
                      'children': children, 'collapsed': collapsed}
        if 'side' in node:
            normalized['side'] = node['side']
        if 'boundary' in node:
            if version < 2 or node['boundary'] is not True:
                raise ValueError('思维导图分支边界须为新版文件中的 true')
            normalized['boundary'] = True
        if 'summary' in node:
            if version < 2:
                raise ValueError('思维导图分支概要需要新版文件')
            normalized['summary'] = _text(node['summary'], 120)
        if 'floating' in node:
            floating = node['floating']
            if (version < 2 or not isinstance(floating, dict) or set(floating) != {'x', 'y'}
                    or any(type(value) not in (int, float) or not -1_000_000 <= value <= 1_000_000
                           for value in floating.values())):
                raise ValueError('思维导图自由主题坐标无效')
            normalized['floating'] = floating.copy()
        if 'style' in node:
            if version == 1:
                raise ValueError('思维导图节点格式需要新版文件')
            style = node['style']
            if not isinstance(style, dict) or set(style) - NODE_STYLE_FIELDS:
                raise ValueError('思维导图节点格式无效')
            style = dict(style)
            for field in ('text_color', 'fill_color'):
                if field in style:
                    if not _matches(HEX_COLOR, style[field]):
                        raise ValueError('思维导图节点颜色无效')
                    style[field] = style[field].lower()
            if 'font_size' in style and (type(style['font_size']) is not int or not 12 <= style['font_size'] <= 36):
                raise ValueError('思维导图节点字号无效')
            if 'shape' in style and style['shape'] not in NODE_SHAPES:
                raise ValueError('思维导图节点形状无效')
            if any(field in style and type(style[field]) is not bool for field in ('bold', 'italic')):
                raise ValueError('思维导图节点粗体或斜体格式无效')
            if style:
                normalized['style'] = style
        by_id[node_id] = normalized
    if root_id not in by_id or parents.keys() != by_id.keys() - {root_id}:
        raise ValueError('思维导图存在悬空或无父主题')
    pending = [root_id]
    seen = set()
    while pending:
        node_id = pending.pop()
        if node_id in seen:
            raise ValueError('思维导图存在循环')
        seen.add(node_id)
        pending.extend(by_id[node_id]['children'])
    if len(seen) != len(by_id):
        raise ValueError('思维导图存在脱离中心的主题')
    for node_id, node in by_id.items():
        if parents.get(node_id) == root_id:
            if node.get('side') not in ('left', 'right'):
                raise ValueError('一级主题的展开方向无效')
        elif 'side' in node or 'floating' in node:
            raise ValueError('只有一级主题可指定展开方向或自由坐标')
    title = _text(item.get('title'), 120)
    if by_id[root_id]['text'] != title:
        raise ValueError('图名必须与中心主题一致')
    layouts = ('balanced', 'right') if version == 1 else ('balanced', 'right', 'left', 'down')
    if item.get('layout') not in layouts:
        raise ValueError('思维导图布局无效')
    viewport = item.get('viewport')
    if not isinstance(viewport, dict):
        raise ValueError('画布视口无效')
    viewport = {key: viewport.get(key) for key in ('x', 'y', 'zoom')}
    if any(type(value) not in (int, float) or abs(value) > sys.float_info.max or not math.isfinite(value)
           for value in viewport.values()) or not 0.2 <= viewport['zoom'] <= 3:
        raise ValueError('画布视口或缩放值无效')
    category = item.get('category', '未分类')
    project_id = item.get('project_id')
    if not isinstance(category, str):
        raise ValueError('思维导图分类格式无效')
    if project_id is not None:
        identity_key(project_id)
        project_id.encode('utf-8')
    category = validate_category_name(category)
    category.encode('utf-8')
    if 'relationships' in item:
        formatting['relationships'] = _relationships(item, by_id)
    if version >= 3 or 'boundaries' in item:
        formatting['boundaries'] = _boundaries(item, by_id, parents)
    return {'version': version, 'kind': 'mind_map', 'title': title, 'root_id': root_id,
            'layout': item['layout'], 'viewport': viewport, 'nodes': list(by_id.values()),
            'category': category, 'project_id': project_id, **formatting}


class MindMapRepository:
    def __init__(self, directory, history, config, project, trash_index, move_to_trash, *, categories=None):
        self.directory = directory
        self.history = history
        self.retired = config / 'mind-map-retired'
        self.project = project
        self.categories = categories
        self.trash_index = trash_index
        self.move_to_trash = move_to_trash

    def path(self, map_id):
        if not _matches(MAP_ID, map_id):
            raise ValueError('思维导图标识无效')
        return _checked_path(self.directory / f'{map_id}.json')

    def _read(self, path, map_id):
        raw = _checked_path(path).read_bytes()
        item = json.loads(raw.decode('utf-8'))
        content = _normalize(item)
        if item.get('id') != map_id or any(not isinstance(item.get(key), str) for key in ('created', 'updated')):
            raise ValueError('思维导图文件身份或时间无效')
        return {**content, 'id': map_id, 'created': item['created'], 'updated': item['updated'],
                'revision': content_revision(raw)}, raw

    def get(self, map_id):
        return self._read(self.path(map_id), map_id)[0]

    def list(self):
        result = []
        for path in sorted(_checked_path(self.directory).glob('*.json')):
            if not _matches(MAP_ID, path.stem):
                continue
            try:
                item = self.get(path.stem)
            except FileNotFoundError:
                continue
            except (ValueError, OSError):
                result.append({'id': path.stem, 'title': path.stem, 'kind': 'mind_map', 'category': '未分类',
                               'project_id': None, 'node_count': 0, 'edge_count': 0, 'available': False,
                               'warning': '思维导图版本未知或文件损坏，已保留原文件'})
                continue
            size = len(item['nodes'])
            tree_edges = size - 1 - sum('floating' in node for node in item['nodes'])
            result.append({key: value for key, value in item.items()
                           if key not in ('nodes', 'viewport', 'root_id', 'layout', 'relationships')}
                          | {'node_count': size, 'edge_count': tree_edges + len(item.get('relationships', []))})
        return sorted(result, key=lambda item: item.get('updated', ''), reverse=True)

    def _store(self, path, item):
        raw = json.dumps(item, ensure_ascii=False, indent=2, allow_nan=False).encode('utf-8')
        atomic_write_bytes(_checked_path(path), raw)
        return {**item, 'revision': content_revision(raw)}

    def _check_project(self, project_id):
        if project_id is not None and not self.project(project_id):
            raise FileNotFoundError(project_id)

    def create(self, payload):
        content = _normalize(payload)
        key = payload.get('creation_key')
        if not _matches(r'[a-f0-9]{32}', key):
            raise ValueError('思维导图创建键无效')
        map_id = f'MMAP-{key}'
        path = self.path(map_id)
        try:
            previous = self.get(map_id)
        except FileNotFoundError:
            previous = None
        if previous is not None:
            if previous['root_id'] == content['root_id']:
                return previous
            raise RevisionConflict('思维导图创建键已被占用')
        if (_checked_path(self.retired / map_id).exists()
                or _checked_path(self.history / map_id).exists()
                or any(item.get('id') == map_id for item in self.trash_index().values())):
            raise RevisionConflict('思维导图原标识已被占用，请查询原图或回收站')
        self._check_project(content['project_id'])
        check_map_category(payload, self.categories)
        stamp = now_iso()
        return self._store(path, {**content, 'id': map_id, 'created': stamp, 'updated': stamp})

    def _expected(self, payload, item):
        if not isinstance(payload, dict):
            raise ValueError('思维导图更新数据无效')
        if payload.get('expected_revision') != item['revision']:
            raise RevisionConflict('思维导图已变化，请刷新并处理版本冲突')

    def _history_path(self, map_id, version):
        self.path(map_id)
        if not _matches(HISTORY_ID, version):
            raise ValueError('历史版本标识无效')
        return _checked_path(self.history / map_id / f'{version}.json')

    def update(self, map_id, payload, *, restore_snapshot=False):
        path = self.path(map_id)
        current, before = self._read(path, map_id)
        self._expected(payload, current)
        content = _normalize(payload)
        if content['version'] < current['version'] and not restore_snapshot:
            raise RevisionConflict('思维导图含新版格式，请刷新后保存')
        if content['root_id'] != current['root_id'] or payload.get('id', map_id) != map_id:
            raise ValueError('思维导图和中心主题的标识不可更改')
        if content['project_id'] != current['project_id']:
            self._check_project(content['project_id'])
        check_map_category(payload, self.categories)
        version = datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '-' + uuid4().hex[:8]
        target = self._history_path(map_id, version)
        if target.exists():
            raise RevisionConflict('思维导图历史版本已存在')
        atomic_write_bytes(target, before)
        if path.read_bytes() != before:
            raise RevisionConflict('保存历史时原图发生变化，请查询磁盘版本')
        return self._store(path, {**content, 'id': map_id, 'created': current['created'], 'updated': now_iso()})

    def move_to_category(self, map_id, revision, destination):
        return self.update(map_id, {**self.get(map_id), 'category': destination, 'expected_revision': revision})

    def list_history(self, map_id):
        self.path(map_id)
        result = []
        for path in sorted(_checked_path(self.history / map_id).glob('*.json'), reverse=True):
            try:
                item = self.get_history(map_id, path.stem)
            except (OSError, ValueError):
                result.append({'version': path.stem, 'available': False, 'warning': '历史版本未知或文件损坏'})
                continue
            result.append({'version': path.stem, 'title': item['title'], 'updated': item['updated'],
                           'revision': item['revision'], 'available': True})
        return result

    def get_history(self, map_id, version):
        return self._read(self._history_path(map_id, version), map_id)[0]

    def restore_history(self, map_id, version, payload):
        item = self.get(map_id)
        self._expected(payload, item)
        snapshot = self.get_history(map_id, version)
        return self.update(map_id, {**snapshot, 'expected_revision': payload['expected_revision']},
                           restore_snapshot=True)

    def delete(self, map_id, payload):
        path = self.path(map_id)
        item, before = self._read(path, map_id)
        self._expected(payload, item)
        atomic_write_bytes(_checked_path(self.retired / map_id), b'')
        if path.read_bytes() != before:
            raise RevisionConflict('思维导图已变化，请重新读取后删除')
        return self.move_to_trash(path, map_id, 'mind-map', item['title'])

    def trash_destination(self, item, source):
        map_id = item.get('id')
        destination = self.path(map_id)
        self._read(source, map_id)
        if destination.exists():
            raise RevisionConflict('思维导图固定身份已存在，不能恢复')
        return destination
