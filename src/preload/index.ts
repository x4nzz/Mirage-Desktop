import { contextBridge, ipcRenderer } from "electron";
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

  stream: (track: Track): Promise<StreamReply> => ipcRenderer.invoke("stream", track),

  /** warm a stream without waiting for it - the engine calls this on hover */
  prefetch: (track: Track): Promise<boolean> => ipcRenderer.invoke("stream:prefetch", track),

  lyrics: (title: string, artist: string, durationMs: number): Promise<LyricsResult> =>
    ipcRenderer.invoke("lyrics", title, artist, Number(durationMs) || 0),

  artwork: (track: Track, size: ArtSize = "full"): Promise<string | null> =>
    ipcRenderer.invoke("artwork", track, size),

  artworkBatch: (tracks: Track[], size: ArtSize = "grid"): Promise<Record<string, string>> =>
    ipcRenderer.invoke("artwork:batch", tracks, size),

  artStats: (): Promise<ArtCacheStats> => ipcRenderer.invoke("art:stats"),
  clearArt: (): Promise<ArtCacheStats> => ipcRenderer.invoke("art:clear"),

  ai: {
    chat: (request: ChatRequest): Promise<ChatReply> => ipcRenderer.invoke("ai:chat", request),
    speak: (request: SpeakRequest): Promise<{ audio: string; mime: string }> =>
      ipcRenderer.invoke("ai:speak", request),
    voices: (apiKey: string): Promise<Voice[]> => ipcRenderer.invoke("ai:voices", apiKey),
    models: (baseUrl: string, apiKey: string): Promise<string[]> =>
      ipcRenderer.invoke("ai:models", { baseUrl, apiKey }),
  },

  rpc: {
    start: (clientId: string): Promise<RpcStatus> => ipcRenderer.invoke("rpc:start", clientId),
    stop: (): Promise<RpcStatus> => ipcRenderer.invoke("rpc:stop"),
    update: (activity: RpcActivity | null): Promise<RpcStatus> =>
      ipcRenderer.invoke("rpc:update", activity),
    status: (): Promise<RpcStatus> => ipcRenderer.invoke("rpc:status"),
  },

  engine: {
    health: (): Promise<{ version: string; ageDays: number; path: string }> =>
      ipcRenderer.invoke("engine:health"),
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

  engineInfo: (): Promise<EngineInfo> => ipcRenderer.invoke("engine:info"),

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
