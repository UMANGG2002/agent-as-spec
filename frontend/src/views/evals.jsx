import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CheckCircle2, ChevronRight, Download, FlaskConical, Flag, Loader2, Play, Sparkles, Upload, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileDrop } from "@/components/file-drop";
import { Chip, EmptyState, Field, Loaded, Meter, PageHeader, ease } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { ago, json, pct } from "@/lib/format";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

const expSummary = (e) => [e.tool_calls.length ? `${e.tool_calls.length} tool calls (${e.trajectory_mode})` : "", e.transfers.length ? `routes to ${e.transfers.length}` : "",
  e.outcome !== "any" ? `outcome ${e.outcome}` : "", e.forbidden_tools.length ? `${e.forbidden_tools.length} forbidden` : "", e.answer_contains.length ? "answer checks" : ""].filter(Boolean).join(" · ");

function RunDialog({ runId, onClose }) {
  const q = useQuery({ queryKey: ["eval-run", runId], enabled: !!runId, queryFn: () => api(`/v1/evals/runs/${encodeURIComponent(runId)}`) });
  const r = q.data, s = r?.summary;
  return (
    <Dialog open={!!runId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-mono text-base">Run {runId}{s && <Badge variant={s.pass_rate >= 0.8 ? "success" : "warning"} className="font-sans">{pct(s.pass_rate)} passed</Badge>}</DialogTitle>
          <DialogDescription>Per-case metrics, the final answer and the tool trajectory the agent actually took.</DialogDescription>
        </DialogHeader>
        {!r ? <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div> : (
          <ScrollArea className="max-h-[62vh] pr-3">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5">{Object.entries(s.by_metric || {}).map(([k, v]) => <Chip key={k}>{k} <b className="text-foreground ml-1">{pct(v)}</b></Chip>)}</div>
              {r.regression && <Alert variant={r.regression.ok ? "info" : "warning"}><AlertDescription>{r.regression.ok ? "No regression against the baseline." : "Regressed: " + (r.regression.reasons || []).join("; ")}</AlertDescription></Alert>}
              <div className="space-y-2">{(r.results || []).map((c, i) => (
                <motion.div key={c.case_id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}>
                  <Collapsible className="rounded-lg border">
                    <CollapsibleTrigger className="hover:bg-muted/50 group flex w-full items-center gap-2.5 px-3 py-2.5 text-left">
                      {c.passed ? <CheckCircle2 className="text-success size-4" /> : <XCircle className="text-destructive size-4" />}
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.case_id}</span>
                      <span className="text-muted-foreground text-xs tabular-nums">{pct(c.score)}</span>
                      <ChevronRight className="text-muted-foreground size-4 transition-transform group-data-[state=open]:rotate-90" />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="space-y-2 border-t p-3">
                        {c.metrics.map((m) => <div key={m.name} className="flex gap-2 text-xs"><Badge variant={m.passed ? "success" : "destructive"}>{m.name}</Badge><span className="text-muted-foreground">{m.detail}</span></div>)}
                        {c.trace.final_text && <div className="bg-muted/50 rounded-md p-2.5 text-xs"><span className="text-muted-foreground">Answer: </span>{c.trace.final_text}</div>}
                        <pre className="bg-muted text-muted-foreground overflow-auto rounded-md p-2.5 font-mono text-[11px]">{json(c.trace.tool_calls.map((t) => ({ tool: t.name, agent: t.agent, status: t.status, ok: t.ok, error: t.error })))}</pre>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                </motion.div>))}</div>
            </div>
          </ScrollArea>)}
      </DialogContent>
    </Dialog>
  );
}

