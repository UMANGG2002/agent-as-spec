import * as React from "react";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/* shadcn ToggleGroup, segmented style, with a sliding active pill (motion layoutId). */
const Ctx = React.createContext({ value: null, id: "tg" });

function ToggleGroup({ className, children, value, onValueChange, ...props }) {
  const id = React.useId();
  return (
    <Ctx.Provider value={{ value, id }}>
      <ToggleGroupPrimitive.Root
        data-slot="toggle-group"
        type="single"
        value={value}
        onValueChange={(v) => v && onValueChange?.(v)}
        className={cn("bg-muted text-muted-foreground inline-flex h-9 w-fit items-center rounded-lg p-[3px]", className)}
        {...props}
      >
        {children}
      </ToggleGroupPrimitive.Root>
    </Ctx.Provider>
  );
}

function ToggleGroupItem({ className, children, value, ...props }) {
  const ctx = React.useContext(Ctx);
  const on = ctx.value === value;
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      value={value}
      className={cn("relative inline-flex h-full flex-1 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:text-foreground hover:text-foreground [&_svg]:size-4", className)}
      {...props}
    >
      {on && <motion.span layoutId={`${ctx.id}-pill`} className="bg-background dark:bg-input/40 absolute inset-0 rounded-md shadow-sm" transition={{ type: "spring", bounce: 0.18, duration: 0.45 }} />}
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </ToggleGroupPrimitive.Item>
  );
}

export { ToggleGroup, ToggleGroupItem };
