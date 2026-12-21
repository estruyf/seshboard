import { ChevronRight } from 'lucide-react';
import { useContext, useId, useState, type ReactNode } from 'react';
import { Button } from '../ui/Button.tsx';
import { PromptExpansionContext } from './ClampedPrompt.tsx';

/**
 * Where a conversation was compacted: one quiet line, with the summary Claude goes on from behind a click. Claude Code
 * wrote that summary, not you, so it is no message and has none of a message's actions. The view keeps which ones are
 * open (`PromptExpansionContext`), since a row that scrolls away forgets its own state.
 */
export function CompactedLine({ itemKey, label, children }: { itemKey: string; label: string; /** The summary. */ children: ReactNode }) {
  const expansion = useContext(PromptExpansionContext);
  const [ownOpen, setOwnOpen] = useState(false);
  const open = expansion ? expansion.isOpen(itemKey) : ownOpen;
  const summaryId = useId();
  return (
    <div data-compacted>
      <div className="flex justify-center">
        <Button
          variant="quiet"
          size="sm"
          icon={<ChevronRight size={12} className={`text-faint transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />}
          aria-expanded={open}
          aria-controls={open ? summaryId : undefined}
          data-tooltip={open ? 'Hide the summary' : 'Show the summary Claude goes on from'}
          onClick={() => (expansion ? expansion.toggle(itemKey) : setOwnOpen((o) => !o))}
          data-compacted-toggle
        >
          <span className="text-meta">{label}</span>
        </Button>
      </div>
      {open && (
        <div id={summaryId} className="mt-1.5 rounded-xl bg-text/6 px-4 py-3 text-body select-text [overflow-wrap:anywhere]" data-compacted-summary>
          {children}
        </div>
      )}
    </div>
  );
}
