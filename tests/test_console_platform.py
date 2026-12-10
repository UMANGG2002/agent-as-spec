"""The console-era platform additions: REST-correct OpenAPI dispatch, spec-URL
import with a stored credential, the hosted MCP gateway, model-chosen step
arguments gated by policy, agent lifecycle, schedules, the console read
models and the demo seed."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi import FastAPI, Request
from google.adk.models import BaseLlm, LlmResponse
from google.genai import types

from app.auth.models import IdentityContext
from app.config import settings
from app.demo.backends import BACKENDS
from app.main import app
from app.planner.schemas import ExecutionPlan, PlanStep, StepKind
from app.registry import store as registry_store
from app.registry.adapters import openapi_adapter
from app.specs import service as specs_service
from app.specs.schemas import AgentRuntimeConfig, PolicyCondition, PolicyRule, ToolPolicyConfig

TENANT = "cartnest"
ID = IdentityContext(tenant_id=TENANT, brand_id="default", user_id="rahul", scopes=("*",))
BASE = "http://backends.test"

# A stand-in for "the client's servers": the sample backends plus one that
# echoes the Authorization header it receives.
backends = FastAPI()
for _name, _app in BACKENDS.items():
    backends.mount(f"/demo-apis/{_name}", _app)


@backends.get("/echo/whoami", operation_id="whoami")
async def _whoami(request: Request):
    return {"authorization": request.headers.get("authorization")}


@pytest.fixture(autouse=True)
def _route_outbound_to_backends(monkeypatch):
    from app.core import http as http_core

    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=backends), base_url=BASE)
    monkeypatch.setattr(http_core, "client", lambda: client)
    monkeypatch.setattr(settings, "public_base_url", BASE)


async def _api():
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", timeout=60)


async def _headers(client, tenant=TENANT, user="rahul") -> dict:
    tok = (await client.post("/auth/dev-token", json={"tenant_id": tenant, "user_id": user})).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


def _ecommerce_capability(tenant=TENANT):
    return openapi_adapter.capability_from_openapi(BACKENDS["ecommerce"].openapi(), tenant_id=tenant,
                                                   name="CartNest", base_url=f"{BASE}/demo-apis/ecommerce")


# -- OpenAPI parsing and dispatch -------------------------------------------------------

def test_operations_keep_their_routing_and_flatten_bodies():
    cap = _ecommerce_capability()
    tools = {t.name: t for t in cap.tools}
    assert tools["get_order"].http == {"method": "GET", "path": "/orders/{order_id}", "params": {"order_id": "path"},
                                       "body": [], "body_arg": None}
    assert tools["get_order"].idempotent and not tools["issue_refund"].idempotent
    refund = tools["issue_refund"].input_schema
    assert set(refund["properties"]) >= {"order_id", "amount_inr", "reason"}  # $ref resolved, body flattened
    assert set(refund["required"]) == {"order_id", "amount_inr", "reason"}
    method, path, query, _, body = openapi_adapter.build_request(tools["cancel_order"].http,
                                                                 {"order_id": "A/1", "reason": "x"})
    assert (method, path, query, body) == ("POST", "/orders/A%2F1/cancel", {}, {"reason": "x"})
    method, path, query, _, body = openapi_adapter.build_request(tools["list_orders"].http, {"status": "placed"})
    assert (method, query, body) == ("GET", {"status": "placed"}, None)


async def test_dispatch_calls_the_real_rest_route_and_4xx_does_not_open_the_circuit():
    from app.core import resilience
    from app.factory import tool_wrapper

    cap = _ecommerce_capability()
    out = await tool_wrapper._dispatch(cap, "get_order", {"order_id": "ORD-5002"}, bearer_token="t")
    assert out["status"] == "shipped"
    for _ in range(settings.circuit_breaker_failure_threshold + 2):
        with pytest.raises(resilience.CallerError):
            await resilience.breaker(f"cap:{cap.id}").call(
                lambda: tool_wrapper._dispatch(cap, "get_order", {"order_id": "NOPE"}, bearer_token="t"))
    assert resilience.breaker(f"cap:{cap.id}").state == "closed"


async def test_register_from_spec_url_with_a_stored_credential():
    async with await _api() as client:
        h = await _headers(client)
        resp = await client.post("/capabilities/openapi", headers=h, json={
            "name": "Echo", "spec_url": f"{BASE}/openapi.json", "auth_value": "Bearer client-key-123"})
        assert resp.status_code == 200, resp.text
        cap = resp.json()
        assert cap["endpoint_ref"]["openapi_base_url"] == BASE and cap["vault_entry_id"]
        assert "client-key-123" not in resp.text
        mcp = await client.post(f"/v1/mcp/{cap['id']}", headers=h, json={
            "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "whoami", "arguments": {}}})
        assert mcp.json()["result"]["structuredContent"]["authorization"] == "Bearer client-key-123"
        bad = await client.post("/capabilities/openapi", headers=h, json={"name": "x", "spec_url": f"{BASE}/nope"})
        assert bad.status_code == 422


async def test_mcp_gateway_lists_and_calls_and_is_tenant_scoped(session):
    cap = _ecommerce_capability()
    await registry_store.save(session, cap)
    await session.commit()
    async with await _api() as client:
        h = await _headers(client)
        rpc = lambda m, p=None, hh=h: client.post(f"/v1/mcp/{cap.id}", headers=hh,  # noqa: E731
                                                  json={"jsonrpc": "2.0", "id": 7, "method": m, "params": p or {}})
        init = (await rpc("initialize", {"protocolVersion": "2025-06-18"})).json()["result"]
        assert init["serverInfo"]["name"] == "CartNest"
        tools = (await rpc("tools/list")).json()["result"]["tools"]
        assert len(tools) == 13 and all("inputSchema" in t for t in tools)
        ok = (await rpc("tools/call", {"name": "track_order", "arguments": {"order_id": "ORD-5002"}})).json()
        assert ok["result"]["isError"] is False and "Delhivery" in ok["result"]["content"][0]["text"]
        missing = (await rpc("tools/call", {"name": "get_order", "arguments": {"order_id": "NOPE"}})).json()
        assert missing["result"]["isError"] and "404" in missing["result"]["content"][0]["text"]
        other = await _headers(client, tenant="someone-else")
        denied = (await rpc("tools/list", hh=other)).json()
        assert denied["error"]["code"] == -32001
        assert (await client.post(f"/v1/mcp/{cap.id}", json={})).status_code == 422  # no token


# -- model-chosen arguments -------------------------------------------------------------

class _ArgsLlm(BaseLlm):
    """Calls one step tool with real arguments, then answers. The call is
    made flat (matching what `tool_for()` now declares, and what real
    models actually send for a multi-field tool) -- not nested under an
    `arguments` wrapper key."""

    model: str = "scripted-args"
    tool: str = ""
    arguments: dict = {}
    seen_schema: dict = {}

    @classmethod
    def supported_models(cls) -> list[str]:
        return [r"scripted-args"]

    async def generate_content_async(self, llm_request, stream=False):
        decl = next(d for t in llm_request.config.tools for d in t.function_declarations if d.name == self.tool)
        self.seen_schema.update(decl.parameters_json_schema or {})
        answered = any(p.function_response for c in llm_request.contents for p in (c.parts or []))
        part = types.Part(text="done") if answered else types.Part(
            function_call=types.FunctionCall(name=self.tool, args=dict(self.arguments)))
        yield LlmResponse(content=types.Content(role="model", parts=[part]))


async def _model_args_spec(session):
    cap = _ecommerce_capability()
    await registry_store.save(session, cap)
    await session.commit()
    plan = ExecutionPlan(plan_id="p_ma", goal="support", steps=[
        PlanStep(step_id="get_order", kind=StepKind.TOOL_CALL, capability_id=cap.id, tool_name="get_order",
                 argument_mode="model", instruction="Look up an order"),
        PlanStep(step_id="issue_refund", kind=StepKind.TOOL_CALL, capability_id=cap.id, tool_name="issue_refund",
                 argument_mode="model", arguments={"reason": "goodwill"}, instruction="Refund an order"),
    ])
    policy = ToolPolicyConfig(rules=[PolicyRule(name="big", tools=["issue_refund"], effect="require_approval",
                                                when=[PolicyCondition(fact="args.amount_inr", op="gt", value=2000)])])
    spec = await specs_service.approve_plan(session, ID, name="support", plan=plan,
                                            runtime=AgentRuntimeConfig(tool_policy=policy), polish=False)
    return spec, cap


async def _run(spec, cap, llm, text="go") -> list[dict]:
    from google.adk.runners import InMemoryRunner

    from app.factory.spec_agents import compile_spec_to_agent

    agent = compile_spec_to_agent(spec, {cap.id: cap}, ID, model=llm)
    runner = InMemoryRunner(agent=agent, app_name="t")
    s = await runner.session_service.create_session(app_name="t", user_id="u")
    out = []
    async for event in runner.run_async(user_id="u", session_id=s.id,
                                        new_message=types.Content(role="user", parts=[types.Part(text=text)])):
        out += [r.response for r in event.get_function_responses()]
    return out


async def test_model_chosen_arguments_reach_the_api(session):
    spec, cap = await _model_args_spec(session)
    llm = _ArgsLlm(tool="step_get_order", arguments={"order_id": "ORD-5003"})
    responses = await _run(spec, cap, llm)
    assert llm.seen_schema["properties"]["order_id"]["type"] == "string"
    assert responses[0]["ok"] and responses[0]["output"]["order_id"] == "ORD-5003"


async def test_policy_gates_model_chosen_values_and_pinned_arguments_win(session):
    spec, cap = await _model_args_spec(session)
    small = await _run(spec, cap, _ArgsLlm(tool="step_issue_refund", arguments={
        "order_id": "ORD-5001", "amount_inr": 500, "reason": "model text"}))
    assert small[0]["ok"] and "goodwill" in small[0]["output"]["message"]  # pinned reason, not the model's
    big = await _run(spec, cap, _ArgsLlm(tool="step_issue_refund", arguments={
        "order_id": "ORD-5001", "amount_inr": 5000}))
    assert big[0]["status"] in ("awaiting_approval", "pending_confirmation") or not big[0].get("ok")
    from app.db import session_scope
    from app.runtime import approvals

    async with session_scope(tenant_id=TENANT) as s:
        pending = await approvals.list_for_tenant(s, TENANT, status="pending")
    assert pending and pending[0].arguments["amount_inr"] == 5000


async def test_an_agent_holds_at_most_max_tools(session, monkeypatch):
    monkeypatch.setattr(settings, "max_tools_per_agent", 2)
    cap = _ecommerce_capability()
    await registry_store.save(session, cap)
    await session.commit()
    steps = [PlanStep(step_id=t, kind=StepKind.TOOL_CALL, capability_id=cap.id, tool_name=t, argument_mode="model",
                      instruction=t) for t in ("get_order", "track_order", "list_orders")]
    with pytest.raises(ValueError, match="split it"):
        await specs_service.approve_plan(session, ID, name="big", plan=ExecutionPlan(plan_id="x", goal="g", steps=steps))


# -- control plane, schedules, console, demo ------------------------------------------------

async def test_lifecycle_pause_rollback_and_audit(session):
    spec, _ = await _model_args_spec(session)
    async with await _api() as client:
        h = await _headers(client)
        assert (await client.post(f"/agent-specs/{spec.spec_id}/status", headers=h, json={"status": "paused"})).status_code == 200
        assert spec.spec_id not in {a["id"] for a in (await client.get("/v1/agents", headers=h)).json()}
        assert (await client.post("/v1/sessions", headers=h, json={"spec_id": spec.spec_id})).status_code == 409
        plane = (await client.get("/agent-specs/control-plane", headers=h)).json()
        assert plane[0]["status"] == "paused"
        await client.post(f"/agent-specs/{spec.spec_id}/status", headers=h, json={"status": "active"})
        rolled = (await client.post(f"/agent-specs/{spec.spec_id}/rollback", headers=h, json={"version": 1})).json()
        assert rolled["version"] == 2
        assert [v["version"] for v in (await client.get(f"/agent-specs/{spec.spec_id}/versions", headers=h)).json()] == [2, 1]
        actions = [a["action"] for a in (await client.get("/v1/console/audit", headers=h)).json()]
        assert {"spec.status", "spec.rollback", "spec.approve"} <= set(actions)
        assert (await client.post(f"/agent-specs/{spec.spec_id}/status", headers=h, json={"status": "bogus"})).status_code == 422


async def test_schedules_fire_once_per_slot(session):
    from app.scheduling import service as scheduling
    from app.sessions import runner as runner_mod
    from app.testing.scripted_llm import ScriptedToolCallingLlm

    runner_mod.model_override = ScriptedToolCallingLlm()
    spec, _ = await _model_args_spec(session)
    async with await _api() as client:
        h = await _headers(client)
        created = (await client.post("/v1/schedules", headers=h, json={
            "spec_id": spec.spec_id, "text": "morning check", "repeat": "daily", "timezone": "Asia/Kolkata",
            "run_at": (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()})).json()
        assert await scheduling.tick() == 1
        assert await scheduling.tick() == 0  # the slot moved to tomorrow
        listed = (await client.get("/v1/schedules", headers=h)).json()[0]
        assert listed["runs"] == 1 and listed["last_invocation_id"] and listed["session_id"]
        assert datetime.fromisoformat(listed["next_run_at"]) > datetime.now(timezone.utc) + timedelta(hours=20)
        assert (await client.post(f"/v1/schedules/{created['id']}/run-now", headers=h)).json()["invocation_id"]
        other = await _headers(client, tenant="someone-else")
        assert (await client.get("/v1/schedules", headers=other)).json() == []
        assert (await client.delete(f"/v1/schedules/{created['id']}", headers=other)).status_code == 404


async def test_eval_set_ids_cannot_overwrite_another_tenant():
    async with await _api() as client:
        a, b = await _headers(client, tenant="a"), await _headers(client, tenant="b")
        body = {"name": "s", "cases": []}
        assert (await client.put("/v1/evals/sets/shared", headers=a, json=body)).status_code == 200
        assert (await client.put("/v1/evals/sets/shared", headers=b, json=body)).status_code == 409
        assert (await client.get("/v1/evals/sets/shared", headers=a)).status_code == 200


async def test_demo_seed_onboards_four_companies_and_the_console_sees_them():
    from app.demo import seed

    results = await seed.seed_all()
    assert [r["seeded"] for r in results] == [True] * 4
    assert [r["seeded"] for r in await seed.seed_all()] == [False] * 4  # idempotent
    async with await _api() as client:
        h = await _headers(client, tenant="credipath", user="ananya.iyer")
        plane = (await client.get("/agent-specs/control-plane", headers=h)).json()
        assert {a["name"] for a in plane} >= {"Underwriting assistant", "Screening runbook"}
        assert (await client.get("/v1/console/catalog", headers=h)).json()[0]["method"]
        overview = (await client.get("/v1/console/overview", headers=h)).json()
        assert overview["capabilities"]["tools"] == 11 and overview["schedules"]["active"] == 1  # API + knowledge search
        assert (await client.get("/marketplace/grants/requests", headers=h)).json()["incoming"]
        sets = (await client.get("/v1/evals/sets", headers=h)).json()
        assert sets[0]["set_id"] == "credipath-synthetic" and sets[0]["n_cases"] > 0
        who = (await client.get("/v1/console/whoami", headers=h)).json()
        assert who["max_tools_per_agent"] == settings.max_tools_per_agent
        topo = (await client.get("/v1/console/topology", headers=h)).json()
        names = {a["name"] for a in topo["agents"]}
        assert {"Underwriting assistant", "Screening runbook"} <= names
        assert topo["router"]["agents"] == topo["totals"]["agents_active"] >= 2
        sys = topo["systems"][0]
        assert sys["mcp_url"].endswith(f"/v1/mcp/{sys['capability_id']}") and sys["tools_reachable"] > 0
        assert any(t["gated"] for a in topo["agents"] for t in a["tools"])  # the demo runbooks have approval gates
        assert all(len(a["tools"]) <= topo["max_tools_per_agent"] for a in topo["agents"])


async def test_hosted_demo_sign_in_needs_the_access_code(monkeypatch):
    monkeypatch.setattr(settings, "demo_access_code", "letmein")
    async with await _api() as client:
        meta = (await client.get("/v1/console/meta")).json()
        assert meta["access_code_required"] is True
        body = {"tenant_id": "acme", "user_id": "u"}
        assert (await client.post("/auth/dev-token", json=body)).status_code == 401
        assert (await client.post("/auth/dev-token", json={**body, "access_code": "nope"})).status_code == 401
        assert (await client.post("/auth/dev-token", json={**body, "access_code": "letmein"})).status_code == 200


async def test_cron_tick_needs_the_secret(monkeypatch):
    async with await _api() as client:
        assert (await client.get("/v1/schedules/cron-tick")).status_code == 404  # no CRON_SECRET: off
        monkeypatch.setattr(settings, "cron_secret", "s3cret")
        assert (await client.get("/v1/schedules/cron-tick", headers={"Authorization": "Bearer x"})).status_code == 401
        r = await client.get("/v1/schedules/cron-tick", headers={"Authorization": "Bearer s3cret"})
        assert r.status_code == 200 and "fired" in r.json()


def test_vercel_defaults_pick_the_hosted_demo_profile():
    from app.config import Settings, _apply_vercel_defaults, asyncpg_url

    env = {"VERCEL": "1", "VERCEL_ENV": "production", "VERCEL_PROJECT_PRODUCTION_URL": "agents.example.com",
           "POSTGRES_URL": "postgres://u:p@db.neon.tech/app?sslmode=require&channel_binding=require",
           "DEMO_ACCESS_CODE": "x", "JWT_SIGNING_KEY": "k" * 40}
    _apply_vercel_defaults(env)
    assert env["ENVIRONMENT"] == "demo" and env["INLINE_AWAIT"] == "true" and env["SCHEDULER_ENABLED"] == "false"
    assert env["PUBLIC_BASE_URL"] == "https://agents.example.com"
    assert env["DATABASE_URL"] == "postgresql+asyncpg://u:p@db.neon.tech/app?ssl=require"
    assert env["SCRIPTED_MODEL_FOR_TESTS"] == "1"  # no model key configured
    kept = {"VERCEL": "1", "ENVIRONMENT": "local", "GOOGLE_API_KEY": "g"}
    _apply_vercel_defaults(kept)
    assert kept["ENVIRONMENT"] == "local" and "SCRIPTED_MODEL_FOR_TESTS" not in kept  # explicit values win
    off = {"VERCEL": "1", "VERCEL_PROFILE": "off"}
    _apply_vercel_defaults(off)
    assert off == {"VERCEL": "1", "VERCEL_PROFILE": "off"}
    assert asyncpg_url("sqlite+aiosqlite:///x.db") == "sqlite+aiosqlite:///x.db"
    with pytest.raises(ValueError, match="DEMO_ACCESS_CODE"):
        Settings(_env_file=None, environment="demo", jwt_signing_key="k" * 40)
    with pytest.raises(ValueError, match="JWT_SIGNING_KEY"):
        Settings(_env_file=None, environment="demo", demo_access_code="x")
    ok = Settings(_env_file=None, environment="demo", demo_access_code="x", jwt_signing_key="k" * 40, demo_enabled=True)
    assert not ok.is_production_like and not ok.outbound_allow_private_networks


async def test_inline_await_finishes_the_turn_inside_the_request(monkeypatch):
    """Serverless: POST .../messages returns only after the run, so a frozen
    instance can't strand a half-done turn."""
    import asyncio

    from app.demo import seed
    from app.sessions import runner

    await seed.seed_all()
    ran: list[str] = []

    async def fake_run_inline(job):
        await asyncio.sleep(0.05)
        ran.append(job["invocation_id"])
        return "succeeded"

    monkeypatch.setattr(runner, "run_inline", fake_run_inline)
    monkeypatch.setattr(settings, "inline_await", True)
    async with await _api() as client:
        h = await _headers(client, tenant="credipath", user="ananya.iyer")
        sid = (await client.post("/v1/sessions", json={"spec_id": "spec_test_agent"}, headers=h)).json()["session_id"]
        r = await client.post(f"/v1/sessions/{sid}/messages", json={"text": "hello"}, headers={**h, "Idempotency-Key": "k1"})
        assert r.status_code in (200, 202), r.text
        assert ran == [r.json()["invocation_id"]]


