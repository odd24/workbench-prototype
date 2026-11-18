"""Versioned direct execution inside the single ProposalStore (AG-144).

Markdown uses the existing domain Prepared writer. Its complete UTF-8 byte
plan is accepted atomically in manifest4 before any history/target write.
"""
from __future__ import annotations

import re
import json
import uuid
from datetime import datetime
from urllib.parse import urlencode

from .agent_direct_contract import (
    DIGEST_ALGORITHM, EXECUTION_SCHEMA, audit_snapshot, bind_acceptance,
    direct_request_hash, validate_acceptance,
)
from .agent_execution import authorization_revision, fingerprint, markdown_plan, validate_markdown_dependencies
from .agent_security import AgentError, read_json
from .markdown_io import load_markdown_text
from .persistence import atomic_write_json
from .write_coordinator import PreparedMarkdownWrite


MARKDOWN_KINDS = frozenset({'issue', 'todo', 'info', 'document'})
STATES = frozenset({'recorded', 'committing', 'committed', 'conflicted', 'recovery_required', 'cancelled'})


def _stamp():
    from .agent_proposals import stamp
    return stamp()


def _bytes_digest(raw):
    from .agent_proposals import byte_digest
    return byte_digest(raw)


def validate_record(proposal):
    audit_snapshot(proposal)
    validate_acceptance(proposal, proposal.get('acceptance'))
    if proposal.get('state') not in STATES or proposal.get('content_cleaned'):
        raise ValueError('直接处理器或记录状态不受支持')
    if proposal['kind'] in MARKDOWN_KINDS:
        validate_markdown_dependencies(proposal)
        if proposal['execution_plan'] != markdown_plan(proposal, 'markdown@2'):
            raise ValueError('直接 Markdown 逻辑计划不一致')
    elif proposal['kind'] == 'concept_map':
        from .agent_concept_execution import validate_context
        validate_context(proposal)
    elif proposal['kind'] == 'project':
        from .agent_project_execution import validate_context
        validate_context(proposal)
    elif proposal['kind'] == 'attachment':
        from .agent_attachments import validate_dependencies
        validate_dependencies(proposal)
    else:
        raise ValueError('直接处理器不受支持')
    if proposal.get('expires_at') is not None or proposal.get('created_at') != proposal['acceptance']['accepted_at']:
        raise ValueError('直接记录时间或过期策略不一致')
    if proposal['state'] == 'committed':
        receipt = proposal.get('receipt')
        if not isinstance(receipt, dict) or any(receipt.get(key) != value for key, value in {
            'proposal_id': proposal['proposal_id'], 'version': proposal['version'], 'kind': proposal['kind'],
            'execution_mode': 'direct', 'audit_digest': proposal['acceptance']['audit_digest'],
        }.items()):
            raise ValueError('直接记录完成回执不一致')
    elif proposal.get('receipt') is not None:
        raise ValueError('未完成的直接记录不能带回执')


def existing_request(store, client, request, client_requests):
    hashed = direct_request_hash(request)
    for request_id, proposal_id, schema, request_hash, _ in client_requests:
        if request_id != request['request_id']:
            continue
        expected = hashed if schema == 4 else fingerprint(request)
        if request_hash != expected or schema != 4 and 'execution_mode' in request:
            raise AgentError('idempotency_conflict', '原请求的模式、版本或内容不同，请先查询原提案', 409)
        original = store.owned(client, proposal_id)
        if (original['request_id'], original['schema_version'], original['request_hash']) != (request_id, schema, request_hash):
            raise AgentError('idempotency_conflict', '原请求已变化，请先查询原提案', 409)
        return original
    return None


def logical_plan(proposal):
    if proposal['kind'] == 'concept_map':
        from .agent_concept_execution import logical_plan as plan
    elif proposal['kind'] == 'project':
        from .agent_project_execution import logical_plan as plan
    elif proposal['kind'] == 'attachment':
        from .agent_attachments import logical_plan as plan
    else:
        return markdown_plan(proposal, 'markdown@2')
    return plan(proposal)


