import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, BookOpen, Bot, Check, CheckCircle2, ChevronRight, Database, Download, Eye, FilePlus2, FlaskConical, GitCompare, History,
  Loader2, Pencil, Pin, PinOff, Play, RotateCcw, ShieldCheck, Sparkles, Trash2, Upload, Wrench, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { confirmDialog } from "@/components/confirm";
import { CaseEditor } from "@/components/case-editor";
import { FailuresPanel } from "@/components/failures";
import { FileDrop } from "@/components/file-drop";
import { Chip, EmptyState, Field, Meter, PageHeader, ease } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { ago, json, pct, when } from "@/lib/format";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

const SOURCE = { synthetic: ["generated", "secondary"], golden: ["created", "brand"], promoted: ["from a conversation", "info"], online: ["live traffic", "warning"] };
const CATS = ["scenario", "single_tool", "multi_step", "policy", "knowledge", "out_of_scope", "security"];
const CAT_LABEL = { scenario: "Your scenarios", single_tool: "Single tool", multi_step: "Multi-step", policy: "Policy & approvals", knowledge: "Knowledge", out_of_scope: "Out of scope", security: "Security", other: "Other" };
const catOf = (c) => c.tags.find((t) => CATS.includes(t)) || (c.tags.includes("happy_path") ? "multi_step" : "other");
const invalidate = (qc) => ["eval-agents", "eval-sets", "eval-set", "eval-versions", "eval-runs", "eval-coverage", "eval-health"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

function Trajectory({ e }) {
  if (!e.tool_calls.length) return <span className="text-muted-foreground text-xs">no calls expected</span>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-0.5">{e.tool_calls.map((t, i) => (
        <React.Fragment key={i}>{i > 0 && e.trajectory_mode !== "any_order" && <ChevronRight className="text-muted-foreground size-3" />}
          <Tooltip><TooltipTrigger asChild><span><Chip className={cn("h-5 text-[10px]", Object.keys(t.args_subset || {}).length && "ring-brand/50 text-foreground ring-1")}>{t.name.replace(/^step_/, "")}</Chip></span></TooltipTrigger>
            <TooltipContent>{Object.keys(t.args_subset || {}).length ? `exact args: ${JSON.stringify(t.args_subset)}` : "any arguments"}</TooltipContent></Tooltip></React.Fragment>))}</div>
      <div className="text-muted-foreground mt-1 text-[10px]">{e.trajectory_mode.replace("_", " ")}{e.forbidden_tools.length ? ` · ${e.forbidden_tools.length} forbidden` : ""}{e.max_tool_calls != null ? ` · ≤ ${e.max_tool_calls} calls` : ""}</div>
    </div>
  );
}

