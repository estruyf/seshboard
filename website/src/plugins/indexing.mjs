// @ts-check
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where people and search engines find the site. */
export const PRODUCTION = 'https://seshboard.app';
/** The branch whose Cloudflare Pages build is served at seshboard.app (Settings › Build › Branch control there). */
export const PRODUCTION_BRANCH = 'main';

/**
 * The address a build is for, and whether it is a preview. Cloudflare Pages sets `CF_PAGES` in every build, so that
 * alone doesn't say preview: `CF_PAGES_BRANCH` does, the branch being built (`main` for seshboard.app, `dev` for
 * beta.seshboard.app, the pull request's own branch for its preview). `CF_PAGES_URL` is the address of that one
 * deployment (`https://<hash>.….pages.dev`), also for production, so only a preview may use it. Without the variables
 * (GitHub Actions, your own computer) it is a production build.
 * @param {Record<string, string | undefined>} env
 * @returns {{ site: string, preview: boolean }}
 */
export function buildTarget(env) {
  const preview = Boolean(env.CF_PAGES) && env.CF_PAGES_BRANCH !== PRODUCTION_BRANCH;
  return { preview, site: (preview && env.CF_PAGES_URL) || PRODUCTION };
}

/** Folders of the site that aren't its pages: the remote app and the companions' apps (apps/remote), and the search index. */
const NOT_PAGES = ['remote/', 'apps/', 'pagefind/'];

/** @param {string} html @param {RegExp} pattern */
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => match[1] ?? '');

/**
 * What would keep search engines off the real site, or let them into a preview. Takes the built files by their path
 * in the site (`sessions/sidebar/index.html`).
 * @param {Map<string, string>} files
 * @param {{ site: string, preview: boolean }} target
 * @returns {string[]}
 */
export function indexingProblems(files, { site, preview }) {
  /** @type {string[]} */
  const problems = [];
  const wrong = (/** @type {string} */ url) => url !== site && !url.startsWith(`${site}/`);
  let pages = 0;
  let sitemapPages = 0;
  for (const [path, text] of files) {
    if (NOT_PAGES.some((folder) => path.startsWith(folder))) continue;
    if (/^sitemap.*\.xml$/.test(path)) {
      const urls = all(text, /<loc>([^<]*)<\/loc>/g);
      if (path !== 'sitemap-index.xml') sitemapPages += urls.length;
      for (const url of urls.filter(wrong)) problems.push(`${path}: ${url} is not on ${site}`);
    }
    if (!path.endsWith('.html')) continue;
    const metas = all(text, /<meta\s([^>]*)>/gi);
    const noindex = metas.some((meta) => /name=["']?robots\b/i.test(meta) && /noindex/i.test(meta));
    // A page that moved (`redirects`) is noindex everywhere: its canonical is the new page.
    const moved = metas.some((meta) => /http-equiv=["']?refresh\b/i.test(meta));
    if (preview && !noindex) problems.push(`${path}: a preview without noindex`);
    if (!preview && noindex && !moved) problems.push(`${path}: noindex on the real site`);
    const canonical = all(text, /<link\s[^>]*rel="canonical"[^>]*href="([^"]*)"/gi);
    if (canonical.length !== 1) problems.push(`${path}: ${canonical.length} canonical links`);
    const images = all(text, /<meta\s[^>]*(?:property="og:image"|name="twitter:image")[^>]*content="([^"]*)"/gi);
    if (!moved) {
      pages += 1;
      if (images.length !== 2) problems.push(`${path}: og:image or twitter:image is missing`);
    }
    for (const url of [...canonical, ...images].filter(wrong)) problems.push(`${path}: ${url} is not on ${site}`);
  }
  if (pages === 0) problems.push('no pages in the build');
  if (sitemapPages === 0) problems.push('no pages in the sitemap');
  const robots = files.get('robots.txt');
  if (robots === undefined) problems.push('robots.txt is missing');
  // Also on a preview: a page a crawler may not read is a page whose noindex it doesn't see.
  else if (/^disallow:\s*\/\s*$/im.test(robots)) problems.push('robots.txt blocks the whole site');
  if (!preview && !robots?.includes(`Sitemap: ${site}/sitemap-index.xml`)) problems.push('robots.txt does not name the sitemap');
  if (preview && !files.get('_headers')?.includes('X-Robots-Tag: noindex')) problems.push('_headers does not send noindex on a preview');
  return problems;
}

/** @param {{ site: string, preview: boolean }} target */
const robotsTxt = ({ site, preview }) => (preview ? 'User-agent: *\nAllow: /\n' : `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap-index.xml\n`);

/**
 * Writes robots.txt, and on a preview a Cloudflare `_headers` file that says noindex for every file (the remote app
 * has no meta tag of its own). Then checks the build and fails it, wherever it runs. Goes last in `integrations`:
 * the sitemap has to be there.
 * @param {{ site: string, preview: boolean }} target
 * @returns {import('astro').AstroIntegration}
 */
export function indexing(target) {
  return {
    name: 'seshboard-indexing',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        writeFileSync(join(root, 'robots.txt'), robotsTxt(target));
        if (target.preview) writeFileSync(join(root, '_headers'), '/*\n  X-Robots-Tag: noindex\n');
        const files = new Map(
          readdirSync(root, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile() && /(\.html|\.xml|^robots\.txt|^_headers)$/.test(entry.name))
            .map((entry) => join(entry.parentPath, entry.name))
            .map((path) => [relative(root, path).split(sep).join('/'), readFileSync(path, 'utf8')]),
        );
        const problems = indexingProblems(files, target);
        if (problems.length > 0) {
          const more = problems.length > 20 ? `\n  and ${problems.length - 20} more` : '';
          throw new Error(`Search engines would get this ${target.preview ? 'preview' : 'site'} wrong:\n  ${problems.slice(0, 20).join('\n  ')}${more}`);
        }
        logger.info(target.preview ? `Preview at ${target.site}: every page says noindex.` : `Production at ${target.site}: every page can be indexed.`);
      },
    },
  };
}
