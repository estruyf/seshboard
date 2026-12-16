import { FolderPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { basename, shortAge, tildify } from '../../lib/format.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useSetup } from '../../state/setupStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { allState, findProjects, otherSessionsLabel, projectsCut, projectsHeading } from './sessionCounts.ts';
import { StepHeader } from './SetupWizard.tsx';

const addFolder = () => useProjects.getState().showAdd(true);

/**
 * Step 2: the projects found in the sessions so far, to add to Seshboard, one by one or all at once. A box saves at
 * once; unchecking removes only a project this setup added. Seshboard lists only the sessions you start or continue
 * in it; one switch lists the ones from other apps too (Settings › Appearance's Show sessions from other apps).
 */
export function SessionsStep() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const rows = useRows((s) => s.rows);
  const projects = useProjects((s) => s.projects);
  const mine = useSetup((s) => s.addedProjects);
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const home = useHomeFolder();
  const [expanded, setExpanded] = useState(false);
  // Projects on their way in or out: a second click waits for the first.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const found = useMemo(() => findProjects(rows.filter((row) => !row.remote).map((row) => ({ projectRoot: row.projectRoot, updatedAt: row.updatedAt, inApp: row.inApp }))), [rows]);
  const { shown, more } = projectsCut(found.projects, expanded);
  const added = useMemo(() => new Set([...projects.values()].filter((p) => p.added).map((p) => p.root)), [projects]);
  const now = Date.now();

  /** Adds or removes projects, then reloads the list. Removing skips a project added before the setup. */
  const change = async (roots: string[], add: boolean) => {
    if (!client) return;
    const todo = roots.filter((root) => !busy.has(root) && (add ? !added.has(root) : mine.includes(root)));
    if (todo.length === 0) return;
    setBusy((s) => new Set([...s, ...todo]));
    const setup = useSetup.getState();
    try {
      for (const root of todo) {
        if (add) {
          await client.call('projects.add', { path: root });
          setup.addProject(root);
        } else {
          await client.call('projects.remove', { root });
          setup.forgetProject(root);
        }
      }
    } catch {
      // A folder that is gone can't be added: the list shows what did go in.
    } finally {
      useProjects.getState().reload();
      setBusy((s) => new Set([...s].filter((root) => !todo.includes(root))));
    }
  };

  const otherApps = found.otherSessions > 0 && (
    <label className="flex cursor-pointer items-center gap-3 text-[14px]" data-setup-scope-row>
      <Switch checked={scope === 'all'} label={otherSessionsLabel(found.otherSessions)} onChange={(on) => usePreferences.getState().update({ sessionScope: on ? 'all' : 'switchboard' })} dataAttrs={{ 'data-setup-scope': true }} />
      <span>
        <b className="font-semibold" data-setup-other-sessions={found.otherSessions}>
          {otherSessionsLabel(found.otherSessions)}.
        </b>{' '}
        <span className="text-muted">You started them in a terminal, your editor or another app. Off, Seshboard lists only the sessions you start or continue in it.</span>
      </span>
    </label>
  );

  if (found.projects.length === 0) {
    return (
      <div className="grid max-w-[680px] gap-6" data-setup-sessions data-setup-sessions-empty>
        <StepHeader step={2} title={projectsHeading(0)}>
          Add a folder you work in, and start your first session there.
        </StepHeader>
        <Button variant="primary" size="lg" icon={<FolderPlus size={15} aria-hidden />} onClick={addFolder} className="w-fit" data-setup-add-folder>
          Add a folder…
        </Button>
      </div>
    );
  }

  const roots = found.projects.map((p) => p.root);
  const all = allState(roots, added);
  return (
    <div className="grid max-w-[680px] gap-6" data-setup-sessions>
      <StepHeader step={2} title={projectsHeading(found.projects.length)}>
        Which ones do you want to add to Seshboard? Pick them one by one, or all at once.
      </StepHeader>
      <section aria-label="Projects" className="overflow-hidden rounded-xl border border-border" data-setup-projects>
        <div className="flex h-12 items-center gap-3 bg-sidebar px-4 text-[14px] font-semibold">
          <Checkbox checked={all} onChange={(on) => void change(roots, on)} dataAttrs={{ 'data-setup-all': true }}>
            All projects
          </Checkbox>
          <span className="flex-1" />
          <span className="text-[13px] font-normal text-muted tabular-nums" data-setup-added-count>
            {roots.filter((root) => added.has(root)).length} of {roots.length} added
          </span>
        </div>
        <ul>
          {shown.map((project) => {
            const info = projects.get(project.root);
            const name = info?.name ?? basename(project.root);
            const before = added.has(project.root) && !mine.includes(project.root);
            return (
              <li key={project.root} className="flex h-12 min-w-0 items-center gap-3 border-t border-border px-4 text-[14px]" data-setup-project={project.root}>
                <Checkbox
                  checked={added.has(project.root)}
                  label={`Add ${name}`}
                  disabledReason={before ? 'Already added' : undefined}
                  disabled={busy.has(project.root)}
                  onChange={(on) => void change([project.root], on)}
                  dataAttrs={{ 'data-setup-project-box': project.root }}
                />
                <ProjectIcon project={info} root={project.root} size={26} />
                <span className="shrink-0 truncate">{name}</span>
                <span className="min-w-0 truncate font-mono text-ui text-muted">{tildify(project.root, home)}</span>
                <span className="flex-1" />
                <span className="shrink-0 text-[13px] text-muted tabular-nums">{shortAge(project.lastUsed, now)}</span>
              </li>
            );
          })}
        </ul>
        <div className="flex h-12 items-center justify-between gap-3 border-t border-border px-4">
          {more > 0 ? (
            <Button variant="quiet" onClick={() => setExpanded(true)} data-setup-more>
              + {more} more {more === 1 ? 'project' : 'projects'}
            </Button>
          ) : (
            <span />
          )}
          <Button icon={<FolderPlus size={14} aria-hidden />} onClick={addFolder} data-setup-add-folder>
            Add a folder…
          </Button>
        </div>
      </section>
      {otherApps}
    </div>
  );
}
