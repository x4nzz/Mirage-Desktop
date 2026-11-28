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
  artUrl: string;
  /** the page the adapter resolved this from - kept so resolve() is cheap */
  url: string;
}

export interface StreamResult {
  url: string;
  /** epoch ms. yt-dlp links live roughly six hours. */
  expiresAt: number;
}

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
