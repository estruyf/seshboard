import { describe, expect, it } from 'vitest';
import { WORKING_ROUND_MS } from '@seshboard/protocol/working-panel';
import { DND_UNTIL_OFF } from '@seshboard/protocol/bridge';
import { jackLevels, FRAME_COUNT } from './dockActivity.ts';
import {
  countsLine,
  FREE_JACK_CENTRES,
  STILL_LEVELS,
  workingLevels,
  IDLE_LEVELS,
  LIGHT_INK,
  MenuBar,
  menuBarState,
  paintTrayIcon,
  panelHeight,
  panelPosition,
  quitsWhenAllClosed,
  TEMPLATE_INK,
  TRAY_FRAME_COUNT,
  TRAY_FRAME_MS,
  trayLevels,
  nextTrayRefresh,
  sameSwitch,
  trayMenu,
  dndMenu,
  trayTitle,
  trayTooltip,
  type MenuBarHost,
} from './menuBar.ts';

/** A pixel's alpha at a jack's centre, on a `size` icon. */
const alphaAt = (bitmap: Buffer, size: number, [x, y]: readonly [number, number]) => {
  const px = Math.floor(((x - 100) / 824) * size);
  const py = Math.floor(((y - 100) / 824) * size);
  return bitmap[(py * size + px) * 4 + 3]!;
};

describe('the icon state', () => {
  it('is needs you with any count, else working, else idle', () => {
    expect(menuBarState({ working: 0, needsYou: 0 })).toBe('idle');
    expect(menuBarState({ working: 2, needsYou: 0 })).toBe('working');
    expect(menuBarState({ working: 2, needsYou: 1 })).toBe('needs-you');
    expect(menuBarState({ working: 0, needsYou: 1 })).toBe('needs-you');
  });

  it('names the state in the tooltip, and the count next to the icon on macOS only', () => {
    expect(trayTooltip({ working: 3, needsYou: 1 })).toBe('Seshboard: 3 working, 1 needs you');
    expect(trayTooltip({ working: 0, needsYou: 2 })).toBe('Seshboard: 2 need you');
    expect(trayTooltip({ working: 0, needsYou: 0 })).toBe('Seshboard: nothing running');
    expect(countsLine({ working: 2, needsYou: 1 })).toBe('2 working · 1 needs you');
    expect(trayTitle({ working: 1, needsYou: 2 }, 'darwin')).toBe('2');
    expect(trayTitle({ working: 1, needsYou: 0 }, 'darwin')).toBe('');
    expect(trayTitle({ working: 1, needsYou: 2 }, 'win32')).toBe('');
  });
});

describe('the frames', () => {
  it('go round the free jacks in the shared order, at about four frames a second', () => {
    expect(TRAY_FRAME_MS * TRAY_FRAME_COUNT).toBe(WORKING_ROUND_MS);
    expect(1000 / TRAY_FRAME_MS).toBe(4);
    for (let frame = 0; frame < TRAY_FRAME_COUNT; frame++) expect(trayLevels(frame)).toEqual(workingLevels(frame / TRAY_FRAME_COUNT));
    // In step with the Dock: the same light at the same point of the round.
    for (let frame = 0; frame < TRAY_FRAME_COUNT; frame++) {
      const dock = jackLevels((frame / TRAY_FRAME_COUNT) * FRAME_COUNT);
      trayLevels(frame).forEach((level, i) => expect(level).toBeCloseTo(dock[i]!));
    }
    // The brightest jack moves forward through the order.
    const heads = Array.from({ length: TRAY_FRAME_COUNT }, (_, f) => {
      const levels = trayLevels(f);
      return levels.indexOf(Math.max(...levels));
    });
    expect(heads[0]).toBe(0);
    expect(heads.at(-1)).toBe(FREE_JACK_CENTRES.length - 1);
    expect(FREE_JACK_CENTRES).toEqual([
      [512, 312],
      [712, 312],
      [312, 512],
      [512, 512],
      [712, 712],
    ]);
  });

  it('draws plugged jacks solid, free ones as rings, and fills the lit one', () => {
    const size = 32;
    const idle = paintTrayIcon(size, IDLE_LEVELS, TEMPLATE_INK);
    expect(idle).toHaveLength(size * size * 4);
    // A plugged jack (top left) is solid in the middle; a free one (top middle) is empty there, a ring.
    expect(alphaAt(idle, size, [312, 312])).toBeGreaterThan(220);
    expect(alphaAt(idle, size, [512, 312])).toBe(0);
    const lit = paintTrayIcon(size, [1, 0, 0, 0, 0], TEMPLATE_INK);
    expect(alphaAt(lit, size, [512, 312])).toBeGreaterThan(220);
    expect(alphaAt(lit, size, [712, 312])).toBe(0);
  });

  it('has one still frame with every free jack filled for Reduce motion', () => {
    const still = paintTrayIcon(32, STILL_LEVELS, TEMPLATE_INK);
    for (const centre of FREE_JACK_CENTRES) expect(alphaAt(still, 32, centre)).toBeGreaterThan(150);
  });

  it('puts the needs-you dot in the corner on Windows, in pink', () => {
    const size = 32;
    const plain = paintTrayIcon(size, IDLE_LEVELS, LIGHT_INK);
    const dotted = paintTrayIcon(size, IDLE_LEVELS, LIGHT_INK, true);
    const i = ((size - 5) * size + (size - 5)) * 4;
    expect(dotted[i + 2]).toBe(0xed);
    expect(dotted[i + 3]).toBeGreaterThan(200);
    expect(plain[i + 2]).toBe(0xff);
  });
});

