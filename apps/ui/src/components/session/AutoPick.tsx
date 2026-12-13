import { Info } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { tierLabel, type AutoPick, type AutoTier } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { estimateLine, failedLine, otherTiers, shortReason } from '../../lib/autoModel.ts';
import { nextStep, shouldSuggest, suggestReason, suggestSignals } from '../../lib/autoSuggest.ts';
import { whenIdle } from '../../lib/whenIdle.ts';
import { useAutoPick } from '../../state/autoPickStore.ts';
import { useSavedSettings, type SavedSettings } from '../../state/savedSettingsStore.ts';
import { EFFORT_LABEL } from '../newSession/route.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { AutoWand } from '../composer/ComposerChips.tsx';
import { archiveSessions } from '../drafts/ArchiveDraftDialog.tsx';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Popover } from '../ui/Popover.tsx';
import { runAgain } from './runAgain.ts';
import { formatTokens } from '../usage/usageModel.ts';

/**
 * What Auto picked for a session: live from its running process (which also knows when you changed the model), or
 * from the engine for a session that isn't running, so the pick shows after a restart too.
 */
export function useSessionAutoPick(sessionId: string): AutoPick | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const live = useHosts((s) => s.hosts.get(sessionId)?.autoPick);
  const [stored, setStored] = useState<{ sessionId: string; pick: AutoPick | null } | null>(null);
  useEffect(() => {
    if (!client || live !== undefined) return;
    let cancelled = false;
    client
      .call('session.autoPick', { sessionId })
      .then(({ autoPick }) => !cancelled && setStored({ sessionId, pick: autoPick }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [client, sessionId, live]);
  return live !== undefined ? live : stored?.sessionId === sessionId ? stored.pick : null;
}

/** The quiet line above the first answer: "Auto picked Sonnet · a small, local change · Why". */
export function AutoPickLine({ sessionId, pick }: { sessionId: string; pick: AutoPick }) {
  const open = useAutoPick((s) => s.openPopover);
  const why = (
    <button type="button" className="shrink-0 text-link hover:underline" onClick={(e) => open(sessionId, e.currentTarget.getBoundingClientRect())} aria-haspopup="dialog" data-auto-why>
      Why
    </button>
  );
  if (!pick.model) {
    return (
      <p className="flex min-w-0 items-start gap-1.5 pb-1 text-ui text-muted" data-auto-pick-line="failed">
        <Info size={13} className="mt-0.5 shrink-0 text-faint" aria-hidden />
        <span className="min-w-0">{failedLine(pick.reason)}</span>
      </p>
    );
  }
  return (
    <p className="flex min-w-0 items-center gap-1.5 pb-1 text-ui text-muted" data-auto-pick-line={pick.model}>
      <AutoWand />
      <span className="shrink-0">
        Auto picked <strong className="font-semibold text-text">{tierLabel(pick.model)}</strong>
      </span>
      <span className="min-w-0 truncate">· {shortReason(pick.reason)}</span>
      <span aria-hidden className="text-faint">
        ·
      </span>
      {why}
    </p>
  );
}

/** The "Auto picked Sonnet" popover, from the chip's menu or the first-turn line's Why. */
export function AutoPickPopover({ sessionId, pick, items, cwd }: { sessionId: string; pick: AutoPick; items: readonly DisplayItem[]; cwd: string | null }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const popover = useAutoPick((s) => (s.popover?.sessionId === sessionId ? s.popover : null));
  const close = useAutoPick((s) => s.closePopover);
  const host = useHosts((s) => s.hosts.get(sessionId));
  const summary = useSessions((s) => s.sessions.get(sessionId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!popover) return null;
  const running = !!host && host.state !== 'closed' && host.state !== 'error';
  const others = otherTiers(pick);
  const picked = pick.model ? tierLabel(pick.model) : 'Default model';

  const rerun = async (model: AutoTier) => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      await runAgain(
        { items, model, cwd, host },
        {
          image: (imageId) => client.call('transcript.image', { sessionId, imageId }),
          createSession: (params) => client.call('session.create', params),
          // The original is archived: nothing of it may go on in the background.
          interrupt: () => void client.call('session.interrupt', { sessionId, stopTasks: true }).catch(() => {}),
          open: (next) => {
            close();
            useSessions.getState().select(next);
          },
          archive: () => archiveSessions([{ id: sessionId, title: summary?.title ?? '' }], () => void client.call('sessions.setFlags', { sessionId, archived: true }).catch(() => {})),
        },
      );
    } catch (e) {
      setError(`Couldn't start it again: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const switchTo = async (model: AutoTier) => {
    if (!client) return;
    await client.call('session.setModel', { sessionId, model }).catch((e: Error) => setError(`Couldn't switch: ${e.message}`));
    close();
  };

  return (
    <Popover x={popover.x} y={popover.y} above={popover.above} width={440} onClose={close} role="dialog" aria-label={pick.model ? `Auto picked ${picked}` : "Auto couldn't pick a model"} className="py-0" data-auto-popover>
      <div className="grid gap-2 px-4 pt-3 pb-3">
        <div className="flex items-center gap-2">
          <AutoWand size={15} />
          <h2 className="text-title font-semibold text-text">{pick.model ? `Auto picked ${picked}` : "Auto couldn't pick a model"}</h2>
          <span className="ml-auto text-meta text-faint">from your prompt only</span>
        </div>
        <p className="text-body text-text">{pick.model ? `“${pick.reason}”` : failedLine(pick.reason)}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-ui">
          {pick.model && (
            <>
              {pick.effort && (
                <>
                  <dt className="text-muted">Effort</dt>
                  <dd className="text-text" data-auto-pick-effort={pick.effort}>
                    {EFFORT_LABEL[pick.effort]}, picked with the model
                  </dd>
                </>
              )}
              <dt className="text-muted">Estimate</dt>
              <dd className="text-text">{estimateLine(pick.model)}</dd>
            </>
          )}
          <dt className="text-muted">Routing</dt>
          <dd className="text-text">{pick.tokens > 0 ? `Haiku read ${formatTokens(pick.tokens)} tokens · counted in your usage` : 'No tokens used'}</dd>
        </dl>
      </div>
      {others.length > 0 && (
        <div className="grid gap-2 border-t border-border px-4 py-3">
          {others.map((tier) => (
            <div key={`again-${tier}`} className="flex items-center gap-3">
              <Button size="md" disabled={busy || !client} onClick={() => void rerun(tier)} data-auto-rerun={tier}>
                Run again with {tierLabel(tier)}
              </Button>
              <span className="min-w-0 text-meta text-muted">new session, same prompt; this one goes to Done</span>
            </div>
          ))}
          {running &&
            others.map((tier) => (
              <div key={`switch-${tier}`} className="flex items-center gap-3">
                <Button size="md" disabled={busy || !client} onClick={() => void switchTo(tier)} data-auto-switch={tier}>
                  Use {tierLabel(tier)} from the next message
                </Button>
                <span className="min-w-0 text-meta text-muted">the cache starts over</span>
              </div>
            ))}
          {error && <p className="text-meta text-error">{error}</p>}
        </div>
      )}
    </Popover>
  );
}

/** Above this much context, switching models re-reads enough to offer compacting first. */
export const COMPACT_FIRST_TOKENS = 20_000;

/**
 * The note above the message box when a session Auto started has grown past its first prompt. It suggests the
 * next step up (more effort first, then the next model at medium effort), says what switching costs, never acts by
 * itself, and shows at most once per session.
 */
export function AutoSuggestNote({ sessionId, pick, items, contextTokens }: { sessionId: string; pick: AutoPick | null; items: readonly DisplayItem[]; contextTokens: number | null }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const enabled = usePreferences((s) => s.prefs.autoModel.suggest);
  const effort = useHosts((s) => s.hosts.get(sessionId)?.effort ?? null);
  const state = useAutoPick((s) => s.suggested[sessionId]);
  const mark = useAutoPick((s) => s.markSuggested);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signals = useMemo(() => suggestSignals(items), [items]);
  const fresh = shouldSuggest({ enabled, pick, seen: state !== undefined, signals, effort });
  // Once shown it stays until answered, also when the signals that raised it change (or after a restart).
  const step = state === 'shown' && pick && !pick.left ? (fresh ?? nextStep(pick, effort, suggestReason(signals) ?? 'turns')) : fresh;
  useEffect(() => {
    if (fresh && state === undefined) mark(sessionId, 'shown');
  }, [fresh, state, sessionId]);
  if (!step || !pick?.model || state === 'answered') return null;
  const answer = () => mark(sessionId, 'answered');
  const fail = (what: string) => (e: Error) => setError(`Couldn't ${what}: ${e.message}`);
  // A session that isn't running shows its saved settings in the chips: update them too, as the chips' own menus do.
  const saved = (patch: Partial<SavedSettings>) => useSavedSettings.getState().set(sessionId, (s) => (s ? { ...s, ...patch } : s));
  const current = EFFORT_LABEL[effort ?? 'medium'];
  const keep = (
    <Button size="sm" variant="quiet" onClick={answer} data-auto-suggest-keep>
      Keep {step.kind === 'effort' ? `${current.toLowerCase()} effort` : tierLabel(pick.model)}
    </Button>
  );
  const never = (
    <Button size="sm" variant="quiet" onClick={answer} className="ml-auto" data-auto-suggest-never>
      Don't suggest in this session
    </Button>
  );

  if (step.kind === 'effort') {
    return (
      <Notice
        tone="neutral"
        icon={<AutoWand />}
        data-auto-suggest={`effort-${step.effort}`}
        actions={
          <>
            <Button
              size="sm"
              onClick={() => {
                answer();
                void client
                  ?.call('session.setEffort', { sessionId, effort: step.effort })
                  .then(() => saved({ effort: step.effort }))
                  .catch(fail('raise the effort'));
              }}
              data-auto-suggest-use
            >
              Use {EFFORT_LABEL[step.effort].toLowerCase()} effort
            </Button>
            {keep}
            {never}
          </>
        }
      >
        <strong className="font-semibold">This looks harder than the first prompt.</strong> Give {tierLabel(pick.model)} more time to think and check its work, from this message?
        {error && <span className="block text-error">{error}</span>}
      </Notice>
    );
  }

  const tier = step.tier;
  const switchTo = async () => {
    if (!client) return;
    await client.call('session.setModel', { sessionId, model: tier });
    await client.call('session.setEffort', { sessionId, effort: step.effort });
    saved({ model: tier, effort: step.effort });
  };
  // Compacting on the current model first keeps the new model's first turn small: a cache belongs to its model.
  const compactFirst = async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('session.send', { sessionId, text: '/compact', attachments: [], fork: false });
      if (!(await whenIdle({ state: () => useHosts.getState().hosts.get(sessionId)?.state, subscribe: (listener) => useHosts.subscribe(listener) }))) throw new Error('compacting did not finish');
      await switchTo();
      answer();
    } catch (e) {
      fail('compact and switch')(e as Error);
    } finally {
      setBusy(false);
    }
  };
  const large = (contextTokens ?? 0) >= COMPACT_FIRST_TOKENS;
  const tokens = contextTokens ? `, so the next turn reads about ${formatTokens(contextTokens)} tokens again` : '';
  return (
    <Notice
      tone="neutral"
      icon={<AutoWand />}
      data-auto-suggest={tier}
      actions={
        <>
          {large && (
            <Button size="sm" disabled={busy || !client} aria-busy={busy || undefined} onClick={() => void compactFirst()} data-auto-suggest-compact>
              {busy ? 'Compacting…' : `Compact, then use ${tierLabel(tier)}`}
            </Button>
          )}
          <Button
            size="sm"
            variant={large ? 'quiet' : undefined}
            disabled={busy}
            onClick={() => {
              answer();
              void switchTo().catch(fail('switch'));
            }}
            data-auto-suggest-use
          >
            Use {tierLabel(tier)}
          </Button>
          {keep}
          {never}
        </>
      }
    >
      <strong className="font-semibold">This looks bigger than the first prompt.</strong> Use {tierLabel(tier)} at medium effort from this message? Its cache starts over{tokens}
      {large ? '. Compacting first keeps that small.' : '.'}
      {error && <span className="block text-error">{error}</span>}
    </Notice>
  );
}
