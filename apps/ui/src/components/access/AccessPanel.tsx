import { Bot, Folder, FolderPlus, Globe, KeyRound, Plug, SquareTerminal, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ANY_FOLDER, ANY_SITE, type AccessRule, type AgentLinkInfo, type McpServerInfo, type NamedCompanion, type PermissionMode, type PermissionRequest, type SessionAccess } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { tildify } from '../../lib/format.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { editCompanion } from '../../state/companionsStore.ts';
import { linksOf } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { useOverlay } from '../../state/overlayStore.ts';
import { useRemote } from '../../state/remoteStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Menu } from '../Menu.tsx';
import { REACH_TEXT } from '../companions/CompanionReachField.tsx';
import { useLinkedPeer } from '../orchestrator/AgentLinks.tsx';
import type { AgentRun } from '../transcript/agentRuns.ts';
import type { CommandRun } from '../transcript/commandRuns.ts';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { PanelResizeEdge, PanelSize, sidePanelClass } from '../transcript/PanelSize.tsx';
import { useSharedTabs } from '../transcript/useSharedTabs.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { useScrollEdge } from '../ui/useScrollEdge.ts';
import { accessLimit, folderDetail, folderText, notListed, ruleGroups, siteDetail, siteRows, siteText, usingNow, type RuleGroup, type UsingKind } from './accessModel.ts';

const USING_ICON: Record<UsingKind, ReactNode> = {
  command: <SquareTerminal size={14} aria-hidden />,
  file: <Folder size={14} aria-hidden />,
  web: <Globe size={14} aria-hidden />,
  tool: <Plug size={14} aria-hidden />,
  agent: <Bot size={14} aria-hidden />,
};
const USING_STATE = { running: null, waiting: 'Waits for your answer', background: 'In the background' } as const;

/** A group of rules longer than this starts cut short, so the sections under it stay in reach. */
const RULES_SHOWN = 6;

/** How long after a look a server that is still connecting is looked at again. */
const CONNECTING_MS = 3_000;

function Section({ title, count, action, children, hook }: { title: string; count?: number | null; action?: ReactNode; children: ReactNode; hook: string }) {
  return (
    <section className="grid gap-0.5" aria-label={title} data-access-section={hook}>
      <SectionHeader as="h3" level={3} count={count} action={action}>
        {title}
      </SectionHeader>
      {children}
    </section>
  );
}

