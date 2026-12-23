import { memo, useContext, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkAlerts } from '../filePreview/remarkAlerts.ts';
import { HighlightQuote } from '../highlights/HighlightQuote.tsx';
import { CodeBlock } from '../transcript/CodeBlock.tsx';
import { fencedBlock, PROSE, READING_PROSE, SessionName, TaskBox, useSessionNames, type MarkdownVariant } from '../transcript/Markdown.tsx';
import { ImageAlt, InLinkContext, RemoteReplyImage } from '../transcript/ReplyImage.tsx';
import { remarkDriveImages } from '../transcript/driveImages.ts';
import { FileLink, RemoteFileLink, useAsksComputer } from '../transcript/FileLink.tsx';
import type { FileRef } from '../transcript/fileRefs.ts';
import { RemoteFileContext } from '../filePreview/remotePreview.ts';
import { markedFile, remarkSessionFiles } from './remarkSessionFiles.ts';
import { localPreviewUrl, replyImageFile } from '@seshboard/protocol/client';

/** A localhost link in another computer's conversation: the page runs there, not on this computer. */
const LOCAL_LINK_TOOLTIP = 'This address is on the computer the session runs on. It doesn’t load from here.';

/**
 * Text from another computer's conversation, formatted as Markdown. Unlike this computer's transcript, nothing in it
 * acts here: a path is not a link to the editor or the file manager, a code block has no Run (its `CodeBlock` has no session's actions
 * around it, so it only copies), and an image on the web is a link (no request leaves for an address in someone
 * else's transcript until you click it). Only http(s) links are links. React escapes the rest, and raw HTML is never rendered, not even sanitised as in
 * `Markdown`: `<br>` and the like show as the text they are. Quotes, alerts and task lists render as they do here.
 *
 * A path to a file (`remarkSessionFiles`) opens in the preview, read by that computer, inside a `RemoteFileContext` (the
 * computer reads its session's files) or a `RemoteFileLinksProvider` (it also says which paths open). That computer gives
 * only files of the session's project and files the session made. An image in such a file (`![chart](/…/chart.png)`)
 * shows in the text under the same rule; otherwise its alt text does.
 *
 * `previews`: a Markdown block opens rendered, as in `Markdown` (not inside another one's preview).
 */
function componentsFor(variant: MarkdownVariant, previews: boolean): Components {
  // In reading mode the sizes follow the reader's text size, as `READING_PROSE` does.
  const table = variant === 'reading' ? 'text-[0.9em]' : 'text-ui';
  return {
    a: ({ href, children }) =>
      href && /^https?:\/\//i.test(href) ? (
        // A page on localhost runs on that computer: here the address opens this computer's, so the tooltip says so.
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="text-link underline decoration-link/40 underline-offset-2"
          data-tooltip={localPreviewUrl(href) ? LOCAL_LINK_TOOLTIP : undefined}
          data-remote-local-link={localPreviewUrl(href) ? '' : undefined}
        >
          <InLinkContext.Provider value>{children}</InLinkContext.Provider>
        </a>
      ) : (
        <span>{children}</span>
      ),
    input: TaskBox,
    img: RemoteImage,
    // Blocks render as they do here (Highlights in replies), and an open Decision can be answered (`DecisionContext`).
    blockquote: HighlightQuote,
    span: ({ node: _, children, ...props }) => {
      const file = markedFile(props);
      return file ? <SessionFileLink file={file}><InLinkContext.Provider value>{children}</InLinkContext.Provider></SessionFileLink> : <SessionName {...props}>{children}</SessionName>;
    },
    // Fenced blocks render through CodeBlock; `pre` is just a pass-through.
    pre: ({ children }) => <>{children}</>,
    code: ({ className, children, ...props }) => {
      const fence = fencedBlock(className, children);
      if (fence) return <CodeBlock code={fence.code} language={fence.language} preview={previews && fence.markdown ? <RemotePreview text={fence.code} variant={variant} /> : undefined} />;
      const code = <code className="rounded bg-border/60 px-1 py-px font-mono text-[0.9em] [overflow-wrap:anywhere]">{children}</code>;
      const file = markedFile(props);
      return file ? <SessionFileLink file={file}>{code}</SessionFileLink> : code;
    },
    table: ({ children }) => (
      <div className="my-2 overflow-x-auto">
        <table className={`border-collapse ${table} [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left`}>{children}</table>
      </div>
    ),
  };
}

/**
 * A path in the text: a link that previews the file through its computer, or the text it was. The computer says whether
 * it opens the path where it can (`RemoteFileLinksProvider`); an older one is asked only once you click.
 */
function SessionFileLink({ file, children }: { file: FileRef; children: ReactNode }) {
  const asks = useAsksComputer();
  const remote = useContext(RemoteFileContext);
  if (asks) return <FileLink fileRef={file} fallback={children}>{children}</FileLink>;
  return remote ? <RemoteFileLink path={file.path} remote={remote}>{children}</RemoteFileLink> : <>{children}</>;
}

/** An image in the text, read by that computer. Outside a session that can read files (release notes), its alt text. */
function RemoteImage({ src, alt }: { src?: string | Blob; alt?: string }) {
  const remote = useContext(RemoteFileContext);
  const relative = useAsksComputer();
  return remote ? <RemoteReplyImage src={src} alt={alt} remote={remote} relative={relative} /> : <ImageAlt alt={alt} />;
}

/** react-markdown's default empties `C:/a.png` and `file:`; an image keeps the address of a file on that computer, which nothing here loads. */
const urlTransform = (url: string, key: string): string => (key === 'src' && replyImageFile(url) ? url : defaultUrlTransform(url));

const PLUGINS: Options['remarkPlugins'] = [remarkGfm, remarkAlerts, remarkDriveImages, remarkSessionFiles];
/** For a computer that says which paths open. */
const ASKING_PLUGINS: Options['remarkPlugins'] = [remarkGfm, remarkAlerts, remarkDriveImages, [remarkSessionFiles, { asks: true }]];

const COMPONENTS: Record<MarkdownVariant, Components> = { chat: componentsFor('chat', true), reading: componentsFor('reading', true) };
const PREVIEW_COMPONENTS: Record<MarkdownVariant, Components> = { chat: componentsFor('chat', false), reading: componentsFor('reading', false) };

const RemotePreview = memo(function RemotePreview({ text, variant }: { text: string; variant: MarkdownVariant }) {
  const plugins = useAsksComputer() ? ASKING_PLUGINS : PLUGINS;
  return (
    <ReactMarkdown remarkPlugins={plugins} urlTransform={urlTransform} components={PREVIEW_COMPONENTS[variant]}>
      {text}
    </ReactMarkdown>
  );
});

/** `reading`: reading mode's roomier prose, as for `Markdown`. */
export const RemoteText = memo(function RemoteText({ text, variant = 'chat' }: { text: string; variant?: MarkdownVariant }) {
  const plugins = useAsksComputer() ? ASKING_PLUGINS : PLUGINS;
  const rehype = useSessionNames(undefined);
  return (
    <div className={variant === 'reading' ? READING_PROSE : PROSE}>
      <ReactMarkdown remarkPlugins={plugins} rehypePlugins={rehype} urlTransform={urlTransform} components={COMPONENTS[variant]}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
