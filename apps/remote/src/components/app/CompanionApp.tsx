import { useEffect, useRef, useState } from 'react';
import type { RemoteLinkApp } from '@seshboard/protocol/remote-client';
import { showAppHead } from '../../lib/appHead.ts';
import { appStart, pastedInApp, type AppStart } from '../../lib/appStart.ts';
import { APPS_PATH } from '../../lib/appSite.ts';
import type { Paired } from '../../lib/link.ts';
import { STANDALONE } from '../../lib/platform.ts';
import { isIosAgent } from '../../lib/pushSupport.ts';
import { forgetComputer, loadComputers, saveAppIcon, saveComputer } from '../../lib/storage.ts';
import { LinkEntry } from '../LinkEntry.tsx';
import { Toasts } from '../Toasts.tsx';
import { AddOnIphone } from './AddToHome.tsx';
import { AppChat } from './AppChat.tsx';
import { AppPairing } from './AppPairing.tsx';
import { AppMessage } from './parts.tsx';

const IOS = isIosAgent(navigator.userAgent, navigator.maxTouchPoints);

/** One companion's app, at `/apps/<slot>/`: adding it, pairing it, then its chat. */
export function CompanionApp({ slot }: { slot: number }) {
  const [start, setStart] = useState<AppStart | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  /** What this place is paired as; kept while a new link pairs again. */
  const paired = useRef<Paired | null>(null);

  useEffect(() => {
    void loadComputers()
      .catch(() => [])
      .then((all) => {
        paired.current = all[0] ?? null;
        const next = appStart(location.hash, paired.current, { ios: IOS, standalone: STANDALONE });
        if (next.kind === 'elsewhere') return location.replace(`${APPS_PATH}${location.hash}`);
        if (next.kind === 'chat' && next.paired !== paired.current) void keep(next.paired);
        setStart(next);
      });
  }, []);

  const keep = async (next: Paired) => {
    const before = paired.current;
    paired.current = next;
    // A new pairing with another key of the computer: one app, one pairing.
    if (before) await forgetComputer(before).catch(() => {});
    await saveComputer(next).catch(() => {});
  };

  const app: RemoteLinkApp | null = start?.kind === 'chat' ? (start.paired.app ?? null) : start?.kind === 'add' || start?.kind === 'pair' ? start.link.app : null;
  const adding = start?.kind === 'add';
  useEffect(() => {
    if (!app) return;
    let live = true;
    // Only Safari's page keeps the link in the manifest: its Home Screen app has no other way to get it.
    void showAppHead(app, slot, adding ? location.hash.replace(/^#/, '') : null).then(
      ({ icon192 }) => {
        if (live) setReady(true);
        void saveAppIcon(icon192).catch(() => {});
      },
      () => live && setReady(true),
    );
    return () => {
      live = false;
    };
  }, [app?.id, app?.name, app?.body, app?.color, app?.initial, adding, slot]);

  const onPaired = (next: Paired) => {
    void keep(next);
    // The link is used: a reload opens the chat.
    history.replaceState(history.state, '', location.pathname);
    setStart({ kind: 'chat', paired: next });
  };
  const onLink = (fragment: string) => {
    const pasted = pastedInApp(fragment, app, paired.current);
    if (pasted.kind === 'refused') return setProblem(pasted.message);
    setProblem(null);
    if (pasted.kind === 'pair') return setStart({ kind: 'pair', link: pasted.link });
    void keep(pasted.paired);
    setStart({ kind: 'chat', paired: pasted.paired });
  };

  if (!start || start.kind === 'elsewhere') return null;
  return (
    <>
      {start.kind === 'chat' ? (
        <AppChat key={start.paired.address + start.paired.pairedAt} paired={start.paired} onPaired={(next) => void keep(next)} onLink={onLink} problem={problem} />
      ) : start.kind === 'add' ? (
        <AddOnIphone app={start.link.app} ready={ready} />
      ) : start.kind === 'pair' ? (
        <AppPairing key={location.hash + start.link.secret.join()} link={start.link} before={paired.current} auto={STANDALONE} onPaired={onPaired} onLink={onLink} problem={problem} />
      ) : (
        <AppMessage title="This app is not connected" hook="link" actions={<LinkEntry onLink={onLink} />}>
          {(problem ?? start.problem) && <p className="text-error" role="alert">{problem ?? start.problem}</p>}
          <p>In Seshboard on your computer, choose Use as an app on your phone on a companion. Then paste its link here.</p>
        </AppMessage>
      )}
      <Toasts />
    </>
  );
}
