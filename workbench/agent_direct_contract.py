"""AG-144 direct-write contracts; not an executor or an authorization grant.

The entry point and ProposalStore v4 integration are introduced separately.
Accepting this evidence never proves preview, human confirmation or publication.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timedelta

from .agent_execution import authorization_revision, fingerprint


POLICY_ID = 'direct-create-append-update@1'
PROPOSAL_SCHEMA = 4
EXECUTION_SCHEMA = 9
DIGEST_ALGORITHM = 'sha256-json-v4'
DIRECT_OPERATIONS = frozenset(
    [(kind, operation) for kind in ('issue', 'todo', 'info', 'document')
     for operation in ('create', 'append', 'update')]
    + [('concept_map', 'create'), ('concept_map', 'update'), ('attachment', 'create'), ('project', 'create')]
)
REVIEW_OPERATIONS = frozenset(
    [(kind, 'delete') for kind in ('issue', 'todo', 'info', 'document', 'concept_map', 'project')]
    + [('category', operation) for operation in ('create', 'rename', 'delete', 'reorder')]
    + [('workflow', operation) for operation in ('create', 'copy', 'rename', 'add_status', 'rename_status', 'delete_status', 'reorder', 'switch')]
)
HANDLERS = {kind: 'markdown@2' for kind in ('issue', 'todo', 'info', 'document')}
HANDLERS.update(concept_map='concept_map@2', attachment='attachment@2', project='project_create@2')
BOUND_FIELDS = (
    'schema_version', 'digest_algorithm', 'execution_mode', 'workspace_id', 'client_id',
    'proposal_id', 'version', 'request_id', 'request_hash', 'source_note', 'kind', 'operation', 'target_id',
    'base_revision', 'normalized_content', 'base_content', 'access_target',
    'authorization_revision', 'dependencies', 'execution_plan', 'plan_digest',
)
FORBIDDEN_FACTS = frozenset({'approval', 'confirmation', 'previewed_version', 'preview_digest', 'user_confirmed', 'preview_ticket'})


def execution_mode(kind, operation, requested=None):
    if not isinstance(kind, str) or not isinstance(operation, str):
        raise ValueError('类型和操作必须为字符串')
    pair = (kind, operation)
    if pair not in DIRECT_OPERATIONS | REVIEW_OPERATIONS:
        raise ValueError('未实现的类型或操作')
    if requested is None:
        return 'direct' if pair in DIRECT_OPERATIONS else 'review'
    if not isinstance(requested, str) or requested not in {'direct', 'review'} or requested == 'direct' and pair not in DIRECT_OPERATIONS:
        raise ValueError('该操作不支持直接执行')
    return requested


def _json_copy(value):
    try:
        return json.loads(json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False))
    except (TypeError, ValueError, OverflowError):
        raise ValueError('接受证据必须为有限 JSON 数据') from None


def _hash(value):
    return isinstance(value, str) and re.fullmatch(r'[a-f0-9]{64}', value) is not None


def _uuid(value):
    try:
        return isinstance(value, str) and str(uuid.UUID(value)) == value
    except ValueError:
        return False


def direct_request_hash(request):
    """Canonicalize the new mode before hashing; never reinterpret legacy hashes."""
    allowed = {'request_id', 'kind', 'operation', 'target_id', 'base_revision', 'content',
               'source_note', 'execution_mode', 'confirmation_mode'}
    if not isinstance(request, dict) or set(request) - allowed:
        raise ValueError('直接请求字段无效')
    value = _json_copy(request)
    if execution_mode(value.get('kind'), value.get('operation'), value.get('execution_mode')) != 'direct':
        raise ValueError('直接请求不能切换为人工预览流程')
    if not isinstance(value.get('request_id'), str) or not re.fullmatch(r'[A-Za-z0-9._:-]{1,128}', value['request_id']):
        raise ValueError('请求身份无效')
    if not isinstance(value.get('content'), dict):
        raise ValueError('直接请求缺少候选内容')
    if value.get('confirmation_mode') not in (None, 'agent_attested', 'local_web'):
        raise ValueError('旧请求确认选项无效')
    if not isinstance(value.get('source_note', ''), str) or len(value.get('source_note', '')) > 1000:
        raise ValueError('来源说明无效')
    value['execution_mode'] = 'direct'
    return fingerprint(value)


def audit_snapshot(proposal):
    """Bind all immutable inputs; domain validators still validate each plan."""
    if not isinstance(proposal, dict) or FORBIDDEN_FACTS & proposal.keys():
        raise ValueError('直接记录不能声明预览、人工确认或批准')
    try:
        value = _json_copy({key: proposal[key] for key in BOUND_FIELDS})
    except KeyError:
        raise ValueError('直接记录缺少绑定字段') from None
    if type(value['schema_version']) is not int or value['schema_version'] != PROPOSAL_SCHEMA or value['digest_algorithm'] != DIGEST_ALGORITHM:
        raise ValueError('直接记录版本不受支持')
    if execution_mode(value['kind'], value['operation'], value['execution_mode']) != 'direct':
        raise ValueError('不是直接执行记录')
    if not all(_uuid(value[key]) for key in ('workspace_id', 'client_id', 'proposal_id')):
        raise ValueError('直接记录身份无效')
    if type(value['version']) is not int or value['version'] < 1 or not _hash(value['request_hash']):
        raise ValueError('直接记录版本或请求摘要无效')
    if not isinstance(value['request_id'], str) or not re.fullmatch(r'[A-Za-z0-9._:-]{1,128}', value['request_id']):
        raise ValueError('直接记录请求身份无效')
    if not isinstance(value['source_note'], str) or len(value['source_note']) > 1000:
        raise ValueError('直接记录来源说明无效')
    if value['target_id'] is not None and (not isinstance(value['target_id'], str) or not value['target_id']):
        raise ValueError('直接记录目标无效')
    if value['base_revision'] is not None and not _hash(value['base_revision']):
        raise ValueError('直接记录基础版本无效')
    if value['operation'] in {'append', 'update'} and (not value['target_id'] or not _hash(value['base_revision'])):
        raise ValueError('追加和更新必须绑定原目标和版本')
    if not all(isinstance(value[key], dict) for key in ('normalized_content', 'base_content', 'access_target', 'dependencies', 'execution_plan')):
        raise ValueError('直接记录缺少完整候选或执行依据')
    binding = value['authorization_revision']
    if not isinstance(binding, dict) or set(binding) != {'management_revision', 'client_version'} or type(binding['management_revision']) is not int or binding['management_revision'] < 0 or not _hash(binding['client_version']):
        raise ValueError('直接记录授权版本无效')
    plan = value['execution_plan']
    if plan.get('handler') != HANDLERS[value['kind']] or plan.get('candidate_digest') != fingerprint(value['normalized_content']) or value['plan_digest'] != fingerprint(plan):
        raise ValueError('直接记录计划或候选摘要不一致')
    option = proposal.get('requested_confirmation_mode')
    if option not in (None, 'agent_attested', 'local_web'):
        raise ValueError('旧请求选项无效')
    value['requested_confirmation_mode'] = option
    extra = {'concept_map': ('identity', 'source_target', 'graph_warnings'),
             'project': ('project_sort_details',)}.get(value['kind'], ())
    try:
        value.update(_json_copy({key: proposal[key] for key in extra}))
    except KeyError:
        raise ValueError('直接记录缺少家族执行依据') from None
    return value


def _accepted_at(value):
    if not isinstance(value, str):
        raise ValueError('服务接受时间无效')
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError('服务接受时间无效') from None
    if parsed.utcoffset() != timedelta(0):
        raise ValueError('服务接受时间必须为 UTC')


def bind_acceptance(proposal, client, accepted_at):
    """Called with the authenticated server-side client, after domain checks."""
    snapshot = audit_snapshot(proposal)
    _accepted_at(accepted_at)
    if client.get('enabled') is not True or not {'read', 'propose', 'commit'} <= set(client.get('scopes', ())):
        raise ValueError('直接执行需要有效的完整基本权限')
    if snapshot['client_id'] != client.get('client_id') or snapshot['authorization_revision'] != authorization_revision(client):
        raise ValueError('服务接受时授权身份或版本已变化')
    value = {'schema_version': 1, 'evidence_kind': 'service_acceptance', 'policy_id': POLICY_ID,
             'actor': {'client_id': snapshot['client_id'], 'client_version': snapshot['authorization_revision']['client_version']},
             'accepted_at': accepted_at}
    value['audit_digest'] = fingerprint({'snapshot': snapshot, 'acceptance': value})
    return value


def validate_acceptance(proposal, acceptance):
    snapshot = audit_snapshot(proposal)
    expected = {'schema_version', 'evidence_kind', 'policy_id', 'actor', 'accepted_at', 'audit_digest'}
    if not isinstance(acceptance, dict) or set(acceptance) != expected or type(acceptance.get('schema_version')) is not int or acceptance['schema_version'] != 1:
        raise ValueError('服务接受证据版本或字段无效')
    if acceptance['evidence_kind'] != 'service_acceptance' or acceptance['policy_id'] != POLICY_ID:
        raise ValueError('直接执行政策不受支持')
    _accepted_at(acceptance['accepted_at'])
    accepted = {key: value for key, value in acceptance.items() if key != 'audit_digest'}
    if acceptance['actor'] != {'client_id': snapshot['client_id'], 'client_version': snapshot['authorization_revision']['client_version']} or acceptance['audit_digest'] != fingerprint({'snapshot': snapshot, 'acceptance': accepted}):
        raise ValueError('服务接受证据与当前记录不一致')
