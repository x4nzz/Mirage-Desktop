import { BrowserWindow, session, type Cookie } from "electron";
import { app } from "electron";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { forgetCookies } from "./sources/ytlibrary";

/**
 * Accounts.
 *
 * None of these providers will issue an OAuth token to a desktop music player
 * that is not on their approved list, so the only route that actually works is
 * the one a browser takes: show the real login page, let the user sign in, and
 * keep the cookies.
 *
 * The cookies are worth more than a library import. YouTube decides whether a
 * stream request looks like a bot largely by whether it carries a signed-in
 * session, so a signed-in jar is also the fix for the age-gated and
 * "confirm you're not a bot" playback failures.
 *
 * Every jar is written in Netscape format because that is the one yt-dlp
 * reads, and one jar is used for all of them - the format is domain-keyed, so
 * youtube.com and soundcloud.com cookies coexist in a single file.
 */

export type Provider = "youtube" | "soundcloud" | "spotify";

export interface AccountState {
  provider: Provider;
  label: string;
  /** a usable jar exists */
  connected: boolean;
  /** the account name if we could read one out of the cookies */
  name: string;
  /** epoch ms of the last successful login */
  since: number;
}

interface ProviderSpec {
  id: Provider;
  label: string;
  /** where the login window starts */
  loginUrl: string;
  /** a cookie on this domain proves the session is real */
  proof: { domain: string; name: string };
  /** a cookie that carries the display name, best effort */
  nameCookie?: string;
}

const SPECS: ProviderSpec[] = [
  {
    id: "youtube",
    label: "YouTube Music",
    loginUrl: "https://accounts.google.com/ServiceLogin?service=youtube",
    proof: { domain: ".youtube.com", name: "SAPISID" },
    nameCookie: "SAPISID",
  },
  {
    id: "soundcloud",
    label: "SoundCloud",
    loginUrl: "https://soundcloud.com/signin",
    proof: { domain: ".soundcloud.com", name: "oauth_token" },
    nameCookie: "sc_anonymous_id",
  },
  {
    id: "spotify",
    label: "Spotify",
    loginUrl: "https://accounts.spotify.com/login",
    proof: { domain: ".spotify.com", name: "sp_dc" },
  },
];

const META_FILE = "accounts.json";

interface AccountMeta {
  since: number;
  name: string;
}

function userDir(): string {
  return app.getPath("userData");
}

function jarPath(): string {
  return join(userDir(), "cookies.txt");
}

function metaPath(): string {
  return join(userDir(), META_FILE);
}

async function readMeta(): Promise<Partial<Record<Provider, AccountMeta>>> {
  try {
    const raw = await readFile(metaPath(), "utf8");
    return JSON.parse(raw) as Partial<Record<Provider, AccountMeta>>;
  } catch {
    return {};
  }
}

async function writeMeta(meta: Partial<Record<Provider, AccountMeta>>): Promise<void> {
  await mkdir(userDir(), { recursive: true });
  await writeFile(metaPath(), JSON.stringify(meta, null, 2), "utf8");
}

/**
 * Netscape cookie jar.
 *
 * Fields, tab separated: domain, include-subdomains, path, secure, expiry,
 * name, value. A `#HttpOnly_` prefix on the domain is how the format marks a
 * cookie that JavaScript cannot see, and yt-dlp honours it - dropping the
 * prefix would hand it a cookie file where half the session is missing.
 */
