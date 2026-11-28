/**
 * "This track cannot be played, ever" is a different fact from "the network
 * hiccuped". The engine treats them differently: a transport error shows a
 * toast and stops, an unplayable track is skipped and the queue keeps moving.
 *
 * SoundCloud in particular has a growing set of Go+ tracks that yt-dlp can
 * list but only hands back a DRM-protected manifest for. Nothing recovers
 * from that, so the resolver raises this and the engine advances.
 */
export class UnplayableError extends Error {
  readonly trackId: string;

  constructor(trackId: string, message: string) {
    super(message);
    this.name = "UnplayableError";
    this.trackId = trackId;
  }
}

const DRM_MARKERS = [
  "drm protected",
  "this video is drm",
  "protected by drm",
  "drm-protected",
  "widevine",
];

export function isDrm(message: string): boolean {
  const lower = message.toLowerCase();
  return DRM_MARKERS.some((marker) => lower.includes(marker));
}

export function isUnplayable(error: unknown): error is UnplayableError {
  return error instanceof UnplayableError;
}