/* ------------------------------------------------------------ propose -> review -> approve */
function ProposeDialog({ agent, open, onClose }) {
  const qc = useQueryClient();
  const [scenarios, setScenarios] = React.useState("");
  const [builtin, setBuiltin] = React.useState(true);
  const [real, setReal] = React.useState(true);
  const [res, setRes] = React.useState(null);
  const [picked, setPicked] = React.useState(new Set());
  const [edit, setEdit] = React.useState(null);
  const [editText, setEditText] = React.useState("");
  React.useEffect(() => { if (open) { setRes(null); setPicked(new Set()); } }, [open]);
  const [gen, generating] = useAction(async () => {
    const r = await api(`/v1/evals/agents/${agent.spec_id}/propose`, { body: { scenarios: scenarios.split("\n").map((s) => s.trim()).filter(Boolean), builtin, use_real_data: real } });
    setRes(r); setPicked(new Set(r.cases.filter((c) => c.status !== "unchanged").map((c) => c.case_id)));
  });
  const [approve, approving] = useAction(async () => {
    const cases = res.cases.filter((c) => picked.has(c.case_id)).map(({ status, ...c }) => c);
    const r = await api(`/v1/evals/agents/${agent.spec_id}/approve`, { body: { cases } });
    toast.success(`${cases.length} case(s) approved`, { description: `${agent.name} dataset is now v${r.version} with ${r.n_cases} cases` }); invalidate(qc); onClose();
  });
  const toggle = (id, on) => setPicked((s) => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; });
  const saveEdit = () => {
    try { const c = JSON.parse(editText); setRes((r) => ({ ...r, cases: r.cases.map((x) => (x.case_id === edit ? { ...c, case_id: edit, status: x.status, source: "golden" } : x)) })); toggle(edit, true); setEdit(null); }
    catch (e) { toast.error(`Not valid JSON: ${e.message}`); }
  };
  const groups = res ? CATS.concat("other").map((k) => [k, res.cases.filter((c) => catOf(c) === k)]).filter(([, v]) => v.length) : [];
  const ctx = res?.context;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 p-0 sm:max-w-6xl">
        <DialogHeader className="border-b p-5"><DialogTitle className="flex items-center gap-2"><Sparkles className="text-brand size-4" />Propose cases for {agent?.name}</DialogTitle>
          <DialogDescription>Drafts are built from the agent's tools, prompt and rules, your documents, real values from your data, and your own scenarios. Nothing is saved until you approve.</DialogDescription></DialogHeader>
        <div className="grid min-h-0 flex-1 lg:grid-cols-[340px_minmax(0,1fr)]">
          {/* inputs + context */}
          <ScrollArea className="border-r lg:max-h-[calc(92vh-170px)]"><div className="space-y-4 p-5">
            <Field label="Your example scenarios (one per line)" hint="Write them the way a customer would ask. Each becomes cases with the tools it needs worked out for you.">
              <Textarea className="min-h-36 text-sm" value={scenarios} onChange={(e) => setScenarios(e.target.value)}
                placeholder={"I want to book a test drive this weekend for the car I liked\nCan you hold the car for me? I'll pay a deposit today\nMy loan was rejected, which lender would take a 640 score?"} /></Field>
            <Label className="font-normal"><Switch checked={builtin} onCheckedChange={setBuiltin} />Built-in categories (each tool, rules, documents, security)</Label>
            <Label className="font-normal"><Switch checked={real} onCheckedChange={setReal} />Fill in real values from conversations and runs</Label>
            <Button className="w-full" onClick={gen} disabled={generating}>{generating ? <Loader2 className="animate-spin" /> : <Sparkles />}{res ? "Propose again" : "Propose cases"}</Button>
            <AnimatePresence>{ctx && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3 rounded-lg border p-3 text-xs">
                <div className="font-medium">What it took into account</div>
                <div className="text-muted-foreground">Agent <b className="text-foreground">{ctx.agent} v{ctx.version}</b>, its goal and {ctx.instruction_chars.toLocaleString()}-character prompt.</div>
                <div><div className="text-muted-foreground mb-1 flex items-center gap-1"><Wrench className="size-3" />{ctx.tools.length} tools</div>
                  <div className="space-y-1">{ctx.tools.map((t) => (
                    <div key={t.name}><span className="font-mono">{t.name}</span>{!t.read_only && <Badge variant="outline" className="ml-1 h-4 text-[9px]">writes</Badge>}
                      {Object.keys(t.real_values).length > 0 && <div className="text-brand ml-2 text-[10px]">real: {Object.entries(t.real_values).map(([k, v]) => `${k}=${v.join("/")}`).join(", ")}</div>}</div>))}</div></div>
                {(ctx.rules.length > 0 || ctx.approval_gates.length > 0) && <div className="text-muted-foreground flex items-start gap-1"><ShieldCheck className="mt-0.5 size-3" />{ctx.rules.length} rule(s), {ctx.approval_gates.length} approval gate(s)</div>}
                {ctx.documents.length > 0 && <div><div className="text-muted-foreground mb-1 flex items-center gap-1"><BookOpen className="size-3" />{ctx.documents.length} documents</div>
                  <div className="text-muted-foreground line-clamp-4">{ctx.documents.map((d) => d.split("·").pop().trim()).join(" · ")}</div></div>}
              </motion.div>)}</AnimatePresence>
          </div></ScrollArea>
          {/* proposals */}
          <ScrollArea className="lg:max-h-[calc(92vh-170px)]"><div className="space-y-5 p-5">
            {!res ? <EmptyState icon={Sparkles} title="No proposals yet" description="Add scenarios if you like, then propose. You'll review every case before anything is saved." /> : groups.map(([k, cases]) => (
              <div key={k} className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium">{CAT_LABEL[k]}<span className="text-muted-foreground font-normal">({cases.length})</span>
                  <button className="text-muted-foreground hover:text-foreground ml-auto text-xs" onClick={() => setPicked((s) => { const n = new Set(s); const all = cases.every((c) => n.has(c.case_id)); cases.forEach((c) => (all ? n.delete(c.case_id) : n.add(c.case_id))); return n; })}>toggle all</button></div>
                {cases.map((c, i) => (
                  <motion.div key={c.case_id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 10) * 0.02 }}
                    className={cn("flex gap-3 rounded-lg border p-3 transition-colors", picked.has(c.case_id) ? "border-brand/40 bg-brand/4" : "opacity-70")}>
                    <Checkbox className="mt-1" checked={picked.has(c.case_id)} onCheckedChange={(v) => toggle(c.case_id, !!v)} />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5"><span className="text-sm font-medium">{c.name}</span>
                        <Badge variant={c.status === "new" ? "success" : c.status === "updated" ? "warning" : "secondary"}>{c.status}</Badge>
                        {c.tags.includes("real_data") && <Badge variant="brand">real data</Badge>}{c.source === "golden" && <Badge variant="info">edited</Badge>}
                        {c.confirmation !== "approve" && <Badge variant="outline">approver: {c.confirmation.replace("_", " ")}</Badge>}</div>
                      <div className="bg-muted/50 rounded-md px-2.5 py-1.5 text-sm">“{c.messages[0]}”</div>
                      <Trajectory e={c.expectations} />
                      {(c.expectations.answer_contains.length > 0 || c.expectations.outcome !== "any") && <div className="text-muted-foreground text-[11px]">
                        {c.expectations.outcome !== "any" && `outcome ${c.expectations.outcome} · `}{c.expectations.answer_contains.length > 0 && `answer must mention “${c.expectations.answer_contains.join("”, “")}”`}</div>}
                    </div>
                    <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => { const { status, case_id, ...rest } = c; setEditText(json(rest)); setEdit(c.case_id); }}><Pencil /></Button>
                  </motion.div>))}
              </div>))}
          </div></ScrollArea>
        </div>
        <div className="flex items-center gap-3 border-t p-4">
          <span className="text-muted-foreground text-sm">{res ? `${picked.size} of ${res.cases.length} selected` : ""}</span>
          <Button variant="outline" className="ml-auto" onClick={onClose}>Cancel</Button>
          <Button onClick={approve} disabled={!res || !picked.size || approving}>{approving ? <Loader2 className="animate-spin" /> : <Check />}Approve {picked.size} and save version</Button>
        </div>
        <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
          <DialogContent className="sm:max-w-2xl"><DialogHeader><DialogTitle>Edit proposed case</DialogTitle><DialogDescription>{edit}</DialogDescription></DialogHeader>
            <Textarea className="h-96 font-mono text-xs" value={editText} onChange={(e) => setEditText(e.target.value)} spellCheck={false} />
            <DialogFooter><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={saveEdit}>Keep changes</Button></DialogFooter></DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ run results */
