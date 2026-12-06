import { describe, expect, it } from 'vitest';
import { compareVersions } from '@seshboard/protocol/client';
import { QUESTIONS } from './content.ts';
import { sentenceCount, type Highlight, type Release } from './whatsNew.ts';

// The files themselves, as the release step leaves them (content.ts reads the same globs).
const FILES = import.meta.glob<Release>('./releases/*.json', { eager: true, import: 'default' });
const IMAGES = new Set(Object.keys(import.meta.glob('./images/*.png')).map((path) => path.slice('./images/'.length)));
const QUESTION_IDS = Object.keys(QUESTIONS);

/** What a highlight must be: a short title, one to three sentences, and its picture in light and dark. */
function problems(h: Highlight): string[] {
  const out: string[] = [];
  if (!h.title.trim() || h.title.length > 60) out.push(`title "${h.title}" is empty or longer than 60`);
  const sentences = sentenceCount(h.text);
  if (sentences < 1 || sentences > 3 || h.text.length > 300) out.push(`"${h.title}" has ${sentences} sentences or more than 300 characters`);
  for (const mode of ['light', 'dark']) if (!IMAGES.has(`${h.image}-${mode}.png`)) out.push(`"${h.title}" has no images/${h.image}-${mode}.png`);
  if (h.question && !QUESTION_IDS.includes(h.question)) out.push(`"${h.title}" asks an unknown question ${h.question}`);
  return out;
}

describe('What’s new files', () => {
  it('names each file after its stable version, with one to four highlights that are short and have pictures', () => {
    for (const [path, release] of Object.entries(FILES)) {
      expect(path).toBe(`./releases/${release.version}.json`);
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(release.highlights.length, release.version).toBeGreaterThanOrEqual(1);
      expect(release.highlights.length, release.version).toBeLessThanOrEqual(4);
      expect(release.highlights.flatMap(problems), release.version).toEqual([]);
    }
  });

  it('has the welcome tour’s pictures', () => {
    for (const image of ['home', 'new-session', 'catch-up-banner', 'palette']) expect(problems({ title: 'x', text: 'One.', image }), image).toEqual([]);
  });

  it('keeps no release ahead of the app', async () => {
    const { version } = (await import('../../../../desktop/package.json')).default as { version: string };
    for (const release of Object.values(FILES)) expect(compareVersions(release.version, version), release.version).toBeLessThanOrEqual(0);
  });
});
