"""AG-144 A: direct intent, truthful acceptance and frozen legacy boundaries."""
import copy
import json
import tempfile
import unittest
import uuid
from pathlib import Path

from test_agent_support import AgentFixture
from workbench.agent_direct_contract import (
    DIRECT_OPERATIONS, REVIEW_OPERATIONS, HANDLERS, audit_snapshot, bind_acceptance,
    direct_request_hash, execution_mode, validate_acceptance,
)
from workbench.agent_execution import authorization_revision, fingerprint
from workbench.agent_management import client_version
from workbench.persistence import atomic_write_json


class DirectContractTests(unittest.TestCase):
    def setUp(self):
        self.client = {'client_id': str(uuid.uuid4()), 'enabled': True,
                       'scopes': ['read', 'propose', 'commit'], 'management_revision': 1,
                       'minimum_confirmation_mode': 'local_web', 'project_ids': ['P'],
                       'kinds': ['issue', 'todo', 'info', 'document']}
        self.request = {'request_id': 'stable-direct-intent', 'kind': 'issue', 'operation': 'create',
                        'content': {'project_id': 'P', 'title': '原内容', 'body': '  原值\n第二行  '}}
        content = copy.deepcopy(self.request['content'])
        plan = {'handler': 'markdown@2', 'candidate_digest': fingerprint(content),
                'steps': ['history_snapshot', 'markdown_write']}
        self.proposal = {
            'schema_version': 4, 'digest_algorithm': 'sha256-json-v4', 'execution_mode': 'direct',
            'workspace_id': str(uuid.uuid4()), 'client_id': self.client['client_id'],
            'proposal_id': str(uuid.uuid4()), 'version': 1, 'request_id': self.request['request_id'],
            'source_note': '',
            'request_hash': direct_request_hash(self.request), 'kind': 'issue', 'operation': 'create',
            'target_id': None, 'base_revision': None, 'normalized_content': content, 'base_content': {},
            'access_target': {'type': 'issue', 'project_id': 'P', 'category': None},
            'authorization_revision': authorization_revision(self.client),
            'dependencies': {'owner': {'id': 'P', 'exists': True}, 'references': []},
            'execution_plan': plan, 'plan_digest': fingerprint(plan),
        }
        self.accepted_at = '2026-11-18T00:00:00+00:00'

    def test_only_existing_sixteen_pairs_default_direct_other_business_remains_review(self):
        self.assertEqual(len(DIRECT_OPERATIONS), 16)
        for kind, operation in DIRECT_OPERATIONS:
            self.assertEqual(execution_mode(kind, operation), 'direct')
            self.assertEqual(execution_mode(kind, operation, 'review'), 'review')
        for kind, operation in REVIEW_OPERATIONS:
            self.assertEqual(execution_mode(kind, operation), 'review')
            with self.assertRaises(ValueError):
                execution_mode(kind, operation, 'direct')
        for kind, operation in (('attachment', 'update'), ('project', 'update'), ('idea', 'create'), ('file', 'create')):
            with self.assertRaises(ValueError):
                execution_mode(kind, operation)
        for invalid in (None, [], {}, 0, False, 1.5):
            for kind, operation in ((invalid, 'create'), ('issue', invalid)):
                with self.subTest(kind=kind, operation=operation), self.assertRaises(ValueError):
                    execution_mode(kind, operation)
        for invalid in ([], {}, 0, False, 1.5):
            with self.subTest(requested=invalid), self.assertRaises(ValueError):
                execution_mode('issue', 'create', invalid)

    def test_effective_mode_hash_does_not_confuse_changed_intent_with_old_receipt(self):
        original = copy.deepcopy(self.request)
        self.assertEqual(direct_request_hash(original), direct_request_hash({**original, 'execution_mode': 'direct'}))
        for change in ({'base_revision': 'a' * 64}, {'content': {**original['content'], 'body': '替换'}},
                       {'confirmation_mode': 'local_web'}, {'source_note': '另一来源'}):
            self.assertNotEqual(direct_request_hash(original), direct_request_hash({**original, **change}))
        with self.assertRaises(ValueError):
            direct_request_hash({**original, 'execution_mode': 'review'})
        for key in ('approval', 'user_confirmed', 'preview_ticket', 'receipt', 'client_id'):
            with self.assertRaises(ValueError):
                direct_request_hash({**original, key: 'caller-controlled'})
        self.assertEqual(original, self.request)

    def test_service_acceptance_preserves_content_and_legacy_minimum_without_fake_review(self):
        original_client = copy.deepcopy(self.client)
        original = copy.deepcopy(self.proposal)
        accepted = bind_acceptance(self.proposal, self.client, self.accepted_at)
        validate_acceptance(self.proposal, accepted)
        self.assertEqual(accepted['evidence_kind'], 'service_acceptance')
        self.assertEqual(accepted['actor']['client_version'], client_version(self.client))
        self.assertEqual(self.client, original_client)
        self.assertEqual(self.proposal, original)
        snapshot = audit_snapshot(self.proposal)
        snapshot['normalized_content']['body'] = 'caller mutation'
        self.assertEqual(self.proposal['normalized_content']['body'], '  原值\n第二行  ')
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'evidence.json'
            atomic_write_json(path, {'proposal': self.proposal, 'acceptance': accepted})
            reopened = json.loads(path.read_text(encoding='utf-8'))
            validate_acceptance(reopened['proposal'], reopened['acceptance'])
            self.assertEqual(reopened['proposal']['normalized_content'], original['normalized_content'])
        self.assertNotIn('user_confirmed', json.dumps(accepted))
        self.assertNotIn('preview', json.dumps(accepted))

    def test_identity_dependency_plan_base_and_option_tampering_breaks_binding(self):
        accepted = bind_acceptance(self.proposal, self.client, self.accepted_at)
        changes = [
            lambda p: p.update(proposal_id=str(uuid.uuid4())),
            lambda p: p.update(workspace_id=str(uuid.uuid4())),
            lambda p: p.update(version=2),
            lambda p: p.update(request_hash='a' * 64),
            lambda p: p.update(source_note='替换来源说明'),
            lambda p: p['dependencies']['references'].append({'id': 'OTHER'}),
            lambda p: p['base_content'].update(body='external bytes'),
            lambda p: p['authorization_revision'].update(management_revision=2),
            lambda p: p.update(requested_confirmation_mode='local_web'),
            lambda p: p['execution_plan']['steps'].append('shell'),
            lambda p: p['normalized_content'].update(body='changed'),
        ]
        for change in changes:
            value = copy.deepcopy(self.proposal); change(value)
            with self.assertRaises(ValueError):
                validate_acceptance(value, accepted)
        for value in ({**accepted, 'schema_version': 2}, {**accepted, 'policy_id': 'future'},
                      {**accepted, 'actor': {**accepted['actor'], 'user_confirmed': True}},
                      {**accepted, 'approval': None}, {**accepted, 'accepted_at': '2026-11-18T00:00:00'},
                      {**accepted, 'accepted_at': '2026-11-18T00:00:01+00:00'}):
            with self.assertRaises(ValueError):
                validate_acceptance(self.proposal, value)

    def test_no_fake_facts_unknown_handler_nonfinite_or_unversioned_update(self):
        for key in ('preview_digest', 'previewed_version', 'approval', 'confirmation', 'user_confirmed', 'preview_ticket'):
            with self.assertRaises(ValueError):
                audit_snapshot({**self.proposal, key: None})
        for change in ({'schema_version': True}, {'schema_version': 5}, {'version': True},
                       {'operation': 'update'}, {'kind': 'category'}, {'digest_algorithm': 'future'}):
            with self.assertRaises(ValueError):
                audit_snapshot({**self.proposal, **change})
        value = copy.deepcopy(self.proposal)
        value['dependencies']['bad'] = float('nan')
        with self.assertRaises(ValueError):
            audit_snapshot(value)
        for kind, handler in HANDLERS.items():
            value = copy.deepcopy(self.proposal)
            value['kind'] = kind
            if kind == 'concept_map':
                value.update(identity={}, source_target=None, graph_warnings=[])
            if kind == 'project':
                value['project_sort_details'] = {}
            value['execution_plan']['handler'] = handler
            value['plan_digest'] = fingerprint(value['execution_plan'])
            audit_snapshot(value)
        for change in ({'enabled': False}, {'scopes': ['read']}, {'management_revision': 2}, {'client_id': str(uuid.uuid4())}):
            with self.assertRaises(ValueError):
                bind_acceptance(self.proposal, {**self.client, **change}, self.accepted_at)


