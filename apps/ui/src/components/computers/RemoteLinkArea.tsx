import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useComputers } from '../../state/computersStore.ts';
import { linkTarget } from './linkTarget.ts';
import { openPageThere } from './localPageThere.ts';

/**
 * Text of a session on another computer shown outside its own view (a request's card in a companion's thread or on the
 * computer's page): a localhost link in it is on that computer, so its server opens here first, in the system browser,
 * where any other link there opens too. Takes no room of its own (`display: contents`).
 */
export function RemoteLinkArea({ computerId, sessionId, children }: { computerId: string; sessionId: string; children: ReactNode }) {
  const connection = useEngineConnection();
  const computer = useComputers((s) => s.status?.computers.find((c) => c.id === computerId));
  const open = (event: ReactMouseEvent<HTMLElement>) => {
    if (!computer || !linkTarget(event, false, false)) return;
    const href = (event.target as HTMLElement).closest('a[href]')?.getAttribute('href');
    const client = connection.status === 'connected' ? connection.client : null;
    if (href && openPageThere({ client, computer, sessionId }, href, (url) => void window.open(url, '_blank'))) event.preventDefault();
  };
  return (
    <div className="contents" onClick={open} onAuxClick={open}>
      {children}
    </div>
  );
}
