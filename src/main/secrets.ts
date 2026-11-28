import { app, safeStorage } from "electron";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SecretId, SecretState } from "../shared/types";

export type { SecretId, SecretState };

/**
 * Provider keys, encrypted at rest.
 *
 * An API key in `localStorage` is plaintext on disk in a directory the
 * renderer can read, printed in every DevTools session, and copied into any
 * crash dump. `safeStorage` is the OS keychain - DPAPI on Windows, the login
 * keychain on macOS, libsecret on Linux - and it is the only encryption a
 * desktop app can use without inventing a password prompt.
 *
 * The renderer never gets a key back. It can *set* one, ask whether one is
 * stored, and clear it. Every call that needs the key happens in main, which
 * is where the provider request already happens anyway.
 *
 * If the platform has no backend (`safeStorage.isEncryptionAvailable()` is
 * false, which happens on a bare Linux container), the file is still written
 * with a marker saying it is plaintext, and the UI says so. Silently refusing
 * to store a key would be worse: the user would paste it every launch.
 */

interface FileShape {
  /** "os" when encrypted by safeStorage, "plain" when it could not be */
  mode: "os" | "plain";
  values: Record<string, string>;
}

let loaded: FileShape | null = null;
let writeTimer: NodeJS.Timeout | null = null;

function path(): string {
  return join(app.getPath("userData"), "secrets.json");
}

async function load(): Promise<FileShape> {
  if (loaded) return loaded;
  try {
    const raw = await readFile(path(), "utf8");
    const parsed = JSON.parse(raw) as FileShape;
    loaded = {
      mode: parsed.mode === "plain" ? "plain" : "os",
      values: parsed.values || {},
    };
  } catch {
    loaded = { mode: "os", values: {} };
  }
  return loaded;
}

async function flush(): Promise<void> {
  if (!loaded) return;
  const target = path();
  const temp = `${target}.part`;
  await writeFile(temp, JSON.stringify(loaded), "utf8");
  await rename(temp, target);
}

function scheduleFlush(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void flush().catch(() => undefined);
  }, 300);
}

function decode(stored: string): string {
  if (!stored) return "";
  try {
    return safeStorage.decryptString(Buffer.from(stored, "base64"));
  } catch {
    // a key encrypted by a different OS user or a rebuilt profile
    return "";
  }
}

export async function getSecret(id: SecretId): Promise<string> {
  const file = await load();
  const stored = file.values[id];
  if (!stored) return "";
  if (file.mode === "plain") return stored;
  return decode(stored);
}

export async function setSecret(id: SecretId, value: string): Promise<void> {
  const file = await load();
  const trimmed = value.trim();

  if (!trimmed) {
    delete file.values[id];
    scheduleFlush();
    return;
  }

  if (safeStorage.isEncryptionAvailable()) {
    file.mode = "os";
    file.values[id] = safeStorage.encryptString(trimmed).toString("base64");
  } else {
    file.mode = "plain";
    file.values[id] = trimmed;
  }
  scheduleFlush();
}

export async function clearSecret(id: SecretId): Promise<void> {
  await setSecret(id, "");
}

export async function secretState(): Promise<SecretState> {
  const file = await load();
  return {
    ai: Boolean(file.values.ai),
    eleven: Boolean(file.values.eleven),
    encrypted: safeStorage.isEncryptionAvailable(),
  };
}
