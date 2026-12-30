import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "node:path";
import fs from "node:fs";
const alias: Record<string, string> = { "@": path.resolve(__dirname, "src") };
// Optional local copies pin QA to package-lock without modifying shared node_modules.
for (const name of ["react-virtual", "virtual-core"]) {
    const pinned = path.resolve(__dirname, "history-qa-deps", name, "package/dist/esm/index.js");
    if (fs.existsSync(pinned))
        alias["@tanstack/" + name] = pinned;
}
export default defineConfig({
    plugins: [react()],
    resolve: { alias, dedupe: ["react", "react-dom"] },
    optimizeDeps: { entries: ["tests/ui/expense-history/index.html"] },
    server: { host: "127.0.0.1", port: 4198 },
});
