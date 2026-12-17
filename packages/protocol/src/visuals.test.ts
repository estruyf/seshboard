import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { visualFrameCsp, visualFrameHtml } from './visualPage.ts';
import { MAX_VISUAL_CODE, remoteVisualCall, visualProblemLine } from './visuals.ts';

const call = (input: unknown, over: { truncated?: boolean; failed?: boolean } = {}) => remoteVisualCall({ input, truncated: false, failed: false, ...over });
const CHART = { title: 'steps_14_days', widget_code: '<svg viewBox="0 0 10 10"></svg>' };

describe('a visual from another computer', () => {
  it('is drawn when its code came whole', () => {
    expect(call(CHART)).toEqual({ state: 'ready', visual: { code: CHART.widget_code, title: 'steps_14_days', loading: [], svg: true } });
  });

  it('waits for its code when that computer left it out', () => {
    expect(call({ title: 'steps_14_days' }, { truncated: true })).toEqual({ state: 'later', title: 'Steps 14 days' });
  });

  it('is never drawn too long, and keeps what there is for Source, cut to the limit', () => {
    const cut = call({ ...CHART, widget_code: 'x'.repeat(MAX_VISUAL_CODE) }, { truncated: true });
    expect(cut).toMatchObject({ state: 'problem', problem: 'too-long', title: 'Steps 14 days' });
    // A computer that sends more than it may, without saying so.
    const over = call({ ...CHART, widget_code: 'x'.repeat(MAX_VISUAL_CODE + 1) });
    expect(over).toMatchObject({ state: 'problem', problem: 'too-long' });
    expect(over.state === 'problem' && over.visual?.code.length).toBe(MAX_VISUAL_CODE);
  });

  it('says so when an older Seshboard cut it', () => {
    const old = call({ ...CHART, widget_code: 'x'.repeat(4_000) }, { truncated: true });
    expect(old).toMatchObject({ state: 'problem', problem: 'older', title: 'Steps 14 days' });
    expect(visualProblemLine('older', 'mystic')).toContain('Seshboard on mystic is older');
  });

  it('has a title and a reason without code, or when its call failed', () => {
    expect(call({ title: 'steps_14_days' })).toEqual({ state: 'problem', problem: 'missing', title: 'Steps 14 days', visual: null });
    expect(call(null)).toEqual({ state: 'problem', problem: 'missing', title: 'Visual', visual: null });
    expect(call(CHART, { failed: true })).toMatchObject({ state: 'problem', problem: 'failed', visual: { code: CHART.widget_code } });
  });
});

describe('the frame page', () => {
  it('is the same page for the phone, with the same policy', () => {
    const meta = `content="${visualFrameCsp()}"`;
    expect(visualFrameHtml()).toContain(meta);
    expect(visualFrameHtml({ phone: true })).toContain(meta);
    expect(visualFrameHtml({ phone: true })).toMatch(/#root \{ overflow-x: auto/);
  });

  it('does nothing outside a sandbox: the phone serves it from the site that holds its pairing key', () => {
    const script = /<script>([\s\S]*)<\/script>/.exec(visualFrameHtml({ phone: true }))![1]!;
    const posted: unknown[] = [];
    const listeners: string[] = [];
    const run = (origin: string) =>
      new Function('self', 'parent', 'window', 'document', script)(
        { origin },
        { postMessage: (m: unknown) => posted.push(m) },
        { addEventListener: (type: string) => listeners.push(type) },
        new Proxy({}, { get: () => () => undefined }),
      );
    run('https://seshboard.app');
    expect([posted, listeners]).toEqual([[], []]);
  });

  it('is framed with scripts only, on the desktop and on the phone', () => {
    const source = (path: string) => readFileSync(fileURLToPath(new URL(`../../../apps/${path}`, import.meta.url)), 'utf8');
    for (const path of ['ui/src/components/transcript/VisualBlock.tsx', 'remote/src/components/PhoneVisual.tsx']) {
      const frames = source(path).match(/<iframe\b[\s\S]*?\/>/g) ?? [];
      expect(frames).toHaveLength(1);
      expect(frames[0]).toMatch(/\ssandbox="allow-scripts"\s/);
      expect(frames[0]).not.toMatch(/srcDoc|allow=/);
    }
    // The phone's app may frame its own page and nothing else.
    expect(source('remote/vite.config.ts')).toContain(`"frame-src 'self'"`);
  });
});