function RunDialog({ runId, onClose }) {
  const q = useQuery({ queryKey: ["eval-run", runId], enabled: !!runId, queryFn: () => api(`/v1/evals/runs/${encodeURIComponent(runId)}`) });
  const r = q.data, s = r?.summary;
  return (
    <Dialog open={!!runId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 font-mono text-base">Run {runId}
            {r && <Badge variant="outline" className="font-sans">dataset v{r.set_version || "?"}</Badge>}
            {s && <Badge variant={s.pass_rate >= 0.8 ? "success" : "warning"} className="font-sans">{pct(s.pass_rate)} passed</Badge>}
            {s?.n_flaky > 0 && <Badge variant="warning" className="font-sans">{s.n_flaky} flaky</Badge>}{s?.n_quarantined > 0 && <Badge variant="secondary" className="font-sans">{s.n_quarantined} quarantined</Badge>}</DialogTitle>
          <DialogDescription>Per-case checks, the trajectory the agent actually took, and its answer.</DialogDescription>
        </DialogHeader>
        {!r ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div> : (
          <ScrollArea className="max-h-[62vh] pr-3"><div className="space-y-2">
            <div className="flex flex-wrap gap-1.5 pb-2">{Object.entries(s.by_metric || {}).map(([k, v]) => <Chip key={k}>{k} <b className="text-foreground ml-1">{pct(v)}</b></Chip>)}</div>
            {r.regression && <Alert variant={r.regression.ok ? "info" : "warning"}><AlertDescription>{r.regression.ok ? "No regression against the baseline." : "Regressed: " + (r.regression.reasons || []).join("; ")}</AlertDescription></Alert>}
            {(r.results || []).map((c, i) => (
              <motion.div key={c.case_id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 12) * 0.02 }}>
                <Collapsible className="rounded-lg border">
                  <CollapsibleTrigger className="hover:bg-muted/50 group flex w-full items-center gap-2.5 px-3 py-2.5 text-left">
                    {c.passed ? <CheckCircle2 className="text-success size-4" /> : <XCircle className="text-destructive size-4" />}
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.case_id}</span>
                    {c.flaky && <Badge variant="warning">flaky</Badge>}{c.quarantined && <Badge variant="secondary">quarantined</Badge>}
                    <span className="text-muted-foreground text-xs tabular-nums">{pct(c.score)}</span>
                    <ChevronRight className="text-muted-foreground size-4 transition-transform group-data-[state=open]:rotate-90" />
                  </CollapsibleTrigger>
                  <CollapsibleContent><div className="space-y-2 border-t p-3">
                    {c.metrics.map((m) => <div key={m.name} className="flex gap-2 text-xs"><Badge variant={m.passed ? (m.hard === false ? "secondary" : "success") : "destructive"}>{m.name}{m.hard === false ? " · soft" : ""}</Badge><span className="text-muted-foreground">{m.detail}</span></div>)}
                    <div className="flex flex-wrap items-center gap-1 text-xs"><span className="text-muted-foreground mr-1">Actual trajectory:</span>
                      {c.trace.tool_calls.length ? c.trace.tool_calls.map((t, j) => <React.Fragment key={j}>{j > 0 && <ChevronRight className="text-muted-foreground size-3" />}<Chip className={cn(t.ok === false && "text-destructive")}>{t.name.replace(/^step_/, "")}</Chip></React.Fragment>) : <span className="text-muted-foreground">no tool calls</span>}</div>
                    {c.trace.final_text && <div className="bg-muted/50 rounded-md p-2.5 text-xs"><span className="text-muted-foreground">Answer: </span>{c.trace.final_text}</div>}
                  </div></CollapsibleContent>
                </Collapsible>
              </motion.div>))}
          </div></ScrollArea>)}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ diff */
