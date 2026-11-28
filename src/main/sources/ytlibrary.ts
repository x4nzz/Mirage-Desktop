import { session } from "electron";
import type { FollowedArtist, Track, YtPlaylist } from "../../shared/types";

/**
 * The signed-in YouTube Music library.
 *
 * YouTube will not hand a desktop app an OAuth token, so the account is read
 * the same way the web client reads it: with the cookies the login window
 * already left in the session. `youtubei.js` takes a `Cookie` header string at
 * construction, which is the whole authentication story - the same cookies
 * yt-dlp gets written to disk as a Netscape jar.
 *
 * The responses are walked as raw JSON rather than through the package's
 * `Library` parser. That parser is strict - it expects `Grid` and `MusicShelf`
 * and throws on anything else, including the `ItemSection` a signed-out page
 * carries - and the library landing page is exactly the kind of response that
 * changes shape without notice. Finding items by renderer name anywhere in the
 * tree costs a recursive walk and survives a layout change that would otherwise
 * take the whole screen down.
 *
 * Two things follow from that: the client is built with `retrieve_player:
 * false` (browsing needs no signature decipher, so it starts in ~600 ms instead
 * of ~6 s), and it is keyed on a fingerprint of the cookie header, so a
 * different account gets a new client rather than the previous one's library.
 */

type InnertubeClient = import("youtubei.js").Innertube;

/** The music client, not the video client. `FEmusic_*` ids 400 on `WEB`. */
const MUSIC = { client: "YTMUSIC" } as const;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Browsing needs a session; `FEmusic_library_landing` refuses without one. */
const LANDING = "FEmusic_library_landing";
const LIKED = "FEmusic_liked_videos";

/** A hard ceiling: a 5000-track liked list is a scroll bar, not a feature. */
const MAX_TRACKS = 400;
const MAX_PAGES = 8;

/* ----------------------------------------------------------
   cookies
   ---------------------------------------------------------- */

let cookieCache = "";
let cookieAt = 0;
const COOKIE_TTL = 30_000;

/**
 * Every cookie InnerTube would see, as a `Cookie` header.
 *
 * Chromium stores the domain with a leading dot, and `cookies.get({ domain })`
 * matches subdomains, so asking for `.youtube.com` returns the session cookies
 * for both `www.youtube.com` and `music.youtube.com`. Google's own domain is
 * included because the auth cookies are set there.
 */
export async function cookieHeader(): Promise<string> {
  if (cookieCache && Date.now() - cookieAt < COOKIE_TTL) return cookieCache;

  const [youtube, google] = await Promise.all([
    session.defaultSession.cookies.get({ domain: ".youtube.com" }).catch(() => []),
    session.defaultSession.cookies.get({ domain: ".google.com" }).catch(() => []),
  ]);

  const seen = new Set<string>();
  const parts: string[] = [];
  for (const cookie of [...youtube, ...google]) {
    if (!cookie.name || !cookie.value) continue;
    if (seen.has(cookie.name)) continue;
    seen.add(cookie.name);
    parts.push(`${cookie.name}=${cookie.value}`);
  }

  cookieCache = parts.join("; ");
  cookieAt = Date.now();
  return cookieCache;
}

export function forgetCookies(): void {
  cookieCache = "";
  cookieAt = 0;
  clientKey = "";
  clientPromise = null;
  landingCache = null;
}

/* ----------------------------------------------------------
   client
   ---------------------------------------------------------- */

let clientPromise: Promise<InnertubeClient | null> | null = null;
let clientKey = "";

async function client(): Promise<InnertubeClient | null> {
  const header = await cookieHeader();
  if (!header) return null;
  if (clientPromise && clientKey === header) return clientPromise;

  clientKey = header;
  clientPromise = (async () => {
    try {
      const module = await import("youtubei.js");
      return await module.Innertube.create({
        cookie: header,
        retrieve_player: false,
        generate_session_locally: true,
        lang: "en",
        location: "US",
      });
    } catch (error) {
      console.warn("[ytlibrary] client failed:", String(error).slice(0, 180));
      clientPromise = null;
      clientKey = "";
      return null;
    }
  })();

  return clientPromise;
}

/** True only when YouTube itself considers the jar a signed-in session. */
export async function signedIn(): Promise<boolean> {
  const yt = await client();
  if (!yt) return false;
  return Boolean(yt.session.logged_in);
}

/* ----------------------------------------------------------
   raw walk
   ---------------------------------------------------------- */

type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;

/** Depth-first search for every object carrying `key` in `rendererName`. */function findAll(node: unknown, rendererName: string, out: Record<string, unknown>[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const entry of node) findAll(entry, rendererName, out);
    return;
  }
  const record = node as Record<string, unknown>;
  const hit = record[rendererName];
  if (hit && typeof hit === "object" && !Array.isArray(hit)) {
    out.push(hit as Record<string, unknown>);
  }
  for (const value of Object.values(record)) findAll(value, rendererName, out);
}

