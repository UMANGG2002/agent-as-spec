"""An offline stand-in model for the demo, so the car-advisor story works
with no model key (local runs, a Vercel demo without GOOGLE_API_KEY).

It is a real ADK `BaseLlm` and goes through the real runtime: the router's
`transfer_to_agent`, the per-agent tool budget, policy, approvals, the MCP
dispatch to the sample APIs, the knowledge-base search, events and the
console trace. Only the *decisions* are rule-based:

  - Router: hands the request to the sub-agent whose name/description shares
    the most words with it (ADK lists them in the system instruction).
  - Car advisor (any agent holding `search_cars`): reads budget, body type,
    fuel, gearbox, city, income, credit score, down payment and tenure out of
    the message, then calls tools in rounds -- several at once where they
    don't depend on each other -- and writes the answer only from what the
    tools and documents returned.
  - Anything else: the generic scripted behaviour (ScriptedToolCallingLlm).

With a live model configured none of this is used.
"""

from __future__ import annotations

import json
import re
from typing import Any, AsyncGenerator

from google.adk.models import LlmRequest, LlmResponse
from google.genai import types

from app.testing.scripted_llm import _NO_USAGE, ScriptedToolCallingLlm

CITIES = {"pune": "Pune", "mumbai": "Mumbai", "bombay": "Mumbai", "bengaluru": "Bengaluru", "bangalore": "Bengaluru",
          "delhi": "Delhi"}
_NUM = r"(\d+(?:[.,]\d+)*)"
_SALES = re.compile(r"\b(book|test[- ]?drive|reserve|hold the car|deposit|send (?:an? )?offer|discount)\b", re.I)
DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def parse_slot(text: str, now=None) -> str | None:
    """'Saturday 11am', 'tomorrow 4 pm', '12 Dec 16:00', '2026-12-12 11:00' -> '2026-12-12T11:00' (IST)."""
    from datetime import datetime, timedelta
    from zoneinfo import ZoneInfo

    t = text.lower()
    now = now or datetime.now(ZoneInfo("Asia/Kolkata"))
    day = None
    if m := re.search(r"(20\d\d)-(\d\d)-(\d\d)", t):
        day = datetime(int(m.group(1)), int(m.group(2)), int(m.group(3))).date()
    elif "tomorrow" in t:
        day = (now + timedelta(days=1)).date()
    elif "today" in t:
        day = now.date()
    else:
        for i, name in enumerate(DAYS):
            if re.search(rf"\b{name[:3]}(?:{name[3:]})?\b", t):
                ahead = (i - now.weekday()) % 7 or 7
                day = (now + timedelta(days=ahead)).date()
                break
        months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
        if day is None and (m := re.search(r"\b(\d{1,2})\s*(" + "|".join(months) + r")[a-z]*", t)):
            month = months.index(m.group(2)) + 1
            year = now.year + (1 if month < now.month else 0)
            day = datetime(year, month, int(m.group(1))).date()
    if day is None:
        return None
    hour, minute = 11, 0
    if m := re.search(r"\b(\d{1,2})(?::(\d\d))?\s*(am|pm)\b", t):
        hour, minute = int(m.group(1)) % 12 + (12 if m.group(3) == "pm" else 0), int(m.group(2) or 0)
    elif m := re.search(r"\b(\d{1,2}):(\d\d)\b", t):
        hour, minute = int(m.group(1)), int(m.group(2))
    return f"{day.isoformat()}T{hour:02d}:{minute:02d}"


def _amount(value: str, unit: str | None) -> int:
    n = float(value.replace(",", ""))
    unit = (unit or "").lower()
    if unit in ("l", "lakh", "lakhs", "lac", "lacs", "lpa"):
        return int(n * 100_000)
    if unit in ("cr", "crore"):
        return int(n * 10_000_000)
    if unit == "k":
        return int(n * 1000)
    return int(n)


_UNIT = r"\s*(lakhs?|lacs?|lpa|l|k|cr|crore)?\b"


