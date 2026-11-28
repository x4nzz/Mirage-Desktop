import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Track } from "../shared/types";
import { getJson, settle } from "./net";
import { scoreMatch } from "./match";

/**
 * Square, high-resolution cover art.
 *
 * A YouTube thumbnail is a video still: 16:9, 480 wide, often a face, a
 * frame of the music video, or the artist's logo. Pasting it into a 420px
 * square card is what makes a player look cheap.
 *
 * So the artwork comes from a catalogue instead, in tiers:
 *
 *   deezer   1000x1000, public, no key, best coverage for current music
 *   itunes   1200x1200 after upscaling the 100x100 URL, best for older
 *            releases and for anything Deezer indexes badly
 *   coverart MusicBrainz + Cover Art Archive, slow and rate-limited, but
 *            it is the only one that gets a lot of small-label and
 *            archival releases right
 *
 * Every hit is scored against the track title, artist and duration before
 * it is accepted, so a wrong cover is worse than no cover.
 */

const ACCEPT = 0.62;
const TTL = 30 * 24 * 60 * 60 * 1000;

type Provider = "deezer" | "itunes" | "coverart";

interface Hit {
  url: string;
  provider: Provider;
  score: number;
}

interface CacheEntry {
  url: string | null;
  provider: Provider | null;
  at: number;
}

const cache = new Map<string, CacheEntry>();
let cacheLoaded = false;
let writeTimer: NodeJS.Timeout | null = null;

function cachePath(): string {
  return join(app.getPath("userData"), "artwork-cache.json");
}

async function loadCache(): Promise<void> {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const raw = await readFile(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && now - entry.at < TTL) cache.set(key, entry);
    }
  } catch {
    // no cache yet, or it was written by a build that changed shape
  }
}

function scheduleWrite(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    const payload: Record<string, CacheEntry> = {};
    for (const [key, entry] of cache) payload[key] = entry;
    void writeFile(cachePath(), JSON.stringify(payload), "utf8").catch(() => undefined);
  }, 1_500);
}

function trackKey(track: Track): string {
  return `${track.source}:${track.id}`;
}

/* ----------------------------------------------------------
   providers
   ---------------------------------------------------------- */

interface DeezerTrack {
  title?: string;
  duration?: number;
  artist?: { name?: string };
  album?: { title?: string; cover_xl?: string; cover_big?: string };
}

async function fromDeezer(track: Track): Promise<Hit[]> {
  const artist = track.artists[0] || "";
  const term = [track.title, artist].filter(Boolean).join(" ");
  const url =
    "https://api.deezer.com/search?limit=10&q=" +
    encodeURIComponent(artist ? `track:"${track.title}" artist:"${artist}"` : term);

  const payload = await getJson<{ data?: DeezerTrack[] }>(url, { timeoutMs: 7_000 });
  const rows = payload.data || [];
  if (!rows.length && artist) {
    const loose = await getJson<{ data?: DeezerTrack[] }>(
      "https://api.deezer.com/search?limit=10&q=" + encodeURIComponent(term),
      { timeoutMs: 7_000 }
    );
    rows.push(...(loose.data || []));
  }

  const hits: Hit[] = [];
  for (const row of rows) {
    const image = row.album?.cover_xl || row.album?.cover_big;
    if (!image) continue;
    const score = scoreMatch(
      { title: track.title, artists: track.artists, durationMs: track.durationMs },
      {
        title: row.title || "",
        artist: row.artist?.name || "",
        durationMs: row.duration ? row.duration * 1000 : undefined,
      }
    );
    hits.push({ url: image, provider: "deezer", score });
  }
  return hits;
}

interface ItunesTrack {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
}

function upscaleItunes(url: string): string {
  return url.replace(/\/\d+x\d+(bb|-\d+)?\.(jpg|png|jpeg)$/i, "/1200x1200bb.$2");
}

