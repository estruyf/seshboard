import { Bell, Plus, Users } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { ariaKeysFor, keysFor, shortcutGlyphs, type ShortcutId } from '../../lib/shortcuts.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useSetup } from '../../state/setupStore.ts';
import { inScope } from '../../state/sidebarRows.ts';
import { needsYouPill, waitingDetail } from '../../state/sidebarOrder.ts';
import { openRow } from '../../state/useRemoteRows.ts';
import { Kbd } from '../ui/Kbd.tsx';
import { StepHeader } from './SetupWizard.tsx';

/** Leaves the setup (marking it finished the first time), then does what was picked. */
const finishThen = (action: () => void) => {
  useSetup.getState().finish();
  action();
};

/** What Ready knows: how many sessions are listed, and the one waiting longest (as the old Needs you pill opened). */
function useReadyFacts() {
  const rows = useRows((s) => s.rows);
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const permissions = useHosts((s) => s.permissions);
  return useMemo(() => {
    const listed = rows.filter((row) => !row.remote && inScope(row, scope));
    const pill = needsYouPill(listed, permissions.values());
    const target = pill ? listed.find((row) => row.id === pill.targetId) : undefined;
    const request = pill ? [...permissions.values()].find((p) => p.sessionId === pill.targetId) : undefined;
    return { count: listed.length, waiting: target ? { id: target.id, title: target.title, asks: waitingDetail(request ?? null) } : null };
  }, [rows, scope, permissions]);
}

function ActionCard({ icon, title, detail, onClick, first, shortcut, data }: { icon: ReactNode; title: string; detail: string; onClick(): void; first?: boolean; shortcut?: ShortcutId; data: Record<`data-${string}`, string | boolean> }) {
  return (
    <button
      type="button"
      onClick={onClick}
      // The shortcut is in the tooltip, never on the card's face.
      data-tooltip={shortcut ? title : undefined}
      data-tooltip-kbd={shortcut ? shortcutGlyphs(keysFor(shortcut)) : undefined}
      aria-keyshortcuts={shortcut ? ariaKeysFor(shortcut) : undefined}
      className={`flex w-full items-start gap-4 rounded-xl border bg-card px-[18px] py-4 text-left hover:border-faint ${first ? 'border-text ring-1 ring-text' : 'border-border'}`}
      {...data}
    >
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-text/6 text-text">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-text">{title}</span>
        <span className="mt-0.5 block text-[13px] leading-normal text-muted">{detail}</span>
      </span>
    </button>
  );
}

/** Step 5: where to start. Every card, and Open Seshboard, closes the setup first. */
export function ReadyStep() {
  const { count, waiting } = useReadyFacts();
  const twoProfiles = useSetup((s) => s.twoProfiles);
  const listed = `${count} ${count === 1 ? 'session is' : 'sessions are'} in your list.`;
  return (
    <div className="grid max-w-[720px] gap-7" data-setup-ready>
      <StepHeader step={5} title="You're set. What first?">
        {listed}
        {waiting && ' One of them is waiting for you.'}
      </StepHeader>
      <div className="grid gap-3">
        {waiting && (
          <ActionCard
            first
            icon={<Bell size={20} className="text-warn" />}
            title="Open the session that needs you"
            detail={waiting.asks ? `${waiting.title} asks: ${waiting.asks}` : waiting.title}
            onClick={() => finishThen(() => openRow(waiting.id))}
            data={{ 'data-setup-card': 'needs-you', 'data-setup-card-session': waiting.id }}
          />
        )}
        <ActionCard
          first={!waiting}
          icon={<Plus size={20} />}
          title="Start a new session"
          detail="Pick a project and an agent, type what you want done, and keep working while it runs."
          shortcut="session.new"
          onClick={() => finishThen(() => useSessions.getState().openNewSession())}
          data={{ 'data-setup-card': 'new-session' }}
        />
        {twoProfiles && (
          <ActionCard
            icon={<Users size={20} />}
            title="Add your second profile"
            detail="A second Claude account in its own folder, for work or for yourself. Pick it per project."
            onClick={() => finishThen(() => useSessions.getState().openSettings('profiles'))}
            data={{ 'data-setup-card': 'second-profile' }}
          />
        )}
      </div>
      <section aria-labelledby="setup-keys" className="grid gap-3 pt-1">
        <h2 id="setup-keys" className="text-[13px] font-semibold tracking-[.06em] text-muted uppercase">
          Three keys worth knowing
        </h2>
        <ul className="flex flex-wrap gap-7 text-[14px]" data-setup-keys>
          {(
            [
              ['session.new', 'New session'],
              ['palette.goto', 'Go to any session'],
              ['sidebar.toggle', 'Show or hide the list'],
            ] as const
          ).map(([id, label]) => (
            <li key={id} className="flex items-center gap-2">
              <Kbd shortcut={id} className="rounded-md border border-edge px-1.5 py-0.5 text-ui! text-text" />
              {label}
            </li>
          ))}
        </ul>
      </section>
      <p className="rounded-[10px] bg-sidebar px-4 py-3.5 text-[13.5px] leading-relaxed text-muted">
        Later, when you want more: the built-in browser, reaching your other computers, and the VS Code companion. Each is in Settings.
      </p>
    </div>
  );
}
