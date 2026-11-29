import type { StreamResult, Track } from "../../shared/types";
import { looksLikeManifest } from "../stream-proxy";
import { runYtDlp } from "../ytdlp";
import * as innertube from "./innertube";

export type { StreamResult, Track };

/**
 * YouTube Music.
 *
 * Two engines, one interface. InnerTube answers in-process and is used for
 * everything it can handle, because a spawn costs more than a round trip.
 * yt-dlp is the fallback and stays the authority: it has a wider client
 * ladder, a fresher extractor, and it is the thing that still works on the
 * week YouTube breaks the library. When InnerTube starts failing, the circuit
 * breaker in that module parks it and every call lands here instead.
 */

interface FlatEntry {
  id?: string;
  url?: string;
  title?: string;
  duration?: number;
  uploader?: string;
  channel?: string;
  artist?: string;
  thumbnails?: { url: string; width?: number; height?: number }[];
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function artFor(entry: FlatEntry, id: string): string {
  const thumbs = entry.thumbnails || [];
  if (thumbs.length) {
    const sorted = [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0));
    const pick = sorted.find((t) => (t.width || 0) >= 300) || sorted[0];
    if (pick?.url) return pick.url;
  }
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

function toTrack(entry: FlatEntry): Track | null {
  const id = entry.id && VIDEO_ID.test(entry.id) ? entry.id : "";
  if (!id) return null;
  if (!entry.title) return null;

  // flat search results give "Artist - Title" in the title and the channel
  // in uploader. split on the last " - " so "A - B - C" keeps "A - B".
  const raw = entry.title
    .replace(/\s*\((official|lyric|lyrics|audio|video|mv|visualizer)[^)]*\)/gi, "")
    .trim();
  const split = raw.lastIndexOf(" - ");
  const title = split > 0 ? raw.slice(split + 3).trim() : raw;
  const artist = split > 0 ? raw.slice(0, split).trim() : "";

  const channel = entry.artist || entry.uploader || entry.channel || "";
  const artists = [artist || channel].filter(Boolean);

  return {
    id,
    source: "ytmusic",
    title,
    artists: artists.length ? artists : ["Unknown artist"],
    durationMs: Math.round((entry.duration || 0) * 1000),
    artUrl: artFor(entry, id),
    url: `https://www.youtube.com/watch?v=${id}`,
  };
}

/* ----------------------------------------------------------
   search
   ---------------------------------------------------------- */

export async function search(query: string, limit = 24): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const fast = await innertube.search(trimmed, limit);
  if (fast.length) return fast;

  const out = await runYtDlp(
    [
      `ytsearch${limit}:${trimmed}`,
      "--flat-playlist",
      "--dump-single-json",
      "--skip-download",
    ],
    // search is metadata only - flat-playlist never touches a player, so one
    // client is enough and the ladder would just be three extra spawns
    { timeoutMs: 25_000, youtube: true, client: "visionos" }
  );

  const payload = JSON.parse(out) as { entries?: FlatEntry[] };
  const entries = payload.entries || [];
  const seen = new Set<string>();
  const tracks: Track[] = [];

  for (const entry of entries) {
    const track = toTrack(entry);
    if (!track || seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
  }
  return tracks;
}

/* ----------------------------------------------------------
   resolve
   ---------------------------------------------------------- */

/**
 * Stream URLs are bound to the client that asked for them and die after a
 * few hours. Caching them per video id for four hours turns a queue of 40
 * tracks into 40 resolves instead of 40 per replay.
 */
const streamCache = new Map<string, StreamResult>();
const STREAM_TTL = 4 * 60 * 60 * 1000;

/**
 * yt-dlp is the authority for playback, not InnerTube.
 *
 * InnerTube still answers with a URL and the URL still returns a valid MP4
 * header - but since the PO-token requirement landed it serves exactly one
 * megabyte and then answers 403. Measured on every IOS-client URL tried:
 * `bytes=0-1048575` is 206, `bytes=1048576-2097151` is 403. A media element
 * that gets one megabyte of a four-megabyte track fails in the demuxer with
 * "format error", which is the failure this used to ship.
 *
 * yt-dlp is slower (about 3.6 s cold) and correct, because it runs the
 * signature and `n` transforms through a JS runtime. Its URL served four
 * consecutive megabytes without a complaint. So it resolves first, and
 * InnerTube is the fallback for the day yt-dlp is the broken one - search and
 * radio still go through InnerTube, where it is fast and has no such cap.
 */
export async function resolveStream(track: Track): Promise<StreamResult> {
  const cached = streamCache.get(track.id);
  if (cached && cached.expiresAt > Date.now()) return cached;

  let result: StreamResult | null = null;

  try {
    const out = await runYtDlp(
      [
        "-f",
        // browser-playable first: opus in webm is what Chromium decodes best,
        // and every entry here is a container a media element can open. The
        // bare `bestaudio` at the end is the safety net for the day YouTube
        // renames the codecs; it is last because it can pick a format this
        // element cannot demux.
        "bestaudio[acodec^=opus]/bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio",
        "-g",
        "--no-playlist",
        track.url,
      ],
      { timeoutMs: 25_000, youtube: true }
    );

    const url = out
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("http"));

    if (!url) throw new Error("no stream URL returned");
    result = {
      url,
      expiresAt: Date.now() + STREAM_TTL,
      // yt-dlp can answer with an HLS variant when the only formats left are
      // manifests; the flag has to travel with the URL or the renderer hands
      // a playlist to an element that cannot read one
      hls: looksLikeManifest(url),
    };
  } catch (error) {
    console.log(
      `[ytmusic] yt-dlp miss for ${track.id}: ${String(error).slice(0, 120)}`
    );
  }

  if (!result) {
    result = await innertube.resolve(track.id);
  }

  streamCache.set(track.id, result);

  // bounded cache - a long session should not hold every URL forever
  if (streamCache.size > 200) {
    const oldest = streamCache.keys().next().value;
    if (oldest) streamCache.delete(oldest);
  }

  return result;
}

/* ----------------------------------------------------------
   radio
   ---------------------------------------------------------- */

/**
 * The "Up Next" feed for a track, used when the queue runs dry.
 *
 * It comes from the music catalogue rather than a text search, so the
 * suggestions are the ones the real app would have autoplayed - related by
 * listening behaviour, not by the artist's name appearing in a title.
 */
export async function radio(track: Track, limit = 12): Promise<Track[]> {
  const fast = await innertube.upNext(track.id, limit);
  if (fast.length) return fast;

  // yt-dlp has no radio extractor for a bare video, so the fallback is a
  // mix playlist, which is the closest thing it exposes
  try {
    const out = await runYtDlp(
      [
        `https://www.youtube.com/watch?v=${track.id}&list=RD${track.id}`,
        "--flat-playlist",
        "--dump-single-json",
        "--skip-download",
        "--playlist-end",
        String(limit),
      ],
      { timeoutMs: 25_000, youtube: true, client: "visionos" }
    );

    const payload = JSON.parse(out) as { entries?: FlatEntry[] };
    const seen = new Set<string>([track.id]);
    const tracks: Track[] = [];

    for (const entry of payload.entries || []) {
      const next = toTrack(entry);
      if (!next || seen.has(next.id)) continue;
      seen.add(next.id);
      tracks.push(next);
      if (tracks.length >= limit) break;
    }
    return tracks;
  } catch {
    return [];
  }
}
