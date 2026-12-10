import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { SignedOut } from "@/lib/api";

/* Run an async handler with a pending flag; errors become a toast. */
export function useAction(fn) {
  const [pending, setPending] = useState(false);
  const ref = useRef(fn); ref.current = fn;
  const run = useCallback(async (...args) => {
    setPending(true);
    try { return await ref.current(...args); }
    catch (e) { if (!(e instanceof SignedOut)) toast.error(e.message); }
    finally { setPending(false); }
  }, []);
  return [run, pending];
}
