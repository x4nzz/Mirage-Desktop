import { USER_AGENT } from "./net";

/**
 * The DJ's outbound calls, proxied through main.
 *
 * Two reasons this is not `fetch` in the renderer:
 *
 *   - the renderer runs with `contextIsolation` and no node, and the
 *     provider endpoints do not send CORS headers, so a page fetch is
 *     blocked before it starts;
 *   - a key typed into a settings field should travel to exactly one place
 *     and come back in exactly one shape.
 *
 * The shape is OpenAI-compatible chat completions. That is not a compromise:
 * OpenAI, Groq, OpenRouter, DeepSeek, Together, Fireworks, LM Studio and
 * Ollama all speak it, so "bring your own key" is a base URL and a model
 * name rather than a new adapter per vendor.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: unknown[];
  tool_call_id?: string;
  name?: string;
}

export interface ChatRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  tools?: unknown[];
  temperature?: number;
  maxTokens?: number;
}

export interface ChatReply {
  content: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  model: string;
  usage?: { prompt: number; completion: number };
}

/**
 * Resolve a chat-completions URL from whatever the user pasted.
 *
 * This used to append `/v1/chat/completions` to anything that did not end in
 * `/vN`, which broke every base that already carries its own path. Google's
 * OpenAI-compatible layer lives at `/v1beta/openai`, so a valid AI Studio key
 * produced `/v1beta/openai/v1/chat/completions` and a bare 404 - the key was
 * never the problem.
 *
 * A base URL is one of three shapes: a full endpoint, a version root, or a
 * host. Each gets the smallest suffix that makes it complete.
 */
function endpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("No API base URL set");

  // already a full endpoint
  if (/\/chat\/completions$/.test(trimmed)) return trimmed;

  // an OpenAI-compatibility prefix that is not versioned by the caller:
  // Google (`/v1beta/openai`), Fireworks (`/inference/v1`), Groq
  // (`/openai/v1`). These all take `/chat/completions` directly.
  if (/\/(openai|inference)(\/v\d+(beta\d*)?)?$/i.test(trimmed)) {
    return `${trimmed}/chat/completions`;
  }

  // a version root, with or without a beta suffix
  if (/\/v\d+(beta\d*|alpha\d*)?$/i.test(trimmed)) {
    return `${trimmed}/chat/completions`;
  }

  return `${trimmed}/v1/chat/completions`;
}

function authHeaders(apiKey: string): Record<string, string> {
  const key = apiKey.trim();
  // a local server (Ollama, LM Studio) takes no key; sending an empty
  // bearer is a 401 on some of them, so the header is omitted entirely
  return key ? { Authorization: `Bearer ${key}` } : {};
}

interface RawReply {
  model?: string;
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: {
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

export async function chat(request: ChatRequest): Promise<ChatReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);

