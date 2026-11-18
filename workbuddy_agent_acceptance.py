"""Explicit installed-WorkBuddy MCP connection probe, with no model turn.

This is deliberately a partial compatibility check, not the AG-121 write matrix.
The default relay forwards bytes unchanged and records protocol metadata only.
Explicit --protocol-faults injects fixed server requests and consumes only their
replies; it never generates client requests or substitutes a simulated client.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import uuid
from contextlib import contextmanager, nullcontext
from pathlib import Path

from acceptance_process import ClientJob
from codex_agent_acceptance import LocalWorkbench, RpcProcess
from workbench.agent_security import read_json
from workbench.agent_runtime import AgentRuntime
from workbench.agent_tools import TOOLS


ROOT = Path(__file__).resolve().parent
READONLY_PILOT_TOOLS = ('workbench_capabilities', 'workbench_list_file_grants',
                        'workbench_get_file_info', 'workbench_read_file')
GRAPH_PILOT_TOOLS = ('workbench_capabilities', 'workbench_list_concept_maps', 'workbench_prepare_proposal',
                     'workbench_preview_proposal', 'workbench_get_proposal', 'workbench_get_concept_map')
GRAPH_ATTESTED_TOOLS = (*GRAPH_PILOT_TOOLS, 'workbench_commit_proposal')
GRAPH_ATTESTED_CASE = 'graph-attested.json'
GRAPH_ATTESTED_GATE = 'graph-commit.json'
PILOT_BINDING_FIELDS = ('proposal_id', 'version', 'preview_digest')
PILOT_ATTESTED_CONFIRMATION = {'mode':'agent_attested', 'user_confirmed':True}
ATTACHMENT_PILOT_TOOLS = ('workbench_capabilities', 'workbench_get_file_info', 'workbench_create_upload',
                          'workbench_complete_upload', 'workbench_get_attachment_target', 'workbench_prepare_proposal',
                          'workbench_preview_proposal', 'workbench_commit_proposal', 'workbench_get_proposal')
STREAM_PILOT_TOOLS = tuple(tool for tool in ATTACHMENT_PILOT_TOOLS
                           if tool not in {'workbench_get_file_info', 'workbench_commit_proposal'})
DELETE_PILOT_TOOLS = ('workbench_capabilities', 'workbench_get_item', 'workbench_prepare_proposal',
                      'workbench_preview_proposal', 'workbench_get_proposal')
PROJECT_PILOT_TOOLS = ('workbench_capabilities', 'workbench_list_projects', 'workbench_prepare_proposal',
                              'workbench_preview_proposal', 'workbench_get_proposal')
DELETE_PILOT_CASE = 'delete-pilot-case.json'
PROJECT_CREATE_PILOT_CASE = 'project-create-pilot-case.json'
CONFIGURATION_PILOT_TOOLS = ('workbench_capabilities', 'workbench_prepare_proposal', 'workbench_preview_proposal',
                        'workbench_get_proposal')
CATEGORY_PILOT_CASE = 'category-pilot-case.json'
WORKFLOW_PILOT_CASE = 'workflow-pilot-case.json'
FIXED_PROPOSAL_PILOTS = {
    'issue deletion': (DELETE_PILOT_TOOLS, 'issue', 'delete', DELETE_PILOT_CASE),
    'project deletion': (PROJECT_PILOT_TOOLS, 'project', 'delete', DELETE_PILOT_CASE),
    'project creation': (PROJECT_PILOT_TOOLS, 'project', 'create', PROJECT_CREATE_PILOT_CASE),
    'category': (CONFIGURATION_PILOT_TOOLS, 'category', 'rename', CATEGORY_PILOT_CASE),
    'workflow': (CONFIGURATION_PILOT_TOOLS, 'workflow', 'delete_status', WORKFLOW_PILOT_CASE),
}
RECOVERY_PILOT_TOOLS = ('workbench_capabilities', 'workbench_get_concept_map', 'workbench_prepare_proposal',
                        'workbench_preview_proposal', 'workbench_get_proposal', 'workbench_commit_proposal')
RECOVERY_PILOT_CASE = 'recovery-pilot.json'
ATTACHMENT_COMMIT_GATE = 'attachment-commit.json'
PILOT_READ_SECONDS = 1200
WORKBUDDY_DISCOVERY_SECONDS = 1200


class ProtocolFaultProbe:
    """Explicit server-message injection; never enabled by the default relay."""

    def __init__(self, enabled=False):
        self.enabled = enabled
        self.started = False
        self.pending = {}
        self.completed = threading.Event()

    def requests(self):
        if not self.enabled or self.started:
            return []
        self.started = True
        messages = []
        for name, method in (("ping", "ping"), ("unknown_method", "workbench/probe_unknown_method")):
            request_id = "workbench-fixture-" + str(uuid.uuid4())
            self.pending[request_id] = name
            messages.append({"jsonrpc": "2.0", "id": request_id, "method": method})
        return messages

    def consume(self, message):
        if "method" in message or message.get("id") not in self.pending:
            return None
        name = self.pending.pop(message["id"])
        error = message.get("error")
        code = error.get("code") if isinstance(error, dict) else None
        valid = (message.get("result") == {} and "error" not in message) if name == "ping" else (
            type(code) is int and code == -32601 and "result" not in message)
        event = {"fixture_reply": name, "valid": valid}
        if type(code) is int:
            event["error_code"] = code
        if not self.pending:
            self.completed.set()
        return event


def protocol_metadata(message, pending):
    """Describe wire outcomes without retaining arguments or business content."""
    event = {}
    if "method" in message:
        event["method"] = message["method"]
    if message.get("method") == "notifications/cancelled":
        params = message.get("params")
        request_id = params.get("requestId") if isinstance(params, dict) else None
        tool = pending.get(request_id) if type(request_id) in {int, str} else None
        event["cancelled_request_pending"] = tool is not None
        if tool is not None:
            event["cancelled_tool"] = tool
        # Keep the association: cancellation never proves that business work
        # was undone, and a late response must still be observed separately.
    if message.get("method") == "initialize":
        event.update({key: message["params"].get(key) for key in ("protocolVersion", "clientInfo")})
    if message.get("method") == "tools/call":
        event["tool"] = message.get("params", {}).get("name")
        request_id = message.get("id")
        if request_id is not None:
            if len(pending) >= 256 and request_id not in pending:
                pending.pop(next(iter(pending)))
            pending[request_id] = event["tool"]
    result = message.get("result", {})
    if isinstance(result, dict):
        if "protocolVersion" in result:
            event["protocolVersion"] = result["protocolVersion"]
        if "tools" in result:
            event["tools"] = [tool["name"] for tool in result["tools"]]
    if "method" not in message and message.get("id") in pending:
        event["tool"] = pending.pop(message["id"])
        if "result" in message and isinstance(result, dict):
            is_error = result.get("isError", False)
            if isinstance(is_error, bool):
                event["tool_is_error"] = is_error
            else:
                event["tool_result_malformed"] = True
    if "error" in message:
        code = message["error"]["code"]
        if isinstance(code, int):
            event["error_code"] = code
        else:
            event["rpc_error_malformed"] = True
    return event


@contextmanager
def disposable_directory(prefix="workbench-workbuddy-probe-"):
    temporary = tempfile.TemporaryDirectory(prefix=prefix)
    try:
        yield temporary.name
    finally:
        # Windows may retain the just-exited client's cwd briefly. Retry only
        # this tempfile-owned directory, and report a genuine cleanup failure.
        for attempt in range(10):
            try:
                temporary.cleanup()
                break
            except OSError as error:
                if getattr(error, "winerror", None) not in (5, 32, 145):
                    raise
                if attempt == 9:
                    raise
                time.sleep(0.5)


def restrict_pilot_catalog(message, tools_allowed=READONLY_PILOT_TOOLS):
    result = message.get('result')
    if not isinstance(result, dict) or 'tools' not in result:
        return None
    tools = result['tools']
    allowed = []
    if isinstance(tools, list):
        allowed = [tool for tool in tools if isinstance(tool, dict) and tool.get('name') in tools_allowed]
    if sorted(tool['name'] for tool in allowed) != sorted(tools_allowed):
        return {'jsonrpc':'2.0', 'id':message.get('id'),
                'error':{'code':-32603, 'message':'Pilot tool catalog is incomplete or ambiguous'}}
    return {'jsonrpc':'2.0', 'id':message.get('id'), 'result':{'tools':allowed}}


def attachment_tool_allowed(params, gate):
    name = params.get('name')
    if name not in {'workbench_prepare_proposal', 'workbench_commit_proposal'}:
        return True
    arguments = params.get('arguments')
    if not isinstance(arguments, dict):
        return False
    if name == 'workbench_prepare_proposal':
        return arguments.get('execution_mode') == 'review' and arguments.get('kind') == 'attachment' and arguments.get('operation') == 'create'
    try:
        approved = read_json(gate)
    except (OSError, ValueError):
        return False
    keys = set(PILOT_BINDING_FIELDS)
    return (isinstance(approved, dict) and approved.keys() == keys and
            type(arguments.get('version')) is int and
            all(arguments.get(key) == approved[key] for key in keys))


def fixed_proposal_tool_allowed(params, case_path, kind='issue', operation='delete'):
    name = params.get('name')
    if name == 'workbench_list_projects':
        return params.get('arguments') == {}
    if name not in {'workbench_get_item', 'workbench_prepare_proposal'}:
        return True
    try:
        case = read_json(case_path)
    except (OSError, ValueError):
        return False
    if not isinstance(case, dict) or case.get('kind') != kind or case.get('operation') != operation:
        return False
    if name == 'workbench_get_item':
        return params.get('arguments') == {'kind':'issue', 'item_id':case.get('target_id')}
    return params.get('arguments') == case and case.get('execution_mode') == 'review'


def pilot_proposal_path(case_path, proposal_id, folder):
    if not isinstance(proposal_id, str) or not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', proposal_id):
        raise ValueError('Invalid recovery proposal identifier')
    return case_path.parent / 'data' / '.agent' / folder / f'{proposal_id}.json'


def recovery_preview_allowed(case, case_path, proposal_id):
    if proposal_id in case['proposal_ids']:
        return True
    if case['phase'] != 'preview' or case['proposal_ids']:
        return False
    proposal = read_json(pilot_proposal_path(case_path, proposal_id, 'proposals'))
    return (proposal['client_id'] == case['client_id'] and proposal['workspace_id'] == case['workspace_id']
            and proposal['proposal_id'] == proposal_id and any(
                all(proposal.get(key) == spec[key] for key in ('request_id','kind','operation','target_id','base_revision','confirmation_mode'))
                and proposal['normalized_content'] == spec['content'] for spec in case['requests']))


def claim_pilot_commit(claim, binding):
    with claim.open('x', encoding='utf-8') as stream:
        json.dump(binding, stream, ensure_ascii=False)
        stream.flush()
        os.fsync(stream.fileno())
    return True


def graph_attested_tool_allowed(params, case_path):
    try:
        case = read_json(case_path)
        if time.time() >= case['expires_at']:
            return False
        name, args = params['name'], params.get('arguments')
        spec = case['request']
        gate_path = case_path.with_name(GRAPH_ATTESTED_GATE)
        if name in {'workbench_capabilities', 'workbench_list_concept_maps'}:
            return args == {}
        if name == 'workbench_prepare_proposal':
            return not gate_path.exists() and args == spec and args.get('execution_mode') == 'review'
        if name == 'workbench_get_concept_map':
            if spec.get('target_id') and args == {'map_id':spec['target_id']}:
                return True
            gate = read_json(gate_path)
            receipt = read_json(pilot_proposal_path(case_path, gate['proposal_id'], 'receipts'))
            return args == {'map_id':receipt['item_id']}
        key = args['proposal_id']
        proposal = read_json(pilot_proposal_path(case_path, key, 'proposals'))
        if not graph_attested_proposal_matches(case, proposal, key):
            return False
        if name in {'workbench_preview_proposal', 'workbench_get_proposal'}:
            return set(args) == {'proposal_id'}
        gate = read_json(gate_path)
        if (name != 'workbench_commit_proposal' or type(args['version']) is not int
                or set(gate) != set(PILOT_BINDING_FIELDS)
                or args != {**gate, 'confirmation':PILOT_ATTESTED_CONFIRMATION}
                or args['confirmation']['user_confirmed'] is not True
                or proposal['state'] != 'previewed' or proposal['previewed_version'] != proposal['version']
                or any(proposal[field] != gate[field] for field in PILOT_BINDING_FIELDS)):
            return False
        return claim_pilot_commit(case_path.with_suffix('.claim'), args)
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        return False


def graph_attested_proposal_matches(case, proposal, key):
    spec = case['request']
    fields = ('request_id','kind','operation','confirmation_mode','target_id','base_revision')
    return (proposal['proposal_id'] == key and proposal['workspace_id'] == case['workspace_id']
            and proposal['client_id'] == case['client_id'] and proposal['normalized_content'] == spec['content']
            and all(proposal.get(field) == spec[field] for field in fields if field in spec))


def graph_attested_wire_evidence(message, event, case_path):
    tool = event.get('tool')
    if event.get('tool_is_error') is not False or tool not in {'workbench_commit_proposal', 'workbench_get_proposal'}:
        return {}
    try:
        gate = read_json(case_path.with_name(GRAPH_ATTESTED_GATE))
        payload = message['result']['structuredContent']
        commit = tool == 'workbench_commit_proposal'
        if not commit and (payload['state'] != 'committed'
                           or any(payload[field] != gate[field] for field in PILOT_BINDING_FIELDS)):
            return {}
        persisted = read_json(pilot_proposal_path(case_path, gate['proposal_id'], 'receipts'))
        receipt = payload if commit else payload['receipt']
        if all(receipt.get(field) == value for field, value in persisted.items()):
            return {'graph_attested_evidence':'committed' if commit else 'queried'}
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        pass
    return {}


def recovery_tool_allowed(params, case_path):
    try:
        case = read_json(case_path)
        if not isinstance(case, dict) or type(case.get('expires_at')) is not int or time.time() >= case['expires_at']:
            return False
        name, arguments = params['name'], params.get('arguments')
        phase = case['phase']
        if phase not in {'preview', 'first', 'query', 'restart', 'replay'} or not isinstance(arguments, dict):
            return False
        if name == 'workbench_capabilities':
            return arguments == {}
        if name == 'workbench_get_concept_map':
            return arguments == {'map_id':case['graph_id']}
        if name == 'workbench_prepare_proposal':
            return phase == 'preview' and arguments.get('execution_mode') == 'review' and arguments in case['requests']
        if name in {'workbench_preview_proposal', 'workbench_get_proposal'}:
            return set(arguments) == {'proposal_id'} and recovery_preview_allowed(case, case_path, arguments['proposal_id'])
        if name != 'workbench_commit_proposal' or phase not in {'first', 'replay'} or arguments != case['commit']:
            return False
        binding = case['commit']
        if (set(binding) != {'proposal_id','version','preview_digest','confirmation'}
                or binding['proposal_id'] != case['candidate_b'] or case['proposal_ids'][1:] != [case['candidate_b']]
                or type(arguments['version']) is not int or arguments['version'] < 1
                or not re.fullmatch(r'[a-f0-9]{64}', arguments['preview_digest'])
                or arguments['confirmation'].get('mode') != 'agent_attested'
                or arguments['confirmation'].get('user_confirmed') is not True):
            return False
        claim = case_path.with_name(f'recovery-{phase}.claim')
        if phase == 'replay' and read_json(case_path.with_name('recovery-first.claim')) != binding:
            return False
        return claim_pilot_commit(claim, binding)
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        return False


def recovery_wire_evidence(message, direction, case_path, pending):
    request_id = message.get('id')
    if type(request_id) not in {int, str}:
        return {}
    if direction == 'client_to_server':
        if message.get('method') != 'tools/call':
            return {}
        params = message['params']
        try:
            case = read_json(case_path)
            phase, name = case['phase'], params['name']
            binding = case.get('commit')
            if (not binding or params['arguments'].get('proposal_id') != binding['proposal_id']
                    or (phase, name) not in {('first','workbench_commit_proposal'), ('first','workbench_get_proposal'),
                        ('restart','workbench_get_proposal'), ('replay','workbench_commit_proposal')}):
                return {}
            if len(pending) >= 256:
                pending.pop(next(iter(pending)))
            pending[request_id] = (phase, name, binding)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass
        return {}
    entry = pending.pop(request_id, None)
    if entry is None:
        return {}
    phase, name, binding = entry
    event = 'first_lost' if phase == 'first' and name == 'workbench_commit_proposal' else (
        'replayed' if phase == 'replay' else f'{phase}_queried')
    try:
        result = message['result']
        payload = result['structuredContent']
        if event == 'first_lost':
            matched = result['isError'] is True and payload['code'] == 'service_unavailable'
        else:
            persisted = read_json(pilot_proposal_path(case_path, binding['proposal_id'], 'receipts'))
            receipt = payload if event == 'replayed' else payload['receipt']
            matched = (result['isError'] is False and persisted['proposal_id'] == binding['proposal_id']
                       and persisted['version'] == binding['version']
                       and all(receipt.get(key) == value for key,value in persisted.items()))
            if event != 'replayed':
                matched = matched and payload['state'] == 'committed' and all(
                    payload.get(key) == binding[key] for key in ('proposal_id','version','preview_digest'))
        return {'recovery_evidence':event if matched else 'unexpected_' + event}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {'recovery_evidence':'unexpected_' + event}


def relay(protocol_faults=False, tools_allowed=(), *, proposal_pilot=None):
    trace = Path(os.environ["WORKBENCH_PROBE_TRACE"])
    fixed_case = ()
    if proposal_pilot:
        tools_allowed, *fixed_case = FIXED_PROPOSAL_PILOTS[proposal_pilot]
        rejection_message = f'Call is outside the {proposal_pilot} pilot scope'
    else:
        rejection_message = {READONLY_PILOT_TOOLS:'Tool is outside the read-only pilot allowlist',
                             GRAPH_PILOT_TOOLS:'Tool is outside the graph pilot allowlist',
                             GRAPH_ATTESTED_TOOLS:'Call is outside the graph confirmation pilot scope',
                             ATTACHMENT_PILOT_TOOLS:'Call is outside the attachment pilot scope',
                             STREAM_PILOT_TOOLS:'Call is outside the attachment pilot scope',
                             RECOVERY_PILOT_TOOLS:'Call is outside the recovery pilot scope'}.get(tools_allowed)
    process = subprocess.Popen(
        [sys.executable, str(ROOT / "agent_bridge.py"), "--config", os.environ["WORKBENCH_PROBE_CONFIG"]],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    lock = threading.Lock()
    output_lock = threading.Lock()
    pending = {}
    fault_probe = ProtocolFaultProbe(protocol_faults)
    recovery_path = trace.with_name(RECOVERY_PILOT_CASE) if tools_allowed == RECOVERY_PILOT_TOOLS else None
    graph_path = trace.with_name(GRAPH_ATTESTED_CASE) if tools_allowed == GRAPH_ATTESTED_TOOLS else None
    recovery_pending = {}

    def forward(source, target, direction):
        try:
            for line in source:
                consumed = None
                injections = []
                blocked = False
                rejection = None
                with lock, trace.open("a", encoding="utf-8") as stream:
                    event = {"direction": direction}
                    try:
                        message = json.loads(line)
                        if direction == "client_to_server":
                            consumed = fault_probe.consume(message)
                            if message.get("method") == "notifications/initialized":
                                injections = fault_probe.requests()
                            if tools_allowed and message.get('method') == 'tools/call':
                                params = message.get('params')
                                blocked = not isinstance(params, dict) or params.get('name') not in tools_allowed
                                if not blocked and tools_allowed in (ATTACHMENT_PILOT_TOOLS, STREAM_PILOT_TOOLS):
                                    blocked = not attachment_tool_allowed(params, trace.with_name(ATTACHMENT_COMMIT_GATE))
                                if not blocked and recovery_path:
                                    blocked = not recovery_tool_allowed(params, recovery_path)
                                if not blocked and graph_path:
                                    blocked = not graph_attested_tool_allowed(params, graph_path)
                                if not blocked and fixed_case:
                                    kind, operation, case_file = fixed_case
                                    blocked = not fixed_proposal_tool_allowed(params, trace.with_name(case_file), kind, operation)
                                if blocked and type(message.get('id')) in {int, str}:
                                    rejection = {'jsonrpc':'2.0', 'id':message['id'], 'error':{
                                        'code':-32602, 'message':rejection_message}}
                        elif tools_allowed:
                            restricted = restrict_pilot_catalog(message, tools_allowed)
                            if restricted is not None:
                                message = restricted
                                line = (json.dumps(message, ensure_ascii=False) + '\n').encode('utf-8')
                        if blocked:
                            event.update(method='tools/call', pilot_rejected=True, error_code=-32602)
                        else:
                            event.update(consumed if consumed is not None else protocol_metadata(message, pending))
                            if recovery_path:
                                event.update(recovery_wire_evidence(message, direction, recovery_path, recovery_pending))
                            if graph_path and direction == 'server_to_client':
                                event.update(graph_attested_wire_evidence(message, event, graph_path))
                    except (ValueError, TypeError, AttributeError, KeyError):
                        # The default relay preserves malformed wire input.
                        event = {"direction": direction, "unparsed": True}
                    stream.write(json.dumps(event, ensure_ascii=False) + "\n")
                if tools_allowed and event.get('unparsed'):
                    continue
                if blocked:
                    if rejection:
                        with output_lock:
                            sys.stdout.buffer.write((json.dumps(rejection) + '\n').encode('utf-8'))
                            sys.stdout.buffer.flush()
                    continue
                if consumed is not None:
                    # These replies belong to the explicit synthetic server
                    # requests, not to the real workbench server.
                    continue
                if protocol_faults and direction == "server_to_client" and "tools" in event:
                    fault_probe.completed.wait(2)
                with output_lock if direction == "server_to_client" else nullcontext():
                    target.write(line)
                    target.flush()
                for injection in injections:
                    with lock, trace.open("a", encoding="utf-8") as stream:
                        stream.write(json.dumps({"direction": "fixture_to_client", "fixture_request": injection["method"]}) + "\n")
                    with output_lock:
                        sys.stdout.buffer.write((json.dumps(injection) + "\n").encode("utf-8"))
                        sys.stdout.buffer.flush()
        except (BrokenPipeError, OSError):
            pass
        finally:
            if direction == "client_to_server":
                target.close()

    reader = threading.Thread(target=forward, args=(process.stdout, sys.stdout.buffer, "server_to_client"), daemon=True)
    reader.start()
    try:
        forward(sys.stdin.buffer, process.stdin, "client_to_server")
        process.wait(timeout=5)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        reader.join(timeout=5)


def isolated_environment(base):
    # Allowlist environment: do not inherit account tokens, real home/config,
    # injected NODE_OPTIONS, or parent model credentials.
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"}
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    for key, name in {
        "USERPROFILE": "home", "HOME": "home", "APPDATA": "roaming", "LOCALAPPDATA": "local",
        "TEMP": "tmp", "TMP": "tmp", "CODEBUDDY_CONFIG_DIR": "config", "WORKBUDDY_CONFIG_DIR": "config",
        "XDG_CONFIG_HOME": "xdg-config", "XDG_CACHE_HOME": "xdg-cache", "XDG_DATA_HOME": "xdg-data",
        "XDG_STATE_HOME": "xdg-state",
    }.items():
        path = base / name
        path.mkdir(exist_ok=True)
        env[key] = str(path)
    drive, tail = os.path.splitdrive(env["USERPROFILE"])
    env.update(HOMEDRIVE=drive, HOMEPATH=tail, PYTHONIOENCODING="utf-8", NO_COLOR="1",
               DISABLE_AUTOUPDATER="1", DISABLE_TELEMETRY="1", DISABLE_GALILEO="1",
               CODEBUDDY_REMOTE_CONFIG_DISABLED="1", CODEBUDDY_DISABLE_COMPILE_CACHE="1",
               HTTP_PROXY="http://127.0.0.1:1", HTTPS_PROXY="http://127.0.0.1:1", NO_PROXY="127.0.0.1,localhost")
    return env


def installed_cli_bundle(install):
    """Use the vendor launcher's fixed lite selector for lite-only packages."""
    dist = install / "resources" / "app.asar.unpacked" / "cli" / "dist"
    if not (dist / "codebuddy.js").is_file() and (dist / "codebuddy-lite-wb.mjs").is_file():
        return "lite-wb"
    return "default"


