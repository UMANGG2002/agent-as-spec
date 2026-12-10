import * as React from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/* shadcn Tabs with a sliding active indicator (motion layoutId). */
const Ctx = React.createContext({ value: null, id: "tabs" });

function Tabs({ className, value, defaultValue, onValueChange, ...props }) {
  const id = React.useId();
  const [inner, setInner] = React.useState(defaultValue);
  const cur = value ?? inner;
  return (
    <Ctx.Provider value={{ value: cur, id }}>
      <TabsPrimitive.Root
        data-slot="tabs"
        value={cur}
        onValueChange={(v) => { setInner(v); onValueChange?.(v); }}
        className={cn("flex flex-col gap-2", className)}
        {...props}
      />
    </Ctx.Provider>
  );
}

function TabsList({ className, ...props }) {
  return <TabsPrimitive.List data-slot="tabs-list" className={cn("bg-muted text-muted-foreground inline-flex h-9 w-fit items-center justify-center rounded-lg p-[3px]", className)} {...props} />;
}

function TabsTrigger({ className, children, value, ...props }) {
  const ctx = React.useContext(Ctx);
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      value={value}
      className={cn("data-[state=active]:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 text-muted-foreground hover:text-foreground relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4", className)}
      {...props}
    >
      {ctx.value === value && (
        <motion.span layoutId={`${ctx.id}-ind`} className="bg-background dark:bg-input/40 dark:border-input absolute inset-0 rounded-md border border-transparent shadow-sm" transition={{ type: "spring", bounce: 0.18, duration: 0.45 }} />
      )}
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </TabsPrimitive.Trigger>
  );
}

function TabsContent({ className, ...props }) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("flex-1 outline-none", className)} {...props} />;
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
