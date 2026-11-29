import type Hls from "hls.js";

/**
 * The audio graph.
 *
 * A single <audio> element cannot crossfade into itself, so playback is two
 * decks that hand the signal back and forth:
 *
 *   deck A ─┐
 *           ├─► eq (10 biquads) ─► normalise ─► limiter ─► master ─► out
 *   deck B ─┘
 *
 * Everything above the decks is a fixed graph, built once. Everything below
 * is a per-track gain, set from the measured loudness of the track rather
 * than from a tag, because SoundCloud uploads and YouTube rips do not ship
 * ReplayGain and the difference between them is routinely 12 dB.
 *
 * The decks are MediaElementSources, which means one element can only ever be
 * connected to one graph. Both are created here and never re-created; a track
 * change sets `.src` on the idle deck.
 */

const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/** Where the loudness measurement aims. -14 LUFS is the streaming convention. */
const TARGET_RMS = 0.125;

/**
 * How hard loudness matching is allowed to work.
 *
 * A single measurement taken over the first two seconds of a track is wrong
 * the moment the track has a quiet intro or a loud chorus, and it is wrong
 * again forty seconds later when the arrangement changes. These modes keep a
 * rolling window instead: the level is re-estimated four times a second from
 * the last several seconds of signal, and the correction is written through a
 * one-pole so a quiet bridge does not pump the gain.
 *
 * `gentle` is the default - a long window and a 6 dB clamp, which lifts a
 * quiet master without ever sounding like the volume knob moved. `tight`
 * shortens the window and opens the clamp to 9 dB for playlists that jump
 * between a 2011 master and a SoundCloud rip.
 */
const NORMALIZE_MODES = {
  off: { clampDb: 0, windowMs: 0, tau: 0.4 },
  gentle: { clampDb: 6, windowMs: 12000, tau: 2.4 },
  tight: { clampDb: 9, windowMs: 6000, tau: 0.9 },
} as const;

export type NormalizeMode = keyof typeof NORMALIZE_MODES;

/** One metering tick. 40 ms keeps a window's worth of samples cheap to sort. */
const METER_TICK_MS = 40;
/** Re-estimate the level this often; faster than this is chasing transients. */
const METER_SETTLE_TICKS = 12;
/** Below this a window is silence, not quiet audio, and must not be counted. */
const SILENCE_FLOOR = 0.0005;

export type CrossfadeCurve = "equal-power" | "linear";

export interface AudioGraphConfig {
  volume: number;
  muted: boolean;
  crossfadeSeconds: number;
  normalize: NormalizeMode;
  eqGains: number[];
}

/** What a deck was told to load, so a staged handoff can replay it. */
interface Source {
  url: string;
  hls: boolean;
}

/**
 * A manifest is a playlist, not audio.
 *
 * The resolver marks what it knows, but a URL can arrive from a cached reply
 * written by an older build, or from a source that mints an m3u8 without
 * saying so. The extension and the YouTube manifest path are both cheap to
 * check, and getting this wrong is the difference between a track and
 * "no supported source was found" - so the check is repeated here, at the
 * only place that actually hands bytes to an element.
 */
