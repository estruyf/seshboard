import type { CompanionTarget, SharedTabAction, TabMode } from '@seshboard/protocol/companion-client';

export type ShareRequest = { type: 'tabSharing'; tabId: number } & (
  | { action: 'status'; url?: string }
  | { action: 'stop'; id: string }
  | { action: 'group'; id: string; enabled: boolean }
  | { action: 'level'; id: string; mode: TabMode }
  | { action: 'share'; target: CompanionTarget; label: string; url: string; mode: TabMode; shareOpened?: boolean }
);
export type ShareReply = { label: string | null; id?: string; target?: CompanionTarget; mode?: TabMode; since?: number; lastRead?: number; openShare?: boolean; shareOpened?: boolean; networkError?: string; suggested?: { sessionId: string; label: string }; error?: string };
export const openedTabOrigins = ['http://*/*', 'https://*/*'];
/** Firefox asks for user scripts and site access at runtime. */
export function scriptPermissions(origin: string) {
  const site = new URL(origin);
  return { permissions: ['userScripts'], origins: [`${site.protocol}//${site.hostname}/*`] };
}

export type PageCommand = { tool: 'attach'; mode: TabMode } | { tool: 'level'; mode: TabMode } | { tool: 'read' | 'snapshot'; offset: number } | SharedTabAction;

/** Injected as a standalone function. Refs stay in the isolated world, never in the page's markup. */
export function sharedPage(id: string, origin: string, command: PageCommand): { text: string; error: boolean } | null {
  if (location.origin !== origin || !document.body) return null;
  const ok = (text: string) => ({ text, error: false });
  const fail = (text: string) => ({ text, error: true });
  const world: typeof globalThis & { seshboardShare?: { id: string; mode: TabMode; refs: Map<string, HTMLElement>; next: number } } = globalThis;
  if (command.tool === 'attach') {
    world.seshboardShare = { id, mode: command.mode, refs: new Map(), next: 0 };
    window.addEventListener('pagehide', () => delete world.seshboardShare, { once: true });
    return ok('');
  }
  const share = world.seshboardShare;
  if (share?.id !== id) return null;
  if (command.tool === 'level') {
    share.mode = command.mode;
    share.refs.clear();
    return ok('');
  }
  const visible = (node: HTMLElement) => node.isConnected && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const restricted = (node: HTMLElement) => node instanceof HTMLInputElement && ['password', 'file', 'hidden'].includes(node.type);
  const heading = document.title.slice(0, 300);
  if (command.tool === 'snapshot') {
    const lines = [heading];
    share.refs.clear();
    const controls = 'a[href],button,textarea,input,select,[role="button"],[contenteditable="true"]';
    for (const node of document.querySelectorAll<HTMLElement>(`h1,h2,h3,h4,h5,h6,${controls}`)) {
      if (!visible(node) || restricted(node)) continue;
      const ref = share.mode === 'control' && node.matches(controls) && !node.matches(':disabled') ? `${id}:${++share.next}` : '';
      if (ref) share.refs.set(ref, node);
      const label = node.getAttribute('aria-label') || node.getAttribute('placeholder') || '';
      const text = node instanceof HTMLTextAreaElement ? node.value : node.innerText;
      lines.push(`${ref ? `[${ref}] ` : ''}${node.localName}: ${[label, text.trim()].filter(Boolean).join(' ').slice(0, 1000)}`);
      if (lines.length >= 200) break;
    }
    return ok(lines.join('\n').slice(0, 20000));
  }
  if (command.tool === 'read') {
    const text = document.body.innerText;
    const end = command.offset + 20000;
    return ok(`${heading}\n${text.length} characters${end < text.length ? `, next offset ${end}` : ''}\n${text.slice(command.offset, end)}`);
  }
  if (share.mode !== 'control') return fail('This tab is read-only.');
  const press = (node: HTMLElement, key: string) => {
    if (key.length !== 1 && !['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) return fail('Unsupported key.');
    const event = { key, bubbles: true, cancelable: true };
    const allowed = node.dispatchEvent(new KeyboardEvent('keydown', event));
    // Synthetic key events call page handlers but don't trigger the browser's editing defaults.
    if (allowed && visible(node) && !restricted(node)) {
      if (key === 'Tab') {
        const fields = [...document.querySelectorAll<HTMLElement>('input,textarea,button,select,a[href],[contenteditable="true"],[tabindex]')]
          .filter((field) => field.tabIndex >= 0 && visible(field) && !restricted(field) && !field.matches(':disabled'));
        fields[(fields.indexOf(node) + 1) % fields.length]?.focus();
      } else if (key === 'Enter' && node instanceof HTMLInputElement) node.form?.requestSubmit();
      else if (key === 'Enter' && node.matches('button,a[href]')) node.click();
      else if ((node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) && !node.readOnly && node.selectionStart !== null && node.selectionEnd !== null) {
        const start = node.selectionStart;
        const end = node.selectionEnd;
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
          const caret = key === 'ArrowLeft' ? Math.max(0, start - 1) : end + 1;
          node.setSelectionRange(caret, caret);
        } else if (key.length === 1 || key === 'Backspace' || key === 'Enter') {
          const deleting = key === 'Backspace';
          const data = deleting ? '' : key === 'Enter' ? '\n' : key;
          node.setRangeText(data, deleting && start === end ? Math.max(0, start - 1) : start, end, 'end');
          node.dispatchEvent(new InputEvent('input', { bubbles: true, data, inputType: deleting ? 'deleteContentBackward' : 'insertText' }));
        }
      }
    }
    node.dispatchEvent(new KeyboardEvent('keyup', event));
    return ok(`Sent ${key} to the page.`);
  };
  if (command.tool === 'press') {
    const node = document.activeElement;
    if (!(node instanceof HTMLElement) || restricted(node) || !visible(node)) return fail('Focus an available field first.');
    return press(node, command.key);
  }
  if (command.tool !== 'click' && command.tool !== 'type') return fail('Unsupported tab action.');
  const node = share.refs.get(command.ref);
  if (!node || !visible(node) || restricted(node) || node.matches(':disabled')) return fail('Element unavailable. Take another snapshot.');
  node.focus();
  if (!visible(node) || restricted(node)) return fail('The element changed. Take another snapshot.');
  if (command.tool === 'click') {
    node.click();
    return ok('Clicked the element.');
  }
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
    if (node.readOnly || (node instanceof HTMLInputElement && !['text', 'search', 'email', 'tel', 'url', 'number'].includes(node.type))) return fail('Choose an editable text field.');
    const prototype = node instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    // Use the native setter so controlled fields notice the following input event.
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (!setter) return fail('The field cannot be edited.');
    setter.call(node, command.text);
  } else if (node.isContentEditable) node.textContent = command.text;
  else return fail('Choose an editable text field.');
  node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: command.text }));
  node.dispatchEvent(new Event('change', { bubbles: true }));
  return command.submit ? press(node, 'Enter') : ok('Updated the field.');
}
