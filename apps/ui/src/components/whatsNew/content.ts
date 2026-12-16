import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import type { Highlight, Release } from './whatsNew.ts';

/*
 * What's new's words and pictures. A release's highlights are a file in `releases/` (`<version>.json`), and their
 * pictures sit in `images/`: whoever cuts the release picks them (docs/releasing.md, What's new). `content.test.ts`
 * checks every file.
 */

/** Every release's highlights, by the files in `releases/`. */
export const RELEASES: Release[] = Object.values(import.meta.glob<Release>('./releases/*.json', { eager: true, import: 'default' }));

const IMAGES = import.meta.glob<string>('./images/*.png', { eager: true, import: 'default' });

/** A highlight's picture in light and dark; null when it is missing. */
export function imageOf(name: string): { light: string; dark: string } | null {
  const light = IMAGES[`./images/${name}-light.png`];
  const dark = IMAGES[`./images/${name}-dark.png`];
  return light && dark ? { light, dark } : null;
}

/** The welcome tour on a new install: what Seshboard is for, in four pages. */
export function welcome(): Highlight[] {
  return [
    { title: 'All your sessions in one place', text: 'Every Claude Code session on this computer shows in the sidebar. The ones that need you come first.', image: 'home' },
    { title: 'Start a session', text: 'New session picks the project, the model and whether it gets its own worktree. Type what you want, and Claude starts.', image: 'new-session' },
    { title: 'Review what finished', text: 'When Claude ends a turn, the session waits under To review. Open it to read the reply, see what changed and commit. For a short summary on top, turn on catch-up summaries in Settings › Conversation.', image: 'main-window' },
    { title: 'Everything from the keyboard', text: `${formatKeys(keysFor('palette.commands'))} opens the command palette. Every action is in it.`, image: 'palette' },
  ];
}

/**
 * Questions a highlight can ask, by id: a sentence and what Yes does. Only when `applies` says it fits (agents across
 * computers asks only someone with a paired computer). The first one comes with agents across computers (#419).
 */
export interface Question {
  ask: string;
  yes: string;
  no: string;
  applies(): boolean;
  answer(yes: boolean): void;
}
export const QUESTIONS: Record<string, Question> = {};
