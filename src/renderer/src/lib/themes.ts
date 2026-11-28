/**
 * Themes.
 *
 * A theme is a flat bag of custom properties, not a class name. That keeps
 * one rule: every surface in the shell already reads its colour from a
 * variable, so a theme cannot half-apply, and a theme cannot reach into a
 * component and restyle it behind the layout's back.
 *
 * The accent stays the album's. A theme sets the room; the cover sets the
 * light.
 */

export interface Theme {
  id: string;
  name: string;
  note: string;
  /** three colours for the picker card: ground, glass, type */
  swatch: [string, string, string];
  vars: Record<string, string>;
}

const base = {
  "--shadow": "0 18px 48px rgba(0, 0, 0, 0.36)",
  "--shadow-lift": "0 28px 70px rgba(0, 0, 0, 0.5)",
};

export const THEMES: Theme[] = [
  {
    id: "mirage",
    name: "Mirage",
    note: "Near-black with a violet cast. The default.",
    swatch: ["#0a0a0c", "#191921", "#ffffff"],
    vars: {
      ...base,
      "--bg": "#0a0a0c",
      "--bg-2": "#0f0f12",
      "--text": "#ffffff",
      "--sub": "rgba(255, 255, 255, 0.64)",
      "--sub-2": "rgba(255, 255, 255, 0.50)",
      "--glass": "rgba(255, 255, 255, 0.055)",
      "--glass-strong": "rgba(255, 255, 255, 0.085)",
      "--glass-hover": "rgba(255, 255, 255, 0.12)",
      "--hairline": "rgba(255, 255, 255, 0.06)",
      "--hairline-strong": "rgba(255, 255, 255, 0.12)",
      "--highlight": "inset 0 1px 0 rgba(255, 255, 255, 0.09)",
      "--radius-art": "8px",
      "--bed": "0.70",
      "--bed-sat": "118%",
      "--bed-tint": "rgba(9, 9, 12, 0.58)",
    },
  },
  {
    id: "noir",
    name: "Noir",
    note: "True black. Nothing on the bed but the cover.",
    swatch: ["#000000", "#141414", "#f2f2f2"],
    vars: {
      ...base,
      "--bg": "#000000",
      "--bg-2": "#050505",
      "--text": "#f7f7f7",
      "--sub": "rgba(255, 255, 255, 0.64)",
      "--sub-2": "rgba(255, 255, 255, 0.50)",
      "--glass": "rgba(255, 255, 255, 0.045)",
      "--glass-strong": "rgba(255, 255, 255, 0.07)",
      "--glass-hover": "rgba(255, 255, 255, 0.1)",
      "--hairline": "rgba(255, 255, 255, 0.05)",
      "--hairline-strong": "rgba(255, 255, 255, 0.1)",
      "--highlight": "inset 0 1px 0 rgba(255, 255, 255, 0.06)",
      "--shadow": "0 20px 52px rgba(0, 0, 0, 0.6)",
      "--shadow-lift": "0 30px 78px rgba(0, 0, 0, 0.72)",
      "--radius-art": "4px",
      "--bed": "0.26",
      "--bed-sat": "100%",
      "--bed-tint": "rgba(0, 0, 0, 0.86)",
    },
  },
  {
    id: "vitrine",
    name: "Vitrine",
    note: "Warm graphite, champagne hairlines, quiet.",
    swatch: ["#111110", "#1d1c19", "#f4f1ea"],
    vars: {
      ...base,
      "--bg": "#111110",
      "--bg-2": "#171614",
      "--text": "#f6f2e9",
      "--sub": "rgba(246, 242, 233, 0.64)",
      "--sub-2": "rgba(246, 242, 233, 0.50)",
      "--glass": "rgba(255, 249, 235, 0.05)",
      "--glass-strong": "rgba(255, 249, 235, 0.08)",
      "--glass-hover": "rgba(255, 249, 235, 0.12)",
      "--hairline": "rgba(255, 244, 224, 0.075)",
      "--hairline-strong": "rgba(255, 244, 224, 0.15)",
      "--highlight": "inset 0 1px 0 rgba(255, 248, 232, 0.1)",
      "--shadow": "0 18px 48px rgba(0, 0, 0, 0.42)",
      "--shadow-lift": "0 28px 70px rgba(0, 0, 0, 0.55)",
      "--radius-art": "6px",
      "--bed": "0.54",
      "--bed-sat": "112%",
      "--bed-tint": "rgba(19, 17, 14, 0.66)",
    },
  },
  {
    id: "chroma",
    name: "Chroma",
    note: "Indigo ground. The glass is thicker here.",
    swatch: ["#0a0b16", "#171a2e", "#eef0ff"],
    vars: {
      ...base,
      "--bg": "#0a0b16",
      "--bg-2": "#10121f",
      "--text": "#f2f3ff",
      "--sub": "rgba(238, 240, 255, 0.64)",
      "--sub-2": "rgba(238, 240, 255, 0.50)",
      "--glass": "rgba(190, 200, 255, 0.075)",
      "--glass-strong": "rgba(190, 200, 255, 0.11)",
      "--glass-hover": "rgba(190, 200, 255, 0.16)",
      "--hairline": "rgba(190, 200, 255, 0.09)",
      "--hairline-strong": "rgba(190, 200, 255, 0.17)",
      "--highlight": "inset 0 1px 0 rgba(220, 226, 255, 0.12)",
      "--shadow": "0 20px 54px rgba(2, 4, 24, 0.5)",
      "--shadow-lift": "0 30px 76px rgba(2, 4, 24, 0.62)",
      "--radius-art": "10px",
      "--bed": "0.60",
      "--bed-sat": "122%",
      "--bed-tint": "rgba(9, 10, 24, 0.68)",
    },
  },
  {
    id: "ember",
    name: "Ember",
    note: "Warm black. Type goes a shade of bone.",
    swatch: ["#120d0a", "#221913", "#f7ece1"],
    vars: {
      ...base,
      "--bg": "#120d0a",
      "--bg-2": "#191210",
      "--text": "#fbf0e4",
      "--sub": "rgba(251, 240, 228, 0.64)",
      "--sub-2": "rgba(251, 240, 228, 0.50)",
      "--glass": "rgba(255, 226, 198, 0.055)",
      "--glass-strong": "rgba(255, 226, 198, 0.085)",
      "--glass-hover": "rgba(255, 226, 198, 0.13)",
      "--hairline": "rgba(255, 214, 176, 0.075)",
      "--hairline-strong": "rgba(255, 214, 176, 0.15)",
      "--highlight": "inset 0 1px 0 rgba(255, 232, 208, 0.1)",
      "--shadow": "0 18px 48px rgba(10, 4, 0, 0.46)",
      "--shadow-lift": "0 28px 70px rgba(10, 4, 0, 0.6)",
      "--radius-art": "8px",
      "--bed": "0.56",
      "--bed-sat": "116%",
      "--bed-tint": "rgba(20, 13, 9, 0.64)",
    },
  },
  {
    id: "slate",
    name: "Slate",
    note: "Cool grey. Reads like a tool, not a toy.",
    swatch: ["#0b0e11", "#161b20", "#e8eef4"],
    vars: {
      ...base,
      "--bg": "#0b0e11",
      "--bg-2": "#10151a",
      "--text": "#eef3f8",
      "--sub": "rgba(232, 238, 244, 0.64)",
      "--sub-2": "rgba(232, 238, 244, 0.50)",
      "--glass": "rgba(200, 222, 240, 0.05)",
      "--glass-strong": "rgba(200, 222, 240, 0.08)",
      "--glass-hover": "rgba(200, 222, 240, 0.13)",
      "--hairline": "rgba(200, 222, 240, 0.075)",
      "--hairline-strong": "rgba(200, 222, 240, 0.15)",
      "--highlight": "inset 0 1px 0 rgba(214, 232, 248, 0.1)",
      "--shadow": "0 18px 48px rgba(0, 6, 12, 0.44)",
      "--shadow-lift": "0 28px 70px rgba(0, 6, 12, 0.58)",
      "--radius-art": "6px",
      "--bed": "0.40",
      "--bed-sat": "106%",
      "--bed-tint": "rgba(10, 15, 20, 0.72)",
    },
  },
];

export const DEFAULT_THEME = "mirage";

export function themeById(id: string): Theme {
  return THEMES.find((theme) => theme.id === id) || THEMES[0];
}

/**
 * Write a theme onto `:root` without touching anything else.
 *
 * The previous theme's keys are removed first. Without that, switching from a
 * theme that defines a key to one that does not leaves the old value behind,
 * and the app ends up in a combination no theme ever described - which is
 * exactly the kind of half-applied state that makes a design system look
 * accidental.
 */
let applied: string[] = [];

export function applyTheme(id: string): void {
  const theme = themeById(id);
  const root = document.documentElement;

  for (const name of applied) root.style.removeProperty(name);

  const names: string[] = [];
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value);
    names.push(name);
  }

  applied = names;
  root.dataset.theme = theme.id;
}
