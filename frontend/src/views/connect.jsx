import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { ArrowRight, Bot, FileJson, Loader2, Network, ShieldCheck, Workflow } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Field, PageHeader, Stagger, StaggerItem, ease } from "@/components/common";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { go } from "@/lib/router";
import { useSession } from "@/lib/session";
import { setState, useStore } from "@/lib/store";

const STEPS = [
  [FileJson, "Parse", "Each operation becomes a tool with its JSON schema; $refs are resolved and request bodies flattened."],
  [ShieldCheck, "Govern", "Calls go through guardrails, approval rules, idempotency, a circuit breaker and tracing."],
  [Network, "Reach", "Agents call it, and so can any MCP client at /v1/mcp/<id>."],
];

export default function Connect() {
  const { who } = useSession();
  const qc = useQueryClient();
  const kind = useStore((s) => s.connectKind);
  const [f, setF] = React.useState({ name: "", spec_url: "", spec: "", base_url: "", auth_header_name: "Authorization", auth_value: "", marketplace: false, sse_url: "", description: "", agent_base_url: "" });
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const done = (cap, what) => {
    qc.invalidateQueries({ queryKey: ["catalog"] }); qc.invalidateQueries({ queryKey: ["capabilities"] });
    setState({ catalogCap: cap.name, catalogQ: "", catalogRw: "", discoverTab: "catalog" });
    toast.success(`${cap.name}: ${cap.tools.length} ${what}`, { description: "MCP endpoint ready" }); go("discover");
  };
  const [submit, pending] = useAction(async () => {
    if (kind === "openapi") {
      const body = { name: f.name, auth_header_name: f.auth_header_name || "Authorization", visibility: f.marketplace ? "marketplace" : "private" };
      if (f.spec.trim()) { try { body.spec = JSON.parse(f.spec); } catch { throw new Error("Paste the spec as JSON (or give its URL instead)."); } }
      else if (f.spec_url) body.spec_url = f.spec_url.trim(); else throw new Error("Give a spec URL or paste the spec.");
      if (f.base_url) body.base_url = f.base_url.trim(); if (f.auth_value) body.auth_value = f.auth_value;
      done(await api("/capabilities/openapi", { body }), "tools");
    } else if (kind === "mcp") {
      done(await api("/capabilities/mcp", { body: { name: f.name, sse_url: f.sse_url, description: f.description } }), "tools");
    } else {
      done(await api("/capabilities/agent-card", { body: { agent_base_url: f.agent_base_url } }), "skills");
    }
  });
  const demoSpecs = who.demo ? ["automotive", "ecommerce", "lending", "logistics"].map((n) => `${location.origin}/demo-apis/${n}/openapi.json`) : [];
  const use = (u) => setF((x) => ({ ...x, spec_url: u, name: x.name || u.split("/").slice(-2)[0].replace(/^\w/, (c) => c.toUpperCase()) + " API" }));

  return (
    <>
      <PageHeader title="Connect a system" description="Bring in a REST API from its OpenAPI spec, a native MCP server or an A2A agent. Every operation becomes a governed tool and gets a hosted MCP endpoint." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <ToggleGroup value={kind} onValueChange={(v) => setState({ connectKind: v })}>
              <ToggleGroupItem value="openapi"><FileJson />OpenAPI / REST</ToggleGroupItem>
              <ToggleGroupItem value="mcp"><Workflow />MCP server</ToggleGroupItem>
              <ToggleGroupItem value="a2a"><Bot />A2A agent</ToggleGroupItem>
            </ToggleGroup>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={kind} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.22, ease }} className="space-y-4">
                  {kind === "openapi" && <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Name"><Input required placeholder="Orders API" value={f.name} onChange={set("name")} /></Field>
                      <Field label="OpenAPI spec URL"><Input placeholder="https://api.example.com/openapi.json" value={f.spec_url} onChange={set("spec_url")} /></Field>
                    </div>
                    <Field label="…or paste the spec (JSON)"><Textarea className="min-h-28 font-mono text-xs" placeholder='{ "openapi": "3.1.0", … }' value={f.spec} onChange={set("spec")} /></Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label="Base URL"><Input placeholder="from the spec's servers" value={f.base_url} onChange={set("base_url")} /></Field>
                      <Field label="Auth header"><Input value={f.auth_header_name} onChange={set("auth_header_name")} /></Field>
                      <Field label="Credential (stored encrypted)"><Input type="password" autoComplete="off" placeholder="Bearer sk_live_…" value={f.auth_value} onChange={set("auth_value")} /></Field>
                    </div>
                    <p className="text-muted-foreground text-xs">Without a credential, calls carry a short-lived delegated platform token your API can verify against <code className="font-mono">/.well-known/jwks.json</code>.</p>
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <Label className="font-normal"><Checkbox checked={f.marketplace} onCheckedChange={(v) => setF({ ...f, marketplace: !!v })} />Publish to the marketplace</Label>
                      <Button type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <ArrowRight />}Connect and convert to MCP</Button>
                    </div>
                  </>}
                  {kind === "mcp" && <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Name"><Input required value={f.name} onChange={set("name")} /></Field>
                      <Field label="MCP server URL (Streamable HTTP or SSE)"><Input required placeholder="https://mcp.example.com/mcp" value={f.sse_url} onChange={set("sse_url")} /></Field>
                    </div>
                    <Field label="Description"><Input value={f.description} onChange={set("description")} /></Field>
                    <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <ArrowRight />}Connect MCP server</Button></div>
                  </>}
                  {kind === "a2a" && <>
                    <Field label="Agent base URL (serves /.well-known/agent-card.json)"><Input required placeholder="https://agents.example.com/triage" value={f.agent_base_url} onChange={set("agent_base_url")} /></Field>
                    <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <ArrowRight />}Connect A2A agent</Button></div>
                  </>}
                </motion.div>
              </AnimatePresence>
            </form>
          </CardContent>
        </Card>
        <div className="space-y-4">
          <Card className="gap-4"><CardHeader><CardTitle>What happens</CardTitle></CardHeader>
            <CardContent><Stagger className="relative space-y-5">
              <span className="bg-border absolute top-4 bottom-4 left-4 w-px" />
              {STEPS.map(([Icon, t, d], i) => (
                <StaggerItem key={t} className="relative flex gap-3">
                  <div className="bg-background text-brand relative grid size-8 shrink-0 place-items-center rounded-full border shadow-xs"><Icon className="size-4" /></div>
                  <div><div className="text-sm font-medium">{i + 1}. {t}</div><div className="text-muted-foreground text-xs leading-relaxed">{d}</div></div>
                </StaggerItem>))}
            </Stagger></CardContent></Card>
          {demoSpecs.length > 0 && (
            <Card className="gap-4"><CardHeader><CardTitle className="flex items-center gap-2">Sample backends <Badge variant="warning">demo</Badge></CardTitle>
              <CardDescription>Documented mock APIs for the four demo companies. Interactive docs at the same path with /docs.</CardDescription></CardHeader>
              <CardContent className="space-y-2">{demoSpecs.map((u) => (
                <div key={u} className="bg-muted/50 flex items-center gap-2 rounded-md border py-1 pr-1 pl-3">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs">{u.replace(location.origin, "")}</code>
                  <Button size="xs" variant="outline" onClick={() => { setState({ connectKind: "openapi" }); use(u); }}>Use</Button>
                </div>))}
              </CardContent></Card>
          )}
        </div>
      </div>
    </>
  );
}
