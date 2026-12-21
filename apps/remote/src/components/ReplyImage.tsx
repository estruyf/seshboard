import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { sessionFileKind } from '@seshboard/protocol/remote-client';
import { FileImageContext, FileOpenerContext, pathFrom } from './fileOpener.ts';
import { VisualResizedContext } from './PhoneVisual.tsx';
import { useNear } from './useNear.ts';

/**
 * An image in Claude's text (`![chart](/…/chart.png)`), read by the computer once it is near the view. The computer gives
 * only images of the session's project and images the session made; for another, or on a computer that reads no files,
 * the alt text shows. A tap opens it in a sheet (not an SVG: the sheet has its source).
 */
export function ReplyImage({ path: written, alt }: { path: string; alt: string }) {
  const images = useContext(FileImageContext);
  const opener = useContext(FileOpenerContext);
  const path = pathFrom(opener?.baseDir, written);
  const resized = useContext(VisualResizedContext);
  const ref = useRef<HTMLSpanElement>(null);
  const near = useNear(ref);
  const [state, setState] = useState<{ path: string; url: string | null; failed: boolean }>(() => ({ path, url: images?.peek(path) ?? null, failed: false }));
  const { url, failed } = state.path === path ? state : { url: null, failed: false };
  useEffect(() => {
    if (!images || !near) return;
    let live = true;
    images.load(path).then(
      (url) => live && setState({ path, url, failed: false }),
      // One that showed before stays while the computer is away.
      () => live && setState((was) => (was.path === path && was.url ? was : { path, url: null, failed: true })),
    );
    return () => {
      live = false;
    };
  }, [images, path, near]);
  useLayoutEffect(resized, [resized, url, failed]);

  const name = alt || path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  if (!images) return <span ref={ref} className="text-muted">[{name}]</span>;
  const picture = url && <img src={url} alt={name} onLoad={resized} className="max-h-96 max-w-full rounded-lg border border-border" />;
  return (
    <span ref={ref} className="block" data-remote-reply-image={url ? 'loaded' : failed ? 'failed' : 'pending'}>
      {picture ? (
        opener && sessionFileKind(path) === 'image' ? (
          <button type="button" onClick={() => opener.open(path)} aria-label={`${name}: show full size`} className="block max-w-full">
            {picture}
          </button>
        ) : (
          picture
        )
      ) : failed ? (
        <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-code px-1.5 py-0.5 text-ui text-muted">
          <ImageOff className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{name}</span>
        </span>
      ) : (
        <span role="img" aria-label={name} className="block h-40 w-full max-w-72 animate-pulse rounded-lg bg-code" />
      )}
    </span>
  );
}
