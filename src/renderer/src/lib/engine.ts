import type {
  LocalLibraryState,
  LyricsResult,
  SourceId,
  SourceInfo,
  Track,
} from "../../../shared/types";
import { extractAccent, fallbackAccent, type Accent } from "./accent";
import { clamp } from "./format";

export type ViewId = "home" | "search" | "library" | "settings";
export type Backdrop = "art" | "dim" | "solid" | "glass";
export type Repeat = "off" | "all" | "one";

export interface Config {
  backdrop: Backdrop;
  lyricsBackdrop: Backdrop;
  blur: number;
  radius: number;
  motion: boolean;
  accentFromArt: boolean;
  volume: number;
  muted: boolean;
  /** equal-power crossfade length, seconds. 0 is off. */
  crossfade: number;
  /** per-track loudness trim measured from the live signal */
  normalize: boolean;
  /** 10 band gains in dB, matching lib/audio.ts EQ_BANDS */
  eq: number[];
  /** output device id; empty means the system default */
  outputDevice: string;
  /** queue panel visible */
  panel: boolean;
  /** id from lib/themes.ts */
  theme: string;
}

export interface MirageState {
  view: ViewId;
  config: Config;
  queue: Track[];
  index: number;
  track: Track | null;
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: Repeat;
  accent: Accent;

  recent: Track[];
  liked: Track[];

  query: string;
  source: SourceId;
  results: Track[];
  searching: boolean;
  searchError: string | null;

  lyrics: LyricsResult | null;
  lyricsLoading: boolean;

  sources: SourceInfo[];
  local: LocalLibraryState;

  error: string | null;
  engine: string;
  nowPlayingOpen: boolean;
  paletteOpen: boolean;
}

const CONFIG_KEY = "mirage:config:v1";
const RECENT_KEY = "mirage:recent:v1";
const LIKED_KEY = "mirage:liked:v1";
const MAX_RECENT = 24;

/** How far before the end the next stream is resolved and buffered. */
const PRELOAD_LEAD = 15;

const DEFAULT_CONFIG: Config = {
  backdrop: "art",
  lyricsBackdrop: "art",
  blur: 90,
  radius: 18,
  motion: true,
  accentFromArt: true,
  volume: 0.85,
  muted: false,
  crossfade: 4,
  normalize: true,
  eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  outputDevice: "",
  panel: false,
  theme: "mirage",
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // quota or private mode - the app keeps working, it just forgets
  }
}

function sameTrack(a: Track | null, b: Track | null): boolean {
  return !!a && !!b && a.id === b.id && a.source === b.source;
}

import { audioGraph } from "./audio";

class MirageEngine {
  private state: MirageState;
  private listeners = new Set<() => void>();
  private loadToken = 0;
  private accentToken = 0;
  private saveTimer: number | null = null;
  private crossfading = false;

  /** The deck that is currently audible. Both decks share the graph. */
  private get audio(): HTMLAudioElement {
    return audioGraph.active;
  }

  constructor() {
    const config = { ...DEFAULT_CONFIG, ...readJson<Partial<Config>>(CONFIG_KEY, {}) };
    const recent = readJson<Track[]>(RECENT_KEY, []).slice(0, MAX_RECENT);
    const liked = readJson<Track[]>(LIKED_KEY, []);

    this.state = {
      view: "home",
      config,
      queue: [],
      index: -1,
      track: null,
      playing: false,
      buffering: false,
      position: 0,
      duration: 0,
      shuffle: false,
      repeat: "off",
      accent: fallbackAccent("mirage"),
      recent,
      liked,
      query: "",
      source: "ytmusic",
      results: [],
      searching: false,
      searchError: null,
      lyrics: null,
      lyricsLoading: false,
      sources: [],
      local: { folder: null, tracks: 0, scanning: false },
      error: null,
      engine: "checking",
      nowPlayingOpen: false,
      paletteOpen: false,
    };

    this.audio.preload = "auto";
    audioGraph.setVolume(config.muted ? 0 : config.volume);
    audioGraph.setNormalize(config.normalize);
    audioGraph.setEq(config.eq);
    this.bindAudio();
    void this.loadEngineInfo();
    void this.refreshSources();
  }

