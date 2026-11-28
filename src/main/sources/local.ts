import { app } from "electron";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { Worker } from "node:worker_threads";
import type { LocalLibraryState, StreamResult, Track } from "../../shared/types";
import { readTags } from "../tags";
import type { ScanItem } from "../scan-worker";

/**
 * Local files.
 *
 * A folder is scanned once, tagged, and written to an index in user data.
 * The renderer never sees a filesystem path: every file is addressed by a
 * content-free id and served through the `mirage://local/<id>` protocol, so
 * a compromised renderer cannot ask for `C:\Windows\System32` by guessing a
 * URL. Covers are extracted once into `mirage://cover/<id>.jpg` for the same
 * reason - a data URL per album would blow the localStorage quota the moment
 * the library passes forty tracks.
 */

const AUDIO = new Set([".mp3", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wav"]);
const MAX_FILES = 8_000;
const MAX_DEPTH = 8;

interface Index {
  folder: string | null;
  scannedAt: number;
  tracks: Track[];
}

const paths = new Map<string, string>();

let index: Index = { folder: null, scannedAt: 0, tracks: [] };
let scanning = false;
let loaded = false;

function indexPath(): string {
  return join(app.getPath("userData"), "local-index.json");
}

function coverDir(): string {
  return join(app.getPath("userData"), "covers");
}

function hash(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 20);
}

async function load(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await readFile(indexPath(), "utf8");
    const parsed = JSON.parse(raw) as Index;
    if (parsed && Array.isArray(parsed.tracks)) {
      index = parsed;
      for (const track of parsed.tracks) paths.set(track.id, track.url);
    }
  } catch {
    // first run
  }
}

function save(): void {
  void writeFile(indexPath(), JSON.stringify(index), "utf8").catch(() => undefined);
}

/* ----------------------------------------------------------
   scan
   ---------------------------------------------------------- */

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];

  while (queue.length && out.length < MAX_FILES) {
    const { dir, depth } = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && entry.name !== "node_modules") {
          queue.push({ dir: full, depth: depth + 1 });
        }
        continue;
      }

      if (entry.isFile() && AUDIO.has(extname(entry.name).toLowerCase())) {
        out.push(full);
        if (out.length >= MAX_FILES) break;
      }
    }
  }

  return out;
}

async function coverFor(id: string, picture: { mime: string; data: Buffer }): Promise<string> {
  const ext = picture.mime.includes("png") ? "png" : "jpg";
  const name = `${id}.${ext}`;
  const target = join(coverDir(), name);

  if (!existsSync(target)) {
    await mkdir(coverDir(), { recursive: true });
    await writeFile(target, picture.data);
  }

  return `mirage://cover/${name}`;
}

function titleFromPath(file: string): string {
  return basename(file, extname(file)).replace(/_/g, " ").trim();
}

/* ----------------------------------------------------------
   tag cache
   ----------------------------------------------------------
   A rescan of a folder that has not changed should cost one `stat` per file.
   The cache is keyed by path and invalidated by size and mtime, which is the
   cheapest pair of facts that changes when a file is re-tagged or replaced.
*/

interface TagEntry {
  size: number;
  mtime: number;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  artUrl: string;
  hasPicture: boolean;
}

let tagCache: Record<string, TagEntry> | null = null;
let tagWriteTimer: NodeJS.Timeout | null = null;

function tagCachePath(): string {
  return join(app.getPath("userData"), "local-tags.json");
}

async function loadTagCache(): Promise<Record<string, TagEntry>> {
  if (tagCache) return tagCache;
  try {
    const raw = await readFile(tagCachePath(), "utf8");
    const parsed = JSON.parse(raw) as Record<string, TagEntry>;
    tagCache = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    tagCache = {};
  }
  return tagCache;
}

function persistTagCache(): void {
  if (tagWriteTimer) return;
  tagWriteTimer = setTimeout(() => {
    tagWriteTimer = null;
    if (!tagCache) return;
    void writeFile(tagCachePath(), JSON.stringify(tagCache), "utf8").catch(() => undefined);
  }, 800);
}

