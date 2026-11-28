import { app } from "electron";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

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
  "--no-call-home",
  "--no-progress",
  "--no-check-formats",
  "--socket-timeout",
  "10",
  "--retries",
  "2",
  "--extractor-retries",
  "1",
];

/**
 * YouTube picks a client per request and some of them now demand a PO
 * token, which costs a second round trip and fails outright on a bad day.
 * These three answer a plain audio-only request without one.
 */
const YOUTUBE_CLIENTS = [
  "--extractor-args",
  "youtube:player_client=tv,web_safari,web",
];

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
  /** youtube-specific client list; off for soundcloud and direct URLs */
  youtube?: boolean;
}

export async function runYtDlp(
  args: string[],
  options: RunOptions = {}
): Promise<string> {
  const bin = await ensureBinary();
  const { timeoutMs = 30_000, maxBuffer = 64 * 1024 * 1024, youtube = false } = options;

  await acquire();
  try {
    return await new Promise<string>((resolve, reject) => {
      execFile(
        bin,
        [...BASE_ARGS, ...(youtube ? YOUTUBE_CLIENTS : []), ...args],
        { timeout: timeoutMs, maxBuffer, windowsHide: true },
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
