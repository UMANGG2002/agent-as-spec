"""Evaluation API (tenant-scoped).

    GET    /v1/evals/sets                      list sets
    PUT    /v1/evals/sets/{id}                 create/replace a set (cases inline)
    GET    /v1/evals/sets/{id}                 one set
    DELETE /v1/evals/sets/{id}
    POST   /v1/evals/sets/{id}/import          JSONL body -> cases (upsert)
    GET    /v1/evals/sets/{id}/export          JSONL
    POST   /v1/evals/sets/generate             synthetic cases from approved specs
    POST   /v1/evals/sets/{id}/promote         a real session -> draft golden case
    POST   /v1/evals/sets/{id}/runs            run it now (<= 50 cases; use the CLI for more)
    GET    /v1/evals/runs                      history; GET /v1/evals/runs/{run}; POST .../baseline
    POST   /v1/evals/planner/runs              evaluate the planner (generated or given cases)
    GET    /v1/evals/specs/{spec_id}/status    latest auto-eval gate for a spec
    GET    /v1/evals/online                    sampled live-traffic scores + worst conversations

Running needs the `eval:run` scope (or `*`) and a model: the live one, or
`"model": "scripted"` outside staging/production. The agents run in the
CALLER's tenant with the caller's scopes (as the synthetic user `eval-bot`) -- an eval never
gets more access than its caller.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.auth.deps import get_identity
from app.auth.models import IdentityContext
from app.config import settings
from app.evals import auto, generator, golden, judges, online, planner_eval, service, store
from app.evals.schemas import EvalCase, EvalSet

router = APIRouter(prefix="/v1/evals", tags=["evals"])
MAX_API_CASES = 50


def _can_run(identity: IdentityContext) -> None:
    if not identity.has_scope("eval:run"):
        raise HTTPException(403, "running evals needs the 'eval:run' scope")


def _eval_identity(identity: IdentityContext) -> IdentityContext:
    return service.eval_identity(identity.tenant_id, scopes=identity.scopes)


def _model(name: str):
    if name == "scripted":
        if settings.is_production_like:
            raise HTTPException(400, "the scripted model is not available in staging/production")
        from app.testing.scripted_llm import ScriptedToolCallingLlm

        return ScriptedToolCallingLlm()
    if not settings.planner_is_live:
        raise HTTPException(409, "no live model is configured (set GOOGLE_API_KEY or LLM_BASE_URL/LLM_API_KEY), "
                                 "or pass model='scripted' in a non-production environment")
    return settings.live_model


class SetBody(BaseModel):
    note: str = ""
    name: str
    description: str = ""
    kind: str = "golden"
    cases: list[EvalCase] = Field(default_factory=list)


class GenerateBody(BaseModel):
    set_id: str | None = None  # default: "synthetic-<tenant>" (set ids are global)
    spec_ids: list[str] | None = None
    include_router: bool = True


class PromoteBody(BaseModel):
    session_id: str
    case_id: str | None = None


class RunBody(BaseModel):
    version: int | None = None  # dataset version to run; default: the pinned one, else the latest
    model: str = "live"  # live | scripted
    judge: bool = True
    tags: list[str] | None = None
    trigger: str = "manual"
    compare_to_baseline: bool = True


class PlannerRunBody(BaseModel):
    cases: list[planner_eval.PlannerCase] | None = None  # None = generate one retrieval case per capability
    limit: int = 20


@router.get("/sets")
async def list_sets(spec_id: str | None = None, identity: IdentityContext = Depends(get_identity)):
    return await store.list_sets(identity.tenant_id, spec_id)


@router.put("/sets/{set_id}")
async def put_set(set_id: str, body: SetBody, identity: IdentityContext = Depends(get_identity)):
    ids = [c.case_id for c in body.cases]
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "duplicate case_id")
    s = EvalSet(set_id=set_id, tenant_id=identity.tenant_id, name=body.name, description=body.description,
                kind=body.kind, cases=body.cases)  # type: ignore[arg-type]
    try:
        return await store.save_set(s, author=identity.user_id, note=body.note or "saved")
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.get("/sets/{set_id}")
async def get_set(set_id: str, version: int | None = None, identity: IdentityContext = Depends(get_identity)):
    s = await store.get_set(identity.tenant_id, set_id, version)
    if s is None:
        raise HTTPException(404, "eval set not found")
    return s


@router.delete("/sets/{set_id}", status_code=204)
async def delete_set(set_id: str, identity: IdentityContext = Depends(get_identity)):
    if not await store.delete_set(identity.tenant_id, set_id):
        raise HTTPException(404, "eval set not found")


@router.post("/sets/{set_id}/import")
async def import_jsonl(set_id: str, request: Request, name: str | None = None,
                       identity: IdentityContext = Depends(get_identity)):
    """Body: JSONL, one EvalCase per line. `name` (query param) only takes
    effect the first time a given set_id is created; it's ignored on a
    later import into a set that already exists."""
    try:
        parsed = golden.load_jsonl((await request.body()).decode(), tenant_id=identity.tenant_id, set_id=set_id,
                                   name=name)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    try:
        s = await golden.add_cases(identity.tenant_id, set_id, parsed.cases, name=name, author=identity.user_id,
                                  note=f"uploaded {len(parsed.cases)} case(s)")
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}


@router.get("/sets/{set_id}/export", response_class=PlainTextResponse)
async def export_jsonl(set_id: str, identity: IdentityContext = Depends(get_identity)):
    s = await store.get_set(identity.tenant_id, set_id)
    if s is None:
        raise HTTPException(404, "eval set not found")
    return golden.dump_jsonl(s)


@router.post("/sets/generate")
async def generate(body: GenerateBody, identity: IdentityContext = Depends(get_identity)):
    from app.specs import store as specs_store

    specs = await specs_store.list_specs(identity.tenant_id)
    if body.spec_ids:
        specs = [s for s in specs if s.spec_id in set(body.spec_ids)]
    if not specs:
        raise HTTPException(404, "no approved specs to generate cases from")
    try:
        s = await store.save_set(generator.generate_set(identity.tenant_id, specs,
                                                        set_id=body.set_id or f"synthetic-{identity.tenant_id}",
                                                        include_router=body.include_router))
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}


@router.post("/sets/{set_id}/promote")
async def promote(set_id: str, body: PromoteBody, identity: IdentityContext = Depends(get_identity)):
    try:
        case = await golden.promote_session(identity.tenant_id, body.session_id, case_id=body.case_id, set_id=set_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return case


@router.post("/sets/{set_id}/runs")
async def run(set_id: str, body: RunBody, identity: IdentityContext = Depends(get_identity)):
    _can_run(identity)
    meta = await store.set_meta(identity.tenant_id, set_id)
    if meta is None:
        raise HTTPException(404, "eval set not found")
    s = await store.get_set(identity.tenant_id, set_id, body.version or meta["pinned_version"])
    if s is None:
        raise HTTPException(404, f"version {body.version} of this set not found")
    if len(s.cases) > MAX_API_CASES:
        raise HTTPException(413, f"{len(s.cases)} cases is more than the API runs inline ({MAX_API_CASES}); "
                                 "use scripts/eval.py or pass tags to run a subset")
    model = _model(body.model)
    report = await service.run_set(s, _eval_identity(identity), model=model,
                                   judge=judges.get_judge() if body.judge else None, trigger=body.trigger,
                                   compare_to_baseline=body.compare_to_baseline, tags=body.tags)
    return report


@router.get("/runs")
async def list_runs(set_id: str | None = None, limit: int = 30, identity: IdentityContext = Depends(get_identity)):
    return await store.list_runs(identity.tenant_id, set_id, limit)


@router.get("/runs/{run_id}")
async def get_run(run_id: str, identity: IdentityContext = Depends(get_identity)):
    r = await store.get_run(identity.tenant_id, run_id)
    if r is None:
        raise HTTPException(404, "eval run not found")
    return r


@router.post("/runs/{run_id}/baseline")
async def make_baseline(run_id: str, identity: IdentityContext = Depends(get_identity)):
    _can_run(identity)
    if not await store.set_baseline(identity.tenant_id, run_id):
        raise HTTPException(404, "eval run not found")
    return {"run_id": run_id, "is_baseline": True}


@router.post("/planner/runs")
async def run_planner(body: PlannerRunBody = Body(default_factory=PlannerRunBody),
                      identity: IdentityContext = Depends(get_identity)):
    _can_run(identity)
    cases = body.cases
    if cases is None:
        from app.registry import store as registry_store

        cases = planner_eval.generate_planner_cases(await registry_store.visible_capabilities(identity.tenant_id),
                                                    tenant_id=identity.tenant_id, limit=body.limit)
    if not cases:
        raise HTTPException(404, "no capabilities to build planner cases from")
    return await planner_eval.run_planner_cases(_eval_identity(identity), cases[:MAX_API_CASES])


@router.get("/specs/{spec_id}/status")
async def spec_status(spec_id: str, identity: IdentityContext = Depends(get_identity)):
    return await auto.spec_status(identity.tenant_id, spec_id)


@router.get("/online")
async def online_summary(spec_id: str | None = None, identity: IdentityContext = Depends(get_identity)):
    return await online.summary(identity.tenant_id, spec_id)


# -- versions ------------------------------------------------------------------------


class NoteBody(BaseModel):
    note: str = ""


class PinBody(BaseModel):
    version: int | None = None  # None = unpin (runs use the latest version)


class CaseBody(BaseModel):
    case: EvalCase
    note: str = ""


@router.get("/sets/{set_id}/versions")
async def list_versions(set_id: str, identity: IdentityContext = Depends(get_identity)):
    if await store.set_meta(identity.tenant_id, set_id) is None:
        raise HTTPException(404, "eval set not found")
    return await store.list_versions(identity.tenant_id, set_id)


@router.get("/sets/{set_id}/diff")
async def diff(set_id: str, a: int, b: int, identity: IdentityContext = Depends(get_identity)):
    """What changed from version `a` to version `b`, case by case."""
    va, vb = await store.get_set(identity.tenant_id, set_id, a), await store.get_set(identity.tenant_id, set_id, b)
    if va is None or vb is None:
        raise HTTPException(404, "version not found")
    ca = {c.case_id: c.model_dump(mode="json") for c in va.cases}
    cb = {c.case_id: c.model_dump(mode="json") for c in vb.cases}
    changes = store.diff_cases(list(ca.values()), list(cb.values()))
    return {"a": a, "b": b, **changes,
            "details": {cid: {"before": ca[cid], "after": cb[cid]} for cid in changes["modified"]},
            "added_cases": [cb[c] for c in changes["added"]], "removed_cases": [ca[c] for c in changes["removed"]]}


@router.post("/sets/{set_id}/versions/{version}/restore")
async def restore(set_id: str, version: int, identity: IdentityContext = Depends(get_identity)):
    old = await store.get_set(identity.tenant_id, set_id, version)
    if old is None:
        raise HTTPException(404, "version not found")
    s = await store.save_set(old, author=identity.user_id, note=f"restored from v{version}")
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}


@router.post("/sets/{set_id}/pin")
async def pin(set_id: str, body: PinBody, identity: IdentityContext = Depends(get_identity)):
    try:
        if not await store.pin_version(identity.tenant_id, set_id, body.version):
            raise HTTPException(404, "eval set not found")
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"set_id": set_id, "pinned_version": body.version}


@router.put("/sets/{set_id}/cases/{case_id}")
async def upsert_case(set_id: str, case_id: str, body: CaseBody, identity: IdentityContext = Depends(get_identity)):
    """Add or edit one case; saves a new version. An edited synthetic case
    becomes a golden one, so regeneration never overwrites a person's edit."""
    s = await store.get_set(identity.tenant_id, set_id)
    if s is None:
        raise HTTPException(404, "eval set not found")
    case = body.case.model_copy(update={"case_id": case_id})
    if case.source == "synthetic":
        case.source = "golden"
    existed = any(c.case_id == case_id for c in s.cases)
    s.cases = [case if c.case_id == case_id else c for c in s.cases] + ([] if existed else [case])
    if s.kind == "synthetic":
        s.kind = "mixed"
    s = await store.save_set(s, author=identity.user_id, note=body.note or f"{'edited' if existed else 'added'} {case_id}")
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}