  /* ----------------------------------------------------------
     subscription
     ---------------------------------------------------------- */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MirageState => this.state;

  private set(patch: Partial<MirageState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /* ----------------------------------------------------------
     audio wiring
     ---------------------------------------------------------- */

  private bindAudio(): void {
    // Both decks are bound, because the active one changes on every
    // crossfade and a listener attached to a single element would go silent
    // halfway through the handoff.
    for (const deck of [audioGraph.active, audioGraph.idle]) {
      this.bindDeck(deck);
    }
  }

  private bindDeck(audio: HTMLAudioElement): void {
    audio.addEventListener("timeupdate", () => {
      if (audio !== audioGraph.active) return;
      if (audio.readyState === 0) return;
      this.set({ position: audio.currentTime * 1000 });
      this.maybeCrossfade();
    });

    audio.addEventListener("durationchange", () => {
      if (audio !== audioGraph.active) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        this.set({ duration: audio.duration * 1000 });
      }
    });

    audio.addEventListener("playing", () => {
      if (audio !== audioGraph.active) return;
      this.set({ playing: true, buffering: false });
    });

    audio.addEventListener("pause", () => {
      if (audio !== audioGraph.active) return;
      this.set({ playing: false });
    });

    audio.addEventListener("waiting", () => {
      if (audio !== audioGraph.active) return;
      this.set({ buffering: true });
    });

    audio.addEventListener("ended", () => {
      if (audio !== audioGraph.active) return;
      void this.handleEnded();
    });

    audio.addEventListener("error", () => {
      // a stream URL that expired mid-track is the common case here; the
      // queue skips rather than parking on a dead player
      if (audio !== audioGraph.active) return;
      if (!this.state.track) return;
      this.set({ playing: false, buffering: false, error: "Playback failed - skipping." });
      void this.next(true);
    });
  }

  /**
   * The crossfade window. Called from `timeupdate`, which fires about four
   * times a second - coarse for a clock but plenty to decide that the last
   * few seconds have started.
   *
   * Two windows, not one: the deck is loaded fifteen seconds out so the
   * bytes are local before the fader moves, and the handoff happens at the
   * configured crossfade length. Loading and fading are separate problems
   * and separating them is why the transition does not stutter.
   */
  private maybeCrossfade(): void {
    const audio = this.audio;
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;

    const remaining = audio.duration - audio.currentTime;
    const next = this.upcoming();

    if (next && !audioGraph.hasPreloaded && remaining <= PRELOAD_LEAD) {
      this.stageNext(next);
    }

    const seconds = this.state.config.crossfade;
    if (!seconds) return;
    if (this.crossfading) return;
    if (remaining > seconds) return;
    if (!next) return;

    this.crossfading = true;
    void this.runCrossfade(next, seconds);
  }

  /** Resolve and buffer the next stream into the idle deck, silently. */
  private staging = "";

  private stageNext(next: Track): void {
    const key = `${next.source}:${next.id}`;
    if (this.staging === key) return;
    this.staging = key;

    void window.mirage
      .stream(next)
      .then(async (reply) => {
        if ("unplayable" in reply) return;
        await audioGraph.preload(reply.url, reply.hls);
      })
      .catch(() => {
        this.staging = "";
      });
  }