function isManifest(url: string): boolean {
  return (
    /\.m3u8(\?|#|$)/i.test(url) ||
    /\/hls_playlist\//i.test(url) ||
    /\/manifest\/hls/i.test(url)
  );
}

/** MEDIA_ERR_* codes, spelled out for a log line a human can act on. */
const MEDIA_ERROR: Record<number, string> = {
  1: "MEDIA_ERR_ABORTED",
  2: "MEDIA_ERR_NETWORK",
  3: "MEDIA_ERR_DECODE",
  4: "MEDIA_ERR_SRC_NOT_SUPPORTED",
};

export class Deck {
  readonly el: HTMLAudioElement;
  readonly gain: GainNode;
  private hls: Hls | null = null;
  /** the last media error, kept because `play()` rejects with a generic sentence */
  private failure = "";

  constructor(context: AudioContext, destination: AudioNode) {
    this.el = new Audio();
    this.el.preload = "auto";
    // the graph needs the bytes to come back CORS-clean or the source node is
    // silent; every CDN we use answers `access-control-allow-origin: *`
    this.el.crossOrigin = "anonymous";
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    const source = context.createMediaElementSource(this.el);
    source.connect(this.gain);
    this.gain.connect(destination);

    // A rejected `play()` carries no code, so the element's own error event is
    // the only place the real reason exists. Capturing it here is what turns
    // "failed to load" into "HTTP 403" or "DEMUXER_ERROR" in the log.
    this.el.addEventListener("error", () => {
      const error = this.el.error;
      if (!error) {
        this.failure = "media error with no detail";
        return;
      }
      const name = MEDIA_ERROR[error.code] ?? `MEDIA_ERR_${error.code}`;
      this.failure = `${name}${error.message ? ` - ${error.message}` : ""}`;
      console.warn(
        `[audio] ${name} (${error.code}) net=${this.el.networkState} ` +
          `ready=${this.el.readyState} src=${(this.el.currentSrc || this.el.src).slice(0, 90)}`
      );
    });
  }

  /** Why the last load failed, if it did. Empty after a clean load. */
  get lastFailure(): string {
    return this.failure;
  }

  /**
   * Load a stream. Two shapes exist in the wild: a plain file URL (YouTube
   * hands out googlevideo links) and an HLS manifest (every SoundCloud track).
   * `<audio>` plays the first and does nothing at all with the second, which
   * is indistinguishable from a broken resolver - so the manifest goes
   * through hls.js, which drives the same element over MSE.
   */
  async load(source: Source): Promise<void> {
    this.teardown();
    this.failure = "";

    const manifest = source.hls || isManifest(source.url);

    if (!manifest) {
      this.el.src = source.url;
      return;
    }

    // imported on demand: the file path is the common one, and hls.js is a
    // 200 kB chunk that has no business in the first paint
    const { default: Hls } = await import("hls.js");

    if (!Hls.isSupported()) {
      // Chromium always supports MSE; this covers a native-HLS shell
      this.el.src = source.url;
      return;
    }

    const instance = new Hls({
      enableWorker: true,
      // a music track is not a live stream; low-latency mode just shortens
      // the buffer for no benefit
      lowLatencyMode: false,
      backBufferLength: 30,
    });
    this.hls = instance;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("manifest did not load")),
        12_000
      );
      const settle = (fn: () => void): void => {
        window.clearTimeout(timer);
        fn();
      };

      instance.on(Hls.Events.MANIFEST_PARSED, () => settle(resolve));
      instance.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        settle(() => reject(new Error(data.details || "manifest error")));
      });

      instance.loadSource(source.url);
      instance.attachMedia(this.el);
    });
  }

  private teardown(): void {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (this.el.hasAttribute("src")) {
      this.el.removeAttribute("src");
      this.el.load();
    }
  }

  dispose(): void {
    this.teardown();
    this.el.pause();
  }
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rms(buffer: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / Math.max(1, buffer.length));
}

export class AudioGraph {
  private context: AudioContext | null = null;
  private decks: [Deck, Deck] | null = null;
  private eqNodes: BiquadFilterNode[] = [];
  private normalise: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private probe: Float32Array<ArrayBuffer> | null = null;

  private activeIndex = 0;
  private config: AudioGraphConfig = {
    volume: 0.85,
    muted: false,
    crossfadeSeconds: 0,
    normalize: "gentle",
    eqGains: new Array(EQ_BANDS.length).fill(0),
  };

  private fadeTimer: number | null = null;
  private normaliseTimer: number | null = null;
  /** Rolling window of per-tick RMS, capped to the active mode's window. */
  private levels: number[] = [];
  private meteredTicks = 0;
  private pendingNext: Source | null = null;

  /* ----------------------------------------------------------
     lifecycle
     ---------------------------------------------------------- */

