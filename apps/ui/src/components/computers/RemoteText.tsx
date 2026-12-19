import { memo, useContext, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkAlerts } from '../filePreview/remarkAlerts.ts';
import { CodeBlock } from '../transcript/CodeBlock.tsx';
import { fencedBlock, PROSE, READING_PROSE, TaskBox, type MarkdownVariant } from '../transcript/Markdown.tsx';
import { FileImage, ImageAlt, InLinkContext, WebImage } from '../transcript/ReplyImage.tsx';
import { fileUrl } from '../transcript/fileRefs.ts';
import { RemoteFileContext } from '../filePreview/remotePreview.ts';
import { useFilePreview } from '../../state/filePreviewStore.ts';
import { remarkSessionFiles, SESSION_FILE_ATTRIBUTE } from './remarkSessionFiles.ts';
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
 * An absolute path to a file that previews (`remarkSessionFiles`) opens in the preview, read by that computer, inside a
 * `RemoteFileContext` (the computer reads its session's files). That computer gives only files the session made. An
 * image at such a path (`![chart](/…/chart.png)`) shows in the text the same way; without it, its alt text does.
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
    span: ({ children, ...props }) => {
      const path = (props as Record<string, unknown>)[SESSION_FILE_ATTRIBUTE];
      return typeof path === 'string' ? <SessionFileLink path={path}>{children}</SessionFileLink> : <span>{children}</span>;
    },
    // Fenced blocks render through CodeBlock; `pre` is just a pass-through.
    pre: ({ children }) => <>{children}</>,
    code: ({ className, children, ...props }) => {
      const fence = fencedBlock(className, children);
      if (fence) return <CodeBlock code={fence.code} language={fence.language} preview={previews && fence.markdown ? <RemotePreview text={fence.code} variant={variant} /> : undefined} />;
      const code = <code className="rounded bg-border/60 px-1 py-px font-mono text-[0.9em] [overflow-wrap:anywhere]">{children}</code>;
      const path = (props as Record<string, unknown>)[SESSION_FILE_ATTRIBUTE];
      return typeof path === 'string' ? <SessionFileLink path={path}>{code}</SessionFileLink> : code;
    },
    table: ({ children }) => (
      <div className="my-2 overflow-x-auto">
        <table className={`border-collapse ${table} [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left`}>{children}</table>
      </div>
    ),
  };
}

/** A path in the text: a link that previews the file through its computer, or text where that computer can't read it. */
function SessionFileLink({ path, children }: { path: string; children: ReactNode }) {
  const remote = useContext(RemoteFileContext);
  if (!remote) return <>{children}</>;
  return (
    <a
      href={fileUrl(path)}
      className="text-link underline decoration-current/30 underline-offset-2 hover:decoration-current"
      data-tooltip="Preview"
      data-session-file-link={path}
      onClick={(event) => {
        event.preventDefault();
        useFilePreview.getState().openDialog(path, remote);
      }}
    >
      {children}
    </a>
  );
}

/** An image in the text: read by that computer, a link when it is on the web. Outside a session that can read files (release notes), its alt text. */
function RemoteImage({ src, alt }: { src?: string | Blob; alt?: string }) {
  const remote = useContext(RemoteFileContext);
  if (!remote || typeof src !== 'string') return <ImageAlt alt={alt} />;
  if (/^https?:/i.test(src)) return <WebImage src={src} alt={alt} />;
  const path = replyImageFile(src);
  return path ? <FileImage path={path} alt={alt} remote={remote} /> : <ImageAlt alt={alt} />;
}

/** react-markdown's default empties `C:\\a.png` and `file:`; an image keeps the path of a file on that computer, which nothing here loads. */
const urlTransform = (url: string, key: string): string => (key === 'src' ? (replyImageFile(url) ?? defaultUrlTransform(url)) : defaultUrlTransform(url));

const PLUGINS = [remarkGfm, remarkAlerts, remarkSessionFiles];

const COMPONENTS: Record<MarkdownVariant, Components> = { chat: componentsFor('chat', true), reading: componentsFor('reading', true) };
const PREVIEW_COMPONENTS: Record<MarkdownVariant, Components> = { chat: componentsFor('chat', false), reading: componentsFor('reading', false) };

const RemotePreview = memo(function RemotePreview({ text, variant }: { text: string; variant: MarkdownVariant }) {
  return (
    <ReactMarkdown remarkPlugins={PLUGINS} urlTransform={urlTransform} components={PREVIEW_COMPONENTS[variant]}>
      {text}
    </ReactMarkdown>
  );
});

/** `reading`: reading mode's roomier prose, as for `Markdown`. */
export const RemoteText = memo(function RemoteText({ text, variant = 'chat' }: { text: string; variant?: MarkdownVariant }) {
  return (
    <div className={variant === 'reading' ? READING_PROSE : PROSE}>
      <ReactMarkdown remarkPlugins={PLUGINS} urlTransform={urlTransform} components={COMPONENTS[variant]}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
