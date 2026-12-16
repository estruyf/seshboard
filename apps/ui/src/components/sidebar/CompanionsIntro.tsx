import { useEffect } from 'react';
import { Bot } from 'lucide-react';
import { useCompanions } from '../../state/companionsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { Button } from '../ui/Button.tsx';

/**
 * Once, after the update that brought companions (#424): a card above the sidebar's footer, as the browser's, that says
 * what one is, with New companion and Got it. Either answer is final (`companionsIntro: 'done'`), and so is having a
 * companion: made from the palette or Settings, the card goes for good.
 */
export function CompanionsIntro() {
  const ask = usePreferences((s) => s.prefs.companionsIntro === 'ask');
  const loaded = useCompanions((s) => s.loaded);
  const has = useCompanions((s) => s.companions.length > 0);
  const done = () => usePreferences.getState().update({ companionsIntro: 'done' });
  useEffect(() => {
    if (ask && has) done();
  }, [ask, has]);
  // Not before the list arrived: a card that flashes and goes for someone who has companions already.
  if (!ask || !loaded || has) return null;
  const open = () => {
    done();
    useCompanions.getState().edit('new');
  };
  return (
    <section aria-label="New: companions" className="mx-3 grid gap-2 rounded-lg bg-text/6 p-3" data-companions-intro>
      <h2 className="flex items-center gap-2 text-ui font-semibold text-text">
        <Bot size={14} aria-hidden className="shrink-0 text-accent-ink" />
        New: companions
      </h2>
      <p className="text-meta text-muted">Make your own companion: an agent you name that starts and follows sessions across your projects, and keeps notes as it goes.</p>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" onClick={open} data-companions-intro-open>
          New companion
        </Button>
        <Button size="sm" onClick={done} data-companions-intro-later>
          Got it
        </Button>
      </div>
    </section>
  );
}
