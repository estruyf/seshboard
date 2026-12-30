import { useState } from 'react';
import { Share, SquarePlus, X } from 'lucide-react';
import type { RemoteLinkApp } from '@seshboard/protocol/remote-client';
import { SITE } from '../../lib/appSite.ts';
import { useInstall } from '../../lib/installPrompt.ts';
import { STANDALONE } from '../../lib/platform.ts';
import { Button } from '../ui.tsx';
import { AppMessage } from './parts.tsx';

/**
 * In an iPhone's Safari: how to add the app. It doesn't pair here, because the app on the Home Screen shares nothing with
 * Safari and the link works once. `ready`: the page has the app's name and icon, which Safari reads when you tap Share.
 */
export function AddOnIphone({ app, ready }: { app: RemoteLinkApp; ready: boolean }) {
  const step = 'flex items-start gap-3';
  const number = 'flex size-6 shrink-0 items-center justify-center rounded-full bg-text/6 text-ui font-semibold text-text tabular-nums';
  return (
    <AppMessage app={app} title={`Add ${app.name} to your Home Screen`} hook="add">
      <ol className="flex flex-col gap-3 text-text" aria-busy={!ready || undefined}>
        <li className={step}>
          <span className={number}>1</span>
          <span>
            Tap <b>Share</b> <Share className="inline size-4 align-text-bottom" aria-hidden />. It can be in the ⋯ menu.
          </span>
        </li>
        <li className={step}>
          <span className={number}>2</span>
          <span>
            Tap <b>Add to Home Screen</b> <SquarePlus className="inline size-4 align-text-bottom" aria-hidden />, then <b>Add</b>.
          </span>
        </li>
        <li className={step}>
          <span className={number}>3</span>
          <span>
            Open <b>{app.name}</b> from your Home Screen, and allow it on your computer.
          </span>
        </li>
      </ol>
      <p className="text-ui">The link works once, for ten minutes.</p>
    </AppMessage>
  );
}

const HIDDEN = `${SITE.store}:add-hidden`;
const wasHidden = () => {
  try {
    return localStorage.getItem(HIDDEN) === '1';
  } catch {
    return false;
  }
};

/** Whether the offer to add it still shows: in a browser tab (Android), until you close it. */
export function useAddOffer(): { open: boolean; close: () => void } {
  const [open, setOpen] = useState(() => !STANDALONE && !wasHidden());
  return {
    open,
    close: () => {
      setOpen(false);
      try {
        localStorage.setItem(HIDDEN, '1');
      } catch {
        // Storage off: it shows again next time.
      }
    },
  };
}

/** Over the chat in a browser tab: Chrome's own install where it offers it, else where its menu has it. */
export function AddCard({ app, onClose }: { app: RemoteLinkApp; onClose: () => void }) {
  const { prompt, installed } = useInstall();
  return (
    <section aria-label="Add to your Home Screen" className="flex items-start gap-3 border-b border-border bg-sidebar px-4 py-3" data-app-add>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <h2 className="text-body font-semibold">{installed ? `${app.name} is on your Home Screen` : `Add ${app.name} to your Home Screen`}</h2>
          <p className="text-ui text-muted">{installed ? 'Open it from there. You can close this tab.' : `${prompt ? '' : 'Open your browser’s menu and choose Add to Home screen or Install. '}Chrome sends the app’s name and icon to Google to make it.`}</p>
        </div>
        {prompt && !installed && (
          <Button variant="primary" size="md" className="self-start" onClick={() => void prompt()} data-app-install>
            Add to Home Screen
          </Button>
        )}
      </div>
      <Button variant="quiet" size="md" aria-label="Close" onClick={onClose} className="-mt-1 -mr-2 px-2!">
        <X className="size-4" aria-hidden />
      </Button>
    </section>
  );
}
