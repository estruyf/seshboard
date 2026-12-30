import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/* Search results show a page's title and description without the sidebar around them, so each page needs its own. */
const docs = join(import.meta.dirname, 'content', 'docs');
const pages = readdirSync(docs, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.mdx?$/.test(path))
  .map((path) => {
    const frontmatter = readFileSync(join(docs, path), 'utf8').split(/^---$/m)[1] ?? '';
    const field = (name: string) => new RegExp(`^${name}: (.+)$`, 'm').exec(frontmatter)?.[1]?.trim() ?? '';
    return { path, title: field('title'), description: field('description') };
  });

/** The pages that share a value with another one, or have none. */
function shared(field: 'title' | 'description'): string[] {
  return pages.filter((page) => !page[field] || pages.some((other) => other !== page && other[field] === page[field])).map((page) => `${page.path}: ${page[field]}`);
}

describe('the titles and descriptions of the docs pages', () => {
  it('are there, and no two pages share one', () => {
    expect(pages.length).toBeGreaterThan(50);
    expect(shared('title')).toEqual([]);
    expect(shared('description')).toEqual([]);
  });
});
