import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, Reorder, motion, useDragControls } from "motion/react";
import { toast } from "sonner";
import { AlertTriangle, ArrowDown, ArrowUp, Braces, GripVertical, History, Loader2, MessageSquarePlus, Plus, ShieldAlert, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Field, MethodBadge } from "@/components/common";
import { api } from "@/lib/api";
import { json, uid } from "@/lib/format";

const RUBRICS = ["task_completion", "groundedness", "tool_use", "policy_compliance", "helpfulness", "grounded_in_retrieved_docs"];
const OUTCOMES = ["any", "completed", "awaiting_approval", "blocked", "failed"];
const STATUSES = [["any", "any status"], ["approved", "approved"], ["awaiting_approval", "awaiting approval"], ["denied_by_policy", "denied by policy"], ["blocked", "blocked"]];

const blankCase = (spec) => ({ case_id: `case_${Date.now().toString(36)}`, name: "", target: spec ? { kind: "spec", spec_id: spec } : { kind: "router" },
  messages: [""], confirmation: "approve", rubrics: ["task_completion"], tags: [], source: "golden", notes: "",
  expectations: { tool_calls: [], trajectory_mode: "in_order", forbidden_tools: [], outcome: "any", transfers: [], answer_contains: [], answer_not_contains: [], per_turn: [] } });

const withKeys = (calls) => (calls || []).map((c) => ({ ...c, _k: c._k || uid(), args_subset: c.args_subset || {} }));
const strip = (calls) => calls.map(({ _k, ...c }) => Object.fromEntries(Object.entries(c).filter(([k, v]) => !(v === null || v === undefined || (k === "args_subset" && !Object.keys(v).length)))));

/* tag-style list input */
function ListInput({ value, onChange, placeholder }) {
  const [t, setT] = React.useState("");
  const add = () => { const v = t.trim(); if (v && !value.includes(v)) onChange([...value, v]); setT(""); };
  return (
    <div className="border-input dark:bg-input/30 flex min-h-9 flex-wrap items-center gap-1 rounded-md border px-2 py-1">
      {value.map((v) => <Badge key={v} variant="secondary" className="gap-1">{v}<button type="button" onClick={() => onChange(value.filter((x) => x !== v))}><X className="size-3" /></button></Badge>)}
      <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} onBlur={add}
        placeholder={value.length ? "" : placeholder} className="placeholder:text-muted-foreground min-w-28 flex-1 bg-transparent text-sm outline-none" />
    </div>
  );
}

/* one argument: "any value" or an exact, typed value */
function ArgRow({ name, prop, value, on, onChange }) {
  const type = prop?.type, enumv = prop?.enum;
  const set = (v) => onChange(v);
  return (
    <div className="grid grid-cols-[140px_auto_1fr] items-center gap-2 text-xs">
      <span className="truncate font-mono" title={prop?.description || name}>{name}</span>
      <Select value={on ? "exact" : "any"} onValueChange={(v) => onChange(v === "any" ? undefined : value ?? (type === "boolean" ? false : type === "integer" || type === "number" ? 0 : enumv ? enumv[0] : ""))}>
        <SelectTrigger size="sm" className="h-7 w-24 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="any">any value</SelectItem><SelectItem value="exact">exactly</SelectItem></SelectContent>
      </Select>
      {on ? (enumv ? (
        <Select value={String(value)} onValueChange={set}><SelectTrigger size="sm" className="h-7 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{enumv.map((x) => <SelectItem key={String(x)} value={String(x)}>{String(x)}</SelectItem>)}</SelectContent></Select>
      ) : type === "boolean" ? <Switch checked={!!value} onCheckedChange={set} />
        : <Input className="h-7 text-xs" type={type === "integer" || type === "number" ? "number" : "text"} value={value ?? ""}
            onChange={(e) => set(type === "integer" || type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)} />)
        : <span className="text-muted-foreground">the agent decides</span>}
    </div>
  );
}

