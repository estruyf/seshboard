import { describe, expect, it } from 'vitest';
import { parseAgentMessage, writeAgentMessage } from './agentMessage.ts';

describe('agent messages', () => {
  it('says who sends it and that it is an agent, and reads back what it wrote', () => {
    const text = writeAgentMessage({ sessionId: 'a1', title: 'Windows\nlogin fix', computer: 'DESKTOP-1', text: '  Which callback URL?\nmyapp://…  ' });
    expect(text.split('\n')[0]).toBe('Message from the session "Windows login fix" (a1) on DESKTOP-1 (an agent, not the user). Reply by finishing your turn: your last reply goes back to it.');
    expect(parseAgentMessage(text)).toEqual({ sessionId: 'a1', title: 'Windows login fix', computer: 'DESKTOP-1', text: 'Which callback URL?\nmyapp://…' });
    expect(parseAgentMessage(writeAgentMessage({ sessionId: 'a1', title: 'Fix "it" (now)', computer: null, text: 'Go' }))).toEqual({ sessionId: 'a1', title: 'Fix "it" (now)', computer: null, text: 'Go' });
  });

  it('leaves out anything else', () => {
    expect(parseAgentMessage('Message from the session I had yesterday')).toBeNull();
    expect(parseAgentMessage('Please fix the login')).toBeNull();
  });
});
