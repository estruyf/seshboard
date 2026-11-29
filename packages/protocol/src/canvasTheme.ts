/*
 * Seshboard's theme colours in a canvas's page (docs/canvases.md, The page). The window adds them to every canvas page
 * as CSS variables, for light and for dark, and again when the theme changes (`canvasPages.ts`). A page uses them only
 * if it wants to: they are variables and nothing else, so a page that ignores them looks as it always did.
 * `canvas_guide` lists the same names, so the agent and the page agree on them.
 */
import type { ThemeToken, ThemeTokens } from './themeFormat.ts';

/** A variable a canvas page gets: its name without `--sb-`, the theme token behind it, and what it is for. */
export interface CanvasThemeVar {
  name: string;
  token: ThemeToken;
  use: string;
}

/**
 * The colours a canvas gets, a short set of the app's tokens. The series are the Usage view's chart colours, in the
 * order they were checked together for colour blindness.
 */
export const CANVAS_THEME_VARS: readonly CanvasThemeVar[] = [
  { name: 'bg', token: 'bg', use: 'the page' },
  { name: 'sidebar', token: 'sidebar', use: 'a side column or a toolbar' },
  { name: 'card', token: 'card', use: 'a card or a raised surface' },
  { name: 'popover', token: 'popover', use: 'a menu or a popover' },
  { name: 'code-bg', token: 'code-bg', use: 'code, or a tinted tile' },
  { name: 'border', token: 'border', use: 'lines and borders' },
  { name: 'field-border', token: 'field-border', use: 'the border of an input' },
  { name: 'selected', token: 'selected', use: 'the selected row' },
  { name: 'focus-ring', token: 'focus-ring', use: 'the focus outline' },
  { name: 'text', token: 'text', use: 'text' },
  { name: 'muted', token: 'muted', use: 'secondary text' },
  { name: 'faint', token: 'faint', use: 'small, quiet text' },
  { name: 'link', token: 'link', use: 'links' },
  { name: 'accent', token: 'accent', use: 'the fill of the main button' },
  { name: 'on-accent', token: 'on-accent', use: 'text on the accent' },
  { name: 'accent-ink', token: 'accent-ink', use: 'the accent as text, an icon or a border' },
  { name: 'ok', token: 'ok', use: 'done, passing' },
  { name: 'caution', token: 'caution', use: 'getting high, a warning' },
  { name: 'error', token: 'error', use: 'failed, an error' },
  { name: 'series-1', token: 'chart-output', use: 'the first series of a chart' },
  { name: 'series-2', token: 'chart-cache-write', use: 'the second series' },
  { name: 'series-3', token: 'chart-cache-read', use: 'the third series' },
  { name: 'series-4', token: 'chart-input', use: 'the fourth series' },
];

/** The fonts a canvas page gets, as `--sb-font-sans` and `--sb-font-mono`. */
export interface CanvasThemeFonts {
  sans: string;
  mono: string;
}

/** A value as a CSS declaration's value: no way to end the rule or the sheet early. */
const safe = (value: string) => value.replace(/[;{}<>]/g, '').trim();

function block(tokens: ThemeTokens, fonts?: CanvasThemeFonts): string {
  const lines = CANVAS_THEME_VARS.flatMap(({ name, token }) => (tokens[token] ? [`--sb-${name}: ${safe(tokens[token])};`] : []));
  if (fonts?.sans) lines.push(`--sb-font-sans: ${safe(fonts.sans)};`);
  if (fonts?.mono) lines.push(`--sb-font-mono: ${safe(fonts.mono)};`);
  return `:root { ${lines.join(' ')} }`;
}

/**
 * The style sheet a canvas page gets: the light colours, the dark ones under `prefers-color-scheme: dark` (which
 * follows Seshboard's light or dark in the page), and the fonts. Only custom properties, never a rule that styles
 * anything.
 */
export function canvasThemeCss(light: ThemeTokens, dark: ThemeTokens, fonts?: CanvasThemeFonts): string {
  return `${block(light, fonts)}\n@media (prefers-color-scheme: dark) { ${block(dark)} }\n`;
}