def create_record(store, client, request, content, base, dependencies, client_requests, **extra):
    # The caller holds the same write locks from preflight through execution.
    store.guard_writes()
    active = sum(state in {'recorded', 'draft', 'previewed', 'conflicted', 'committing', 'recovery_required'}
                 for _, _, _, _, state in client_requests)
    if active >= 100:
        raise AgentError('proposal_limit', '活动提案数量已达到上限', 429)
    accepted_at = _stamp()
    proposal = {'schema_version': 4, 'digest_algorithm': DIGEST_ALGORITHM, 'execution_mode': 'direct',
        'workspace_id': store.workspace_id, 'client_id': client['client_id'], 'proposal_id': str(uuid.uuid4()),
        'request_id': request['request_id'], 'request_hash': direct_request_hash(request), 'version': 1,
        'kind': request['kind'], 'operation': request['operation'], 'target_id': request.get('target_id'),
        'base_revision': request.get('base_revision'), 'normalized_content': content, 'base_content': base,
        'source_note': request.get('source_note', ''), 'requested_confirmation_mode': request.get('confirmation_mode'),
        'access_target': {'type': request['kind'], 'project_id': content.get('project_id'), 'category': content.get('category')},
        'authorization_revision': authorization_revision(client), 'dependencies': dependencies,
        'state': 'recorded', 'receipt': None, 'created_at': accepted_at, 'expires_at': None}
    proposal.update(extra)
    if proposal['kind'] == 'concept_map':
        from .agent_concept_execution import identity
        proposal['identity'] = identity(proposal)
    proposal['execution_plan'] = logical_plan(proposal)
    proposal['plan_digest'] = fingerprint(proposal['execution_plan'])
    proposal['acceptance'] = bind_acceptance(proposal, client, accepted_at)
    validate_record(proposal)
    store._save(proposal)
    try:
        store.checkpoint('direct_record')
    except Exception:
        raise AgentError('request_recorded', '请求已记录，执行尚未受理；使用原请求查询或重试', 503, True,
                         {'proposal_id': proposal['proposal_id']}) from None
    return proposal


def concrete_plan(manifest, proposal):
    result = {'handler': 'concept_map@2' if proposal['kind'] == 'concept_map' else 'markdown@2', 'proposal_plan_digest': proposal['plan_digest'],
            'audit_digest': proposal['acceptance']['audit_digest'],
            'steps': ['history_snapshot', 'json_write' if proposal['kind'] == 'concept_map' else 'markdown_write'],
            **{key: manifest[key] for key in ('kind', 'operation', 'item_id', 'relative_path',
                                               'before_digest', 'after_digest', 'history_version', 'accepted_at')},
            'snapshots_digest': fingerprint(manifest['snapshots'])}
    if proposal['kind'] == 'concept_map':
        result.update(managed_time=manifest['managed_time'], identity=proposal['identity'])
    return result


