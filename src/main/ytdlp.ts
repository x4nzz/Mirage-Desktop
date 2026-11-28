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

export interface RunOptions {
  timeoutMs?: number;
  maxBuffer?: number;
}

export async function runYtDlp(
  args: string[],
  options: RunOptions = {}
): Promise<string> {
  const bin = await ensureBinary();
  const { timeoutMs = 45_000, maxBuffer = 64 * 1024 * 1024 } = options;

  return new Promise((resolve, reject) => {
    execFile(
      bin,
      ["--no-warnings", "--no-call-home", "--no-progress", ...args],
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
}

export async function binaryVersion(): Promise<string> {
  try {
    const out = await runYtDlp(["--version"], { timeoutMs: 15_000 });
    return out.trim();
  } catch {
    return "unavailable";
  }
}
