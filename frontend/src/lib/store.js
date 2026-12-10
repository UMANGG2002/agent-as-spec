import { useSyncExternalStore } from "react";

/* Tiny global store for UI state that must survive route changes:
   the open conversation, the builder draft, picked tools, filters. */
let state = {
  chatTarget: "spec_test_agent", sid: null,
  builder: null, picked: [],
  discoverTab: "catalog", catalogQ: "", catalogCap: "", catalogRw: "",
  connectKind: "openapi", approvalFilter: "pending", auditFilter: "", evalSet: null, evalSel: null,
  marketQ: "", kbQ: "", mapSel: "router", mapQ: "", mapInactive: true,
};
const subs = new Set();

export const getState = () => state;
export function setState(patch) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  subs.forEach((fn) => fn());
}
export function resetState() { setState({ sid: null, builder: null, picked: [], evalSet: null, evalSel: null, mapSel: "router" }); }
export function useStore(sel) {
  return useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn); }, () => sel(state));
}
