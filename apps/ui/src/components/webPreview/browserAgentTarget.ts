import type { BrowserAgentTarget, BrowserAgentTargetRequest } from '@seshboard/protocol/bridge';
import { previewAllowed, useWebPreview } from '../../state/webPreviewStore.ts';
import { frontTab } from './browserTabs.ts';
import { markAgentOpen } from '../../state/browserHistory.ts';
import { previewPage } from './webPreviewPages.ts';

/*
 * The browser tools, this window's side (docs/browser.md): main asks which page a session's tools work on, and to
 * open an address there. The agent works in a tab of its own in the session's Browser panel, so your own tabs (a pinned
 * pull request) keep their pages; it uses the tab in front when it has none yet and isn't opening anything. It has one
 * tab per browser profile it opened something in (another account), and the other tools work on the one it used last.
 */

/** The tab each session's agent opened, by session and browser profile (`agentKey`). */
const agentTabs = new Map<string, string>();
/** The agent tab each session's tools work on now: the one it opened last. */
const currentTabs = new Map<string, string>();
const agentKey = (sessionId: string, profileId: string | null) => `${sessionId}\0${profileId ?? ''}`;

/** A session went on under another id (/clear), and its tabs with it: the agent's stay the agent's. */
export function moveAgentTabs(from: string, to: string): void {
  const current = currentTabs.get(from);
  if (current) currentTabs.set(to, current);
  currentTabs.delete(from);
  for (const [key, id] of [...agentTabs]) {
    if (!key.startsWith(`${from}\0`)) continue;
    agentTabs.delete(key);
    agentTabs.set(to + key.slice(from.length), id);
  }
}

/** How long a new tab's page may take to attach. */
const ATTACH_MS = 5_000;

const tabOf = (id: string | undefined) => (id ? useWebPreview.getState().tabs.find((t) => t.id === id) : undefined);

async function contentsOf(tabId: string): Promise<number | null> {
  const until = Date.now() + ATTACH_MS;
  for (;;) {
    const id = previewPage(tabId)?.contentsId() ?? null;
    if (id !== null || Date.now() > until) return id;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Answers one of main's questions (see `BrowserAgentTargetRequest`). */
export async function browserAgentTarget(request: BrowserAgentTargetRequest): Promise<BrowserAgentTarget> {
  const store = useWebPreview.getState();
  const { sessionId } = request;
  if (request.open) {
    if (!previewAllowed()) return { contentsId: null, url: null, error: 'The browser is off in Seshboard (Settings › General).' };
    const profileId = request.profileId ?? null;
    const key = agentKey(sessionId, profileId);
    const own = agentTabs.get(key);
    // The pages it lands on go in the history as the agent's (`markAgentOpen`), marked before the load starts.
    // A tab you gave another address, or that was in another window meanwhile, is yours (`BrowserTab.agent`).
    if (tabOf(own)?.agent) {
      markAgentOpen(own!);
      store.navigate(own!, request.open, { agent: true });
    } else {
      // Never one of yours on that address: another computer may see and use the agent's tab.
      const id = store.openTab(sessionId, request.open, { profileId, agent: true });
      markAgentOpen(id);
      agentTabs.set(key, id);
    }
    currentTabs.set(sessionId, agentTabs.get(key)!);
    // The panel shows the agent's tab in front, so you can watch it.
    useWebPreview.getState().open(sessionId);
  }
  const own = tabOf(currentTabs.get(sessionId));
  // Someone who watches from another computer sees only the agent's own tab, never yours.
  const tab = request.watch ? (own?.agent ? own : undefined) : (own ?? frontTab(useWebPreview.getState(), sessionId));
  if (!tab) return { contentsId: null, url: null };
  // A click, a key or a script may lead the page elsewhere: what it lands on is the agent's (`markAgentOpen`).
  if (request.acts) {
    markAgentOpen(tab.id);
    // Off screen again: a menu the page opens (a dropdown's) is a window of its own, not faint like the page.
    previewPage(tab.id)?.draw(0);
  }
  let contentsId = previewPage(tab.id)?.contentsId() ?? null;
  // Loaded again for someone who watches, its visit is the agent's, not yours.
  if (contentsId === null && request.watch) markAgentOpen(tab.id);
  // A page dropped to save memory (`livePages`) comes back when its tab is shown, or quietly for a picture.
  if (request.draw) useWebPreview.getState().wakeTab(tab.id);
  else if (contentsId === null && request.ensure) {
    useWebPreview.getState().selectTab(tab.id);
    useWebPreview.getState().open(sessionId);
  }
  if (contentsId === null && (request.ensure || request.open || request.watch)) contentsId = await contentsOf(tab.id);
  // A screenshot needs the page drawn, wherever it is: your tab in front and a closed panel stay as they are.
  const page = previewPage(tab.id);
  if (request.draw) page?.draw(request.draw);
  const onScreen = contentsId !== null && page?.placed === true;
  return { contentsId, url: tab.url, profileId: tab.profileId, onScreen };
}

/** Listens for main's questions in this window. Returns the way to stop. */
export const listenForBrowserAgent = (): (() => void) | undefined => window.seshboard?.onBrowserAgentTarget(browserAgentTarget);