def parse_car_query(text: str) -> dict[str, Any]:
    t = text.lower().replace("₹", " ").replace("rs.", " ").replace("inr", " ")
    q: dict[str, Any] = {}
    # Income first ("I earn 18 LPA", "salary 1.1 lakh a month"), so its number isn't read as the budget.
    m = re.search(r"(?:earn|earning|salary|income|take[- ]home|ctc)\D{0,20}?" + _NUM + _UNIT + r"(\s*(?:a|per|/)\s*(?:month|mo|year|yr|annum))?", t)
    income_span = None
    if m:
        amount, unit, per = _amount(m.group(1), m.group(2)), (m.group(2) or ""), (m.group(3) or "")
        yearly = "lpa" in unit or "year" in per or "yr" in per or "annum" in per or "ctc" in m.group(0)
        q["monthly_income_inr"] = amount // 12 if yearly else amount
        income_span = m.span()
    for m in re.finditer(r"(?:under|below|within|upto|up to|max|budget(?: of| is)?|less than|around|about)\s*" + _NUM + _UNIT, t):
        if income_span and income_span[0] <= m.start() < income_span[1]:
            continue
        value = _amount(m.group(1), m.group(2) or ("lakh" if float(m.group(1).replace(",", "")) < 200 else None))
        q["budget_inr"] = int(value * 1.1) if m.group(0).startswith(("around", "about")) else value
        break
    for body in ("sedan", "suv", "hatchback"):
        if body in t or (body == "hatchback" and "hatch" in t):
            q["body_type"] = body
    for fuel, words in {"electric": ("electric", " ev", "ev "), "cng": ("cng",), "diesel": ("diesel",), "petrol": ("petrol",)}.items():
        if any(w in f" {t} " for w in words):
            q["fuel"] = fuel
            break
    if re.search(r"\b(automatic|auto|amt|cvt|dct|dsg|ivt)\b", t):
        q["transmission"] = "automatic"
    elif "manual" in t:
        q["transmission"] = "manual"
    for word, city in CITIES.items():
        if word in t:
            q["city"] = city
            break
    if m := re.search(r"(?:cibil|credit score|score|credit)\D{0,12}(\d{3})\b", t) or \
            re.search(r"\b(\d{3})\s*(?:cibil|credit|score)", t):
        q["credit_score"] = int(m.group(1))
    if m := re.search(r"(?:down ?payment|downpayment|pay upfront|upfront)\D{0,12}" + _NUM + _UNIT, t):
        q["down_payment_inr"] = _amount(m.group(1), m.group(2) or "lakh")
    elif m := re.search(_NUM + _UNIT + r"\s*(?:as\s+)?(?:down ?payment|downpayment|down|upfront)", t):
        q["down_payment_inr"] = _amount(m.group(1), m.group(2) or "lakh")
    if m := re.search(r"existing emi\D{0,12}" + _NUM + _UNIT, t):
        q["existing_emi_inr"] = _amount(m.group(1), m.group(2))
    if m := re.search(r"(\d{1,2})\s*(?:years?|yrs?)\b(?! old)", t):
        q["months"] = min(84, int(m.group(1)) * 12)
    elif m := re.search(r"(\d{2})\s*months?", t):
        q["months"] = min(84, int(m.group(1)))
    if m := re.search(r"\b([a-z]{2}\s?\d{1,2}\s?[a-z]{1,3}\s?\d{3,4})\b", t):
        q["trade_in"] = m.group(1).replace(" ", "").upper()
    q["wants_finance"] = bool(re.search(r"financ|loan|emi|bank|lender|interest|borrow|instal", t)) or \
        "monthly_income_inr" in q or "credit_score" in q
    q["wants_insurance"] = "insur" in t
    q["wants_docs"] = bool(re.search(r"document|paper|kyc|eligib|policy|rule|tax|rto|warranty|test drive|book", t))
    return q


def _lakh(v: int | float | None) -> str:
    return "–" if v is None else f"₹{v / 100_000:.2f} L"


def _rs(v: int | float | None) -> str:
    if v is None:
        return "–"
    s = str(int(round(v)))
    head, tail = s[:-3], s[-3:]
    head = re.sub(r"(\d)(?=(\d\d)+$)", r"\1,", head) if head else ""
    return f"₹{head + ',' if head else ''}{tail}"