async def test_uploaded_documents_become_a_search_tool_for_agents():
    from pathlib import Path

    samples = Path(__file__).resolve().parent.parent / "app" / "static" / "samples"
    async with await _api() as client:
        h = await _headers(client, tenant="kbtenant", user="u")
        for name in ("DriveHub_Instant_Car_Loan_PRD.md", "Certified_Preowned_Inspection_Checklist.docx",
                     "Partner_Lender_Rate_Card_Dec_2026.pdf"):
            r = await client.post("/knowledge/upload", headers=h, data={"tags": "finance"},
                                  files={"file": (name, (samples / name).read_bytes())})
            assert r.status_code == 200, r.text
            assert r.json()["sections"] >= 3 and f"file:{name}" in r.json()["tags"]
        bad = await client.post("/knowledge/upload", headers=h, files={"file": ("x.exe", b"MZ")})
        assert bad.status_code == 415
        # Retrieval is a tool: the knowledge base is an MCP endpoint like any connected system.
        rpc = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
               "params": {"name": "search_knowledge", "arguments": {"query": "festive offer processing fee"}}}
        out = (await client.post("/v1/mcp/cap_kb_kbtenant", headers=h, json=rpc)).json()
        text = out["result"]["content"][0]["text"]
        assert "Festive offer" in text and "0.25 percent" in text
        other = await _headers(client, tenant="someoneelse", user="u")
        assert (await client.post("/v1/mcp/cap_kb_kbtenant", headers=other, json=rpc)).json().get("error")
        assert (await client.delete("/knowledge/files/DriveHub_Instant_Car_Loan_PRD.md", headers=h)).json()["deleted"] >= 3
        titles = {d["title"] for d in (await client.get("/knowledge/documents", headers=h)).json()}
        assert not any(t.startswith("DriveHub Instant Car Loan PRD") for t in titles)


