import { contextBridge, ipcRenderer, webUtils } from "electron";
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
 * The renderer gets this object and nothing else. No node, no ipcRenderer,
 * no module loading - every privileged operation is a named channel that the
 * main process validates.
 */
const api = {
  search: (query: string, limit?: number, source?: string): Promise<Track[]> =>
    ipcRenderer.invoke("search", String(query ?? ""), Number(limit) || 24, source),

  sources: (): Promise<SourceInfo[]> => ipcRenderer.invoke("sources"),

  /** The signed-in Spotify library. Empty when nobody is signed in. */
  spotifyLibrary: (): Promise<{ tracks: Track[]; playlists: SpotifyPlaylist[] }> =>
    ipcRenderer.invoke("spotify:library"),

  spotifyPlaylist: (id: string): Promise<Track[]> =>
    ipcRenderer.invoke("spotify:playlist", id),
  spotifyArtists: (): Promise<string[]> => ipcRenderer.invoke("spotify:artists"),

  /** The signed-in YouTube Music account. Empty when nobody is signed in. */
  ytStatus: (): Promise<{ signedIn: boolean }> => ipcRenderer.invoke("yt:status"),
  ytLiked: (): Promise<Track[]> => ipcRenderer.invoke("yt:liked"),
  ytPlaylists: (): Promise<YtPlaylist[]> => ipcRenderer.invoke("yt:playlists"),
  ytPlaylist: (id: string): Promise<Track[]> => ipcRenderer.invoke("yt:playlist", id),
  ytArtists: (): Promise<FollowedArtist[]> => ipcRenderer.invoke("yt:artists"),

  scStatus: (): Promise<{ signedIn: boolean }> => ipcRenderer.invoke("sc:status"),
  scLiked: (): Promise<Track[]> => ipcRenderer.invoke("sc:liked"),
  scPlaylists: (): Promise<YtPlaylist[]> => ipcRenderer.invoke("sc:playlists"),
  scPlaylist: (id: string): Promise<Track[]> => ipcRenderer.invoke("sc:playlist", id),
  scArtists: (): Promise<FollowedArtist[]> => ipcRenderer.invoke("sc:artists"),

  stream: (track: Track, fresh?: boolean): Promise<StreamReply> =>
    ipcRenderer.invoke("stream", track, fresh),

  /** warm a stream without waiting for it - the engine calls this on hover */
  prefetch: (track: Track): Promise<boolean> => ipcRenderer.invoke("stream:prefetch", track),

  /**
   * The provider's own "Up Next" list for a seed track, minus anything the
   * caller has already queued. Used when the queue runs dry.
   */
  radio: (seed: Track, exclude: string[]): Promise<Track[]> =>
    ipcRenderer.invoke("radio", seed, exclude),

  lyrics: (title: string, artist: string, durationMs: number): Promise<LyricsResult> =>
    ipcRenderer.invoke("lyrics", title, artist, Number(durationMs) || 0),

  artwork: (track: Track, size: ArtSize = "full"): Promise<string | null> =>
    ipcRenderer.invoke("artwork", track, size),

  artworkBatch: (tracks: Track[], size: ArtSize = "grid"): Promise<Record<string, string>> =>
    ipcRenderer.invoke("artwork:batch", tracks, size),

  /** portrait + discography for an artist page */
  artist: (name: string): Promise<ArtistProfile> => ipcRenderer.invoke("artist:profile", name),

  ai: {
    chat: (request: ChatRequest): Promise<ChatReply> => ipcRenderer.invoke("ai:chat", request),
    speak: (request: SpeakRequest): Promise<{ audio: string; mime: string }> =>
      ipcRenderer.invoke("ai:speak", request),
    voices: (apiKey: string): Promise<Voice[]> => ipcRenderer.invoke("ai:voices", apiKey),
    models: (baseUrl: string, apiKey: string): Promise<string[]> =>
      ipcRenderer.invoke("ai:models", { baseUrl, apiKey }),
  },

  /**
   * Provider keys. The renderer can write one and ask whether one exists; it
   * can never read one back. The value is encrypted by the OS keychain and
   * substituted into AI requests in the main process.
   */
  secrets: {
    state: (): Promise<SecretState> => ipcRenderer.invoke("secrets:state"),
    set: (id: SecretId, value: string): Promise<SecretState> =>
      ipcRenderer.invoke("secrets:set", id, value),
    clear: (id: SecretId): Promise<SecretState> => ipcRenderer.invoke("secrets:clear", id),
  },

  rpc: {
    start: (clientId: string): Promise<RpcStatus> => ipcRenderer.invoke("rpc:start", clientId),
    stop: (): Promise<RpcStatus> => ipcRenderer.invoke("rpc:stop"),
    update: (activity: RpcActivity | null): Promise<RpcStatus> =>
      ipcRenderer.invoke("rpc:update", activity),
    status: (): Promise<RpcStatus> => ipcRenderer.invoke("rpc:status"),
  },

  engine: {
    health: (): Promise<EngineHealth> => ipcRenderer.invoke("engine:health"),
    repair: (): Promise<{ ok: boolean; version: string; detail: string }> =>
      ipcRenderer.invoke("engine:repair"),
  },

  accounts: {
    list: (): Promise<AccountState[]> => ipcRenderer.invoke("accounts:list"),
    connect: (provider: AccountProvider): Promise<AccountState[]> =>
      ipcRenderer.invoke("accounts:connect", provider),
    disconnect: (provider: AccountProvider): Promise<AccountState[]> =>
      ipcRenderer.invoke("accounts:disconnect", provider),
  },

  pickLocalFolder: (): Promise<LocalLibraryState> => ipcRenderer.invoke("local:pick"),
  localState: (): Promise<LocalLibraryState> => ipcRenderer.invoke("local:state"),
  clearLocalLibrary: (): Promise<LocalLibraryState> => ipcRenderer.invoke("local:clear"),
  /** open the containing folder for a local track, in the OS file manager */
  revealLocal: (track: Track): Promise<boolean> => ipcRenderer.invoke("local:reveal", track),
  /**
   * Turn dropped File objects into paths and index them.
   *
   * A sandboxed renderer cannot read `File.path`, and `webUtils` is the only
   * supported way across that line. Bytes never travel: only the path list.
   */
  importLocalFiles: (files: File[]): Promise<LocalLibraryState> =>
    ipcRenderer.invoke(
      "local:import",
      files
        .map((file) => {
          try {
            return webUtils.getPathForFile(file);
          } catch {
            return "";
          }
        })
        .filter(Boolean)
    ),

  engineInfo: (): Promise<EngineInfo> => ipcRenderer.invoke("engine:info"),
  appVersion: (): Promise<string> => ipcRenderer.invoke("app:version"),
  appInfo: (): Promise<{ version: string; electron: string; chromium: string; node: string }> =>
    ipcRenderer.invoke("app:info"),
  openUrl: (url: string): Promise<boolean> => ipcRenderer.invoke("app:open-url", url),

  minimize: (): void => ipcRenderer.send("window:minimize"),
  maximize: (): void => ipcRenderer.send("window:maximize"),
  close: (): void => ipcRenderer.send("window:close"),

  onWindowState: (handler: (maximized: boolean) => void): (() => void) => {
    const listener = (_event: unknown, maximized: boolean): void =>
      handler(Boolean(maximized));
    ipcRenderer.on("window:state", listener);
    return () => {
      ipcRenderer.removeListener("window:state", listener);
    };
  },
};

export type MirageApi = typeof api;

contextBridge.exposeInMainWorld("mirage", api);
