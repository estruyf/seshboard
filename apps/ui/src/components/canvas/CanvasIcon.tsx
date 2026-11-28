import { canvasInitial } from './canvasPanel.ts';

/**
 * A canvas's mark on the rails, in the Canvases list and in Settings: its letter in a circle, in the text colour, so it
 * follows light and dark and the selected state.
 */
export function CanvasIcon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-current text-[10px] leading-none font-bold" style={{ width: size, height: size }} aria-hidden data-canvas-icon="letter">
      {canvasInitial(name)}
    </span>
  );
}