def validate_manifest(store, manifest, proposal):
    validate_record(proposal)
    if proposal['kind'] in {'project', 'attachment'}:
        if proposal['kind'] == 'project':
            from .agent_project_execution import validate_execution
        else:
            from .agent_attachment_execution import validate_execution
        return validate_execution(store, manifest, proposal, snapshots=True)
    if type(manifest.get('version')) is not int:
        raise ValueError('直接执行版本无效')
    if type(manifest.get('schema_version')) is not int or manifest['schema_version'] != 4 or type(manifest.get('execution_schema_version')) is not int or manifest['execution_schema_version'] != EXECUTION_SCHEMA:
        raise ValueError('直接执行版本不受支持')
    for key in ('workspace_id', 'client_id', 'proposal_id', 'version', 'kind', 'operation', 'execution_mode',
                'digest_algorithm', 'authorization_revision', 'dependencies', 'access_target', 'acceptance'):
        if manifest.get(key) != proposal.get(key):
            raise ValueError('直接执行与原请求绑定不一致')
    if manifest['operation_id'] != f"{proposal['proposal_id']}-{proposal['version']}" or manifest.get('state') not in {'prepared', 'applying', 'committed', 'abandoned'}:
        raise ValueError('直接执行身份或状态无效')
    if any(key in manifest for key in ('approval', 'confirmation', 'preview_digest', 'previewed_version')):
        raise ValueError('直接执行不能带伪预览或批准')
    states = manifest.get('step_states')
    if states not in (['pending', 'pending'], ['completed', 'applying'], ['completed', 'completed']):
        raise ValueError('直接执行步骤不受支持')
    if manifest['state'] == 'prepared' and states != ['pending', 'pending'] or manifest['state'] == 'committed' and states != ['completed', 'completed']:
        raise ValueError('直接执行步骤与终态不一致')
    snapshots = manifest.get('snapshots')
    if not isinstance(snapshots, dict) or set(snapshots) != {'before', 'after'} or snapshots['before'] is not None and not isinstance(snapshots['before'], str) or not isinstance(snapshots['after'], str):
        raise ValueError('直接执行原字节快照无效')
    before = snapshots['before'].encode('utf-8') if snapshots['before'] is not None else None
    after = snapshots['after'].encode('utf-8')
    if _bytes_digest(before) != manifest['before_digest'] or _bytes_digest(after) != manifest['after_digest']:
        raise ValueError('直接执行快照摘要不一致')
    if manifest['before_digest'] != (None if proposal['operation'] == 'create' else proposal['base_revision']):
        raise ValueError('直接执行基础版本不一致')
    if proposal['target_id'] is not None and manifest['item_id'] != proposal['target_id']:
        raise ValueError('直接执行目标不一致')
    target = store._target(manifest)
    store._history_path(manifest)
    if proposal['kind'] in {'issue', 'todo', 'info'} and target.relative_to(store.repository.root).parts[1] != proposal['access_target']['project_id']:
        raise ValueError('直接执行项目归属不一致')
    if proposal['kind'] == 'concept_map':
        from .agent_concept_execution import candidate_graph
        if (json.loads(snapshots['before']) if before is not None else {}) != proposal['base_content'] or json.loads(snapshots['after']) != candidate_graph(proposal, manifest['managed_time']):
            raise ValueError('直接图快照不属于原图与完整候选')
    else:
        meta, body = load_markdown_text(snapshots['after'])
        if meta.get('id') != manifest['item_id'] or meta.get('type') != proposal['kind'] or any(({**meta, 'body': body}).get(key) != value for key, value in proposal['normalized_content'].items()):
            raise ValueError('直接执行快照不属于原规范内容')
    if manifest['execution_plan'] != concrete_plan(manifest, proposal) or manifest['execution_plan_digest'] != fingerprint(manifest['execution_plan']):
        raise ValueError('直接执行具体计划不一致')
    receipt = manifest['receipt']
    expected = {'proposal_id': proposal['proposal_id'], 'version': proposal['version'], 'kind': proposal['kind'],
                'item_id': manifest['item_id'], 'revision': manifest['after_digest'], 'execution_mode': 'direct',
                'audit_digest': proposal['acceptance']['audit_digest'], 'plan_digest': proposal['plan_digest'],
                'execution_plan_digest': manifest['execution_plan_digest'], 'committed_at': manifest['accepted_at'],
                'title': content_fields(proposal)['title'],
                'project_id': content_fields(proposal).get('project_id'),
                'category': content_fields(proposal).get('category'),
                'web_path': '/?' + urlencode({'item': proposal['kind'], 'itemId': manifest['item_id']})}
    datetime.fromisoformat(manifest['accepted_at'])
    if not isinstance(receipt, dict) or set(receipt) != set(expected) or any(receipt.get(key) != value for key, value in expected.items()):
        raise ValueError('直接执行回执与计划不一致')


def content_fields(proposal):
    return proposal['normalized_content']['graph'] if proposal['kind'] == 'concept_map' else proposal['normalized_content']


