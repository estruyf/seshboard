/** The links of the bar at the top of every page (overrides/Header.astro) and of its menu on a phone. */
export interface SiteLink {
  label: string;
  /** A page of the site without the base (`/features/`), or a full address. */
  href: string;
  /** The part of the site it stands for; none for a link to another site. */
  section?: SiteSection;
}
export type SiteSection = 'features' | 'docs' | 'changelog';

export const REPOSITORY = 'https://github.com/estruyf/seshboard';
export const DOWNLOAD = `${REPOSITORY}/releases/latest`;

export const siteLinks: SiteLink[] = [
  { label: 'Features', href: '/features/', section: 'features' },
  { label: 'Docs', href: '/getting-started/install/', section: 'docs' },
  { label: 'Changelog', href: '/changelog/', section: 'changelog' },
  { label: 'GitHub', href: REPOSITORY },
];

/** The section a page is in, from its Starlight id (`''` or `index` for the homepage): every other page is docs. */
export function sectionOf(id: string): SiteSection | null {
  const page = id.replace(/^\/|\/$/g, '');
  if (page === '' || page === 'index' || page === '404') return null;
  if (page === 'features' || page === 'changelog') return page;
  return 'docs';
}

/** A link's `aria-current` on a page: `page` on the page itself, `true` on the others of its section. */
export function currentOf(link: SiteLink, id: string): 'page' | 'true' | undefined {
  if (!link.section || link.section !== sectionOf(id)) return undefined;
  return link.href.replace(/^\/|\/$/g, '') === id.replace(/^\/|\/$/g, '') ? 'page' : 'true';
}