  try {
    const response = await fetch(endpoint(request.baseUrl), {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        ...authHeaders(request.apiKey),
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        ...(request.tools?.length
          ? { tools: request.tools, tool_choice: "auto" }
          : {}),
        temperature: request.temperature ?? 0.6,
        max_tokens: request.maxTokens ?? 900,
        stream: false,
      }),
    });

    const text = await response.text();
    let payload: RawReply;
    try {
      payload = JSON.parse(text) as RawReply;
    } catch {
      throw new Error(`Provider returned ${response.status}: ${text.slice(0, 160)}`);
    }

    if (!response.ok) {
      // Google wraps its errors in a one-element array, so `payload.error` is
      // undefined and the useful sentence would be thrown away. Unwrapping it
      // first is what turns "Provider responded 400" into "Missing or invalid
      // Authorization header."
      const nested = Array.isArray(payload) ? (payload[0] as RawReply) : payload;
      const detail =
        nested?.error?.message ||
        (response.status === 404
          ? `No endpoint at ${new URL(endpoint(request.baseUrl)).pathname}. Check the base URL.`
          : `Provider responded ${response.status}: ${text.slice(0, 160)}`);
      throw new Error(detail);
    }

    const message = payload.choices?.[0]?.message;
    if (!message) throw new Error("Provider returned no message");

    const toolCalls = (message.tool_calls || [])
      .map((call, index) => ({
        id: call.id || `call_${index}`,
        name: call.function?.name || "",
        arguments: call.function?.arguments || "{}",
      }))
      .filter((call) => call.name);

    return {
      content: message.content || "",
      toolCalls,
      model: payload.model || request.model,
      usage: payload.usage
        ? {
            prompt: payload.usage.prompt_tokens || 0,
            completion: payload.usage.completion_tokens || 0,
          }
        : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ----------------------------------------------------------
   model discovery
   ---------------------------------------------------------- */

export interface ModelsRequest {
  baseUrl: string;
  apiKey: string;
}

/**
 * A live `/models` call is the only way to know what a key can actually
 * reach: the catalogue differs per plan, per region and per week. It is
 * also the call every provider implements and none of them shape
 * identically, so the parser takes `data[]`, `models[]` and a bare array.
 *
 * A provider that does not expose the route (some gateways 404 it) is not
 * an error worth surfacing - the caller falls back to its static ladder.
 */
export async function listModels(request: ModelsRequest): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const url = modelsUrl(request.baseUrl, request.apiKey);
    if (!url) return [];

    const response = await fetch(url.href, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        // Google takes the key in the query string; sending it twice is a 400
        ...(url.searchParams.has("key") ? {} : authHeaders(request.apiKey)),
      },
    });

    if (!response.ok) return [];

    const text = await response.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return [];
    }

    const rows = Array.isArray(payload)
      ? payload
      : ((payload as { data?: unknown[]; models?: unknown[] }).data ??
        (payload as { models?: unknown[] }).models ??
        []);

    const ids: string[] = [];
    for (const row of rows) {
      if (typeof row === "string") {
        ids.push(row);
        continue;
      }
      const record = row as {
        id?: string;
        name?: string;
        model?: string;
        supportedGenerationMethods?: string[];
      };
      // the native Gemini catalogue lists chat and embedding models together
      if (
        Array.isArray(record.supportedGenerationMethods) &&
        !record.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }
      const id = record.id || record.name || record.model;
      if (id) ids.push(id.replace(/^models\//, ""));
    }
    return ids;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** The base without a trailing `/chat/completions`, so `/models` can be appended. */
function baseUrlRoot(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/chat\/completions$/, "")
    .replace(/\/completions$/, "");
}

/**
 * Where a provider publishes its catalogue.
 *
 * Google is the exception. Its OpenAI-compatible layer implements
 * `/chat/completions` and does *not* implement `/models` - that route answers
 * 404 for every key, valid or not, which is the "Provider responded 404" a
 * pasted AI Studio key used to produce. The native catalogue lives at
 * `/v1beta/models` with the key as a query parameter, and it is the only place
 * the real list exists.
 */
function modelsUrl(baseUrl: string, apiKey: string): URL | null {
  const root = baseUrlRoot(baseUrl);

  if (/generativelanguage\.googleapis\.com/i.test(root)) {
    const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
    const key = apiKey.trim();
    if (key) url.searchParams.set("key", key);
    return url;
  }

  try {
    return new URL(`${root}/models`);
  } catch {
    return null;
  }
}

/* ----------------------------------------------------------
   voice
   ---------------------------------------------------------- */

export interface SpeakRequest {
  apiKey: string;
  voiceId: string;
  text: string;
  modelId?: string;
  stability?: number;
  similarity?: number;
}

/**
 * ElevenLabs returns raw audio. It goes back as base64 because the IPC
 * bridge serialises JSON and a 200 KB ArrayBuffer survives that round trip
 * badly; base64 is 33% larger and always arrives intact.
 */
export async function speak(request: SpeakRequest): Promise<{ audio: string; mime: string }> {
  const key = request.apiKey.trim();
  if (!key) throw new Error("No ElevenLabs key set");
  if (!request.text.trim()) throw new Error("Nothing to say");

  const voice = request.voiceId.trim() || "21m00Tcm4TlvDq8ikWAM";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);

  try {
    const response = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
          "xi-api-key": key,
        },
        body: JSON.stringify({
          text: request.text.slice(0, 2_500),
          model_id: request.modelId || "eleven_turbo_v2_5",
          voice_settings: {
            stability: request.stability ?? 0.4,
            similarity_boost: request.similarity ?? 0.75,
            style: 0.15,
            use_speaker_boost: true,
          },
        }),
      }
    );

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `ElevenLabs ${response.status}: ${detail.slice(0, 160) || "request failed"}`
      );
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    return { audio: buffer.toString("base64"), mime: "audio/mpeg" };
  } finally {
    clearTimeout(timer);
  }
}

export interface Voice {
  id: string;
  name: string;
  labels: string;
}

export async function voices(apiKey: string): Promise<Voice[]> {
  const key = apiKey.trim();
  if (!key) return [];

  const response = await fetch("https://api.elevenlabs.io/v1/voices", {
    headers: { "xi-api-key": key },
  });
  if (!response.ok) throw new Error(`ElevenLabs ${response.status}`);

  const payload = (await response.json()) as {
    voices?: { voice_id?: string; name?: string; labels?: Record<string, string> }[];
  };

  return (payload.voices || [])
    .filter((voice) => voice.voice_id)
    .map((voice) => ({
      id: voice.voice_id as string,
      name: voice.name || "Voice",
      labels: Object.values(voice.labels || {}).slice(0, 3).join(" · "),
    }));
}
