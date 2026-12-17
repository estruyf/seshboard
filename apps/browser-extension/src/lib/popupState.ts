import type { TabMode } from '@seshboard/protocol/companion-client';
import type { TargetOption } from './payload.ts';
import type { ShareReply } from './sharedPage.ts';

export type PopupMode = 'send' | 'share';
export type Send = { kind: 'idle' | 'sending' | 'sent' } | { kind: 'failed'; message: string };

/** An active grant never makes the popup start on the change-access form. */
export function initialMode(saved: string | null, shared: boolean): PopupMode {
  return !shared && saved === 'share' ? 'share' : 'send';
}

/** Keep the requesting session selectable even if it fell out of the recent sessions list. */
export function withRequester(options: TargetOption[], suggested: ShareReply['suggested']): TargetOption[] {
  if (!suggested || options.some((option) => option.value === `session:${suggested.sessionId}`)) return options;
  return [{
    value: `session:${suggested.sessionId}`, label: suggested.label, detail: 'Opened this tab', tag: null,
    group: 'sessions', target: { kind: 'session', sessionId: suggested.sessionId },
  }, ...options];
}

/** The single action below the currently visible options. */
export function mainAction(mode: PopupMode, chosen: TargetOption | null, send: Send, hasContent: boolean, busy: boolean, share: ShareReply | null, level: TabMode) {
  const disabled = busy || send.kind === 'sending' || send.kind === 'sent';
  if (mode === 'share' && share?.target) {
    return { label: 'Change sharing', disabled: disabled || share.target.kind === 'new' || share.mode === level };
  }
  if (!chosen) return { label: 'Choose a session', disabled: true };
  if (mode === 'share') {
    return { label: chosen.group === 'new' ? 'Start a session and share' : `Share with ${chosen.label}`, disabled };
  }
  const label = chosen.group === 'new' ? 'Start a session with this page' : `Send to ${chosen.label}`;
  return { label: send.kind === 'sending' ? 'Sending…' : send.kind === 'sent' ? 'Sent' : label, disabled: disabled || !hasContent };
}

/** The checkbox is unavailable on pages with no captured errors. */
export function consoleRow(count: number) {
  return { disabled: count === 0, detail: count === 0 ? 'none on this page' : `${count} ${count === 1 ? 'error' : 'errors'}` };
}

function elapsed(start: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

/** A draft is not a live grant. Never report a read until the document returned one. */
export function sharingCard(share: ShareReply | null, now: number) {
  if (!share?.target || !share.mode) return null;
  const pending = share.target.kind === 'new';
  const control = share.mode === 'control';
  const level = control ? 'Full control' : 'Read only';
  const read = share.lastRead === undefined ? '' : ` Last read ${elapsed(share.lastRead, now)} ago.`;
  return {
    pending,
    detail: !pending && share.since !== undefined ? `${level} · ${elapsed(share.since, now)}` : level,
    description: pending ? 'Start the session in Seshboard within five minutes. No access until you start.'
      : control ? 'The agent can click, type and run scripts on this page.' : `The agent reads this page live.${read}`,
    change: control ? 'Back to read only' : 'Allow full control',
  };
}
