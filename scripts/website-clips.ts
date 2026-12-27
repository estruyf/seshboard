/**
 * The features page's clips: the demo app driven like in website-screenshots.ts (which starts it, with the same
 * made-up home folder), recorded while a drawn pointer does what the feature is about. Each clip is saved in
 * website/src/assets/clips as <name>-<dark|light>.mp4, without sound, with its first frame as <name>-<dark|light>.webp.
 *
 * Run: npm run website:clips [-- --only search,split] [-- --scheme dark]. Needs ffmpeg on the PATH.
 *
 * A clip has a `setup` (not recorded), a `take` (recorded, 5 to 15 seconds) and a `reset` that leaves the app as it was.
 * The app looks as it does after a new install, with only the sessions the clips need. Four clips also save a screenshot
 * for the homepage (`still`, website/src/assets/screenshots/home-*.png).
 * The names must match the `clip` of the features in website/src/lib/showcase.ts (website/src/showcase.test.ts checks).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import type { CDPSession, Locator } from 'playwright-core';
import sharp from 'sharp';
import type { PipelineDemo } from '../apps/desktop/scripts/screenshot-demo.ts';
import type { Tour } from './website-screenshots.ts';

/** The app's window in points (what a driven run opens at): small enough that its text is readable on the page. */
export const CLIP_SIZE = { width: 1280, height: 820 };
/** The video in pixels: sharp on a high-density screen without the weight of the full 2×. */
const VIDEO = { width: 1600, height: 1024 };
const FPS = 30;
/** Shorter or longer than this is a mistake in the clip. */
const SECONDS = { min: 5, max: 15 };

const clipsDir = join(import.meta.dirname, '..', 'website', 'src', 'assets', 'clips');

/** What the clips use of website-screenshots.ts, handed in so that script stays the one that runs. */
export interface ClipHelpers {
  leaveOneToReview(t: Tour): Promise<void>;
  openNewSession(t: Tour, project: string): Promise<void>;
  openPipelineTree(t: Tour, parent: string): Promise<void>;
  withPipelineRun(t: Tour, take: (demo: PipelineDemo) => Promise<void>): Promise<void>;
  /** Makes acme-store's origin read as a GitHub repository, until the returned function runs. */
  githubOrigin(world: Tour['world']): () => void;
  runHere(t: Tour, on: boolean): Promise<void>;
}

interface Clip {
  name: string;
  /** The sidebar stays open: the clip uses it. Closed in the others, so the feature is all there is to look at. */
  sidebar?: true;
  /** The working session runs in Seshboard, not in a terminal. */
  runsHere?: true;
  /** Also a screenshot, for the homepage: of the opening frame or of how the clip ends. */
  still?: { name: string; at: 'start' | 'end' };
  setup(t: Tour, h: ClipHelpers): Promise<void>;
  take(t: Tour, hand: Hand): Promise<void>;
  reset(t: Tour): Promise<void>;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Moves the drawn pointer at a person's pace. */
class Hand {
  private at = { x: CLIP_SIZE.width * 0.55, y: CLIP_SIZE.height * 0.62 };
  private readonly t: Tour;

  constructor(t: Tour) {
    this.t = t;
  }

  async start(): Promise<void> {
    await this.t.page.mouse.move(this.at.x, this.at.y);
  }

  async moveTo(target: string | Locator): Promise<void> {
    const locator = typeof target === 'string' ? await this.t.need(target, `the clip found no ${target}`) : target;
    const box = await locator.boundingBox();
    if (!box) throw new Error(`${String(target)} has no size`);
    await this.glide({ x: box.x + Math.min(box.width / 2, 120), y: box.y + box.height / 2 });
  }

  /** Eased, by the clock, so a slow machine only draws fewer steps. */
  async glide(to: { x: number; y: number }): Promise<void> {
    const from = this.at;
    const ms = 350 + Math.min(450, Math.hypot(to.x - from.x, to.y - from.y) * 0.6);
    const start = performance.now();
    for (let p = 0; p < 1; ) {
      p = Math.min(1, (performance.now() - start) / ms);
      const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      await this.t.page.mouse.move(from.x + (to.x - from.x) * eased, from.y + (to.y - from.y) * eased);
      await pause(8);
    }
    this.at = to;
  }

  async click(target: string | Locator, modifiers: Array<'Alt'> = []): Promise<void> {
    await this.moveTo(target);
    await pause(150);
    for (const key of modifiers) await this.t.page.keyboard.down(key);
    await this.t.page.mouse.down();
    await pause(70);
    await this.t.page.mouse.up();
    for (const key of modifiers) await this.t.page.keyboard.up(key);
  }

