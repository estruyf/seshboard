// @ts-check
import { satteri } from '@astrojs/markdown-satteri';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import { buildTarget, indexing } from './src/plugins/indexing.mjs';
import { tableLabels } from './src/plugins/tableLabels.mjs';
import { withBase } from './src/plugins/withBase.mjs';
import { sidebar } from './src/sidebar.mjs';

/*
 * The site lives at the root of its own domain, seshboard.app, on Cloudflare Pages: `main` is the site, `dev` and
 * pull requests are previews (`buildTarget`; docs/releasing.md, Where the website is hosted). Pages link to each
 * other as `/sessions/sidebar/`, and `withBase` puts the base in front at build time, so moving the site under a
 * path only needs the address in `buildTarget` and `base` changed.
 */
const target = buildTarget(process.env);
const { site, preview } = target;
const base = '/';
const prefix = base.replace(/\/$/, '');
/** Pages built from the app's code (src/pages), which the links validator can't see into. */
const generatedPages = new RegExp(`^${prefix}/(keyboard-shortcuts|changelog)/(#.*)?$`);

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  // Pages that moved: the old address still lands on the new one.
  redirects: { '/sessions/side-questions/': '/sessions/ask/' },
  markdown: {
    // Runs before the links validator (which the plugin adds after these), so it checks the links as they ship.
    processor: satteri({ hastPlugins: [withBase(base), tableLabels()] }),
  },
  integrations: [
    starlight({
      title: 'Seshboard',
      description: 'A fast app for Mac, Windows and Linux that runs your Claude Code, GitHub Copilot and Codex sessions, with your issue tracker, pull requests and running app right next to them.',
      logo: { src: './src/assets/logo.svg', alt: 'Seshboard' },
      favicon: '/favicon.svg',
      customCss: ['./src/styles/switchboard.css'],
      head: [
        // A preview must not compete with the real site in search results.
        ...(preview ? [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' } }] : []),
        { tag: 'meta', attrs: { property: 'og:image', content: `${site}${prefix}/og.png` } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: `${site}${prefix}/og.png` } },
      ],
      components: {
        Header: './src/components/overrides/Header.astro',
        Sidebar: './src/components/overrides/Sidebar.astro',
        ThemeProvider: './src/components/overrides/ThemeProvider.astro',
        ThemeSelect: './src/components/overrides/ThemeSelect.astro',
        Hero: './src/components/overrides/Hero.astro',
        Footer: './src/components/overrides/Footer.astro',
      },
      editLink: { baseUrl: 'https://github.com/estruyf/seshboard/edit/main/website/' },
      credits: false,
      sidebar,
      plugins: [starlightLinksValidator({ exclude: ({ link }) => generatedPages.test(link) })],
    }),
    // Last: it checks the pages and the sitemap the others made.
    indexing(target),
  ],
});
