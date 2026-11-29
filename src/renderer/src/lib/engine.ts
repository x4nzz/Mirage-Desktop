import type {
  ArtistProfile,
  LocalLibraryState,
  LyricsResult,
  SourceId,
  SourceInfo,
  Track,
} from "../../../shared/types";
import { extractAccent, fallbackAccent, type Accent } from "./accent";
import { profileById } from "./eq";
import { clamp } from "./format";

export type ViewId = "home" | "search" | "library" | "artist" | "playlist" | "settings";

/**
 * A message a person can read.
 *
 * An ipcRenderer.invoke rejection arrives as
 * `Error invoking remote method 'yt:playlist': Error: <what actually happened>`,
 * and that wrapper was landing in the UI verbatim. Only the last link of the
 * chain is the sentence the main process wrote.
 */
function describe(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const tail = raw.split(/Error:\s*/).filter(Boolean).pop();
  const message = (tail || raw).trim();
  return message || "Could not read this playlist.";
}

export type LibraryTab = "saved" | "history" | "playlists" | "following";
export type LibraryAccount = "spotify" | "youtube" | "soundcloud";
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
  normalize: NormalizeMode;
  /** 10 band gains in dB, matching lib/audio.ts EQ_BANDS */
  eq: number[];
  /** output device id; empty means the system default */
  outputDevice: string;
  /** queue panel visible */
  panel: boolean;
  /** id from lib/themes.ts */
  theme: string;
  /**
   * Keep playing past the end of the queue.
   *
   * When the last track finishes, the provider's own Up Next feed is pulled
   * in and appended. Off means the queue stops where it was built, which is
   * what a user who queued an album wants.
   */
  autoplay: boolean;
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

  /**
   * Tracks that will never play, keyed `source:id`, with the reason.
   *
   * This is deliberately state and not a toast. A Spotify exclusive that only
   * exists as a karaoke upload has to stay visibly unavailable in the row it
   * came from, for as long as it is in the queue, or the queue keeps offering
   * it and the user keeps clicking it.
   */
  unavailable: Record<string, string>;
  /** a radio fetch is in flight at the end of the queue */
  radioLoading: boolean;

  /* artist page */
  artistName: string;
  artistProfile: ArtistProfile | null;
  artistTracks: Track[];
  artistLoading: boolean;

  /* playlist page */
  playlist: PlaylistHeader | null;
  playlistTracks: Track[];
  playlistLoading: boolean;
  playlistError: string | null;

  /* library: which tab and which account were on screen, so coming back from
     a playlist lands where you left instead of on the default tab */
  libraryTab: LibraryTab;
  libraryAccount: LibraryAccount;
}

/** What a playlist page needs to draw its hero before the tracks land. */
export interface PlaylistHeader {
  /** the source that owns it, so the page knows how to refresh itself */
  source: "youtube" | "soundcloud" | "spotify" | "local";
  id: string;
  title: string;
  art: string | null;
  count: number;
}

const CONFIG_KEY = "mirage:config:v1";
const RECENT_KEY = "mirage:recent:v1";
const LIKED_KEY = "mirage:liked:v1";
const SESSION_KEY = "mirage:session:v1";
const MAX_RECENT = 24;

/**
 * The queue survives a quit.
 *
 * A player that forgets what you were listening to is a player you stop
 * leaving open. The session is the queue, the cursor and the playhead, written
 * on every structural change and flushed on the way out. It is restored
 * paused: launching an app should not start audio in a room that may be full
 * of people.
 */
interface SavedSession {
  queue: Track[];
  index: number;
  position: number;
  source: SourceId;
  shuffle: boolean;
  repeat: Repeat;
  at: number;
}

/** A week-old queue is not a session any more, it is a leftover. */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Track identity everywhere: `(source, id)`.
 *
 * A YouTube video id and a SoundCloud numeric id are different namespaces, and
 * a Spotify id is a third. Keying on `id` alone collides across providers.
 */
function trackKey(track: Pick<Track, "source" | "id">): string {
  return `${track.source}:${track.id}`;
}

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
  normalize: "gentle",
  eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  outputDevice: "",
  panel: false,
  theme: "mirage",
  autoplay: true,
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

