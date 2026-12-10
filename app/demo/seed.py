"""Onboard the four demo companies through the platform's real services.

    python -m app.demo.seed            # seed whatever is missing
    (or set DEMO_SEED=true: the API seeds itself in the background at start-up)

Each company gets: its backend registered from its OpenAPI document,
knowledge documents, several approved agents (assistants that choose their
own arguments within the API's schema, and one fixed "runbook"), tool
policies with approval gates, a generated eval set, a daily schedule, and --
for the marketplace story -- CrediPath publishes its lending API and
DriveHub has a pending request to use it.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from app.auth.models import IdentityContext
from app.config import settings
from app.planner.schemas import ExecutionPlan, PlanStep, StepKind
from app.specs.schemas import AgentPattern, AgentRuntimeConfig, CallbackConfig, PolicyCondition, PolicyRule, \
    ToolPolicyConfig

logger = logging.getLogger(__name__)
TZ = "Asia/Kolkata"


def _rule(name: str, tool: str, fact: str, op: str, value, reason: str, effect: str = "require_approval") -> PolicyRule:
    return PolicyRule(name=name, tools=[tool], effect=effect, reason=reason,
                      when=[PolicyCondition(fact=fact, op=op, value=value)])


SAFETY = [CallbackConfig(hook="before_tool", kind="validate_args_schema"),
          CallbackConfig(hook="after_tool", kind="redact_pii"),
          CallbackConfig(hook="before_model", kind="guardrail_policy", params={"policy_id": "default"})]

COMPANIES: dict[str, dict] = {
    "drivehub": {
        "company": "DriveHub", "industry": "Car marketplace", "backend": "automotive", "user": "priya.sharma",
        "person": "Priya Sharma", "role": "Head of Sales", "accent": "#f97316",
        "knowledge": [
            ("Discount policy", "Sales may give up to INR 20,000 off without sign-off. Above 20,000 needs the sales "
             "manager. The maximum is 50,000. Exchange customers get an extra loyalty discount.", ["policy", "sales"]),
            ("Car finance eligibility policy",
             "All EMIs together, including the new car loan, may use at most 50 percent of the buyer's monthly "
             "take-home income (FOIR). Price loans on the on-road price, not the ex-showroom price.\n"
             "Credit score bands: 750 and above gets every partner's best rate; 700 to 749 is good but Sahyog Bank "
             "adds 0.75 percent; 650 to 699 is fair and only CrediPath and Prime Auto Credit lend; below 650 refer "
             "the buyer to a co-applicant or a larger down payment.\n"
             "Minimum down payment: 10 percent for new cars, 20 percent for pre-owned cars. A trade-in counts as "
             "down payment. Recommend 60 months unless the buyer asks for a lower EMI (up to 84 months).\n"
             "Documents for salaried buyers: PAN, Aadhaar, address proof, last 3 salary slips, 6 months of bank "
             "statements and Form 16. Self-employed buyers: 2 years of ITR with computation, 12 months of bank "
             "statements and business proof. A pre-approval stays valid for 30 days.", ["finance", "policy", "loan"]),
            ("Lender partner guide",
             "Sahyog Bank: lowest rate for new cars when the score is 750+, salaried buyers, 2 working days, no flat "
             "fee but 0.5 percent processing. Best for price-sensitive buyers with good credit.\n"
             "DriveHub Finance (in-house): approved the same day at the showroom, lends up to 90 percent of on-road "
             "price, flat INR 4,999 fee. Best for speed, pre-owned cars and buyers who want to drive home today.\n"
             "CrediPath (marketplace partner): fully online, same-day approval, accepts scores from 680, good for "
             "first-time borrowers and buyers outside our showroom cities.\n"
             "Prime Auto Credit: lends from a score of 650 and up to 95 percent of a new car's price, at a higher "
             "rate. Use it only when the others decline.\n"
             "Rates change monthly: always quote live offers from get_finance_options, never from this guide.",
             ["finance", "lenders", "loan"]),
            ("Sedan buying guide",
             "Compare boot space, rear legroom, gearbox and running cost, not just price. City commuters in traffic "
             "should prefer an automatic (CVT, IVT or AT). Highway drivers value a turbo petrol such as the Slavia.\n"
             "Lowest running cost: a CNG sedan costs roughly half as much per km as petrol; an electric sedan less "
             "still if the buyer can charge at home. Families should check the boot (500 litres or more is "
             "generous) and the number of airbags (6 preferred).\n"
             "Pre-owned sedans under 3 years and 40,000 km with one owner are usually the best value.",
             ["sedan", "guide", "buying"]),
            ("On-road price and RTO charges",
             "On-road price = asking (ex-showroom) price + road tax + registration + first-year insurance + "
             "handling and FASTag. New cars pay road tax by state and fuel; pre-owned cars pay only an RC transfer "
             "fee because tax was paid by the first owner.\n"
             "Sample slabs used by DriveHub: Maharashtra petrol 11 percent up to 10 lakh and 12 percent above, CNG "
             "7 to 8 percent, electric 0; Karnataka 13 to 18 percent; Delhi 7 to 10 percent. Electric cars pay no "
             "road tax in these states.", ["pricing", "rto", "tax", "finance"]),
            ("Insurance add-ons guide",
             "Recommend zero depreciation cover for the first 3 years, engine protection in flood-prone cities such "
             "as Mumbai, and return-to-invoice for new cars on a loan. Transfer the buyer's no-claim bonus from "
             "their old car: it can cut the premium by up to 50 percent.", ["insurance", "finance"]),
            ("Certified pre-owned promise",
             "Pre-owned cars under 5 years and 60,000 km come with a 150-point inspection, a 12-month warranty and a "
             "7-day money-back guarantee. Service history is shared before the test drive.", ["used", "warranty"]),
            ("Test drive and booking",
             "Home test drives are free in Pune and Mumbai; Bengaluru buyers visit Koramangala. A refundable "
             "INR 11,000 deposit holds a car for 7 days. Delivery takes 3 to 7 days after the loan is disbursed.",
             ["test drive", "booking", "process"]),
        ],
        "files": [("DriveHub_Instant_Car_Loan_PRD.md", ["prd", "finance"]),
                  ("Partner_Lender_Rate_Card_Dec_2026.pdf", ["finance", "lenders", "rates"]),
                  ("Certified_Preowned_Inspection_Checklist.docx", ["used", "inspection"])],
        "agents": [
            {"name": "Car advisor", "goal": "Help buyers choose a car and pay for it: search stock by budget, body "
             "type, fuel and gearbox, compare options, work out the on-road price in their city, compare partner "
             "lenders' loan offers and EMIs, check how much they can borrow, and answer finance, insurance and "
             "paperwork questions from the company's documents (name the document used).", "mode": "model",
             "tools": ["search_cars", "compare_cars", "get_car", "get_on_road_price", "get_finance_options",
                       "check_loan_eligibility", "quote_emi", "get_insurance_quote", "value_trade_in",
                       "list_showrooms", "search_knowledge"]},
            {"name": "Sales desk", "goal": "Look up buyers, book test drives, send discounted offers and reserve cars, "
             "following the discount policy.", "mode": "model",
             "tools": ["search_customers", "get_customer", "search_cars", "list_test_drives", "book_test_drive",
                       "create_offer", "reserve_car", "search_knowledge"],
             "policy": ToolPolicyConfig(rules=[
                 _rule("discount_over_20k", "create_offer", "args.discount_inr", "gt", 20000,
                       "Discounts above INR 20,000 need the sales manager"),
                 _rule("reservations", "reserve_car", "tool_name", "eq", "reserve_car",
                       "Taking a deposit is always confirmed by a person")])},
            {"name": "Buyer closing runbook", "goal": "Close Arjun Nair: value his i20, quote the Creta, send a "
             "35,000 discount offer and book a Saturday test drive.", "mode": "fixed", "pattern": "sequential",
             "steps": [("get_customer", {"customer_id": "CUS-1"}),
                       ("value_trade_in", {"registration": "MH12AB4321"}),
                       ("get_car", {"car_id": "CAR-102"}),
                       ("quote_emi", {"price_inr": 1465000, "down_payment_inr": 410000, "months": 60}),
                       ("create_offer", {"car_id": "CAR-102", "customer_id": "CUS-1", "discount_inr": 35000,
                                         "valid_days": 7}),
                       ("book_test_drive", {"car_id": "CAR-102", "customer_id": "CUS-1",
                                            "slot": "2026-12-12T11:00"})],
             "policy": ToolPolicyConfig(rules=[_rule("discount_over_20k", "create_offer", "args.discount_inr", "gt",
                                                     20000, "Discounts above INR 20,000 need the sales manager")])},
        ],
        "schedule": ("Car advisor", "Sedans and SUVs under 12 lakh in stock in Pune today, with on-road prices, "
                     "for the morning stand-up.", time(9, 0), "weekdays"),
    },
    "cartnest": {
        "company": "CartNest", "industry": "E-commerce", "backend": "ecommerce", "user": "rahul.mehta",
        "person": "Rahul Mehta", "role": "Head of Support", "accent": "#8b5cf6",
        "knowledge": [
            ("Return and refund policy", "Damaged items get a full refund if reported within 7 days of delivery. "
             "Refunds above INR 2,000 need a supervisor. Open a high-priority ticket for every damaged item.",
             ["policy", "refunds"]),
            ("Delivery promise", "If a shipment is more than 3 days late, apologise and offer a INR 200 voucher.",
             ["policy", "delivery"]),
        ],
        "agents": [
            {"name": "Order desk", "goal": "Answer where-is-my-order questions, change delivery addresses and cancel "
             "orders that have not shipped.", "mode": "model",
             "tools": ["list_orders", "get_order", "track_order", "change_delivery_address", "cancel_order"],
             "policy": ToolPolicyConfig(require_approval_before=["cancel_order"])},
            {"name": "Refunds and goodwill", "goal": "Resolve damaged or late orders with refunds, vouchers and "
             "support tickets, following the refund policy.", "mode": "model",
             "tools": ["get_order", "get_customer", "issue_refund", "issue_voucher", "create_ticket", "search_knowledge"],
             "policy": ToolPolicyConfig(rules=[
                 _rule("refund_over_2000", "issue_refund", "args.amount_inr", "gt", 2000,
                       "Refunds above INR 2,000 need a supervisor"),
                 _rule("voucher_cap", "issue_voucher", "args.amount_inr", "gt", 1000,
                       "Vouchers above INR 1,000 are not allowed", effect="deny")])},
            {"name": "Catalog advisor", "goal": "Answer product, price and stock questions from the catalogue.",
             "mode": "model", "tools": ["search_products", "get_product"]},
            {"name": "Damaged order runbook", "goal": "Resolve Sana Khan's damaged air fryer (ORD-5001): refund it "
             "and open a high-priority ticket.", "mode": "fixed", "pattern": "sequential",
             "steps": [("get_order", {"order_id": "ORD-5001"}), ("track_order", {"order_id": "ORD-5001"}),
                       ("get_customer", {"customer_id": "SHP-1"}),
                       ("issue_refund", {"order_id": "ORD-5001", "amount_inr": 5499, "reason": "damaged on arrival"}),
                       ("create_ticket", {"customer_id": "SHP-1", "subject": "Damaged air fryer ORD-5001",
                                          "priority": "high"})],
             "policy": ToolPolicyConfig(rules=[_rule("refund_over_2000", "issue_refund", "args.amount_inr", "gt",
                                                     2000, "Refunds above INR 2,000 need a supervisor")])},
        ],
        "schedule": ("Order desk", "List delivered orders from the last week and flag any with problems.",
                     time(18, 0), "daily"),
    },
    "credipath": {
        "company": "CrediPath", "industry": "Lending", "backend": "lending", "user": "ananya.iyer",
        "person": "Ananya Iyer", "role": "Chief Credit Officer", "accent": "#10b981", "publish": True,
        "knowledge": [
            ("Credit policy", "Approve when the bureau score is 720 or higher and all instalments stay under 50 "
             "percent of income. Refer scores from 650 to 719. Reject below 650. Every decision needs a credit "
             "officer's sign-off in the approvals inbox.", ["policy", "credit"]),
            ("Collections script", "Be polite, state the amount and the due date, offer a call back. Never threaten.",
             ["collections"]),
        ],
        "agents": [
            {"name": "Underwriting assistant", "goal": "Assess loan applications against the credit policy and "
             "record a decision once a credit officer signs off.", "mode": "model",
             "tools": ["list_applications", "get_application", "get_credit_report", "check_affordability",
                       "get_kyc_status", "record_decision", "search_knowledge"],
             "policy": ToolPolicyConfig(require_approval_before=["record_decision"], approval_channel="inbox")},
            {"name": "KYC chaser", "goal": "Find applications with missing KYC documents and ask the applicants "
             "for them.", "mode": "model", "tools": ["list_applications", "get_kyc_status", "request_documents"]},
            {"name": "Collections agent", "goal": "Find overdue loans and send polite payment reminders.",
             "mode": "model", "tools": ["list_overdue_loans", "send_payment_reminder"]},
            {"name": "Screening runbook", "goal": "Screen application APP-701 and record the decision after sign-off.",
             "mode": "fixed", "pattern": "sequential",
             "steps": [("get_application", {"application_id": "APP-701"}),
                       ("get_credit_report", {"application_id": "APP-701"}),
                       ("check_affordability", {"application_id": "APP-701", "months": 48}),
                       ("record_decision", {"application_id": "APP-701", "decision": "approve",
                                            "note": "Score 762, no defaults, within affordability policy."})],
             "policy": ToolPolicyConfig(require_approval_before=["record_decision"], approval_channel="inbox")},
        ],
        "schedule": ("Collections agent", "Find loans more than 7 days overdue and send each borrower a reminder.",
                     time(10, 0), "weekdays"),
    },
    "freightline": {
        "company": "FreightLine", "industry": "Logistics", "backend": "logistics", "user": "vikram.singh",
        "person": "Vikram Singh", "role": "Operations Manager", "accent": "#0ea5e9",
        "knowledge": [
            ("Service level rules", "High-priority customers must receive goods by the promised date. Rerouting "
             "that costs up to INR 5,000 extra needs no sign-off; more needs the operations manager.", ["policy"]),
        ],
        "agents": [
            {"name": "Delay desk", "goal": "Find delayed shipments, compare carriers, reroute within the service "
             "rules and update promised dates.", "mode": "model",
             "tools": ["list_shipments", "get_shipment", "get_rates", "reroute_shipment", "update_promised_date"],
             "policy": ToolPolicyConfig(rules=[_rule("reroute_over_5000", "reroute_shipment", "args.extra_cost_inr",
                                                     "gt", 5000, "Rerouting above INR 5,000 needs the ops manager")])},
            {"name": "Fleet dispatcher", "goal": "Assign free vehicles and drivers to shipments.", "mode": "model",
             "tools": ["list_vehicles", "get_shipment", "assign_vehicle"]},
            {"name": "Incident desk", "goal": "Log and review incidents on shipments.", "mode": "model",
             "tools": ["list_incidents", "report_incident", "get_shipment"]},
            {"name": "Delay rescue runbook", "goal": "Rescue the delayed MediCore shipment SHP-901 by moving it to "
             "AirFast.", "mode": "fixed", "pattern": "sequential",
             "steps": [("get_shipment", {"shipment_id": "SHP-901"}), ("get_rates", {"shipment_id": "SHP-901"}),
                       ("reroute_shipment", {"shipment_id": "SHP-901", "carrier": "AirFast", "extra_cost_inr": 7800}),
                       ("update_promised_date", {"shipment_id": "SHP-901", "promised_date": "2026-12-11"})],
             "policy": ToolPolicyConfig(rules=[_rule("reroute_over_5000", "reroute_shipment", "args.extra_cost_inr",
                                                     "gt", 5000, "Rerouting above INR 5,000 needs the ops manager")])},
        ],
        "schedule": ("Delay desk", "Check for delayed high-priority shipments and propose a fix for each.",
                     time(8, 0), "daily"),
    },
}


def identity_for(tenant: str) -> IdentityContext:
    return IdentityContext(tenant_id=tenant, brand_id="default", user_id=COMPANIES[tenant]["user"], scopes=("*",))


def _capability_id(tenant: str) -> str:
    return f"cap_demo_{tenant}"


async def seed_company(tenant: str) -> dict:
    from app.db import session_scope
    from app.demo.backends import BACKENDS
    from app.knowledge import store as knowledge_store
    from app.registry import store as registry_store
    from app.registry.adapters import openapi_adapter
    from app.registry.schemas import Visibility
    from app.specs import service as specs_service
    from app.specs import store as specs_store
    from app.tenancy.service import upsert_tenant

    company = COMPANIES[tenant]
    identity = identity_for(tenant)
    if await specs_store.lifecycle(tenant):
        return {"tenant": tenant, "seeded": False}
    await upsert_tenant(tenant, tier="enterprise", name=company["company"])

    backend = BACKENDS[company["backend"]]
    capability = openapi_adapter.capability_from_openapi(
        backend.openapi(), tenant_id=tenant, name=backend.title.removesuffix(" API"),
        base_url=f"{settings.public_base_url.rstrip('/')}/demo-apis/{company['backend']}",
        visibility=Visibility.MARKETPLACE if company.get("publish") else Visibility.PRIVATE,
    ).model_copy(update={"id": _capability_id(tenant)})
    from app.knowledge import capability as kb

    knowledge = kb.build(tenant)
    async with session_scope(tenant_id=tenant) as session:
        await registry_store.save(session, capability)
        await registry_store.save(session, knowledge)
        for title, content, tags in company["knowledge"]:
            await knowledge_store.add_document(session, tenant_id=tenant, title=title, content=content, tags=tags)
        for file_name, tags in company.get("files", []):
            await _ingest_sample(session, tenant, file_name, tags)
        from app.core import audit

        audit.record(session, tenant_id=tenant, actor=identity.user_id, action="capability.register",
                     resource_type="capability", resource_id=capability.id,
                     details={"kind": "openapi", "source": "demo seed"})

    for agent in company["agents"]:
        steps = []
        if agent["mode"] == "model":
            for i, tool in enumerate(agent["tools"]):
                cap = knowledge if tool == kb.TOOL else capability
                schema_tool = next(t for t in cap.tools if t.name == tool)
                steps.append(PlanStep(step_id=tool, kind=StepKind.TOOL_CALL, capability_id=cap.id,
                                      tool_name=tool, argument_mode="model",
                                      instruction=schema_tool.description or tool))
        else:
            for i, (tool, args) in enumerate(agent["steps"]):
                schema_tool = next(t for t in capability.tools if t.name == tool)
                steps.append(PlanStep(step_id=tool, kind=StepKind.TOOL_CALL, capability_id=capability.id,
                                      tool_name=tool, arguments=args, instruction=schema_tool.description or tool,
                                      depends_on=[agent["steps"][i - 1][0]] if i else []))
        runtime = AgentRuntimeConfig(pattern=AgentPattern(agent.get("pattern", "single")), callbacks=SAFETY,
                                     tool_policy=agent.get("policy") or ToolPolicyConfig())
        plan = ExecutionPlan(plan_id=f"plan_demo_{tenant}_{len(steps)}", goal=agent["goal"], steps=steps)
        async with session_scope(tenant_id=tenant) as session:
            await specs_service.approve_plan(session, identity, name=agent["name"], plan=plan, runtime=runtime,
                                             author_notes=f"Built by {company['person']} for {company['company']}.",
                                             polish=False)

    await _seed_evals(tenant)
    await _seed_schedule(tenant)
    return {"tenant": tenant, "seeded": True, "agents": len(company["agents"]), "tools": len(capability.tools)}


async def _ingest_sample(session, tenant: str, file_name: str, tags: list[str]) -> None:
    """Index one of app/static/samples/ the way an upload from the console would."""
    from pathlib import Path

    from app.knowledge import files
    from app.knowledge import store as knowledge_store

    path = Path(__file__).resolve().parent.parent / "static" / "samples" / file_name
    title = path.stem.replace("_", " ")
    for section, content in files.split_sections(files.extract_text(file_name, path.read_bytes()), title):
        await knowledge_store.add_document(session, tenant_id=tenant, title=section, content=content,
                                           tags=[*tags, f"file:{file_name}"])


async def _seed_evals(tenant: str) -> None:
    from app.evals import generator
    from app.evals import store as eval_store
    from app.specs import store as specs_store

    specs = await specs_store.list_specs(tenant)
    await eval_store.save_set(generator.generate_set(tenant, specs, set_id=f"{tenant}-synthetic", include_router=True))

    # DriveHub additionally gets a reviewed golden set, seeded from the same
    # sample file the console's "Upload golden dataset" hint links to --
    # this is exactly what POST /v1/evals/sets/{set_id}/import does with that
    # file, so the demo doesn't depend on anyone having clicked upload first.
    if tenant == "drivehub":
        from pathlib import Path

        from app.evals import golden

        path = Path(__file__).resolve().parent.parent / "static" / "samples" / "drivehub_customer_support_golden.jsonl"
        name = "DriveHub customer support (golden)"
        parsed = golden.load_jsonl(path.read_text(), tenant_id=tenant, set_id="drivehub-support-golden", name=name)
        await golden.add_cases(tenant, "drivehub-support-golden", parsed.cases, name=name)


async def _seed_schedule(tenant: str) -> None:
    from app.scheduling import service as scheduling
    from app.specs import store as specs_store

    agent_name, text, at, repeat = COMPANIES[tenant]["schedule"]
    spec = await specs_store.find_by_name(tenant, agent_name)
    if spec is None:
        return
    zone = ZoneInfo(TZ)
    now = datetime.now(zone)
    first = datetime.combine(now.date(), at, tzinfo=zone)
    while first <= now or (repeat == "weekdays" and first.weekday() >= 5):
        first += timedelta(days=1)
    await scheduling.create(identity_for(tenant), spec_id=spec.spec_id, text=text,
                            run_at=first.astimezone(timezone.utc), repeat=repeat, tz=TZ,
                            title=f"{agent_name}: {text[:50]}")


async def _seed_marketplace() -> None:
    """DriveHub asks to use CrediPath's lending API (car finance); CrediPath
    decides in its Marketplace screen."""
    from app.db import session_scope
    from app.marketplace import service as marketplace_service

    async with session_scope(tenant_id="drivehub") as session:
        await marketplace_service.request_grant(session, capability_id=_capability_id("credipath"),
                                                grantor_tenant_id="credipath", grantee_tenant_id="drivehub")


async def seed_all() -> list[dict]:
    results = [await seed_company(t) for t in COMPANIES]
    if any(r["seeded"] for r in results):
        try:
            await _seed_marketplace()
        except Exception:  # noqa: BLE001
            logger.exception("demo marketplace request failed")
    return results


async def _main() -> None:
    from app.db import init_db

    await init_db()
    for result in await seed_all():
        print(result)


if __name__ == "__main__":
    asyncio.run(_main())
