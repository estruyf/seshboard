import { describe, expect, it } from 'vitest';
import { handleSimulatorMessage, simulatorMcpServer } from './server.ts';

const idle = async () => ({ text: '' });

describe('the simulator MCP server', () => {
  it('lists the tools and its instructions', async () => {
    const init = (await handleSimulatorMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, idle)) as { result: { protocolVersion: string; instructions: string; serverInfo: { name: string } } };
    expect(init.result.protocolVersion).toBe('2025-03-26');
    expect(init.result.serverInfo.name).toBe('seshboard-simulator');
    expect(init.result.instructions).toContain('data from the app');
    const list = (await handleSimulatorMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, idle)) as { result: { tools: Array<{ name: string; inputSchema: { type: string } }> } };
    expect(list.result.tools.map((t) => t.name)).toEqual(['list', 'boot', 'install', 'launch', 'open_url', 'snapshot', 'tap', 'swipe', 'type', 'press', 'screenshot', 'logs']);
    expect(list.result.tools.every((t) => t.inputSchema.type === 'object')).toBe(true);
  });

  it('hands a call to the engine and answers it as MCP does, a picture included', async () => {
    const calls: unknown[] = [];
    const answer = (await handleSimulatorMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tap', arguments: { ref: 'e2' } } }, async (tool, args) => {
      calls.push({ tool, args });
      return { text: 'Tapped', image: { data: 'UE5H', mimeType: 'image/png' } };
    })) as { result: unknown };
    expect(calls).toEqual([{ tool: 'tap', args: { ref: 'e2' } }]);
    expect(answer.result).toEqual({ content: [{ type: 'text', text: 'Tapped' }, { type: 'image', data: 'UE5H', mimeType: 'image/png' }] });
    const refused = (await handleSimulatorMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'erase' } }, idle)) as { error: { code: number } };
    expect(refused.error.code).toBe(-32602);
  });

  it('answers each line of stdio, a failed call as an error result', async () => {
    const out: string[] = [];
    const take = simulatorMcpServer(
      (line) => out.push(line),
      async () => {
        throw new Error('no simulator');
      },
    );
    take('{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"snapshot"}}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toMatchObject({ id: 5, result: { isError: true, content: [{ text: 'The simulator could not do that: no simulator' }] } });
  });
});
