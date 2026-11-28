import type { ChatMessage, ChatReply, SourceId, Track, Voice } from "../../../shared/types";
import { detectProvider, rankModels, type AiProvider } from "../../../shared/providers";
import { engine } from "./engine";
import { THEMES } from "./themes";

/**
 * The DJ.
 *
 * A tool loop, not a prompt trick. The model is handed a small set of
 * functions that map one-to-one onto things the engine can already do, and
 * the loop executes them locally - search, play, queue, seek, theme, view.
 * That is why it can drive the whole app: there is no second control path,
 * it calls the same methods the buttons call.
 *
 * The HTTP call lives in main (`ai:chat`) because the renderer cannot reach
 * a provider directly. Everything else is here.
 */

export interface DjToolTrace {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DjMessage {
  id: string;
  role: "user" | "dj" | "system";
  text: string;
  tools?: DjToolTrace[];
  at: number;
}

export interface DjConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  autoSpeak: boolean;
  elevenKey: string;
  voiceId: string;
  voiceName: string;
  /** the provider id the model was last reconciled against */
  provider?: string;
}

export interface DjState {
  open: boolean;
  busy: boolean;
  status: string;
  messages: DjMessage[];
  config: DjConfig;
  speaking: boolean;
  voices: Voice[];
  error: string | null;
  /** live model ids from the provider, ranked; empty until fetched */
  models: string[];
  modelsLoading: boolean;
}

const CONFIG_KEY = "mirage:dj:v1";
const LOG_KEY = "mirage:djlog:v1";
const MAX_LOG = 60;

const DEFAULT_CONFIG: DjConfig = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
  autoSpeak: false,
  elevenKey: "",
  voiceId: "21m00Tcm4TlvDq8ikWAM",
  voiceName: "Rachel",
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
    // private mode, or a full quota - the session still works
  }
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

/* ----------------------------------------------------------
   tool schemas
   ---------------------------------------------------------- */

