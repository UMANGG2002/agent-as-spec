import * as React from "react";
import { motion } from "motion/react";
import { ArrowRight, ChevronDown, KeyRound, Loader2, Lock, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Field, Stagger, StaggerItem, ease } from "@/components/common";
import { useTheme } from "@/components/theme-provider";
import { useAction } from "@/hooks/use-action";
import { DEMO } from "@/lib/demo";
import { useSession } from "@/lib/session";

const FEATURES = ["Connect any API or MCP server", "Compose governed agents", "Evaluate before you ship", "Approvals, schedules, audit"];

export default function SignIn() {
  const { meta, signIn, applyToken } = useSession();
  const { resolved, setTheme } = useTheme();
  const [code, setCode] = React.useState("");
  const [picking, setPicking] = React.useState(null);
  const codeRef = React.useRef(null);
  const [go, pending] = useAction(async (tenant, user) => {
    setPicking(tenant);
    try {
      if (meta?.access_code_required && !code.trim()) { codeRef.current?.focus(); throw new Error("Enter the demo access code first."); }
      await signIn(tenant, user, code.trim());
    } finally { setPicking(null); }
  });
  const [form, setForm] = React.useState({ tenant: "", user: "" });
  const [tok, setTok] = React.useState("");

  return (
    <div className="relative min-h-svh overflow-hidden">
      {/* backdrop: grid + two slow-drifting glows */}
      <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]" />
      <motion.div className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full opacity-40 blur-3xl dark:opacity-25"
        style={{ background: "radial-gradient(closest-side, #6366f1, transparent)" }}
        animate={{ x: ["-52%", "-46%", "-52%"], y: [0, 24, 0] }} transition={{ duration: 14, repeat: Infinity, ease: "easeInOut" }} />
      <motion.div className="pointer-events-none absolute top-40 -right-40 h-[420px] w-[520px] rounded-full opacity-30 blur-3xl dark:opacity-20"
        style={{ background: "radial-gradient(closest-side, #f97316, transparent)" }}
        animate={{ x: [0, -40, 0], y: [0, 30, 0] }} transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }} />

      <div className="relative mx-auto flex max-w-6xl flex-col px-6 py-8">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="bg-foreground text-background grid size-9 place-items-center rounded-lg shadow-sm">
              <svg viewBox="0 0 24 24" className="size-4.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 17l6-10 6 10" /><path d="M9 13h6" /></svg>
            </div>
            <span className="font-semibold tracking-tight">Agent-as-Spec</span>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={() => setTheme(resolved === "dark" ? "light" : "dark")} aria-label="Toggle theme">{resolved === "dark" ? <Moon /> : <Sun />}</Button>
        </header>

        <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }} className="mt-16 max-w-3xl">
          <div className="bg-background/70 text-muted-foreground mb-5 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs shadow-xs backdrop-blur">
            <span className="relative flex size-2"><span className="animate-ping-slow absolute inline-flex size-full rounded-full bg-emerald-500 opacity-70" /><span className="relative inline-flex size-2 rounded-full bg-emerald-500" /></span>
            {meta?.environment === "demo" ? "Hosted demo with sample data" : "Operator console"}
          </div>
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
            The control plane for your{" "}
            <span className="bg-gradient-to-r from-indigo-500 via-violet-500 to-orange-500 bg-clip-text text-transparent">agent workforce.</span>
          </h1>
          <p className="text-muted-foreground mt-5 max-w-2xl text-lg text-balance">
            Connect any API or MCP server, compose governed agents from its tools, evaluate them, put them live behind a router, and operate them with approvals, schedules and a full audit trail.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            {FEATURES.map((f, i) => (
              <motion.span key={f} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.06 }} className="bg-background/60 text-muted-foreground rounded-md border px-2.5 py-1 text-xs backdrop-blur">{f}</motion.span>
            ))}
          </div>
        </motion.section>

        {meta?.access_code_required && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="mt-10 max-w-md">
            <Field label="Demo access code" hint="Ask the person who shared this link.">
              <div className="relative"><Lock className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                <Input ref={codeRef} type="password" autoComplete="current-password" value={code} onChange={(e) => setCode(e.target.value)} className="bg-background/80 pl-9 backdrop-blur" placeholder="••••••••" /></div>
            </Field>
          </motion.div>
        )}

        <div className="mt-10 mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-medium">Open a demo workspace</h2>
          <span className="text-muted-foreground text-xs">Each one has its own APIs, agents and documents</span>
        </div>
        <Stagger className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {DEMO.map((d) => (
            <StaggerItem key={d.tenant}>
              <motion.button whileHover={{ y: -4 }} whileTap={{ scale: 0.98 }} transition={{ type: "spring", stiffness: 380, damping: 26 }}
                disabled={pending} onClick={() => go(d.tenant, d.user)}
                className="group bg-card/80 relative h-full w-full overflow-hidden rounded-xl border p-5 text-left shadow-sm backdrop-blur transition-shadow outline-none hover:shadow-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-70"
                style={{ "--c": d.c }}>
                <div className="pointer-events-none absolute inset-x-0 top-0 h-px opacity-0 transition-opacity group-hover:opacity-100" style={{ background: `linear-gradient(90deg, transparent, ${d.c}, transparent)` }} />
                <div className="pointer-events-none absolute -top-16 -right-16 size-40 rounded-full opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-40" style={{ background: d.c }} />
                <div className="grid size-10 place-items-center rounded-lg text-white shadow-sm" style={{ background: `linear-gradient(135deg, ${d.c}, color-mix(in oklab, ${d.c} 60%, black))` }}>
                  {picking === d.tenant ? <Loader2 className="size-5 animate-spin" /> : <d.Icon className="size-5" />}
                </div>
                <div className="mt-4 font-semibold">{d.name}</div>
                <div className="text-muted-foreground text-xs">{d.industry}</div>
                <p className="mt-3 text-sm leading-relaxed">{d.blurb}</p>
                <div className="mt-4 flex items-center justify-between text-xs">
                  <span><span className="font-medium">{d.person}</span> <span className="text-muted-foreground">· {d.role}</span></span>
                  <ArrowRight className="text-muted-foreground size-4 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
                </div>
              </motion.button>
            </StaggerItem>
          ))}
        </Stagger>

        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: 0.5, ease }}>
          <Card className="bg-card/80 mt-6 backdrop-blur">
            <CardContent className="space-y-4">
              <form className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); go(form.tenant.trim(), form.user.trim()); }}>
                <Field label="Workspace (tenant id)"><Input required pattern="[A-Za-z0-9_.\-]+" placeholder="acme" value={form.tenant} onChange={(e) => setForm({ ...form, tenant: e.target.value })} /></Field>
                <Field label="User"><Input required placeholder="you@company.com" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} /></Field>
                <Button type="submit" disabled={pending}>Open workspace<ArrowRight /></Button>
              </form>
              <Collapsible>
                <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group inline-flex items-center gap-1.5 text-xs transition-colors">
                  <KeyRound className="size-3.5" />Have an access token from your identity provider?<ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (tok.trim()) applyToken(tok); }}>
                    <Input placeholder="eyJhbGciOi…" value={tok} onChange={(e) => setTok(e.target.value)} className="font-mono text-xs" />
                    <Button type="submit" variant="outline">Use token</Button>
                  </form>
                </CollapsibleContent>
              </Collapsible>
              <p className="text-muted-foreground text-xs">
                {meta?.environment === "demo" ? "Hosted demo: sample data, sample backends, sign-in protected by an access code." : "Workspace sign-in uses the development token endpoint, which exists only in local and test environments."} Production deployments sign in through your identity provider.
              </p>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
