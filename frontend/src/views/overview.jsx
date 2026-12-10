import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, BellRing, Bot, CheckCircle2, Coins, FlaskConical, Gauge, Network, Plug, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, KpiCard, Loaded, PageHeader, Stagger, StaggerItem, StatusBadge } from "@/components/common";
import { api } from "@/lib/api";
import { ago, kindLabel, ms, num, pct } from "@/lib/format";

function ChartTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover text-popover-foreground grid min-w-36 gap-1.5 rounded-lg border px-3 py-2 text-xs shadow-xl">
      <div className="font-medium">{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2">
          <span className="size-2.5 rounded-[3px]" style={{ background: p.color }} />
          <span className="text-muted-foreground capitalize">{p.name}</span>
          <span className="ml-auto font-mono font-medium tabular-nums">{p.value}</span>
        </div>
      ))}
    </div>
  );
}

function TurnsChart({ data }) {
  const rows = data.map((d) => ({ ...d, day: d.date.slice(5) }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ left: -18, right: 4, top: 8 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} className="text-[11px]" tick={{ fill: "var(--muted-foreground)" }} />
          <YAxis tickLine={false} axisLine={false} allowDecimals={false} className="text-[11px]" tick={{ fill: "var(--muted-foreground)" }} />
          <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.6 }} content={<ChartTip />} />
          <Bar dataKey="ok" name="succeeded" stackId="a" fill="var(--brand)" animationDuration={900} />
          <Bar dataKey="other" name="paused / other" stackId="a" fill="var(--muted-foreground)" fillOpacity={0.35} animationDuration={900} />
          <Bar dataKey="failed" name="failed" stackId="a" fill="var(--destructive)" radius={[4, 4, 0, 0]} animationDuration={900} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function Overview() {
  const q = useQuery({ queryKey: ["overview"], queryFn: () => api("/v1/console/overview?days=14") });
  return (
    <>
      <PageHeader title="Dashboard" description="How your agents are doing over the last 14 days."
        actions={<>
          <Button variant="outline" size="sm" asChild><a href="#/map"><Network />Agent map</a></Button>
          <Button variant="outline" size="sm" asChild><a href="#/playground">Open playground</a></Button>
          <Button size="sm" asChild><a href="#/builder"><Plus />New agent</a></Button>
        </>} />
      <Loaded q={q}>{(o) => {
        const inv = o.invocations;
        const kpis = [
          [Activity, "Conversations run", inv.total, `${num(o.sessions)} sessions`],
          [CheckCircle2, "Success rate", pct(inv.success_rate), `${num(inv.by_status.failed || 0)} failed · ${num(inv.by_status.awaiting_input || 0)} paused for input`],
          [Gauge, "Latency p50 / p95", <>{ms(inv.p50_ms)} <span className="text-muted-foreground text-base font-normal">/ {ms(inv.p95_ms)}</span></>, "per agent turn"],
          [Coins, "Model tokens", inv.tokens_in + inv.tokens_out, `${num(inv.tokens_in)} in · ${num(inv.tokens_out)} out`],
          [Bot, "Live agents", o.agents.by_status.active || 0, `${num(o.agents.by_status.paused || 0)} paused · ${num(o.agents.by_status.archived || 0)} archived`],
          [Plug, "Tools connected", o.capabilities.tools, `${num(o.capabilities.total)} systems · ${num(o.capabilities.owned)} owned`],
          [BellRing, "Pending approvals", o.approvals.by_status.pending || 0, `${num(o.approvals.by_status.approved || 0)} approved · ${num(o.approvals.by_status.denied || 0)} denied`],
          [FlaskConical, "Latest eval pass rate", pct(o.evals.latest_pass_rate), `${num(o.schedules.active)} active schedules`],
        ];
        return (
          <Stagger className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {kpis.map(([Icon, l, v, s], i) => <StaggerItem key={l}><KpiCard icon={Icon} label={l} value={v} sub={s} accent={i < 2} /></StaggerItem>)}
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <StaggerItem className="lg:col-span-2"><Card className="h-full">
                <CardHeader><CardTitle>Agent turns per day</CardTitle><CardDescription>Stacked by outcome</CardDescription>
                  <CardAction className="text-muted-foreground flex items-center gap-3 text-xs">
                    <span className="flex items-center gap-1.5"><span className="bg-brand size-2.5 rounded-[3px]" />succeeded</span>
                    <span className="flex items-center gap-1.5"><span className="bg-muted-foreground/40 size-2.5 rounded-[3px]" />other</span>
                    <span className="flex items-center gap-1.5"><span className="bg-destructive size-2.5 rounded-[3px]" />failed</span>
                  </CardAction></CardHeader>
                <CardContent>{inv.total ? <TurnsChart data={inv.daily} /> : <EmptyState title="No conversations yet" description="Run a runbook from the Playground to see traffic here." action={<Button size="sm" asChild><a href="#/playground">Open playground</a></Button>} />}</CardContent>
              </Card></StaggerItem>
              <StaggerItem><Card className="h-full gap-3">
                <CardHeader><CardTitle>Needs your attention</CardTitle><CardAction><Button variant="link" size="xs" asChild><a href="#/approvals">Inbox</a></Button></CardAction></CardHeader>
                <CardContent className="px-3">
                  {o.approvals.pending.length ? o.approvals.pending.map((a) => (
                    <a key={a.approval_id || a.requested_at} href="#/approvals" className="hover:bg-muted/60 block rounded-lg px-3 py-2.5 transition-colors">
                      <div className="flex items-center justify-between gap-2"><span className="truncate font-mono text-sm font-medium">{a.tool_name}</span><StatusBadge status="pending" /></div>
                      <div className="text-muted-foreground mt-0.5 text-xs">{a.spec_name} · {ago(a.requested_at)}</div>
                      {(a.reasons || []).length > 0 && <div className="mt-1 text-xs">{a.reasons.join("; ")}</div>}
                    </a>
                  )) : <EmptyState icon={CheckCircle2} title="Nothing waiting" description="Calls that need sign-off appear here." />}
                </CardContent>
              </Card></StaggerItem>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <StaggerItem><Card className="h-full gap-3"><CardHeader><CardTitle>Busiest agents</CardTitle></CardHeader>
                <CardContent className="px-0">{o.agents.top.length ? (
                  <Table><TableHeader><TableRow><TableHead className="pl-6">Agent</TableHead><TableHead className="text-right">Turns</TableHead><TableHead className="text-right">Failed</TableHead><TableHead className="pr-6 text-right">Tokens</TableHead></TableRow></TableHeader>
                    <TableBody>{o.agents.top.map((a) => <TableRow key={a.name}><TableCell className="pl-6 font-medium">{a.name}</TableCell><TableCell className="text-right tabular-nums">{num(a.runs)}</TableCell><TableCell className="text-right tabular-nums">{num(a.failed)}</TableCell><TableCell className="pr-6 text-right tabular-nums">{num(a.tokens)}</TableCell></TableRow>)}</TableBody></Table>
                ) : <EmptyState title="No traffic yet" />}</CardContent></Card></StaggerItem>
              <StaggerItem><Card className="h-full gap-3"><CardHeader><CardTitle>Recent turns</CardTitle></CardHeader>
                <CardContent className="px-3"><ScrollArea className="h-80">{inv.recent.length ? inv.recent.map((r, i) => (
                  <div key={i} className="hover:bg-muted/60 rounded-lg px-3 py-2 transition-colors">
                    <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{r.agent}</span><StatusBadge status={r.status} /></div>
                    <div className="text-muted-foreground text-xs">{ago(r.at)} · {ms(r.ms)}</div>
                    {r.error && <div className="text-destructive mt-0.5 line-clamp-2 text-xs">{r.error}</div>}
                  </div>)) : <EmptyState title="No turns yet" />}</ScrollArea></CardContent></Card></StaggerItem>
              <StaggerItem><Card className="h-full gap-3"><CardHeader><CardTitle>Recent changes</CardTitle><CardAction><Button variant="link" size="xs" asChild><a href="#/audit">Audit log</a></Button></CardAction></CardHeader>
                <CardContent className="px-3"><ScrollArea className="h-80">{o.audit.length ? o.audit.map((a, i) => (
                  <div key={i} className="relative py-2 pr-3 pl-6">
                    <span className="bg-brand/60 ring-background absolute top-3.5 left-2 size-2 rounded-full ring-4" />
                    {i < o.audit.length - 1 && <span className="bg-border absolute top-6 bottom-0 left-[11px] w-px" />}
                    <div className="flex items-center justify-between gap-2"><Badge variant="secondary" className="font-mono">{a.action}</Badge><span className="text-muted-foreground text-[11px]">{ago(a.at)}</span></div>
                    <div className="text-muted-foreground mt-1 truncate text-xs">{a.actor} · {a.resource_type} {a.resource_id}</div>
                  </div>)) : <EmptyState title="No changes yet" />}</ScrollArea></CardContent></Card></StaggerItem>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <StaggerItem><Card className="h-full gap-3"><CardHeader><CardTitle>Systems by kind</CardTitle></CardHeader>
                <CardContent className="flex flex-wrap gap-2">{Object.entries(o.capabilities.by_kind).map(([k, v]) => <Badge key={k} variant="brand" className="h-7 px-3 text-sm"><span className="font-semibold">{v}</span> {kindLabel(k)}</Badge>)}</CardContent></Card></StaggerItem>
              <StaggerItem><Card className="h-full gap-3"><CardHeader><CardTitle>Evaluations</CardTitle><CardAction><Button variant="link" size="xs" asChild><a href="#/evals">Open</a></Button></CardAction></CardHeader>
                <CardContent className="px-0">{o.evals.recent.length ? (
                  <Table><TableBody>{o.evals.recent.map((r, i) => <TableRow key={i}><TableCell className="pl-6 font-mono text-xs">{r.set_id}</TableCell><TableCell className="font-semibold tabular-nums">{pct(r.pass_rate)}</TableCell>
                    <TableCell>{r.is_baseline && <Badge variant="brand">baseline</Badge>} {r.regression_ok === false && <Badge variant="destructive">regressed</Badge>}</TableCell><TableCell className="text-muted-foreground pr-6 text-right text-xs">{ago(r.created_at)}</TableCell></TableRow>)}</TableBody></Table>
                ) : <EmptyState title="No evaluation runs yet" action={<Button size="sm" variant="outline" asChild><a href="#/evals">Run an evaluation</a></Button>} />}</CardContent></Card></StaggerItem>
            </div>
          </Stagger>
        );
      }}</Loaded>
    </>
  );
}
