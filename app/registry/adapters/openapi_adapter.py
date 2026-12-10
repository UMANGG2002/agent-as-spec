"""Capability <-> OpenAPI spec. Two separate things happen here, matching the
architecture doc's "OpenAPI -> MCP" section:

1. `capability_from_openapi` parses the spec into a registry `Capability`
   (one `ToolSchema` per operation) -- pure parsing, no extra dependency.
2. `build_mcp_app` turns the same spec into an actual, externally-reachable
   MCP server (via FastMCP) that other MCP clients -- not just this agent
   factory -- can call. This is the "create MCP out of that" half of the
   brief. It needs the `openapi-mcp` extra; the registry entry and internal
   execution (`build_toolset`, via ADK's own `OpenAPIToolset`) work without it.
"""

from __future__ import annotations

import uuid
from typing import Any

import httpx

from app.registry.schemas import Capability, CapabilityKind, EndpointRef, ToolSchema, Visibility

try:
    from google.adk.tools.openapi_tool import OpenAPIToolset

    _ADK_AVAILABLE = True
except ImportError:  # pragma: no cover
    _ADK_AVAILABLE = False

try:
    from fastmcp import FastMCP

    _FASTMCP_AVAILABLE = True
except ImportError:  # pragma: no cover
    _FASTMCP_AVAILABLE = False


HTTP_METHODS = ("get", "post", "put", "patch", "delete")
MAX_SPEC_BYTES = 5_000_000


def capability_from_openapi(
    spec: dict[str, Any],
    *,
    tenant_id: str,
    name: str,
    base_url: str,
    auth_header_name: str = "Authorization",
    vault_entry_id: str | None = None,
    required_scopes: list[str] | None = None,
    visibility: Visibility = Visibility.PRIVATE,
) -> Capability:
    """One tool per operation. `$ref`s are resolved, a JSON object body is
    flattened into top-level arguments (what a model fills in best), and
    each tool records how to rebuild the real HTTP request (`ToolSchema.http`)."""
    tools = []
    for path, item in spec.get("paths", {}).items():
        shared_params = item.get("parameters", [])
        for method, op in item.items():
            if method.lower() not in HTTP_METHODS or not isinstance(op, dict):
                continue
            operation_id = op.get("operationId") or f"{method}_{path}".replace("/", "_").strip("_")
            input_schema, http = _operation_schema(spec, method, path, shared_params + op.get("parameters", []),
                                                   op.get("requestBody"))
            summary = op.get("summary") or ""
            detail = op.get("description") or ""
            description = summary if not detail or detail == summary else f"{summary}. {detail}" if summary else detail
            tools.append(
                ToolSchema(
                    name=operation_id,
                    description=(description or f"{method.upper()} {path}")[:1000],
                    input_schema=input_schema,
                    idempotent=method.lower() == "get",
                    http=http,
                )
            )

    return Capability(
        id=f"cap_{uuid.uuid4().hex[:12]}",
        tenant_id=tenant_id,
        kind=CapabilityKind.OPENAPI,
        name=name,
        description=spec.get("info", {}).get("description", "") or spec.get("info", {}).get("title", ""),
        tools=tools,
        required_scopes=required_scopes or [],
        visibility=visibility,
        endpoint_ref=EndpointRef(openapi_base_url=base_url.rstrip("/")),
        auth_header_name=auth_header_name,
        vault_entry_id=vault_entry_id,
        pricing_hint=None,
    )


def _resolve(spec: dict[str, Any], node: Any, depth: int = 0) -> Any:
    """Inline local `$ref`s (bounded depth, so recursive schemas stop)."""
    if depth > 8:
        return {}
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/"):
            target: Any = spec
            for part in ref[2:].split("/"):
                target = target.get(part, {}) if isinstance(target, dict) else {}
            return _resolve(spec, target, depth + 1)
        return {k: _resolve(spec, v, depth + 1) for k, v in node.items() if k not in ("title",)}
    if isinstance(node, list):
        return [_resolve(spec, v, depth + 1) for v in node]
    return node


def _operation_schema(spec: dict[str, Any], method: str, path: str, parameters: list,
                      request_body: dict[str, Any] | None) -> tuple[dict[str, Any], dict[str, Any]]:
    properties: dict[str, Any] = {}
    required: list[str] = []
    where: dict[str, str] = {}
    for raw in parameters:
        param = _resolve(spec, raw)
        if not isinstance(param, dict) or param.get("in") not in ("path", "query", "header"):
            continue
        schema = dict(param.get("schema") or {"type": "string"})
        if param.get("description"):
            schema["description"] = param["description"]
        properties[param["name"]] = schema
        where[param["name"]] = param["in"]
        if param.get("required") or param["in"] == "path":
            required.append(param["name"])
    http: dict[str, Any] = {"method": method.upper(), "path": path, "params": where, "body": [], "body_arg": None}
    body_schema = None
    if request_body:
        body = _resolve(spec, request_body)
        body_schema = (body.get("content", {}).get("application/json") or {}).get("schema")
        if body_schema is not None and body.get("required"):
            body_required = True
        else:
            body_required = False
    if body_schema:
        fields = body_schema.get("properties") if body_schema.get("type", "object") == "object" else None
        if fields and not set(fields) & set(properties):
            properties.update(fields)
            required += [f for f in body_schema.get("required", []) if f in fields]
            http["body"] = list(fields)
        else:
            properties["body"] = body_schema
            http["body_arg"] = "body"
            if body_required:
                required.append("body")
    return {"type": "object", "properties": properties, "required": required}, http