  /**
   * Browsers refuse to start an AudioContext before a gesture, so the graph
   * is built lazily on the first play. Every public method is safe to call
   * before that happens.
   */
  private ensure(): void {
    if (this.context) return;

    const context = new AudioContext({ latencyHint: "playback" });
    this.context = context;

    const master = context.createGain();
    master.gain.value = this.config.muted ? 0 : this.config.volume;

    const limiter = context.createDynamicsCompressor();
    // a soft brick wall: catches the peaks that normalisation lets through
    // without audibly pumping the body of the track
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;

    const normalise = context.createGain();
    normalise.gain.value = 1;

    const eq = EQ_BANDS.map((frequency, index) => {
      const node = context.createBiquadFilter();
      node.type = index === 0 ? "lowshelf" : index === EQ_BANDS.length - 1 ? "highshelf" : "peaking";
      node.frequency.value = frequency;
      node.Q.value = 1.1;
      node.gain.value = this.config.eqGains[index] ?? 0;
      return node;
    });

    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.3;

    // eq chain
    for (let i = 0; i < eq.length - 1; i += 1) eq[i].connect(eq[i + 1]);

    eq[eq.length - 1].connect(normalise);
    normalise.connect(limiter);
    limiter.connect(master);
    master.connect(analyser);
    analyser.connect(context.destination);

    this.eqNodes = eq;
    this.normalise = normalise;
    this.limiter = limiter;
    this.master = master;
    this.analyser = analyser;
    this.probe = new Float32Array(analyser.fftSize);

    this.decks = [new Deck(context, eq[0]), new Deck(context, eq[0])];
    this.activeIndex = 0;
  }

  /** Must be called from a user gesture the first time. */
  async resumeContext(): Promise<void> {
    this.ensure();
    if (this.context?.state === "suspended") await this.context.resume();
  }

  get active(): HTMLAudioElement {
    this.ensure();
    return this.decks![this.activeIndex].el;
  }

  get idle(): HTMLAudioElement {
    this.ensure();
    return this.decks![1 - this.activeIndex].el;
  }

  get ready(): boolean {
    return this.context !== null;
  }

  /* ----------------------------------------------------------
     transport
     ---------------------------------------------------------- */

  async play(url: string, crossfadeSeconds = 0, hls = false): Promise<void> {
    this.ensure();
    await this.resumeContext();

    const from = this.decks![this.activeIndex];
    const toIndex = 1 - this.activeIndex;
    const to = this.decks![toIndex];

    to.gain.gain.cancelScheduledValues(this.context!.currentTime);
    to.gain.gain.value = 0;

    // `load` is async only for the manifest path; a plain file assigns src
    // and returns immediately, so the common case pays nothing
    await to.load({ url, hls });

    try {
      await to.el.play();
    } catch (error) {
      // the rejection itself is a bare DOMException; the element's error event
      // has already written the code and the message we actually want
      if (to.lastFailure) throw new Error(to.lastFailure);
      throw error;
    }

    this.activeIndex = toIndex;
    this.startNormalisation();

    this.handoff(from, to, crossfadeSeconds);

    // a second deck left loaded keeps the next handoff instant
    this.pendingNext = null;
  }

  /**
   * Load the next stream into the idle deck without making a sound. The
   * element buffers as soon as `src` is set, so by the time the crossfade
   * starts the bytes are already local.
   */
  async preload(url: string, hls = false): Promise<void> {
    this.ensure();
    if (!url) return;
    const idle = this.decks![1 - this.activeIndex];
    if (this.pendingNext?.url === url) return;
    await idle.load({ url, hls });
    this.pendingNext = { url, hls };
  }

  /** Hand off to whatever `preload` staged, crossfading from the current deck. */
  async crossfadeToNext(seconds: number): Promise<boolean> {
    const staged = this.pendingNext;
    if (!staged) return false;
    this.pendingNext = null;

    // the idle deck already holds this source, so re-loading it would throw
    // away a full buffer. Swap the index and fade instead.
    const from = this.decks![this.activeIndex];
    const toIndex = 1 - this.activeIndex;
    const to = this.decks![toIndex];

    await this.resumeContext();
    try {
      await to.el.play();
    } catch {
      return false;
    }

    this.activeIndex = toIndex;
    this.startNormalisation();

    this.handoff(from, to, seconds);
    return true;
  }

