import { parentPort } from "node:worker_threads";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readTags } from "./tags";

/**
 * The tag reader, off the main thread.
 *
 * Parsing tags is cheap per file and ruinous per folder: eight thousand files
 * at a few milliseconds each is a main process that stops answering IPC for
 * twenty seconds, which reads as a frozen window. A worker turns that into a
 * progress bar.
 *
 * The worker owns the cover extraction too, because writing a JPEG is the same
 * kind of blocking work. It is handed a cover directory and returns the
 * `mirage://` URL to store on the track, so the index never holds a file path.
 *
 * Protocol: one `{ files, coversDir }` message in, a `batch` message per
 * hundred tracks, then `done`.
 */

export interface ScanItem {
  file: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  artUrl: string;
  hasPicture: boolean;
}

interface Request {
  files: string[];
  coversDir: string;
}

function hash(value: string): string {
  // the same id the main process derives, so a cached cover is found again
  return createHash("sha1").update(value).digest("hex").slice(0, 20);
}

function titleFromPath(file: string): string {
  const base = file.split(/[\\/]/).pop() || file;
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).replace(/_/g, " ").trim();
}

async function coverFor(
  id: string,
  coversDir: string,
  picture: { mime: string; data: Buffer }
): Promise<string> {
  const ext = picture.mime.includes("png") ? "png" : "jpg";
  const name = `${id}.${ext}`;
  const target = join(coversDir, name);
  if (!existsSync(target)) {
    await mkdir(coversDir, { recursive: true });
    await writeFile(target, picture.data);
  }
  return `mirage://cover/${name}`;
}

parentPort?.on("message", (request: Request) => {
  void (async () => {
    const { files, coversDir } = request;
    let batch: ScanItem[] = [];

    for (const file of files) {
      const id = hash(file);
      let item: ScanItem;
      try {
        const tags = await readTags(file);
        const folderName = file.split(/[\\/]/).slice(-2, -1)[0] || "";
        item = {
          file,
          title: tags.title || titleFromPath(file),
          artist: tags.artist || folderName,
          album: tags.album || "",
          durationMs: tags.durationMs || 0,
          artUrl: tags.picture ? await coverFor(id, coversDir, tags.picture) : "",
          hasPicture: Boolean(tags.picture),
        };
      } catch {
        item = {
          file,
          title: titleFromPath(file),
          artist: file.split(/[\\/]/).slice(-2, -1)[0] || "",
          album: "",
          durationMs: 0,
          artUrl: "",
          hasPicture: false,
        };
      }

      batch.push(item);
      if (batch.length >= 100) {
        parentPort?.postMessage({ type: "batch", items: batch });
        batch = [];
      }
    }

    if (batch.length) parentPort?.postMessage({ type: "batch", items: batch });
    parentPort?.postMessage({ type: "done" });
  })().catch((error: unknown) => {
    parentPort?.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  });
});