import { audioGraph, type NormalizeMode } from "./audio";

class MirageEngine {
  private state: MirageState;
  private listeners = new Set<() => void>();
  private loadToken = 0;
  private accentToken = 0;
  private saveTimer: number | null = null;
  private sessionTimer: number | null = null;
  private crossfading = false;
  /** where to seek once the restored track's stream is ready, in ms */
  private resumeAt = 0;
  /** tracks that have already spent their one fresh re-resolve */
  private recovered = new Set<string>();

  /** The deck that is currently audible. Both decks share the graph. */
  private get audio(): HTMLAudioElement {
    return audioGraph.active;
  }

  constructor() {
    const config = { ...DEFAULT_CONFIG, ...readJson<Partial<Config>>(CONFIG_KEY, {}) };
    // configs written before loudness gained a strength stored a boolean
    const legacyNormalize = config.normalize as unknown;
    if (typeof legacyNormalize === "boolean") {
      config.normalize = legacyNormalize ? "gentle" : "off";
    }
    const recent = readJson<Track[]>(RECENT_KEY, []).slice(0, MAX_RECENT);
    const liked = readJson<Track[]>(LIKED_KEY, []);

    // A saved session is only usable if every entry still looks like a track;
    // a hand-edited profile or a half-written file must not poison the queue.
    const saved = readJson<SavedSession | null>(SESSION_KEY, null);
    const usable =
      saved &&
      Array.isArray(saved.queue) &&
      saved.queue.length > 0 &&
      saved.queue.length <= 500 &&
      Date.now() - Number(saved.at || 0) < SESSION_TTL_MS &&
      saved.queue.every(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.source === "string" &&
          Array.isArray(item.artists)
      );

    const queue = usable ? saved!.queue : [];
    const index = usable
      ? Math.min(Math.max(0, Math.floor(saved!.index)), queue.length - 1)
      : -1;
    const restored = index >= 0 ? queue[index] : null;

    if (usable && saved!.position > 0) this.resumeAt = Math.floor(saved!.position);

    this.state = {
      view: "home",
      config,
      queue,
      index,
      track: restored,
      playing: false,
      buffering: false,
      position: this.resumeAt,
      duration: restored ? restored.durationMs : 0,
      shuffle: usable ? Boolean(saved!.shuffle) : false,
      repeat: usable ? saved!.repeat ?? "off" : "off",
      accent: fallbackAccent("mirage"),
      recent,
      liked,
      query: "",
      source: usable ? saved!.source ?? "ytmusic" : "ytmusic",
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
      unavailable: {},
      radioLoading: false,
      artistName: "",
      artistProfile: null,
      artistTracks: [],
      artistLoading: false,
      playlist: null,
      playlistTracks: [],
      playlistLoading: false,
      playlistError: null,
      libraryTab: "saved",
      libraryAccount: "spotify",
    };

    this.audio.preload = "auto";
    audioGraph.setVolume(config.muted ? 0 : config.volume);
    audioGraph.setNormalize(config.normalize);
    audioGraph.setEq(config.eq);
    this.bindAudio();
    this.bindSessionFlush();
    this.watchOutputDevice();
    void this.restoreOutputDevice();
    void this.loadEngineInfo();
    void this.refreshSources();

    // Restored history carries whatever art the track had when it was played.
    // A track saved before the resolver had a cover for it - or before the
    // title cleaner could find one - keeps that hole forever otherwise, so the
    // first idle moment is spent filling the two lists that survive a restart.
    void this.hydrateArt([...this.state.recent, ...this.state.liked].slice(0, 24), "thumb");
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
    const before = this.state;
    this.state = { ...before, ...patch };

    // Anything structural is a session change. Position is deliberately not
    // in this list: it moves four times a second, and the flush on pause and
    // on quit is what keeps it current without a write per tick.
    if (
      before.queue !== this.state.queue ||
      before.index !== this.state.index ||
      before.track !== this.state.track ||
      before.shuffle !== this.state.shuffle ||
      before.repeat !== this.state.repeat ||
      before.source !== this.state.source
    ) {
      this.persistSession();
    } else if (before.playing && !this.state.playing) {
      this.flushSession();
    }

    for (const listener of this.listeners) listener();
  }

