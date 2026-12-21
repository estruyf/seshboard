import { useRef, type KeyboardEvent } from 'react';
import { COMPANION_TAB_LABEL, COMPANION_TABS, needsYouLabel, waitingCount, waitingRows, type CompanionTab, type WaitingList } from '@seshboard/protocol/client';
import { stepSegment } from '../ui/segments.ts';

/**
 * What a companion's view shows, under its header: its messages, what waits on you, and how everything stands. Waiting
 * on you says how many rows it has, in the attention colour while one of them needs your answer.
 */
export function CompanionTabs({ chat, tab, waiting, onTab }: { chat: string; tab: CompanionTab; waiting: WaitingList; onTab(tab: CompanionTab): void }) {
  const rows = waitingRows(waiting);
  const needs = waitingCount(waiting);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = stepSegment(event.key, COMPANION_TABS.indexOf(tab), COMPANION_TABS.map(() => true));
    if (next === null) return;
    event.preventDefault();
    onTab(COMPANION_TABS[next]!);
    buttons.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label="Views" onKeyDown={onKeyDown} className="flex shrink-0 gap-1 border-b border-border px-3" data-companion-tabs={tab}>
      {COMPANION_TABS.map((value, i) => (
        <button
          key={value}
          ref={(el) => void (buttons.current[i] = el)}
          type="button"
          role="tab"
          aria-selected={tab === value}
          aria-controls={tabPanelId(chat)}
          tabIndex={tab === value ? 0 : -1}
          onClick={() => onTab(value)}
          className={`-mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-3 text-ui ${tab === value ? 'border-accent-ink font-semibold text-text' : 'border-transparent text-muted hover:text-text'}`}
          aria-label={value === 'waiting' && rows > 0 ? [COMPANION_TAB_LABEL.waiting, rows, needs > 0 && needsYouLabel(needs)].filter(Boolean).join(', ') : undefined}
          data-companion-tab={value}
        >
          {COMPANION_TAB_LABEL[value]}
          {value === 'waiting' && rows > 0 && (
            <span className={`tabular-nums ${needs > 0 ? 'font-semibold text-warn' : 'font-normal text-muted'}`} data-waiting-count={rows} data-waiting-needs={needs}>
              {rows}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** The panel the tabs switch, for `aria-controls`. */
export const tabPanelId = (chat: string): string => `companion-view-${chat}`;
