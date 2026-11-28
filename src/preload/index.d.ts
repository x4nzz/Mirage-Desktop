import type {
  AccountProvider,
  AccountState,
  ArtSize,
  ArtistProfile,
  ChatReply,
  ChatRequest,
  EngineInfo,
  EngineHealth,
  FollowedArtist,
  LocalLibraryState,
  LyricsResult,
  RpcActivity,
  RpcStatus,
  SourceInfo,
  SpotifyPlaylist,
  SpeakRequest,
  SecretId,
  SecretState,
  StreamReply,
  Track,
  Voice,
  YtPlaylist,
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
      spotifyArtists(): Promise<string[]>;

      /** The signed-in YouTube Music account. Empty when nobody is signed in. */
      ytStatus(): Promise<{ signedIn: boolean }>;
      ytLiked(): Promise<Track[]>;
      ytPlaylists(): Promise<YtPlaylist[]>;
      ytPlaylist(id: string): Promise<Track[]>;
      ytArtists(): Promise<FollowedArtist[]>;

      /** The signed-in SoundCloud account, read from the same cookie jar. */
      scStatus(): Promise<{ signedIn: boolean }>;
      scLiked(): Promise<Track[]>;
      scPlaylists(): Promise<YtPlaylist[]>;
      scPlaylist(id: string): Promise<Track[]>;
      scArtists(): Promise<FollowedArtist[]>;

      stream(track: Track, fresh?: boolean): Promise<StreamReply>;
      prefetch(track: Track): Promise<boolean>;
      /** the provider's own Up Next list for a seed track, minus `exclude` */
      radio(seed: Track, exclude: string[]): Promise<Track[]>;
      lyrics(title: string, artist: string, durationMs: number): Promise<LyricsResult>;
      artwork(track: Track, size?: ArtSize): Promise<string | null>;
      artworkBatch(tracks: Track[], size?: ArtSize): Promise<Record<string, string>>;
      /** portrait + discography for an artist page */
      artist(name: string): Promise<ArtistProfile>;
      ai: {
        chat(request: ChatRequest): Promise<ChatReply>;
        speak(request: SpeakRequest): Promise<{ audio: string; mime: string }>;
        voices(apiKey: string): Promise<Voice[]>;
        models(baseUrl: string, apiKey: string): Promise<string[]>;
      };
      /** provider keys: presence only, the value never comes back */
      secrets: {
        state(): Promise<SecretState>;
        set(id: SecretId, value: string): Promise<SecretState>;
        clear(id: SecretId): Promise<SecretState>;
      };
      rpc: {
        start(clientId: string): Promise<RpcStatus>;
        stop(): Promise<RpcStatus>;
        update(activity: RpcActivity | null): Promise<RpcStatus>;
        status(): Promise<RpcStatus>;
      };
      engine: {
        health(): Promise<EngineHealth>;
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
      revealLocal(track: Track): Promise<boolean>;
      importLocalFiles(files: File[]): Promise<LocalLibraryState>;
      engineInfo(): Promise<EngineInfo>;
      appVersion(): Promise<string>;
      appInfo(): Promise<{
        version: string;
        electron: string;
        chromium: string;
        node: string;
      }>;
      openUrl(url: string): Promise<boolean>;
      minimize(): void;
      maximize(): void;
      close(): void;
      onWindowState(handler: (maximized: boolean) => void): () => void;
    };
  }
}

export {};
