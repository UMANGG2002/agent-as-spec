// Remove the previous build's hashed assets (never samples/ or classic.html).
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../app/static");
rmSync(path.join(out, "assets"), { recursive: true, force: true });
