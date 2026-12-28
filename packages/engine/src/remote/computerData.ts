import { z } from 'zod';
import { remoteContract, RemoteCompanion, RemoteOrchestrator, RemotePrompt, RemoteRunState, RemoteSession, RemoteWaiting, SessionServer, type ComputerMethod } from '@seshboard/protocol';

/**
 * What another computer sends, checked against the remote contract before a window sees it. That computer may run
 * an older or newer Seshboard, or not be Seshboard at all: the windows trust what the engine passes on, and a
 * list they can't read would blank them. A session list is checked entry by entry, so one entry this version can't
 * read is left out and the rest still shows; anything else passes whole or not at all.
 */
export type CheckedData = { ok: true; value: unknown; dropped: number } | { ok: false; issue: string };

const ListShape = z.object({ sessions: z.array(z.unknown()), prompts: z.array(z.unknown()), waiting: z.array(z.unknown()).optional(), runs: z.array(z.unknown()).optional(), orchestrators: z.array(z.unknown()).optional(), companions: z.array(z.unknown()).optional() });

function keep<T>(schema: z.ZodType<T>, items: readonly unknown[]): T[] {
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** What a companion's entry may lose and still be listed: its look and its panel, which a newer computer may send in a shape this version doesn't know. */
const COMPANION_EXTRAS = { appearance: undefined, body: undefined, color: undefined, suggestions: undefined, startedSessions: undefined };

/**
 * The companions this version can read. One whose look or panel it can't read (a newer computer's new body, say) is
 * kept without them: its chat belongs in the Companions section, not the session groups (#424).
 */
function keepCompanions(items: readonly unknown[]): RemoteCompanion[] {
  return items.flatMap((item) => {
    const parsed = RemoteCompanion.safeParse(item);
    if (parsed.success) return [parsed.data];
    if (typeof item !== 'object' || item === null) return [];
    const plain = RemoteCompanion.safeParse({ ...item, ...COMPANION_EXTRAS });
    return plain.success ? [plain.data] : [];
  });
}

/** A session list (`sessions.list`, `sessions.changed`), without the entries this version can't read. */
export function checkSessions(value: unknown): CheckedData {
  const shape = ListShape.safeParse(value);
  if (!shape.success) return { ok: false, issue: issueOf(shape.error) };
  const { sessions, prompts, waiting, runs, orchestrators, companions } = shape.data;
  // Every part the windows read must be passed on here: one left out never reaches them (the companions were, before #424's fix).
  const list = {
    sessions: keep(RemoteSession, sessions),
    prompts: keep(RemotePrompt, prompts),
    ...(waiting ? { waiting: keep(RemoteWaiting, waiting) } : {}),
    ...(runs ? { runs: keep(RemoteRunState, runs) } : {}),
    ...(orchestrators ? { orchestrators: keep(RemoteOrchestrator, orchestrators) } : {}),
    ...(companions ? { companions: keepCompanions(companions) } : {}),
  };
  const dropped =
    sessions.length -
    list.sessions.length +
    prompts.length -
    list.prompts.length +
    (runs ? runs.length - list.runs!.length : 0) +
    (orchestrators ? orchestrators.length - list.orchestrators!.length : 0) +
    (companions ? companions.length - list.companions!.length : 0);
  return { ok: true, value: list, dropped };
}

/** A session's dev servers (`servers.list`) this version can read; null when it isn't a list at all. */
export function checkServers(value: unknown): SessionServer[] | null {
  const shape = z.object({ servers: z.array(z.unknown()) }).safeParse(value);
  return shape.success ? keep(SessionServer, shape.data.servers) : null;
}

function checkWith(schema: z.ZodType, value: unknown): CheckedData {
  const parsed = schema.safeParse(value);
  return parsed.success ? { ok: true, value: parsed.data, dropped: 0 } : { ok: false, issue: issueOf(parsed.error) };
}

/** The answer to a request a window made. */
export function checkResult(method: ComputerMethod, value: unknown): CheckedData {
  if (method === 'sessions.list') return checkSessions(value);
  return checkWith(remoteContract.requests[method].result, value);
}

/** An event of the remote contract's; null for one it doesn't have, which is dropped. */
export function checkEvent(name: string, payload: unknown): CheckedData | null {
  if (name === 'sessions.changed') return checkSessions(payload);
  const schema = (remoteContract.events as Record<string, z.ZodType>)[name];
  return schema ? checkWith(schema, payload) : null;
}

/** Where it went wrong, for the log: the path and zod's message, never the data itself. */
function issueOf(error: z.ZodError): string {
  const first = error.issues[0];
  return first ? `${first.path.join('.') || '(root)'}: ${first.message}` : 'invalid';
}
