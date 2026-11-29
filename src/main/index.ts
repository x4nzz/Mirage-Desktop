import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from "electron";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import type { RpcActivity, SourceId, StreamReply, Track } from "../shared/types";
import { connect, disconnect, listAccounts, refreshJar, type Provider } from "./accounts";
import { chat, listModels, speak, voices, type ChatRequest, type ModelsRequest, type SpeakRequest } from "./ai";
import { resolveArtist, resolveArtwork, resolveArtworkBatch, type ArtSize } from "./artwork";
import { lyrics } from "./lyrics";
import { rpc } from "./rpc";
import { clearSecret, getSecret, secretState, setSecret } from "./secrets";
import {
  clearLibrary,
  importPaths,
  pathFor,
  scanFolder,
  state as localState,
} from "./sources/local";
import { followedArtists, playlists, playlistTracks, savedTracks } from "./sources/spotify";
import * as ytlibrary from "./sources/ytlibrary";
import * as sclibrary from "./sources/sclibrary";
import { isUnplayable } from "./sources/errors";
import { prefetchStream, radio, resolveStream, search, sourceInfo } from "./sources";
import { cachedSearch } from "./search-cache";
import { proxied, serveStream } from "./stream-proxy";import { binaryVersion, engineHealth, ensureBinary, forceUpdate, maybeUpdate } from "./ytdlp";
import { warm as warmInnertube } from "./sources/innertube";
import { warm as warmSoundCloud } from "./sources/soundcloud-api";

let mainWindow: BrowserWindow | null = null;

function asSize(value: unknown): ArtSize {
  return value === "thumb" || value === "grid" || value === "full" ? value : "full";
}

/**
 * Three private routes, all of them allow-lists rather than file servers:
 *
 *   mirage://local/<id>    an audio file the library indexed
 *   mirage://cover/<id>    a cover extracted from that file
 *   mirage://stream/<hash> bytes relayed from a CDN that sends no CORS header
 *
 * None accepts a path. The renderer asks for an id it was handed, and
 * the main process maps that id back to a path it chose. A guessed id is a
 * 404, which is the point.
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: "mirage",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      // the renderer is a `file://` page, so every mirage:// request is
      // cross-origin; without this the fetch is refused before the handler runs
      corsEnabled: true,
      bypassCSP: false,
    },
  },
]);

const MIME: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};

/**
 * Range support is not optional here: without a 206 response the audio
 * element cannot seek inside a local file, so the scrubber goes dead the
 * moment the user drags it.
 */
