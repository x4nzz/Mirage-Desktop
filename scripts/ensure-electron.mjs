#!/usr/bin/env node
/**
 * Repair a half-installed Electron.
 *
 * npm 11 blocks dependency lifecycle scripts until they are approved, so a
 * plain `npm install` fetches the electron package without ever running its
 * own `install.js`. What is left behind is a `node_modules/electron` with an
 * empty or partial `dist/` and no `path.txt`, and the first `npm run dev` dies
 * with:
 *
 *     Error: Electron uninstall
 *
 * Nothing is uninstalled - the postinstall simply never fired. This runs after
 * the root install (root scripts are not blocked) and finishes the job.
 *
 * It does not call `install.js`. That file hands its work to `extract-zip`,
 * whose promise never settles on current Node, so the process exits 0 having
 * downloaded nothing and the user sees a silent failure. Instead this pulls
 * the same official archive through `@electron/get` and unpacks it with the
 * platform's own archiver, both of which are reliable.
 *
 *   1. fast path  - binary present and version matches: write the marker.
 *   2. slow path  - fetch the archive and unpack it.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

function platformPath() {
  switch (process.platform) {
    case "darwin":
    case "mas":
      return "Electron.app/Contents/MacOS/Electron";
    case "win32":
      return "electron.exe";
    default:
      return "electron";
  }
}

/** bsdtar reads zip on Windows and macOS; GNU tar does not, so Linux falls to unzip. */
function unpack(archive, destination) {
  const attempts =
    process.platform === "linux"
      ? [
          ["unzip", ["-oq", archive, "-d", destination]],
          ["tar", ["-xf", archive, "-C", destination]],
        ]
      : [["tar", ["-xf", archive, "-C", destination]]];

  const failures = [];
  for (const [command, args] of attempts) {
    try {
      execFileSync(command, args, { stdio: "ignore" });
      return;
    } catch (error) {
      failures.push(`${command}: ${error.code || error.message}`);
    }
  }
  throw new Error(`could not unpack the electron archive (${failures.join(", ")})`);
}

let root;
try {
  root = dirname(require.resolve("electron/package.json"));
} catch {
  console.log("[ensure-electron] electron not installed yet, skipping");
  process.exit(0);
}

// CI packages the app without ever launching it, so the binary is dead weight
// there. electron-builder fetches its own copy when it needs one.
if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) {
  process.exit(0);
}

const marker = join(root, "path.txt");
const relative = platformPath();
const binary = join(root, "dist", relative);
const dist = join(root, "dist");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

const complete = (() => {
  try {
    const onDisk = readFileSync(join(dist, "version"), "utf8").replace(/^v/, "");
    return onDisk === version && existsSync(binary);
  } catch {
    return false;
  }
})();

if (complete) {
  if (!existsSync(marker)) writeFileSync(marker, relative, "utf8");
  process.exit(0);
}

console.log(`[ensure-electron] fetching electron ${version} for ${process.platform}-${process.arch}`);

let archive;
try {
  const { downloadArtifact } = await import("@electron/get");
  archive = await downloadArtifact({
    version,
    artifactName: "electron",
    platform: process.platform,
    arch: process.arch,
    checksums: undefined,
  });
} catch (error) {
  console.error(`[ensure-electron] download failed: ${error?.message ?? error}`);
  process.exit(1);
}

try {
  mkdirSync(dist, { recursive: true });
  unpack(archive, dist);
} catch (error) {
  console.error(`[ensure-electron] ${error.message}`);
  process.exit(1);
}

if (!existsSync(binary)) {
  console.error("[ensure-electron] archive unpacked but the binary is missing");
  process.exit(1);
}

writeFileSync(marker, relative, "utf8");
console.log("[ensure-electron] electron is ready");
