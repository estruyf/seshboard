import { keptPort, localPreviewUrl, REMOTE_FEATURE_SERVERS, type Computer, type Contract, type ForwardedServer, type RpcClient } from '@seshboard/protocol/client';
import { toast, useToasts } from '../../state/toastStore.ts';

/** A session on another computer, whose dev servers can open here (#551). */
export interface SessionThere {
  client: RpcClient<Contract> | null;
  computer: Pick<Computer, 'id' | 'name' | 'state' | 'access' | 'features' | 'opensServers'>;
  sessionId: string;
}

/** That computer lets this one open its sessions' dev servers, and is new enough to. */
export const givesServers = (computer: SessionThere['computer']): boolean => computer.state === 'connected' && computer.access === 'full' && computer.features.includes(REMOTE_FEATURE_SERVERS);

/** How long opening may take before a toast says it is going on. */
const SLOW_MS = 300;

/** The pages being opened: a second click on the same link waits with the first. */
const opening = new Set<string>();

/**
 * Opens a localhost link from another computer's conversation: the session's dev servers there open on this computer's
 * `localhost` (`computers.forward`), and `show` gets the page's address here. When that can't be, a toast says why, and
 * `show` gets the address as it was. The first page of a computer asks before anything of it opens here, and opens on
 * Allow. False for any other link, which the caller opens as usual.
 */
export function openPageThere(there: SessionThere, url: string, show: (url: string) => void): boolean {
  const page = localPreviewUrl(url);
  if (!page) return false;
  const key = `${there.computer.id}\n${there.sessionId}\n${page}`;
  if (opening.has(key)) return true;
  opening.add(key);
  void forwardPage(there, page, (allowed) => void openPageThere(allowed, url, show))
    .then((here) => here !== undefined && show(here ?? page))
    .finally(() => opening.delete(key));
  return true;
}

/**
 * A page's address on this computer once its session's servers are forwarded; null when it can't be, and a toast said
 * why. Undefined when you haven't allowed this computer's dev servers here yet: a toast asks, and Allow calls `again`.
 */
export async function forwardPage({ client, computer, sessionId }: SessionThere, page: string, again: (allowed: SessionThere) => void): Promise<string | null | undefined> {
  const { name } = computer;
  const cannot = (body: string) => {
    toast(`This page is on ${name}`, { icon: 'computer', body, data: { 'data-page-there': true } });
    return null;
  };
  // No engine here (it restarts): the other computer can be connected all along.
  if (!client) return cannot('Seshboard is reconnecting. Try again in a moment.');
  if (computer.state !== 'connected') return cannot(`It opens here once ${name} is connected.`);
  if (!computer.features.includes(REMOTE_FEATURE_SERVERS)) return cannot(`Update Seshboard on ${name} to open its pages here.`);
  // Just connected: it says a moment later what this computer may do there.
  if (!computer.access) return cannot(`${name} has just connected. Try again in a moment.`);
  if (computer.access !== 'full') return cannot(`To open it here, give this computer Full access on ${name}, in Settings › Remote.`);
  let waiting: number | null = null;
  const slow = setTimeout(() => (waiting = toast(`Opening the page from ${name}…`, { icon: 'computer', durationMs: 60_000 })), SLOW_MS);
  try {
    const params = { computerId: computer.id, sessionId };
    const port = portOf(page);
    // Asked first: a link to a page nothing serves opens no ports here.
    const running = (await client.call('computers.servers', params)).servers.some((s) => s.port === port);
    if (running && !computer.opensServers) return void askServers(client, computer, () => again({ client, computer: { ...computer, opensServers: true }, sessionId }), cannot);
    const forwarded = running ? (await client.call('computers.forward', params)).servers : [];
    // It can have stopped since it was asked for.
    if (!forwarded.some((s) => s.port === port)) return cannot(`No dev server on port ${port} is running in this session.`);
    const here = pageHere(page, forwarded);
    if (!here) return cannot(`Its dev server on port ${port} is running, but no port could be opened for it on this computer.`);
    if (portOf(here) !== port) toast(`Opened on port ${portOf(here)} here`, { icon: 'computer', body: `${otherPortReason(port)} If the page asks localhost:${port} for something, this computer answers and not ${name}.`, durationMs: 12_000, data: { 'data-page-other-port': true } });
    return here;
  } catch (error) {
    return cannot((error as Error).message);
  } finally {
    clearTimeout(slow);
    if (waiting !== null) useToasts.getState().dismiss(waiting);
  }
}

/** Asked once per computer: its programs get a port on this computer. The engine refuses until you allowed it. */
function askServers(client: RpcClient<Contract>, { id, name }: SessionThere['computer'], allowed: () => void, failed: (body: string) => void): void {
  const open = useToasts.getState().toasts.find((t) => t.data?.['data-servers-ask'] === id);
  if (open) useToasts.getState().dismiss(open.id);
  toast(`Open dev servers from ${name} on this computer?`, {
    icon: 'computer',
    body: `The servers a session there runs then open on this computer’s localhost when you click one. You are asked once for ${name}, and can take it back in Settings › Remote.`,
    durationMs: 60_000,
    actions: [{ label: 'Allow', primary: true, onSelect: () => void client.call('computers.update', { id, opensServers: true }).then(allowed, (e: Error) => failed(e.message)), data: { 'data-servers-allow': true } }],
    data: { 'data-servers-ask': id },
  });
}

/** Where a page there is on this computer: the same address on its server's port here. Null when no server has its port, or it has none here. */
export function pageHere(page: string, servers: readonly ForwardedServer[]): string | null {
  const local = servers.find((s) => s.port === portOf(page))?.localUrl;
  if (!local) return null;
  const here = new URL(page);
  here.port = String(portOf(local));
  return here.href;
}

/** Why a server got another port here: one for the system or a well-known service always does (`portForwards.ts`), any other one was taken. */
export function otherPortReason(port: number): string {
  return keptPort(port) ? `Port ${port} stays free here for this computer’s own services.` : `Port ${port} is taken on this computer.`;
}

function portOf(url: string): number {
  const { port, protocol } = new URL(url);
  return port ? Number(port) : protocol === 'https:' ? 443 : 80;
}
