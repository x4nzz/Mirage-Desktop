/**
 * Types shared by main, preload and renderer.
 *
 * This file must never import electron, node or DOM APIs: it is compiled
 * into all three targets.
 */

export type SourceId = "ytmusic" | "soundcloud" | "local" | "spotify";

export interface Track {
  /** stable inside the adapter: video id, soundcloud id, file hash */
  id: string;
  source: SourceId;
  title: string;
  artists: string[];
  album?: string;
  durationMs: number;
  /** adapter art - always present, always cheap (a CDN thumbnail) */
  artUrl: string;
  /**
   * square, high-resolution art from the artwork resolver. `artUrl` stays
   * as the fallback so a resolver miss never leaves a hole.
   */
  artHi?: string;
  /** the same cover at 1000px, only resolved for the track on screen */
  artFull?: string;
  /** the page the adapter resolved this from - kept so resolve() is cheap */
  url: string;
}

export interface StreamResult {
  url: string;
  /** epoch ms. yt-dlp links live roughly six hours. */
  expiresAt: number;
  /**
   * The URL is an HLS manifest, not a file. `<audio>` cannot play an m3u8 on
   * its own - SoundCloud answers with one for every track - so the renderer
   * has to hand it to a manifest loader.
   */
  hls?: boolean;
}

/**
 * A track that will never play - a DRM-locked SoundCloud upload, a video that
 * was deleted between the search and the click. It is not a transport error,
 * so the queue skips past it instead of parking on a toast.
 */
export interface StreamFailure {
  unplayable: true;
  reason: string;
}

export type StreamReply = StreamResult | StreamFailure;

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface LyricsResult {
  synced: boolean;
  lines: LyricLine[];
  source: string;
}

export interface EngineInfo {
  version: string;
}

/** what the source registry hands the renderer */
export interface SourceInfo {
  id: SourceId;
  label: string;
  /** true when the adapter can answer a query right now */
  ready: boolean;
  /** one line, sentence case, shown in settings */
  note: string;
}

export interface LocalLibraryState {
  folder: string | null;
  tracks: number;
  scanning: boolean;
}

/** the three sizes the UI actually paints, so the CDN is never asked for more */
export type ArtSize = "thumb" | "grid" | "full";

export interface ArtCacheStats {
  files: number;
  bytes: number;
}

/* ----------------------------------------------------------
   the DJ
   ---------------------------------------------------------- */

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

export interface ChatToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ChatReply {
  content: string;
  toolCalls: ChatToolCall[];
  model: string;
  usage?: { prompt: number; completion: number };
}

export interface SpeakRequest {
  apiKey: string;
  voiceId: string;
  text: string;
  modelId?: string;
  stability?: number;
  similarity?: number;
}

export interface Voice {
  id: string;
  name: string;
  labels: string;
}

/* ----------------------------------------------------------
   Discord presence
   ---------------------------------------------------------- */

export interface RpcConfig {
  enabled: boolean;
  /** the Discord application's snowflake - its name and art show in the card */
  clientId: string;
  showTimestamps: boolean;
  showButtons: boolean;
  /** templates: {title} {artist} {album} {source} {position} */
  detailsTemplate: string;
  stateTemplate: string;
  largeImage: "album" | "app";
}

export interface RpcStatus {
  connected: boolean;
  detail: string;
}

export interface RpcActivity {
  details?: string;
  state?: string;
  startTimestamp?: number;
  endTimestamp?: number;
  largeImage?: string;
  largeText?: string;
  smallImage?: string;
  smallText?: string;
  buttons?: { label: string; url: string }[];
}

/* ----------------------------------------------------------
   Accounts
   ---------------------------------------------------------- */

export type AccountProvider = "youtube" | "soundcloud" | "spotify";

export interface AccountState {
  provider: AccountProvider;
  label: string;
  /** a signed-in session exists for this provider */
  connected: boolean;
  /** display name if the provider exposed one, otherwise a placeholder */
  name: string;
  /** epoch ms of the last successful sign-in, 0 if never */
  since: number;
}

/** A playlist as it appears in the Spotify library list. */
export interface SpotifyPlaylist {
  id: string;
  name: string;
  trackCount: number;
  artUrl: string;
}
