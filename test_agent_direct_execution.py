"""AG-144 B: durable direct Markdown acceptance and conservative recovery."""
import copy
import json
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import test_agent_execution
from test_agent_support import AgentFixture
from workbench.agent_management import client_version
from workbench.agent_security import AgentError, read_json
from workbench.persistence import atomic_write_json
from workbench.agent_runtime import AgentRuntime
from workbench.agent_proposal_management import ProposalManagement


class DirectExecutionTests(AgentFixture, unittest.TestCase):
    candidate = test_agent_execution.ExecutionTests.candidate

    def setUp(self):
        super().setUp()
        params = {key: self.client[key] for key in ('name', 'scopes', 'project_ids', 'categories')}
        self.security.manager().run('edit', {**params, 'kinds': ['issue', 'document', 'todo', 'info'],
            'minimum_confirmation_mode': 'local_web'}, self.client['client_id'], client_version(self.client))
        self.client = self.security.clients()[self.client['client_id']]

    def direct(self, request):
        return self.service.write_direct(self.client, request)

    def manifest(self, proposal):
        path = self.store.operations / f"{proposal['proposal_id']}-{proposal['version']}" / 'manifest.json'
        return path, read_json(path)

    def interrupt(self, request, stage):
        def fault(value):
            if value == stage:
                raise OSError('injected interruption')
        with patch.object(self.store, 'checkpoint', side_effect=fault), self.assertRaises((AgentError, OSError)):
            self.direct(request)
        proposals = [self.store._load(p.stem, expire=False) for p in self.store.proposals.glob('*.json')]
        return next(p for p in proposals if p['request_id'] == request['request_id'])

    def test_twelve_operations_persist_original_receipt_without_preview(self):
        for kind in ('issue', 'todo', 'info', 'document'):
            target = None
            for operation in ('create', 'append', 'update'):
                request = self.candidate(kind, operation, target)
                proposal = self.direct(request)
                self.assertEqual(proposal['state'], 'committed')
                self.assertEqual(proposal['review_state'], 'not_requested')
                stored = self.store._load(proposal['proposal_id'], expire=False)
                for key in ('preview_digest', 'previewed_version', 'approval', 'confirmation'):
                    self.assertNotIn(key, stored)
                self.assertEqual(stored['acceptance']['evidence_kind'], 'service_acceptance')
                self.assertEqual(self.direct(request)['receipt'], proposal['receipt'])
                self.assertEqual(self.direct({**request, 'execution_mode': 'direct'})['receipt'], proposal['receipt'])
                self.reload()
                target = self.service.get_item(self.client, kind, proposal['receipt']['item_id'])
                self.assertEqual(target['revision'], proposal['receipt']['revision'])
                self.assertEqual(self.manifest(proposal)[1]['step_states'], ['completed', 'completed'])
        self.assertEqual(self.security.clients()[self.client['client_id']], self.client)

    def test_idempotency_binds_content_revision_mode_and_legacy_pending(self):
        request = self.candidate()
        legacy = self.service._prepare_review_proposal(self.client, request)
        response = self.direct(request)
        self.assertEqual(response['proposal_id'], legacy['proposal_id'])
        self.assertTrue(response['legacy_review'])
        self.assertEqual(response['state'], 'draft')
        self.assertEqual(self.repo.list_records(), [])
        with self.assertRaises(AgentError):
            self.direct({**request, 'execution_mode': 'direct'})
        request = self.candidate()
        self.direct(request)
        for change in ({'content': {**request['content'], 'body': 'changed'}}, {'source_note': 'changed'},
                       {'confirmation_mode': 'local_web'}, {'base_revision': 'a' * 64}, {'execution_mode': 'review'}):
            with self.assertRaises(AgentError):
                self.direct({**request, **change})

    def test_record_only_query_does_not_execute_and_retry_checks_current_version(self):
        request = self.candidate()
        recorded = self.interrupt(request, 'direct_record')
        self.reload()
        self.assertEqual(self.service.get_proposal(self.client, recorded['proposal_id'])['state'], 'recorded')
        runtime = AgentRuntime(self.repo, base=self.base / 'credentials')
        self.repo.agent_runtime = runtime
        management = ProposalManagement(runtime)
        before = {p: p.read_bytes() for p in self.store.root.rglob('*') if p.is_file()}
        self.assertEqual(management.list({'state': 'recorded'})['items'][0]['proposal_id'], recorded['proposal_id'])
        self.assertEqual(management.preview(recorded['proposal_id'])['execution_record']['state'], 'recorded')
        self.assertFalse(runtime.preview_tickets)
        self.assertEqual({p: p.read_bytes() for p in self.store.root.rglob('*') if p.is_file()}, before)
        self.assertEqual(self.repo.list_records(), [])
        self.assertEqual(self.direct(request)['state'], 'committed')

    def test_each_durable_checkpoint_recovers_only_original_receipt(self):
        for stage in ('direct_prepared', 'direct_manifest', 'direct_committing', 'history', 'history_logged',
                      'target', 'target_logged', 'receipt', 'proposal'):
            with self.subTest(stage=stage):
                target = self.service.get_item(self.client, 'issue', self.direct(self.candidate())['receipt']['item_id'])
                request = self.candidate('issue', 'update', target)
                recorded = self.interrupt(request, stage)
                self.reload()
                result = self.direct(request) if stage == 'direct_prepared' else self.service.get_proposal(self.client, recorded['proposal_id'])
                self.assertEqual(result['state'], 'committed')
                self.assertEqual(self.direct(request)['receipt'], result['receipt'])
                self.assertEqual(len(list((self.repo.history_dir / target['id']).glob('*.md'))), 1)

    def test_missing_create_after_applying_is_never_recreated(self):
        request = self.candidate()
        proposal = self.interrupt(request, 'direct_applying')
        self.reload()
        self.assertTrue(self.store.blocked)
        self.assertEqual(self.repo.list_records(), [])
        with self.assertRaises(AgentError):
            self.direct(request)

    def test_recovery_finish_exception_preserves_committed_original_receipt(self):
        for failure in ('checkpoint', 'manifest_write'):
            with self.subTest(failure=failure):
                self.tearDown(); self.setUp()
                request = self.candidate()
                proposal = self.interrupt(request, 'direct_manifest')
                def fault(stage):
                    if stage == 'proposal':
                        raise OSError('journal finish interrupted')
                def write(path, value):
                    if path.name == 'manifest.json' and value.get('state') == 'committed':
                        raise OSError('final manifest write failed')
                    return atomic_write_json(path, value)
                context = patch.object(self.store, 'checkpoint', side_effect=fault) if failure == 'checkpoint' else patch(
                    'workbench.agent_proposals.atomic_write_json', side_effect=write)
                with context:
                    self.assertTrue(self.store.recover()['blocked'])
                committed = self.store._load(proposal['proposal_id'], expire=False)
                self.assertEqual(committed['state'], 'committed')
                original = committed['receipt']
                self.reload()
                self.assertFalse(self.store.blocked)
                self.assertEqual(self.direct(request)['receipt'], original)
                self.assertEqual(len(self.repo.list_records()), 1)

    def test_after_bytes_allow_receipt_completion_after_permission_change(self):
        request = self.candidate()
        proposal = self.interrupt(request, 'target')
        params = {key: self.client[key] for key in ('name', 'scopes', 'project_ids', 'categories', 'kinds')}
        self.security.manager().run('edit', {**params, 'scopes': ['read']}, self.client['client_id'], client_version(self.client))
        self.client = self.security.clients()[self.client['client_id']]
        self.reload()
        result = self.service.get_proposal(self.client, proposal['proposal_id'])
        self.assertEqual(result['state'], 'committed')

    def test_before_publication_rechecks_permission_even_after_history(self):
        target = self.service.get_item(self.client, 'issue', self.direct(self.candidate())['receipt']['item_id'])
        request = self.candidate('issue', 'update', target)
        self.interrupt(request, 'history')
        params = {key: self.client[key] for key in ('name', 'scopes', 'project_ids', 'categories', 'kinds')}
        self.security.manager().run('edit', {**params, 'scopes': ['read']}, self.client['client_id'], client_version(self.client))
        self.reload()
        self.assertTrue(self.store.blocked)
        self.assertEqual(self.service.get_item(self.client, 'issue', target['id'])['revision'], target['revision'])

    def test_cas_missing_target_and_denied_kind_leave_disk_unchanged(self):
        target = self.service.get_item(self.client, 'issue', self.direct(self.candidate())['receipt']['item_id'])
        request = self.candidate('issue', 'update', target)
        recorded = self.interrupt(request, 'direct_record')
        self.repo.update_record(target['id'], {'body': '外部修改'})
        current = self.service.get_item(self.client, 'issue', target['id'])
        with self.assertRaises(AgentError):
            self.direct(request)
        self.assertEqual(self.service.get_item(self.client, 'issue', target['id']), current)
        self.assertFalse((self.store.operations / f"{recorded['proposal_id']}-1" / 'manifest.json').exists())
        before = len(list(self.store.proposals.glob('*.json')))
        for invalid in ({**self.candidate('issue', 'update', target), 'target_id': 'ISSUE-999999'},
                        self.candidate('idea')):
            with self.assertRaises(AgentError):
                self.direct(invalid)
        self.assertEqual(len(list(self.store.proposals.glob('*.json'))), before)

    def test_unknown_execution_or_modified_acceptance_is_zero_write(self):
        proposal = self.interrupt(self.candidate(), 'direct_manifest')
        path, manifest = self.manifest(proposal)
        manifest['execution_schema_version'] = 999
        atomic_write_json(path, manifest)
        before = {p: p.read_bytes() for p in self.repo.root.rglob('*') if p.is_file()}
        self.assertTrue(self.store.recover()['blocked'])
        self.assertEqual({p: p.read_bytes() for p in self.repo.root.rglob('*') if p.is_file()}, before)

    def test_new_markdown_write_uses_one_preflight_and_rechecks_disk_next_request(self):
        original = self.direct(self.candidate())
        with patch.object(self.store, '_preflight', wraps=self.store._preflight) as preflight:
            self.assertEqual(self.direct(self.candidate())['state'], 'committed')
            self.assertEqual(preflight.call_count, 1)
        path, manifest = self.manifest(original)
        manifest['execution_schema_version'] = 999
        atomic_write_json(path, manifest)
        before = {p: p.read_bytes() for p in self.repo.root.rglob('*') if p.is_file()}
        with self.assertRaises(AgentError):
            self.direct(self.candidate())
        self.assertEqual({p: p.read_bytes() for p in self.repo.root.rglob('*') if p.is_file()}, before)

    def test_published_without_history_or_third_party_content_stays_untouched(self):
        for case in ('history_missing', 'third_party'):
            with self.subTest(case=case):
                self.tearDown(); self.setUp()
                target = self.service.get_item(self.client, 'issue', self.direct(self.candidate())['receipt']['item_id'])
                proposal = self.interrupt(self.candidate('issue', 'update', target), 'target')
                _, manifest = self.manifest(proposal)
                path = self.store._target(manifest)
                if case == 'history_missing':
                    self.store._history_path(manifest).unlink()
                else:
                    path.write_text('third party', encoding='utf-8')
                before = path.read_bytes()
                self.reload()
                self.assertTrue(self.store.blocked)
                self.assertEqual(path.read_bytes(), before)
                self.assertFalse((self.store.receipts / (proposal['proposal_id'] + '.json')).exists())

    def test_real_process_exit_at_each_durable_stage(self):
        script = '''
import os, sys, json
from pathlib import Path
from server import Repository
from workbench.agent_security import AgentSecurity
from workbench.agent_service import AgentService
repo=Repository(Path(sys.argv[1])); security=AgentSecurity(repo.root,Path(sys.argv[2])); service=AgentService(repo,security)
request=json.loads(Path(sys.argv[3]).read_text(encoding='utf-8'))
def fault(stage):
 if stage==sys.argv[4]: os._exit(79)
service.store.checkpoint=fault
service.write_direct(next(iter(security.clients().values())),request)
'''
        for stage in ('direct_record', 'direct_prepared', 'direct_manifest', 'direct_committing', 'direct_applying',
                      'history', 'history_logged', 'target', 'target_logged', 'receipt', 'proposal'):
            with self.subTest(stage=stage):
                self.tearDown(); self.setUp()
                target = self.service.get_item(self.client, 'issue', self.direct(self.candidate())['receipt']['item_id'])
                request = self.candidate('issue', 'update', target)
                path = self.base / 'request.json'
                path.write_text(json.dumps(request), encoding='utf-8')
                result = subprocess.run([sys.executable, '-c', script, str(self.repo.root), str(self.base / 'credentials'),
                                         str(path), stage], capture_output=True, timeout=20)
                self.assertEqual(result.returncode, 79, result.stderr)
                self.reload()
                proposal = self.direct(request)
                self.assertEqual(proposal['state'], 'committed', self.store.recovery_report())
                self.assertEqual(len(list((self.repo.history_dir / target['id']).glob('*.md'))), 1)

    def test_same_request_concurrency_and_full_audit_retention(self):
        request = self.candidate()
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.direct(request), range(4)))
        self.assertEqual(len({p['proposal_id'] for p in results}), 1)
        proposal = self.store._load(results[0]['proposal_id'])
        before = copy.deepcopy(proposal)
        self.store.cleanup()
        self.assertEqual(self.store._load(proposal['proposal_id']), before)
        for method in (lambda: self.service.preview_proposal(self.client, proposal['proposal_id']),
                       lambda: self.service.revise_proposal(self.client, proposal['proposal_id'], {}),
                       lambda: self.service.commit_proposal(self.client, proposal['proposal_id'], {})):
            with self.assertRaises(AgentError) as error:
                method()
            self.assertEqual(error.exception.code, 'direct_record')


if __name__ == '__main__':
    unittest.main()
