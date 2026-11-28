import type { Track } from "../../../shared/types";
import { engine } from "./engine";

/**
 * Desktop context menus.
 *
 * A right-click is the fastest path to an action and the one thing that makes
 * an Electron app feel like a program rather than a web page. The menu is a
 * single overlay owned by the app, positioned at the pointer, closed by
 * Escape, a scroll, a resize or any click outside it.
 *
 * Items are plain data so a caller can add a section without inventing a new
 * component: a label, an optional shortcut hint, a danger flag, and a handler.
 */

export interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}

export interface MenuSection {
  items: MenuItem[];
}

export interface MenuState {
  open: boolean;
  x: number;
  y: number;
  sections: MenuSection[];
}

const CLOSED: MenuState = { open: false, x: 0, y: 0, sections: [] };

class MenuStore {
  private state: MenuState = CLOSED;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MenuState => this.state;

  private set(state: MenuState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  openAt(x: number, y: number, sections: MenuSection[]): void {
    // keep the menu inside the window: it is a fixed overlay, and a menu that
    // opens half off-screen on the last row of a long list is worse than none
    const width = 236;
    const height = Math.min(
      420,
      sections.reduce((sum, section) => sum + section.items.length * 30 + 10, 8)
    );
    const left = Math.min(x, window.innerWidth - width - 8);
    const top = Math.min(y, window.innerHeight - height - 8);
    this.set({ open: true, x: Math.max(8, left), y: Math.max(8, top), sections });
  }

  close(): void {
    if (this.state.open) this.set(CLOSED);
  }

  /** Close first, then run - so a handler that opens a dialog is not fighting. */
  run(item: MenuItem): void {
    if (item.disabled) return;
    this.close();
    item.run();
  }
}

export const menu = new MenuStore();

/* ----------------------------------------------------------
   track menu
   ---------------------------------------------------------- */

/** A YouTube Music or SoundCloud track has a canonical page; local does not. */
function publicUrl(track: Track): string {
  if (track.source === "ytmusic") return `https://music.youtube.com/watch?v=${track.id}`;
  if (track.source === "soundcloud") return `https://soundcloud.com/${track.id}`;
  return track.url || "";
}

export function openTrackMenu(track: Track, event: { clientX: number; clientY: number }): void {
  const reason = engine.unavailableReason(track);
  const local = track.source === "local";
  const liked = engine.isLiked(track);

  const items: MenuItem[] = [
    {
      id: "next",
      label: "Play next",
      disabled: Boolean(reason),
      run: () => engine.playNext(track),
    },
    {
      id: "queue",
      label: "Add to queue",
      run: () => engine.append([track]),
    },
    {
      id: "like",
      label: liked ? "Remove from Liked" : "Add to Liked",
      run: () => engine.toggleLike(track),
    },
  ];

  const second: MenuItem[] = [];

  if (track.artists[0]) {
    second.push({
      id: "artist",
      label: `Go to ${track.artists[0]}`,
      run: () => void engine.openArtist(track.artists[0]),
    });
  }

  if (local) {
    second.push({
      id: "folder",
      label: "Show in folder",
      run: () => void window.mirage.revealLocal(track),
    });
  } else {
    second.push({
      id: "copy",
      label: "Copy link",
      run: () => {
        const url = publicUrl(track);
        if (url) void navigator.clipboard.writeText(url);
      },
    });
  }

  const third: MenuItem[] = [
    {
      id: "inspect",
      label: "Copy source details",
      run: () => {
        const detail = [
          `title: ${track.title}`,
          `artists: ${track.artists.join(", ")}`,
          `album: ${track.album || "-"}`,
          `source: ${track.source}`,
          `id: ${track.id}`,
          `duration: ${Math.round(track.durationMs / 1000)}s`,
          `url: ${track.url || "-"}`,
        ].join("\n");
        void navigator.clipboard.writeText(detail);
      },
    },
  ];

  if (reason) {
    third.unshift({
      id: "reason",
      label: `Unavailable: ${reason}`,
      disabled: true,
      run: () => undefined,
    });
  }

  menu.openAt(event.clientX, event.clientY, [
    { items },
    { items: second },
    { items: third },
  ]);
}
