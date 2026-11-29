import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SourceId, SourceInfo, StreamResult, Track } from "../../shared/types";
import { strictRank } from "../match";
import { looksLikeManifest, probeStream } from "../stream-proxy";
import { UnplayableError, isUnplayable } from "./errors";
import * as innertube from "./innertube";
import * as local from "./local";
import { resolveStream as resolveSoundCloud, search as searchSoundCloud } from "./soundcloud";
import { hasSpotifySession, resolveStream as resolveSpotify, search as searchSpotify } from "./spotify";
import { radio as radioYouTube, resolveStream as resolveYouTube, search as searchYouTube } from "./ytmusic";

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

/**
 * A cached reply is the whole reply.
 *
 * This used to store `{ url, expiresAt }` and hand that back, which quietly
 * dropped `hls`. A SoundCloud track resolves to an `.m3u8`, the cache forgot
 * that it was a manifest, and the renderer handed a playlist to an `<audio>`
 * element - which answers MEDIA_ERR_SRC_NOT_SUPPORTED, the exact sentence
 * "no supported source was found" for a URL that was working. Same for the
 * HLS variants YouTube's IOS client mints. A cache may not know less than the
 * resolver did, so it stores the result verbatim.
 */
type CacheEntry = StreamResult;

const KEY = (track: Track): string => `${track.source}:${track.id}`;
const TTL: Record<string, number> = {
  ytmusic: 4 * 60 * 60 * 1000,
  soundcloud: 2 * 60 * 60 * 1000,
};

const memory = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<StreamResult>>();
let disk: Record<string, CacheEntry> | null = null;
let writeTimer: NodeJS.Timeout | null = null;

/**
 * Bumped whenever the cache's shape changes.
 *
 * Version 3 stores the full `StreamResult`. Anything written by version 2 has
 * a URL and nothing else, and those entries are exactly the ones that lost
 * `hls` - so they are discarded on read rather than repaired.
 */
const CACHE_VERSION = 3;

function diskPath(): string {
  return join(app.getPath("userData"), "streams.json");
}

async function loadDisk(): Promise<void> {
  if (disk) return;
  disk = {};
  try {
    const raw = await readFile(diskPath(), "utf8");
    const parsed = JSON.parse(raw) as { v?: number; entries?: Record<string, CacheEntry> };
    if (parsed.v !== CACHE_VERSION || !parsed.entries) return;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed.entries)) {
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
    const entries: Record<string, CacheEntry> = {};
    for (const [key, entry] of Object.entries(disk)) {
      if (entry.expiresAt > now) entries[key] = entry;
    }
    void writeFile(diskPath(), JSON.stringify({ v: CACHE_VERSION, entries }), "utf8").catch(
      () => undefined
    );
  }, 1_000);
}

function remember(track: Track, result: StreamResult): void {
  memory.set(KEY(track), result);
  if (disk) disk[KEY(track)] = result;
  persist();
}

/**
 * Forget a URL that just failed its preflight.
 *
 * The caller knows something the cache cannot: the CDN answered, and the
 * answer was 403. Dropping the entry here means the next resolve starts from
 * a fresh signature instead of replaying the dead one from disk.
 */
export function invalidateStream(track: Track): void {
  const key = KEY(track);
  memory.delete(key);
  if (disk) delete disk[key];
  inflight.delete(key);
  persist();
}

export async function resolveStream(track: Track, fresh = false): Promise<StreamResult> {
  if (track.source === "local") return adapterFor("local").resolve(track);

  const key = KEY(track);
  if (fresh) {
    // A 403 from the CDN means the URL died before its stated expiry. The
    // cache cannot know that, so the caller says so and this drops the entry.
    invalidateStream(track);
  } else {
    const cached = memory.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached;
  }

  const running = inflight.get(key);
  if (running) return running;

  const work = (async (): Promise<StreamResult> => {
    await loadDisk();
    if (!fresh) {
      const fromDisk = disk?.[key];
      if (fromDisk && fromDisk.expiresAt > Date.now()) {
        memory.set(key, fromDisk);
        return fromDisk;
      }
    }

    const result = await resolveWithFallback(track);
    remember(track, result);
    return result;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, work);
  return work;
}

/* ----------------------------------------------------------
   the waterfall
   ----------------------------------------------------------
   A track that fails on its own provider is not necessarily a track that
   cannot play. A YouTube upload gets pulled for a copyright claim while the
   same recording sits on SoundCloud under the artist's own account; a Spotify
   exclusive has no stream at all but is usually on YouTube Music.

   So a failure walks a chain, and every hop is a *strict* match - same title,
   same artist, within four seconds, no karaoke. The rule is that a substitution
   must be indistinguishable from the original by ear. Anything less and the
   track is reported unavailable, which the queue greys out and skips. Playing
   a stranger's cover is worse than playing nothing.
   ---------------------------------------------------------- */

const FALLBACKS: Record<SourceId, SourceId[]> = {
  // spotify resolves through youtube already, so its chain starts past that
  spotify: ["soundcloud"],
  ytmusic: ["soundcloud"],
  soundcloud: ["ytmusic"],
  local: [],
};

/** Providers that can be searched for a substitute, cheapest first. */
const SEARCHABLE: SourceId[] = ["ytmusic", "soundcloud"];

async function findSubstitute(track: Track, source: SourceId): Promise<Track | null> {
  const query = [track.title, track.artists[0]].filter(Boolean).join(" ");
  if (!query) return null;

  let candidates: Track[] = [];
  try {
    candidates = await adapterFor(source).search(query, 10);
  } catch {
    return null;
  }
  if (!candidates.length) return null;

  const ranked = strictRank(
    {
      title: track.title,
      artists: track.artists,
      durationMs: track.durationMs || undefined,
    },
    candidates.map((candidate) => ({
      title: candidate.title,
      artist: candidate.artists[0] || "",
      durationMs: candidate.durationMs || undefined,
      track: candidate,
    }))
  );

  const winner = ranked[0];
  if (!winner || winner.rejected) return null;
  return winner.candidate.track;
}

/**
 * Where a stream was minted, so the probe sends the referer that signature
 * expects. A SoundCloud URL fetched with a YouTube referer is not refused -
 * it is simply not the request that was signed.
 */
function refererFor(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (/soundcloud\.com$/i.test(host)) return "https://soundcloud.com/";
  } catch {
    // a URL that does not parse will fail the probe, which is the point
  }
  return "https://music.youtube.com/";
}

