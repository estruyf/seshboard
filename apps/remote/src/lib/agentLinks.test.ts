import { describe, expect, it } from 'vitest';
import { linkLine } from './agentLinks.ts';

describe('linkLine', () => {
  const link = { sessionId: null, title: 'Mac side', computer: 'Studio Mac', paused: false, direction: 'both' as const };

  it('names the other session and its computer', () => {
    expect(linkLine(link)).toEqual({ text: 'Linked with Mac side on Studio Mac', note: null });
    expect(linkLine({ ...link, computer: null, sessionId: 's2' }).text).toBe('Linked with Mac side');
  });

  it('says when it is paused or works one way only', () => {
    expect(linkLine({ ...link, paused: true, direction: 'out' }).note).toBe('Paused');
    expect(linkLine({ ...link, direction: 'out' }).note).toBe('It can’t message this one');
    expect(linkLine({ ...link, direction: 'in' }).note).toBe('This one can’t message it');
  });
});
