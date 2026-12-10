import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const api = "http://127.0.0.1:8000";
const proxied = ["/v1", "/auth", "/approvals", "/capabilities", "/knowledge", "/marketplace", "/agent-specs",
  "/plans", "/docs", "/openapi.json", "/demo-apis", "/ui/samples", "/ui/classic.html", "/.well-known"];

// The console is served by FastAPI at /ui (app/main.py mounts app/static there).
// `npm run build` writes index.html + assets/ straight into app/static, next to
// samples/ and classic.html, so the Python deploy needs no Node step.
export default defineConfig({
  base: "/ui/",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(here, "src") } },
  build: {
    outDir: path.resolve(here, "../app/static"),
    emptyOutDir: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) return "charts";
          if (id.includes("node_modules/motion") || id.includes("node_modules/framer-motion")) return "motion";
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler")) return "react";
          if (id.includes("node_modules/")) return "vendor";
        },
      },
    },
  },
  server: { proxy: Object.fromEntries(proxied.map((p) => [p, { target: api, changeOrigin: false }])) },
});
