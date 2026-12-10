"""The Planner Agent: NL intent -> typed `ExecutionPlan`.

Two implementations behind one `create_plan` entrypoint, matching the
architecture doc's goals section ("runs fully local... mocked LLM calls"):

- `_LivePlanner` is the real thing: an ADK `LlmAgent` with
  `output_schema=ExecutionPlan` and a bound `search_capabilities` tool,
  relying on ADK's own output_schema+tools support (not an explicit
  `planner=`) to call the tool then emit a schema-conformant final answer --
  see `app/config.py`'s `_GatewayLiteLlm` for why adding `PlanReActPlanner`
  on top caused an infinite loop of LLM calls against the custom gateway.
  Used when `settings.planner_is_live`.
- `_OfflinePlanner` is a deterministic keyword-matcher over the same registry
  search used for tests, the demo script, and any environment without a
  configured model key -- it produces a real, schema-valid `ExecutionPlan`,
  just without an LLM doing the reasoning.

Both paths only ever *see* capabilities visible to the caller's tenant --
search is called with the identity context already applied (see
registry/store.py's `search`).
"""

from __future__ import annotations

import json
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import IdentityContext
from app.config import settings
from app.marketplace import service as marketplace_service
from app.planner.schemas import ExecutionPlan, PlanStep, StepKind
from app.registry import store as registry_store
from app.registry.schemas import CapabilitySearchResult

PLANNER_SYSTEM_INSTRUCTION = """You are the planning layer of a multi-tenant \
capability marketplace. Given a user's natural-language goal and the list of \
capabilities available to them (already filtered to what they're allowed to \
use), produce an ExecutionPlan: a goal restatement and an ordered list of \
steps, each bound to exactly one tool you found via search_tools: set both \
`capability_id` and `tool_name` from a search result, and `rationale` to one short \
line on why that tool serves the goal. Search several times with different \
wordings (each sub-task of the goal, its nouns and verbs) until every part of the \
goal is covered. Never invent a capability_id or tool_name. Prefer the fewest \
tools that cover the goal, never more than {max_tools}. Set `argument_mode` to \
"model" so the agent fills arguments from the conversation. \
Use `depends_on` to express ordering: a step that needs another step's output \
must list that step's step_id in depends_on. Each step's `instruction` is the \
system prompt the compiled agent will run under for that step -- be specific \
about what it should do with its one bound tool."""


async def create_plan(session: AsyncSession, identity: IdentityContext, intent: str) -> ExecutionPlan:
    if settings.planner_is_live:
        try:
            return await _LivePlanner(session, identity).plan(intent)
        except Exception:
            # A live-planner failure (quota, malformed output, model outage)
            # degrades to the deterministic planner rather than failing the
            # request outright -- see guardrails' before_model_callback for
            # where a *rejected* intent is handled instead.
            pass
    return await _OfflinePlanner(session, identity).plan(intent)


_STOP = set("""a an and are as at be by can do does for from get give have how i in is it me my of on or our
please show so tell that the their them then there this to up us want we what when where which who will with you
your any all some need needs help let lets also into about via per each""".split())


def _stem(word: str) -> str:
    for suffix in ("ing", "ies", "es", "ed", "s"):
        if len(word) > len(suffix) + 2 and word.endswith(suffix):
            return word[: -len(suffix)] + ("y" if suffix == "ies" else "")
    return word


def _tokens(text: str) -> set[str]:
    import re

    words = re.split(r"[^a-z0-9]+", re.sub(r"([a-z])([A-Z])", r"\1 \2", text or "").lower())
    return {_stem(w) for w in words if len(w) > 1 and w not in _STOP}


async def search_tools(tenant_id: str, query: str, *, limit: int = 12) -> list[dict]:
    """Rank every individual tool this tenant may call (owned + granted)
    against `query`: name matches count most, then description, path and
    argument names. Tool-level on purpose -- a system can expose dozens of
    operations and a plan must name the exact one."""
    import math

    want = _tokens(query)
    if not want:
        return []
    rows = []
    for cap in (await registry_store.visible_capabilities(tenant_id)).values():
        for tool in cap.tools:
            http = tool.http or {}
            params = list(((tool.input_schema or {}).get("properties") or {}).keys())
            rows.append((cap, tool, http, params, _tokens(tool.name), _tokens(tool.description),
                         _tokens(f"{http.get('path', '')} {' '.join(params)}")))
    # Rare words decide: "trade-in" says more than "car" in a car marketplace.
    n = len(rows) or 1
    df: dict[str, int] = {}
    for *_, name, desc, extra in rows:
        for w in name | desc | extra:
            df[w] = df.get(w, 0) + 1
    idf = {w: math.log(1 + n / df.get(w, n)) for w in want}
    out = []
    for cap, tool, http, params, name, desc, extra in rows:
        score = sum(idf[w] * (3 * (w in name) + 1.5 * (w in desc) + 0.5 * (w in extra)) for w in want)
        hits = sorted((want & (name | desc | extra)), key=lambda w: -idf[w])
        if score:
            out.append({"capability_id": cap.id, "capability": cap.name, "tool_name": tool.name,
                        "description": tool.description, "arguments": params,
                        "method": http.get("method"), "read_only": tool.idempotent,
                        "required_scopes": cap.required_scopes, "score": round(score, 2), "matched": hits})
    out.sort(key=lambda t: t["score"], reverse=True)
    return out[:limit]