def validate_binding(manifest, proposal):
    """Family validators also check their own complete domain plans and phases."""
    from .agent_direct_contract import FORBIDDEN_FACTS
    if type(manifest.get('schema_version')) is not int or manifest['schema_version'] != 4 or type(manifest.get('execution_schema_version')) is not int or manifest['execution_schema_version'] != EXECUTION_SCHEMA or FORBIDDEN_FACTS & manifest.keys():
        raise ValueError('直接执行格式或证据无效')
    if type(manifest.get('version')) is not int or manifest.get('operation_id') != f"{proposal['proposal_id']}-{proposal['version']}":
        raise ValueError('直接执行身份无效')
    for key in ('workspace_id', 'client_id', 'proposal_id', 'version', 'kind', 'operation', 'execution_mode',
                'digest_algorithm', 'authorization_revision', 'dependencies', 'access_target', 'acceptance'):
        if manifest.get(key) != proposal.get(key):
            raise ValueError('直接执行与原接受证据不一致')
    receipt = manifest.get('receipt')
    if not isinstance(receipt, dict) or FORBIDDEN_FACTS & receipt.keys() or receipt.get('execution_mode') != 'direct' or receipt.get('audit_digest') != proposal['acceptance']['audit_digest']:
        raise ValueError('直接执行回执缺少原接受依据')


def commit(store, proposal, prepared):
    if proposal['kind'] == 'project':
        return store._commit_project(proposal, prepared, None)
    if proposal['state'] not in {'recorded', 'conflicted'}:
        raise AgentError('invalid_state', '当前直接请求不能重新执行，请查询原结果', 409)
    store.guard_writes()
    directory = store.operations / f"{proposal['proposal_id']}-{proposal['version']}"
    if directory.exists() and any(directory.iterdir()):
        raise AgentError('recovery_required', '原操作目录已有证据，请先查询原结果', 503)
    directory.mkdir(exist_ok=True)
    prepared.history_version = datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '-' + uuid.uuid4().hex[:8]
    manifest = {'schema_version': 4, 'execution_schema_version': EXECUTION_SCHEMA,
        **{key: proposal[key] for key in ('workspace_id', 'client_id', 'proposal_id', 'version', 'kind', 'operation',
                                         'execution_mode', 'digest_algorithm', 'authorization_revision', 'dependencies', 'access_target', 'acceptance')},
        'operation_id': directory.name, 'item_id': prepared.item_id, 'accepted_at': _stamp(),
        'relative_path': prepared.path.relative_to(store.repository.root).as_posix(),
        'before_digest': _bytes_digest(prepared.before), 'after_digest': _bytes_digest(prepared.after),
        'history_version': prepared.history_version, 'state': 'prepared', 'step_states': ['pending', 'pending'],
        'snapshots': {'before': prepared.before.decode('utf-8') if prepared.before is not None else None,
                      'after': prepared.after.decode('utf-8')}}
    if proposal['kind'] == 'concept_map':
        manifest['managed_time'] = json.loads(prepared.after.decode('utf-8'))['updated']
    manifest['execution_plan'] = concrete_plan(manifest, proposal)
    manifest['execution_plan_digest'] = fingerprint(manifest['execution_plan'])
    manifest['receipt'] = {'proposal_id': proposal['proposal_id'], 'version': proposal['version'],
        'kind': proposal['kind'], 'item_id': prepared.item_id, 'revision': manifest['after_digest'],
        'execution_mode': 'direct', 'audit_digest': proposal['acceptance']['audit_digest'],
        'plan_digest': proposal['plan_digest'], 'execution_plan_digest': manifest['execution_plan_digest'],
        'committed_at': manifest['accepted_at'], 'title': content_fields(proposal)['title'],
        'project_id': content_fields(proposal).get('project_id'), 'category': content_fields(proposal).get('category'),
        'web_path': '/?' + urlencode({'item': proposal['kind'], 'itemId': prepared.item_id})}
    validate_manifest(store, manifest, proposal)
    try:
        store.checkpoint('direct_prepared')
    except Exception:
        raise AgentError('request_recorded', '执行尚未受理，保留原请求和记录', 503, True,
                         {'proposal_id': proposal['proposal_id']}) from None
    atomic_write_json(directory / 'manifest.json', manifest)
    store.blocked = True
    try:
        store.checkpoint('direct_manifest')
        proposal['state'] = 'committing'
        store._save(proposal)
        store.checkpoint('direct_committing')
        recover(store, manifest, proposal)
        store.blocked = False
        return manifest['receipt']
    except Exception:
        raise AgentError('commit_interrupted', '直接写入结果待查询，请查询原提案，不要重新创建', 503, True,
                         {'proposal_id': proposal['proposal_id']}) from None
    finally:
        store.executing = False


