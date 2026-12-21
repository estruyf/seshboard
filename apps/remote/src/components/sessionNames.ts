import { createContext, type ReactNode } from 'react';
import type { ThreadJob } from '@seshboard/protocol/remote-client';

/** The sessions a companion's text names and how one is drawn; null where names stay words, as in every other conversation. */
export const SessionNamesContext = createContext<{ jobs: readonly ThreadJob[]; chip(job: string, words: string): ReactNode } | null>(null);