const TOOLS = [
  {
    type: "function",
    function: {
      name: "search_music",
      description:
        "Search the catalogue. Use this before playing anything you are not certain exists.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Track, artist, or both." },
          source: {
            type: "string",
            enum: ["youtube", "soundcloud", "local"],
            description: "Defaults to youtube.",
          },
          limit: { type: "integer", minimum: 1, maximum: 15 },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "play",
      description:
        "Find a track and play it now, replacing the queue with the search results.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          source: { type: "string", enum: ["youtube", "soundcloud", "local"] },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "queue",
      description: "Add tracks to the end of the queue without stopping playback.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          count: { type: "integer", minimum: 1, maximum: 10 },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "transport",
      description: "Control playback.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["play", "pause", "toggle", "next", "previous"],
          },
        },
        required: ["action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "seek",
      description: "Jump to a position in the current track.",
      parameters: {
        type: "object",
        properties: {
          seconds: { type: "number", minimum: 0 },
          relative: { type: "boolean" },
        },
        required: ["seconds"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "volume",
      description: "Set the output level, 0 to 100.",
      parameters: {
        type: "object",
        properties: { level: { type: "number", minimum: 0, maximum: 100 } },
        required: ["level"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_mode",
      description: "Turn shuffle or repeat on and off.",
      parameters: {
        type: "object",
        properties: {
          shuffle: { type: "boolean" },
          repeat: { type: "string", enum: ["off", "all", "one"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "theme",
      description: "Change the shell theme. Current themes are listed in the system prompt.",
      parameters: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "view",
      description: "Open a screen: home, search, library, settings.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", enum: ["home", "search", "library", "settings"] },
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "lyrics",
      description: "Open the full-screen now-playing view, on the lyrics panel.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "like",
      description: "Save or unsave the current track.",
      parameters: {
        type: "object",
        properties: { saved: { type: "boolean" } },
      },
    },
  },
] as unknown[];

const SOURCES: Record<string, SourceId> = {
  youtube: "ytmusic",
  ytmusic: "ytmusic",
  ytm: "ytmusic",
  soundcloud: "soundcloud",
  sc: "soundcloud",
  local: "local",
  files: "local",
};

function asSource(value: unknown): SourceId {
  return SOURCES[String(value ?? "youtube").toLowerCase()] || "ytmusic";
}

function line(track: Track, index: number): string {
  const minutes = Math.floor(track.durationMs / 60_000);
  const seconds = Math.floor((track.durationMs % 60_000) / 1000);
  return `${index + 1}. ${track.title} — ${track.artists.join(", ")} (${minutes}:${String(
    seconds
  ).padStart(2, "0")}, ${track.source})`;
}

/* ----------------------------------------------------------
   store
   ---------------------------------------------------------- */

class DjStore {
  private state: DjState;
  private listeners = new Set<() => void>();
  private history: ChatMessage[] = [];
  private audio: HTMLAudioElement | null = null;

  constructor() {
    const config: DjConfig = {
      ...DEFAULT_CONFIG,
      ...readJson<Partial<DjConfig>>(CONFIG_KEY, {}),
    };

    // A config saved before provider detection existed has no `provider`
    // stamp and may point at a model the endpoint cannot serve. Reconcile
    // once at boot so the first send after upgrading just works.
    const detected = detectProvider(config.baseUrl, config.apiKey);
    if (!config.provider && detected.id !== "custom") {
      config.provider = detected.id;
      if (!config.model.trim()) config.model = detected.recommended;
    }

    this.state = {
      open: false,
      busy: false,
      status: "idle",
      messages: readJson<DjMessage[]>(LOG_KEY, []).slice(-MAX_LOG),
      config,
      speaking: false,
      voices: [],
      error: null,
      models: detected.models,
      modelsLoading: false,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DjState => this.state;

  private set(patch: Partial<DjState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  setOpen(open: boolean): void {
    this.set({ open });
  }

  toggleOpen(): void {
    this.set({ open: !this.state.open });
  }

  setConfig(patch: Partial<DjConfig>): void {
    const previous = this.state.config;
    const next = { ...previous, ...patch };

    // Changing the endpoint or the key can change who is answering. When it
    // does, the old model id is almost always invalid there, so the model is
    // reconciled in the same tick instead of failing on the next send.
    const endpointMoved =
      patch.baseUrl !== undefined || patch.apiKey !== undefined;
    if (endpointMoved) {
      const provider = detectProvider(next.baseUrl, next.apiKey);
      const providerChanged = provider.id !== previous.provider;

      if (providerChanged) {
        // A key identifies its provider more reliably than a placeholder URL
        // does. If the user pasted a Groq key while the form still said
        // OpenAI, the endpoint follows the key - that is the whole point of
        // detection, and asking them to fix the URL too would be busywork.
        if (patch.apiKey !== undefined && provider.id !== "custom") {
          next.baseUrl = provider.baseUrl;
        }
        next.model = provider.recommended || next.model;
        next.provider = provider.id === "custom" ? undefined : provider.id;
        if (next.provider === undefined) delete next.provider;
      } else {
        const modelIsForeign =
          !!provider.models.length && !provider.models.includes(next.model);
        if (modelIsForeign) next.model = provider.recommended || next.model;
      }

      this.set({ config: next });
      writeJson(CONFIG_KEY, next);

      if (providerChanged) void this.refreshModels();
      return;
    }

    this.set({ config: next });
    writeJson(CONFIG_KEY, next);
  }

  /** The provider inferred from the current endpoint and key. */
  provider(): AiProvider {
    return detectProvider(this.state.config.baseUrl, this.state.config.apiKey);
  }

  /**
   * Pull the live catalogue and rank it for tool-calling. Providers that do
   * not expose `/models` return an empty list, and the static ladder from the
   * provider table stays the source of truth.
   */
  async refreshModels(): Promise<void> {
    const { baseUrl, apiKey } = this.state.config;
    const provider = detectProvider(baseUrl, apiKey);
    if (!baseUrl.trim()) {
      this.set({ models: provider.models });
      return;
    }

    this.set({ modelsLoading: true });
    try {
      const ids = await window.mirage.ai.models(baseUrl, apiKey);
      const ranked = rankModels(ids, provider);
      this.set({
        models: ranked.length ? ranked : provider.models,
        modelsLoading: false,
      });
    } catch {
      this.set({ models: provider.models, modelsLoading: false });
    }
  }

  /**
   * One click: keep whatever key the user pasted, adopt the provider's
   * canonical endpoint and its preferred model. This is what the "Detect"
   * button calls.
   */
  applyProvider(): AiProvider {
    const provider = this.provider();
    if (provider.id === "custom") return provider;

    const next: DjConfig = {
      ...this.state.config,
      baseUrl: provider.baseUrl,
      model: provider.recommended,
      provider: provider.id,
    };
    this.set({ config: next });
    writeJson(CONFIG_KEY, next);
    void this.refreshModels();
    return provider;
  }

  clear(): void {
    this.history = [];
    this.set({ messages: [], error: null });
    writeJson(LOG_KEY, []);
  }

  private push(message: DjMessage): void {
    const messages = [...this.state.messages, message].slice(-MAX_LOG);
    this.set({ messages });
    writeJson(LOG_KEY, messages);
  }

  /* ----------------------------------------------------------
     voice
     ---------------------------------------------------------- */

  async refreshVoices(): Promise<void> {
    const key = this.state.config.elevenKey.trim();
    if (!key) {
      this.set({ error: "Add an ElevenLabs key first." });
      return;
    }
    try {
      const voices = await window.mirage.ai.voices(key);
      this.set({ voices, error: voices.length ? null : "No voices on this account." });
    } catch (err) {
      this.set({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  stopVoice(): void {
    if (this.audio) {
      this.audio.pause();
      this.audio.src = "";
      this.audio = null;
    }
    if (this.state.speaking) this.set({ speaking: false });
  }

  async speak(text: string): Promise<void> {
    const { elevenKey, voiceId } = this.state.config;
    if (!elevenKey.trim() || !text.trim()) return;

    this.stopVoice();
    this.set({ speaking: true });
    try {
      const { audio, mime } = await window.mirage.ai.speak({
        apiKey: elevenKey,
        voiceId,
        text,
      });
      const element = new Audio(`data:${mime};base64,${audio}`);
      this.audio = element;
      element.addEventListener("ended", () => {
        this.set({ speaking: false });
        this.audio = null;
      });
      await element.play();
    } catch (err) {
      this.set({
        speaking: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /* ----------------------------------------------------------
     tools
     ---------------------------------------------------------- */

  private context(): string {
    const state = engine.getSnapshot();
    const now = state.track
      ? `${state.track.title} by ${state.track.artists.join(", ")}`
      : "nothing";
    return [
      `Now playing: ${now}.`,
      `Playback: ${state.playing ? "playing" : "paused"}. Queue: ${state.queue.length} tracks.`,
      `Volume: ${Math.round(state.config.volume * 100)}%. Shuffle: ${state.shuffle}. Repeat: ${state.repeat}.`,
      `Theme: ${state.config.theme}. View: ${state.view}.`,
      `Themes available: ${THEMES.map((theme) => theme.id).join(", ")}.`,
    ].join(" ");
  }

  private system(): ChatMessage {
    return {
      role: "system",
      content: [
        "You are MIRAGE, the resident DJ inside a desktop music player.",
        "You are dry, quick and a little amused. You do not gush. You never mention being an AI, a model or an assistant.",
        "Speak in one or two short sentences. No lists, no markdown, no emoji.",
        "When the user asks for music, use the tools. Do not describe what you would play - play it.",
        "If a search returns nothing, say so in one line and suggest a different spelling or source.",
        "You can change the theme, open screens and control the queue. Use a tool when the request implies it.",
        this.context(),
      ].join(" "),
    };
  }

  private async runTool(name: string, raw: string): Promise<{ ok: boolean; text: string }> {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(raw || "{}") as Record<string, unknown>;
    } catch {
      return { ok: false, text: "Arguments were not valid JSON." };
    }

    const state = engine.getSnapshot();

    switch (name) {
      case "search_music": {
        const query = String(args["query"] ?? "").trim();
        if (!query) return { ok: false, text: "No query." };
        const tracks = await window.mirage.search(
          query,
          Math.min(15, Number(args["limit"]) || 8),
          asSource(args["source"])
        );
        if (!tracks.length) return { ok: true, text: "No results." };
        return {
          ok: true,
          text: `${tracks.length} results:\n${tracks.map(line).join("\n")}`,
        };
      }

      case "play": {
        const query = String(args["query"] ?? "").trim();
        if (!query) return { ok: false, text: "No query." };
        const tracks = await window.mirage.search(query, 12, asSource(args["source"]));
        if (!tracks.length) return { ok: true, text: "No results, nothing started." };
        await engine.playAt(tracks, 0);
        return { ok: true, text: `Playing ${tracks[0].title} by ${tracks[0].artists.join(", ")}.` };
      }

      case "queue": {
        const query = String(args["query"] ?? "").trim();
        if (!query) return { ok: false, text: "No query." };
        const count = Math.min(10, Number(args["count"]) || 1);
        const tracks = (await window.mirage.search(query, count, "ytmusic")).slice(0, count);
        if (!tracks.length) return { ok: true, text: "No results, nothing queued." };
        engine.append(tracks);
        return { ok: true, text: `Queued ${tracks.map((track) => track.title).join(", ")}.` };
      }

      case "transport": {
        const action = String(args["action"] ?? "toggle");
        if (action === "play") {
          if (!state.playing) await engine.toggle();
        } else if (action === "pause") {
          if (state.playing) await engine.toggle();
        } else if (action === "toggle") {
          await engine.toggle();
        } else if (action === "next") {
          await engine.next();
        } else if (action === "previous") {
          await engine.prev();
        }
        return { ok: true, text: `Transport: ${action}.` };
      }

      case "seek": {
        const seconds = Number(args["seconds"]) || 0;
        if (args["relative"]) engine.nudge(seconds);
        else engine.seek(seconds * 1000);
        return { ok: true, text: `Seeked to ${Math.round(seconds)}s.` };
      }

      case "volume": {
        const level = Math.max(0, Math.min(100, Number(args["level"]) || 0));
        engine.setVolume(level / 100);
        return { ok: true, text: `Volume ${Math.round(level)}%.` };
      }

      case "set_mode": {
        if (typeof args["shuffle"] === "boolean") {
          if (state.shuffle !== args["shuffle"]) engine.toggleShuffle();
        }
        const repeat = args["repeat"];
        if (repeat === "off" || repeat === "all" || repeat === "one") {
          while (engine.getSnapshot().repeat !== repeat) engine.cycleRepeat();
        }
        return { ok: true, text: "Mode set." };
      }

      case "theme": {
        const wanted = String(args["name"] ?? "").toLowerCase();
        const match = THEMES.find(
          (theme) => theme.id === wanted || theme.name.toLowerCase() === wanted
        );
        if (!match) {
          return {
            ok: false,
            text: `No theme called ${wanted}. Options: ${THEMES.map((t) => t.id).join(", ")}.`,
          };
        }
        engine.setConfig({ theme: match.id });
        return { ok: true, text: `Theme is ${match.name}.` };
      }

      case "view": {
        const target = String(args["name"] ?? "home");
        if (target === "home" || target === "search" || target === "library" || target === "settings") {
          engine.setView(target);
          return { ok: true, text: `Opened ${target}.` };
        }
        return { ok: false, text: "Unknown view." };
      }

      case "lyrics": {
        engine.setNowPlaying(true);
        return { ok: true, text: "Full-screen view open." };
      }

      case "like": {
        if (!state.track) return { ok: false, text: "Nothing playing." };
        const saved = engine.isLiked(state.track);
        const wanted = typeof args["saved"] === "boolean" ? args["saved"] : !saved;
        if (saved !== wanted) engine.toggleLike(state.track);
        return { ok: true, text: wanted ? "Saved." : "Removed from saved." };
      }

      default:
        return { ok: false, text: `Unknown tool ${name}.` };
    }
  }

  /* ----------------------------------------------------------
     the loop
     ---------------------------------------------------------- */

  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.state.busy) return;

    const { baseUrl, apiKey, model } = this.state.config;
    if (!baseUrl.trim() || !model.trim()) {
      this.set({ error: "Set an API base URL and a model in Settings first." });
      return;
    }

    this.push({ id: uid(), role: "user", text: trimmed, at: Date.now() });
    this.history.push({ role: "user", content: trimmed });
    this.history = this.history.slice(-16);

    this.set({ busy: true, status: "thinking", error: null });

    try {
      for (let round = 0; round < 5; round += 1) {
        const reply: ChatReply = await window.mirage.ai.chat({
          baseUrl,
          apiKey,
          model,
          messages: [this.system(), ...this.history],
          tools: TOOLS,
          temperature: 0.65,
          maxTokens: 600,
        });

        if (!reply.toolCalls.length) {
          const answer = reply.content.trim() || "Nothing came back.";
          this.history.push({ role: "assistant", content: answer });
          this.push({ id: uid(), role: "dj", text: answer, at: Date.now() });
          this.set({ busy: false, status: "idle" });
          if (this.state.config.autoSpeak) void this.speak(answer);
          return;
        }

        this.history.push({
          role: "assistant",
          content: reply.content || null,
          tool_calls: reply.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          })),
        });

        const traces: DjToolTrace[] = [];
        this.set({ status: `running ${reply.toolCalls.map((c) => c.name).join(", ")}` });

        for (const call of reply.toolCalls) {
          let outcome: { ok: boolean; text: string };
          try {
            outcome = await this.runTool(call.name, call.arguments);
          } catch (err) {
            outcome = { ok: false, text: err instanceof Error ? err.message : String(err) };
          }
          traces.push({ name: call.name, ok: outcome.ok, detail: outcome.text });
          this.history.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.name,
            content: outcome.text.slice(0, 2_000),
          });
        }

        this.push({
          id: uid(),
          role: "system",
          text: traces.map((trace) => trace.name).join(" · "),
          tools: traces,
          at: Date.now(),
        });
      }

      this.set({ busy: false, status: "idle" });
      this.push({
        id: uid(),
        role: "dj",
        text: "That took more steps than it should have. Try again, narrower.",
        at: Date.now(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.set({ busy: false, status: "idle", error: message });
      this.push({ id: uid(), role: "dj", text: message, at: Date.now() });
    }
  }
}

export const dj = new DjStore();
