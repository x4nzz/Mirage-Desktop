import { app } from "electron";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { status as innertubeStatus } from "./sources/innertube";

/**
 * yt-dlp is the engine for every network source. It is a single binary that
 * handles signature deciphering, PO tokens, age gates and format selection,
 * which is exactly the set of problems that break hand-rolled scrapers every
 * few weeks. We download it once into userData and never ship it.
 *
 * There is no npm dependency for the YouTube side of this app. That is
 * deliberate: every JS YouTube library has to track the same breakage, and
 * yt-dlp tracks it faster than any of them.
 */

const RELEASE_URL =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";

let binaryPath = "";
let binaryReady: Promise<string> | null = null;
let cachedVersion = "";

function binDir(): string {
  return join(app.getPath("userData"), "bin");
}

function cookiePath(): string {
  return join(app.getPath("userData"), "cookies.txt");
}

async function exists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.size > 1024;
  } catch {
    return false;
  }
}

async function download(): Promise<string> {
  const dir = binDir();
  await mkdir(dir, { recursive: true });
  const target = join(dir, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");

  if (await exists(target)) return target;

  console.log("[yt-dlp] downloading", RELEASE_URL);
  const response = await fetch(RELEASE_URL, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`yt-dlp download failed: HTTP ${response.status}`);
  }

  // write to a temp name first so a killed download never leaves a
  // half-binary that passes the size check on the next boot
  const temp = `${target}.part`;
  await pipeline(Readable.fromWeb(response.body as any), createWriteStream(temp));

  const { rename } = await import("node:fs/promises");
  await rename(temp, target);
  if (process.platform !== "win32") await chmod(target, 0o755);

  return target;
}

export function ensureBinary(): Promise<string> {
  if (binaryPath) return Promise.resolve(binaryPath);
  if (binaryReady) return binaryReady;
  binaryReady = download().then((path) => {
    binaryPath = path;
    console.log("[yt-dlp] ready at", path);
    return path;
  });
  return binaryReady;
}

/**
 * Flags that apply to every invocation.
 *
 * --ignore-config matters more than it looks: without it yt-dlp reads a
 * user config from four locations before it parses our arguments, which on
 * a cold Windows process is measurable and on a machine with an odd config
 * is a silent behaviour change.
 *
 * --no-check-formats keeps -g from validating the format against a manifest
 * we do not need. --socket-timeout 10 is the difference between a dead CDN
 * edge costing 30 s and costing 10 s.
 */
const BASE_ARGS = [
  "--ignore-config",
  "--no-warnings",
  "--no-progress",
  "--no-check-formats",
  "--no-part",
  "--socket-timeout",
  "10",
  "--retries",
  "2",
  "--extractor-retries",
  "1",
];

/* ----------------------------------------------------------
   JavaScript runtime
   ----------------------------------------------------------
   YouTube's player now runs a JS challenge: the `n` parameter in a stream
   URL is computed by obfuscated code that has to actually execute, and a
   resolver that cannot execute it gets URLs that 403 on the first byte.
   yt-dlp ships the *deciphering* logic but not a runtime to run it in, so it
   looks for deno, node or bun on PATH.

   A user who installed this app through an installer has none of those. That
   is the whole failure mode: the app works on a developer machine and 403s on
   every other machine. So the runtime is a first-class dependency - detect a
   system one if it exists, otherwise download QuickJS once and point yt-dlp
   at the file.
   ---------------------------------------------------------- */

const QUICKJS_URL =
  "https://github.com/quickjs-ng/quickjs/releases/latest/download";

function quickjsName(): string {
  if (process.platform === "win32") {
    return process.arch === "ia32" ? "qjs-windows-x86.exe" : "qjs-windows-x86_64.exe";
  }
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? "qjs-darwin-arm64" : "qjs-darwin-x86_64";
  }
  if (process.arch === "arm64") return "qjs-linux-aarch64";
  if (process.arch === "ia32") return "qjs-linux-x86";
  return "qjs-linux-x86_64";
}

/** Is `name` runnable? A version probe is the only honest check. */
async function onPath(name: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    execFile(name, ["--version"], { timeout: 4_000, windowsHide: true }, (error) => {
      resolve(!error);
    });
  });
}