  async type(text: string): Promise<void> {
    await this.t.page.keyboard.type(text, { delay: 45 });
  }
}

/**
 * Draws the pointer, and keeps every frame free of this Mac: the screenshots clean the page once before each picture,
 * a clip has to do it as the text appears, before it is painted (a mutation observer runs before the next frame).
 */
async function prepare(t: Tour): Promise<void> {
  const homes = [t.world.home, `/private${t.world.home}`, homedir()].sort((a, b) => b.length - a.length);
  await t.page.evaluate(
    ({ homes, user }) => {
      const w = window as unknown as { clipLeaks?: string[]; clipClean?: () => void };
      if (w.clipClean) return w.clipClean();
      w.clipLeaks = [];
      const temp = /(\/private)?\/var\/folders\/\S*?\/T\/[A-Za-z0-9-]+/g;
      const clean = (node: Node) => {
        const text = node.nodeValue ?? '';
        let next = text;
        for (const home of homes) next = next.split(home).join('~');
        next = next.replace(temp, '~');
        if (next !== text) node.nodeValue = next;
        if (user.length >= 3 && next.includes(user)) w.clipLeaks!.push(next.slice(0, 120));
      };
      const walk = (root: Node) => {
        if (root.nodeType === Node.TEXT_NODE) return clean(root);
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) clean(node);
      };
      w.clipClean = () => walk(document.body);
      new MutationObserver((changes) => {
        for (const change of changes) {
          if (change.type === 'characterData') clean(change.target);
          else change.addedNodes.forEach(walk);
        }
      }).observe(document.body, { childList: true, characterData: true, subtree: true });
      w.clipClean();

      const style = document.createElement('style');
      style.textContent = `
        #clip-pointer { position: fixed; inset: 0 auto auto 0; z-index: 2147483647; width: 26px; height: 26px; pointer-events: none; filter: drop-shadow(0 1px 2px rgb(0 0 0 / .45)); }
        #clip-pointer::before { content: ''; position: absolute; left: -15px; top: -15px; width: 34px; height: 34px; border-radius: 50%; background: #ffd43b; opacity: 0; transform: scale(.4); }
        #clip-pointer.down::before { opacity: .5; transform: scale(1); }
        #clip-pointer:not(.down)::before { transition: opacity .35s, transform .35s; }
      `;
      document.head.append(style);
      const pointer = document.createElement('div');
      pointer.id = 'clip-pointer';
      pointer.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 1.5v18l4.8-4.6 3 6.9 3.2-1.4-3-6.7h6.8Z" fill="#15181f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      // Over dialogs too: a popover is in the top layer, where the last one shown is on top.
      document.documentElement.append(pointer);
      addEventListener('mousemove', (event) => (pointer.style.transform = `translate(${event.clientX - 3}px, ${event.clientY - 1}px)`), true);
      addEventListener('mousedown', () => pointer.classList.add('down'), true);
      addEventListener('mouseup', () => pointer.classList.remove('down'), true);
    },
    { homes, user: userInfo().username },
  );
}

