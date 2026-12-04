import { AtSign } from 'lucide-react';
import { usePreferences } from '../../state/preferencesStore.ts';
import { Button } from '../ui/Button.tsx';
import { PROJECT_TAGS_INTRO } from './projectTags.ts';

/**
 * Once, after the update that brought project tags (off by default): a card above New session's message box that
 * says what they do, with Turn on and Not now. Either answer is final (`projectTagsIntro: 'done'`); Settings › General ›
 * New sessions has the switch.
 */
export function ProjectTagsIntro() {
  const done = (projectTags: boolean) => usePreferences.getState().update({ projectTags, projectTagsIntro: 'done' });
  return (
    <section aria-label={PROJECT_TAGS_INTRO.title} className="grid shrink-0 gap-2 rounded-lg bg-text/6 p-3" data-project-tags-intro>
      <h2 className="flex items-center gap-2 text-ui font-semibold text-text">
        <AtSign size={14} aria-hidden className="shrink-0 text-accent-ink" />
        {PROJECT_TAGS_INTRO.title}
      </h2>
      <p className="text-meta text-muted">{PROJECT_TAGS_INTRO.detail}</p>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" onClick={() => done(true)} data-project-tags-intro-on>
          Turn on
        </Button>
        <Button size="sm" onClick={() => done(false)} data-project-tags-intro-later>
          Not now
        </Button>
      </div>
    </section>
  );
}
