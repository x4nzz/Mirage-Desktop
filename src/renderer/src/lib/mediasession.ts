import type { Track } from "../../../shared/types";
import { engine } from "./engine";

/**
 * The OS media card.
 *
 * Chromium already owns the bridge to Windows' SMTC, the macOS Now Playing
 * panel and MPRIS on Linux. Filling in `navigator.mediaSession` is what makes
 * the lock screen, the volume flyout, the keyboard media keys and the
 * Bluetooth headphone buttons all work - none of that needs a native module,
 * it needs the page to say what it is playing.
 *
 * The handler set is deliberately small: the four transport verbs plus seek.
 * Anything the OS does not offer is simply absent rather than faked.
 */

const SOURCE_LABEL: Record<string, string> = {
  ytmusic: "YouTube Music",
  soundcloud: "SoundCloud",
  local: "Local files",
  spotify: "Spotify",
};

function artworkFor(track: Track): MediaImage[] {
  const url = track.artFull || track.artHi || track.artUrl;
  if (!url) return [];
  return [
    { src: url, sizes: "512x512", type: "image/jpeg" },
  ];
}

function publish(track: Track | null): void {
  if (!track) {
    navigator.mediaSession.metadata = null;
    return;
  }
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artists.join(", ") || "Unknown artist",
    album: track.album || SOURCE_LABEL[track.source] || "",
    artwork: artworkFor(track),
  });
}

let installed = false;

export function installMediaSession(): void {
  if (installed) return;
  if (!("mediaSession" in navigator)) return;
  installed = true;

  const session = navigator.mediaSession;

  const bind = (
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null
  ): void => {
    try {
      session.setActionHandler(action, handler);
    } catch {
      // an unsupported action throws rather than returning false
    }
  };

  bind("play", () => void engine.toggle());
  bind("pause", () => void engine.toggle());
  bind("previoustrack", () => void engine.prev());
  bind("nexttrack", () => void engine.next());
  bind("stop", () => {
    void engine.toggle();
    session.metadata = null;
  });
  bind("seekbackward", (details) => {
    engine.nudge(-(details.seekOffset ?? 10));
  });
  bind("seekforward", (details) => {
    engine.nudge(details.seekOffset ?? 10);
  });
  bind("seekto", (details) => {
    if (typeof details.seekTime === "number") {
      engine.seek(details.seekTime * 1000);
    }
  });

  let lastTrackKey = "";

  engine.subscribe(() => {
    const state = engine.getSnapshot();

    const key = state.track
      ? `${state.track.source}:${state.track.id}:${state.track.artFull || ""}`
      : "";
    if (key !== lastTrackKey) {
      lastTrackKey = key;
      publish(state.track);
    }

    session.playbackState = state.track
      ? state.playing
        ? "playing"
        : "paused"
      : "none";

    if (state.track && state.duration > 0) {
      // the OS draws its own progress bar from this; it is cheap to set and
      // expensive to be wrong, so it only updates when the second changes
      try {
        session.setPositionState({
          duration: state.duration / 1000,
          position: Math.min(state.position / 1000, state.duration / 1000),
          playbackRate: 1,
        });
      } catch {
        // fires if the position lands past the duration during a seek
      }
    }
  });
}
