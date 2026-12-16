import { Link2Off } from 'lucide-react';
import { useEffect } from 'react';
import { useLinks } from '../state/linksStore.ts';
import { BlockedError } from './blocked/BlockedFix.tsx';
import { Notice } from './ui/Notice.tsx';

/**
 * Why a `seshboard://` link did nothing. Nothing else changed; it goes away on its own, unless a setting stopped it:
 * then it waits with that setting's switch, which opens the link.
 */
export function LinkError() {
  const error = useLinks((s) => s.error);
  const dismiss = () => useLinks.getState().dismiss();
  useEffect(() => {
    if (!error || error.blocked) return;
    const timer = setTimeout(() => useLinks.getState().dismiss(), 8_000);
    return () => clearTimeout(timer);
  }, [error]);
  if (!error) return null;
  const { blocked, refused } = error;
  // Opening it also takes this away: the link went through.
  const open = () => (refused ? void useLinks.getState().open(refused) : dismiss());
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
      {/* An opaque card under the tinted notice: it floats over the app. */}
      <div className="pointer-events-auto max-w-lg rounded-lg bg-card shadow-lg" data-link-error={blocked ? 'blocked' : ''}>
        {blocked ? (
          <BlockedError reason={blocked} again="Open the link" onAgain={open} onFixed={open} onDismiss={dismiss} />
        ) : (
          <Notice tone="error" icon={<Link2Off size={14} aria-hidden />} onDismiss={dismiss}>
            <p className="font-medium text-text">Couldn't open that link</p>
            <p className="text-muted">{error.message}</p>
          </Notice>
        )}
      </div>
    </div>
  );
}
