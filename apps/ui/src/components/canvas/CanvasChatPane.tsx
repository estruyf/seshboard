import { PanelRightClose } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { canvasSessionKey, isActiveHost, type MyCanvas, type NamedCompanion, type PermissionMode } from '@seshboard/protocol/client';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { ensureCompanionSession, useCompanions } from '../../state/companionsStore.ts';
import { paneCompanion, paneCompanionId } from './canvasCompanions.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { effectiveModel, modelChoices, modelLabel } from '../../lib/autoModel.ts';
import { nextMode } from '../../lib/modes.ts';
import { NO_PICKS, useProviderStart } from '../newSession/useProviderStart.ts';
import { newDraftKey } from '../../state/drafts.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { passFocusGate } from '../../state/focusGate.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePopouts } from '../../state/popoutsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { trustRepository } from '../../state/repoTrust.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useCanvasView } from '../../state/canvasViewStore.ts';
import { BlockedError } from '../blocked/BlockedFix.tsx';
import { Composer } from '../composer/Composer.tsx';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { AutoWand, ComposerChipRow } from '../composer/ComposerChips.tsx';
import { globalChoices, INITIAL_CHOICES, LAST_MODE_KEY, layeredDefaults, newSessionChoices, readLastMode, type Choices } from '../newSession/choices.ts';
import { shouldPrewarm, startNewSession } from '../newSession/startSession.ts';
import { TranscriptView } from '../transcript/TranscriptView.tsx';
import { Button } from '../ui/Button.tsx';
import { Select } from '../ui/Select.tsx';
import { canvasChangeLine, canvasFirstMessage, canvasLine, CHAT_PANE_MIN_WIDTH, CHAT_PANE_MAX_SHARE, chatWidthForKey, NEW_CHAT, withCanvasSession } from './canvasView.ts';
import { useCanvasChat } from './useCanvasChat.ts';
import { prBranch } from '../github/githubStart.ts';
import { PANEL_EDGE } from '../transcript/PanelSize.tsx';

/**
 * The New session message box for a canvas's project (#384): no session until you send, the agent and options from
 * the canvas's settings over the project's defaults, and a first message that says which canvas is open.
 */