@router.delete("/sets/{set_id}/cases/{case_id}")
async def delete_case(set_id: str, case_id: str, identity: IdentityContext = Depends(get_identity)):
    s = await store.get_set(identity.tenant_id, set_id)
    if s is None or not any(c.case_id == case_id for c in s.cases):
        raise HTTPException(404, "case not found")
    s.cases = [c for c in s.cases if c.case_id != case_id]
    s = await store.save_set(s, author=identity.user_id, note=f"removed {case_id}")
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}


@router.get("/sets/{set_id}/case-health")
async def case_health(set_id: str, runs: int = 10, identity: IdentityContext = Depends(get_identity)):
    return await store.case_health(identity.tenant_id, set_id, min(max(runs, 2), 30))


# -- per-agent datasets ---------------------------------------------------------------


async def _knowledge(tenant_id: str) -> list[dict]:
    from app.db import session_scope
    from app.knowledge import store as kb

    async with session_scope(tenant_id=tenant_id) as db:
        docs = await kb.list_for_tenant(db, tenant_id, limit=500)
    # One representative section per file / note, so questions spread across documents.
    seen, out = set(), []
    for d in sorted(docs, key=lambda d: d.created_at):
        key = next((t for t in (d.tags or []) if t.startswith("file:")), d.id)
        if key not in seen and len(d.content) > 80:
            seen.add(key)
            out.append({"title": d.title, "content": d.content})
    return out


