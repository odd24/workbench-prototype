"""Compatibility repository facade that composes the domain repositories."""

from __future__ import annotations

import io
import json
import shutil
import threading
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from .assets import AttachmentRepository
from .concept_maps import ConceptMapRepository
from .configuration import ConfigurationRepository
from .documents import DocumentRepository
from .external_editor import open_file_external, open_markdown_external
from .markdown_io import load_markdown, now_iso, slugify
from .mind_map_categories import MindMapCategories
from .mind_maps import MindMapRepository
from .projects import ProjectRepository
from .persistence import atomic_write_json
from .write_coordinator import coordinated
from .records import RecordRepository
from .security import archive_name_for, validate_zip_bytes


class Repository:
    def __init__(
        self,
        data_dir: Path,
        load_markdown_callback=load_markdown,
        open_markdown_external_callback=open_markdown_external,
        open_file_external_callback=open_file_external,
    ):
        self.root = data_dir.resolve()
        self.write_lock = threading.RLock()
        self.write_guard = None
        self.category_preview_tickets = {}
        self.workflow_preview_tickets = {}
        self._record_id_lock = self.write_lock
        self.projects_dir = self.root / "projects"
        self.global_ideas_dir = self.root / "ideas"
        self.global_assets_dir = self.root / "assets"
        self.documents_dir = self.root / "documents"
        self.concept_maps_dir = self.root / "concept-maps"
        self.mind_maps_dir = self.root / "mind-maps"
        self.trash_dir = self.root / ".trash"
        self.history_dir = self.root / "history"
        self.config_dir = self.root / "config"
        for directory in (self.projects_dir, self.global_ideas_dir, self.global_assets_dir, self.documents_dir, self.concept_maps_dir, self.mind_maps_dir, self.trash_dir, self.history_dir, self.config_dir):
            directory.mkdir(parents=True, exist_ok=True)
        self._ensure_config()
        self._record_repository = RecordRepository(
            self.global_ideas_dir,
            self.projects_dir,
            self.history_dir,
            self._record_id_lock,
            lambda path: load_markdown_callback(path),
            self.project,
            self.list_projects,
            lambda path: open_markdown_external_callback(path),
            self._move_to_trash,
        )
        self._record_cache_lock = self._record_repository._record_cache_lock
        self._record_cache = self._record_repository._record_cache
        self._record_paths_by_id = self._record_repository._record_paths_by_id
        self._project_repository = ProjectRepository(
            self.projects_dir,
            lambda path: load_markdown_callback(path),
            self.project_sort,
            self.save_project_sort,
            self.list_records,
            self._move_to_trash,
        )
        self._configuration_repository = ConfigurationRepository(
            self.root,
            self.config_dir,
            self._unsorted_projects,
            self.list_documents,
            self.list_projects,
            self.list_records,
            self.update_document,
            self.update_project,
            self.update_record,
            self.concept_map_categories,
        )
        from .agent_management import restrict_categories, restore_renamed_category
        self._configuration_repository.before_category_change = lambda names: restrict_categories(self, names)
        self._configuration_repository.after_category_rename = restore_renamed_category
        self._document_repository = DocumentRepository(
            self.documents_dir,
            self.ensure_document_category,
            self.list_records,
            self.list_projects,
            lambda path: open_markdown_external_callback(path),
            self._move_to_trash,
        )
        self._concept_map_repository = ConceptMapRepository(
            self.concept_maps_dir, self.config_dir, self._record_id_lock, self._move_to_trash, project=self.project,
        )
        self._mind_map_repository = MindMapRepository(
            self.mind_maps_dir, self.history_dir, self.config_dir,
            self.project, self._trash_index, self._move_to_trash, categories=self.mind_map_categories,
        )
        self._mind_map_categories = MindMapCategories(self.config_dir / "mind-map-categories.json", self._mind_map_repository)
        from .agent_concept_authorization import restrict_graph_categories
        self._concept_map_repository.before_category_change = lambda names: restrict_graph_categories(self, names)
        self._attachment_repository = AttachmentRepository(
            self.root,
            self.projects_dir,
            self.global_assets_dir,
            self.get_record,
            self.update_record,
            self.project,
            self.list_records,
            self.list_projects,
            lambda path: open_file_external_callback(path),
        )
        self._attachment_repository.get_document = self.get_document
        from .category_local import legacy_catalogue
        from .category_prepared import DOCUMENT, GRAPH, PROJECT_ASSETS
        self._configuration_repository.category_catalogue = lambda before, after: legacy_catalogue(self, DOCUMENT, None, before, after)
        self._concept_map_repository.category_catalogue = lambda before, after: legacy_catalogue(self, GRAPH, None, before, after)
        self._attachment_repository.category_catalogue = lambda project_id, before, after: legacy_catalogue(self, PROJECT_ASSETS, project_id, before, after)
        self._document_repository.resolve_attachment = self.attachment_path
        from .document_uploads import DocumentUploads
        self.document_uploads = DocumentUploads(self)
        self._attachment_repository.document_upload_inventory = self.document_uploads.preflight
        self._attachment_repository.agent_operation_inventory = self.attachment_operation_inventory
        self._record_repository.reserved_ids = self.reserved_resource_ids
        self._document_repository.reserved_ids = self.reserved_resource_ids
        from .concept_map_ids import occupied_ids
        self._concept_map_repository.reserved_ids = lambda: occupied_ids(self)
        from .project_identity import reserved_projects
        self._project_repository.reserved_ids = lambda: reserved_projects(self)
        if (self.root / ".agent" / "workspace.json").exists():
            from .agent_proposals import ProposalStore
            self.agent_proposals = ProposalStore(self)
            self.agent_proposals.recover()
            self.write_guard = self.agent_proposals.guard_writes
            if not self.agent_proposals.blocked:
                self.agent_proposals.cleanup()
        if not getattr(getattr(self, "agent_proposals", None), "blocked", False) and not self.document_uploads.pending():
            self.cleanup_trash()

    def attachment_operation_inventory(self):
        paths = list((self.root / '.agent' / 'operations').glob('*/manifest.json'))
        store = getattr(self, 'agent_proposals', None)
        if paths and store is None:
            raise ValueError('未知Agent操作证据，不能判定无引用')
        if store:
            store.preflight()
        return [json.loads(path.read_text(encoding='utf-8')) for path in paths]

    def reserved_resource_ids(self):
        ids = {path.name for path in self.history_dir.iterdir() if path.is_dir()}
        ids.update(item.get("id", "") for item in self._trash_index().values())
        for path in (self.root / ".agent" / "receipts").glob("*.json"):
            ids.add(json.loads(path.read_text(encoding="utf-8")).get("item_id", ""))
        for path in (self.root / ".agent" / "operations").glob("*/manifest.json"):
            ids.add(json.loads(path.read_text(encoding="utf-8")).get("item_id", ""))
        store = getattr(self, 'agent_proposals', None)
        if store:
            for path in store.proposals.glob('*.json'):
                proposal = store._load(path.stem, expire=False)
                if proposal['kind'] == 'project' and proposal['operation'] == 'delete':
                    ids.update(proposal['delete_binding']['child_ids'])
        return ids

    def prepare_delete(self, kind, item_id, base_revision):
        if kind == 'concept_map':
            return self._concept_map_repository.prepare_delete(item_id, base_revision)
        if kind == 'document':
            return self._document_repository.prepare_document_delete(item_id, base_revision)
        if kind not in {'issue', 'todo', 'info'}:
            raise ValueError('该类型不支持Agent删除')
        prepared = self._record_repository.prepare_record_delete(item_id, base_revision)
        if prepared.kind != kind:
            raise FileNotFoundError(item_id)
        return prepared

    def prepare_markdown_write(self, kind, content, target_id=None, base_revision=None):
        domain = self._document_repository if kind == "document" else self._record_repository
        name = "document" if kind == "document" else "record"
        if target_id:
            return getattr(domain, f"prepare_{name}_update")(target_id, {**content, "expected_revision": base_revision})
        return getattr(domain, f"prepare_{name}_create")({**content, **({"type": kind} if kind in {"issue", "todo", "info"} else {})})

    def apply_markdown_write(self, kind, prepared, checkpoint=None):
        domain = self._document_repository if kind == "document" else self._record_repository
        return (domain.apply_document_write if kind == "document" else domain.apply_record_write)(prepared, checkpoint)

    def prepare_attachment_create(self, *args, **kwargs):
        return self._attachment_repository.prepare_attachment_create(*args, prepare_record_update=self._record_repository.prepare_record_update, **kwargs)

    def attachment_target(self, kind, owner_id):
        return self._attachment_repository.attachment_target(kind, owner_id)

    def apply_attachment_metadata(self, prepared, checkpoint=None):
        return self._attachment_repository.apply_attachment_metadata(prepared, self._document_repository.apply_document_write if prepared.view['owner_kind'] == 'document' else self._record_repository.apply_record_write, checkpoint)

    def _ensure_config(self):
        settings = self.config_dir / "settings.json"
        atomic_write_json(settings, {"version": 1, "data_dir": str(self.root)})
        workflow_claimed = (any((self.config_dir / name).exists() for name in
                                ('workflow-identities.json','workflow-identities-fence.json'))
                            or any((self.root / '.agent' / 'operations').glob('*/workflow-files.json')))
        templates = self.config_dir / "status-templates.json"
        if not templates.exists() and not workflow_claimed:
            data = {
                "issue": [
                    {"id": "backlog", "name": "待处理", "color": "#87919e"},
                    {"id": "analysis", "name": "分析中", "color": "#4d78e8"},
                    {"id": "in_progress", "name": "处理中", "color": "#e08b38"},
                    {"id": "resolved", "name": "已解决", "color": "#2ba477", "completed": True},
                ],
                "todo": [
                    {"id": "todo", "name": "待办", "color": "#87919e"},
                    {"id": "doing", "name": "进行中", "color": "#4d78e8"},
                    {"id": "done", "name": "已完成", "color": "#2ba477", "completed": True},
                ],
                "idea": [
                    {"id": "inbox", "name": "收件箱", "color": "#87919e"},
                    {"id": "review", "name": "待评估", "color": "#7856c8"},
                    {"id": "adopted", "name": "已采纳", "color": "#2ba477", "completed": True},
                ],
            }
            atomic_write_json(templates, data)
        workflows = self.config_dir / "workflow-templates.json"
        if not workflows.exists() and not workflow_claimed:
            default_statuses = json.loads(templates.read_text(encoding="utf-8"))
            atomic_write_json(workflows, [{"id": "standard", "name": "标准工作流", "statuses": default_statuses}])
        labels = self.config_dir / "labels.json"
        if not labels.exists():
            atomic_write_json(labels, [])
        project_sort = self.config_dir / "project-sort.json"
        if not project_sort.exists():
            atomic_write_json(project_sort, {"mode": "custom", "order": []})
        document_sort = self.config_dir / "document-sort.json"
        if not document_sort.exists():
            atomic_write_json(document_sort, {"category_mode": "manual", "category_order": [], "file_mode": "updated", "file_modes": {}, "file_orders": {}})
        document_categories = self.config_dir / "document-categories.json"
        if not document_categories.exists():
            atomic_write_json(document_categories, [])
        concept_map_categories = self.config_dir / "concept-map-categories.json"
        if not concept_map_categories.exists():
            atomic_write_json(concept_map_categories, [])
        trash_index = self.trash_dir / "index.json"
        if not trash_index.exists():
            atomic_write_json(trash_index, {})

    def config(self) -> dict:
        return self._configuration_repository.config()

    def project_sort(self) -> dict:
        return self._configuration_repository.project_sort()

    @coordinated
    def save_project_sort(self, payload: dict) -> dict:
        return self._configuration_repository.save_project_sort(payload)

    def document_sort(self) -> dict:
        return self._configuration_repository.document_sort()

    @coordinated
    def save_document_sort(self, payload: dict) -> dict:
        return self._configuration_repository.save_document_sort(payload)

    def document_categories(self) -> list[str]:
        return self._configuration_repository.document_categories()

    @coordinated
    def preview_category_change(self, payload):
        from .category_local import preview
        return preview(self, payload)

    def approve_category_change(self, payload):
        from .category_local import approve
        with self.write_lock:
            return approve(self, payload)

    @coordinated
    def save_document_categories(self, categories: list) -> list[str]:
        return self._configuration_repository.save_document_categories(categories)

    @coordinated
    def ensure_document_category(self, category: str) -> str:
        return self._configuration_repository.ensure_document_category(category)

    @coordinated
    def rename_document_category(self, old_name: str, new_name: str) -> dict:
        from .category_local import active_identity, execute_legacy_command
        if active_identity(self) and str(old_name).strip() != str(new_name).strip():
            from .category_prepared import DOCUMENT
            review = execute_legacy_command(self, DOCUMENT, 'rename', str(old_name).strip(), new_name=str(new_name).strip())
            return {'categories':self.document_categories(), 'document_sort':self.document_sort(), 'updated_documents':len(review['impact']['members'])}
        return self._configuration_repository.rename_document_category(old_name, new_name)

    @coordinated
    def delete_document_category(self, name: str) -> dict:
        from .category_local import active_identity, execute_legacy_command
        if active_identity(self):
            from .category_prepared import DOCUMENT
            review = execute_legacy_command(self, DOCUMENT, 'delete', str(name).strip())
            return {'categories':self.document_categories(), 'document_sort':self.document_sort(), 'updated_documents':len(review['impact']['members'])}
        return self._configuration_repository.delete_document_category(name)

    @coordinated
    def save_workflow_templates(self, payload, *, require_preview=False) -> list[dict]:
        from .workflow_local import legacy_write
        return legacy_write(self, 'compat_catalogue', {'templates':payload}, require_preview=require_preview)

    @coordinated
    def preview_workflow_change(self, payload):
        from .workflow_local import preview
        return preview(self, payload)

    def approve_workflow_change(self, payload):
        from .workflow_local import approve
        with self.write_lock:
            return approve(self, payload)

    def _validate_statuses(self, templates: dict):
        return self._configuration_repository._validate_statuses(templates)

    def list_tags(self) -> list[dict]:
        return self._configuration_repository.list_tags()

    @coordinated
    def save_tags(self, payload) -> list[dict]:
        return self._configuration_repository.save_tags(payload)

    @coordinated
    def save_status_templates(self, templates: dict, *, require_preview=False) -> dict:
        from .workflow_local import legacy_write
        return legacy_write(self, 'compat_status', {'templates':templates}, require_preview=require_preview)

    def _unsorted_projects(self) -> list[dict]:
        return self._project_repository._unsorted_projects()

    def list_projects(self) -> list[dict]:
        return self._project_repository.list_projects()

    def project(self, project_id: str) -> dict | None:
        return self._project_repository.project(project_id)

    @coordinated
    def create_project(self, payload: dict) -> dict:
        store = getattr(self, 'agent_proposals', None)
        security = getattr(store, 'security', None)
        runtime = getattr(self, 'agent_runtime', None)
        if security is None and runtime and runtime.status()['workspace_id']:
            security = runtime.security()
        if security is not None:
            from .agent_management import credential_lock
            from .project_identity import scoped_project_ids
            with credential_lock(security.config_dir):
                return self._project_repository.create_project(payload, extra_occupied=scoped_project_ids(security))
        return self._project_repository.create_project(payload)

    @coordinated
    def update_project(self, project_id: str, payload: dict, *, require_workflow_preview=False) -> dict:
        if 'workflow_template' in payload:
            project = self.project(project_id)
            if project is None:
                raise FileNotFoundError(project_id)
            if payload['workflow_template'] != project.get('workflow_template', 'standard'):
                from .workflow_local import legacy_write
                patch = {key:value for key,value in payload.items() if key != 'workflow_template'}
                return legacy_write(self, 'switch', {'project_id':project_id, 'target_template_id':payload['workflow_template']},
                                    require_preview=require_workflow_preview, project_patch=patch)
        return self._project_repository.update_project(project_id, payload)

    def _trash_index(self) -> dict:
        return json.loads((self.trash_dir / "index.json").read_text(encoding="utf-8"))

    def _write_trash_index(self, index: dict):
        atomic_write_json(self.trash_dir / "index.json", index)

    def _move_to_trash(self, source: Path, item_id: str, kind: str, title: str) -> dict:
        source = source.resolve()
        if source == self.root or not source.is_relative_to(self.root) or source.is_relative_to(self.trash_dir) or not source.exists():
            raise ValueError("待删除路径无效")
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        token = f"{kind}-{stamp}-{slugify(item_id)}"
        destination = self.trash_dir / token
        shutil.move(str(source), str(destination))
        index = self._trash_index()
        index[token] = {"token": token, "id": item_id, "kind": kind, "title": title, "deleted_at": now_iso(), "original_path": str(source), "trash_path": str(destination)}
        self._write_trash_index(index)
        return index[token]

    @coordinated
    def delete_project(self, project_id: str) -> dict:
        return self._project_repository.delete_project(project_id)

    def list_trash(self) -> list[dict]:
        index = self._trash_index()
        store = getattr(self, 'agent_proposals', None)
        protected = store.trash_protection(index) if store else {}
        valid = []
        for item in index.values():
            try:
                if not isinstance(item, dict):
                    continue
                path = self.trash_dir / item['token'] if 'delete_schema_version' in item else Path(item["trash_path"]).resolve()
                if path.parent == self.trash_dir and path.exists():
                    valid.append({**item, 'protected':item['token'] in protected, 'protection_reason':protected.get(item['token'], '')})
            except (KeyError, OSError, TypeError):
                continue
        return sorted(valid, key=lambda item: str(item.get("deleted_at", "")), reverse=True)

    @coordinated
    def cleanup_trash(self, retention_days: int = 30):
        cutoff = datetime.now(timezone.utc).timestamp() - retention_days * 86400
        for item in list(self.list_trash()):
            try:
                deleted = datetime.fromisoformat(item["deleted_at"]).timestamp()
            except (ValueError, TypeError):
                continue
            if deleted < cutoff:
                if item.get('protected'):
                    continue
                from .agent_security import AgentError
                try:
                    self.purge_trash(item["token"])
                except AgentError as error:
                    if item.get('delete_schema_version') != 2 or error.code != 'recovery_required':
                        raise
                    # Keep a changed cascade entry and its directory for explicit review.

    @coordinated
    def restore_trash(self, token: str) -> dict:
        index = self._trash_index()
        item = index.get(token)
        if not item:
            raise FileNotFoundError(token)
        self._guard_trash_token(token, index)
        from .agent_delete_execution import validated_trash_paths
        planned_paths = validated_trash_paths(self, item)
        source = planned_paths[0] if planned_paths else Path(item["trash_path"]).resolve()
        if source.parent != self.trash_dir or not source.exists():
            raise FileNotFoundError(token)
        destination = planned_paths[1] if planned_paths else Path(item["original_path"]).resolve()
        if not destination.is_relative_to(self.root) or destination.is_relative_to(self.trash_dir):
            raise ValueError("回收站恢复路径无效")
        if item.get('delete_schema_version') == 2:
            from .agent_project_delete_execution import verify_restore_destination
            from .project_delete_tree import move_tree
            move_tree(self.root, source, destination, planned_paths[2], lambda _:verify_restore_destination(self, planned_paths))
        elif item.get('kind') == 'mind-map':
            if source != self.trash_dir / token or item.get('token') != token:
                raise ValueError('思维导图回收站路径无效')
            destination = self._mind_map_repository.trash_destination(item, source)
        elif destination.exists():
            if item.get('kind') == 'concept-map':
                from .write_coordinator import RevisionConflict
                raise RevisionConflict('概念图固定身份已存在，不能改名恢复或覆盖')
            destination = destination.with_name(f"{destination.stem}-restored-{datetime.now().strftime('%H%M%S')}{destination.suffix}")
        if item.get('delete_schema_version') != 2:
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(destination))
        self._forget_record(destination)
        del index[token]
        self._write_trash_index(index)
        return {**item, "restored_path": str(destination)}

    @coordinated
    def purge_trash(self, token: str) -> dict:
        index = self._trash_index()
        item = index.get(token)
        if not item:
            raise FileNotFoundError(token)
        self._guard_trash_token(token, index)
        from .agent_delete_execution import validated_trash_paths
        planned_paths = validated_trash_paths(self, item)
        target = planned_paths[0] if planned_paths else Path(item["trash_path"]).resolve()
        if target.parent != self.trash_dir:
            raise ValueError("回收站路径无效")
        if item.get('kind') == 'concept-map':
            self._concept_map_repository.remember_ids()
        if target.is_dir():
            shutil.rmtree(target)
        elif target.exists():
            target.unlink()
        del index[token]
        self._write_trash_index(index)
        return {"token": token, "purged": True}

    def _guard_trash_token(self, token, index):
        store = getattr(self, 'agent_proposals', None)
        protected = store.trash_protection(index) if store else {}
        if token in protected:
            from .agent_security import AgentError
            raise AgentError('recovery_required', protected[token], 503)

    @staticmethod
    def _trash_tokens(payload: dict) -> list[str]:
        tokens = payload.get("tokens", [])
        if not isinstance(tokens, list):
            raise ValueError("回收站项目列表无效")
        cleaned = list(dict.fromkeys(str(token) for token in tokens if str(token).strip()))
        if not cleaned:
            raise ValueError("请选择回收站内容")
        return cleaned

    @coordinated
    def batch_restore_trash(self, payload: dict) -> dict:
        tokens = self._trash_tokens(payload)
        index = self._trash_index()
        missing = [token for token in tokens if token not in index]
        if missing:
            raise FileNotFoundError(missing[0])
        for token in tokens:
            self._guard_trash_token(token, index)
            if 'delete_schema_version' in index[token]:
                from .agent_delete_execution import validated_trash_paths
                planned = validated_trash_paths(self, index[token])
                if index[token]['delete_schema_version'] == 2:
                    from .agent_project_delete_execution import verify_restore_destination
                    verify_restore_destination(self, planned)
        restored = [self.restore_trash(token) for token in tokens]
        return {"restored": restored, "count": len(restored)}

    @coordinated
    def batch_purge_trash(self, payload: dict) -> dict:
        tokens = self._trash_tokens(payload)
        index = self._trash_index()
        missing = [token for token in tokens if token not in index]
        if missing:
            raise FileNotFoundError(missing[0])
        for token in tokens:
            self._guard_trash_token(token, index)
            if 'delete_schema_version' in index[token]:
                from .agent_delete_execution import validated_trash_paths
                validated_trash_paths(self, index[token])
        purged = [self.purge_trash(token) for token in tokens]
        return {"purged": purged, "count": len(purged)}

    def list_documents(self) -> list[dict]:
        return self._document_repository.list_documents()

    def document_signatures(self) -> list[dict]:
        return self._document_repository.document_signatures()

    @staticmethod
    def _concept_map_number(value, default=0.0) -> float:
        return ConceptMapRepository.concept_map_number(value, default)

    def _normalize_concept_map(self, payload: dict, current: dict | None = None) -> dict:
        return self._concept_map_repository.normalize(payload, current)

    def list_mind_maps(self):
        return self._mind_map_repository.list()

    def get_mind_map(self, map_id):
        return self._mind_map_repository.get(map_id)

    @coordinated
    def create_mind_map(self, payload):
        return self._mind_map_repository.create(payload)

    @coordinated
    def update_mind_map(self, map_id, payload):
        return self._mind_map_repository.update(map_id, payload)

    @coordinated
    def delete_mind_map(self, map_id, payload):
        return self._mind_map_repository.delete(map_id, payload)

    def list_mind_map_history(self, map_id):
        return self._mind_map_repository.list_history(map_id)

    def get_mind_map_history(self, map_id, version):
        return self._mind_map_repository.get_history(map_id, version)

    @coordinated
    def restore_mind_map_history(self, map_id, version, payload):
        return self._mind_map_repository.restore_history(map_id, version, payload)

    def mind_map_categories(self):
        return self._mind_map_categories.list()

    @coordinated
    def save_mind_map_categories(self, categories):
        return self._mind_map_categories.save(categories)

    @coordinated
    def rename_mind_map_category(self, old_name, new_name):
        return self._mind_map_categories.rename(old_name, new_name)

    @coordinated
    def delete_mind_map_category(self, name):
        return self._mind_map_categories.delete(name)

    def list_concept_maps(self) -> list[dict]:
        return self._concept_map_repository.list()

    def concept_map_categories(self) -> list[str]:
        return self._concept_map_repository.categories()

    @coordinated
    def save_concept_map_categories(self, categories: list) -> list[str]:
        return self._concept_map_repository.save_categories(categories)

    @coordinated
    def ensure_concept_map_category(self, category: str) -> str:
        return self._concept_map_repository.ensure_category(category)

    @coordinated
    def rename_concept_map_category(self, old_name: str, new_name: str) -> dict:
        from .category_local import active_identity, execute_legacy_command
        if active_identity(self) and str(old_name).strip() != str(new_name).strip():
            from .category_prepared import GRAPH
            review = execute_legacy_command(self, GRAPH, 'rename', str(old_name).strip(), new_name=str(new_name).strip())
            return {'categories':self.concept_map_categories(), 'updated_maps':len(review['impact']['members'])}
        return self._concept_map_repository.rename_category(old_name, new_name)

    def prepare_concept_map_update(self, map_id, payload):
        return self._concept_map_repository.prepare_update(map_id, payload)

    @coordinated
    def apply_concept_map_write(self, prepared, checkpoint=None):
        if prepared.path != self.concept_maps_dir / f'{prepared.item_id}.json':
            raise ValueError('概念图写入目标无效')
        return prepared.apply(self.history_dir, checkpoint)

    def list_concept_map_history(self, map_id):
        return self._concept_map_repository.list_history(map_id)

    def get_concept_map_history(self, map_id, version):
        return self._concept_map_repository.get_history(map_id, version)

    @coordinated
    def restore_concept_map_history(self, map_id, version, payload):
        return self._concept_map_repository.restore_history(map_id, version, payload)

    @coordinated
    def delete_concept_map_category(self, name: str) -> dict:
        from .category_local import active_identity, execute_legacy_command
        if active_identity(self):
            from .category_prepared import GRAPH
            review = execute_legacy_command(self, GRAPH, 'delete', str(name).strip())
            return {'categories':self.concept_map_categories(), 'updated_maps':len(review['impact']['members'])}
        return self._concept_map_repository.delete_category(name)

    def get_concept_map(self, map_id: str) -> tuple[dict, Path] | tuple[None, None]:
        return self._concept_map_repository.get(map_id)

    @coordinated
    def _write_concept_map(self, path: Path, item: dict) -> dict:
        return self._concept_map_repository.write(path, item)

    @coordinated
    def create_concept_map(self, payload: dict) -> dict:
        return self._concept_map_repository.create(payload)

    @coordinated
    def update_concept_map(self, map_id: str, payload: dict) -> dict:
        return self._concept_map_repository.update(map_id, payload)

    @coordinated
    def delete_concept_map(self, map_id: str) -> dict:
        return self._concept_map_repository.delete(map_id)

    def get_document(self, document_id: str) -> tuple[dict, Path] | tuple[None, None]:
        return self._document_repository.get_document(document_id)

    def list_reference_targets(self) -> list[dict]:
        return self._document_repository.list_reference_targets()

    def list_document_backlinks(self, document_id: str) -> list[dict]:
        return self._document_repository.list_document_backlinks(document_id)

    @coordinated
    def create_document(self, payload: dict) -> dict:
        return self._document_repository.create_document(payload)

    @coordinated
    def update_document(self, document_id: str, payload: dict) -> dict:
        return self._document_repository.update_document(document_id, payload)

    def open_document_external(self, document_id: str) -> dict:
        return self._document_repository.open_document_external(document_id)

    @coordinated
    def delete_document(self, document_id: str) -> dict:
        return self._document_repository.delete_document(document_id)

    @coordinated
    def import_document(self, payload: dict) -> dict:
        return self._document_repository.import_document(payload)

    def export_document(self, document_id: str) -> tuple[bytes, str]:
        return self._document_repository.export_document(document_id)

    def export_documents_zip(self, document_ids: list[str] | None = None) -> bytes:
        return self._document_repository.export_documents_zip(document_ids)

    def export_zip(self, project_id: str | None = None) -> bytes:
        source = self.root
        excluded_files = {(self.config_dir / "settings.json").resolve()}
        if project_id:
            project = self.project(project_id)
            if not project:
                raise FileNotFoundError(project_id)
            source = self.projects_dir / project_id
            excluded_files = set()
        memory = io.BytesIO()
        with zipfile.ZipFile(memory, "w", zipfile.ZIP_DEFLATED) as archive:
            for path in source.rglob("*"):
                if not path.is_file() or path.is_symlink():
                    continue
                resolved = path.resolve()
                if resolved.is_relative_to(self.trash_dir) or resolved in excluded_files or path.name.startswith(".workbench-") or resolved.is_relative_to(self.root / ".agent") or resolved.is_relative_to(self.root / ".workbench-document-uploads"):
                    continue
                archive_name = archive_name_for(source, path)
                if archive_name:
                    archive.write(path, archive_name)
        return validate_zip_bytes(memory.getvalue())

    @coordinated
    def import_markdown(self, payload: dict) -> dict:
        return self._record_repository.import_markdown(payload)

    def _record_paths(self):
        return self._record_repository._record_paths()

    def _load_record(self, path: Path) -> dict | None:
        return self._record_repository._load_record(path)

    def _forget_record(self, path: Path):
        return self._record_repository._forget_record(path)

    def list_records(self, project_id=None, record_type=None) -> list[dict]:
        return self._record_repository.list_records(project_id, record_type)

    def list_record_summaries(self, project_id=None, record_type=None, record_ids=None, include_attachments: bool = False) -> list[dict]:
        return self._record_repository.list_record_summaries(project_id, record_type, record_ids, include_attachments)

    def record_signatures(self) -> list[dict]:
        return self._record_repository.record_signatures()

    def get_record(self, record_id: str) -> tuple[dict, Path] | tuple[None, None]:
        return self._record_repository.get_record(record_id)

    def _next_id(self, record_type: str) -> str:
        return self._record_repository._next_id(record_type)

    @coordinated
    def create_record(self, payload: dict) -> dict:
        return self._record_repository.create_record(payload)

    @coordinated
    def update_record(self, record_id: str, payload: dict) -> dict:
        return self._record_repository.update_record(record_id, payload)

    @coordinated
    def convert_record(self, record_id: str, target_type: str) -> dict:
        return self._record_repository.convert_record(record_id, target_type)

    def open_record_external(self, record_id: str) -> dict:
        return self._record_repository.open_record_external(record_id)

    def _save_history(self, record_id: str, source: Path):
        return self._record_repository._save_history(record_id, source)

    def list_history(self, record_id: str) -> list[dict]:
        return self._record_repository.list_history(record_id)

    def read_history(self, item_id: str, version: str) -> dict:
        from .history import read_snapshot
        return read_snapshot(self.history_dir, item_id, version)

    def list_document_history(self, document_id: str) -> list[dict]:
        from .history import list_snapshots
        if not self.get_document(document_id)[0]:
            raise FileNotFoundError(document_id)
        return list_snapshots(self.history_dir, document_id)

    @coordinated
    def restore_document_history(self, document_id: str, version: str, expected_revision=None) -> dict:
        snapshot = self.read_history(document_id, version)
        return self._document_repository.apply_document_write(self._document_repository.prepare_document_update(document_id, {**snapshot, "expected_revision": expected_revision}, restore_attachments=True))

    @coordinated
    def restore_history(self, record_id: str, version: str, expected_revision=None, status_resolution=None) -> dict:
        from .workflow_local import history_state
        return self._record_repository.restore_history(
            record_id, version, expected_revision,
            normalize=lambda payload:history_state(self, record_id, payload, status_resolution))

    @coordinated
    def add_attachment(self, record_id: str, filename: str, encoded_content: str) -> dict:
        return self._attachment_repository.add_attachment(record_id, filename, encoded_content)

    def _record_attachment_target(self, record: dict, filename: str) -> Path:
        return self._attachment_repository._record_attachment_target(record, filename)

    def _register_record_attachment(self, record: dict, record_path: Path, candidate: Path, size: int, append_to_body: bool = True) -> dict:
        return self._attachment_repository._register_record_attachment(record, record_path, candidate, size, append_to_body)

    @coordinated
    def add_record_attachment_stream(self, record_id: str, filename: str, stream, length: int, append_to_body: bool = True) -> dict:
        return self._attachment_repository.add_record_attachment_stream(record_id, filename, stream, length, append_to_body)

    def markdown_image_path(self, resource_id: str, source: str) -> Path | None:
        if resource_id.startswith("DOC-"):
            item, path = self.get_document(resource_id)
            roots = (self.documents_dir, self.global_assets_dir)
        else:
            item, path = self.get_record(resource_id)
            roots = (self.projects_dir / item["project_id"],) if item and item.get("project_id") else (self.global_ideas_dir, self.global_assets_dir)
        if not item:
            return None
        if resource_id.startswith('DOC-'):
            from .document_attachments import safe_local_path
            import mimetypes
            candidate = safe_local_path(path.parent, str(source).replace('\\', '/'), roots)
            if not (mimetypes.guess_type(candidate.name)[0] or '').startswith('image/'):
                raise ValueError('仅允许读取图片')
            return candidate if candidate.is_file() else None
        return self._attachment_repository.markdown_image_path(path, source, roots)

    def attachment_path(self, record_id: str, filename: str) -> Path | None:
        if record_id.startswith('DOC-'):
            from .document_attachments import document_attachment_path
            return document_attachment_path(self, record_id, filename)
        return self._attachment_repository.attachment_path(record_id, filename)

    def open_record_attachment_external(self, record_id: str, filename: str) -> dict:
        return self._attachment_repository.open_record_attachment_external(record_id, filename)

    def _project_asset_index(self, project_id: str) -> Path:
        return self._attachment_repository._project_asset_index(project_id)

    def project_assets(self, project_id: str) -> list[dict]:
        return self._attachment_repository.project_assets(project_id)

    def project_asset_categories(self, project_id: str) -> list[dict]:
        return self._attachment_repository.project_asset_categories(project_id)

    @coordinated
    def save_project_asset_categories(self, project_id: str, categories: list[dict]) -> list[dict]:
        return self._attachment_repository.save_project_asset_categories(project_id, categories)

    @coordinated
    def ensure_project_asset_category(self, project_id: str, category: str) -> str:
        return self._attachment_repository.ensure_project_asset_category(project_id, category)

    def _save_project_assets(self, project_id: str, items: list[dict]):
        return self._attachment_repository._save_project_assets(project_id, items)

    @staticmethod
    def _asset_category(value: str, allow_empty: bool = False) -> str:
        return AttachmentRepository._asset_category(value, allow_empty)

    def _new_project_asset_target(self, project_id: str, filename: str) -> tuple[Path, str]:
        return self._attachment_repository._new_project_asset_target(project_id, filename)

    def _register_project_asset(self, project_id: str, candidate: Path, size: int, category: str) -> dict:
        return self._attachment_repository._register_project_asset(project_id, candidate, size, category)

    @coordinated
    def add_project_asset(self, project_id: str, filename: str, encoded_content: str, category: str = "未分类") -> dict:
        return self._attachment_repository.add_project_asset(project_id, filename, encoded_content, category)

    @coordinated
    def add_project_asset_stream(self, project_id: str, filename: str, stream, length: int, category: str = "") -> dict:
        return self._attachment_repository.add_project_asset_stream(project_id, filename, stream, length, category)

    @coordinated
    def update_project_asset(self, project_id: str, asset_id: str, payload: dict) -> dict:
        return self._attachment_repository.update_project_asset(project_id, asset_id, payload)

    @coordinated
    def delete_project_asset(self, project_id: str, asset_id: str) -> dict:
        return self._attachment_repository.delete_project_asset(project_id, asset_id)

    def project_asset_path(self, project_id: str, asset_id: str) -> Path | None:
        return self._attachment_repository.project_asset_path(project_id, asset_id)

    def open_project_asset_external(self, project_id: str, asset_id: str) -> dict:
        return self._attachment_repository.open_project_asset_external(project_id, asset_id)

    @coordinated
    def update_record_attachment_category(self, record_id: str, filename: str, category: str) -> dict:
        return self._attachment_repository.update_record_attachment_category(record_id, filename, category)

    @coordinated
    def delete_record_attachment(self, record_id: str, filename: str) -> dict:
        return self._attachment_repository.delete_record_attachment(record_id, filename)

    @coordinated
    def batch_update_assets(self, project_id: str, selections: list[dict], category: str) -> dict:
        return self._attachment_repository.batch_update_assets(project_id, selections, category)

    @coordinated
    def batch_delete_assets(self, project_id: str, selections: list[dict]) -> dict:
        return self._attachment_repository.batch_delete_assets(project_id, selections)

    def orphan_asset_report(self):
        return self._attachment_repository.orphan_asset_report()

    def orphan_assets(self) -> list[dict]:
        return self._attachment_repository.orphan_assets()

    @coordinated
    def cleanup_orphan_assets(self) -> dict:
        return self._attachment_repository.cleanup_orphan_assets()

    @coordinated
    def delete_record(self, record_id: str) -> dict:
        return self._record_repository.delete_record(record_id)

    def search(self, query: str) -> list[dict]:
        return self._record_repository.search(query)

    @coordinated
    def seed_demo(self):
        if self.list_projects():
            return
        website = self.create_project({"name": "网站重构", "description": "重构官网核心流程，提升访问速度和内容维护效率。", "color": "#4d78e8"})
        delivery = self.create_project({"name": "客户交付平台", "description": "整理客户交付流程与资料。", "color": "#8b65dd"})
        samples = [
            {"type": "issue", "title": "登录页面偶尔请求失败", "project_id": website["id"], "status": "待处理", "priority": "紧急", "tags": ["登录", "前端"], "due": "2026-08-28", "body": "# 登录页面偶尔请求失败\n\n## 问题描述\n\n用户提交登录表单后，偶尔出现接口请求超时。\n\n## 原因分析\n\n待补充。"},
            {"type": "issue", "title": "Markdown 表格导入后格式错乱", "project_id": website["id"], "status": "分析中", "priority": "高", "tags": ["Markdown", "导入"], "body": "# Markdown 表格导入后格式错乱\n\n包含复杂表格时解析结果不符合预期。"},
            {"type": "issue", "title": "全局搜索结果缺少高亮", "project_id": website["id"], "status": "处理中", "priority": "高", "tags": ["搜索", "体验"], "body": "# 全局搜索结果缺少高亮\n\n搜索结果需要突出显示命中的关键词。"},
            {"type": "todo", "title": "完成搜索接口检查", "project_id": website["id"], "status": "进行中", "priority": "高", "due": "2026-08-27", "body": "# 完成搜索接口检查\n\n确认标题、正文与标签都能被检索。"},
            {"type": "todo", "title": "更新项目说明文档", "project_id": delivery["id"], "status": "待办", "priority": "普通", "body": "# 更新项目说明文档"},
            {"type": "idea", "title": "给搜索结果增加快捷预览", "status": "待评估", "priority": "普通", "tags": ["搜索"], "body": "# 给搜索结果增加快捷预览\n\n在搜索结果右侧展示 Markdown 内容片段。"},
        ]
        for sample in samples:
            self.create_record(sample)
