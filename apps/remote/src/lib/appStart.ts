import { parseRemoteLink, type RemoteLink, type RemoteLinkApp } from '@seshboard/protocol/remote-client';
import { sameKey, type Paired } from './link.ts';

export type AppLink = Extract<RemoteLink, { kind: 'app' }>;

/** What a companion app's page does when it opens, or with a link pasted in it. */
export type AppStart =
  | { kind: 'chat'; paired: Paired }
  /** An iPhone's Safari: it can't pair for the Home Screen app, which keeps its own things, so it says how to add it. */
  | { kind: 'add'; link: AppLink }
  | { kind: 'pair'; link: AppLink }
  /** The link is for an app that isn't in this place: `/apps/` finds its own. */
  | { kind: 'elsewhere'; link: AppLink }
  /** Nothing to open, or a link that says nothing. */
  | { kind: 'link'; problem: string | null };

/**
 * Pure. `ios` and `standalone` say which browser this is: the Home Screen app on an iPhone starts with the link it was
 * added with every time, so there a stored pairing wins; anywhere else a link was just opened, and pairs again.
 */
export function appStart(hash: string, paired: Paired | null, { ios, standalone }: { ios: boolean; standalone: boolean }): AppStart {
  const fragment = hash.replace(/^#/, '');
  const link = fragment ? parseRemoteLink(fragment) : null;
  if (link?.kind === 'app') {
    if (paired?.app && paired.app.id !== link.app.id) return { kind: 'elsewhere', link };
    if (paired && standalone) return { kind: 'chat', paired };
    return { kind: ios && !standalone ? 'add' : 'pair', link };
  }
  if (link?.kind === 'connect' && paired && sameKey(link.enginePublicKey, paired.enginePublicKey)) return { kind: 'chat', paired: { ...paired, address: link.address } };
  if (paired) return { kind: 'chat', paired };
  return { kind: 'link', problem: fragment ? 'This link does not open an app.' : null };
}

/** A link pasted in the app itself: a new one for this app pairs it again, and its computer's new address moves it. */
export function pastedInApp(fragment: string, app: RemoteLinkApp | null, paired: Paired | null): { kind: 'pair'; link: AppLink } | { kind: 'move'; paired: Paired } | { kind: 'refused'; message: string } {
  const link = parseRemoteLink(fragment);
  if (link?.kind === 'app') {
    // The icon and the name on the Home Screen can't follow, so another app's link would put its chat under them.
    if (app && app.id !== link.app.id) return { kind: 'refused', message: `This link is for ${link.app.name}. Open it in your browser to add that app.` };
    return { kind: 'pair', link };
  }
  if (link?.kind === 'connect' && paired) {
    if (!sameKey(link.enginePublicKey, paired.enginePublicKey)) return { kind: 'refused', message: 'This link is for another computer.' };
    return { kind: 'move', paired: { ...paired, address: link.address } };
  }
  return { kind: 'refused', message: 'This link does not open this app. In Seshboard, use Use as an app on your phone to get a new one.' };
}
