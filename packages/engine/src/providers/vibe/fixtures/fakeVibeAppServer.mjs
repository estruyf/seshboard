/**
 * A fake `vibe-app-server` (a Node child, run by `vibeAppServer.test.ts`): speaks JSON-RPC 2.0 on stdio, one object
 * per line. It checks the handshake order (`initialize` before anything else, then the `initialized` notification)
 * and answers the demo methods, so the tests can see what the client sent.
 */

import { createInterface } from 'node:readline';

const seen = { initialize: null, initialized: false, beforeInitialized: [] };

const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
const fail = (id, code, message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);

for await (const line of createInterface({ input: process.stdin })) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    continue;
  }
  if (message.method === 'initialize') {
    seen.initialize = message.params;
    reply(message.id, { serverInfo: { name: 'vibe-app-server', version: '3.2.0' } });
    continue;
  }
  if (message.method === 'initialized' && message.id === undefined) {
    seen.initialized = true;
    continue;
  }
  if (!seen.initialized) {
    seen.beforeInitialized.push(message.method);
    fail(message.id, -32002, 'not_initialized');
    continue;
  }
  if (message.method === 'setup/status') {
    // What it saw of the handshake goes with the answer, the way the tests read it.
    reply(message.id, { hasApiKey: true, activeCredentialSource: 'os_keyring', activeModel: 'mistral-large-latest', seen });
    continue;
  }
  if (message.method === 'session/list') {
    // A slow answer, so the tests can see several requests share one process.
    const limit = Number(message.params?.limit ?? 0);
    setTimeout(() => reply(message.id, { items: [{ id: `s-${limit}`, title: null, preview: `Prompt ${limit}`, cwd: '/work', createdAt: 1, updatedAt: 2, model: 'm', parentSessionId: null, rootSessionId: `s-${limit}`, archivedAt: null, tokenUsage: null }], nextCursor: null }), limit);
    continue;
  }
  if (message.method === 'boom') {
    fail(message.id, -32601, `Method not found: ${message.method}`);
    continue;
  }
  if (message.method === 'exit') {
    process.exit(0);
  }
  fail(message.id, -32601, `Method not found: ${message.method}`);
}
