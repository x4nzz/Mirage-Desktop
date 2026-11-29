import { createHash } from "node:crypto";
import { net } from "electron";

/**
 * A byte proxy for the CDNs that refuse to be played directly.
 *
 * Two different problems land here and they need different answers.
 *
 * **CORS.** The audio graph is built on `createMediaElementSource`, which
 * silences a media element whose bytes arrived without CORS headers - and
 * `googlevideo` sends `cross-origin-resource-policy: cross-origin` and no
 * `access-control-allow-origin` at all. Measured: a ranged GET to a live
 * YouTube stream answers `206 audio/webm` and the header list has no ACAO, so
 * `crossOrigin="anonymous"` turns the load into `MEDIA_ERR_SRC_NOT_SUPPORTED`
 * and the player says "no supported source was found" for a URL that is
 * perfectly good.
 *
 * **Manifests.** YouTube's IOS client and every SoundCloud track answer with
 * an `.m3u8`, not a file. An `<audio>` element handed a manifest fails in the
 * demuxer with code 4, which surfaces as the same sentence. hls.js can drive
 * the element over MSE - but only if the manifest itself is readable, and a
 * googlevideo manifest is not, and the segment URLs inside it point straight
 * back at a CDN that sends no CORS headers. So the manifest is rewritten here:
 * every URI in it becomes a route on this proxy, and the segments come back
 * through the same fetch that minted the manifest's signature.
 *
 * The URL is never in the path. A key is a hash of a URL the resolver already
 * minted, kept in this process - so the renderer cannot ask the proxy for an
 * arbitrary address, which is the same allow-list rule the `local` and `cover`
 * handlers follow.
 */

/** Hosts whose bytes never carry ACAO and therefore always need a hop. */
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

/** The page a signature was minted for. SoundCloud does not care, YouTube does. */
const DEFAULT_REFERER = "https://music.youtube.com/";

/** Content types that mean "this is a playlist, not audio". */
const MANIFEST_TYPE = /mpegurl|m3u8|x-mpegurl/i;

/** A manifest is a text file; anything past this is not one we can trust. */
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

interface Entry {
  url: string;
  at: number;
  referer: string;
}

const routes = new Map<string, Entry>();

/** The map is a cache, not a log: old entries fall off the front. */
const MAX_ROUTES = 2048;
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

/**
 * The proxy never forwards an open-ended range.
 *
 * Measured on a live cookie-minted URL: `bytes=0-1` and `bytes=0-1023` answer
 * 206, `bytes=0-` answers 403 - the edge refuses the shape "everything from
 * here", which is exactly the shape Chromium opens a media element with. So
 * the open end is closed at a chunk boundary and the element gets a legal 206
 * with a real `Content-Range`; it asks for the next chunk when it needs it,
 * which is how a ranged media load is supposed to work anyway.
 *
 * One megabyte, not more: a chunk larger than the file is the whole file, and
 * the whole file is the shape that gets refused.
 */
const RANGE_CHUNK = 1024 * 1024;

/** Close an open-ended range at a chunk boundary; leave every other shape. */
function boundRange(requested: string | null): string {
  const range = requested || OPEN_RANGE;
  const match = /^bytes=(\d+)-(\d*)$/i.exec(range.trim());
  if (!match || match[2]) return range;

  const start = Number(match[1]);
  return `bytes=${start}-${start + RANGE_CHUNK - 1}`;
}

function keyFor(url: string): string {
  return createHash("sha1").update(url).digest("hex").slice(0, 32);
}

/** Does this URL or content type describe an HLS manifest? */
export function looksLikeManifest(url: string, type?: string | null): boolean {
  if (type && MANIFEST_TYPE.test(type)) return true;
  return (
    /\.m3u8(\?|#|$)/i.test(url) ||
    /\/hls_playlist\//i.test(url) ||
    /\/manifest\/hls/i.test(url)
  );
}

/**
 * Register a URL and return the route that serves it.
 *
 * Every hop keeps the referer it was minted for, because a googlevideo
 * signature covers the requester and the page, and a segment fetched with the
 * wrong referer is a 403 that looks exactly like a dead track.
 */
export function route(url: string, referer = DEFAULT_REFERER): string {
  const key = keyFor(url);
  routes.set(key, { url, at: Date.now(), referer });

  if (routes.size > MAX_ROUTES) {
    const now = Date.now();
    for (const [entryKey, entry] of routes) {
      if (now - entry.at > ROUTE_TTL) routes.delete(entryKey);
    }
    while (routes.size > MAX_ROUTES) {
      const oldest = routes.keys().next();
      if (oldest.done) break;
      routes.delete(oldest.value);
    }
  }

  return `mirage://stream/${key}`;
}

/**
 * The URL to hand the audio element.
 *
 * Only googlevideo is rewritten here. SoundCloud's CDN does send ACAO and its
 * manifest plays straight through hls.js, and a local file is already
 * `mirage://local/<id>`. Manifest children are routed explicitly, by the
 * rewriter below, because those are the URLs that never get their own IPC hop.
 */
export function proxied(url: string, referer = DEFAULT_REFERER): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return url;
  }
  if (!PROXY_HOST.test(host)) return url;
  return route(url, referer);
}