def run_acceptance(install, protocol_faults=False):
    cli = install / "resources" / "app.asar.unpacked" / "cli" / "bin" / "codebuddy"
    node = shutil.which("node")
    if not cli.is_file() or not node:
        raise RuntimeError("Installed WorkBuddy CLI or Node executable unavailable")
    with disposable_directory() as directory:
        base = Path(directory)
        env = isolated_environment(base)
        bundle = installed_cli_bundle(install)
        if bundle == "lite-wb":
            env["CODEBUDDY_FORCE_LITE_WB_BUNDLE"] = "1"
        cwd = base / "workspace"
        cwd.mkdir()
        job = ClientJob()
        workbench = None
        try:
            workbench = LocalWorkbench(base / "data", base / "private")
            project = workbench.repository.create_project({"name": "WorkBuddy 临时连接验收"})
            info = workbench.security.add_client("WorkBuddy disposable probe", ["read", "propose", "commit"],
                [project["id"]], [], workbench.base_url, kinds=["issue", "todo", "info", "document"])
            config = read_json(Path(info["config_file"]))
            trace = base / "protocol.jsonl"
            mcp = {"mcpServers": {"workbench_probe": {"type": "stdio", "command": sys.executable,
                "args": [str(Path(__file__).resolve()), "--relay", *(["--protocol-faults"] if protocol_faults else [])], "env": {
                    "WORKBENCH_PROBE_TRACE": str(trace), "WORKBENCH_PROBE_CONFIG": info["config_file"]}}}}
            (base / "config" / ".mcp.json").write_text(json.dumps(mcp), encoding="utf-8")
            version = subprocess.run([node, str(cli), "--version"], cwd=cwd, env=env,
                capture_output=True, timeout=15, check=True).stdout.decode("utf-8").strip()
            # The real installed CLI performs initialize and tools/list. No print
            # prompt, model credentials, user-config copy, or inference endpoint.
            process = subprocess.Popen([node, str(cli), "mcp", "list"], cwd=cwd, env=env,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            job.assign(process)
            timed_out = False
            try:
                stdout, stderr = process.communicate(timeout=45)
            except subprocess.TimeoutExpired:
                timed_out = True
                if os.name == "nt":
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10,
                        creationflags=subprocess.CREATE_NO_WINDOW)
                else:
                    process.kill()
                stdout, stderr = process.communicate(timeout=10)
            assert config["token"].encode() not in stdout + stderr, "Temporary credential leaked by client"
            events = [json.loads(line) for line in trace.read_text(encoding="utf-8").splitlines()] if trace.exists() else []
            requests = [item for item in events if item["direction"] == "client_to_server"]
            inventories = [item["tools"] for item in events if "tools" in item]
            initialized = next((item for item in requests if item.get("method") == "initialize"), None)
            connected = b"Connected" in stdout
            assert not timed_out and process.returncode == 0 and connected, "Installed client connection check failed"
            assert initialized and initialized["protocolVersion"] == "2025-11-25", "Client initialize not observed"
            assert any(item.get("method") == "notifications/initialized" for item in requests), "Client initialized notification missing"
            expected_tools = sorted(tool['name'] for tool in TOOLS)
            assert inventories and all(sorted(items) == expected_tools for items in inventories), "Installed client did not discover the full tool catalog"
            errors = [item["error_code"] for item in events if "error_code" in item and "fixture_reply" not in item]
            probe_replies = [item for item in events if "fixture_reply" in item]
            assert not errors, "Protocol error observed"
            if protocol_faults:
                assert {item["fixture_reply"] for item in probe_replies} == {"ping", "unknown_method"}, "Client did not answer injected server requests"
                assert all(item["valid"] for item in probe_replies), "Client gave an unexpected server-request response"
            return {"cli_version": version, "cli_bundle": bundle, "exit_code": process.returncode, "timed_out": timed_out,
                "connected": connected, "initialize": initialized,
                "methods": [item["method"] for item in requests if "method" in item], "tool_count": len(inventories[0]),
                "tools": expected_tools,
                "server_protocols": [item["protocolVersion"] for item in events if item["direction"] == "server_to_client" and "protocolVersion" in item],
                "protocol_errors": errors, "protocol_faults": protocol_faults,
                "fixture_replies": probe_replies,
                "model_turns_started": 0, "real_user_config_changed": False,
                "write_matrix": "not_run_no_public_direct_tool_call_entry_verified",
                "ag121_complete": False}
        finally:
            job.close()
            try:
                if workbench and "info" in locals():
                    workbench.security.change_client(info["client_id"])
            finally:
                if workbench:
                    workbench.close()


