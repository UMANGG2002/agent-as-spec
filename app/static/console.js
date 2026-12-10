/* Agent-as-Spec operator console. Vanilla JS, no build step, same-origin API.
   Every interpolated value is escaped by `h` unless wrapped in raw(): this page
   shows text written by other tenants (marketplace listings, agent output). */
"use strict";

/* ------------------------------------------------------------------ core */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function fmt(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(fmt).join("");
  if (v === null || v === undefined || v === false) return "";
  return esc(v);
}
function h(strings, ...vals) { let out = strings[0]; vals.forEach((v, i) => { out += fmt(v) + strings[i + 1]; }); return raw(out); }
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* private mode */ } },
};
const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const num = (n) => (n == null ? "–" : Number(n).toLocaleString());
const pct = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const ms = (v) => (v == null ? "–" : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);
// The API returns UTC; SQLite drops the offset, so an offset-less timestamp is UTC too.
const toDate = (iso) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
function ago(iso) {
  if (!iso) return "–";
  const s = (Date.now() - toDate(iso).getTime()) / 1000, a = Math.abs(s);
  if (a < 60) return "just now";
  const u = a < 3600 ? `${Math.floor(a / 60)}m` : a < 86400 ? `${Math.floor(a / 3600)}h` : `${Math.floor(a / 86400)}d`;
  return s < 0 ? `in ${u}` : `${u} ago`;
}
const when = (iso) => (iso ? toDate(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "–");
const json = (v) => JSON.stringify(v, null, 2);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

const S = { token: store.get("token"), who: null, route: "map", cache: {}, pending: 0 };

async function api(path, { method, body, headers, text } = {}) {
  const res = await fetch(path, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: { ...(body !== undefined && !text ? { "Content-Type": "application/json" } : {}),
               ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}), ...(headers || {}) },
    body: body === undefined ? undefined : text ? body : JSON.stringify(body),
  });
  if (res.status === 401 && S.token) { signOut("Your session expired. Sign in again."); throw new Error("signed out"); }
  if (res.status === 204) return null;
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("json") ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const d = data && data.detail;
    const msg = typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => `${(x.loc || []).slice(-1)}: ${x.msg}`).join("; ") : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}
