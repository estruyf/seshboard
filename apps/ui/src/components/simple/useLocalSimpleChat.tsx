import { useMemo, useState } from 'react';
import { suggestionRow, type NamedCompanion, type PlainPlaces } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { openJobSession } from '../../state/useJobReview.ts';
import { JobQuestionCard, useJobAsk } from '../companions/JobQuestionCard.tsx';
import type { RenderItem } from '../transcript/displayItems.ts';
import type { SimpleItems } from './simpleItems.ts';

const NO_TURNS: ReadonlySet<string> = new Set();

/** The turns you opened with Details, for as long as the view shows this session. */
export function useOpenTurns(sessionId: string): { opened: ReadonlySet<string>; toggle(turn: string): void } {
  const [state, setState] = useState<{ sessionId: string; turns: ReadonlySet<string> }>({ sessionId, turns: NO_TURNS });
  const opened = state.sessionId === sessionId ? state.turns : NO_TURNS;
  return {
    opened,
    toggle: (turn) => {
      const turns = new Set(opened);
      if (!turns.delete(turn)) turns.add(turn);
      setState({ sessionId, turns });
    },
  };
}

/** Where a companion (or a plain session) works, by the names its lines use. */
export function usePlainPlaces(companion: NamedCompanion | null, projectRoot: string | null): PlainPlaces {
  const projects = useProjects((s) => s.projects);
  return useMemo(() => {
    const roots = companion ? [...(companion.projects ?? projects.keys()), ...(companion.reach === 'folders' ? companion.folders : [])] : projectRoot ? [projectRoot] : [];
    return { projects: roots.map((root) => ({ root, name: projects.get(root)?.name ?? basename(root) })), ownFolder: companion?.folder ?? null };
  }, [companion, projects, projectRoot]);
}

/** The reply the agent expects from you, under its last message (Settings › Conversation › Suggested replies). */
export function useSuggestion(simple: SimpleItems | null, suggestion: string | null | undefined): { key: string; text: string } | null {
  const on = usePreferences((s) => s.prefs.quickReplies);
  return useMemo(() => {
    const text = suggestion?.trim();
    const key = on && text && simple ? suggestionRow<RenderItem>(simple.rows) : null;
    return key && text ? { key, text } : null;
  }, [simple, suggestion, on]);
}

/** What a job in the background asks, right under its line, with the session's own answers. */
export function SimpleJobAsk({ chatSessionId, job, onOpenSession = openJobSession }: { chatSessionId: string; job: string; onOpenSession?(job: string): void }) {
  const ask = useJobAsk(job, true);
  return ask && <JobQuestionCard chatSessionId={chatSessionId} job={job} ask={ask} onOpenSession={() => onOpenSession(job)} />;
}