/** Records what Chromium paints: a frame per change with its time, so nothing is captured twice and the pace is right. */
async function record(t: Tour, dir: string, take: () => Promise<void>): Promise<Array<{ file: string; at: number }>> {
  const cdp: CDPSession = await t.app.context().newCDPSession(t.page);
  const frames: Array<{ file: string; at: number }> = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = join(dir, `${String(frames.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, at: metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: CLIP_SIZE.width * 2, maxHeight: CLIP_SIZE.height * 2, everyNthFrame: 1 });
  try {
    await take();
  } finally {
    await cdp.send('Page.stopScreencast');
    await cdp.detach();
  }
  if (!frames.length) throw new Error('nothing was painted while the clip was recorded');
  frames.push({ file: frames.at(-1)!.file, at: Date.now() / 1000 });
  // Another size would be stretched into the video.
  const { width, height } = await sharp(frames[0]!.file).metadata();
  if (Math.abs(width! / height! - CLIP_SIZE.width / CLIP_SIZE.height) > 0.005) throw new Error(`the window is ${width}×${height}, not the shape of ${CLIP_SIZE.width}×${CLIP_SIZE.height}`);
  return frames;
}

function encode(frames: Array<{ file: string; at: number }>, dir: string, out: string): void {
  const list = frames.flatMap((frame, i) => {
    const next = frames[i + 1];
    return [`file '${frame.file}'`, ...(next ? [`duration ${Math.max(0.001, next.at - frame.at).toFixed(4)}`] : [])];
  });
  const listFile = join(dir, 'frames.txt');
  writeFileSync(listFile, `${list.join('\n')}\n`);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', `fps=${FPS},scale=${VIDEO.width}:${VIDEO.height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p`,
    '-an', '-c:v', 'libx264', '-preset', 'veryslow', '-tune', 'animation', '-crf', '27', '-g', '300',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-map_metadata', '-1', '-movflags', '+faststart', out,
  ]);
}

const HERO = 'Add dark mode toggle';
const CATCH_UP = 'Refactor auth middleware';
const WORKING = 'Fix rounding';
const NEEDS_YOU = 'Upgrade Stripe';
const pane = '[data-current-session]';

const rowOf = async (t: Tour, title: string) => `[data-sidebar-state] [data-session-id="${await t.sessionId(title)}"]`;

const clips: Clip[] = [
  {
    name: 'needs-you',
    still: { name: 'home-needs-you', at: 'start' },
    async setup(t, h) {
      await t.home();
      await h.leaveOneToReview(t);
    },
    async take(t, hand) {
      await pause(1_300);
      await hand.click('[data-home-needs]');
      await t.need(`${pane} [data-transcript-item]`, 'the session that needs you did not open');
      await pause(900);
      await hand.glide({ x: 760, y: 430 });
      await pause(2_800);
    },
    reset: (t) => t.home(),
  },
  {
    name: 'catch-up',
    still: { name: 'home-catch-up', at: 'end' },
    async setup(t) {
      await t.page.evaluate('window.seshboard.setPreferences({ catchUpSummaries: true })');
      await t.openSession(CATCH_UP);
      await t.need(`${pane} [data-catchup-strip]`, 'the catch-up strip did not show');
    },
    async take(t, hand) {
      await pause(1_000);
      await hand.click(`${pane} [data-catchup-show]`);
      await t.need(`${pane} [data-catchup-details]`, 'the catch-up did not open with its details');
      await pause(2_200);
      await hand.click(`${pane} [data-catchup-details-toggle]`);
      await t.gone(`${pane} [data-catchup-details]`, 'Details did not close');
      await pause(2_200);
    },
    async reset(t) {
      await t.click(`${pane} [data-catchup-collapse]`);
      await t.need(`${pane} [data-catchup-strip]`, 'the catch-up did not fold');
      await t.page.evaluate('window.seshboard.setPreferences({ catchUpSummaries: false })');
      await t.home();
    },
  },
  {
    name: 'ask',
    runsHere: true,
    async setup(t) {
      await t.openSession(WORKING);
    },
    async take(t, hand) {
      await pause(600);
      await hand.click(`${pane} [data-composer]`);
      await hand.type('Why were the totals off by a cent?');
      await pause(300);
      await hand.click(`${pane} [data-ask-button]`);
      await t.need(`${pane} [data-ask-panel] [data-ask-item="done"]`, 'the answer did not come in', 15_000);
      await pause(2_800);
    },
    async reset(t) {
      await t.click(`${pane} [data-ask-close]`);
      await t.gone(`${pane} [data-ask-panel]`, 'the Ask panel did not close');
      await t.home();
    },
  },
  {
    name: 'worktrees',
    async setup(t, h) {
      await h.openNewSession(t, 'acme-store');
      await t.q('[data-new-session-view] [data-composer]').fill('');
    },
    async take(t, hand) {
      await pause(600);
      await hand.click('[data-new-session-view] [data-composer]');
      await hand.type('Add product search with filters for price and brand.');
      await pause(300);
      await hand.click('[data-new-session-view] [data-worktree-switch]');
      await pause(900);
      // Never a click: this would start Claude Code.
      await hand.moveTo('[data-new-session-view] [data-start-menu]');
      await pause(1_900);
    },
    async reset(t) {
      await t.click('[data-new-session-view] [data-worktree-switch]');
      await t.q('[data-new-session-view] [data-composer]').fill('');
      await t.home();
    },
  },
  {
    name: 'split-view',
    runsHere: true,
    sidebar: true,
    still: { name: 'home-split', at: 'end' },
    async setup(t) {
      await t.openSession(HERO);
    },
    async take(t, hand) {
      await pause(1_000);
      await hand.click(await rowOf(t, WORKING), ['Alt']);
      await t.until(`document.querySelectorAll('[data-pane]').length === 2`, 'the second pane did not open');
      await pause(900);
      await hand.glide({ x: 1060, y: 400 });
      await pause(1_200);
      await hand.glide({ x: 560, y: 400 });
      await pause(1_600);
    },
    async reset(t) {
      for (let i = 0; i < 3 && (await t.page.locator('[data-close-pane]').count()); i++) {
        await t.page.locator('[data-close-pane]').last().click();
        await pause(300);
      }
      await t.gone('[data-split]', 'the panes did not close');
      await t.home();
    },
  },
  {
    name: 'changes',
    still: { name: 'home-changes', at: 'end' },
    async setup(t, h) {
      restoreOrigin = h.githubOrigin(t.world);
      await t.openSession(HERO);
    },
    async take(t, hand) {
      await pause(700);
      await hand.click('[data-toggle-changes]');
      await t.need('[data-changed-file]', 'the Changes panel listed no files');
      await pause(700);
      await hand.click('[data-changed-file="src/lib/theme.ts"] [data-file-toggle]');
      await t.need('[data-file-diff] div', 'the diff did not open');
      await pause(1_800);
      await hand.click('[data-git-button] [data-git-menu]');
      await t.need('[role="menu"] [data-git-step="pr"]', 'no Create PR… in the git menu');
      await pause(500);
      await hand.click('[role="menu"] [data-git-step="pr"]');
      await t.need('[data-pr-dialog] [data-pr-title]', 'the Create pull request dialog did not open');
      await pause(2_400);
    },
    async reset(t) {
      restoreOrigin?.();
      restoreOrigin = null;
      await t.escape();
      await t.gone('[data-pr-dialog]', 'Escape did not close Create pull request');
      await t.click('[data-changed-file="src/lib/theme.ts"] [data-file-toggle]');
      await t.click('[data-toggle-changes]');
      await t.gone('[data-changes-panel]', 'the Changes panel did not close');
      await t.home();
    },
  },
  {
    name: 'companions',
    async setup(t) {
      await t.home();
    },
    async take(t, hand) {
      await pause(700);
      await hand.click('[data-nav-companion="Nova"]');
      await t.need(`${pane} [data-thread-started]`, 'no message in her chat has a thread');
      await pause(1_600);
      await hand.click(`${pane} [data-thread-replies]`);
      await t.need('[data-thread-root]', 'the thread did not open');
      await pause(1_600);
      await hand.glide({ x: 1000, y: 380 });
      await pause(2_600);
    },
    reset: (t) => t.home(),
  },
  {
    name: 'pipelines',
    sidebar: true,
    async setup() {},
    async take(t, hand) {
      const { parent, validate1 } = run!.sessions;
      await pause(1_400);
      await hand.moveTo(`[data-current-session="${parent}"] [data-pipeline-tree] [data-pipeline-step="Validate"]`);
      await pause(1_500);
      await hand.click(`[data-sidebar-state] [data-tree-child][data-session-id="${validate1}"]`);
      await t.need(`[data-current-session="${validate1}"] [data-verdict="changes"]`, "Validate didn't show its verdict");
      await pause(500);
      await hand.glide({ x: 780, y: 500 });
      await pause(2_600);
    },
    reset: (t) => t.home(),
  },
  {
    name: 'search',
    async setup(t) {
      await t.home();
    },
    async take(t, hand) {
      await pause(500);
      await t.press('Meta+Shift+F');
      await t.need('[data-search] input', '⌘⇧F did not open search');
      await pause(400);
      await hand.type('theme');
      await t.need('[data-search-hit]', 'search found nothing', 30_000);
      await pause(1_500);
      const hit = t.page.locator('[data-search-hit]').nth(1);
      await hand.click((await hit.count()) ? hit : '[data-search-hit]');
      await t.need(`${pane} [data-transcript-item]`, 'the hit did not open its session');
      await pause(2_400);
    },
    async reset(t) {
      await t.escape(2);
      await t.home();
    },
  },
  {
    name: 'command-palette',
    async setup(t) {
      await t.home();
    },
    async take(t, hand) {
      await pause(600);
      await t.press('Meta+K');
      await t.need('[data-command-palette] [data-palette-command]', '⌘K did not open the palette');
      await pause(1_100);
      await hand.type('new session');
      await t.until(`document.querySelector('[data-command-palette] [data-palette-command]')?.dataset.paletteCommand === 'new-session'`, '"new session" did not find New session…');
      await pause(700);
      await t.press('Enter');
      await t.until(`document.querySelectorAll('[data-command-palette] [data-palette-project]').length >= 3`, 'New session… did not list the projects');
      await pause(900);
      await t.press('ArrowDown');
      await pause(400);
      await t.press('ArrowDown');
      await pause(1_600);
    },
    reset: async (t) => {
      await t.closePalette();
      await t.home();
    },
  },
];

export const clipNames = clips.map((clip) => clip.name);

async function showSidebar(t: Tour, open: boolean): Promise<void> {
  const now = await t.page.locator('[data-sidebar-toggle]').first().getAttribute('data-sidebar-toggle');
  if ((now === 'open') !== open) await t.click('[data-sidebar-toggle]');
}

/** A clip's screenshot, without the drawn pointer. */
async function still(t: Tour, name: string): Promise<void> {
  await t.page.addStyleTag({ content: '#clip-pointer { display: none; }' }).then(async (style) => {
    // As the clip left it: a split pane fades when the pointer and the focus are gone.
    await t.shot(name, { keepFocus: true, keepPointer: true });
    await style.evaluate((el) => (el as HTMLElement).remove());
  });
}

let restoreOrigin: (() => void) | null = null;
let run: PipelineDemo | null = null;

/** Records every clip (or the ones in `only`) in the scheme the app is in; returns the names that failed. */
export async function recordClips(t: Tour, h: ClipHelpers, only: Set<string> | null): Promise<string[]> {
  mkdirSync(clipsDir, { recursive: true });
  // What a new install starts with: a session is one line, and nothing is counted on the icons.
  // No notice about a long conversation either: it is about another feature.
  await t.page.evaluate('window.seshboard.setPreferences({ minimalMode: true, contextWarning: { enabled: false } })');
  const failed: string[] = [];
  for (const clip of clips) {
    if (only && !only.has(clip.name)) continue;
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-clip-'));
    const film = async () => {
      await showSidebar(t, true);
      if (clip.runsHere) await h.runHere(t, true);
      await clip.setup(t, h);
      if (!clip.sidebar) await showSidebar(t, false);
      const hand = new Hand(t);
      await prepare(t);
      if (clip.still?.at === 'start') await still(t, clip.still.name);
      await hand.start();
      await t.settle();
      await pause(400);
      const started = Date.now();
      const frames = await record(t, dir, () => clip.take(t, hand));
      const seconds = (Date.now() - started) / 1000;
      const leaks = (await t.page.evaluate('window.clipLeaks.splice(0)')) as string[];
      if (leaks.length) throw new Error(`personal data on screen: ${leaks[0]}`);
      if (clip.still?.at === 'end') await still(t, clip.still.name);
      await clip.reset(t);
      await showSidebar(t, true);
      if (seconds < SECONDS.min || seconds > SECONDS.max) throw new Error(`${seconds.toFixed(1)}s long, not ${SECONDS.min} to ${SECONDS.max}`);
      const out = join(clipsDir, `${clip.name}-${t.scheme}`);
      await sharp(frames[0]!.file).resize(VIDEO.width, VIDEO.height, { fit: 'fill' }).webp({ quality: 84 }).toFile(`${out}.webp`);
      encode(frames, dir, `${out}.mp4`);
      console.log(`  ${clip.name}-${t.scheme}.mp4  ${seconds.toFixed(1)}s, ${frames.length} frames, ${Math.round(statSync(`${out}.mp4`).size / 1024)} KB`);
    };
    try {
      if (clip.name === 'pipelines') {
        await h.withPipelineRun(t, async (demo) => {
          run = demo;
          const { parent } = demo.sessions;
          await h.openPipelineTree(t, parent);
          await t.click(`[data-sidebar-state] [data-session-id="${parent}"]`);
          await t.need(`[data-current-session="${parent}"] [data-pipeline-tree] [data-pipeline-step="Validate"][data-step-view="working"]`, "the parent didn't show the run's step tree");
          await film();
        });
      } else await film();
    } catch (error) {
      failed.push(clip.name);
      console.error(`✗ ${clip.name} (${t.scheme}): ${(error as Error).message.split('\n')[0]}`);
      await t.page.screenshot({ path: join(tmpdir(), `seshboard-clip-failed-${clip.name}.png`) }).catch(() => {});
      restoreOrigin?.();
      restoreOrigin = null;
      await t.escape(3).catch(() => {});
      await showSidebar(t, true).catch(() => {});
      await t.home().catch(() => {});
      await t.showSessions().catch(() => {});
    } finally {
      if (clip.runsHere) await h.runHere(t, false);
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return failed;
}
