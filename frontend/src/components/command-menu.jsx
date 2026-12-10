import * as React from "react";
import { LogOut, MessageSquarePlus, Monitor, Moon, Sun, Wand2 } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { NAV } from "@/components/nav";
import { useTheme } from "@/components/theme-provider";
import { go } from "@/lib/router";
import { useSession } from "@/lib/session";
import { setState } from "@/lib/store";

export function CommandMenu({ open, setOpen }) {
  const { setTheme } = useTheme();
  const { signOut } = useSession();
  React.useEffect(() => {
    const down = (e) => { if (e.key === "k" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOpen((o) => !o); } };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [setOpen]);
  const run = (fn) => { setOpen(false); fn(); };
  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Jump to a page or run an action…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem onSelect={() => run(() => { setState({ sid: null, chatTarget: "spec_test_agent" }); go("playground"); })}><MessageSquarePlus />Chat with the router</CommandItem>
          <CommandItem onSelect={() => run(() => { setState({ builder: null }); go("builder"); })}><Wand2 />New agent</CommandItem>
        </CommandGroup>
        {NAV.map(([group, items]) => (
          <CommandGroup key={group} heading={group}>
            {items.map(([id, label, Icon]) => <CommandItem key={id} value={`${group} ${label}`} onSelect={() => run(() => go(id))}><Icon />{label}</CommandItem>)}
          </CommandGroup>
        ))}
        <CommandSeparator />
        <CommandGroup heading="Preferences">
          <CommandItem onSelect={() => run(() => setTheme("light"))}><Sun />Light theme</CommandItem>
          <CommandItem onSelect={() => run(() => setTheme("dark"))}><Moon />Dark theme</CommandItem>
          <CommandItem onSelect={() => run(() => setTheme("system"))}><Monitor />System theme</CommandItem>
          <CommandItem onSelect={() => run(() => signOut())}><LogOut />Sign out<CommandShortcut>workspace</CommandShortcut></CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
