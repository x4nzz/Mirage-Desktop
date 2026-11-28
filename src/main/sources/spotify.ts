import { BrowserWindow, session } from "electron";
import type { SpotifyPlaylist, StreamResult, Track } from "../../shared/types";
import { resolveStream as resolveYouTube, search as searchYouTube } from "./ytmusic";

/**
 * Spotify, as a library rather than a stream.
 *
 * Spotify will not hand a desktop app an audio URL - every attempt ends at
 * Widevine - so the only honest shape for this source is: read what the user
 * saved, then play the same recording from a provider that does stream. That
 * is what every player that claims "Spotify support" is actually doing.
 *
 * The read needs no app registration and no client secret. The web player's
 * own endpoint mints a bearer token from the `sp_dc` cookie that the login
 * window already left in the session, and the public Web API accepts it.
 */

const API = "https://api.spotify.com/v1";

interface Token {
  value: string;
  expiresAt: number;
}

let token: Token | null = null;

/** Cache of spotify id -> the YouTube id it was matched to. */
const matches = new Map<string, string>();

/**
 * A hidden window parked on open.spotify.com.
 *
 * The token endpoint sits behind Cloudflare and refuses a request that does not
 * come from a browser: `session.fetch` gets a flat 403 no matter which headers
 * it sends, because the check is on the TLS fingerprint as much as the
 * User-Agent. A real Chromium page is the only caller it accepts, so the token
 * is minted from inside one and handed back out.
 */
let mintWindow: BrowserWindow | null = null;

