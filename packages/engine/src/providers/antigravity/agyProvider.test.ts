import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeAcpConnection } from '../acp/acpFakes.ts';
import { agyHome, agyProvider } from './agyProvider.ts';

describe('agyProvider quota', () => {
  const home = mkdtempSync(join(tmpdir(), 'seshboard-agy-home-'));
  const make = (geminiDir: string) => agyProvider({ profileId: 'p', geminiDir, userHome: home, readUsage: async () => ({}), createConnection: () => fakeAcpConnection().connection });

  it("has the account's quota only for the profile on ~/.gemini, as `agy usage` takes no --gemini-dir", () => {
    expect(make(agyHome(home)).driver?.planUsage).toBeTypeOf('function');
    expect(make(mkdtempSync(join(tmpdir(), 'seshboard-agy-other-'))).driver?.planUsage).toBeUndefined();
  });
});