async def _agent(identity: IdentityContext, spec_id: str):
    from app.specs import store as specs_store

    spec = await specs_store.get_spec(spec_id, tenant_id=identity.tenant_id)
    if spec is None:
        raise HTTPException(404, "agent not found")
    return spec


@router.get("/agents")
async def agent_datasets(identity: IdentityContext = Depends(get_identity)):
    """Every active agent with its dataset: version, pinned version, size,
    and the latest run's pass rate."""
    from app.evals import agent_dataset
    from app.specs import store as specs_store

    sets = {s["set_id"]: s for s in await store.list_sets(identity.tenant_id)}
    out = []
    for spec in await specs_store.list_specs(identity.tenant_id):
        sid = agent_dataset.set_id_for(spec.spec_id)
        meta = sets.get(sid)
        last = (await store.list_runs(identity.tenant_id, sid, 1)) if meta else []
        out.append({"spec_id": spec.spec_id, "name": spec.name, "version": spec.version, "set_id": sid,
                    "dataset": meta, "last_run": last[0] if last else None})
    return out


class AgentGenerateBody(BaseModel):
    note: str = ""


@router.post("/agents/{spec_id}/dataset")
async def ensure_agent_dataset(spec_id: str, identity: IdentityContext = Depends(get_identity)):
    """Create the agent's dataset if it doesn't exist yet, seeded with
    generated cases. Idempotent."""
    from app.evals import agent_dataset

    spec = await _agent(identity, spec_id)
    sid = agent_dataset.set_id_for(spec_id)
    if await store.set_meta(identity.tenant_id, sid) is None:
        s = agent_dataset.merge(None, agent_dataset.generate(spec, await _knowledge(identity.tenant_id)),
                                tenant_id=identity.tenant_id, spec=spec)
        await store.save_set(s, author=identity.user_id, note="created with generated cases")
    return await store.set_meta(identity.tenant_id, sid)