/** Run the tag reader on a worker; fall back inline if the worker cannot load. */
async function scanOnWorker(files: string[]): Promise<ScanItem[]> {
  const out: ScanItem[] = [];
  const entry = join(__dirname, "scan.js");

  const run = (): Promise<ScanItem[]> =>
    new Promise((resolve, reject) => {
      const worker = new Worker(entry);
      const timer = setTimeout(() => {
        void worker.terminate();
        reject(new Error("tag scan timed out"));
      }, 120_000);

      worker.on("message", (message: { type: string; items?: ScanItem[]; message?: string }) => {
        if (message.type === "batch" && message.items) out.push(...message.items);
        if (message.type === "error") {
          clearTimeout(timer);
          void worker.terminate();
          reject(new Error(message.message || "scan failed"));
        }
        if (message.type === "done") {
          clearTimeout(timer);
          void worker.terminate();
          resolve(out);
        }
      });
      worker.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      worker.postMessage({ files, coversDir: coverDir() });
    });

  try {
    return await run();
  } catch {
    // a dev build without the worker chunk: read inline rather than fail
    for (const file of files) {
      const tags = await readTags(file);
      out.push({
        file,
        title: tags.title || titleFromPath(file),
        artist: tags.artist || basename(join(file, "..")),
        album: tags.album || "",
        durationMs: tags.durationMs || 0,
        artUrl: tags.picture ? await coverFor(hash(file), tags.picture) : "",
        hasPicture: Boolean(tags.picture),
      });
    }
    return out;
  }
}

export async function scanFolder(folder: string): Promise<LocalLibraryState> {
  await load();
  if (scanning) return state();

  scanning = true;
  try {
    const files = await walk(folder);
    const cache = await loadTagCache();
    const seen = new Set(files);
    const stale: string[] = [];

    // Drop entries for files that are gone, so a moved album does not keep
    // resurrecting in the cache file forever.
    for (const key of Object.keys(cache)) {
      if (!seen.has(key)) delete cache[key];
    }

    for (const file of files) {
      try {
        const info = await stat(file);
        const hit = cache[file];
        if (!hit || hit.size !== info.size || hit.mtime !== info.mtimeMs) stale.push(file);
      } catch {
        // a file that vanished between walk and stat is simply not indexed
      }
    }

    const scanned = stale.length ? await scanOnWorker(stale) : [];
    for (const item of scanned) {
      const info = await stat(item.file).catch(() => null);
      if (!info) continue;
      cache[item.file] = {
        size: info.size,
        mtime: info.mtimeMs,
        title: item.title,
        artist: item.artist,
        album: item.album,
        durationMs: item.durationMs,
        artUrl: item.artUrl,
        hasPicture: item.hasPicture,
      };
    }
    persistTagCache();

    const tracks: Track[] = [];
    paths.clear();

    for (const file of files) {
      const entry = cache[file];
      if (!entry) continue;
      const id = hash(file);
      tracks.push({
        id,
        source: "local",
        title: entry.title || titleFromPath(file),
        artists: [entry.artist].filter(Boolean),
        album: entry.album || undefined,
        durationMs: entry.durationMs || 0,
        artUrl: entry.artUrl || "",
        url: file,
      });
      paths.set(id, file);
    }

    tracks.sort((a, b) => {
      const album = (a.album || "").localeCompare(b.album || "");
      if (album !== 0) return album;
      return a.title.localeCompare(b.title);
    });

    index = { folder, scannedAt: Date.now(), tracks };
    save();
  } finally {
    scanning = false;
  }

  return state();
}

/**
 * Index exactly what was dropped on the window.
 *
 * A drop is not a folder scan: the user picked specific files or folders, and
 * the rest of their library must not be re-read or removed. Each path is
 * expanded (a directory through `walk`, a file by extension), tagged through
 * the same cache the folder scan uses, and merged into the existing index by
 * track id - so dropping the same album twice is a no-op, not a duplicate.
 */
