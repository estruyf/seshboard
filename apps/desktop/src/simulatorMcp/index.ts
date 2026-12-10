import { connect } from 'node:net';
import { SIMULATOR_SOCKET_ENV, SIMULATOR_TOKEN_ENV, type SimulatorBridgeReply, type SimulatorBridgeRequest, type SimulatorToolResult } from '@seshboard/protocol/bridge';
import { lineReader } from '../browserMcp/server.ts';
import { simulatorMcpServer } from './server.ts';

// Seshboard's `simulator` MCP server, over stdio: an agent starts it as Seshboard's own binary run as Node
// (ELECTRON_RUN_AS_NODE). Each call goes to the engine over its local socket, with the session's token; it ends when the
// agent closes its input.
const socketPath = process.env[SIMULATOR_SOCKET_ENV] ?? '';
const token = process.env[SIMULATOR_TOKEN_ENV] ?? '';

let nextId = 1;
const pending = new Map<number, (result: SimulatorToolResult) => void>();
const offline = (): SimulatorToolResult => ({ text: 'Seshboard is not reachable: the simulator tools only work in sessions Seshboard runs.', error: true });
const socket = socketPath ? connect(socketPath) : null;
socket?.setEncoding('utf8');
socket?.on(
  'data',
  lineReader((line) => {
    try {
      const reply = JSON.parse(line) as SimulatorBridgeReply;
      pending.get(reply.id)?.(reply.result);
      pending.delete(reply.id);
    } catch {
      // Not a reply: nothing waits for it.
    }
  }),
);
const dropAll = () => {
  for (const resolve of pending.values()) resolve(offline());
  pending.clear();
};
socket?.on('error', dropAll);
socket?.on('close', dropAll);

const take = simulatorMcpServer(
  (line) => process.stdout.write(line),
  (tool, args) =>
    new Promise((resolve) => {
      if (!socket || socket.destroyed) return resolve(offline());
      const id = nextId++;
      pending.set(id, resolve);
      const request: SimulatorBridgeRequest = { id, token, tool, args };
      socket.write(`${JSON.stringify(request)}\n`);
    }),
);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => take(chunk));
process.stdin.on('end', () => process.exit(0));
