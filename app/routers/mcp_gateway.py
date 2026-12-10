"""Every registered capability as a hosted MCP server.

    POST /v1/mcp/{capability_id}     MCP over Streamable HTTP (stateless JSON responses)

An OpenAPI backend registered from its spec URL is reachable here as MCP
right away: `tools/list` returns its operations with their JSON schemas,
`tools/call` runs one through the same tool wrapper every agent step uses
(guardrails, delegation, idempotency, circuit breaker, telemetry). MCP and
A2A capabilities are re-exposed the same way, so one client config reaches
any of them.

Authentication is the platform's bearer token (tenant-scoped); a tenant
reaches only capabilities it owns or was granted. A call that a platform
approval rule would pause is refused here -- there is nobody in this
protocol to approve it; run it through an agent so the approvals inbox can.
"""

from __future__ import annotations

from typing import Any

import orjson
from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse

from app.auth.models import IdentityContext
from app.auth.deps import get_identity

router = APIRouter(prefix="/v1/mcp", tags=["mcp"])
PROTOCOL_VERSION = "2025-06-18"


def _reply(msg_id: Any, *, result: Any = None, error: dict | None = None) -> JSONResponse:
    body: dict[str, Any] = {"jsonrpc": "2.0", "id": msg_id}
    if error:
        body["error"] = error
    else:
        body["result"] = result
    return JSONResponse(body)


@router.get("/{capability_id}")
async def no_stream(capability_id: str) -> Response:
    # Stateless server: no server-initiated stream (allowed by the spec).
    return Response(status_code=405, headers={"Allow": "POST"})


@router.post("/{capability_id}")
async def mcp(capability_id: str, request: Request, identity: IdentityContext = Depends(get_identity)):
    from app.registry import store as registry_store

    try:
        message = orjson.loads(await request.body())
        method = message["method"]
    except Exception:  # noqa: BLE001
        return JSONResponse({"jsonrpc": "2.0", "id": None,
                             "error": {"code": -32700, "message": "expected one JSON-RPC request"}}, status_code=400)
    msg_id = message.get("id")
    if msg_id is None:
        return Response(status_code=202)  # a notification
    capability = (await registry_store.visible_capabilities(identity.tenant_id)).get(capability_id)
    if capability is None:
        return _reply(msg_id, error={"code": -32001, "message": "capability not found or not granted"})
    params = message.get("params") or {}

    if method == "initialize":
        return _reply(msg_id, result={
            "protocolVersion": params.get("protocolVersion") or PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": capability.name, "version": "1.0"},
            "instructions": capability.description[:2000],
        })
    if method == "ping":
        return _reply(msg_id, result={})
    if method == "tools/list":
        return _reply(msg_id, result={"tools": [{
            "name": t.name, "description": t.description,
            "inputSchema": t.input_schema or {"type": "object", "properties": {}},
            "annotations": {"readOnlyHint": bool(t.idempotent)},
        } for t in capability.tools]})
    if method == "tools/call":
        name, args = params.get("name"), params.get("arguments") or {}
        if capability.tools and name not in {t.name for t in capability.tools}:
            return _reply(msg_id, error={"code": -32602, "message": f"unknown tool '{name}'"})
        ok, output = await _call(identity, capability, name, args)
        text = output if isinstance(output, str) else orjson.dumps(output, default=str).decode()
        result: dict[str, Any] = {"content": [{"type": "text", "text": text}], "isError": not ok}
        if ok and isinstance(output, (dict, list)):
            result["structuredContent"] = output if isinstance(output, dict) else {"result": output}
        return _reply(msg_id, result=result)
    return _reply(msg_id, error={"code": -32601, "message": f"method '{method}' not supported"})


async def _call(identity: IdentityContext, capability, tool_name: str, args: dict) -> tuple[bool, Any]:
    from app.auth import delegation
    from app.factory.tool_wrapper import ToolCallContext, call_capability
    from app.guardrails.plugin import guardrail_engine
    from app.guardrails.policy import resolve_policy
    from app.marketplace import service as marketplace_service

    policy = resolve_policy(tenant_id=identity.tenant_id, brand_id=identity.brand_id, capability_id=capability.id)
    needed, reason = await guardrail_engine.needs_approval_async(
        policy=policy, capability=capability, tool_name=tool_name, identity=identity)
    if needed:
        return False, f"This call needs human approval ({reason}). Run it through an agent instead."
    run_id = marketplace_service.new_run_id()
    ctx = ToolCallContext(identity=identity, run_id=run_id, policy=policy,
                          run_token=delegation.delegate_to_run(identity, run_id=run_id,
                                                               plan_scopes=tuple(capability.required_scopes)))
    result = await call_capability(capability, tool_name, args, ctx, step_id=f"mcp:{tool_name}",
                                   approval_handled=True)
    return (True, result.output) if result.ok else (False, result.error or "the call failed")
