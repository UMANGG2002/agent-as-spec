import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Bot, Check, ChevronsUpDown, ListChecks, Loader2, Plus, Replace, RotateCcw, Rocket, ShieldAlert, Sparkles, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState, Field, Loaded, MethodBadge, PageHeader, ease } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { CALLBACK_PRESETS, builderPayload, newBuilder, skeleton, stepFromTool, stepIds } from "@/lib/builder";
import { json, uid } from "@/lib/format";
import { go } from "@/lib/router";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

const OPS = ["gt", "gte", "lt", "lte", "eq", "ne", "contains", "in", "exists"];

function ToolPicker({ catalog, onPick, trigger }) {
  const [open, setOpen] = React.useState(false);
  const caps = [...new Set(catalog.map((t) => t.capability))];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger || <Button variant="outline" className="text-muted-foreground w-full justify-between border-dashed font-normal"><span className="flex items-center gap-2"><Plus />Add a tool…</span><ChevronsUpDown className="opacity-50" /></Button>}
      </PopoverTrigger>
      <PopoverContent className="w-[min(640px,calc(100vw-2rem))] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search tools by name, description or system…" />
          <CommandList className="max-h-80">
            <CommandEmpty>No tool found.</CommandEmpty>
            {caps.map((c) => (
              <CommandGroup key={c} heading={c}>
                {catalog.filter((t) => t.capability === c).map((t) => (
                  <CommandItem key={`${t.capability_id}|${t.tool}`} value={`${c} ${t.tool} ${t.description}`} onSelect={() => { onPick(t); setOpen(false); }}>
                    <MethodBadge method={t.method} /><span className="font-mono text-xs font-medium">{t.tool}</span>
                    <span className="text-muted-foreground truncate text-xs">{t.description}</span>
                  </CommandItem>))}
              </CommandGroup>))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Suggestions({ plan, catalog, current, onApply, onClose }) {
  const key = (s) => `${s.capability_id}|${s.tool_name}`;
  const have = new Set(current.map((s) => `${s.capability_id}|${s.tool}`));
  const [on, setOn] = React.useState(() => new Set(plan.steps.map(key)));
  const toolOf = (s) => catalog.find((t) => t.capability_id === s.capability_id && t.tool === s.tool_name);
  const chosen = plan.steps.filter((s) => on.has(key(s)));
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease }} className="overflow-hidden">
      <div className="border-brand/30 bg-brand/5 space-y-3 rounded-lg border p-3">
        <div className="flex items-center gap-2 text-sm font-medium"><Sparkles className="text-brand size-4" />Planner found {plan.steps.length} tool{plan.steps.length === 1 ? "" : "s"} for this goal
          <span className="text-muted-foreground font-normal">· untick any you don't want</span></div>
        <div className="space-y-1.5">{plan.steps.map((s, i) => {
          const t = toolOf(s), k = key(s), dup = have.has(k);
          return (
            <motion.label key={k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }}
              className="bg-background hover:bg-muted/40 flex cursor-pointer items-start gap-3 rounded-md border p-2.5">
              <Checkbox className="mt-0.5" checked={on.has(k)} onCheckedChange={(v) => setOn((x) => { const n = new Set(x); v ? n.add(k) : n.delete(k); return n; })} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">{t?.method && <MethodBadge method={t.method} />}<span className="font-mono text-sm font-medium">{s.tool_name}</span>
                  <span className="text-muted-foreground text-xs">{t?.capability}</span>{dup && <Badge variant="secondary">already added</Badge>}</div>
                <div className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{t?.description || s.instruction}</div>
                {s.rationale && <div className="text-brand mt-1 text-[11px]">Why: {s.rationale}</div>}
              </div>
            </motion.label>);
        })}</div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!chosen.length} onClick={() => onApply(chosen, "replace")}>Use these {chosen.length}</Button>
          <Button size="sm" variant="outline" disabled={!chosen.length || !current.length} onClick={() => onApply(chosen, "add")}><Plus />Add to current steps</Button>
          <Button size="sm" variant="ghost" onClick={onClose}>Dismiss</Button>
        </div>
      </div>
    </motion.div>
  );
}

