import * as React from "react";
import { animate, motion, useInView } from "motion/react";
import { toast } from "sonner";
import { Check, Copy, Inbox, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

export const ease = [0.22, 1, 0.36, 1];

/* ------------------------------------------------------------ motion helpers */
const staggerParent = { hidden: {}, show: { transition: { staggerChildren: 0.045, delayChildren: 0.02 } } };
const staggerChild = { hidden: { opacity: 0, y: 10, filter: "blur(2px)" }, show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.42, ease } } };

export function Stagger({ className, children, as = "div", ...props }) {
  const Comp = motion[as];
  return <Comp className={className} variants={staggerParent} initial="hidden" animate="show" {...props}>{children}</Comp>;
}
export function StaggerItem({ className, children, as = "div", ...props }) {
  const Comp = motion[as];
  return <Comp className={className} variants={staggerChild} {...props}>{children}</Comp>;
}

export function AnimatedNumber({ value, format = (v) => Math.round(v).toLocaleString() }) {
  const ref = React.useRef(null);
  const inView = useInView(ref, { once: true });
  const prev = React.useRef(0);
  React.useEffect(() => {
    if (!inView || value == null || Number.isNaN(Number(value))) return;
    const c = animate(prev.current, Number(value), { duration: 0.9, ease, onUpdate: (v) => { if (ref.current) ref.current.textContent = format(v); } });
    prev.current = Number(value);
    return () => c.stop();
  }, [value, inView, format]);
  return <span ref={ref} className="tabular-nums">{value == null ? "–" : format(0)}</span>;
}

/* ------------------------------------------------------------ page chrome */
export function PageHeader({ title, description, actions, eyebrow }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 max-w-3xl">
        {eyebrow && <div className="text-brand mb-1.5 text-xs font-semibold tracking-wider uppercase">{eyebrow}</div>}
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed text-balance">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.35, ease }}
      className={cn("flex flex-col items-center justify-center gap-2 px-6 py-10 text-center", className)}>
      <div className="bg-muted text-muted-foreground mb-1 grid size-10 place-items-center rounded-full"><Icon className="size-5" /></div>
      <div className="text-sm font-medium">{title}</div>
      {description && <div className="text-muted-foreground max-w-sm text-sm">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </motion.div>
  );
}

export function ErrorState({ error, retry }) {
  return <Card className="py-0"><EmptyState icon={TriangleAlert} title="Could not load this page" description={error?.message} action={retry && <Button variant="outline" size="sm" onClick={retry}>Try again</Button>} /></Card>;
}

export function PageSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2"><Skeleton className="h-7 w-56" /><Skeleton className="h-4 w-[28rem] max-w-full" /></div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
      <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-72 rounded-xl lg:col-span-2" /><Skeleton className="h-72 rounded-xl" /></div>
    </div>
  );
}

/* Render a react-query result: skeleton while loading, error card on failure. */
export function Loaded({ q, children, skeleton = <PageSkeleton /> }) {
  if (q.isLoading) return skeleton;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return children(q.data);
}

/* ------------------------------------------------------------ small pieces */
const STATUS = {
  succeeded: "success", active: "success", approved: "success", completed: "success", live: "success",
  pending: "warning", paused: "warning", awaiting_input: "warning", awaiting_approval: "warning",
  queued: "info", running: "info", failed: "destructive", denied: "destructive", expired: "destructive",
};
export function StatusBadge({ status, className }) {
  const v = STATUS[status] || "secondary";
  return (
    <Badge variant={v} className={cn("capitalize", className)}>
      <span className={cn("size-1.5 rounded-full bg-current", (status === "running" || status === "active") && "animate-pulse")} />
      {String(status || "").replaceAll("_", " ")}
    </Badge>
  );
}

const METHOD = { GET: "text-info bg-info/10", POST: "text-success bg-success/10", PUT: "text-warning bg-warning/12", PATCH: "text-warning bg-warning/12", DELETE: "text-destructive bg-destructive/10" };
export function MethodBadge({ method }) {
  return <span className={cn("inline-flex h-5 min-w-11 items-center justify-center rounded px-1.5 font-mono text-[10px] font-semibold", METHOD[method] || "bg-muted text-muted-foreground")}>{method || "MCP"}</span>;
}

export function Chip({ className, children, ...props }) {
  return <span className={cn("bg-muted text-muted-foreground inline-flex h-6 items-center rounded-md px-2 font-mono text-[11px]", className)} {...props}>{children}</span>;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast.success("Copied to clipboard"); } catch { window.prompt("Copy:", text); }
}

export function CopyField({ value, className }) {
  const [done, setDone] = React.useState(false);
  return (
    <div className={cn("bg-muted/60 flex min-w-0 items-center gap-1 rounded-md border py-1 pr-1 pl-3", className)}>
      <code className="min-w-0 flex-1 truncate font-mono text-xs" title={value}>{value}</code>
      <Button variant="ghost" size="icon-sm" className="size-7" aria-label="Copy"
        onClick={async () => { await copyText(value); setDone(true); setTimeout(() => setDone(false), 1400); }}>
        <motion.span key={done ? "y" : "n"} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>{done ? <Check className="text-success" /> : <Copy />}</motion.span>
      </Button>
    </div>
  );
}

export function Field({ label, hint, className, children, htmlFor }) {
  return (
    <div className={cn("grid gap-2", className)}>
      {label && <Label htmlFor={htmlFor} className="text-muted-foreground text-xs font-medium">{label}</Label>}
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

export function KpiCard({ icon: Icon, label, value, format, sub, className, accent }) {
  return (
    <Card className={cn("group relative gap-0 overflow-hidden py-5 transition-shadow hover:shadow-md", className)}>
      <div className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-100" style={{ background: "color-mix(in oklab, var(--brand) 22%, transparent)" }} />
      <div className="flex items-start justify-between gap-3 px-5">
        <div className="text-muted-foreground text-xs font-medium">{label}</div>
        {Icon && <div className={cn("grid size-8 place-items-center rounded-lg", accent ? "bg-brand/12 text-brand" : "bg-muted text-muted-foreground")}><Icon className="size-4" /></div>}
      </div>
      <div className="mt-1 px-5 text-3xl font-semibold tracking-tight">
        {typeof value === "number" ? <AnimatedNumber value={value} format={format} /> : value}
      </div>
      {sub && <div className="text-muted-foreground mt-1.5 px-5 text-xs">{sub}</div>}
    </Card>
  );
}

export function Meter({ value, className, tone = "brand" }) {
  const color = { brand: "bg-brand", success: "bg-success", warning: "bg-warning", primary: "bg-primary" }[tone];
  return (
    <div className={cn("bg-muted h-1.5 w-full overflow-hidden rounded-full", className)}>
      <motion.div className={cn("h-full rounded-full", color)} initial={{ width: 0 }} animate={{ width: `${Math.max(0, Math.min(100, value))}%` }} transition={{ duration: 0.8, ease }} />
    </div>
  );
}

export function Kbd({ children }) {
  return <kbd className="bg-muted text-muted-foreground pointer-events-none inline-flex h-5 items-center gap-1 rounded border px-1.5 font-mono text-[10px] font-medium select-none">{children}</kbd>;
}