def run_session(install, protocol_faults=False):
    """Prepare a disposable desktop project; never launch the real profile.

    The user must explicitly accept task/recent-project history in the existing
    desktop profile before opening this project. No login data is copied/read.
    """
    cli = install / "resources" / "app.asar.unpacked" / "cli" / "bin" / "codebuddy"
    if not cli.is_file():
        raise RuntimeError("Installed WorkBuddy CLI unavailable")
    with disposable_directory() as directory:
        base = Path(directory)
        cwd = base / "workspace"
        cwd.mkdir()
        workbench = LocalWorkbench(base / "data", base / "private")
        try:
            runtime = AgentRuntime(workbench.repository, port=workbench.server.server_address[1], base=base / "private")
            workbench.repository.agent_runtime = runtime
            runtime.set_enabled(True)
            project = workbench.repository.create_project({"name": "WorkBuddy 隔离验收"})
            workbench.repository.ensure_document_category("验收知识")
            info = workbench.security.add_client("WorkBuddy isolated session", ["read", "propose", "commit"],
                [project["id"]], ["验收知识"], workbench.base_url, kinds=["issue", "todo", "info", "document"])
            mcp = {"mcpServers": {"workbench_probe": {"type": "stdio", "command": sys.executable,
                "args": [str(Path(__file__).resolve()), "--relay", *(["--protocol-faults"] if protocol_faults else [])], "env": {
                    "WORKBENCH_PROBE_TRACE": str(base / "protocol.jsonl"), "WORKBENCH_PROBE_CONFIG": info["config_file"]}}}}
            # Documented desktop path plus bundled CLI's project path. These
            # are candidate project files; discovery must be verified live.
            (cwd / ".workbuddy").mkdir()
            for path in (cwd / ".mcp.json", cwd / ".workbuddy" / "mcp.json"):
                path.write_text(json.dumps(mcp, ensure_ascii=False, indent=2), encoding="utf-8")
            manifest = {"workbench_url": workbench.base_url, "project_id": project["id"],
                "category": "验收知识", "temporary_workspace": str(cwd), "stop_file": str(base / "STOP"),
                "desktop_launched": False, "model_turns_started_by_fixture": 0,
                "protocol_faults": protocol_faults,
                "requires_user_decision": "Existing desktop profile may persist task/recent-project history; project MCP discovery unverified"}
            (base / "session.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)
            deadline = time.monotonic() + 7200
            while not (base / "STOP").exists() and time.monotonic() < deadline:
                time.sleep(0.25)
        finally:
            try:
                if "info" in locals():
                    workbench.security.change_client(info["client_id"])
            finally:
                workbench.close()


def pilot_discovered(trace, tools_expected=None):
    """Require an ordered handshake and full catalog from this fixture's relay."""
    expected = sorted(tools_expected if tools_expected is not None else (tool['name'] for tool in TOOLS))
    stage = 0
    try:
        with trace.open(encoding='utf-8') as stream:
            for line in stream:
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(event, dict):
                    continue
                direction, method = event.get('direction'), event.get('method')
                if direction == 'client_to_server' and method == 'initialize' and event.get('protocolVersion'):
                    stage = 1
                elif stage == 1 and direction == 'server_to_client' and event.get('protocolVersion'):
                    stage = 2
                elif stage == 2 and direction == 'client_to_server' and method == 'notifications/initialized':
                    stage = 3
                elif stage == 3 and direction == 'client_to_server' and method == 'tools/list':
                    stage = 4
                elif stage == 4 and direction == 'server_to_client':
                    tools = event.get('tools')
                    if isinstance(tools, list) and all(isinstance(name, str) for name in tools) and sorted(tools) == expected:
                        return True
    except FileNotFoundError:
        pass
    return False


def wait_for_pilot_activation(signal, stop, trace, deadline):
    while time.monotonic() < deadline and not stop.exists():
        if signal.exists():
            signal.unlink()
            discovered = pilot_discovered(trace)
            if stop.exists() or time.monotonic() >= deadline:
                break
            return 'activated' if discovered else 'activation_without_discovery'
        time.sleep(0.25)
    return 'stopped_before_activation' if stop.exists() else 'discovery_timeout'


def run_readonly_pilot(client, check_only=False, codex_project_guard=False):
    """Create one single-client AG-142 fixture without opening a desktop."""
    from urllib.error import HTTPError
    from urllib.request import Request, urlopen
    from workbench.agent_management import client_version

    prefix = f'workbench-ag142-pilot-{client}-'
    with disposable_directory(prefix) as directory:
        base = Path(directory).resolve()
        project_dir = base / 'desktop-project'
        project_dir.mkdir()
        workbench = LocalWorkbench(base / 'data', base / 'private')
        client_id = None
        token = None
        audit = {}
        try:
            project = workbench.repository.create_project({'name':'AG142 隔离项目'})
            info = workbench.security.add_client(f'AG142 {client} read-only', ['read'], [project['id']], [],
                                                  workbench.base_url, kinds=['issue'])
            client_id = info['client_id']
            workspace = info['workspace_id']
            token = read_json(Path(info['config_file']))['token']
            source = base / 'AG142-fixture.txt'
            text = '  UTF-8 中文与引号 "原文"\n第二段 🧪\n尾部空格  '
            source.write_bytes(text.encode())

            headers = {'Origin':workbench.base_url, 'X-Workbench-Management':'1', 'Content-Type':'application/json'}

            def local(route, payload=None, method=None):
                body = json.dumps(payload).encode() if payload is not None else None
                request = Request(workbench.base_url + '/api/local/agent-management/' + route,
                                  data=body, headers=headers, method=method)
                with urlopen(request, timeout=10) as response:
                    return json.load(response)

            files_route = f'clients/{client_id}/files'

            def grant_file():
                headers['X-Workbench-Management-Token'] = local('status')['management_token']
                preview = local(files_route + '/preview', {'workspace_id':workspace,
                                'expected_version':client_version(workbench.security.clients()[client_id]),
                                'path':str(source), 'purposes':['text_read'], 'encoding':'utf-8', 'max_bytes':4096,
                                'duration_seconds':PILOT_READ_SECONDS})
                ticket = {key:preview[key] for key in ('workspace_id','expected_version','preview_id','preview_digest')}
                granted = local(files_route + '/confirm', {**ticket, 'request_id':'ag142-pilot-file', 'approved':True})
                [item] = local(files_route)['items']
                assert item['file_id'] == granted['file_id'] and item['status'] == 'active'
                return item

            name = 'workbench_ag142'
            trace = base / 'protocol.jsonl'
            entry = {'command':sys.executable, 'args':[str(Path(__file__).resolve()), '--relay'],
                     'env':{'WORKBENCH_PROBE_TRACE':str(trace), 'WORKBENCH_PROBE_CONFIG':info['config_file']}}
            guarded_tools = list(READONLY_PILOT_TOOLS)
            if codex_project_guard:
                entry['args'].append('--relay-readonly-pilot')
            if client == 'codex':
                config = project_dir / '.codex' / 'config.toml'
                encoded = json.dumps
                lines = [f'[mcp_servers.{name}]', f'command = {encoded(entry["command"])}',
                         f'args = {encoded(entry["args"])}']
                expected = {name:entry}
                if codex_project_guard:
                    lines[:0] = ['[mcp_servers.workbench]', 'enabled = false', '']
                    lines.extend(['enabled = true', f'enabled_tools = {encoded(guarded_tools)}'])
                    expected = {'workbench':{'enabled':False},
                                name:{**entry, 'enabled':True, 'enabled_tools':guarded_tools}}
                lines.extend([f'[mcp_servers.{name}.env]', *(f'{key} = {encoded(value)}' for key, value in entry['env'].items())])
                content = '\n'.join(lines) + '\n'
                assert tomllib.loads(content)['mcp_servers'] == expected
            else:
                config = project_dir / '.workbuddy' / 'mcp.json'
                content = json.dumps({'mcpServers':{name:entry}}, ensure_ascii=False, indent=2) + '\n'
            config.parent.mkdir()
            config.write_text(content, encoding='utf-8')

            project_query = '' if codex_project_guard else f'再查项目 {project["id"]}。'
            prompt_path = project_dir / 'PROMPT.txt'
            stop = base / 'STOP'
            signal = base / 'ACTIVATE'
            deferred = client == 'workbuddy'
            review = {'client':client, 'workbench_url':workbench.base_url,
                      'workspace_id':workspace, 'project_id':project['id'], 'scopes':['read'],
                      'source_sha256':hashlib.sha256(text.encode()).hexdigest(),
                      'desktop_project':str(project_dir), 'config_path':str(config), 'config_text':content,
                      'trace_path':str(trace), 'stop_file':str(stop),
                      'desktop_launched':False, 'model_turns_started':0}
            if codex_project_guard:
                review.update(expected_callable_server=name, expected_tools=guarded_tools,
                              project_disabled_servers=['workbench'])
            def activate():
                item = grant_file()
                key = item['file_id']
                expires = item['expires_at']
                remaining = max(0, min(PILOT_READ_SECONDS, expires - time.time())) if deferred else PILOT_READ_SECONDS
                deadline = time.monotonic() + remaining
                prompt = (f'只使用 {name} 对应的 MCP 工具。先查询 capabilities，核对空间 {workspace}。{project_query}'
                          f'列出本次可见的工具名和协议证据。查找已批准的 AG142-fixture.txt（file_id {key}），用 get_file_info 的 '
                          'source_revision 和每段 next_offset，按每段 12 原始字节读到结束。把合成文本原样放入代码块，另列各段字节区间和服务返回的 SHA-256。'
                          '仅做上述读取。工具缺失、空间不符或任一分段失败时报告原错误并停止。不要使用终端、读取路径、改配置或提交。')
                prompt_path.write_text(prompt + '\n', encoding='utf-8')
                print(json.dumps({**review, 'mode':'check' if check_only else 'ready', 'file_id':key,
                                  'file_purposes':['text_read'], 'file_expires_at':expires,
                                  'timeout_seconds':PILOT_READ_SECONDS, 'prompt_path':str(prompt_path),
                                  'prompt':prompt}, ensure_ascii=False, indent=2), flush=True)
                return key, deadline

            if deferred:
                discovery_deadline = time.monotonic() + WORKBUDDY_DISCOVERY_SECONDS
                print(json.dumps({**review, 'mode':'pending_activation', 'activation_file':str(signal),
                                  'discovery_timeout_seconds':WORKBUDDY_DISCOVERY_SECONDS,
                                  'discovery_expires_at':int(time.time() + WORKBUDDY_DISCOVERY_SECONDS),
                                  'file_purposes':[]}, ensure_ascii=False, indent=2), flush=True)
            else:
                file_id, read_deadline = activate()

            if check_only:
                env = {**isolated_environment(base), **entry['env']}
                rpc = RpcProcess([entry['command'], *entry['args']], project_dir, env, terminate_tree=True)
                try:
                    init = rpc.call('initialize', {'protocolVersion':'2025-11-25', 'capabilities':{},
                                    'clientInfo':{'name':'ag142-pilot-fixture-check', 'version':'1'}})
                    assert init['protocolVersion'] == '2025-11-25'
                    rpc.notify('notifications/initialized')
                    expected = guarded_tools if codex_project_guard else [tool['name'] for tool in TOOLS]
                    assert sorted(tool['name'] for tool in rpc.call('tools/list')['tools']) == sorted(expected)

                    def call(tool, arguments=None, error=False):
                        result = rpc.call('tools/call', {'name':'workbench_' + tool, 'arguments':arguments or {}})
                        assert result['isError'] is error
                        return result['structuredContent']

                    assert call('capabilities')['workspace_id'] == workspace
                    if not codex_project_guard:
                        assert [item['id'] for item in call('list_projects')['items']] == [project['id']]
                    if deferred:
                        assert not prompt_path.exists() and call('list_file_grants')['items'] == []
                        missing = call('read_file', {'file_id':str(uuid.uuid4()), 'source_revision':'0' * 64,
                                       'offset':0, 'length':12}, error=True)
                        assert missing['code'] == 'not_found'
                        signal.touch(exist_ok=False)
                        assert wait_for_pilot_activation(signal, stop, trace, discovery_deadline) == 'activated'
                        assert not signal.exists()
                        file_id, read_deadline = activate()
                        audit.update(activation='activated', preactivation_read_denied=True)
                    assert [item['file_id'] for item in call('list_file_grants')['items']] == [file_id]
                    metadata = call('get_file_info', {'file_id':file_id})
                    assert 0 < metadata['expires_at'] - time.time() <= PILOT_READ_SECONDS
                    offset, parts = 0, []
                    while offset is not None:
                        data = call('read_file', {'file_id':file_id, 'source_revision':metadata['source_revision'], 'offset':offset, 'length':12})
                        assert 'path' not in data and offset < data['end_offset'] <= metadata['size_bytes']
                        parts.append(data['body'])
                        offset = data['next_offset']
                        assert offset is None or offset == data['end_offset']
                    assert ''.join(parts) == text and metadata['sha256'] == review['source_sha256']
                    if codex_project_guard:
                        for excluded in ('list_projects', 'prepare_proposal'):
                            try:
                                call(excluded)
                            except RuntimeError as error:
                                assert 'Tool is outside the read-only pilot allowlist' in str(error)
                            else:
                                raise AssertionError('Pilot relay accepted a tool outside its allowlist')
                    else:
                        denied = call('prepare_proposal', {'execution_mode':'review', 'kind':'issue', 'operation':'create', 'request_id':'ag142-denied',
                                      'content':{'title':'不得创建', 'project_id':project['id'], 'body':'只读拒绝测试'}}, error=True)
                        assert denied['code'] == 'forbidden'
                    assert not list(workbench.repository.agent_proposals.proposals.glob('*.json'))
                    audit.update(file_read_segments=len(parts), write_denied=True)
                finally:
                    rpc.close()
            else:
                if deferred:
                    audit['activation'] = wait_for_pilot_activation(signal, stop, trace, discovery_deadline)
                    if audit['activation'] == 'activated':
                        file_id, read_deadline = activate()
                    else:
                        read_deadline = time.monotonic()
                while not stop.exists() and time.monotonic() < read_deadline:
                    time.sleep(0.25)
            if trace.exists():
                expected = sorted(guarded_tools if codex_project_guard else [tool['name'] for tool in TOOLS])
                with trace.open(encoding='utf-8') as stream:
                    for line in stream:
                        try:
                            event = json.loads(line)
                        except ValueError:
                            continue
                        version = event.get('protocolVersion')
                        if isinstance(version, str) and re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', version):
                            if event.get('method') == 'initialize' and event.get('direction') == 'client_to_server':
                                audit.update(initialize=True, offered_protocol=version)
                            elif event.get('direction') == 'server_to_client':
                                audit['server_protocol'] = version
                        if event.get('method') == 'notifications/initialized':
                            audit['initialized'] = True
                        if 'tools' in event and sorted(event['tools']) == expected:
                            audit['tool_count'] = len(expected)
                        if event.get('pilot_rejected') is True:
                            audit['pilot_rejections'] = audit.get('pilot_rejections', 0) + 1
                        if event.get('tool_is_error') is False and event.get('tool') in expected:
                            successes = audit.setdefault('successful_tools', {})
                            tool = event['tool']
                            successes[tool] = successes.get(tool, 0) + 1
        finally:
            try:
                if client_id:
                    workbench.security.change_client(client_id)
                    assert not workbench.security.clients()[client_id]['enabled']
                if token:
                    request = Request(workbench.base_url + '/api/agent/v1/capabilities',
                                      headers={'Authorization':'Bearer ' + token, 'X-Workbench-Workspace':workspace})
                    try:
                        with urlopen(request, timeout=5):
                            raise AssertionError('Revoked pilot credential still accepted')
                    except HTTPError as error:
                        with error:
                            assert error.code == 401
                    audit['revoked_credential_denied'] = True
            finally:
                workbench.close()
    print(json.dumps({'client':client, 'stopped':True, 'port_closed':True, 'temporary_directory_removed':not base.exists(),
                      'check_only':check_only, 'model_turns_started_by_fixture':0, 'audit':audit}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install-dir", type=Path,
        default=Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "WorkBuddy")
    parser.add_argument("--relay", action="store_true", help=argparse.SUPPRESS)
    relay_modes = parser.add_mutually_exclusive_group()
    relay_modes.add_argument('--relay-readonly-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-graph-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-graph-attested-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-attachment-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-stream-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-delete-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-project-delete-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-project-create-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-category-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-workflow-pilot', action='store_true', help=argparse.SUPPRESS)
    relay_modes.add_argument('--relay-recovery-pilot', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument("--protocol-faults", action="store_true", help="Explicitly inject fixed server ping/unknown requests; no model or business writes")
    parser.add_argument("--desktop-session", action="store_true", help="Prepare temporary project files only; never launch or modify the real desktop profile")
    parser.add_argument('--readonly-pilot', choices=('codex','workbuddy'), help='Prepare a disposable AG-142 read-only project; never launch the desktop')
    parser.add_argument('--pilot-check', action='store_true', help='Verify and immediately close the read-only pilot without a desktop')
    parser.add_argument('--codex-project-guard', action='store_true', help='Disable inherited workbench and allow four tools in the temporary Codex project')
    args = parser.parse_args()
    if (args.pilot_check and not args.readonly_pilot) or (args.readonly_pilot and (args.relay or args.desktop_session or args.protocol_faults)):
        parser.error('Select one read-only pilot mode independently of the legacy probe')
    if args.codex_project_guard and args.readonly_pilot != 'codex':
        parser.error('--codex-project-guard requires --readonly-pilot codex')
    tools_allowed = ()
    for enabled, profile in ((args.relay_readonly_pilot, READONLY_PILOT_TOOLS),
                             (args.relay_graph_pilot, GRAPH_PILOT_TOOLS),
                             (args.relay_graph_attested_pilot, GRAPH_ATTESTED_TOOLS),
                             (args.relay_attachment_pilot, ATTACHMENT_PILOT_TOOLS),
                             (args.relay_stream_pilot, STREAM_PILOT_TOOLS),
                             (args.relay_recovery_pilot, RECOVERY_PILOT_TOOLS)):
        if enabled:
            tools_allowed = profile
    proposal_pilot = next((name for enabled, name in (
        (args.relay_delete_pilot, 'issue deletion'),
        (args.relay_project_delete_pilot, 'project deletion'),
        (args.relay_project_create_pilot, 'project creation'),
        (args.relay_category_pilot, 'category'),
        (args.relay_workflow_pilot, 'workflow'),
    ) if enabled), None)
    if (tools_allowed or proposal_pilot) and (not args.relay or args.protocol_faults):
        parser.error('Pilot tool filtering requires --relay without protocol fault injection')
    if args.relay:
        relay(args.protocol_faults, tools_allowed, proposal_pilot=proposal_pilot)
    elif args.readonly_pilot:
        run_readonly_pilot(args.readonly_pilot, args.pilot_check, args.codex_project_guard)
    elif args.desktop_session:
        run_session(args.install_dir, args.protocol_faults)
    else:
        print(json.dumps(run_acceptance(args.install_dir, args.protocol_faults), ensure_ascii=False, indent=2))
