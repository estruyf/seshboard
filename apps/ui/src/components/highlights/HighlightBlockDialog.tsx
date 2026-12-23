import { useContext, useMemo, useState } from 'react';
import { HIGHLIGHT_COLOURS, tokenFromName, type HighlightAction, type HighlightBlock, type HighlightColour, type HighlightIcon as IconName } from '@seshboard/protocol/client';
import { Markdown } from '../transcript/Markdown.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { HighlightBlocksContext } from './highlightContext.ts';
import { blockProblem, PREVIEW_NAME, previewSample } from './highlightEdits.ts';
import { HighlightIcon } from './HighlightIcon.tsx';
import { COLOUR_NAMES, HIGHLIGHT_FILL } from './highlightLook.ts';

/** The icons New block offers, first the ones its blocks need most. */
const ICONS: Array<{ value: IconName; label: string }> = [
  { value: 'lock', label: 'Lock' },
  { value: 'triangle', label: 'Warning sign' },
  { value: 'dollar', label: 'Money' },
  { value: 'pull', label: 'Pull request' },
  { value: 'terminal', label: 'Terminal' },
  { value: 'check', label: 'Check' },
  { value: 'flag', label: 'Flag' },
  { value: 'bell', label: 'Bell' },
  { value: 'eye', label: 'Eye' },
  { value: 'star', label: 'Star' },
];

/** The colours in the order New block offers them. */
const COLOURS: HighlightColour[] = (['caution', 'decision', 'link', 'ok', 'muted', 'error', 'warn'] as const).filter((c) => HIGHLIGHT_COLOURS.includes(c));

const ACTIONS: Array<{ value: HighlightAction; label: string; detail: string }> = [
  { value: 'needsYou', label: 'Marks the session as Needs you', detail: 'It moves up the list, like a question.' },
  { value: 'notify', label: 'Notifies me', detail: 'Follows your notification settings.' },
  { value: 'collect', label: 'Collects them in a list', detail: 'Settings › Conversation › Collected, with links back.' },
];

const LABEL = 'text-ui font-medium';

/**
 * New block, or Edit on a block's row. Your own block takes a name, an icon, a colour, when to use it, an example and
 * what Seshboard does with it; a built-in one keeps its name and look. Beside the form, how it reads in Seshboard and
 * in a terminal.
 */
