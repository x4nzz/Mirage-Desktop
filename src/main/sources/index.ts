import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SourceId, SourceInfo, StreamResult, Track } from "../../shared/types";
import * as local from "./local";
import { resolveStream as resolveSoundCloud, search as searchSoundCloud } from "./soundcloud";
import { hasSpotifySession, resolveStream as resolveSpotify, search as searchSpotify } from "./spotify";
import { resolveStream as resolveYouTube, search as searchYouTube } from "./ytmusic";

/**
 * The registry.
 *
 * Everything above this file deals in `Track` and never branches on
 * `track.source`. Adding a provider means adding one entry here and one
 * file beside it - that is the whole plugin surface, and it is the shape
 * the module loader will formalise later.
 */

export interface SourceAdapter {
  id: SourceId;
  label: string;
  note: string;
  search: (query: string, limit: number) => Promise<Track[]>;
  resolve: (track: Track) => Promise<StreamResult>;
}

const ADAPTERS: SourceAdapter[] = [
  {
    id: "ytmusic",
    label: "YouTube Music",
    note: "Search and stream. No account, no API key.",
    search: searchYouTube,
    resolve: resolveYouTube,
  },
  {
    id: "soundcloud",
    label: "SoundCloud",
    note: "Search and stream through the same resolver.",
    search: searchSoundCloud,
    resolve: resolveSoundCloud,
  },
  {
    id: "local",
    label: "Local files",
    note: "A folder on this machine, indexed once.",
    search: local.search,
    resolve: local.resolveStream,
  },
  {
    id: "spotify",
    label: "Spotify library",
    note: "Saved tracks, played from YouTube. Spotify does not stream to desktop apps.",
    search: searchSpotify,
    resolve: resolveSpotify,
  },
];

export function adapterFor(source: SourceId): SourceAdapter {
  return ADAPTERS.find((adapter) => adapter.id === source) || ADAPTERS[0];
}

export async function sourceInfo(): Promise<SourceInfo[]> {
  const state = await local.state();
  const spotify = await hasSpotifySession();
  return ADAPTERS.map((adapter) => {
    if (adapter.id === "local") {
      return {
        id: adapter.id,
        label: adapter.label,
        ready: state.tracks > 0,
        note: state.folder ? `${state.tracks} tracks indexed` : "No folder chosen yet.",
      };
    }
    if (adapter.id === "spotify") {
      return {
        id: adapter.id,
        label: adapter.label,
        ready: spotify,
        note: spotify
          ? "Saved tracks, played from YouTube."
          : "Sign in from Accounts to import what you saved.",
      };
    }
    return { id: adapter.id, label: adapter.label, ready: true, note: adapter.note };
  });
}

/* ----------------------------------------------------------
   stream cache
   ----------------------------------------------------------
   Two layers, both needed:

   - in memory + single flight, so the prefetcher and the play button asking
     for the same track at the same moment spawn one yt-dlp, not two;
   - on disk, so relaunching the app does not pay a resolve for the last
     queue. yt-dlp URLs are bound to a client session but they stay valid
     for hours, which is longer than most app sessions.
*/

interface CacheEntry {
  url: string;
  expiresAt: number;
}

const KEY = (track: Track): string => `${track.source}:${track.id}`;
const TTL: Record<string, number> = {
  ytmusic: 4 * 60 * 60 * 1000,
  soundcloud: 2 * 60 * 60 * 1000,
};

const memory = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<StreamResult>>();
let disk: Record<string, CacheEntry> | null = null;
let writeTimer: NodeJS.Timeout | null = null;

function diskPath(): string {
  return join(app.getPath("userData"), "streams.json");
}

async function loadDisk(): Promise<void> {
  if (disk) return;
  disk = {};
  try {
    const raw = await readFile(diskPath(), "utf8");
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      // a URL with under ten minutes left is not worth trusting to a queue
      if (entry?.url && entry.expiresAt - now > 10 * 60 * 1000) disk[key] = entry;
    }
  } catch {
    // first run, or a build that changed the shape
  }
}

function persist(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    if (!disk) return;
    const now = Date.now();
    const payload: Record<string, CacheEntry> = {};
    for (const [key, entry] of Object.entries(disk)) {
      if (entry.expiresAt > now) payload[key] = entry;
    }
    void writeFile(diskPath(), JSON.stringify(payload), "utf8").catch(() => undefined);
  }, 1_000);
}

function remember(track: Track, result: StreamResult): void {
  const entry = { url: result.url, expiresAt: result.expiresAt };
  memory.set(KEY(track), entry);
  if (disk) disk[KEY(track)] = entry;
  persist();
}

export async function resolveStream(track: Track): Promise<StreamResult> {
  if (track.source === "local") return adapterFor("local").resolve(track);

  const key = KEY(track);
  const cached = memory.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: cached.url, expiresAt: cached.expiresAt };
  }

  const running = inflight.get(key);
  if (running) return running;

  const work = (async (): Promise<StreamResult> => {
    await loadDisk();
    const fromDisk = disk?.[key];
    if (fromDisk && fromDisk.expiresAt > Date.now()) {
      memory.set(key, fromDisk);
      return { url: fromDisk.url, expiresAt: fromDisk.expiresAt };
    }

    const result = await adapterFor(track.source).resolve(track);
    remember(track, result);
    return result;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, work);
  return work;
}

/**
 * Warm a stream without handing it back. The engine calls this for the next
 * track in the queue the moment the current one starts, which is the whole
 * difference between "skip feels instant" and "skip spins for two seconds".
 */
export async function prefetchStream(track: Track): Promise<boolean> {
  if (track.source === "local") return true;
  const key = KEY(track);
  const cached = memory.get(key);
  if (cached && cached.expiresAt > Date.now()) return true;
  await resolveStream(track).catch(() => null);
  return memory.has(key);
}

export async function search(
  query: string,
  source: SourceId,
  limit: number
): Promise<Track[]> {
  return adapterFor(source).search(query, limit);
}