  private async runCrossfade(next: Track, seconds: number): Promise<void> {
    try {
      if (!audioGraph.hasPreloaded) {
        const reply = await window.mirage.stream(next);
        if (!("unplayable" in reply)) await audioGraph.preload(reply.url, reply.hls);
      }
      const advanced = await audioGraph.crossfadeToNext(seconds);
      if (!advanced) return;

      this.set({
        track: next,
        index: this.state.queue.findIndex(
          (item) => item.id === next.id && item.source === next.source
        ),
        position: 0,
        duration: next.durationMs,
        playing: true,
        buffering: false,
        error: null,
        lyrics: null,
      });

      this.pushRecent(next);
      void this.refreshAccent(next);
      void this.loadLyrics(next);
      void this.hydrateArt([next], "full");
      this.prefetch(this.upcoming());
    } finally {
      this.crossfading = false;
    }
  }

  private async handleEnded(): Promise<void> {
    if (this.state.repeat === "one") {
      this.audio.currentTime = 0;
      try {
        await this.audio.play();
      } catch {
        /* the next user gesture will resume */
      }
      return;
    }
    await this.next(true);
  }

  /* ----------------------------------------------------------
     playback
     ---------------------------------------------------------- */

  async play(track: Track, queue?: Track[]): Promise<void> {
    const nextQueue = queue && queue.length ? queue : this.state.queue;
    const index = nextQueue.findIndex(
      (item) => item.id === track.id && item.source === track.source
    );

    this.set({
      queue: nextQueue,
      index: index >= 0 ? index : 0,
      track,
      position: 0,
      duration: track.durationMs,
      buffering: true,
      error: null,
      lyrics: null,
    });

    await this.load(track);
  }

  private async load(track: Track): Promise<void> {
    const token = ++this.loadToken;
    try {
      const reply = await window.mirage.stream(track);
      if (token !== this.loadToken) return;

      // A DRM-locked upload will never play on any retry, so it is skipped
      // rather than reported. A transport error still surfaces, because that
      // one the user can do something about.
      if ("unplayable" in reply) {
        this.set({ error: `${track.title} - ${reply.reason}` });
        if (this.state.queue.length > 1) await this.next(true);
        return;
      }

      await audioGraph.play(reply.url, this.state.config.crossfade, reply.hls);
      if (token !== this.loadToken) return;

      this.set({ playing: true, buffering: false, error: null });
      this.pushRecent(track);
      void this.refreshAccent(track);
      void this.loadLyrics(track);
      void this.hydrateArt([track], "full");
      this.prefetch(this.upcoming());
    } catch (err) {
      if (token !== this.loadToken) return;
      const message = err instanceof Error ? err.message : String(err);
      this.set({
        playing: false,
        buffering: false,
        error: `Could not play "${track.title}" - ${message}`,
      });
    }
  }

  async toggle(): Promise<void> {    const { track, playing } = this.state;

    if (!track) {
      const seed = this.state.recent[0] || this.state.results[0];
      if (seed) await this.play(seed, this.state.results);
      return;
    }

    if (playing) {
      this.audio.pause();
      this.set({ playing: false });
      return;
    }

    // the element lost its source (track ended, stream expired): reload
    if (!this.audio.src) {
      await this.load(track);
      return;
    }

    try {
      await this.audio.play();
      this.set({ playing: true });
    } catch {
      await this.load(track);
    }
  }

  async next(auto = false): Promise<void> {
    const { queue, index, repeat } = this.state;
    if (!queue.length) return;

    if (this.state.shuffle && queue.length > 1) {
      let pick = index;
      for (let attempt = 0; attempt < 8 && pick === index; attempt += 1) {
        pick = Math.floor(Math.random() * queue.length);
      }
      await this.play(queue[pick], queue);
      return;
    }

    const last = index >= queue.length - 1;
    if (last && auto && repeat === "off") {
      this.audio.pause();
      this.set({ playing: false, position: 0 });
      return;
    }

    const target = last ? 0 : index + 1;
    await this.play(queue[target], queue);
  }

  async prev(): Promise<void> {
    // standard behaviour: a few seconds in, "previous" restarts the track
    if (this.audio.currentTime > 3) {
      this.seek(0);
      return;
    }
    const { queue, index } = this.state;
    if (!queue.length) return;
    const target = index <= 0 ? queue.length - 1 : index - 1;
    await this.play(queue[target], queue);
  }

