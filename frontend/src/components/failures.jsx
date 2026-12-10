import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Check, CheckCircle2, ChevronRight, CircleSlash, Link2, Loader2, Pencil, RefreshCw, ShieldOff, Wand2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgentActions } from "@/components/agent-actions";
import { promptDialog } from "@/components/confirm";
import { Chip, EmptyState } from "@/components/common";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";

export const KIND = {
  missing_tool: ["Missing tool call", "The agent didn't call a tool the case expects."],
  wrong_args: ["Wrong arguments", "Right tool, but an argument differs from the pinned value."],
  wrong_order: ["Wrong order or extra calls", "Calls happened in a different order, or more/fewer than an exact path allows."],
  wrong_trajectory: ["Wrong trajectory", "The tool path doesn't match."],
  unexpected_tool: ["Called a forbidden tool", "The agent did something nobody asked for."],
  wrong_outcome: ["Wrong outcome", "Completed, paused or blocked differently than expected."],
  wrong_routing: ["Wrong routing", "The router handed the request to the wrong agent."],
  per_turn: ["Per-turn check failed", "A specific turn didn't call what it should or its answer missed a fact."],
  answer: ["Answer missing facts", "The final answer lacks (or contains) required text."],
  over_budget: ["Over budget", "Too many tool calls, tokens or too slow."],
  error: ["Run error", "The run crashed or timed out."],
  flaky: ["Flaky", "Failed first, passed on a retry."],
  other: ["Other", ""],
};

const norm = (n) => (n || "").replace(/^step_/, "");
/* Side-by-side expected vs actual, highlighting the first point where they diverge. */
function PathCompare({ expected, actual }) {
  const exp = (expected?.tool_calls || []).map((e) => ({ name: norm(e.name), args: e.args_subset || {} }));
  const act = actual.tool_calls.map((a) => ({ name: norm(a.step_id || a.name), args: a.args || {}, ok: a.ok, status: a.status, turn: a.turn }));
  const n = Math.max(exp.length, act.length);
  const firstDiff = Array.from({ length: n }).findIndex((_, i) => !exp[i] || !act[i] || exp[i].name !== act[i].name
    || Object.entries(exp[i].args).some(([k, v]) => act[i].args[k] !== v));
  const row = (x, i, side) => {
    if (!x) return <div className="text-muted-foreground rounded border border-dashed px-2 py-1 text-[11px]">—</div>;
    const diff = i === firstDiff;
    const pinned = side === "e" ? Object.entries(x.args) : [];
    return (
      <div className={cn("rounded border px-2 py-1 text-[11px]", diff ? (side === "e" ? "border-warning bg-warning/10" : "border-destructive bg-destructive/10") : "bg-card")}>
        <div className="flex items-center gap-1.5"><span className="font-mono font-medium">{x.name}</span>
          {side === "a" && x.ok === false && <Badge variant="destructive" className="h-4 text-[9px]">failed</Badge>}
          {side === "a" && x.status && x.status !== "approved" && <Badge variant="outline" className="h-4 text-[9px]">{x.status.replaceAll("_", " ")}</Badge>}
          {side === "a" && x.turn > 0 && <span className="text-muted-foreground ml-auto">T{x.turn + 1}</span>}</div>
        {pinned.length > 0 && <div className="text-muted-foreground mt-0.5 font-mono">{pinned.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(" ")}</div>}
        {side === "a" && diff && exp[i] && Object.keys(exp[i].args).length > 0 && <div className="text-destructive mt-0.5 font-mono">{Object.keys(exp[i].args).map((k) => `${k}=${JSON.stringify(x.args[k])}`).join(" ")}</div>}
      </div>
    );
  };
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
      <div className="text-muted-foreground text-[10px] font-medium uppercase">Expected ({expected?.trajectory_mode?.replace("_", " ") || "–"})</div>
      <div className="text-muted-foreground text-[10px] font-medium uppercase">What the agent did · {actual.outcome}</div>
      {Array.from({ length: Math.max(n, 1) }).map((_, i) => <React.Fragment key={i}>{row(exp[i], i, "e")}{row(act[i], i, "a")}</React.Fragment>)}
      {(expected?.per_turn || []).length > 0 && <div className="text-muted-foreground col-span-2 pt-1 text-[11px]">This case also has per-turn checks; see the problems list.</div>}
    </div>
  );
}

