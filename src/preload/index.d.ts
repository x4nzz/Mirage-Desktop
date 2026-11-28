import type {
  EngineInfo,
  LocalLibraryState,
  LyricsResult,
  SourceInfo,
  StreamResult,
  Track,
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
      lyrics(title: string, artist: string, durationMs: number): Promise<LyricsResult>;
      artwork(track: Track): Promise<string | null>;
      artworkBatch(tracks: Track[]): Promise<Record<string, string>>;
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