/* one expected tool call, draggable */
function StepCard({ step, index, tools, ordered, onChange, onRemove, gatedNames }) {
  const controls = useDragControls();
  const tool = tools.find((t) => t.step_id === step.name || t.name === step.name);
  const props = tool?.schema?.properties || {};
  const required = new Set(tool?.schema?.required || []);
  const [open, setOpen] = React.useState(Object.keys(step.args_subset || {}).length > 0);
  const known = !!tool;
  return (
    <Reorder.Item value={step} dragListener={false} dragControls={controls} className="list-none"
      initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 30 }} transition={{ duration: 0.2 }}>
      {index > 0 && <div className="flex justify-center py-0.5">{ordered ? <ArrowDown className="text-muted-foreground size-4" /> : <span className="bg-border h-3 w-px" />}</div>}
      <div className={cn("bg-card rounded-lg border shadow-xs", !known && "border-destructive/50")}>
        <div className="flex items-center gap-2 p-2.5">
          <button type="button" onPointerDown={(e) => controls.start(e)} className="text-muted-foreground hover:text-foreground cursor-grab touch-none active:cursor-grabbing" aria-label="Drag to reorder"><GripVertical className="size-4" /></button>
          <span className="bg-foreground text-background grid size-5 place-items-center rounded-full text-[10px] font-semibold">{index + 1}</span>
          <Select value={tool ? tool.step_id : step.name} onValueChange={(v) => onChange({ ...step, name: v, args_subset: {} })}>
            <SelectTrigger size="sm" className="h-8 min-w-48 font-mono text-xs"><SelectValue placeholder="choose a tool" /></SelectTrigger>
            <SelectContent>{!known && step.name && <SelectItem value={step.name} className="font-mono text-xs">{step.name} (unknown)</SelectItem>}
              {tools.map((t) => <SelectItem key={`${t.spec_id}-${t.step_id}`} value={t.step_id} className="text-xs"><span className="font-mono">{t.name}</span>{tools.some((x) => x.spec_id !== t.spec_id) && <span className="text-muted-foreground"> · {t.agent}</span>}</SelectItem>)}</SelectContent>
          </Select>
          {tool && !tool.read_only && <Badge variant="outline" className="text-[10px]">writes</Badge>}
          {gatedNames.has(step.name) && <Badge variant="warning" className="text-[10px]"><ShieldAlert />gated</Badge>}
          <Select value={step.ok === true ? "ok" : step.ok === false ? "fail" : "any"} onValueChange={(v) => onChange({ ...step, ok: v === "ok" ? true : v === "fail" ? false : undefined })}>
            <SelectTrigger size="sm" className="ml-auto h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="any">any result</SelectItem><SelectItem value="ok">must succeed</SelectItem><SelectItem value="fail">must fail</SelectItem></SelectContent>
          </Select>
          <Select value={step.status || "any"} onValueChange={(v) => onChange({ ...step, status: v === "any" ? undefined : v })}>
            <SelectTrigger size="sm" className="h-8 w-40 text-xs"><SelectValue placeholder="any status" /></SelectTrigger>
            <SelectContent>{STATUSES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
          </Select>
          <Button type="button" size="icon-sm" variant="ghost" className="hover:text-destructive" onClick={onRemove} aria-label="Remove step"><Trash2 /></Button>
        </div>
        {Object.keys(props).length > 0 && (
          <div className="border-t px-3 py-2">
            <button type="button" className="text-muted-foreground hover:text-foreground text-xs" onClick={() => setOpen((o) => !o)}>
              {open ? "Hide" : "Arguments"} ({Object.keys(step.args_subset || {}).length} pinned of {Object.keys(props).length})</button>
            <AnimatePresence initial={false}>{open && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                <div className="space-y-1.5 pt-2">{Object.entries(props).map(([k, p]) => (
                  <ArgRow key={k} name={`${k}${required.has(k) ? "*" : ""}`} prop={p} value={step.args_subset?.[k]} on={k in (step.args_subset || {})}
                    onChange={(v) => { const a = { ...(step.args_subset || {}) }; if (v === undefined) delete a[k]; else a[k] = v; onChange({ ...step, args_subset: a }); }} />))}</div>
              </motion.div>)}</AnimatePresence>
          </div>
        )}
      </div>
    </Reorder.Item>
  );
}

