import { app } from "electron";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";

/**
 * Artwork bytes, cached on disk and served over `mirage://art/`.
 *
 * The resolver used to hand the renderer a Deezer URL, which meant every
 * cover was a fresh TLS handshake to a CDN, sized at 1000x1000 even for a
 * 40px queue row. Two consequences: grids filled in visibly, and the app
 * looked slow on a connection that was fine.
 *
 * Now the first sight of a cover downloads it once at the size the UI will
 * actually paint, and every later paint is a local file read. The scheme is
 * immutable-cacheable, so the browser engine skips even the disk read.
 */

const EXT_OK = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);

export function artDir(): string {
  return join(app.getPath("userData"), "art");
}

function hashUrl(url: string): string {
  return createHash("sha1").update(url).digest("hex").slice(0, 32);
}

function extFor(url: string): string {
  const clean = url.split("?")[0].split("#")[0];
  const ext = extname(clean).toLowerCase();
  return EXT_OK.has(ext) ? ext : ".jpg";
}

/** only names this module writes: 32 hex + a known image extension */
export function artPathFor(name: string): string | null {
  if (!/^[a-f0-9]{32}\.(jpg|jpeg|png|webp|gif)$/.test(name)) return null;
  return join(artDir(), name);
}

const ready = new Set<string>();
let dirReady: Promise<void> | null = null;

async function ensureDir(): Promise<void> {
  if (!dirReady) dirReady = mkdir(artDir(), { recursive: true }).then(() => undefined);
  await dirReady;
}

/**
 * Six at a time. Deezer's CDN answers a burst of twelve fine and a burst of
 * forty with a queue, and the queue is what the user sees as a slow grid.
 */
const MAX_DOWNLOADS = 6;
let active = 0;
const queue: (() => void)[] = [];

async function slot(): Promise<void> {
  if (active < MAX_DOWNLOADS) {
    active += 1;
    return;
  }
  await new Promise<void>((resolve) => queue.push(resolve));
  active += 1;
}

function free(): void {
  active -= 1;
  const next = queue.shift();
  if (next) next();
}

async function download(url: string, file: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { Accept: "image/*" },
    });
    if (!response.ok || !response.body) return false;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength < 512) return false;
    await writeFile(file, buffer);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns a `mirage://art/<hash>` URL, or the remote URL when the download
 * failed. A failed cache must never leave a hole where a cover should be.
 */
export async function cacheArt(url: string): Promise<string> {
  if (!url) return url;
  if (url.startsWith("mirage://")) return url;

  const name = `${hashUrl(url)}${extFor(url)}`;
  const local = `mirage://art/${name}`;

  if (ready.has(name)) return local;

  await ensureDir();
  const file = join(artDir(), name);

  try {
    const info = await stat(file);
    if (info.size > 512) {
      ready.add(name);
      return local;
    }
  } catch {
    // not cached yet
  }

  await slot();
  try {
    // another caller may have won the race while this one waited
    if (ready.has(name)) return local;
    const ok = await download(url, file);
    if (!ok) return url;
    ready.add(name);
    return local;
  } finally {
    free();
  }
}

/**
 * Serve a cached cover with range support, because a `<video>` poster path
 * and an `<img>` path both end up here and the browser asks for ranges on
 * revalidation.
 */
export async function serveArt(name: string, range: string | null): Promise<Response> {
  const file = artPathFor(name);
  if (!file) return new Response("not found", { status: 404 });

  let info;
  try {
    info = await stat(file);
  } catch {
    return new Response("not found", { status: 404 });
  }

  const ext = extname(file).toLowerCase();
  const type =
    ext === ".png"
      ? "image/png"
      : ext === ".webp"
        ? "image/webp"
        : ext === ".gif"
          ? "image/gif"
          : "image/jpeg";

  const headers: Record<string, string> = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
  };

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match?.[1] ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
    if (start >= info.size || start > end) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${info.size}` },
      });
    }
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: {
        ...headers,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${info.size}`,
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(stream, {
    status: 200,
    headers: { ...headers, "Content-Length": String(info.size) },
  });
}

/** used by the settings screen to show how much disk the cache is using */
export async function artCacheSize(): Promise<{ files: number; bytes: number }> {
  try {
    const { readdir } = await import("node:fs/promises");
    const names = await readdir(artDir());
    let bytes = 0;
    for (const name of names) {
      const info = await stat(join(artDir(), name)).catch(() => null);
      if (info) bytes += info.size;
    }
    return { files: names.length, bytes };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

export async function clearArtCache(): Promise<void> {
  const { rm } = await import("node:fs/promises");
  ready.clear();
  await rm(artDir(), { recursive: true, force: true }).catch(() => undefined);
  dirReady = null;
}

/** read a cached cover as base64, for the settings preview swatches */
export async function artBytes(name: string): Promise<string | null> {
  const file = artPathFor(name);
  if (!file) return null;
  try {
    const buffer = await readFile(file);
    return buffer.toString("base64");
  } catch {
    return null;
  }
}

/* ----------------------------------------------------------
   eviction
   ----------------------------------------------------------
   The cache grew from 1000px to 1400px covers, which is roughly 200 KB a
   track instead of 105 KB. Nothing evicted, so a heavy listener would sit on
   a gigabyte of covers they never scroll back to. A budget is cheaper than a
   settings toggle nobody flips: past 512 MB the oldest half is dropped, which
   leaves the working set (recent plays, open grids) untouched because those
   are the most recently written.
   ---------------------------------------------------------- */

const BUDGET_BYTES = 512 * 1024 * 1024;

export async function pruneArtCache(): Promise<void> {
  const { readdir, unlink } = await import("node:fs/promises");

  let names: string[];
  try {
    names = await readdir(artDir());
  } catch {
    return;
  }

  const entries: { name: string; size: number; at: number }[] = [];
  let total = 0;
  for (const name of names) {
    if (!artPathFor(name)) continue;
    const info = await stat(join(artDir(), name)).catch(() => null);
    if (!info) continue;
    entries.push({ name, size: info.size, at: info.mtimeMs });
    total += info.size;
  }
  if (total <= BUDGET_BYTES) return;

  entries.sort((a, b) => a.at - b.at);
  let freed = 0;
  const target = total - BUDGET_BYTES / 2;
  for (const entry of entries) {
    if (freed >= target) break;
    await unlink(join(artDir(), entry.name)).catch(() => undefined);
    ready.delete(entry.name);
    freed += entry.size;
  }
}