/** Everything a media element needs to keep seeking inside the stream. */
function corsHeaders(extra: Record<string, string>): Headers {
  const headers = new Headers(extra);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Headers", "Range");
  headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
  return headers;
}

/**
 * Rewrite a manifest so every byte it names comes back through this proxy.
 *
 * Three URI shapes appear in an HLS playlist: a bare line (a segment), a
 * relative line, and a `URI="..."` attribute on `EXT-X-KEY`, `EXT-X-MAP`,
 * `EXT-X-MEDIA` and `EXT-X-I-FRAME-STREAM-INF`. A key URI is the one that
 * silently breaks playback when it is missed - the manifest loads, the
 * segments 403, and the element reports a format error three steps away from
 * the cause.
 */
function rewriteManifest(text: string, base: string, referer: string): string {
  const absolute = (value: string): string => {
    try {
      return route(new URL(value, base).href, referer);
    } catch {
      return value;
    }
  };

  return text
    .split("\n")
    .map((rawLine) => {
      const line = rawLine.trimEnd();
      if (!line) return line;

      if (line.startsWith("#")) {
        // only the attribute form carries a URL; tags without one are left
        // byte-identical so hls.js sees the playlist it expects
        if (!/URI="/i.test(line)) return line;
        return line.replace(/URI="([^"]+)"/gi, (_match, value: string) => {
          // data: URIs are inline keys and must not be proxied
          if (/^data:/i.test(value)) return `URI="${value}"`;
          return `URI="${absolute(value)}"`;
        });
      }

      return absolute(line);
    })
    .join("\n");
}

/**
 * Fetch media through Chromium's network stack, not Node's.
 *
 * This is the whole reason the proxy exists, and Node's `fetch` was the wrong
 * tool for it: googlevideo signs a URL for one requester and then fingerprints
 * the connection - TLS, HTTP/2 settings, address family - and refuses anything
 * that does not look like the browser the URL was minted for. `net.fetch` is
 * the same stack the renderer would have used, so the proxy is transparent
 * instead of merely close.
 *
 * **Retries.** Measured on this machine, one live URL and identical headers
 * answered 206 six times and 403 four times out of ten, alternating between
 * the two stacks - so the refusal is not the headers, the range, or the caller.
 * It is the edge the connection happened to land on, and a 403 body is empty
 * and immediate. Retrying is therefore cheap and correct: five attempts turn a
 * 30% success rate into a 97% one, and a URL that is genuinely dead still
 * fails in under a second.
 */
const RETRY_STATUS = new Set([403, 429, 500, 502, 503, 504]);
const FETCH_ATTEMPTS = 6;

async function mediaFetch(url: string, init: RequestInit): Promise<Response> {
  let last: Response | null = null;

  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt += 1) {
    const response = await net.fetch(url, init);
    if (!RETRY_STATUS.has(response.status)) return response;

    last = response;
    await response.body?.cancel().catch(() => undefined);

    if (attempt < FETCH_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, 90 + attempt * 110));
    }
  }

  // every attempt was refused; the caller turns this into a fallback, not a
  // playback error the user has to read
  return last!;
}

