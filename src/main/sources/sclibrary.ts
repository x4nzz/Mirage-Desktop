import { session } from "electron";
import type { FollowedArtist, Track, YtPlaylist } from "../../shared/types";
import * as api from "./soundcloud-api";

/**
 * The signed-in SoundCloud library.
 *
 * SoundCloud will not issue an OAuth token to a desktop app either, so the
 * account is read the way the web client reads it: the login window leaves an
 * `oauth_token` cookie in the session, and `api-v2` accepts it as an
 * `Authorization: OAuth …` header. The same request still needs a `client_id`,
 * which is scraped and cached by `soundcloud-api`.
 *
 * Every read is best-effort. A signed-out jar, a rotated client id and a
 * region block all look the same from here - no rows - and none of them should
 * take the Library screen down, because the other sources still work.
 */

const API = "https://api-v2.soundcloud.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** A hard ceiling: a 5000-track like list is a scroll bar, not a feature. */
const MAX_TRACKS = 400;
const MAX_PAGES = 8;

/* ----------------------------------------------------------
   session
   ---------------------------------------------------------- */

let tokenCache = "";
let tokenAt = 0;
const TOKEN_TTL = 30_000;

/** The `oauth_token` the login window left behind, or an empty string. */
async function token(): Promise<string> {
  if (tokenCache && Date.now() - tokenAt < TOKEN_TTL) return tokenCache;
  const cookies = await session.defaultSession.cookies
    .get({ domain: ".soundcloud.com" })
    .catch(() => []);
  const hit = cookies.find((cookie) => cookie.name === "oauth_token" && cookie.value);
  tokenCache = hit?.value || "";
  tokenAt = Date.now();
  return tokenCache;
}

export function forgetSession(): void {
  tokenCache = "";
  tokenAt = 0;
}

/* ----------------------------------------------------------
   transport
   ---------------------------------------------------------- */

interface Row {
  id?: number;
  title?: string;
  duration?: number;
  permalink_url?: string;
  artwork_url?: string | null;
  username?: string;
  avatar_url?: string;
  user?: { username?: string; avatar_url?: string };
  /** a like row wraps the track */
  track?: Row;
  /** a playlist row carries its own count */
  track_count?: number;
  tracks?: unknown[];
}

interface Page {
  collection?: Row[];
  next_href?: string;
}

async function call(path: string, params: Record<string, string | number> = {}): Promise<Page | null> {
  const auth = await token();
  if (!auth) return null;

  const key = await api.id().catch(() => "");
  if (!key) return null;

  const url = new URL(path.startsWith("http") ? path : `${API}${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
  if (!url.searchParams.has("client_id")) url.searchParams.set("client_id", key);

  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": UA,
        accept: "application/json",
        authorization: `OAuth ${auth}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    return (await response.json()) as Page;
  } catch {
    return null;
  }
}

/** Walk `next_href` until the cap or the end. */
async function drain(first: Page | null, maxPages = MAX_PAGES): Promise<Row[]> {
  const rows: Row[] = [];
  let page = first;
  let guard = 0;

  while (page && guard < maxPages) {
    guard += 1;
    if (Array.isArray(page.collection)) rows.push(...page.collection);
    const next = page.next_href;
    if (!next) break;
    // the paging URL already carries the client id and the cursor
    page = await call(next);
  }

  return rows;
}

/* ----------------------------------------------------------
   mapping
   ---------------------------------------------------------- */

/** SoundCloud publishes one artwork per track; the biggest variant is a suffix. */
function artFor(url: string): string {
  if (!url) return "";
  return url.replace(/-large\./, "-t500x500.").replace(/-crop\./, "-t500x500.");
}

function toTrack(row: Row): Track | null {
  const source = row.track ?? row;
  const url = source.permalink_url || "";
  if (!url.startsWith("https://soundcloud.com/")) return null;

  const raw = (source.title || "").trim();
  if (!raw) return null;

  // soundcloud titles are "Artist - Title" far more often than not
  const split = raw.indexOf(" - ");
  const artistFromTitle = split > 0 ? raw.slice(0, split).trim() : "";
  const title = split > 0 ? raw.slice(split + 3).trim() : raw;

  return {
    id: source.id ? String(source.id) : url,
    source: "soundcloud",
    title,
    artists: [artistFromTitle || source.user?.username || "Unknown artist"],
    durationMs: Math.round(source.duration || 0),
    artUrl: artFor(source.artwork_url || ""),
    url,
  };
}

/* ----------------------------------------------------------
   reads
   ---------------------------------------------------------- */

/** True only when the jar carries a token and the API accepts it. */
export async function status(): Promise<{ signedIn: boolean }> {
  const me = await call("/me");
  return { signedIn: Boolean(me) };
}

/** The account's name, for the Settings row. Empty when signed out. */
export async function whoami(): Promise<string> {
  const me = await call("/me");
  const row = me as unknown as Row | null;
  return row?.username || "";
}

export async function likedSongs(limit = MAX_TRACKS): Promise<Track[]> {
  const first = await call("/me/likes/tracks", { limit: 50, linked_partitioning: 1 });
  const rows = await drain(first);

  const out: Track[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const track = toTrack(row);
    if (!track || seen.has(track.url)) continue;
    seen.add(track.url);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

export async function playlists(): Promise<YtPlaylist[]> {
  const first = await call("/me/playlists", { limit: 50, linked_partitioning: 1 });
  const rows = await drain(first, 3);

  const out: YtPlaylist[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.id || !row.title) continue;
    const id = String(row.id);
    if (seen.has(id)) continue;
    seen.add(id);

    const count = Number(row.track_count || (Array.isArray(row.tracks) ? row.tracks.length : 0));
    out.push({
      id,
      title: row.title,
      // the other two adapters hand the UI a string, so this one does too
      count: count ? `${count} ${count === 1 ? "song" : "songs"}` : "",
      art: artFor(row.artwork_url || row.user?.avatar_url || ""),
    });
  }
  return out.slice(0, 60);
}

export async function playlistTracks(id: string, limit = MAX_TRACKS): Promise<Track[]> {
  if (!/^\d+$/.test(id)) return [];
  const first = await call(`/playlists/${id}/tracks`, { limit: 50, linked_partitioning: 1 });
  const rows = await drain(first);

  const out: Track[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const track = toTrack(row);
    if (!track || seen.has(track.url)) continue;
    seen.add(track.url);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

export async function followedArtists(): Promise<FollowedArtist[]> {
  const first = await call("/me/followings", { limit: 50, linked_partitioning: 1 });
  const rows = await drain(first, 3);

  const out: FollowedArtist[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = row.username;
    if (!name || !row.id) continue;
    const id = String(row.id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ name, id, art: artFor(row.avatar_url || "") });
  }
  return out.slice(0, 60);
}
