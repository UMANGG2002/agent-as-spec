import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { toast } from "sonner";
import { Building2, Check, Search, Send, Store, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Chip, EmptyState, Loaded, PageHeader, Stagger, StaggerItem, StatusBadge } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

export default function Market() {
  const { who } = useSession();
  const qc = useQueryClient();
  const term = useStore((s) => s.marketQ);
  const [text, setText] = React.useState(term);
  const q = useQuery({ queryKey: ["market", term], placeholderData: (p) => p, queryFn: async () => {
    const [found, reqs, mine] = await Promise.all([api(`/marketplace/discover?limit=100&q=${encodeURIComponent(term)}`), api("/marketplace/grants/requests"), api("/capabilities")]);
    return { found, reqs, mine };
  } });
  const [request] = useAction(async (id) => { await api("/marketplace/grants", { body: { capability_id: id } }); toast.success("Access requested"); qc.invalidateQueries({ queryKey: ["market"] }); });
  const [decide] = useAction(async (id, approve) => {
    await api(`/marketplace/grants/${encodeURIComponent(id)}/decide`, { body: { approve } });
    toast.success(approve ? "Access granted" : "Request denied"); qc.invalidateQueries({ queryKey: ["market"] }); qc.invalidateQueries({ queryKey: ["catalog"] });
  });
  return (
    <>
      <PageHeader title="Marketplace" description="Publish your systems to other workspaces and use theirs. Access is always requested and granted per capability, and every decision is audited." />
      <Loaded q={q}>{({ found, reqs, mine }) => {
        const visible = new Set(mine.map((c) => c.id));
        const names = Object.fromEntries([...mine, ...found.map((f) => f.capability || f)].map((c) => [c.id, c.name]));
        const outgoing = Object.fromEntries((reqs.outgoing || []).map((g) => [g.capability_id, g.status]));
        return (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-4">
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setState({ marketQ: text }); }}>
                <div className="relative flex-1"><Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" /><Input className="pl-9" placeholder="Search published capabilities…" value={text} onChange={(e) => setText(e.target.value)} /></div>
                <Button type="submit" variant="secondary">Search</Button>
              </form>
              {found.length ? (
                <Stagger className="grid gap-4 md:grid-cols-2">{found.map((f) => {
                  const c = f.capability || f, own = c.tenant_id === who.tenant_id, state = own ? "yours" : visible.has(c.id) ? "granted" : outgoing[c.id];
                  return (
                    <StaggerItem key={c.id}><motion.div whileHover={{ y: -2 }} transition={{ type: "spring", stiffness: 400, damping: 30 }} className="h-full">
                      <Card className="h-full gap-3 transition-shadow hover:shadow-md">
                        <CardHeader><div className="flex items-start justify-between gap-3">
                          <div className="min-w-0"><CardTitle className="truncate">{c.name}</CardTitle><div className="text-muted-foreground mt-1 flex items-center gap-1 text-xs"><Building2 className="size-3" />{c.tenant_id}</div></div>
                          {own ? <Badge variant="brand">yours</Badge> : state === "granted" || state === "approved" ? <Badge variant="success"><Check />access granted</Badge>
                            : state === "pending" ? <Badge variant="warning">requested</Badge> : <Button size="xs" onClick={() => request(c.id)}><Send />Request access</Button>}
                        </div></CardHeader>
                        <CardContent className="space-y-3"><p className="text-muted-foreground line-clamp-2 text-sm">{c.description}</p>
                          <div className="flex flex-wrap gap-1">{c.tools.slice(0, 6).map((t) => <Chip key={t.name}>{t.name}</Chip>)}{c.tools.length > 6 && <span className="text-muted-foreground self-center text-xs">+{c.tools.length - 6}</span>}</div></CardContent>
                      </Card>
                    </motion.div></StaggerItem>);
                })}</Stagger>
              ) : <Card><EmptyState icon={Store} title="Nothing published yet" description="Publish one of your systems from Discover → Connected systems." /></Card>}
            </div>
            <div className="space-y-4">
              <Card className="gap-3"><CardHeader><CardTitle>Requests for your systems</CardTitle></CardHeader>
                <CardContent className="space-y-2">{(reqs.incoming || []).length ? reqs.incoming.map((g) => (
                  <div key={g.grant_id} className="rounded-lg border p-3">
                    <div className="flex items-center justify-between gap-2"><span className="font-medium">{g.grantee_tenant_id}</span><StatusBadge status={g.status} /></div>
                    <div className="text-muted-foreground text-xs">wants {names[g.capability_id] || g.capability_id} · {ago(g.requested_at)}</div>
                    {g.status === "pending" && <div className="mt-2.5 flex gap-2"><Button size="xs" variant="success" onClick={() => decide(g.grant_id, true)}><Check />Approve</Button><Button size="xs" variant="outline" className="text-destructive" onClick={() => decide(g.grant_id, false)}><X />Deny</Button></div>}
                  </div>)) : <EmptyState title="No requests" />}</CardContent></Card>
              <Card className="gap-3"><CardHeader><CardTitle>Your requests</CardTitle></CardHeader>
                <CardContent className="space-y-2">{(reqs.outgoing || []).length ? reqs.outgoing.map((g) => (
                  <div key={g.grant_id || g.capability_id} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                    <span className="min-w-0 truncate">{names[g.capability_id] || g.capability_id} <span className="text-muted-foreground">from {g.grantor_tenant_id}</span></span><StatusBadge status={g.status} /></div>)) : <EmptyState title="None" />}</CardContent></Card>
            </div>
          </div>
        );
      }}</Loaded>
    </>
  );
}