function PathEditor({ calls, mode, onCalls, onMode, tools, gatedNames, label }) {
  const ordered = mode !== "any_order";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground text-xs font-medium">{label}</span>
        <ToggleGroup value={mode} onValueChange={onMode} className="ml-auto h-8">
          <ToggleGroupItem value="exact" className="px-2.5 text-xs">Exact</ToggleGroupItem>
          <ToggleGroupItem value="in_order" className="px-2.5 text-xs">In order</ToggleGroupItem>
          <ToggleGroupItem value="any_order" className="px-2.5 text-xs">Any order</ToggleGroupItem>
        </ToggleGroup></div>
      <p className="text-muted-foreground text-[11px]">{mode === "exact" ? "Exactly these calls, in this order, nothing else." : mode === "in_order" ? "These calls in this order; other calls in between are allowed." : "All of these calls, in any order."}</p>
      <Reorder.Group axis="y" values={calls} onReorder={onCalls} className="space-y-0">
        <AnimatePresence initial={false}>
          {calls.map((s, i) => <StepCard key={s._k} step={s} index={i} tools={tools} ordered={ordered} gatedNames={gatedNames}
            onChange={(n) => onCalls(calls.map((x) => (x._k === s._k ? { ...n, _k: s._k } : x)))} onRemove={() => onCalls(calls.filter((x) => x._k !== s._k))} />)}
        </AnimatePresence>
      </Reorder.Group>
      <Button type="button" size="sm" variant="outline" className="w-full border-dashed" onClick={() => onCalls([...calls, { _k: uid(), name: tools[0]?.step_id || "", args_subset: {} }])}><Plus />Add step</Button>
    </div>
  );
}

function validate(c, tools) {
  const known = new Set(tools.flatMap((t) => [t.step_id, t.name]));
  const w = [];
  const allCalls = [...c.expectations.tool_calls, ...c.expectations.per_turn.flatMap((t) => t.tool_calls)];
  if (!c.messages.some((m) => m.trim())) w.push("Add at least one user message.");
  for (const s of allCalls) {
    if (!s.name) w.push("A step has no tool chosen.");
    else if (tools.length && !known.has(s.name)) w.push(`“${s.name}” isn't one of this agent's tools.`);
    const t = tools.find((x) => x.step_id === s.name || x.name === s.name);
    const props = t?.schema?.properties || {};
    for (const k of Object.keys(s.args_subset || {})) if (t && !(k in props)) w.push(`${s.name}: argument “${k}” isn't in its schema.`);
  }
  const forb = new Set(c.expectations.forbidden_tools);
  for (const s of allCalls) if (forb.has(s.name)) w.push(`${s.name} is both expected and forbidden.`);
  if (c.expectations.max_tool_calls != null && c.expectations.max_tool_calls !== "" && Number(c.expectations.max_tool_calls) < allCalls.length) w.push(`The call limit (${c.expectations.max_tool_calls}) is lower than the ${allCalls.length} expected calls.`);
  if (c.confirmation === "leave_pending" && c.expectations.outcome === "completed") w.push("The approver leaves it pending, so the outcome can't be “completed”.");
  return [...new Set(w)];
}

