import { app } from "electron";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { LocalLibraryState, StreamResult, Track } from "../../shared/types";
import { readTags } from "../tags";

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

export async function scanFolder(folder: string): Promise<LocalLibraryState> {
  await load();
  if (scanning) return state();

  scanning = true;
  try {
    const files = await walk(folder);
    const tracks: Track[] = [];
    paths.clear();

    for (const file of files) {
      const id = hash(file);
      const tags = await readTags(file);
      const fallbackTitle = titleFromPath(file);
      const folderName = basename(join(file, ".."));

      const track: Track = {
        id,
        source: "local",
        title: tags.title || fallbackTitle,
        artists: [tags.artist || folderName].filter(Boolean),
        album: tags.album,
        durationMs: tags.durationMs || 0,
        artUrl: tags.picture ? await coverFor(id, tags.picture) : "",
        url: file,
      };

      tracks.push(track);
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
