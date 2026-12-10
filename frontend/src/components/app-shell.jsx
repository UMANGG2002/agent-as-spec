import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { BookText, ChevronsUpDown, Code2, LogOut, Menu, Monitor, Moon, Search, Sparkles, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CommandMenu } from "@/components/command-menu";
import { Kbd, ease } from "@/components/common";
import { NAV, ROUTES } from "@/components/nav";
import { useTheme } from "@/components/theme-provider";
import { useSession } from "@/lib/session";

const MODEL = {
  live: ["Live model", "success"], demo: ["Offline demo model", "info"],
  scripted: ["Scripted model", "warning"], none: ["No model configured", "destructive"],
};

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <div className="bg-foreground text-background grid size-8 place-items-center rounded-lg shadow-sm">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 17l6-10 6 10" /><path d="M9 13h6" /></svg>
      </div>
      <div className="leading-tight">
        <div className="text-sm font-semibold tracking-tight">Agent-as-Spec</div>
        <div className="text-muted-foreground text-[11px]">Agent control plane</div>
      </div>
    </div>
  );
}

function SidebarNav({ route, onNavigate }) {
  const { pending } = useSession();
  return (
    <nav className="flex flex-col gap-5">
      {NAV.map(([group, items]) => (
        <div key={group}>
          <div className="text-muted-foreground/80 mb-1 px-3 text-[11px] font-medium tracking-wide uppercase">{group}</div>
          <div className="flex flex-col gap-0.5">
            {items.map(([id, label, Icon]) => {
              const on = route === id;
              return (
                <a key={id} href={`#/${id}`} onClick={onNavigate}
                  className={cn("group relative flex h-8 items-center gap-2.5 rounded-md px-3 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    on ? "text-sidebar-accent-foreground font-medium" : "text-muted-foreground hover:text-foreground")}>
                  {on && <motion.span layoutId="nav-active" className="bg-sidebar-accent absolute inset-0 rounded-md shadow-xs" transition={{ type: "spring", bounce: 0.15, duration: 0.5 }} />}
                  {on && <motion.span layoutId="nav-bar" className="bg-brand absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full" transition={{ type: "spring", bounce: 0.15, duration: 0.5 }} />}
                  <Icon className={cn("relative z-10 size-4 transition-transform duration-200 group-hover:scale-110", on && "text-brand")} />
                  <span className="relative z-10 truncate">{label}</span>
                  {id === "approvals" && pending > 0 && (
                    <motion.span key={pending} initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={{ type: "spring", bounce: 0.5 }}
                      className="bg-warning text-background relative z-10 ml-auto grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-semibold">{pending}</motion.span>
                  )}
                </a>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function WorkspaceCard() {
  const { who, demo } = useSession();
  const Icon = demo?.Icon || Sparkles;
  return (
    <div className="bg-background/60 flex items-center gap-3 rounded-lg border p-2.5 shadow-xs">
      <div className="grid size-9 shrink-0 place-items-center rounded-md text-white shadow-sm" style={{ background: "linear-gradient(135deg, var(--brand), color-mix(in oklab, var(--brand) 60%, black))" }}>
        <Icon className="size-4.5" />
      </div>
      <div className="min-w-0 leading-tight">
        <div className="truncate text-sm font-semibold">{demo ? demo.name : who.tenant_id}</div>
        <div className="text-muted-foreground truncate text-xs">{demo ? demo.industry : "Workspace"} · {who.limits?.tier} tier</div>
      </div>
    </div>
  );
}

function UserMenu() {
  const { who, demo, signOut } = useSession();
  const { theme, setTheme } = useTheme();
  const name = demo?.person || who.user_id;
  const initials = name.split(/[\s._@-]+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join("");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="hover:bg-sidebar-accent flex w-full items-center gap-2.5 rounded-lg p-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <Avatar className="size-8 rounded-lg"><AvatarFallback className="rounded-lg text-[11px]">{initials}</AvatarFallback></Avatar>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-medium">{name}</div>
            <div className="text-muted-foreground truncate text-xs">{demo?.role || who.user_id}</div>
          </div>
          <ChevronsUpDown className="text-muted-foreground size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-60">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">Signed in as {who.user_id}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs">Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          <DropdownMenuRadioItem value="light"><Sun />Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark"><Moon />Dark</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system"><Monitor />System</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><a href="/docs" target="_blank" rel="noopener"><Code2 />API reference</a></DropdownMenuItem>
        <DropdownMenuItem asChild><a href="/ui/classic.html"><BookText />Classic UI</a></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => signOut()}><LogOut />Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Sidebar({ route, onNavigate }) {
  return (
    <div className="flex h-full flex-col gap-5 p-3">
      <div className="pt-1"><Brand /></div>
      <WorkspaceCard />
      <div className="-mx-1 flex-1 overflow-y-auto px-1"><SidebarNav route={route} onNavigate={onNavigate} /></div>
      <UserMenu />
    </div>
  );
}

function ThemeToggle() {
  const { resolved, setTheme } = useTheme();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Toggle theme" onClick={() => setTheme(resolved === "dark" ? "light" : "dark")}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={resolved} initial={{ rotate: -90, scale: 0.5, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} exit={{ rotate: 90, scale: 0.5, opacity: 0 }} transition={{ duration: 0.2 }}>
              {resolved === "dark" ? <Moon /> : <Sun />}
            </motion.span>
          </AnimatePresence>
        </Button>
      </TooltipTrigger>
      <TooltipContent>Switch to {resolved === "dark" ? "light" : "dark"}</TooltipContent>
    </Tooltip>
  );
}

export function AppShell({ route, children }) {
  const { who, demo } = useSession();
  const [cmd, setCmd] = React.useState(false);
  const [mobile, setMobile] = React.useState(false);
  const model = MODEL[who.model] || MODEL.none;
  const page = ROUTES[route];
  return (
    <div className="bg-sidebar min-h-svh lg:grid lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-svh lg:block"><Sidebar route={route} /></aside>
      <Sheet open={mobile} onOpenChange={setMobile}>
        <SheetContent side="left" className="bg-sidebar w-72 p-0"><SheetTitle className="sr-only">Navigation</SheetTitle><Sidebar route={route} onNavigate={() => setMobile(false)} /></SheetContent>
      </Sheet>

      <div className="bg-background flex min-h-svh min-w-0 flex-col lg:my-2 lg:mr-2 lg:min-h-[calc(100svh-1rem)] lg:rounded-xl lg:border lg:shadow-sm">
        <header className="bg-background/80 sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-4 backdrop-blur-md lg:rounded-t-xl lg:px-6">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setMobile(true)} aria-label="Open navigation"><Menu /></Button>
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="text-muted-foreground hidden truncate sm:inline">{demo ? demo.name : who.tenant_id}</span>
            <span className="text-muted-foreground/50 hidden sm:inline">/</span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={route} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }} className="flex items-center gap-1.5 truncate font-medium">
                {page && <page.Icon className="text-muted-foreground size-4" />}{page?.label || ""}
              </motion.span>
            </AnimatePresence>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="outline" size="sm" className="text-muted-foreground hidden h-8 w-56 justify-start gap-2 font-normal md:flex" onClick={() => setCmd(true)}>
              <Search className="size-3.5" />Search or jump to…<span className="ml-auto"><Kbd>⌘K</Kbd></span>
            </Button>
            <Tooltip>
              <TooltipTrigger asChild><Badge variant={model[1]} className="hidden h-6 sm:inline-flex"><span className="size-1.5 animate-pulse rounded-full bg-current" />{model[0]}</Badge></TooltipTrigger>
              <TooltipContent>{who.model_name || "model"}</TooltipContent>
            </Tooltip>
            <Badge variant="outline" className="hidden h-6 xl:inline-flex">{who.environment}</Badge>
            <Badge variant="outline" className="hidden h-6 xl:inline-flex">{who.runner_mode} runner</Badge>
            <ThemeToggle />
          </div>
        </header>
        <main className="relative min-w-0 flex-1 px-4 py-6 lg:px-8 lg:py-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={route} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.14 } }} transition={{ duration: 0.32, ease }} className="mx-auto w-full max-w-[1480px]">
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <CommandMenu open={cmd} setOpen={setCmd} />
    </div>
  );
}