  get hasPreloaded(): boolean {
    return this.pendingNext !== null;
  }

  pause(): void {
    this.decks?.[this.activeIndex].el.pause();
  }

  async resume(): Promise<void> {
    this.ensure();
    await this.resumeContext();
    await this.decks![this.activeIndex].el.play();
  }

  seek(ms: number): void {
    const el = this.decks?.[this.activeIndex].el;
    if (el) el.currentTime = Math.max(0, ms / 1000);
  }

  get currentTime(): number {
    return (this.decks?.[this.activeIndex].el.currentTime ?? 0) * 1000;
  }

  get duration(): number {
    return (this.decks?.[this.activeIndex].el.duration ?? 0) * 1000;
  }

  /* ----------------------------------------------------------
     loudness
     ---------------------------------------------------------- */

  /**
   * Meter the live signal on a rolling window and trim the track toward the
   * target.
   *
   * Reading the graph is the only measurement that works identically for a
   * local FLAC and a SoundCloud transcode, because neither ships a number we
   * can trust. The window is re-read four times a second and the 80th
   * percentile of the last several seconds is the estimate - not the mean,
   * because a quiet intro must not drag the whole track up, and not the peak,
   * because one snare must not drag it down. The correction is written through
   * a one-pole, so a quiet bridge does not pump the gain.
   */
  private startNormalisation(): void {
    this.stopNormalisation();
    this.levels = [];
    this.meteredTicks = 0;

    const mode = NORMALIZE_MODES[this.config.normalize];
    if (mode.clampDb <= 0 || !this.analyser || !this.normalise) return;

    const capacity = Math.max(1, Math.round(mode.windowMs / METER_TICK_MS));

    this.normaliseTimer = window.setInterval(() => {
      if (!this.analyser || !this.probe || !this.normalise || !this.context) return;

      this.analyser.getFloatTimeDomainData(this.probe);
      const level = rms(this.probe);
      if (level > SILENCE_FLOOR) {
        this.levels.push(level);
        if (this.levels.length > capacity) this.levels.shift();
      }

      // a window with two ticks in it is not an estimate yet
      this.meteredTicks += 1;
      if (this.meteredTicks % METER_SETTLE_TICKS !== 0) return;
      if (this.levels.length < 8) return;

      const sorted = [...this.levels].sort((a, b) => a - b);
      const measured = sorted[Math.floor(sorted.length * 0.8)];
      const ratio = TARGET_RMS / Math.max(measured, SILENCE_FLOOR);
      const db = clamp(20 * Math.log10(ratio), -mode.clampDb, mode.clampDb);

      this.normalise.gain.setTargetAtTime(dbToGain(db), this.context.currentTime, mode.tau);
    }, METER_TICK_MS);
  }

  private stopNormalisation(): void {
    if (this.normaliseTimer !== null) {
      window.clearInterval(this.normaliseTimer);
      this.normaliseTimer = null;
    }
  }

  setNormalize(mode: NormalizeMode): void {
    this.config.normalize = mode;
    if (!this.normalise || !this.context) return;

    if (NORMALIZE_MODES[mode].clampDb <= 0) {
      this.stopNormalisation();
      this.levels = [];
      this.normalise.gain.setTargetAtTime(1, this.context.currentTime, 0.15);
      return;
    }

    // a mode change mid-track restarts the window rather than keeping a
    // measurement taken under the other mode's clamp
    this.startNormalisation();
  }

  /* ----------------------------------------------------------
     mix controls
     ---------------------------------------------------------- */

  setVolume(value: number): void {
    this.config.volume = Math.max(0, Math.min(1, value));
    if (this.master) {
      this.master.gain.setTargetAtTime(
        this.config.muted ? 0 : this.config.volume,
        this.context!.currentTime,
        0.03
      );
    }
  }

  setMuted(muted: boolean): void {
    this.config.muted = muted;
    if (this.master) {
      this.master.gain.setTargetAtTime(
        muted ? 0 : this.config.volume,
        this.context!.currentTime,
        0.03
      );
    }
  }

