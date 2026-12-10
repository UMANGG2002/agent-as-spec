export const num = (n) => (n == null ? "–" : Number(n).toLocaleString());
export const pct = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
export const ms = (v) => (v == null ? "–" : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);
// The API returns UTC; SQLite drops the offset, so an offset-less timestamp is UTC too.
export const toDate = (iso) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
export function ago(iso) {
  if (!iso) return "–";
  const s = (Date.now() - toDate(iso).getTime()) / 1000, a = Math.abs(s);
  if (a < 60) return "just now";
  const u = a < 3600 ? `${Math.floor(a / 60)}m` : a < 86400 ? `${Math.floor(a / 3600)}h` : `${Math.floor(a / 86400)}d`;
  return s < 0 ? `in ${u}` : `${u} ago`;
}
export const when = (iso) => (iso ? toDate(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "–");
export const json = (v) => JSON.stringify(v, null, 2);
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
export const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export const kindLabel = (k) => ({ agent_card: "A2A agent", openapi: "OpenAPI", mcp: "MCP", knowledge: "Knowledge" })[k] || k;
