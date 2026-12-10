import { useSyncExternalStore } from "react";

/* Flat hash routes (#/map, #/playground...) so existing links keep working. */
const read = () => location.hash.replace(/^#\/?/, "").split("?")[0] || "map";
const subscribe = (fn) => { window.addEventListener("hashchange", fn); return () => window.removeEventListener("hashchange", fn); };

export function useRoute() { return useSyncExternalStore(subscribe, read, () => "map"); }
export function go(route) { if (read() !== route) location.hash = `#/${route}`; }
