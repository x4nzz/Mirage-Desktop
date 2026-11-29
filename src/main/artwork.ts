import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArtistAlbum, ArtistProfile, Track } from "../shared/types";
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
 *
 * Two things changed after the first release and both are about speed:
 *
 *   - the URL is snapped to the size the UI will paint, because Deezer's
 *     CDN resizes on demand and a 1000px JPEG for a 40px row is ~300 KB
 *     of nothing. This is the trick BitChord uses on googleusercontent.
 *   - the bytes are cached on disk and served over `mirage://art/`, so a
 *     cover is fetched once per machine, not once per paint.
 */

export type ArtSize = "thumb" | "grid" | "full";

/**
 * `full` is the now-playing bed, which is a 100% width column: 700 CSS px on a
 * 1440 window, so 1400 device px at 2x. Deezer's CDN answers 1800 and 403s at
 * 2000; iTunes serves its own master for any request above it, measured at
 * 167 KB from 2000 upward, so asking for 3000 costs nothing over asking 1400.
 */
const PIXELS: Record<ArtSize, number> = {
  thumb: 128,
  grid: 400,
  full: 1400,
};

const DEEZER_MAX = 1800;
/** above this iTunes returns the source file regardless of what was asked */
const ITUNES_MASTER = 3000;

const ACCEPT = 0.62;
/** above this, the second tier is not worth a request */
const CONFIDENT = 0.86;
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
  // The file name carries a version because the query changed shape: a v1
  // entry for "Widebody (Official Audio)" recorded a null - the search asked
  // Deezer for that literal string and Deezer had nothing - and a null is
  // cached for thirty days. Reusing the name would keep every one of those
  // misses alive after the fix that causes them to hit.
  return join(app.getPath("userData"), "artwork-cache-v2.json");
}

/* ----------------------------------------------------------
   search titles
   ----------------------------------------------------------
   The catalogue is clean and the adapter is not. Deezer holds "Widebody";
   YouTube Music holds "Widebody (Official Audio)", "Widebody (feat. Kanye
   West) [Prod. by Pharrell]", and "Widebody | Album Name". A quoted Deezer
   query for the second string returns zero rows, so the resolver falls through
   three tiers to a letter tile - which is why the shelf was full of them.

   Scoring still runs on the raw title: `normalise` already strips brackets and
   credits, so the raw string is the more honest thing to compare. Only the
   outbound query is cleaned, and only in the ways a catalogue differs.
   ---------------------------------------------------------- */

/** Anything bracketed, in any bracket shape. */
const BRACKETED = /[([{][^)\]}]*[)\]}]+/g;

/**
 * A credit that runs to the end of the string without brackets.
 *
 * `with` is deliberately absent: "Dancing With Myself" is a title, not a
 * credit, and the cost of guessing wrong is a song that never gets art.
 */
const CREDIT_TAIL = /\s+\b(feat\.?|ft\.?|featuring|prod\.?|produced by)\b[\s\S]*$/i;

/**
 * A trailing dash segment that says nothing about the song.
 *
 * Only whole segments are dropped, and only when the segment is nothing but
 * noise. "Song - Official Video" loses its tail; "Song - Live at Wembley"
 * keeps it, because that is a different recording and the matcher should see
 * it.
 */
const NOISE_TAIL =
  /^(official\s+)?(music\s+)?(video|audio|lyric[s]?\s*(video)?|visuali[sz]er|hd|hq|4k|mv|m\/v|topic|full\s+album|remaster(ed)?(\s+\d{4})?|explicit)$/i;

/**
 * The string to send to a catalogue.
 *
 * Never returns empty: a title made entirely of noise is still the only lead
 * the resolver has, and asking for nothing is a guaranteed miss.
 */
