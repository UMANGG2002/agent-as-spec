import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Boxes, Plug, Search, Settings2, Trash2, Wand2, X } from "lucide-react";
import { confirmDialog } from "@/components/confirm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Chip, CopyField, EmptyState, Loaded, MethodBadge, PageHeader, Stagger, StaggerItem, copyText, ease } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { newBuilder, stepFromTool } from "@/lib/builder";
import { json, kindLabel } from "@/lib/format";
import { go } from "@/lib/router";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

function Catalog() {
  const { who } = useSession();
  const { catalogQ, catalogCap, catalogRw, picked } = useStore((s) => s);
  const q = useQuery({ queryKey: ["catalog"], queryFn: () => api("/v1/console/catalog") });
  const max = who.max_tools_per_agent;
  const toggle = (key, on) => {
    if (on && picked.length >= max) { toast.error(`An agent can hold at most ${max} tools. Split the job across agents.`); return; }
    setState({ picked: on ? [...picked, key] : picked.filter((k) => k !== key) });
  };
  const build = () => {
    const tools = q.data || [];
    const b = newBuilder();
    b.steps = picked.map((k) => { const [cap, tool] = k.split("|"); const t = tools.find((x) => x.capability_id === cap && x.tool === tool); return t ? stepFromTool(t) : null; }).filter(Boolean);
    setState({ builder: b, picked: [] }); go("builder");
  };
  return (
    <Loaded q={q}>{(tools) => {
      const caps = [...new Set(tools.map((t) => t.capability))];
      const ql = catalogQ.toLowerCase();
      const rows = tools.filter((t) => (!ql || `${t.tool} ${t.description} ${t.path || ""} ${t.capability}`.toLowerCase().includes(ql))
        && (!catalogCap || t.capability === catalogCap) && (!catalogRw || (catalogRw === "r") === t.read_only));
      return (
        <>
          <Card className="gap-0 py-0">
            <div className="flex flex-wrap items-center gap-2 border-b p-3">
              <div className="relative w-full max-w-sm"><Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                <Input className="pl-9" placeholder="Search tools, descriptions, paths…" value={catalogQ} onChange={(e) => setState({ catalogQ: e.target.value })} /></div>
              <Select value={catalogCap || "all"} onValueChange={(v) => setState({ catalogCap: v === "all" ? "" : v })}>
                <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All systems</SelectItem>{caps.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
              <ToggleGroup value={catalogRw || "all"} onValueChange={(v) => setState({ catalogRw: v === "all" ? "" : v })}>
                <ToggleGroupItem value="all">All</ToggleGroupItem><ToggleGroupItem value="r">Read only</ToggleGroupItem><ToggleGroupItem value="w">Changes data</ToggleGroupItem>
              </ToggleGroup>
              <span className="text-muted-foreground ml-auto text-xs">{rows.length} of {tools.length} tools · max {max} per agent</span>
            </div>
            {rows.length ? (
              <div className="max-h-[640px] overflow-auto">
                <Table>
                  <TableHeader className="bg-card sticky top-0 z-10"><TableRow><TableHead className="w-10 pl-4" /><TableHead>Tool</TableHead><TableHead>System</TableHead><TableHead>Arguments</TableHead><TableHead className="pr-4">Used by</TableHead></TableRow></TableHeader>
                  <TableBody>{rows.map((t) => {
                    const key = `${t.capability_id}|${t.tool}`, on = picked.includes(key);
                    const props = Object.keys((t.input_schema || {}).properties || {}), req = new Set((t.input_schema || {}).required || []);
                    return (
                      <TableRow key={key} data-state={on ? "selected" : undefined} className="cursor-pointer" onClick={() => toggle(key, !on)}>
                        <TableCell className="pl-4" onClick={(e) => e.stopPropagation()}><Checkbox checked={on} onCheckedChange={(v) => toggle(key, !!v)} aria-label={`Pick ${t.tool}`} /></TableCell>
                        <TableCell className="max-w-md">
                          <div className="flex items-center gap-2">{t.method && <MethodBadge method={t.method} />}<span className="font-mono text-sm font-medium">{t.tool}</span></div>
                          <div className="text-muted-foreground mt-1 line-clamp-2 text-xs whitespace-normal">{t.description}</div>
                          {t.path && <div className="text-muted-foreground/70 mt-0.5 font-mono text-[11px]">{t.path}</div>}
                        </TableCell>
                        <TableCell className="text-sm">{t.capability}<div className="text-muted-foreground text-[11px]">{t.owned ? "yours" : "granted"} · {kindLabel(t.kind)}</div></TableCell>
                        <TableCell className="max-w-xs"><div className="flex flex-wrap gap-1">{props.slice(0, 6).map((p) => <Chip key={p}>{p}{req.has(p) && <span className="text-brand">*</span>}</Chip>)}{props.length > 6 && <span className="text-muted-foreground text-[11px]">+{props.length - 6}</span>}</div></TableCell>
                        <TableCell className="pr-4 text-xs">{t.used_by.length ? t.used_by.join(", ") : <span className="text-muted-foreground">–</span>}</TableCell>
                      </TableRow>);
                  })}</TableBody>
                </Table>
              </div>
            ) : <EmptyState icon={Search} title="No tools match" description="Try another search, or connect a system." />}
          </Card>
          {/* Floating selection bar */}
          <AnimatePresence>
            {picked.length > 0 && (
              <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={{ type: "spring", bounce: 0.2, duration: 0.5 }}
                className="bg-foreground text-background fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full py-2 pr-2 pl-5 shadow-2xl">
                <span className="text-sm"><motion.b key={picked.length} initial={{ scale: 1.4 }} animate={{ scale: 1 }} className="inline-block tabular-nums">{picked.length}</motion.b> / {max} tools picked</span>
                <Button size="sm" variant="ghost" className="text-background hover:bg-background/15 hover:text-background rounded-full" onClick={() => setState({ picked: [] })}><X />Clear</Button>
                <Button size="sm" className="bg-background text-foreground hover:bg-background/90 rounded-full" onClick={build}><Wand2 />Build agent</Button>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      );
    }}</Loaded>
  );
}

function Systems() {
  const { who } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["capabilities"], queryFn: () => api("/capabilities") });
  const [cfg, setCfg] = React.useState(null);
  const [publish] = useAction(async (id, visibility) => {
    await api(`/capabilities/${encodeURIComponent(id)}/publish?visibility=${visibility}`, { method: "POST" });
    qc.invalidateQueries({ queryKey: ["capabilities"] }); qc.invalidateQueries({ queryKey: ["catalog"] }); toast.success("Visibility updated");
  });
  const [remove] = useAction(async (c) => {
    const ok = await confirmDialog({ title: `Remove ${c.name}?`, destructive: true, action: "Remove system",
      description: `Its ${c.tools.length} tools, hosted MCP endpoint and any marketplace access grants are deleted. Agents that use it must be archived or edited first.` });
    if (!ok) return;
    await api(`/capabilities/${encodeURIComponent(c.id)}`, { method: "DELETE" });
    ["capabilities", "catalog", "topology", "overview"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    toast.success(`${c.name} removed`);
  });
  const config = cfg && json({ mcpServers: { [cfg.name]: { type: "http", url: `${location.origin}/v1/mcp/${cfg.id}`, headers: { Authorization: "Bearer <your access token>" } } } });
  return (
    <Loaded q={q}>{(caps) => caps.length ? (
      <>
        <Stagger className="grid gap-4 lg:grid-cols-2">{caps.map((c) => {
          const mine = c.tenant_id === who.tenant_id, mcp = `${location.origin}/v1/mcp/${c.id}`;
          return (
            <StaggerItem key={c.id}><Card className="h-full gap-4">
              <CardHeader><CardTitle className="flex items-center gap-2"><Boxes className="text-brand size-4" />{c.name}</CardTitle><CardDescription className="line-clamp-2">{c.description || "No description"}</CardDescription>
                <CardAction className="flex gap-1.5"><Badge variant="brand">{kindLabel(c.kind)}</Badge>{mine ? <Badge variant="outline" className="capitalize">{c.visibility}</Badge> : <Badge variant="info">granted</Badge>}</CardAction></CardHeader>
              <CardContent className="space-y-4">
                <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs"><span>{c.tools.length} tools</span>·<span className="font-mono">{c.id}</span>{c.vault_entry_id && <Badge variant="success">credential stored</Badge>}</div>
                <div className="space-y-1.5"><div className="text-muted-foreground text-xs">Hosted MCP endpoint (Streamable HTTP, your bearer token)</div>
                  <div className="flex gap-2"><CopyField value={mcp} className="flex-1" /><Button variant="outline" size="sm" onClick={() => setCfg(c)}><Settings2 />Client config</Button></div></div>
                <div className="flex flex-wrap gap-1">{c.tools.slice(0, 8).map((t) => <Chip key={t.name}>{t.name}</Chip>)}{c.tools.length > 8 && <span className="text-muted-foreground self-center text-xs">+{c.tools.length - 8} more</span>}</div>
                {mine && <div className="flex items-center gap-3"><span className="text-muted-foreground text-xs">Visibility</span>
                  <ToggleGroup value={c.visibility} onValueChange={(v) => publish(c.id, v)}><ToggleGroupItem value="private">Private</ToggleGroupItem><ToggleGroupItem value="marketplace">Marketplace</ToggleGroupItem></ToggleGroup>
                  <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive ml-auto" onClick={() => remove(c)}><Trash2 />Remove</Button></div>}
              </CardContent>
            </Card></StaggerItem>);
        })}</Stagger>
        <Dialog open={!!cfg} onOpenChange={(o) => !o && setCfg(null)}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader><DialogTitle>MCP client configuration</DialogTitle>
              <DialogDescription>Works with any MCP client that speaks Streamable HTTP. Use an access token for this workspace; calls run with that identity's scopes and every platform policy.</DialogDescription></DialogHeader>
            <pre className="bg-muted overflow-auto rounded-lg p-4 font-mono text-xs">{config}</pre>
            <Button onClick={() => copyText(config)}>Copy configuration</Button>
          </DialogContent>
        </Dialog>
      </>
    ) : <Card><EmptyState icon={Plug} title="No systems connected yet" action={<Button asChild><a href="#/connect">Connect a system</a></Button>} /></Card>}</Loaded>
  );
}

export default function Discover() {
  const tab = useStore((s) => s.discoverTab);
  return (
    <>
      <PageHeader title="Discover tools" description="Search every operation of every connected system, then build an agent from any mix of tools."
        actions={<Button variant="outline" size="sm" asChild><a href="#/connect"><Plug />Connect a system</a></Button>} />
      <Tabs value={tab} onValueChange={(v) => setState({ discoverTab: v })} className="gap-4">
        <TabsList><TabsTrigger value="catalog">Tool catalog</TabsTrigger><TabsTrigger value="systems">Connected systems</TabsTrigger></TabsList>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.22, ease }}>
            {tab === "catalog" ? <Catalog /> : <Systems />}
          </motion.div>
        </AnimatePresence>
      </Tabs>
    </>
  );
}