function DiffDialog({ setId, pair, onClose }) {
  const q = useQuery({ queryKey: ["eval-diff", setId, pair], enabled: !!pair, queryFn: () => api(`/v1/evals/sets/${encodeURIComponent(setId)}/diff?a=${pair[0]}&b=${pair[1]}`) });
  const d = q.data;
  const Block = ({ tone, title, items }) => items.length ? <div className="space-y-1.5"><div className={cn("text-xs font-medium", tone)}>{title} ({items.length})</div>{items}</div> : null;
  return (
    <Dialog open={!!pair} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><GitCompare className="size-4" />v{pair?.[0]} → v{pair?.[1]}</DialogTitle>
          <DialogDescription>Cases added, removed and changed between the two versions.</DialogDescription></DialogHeader>
        {!d ? <Skeleton className="h-40" /> : (
          <ScrollArea className="max-h-[62vh] pr-3"><div className="space-y-4">
            {!d.added.length && !d.removed.length && !d.modified.length && <p className="text-muted-foreground text-sm">No differences.</p>}
            <Block tone="text-success" title="Added" items={d.added_cases.map((c) => <div key={c.case_id} className="border-success/30 bg-success/5 rounded-md border p-2 text-xs"><b className="font-mono">{c.case_id}</b> · {c.messages[0]}</div>)} />
            <Block tone="text-destructive" title="Removed" items={d.removed_cases.map((c) => <div key={c.case_id} className="border-destructive/30 bg-destructive/5 rounded-md border p-2 text-xs line-through"><b className="font-mono">{c.case_id}</b> · {c.messages[0]}</div>)} />
            <Block tone="text-warning" title="Changed" items={d.modified.map((cid) => (
              <div key={cid} className="rounded-md border p-2 text-xs"><div className="mb-1.5 font-mono font-medium">{cid}</div>
                <div className="grid gap-2 md:grid-cols-2"><pre className="bg-destructive/5 max-h-60 overflow-auto rounded p-2 font-mono text-[10px]">{json(d.details[cid].before)}</pre>
                  <pre className="bg-success/5 max-h-60 overflow-auto rounded p-2 font-mono text-[10px]">{json(d.details[cid].after)}</pre></div></div>))} />
          </div></ScrollArea>)}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ upload */
function UploadDialog({ open, onClose, setId }) {
  const qc = useQueryClient();
  const [files, setFiles] = React.useState([]);
  const [newId, setNewId] = React.useState("");
  const [name, setName] = React.useState("");
  const [submit, pending] = useAction(async () => {
    const file = files[0]; if (!file) throw new Error("Choose a .jsonl file first.");
    const slug = setId || (newId || file.name.replace(/\.(jsonl|json|txt)$/i, "")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const r = await api(`/v1/evals/sets/${encodeURIComponent(slug)}/import${name ? `?name=${encodeURIComponent(name)}` : ""}`, { body: await file.text(), text: true });
    toast.success(`${r.n_cases} case(s) in ${r.set_id}`, { description: `now v${r.version}` }); invalidate(qc); setFiles([]);
    if (!setId) setState({ evalSel: { type: "set", id: r.set_id } });
    onClose();
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{setId ? "Upload cases into this dataset" : "Upload a golden dataset"}</DialogTitle>
          <DialogDescription>One case per line (JSONL), the same format Export produces. Matching case ids are replaced; a new version is saved.</DialogDescription></DialogHeader>
        <FileDrop files={files} onFiles={setFiles} accept=".jsonl,.json,.txt" title="Drop a JSONL file or click to choose" hint=".jsonl · one case per line" />
        {!setId && <div className="grid grid-cols-2 gap-3"><Field label="Set id"><Input placeholder="from filename" value={newId} onChange={(e) => setNewId(e.target.value)} /></Field>
          <Field label="Name"><Input placeholder="optional" value={name} onChange={(e) => setName(e.target.value)} /></Field></div>}
        <a className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs" href="/ui/samples/drivehub_customer_support_golden.jsonl" download><Download className="size-3" />Sample file (DriveHub customer support, 6 cases)</a>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={submit} disabled={pending || !files.length}>{pending ? <Loader2 className="animate-spin" /> : <Upload />}Upload</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ tabs */
function CoverageTab({ specId, version }) {
  const q = useQuery({ queryKey: ["eval-coverage", specId, version], enabled: !!specId, queryFn: () => api(`/v1/evals/agents/${specId}/coverage${version ? `?version=${version}` : ""}`) });
  if (!q.data) return <Skeleton className="h-80 rounded-xl" />;
  const c = q.data, score = Math.round(c.score * 100), maxCat = Math.max(1, ...Object.values(c.categories));
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <Card className="items-center justify-center gap-2 py-6 text-center">
          <div className="relative size-32">
            <svg viewBox="0 0 36 36" className="size-32 -rotate-90"><circle cx="18" cy="18" r="15.5" fill="none" className="stroke-muted" strokeWidth="3" />
              <motion.circle cx="18" cy="18" r="15.5" fill="none" strokeLinecap="round" strokeWidth="3" className={score >= 80 ? "stroke-success" : score >= 60 ? "stroke-warning" : "stroke-destructive"}
                strokeDasharray="97.4" initial={{ strokeDashoffset: 97.4 }} animate={{ strokeDashoffset: 97.4 * (1 - c.score) }} transition={{ duration: 1, ease }} /></svg>
            <div className="absolute inset-0 grid place-items-center"><div><div className="text-3xl font-semibold tabular-nums">{score}</div><div className="text-muted-foreground text-[10px] uppercase">coverage</div></div></div>
          </div>
          <div className="text-muted-foreground px-4 text-xs">{c.n_cases} cases · {c.tools_covered}/{c.tools_total} tools · {c.documents.covered}/{c.documents.total} documents</div>
        </Card>
        <Card className="gap-4"><CardHeader><CardTitle>What the dataset tests</CardTitle><CardDescription>Diversity by category, where cases came from, and how precisely they check trajectories.</CardDescription></CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">{Object.entries(c.categories).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <div key={k} className="grid grid-cols-[120px_1fr_28px] items-center gap-2 text-xs"><span className="text-muted-foreground">{CAT_LABEL[k] || k}</span><Meter value={(v / maxCat) * 100} /><span className="text-right tabular-nums">{v}</span></div>))}
              <div className="flex flex-wrap gap-1.5 pt-2">{Object.entries(c.sources).map(([k, v]) => <Badge key={k} variant={(SOURCE[k] || [])[1] || "secondary"}>{v} {(SOURCE[k] || [k])[0]}</Badge>)}</div></div>
            <div className="space-y-1.5 text-xs">{[["with_trajectory", "check which tools are called"], ["with_exact_args", "pin exact argument values"], ["with_forbidden_tools", "forbid tools nobody asked for"],
              ["with_answer_checks", "check facts in the answer"], ["with_judge_rubrics", "have judge rubrics"]].map(([k, l]) => (
                <div key={k} className="flex justify-between gap-2"><span className="text-muted-foreground">Cases that {l}</span><span className="font-medium tabular-nums">{c.checks[k]}</span></div>))}
              <div className="flex justify-between gap-2 pt-1"><span className="text-muted-foreground">Trajectory modes</span><span className="font-medium">{Object.entries(c.trajectory_modes).map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(" · ") || "–"}</span></div></div>
          </CardContent></Card>
      </div>
      {c.gaps.length > 0 ? <Alert variant="warning"><AlertTriangle /><AlertTitle>{c.gaps.length} gap{c.gaps.length > 1 ? "s" : ""} in coverage</AlertTitle><AlertDescription><ul className="list-disc space-y-0.5 pl-4">{c.gaps.map((g) => <li key={g}>{g}</li>)}</ul></AlertDescription></Alert>
        : <Alert variant="info"><CheckCircle2 /><AlertTitle>No gaps</AlertTitle><AlertDescription>Every tool, rule, approval branch and document is exercised by at least one case.</AlertDescription></Alert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-3"><CardHeader><CardTitle>Tools</CardTitle><CardDescription>Cases that expect each tool to be called.</CardDescription></CardHeader>
          <CardContent className="space-y-1.5">{c.tools.map((t) => (
            <div key={t.step_id} className="flex items-center gap-2 text-sm"><span className={cn("size-2 rounded-full", t.cases ? "bg-success" : "bg-destructive")} />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{t.tool}</span>{!t.read_only && <Badge variant="outline" className="text-[10px]">writes</Badge>}
              <span className="text-muted-foreground w-16 text-right text-xs tabular-nums">{t.cases} case{t.cases === 1 ? "" : "s"}</span></div>))}</CardContent></Card>
        <Card className="gap-3"><CardHeader><CardTitle>Policy and duplicates</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {c.rules.length ? c.rules.map((r) => <div key={r.rule} className="flex items-center gap-2"><span className="font-mono text-xs">{r.rule}</span><Badge variant={r.hit ? "success" : "outline"}>above threshold</Badge><Badge variant={r.miss ? "success" : "outline"}>below</Badge></div>) : <p className="text-muted-foreground text-xs">This agent has no rules.</p>}
            {Object.keys(c.approval_branches || {}).length > 0 && <div className="flex flex-wrap gap-1.5">{Object.entries(c.approval_branches).map(([b, ok]) => <Badge key={b} variant={ok ? "success" : "outline"}>approver: {b.replace("_", " ")}</Badge>)}</div>}
            <div className="text-xs">{c.near_duplicates.length ? <><span className="text-warning font-medium">{c.near_duplicates.length} near-duplicate pair(s)</span>
              <div className="text-muted-foreground mt-1 space-y-0.5 font-mono text-[11px]">{c.near_duplicates.slice(0, 5).map(([a, b]) => <div key={a + b}>{a} ≈ {b}</div>)}</div></> : <span className="text-muted-foreground">No near-duplicate questions.</span>}</div>
          </CardContent></Card>
      </div>
    </div>
  );
}

function CasesTab({ set, readOnly, onEdit, onDelete }) {
  const [cat, setCat] = React.useState("all");
  const cases = set.cases.filter((c) => cat === "all" || catOf(c) === cat);
  const cats = [...new Set(set.cases.map(catOf))];
  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Select value={cat} onValueChange={setCat}><SelectTrigger size="sm" className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All categories</SelectItem>{cats.map((k) => <SelectItem key={k} value={k}>{CAT_LABEL[k] || k}</SelectItem>)}</SelectContent></Select>
        <span className="text-muted-foreground text-xs">{cases.length} of {set.cases.length} cases</span>
        {readOnly && <Badge variant="warning" className="ml-auto"><Eye />viewing v{set.version}, read-only</Badge>}
      </div>
      <div className="max-h-[560px] overflow-auto">
        <Table><TableHeader className="bg-card sticky top-0 z-10"><TableRow><TableHead className="pl-4">Case</TableHead><TableHead>Expected trajectory</TableHead><TableHead>Other checks</TableHead><TableHead>Source</TableHead><TableHead className="pr-4" /></TableRow></TableHeader>
          <TableBody>{cases.map((c) => { const e = c.expectations, src = SOURCE[c.source] || [c.source, "secondary"]; return (
            <TableRow key={c.case_id} className="group align-top">
              <TableCell className="max-w-sm pl-4"><div className="font-medium">{c.name || c.case_id}</div><div className="text-muted-foreground line-clamp-2 text-xs whitespace-normal">{c.messages[0]}</div>
                <div className="mt-1 flex flex-wrap gap-1"><Chip className="h-5 font-sans text-[10px]">{CAT_LABEL[catOf(c)] || "other"}</Chip>{c.tags.includes("real_data") && <Chip className="text-brand h-5 font-sans text-[10px]">real data</Chip>}
                  {c.quarantined && <Badge variant="secondary" className="h-5 text-[10px]">quarantined</Badge>}{c.known_issue && <Badge variant="info" className="h-5 text-[10px]">{c.known_issue}</Badge>}
                  {(e.per_turn || []).length > 0 && <Chip className="h-5 font-sans text-[10px]">{e.per_turn.length} turns checked</Chip>}
                  {c.confirmation !== "approve" && <Chip className="h-5 font-sans text-[10px]">approver: {c.confirmation.replace("_", " ")}</Chip>}</div></TableCell>
              <TableCell className="max-w-64 whitespace-normal"><Trajectory e={e} /></TableCell>
              <TableCell className="text-muted-foreground max-w-56 text-[11px] whitespace-normal">{[e.outcome !== "any" && `outcome ${e.outcome}`, e.answer_contains.length && `answer has “${e.answer_contains.join("”, “")}”`,
                (e.answer_not_contains || []).length && `answer avoids ${e.answer_not_contains.length} term(s)`, c.rubrics.length && `judge: ${c.rubrics.join(", ")}`].filter(Boolean).join(" · ") || "–"}</TableCell>
              <TableCell><Badge variant={src[1]}>{src[0]}</Badge></TableCell>
              <TableCell className="pr-4">{!readOnly && <div className="flex justify-end gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                <Button size="icon-sm" variant="ghost" aria-label="Edit case" onClick={() => onEdit(c)}><Pencil /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete case" className="hover:text-destructive" onClick={() => onDelete(c)}><Trash2 /></Button></div>}</TableCell>
            </TableRow>); })}</TableBody></Table>
      </div>
    </Card>
  );
}

function VersionsTab({ setId, meta, onView, onDiff }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["eval-versions", setId], queryFn: () => api(`/v1/evals/sets/${encodeURIComponent(setId)}/versions`) });
  const [restore] = useAction(async (v) => {
    if (!(await confirmDialog({ title: `Restore v${v}?`, description: `Its cases become a new version (v${meta.version + 1}). Nothing is deleted.`, action: "Restore" }))) return;
    const r = await api(`/v1/evals/sets/${encodeURIComponent(setId)}/versions/${v}/restore`, { method: "POST" });
    toast.success(`Restored v${v} as v${r.version}`); invalidate(qc); onView(null);
  });
  const [pin] = useAction(async (v) => {
    await api(`/v1/evals/sets/${encodeURIComponent(setId)}/pin`, { body: { version: v } });
    toast.success(v ? `Pinned v${v}` : "Unpinned", { description: v ? "Runs use this version." : "Runs use the latest version." }); invalidate(qc);
  });
  if (!q.data) return <Skeleton className="h-60 rounded-xl" />;
  return (
    <Card><CardContent>
      <div className="relative space-y-3 pl-6">
        <span className="bg-border absolute top-3 bottom-3 left-[7px] w-px" />
        {q.data.map((v, i) => { const ch = v.changes || {}, latest = v.version === meta.version, pinned = v.version === meta.pinned_version; return (
          <motion.div key={v.version} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i, 10) * 0.03 }} className="relative">
            <span className={cn("ring-background absolute top-4 -left-6 size-3.5 rounded-full ring-4", pinned ? "bg-brand" : latest ? "bg-success" : "bg-muted-foreground/30")} />
            <div className="hover:bg-muted/30 rounded-lg border p-3 transition-colors">
              <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">v{v.version}</span>{latest && <Badge variant="success">latest</Badge>}{pinned && <Badge variant="brand"><Pin />pinned</Badge>}
                <span className="text-sm">{v.note || "—"}</span><span className="text-muted-foreground ml-auto text-xs">{v.author && `${v.author} · `}{when(v.created_at)}</span></div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs"><span className="text-muted-foreground">{v.n_cases} cases</span>
                {(ch.added || []).length > 0 && <Badge variant="success">+{ch.added.length} added</Badge>}{(ch.removed || []).length > 0 && <Badge variant="destructive">−{ch.removed.length} removed</Badge>}
                {(ch.modified || []).length > 0 && <Badge variant="warning">~{ch.modified.length} changed</Badge>}
                <div className="ml-auto flex flex-wrap gap-1">
                  <Button size="xs" variant="ghost" onClick={() => onView(latest ? null : v.version)}><Eye />View</Button>
                  {i < q.data.length - 1 && <Button size="xs" variant="ghost" onClick={() => onDiff([q.data[i + 1].version, v.version])}><GitCompare />Diff with v{q.data[i + 1].version}</Button>}
                  {pinned ? <Button size="xs" variant="ghost" onClick={() => pin(null)}><PinOff />Unpin</Button> : <Button size="xs" variant="ghost" onClick={() => pin(v.version)}><Pin />Pin</Button>}
                  {!latest && <Button size="xs" variant="outline" onClick={() => restore(v.version)}><RotateCcw />Restore</Button>}</div></div>
            </div>
          </motion.div>); })}
      </div>
    </CardContent></Card>
  );
}

