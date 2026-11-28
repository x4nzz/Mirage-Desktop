import type {
  AccountProvider,
  AccountState,
  ArtCacheStats,
  ArtSize,
  ChatReply,
  ChatRequest,
  EngineInfo,
  LocalLibraryState,
  LyricsResult,
  RpcActivity,
  RpcStatus,
  SourceInfo,
  SpotifyPlaylist,
  SpeakRequest,
  StreamReply,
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

      /** The signed-in Spotify library. Empty when nobody is signed in. */
      spotifyLibrary(): Promise<{ tracks: Track[]; playlists: SpotifyPlaylist[] }>;

      spotifyPlaylist(id: string): Promise<Track[]>;
      stream(track: Track): Promise<StreamReply>;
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
        models(baseUrl: string, apiKey: string): Promise<string[]>;
      };
      rpc: {
        start(clientId: string): Promise<RpcStatus>;
        stop(): Promise<RpcStatus>;
        update(activity: RpcActivity | null): Promise<RpcStatus>;
        status(): Promise<RpcStatus>;
      };
      engine: {
        health(): Promise<{ version: string; ageDays: number; path: string }>;
        repair(): Promise<{ ok: boolean; version: string; detail: string }>;
      };
      accounts: {
        list(): Promise<AccountState[]>;
        connect(provider: AccountProvider): Promise<AccountState[]>;
        disconnect(provider: AccountProvider): Promise<AccountState[]>;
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
