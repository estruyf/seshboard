import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AtSign, BookOpen, ChevronDown, ChevronRight, GitPullRequest, Globe, Plus, Slash, SquareStack, X } from 'lucide-react';
import { BUILTIN_TEXT, isGithub, isSender, levelGroups, matchSources, needsAttention, reposLine, sourcesLine, SOURCE_LEVELS, toolsOn, type NamedCompanion, type SourceLevel, type SourceOption, type SourceRepos, type SourceTool, type SourceView } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { shortAge } from '../../lib/format.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { SuggestionList, useSuggestions } from './SuggestionList.tsx';
import { SourceReposField } from './SourceReposField.tsx';
import { Row } from './CompanionSettingsRow.tsx';

/** How many lines the compact card shows before "▸ n more". */
const COMPACT = 5;
const LEVELS = SOURCE_LEVELS.map((value) => ({ value, label: value === 'read' ? 'Read' : value === 'draft' ? 'Draft' : 'Act', data: { 'data-companion-source-level-choice': value } }));
const LEVEL_WORD: Record<SourceLevel, string> = { read: 'Read', draft: 'Draft', act: 'Act' };
const CONNECTORS_URL = 'https://claude.ai/settings/connectors';
/** A skill's name as typed: `/name`, or `/plugin:name`. */
const SKILL_TYPED = /^\/[\w.-]+(?::[\w.-]+)*$/;

/** The icon of a source by its kind (and a built-in's own). */
function SourceIcon({ source }: { source: Pick<SourceView, 'kind' | 'ref'> }) {
  const props = { size: 14, className: 'shrink-0 text-muted', 'aria-hidden': true } as const;
  if (source.kind === 'skill') return <Slash {...props} />;
  if (source.kind === 'mcp') return <AtSign {...props} />;
  if (source.ref === 'github') return <GitPullRequest {...props} />;
  if (source.ref === 'web') return <Globe {...props} />;
  if (source.ref === 'worklog') return <BookOpen {...props} />;
  return <SquareStack {...props} />;
}

/** The status dot's colour: works, needs you, or not checked. */
const dotClass = (state: SourceView['status']['state']) => (state === 'ok' ? 'bg-ok' : needsAttention({ state }) ? 'bg-warn' : 'bg-faint');

/** "checked 2m ago". */
const checkedLine = (at: number | null) => {
  if (at === null) return 'not checked yet';
  const age = shortAge(at);
  return age === 'now' ? 'checked just now' : /^\d+[mhd]$/.test(age) ? `checked ${age} ago` : `checked on ${age}`;
};

/** The calls a source's controls make, each saying when it failed. */
function useSourceCalls(companion: NamedCompanion) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const fail = (what: string) => (e: Error) => toast(`Could not ${what}: ${e.message}`);
  return {
    client,
    update: (sourceId: string, patch: { on?: boolean; level?: SourceLevel; notes?: string; tools?: Record<string, boolean>; repos?: SourceRepos }) => void client?.call('companions.updateSource', { id: companion.id, sourceId, ...patch }).catch(fail('change the source')),
    remove: (sourceId: string) => void client?.call('companions.removeSource', { id: companion.id, sourceId }).catch(fail('remove the source')),
    test: async (sourceId: string) => {
      if (!client) return;
      await client.call('companions.testSource', { id: companion.id, sourceId }).catch(fail('test the source'));
    },
  };
}

/**
 * Sources, in Where it works (#424, boards 11 and 20): "7 sources · 2 need attention" and + Add source, then one line
 * per source (the first five, then the rest grouped by kind), with a problem inline and the details on a click.
 */
