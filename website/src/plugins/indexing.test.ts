import { describe, expect, it } from 'vitest';
import { buildTarget, indexingProblems } from './indexing.mjs';

const url = 'https://b9525bff.switchboard-3c7.pages.dev';
const real = 'https://seshboard.app';

describe('buildTarget', () => {
  it('is the real site for main on Cloudflare Pages, whatever address that deployment has', () => {
    expect(buildTarget({ CF_PAGES: '1', CF_PAGES_BRANCH: 'main', CF_PAGES_URL: url })).toEqual({ site: real, preview: false });
  });

  it('is a preview for every other branch, and when the branch is unknown', () => {
    for (const branch of ['dev', 'fix/website-indexing', 'main-2', undefined]) {
      expect(buildTarget({ CF_PAGES: '1', CF_PAGES_BRANCH: branch, CF_PAGES_URL: url })).toEqual({ site: url, preview: true });
    }
  });

  it('is the real site outside Cloudflare Pages', () => {
    expect(buildTarget({})).toEqual({ site: real, preview: false });
  });
});

describe('indexingProblems', () => {
  const noindex = '<meta name="robots" content="noindex, nofollow"/>';
  const page = (site: string, robots = '') =>
    `<link rel="canonical" href="${site}/a/"/>${robots}<meta property="og:image" content="${site}/og.png"/><meta name="twitter:image" content="${site}/og.png"/>`;
  const build = (site: string, html: string, extra: Record<string, string> = {}) =>
    new Map(
      Object.entries({
        'a/index.html': html,
        'sitemap-index.xml': `<loc>${site}/sitemap-0.xml</loc>`,
        'sitemap-0.xml': `<loc>${site}/a/</loc>`,
        'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap-index.xml\n`,
        ...extra,
      }),
    );
  const production = { site: real, preview: false };
  const preview = { site: url, preview: true };
  const headers = { _headers: '/*\n  X-Robots-Tag: noindex\n' };

  it('passes a good production build and a good preview', () => {
    expect(indexingProblems(build(real, page(real)), production)).toEqual([]);
    expect(indexingProblems(build(url, page(url, noindex), headers), preview)).toEqual([]);
  });

  it('fails production with noindex, or an address of the deployment', () => {
    expect(indexingProblems(build(real, page(real, noindex)), production)).toEqual(['a/index.html: noindex on the real site']);
    // The canonical, the two images, the sitemap index, the sitemap and robots.txt.
    expect(indexingProblems(build(url, page(url)), production)).toHaveLength(6);
    // A longer host that starts the same is not the site.
    expect(indexingProblems(build(real, page(`${real}.evil.com`)), production)).toHaveLength(3);
  });

  it('fails a preview without noindex, in the page or in the headers', () => {
    expect(indexingProblems(build(url, page(url), headers), preview)).toEqual(['a/index.html: a preview without noindex']);
    expect(indexingProblems(build(url, page(url, noindex)), preview)).toEqual(['_headers does not send noindex on a preview']);
  });

  it('fails when there is nothing to check, or robots.txt blocks the site', () => {
    expect(indexingProblems(new Map(), production)).not.toEqual([]);
    expect(indexingProblems(build(real, page(real), { 'robots.txt': `User-agent: *\nDisallow: /\nSitemap: ${real}/sitemap-index.xml` }), production)).toEqual(['robots.txt blocks the whole site']);
  });

  it('lets a page that moved say noindex, and leaves the remote app alone', () => {
    const moved = `<meta http-equiv="refresh" content="0;url=/a/">${noindex}<link rel="canonical" href="${real}/a/">`;
    expect(indexingProblems(build(real, page(real), { 'old/index.html': moved, 'apps/index.html': noindex }), production)).toEqual([]);
  });
});
