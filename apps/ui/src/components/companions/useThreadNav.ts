import { useState } from 'react';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { GENERAL } from './companionThreads.ts';
import { navPlace } from './threadNav.ts';

/** Keep the last visible order even when a narrow pane shows the thread instead of the list. */
export function useThreadNav(openJob: string | null, go: (id: string) => void) {
  const [ids, setIds] = useState<string[]>([]);
  const onOrder = useStableCallback((next: string[]) => {
    setIds((old) => old.length === next.length && old.every((id, i) => id === next[i]) ? old : next);
  });
  const place = navPlace(ids, openJob ?? GENERAL);
  const moveOn = useStableCallback((job: string) => {
    if (job === openJob) go(place?.next ?? place?.previous ?? GENERAL);
  });
  return { place, go, moveOn, onOrder };
}