export function SourcesRow({ companion }: { companion: NamedCompanion }) {
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [setup, setSetup] = useState<SourceView | null>(null);
  const sources = companion.sources;
  const attention = sources.filter((s) => needsAttention(s.status)).length;
  const shown = all ? sources : sources.slice(0, COMPACT);
  const groups: Array<[string, SourceView[]]> = all
    ? [
        ['Skills', shown.filter((s) => s.kind === 'skill')],
        ['MCP servers and connectors', shown.filter((s) => s.kind === 'mcp')],
        ['Built in', shown.filter((s) => s.kind === 'builtin')],
      ]
    : [['', shown]];
  return (
    <Row label="Sources" help="Only these can be used in its duties and events. Reading a source sends what it reads to the model." hook="sources">
      <div className="flex flex-col gap-1 rounded-xl bg-text/5 p-2" data-companion-sources={sources.length} data-companion-sources-attention={attention}>
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-ui font-medium text-text" data-companion-sources-line>
            {sources.length ? sourcesLine(sources.length, attention) : 'No sources yet'}
          </span>
          <Button variant="quiet" size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => setAdding(true)} data-companion-source-add>
            Add source
          </Button>
        </div>
        {groups.map(([title, list]) =>
          list.length ? (
            <div key={title || 'all'} className="flex flex-col">
              {title && <p className="px-1.5 pt-1.5 pb-0.5 text-meta font-semibold text-muted">{title}</p>}
              <ul role="list" className="flex flex-col">
                {list.map((s) => (
                  <li key={s.id}>
                    <SourceLine companion={companion} source={s} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} onSetup={() => setSetup(s)} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null,
        )}
        {sources.length > COMPACT && (
          <Button variant="quiet" size="sm" icon={all ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />} aria-expanded={all} onClick={() => setAll(!all)} className="self-start" data-companion-sources-more={sources.length - COMPACT}>
            {all ? 'Fewer' : `${sources.length - COMPACT} more`}
          </Button>
        )}
      </div>
      {adding && <AddSourceDialog companion={companion} onClose={() => setAdding(false)} />}
      {setup && <KeySetupDialog companion={companion} source={setup} onClose={() => setSetup(null)} />}
    </Row>
  );
}

/** One source's line: icon, name in mono, kind, status, level and switch; a problem with its fix; the details when open. */
function SourceLine({ companion, source, open, onToggle, onSetup }: { companion: NamedCompanion; source: SourceView; open: boolean; onToggle(): void; onSetup(): void }) {
  const calls = useSourceCalls(companion);
  const problem = source.status.state === 'key-missing' ? { text: 'Key missing', fix: 'Set up', act: onSetup } : source.status.state === 'signed-out' ? { text: 'Signed out', fix: source.kind === 'mcp' ? 'Connect' : null, act: null } : null;
  return (
    <div className={`flex flex-col rounded-lg ${open ? 'bg-bg/60' : ''}`} data-companion-source={source.ref} data-companion-source-state={source.status.state}>
      <div className="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-border/45">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left" data-companion-source-open>
          <SourceIcon source={source} />
          <span className={`min-w-0 truncate font-mono text-ui ${source.on ? 'text-text' : 'text-muted'}`}>{source.name}</span>
          <span className="shrink-0 text-meta text-faint">{source.kindWord}</span>
          {isGithub(source) && (
            <span className="min-w-0 truncate text-meta text-muted" data-tooltip={source.repos?.reach === 'named' && source.repos.names.length ? reposLine(source.repos) : undefined} data-companion-source-repos={source.repos?.reach ?? 'projects'}>
              {reposLine(source.repos)}
            </span>
          )}
          <span className="flex shrink-0 items-center gap-1 text-meta text-muted" data-companion-source-status>
            <span aria-hidden className={`size-1.5 rounded-full ${dotClass(source.status.state)}`} />
            {source.status.word}
          </span>
        </button>
        {problem && (
          <span className="flex shrink-0 items-center gap-1 text-meta text-warn" data-companion-source-problem>
            {problem.fix &&
              (problem.act ? (
                <Button variant="quiet" size="sm" onClick={problem.act} data-companion-source-setup>
                  {problem.fix}
                </Button>
              ) : (
                <a href={CONNECTORS_URL} target="_blank" rel="noreferrer" className="rounded px-1.5 py-0.5 text-link hover:underline" data-companion-source-connect>
                  {problem.fix}
                </a>
              ))}
          </span>
        )}
        <span className="shrink-0 text-meta text-muted">{LEVEL_WORD[source.level]}</span>
        <Switch checked={source.on} label={`Use ${source.name}`} onChange={(on) => calls.update(source.id, { on })} dataAttrs={{ 'data-companion-source-switch': source.on ? 'on' : 'off' }} />
      </div>
      {open && <SourceDetails companion={companion} source={source} />}
    </div>
  );
}

/** A source's details (board 20): its test, It may, Notes, its tools, Used by, and Remove. */
function SourceDetails({ companion, source }: { companion: NamedCompanion; source: SourceView }) {
  const calls = useSourceCalls(companion);
  const id = useId();
  const [notes, setNotes] = useState(source.notes);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  useEffect(() => setNotes(source.notes), [source.notes]);
  const test = async () => {
    setTesting(true);
    await calls.test(source.id);
    setTesting(false);
  };
  return (
    <div className="flex flex-col gap-3 px-2 pt-1 pb-3" data-companion-source-details={source.ref}>
      <p className="flex flex-wrap items-center gap-x-2 text-meta text-muted" data-companion-source-test>
        <span>
          {[source.status.word, source.status.detail, checkedLine(source.status.checkedAt)].filter(Boolean).join(' · ')}
        </span>
        <Button variant="quiet" size="sm" disabled={testing} aria-busy={testing || undefined} onClick={() => void test()} data-companion-source-retest>
          {testing ? 'Testing…' : 'Test again'}
        </Button>
      </p>
      <LevelField source={source} onChange={(level) => calls.update(source.id, { level })} />
      {isGithub(source) && <SourceReposField name={companion.name} value={source.repos} onChange={(repos) => calls.update(source.id, { repos })} />}
      {source.kind === 'mcp' && source.serverTools.length > 0 && <ToolGroups tools={source.serverTools} level={source.level} overrides={source.tools ?? {}} onChange={(tools) => calls.update(source.id, { tools })} />}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-notes`} className="text-ui text-text">
          Notes for {companion.name}
        </label>
        <textarea id={`${id}-notes`} value={notes} rows={2} maxLength={2000} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== source.notes && calls.update(source.id, { notes })} placeholder="Ids, the default project, conventions." className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`} data-companion-source-notes />
        <p className="text-meta text-muted">Used in every duty with this source.</p>
      </div>
      {source.usedBy.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-meta text-muted" data-companion-source-used-by>
          Used by
          {source.usedBy.map((d) => (
            <span key={d.id} className="rounded-full bg-text/8 px-2 py-0.5 text-text">
              {d.name}
            </span>
          ))}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button variant="danger" size="sm" onClick={() => setRemoving(true)} data-companion-source-remove>
          Remove
        </Button>
      </div>
      {removing && (
        <ConfirmDialog
          title={`Remove ${source.name}?`}
          body={source.usedBy.length ? `Removing it pauses the ${source.usedBy.length === 1 ? 'duty' : `${source.usedBy.length} duties`} that use${source.usedBy.length === 1 ? 's' : ''} it.` : `${companion.name} can no longer read or use it.`}
          confirmLabel="Remove"
          danger
          data={{ 'data-companion-source-remove-confirm': true }}
          onConfirm={async () => calls.remove(source.id)}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  );
}

/** It may: Read, Draft or Act, with what Draft means for a sender. */
function LevelField({ source, onChange }: { source: Pick<SourceView, 'level' | 'kind' | 'ref'> & { sender?: boolean }; onChange(level: SourceLevel): void }) {
  const sender = source.sender ?? isSender(source);
  return (
    <div className="flex flex-col gap-1" data-companion-source-level={source.level}>
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-ui text-text">It may</span>
        <SegmentedControl<SourceLevel> mode="radio" size="sm" label="It may" segments={LEVELS} value={source.level} onChange={onChange} />
      </span>
      <p className="text-meta text-muted">
        {source.level === 'read' ? 'Read only.' : source.level === 'draft' ? (sender ? 'Read and draft. Sending to others is always a draft.' : 'Read and draft.') : sender ? 'Read, draft and act. Sending to others is always a draft.' : 'Read, draft and act, within its rules.'}
      </p>
    </div>
  );
}

/** An MCP server's tools in Read, Draft and Act: the level turns groups on, and each tool can be kept off. */
function ToolGroups({ tools, level, overrides, onChange }: { tools: readonly SourceTool[]; level: SourceLevel; overrides: Readonly<Record<string, boolean>>; onChange(next: Record<string, boolean>): void }) {
  const on = new Set(toolsOn(tools, level, overrides).map((t) => t.name));
  const groups = levelGroups(level);
  return (
    <div className="grid grid-cols-3 gap-2 @max-[560px]:grid-cols-1" data-companion-source-tools>
      {SOURCE_LEVELS.map((group) => (
        <div key={group} className={`flex flex-col gap-1 rounded-lg bg-text/5 p-2 ${groups.includes(group) ? '' : 'opacity-50'}`}>
          <span className="text-meta font-semibold text-muted">{LEVEL_WORD[group]}</span>
          {tools
            .filter((t) => t.group === group)
            .map((t) => (
              <Checkbox key={t.name} checked={on.has(t.name)} disabled={!groups.includes(group)} onChange={(checked) => onChange({ ...overrides, [t.name]: checked })} dataAttrs={{ 'data-companion-source-tool': t.name }}>
                <span className="font-mono text-meta">{t.name}</span>
              </Checkbox>
            ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Add a source (board 19): `/` lists installed skills, `@` MCP servers and connectors, and the built-ins are chips
 * under the field. Once one is picked: its status from a quick test, It may, Notes, what a skill comes with, and an MCP
 * server's tools by group. `onAdded` gets the new source's id (a duty's + add puts it on the duty).
 */
export function AddSourceDialog({ companion, onClose, onAdded, initial = '' }: { companion: NamedCompanion; onClose(): void; onAdded?(sourceId: string, name: string): void; initial?: string }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [options, setOptions] = useState<SourceOption[] | null>(null);
  const [typed, setTyped] = useState(initial);
  const [picked, setPicked] = useState<SourceOption | null>(null);
  const [level, setLevel] = useState<SourceLevel>('read');
  const [notes, setNotes] = useState('');
  const [tools, setTools] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!client) return;
    let live = true;
    client
      .call('companions.sourceOptions', { id: companion.id, refresh: false })
      .then(({ options: list }) => live && setOptions(list))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, companion.id]);
  const suggestions = useMemo(() => (options && !picked ? matchSources(options, typed) : []), [options, typed, picked]);
  const builtins = (options ?? []).filter((o) => o.kind === 'builtin');
  const list = useSuggestions(suggestions, typed, (o) => pick(o));
  const added = new Set(companion.sources.map((s) => `${s.kind}\n${s.ref}`));
  const pick = (option: SourceOption) => {
    setPicked(option);
    setTyped(option.name);
    setError(null);
  };
  // A skill name that matches nothing installed here: it can still be added, as Not found, and is tested again later.
  const unknownSkill = !picked && options !== null && SKILL_TYPED.test(typed.trim()) && suggestions.length === 0 ? typed.trim() : null;
  const [reloading, setReloading] = useState(false);
  const reload = async () => {
    if (!client || reloading) return;
    setReloading(true);
    setError(null);
    try {
      const { options: list } = await client.call('companions.sourceOptions', { id: companion.id, refresh: true });
      setOptions(list);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReloading(false);
    }
  };
  const add = async () => {
    if (!client || (!picked && !unknownSkill) || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!picked && unknownSkill) {
        const { sourceId } = await client.call('companions.addSource', { id: companion.id, kind: 'skill', ref: unknownSkill.slice(1), level: 'read', notes: '', anyway: true });
        toast(`Added ${unknownSkill}, not found yet`);
        onAdded?.(sourceId, unknownSkill);
        onClose();
        return;
      }
      if (!picked) return;
      const { sourceId } = await client.call('companions.addSource', { id: companion.id, kind: picked.kind, ref: picked.ref, level, notes, ...(picked.kind === 'mcp' && Object.keys(tools).length ? { tools } : {}) });
      toast(`Added ${picked.name}`);
      onAdded?.(sourceId, picked.name);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={`Add a source for ${companion.name}`}
      icon={<CompanionAvatar companion={companion} state="idle" size={24} labelled={false} />}
      onClose={onClose}
      onSubmit={() => void add()}
      footerStart={error ? <span className="text-ui text-error" role="alert">{error}</span> : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={(!picked && !unknownSkill) || busy} aria-busy={busy || undefined} onClick={() => void add()} data-companion-source-dialog-add>
            {busy ? 'Adding…' : picked ? `Add ${picked.name}` : unknownSkill ? 'Add anyway' : 'Add'}
          </Button>
        </>
      }
      data-companion-source-dialog
    >
      <div className="flex flex-col gap-3">
        <p className="text-meta text-muted">/ a skill · @ an MCP server or connector · or pick a built-in below</p>
        <div className="relative">
          {picked ? (
            <div className={`${FIELD} flex h-8 items-center gap-2 px-2`}>
              <span className="flex items-center gap-1.5 rounded-full bg-text/8 px-2 py-0.5 font-mono text-ui text-text" data-companion-source-chip={picked.ref}>
                <SourceIcon source={picked} />
                {picked.name}
                <button type="button" aria-label={`Remove ${picked.name}`} onClick={() => (setPicked(null), setTyped(''), requestAnimationFrame(() => input.current?.focus()))} className="text-muted hover:text-text">
                  <X size={12} aria-hidden />
                </button>
              </span>
            </div>
          ) : (
            <input ref={input} autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="/productive-api, @gmail" spellCheck={false} aria-label="Source" {...list.inputProps} onBlur={list.close} className={`${FIELD} h-8 w-full px-2.5 font-mono text-ui`} data-companion-source-input />
          )}
          <SuggestionList
            anchor={input}
            state={list}
            items={suggestions}
            itemKey={(o) => `${o.kind}\n${o.ref}`}
            label="Sources"
            optionProps={(o) => ({ 'data-companion-source-suggestion': o.ref })}
            data-companion-source-suggestions
          >
            {(o) => (
              <>
                <SourceIcon source={o} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-mono text-ui text-text">{o.name}</span>
                    <span className="shrink-0 text-meta text-faint">{o.kind === 'skill' ? 'Skill' : /^claude\.ai\s/i.test(o.ref) ? 'Connector' : 'MCP server'}</span>
                    {added.has(`${o.kind}\n${o.ref}`) && <span className="shrink-0 text-meta text-faint">added</span>}
                  </span>
                  {o.description && <span className="block truncate text-meta text-muted">{o.description}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-meta text-muted">
                  <span aria-hidden className={`size-1.5 rounded-full ${dotClass(o.status.state)}`} />
                  {o.status.state === 'ok' && o.key ? 'key found' : o.status.word}
                </span>
              </>
            )}
          </SuggestionList>
          {unknownSkill ? (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-meta text-muted" data-companion-source-unknown={unknownSkill}>
              <span>
                No skill called <span className="font-mono text-text">{unknownSkill}</span> found here. It may not be installed yet, or the list needs a reload.
              </span>
              <Button variant="quiet" size="sm" disabled={reloading} aria-busy={reloading || undefined} onClick={() => void reload()} data-companion-source-reload>
                {reloading ? 'Reloading…' : 'Reload skills'}
              </Button>
            </p>
          ) : (
            !picked && options && /^@\S+$/.test(typed.trim()) && suggestions.length === 0 && <p className="mt-1 text-meta text-muted">Nothing installed by that name.</p>
          )}
        </div>
        {!picked && (
          <div className="flex flex-wrap gap-1.5" data-companion-source-builtins>
            {builtins.map((b) => (
              <button key={b.ref} type="button" onClick={() => pick(b)} className="flex items-center gap-1.5 rounded-full bg-text/8 px-2.5 py-1 text-ui text-text hover:bg-border/60" data-companion-source-builtin={b.ref}>
                <SourceIcon source={b} />
                {BUILTIN_TEXT[b.ref as keyof typeof BUILTIN_TEXT]?.name ?? b.name}
              </button>
            ))}
          </div>
        )}
        {options === null && !error && <p className="text-meta text-muted">Looking for skills and servers…</p>}
        {picked && (
          <div className="flex flex-col gap-3 rounded-xl bg-text/5 p-3" data-companion-source-picked={picked.ref}>
            <p className="flex items-center gap-1.5 text-meta text-muted" data-companion-source-picked-status>
              <span aria-hidden className={`size-1.5 rounded-full ${dotClass(picked.status.state)}`} />
              {[picked.status.word, picked.status.detail].filter(Boolean).join(' · ')}
            </p>
            {picked.comesWith.length > 0 && (
              <p className="text-meta text-muted" data-companion-source-comes-with>
                Comes with <span className="font-mono text-text">{picked.comesWith.map((n) => `/${n}`).join(', ')}</span>
              </p>
            )}
            <LevelField source={{ ...picked, level }} onChange={setLevel} />
            {picked.kind === 'mcp' && picked.serverTools.length > 0 && <ToolGroups tools={picked.serverTools} level={level} overrides={tools} onChange={setTools} />}
            <div className="flex flex-col gap-1">
              <label className="text-ui text-text" htmlFor="companion-source-notes">
                Notes for {companion.name}
              </label>
              <textarea id="companion-source-notes" value={notes} rows={2} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="Ids, the default project, conventions." className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`} />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Set up a skill's missing key (board 21): a protected field, written where the skill expects it (or the Keychain), then
 * tested. Never kept in Seshboard, a prompt or the chat.
 */
export function KeySetupDialog({ companion, source, onClose }: { companion: NamedCompanion; source: SourceView; onClose(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!client || !key.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { status } = await client.call('companions.setSourceKey', { id: companion.id, sourceId: source.id, key });
      setKey('');
      if (status.state === 'ok') {
        toast(`${source.name} works`);
        onClose();
      } else setError(status.detail ?? status.word);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const where = source.key?.keychain ? 'It goes to your Keychain, where the skill reads it.' : source.key?.path ? `It goes to ${source.key.path}, where the skill reads it.` : 'It goes where the skill reads it.';
  return (
    <Dialog
      title={`Set up ${source.name}`}
      width="sm"
      onClose={onClose}
      onSubmit={() => void save()}
      footerStart={error ? <span className="text-ui text-error" role="alert">{error}</span> : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!key.trim() || busy} aria-busy={busy || undefined} onClick={() => void save()} data-companion-source-key-save>
            {busy ? 'Testing…' : 'Save and test'}
          </Button>
        </>
      }
      data-companion-source-key-dialog
    >
      <div className="flex flex-col gap-2">
        <label htmlFor="companion-source-key" className="text-ui text-text">
          API key
        </label>
        <input id="companion-source-key" type="password" autoComplete="off" autoFocus value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} className={`${FIELD} h-8 w-full px-2.5 font-mono text-ui`} data-companion-source-key />
        <p className="text-meta text-muted">{where} Seshboard doesn’t keep it, and it never goes into a chat or a prompt.</p>
        {source.key?.readme && (
          <button type="button" onClick={() => void window.seshboard?.openFileInSystemBrowser(source.key!.readme!)} className="self-start text-meta text-link hover:underline">
            Where do I find it?
          </button>
        )}
      </div>
    </Dialog>
  );
}
