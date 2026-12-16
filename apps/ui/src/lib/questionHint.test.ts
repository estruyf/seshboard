import { describe, expect, it } from 'vitest';
import { moveProblem, parentOf, placeIn, showHint, type QuestionHint } from './questionHint.ts';

const hint = (looksLikeProject: boolean): QuestionHint => ({ folder: '/h/.seshboard/questions/2026-12-14-nuphy', name: 'nuphy', suggested: '/h/Developer/nuphy', looksLikeProject });

describe('the project hint on a quick question', () => {
  it('shows for a folder that looks like a project, between turns', () => {
    expect(showHint(hint(true), { working: false, notNow: false })).toBe(true);
    expect(showHint(hint(false), { working: false, notNow: false })).toBe(false);
    expect(showHint(null, { working: false, notNow: false })).toBe(false);
  });

  it('waits while Claude works, and stays away after Not now', () => {
    expect(showHint(hint(true), { working: true, notNow: false })).toBe(false);
    expect(showHint(hint(true), { working: false, notNow: true })).toBe(false);
  });

  it('keeps the name in a folder picked with Choose…', () => {
    expect(placeIn('/Users/me/Code', 'nuphy')).toBe('/Users/me/Code/nuphy');
    expect(parentOf('/Users/me/Developer/nuphy-2')).toBe('/Users/me/Developer');
    expect(parentOf('C:\\Users\\me\\Developer\\nuphy')).toBe('C:\\Users\\me\\Developer');
  });

  it('needs a place to move to', () => {
    expect(moveProblem('  ', hint(true).folder)).toBe('Pick where it should go.');
    expect(moveProblem(hint(true).folder, hint(true).folder)).toMatch(/outside/);
    expect(moveProblem('/h/Developer/nuphy', hint(true).folder)).toBeNull();
  });
});