@router.post("/agents/{spec_id}/generate")
async def regenerate(spec_id: str, body: AgentGenerateBody = Body(default_factory=AgentGenerateBody),
                     identity: IdentityContext = Depends(get_identity)):
    """Regenerate the synthetic cases from the agent's current version.
    Cases people created or edited are kept untouched."""
    from app.evals import agent_dataset

    spec = await _agent(identity, spec_id)
    sid = agent_dataset.set_id_for(spec_id)
    existing = await store.get_set(identity.tenant_id, sid)
    s = agent_dataset.merge(existing, agent_dataset.generate(spec, await _knowledge(identity.tenant_id)),
                            tenant_id=identity.tenant_id, spec=spec)
    s = await store.save_set(s, author=identity.user_id, note=body.note or f"regenerated from {spec.name} v{spec.version}")
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}


@router.get("/agents/{spec_id}/coverage")
async def agent_coverage(spec_id: str, version: int | None = None, identity: IdentityContext = Depends(get_identity)):
    from app.evals import agent_dataset

    spec = await _agent(identity, spec_id)
    s = await store.get_set(identity.tenant_id, agent_dataset.set_id_for(spec_id), version)
    if s is None:
        raise HTTPException(404, "this agent has no dataset yet")
    titles = [d["title"].split("·")[-1].strip() for d in await _knowledge(identity.tenant_id)] \
        if any("knowledge" in (st.tool_name or "") for st in spec.steps) else []
    return agent_dataset.coverage(spec, s.cases, titles)