  /* ----------------------------------------------------------
     session
     ---------------------------------------------------------- */

  private sessionSnapshot(): SavedSession {
    return {
      queue: this.state.queue,
      index: this.state.index,
      position: Math.round(this.running ? this.clock() : this.state.position),
      source: this.state.source,
      shuffle: this.state.shuffle,
      repeat: this.state.repeat,
      at: Date.now(),
    };
  }

  private persistSession(): void {
    if (this.sessionTimer !== null) window.clearTimeout(this.sessionTimer);
    this.sessionTimer = window.setTimeout(() => {
      this.sessionTimer = null;
      writeJson(SESSION_KEY, this.sessionSnapshot());
    }, 400);
  }

  private flushSession(): void {
    if (this.sessionTimer !== null) {
      window.clearTimeout(this.sessionTimer);
      this.sessionTimer = null;
    }
    writeJson(SESSION_KEY, this.sessionSnapshot());
  }

  /**
   * A window close does not run React cleanup, and a backgrounded app can be
   * killed without warning, so both get a synchronous flush. `localStorage` is
   * synchronous by design, which is the one place that is an advantage.
   */
  private bindSessionFlush(): void {
    window.addEventListener("beforeunload", () => this.flushSession());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.flushSession();
    });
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
      // A deck whose clock is moving with data in hand is not buffering,
      // whatever the last `waiting` said. Without this a single stall leaves
      // the play button spinning for the rest of the track.
      if (this.state.buffering && !audio.paused && audio.readyState >= 3) {
        this.set({ buffering: false });
      }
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
      if (audio !== audioGraph.active) return;
      const track = this.state.track;
      if (!track) return;

      // A CDN URL can die before its stated expiry - a signature check that
      // starts failing, a regional edge going away. The cache cannot know, so
      // the first error on a track buys exactly one fresh resolve, resumed at
      // the playhead. A second error is a real failure and the queue moves on.
      const key = trackKey(track);
      if (!this.recovered.has(key)) {
        this.recovered.add(key);
        const at = Math.round(this.state.position);
        this.set({ buffering: true, error: null });
        void this.load(track, true, at);
        return;
      }

      this.set({
        playing: false,
        buffering: false,
        error: `Could not play "${track.title}". Skipping.`,
      });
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
    const key = trackKey(next);
    if (this.staging === key) return;
    this.staging = key;

    void window.mirage
      .stream(next)
      .then(async (reply) => {
        if (this.staging !== key) return;
        // Release the guard once the bytes are in the idle deck: it exists to
        // stop a second request for the same track while the first is in
        // flight, not to remember what was staged. Left set, a repeat-one
        // queue could never stage the same track twice.
        this.staging = "";
        if ("unplayable" in reply) {
          // learned early, which is the point of preloading: the queue can
          // skip a dead track without the user ever hearing a gap
          this.markUnavailable(next, reply.reason);
          return;
        }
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
        if ("unplayable" in reply) {
          this.markUnavailable(next, reply.reason);
          return;
        }
        await audioGraph.preload(reply.url, reply.hls);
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

    // an explicit play is a new intent; a restored position is not
    this.resumeAt = 0;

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

  private async load(track: Track, fresh = false, at = 0): Promise<void> {
    const token = ++this.loadToken;
    if (at > 0) this.resumeAt = Math.floor(at);
    try {
      const reply = await window.mirage.stream(track, fresh);
      if (token !== this.loadToken) return;

      // A track that resolved to nothing is deterministic, not transient. It
      // is recorded once and skipped by the queue from then on, so a Spotify
      // exclusive cannot cost a resolve every lap.
      if ("unplayable" in reply) {
        this.markUnavailable(track, reply.reason);
        this.set({ buffering: false, playing: false });
        await this.advancePast(track);
        return;
      }

      await audioGraph.play(reply.url, this.state.config.crossfade, reply.hls);
      if (token !== this.loadToken) return;

      // A restored queue resumes where it stopped, but only once the new
      // stream is actually attached - a seek on a detached element is dropped
      // silently, which is how players "forget" the position on relaunch.
      if (this.resumeAt > 0) {
        const target = this.resumeAt;
        this.resumeAt = 0;
        const audio = audioGraph.active;
        if (audio && target < track.durationMs - 3000) {
          try {
            audio.currentTime = target / 1000;
            this.set({ position: target });
          } catch {
            // the deck refuses a seek before metadata; the playhead starts at 0
          }
        }
      }

      this.set({ playing: true, buffering: false, error: null });

      // The deck knows the real length even when the adapter did not: a local
      // WAV carries no tag the scanner reads, so `durationMs` arrives as 0 and
      // the scrubber clamps the clock to zero while the file plays.
      const deck = audioGraph.active;
      if (deck && Number.isFinite(deck.duration) && deck.duration > 0) {
        this.set({ duration: deck.duration * 1000 });
      }
      this.pushRecent(track);
      void this.refreshAccent(track);
      void this.loadLyrics(track);
      void this.hydrateArt([track], "full");
      this.prefetch(this.upcoming());
    } catch (err) {
      if (token !== this.loadToken) return;

      const key = trackKey(track);
      const detail = err instanceof Error ? err.message : String(err);

      // A URL that dies before the element ever attaches never reaches the
      // deck's error listener, so the one-shot fresh resolve has to exist here
      // too - otherwise a stale signature is a toast instead of a retry.
      if (!this.recovered.has(key)) {
        this.recovered.add(key);
        console.warn(`[play] ${key} failed (${detail.slice(0, 120)}), resolving fresh`);
        this.set({ buffering: true, error: null });
        void this.load(track, true, Math.round(this.state.position));
        return;
      }

      this.set({
        playing: false,
        buffering: false,
        error: `Could not play "${track.title}" - ${detail}`,
      });
    }
  }

  /** Record that a track will never play, and say why. */
  private markUnavailable(track: Track, reason: string): void {
    const key = trackKey(track);
    if (this.state.unavailable[key] === reason) return;
    this.set({ unavailable: { ...this.state.unavailable, [key]: reason } });
  }

  isUnavailable(track: Track | null | undefined): boolean {
    if (!track) return false;
    return Boolean(this.state.unavailable[trackKey(track)]);
  }

  /** The live playhead in ms, read straight off the active deck. */
  clock(): number {
    // While a new stream is attaching, the deck still holds the previous
    // track's playhead. Reading it then paints the old time under the new
    // title - a 4:14 song showing 2:26 and a play button for a second and a
    // half. The store's position is authoritative during a load.
    if (this.state.buffering) return this.state.position;
    const audio = audioGraph.active;
    if (!audio || audio.readyState === 0) return this.state.position;
    return audio.currentTime * 1000;
  }

  /** True while audio is actually advancing, so a clock can idle. */
  get running(): boolean {
    const audio = audioGraph.active;
    return Boolean(audio) && !audio.paused && !audio.ended;
  }

  /** The reason a track will never play, or null. */
  unavailableReason(track: Track | null | undefined): string | null {
    if (!track) return null;
    return this.state.unavailable[trackKey(track)] ?? null;
  }

  /**
   * Move on after a track turned out to be unplayable.
   *
   * Bounded, because a queue where every entry is unavailable must stop with a
   * message rather than spin through itself forever.
   */
  private async advancePast(track: Track): Promise<void> {
    const { queue, index } = this.state;
    for (let step = 1; step <= queue.length; step += 1) {
      const next = queue[(index + step) % queue.length];
      if (!next || next.id === track.id) continue;
      if (this.isUnavailable(next)) continue;
      await this.play(next, queue);
      return;
    }
    this.set({
      playing: false,
      buffering: false,
      error: "Nothing in this queue can play.",
    });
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
      // shuffle must not land on a track the resolver already gave up on
      const playable = queue.filter((track) => !this.isUnavailable(track));
      if (!playable.length) {
        this.set({ playing: false, error: "Nothing in this queue can play." });
        return;
      }
      let pick = this.state.track ?? queue[index];
      for (let attempt = 0; attempt < 8 && pick === this.state.track; attempt += 1) {
        pick = playable[Math.floor(Math.random() * playable.length)];
      }
      await this.play(pick, queue);
      return;
    }

    // walk forward to the next entry that is not known-unavailable
    for (let offset = 1; offset <= queue.length; offset += 1) {
      const position = (index + offset) % queue.length;
      const candidate = queue[position];
      if (!candidate || this.isUnavailable(candidate)) continue;

      const atEnd = position <= index;
      if (atEnd && auto && repeat === "off") {
        await this.continueWithRadio();
        return;
      }

      await this.play(candidate, queue);
      return;
    }

    this.set({ playing: false, error: "Nothing in this queue can play." });
  }

  /* ----------------------------------------------------------
     radio
     ----------------------------------------------------------
     A queue that ends is the most common way a music player feels dead: the
     last track finishes, silence, and the user has to go find something. So
     the end of the queue pulls the provider's own Up Next list and keeps
     going. `autoplay` turns it off for people who queued an album.
     ---------------------------------------------------------- */

  private radioBusy = false;

  private async continueWithRadio(): Promise<void> {
    if (!this.state.config.autoplay) {
      this.audio.pause();
      this.set({ playing: false, position: 0 });
      return;
    }
    if (this.radioBusy) return;

    const seed = this.state.track ?? this.state.queue[this.state.index];
    if (!seed) return;

    this.radioBusy = true;
    this.set({ radioLoading: true });
    try {
      const exclude = this.state.queue.map((track) => trackKey(track));
      const picked = await window.mirage.radio(seed, exclude);
      if (!picked.length) {
        this.audio.pause();
        this.set({ playing: false, position: 0 });
        return;
      }

      const queue = [...this.state.queue, ...picked];
      this.set({ queue, radioLoading: false });
      await this.play(picked[0], queue);
    } catch {
      this.audio.pause();
      this.set({ playing: false, radioLoading: false });
    } finally {
      this.radioBusy = false;
    }
  }

  /** Pull radio in by hand - the "keep it going" action on the queue panel. */
  async extendWithRadio(): Promise<void> {
    const seed = this.state.track ?? this.state.queue[this.state.index];
    if (!seed || this.radioBusy) return;

    this.radioBusy = true;
    this.set({ radioLoading: true });
    try {
      const exclude = this.state.queue.map((track) => trackKey(track));
      const picked = await window.mirage.radio(seed, exclude);
      if (picked.length) this.set({ queue: [...this.state.queue, ...picked] });
    } catch {
      // a failed radio is not worth a toast; the queue simply did not grow
    } finally {
      this.radioBusy = false;
      this.set({ radioLoading: false });
    }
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

  /**
   * Insert a track directly after the current one.
   *
   * The entry is moved rather than duplicated, so "play next" on something
   * already sitting at the bottom of the queue does not leave two copies of
   * it behind.
   */
  playNext(track: Track): void {
    const { queue, track: current } = this.state;
    if (!current) {
      void this.play(track, [track]);
      return;
    }

    const rest = queue.filter(
      (item) => !(item.id === track.id && item.source === track.source)
    );
    const at = rest.findIndex(
      (item) => item.id === current.id && item.source === current.source
    );
    const next = [...rest];
    next.splice(at >= 0 ? at + 1 : next.length, 0, track);

    this.set({
      queue: next,
      index: next.findIndex(
        (item) => item.id === current.id && item.source === current.source
      ),
    });
  }

  /** Reorder the queue by drag. The cursor follows the playing track. */
  moveInQueue(from: number, to: number): void {
    const { queue, track } = this.state;
    if (from === to) return;
    if (from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;

    const next = [...queue];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);

    this.set({
      queue: next,
      index: track
        ? next.findIndex((entry) => entry.id === track.id && entry.source === track.source)
        : this.state.index,
    });
  }

  /** Drop one entry from the queue. Removing what is playing advances. */
  removeFromQueue(at: number): void {
    const { queue, track, index } = this.state;
    if (at < 0 || at >= queue.length) return;

    const item = queue[at];
    const removingCurrent = Boolean(
      track && item.id === track.id && item.source === track.source
    );
    const next = queue.filter((_, position) => position !== at);

    if (removingCurrent) {
      this.set({ queue: next, index: Math.min(index, next.length - 1) });
      if (next.length) void this.play(next[Math.min(index, next.length - 1)], next);
      else {
        this.audio.pause();
        this.set({ track: null, playing: false, position: 0, duration: 0 });
      }
      return;
    }

    this.set({
      queue: next,
      index: track
        ? next.findIndex((entry) => entry.id === track.id && entry.source === track.source)
        : -1,
    });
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

  setNormalize(mode: NormalizeMode): void {
    audioGraph.setNormalize(mode);
    this.set({ config: { ...this.state.config, normalize: mode } });
    this.persistConfig();
  }

  setAutoplay(enabled: boolean): void {
    this.set({ config: { ...this.state.config, autoplay: enabled } });
    this.persistConfig();
  }

  /**
   * Apply a named curve. The bank is a workshop; a profile is a starting
   * position, and touching any slider afterwards simply makes it custom.
   */
  setEqProfile(id: string): void {
    const profile = profileById(id);
    if (!profile) return;
    const eq = [...profile.gains];
    audioGraph.setEq(eq);
    this.set({ config: { ...this.state.config, eq } });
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

  /**
   * Re-open the saved output on launch, and survive the DAC being gone.
   *
   * `setSinkId` rejects when the device id no longer exists, which is the
   * normal case for a headphone amp that was unplugged between sessions. The
   * fallback is the system default rather than silence, and the reason is
   * stated once so the change is not a mystery.
   */
  private async restoreOutputDevice(): Promise<void> {
    const wanted = this.state.config.outputDevice;
    if (!wanted) return;

    if (await audioGraph.setOutputDevice(wanted)) return;

    await audioGraph.setOutputDevice("");
    this.set({
      config: { ...this.state.config, outputDevice: "" },
      error: "Saved output device is gone. Playing through the system default.",
    });
    this.persistConfig();
  }

  /** Watch for a device disappearing while the app is open. */
  private watchOutputDevice(): void {
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;

    media.addEventListener("devicechange", () => {
      const wanted = this.state.config.outputDevice;
      if (!wanted) return;
      void media
        .enumerateDevices()
        .then((list) => {
          const exists = list.some(
            (device) => device.kind === "audiooutput" && device.deviceId === wanted
          );
          if (exists) return;
          void audioGraph.setOutputDevice("").then(() => {
            this.set({
              config: { ...this.state.config, outputDevice: "" },
              error: "Output device disconnected. Switched to the system default.",
            });
            this.persistConfig();
          });
        })
        .catch(() => undefined);
    });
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

    // skip past anything the resolver has already given up on, so the preload
    // is spent on a track that will actually play
    for (let offset = 1; offset < queue.length; offset += 1) {
      const position = index + offset;
      const wraps = position >= queue.length;
      if (wraps && repeat === "off") return null;

      const candidate = queue[position % queue.length];
      if (candidate && !this.isUnavailable(candidate)) return candidate;
    }
    return null;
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

  /**
   * Index files or folders dropped on the window.
   *
   * The library is re-read from the main process afterwards rather than
   * patched locally: the drop merges into whatever was already indexed, and
   * guessing at the merged list in the renderer is how the two drift apart.
   */
  async importDropped(files: File[]): Promise<void> {
    if (!files.length) return;
    this.set({ local: { ...this.state.local, scanning: true } });
    try {
      const local = await window.mirage.importLocalFiles(files);
      this.set({ local, source: "local", query: "" });
      void this.refreshSources();
      void this.refreshLocalTracks();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.set({ local: { ...this.state.local, scanning: false }, error: message });
    }
  }

  /** Pull the indexed local tracks into `results` so a drop is immediately playable. */
  private async refreshLocalTracks(): Promise<void> {
    try {
      const tracks = await window.mirage.search("", 500, "local");
      if (tracks.length) this.set({ results: tracks, view: "search" });
    } catch {
      // an empty query on a provider that needs one simply yields nothing
    }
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

  setLibraryTab(tab: LibraryTab): void {
    this.set({ libraryTab: tab });
  }

  setLibraryAccount(account: LibraryAccount): void {
    this.set({ libraryAccount: account });
  }

  /* ----------------------------------------------------------
     artist
     ----------------------------------------------------------
     An artist page is two requests: a portrait plus discography, and the
     artist's tracks from whichever provider is selected. They are fired in
     parallel and each lands on its own, because the portrait is a 5 ms CDN
     hit and the tracks are a search.
     ---------------------------------------------------------- */

  private artistToken = 0;

  async openArtist(name: string): Promise<void> {
    const clean = name.trim();
    if (!clean) return;

    const token = ++this.artistToken;
    this.set({
      view: "artist",
      artistName: clean,
      artistProfile: null,
      artistTracks: [],
      artistLoading: true,
      query: clean,
    });

    void window.mirage
      .artist(clean)
      .then((profile) => {
        if (token !== this.artistToken) return;
        this.set({ artistProfile: profile });
      })
      .catch(() => {
        if (token !== this.artistToken) return;
        this.set({ artistProfile: { name: clean, photo: null, albums: [], fans: 0 } });
      });

    try {
      const source = this.state.source === "local" ? "ytmusic" : this.state.source;
      const tracks = await window.mirage.search(clean, 40, source);
      if (token !== this.artistToken) return;

      // keep the ones where the artist is actually credited; a search for
      // "Flume" otherwise returns a dozen songs that merely mention him
      const wanted = clean.toLowerCase();
      const credited = tracks.filter((track) =>
        track.artists.some((artist) => artist.toLowerCase().includes(wanted))
      );

      this.set({
        artistTracks: credited.length >= 3 ? credited : tracks,
        artistLoading: false,
      });
      void this.hydrateArt(credited.length >= 3 ? credited : tracks, "grid");
    } catch {
      if (token !== this.artistToken) return;
      this.set({ artistLoading: false });
    }
  }

  /** Re-read the artist page against a different provider. */
  async refreshArtist(): Promise<void> {
    if (this.state.artistName) await this.openArtist(this.state.artistName);
  }

  private playlistToken = 0;

  /**
   * A playlist is a page, not a play button.
   *
   * Clicking a playlist in Library used to fetch its tracks and start the
   * first one - which is a different action from the one the row implies, and
   * it hid every failure behind a button that simply stopped spinning. The
   * page opens immediately on what Library already knows (title, cover, count)
   * and fills in, and a fetch that fails says so where the tracks would be.
   */
  async openPlaylist(header: PlaylistHeader): Promise<void> {
    const token = ++this.playlistToken;
    this.set({
      view: "playlist",
      playlist: header,
      playlistTracks: [],
      playlistLoading: true,
      playlistError: null,
    });

    try {
      const tracks = await this.fetchPlaylist(header);
      if (token !== this.playlistToken) return;
      if (!tracks.length) {
        this.set({
          playlistLoading: false,
          playlistError: "This playlist came back empty.",
        });
        return;
      }
      this.set({ playlistTracks: tracks, playlistLoading: false });
      void this.hydrateArt(tracks, "grid");
    } catch (error) {
      if (token !== this.playlistToken) return;
      this.set({ playlistLoading: false, playlistError: describe(error) });
    }
  }

  private async fetchPlaylist(header: PlaylistHeader): Promise<Track[]> {
    switch (header.source) {
      case "youtube":
        return header.id === "__liked__"
          ? window.mirage.ytLiked()
          : window.mirage.ytPlaylist(header.id);
      case "soundcloud":
        return header.id === "__liked__"
          ? window.mirage.scLiked()
          : window.mirage.scPlaylist(header.id);
      case "spotify":
        return window.mirage.spotifyPlaylist(header.id);
      case "local":
        return window.mirage.search("", 500, "local");
    }
  }

  /** Re-read the open playlist - the page's own retry. */
  async refreshPlaylist(): Promise<void> {
    if (this.state.playlist) await this.openPlaylist(this.state.playlist);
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
