import { Component, createContext, memo, useContext, useMemo, useRef, type ComponentProps, type ReactNode } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import { withoutSkimMarks } from '@seshboard/protocol/client';
import { CheckMark } from '../ui/Checkbox.tsx';
import { HighlightQuote } from '../highlights/HighlightQuote.tsx';
import { PLAIN_REHYPE_PLUGINS, REHYPE_PLUGINS, REMARK_PLUGINS, REMARK_REHYPE_OPTIONS, remarkPluginsFor } from './chatPlugins.ts';
import { CodeBlock } from './CodeBlock.tsx';
import { escapeLoneTags } from './escapeLoneTags.ts';
import { FileLink } from './FileLink.tsx';
import { MermaidBlock } from './MermaidBlock.tsx';
import { isMermaidFence } from './mermaidRender.ts';
import { InLinkContext, ReplyImage } from './ReplyImage.tsx';
import { fileRefFromHref, fileUrlTransform, parseFileRef } from './fileRefs.ts';
import { MathCode, streamingBlocks } from './Maths.tsx';
import { mathKind } from './maths.ts';
import { newStreamingCache, streamingBlockTexts } from './streamingMarkdown.ts';
import { rehypeSessionNames, SessionNamesContext } from '../detailed/sessionNames.ts';

/** A session's name in a companion's message as its chip; any other span as it is. */
export function SessionName({ children, ...props }: ComponentProps<'span'>) {
  const names = useContext(SessionNamesContext);
  const job = (props as Record<string, unknown>)['data-session-job'];
  return names && typeof job === 'string' ? names.chip(job, children) : <span {...props}>{children}</span>;
}

/** The rehype plugins of a text, with the one that finds session names where a companion's chat gives them. */
export function useSessionNames(base: Options['rehypePlugins']): Options['rehypePlugins'] {
  const names = useContext(SessionNamesContext);
  return useMemo(() => (names ? [...(base ?? []), [rehypeSessionNames, { jobs: names.jobs }]] : base), [base, names]);
}

/** Fenced-block languages that get a Preview | Source switch. */
const MARKDOWN = new Set(['markdown', 'md']);

/**
 * A table in an answer, also in another computer's. Words and names in code stay whole in its cells: with
 * `overflow-wrap: anywhere` a column beside a long text shrinks to a few letters. A table too wide scrolls in its box.
 */
export const TABLE =
  'border-collapse wrap-break-word [&_code]:wrap-break-word [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left';

/** How an answer's Markdown renders; a previewed file's (`components/filePreview/FileMarkdown.tsx`) builds on it. */
export const markdownComponents: Components = {
  // The name of a session, in a companion's chat (`rehypeSessionNames`).
  span: ({ node: _, children, ...props }) => <SessionName {...props}>{children}</SessionName>,
  a: ({ href, children, ...props }) => {
    // The main process opens http(s) links in the browser and blocks everything else.
    const link = (
      <a href={href} target="_blank" rel="noreferrer" className="text-link underline decoration-link/40 underline-offset-2">
        <InLinkContext.Provider value>{children}</InLinkContext.Provider>
      </a>
    );
    // A link to a file in the project (`[a.ts](src/a.ts#L12)`) opens in the editor instead.
    const fileRef = fileRefFromHref(href);
    // A path written as text (`barePaths.ts`) stays text until the engine finds the file.
    const barePath = 'data-bare-path' in props;
    if (barePath && !fileRef) return <>{children}</>;
    return fileRef ? (
      <FileLink fileRef={fileRef} fallback={barePath ? <>{children}</> : link}>
        <InLinkContext.Provider value>{children}</InLinkContext.Provider>
      </FileLink>
    ) : (
      link
    );
  },
  // Fenced blocks render through CodeBlock (highlighted when idle); `pre` is just a pass-through.
  pre: ({ children }) => <>{children}</>,
  code: (props) => renderCode(props, true),
  img: ReplyImage,
  // A task list's box (`- [x]`): the app's check box look, read-only, instead of a native one.
  input: TaskBox,
  // A block in a reply (`> [!DELETED]`, GitHub's alerts) with its icon and colour; any other quote as it is.
  blockquote: HighlightQuote,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className={`${TABLE} text-ui`}>
        {children}
      </table>
    </div>
  ),
};

