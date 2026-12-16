import type { ApprovalCard } from '@seshboard/protocol/client';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Select } from '../ui/Select.tsx';
import { CanvasIcon } from '../canvas/CanvasIcon.tsx';

/** What the body draws of a card. A text is null while it is still on its way from another computer (`ComputerApproval`). */
export type ApprovalBodyCard = Pick<ApprovalCard, 'lines' | 'options' | 'choices' | 'icon'> & { blocks: ReadonlyArray<{ label: string; text: string | null }> };

/**
 * What Seshboard's approval card shows (docs/seshboard-tools.md): a short preview as a tree, every prompt and command in
 * full, and the risky choices, unticked unless you tick them. The buttons are the permission card's (`PermissionCard`).
 */
export function ApprovalBody({ card, ticked, onTick, picked = {}, onPick }: { card: ApprovalBodyCard; ticked: Record<string, boolean>; onTick(key: string, on: boolean): void; picked?: Record<string, string>; onPick?(key: string, value: string): void }) {
  return (
    <>
      {card.icon && (
        // A canvas's icon, at the rail's size and the list's, so you see it before it is saved.
        <div className="flex items-center gap-3 text-ui text-text" data-approval-icon={card.icon.kind}>
          <span className="font-medium">Icon</span>
          <span className="flex size-9 items-center justify-center rounded-[9px] bg-text/6 text-text">
            <CanvasIcon name="" icon={card.icon} size={21} />
          </span>
          <span className="flex size-6 items-center justify-center text-muted">
            <CanvasIcon name="" icon={card.icon} size={17} />
          </span>
        </div>
      )}
      {card.lines.length > 0 && (
        // Each row wraps instead of cutting: a value that doesn't fit beside its label goes under it, and a long one
        // (a path, a URL, a setting's JSON) breaks anywhere, so the card never gets wider than a narrow pane.
        <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5 rounded-lg bg-text/6 px-3 py-2" data-approval-lines>
          {card.lines.map((line, i) => (
            <li key={i} className="flex min-w-0 items-baseline gap-2 text-ui" style={{ paddingLeft: `${line.depth * 14}px` }} data-approval-line>
              {line.depth > 0 && (
                <span aria-hidden className="shrink-0 font-mono text-faint">
                  {(card.lines[i + 1]?.depth ?? 0) < line.depth ? '└' : '├'}
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <span className="max-w-full font-medium text-text [overflow-wrap:anywhere]">{line.text}</span>
                {line.detail && <span className="max-w-full min-w-0 text-muted [overflow-wrap:anywhere]">{line.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {card.blocks.map((block, i) => (
        <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1" data-approval-block={block.label}>
          <span className="text-meta text-muted">{block.label}</span>
          {/* Keeps its line breaks and indents, and wraps long lines and words: it only scrolls when it is tall. */}
          {block.text === null && (
            <p className="rounded-lg bg-bg px-3 py-2 text-ui text-muted" data-approval-block-missing>
              This text hasn’t arrived yet.
            </p>
          )}
          {block.text !== null && <pre className="max-h-48 overflow-auto rounded-lg bg-bg px-3 py-2 font-mono text-ui whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{block.text}</pre>}
        </div>
      ))}
      {card.choices?.map((choice) => (
        <div key={choice.key} className="flex min-w-0 flex-wrap items-center gap-2 text-ui" data-approval-choice={choice.key}>
          <span className="font-medium text-text">{choice.label}</span>
          <Select
            value={picked[choice.key] ?? choice.value}
            options={choice.options.map((o) => ({ value: o.value, label: o.label }))}
            onChange={(value) => onPick?.(choice.key, value)}
            label={choice.label}
            className={`${FIELD} h-7 px-2.5 text-ui`}
            dataAttrs={{ 'data-approval-choice-select': choice.key }}
          />
        </div>
      ))}
      {card.options.length > 0 && (
        <div className="grid gap-1.5" data-approval-options>
          {card.options.map((option) => (
            <Checkbox key={option.key} checked={ticked[option.key] === true} onChange={(on) => onTick(option.key, on)} dataAttrs={{ 'data-approval-option': option.key }}>
              <span className="grid">
                <span className="text-ui text-text [overflow-wrap:anywhere]">{option.label}</span>
                {option.detail && <span className="text-meta text-muted [overflow-wrap:anywhere]">{option.detail}</span>}
              </span>
            </Checkbox>
          ))}
        </div>
      )}
    </>
  );
}
