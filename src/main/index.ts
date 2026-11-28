import { app, BrowserWindow, ipcMain, shell } from "electron";
import { join } from "node:path";
import type { SourceId, Track } from "../shared/types";
import { lyrics } from "./lyrics";
import { resolveStream, search, searchable } from "./sources";
import { binaryVersion, ensureBinary } from "./ytdlp";

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 980,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: "#07080c",
    roundedCorners: true,
    titleBarStyle: "hidden",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());

  mainWindow.on("maximize", () =>
    mainWindow?.webContents.send("window:state", true)
  );
  mainWindow.on("unmaximize", () =>
    mainWindow?.webContents.send("window:state", false)
  );

  // external links open in the real browser, never in the shell
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

/* ----------------------------------------------------------
   ipc
   ---------------------------------------------------------- */

ipcMain.handle(
  "search",
  async (_event, query: unknown, limit: unknown, source: unknown) => {
    return search(
      String(query ?? ""),
      String(source ?? "ytmusic") as SourceId,
      Math.min(50, Math.max(1, Number(limit) || 24))
    );
  }
);

ipcMain.handle("stream", async (_event, track: Track) => {
  return resolveStream(track);
});

ipcMain.handle(
  "lyrics",
  async (_event, title: unknown, artist: unknown, durationMs: unknown) => {
    return lyrics(
      String(title ?? ""),
      String(artist ?? ""),
      Number(durationMs) || 0
    );
  }
);

ipcMain.handle("sources", () =>
  searchable().map(({ id, label }) => ({ id, label }))
);

ipcMain.handle("engine:info", async () => {
  await ensureBinary().catch(() => "");
  return { version: await binaryVersion() };
});

ipcMain.on("window:minimize", () => mainWindow?.minimize());
ipcMain.on("window:maximize", () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on("window:close", () => mainWindow?.close());

/* ----------------------------------------------------------
   lifecycle
   ---------------------------------------------------------- */

void app.whenReady().then(() => {
  createWindow();

  // warm the engine in the background so the first search is not a
  // 30MB download in front of the user
  ensureBinary().catch((err: Error) =>
    console.warn("[yt-dlp] warmup failed:", err.message)
  );

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