class DemoBrainLlm(ScriptedToolCallingLlm):
    model: str = "scripted-demo-brain"

    async def generate_content_async(self, llm_request: LlmRequest, stream: bool = False) -> AsyncGenerator[LlmResponse, None]:
        tools = dict(llm_request.tools_dict or {})
        user_text, results = self._turn(llm_request)
        if "transfer_to_agent" in tools and not any(n == "transfer_to_agent" for n, _ in results):
            target = self._route(user_text, self._system_instruction(llm_request))
            if target:
                yield self._calls([("transfer_to_agent", {"agent_name": target})])
                return
        if any(name.endswith("book_test_drive") for name in tools):
            async for r in self._sales(tools, user_text, results, llm_request):
                yield r
            return
        if any(name.endswith("search_cars") for name in tools):
            if "transfer_to_agent" in tools and _SALES.search(user_text) and not results:
                target = self._route(user_text, self._system_instruction(llm_request))
                if target:  # a booking/offer request reached the advisor: hand it to the sales desk
                    yield self._calls([("transfer_to_agent", {"agent_name": target})])
                    return
            async for r in self._advise(tools, user_text, results):
                yield r
            return
        async for r in super().generate_content_async(llm_request, stream):
            yield r

    # ------------------------------------------------------------ plumbing
    @staticmethod
    def _turn(req: LlmRequest) -> tuple[str, list[tuple[str, Any]]]:
        """The latest user message, and the (tool, response) pairs after it."""
        contents = req.contents or []
        start, text = 0, ""
        for i, c in enumerate(contents):
            if c.role != "user":
                continue
            for p in c.parts or []:
                # Other agents' turns are replayed as user content ("For context:",
                # "[agent] ... returned result" blocks); only the person's own text counts.
                if p.text and not p.text.startswith(("For context:", "[")) and "QUOTED_AGENT_CONTENT" not in p.text:
                    start, text = i, p.text
        results = []
        for c in contents[start:]:
            for p in c.parts or []:
                if p.function_response is not None:
                    results.append((p.function_response.name, p.function_response.response))
        return text, results

    @staticmethod
    def _route(text: str, instruction: str) -> str | None:
        agents = re.findall(r"Agent name: (.+)\nAgent description: ([^\n]*)", instruction)
        stem = lambda w: w[:-1] if w.endswith("s") and len(w) > 4 else w  # noqa: E731
        stop = {"the", "for", "and", "with", "can", "his", "her", "him", "she", "our", "you", "your", "from", "that",
                "this", "what", "where", "which", "want", "need", "please", "give", "get", "his", "they", "them"}
        words = {stem(w) for w in re.findall(r"[a-z]{3,}", text.lower()) if w not in stop}
        synonyms = {"sedan": "car", "suv": "car", "hatchback": "car", "finance": "loan", "emi": "loan",
                    "lpa": "budget", "lakh": "budget", "bank": "loan"}
        words |= {synonyms[w] for w in words if w in synonyms}
        best, score = None, 0
        for name, desc in agents:
            hay = {stem(w) for w in re.findall(r"[a-z]{3,}", f"{name} {desc}".lower().replace("_", " "))}
            s = len(words & hay)
            people = re.findall(r"\b[A-Z][a-z]+ [A-Z][a-z]+\b", desc)
            if people and not any(p.lower() in text.lower() for p in people):
                s -= 4  # a runbook written for one named customer isn't for everyone else
            if s > score:
                best, score = name.strip(), s
        return best

    def _calls(self, calls: list[tuple[str, dict]]) -> LlmResponse:
        parts = [types.Part(function_call=types.FunctionCall(name=n, args=a)) for n, a in calls]
        return LlmResponse(content=types.Content(role="model", parts=parts), usage_metadata=_NO_USAGE)

    def _text(self, text: str) -> LlmResponse:
        return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=text)]), usage_metadata=_NO_USAGE)

    @staticmethod
    def _args(tools: dict, name: str, api_args: dict) -> dict:
        """Model-args step tools take {"arguments": {...}} (+ confidence when gated)."""
        try:
            schema = tools[name]._get_declaration().parameters_json_schema or {}
        except Exception:  # noqa: BLE001
            schema = {}
        props = schema.get("properties", {})
        out: dict[str, Any] = {"arguments": api_args} if "arguments" in props else dict(api_args)
        if "confidence" in props:
            out.update(confidence=0.9, rationale="matches the buyer's request")
        return out

    # ------------------------------------------------------------ car advisor
    async def _advise(self, tools: dict, text: str, results: list[tuple[str, Any]]) -> AsyncGenerator[LlmResponse, None]:
        q = parse_car_query(text)
        tool = {api: name for name in tools for api in (
            "search_cars", "compare_cars", "get_on_road_price", "get_finance_options", "check_loan_eligibility",
            "quote_emi", "get_insurance_quote", "value_trade_in", "list_showrooms", "search_knowledge") if name.endswith(api)}
        got: dict[str, list[Any]] = {}
        for name, resp in results:
            api = next((a for a, n in tool.items() if n == name), name)
            out = resp.get("output") if isinstance(resp, dict) and "output" in resp else resp
            if isinstance(out, dict) and set(out) == {"result"}:
                out = out["result"]
            if isinstance(out, str):
                try:
                    out = json.loads(out)
                except ValueError:
                    pass
            got.setdefault(api, []).append(out)
        city = q.get("city", "Pune")

        def call(api: str, args: dict) -> tuple[str, dict]:
            return tool[api], self._args(tools, tool[api], args)

        car_intent = any(k in q for k in ("budget_inr", "body_type", "fuel", "transmission", "trade_in")) or \
            bool(re.search(r"\b(cars?(?!\s+(?:loan|insurance|finance))|suggest|recommend|stock|buy|which model)\b", text.lower()))
        if not car_intent and "search_knowledge" in tool:
            # A rules / paperwork question: answer from the documents alone.
            if "search_knowledge" not in got:
                yield self._calls([call("search_knowledge", {"query": text, "limit": 3})])
                return
            yield self._text(self._docs_answer(got["search_knowledge"][0]))
            return

        # Round 1: stock + the documents, side by side.
        if "search_cars" not in got:
            search = {k: q[k] for k in ("body_type", "fuel", "transmission") if k in q}
            if "budget_inr" in q:
                search["max_price_inr"] = q["budget_inr"]
            search["sort"] = "price_desc"
            calls = [call("search_cars", search)]
            topic = " ".join(filter(None, [
                "car loan eligibility documents lender" if q["wants_finance"] else "",
                "insurance add-ons" if q["wants_insurance"] else "",
                f"{q.get('body_type', '')} buying guide" if q.get("body_type") else "",
                "on-road price road tax" if q["wants_finance"] or q.get("city") else ""])) or text
            if "search_knowledge" in tool:
                calls.append(call("search_knowledge", {"query": topic, "limit": 3}))
            if q.get("trade_in") and "value_trade_in" in tool:
                calls.append(call("value_trade_in", {"registration": q["trade_in"]}))
            yield self._calls(calls)
            return

        cars = [c for c in (got["search_cars"][0] or []) if isinstance(c, dict)] if got.get("search_cars") else []
        local = [c for c in cars if c.get("city") == city]
        shortlist = (local + [c for c in cars if c not in local])[:3]
        if not shortlist:
            yield self._text(self._no_match(q))
            return

        # Round 2: compare the shortlist, on-road price for each, showrooms.
        if "get_on_road_price" not in got and "get_on_road_price" in tool:
            calls = [call("get_on_road_price", {"car_id": c["car_id"], "city": city}) for c in shortlist]
            if len(shortlist) > 1 and "compare_cars" in tool:
                calls.append(call("compare_cars", {"car_ids": ",".join(c["car_id"] for c in shortlist)}))
            if "list_showrooms" in tool:
                calls.append(call("list_showrooms", {"city": city}))
            yield self._calls(calls)
            return

        prices = {p["car_id"]: p for p in got.get("get_on_road_price", []) if isinstance(p, dict) and "car_id" in p}
        pick = shortlist[0]
        on_road = prices.get(pick["car_id"], {}).get("on_road_price_inr", pick["price_inr"])

        # Round 3: lenders for the top pick, the buyer's borrowing limit, insurance.
        if q["wants_finance"] and "get_finance_options" not in got and "get_finance_options" in tool:
            calls = [call("get_finance_options", {"price_inr": on_road, "city": city, "credit_score": q.get("credit_score", 0),
                                                  "used_car": pick.get("km_driven", 0) > 0, "months": q.get("months", 60)})]
            if q.get("monthly_income_inr") and "check_loan_eligibility" in tool:
                calls.append(call("check_loan_eligibility", {"monthly_income_inr": q["monthly_income_inr"],
                                                             "existing_emi_inr": q.get("existing_emi_inr", 0),
                                                             "credit_score": q.get("credit_score", 0),
                                                             "months": q.get("months", 60)}))
            if "get_insurance_quote" in tool:
                calls.append(call("get_insurance_quote", {"car_id": pick["car_id"]}))
            yield self._calls(calls)
            return

        # Round 4: the EMI at the best eligible rate with the buyer's own down payment.
        fin = (got.get("get_finance_options") or [None])[0]
        best = fin.get("best_rate") if isinstance(fin, dict) else None
        trade = (got.get("value_trade_in") or [None])[0]
        down = q.get("down_payment_inr", 0) + (trade.get("estimated_value_inr", 0) if isinstance(trade, dict) else 0)
        if best and down and "quote_emi" not in got and "quote_emi" in tool:
            down = max(down, on_road - best["max_loan_inr"])
            yield self._calls([call("quote_emi", {"price_inr": on_road, "down_payment_inr": down,
                                                  "months": best["months"], "annual_rate_pct": best["annual_rate_pct"]})])
            return

        yield self._text(self._answer(q, city, shortlist, prices, got, down))

    # ------------------------------------------------------------ sales desk
    async def _sales(self, tools: dict, text: str, results: list, req: LlmRequest) -> AsyncGenerator[LlmResponse, None]:
        tool = {api: name for name in tools for api in ("search_customers", "search_cars", "book_test_drive",
                "create_offer", "reserve_car", "list_test_drives", "search_knowledge") if name.endswith(api)}
        got: dict[str, Any] = {}
        for name, resp in results:
            api = next((a for a, n in tool.items() if n == name), name)
            got[api] = resp  # the latest response per tool (after an approval, the real result)
        def out(api: str) -> Any:
            resp = got.get(api)
            value = resp.get("output") if isinstance(resp, dict) else None
            return value["result"] if isinstance(value, dict) and set(value) == {"result"} else value
        t = text.lower()
        wants = {"book_test_drive": bool(re.search(r"test[- ]?drive|\bdrive\b|\bbook\b(?! the car)", t)),
                 "create_offer": bool(re.search(r"offer|discount", t)),
                 "reserve_car": bool(re.search(r"reserve|hold the car|deposit|book the car", t))}
        call = lambda api, args: (tool[api], self._args(tools, tool[api], args))  # noqa: E731

        if "search_customers" not in got:
            name = None
            if m := re.search(r"\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)", text) or re.search(r"\b(?:buyer|customer|client)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)", text):
                name = m.group(1)
            if not name:
                yield self._text("Which buyer is this for? Give me their name (for example Karan Malhotra) and the car.")
                return
            yield self._calls([call("search_customers", {"name": name.split()[0]}),
                               call("search_cars", {"limit": 50, "sort": "price_asc"})])
            return
        buyers = out("search_customers") or []
        if not buyers:
            yield self._text("I couldn't find that buyer. Check the name, or add them in the CRM first.")
            return
        buyer = buyers[0]
        car = self._pick_car(text, out("search_cars") or [], self._earlier_text(req), buyer.get("city"))
        if car is None:
            yield self._text(f"Which car should I use for {buyer['name']}? Name the model (e.g. Verna) or a stock id like CAR-106.")
            return
        pending = []
        if wants["book_test_drive"] and "book_test_drive" not in got:
            slot = parse_slot(text)
            if slot is None:
                yield self._text(f"When should {buyer['name']} drive the {car['make']} {car['model']}? e.g. 'Saturday 11am'.")
                return
            pending.append(call("book_test_drive", {"car_id": car["car_id"], "customer_id": buyer["customer_id"], "slot": slot}))
        if wants["create_offer"] and "create_offer" not in got:
            m = re.search(_NUM + _UNIT + r"\s*(?:off|discount)", t) or re.search(r"discount\D{0,15}" + _NUM + _UNIT, t)
            amount = _amount(m.group(1), m.group(2)) if m else 15000
            pending.append(call("create_offer", {"car_id": car["car_id"], "customer_id": buyer["customer_id"],
                                                 "discount_inr": min(amount, 50000), "valid_days": 7}))
        if wants["reserve_car"] and "reserve_car" not in got:
            m = re.search(_NUM + _UNIT + r"\s*(?:rs\.?|rupees?)?\s*deposit", t) or re.search(r"deposit\D{0,6}" + _NUM + _UNIT, t)
            pending.append(call("reserve_car", {"car_id": car["car_id"], "customer_id": buyer["customer_id"],
                                                "deposit_inr": max(5000, _amount(m.group(1), m.group(2)) if m else 11000)}))
        if pending:
            yield self._calls(pending)
            return
        lines = [f"For **{buyer['name']}** ({buyer.get('city')}, budget {_lakh(buyer.get('budget_inr'))}) — "
                 f"**{car['make']} {car['model']} {car['year']}** ({car['car_id']}, {_lakh(car['price_inr'])}):"]
        for api, label in (("book_test_drive", "Test drive"), ("create_offer", "Offer"), ("reserve_car", "Reservation")):
            resp = got.get(api)
            if not isinstance(resp, dict):
                continue
            if resp.get("status") == "awaiting_approval":
                lines.append(f"• {label}: waiting for approval ({'; '.join(resp.get('reasons') or []) or 'policy'}).")
            elif resp.get("ok") is False:
                lines.append(f"• {label}: not done — {resp.get('error') or resp.get('status')}.")
            else:
                o = resp.get("output") or {}
                lines.append(f"• {label}: **{o.get('status', 'done')}** — {o.get('message', '')} (ref {o.get('reference', '–')})")
        if len(lines) == 1:
            lines.append("Tell me what to do: book a test drive, send an offer (say the discount) or reserve it with a deposit.")
        yield self._text("\n".join(lines))

    @staticmethod
    def _earlier_text(req: LlmRequest) -> str:
        return " ".join(p.text for c in (req.contents or []) for p in (c.parts or []) if p.text)

    @staticmethod
    def _pick_car(text: str, cars: list, earlier: str, city: str | None) -> dict | None:
        cars = [c for c in cars if isinstance(c, dict)]
        if m := re.search(r"CAR-\d+", text, re.I):
            return next((c for c in cars if c["car_id"].lower() == m.group(0).lower()), None)
        def match(src: str) -> list:
            src = src.lower()
            hits = [c for c in cars if c["model"].split()[0].lower() in src]
            hits.sort(key=lambda c: (c.get("city") != city, -sum(w.lower() in src for w in c["model"].split())))
            return hits
        hits = match(text)
        if not hits and (m := re.findall(r"Best fit: ([^(*]+)", earlier)):
            hits = match(m[-1])
        return hits[0] if hits else None

    @staticmethod
    def _docs_answer(docs: Any) -> str:
        results = docs.get("results") if isinstance(docs, dict) else None
        if not results:
            return "I couldn't find that in our documents. Ask the sales desk, or add the policy under Knowledge."
        lines = ["Here's what our documents say:", ""]
        for r in results[:3]:
            lines.append(f"**{r['title']}**")
            lines.append(r["passage"])
            lines.append("")
        lines.append(f"Sources: {'; '.join(r['title'] for r in results[:3])}.")
        return "\n".join(lines)

    @staticmethod
    def _no_match(q: dict) -> str:
        want = " ".join(filter(None, [q.get("transmission"), q.get("fuel"), q.get("body_type") or "car"]))
        return (f"No {want} in stock{' under ' + _lakh(q['budget_inr']) if 'budget_inr' in q else ''} right now. "
                "Raise the budget a little, or drop the gearbox/fuel filter, and I'll search again.")

    @staticmethod
    def _answer(q: dict, city: str, shortlist: list, prices: dict, got: dict, down: int) -> str:
        pick = shortlist[0]
        pp = prices.get(pick["car_id"], {})
        want = " ".join(filter(None, [q.get("transmission"), q.get("fuel"), q.get("body_type") or "car"]))
        lines = [f"**Best fit: {pick['make']} {pick['model']} ({pick['year']}, {pick['fuel']} {pick.get('transmission', '')})** — "
                 f"{_lakh(pick['price_inr'])} asking, **{_lakh(pp.get('on_road_price_inr'))} on-road in {city}**.", ""]
        budget = f" under {_lakh(q['budget_inr'])}" if "budget_inr" in q else ""
        if "budget_inr" in q and pp.get("on_road_price_inr", 0) > q["budget_inr"]:
            lines.insert(1, f"Heads-up: taxes and insurance take it {_lakh(pp['on_road_price_inr'] - q['budget_inr'])} "
                            "over your budget on-road; the cheaper options below stay within it.")
        plural = {"sedan": "sedans", "suv": "SUVs", "hatchback": "hatchbacks", "car": "cars"}
        label = " ".join(filter(None, [q.get("transmission"), q.get("fuel", "").upper() if q.get("fuel") == "cng" else q.get("fuel"),
                                       plural[q.get("body_type") or "car"]]))
        lines.append(f"**{label[0].upper() + label[1:]}{budget} in stock** (on-road in {city}):")
        for c in shortlist:
            p = prices.get(c["car_id"], {})
            used = f"{c['km_driven']:,} km, {c.get('owners', 1)} owner" if c.get("km_driven") else "new"
            lines.append(f"• {c['make']} {c['model']} {c['year']} · {c.get('transmission', '')} · {used} · "
                         f"{c.get('boot_litres', '?')} L boot · {c.get('airbags', '?')} airbags · {c.get('city')} — "
                         f"{_lakh(c['price_inr'])} → **{_lakh(p.get('on_road_price_inr'))}** on-road")
        cmp_ = (got.get("compare_cars") or [None])[0]
        if isinstance(cmp_, dict):
            by_id = {c["car_id"]: f"{c['make']} {c['model']}" for c in shortlist}
            lines.append(f"Cheapest: {by_id.get(cmp_.get('cheapest'), cmp_.get('cheapest'))} · most economical: "
                         f"{by_id.get(cmp_.get('most_economical'), cmp_.get('most_economical'))} · biggest boot: "
                         f"{by_id.get(cmp_.get('biggest_boot'), cmp_.get('biggest_boot'))}.")
        fin = (got.get("get_finance_options") or [None])[0]
        if isinstance(fin, dict):
            score = f", credit score {q['credit_score']}" if q.get("credit_score") else ""
            lines += ["", f"**Where to finance it** (on {_lakh(fin.get('price_inr'))} on-road, "
                          f"{'pre-owned' if fin.get('used_car') else 'new'}{score}):"]
            for o in fin.get("offers", []):
                if o.get("eligible"):
                    lines.append(f"• {o['lender']}: {o['annual_rate_pct']}% · lends up to {_lakh(o['max_loan_inr'])} · "
                                 f"EMI {_rs(o['emi_inr'])} × {o['months']} · fee {_rs(o['processing_fee_inr'])} · {o['approval_time']}")
                else:
                    lines.append(f"• {o['lender']}: not available ({o['why_not']})")
        elig = (got.get("check_loan_eligibility") or [None])[0]
        emi = (got.get("quote_emi") or [None])[0]
        if isinstance(emi, dict):
            paid = (fin.get("price_inr", 0) if isinstance(fin, dict) else 0) - emi["loan_amount_inr"]
            note = f" (you offered {_rs(down)}; the lender needs at least {_rs(paid)})" if paid > down else ""
            down = paid
            lines.append(f"With {_rs(down)} down{note}: loan {_lakh(emi['loan_amount_inr'])} at {emi['annual_rate_pct']}% → "
                         f"**EMI {_rs(emi['emi_inr'])} for {emi['months']} months**.")
        if isinstance(elig, dict):
            ok = isinstance(emi, dict) and emi["emi_inr"] <= elig["max_emi_inr"]
            lines.append(f"Affordability: on {_rs(q.get('monthly_income_inr'))}/month you can carry up to "
                         f"{_rs(elig['max_emi_inr'])} in EMIs (50% rule), i.e. a loan of about {_lakh(elig['max_loan_inr'])}"
                         + (" — this EMI fits comfortably." if ok else "."))
        ins = (got.get("get_insurance_quote") or [None])[0]
        if isinstance(ins, dict) and ins.get("premium_inr"):
            lines.append(f"Insurance: about {_rs(ins['premium_inr'])} a year, {ins.get('cover', 'comprehensive')}.")
        docs = (got.get("search_knowledge") or [None])[0]
        used = []
        if isinstance(docs, dict) and docs.get("results"):
            lines += ["", "**From our documents:**"]
            for r in docs["results"][:3]:
                passage = r["passage"].split("\n")
                key = next((p for p in passage if re.search(r"document|percent|score|zero dep|road tax|automatic", p, re.I)), passage[0])
                lines.append(f"• “{r['title']}”: {key[:260]}{'…' if len(key) > 260 else ''}")
                used.append(r["title"])
        rooms = (got.get("list_showrooms") or [None])[0]
        if isinstance(rooms, list) and rooms:
            r = rooms[0]
            lines += ["", f"Next step: test-drive at {r['name']} ({r['address']}, {r['open']})"
                          + (" or at home" if r.get("home_test_drive") else "") + ". Want me to hand this to the sales desk to book it?"]
        if used:
            lines.append(f"Sources: {'; '.join(used)}.")
        return "\n".join(lines)