/**
 * The last thing that happens before a URL is cached and handed over.
 *
 * A resolver returning a URL is not the same as a URL that plays. Two bytes
 * and a content type settle it: a 403, a 404, an HTML error page or an empty
 * body all mean "resolve again", and the caller gets to decide that here
 * instead of shipping a toast. The `hls` flag is also derived from what the
 * CDN actually said, not only from what the resolver guessed - a manifest is
 * a manifest whichever source produced it.
 */
class DeadStreamError extends Error {
  readonly manifest: boolean;
  constructor(message: string, manifest: boolean) {
    super(message);
    this.name = "DeadStreamError";
    this.manifest = manifest;
  }
}

async function verify(result: StreamResult, source: SourceId): Promise<StreamResult> {
  const probe = await probeStream(result.url, refererFor(result.url));
  const hls = Boolean(result.hls) || looksLikeManifest(result.url, probe.type);

  if (!probe.ok) {
    console.warn(
      `[resolve] ${source} URL failed preflight: ${probe.reason} ` +
        `(HTTP ${probe.status}, ${probe.type || "no type"}, ${probe.bytes} bytes)`
    );
    throw new DeadStreamError(`${probe.reason} (HTTP ${probe.status})`, hls);
  }

  if (probe.type) {
    console.log(
      `[resolve] ${source} ok: HTTP ${probe.status}, ${probe.type}, ` +
        `${probe.bytes} bytes${hls ? ", hls" : ""}`
    );
  }

  return { ...result, hls };
}

async function resolveWithFallback(track: Track): Promise<StreamResult> {
  let firstError: unknown = null;

  try {
    const direct = await adapterFor(track.source).resolve(track);
    return { ...(await verify(direct, track.source)), servedBy: track.source };
  } catch (error) {
    firstError = error;
    console.log(
      `[resolve] ${track.source}:${track.id} failed: ${String(error).slice(0, 140)}`
    );

    // A dead manifest URL from YouTube is the fingerprint of the InnerTube
    // client minting IOS HLS variants that answer 403 on the first segment.
    // Tripping the breaker parks that client for five minutes, so the retry
    // below lands on yt-dlp instead of asking the same question twice.
    if (error instanceof DeadStreamError && error.manifest && track.source === "ytmusic") {
      innertube.trip(`dead manifest for ${track.id}`);
      try {
        const retried = await adapterFor(track.source).resolve(track);
        return { ...(await verify(retried, track.source)), servedBy: track.source };
      } catch (again) {
        firstError = again;
        console.log(
          `[resolve] ${track.source}:${track.id} failed again: ${String(again).slice(0, 140)}`
        );
      }
    }
  }

  for (const source of FALLBACKS[track.source] ?? []) {
    if (!SEARCHABLE.includes(source)) continue;

    const substitute = await findSubstitute(track, source);
    if (!substitute) continue;

    try {
      const result = await adapterFor(source).resolve(substitute);
      const checked = await verify(result, source);
      console.log(
        `[resolve] ${track.source}:${track.id} served by ${source}:${substitute.id}`
      );
      return {
        ...checked,
        substituted: { ...substitute, source },
        servedBy: source,
      };
    } catch {
      // that provider failed too; the next hop is the last chance
    }
  }

  // Nothing in the chain is the same recording. That is a real "unavailable",
  // not a network problem: it is deterministic, so the queue should grey the
  // row and move on rather than retrying it on the next pass.
  if (isUnplayable(firstError)) throw firstError;
  throw new UnplayableError(track.id, unavailableReason(track));
}

function unavailableReason(track: Track): string {
  if (track.source === "spotify") return "Not on YouTube Music or SoundCloud.";
  if (track.source === "soundcloud") return "Not on SoundCloud or YouTube Music.";
  return "This track is not available.";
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

/**
 * The next few tracks, chosen the way the provider itself would choose them.
 *
 * Used only when the queue runs out. It comes from YouTube Music's own Up Next
 * feed, so the continuation is the one the real app would have played, and it
 * is filtered against the queue so a radio round cannot loop the same six
 * songs forever.
 */
export async function radio(
  seed: Track,
  exclude: string[],
  limit = 12
): Promise<Track[]> {
  const base = seed.source === "local" ? null : seed;

  // a local file has no video id, so the seed for radio is a text search
  if (!base) {
    const matches = await adapterFor("ytmusic")
      .search([seed.title, seed.artists[0]].filter(Boolean).join(" "), 1)
      .catch(() => []);
    if (!matches.length) return [];
    return radio(matches[0], exclude, limit);
  }

  const seen = new Set(exclude);
  const tracks = await radioYouTube(base, limit * 2);
  return tracks.filter((track) => !seen.has(`${track.source}:${track.id}`)).slice(0, limit);
}
