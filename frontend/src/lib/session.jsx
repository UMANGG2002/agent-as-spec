import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, setOnExpired, tokenStore } from "@/lib/api";
import { demoFor } from "@/lib/demo";
import { resetState } from "@/lib/store";

const Ctx = React.createContext(null);

export function SessionProvider({ children }) {
  const qc = useQueryClient();
  const [token, setToken] = React.useState(tokenStore.get());
  React.useEffect(() => tokenStore.subscribe(setToken), []);

  const meta = useQuery({ queryKey: ["meta"], queryFn: () => api("/v1/console/meta").catch(() => null), staleTime: Infinity });
  const who = useQuery({ queryKey: ["whoami", token], queryFn: () => api("/v1/console/whoami"), enabled: !!token, staleTime: 60_000, retry: false });
  const pending = useQuery({
    queryKey: ["pending-count"], enabled: !!token && !!who.data, refetchInterval: 15_000,
    queryFn: async () => (await api("/approvals?status=pending")).length,
  });

  const signOut = React.useCallback((message) => {
    tokenStore.set(null); resetState(); qc.clear();
    if (message) toast(message);
  }, [qc]);
  React.useEffect(() => setOnExpired(() => signOut("Your session expired. Sign in again.")), [signOut]);
  React.useEffect(() => { if (who.error && token) { toast.error(who.error.message); tokenStore.set(null); } }, [who.error, token]);

  const signIn = React.useCallback(async (tenant, user, accessCode = "") => {
    if (meta.data?.access_code_required && !accessCode) throw new Error("Enter the demo access code first.");
    const r = await api("/auth/dev-token", { body: { tenant_id: tenant, user_id: user, scopes: ["*"], access_code: accessCode } });
    qc.clear(); resetState(); tokenStore.set(r.access_token);
    if (location.hash && location.hash !== "#/map") history.replaceState(null, "", "#/map");
  }, [meta.data, qc]);

  const applyToken = React.useCallback((t) => { qc.clear(); resetState(); tokenStore.set(t.trim()); }, [qc]);

  const demo = who.data ? demoFor(who.data.tenant_id) : null;
  React.useLayoutEffect(() => { document.documentElement.style.setProperty("--brand", demo ? demo.c : "#4f46e5"); }, [demo]);

  const value = { token, meta: meta.data, who: who.data, loadingWho: !!token && who.isLoading, pending: pending.data || 0, demo, signIn, signOut, applyToken };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useSession = () => React.useContext(Ctx);
