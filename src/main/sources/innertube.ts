import type { StreamResult, Track } from "../../shared/types";
import { looksLikeManifest } from "../stream-proxy";

/**
 * The fast path.
 *
 * yt-dlp is a process: a cold spawn costs ~300 ms before it has even opened a
 * socket, and the client ladder can turn one resolve into four spawns. That is
 * fine for a repair path and unacceptable for a player that is supposed to feel
 * instant. InnerTube is the same protocol yt-dlp speaks, in-process, so a
 * search is one HTTP round trip and a resolve is two.
 *
 * It is also the fragile path. YouTube rotates its player and its PO-token
 * requirements without warning, and a library that tracks that rotation will
 * always lag the binary that exists to track it. So this module is a *fast
 * path*, never the only path: every call returns a result or throws, and the
 * caller falls back to yt-dlp on a throw. A circuit breaker stops a broken
 * InnerTube from costing 2 s on every track in a queue.
 *
 * Loaded with a dynamic `import()` because youtubei.js is ESM-only and the
 * main process bundles to CJS. The import is external, so it stays a real
 * `import()` at runtime and Node resolves it normally.
 */

type InnertubeClient = import("youtubei.js").Innertube;

/**
 * Structural shapes rather than the package's own class types.
 *
 * youtubei.js does not export its parser classes from the package root, and
 * the ones it does export change shape between minors. Declaring the three
 * fields this module actually reads keeps a patch bump from breaking the
 * typecheck, and makes it obvious how little of the library is being relied on.
 */
interface RawThumbnail {
  url: string;
  width?: number;
}

interface RawCredit {
  name?: string;
}

interface RawSong {
  id?: string;
  title?: string;
  duration?: { text?: string; seconds?: number };
  artists?: RawCredit[];
  authors?: RawCredit[];
  thumbnails?: RawThumbnail[];
}

interface RawVideo {
  video_id?: string;
  title?: { toString(): string } | string;
  author?: RawCredit;
  duration?: { text?: string; seconds?: number };
  thumbnails?: RawThumbnail[];
}

interface RawPanelVideo extends RawVideo {
  artists?: RawCredit[];
}

const FAILURE_LIMIT = 3;
const BACKOFF_MS = 5 * 60 * 1000;

let clientPromise: Promise<InnertubeClient | null> | null = null;
let failures = 0;
let disabledUntil = 0;

function available(): boolean {
  return Date.now() >= disabledUntil;
}

function noteFailure(reason: string): void {
  failures += 1;
  console.warn(`[innertube] ${reason} (${failures}/${FAILURE_LIMIT})`);
  if (failures >= FAILURE_LIMIT) {
    disabledUntil = Date.now() + BACKOFF_MS;
    failures = 0;
    console.warn("[innertube] backing off, yt-dlp only for five minutes");
  }
}

function noteSuccess(): void {
  failures = 0;
}

async function client(): Promise<InnertubeClient | null> {
  if (!available()) return null;
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    try {
      const module = await import("youtubei.js");
      const created = await module.Innertube.create({
        // the player is what deciphers `n`-parameter signatures. Without it
        // every URL comes back as a 403, which is the exact failure this
        // module exists to avoid.
        retrieve_player: true,
        generate_session_locally: true,
        lang: "en",
        location: "US",
      });
      console.log("[innertube] client ready");
      return created;
    } catch (error) {
      noteFailure(`create failed: ${String(error).slice(0, 160)}`);
      clientPromise = null;
      return null;
    }
  })();

  return clientPromise;
}

/** Drop the singleton so the next call rebuilds the session. */
export function reset(): void {
  clientPromise = null;
}

/**
 * Park the client from outside.
 *
 * The breaker counts failures this module sees. A URL that resolves and then
 * dies on the wire is a failure it cannot see, so the preflight in the
 * registry reports it here - which is what stops the next resolve from asking
 * the same client for another dead manifest.
 */
export function trip(reason: string): void {
  noteFailure(reason);
  clientPromise = null;
}

/**
 * Build the client before anyone asks for it.
 *
 * `Innertube.create` fetches the player script and wires up the signature
 * decipher, and that setup - not the search itself - is most of the cost of the
 * first query. Doing it a couple of seconds after the window is up means the
 * first thing a user types lands on a warm client instead of paying for it
 * while they watch a spinner.
 */
