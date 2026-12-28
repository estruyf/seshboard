/**
 * Catches what you are still typing when the field you type in goes away by itself, in a field that keeps nothing.
 * Without it the rest of a password would be Seshboard's own single keys (`r` for a reply, then Enter sends it). It goes
 * once you click, press Esc, or something else takes the focus. Tab stays in it: in a login the password comes after it.
 * Another app in front doesn't count: the focus comes back to it.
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
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || (event.key !== 'Escape' && event.key !== 'Tab')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') area.blur();
  });
  area.addEventListener('blur', () => document.activeElement !== area && area.remove());
  document.body.append(area);
  area.focus({ preventScroll: true });
}