async function downloadQuickJs(): Promise<string | null> {
  const dir = binDir();
  await mkdir(dir, { recursive: true });
  const target = join(dir, process.platform === "win32" ? "qjs.exe" : "qjs");

  if (await exists(target)) return target;

  try {
    console.log("[yt-dlp] fetching a JavaScript runtime");
    const response = await fetch(`${QUICKJS_URL}/${quickjsName()}`, { redirect: "follow" });
    if (!response.ok || !response.body) return null;

    const temp = `${target}.part`;
    await pipeline(Readable.fromWeb(response.body as any), createWriteStream(temp));
    const { rename } = await import("node:fs/promises");
    await rename(temp, target);
    if (process.platform !== "win32") await chmod(target, 0o755);
    return target;
  } catch (error) {
    console.warn("[yt-dlp] runtime download failed", error);
    return null;
  }
}

let runtimeArgs: string[] | null = null;
let runtimeLabel = "";

/**
 * The `--js-runtimes` flags, resolved once.
 *
 * Order matters: a system Deno is the fastest and most complete, Node is next,
 * and QuickJS is the floor. yt-dlp accepts more than one, but passing several
 * makes it probe each on every spawn, so exactly one is passed.
 */
async function jsRuntimeArgs(): Promise<string[]> {
  if (runtimeArgs) return runtimeArgs;

  for (const name of ["deno", "bun", "node"]) {
    if (await onPath(name)) {
      runtimeArgs = ["--js-runtimes", name];
      runtimeLabel = name;
      console.log(`[yt-dlp] js runtime: system ${name}`);
      return runtimeArgs;
    }
  }

  const quickjs = await downloadQuickJs();
  if (quickjs) {
    runtimeArgs = ["--js-runtimes", `quickjs:${quickjs}`];
    runtimeLabel = `quickjs (${quickjs})`;
    console.log(`[yt-dlp] js runtime: bundled ${quickjs}`);
    return runtimeArgs;
  }

  runtimeArgs = [];
  runtimeLabel = "none";
  console.warn("[yt-dlp] no js runtime - YouTube challenges may fail");
  return runtimeArgs;
}

export function runtimeStatus(): string {
  return runtimeLabel || "probing";
}

/**
 * YouTube hands out a different client per request and the ones that used to
 * be safe now demand a PO token, which shows up as "The page needs to be
 * reloaded" or a bare 403. There is no single client that always works, so the
 * resolver walks a ladder instead of betting on one.
 *
 * These four were verified against the 2026.11.23 binary by resolving a track
 * and then fetching two bytes of the result. `android_vr` used to lead this
 * list and is deliberately gone: it still returns a URL, but every URL it
 * returns answers 403 the moment anything tries to read it. A client that
 * resolves and cannot stream is worse than one that fails loudly, because the
 * ladder never advances and the player sits on a dead link.
 *
 *   visionos     the binary's own default, no PO token
 *   tv_embedded  no PO token, survives most geo blocks
 *   android      muxed formats only, different rate-limit bucket
 *   web_safari   last resort
 */
const YOUTUBE_CLIENT_LADDER = ["visionos", "tv_embedded", "android", "web_safari"];

/** YouTube surfaces a bot check as these strings; a retry with another client helps. */
const RETRYABLE = [
  "page needs to be reloaded",
  "sign in to confirm",
  "confirm you're not a bot",
  "failed to extract any player response",
  "unable to extract",
  "http error 403",
  "requested format is not available",
  "nsig extraction failed",
];

function isRetryable(message: string): boolean {
  const lower = message.toLowerCase();
  return RETRYABLE.some((needle) => lower.includes(needle));
}

/**
 * A cold yt-dlp spawn is ~300 ms and a search is one or two HTTP round
 * trips, so four in flight is enough to keep a queue moving without
 * starving the resolver that the user is actually waiting on.
 */
const MAX_INFLIGHT = 4;
let inflight = 0;
const waiting: (() => void)[] = [];

async function acquire(): Promise<void> {
  if (inflight < MAX_INFLIGHT) {
    inflight += 1;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  inflight += 1;
}

function release(): void {
  inflight -= 1;
  const next = waiting.shift();
  if (next) next();
}

export interface RunOptions {
  timeoutMs?: number;
  maxBuffer?: number;
  /** youtube-specific: walk the client ladder until one answers */
  youtube?: boolean;
  /** explicit client, skipping the ladder (search only needs one) */
  client?: string;
}

async function cookieArgs(): Promise<string[]> {
  try {
    const raw = await readFile(cookiePath(), "utf8");
    // Netscape header plus at least one row. yt-dlp rejects an empty jar and
    // the error it raises reads like a network failure, so check here.
    if (!raw.includes("youtube.com") && !raw.includes("soundcloud.com")) return [];
    return ["--cookies", cookiePath()];
  } catch {
    return [];
  }
}

/**
 * The child environment.
 *
 * yt-dlp honours `http_proxy` / `https_proxy`, Chromium does not - it reads the
 * Windows system proxy. On a machine where the two disagree, the resolver
 * exits through a proxy and hands back a CDN URL bound to the proxy's IP, and
 * then the player fetches it directly and gets a 403. That failure looks like
 * "the stream is broken" when it is really two processes taking two routes.
 *
 * Stripping the variables here puts both on the same route. A proxy that is
 * genuinely required is set explicitly instead, and then it is set for both.
 */
function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of [
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
  ]) {
    delete env[key];
  }
  return env;
}