function Row({ icon, title, detail, mono = false, tooltip = mono ? title : undefined, action, ...rest }: { icon?: ReactNode; title: string; detail?: string | null; /** The title is a path. */ mono?: boolean; tooltip?: string; action?: ReactNode; [data: `data-${string}`]: string | undefined }) {
  return (
    <div className="flex min-w-0 items-center gap-2 py-1 text-ui" {...rest}>
      {icon && <span className="flex w-4 shrink-0 justify-center text-muted">{icon}</span>}
      <div className="min-w-0 flex-1">
        <div className={`truncate text-text select-text ${mono ? 'font-mono' : ''}`} data-tooltip={tooltip}>
          {title}
        </div>
        {detail && <div className="truncate text-meta text-muted">{detail}</div>}
      </div>
      {action}
    </div>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="py-1 text-ui text-muted">{children}</p>;

/** A button that takes something back: it says so while it runs, and a failure is a toast. */
function TakeBack({ label, busyLabel, name, scope, run }: { label: string; busyLabel: string; /** What it takes back, for its accessible name. */ name: string; /** Whom else it touches, for its tooltip. */ scope?: string; run(): Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  return (
    <Button
      size="sm"
      className="shrink-0 aria-disabled:opacity-50"
      // Not `disabled`: that drops the focus, and Esc and Tab then no longer start here.
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      aria-label={`${label}: ${name}${scope ? `, ${scope}` : ''}`}
      data-tooltip={scope ? `${label} ${scope}` : undefined}
      onClick={() => {
        if (busy) return;
        setBusy(true);
        void run()
          .catch((e: Error) => toast(`${label} didn't work: ${e.message}`))
          .finally(() => mounted.current && setBusy(false));
      }}
      data-access-take-back={name}
    >
      {busy ? busyLabel : label}
    </Button>
  );
}

type FolderScope = 'session' | 'project';

/** Add folder…: for this session, or for every session of its project when it is in one. The folder picker comes after. */
function AddFolder({ inProject, onAdd }: { inProject: boolean; onAdd(scope: FolderScope): Promise<void> }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const add = (scope: FolderScope) => {
    setBusy(true);
    void onAdd(scope)
      .catch((e: Error) => toast(`Couldn't add the folder: ${e.message}`))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Button
        ref={button}
        size="sm"
        icon={<FolderPlus size={13} aria-hidden />}
        className="aria-disabled:opacity-50"
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        aria-haspopup={inProject ? 'menu' : undefined}
        aria-expanded={inProject ? menu !== null : undefined}
        onClick={(event) => {
          if (busy) return;
          if (!inProject) return add('session');
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu(menu ? null : { x: rect.right - 240, y: rect.bottom + 4 });
        }}
        data-access-add-folder
      >
        {busy ? 'Adding…' : 'Add folder…'}
      </Button>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          width={240}
          label="Add folder"
          anchor={button}
          entries={[
            { label: 'For this session…', data: { 'data-access-add-scope': 'session' }, onSelect: () => add('session') },
            { label: 'For this project…', detail: 'Every session in it, also new ones', data: { 'data-access-add-scope': 'project' }, onSelect: () => add('project') },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/** Every permission rule, by what it does. A long group starts with its first few. */
function Rules({ groups }: { groups: readonly RuleGroup[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (groups.length === 0) return <Quiet>None.</Quiet>;
  return groups.map(({ behavior, title, rows }) => {
    const all = open.has(behavior) || rows.length <= RULES_SHOWN;
    return (
      <div key={behavior} role="group" aria-label={title} data-access-rules={behavior}>
        <div className="pt-1 text-meta font-medium text-muted">{title}</div>
        {(all ? rows : rows.slice(0, RULES_SHOWN)).map((row) => (
          <Row key={row.key} icon={USING_ICON[row.kind]} title={row.text} detail={row.detail} tooltip={row.rules} data-access-rule={row.rules} />
        ))}
        {rows.length > RULES_SHOWN && (
          <Button variant="quiet" size="sm" aria-expanded={all} onClick={() => setOpen((was) => new Set(all ? [...was].filter((b) => b !== behavior) : [...was, behavior]))} data-access-rules-more={behavior}>
            {all ? 'Show fewer' : `Show all ${rows.length}`}
          </Button>
        )}
      </div>
    );
  });
}

function LinkRow({ link, otherId, fallback, update }: { link: AgentLinkInfo; otherId: string; fallback: string | null; update(paused: boolean): Promise<unknown> }) {
  const { title } = useLinkedPeer(link, otherId, fallback);
  const way = link.direction === 'both' ? 'They can message each other' : (link.direction === 'out') === (link.sessionId !== otherId) ? 'This session can message it' : 'It can message this session';
  return (
    <Row
      title={title}
      detail={link.paused ? 'Paused: neither can message the other' : way}
      action={<TakeBack key={String(link.paused)} label={link.paused ? 'Resume' : 'Pause'} busyLabel={link.paused ? 'Resuming…' : 'Pausing…'} name={title} run={() => update(!link.paused)} />}
      data-access-link={String(link.id)}
    />
  );
}

interface AccessPanelProps {
  sessionId: string;
  cwd: string | null;
  items: readonly DisplayItem[];
  /** The agent is in a turn, here or in another window. */
  working: boolean;
  permissions: readonly PermissionRequest[];
  agents: readonly AgentRun[];
  commands: readonly CommandRun[];
  /** Who runs the session ("Claude", "Codex"). */
  agent: string;
  /** Its permission mode, while it runs here. */
  mode: PermissionMode | null;
  /** The session runs in this app: its MCP servers have a state. */
  runsHere: boolean;
  /** It runs in a terminal or another app: it has none of Seshboard's tools, and its servers and mode don't show here. */
  elsewhere: boolean;
  /** The companion whose own chat this is. */
  companion: NamedCompanion | null;
  width: number;
  full: boolean;
  onFull(full: boolean): void;
  onWidth(width: number): void;
  onClose(): void;
}

/**
 * What the session's agent uses at this moment, and what it can reach: folders, web sites, tabs you shared, MCP
 * servers, linked sessions, and who on another computer watches its page. What Seshboard can take back has a button.
 */
export function AccessPanel({ sessionId, cwd, items, working, permissions, agents, commands, agent, mode, runsHere, elsewhere, companion, width, full, onFull, onWidth, onClose }: AccessPanelProps) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const home = useHomeFolder();
  const [access, setAccess] = useState<SessionAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [servers, setServers] = useState<McpServerInfo[] | null>(null);
  const [serversError, setServersError] = useState<string | null>(null);
  const { tabs, stopSharing } = useSharedTabs(sessionId);
  const allLinks = useOrchestrators((s) => s.links);
  const links = useMemo(() => linksOf(allLinks, sessionId), [allLinks, sessionId]);
  const watching = useRemote((s) => s.status?.watching);
  const watchers = (watching ?? []).filter((w) => w.sessionId === sessionId);
  const scroller = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const edge = useScrollEdge(scroller);

  // Read again when something changed, and when a turn starts or ends: the settings files have no event of their own.
  useEffect(() => {
    if (!client || !cwd) return;
    let current = true;
    const read = () =>
      void client.call('session.access', { sessionId, cwd }).then(
        (next) => current && (setAccess(next), setError(null)),
        (e: Error) => current && setError(e.message),
      );
    read();
    const off = client.on('session.accessChanged', (event) => (event.sessionId === null || event.sessionId === sessionId) && read());
    return () => {
      current = false;
      off();
    };
  }, [client, sessionId, cwd, working, runsHere, elsewhere]);
  // Only from the running session: asking for a folder's would start Claude Code just to look.
  useEffect(() => {
    if (!client || !cwd || !runsHere) {
      setServers(null);
      setServersError(null);
      return;
    }
    let current = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const read = () =>
      void client.call('session.capabilities', { sessionId, cwd }).then(
        (caps) => {
          if (!current) return;
          setServers(caps.mcp.filter((s) => s.status === 'connected' || s.status === 'pending'));
          setServersError(null);
          if (caps.mcp.some((s) => s.status === 'pending')) again = setTimeout(read, CONNECTING_MS);
        },
        (e: Error) => current && setServersError(e.message),
      );
    read();
    return () => {
      current = false;
      clearTimeout(again);
    };
  }, [client, sessionId, cwd, runsHere, working]);

  const using = useMemo(() => usingNow(items, { working, permissions, agents, commands, cwd }), [items, working, permissions, agents, commands, cwd]);
  const limit = accessLimit({ agent, mode, sandbox: access?.sandbox ?? null, elsewhere });
  const missing = access && notListed({ runsHere, files: access.folders !== null && !access.live });
  const path = (value: string) => tildify(value, home);
  const rules = useMemo(() => access?.rules && ruleGroups(access.rules), [access?.rules]);

  const addFolder = async (scope: FolderScope) => {
    const picked = await window.seshboard?.pickFolder(cwd ?? undefined);
    if (picked && client && cwd) await client.call('session.access.addFolder', { sessionId, cwd, path: picked, scope });
  };

  /** Its row goes with it, before or after the answer, so the focus moves to the panel. */
  const removeFolder = async (path: string, scope: FolderScope) => {
    if (!client || !cwd) return;
    const button = document.activeElement;
    const inside = panel.current?.contains(button);
    await client.call('session.access.removeFolder', { sessionId, cwd, path, scope });
    if (inside && (document.activeElement === button || document.activeElement === document.body)) panel.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role=menu], [role=dialog], [role=alertdialog]')) return;
    event.preventDefault();
    onClose();
  };

  return (
    <aside ref={panel} aria-label="Access" tabIndex={-1} onKeyDown={onKeyDown} className={sidePanelClass(full)} style={full ? undefined : { width }} data-access-panel>
      {!full && <PanelResizeEdge width={width} onWidth={onWidth} label="Access panel width" />}
      <header className="edge-b @container/toolbar flex shrink-0 items-start gap-2 px-3 pt-2.5 pb-2" data-scrolled={!edge.atTop || undefined}>
        <KeyRound size={16} aria-hidden className="mt-0.5 shrink-0 text-accent-ink" />
        <div className="grid min-w-0 flex-1">
          <h2 className="truncate text-ui font-semibold text-text">Access</h2>
          <span className="text-meta text-muted">What {agent} uses now, and what it can reach.</span>
        </div>
        <PanelSize full={full} onChange={onFull} />
        <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label="Close access" onClick={onClose} data-access-close />
      </header>
      <div ref={scroller} className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-3 pt-1 pb-3">
        <Section title="Using now" hook="now">
          {using.length === 0 ? (
            <Quiet>Nothing right now.</Quiet>
          ) : (
            using.map((row) => <Row key={row.key} icon={USING_ICON[row.kind]} title={row.label} detail={[USING_STATE[row.state], row.detail].filter(Boolean).join(' · ') || null} data-access-using={row.state} />)
          )}
        </Section>
        <Notice tone={limit.level === 'caution' ? 'caution' : 'neutral'} role="note" data-access-limit={limit.level}>
          {limit.text}
        </Notice>
        {error && <Notice tone="error">{`Couldn't read what it can reach: ${error}`}</Notice>}
        <Section title="Folders" hook="folders" action={cwd && access?.folders && !companion && !elsewhere && <AddFolder inProject={access.inProject} onAdd={addFolder} />}>
          {cwd ? <Row title={path(cwd)} mono detail="Its own folder" data-access-folder={cwd} /> : <Quiet>The folder for this session is unknown.</Quiet>}
          {companion ? (
            <Row
              title={companion.reach === 'folders' ? 'Its projects and the folders you picked' : REACH_TEXT[companion.reach].label}
              detail="Its reach, in Settings › Companions"
              action={
                <Button size="sm" className="shrink-0" onClick={() => editCompanion(companion.id)} data-access-reach>
                  Change…
                </Button>
              }
            />
          ) : (
            access?.folders?.map((folder) => {
              const { added } = folder;
              return (
                <Row
                  key={folder.path}
                  title={path(folderText(folder))}
                  mono={folder.path !== ANY_FOLDER}
                  detail={folderDetail(folder)}
                  action={
                    added &&
                    client &&
                    cwd && <TakeBack label="Remove" busyLabel="Removing…" name={path(folderText(folder))} scope={added === 'project' ? 'for every session in this project' : undefined} run={() => removeFolder(folder.path, added)} />
                  }
                  data-access-folder={folder.path}
                />
              );
            })
          )}
          {access && access.folders === null && <Quiet>{`${agent} keeps its own list of other folders. Seshboard can't read it.`}</Quiet>}
        </Section>
        <Section title="Sites in the browser" hook="sites">
          {elsewhere ? <Quiet>It runs outside Seshboard, so it doesn't have this browser.</Quiet> : access && !access.browser && <Quiet>The browser is off for agents.</Quiet>}
          {access?.browser && !elsewhere && <Row title="Pages on this computer" detail={access.sites.some((s) => s.site === ANY_SITE && s.kind === 'site') ? 'Always' : 'Always. Any other site asks you first.'} />}
          {access?.browser &&
            !elsewhere &&
            siteRows(access.sites).map((row) => (
              <Row
                key={`${row.from}:${row.site}`}
                title={siteText(row.site)}
                detail={siteDetail(row)}
                action={
                  client && (
                    <TakeBack label="Take back" busyLabel="Taking back…" name={siteText(row.site)} scope={row.from === 'project' ? 'for every session in this project' : undefined} run={() => Promise.all(row.entries.map((site) => client.call('session.access.removeSite', { sessionId, site })))} />
                  )
                }
                data-access-site={row.site}
              />
            ))}
        </Section>
        {tabs.length > 0 && (
          <Section title="Tabs you shared" hook="tabs" action={<TakeBack label={tabs.length === 1 ? 'Stop sharing' : 'Stop sharing all'} busyLabel="Stopping…" name="tabs you shared" run={stopSharing} />}>
            {tabs.map((tab, i) => (
              <Row key={`${tab.origin}:${i}`} title={siteText(tab.origin)} detail={tab.mode === 'control' ? 'Full control' : 'Read only'} />
            ))}
          </Section>
        )}
        <Section
          title="MCP servers"
          hook="servers"
          action={
            <Button size="sm" disabled={!cwd} onClick={() => useOverlay.getState().show('tools')} data-access-tools>
              Tools…
            </Button>
          }
        >
          {!runsHere ? (
            <Quiet>{elsewhere ? "It runs outside Seshboard, so its servers don't show here." : 'They start with the session.'}</Quiet>
          ) : serversError ? (
            <Notice tone="error">{`Couldn't read its MCP servers: ${serversError}`}</Notice>
          ) : servers === null ? (
            <Quiet>Reading…</Quiet>
          ) : servers.length === 0 ? (
            <Quiet>None connected.</Quiet>
          ) : (
            servers.map((server) => <Row key={server.name} title={server.name} detail={server.status === 'pending' ? 'Connecting…' : `${server.tools.length} ${server.tools.length === 1 ? 'tool' : 'tools'}`} data-access-server={server.name} />)
          )}
        </Section>
        {access && (
          <Section title="Permission rules" count={rules?.reduce((sum, group) => sum + group.rows.length, 0) || null} hook="rules">
            {rules ? <Rules groups={rules} /> : <Quiet>{`${agent} keeps its own rules. Seshboard can't read them.`}</Quiet>}
          </Section>
        )}
        {links.length > 0 && (
          <Section title="Linked sessions" hook="links">
            {links.map(({ link, otherId, otherTitle }) => (
              <LinkRow key={link.id} link={link} otherId={otherId} fallback={otherTitle} update={(paused) => client?.call('agentLinks.update', { id: link.id, paused }) ?? Promise.reject(new Error('Not connected'))} />
            ))}
          </Section>
        )}
        {watchers.length > 0 && (
          <Section title="Other computers" hook="watchers">
            {watchers.map((w, i) => (
              <Row key={`${w.name}:${i}`} title={w.name} detail={w.control ? "Uses the agent's page now" : "Sees the agent's page now"} />
            ))}
          </Section>
        )}
        {missing && (
          <p className="text-meta text-muted" data-access-not-listed>
            {missing}
          </p>
        )}
      </div>
    </aside>
  );
}
