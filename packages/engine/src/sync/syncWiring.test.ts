import { describe, expect, it } from 'vitest';
import { syncComputerName } from './syncWiring.ts';

describe('syncComputerName', () => {
  it('drops .local and keeps at most 60 characters, as sync.setUp takes', () => {
    expect(syncComputerName('Elios-MacBook.local')).toBe('Elios-MacBook');
    const runner = 'sjc20-bb710-e7181839-b031-47db-8cab-5c2266af1d28-7EAE81D9BC1E';
    expect(runner.length).toBe(61);
    expect(syncComputerName(runner)).toBe(runner.slice(0, 60));
    expect(syncComputerName('')).toBe('This computer');
  });
});
