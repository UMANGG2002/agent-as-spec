import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { ArrowUp, Bot, Check, Pencil, ChevronRight, CircleAlert, FlaskConical, Loader2, MessageSquarePlus, ShieldAlert, Sparkles, Square, Waypoints, Wrench, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { promptDialog } from "@/components/confirm";
import { PageHeader, ease } from "@/components/common";
import { api, tokenStore } from "@/lib/api";
import { ago, json, uid } from "@/lib/format";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

const ROUTER = "spec_test_agent";
const SKIP = new Set(["transfer_to_agent", "adk_request_confirmation"]);
const clean = (n) => n.replace(/^step_/, "");

/* ------------------------------------------------------------ chat state */
const initial = { items: [], live: null, trace: { live: null, routed: [], tools: {} } };
function reducer(s, a) {
  switch (a.type) {
    case "reset": return initial;
    case "trace-reset": return { ...s, trace: { live: null, routed: [], tools: {} } };
    case "trace-live": {
      if (!a.key) return s;
      const routed = a.key === "router" ? s.trace.routed : [...new Set([...s.trace.routed, a.key, "router"])];
      return { ...s, trace: { ...s.trace, live: a.key, routed } };
    }
    case "trace-tool": {
      if (!a.key) return s;
      const list = [...(s.trace.tools[a.key] || [])], i = list.findIndex((t) => t.id === a.id);
      if (i >= 0) list[i] = { ...list[i], state: a.state }; else list.push({ id: a.id || uid(), name: a.name, state: a.state });
      return { ...s, trace: { ...s.trace, tools: { ...s.trace.tools, [a.key]: list.slice(-6) } } };
    }
    case "trace-done": return { ...s, trace: { ...s.trace, live: null } };
    case "sys": return { ...s, live: null, items: [...s.items, { kind: "sys", id: uid(), text: a.text, tone: a.tone }] };
    case "bubble": {
      if (a.partial) {
        if (s.live && s.live.author === a.author) {
          const items = s.items.map((it) => (it.id === s.live.id ? { ...it, text: it.text + a.text } : it));
          return { ...s, items };
        }
        const id = uid();
        return { ...s, live: { author: a.author, id }, items: [...s.items, { kind: "msg", id, who: a.who, user: a.user, text: a.text, streaming: true }] };
      }
      if (s.live && s.live.author === a.author) {
        return { ...s, live: null, items: s.items.map((it) => (it.id === s.live.id ? { ...it, text: a.text, streaming: false } : it)) };
      }
      return { ...s, items: [...s.items, { kind: "msg", id: uid(), who: a.who, user: a.user, text: a.text }] };
    }
    case "tool-call": return { ...s, items: [...s.items, { kind: "tool", id: a.id || uid(), name: a.name, agent: a.agent, args: a.args, state: "run" }] };
    case "tool-result": {
      const exists = s.items.some((it) => it.kind === "tool" && it.id === a.id);
      const patch = { state: a.state, output: a.output, message: a.message };
      return { ...s, items: exists ? s.items.map((it) => (it.kind === "tool" && it.id === a.id ? { ...it, ...patch } : it))
        : [...s.items, { kind: "tool", id: a.id || uid(), name: a.name, agent: a.agent, ...patch }] };
    }
    case "confirm": return { ...s, items: [...s.items, { kind: "confirm", id: a.id, hint: a.hint }] };
    case "decided": return { ...s, items: s.items.map((it) => (it.kind === "confirm" && it.id === a.id ? { ...it, decided: a.ok ? "approved" : "rejected" } : it)) };
    case "end-live": return { ...s, live: null, items: s.items.map((it) => (it.streaming ? { ...it, streaming: false } : it)) };
    default: return s;
  }
}

/* ------------------------------------------------------------ rendering bits */
function Rich({ text }) {
  // Agent output: escape-by-React, then inline `code` and **bold** only.
  const parts = String(text || "").split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return <span className="rich whitespace-pre-wrap">{parts.map((p, i) => p.startsWith("`") && p.endsWith("`") && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code>
    : p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <b key={i}>{p.slice(2, -2)}</b> : p)}</span>;
}

const pop = { initial: { opacity: 0, y: 8, scale: 0.98 }, animate: { opacity: 1, y: 0, scale: 1 }, transition: { duration: 0.3, ease } };

function Message({ it }) {
  return (
    <motion.div {...pop} className={cn("flex gap-3", it.user && "flex-row-reverse")}>
      {!it.user && <div className="bg-brand/12 text-brand mt-0.5 grid size-7 shrink-0 place-items-center rounded-full"><Bot className="size-4" /></div>}
      <div className={cn("max-w-[78%] min-w-0", it.user && "text-right")}>
        {!it.user && <div className="text-muted-foreground mb-1 text-xs font-medium">{it.who}</div>}
        <div className={cn("inline-block rounded-2xl px-4 py-2.5 text-left text-sm leading-relaxed", it.user ? "bg-primary text-primary-foreground rounded-br-md" : "bg-muted rounded-tl-md")}>
          <Rich text={it.text} />{it.streaming && <span className="bg-foreground/60 ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm" />}
        </div>
      </div>
    </motion.div>
  );
}

const TOOL_STATE = {
  run: [Loader2, "text-muted-foreground animate-spin", null],
  ok: [Check, "text-success", <Badge key="b" variant="success">ok</Badge>],
  bad: [X, "text-destructive", <Badge key="b" variant="destructive">failed</Badge>],
  wait: [ShieldAlert, "text-warning", <Badge key="b" variant="warning">needs approval</Badge>],
  denied: [ShieldAlert, "text-destructive", <Badge key="b" variant="destructive">denied by policy</Badge>],
};
function ToolCall({ it }) {
  const [Icon, cls, badge] = TOOL_STATE[it.state] || TOOL_STATE.run;
  return (
    <motion.div {...pop} className="pl-10">
      <Collapsible className="bg-card overflow-hidden rounded-lg border shadow-xs">
        <CollapsibleTrigger className="hover:bg-muted/50 group flex w-full items-center gap-2 px-3 py-2 text-left text-xs">
          <div className="bg-muted grid size-5 place-items-center rounded"><Wrench className="text-muted-foreground size-3" /></div>
          <span className="font-mono font-medium">{clean(it.name)}</span>
          <span className="text-muted-foreground truncate">{it.agent}</span>
          <span className="ml-auto flex items-center gap-2">{badge}<AnimatePresence mode="wait"><motion.span key={it.state} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}><Icon className={cn("size-3.5", cls)} /></motion.span></AnimatePresence>
            <ChevronRight className="text-muted-foreground size-3.5 transition-transform group-data-[state=open]:rotate-90" /></span>
        </CollapsibleTrigger>
        {it.message && <div className="text-muted-foreground border-t px-3 py-1.5 text-xs">{it.message.slice(0, 160)}</div>}
        <CollapsibleContent>
          <div className="grid gap-2 border-t p-3 md:grid-cols-2">
            <div><div className="text-muted-foreground mb-1 text-[10px] font-medium uppercase">Arguments</div><pre className="bg-muted max-h-56 overflow-auto rounded-md p-2 font-mono text-[11px]">{json(it.args || {})}</pre></div>
            <div><div className="text-muted-foreground mb-1 text-[10px] font-medium uppercase">Result</div><pre className="bg-muted max-h-56 overflow-auto rounded-md p-2 font-mono text-[11px]">{it.output === undefined ? "…" : json(it.output)}</pre></div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </motion.div>
  );
}