function SectionCard({ n, title, description, action, children }) {
  return (
    <Card className="gap-5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2.5"><span className="bg-brand/12 text-brand grid size-6 place-items-center rounded-full text-xs font-semibold">{n}</span>{title}</CardTitle>
        {description && <CardDescription className="pl-8.5">{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

export default function Builder() {
  const { who } = useSession();
  const qc = useQueryClient();
  const stored = useStore((s) => s.builder);
  const b = stored || newBuilder();
  const upd = (patch) => setState((s) => ({ builder: { ...(s.builder || newBuilder()), ...(typeof patch === "function" ? patch(s.builder || newBuilder()) : patch) } }));
  const updStep = (i, patch) => upd((x) => ({ steps: x.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const updRule = (i, patch) => upd((x) => ({ rules: x.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  const catalogQ = useQuery({ queryKey: ["catalog"], queryFn: () => api("/v1/console/catalog") });
  const optsQ = useQuery({ queryKey: ["runtime-options"], queryFn: () => api("/agent-specs/runtime-options"), staleTime: Infinity });
  const max = who.max_tools_per_agent, ids = stepIds(b.steps);
  const gates = b.steps.filter((s) => s.approval).length + b.rules.length;
  const ready = b.steps.length && b.name.trim() && b.goal.trim();

  const [suggested, setSuggested] = React.useState(null);
  const [draft, drafting] = useAction(async () => {
    if (!b.goal.trim()) throw new Error("Write the goal first.");
    const plan = await api("/plans", { body: { intent: b.goal } });
    const steps = plan.steps.filter((s) => s.kind === "tool_call" && s.tool_name);
    if (!steps.length) { toast("The planner found no matching tools. Add them by hand."); return; }
    setSuggested({ ...plan, steps });
  });
  const applySuggested = (chosen, how) => {
    const made = chosen.map((s) => ({ key: uid(), capability_id: s.capability_id, tool: s.tool_name, mode: "model", args: "{}",
      instruction: s.instruction, approval: false, rationale: s.rationale }));
    upd((x) => {
      if (how === "replace") return { steps: made };
      const have = new Set(x.steps.map((st) => `${st.capability_id}|${st.tool}`));
      return { steps: [...x.steps, ...made.filter((m) => !have.has(`${m.capability_id}|${m.tool}`))] };
    });
    setSuggested(null);
    toast.success(how === "replace" ? `Using ${made.length} planner-picked tools` : "Added the planner's picks", { description: "Edit, reorder or remove any of them below." });
  };
  const [approve, approving] = useAction(async () => {
    const spec = await api("/agent-specs/approve", { body: builderPayload(b) });
    toast.success(`${spec.name} v${spec.version} approved and live`);
    setState({ builder: null }); qc.invalidateQueries(); go("agents");
  });

  return (
    <div className="pb-24">
      <PageHeader eyebrow={b.from ? "New version" : "Agent builder"} title={b.from ? `New version of ${b.from}` : "Compose an agent"}
        description="Assistant steps let the model fill arguments from the conversation within the API's schema; runbook steps run exactly the arguments you approve."
        actions={<Button variant="outline" size="sm" onClick={() => setState({ builder: newBuilder() })}><RotateCcw />Start over</Button>} />
      <Loaded q={catalogQ}>{(catalog) => {
        const toolOf = (s) => catalog.find((t) => t.capability_id === s.capability_id && t.tool === s.tool);
        const patterns = Object.entries(optsQ.data?.patterns || { single: "one agent" });
        return (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-4">
              <SectionCard n={1} title="Purpose" description="The goal is also what the router reads to pick this agent.">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Agent name"><Input value={b.name} placeholder="Order desk" readOnly={!!b.from} onChange={(e) => upd({ name: e.target.value })} /></Field>
                  <Field label="Execution pattern">
                    <Select value={b.pattern} onValueChange={(v) => upd({ pattern: v })}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{patterns.map(([p, d]) => <SelectItem key={p} value={p}><span className="font-medium">{p}</span><span className="text-muted-foreground"> — {d}</span></SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                </div>
                <Field label="Goal"><Textarea className="min-h-20" value={b.goal} placeholder="Answer where-is-my-order questions and cancel orders that have not shipped." onChange={(e) => upd({ goal: e.target.value })} /></Field>
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="secondary" size="sm" onClick={draft} disabled={drafting}>{drafting ? <Loader2 className="animate-spin" /> : <Sparkles />}{drafting ? "Discovering tools…" : "Let the planner pick tools"}</Button>
                  <span className="text-muted-foreground text-xs">The planner searches every connected tool and picks the ones this goal needs. You review, then add, swap or remove.</span>
                </div>
                <AnimatePresence>{suggested && <Suggestions key={suggested.plan_id} plan={suggested} catalog={catalog} current={b.steps} onApply={applySuggested} onClose={() => setSuggested(null)} />}</AnimatePresence>
              </SectionCard>

              <SectionCard n={2} title="Tools" description={`Each agent holds at most ${max} tools.`}
                action={<div className="flex items-center gap-3">
                  <Label className="text-muted-foreground text-xs font-normal"><Switch checked={b.sequential} onCheckedChange={(v) => upd({ sequential: v })} />Run in order</Label>
                  <Badge variant={b.steps.length > max ? "destructive" : "brand"} className="tabular-nums">{b.steps.length} / {max}</Badge></div>}>
                <LayoutGroup>
                  <AnimatePresence initial={false}>
                    {b.steps.map((s, i) => {
                      const t = toolOf(s);
                      return (
                        <motion.div key={s.key || `${s.tool}-${i}`} layout initial={{ opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }} transition={{ type: "spring", bounce: 0.15, duration: 0.45 }}
                          className="bg-muted/30 relative overflow-hidden rounded-lg border">
                          {b.sequential && i > 0 && <div className="bg-border absolute -top-4 left-7 h-4 w-px" />}
                          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
                            <span className="bg-foreground text-background grid size-6 place-items-center rounded-full text-xs font-semibold tabular-nums">{i + 1}</span>
                            {t?.method && <MethodBadge method={t.method} />}
                            <span className="font-mono text-sm font-medium">{s.tool}</span>
                            <span className="text-muted-foreground text-xs">{t ? t.capability : s.capability_id}</span>
                            {s.rationale && <Badge variant="brand" className="max-w-56 truncate" title={s.rationale}><Sparkles />planner pick</Badge>}
                            <div className="ml-auto flex items-center gap-1">
                              <ToolPicker catalog={catalog} trigger={<Button variant="ghost" size="xs"><Replace />Change tool</Button>}
                                onPick={(nt) => updStep(i, { capability_id: nt.capability_id, tool: nt.tool, instruction: nt.description || nt.tool, rationale: "",
                                  args: s.mode === "fixed" ? json(skeleton(nt.input_schema)) : "{}" })} />
                              <ToggleGroup value={s.mode} className="h-8" onValueChange={(v) => updStep(i, { mode: v, args: v === "fixed" && (s.args || "{}").trim() === "{}" && t ? json(skeleton(t.input_schema)) : s.args })}>
                                <ToggleGroupItem value="model" className="px-2.5 text-xs"><Bot />Assistant</ToggleGroupItem>
                                <ToggleGroupItem value="fixed" className="px-2.5 text-xs"><ListChecks />Runbook</ToggleGroupItem>
                              </ToggleGroup>
                              <Button variant="ghost" size="icon-sm" disabled={i === 0} aria-label="Move up" onClick={() => upd((x) => { const st = [...x.steps]; [st[i - 1], st[i]] = [st[i], st[i - 1]]; return { steps: st }; })}><ArrowUp /></Button>
                              <Button variant="ghost" size="icon-sm" disabled={i === b.steps.length - 1} aria-label="Move down" onClick={() => upd((x) => { const st = [...x.steps]; [st[i + 1], st[i]] = [st[i], st[i + 1]]; return { steps: st }; })}><ArrowDown /></Button>
                              <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-destructive" aria-label="Remove" onClick={() => upd((x) => ({ steps: x.steps.filter((_, j) => j !== i) }))}><Trash2 /></Button>
                            </div>
                          </div>
                          <div className="grid gap-3 p-3 md:grid-cols-2">
                            <Field label="Instruction for this step"><Textarea className="bg-background min-h-16 text-sm" value={s.instruction} onChange={(e) => updStep(i, { instruction: e.target.value })} /></Field>
                            <Field label={s.mode === "fixed" ? "Arguments (exactly these)" : "Pinned arguments (optional, override the model)"}><Textarea className="bg-background min-h-16 font-mono text-xs" value={s.args} onChange={(e) => updStep(i, { args: e.target.value })} /></Field>
                            <Label className="text-muted-foreground text-xs font-normal md:col-span-2"><Checkbox checked={s.approval} onCheckedChange={(v) => updStep(i, { approval: !!v })} />Always require human approval before this step<span className="text-muted-foreground/70">(step id <code className="font-mono">{ids[i]}</code>)</span></Label>
                          </div>
                        </motion.div>);
                    })}
                  </AnimatePresence>
                </LayoutGroup>
                {!b.steps.length && <div className="rounded-lg border border-dashed"><EmptyState icon={Plus} title="No tools yet" description="Add tools here, or pick several in Discover and choose “Build agent”." /></div>}
                <ToolPicker catalog={catalog} onPick={(t) => upd((x) => ({ steps: [...x.steps, stepFromTool(t)] }))} />
              </SectionCard>

              <SectionCard n={3} title="Policy and approvals" description="Rules run before every call on the final arguments, including values the model chose. Most restrictive wins: deny, then approval, then allow."
                action={<Badge variant={gates ? "warning" : "secondary"}>{gates} gate{gates === 1 ? "" : "s"}</Badge>}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Who approves">
                    <Select value={b.channel} onValueChange={(v) => upd({ channel: v })}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="chat">The person in the conversation, or the inbox</SelectItem><SelectItem value="inbox">Only an approver in the inbox (separation of duties)</SelectItem></SelectContent>
                    </Select>
                  </Field>
                  <Field label="Pause when confidence is below"><Input type="number" min="0" max="1" step="0.05" placeholder="off" value={b.confidence} onChange={(e) => upd({ confidence: e.target.value })} /></Field>
                </div>
                <div className="space-y-2">
                  <AnimatePresence initial={false}>
                    {b.rules.map((r, i) => (
                      <motion.div key={r.key || i} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25, ease }} className="overflow-hidden">
                        <div className="bg-muted/30 flex flex-wrap items-center gap-2 rounded-lg border p-2">
                          <span className="text-muted-foreground px-1 text-xs">When</span>
                          <Select value={r.tool || ids[0]} onValueChange={(v) => updRule(i, { tool: v })}><SelectTrigger size="sm" className="w-40 font-mono text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>{ids.map((id) => <SelectItem key={id} value={id} className="font-mono text-xs">{id}</SelectItem>)}</SelectContent></Select>
                          <Input className="h-8 w-40 font-mono text-xs" placeholder="args.amount_inr" value={r.fact} onChange={(e) => updRule(i, { fact: e.target.value })} />
                          <Select value={r.op} onValueChange={(v) => updRule(i, { op: v })}><SelectTrigger size="sm" className="w-24 font-mono text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>{OPS.map((o) => <SelectItem key={o} value={o} className="font-mono text-xs">{o}</SelectItem>)}</SelectContent></Select>
                          <Input className="h-8 w-28" placeholder="2000" value={r.value} onChange={(e) => updRule(i, { value: e.target.value })} />
                          <Select value={r.effect} onValueChange={(v) => updRule(i, { effect: v })}><SelectTrigger size="sm" className="w-40 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent><SelectItem value="require_approval">require approval</SelectItem><SelectItem value="deny">deny</SelectItem></SelectContent></Select>
                          <Input className="h-8 min-w-40 flex-1" placeholder="Reason shown to the approver" value={r.reason} onChange={(e) => updRule(i, { reason: e.target.value })} />
                          <Button variant="ghost" size="icon-sm" aria-label="Remove rule" onClick={() => upd((x) => ({ rules: x.rules.filter((_, j) => j !== i) }))}><X /></Button>
                        </div>
                      </motion.div>))}
                  </AnimatePresence>
                  <Button variant="outline" size="sm" disabled={!b.steps.length} onClick={() => upd((x) => ({ rules: [...x.rules, { key: uid(), tool: ids[0], fact: "args.", op: "gt", value: "", effect: "require_approval", reason: "" }] }))}><ShieldAlert />Add rule</Button>
                </div>
              </SectionCard>

              <SectionCard n={4} title="Guardrails and runtime">
                <div className="space-y-3">{CALLBACK_PRESETS.map(([k, , , label]) => (
                  <Label key={k} className="font-normal"><Checkbox checked={b.callbacks[k]} onCheckedChange={(v) => upd((x) => ({ callbacks: { ...x.callbacks, [k]: !!v } }))} />{label}</Label>))}</div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Block these words in user input (comma separated)"><Input placeholder="wire transfer, password" value={b.keywords} onChange={(e) => upd({ keywords: e.target.value })} /></Field>
                  <Field label="Model calls per turn (safety cap)"><Input type="number" min="1" value={b.max_llm_calls} onChange={(e) => upd({ max_llm_calls: e.target.value })} /></Field>
                </div>
                <Field label="Notes for the agent's instruction (tone, edge cases)"><Textarea placeholder="Be brief. Never promise delivery dates the API did not return." value={b.notes} onChange={(e) => upd({ notes: e.target.value })} /></Field>
              </SectionCard>
            </div>

            <div className="space-y-4 xl:sticky xl:top-20 xl:self-start">
              <Card className="gap-4"><CardHeader><CardTitle>Summary</CardTitle></CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {[["Steps", b.steps.length], ["Assistant / runbook", `${b.steps.filter((s) => s.mode === "model").length} / ${b.steps.filter((s) => s.mode === "fixed").length}`], ["Approval gates", gates],
                    ["Guardrail callbacks", Object.values(b.callbacks).filter(Boolean).length + (b.keywords ? 1 : 0)]].map(([l, v]) => (
                    <div key={l} className="flex items-center justify-between"><span className="text-muted-foreground">{l}</span>
                      <motion.span key={String(v)} initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="font-semibold tabular-nums">{v}</motion.span></div>))}
                </CardContent></Card>
              <Card className="gap-4"><CardHeader><CardTitle>How it runs</CardTitle></CardHeader>
                <CardContent className="text-muted-foreground space-y-3 text-xs leading-relaxed">
                  <p><Badge variant="brand" className="mr-1">Assistant</Badge>The model sees the operation's schema and fills arguments from the conversation. Needs a live model.</p>
                  <p><Badge variant="secondary" className="mr-1">Runbook</Badge>Arguments are fixed at approval. Runs the same way every time, including on the scripted model.</p>
                  <p>Approving saves a new immutable version. Sessions keep the version they started on; you can roll back any time.</p>
                  <p>Split larger jobs into several agents: the router hands each request to the right one.</p>
                </CardContent></Card>
            </div>

            <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.2, duration: 0.4, ease }}
              className="bg-background/85 fixed right-4 bottom-4 left-4 z-30 flex items-center gap-3 rounded-xl border px-4 py-3 shadow-lg backdrop-blur-md lg:left-[276px] lg:right-6">
              <div className={cn("grid size-8 place-items-center rounded-lg", ready ? "bg-success/12 text-success" : "bg-muted text-muted-foreground")}>{ready ? <Check className="size-4" /> : <Bot className="size-4" />}</div>
              <div className="min-w-0"><div className="truncate text-sm font-semibold">{b.name || "Unnamed agent"}</div>
                <div className="text-muted-foreground truncate text-xs">{b.steps.length} tools · {b.pattern}{b.sequential ? " · in order" : ""} · {gates} gates</div></div>
              <Button className="ml-auto" disabled={!ready || approving} onClick={approve}>{approving ? <Loader2 className="animate-spin" /> : <Rocket />}Approve and publish</Button>
            </motion.div>
          </div>
        );
      }}</Loaded>
    </div>
  );
}
