import { expect, it } from 'vitest';
import { shownAddress } from './shownAddress.ts';

it('leaves out of a page’s address what can hold a sign-in, and keeps a file’s path whole', () => {
  expect(shownAddress('https://me:secret@portal.example:8443/apps?code=secret#token')).toBe('https://portal.example:8443/apps');
  expect(shownAddress('http://localhost:5173/')).toBe('http://localhost:5173/');
  expect(shownAddress('/Users/a/site/notes #1?.html')).toBe('/Users/a/site/notes #1?.html');
  expect(shownAddress('C:\\Users\\a\\notes #1.html')).toBe('C:\\Users\\a\\notes #1.html');
  expect(shownAddress('/Users/a/\u202elmth.html')).toBe('/Users/a/ lmth.html');
  expect(shownAddress('')).toBe('');
  expect(shownAddress(`https://portal.example/${'a'.repeat(5_000)}`)).toHaveLength(2_000);
});
