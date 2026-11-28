import { useEffect, useState } from "react";

/**
 * Artwork URLs the renderer can actually paint.
 *
 * Most covers are ordinary https CDN links and go straight into an `img`. Two
 * kinds do not:
 *
 *   - `mirage://art/<hash>` and `mirage://cover/<id>` are served by this app
 *     from disk, and Chromium refuses a custom scheme in an image element:
 *     "MediaImage src can only be of http/https/data/blob scheme". The bytes
 *     are fine; the scheme is the problem.
 *   - a CSS `background-image` has the same restriction, which is why the
 *     now-playing bed went blank for local files.
 *
 * So those are fetched once and handed back as an object URL. The map is the
 * cache: an object URL lives as long as the document, and a cover is at most
 * a few hundred kilobytes, so the cost of never revoking one is a few
 * megabytes over a long session - far less than re-decoding on every scroll.
 */

const objects = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function isLocalScheme(url: string): boolean {
  return url.startsWith("mirage://");
}

async function toObjectUrl(url: string): Promise<string> {
  const ready = objects.get(url);
  if (ready) return ready;

  const running = pending.get(url);
  if (running) return running;

  const work = (async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) return "";
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      objects.set(url, objectUrl);
      return objectUrl;
    } catch {
      return "";
    } finally {
      pending.delete(url);
    }
  })();

  pending.set(url, work);
  return work;
}

/** A URL an `<img>` or a CSS background will accept, or "" while loading. */
export function useArtSrc(url: string | null | undefined): string {
  const [resolved, setResolved] = useState(() => {
    if (!url) return "";
    return isLocalScheme(url) ? objects.get(url) ?? "" : url;
  });

  useEffect(() => {
    if (!url) {
      setResolved("");
      return;
    }

    if (!isLocalScheme(url)) {
      setResolved(url);
      return;
    }

    const ready = objects.get(url);
    if (ready) {
      setResolved(ready);
      return;
    }

    let live = true;
    setResolved("");
    void toObjectUrl(url).then((objectUrl) => {
      if (live) setResolved(objectUrl);
    });
    return () => {
      live = false;
    };
  }, [url]);

  return resolved;
}
