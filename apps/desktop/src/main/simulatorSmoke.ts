import { spawn } from 'node:child_process';
import { SIMULATOR_TOOLS } from '@seshboard/protocol/bridge';

/**
 * Simulator server: the `simulator` MCP server agents start runs as this app (Node mode), lists its tools, and answers a
 * call with a clear error when it has no Seshboard to reach (started outside a session).
 */
export async function runSimulatorServerStep(server: { command: string; args: string[]; env: Record<string, string> }): Promise<string> {
  const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const answers = new Map<number, Record<string, unknown>>();
  let buffered = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffered += chunk;
    for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
      const line = buffered.slice(0, at);
      buffered = buffered.slice(at + 1);
      try {
        const message = JSON.parse(line) as { id?: number };
        if (typeof message.id === 'number') answers.set(message.id, message as Record<string, unknown>);
      } catch {
        // Not JSON-RPC: the check below reports the missing answer.
      }
    }
  });
  let next = 0;
  const ask = async (method: string, params: object) => {
    const id = ++next;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const started = performance.now();
    while (!answers.has(id) && performance.now() - started < 10_000) await new Promise((resolve) => setTimeout(resolve, 20));
    return answers.get(id)?.result as Record<string, unknown> | undefined;
  };
  try {
    const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    if ((init?.serverInfo as { name?: string } | undefined)?.name !== 'seshboard-simulator') return `the server did not start (${JSON.stringify(init ?? null)})`;
    const tools = ((await ask('tools/list', {}))?.tools as Array<{ name: string }> | undefined)?.map((t) => t.name) ?? [];
    if (tools.join() !== SIMULATOR_TOOLS.join()) return `the server lists ${JSON.stringify(tools)}`;
    const call = await ask('tools/call', { name: 'list', arguments: {} });
    const text = (call?.content as Array<{ text: string }> | undefined)?.[0]?.text ?? '';
    if (call?.isError !== true || !text.includes('not reachable')) return `outside a session, a call answered ${JSON.stringify(call ?? null)}`;
    return `ok: runs as this app, lists ${tools.length} tools, and says it can't reach Seshboard outside a session`;
  } finally {
    child.kill();
  }
}
