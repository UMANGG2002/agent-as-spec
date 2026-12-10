import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronRight, History, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { confirmDialog } from "@/components/confirm";
import { api } from "@/lib/api";
import { builderFromSpec } from "@/lib/builder";
import { json, when } from "@/lib/format";
import { go } from "@/lib/router";
import { setState } from "@/lib/store";

/* Lifecycle actions shared by the Agents table and the Agent map. */
export function useAgentActions() {
  const qc = useQueryClient();
  const [versionsFor, setVersionsFor] = React.useState(null);
  const chat = (specId) => { setState({ chatTarget: specId, sid: null }); go("playground"); };
  const edit = async (specId) => {
    const plane = await qc.fetchQuery({ queryKey: ["control-plane"], queryFn: () => api("/agent-specs/control-plane") });
    const a = plane.find((x) => x.spec_id === specId);
    if (a) { setState({ builder: builderFromSpec(a.spec) }); go("builder"); }
  };
  const status = async (specId, value) => {
    const verb = { paused: "Pause", archived: "Archive", active: "Activate" }[value];
    if (value !== "active" && !(await confirmDialog({ title: `${verb} this agent?`, description: "It stops taking new conversations and drops out of the router.", action: verb, destructive: value === "archived" }))) return;
    try {
      await api(`/agent-specs/${encodeURIComponent(specId)}/status`, { body: { status: value } });
      toast.success(value === "active" ? "Activated" : `${verb}d`); qc.invalidateQueries();
    } catch (e) { toast.error(e.message); }
  };
  const dialog = <VersionsDialog specId={versionsFor} onClose={() => setVersionsFor(null)} />;
  return { chat, edit, status, versions: setVersionsFor, dialog };
}

function VersionsDialog({ specId, onClose }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["versions", specId], enabled: !!specId, queryFn: () => api(`/agent-specs/${encodeURIComponent(specId)}/versions`) });
  const rollback = async (v) => {
    try {
      const r = await api(`/agent-specs/${encodeURIComponent(specId)}/rollback`, { body: { version: v } });
      toast.success(`Restored as v${r.version}`); qc.invalidateQueries(); onClose();
    } catch (e) { toast.error(e.message); }
  };
  const versions = q.data || [];
  return (
    <Dialog open={!!specId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><History className="size-4" />Version history{versions[0] ? ` · ${versions[0].name}` : ""}</DialogTitle>
          <DialogDescription>Every approval is an immutable version. Restoring creates a new version from an old one.</DialogDescription></DialogHeader>
        <ScrollArea className="max-h-[60vh] pr-3">
          {q.isLoading ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div> : (
            <div className="relative space-y-3 pl-5">
              <span className="bg-border absolute top-2 bottom-2 left-[5px] w-px" />
              {versions.map((v, i) => (
                <div key={v.version} className="relative">
                  <span className={`ring-background absolute top-4 -left-5 size-2.5 rounded-full ring-4 ${i === 0 ? "bg-success" : "bg-muted-foreground/40"}`} />
                  <div className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2"><span className="font-semibold">v{v.version}</span>{i === 0 && <Badge variant="success">current</Badge>}
                        <span className="text-muted-foreground text-xs">approved by {v.approved_by} · {when(v.created_at)}</span></div>
                      {i > 0 && <Button size="xs" variant="outline" onClick={() => rollback(v.version)}><RotateCcw />Restore as v{versions[0].version + 1}</Button>}
                    </div>
                    <div className="text-muted-foreground mt-1 text-xs">{v.steps.length} steps · {v.runtime.pattern} · {(v.runtime.tool_policy.rules || []).length} rules</div>
                    <Collapsible>
                      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group mt-2 flex items-center gap-1 text-xs"><ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />Instruction and steps</CollapsibleTrigger>
                      <CollapsibleContent>
                        <pre className="bg-muted mt-2 rounded-md p-3 text-xs whitespace-pre-wrap">{v.instruction}</pre>
                        <pre className="bg-muted text-muted-foreground mt-2 rounded-md p-3 font-mono text-[11px] whitespace-pre-wrap">{json(v.steps.map((s) => ({ step: s.step_id, tool: s.tool_name, mode: s.argument_mode, arguments: s.arguments })))}</pre>
                      </CollapsibleContent>
                    </Collapsible>
                  </div>
                </div>))}
            </div>)}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
