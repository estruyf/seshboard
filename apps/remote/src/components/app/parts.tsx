import type { ReactNode } from 'react';
import type { RemoteLinkApp } from '@seshboard/protocol/remote-client';
import { appIconUrl } from '../../lib/appHead.ts';

/** The app's icon as the Home Screen draws it. */
export function AppIcon({ app, className = 'size-16' }: { app: RemoteLinkApp; className?: string }) {
  return <img src={appIconUrl(app)} alt="" className={`${className} rounded-[22%] border border-border`} data-app-icon />;
}

/** A screen with one thing to say, and what to do about it. */
export function AppMessage({ app = null, title, children, actions, hook }: { app?: RemoteLinkApp | null; title: string; children: ReactNode; actions?: ReactNode; hook?: string }) {
  return (
    <main className="safe-top safe-bottom mx-auto flex min-h-full max-w-md flex-col justify-center gap-4 px-6" data-app-screen={hook}>
      {app && <AppIcon app={app} />}
      <h1 className="text-hero font-semibold [overflow-wrap:anywhere]">{title}</h1>
      <div className="flex flex-col gap-2 text-body text-muted">{children}</div>
      {actions}
    </main>
  );
}