export function searchTitle(raw: string): string {
  let value = raw
    .replace(BRACKETED, " ")
    .replace(CREDIT_TAIL, " ")
    // YouTube Music joins "song | album" and the pipe is never part of a title
    .split("|")[0]
    .replace(/\s+/g, " ")
    .trim();

  const segments = value.split(/\s+[-\u2013\u2014]\s+/);
  while (segments.length > 1 && NOISE_TAIL.test(segments[segments.length - 1].trim())) {
    segments.pop();
  }
  value = segments.join(" - ").trim();

  return value.length >= 2 ? value : raw.trim();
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
   sizing
   ---------------------------------------------------------- */

const DEEZER_SIZE = /\/(\d+)x(\d+)-/;

/**
 * Deezer serves one file per named size on the same path shape, so the
 * requested dimension is a substring swap. Anything that does not match
 * the pattern is left alone rather than guessed at.
 */
function sizeDeezer(url: string, px: number): string {
  if (!DEEZER_SIZE.test(url)) return url;
  return url.replace(DEEZER_SIZE, `/${Math.min(px, DEEZER_MAX)}x${Math.min(px, DEEZER_MAX)}-`);
}

/** iTunes answers any NxNbb, and 100x100 is what the search index returns */
function sizeItunes(url: string, px: number): string {
  const want = px >= 1000 ? ITUNES_MASTER : px;
  return url.replace(/\/\d+x\d+(bb|-\d+)?\.(jpg|png|jpeg)$/i, `/${want}x${want}bb.$2`);
}

/** the archive only stores 250, 500 and 1200 */
function sizeCoverArt(url: string, px: number): string {
  const bucket = px <= 250 ? 250 : px <= 500 ? 500 : 1200;
  return url.replace(/front-(\d+)$/, `front-${bucket}`);
}

function sized(url: string, provider: Provider | null, size: ArtSize): string {
  const px = PIXELS[size];
  if (provider === "deezer") return sizeDeezer(url, px);
  if (provider === "itunes") return sizeItunes(url, px);
  if (provider === "coverart") return sizeCoverArt(url, px);
  return url;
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
  const artist = searchTitle(track.artists[0] || "");
  const title = searchTitle(track.title);
  const term = [title, artist].filter(Boolean).join(" ");

  // Deezer's advanced syntax - `track:"X" artist:"Y"` - answers `{"data":[]}`
  // for titles it plainly holds, measured on this machine against "Hyperreal"
  // by Flume, which is the first row of the plain query. A fielded query that
  // silently returns nothing is worse than no query at all, so the plain term
  // is the only one sent and the matcher does the filtering.
  const search = (q: string): Promise<{ data?: DeezerTrack[] }> =>
    getJson<{ data?: DeezerTrack[] }>(
      "https://api.deezer.com/search?limit=8&q=" + encodeURIComponent(q),
      { timeoutMs: 5_000 }
    );

  let payload = await search(term);
  let rows = payload.data || [];
  if (!rows.length && artist) {
    payload = await search(title);
    rows = payload.data || [];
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

async function fromItunes(track: Track): Promise<Hit[]> {
  const term = [searchTitle(track.title), searchTitle(track.artists[0] || "")]
    .filter(Boolean)
    .join(" ");
  const url =
    "https://itunes.apple.com/search?entity=song&limit=10&term=" +
    encodeURIComponent(term);

  const payload = await getJson<{ results?: ItunesTrack[] }>(url, { timeoutMs: 5_000 });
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
    hits.push({ url: row.artworkUrl100, provider: "itunes", score });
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
    `recording:"${searchTitle(track.title).replace(/"/g, "")}"`,
    track.artists[0]
      ? `artist:"${searchTitle(track.artists[0]).replace(/"/g, "")}"`
      : "",
  ]
    .filter(Boolean)
    .join(" AND ");

  const payload = await getJson<{ recordings?: MusicBrainzRecording[] }>(
    `https://musicbrainz.org/ws/2/recording/?fmt=json&limit=5&query=${encodeURIComponent(query)}`,
    { timeoutMs: 7_000 }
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

/**
 * Deezer answers first and usually alone. Firing iTunes in parallel with it
 * doubled the request count for every track to save latency on the ~8% that
 * Deezer misses - a bad trade when a search grid asks for twenty-four
 * covers at once.
 */
async function canonical(track: Track): Promise<Hit | null> {
  await loadCache();
  const key = trackKey(track);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < TTL) {
    return cached.url && cached.provider
      ? { url: cached.url, provider: cached.provider, score: 1 }
      : null;
  }

  const deezer = await settle(fromDeezer(track));
  let hit = best(deezer || []);

  if (!hit || hit.score < CONFIDENT) {
    const itunes = await settle(fromItunes(track));
    const second = best(itunes || []);
    if (second && (!hit || second.score > hit.score)) hit = second;
  }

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

  return hit;
}

export async function resolveArtwork(
  track: Track,
  size: ArtSize = "full"
): Promise<string | null> {
  const hit = await canonical(track);

  // No catalogue cover is not the same as no cover. Every adapter already
  // carries a real image - the YouTube Music thumbnail, the SoundCloud
  // artwork_url, the embedded tag on a local file - and it is the track's
  // actual art even when it is 16:9. Returning it here means the UI crops a
  // photograph instead of painting a monogram, which is the difference
  // between a library that looks populated and one that looks broken.
  if (!hit?.url) return track.artUrl || null;

  // The URL goes out as https rather than through `mirage://art/`. Chromium
  // refuses a custom scheme in an image element ("src can only be of
  // http/https/data/blob"), so a disk-cached cover rendered as a grey hole -
  // and the same URL is what the Discord presence and the OS media card need.
  // The CDN's own cache headers do the caching that the disk cache was for.
  return sized(hit.url, hit.provider, size);
}

/**
 * Search results arrive as a batch. Resolving thirty of them at once would
 * open thirty sockets and trip Deezer's burst limit, so the batch is walked
 * with a fixed concurrency and every miss is cached.
 */
export async function resolveArtworkBatch(
  tracks: Track[],
  size: ArtSize = "grid",
  concurrency = 6
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < tracks.length) {
      const track = tracks[cursor++];
      const url = await resolveArtwork(track, size).catch(() => null);
      if (url) out[trackKey(track)] = url;
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tracks.length) }, worker)
  );
  return out;
}

