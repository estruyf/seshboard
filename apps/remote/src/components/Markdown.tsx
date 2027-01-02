import { Fragment, memo, useContext, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Copy, FileText, Info, Lightbulb, MessageSquareWarning, OctagonAlert, Split, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { changedFiles, lastDecisionAt, optionsAt } from '../lib/highlights.ts';
import { parseMarkdown, type Block, type Inline } from '../lib/markdown.ts';
import { healMarkdown, splitBlocks } from '../lib/streamingMarkdown.ts';
import { BUILT_IN_HIGHLIGHTS, fallbackHighlight, highlightFor, namedJobs, withoutSkimMarks, type HighlightColour, type HighlightIcon } from '@seshboard/protocol/remote-client';
import { DecisionButtons, DecisionContext } from './DecisionScope.tsx';
import { FileOpenerContext, pathFrom, useOpens } from './fileOpener.ts';
import { ReplyImage } from './ReplyImage.tsx';
import { SessionNamesContext } from './sessionNames.ts';
import { toast } from './Toasts.tsx';

const PROSE = 'markdown flex min-w-0 flex-col gap-2 text-body break-words';

/** Inline code: a name moves to the next line whole, and only what is longer than a line (a path, a hash) breaks, so it never widens the page. */
const CODE = 'rounded bg-code px-1 py-px font-mono text-[0.88em] wrap-anywhere';

/**
 * Claude's text with its markdown: headings, emphasis, lists, links, code and tables, drawn as React elements from
 * `parseMarkdown`, so nothing in a transcript ever becomes HTML. No syntax highlighting, to keep the app small.
 */
export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`${PROSE} ${className}`}>
      <Blocks text={text} />
    </div>
  );
}

/**
 * Text Claude is still writing, formatted as it arrives, as on the computer: split into top-level blocks so only the
 * last one is parsed again per delta, and that one has its unclosed markers (`**bold`, `` `code ``, half a link)
 * closed so they never show raw.
 */
export const StreamingMarkdown = memo(function StreamingMarkdown({ text }: { text: string }) {
  // Skim's keep line, while it is written, never shows.
  const parts = useMemo(() => splitBlocks(withoutSkimMarks(text)), [text]);
  return (
    <div className={PROSE}>
      {parts.map((part, i) => (
        // Blocks only ever grow at the end, so the index is a stable key.
        <Blocks key={i} text={i === parts.length - 1 ? healMarkdown(part) : part} />
      ))}
    </div>
  );
});

const Blocks = memo(function Blocks({ text }: { text: string }) {
  const asks = Boolean(useContext(FileOpenerContext)?.resolver);
  const blocks = useMemo(() => parseMarkdown(text, { asks }), [text, asks]);
  const last = lastDecisionAt(blocks);
  return blocks.map((block, i) => <BlockView key={i} block={block} last={i === last} />);
});