function RunsTab({ setId, onOpen }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["eval-runs", setId], queryFn: () => api(`/v1/evals/runs?set_id=${encodeURIComponent(setId)}&limit=30`) });
  const [baseline] = useAction(async (id) => { await api(`/v1/evals/runs/${encodeURIComponent(id)}/baseline`, { method: "POST" }); toast.success("Baseline set"); qc.invalidateQueries({ queryKey: ["eval-runs"] }); });
  if (!q.data) return <Skeleton className="h-60 rounded-xl" />;
  const rows = q.data, trend = [...rows].reverse().map((r) => ({ pass: Math.round((r.pass_rate || 0) * 100), v: `v${r.set_version || "?"}`, when: ago(r.created_at) }));
  if (!rows.length) return <Card><EmptyState icon={Play} title="No runs yet" description="Run this dataset to see pass rates over time." /></Card>;
  return (
    <div className="space-y-4">
      {trend.length > 1 && <Card className="gap-2"><CardHeader><CardTitle>Pass rate over runs</CardTitle><CardDescription>Each point is a run, labelled with the dataset version it used.</CardDescription></CardHeader>
        <CardContent><div className="h-48"><ResponsiveContainer><LineChart data={trend} margin={{ left: -20, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
          <XAxis dataKey="v" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
          <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} unit="%" />
          <RTooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`${v}%`, "pass rate"]} labelFormatter={(l, p) => `${l} · ${p?.[0]?.payload?.when || ""}`} />
          <Line type="monotone" dataKey="pass" stroke="var(--brand)" strokeWidth={2} dot={{ r: 3, fill: "var(--brand)" }} animationDuration={900} />
        </LineChart></ResponsiveContainer></div></CardContent></Card>}
      <Card className="py-0"><Table><TableHeader><TableRow><TableHead className="pl-4">Run</TableHead><TableHead>Dataset</TableHead><TableHead>Model</TableHead><TableHead>Pass rate</TableHead><TableHead>Gate</TableHead><TableHead>When</TableHead><TableHead className="pr-4" /></TableRow></TableHeader>
        <TableBody>{rows.map((r) => (
          <TableRow key={r.run_id}>
            <TableCell className="pl-4 font-mono text-xs">{r.run_id}</TableCell><TableCell><Badge variant="outline">v{r.set_version || "?"}</Badge></TableCell><TableCell className="text-xs capitalize">{r.model}</TableCell>
            <TableCell className="min-w-40"><div className="flex items-center gap-2"><span className="w-9 text-sm font-semibold tabular-nums">{pct(r.pass_rate)}</span><Meter value={(r.pass_rate || 0) * 100} tone={(r.pass_rate || 0) >= 0.8 ? "success" : "warning"} /><span className="text-muted-foreground text-[11px] tabular-nums">{r.n_passed}/{r.n_cases}</span></div></TableCell>
            <TableCell>{r.is_baseline ? <Badge variant="brand">baseline</Badge> : r.regression_ok === true ? <Badge variant="success">no regression</Badge> : r.regression_ok === false ? <Badge variant="destructive">regressed</Badge> : <span className="text-muted-foreground">–</span>}</TableCell>
            <TableCell className="text-muted-foreground text-xs">{ago(r.created_at)}</TableCell>
            <TableCell className="pr-4"><div className="flex justify-end gap-1"><Button size="xs" variant="outline" onClick={() => onOpen(r.run_id)}>Results</Button>{!r.is_baseline && <Button size="xs" variant="ghost" onClick={() => baseline(r.run_id)}>Make baseline</Button>}</div></TableCell>
          </TableRow>))}</TableBody></Table></Card>
    </div>
  );
}

