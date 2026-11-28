import { readFileSync } from "node:fs";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";

/* The version is stamped into the main bundle. `app.getVersion()` answers with
   the Electron runtime's version whenever the app is loaded from a directory
   that has no package.json beside it - which is exactly how the dev build and
   the probes run it - so About said "33.4.11" instead of the app's own. */
const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

export default defineConfig({
  main: {
    define: { __MIRAGE_VERSION__: JSON.stringify(version) },
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: "src/main/index.ts",
          // the tag reader runs on its own thread; a second entry is what puts
          // `out/main/scan.js` next to the app bundle
          scan: "src/main/scan-worker.ts",
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: "src/preload/index.ts" } } },
  },
  renderer: {
    root: "src/renderer",
    plugins: [react()],
    build: {
      rollupOptions: { input: { index: "src/renderer/index.html" } },
    },
  },
});
