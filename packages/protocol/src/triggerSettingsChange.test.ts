import { describe, expect, it } from 'vitest';
import { contract } from './contract.ts';
import { TriggerSettingsChange } from './triggerSchema.ts';

/** Two projects, by this platform's absolute paths: the schema takes only those. */
const ORDER = process.platform === 'win32' ? ['C:\\a', 'C:\\b'] : ['/a', '/b'];

describe('a change to Triggers settings', () => {
  it('holds only the fields given, so saving one does not wipe the others', () => {
    expect(TriggerSettingsChange.parse({ highSlots: 2 })).toEqual({ highSlots: 2 });
    expect(TriggerSettingsChange.parse({})).toEqual({});
    expect(TriggerSettingsChange.parse({ maxAtOnce: null, projectOrder: ORDER })).toEqual({ maxAtOnce: null, projectOrder: ORDER });
  });

  it('holds only the fields given inside newTriggers too', () => {
    expect(TriggerSettingsChange.parse({ newTriggers: { waiting: 'list' } })).toEqual({ newTriggers: { waiting: 'list' } });
    expect(() => TriggerSettingsChange.parse({ newTriggers: { intervalMinutes: 0 } })).toThrow();
  });

  it('still checks the fields it holds', () => {
    expect(() => TriggerSettingsChange.parse({ maxAtOnce: 0 })).toThrow();
    expect(() => TriggerSettingsChange.parse({ highSlots: -1 })).toThrow();
  });

  it('is what triggers.saveSettings takes', () => {
    expect(contract.requests['triggers.saveSettings'].params.parse({ settings: { whenOnAgain: 'skip' } })).toEqual({ settings: { whenOnAgain: 'skip' } });
  });
});
