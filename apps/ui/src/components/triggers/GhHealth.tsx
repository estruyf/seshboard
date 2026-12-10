import { TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Trigger, TriggerGhHealth } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { ghBanner, GH_HEALTH_POLL_MS, healthLine } from '../../state/ghHealth.ts';
import { resumeTriggers } from '../../state/triggersActions.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

/**
 * gh's health when the view opens and every few minutes while it is open (the engine keeps an answer for three, so this
 * never loops on gh). `again` asks past that; the engine still waits 15 seconds between asks.
 */
export function useGhHealth(): { health: TriggerGhHealth | null; again(): void } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [health, setHealth] = useState<TriggerGhHealth | null>(null);
  const ask = useCallback((fresh: boolean) => void client?.call('triggers.ghHealth', fresh ? { fresh } : {}).then(setHealth, () => {}), [client]);
  useEffect(() => {
    ask(false);
    const timer = setInterval(() => ask(false), GH_HEALTH_POLL_MS);
    return () => clearInterval(timer);
  }, [ask]);
  return { health, again: () => ask(true) };
}

const TEXT = { muted: 'text-muted', caution: 'text-caution', error: 'text-error' } as const;

/** One quiet line: "gh signed in as X · rate limit fine". Caution or error colours only when something is wrong. */
export function GhHealthLine({ health, now }: { health: TriggerGhHealth | null; now: number }) {
  if (!health) return null;
  const line = healthLine(health, now);
  return (
    <p className={`mx-6 mb-2 shrink-0 truncate text-meta @max-[860px]:mx-4 ${TEXT[line.tone]}`} data-triggers-gh-health data-tone={line.tone} data-gh-state={health.state}>
      {line.text}
    </p>
  );
}

/** One banner when a gh problem holds back two or more triggers: what happened, how many, what fixes it. */
export function GhProblemBanner({ triggers, health, now, again }: { triggers: readonly Trigger[]; health: TriggerGhHealth | null; now: number; again(): void }) {
  const banner = ghBanner(triggers, health, now);
  if (!banner) return null;
  const fixed = banner.problem !== 'rate-limited' && health?.state === 'ok';
  return (
    <div className="shrink-0 px-6 pt-4 @max-[860px]:px-4">
      <Notice
        tone="caution"
        icon={<TriangleAlert size={15} aria-hidden />}
        actions={
          <>
            {banner.problem !== 'rate-limited' && (
              <Button size="md" onClick={again} data-triggers-gh-banner-again>
                Check again
              </Button>
            )}
            {fixed && (
              <Button variant="primary" size="md" onClick={() => void resumeTriggers(banner.triggers, { announce: true })} data-triggers-gh-banner-resume>
                Resume {banner.triggers.length}
              </Button>
            )}
          </>
        }
        data-triggers-gh-banner={banner.problem}
        data-count={banner.triggers.length}
      >
        <span className="grid gap-0.5">
          <span className="font-medium">{banner.title}</span>
          <span className="text-ui text-muted">{banner.body}</span>
        </span>
      </Notice>
    </div>
  );
}