function pick(node: unknown, ...path: (string | number)[]): unknown {
  let cursor: unknown = node;
  for (const step of path) {
    if (cursor === null || typeof cursor !== "object") return undefined;
    cursor = (cursor as Record<string | number, unknown>)[step];
  }
  return cursor;
}

/** The concatenated text of a YouTube `runs` array, or a plain string. */
function runsText(node: unknown): string {
  if (typeof node === "string") return node;
  const runs = pick(node, "runs");
  if (Array.isArray(runs)) {
    return runs
      .map((run) => (typeof pick(run, "text") === "string" ? (pick(run, "text") as string) : ""))
      .join("")
      .trim();
  }
  const simple = pick(node, "simpleText");
  return typeof simple === "string" ? simple.trim() : "";
}

/** `MM:SS` or `H:MM:SS`; YouTube writes both in music shelves. */
function clockToMs(value: string): number {
  if (!value) return 0;
  const parts = value.trim().split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return 0;
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return Math.round(seconds * 1000);
}

function widestUrl(thumbnails: unknown): string {
  if (!Array.isArray(thumbnails) || !thumbnails.length) return "";
  const sorted = [...thumbnails].sort(
    (a, b) => Number(pick(b, "width") || 0) - Number(pick(a, "width") || 0)
  );
  const url = pick(sorted[0], "url");
  return typeof url === "string" ? url : "";
}

/** A `musicResponsiveListItemRenderer` is one song row. */
function songFrom(item: Record<string, unknown>): Track | null {
  const id = pick(item, "playlistItemData", "videoId");
  if (typeof id !== "string" || !VIDEO_ID.test(id)) return null;

  const title = runsText(pick(item, "flexColumns", 0, "musicResponsiveListItemFlexColumnRenderer", "text"));
  if (!title) return null;

  // the second flex column carries "Artist · Album · 3:42" as separate runs
  const credited = pick(item, "flexColumns", 1, "musicResponsiveListItemFlexColumnRenderer", "text");
  const runs = pick(credited, "runs");
  const artists: string[] = [];
  if (Array.isArray(runs)) {
    for (const run of runs) {
      const name = pick(run, "text");
      if (typeof name !== "string" || !name.trim()) continue;
      // separators arrive as their own runs and carry no navigation endpoint
      if (!pick(run, "navigationEndpoint")) continue;
      artists.push(name.trim());
    }
  }

  const clock = runsText(
    pick(item, "fixedColumns", 0, "musicResponsiveListItemFixedColumnRenderer", "text")
  );

  const thumbs = pick(item, "thumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails");

  return {
    id,
    source: "ytmusic",
    title,
    artists: artists.length ? artists : ["Unknown artist"],
    durationMs: clockToMs(clock),
    artUrl: widestUrl(thumbs) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    url: `https://www.youtube.com/watch?v=${id}`,
  };
}

/** A `musicTwoRowItemRenderer` is a playlist or an artist tile. */
function tileFrom(item: Record<string, unknown>): { id: string; title: string; meta: string; art: string } | null {
  const id = pick(item, "navigationEndpoint", "browseEndpoint", "browseId");
  const title = runsText(pick(item, "title"));
  if (typeof id !== "string" || !id || !title) return null;
  return {
    id,
    title,
    meta: runsText(pick(item, "subtitle")),
    art: widestUrl(pick(item, "thumbnailRenderer", "musicThumbnailRenderer", "thumbnail", "thumbnails")),
  };
}

/** The next-page token, if the response carried one. */
function continuationOf(data: unknown): string {
  const holders: Record<string, unknown>[] = [];
  findAll(data, "continuationCommand", holders);
  for (const holder of holders) {
    const token = pick(holder, "token");
    if (typeof token === "string" && token) return token;
  }
  return "";
}

interface Page {
  data: unknown;
}

/**
 * The landing page is asked for by three reads in a row - status, playlists,
 * artists - and it is the same 200 KB response each time. One cache entry with
 * a short life turns a Library open into a single request.
 */
let landingCache: { page: Page | null; at: number } | null = null;
const LANDING_TTL = 60_000;

async function landing(): Promise<Page | null> {
  if (landingCache && Date.now() - landingCache.at < LANDING_TTL) return landingCache.page;
  const page = await browse(LANDING);
  landingCache = { page, at: Date.now() };
  return page;
}

async function browse(browseId: string): Promise<Page | null> {
  const yt = await client();
  if (!yt || !yt.session.logged_in) return null;
  try {
    const response = await yt.actions.execute("/browse", {
      browseId,
      ...MUSIC,
      parse: false,
    });
    if (response.status_code !== 200) return null;
    return { data: response.data };
  } catch (error) {
    // a signed-out jar throws "You must be signed in"; that is not a failure
    console.warn("[ytlibrary] browse failed:", String(error).slice(0, 140));
    return null;
  }
}

