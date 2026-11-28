import type { SourceId, SourceInfo, StreamResult, Track } from "../../shared/types";
import * as local from "./local";
import { resolveStream as resolveSoundCloud, search as searchSoundCloud } from "./soundcloud";
import { resolveStream as resolveYouTube, search as searchYouTube } from "./ytmusic";

/**
 * The registry.
 *
 * Everything above this file deals in `Track` and never branches on
 * `track.source`. Adding a provider means adding one entry here and one
 * file beside it - that is the whole plugin surface, and it is the shape
 * the module loader will formalise later.
 */

export interface SourceAdapter {
  id: SourceId;
  label: string;
  note: string;
  search: (query: string, limit: number) => Promise<Track[]>;
  resolve: (track: Track) => Promise<StreamResult>;
}

const ADAPTERS: SourceAdapter[] = [
  {
    id: "ytmusic",
    label: "YouTube Music",
    note: "Search and stream. No account, no API key.",
    search: searchYouTube,
    resolve: resolveYouTube,
  },
  {
    id: "soundcloud",
    label: "SoundCloud",
    note: "Search and stream through the same resolver.",
    search: searchSoundCloud,
    resolve: resolveSoundCloud,
  },
  {
    id: "local",
    label: "Local files",
    note: "A folder on this machine, indexed once.",
    search: local.search,
    resolve: local.resolveStream,
  },
];

export function adapterFor(source: SourceId): SourceAdapter {
  return ADAPTERS.find((adapter) => adapter.id === source) || ADAPTERS[0];
}

export async function sourceInfo(): Promise<SourceInfo[]> {
  const state = await local.state();
  return ADAPTERS.map((adapter) => {
    if (adapter.id === "local") {
      return {
        id: adapter.id,
        label: adapter.label,
        ready: state.tracks > 0,
        note: state.folder ? `${state.tracks} tracks indexed` : "No folder chosen yet.",
      };
    }
    return { id: adapter.id, label: adapter.label, ready: true, note: adapter.note };
  });
}

export async function search(
  query: string,
  source: SourceId,
  limit: number
): Promise<Track[]> {
  return adapterFor(source).search(query, limit);
}

export async function resolveStream(track: Track): Promise<StreamResult> {
  return adapterFor(track.source).resolve(track);
}
