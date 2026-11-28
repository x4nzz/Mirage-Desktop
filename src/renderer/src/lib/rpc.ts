import type { RpcConfig, RpcStatus, Track } from "../../../shared/types";
import { engine } from "./engine";

/**
 * Discord presence.
 *
 * The renderer owns the config because it is the only place that knows what
 * is playing and where the playhead is. The socket lives in main. This file
 * is the seam: it watches the engine, renders the two lines from the user's
 * templates, and pushes an activity whenever the answer changes.
 */

const CONFIG_KEY = "mirage:rpc:v1";

const DEFAULT_CONFIG: RpcConfig = {
  enabled: false,
  clientId: "",
  showTimestamps: true,
  showButtons: false,
  detailsTemplate: "{title}",
  stateTemplate: "{artist}",
  largeImage: "album",
};

const SOURCE_LABEL: Record<string, string> = {
  ytmusic: "YouTube Music",
  soundcloud: "SoundCloud",
  local: "Local files",
  spotify: "Spotify",
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // a full quota must not take the player down
  }
}

/**
 * Templates are deliberately tiny: four tokens, no expressions. A presence
 * line is 128 characters of plain text on someone else's screen, and giving
 * it a language would be a category error.
 */
export function renderTemplate(template: string, track: Track | null): string {
  if (!track) return "";
  const values: Record<string, string> = {
    title: track.title || "",
    artist: track.artists.join(", ") || "Unknown artist",
    album: track.album || "",
    source: SOURCE_LABEL[track.source] || track.source,
  };

  return template
    .replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole)
    .replace(/\s{2,}/g, " ")
    .trim();
}

class RpcStore {
  private config: RpcConfig;
  private status: RpcStatus = { connected: false, detail: "Off" };
  private listeners = new Set<() => void>();
  private unsubscribeEngine: (() => void) | null = null;
  private lastKey = "";
  private pushTimer: number | null = null;

  constructor() {
    this.config = { ...DEFAULT_CONFIG, ...readJson<Partial<RpcConfig>>(CONFIG_KEY, {}) };
    this.subscribeEngine();
    if (this.config.enabled && this.config.clientId) void this.apply();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * useSyncExternalStore compares the snapshot by identity, so returning a
   * fresh object here would re-render forever. The pair is rebuilt only when
   * one of its halves actually changes.
   */
  private snapshot: { config: RpcConfig; status: RpcStatus } | null = null;

  getSnapshot = (): { config: RpcConfig; status: RpcStatus } => {
    const current = this.snapshot;
    if (
      current &&
      current.config === this.config &&
      current.status === this.status
    ) {
      return current;
    }
    const next = { config: this.config, status: this.status };
    this.snapshot = next;
    return next;
  };

  get configSnapshot(): RpcConfig {
    return this.config;
  }

  get statusSnapshot(): RpcStatus {
    return this.status;
  }

  setConfig(patch: Partial<RpcConfig>): void {
    this.config = { ...this.config, ...patch };
    writeJson(CONFIG_KEY, this.config);
    this.emit();
    void this.apply();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  /**
   * A presence update is a frame on a socket. The engine fires on every
   * timeupdate, so the activity is only rebuilt when one of its inputs
   * actually changes - otherwise this would be four sockets writes a second
   * for a clock Discord renders itself.
   */
  private subscribeEngine(): void {
    if (this.unsubscribeEngine) return;
    this.unsubscribeEngine = engine.subscribe(() => {
      if (!this.config.enabled) return;
      this.schedulePush();
    });
  }

  private schedulePush(): void {
    if (this.pushTimer !== null) return;
    this.pushTimer = window.setTimeout(() => {
      this.pushTimer = null;
      this.push();
    }, 400);
  }

  private async apply(): Promise<void> {
    try {
      if (this.config.enabled && this.config.clientId.trim()) {
        this.status = await window.mirage.rpc.start(this.config.clientId.trim());
        this.emit();
        this.lastKey = "";
        this.push();
      } else if (this.config.enabled) {
        this.status = { connected: false, detail: "Add an Application ID" };
        this.emit();
        await window.mirage.rpc.stop();
      } else {
        this.status = await window.mirage.rpc.stop();
        this.emit();
      }
    } catch (error) {
      this.status = {
        connected: false,
        detail: error instanceof Error ? error.message : "Discord unreachable",
      };
      this.emit();
    }
  }

  private push(): void {
    const state = engine.getSnapshot();
    const track = state.track;

    if (!track) {
      void window.mirage.rpc.update(null);
      this.lastKey = "";
      return;
    }

    const details = renderTemplate(this.config.detailsTemplate, track);
    const line = renderTemplate(this.config.stateTemplate, track);
    const paused = !state.playing;

    const art =
      this.config.largeImage === "album"
        ? track.artFull || track.artHi || track.artUrl || ""
        : "";

    // the elapsed timer is anchored to the playhead so Discord counts from
    // where the song actually is, not from when the frame was sent
    const startedAt = Math.round(Date.now() - state.position);

    const key = [
      track.source,
      track.id,
      details,
      line,
      paused ? "p" : "r",
      // a cover hydrated after the track started is a different card, so the
      // art belongs in the key - otherwise the presence keeps the 128px thumb
      art,
      this.config.showTimestamps ? Math.round(startedAt / 1000) : 0,
      this.config.showButtons ? track.url || "" : "",
    ].join("|");

    if (key === this.lastKey) return;
    this.lastKey = key;

    void window.mirage.rpc.update({
      details: details || undefined,
      state: line || undefined,
      // a paused card must not keep counting up, so the timestamp is only
      // sent while the deck is running
      startTimestamp: this.config.showTimestamps && !paused ? startedAt : undefined,
      largeImage: art || undefined,
      largeText: track.album || track.title,
      buttons:
        this.config.showButtons && track.url
          ? [{ label: SOURCE_LABEL[track.source] || "Open", url: track.url }]
          : undefined,
    });
  }
}

export const rpc = new RpcStore();
