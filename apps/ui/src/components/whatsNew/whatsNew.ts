import { channelOf, compareVersions } from '@seshboard/protocol/client';

/*
 * What's new: on the first start after an update, the release's highlights; on a new install, the welcome tour
 * (docs/releasing.md, What's new). Pure, so the rules are tested without a window.
 */

/** One page of the dialog: a title, one to three short sentences and a picture. */
export interface Highlight {
  title: string;
  text: string;
  /** A picture in `images/`, by name: `<image>-light.png` and `<image>-dark.png`. */
  image: string;
  /** A question to ask with it (`QUESTIONS`), such as turning a new feature on. */
  question?: string;
}

/** A release's highlights, one file in `releases/`. */
export interface Release {
  version: string;
  highlights: Highlight[];
}

export type WhatsNewView = { kind: 'welcome'; version: string; highlights: Highlight[] } | { kind: 'release'; version: string; highlights: Highlight[] };

/** The most pages a release shows, newest first, when someone skipped a few releases. */
export const MAX_PAGES = 6;

/**
 * What the first start of this version shows: the welcome tour on a new install, the highlights since the last
 * release this profile saw after an update (only this version's when it saw none yet), or nothing. A development
 * build and a beta show nothing: betas get no highlights, and a beta user sees the stable release's once on it.
 */
export function whatsNewOnStart(input: { version: string; dev: boolean; seen: string | null; welcomeShown: boolean; releases: readonly Release[]; welcome: Highlight[] }): WhatsNewView | null {
  const { version, dev, seen, releases } = input;
  if (dev) return null;
  if (!input.welcomeShown) return { kind: 'welcome', version, highlights: input.welcome };
  if (channelOf(version) === 'beta' || (seen && compareVersions(seen, version) >= 0)) return null;
  const shown = releases
    .filter((r) => channelOf(r.version) === 'stable' && compareVersions(r.version, version) <= 0 && (seen ? compareVersions(r.version, seen) > 0 : r.version === version))
    .sort((a, b) => compareVersions(b.version, a.version));
  const highlights = shown.flatMap((r) => r.highlights).slice(0, MAX_PAGES);
  return highlights.length ? { kind: 'release', version, highlights } : null;
}

/** What's new from the palette: the newest release's highlights up to this version, else the welcome tour. */
export function whatsNewOnRequest(version: string, releases: readonly Release[], welcome: Highlight[]): WhatsNewView {
  const newest = releases.filter((r) => channelOf(r.version) === 'stable' && compareVersions(r.version, version) <= 0 && r.highlights.length).sort((a, b) => compareVersions(b.version, a.version))[0];
  return newest ? { kind: 'release', version: newest.version, highlights: newest.highlights } : { kind: 'welcome', version, highlights: welcome };
}

/** How many sentences a text has, for the check that keeps each highlight to one to three. */
export const sentenceCount = (text: string): number => text.split(/(?<=[.!?])\s+/).filter((s) => s.trim()).length;
