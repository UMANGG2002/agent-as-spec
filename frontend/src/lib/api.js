/* Same-origin API client. The bearer token lives in sessionStorage (one tab =
   one workspace), exactly like the previous console. */
const KEY = "token";
const listeners = new Set();

export const tokenStore = {
  get() { try { return sessionStorage.getItem(KEY); } catch { return null; } },
  set(v) {
    try { if (v == null) sessionStorage.removeItem(KEY); else sessionStorage.setItem(KEY, v); } catch { /* private mode */ }
    listeners.forEach((fn) => fn(v));
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

export class SignedOut extends Error { constructor() { super("signed out"); } }

let onExpired = () => {};
export function setOnExpired(fn) { onExpired = fn; }

export async function api(path, { method, body, headers, text } = {}) {
  const token = tokenStore.get();
  const res = await fetch(path, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: {
      ...(body !== undefined && !text ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body === undefined ? undefined : text ? body : JSON.stringify(body),
  });
  if (res.status === 401 && token) { onExpired(); throw new SignedOut(); }
  if (res.status === 204) return null;
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("json") ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const d = data && data.detail;
    const msg = typeof d === "string" ? d
      : Array.isArray(d) ? d.map((x) => `${(x.loc || []).slice(-1)}: ${x.msg}`).join("; ")
      : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

export async function upload(path, formData) {
  const res = await fetch(path, { method: "POST", body: formData, headers: { Authorization: `Bearer ${tokenStore.get()}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `upload failed (${res.status})`);
  return data;
}