async function exec(
  bin: string,
  args: string[],
  timeoutMs: number,
  maxBuffer: number
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, maxBuffer, windowsHide: true, env: childEnv() },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || error.message).trim().split("\n").pop();
          reject(new Error(detail || "yt-dlp failed"));
          return;
        }
        resolve(String(stdout));
      }
    );
  });
}

/** How long a resolved media URL gets to prove it is alive. */
const PROBE_TIMEOUT_MS = 6_000;

/**
 * Two bytes, not a HEAD.
 *
 * googlevideo answers HEAD with 403 for every URL, valid or not, so a HEAD
 * check reports a false negative on working links. A ranged GET is the only
 * probe that distinguishes "this URL is dead" from "this server dislikes
 * HEAD".
 */
async function probeMediaUrl(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Range: "bytes=0-1" },
      signal: controller.signal,
      redirect: "follow",
    });
    void response.body?.cancel();
    return response.ok || response.status === 206;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function runYtDlp(
  args: string[],
  options: RunOptions = {}
): Promise<string> {
  const bin = await ensureBinary();
  const { timeoutMs = 30_000, maxBuffer = 64 * 1024 * 1024, youtube = false, client } = options;

  const cookies = await cookieArgs();
  // `-g` means the caller is about to hand this URL to a media element, so it
  // has to be a URL that actually answers. Everything else is metadata and is
  // taken at face value.
  const isResolve = args.includes("-g");

  await acquire();
  try {
    if (!youtube) {
      return await exec(bin, [...BASE_ARGS, ...cookies, ...args], timeoutMs, maxBuffer);
    }

    // YouTube is the only extractor that runs a JS challenge, so the runtime
    // flags are only paid for on that path
    const runtime = await jsRuntimeArgs();
    const ladder = client ? [client] : YOUTUBE_CLIENT_LADDER;
    let lastError = "yt-dlp failed";

    for (let index = 0; index < ladder.length; index += 1) {
      const extractorArgs = [
        "--extractor-args",
        `youtube:player_client=${ladder[index]}`,
      ];
      try {
        const out = await exec(
          bin,
          [...BASE_ARGS, ...runtime, ...cookies, ...extractorArgs, ...args],
          timeoutMs,
          maxBuffer
        );

        if (isResolve) {
          const url = out
            .split("\n")
            .map((line) => line.trim())
            .find((line) => line.startsWith("http"));
          if (!url) {
            lastError = "no stream URL returned";
            continue;
          }
          if (!(await probeMediaUrl(url))) {
            lastError = "stream URL refused by the CDN";
            console.log(`[yt-dlp] client ${ladder[index]} returned a dead URL`);
            continue;
          }
        }

        return out;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        lastError = message;
        // A dead video is dead on every client. Only walk the ladder for the
        // errors that actually mean "this client was rejected".
        if (!isRetryable(message)) break;
        console.log(`[yt-dlp] client ${ladder[index]} rejected: ${message}`);
      }
    }

    throw new Error(lastError);
  } finally {
    release();
  }
}

export async function binaryVersion(): Promise<string> {
  if (cachedVersion) return cachedVersion;
  try {
    const out = await runYtDlp(["--version"], { timeoutMs: 10_000 });
    cachedVersion = out.trim();
    return cachedVersion;
  } catch {
    return "unavailable";
  }
}

/* ----------------------------------------------------------
   self-update
   ---------------------------------------------------------- */

/**
 * YouTube changes something that breaks extraction roughly every few weeks.
 * Shipping a new installer for that is absurd, so the binary refreshes
 * itself: a boot check compares the file's age against a window and
 * re-downloads in the background when it is stale.
 *
 * The download writes to `.part` and renames, so a killed update leaves the
 * working binary in place rather than a truncated one that fails the size
 * check on the next boot.
 */