function UploadCard() {
  const qc = useQueryClient();
  const [files, setFiles] = React.useState([]);
  const [setId, setSetId] = React.useState("");
  const [name, setName] = React.useState("");
  const [submit, pending] = useAction(async () => {
    const file = files[0]; if (!file) throw new Error("Choose a .jsonl file first.");
    const slug = (setId || file.name.replace(/\.(jsonl|json|txt)$/i, "")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    if (!slug) throw new Error("Could not derive a set id from that filename. Fill in the Set id field.");
    const r = await api(`/v1/evals/sets/${encodeURIComponent(slug)}/import${name ? `?name=${encodeURIComponent(name)}` : ""}`, { body: await file.text(), text: true });
    toast.success(`${r.n_cases} case(s) in ${r.set_id}`, { description: `version ${r.version}` });
    setFiles([]); setSetId(""); setName(""); setState({ evalSet: r.set_id }); qc.invalidateQueries({ queryKey: ["eval-sets"] }); qc.invalidateQueries({ queryKey: ["eval-set"] });
  });
  return (
    <Card className="gap-4">
      <CardHeader><CardTitle className="flex items-center gap-2"><Upload className="text-brand size-4" />Upload golden dataset</CardTitle>
        <CardDescription>One reviewed EvalCase per line, the same format Export JSONL produces.</CardDescription></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <FileDrop files={files} onFiles={setFiles} accept=".jsonl,.json,.txt" title="Drop a JSONL file or click to choose" hint=".jsonl · one case per line" />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Set id"><Input placeholder="from filename" value={setId} onChange={(e) => setSetId(e.target.value)} /></Field>
            <Field label="Name (new sets)"><Input placeholder="optional" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          </div>
          <Button type="submit" className="w-full" disabled={pending || !files.length}>{pending ? <Loader2 className="animate-spin" /> : <Upload />}Upload and upsert cases</Button>
          <p className="text-muted-foreground text-xs leading-relaxed">Creates the set if the id is new, or upserts cases by <code className="font-mono">case_id</code>. Cases can also come from a real run: use “Save as eval case” in the Playground.</p>
          <a className="text-foreground inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline" href="/ui/samples/drivehub_customer_support_golden.jsonl" download><Download className="size-3" />Sample: DriveHub customer-support golden set (6 cases)</a>
        </form>
      </CardContent>
    </Card>
  );
}

export default function Evals() {
  const { who } = useSession();
  const qc = useQueryClient();
  const live = who.model === "live";
  const sel = useStore((s) => s.evalSet);
  const [runView, setRunView] = React.useState(null);
  const [model, setModel] = React.useState(live ? "live" : "scripted");
  const [judge, setJudge] = React.useState(live);
  const sets = useQuery({ queryKey: ["eval-sets"], queryFn: () => api("/v1/evals/sets") });
  const runs = useQuery({ queryKey: ["eval-runs"], queryFn: () => api("/v1/evals/runs?limit=30") });
  const targets = useQuery({ queryKey: ["targets"], queryFn: () => api("/v1/agents") });
  const cur = (sets.data || []).find((s) => s.set_id === sel) || (sets.data || [])[0];
  const detail = useQuery({ queryKey: ["eval-set", cur?.set_id], enabled: !!cur, placeholderData: (p) => p, queryFn: () => api(`/v1/evals/sets/${encodeURIComponent(cur.set_id)}`) });
  const tname = (t) => (t.kind === "router" ? "Router" : ((targets.data || []).find((x) => x.id === t.spec_id) || {}).name || t.spec_id || "–");

  const [generate, generating] = useAction(async () => {
    const r = await api("/v1/evals/sets/generate", { body: { include_router: true } });
    setState({ evalSet: r.set_id }); toast.success(`${r.n_cases} cases generated`, { description: `version ${r.version}` }); qc.invalidateQueries({ queryKey: ["eval-sets"] }); qc.invalidateQueries({ queryKey: ["eval-set"] });
  });
  const [run, running] = useAction(async () => {
    const id = toast.loading(`Running ${detail.data.cases.length} cases…`, { description: "This can take a minute with a live model." });
    try {
      const r = await api(`/v1/evals/sets/${encodeURIComponent(cur.set_id)}/runs`, { body: { model, judge } });
      toast[r.summary.pass_rate >= 0.8 ? "success" : "warning"](`Pass rate ${pct(r.summary.pass_rate)}`, { id, description: null });
      qc.invalidateQueries({ queryKey: ["eval-runs"] }); setRunView(r.run_id);
    } catch (e) { toast.dismiss(id); throw e; }
  });
  const [baseline] = useAction(async (id) => { await api(`/v1/evals/runs/${encodeURIComponent(id)}/baseline`, { method: "POST" }); toast.success("Baseline set"); qc.invalidateQueries({ queryKey: ["eval-runs"] }); });
  const [exportSet] = useAction(async () => {
    const text = await api(`/v1/evals/sets/${encodeURIComponent(cur.set_id)}/export`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/jsonl" })); a.download = `${cur.set_id}.jsonl`; a.click();
  });

  return (
    <>
      <PageHeader title="Evaluations" description="Test agents against golden and generated cases before and after every change: tool trajectories, routing, policy outcomes, answer checks, budgets and an optional LLM judge."
        actions={<Button variant="outline" size="sm" onClick={generate} disabled={generating}>{generating ? <Loader2 className="animate-spin" /> : <Sparkles />}Generate cases from agents</Button>} />
      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card className="gap-3"><CardHeader><CardTitle>Sets</CardTitle></CardHeader>
            <CardContent className="px-3">
              <Loaded q={sets} skeleton={<div className="space-y-2 px-3">{[0, 1].map((i) => <Skeleton key={i} className="h-14" />)}</div>}>{(rows) => rows.length ? (
                <div className="space-y-1">{rows.map((s) => {
                  const on = cur && s.set_id === cur.set_id;
                  return (
                    <button key={s.set_id} onClick={() => setState({ evalSet: s.set_id })} className={cn("relative w-full rounded-lg px-3 py-2.5 text-left transition-colors", !on && "hover:bg-muted/60")}>
                      {on && <motion.span layoutId="evalset-active" className="bg-brand/8 ring-brand/25 absolute inset-0 rounded-lg ring-1" transition={{ type: "spring", bounce: 0.15, duration: 0.45 }} />}
                      <div className="relative flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{s.name}</span><Badge variant={s.kind === "golden" ? "warning" : "secondary"} className="capitalize">{s.kind}</Badge></div>
                      <div className="text-muted-foreground relative mt-0.5 truncate font-mono text-[11px]">{s.set_id} · v{s.version} · {s.n_cases} cases</div>
                    </button>);
                })}</div>
              ) : <EmptyState icon={FlaskConical} title="No sets yet" description="Generate cases from your agents, or upload a golden set." />}</Loaded>
            </CardContent></Card>
          <UploadCard />
        </div>

        <div className="min-w-0 space-y-4">
          {cur && (
            <Card className="gap-0 py-0">
              <div className="flex flex-wrap items-center gap-3 border-b p-4">
                <div className="min-w-0 flex-1"><AnimatePresence mode="wait" initial={false}><motion.div key={cur.set_id} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 6 }} transition={{ duration: 0.18 }}>
                  <div className="font-semibold">{detail.data?.name || cur.name}</div><div className="text-muted-foreground text-xs">{detail.data?.description || `${cur.n_cases} cases`}</div>
                </motion.div></AnimatePresence></div>
                <Select value={model} onValueChange={setModel}><SelectTrigger size="sm" className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>{live && <SelectItem value="live">Live model</SelectItem>}<SelectItem value="scripted">Scripted model</SelectItem></SelectContent></Select>
                <Label className="text-muted-foreground text-xs font-normal"><Switch checked={judge} disabled={!live} onCheckedChange={setJudge} />LLM judge</Label>
                <Button size="sm" onClick={run} disabled={running || !detail.data}>{running ? <Loader2 className="animate-spin" /> : <Play />}Run {detail.data?.cases.length ?? cur.n_cases} cases</Button>
                <Button size="sm" variant="outline" onClick={exportSet}><Download />Export JSONL</Button>
              </div>
              <div className={cn("max-h-[380px] overflow-auto transition-opacity", detail.isFetching && "opacity-60")}>
                {detail.data ? (
                  <Table><TableHeader className="bg-card sticky top-0 z-10"><TableRow><TableHead className="pl-4">Case</TableHead><TableHead>Target</TableHead><TableHead>Checks</TableHead><TableHead className="pr-4">Approver</TableHead></TableRow></TableHeader>
                    <TableBody>{detail.data.cases.map((c) => (
                      <TableRow key={c.case_id} className="align-top">
                        <TableCell className="max-w-md pl-4"><div className="font-medium">{c.name || c.case_id}</div><div className="text-muted-foreground line-clamp-2 text-xs whitespace-normal">{c.messages[0]}</div>
                          <div className="mt-1.5 flex flex-wrap gap-1">{c.tags.slice(0, 4).map((t) => <Chip key={t} className="h-5 text-[10px]">{t}</Chip>)}</div></TableCell>
                        <TableCell className="text-sm">{tname(c.target)}</TableCell>
                        <TableCell className="text-muted-foreground max-w-56 text-xs whitespace-normal">{expSummary(c.expectations) || "–"}</TableCell>
                        <TableCell className="pr-4"><Badge variant="outline" className="capitalize">{c.confirmation}</Badge></TableCell>
                      </TableRow>))}</TableBody></Table>
                ) : <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
              </div>
            </Card>
          )}
          <Card className="gap-3">
            <CardHeader><CardTitle>Runs</CardTitle>{!live && <CardDescription>Scripted runs check plumbing and runbooks; assistant and routing cases need a live model.</CardDescription>}</CardHeader>
            <CardContent className="px-0">
              <Loaded q={runs} skeleton={<div className="space-y-2 px-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>}>{(rows) => rows.length ? (
                <Table><TableHeader><TableRow><TableHead className="pl-6">Run</TableHead><TableHead>Set</TableHead><TableHead>Model</TableHead><TableHead>Pass rate</TableHead><TableHead>Gate</TableHead><TableHead>When</TableHead><TableHead className="pr-6" /></TableRow></TableHeader>
                  <TableBody>{rows.map((r) => (
                    <TableRow key={r.run_id}>
                      <TableCell className="pl-6 font-mono text-xs">{r.run_id}</TableCell><TableCell className="text-xs">{r.set_id}</TableCell><TableCell className="text-xs capitalize">{r.model}</TableCell>
                      <TableCell className="min-w-36"><div className="flex items-center gap-2"><span className="w-9 text-sm font-semibold tabular-nums">{pct(r.pass_rate)}</span><Meter value={(r.pass_rate || 0) * 100} tone={(r.pass_rate || 0) >= 0.8 ? "success" : "warning"} /></div></TableCell>
                      <TableCell>{r.is_baseline ? <Badge variant="brand"><Flag />baseline</Badge> : r.regression_ok === true ? <Badge variant="success">no regression</Badge> : r.regression_ok === false ? <Badge variant="destructive">regressed</Badge> : <span className="text-muted-foreground">–</span>}</TableCell>
                      <TableCell className="text-muted-foreground text-xs">{ago(r.created_at)}</TableCell>
                      <TableCell className="pr-6"><div className="flex justify-end gap-1"><Button size="xs" variant="outline" onClick={() => setRunView(r.run_id)}>Results</Button>{!r.is_baseline && <Button size="xs" variant="ghost" onClick={() => baseline(r.run_id)}>Make baseline</Button>}</div></TableCell>
                    </TableRow>))}</TableBody></Table>
              ) : <EmptyState title="No runs yet" description="Pick a set and run it." />}</Loaded>
            </CardContent>
          </Card>
        </div>
      </div>
      <RunDialog runId={runView} onClose={() => setRunView(null)} />
    </>
  );
}
