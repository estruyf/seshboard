/**
 * A fake `vibe-app-server` (a Node child, run by `vibeAppServer.test.ts`): speaks JSON-RPC 2.0 on stdio, one object
 * per line. It checks the handshake order (`initialize` before anything else, then the `initialized` notification)
 * and answers the reading methods and the driver's, so the tests can see what the client sent and what it answers.
 */

import { createInterface } from 'node:readline';

const seen = { initialize: null, initialized: false, beforeInitialized: [] };

const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
const fail = (id, code, message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
const notify = (method, params) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);

/** A request of the client's (a card to show), answered when the client answers it. */
let nextRequestId = 1000;
const pending = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextRequestId++;
    pending.set(id, resolve);
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });

const sessionState = (id, model = 'mistral-large-latest') => ({
  state: {
    session: { id, title: null, preview: null, cwd: '/work', createdAt: 1, updatedAt: 2, model, parentSessionId: null, rootSessionId: id, archivedAt: null, tokenUsage: null },
    history: [],
    turns: [],
  },
});

for await (const line of createInterface({ input: process.stdin })) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    continue;
  }
  // The client's answer to one of our requests (a card it showed).
  if (message.method === undefined && message.id !== undefined && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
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
  if (message.method === 'session/start') {
    reply(message.id, sessionState('s-new', message.params?.model ?? 'mistral-large-latest'));
    continue;
  }
  if (message.method === 'session/resume') {
    reply(message.id, sessionState(message.params?.sessionId ?? 's-resumed'));
    continue;
  }
  if (message.method === 'turn/start') {
    const sessionId = message.params?.sessionId ?? 's-new';
    reply(message.id, { turn: { id: 't-1', sessionId, status: 'in_progress', inputEntryId: 'e-in', startedAt: 1, completedAt: null, error: null } });
    // What a running session tells: its prompt arrives as an entry, and a card to show, whose answer comes back.
    notify('history/entryAdded', { sessionId, turnId: 't-1', entry: { id: 'e-in', sessionId, turnId: 't-1', createdAt: 1, type: 'message', role: 'user', content: [{ type: 'text', text: message.params?.message?.[0]?.text ?? '' }] } });
    ask('callback/call', { callback: { callbackId: 'cb-1', sessionId, detail: { kind: 'approval', effect: { toolName: 'bash', input: { command: 'ls' } } } } })
      .then((answer) => notify('callback/answered', { sessionId, answer }))
      .catch(() => {});
    continue;
  }
  if (message.method === 'config/read') {
    reply(message.id, { config: { models: [{ name: 'Large', alias: 'mistral-large-latest', displayName: 'Large', thinkingLevels: ['off', 'low', 'medium', 'high', 'max'] }], activeModel: null } });
    continue;
  }
  if (['turn/steer', 'turn/interrupt', 'session/stop', 'session/approvalPolicy/update', 'config/model/write', 'callback/result'].includes(message.method)) {
    reply(message.id, {});
    continue;
  }
  // A request that answers once its work is done (`session/compact`), after 300 ms.
  if (message.method === 'session/compact') {
    setTimeout(() => reply(message.id, {}), 300);
    continue;
  }
  if (message.method === 'broken') {
    // Vibe's own codes are words (`ProtocolErrorCode`, 3.2.9).
    fail(message.id, 'internal_error', 'Internal error');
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
