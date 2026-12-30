import { useEffect, useRef, useState } from 'react';
import { pairPhone, SocketFailure } from '../../lib/connection.ts';
import { suggestedName } from '../../lib/deviceName.ts';
import type { AppLink } from '../../lib/appStart.ts';
import type { Paired } from '../../lib/link.ts';
import { LinkEntry } from '../LinkEntry.tsx';
import { Button } from '../ui.tsx';
import { AppMessage } from './parts.tsx';

type Step = { kind: 'ask' } | { kind: 'waiting'; code: string | null } | { kind: 'failed'; message: string } /** The computer didn't answer, so the link is still good. */ | { kind: 'unreachable' };

/**
 * Pairs the app: the six digits to compare, while the computer asks to allow it. On an iPhone it starts by itself at the
 * app's first start (`auto`), as opening it from the Home Screen is the choice already made.
 */
export function AppPairing({ link, before, auto, onPaired, onLink, problem }: { link: AppLink; /** What this app had, so it keeps its key. */ before: Paired | null; auto: boolean; onPaired: (paired: Paired) => void; onLink: (fragment: string) => void; /** Why a pasted link was no good. */ problem: string | null }) {
  const [step, setStep] = useState<Step>({ kind: auto ? 'waiting' : 'ask', code: null } as Step);
  const pair = async () => {
    setStep({ kind: 'waiting', code: null });
    try {
      onPaired(await pairPhone(link, suggestedName(), (code) => setStep({ kind: 'waiting', code }), before?.deviceSecret));
    } catch (error) {
      if (error instanceof SocketFailure) return setStep({ kind: 'unreachable' });
      const message = (error as { code?: string }).code === 'DENIED' ? 'It was not allowed on your computer.' : error instanceof Error ? error.message : 'It did not work.';
      setStep({ kind: 'failed', message });
    }
  };
  const started = useRef(false);
  useEffect(() => {
    // Once: the link's secret pairs one time.
    if (!auto || started.current) return;
    started.current = true;
    void pair();
  }, []);
  const { app } = link;
  if (step.kind === 'unreachable')
    return (
      <AppMessage app={app} title="Can't reach your computer" hook="unreachable" actions={<Button variant="primary" onClick={() => void pair()}>Try again</Button>}>
        <p>Check that your computer is awake, that Seshboard is open there, and that this phone is online.</p>
      </AppMessage>
    );
  if (step.kind === 'failed')
    return (
      <AppMessage app={app} title={`${app.name} is not connected`} hook="failed" actions={<LinkEntry onLink={onLink} />}>
        <p className="text-error" role="alert">{problem ?? step.message}</p>
        <p>A link works once, for ten minutes. In Seshboard, choose Use as an app on your phone again, and paste the new link here.</p>
      </AppMessage>
    );
  if (step.kind === 'waiting')
    return (
      <AppMessage app={app} title={`Allow ${app.name} on your computer`} hook="waiting">
        <div className="flex flex-col gap-4" aria-live="polite">
          {step.code ? (
            <>
              <p>Check that your computer shows this code, then click Allow there.</p>
              <p className="text-center font-mono text-[40px] font-semibold tracking-[0.2em] text-text tabular-nums" data-app-code>{step.code}</p>
            </>
          ) : (
            <p>Connecting to your computer…</p>
          )}
        </div>
      </AppMessage>
    );
  return (
    <AppMessage app={app} title={app.name} hook="pair" actions={<Button variant="primary" onClick={() => void pair()} data-app-connect>Connect</Button>}>
      <p>Connects this phone to {app.name} on your computer. Your computer asks you to allow it, with a code to compare.</p>
    </AppMessage>
  );
}
