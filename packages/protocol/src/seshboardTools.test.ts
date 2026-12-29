import { describe, expect, it } from 'vitest';
import { toolsFor } from './seshboardTools.ts';

describe('message_session’s on_behalf_of_user', () => {
  const flag = (role: 'session' | 'companion') => JSON.stringify(toolsFor(role).specs.find((s) => s.name === 'message_session')!.inputSchema);

  it('names Always allow to a session only: a companion’s card never offers it', () => {
    expect(flag('session')).toContain('unless they picked Always allow for this project on that computer; denied, nothing is sent');
    expect(flag('companion')).toContain('on a card first; denied, nothing is sent');
  });
});