export async function importPaths(input: string[]): Promise<LocalLibraryState> {
  await load();
  if (scanning) return state();
  if (!Array.isArray(input) || !input.length) return state();

  scanning = true;
  try {
    const files: string[] = [];
    for (const path of input.slice(0, 64)) {
      try {
        const info = await stat(path);
        if (info.isDirectory()) files.push(...(await walk(path)));
        else if (AUDIO.has(extname(path).toLowerCase())) files.push(path);
      } catch {
        // a path that vanished between the drop and the read is skipped
      }
    }
    if (!files.length) return state();

    const cache = await loadTagCache();
    const missing: string[] = [];
    for (const file of files) {
      try {
        const info = await stat(file);
        const hit = cache[file];
        if (!hit || hit.size !== info.size || hit.mtime !== info.mtimeMs) missing.push(file);
      } catch {
        // same rule as the folder scan: unreadable is unindexed
      }
    }

    for (const item of missing.length ? await scanOnWorker(missing) : []) {
      const info = await stat(item.file).catch(() => null);
      if (!info) continue;
      cache[item.file] = {
        size: info.size,
        mtime: info.mtimeMs,
        title: item.title,
        artist: item.artist,
        album: item.album,
        durationMs: item.durationMs,
        artUrl: item.artUrl,
        hasPicture: item.hasPicture,
      };
    }
    persistTagCache();

    const byId = new Map(index.tracks.map((track) => [track.id, track]));
    for (const file of files) {
      const entry = cache[file];
      if (!entry) continue;
      const id = hash(file);
      byId.set(id, {
        id,
        source: "local",
        title: entry.title || titleFromPath(file),
        artists: [entry.artist].filter(Boolean),
        album: entry.album || undefined,
        durationMs: entry.durationMs || 0,
        artUrl: entry.artUrl || "",
        url: file,
      });
      paths.set(id, file);
    }

    const tracks = [...byId.values()].sort((a, b) => {
      const album = (a.album || "").localeCompare(b.album || "");
      if (album !== 0) return album;
      return a.title.localeCompare(b.title);
    });

    // a drop keeps whatever folder was already indexed, so the Settings line
    // does not start claiming the library lives somewhere it does not
    index = {
      folder: index.folder,
      scannedAt: Date.now(),
      tracks,
    };
    save();
  } finally {
    scanning = false;
  }

  return state();
}

export async function clearLibrary(): Promise<LocalLibraryState> {
  await load();
  index = { folder: null, scannedAt: 0, tracks: [] };
  paths.clear();
  save();
  return state();
}

export async function state(): Promise<LocalLibraryState> {
  await load();
  return {
    folder: index.folder,
    tracks: index.tracks.length,
    scanning,
  };
}

/* ----------------------------------------------------------
   query + resolve
   ---------------------------------------------------------- */

export async function search(query: string, limit = 40): Promise<Track[]> {
  await load();
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return index.tracks.slice(0, limit);

  const scored: { track: Track; score: number }[] = [];

  for (const track of index.tracks) {
    const hay = `${track.title} ${track.artists.join(" ")} ${track.album || ""}`.toLowerCase();
    let hits = 0;
    for (const token of tokens) if (hay.includes(token)) hits += 1;
    if (!hits) continue;

    // every token present beats a partial match, and a title hit beats an
    // album hit, so "blonde nights" lands on the track before the record
    const all = hits === tokens.length ? 0.5 : 0;
    const inTitle = tokens.every((token) => track.title.toLowerCase().includes(token)) ? 0.3 : 0;
    scored.push({ track, score: hits / tokens.length + all + inTitle });
  }

  scored.sort((a, b) => b.score - a.score || a.track.title.localeCompare(b.track.title));
  return scored.slice(0, limit).map((row) => row.track);
}

export async function resolveStream(track: Track): Promise<StreamResult> {
  await load();
  const file = paths.get(track.id);
  if (!file) throw new Error("that file is no longer in the library");
  return { url: `mirage://local/${track.id}`, expiresAt: Date.now() + 6 * 60 * 60 * 1000 };
}

/** used by the protocol handler; returns null for an id it did not index */
export function pathFor(id: string): string | null {
  return paths.get(id) || null;
}