const UPDATE_AFTER_MS = 5 * 24 * 60 * 60 * 1000;

let updating: Promise<boolean> | null = null;

async function downloadFresh(): Promise<string> {
  const dir = binDir();
  await mkdir(dir, { recursive: true });
  const target = join(dir, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");

  const response = await fetch(RELEASE_URL, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`yt-dlp download failed: HTTP ${response.status}`);
  }

  const temp = `${target}.part`;
  await pipeline(Readable.fromWeb(response.body as any), createWriteStream(temp));

  const { rename } = await import("node:fs/promises");
  await rename(temp, target);
  if (process.platform !== "win32") await chmod(target, 0o755);

  return target;
}

/** Re-download unconditionally. The "repair stream engine" button. */
export async function forceUpdate(): Promise<{ ok: boolean; version: string; detail: string }> {
  if (updating) {
    const ok = await updating;
    return { ok, version: await binaryVersion(), detail: ok ? "Updated" : "Update failed" };
  }

  updating = (async () => {
    try {
      const target = await downloadFresh();
      binaryPath = target;
      binaryReady = Promise.resolve(target);
      cachedVersion = "";
      console.log("[yt-dlp] replaced binary");
      return true;
    } catch (error) {
      console.error("[yt-dlp] update failed", error);
      return false;
    } finally {
      updating = null;
    }
  })();

  const ok = await updating;
  return {
    ok,
    version: await binaryVersion(),
    detail: ok ? "Stream engine updated" : "Could not reach the release server",
  };
}

/** Called once at boot. Never throws, never blocks the window. */
export async function maybeUpdate(): Promise<void> {
  try {
    const bin = await ensureBinary();
    const info = await stat(bin);
    if (Date.now() - info.mtimeMs < UPDATE_AFTER_MS) return;
    console.log("[yt-dlp] binary is stale, refreshing in the background");
    void forceUpdate();
  } catch {
    // a missing or unreadable binary is handled by ensureBinary on first use
  }
}

export async function engineHealth(): Promise<{
  version: string;
  ageDays: number;
  path: string;
  jsRuntime: string;
  innertube: { ok: boolean; failures: number; backoffMs: number };
  cookies: { present: boolean; youtube: boolean; ageDays: number; entries: number };
}> {
  const version = await binaryVersion();
  let ageDays = 0;
  try {
    const info = await stat(await ensureBinary());
    ageDays = Math.floor((Date.now() - info.mtimeMs) / (24 * 60 * 60 * 1000));
  } catch {
    ageDays = -1;
  }
  // resolving the runtime here is what makes the diagnostics panel honest:
  // it reports the runtime that will actually be used, not one that might be
  await jsRuntimeArgs();
  return {
    version,
    ageDays,
    path: binaryPath,
    jsRuntime: runtimeStatus(),
    innertube: innertubeStatus(),
    cookies: await cookieStatus(),
  };
}

/** Write a Netscape cookie jar harvested from a login window. */
export async function writeCookies(netscape: string): Promise<boolean> {
  try {
    await mkdir(app.getPath("userData"), { recursive: true });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(cookiePath(), netscape, "utf8");
    return true;
  } catch {
    return false;
  }
}

export async function hasCookies(): Promise<boolean> {
  try {
    const raw = await readFile(cookiePath(), "utf8");
    return raw.length > 64;
  } catch {
    return false;
  }
}

/**
 * What the cookie jar actually contains.
 *
 * A jar that exists is not a jar that works: a signed-out jar is written the
 * moment a login window closes, and the two cookies that carry a YouTube
 * session are `SID` and `SAPISID`. `ageDays` matters too - a session cookie
 * Google has rotated away looks identical to a fresh one until a request 403s.
 */
export async function cookieStatus(): Promise<{
  present: boolean;
  youtube: boolean;
  ageDays: number;
  entries: number;
}> {
  try {
    const path = cookiePath();
    const [raw, info] = await Promise.all([readFile(path, "utf8"), stat(path)]);
    const entries = raw.split("\n").filter((line) => line && !line.startsWith("#")).length;
    return {
      present: raw.length > 64,
      youtube: /\tSID\t/.test(raw) || /\tSAPISID\t/.test(raw),
      ageDays: Math.floor((Date.now() - info.mtimeMs) / (24 * 60 * 60 * 1000)),
      entries,
    };
  } catch {
    return { present: false, youtube: false, ageDays: -1, entries: 0 };
  }
}

export function cookieFile(): string {
  return cookiePath();
}
