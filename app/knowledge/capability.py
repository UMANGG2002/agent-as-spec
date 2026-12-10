"""The tenant's knowledge base as a capability, so retrieval is just another
tool: an agent can hold `search_knowledge` next to its API tools (RAG over
policies, rate cards, guides), and the MCP gateway serves it at
/v1/mcp/cap_kb_<tenant> like any other endpoint.

It runs in process (tool_wrapper dispatches kind=knowledge here) and only
ever reads the owning tenant's documents.
"""

from __future__ import annotations

from typing import Any

from app.registry.schemas import Capability, CapabilityKind, EndpointRef, ToolSchema

TOOL = "search_knowledge"


def capability_id(tenant_id: str) -> str:
    return f"cap_kb_{tenant_id}"


def build(tenant_id: str) -> Capability:
    return Capability(
        id=capability_id(tenant_id), tenant_id=tenant_id, kind=CapabilityKind.KNOWLEDGE, name="Knowledge base",
        description="Search this workspace's own documents: policies, rate cards, guides, playbooks.",
        endpoint_ref=EndpointRef(),
        tools=[ToolSchema(
            name=TOOL, idempotent=True,
            description="Search the company's documents (policies, rate cards, eligibility rules, guides) and "
                        "return the most relevant passages with their titles. Use it for rules, rates and "
                        "how-to questions the APIs don't answer; quote the title you relied on.",
            input_schema={"type": "object", "required": ["query"], "properties": {
                "query": {"type": "string", "description": "What to look for, in a few words",
                          "examples": ["car loan eligibility documents"]},
                "tag": {"type": "string", "description": "Only documents with this tag, e.g. finance"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 8, "default": 4,
                          "description": "How many passages to return"},
            }},
        )],
    )


async def ensure(tenant_id: str) -> Capability:
    from app.db import session_scope
    from app.registry import store as registry_store

    cap = build(tenant_id)
    async with session_scope(tenant_id=tenant_id) as session:
        if await registry_store.get(session, cap.id) is None:
            await registry_store.save(session, cap)
    return cap


def _best_passage(content: str, terms: list[str], size: int = 900) -> str:
    paragraphs = [p.strip() for p in content.split("\n") if p.strip()] or [content]
    ranked = sorted(paragraphs, key=lambda p: -sum(t in p.lower() for t in terms))
    out = ""
    for para in ranked:
        if len(out) + len(para) > size and out:
            break
        out = f"{out}\n{para}" if out else para
    return out[:size]


async def run_tool(capability: Capability, tool_name: str, args: dict[str, Any]) -> dict[str, Any]:
    from app.db import session_scope
    from app.knowledge import store

    if tool_name != TOOL:
        raise ValueError(f"unknown knowledge tool {tool_name!r}")
    query = str(args.get("query") or "").strip()
    limit = max(1, min(int(args.get("limit") or 4), 8))
    tag = str(args.get("tag") or "").strip().lower()
    async with session_scope(tenant_id=capability.tenant_id) as session:
        found = await store.search(session, capability.tenant_id, query, limit=limit * 3)
    if tag:
        found = [r for r in found if tag in [t.lower() for t in r.document.tags]] or found
    terms = store.search_terms(query)
    return {"query": query, "results": [
        {"title": r.document.title, "tags": r.document.tags, "score": round(r.score, 2),
         "passage": _best_passage(r.document.content, terms)} for r in found[:limit]]}
