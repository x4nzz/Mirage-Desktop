import { useEffect, useState } from "react";
import type { ArtCacheStats } from "../../../shared/types";
import { engine, type Backdrop } from "../lib/engine";
import { cssVars } from "../lib/css";
import { dj } from "../lib/dj";
import { THEMES } from "../lib/themes";
import { useDj } from "../lib/useDj";
import { useMirage } from "../lib/useMirage";

const BACKDROPS: { id: Backdrop; label: string; hint: string }[] = [
  { id: "art", label: "Album art", hint: "Blurred cover behind the shell. Default." },
  { id: "dim", label: "Album art, dimmed", hint: "Same art, dropped back for reading." },
  { id: "solid", label: "Solid", hint: "Near-black. No art at all." },
  { id: "glass", label: "Frosted", hint: "A frosted panel instead of the bed." },
];

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Settings(): JSX.Element {
  const { config, engine: engineVersion, recent, liked, sources, local } = useMirage();
  const d = useDj();
  const [cache, setCache] = useState<ArtCacheStats | null>(null);

  useEffect(() => {
    void window.mirage.artStats().then(setCache).catch(() => setCache(null));
  }, []);

  return (
    <div className="view settings">
      <header className="view-head">
        <h1 className="view-title">Settings</h1>
        <p className="view-sub">Everything here is live. No apply step.</p>
      </header>

      <section className="panel">
        <h2 className="panel-title">Theme</h2>
        <p className="field-hint block panel-note">
          A theme sets the room. The cover still sets the light.
        </p>

        <div className="theme-grid">
          {THEMES.map((theme) => {
            const active = config.theme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                className={`theme-card${active ? " is-active" : ""}`}
                onClick={() => engine.setConfig({ theme: theme.id })}
                aria-pressed={active}
              >
                <span className="theme-preview" aria-hidden>
                  <span
                    className="theme-preview-ground"
                    style={{ background: theme.swatch[0] }}
                  />
                  <span
                    className="theme-preview-pane"
                    style={{ background: theme.swatch[1] }}
                  />
                  <span
                    className="theme-preview-type"
                    style={{ background: theme.swatch[2] }}
                  />
                </span>
                <span className="theme-name">{theme.name}</span>
                <span className="theme-note">{theme.note}</span>
              </button>
            );
          })}
        </div>
      </section>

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
        <h2 className="panel-title">Mirage DJ</h2>
        <p className="field-hint block panel-note">
          Any OpenAI-compatible endpoint works: OpenAI, Groq, OpenRouter, DeepSeek,
          Together, or a local Ollama. The key is stored on this machine and sent
          only to the base URL below.
        </p>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Base URL</span>
          </div>
          <input
            className="text-field"
            value={d.config.baseUrl}
            placeholder="https://api.openai.com/v1"
            onChange={(event) => dj.setConfig({ baseUrl: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">API key</span>
            <span className="field-hint">Leave empty for a local server.</span>
          </div>
          <input
            className="text-field"
            type="password"
            value={d.config.apiKey}
            placeholder="sk-…"
            onChange={(event) => dj.setConfig({ apiKey: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Model</span>
          </div>
          <input
            className="text-field"
            value={d.config.model}
            placeholder="gpt-4o-mini"
            onChange={(event) => dj.setConfig({ model: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">Speak replies</span>
            <span className="field-hint block">
              Needs an ElevenLabs key below. Off by default.
            </span>
          </div>
          <button
            className={`switch${d.config.autoSpeak ? " is-on" : ""}`}
            type="button"
            role="switch"
            aria-checked={d.config.autoSpeak}
            onClick={() => dj.setConfig({ autoSpeak: !d.config.autoSpeak })}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">ElevenLabs key</span>
            <span className="field-hint">Only used for voice.</span>
          </div>
          <input
            className="text-field"
            type="password"
            value={d.config.elevenKey}
            placeholder="xi-…"
            onChange={(event) => dj.setConfig({ elevenKey: event.target.value })}
            spellCheck={false}
          />
        </div>

        <div className="field">
          <div className="field-head">
            <span className="field-label">Voice</span>
            <span className="field-hint">{d.config.voiceName || "default"}</span>
          </div>
          <div className="row-actions">
            <select
              className="select-field"
              value={d.config.voiceId}
              onChange={(event) => {
                const voice = d.voices.find((item) => item.id === event.target.value);
                dj.setConfig({
                  voiceId: event.target.value,
                  voiceName: voice?.name || "custom",
                });
              }}
            >
              <option value={d.config.voiceId}>{d.config.voiceName || "Current"}</option>
              {d.voices
                .filter((voice) => voice.id !== d.config.voiceId)
                .map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.name}
                    {voice.labels ? ` — ${voice.labels}` : ""}
                  </option>
                ))}
            </select>
            <button
              className="pill"
              type="button"
              onClick={() => void dj.refreshVoices()}
            >
              Load voices
            </button>
            <button
              className="pill"
              type="button"
              onClick={() => void dj.speak("Mirage is online. Ask me for anything.")}
            >
              Test
            </button>
          </div>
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
              Hover lift, cover drift, sweeping light on track change.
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
            <span className="field-label">Cover cache</span>
            <span className="field-hint block">
              {cache
                ? `${cache.files} covers, ${megabytes(cache.bytes)} on disk. Served locally after the first load.`
                : "Reading cache size…"}
            </span>
          </div>
          <button
            className="pill"
            type="button"
            onClick={() =>
              void window.mirage.clearArt().then(setCache).catch(() => undefined)
            }
          >
            Clear
          </button>
        </div>

        <div className="row-field">
          <div>
            <span className="field-label">History and saved</span>
            <span className="field-hint block">
              {recent.length} played, {liked.length} saved. Stored locally.
            </span>
          </div>
          <button className="pill" type="button" onClick={() => engine.clearHistory()}>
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
        <h2 className="panel-title">Mirage Desktop 0.3.0</h2>
        <p className="field-hint block">
          A BitChord-shaped player for the desktop: YouTube Music, SoundCloud and
          local files in one queue, with a DJ that can drive it. MIT licensed.
        </p>
      </section>
    </div>
  );
}
