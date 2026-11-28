import type { CSSProperties } from "react";

/**
 * CSS custom properties in a `style` prop. React's CSSProperties has no index
 * signature for `--*` keys, so a cast is the sanctioned escape hatch and this
 * is the one place it lives.
 */
export function cssVars(vars: Record<string, string | number>): CSSProperties {
  return vars as CSSProperties;
}
