import { useEffect, useMemo, useState } from 'react';
import { CHAT_STYLES, CHAT_STYLE_TEXT, type CanvasListed, type ChatStyle, type CompanionCanvas, type MyCanvas } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { basename } from '../../lib/format.ts';
import { Checkbox } from '../ui/Checkbox.tsx';
import { ChoiceCard } from '../ui/Choice.tsx';
import { RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { SELECT_FIELD } from './CompanionLookFields.tsx';
import { canvasOptionValue, companionCanvasOptions } from './companionCanvasOptions.ts';

/** What a new companion is for, New companion's first question: it picks the chat style, and whether projects are asked. */
export type CompanionPurpose = 'projects' | 'personal';
const PURPOSES: ReadonlyArray<{ value: CompanionPurpose; label: string; line: string }> = [
  { value: 'projects', label: 'Work on my projects', line: 'Starts and follows sessions in your projects. Detailed chat.' },
  { value: 'personal', label: 'Personal', line: 'A coach, a diary, a helper. Simple chat. Projects are optional: pick them next.' },
];

const CARDS = 'grid grid-cols-2 gap-2 @max-[420px]:grid-cols-1';

/** "What is it for?": two cards. */
export function PurposeCards({ value, onChange }: { value: CompanionPurpose; onChange(next: CompanionPurpose): void }) {
  return (
    <div className="@container">
      <RadioGroup label="What is it for?" className={CARDS}>
        {PURPOSES.map((p) => (
          <ChoiceCard key={p.value} value={p.value} current={value} label={p.label} line={p.line} attr="data-companion-purpose" onSelect={onChange} />
        ))}
      </RadioGroup>
    </div>
  );
}

/** Chat style: Simple chat or Detailed, as two cards. */
export function ChatStyleCards({ value, onChange }: { value: ChatStyle; onChange(next: ChatStyle): void }) {
  return (
    <div className="@container">
      <RadioGroup label="Chat style" className={CARDS}>
        {CHAT_STYLES.map((style) => (
          <ChoiceCard key={style} value={style} current={value} label={CHAT_STYLE_TEXT[style].label} line={CHAT_STYLE_TEXT[style].line} attr="data-companion-chat-style" onSelect={onChange} />
        ))}
      </RadioGroup>
    </div>
  );
}

const NONE = '';

/** The canvases of these projects, and yours, for the picker; read again when its projects change or a canvas does. */
function useCanvasChoices(roots: readonly string[], current: CompanionCanvas | null) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const projects = useProjects((s) => s.listed);
  const wanted = roots.join('\0');
  const [found, setFound] = useState<{ lists: Array<{ root: string; canvases: CanvasListed[] }>; mine: MyCanvas[] }>({ lists: [], mine: [] });
  const [version, setVersion] = useState(0);
  useEffect(() => client?.on('canvases.changed', () => setVersion((v) => v + 1)), [client]);
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const folders = wanted ? wanted.split('\0') : [];
    void Promise.all([
      Promise.all(folders.map((root) => client.call('canvases.list', { cwd: root }).then((r) => ({ root, canvases: r.canvases }), () => ({ root, canvases: [] as CanvasListed[] })))),
      client.call('canvases.mine', {}).then((r) => r.canvases, () => [] as MyCanvas[]),
    ]).then(([lists, mine]) => !cancelled && setFound({ lists, mine }));
    return () => {
      cancelled = true;
    };
  }, [client, wanted, version]);
  return useMemo(() => {
    const nameOf = (root: string) => projects.find((p) => p.root === root)?.name ?? basename(root);
    return companionCanvasOptions(found.lists.map((l) => ({ ...l, name: nameOf(l.root) })), found.mine, nameOf, current);
  }, [found, projects, current]);
}

/** Its canvas: the canvas that stays beside its chat, and whether the chat opens it. `projects`: null for all of them. */
export function CompanionCanvasField({ projects, value, open, onChange, onOpen }: { projects: readonly string[] | null; value: CompanionCanvas | null; open: boolean; onChange(next: CompanionCanvas | null): void; onOpen(next: boolean): void }) {
  const listed = useProjects((s) => s.listed);
  const roots = useMemo(() => projects ?? listed.map((p) => p.root), [projects, listed]);
  // A project's canvas goes with its project: unpicking the project takes it off, here as in the engine.
  const gone = value !== null && value.project !== null && !value.id.startsWith('~') && projects !== null && !projects.includes(value.project);
  const picked = gone ? null : value;
  const options = useCanvasChoices(roots, picked);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-companion-canvas={picked?.id ?? ''}>
      <Select
        className={`${SELECT_FIELD} max-w-72`}
        label="Its canvas"
        value={picked ? canvasOptionValue(picked) : NONE}
        options={[{ value: NONE, label: 'None' }, ...options.map((o) => ({ value: canvasOptionValue(o.canvas), label: o.canvas.name, hint: o.hint }))]}
        onChange={(next) => onChange(options.find((o) => canvasOptionValue(o.canvas) === next)?.canvas ?? null)}
        menuWidth={260}
        dataAttrs={{ 'data-companion-canvas-select': true }}
      />
      {picked && (
        <Checkbox checked={open} onChange={onOpen} dataAttrs={{ 'data-companion-canvas-open': true }}>
          Open it with the chat
        </Checkbox>
      )}
    </div>
  );
}

/** The hints under the fields, the same in Settings and New companion. */
export const CHAT_STYLE_HINT = 'How its chat looks. You can switch any time.';
export const PROJECTS_HINT = 'Optional. The folders it works in.';
export const CANVAS_HINT = 'From its projects or your own canvases. It stays beside the chat, and the companion keeps it up to date.';
