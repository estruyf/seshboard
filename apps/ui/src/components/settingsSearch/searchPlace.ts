import type { SettingsSection } from '../../state/sessionsStore.ts';

/**
 * Where Settings' one search field is: big at the top of the Overview while the Overview is the page, else small at
 * the top of the menu. Never both, so one screen has one search field and one query.
 */
export function searchFieldPlace(page: SettingsSection): 'overview' | 'nav' {
  return page === 'overview' ? 'overview' : 'nav';
}

/**
 * Where the keyboard starts when Settings opens. On the Overview, in its search field, so typing searches at once.
 * On another page (opened from a link, the palette or Open this setting), on that page's row in the menu, as before:
 * ↑ ↓ move between pages from there, and a setting that was asked for takes the keyboard itself once it shows.
 */
export function openingFocus(page: SettingsSection): 'search' | 'page' {
  return searchFieldPlace(page) === 'overview' ? 'search' : 'page';
}

/** The line over the Overview's search field: "184 settings on 15 pages." */
export function settingsSummary(entries: ReadonlyArray<{ page: string }>): string {
  const pages = new Set(entries.map((entry) => entry.page)).size;
  return `${entries.length} ${entries.length === 1 ? 'setting' : 'settings'} on ${pages} ${pages === 1 ? 'page' : 'pages'}.`;
}
