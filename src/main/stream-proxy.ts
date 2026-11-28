import { createHash } from "node:crypto";

/**
 * A byte proxy for the one CDN that refuses to be played directly.
 *
 * The audio graph is built on `createMediaElementSource`, which silences a
 * media element whose bytes arrived without CORS headers - and `googlevideo`
 * sends `cross-origin-resource-policy: cross-origin` and no
 * `access-control-allow-origin` at all. Measured: a ranged GET to a live
 * YouTube stream answers `206 audio/mp4` and the header list has no ACAO, so
 * `crossOrigin="anonymous"` turns the load into `MEDIA_ERR_SRC_NOT_SUPPORTED`
 * and the player says "no supported source was found" for a URL that is
 * perfectly good.
 *
 * There are only two ways out: drop `crossOrigin` and accept a silent graph,
 * or hand the element bytes that came from an origin it already trusts. So the
 * main process fetches the stream and re-serves it over `mirage://stream/<key>`
 * with `access-control-allow-origin: *`, forwarding `Range` in both directions
 * so seeking still works.
 *
 * The URL is never in the path. A key is a hash of a URL the resolver already
 * minted, kept in this process - so the renderer cannot ask the proxy for an
 * arbitrary address, which is the same allow-list rule the `local` and `art`
 * handlers follow.
 */

const PROXY_HOST = /(^|\.)googlevideo\.com$/i;

/**
 * The media fetch presents as the browser it is standing in for.
 *
 * googlevideo signs a URL for one requester, and the edge in front of it
 * refuses a non-browser agent outright - measured: the same URL answers 206
 * to `Mirage-Desktop/0.2` from one edge and 403 from another. A desktop UA is
 * also what the Chromium media fetcher would have sent, so the proxy is not
 * changing what YouTube sees, only who is making the connection.
 */
const MEDIA_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

interface Entry {
  url: string;
  at: number;
  /** Total byte length, learned from the first Content-Range. 0 until then. */
  size: number;
}

const routes = new Map<string, Entry>();

/** The map is a cache, not a log: old entries fall off the front. */
const MAX_ROUTES = 512;
/** A resolved URL is good for hours; this is only about a stale map. */
const ROUTE_TTL = 6 * 60 * 60 * 1000;

/**
 * How much of the file one answer carries.
 *
 * The CDN caps a range request at a megabyte: measured on a live URL,
 * `bytes=0-1048575` is 206 and `bytes=0-2097151` is 403, so a larger chunk is
 * refused rather than truncated. The element asks for the next chunk on its
 * own, so a four-megabyte song is four short requests and a seek is one more.
 */
const CHUNK_BYTES = 1024 * 1024;

function keyFor(url: string): string {
  return createHash("sha1").update(url).digest("hex").slice(0, 32);
}

/**
 * The URL to hand the audio element.
 *
 * Only googlevideo is rewritten. SoundCloud's CDN does send ACAO and plays
 * straight through, and a local file is already `mirage://local/<id>`.
 */
export function proxied(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return url;
  }
  if (!PROXY_HOST.test(host)) return url;

  const key = keyFor(url);
  routes.set(key, { url, at: Date.now(), size: 0 });
  if (routes.size > MAX_ROUTES) {
    const now = Date.now();
    for (const [entryKey, entry] of routes) {
      if (now - entry.at > ROUTE_TTL) routes.delete(entryKey);
    }
    // still too big after the sweep: drop the oldest insertions
    while (routes.size > MAX_ROUTES) {
      const oldest = routes.keys().next();
      if (oldest.done) break;
      routes.delete(oldest.value);
    }
  }
  return `mirage://stream/${key}`;
}

/**
 * The file's length, from a one-byte range. Cached on the route, so a track
 * pays this once and every seek after it is exact.
 */
async function probeSize(url: string): Promise<number> {
  try {
    const res = await fetch(url, {
      headers: { Range: "bytes=0-0", "User-Agent": MEDIA_AGENT, Accept: "*/*" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return 0;
    const total = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
    return total ? Number(total[1]) : 0;
  } catch {
    return 0;
  }
}

/** Everything a media element needs to keep seeking inside the stream. */
function corsHeaders(extra: Record<string, string>): Headers {  const headers = new Headers(extra);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Headers", "Range");
  headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
  return headers;
}

export async function serveStream(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const key = url.pathname.replace(/^\//, "");
  const entry = routes.get(key);
  if (!entry) {
    console.warn("[stream] unknown route", key.slice(0, 12), "of", routes.size);
    return new Response("not found", { status: 404, headers: corsHeaders({}) });
  }

  // The CDN refuses an open-ended range and it refuses an end past the file:
  // measured against a live URL, `bytes=0-` is 403, `bytes=0-99999999` is 403,
  // and `bytes=0-1023` is 206. A media element opens with exactly the first
  // shape, which is why a perfectly good stream loads as "format error" and
  // why the app used to die on a 403 it never saw.
  //
  // So the size is learned first from a one-byte range, then every answer is a
  // closed range inside it. The element still gets a 206 with the real
  // Content-Range, so it keeps asking for the next chunk and seeking works.
  if (!entry.size) entry.size = await probeSize(entry.url);

  const asked = request.headers.get("Range");
  const match = asked ? /bytes=(\d*)-(\d*)/.exec(asked) : null;
  const start = match?.[1] ? Number(match[1]) : 0;
  const last = entry.size > 0 ? entry.size - 1 : start + CHUNK_BYTES - 1;
  const wantedEnd = match?.[2] ? Number(match[2]) : start + CHUNK_BYTES - 1;
  const end = Math.min(wantedEnd, last);
  const range = `bytes=${start}-${Math.max(start, end)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);

  try {
    const upstream = await fetch(entry.url, {
      headers: {
        Range: range,
        "User-Agent": MEDIA_AGENT,
        Accept: "*/*",
        // the signature covers the requester, so the referer must look like the
        // page the stream was minted for
        Referer: "https://music.youtube.com/",
      },
      signal: controller.signal,
    });

    if (!upstream.ok && upstream.status !== 206) {
      return new Response("upstream refused", {
        status: upstream.status,
        headers: corsHeaders({}),
      });
    }

    const headers = corsHeaders({
      "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "Accept-Ranges": upstream.headers.get("accept-ranges") ?? "bytes",
      "Cache-Control": "no-store",
    });
    const length = upstream.headers.get("content-length");
    const contentRange = upstream.headers.get("content-range");
    if (length) headers.set("Content-Length", length);
    if (contentRange) headers.set("Content-Range", contentRange);

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    return new Response(`upstream failed: ${String(error).slice(0, 120)}`, {
      status: 502,
      headers: corsHeaders({}),
    });
  } finally {
    clearTimeout(timer);
  }
}
