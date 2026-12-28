import { ChevronRight, Pencil, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  highlightInstructions,
  MAX_HIGHLIGHT_CAP,
  resolveHighlights,
  type HighlightBlock,
  type HighlightSettings as Settings,
} from '@seshboard/protocol/client';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { Button } from '../ui/Button.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Stepper } from '../ui/Stepper.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { HighlightBlockDialog } from './HighlightBlockDialog.tsx';
import { HighlightChip } from './HighlightChip.tsx';
import { withBlock, withoutOwn } from './highlightEdits.ts';

const SOURCE: Record<HighlightBlock['source'], string> = { github: 'GitHub', seshboard: 'Seshboard', own: 'Yours' };

/** "All profiles" in the For control: a profile's id is never this. */
const ALL = '*all*';

/**
 * Settings › Conversation › Highlights in replies (#535): the main switch and the profiles it is on for, the cap, the
 * blocks with their switch and Edit, New block, and the exact text the agent gets.
 */
export function HighlightSettings() {
  const settings = usePreferences((s) => s.prefs.replyHighlights);
  const profilesOn = usePreferences((s) => s.prefs.replyHighlightProfiles);
  const update = usePreferences((s) => s.update);
  const profiles = useProfiles((s) => s.profiles);
  const [editing, setEditing] = useState<string | null>(null);
  const blocks = useMemo(() => resolveHighlights(settings), [settings]);
  const text = useMemo(() => highlightInstructions(settings), [settings]);
  // Marked as chosen, so a switch turned off here stays off whatever the default is.
  const save = (next: Settings) => update({ replyHighlights: { ...next, chosen: true } });
  const editingBlock = editing === 'new' ? null : (blocks.find((b) => b.token === editing) ?? null);

  // The For control: All profiles, or the ones picked. Picking every profile, or none, is All profiles again.
  const picked = profilesOn ?? [];
  const toggleProfile = (value: string) => {
    if (value === ALL) return update({ replyHighlightProfiles: null });
    const next = picked.includes(value) ? picked.filter((id) => id !== value) : [...picked, value];
    update({ replyHighlightProfiles: next.length === 0 || next.length >= profiles.length ? null : next });
  };

  // Off, the blocks do nothing: the list and the limit are greyed out and can't be changed until it is on.
  const on = settings.enabled;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" data-reply-highlights>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card px-3 py-2.5" data-setting-row>
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
          <Switch checked={settings.enabled} onChange={(enabled) => save({ ...settings, enabled })} label="Highlights in replies" dataAttrs={{ 'data-reply-highlights-switch': true }} />
          <span className="min-w-0">
            <span className="block text-ui font-medium">Highlights in replies</span>
            <span className="block text-meta text-muted">On by default. Adds about 190 tokens to the instructions of each session started or resumed from now on.</span>
          </span>
        </label>
        {profiles.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-ui text-muted">For</span>
            <SegmentedControl
              mode="toggle"
              label="Profiles that get highlights"
              size="sm"
              pressed={profilesOn === null ? [ALL] : picked}
              onToggle={toggleProfile}
              segments={[{ value: ALL, label: 'All profiles', data: { 'data-reply-highlights-profile': 'all' } }, ...profiles.map((p) => ({ value: p.id, label: p.name, data: { 'data-reply-highlights-profile': p.id } }))]}
            />
          </div>
        )}
      </div>

      {!on && (
        <p className="text-meta text-muted" id="reply-highlights-off" data-reply-highlights-off>
          Off: agents get none of these blocks. Turn on Highlights in replies to change them.
        </p>
      )}

      <div className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 ${on ? '' : 'opacity-50'}`} data-setting-row data-reply-highlights-cap>
        <span className="text-ui">At most per reply</span>
        <Stepper value={Math.max(1, settings.cap)} min={1} max={MAX_HIGHLIGHT_CAP} disabled={!on} onChange={(cap) => save({ ...settings, cap })} label="Blocks at most per reply" less="Fewer blocks" more="More blocks" hook="data-reply-highlights-cap-stepper" />
        <span className="text-meta text-muted">blocks. Deleted, Decision and What I changed are not counted.</span>
      </div>

      <div className={`min-w-0 rounded-lg border border-border bg-card ${on ? '' : 'opacity-50'}`} aria-disabled={!on || undefined} aria-describedby={on ? undefined : 'reply-highlights-off'} data-reply-highlights-blocks={on ? 'on' : 'off'}>
        <div className="flex items-center gap-3 px-3 py-2.5">
          <h3 className="min-w-0 flex-1 text-ui font-semibold">Blocks the agent may use</h3>
          <Button size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => setEditing('new')} disabled={!on || settings.own.length >= 20} data-reply-highlights-new>
            New block
          </Button>
        </div>
        <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
          {blocks.map((block) => (
            <li key={block.token} className={`flex min-w-0 items-center gap-3 px-3 py-2 ${on ? 'hover:bg-border/45' : ''}`} data-reply-highlight={block.token}>
              <span className="w-36 shrink-0 @max-[560px]:w-28">
                <HighlightChip block={block} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-ui text-text">{block.when}</span>
                <span className="block text-meta text-faint">
                  <span className="font-mono">[!{block.token}]</span> · {SOURCE[block.source]}
                </span>
              </span>
              <Button variant="quiet" size="sm" icon={<Pencil size={12} aria-hidden />} onClick={() => setEditing(block.token)} disabled={!on} aria-label={`Edit ${block.name}`} data-reply-highlight-edit={block.token}>
                Edit
              </Button>
              <Switch checked={block.enabled} disabled={!on} onChange={(enabled) => save(withBlock(settings, { ...block, enabled }))} label={`${block.name}: the agent may use it`} dataAttrs={{ 'data-reply-highlight-enabled': block.token }} />
            </li>
          ))}
        </ul>
      </div>

      <details className="group min-w-0" data-reply-highlights-text>
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-ui font-medium [&::-webkit-details-marker]:hidden">
          <ChevronRight size={13} aria-hidden className="transition-transform group-open:rotate-90" />
          What the agent gets
        </summary>
        <p className="mt-1 text-meta text-muted">
          Claude Code, Copilot, Codex and Mistral Vibe get it after their own instructions, in each session started or resumed from now on. Antigravity keeps the instructions a conversation started with, so only its new sessions get it.
        </p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-code p-3 font-mono text-meta whitespace-pre-wrap text-text" data-reply-highlights-instructions>
          {text ?? 'Nothing: no block is on.'}
        </pre>
      </details>

      {editing !== null && (
        <HighlightBlockDialog
          block={editingBlock}
          taken={blocks.map((b) => b.token)}
          onClose={() => setEditing(null)}
          onSave={(block) => {
            save(withBlock(settings, block, editingBlock?.token));
            setEditing(null);
          }}
          onRemove={
            editingBlock?.source === 'own'
              ? () => {
                  save(withoutOwn(settings, editingBlock.token));
                  setEditing(null);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