describe('the panel', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };
  it('sits under a menu bar icon and above a taskbar icon, inside the screen', () => {
    expect(panelPosition({ x: 1200, y: 0, width: 24, height: 24 }, { width: 380, height: 400 }, workArea)).toEqual({ x: 1022, y: 31 });
    // Near the right edge it moves left to stay on screen.
    expect(panelPosition({ x: 1420, y: 0, width: 24, height: 24 }, { width: 380, height: 400 }, workArea).x).toBe(1440 - 380 - 8);
    // Windows: the taskbar under the work area.
    const windows = { x: 0, y: 0, width: 1920, height: 1040 };
    expect(panelPosition({ x: 1700, y: 1048, width: 24, height: 24 }, { width: 380, height: 400 }, windows)).toEqual({ x: 1522, y: 1040 - 400 - 6 });
  });

  it('is as tall as its content, up to 70% of the screen', () => {
    expect(panelHeight(300.2, workArea)).toBe(301);
    expect(panelHeight(5000, workArea)).toBe(612);
  });
});

describe('closing the last window', () => {
  it('quits on Windows and Linux only when Keep running is off, and never on macOS', () => {
    expect(quitsWhenAllClosed('win32', false)).toBe(true);
    expect(quitsWhenAllClosed('linux', false)).toBe(true);
    expect(quitsWhenAllClosed('win32', true)).toBe(false);
    expect(quitsWhenAllClosed('linux', true)).toBe(false);
    expect(quitsWhenAllClosed('darwin', false)).toBe(false);
    expect(quitsWhenAllClosed('darwin', true)).toBe(false);
  });
});

describe('the right-click menu', () => {
  it('says the counts, then Open, New session, Do not disturb and Quit', () => {
    const items = trayMenu({ working: 2, needsYou: 1 }, null);
    expect(items[0]).toEqual({ kind: 'line', label: '2 working · 1 needs you' });
    expect(items.flatMap((item) => (item.kind === 'action' || item.kind === 'pause' || item.kind === 'triggers' || item.kind === 'schedules' ? [item.label] : []))).toEqual(['Open Seshboard', 'New session…', 'Triggers: on', 'Schedules: on', 'Do not disturb', 'Quit Seshboard']);
    const now = new Date(2026, 11, 1, 11, 0).getTime();
    const pause = (until: number | null) => trayMenu({ working: 0, needsYou: 0 }, until, undefined, now).find((item) => item.kind === 'pause');
    expect(pause(null)?.kind === 'pause' && pause(null)!.choices.map((c) => c.id)).toEqual(['30m', '1h', '2h', 'tomorrow', 'off']);
    // While on: its end in the label, and Turn off first.
    const on = pause(new Date(2026, 11, 1, 12, 30).getTime());
    expect(on?.kind === 'pause' && [on.label, on.choices[0]]).toEqual(['Do not disturb: until 12:30', { id: 'resume', label: 'Turn off' }]);
    // One that ended reads as off.
    expect(pause(now - 1)?.label).toBe('Do not disturb');
    expect(dndMenu(DND_UNTIL_OFF, now).label).toBe('Do not disturb: until you turn it off');
  });
});