  /**
   * Add to the end of the queue without interrupting. The DJ uses this to
   * honour "queue this up" while a track is playing, and the queue panel
   * uses it for the same reason.
   */
  append(tracks: Track[]): void {
    if (!tracks.length) return;
    const queue = [...this.state.queue, ...tracks];
    if (!this.state.track) {
      void this.play(tracks[0], queue);
      return;
    }
    this.set({ queue });
  }

  /** play an explicit list from a chosen position - search results, an album */
  async playAt(tracks: Track[], index: number): Promise<void> {
    const track = tracks[index];
    if (!track) return;
    await this.play(track, tracks);
  }

  seek(ms: number): void {
    const duration = Number.isFinite(this.audio.duration)
      ? this.audio.duration * 1000
      : this.state.duration;
    const target = clamp(ms, 0, Math.max(0, duration));
    if (Number.isFinite(this.audio.duration)) {
      this.audio.currentTime = target / 1000;
    }
    this.set({ position: target });
  }

  nudge(seconds: number): void {
    this.seek(this.state.position + seconds * 1000);
  }

  setVolume(value: number): void {
    const volume = clamp(value, 0, 1);
    audioGraph.setVolume(volume);
    audioGraph.setMuted(false);
    this.set({ config: { ...this.state.config, volume, muted: false } });
    this.persistConfig();
  }

  toggleMute(): void {
    const muted = !this.state.config.muted;
    audioGraph.setMuted(muted);
    this.set({ config: { ...this.state.config, muted } });
    this.persistConfig();
  }

  setCrossfade(seconds: number): void {
    const crossfade = clamp(Math.round(seconds), 0, 12);
    this.set({ config: { ...this.state.config, crossfade } });
    this.persistConfig();
  }

  setNormalize(enabled: boolean): void {
    audioGraph.setNormalize(enabled);
    this.set({ config: { ...this.state.config, normalize: enabled } });
    this.persistConfig();
  }

  setEqBand(index: number, gainDb: number): void {
    const eq = [...this.state.config.eq];
    eq[index] = clamp(Math.round(gainDb), -12, 12);
    audioGraph.setEq(eq);
    this.set({ config: { ...this.state.config, eq } });
    this.persistConfig();
  }

  resetEq(): void {
    const eq = new Array(10).fill(0);
    audioGraph.setEq(eq);
    this.set({ config: { ...this.state.config, eq } });
    this.persistConfig();
  }

  async setOutputDevice(deviceId: string): Promise<boolean> {
    const ok = await audioGraph.setOutputDevice(deviceId);
    if (ok) {
      this.set({ config: { ...this.state.config, outputDevice: deviceId } });
      this.persistConfig();
    }
    return ok;
  }

  toggleShuffle(): void {
    this.set({ shuffle: !this.state.shuffle });
  }

  cycleRepeat(): void {
    const order: Repeat[] = ["off", "all", "one"];
    const nextIndex = (order.indexOf(this.state.repeat) + 1) % order.length;
    this.set({ repeat: order[nextIndex] });
  }

  /* ----------------------------------------------------------
     search
     ---------------------------------------------------------- */

  setQuery(query: string): void {
    this.set({ query });
  }

  setSource(source: SourceId): void {
    if (source === this.state.source) return;
    this.set({ source, results: [], searchError: null });
    if (this.state.query.trim()) void this.search(this.state.query);
  }