async function readCapped(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;

  while (total < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    total += value.byteLength;
  }
  // a manifest is text; anything else here is a mislabelled file and the
  // caller has already decided it wanted a playlist
  try {
    await reader.cancel();
  } catch {
    // the body was already complete
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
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
  // file) is a shape a regex rewrite would break. A manifest is text and is
  // always fetched whole.
  const wanted = request.headers.get("Range");
  const manifestHint = looksLikeManifest(entry.url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);

  const upstreamHeaders: Record<string, string> = {
    "User-Agent": MEDIA_AGENT,
    Accept: "*/*",
    Referer: entry.referer,
  };
  const requested = wanted || OPEN_RANGE;
  if (!manifestHint) upstreamHeaders["Range"] = boundRange(wanted);

  try {
    const request = (): Promise<Response> =>
      mediaFetch(entry.url, {
        headers: upstreamHeaders,
        redirect: "follow",
        signal: controller.signal,
      });

    let upstream = await request();

    // A chunk boundary is refused on some edges where the element's own shape
    // is not. One retry with exactly what was asked for, then the caller
    // decides - never a loop.
    if (
      !manifestHint &&
      (upstream.status === 403 || upstream.status === 416) &&
      upstreamHeaders["Range"] !== requested
    ) {
      console.warn(`[stream] ${upstream.status} on ${upstreamHeaders["Range"]}, retrying as ${requested}`);
      await upstream.body?.cancel().catch(() => undefined);
      upstreamHeaders["Range"] = requested;
      upstream = await request();
    }

    if (!upstream.ok && upstream.status !== 206) {
      console.warn(
        `[stream] upstream ${upstream.status} for range ${upstreamHeaders["Range"]} ` +
          `on ${entry.url.slice(0, 60)}...`
      );
      return new Response("upstream refused", {
        status: upstream.status,
        headers: corsHeaders({ "Content-Type": "text/plain" }),
      });
    }

    const contentType = upstream.headers.get("content-type") ?? "";
    const isManifest = looksLikeManifest(entry.url, contentType);

    if (isManifest) {
      const text = await readCapped(upstream, MAX_MANIFEST_BYTES);
      const rewritten = rewriteManifest(text, entry.url, entry.referer);
      return new Response(rewritten, {
        status: 200,
        headers: corsHeaders({
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store",
        }),
      });
    }

    const headers = corsHeaders({
      "Content-Type": contentType || "application/octet-stream",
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
      headers: corsHeaders({ "Content-Type": "text/plain" }),
    });
  } finally {
    clearTimeout(timer);
  }
}

/* ----------------------------------------------------------
   preflight
   ---------------------------------------------------------- */

export interface ProbeResult {
  ok: boolean;
  status: number;
  type: string;
  bytes: number;
  /** total resource size from `Content-Range`, when the server reported one */
  total: number;
  reason: string;
}

/**
 * Ask the CDN for two bytes before the renderer is told there is a stream.
 *
 * A resolved URL is a promise, not a fact: a signature can be minted for the
 * wrong client, a cached URL can outlive its `expire` parameter, an edge can
 * start answering 403 for one region, and a dead video answers with an HTML
 * error page that a media element reports as "no supported source". Two bytes
 * and a content type turn every one of those into a decision here, where the
 * answer is "resolve again" instead of a toast the user cannot act on.
 *
 * HEAD is useless on googlevideo - it answers 403 to every HEAD, live or dead.
 * Only a ranged GET distinguishes the two.
 *
 * **The interior probe.** Some clients mint a URL that serves exactly one
 * megabyte and then 403s every offset past it - the PO-token cap. That URL
 * passes a first-byte probe, starts playing, and dies in the demuxer a minute
 * in. So when the first response reports a total larger than one megabyte, a
 * second two-byte request asks for a byte past the cap. A URL that cannot
 * answer it is a URL this app will not hand to a player.
 */
const CAP_BYTES = 1024 * 1024;

async function headProbe(
  url: string,
  referer: string,
  range: string,
  controller: AbortController
): Promise<Response> {
  return mediaFetch(url, {
    headers: {
      Range: range,
      "User-Agent": MEDIA_AGENT,
      Accept: "*/*",
      Referer: referer,
    },
    redirect: "follow",
    signal: controller.signal,
  });
}

export async function probeStream(
  url: string,
  referer = DEFAULT_REFERER,
  timeoutMs = 9_000
): Promise<ProbeResult> {
  const empty: ProbeResult = { ok: false, status: 0, type: "", bytes: 0, total: 0, reason: "not http" };
  if (!/^https?:/i.test(url)) return empty;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await headProbe(url, referer, "bytes=0-1", controller);

    const type = response.headers.get("content-type") ?? "";
    const status = response.status;

    if (status !== 200 && status !== 206) {
      // drain so the socket is released instead of held by an unread body
      await response.body?.cancel().catch(() => undefined);
      return { ...empty, status, type, reason: `HTTP ${status}` };
    }

    const contentRange = response.headers.get("content-range") ?? "";
    const total = Number(/\/(\d+)\s*$/.exec(contentRange)?.[1] ?? 0);

    const body = await response.arrayBuffer().catch(() => new ArrayBuffer(0));
    const bytes = body.byteLength;

    if (/text\/html/i.test(type)) {
      return { ok: false, status, type, bytes, total, reason: "html instead of audio" };
    }
    if (!looksLikeManifest(url, type) && bytes === 0) {
      return { ok: false, status, type, bytes, total, reason: "empty body" };
    }

    // past the one-megabyte cap, if this resource is big enough to have one
    if (total > CAP_BYTES && !looksLikeManifest(url, type)) {
      const offset = Math.min(CAP_BYTES + 1, total - 1);
      const interior = await headProbe(
        url,
        referer,
        `bytes=${offset}-${offset + 1}`,
        controller
      );
      await interior.body?.cancel().catch(() => undefined);
      if (interior.status !== 200 && interior.status !== 206) {
        return {
          ok: false,
          status: interior.status,
          type,
          bytes,
          total,
          reason: `capped at ${CAP_BYTES} bytes (HTTP ${interior.status})`,
        };
      }
    }

    return { ok: true, status, type, bytes, total, reason: "ok" };
  } catch (error) {
    return { ...empty, reason: String(error).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}