function FailureCard({ f, onEdit, onChanged, agentActions }) {
  const [rerun, setRerun] = React.useState(null);
  const [busy, setBusy] = React.useState(null);
  const act = async (key, fn) => { setBusy(key); try { await fn(); } catch (e) { toast.error(e.message); } finally { setBusy(null); } };
  const base = `/v1/evals/sets/${encodeURIComponent(f.set_id)}/cases/${encodeURIComponent(f.case_id)}`;
  const kind = KIND[f.failure_kind] || KIND.other;
  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.25 }}>
      <Card className={cn("gap-3 py-4", f.quarantined && "opacity-70")}>
        <CardContent className="space-y-3 px-4">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5"><span className="font-medium">{f.case_name}</span>
                {f.state === "flaky" ? <Badge variant="warning">flaky</Badge> : <Badge variant="destructive">{kind[0]}</Badge>}
                {f.quarantined && <Badge variant="secondary"><ShieldOff />quarantined</Badge>}
                {f.known_issue && <Badge variant="info"><Link2 />{f.known_issue}</Badge>}</div>
              <div className="text-muted-foreground mt-0.5 text-xs">{f.set_name} · v{f.set_version} · {f.run_id} · {ago(f.run_at)}{f.attempts > 1 ? ` · ${f.attempts} attempts` : ""}</div>
            </div>
          </div>
          {f.messages.length > 0 && <div className="space-y-1">{f.messages.map((m, i) => <div key={i} className="bg-muted/50 rounded-md px-2.5 py-1.5 text-xs"><span className="text-muted-foreground mr-1.5">T{i + 1}</span>{m}</div>)}</div>}
          <PathCompare expected={f.expected} actual={f.actual} />
          {f.problems.length > 0 && <ul className="text-destructive space-y-0.5 text-[11px]">{f.problems.map((p) => <li key={p}>• {p}</li>)}</ul>}
          {f.actual.final_text && <div className="text-muted-foreground line-clamp-3 text-xs"><span className="text-foreground font-medium">Answer: </span>{f.actual.final_text}</div>}
          <AnimatePresence>{rerun && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="overflow-hidden">
              <div className={cn("flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs", rerun.passed ? "border-success/40 bg-success/8" : "border-destructive/40 bg-destructive/8")}>
                {rerun.passed ? <CheckCircle2 className="text-success size-3.5" /> : <XCircle className="text-destructive size-3.5" />}
                Re-run {rerun.passed ? "passed: likely flaky, or already fixed." : `failed again: ${rerun.metrics.filter((m) => !m.passed).map((m) => m.detail).join("; ").slice(0, 160)}`}
                <span className="ml-auto flex flex-wrap gap-0.5">{rerun.actual.map((c, i) => <Chip key={i} className="h-5 text-[10px]">{c.name}</Chip>)}</span></div>
            </motion.div>)}</AnimatePresence>
          <div className="flex flex-wrap gap-1.5 border-t pt-3">
            <Button size="xs" variant="outline" disabled={!!busy} title="The agent was right: rewrite the expected path from what it did"
              onClick={() => act("accept", async () => { const r = await api(`${base}/accept-actual`, { body: { run_id: f.run_id } }); toast.success("Case updated from the agent's behaviour", { description: `dataset v${r.version}` }); onChanged(); })}>
              {busy === "accept" ? <Loader2 className="animate-spin" /> : <Check />}Accept agent's behaviour</Button>
            <Button size="xs" variant="outline" onClick={() => onEdit(f)}><Pencil />Edit case</Button>
            <Button size="xs" variant="outline" disabled={!!busy} onClick={() => act("rerun", async () => setRerun(await api(`${base}/run`, { body: { model: "live" } }).catch(() => api(`${base}/run`, { body: { model: "scripted" } }))))}>
              {busy === "rerun" ? <Loader2 className="animate-spin" /> : <RefreshCw />}Re-run this case</Button>
            {f.spec_id && <Button size="xs" variant="outline" onClick={() => agentActions.edit(f.spec_id)}><Wand2 />Fix the agent</Button>}
            <Button size="xs" variant="ghost" className="ml-auto" disabled={!!busy} onClick={() => act("q", async () => {
              const reason = f.quarantined ? "" : await promptDialog({ title: "Quarantine this case", description: "It keeps running and stays visible, but doesn't count towards the pass rate or the regression gate.", label: "Reason", action: "Quarantine" });
              if (!f.quarantined && !reason) return;
              await api(`${base}/triage`, { body: { quarantined: !f.quarantined, quarantine_reason: reason || "" } }); toast.success(f.quarantined ? "Released from quarantine" : "Quarantined"); onChanged();
            })}><CircleSlash />{f.quarantined ? "Release" : "Quarantine"}</Button>
            <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => act("k", async () => {
              const t = await promptDialog({ title: "Mark as known issue", description: "Link the failure to a ticket so it isn't investigated again every run.", label: "Ticket or note", defaultValue: f.known_issue, action: "Save" });
              if (t === null) return;
              await api(`${base}/triage`, { body: { known_issue: t } }); toast.success("Saved"); onChanged();
            })}><Link2 />Known issue</Button>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

export function FailuresPanel({ setId, onEdit }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["eval-failures"], queryFn: () => api("/v1/evals/failures") });
  const agentActions = useAgentActions();
  const [kind, setKind] = React.useState("all");
  const changed = () => ["eval-failures", "eval-set", "eval-versions", "eval-sets", "eval-agents", "eval-coverage"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  if (!q.data) return <Skeleton className="h-60 rounded-xl" />;
  const all = q.data.filter((f) => !setId || f.set_id === setId);
  if (!all.length) return <Card><EmptyState icon={CheckCircle2} title="No failing cases" description="The latest run of each dataset passed. Failures and flaky cases from future runs land here." /></Card>;
  const groups = Object.entries(all.reduce((a, f) => ({ ...a, [f.failure_kind]: [...(a[f.failure_kind] || []), f] }), {})).sort((a, b) => b[1].length - a[1].length);
  const shown = all.filter((f) => kind === "all" || f.failure_kind === kind);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant={kind === "all" ? "default" : "outline"} onClick={() => setKind("all")}>All ({all.length})</Button>
        {groups.map(([k, v]) => (
          <Button key={k} size="xs" variant={kind === k ? "default" : "outline"} title={(KIND[k] || KIND.other)[1]} onClick={() => setKind(k)}>{(KIND[k] || [k])[0]} ({v.length})</Button>))}
      </div>
      {kind !== "all" && KIND[kind]?.[1] && <p className="text-muted-foreground flex items-center gap-1 text-xs"><ChevronRight className="size-3" />{KIND[kind][1]}</p>}
      <motion.div layout className="grid gap-3 2xl:grid-cols-2">
        <AnimatePresence mode="popLayout">{shown.map((f) => <FailureCard key={`${f.set_id}/${f.case_id}`} f={f} onEdit={onEdit} onChanged={changed} agentActions={agentActions} />)}</AnimatePresence>
      </motion.div>
      {agentActions.dialog}
    </div>
  );
}