  async search(query: string): Promise<void> {
    const trimmed = query.trim();
    this.set({ query, searchError: null });

    if (!trimmed) {
      this.set({ results: [], searching: false, searchError: null });
      return;
    }

    this.set({ searching: true });
    const source = this.state.source;
    try {
      const results = await window.mirage.search(trimmed, 30, source);
      // a slower earlier query must not overwrite a newer one
      if (this.state.query.trim() !== trimmed || this.state.source !== source) return;
      this.set({ results, searching: false, searchError: null });
      void this.hydrateArt(results);
    } catch (err) {
      if (this.state.query.trim() !== trimmed || this.state.source !== source) return;
      const message = err instanceof Error ? err.message : String(err);
      this.set({ searching: false, searchError: message, results: [] });
    }
  }

  /* ----------------------------------------------------------
     artwork
     ---------------------------------------------------------- */

  /** keys already asked for, so a miss is asked once and never again */
  private artAsked = new Set<string>();

  private async hydrateArt(
    tracks: Track[],
    size: "thumb" | "grid" | "full" = "grid"
  ): Promise<void> {
    const pending = tracks.filter((track) => {
      if (track.source === "local") return false;
      if (size === "full" ? track.artFull : track.artHi) return false;
      const key = `${track.source}:${track.id}:${size}`;
      if (this.artAsked.has(key)) return false;
      this.artAsked.add(key);
      return true;
    });
    if (!pending.length) return;

    const map = await window.mirage
      .artworkBatch(pending.slice(0, 24), size)
      .catch(() => ({} as Record<string, string>));

    if (!Object.keys(map).length) return;
    this.applyArt(map, size);
  }

  /**
   * The resolver answers with a square catalogue cover. Patching every list
   * that holds the track means the thumbnail in the queue and the artwork on
   * the full-screen view are the same image, not two crops of the same video.
   */
  private applyArt(map: Record<string, string>, size: "thumb" | "grid" | "full"): void {
    const patch = (track: Track): Track => {
      const url = map[`${track.source}:${track.id}`];
      if (!url) return track;
      if (size === "full") {
        return track.artFull === url ? track : { ...track, artFull: url };
      }
      return track.artHi === url ? track : { ...track, artHi: url };
    };

    this.set({
      results: this.state.results.map(patch),
      recent: this.state.recent.map(patch),
      liked: this.state.liked.map(patch),
      queue: this.state.queue.map(patch),
      track: this.state.track ? patch(this.state.track) : null,
    });

    writeJson(RECENT_KEY, this.state.recent);
    writeJson(LIKED_KEY, this.state.liked);
  }

  /* ----------------------------------------------------------
     prefetch
     ---------------------------------------------------------- */

  /**
   * Resolving a yt-dlp stream is the slowest thing the app does and it is
   * almost always predictable: the next track in the queue. Warming it while
   * the current one plays is the difference between a skip that is instant
   * and a skip that spins.
   */
  private prefetched = new Set<string>();

  prefetch(track: Track | null): void {
    if (!track || track.source === "local") return;
    const key = `${track.source}:${track.id}`;
    if (this.prefetched.has(key)) return;
    this.prefetched.add(key);
    void window.mirage.prefetch(track).catch(() => {
      this.prefetched.delete(key);
    });
  }

  /** the track a skip would land on, or null when the queue would stop */
  private upcoming(): Track | null {
    const { queue, index, repeat, shuffle } = this.state;
    if (!queue.length || index < 0) return null;
    if (shuffle) return null;
    const last = index >= queue.length - 1;
    if (last && repeat === "off") return null;
    return queue[last ? 0 : index + 1] || null;
  }

  /* ----------------------------------------------------------
     sources
     ---------------------------------------------------------- */

  async refreshSources(): Promise<void> {
    try {
      const sources = await window.mirage.sources();
      this.set({ sources });
    } catch {
      this.set({ sources: [] });
    }
  }