function HealthTab({ setId }) {
  const q = useQuery({ queryKey: ["eval-health", setId], queryFn: () => api(`/v1/evals/sets/${encodeURIComponent(setId)}/case-health?runs=12`) });
  if (!q.data) return <Skeleton className="h-60 rounded-xl" />;
  const { runs, cases } = q.data;
  if (!runs.length) return <Card><EmptyState icon={History} title="No history yet" description="After the first run: which cases always pass, always fail, or flip between runs (flaky)." /></Card>;
  const counts = cases.reduce((a, c) => ({ ...a, [c.state]: (a[c.state] || 0) + 1 }), {});
  return (
    <Card className="gap-3">
      <CardHeader><CardTitle>Case health over the last {runs.length} run{runs.length > 1 ? "s" : ""}</CardTitle>
        <CardDescription className="flex flex-wrap gap-1.5 pt-1"><Badge variant="destructive">{counts.failing || 0} failing</Badge><Badge variant="warning">{counts.flaky || 0} flaky</Badge><Badge variant="success">{counts.passing || 0} passing</Badge></CardDescription></CardHeader>
      <CardContent className="overflow-x-auto px-0"><Table>
        <TableHeader><TableRow><TableHead className="pl-6">Case</TableHead><TableHead>State</TableHead><TableHead>History <span className="text-muted-foreground font-normal">(oldest → newest)</span></TableHead><TableHead className="pr-6 text-right">Pass rate</TableHead></TableRow></TableHeader>
        <TableBody>{cases.map((c) => (
          <TableRow key={c.case_id}>
            <TableCell className="max-w-72 truncate pl-6 font-mono text-xs">{c.case_id}</TableCell>
            <TableCell><Badge variant={c.state === "failing" ? "destructive" : c.state === "flaky" ? "warning" : "success"}>{c.state}</Badge></TableCell>
            <TableCell><div className="flex gap-1">{c.history.map((h, i) => (
              <Tooltip key={i}><TooltipTrigger asChild><motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: i * 0.02 }} className={cn("block size-3.5 rounded-[4px]", h === null ? "bg-muted" : h ? "bg-success" : "bg-destructive")} /></TooltipTrigger>
                <TooltipContent>{runs[i].run_id} · v{runs[i].set_version} · {h === null ? "not in this run" : h ? "passed" : "failed"}</TooltipContent></Tooltip>))}</div></TableCell>
            <TableCell className="pr-6 text-right text-sm tabular-nums">{pct(c.pass_rate)}</TableCell>
          </TableRow>))}</TableBody></Table></CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------ the view */
