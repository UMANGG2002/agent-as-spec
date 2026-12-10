"""Capability registry endpoints: register (from MCP / OpenAPI / agent card),
search, publish (change visibility). See architecture doc's registry +
marketplace sections."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_identity
from app.auth.models import IdentityContext
from app.db import SessionLocal
from app.marketplace import service as marketplace_service
from app.registry import store as registry_store
from app.registry.adapters import agent_card_adapter, mcp_adapter, openapi_adapter
from app.registry.schemas import Capability, CapabilityKind, Visibility

router = APIRouter(prefix="/capabilities", tags=["capabilities"])


async def _db() -> AsyncSession:
    async with SessionLocal() as session:
        yield session


class RegisterMcpRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=4000)
    stdio_command: list[str] | None = None
    sse_url: str | None = None
    required_scopes: list[str] = []
    visibility: Visibility = Visibility.PRIVATE


class RegisterOpenApiRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    # Either the spec itself or where to download it from.
    spec: dict[str, Any] | None = None
    spec_url: str | None = Field(default=None, max_length=2000)
    # Defaults to the spec's first `servers` entry (resolved against spec_url).
    base_url: str | None = Field(default=None, max_length=2000)
    auth_header_name: str = "Authorization"
    # Optional credential for the backend, e.g. "Bearer sk-..." or a raw API
    # key. Stored encrypted in the vault; never returned by any endpoint.
    auth_value: str | None = Field(default=None, max_length=8000)
    required_scopes: list[str] = []
    visibility: Visibility = Visibility.PRIVATE


class RegisterAgentCardRequest(BaseModel):
    agent_base_url: str
    required_scopes: list[str] = []
    visibility: Visibility = Visibility.PRIVATE


@router.post("/mcp", response_model=Capability)
async def register_mcp(
    body: RegisterMcpRequest, identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> Capability:
    from app.config import settings
    from app.core.http import UnsafeURL, check_url

    if body.stdio_command and settings.is_production_like:
        # A stdio MCP server is a command run on OUR hosts -- remote code
        # execution by design. Only network MCP endpoints in production.
        raise HTTPException(status_code=400, detail="stdio MCP servers are not allowed; register an SSE/HTTP endpoint")
    if body.sse_url:
        try:
            await check_url(body.sse_url)
        except UnsafeURL as exc:
            raise HTTPException(status_code=400, detail=f"endpoint refused: {exc}") from exc
    capability = await mcp_adapter.introspect_and_register(
        tenant_id=identity.tenant_id,
        name=body.name,
        description=body.description,
        stdio_command=body.stdio_command,
        sse_url=body.sse_url,
        required_scopes=body.required_scopes,
        visibility=body.visibility,
    )
    await registry_store.save(session, capability)
    _audit_registration(session, identity, capability)
    await session.commit()
    return capability


@router.post("/openapi", response_model=Capability)
async def register_openapi(
    body: RegisterOpenApiRequest, identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> Capability:
    from app.core.http import UnsafeURL, check_url

    spec = body.spec
    try:
        if spec is None:
            if not body.spec_url:
                raise HTTPException(status_code=422, detail="give either 'spec' or 'spec_url'")
            spec = await openapi_adapter.fetch_spec(body.spec_url)
        base_url = body.base_url or openapi_adapter.base_url_for(spec, body.spec_url)
        if not base_url:
            raise HTTPException(status_code=422, detail="the spec has no absolute server address; give 'base_url'")
        await check_url(base_url)
    except UnsafeURL as exc:
        raise HTTPException(status_code=400, detail=f"endpoint refused: {exc}") from exc
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - a bad URL or document is the caller's input
        raise HTTPException(status_code=422, detail=f"could not read the spec: {exc}") from exc
    vault_entry_id = None
    if body.auth_value:
        from app.auth import vault

        vault_entry_id = await vault.store_secret(identity.tenant_id, body.auth_value)
    capability = openapi_adapter.capability_from_openapi(
        spec,
        tenant_id=identity.tenant_id,
        name=body.name,
        base_url=base_url,
        auth_header_name=body.auth_header_name,
        vault_entry_id=vault_entry_id,
        required_scopes=body.required_scopes,
        visibility=body.visibility,
    )
    if not capability.tools:
        raise HTTPException(status_code=422, detail="the spec has no operations")
    await registry_store.save(session, capability)
    _audit_registration(session, identity, capability)
    await session.commit()
    return capability


@router.post("/agent-card", response_model=Capability)
async def register_agent_card(
    body: RegisterAgentCardRequest, identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> Capability:
    from app.core.http import UnsafeURL

    try:
        card = await agent_card_adapter.fetch_agent_card(body.agent_base_url)
    except UnsafeURL as exc:
        raise HTTPException(status_code=400, detail=f"endpoint refused: {exc}") from exc
    card.setdefault("url", body.agent_base_url)
    capability = agent_card_adapter.capability_from_agent_card(
        card, tenant_id=identity.tenant_id, required_scopes=body.required_scopes, visibility=body.visibility
    )
    await registry_store.save(session, capability)
    _audit_registration(session, identity, capability)
    await session.commit()
    return capability


def _audit_registration(session: AsyncSession, identity: IdentityContext, capability: Capability) -> None:
    from app.core import audit

    audit.record(session, tenant_id=identity.tenant_id, actor=identity.user_id, action="capability.register",
                 resource_type="capability", resource_id=capability.id,
                 details={"kind": capability.kind.value, "visibility": capability.visibility.value})


@router.get("", response_model=list[Capability])
async def list_capabilities(
    identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> list[Capability]:
    """Everything this tenant can plan against right now -- its own
    capabilities plus anything already granted to it. For "what's registered
    already" in the config-plane UI; `search` below is for narrowing that
    down by keyword once there are more than a handful."""
    # Hot read path: served from the two-tier cache (invalidated on
    # capability save/publish and on grant decisions).
    caps = await registry_store.visible_capabilities(identity.tenant_id)
    return [caps[k] for k in sorted(caps)]


@router.get("/search")
async def search_capabilities(
    q: str = Query(max_length=500),
    kind: CapabilityKind | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    identity: IdentityContext = Depends(get_identity),
    session: AsyncSession = Depends(_db),
):
    """Keyword search over what this tenant can actually use (own +
    granted), matching capability names/descriptions and every tool's
    name/description. For everything public, granted or not, see
    GET /marketplace/discover."""
    granted = await marketplace_service.granted_capability_ids(session, identity.tenant_id)
    results = await registry_store.search(
        session, identity.tenant_id, q, kinds=[kind] if kind else None, granted_capability_ids=granted, limit=limit
    )
    return results


@router.post("/{capability_id}/publish")
async def publish_capability(
    capability_id: str,
    visibility: Visibility,
    identity: IdentityContext = Depends(get_identity),
    session: AsyncSession = Depends(_db),
) -> Capability:
    capability = await registry_store.get(session, capability_id)
    if capability is None or capability.tenant_id != identity.tenant_id:
        raise HTTPException(status_code=404, detail="capability not found")
    updated = capability.model_copy(update={"visibility": visibility})
    await registry_store.save(session, updated)
    from app.core import audit

    audit.record(session, tenant_id=identity.tenant_id, actor=identity.user_id, action="capability.publish",
                 resource_type="capability", resource_id=capability_id, details={"visibility": visibility.value})
    await session.commit()
    return updated


@router.delete("/{capability_id}", status_code=204)
async def delete_capability(
    capability_id: str,
    identity: IdentityContext = Depends(get_identity),
    session: AsyncSession = Depends(_db),
) -> None:
    """Remove a connected system this workspace owns. Refused (409) while any
    non-archived agent still calls one of its tools -- archive or edit those
    agents first, so removing a system never silently breaks a live agent.
    Marketplace grants for it are removed with it."""
    from sqlalchemy import delete, select

    from app.core import audit
    from app.marketplace.models import CapabilityGrantRow
    from app.specs.store import AgentSpecRow

    capability = await registry_store.get(session, capability_id)
    if capability is None or capability.tenant_id != identity.tenant_id:
        raise HTTPException(status_code=404, detail="capability not found")

    rows = (await session.execute(select(AgentSpecRow).where(
        AgentSpecRow.tenant_id == identity.tenant_id, AgentSpecRow.status != "archived"))).scalars().all()
    users = sorted({r.name for r in rows
                    if any((s or {}).get("capability_id") == capability_id for s in (r.data or {}).get("steps", []))})
    if users:
        raise HTTPException(status_code=409, detail=f"{capability.name} is used by {', '.join(users)}. "
                                                    "Archive those agents or remove its tools from them first.")

    await session.execute(delete(CapabilityGrantRow).where(CapabilityGrantRow.capability_id == capability_id))
    await session.execute(delete(registry_store.CapabilityRow).where(registry_store.CapabilityRow.id == capability_id))
    await registry_store.invalidate_catalog(session, identity.tenant_id)
    audit.record(session, tenant_id=identity.tenant_id, actor=identity.user_id, action="capability.delete",
                 resource_type="capability", resource_id=capability_id,
                 details={"name": capability.name, "kind": capability.kind.value, "tools": len(capability.tools)})
    await session.commit()
