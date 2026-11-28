import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  main: {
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
