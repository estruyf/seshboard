import { FolderPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { providerOf } from '@seshboard/protocol/client';
import { basename, shortAge, tildify } from '../../lib/format.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { agentsLine, countSessions, projectsCut, sessionsHeading } from './sessionCounts.ts';
import { StepHeader } from './SetupWizard.tsx';

const addFolder = () => useProjects.getState().showAdd(true);

/**
 * Step 2: the sessions found so far, from the agents that are on, by project. Seshboard lists only the sessions you
 * start or continue in it; one switch lists the ones from other apps too (Settings › Sidebar's Show sessions from
 * other apps).
 */
export function SessionsStep() {
  const rows = useRows((s) => s.rows);
  const projects = useProjects((s) => s.projects);
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const home = useHomeFolder();
  const [expanded, setExpanded] = useState(false);
  const counts = useMemo(() => countSessions(rows.filter((row) => !row.remote).map((row) => ({ projectRoot: row.projectRoot, updatedAt: row.updatedAt, provider: providerOf(row.summary ?? {}) }))), [rows]);
  const { shown, more } = projectsCut(counts.projects, expanded);
  const now = Date.now();
  const all = scope === 'all';

  if (counts.total === 0) {
    return (
      <div className="grid max-w-[680px] gap-6" data-setup-sessions data-setup-sessions-empty>
        <StepHeader step={2} title={sessionsHeading(counts)}>
          No sessions yet. Add a folder you work in, and start your first session there.
        </StepHeader>
        <Button variant="primary" size="lg" icon={<FolderPlus size={15} aria-hidden />} onClick={addFolder} className="w-fit" data-setup-add-folder>
          Add a folder…
        </Button>
      </div>
    );
  }

  return (
    <div className="grid max-w-[680px] gap-6" data-setup-sessions>
      <StepHeader step={2} title={sessionsHeading(counts)}>
        These are your sessions so far, from every agent you turned on: <b className="font-semibold text-text">{agentsLine(counts)}</b>.{' '}
        {all ? "They're in one list, grouped by project." : 'Seshboard lists the sessions you start or continue in it. Turn on the switch below to list these too.'}
      </StepHeader>
      <section aria-label="Projects" className="overflow-hidden rounded-xl border border-border" data-setup-projects>
        <div className="flex h-12 items-center gap-3 bg-sidebar px-4 text-[14px] font-semibold">
          All projects
          <span className="flex-1" />
          <span className="text-[13px] font-normal text-muted tabular-nums" data-setup-total>
            {counts.total} {counts.total === 1 ? 'session' : 'sessions'}
          </span>
        </div>
        <ul>
          {shown.map((project) => {
            const info = projects.get(project.root);
            return (
              <li key={project.root} className="flex h-12 min-w-0 items-center gap-3 border-t border-border px-4 text-[14px]" data-setup-project={project.root}>
                <ProjectIcon project={info} root={project.root} size={26} />
                <span className="shrink-0 truncate">{info?.name ?? basename(project.root)}</span>
                <span className="min-w-0 truncate font-mono text-ui text-muted">{tildify(project.root, home)}</span>
                <span className="flex-1" />
                <span className="shrink-0 text-[13px] text-muted tabular-nums" data-setup-project-count>
                  {project.sessions} · {shortAge(project.lastUsed, now)}
                </span>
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
      <label className="flex cursor-pointer items-center gap-3 text-[14px]" data-setup-scope-row>
        <Switch checked={all} label="Show sessions from other apps" onChange={(on) => usePreferences.getState().update({ sessionScope: on ? 'all' : 'switchboard' })} dataAttrs={{ 'data-setup-scope': true }} />
        <span>
          <b className="font-semibold">Show sessions from other apps.</b> <span className="text-muted">Also list the ones you started in a terminal, your editor or another app. Off lists only what you start or continue in Seshboard.</span>
        </span>
      </label>
    </div>
  );
}
