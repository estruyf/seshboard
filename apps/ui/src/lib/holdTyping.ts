/**
 * Catches what you are still typing when the field you type in goes away by itself, in a field that keeps nothing.
 * Without it the rest of a password would be Seshboard's own single keys (`r` for a reply, then Enter sends it). It goes
 * once you click, press Tab or Esc, or something else takes the focus. Another app in front doesn't count: the focus
 * comes back to it.
 */
export function holdTyping(label: string): void {
  const area = document.createElement('textarea');
  area.setAttribute('aria-label', label);
  area.autocomplete = 'off';
  area.spellcheck = false;
  area.className = 'pointer-events-none fixed top-0 left-0 size-px resize-none opacity-0';
  area.dataset.typingHeld = '';
  const empty = () => (area.value = '');
  area.addEventListener('input', (event) => !(event as InputEvent).isComposing && empty());
  area.addEventListener('compositionend', empty);
  area.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    area.blur();
  });
  area.addEventListener('blur', () => document.activeElement !== area && area.remove());
  document.body.append(area);
  area.focus({ preventScroll: true });
}
