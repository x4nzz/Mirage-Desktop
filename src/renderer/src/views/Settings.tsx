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
  const { config, engine: engineVersion, recent, liked } = useMirage();

  return (
    <div className="view settings">
      <header className="view-head">
        <h1 className="view-title">Settings</h1>
        <p className="view-sub">Everything here is live. No apply step.</p>
      </header>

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
      </section>

      <section className="panel panel-quiet">
        <h2 className="panel-title">Mirage Desktop 0.1.0</h2>
        <p className="field-hint block">
          A BitChord-shaped player for the desktop: YouTube Music now, SoundCloud,
          local files and Spotify on the roadmap. MIT licensed.
        </p>
      </section>
    </div>
  );
}
