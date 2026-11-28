import type { StreamResult, Track } from "../../shared/types";
import { runYtDlp } from "../ytdlp";
import { UnplayableError, isDrm } from "./errors";
import * as api from "./soundcloud-api";

/**
 * SoundCloud, through yt-dlp rather than the private v2 API.
 *
 * The v2 API needs a `client_id` scraped from the web bundle, rotates it
 * without notice, and rate-limits aggressively. yt-dlp already implements
 * that scrape, the pagination and the progressive-transcoding negotiation, so
 * the adapter is the same shape as the YouTube one and breaks for the same
 * reasons at the same time - which is one thing to fix instead of two.
 */

interface FlatEntry {
  id?: string;
  url?: string;
  webpage_url?: string;
  title?: string;
  duration?: number;
  uploader?: string;
  channel?: string;
  thumbnails?: { url: string; width?: number; height?: number }[];
}

function artFor(entry: FlatEntry): string {
  const thumbs = entry.thumbnails || [];
  if (!thumbs.length) return "";
  const sorted = [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0));
  return (sorted.find((t) => (t.width || 0) >= 300) || sorted[0]).url || "";
}

function toTrack(entry: FlatEntry): Track | null {
  const url = entry.webpage_url || entry.url || "";
  if (!url.startsWith("https://soundcloud.com/")) return null;
  if (!entry.title) return null;

  // soundcloud titles are "Artist - Title" far more often than not
  const raw = entry.title.trim();
  const split = raw.indexOf(" - ");
  const artistFromTitle = split > 0 ? raw.slice(0, split).trim() : "";
  const title = split > 0 ? raw.slice(split + 3).trim() : raw;

  const uploader = entry.uploader || entry.channel || "";
  const artists = [artistFromTitle || uploader].filter(Boolean);

  return {
    id: entry.id ? String(entry.id) : url,
    source: "soundcloud",
    title,
    artists: artists.length ? artists : ["Unknown artist"],
    durationMs: Math.round((entry.duration || 0) * 1000),
    artUrl: artFor(entry),
    url,
  };
}

export async function search(query: string, limit = 24): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // The account's own web API first: ~340 ms against a process spawn. It is a
  // fast path, not the authority, so a scrape that fails costs one slow search
  // rather than an empty list.
  const fast = await api.search(trimmed, limit).catch(() => null);
  if (fast?.length) return fast;

  const out = await runYtDlp(
    [
      `scsearch${limit}:${trimmed}`,
      "--flat-playlist",
      "--dump-single-json",
      "--skip-download",
    ],
    { timeoutMs: 25_000 }
  );

  const payload = JSON.parse(out) as { entries?: FlatEntry[] };
  const seen = new Set<string>();
  const tracks: Track[] = [];

  for (const entry of payload.entries || []) {
    const track = toTrack(entry);
    if (!track || seen.has(track.url)) continue;
    seen.add(track.url);
    tracks.push(track);
  }
  return tracks;
}

const streamCache = new Map<string, StreamResult>();
const STREAM_TTL = 2 * 60 * 60 * 1000;

/**
 * SoundCloud answers with HLS for every track now. The old progressive
 * `http_mp3_128` endpoint is gone from the extractor, so the format ladder is
 * one entry and the reply is marked as a manifest - `<audio>` cannot play an
 * m3u8 by itself and will sit there doing nothing if it is handed one.
 */
export async function resolveStream(track: Track): Promise<StreamResult> {
  const cached = streamCache.get(track.url);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const remember = (result: StreamResult): StreamResult => {
    streamCache.set(track.url, result);
    if (streamCache.size > 200) {
      const oldest = streamCache.keys().next().value;
      if (oldest) streamCache.delete(oldest);
    }
    return result;
  };

  const fast = await api.resolveStream(track).catch(() => null);
  if (fast) return remember(fast);

  try {
    const out = await runYtDlp(
      ["-f", "bestaudio/best", "-g", "--no-playlist", track.url],
      { timeoutMs: 25_000 }
    );

    const url = out
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("http"));

    if (!url) throw new Error("no stream URL returned");

    const result: StreamResult = {
      url,
      expiresAt: Date.now() + STREAM_TTL,
      hls: /\.m3u8(\?|$)/i.test(url) || url.includes("m3u8"),
    };

    return remember(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Go+ tracks answer every format with a DRM manifest. Retrying is a
    // guaranteed second failure, so surface it as skip-me-able instead.
    if (isDrm(message)) {
      throw new UnplayableError(track.id, "This SoundCloud track is DRM protected.");
    }
    throw new Error(message);
  }
}
