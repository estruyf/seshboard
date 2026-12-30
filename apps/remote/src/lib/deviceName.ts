/** A guess at a name for the device; it can be changed before pairing. */
export function suggestedName(): string {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return 'iPhone';
  // iPadOS Safari says it's a Mac; only the touch screen gives it away.
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(agent)) return 'Android phone';
  if (/Macintosh/.test(agent)) return 'Mac browser';
  if (/Windows/.test(agent)) return 'Windows browser';
  return 'Phone';
}