/* ----------------------------------------------------------
   artist profiles
   ----------------------------------------------------------
   An artist page needs a portrait, and a portrait is the one thing a track
   search cannot give you: every result is a cover. Deezer's artist endpoint
   carries `picture_xl` (1000px) and a discography, which is enough for the
   hero without another provider.

   The name is matched strictly. `search/artist?q=flume` returns Flume first
   and a dozen tribute acts after it; taking result zero is right almost every
   time and taking the best-scoring one is right the rest of the time.
   ---------------------------------------------------------- */

interface DeezerArtist {
  id?: number;
  name?: string;
  picture_xl?: string;
  picture_big?: string;
  nb_fan?: number;
}

interface DeezerAlbum {
  title?: string;
  cover_xl?: string;
  cover_big?: string;
  release_date?: string;
  record_type?: string;
}

/** Lowercase, accent-free, punctuation-free - the same shape the matcher uses. */
function plain(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const profiles = new Map<string, { profile: ArtistProfile; at: number }>();
const PROFILE_TTL = 6 * 60 * 60 * 1000;

export async function resolveArtist(name: string): Promise<ArtistProfile> {
  const clean = name.trim();
  const empty: ArtistProfile = { name: clean, photo: null, albums: [], fans: 0 };
  if (!clean) return empty;

  const key = plain(clean);
  const cached = profiles.get(key);
  if (cached && Date.now() - cached.at < PROFILE_TTL) return cached.profile;

  const search = await settle(
    getJson<{ data?: DeezerArtist[] }>(
      `https://api.deezer.com/search/artist?limit=8&q=${encodeURIComponent(clean)}`,
      { timeoutMs: 5_000 }
    )
  );

  const rows = search?.data || [];
  let bestRow: DeezerArtist | null = null;
  let bestScore = 0;
  const wanted = plain(clean);
  for (const row of rows) {
    if (!row.id || !row.name) continue;
    const candidate = plain(row.name);
    let score = 0;
    if (candidate === wanted) score = 1;
    else if (candidate.startsWith(wanted) || wanted.startsWith(candidate)) score = 0.8;
    else if (candidate.includes(wanted) || wanted.includes(candidate)) score = 0.6;
    else continue;
    // a bigger audience breaks ties between identically-named acts
    score += Math.min(0.15, (row.nb_fan || 0) / 2_000_000);
    if (score > bestScore) {
      bestScore = score;
      bestRow = row;
    }
  }

  if (!bestRow) {
    profiles.set(key, { profile: empty, at: Date.now() });
    return empty;
  }

  const discography = await settle(
    getJson<{ data?: DeezerAlbum[] }>(
      `https://api.deezer.com/artist/${bestRow.id}/albums?limit=24`,
      { timeoutMs: 5_000 }
    )
  );

  const albums: ArtistAlbum[] = [];
  const seen = new Set<string>();
  for (const row of discography?.data || []) {
    const art = row.cover_xl || row.cover_big;
    if (!art || !row.title) continue;
    const dedupe = plain(row.title);
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    albums.push({
      title: row.title,
      art: sizeDeezer(art, 500),
      year: row.release_date ? Number(row.release_date.slice(0, 4)) || null : null,
      kind: row.record_type || "album",
    });
  }

  const profile: ArtistProfile = {
    name: bestRow.name || clean,
    photo: bestRow.picture_xl
      ? sizeDeezer(bestRow.picture_xl, 1000)
      : bestRow.picture_big
        ? sizeDeezer(bestRow.picture_big, 500)
        : null,
    albums: albums.slice(0, 18),
    fans: bestRow.nb_fan || 0,
  };

  profiles.set(key, { profile, at: Date.now() });
  return profile;
}
