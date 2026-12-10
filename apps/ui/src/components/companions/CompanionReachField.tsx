import { FolderPlus, ShieldAlert, X } from 'lucide-react';
import { MAX_COMPANION_FOLDERS, type CompanionReach } from '@seshboard/protocol/client';
import { tildify } from '../../lib/format.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';

/** Each reach in a few words, and what it lets the companion do, for its choice in the list. */
export const REACH_TEXT: Record<CompanionReach, { label: string; line: string }> = {
  projects: { label: 'Its projects', line: 'Only its projects and its own folder. A file or command outside them asks you on a card first.' },
  folders: { label: 'Its projects and these folders', line: 'Also the folders you list here, such as notes, scripts or a repository that is not a project.' },
  anywhere: { label: 'Anywhere on this computer', line: 'Any file and any command on this computer. Its rules and its chat’s mode still decide what asks.' },
};

/** What reach is and what a companion may do by default, above the choices. */
export function reachIntro(name: string): string {
  return `Where ${name} may read files and run commands itself. By default that is its projects and its own folder. Temporary folders, such as /tmp, always count as within reach. A card that asks about a folder outside can also always allow that folder. Reach never changes where its sessions start: always in a Seshboard project.`;
}

/**
 * A companion's Reach, in New companion and Settings › Companions: Its projects (the default), Its projects and these
 * folders (with the list of folders, added with a folder picker), or Anywhere on this computer, with a warning under
 * Anywhere. Each choice says what it lets the companion do. `hook` prefixes its `data-` hooks (`data-<hook>-reach`,
 * `-reach-choice`, `-reach-warning`, `-reach-folders`, `-reach-folder`, `-reach-add-folder`), so each place keeps its
 * own for the smoke steps. `disabled` while a change is saved.
 */
export function CompanionReachField({ name, value, onChange, folders, onFolders, hook, disabled }: { name: string; value: CompanionReach; onChange(next: CompanionReach): void; folders: readonly string[]; onFolders(next: string[]): void; hook: string; disabled?: boolean }) {
  const home = useHomeFolder();
  const add = async () => {
    const picked = await window.seshboard?.pickFolder(folders.at(-1) ?? home ?? undefined);
    if (picked && !folders.includes(picked)) onFolders([...folders, picked]);
  };
  const choice = (reach: CompanionReach) => (
    <Radio
      checked={value === reach}
      disabled={disabled}
      onSelect={() => onChange(reach)}
      className={`w-full rounded-lg px-2.5 py-2 ${value === reach ? 'bg-selected' : 'hover:bg-border/45'}`}
      dataAttrs={{ [`data-${hook}-reach-choice`]: reach }}
    >
      <span className="block text-ui font-medium text-text">
        {REACH_TEXT[reach].label}
        {reach === 'projects' && <span className="font-normal text-muted"> (default)</span>}
      </span>
      <span className="block text-meta text-muted">{REACH_TEXT[reach].line}</span>
    </Radio>
  );
  return (
    <div className="flex flex-col gap-1.5" {...{ [`data-${hook}-reach`]: value }}>
      <RadioGroup label="Reach" className="flex flex-col gap-1">
        {choice('projects')}
        {choice('folders')}
        {value === 'folders' && (
          <div className="ml-8 flex flex-col gap-1.5 pb-1" {...{ [`data-${hook}-reach-folders`]: folders.length }}>
            {folders.length > 0 ? (
              <ul className="flex flex-col">
                {folders.map((folder) => (
                  <li key={folder} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-0.5 hover:bg-border/45" {...{ [`data-${hook}-reach-folder`]: folder }}>
                    <span className="min-w-0 flex-1 truncate font-mono text-meta text-text" data-tooltip={folder}>
                      {tildify(folder, home)}
                    </span>
                    <Button variant="quiet" size="sm" iconOnly icon={<X size={13} aria-hidden />} aria-label={`Remove ${folder}`} data-tooltip="Remove" disabled={disabled} onClick={() => onFolders(folders.filter((f) => f !== folder))} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-meta text-muted">No folders yet. Add one here, or choose Always allow on its card when it reaches for one.</p>
            )}
            <Button size="sm" className="w-fit" icon={<FolderPlus size={13} aria-hidden />} disabled={disabled || folders.length >= MAX_COMPANION_FOLDERS} onClick={() => void add()} {...{ [`data-${hook}-reach-add-folder`]: true }}>
              Add folder…
            </Button>
          </div>
        )}
        {choice('anywhere')}
      </RadioGroup>
      {value === 'anywhere' && (
        <Notice tone="warn" icon={<ShieldAlert size={13} aria-hidden />} {...{ [`data-${hook}-reach-warning`]: true }}>
          {name} can read and change any file and run any command on this computer, within its rules. Its sessions and automation can go to any project in Seshboard, never to a folder that isn’t one.
        </Notice>
      )}
    </div>
  );
}
