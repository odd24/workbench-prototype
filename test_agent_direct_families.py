"""AG-144 C: versioned graph, project and attachment paths reuse domain writers."""
import copy
import json
import subprocess
import sys
import unittest
import uuid
from unittest.mock import patch

import test_agent_concept_maps as graphs
import test_agent_project_creation as projects
import test_agent_attachments as attachments
from workbench.agent_security import AgentError, read_json
from workbench.agent_attachment_execution import AttachmentExecution
from workbench.agent_project_access import ProjectAccessManagement
from workbench.agent_management import client_version
from workbench.persistence import atomic_write_json


class DirectFamilyTests(unittest.TestCase):
    def fixture(self, family):
        x = {'graph': graphs.GraphProposalTests, 'project': projects.ProjectCreationTests,
             'attachment': attachments.AttachmentTests}[family]()
        x.setUp()
        self.addCleanup(x.tearDown)
        return x

    def manifest(self, x, proposal):
        path = x.store.operations / f"{proposal['proposal_id']}-{proposal['version']}" / 'manifest.json'
        return path, read_json(path)

    def interrupt(self, x, request, stage):
        def fault(value):
            if value == stage:
                raise OSError('injected durable family interruption')
        with patch.object(x.store, 'checkpoint', side_effect=fault), self.assertRaises(AgentError):
            x.service.write_direct(x.client, request)
        return next(x.store._load(p.stem, expire=False) for p in x.store.proposals.glob('*.json')
                    if read_json(p)['request_id'] == request['request_id'])

    def attachment_request(self, x, owner_kind='project', owner_id=None):
        owner_id = owner_id or x.project['id']
        data = b'direct attachment bytes\n'
        x.policy_id = x.policy(owner_kind=owner_kind, owner_id=owner_id, attachment_write=True,
                               minimum_confirmation_mode='local_web')
        upload_id, _ = x.receive(x.spec(data, owner_kind=owner_kind, owner_id=owner_id), data)
        x.uploads.complete(upload_id, x.permit)
        target = x.attachments.target(x.client, owner_kind, owner_id)
        return {'request_id': uuid.uuid4().hex, 'kind': 'attachment', 'operation': 'create', 'target_id': owner_id,
                'base_revision': target['revision'], 'content': {'owner_kind': owner_kind, 'owner_id': owner_id,
                'upload_id': upload_id, 'display_name': '直接附件.txt', 'category': '允许' if owner_kind == 'document' else '',
                'insert_link': owner_kind != 'project'}}

    def test_graph_create_update_full_bytes_and_original_history(self):
        x = self.fixture('graph')
        request = x.graph_spec(confirmation_mode='local_web')
        before_client = copy.deepcopy(x.client)
        result = x.service.write_direct(x.client, request)
        self.assertEqual(result['state'], 'committed')
        self.assertEqual(result['execution_plan']['handler'], 'concept_map@2')
        original, path = x.repo.get_concept_map(result['target_id'])
        raw = path.read_bytes()
        changed = {**request['content']['graph'], 'title': '直接更新'}
        request = {**request, 'request_id': uuid.uuid4().hex, 'operation': 'update', 'target_id': original['id'],
                   'base_revision': original['revision'], 'content': {'graph': changed}}
        result = x.service.write_direct(x.client, request)
        _, manifest = self.manifest(x, result)
        self.assertEqual(x.store._history_path(manifest).read_bytes(), raw)
        x.reload()
        self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])
        self.assertEqual(x.repo.get_concept_map(original['id'])[0]['title'], '直接更新')
        self.assertEqual(x.security.clients()[x.client['client_id']], before_client)

    def test_graph_interruption_history_and_receipt_boundaries(self):
        for stage in ('direct_manifest', 'direct_committing', 'history', 'history_logged', 'target', 'receipt', 'proposal'):
            with self.subTest(stage=stage):
                x = self.fixture('graph')
                created = x.service.write_direct(x.client, x.graph_spec())
                graph = x.repo.get_concept_map(created['target_id'])[0]
                request = x.graph_spec(operation='update', target_id=graph['id'], base_revision=graph['revision'])
                request['content']['graph']['title'] = '恢复固定计划'
                proposal = self.interrupt(x, request, stage)
                x.reload()
                self.assertFalse(x.store.blocked)
                result = x.service.get_proposal(x.client, proposal['proposal_id'])
                self.assertEqual(result['state'], 'committed')
                self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])
                self.assertEqual(len(list((x.repo.history_dir / graph['id']).glob('*.json'))), 1)

    def test_identical_graph_bytes_still_follow_authorization_and_history(self):
        x = self.fixture('graph')
        request = x.graph_spec()
        created = x.service.prepare_proposal(x.client, request)
        graph, path = x.repo.get_concept_map(created['target_id'])
        before = path.read_bytes()
        request.update(request_id=uuid.uuid4().hex, operation='update', target_id=graph['id'], base_revision=graph['revision'])
        with patch('workbench.markdown_io.now_iso', return_value=graph['updated']):
            result = x.service.prepare_proposal(x.client, request)
        _, manifest = self.manifest(x, result)
        self.assertEqual(manifest['before_digest'], manifest['after_digest'])
        self.assertEqual(x.store._history_path(manifest).read_bytes(), before)
        self.assertEqual(result['state'], 'committed')

    def test_project_create_keeps_access_separate_and_new_record_is_durable(self):
        x = self.fixture('project')
        x.approve_grant()
        before_client = copy.deepcopy(x.client)
        request = x.spec_project()
        result = x.service.write_direct(x.client, request)
        self.assertEqual(result['state'], 'committed')
        self.assertEqual(result['execution_plan']['handler'], 'project_create@2')
        self.assertEqual(x.service.projects(x.client, {})['items'], [])
        self.assertEqual(x.security.clients()[x.client['client_id']], before_client)
        access = ProjectAccessManagement(x.runtime)
        preview = access.preview(result['proposal_id'])
        self.assertIn('preview_id', preview)
        x.reload()
        self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])
        self.assertTrue((x.repo.projects_dir / result['target_id'] / 'README.md').exists())

    def test_project_publication_and_sort_recovery_stays_on_original_directory(self):
        for stage in ('manifest', 'committing', 'project_stage_logged',
                      'project_published', 'project_sort_written', 'project_sort_logged', 'receipt', 'proposal'):
            with self.subTest(stage=stage):
                x = self.fixture('project')
                x.approve_grant()
                request = x.spec_project()
                proposal = self.interrupt(x, request, stage)
                x.reload()
                result = x.service.get_proposal(x.client, proposal['proposal_id'])
                self.assertEqual(result['state'], 'committed', x.store.recovery_report())
                self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])

    def test_project_publication_in_progress_without_target_is_not_reissued(self):
        x = self.fixture('project')
        x.approve_grant()
        request = x.spec_project()
        proposal = self.interrupt(x, request, 'project_publish_applying')
        x.reload()
        self.assertTrue(x.store.blocked)
        self.assertFalse((x.repo.projects_dir / proposal['target_id']).exists())
        with self.assertRaises(AgentError):
            x.service.write_direct(x.client, request)

    def test_attachment_three_owners_copy_outside_lock_and_consumption(self):
        for owner_kind in ('project', 'issue', 'document'):
            with self.subTest(owner_kind=owner_kind):
                x = self.fixture('attachment')
                owner = x.project if owner_kind == 'project' else x.repo.create_record({'type':'issue', 'project_id':x.project['id'], 'title':'owner', 'body':'原正文'}) if owner_kind == 'issue' else x.repo.create_document({'title':'owner', 'category':'允许', 'body':'原正文'})
                request = self.attachment_request(x, owner_kind, owner['id'])
                original = AttachmentExecution.copy
                def checked(execution, *args):
                    self.assertFalse(x.repo.write_lock._is_owned())
                    return original(execution, *args)
                with patch.object(AttachmentExecution, 'copy', checked):
                    result = x.service.write_direct(x.client, request)
                self.assertEqual(result['state'], 'committed')
                self.assertEqual(result['execution_plan']['handler'], 'attachment@2')
                value = x.uploads.load(request['content']['upload_id'])
                self.assertEqual(value['state'], 'consumed')
                self.assertEqual(value['consumption']['operation_id'], result['receipt']['consumption_id'])
                _, manifest = self.manifest(x, result)
                self.assertEqual((x.repo.root / manifest['binary_relative']).read_bytes(), b'direct attachment bytes\n')
                x.reload()
                self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])

    def test_attachment_accepted_copy_publish_metadata_consume_and_receipt_recovery(self):
        for stage in ('attachment_manifest', 'attachment_committing', 'attachment_copy_fsynced',
                      'attachment_copy_evidence_logged', 'attachment_binary', 'attachment_history',
                      'attachment_target', 'attachment_consumed', 'receipt', 'proposal'):
            with self.subTest(stage=stage):
                x = self.fixture('attachment')
                owner = x.repo.create_document({'title':'owner', 'category':'允许', 'body':'原正文'})
                request = self.attachment_request(x, 'document', owner['id'])
                proposal = self.interrupt(x, request, stage)
                x.reload()
                result = x.service.get_proposal(x.client, proposal['proposal_id'])
                self.assertEqual(result['state'], 'committed', x.store.recovery_report())
                self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])

    def test_family_unknown_execution_stops_before_any_recovery_write(self):
        for family in ('graph', 'project', 'attachment'):
            with self.subTest(family=family):
                x = self.fixture(family)
                if family == 'project':
                    x.approve_grant()
                request = x.graph_spec() if family == 'graph' else x.spec_project() if family == 'project' else self.attachment_request(x)
                stage = 'direct_manifest' if family == 'graph' else 'manifest' if family == 'project' else 'attachment_manifest'
                proposal = self.interrupt(x, request, stage)
                path, manifest = self.manifest(x, proposal)
                manifest['execution_schema_version'] = 100
                atomic_write_json(path, manifest)
                before = {p:p.read_bytes() for p in x.repo.root.rglob('*') if p.is_file()}
                self.assertTrue(x.store.recover()['blocked'])
                self.assertEqual({p:p.read_bytes() for p in x.repo.root.rglob('*') if p.is_file()}, before)

    def test_family_before_publication_rechecks_current_authorization(self):
        for family in ('graph', 'project', 'attachment'):
            with self.subTest(family=family):
                x = self.fixture(family)
                if family == 'project':
                    x.approve_grant()
                request = x.graph_spec() if family == 'graph' else x.spec_project() if family == 'project' else self.attachment_request(x)
                stage = 'direct_manifest' if family == 'graph' else 'manifest' if family == 'project' else 'attachment_manifest'
                proposal = self.interrupt(x, request, stage)
                params = {key:x.client[key] for key in ('name', 'scopes', 'project_ids', 'categories', 'kinds')}
                x.security.manager().run('edit', {**params, 'scopes':['read']}, x.client['client_id'], client_version(x.client))
                x.client = x.security.clients()[x.client['client_id']]
                x.reload()
                if family == 'attachment':
                    x.service.get_proposal(x.client, proposal['proposal_id'])
                self.assertTrue(x.store.blocked)
                self.assertFalse((x.store.receipts / (proposal['proposal_id'] + '.json')).exists())

    def test_attachment_record_to_accept_cancellation_or_unknown_state_stops_publication(self):
        for change in ('cancel', 'unknown'):
            with self.subTest(change=change):
                x = self.fixture('attachment')
                request = self.attachment_request(x)
                original = AttachmentExecution.accept
                def changed(execution, proposal, *args, **kwargs):
                    if change == 'cancel':
                        x.store.cancel(x.store._load(proposal['proposal_id']), proposal['version'])
                    else:
                        bad = copy.deepcopy(proposal)
                        bad.update(proposal_id=str(uuid.uuid4()), schema_version=999)
                        x.store._save(bad)
                    return original(execution, proposal, *args, **kwargs)
                with patch.object(AttachmentExecution, 'accept', changed), self.assertRaises(AgentError):
                    x.service.write_direct(x.client, request)
                self.assertFalse(any(x.store.operations.glob('*/manifest.json')))
                self.assertFalse(any((x.repo.projects_dir / x.project['id'] / 'assets' / 'library').glob('*.txt')))
                self.assertEqual(x.uploads.load(request['content']['upload_id'])['state'], 'ready')

    def test_published_families_complete_only_original_receipts_after_revocation(self):
        for family in ('graph', 'project', 'attachment'):
            with self.subTest(family=family):
                x = self.fixture(family)
                if family == 'project':
                    x.approve_grant()
                request = x.graph_spec() if family == 'graph' else x.spec_project() if family == 'project' else self.attachment_request(x)
                stage = 'target' if family == 'graph' else 'project_published' if family == 'project' else 'attachment_target'
                proposal = self.interrupt(x, request, stage)
                _, manifest = self.manifest(x, proposal)
                original = manifest['receipt']
                params = {key:x.client[key] for key in ('name', 'scopes', 'project_ids', 'categories', 'kinds')}
                x.security.manager().run('edit', {**params, 'scopes':['read']}, x.client['client_id'], client_version(x.client))
                x.client = x.security.clients()[x.client['client_id']]
                x.reload()
                result = x.service.get_proposal(x.client, proposal['proposal_id'])
                self.assertEqual(result['state'], 'committed', x.store.recovery_report())
                self.assertEqual(result['receipt'], original)

    def test_real_process_exit_after_each_family_publication(self):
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
        for family in ('graph', 'project', 'attachment'):
            with self.subTest(family=family):
                x = self.fixture(family)
                if family == 'project':
                    x.approve_grant()
                request = x.graph_spec() if family == 'graph' else x.spec_project() if family == 'project' else self.attachment_request(x)
                stage = 'target' if family == 'graph' else 'project_published' if family == 'project' else 'attachment_target'
                path = x.base / 'direct-request.json'
                path.write_text(json.dumps(request), encoding='utf-8')
                child = subprocess.run([sys.executable, '-c', script, str(x.repo.root), str(x.base / 'credentials'),
                                        str(path), stage], capture_output=True, timeout=20)
                self.assertEqual(child.returncode, 79, child.stderr)
                proposal = next(x.store._load(p.stem, expire=False) for p in x.store.proposals.glob('*.json')
                                if read_json(p)['request_id'] == request['request_id'])
                x.reload()
                result = x.service.get_proposal(x.client, proposal['proposal_id'])
                self.assertEqual(result['state'], 'committed', x.store.recovery_report())
                self.assertEqual(x.service.write_direct(x.client, request)['receipt'], result['receipt'])


if __name__ == '__main__':
    unittest.main()
