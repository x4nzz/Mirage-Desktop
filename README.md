# Mirage Desktop

A BitChord-shaped music player for Windows, macOS and Linux, built in Liquid
Glass. YouTube Music, SoundCloud and a folder on your own disk, in one queue.

Not a Spotify skin. Not a wrapper around the web player. A player with its own
queue, its own library and its own shell.

![status](https://img.shields.io/badge/status-0.2.0%20%C2%B7%20three%20sources%20%C2%B7%20animated%20art-7c5cff)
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

- **Three sources, one queue.** YouTube Music and SoundCloud through `yt-dlp` —
  no API key, no account, no quota. Local files through a tag reader with no
  native dependency. Any of them drops into the same play order.
- **Square artwork, not a video still.** YouTube hands back a 16:9 thumbnail and
  a title like `Frank Ocean - Nights (Official Video)`. Mirage scores that
  against Deezer, iTunes and the Cover Art Archive on title, artist and
  duration, and only replaces the thumbnail when the match is good enough. A
  wrong cover is worse than none, so a weak match loses.
- **The cover moves.** Opening a track fullscreen drifts the art on a 54 second
  Ken Burns alternate, and a skip crossfades one plate under the next — no white
  flash, no snap. The blurred bed behind it crossfades the same way.
- **Lyrics from four providers at once.** LRCLIB, NetEase, Kugou and
  `lyrics.ovh` are asked in parallel. The sheet whose last timestamp lands
  nearest the end of the track wins, which is what separates a real sync from a
  two-line joke. Click any line to seek to it.
- **Local files that stay yours.** Point it at a folder and it reads ID3v2.3/2.4,
  FLAC Vorbis comments and MP4 atoms directly — title, artist, album, duration,
  cover — then writes an index. No ffmpeg, no native module, no upload.
- **Accent from cover.** The artwork is sampled on a canvas, bucketed by hue,
  weighted by saturation, and the winning colour tints the shell. A monochrome
  cover falls back to a hue derived from the title, so it is never grey.
- **A real queue** — shuffle, repeat one/all, previous restarts after three
  seconds, next skips a dead stream instead of parking on it.
- **A command palette** — `Ctrl+K`, arrow keys, enter.
- **Frameless window** with its own titlebar, drag region and window controls.

---

## Install

Requires Node 20+ and a modern Windows/macOS/Linux desktop.

```bash
git clone https://github.com/x4nzz/Mirage-Desktop
cd Mirage-Desktop
npm install
npm run dev
```

### If `npm` refuses to run on Windows

PowerShell blocks `npm.ps1` by default on a fresh profile, and the error reads:

```
npm.ps1 cannot be loaded because running scripts is disabled on this system.
```

Two ways around it. The permanent one:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Or skip PowerShell entirely for this session and call the `.cmd` shim:

```powershell
npm.cmd install
npm.cmd run dev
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
| `L` | toggle cover / lyrics in the fullscreen view |
| `Ctrl+K` | command palette |
| `Esc` | close the overlay |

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

## Architecture

```
renderer      React 18 + Vite, no UI framework
              one store, useSyncExternalStore, no router
──────────────────────────────────────────────────────────
main          Electron
              yt-dlp runner · artwork resolver · lyrics chain
              tag reader · mirage:// protocol · IPC surface
──────────────────────────────────────────────────────────
sources       src/main/sources/
              ytmusic.ts     search() -> Track[]
              soundcloud.ts  search() -> Track[]
              local.ts       scan, index, serve
              index.ts       registry + dispatch on track.source
              resolve()      Track -> StreamResult { url, expiresAt }
```

The renderer never learns where a track came from. It gets a `Track`, calls
`engine.play(track, queue)`, and the engine resolves a stream, drives an
`<audio>` element, extracts the accent, hydrates the artwork and fetches lyrics.

### Why `yt-dlp` and not a JS YouTube library

Every JS YouTube client has to track the same breakage — signature deciphering,
PO tokens, age gates, format churn — and `yt-dlp` tracks it faster than all of
them. It is one binary, it is updated upstream weekly, and it returns a direct
URL that an `<audio>` element plays. The cost is a 30 MB download and a process
spawn per resolve; the stream URL is cached for four hours, so a queue of forty
tracks spawns forty processes, not forty per replay.

SoundCloud goes through the same binary for the same reason: the public v2 API
needs a `client_id` that rotates without notice.

### Why a custom `mirage://` protocol for local files

`file://` is blocked by the renderer's CSP and, if you punch a hole in the CSP
for it, turns every `src` in the app into an arbitrary-read primitive. Instead
the main process registers a privileged scheme with two hosts:

```
mirage://local/<id>   an audio file the library indexed
mirage://cover/<id>   a cover extracted from that file
```

Neither accepts a path. The renderer asks for an id it was handed; the main
process maps that id back to a path it chose. A guessed id is a 404. The handler
speaks HTTP range requests, so seeking inside a local FLAC works.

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
| M4 | Local files, tag reader, artwork + lyrics resolvers | done |
| M5 | Spotify (Web Playback SDK, Premium) | next |
| M6 | Module loader for third-party adapters | planned |

The longer contracts are in
[`docs/APP.md`](https://github.com/x4nzz/Mirage-PC/blob/main/docs/APP.md) — the
adapter interface, the backend state machine and the module manifest format. The
live ones are [`src/shared/types.ts`](src/shared/types.ts) and
[`src/main/sources/index.ts`](src/main/sources/index.ts).

---

## Notes

- **Premium is not required.** YouTube Music through `yt-dlp` needs no account.
  Spotify will, when that adapter lands — there is no free Spotify stream API.
- **Stream URLs expire.** They are cached for four hours and re-resolved
  transparently on failure.
- **Artwork can miss.** The resolver is deliberately conservative: if Deezer,
  iTunes and the Cover Art Archive all score under 0.62 against the track, the
  original thumbnail stays. That is the intended outcome, not a bug.
- **This is a client, not a downloader.** Nothing is written to disk except the
  `yt-dlp` binary, the artwork and lyric caches, the local index and
  `localStorage`.

---

## License

MIT. See [LICENSE](LICENSE).
