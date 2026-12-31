import { leftScrolled } from './viewport.ts';

/** Puts the page back at its top when iOS left it scrolled (`leftScrolled`). Called once by each app, before it renders. */
export function keepPageStill(): void {
  const check = () => {
    const viewport = window.visualViewport;
    if (leftScrolled({ scrollY: window.scrollY, layoutHeight: window.innerHeight, viewportHeight: viewport?.height ?? window.innerHeight, scale: viewport?.scale ?? 1 })) window.scrollTo(0, 0);
  };
  // The keyboard closing, or the phone turning, changes the visible part.
  window.visualViewport?.addEventListener('resize', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
}
