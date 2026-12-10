import * as React from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/* Promise-based replacements for window.confirm / window.prompt, rendered with shadcn dialogs. */
let open = () => Promise.resolve(false);
let ask = () => Promise.resolve(null);
export const confirmDialog = (opts) => open(opts);
export const promptDialog = (opts) => ask(opts);

export function DialogHost() {
  const [c, setC] = React.useState(null);
  const [p, setP] = React.useState(null);
  const [val, setVal] = React.useState("");
  open = (opts) => new Promise((resolve) => setC({ ...opts, resolve }));
  ask = (opts) => new Promise((resolve) => { setVal(opts.defaultValue || ""); setP({ ...opts, resolve }); });
  const closeC = (v) => { c?.resolve(v); setC(null); };
  const closeP = (v) => { p?.resolve(v); setP(null); };
  return (
    <>
      <AlertDialog open={!!c} onOpenChange={(o) => !o && closeC(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{c?.title}</AlertDialogTitle>
            {c?.description && <AlertDialogDescription>{c.description}</AlertDialogDescription>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => closeC(false)}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={c?.destructive ? "destructive" : "default"} onClick={() => closeC(true)}>{c?.action || "Continue"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={!!p} onOpenChange={(o) => !o && closeP(null)}>
        <DialogContent>
          <form onSubmit={(e) => { e.preventDefault(); closeP(val.trim() || null); }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{p?.title}</DialogTitle>
              {p?.description && <DialogDescription>{p.description}</DialogDescription>}
            </DialogHeader>
            <div className="grid gap-2"><Label htmlFor="prompt-input">{p?.label}</Label><Input id="prompt-input" autoFocus value={val} onChange={(e) => setVal(e.target.value)} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => closeP(null)}>Cancel</Button><Button type="submit">{p?.action || "Save"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
