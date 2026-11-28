# Mirage Desktop

A BitChord-shaped music player for the desktop. YouTube Music, SoundCloud, a
folder on your own disk and your Spotify library, in one queue, built in
Liquid Glass.

![status](https://img.shields.io/badge/version-0.4.0-7c5cff)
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

## What it does

- **Four sources, one queue.** YouTube Music and SoundCloud through `yt-dlp`.
  Local files through a tag reader with no native dependency. Your Spotify
  library, played from YouTube.
- **A real audio graph, not one `<audio>` tag.** Two decks share a fixed
  pipeline - ten biquad filters, a loudness trim, a soft limiter, a master gain.
  A track change is a fader move, so a crossfade is possible at all.
- **Gapless, and crossfaded if you want it.** The next stream is resolved and
  buffered fifteen seconds before the current one ends. The fade is equal-power,
  `0`-`12` s, on track ends and on skips alike.
- **Loudness matching.** SoundCloud uploads and local FLACs differ by 12 dB.
  Each track is measured from its own signal for the first two seconds and
  trimmed to a common level - no ReplayGain tag required, because most of these
  sources do not ship one.
- **10-band EQ and an output picker.** Biquad peaking and shelving filters,
  ±12 dB. Route the app to a specific DAC with `setSinkId`, independent of the
  Windows default.
- **Fast artwork.** Deezer is asked first, at a CDN size that is already cached
  (`thumb` 128, `grid` 400, `full` 1000), and the bytes land on disk. The second
  look at a cover is a local read, not a network round trip.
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
  as a bot on a strict network.
- **Spotify is a library, not a stream.** Spotify will not hand a desktop app an
  audio URL, so the saved tracks are read from the signed-in session and played
  from the matching YouTube recording. Matching scores on title, artist and
  duration, and refuses to substitute a different song.
- **Six themes.** Mirage, Noir, Vitrine, Chroma, Ember, Slate. Each one is a bag
  of CSS custom properties, so switching is instant and nothing reloads. The
  accent still comes from the cover.
- **A DJ that drives the player.** Bring your own OpenAI-compatible key. Paste a
  key and Mirage works out which provider it belongs to - Groq, OpenAI,
  Anthropic, OpenRouter, Together, DeepSeek, Mistral, xAI, Fireworks, Cerebras,
  Gemini or a local Ollama / LM Studio server - then picks a sensible model and
  lists the rest. It can search, queue, skip, set the volume, switch views and
  explain what it picked. Speak to it with an ElevenLabs key if you have one.
- **Discord presence.** Optional, off by default. Mirage speaks Discord's local
  IPC protocol directly - no library, no login. Paste an Application ID from the
  developer portal and the card shows the track, the artist, the cover and a
  live timer. Both lines are templates.
- **The OS media card.** Windows SMTC, the volume flyout, the hardware media
  keys and Bluetooth headphone buttons all work, with lock-screen artwork.
- **A stream engine that repairs itself.** `yt-dlp` is downloaded into your
  user data on first run and refreshed every five days in the background.
  Settings has a Repair button for the day YouTube breaks something early.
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
- AI keys are kept in the renderer's `localStorage`. They never leave your
  machine except in the request to the provider you configured.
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
