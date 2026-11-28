import { contextBridge, ipcRenderer } from "electron";
import type {
  EngineInfo,
  LocalLibraryState,
  LyricsResult,
  SourceInfo,
  StreamResult,
  Track,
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

  stream: (track: Track): Promise<StreamResult> => ipcRenderer.invoke("stream", track),

  lyrics: (title: string, artist: string, durationMs: number): Promise<LyricsResult> =>
    ipcRenderer.invoke("lyrics", title, artist, Number(durationMs) || 0),

  artwork: (track: Track): Promise<string | null> => ipcRenderer.invoke("artwork", track),

  artworkBatch: (tracks: Track[]): Promise<Record<string, string>> =>
    ipcRenderer.invoke("artwork:batch", tracks),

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