export function HighlightBlockDialog({ block, taken, onClose, onSave, onRemove }: { block: HighlightBlock | null; taken: readonly string[]; onClose(): void; onSave(block: HighlightBlock): void; onRemove?: () => void }) {
  const builtIn = block !== null && block.source !== 'own';
  const [name, setName] = useState(block?.name ?? '');
  const [icon, setIcon] = useState<IconName>(block?.icon ?? 'lock');
  const [colour, setColour] = useState<HighlightColour>(block?.colour ?? 'caution');
  const [when, setWhen] = useState(block?.when ?? '');
  const [example, setExample] = useState(block?.example ?? '');
  const [actions, setActions] = useState<HighlightAction[]>(block?.actions ?? []);
  const [error, setError] = useState<string | null>(null);
  const token = builtIn ? block.token : tokenFromName(name);
  const others = taken.filter((t) => t !== block?.token);
  const draft: HighlightBlock = { token, name: name.trim() || 'New block', icon, colour, when, ...(example.trim() ? { example } : {}), actions, enabled: block?.enabled ?? true, source: block?.source ?? 'own' };
  const blocks = useContext(HighlightBlocksContext);
  // The preview follows every field: until a name is typed, the one the field suggests.
  const shownName = builtIn ? block.name : name.trim() || PREVIEW_NAME;
  const shownToken = builtIn ? block.token : tokenFromName(shownName) || tokenFromName(PREVIEW_NAME);
  const previewBlocks = useMemo<HighlightBlock[]>(
    () => [...blocks.filter((b) => b.token !== shownToken), { token: shownToken, name: shownName, icon, colour, when, actions: [], enabled: true, source: builtIn ? block.source : 'own' }],
    [blocks, shownToken, shownName, icon, colour, when, builtIn, block?.source],
  );
  const sample = previewSample(shownToken, example);

  const submit = () => {
    const problem = builtIn ? (when.trim() ? null : 'Say when the agent should use it.') : blockProblem({ name, token, when }, others);
    if (problem) return setError(problem);
    onSave(draft);
  };
  const toggle = (action: HighlightAction, on: boolean) => setActions((current) => (on ? [...current.filter((a) => a !== action), action] : current.filter((a) => a !== action)));

  return (
    <Dialog
      title={block ? `Edit ${block.name}` : 'New block'}
      width="lg"
      onClose={onClose}
      onSubmit={submit}
      data-highlight-dialog
      footerStart={
        onRemove ? (
          <Button variant="danger" onClick={onRemove} data-highlight-remove>
            Remove block
          </Button>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="↵" onClick={submit} data-highlight-save>
            {block ? 'Save' : 'Add block'}
          </Button>
        </>
      }
    >
      <div className="@container">
        <div className="grid gap-6 @min-[680px]:grid-cols-[minmax(0,1fr)_280px]">
          <div className="grid min-w-0 content-start gap-4">
            <label className="grid gap-1">
              <span className={LABEL}>Name</span>
              <input
                className={`${FIELD} h-7 px-2.5 text-ui disabled:opacity-60`}
                value={name}
                maxLength={40}
                disabled={builtIn}
                autoFocus={!builtIn}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                placeholder={PREVIEW_NAME}
                data-highlight-name
              />
              <span className="text-meta text-muted">
                The agent writes <code className="rounded bg-border/60 px-1 font-mono">&gt; [!{token || 'NAME'}]</code>.
              </span>
            </label>
            {!builtIn && (
              <div className="grid gap-2">
                <span className={LABEL}>Look</span>
                <SegmentedControl<IconName>
                  mode="radio"
                  label="Icon"
                  value={icon}
                  onChange={setIcon}
                  className="w-fit flex-wrap"
                  segments={ICONS.map(({ value, label }) => ({ value, label, iconOnly: true, icon: <HighlightIcon name={value} size={14} />, data: { 'data-highlight-icon': value } }))}
                />
                <SegmentedControl<HighlightColour>
                  mode="radio"
                  label="Colour"
                  value={colour}
                  onChange={setColour}
                  className="w-fit"
                  segments={COLOURS.map((value) => ({ value, label: COLOUR_NAMES[value], iconOnly: true, icon: <span className={`size-3.5 rounded-full ${HIGHLIGHT_FILL[value]}`} aria-hidden />, data: { 'data-highlight-colour': value } }))}
                />
                <span className="text-meta text-muted">Theme colours only, so it works in dark mode too.</span>
              </div>
            )}
            <label className="grid gap-1">
              <span className={LABEL}>When to use it</span>
              <textarea
                className={`${FIELD} min-h-14 resize-y px-2.5 py-1.5 text-ui`}
                value={when}
                maxLength={300}
                rows={2}
                autoFocus={builtIn}
                onChange={(e) => {
                  setWhen(e.target.value);
                  setError(null);
                }}
                placeholder="I can't go on without something from you: a key, access to a repo, a file I can't find."
                data-highlight-when
              />
              <span className="text-meta text-muted">One sentence. This goes into the agent's instructions word for word.</span>
            </label>
            <label className="grid gap-1">
              <span className={LABEL}>Example</span>
              <textarea
                className={`${FIELD} min-h-18 resize-y px-2.5 py-1.5 font-mono text-ui`}
                value={example}
                maxLength={600}
                rows={3}
                onChange={(e) => setExample(e.target.value)}
                placeholder={`> [!${token || 'BLOCKED'}]\n> I need read access to the config repo.`}
                spellCheck={false}
                data-highlight-example
              />
              <span className="text-meta text-muted">Optional. Helps the agent get the tone right. Never put a password, key or email address here: it syncs with your settings.</span>
            </label>
            <div className="grid gap-2">
              <span className={LABEL}>Seshboard also</span>
              {ACTIONS.map(({ value, label, detail }) => (
                <Checkbox key={value} checked={actions.includes(value)} onChange={(on) => toggle(value, on)} className="rounded-lg bg-text/4 px-3 py-2" dataAttrs={{ 'data-highlight-action': value }}>
                  <span className="block text-ui font-medium">{label}</span>
                  <span className="block text-meta text-muted">{detail}</span>
                </Checkbox>
              ))}
            </div>
            {error && (
              <p role="alert" className="text-ui text-error" data-highlight-error>
                {error}
              </p>
            )}
          </div>
          <div className="grid min-w-0 content-start gap-2 rounded-lg bg-text/4 p-3" data-highlight-preview={shownToken}>
            <span className="text-meta font-semibold tracking-wide text-faint uppercase">Preview</span>
            <span className="text-meta text-muted">In Seshboard</span>
            <div className="rounded-lg bg-bg px-3 py-1">
              <HighlightBlocksContext.Provider value={previewBlocks}>
                <Markdown text={sample} />
              </HighlightBlocksContext.Provider>
            </div>
            <span className="mt-2 text-meta text-muted">In a terminal or VS Code</span>
            <pre className="overflow-x-auto rounded-lg bg-code p-2.5 font-mono text-meta whitespace-pre-wrap text-text" data-highlight-preview-terminal>
              {sample}
            </pre>
            <span className="text-meta text-muted">Still readable as a quote, so nothing breaks outside Seshboard.</span>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
