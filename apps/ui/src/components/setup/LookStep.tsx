import { useMemo } from 'react';
import type { ColorScheme } from '@seshboard/protocol/bridge';
import { currentPlatform } from '../../lib/platform.ts';
import { resolveTheme } from '../../lib/themeResolve.ts';
import { useMinimal, usePreferences } from '../../state/preferencesStore.ts';
import { useThemes } from '../../state/themeStore.ts';
import { appearancePatch, BLACK_AND_WHITE } from '../theme/appearance.ts';
import { AppearanceCard, useCurrentMode } from '../theme/ThemeSettings.tsx';
import { Kbd } from '../ui/Kbd.tsx';
import { RadioGroup } from '../ui/Radio.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { StepHeader } from './SetupWizard.tsx';

/** Step 3: Minimal mode (on for a new install), the colours, and light or dark, with a preview that follows them. */
export function LookStep() {
  const minimal = useMinimal();
  const colorScheme = usePreferences((s) => s.prefs.colorScheme);
  const colorThemeId = usePreferences((s) => s.prefs.colorThemeId);
  const update = usePreferences((s) => s.update);
  const themes = useThemes((s) => s.themes);
  const active = useThemes((s) => s.active.entry);
  const mode = useCurrentMode();
  const greys = active.id === BLACK_AND_WHITE;
  // The Seshboard card draws the colour theme in use, or the last one picked.
  const colourEntry = themes.find((t) => t.id === (greys ? colorThemeId : active.id)) ?? themes.find((t) => t.id !== BLACK_AND_WHITE) ?? active;
  const colours = useMemo(() => resolveTheme(colourEntry.file)[mode].tokens, [colourEntry.file, mode]);
  const greyEntry = themes.find((t) => t.id === BLACK_AND_WHITE);
  const grey = useMemo(() => (greyEntry ? resolveTheme(greyEntry.file)[mode].tokens : null), [greyEntry, mode]);
  const system = currentPlatform() === 'darwin' ? 'Follow the Mac' : 'Follow the system';
  const schemes = [
    { value: 'light', label: 'Light', data: { 'data-setup-scheme': 'light' } },
    { value: 'dark', label: 'Dark', data: { 'data-setup-scheme': 'dark' } },
    { value: 'system', label: system, data: { 'data-setup-scheme': 'system' } },
  ] as const;

  return (
    <div className="grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-14 xl:grid-cols-[minmax(0,1fr)_440px]" data-setup-look>
      <div className="grid content-start gap-7">
        <StepHeader step={3} title="Make it yours">
          Start calm. Seshboard can show a lot, so the quiet version is on. Turn it off any time with <Kbd shortcut="view.minimal" className="text-[16px]! text-text" />
        </StepHeader>
        <label className="flex cursor-pointer items-start gap-5 rounded-xl border border-border px-[18px] py-4" data-setup-minimal-row>
          <span className="flex-1">
            <span className="mb-1 block text-[15px] font-semibold">Minimal mode</span>
            <span className="block text-[13px] leading-normal text-muted">One line per session, state as a shape, no counts on icons. Every detail is still a hover away.</span>
          </span>
          <Switch checked={minimal} label="Minimal mode" onChange={(minimalMode) => update({ minimalMode })} dataAttrs={{ 'data-setup-minimal': true }} />
        </label>
        <section className="grid gap-3" aria-labelledby="setup-colours">
          <h2 id="setup-colours" className="text-[15px] font-semibold">
            Colours
          </h2>
          <RadioGroup label="Colours" className="grid grid-cols-2 gap-3">
            <AppearanceCard value="seshboard" title="Seshboard" detail="Colour for state and projects" tokens={colours} lines={[colours.error, colours.unread, colours.ok]} selected={!greys} onPick={() => update(appearancePatch('seshboard', { colorThemeId }))} />
            {grey && <AppearanceCard value="bw-light" title="Black and white" detail="Greys only, colour for errors" tokens={grey} lines={[grey.text, grey.muted, grey.faint]} selected={greys} onPick={() => update({ themeId: BLACK_AND_WHITE })} />}
          </RadioGroup>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] text-muted">Light or dark</span>
            <SegmentedControl<ColorScheme> mode="radio" label="Light or dark" segments={schemes} value={colorScheme} onChange={(colorScheme) => update({ colorScheme })} />
          </div>
        </section>
      </div>
      <LookPreview minimal={minimal} theme={greys ? 'Black and white' : 'Seshboard colours'} mode={mode} />
    </div>
  );
}

