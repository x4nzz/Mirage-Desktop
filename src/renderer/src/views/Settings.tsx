import { engine, type Backdrop } from "../lib/engine";
import { cssVars } from "../lib/css";
import { useMirage } from "../lib/useMirage";

const BACKDROPS: { id: Backdrop; label: string; hint: string }[] = [
  { id: "art", label: "Album art", hint: "Blurred cover behind the shell. Default." },
  { id: "dim", label: "Album art, dimmed", hint: "Same art, dropped back for reading." },
  { id: "solid", label: "Solid", hint: "Near-black. No art at all." },
  { id: "glass", label: "Frosted", hint: "A frosted panel instead of the bed." },
];

export function Settings(): JSX.Element {
  const { config, engine: engineVersion, recent, liked, sources, local } = useMirage();

  return (
    <div className="view settings">
      <header className="view-head">
        <h1 className="view-title">Settings</h1>
        <p className="view-sub">Everything here is live. No apply step.</p>
      </header>

      <section className="panel">
        <h2 className="panel-title">Sources</h2>

        {sources.map((source) => (
          <div className="row-field" key={source.id}>
            <div>
              <span className="field-label">{source.label}</span>
              <span className="field-hint block">{source.note}</span>
            </div>
            <span className={`badge${source.ready ? "" : " badge-quiet"}`}>
              {source.ready ? "ready" : "not set up"}
            </span>
          </div>
        ))}

        <div className="row-field">
          <div>
            <span className="field-label">Music folder</span>
            <span className="field-hint block">
              {local.scanning
                ? "Scanning. Tags and covers are read once, then indexed."
                : local.folder
                  ? `${local.tracks} tracks in ${local.folder}`
                  : "Nothing indexed. MP3, FLAC and M4A are read directly, no extra tools."}
            </span>
          </div>
          <div className="row-actions">
            <button
              className="pill pill-solid"
              type="button"
              onClick={() => void engine.pickLocalFolder()}
              disabled={local.scanning}
            >
              {local.folder ? "Rescan" : "Choose folder"}
            </button>
            {local.tracks > 0 && (
              <button
                className="pill"
                type="button"
                onClick={() => void engine.clearLocalLibrary()}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Appearance</h2>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Backdrop</span>
            <span className="field-hint">
              {BACKDROPS.find((b) => b.id === config.backdrop)?.hint}
            </span>
          </div>
          <div className="segmented">
            {BACKDROPS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`segment${config.backdrop === option.id ? " is-active" : ""}`}
                onClick={() => engine.setConfig({ backdrop: option.id })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Lyrics backdrop</span>
            <span className="field-hint">Used by the full-screen view.</span>
          </div>
          <div className="segmented">
            {BACKDROPS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`segment${config.lyricsBackdrop === option.id ? " is-active" : ""}`}
                onClick={() => engine.setConfig({ lyricsBackdrop: option.id })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Blur</span>
            <span className="field-hint">{config.blur}px</span>
          </div>
          <input
            className="scrub wide"
            type="range"
            min={0}
            max={140}
            step={2}
            value={config.blur}
            onChange={(event) => engine.setConfig({ blur: Number(event.target.value) })}
            style={cssVars({ "--progress": `${(config.blur / 140) * 100}%` })}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Corner radius</span>
            <span className="field-hint">{config.radius}px</span>
          </div>
          <input
            className="scrub wide"
            type="range"
            min={0}
            max={28}
            step={1}
            value={config.radius}
            onChange={(event) => engine.setConfig({ radius: Number(event.target.value) })}
            style={cssVars({ "--progress": `${(config.radius / 28) * 100}%` })}
          />
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Behaviour</h2>

        <div className="row-field">
          <div>
            <span className="field-label">Accent from cover</span>
            <span className="field-hint block">
              Sample the artwork and tint the shell with it. Off uses a fixed hue.
            </span>
          </div>
          <button
            className={`switch${config.accentFromArt ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={config.accentFromArt}
            onClick={() => engine.setConfig({ accentFromArt: !config.accentFromArt })}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Motion</span>
            <span className="field-hint block">
              Hover lift, cover scale, sweeping light on track change.
            </span>
          </div>
          <button
            className={`switch${config.motion ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={config.motion}
            onClick={() => engine.setConfig({ motion: !config.motion })}
          >
            <span className="switch-knob" />
          </button>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Data</h2>

        <div className="row-field">
          <div>
            <span className="field-label">History and saved</span>
            <span className="field-hint block">
              {recent.length} played, {liked.length} saved. Stored locally.
            </span>
          </div>
          <button
            className="pill"
            type="button"
            onClick={() => engine.clearHistory()}
          >
            Clear
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Engine</span>
            <span className="field-hint block">yt-dlp {engineVersion}</span>
          </div>
          <span className="badge">ready</span>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Lyrics</span>
            <span className="field-hint block">
              LRCLIB, NetEase, Kugou and lyrics.ovh are asked together. The synced
              sheet whose last line lands nearest the end of the track wins.
            </span>
          </div>
          <span className="badge">4 providers</span>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Artwork</span>
            <span className="field-hint block">
              Deezer, iTunes and Cover Art Archive, scored against title, artist
              and duration before a square cover replaces the video thumbnail.
            </span>
          </div>
          <span className="badge">3 providers</span>
        </div>
      </section>

      <section className="panel panel-quiet">
        <h2 className="panel-title">Mirage Desktop 0.2.0</h2>
        <p className="field-hint block">
          A BitChord-shaped player for the desktop: YouTube Music, SoundCloud and
          local files in one queue. Spotify and a module loader are next. MIT
          licensed.
        </p>
      </section>
    </div>
  );
}
