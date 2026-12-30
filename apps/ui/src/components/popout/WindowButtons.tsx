import { PictureInPicture2, SquareArrowDownLeft, X } from 'lucide-react';
import { currentPlatform } from '../../lib/platform.ts';
import { popOut, popoutSession } from '../../state/popoutsStore.ts';
import { Button } from '../ui/Button.tsx';

/** Room for the traffic lights at the start of a pop-out's header (macOS). */
export function TrafficLightRoom() {
  return popoutSession !== null && currentPlatform() === 'darwin' ? <span className="w-11 shrink-0" aria-hidden /> : null;
}

/** A session's header button that shows it in a window of its own. */
export function PopOutButton({ sessionId }: { sessionId: string }) {
  return (
    <Button
      variant="quiet"
      iconOnly
      icon={<PictureInPicture2 size={15} aria-hidden />}
      data-open-in-new-window
      onClick={() => popOut(sessionId)}
      aria-label="Pop out session"
      shortcut="session.new-window"
      className="no-drag shrink-0 @max-[420px]:hidden"
    />
  );
}

/** The end of a pop-out's header: back to the main window, and close the window. */
export function PopoutWindowButtons() {
  return (
    <>
      <Button
        variant="quiet"
        iconOnly
        icon={<SquareArrowDownLeft size={15} aria-hidden />}
        data-move-to-main-window
        onClick={() => window.seshboard?.popIn()}
        data-tooltip="Move back to main window"
        aria-label="Move back to main window"
        className="no-drag shrink-0"
      />
      <Button
        variant="quiet"
        iconOnly
        icon={<X size={15} />}
        data-close-window
        onClick={() => window.close()}
        data-tooltip="Close window (the session keeps running)"
        aria-label="Close window"
        className="no-drag shrink-0"
      />
    </>
  );
}
