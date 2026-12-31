"""Concept map normalization and JSON persistence."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from contextlib import nullcontext
from pathlib import Path
from typing import Any

from workbench.markdown_io import now_iso
from workbench.persistence import atomic_write_json, atomic_write_bytes
from .map_ownership import check_map_category
from .project_identity import identity_key
from .write_coordinator import content_revision, RevisionConflict
from .history import save_concept_map_snapshot, list_concept_map_snapshots, read_concept_map_snapshot
from dataclasses import dataclass
from datetime import datetime
import uuid
from workbench.security import validate_category_name


CONCEPT_MAP_WIDTH = 12_000.0
CONCEPT_MAP_HEIGHT = 8_000.0
TrashMover = Callable[[Path, str, str, str], dict]


class ConceptMapReplaceDenied(PermissionError):
    def __init__(self, error, prepared):
        super().__init__(f"概念图文件暂时无法替换（WinError {error.winerror}）")
        self.os_code = error.winerror
        self.attempted_revision = content_revision(prepared.after)


@dataclass
class PreparedConceptMapWrite:
    path: Path
    item_id: str
    before: bytes | None
    after: bytes
    history_version: str

    def apply(self, history_dir, checkpoint=None):
        current = self.path.read_bytes() if self.path.exists() else None
        if current != self.before:
            raise RevisionConflict("概念图在准备后变化，请重新读取并处理冲突")
        if self.before is not None:
            save_concept_map_snapshot(history_dir, self.item_id, self.before, self.history_version)
        if checkpoint:
            checkpoint('history')
        # Recheck after history I/O; external editors do not hold the service lock.
        current = self.path.read_bytes() if self.path.exists() else None
        if current != self.before:
            raise RevisionConflict("概念图在保存历史期间变化，请重新读取")
        try:
            atomic_write_bytes(self.path, self.after)
        except PermissionError as exc:
            if (self.before is None or getattr(exc, 'winerror', None) not in (5, 32, 33)
                    or not exc.filename2 or Path(exc.filename2) != self.path):
                raise
            raise ConceptMapReplaceDenied(exc, self) from exc
        if checkpoint:
            checkpoint('target')
        if self.path.read_bytes() != self.after:
            raise RevisionConflict("概念图在提交期间变化，请查询磁盘当前版本")
        item = json.loads(self.after.decode('utf-8'))
        return {**item, 'revision':content_revision(self.after)}


class ConceptMapRepository:
    def __init__(self, concept_maps_dir: Path, config_dir: Path, id_lock: Any, move_to_trash: TrashMover, *, project=None):
        self.concept_maps_dir = concept_maps_dir
        self.config_dir = config_dir
        self.history_dir = concept_maps_dir.parent / "history"
        self._id_lock = id_lock
        self._pending_history = {}
        self._move_to_trash = move_to_trash
        self.project = project
        self.reserved_ids = lambda: set()
        self.before_category_change = lambda names: None
        self.category_catalogue = lambda before, after: nullcontext()

    @staticmethod
    def concept_map_number(value, default=0.0) -> float:
        try:
            number = float(value)
        except (TypeError, ValueError):
            return float(default)
        return number if abs(number) <= 100_000 else float(default)

    @classmethod
    def normalize(cls, payload: dict, current: dict | None = None, *, restore_snapshot=False) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("概念图数据无效")
        base = current or {}
        project_id = payload.get("project_id", base.get("project_id"))
        if not restore_snapshot and project_id is not None and project_id != base.get("project_id"):
            identity_key(project_id)
            if project_id != project_id.strip() or len(project_id) > 80:
                raise ValueError("概念图项目编号不能含首尾空白或超过 80 个字符，请重新选择项目")
            project_id.encode('utf-8')
        title = str(payload.get("title", base.get("title", ""))).strip()[:120]
        if not title:
            raise ValueError("概念图标题不能为空")
        raw_nodes = payload.get("nodes", base.get("nodes", []))
        raw_edges = payload.get("edges", base.get("edges", []))
        if not isinstance(raw_nodes, list) or len(raw_nodes) > 500:
            raise ValueError("概念图节点数量无效")
        if not isinstance(raw_edges, list) or len(raw_edges) > 1000:
            raise ValueError("概念图关系数量无效")
        nodes, node_ids, node_types = [], set(), {}
        for index, raw in enumerate(raw_nodes):
            if not isinstance(raw, dict):
                continue
            node_id = str(raw.get("id", "")).strip()
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", node_id) or node_id in node_ids:
                node_id = f"node-{index + 1}"
                while node_id in node_ids:
                    node_id += "x"
            node_ids.add(node_id)
            node_type = str(raw.get("type", "concept"))
            if node_type not in {"concept", "linking_phrase"}:
                node_type = "concept"
            if "position_locked" in raw and (node_type != "linking_phrase" or type(raw["position_locked"]) is not bool):
                raise ValueError("固定位置仅接受连接词的布尔值")
            node_types[node_id] = node_type
            shape = str(raw.get("shape", "rounded"))
            if shape not in {"rounded", "rectangle", "pill", "ellipse"}:
                shape = "rounded"
            default_fill = "#eef0f2" if node_type == "linking_phrase" else "#ffffff"
            default_border = "#eef0f2" if node_type == "linking_phrase" else "#9eb4c7"
            color = str(raw.get("color", default_fill))
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                color = default_fill
            border_color = str(raw.get("border_color", default_border))
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", border_color):
                border_color = default_border
            text_color = str(raw.get("text_color", "#213044"))
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", text_color):
                text_color = "#213044"
            font_weight = int(raw.get("font_weight", 400)) if str(raw.get("font_weight", 400)).isdigit() else 400
            if font_weight not in {400, 600, 700}:
                font_weight = 400
            min_width, min_height = (30, 22) if node_type == "linking_phrase" else (72, 30)
            nodes.append({
                "id": node_id, "text": str(raw.get("text", "新概念")).strip()[:500] or "新概念",
                "type": node_type,
                **({"position_locked": raw["position_locked"]} if "position_locked" in raw else {}),
                "note": str(raw.get("note", ""))[:5000],
                "x": cls.concept_map_number(raw.get("x")), "y": cls.concept_map_number(raw.get("y")),
                "width": min(420, max(min_width, cls.concept_map_number(raw.get("width"), 120))),
                "height": min(260, max(min_height, cls.concept_map_number(raw.get("height"), 38))),
                "color": color.lower(), "border_color": border_color.lower(), "text_color": text_color.lower(),
                "font_size": min(32, max(10, int(cls.concept_map_number(raw.get("font_size"), 13)))),
                "font_weight": font_weight, "shape": shape,
            })
        edges, edge_ids = [], set()
        for index, raw in enumerate(raw_edges):
            if not isinstance(raw, dict) or raw.get("from") not in node_ids or raw.get("to") not in node_ids or raw.get("from") == raw.get("to"):
                continue
            edge_id = str(raw.get("id", "")).strip()
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", edge_id) or edge_id in edge_ids:
                edge_id = f"edge-{index + 1}"
                while edge_id in edge_ids:
                    edge_id += "x"
            edge_ids.add(edge_id)
            color = str(raw.get("color", "#64748b"))
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                color = "#64748b"
            default_arrowhead = "none" if node_types.get(raw["to"]) == "linking_phrase" else "to"
            arrowhead = str(raw.get("arrowhead", default_arrowhead))
            if arrowhead not in {"none", "to", "from", "both"}:
                arrowhead = default_arrowhead
            if node_types.get(raw["to"]) == "linking_phrase" and arrowhead not in {"none", "from"}:
                arrowhead = "none"
            elif node_types.get(raw["from"]) == "linking_phrase" and node_types.get(raw["to"]) == "concept":
                arrowhead = "to"
            route_colors = raw.get("route_colors")
            if "route_colors" in raw:
                if not isinstance(route_colors, list) or not 1 <= len(route_colors) <= 6 or any(
                    not isinstance(item, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", item) for item in route_colors
                ):
                    raise ValueError("链路颜色须为一至六种十六进制颜色")
                route_colors = [item.lower() for item in route_colors]
                if len(set(route_colors)) != len(route_colors):
                    raise ValueError("链路颜色不能重复")
            edges.append({
                "id": edge_id, "from": raw["from"], "to": raw["to"],
                **({"route_colors": route_colors} if route_colors else {}),
                "label": str(raw.get("label", "相关于")).strip()[:120],
                "color": color.lower(), "dashed": bool(raw.get("dashed", False)), "arrowhead": arrowhead,
            })
        viewport = payload.get("viewport", base.get("viewport", {}))
        if not isinstance(viewport, dict):
            viewport = {}
        zoom = min(3, max(.2, cls.concept_map_number(viewport.get("zoom"), 1)))
        return {
            "version": 2, "title": title,
            "project_id": project_id,
            "category": validate_category_name(payload.get("category", base.get("category", "未分类"))),
            "focus_question": str(payload.get("focus_question", base.get("focus_question", ""))).strip()[:500],
            "theme": str(payload.get("theme", base.get("theme", "light"))) if str(payload.get("theme", base.get("theme", "light"))) in {"light", "paper", "dots"} else "light",
            "viewport": {"x": cls.concept_map_number(viewport.get("x")), "y": cls.concept_map_number(viewport.get("y")), "zoom": zoom},
            "nodes": nodes, "edges": edges,
        }

    def list(self) -> list[dict]:
        maps = []
        for path in self.concept_maps_dir.glob("CMAP-*.json"):
            try:
                raw = path.read_bytes()
                item = json.loads(raw.decode("utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if not isinstance(item, dict):
                continue
            if not isinstance(item.get("nodes", []), list) or not isinstance(item.get("edges", []), list):
                continue
            concept_count = sum(1 for node in item.get("nodes", []) if isinstance(node, dict) and node.get("type", "concept") != "linking_phrase")
            relation_count = sum(1 for node in item.get("nodes", []) if isinstance(node, dict) and node.get("type") == "linking_phrase")
            if not relation_count:
                relation_count = sum(1 for edge in item.get("edges", []) if isinstance(edge, dict) and edge.get("label"))
            maps.append({key: item.get(key) for key in ("id", "title", "project_id", "focus_question", "category", "created", "updated")} | {"category": str(item.get("category") or "未分类"), "revision": content_revision(raw), "node_count": concept_count, "relation_count": relation_count, "edge_count": len(item.get("edges", []))})
        return sorted(maps, key=lambda item: str(item.get("updated") or ""), reverse=True)

    def categories(self, *, strict=False) -> list[str]:
        path = self.config_dir / "concept-map-categories.json"
        try:
            configured = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            configured = []
        except (OSError, json.JSONDecodeError):
            if strict:
                raise ValueError('概念图分类配置不可读取，请先检查分类目录') from None
            configured = []
        if strict and (not isinstance(configured, list) or any(
            not isinstance(name, str) or name != validate_category_name(name) for name in configured
        )):
            raise ValueError('概念图分类配置无效')
        if not isinstance(configured, list):
            configured = []
        categories = list(dict.fromkeys(str(item).strip() for item in configured if str(item).strip()))
        for concept_map in self.list():
            category = str(concept_map.get("category") or "未分类").strip() or "未分类"
            if category not in categories:
                categories.append(category)
        return categories

    def save_categories(self, categories: list) -> list[str]:
        if not isinstance(categories, list):
            raise ValueError("概念图分类格式无效")
        cleaned = []
        for value in categories:
            name = validate_category_name(value, default="", label="分类名称")
            if not name:
                continue
            if name not in cleaned:
                cleaned.append(name)
        for concept_map in self.list():
            category = str(concept_map.get("category") or "未分类").strip() or "未分类"
            if category not in cleaned:
                cleaned.append(category)
        previous = self.categories()
        with self.category_catalogue(previous, cleaned):
            removed = set(previous) - set(cleaned)
            if removed:
                self.before_category_change(removed)
            atomic_write_json(self.config_dir / "concept-map-categories.json", cleaned)
        return cleaned

    def ensure_category(self, category: str) -> str:
        name = validate_category_name(category)
        categories = self.categories()
        if name not in categories:
            categories.append(name)
            self.save_categories(categories)
        return name

    def rename_category(self, old_name: str, new_name: str) -> dict:
        old_name = str(old_name).strip()
        new_name = validate_category_name(new_name, default="", label="分类名称")
        categories = self.categories()
        if old_name not in categories:
            raise FileNotFoundError(old_name)
        if not new_name:
            raise ValueError("分类名称不能为空")
        if new_name != old_name and new_name in categories:
            raise ValueError("分类名称已存在")
        if new_name != old_name:
            self.before_category_change({old_name})
        changed = 0
        for summary in self.list():
            if summary.get("category") != old_name:
                continue
            item, path = self.get(summary["id"])
            if item and path:
                self.update(summary["id"], {"category":new_name, "expected_revision":item["revision"]})
                changed += 1
        renamed = [new_name if category == old_name else category for category in categories]
        return {"categories": self.save_categories(list(dict.fromkeys(renamed))), "updated_maps": changed}

    def delete_category(self, name: str) -> dict:
        name = str(name).strip()
        categories = self.categories()
        if name not in categories:
            raise FileNotFoundError(name)
        if name == "未分类":
            raise ValueError("“未分类”是系统默认分类，不能删除")
        self.before_category_change({name})
        changed = 0
        for summary in self.list():
            if summary.get("category") != name:
                continue
            item, path = self.get(summary["id"])
            if item and path:
                self.update(summary["id"], {"category":"未分类", "expected_revision":item["revision"]})
                changed += 1
        remaining = [category for category in categories if category != name]
        if "未分类" not in remaining:
            remaining.append("未分类")
        return {"categories": self.save_categories(remaining), "updated_maps": changed}

    def get(self, map_id: str) -> tuple[dict, Path] | tuple[None, None]:
        if not re.fullmatch(r"CMAP-\d+", str(map_id)):
            return None, None
        path = self.concept_maps_dir / f"{map_id}.json"
        if not path.is_file():
            return None, None
        try:
            raw = path.read_bytes()
            item = json.loads(raw.decode("utf-8"))
            return ({**item, "revision":content_revision(raw)}, path) if isinstance(item, dict) else (None, None)
        except json.JSONDecodeError:
            return None, None

    def write(self, path: Path, item: dict) -> dict:
        if type(item.get('version', 1)) is not int or item.get('version', 1) not in (1, 2):
            raise ValueError('概念图版本尚不支持，保留原文件')
        map_id = item.get('id')
        if not re.fullmatch(r'CMAP-\d+', str(map_id)) or path != self.concept_maps_dir / f'{map_id}.json':
            raise ValueError('概念图写入目标无效')
        current, _ = self.get(map_id)
        if current:
            return self.update(map_id, {**item, 'expected_revision':item.get('revision', current['revision'])})
        content = {k:v for k,v in item.items() if k not in {'revision', 'expected_revision'}}
        return self._prepared(path, map_id, None, content).apply(self.history_dir)

    def _prepared(self, path, map_id, before, item):
        stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '-' + uuid.uuid4().hex[:8]
        return PreparedConceptMapWrite(path, map_id, before, json.dumps(item, ensure_ascii=False, indent=2).encode('utf-8'), stamp)

    def prepare_update(self, map_id, payload, *, managed_time=None, restore_snapshot=False):
        if not isinstance(payload, dict):
            raise ValueError('概念图数据无效')
        if 'version' in payload and (type(payload['version']) is not int or payload['version'] not in (1, 2)):
            raise ValueError('概念图候选版本尚不支持')
        current, path = self.get(map_id)
        if not current or not path:
            raise FileNotFoundError(map_id)
        if type(current.get('version', 1)) is not int or current.get('version', 1) not in (1, 2):
            raise ValueError('概念图版本尚不支持，保留原文件，不能写回')
        expected = payload.get('expected_revision', current['revision'])
        if not isinstance(expected, str) or not re.fullmatch(r'[a-f0-9]{64}', expected):
            raise ValueError('概念图版本签名无效')
        before = path.read_bytes()
        if expected != content_revision(before) or current['revision'] != content_revision(before):
            raise RevisionConflict('概念图已变化，请处理版本冲突')
        normalized = self.normalize(payload, current, restore_snapshot=restore_snapshot)
        if not restore_snapshot and managed_time is None:
            if normalized['project_id'] != current.get('project_id'):
                self._check_project(normalized['project_id'])
            check_map_category(payload, lambda: self.categories(strict=True))
            project_only = 'project_id' in payload and payload.keys() <= {'project_id', 'expected_revision'}
            category_only = (payload.get('require_existing_category') is True and
                             payload.keys() <= {'category', 'require_existing_category', 'expected_revision'})
            if project_only or category_only:
                # Gallery moves must not upgrade legacy graphs or rebuild nodes and edges.
                if current.get('id') != map_id:
                    raise ValueError('概念图编号与文件不一致，无法变更归属')
                field = 'project_id' if project_only else 'category'
                normalized = {field: normalized[field]}
        item = {**current, **normalized, 'id':map_id, 'updated':managed_time or now_iso()}
        item.pop('revision', None)
        item.pop('expected_revision', None)
        return self._prepared(path, map_id, before, item)

    def list_history(self, map_id):
        return list_concept_map_snapshots(self.history_dir, map_id)

    def get_history(self, map_id, version):
        item, _ = read_concept_map_snapshot(self.history_dir, map_id, version)
        return item

    def restore_history(self, map_id, version, payload):
        item = self.get_history(map_id, version)
        return self.update(map_id, {**item, 'project_id':item.get('project_id'),
                                    'expected_revision':payload.get('expected_revision')}, restore_snapshot=True)

    def _check_project(self, project_id):
        if project_id is not None and (self.project is None or not self.project(project_id)):
            raise FileNotFoundError(project_id)

    def next_id(self):
        from .concept_map_ids import advance
        with self._id_lock:
            return advance(self.concept_maps_dir.parent, self.reserved_ids, allocate=True)

    def remember_ids(self):
        from .concept_map_ids import advance
        with self._id_lock:
            advance(self.concept_maps_dir.parent, self.reserved_ids, allocate=False)

    def prepare_create(self, payload, map_id, *, managed_time=None, default_node=True):
        """Produce fixed bytes without categories, directories, history or target writes."""
        if isinstance(payload, dict) and 'version' in payload and (type(payload['version']) is not int or payload['version'] not in (1, 2)):
            raise ValueError('概念图候选版本尚不支持')
        if not isinstance(map_id, str) or not re.fullmatch(r'CMAP-\d+', map_id):
            raise ValueError('概念图身份无效')
        path = self.concept_maps_dir / f'{map_id}.json'
        if path.exists():
            raise RevisionConflict('概念图固定身份已被占用，不能改名或覆盖')
        normalized = self.normalize(payload)
        if default_node and not normalized['nodes']:
            width, height = float(min(240, max(90, len(normalized['title']) * 14 + 22))), 38.0
            normalized['nodes'] = [{'id': 'node-1', 'type': 'concept', 'text': normalized['title'], 'note': '', 'x': (CONCEPT_MAP_WIDTH - width) / 2, 'y': (CONCEPT_MAP_HEIGHT - height) / 2, 'width': width, 'height': height, 'color': '#f4f8fa', 'border_color': '#9eb4c7', 'text_color': '#213044', 'font_size': 13, 'font_weight': 400, 'shape': 'rounded'}]
        stamp = managed_time or now_iso()
        item = {'id': map_id, **normalized, 'created': stamp, 'updated': stamp}
        return self._prepared(path, map_id, None, item)

    def create(self, payload: dict) -> dict:
        with self._id_lock:
            normalized = self.normalize(payload)
            if 'version' in payload and (type(payload['version']) is not int or payload['version'] not in (1, 2)):
                raise ValueError('概念图候选版本尚不支持')
            self._check_project(normalized['project_id'])
            check_map_category(payload, lambda: self.categories(strict=True))
            prepared = self.prepare_create(normalized, self.next_id())
            self.ensure_category(json.loads(prepared.after.decode('utf-8'))['category'])
            return prepared.apply(self.history_dir)

    def update(self, map_id: str, payload: dict, *, restore_snapshot=False) -> dict:
        prepared = self.prepare_update(map_id, payload, restore_snapshot=restore_snapshot)
        revision = content_revision(prepared.before)
        pending = self._pending_history.get(map_id)
        if pending and pending[0] == revision:
            prepared.history_version = pending[1]
        try:
            saved = prepared.apply(self.history_dir)
        except ConceptMapReplaceDenied:
            self._pending_history[map_id] = (revision, prepared.history_version)
            raise
        self._pending_history.pop(map_id, None)
        return saved

    def prepare_delete(self, map_id, revision):
        from .deletion_prepared import PreparedDelete
        item, path = self.get(map_id)
        if not item or not path:
            raise FileNotFoundError(map_id)
        return PreparedDelete.from_path(self.concept_maps_dir.parent, path, map_id, 'concept_map', revision)

    def delete(self, map_id: str) -> dict:
        item, path = self.get(map_id)
        if not item or not path:
            raise FileNotFoundError(map_id)
        return self._move_to_trash(path, map_id, "concept-map", item.get("title", map_id))