/**
 * A small window in the live theme's colours (rail, list and conversation), in Minimal mode or with every detail.
 * Hidden from screen readers: the caption says what it shows.
 */
function LookPreview({ minimal, theme, mode }: { minimal: boolean; theme: string; mode: 'light' | 'dark' }) {
  const group = 'mx-2 mt-2.5 mb-1.5 text-[10px] text-muted';
  const row = 'flex items-center gap-2 rounded-md px-2 text-[11.5px]';
  const rows: Array<{ title: string; state: 'needs' | 'working' | 'review'; meta: string; selected?: boolean }> = [
    { title: 'Fix the release workflow', state: 'needs', meta: 'Allow git push?' },
    { title: 'Fix the cart button', state: 'working', meta: 'Editing 3 files', selected: true },
    { title: 'Release notes', state: 'working', meta: 'Reading the changelog' },
    { title: 'Export the work log', state: 'review', meta: 'Done 4m ago' },
  ];
  const groups: Array<[string, typeof rows]> = [
    ['Needs you', rows.filter((r) => r.state === 'needs')],
    ['Working', rows.filter((r) => r.state === 'working')],
    ['To review', rows.filter((r) => r.state === 'review')],
  ];
  const mark = (state: (typeof rows)[number]['state']) =>
    state === 'needs' ? <span className="size-1.5 shrink-0 rounded-full bg-warn" /> : state === 'working' ? <span className="size-2 shrink-0 animate-spin rounded-full border-[1.5px] border-accent-ink border-t-transparent" /> : <span className="size-1.5 shrink-0 rounded-full bg-unread" />;
  const rail = (state: (typeof rows)[number]['state']) => (state === 'needs' ? 'bg-warn' : state === 'working' ? 'bg-accent-ink' : 'bg-unread');
  return (
    <figure className="m-0 mt-10 grid content-start gap-2.5" data-setup-preview data-setup-preview-minimal={minimal}>
      <div aria-hidden className="flex h-[360px] overflow-hidden rounded-[14px] border border-border shadow-[0_20px_40px_-24px_rgb(0_0_0/.3)]">
        <div className="grid w-[26px] content-start justify-items-center gap-2 border-r border-border bg-sidebar pt-2.5">
          <span className="size-3.5 rounded bg-accent" />
          {[0, 1, 2].map((i) => (
            <span key={i} className="relative size-2.5 rounded-[3px] bg-faint">
              {!minimal && i === 0 && <span className="absolute -top-1 -right-1.5 rounded-full bg-warn px-[3px] text-[7px] leading-[9px] font-bold text-bg">1</span>}
            </span>
          ))}
        </div>
        <div className="w-[170px] border-r border-border bg-sidebar px-1.5 py-2.5">
          {groups.map(([label, list]) => (
            <div key={label}>
              <p className={group}>{label}</p>
              {list.map((r) => (
                <div key={r.title} className={`${row} relative ${minimal ? 'h-[26px]' : 'h-10 py-1'} ${r.selected ? 'bg-selected' : ''}`}>
                  {!minimal && <span className={`absolute inset-y-1 left-0 w-[2px] rounded-full ${rail(r.state)}`} />}
                  {minimal && mark(r.state)}
                  <span className="grid min-w-0">
                    <span className={`truncate ${r.state === 'working' ? '' : 'font-semibold'}`}>{r.title}</span>
                    {!minimal && <span className={`truncate text-[9.5px] ${r.state === 'needs' ? 'text-warn' : 'text-muted'}`}>{r.meta}</span>}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="flex flex-1 flex-col gap-2 bg-bg p-3.5">
          <span className="h-1.5 w-3/5 rounded-full bg-border" />
          <span className="h-1.5 w-4/5 rounded-full bg-border/70" />
          <span className="h-1.5 w-1/2 rounded-full bg-border/70" />
          {!minimal && <span className="mt-1 h-10 rounded-lg bg-text/6" />}
          <span className="flex-1" />
          <span className="h-10 rounded-lg border border-field bg-card" />
        </div>
      </div>
      <figcaption className="text-[13px] text-muted" data-setup-preview-caption>
        Preview: Minimal mode {minimal ? 'on' : 'off'}, {theme}, {mode}.
      </figcaption>
    </figure>
  );
}
