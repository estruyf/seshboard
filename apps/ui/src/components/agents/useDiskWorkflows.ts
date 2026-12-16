import { useEffect, useRef, useState } from 'react';
import type { WorkflowRun } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';

const NONE: WorkflowRun[] = [];
/** How often a running workflow is read again while the Agents panel shows it. */
const POLL_MS = 2_000;

/**
 * A session's workflow runs read from disk (`transcript.workflows`), for a session Seshboard doesn't run: no SDK
 * messages reach the app for it. Read when `enabled` turns on and whenever `changeKey` changes (the transcript grew),
 * and every 2 s while `poll` is on and a run is still going.
 */
export function useDiskWorkflows(sessionId: string, enabled: boolean, poll: boolean, changeKey: number): WorkflowRun[] {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [runs, setRuns] = useState<WorkflowRun[]>(NONE);
  // The last answer as text, so an unchanged one doesn't render the panel again.
  const last = useRef('');

  useEffect(() => {
    last.current = '';
    setRuns(NONE);
  }, [sessionId]);

  const running = runs.some((run) => run.status === 'running');
  useEffect(() => {
    if (!client || !enabled) return;
    let cancelled = false;
    const load = () =>
      client
        .call('transcript.workflows', { sessionId })
        .then(({ runs: next }) => {
          const text = JSON.stringify(next);
          if (cancelled || text === last.current) return;
          last.current = text;
          setRuns(next.length ? next : NONE);
        })
        .catch(() => {});
    void load();
    const timer = poll && running ? setInterval(load, POLL_MS) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [client, sessionId, enabled, poll, running, changeKey]);

  return enabled ? runs : NONE;
}
