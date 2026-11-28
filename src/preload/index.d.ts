import type {
  ArtCacheStats,
  ArtSize,
  ChatReply,
  ChatRequest,
  EngineInfo,
  LocalLibraryState,
  LyricsResult,
  SourceInfo,
  SpeakRequest,
  StreamResult,
  Track,
  Voice,
} from "../shared/types";

/**
 * Declared by hand rather than re-exported from ./index, because this file is
 * also pulled into the renderer's tsconfig and must not drag electron's types
 * (or node's) into a DOM-only compilation.
 */
declare global {
  interface Window {
    mirage: {
      search(query: string, limit?: number, source?: string): Promise<Track[]>;
      sources(): Promise<SourceInfo[]>;
      stream(track: Track): Promise<StreamResult>;
      prefetch(track: Track): Promise<boolean>;
      lyrics(title: string, artist: string, durationMs: number): Promise<LyricsResult>;
      artwork(track: Track, size?: ArtSize): Promise<string | null>;
      artworkBatch(tracks: Track[], size?: ArtSize): Promise<Record<string, string>>;
      artStats(): Promise<ArtCacheStats>;
      clearArt(): Promise<ArtCacheStats>;
      ai: {
        chat(request: ChatRequest): Promise<ChatReply>;
        speak(request: SpeakRequest): Promise<{ audio: string; mime: string }>;
        voices(apiKey: string): Promise<Voice[]>;
      };
      pickLocalFolder(): Promise<LocalLibraryState>;
      localState(): Promise<LocalLibraryState>;
      clearLocalLibrary(): Promise<LocalLibraryState>;
      engineInfo(): Promise<EngineInfo>;
      minimize(): void;
      maximize(): void;
      close(): void;
      onWindowState(handler: (maximized: boolean) => void): () => void;
    };
  }
}

export {};
