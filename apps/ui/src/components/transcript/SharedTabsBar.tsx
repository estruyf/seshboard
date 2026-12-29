import { Globe, LoaderCircle } from 'lucide-react';
import { Button } from '../ui/Button.tsx';
import { useSharedTabs } from './useSharedTabs.ts';

/** The tabs of your own browser this session may use, over the conversation (the Access panel lists them too). */
export function SharedTabsBar({ sessionId }: { sessionId: string }) {
  const { tabs, stopping, stopSharing } = useSharedTabs(sessionId);
  if (!tabs.length) return null;
  const full = tabs.filter((tab) => tab.mode === 'control').length;
  const mode = !full ? 'Read only' : full === tabs.length ? 'Full control' : `${full} full control, ${tabs.length - full} read only`;
  const details = tabs.map((tab) => `${tab.origin}: ${tab.mode === 'control' ? 'Full control' : 'Read only'}`);
  return (
    <div data-shared-tabs={tabs.length}
      className={`flex shrink-0 items-center gap-1.5 px-6 py-1 text-ui @max-[500px]:px-3 ${full ? 'bg-accent/15 text-accent-ink' : 'bg-text/6 text-muted'}`}>
      <div role="status" data-tooltip={details.join('\n')} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
        <Globe size={14} aria-hidden className="shrink-0" />
        <span>{tabs.length === 1 ? 'Shared tab' : `${tabs.length} shared tabs`}</span>
        <span className="min-w-0 flex-1 truncate text-text">{tabs.map((tab) => tab.origin).join(', ')}</span>
        <span className="font-semibold">{mode}</span>
      </div>
      <Button size="sm" className="shrink-0" data-stop-sharing
        data-tooltip="Stop sharing all browser tabs with this session. The tabs stay open."
        disabled={stopping} aria-busy={stopping} onClick={() => void stopSharing()}
        icon={stopping ? <LoaderCircle size={14} aria-hidden className="animate-spin" /> : undefined}>
        {stopping ? 'Stopping…' : tabs.length === 1 ? 'Stop sharing' : 'Stop sharing all'}
      </Button>
    </div>
  );
}
