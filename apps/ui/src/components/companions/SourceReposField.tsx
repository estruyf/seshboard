import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { DEFAULT_REPOS, MAX_SOURCE_REPOS, REPO_REACHES, REPO_REACH_TEXT, repoName, withRepos, type RepoReach, type SourceRepos, type SourceView } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';

/**
 * Repositories, in the GitHub source's details: Its projects (the default), Its projects and these (with the list), or
 * All I can access. The list shows under the last one too, since it says where else a change may go.
 */
export function SourceReposField({ name, value = DEFAULT_REPOS, onChange }: { name: string; value?: SourceRepos; onChange(next: SourceRepos): void }) {
  const choice = (reach: RepoReach) => (
    <Radio key={reach} checked={value.reach === reach} onSelect={() => onChange({ ...value, reach })} className={`w-full rounded-lg px-2.5 py-1.5 ${value.reach === reach ? 'bg-selected' : 'hover:bg-border/45'}`} dataAttrs={{ 'data-companion-source-repos-choice': reach }}>
      <span className="block text-ui font-medium text-text">
        {REPO_REACH_TEXT[reach].label}
        {reach === 'projects' && <span className="font-normal text-muted"> (default)</span>}
      </span>
      <span className="block text-meta text-muted">{REPO_REACH_TEXT[reach].line}</span>
    </Radio>
  );
  return (
    <div className="flex flex-col gap-1" data-companion-source-repos-field={value.reach}>
      <span className="text-ui text-text">Repositories</span>
      <p className="text-meta text-muted">
        Where {name}’s duties, events and brief may use GitHub. Draft and Act never go beyond its projects and the repositories you add.
      </p>
      <RadioGroup label="Repositories" className="flex flex-col gap-1">
        {REPO_REACHES.map(choice)}
      </RadioGroup>
      {value.reach !== 'projects' && <RepoList value={value} onChange={onChange} />}
    </div>
  );
}

/** The repositories you added, each with Remove, and the field to add one by its name or its link. */
function RepoList({ value, onChange }: { value: SourceRepos; onChange(next: SourceRepos): void }) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const full = value.names.length >= MAX_SOURCE_REPOS;
  const add = () => {
    const repo = repoName(typed);
    if (!repo) return setError('Type it as owner/name, or paste its GitHub link.');
    if (value.names.includes(repo)) return setError(`${repo} is already in the list.`);
    onChange({ ...value, names: [...value.names, repo] });
    setTyped('');
    setError(null);
  };
  return (
    <div className="ml-8 flex flex-col gap-1.5 pb-1" data-companion-source-repos-list={value.names.length}>
      {value.names.length > 0 ? (
        <ul className="flex flex-col">
          {value.names.map((repo) => (
            <li key={repo} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-0.5 hover:bg-border/45" data-companion-source-repo={repo}>
              <span className="min-w-0 flex-1 truncate font-mono text-meta text-text">{repo}</span>
              <Button variant="quiet" size="sm" iconOnly icon={<X size={13} aria-hidden />} aria-label={`Remove ${repo}`} data-tooltip="Remove" onClick={() => onChange({ ...value, names: value.names.filter((n) => n !== repo) })} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-meta text-muted">No repositories added yet.</p>
      )}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input value={typed} disabled={full} onChange={(e) => (setTyped(e.target.value), setError(null))} placeholder="owner/name" aria-label="Repository to add" aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-error` : undefined} className={`${FIELD} h-7 w-full max-w-72 min-w-0 px-2.5 text-ui`} data-companion-source-repo-input />
        <Button type="submit" size="sm" icon={<Plus size={13} aria-hidden />} disabled={full || !typed.trim()} data-companion-source-repo-add>
          Add
        </Button>
      </form>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-meta text-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** A duty's sentence names a repository its GitHub source doesn't reach: add it there, so the duty can use it. */
export function AddReposHint({ companionId, source, names }: { companionId: string; source: SourceView; names: readonly string[] }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!client || busy) return;
    setBusy(true);
    await client.call('companions.updateSource', { id: companionId, sourceId: source.id, repos: withRepos(source.repos, names) }).catch((e: Error) => toast(`Could not add it: ${e.message}`));
    setBusy(false);
  };
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-meta text-warn" data-companion-duty-add-repos={names.join(' ')}>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {names.join(', ')} {names.length === 1 ? 'is' : 'are'} not in {source.name}’s repositories, so this duty can’t use {names.length === 1 ? 'it' : 'them'}.
      </span>
      <Button variant="quiet" size="sm" disabled={busy} aria-busy={busy || undefined} onClick={() => void add()} data-companion-duty-add-repos-confirm>
        {names.length === 1 ? 'Add it' : 'Add them'}
      </Button>
    </p>
  );
}
