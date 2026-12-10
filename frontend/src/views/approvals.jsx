import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Check, Inbox, Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, Loaded, Meter, PageHeader, StatusBadge, ease } from "@/components/common";
import { api } from "@/lib/api";
import { ago, json, pct, when } from "@/lib/format";
import { setState, useStore } from "@/lib/store";

function ApprovalCard({ a }) {
  const qc = useQueryClient();
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(null);
  const decide = async (approve) => {
    setBusy(approve ? "y" : "n");
    try {
      await api(`/approvals/${encodeURIComponent(a.approval_id)}/decide`, { body: { approve, note } });
      toast.success(approve ? "Approved" : "Denied", { description: `${a.tool_name} · decision recorded` });
      qc.invalidateQueries({ queryKey: ["approvals"] }); qc.invalidateQueries({ queryKey: ["pending-count"] });
    } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };
  return (
    <Card className="h-full gap-4">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 font-mono text-sm">{a.tool_name}<StatusBadge status={a.status} />{a.channel === "inbox" && <Badge variant="info">inbox only</Badge>}</CardTitle>
        <CardDescription className="text-xs">{a.spec_name} · step {a.step_id} · requested by {a.requested_by} · {ago(a.requested_at)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <div><div className="text-muted-foreground mb-1 text-xs">Why</div><div className="text-sm">{(a.reasons || []).join("; ") || "Policy requires sign-off"}</div></div>
        <div><div className="text-muted-foreground mb-1 text-xs">Arguments</div><pre className="bg-muted max-h-48 overflow-auto rounded-md p-3 font-mono text-[11px]">{json(a.arguments)}</pre></div>
        {a.confidence != null && (
          <div className="space-y-1.5"><div className="flex justify-between text-xs"><span className="text-muted-foreground">Confidence</span><span className="font-semibold">{pct(a.confidence)}</span></div>
            <Meter value={a.confidence * 100} tone={a.confidence < 0.6 ? "warning" : "success"} />
            {(a.confidence_factors || []).length > 0 && <div className="text-muted-foreground text-xs">{a.confidence_factors.map((f) => f.reason || f.name || JSON.stringify(f)).join("; ")}</div>}</div>
        )}
        <div className="mt-auto">
          {a.status === "pending" ? (
            <div className="flex gap-2">
              <Input placeholder="Note for the record (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <Button variant="success" disabled={!!busy} onClick={() => decide(true)}>{busy === "y" ? <Loader2 className="animate-spin" /> : <Check />}Approve</Button>
              <Button variant="outline" className="text-destructive hover:text-destructive" disabled={!!busy} onClick={() => decide(false)}>{busy === "n" ? <Loader2 className="animate-spin" /> : <X />}Deny</Button>
            </div>
          ) : (
            <div className="text-muted-foreground border-t pt-3 text-xs">Decided by {a.decided_by || "–"} via {a.decided_via || "–"} · {when(a.decided_at)}{a.note && <> · “{a.note}”</>}</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function Approvals() {
  const filter = useStore((s) => s.approvalFilter);
  const q = useQuery({ queryKey: ["approvals", filter], placeholderData: (p) => p, refetchInterval: filter === "pending" ? 15_000 : false,
    queryFn: () => api(`/approvals?status=${filter === "all" ? "" : filter}`) });
  return (
    <>
      <PageHeader title="Approvals" description="Calls your policies paused for a person. The first decision is final; an approval lets exactly that call (same arguments) run once." />
      <Tabs value={filter} onValueChange={(v) => setState({ approvalFilter: v })} className="mb-4">
        <TabsList>{["pending", "approved", "denied", "expired", "all"].map((f) => <TabsTrigger key={f} value={f} className="capitalize">{f}</TabsTrigger>)}</TabsList>
      </Tabs>
      <Loaded q={q}>{(rows) => rows.length ? (
        <motion.div layout className="grid gap-4 lg:grid-cols-2">
          <AnimatePresence mode="popLayout" initial={false}>
            {rows.map((a, i) => (
              <motion.div key={a.approval_id} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.03, duration: 0.35, ease } }} exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.2 } }}>
                <ApprovalCard a={a} />
              </motion.div>))}
          </AnimatePresence>
        </motion.div>
      ) : <Card><EmptyState icon={Inbox} title={filter === "pending" ? "Inbox zero" : "Nothing here"} description="Requests appear when an agent's policy pauses a call." /></Card>}</Loaded>
    </>
  );
}