  async pickLocalFolder(): Promise<void> {
    this.set({ local: { ...this.state.local, scanning: true } });
    try {
      const local = await window.mirage.pickLocalFolder();
      this.set({ local });
      if (local.tracks > 0) {
        this.set({ source: "local", results: [], query: "" });
        void this.refreshSources();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.set({ local: { ...this.state.local, scanning: false }, error: message });
    }
  }

  async clearLocalLibrary(): Promise<void> {
    const local = await window.mirage.clearLocalLibrary();
    this.set({ local, results: [], queue: [], track: null, index: -1 });
    void this.refreshSources();
  }

  /* ----------------------------------------------------------
     lyrics
     ---------------------------------------------------------- */

  private async loadLyrics(track: Track): Promise<void> {
    this.set({ lyricsLoading: true });
    try {
      const result = await window.mirage.lyrics(
        track.title,
        track.artists[0] || "",
        track.durationMs
      );
      if (!sameTrack(this.state.track, track)) return;
      this.set({ lyrics: result, lyricsLoading: false });
    } catch {
      if (!sameTrack(this.state.track, track)) return;
      this.set({ lyrics: null, lyricsLoading: false });
    }
  }

  /* ----------------------------------------------------------
     accent
     ---------------------------------------------------------- */

  private async refreshAccent(track: Track): Promise<void> {
    const token = ++this.accentToken;
    const seed = `${track.title}::${track.artists[0] || ""}`;

    if (!this.state.config.accentFromArt) {
      this.set({ accent: fallbackAccent(seed) });
      return;
    }

    const accent = await extractAccent(
      track.artFull || track.artHi || track.artUrl,
      seed
    );
    if (token !== this.accentToken) return;
    this.set({ accent });
  }

  /* ----------------------------------------------------------
     library
     ---------------------------------------------------------- */

  private pushRecent(track: Track): void {
    const recent = [
      track,
      ...this.state.recent.filter(
        (item) => !(item.id === track.id && item.source === track.source)
      ),
    ].slice(0, MAX_RECENT);
    this.set({ recent });
    writeJson(RECENT_KEY, recent);
  }

  isLiked(track: Track | null): boolean {
    if (!track) return false;
    return this.state.liked.some(
      (item) => item.id === track.id && item.source === track.source
    );
  }

  toggleLike(track: Track): void {
    const exists = this.state.liked.some(
      (item) => item.id === track.id && item.source === track.source
    );
    const liked = exists
      ? this.state.liked.filter(
          (item) => !(item.id === track.id && item.source === track.source)
        )
      : [track, ...this.state.liked];
    this.set({ liked });
    writeJson(LIKED_KEY, liked);
  }

  clearHistory(): void {
    this.set({ recent: [], liked: [] });
    writeJson(RECENT_KEY, []);
    writeJson(LIKED_KEY, []);
  }

  /* ----------------------------------------------------------
     ui
     ---------------------------------------------------------- */

  setView(view: ViewId): void {
    this.set({ view });
  }

  setConfig(patch: Partial<Config>): void {
    const config = { ...this.state.config, ...patch };
    this.set({ config });
    if (patch.volume !== undefined) audioGraph.setVolume(config.muted ? 0 : config.volume);
    if (patch.muted !== undefined) audioGraph.setMuted(config.muted);
    if (patch.normalize !== undefined) audioGraph.setNormalize(config.normalize);
    if (patch.eq !== undefined) audioGraph.setEq(config.eq);
    this.persistConfig();
    if (patch.accentFromArt !== undefined && this.state.track) {
      void this.refreshAccent(this.state.track);
    }
  }

  private persistConfig(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      writeJson(CONFIG_KEY, this.state.config);
      this.saveTimer = null;
    }, 250);
  }

  setNowPlaying(open: boolean): void {
    this.set({ nowPlayingOpen: open });
  }

  setPalette(open: boolean): void {
    this.set({ paletteOpen: open });
  }

  clearError(): void {
    this.set({ error: null });
  }

  private async loadEngineInfo(): Promise<void> {
    try {
      const info = await window.mirage.engineInfo();
      this.set({ engine: info.version });
    } catch {
      this.set({ engine: "unavailable" });
    }
  }
}

export const engine = new MirageEngine();