function Confirm({ it, onDecide, disabled }) {
  return (
    <motion.div {...pop} className="pl-10">
      <div className="border-warning/40 bg-warning/8 rounded-lg border p-3.5">
        <div className="flex items-center gap-2 text-sm font-medium"><ShieldAlert className="text-warning size-4" />Approval needed</div>
        <div className="text-muted-foreground mt-1 text-sm">{it.hint || "This step needs your approval."}</div>
        {it.decided ? <div className="mt-2 text-xs font-medium capitalize">{it.decided} by you.</div> : (
          <div className="mt-3 flex gap-2"><Button size="sm" variant="success" disabled={disabled} onClick={() => onDecide(it.id, true)}><Check />Approve</Button>
            <Button size="sm" variant="outline" className="text-destructive" disabled={disabled} onClick={() => onDecide(it.id, false)}><X />Reject</Button></div>)}
      </div>
    </motion.div>
  );
}

function Typing() {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-3">
      <div className="bg-brand/12 text-brand grid size-7 place-items-center rounded-full"><Bot className="size-4" /></div>
      <div className="bg-muted flex gap-1 rounded-2xl rounded-tl-md px-4 py-3">
        {[0, 1, 2].map((i) => <motion.span key={i} className="bg-muted-foreground/70 size-1.5 rounded-full" animate={{ y: [0, -4, 0], opacity: [0.5, 1, 0.5] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
      </div>
    </motion.div>
  );
}

function Trace({ topo, target, trace }) {
  const routerChat = target === ROUTER;
  const agents = routerChat ? topo.agents.filter((a) => a.routable) : topo.agents.filter((a) => a.spec_id === target);
  const node = (key) => ({ live: trace.live === key, routed: trace.routed.includes(key) });
  const r = node("router");
  return (
    <aside className="bg-muted/20 hidden w-72 shrink-0 flex-col border-l xl:flex">
      <div className="text-muted-foreground border-b px-4 py-3 text-xs font-medium tracking-wide uppercase">Live routing</div>
      <ScrollArea className="min-h-0 flex-1"><div className="space-y-3 p-4">
        {routerChat && (
          <motion.div animate={{ scale: r.live ? 1.02 : 1 }} className={cn("relative flex items-center gap-3 rounded-xl border p-3 transition-colors", r.live ? "border-brand bg-brand/8" : r.routed ? "border-brand/40" : "bg-card")}>
            {r.live && <span className="border-brand absolute inset-0 animate-ping rounded-xl border opacity-30" />}
            <div className="bg-foreground text-background grid size-8 place-items-center rounded-lg"><Waypoints className="size-4" /></div>
            <div><div className="text-sm font-semibold">Supervisor</div><div className="text-muted-foreground text-[11px]">routes by intent</div></div>
          </motion.div>
        )}
        <div className={cn("space-y-2", routerChat && "border-border relative ml-4 border-l pl-4")}>
          {agents.map((a) => {
            const key = `agent:${a.spec_id}`, n = node(key), tools = trace.tools[key] || [];
            return (
              <motion.div key={a.spec_id} layout className={cn("relative rounded-lg border p-2.5 transition-colors", n.live ? "border-brand bg-brand/8 shadow-sm" : n.routed ? "border-brand/40 bg-card" : "bg-card")}>
                {routerChat && <span className={cn("absolute top-1/2 -left-4 h-px w-4 transition-colors", n.routed ? "bg-brand" : "bg-border")} />}
                <div className="flex items-center gap-2"><span className={cn("size-2 rounded-full", n.live ? "bg-brand animate-pulse" : a.status === "active" ? "bg-success" : "bg-warning")} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.name}</span><span className="text-muted-foreground text-[11px] tabular-nums">{a.tools.length}</span></div>
                <AnimatePresence initial={false}>{tools.length > 0 && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} className="mt-2 flex flex-wrap gap-1 overflow-hidden">
                    {tools.map((t) => (
                      <motion.span key={t.id} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", bounce: 0.4 }}
                        className={cn("inline-flex h-5 items-center gap-1 rounded px-1.5 font-mono text-[10px]",
                          t.state === "ok" ? "bg-success/12 text-success" : t.state === "bad" ? "bg-destructive/12 text-destructive" : t.state === "wait" ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>
                        {t.state === "run" && <Loader2 className="size-2.5 animate-spin" />}{clean(t.name)}</motion.span>))}
                  </motion.div>)}</AnimatePresence>
              </motion.div>);
          })}
        </div>
        <p className="text-muted-foreground text-[11px] leading-relaxed">{routerChat ? "Each agent runs in its own context and sees only its own tools." : "Direct chat with one agent: the supervisor is bypassed."}</p>
      </div></ScrollArea>
    </aside>
  );
}

function ConvItem({ s, on, agent, onOpen, onRename }) {
  const [editing, setEditing] = React.useState(false);
  const [val, setVal] = React.useState(s.title || "");
  const save = () => { setEditing(false); const t = val.trim(); if (t && t !== s.title) onRename(t); };
  return (
    <div className={cn("group relative rounded-md transition-colors", !on && "hover:bg-muted/60")}>
      {on && <motion.span layoutId="conv-active" className="bg-accent absolute inset-0 rounded-md" transition={{ type: "spring", bounce: 0.15, duration: 0.4 }} />}
      {editing ? (
        <form className="relative p-1.5" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input autoFocus value={val} maxLength={120} onChange={(e) => setVal(e.target.value)} onBlur={save}
            onKeyDown={(e) => e.key === "Escape" && (setVal(s.title || ""), setEditing(false))}
            className="bg-background focus-visible:ring-ring/50 w-full rounded border px-2 py-1 text-sm outline-none focus-visible:ring-2" />
        </form>
      ) : (
        <button onClick={onOpen} className="relative w-full px-3 py-2 pr-8 text-left">
          <div className="truncate text-sm font-medium">{s.title || agent}</div>
          <div className="text-muted-foreground truncate text-[11px]">{s.title ? `${agent} · ` : ""}{ago(s.last_activity_at)}</div>
        </button>
      )}
      {!editing && (
        <button aria-label="Rename conversation" onClick={() => { setVal(s.title || ""); setEditing(true); }}
          className="text-muted-foreground hover:text-foreground absolute top-2 right-2 rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
          <Pencil className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the view */
export default function Playground() {
  const { demo } = useSession();
  const qc = useQueryClient();
  const sid = useStore((s) => s.sid);
  const want = useStore((s) => s.chatTarget);
  const targetsQ = useQuery({ queryKey: ["targets"], queryFn: () => api("/v1/agents") });
  const sessionsQ = useQuery({ queryKey: ["sessions"], queryFn: () => api("/v1/sessions") });
  const topoQ = useQuery({ queryKey: ["topology"], queryFn: () => api("/v1/console/topology?days=7").catch(() => null) });
  const targets = targetsQ.data || [], sessions = sessionsQ.data || [], topo = topoQ.data;
  const cur = sessions.find((s) => s.session_id === sid);
  const target = cur ? cur.spec_id : want;

  const [chat, dispatch] = React.useReducer(reducer, initial);
  const [inv, setInv] = React.useState(null);
  const [status, setStatus] = React.useState(null);
  const [typing, setTyping] = React.useState(false);
  const [text, setText] = React.useState("");
  const [stream, setStream] = React.useState(false);
  const ctrl = React.useRef(null), lastId = React.useRef(null), invRef = React.useRef(null), sidRef = React.useRef(sid), starting = React.useRef(null), created = React.useRef(null);
  const viewport = React.useRef(null), stick = React.useRef(true), box = React.useRef(null);
  sidRef.current = sid; invRef.current = inv;

  const nameOf = React.useCallback((id) => (targets.find((x) => x.id === id) || {}).name || id, [targets]);
  const agentName = React.useCallback((n) => {
    n = (n || "").split("__")[0];
    const m = /_([0-9a-f]{6})$/.exec(n), t = m && targets.find((x) => x.kind === "spec" && x.id.endsWith(m[1]));
    return t ? t.name : n || "agent";
  }, [targets]);
  const traceKey = React.useCallback((author) => {
    if (!author || author === "user") return null;
    if (author.startsWith(ROUTER)) return "router";
    const m = /_([0-9a-f]{6})(?:__|$)/.exec(author), a = m && (topo?.agents || []).find((x) => x.spec_id.endsWith(m[1]));
    return a ? `agent:${a.spec_id}` : null;
  }, [topo]);

  const handle = React.useCallback((ev, history = false) => {
    if (ev.type === "invocation.queued") { setStatus(["queued", "info"]); setTyping(true); if (!history) dispatch({ type: "trace-reset" }); return; }
    if (ev.type === "invocation.started") { setStatus(["working", "info"]); setTyping(true); if (target === ROUTER) dispatch({ type: "trace-live", key: "router" }); return; }
    if (ev.type === "invocation.finished") {
      setTyping(false); setInv(null); dispatch({ type: "end-live" }); dispatch({ type: "trace-done" });
      if (ev.status === "succeeded") setStatus(null);
      else if (ev.status === "awaiting_input") setStatus(["waiting for approval", "warning"]);
      else { setStatus([ev.status, "destructive"]); dispatch({ type: "sys", text: `Turn ${ev.status}${ev.error ? `: ${ev.error}` : ""}`, tone: "bad" }); }
      qc.invalidateQueries({ queryKey: ["pending-count"] });
      return;
    }
    if (ev.type !== "event") return;
    const author = ev.author || "agent", user = author === "user";
    if (user && !history) dispatch({ type: "trace-reset" });
    if (!user) dispatch({ type: "trace-live", key: traceKey(author) });
    if (ev.transfer_to) { dispatch({ type: "sys", text: `Routed to ${agentName(ev.transfer_to)}`, tone: "route" }); dispatch({ type: "trace-live", key: traceKey(ev.transfer_to) }); }
    for (const c of ev.function_calls || []) {
      if (SKIP.has(c.name)) continue;
      dispatch({ type: "tool-call", id: c.id, name: c.name, agent: agentName(author), args: c.args });
      dispatch({ type: "trace-tool", key: traceKey(author), id: c.id, name: c.name, state: "run" });
    }
    for (const r of ev.function_responses || []) {
      if (SKIP.has(r.name)) continue;
      const res = r.response || {}, ok = res.ok !== false && !res.error;
      const state = res.status === "awaiting_approval" ? "wait" : res.status === "denied_by_policy" ? "denied" : ok ? "ok" : "bad";
      dispatch({ type: "tool-result", id: r.id, name: r.name, agent: agentName(author), state, output: res.output !== undefined ? res.output : res, message: res.error || res.message || "" });
      dispatch({ type: "trace-tool", key: traceKey(author), id: r.id, name: r.name, state: state === "denied" ? "bad" : state });
    }
    if (ev.confirmation_request && !history) dispatch({ type: "confirm", id: ev.confirmation_request.function_call_id, hint: ev.confirmation_request.hint });
    if (ev.text) dispatch({ type: "bubble", author, who: user ? "you" : agentName(author), user, text: ev.text, partial: !!ev.partial });
  }, [agentName, traceKey, target, qc]);
  const handleRef = React.useRef(handle); handleRef.current = handle;

  const stop = () => { ctrl.current?.abort(); ctrl.current = null; setInv(null); };

  const follow = React.useCallback(async (invocation) => {
    const mySid = sidRef.current; let attempt = 0, done = false;
    while (!done && sidRef.current === mySid && invRef.current?.invocation_id === invocation.invocation_id) {
      const c = new AbortController(); ctrl.current = c;
      try {
        const headers = { Authorization: `Bearer ${tokenStore.get()}`, Accept: "text/event-stream" };
        if (lastId.current) headers["Last-Event-ID"] = lastId.current;
        const resp = await fetch(invocation.stream_url, { headers, signal: c.signal, cache: "no-store" });
        if (!resp.ok) throw new Error(`stream ${resp.status}`);
        attempt = 0; const reader = resp.body.getReader(), dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { value, done: end } = await reader.read(); if (end) break;
          buf += dec.decode(value, { stream: true }); let cut;
          while ((cut = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, cut); buf = buf.slice(cut + 2); let id = null, data = "";
            for (const line of block.split("\n")) { if (line.startsWith("id: ")) id = line.slice(4); else if (line.startsWith("data: ")) data += line.slice(6); }
            if (!data) continue; if (id) lastId.current = id;
            const ev = JSON.parse(data); handleRef.current(ev); if (ev.type === "invocation.finished") done = true;
          }
        }
      } catch { if (c.signal.aborted) return; }
      if (!done && sidRef.current === mySid && invRef.current) {
        attempt += 1; setStatus(["reconnecting…", "warning"]);
        await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** Math.min(attempt, 4))));
      }
    }
  }, []);

  const post = React.useCallback(async (body) => {
    try {
      const i = await api(`/v1/sessions/${encodeURIComponent(sidRef.current)}/messages`, { body, headers: { "Idempotency-Key": uid() } });
      invRef.current = i; setInv(i); lastId.current = null; setStatus(["queued", "info"]); setTyping(true); follow(i);
    } catch (e) { dispatch({ type: "sys", text: e.message, tone: "bad" }); }
  }, [follow]);

  // Load history whenever the open conversation changes.
  React.useEffect(() => {
    // A session this view just created already has a clean slate (see start()).
    if (sid && created.current === sid) { created.current = null; return; }
    stop(); dispatch({ type: "reset" }); setStatus(null); setTyping(false); stick.current = true;
    if (!sid) return;
    let gone = false;
    api(`/v1/sessions/${encodeURIComponent(sid)}/events?limit=300`).then((events) => {
      if (gone) return;
      if (!events.length) dispatch({ type: "sys", text: "New conversation. Say what you need.", tone: "hello" });
      for (const ev of events) handleRef.current(ev, true);
      setTyping(false);
    }).catch((e) => toast.error(e.message));
    return () => { gone = true; ctrl.current?.abort(); };
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the newest message in view unless the reader scrolled up.
  React.useEffect(() => {
    const v = viewport.current; if (!v) return;
    if (stick.current) v.scrollTo({ top: v.scrollHeight, behavior: "smooth" });
  }, [chat.items, typing]);
  const onScroll = () => { const v = viewport.current; if (v) stick.current = v.scrollHeight - v.scrollTop - v.clientHeight < 140; };

  const start = (t) => {
    if (starting.current) return starting.current;
    starting.current = (async () => {
      try {
        const s = await api("/v1/sessions", { body: { spec_id: t } });
        stop(); dispatch({ type: "reset" }); setStatus(null); setTyping(false); stick.current = true;
        created.current = s.session_id; sidRef.current = s.session_id; setState({ chatTarget: t, sid: s.session_id });
        qc.setQueryData(["sessions"], (old) => [{ session_id: s.session_id, spec_id: s.spec_id, last_activity_at: new Date().toISOString() }, ...(old || [])]);
        return s.session_id;
      } catch (e) { toast.error(e.message); return null; } finally { starting.current = null; }
    })();
    return starting.current;
  };

  const send = async (t) => {
    t = (t ?? text).trim(); if (!t || invRef.current) return;
    setText(""); if (box.current) box.current.style.height = "auto";
    if (!sidRef.current) { const id = await start(target); if (!id) return; }
    dispatch({ type: "bubble", author: "user", who: "you", user: true, text: t });
    stick.current = true;
    { const cur_ = (qc.getQueryData(["sessions"]) || []).find((x) => x.session_id === sidRef.current);
      if (cur_ && !cur_.title) setTitle(sidRef.current, t.split("\n")[0].replace(/\s+/g, " ").slice(0, 60)); }
    await post({ text: t, stream_tokens: stream });
  };
  const setTitle = (id, title) => qc.setQueryData(["sessions"], (old) => (old || []).map((x) => (x.session_id === id ? { ...x, title } : x)));
  const rename = async (id, title) => {
    const prev = sessions.find((x) => x.session_id === id)?.title;
    setTitle(id, title);
    try { await api(`/v1/sessions/${encodeURIComponent(id)}`, { method: "PATCH", body: { title } }); }
    catch (e) { setTitle(id, prev); toast.error(e.message); }
  };
  const decide = async (id, ok) => { if (invRef.current) return; dispatch({ type: "decided", id, ok }); await post({ confirmations: [{ function_call_id: id, confirmed: ok }] }); };
  const cancel = async () => {
    if (!inv) return;
    try { await api(`/v1/sessions/${encodeURIComponent(sid)}/invocations/${encodeURIComponent(inv.invocation_id)}/cancel`, { method: "POST" }); setStatus(["stopping…", "warning"]); } catch (e) { toast.error(e.message); }
  };
  const promote = async () => {
    const set = await promptDialog({ title: "Save as eval case", description: "Drafts a golden case from this conversation's real trace. Review and tighten it before it gates anything.", label: "Evaluation set", defaultValue: `${demo?.tenant || "workspace"}-golden`, action: "Save case" });
    if (!set) return;
    try { await api(`/v1/evals/sets/${encodeURIComponent(set)}/promote`, { body: { session_id: sid } }); toast.success(`Saved as a draft case in ${set}`); qc.invalidateQueries({ queryKey: ["eval-sets"] }); } catch (e) { toast.error(e.message); }
  };

  const hasMsgs = chat.items.some((i) => i.kind === "msg");
  const prompts = demo?.prompts || [];
  const title = cur ? (cur.spec_id === ROUTER ? "Router" : nameOf(cur.spec_id)) : target === ROUTER ? "Router" : nameOf(target);

  return (
    <>
      <PageHeader title="Playground" description="Talk to the router or any single agent. Tool calls, approvals and routing appear inline; the stream resumes by itself after a dropped connection." />
      <Card className="flex h-[calc(100svh-15rem)] min-h-[560px] flex-row gap-0 overflow-hidden py-0">
        {/* conversations */}
        <aside className="hidden w-64 shrink-0 flex-col border-r md:flex">
          <div className="space-y-2 border-b p-3">
            <Select value={target} onValueChange={(v) => setState({ chatTarget: v, sid: null })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{targets.map((t) => <SelectItem key={t.id} value={t.id}>{t.kind === "router" ? "★ Router (all agents)" : `${t.name} · v${t.version}`}</SelectItem>)}</SelectContent>
            </Select>
            <Button className="w-full" onClick={() => start(target)}><MessageSquarePlus />New conversation</Button>
          </div>
          <div className="text-muted-foreground px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide uppercase">Recent</div>
          <ScrollArea className="min-h-0 flex-1"><div className="space-y-0.5 p-2">
            {sessions.length ? sessions.map((s) => {
              const agent = s.spec_id === ROUTER ? "Router" : nameOf(s.spec_id);
              return <ConvItem key={s.session_id} s={s} on={s.session_id === sid} agent={agent} onOpen={() => setState({ sid: s.session_id })} onRename={(t) => rename(s.session_id, t)} />;
            }) : <div className="text-muted-foreground p-3 text-xs">No conversations yet.</div>}
          </div></ScrollArea>
        </aside>

        {/* chat */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-14 items-center gap-2 border-b px-4">
            <div className="bg-brand/12 text-brand grid size-7 place-items-center rounded-md">{target === ROUTER ? <Waypoints className="size-4" /> : <Bot className="size-4" />}</div>
            <span className="truncate font-medium">{sid ? (cur?.title || title) : "New conversation"}</span>
            {sid && cur?.title && <span className="text-muted-foreground hidden truncate text-xs sm:inline">· {title}</span>}
            <AnimatePresence>{status && (
              <motion.span initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}>
                <Badge variant={status[1]}>{status[1] === "info" && <Loader2 className="animate-spin" />}{status[0]}</Badge>
              </motion.span>)}</AnimatePresence>
            <div className="ml-auto flex items-center gap-1.5">
              {inv && <Button size="sm" variant="outline" className="text-destructive" onClick={cancel}><Square className="fill-current" />Stop</Button>}
              {sid && <Tooltip><TooltipTrigger asChild><Button size="sm" variant="ghost" onClick={promote}><FlaskConical />Save as eval case</Button></TooltipTrigger><TooltipContent>Turn this conversation into a golden test case</TooltipContent></Tooltip>}
            </div>
          </div>

          <ScrollArea className="min-h-0 flex-1" viewportRef={viewport} onScrollCapture={onScroll}>
            <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
              {!hasMsgs && !chat.items.length && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease }} className="flex flex-col items-center py-10 text-center">
                  <div className="relative mb-4"><div className="bg-brand/20 absolute inset-0 animate-pulse rounded-2xl blur-xl" />
                    <div className="bg-foreground text-background relative grid size-14 place-items-center rounded-2xl shadow-lg"><Sparkles className="size-6" /></div></div>
                  <h2 className="text-lg font-semibold">Ask the {target === ROUTER ? "supervisor" : title} anything</h2>
                  <p className="text-muted-foreground mt-1 max-w-md text-sm">{prompts.length ? "It routes to the right agent, which calls several APIs and your documents at once. Try one of these:" : "Pick an agent and start a conversation. Runbooks work without a live model."}</p>
                  {prompts.length > 0 && (
                    <div className="mt-6 grid w-full max-w-2xl gap-2 sm:grid-cols-2">
                      {prompts.map(([label, p], i) => (
                        <motion.button key={label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.05, ease }} whileHover={{ y: -2 }}
                          onClick={() => send(p)} className="bg-card hover:border-brand/40 group rounded-xl border p-3 text-left shadow-xs transition-colors hover:shadow-sm">
                          <div className="flex items-center gap-1.5 text-sm font-medium">{label}<ArrowUp className="text-brand ml-auto size-3.5 rotate-45 opacity-0 transition-opacity group-hover:opacity-100" /></div>
                          <div className="text-muted-foreground mt-1 line-clamp-2 text-xs">{p}</div>
                        </motion.button>))}
                    </div>)}
                </motion.div>
              )}
              {chat.items.map((it) => it.kind === "msg" ? <Message key={it.id} it={it} />
                : it.kind === "tool" ? <ToolCall key={it.id} it={it} />
                : it.kind === "confirm" ? <Confirm key={it.id} it={it} disabled={!!inv} onDecide={decide} />
                : <motion.div key={it.id} {...pop} className="flex justify-center">
                    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs", it.tone === "bad" ? "bg-destructive/10 text-destructive" : it.tone === "route" ? "bg-brand/10 text-brand" : "bg-muted text-muted-foreground")}>
                      {it.tone === "route" ? <Waypoints className="size-3" /> : it.tone === "bad" ? <CircleAlert className="size-3" /> : null}{it.text}</span>
                  </motion.div>)}
              <AnimatePresence>{typing && <Typing key="typing" />}</AnimatePresence>
            </div>
          </ScrollArea>

          {hasMsgs && prompts.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto border-t px-4 py-2">{prompts.map(([label, p]) => (
              <Button key={label} size="xs" variant="outline" className="rounded-full" disabled={!!inv} title={p} onClick={() => send(p)}>{label}</Button>))}</div>
          )}
          <form className="border-t p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <div className="bg-background focus-within:ring-ring/40 focus-within:border-ring mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border p-2 shadow-xs transition-shadow focus-within:ring-[3px]">
              <textarea ref={box} rows={1} value={text} placeholder={sid ? "Message…" : "Start typing to open a new conversation with the selected agent"}
                onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(180, e.target.scrollHeight) + "px"; }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
                className="placeholder:text-muted-foreground max-h-44 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none" />
              <Label className="text-muted-foreground mb-2 hidden shrink-0 text-[11px] font-normal sm:flex"><Switch checked={stream} onCheckedChange={setStream} />stream</Label>
              <motion.div whileTap={{ scale: 0.9 }}><Button type="submit" size="icon-sm" className="rounded-xl" disabled={!text.trim() || !!inv} aria-label="Send">{inv ? <Loader2 className="animate-spin" /> : <ArrowUp />}</Button></motion.div>
            </div>
          </form>
        </section>

        {topo && <Trace topo={topo} target={target} trace={chat.trace} />}
      </Card>
    </>
  );
}