async function fromItunes(track: Track): Promise<Hit[]> {
  const term = [track.title, track.artists[0] || ""].filter(Boolean).join(" ");
  const url =
    "https://itunes.apple.com/search?entity=song&limit=12&term=" +
    encodeURIComponent(term);

  const payload = await getJson<{ results?: ItunesTrack[] }>(url, { timeoutMs: 7_000 });
  const hits: Hit[] = [];
  for (const row of payload.results || []) {
    if (!row.artworkUrl100) continue;
    const score = scoreMatch(
      { title: track.title, artists: track.artists, durationMs: track.durationMs },
      {
        title: row.trackName || "",
        artist: row.artistName || "",
        durationMs: row.trackTimeMillis,
      }
    );
    hits.push({ url: upscaleItunes(row.artworkUrl100), provider: "itunes", score });
  }
  return hits;
}

interface MusicBrainzRecording {
  title?: string;
  length?: number;
  score?: number;
  releases?: { id?: string }[];
}

/**
 * MusicBrainz asks for one request per second from anonymous clients and
 * will start answering 503 above that, so the last tier is throttled and
 * only reached when the fast tiers miss.
 */
let lastBrainz = 0;

async function fromCoverArtArchive(track: Track): Promise<Hit[]> {
  const wait = Math.max(0, 1_100 - (Date.now() - lastBrainz));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastBrainz = Date.now();

  const query = [
    `recording:"${track.title.replace(/"/g, "")}"`,
    track.artists[0] ? `artist:"${track.artists[0].replace(/"/g, "")}"` : "",
  ]
    .filter(Boolean)
    .join(" AND ");

  const payload = await getJson<{ recordings?: MusicBrainzRecording[] }>(
    `https://musicbrainz.org/ws/2/recording/?fmt=json&limit=5&query=${encodeURIComponent(query)}`,
    { timeoutMs: 8_000 }
  );

  const hits: Hit[] = [];
  for (const row of payload.recordings || []) {
    const release = row.releases?.[0]?.id;
    if (!release) continue;
    const score = scoreMatch(
      { title: track.title, artists: track.artists, durationMs: track.durationMs },
      { title: row.title || "", artist: track.artists[0] || "", durationMs: row.length }
    );
    hits.push({
      url: `https://coverartarchive.org/release/${release}/front-1200`,
      provider: "coverart",
      score,
    });
  }
  return hits;
}

/* ----------------------------------------------------------
   resolver
   ---------------------------------------------------------- */

function best(hits: Hit[]): Hit | null {
  let winner: Hit | null = null;
  for (const hit of hits) {
    if (hit.score < ACCEPT) continue;
    if (!winner || hit.score > winner.score) winner = hit;
  }
  return winner;
}

export async function resolveArtwork(track: Track): Promise<string | null> {
  await loadCache();
  const key = trackKey(track);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < TTL) return cached.url;

  const [deezer, itunes] = await Promise.all([
    settle(fromDeezer(track)),
    settle(fromItunes(track)),
  ]);

  let hit = best([...(deezer || []), ...(itunes || [])]);

  if (!hit) {
    const archive = await settle(fromCoverArtArchive(track));
    hit = best(archive || []);
  }

  cache.set(key, {
    url: hit?.url ?? null,
    provider: hit?.provider ?? null,
    at: Date.now(),
  });
  scheduleWrite();

  return hit?.url ?? null;
}

/**
 * Search results arrive as a batch. Resolving thirty of them at once would
 * open thirty sockets and trip Deezer's burst limit, so the batch is walked
 * with a small fixed concurrency and every miss is cached.
 */
export async function resolveArtworkBatch(
  tracks: Track[],
  concurrency = 3
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < tracks.length) {
      const track = tracks[cursor++];
      const url = await resolveArtwork(track).catch(() => null);
      if (url) out[trackKey(track)] = url;
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tracks.length) }, worker)
  );
  return out;
}