function mintPage(): BrowserWindow {
  if (mintWindow && !mintWindow.isDestroyed()) return mintWindow;

  mintWindow = new BrowserWindow({
    show: false,
    width: 480,
    height: 640,
    title: "Spotify",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  mintWindow.on("closed", () => {
    mintWindow = null;
  });
  return mintWindow;
}

async function tokenFromPage(): Promise<{
  isAnonymous?: boolean;
  accessToken?: string;
  accessTokenExpirationTimestampMs?: number;
}> {
  const win = mintPage();

  if (!win.webContents.getURL().startsWith("https://open.spotify.com")) {
    await new Promise<void>((resolve) => {
      const done = (): void => resolve();
      win.webContents.once("did-finish-load", done);
      win.webContents.once("did-fail-load", done);
      void win.loadURL("https://open.spotify.com/");
    });
  }

  const result = await win.webContents.executeJavaScript(
    `fetch("/get_access_token?reason=transport&productType=web_player", {
       credentials: "include",
       headers: { accept: "application/json" }
     }).then((r) => r.json()).catch(() => ({ isAnonymous: true }))`,
    true
  );

  return result as {
    isAnonymous?: boolean;
    accessToken?: string;
    accessTokenExpirationTimestampMs?: number;
  };
}

async function accessToken(force = false): Promise<string> {
  if (!force && token && token.expiresAt > Date.now()) return token.value;

  const body = await tokenFromPage();

  if (body.isAnonymous || !body.accessToken) {
    throw new Error("Spotify is not signed in.");
  }

  token = {
    value: body.accessToken,
    // the server hands back a real expiry; shave a minute so a request is
    // never made with a token that dies in flight
    expiresAt: (body.accessTokenExpirationTimestampMs || Date.now() + 3_600_000) - 60_000,
  };
  return token.value;
}

/** Close the mint window once the library read is finished with it. */
export function releaseSpotifyWindow(): void {
  if (mintWindow && !mintWindow.isDestroyed()) mintWindow.destroy();
  mintWindow = null;
}

async function get<T>(path: string): Promise<T> {
  const call = async (bearer: string): Promise<Response> =>
    session.defaultSession.fetch(`${API}${path}`, {
      headers: { authorization: `Bearer ${bearer}`, accept: "application/json" },
    });

  let response = await call(await accessToken());
  // a token minted before a re-login is dead; one forced refresh covers it
  if (response.status === 401) response = await call(await accessToken(true));

  if (!response.ok) {
    throw new Error(`Spotify ${path} answered ${response.status}.`);
  }
  return (await response.json()) as T;
}

interface SpotifyImage {
  url: string;
  width: number;
  height: number;
}

interface SpotifyTrack {
  id: string;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
  album?: { name: string; images: SpotifyImage[] };
  external_urls?: { spotify?: string };
}

function pickImage(images: SpotifyImage[] | undefined, want: number): string {
  if (!images?.length) return "";
  const sorted = [...images].sort((a, b) => a.width - b.width);
  // smallest image at or above the target, else the largest available
  return (sorted.find((image) => image.width >= want) || sorted[sorted.length - 1]).url;
}

function toTrack(item: SpotifyTrack): Track | null {
  if (!item?.id) return null;
  const images = item.album?.images;
  return {
    id: item.id,
    source: "spotify",
    title: item.name,
    artists: item.artists.map((artist) => artist.name),
    album: item.album?.name,
    durationMs: item.duration_ms,
    // spotify's smallest thumbnail is 64px; the 300px one is a single extra
    // request and is what the list actually renders at
    artUrl: pickImage(images, 300) || pickImage(images, 64),
    artHi: pickImage(images, 300) || undefined,
    artFull: pickImage(images, 640) || undefined,
    url: item.external_urls?.spotify || `https://open.spotify.com/track/${item.id}`,
  };
}

/* ----------------------------------------------------------
   normalisation for matching
   ---------------------------------------------------------- */

/** Lowercase, no punctuation, no bracketed suffixes, no "remastered". */
function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s-\s.*$/, " ")
    .replace(/\b(feat|ft|featuring|remaster(ed)?|radio edit|explicit|version)\b.*$/, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * How much a YouTube result looks like the Spotify track it is standing in for.
 *
 * Title has to be there at all - a cover with the right title but the wrong
 * artist still plays the right song, and that is better than nothing. Duration
 * is the tiebreaker that separates a studio cut from a live album, because the
 * two share a title and an artist.
 */
function score(candidate: Track, target: Track): number {
  const a = normalise(candidate.title);
  const b = normalise(target.title);
  if (!a || !b) return 0;

  let value = 0;
  if (a === b) value += 0.6;
  else if (a.includes(b) || b.includes(a)) value += 0.4;
  else {
    const shared = b.split(" ").filter((word) => word.length > 2 && a.includes(word));
    const ratio = shared.length / Math.max(1, b.split(" ").length);
    if (ratio < 0.5) return 0;
    value += ratio * 0.3;
  }

  const wanted = target.artists.map(normalise).filter(Boolean);
  const haystack = [candidate.title, ...candidate.artists].map(normalise).join(" ");
  if (wanted.some((artist) => haystack.includes(artist))) value += 0.3;

  const delta = Math.abs(candidate.durationMs - target.durationMs);
  if (delta < 3_000) value += 0.1;
  else if (delta < 8_000) value += 0.05;
  else if (delta > 45_000) value -= 0.15;

  return value;
}

/**
 * Find the recording on YouTube Music.
 *
 * The search is deliberately one query with the artist included rather than a
 * title-only query, because a title-only query on a common song name returns
 * covers and lyric videos before the release.
 */
async function match(track: Track): Promise<Track> {
  const cached = matches.get(track.id);
  if (cached) {
    return { ...track, id: cached, source: "ytmusic" };
  }

  const query = [track.title, track.artists[0]].filter(Boolean).join(" ");
  const results = await searchYouTube(query, 8);
  if (!results.length) throw new Error("No YouTube match for this track.");

  let best = results[0];
  let bestScore = -1;
  for (const candidate of results) {
    const value = score(candidate, track);
    if (value > bestScore) {
      bestScore = value;
      best = candidate;
    }
  }

  // below this the "match" is a different song; better to fail than to play it
  if (bestScore < 0.45) throw new Error("No close YouTube match for this track.");

  matches.set(track.id, best.id);
  return best;
}

/* ----------------------------------------------------------
   library
   ---------------------------------------------------------- */

const SAVED_LIMIT = 500;
const PAGE = 50;

let saved: Track[] | null = null;
let savedAt = 0;
const SAVED_TTL = 10 * 60 * 1000;

export async function savedTracks(force = false): Promise<Track[]> {
  if (!force && saved && Date.now() - savedAt < SAVED_TTL) return saved;

  const out: Track[] = [];
  for (let offset = 0; offset < SAVED_LIMIT; offset += PAGE) {
    const page = await get<{ items: { track: SpotifyTrack }[]; next: string | null }>(
      `/me/tracks?limit=${PAGE}&offset=${offset}`
    );
    for (const entry of page.items || []) {
      const track = toTrack(entry.track);
      if (track) out.push(track);
    }
    if (!page.next) break;
  }

  saved = out;
  savedAt = Date.now();
  return out;
}

export async function playlists(): Promise<SpotifyPlaylist[]> {
  const page = await get<{
    items: {
      id: string;
      name: string;
      images: SpotifyImage[] | null;
      tracks: { total: number };
    }[];
  }>("/me/playlists?limit=50");

  return (page.items || [])
    .filter((item) => item?.id)
    .map((item) => ({
      id: item.id,
      name: item.name,
      trackCount: item.tracks?.total || 0,
      artUrl: pickImage(item.images || undefined, 300),
    }));
}

export async function playlistTracks(id: string): Promise<Track[]> {
  const out: Track[] = [];
  for (let offset = 0; offset < 300; offset += PAGE) {
    const page = await get<{
      items: { track: SpotifyTrack | null }[];
      next: string | null;
    }>(`/playlists/${id}/tracks?limit=${PAGE}&offset=${offset}`);

    for (const entry of page.items || []) {
      // a removed track shows up as a null row rather than being absent
      const track = entry.track ? toTrack(entry.track) : null;
      if (track) out.push(track);
    }
    if (!page.next) break;
  }
  return out;
}

/* ----------------------------------------------------------
   adapter surface
   ---------------------------------------------------------- */

/** True when a Spotify login exists, without minting a token to find out. */
export async function hasSpotifySession(): Promise<boolean> {
  try {
    const cookies = await session.defaultSession.cookies.get({
      domain: ".spotify.com",
      name: "sp_dc",
    });
    return cookies.some((cookie) => Boolean(cookie.value));
  } catch {
    return false;
  }
}

/**
 * Search means "search what I saved", not "search all of Spotify".
 *
 * The full catalogue search needs a token minted for the app, and the web
 * player's token is scoped to the signed-in user's library - asking it for
 * something outside that returns an empty result rather than an error. Local
 * filtering over the saved list is both faster and truthful about what the
 * source can actually deliver.
 */
export async function search(query: string, limit: number): Promise<Track[]> {
  const needle = normalise(query);
  if (!needle) return [];

  // a source that is signed out, or on a network that blocks the token
  // endpoint, must look empty rather than break the search box
  let library: Track[];
  try {
    library = await savedTracks();
  } catch {
    return [];
  }

  return library
    .filter((track) =>
      normalise([track.title, ...track.artists, track.album || ""].join(" ")).includes(needle)
    )
    .slice(0, limit);
}

/** Play the matched YouTube recording of a Spotify track. */
export async function resolveStream(track: Track): Promise<StreamResult> {
  const target = await match(track);
  return resolveYouTube(target);
}
