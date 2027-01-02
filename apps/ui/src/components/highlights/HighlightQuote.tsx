import { Children, isValidElement, useContext, type ComponentProps, type ReactNode } from 'react';
import type { Element, ElementContent } from 'hast';
import { decisionReply, fallbackHighlight, highlightFor, type HighlightBlock } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { DecisionContext, HighlightBlocksContext } from './highlightContext.ts';
import { HighlightIcon } from './HighlightIcon.tsx';
import { HIGHLIGHT_TEXT } from './highlightLook.ts';

/** The words of a Markdown element, as a Decision's option reads them. */
function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'element') return node.children.map(textOf).join('');
  return '';
}

const plain = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The items of the block's first numbered list, as text; null when it has none. */
export function listItems(node: Element | undefined): string[] | null {
  const list = node?.children.find((child): child is Element => child.type === 'element' && child.tagName === 'ol');
  if (!list) return null;
  return list.children.filter((child): child is Element => child.type === 'element' && child.tagName === 'li').map((li) => plain(textOf(li)));
}

/** The items of the block's first list of either kind: What I changed counts its files. */
function anyListLength(node: Element | undefined): number {
  const list = node?.children.find((child): child is Element => child.type === 'element' && (child.tagName === 'ul' || child.tagName === 'ol'));
  return list ? list.children.filter((child) => child.type === 'element' && child.tagName === 'li').length : 0;
}

/**
 * What I changed counts its files: the items of its list, or, when the agent wrote a line per file without a list, those
 * lines (which the block keeps apart, as the agent wrote them).
 */
export function changedFiles(node: Element | undefined): number {
  const listed = anyListLength(node);
  if (listed > 0 || !node) return listed;
  const paragraphs = node.children.filter((child): child is Element => child.type === 'element' && child.tagName === 'p' && !('dataAlertTitle' in child.properties));
  return paragraphs.flatMap((p) => textOf(p).split('\n')).filter((line) => line.trim()).length;
}

/** Whether a block's list is the open Decision's options (the same words, without their Markdown). */
export function sameOptions(items: readonly string[] | null, options: readonly string[]): boolean {
  return !!items && items.length === options.length && items.every((item, i) => item === plain(decisionReply(options[i]!)));
}

/** The children without the title line `remarkAlerts` adds (the block draws its own), and without its numbered list when the buttons stand for it. */
function bodyOf(children: ReactNode, withoutList: boolean): ReactNode[] {
  let listGone = false;
  return Children.toArray(children).filter((child) => {
    if (!isValidElement(child)) return true;
    const props = child.props as Record<string, unknown>;
    if (child.type === 'p' && 'data-alert-title' in props) return false;
    if (withoutList && !listGone && child.type === 'ol') {
      listGone = true;
      return false;
    }
    return true;
  });
}

/** The Decision's options as buttons: a click (or its number key, `OpenDecision`) sends it as your reply. */
function DecisionButtons({ options, choose, busy }: { options: readonly string[]; choose(index: number): void; busy: boolean }) {
  return (
    <div className="mt-2 mb-1 flex flex-col gap-1.5" data-decision-options>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option, i) => (
          <Button key={i} variant={i === 0 ? 'primary' : 'secondary'} size="md" wrap disabled={busy} aria-busy={busy || undefined} onClick={() => choose(i)} data-decision-option={i + 1} aria-keyshortcuts={String(i + 1)}>
            {i + 1} · {decisionReply(option)}
          </Button>
        ))}
      </div>
      <p className="text-meta text-faint">
        Click one, or press 1{options.length > 1 ? `–${options.length}` : ''}. It goes back as your reply.
      </p>
    </div>
  );
}

type QuoteProps = ComponentProps<'blockquote'> & { node?: Element };

/**
 * A blockquote in a reply. A block (`data-alert`, from `remarkAlerts`) gets its icon, title and colour (`data-tone`,
 * styled in `Markdown.tsx`'s prose); one the app doesn't know looks like a note under its own title. Next step is one
 * quiet line: only its arrow and label are coloured. An open Decision (`DecisionContext`) shows its options as buttons; anywhere else they stay a list.
 * Any other blockquote is a plain quote, as before.
 */
export function HighlightQuote({ node, children, ...props }: QuoteProps) {
  const blocks = useContext(HighlightBlocksContext);
  const decision = useContext(DecisionContext);
  const kind = (props as Record<string, unknown>)['data-alert'];
  if (typeof kind !== 'string') return <blockquote {...props}>{children}</blockquote>;
  const block: HighlightBlock = highlightFor(blocks, kind) ?? fallbackHighlight(kind);
  const title = HIGHLIGHT_TEXT[block.colour];
  if (block.token === 'NEXT' && block.source === 'seshboard') {
    // Running text, not a row: a first paragraph goes on from the label and wraps under it; what follows is a block of its own.
    return (
      <blockquote data-alert={kind} data-tone="next" className="[&>[data-next-label]+p]:inline">
        <span data-next-label="" className={`font-semibold whitespace-nowrap ${title}`}>
          <HighlightIcon name={block.icon} size={13} className="mr-1.5 inline align-[-0.15em]" />
          Next:
        </span>{' '}
        {bodyOf(children, false)}
      </blockquote>
    );
  }
  const answer = block.token === 'DECISION' && decision && sameOptions(listItems(node), decision.options) ? decision : null;
  const files = block.token === 'CHANGED' && block.source === 'seshboard' ? changedFiles(node) : 0;
  return (
    <blockquote data-alert={kind} data-tone={block.colour} data-decision-open={answer ? '' : undefined} className={files > 0 ? '[&>p]:whitespace-pre-line' : undefined}>
      <p data-alert-title="" className={`flex items-center gap-1.5 ${title}`}>
        <HighlightIcon name={block.icon} size={14} />
        <span className="min-w-0 flex-1">{block.name}</span>
        {files > 0 && <span className="text-meta font-normal text-faint tabular-nums">{files === 1 ? '1 file' : `${files} files`}</span>}
      </p>
      {bodyOf(children, !!answer)}
      {answer && <DecisionButtons options={answer.options} choose={answer.choose} busy={answer.busy} />}
    </blockquote>
  );
}