class DirectLegacyFenceTests(AgentFixture, unittest.TestCase):
    def test_future_schema_stops_store_before_recovery_or_business_write(self):
        original = self.service.prepare_proposal(self.client, self.spec())
        path = self.store.proposals / (original['proposal_id'] + '.json')
        value = json.loads(path.read_text(encoding='utf-8'))
        value.update(schema_version=5, execution_mode='direct')
        atomic_write_json(path, value)
        def evidence():
            return {p.relative_to(self.repo.root).as_posix(): p.read_bytes() for p in self.repo.root.rglob('*')
                    if p.is_file() and p.name != '.workbench-service.lock'}
        before = evidence()
        self.assertTrue(self.store.recover()['blocked'])
        self.assertEqual(evidence(), before)
        self.assertEqual(self.repo.list_records(), [])

    def test_contract_import_does_not_commit_old_pending_or_change_defaults_yet(self):
        original = self.service.prepare_proposal(self.client, self.spec())
        persisted = self.store._load(original['proposal_id'], expire=False)
        self.assertEqual(persisted['schema_version'], 3)
        self.assertEqual(persisted['state'], 'draft')
        self.assertEqual(self.repo.list_records(), [])
        self.assertIsNone(persisted['previewed_version'])


if __name__ == '__main__':
    unittest.main()
