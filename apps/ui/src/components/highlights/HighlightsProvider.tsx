import { useMemo, type ReactNode } from 'react';
import { resolveHighlights } from '@seshboard/protocol/client';
import { usePreferences } from '../../state/preferencesStore.ts';
import { HighlightBlocksContext } from './highlightContext.ts';

/** Gives every reply in this window the blocks of Settings › Conversation › Highlights in replies, with your own. */
export function HighlightsProvider({ children }: { children: ReactNode }) {
  const settings = usePreferences((s) => s.prefs.replyHighlights);
  const blocks = useMemo(() => resolveHighlights(settings), [settings]);
  return <HighlightBlocksContext.Provider value={blocks}>{children}</HighlightBlocksContext.Provider>;
}