function BlockView({ block, last = false }: { block: Block; /** The reply's last Decision. */ last?: boolean }) {
  switch (block.type) {
    case 'heading': {
      const size = block.depth <= 2 ? 'text-title' : 'text-body';
      return <p role="heading" aria-level={Math.min(block.depth + 2, 6)} className={`${size} pt-1 font-semibold`}>{inlines(block.children)}</p>;
    }
    case 'paragraph':
      return <p>{inlines(block.children)}</p>;
    case 'list': {
      const items = block.items.map((item, i) => (
        <li key={i} className="pl-0.5">
          <div className="flex flex-col gap-1">{item.map((b, j) => <BlockView key={j} block={b} />)}</div>
        </li>
      ));
      return block.ordered ? (
        <ol start={block.start} className="flex list-decimal flex-col gap-1 pl-6 marker:text-faint">
          {items}
        </ol>
      ) : (
        <ul className="flex list-disc flex-col gap-1 pl-5 marker:text-faint">{items}</ul>
      );
    }
    case 'code':
      return <CodeBlock text={block.text} lang={block.lang} />;
    case 'table':
      return (
        <div className="overflow-x-auto overscroll-x-contain rounded-lg border border-border">
          <table className="w-max min-w-full border-collapse text-ui">
            <thead className="bg-code">
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i} style={{ textAlign: block.align[i] ?? 'left' }} className="border-b border-border px-2.5 py-1.5 font-semibold">
                    {inlines(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-t border-border first:border-t-0">
                  {row.map((cell, i) => (
                    <td key={i} style={{ textAlign: block.align[i] ?? 'left' }} className="px-2.5 py-1.5 align-top">
                      {inlines(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'quote':
      return <blockquote className="flex flex-col gap-2 border-l-2 border-edge pl-3 text-muted">{block.children.map((b, i) => <BlockView key={i} block={b} />)}</blockquote>;
    case 'alert':
      return <AlertView token={block.token} blocks={block.children} last={last} />;
    case 'rule':
      return <hr className="border-border" />;
  }
}

/** Each block colour's bar, tint and title, in the theme's tones (as on the computer). */
const ALERT_TONE: Record<HighlightColour, string> = {
  link: 'border-link bg-link/8 [&>[data-alert-title]]:text-link',
  ok: 'border-ok bg-ok/8 [&>[data-alert-title]]:text-ok',
  caution: 'border-caution bg-caution/8 [&>[data-alert-title]]:text-caution',
  warn: 'border-warn bg-warn/8 [&>[data-alert-title]]:text-warn',
  error: 'border-error bg-error/8 [&>[data-alert-title]]:text-error',
  decision: 'border-decision bg-decision/8 [&>[data-alert-title]]:text-decision',
  muted: 'border-faint/60 bg-text/5 [&>[data-alert-title]]:text-text',
};

/** The icons of the built-in blocks, as on the computer. */
const ALERT_ICON: Partial<Record<HighlightIcon, LucideIcon>> = {
  info: Info,
  lightbulb: Lightbulb,
  message: MessageSquareWarning,
  triangle: TriangleAlert,
  octagon: OctagonAlert,
  trash: Trash2,
  split: Split,
  file: FileText,
  arrow: ArrowRight,
};

/**
 * A block in a reply (GitHub's alerts, Highlights in replies): a coloured bar, its icon and its title. What I changed
 * counts its files, and the options of the Decision a session waits on are buttons (`DecisionScope`). The phone knows
 * the built-in blocks; one of your own, or one nobody knows, is a note under its own title.
 */
function AlertView({ token, blocks, last }: { token: string; blocks: readonly Block[]; last: boolean }) {
  const decision = useContext(DecisionContext);
  const block = highlightFor(BUILT_IN_HIGHLIGHTS, token) ?? fallbackHighlight(token);
  const Icon = ALERT_ICON[block.icon] ?? Info;
  const answers = decision && last ? optionsAt(blocks, decision.options) : -1;
  const files = block.token === 'CHANGED' ? changedFiles(blocks) : 0;
  const children = blocks.map((b, i) => (decision && i === answers ? <DecisionButtons key={i} options={decision.options} send={decision.send} /> : <BlockView key={i} block={b} />));
  if (block.token === 'NEXT') {
    // Running text, not a row: a first paragraph goes on from the label and wraps under it; what follows is a block of its own.
    return (
      <div data-alert="next" className="[&>*+*]:mt-2 [&>[data-next-label]+p]:inline">
        <span data-next-label className="font-semibold whitespace-nowrap text-link">
          <Icon className="mr-1.5 inline size-3.5 align-[-0.15em]" aria-hidden />
          Next:
        </span>{' '}
        {children}
      </div>
    );
  }
  return (
    <div data-alert={token.toLowerCase()} className={`flex flex-col gap-1.5 rounded-r-md border-l-4 py-1.5 pr-3 pl-3 ${ALERT_TONE[block.colour]}`}>
      <p data-alert-title className="flex items-center gap-1.5 font-semibold">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{block.name}</span>
        {files > 0 && <span className="text-meta font-normal text-muted tabular-nums" data-alert-files>{files === 1 ? '1 file' : `${files} files`}</span>}
      </p>
      {children}
    </div>
  );
}

function inlines(nodes: Inline[]) {
  return nodes.map((node, i) => <InlineView key={i} node={node} />);
}

function InlineView({ node }: { node: Inline }) {
  switch (node.type) {
    case 'text':
      return <Words text={node.text} />;
    case 'strong':
      return <strong className="font-semibold">{inlines(node.children)}</strong>;
    case 'em':
      return <em>{inlines(node.children)}</em>;
    case 'del':
      return <del className="text-muted">{inlines(node.children)}</del>;
    case 'code':
      return <code className={CODE}>{node.text}</code>;
    case 'br':
      return <br />;
    case 'file':
      return <FileLink node={node} />;
    case 'image':
      return <ReplyImage path={node.path} alt={node.alt} />;
    case 'link':
      return node.href ? (
        <a href={node.href} target="_blank" rel="noopener noreferrer" className="text-link underline decoration-link/40 underline-offset-2 hover:decoration-link">
          <SessionNamesContext.Provider value={null}>{inlines(node.children)}</SessionNamesContext.Provider>
        </a>
      ) : (
        <>{inlines(node.children)}</>
      );
  }
}

/** Plain words; in a companion's chat the sessions they name are chips. A name in code or in a link stays as it is. */
function Words({ text }: { text: string }) {
  const names = useContext(SessionNamesContext);
  if (!names) return text;
  const out: ReactNode[] = [];
  let from = 0;
  for (const one of namedJobs(text, names.jobs)) {
    out.push(text.slice(from, one.from), <Fragment key={one.from}>{names.chip(one.id, text.slice(one.from, one.to))}</Fragment>);
    from = one.to;
  }
  return from ? [...out, text.slice(from)] : text;
}

/** A path to a file on the computer: it opens in a sheet where the computer reads its sessions' files, else it is text. */
function FileLink({ node }: { node: Extract<Inline, { type: 'file' }> }) {
  const opener = useContext(FileOpenerContext);
  // A link in an open file starts at that file's folder; a path in Claude's text at the session's.
  const path = node.link ? pathFrom(opener?.baseDir, node.path) : node.path;
  const opens = useOpens(path);
  const written = node.text ?? node.path;
  const text = node.link ? inlines(node.link) : node.code ? <code className={CODE}>{written}</code> : <span className="wrap-anywhere">{written}</span>;
  if (!opener || !opens) return <>{text}</>;
  return (
    <button type="button" onClick={() => opener.open(path)} className="inline text-left text-link underline decoration-link/40 underline-offset-2 hover:decoration-link" data-remote-file-link={path}>
      {text}
    </button>
  );
}

/**
 * A code block: monospace, scrolling sideways inside itself, with Copy. The bar with Copy sticks to the top of the
 * transcript while a long block scrolls past, so copying never means scrolling back up.
 */
export function CodeBlock({ text, lang }: { text: string; lang: string | null }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    } catch {
      toast("Couldn't copy", { tone: 'error' });
    }
  };
  return (
    // Clipped, not hidden: `overflow-hidden` would make the block its own scroller and keep the bar from sticking.
    <div className="group relative overflow-clip rounded-lg bg-code">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-code px-2.5 pt-1">
        <span className="font-mono text-meta text-faint">{lang ?? ''}</span>
        <button type="button" onClick={() => void copy()} aria-label={copied ? 'Copied' : 'Copy code'} className="-mr-1 flex min-h-8 items-center gap-1 rounded-md px-1.5 text-meta text-muted hover:bg-border/50 hover:text-text pointer-fine:min-h-6" data-remote-copy>
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto overscroll-x-contain px-2.5 pb-2.5 font-mono text-meta leading-relaxed">
        <code>{text}</code>
      </pre>
    </div>
  );
}
