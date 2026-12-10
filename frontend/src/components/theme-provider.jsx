import * as React from "react";

const Ctx = React.createContext({ theme: "system", resolved: "light", setTheme: () => {} });
const mq = () => window.matchMedia("(prefers-color-scheme: dark)");

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = React.useState(() => { try { return localStorage.getItem("theme") || "system"; } catch { return "system"; } });
  const [systemDark, setSystemDark] = React.useState(() => mq().matches);
  React.useEffect(() => { const m = mq(), fn = () => setSystemDark(m.matches); m.addEventListener("change", fn); return () => m.removeEventListener("change", fn); }, []);
  const resolved = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  React.useLayoutEffect(() => { document.documentElement.classList.toggle("dark", resolved === "dark"); }, [resolved]);

  const setTheme = React.useCallback((t) => {
    try { localStorage.setItem("theme", t); } catch { /* ignore */ }
    // Crossfade the whole page where the browser supports view transitions.
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      document.startViewTransition(() => { React.startTransition(() => setThemeState(t)); document.documentElement.classList.toggle("dark", t === "dark" || (t === "system" && mq().matches)); });
    } else setThemeState(t);
  }, []);
  return <Ctx.Provider value={{ theme, resolved, setTheme }}>{children}</Ctx.Provider>;
}

export const useTheme = () => React.useContext(Ctx);