/** The box in front of a task list item (`- [ ]`, `- [x]`). Another `input` is not allowed through the sanitiser, so only checkboxes get here. */
export function TaskBox({ type, checked }: { type?: string; checked?: boolean }) {
  if (type !== 'checkbox') return null;
  return (
    <span role="checkbox" aria-checked={Boolean(checked)} aria-readonly="true" aria-label={checked ? 'Done' : 'Not done'} data-task-box={checked ? 'checked' : 'open'} className="mr-1.5 inline-flex align-[-2px]">
      <CheckMark checked={Boolean(checked)} />
    </span>
  );
}

/** What a `code` element holds if it is a fenced block, null for inline code; `markdown`: its language gets a Preview | Source switch. */
export function fencedBlock(className: string | undefined, children: ReactNode): { code: string; language: string | undefined; markdown: boolean } | null {
  const text = String(children ?? '');
  const language = /language-([\w+#.-]+)/.exec(className ?? '')?.[1];
  if (!language && !text.includes('\n')) return null;
  return { code: text.replace(/\n$/, ''), language, markdown: Boolean(language && MARKDOWN.has(language.toLowerCase())) };
}

/** Inline code, or a fenced block; `previews`: a Markdown block opens rendered (not inside another one's preview). */
function renderCode({ className, children }: { className?: string; children?: ReactNode }, previews: boolean) {
  // Maths (`$x$`, `$$…$$`, a math block) is drawn by KaTeX, loaded the first time one shows.
  const math = mathKind(className);
  if (math) return <MathCode kind={math} source={String(children ?? '').replace(/\n$/, '')} />;
  const fence = fencedBlock(className, children);
  // A diagram is drawn, also in a Markdown block's preview (it holds no Markdown, so there is nothing to nest).
  if (fence && isMermaidFence(fence.language)) return <MermaidBlock code={fence.code} />;
  // Markdown Claude writes out (a README, a PR description) opens rendered, with its source a click away.
  if (fence) return <CodeBlock code={fence.code} language={fence.language} preview={previews && fence.markdown ? <PreviewBlock text={fence.code} /> : undefined} />;
  // Long inline code (URLs, paths) wraps instead of pushing the pane wider.
  const code = <code className="rounded bg-border/60 px-1 py-px font-mono text-[0.9em] [overflow-wrap:anywhere]">{children}</code>;
  // A file path (`src/a.ts:12`) becomes a link to open it in the editor, once the engine finds it.
  const fileRef = parseFileRef(String(children ?? ''));
  return fileRef ? (
    <FileLink fileRef={fileRef} fallback={code}>
      {code}
    </FileLink>
  ) : (
    code
  );
}

/**
 * Blocks (GitHub's alerts and Highlights in replies, `HighlightQuote`): a coloured bar, a tint and a title line with
 * the block's icon, by its colour (`data-tone`), in the theme's tones. Next step is one quiet line without a box.
 */
const ALERTS =
  '[&_blockquote[data-alert]]:rounded-r-md [&_blockquote[data-alert]]:border-l-4 [&_blockquote[data-alert]]:py-1 [&_blockquote[data-alert]]:pr-3 [&_blockquote[data-alert]]:text-text ' +
  '[&_[data-alert-title]]:font-semibold [&_[data-alert-title]]:mb-0.5! ' +
  '[&_blockquote[data-tone=link]]:border-link [&_blockquote[data-tone=link]]:bg-link/8 [&_blockquote[data-tone=link]_[data-alert-title]]:text-link ' +
  '[&_blockquote[data-tone=ok]]:border-ok [&_blockquote[data-tone=ok]]:bg-ok/8 [&_blockquote[data-tone=ok]_[data-alert-title]]:text-ok ' +
  '[&_blockquote[data-tone=caution]]:border-caution [&_blockquote[data-tone=caution]]:bg-caution/8 [&_blockquote[data-tone=caution]_[data-alert-title]]:text-caution ' +
  '[&_blockquote[data-tone=warn]]:border-warn [&_blockquote[data-tone=warn]]:bg-warn/8 [&_blockquote[data-tone=warn]_[data-alert-title]]:text-warn ' +
  '[&_blockquote[data-tone=error]]:border-error [&_blockquote[data-tone=error]]:bg-error/8 [&_blockquote[data-tone=error]_[data-alert-title]]:text-error ' +
  '[&_blockquote[data-tone=decision]]:border-decision [&_blockquote[data-tone=decision]]:bg-decision/8 [&_blockquote[data-tone=decision]_[data-alert-title]]:text-decision ' +
  '[&_blockquote[data-tone=muted]]:border-faint/60 [&_blockquote[data-tone=muted]]:bg-text/5 [&_blockquote[data-tone=muted]_[data-alert-title]]:text-text ' +
  '[&_blockquote[data-tone=next]]:border-0 [&_blockquote[data-tone=next]]:bg-transparent [&_blockquote[data-tone=next]]:px-0 [&_blockquote[data-tone=next]]:py-0 ';

/** What is the same in both sizes: task lists have no bullet (their box is the marker), and the raw HTML a reply may hold (`details`, `kbd`). */
const RICH =
  // A list of only tasks loses the room of its bullets; one with plain items keeps it and their bullets. A list inside a task has its indent.
  '[&_li.task-list-item]:list-none [&_:is(ul,ol).contains-task-list:not(:has(>li:not(.task-list-item)))]:pl-0 [&_li.task-list-item_:is(ul,ol)]:pl-5! ' +
  '[&_summary]:cursor-pointer [&_kbd]:rounded [&_kbd]:border [&_kbd]:border-edge [&_kbd]:bg-text/6 [&_kbd]:px-1 [&_kbd]:py-px [&_kbd]:font-mono [&_kbd]:text-[0.85em] ' +
  `[&_hr]:border-border ${ALERTS}`;

/** The prose styles of an answer, also for another computer's (`components/computers/RemoteText.tsx`) and a previewed file's (`filePreview/FileMarkdown.tsx`). */
export const PROSE =
  'markdown text-body leading-relaxed select-text [&_h1]:mt-3 [&_h1]:mb-1 [&_h1]:text-title [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1 [&_h2]:text-[14px] [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:font-semibold [&_:is(h4,h5,h6)]:mt-2 [&_:is(h4,h5,h6)]:font-semibold [&_li]:my-0.5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_blockquote]:my-2 [&_blockquote]:border-l-4 [&_blockquote]:border-faint/60 [&_blockquote]:pl-3 [&_details]:my-1.5 [&_hr]:my-4 ' +
  RICH;

/**
 * The same renderer in reading mode (`components/readMode/`): sizes follow the reader's choice (the text size is set on
 * the column and everything here is relative to it), with room between paragraphs and headings in the app's font.
 */
export const READING_PROSE =
  'markdown leading-[1.75] select-text [&_:is(h1,h2,h3)]:scroll-mt-6 [&_:is(h1,h2,h3,h4,h5,h6)]:font-sans [&_:is(h1,h2,h3,h4,h5,h6)]:leading-snug [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_h1]:mt-10 [&_h1]:mb-4 [&_h1]:text-[1.6em] [&_h2]:mt-9 [&_h2]:mb-3 [&_h2]:text-[1.3em] [&_h3]:mt-7 [&_h3]:mb-2 [&_h3]:text-[1.1em] [&_h4]:text-[1.05em] [&_:is(h4,h5,h6)]:mt-6 [&_:is(h4,h5,h6)]:mb-2 [&_:is(h1,h2,h3,h4,h5,h6):first-child]:mt-0 [&_li]:my-1.5 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_blockquote]:my-4 [&_blockquote]:border-l-4 [&_blockquote]:border-faint/60 [&_blockquote]:pl-4 [&_details]:my-4 [&_hr]:my-8 [&_p_code]:text-[0.88em] [&_li_code]:text-[0.88em] ' +
  RICH;

/** `reading`: the roomier version for reading mode. */
export type MarkdownVariant = 'chat' | 'reading';

const proseOf = (variant: MarkdownVariant) => (variant === 'reading' ? READING_PROSE : PROSE);

/**
 * A Markdown block's preview. Its own Markdown blocks show as source: previews inside previews would parse the text
 * once more for each level, and a reply nesting thousands (```` ```md ```` in ```` ````md ````…) would freeze the window.
 */
const previewComponents: Components = { ...markdownComponents, code: (props) => renderCode(props, false) };

/** Whether the Markdown around it renders raw HTML (`Block`'s `html`), so a Markdown block's preview in a plan doesn't either. */
const RawHtml = createContext(false);

const PreviewBlock = memo(function PreviewBlock({ text }: { text: string }) {
  const html = useContext(RawHtml);
  const source = useMemo(() => (html ? escapeLoneTags(text) : text), [text, html]);
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={html ? REHYPE_PLUGINS : PLAIN_REHYPE_PLUGINS} remarkRehypeOptions={REMARK_REHYPE_OPTIONS} urlTransform={fileUrlTransform} components={previewComponents}>
      {source}
    </ReactMarkdown>
  );
});


/**
 * Text that breaks the renderer (thousands of nested `<sub>` overflow the stack) shows as plain text instead of taking the
 * window down with it. A new text tries the renderer again.
 */
class BlockBoundary extends Component<{ text: string; children: ReactNode }, { failed: string | null }> {
  override state: { failed: string | null } = { failed: null };
  static getDerivedStateFromError() {
    return { failed: '' };
  }
  override componentDidCatch() {
    this.setState({ failed: this.props.text });
  }
  override render() {
    const { failed } = this.state;
    if (failed === '' || failed === this.props.text) return <p className="whitespace-pre-wrap">{this.props.text}</p>;
    return this.props.children;
  }
}

/**
 * One block of Markdown. Its `text` has been through `escapeLoneTags` already, as a whole reply (not block by block: a tag and its end tag can be in different ones).
 * `html`: raw HTML renders (sanitised); without it, it shows as text.
 */
const Block = memo(function Block({ text, keep = null, html }: { text: string; keep?: readonly number[] | null; html: boolean }) {
  const plugins = useMemo(() => (keep ? remarkPluginsFor(keep) : REMARK_PLUGINS), [keep]);
  const rehype = useSessionNames(html ? REHYPE_PLUGINS : PLAIN_REHYPE_PLUGINS);
  return (
    <BlockBoundary text={text}>
      <RawHtml.Provider value={html}>
        <ReactMarkdown remarkPlugins={plugins} rehypePlugins={rehype} remarkRehypeOptions={REMARK_REHYPE_OPTIONS} urlTransform={fileUrlTransform} components={markdownComponents}>
          {text}
        </ReactMarkdown>
      </RawHtml.Provider>
    </BlockBoundary>
  );
});

/**
 * Prose. Memoised: finished messages never change, so they render once. `keep`: the sentences Skim keeps; the rest fade.
 * `html`: render the raw HTML a reply may hold (details, kbd, br); only Claude's replies and answers set it.
 */
export const Markdown = memo(function Markdown({ text, variant = 'chat', keep = null, html = false }: { text: string; variant?: MarkdownVariant; keep?: readonly number[] | null; html?: boolean }) {
  const source = useMemo(() => (html ? escapeLoneTags(text) : text), [text, html]);
  return (
    <div className={proseOf(variant)}>
      <Block text={source} keep={keep} html={html} />
    </div>
  );
});

/**
 * Prose Claude is still writing, formatted as it arrives (like Streamdown): the text is
 * split into blocks so only the last one re-renders per delta, and that block has its
 * unclosed markers (`**bold`, `` `code ``, half a link) closed so they never show raw.
 */
export const StreamingMarkdown = memo(function StreamingMarkdown({ text, variant = 'chat', html = false }: { text: string; variant?: MarkdownVariant; html?: boolean }) {
  // Skim's keep line, while it is written, never shows.
  // What is final of the text so far is escaped once and kept: only the last block changes as the text grows.
  const cache = useRef(newStreamingCache());
  const blocks = useMemo(() => streamingBlockTexts(withoutSkimMarks(text), cache.current), [text]);
  return (
    <div className={proseOf(variant)}>
      {/* Blocks only ever grow at the end, so the index is a stable key. */}
      {streamingBlocks(blocks, (block) => (
        <Block text={block} html={html} />
      ))}
    </div>
  );
});
