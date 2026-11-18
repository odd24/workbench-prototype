"""Normal default service, HTTP and MCP calls; no review fixture interception."""
import json
import unittest
import uuid
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import test_agent_direct_execution as markdown
import test_agent_direct_families as families
import test_agent_category_changes as categories
import test_agent_workflow_changes as workflows
import test_agent_deletions as deletions
import test_agent_api as http
import test_mcp_stdio as mcp
from workbench.agent_security import AgentError
from workbench.agent_direct_contract import DIRECT_OPERATIONS
from workbench.agent_tools import TOOLS


class DirectEntryTests(unittest.TestCase):
    fixture = families.DirectFamilyTests.fixture
    attachment_request = families.DirectFamilyTests.attachment_request

    def resource(self, cls):
        x = cls()
        x.setUp()
        self.addCleanup(x.tearDown)
        return x

    def test_normal_prepare_defaults_cover_all_sixteen_operations(self):
        x = self.resource(markdown.DirectExecutionTests)
        capability = x.service.capabilities(x.client)
        self.assertEqual(capability['project_creation']['confirmation_mode'], 'local_web')
        self.assertEqual(capability['project_creation']['confirmation_applies_to'], 'review_and_legacy')
        self.assertEqual(capability['project_creation']['default_execution_mode'], 'direct')
        covered = set()
        for kind in ('issue', 'todo', 'info', 'document'):
            target = None
            for operation in ('create', 'append', 'update'):
                result = x.service.prepare_proposal(x.client, x.candidate(kind, operation, target))
                self.assertEqual(result['state'], 'committed')
                self.assertEqual(result['receipt'], result['result'])
                self.assertNotIn('preview_digest', result)
                target = x.service.get_item(x.client, kind, result['receipt']['item_id'])
                covered.add((kind, operation))
        x = self.fixture('graph')
        request = x.graph_spec(confirmation_mode='local_web')
        created = x.service.prepare_proposal(x.client, request)
        original = x.repo.get_concept_map(created['target_id'])[0]
        updated = x.service.prepare_proposal(x.client, {**request, 'request_id':uuid.uuid4().hex,
            'operation':'update', 'target_id':original['id'], 'base_revision':original['revision']})
        self.assertEqual(updated['state'], 'committed')
        covered.update({('concept_map', 'create'), ('concept_map', 'update')})
        x = self.fixture('attachment')
        self.assertEqual(x.service.prepare_proposal(x.client, self.attachment_request(x))['state'], 'committed')
        covered.add(('attachment', 'create'))
        x = self.fixture('project')
        x.approve_grant()
        self.assertEqual(x.service.prepare_proposal(x.client, x.spec_project())['state'], 'committed')
        covered.add(('project', 'create'))
        self.assertEqual(covered, DIRECT_OPERATIONS)

    def test_explicit_review_and_legacy_request_are_never_auto_submitted(self):
        x = self.resource(markdown.DirectExecutionTests)
        request = x.candidate()
        review = x.service.prepare_proposal(x.client, {**request, 'execution_mode':'review'})
        self.assertEqual(review['state'], 'draft')
        self.assertEqual(review['confirmation_mode'], 'local_web')
        self.assertTrue(x.service.preview_proposal(x.client, review['proposal_id'])['preview_digest'])
        with self.assertRaises(AgentError):
            x.service.prepare_proposal(x.client, request)
        legacy_request = x.candidate()
        legacy = x.service._prepare_review_proposal(x.client, legacy_request)
        response = x.service.prepare_proposal(x.client, legacy_request)
        self.assertEqual(response['proposal_id'], legacy['proposal_id'])
        self.assertTrue(response['legacy_review'])
        self.assertEqual(response['state'], 'draft')
        self.assertEqual(x.repo.list_records(), [])

    def test_delete_category_workflow_normal_defaults_stay_local_review(self):
        x = self.resource(deletions.DeleteGrantTests)
        x.approve()
        item = x.service.get_item(x.client, 'issue', x.record['id'])
        delete = {'kind':'issue', 'operation':'delete', 'target_id':item['id'], 'base_revision':item['revision']}
        y = self.resource(categories.AgentCategoryTests)
        y.grant('rename')
        category = {'kind':'category', 'operation':'rename', 'content':{**y.selection, 'new_name':'继续预览'}}
        z = self.resource(workflows.AgentWorkflowTests)
        z.grant({'operation':'delete_status', 'template_id':'standard', 'record_type':'todo'})
        workflow = {'kind':'workflow', 'operation':'delete_status', 'content':z.selection}
        for fixture, payload in ((x, delete), (y, category), (z, workflow)):
            payload['request_id'] = uuid.uuid4().hex
            result = fixture.service.prepare_proposal(fixture.client, payload)
            self.assertEqual(result['state'], 'draft')
            self.assertEqual(result['confirmation_mode'], 'local_web')
            self.assertEqual(result['schema_version'], 3)
            with self.assertRaises(AgentError):
                fixture.service.prepare_proposal(fixture.client, {**payload, 'execution_mode':'direct'})

    def test_real_http_single_call_response_and_repeat_receipt_alias(self):
        x = self.resource(http.AgentAPITests)
        request = {'request_id':'default-http-direct', 'kind':'issue', 'operation':'create',
                   'content':{'project_id':x.project['id'], 'title':'正常入口', 'body':'直接写入'}}
        def send(payload):
            req = Request(f'http://127.0.0.1:{x.port}/api/agent/v1/proposals', data=json.dumps(payload).encode(),
                headers={'Authorization':'Bearer '+x.config['token'], 'X-Workbench-Workspace':x.config['workspace_id'],
                         'Content-Type':'application/json'}, method='POST')
            with urlopen(req, timeout=10) as response:
                return json.load(response)
        result = send(request)
        self.assertEqual(result['state'], 'committed')
        self.assertEqual(result['receipt'], result['result'])
        self.assertTrue(result['receipt']['web_url'].endswith(result['receipt']['web_path']))
        self.assertEqual(send(request)['receipt'], result['receipt'])
        self.assertEqual(x.repo.get_record(result['receipt']['item_id'])[0]['body'], '直接写入')

    def test_real_stdio_default_prepare_is_one_call_and_keeps_22_tools(self):
        x = self.resource(mcp.MCPBridgeTests)
        x.start_bridge()
        listed = x.rpc.call('tools/list')['tools']
        self.assertEqual(len(listed), 22)
        prepare = next(tool for tool in listed if tool['name'] == 'workbench_prepare_proposal')
        self.assertTrue(prepare['annotations']['destructiveHint'])
        self.assertFalse(prepare['annotations']['readOnlyHint'])
        request = {'request_id':'normal-stdio-direct', 'kind':'issue', 'operation':'create',
                   'content':{'project_id':x.project['id'], 'title':'单次协议', 'body':'完整原文'}}
        def call():
            return x.rpc.call('tools/call', {'name':'workbench_prepare_proposal', 'arguments':request})
        result = call()
        self.assertFalse(result['isError'], result)
        value = result['structuredContent']
        self.assertEqual(value['state'], 'committed')
        self.assertEqual(value['receipt'], value['result'])
        self.assertEqual(call()['structuredContent']['receipt'], value['receipt'])
        self.assertEqual(x.workbench.repository.get_record(value['receipt']['item_id'])[0]['body'], '完整原文')
        self.assertEqual(json.loads(result['content'][0]['text']), value)
        self.assertEqual(len(TOOLS), 22)

    def test_real_http_accepted_record_failure_returns_queryable_original_identity(self):
        x = self.resource(http.AgentAPITests)
        payload = {'request_id':'accepted-http-failure', 'kind':'issue', 'operation':'create',
                   'content':{'project_id':x.project['id'], 'title':'保留原记录'}}
        headers = {'Authorization':'Bearer '+x.config['token'], 'X-Workbench-Workspace':x.config['workspace_id'],
                   'Content-Type':'application/json'}
        origin = f'http://127.0.0.1:{x.port}/api/agent/v1/proposals'
        def fail(stage):
            if stage == 'direct_record':
                raise OSError('accepted record failure')
        with patch.object(x.repo.agent_service.store, 'checkpoint', side_effect=fail):
            with self.assertRaises(HTTPError) as failure:
                urlopen(Request(origin, data=json.dumps(payload).encode(), headers=headers, method='POST'), timeout=10)
            body = json.load(failure.exception)
            failure.exception.close()
        details = body['details']
        self.assertEqual(details['request_id'], payload['request_id'])
        self.assertEqual(details['state'], 'recorded')
        with urlopen(Request(origin+'/'+details['proposal_id'], headers=headers), timeout=10) as response:
            original = json.load(response)
        self.assertEqual(original['state'], 'recorded')
        self.assertIsNone(original['receipt'])
        with urlopen(Request(origin, data=json.dumps(payload).encode(), headers=headers, method='POST'), timeout=10) as response:
            committed = json.load(response)
        self.assertEqual(committed['proposal_id'], details['proposal_id'])
        self.assertEqual(committed['state'], 'committed')


if __name__ == '__main__':
    unittest.main()
