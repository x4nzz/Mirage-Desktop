/**
 * The provider table.
 *
 * Every hosted model worth using now speaks the OpenAI chat-completions
 * shape, so "bring your own key" is really just a base URL and a model id.
 * The friction is knowing which pair belongs together - paste a Groq key
 * into a form that defaults to OpenAI and you get a 401 that says nothing
 * useful.
 *
 * So the provider is inferred instead of asked for:
 *
 *   1. an API key prefix is unambiguous (gsk_ is Groq, sk-or- is
 *      OpenRouter, xai- is xAI) and wins outright
 *   2. otherwise the host of the base URL decides
 *   3. otherwise it is a custom endpoint and nothing is assumed
 *
 * `recommended` is the model this app wants for tool-calling: fast enough
 * that the DJ answers before the song changes, and reliable enough that it
 * actually emits a tool call instead of describing one.
 */

export interface AiProvider {
  id: string;
  label: string;
  /** fragment matched against the base URL host */
  host: string;
  baseUrl: string;
  /** the model this app prefers for this provider */
  recommended: string;
  /** a short ladder, recommended first - used when /models is unavailable */
  models: string[];
  /** key prefixes that identify this provider on their own */
  keyPrefixes?: string[];
  local?: boolean;
}

export const AI_PROVIDERS: AiProvider[] = [
  {
    id: "openai",
    label: "OpenAI",
    host: "api.openai.com",
    baseUrl: "https://api.openai.com/v1",
    recommended: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o4-mini"],
    keyPrefixes: ["sk-proj-", "sk-svcacct-"],
  },
  {
    id: "groq",
    label: "Groq",
    host: "api.groq.com",
    baseUrl: "https://api.groq.com/openai/v1",
    recommended: "llama-3.3-70b-versatile",
    models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "openai/gpt-oss-120b",
      "qwen/qwen3-32b",
    ],
    keyPrefixes: ["gsk_"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    host: "openrouter.ai",
    baseUrl: "https://openrouter.ai/api/v1",
    recommended: "openai/gpt-4o-mini",
    models: [
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.3-70b-instruct",
    ],
    keyPrefixes: ["sk-or-"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    host: "api.deepseek.com",
    baseUrl: "https://api.deepseek.com/v1",
    recommended: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "xai",
    label: "xAI",
    host: "api.x.ai",
    baseUrl: "https://api.x.ai/v1",
    recommended: "grok-2-latest",
    models: ["grok-2-latest", "grok-beta"],
    keyPrefixes: ["xai-"],
  },
  {
    id: "mistral",
    label: "Mistral",
    host: "api.mistral.ai",
    baseUrl: "https://api.mistral.ai/v1",
    recommended: "mistral-large-latest",
    models: ["mistral-large-latest", "mistral-small-latest", "open-mistral-nemo"],
  },
  {
    id: "together",
    label: "Together",
    host: "api.together.xyz",
    baseUrl: "https://api.together.xyz/v1",
    recommended: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    models: [
      "meta-llama/Llama-3.3-70B-Instruct-Turbo",
      "Qwen/Qwen2.5-72B-Instruct-Turbo",
      "mistralai/Mixtral-8x7B-Instruct-v0.1",
    ],
  },
  {
    id: "cerebras",
    label: "Cerebras",
    host: "api.cerebras.ai",
    baseUrl: "https://api.cerebras.ai/v1",
    recommended: "llama-3.3-70b",
    models: ["llama-3.3-70b", "llama3.1-8b"],
    keyPrefixes: ["csk-"],
  },
  {
    id: "fireworks",
    label: "Fireworks",
    host: "api.fireworks.ai",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    recommended: "accounts/fireworks/models/llama-v3p3-70b-instruct",
    models: ["accounts/fireworks/models/llama-v3p3-70b-instruct"],
    keyPrefixes: ["fw_"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    host: "generativelanguage.googleapis.com",
    // Google's OpenAI-compatible layer. The bare host is the native API and
    // does not speak this shape, so `/v1beta/openai` is part of the base.
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    recommended: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    keyPrefixes: ["AIza"],
  },
  {
    id: "ollama",
    label: "Ollama",
    host: "localhost:11434",
    baseUrl: "http://localhost:11434/v1",
    recommended: "llama3.2",
    models: ["llama3.2", "qwen2.5", "mistral"],
    local: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    host: "localhost:1234",
    baseUrl: "http://localhost:1234/v1",
    recommended: "local-model",
    models: ["local-model"],
    local: true,
  },
];

/** Anything not in the table. No assumptions, no model guess. */
export const CUSTOM_PROVIDER: AiProvider = {
  id: "custom",
  label: "Custom endpoint",
  host: "",
  baseUrl: "",
  recommended: "",
  models: [],
};

function hostOf(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).host.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

/**
 * Key prefixes are checked before the URL because a user who pastes a key
 * into an empty form is telling us the provider more reliably than the
 * placeholder base URL is.
 */
export function detectProvider(baseUrl: string, apiKey = ""): AiProvider {
  const key = apiKey.trim();

  if (key) {
    for (const provider of AI_PROVIDERS) {
      if (provider.keyPrefixes?.some((prefix) => key.startsWith(prefix))) {
        return provider;
      }
    }
    // a bare `sk-` is OpenAI's own shape and nothing else uses it
    if (/^sk-[A-Za-z0-9]{20,}$/.test(key)) {
      return AI_PROVIDERS[0];
    }
  }

  const host = hostOf(baseUrl);
  if (host) {
    for (const provider of AI_PROVIDERS) {
      if (host.includes(provider.host)) return provider;
    }
  }

  return CUSTOM_PROVIDER;
}

/** The model to select when the provider changes and the user has no opinion. */
export function recommendedModel(baseUrl: string, apiKey = ""): string {
  return detectProvider(baseUrl, apiKey).recommended;
}

/**
 * Model ids from a live /models call arrive in provider order, which is
 * usually newest-last and full of embeddings and audio models the DJ cannot
 * use. Rank them so the ones that can actually hold a tool loop float up.
 */
const TOOL_CAPABLE = [
  "gpt-4o",
  "gpt-4.1",
  "gpt-5",
  "o4",
  "claude",
  "llama-3.3",
  "llama-3.1-70b",
  "qwen",
  "deepseek-chat",
  "grok",
  "mistral-large",
  "gemini-2",
  "gemini-1.5-flash",
];

const NOT_CHAT = [
  "embed",
  "whisper",
  "tts",
  "dall-e",
  "moderation",
  "audio",
  "image",
  "rerank",
  "guard",
  "vision-preview",
];

export function rankModels(ids: string[], provider: AiProvider): string[] {
  const seen = new Set<string>();
  const usable = ids.filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    const lower = id.toLowerCase();
    return !NOT_CHAT.some((marker) => lower.includes(marker));
  });

  const score = (id: string): number => {
    const lower = id.toLowerCase();
    let value = 0;
    if (id === provider.recommended) value += 100;
    if (TOOL_CAPABLE.some((marker) => lower.includes(marker))) value += 20;
    if (lower.includes("mini") || lower.includes("flash") || lower.includes("instant")) {
      value += 6;
    }
    return value;
  };

  return usable.sort((a, b) => score(b) - score(a) || a.localeCompare(b));
}
