import { useEffect } from 'react';
import { useEngineConnection } from '../engine/useEngine.ts';
import { useHosts } from './hostsStore.ts';
import { moveSessionState } from './sessionMoved.ts';
import { useSessions } from './sessionsStore.ts';
import { clearStreaming, queueStream, resetStreaming } from './streamingStore.ts';
import { watchesStream } from './streamWatch.ts';
import { applyToolOutput, clearToolOutputs, resetToolOutputs } from './toolOutputStore.ts';

/** Mirrors the engine's running sessions, permission prompts, live output, models, editors and skill reloads. */
export function useHostsSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;

  useEffect(() => {
    if (!client) return;
    // A new connection: nothing streams until the views watch again (each watch brings its reply so far).
    resetStreaming();
    resetToolOutputs();
    const store = () => useHosts.getState();
    const offs = [
      client.on('session.host', (info) => {
        store().upsertHost(info);
        // A turn that ended, or a session that closed or failed, writes nothing more.
        if (info.state === 'idle' || info.state === 'closed' || info.state === 'error') {
          clearStreaming(info.sessionId);
          clearToolOutputs(info.sessionId);
        }
      }),
      // /clear: the session goes on under a new id. Its pane follows, and the old id is a plain session again.
      client.on('session.idChanged', ({ from, to }) => {
        useSessions.getState().followSession(from, to);
        // The same process under its new id: known at once, as nothing else says yet that the new id is there.
        const host = store().hosts.get(from);
        if (host) store().upsertHost({ ...host, sessionId: to });
        store().removeHost(from);
        clearStreaming(from);
        clearToolOutputs(from);
        moveSessionState(from, to);
      }),
      // Applied once per frame, in a store of its own: only what shows the streaming text renders again. Only for the
      // sessions this window watches: one in flight from before an unwatch is dropped.
      client.on('session.stream', (delta) => watchesStream(client, delta.sessionId) && queueStream(delta)),
      // A running tool's output, a few times a second, for the sessions this window watches.
      client.on('session.toolOutput', (output) => watchesStream(client, output.sessionId) && applyToolOutput(output)),
      client.on('session.permission', (request) => store().addPermission(request)),
      client.on('session.permissionResolved', ({ requestId }) => store().removePermission(requestId)),
      client.on('models.changed', ({ models }) => store().setModels(models)),
      client.on('commands.changed', () => store().bumpCommands()),
    ];
    void client.call('hosts.list', {}).then(({ hosts, permissions }) => store().reset(hosts, permissions));
    void client.call('models.list', {}).then(({ models }) => store().setModels(models));
    void client.call('editors.list', {}).then(({ editors, defaultId }) => store().setEditors(editors, defaultId));
    return () => offs.forEach((off) => off());
  }, [client]);
}
