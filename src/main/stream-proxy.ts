import { createHash } from "node:crypto";

/**
 * A byte proxy for the one CDN that refuses to be played directly.
 *
 * The audio graph is built on `createMediaElementSource`, which silences a
 * media element whose bytes arrived without CORS headers - and `googlevideo`
 * sends `cross-origin-resource-policy: cross-origin` and no
 * `access-control-allow-origin` at all. Measured: a ranged GET to a live
 * YouTube stream answers `206 audio/webm` and the header list has no ACAO, so
 * `crossOrigin="anonymous"` turns the load into `MEDIA_ERR_SRC_NOT_SUPPORTED`
 * and the player says "no supported source was found" for a URL that is
 * perfectly good.
 *
 * There are only two ways out: drop `crossOrigin` and accept a silent graph,
 * or hand the element bytes that came from an origin it already trusts. So the
 * main process fetches the stream and re-serves it over `mirage://stream/<key>`
 * with `access-control-allow-origin: *`, forwarding `Range` in both directions
 * and streaming the body straight through, so seeking works and the element
 * never waits on a download that finished before it got the answer.
 *
 * The URL is never in the path. A key is a hash of a URL the resolver already
 * minted, kept in this process - so the renderer cannot ask the proxy for an
 * arbitrary address, which is the same allow-list rule the `local` and `cover`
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
}

const routes = new Map<string, Entry>();

/** The map is a cache, not a log: old entries fall off the front. */
const MAX_ROUTES = 512;
/** A resolved URL is good for hours; this is only about a stale map. */
const ROUTE_TTL = 6 * 60 * 60 * 1000;

/**
 * The shape a media element opens with.
 *
 * Chromium asks for `bytes=0-` on the first request, and googlevideo answers
 * that shape only for a URL minted by yt-dlp - measured on a live URL: the
 * open-ended range, the whole file, and any interior megabyte all answer 206.
 * (An InnerTube URL answers exactly one megabyte and then 403, which is why
 * that resolver is no longer the one that mints playback URLs.)
 */
const OPEN_RANGE = "bytes=0-";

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
  routes.set(key, { url, at: Date.now() });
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

/** Everything a media element needs to keep seeking inside the stream. */
function corsHeaders(extra: Record<string, string>): Headers {
  const headers = new Headers(extra);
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

  // The element's own Range goes upstream untouched: a seek is one request at
  // the offset it wants, and a suffix range (`bytes=-5000`, the tail of a
  // file) is a shape a regex rewrite would break.
  const range = request.headers.get("Range") || OPEN_RANGE;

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

    // `body` is a live stream: the element starts decoding on the first bytes
    // instead of waiting for the whole track, and a seek aborts the old body
    // when the element closes the request.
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