function CanvasStartBox({ canvas, project, waiting, onStarted }: { canvas: MyCanvas; project: string; /** The first message of a session that started elsewhere in the pane, or before you left it, and isn't listed yet. */ waiting?: { text: string; attachments: readonly unknown[] }; onStarted(sessionId: string): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const info = useProjects((s) => s.projects.get(project));
  const profiles = useProfiles((s) => s.profiles);
  const defaultProfile = useProfiles((s) => s.defaultId);
  const models = useHosts((s) => s.models);
  const prefs = usePreferences((s) => s.prefs);
  const session = canvas.settings.session;
  const wanted = session.profileId && profiles.some((p) => p.id === session.profileId) ? session.profileId : null;
  const projectProfile = info?.profileId && profiles.some((p) => p.id === info.profileId) ? info.profileId : null;
  const [profileOverride, setProfileOverride] = useState<string | null>(null);
  const profileId = profileOverride ?? wanted ?? projectProfile ?? defaultProfile;
  const profile = profiles.find((p) => p.id === profileId);
  const [lastMode, setLastMode] = useState<PermissionMode>(INITIAL_CHOICES.permissionMode);
  useEffect(() => {
    if (!client) return;
    void client.call('appState.get', { key: LAST_MODE_KEY }).then(({ value }) => setLastMode(readLastMode(value)), () => {});
  }, [client]);
  // The canvas's settings over the project's and the profile's defaults, over Settings'.
  const defaults = useMemo(() => layeredDefaults(info?.added ? info.defaults : null, profile?.defaults), [info, profile]);
  const base = useMemo((): Choices => {
    const choices = newSessionChoices(defaults, prefs.newSessionMode, lastMode, globalChoices(prefs));
    return {
      ...choices,
      ...(session.model ? { model: session.model } : {}),
      ...(session.effort ? { effort: session.effort } : {}),
      ...(session.permissionMode ? { permissionMode: session.permissionMode } : {}),
      ...(session.workspace ? { workspace: session.workspace } : {}),
    };
  }, [defaults, prefs, lastMode, session]);
  const [changes, setChanges] = useState<Partial<Choices>>({});
  const d = { ...base, ...changes };
  const update = (patch: Partial<Choices>) => setChanges((c) => ({ ...c, ...patch }));
  // Another provider's profile has its own models, efforts and modes, picked apart from Claude Code's.
  const provider = useProviderStart({ profileId, defaults: { model: session.model ?? defaults?.model ?? null, effort: session.effort ?? defaults?.effort ?? null }, mode: d.permissionMode });
  // What was picked belongs to one profile, however it changes (the chip, Configure, the project's default).
  useEffect(() => provider.setPicks(NO_PICKS), [profileId]);
  const [git, setGit] = useState<{ current: string | null; checkedOutElsewhere?: string[] } | null>(null);
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    client.call('git.branches', { cwd: project }).then((r) => !cancelled && setGit(r), () => !cancelled && setGit(null));
    return () => {
      cancelled = true;
    };
  }, [client, project]);
  // A pull request in the box (Start review from a canvas): its own branch, in a new worktree unless you change it.
  const pr = useDrafts((s) => s.drafts[newDraftKey(project)]?.context?.find((item) => item.kind === 'github' && item.type === 'pr'));
  const workspace = changes.workspace ?? (pr && git ? 'worktree' : d.workspace);
  const worktree = workspace === 'worktree' && git !== null;
  const [error, setError] = useState<string | null>(null);
  // A session in the canvas's own folder changes the canvas (Change this canvas), not the project.
  const changing = project === canvas.dir;
  // Warm Claude Code up for the folder while the prompt is written, as New session does.
  const claude = !profile || profile.provider === 'claude';
  useEffect(() => {
    if (client && claude && shouldPrewarm({ workspace, branch: '' })) void client.call('session.prewarm', { cwd: project, profileId, effort: d.effort || null });
  }, [client, claude, workspace, project, profileId, d.effort]);
  /**
   * The message on its way: starting Claude Code takes a few seconds, so the box shows it at once. It stays after the
   * start, until the pane shows the new session (which unmounts this box), and goes when the start fails.
   */
  const [starting, setStarting] = useState<{ text: string; images: number; started?: boolean } | null>(null);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (starting ? !starting.started : !waiting) return;
    // Started, but the session never listed (archived at once, or its worktree takes minutes): the box comes back rather than waiting for good.
    const timer = setTimeout(() => (setStarting(null), setWaited(true)), 30_000);
    return () => clearTimeout(timer);
  }, [starting, waiting]);

  const pending = starting ?? (waiting && !waited ? { text: waiting.text, images: waiting.attachments.length } : null);

  const start = async (text: string, attachments: Parameters<typeof startNewSession>[0]['attachments'] = [], typed?: string): Promise<void | false> => {
    if (!client) return false;
    setError(null);
    setStarting({ text: typed?.trim() ? typed : text, images: attachments.length });
    const outcome = await startWith(text, attachments);
    if (outcome !== false) setWaited(false);
    setStarting((current) => (outcome === false ? null : current && { ...current, started: true }));
    return outcome;
  };
  const startWith = async (text: string, attachments: Parameters<typeof startNewSession>[0]['attachments']): Promise<void | false> => {
    if (!client) return false;
    const prompt = changing ? canvasFirstMessage(canvasChangeLine(canvas.name, canvas.id), '', text) : canvasFirstMessage(canvasLine(canvas.name, canvas.id, project), session.instructions, text);
    let github: Parameters<typeof startNewSession>[0]['github'];
    if (pr?.kind === 'github' && worktree) {
      const found = await client.call('github.pr', { root: project, ref: pr.url }).catch(() => null);
      if (found?.pr) github = { origin: { type: 'pr', repo: pr.repo, number: pr.number, readOnly: false }, worktreeFrom: { branch: prBranch(found.pr), pullRequest: found.pr.number, fork: found.pr.isCrossRepository } };
    }
    try {
      const outcome = await startNewSession(
        {
          cwd: project,
          prompt,
          attachments,
          choices: { ...d, branch: '' },
          worktree,
          currentBranch: git?.current ?? null,
          checkedOutElsewhere: git?.checkedOutElsewhere,
          profileId,
          autoEnabled: prefs.autoModel.enabled,
          ...(github ? { github } : {}),
          provider: provider.start,
        },
        {
          createSession: (params) => client.call('session.create', params),
          gate: passFocusGate,
          trust: (needed) => trustRepository(client, needed),
          addProject: async () => {},
          keep: useDrafts.getState().keepFirstPrompt,
          // It stays beside the canvas: the pane shows it.
          open: onStarted,
        },
      );
      if (outcome.kind === 'stopped') return false;
    } catch (e) {
      setError(`Couldn't start the session: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-2 p-3" data-canvas-start-box>
      <p className={`text-meta text-muted ${pending ? 'hidden' : ''}`} data-canvas-start-note={changing ? 'change' : 'use'}>{changing ? `A new session in the folder of ${canvas.name}, to change it. Nothing starts until you send.` : `A new session in ${info?.name ?? project}, with ${canvas.name} open. Nothing starts until you send.`}</p>
      {error && (
        <p role="alert" className="text-meta text-error">
          {error}
        </p>
      )}
      {pending && (
        <div className="flex min-h-0 flex-col gap-2" data-canvas-start-pending>
          <div className="flex justify-end">
            <div className="max-h-60 max-w-[80%] min-w-0 overflow-y-auto rounded-xl border border-border bg-card px-3.5 py-2.5 text-ui whitespace-pre-wrap break-words">
              {pending.text}
              {pending.images > 0 && <p className="mt-1 text-meta text-muted">{pending.images === 1 ? '1 image' : `${pending.images} images`}</p>}
            </div>
          </div>
          <p className="flex items-center gap-2 text-meta text-muted" role="status">
            <span className="size-3 shrink-0 rounded-full border-[1.5px] border-accent-ink/25 border-t-accent-ink motion-safe:animate-spin" aria-hidden />
            Starting the session…
          </p>
        </div>
      )}
      {/* Only its login is missing: Sign in, as in New session. The box opens once it is done. */}
      {provider.signInTo && <BlockedError reason={provider.signInTo} />}
      {/* Kept mounted while it starts, so the box still empties (or keeps the text after a failure) as it would. */}
      <div className={pending ? 'hidden' : 'contents'}>
        <Composer
          draftKey={newDraftKey(project)}
          cwd={project}
          commands={[]}
          placeholder={changing ? `What should change in ${canvas.name}?` : `What should the session do with ${canvas.name}?`}
          submitLabel="Start"
          disabledReason={!client ? 'Connecting to the engine…' : provider.blocked}
          onCycleMode={() => (provider.runWith ? provider.cycleMode() : update({ permissionMode: nextMode(d.permissionMode) }))}
          controls={
            <ComposerChipRow
              names={{ profile: 'canvas-profile', model: 'canvas-model', effort: 'canvas-effort', mode: 'canvas-mode' }}
              profile={{ value: profileId, onChange: (id) => setProfileOverride(id) }}
              model={{ value: effectiveModel(d.model, prefs.autoModel.enabled), label: modelLabel(models, effectiveModel(d.model, prefs.autoModel.enabled)), onChange: (model) => update({ model }), choices: modelChoices(models, prefs.autoModel, <AutoWand />) }}
              effort={{ value: d.effort, onChange: (effort) => update({ effort }) }}
              mode={{ value: d.permissionMode, onChange: (permissionMode) => update({ permissionMode }) }}
              {...provider.chips()}
            />
          }
          above={
            git ? (
              <Select<'current' | 'worktree'>
                label="Where it works"
                value={workspace}
                onChange={(workspace) => update({ workspace })}
                options={[
                  { value: 'current', label: 'This folder' },
                  { value: 'worktree', label: 'New worktree' },
                ]}
                menuWidth={160}
                className="h-6 px-1.5 text-meta text-muted outline-none"
                dataAttrs={{ 'data-canvas-start-workspace': true }}
              />
            ) : null
          }
          onSubmit={(text, attachments, _requested, parts) => start(text, attachments, parts?.typed)}
        />
      </div>
    </div>
  );
}

/** A session in the pane. One in a window of its own is open there only, so the pane says so until that window closes. */
function PaneSession({ sessionId, onRestarted }: { sessionId: string; onRestarted?: (sessionId: string) => void }) {
  const ownWindow = usePopouts((s) => s.ids.has(sessionId));
  if (!ownWindow) return <TranscriptView key={sessionId} sessionId={sessionId} embedded onRestarted={onRestarted} />;
  return (
    <div className="m-auto grid justify-items-center gap-3 p-6 text-center text-ui text-muted" data-canvas-chat-own-window>
      <p>This session is open in its own window.</p>
      <Button size="md" onClick={() => window.seshboard?.showSession(sessionId)}>
        Show window
      </Button>
    </div>
  );
}

/** A companion's chat in the pane: its session, or a button that starts it when it has none yet. */
function CompanionChat({ companion }: { companion: NamedCompanion }) {
  const starting = useCompanions((s) => s.starting.has(companion.id));
  if (companion.sessionId) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-canvas-chat-session-id={companion.sessionId} data-canvas-chat-companion={companion.name}>
        <PaneSession sessionId={companion.sessionId} />
      </div>
    );
  }
  return (
    <div className="m-auto grid justify-items-center gap-3 p-6 text-center text-ui text-muted" data-canvas-chat-companion={companion.name}>
      <p>{`${companion.name} has no chat yet.`}</p>
      <Button size="md" onClick={() => void ensureCompanionSession(companion.id)} disabled={starting} aria-busy={starting || undefined} data-canvas-chat-companion-start>
        {starting ? 'Starting…' : `Start ${companion.name}`}
      </Button>
    </div>
  );
}

/**
 * The pane beside one of your canvases across the main area (#384): the New session message box for its project, then
 * the session it started. Its header picks one of the sessions this canvas started for the project, or a new one. With
 * companions in its settings.json, the picker offers their chats too, and `project` is then `paneCompanion(id)`.
 */
export function CanvasChatPane({ canvas, project, choices, companions = [], onProject, onHide }: { canvas: MyCanvas; project: string; /** A project picker for the pane (a canvas with no project). */ choices?: ReadonlyArray<{ root: string; name: string }>; /** Its companions here, whose chats the picker offers. */ companions?: readonly NamedCompanion[]; onProject?(root: string): void; onHide(): void }) {
  const companion = companions.find((c) => c.id === paneCompanionId(project)) ?? null;
  const update = usePreferences((s) => s.update);
  const projects = useProjects((s) => s.projects);
  const key = canvasSessionKey(canvas.id, project);
  const { listed, shown } = useCanvasChat(key);
  const picked = useCanvasView((s) => s.chat.get(key));
  // Only while it runs: when the engine restarted meanwhile, the box comes back.
  const runs = useHosts((s) => picked !== undefined && isActiveHost(s.hosts.get(picked)));
  const waiting = useDrafts((s) => (picked && runs ? s.firstPrompts[picked]?.draft : undefined));
  const setPicked = (session: string) => useCanvasView.getState().setChat(key, session);
  /** `instead`: the session it takes the place of, which never started and has nothing unsent. */
  const remember = (sessionId: string, instead?: string) => {
    const now = usePreferences.getState().prefs.canvasSessions;
    update({ canvasSessions: { ...now, [key]: withCanvasSession(now[key]?.filter((id) => id !== instead), sessionId) } });
    setPicked(sessionId);
  };
  const width = useCanvasView((s) => s.chatWidth);
  /** Drags the pane's left edge: wider to the left. Kept once you let go. */
  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    const startX = event.clientX;
    // From the width on screen: the stored one can be wider than the window lets the pane be.
    const startWidth = Math.min(width, event.currentTarget.parentElement?.getBoundingClientRect().width ?? width);
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const widthAt = (e: globalThis.PointerEvent) => startWidth + (startX - e.clientX);
    const move = (e: globalThis.PointerEvent) => useCanvasView.getState().setChatWidth(widthAt(e));
    const up = (e: globalThis.PointerEvent) => {
      useCanvasView.getState().setChatWidth(widthAt(e), true);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };
  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = chatWidthForKey(event.key, width, window.innerWidth);
    if (next === null) return;
    event.preventDefault();
    useCanvasView.getState().setChatWidth(next, true);
  };
  return (
    <aside aria-label={`Sessions with ${canvas.name}`} className={`relative flex min-h-0 shrink-0 flex-col bg-sidebar ${PANEL_EDGE}`} style={{ width }} data-canvas-chat-pane={canvas.id}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Message box width"
        aria-valuenow={width}
        aria-valuemin={CHAT_PANE_MIN_WIDTH}
        aria-valuemax={Math.round(window.innerWidth * CHAT_PANE_MAX_SHARE)}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeByKey}
        className="absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize hover:bg-link/40 focus-visible:bg-link/40"
        data-tooltip="Drag (or use ← →) to resize"
        data-canvas-chat-resize
      />
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        {choices && onProject && (
          <Select<string>
            label={companions.length ? 'Project or companion' : 'Project for its sessions'}
            value={project}
            onChange={onProject}
            options={[
              ...(companion || choices.some((c) => c.root === project) ? choices : [...choices, { root: project, name: project }]).map((c) => ({ value: c.root, label: c.name, icon: <ProjectIcon project={projects.get(c.root)} root={c.root} name={c.name} /> })),
              ...companions.map((c) => ({ value: paneCompanion(c.id), label: c.name, hint: 'Companion', icon: <CompanionAvatar companion={c} state="default" size={16} labelled={false} /> })),
            ]}
            menuWidth={240}
            search="Find a project"
            className="field h-7 max-w-36 shrink-0 px-2.5 text-ui outline-none"
            dataAttrs={{ 'data-canvas-chat-project': true }}
          />
        )}
        {companion ? (
          <span className="min-w-0 flex-1 truncate text-ui text-muted" data-canvas-chat-companion-title>{`Chat with ${companion.name}`}</span>
        ) : (
        <Select<string>
          label="Session"
          value={shown}
          onChange={setPicked}
          options={[...listed.map((s) => ({ value: s.id, label: s.title })), { value: NEW_CHAT, label: 'New session' }]}
          menuWidth={300}
          className="field h-7 min-w-0 flex-1 px-2.5 text-ui outline-none"
          dataAttrs={{ 'data-canvas-chat-session': true }}
        />
        )}
        <Button variant="quiet" size="sm" iconOnly icon={<PanelRightClose size={14} aria-hidden />} aria-label="Hide the message box" data-tooltip="Hide the message box" onClick={onHide} data-canvas-chat-hide />
      </header>
      {companion ? (
        <CompanionChat companion={companion} />
      ) : shown === NEW_CHAT ? (
        <CanvasStartBox key={`${canvas.id}\n${project}`} canvas={canvas} project={project} waiting={waiting} onStarted={remember} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" data-canvas-chat-session-id={shown}>
          <PaneSession sessionId={shown} onRestarted={(id) => remember(id, useDrafts.getState().drafts[shown] ? undefined : shown)} />
        </div>
      )}
    </aside>
  );
}
