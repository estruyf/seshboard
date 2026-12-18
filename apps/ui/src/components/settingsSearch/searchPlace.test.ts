import { describe, expect, it } from 'vitest';
import { openingFocus, searchFieldPlace, settingsSummary } from './searchPlace.ts';

describe('searchFieldPlace', () => {
  it('puts the field on the Overview while it is the page, and in the menu on every other page', () => {
    expect(searchFieldPlace('overview')).toBe('overview');
    expect(searchFieldPlace('general')).toBe('nav');
    expect(searchFieldPlace('theme')).toBe('nav');
  });
});

describe('openingFocus', () => {
  it('starts in the search field on the Overview', () => {
    expect(openingFocus('overview')).toBe('search');
  });
  it('starts on the page asked for anywhere else', () => {
    expect(openingFocus('general')).toBe('page');
    expect(openingFocus('memory')).toBe('page');
  });
});

describe('settingsSummary', () => {
  it('counts the settings and the pages they are on', () => {
    expect(settingsSummary([{ page: 'general' }, { page: 'general' }, { page: 'theme' }])).toBe('3 settings on 2 pages.');
  });
  it('says one setting and one page in the singular', () => {
    expect(settingsSummary([{ page: 'general' }])).toBe('1 setting on 1 page.');
  });
});
