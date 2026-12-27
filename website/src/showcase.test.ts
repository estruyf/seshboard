import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import features from './content/features.json' with { type: 'json' };
import { clipFeatures, shotFeatures } from './lib/showcase.ts';

/* The features page's list, its clips and the script that records them stay in step. */

const here = import.meta.dirname;
const clipsDir = join(here, 'assets', 'clips');
const all = [...clipFeatures, ...shotFeatures];
const filesOf = (clip: string) => ['dark', 'light'].flatMap((scheme) => [`${clip}-${scheme}.mp4`, `${clip}-${scheme}.webp`]);
const clipNames = clipFeatures.map((feature) => feature.clip);

describe('the features page', () => {
  it('shows features that features.json has, by their page', () => {
    const pages = new Set(features.features.map((feature) => feature.page));
    expect(all.filter((feature) => !pages.has(feature.page)).map((feature) => feature.page)).toEqual([]);
  });

  it('has each feature once, with a text and a description of its picture', () => {
    expect(new Set(all.map((feature) => feature.id)).size).toBe(all.length);
    expect(all.filter((feature) => !feature.title || !feature.text || !feature.alt)).toEqual([]);
  });

  it('has a dark and a light clip and poster for every feature with a clip, and no others', () => {
    // Without dot files (.DS_Store).
    const files = readdirSync(clipsDir).filter((file) => !file.startsWith('.'));
    expect(files.sort()).toEqual(clipNames.flatMap(filesOf).sort());
  });

  it('keeps each clip small', () => {
    const heavy = clipNames.flatMap(filesOf).filter((file) => statSync(join(clipsDir, file)).size > 600 * 1024);
    expect(heavy).toEqual([]);
  });

  it('has a dark and a light screenshot for the other features', () => {
    const missing = shotFeatures.flatMap(({ shot }) => [`${shot}-dark.png`, `${shot}-light.png`]).filter((file) => !existsSync(join(here, 'assets', 'screenshots', file)));
    expect(missing).toEqual([]);
  });

  it('shows the clips that scripts/website-clips.ts records', () => {
    // Read, not imported: the script starts the app's test driver, which the website doesn't install.
    const source = readFileSync(join(here, '..', '..', 'scripts', 'website-clips.ts'), 'utf8');
    const recorded = [...source.matchAll(/^ {4}name: '([^']+)',$/gm)].map((match) => match[1]!);
    expect(recorded.sort()).toEqual([...clipNames].sort());
  });
});
