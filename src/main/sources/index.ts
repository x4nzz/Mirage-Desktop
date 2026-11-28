import type { SourceId, StreamResult, Track } from "../../shared/types";
import { resolveStream as resolveSoundCloud, search as searchSoundCloud } from "./soundcloud";
import { resolveStream as resolveYouTube, search as searchYouTube } from "./ytmusic";

/**
 * The one place that knows which adapters exist. Everything above this file
 * deals in `Track` and never branches on `track.source` - the renderer does
 * not even import this module.
 */

export interface SearchableSource {
  id: SourceId;
  label: string;
  search: (query: string, limit: number) => Promise<Track[]>;
}

const ADAPTERS: Record<string, SearchableSource> = {
  ytmusic: { id: "ytmusic", label: "YouTube Music", search: searchYouTube },
  soundcloud: { id: "soundcloud", label: "SoundCloud", search: searchSoundCloud },
};

export function searchable(): SearchableSource[] {
  return Object.values(ADAPTERS);
}

export async function search(
  query: string,
  source: SourceId,
  limit: number
): Promise<Track[]> {
  const adapter = ADAPTERS[source] || ADAPTERS.ytmusic;
  return adapter.search(query, limit);
}

export async function resolveStream(track: Track): Promise<StreamResult> {
  if (track.source === "soundcloud") return resolveSoundCloud(track);
  return resolveYouTube(track);
}
