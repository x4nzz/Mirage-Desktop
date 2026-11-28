/**
 * One fetch wrapper for every outbound request the main process makes.
 *
 * Three rules, and they are the reason this file exists rather than a bare
 * `fetch` at each call site:
 *   - every request has a deadline, so a hanging provider cannot hold a
 *     lyrics lookup open forever;
 *   - every request carries the same identifying User-Agent, because
 *     MusicBrainz and LRCLIB both rate-limit anonymous traffic;
 *   - a non-2xx throws with the status and the host, never a parsed body.
 */

export const USER_AGENT =
  "Mirage-Desktop/0.2 (https://github.com/x4nzz/Mirage-Desktop)";

export interface RequestOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** abort the request early without throwing a provider error */
  signal?: AbortSignal;
}

async function request(
  url: string,
  accept: string,
  options: RequestOptions
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);

  const forward = (): void => controller.abort();
  options.signal?.addEventListener("abort", forward);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: accept,
        "Accept-Language": "en;q=0.9",
        ...options.headers,
      },
    });
    if (!response.ok) {
      const host = new URL(url).host;
      throw new Error(`${host} responded ${response.status}`);
    }
    return response;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", forward);
  }
}

export async function getJson<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const response = await request(url, "application/json", options);
  return (await response.json()) as T;
}

export async function getText(url: string, options: RequestOptions = {}): Promise<string> {
  const response = await request(url, "text/plain", options);
  return response.text();
}

/**
 * Run a provider and swallow its failure, so a chain of four providers
 * degrades to the ones that answered instead of rejecting the whole lookup.
 */
export async function settle<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch {
    return null;
  }
}
