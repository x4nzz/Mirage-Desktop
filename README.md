# Mirage Desktop

A BitChord-shaped music player for Windows, macOS and Linux, built in Liquid
Glass. YouTube Music is wired in today; SoundCloud, local files and Spotify are
on the bench.

Not a Spotify skin. Not a wrapper around the web player. A player with its own
queue, its own library and its own shell.

![status](https://img.shields.io/badge/status-0.1.0%20%C2%B7%20YouTube%20Music%20%2B%20SoundCloud-7c5cff)
![license](https://img.shields.io/badge/license-MIT-4ad9ff)

![Mirage Desktop](screenshots/home.png)

<p align="center">
  <img src="screenshots/now-playing.png" width="49%" alt="Now playing" />
  <img src="screenshots/lyrics.png" width="49%" alt="Synced lyrics" />
</p>
<p align="center">
  <img src="screenshots/search.png" width="100%" alt="Search" />
</p>

---

## What it does

- **Search and play YouTube Music and SoundCloud** through `yt-dlp` — no API
  key, no account, no quota. The binary is downloaded once into `%APPDATA%` and
  updated on demand. Both sources land in the same queue.
- **Synced lyrics** from [LRCLIB](https://lrclib.net) — active line in full
  white, sung lines held readable, click any line to seek to it.
- **A real queue** — shuffle, repeat one/all, previous restarts after three
  seconds, next skips a dead stream instead of parking on it.
- **Accent from cover** — the artwork is sampled on a canvas, bucketed by hue,
  weighted by saturation, and the winning colour tints the whole shell. A
  monochrome cover falls back to a hue derived from the title, so it is never
  grey.
- **A library that persists** — recently played and saved tracks live in
  `localStorage`, no account needed.
- **A command palette** — `Ctrl+K`, arrow keys, enter.
- **Frameless window** with its own titlebar, drag region and window controls.

---

## The material

One rule, taken from Apple's Liquid Glass guidance and from how
[Vitrine](https://github.com/meownyaaa/vitrine) and
[chroma.pq](https://github.com/meownyaaa/chroma.pq) actually apply it:

> Glass belongs to the navigation and control layer. **Never to content.**

So the sidebar, the player bar and the queue are glass — they are navigation.
The library, the search results and the lyrics have no surface at all. They sit
on a blurred bed of the current album art and let the type carry them. There is
no card behind a card, no border around a pane, no second fill inside a
material.

Four backdrop modes, switchable live in Settings:

| mode | what it is |
|---|---|
| **Album art** | the cover, blurred at 96px and saturated hard. default |
| **Dimmed** | same art at a third of the brightness, for reading |
| **Solid** | near-black, no art at all |
| **Frosted** | a glass pane instead of the bed |

---

## Install

Requires Node 20+ and a modern Windows/macOS/Linux desktop.

```bash
git clone https://github.com/x4nzz/Mirage-Desktop
cd Mirage-Desktop
npm install
npm run dev
```

The first launch downloads `yt-dlp` (~30 MB) into the app's user data folder.
That download is the only setup step, and it happens in the background while the
window opens.

Build a distributable:

```bash
npm run build
```

---

## Keyboard

| key | action |
|---|---|
| `Space` | play / pause |
| `←` `→` | seek 5 seconds |
| `Ctrl+←` `Ctrl+→` | previous / next track |
| `M` | mute |
| `S` | shuffle |
| `R` | cycle repeat |
| `Ctrl+K` | command palette |
| `Esc` | close the overlay |

---

## Architecture

```
renderer      React 18 + Vite, no UI framework
              Mirage material, one store, useSyncExternalStore
──────────────────────────────────────────────────────────
main          Electron
              yt-dlp runner, LRCLIB client, IPC surface
──────────────────────────────────────────────────────────
sources       src/main/sources/
              ytmusic.ts     search() -> Track[]
              soundcloud.ts  search() -> Track[]
              index.ts       dispatch on track.source
              resolve()      Track -> StreamResult { url, expiresAt }
```

The renderer never learns where a track came from. It gets a `Track`, calls
`engine.play(track, queue)`, and the engine resolves a stream, drives an
`<audio>` element, extracts the accent and fetches lyrics.

### Why `yt-dlp` and not a JS YouTube library

Every JS YouTube client has to track the same breakage — signature deciphering,
PO tokens, age gates, format churn — and `yt-dlp` tracks it faster than all of
them. It is one binary, it is updated upstream weekly, and it returns a direct
URL that an `<audio>` element plays. The cost is a 30 MB download and a process
spawn per resolve; the stream URL is cached for four hours, so a queue of forty
tracks spawns forty processes, not forty per replay.

### Why one material per surface

The previous iteration stacked a glass pane, an opaque panel and a card fill.
Three surfaces where Apple draws one, then none. Every visible box traced back to
that. The fix is structural, not cosmetic: content has no background, controls
have all of it.

---

## Roadmap

| # | milestone | state |
|---|---|---|
| M1 | Electron shell, Mirage material, empty state | done |
| M2 | `html5` backend, YouTube Music adapter, lyrics | done |
| M3 | SoundCloud adapter | done |
| M4 | Local files + SQLite index with FTS5 | next |
| M5 | Spotify (Web Playback SDK, Premium) | planned |
| M6 | Module loader for third-party adapters | planned |

The contracts for M4–M6 are in [`docs/APP.md`](https://github.com/x4nzz/Mirage-PC/blob/main/docs/APP.md)
— the adapter interface, the `TrackRef` shape, the backend state machine and
the module manifest format. The live ones are
[`src/shared/types.ts`](src/shared/types.ts) and
[`src/main/sources/index.ts`](src/main/sources/index.ts).

---

## Notes

- **Premium is not required.** YouTube Music through `yt-dlp` needs no account.
  Spotify will, when that adapter lands — there is no free Spotify stream API.
- **Stream URLs expire.** They are cached for four hours and re-resolved
  transparently on failure.
- **This is a client, not a downloader.** Nothing is written to disk except the
  `yt-dlp` binary and `localStorage`.

---

## License

MIT. See [LICENSE](LICENSE).