def _step(tool: dict, rationale: str) -> PlanStep:
    return PlanStep(step_id=f"step_{uuid.uuid4().hex[:8]}", kind=StepKind.TOOL_CALL,
                    capability_id=tool["capability_id"], tool_name=tool["tool_name"],
                    instruction=tool["description"] or tool["tool_name"], argument_mode="model",
                    required_scopes=tool.get("required_scopes") or [], rationale=rationale)


class _OfflinePlanner:
    """Deterministic tool discovery: rank every tool against the goal and
    keep the ones that score close to the best match."""

    def __init__(self, session: AsyncSession, identity: IdentityContext) -> None:
        self.session = session
        self.identity = identity

    async def plan(self, intent: str) -> ExecutionPlan:
        ranked = await search_tools(self.identity.tenant_id, intent, limit=50)
        if not ranked:
            return ExecutionPlan(plan_id=f"plan_{uuid.uuid4().hex[:12]}", goal=intent, steps=[])
        floor = ranked[0]["score"] * 0.35
        picked = [t for t in ranked if t["score"] >= floor][: min(8, settings.max_tools_per_agent)]
        # Lookups before actions, so the reviewer reads the plan in a natural order.
        picked.sort(key=lambda t: (not t["read_only"], -t["score"]))
        steps = [_step(t, f"matches {', '.join(t['matched'][:4])}") for t in picked]
        return ExecutionPlan(plan_id=f"plan_{uuid.uuid4().hex[:12]}", goal=intent, steps=steps)


class _LivePlanner:
    def __init__(self, session: AsyncSession, identity: IdentityContext) -> None:
        self.session = session
        self.identity = identity

    async def plan(self, intent: str) -> ExecutionPlan:
        from google.adk.agents import LlmAgent
        from google.adk.runners import InMemoryRunner
        from google.adk.tools import FunctionTool
        from google.genai import types

        tenant_id = self.identity.tenant_id

        async def search_tools_tool(query: str) -> list[dict]:
            """Search every individual tool this workspace may call (owned +
            granted). Returns capability_id, tool_name, description, argument
            names and whether it only reads data. Call it once per sub-task."""
            return [{k: v for k, v in t.items() if k not in ("score", "matched", "required_scopes")}
                    for t in await search_tools(tenant_id, query, limit=10)]

        search_tools_tool.__name__ = "search_tools"

        agent = LlmAgent(
            name="planner_agent",
            model=settings.live_model,
            instruction=PLANNER_SYSTEM_INSTRUCTION.replace("{max_tools}", str(settings.max_tools_per_agent)),
            tools=[FunctionTool(search_tools_tool)],
            output_schema=ExecutionPlan,
            output_key="execution_plan",
        )
        runner = InMemoryRunner(agent=agent, app_name="capability-marketplace")
        session_id = f"plan-session-{uuid.uuid4().hex[:8]}"
        await runner.session_service.create_session(
            app_name="capability-marketplace", user_id=self.identity.user_id, session_id=session_id
        )

        final_text: str | None = None
        async for event in runner.run_async(
            user_id=self.identity.user_id,
            session_id=session_id,
            new_message=types.Content(role="user", parts=[types.Part(text=intent)]),
        ):
            if event.is_final_response() and event.content and event.content.parts:
                final_text = event.content.parts[0].text

        if not final_text:
            raise RuntimeError("planner produced no final response")
        return await self._validated(ExecutionPlan.model_validate(json.loads(final_text)))

    async def _validated(self, plan: ExecutionPlan) -> ExecutionPlan:
        """Keep only steps bound to a real, visible tool; fill a missing
        tool_name with the capability's best match for the step."""
        caps = await registry_store.visible_capabilities(self.identity.tenant_id)
        steps, seen = [], set()
        for step in plan.steps:
            if step.kind != StepKind.TOOL_CALL:
                steps.append(step)
                continue
            cap = caps.get(step.capability_id)
            if cap is None:
                continue
            names = {t.name for t in cap.tools}
            if step.tool_name not in names:
                want = _tokens(f"{step.instruction} {plan.goal}")
                best = max(cap.tools, key=lambda t: len(want & _tokens(f"{t.name} {t.description}")), default=None)
                if best is None:
                    continue
                step.tool_name = best.name
            if (cap.id, step.tool_name) in seen:
                continue
            seen.add((cap.id, step.tool_name))
            step.argument_mode = "model"
            steps.append(step)
        plan.steps = steps[: settings.max_tools_per_agent]
        kept = {s.step_id for s in plan.steps}
        for s_ in plan.steps:
            s_.depends_on = [d for d in s_.depends_on if d in kept]
        return plan
