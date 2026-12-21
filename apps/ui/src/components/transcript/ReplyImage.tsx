import { ImageOff } from 'lucide-react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { replyImageFile } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';
import type { RemoteFileSession } from '../filePreview/remotePreview.ts';
import { useFileImage } from '../filePreview/useFileImage.ts';
import { ImageComputerContext, SessionFolderContext, useAsksComputer } from './FileLink.tsx';
import { parseDataUrl } from './imageFile.ts';
import { replyImageAddress } from './replyImageAddress.ts';
import { TranscriptImage } from './TranscriptImage.tsx';

/** Set inside a link: an image there is part of the link, so it has no button or link of its own. */
export const InLinkContext = createContext(false);

/** What an image that isn't shown was: its alt text. */
export function ImageAlt({ alt }: { alt?: string }): ReactNode {
  return alt ? <span className="text-muted">[{alt}]</span> : null;
}

/** An image on the web: a link to it, as the app loads nothing from an address a reply names (it could carry what Claude read). */
export function WebImage({ src, alt }: { src: string; alt?: string }): ReactNode {
  if (useContext(InLinkContext)) return <>{alt || 'Image'}</>;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="text-link underline decoration-link/40 underline-offset-2" data-reply-image-web>
      {alt || src}
    </a>
  );
}

/** An image in a file, on this computer or another one (`remote`): framed in the text, full size with a click. */
export function FileImage({ path, alt, remote }: { path: string; alt?: string; remote: RemoteFileSession | null }): ReactNode {
  const { url, error } = useFileImage(path, remote);
  const inLink = useContext(InLinkContext);
  const data = useMemo(() => (url ? parseDataUrl(url) : null), [url]);
  if (url && inLink) return <img src={url} alt={alt ?? ''} className="inline-block h-auto max-w-full rounded-md" data-reply-image="loaded" />;
  if (url && data) {
    const image = { imageId: path, mediaType: data.mediaType, bytes: Math.floor((data.data.length * 3) / 4), url, fileName: basename(path), alt: alt || undefined };
    return (
      <span className="my-2 block" data-reply-image="loaded">
        {/* Keyed by its image, so a new one under the same name gets a frame of its own shape. */}
        <TranscriptImage key={url.length} sessionId="" image={image} variant="reply" />
      </span>
    );
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded bg-card px-1.5 py-0.5 text-ui text-muted" data-tooltip={error ?? undefined} data-reply-image={error ? 'failed' : 'pending'}>
      {error && <ImageOff size={12} className="shrink-0" aria-hidden />}
      <span className="truncate">{alt || basename(path)}</span>
    </span>
  );
}

/**
 * An image in a reply of a session on another computer (`remote`), read by that computer, which gives only images of the
 * session's project and images the session made. `relative`: it takes a path from the session's folder too.
 */
export function RemoteReplyImage({ src, alt, remote, relative }: { src?: string | Blob; alt?: string; remote: RemoteFileSession; relative: boolean }): ReactNode {
  if (typeof src !== 'string') return <ImageAlt alt={alt} />;
  if (/^https?:/i.test(src)) return <WebImage src={src} alt={alt} />;
  const path = replyImageFile(src, { relative });
  return path ? <FileImage path={path} alt={alt} remote={remote} /> : <ImageAlt alt={alt} />;
}

/**
 * An image in a reply (`![chart](/a/chart.png)`): a file on this computer, read through the engine; a relative path is
 * read from the session's folder. One whose address `fileUrlTransform` blocked (a share) arrives with an empty `src`: it
 * shows its alt text, instead of an `<img>` that loads nothing. In a session on another computer, that computer reads it.
 */
export function ReplyImage({ src, alt }: { src?: string | Blob; alt?: string }): ReactNode {
  const remote = useContext(ImageComputerContext);
  const relative = useAsksComputer();
  const folder = useContext(SessionFolderContext);
  if (remote) return <RemoteReplyImage src={src} alt={alt} remote={remote} relative={relative} />;
  const address = replyImageAddress(typeof src === 'string' ? src : undefined, folder);
  if (!address) return <ImageAlt alt={alt} />;
  return 'web' in address ? <WebImage src={address.web} alt={alt} /> : <FileImage path={address.path} alt={alt} remote={null} />;
}
