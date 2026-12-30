import type { RemoteCanvas } from './remote.ts';

/*
 * What a phone and a paired computer say about a canvas that runs on another computer (docs/canvases.md, On another
 * device), in the same words on both. Pure, with tests.
 */

export interface CanvasProblem {
  title: string;
  line: string;
  /** Whether asking again from here can help; else it is done on that computer. */
  retry: boolean;
}

/** Why a canvas doesn't open, by what its computer answered. */
export function canvasProblem(error: { code?: string; message: string }, name: string, computer: string): CanvasProblem {
  switch (error.code) {
    case 'UNTRUSTED':
      return { title: `Trust ${name} on ${computer} first`, line: `A canvas is code that runs on ${computer}. Open it in Seshboard there, look at it and choose Trust. Then it opens here too.`, retry: false };
    case 'HELD':
      return { title: `${name} is stopped`, line: `It was stopped on ${computer}. Start it again in Seshboard there.`, retry: false };
    case 'NEEDS_PROJECT':
      return { title: `${name} needs a project`, line: `Open it in Seshboard on ${computer} and pick the project it works on.`, retry: false };
    case 'NOT_FOUND':
      return { title: `${name} isn’t there any more`, line: `It was removed on ${computer}, or this chat no longer has it.`, retry: true };
    case 'METHOD_NOT_FOUND':
      return { title: `Update Seshboard on ${computer}`, line: 'The version there can’t show its canvases on another device yet.', retry: false };
    default:
      return { title: `${name} didn’t open`, line: error.message, retry: true };
  }
}

/** A canvas that ended while it was open, from the computer's list; null while it runs. */
export function canvasEnded(canvas: RemoteCanvas | null, computer: string): { line: string; retry: boolean } | null {
  if (!canvas) return { line: `This canvas was removed on ${computer}.`, retry: false };
  if (canvas.held) return { line: `This canvas was stopped on ${computer}. Start it again there.`, retry: false };
  if (!canvas.trusted) return { line: `This canvas changed. Trust it again on ${computer}.`, retry: false };
  if (canvas.state === 'failed') return { line: `This canvas stopped on ${computer}${canvas.error ? `: ${canvas.error.split('\n')[0]}` : ' because of an error'}.`.replace(/\.\.$/, '.'), retry: true };
  if (canvas.state === 'stopped') return { line: `This canvas stopped on ${computer}.`, retry: true };
  return null;
}

/** The line under a canvas's name in the list. */
export function canvasRowLine(canvas: RemoteCanvas, computer: string): string {
  if (canvas.needsProject) return `Pick its project on ${computer} first`;
  if (!canvas.trusted) return `Trust it on ${computer} first`;
  if (canvas.held) return `Stopped on ${computer}`;
  return [canvas.project, canvas.description].filter(Boolean).join(' · ') || `On ${computer}`;
}
