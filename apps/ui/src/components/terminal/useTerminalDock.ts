import { useEffect, useRef } from 'react';
import { useRightPanel } from '../../state/rightPanelStore.ts';
import { useTerminals } from '../../state/terminalsStore.ts';
import type { RightTab } from '../ask/askWidth.ts';
import { effectiveDock, type RightBlocked, type TerminalDock } from './terminalLayout.ts';

/** Where a session's terminal panel sits, for a session here or on another computer: docked, maximized, or a tab on the right. */
export function useTerminalDock(owner: string, shown: boolean, blocked: RightBlocked): { dock: TerminalDock; maximized: boolean; onRight: boolean } {
  const dock = effectiveDock(useTerminals((s) => s.dock), blocked);
  const maximized = useTerminals((s) => s.maximizedFor.has(owner)) && shown;
  return { dock, maximized, onRight: shown && dock === 'right' && !maximized };
}

/** The keys follow the terminal docked on the right: it comes to the front when it opens there, and takes the keys when it is back in front. */
export function useTerminalFront(owner: string, onRight: boolean, tab: RightTab | null, active: boolean): void {
  // Behind another panel the terminal stays mounted (hidden): back in front, it takes the keys, as it did when it mounted.
  const front = onRight && tab === 'terminal';
  const wasFront = useRef(front);
  useEffect(() => {
    if (front && !wasFront.current && active) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-current-session="${CSS.escape(owner)}"] [data-terminal-panel] .xterm-helper-textarea`)?.focus());
    }
    wasFront.current = front;
  }, [front]);
  // The terminal coming to the right (opened, or docked there) comes to the front, as a panel opened there does.
  const wasOnRight = useRef(onRight);
  useEffect(() => {
    if (onRight && !wasOnRight.current) useRightPanel.getState().setTab(owner, 'terminal');
    wasOnRight.current = onRight;
  }, [onRight]);
}
