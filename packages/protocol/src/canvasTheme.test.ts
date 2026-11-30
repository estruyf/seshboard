import { describe, expect, it } from 'vitest';
import { CANVAS_THEME_VARS, canvasThemeCss } from './canvasTheme.ts';
import { THEME_TOKENS, type ThemeTokens } from './themeFormat.ts';

const tokens = (colour: string): ThemeTokens => Object.fromEntries(THEME_TOKENS.map((token) => [token, colour])) as ThemeTokens;

describe('the theme colours of a canvas page', () => {
  it('gives every variable for light, and for dark under prefers-color-scheme', () => {
    const css = canvasThemeCss(tokens('#ffffff'), tokens('#000000'), { sans: 'system-ui, sans-serif', mono: "'SF Mono', monospace" });
    const [light, dark] = css.split('@media (prefers-color-scheme: dark)');
    for (const { name } of CANVAS_THEME_VARS) {
      expect(light).toContain(`--sb-${name}: #ffffff;`);
      expect(dark).toContain(`--sb-${name}: #000000;`);
    }
    expect(light).toContain("--sb-font-mono: 'SF Mono', monospace;");
    expect(light).toContain('--sb-font-sans: system-ui, sans-serif;');
  });

  it('sets variables only, never a property that styles the page', () => {
    const css = canvasThemeCss(tokens('#123456'), tokens('#654321'));
    const declarations = css.match(/[\w-]+(?=\s*:)/g)?.filter((name) => name !== 'prefers-color-scheme') ?? [];
    expect(declarations.length).toBeGreaterThan(0);
    expect(declarations.every((name) => name.startsWith('--sb-'))).toBe(true);
  });

  it('keeps a value from ending the rule early', () => {
    const css = canvasThemeCss({ ...tokens('#fff'), bg: 'red; } body { display: none' }, tokens('#000'));
    expect(css.match(/\{/g)?.length).toBe(css.match(/\}/g)?.length);
    expect(css).toContain('--sb-bg: red  body  display: none;');
  });

  it('has names an agent can type, each once', () => {
    const names = CANVAS_THEME_VARS.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((name) => /^[a-z0-9-]+$/.test(name))).toBe(true);
  });
});
