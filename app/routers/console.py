"""Read models for the operator console (app/static/index.html): one call
per screen instead of a dozen. All tenant-scoped; nothing here writes.

    GET /v1/console/whoami      identity, tier limits, platform flags
    GET /v1/console/overview    the dashboard: runs, latency, tokens, approvals, evals, agents
    GET /v1/console/catalog     every tool this tenant can use, and which agents use it
    GET /v1/console/audit       the tenant's audit trail, newest first
    GET /v1/console/topology    the agent map: entry points -> router -> agents -> systems -> tools
    GET /v1/console/meta        unauthenticated: what the sign-in screen needs to know
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from app.auth.deps import get_identity
from app.auth.models import IdentityContext
from app.config import settings
from app.db import session_scope

router = APIRouter(prefix="/v1/console", tags=["console"])


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def model_mode() -> str:
    from app.sessions import runner

    if runner.model_override is not None:
        return "demo" if type(runner.model_override).__name__ == "DemoBrainLlm" else "scripted"
    return "live" if settings.planner_is_live else "none"


@router.get("/whoami")
async def whoami(identity: IdentityContext = Depends(get_identity)) -> dict:
    from app.tenancy.service import get_limits

    limits = await get_limits(identity.tenant_id)
    return {
        "tenant_id": identity.tenant_id, "user_id": identity.user_id, "scopes": list(identity.scopes),
        "limits": limits.to_dict(), "environment": settings.environment, "runner_mode": settings.runner_mode,
        "model": model_mode(), "model_name": settings.llm_model_name or settings.gemini_model,
        "max_tools_per_agent": settings.max_tools_per_agent, "demo": settings.demo_enabled,
        "public_base_url": settings.public_base_url,
    }


@router.get("/overview")
async def overview(days: int = Query(14, ge=1, le=90), identity: IdentityContext = Depends(get_identity)) -> dict:
    from app.core.audit import AuditLogRow
    from app.evals import store as eval_store
    from app.registry import store as registry_store
    from app.runtime.approvals import ApprovalRow
    from app.scheduling.models import ScheduleRow
    from app.sessions.models import ChatSessionRow, InvocationRow
    from app.specs import store as specs_store

    tenant = identity.tenant_id
    since = datetime.now(timezone.utc) - timedelta(days=days)
    async with session_scope(tenant_id=tenant) as db:
        invocations = (await db.execute(select(InvocationRow).where(
            InvocationRow.tenant_id == tenant, InvocationRow.enqueued_at >= since)
            .order_by(InvocationRow.enqueued_at.desc()).limit(5000))).scalars().all()
        sessions = {s.session_id: s for s in (await db.execute(select(ChatSessionRow).where(
            ChatSessionRow.tenant_id == tenant).order_by(ChatSessionRow.created_at.desc()).limit(5000))).scalars()}
        approvals = (await db.execute(select(ApprovalRow).where(ApprovalRow.tenant_id == tenant)
                                      .order_by(ApprovalRow.requested_at.desc()).limit(500))).scalars().all()
        schedules = (await db.execute(select(ScheduleRow).where(ScheduleRow.tenant_id == tenant))).scalars().all()
        audit_rows = (await db.execute(select(AuditLogRow).where(AuditLogRow.tenant_id == tenant)
                                       .order_by(AuditLogRow.created_at.desc()).limit(8))).scalars().all()

    agents = await specs_store.lifecycle(tenant)
    names = {k: v["name"] for k, v in agents.items()}
    names["spec_test_agent"] = "Router"
    caps = await registry_store.visible_capabilities(tenant)

    status = Counter(i.status for i in invocations)
    latencies = sorted((_aware(i.finished_at) - _aware(i.started_at)).total_seconds() * 1000
                       for i in invocations if i.finished_at and i.started_at)
    pct = lambda p: round(latencies[min(len(latencies) - 1, int(p * (len(latencies) - 1)))]) if latencies else None  # noqa: E731
    daily: dict[str, Counter] = defaultdict(Counter)
    per_agent: dict[str, Counter] = defaultdict(Counter)
    for inv in invocations:
        day = _aware(inv.enqueued_at).date().isoformat()
        bucket = "ok" if inv.status == "succeeded" else "failed" if inv.status in ("failed", "cancelled") else "other"
        daily[day][bucket] += 1
        spec_id = sessions[inv.session_id].spec_id if inv.session_id in sessions else "?"
        per_agent[spec_id]["runs"] += 1
        per_agent[spec_id]["failed"] += inv.status == "failed"
        per_agent[spec_id]["tokens"] += (inv.tokens_in or 0) + (inv.tokens_out or 0)
    today = datetime.now(timezone.utc).date()
    series = [{"date": (today - timedelta(days=d)).isoformat(),
               **{k: daily[(today - timedelta(days=d)).isoformat()][k] for k in ("ok", "failed", "other")}}
              for d in range(days - 1, -1, -1)]
    finished = status["succeeded"] + status["failed"]
    approval_status = Counter(a.status for a in approvals)
    eval_runs = await eval_store.list_runs(tenant, limit=10)

    return {
        "window_days": days,
        "model": model_mode(),
        "invocations": {
            "total": len(invocations), "by_status": dict(status),
            "success_rate": status["succeeded"] / finished if finished else None,
            "p50_ms": pct(0.5), "p95_ms": pct(0.95),
            "tokens_in": sum(i.tokens_in or 0 for i in invocations),
            "tokens_out": sum(i.tokens_out or 0 for i in invocations),
            "daily": series,
            "recent": [{"invocation_id": i.invocation_id, "session_id": i.session_id, "status": i.status,
                        "agent": names.get(sessions[i.session_id].spec_id, sessions[i.session_id].spec_id)
                        if i.session_id in sessions else "?",
                        "at": _aware(i.enqueued_at).isoformat(), "error": (i.error or "")[:200],
                        "ms": round((_aware(i.finished_at) - _aware(i.started_at)).total_seconds() * 1000)
                        if i.finished_at and i.started_at else None} for i in invocations[:12]],
        },
        "agents": {
            "by_status": dict(Counter(v["status"] for v in agents.values())),
            "top": sorted(({"spec_id": k, "name": names.get(k, k), **v} for k, v in per_agent.items()),
                          key=lambda a: -a["runs"])[:8],
        },
        "sessions": len(sessions),
        "capabilities": {"total": len(caps), "tools": sum(len(c.tools) for c in caps.values()),
                         "owned": sum(c.tenant_id == tenant for c in caps.values()),
                         "by_kind": dict(Counter(c.kind.value for c in caps.values()))},
        "approvals": {"by_status": dict(approval_status),
                      "pending": [{"approval_id": a.id, "spec_name": a.spec_name, "tool_name": a.tool_name,
                                   "reasons": a.reasons, "requested_at": _aware(a.requested_at).isoformat()}
                                  for a in approvals if a.status == "pending"][:8]},
        "evals": {"recent": eval_runs[:6],
                  "latest_pass_rate": eval_runs[0]["pass_rate"] if eval_runs else None},
        "schedules": {"active": sum(s.status == "active" for s in schedules),
                      "next": min((_aware(s.next_run_at).isoformat() for s in schedules if s.status == "active"),
                                  default=None)},
        "audit": [{"action": a.action, "actor": a.actor, "resource_type": a.resource_type,
                   "resource_id": a.resource_id, "at": _aware(a.created_at).isoformat()} for a in audit_rows],
    }


@router.get("/meta")
async def meta() -> dict:
    """For the sign-in screen, before there is a token: nothing tenant-specific."""
    return {"environment": settings.environment, "demo": settings.demo_enabled,
            "access_code_required": bool(settings.demo_access_code) and not settings.is_production_like,
            "dev_sign_in": not settings.is_production_like}


@router.get("/topology")
async def topology(days: int = Query(7, ge=1, le=90), identity: IdentityContext = Depends(get_identity)) -> dict:
    """How the workspace's agents are wired: which entry points reach the
    router, which agents it can hand work to, and which systems and tools
    each agent is allowed to touch. Paused/archived agents are included but
    marked unroutable."""
    from app.registry import store as registry_store
    from app.scheduling.models import ScheduleRow
    from app.sessions.agent_cache import ROUTER_ID
    from app.sessions.models import ChatSessionRow, InvocationRow
    from app.specs import store as specs_store

    tenant = identity.tenant_id
    since = datetime.now(timezone.utc) - timedelta(days=days)
    async with session_scope(tenant_id=tenant) as db:
        schedules = (await db.execute(select(ScheduleRow).where(ScheduleRow.tenant_id == tenant))).scalars().all()
        rows = (await db.execute(select(InvocationRow.status, ChatSessionRow.spec_id)
                                 .join(ChatSessionRow, ChatSessionRow.session_id == InvocationRow.session_id)
                                 .where(InvocationRow.tenant_id == tenant, InvocationRow.enqueued_at >= since)
                                 .limit(20000))).all()
    runs: dict[str, Counter] = defaultdict(Counter)
    for status, spec_id in rows:
        runs[spec_id]["runs"] += 1
        runs[spec_id]["failed"] += status == "failed"
    sched_by_spec = Counter(s.spec_id for s in schedules if s.status == "active")

    caps = await registry_store.visible_capabilities(tenant)
    used: dict[tuple[str, str], set[str]] = defaultdict(set)
    agents = []
    for spec_id, v in (await specs_store.lifecycle(tenant)).items():
        spec = v["spec"]
        policy = spec.runtime.tool_policy
        gated = set(policy.require_approval_before or [])
        for rule in getattr(policy, "rules", None) or []:
            effect = getattr(rule.effect, "value", rule.effect)
            if effect in ("require_approval", "deny"):
                gated.update(getattr(rule, "tools", None) or ["*"])
        tools = []
        for step in spec.steps:
            if not step.capability_id:
                continue  # a human-approval step: no system behind it
            cap = caps.get(step.capability_id) or spec.capability_snapshots.get(step.capability_id)
            tool = step.tool_name or (cap.tools[0].name if cap and cap.tools else "")
            if v["status"] == "active":
                used[(step.capability_id, tool)].add(spec_id)
            tools.append({"step": step.step_id, "capability_id": step.capability_id, "tool": tool,
                          "mode": getattr(step, "argument_mode", "fixed"),
                          "gated": bool({"*", step.step_id, f"step_{step.step_id}", tool} & gated)})
        agents.append({
            "spec_id": spec_id, "name": v["name"], "status": v["status"], "version": v["version"],
            "goal": spec.goal, "pattern": spec.runtime.pattern,
            "kind": "assistant" if any(t["mode"] == "model" for t in tools) else "runbook",
            "approval_channel": getattr(policy, "approval_channel", "chat"),
            "routable": v["status"] == "active", "tools": tools,
            "runs": runs[spec_id]["runs"], "failed": runs[spec_id]["failed"],
            "schedules": sched_by_spec[spec_id], "updated_at": _aware(v["updated_at"]).isoformat(),
        })
    base = settings.public_base_url.rstrip("/")
    systems = []
    for cap in caps.values():
        reachable = sum(bool(used.get((cap.id, t.name))) for t in cap.tools)
        if not reachable and cap.tenant_id != tenant:
            continue  # someone else's listing nobody here uses yet: that's the marketplace, not the map
        systems.append({
            "capability_id": cap.id, "name": cap.name, "kind": cap.kind.value, "owned": cap.tenant_id == tenant,
            "tools_total": len(cap.tools), "tools_reachable": reachable,
            "mcp_url": f"{base}/v1/mcp/{cap.id}",
            "tools": [{"tool": t.name, "read_only": t.idempotent, "method": (t.http or {}).get("method"),
                       "path": (t.http or {}).get("path"), "used_by": sorted(used.get((cap.id, t.name), ()))}
                      for t in cap.tools],
        })
    systems.sort(key=lambda c: (-c["tools_reachable"], c["name"]))
    active = [a for a in agents if a["routable"]]
    return {
        "max_tools_per_agent": settings.max_tools_per_agent,
        "window_days": days,
        "router": {"id": ROUTER_ID, "name": "Router", "agents": len(active),
                   "runs": runs[ROUTER_ID]["runs"], "failed": runs[ROUTER_ID]["failed"],
                   "schedules": sched_by_spec[ROUTER_ID]},
        "entry": {"schedules": sum(sched_by_spec.values()), "mcp_servers": len(systems)},
        "agents": agents,
        "systems": systems,
        "totals": {"agents_active": len(active), "agents": len(agents), "systems": len(systems),
                   "tools": sum(s["tools_total"] for s in systems),
                   "tools_reachable": sum(s["tools_reachable"] for s in systems),
                   "gated": sum(t["gated"] for a in active for t in a["tools"])},
    }


@router.get("/catalog")
async def catalog(identity: IdentityContext = Depends(get_identity)) -> list[dict]:
    from app.registry import store as registry_store
    from app.specs import store as specs_store

    used: dict[tuple[str, str], list[str]] = defaultdict(list)
    for spec in await specs_store.list_specs(identity.tenant_id):
        for step in spec.steps:
            cap = spec.capability_snapshots.get(step.capability_id)
            tool = step.tool_name or (cap.tools[0].name if cap and cap.tools else "")
            used[(step.capability_id, tool)].append(spec.name)
    out = []
    for cap in (await registry_store.visible_capabilities(identity.tenant_id)).values():
        for tool in cap.tools:
            out.append({
                "capability_id": cap.id, "capability": cap.name, "kind": cap.kind.value,
                "owned": cap.tenant_id == identity.tenant_id, "visibility": cap.visibility.value,
                "tool": tool.name, "description": tool.description, "read_only": tool.idempotent,
                "method": (tool.http or {}).get("method"), "path": (tool.http or {}).get("path"),
                "input_schema": tool.input_schema,
                "used_by": sorted(set(used.get((cap.id, tool.name), []))),
            })
    return sorted(out, key=lambda t: (t["capability"], t["tool"]))


@router.get("/audit")
async def audit_log(limit: int = Query(100, ge=1, le=500), action: str | None = None,
                    identity: IdentityContext = Depends(get_identity)) -> list[dict]:
    from app.core.audit import AuditLogRow

    stmt = select(AuditLogRow).where(AuditLogRow.tenant_id == identity.tenant_id)
    if action:
        stmt = stmt.where(AuditLogRow.action.startswith(action))
    async with session_scope(tenant_id=identity.tenant_id) as db:
        rows = (await db.execute(stmt.order_by(AuditLogRow.created_at.desc()).limit(limit))).scalars().all()
    return [{"id": r.id, "at": _aware(r.created_at).isoformat(), "actor": r.actor, "action": r.action,
             "resource_type": r.resource_type, "resource_id": r.resource_id, "request_id": r.request_id,
             "details": r.details} for r in rows]