function toast(text, kind = "") {
  const el = document.createElement("div"); el.className = `toast ${kind}`; el.textContent = text;
  $("#toasts").append(el); setTimeout(() => el.remove(), kind === "bad" ? 7000 : 4000);
}
async function busy(btn, fn) {
  if (btn && btn.disabled) return;
  if (!btn) { try { return await fn(); } catch (e) { if (e.message !== "signed out") toast(e.message, "bad"); return; } }
  const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spin"></span>${old}`;
  try { return await fn(); } catch (e) { if (e.message !== "signed out") toast(e.message, "bad"); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
}
async function copy(text) { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { window.prompt("Copy:", text); } }
function modal(content) { $("#modal").innerHTML = String(h`<div class="overlay" data-close><div class="card modal">${content}</div></div>`); }
function closeModal() { $("#modal").innerHTML = ""; }
const empty = (title, text = "", action = "") => h`<div class="empty"><b>${title}</b>${text}${action ? h`<div style="margin-top:12px">${action}</div>` : ""}</div>`;
const badge = (text, kind = "") => h`<span class="badge ${kind}">${text}</span>`;
const statusBadge = (s) => badge(String(s || "").replaceAll("_", " "),
  { succeeded: "ok", active: "ok", approved: "ok", completed: "ok", live: "ok", pending: "warn", paused: "warn",
    awaiting_input: "warn", awaiting_approval: "warn", queued: "info", running: "info", failed: "bad", denied: "bad",
    expired: "bad", archived: "", cancelled: "", done: "" }[s] || "");

/* ------------------------------------------------------------------ icons */
const PATHS = {
  overview: "M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 9h8V3h-8z", map: "M12 7a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM5 22a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM19 22a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM12 7v5M12 12l-6 5M12 12l6 5", audit: "M9 12h6M9 16h6M9 8h2M6 3h9l4 4v14H6z",
  discover: "M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5", connect: "M9 3v5M15 3v5M6 8h12v3a6 6 0 01-12 0zM12 17v4",
  builder: "M14 4l6 6-10 10H4v-6zM12 6l6 6", agents: "M12 3v3M5 8h14v11H5zM9 13h.01M15 13h.01M3 12v3M21 12v3",
  playground: "M4 5h16v11H8l-4 4z", approvals: "M9 12l2 2 4-4M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z",
  schedules: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2", evals: "M9 3h6M10 3v6l-6 10a1.5 1.5 0 001.3 2h13.4a1.5 1.5 0 001.3-2L14 9V3",
  knowledge: "M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3zM5 17a3 3 0 013-3h11", market: "M3 9l2-5h14l2 5M3 9h18v11H3zM9 20v-6h6v6",
  out: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10", car: "M5 17h14M4 17v-5l2-5h12l2 5v5M7 17v2M17 17v2",
  bag: "M6 8h12l1 12H5zM9 8V6a3 3 0 016 0v2", bank: "M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18",
  truck: "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z",
};
const icon = (n) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${PATHS[n]}"/></svg>`);

/* ------------------------------------------------------------------ sign-in */
const DEMO = [
  { tenant: "drivehub", user: "priya.sharma", name: "DriveHub", industry: "Car marketplace", person: "Priya Sharma", role: "Head of Sales", c: "#f97316", ic: "car",
    blurb: "Find cars, quote finance, send offers and book test drives.",
    prompts: [
      ["Sedan + finance", "Automatic sedan under 12 lakh in Pune for Karan Malhotra. He earns 1.1 lakh a month, CIBIL 762, 2 lakh down. Where can he get finance?"],
      ["Book + offer", "Book a test drive of the Verna for Karan Malhotra on Saturday 11am and send him an offer with 25000 discount"],
      ["CNG on a budget", "Need a CNG car under 10 lakh in Pune, 5 years loan, CIBIL 720, I earn 60k a month"],
      ["Loan paperwork", "What documents do I need for a car loan, and which lender takes a 690 credit score?"],
      ["Family SUV", "Automatic SUV under 17 lakh in Mumbai for Fatima Shaikh, earns 2.1 lakh a month, CIBIL 802, trade-in MH02CD1122, finance options and insurance"],
      ["Reserve", "Reserve the Slavia for Ananya Joshi with 11000 deposit"],
    ] },
  { tenant: "cartnest", user: "rahul.mehta", name: "CartNest", industry: "E-commerce", person: "Rahul Mehta", role: "Head of Support", c: "#8b5cf6", ic: "bag",
    blurb: "Resolve orders, refunds and tickets with approval limits." },
  { tenant: "credipath", user: "ananya.iyer", name: "CrediPath", industry: "Lending", person: "Ananya Iyer", role: "Chief Credit Officer", c: "#10b981", ic: "bank",
    blurb: "Underwriting, KYC and collections with inbox sign-off." },
  { tenant: "freightline", user: "vikram.singh", name: "FreightLine", industry: "Logistics", person: "Vikram Singh", role: "Operations Manager", c: "#0ea5e9", ic: "truck",
    blurb: "Catch delays, reroute shipments and dispatch the fleet." },
];
const demoFor = (t) => DEMO.find((d) => d.tenant === t);

function signInView() {
  return h`<div class="signin"><div class="box">
    <div class="row" style="margin-bottom:22px"><div class="brand" style="padding:0;color:var(--text)"><span class="logo">${icon("agents")}</span>Agent-as-Spec</div></div>
    <h1 style="font-size:34px;max-width:720px;line-height:1.15">The control plane for your agent workforce.</h1>
    <p class="mut" style="max-width:700px;margin:10px 0 26px">Connect any API or MCP server, compose governed agents from its tools, evaluate them, put them live behind a router, and operate them with approvals, schedules and a full audit trail.</p>
    ${S.meta?.access_code_required ? h`<div class="card codebox"><div class="bd row nowrap"><span class="ti">${icon("approvals")}</span><label class="field grow"><span>Demo access code</span><input id="accesscode" type="password" autocomplete="current-password" placeholder="Ask the person who shared this link"></label></div></div>` : ""}
    <div class="grid g4">${DEMO.map((d) => h`<div class="card persona" style="--c:${d.c}" data-act="signin" data-tenant="${d.tenant}" data-user="${d.user}">
      <div class="ic">${icon(d.ic)}</div><h2 style="margin-top:12px">${d.name}</h2><div class="small mut">${d.industry}</div>
      <p class="small" style="margin:10px 0">${d.blurb}</p><div class="small"><b>${d.person}</b> <span class="mut">· ${d.role}</span></div></div>`)}</div>
    <div class="card" style="margin-top:18px"><div class="bd">
      <form data-form="signin" class="row nowrap"><label class="field grow"><span>Workspace (tenant id)</span><input name="tenant" placeholder="acme" required pattern="[A-Za-z0-9_.\\-]+"></label>
      <label class="field grow"><span>User</span><input name="user" placeholder="you@company.com" required></label>
      <button class="btn primary" style="margin-top:20px">Open workspace</button></form>
      <details style="margin-top:12px"><summary class="small mut" style="cursor:pointer">Have an access token from your identity provider?</summary>
        <form data-form="token" class="row nowrap" style="margin-top:8px"><input name="token" placeholder="eyJhbGciOi…" required><button class="btn">Use token</button></form></details>
      <div class="hint">${S.meta?.environment === "demo" ? "Hosted demo: sample data, sample backends, sign-in protected by an access code." : "Workspace sign-in uses the development token endpoint, which exists only in local and test environments."} Production deployments sign in through your identity provider.</div>
    </div></div></div></div>`;
}
async function signIn(tenant, user) {
  const code = ($("#accesscode")?.value || "").trim();
  if (S.meta?.access_code_required && !code) { $("#accesscode")?.focus(); throw new Error("Enter the demo access code first."); }
  const r = await api("/auth/dev-token", { body: { tenant_id: tenant, user_id: user, scopes: ["*"], access_code: code } });
  S.token = r.access_token; store.set("token", S.token); S.cache = {}; S.builder = null;
  Playground.sid = null; Playground.stop();
  if (location.hash && location.hash !== "#/map") history.replaceState(null, "", "#/map");
  await boot();
}
function signOut(message) {
  S.token = null; S.who = null; S.cache = {}; store.set("token", null);
  if (Playground.ctrl) Playground.ctrl.abort();
  render(); if (message) toast(message);
}

/* ------------------------------------------------------------------ shell */
const NAV = [
  ["Operate", [["map", "Agent map"], ["playground", "Playground"], ["agents", "Agents"], ["approvals", "Approvals"], ["schedules", "Schedules"]]],
  ["Build", [["connect", "Connect a system"], ["discover", "Discover tools"], ["builder", "Agent builder"], ["knowledge", "Knowledge"]]],
  ["Govern", [["evals", "Evaluations"], ["market", "Marketplace"]]],
  ["Insights", [["overview", "Dashboard"]]],
];
const TITLES = { ...Object.fromEntries(NAV.flatMap(([, items]) => items)), audit: "Audit log" };

function shell(body) {
  const w = S.who, d = demoFor(w.tenant_id);
  const model = { live: ["Live model", "ok"], demo: ["Offline demo model", "info"], scripted: ["Scripted model", "warn"], none: ["No model configured", "bad"] }[w.model];
  return h`<div class="app">
    <aside class="side">
      <div class="brand"><span class="logo">${icon("agents")}</span>Agent-as-Spec</div>
      <div class="ws"><div class="n">${d ? d.name : w.tenant_id}</div><div class="m">${d ? d.industry : "workspace"} · ${w.limits.tier} tier</div></div>
      ${NAV.map(([group, items]) => h`<div class="navgroup"><div class="t">${group}</div>${items.map(([id, label]) =>
        h`<a class="nav ${S.route === id ? "on" : ""}" href="#/${id}">${icon(id === "market" ? "market" : id)}<span>${label}</span>${id === "approvals" && S.pending ? h`<span class="count badge warn">${S.pending}</span>` : ""}</a>`)}</div>`)}
      <div class="foot"><div>${w.user_id}</div><div class="row" style="margin-top:6px"><a class="nav" style="padding:4px 0" data-act="signout">${icon("out")}Sign out</a></div>
        <div style="margin-top:8px"><a href="/ui/classic.html" style="color:var(--sidemut)">Classic UI</a> · <a href="/docs" style="color:var(--sidemut)">API</a></div></div>
    </aside>
    <main class="main">
      <div class="top"><div class="crumb">${d ? d.name : w.tenant_id} / <b>${TITLES[S.route] || ""}</b></div>
        <span class="right"></span>
        <span class="badge ${model[1]}" title="${w.model_name}"><span class="dot"></span>${model[0]}</span>
        <span class="badge">${w.environment}</span><span class="badge">${w.runner_mode} runner</span></div>
      <div class="page" id="page">${body}</div>
    </main></div>`;
}
function head(title, text, actions = "") {
  return h`<div class="pagehead"><div><h1>${title}</h1>${text ? h`<p>${text}</p>` : ""}</div><div class="row">${actions}</div></div>`;
}

/* ================================================================== views */
const V = {};

/* ---------------------------------------------------------- overview */
function barChart(series) {
  const W = 720, H = 180, pad = 26, n = series.length, bw = (W - pad * 2) / n;
  const max = Math.max(1, ...series.map((d) => d.ok + d.failed + d.other));
  const y = (v) => H - 22 - (v / max) * (H - 40);
  const bars = series.map((d, i) => {
    const x = pad + i * bw + bw * 0.18, w = bw * 0.64; let top = H - 22, out = "";
    for (const [k, cls] of [["ok", "bar-ok"], ["other", "bar-other"], ["failed", "bar-bad"]]) {
      if (!d[k]) continue; const hgt = (H - 22) - y(d[k]); top -= hgt;
      out += `<rect class="${cls}" x="${x}" y="${top}" width="${w}" height="${hgt}" rx="2"><title>${d.date}: ${d[k]} ${k}</title></rect>`;
    }
    const label = i % Math.ceil(n / 7) === 0 ? `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${d.date.slice(5)}</text>` : "";
    return out + label;
  }).join("");
  const grid = [0.5, 1].map((f) => `<line x1="${pad}" x2="${W - pad}" y1="${y(max * f)}" y2="${y(max * f)}"/><text x="${pad - 6}" y="${y(max * f) + 3}" text-anchor="end">${Math.round(max * f)}</text>`).join("");
  return raw(`<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${bars}</svg>`);
}
V.overview = async () => {
  const o = await api("/v1/console/overview?days=14"), inv = o.invocations;
  const kpi = (l, v, s = "") => h`<div class="card kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const active = o.agents.by_status.active || 0;
  return h`${head("Dashboard", "How your agents are doing over the last 14 days.", h`<a class="btn" href="#/map">${icon("map")} Agent map</a><a class="btn" href="#/playground">Open playground</a><a class="btn primary" href="#/builder">New agent</a>`)}
  <div class="grid g4">
    ${kpi("Conversations run", num(inv.total), `${num(o.sessions)} sessions`)}
    ${kpi("Success rate", pct(inv.success_rate), `${num(inv.by_status.failed || 0)} failed · ${num(inv.by_status.awaiting_input || 0)} paused for input`)}
    ${kpi("Latency p50 / p95", h`${ms(inv.p50_ms)} <span class="mut" style="font-size:16px">/ ${ms(inv.p95_ms)}</span>`, "per agent turn")}
    ${kpi("Model tokens", num(inv.tokens_in + inv.tokens_out), `${num(inv.tokens_in)} in · ${num(inv.tokens_out)} out`)}
    ${kpi("Live agents", num(active), `${num(o.agents.by_status.paused || 0)} paused · ${num(o.agents.by_status.archived || 0)} archived`)}
    ${kpi("Tools connected", num(o.capabilities.tools), `${num(o.capabilities.total)} systems · ${num(o.capabilities.owned)} owned`)}
    ${kpi("Pending approvals", num(o.approvals.by_status.pending || 0), `${num(o.approvals.by_status.approved || 0)} approved · ${num(o.approvals.by_status.denied || 0)} denied`)}
    ${kpi("Latest eval pass rate", pct(o.evals.latest_pass_rate), `${num(o.schedules.active)} active schedules`)}
  </div>
  <div class="grid g3" style="margin-top:16px">
    <div class="card span2"><div class="hd"><h2>Agent turns per day</h2><span class="right row small mut"><span class="row"><span class="dot" style="color:var(--accent)"></span>succeeded</span><span class="row"><span class="dot" style="color:var(--faint)"></span>paused/other</span><span class="row"><span class="dot" style="color:var(--bad)"></span>failed</span></span></div>
      <div class="bd">${inv.total ? barChart(inv.daily) : empty("No conversations yet", "Run a runbook from the Playground to see traffic here.", h`<a class="btn primary" href="#/playground">Open playground</a>`)}</div></div>
    <div class="card"><div class="hd"><h2>Needs your attention</h2><a class="right small" href="#/approvals">Approvals inbox</a></div>
      <div class="list">${o.approvals.pending.length ? o.approvals.pending.map((a) => h`<div class="item"><div class="row between"><b class="mono">${a.tool_name}</b>${badge("pending", "warn")}</div>
        <div class="small mut">${a.spec_name} · ${ago(a.requested_at)}</div><div class="small">${(a.reasons || []).join("; ")}</div></div>`) : empty("Nothing waiting", "Calls that need sign-off appear here.")}</div></div>
  </div>
  <div class="grid g3" style="margin-top:16px">
    <div class="card"><div class="hd"><h2>Busiest agents</h2></div><div class="bd flush">${o.agents.top.length ? h`<table><thead><tr><th>Agent</th><th>Turns</th><th>Failed</th><th>Tokens</th></tr></thead><tbody>
      ${o.agents.top.map((a) => h`<tr><td>${a.name}</td><td>${num(a.runs)}</td><td>${num(a.failed)}</td><td>${num(a.tokens)}</td></tr>`)}</tbody></table>` : empty("No traffic yet")}</div></div>
    <div class="card"><div class="hd"><h2>Recent turns</h2></div><div class="list scroll" style="max-height:330px">${inv.recent.length ? inv.recent.map((r) => h`<div class="item"><div class="row between"><b>${r.agent}</b>${statusBadge(r.status)}</div>
      <div class="small mut">${ago(r.at)} · ${ms(r.ms)}</div>${r.error ? h`<div class="small" style="color:var(--bad)">${r.error}</div>` : ""}</div>`) : empty("No turns yet")}</div></div>
    <div class="card"><div class="hd"><h2>Recent changes</h2><a class="right small" href="#/audit">Audit log</a></div><div class="list scroll" style="max-height:330px">${o.audit.length ? o.audit.map((a) => h`<div class="item"><div class="row between"><span class="chip">${a.action}</span><span class="tiny faint">${ago(a.at)}</span></div>
      <div class="small mut" style="margin-top:4px">${a.actor} · ${a.resource_type} ${a.resource_id}</div></div>`) : empty("No changes yet")}</div></div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div class="hd"><h2>Systems by kind</h2></div><div class="bd row">${Object.entries(o.capabilities.by_kind).map(([k, v]) => badge(`${v} ${k.replace("agent_card", "A2A agent").replace("openapi", "OpenAPI").replace("mcp", "MCP")}`, "acc"))}</div></div>
    <div class="card"><div class="hd"><h2>Evaluations</h2><a class="right small" href="#/evals">Open</a></div><div class="bd flush">${o.evals.recent.length ? h`<table><tbody>${o.evals.recent.map((r) => h`<tr><td>${r.set_id}</td><td>${pct(r.pass_rate)}</td><td>${r.is_baseline ? badge("baseline", "acc") : ""} ${r.regression_ok === false ? badge("regressed", "bad") : ""}</td><td class="small mut">${ago(r.created_at)}</td></tr>`)}</tbody></table>` : empty("No evaluation runs yet", "", h`<a class="btn sm" href="#/evals">Run an evaluation</a>`)}</div></div>
  </div>`;
};

/* ---------------------------------------------------------- audit */
V.audit = async () => {
  const filter = S.cache.auditFilter || "";
  const rows = await api(`/v1/console/audit?limit=300${filter ? "&action=" + encodeURIComponent(filter) : ""}`);
  return h`${head("Audit log", "Every registration, approval, decision, status change and schedule, written in the same transaction as the change.")}
  <div class="card"><div class="hd"><select data-change="auditFilter" style="max-width:240px">
    ${["", "capability.", "spec.", "grant.", "approval.", "schedule."].map((f) => h`<option value="${f}" ${f === filter ? raw("selected") : ""}>${f ? f.slice(0, -1) + " events" : "All events"}</option>`)}</select>
    <span class="right small mut">${rows.length} entries</span></div>
  <div class="bd flush scroll" style="max-height:none">${rows.length ? h`<table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Resource</th><th>Details</th></tr></thead><tbody>
  ${rows.map((r) => h`<tr><td class="small" title="${r.at}">${when(r.at)}</td><td>${r.actor}</td><td><span class="chip">${r.action}</span></td><td class="small"><div>${r.resource_type}</div><div class="mono faint">${r.resource_id}</div></td>
    <td><details><summary class="small mut" style="cursor:pointer">${Object.keys(r.details || {}).slice(0, 3).join(", ") || "–"}</summary><pre class="small">${json(r.details)}</pre></details></td></tr>`)}</tbody></table>` : empty("No entries")}</div></div>`;
};

/* ---------------------------------------------------------- discover */
V.discover = async () => {
  const tab = S.cache.discoverTab || "catalog";
  const tabs = h`<div class="tabs">${[["catalog", "Tool catalog"], ["systems", "Connected systems"]].map(([id, l]) => h`<button class="${tab === id ? "on" : ""}" data-act="tab" data-key="discoverTab" data-val="${id}">${l}</button>`)}</div>`;
  if (tab === "systems") {
    const caps = await api("/capabilities");
    return h`${head("Discover tools", "Everything your workspace can call: your own systems and the ones other workspaces granted you.", h`<a class="btn primary" href="#/connect">Connect a system</a>`)}${tabs}
    <div class="grid g2">${caps.length ? caps.map((c) => {
      const mcp = `${location.origin}/v1/mcp/${c.id}`, mine = c.tenant_id === S.who.tenant_id;
      return h`<div class="card"><div class="hd"><div class="grow"><h2>${c.name}</h2><div class="small mut">${c.description || "No description"}</div></div>
        ${badge(c.kind === "agent_card" ? "A2A agent" : c.kind === "openapi" ? "OpenAPI" : "MCP", "acc")}${mine ? badge(c.visibility) : badge("granted", "info")}</div>
        <div class="bd stack"><div class="row small mut"><span>${c.tools.length} tools</span>·<span class="mono">${c.id}</span>${c.vault_entry_id ? h`· ${badge("credential stored", "ok")}` : ""}</div>
        <div><div class="small mut" style="margin-bottom:4px">Hosted MCP endpoint (Streamable HTTP, your bearer token)</div><div class="copy"><code>${mcp}</code><button class="btn sm" data-act="copy" data-val="${mcp}">Copy</button><button class="btn sm" data-act="mcpconfig" data-id="${c.id}" data-name="${c.name}">Client config</button></div></div>
        <div class="row">${c.tools.slice(0, 8).map((t) => h`<span class="chip">${t.name}</span>`)}${c.tools.length > 8 ? h`<span class="small mut">+${c.tools.length - 8} more</span>` : ""}</div>
        ${mine ? h`<div class="row"><span class="small mut">Visibility</span>${["private", "marketplace"].map((v) => h`<button class="btn sm ${c.visibility === v ? "primary" : ""}" data-act="publish" data-id="${c.id}" data-val="${v}">${v === "private" ? "Private" : "Published to marketplace"}</button>`)}</div>` : ""}
        </div></div>`;
    }) : empty("No systems connected yet", "", h`<a class="btn primary" href="#/connect">Connect a system</a>`)}</div>`;
  }
  const tools = await api("/v1/console/catalog"); S.cache.catalog = tools;
  const sel = S.cache.picked || (S.cache.picked = new Set());
  return h`${head("Discover tools", "Search every operation of every connected system, then build an agent from any mix of tools.",
    h`<a class="btn" href="#/connect">Connect a system</a><button class="btn primary" data-act="buildfrom" ${sel.size ? "" : raw("disabled")} id="buildfrom">Build agent from ${sel.size} tools</button>`)}${tabs}
  <div class="card"><div class="hd nowrap"><input data-input="catalogQ" placeholder="Search tools, descriptions, paths…" value="${S.cache.catalogQ || ""}" style="max-width:360px">
    <select data-input="catalogCap" style="max-width:240px"><option value="">All systems</option>${[...new Set(tools.map((t) => t.capability))].map((c) => h`<option ${S.cache.catalogCap === c ? raw("selected") : ""}>${c}</option>`)}</select>
    <select data-input="catalogRw" style="max-width:160px"><option value="">Read & write</option><option value="r" ${S.cache.catalogRw === "r" ? raw("selected") : ""}>Read only</option><option value="w" ${S.cache.catalogRw === "w" ? raw("selected") : ""}>Changes data</option></select>
    <span class="right small mut">Max ${S.who.max_tools_per_agent} tools per agent</span></div>
  <div class="bd flush scroll" style="max-height:640px" id="catalog">${catalogRows()}</div></div>`;
};
function catalogRows() {
  const q = (S.cache.catalogQ || "").toLowerCase(), cap = S.cache.catalogCap, rw = S.cache.catalogRw, sel = S.cache.picked;
  const rows = (S.cache.catalog || []).filter((t) => (!q || `${t.tool} ${t.description} ${t.path || ""} ${t.capability}`.toLowerCase().includes(q))
    && (!cap || t.capability === cap) && (!rw || (rw === "r") === t.read_only));
  if (!rows.length) return empty("No tools match", "Try another search, or connect a system.");
  return h`<table><thead><tr><th style="width:34px"></th><th>Tool</th><th>System</th><th>Arguments</th><th>Used by</th></tr></thead><tbody>
  ${rows.map((t) => { const key = `${t.capability_id}|${t.tool}`, props = Object.keys((t.input_schema || {}).properties || {}), req = new Set((t.input_schema || {}).required || []);
    return h`<tr><td><input type="checkbox" data-pick="${key}" ${sel.has(key) ? raw("checked") : ""}></td>
    <td><div class="row nowrap">${t.method ? h`<span class="method ${t.method}">${t.method}</span>` : ""}<b class="mono">${t.tool}</b></div><div class="small mut">${t.description}</div>${t.path ? h`<div class="tiny faint mono">${t.path}</div>` : ""}</td>
    <td class="small">${t.capability}<div class="tiny faint">${t.owned ? "yours" : "granted"} · ${t.kind}</div></td>
    <td>${props.slice(0, 6).map((p) => h`<span class="chip" style="margin:1px">${p}${req.has(p) ? "*" : ""}</span>`)}${props.length > 6 ? h`<span class="tiny faint"> +${props.length - 6}</span>` : ""}</td>
    <td class="small">${t.used_by.length ? t.used_by.join(", ") : h`<span class="faint">–</span>`}</td></tr>`; })}</tbody></table>`;
}

/* ---------------------------------------------------------- connect */
V.connect = async () => {
  const kind = S.cache.connectKind || "openapi", w = S.who;
  const demoSpecs = w.demo ? ["automotive", "ecommerce", "lending", "logistics"].map((n) => `${location.origin}/demo-apis/${n}/openapi.json`) : [];
  const forms = {
    openapi: h`<form data-form="connect-openapi" class="stack">
      <div class="grid g2"><label class="field"><span>Name</span><input name="name" required placeholder="Orders API"></label>
      <label class="field"><span>OpenAPI spec URL</span><input name="spec_url" placeholder="https://api.example.com/openapi.json"></label></div>
      <label class="field"><span>…or paste the spec (JSON or YAML)</span><textarea name="spec" class="mono" placeholder="{ &quot;openapi&quot;: &quot;3.1.0&quot;, … }"></textarea></label>
      <div class="grid g3"><label class="field"><span>Base URL</span><input name="base_url" placeholder="from the spec's servers"></label>
      <label class="field"><span>Auth header</span><input name="auth_header_name" value="Authorization"></label>
      <label class="field"><span>Credential (stored encrypted)</span><input name="auth_value" type="password" autocomplete="off" placeholder="Bearer sk_live_…"></label></div>
      <div class="hint">Without a credential, calls carry a short-lived delegated platform token your API can verify against <code>/.well-known/jwks.json</code>.</div>
      <div class="row"><label class="row small"><input type="checkbox" name="marketplace"> Publish to the marketplace</label><button class="btn primary right">Connect and convert to MCP</button></div></form>`,
    mcp: h`<form data-form="connect-mcp" class="stack"><div class="grid g2"><label class="field"><span>Name</span><input name="name" required></label>
      <label class="field"><span>MCP server URL (Streamable HTTP or SSE)</span><input name="sse_url" required placeholder="https://mcp.example.com/mcp"></label></div>
      <label class="field"><span>Description</span><input name="description"></label><div class="row"><button class="btn primary right">Connect MCP server</button></div></form>`,
    a2a: h`<form data-form="connect-a2a" class="stack"><label class="field"><span>Agent base URL (serves /.well-known/agent-card.json)</span><input name="agent_base_url" required placeholder="https://agents.example.com/triage"></label>
      <div class="row"><button class="btn primary right">Connect A2A agent</button></div></form>`,
  };
  return h`${head("Connect a system", "Bring in a REST API from its OpenAPI spec, a native MCP server or an A2A agent. Every operation becomes a governed tool and gets a hosted MCP endpoint.")}
  <div class="grid g3"><div class="card span2"><div class="hd"><div class="seg">${[["openapi", "OpenAPI / REST"], ["mcp", "MCP server"], ["a2a", "A2A agent"]].map(([k, l]) => h`<button class="${kind === k ? "on" : ""}" data-act="tab" data-key="connectKind" data-val="${k}">${l}</button>`)}</div></div>
    <div class="bd">${forms[kind]}</div></div>
  <div class="stack"><div class="card"><div class="hd"><h2>What happens</h2></div><div class="bd small stack">
    <div><b>1. Parse.</b> Each operation becomes a tool with its JSON schema; <code>$ref</code>s are resolved and request bodies flattened.</div>
    <div><b>2. Govern.</b> Calls go through guardrails, approval rules, idempotency, a circuit breaker and tracing.</div>
    <div><b>3. Reach.</b> Agents call it, and so can any MCP client at <code>/v1/mcp/&lt;id&gt;</code>.</div></div></div>
    ${demoSpecs.length ? h`<div class="card"><div class="hd"><h2>Sample backends</h2>${badge("demo", "warn")}</div><div class="bd stack">${demoSpecs.map((u) => h`<div class="copy"><code>${u}</code><button class="btn sm" data-act="usespec" data-val="${u}">Use</button></div>`)}
      <div class="hint">Documented mock APIs for the four demo companies. Interactive docs at the same path with <code>/docs</code>.</div></div></div>` : ""}</div></div>`;
};

/* ---------------------------------------------------------- builder */
const CALLBACK_PRESETS = [
  ["validate", "before_tool", "validate_args_schema", "Validate tool arguments against the API schema"],
  ["guard", "before_model", "guardrail_policy", "Screen inputs with the guardrail policy (prompt-injection keywords)"],
  ["pii", "after_tool", "redact_pii", "Redact emails, card numbers and IDs from tool results"],
];
function newBuilder() {
  return { name: "", goal: "", pattern: "single", sequential: false, steps: [], rules: [], channel: "chat", confidence: "",
           callbacks: { validate: true, guard: true, pii: true }, keywords: "", notes: "", max_llm_calls: 25, from: null };
}
async function ensureCatalog() { if (!S.cache.catalog) S.cache.catalog = await api("/v1/console/catalog"); return S.cache.catalog; }
function stepFromTool(t, mode = "model") {
  return { capability_id: t.capability_id, tool: t.tool, mode, args: mode === "fixed" ? json(skeleton(t.input_schema)) : "{}",
           instruction: t.description || t.tool, approval: false };
}
function skeleton(schema) {
  const out = {}; const props = (schema || {}).properties || {};
  for (const k of (schema || {}).required || []) { const t = (props[k] || {}).type; out[k] = t === "integer" || t === "number" ? 0 : t === "boolean" ? false : t === "array" ? [] : ""; }
  return out;
}
function stepIds(steps) {
  const seen = {};
  return steps.map((s) => { const base = s.tool.replace(/[^A-Za-z0-9_]/g, "_"); seen[base] = (seen[base] || 0) + 1; return seen[base] > 1 ? `${base}_${seen[base]}` : base; });
}
V.builder = async () => {
  const catalog = await ensureCatalog();
  if (!S.cache.runtimeOptions) S.cache.runtimeOptions = await api("/agent-specs/runtime-options");
  const b = S.builder || (S.builder = newBuilder()), max = S.who.max_tools_per_agent, ids = stepIds(b.steps);
  const patterns = Object.entries(S.cache.runtimeOptions.patterns || {});
  const toolOf = (s) => catalog.find((t) => t.capability_id === s.capability_id && t.tool === s.tool);
  const gates = b.steps.filter((s) => s.approval).length + b.rules.length;
  return h`${head(b.from ? `New version of ${b.from}` : "Agent builder", "Compose an agent from any tools. Assistant steps let the model fill arguments from the conversation within the API's schema; runbook steps run exactly the arguments you approve.",
    h`<button class="btn" data-act="builder-reset">Start over</button>`)}
  <div class="grid g3">
  <div class="span2 stack">
    <div class="card"><div class="hd"><h2>1 · Purpose</h2></div><div class="bd stack">
      <div class="grid g2"><label class="field"><span>Agent name</span><input data-b="name" value="${b.name}" placeholder="Order desk" ${b.from ? raw("readonly") : ""}></label>
      <label class="field"><span>Execution pattern</span><select data-b="pattern" title="${(Object.fromEntries(patterns))[b.pattern] || ""}">${patterns.map(([p, d]) => h`<option value="${p}" title="${d}" ${b.pattern === p ? raw("selected") : ""}>${p} — ${d}</option>`)}</select></label></div>
      <label class="field"><span>Goal (what the router uses to pick this agent)</span><textarea data-b="goal" placeholder="Answer where-is-my-order questions and cancel orders that have not shipped.">${b.goal}</textarea></label>
      <div class="row"><button class="btn sm" data-act="draft">Draft steps from the goal with the planner</button><span class="hint">Binds the best-matching tools; review before approving.</span></div>
    </div></div>
    <div class="card"><div class="hd"><h2>2 · Tools</h2><span class="badge ${b.steps.length > max ? "bad" : "acc"}">${b.steps.length} / ${max}</span>
      <label class="row small right"><input type="checkbox" data-b="sequential" ${b.sequential ? raw("checked") : ""}> Run in order (each step waits for the previous)</label></div>
      <div class="bd stack">${b.steps.length ? b.steps.map((s, i) => { const t = toolOf(s); return h`<div class="step"><div class="hd"><span class="num">${i + 1}</span>
        ${t && t.method ? h`<span class="method ${t.method}">${t.method}</span>` : ""}<b class="mono">${s.tool}</b><span class="small mut">${t ? t.capability : s.capability_id}</span>
        <span class="right seg"><button class="${s.mode === "model" ? "on" : ""}" data-act="stepmode" data-i="${i}" data-val="model">Assistant</button><button class="${s.mode === "fixed" ? "on" : ""}" data-act="stepmode" data-i="${i}" data-val="fixed">Runbook</button></span>
        <button class="btn sm ghost" data-act="stepmove" data-i="${i}" data-val="-1" title="Move up">↑</button><button class="btn sm ghost danger" data-act="stepdel" data-i="${i}">Remove</button></div>
        <div class="bd"><label class="field"><span>Instruction for this step</span><textarea data-step="${i}" data-k="instruction" style="min-height:58px">${s.instruction}</textarea></label>
        <label class="field"><span>${s.mode === "fixed" ? "Arguments (exactly these)" : "Pinned arguments (optional, always override the model)"}</span><textarea class="mono" data-step="${i}" data-k="args" style="min-height:58px">${s.args}</textarea></label>
        <label class="row small" style="grid-column:1/-1"><input type="checkbox" data-step="${i}" data-k="approval" ${s.approval ? raw("checked") : ""}> Always require human approval before this step <span class="faint">(step id <code>${ids[i]}</code>)</span></label></div></div>`; })
        : empty("No tools yet", "Add tools here, or pick several in Discover and choose “Build agent from tools”.")}
      <div class="row nowrap"><select id="addtool" class="grow"><option value="">Add a tool…</option>${[...new Set(catalog.map((t) => t.capability))].map((c) => h`<optgroup label="${c}">${catalog.filter((t) => t.capability === c).map((t) => h`<option value="${t.capability_id}|${t.tool}">${t.method ? t.method + " " : ""}${t.tool} — ${t.description.slice(0, 70)}</option>`)}</optgroup>`)}</select>
      <button class="btn" data-act="addtool">Add</button></div></div></div>
    <div class="card"><div class="hd"><h2>3 · Policy and approvals</h2>${badge(`${gates} gate${gates === 1 ? "" : "s"}`, gates ? "warn" : "")}</div><div class="bd stack">
      <div class="grid g2"><label class="field"><span>Who approves</span><select data-b="channel"><option value="chat" ${b.channel === "chat" ? raw("selected") : ""}>The person in the conversation, or the inbox</option><option value="inbox" ${b.channel === "inbox" ? raw("selected") : ""}>Only an approver in the inbox (separation of duties)</option></select></label>
      <label class="field"><span>Pause when confidence is below</span><input data-b="confidence" type="number" min="0" max="1" step="0.05" placeholder="off" value="${b.confidence}"></label></div>
      <div><div class="row between"><h3>Rules</h3><button class="btn sm" data-act="addrule" ${b.steps.length ? "" : raw("disabled")}>Add rule</button></div>
      <div class="hint">Evaluated before every call, on the final arguments, including values the model chose. Most restrictive wins: deny, then approval, then allow.</div>
      ${b.rules.map((r, i) => h`<div class="row nowrap" style="margin-top:8px"><span class="small">When</span>
        <select data-rule="${i}" data-k="tool" style="max-width:170px">${b.steps.map((s, j) => h`<option value="${ids[j]}" ${r.tool === ids[j] ? raw("selected") : ""}>${ids[j]}</option>`)}</select>
        <input data-rule="${i}" data-k="fact" value="${r.fact}" placeholder="args.amount_inr" style="max-width:170px">
        <select data-rule="${i}" data-k="op" style="max-width:84px">${["gt", "gte", "lt", "lte", "eq", "ne", "contains", "in", "exists"].map((o) => h`<option ${r.op === o ? raw("selected") : ""}>${o}</option>`)}</select>
        <input data-rule="${i}" data-k="value" value="${r.value}" placeholder="2000" style="max-width:110px">
        <select data-rule="${i}" data-k="effect" style="max-width:160px"><option value="require_approval" ${r.effect === "require_approval" ? raw("selected") : ""}>require approval</option><option value="deny" ${r.effect === "deny" ? raw("selected") : ""}>deny</option></select>
        <input data-rule="${i}" data-k="reason" value="${r.reason}" placeholder="Reason shown to the approver"><button class="btn sm ghost danger" data-act="ruledel" data-i="${i}">✕</button></div>`)}</div>
    </div></div>
    <div class="card"><div class="hd"><h2>4 · Guardrails and runtime</h2></div><div class="bd stack">
      ${CALLBACK_PRESETS.map(([k, , , label]) => h`<label class="row small"><input type="checkbox" data-cb="${k}" ${b.callbacks[k] ? raw("checked") : ""}> ${label}</label>`)}
      <div class="grid g2"><label class="field"><span>Block these words in user input (comma separated)</span><input data-b="keywords" value="${b.keywords}" placeholder="wire transfer, password"></label>
      <label class="field"><span>Model calls per turn (safety cap)</span><input data-b="max_llm_calls" type="number" min="1" value="${b.max_llm_calls}"></label></div>
      <label class="field"><span>Notes for the agent's instruction (tone, edge cases)</span><textarea data-b="notes" placeholder="Be brief. Never promise delivery dates the API did not return.">${b.notes}</textarea></label>
    </div></div>
  </div>
  <div class="stack"><div class="card"><div class="hd"><h2>How it runs</h2></div><div class="bd small stack">
    <div>${badge("Assistant", "acc")} The model sees the operation's schema and fills arguments from the conversation. Needs a live model.</div>
    <div>${badge("Runbook")} Arguments are fixed at approval. Runs the same way every time, including on the scripted model.</div>
    <div>Approving saves a new immutable version. Sessions keep the version they started on; you can roll back any time.</div>
    <div>Each agent holds at most <b>${max}</b> tools. Split larger jobs into several agents: the router hands each request to the right one.</div></div></div>
    <div class="card"><div class="hd"><h2>Summary</h2></div><div class="bd small stack">
      <div class="row between"><span class="mut">Steps</span><b>${b.steps.length}</b></div>
      <div class="row between"><span class="mut">Assistant / runbook</span><b>${b.steps.filter((s) => s.mode === "model").length} / ${b.steps.filter((s) => s.mode === "fixed").length}</b></div>
      <div class="row between"><span class="mut">Approval gates</span><b>${gates}</b></div>
      <div class="row between"><span class="mut">Guardrail callbacks</span><b>${Object.values(b.callbacks).filter(Boolean).length + (b.keywords ? 1 : 0)}</b></div></div></div></div>
  </div>
  <div class="savebar"><b>${b.name || "Unnamed agent"}</b><span class="small mut">${b.steps.length} tools · ${b.pattern}${b.sequential ? " · in order" : ""} · ${gates} gates</span>
    <span class="right"></span><button class="btn primary" data-act="approve" ${b.steps.length && b.name && b.goal ? "" : raw("disabled")}>Approve and publish</button></div>`;
};
function builderPayload() {
  const b = S.builder, ids = stepIds(b.steps);
  const steps = b.steps.map((s, i) => {
    let args; try { args = JSON.parse(s.args || "{}"); } catch { throw new Error(`Step ${i + 1}: arguments are not valid JSON`); }
    return { step_id: ids[i], kind: "tool_call", capability_id: s.capability_id, tool_name: s.tool, instruction: s.instruction || s.tool,
             arguments: args, argument_mode: s.mode, depends_on: b.sequential && i ? [ids[i - 1]] : [] };
  });
  const callbacks = CALLBACK_PRESETS.filter(([k]) => b.callbacks[k]).map(([k, hook, kind]) => ({ hook, kind, params: kind === "guardrail_policy" ? { policy_id: "default" } : {} }));
  const words = b.keywords.split(",").map((w) => w.trim()).filter(Boolean);
  if (words.length) callbacks.push({ hook: "before_model", kind: "block_keywords", params: { keywords: words } });
  const coerce = (v) => (v === "" ? v : !isNaN(Number(v)) ? Number(v) : v === "true" ? true : v === "false" ? false : v);
  return {
    name: b.name.trim(), author_notes: b.notes,
    plan: { plan_id: `plan_ui_${uid().slice(0, 12)}`, goal: b.goal.trim(), steps },
    runtime: { pattern: b.pattern, max_llm_calls: Number(b.max_llm_calls) || 25, callbacks,
      tool_policy: { require_approval_before: b.steps.map((s, i) => (s.approval ? ids[i] : null)).filter(Boolean),
        confidence_threshold: b.confidence === "" ? null : Number(b.confidence), approval_channel: b.channel,
        rules: b.rules.filter((r) => r.fact).map((r, i) => ({ name: `rule_${i + 1}`, tools: [r.tool || ids[0]], effect: r.effect, reason: r.reason,
          when: [{ fact: r.fact, op: r.op, value: r.op === "in" ? String(r.value).split(",").map((x) => coerce(x.trim())) : coerce(r.value) }] })) } },
  };
}
function builderFromSpec(spec) {
  const tp = spec.runtime.tool_policy || {}, gate = new Set(tp.require_approval_before || []);
  const cbs = spec.runtime.callbacks || [];
  return { name: spec.name, goal: spec.goal, pattern: spec.runtime.pattern, from: `${spec.name} (v${spec.version})`,
    sequential: spec.steps.some((s) => (s.depends_on || []).length),
    steps: spec.steps.filter((s) => s.kind === "tool_call").map((s) => ({ capability_id: s.capability_id, tool: s.tool_name || "", mode: s.argument_mode || "fixed",
      args: json(s.arguments || {}), instruction: s.instruction, approval: gate.has(s.step_id) })),
    rules: (tp.rules || []).map((r) => ({ tool: (r.tools || [])[0] || "", fact: (r.when[0] || {}).fact || "", op: (r.when[0] || {}).op || "gt",
      value: Array.isArray((r.when[0] || {}).value) ? r.when[0].value.join(",") : (r.when[0] || {}).value ?? "", effect: r.effect, reason: r.reason || "" })),
    channel: tp.approval_channel || "chat", confidence: tp.confidence_threshold ?? "",
    callbacks: Object.fromEntries(CALLBACK_PRESETS.map(([k, hook, kind]) => [k, cbs.some((c) => c.kind === kind)])),
    keywords: ((cbs.find((c) => c.kind === "block_keywords") || {}).params || {}).keywords?.join(", ") || "",
    notes: "", max_llm_calls: spec.runtime.max_llm_calls || 25 };
}

/* ---------------------------------------------------------- agents (control plane) */
V.agents = async () => {
  const [plane, sets] = await Promise.all([api("/agent-specs/control-plane"), api("/v1/evals/sets").catch(() => [])]);
  S.cache.plane = plane;
  const active = plane.filter((a) => a.status === "active"), live = S.who.model === "live";
  const kind = (s) => (s.steps.some((x) => x.argument_mode === "model") ? "Assistant" : "Runbook");
  return h`${head("Agents", "Every agent in this workspace, its lifecycle state and version history. Only active agents are routable or can start conversations.",
    h`<a class="btn primary" href="#/builder" data-act="builder-new">New agent</a>`)}
  <div class="card" style="margin-bottom:16px"><div class="bd row"><div class="grow"><h2>Router <span class="mono small mut">spec_test_agent</span></h2>
    <div class="small mut">Reads each request and hands it to the best of the ${active.length} active agents. This is the single entry point for chat, schedules and integrations.</div></div>
    <div class="row">${active.slice(0, 6).map((a) => h`<span class="chip">${a.name}</span>`)}</div><a class="btn" href="#/map">${icon("map")} View map</a><button class="btn" data-act="chat" data-id="spec_test_agent">Chat with router</button></div></div>
  ${!live ? h`<div class="card" style="margin-bottom:16px;border-color:var(--warn)"><div class="bd small"><b>${S.who.model === "demo" ? "Offline demo model" : S.who.model === "scripted" ? "Scripted model" : "No model"} in use.</b> Runbooks run end to end${S.who.model === "demo" ? ", and so do DriveHub's car advisor, sales desk and the router" : ""}. Assistant agents and the router choose tools and arguments with a model: set <code>GOOGLE_API_KEY</code> (or <code>LLM_BASE_URL</code> + <code>LLM_API_KEY</code>) and restart.</div></div>` : ""}
  <div class="card"><div class="bd flush">${plane.length ? h`<table><thead><tr><th>Agent</th><th>Type</th><th>Status</th><th>Version</th><th>Tools</th><th>Gates</th><th>Updated</th><th></th></tr></thead><tbody>
  ${plane.map((a) => { const s = a.spec, tp = s.runtime.tool_policy || {}, gates = (tp.require_approval_before || []).length + (tp.rules || []).length;
    return h`<tr><td><b>${a.name}</b><div class="small mut" style="max-width:420px">${s.goal}</div></td>
    <td>${badge(kind(s), kind(s) === "Assistant" ? "acc" : "")}</td><td>${statusBadge(a.status)}</td><td>v${a.version}<div class="tiny faint">${s.runtime.pattern}</div></td>
    <td>${s.steps.length}</td><td>${gates ? badge(`${gates}${tp.approval_channel === "inbox" ? " · inbox" : ""}`, "warn") : h`<span class="faint">–</span>`}</td><td class="small mut">${ago(a.updated_at)}</td>
    <td><div class="row nowrap">${a.status === "active" ? h`<button class="btn sm" data-act="chat" data-id="${a.spec_id}">Chat</button>` : ""}
      <button class="btn sm" data-act="edit" data-id="${a.spec_id}">Edit</button><button class="btn sm" data-act="versions" data-id="${a.spec_id}">History</button>
      ${a.status === "active" ? h`<button class="btn sm" data-act="status" data-id="${a.spec_id}" data-val="paused">Pause</button>` : h`<button class="btn sm" data-act="status" data-id="${a.spec_id}" data-val="active">${a.status === "archived" ? "Restore" : "Resume"}</button>`}
      ${a.status !== "archived" ? h`<button class="btn sm ghost danger" data-act="status" data-id="${a.spec_id}" data-val="archived">Archive</button>` : ""}</div></td></tr>`; })}</tbody></table>`
    : empty("No agents yet", "Build one from any connected tool.", h`<a class="btn primary" href="#/builder">New agent</a>`)}</div></div>
  <div class="hint" style="margin-top:10px">${sets.length} evaluation set(s) cover these agents. <a href="#/evals">Run evaluations</a> before promoting a new version.</div>`;
};
async function showVersions(specId) {
  const versions = await api(`/agent-specs/${encodeURIComponent(specId)}/versions`);
  modal(h`<div class="hd"><h2>Version history · ${versions[0].name}</h2><button class="btn sm ghost right" data-close>Close</button></div><div class="list">
  ${versions.map((v, i) => h`<div class="item"><div class="row between"><div><b>v${v.version}</b> ${i === 0 ? badge("current", "ok") : ""} <span class="small mut">approved by ${v.approved_by} · ${when(v.created_at)}</span></div>
    ${i ? h`<button class="btn sm" data-act="rollback" data-id="${specId}" data-val="${v.version}">Restore as v${versions[0].version + 1}</button>` : ""}</div>
    <div class="small mut">${v.steps.length} steps · ${v.runtime.pattern} · ${(v.runtime.tool_policy.rules || []).length} rules</div>
    <details><summary class="small" style="cursor:pointer">Instruction and steps</summary><pre class="small" style="margin-top:6px">${v.instruction}</pre>
    <pre class="small faint" style="margin-top:6px">${json(v.steps.map((s) => ({ step: s.step_id, tool: s.tool_name, mode: s.argument_mode, arguments: s.arguments })))}</pre></details></div>`)}</div>`);
}

/* ---------------------------------------------------------- playground */
const Playground = {
  targets: [], sessions: [], sid: null, inv: null, lastId: null, ctrl: null, live: null, tools: new Map(), typingEl: null,
  name(id) { const t = this.targets.find((x) => x.id === id); return t ? t.name : id; },
  agentName(name) { name = (name || "").split("__")[0]; const m = /_([0-9a-f]{6})$/.exec(name); const t = m && this.targets.find((x) => x.kind === "spec" && x.id.endsWith(m[1])); return t ? t.name : (name || "agent"); },
  log() { return $("#chatlog"); },
  near() { const l = this.log(); return !l || l.scrollHeight - l.scrollTop - l.clientHeight < 140; },
  scroll(force) { const l = this.log(); if (l && (force || this.near())) l.scrollTop = l.scrollHeight; },
  node(markup) { const d = document.createElement("div"); d.innerHTML = String(markup).trim(); return d.firstElementChild; },
  add(n) { const l = this.log(); if (!l) return n; const stick = this.near(); this.typing(false); l.appendChild(n); if (stick) this.scroll(true); return n; },
  rich(t) { return raw(esc(t).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")); },
  sys(t, k = "") { if (k === "hello" && $(".msg", this.log())) return null; return this.add(this.node(h`<div class="sysline ${k}">${t}</div>`)); },
  bubble(who, text, user) { return this.add(this.node(h`<div class="msg ${user ? "user" : ""}">${user ? "" : h`<span class="who">${who}</span>`}<div class="bubble">${this.rich(text)}</div></div>`)); },
  typing(on) {
    if (on && !this.typingEl && this.log()) { this.typingEl = this.node('<div class="typing"><i></i><i></i><i></i></div>'); this.log().appendChild(this.typingEl); this.scroll(); }
    if (!on && this.typingEl) { this.typingEl.remove(); this.typingEl = null; }
  },
  status(text, kind = "") { const el = $("#chatstatus"); if (!el) return; el.className = `badge ${kind}`; el.textContent = text || ""; el.hidden = !text; const c = $("#chatcancel"); if (c) c.hidden = !this.inv; },
  handle(ev, history = false) {
    if (ev.type === "invocation.queued") { this.status("queued", "info"); this.typing(true); if (!history) Trace.reset(); return; }
    if (ev.type === "invocation.started") { this.status("working", "info"); this.typing(true); if (this.target === "spec_test_agent") Trace.live("router"); return; }
    if (ev.type === "invocation.finished") {
      this.typing(false); this.live = null; this.inv = null; Trace.done();
      if (ev.status === "succeeded") this.status("");
      else if (ev.status === "awaiting_input") this.status("waiting for approval", "warn");
      else { this.status(ev.status, "bad"); this.sys(`Turn ${ev.status}${ev.error ? `: ${ev.error}` : ""}`, "bad"); }
      return;
    }
    if (ev.type !== "event") return;
    const author = ev.author || "agent", user = author === "user";
    if (user && !history) Trace.reset();
    if (!user) Trace.live(author);
    if (ev.transfer_to) { this.sys(`Routed to ${this.agentName(ev.transfer_to)}`); Trace.live(ev.transfer_to); }
    for (const c of ev.function_calls || []) {
      if (c.name === "transfer_to_agent" || c.name === "adk_request_confirmation") continue;
      const n = this.add(this.node(h`<details class="toolcall"><summary><span class="spin" style="width:11px;height:11px;border:2px solid var(--faint);border-right-color:transparent;border-radius:50%;animation:spin .7s linear infinite"></span><span class="name">${c.name.replace(/^step_/, "")}</span><span class="small faint">${this.agentName(author)}</span></summary><pre>${json(c.args || {})}</pre></details>`));
      this.tools.set(c.id, n); Trace.tool(author, c.id, c.name, "run");
    }
    for (const r of ev.function_responses || []) {
      if (r.name === "transfer_to_agent" || r.name === "adk_request_confirmation") continue;
      const res = r.response || {}, ok = res.ok !== false && !res.error;
      const label = res.status === "awaiting_approval" ? badge("needs approval", "warn") : res.status === "denied_by_policy" ? badge("denied by policy", "bad") : ok ? badge("ok", "ok") : badge("failed", "bad");
      const body = h`<summary>${label}<span class="name">${r.name.replace(/^step_/, "")}</span><span class="small faint">${(res.error || res.message || "").slice(0, 120)}</span></summary><pre>${json(res.output !== undefined ? res.output : res)}</pre>`;
      Trace.tool(author, r.id, r.name, res.status === "awaiting_approval" ? "wait" : ok ? "ok" : "bad");
      const n = this.tools.get(r.id); if (n) n.innerHTML = String(body); else this.add(this.node(h`<details class="toolcall">${body}</details>`));
    }
    if (ev.confirmation_request && !history) {
      const c = ev.confirmation_request;
      this.add(this.node(h`<div class="confirm"><b>Approval needed</b><div class="small" style="margin-top:4px">${c.hint || "This step needs your approval."}</div>
        <div class="row" style="margin-top:8px"><button class="btn sm good" data-act="confirm" data-id="${c.function_call_id}" data-val="1">Approve</button><button class="btn sm danger" data-act="confirm" data-id="${c.function_call_id}" data-val="0">Reject</button></div></div>`));
    }
    if (ev.text) {
      if (ev.partial) {
        if (!this.live || this.live.author !== author) this.live = { author, text: "", n: this.bubble(this.agentName(author), "", user) };
        this.live.text += ev.text; $(".bubble", this.live.n).innerHTML = String(this.rich(this.live.text)); this.scroll();
      } else if (this.live && this.live.author === author) { $(".bubble", this.live.n).innerHTML = String(this.rich(ev.text)); this.live = null; }
      else this.bubble(user ? "you" : this.agentName(author), ev.text, user);
    }
    if (!history && this.inv && !ev.partial && (ev.function_calls || ev.function_responses)) this.typing(true);
  },
  async open(sid) {
    this.stop(); this.sid = sid; this.tools.clear(); this.live = null; render();
    const events = await api(`/v1/sessions/${encodeURIComponent(sid)}/events?limit=300`);
    if (!events.length) this.sys("No messages yet. Say what you need.");
    for (const ev of events) this.handle(ev, true);
    this.scroll(true);
  },
  async start(target) {
    const s = await api("/v1/sessions", { body: { spec_id: target } });
    this.sessions.unshift({ session_id: s.session_id, spec_id: s.spec_id, last_activity_at: new Date().toISOString() });
    await this.open(s.session_id); $("#chatinput")?.focus();
  },
  async send(text) {
    if (!text || this.inv) return;
    if (this.starting) await this.starting;
    if (!this.sid) await this.start($("#chattarget").value || "spec_test_agent");
    $$(".sysline.hello", this.log()).forEach((n) => n.remove());
    this.bubble("you", text, true);
    await this.post({ text, stream_tokens: !!$("#chatstream")?.checked });
  },
  async post(body) {
    try {
      const inv = await api(`/v1/sessions/${encodeURIComponent(this.sid)}/messages`, { body, headers: { "Idempotency-Key": uid() } });
      this.inv = inv; this.lastId = null; this.status("queued", "info"); this.typing(true); this.follow(inv);
    } catch (e) { this.sys(e.message, "bad"); }
  },
  stop() { if (this.ctrl) { this.ctrl.abort(); this.ctrl = null; } this.inv = null; },
  async follow(inv) {
    const sid = this.sid; let attempt = 0, done = false;
    while (!done && this.sid === sid && this.inv && this.inv.invocation_id === inv.invocation_id) {
      const ctrl = new AbortController(); this.ctrl = ctrl;
      try {
        const headers = { Authorization: `Bearer ${S.token}`, Accept: "text/event-stream" };
        if (this.lastId) headers["Last-Event-ID"] = this.lastId;
        const resp = await fetch(inv.stream_url, { headers, signal: ctrl.signal, cache: "no-store" });
        if (!resp.ok) throw new Error(`stream ${resp.status}`);
        attempt = 0; const reader = resp.body.getReader(), dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { value, done: end } = await reader.read(); if (end) break;
          buf += dec.decode(value, { stream: true }); let cut;
          while ((cut = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, cut); buf = buf.slice(cut + 2); let id = null, data = "";
            for (const line of block.split("\n")) { if (line.startsWith("id: ")) id = line.slice(4); else if (line.startsWith("data: ")) data += line.slice(6); }
            if (!data) continue; if (id) this.lastId = id;
            const ev = JSON.parse(data); this.handle(ev); if (ev.type === "invocation.finished") done = true;
          }
        }
      } catch { if (ctrl.signal.aborted) return; }
      if (!done && this.sid === sid && this.inv) { attempt += 1; this.status("reconnecting…", "warn"); await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** Math.min(attempt, 4)))); }
    }
  },
};
V.playground = async () => {
  const [targets, sessions, topo] = await Promise.all([api("/v1/agents"), api("/v1/sessions"), api("/v1/console/topology?days=7").catch(() => null)]);
  Playground.targets = targets; Playground.sessions = sessions; if (topo) AgentMap.data = topo;
  const want = S.cache.chatTarget || "spec_test_agent", cur = sessions.find((s) => s.session_id === Playground.sid);
  Playground.target = cur ? cur.spec_id : want;
  return h`${head("Playground", "Talk to the router or any single agent. Tool calls, approvals and routing appear inline; the stream resumes by itself after a dropped connection.")}
  <div class="card chat ${topo ? "withtrace" : ""}"><div class="convs"><div class="stack"><select id="chattarget">${targets.map((t) => h`<option value="${t.id}" ${t.id === want ? raw("selected") : ""}>${t.kind === "router" ? "★ Router (all agents)" : `${t.name} · v${t.version}`}</option>`)}</select>
    <button class="btn primary" style="width:100%;justify-content:center" data-act="newchat">New conversation</button></div>
    <div class="tiny faint" style="margin:14px 10px 4px;font-weight:700;letter-spacing:.06em">RECENT</div>
    ${sessions.length ? sessions.map((s) => h`<button class="conv ${s.session_id === Playground.sid ? "on" : ""}" data-act="opensession" data-id="${s.session_id}"><div class="t">${s.spec_id === "spec_test_agent" ? "Router" : Playground.name(s.spec_id)}</div><div class="m">${ago(s.last_activity_at)} · ${s.session_id.slice(-6)}</div></button>`) : h`<div class="small faint" style="padding:10px">No conversations yet.</div>`}</div>
  <div class="chatmain"><div class="row" style="padding:12px 18px;border-bottom:1px solid var(--line)"><b>${cur ? (cur.spec_id === "spec_test_agent" ? "Router" : Playground.name(cur.spec_id)) : "No conversation selected"}</b>
    <span id="chatstatus" class="badge" hidden></span><span class="right"></span>
    ${Playground.sid ? h`<button class="btn sm" data-act="promote">Save as eval case</button>` : ""}<button class="btn sm danger" id="chatcancel" data-act="cancelturn" hidden>Stop</button></div>
    <div class="log" id="chatlog">${Playground.sid ? "" : empty("Ask the supervisor anything", (demoFor(S.who.tenant_id) || {}).prompts ? "It routes to the right agent, which calls several APIs and your documents at once. Try one of the prompts below." : "Pick an agent and start a conversation. Runbooks work without a live model.")}</div>
    ${((demoFor(S.who.tenant_id) || {}).prompts || []).length ? h`<div class="prompts">${demoFor(S.who.tenant_id).prompts.map(([label, text]) => h`<button class="pchip" type="button" data-act="tryprompt" data-val="${text}" title="${text}">${label}</button>`)}</div>` : ""}
    <form class="composer" data-form="chat"><textarea id="chatinput" name="text" placeholder="${Playground.sid ? "Message…" : "Start typing to open a new conversation with the selected agent"}" rows="1"></textarea>
      <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><label class="row tiny faint nowrap"><input type="checkbox" id="chatstream"> stream tokens</label><button class="btn primary">Send</button></div></form></div>${topo ? Trace.view(Playground.target) : ""}</div>`;
};

/* ---------------------------------------------------------- approvals */
V.approvals = async () => {
  const filter = S.cache.approvalFilter || "pending";
  const rows = await api(`/approvals?status=${filter === "all" ? "" : filter}`);
  return h`${head("Approvals", "Calls your policies paused for a person. The first decision is final; an approval lets exactly that call (same arguments) run once.")}
  <div class="tabs">${["pending", "approved", "denied", "expired", "all"].map((f) => h`<button class="${f === filter ? "on" : ""}" data-act="tab" data-key="approvalFilter" data-val="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`)}</div>
  <div class="grid g2">${rows.length ? rows.map((a) => h`<div class="card"><div class="hd"><div class="grow"><div class="row"><b class="mono">${a.tool_name}</b>${statusBadge(a.status)}${a.channel === "inbox" ? badge("inbox only", "info") : ""}</div>
    <div class="small mut">${a.spec_name} · step ${a.step_id} · requested by ${a.requested_by} · ${ago(a.requested_at)}</div></div></div>
    <div class="bd stack"><div><div class="small mut">Why</div><div>${(a.reasons || []).join("; ") || "Policy requires sign-off"}</div></div>
    <div><div class="small mut">Arguments</div><pre class="copy" style="display:block">${json(a.arguments)}</pre></div>
    ${a.confidence != null ? h`<div class="small">Confidence <b>${pct(a.confidence)}</b>${(a.confidence_factors || []).length ? h` <span class="mut">(${a.confidence_factors.map((f) => f.reason || f.name || JSON.stringify(f)).join("; ")})</span>` : ""}</div>` : ""}
    ${a.status === "pending" ? h`<form data-form="decide" data-id="${a.approval_id}" class="row nowrap"><input name="note" placeholder="Note for the record (optional)"><button class="btn good" name="approve" value="1">Approve</button><button class="btn danger" name="approve" value="0">Deny</button></form>`
      : h`<div class="small mut">Decided by ${a.decided_by || "–"} via ${a.decided_via || "–"} · ${when(a.decided_at)}${a.note ? h` · “${a.note}”` : ""}</div>`}</div></div>`)
    : h`<div class="span2">${empty(filter === "pending" ? "Inbox zero" : "Nothing here", "Requests appear when an agent's policy pauses a call.")}</div>`}</div>`;
};

/* ---------------------------------------------------------- schedules */
V.schedules = async () => {
  const [rows, targets] = await Promise.all([api("/v1/schedules"), api("/v1/agents")]);
  const name = (id) => (targets.find((t) => t.id === id) || {}).name || id;
  const soon = new Date(Date.now() + 5 * 60000); soon.setSeconds(0, 0);
  const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return h`${head("Schedules", "Send a message to an agent at a set time, once or on a cadence. Each schedule keeps its own conversation, so recurring runs build on earlier ones.")}
  <div class="grid g3"><div class="card span2"><div class="bd flush">${rows.length ? h`<table><thead><tr><th>Schedule</th><th>Agent</th><th>Cadence</th><th>Next run</th><th>Last run</th><th></th></tr></thead><tbody>
  ${rows.map((s) => h`<tr><td><b>${s.title}</b><div class="small mut" style="max-width:340px">${s.text}</div></td><td class="small">${name(s.spec_id)}</td>
    <td>${s.repeat === "interval" ? `every ${s.interval_minutes} min` : s.repeat}<div class="tiny faint">${s.timezone}</div></td>
    <td>${s.status === "active" ? h`<div>${when(s.next_run_at)}</div><div class="tiny faint">${ago(s.next_run_at)}</div>` : statusBadge(s.status)}</td>
    <td class="small">${s.runs ? h`${ago(s.last_run_at)} · ${s.runs} run${s.runs === 1 ? "" : "s"}` : h`<span class="faint">never</span>`}${s.last_error ? h`<div style="color:var(--bad)">${s.last_error}</div>` : ""}${s.session_id ? h`<div><a href="#/playground" data-act="opensession" data-id="${s.session_id}">Open conversation</a></div>` : ""}</td>
    <td><div class="row nowrap"><button class="btn sm" data-act="sched" data-id="${s.id}" data-val="run-now">Run now</button>
      ${s.status === "active" ? h`<button class="btn sm" data-act="sched" data-id="${s.id}" data-val="pause">Pause</button>` : s.status === "paused" ? h`<button class="btn sm" data-act="sched" data-id="${s.id}" data-val="resume">Resume</button>` : ""}
      <button class="btn sm ghost danger" data-act="schedel" data-id="${s.id}">Delete</button></div></td></tr>`)}</tbody></table>` : empty("No schedules yet", "Create one on the right.")}</div></div>
  <div class="card"><div class="hd"><h2>New schedule</h2></div><div class="bd"><form data-form="schedule" class="stack">
    <label class="field"><span>Agent</span><select name="spec_id">${targets.map((t) => h`<option value="${t.id}">${t.kind === "router" ? "★ Router (all agents)" : t.name}</option>`)}</select></label>
    <label class="field"><span>Message</span><textarea name="text" required placeholder="Check for delayed high-priority shipments and propose a fix for each."></textarea></label>
    <div class="grid g2"><label class="field"><span>First run</span><input type="datetime-local" name="run_at" value="${local}" required></label>
    <label class="field"><span>Repeat</span><select name="repeat"><option value="none">Once</option><option value="hourly">Hourly</option><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="weekly">Weekly</option><option value="interval">Every N minutes</option></select></label></div>
    <div class="grid g2"><label class="field"><span>Every N minutes</span><input type="number" name="interval_minutes" min="5" placeholder="30"></label>
    <label class="field"><span>Time zone</span><input name="timezone" value="${browserTz}"></label></div>
    <button class="btn primary">Create schedule</button><div class="hint">Runs with your access. Approvals it triggers land in the inbox.</div></form></div></div></div>`;
};

/* ---------------------------------------------------------- evaluations */
V.evals = async () => {
  const [sets, runs, targets] = await Promise.all([api("/v1/evals/sets"), api("/v1/evals/runs?limit=30"), api("/v1/agents")]);
  const cur = sets.find((s) => s.set_id === S.cache.evalSet) || sets[0];
  const detail = cur ? await api(`/v1/evals/sets/${encodeURIComponent(cur.set_id)}`) : null;
  const tname = (t) => (t.kind === "router" ? "Router" : (targets.find((x) => x.id === t.spec_id) || {}).name || t.spec_id);
  const exp = (e) => [e.tool_calls.length ? `${e.tool_calls.length} tool calls (${e.trajectory_mode})` : "", e.transfers.length ? `routes to ${e.transfers.length}` : "",
    e.outcome !== "any" ? `outcome ${e.outcome}` : "", e.forbidden_tools.length ? `${e.forbidden_tools.length} forbidden` : "", e.answer_contains.length ? "answer checks" : ""].filter(Boolean).join(" · ");
  const live = S.who.model === "live";
  return h`${head("Evaluations", "Test agents against golden and generated cases before and after every change: tool trajectories, routing, policy outcomes, answer checks, budgets and an optional LLM judge.",
    h`<button class="btn" data-act="evalgen">Generate cases from agents</button>`)}
  <div class="grid g3"><div class="stack"><div class="card"><div class="hd"><h2>Sets</h2></div><div class="list">${sets.length ? sets.map((s) => h`<div class="item" style="cursor:pointer;${cur && s.set_id === cur.set_id ? "background:var(--accent-soft)" : ""}" data-act="evalset" data-id="${s.set_id}">
    <div class="row between"><b>${s.name}</b>${badge(s.kind)}</div><div class="small mut mono">${s.set_id} · v${s.version} · ${s.n_cases} cases</div></div>`) : empty("No sets yet", "Generate cases from your agents to start.")}</div></div>
  <div class="card"><div class="hd"><h2>Upload golden dataset</h2></div><div class="bd"><form data-form="evalimport" class="stack">
    <label class="drop" id="evaldrop"><input type="file" name="file" accept=".jsonl,.json,.txt" required>
      <span class="ti">${icon("evals")}</span><b>Drop a JSONL file or click to choose</b><span class="tiny mut">One reviewed EvalCase per line -- the same format Export JSONL produces</span><span class="tiny" id="evalpicked"></span></label>
    <label class="field"><span>Set id</span><input name="set_id" placeholder="e.g. drivehub-support-golden"></label>
    <label class="field"><span>Name (new sets only)</span><input name="name" placeholder="DriveHub support, golden"></label>
    <button class="btn primary">Upload and upsert cases</button>
    <div class="hint">Creates the set if the id is new, or upserts matching cases (by <code>case_id</code>) into an existing one -- re-upload after editing a case to update it in place.</div>
    <div class="hint">Cases can also come from a real run: in Playground, use "Save as eval case" on a session to draft one straight from its actual trace, then review and tighten it before it gates anything.</div>
    <div class="hint">Sample to try: <a href="/ui/samples/drivehub_customer_support_golden.jsonl" download>DriveHub customer-support golden set (.jsonl, 6 cases)</a></div></form></div></div></div>
  <div class="span2 stack">${detail ? h`<div class="card"><div class="hd"><div class="grow"><h2>${detail.name}</h2><div class="small mut">${detail.description || ""}</div></div>
    <form data-form="evalrun" data-id="${detail.set_id}" class="row nowrap"><select name="model" style="width:auto"><option value="${live ? "live" : "scripted"}">${live ? "Live model" : "Scripted model"}</option>${live ? h`<option value="scripted">Scripted model</option>` : ""}</select>
      <label class="row small"><input type="checkbox" name="judge" ${live ? raw("checked") : raw("disabled")}> LLM judge</label><button class="btn primary">Run ${detail.cases.length} cases</button></form>
    <a class="btn sm" href="/v1/evals/sets/${encodeURIComponent(detail.set_id)}/export" data-act="export" data-id="${detail.set_id}">Export JSONL</a></div>
    <div class="bd flush scroll" style="max-height:360px"><table><thead><tr><th>Case</th><th>Target</th><th>Checks</th><th>Approver</th></tr></thead><tbody>
    ${detail.cases.map((c) => h`<tr><td><b>${c.name || c.case_id}</b><div class="small mut">${c.messages[0]}</div><div class="row" style="margin-top:3px">${c.tags.slice(0, 4).map((t) => h`<span class="chip">${t}</span>`)}</div></td>
      <td class="small">${tname(c.target)}</td><td class="small mut">${exp(c.expectations) || "–"}</td><td>${badge(c.confirmation)}</td></tr>`)}</tbody></table></div></div>` : ""}
  <div class="card"><div class="hd"><h2>Runs</h2>${!live ? h`<span class="small mut right">Scripted runs check plumbing and runbooks; assistant and routing cases need a live model.</span>` : ""}</div><div class="bd flush">${runs.length ? h`<table><thead><tr><th>Run</th><th>Set</th><th>Model</th><th>Pass rate</th><th>Gate</th><th>When</th><th></th></tr></thead><tbody>
    ${runs.map((r) => h`<tr><td class="mono small">${r.run_id}</td><td class="small">${r.set_id}</td><td class="small">${r.model}</td>
      <td style="min-width:120px"><div class="row nowrap"><b>${pct(r.pass_rate)}</b><div class="meter grow"><i style="width:${Math.round((r.pass_rate || 0) * 100)}%"></i></div></div></td>
      <td>${r.is_baseline ? badge("baseline", "acc") : r.regression_ok === true ? badge("no regression", "ok") : r.regression_ok === false ? badge("regressed", "bad") : h`<span class="faint">–</span>`}</td>
      <td class="small mut">${ago(r.created_at)}</td><td><div class="row nowrap"><button class="btn sm" data-act="evalview" data-id="${r.run_id}">Results</button>${r.is_baseline ? "" : h`<button class="btn sm ghost" data-act="baseline" data-id="${r.run_id}">Make baseline</button>`}</div></td></tr>`)}</tbody></table>` : empty("No runs yet")}</div></div></div></div>`;
};
async function showEvalRun(id) {
  const r = await api(`/v1/evals/runs/${encodeURIComponent(id)}`), s = r.summary;
  modal(h`<div class="hd"><h2>Run ${r.run_id}</h2>${badge(pct(s.pass_rate) + " passed", s.pass_rate >= 0.8 ? "ok" : "warn")}<button class="btn sm ghost right" data-close>Close</button></div>
  <div class="bd stack"><div class="row">${Object.entries(s.by_metric || {}).map(([k, v]) => h`<span class="chip">${k} ${pct(v)}</span>`)}</div>
  ${r.regression ? h`<div class="small ${r.regression.ok ? "" : "mut"}">${r.regression.ok ? "No regression against the baseline." : "Regressed: " + (r.regression.reasons || []).join("; ")}</div>` : ""}
  <div class="list">${(r.results || []).map((c) => h`<details class="item"><summary class="row" style="cursor:pointer">${c.passed ? badge("pass", "ok") : badge("fail", "bad")}<b>${c.case_id}</b><span class="small mut right">${pct(c.score)}</span></summary>
    <div class="stack" style="margin-top:8px">${c.metrics.map((m) => h`<div class="small"><span class="badge ${m.passed ? "ok" : "bad"}">${m.name}</span> ${m.detail}</div>`)}
    ${c.trace.final_text ? h`<div class="small"><span class="mut">Answer:</span> ${c.trace.final_text}</div>` : ""}
    <pre class="small faint">${json(c.trace.tool_calls.map((t) => ({ tool: t.name, agent: t.agent, status: t.status, ok: t.ok, error: t.error })))}</pre></div></details>`)}</div></div>`);
}

/* ---------------------------------------------------------- marketplace */
V.market = async () => {
  const q = S.cache.marketQ || "";
  const [found, reqs, mine] = await Promise.all([api(`/marketplace/discover?limit=100&q=${encodeURIComponent(q)}`), api("/marketplace/grants/requests"), api("/capabilities")]);
  const visible = new Set(mine.map((c) => c.id)), names = Object.fromEntries([...mine, ...found.map((f) => f.capability || f)].map((c) => [c.id, c.name]));
  const outgoing = Object.fromEntries((reqs.outgoing || []).map((g) => [g.capability_id, g.status]));
  return h`${head("Marketplace", "Publish your systems to other workspaces and use theirs. Access is always requested and granted per capability, and every decision is audited.")}
  <div class="grid g3"><div class="card span2"><div class="hd"><form data-form="market" class="row nowrap grow"><input name="q" value="${q}" placeholder="Search published capabilities…"><button class="btn">Search</button></form></div>
    <div class="list">${found.length ? found.map((f) => { const c = f.capability || f, own = c.tenant_id === S.who.tenant_id, state = own ? "yours" : visible.has(c.id) ? "granted" : outgoing[c.id];
      return h`<div class="item"><div class="row between"><div><b>${c.name}</b> <span class="small mut">by ${c.tenant_id}</span></div>
        ${own ? badge("yours", "acc") : state === "granted" || state === "approved" ? badge("access granted", "ok") : state === "pending" ? badge("requested", "warn") : h`<button class="btn sm primary" data-act="requestgrant" data-id="${c.id}">Request access</button>`}</div>
        <div class="small mut">${c.description}</div><div class="row" style="margin-top:6px">${c.tools.slice(0, 6).map((t) => h`<span class="chip">${t.name}</span>`)}${c.tools.length > 6 ? h`<span class="tiny faint">+${c.tools.length - 6}</span>` : ""}</div></div>`; })
      : empty("Nothing published yet", "Publish one of your systems from Discover → Connected systems.")}</div></div>
  <div class="stack"><div class="card"><div class="hd"><h2>Requests for your systems</h2></div><div class="list">${(reqs.incoming || []).length ? reqs.incoming.map((g) => h`<div class="item"><div class="row between"><b>${g.grantee_tenant_id}</b>${statusBadge(g.status)}</div>
      <div class="small mut">wants ${names[g.capability_id] || g.capability_id} · ${ago(g.requested_at)}</div>
      ${g.status === "pending" ? h`<div class="row" style="margin-top:6px"><button class="btn sm good" data-act="grant" data-id="${g.grant_id}" data-val="1">Approve</button><button class="btn sm danger" data-act="grant" data-id="${g.grant_id}" data-val="0">Deny</button></div>` : ""}</div>`) : empty("No requests")}</div></div>
    <div class="card"><div class="hd"><h2>Your requests</h2></div><div class="list">${(reqs.outgoing || []).length ? reqs.outgoing.map((g) => h`<div class="item row between"><span class="small">${names[g.capability_id] || g.capability_id} <span class="mut">from ${g.grantor_tenant_id}</span></span>${statusBadge(g.status)}</div>`) : empty("None")}</div></div></div></div>`;
};

/* ---------------------------------------------------------- knowledge */
V.knowledge = async () => {
  const q = S.cache.kbQ || "";
  const [all, hits] = await Promise.all([api("/knowledge/documents"), q ? api(`/knowledge/search?q=${encodeURIComponent(q)}`) : Promise.resolve(null)]);
  const files = new Map(), notes = [];
  for (const d of all) { const f = (d.tags || []).find((t) => t.startsWith("file:")); if (f) { const k = f.slice(5); if (!files.has(k)) files.set(k, []); files.get(k).push(d); } else notes.push(d); }
  const mcp = `${S.who.public_base_url.replace(/\/$/, "")}/v1/mcp/cap_kb_${S.who.tenant_id}`;
  const ext = (n) => (n.split(".").pop() || "").toUpperCase();
  const tagsOf = (docs) => [...new Set(docs.flatMap((d) => d.tags || []).filter((t) => !t.startsWith("file:")))];
  return h`${head("Knowledge", "PRDs, product docs, finance policies, rate cards: upload them once and every agent holding the search_knowledge tool can cite them. Files are split into sections so answers quote the part that matters.")}
  <div class="grid g4" style="margin-bottom:16px">
    <div class="card kpi fancy"><span class="kic">${icon("knowledge")}</span><div><div class="v">${files.size}</div><div class="l">Files uploaded</div></div></div>
    <div class="card kpi fancy"><span class="kic">${icon("discover")}</span><div><div class="v">${all.length}</div><div class="l">Searchable sections</div></div></div>
    <div class="card kpi fancy span2"><span class="kic">${icon("connect")}</span><div class="grow" style="min-width:0"><div class="l">Retrieval as a tool · MCP endpoint</div><div class="copy" style="margin-top:6px"><code>${mcp}</code><button class="btn sm ghost" data-act="copy" data-val="${mcp}">Copy</button></div></div></div></div>
  <div class="grid g3">
    <div class="span2 stack">
      <div class="card"><div class="hd"><form data-form="kbsearch" class="row nowrap grow"><input name="q" value="${q}" placeholder="Ask like an agent would: car loan documents for self-employed…"><button class="btn primary">Search</button>${q ? h`<button class="btn ghost" type="button" data-act="kbclear">Clear</button>` : ""}</form></div>
        ${hits ? h`<div class="list">${hits.length ? hits.map((r) => h`<div class="item"><div class="row between"><b>${r.document.title}</b><span class="badge acc">match ${Math.round(r.score * 100)}%</span></div><div class="small mut" style="margin-top:4px;white-space:pre-wrap;max-height:180px;overflow:auto">${r.document.content}</div></div>`) : empty("No matches", "Try other words, or upload the document that has the answer.")}</div>` : ""}</div>
      <div class="card"><div class="hd"><h2>Library</h2><span class="right small mut">${all.length} sections</span></div><div class="list">
        ${[...files].map(([name, docs]) => h`<details class="item kbfile"><summary class="row nowrap"><span class="filetype ${ext(name).toLowerCase()}">${ext(name)}</span><div class="grow" style="min-width:0"><b>${name}</b><div class="tiny mut">${docs.length} section${docs.length > 1 ? "s" : ""} · ${num(docs.reduce((n, d) => n + d.content.length, 0))} characters · added ${ago(docs[docs.length - 1].created_at)}</div></div>
            <div class="row" style="gap:4px">${tagsOf(docs).map((t) => h`<span class="chip">${t}</span>`)}</div><button class="btn sm ghost danger" data-act="kbdelfile" data-val="${name}">Remove</button></summary>
          <div class="sections">${docs.slice().reverse().map((d) => h`<div class="sec"><b class="small">${d.title}</b><div class="tiny mut">${d.content.slice(0, 220)}${d.content.length > 220 ? "…" : ""}</div></div>`)}</div></details>`)}
        ${notes.map((d) => h`<details class="item kbfile"><summary class="row nowrap"><span class="filetype note">TXT</span><div class="grow" style="min-width:0"><b>${d.title}</b><div class="tiny mut">written here · ${num(d.content.length)} characters</div></div>
            <div class="row" style="gap:4px">${(d.tags || []).map((t) => h`<span class="chip">${t}</span>`)}</div><button class="btn sm ghost danger" data-act="kbdel" data-id="${d.id}">Remove</button></summary>
          <div class="sections"><div class="sec small" style="white-space:pre-wrap">${d.content}</div></div></details>`)}
        ${all.length ? "" : empty("No documents yet", "Upload a PRD, policy or rate card to get started.")}</div></div></div>
    <div class="stack">
      <div class="card"><div class="hd"><h2>Upload documents</h2></div><div class="bd"><form data-form="kbupload" class="stack">
        <label class="drop" id="kbdrop"><input type="file" name="file" multiple accept=".pdf,.docx,.md,.markdown,.txt,.html,.htm,.csv,.json" required>
          <span class="ti">${icon("knowledge")}</span><b>Drop files or click to choose</b><span class="tiny mut">PDF · DOCX · Markdown · TXT · HTML · CSV · JSON, up to 15 MB each</span><span class="tiny" id="kbpicked"></span></label>
        <label class="field"><span>Tags (comma separated)</span><input name="tags" placeholder="finance, policy, prd"></label>
        <button class="btn primary">Upload and index</button>
        <div class="hint">Re-uploading a file with the same name replaces it. Scanned PDFs need OCR first.</div>
        <div class="hint">Sample files to try: <a href="/ui/samples/DriveHub_Instant_Car_Loan_PRD.md" download>PRD (.md)</a> · <a href="/ui/samples/Partner_Lender_Rate_Card_Dec_2026.pdf" download>rate card (.pdf)</a> · <a href="/ui/samples/Certified_Preowned_Inspection_Checklist.docx" download>checklist (.docx)</a></div></form></div></div>
      <details class="card"><summary class="hd" style="cursor:pointer"><h2>Write a note instead</h2></summary><div class="bd"><form data-form="kbadd" class="stack"><label class="field"><span>Title</span><input name="title" required></label>
        <label class="field"><span>Content</span><textarea name="content" required style="min-height:140px"></textarea></label><label class="field"><span>Tags</span><input name="tags"></label>
        <button class="btn">Add note</button></form></div></details>
    </div></div>`;
};

/* ---------------------------------------------------------- agent map */
/* Who can reach whom: entry points -> router (supervisor) -> agents -> systems.
   Nodes are HTML cards; the connectors are an SVG drawn over them after
   layout, so the map reflows with the window. */
const AgentMap = {
  data: null, sel: "router", q: "", inactive: true,
  agent(id) { return (this.data?.agents || []).find((a) => a.spec_id === id); },
  system(id) { return (this.data?.systems || []).find((s) => s.capability_id === id); },
  // ADK names an agent "<slug>_<last 6 of its spec id>" (sub-steps add "__…").
  specFor(author) {
    if (!author || author === "user") return null;
    if (author.startsWith("spec_test_agent")) return "router";
    const m = /_([0-9a-f]{6})(?:__|$)/.exec(author);
    const a = m && (this.data?.agents || []).find((x) => x.spec_id.endsWith(m[1]));
    return a ? a.spec_id : null;
  },
  edges(d, agents, systems) {
    const out = [], shown = new Set(systems.map((s) => s.capability_id));
    out.push({ from: "entry:chat", to: "router", kind: "flow" }, { from: "entry:api", to: "router", kind: "flow" });
    if (d.router.schedules) out.push({ from: "entry:sched", to: "router", kind: "flow" });
    for (const a of agents) {
      out.push({ from: "router", to: `agent:${a.spec_id}`, kind: a.routable ? "flow" : "off" });
      if (a.schedules) out.push({ from: "entry:sched", to: `agent:${a.spec_id}`, kind: a.routable ? "sched" : "off" });
      const per = {};
      for (const t of a.tools) { per[t.capability_id] = per[t.capability_id] || { n: 0, gated: 0 }; per[t.capability_id].n++; per[t.capability_id].gated += t.gated; }
      for (const [cap, v] of Object.entries(per)) {
        if (!shown.has(cap)) continue;
        out.push({ from: `agent:${a.spec_id}`, to: `sys:${cap}`, kind: !a.routable ? "off" : v.gated ? "gated" : "tool", label: String(v.n) });
      }
    }
    return out;
  },
  view(d) {
    const max = d.max_tools_per_agent, q = this.q.toLowerCase();
    const agents = d.agents.filter((a) => (this.inactive || a.routable) && (!q || a.name.toLowerCase().includes(q) || a.tools.some((t) => t.tool.toLowerCase().includes(q))));
    const systems = d.systems.filter((s) => !q || s.name.toLowerCase().includes(q) || agents.some((a) => a.tools.some((t) => t.capability_id === s.capability_id)));
    this.current = this.edges(d, agents, systems);
    const sel = (id) => (this.sel === id ? "sel" : "");
    const entry = (id, ic, title, sub) => h`<div class="tnode entry ${sel(id)}" data-node="${id}" data-act="mapsel" data-id="${id}"><span class="ti">${icon(ic)}</span><div><b>${title}</b><div class="tiny mut">${sub}</div></div></div>`;
    return h`<div class="topo" id="topo">
      <svg class="topo-edges" id="topoedges" aria-hidden="true"></svg>
      <div class="tcol"><div class="tcol-t">Entry points</div>
        ${entry("entry:chat", "playground", "Chat & playground", "people in a conversation")}
        ${entry("entry:api", "connect", "Sessions API", "apps, webhooks, SSE")}
        ${entry("entry:sched", "schedules", "Schedules", `${d.entry.schedules} active`)}</div>
      <div class="tcol"><div class="tcol-t">Supervisor</div>
        <div class="tnode router ${sel("router")}" data-node="router" data-act="mapsel" data-id="router">
          <div class="halo"></div><span class="ti big">${icon("agents")}</span>
          <div class="tiny" style="letter-spacing:.08em;font-weight:700;opacity:.8">ROUTER</div><b style="font-size:16px">Supervisor agent</b>
          <div class="small" style="opacity:.85;margin-top:2px">Routes by intent to ${d.router.agents} agents</div>
          <div class="row" style="justify-content:center;margin-top:10px;gap:6px"><span class="pill">${num(d.router.runs)} runs</span><span class="pill">${d.window_days}d</span></div></div></div>
      <div class="tcol agents"><div class="tcol-t">Agents · ${agents.filter((a) => a.routable).length} routable</div>
        ${agents.length ? agents.map((a) => { const n = a.tools.length, g = a.tools.filter((t) => t.gated).length;
          return h`<div class="tnode agent ${a.kind} ${a.routable ? "" : "off"} ${sel(`agent:${a.spec_id}`)}" data-node="agent:${a.spec_id}" data-act="mapsel" data-id="agent:${a.spec_id}">
            <div class="row nowrap between"><b class="nm">${a.name}</b><span class="sdot ${a.status}" title="${a.status}"></span></div>
            <div class="row" style="gap:5px;margin:6px 0 8px">${badge(a.kind === "assistant" ? "Assistant" : "Runbook", a.kind === "assistant" ? "acc" : "info")}${a.routable ? "" : badge(a.status, "warn")}${g ? badge(`${g} gated`, "warn") : ""}${a.approval_channel === "inbox" && g ? badge("inbox", "") : ""}</div>
            <div class="row nowrap between tiny mut"><span>${n} / ${max} tools</span><span>${num(a.runs)} runs</span></div>
            <div class="meter thin"><i style="width:${Math.min(100, (n / max) * 100)}%;background:${n > max * 0.8 ? "var(--warn)" : "var(--accent)"}"></i></div></div>`; })
          : h`<div class="tnode ghost">No agents yet. <a href="#/discover">Pick tools</a> to build one.</div>`}</div>
      <div class="tcol"><div class="tcol-t">Systems & MCP servers</div>
        ${systems.length ? systems.map((s) => h`<div class="tnode sys ${sel(`sys:${s.capability_id}`)} ${s.tools_reachable ? "" : "idle"}" data-node="sys:${s.capability_id}" data-act="mapsel" data-id="sys:${s.capability_id}">
            <div class="row nowrap"><span class="ti">${icon(s.kind === "mcp" ? "connect" : s.kind === "agent_card" ? "agents" : s.kind === "knowledge" ? "knowledge" : "discover")}</span><div class="grow"><b class="nm">${s.name}</b>
            <div class="tiny mut">${s.kind === "openapi" ? "OpenAPI → MCP" : s.kind === "knowledge" ? "Documents (RAG) → MCP" : s.kind.toUpperCase()} · ${s.owned ? "yours" : "shared"}</div></div></div>
            <div class="row nowrap between tiny mut" style="margin-top:8px"><span>${s.tools_reachable} of ${s.tools_total} tools in use</span></div>
            <div class="meter thin"><i style="width:${s.tools_total ? (s.tools_reachable / s.tools_total) * 100 : 0}%;background:var(--ok)"></i></div></div>`)
          : h`<div class="tnode ghost">Nothing connected. <a href="#/connect">Connect a system</a>.</div>`}</div>
    </div>`;
  },
  detail() {
    const d = this.data, max = d.max_tools_per_agent, id = this.sel || "router";
    if (id === "router") {
      const on = d.agents.filter((a) => a.routable), off = d.agents.filter((a) => !a.routable);
      return h`<div class="dh"><span class="ti">${icon("agents")}</span><div><div class="tiny mut">SUPERVISOR</div><h2>Router</h2></div></div>
        <p class="small mut">One entry point for chat, the API and schedules. It sees only the roster of agents below, never their tools, and hands each request to the agent whose goal fits. Each agent then works in its own context with at most ${max} tools.</p>
        <div class="dsec">Can route to (${on.length})</div>${on.length ? on.map((a) => h`<a class="dl" data-act="mapsel" data-id="agent:${a.spec_id}"><span class="sdot active"></span>${a.name}<span class="right tiny faint">${a.tools.length} tools</span></a>`) : h`<div class="small faint">No active agents.</div>`}
        ${off.length ? h`<div class="dsec">Not routable (${off.length})</div>${off.map((a) => h`<a class="dl" data-act="mapsel" data-id="agent:${a.spec_id}"><span class="sdot ${a.status}"></span>${a.name}<span class="right tiny faint">${a.status}</span></a>`)}` : ""}
        <div class="row" style="margin-top:14px"><button class="btn primary" data-act="chat" data-id="spec_test_agent">Chat with router</button><a class="btn" href="#/schedules">Schedule it</a></div>`;
    }
    if (id.startsWith("entry:")) {
      const t = { "entry:chat": ["Chat & playground", "People talk to the router (or one agent) in a conversation. Tool calls, routing and approvals stream back live.", "playground", "Open playground"],
        "entry:api": ["Sessions API", "POST /v1/sessions, then POST …/messages and follow the SSE stream. The stream resumes from Last-Event-ID after a dropped connection.", "", ""],
        "entry:sched": ["Schedules", `${d.entry.schedules} active schedule(s) send a message to the router or to one agent at a set time, in their time zone.`, "schedules", "Manage schedules"] }[id];
      return h`<div class="dh"><span class="ti">${icon(id === "entry:sched" ? "schedules" : id === "entry:api" ? "connect" : "playground")}</span><div><div class="tiny mut">ENTRY POINT</div><h2>${t[0]}</h2></div></div><p class="small mut">${t[1]}</p>
        ${t[2] ? h`<a class="btn" href="#/${t[2]}">${t[3]}</a>` : h`<a class="btn" href="/docs#/sessions" target="_blank" rel="noopener">API reference</a>`}`;
    }
    if (id.startsWith("agent:")) {
      const a = this.agent(id.slice(6)); if (!a) return "";
      const groups = {}; for (const t of a.tools) (groups[t.capability_id] = groups[t.capability_id] || []).push(t);
      return h`<div class="dh"><span class="ti">${icon("builder")}</span><div class="grow"><div class="tiny mut">${a.kind === "assistant" ? "ASSISTANT AGENT" : "RUNBOOK AGENT"} · v${a.version}</div><h2>${a.name}</h2></div>${statusBadge(a.status)}</div>
        <p class="small mut">${a.goal}</p>
        <div class="row nowrap between tiny mut"><span>Tool budget</span><span>${a.tools.length} / ${max}</span></div><div class="meter"><i style="width:${Math.min(100, (a.tools.length / max) * 100)}%;background:var(--accent)"></i></div>
        <div class="grid g3" style="gap:8px;margin:12px 0"><div class="mini"><b>${num(a.runs)}</b><span>runs ${d.window_days}d</span></div><div class="mini"><b>${num(a.failed)}</b><span>failed</span></div><div class="mini"><b>${a.schedules}</b><span>schedules</span></div></div>
        ${Object.entries(groups).map(([cap, tools]) => { const s = this.system(cap); return h`<div class="dsec">${s ? s.name : cap}</div>
          ${tools.map((t) => { const st = s && s.tools.find((x) => x.tool === t.tool); return h`<div class="dl tool">${st && st.method ? h`<span class="method ${st.method}">${st.method}</span>` : h`<span class="method">MCP</span>`}<span class="mono">${t.tool}</span>
            <span class="right row nowrap" style="gap:4px">${t.gated ? badge("approval", "warn") : ""}${badge(t.mode === "model" ? "AI args" : "fixed", t.mode === "model" ? "acc" : "")}</span></div>`; })}`; })}
        <div class="row" style="margin-top:14px">${a.routable ? h`<button class="btn primary" data-act="chat" data-id="${a.spec_id}">Chat</button>` : ""}
          <button class="btn" data-act="mapedit" data-id="${a.spec_id}">Edit</button><button class="btn" data-act="versions" data-id="${a.spec_id}">History</button>
          ${a.routable ? h`<button class="btn" data-act="status" data-id="${a.spec_id}" data-val="paused">Pause</button>` : h`<button class="btn" data-act="status" data-id="${a.spec_id}" data-val="active">${a.status === "archived" ? "Restore" : "Resume"}</button>`}</div>`;
    }
    const s = this.system(id.slice(4)); if (!s) return "";
    const unused = s.tools.filter((t) => !t.used_by.length).length;
    return h`<div class="dh"><span class="ti">${icon(s.kind === "mcp" ? "connect" : "discover")}</span><div class="grow"><div class="tiny mut">${s.kind === "openapi" ? "OPENAPI SYSTEM" : s.kind.toUpperCase()} · ${s.owned ? "YOURS" : "SHARED WITH YOU"}</div><h2>${s.name}</h2></div></div>
      <div class="dsec">MCP endpoint</div><div class="copy"><code>${s.mcp_url}</code><button class="btn sm ghost" data-act="copy" data-val="${s.mcp_url}">Copy</button></div>
      ${unused ? h`<div class="note">${unused} of ${s.tools_total} tools are not in any active agent, so the router can't reach them. <a href="#/discover">Build an agent</a> from them.</div>` : ""}
      <div class="dsec">Tools (${s.tools_total})</div><div class="dscroll">${s.tools.map((t) => h`<div class="dl tool">${t.method ? h`<span class="method ${t.method}">${t.method}</span>` : h`<span class="method">MCP</span>`}<span class="mono" title="${t.path || ""}">${t.tool}</span>
        <span class="right tiny ${t.used_by.length ? "" : "faint"}">${t.used_by.length ? t.used_by.map((x) => this.agent(x)?.name || x).join(", ") : "unused"}</span></div>`)}</div>`;
  },
  // Connectors: one cubic curve per edge, from the right edge of `from` to the left edge of `to`.
  draw() {
    const box = $("#topo"), svg = $("#topoedges"); if (!box || !svg || !this.current) return;
    const b = box.getBoundingClientRect(); svg.setAttribute("viewBox", `0 0 ${b.width} ${b.height}`);
    svg.setAttribute("width", b.width); svg.setAttribute("height", b.height);
    const pos = (id) => { const n = $(`[data-node="${CSS.escape(id)}"]`, box); if (!n) return null; const r = n.getBoundingClientRect(); return { l: r.left - b.left, r: r.right - b.left, y: r.top - b.top + r.height / 2 }; };
    let out = "<defs><linearGradient id='tg' x1='0' x2='1'><stop offset='0' stop-color='var(--accent)' stop-opacity='.9'/><stop offset='1' stop-color='#06b6d4' stop-opacity='.9'/></linearGradient></defs>";
    for (const e of this.current) {
      const p = pos(e.from), q = pos(e.to); if (!p || !q) continue;
      const x1 = p.r, x2 = q.l, dx = Math.max(30, (x2 - x1) * 0.5);
      const d = `M${x1},${p.y} C${x1 + dx},${p.y} ${x2 - dx},${q.y} ${x2},${q.y}`;
      out += `<path class="e ${e.kind}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${d}"/>`;
      if (e.kind !== "off") out += `<circle class="port" cx="${x2}" cy="${q.y}" r="3.5"/>`;
      if (e.label) { const mx = (x1 + x2) / 2, my = (p.y + q.y) / 2; out += `<g class="elabel ${e.kind}" data-from="${esc(e.from)}" data-to="${esc(e.to)}"><rect x="${mx - 11}" y="${my - 9}" width="22" height="18" rx="9"/><text x="${mx}" y="${my + 4}" text-anchor="middle">${esc(e.label)}</text></g>`; }
    }
    svg.innerHTML = out;
    this.focus(this.hover);
  },
  // Light up a node, its neighbours and the edges between them.
  focus(id) {
    const box = $("#topo"); if (!box) return; this.hover = id;
    box.classList.toggle("focusing", !!id);
    const near = new Set(id ? [id] : []);
    if (id) for (const e of this.current || []) { if (e.from === id) near.add(e.to); if (e.to === id) near.add(e.from); if (id === "router" && e.from.startsWith("agent:")) { /* agents' systems stay dim */ } }
    $$("[data-node]", box).forEach((n) => n.classList.toggle("near", near.has(n.dataset.node)));
    $$("#topoedges [data-from]", box).forEach((p) => p.classList.toggle("hl", !!id && (p.dataset.from === id || p.dataset.to === id)));
  },
  select(id) {
    this.sel = id; const det = $("#topodetail"); if (det) det.innerHTML = String(this.detail());
    $$("#topo [data-node]").forEach((n) => n.classList.toggle("sel", n.dataset.node === id));
  },
};
V.map = async () => {
  const d = await api("/v1/console/topology?days=7"); AgentMap.data = d;
  if (AgentMap.sel !== "router" && !AgentMap.sel.startsWith("entry:") && !(AgentMap.agent(AgentMap.sel.slice(6)) || AgentMap.system(AgentMap.sel.slice(4)))) AgentMap.sel = "router";
  const t = d.totals, max = d.max_tools_per_agent;
  const stat = (ic, v, l, s) => h`<div class="card kpi fancy"><span class="kic">${icon(ic)}</span><div><div class="v">${v}</div><div class="l">${l}</div>${s ? h`<div class="s">${s}</div>` : ""}</div></div>`;
  return h`${head("Agent map", `How work flows: every entry point reaches the supervisor, which routes to one focused agent. Each agent sees only its own tools (at most ${max}) from the systems you connected.`,
    h`<label class="row nowrap small mut"><input type="checkbox" data-mapinactive ${AgentMap.inactive ? raw("checked") : ""}> show paused/archived</label>
      <input class="search" data-mapq placeholder="Find agent or tool…" value="${AgentMap.q}"><a class="btn primary" href="#/builder">New agent</a>`)}
  <div class="grid g5" style="margin-bottom:16px">
    ${stat("agents", num(t.agents_active), "Routable agents", `${t.agents - t.agents_active} paused/archived`)}
    ${stat("connect", num(t.systems), "Systems connected", "each one an MCP endpoint")}
    ${stat("discover", h`${num(t.tools_reachable)}<span class="mut" style="font-size:15px"> / ${num(t.tools)}</span>`, "Tools in use", "reachable through an agent")}
    ${stat("approvals", num(t.gated), "Gated tools", "need a person's approval")}
    ${stat("overview", num(d.router.runs + d.agents.reduce((n, a) => n + a.runs, 0)), "Turns this week", `${num(d.router.runs)} through the router`)}</div>
  <div class="mapgrid"><div class="card mapcard"><div class="legend tiny mut"><span><i class="lg flow"></i>routes to</span><span><i class="lg tool"></i>uses tools (count)</span><span><i class="lg gated"></i>gated by approval</span><span><i class="lg off"></i>not routable</span></div>
    <div id="topohost">${AgentMap.view(d)}</div></div>
    <div class="card topodetail"><div class="bd" id="topodetail">${AgentMap.detail()}</div></div></div>`;
};

/* Live routing trace beside the playground: the supervisor on top, its agents
   below; the agent doing the work lights up and its tool calls appear under it. */
const Trace = {
  view(target) {
    const d = AgentMap.data; if (!d) return "";
    const routerChat = target === "spec_test_agent";
    const agents = routerChat ? d.agents.filter((a) => a.routable) : d.agents.filter((a) => a.spec_id === target);
    return h`<aside class="trace" id="trace"><div class="tt">Live routing</div>
      ${routerChat ? h`<div class="tr-node router" data-tr="router"><span class="ti">${icon("agents")}</span><div><b>Supervisor</b><div class="tiny">routes by intent</div></div></div>` : ""}
      <div class="tr-branches ${routerChat ? "" : "solo"}">${agents.map((a) => h`<div class="tr-agent" data-tr="agent:${a.spec_id}"><div class="row nowrap"><span class="sdot ${a.status}"></span><b class="grow nm">${a.name}</b><span class="tiny faint">${a.tools.length}</span></div><div class="tr-tools"></div></div>`)}</div>
      <div class="tiny faint" style="margin-top:12px">${routerChat ? "Each agent runs in its own context and sees only its own tools." : "Direct chat with one agent: the supervisor is bypassed."}</div></aside>`;
  },
  el(key) { return key && $(`#trace [data-tr="${CSS.escape(key)}"]`); },
  key(author) { const s = AgentMap.specFor(author); return s === "router" ? "router" : s ? `agent:${s}` : null; },
  reset() { $$("#trace .live, #trace .routed").forEach((n) => n.classList.remove("live", "routed")); $$("#trace .tr-tools").forEach((n) => { n.innerHTML = ""; }); },
  live(author) {
    const k = typeof author === "string" && author.includes(":") ? author : this.key(author), n = this.el(k); if (!n) return;
    $$("#trace .live").forEach((x) => x.classList.remove("live"));
    n.classList.add("live");
    if (k !== "router") { n.classList.add("routed"); this.el("router")?.classList.add("routed"); }
  },
  tool(author, id, name, state) {
    const n = this.el(this.key(author)); if (!n) return;
    const box = $(".tr-tools", n); let chip = id && $(`[data-call="${CSS.escape(id)}"]`, box);
    if (!chip) { chip = document.createElement("span"); if (id) chip.dataset.call = id; box.append(chip); while (box.children.length > 6) box.firstElementChild.remove(); }
    chip.className = `tchip ${state}`; chip.textContent = name.replace(/^step_/, "");
  },
  done() { $$("#trace .live").forEach((x) => x.classList.remove("live")); },
};

/* ================================================================== routing */
let renderSeq = 0;
async function render() {
  const root = $("#root");
  if (!S.token || !S.who) { root.innerHTML = String(signInView()); return; }
  const seq = ++renderSeq, route = S.route, view = V[route] || V.map;
  if (!$("#page")) root.innerHTML = String(shell(h`<div class="empty">Loading…</div>`));
  let body;
  try { body = await view(); } catch (e) { if (e.message === "signed out") return; body = h`${head(TITLES[route] || "")}${empty("Could not load this page", e.message)}`; }
  if (seq !== renderSeq) return;
  const y = window.scrollY, keepFocus = document.activeElement && document.activeElement.id;
  root.innerHTML = String(shell(body));
  if (route === "map") requestAnimationFrame(() => AgentMap.draw());
  if (route === "playground" && Playground.sid) Playground.reopen();
  if (keepFocus && $("#" + keepFocus)) $("#" + keepFocus).focus();
  window.scrollTo(0, route === S.lastRoute ? y : 0); S.lastRoute = route;
}
Playground.reopen = async function () {
  const sid = this.sid; this.tools.clear(); this.live = null;
  try {
    const events = await api(`/v1/sessions/${encodeURIComponent(sid)}/events?limit=300`);
    if (this.sid !== sid) return;
    if (!events.length) this.sys("New conversation. Say what you need.", "hello");
    for (const ev of events) this.handle(ev, true);
    this.scroll(true);
    if (this.inv) { this.status("working", "info"); this.typing(true); }
  } catch (e) { toast(e.message, "bad"); }
};
Playground.open = async function (sid) { this.stop(); this.sid = sid; S.route = "playground"; if (location.hash !== "#/playground") location.hash = "#/playground"; else await render(); };
Playground.start = function (target) {
  // One in-flight creation at a time: typing before it finishes must not open a second session.
  if (this.starting) return this.starting;
  this.starting = (async () => {
    try {
      const s = await api("/v1/sessions", { body: { spec_id: target } });
      S.cache.chatTarget = target; this.stop(); this.sid = s.session_id; await render(); $("#chatinput")?.focus();
    } finally { this.starting = null; }
  })();
  return this.starting;
};
function go(route) { if (location.hash === `#/${route}`) render(); else location.hash = `#/${route}`; }
window.addEventListener("hashchange", () => { S.route = location.hash.replace(/^#\//, "") || "map"; render(); });

async function refreshPending() {
  if (!S.token || !S.who) return;
  try {
    const n = (await api("/approvals?status=pending")).length;
    if (n !== S.pending) { S.pending = n; const nav = $('a.nav[href="#/approvals"]'); if (nav) { const c = $(".count", nav); if (c) c.remove(); if (n) nav.insertAdjacentHTML("beforeend", `<span class="count badge warn">${n}</span>`); } }
  } catch { /* next poll */ }
}
setInterval(refreshPending, 15000);

/* ================================================================== actions */
const ACT = {
  signin: (el) => signIn(el.dataset.tenant, el.dataset.user),
  signout: () => signOut(),
  copy: (el) => copy(el.dataset.val),
  tab: (el) => { S.cache[el.dataset.key] = el.dataset.val; render(); },
  mcpconfig: (el) => {
    const cfg = json({ mcpServers: { [el.dataset.name]: { type: "http", url: `${location.origin}/v1/mcp/${el.dataset.id}`, headers: { Authorization: "Bearer <your access token>" } } } });
    modal(h`<div class="hd"><h2>MCP client configuration</h2><button class="btn sm ghost right" data-close>Close</button></div><div class="bd stack">
      <p class="small mut" style="margin:0">Works with any MCP client that speaks Streamable HTTP. Use an access token for this workspace; calls run with that identity's scopes and every platform policy.</p>
      <pre class="copy" style="display:block">${cfg}</pre><button class="btn primary" data-act="copy" data-val="${cfg}">Copy</button></div>`);
  },
  publish: async (el) => { await api(`/capabilities/${encodeURIComponent(el.dataset.id)}/publish?visibility=${el.dataset.val}`, { method: "POST" }); S.cache.catalog = null; toast("Visibility updated", "ok"); render(); },
  usespec: (el) => { const f = $('[data-form="connect-openapi"]'); if (f) { f.spec_url.value = el.dataset.val; if (!f.name.value) f.name.value = el.dataset.val.split("/").slice(-2)[0].replace(/^\w/, (c) => c.toUpperCase()) + " API"; } },
  buildfrom: async () => {
    const catalog = await ensureCatalog(); const picked = [...S.cache.picked];
    S.builder = newBuilder();
    S.builder.steps = picked.map((k) => { const [cap, tool] = k.split("|"); const t = catalog.find((x) => x.capability_id === cap && x.tool === tool); return t ? stepFromTool(t) : null; }).filter(Boolean);
    S.cache.picked = new Set(); go("builder");
  },
  "builder-new": () => { S.builder = newBuilder(); },
  "builder-reset": () => { S.builder = newBuilder(); render(); },
  addtool: async () => {
    const v = $("#addtool").value; if (!v) return; const [cap, tool] = v.split("|");
    const t = (await ensureCatalog()).find((x) => x.capability_id === cap && x.tool === tool);
    S.builder.steps.push(stepFromTool(t)); render();
  },
  stepmode: (el) => { const s = S.builder.steps[+el.dataset.i], t = (S.cache.catalog || []).find((x) => x.capability_id === s.capability_id && x.tool === s.tool);
    s.mode = el.dataset.val; if (s.mode === "fixed" && (s.args || "{}").trim() === "{}" && t) s.args = json(skeleton(t.input_schema)); render(); },
  stepdel: (el) => { S.builder.steps.splice(+el.dataset.i, 1); render(); },
  stepmove: (el) => { const i = +el.dataset.i; if (i > 0) { const st = S.builder.steps; [st[i - 1], st[i]] = [st[i], st[i - 1]]; render(); } },
  addrule: () => { S.builder.rules.push({ tool: stepIds(S.builder.steps)[0], fact: "args.", op: "gt", value: "", effect: "require_approval", reason: "" }); render(); },
  ruledel: (el) => { S.builder.rules.splice(+el.dataset.i, 1); render(); },
  draft: async () => {
    const b = S.builder; if (!b.goal.trim()) throw new Error("Write the goal first.");
    const plan = await api("/plans", { body: { intent: b.goal } }), catalog = await ensureCatalog();
    if (!plan.steps.length) return toast("The planner found no matching tools. Add them by hand.");
    b.steps = plan.steps.filter((s) => s.kind === "tool_call").map((s) => {
      const t = catalog.find((x) => x.capability_id === s.capability_id && (!s.tool_name || x.tool === s.tool_name)) || {};
      return { capability_id: s.capability_id, tool: s.tool_name || t.tool || "", mode: "model", args: "{}", instruction: s.instruction, approval: false };
    });
    toast(`Drafted ${b.steps.length} steps. Review them before approving.`); render();
  },
  approve: async () => {
    const payload = builderPayload(), spec = await api("/agent-specs/approve", { body: payload });
    toast(`${spec.name} v${spec.version} approved and live`, "ok"); S.builder = newBuilder(); S.cache.catalog = null; go("agents");
  },
  chat: async (el) => { S.cache.chatTarget = el.dataset.id; Playground.stop(); Playground.sid = null; go("playground"); },
  edit: async (el) => { const a = S.cache.plane.find((x) => x.spec_id === el.dataset.id); await ensureCatalog(); S.builder = builderFromSpec(a.spec); go("builder"); },
  versions: (el) => showVersions(el.dataset.id),
  mapsel: (el) => AgentMap.select(el.dataset.id),
  mapedit: async (el) => { S.cache.plane = await api("/agent-specs/control-plane"); return ACT.edit(el); },
  rollback: async (el) => { const v = await api(`/agent-specs/${encodeURIComponent(el.dataset.id)}/rollback`, { body: { version: +el.dataset.val } }); closeModal(); toast(`Restored as v${v.version}`, "ok"); render(); },
  status: async (el) => {
    const verb = { paused: "Pause", archived: "Archive", active: "Activate" }[el.dataset.val];
    if (el.dataset.val !== "active" && !confirm(`${verb} this agent? It stops taking new conversations and drops out of the router.`)) return;
    await api(`/agent-specs/${encodeURIComponent(el.dataset.id)}/status`, { body: { status: el.dataset.val } }); toast(`${verb}d`, "ok"); render();
  },
  newchat: () => Playground.start($("#chattarget").value),
  opensession: (el) => Playground.open(el.dataset.id),
  confirm: async (el) => {
    if (Playground.inv) return; const card = el.closest(".confirm"); $$("button", card).forEach((b) => { b.disabled = true; });
    const ok = el.dataset.val === "1"; card.insertAdjacentHTML("beforeend", `<div class="small" style="margin-top:6px">${ok ? "Approved" : "Rejected"} by you.</div>`);
    await Playground.post({ confirmations: [{ function_call_id: el.dataset.id, confirmed: ok }] });
  },
  cancelturn: async () => { if (Playground.inv) { await api(`/v1/sessions/${encodeURIComponent(Playground.sid)}/invocations/${encodeURIComponent(Playground.inv.invocation_id)}/cancel`, { method: "POST" }); Playground.status("stopping…", "warn"); } },
  promote: async () => {
    const set = prompt("Add this conversation to which evaluation set?", `${S.who.tenant_id}-golden`); if (!set) return;
    await api(`/v1/evals/sets/${encodeURIComponent(set)}/promote`, { body: { session_id: Playground.sid } }); toast(`Saved as a draft case in ${set}`, "ok");
  },
  sched: async (el) => { const r = await api(`/v1/schedules/${encodeURIComponent(el.dataset.id)}/${el.dataset.val}`, { method: "POST" }); toast(r.error ? `Failed: ${r.error}` : el.dataset.val === "run-now" ? "Sent to the agent" : "Updated", r.error ? "bad" : "ok"); render(); },
  schedel: async (el) => { if (confirm("Delete this schedule?")) { await api(`/v1/schedules/${encodeURIComponent(el.dataset.id)}`, { method: "DELETE" }); render(); } },
  evalset: (el) => { S.cache.evalSet = el.dataset.id; render(); },
  evalgen: async () => { const r = await api("/v1/evals/sets/generate", { body: { include_router: true } }); S.cache.evalSet = r.set_id; toast(`${r.n_cases} cases generated (v${r.version})`, "ok"); render(); },
  evalview: (el) => showEvalRun(el.dataset.id),
  baseline: async (el) => { await api(`/v1/evals/runs/${encodeURIComponent(el.dataset.id)}/baseline`, { method: "POST" }); toast("Baseline set", "ok"); render(); },
  export: async (el, e) => {
    e.preventDefault(); const text = await api(`/v1/evals/sets/${encodeURIComponent(el.dataset.id)}/export`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/jsonl" })); a.download = `${el.dataset.id}.jsonl`; a.click();
  },
  requestgrant: async (el) => { await api("/marketplace/grants", { body: { capability_id: el.dataset.id } }); toast("Access requested", "ok"); render(); },
  grant: async (el) => { await api(`/marketplace/grants/${encodeURIComponent(el.dataset.id)}/decide`, { body: { approve: el.dataset.val === "1" } }); toast("Decision recorded", "ok"); S.cache.catalog = null; render(); },
  kbclear: () => { S.cache.kbQ = ""; render(); },
  kbdelfile: async (el, e) => { e.preventDefault(); if (!confirm(`Remove ${el.dataset.val} and all its sections?`)) return; await api(`/knowledge/files/${encodeURIComponent(el.dataset.val)}`, { method: "DELETE" }); toast("Removed", "ok"); render(); },
  kbdel: async (el, e) => { e.preventDefault(); if (!confirm("Remove this note?")) return; await api(`/knowledge/documents/${encodeURIComponent(el.dataset.id)}`, { method: "DELETE" }); toast("Removed", "ok"); render(); },
  tryprompt: async (el) => { const box = $("#chatinput"); if (!box) return; box.value = el.dataset.val; box.form.requestSubmit(); },
};
const FORM = {
  signin: (d) => signIn(d.tenant.trim(), d.user.trim()),
  token: async (d) => { S.token = d.token.trim(); store.set("token", S.token); await boot(); },
  "connect-openapi": async (d) => {
    const body = { name: d.name, auth_header_name: d.auth_header_name || "Authorization", visibility: d.marketplace ? "marketplace" : "private" };
    if (d.spec.trim()) { try { body.spec = JSON.parse(d.spec); } catch { throw new Error("Paste the spec as JSON (or give its URL instead)."); } } else if (d.spec_url) body.spec_url = d.spec_url.trim(); else throw new Error("Give a spec URL or paste the spec.");
    if (d.base_url) body.base_url = d.base_url.trim(); if (d.auth_value) body.auth_value = d.auth_value;
    const cap = await api("/capabilities/openapi", { body }); S.cache.catalog = null; S.cache.catalogCap = cap.name; S.cache.catalogQ = ""; S.cache.catalogRw = ""; S.cache.discoverTab = "catalog";
    toast(`${cap.name}: ${cap.tools.length} tools, MCP endpoint ready`, "ok"); go("discover");
  },
  "connect-mcp": async (d) => { const cap = await api("/capabilities/mcp", { body: { name: d.name, sse_url: d.sse_url, description: d.description } }); S.cache.catalog = null; toast(`${cap.name}: ${cap.tools.length} tools`, "ok"); go("discover"); },
  "connect-a2a": async (d) => { const cap = await api("/capabilities/agent-card", { body: { agent_base_url: d.agent_base_url } }); S.cache.catalog = null; toast(`${cap.name}: ${cap.tools.length} skills`, "ok"); go("discover"); },
  chat: async (d, f) => { const t = d.text.trim(); if (!t) return; f.text.value = ""; await Playground.send(t); },
  decide: async (d, f, submitter) => { await api(`/approvals/${encodeURIComponent(f.dataset.id)}/decide`, { body: { approve: submitter && submitter.value === "1", note: d.note || "" } }); toast("Decision recorded", "ok"); refreshPending(); render(); },
  schedule: async (d) => {
    const at = new Date(d.run_at);
    await api("/v1/schedules", { body: { spec_id: d.spec_id, text: d.text, run_at: at.toISOString(), repeat: d.repeat, timezone: d.timezone || browserTz,
      interval_minutes: d.repeat === "interval" ? Number(d.interval_minutes) || 30 : null } });
    toast("Schedule created", "ok"); render();
  },
  evalrun: async (d, f) => { toast("Running… this can take a minute with a live model."); const r = await api(`/v1/evals/sets/${encodeURIComponent(f.dataset.id)}/runs`, { body: { model: d.model, judge: !!d.judge } }); toast(`Pass rate ${pct(r.summary.pass_rate)}`, r.summary.pass_rate >= 0.8 ? "ok" : ""); await render(); showEvalRun(r.run_id); },
  evalimport: async (d, f) => {
    const input = $('input[type="file"]', f), file = (input.files || [])[0]; if (!file) throw new Error("Choose a .jsonl file first.");
    const text = await file.text();
    const slug = (d.set_id || file.name.replace(/\.(jsonl|json|txt)$/i, "")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    if (!slug) throw new Error("Could not derive a set id from that filename -- fill in the Set id field.");
    const qs = d.name ? `?name=${encodeURIComponent(d.name)}` : "";
    const r = await api(`/v1/evals/sets/${encodeURIComponent(slug)}/import${qs}`, { body: text, text: true });
    toast(`${r.n_cases} case(s) in ${r.set_id} (v${r.version})`, "ok"); S.cache.evalSet = r.set_id; render();
  },
  market: (d) => { S.cache.marketQ = d.q; render(); },
  kbsearch: (d) => { S.cache.kbQ = d.q; render(); },
  kbupload: async (d, f) => {
    const input = $('input[type="file"]', f), list = [...(input.files || [])]; if (!list.length) throw new Error("Choose a file first.");
    let sections = 0;
    for (const file of list) {
      const fd = new FormData(); fd.append("file", file); fd.append("tags", d.tags || "");
      const res = await fetch("/knowledge/upload", { method: "POST", body: fd, headers: { Authorization: `Bearer ${S.token}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${file.name}: ${typeof data.detail === "string" ? data.detail : `upload failed (${res.status})`}`);
      sections += data.sections;
    }
    toast(`${list.length} file${list.length > 1 ? "s" : ""} indexed into ${sections} sections`, "ok"); render();
  },
  kbadd: async (d) => { await api("/knowledge/documents", { body: { title: d.title, content: d.content, tags: d.tags.split(",").map((t) => t.trim()).filter(Boolean) } }); toast("Document added", "ok"); render(); },
};

document.addEventListener("click", (e) => {
  if (e.target.matches("[data-close]") || (e.target.closest("[data-close]") && e.target.closest("button[data-close]"))) { closeModal(); return; }
  const el = e.target.closest("[data-act]"); if (!el || !ACT[el.dataset.act]) return;
  if (el.tagName === "A" && el.getAttribute("href") && !["export", "opensession", "builder-new"].includes(el.dataset.act)) e.preventDefault();
  busy(el.tagName === "BUTTON" ? el : null, () => ACT[el.dataset.act](el, e));
});
document.addEventListener("submit", (e) => {
  const f = e.target.closest("form[data-form]"); if (!f) return; e.preventDefault();
  const d = Object.fromEntries(new FormData(f)); for (const cb of $$("input[type=checkbox][name]", f)) d[cb.name] = cb.checked;
  busy(e.submitter || $("button:not([type=button])", f), () => FORM[f.dataset.form](d, f, e.submitter));
});
document.addEventListener("input", (e) => {
  const t = e.target, b = S.builder;
  if (t.dataset.b && b) { b[t.dataset.b] = t.type === "checkbox" ? t.checked : t.value; if (["pattern", "sequential"].includes(t.dataset.b)) render(); else updateSavebar(); }
  if (t.dataset.step && b) { const s = b.steps[+t.dataset.step]; s[t.dataset.k] = t.type === "checkbox" ? t.checked : t.value; if (t.type === "checkbox") render(); }
  if (t.dataset.rule && b) b.rules[+t.dataset.rule][t.dataset.k] = t.value;
  if (t.dataset.cb && b) { b.callbacks[t.dataset.cb] = t.checked; }
  if (t.dataset.input) { S.cache[t.dataset.input] = t.value; const c = $("#catalog"); if (c) c.innerHTML = String(catalogRows()); }
  if (t.dataset.pick) {
    const sel = S.cache.picked, max = S.who.max_tools_per_agent;
    if (t.checked && sel.size >= max) { t.checked = false; toast(`An agent can hold at most ${max} tools. Split the job across agents.`, "bad"); return; }
    if (t.checked) sel.add(t.dataset.pick); else sel.delete(t.dataset.pick);
    const btn = $("#buildfrom"); if (btn) { btn.disabled = !sel.size; btn.textContent = `Build agent from ${sel.size} tools`; }
  }
  if (t.hasAttribute && t.hasAttribute("data-mapq")) { AgentMap.q = t.value; redrawMap(); }
  if (t.type === "file" && t.closest("#kbdrop")) { const n = [...t.files].map((f) => f.name).join(", "); const el = $("#kbpicked"); if (el) el.textContent = n; }
  if (t.id === "chatinput") { t.style.height = "auto"; t.style.height = Math.min(180, t.scrollHeight) + "px"; }
});
document.addEventListener("change", (e) => {
  const t = e.target; if (t.dataset.change) { S.cache[t.dataset.change] = t.value; render(); }
  if (t.hasAttribute("data-mapinactive")) { AgentMap.inactive = t.checked; redrawMap(); }
  if (t.id === "chattarget" && !Playground.sid && AgentMap.data) { Playground.target = t.value; const tr = $("#trace"); if (tr) tr.outerHTML = String(Trace.view(t.value)); }
});
function redrawMap() { const host = $("#topohost"); if (!host || !AgentMap.data) return; host.innerHTML = String(AgentMap.view(AgentMap.data)); AgentMap.draw(); }
document.addEventListener("mouseover", (e) => { const n = e.target.closest && e.target.closest("#topo [data-node]"); if (n && AgentMap.hover !== n.dataset.node) AgentMap.focus(n.dataset.node); });
document.addEventListener("mouseout", (e) => { if (e.target.closest && e.target.closest("#topo [data-node]") && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("#topo [data-node]"))) AgentMap.focus(null); });
let mapResize; window.addEventListener("resize", () => { clearTimeout(mapResize); mapResize = setTimeout(() => AgentMap.draw(), 80); });
document.addEventListener("keydown", (e) => {
  if (e.target.id === "chatinput" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
  if (e.key === "Escape") closeModal();
});
function updateSavebar() {
  const b = S.builder, btn = $('[data-act="approve"]'); if (btn) btn.disabled = !(b.steps.length && b.name && b.goal);
  const nm = $(".savebar b"); if (nm) nm.textContent = b.name || "Unnamed agent";
}

/* ================================================================== boot */
async function boot() {
  S.route = location.hash.replace(/^#\//, "") || "map";
  if (!S.meta) S.meta = await api("/v1/console/meta").catch(() => null);
  if (S.token) {
    try { S.who = await api("/v1/console/whoami"); } catch (e) { if (e.message !== "signed out") { S.token = null; store.set("token", null); toast(e.message, "bad"); } }
    const d = S.who && demoFor(S.who.tenant_id);
    document.documentElement.style.setProperty("--accent", d ? d.c : "#4f46e5");
    refreshPending();
  }
  await render();
}
boot();