async function continueFrom(token: string): Promise<Page | null> {
  const yt = await client();
  if (!yt) return null;
  try {
    const response = await yt.actions.execute("/browse", {
      continuation: token,
      ...MUSIC,
      parse: false,
    });
    if (response.status_code !== 200) return null;
    return { data: response.data };
  } catch {
    return null;
  }
}

/** Walk a page, then keep pulling continuations until the cap or the end. */
async function drain(first: Page | null): Promise<unknown[]> {
  const pages: unknown[] = [];
  let page = first;
  let guard = 0;
  while (page && guard < MAX_PAGES) {
    guard += 1;
    pages.push(page.data);
    const token = continuationOf(page.data);
    if (!token) break;
    page = await continueFrom(token);
  }
  return pages;
}

function songsFrom(pages: unknown[], limit: number): Track[] {
  const rows: Record<string, unknown>[] = [];
  for (const page of pages) findAll(page, "musicResponsiveListItemRenderer", rows);

  const tracks: Track[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const track = songFrom(row);
    if (!track || seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
    if (tracks.length >= limit) break;
  }
  return tracks;
}

/* ----------------------------------------------------------
   reads
   ---------------------------------------------------------- */

/** Liked songs, which YouTube Music files under `FEmusic_liked_videos`. */
export async function likedSongs(limit = MAX_TRACKS): Promise<Track[]> {
  const first = await browse(LIKED);
  if (!first) return [];
  return songsFrom(await drain(first), limit);
}

/**
 * Saved playlists.
 *
 * The landing page mixes playlist tiles, artist tiles and album tiles, so the
 * browse id decides: a real playlist is `VL` + a playlist id, while an artist
 * channel is `UC` + 22 characters. Liked Music is a system list and is not a
 * playlist the user made, so it is filtered out and pinned separately in the UI.
 */
export async function playlists(): Promise<YtPlaylist[]> {
  const page = await landing();
  if (!page) return [];

  const tiles: Record<string, unknown>[] = [];
  findAll(page.data, "musicTwoRowItemRenderer", tiles);

  const out: YtPlaylist[] = [];
  const seen = new Set<string>();
  for (const tile of tiles) {
    const entry = tileFrom(tile);
    if (!entry || seen.has(entry.id)) continue;
    if (!/^VL/.test(entry.id)) continue;
    if (entry.id === "VLLM") continue;
    seen.add(entry.id);
    out.push({
      // the browse id keeps its `VL` prefix so the read below is exact
      id: entry.id,
      title: entry.title,
      count: entry.meta,
      art: entry.art,
    });
  }
  return out.slice(0, 60);
}

/** One playlist's tracks. `id` is the browse id, `VL` prefix included. */
export async function playlistTracks(id: string, limit = MAX_TRACKS): Promise<Track[]> {
  if (!id) return [];
  const first = await browse(id);
  if (!first) return [];
  return songsFrom(await drain(first), limit);
}

/** Followed artists, read off the landing page's artist shelf. */
export async function followedArtists(): Promise<FollowedArtist[]> {
  const page = await landing();
  if (!page) return [];

  const tiles: Record<string, unknown>[] = [];
  findAll(page.data, "musicTwoRowItemRenderer", tiles);

  const out: FollowedArtist[] = [];
  const seen = new Set<string>();
  for (const tile of tiles) {
    const entry = tileFrom(tile);
    if (!entry || seen.has(entry.id)) continue;
    if (!/^UC[A-Za-z0-9_-]{22}$/.test(entry.id)) continue;
    seen.add(entry.id);
    out.push({ name: entry.title, id: entry.id, art: entry.art });
  }
  return out.slice(0, 60);
}

export interface YtLibraryStatus {
  signedIn: boolean;
}

/**
 * Whether the library can actually be read.
 *
 * `session.logged_in` only means the cookie is present, not that YouTube still
 * honours it - a week-old jar reports signed in and then answers with a sign-in
 * prompt. So the flag is confirmed against the landing page: a real account
 * comes back with tiles or songs, a dead session comes back with a
 * `messageRenderer` and nothing else.
 */
export async function status(): Promise<YtLibraryStatus> {
  const yt = await client();
  if (!yt || !yt.session.logged_in) return { signedIn: false };

  const page = await landing();
  if (!page) return { signedIn: false };

  const tiles: Record<string, unknown>[] = [];
  findAll(page.data, "musicTwoRowItemRenderer", tiles);
  const songs: Record<string, unknown>[] = [];
  findAll(page.data, "musicResponsiveListItemRenderer", songs);

  return { signedIn: tiles.length > 0 || songs.length > 0 };
}
