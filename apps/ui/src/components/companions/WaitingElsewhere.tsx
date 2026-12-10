import { useEffect, useMemo, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';
import { ELSEWHERE_WORD, elsewhereLabel, HOLD_CHOICES, waitingElsewhere, type ElsewhereItem, type ElsewhereState } from '../../state/companionElsewhere.ts';
import { openElsewhere } from '../../state/openElsewhere.ts';
import { useCompanionView } from '../../state/companionViewStore.ts';
import { leaveCompanionView } from '../../state/companionViewActions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { inScope, isActive } from '../../state/sidebarRows.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Popover } from '../ui/Popover.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useStatusOf } from './useCompanionFace.ts';

/** The state's word on the right of an item, in its colour. */
const STATE_TONE: Record<ElsewhereState, string> = { review: 'text-unread', question: 'text-warn', done: 'text-ok' };


/**
 * "While you're in a companion's view": what it holds of the notifications from outside its world. In the waiting
 * elsewhere list and in Settings › Notifications.
 */
export function CompanionViewHoldChoice({ className = '' }: { className?: string }) {
  const value = usePreferences((s) => s.prefs.companionViewHold);
  const update = usePreferences((s) => s.update);
  return (
    <RadioGroup label="While you're in a companion's view" className={`grid gap-0.5 ${className}`}>
      {HOLD_CHOICES.map((choice) => (
        <Radio key={choice.value} checked={value === choice.value} onSelect={() => update({ companionViewHold: choice.value })} className="w-full" dataAttrs={{ 'data-companion-view-hold': choice.value }}>
          <span className="text-ui text-text">{choice.label}</span>
        </Radio>
      ))}
    </RadioGroup>
  );
}

/** What waits outside the view now (`waitingElsewhere`), refreshed with the sessions and once a minute. */
function useWaitingElsewhere(viewId: string | null): ElsewhereItem[] {
  const companions = useCompanions((s) => s.companions);
  const allRows = useRows((s) => s.rows);
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const archiveAfterDays = usePreferences((s) => s.prefs.archiveAfterDays);
  const permissions = useHosts((s) => s.permissions);
  const projects = useProjects((s) => s.projects);
  const statusOf = useStatusOf();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!viewId) return;
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [viewId]);
  // Only what the sidebar lists outside Done: in the chosen scope, and not done by hand or inactive for the set days.
  const rows = useMemo(() => allRows.filter((row) => inScope(row, scope) && isActive(row, now, archiveAfterDays)), [allRows, scope, now, archiveAfterDays]);
  return useMemo(
    () => (viewId ? waitingElsewhere(viewId, companions, rows, statusOf, [...permissions.values()], (root) => projects.get(root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root, now) : []),
    [viewId, companions, rows, statusOf, permissions, projects, now],
  );
}


/**
 * The title bar's chip in a companion's view (#424, board 10): "3 waiting elsewhere" with a dot, hidden at 0. It opens
 * the list of what waits, newest first; a click on one leaves the view and opens it. Under the list, what the view
 * holds of the notifications, and Leave.
 */
export function WaitingElsewhereChip() {
  const viewId = useCompanionView((s) => s.id);
  const name = useCompanions((s) => s.companions.find((c) => c.id === viewId)?.name ?? null);
  const items = useWaitingElsewhere(viewId);
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!viewId || !items.length) setOpen(null);
  }, [viewId, items.length]);
  // Esc, a click outside or the window losing focus: the focus goes back to the chip, unless the click put it elsewhere.
  const close = () => {
    setOpen(null);
    const active = document.activeElement;
    if (!active || active === document.body || active.closest('[data-companion-elsewhere-list]')) ref.current?.focus();
  };
  if (!viewId || !name || !items.length) return null;
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={(event) => {
          if (open) return setOpen(null);
          const rect = event.currentTarget.getBoundingClientRect();
          setOpen({ x: rect.left, y: rect.bottom + 6 });
        }}
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        className="no-drag ml-2 flex h-6.5 shrink-0 items-center gap-1.5 rounded-md px-2 text-ui text-muted hover:bg-border/50 hover:text-text"
        data-tooltip="Sessions and companions outside this view that need you"
        data-companion-elsewhere={items.length}
      >
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warn" />
        {elsewhereLabel(items.length)}
      </button>
      {open && (
        <Popover x={open.x} y={open.y} width={340} anchor={ref} onClose={close} role="dialog" aria-label="Waiting elsewhere" className="overlay rounded-xl p-2" data-companion-elsewhere-list>
          <h2 className="px-2 pt-1 pb-1.5 text-ui font-semibold text-text">Waiting elsewhere</h2>
          <ul className="flex max-h-80 flex-col overflow-y-auto">
            {items.map((item) => (
              <li key={`${item.kind}:${item.sessionId}`}>
                <ElsewhereRow item={item} onOpen={() => (setOpen(null), openElsewhere(item))} />
              </li>
            ))}
          </ul>
          <div className="mt-2 border-t border-edge px-2 pt-2.5">
            <p className="mb-1 text-meta font-semibold text-muted">While you&rsquo;re in a companion&rsquo;s view</p>
            <CompanionViewHoldChoice />
            <p className="mt-2 text-meta text-muted">Click one to go there. {name}&rsquo;s view stays one click away on the rail.</p>
          </div>
          <div className="mt-2 flex justify-end px-1 pb-0.5">
            <Button
              size="sm"
              icon={<LogOut size={13} aria-hidden />}
              kbd="Esc"
              onClick={() => {
                setOpen(null);
                leaveCompanionView();
              }}
              data-companion-elsewhere-leave
            >
              Leave {name}&rsquo;s view
            </Button>
          </div>
        </Popover>
      )}
    </>
  );
}

function ElsewhereRow({ item, onOpen }: { item: ElsewhereItem; onOpen(): void }) {
  const companion = useCompanions((s) => (item.companionId ? (s.companions.find((c) => c.id === item.companionId) ?? null) : null));
  const project = useProjects((s) => s.projects.get(item.projectRoot));
  return (
    <button type="button" onClick={onOpen} className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-border/45" data-companion-elsewhere-item={item.sessionId} data-elsewhere-state={item.state}>
      {companion ? <CompanionAvatar companion={companion} state={item.state === 'question' ? 'question' : 'done'} size={24} labelled={false} /> : <ProjectIcon project={project} root={item.projectRoot} size={22} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-semibold text-text">{item.title}</span>
        <span className="block truncate text-meta text-muted">{item.line}</span>
      </span>
      <span className={`shrink-0 text-meta font-semibold ${STATE_TONE[item.state]}`}>{ELSEWHERE_WORD[item.state]}</span>
    </button>
  );
}
