import type { StreamResult, Track } from "../../shared/types";
import { runYtDlp } from "../ytdlp";

export type { StreamResult, Track };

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
    // widest available, but 544 is plenty for a 200px card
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

export async function search(query: string, limit = 24): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const out = await runYtDlp(
    [
      `ytsearch${limit}:${trimmed}`,
      "--flat-playlist",
      "--dump-single-json",
      "--skip-download",
    ],
    // search is metadata only - flat-playlist never touches a player, so one
    // client is enough and the ladder would just be three extra spawns
    { timeoutMs: 25_000, youtube: true, client: "android_vr" }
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

/**
 * Stream URLs are bound to the client that asked for them and die after a
 * few hours. Caching them per video id for four hours turns a queue of 40
 * tracks into 40 resolves instead of 40 per replay.
 */
const streamCache = new Map<string, StreamResult>();
const STREAM_TTL = 4 * 60 * 60 * 1000;

export async function resolveStream(track: Track): Promise<StreamResult> {
  const cached = streamCache.get(track.id);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const out = await runYtDlp(
    [
      "-f",
      "251/140/bestaudio[acodec=opus]/bestaudio/best",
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

  const result: StreamResult = { url, expiresAt: Date.now() + STREAM_TTL };
  streamCache.set(track.id, result);

  // bounded cache - a long session should not hold every URL forever
  if (streamCache.size > 200) {
    const oldest = streamCache.keys().next().value;
    if (oldest) streamCache.delete(oldest);
  }

  return result;
}