describe('the Triggers switch in the right-click menu', () => {
  const NOW = new Date(2026, 11, 1, 11, 0).getTime();
  const triggers = (on: boolean, offUntil: number | null = null) => trayMenu({ working: 0, needsYou: 0 }, null, { on, offUntil }, NOW).find((item) => item.kind === 'triggers');

  it('offers the three ways to turn it off while it is on', () => {
    const item = triggers(true);
    expect(item?.kind === 'triggers' && [item.label, item.choices.map((c) => [c.id, c.label])]).toEqual([
      'Triggers: on',
      [
        ['hour', 'Off for 1 hour'],
        ['tomorrow', 'Off until tomorrow morning'],
        ['manual', 'Off until I turn it on'],
      ],
    ]);
  });

  it('says when it comes back on, and offers Turn on first while it is off', () => {
    const timed = triggers(false, new Date(2026, 11, 1, 14, 0).getTime());
    expect(timed?.kind === 'triggers' && [timed.label, timed.choices[0]]).toEqual(['Triggers: off until 14:00', { id: 'on', label: 'Turn on' }]);
    const manual = triggers(false);
    expect(manual?.kind === 'triggers' && manual.label).toBe('Triggers: off');
    expect(manual?.kind === 'triggers' && manual.choices.map((c) => c.id)).toEqual(['on', 'hour', 'tomorrow', 'manual']);
  });
});

describe('the Schedules switch in the right-click menu', () => {
  const NOW = new Date(2026, 11, 1, 11, 0).getTime();
  const schedules = (on: boolean, offUntil: number | null = null) => trayMenu({ working: 0, needsYou: 0 }, null, { on: true, offUntil: null }, NOW, { on, offUntil }).find((item) => item.kind === 'schedules');

  it('mirrors the Triggers switch: the same ways to turn it off, and Turn on first while it is off', () => {
    const on = schedules(true);
    expect(on?.kind === 'schedules' && [on.label, on.choices.map((c) => c.id)]).toEqual(['Schedules: on', ['hour', 'tomorrow', 'manual']]);
    const timed = schedules(false, new Date(2026, 11, 1, 14, 0).getTime());
    expect(timed?.kind === 'schedules' && [timed.label, timed.choices.map((c) => c.id)]).toEqual(['Schedules: off until 14:00', ['on', 'hour', 'tomorrow', 'manual']]);
    const manual = schedules(false);
    expect(manual?.kind === 'schedules' && manual.label).toBe('Schedules: off');
  });

  it('sits right after the Triggers switch, and leaves it as it is', () => {
    const items = trayMenu({ working: 0, needsYou: 0 }, null, { on: false, offUntil: null }, NOW, { on: true, offUntil: null });
    const at = items.findIndex((item) => item.kind === 'triggers');
    const triggers = items[at];
    expect(triggers?.kind === 'triggers' && triggers.label).toBe('Triggers: off');
    expect(items[at + 1]?.kind).toBe('schedules');
  });
});

describe('when the labels are said again', () => {
  const NOW = new Date(2026, 11, 1, 11, 0).getTime();
  const MIDNIGHT = new Date(2026, 11, 2, 0, 0).getTime();

  it('waits for midnight while a switch is off until a later day', () => {
    expect(nextTrayRefresh({ on: false, offUntil: new Date(2026, 11, 2, 8, 0).getTime() }, NOW)).toBe(MIDNIGHT);
    expect(nextTrayRefresh([{ on: true, offUntil: null }, { on: false, offUntil: new Date(2026, 11, 3, 8, 0).getTime() }], NOW)).toBe(MIDNIGHT);
  });

  it('has nothing to wait for when no label changes with the day', () => {
    // The engine turns it on at 14:00 and says so: that builds the menu again.
    expect(nextTrayRefresh({ on: false, offUntil: new Date(2026, 11, 1, 14, 0).getTime() }, NOW)).toBeNull();
    expect(nextTrayRefresh({ on: false, offUntil: NOW - 1 }, NOW)).toBeNull();
    expect(nextTrayRefresh({ on: true, offUntil: null }, NOW)).toBeNull();
    expect(nextTrayRefresh([{ on: false, offUntil: null }, { on: true, offUntil: null }], NOW)).toBeNull();
  });
});