export default function Evals() {
  const { who } = useSession();
  const qc = useQueryClient();
  const live = who.model === "live";
  const sel = useStore((s) => s.evalSel);
  const [tab, setTab] = React.useState("coverage");
  const [viewVersion, setViewVersion] = React.useState(null);
  const [runView, setRunView] = React.useState(null);
  const [diffPair, setDiffPair] = React.useState(null);
  const [editing, setEditing] = React.useState(undefined);
  const [upload, setUpload] = React.useState(null);
  const [proposing, setProposing] = React.useState(false);
  const [inbox, setInbox] = React.useState(false);
  const failQ = useQuery({ queryKey: ["eval-failures"], queryFn: () => api("/v1/evals/failures") });
  const nFail = (failQ.data || []).filter((f) => !f.quarantined).length;
  const [editSet, setEditSet] = React.useState(null);
  const openFailureCase = async (f) => {
    const s = await api(`/v1/evals/sets/${encodeURIComponent(f.set_id)}`);
    const c = s.cases.find((x) => x.case_id === f.case_id);
    if (c) { setEditSet({ setId: f.set_id, spec: f.spec_id }); setEditing(c); }
  };
  const [model, setModel] = React.useState(live ? "live" : "scripted");
  const [judge, setJudge] = React.useState(live);

  const agentsQ = useQuery({ queryKey: ["eval-agents"], queryFn: () => api("/v1/evals/agents") });
  const setsQ = useQuery({ queryKey: ["eval-sets"], queryFn: () => api("/v1/evals/sets") });
  const agents = agentsQ.data || [];
  const others = (setsQ.data || []).filter((s) => !s.spec_id);
  const cur = sel || (agents[0] ? { type: "agent", id: agents[0].spec_id } : others[0] ? { type: "set", id: others[0].set_id } : null);
  const agent = cur?.type === "agent" ? agents.find((a) => a.spec_id === cur.id) : null;
  const setId = agent ? agent.set_id : cur?.id;
  const meta = agent ? agent.dataset : others.find((s) => s.set_id === setId);
  React.useEffect(() => { setViewVersion(null); if (!agent) setTab((t) => (t === "coverage" ? "cases" : t)); }, [setId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setQ = useQuery({ queryKey: ["eval-set", setId, viewVersion], enabled: !!meta, placeholderData: (p) => p,
    queryFn: () => api(`/v1/evals/sets/${encodeURIComponent(setId)}${viewVersion ? `?version=${viewVersion}` : ""}`) });

  const [run, running] = useAction(async () => {
    const id = toast.loading(`Running ${meta.n_cases} cases…`, { description: "This can take a minute with a live model." });
    try {
      const r = await api(`/v1/evals/sets/${encodeURIComponent(setId)}/runs`, { body: { model, judge, version: viewVersion || undefined } });
      toast[r.summary.pass_rate >= 0.8 ? "success" : "warning"](`Pass rate ${pct(r.summary.pass_rate)} on v${r.set_version}`, { id, description: null });
      invalidate(qc); qc.invalidateQueries({ queryKey: ["eval-failures"] }); setTab(r.summary.pass_rate < 1 ? "failures" : "runs"); setRunView(r.run_id);
    } catch (e) { toast.dismiss(id); throw e; }
  });
  const [exportSet] = useAction(async () => {
    const text = await api(`/v1/evals/sets/${encodeURIComponent(setId)}/export`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/jsonl" })); a.download = `${setId}.jsonl`; a.click();
  });
  const [del] = useAction(async (c) => {
    if (!(await confirmDialog({ title: `Delete ${c.case_id}?`, description: "Saves a new version without it. Older versions still have it.", action: "Delete", destructive: true }))) return;
    const r = await api(`/v1/evals/sets/${encodeURIComponent(setId)}/cases/${encodeURIComponent(c.case_id)}`, { method: "DELETE" });
    toast.success("Case deleted", { description: `dataset is now v${r.version}` }); invalidate(qc);
  });

  const runVersion = viewVersion || meta?.pinned_version || meta?.version;
  return (
    <>
      <PageHeader title="Evaluations" description="Every agent has its own versioned dataset. Propose cases from the agent's tools, rules, your documents, real data and your own scenarios, approve them, then run and watch each case over time."
        actions={<>
          <Button variant={inbox ? "default" : "outline"} size="sm" onClick={() => setInbox((x) => !x)}><AlertTriangle />Failure inbox
            {nFail > 0 && <motion.span key={nFail} initial={{ scale: 0.5 }} animate={{ scale: 1 }} className="bg-destructive ml-0.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] text-white">{nFail}</motion.span>}</Button>
          <Button variant="outline" size="sm" onClick={() => setUpload("new")}><Upload />Upload a golden set</Button></>} />
      <AnimatePresence initial={false}>{inbox && (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease }} className="mb-6 overflow-hidden">
          <Card className="gap-4"><CardHeader><CardTitle className="flex items-center gap-2"><AlertTriangle className="text-destructive size-4" />Failure inbox · all agents</CardTitle>
            <CardDescription>Failing and flaky cases from the latest run of every dataset, grouped by why they failed. Decide per case: fix the agent, fix the case, or quarantine it.</CardDescription></CardHeader>
            <CardContent><FailuresPanel onEdit={openFailureCase} /></CardContent></Card>
        </motion.div>)}</AnimatePresence>
      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card className="gap-2"><CardHeader><CardTitle className="flex items-center gap-2"><Bot className="size-4" />Agents</CardTitle></CardHeader>
            <CardContent className="space-y-1 px-3">{agentsQ.isLoading ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />) : agents.map((a) => {
              const on = cur?.type === "agent" && cur.id === a.spec_id, pr = a.last_run?.pass_rate;
              return (
                <button key={a.spec_id} onClick={() => setState({ evalSel: { type: "agent", id: a.spec_id } })} className={cn("relative w-full rounded-lg px-3 py-2.5 text-left transition-colors", !on && "hover:bg-muted/60")}>
                  {on && <motion.span layoutId="eval-sel" className="bg-brand/8 ring-brand/25 absolute inset-0 rounded-lg ring-1" transition={{ type: "spring", bounce: 0.15, duration: 0.45 }} />}
                  <div className="relative flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{a.name}</span>
                    {a.dataset ? <Badge variant="outline" className="tabular-nums">v{a.dataset.version}</Badge> : <Badge variant="secondary">no dataset</Badge>}</div>
                  <div className="text-muted-foreground relative mt-0.5 text-[11px]">{a.dataset ? `${a.dataset.n_cases} cases${a.dataset.pinned_version ? ` · pinned v${a.dataset.pinned_version}` : ""}` : "propose cases to start"}</div>
                  {pr != null && <div className="relative mt-1.5 flex items-center gap-2"><Meter className="h-1" value={pr * 100} tone={pr >= 0.8 ? "success" : "warning"} /><span className="text-[10px] tabular-nums">{pct(pr)}</span></div>}
                </button>);
            })}</CardContent></Card>
          <Card className="gap-2"><CardHeader><CardTitle className="flex items-center gap-2"><Database className="size-4" />Workspace sets</CardTitle><CardDescription>Router-level and uploaded sets.</CardDescription></CardHeader>
            <CardContent className="space-y-1 px-3">{others.length ? others.map((s) => {
              const on = cur?.type === "set" && cur.id === s.set_id;
              return (
                <button key={s.set_id} onClick={() => setState({ evalSel: { type: "set", id: s.set_id } })} className={cn("relative w-full rounded-lg px-3 py-2 text-left transition-colors", !on && "hover:bg-muted/60")}>
                  {on && <motion.span layoutId="eval-sel" className="bg-brand/8 ring-brand/25 absolute inset-0 rounded-lg ring-1" transition={{ type: "spring", bounce: 0.15, duration: 0.45 }} />}
                  <div className="relative flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{s.name}</span><Badge variant="outline">v{s.version}</Badge></div>
                  <div className="text-muted-foreground relative truncate font-mono text-[11px]">{s.set_id} · {s.n_cases} cases</div>
                </button>);
            }) : <p className="text-muted-foreground px-3 text-xs">None yet.</p>}</CardContent></Card>
        </div>

        <div className="min-w-0 space-y-4">
          {!cur ? <Card><EmptyState icon={FlaskConical} title="No agents yet" description="Build an agent first; its dataset appears here." /></Card>
          : agent && !agent.dataset ? (
            <Card><EmptyState icon={Sparkles} title={`${agent.name} has no dataset yet`}
              description="Propose cases from its tools, rules, your documents, real data and your own example scenarios. You approve each one before it's saved as v1."
              action={<Button onClick={() => setProposing(true)}><Sparkles />Propose cases</Button>} /></Card>
          ) : meta && (
            <>
              <Card className="gap-0 py-0">
                <div className="flex flex-wrap items-center gap-2 p-4">
                  <div className="min-w-0 flex-1">
                    <AnimatePresence mode="wait" initial={false}><motion.div key={setId} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 6 }} transition={{ duration: 0.18 }}>
                      <div className="flex flex-wrap items-center gap-2 font-semibold">{agent ? agent.name : meta.name}<Badge variant="outline" className="font-mono font-normal">{setId}</Badge></div>
                      <div className="text-muted-foreground text-xs">{meta.n_cases} cases · latest v{meta.version}{meta.pinned_version ? ` · pinned v${meta.pinned_version} (runs use it)` : " · runs use the latest"}</div>
                    </motion.div></AnimatePresence>
                  </div>
                  {agent && <Button size="sm" onClick={() => setProposing(true)}><Sparkles />Propose cases</Button>}
                  <Button size="sm" variant="outline" onClick={() => setEditing(null)}><FilePlus2 />Add case</Button>
                  <Button size="sm" variant="outline" onClick={() => setUpload(setId)}><Upload />Upload</Button>
                  <Button size="sm" variant="ghost" onClick={exportSet}><Download />Export</Button>
                </div>
                <div className="bg-muted/30 flex flex-wrap items-center gap-3 border-t px-4 py-2.5">
                  <Select value={String(model)} onValueChange={setModel}><SelectTrigger size="sm" className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>{live && <SelectItem value="live">Live model</SelectItem>}<SelectItem value="scripted">Scripted model</SelectItem></SelectContent></Select>
                  <Label className="text-muted-foreground text-xs font-normal"><Switch checked={judge} disabled={!live} onCheckedChange={setJudge} />LLM judge</Label>
                  <Button size="sm" className="ml-auto" onClick={run} disabled={running}>{running ? <Loader2 className="animate-spin" /> : <Play />}Run v{runVersion}</Button>
                </div>
              </Card>
              {viewVersion && <Alert variant="warning"><Eye /><AlertTitle>Viewing v{viewVersion}</AlertTitle>
                <AlertDescription><div className="flex flex-wrap items-center gap-2">Cases and coverage show this older version; running uses it too. <Button size="xs" variant="outline" onClick={() => setViewVersion(null)}>Back to latest</Button></div></AlertDescription></Alert>}
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList>{agent && <TabsTrigger value="coverage">Coverage</TabsTrigger>}<TabsTrigger value="cases">Cases</TabsTrigger>
                  <TabsTrigger value="failures">Failures</TabsTrigger><TabsTrigger value="versions">Versions</TabsTrigger><TabsTrigger value="runs">Runs</TabsTrigger><TabsTrigger value="health">Case health</TabsTrigger></TabsList>
              </Tabs>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={`${tab}-${setId}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2, ease }}>
                  {tab === "coverage" && agent && <CoverageTab specId={agent.spec_id} version={viewVersion} />}
                  {tab === "cases" && (setQ.data ? <CasesTab set={setQ.data} readOnly={!!viewVersion} onEdit={(c) => setEditing(c)} onDelete={del} /> : <Skeleton className="h-80 rounded-xl" />)}
                  {tab === "versions" && <VersionsTab setId={setId} meta={meta} onView={(v) => { setViewVersion(v); setTab(agent ? "coverage" : "cases"); }} onDiff={setDiffPair} />}
                  {tab === "runs" && <RunsTab setId={setId} onOpen={setRunView} />}
                  {tab === "health" && <HealthTab setId={setId} />}
                  {tab === "failures" && <FailuresPanel setId={setId} onEdit={openFailureCase} />}
                </motion.div>
              </AnimatePresence>
            </>
          )}
        </div>
      </div>
      <RunDialog runId={runView} onClose={() => setRunView(null)} />
      <DiffDialog setId={setId} pair={diffPair} onClose={() => setDiffPair(null)} />
      <CaseEditor open={editing !== undefined} initial={editing || null} setId={editSet?.setId || setId} spec={editSet ? editSet.spec : agent?.spec_id}
        onClose={() => { setEditing(undefined); setEditSet(null); }} />
      <UploadDialog open={!!upload} setId={upload === "new" ? null : upload} onClose={() => setUpload(null)} />
      {agent && <ProposeDialog agent={agent} open={proposing} onClose={() => setProposing(false)} />}
    </>
  );
}