  /**
   * The DJ talks over the record. `level` is the fraction of full volume to
   * drop to; 0.25 is audible under a voice without disappearing.
   */
  duck(level = 0.25, seconds = 0.4): void {
    if (!this.master || !this.context) return;
    this.master.gain.setTargetAtTime(
      this.config.volume * level,
      this.context.currentTime,
      seconds / 3
    );
  }

  unduck(seconds = 0.6): void {
    if (!this.master || !this.context) return;
    this.master.gain.setTargetAtTime(
      this.config.muted ? 0 : this.config.volume,
      this.context.currentTime,
      seconds / 3
    );
  }

  setEq(bands: number[]): void {
    this.config.eqGains = bands.slice(0, EQ_BANDS.length);
    this.eqNodes.forEach((node, index) => {
      const gain = this.config.eqGains[index] ?? 0;
      if (this.context) {
        node.gain.setTargetAtTime(gain, this.context.currentTime, 0.05);
      } else {
        node.gain.value = gain;
      }
    });
  }

  get eqFrequencies(): number[] {
    return EQ_BANDS;
  }

  /* ----------------------------------------------------------
     output device
     ---------------------------------------------------------- */

  /**
   * Route the app to a specific output. `setSinkId` lives on the media
   * element, so both decks are moved together - otherwise a crossfade would
   * briefly play out of the old device.
   */
  async setOutputDevice(deviceId: string): Promise<boolean> {
    this.ensure();
    const targets = [this.decks![0].el, this.decks![1].el] as (HTMLMediaElement & {
      setSinkId?: (id: string) => Promise<void>;
    })[];

    for (const el of targets) {
      if (typeof el.setSinkId !== "function") return false;
      try {
        await el.setSinkId(deviceId);
      } catch {
        return false;
      }
    }
    return true;
  }

  /* ----------------------------------------------------------
     internals
     ---------------------------------------------------------- */

  /**
   * Move the signal from one deck to the other.
   *
   * Both paths end the same way: the outgoing deck is paused and muted. A
   * crossfade leaves it silent but still decoding, so a timer parks it once
   * the fader has landed - otherwise a 12 s fade buys a full track's worth of
   * decode for a deck nobody can hear. The timer checks that the deck did not
   * become active again in the meantime, which happens on a rapid skip.
   */
  private handoff(from: Deck, to: Deck, seconds: number): void {
    if (seconds > 0 && from.el.src) {
      this.fade(from.gain.gain, 1, 0, seconds);
      this.fade(to.gain.gain, 0, 1, seconds);

      if (this.fadeTimer !== null) window.clearTimeout(this.fadeTimer);
      this.fadeTimer = window.setTimeout(() => {
        this.fadeTimer = null;
        if (!this.context || !this.decks) return;
        if (this.decks[this.activeIndex] === from) return;
        from.el.pause();
        from.gain.gain.cancelScheduledValues(this.context.currentTime);
        from.gain.gain.value = 0;
      }, Math.round(seconds * 1000) + 60);
      return;
    }

    from.el.pause();
    from.gain.gain.cancelScheduledValues(this.context!.currentTime);
    from.gain.gain.value = 0;
    to.gain.gain.value = 1;
  }

  private fade(
    param: AudioParam,
    from: number,
    to: number,
    seconds: number
  ): void {
    if (!this.context) return;
    const now = this.context.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(from, now);

    if (seconds <= 0.01) {
      param.setValueAtTime(to, now);
      return;
    }

    // equal-power: cos/sin quarter curves sum to a constant perceived level,
    // which is what stops a crossfade sounding like a dip in the middle
    const steps = Math.max(8, Math.round(seconds * 30));
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const shaped =
        from === 1
          ? Math.cos((t * Math.PI) / 2)
          : Math.sin((t * Math.PI) / 2);
      param.linearRampToValueAtTime(shaped, now + seconds * t);
    }
  }

  dispose(): void {
    if (this.fadeTimer !== null) window.clearTimeout(this.fadeTimer);
    this.stopNormalisation();
    this.levels = [];
    this.decks?.forEach((deck) => deck.dispose());
    void this.context?.close();
    this.context = null;
  }
}

export const audioGraph = new AudioGraph();
