# Mirage Desktop

A BitChord-shaped music player for the desktop. YouTube Music, SoundCloud and a
folder on your own disk, in one queue, built in Liquid Glass.

![status](https://img.shields.io/badge/version-0.2.0-7c5cff)
![license](https://img.shields.io/badge/license-MIT-4ad9ff)

![Mirage Desktop](screenshots/home.png)

<p align="center">
  <img src="screenshots/now-playing.png" width="49%" alt="Now playing" />
  <img src="screenshots/lyrics.png" width="49%" alt="Synced lyrics" />
</p>

## What it does

- **Three sources, one queue.** YouTube Music and SoundCloud through `yt-dlp`.
  Local files through a tag reader with no native dependency.
- **Square artwork.** The 16:9 video thumbnail is scored against Deezer, iTunes
  and the Cover Art Archive and only replaced when the match is good enough.
- **Animated covers.** The art drifts on a 54 second alternate and crossfades on
  every skip. No white flash.
- **Lyrics from four providers at once.** LRCLIB, NetEase, Kugou and `lyrics.ovh`,
  ranked by where the last timestamp lands. Click a line to seek.
- **Local files stay local.** Reads ID3v2.3/2.4, FLAC and MP4 tags directly, then
  serves everything through a private `mirage://` scheme. Nothing is uploaded.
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
| `Ctrl+K` | command palette |
| `Esc` | close the overlay |

## Notes

- No account or API key needed for YouTube Music or SoundCloud.
- Stream URLs are cached and re-resolved on failure.
- If the artwork resolver scores every candidate under 0.62, the original
  thumbnail stays. That is intended.

## License

MIT. See [LICENSE](LICENSE).
