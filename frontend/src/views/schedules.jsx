import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { toast } from "sonner";
import { CalendarClock, CalendarPlus, Loader2, MessageSquare, MoreHorizontal, Pause, Play, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { confirmDialog } from "@/components/confirm";
import { EmptyState, Field, Loaded, PageHeader, StatusBadge, ease } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { ago, browserTz, when } from "@/lib/format";
import { go } from "@/lib/router";
import { setState } from "@/lib/store";

const REPEAT = [["none", "Once"], ["hourly", "Hourly"], ["daily", "Daily"], ["weekdays", "Weekdays"], ["weekly", "Weekly"], ["interval", "Every N minutes"]];
function soonLocal() {
  const soon = new Date(Date.now() + 5 * 60000); soon.setSeconds(0, 0);
  return new Date(soon.getTime() - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function Schedules() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["schedules"], queryFn: () => api("/v1/schedules") });
  const targets = useQuery({ queryKey: ["targets"], queryFn: () => api("/v1/agents") });
  const name = (id) => ((targets.data || []).find((t) => t.id === id) || {}).name || id;
  const [f, setF] = React.useState({ spec_id: "spec_test_agent", text: "", run_at: soonLocal(), repeat: "none", interval_minutes: "", timezone: browserTz });
  const refresh = () => qc.invalidateQueries({ queryKey: ["schedules"] });
  const [create, creating] = useAction(async () => {
    await api("/v1/schedules", { body: { spec_id: f.spec_id, text: f.text, run_at: new Date(f.run_at).toISOString(), repeat: f.repeat, timezone: f.timezone || browserTz,
      interval_minutes: f.repeat === "interval" ? Number(f.interval_minutes) || 30 : null } });
    toast.success("Schedule created"); setF({ ...f, text: "", run_at: soonLocal() }); refresh();
  });
  const [act] = useAction(async (id, verb) => {
    const r = await api(`/v1/schedules/${encodeURIComponent(id)}/${verb}`, { method: "POST" });
    if (r?.error) toast.error(`Failed: ${r.error}`); else toast.success(verb === "run-now" ? "Sent to the agent" : "Updated");
    refresh();
  });
  const [del] = useAction(async (id) => {
    if (!(await confirmDialog({ title: "Delete this schedule?", description: "Its conversation stays; no further runs are sent.", action: "Delete", destructive: true }))) return;
    await api(`/v1/schedules/${encodeURIComponent(id)}`, { method: "DELETE" }); toast.success("Deleted"); refresh();
  });
  return (
    <>
      <PageHeader title="Schedules" description="Send a message to an agent at a set time, once or on a cadence. Each schedule keeps its own conversation, so recurring runs build on earlier ones." />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Loaded q={q}>{(rows) => (
          <Card className="py-0">{rows.length ? (
            <Table>
              <TableHeader><TableRow><TableHead className="pl-5">Schedule</TableHead><TableHead>Agent</TableHead><TableHead>Cadence</TableHead><TableHead>Next run</TableHead><TableHead>Last run</TableHead><TableHead className="pr-5" /></TableRow></TableHeader>
              <TableBody>{rows.map((s, i) => (
                <motion.tr key={s.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03, ease }} className="hover:bg-muted/50 border-b align-top transition-colors last:border-0">
                  <TableCell className="max-w-xs pl-5"><div className="font-medium">{s.title}</div><div className="text-muted-foreground line-clamp-2 text-xs whitespace-normal">{s.text}</div></TableCell>
                  <TableCell className="text-sm">{name(s.spec_id)}</TableCell>
                  <TableCell className="text-sm capitalize">{s.repeat === "interval" ? `every ${s.interval_minutes} min` : s.repeat}<div className="text-muted-foreground text-[11px] normal-case">{s.timezone}</div></TableCell>
                  <TableCell>{s.status === "active" ? <><div className="text-sm">{when(s.next_run_at)}</div><div className="text-muted-foreground text-[11px]">{ago(s.next_run_at)}</div></> : <StatusBadge status={s.status} />}</TableCell>
                  <TableCell className="text-xs">{s.runs ? <>{ago(s.last_run_at)} · {s.runs} run{s.runs === 1 ? "" : "s"}</> : <span className="text-muted-foreground">never</span>}
                    {s.last_error && <div className="text-destructive mt-0.5">{s.last_error}</div>}
                    {s.session_id && <button className="text-foreground mt-1 flex items-center gap-1 underline-offset-4 hover:underline" onClick={() => { setState({ sid: s.session_id }); go("playground"); }}><MessageSquare className="size-3" />Open conversation</button>}</TableCell>
                  <TableCell className="pr-5"><div className="flex justify-end gap-1">
                    <Button size="xs" variant="outline" onClick={() => act(s.id, "run-now")}><Send />Run now</Button>
                    <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {s.status === "active" && <DropdownMenuItem onSelect={() => act(s.id, "pause")}><Pause />Pause</DropdownMenuItem>}
                        {s.status === "paused" && <DropdownMenuItem onSelect={() => act(s.id, "resume")}><Play />Resume</DropdownMenuItem>}
                        <DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => del(s.id)}><Trash2 />Delete</DropdownMenuItem>
                      </DropdownMenuContent></DropdownMenu>
                  </div></TableCell>
                </motion.tr>))}</TableBody>
            </Table>
          ) : <EmptyState icon={CalendarClock} title="No schedules yet" description="Create one with the form." />}</Card>
        )}</Loaded>
        <Card className="gap-5 xl:sticky xl:top-20 xl:self-start">
          <CardHeader><CardTitle className="flex items-center gap-2"><CalendarPlus className="text-brand size-4" />New schedule</CardTitle><CardDescription>Runs with your access. Approvals it triggers land in the inbox.</CardDescription></CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create(); }}>
              <Field label="Agent">
                <Select value={f.spec_id} onValueChange={(v) => setF({ ...f, spec_id: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{(targets.data || []).map((t) => <SelectItem key={t.id} value={t.id}>{t.kind === "router" ? "★ Router (all agents)" : t.name}</SelectItem>)}</SelectContent></Select>
              </Field>
              <Field label="Message"><Textarea required className="min-h-24" placeholder="Check for delayed high-priority shipments and propose a fix for each." value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="First run"><Input type="datetime-local" required value={f.run_at} onChange={(e) => setF({ ...f, run_at: e.target.value })} /></Field>
                <Field label="Repeat"><Select value={f.repeat} onValueChange={(v) => setF({ ...f, repeat: v })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{REPEAT.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Every N minutes"><Input type="number" min="5" placeholder="30" disabled={f.repeat !== "interval"} value={f.interval_minutes} onChange={(e) => setF({ ...f, interval_minutes: e.target.value })} /></Field>
                <Field label="Time zone"><Input value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></Field>
              </div>
              <Button type="submit" className="w-full" disabled={creating}>{creating ? <Loader2 className="animate-spin" /> : <CalendarPlus />}Create schedule</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
