# Mirage Desktop

A BitChord-shaped music player for the desktop. YouTube Music, SoundCloud, a
folder on your own disk and your Spotify library, in one queue, built in
Liquid Glass.

![status](https://img.shields.io/badge/version-0.7.0-7c5cff)
![license](https://img.shields.io/badge/license-MIT-4ad9ff)

![Mirage Desktop](screenshots/home.png)

<p align="center">
  <img src="screenshots/now-playing.png" width="49%" alt="Now playing" />
  <img src="screenshots/lyrics.png" width="49%" alt="Synced lyrics" />
</p>

<p align="center">
  <img src="screenshots/playback.png" width="49%" alt="Playback settings" />
  <img src="screenshots/discord.png" width="49%" alt="Discord presence" />
</p>

<p align="center">
  <img src="screenshots/search.png" width="49%" alt="Search" />
  <img src="screenshots/library.png" width="49%" alt="Library" />
</p>

<p align="center">
  <img src="screenshots/artist.png" width="49%" alt="Artist page" />
  <img src="screenshots/playlist.png" width="49%" alt="Playlist page" />
</p>

<p align="center">
  <img src="screenshots/dj.png" width="49%" alt="Mirage DJ" />
</p>

## What it does

- **Four sources, one queue.** YouTube Music through InnerTube in-process, with
  `yt-dlp` behind it. SoundCloud through its own web API - a search lands in
  ~300 ms warm against the two seconds a `scsearch` costs - with `yt-dlp` behind
  that for anything the API refuses. Local files through a tag reader with no
  native dependency. Your Spotify library, played from YouTube.
- **A real audio graph, not one `<audio>` tag.** Two decks share a fixed
  pipeline - ten biquad filters, a loudness trim, a soft limiter, a master gain.
  A track change is a fader move, so a crossfade is possible at all.
- **Gapless, and crossfaded if you want it.** The next stream is resolved and
  buffered fifteen seconds before the current one ends. The fade is equal-power,
  `0`-`12` s, on track ends and on skips alike. A skip against a warmed stream
  lands in about a quarter of a second, measured from the click.
- **Loudness matching, on a rolling window.** SoundCloud uploads and local
  FLACs differ by 12 dB. The level is re-read from the live signal four times a
  second over the last twelve seconds and written through a one-pole, so a quiet
  bridge does not pump the gain. `Off` / `Gentle` (±6 dB) / `Tight` (±9 dB). No
  ReplayGain tag required, because most of these sources do not ship one.
- **10-band EQ with profiles, and an output picker.** Biquad peaking and
  shelving filters, ±12 dB, with dB gridlines and a fader that fills from the
  0 dB line to the thumb, so a cut and a boost are different shapes at a glance.
  The value readout appears only while a band is lifted. Double-click a band to
  flatten it. Seven presets - Flat, Warm, Bass, Vocal, Air, Loud, Voice - and a
  custom curve is remembered. Route the app to a specific DAC with `setSinkId`,
  independent of the Windows default.
- **Fast artwork.** Deezer is asked first, at a CDN size that is already cached
  (`thumb` 128, `grid` 400, `full` 1400 - the now-playing bed is a full-width
  column). The URL the resolver hands back is the CDN's own, so Chromium's
  HTTP cache does the repeat work and there is no second copy on disk to keep
  in sync or prune.
- **Animated covers.** The art drifts on a 54 second alternate and crossfades on
  every skip. No white flash.
- **Lyrics from four providers at once.** LRCLIB, NetEase, Kugou and `lyrics.ovh`,
  ranked by where the last timestamp lands. Click a line to seek.
- **Local files stay local.** Reads ID3v2.3/2.4, FLAC and MP4 tags directly, then
  serves everything through a private `mirage://` scheme. Nothing is uploaded.
- **Accounts are a browser, not an API key.** YouTube, SoundCloud and Spotify
  each open their own login page in a window; the cookies stay in the app and
  are written out as the Netscape jar `yt-dlp` reads. Signing in is optional,
  and a signed-in YouTube session is also what stops the resolver being treated
  as a bot on a strict network. All three accounts are read back into Library -
  saved songs, playlists and followed artists - with SoundCloud read from
  `api-v2` using the `oauth_token` the login window leaves behind.
- **Spotify is a library, not a stream.** Spotify will not hand a desktop app an
  audio URL, so the saved tracks, playlists and followed artists are read from
  the signed-in session and played from the matching YouTube recording. The
  match checks title, artist and length to within four seconds, and rejects a
  cover, karaoke, nightcore or sped-up upload unless the original title carries
  that word. A track with no honest match is marked unavailable and skipped -
  never quietly replaced with a different recording.
- **Artist pages.** A portrait hero, follower count, the discography as a row
  and the top songs under it. Portraits come from Deezer, matched by name.
- **Playlists are pages.** A cover, the title, the count and the running time,
  Play and Shuffle, the tracks underneath - from any of the three accounts.
  The page paints from what Library already knew before the fetch starts, and a
  playlist that cannot be read says why and offers one retry instead of a row
  that stops spinning.
- **One search bar.** YouTube Music by default, with a filter for SoundCloud and
  local files. The top result is the artist when the query looks like one, and
  the songs follow underneath. A repeated query is answered from memory for ten
  minutes, and two identical requests in flight share one round trip instead of
  racing - so going back to the same artist is instant.
- **A queue you own.** Drag a row to reorder, `Delete` to drop it, right-click
  for play next, add to queue, copy link, show in folder. Drag audio files or
  whole folders from Explorer onto the window and they are indexed.
- **Windowed lists.** A four-hundred-track library mounts twenty-three rows, so
  scrolling stays at frame rate instead of stuttering through the whole list.
- **Settings is an index, not a scroll.** A rail of ten sections on the left and
  one panel visible at a time, so Playback is one click from anywhere instead of
  two thousand pixels down. The rail folds to a horizontal strip under 1120 px.
- **A home that resumes.** The last thing you played is a hairline pill with its
  name on it, not a floating white circle. Browse is a three-row table of what is
  connected, and the shelves under it are your recent plays.
- **Six themes.** Mirage, Noir, Vitrine, Chroma, Ember, Slate. Each one is a bag
  of CSS custom properties, so switching is instant and nothing reloads. The
  accent still comes from the cover.
- **A DJ that drives the player.** Bring your own OpenAI-compatible key. Paste a
  key and Mirage works out which provider it belongs to - Groq, OpenAI,
  Anthropic, OpenRouter, Together, DeepSeek, Mistral, xAI, Fireworks, Cerebras,
  Gemini or a local Ollama / LM Studio server - then picks a sensible model and
  lists the rest. It can search, queue, skip, set the volume, switch views and
  explain what it picked. Speak to it with an ElevenLabs key if you have one.
- **Discord presence.** On by default and it just works: Mirage ships its own
  Discord application, so presence appears whenever Discord is open, the way a
  game does. Paste your own Application ID if you want a different name on the
  card. Mirage speaks Discord's local IPC protocol directly - no library, no
  login. Both lines are templates.
- **The OS media card.** Windows SMTC, the volume flyout, the hardware media
  keys and Bluetooth headphone buttons all work, with lock-screen artwork.
- **A stream engine that repairs itself.** `yt-dlp` is downloaded into your
  user data on first run and refreshed every five days in the background. The
  fast path is InnerTube in-process; yt-dlp is the authority and the fallback.
  Settings reports the binary age, the JS runtime, whether InnerTube's breaker
  is open and whether the cookie jar actually carries a YouTube session - plus a
  Repair button for the day YouTube breaks something early.
- **Keys in the OS keychain.** The AI and ElevenLabs keys are encrypted with
  `safeStorage` in the main process. The window can write them and can see
  whether one is saved; it never reads one back.
- **It remembers where it was.** Queue, position, EQ, loudness mode and output
  device survive a restart, restored paused. If the DAC you were using is gone,
  playback falls back to the system default and says so.
- **Accent from cover.** The artwork is sampled on a canvas and the winning
  colour tints the shell.
- **Four backdrop modes**, `Ctrl+K` command palette, frameless window.

## Download

Grab the latest `.exe` from [Releases](https://github.com/x4nzz/Mirage-Desktop/releases).
Linux `.AppImage` and `.deb` are attached to the same release.

## Build

Needs Node 20+.

```bash
git clone https://github.com/x4nzz/Mirage-Desktop
cd Mirage-Desktop
npm install
npm run dev
```

Package a Windows build into `release/`:

```bash
npm run dist
```

### If `npm` refuses to run on Windows

PowerShell blocks `npm.ps1` on a fresh profile:

```
npm.ps1 cannot be loaded because running scripts is disabled on this system.
```

Fix it once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Or call the shim directly: `npm.cmd install`, `npm.cmd run dev`.

## Keyboard

| key | action |
|---|---|
| `Space` | play / pause |
| `←` `→` | seek 5s |
| `Ctrl+←` `Ctrl+→` | previous / next |
| `M` `S` `R` | mute / shuffle / repeat |
| `L` | cover ⇄ lyrics in fullscreen |
| `Ctrl+J` | DJ console |
| `Ctrl+K` | command palette |
| `Esc` | close the overlay |

## Notes

- No account or API key needed for YouTube Music, SoundCloud or local files.
  Keys are only for the DJ, the voice and Discord presence.
- An AI key is written once and never read back: the window sends a request,
  and the main process substitutes the stored value on the way out.
- Stream URLs are cached to disk and re-resolved on failure.
- Artwork candidates under a 0.62 match score are rejected, so a video thumbnail
  is never replaced by a wrong album.
- A track that will never play - a DRM-locked SoundCloud upload, a video deleted
  between the search and the click - is skipped rather than reported, because
  retrying it is a guaranteed second failure.
- SoundCloud answers with HLS, so those streams go through `hls.js`. YouTube
  hands out a plain file URL and plays directly.
- `yt-dlp` is spawned with the shell's proxy environment removed. Chromium reads
  the Windows proxy settings, not `http_proxy`, and a resolver and a player on
  two different routes produce URLs that 403 on contact.
- Spotify's token endpoint sits behind a filter that checks the TLS fingerprint,
  so it is called from a hidden Chromium page rather than from the main process.
  On a network that blocks that path outright, the Spotify source stays empty
  and everything else is unaffected.

## License

MIT. See [LICENSE](LICENSE).
