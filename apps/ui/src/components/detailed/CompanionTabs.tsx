import { useRef, type KeyboardEvent } from 'react';
import { COMPANION_TAB_LABEL, COMPANION_TABS, type CompanionTab } from '@seshboard/protocol/client';
import { stepSegment } from '../ui/segments.ts';

/** What a companion's view shows, under its header: its messages, what waits on you, and how everything stands. */
export function CompanionTabs({ chat, tab, waiting, onTab }: { chat: string; tab: CompanionTab; waiting: number; onTab(tab: CompanionTab): void }) {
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
          data-companion-tab={value}
        >
          {COMPANION_TAB_LABEL[value]}
          {value === 'waiting' && waiting > 0 && (
            <span className="font-semibold text-warn tabular-nums" data-waiting-count={waiting}>
              {waiting}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** The panel the tabs switch, for `aria-controls`. */
export const tabPanelId = (chat: string): string => `companion-view-${chat}`;
