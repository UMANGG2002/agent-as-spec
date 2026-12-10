import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Activity, BookOpen, Bot, CalendarClock, History, MessageSquare, MessagesSquare, Network, Pause, Pencil, Play, Plug, Plus, Search, ShieldCheck, Waypoints, Webhook, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { useAgentActions } from "@/components/agent-actions";
import { CopyField, KpiCard, Loaded, MethodBadge, Meter, PageHeader, Stagger, StaggerItem, StatusBadge, ease } from "@/components/common";
import { api } from "@/lib/api";
import { num } from "@/lib/format";
import { setState, useStore } from "@/lib/store";

const SYS_ICON = { mcp: Plug, agent_card: Bot, knowledge: BookOpen };

function edgesFor(d, agents, systems) {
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
}

const EDGE = {
  flow: "stroke-brand", tool: "stroke-info", sched: "stroke-muted-foreground", gated: "stroke-warning", off: "stroke-muted-foreground/40",
};

function Node({ id, sel, near, focusing, onSelect, onHover, className, children }) {
  return (
    <motion.button data-node={id} layout="position" onClick={() => onSelect(id)} onMouseEnter={() => onHover(id)} onMouseLeave={() => onHover(null)}
      whileHover={{ y: -2 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}
      className={cn("bg-card relative w-full rounded-xl border p-3 text-left shadow-xs transition-[opacity,box-shadow,border-color] duration-200 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        sel && "border-brand ring-brand/25 shadow-md ring-[3px]", focusing && !near && "opacity-35", className)}>
      {children}
    </motion.button>
  );
}

function Detail({ d, id, act }) {
  const max = d.max_tools_per_agent;
  const agent = (sid) => d.agents.find((a) => a.spec_id === sid);
  const system = (cid) => d.systems.find((s) => s.capability_id === cid);
  const Section = ({ children }) => <div className="text-muted-foreground mt-5 mb-2 text-[11px] font-medium tracking-wide uppercase">{children}</div>;
  const Row = ({ children, onClick }) => <button onClick={onClick} className="hover:bg-muted/60 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors">{children}</button>;
  const Head = ({ Icon, eyebrow, title, extra }) => (
    <div className="flex items-start gap-3"><div className="bg-brand/12 text-brand grid size-10 shrink-0 place-items-center rounded-xl"><Icon className="size-5" /></div>
      <div className="min-w-0 flex-1"><div className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">{eyebrow}</div><div className="truncate text-lg font-semibold">{title}</div></div>{extra}</div>);

  if (id === "router") {
    const on = d.agents.filter((a) => a.routable), off = d.agents.filter((a) => !a.routable);
    return (<>
      <Head Icon={Waypoints} eyebrow="Supervisor" title="Router" />
      <p className="text-muted-foreground mt-3 text-sm leading-relaxed">One entry point for chat, the API and schedules. It sees only the roster of agents, never their tools, and hands each request to the agent whose goal fits. Each agent then works in its own context with at most {max} tools.</p>
      <Section>Can route to ({on.length})</Section>
      {on.length ? on.map((a) => <Row key={a.spec_id} onClick={() => setState({ mapSel: `agent:${a.spec_id}` })}><span className="bg-success size-2 rounded-full" />{a.name}<span className="text-muted-foreground ml-auto text-xs">{a.tools.length} tools</span></Row>) : <div className="text-muted-foreground text-sm">No active agents.</div>}
      {off.length > 0 && <><Section>Not routable ({off.length})</Section>{off.map((a) => <Row key={a.spec_id} onClick={() => setState({ mapSel: `agent:${a.spec_id}` })}><span className="bg-warning size-2 rounded-full" />{a.name}<span className="text-muted-foreground ml-auto text-xs capitalize">{a.status}</span></Row>)}</>}
      <div className="mt-5 flex gap-2"><Button onClick={() => act.chat("spec_test_agent")}><MessageSquare />Chat with router</Button><Button variant="outline" asChild><a href="#/schedules">Schedule it</a></Button></div>
    </>);
  }
  if (id.startsWith("entry:")) {
    const t = { "entry:chat": [MessagesSquare, "Chat & playground", "People talk to the router (or one agent) in a conversation. Tool calls, routing and approvals stream back live.", "playground", "Open playground"],
      "entry:api": [Webhook, "Sessions API", "POST /v1/sessions, then POST …/messages and follow the SSE stream. The stream resumes from Last-Event-ID after a dropped connection.", null, null],
      "entry:sched": [CalendarClock, "Schedules", `${d.entry.schedules} active schedule(s) send a message to the router or to one agent at a set time, in their time zone.`, "schedules", "Manage schedules"] }[id];
    return (<>
      <Head Icon={t[0]} eyebrow="Entry point" title={t[1]} />
      <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{t[2]}</p>
      <div className="mt-5">{t[3] ? <Button variant="outline" asChild><a href={`#/${t[3]}`}>{t[4]}</a></Button> : <Button variant="outline" asChild><a href="/docs#/sessions" target="_blank" rel="noopener">API reference</a></Button>}</div>
    </>);
  }
  if (id.startsWith("agent:")) {
    const a = agent(id.slice(6)); if (!a) return null;
    const groups = {}; for (const t of a.tools) (groups[t.capability_id] = groups[t.capability_id] || []).push(t);
    return (<>
      <Head Icon={Bot} eyebrow={`${a.kind === "assistant" ? "Assistant" : "Runbook"} agent · v${a.version}`} title={a.name} extra={<StatusBadge status={a.status} />} />
      <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{a.goal}</p>
      <div className="mt-4 space-y-1.5"><div className="flex justify-between text-xs"><span className="text-muted-foreground">Tool budget</span><span className="tabular-nums">{a.tools.length} / {max}</span></div><Meter value={(a.tools.length / max) * 100} tone={a.tools.length > max * 0.8 ? "warning" : "brand"} /></div>
      <div className="mt-4 grid grid-cols-3 gap-2">{[[num(a.runs), `runs ${d.window_days}d`], [num(a.failed), "failed"], [a.schedules, "schedules"]].map(([v, l]) => (
        <div key={l} className="bg-muted/50 rounded-lg p-2.5 text-center"><div className="text-lg font-semibold tabular-nums">{v}</div><div className="text-muted-foreground text-[11px]">{l}</div></div>))}</div>
      {Object.entries(groups).map(([cap, tools]) => { const s = system(cap); return (
        <div key={cap}><Section>{s ? s.name : cap}</Section>
          <div className="space-y-1">{tools.map((t) => { const st = s && s.tools.find((x) => x.tool === t.tool); return (
            <div key={t.tool} className="flex items-center gap-2 rounded-md px-1 py-1"><MethodBadge method={st?.method} /><span className="min-w-0 flex-1 truncate font-mono text-xs">{t.tool}</span>
              {t.gated > 0 && <Badge variant="warning">approval</Badge>}<Badge variant={t.mode === "model" ? "brand" : "secondary"}>{t.mode === "model" ? "AI args" : "fixed"}</Badge></div>); })}</div></div>); })}
      <div className="mt-5 flex flex-wrap gap-2">
        {a.routable && <Button onClick={() => act.chat(a.spec_id)}><MessageSquare />Chat</Button>}
        <Button variant="outline" onClick={() => act.edit(a.spec_id)}><Pencil />Edit</Button>
        <Button variant="outline" onClick={() => act.versions(a.spec_id)}><History />History</Button>
        {a.routable ? <Button variant="outline" onClick={() => act.status(a.spec_id, "paused")}><Pause />Pause</Button> : <Button variant="outline" onClick={() => act.status(a.spec_id, "active")}><Play />{a.status === "archived" ? "Restore" : "Resume"}</Button>}
      </div>
    </>);
  }
  const s = system(id.slice(4)); if (!s) return null;
  const unused = s.tools.filter((t) => !t.used_by.length).length;
  const Icon = SYS_ICON[s.kind] || Network;
  return (<>
    <Head Icon={Icon} eyebrow={`${s.kind === "openapi" ? "OpenAPI system" : s.kind} · ${s.owned ? "yours" : "shared with you"}`} title={s.name} />
    <Section>MCP endpoint</Section><CopyField value={s.mcp_url} />
    {unused > 0 && <div className="border-warning/40 bg-warning/8 mt-4 rounded-lg border p-3 text-xs">{unused} of {s.tools_total} tools are not in any active agent, so the router can't reach them. <a href="#/discover" className="font-medium underline underline-offset-4">Build an agent</a> from them.</div>}
    <Section>Tools ({s.tools_total})</Section>
    <div className="space-y-1">{s.tools.map((t) => (
      <div key={t.tool} className="flex items-center gap-2 rounded-md px-1 py-1"><MethodBadge method={t.method} /><span className="min-w-0 flex-1 truncate font-mono text-xs" title={t.path || ""}>{t.tool}</span>
        <span className={cn("max-w-32 truncate text-[11px]", !t.used_by.length && "text-muted-foreground")}>{t.used_by.length ? t.used_by.map((x) => agent(x)?.name || x).join(", ") : "unused"}</span></div>))}</div>
  </>);
}

function Topology({ d, sel, q, inactive }) {
  const host = React.useRef(null);
  const [paths, setPaths] = React.useState([]);
  const [hover, setHover] = React.useState(null);
  const select = (id) => setState({ mapSel: id });
  const ql = q.toLowerCase();
  const agents = d.agents.filter((a) => (inactive || a.routable) && (!ql || a.name.toLowerCase().includes(ql) || a.tools.some((t) => t.tool.toLowerCase().includes(ql))));
  const systems = d.systems.filter((s) => !ql || s.name.toLowerCase().includes(ql) || agents.some((a) => a.tools.some((t) => t.capability_id === s.capability_id)));
  const edges = React.useMemo(() => edgesFor(d, agents, systems), [d, agents.map((a) => a.spec_id).join(), systems.map((s) => s.capability_id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // Measure node positions after layout and draw one cubic curve per edge.
  React.useLayoutEffect(() => {
    const box = host.current; if (!box) return;
    const draw = () => {
      const b = box.getBoundingClientRect();
      const pos = (id) => { const n = box.querySelector(`[data-node="${CSS.escape(id)}"]`); if (!n) return null; const r = n.getBoundingClientRect(); return { l: r.left - b.left, r: r.right - b.left, y: r.top - b.top + r.height / 2 }; };
      setPaths(edges.map((e) => {
        const p = pos(e.from), t = pos(e.to); if (!p || !t) return null;
        const x1 = p.r, x2 = t.l, dx = Math.max(30, (x2 - x1) * 0.5);
        return { ...e, d: `M${x1},${p.y} C${x1 + dx},${p.y} ${x2 - dx},${t.y} ${x2},${t.y}`, x2, y2: t.y, mx: (x1 + x2) / 2, my: (p.y + t.y) / 2 };
      }).filter(Boolean));
    };
    draw();
    const ro = new ResizeObserver(draw); ro.observe(box);
    const t = setTimeout(draw, 450); // after nodes finish animating in
    return () => { ro.disconnect(); clearTimeout(t); };
  }, [edges]);

  const near = new Set(hover ? [hover] : []);
  if (hover) for (const e of edges) { if (e.from === hover) near.add(e.to); if (e.to === hover) near.add(e.from); }
  const nodeProps = (id) => ({ id, sel: sel === id, near: near.has(id), focusing: !!hover, onSelect: select, onHover: setHover });
  const col = (title, children, extra) => (
    <div className="relative z-10 flex min-w-0 flex-col gap-3"><div className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">{title}</div>{extra}{children}</div>);
  const appear = (i) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 + i * 0.04, duration: 0.4, ease } });

  return (
    <div ref={host} className="relative grid grid-cols-[minmax(150px,1fr)_minmax(170px,1fr)_minmax(190px,1.25fr)_minmax(190px,1.25fr)] gap-x-14 gap-y-3 p-5">
      <svg className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible" aria-hidden="true">
        {paths.map((e, i) => {
          const hl = hover && (e.from === hover || e.to === hover), dim = hover && !hl;
          return (
            <g key={`${e.from}>${e.to}`} className={cn("transition-opacity duration-200", dim && "opacity-15")}>
              <motion.path d={e.d} fill="none" className={cn(EDGE[e.kind], e.kind === "off" && "[stroke-dasharray:4_4]")} strokeWidth={hl ? 2.2 : 1.4} strokeOpacity={e.kind === "off" ? 1 : 0.55}
                initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, delay: 0.15 + i * 0.02, ease }} />
              {hl && e.kind !== "off" && <path d={e.d} fill="none" className={cn(EDGE[e.kind], "animate-flow")} strokeWidth={2.2} strokeDasharray="4 12" strokeLinecap="round" />}
              {e.kind !== "off" && <circle cx={e.x2} cy={e.y2} r={3} className={cn("fill-background", EDGE[e.kind])} strokeWidth={1.5} />}
              {e.label && <g transform={`translate(${e.mx},${e.my})`}><rect x={-10} y={-9} width={20} height={18} rx={9} className="fill-card stroke-border" /><text y={4} textAnchor="middle" className="fill-muted-foreground font-mono text-[10px]">{e.label}</text></g>}
            </g>);
        })}
      </svg>

      {col("Entry points", <>
        {[["entry:chat", MessagesSquare, "Chat & playground", "people in a conversation"], ["entry:api", Webhook, "Sessions API", "apps, webhooks, SSE"], ["entry:sched", CalendarClock, "Schedules", `${d.entry.schedules} active`]].map(([id, Icon, t, s], i) => (
          <motion.div key={id} {...appear(i)}><Node {...nodeProps(id)}><div className="flex items-center gap-2.5"><div className="bg-muted text-muted-foreground grid size-8 place-items-center rounded-lg"><Icon className="size-4" /></div>
            <div className="min-w-0"><div className="truncate text-sm font-medium">{t}</div><div className="text-muted-foreground truncate text-[11px]">{s}</div></div></div></Node></motion.div>))}
      </>)}

      {col("Supervisor", (
        <motion.div {...appear(1)} className="flex flex-1 items-center">
          <Node {...nodeProps("router")} className="overflow-hidden border-transparent p-0">
            <div className="relative px-4 py-6 text-center text-white" style={{ background: "linear-gradient(145deg, var(--brand), color-mix(in oklab, var(--brand) 55%, black))" }}>
              <div className="bg-grid absolute inset-0 opacity-20" />
              <motion.div className="absolute top-1/2 left-1/2 size-28 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/20 blur-2xl" animate={{ scale: [1, 1.25, 1], opacity: [0.5, 0.9, 0.5] }} transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }} />
              <div className="relative mx-auto grid size-12 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/30 backdrop-blur"><Waypoints className="size-6" /></div>
              <div className="relative mt-3 text-[10px] font-semibold tracking-[0.15em] opacity-80">ROUTER</div>
              <div className="relative text-base font-semibold">Supervisor agent</div>
              <div className="relative mt-0.5 text-xs opacity-85">Routes by intent to {d.router.agents} agents</div>
              <div className="relative mt-3 flex justify-center gap-1.5 text-[11px]"><span className="rounded-full bg-white/15 px-2 py-0.5">{num(d.router.runs)} runs</span><span className="rounded-full bg-white/15 px-2 py-0.5">{d.window_days}d</span></div>
            </div>
          </Node>
        </motion.div>))}

      {col(`Agents · ${agents.filter((a) => a.routable).length} routable`, agents.length ? agents.map((a, i) => {
        const n = a.tools.length, g = a.tools.filter((t) => t.gated).length, max = d.max_tools_per_agent;
        return (
          <motion.div key={a.spec_id} {...appear(i + 2)}><Node {...nodeProps(`agent:${a.spec_id}`)} className={cn(!a.routable && "border-dashed")}>
            <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{a.name}</span>
              <span className={cn("size-2 rounded-full", a.status === "active" ? "bg-success" : "bg-warning")} title={a.status} /></div>
            <div className="mt-2 flex flex-wrap gap-1"><Badge variant={a.kind === "assistant" ? "brand" : "info"}>{a.kind === "assistant" ? "Assistant" : "Runbook"}</Badge>
              {!a.routable && <Badge variant="warning" className="capitalize">{a.status}</Badge>}{g > 0 && <Badge variant="warning">{g} gated</Badge>}</div>
            <div className="text-muted-foreground mt-2.5 flex justify-between text-[11px] tabular-nums"><span>{n} / {max} tools</span><span>{num(a.runs)} runs</span></div>
            <Meter className="mt-1.5 h-1" value={(n / max) * 100} tone={n > max * 0.8 ? "warning" : "brand"} />
          </Node></motion.div>);
      }) : <div className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">No agents yet. <a href="#/discover" className="text-foreground underline">Pick tools</a> to build one.</div>)}

      {col("Systems & MCP servers", systems.length ? systems.map((s, i) => {
        const Icon = SYS_ICON[s.kind] || Network;
        return (
          <motion.div key={s.capability_id} {...appear(i + 3)}><Node {...nodeProps(`sys:${s.capability_id}`)} className={cn(!s.tools_reachable && "opacity-70")}>
            <div className="flex items-center gap-2.5"><div className="bg-info/10 text-info grid size-8 shrink-0 place-items-center rounded-lg"><Icon className="size-4" /></div>
              <div className="min-w-0"><div className="truncate text-sm font-semibold">{s.name}</div><div className="text-muted-foreground truncate text-[11px]">{s.kind === "openapi" ? "OpenAPI → MCP" : s.kind === "knowledge" ? "Documents (RAG) → MCP" : s.kind.toUpperCase()} · {s.owned ? "yours" : "shared"}</div></div></div>
            <div className="text-muted-foreground mt-2.5 text-[11px] tabular-nums">{s.tools_reachable} of {s.tools_total} tools in use</div>
            <Meter className="mt-1.5 h-1" value={s.tools_total ? (s.tools_reachable / s.tools_total) * 100 : 0} tone="success" />
          </Node></motion.div>);
      }) : <div className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">Nothing connected. <a href="#/connect" className="text-foreground underline">Connect a system</a>.</div>)}
    </div>
  );
}

export default function AgentMap() {
  const q = useQuery({ queryKey: ["topology"], queryFn: () => api("/v1/console/topology?days=7") });
  const { mapSel, mapQ, mapInactive } = useStore((s) => s);
  const act = useAgentActions();
  return (
    <>
      <PageHeader title="Agent map" description="How work flows: every entry point reaches the supervisor, which routes to one focused agent. Each agent sees only its own tools from the systems you connected."
        actions={<>
          <Label className="text-muted-foreground text-xs font-normal"><Switch checked={mapInactive} onCheckedChange={(v) => setState({ mapInactive: v })} />Show paused / archived</Label>
          <div className="relative"><Search className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" /><Input className="h-8 w-52 pl-8 text-sm" placeholder="Find agent or tool…" value={mapQ} onChange={(e) => setState({ mapQ: e.target.value })} /></div>
          <Button size="sm" asChild><a href="#/builder" onClick={() => setState({ builder: null })}><Plus />New agent</a></Button>
        </>} />
      <Loaded q={q}>{(d) => {
        const t = d.totals;
        const valid = mapSel === "router" || mapSel.startsWith("entry:") || d.agents.some((a) => `agent:${a.spec_id}` === mapSel) || d.systems.some((s) => `sys:${s.capability_id}` === mapSel);
        const sel = valid ? mapSel : "router";
        return (
          <Stagger className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
              <StaggerItem><KpiCard icon={Bot} label="Routable agents" value={t.agents_active} sub={`${t.agents - t.agents_active} paused/archived`} accent /></StaggerItem>
              <StaggerItem><KpiCard icon={Plug} label="Systems connected" value={t.systems} sub="each one an MCP endpoint" /></StaggerItem>
              <StaggerItem><KpiCard icon={Wrench} label="Tools in use" value={<>{num(t.tools_reachable)}<span className="text-muted-foreground text-lg font-normal"> / {num(t.tools)}</span></>} sub="reachable through an agent" /></StaggerItem>
              <StaggerItem><KpiCard icon={ShieldCheck} label="Gated tools" value={t.gated} sub="need a person's approval" /></StaggerItem>
              <StaggerItem><KpiCard icon={Activity} label="Turns this week" value={d.router.runs + d.agents.reduce((n, a) => n + a.runs, 0)} sub={`${num(d.router.runs)} through the router`} /></StaggerItem>
            </div>
            <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_380px]">
              <StaggerItem><Card className="gap-0 overflow-hidden py-0">
                <div className="text-muted-foreground flex flex-wrap items-center gap-4 border-b px-5 py-2.5 text-xs">
                  {[["bg-brand", "routes to"], ["bg-info", "uses tools (count)"], ["bg-warning", "gated by approval"], ["bg-muted-foreground/40", "not routable"]].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span className={cn("h-0.5 w-4 rounded-full", c)} />{l}</span>)}
                  <span className="ml-auto">Hover a node to trace its connections</span>
                </div>
                <div className="bg-grid overflow-x-auto"><div className="min-w-[860px]"><Topology d={d} sel={sel} q={mapQ} inactive={mapInactive} /></div></div>
              </Card></StaggerItem>
              <StaggerItem><Card className="2xl:sticky 2xl:top-20 2xl:max-h-[calc(100svh-7rem)] 2xl:self-start">
                <ScrollArea className="2xl:max-h-[calc(100svh-10rem)]"><CardContent>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div key={sel} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: 0.2, ease }}>
                      <Detail d={d} id={sel} act={act} />
                    </motion.div>
                  </AnimatePresence>
                </CardContent></ScrollArea>
              </Card></StaggerItem>
            </div>
          </Stagger>
        );
      }}</Loaded>
      {act.dialog}
    </>
  );
}
