import { useState } from 'react';
import { Lightbulb, LoaderCircle } from 'lucide-react';
import type { CompanionSuggestion, SuggestionAction } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { callComputer } from '../computers/callComputer.ts';
import { Button } from '../ui/Button.tsx';

/** Whose suggestion it is; `computerId`: the paired computer it is on. */
export interface SuggestingCompanion {
  id: string;
  name: string;
  computerId?: string | null | undefined;
}

/** What a look suggests doing next, at the end of a Simple chat. */
export function CompanionSuggestions({ companion, className }: { companion: SuggestingCompanion & { suggestions: readonly CompanionSuggestion[] }; className: string }) {
  const open = companion.suggestions.filter((s) => s.state === 'new');
  if (!open.length) return null;
  return (
    <ul className={`flex min-w-0 flex-col gap-2 ${className}`} aria-label={`${companion.name} suggests`}>
      {open.map((suggestion) => (
        <li key={suggestion.id}>
          <Suggestion companion={companion} suggestion={suggestion} />
        </li>
      ))}
    </ul>
  );
}

/** One suggestion with its answers: Start, Not now and Never for this. */
export function Suggestion({ companion, suggestion }: { companion: SuggestingCompanion; suggestion: Pick<CompanionSuggestion, 'id' | 'text'> }) {
  const connection = useEngineConnection();
  const [busy, setBusy] = useState<SuggestionAction | null>(null);
  const answer = async (action: SuggestionAction) => {
    if (connection.status !== 'connected' || busy) return;
    setBusy(action);
    try {
      const params = { id: companion.id, suggestionId: suggestion.id, action };
      if (companion.computerId) await callComputer(connection.client, companion.computerId, 'companion.suggestion', params);
      else await connection.client.call('companions.suggestion', params);
      if (action === 'start') toast(`Sent to ${companion.name}`);
      if (action === 'never' && !companion.computerId) useCompanions.getState().moment(companion.id, 'away');
    } catch (e) {
      toast(`Could not answer it: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-xl border border-border bg-card p-2.5" data-companion-suggestion={suggestion.id}>
      <Lightbulb size={15} className="mt-0.5 shrink-0 text-link" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-ui [overflow-wrap:anywhere] select-text">{suggestion.text}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {(['start', 'not-now', 'never'] as const).map((action) => (
            <Button key={action} size="sm" variant={action === 'start' ? 'primary' : action === 'never' ? 'quiet' : 'secondary'} disabled={!!busy || connection.status !== 'connected'} aria-busy={busy === action} onClick={() => void answer(action)} {...{ [`data-companion-suggestion-${action}`]: true }}>
              {busy === action && <LoaderCircle size={12} className="animate-spin" aria-hidden />}
              {action === 'start' ? 'Start' : action === 'never' ? 'Never for this' : 'Not now'}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