function toNetscape(cookies: Cookie[]): string {
  const lines = [
    "# Netscape HTTP Cookie File",
    "# Written by Mirage. Do not edit while the app is running.",
    "",
  ];

  for (const cookie of cookies) {
    // session cookies have no expiry and yt-dlp treats 0 as "session"
    const expiry = cookie.expirationDate ? Math.round(cookie.expirationDate) : 0;
    const host = cookie.domain || "";
    const domain = cookie.httpOnly ? `#HttpOnly_${host}` : host;
    lines.push(
      [
        domain,
        cookie.hostOnly ? "FALSE" : "TRUE",
        cookie.path || "/",
        cookie.secure ? "TRUE" : "FALSE",
        String(expiry),
        cookie.name,
        cookie.value,
      ].join("\t")
    );
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Harvest every cookie the app's session holds, not just one provider's.
 *
 * Chromium partitions cookies per profile, not per window, so the login window
 * and the main window share a jar. Writing the whole thing each time means a
 * second login never erases the first.
 */
async function writeJar(): Promise<number> {
  const cookies = await session.defaultSession.cookies.get({});
  if (!cookies.length) return 0;
  await mkdir(userDir(), { recursive: true });
  await writeFile(jarPath(), toNetscape(cookies), "utf8");
  return cookies.length;
}

async function isConnected(spec: ProviderSpec): Promise<boolean> {
  const cookies = await session.defaultSession.cookies.get({
    domain: spec.proof.domain,
    name: spec.proof.name,
  });
  return cookies.some((cookie) => Boolean(cookie.value));
}

export async function listAccounts(): Promise<AccountState[]> {
  const meta = await readMeta();
  const states: AccountState[] = [];

  for (const spec of SPECS) {
    const connected = await isConnected(spec);
    states.push({
      provider: spec.id,
      label: spec.label,
      connected,
      name: meta[spec.id]?.name || (connected ? "Signed in" : ""),
      since: meta[spec.id]?.since || 0,
    });
  }

  return states;
}

/**
 * Open the provider's own login page in a window the user can see.
 *
 * The window is a plain BrowserWindow on the default session on purpose: the
 * cookies have to land where the rest of the app will look for them. It has no
 * preload and no node integration, so the page is just a page.
 */
export async function connect(provider: Provider): Promise<AccountState[]> {
  const spec = SPECS.find((item) => item.id === provider);
  if (!spec) return listAccounts();

  const win = new BrowserWindow({
    width: 520,
    height: 720,
    parent: undefined,
    modal: false,
    title: `Sign in to ${spec.label}`,
    autoHideMenuBar: true,
    backgroundColor: "#111111",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  win.loadURL(spec.loginUrl);

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };

    // Poll rather than hook navigation: every provider redirects a different
    // number of times, and the proof is a cookie, not a URL.
    const timer = setInterval(async () => {
      if (win.isDestroyed()) {
        clearInterval(timer);
        finish();
        return;
      }
      if (await isConnected(spec)) {
        clearInterval(timer);
        win.close();
        finish();
      }
    }, 900);

    win.on("closed", () => {
      clearInterval(timer);
      finish();
    });
  });

  if (await isConnected(spec)) {
    await writeJar();
    const meta = await readMeta();
    meta[spec.id] = { since: Date.now(), name: "Signed in" };
    await writeMeta(meta);
  }

  // a fresh login is a fresh account as far as the library client is concerned
  forgetCookies();
  return listAccounts();
}

export async function disconnect(provider: Provider): Promise<AccountState[]> {
  const spec = SPECS.find((item) => item.id === provider);
  if (!spec) return listAccounts();

  const cookies = await session.defaultSession.cookies.get({
    domain: spec.proof.domain,
  });
  for (const cookie of cookies) {
    // url is required by the API; the cookie's own domain builds a valid one
    const host = (cookie.domain || "").replace(/^\./, "");
    const url = `https://${host}${cookie.path || "/"}`;
    try {
      await session.defaultSession.cookies.remove(url, cookie.name);
    } catch {
      // a cookie that refuses removal is not worth failing the whole sign-out
    }
  }

  const remaining = await writeJar();
  const meta = await readMeta();
  delete meta[provider];
  await writeMeta(meta);
  if (remaining === 0) await rm(jarPath(), { force: true });

  // drop the cached client so the next read is signed out, not the old account
  forgetCookies();
  return listAccounts();
}

/** True when at least one provider is signed in, which is all yt-dlp needs. */
export async function hasAnyAccount(): Promise<boolean> {
  for (const spec of SPECS) {
    if (await isConnected(spec)) return true;
  }
  return false;
}

/**
 * Rewrite the jar from the live cookie store.
 *
 * Chromium persists cookies across launches but the jar on disk is only
 * written on sign-in, so without this a session refreshed by the browser would
 * still be a week-old file by the time yt-dlp read it. Called once at boot.
 */
export async function refreshJar(): Promise<void> {
  if (!(await hasAnyAccount())) return;
  await writeJar();
}