def recover(store, manifest, proposal):
    validate_manifest(store, manifest, proposal)
    receipt = store.receipts / (proposal['proposal_id'] + '.json')
    if manifest['state'] == 'abandoned':
        if proposal['state'] != 'cancelled':
            proposal.update(state='cancelled', finished_at=manifest['abandoned_at'], outcome='accepted_disk')
            store._save(proposal)
        return
    if receipt.exists() or manifest['state'] == 'committed':
        if receipt.exists() and read_json(receipt) != manifest['receipt']:
            raise ValueError('原直接回执不一致')
        if not receipt.exists() or manifest['state'] != 'committed' or proposal['state'] != 'committed':
            store._finish(manifest, proposal)
        return
    if proposal['kind'] == 'attachment':
        store.blocked = True
        store.recovery_errors.append(manifest['operation_id'])
        return  # Hash/copy remain outside the caller's business/credential locks.
    if proposal['kind'] == 'project':
        from .agent_project_execution import apply_steps
        store.executing = True
        apply_steps(store, manifest, proposal)
        store._finish(manifest, proposal)
        return
    target = store._target(manifest)
    current = target.read_bytes() if target.exists() else None
    history = store._history_path(manifest)
    if manifest['before_digest'] is not None:
        if manifest['step_states'][0] == 'completed' and not history.exists():
            raise ValueError('直接执行已记录的历史缺失')
        if history.exists() and _bytes_digest(history.read_bytes()) != manifest['before_digest']:
            raise ValueError('直接执行原历史不一致')
    if _bytes_digest(current) == manifest['after_digest']:
        if manifest['before_digest'] is not None and not history.exists():
            if manifest['state'] != 'prepared' or manifest['before_digest'] != manifest['after_digest']:
                raise ValueError('直接正文已发布但缺少原历史')
            # A freshly accepted no-op can have identical raw before/after bytes.
            # It still needs the normal authorization check and history step.
        else:
            store.repository._forget_record(target)
            store._finish(manifest, proposal)
            return
    if _bytes_digest(current) != manifest['before_digest'] or manifest['state'] == 'applying' and current is None:
        raise ValueError('直接执行当前盘态未知，不能覆盖或重建')
    store._current_authorization(proposal)
    manifest['state'] = 'applying'
    path = store.operations / manifest['operation_id'] / 'manifest.json'
    atomic_write_json(path, manifest)
    store.checkpoint('direct_applying')
    store.executing = True
    before = manifest['snapshots']['before']
    if proposal['kind'] == 'concept_map':
        from .concept_maps import PreparedConceptMapWrite
        prepared = PreparedConceptMapWrite(target, manifest['item_id'], before.encode('utf-8') if before is not None else None,
                                           manifest['snapshots']['after'].encode('utf-8'), manifest['history_version'])
        store.repository.apply_concept_map_write(prepared, store._progress(manifest, path))
    else:
        prepared = PreparedMarkdownWrite(target, manifest['item_id'], manifest['snapshots']['after'],
                                          before.encode('utf-8') if before is not None else None, manifest['history_version'])
        store.repository.apply_markdown_write(proposal['kind'], prepared, store._progress(manifest, path))
    store._finish(manifest, proposal)
