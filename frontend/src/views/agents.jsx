import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { Archive, History, MessageSquare, MoreHorizontal, Network, Pause, Pencil, Play, Plus, TriangleAlert, Waypoints } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAgentActions } from "@/components/agent-actions";
import { Chip, EmptyState, Loaded, PageHeader, StatusBadge, ease } from "@/components/common";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useSession } from "@/lib/session";
import { setState } from "@/lib/store";

export default function Agents() {
  const { who } = useSession();
  const q = useQuery({ queryKey: ["control-plane"], queryFn: () => api("/agent-specs/control-plane") });
  const sets = useQuery({ queryKey: ["eval-sets"], queryFn: () => api("/v1/evals/sets").catch(() => []) });
  const act = useAgentActions();
  const live = who.model === "live";
  const kind = (s) => (s.steps.some((x) => x.argument_mode === "model") ? "Assistant" : "Runbook");
  return (
    <>
      <PageHeader title="Agents" description="Every agent in this workspace, its lifecycle state and version history. Only active agents are routable or can start conversations."
        actions={<Button size="sm" asChild><a href="#/builder" onClick={() => setState({ builder: null })}><Plus />New agent</a></Button>} />
      <Loaded q={q}>{(plane) => {
        const active = plane.filter((a) => a.status === "active");
        return (
          <div className="space-y-4">
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease }}>
              <Card className="relative overflow-hidden py-5">
                <div className="pointer-events-none absolute inset-y-0 right-0 w-1/2 opacity-60 [mask-image:linear-gradient(to_left,black,transparent)]" style={{ background: "radial-gradient(circle at 80% 50%, color-mix(in oklab, var(--brand) 16%, transparent), transparent 60%)" }} />
                <CardContent className="relative flex flex-wrap items-center gap-4">
                  <div className="bg-foreground text-background grid size-11 place-items-center rounded-xl shadow-sm"><Waypoints className="size-5" /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-semibold">Router<span className="text-muted-foreground font-mono text-xs font-normal">spec_test_agent</span></div>
                    <div className="text-muted-foreground text-sm">Reads each request and hands it to the best of the {active.length} active agents. The single entry point for chat, schedules and integrations.</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">{active.slice(0, 6).map((a) => <Chip key={a.spec_id} className="font-sans">{a.name}</Chip>)}</div>
                  </div>
                  <div className="flex gap-2"><Button variant="outline" size="sm" asChild><a href="#/map"><Network />View map</a></Button><Button size="sm" onClick={() => act.chat("spec_test_agent")}><MessageSquare />Chat with router</Button></div>
                </CardContent>
              </Card>
            </motion.div>
            {!live && (
              <Alert variant="warning"><TriangleAlert />
                <AlertTitle>{who.model === "demo" ? "Offline demo model" : who.model === "scripted" ? "Scripted model" : "No model"} in use</AlertTitle>
                <AlertDescription>Runbooks run end to end{who.model === "demo" ? ", and so do DriveHub's car advisor, sales desk and the router" : ""}. Assistant agents and the router choose tools and arguments with a model: set GOOGLE_API_KEY (or LLM_BASE_URL + LLM_API_KEY) and restart.</AlertDescription>
              </Alert>
            )}
            <Card className="py-0">
              {plane.length ? (
                <Table>
                  <TableHeader><TableRow><TableHead className="pl-5">Agent</TableHead><TableHead>Type</TableHead><TableHead>Status</TableHead><TableHead>Version</TableHead><TableHead className="text-right">Tools</TableHead><TableHead>Gates</TableHead><TableHead>Updated</TableHead><TableHead className="pr-5 text-right" /></TableRow></TableHeader>
                  <TableBody>{plane.map((a, i) => {
                    const s = a.spec, tp = s.runtime.tool_policy || {}, gates = (tp.require_approval_before || []).length + (tp.rules || []).length, k = kind(s);
                    return (
                      <motion.tr key={a.spec_id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03, duration: 0.3, ease }} className="hover:bg-muted/50 border-b transition-colors last:border-0">
                        <TableCell className="max-w-md pl-5"><div className="font-medium">{a.name}</div><div className="text-muted-foreground line-clamp-2 text-xs whitespace-normal">{s.goal}</div></TableCell>
                        <TableCell><Badge variant={k === "Assistant" ? "brand" : "secondary"}>{k}</Badge></TableCell>
                        <TableCell><StatusBadge status={a.status} /></TableCell>
                        <TableCell className="text-sm">v{a.version}<div className="text-muted-foreground text-[11px]">{s.runtime.pattern}</div></TableCell>
                        <TableCell className="text-right tabular-nums">{s.steps.length}</TableCell>
                        <TableCell>{gates ? <Badge variant="warning">{gates}{tp.approval_channel === "inbox" ? " · inbox" : ""}</Badge> : <span className="text-muted-foreground">–</span>}</TableCell>
                        <TableCell className="text-muted-foreground text-xs">{ago(a.updated_at)}</TableCell>
                        <TableCell className="pr-5">
                          <div className="flex items-center justify-end gap-1">
                            {a.status === "active" && <Button size="xs" variant="outline" onClick={() => act.chat(a.spec_id)}><MessageSquare />Chat</Button>}
                            <Button size="xs" variant="ghost" onClick={() => act.edit(a.spec_id)}><Pencil />Edit</Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={() => act.versions(a.spec_id)}><History />Version history</DropdownMenuItem>
                                <DropdownMenuSeparator />
                                {a.status === "active"
                                  ? <DropdownMenuItem onSelect={() => act.status(a.spec_id, "paused")}><Pause />Pause</DropdownMenuItem>
                                  : <DropdownMenuItem onSelect={() => act.status(a.spec_id, "active")}><Play />{a.status === "archived" ? "Restore" : "Resume"}</DropdownMenuItem>}
                                {a.status !== "archived" && <DropdownMenuItem variant="destructive" onSelect={() => act.status(a.spec_id, "archived")}><Archive />Archive</DropdownMenuItem>}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </motion.tr>);
                  })}</TableBody>
                </Table>
              ) : <EmptyState title="No agents yet" description="Build one from any connected tool." action={<Button asChild><a href="#/builder">New agent</a></Button>} />}
            </Card>
            <p className="text-muted-foreground text-xs">{(sets.data || []).length} evaluation set(s) cover these agents. <a className="text-foreground underline underline-offset-4" href="#/evals">Run evaluations</a> before promoting a new version.</p>
          </div>
        );
      }}</Loaded>
      {act.dialog}
    </>
  );
}
