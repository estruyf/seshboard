import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useWhatsNew } from '../../state/whatsNewStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { imageOf, QUESTIONS, RELEASES, welcome } from './content.ts';
import { whatsNewOnStart, type WhatsNewView } from './whatsNew.ts';

/**
 * What's new (docs/releasing.md): on the first start of a release, its highlights, and the welcome tour on a new
 * install; the palette's What's new opens it again. Mounted once in the main window.
 */
export function WhatsNewHost() {
  const view = useWhatsNew((s) => s.view);
  useEffect(() => {
    const info = window.seshboard?.appInfo;
    if (!info) return;
    const { whatsNewSeen, welcomeShown } = usePreferences.getState().prefs;
    const shown = whatsNewOnStart({ version: info.version, dev: info.dev, seen: whatsNewSeen, welcomeShown, releases: RELEASES, welcome: welcome() });
    if (shown) useWhatsNew.getState().open(shown);
  }, []);
  return view ? <WhatsNewDialog view={view} /> : null;
}

/** One highlight per page: its picture, title and a few sentences, with Back, Next and Done. ← and → turn pages. */
function WhatsNewDialog({ view }: { view: WhatsNewView }) {
  const [index, setIndex] = useState(0);
  const next = useRef<HTMLButtonElement>(null);
  const pages = view.highlights;
  const page = pages[index]!;
  const last = index === pages.length - 1;
  const image = imageOf(page.image);
  const question = page.question ? QUESTIONS[page.question] : undefined;
  const asks = question?.applies() ? question : null;
  // Seen, whichever way it closes: the next start shows nothing until the next release.
  const close = () => {
    usePreferences.getState().update({ whatsNewSeen: window.seshboard?.appInfo.version ?? view.version, welcomeShown: true });
    useWhatsNew.getState().close();
  };
  const go = (to: number) => setIndex(Math.max(0, Math.min(pages.length - 1, to)));
  const answer = (yes: boolean) => {
    asks?.answer(yes);
    if (last) close();
    else go(index + 1);
  };
  return (
    <Dialog
      title={view.kind === 'welcome' ? 'Welcome to Seshboard' : `What’s new in ${view.version}`}
      icon={<Sparkles size={16} aria-hidden />}
      width="lg"
      onClose={close}
      initialFocus={next}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') go(index + 1);
        if (event.key === 'ArrowLeft') go(index - 1);
      }}
      footerStart={
        pages.length > 1 && (
          <span className="text-meta text-muted tabular-nums" aria-live="polite" data-whats-new-page={index + 1}>
            {index + 1} of {pages.length}
          </span>
        )
      }
      footer={
        <>
          {index > 0 && (
            <Button onClick={() => go(index - 1)} data-whats-new-back>
              Back
            </Button>
          )}
          {!asks && (
            <Button ref={next} variant="primary" onClick={() => (last ? close() : go(index + 1))} data-whats-new-next={last ? 'done' : 'next'}>
              {last ? 'Done' : 'Next'}
            </Button>
          )}
        </>
      }
      data-whats-new={view.kind}
    >
      <div className="grid gap-4">
        {image && (
          <picture className="block overflow-hidden rounded-lg border border-edge">
            <source media="(prefers-color-scheme: dark)" srcSet={image.dark} />
            {/* Capped, so the title and the sentences stay in view without scrolling. */}
            <img src={image.light} alt="" className="block max-h-[min(42vh,360px)] w-full object-cover object-left-top" />
          </picture>
        )}
        <div className="grid gap-1.5">
          <h3 className="text-title font-semibold" data-whats-new-title>
            {page.title}
          </h3>
          <p className="text-body text-muted">{page.text}</p>
        </div>
        {asks && (
          <div className="grid gap-2 rounded-lg bg-text/6 px-3 py-2.5" data-whats-new-question={page.question}>
            <p className="text-ui text-text">{asks.ask}</p>
            <div className="flex flex-wrap gap-1.5">
              <Button ref={next} variant="primary" size="sm" onClick={() => answer(true)} data-whats-new-yes>
                {asks.yes}
              </Button>
              <Button size="sm" onClick={() => answer(false)} data-whats-new-no>
                {asks.no}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