def build_request(http: dict[str, Any], args: dict[str, Any]) -> tuple[str, str, dict, dict, Any]:
    """(method, path, query, headers, json body) for one call. Arguments the
    spec doesn't declare are still sent -- in the query string for GET and
    DELETE, in the body otherwise -- so loosely specified APIs keep working."""
    from urllib.parse import quote

    method, path = http["method"], http["path"]
    query, headers, body = {}, {}, {}
    for key, value in args.items():
        place = http["params"].get(key)
        if place == "path":
            path = path.replace("{" + key + "}", quote(str(value), safe=""))
        elif place == "query":
            if value is not None:
                query[key] = value
        elif place == "header":
            headers[key] = str(value)
        elif key == http.get("body_arg"):
            body = value
        elif key in http.get("body", []) or method not in ("GET", "DELETE"):
            if isinstance(body, dict):
                body[key] = value
        elif value is not None:
            query[key] = value
    if "{" in path:
        missing = [p for p, w in http["params"].items() if w == "path" and "{" + p + "}" in path]
        raise ValueError(f"missing path argument(s): {', '.join(missing)}")
    json_body = body if (body or method in ("POST", "PUT", "PATCH")) and method not in ("GET", "DELETE") else None
    return method, path, query, headers, json_body


def parse_spec_text(text: str) -> dict[str, Any]:
    import json

    try:
        spec = json.loads(text)
    except json.JSONDecodeError:
        import yaml

        spec = yaml.safe_load(text)
    if not isinstance(spec, dict) or "paths" not in spec:
        raise ValueError("not an OpenAPI document (it has no 'paths')")
    if "swagger" in spec:
        raise ValueError("Swagger 2.0 is not supported; convert it to OpenAPI 3")
    return spec


async def fetch_spec(url: str) -> dict[str, Any]:
    """Download a spec through the SSRF-guarded shared client."""
    from app.core import http as http_core

    await http_core.check_url(url)
    resp = await http_core.client().get(url, headers={"Accept": "application/json, application/yaml, */*"})
    if resp.is_redirect:
        raise ValueError(f"the spec URL redirects to {resp.headers.get('location')}; use that URL")
    resp.raise_for_status()
    if len(resp.content) > MAX_SPEC_BYTES:
        raise ValueError("the spec is larger than 5 MB")
    return parse_spec_text(resp.text)


def base_url_for(spec: dict[str, Any], spec_url: str | None) -> str | None:
    """The API's address from the spec's first `servers` entry, resolved
    against where the spec was downloaded from."""
    from urllib.parse import urljoin

    servers = spec.get("servers") or []
    server = servers[0].get("url", "") if servers and isinstance(servers[0], dict) else ""
    if server.startswith(("http://", "https://")):
        return server.rstrip("/")
    if spec_url:
        return urljoin(spec_url, server or "/").rstrip("/")
    return None


def build_toolset(capability: Capability, spec: dict[str, Any], *, bearer_token: str | None = None):
    """Internal execution path: ADK calls the API directly via
    `OpenAPIToolset`, no separate MCP process required."""
    if not _ADK_AVAILABLE:
        raise RuntimeError("google-adk is not installed; run `pip install capability-marketplace[adk]`")

    client = httpx.AsyncClient(base_url=capability.endpoint_ref.openapi_base_url or "")
    if bearer_token:
        client.headers[capability.auth_header_name or "Authorization"] = f"Bearer {bearer_token}"
    return OpenAPIToolset(spec_dict=spec, tool_filter=[t.name for t in capability.tools])


def build_mcp_app(spec: dict[str, Any], *, name: str, base_url: str, bearer_token: str | None = None):
    """External-facing path: an actual MCP server generated from the spec,
    mountable as its own ASGI app (e.g. under
    `/mcp/{capability_id}` in app/main.py) so other tenants' agents -- or any
    MCP client -- can reach this capability directly over the protocol.

    `base_url` is the real backend FastMCP forwards each generated tool call
    to (the same REST API `capability_from_openapi` would point an OPENAPI
    capability's `openapi_base_url` at) -- without it, the httpx client
    FastMCP calls through has nothing to resolve the spec's relative paths
    against, and every tool call fails outright. See
    `app/testing/mcp_demo_server.py` for this wired up against a real
    backend end to end."""
    if not _FASTMCP_AVAILABLE:
        raise RuntimeError("fastmcp is not installed; run `pip install capability-marketplace[openapi-mcp]`")

    headers = {"Authorization": f"Bearer {bearer_token}"} if bearer_token else {}
    client = httpx.AsyncClient(base_url=base_url, headers=headers)
    return FastMCP.from_openapi(openapi_spec=spec, client=client, name=name)


def _params_to_json_schema(parameters: list[dict[str, Any]], request_body: dict[str, Any] | None) -> dict[str, Any]:
    properties: dict[str, Any] = {}
    required: list[str] = []
    for param in parameters:
        properties[param["name"]] = param.get("schema", {"type": "string"})
        if param.get("required"):
            required.append(param["name"])
    if request_body:
        content = request_body.get("content", {})
        json_schema = content.get("application/json", {}).get("schema")
        if json_schema:
            properties["body"] = json_schema
    return {"type": "object", "properties": properties, "required": required}