export function warm(): void {
  void client().catch(() => null);
}

/* ----------------------------------------------------------
   shapes
   ---------------------------------------------------------- */

/** YouTube hands back `MM:SS` or `H:MM:SS`; both appear in music results. */
function parseClock(value: string | undefined): number {
  if (!value) return 0;
  const parts = value.trim().split(":").map((part) => Number(part));
  if (parts.some((part) => Number.isNaN(part))) return 0;
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return Math.round(seconds * 1000);
}

function widest(thumbnails: RawThumbnail[] | undefined): string {
  if (!thumbnails?.length) return "";
  return [...thumbnails].sort((a, b) => (b.width || 0) - (a.width || 0))[0].url;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function toTrack(item: RawSong): Track | null {
  const id = item.id;
  if (!id || !VIDEO_ID.test(id)) return null;

  const title = item.title || "";
  if (!title) return null;

  const credited = item.artists ?? item.authors ?? [];
  const artists = credited
    .map((credit) => credit.name)
    .filter((name): name is string => Boolean(name));

  return {
    id,
    source: "ytmusic",
    title,
    artists: artists.length ? artists : ["Unknown artist"],
    durationMs: parseClock(item.duration?.text),
    artUrl: widest(item.thumbnails) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    url: `https://www.youtube.com/watch?v=${id}`,
  };
}

/* ----------------------------------------------------------
   search
   ---------------------------------------------------------- */

/**
 * YouTube Music's own catalogue, not the video index.
 *
 * The difference matters: a video search for "Nights" returns a lyric upload,
 * a live cut and a reaction before it returns the album track, because the
 * video index ranks by watch time. The music index ranks by *being the song*.
 */
export async function search(query: string, limit = 24): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed || !available()) return [];

  const yt = await client();
  if (!yt) return [];

  try {
    const results = await yt.music.search(trimmed, { type: "song" });
    const songs = (results.songs?.contents ?? []) as unknown as RawSong[];

    const tracks: Track[] = [];
    const seen = new Set<string>();
    for (const item of songs) {
      const track = toTrack(item);
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
      if (tracks.length >= limit) break;
    }

    // A catalogue miss (obscure upload, non-music video) still deserves an
    // answer, so widen to the video index rather than returning nothing.
    if (tracks.length < 3) {
      const videoResults = await yt.search(trimmed, { type: "video" });
      const videos = (videoResults.videos ?? []) as unknown as RawVideo[];
      for (const video of videos) {
        const id = video.video_id;
        if (!id || !VIDEO_ID.test(id) || seen.has(id)) continue;
        seen.add(id);
        tracks.push({
          id,
          source: "ytmusic",
          title: video.title?.toString() || "Unknown",
          artists: [video.author?.name || "Unknown artist"],
          durationMs: parseClock(video.duration?.text),
          artUrl: widest(video.thumbnails) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${id}`,
        });
        if (tracks.length >= limit) break;
      }
    }

    if (tracks.length) noteSuccess();
    return tracks;
  } catch (error) {
    noteFailure(`search failed: ${String(error).slice(0, 160)}`);
    reset();
    return [];
  }
}

/* ----------------------------------------------------------
   resolve
   ---------------------------------------------------------- */

/** googlevideo stamps its own expiry into the URL; trusting it beats a guess. */
function expiryFrom(url: string, fallbackMs: number): number {
  try {
    const expire = new URL(url).searchParams.get("expire");
    if (expire) {
      const stamp = Number(expire) * 1000;
      // a URL that claims to already be dead is a broken URL
      if (Number.isFinite(stamp) && stamp > Date.now()) return stamp;
    }
  } catch {
    // not a parseable URL: fall through
  }
  return Date.now() + fallbackMs;
}

const RESOLVE_TTL = 4 * 60 * 60 * 1000;

/**
 * Client ladder for playback, not for metadata.
 *
 * YouTube now answers most web clients with SABR: adaptive formats that carry
 * neither a `url` nor a `signature_cipher`, because the media is meant to be
 * fetched through their own streaming protocol. That is fine for youtube.com
 * and useless here - there is nothing to hand an `<audio>` element.
 *
 * IOS still returns two plain AAC renditions with direct URLs, which is the
 * whole reason it leads. ANDROID is the backup: it usually answers SABR too,
 * but on the videos where IOS is geo-blocked it is the one that does not.
 * Anything both clients refuse goes to yt-dlp, whose ladder is wider.
 */
const PLAYBACK_CLIENTS = ["IOS", "ANDROID"] as const;

export async function resolve(videoId: string): Promise<StreamResult> {
  if (!VIDEO_ID.test(videoId)) throw new Error("not a video id");
  if (!available()) throw new Error("innertube disabled");

  const yt = await client();
  if (!yt) throw new Error("innertube unavailable");

  let lastError = "no audio format";

  for (const clientName of PLAYBACK_CLIENTS) {
    try {
      const info = await yt.getInfo(videoId, { client: clientName });

      const status = info.playability_status;
      if (status?.status !== "OK") {
        lastError = status?.reason || status?.status || "unplayable";
        continue;
      }

      const formats = (info.streaming_data?.adaptive_formats ?? []).filter(
        (format) => format.has_audio && !format.has_video
      );

      // highest bitrate first; a format with neither url nor cipher cannot be
      // played at all, so it is dropped before the sort
      const playable = formats
        .filter((format) => Boolean(format.url || format.signature_cipher))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

      if (!playable.length) {
        lastError = "SABR-only response, no direct audio";
        continue;
      }

      const url = await playable[0].decipher(yt.session.player);
      if (!url) {
        lastError = "could not decipher stream URL";
        continue;
      }

      noteSuccess();
      // The IOS client answers with an HLS variant for most videos now. The
      // renderer has to know: an `<audio>` element handed an m3u8 fails in the
      // demuxer with code 4, which reads as "no supported source was found".
      return { url, expiresAt: expiryFrom(url, RESOLVE_TTL), hls: looksLikeManifest(url) };
    } catch (error) {
      lastError = String(error).slice(0, 160);
    }
  }

  noteFailure(`resolve ${videoId}: ${lastError}`);
  throw new Error(lastError);
}

/* ----------------------------------------------------------
   radio
   ---------------------------------------------------------- */

/**
 * YouTube Music's "Up Next" queue for a video.
 *
 * This is the real radio: the same list the music app would autoplay, ranked
 * by the same model, not a keyword search for the artist's name. It is what
 * makes the end of a queue sound like a continuation instead of a shuffle.
 */
export async function upNext(videoId: string, limit = 12): Promise<Track[]> {
  if (!VIDEO_ID.test(videoId) || !available()) return [];

  const yt = await client();
  if (!yt) return [];

  try {
    const panel = await yt.music.getUpNext(videoId, true);
    const entries = (panel.contents ?? []) as unknown as RawPanelVideo[];
    const tracks: Track[] = [];
    const seen = new Set<string>([videoId]);

    for (const video of entries) {
      // the panel mixes wrapped entries and automix previews; only the plain
      // video shape carries a usable id
      const id = video.video_id;
      if (!id || !VIDEO_ID.test(id) || seen.has(id)) continue;
      seen.add(id);

      const credited = video.artists ?? [];
      const artists = credited
        .map((credit) => credit.name)
        .filter((name): name is string => Boolean(name));
      const fallback = video.author?.name || "Unknown artist";

      tracks.push({
        id,
        source: "ytmusic",
        title: video.title?.toString() || "Unknown",
        artists: artists.length ? artists : [fallback],
        durationMs: parseClock(video.duration?.text),
        artUrl: widest(video.thumbnails) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${id}`,
      });

      if (tracks.length >= limit) break;
    }

    if (tracks.length) noteSuccess();
    return tracks;
  } catch (error) {
    noteFailure(`upNext ${videoId}: ${String(error).slice(0, 160)}`);
    return [];
  }
}

/* ----------------------------------------------------------
   health
   ---------------------------------------------------------- */

export function status(): { ok: boolean; failures: number; backoffMs: number } {
  return {
    ok: available(),
    failures,
    backoffMs: Math.max(0, disabledUntil - Date.now()),
  };
}