describe('when the menu is built again', () => {
  it('only when a switch reads differently', () => {
    expect(sameSwitch({ on: true, offUntil: null }, { on: true, offUntil: null })).toBe(true);
    expect(sameSwitch({ on: false, offUntil: 5 }, { on: false, offUntil: 5 })).toBe(true);
    expect(sameSwitch({ on: false, offUntil: 5 }, { on: false, offUntil: 6 })).toBe(false);
    expect(sameSwitch({ on: false, offUntil: null }, { on: true, offUntil: null })).toBe(false);
  });
});

describe('MenuBar', () => {
  function host(platform: NodeJS.Platform = 'darwin', reduced = false) {
    const h = {
      calls: [] as string[],
      images: [] as string[],
      titles: [] as string[],
      tips: [] as string[],
      timers: [] as { ms: number; tick: () => void; stopped: boolean }[],
      reduced,
      host: null as unknown as MenuBarHost<string>,
    };
    let made = 0;
    h.host = {
      platform,
      show: (image) => (h.calls.push('show'), h.images.push(image)),
      hide: () => h.calls.push('hide'),
      setImage: (image) => h.images.push(image),
      setTitle: (title) => h.titles.push(title),
      setToolTip: (tip) => h.tips.push(tip),
      setMenu: () => {},
      image: (frames, template) => `image-${made++}-${frames.map((f) => f.size).join('+')}-${template ? 'template' : 'plain'}`,
      reducedMotion: () => h.reduced,
      darkTaskbar: () => true,
      every: (ms, tick) => {
        const timer = { ms, tick, stopped: false };
        h.timers.push(timer);
        return () => void (timer.stopped = true);
      },
    };
    return h;
  }

  it('shows a still template icon while idle, and nothing when off', () => {
    const h = host();
    const bar = new MenuBar(h.host);
    bar.setEnabled(true);
    expect(h.calls).toEqual(['show']);
    expect(h.images[0]).toMatch(/16\+32-template$/);
    expect(h.timers).toHaveLength(0);
    expect(h.tips.at(-1)).toBe('Seshboard: nothing running');
    bar.setEnabled(false);
    expect(h.calls).toEqual(['show', 'hide']);
    expect(bar.visible).toBe(false);
  });

  it('moves the light while something works, and stops when it is done', () => {
    const h = host();
    const bar = new MenuBar(h.host);
    bar.setEnabled(true);
    bar.setCounts({ working: 1, needsYou: 0 });
    expect(bar.animating).toBe(true);
    expect(h.timers[0]!.ms).toBe(TRAY_FRAME_MS);
    for (let i = 0; i < TRAY_FRAME_COUNT; i++) h.timers[0]!.tick();
    // Six frames, then the first one again (made once, reused).
    const frames = h.images.slice(-TRAY_FRAME_COUNT - 1);
    expect(new Set(frames.slice(1)).size).toBe(TRAY_FRAME_COUNT);
    expect(frames.at(-1)).toBe(frames[0]);
    bar.setCounts({ working: 0, needsYou: 0 });
    expect(h.timers[0]!.stopped).toBe(true);
    expect(bar.animating).toBe(false);
  });

  it('shows the count with needs you, moving while work goes on and still otherwise', () => {
    const h = host();
    const bar = new MenuBar(h.host);
    bar.setEnabled(true);
    bar.setCounts({ working: 1, needsYou: 2 });
    expect(bar.state).toBe('needs-you');
    expect(bar.animating).toBe(true);
    expect(h.titles.at(-1)).toBe('2');
    bar.setCounts({ working: 0, needsYou: 2 });
    expect(bar.animating).toBe(false);
    bar.setCounts({ working: 0, needsYou: 0 });
    expect(h.titles.at(-1)).toBe('');
  });

  it('shows one still frame with Reduce motion', () => {
    const h = host('darwin', true);
    const bar = new MenuBar(h.host);
    bar.setEnabled(true);
    bar.setCounts({ working: 2, needsYou: 0 });
    expect(bar.animating).toBe(false);
    expect(h.timers).toHaveLength(0);
  });

  it('draws plain images with a dot on Windows while something needs you, and no title', () => {
    const h = host('win32');
    const bar = new MenuBar(h.host);
    bar.setEnabled(true);
    expect(h.images[0]).toMatch(/plain$/);
    const before = h.images.length;
    bar.setCounts({ working: 0, needsYou: 1 });
    expect(h.images[before]).not.toBe(h.images[0]);
    expect(h.titles.every((t) => t === '')).toBe(true);
    expect(h.tips.at(-1)).toBe('Seshboard: 1 needs you');
  });
});
