import { RemoteText } from '../computers/RemoteText.tsx';

/**
 * A release's notes (`UpdateState.releaseNotes`, Markdown). They come from the release feed, so they go through the
 * renderer for text from elsewhere: raw HTML shows as text, an image only as its alt text, and only web links are links.
 *
 * The box takes the width it is given, so its scrollbar is at the edge; only the text in it keeps a readable line.
 */
export function ReleaseNotes({ notes, className = '', ...rest }: { notes: string; className?: string } & { [data: `data-${string}`]: string | boolean | undefined }) {
  return (
    <div className={`overflow-y-auto text-muted ${className}`} role="region" aria-label="Release notes" tabIndex={0} {...rest}>
      <div className="max-w-[80ch] [overflow-wrap:anywhere] [&_.markdown]:text-ui [&_.markdown>:first-child]:mt-0 [&_.markdown>:last-child]:mb-0 [&_:is(h1,h2,h3,h4,h5,h6,strong)]:text-text [&_:is(h1,h2)]:text-body [&_h3]:text-ui">
        <RemoteText text={notes} />
      </div>
    </div>
  );
}