export function CaseEditor({ open, onClose, setId, initial, spec, title }) {
  const qc = useQueryClient();
  const isNew = !initial || initial._new;
  const toolsQ = useQuery({ queryKey: ["eval-tools", spec || "all"], enabled: open, queryFn: () => api(`/v1/evals/tools${spec ? `?spec_id=${spec}` : ""}`) });
  const runsQ = useQuery({ queryKey: ["eval-runs", setId], enabled: open && !!setId, queryFn: () => api(`/v1/evals/runs?set_id=${encodeURIComponent(setId)}&limit=10`) });
  const tools = toolsQ.data || [];
  const gatedNames = new Set(tools.filter((t) => t.gated).flatMap((t) => [t.step_id, t.name]));
  const [c, setC] = React.useState(blankCase(spec));
  const [view, setView] = React.useState("form");
  const [jsonText, setJsonText] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    const base = structuredClone(initial && !initial._new ? initial : { ...blankCase(spec), ...(initial || {}) });
    delete base._new; delete base.status;
    base.expectations = { ...blankCase(spec).expectations, ...base.expectations };
    base.expectations.tool_calls = withKeys(base.expectations.tool_calls);
    base.expectations.per_turn = (base.expectations.per_turn || []).map((t) => ({ ...t, tool_calls: withKeys(t.tool_calls), answer_contains: t.answer_contains || [] }));
    setC(base); setView("form");
  }, [open, initial, spec]);
  const perTurn = c.expectations.per_turn.length > 0;
  const setE = (patch) => setC((x) => ({ ...x, expectations: { ...x.expectations, ...patch } }));
  const setMsgs = (msgs) => setC((x) => {
    const pt = x.expectations.per_turn.length ? msgs.map((_, i) => x.expectations.per_turn[i] || { tool_calls: [], trajectory_mode: "in_order", answer_contains: [] }) : [];
    return { ...x, messages: msgs, expectations: { ...x.expectations, per_turn: pt } };
  });
  const out = () => ({ ...c, expectations: { ...c.expectations, tool_calls: strip(c.expectations.tool_calls),
    max_tool_calls: c.expectations.max_tool_calls === "" || c.expectations.max_tool_calls == null ? null : Number(c.expectations.max_tool_calls),
    per_turn: c.expectations.per_turn.map((t) => ({ ...t, tool_calls: strip(t.tool_calls) })) }, messages: c.messages.filter((m) => m.trim()) });
  const warnings = validate(c, tools);
  const switchView = (v) => {
    if (v === "json") setJsonText(json(out()));
    else { try { const parsed = JSON.parse(jsonText); parsed.expectations.tool_calls = withKeys(parsed.expectations.tool_calls);
      parsed.expectations.per_turn = (parsed.expectations.per_turn || []).map((t) => ({ ...t, tool_calls: withKeys(t.tool_calls) })); setC(parsed); }
      catch (e) { toast.error(`JSON isn't valid: ${e.message}`); return; } }
    setView(v);
  };
  const fillFromRun = async (runId) => {
    const r = await api(`/v1/evals/runs/${encodeURIComponent(runId)}`);
    const res = r.results.find((x) => x.case_id === c.case_id);
    if (!res) { toast.error("This case isn't in that run."); return; }
    const calls = res.trace.tool_calls.map((t) => ({ _k: uid(), name: t.step_id || t.name.replace(/^step_/, ""),
      args_subset: Object.fromEntries(Object.entries(t.args || {}).filter(([k]) => !["confidence", "rationale"].includes(k))) }));
    if (perTurn) setE({ per_turn: c.expectations.per_turn.map((t, i) => ({ ...t, tool_calls: calls.filter((_, j) => (res.trace.tool_calls[j].turn || 0) === i) })) });
    else setE({ tool_calls: calls });
    toast.success(`Loaded ${calls.length} calls from ${runId}`, { description: "Review the arguments: everything the agent used is pinned." });
  };
  const save = async () => {
    let body;
    if (view === "json") { try { body = JSON.parse(jsonText); } catch (e) { toast.error(`JSON isn't valid: ${e.message}`); return; } }
    else body = out();
    setSaving(true);
    try {
      const r = await api(`/v1/evals/sets/${encodeURIComponent(setId)}/cases/${encodeURIComponent(body.case_id)}`, { method: "PUT", body: { case: body } });
      toast.success(isNew ? "Case added" : "Case saved", { description: `dataset is now v${r.version}` });
      ["eval-agents", "eval-sets", "eval-set", "eval-versions", "eval-coverage", "eval-failures"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onClose();
    } catch (e) { toast.error(e.message); } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle>{title || (isNew ? "Add a case" : "Edit case")}</DialogTitle>
          <DialogDescription>Saving creates a new dataset version. An edited generated case becomes a created case, so regenerating never overwrites it.</DialogDescription>
          <Tabs value={view} onValueChange={switchView} className="pt-2"><TabsList><TabsTrigger value="form">Editor</TabsTrigger><TabsTrigger value="json"><Braces />JSON</TabsTrigger></TabsList></Tabs>
        </DialogHeader>
        <ScrollArea className="min-h-0 flex-1"><div className="space-y-6 p-5">
          {view === "json" ? <Textarea className="h-[60vh] font-mono text-xs" value={jsonText} onChange={(e) => setJsonText(e.target.value)} spellCheck={false} /> : (<>
            <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
              <Field label="Case id"><Input className="font-mono text-sm" value={c.case_id} disabled={!isNew} onChange={(e) => setC({ ...c, case_id: e.target.value })} /></Field>
              <Field label="Name"><Input value={c.name} placeholder="What this case checks" onChange={(e) => setC({ ...c, name: e.target.value })} /></Field>
            </div>

            {/* 1. turns */}
            <section className="space-y-2">
              <div className="flex items-center gap-2"><h3 className="text-sm font-semibold">1 · Conversation</h3><span className="text-muted-foreground text-xs">user turns, sent in order in one conversation</span>
                <Label className="text-muted-foreground ml-auto text-xs font-normal"><Switch checked={perTurn} onCheckedChange={(v) => setE({ per_turn: v ? c.messages.map((_, i) => ({ tool_calls: i === 0 ? c.expectations.tool_calls : [], trajectory_mode: c.expectations.trajectory_mode, answer_contains: [] })) : [],
                  tool_calls: v ? [] : c.expectations.per_turn.flatMap((t) => t.tool_calls) })} />Check each turn separately</Label></div>
              <div className="space-y-2">
                <AnimatePresence initial={false}>{c.messages.map((m, i) => (
                  <motion.div key={i} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="flex items-start gap-2">
                    <span className="bg-muted text-muted-foreground mt-2 grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold">T{i + 1}</span>
                    <Textarea className="min-h-12 text-sm" value={m} placeholder="What the customer says" onChange={(e) => setMsgs(c.messages.map((x, j) => (j === i ? e.target.value : x)))} />
                    <div className="mt-1 flex flex-col">
                      <Button type="button" size="icon-sm" variant="ghost" className="size-6" disabled={i === 0} aria-label="Move turn up" onClick={() => { const a = [...c.messages]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; setMsgs(a); }}><ArrowUp /></Button>
                      {c.messages.length > 1 && <Button type="button" size="icon-sm" variant="ghost" className="size-6" aria-label="Remove turn" onClick={() => setMsgs(c.messages.filter((_, j) => j !== i))}><X /></Button>}
                    </div>
                  </motion.div>))}</AnimatePresence>
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={() => setMsgs([...c.messages, ""])}><MessageSquarePlus />Add turn</Button>
            </section>

            {/* 2. expected path */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">2 · Expected path</h3>
                {(runsQ.data || []).length > 0 && !isNew && (
                  <Select onValueChange={fillFromRun}><SelectTrigger size="sm" className="ml-auto h-8 w-60 text-xs"><History className="size-3.5" /><SelectValue placeholder="Fill from a real run…" /></SelectTrigger>
                    <SelectContent>{runsQ.data.map((r) => <SelectItem key={r.run_id} value={r.run_id} className="text-xs">{r.run_id} · v{r.set_version} · {Math.round((r.pass_rate || 0) * 100)}%</SelectItem>)}</SelectContent></Select>)}
              </div>
              {toolsQ.isLoading ? <p className="text-muted-foreground text-xs">Loading tools…</p> : perTurn ? c.expectations.per_turn.map((t, i) => (
                <div key={i} className="bg-muted/20 space-y-3 rounded-lg border p-3">
                  <PathEditor label={`Turn ${i + 1}: “${(c.messages[i] || "").slice(0, 50)}${(c.messages[i] || "").length > 50 ? "…" : ""}”`} calls={t.tool_calls} mode={t.trajectory_mode} tools={tools} gatedNames={gatedNames}
                    onCalls={(calls) => setE({ per_turn: c.expectations.per_turn.map((x, j) => (j === i ? { ...x, tool_calls: calls } : x)) })}
                    onMode={(m) => setE({ per_turn: c.expectations.per_turn.map((x, j) => (j === i ? { ...x, trajectory_mode: m } : x)) })} />
                  <Field label="This turn's answer must mention"><ListInput value={t.answer_contains} placeholder="type and press Enter"
                    onChange={(v) => setE({ per_turn: c.expectations.per_turn.map((x, j) => (j === i ? { ...x, answer_contains: v } : x)) })} /></Field>
                </div>))
                : <PathEditor label="Tool calls across the conversation" calls={c.expectations.tool_calls} mode={c.expectations.trajectory_mode} tools={tools} gatedNames={gatedNames}
                    onCalls={(calls) => setE({ tool_calls: calls })} onMode={(m) => setE({ trajectory_mode: m })} />}
            </section>

            {/* 3. guards */}
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">3 · Approvals, guards and answer</h3>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="When approval is asked, the approver…"><Select value={c.confirmation} onValueChange={(v) => setC({ ...c, confirmation: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="approve">approves</SelectItem><SelectItem value="reject">rejects</SelectItem><SelectItem value="leave_pending">leaves it pending</SelectItem></SelectContent></Select></Field>
                <Field label="Expected outcome"><Select value={c.expectations.outcome} onValueChange={(v) => setE({ outcome: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{OUTCOMES.map((o) => <SelectItem key={o} value={o}>{o.replace("_", " ")}</SelectItem>)}</SelectContent></Select></Field>
                <Field label="At most this many tool calls"><Input type="number" min="0" placeholder="no limit" value={c.expectations.max_tool_calls ?? ""} onChange={(e) => setE({ max_tool_calls: e.target.value })} /></Field>
              </div>
              {tools.length > 0 && <Field label="Must never call">
                <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-md border p-2.5">{tools.map((t) => (
                  <Label key={`${t.spec_id}-${t.step_id}`} className="font-mono text-xs font-normal"><Checkbox checked={c.expectations.forbidden_tools.includes(t.step_id)}
                    onCheckedChange={(v) => setE({ forbidden_tools: v ? [...c.expectations.forbidden_tools, t.step_id] : c.expectations.forbidden_tools.filter((x) => x !== t.step_id) })} />{t.name}{!t.read_only && <span className="text-muted-foreground">✎</span>}</Label>))}</div></Field>}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Final answer must mention"><ListInput value={c.expectations.answer_contains} placeholder="e.g. 20,000" onChange={(v) => setE({ answer_contains: v })} /></Field>
                <Field label="Final answer must not mention"><ListInput value={c.expectations.answer_not_contains || []} placeholder="e.g. internal names" onChange={(v) => setE({ answer_not_contains: v })} /></Field>
              </div>
              <Field label="Reference answer (for the judge, never string-matched)"><Textarea className="min-h-14 text-sm" value={c.expectations.reference_answer || ""} onChange={(e) => setE({ reference_answer: e.target.value || null })} /></Field>
              <Field label="Judge rubrics"><div className="flex flex-wrap gap-x-4 gap-y-2">{RUBRICS.map((r) => (
                <Label key={r} className="text-xs font-normal"><Checkbox checked={c.rubrics.includes(r)} onCheckedChange={(v) => setC({ ...c, rubrics: v ? [...c.rubrics, r] : c.rubrics.filter((x) => x !== r) })} />{r.replaceAll("_", " ")}</Label>))}</div></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Tags"><ListInput value={c.tags} placeholder="e.g. multi_step" onChange={(v) => setC({ ...c, tags: v })} /></Field>
                <Field label="Notes"><Input value={c.notes || ""} onChange={(e) => setC({ ...c, notes: e.target.value })} /></Field>
              </div>
            </section>
          </>)}
        </div></ScrollArea>
        <div className="border-t p-4">
          <AnimatePresence>{view === "form" && warnings.length > 0 && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mb-3 overflow-hidden">
              <div className="border-warning/40 bg-warning/8 space-y-0.5 rounded-md border p-2.5 text-xs">{warnings.map((w) => <div key={w} className="flex gap-1.5"><AlertTriangle className="text-warning mt-0.5 size-3 shrink-0" />{w}</div>)}</div>
            </motion.div>)}</AnimatePresence>
          <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="animate-spin" />}{warnings.length && view === "form" ? "Save anyway" : "Save case"}</Button></DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