async function serve(file: string, request: Request): Promise<Response> {
  const info = await stat(file);
  const type = MIME[extname(file).toLowerCase()] || "application/octet-stream";
  const range = request.headers.get("Range");

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match?.[1] ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;

    if (start >= info.size || start > end) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${info.size}` },
      });
    }

    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: {
        "Content-Type": type,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${info.size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        // the audio graph is a CORS consumer: a local file loaded into a
        // MediaElementSource is silent without this
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": type,
      "Content-Length": String(info.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

async function handleMirage(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));

  if (url.hostname === "stream") {
    return serveStream(request);
  }

  if (url.hostname === "cover") {
    // covers are written by us as <20 hex>.jpg|png - nothing else is served
    if (!/^[a-f0-9]{20}\.(jpg|png)$/.test(name)) {
      return new Response("not found", { status: 404 });
    }
    const file = join(app.getPath("userData"), "covers", name);
    try {
      return await serve(file, request);
    } catch {
      return new Response("not found", { status: 404 });
    }
  }

  if (url.hostname === "local") {
    const file = pathFor(name);
    if (!file) return new Response("not found", { status: 404 });
    try {
      return await serve(file, request);
    } catch {
      return new Response("not found", { status: 404 });
    }
  }

  return new Response("not found", { status: 404 });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 980,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: "#0a0a0b",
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

  mainWindow.on("maximize", () => mainWindow?.webContents.send("window:state", true));
  mainWindow.on("unmaximize", () => mainWindow?.webContents.send("window:state", false));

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

ipcMain.handle("search", async (_event, query: unknown, limit: unknown, source: unknown) => {
  const text = String(query ?? "");
  const id = String(source ?? "ytmusic") as SourceId;
  const size = Math.min(50, Math.max(1, Number(limit) || 24));
  return cachedSearch(text, id, size, () => search(text, id, size));
});

ipcMain.handle("stream", async (_event, track: Track, fresh?: boolean): Promise<StreamReply> => {
  try {
    const reply = await resolveStream(track, Boolean(fresh));
    // googlevideo sends no ACAO, and a CORS-tainted element is silent through
    // the audio graph - so those bytes are re-served by the proxy. A manifest
    // on that host is rewritten by the same handler, so hls.js gets a playlist
    // whose segment URLs also come back through here.
    console.log(
      `[stream] ${track.source}:${track.id} -> ${reply.servedBy ?? track.source} ` +
        `${reply.hls ? "hls" : "file"}${reply.substituted ? " (substituted)" : ""}`
    );
    return { ...reply, url: proxied(reply.url) };
  } catch (error) {
    if (isUnplayable(error)) {
      return { unplayable: true, reason: error.message };
    }
    throw error;
  }
});

ipcMain.handle("stream:prefetch", async (_event, track: Track) => {
  if (!track?.id) return false;
  return prefetchStream(track);
});

ipcMain.handle("radio", async (_event, seed: Track, exclude: unknown) => {
  if (!seed?.id) return [];
  const skip = Array.isArray(exclude) ? exclude.map((value) => String(value)) : [];
  return radio(seed, skip, 12).catch(() => []);
});

ipcMain.handle("lyrics", async (_event, title: unknown, artist: unknown, durationMs: unknown) =>
  lyrics(String(title ?? ""), String(artist ?? ""), Number(durationMs) || 0)
);

ipcMain.handle("sources", () => sourceInfo());

ipcMain.handle("spotify:library", async () => {
  const [tracks, lists] = await Promise.all([
    savedTracks().catch(() => []),
    playlists().catch(() => []),
  ]);
  return { tracks, playlists: lists };
});

ipcMain.handle("spotify:playlist", async (_event, id: string) =>
  playlistTracks(id).catch(() => [])
);

ipcMain.handle("spotify:artists", async () => followedArtists().catch(() => []));

/* The signed-in YouTube Music account. Signed out is a normal state: every
   read returns an empty list and the Library screen says so in words. */
ipcMain.handle("yt:status", async () => ytlibrary.status().catch(() => ({ signedIn: false })));

ipcMain.handle("yt:liked", async () => ytlibrary.likedSongs().catch(() => []));

ipcMain.handle("yt:playlists", async () => ytlibrary.playlists().catch(() => []));

ipcMain.handle("yt:playlist", async (_event, id: string) =>
  ytlibrary.playlistTracks(String(id ?? "")).catch(() => [])
);

ipcMain.handle("yt:artists", async () => ytlibrary.followedArtists().catch(() => []));

/* The signed-in SoundCloud account, read the same way: the cookie jar is the
   credential. Signed out returns empty lists rather than an error. */
ipcMain.handle("sc:status", async () => sclibrary.status().catch(() => ({ signedIn: false })));

ipcMain.handle("sc:liked", async () => sclibrary.likedSongs().catch(() => []));

ipcMain.handle("sc:playlists", async () => sclibrary.playlists().catch(() => []));

ipcMain.handle("sc:playlist", async (_event, id: string) =>
  sclibrary.playlistTracks(String(id ?? "")).catch(() => [])
);

ipcMain.handle("sc:artists", async () => sclibrary.followedArtists().catch(() => []));

ipcMain.handle("artwork", async (_event, track: Track, size: unknown) =>
  resolveArtwork(track, asSize(size))
);

ipcMain.handle("artwork:batch", async (_event, tracks: Track[], size: unknown) =>
  resolveArtworkBatch(Array.isArray(tracks) ? tracks.slice(0, 40) : [], asSize(size))
);

ipcMain.handle("artist:profile", async (_event, name: unknown) =>
  resolveArtist(String(name ?? "").slice(0, 120))
);

/* The renderer never sees a local path, so "show in folder" is a request for
   the main process to reveal a track id it already knows the path for. */
ipcMain.handle("local:reveal", async (_event, track: Track) => {
  if (!track || track.source !== "local") return false;
  const path = pathFor(track.id);
  if (!path) return false;
  shell.showItemInFolder(path);
  return true;
});

/* Provider keys live in the OS keychain and never travel back to the renderer.
   A request that arrives with an empty key gets the stored one substituted
   here, so the UI can show "saved" without ever holding the value. */
const withStoredKey = async <T extends { apiKey: string }>(request: T): Promise<T> => {
  const supplied = String(request?.apiKey ?? "").trim();
  if (supplied) return request;
  return { ...request, apiKey: await getSecret("ai") };
};

ipcMain.handle("ai:chat", async (_event, request: ChatRequest) =>
  chat(await withStoredKey(request))
);
ipcMain.handle("ai:speak", async (_event, request: SpeakRequest) => {
  const supplied = String(request?.apiKey ?? "").trim();
  const apiKey = supplied || (await getSecret("eleven"));
  return speak({ ...request, apiKey });
});
ipcMain.handle("ai:voices", async (_event, apiKey: unknown) => {
  const supplied = String(apiKey ?? "").trim();
  return voices(supplied || (await getSecret("eleven")));
});
ipcMain.handle("ai:models", async (_event, request: ModelsRequest) =>
  listModels(await withStoredKey(request))
);

ipcMain.handle("secrets:state", () => secretState());
ipcMain.handle("secrets:set", async (_event, id: unknown, value: unknown) => {
  const slot = String(id ?? "");
  if (slot !== "ai" && slot !== "eleven") throw new Error("unknown secret slot");
  await setSecret(slot, String(value ?? ""));
  return secretState();
});
ipcMain.handle("secrets:clear", async (_event, id: unknown) => {
  const slot = String(id ?? "");
  if (slot !== "ai" && slot !== "eleven") throw new Error("unknown secret slot");
  await clearSecret(slot);
  return secretState();
});

ipcMain.handle("rpc:start", async (_event, clientId: unknown) => {
  rpc.start(String(clientId ?? ""));
  return rpc.status();
});

ipcMain.handle("rpc:stop", async () => {
  rpc.stop();
  return rpc.status();
});

ipcMain.handle("rpc:update", async (_event, activity: RpcActivity | null) => {
  rpc.setActivity(activity);
  return rpc.status();
});

ipcMain.handle("rpc:status", async () => rpc.status());

ipcMain.handle("engine:health", async () => engineHealth());
ipcMain.handle("engine:repair", async () => forceUpdate());

ipcMain.handle("accounts:list", async () => listAccounts());

ipcMain.handle("accounts:connect", async (_event, provider: Provider) => connect(provider));

ipcMain.handle("accounts:disconnect", async (_event, provider: Provider) =>
  disconnect(provider)
);

ipcMain.handle("local:pick", async () => {
  const target = mainWindow;
  if (!target) return localState();

  const picked = await dialog.showOpenDialog(target, {
    title: "Choose a music folder",
    properties: ["openDirectory"],
    buttonLabel: "Scan this folder",
  });

  if (picked.canceled || !picked.filePaths.length) return localState();
  return scanFolder(picked.filePaths[0]);
});

ipcMain.handle("local:state", () => localState());
ipcMain.handle("local:clear", () => clearLibrary());

/* A drop arrives as paths, never as bytes: the renderer asks the preload to
   translate File objects through webUtils, then hands the list here. */
ipcMain.handle("local:import", async (_event, input: unknown) =>
  importPaths(Array.isArray(input) ? input.filter((p): p is string => typeof p === "string") : [])
);

/* Stamped at build time from package.json (see electron.vite.config.ts).
   `app.getVersion()` answers with the Electron runtime's version when the app
   is loaded from a directory with no package.json beside it, so it cannot be
   the source here. */
declare const __MIRAGE_VERSION__: string;
const APP_VERSION = typeof __MIRAGE_VERSION__ === "string" ? __MIRAGE_VERSION__ : app.getVersion();

ipcMain.handle("app:version", () => APP_VERSION);

ipcMain.handle("app:info", () => ({
  version: APP_VERSION,
  electron: process.versions.electron,
  chromium: process.versions.chrome,
  node: process.versions.node,
}));

ipcMain.handle("app:open-url", async (_event, url: unknown) => {
  // Only ever a web page: a file:// or a custom scheme here would hand any
  // renderer compromise a launcher for local programs.
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) return false;
  await shell.openExternal(url);
  return true;
});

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
  protocol.handle("mirage", handleMirage);

  createWindow();

  // warm the engine in the background so the first search is not a
  // 30MB download in front of the user
  // the cookie jar has to be current before the first resolve, because a
  // signed-in session is what keeps YouTube from answering with a bot check
  refreshJar().catch(() => undefined);

  ensureBinary()
    .then(() => maybeUpdate())
    .catch((err: Error) =>
      console.warn("[yt-dlp] warmup failed:", err.message)
    );

  // InnerTube's client build is the expensive half of the first search. It is
  // started after the window has painted so it never competes with startup.
  setTimeout(warmInnertube, 1_200);
  // Same for SoundCloud's client id: one scrape now, or one scrape while the
  // first search waits on it.
  setTimeout(warmSoundCloud, 2_000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
