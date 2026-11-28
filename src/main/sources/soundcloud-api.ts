import type { StreamResult, Track } from "../../shared/types";

/**
 * SoundCloud's own web API, as a fast path.
 *
 * `scsearch` through yt-dlp costs a process spawn before it costs a socket, so
 * a SoundCloud search is roughly two seconds on a warm machine and a stream
 * resolve is worse. The same account, asked over `api-v2`, answers a search in
 * ~340 ms and a transcoding in ~470 ms.
 *
 * It needs a `client_id`, which SoundCloud publishes inside its own web bundle
 * and rotates whenever it feels like it. That is the whole fragility: the id is
 * scraped, cached for a few hours, and dropped the moment the API answers 401.
 * Nothing here is the only path - the caller keeps yt-dlp behind it - so a
 * rotation costs one slow search, not a broken source.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const API = "https://api-v2.soundcloud.com";
const CLIENT_TTL = 6 * 60 * 60 * 1000;

let clientId = "";
let clientAt = 0;
let clientPromise: Promise<string> | null = null;

async function get(url: string, timeoutMs = 8_000): Promise<Response> {
  return fetch(url, {
    headers: { "user-agent": UA, accept: "*/*" },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Find the current `client_id` in the site's own JavaScript.
 *
 * The bundle that carries it is one of the last few `a-v2.sndcdn.com` assets on
 * the page, so the newest ones are read first and the search stops at the first
 * hit. Reading all of them would be several megabytes for one string.
 */
async function scrapeClientId(): Promise<string> {
  const home = await get("https://soundcloud.com/");
  if (!home.ok) throw new Error(`soundcloud home ${home.status}`);
  const html = await home.text();

  const assets = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(
    (match) => match[1]
  );
  if (!assets.length) throw new Error("no soundcloud bundle found");

  for (const asset of assets.slice(-6).reverse()) {
    const response = await get(asset, 10_000).catch(() => null);
    if (!response?.ok) continue;
    const body = await response.text();
    const hit = body.match(/client_id\s*[:=]\s*"([A-Za-z0-9]{32})"/);
    if (hit) return hit[1];
  }
  throw new Error("client id not in bundle");
}

/** The current client id, scraped once and reused until it is rejected. */
export async function id(): Promise<string> {
  if (clientId && Date.now() - clientAt < CLIENT_TTL) return clientId;
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    try {
      const found = await scrapeClientId();
      clientId = found;
      clientAt = Date.now();
      return found;
    } finally {
      clientPromise = null;
    }
  })();

  return clientPromise;
}

export function invalidate(): void {
  clientId = "";
  clientAt = 0;
}

/** Scrape the id before the first search so it is not the cold-start cost. */
export function warm(): void {
  void id().catch(() => undefined);
}

/** Drop the cached id and scrape a fresh one, once. */
async function refresh(): Promise<string> {
  invalidate();
  return id();
}

interface ApiTrack {
  id?: number;
  title?: string;
  duration?: number;
  permalink_url?: string;
  artwork_url?: string | null;
  user?: { username?: string; avatar_url?: string };
  media?: { transcodings?: { url?: string; preset?: string; format?: { protocol?: string } }[] };
  policy?: string;
}

/**
 * SoundCloud serves one artwork per track at every size on the same path, so
 * the largest variant is a suffix swap. `t500x500` is the biggest they publish.
 */
function artFor(row: ApiTrack): string {
  const url = row.artwork_url || row.user?.avatar_url || "";
  if (!url) return "";
  return url.replace(/-large\./, "-t500x500.").replace(/-crop\./, "-t500x500.");
}

function toTrack(row: ApiTrack): Track | null {
  const url = row.permalink_url || "";
  if (!url.startsWith("https://soundcloud.com/")) return null;
  const raw = (row.title || "").trim();
  if (!raw) return null;

  // soundcloud titles are "Artist - Title" far more often than not
  const split = raw.indexOf(" - ");
  const artistFromTitle = split > 0 ? raw.slice(0, split).trim() : "";
  const title = split > 0 ? raw.slice(split + 3).trim() : raw;

  return {
    id: row.id ? String(row.id) : url,
    source: "soundcloud",
    title,
    artists: [artistFromTitle || row.user?.username || "Unknown artist"],
    durationMs: Math.round(row.duration || 0),
    artUrl: artFor(row),
    url,
  };
}

export async function search(query: string, limit = 24): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const run = async (key: string): Promise<ApiTrack[]> => {
    const response = await get(
      `${API}/search/tracks?q=${encodeURIComponent(trimmed)}&client_id=${key}&limit=${limit}&app_locale=en`
    );
    if (response.status === 401 || response.status === 403) throw new Error("client id rejected");
    if (!response.ok) throw new Error(`soundcloud search ${response.status}`);
    const body = (await response.json()) as { collection?: ApiTrack[] };
    return body.collection || [];
  };

  let rows: ApiTrack[];
  try {
    rows = await run(await id());
  } catch (error) {
    // a rotated id is worth exactly one retry; a network fault is not
    if (!(error instanceof Error) || !error.message.includes("client id rejected")) throw error;
    rows = await run(await refresh());
  }

  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const row of rows) {
    const track = toTrack(row);
    if (!track || seen.has(track.url)) continue;
    seen.add(track.url);
    tracks.push(track);
  }
  return tracks;
}

/** Prefer the highest-bitrate AAC manifest, then anything else playable. */
function pickTranscoding(
  list: { url?: string; preset?: string; format?: { protocol?: string } }[]
): { url?: string; preset?: string; format?: { protocol?: string } } | null {
  const usable = list.filter((item) => item.url);
  if (!usable.length) return null;
  const order = ["http_mp3_128", "aac_160k", "hls_aac_160k", "hls_mp3_128k", "mp3_0_1"];
  for (const preset of order) {
    const hit = usable.find((item) => item.preset === preset);
    if (hit) return hit;
  }
  return usable[0];
}

/**
 * Resolve a track to a playable URL.
 *
 * A `track` id that is not numeric came from a yt-dlp entry or an old library
 * and cannot be looked up here, so those are refused rather than guessed at -
 * the caller falls back to the binary for them.
 */
export async function resolveStream(track: Track): Promise<StreamResult> {
  if (!/^\d+$/.test(track.id)) throw new Error("not a soundcloud track id");

  const run = async (key: string): Promise<StreamResult> => {
    const detail = await get(`${API}/tracks/${track.id}?client_id=${key}`);
    if (detail.status === 401 || detail.status === 403) throw new Error("client id rejected");
    if (!detail.ok) throw new Error(`soundcloud track ${detail.status}`);

    const body = (await detail.json()) as ApiTrack;
    const chosen = pickTranscoding(body.media?.transcodings || []);
    if (!chosen?.url) throw new Error("no transcoding");

    const resolved = await get(`${chosen.url}?client_id=${key}`);
    if (!resolved.ok) throw new Error(`soundcloud transcoding ${resolved.status}`);
    const payload = (await resolved.json()) as { url?: string };
    if (!payload.url) throw new Error("no stream url");

    const hls =
      chosen.format?.protocol === "hls" ||
      /\.m3u8(\?|$)/i.test(payload.url) ||
      payload.url.includes("m3u8");

    return { url: payload.url, expiresAt: Date.now() + 2 * 60 * 60 * 1000, hls };
  };

  try {
    return await run(await id());
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("client id rejected")) throw error;
    return run(await refresh());
  }
}