class ProposeBody(BaseModel):
    scenarios: list[str] = Field(default_factory=list, description="Your example scenarios / customer requests")
    builtin: bool = True  # include the built-in categories (tools, policy, knowledge, security...)
    use_real_data: bool = True  # fill in values from recent conversations and runs


class ApproveBody(BaseModel):
    cases: list[EvalCase]
    note: str = ""


@router.post("/agents/{spec_id}/propose")
async def propose_cases(spec_id: str, body: ProposeBody, identity: IdentityContext = Depends(get_identity)):
    """Draft cases from the agent's tools, prompt and rules, your knowledge
    documents, real data values and your example scenarios. Nothing is saved:
    approve the ones you want with POST .../approve."""
    from app.evals import agent_dataset

    spec = await _agent(identity, spec_id)
    knowledge = await _knowledge(identity.tenant_id) if any("knowledge" in (st.tool_name or "") for st in spec.steps) else []
    real = await agent_dataset.harvest(identity.tenant_id, spec) if body.use_real_data else {}
    cases = agent_dataset.propose(spec, knowledge=knowledge, real=real, scenarios=body.scenarios[:30], builtin=body.builtin)
    existing = await store.get_set(identity.tenant_id, agent_dataset.set_id_for(spec_id))
    have = {c.case_id: c for c in (existing.cases if existing else [])}
    return {"context": agent_dataset.context_summary(spec, knowledge, real),
            "cases": [{**c.model_dump(mode="json"),
                       "status": "new" if c.case_id not in have else
                                 ("unchanged" if have[c.case_id].messages == c.messages
                                  and have[c.case_id].expectations == c.expectations else "updated")}
                      for c in cases]}


@router.post("/agents/{spec_id}/approve")
async def approve_cases(spec_id: str, body: ApproveBody, identity: IdentityContext = Depends(get_identity)):
    """Save the cases you approved into the agent's dataset as a new version."""
    from app.evals import agent_dataset

    spec = await _agent(identity, spec_id)
    if not body.cases:
        raise HTTPException(400, "approve at least one case")
    existing = await store.get_set(identity.tenant_id, agent_dataset.set_id_for(spec_id))
    s = agent_dataset.approve(existing, body.cases, tenant_id=identity.tenant_id, spec=spec)
    s = await store.save_set(s, author=identity.user_id, note=body.note or f"approved {len(body.cases)} proposed case(s)")
    return {"set_id": s.set_id, "version": s.version, "n_cases": len(s.cases)}