def test_car_queries_are_understood():
    from app.demo.brain import parse_car_query, parse_slot

    q = parse_car_query("Automatic sedan under 12 lakh in Pune, I earn 1.1 lakh a month, CIBIL 760, 2 lakh down payment")
    assert q["budget_inr"] == 1200000 and q["body_type"] == "sedan" and q["transmission"] == "automatic"
    assert q["city"] == "Pune" and q["monthly_income_inr"] == 110000 and q["credit_score"] == 760
    assert q["down_payment_inr"] == 200000 and q["wants_finance"]
    assert parse_car_query("suggest me car under 12 lpa sedan and where i can do finance")["budget_inr"] == 1200000
    assert parse_car_query("I earn 18 LPA, SUV around 15 lakh")["monthly_income_inr"] == 150000
    assert parse_slot("2026-12-14 4pm") == "2026-12-14T16:00"


async def test_offline_demo_model_answers_a_multi_tool_car_question_end_to_end(monkeypatch):
    """Router -> car advisor -> stock, on-road price, lenders, eligibility, EMI and the
    finance documents, all through the real runtime, with no model key."""
    from app.demo import seed
    from app.demo.brain import DemoBrainLlm
    from app.sessions import runner

    await seed.seed_all()
    monkeypatch.setattr(runner, "model_override", DemoBrainLlm())
    monkeypatch.setattr(settings, "inline_await", True)
    async with await _api() as client:
        h = await _headers(client, tenant="drivehub", user="priya.sharma")
        sid = (await client.post("/v1/sessions", json={"spec_id": "spec_test_agent"}, headers=h)).json()["session_id"]
        text = "Automatic sedan under 12 lakh in Pune, I earn 1.1 lakh a month, CIBIL 762, 2 lakh down. Where can I get finance?"
        r = await client.post(f"/v1/sessions/{sid}/messages", json={"text": text}, headers={**h, "Idempotency-Key": "car1"})
        assert r.status_code in (200, 202), r.text
        events = (await client.get(f"/v1/sessions/{sid}/events?limit=300", headers=h)).json()
        calls = [c["name"] for e in events for c in e.get("function_calls") or []]
        for tool in ("transfer_to_agent", "step_search_cars", "step_get_on_road_price", "step_get_finance_options",
                     "step_check_loan_eligibility", "step_quote_emi", "step_search_knowledge"):
            assert tool in calls, (tool, calls)
        answer = [e["text"] for e in events if e.get("text") and not e.get("partial")][-1]
        assert "Where to finance it" in answer and "Verna" in answer and "Sources:" in answer
        failed = [fr for e in events for fr in e.get("function_responses") or []
                  if fr["name"].startswith("step_") and (fr.get("response") or {}).get("ok") is False]
        assert not failed, failed
