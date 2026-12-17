import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { opensFromFrame, TrayCardFrame } from './TrayCardFrame.tsx';

type Props = { children?: ReactNode; onClick?: (event: { stopPropagation(): void }) => void; [key: string]: unknown };

/** The path from the card's root to the first element `pick` matches, through the elements the frame writes out. */
function pathTo(node: ReactNode, pick: (el: ReactElement<Props>) => boolean, path: Array<ReactElement<Props>> = []): Array<ReactElement<Props>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = pathTo(child as ReactNode, pick, path);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Props>(node)) return null;
  const here = [...path, node];
  if (pick(node)) return here;
  return pathTo(node.props.children, pick, here);
}

/** A click on the element at the end of `path`, bubbling up its ancestors as the DOM does, until one stops it. */
function click(path: Array<ReactElement<Props>>): void {
  let stopped = false;
  const event = { stopPropagation: () => void (stopped = true) };
  for (const el of [...path].reverse()) {
    el.props.onClick?.(event);
    if (stopped) return;
  }
}

function card(onOpen: () => void, onCommit: () => void) {
  const props = {
    title: 'Fix the login form',
    onOpen,
    actions: createElement('button', { type: 'button', onClick: onCommit, 'data-job-tray-action': 'commit' }, 'Commit…'),
    children: createElement('span', { 'data-title': true }, 'Fix the login form'),
    data: { 'data-job-tray-card': 'job-1' },
  };
  return { tree: TrayCardFrame(props), html: renderToStaticMarkup(createElement(TrayCardFrame, props)) };
}

describe('a job card in the tray (board 17)', () => {
  it('opens its thread from a click on the card', () => {
    const onOpen = vi.fn();
    const onCommit = vi.fn();
    const { tree } = card(onOpen, onCommit);
    click(pathTo(tree, (el) => el.props['data-job-tray-open'] !== undefined)!);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('runs its own buttons without opening the thread', () => {
    const onOpen = vi.fn();
    const onCommit = vi.fn();
    const { tree } = card(onOpen, onCommit);
    const path = pathTo(tree, (el) => el.props['data-job-tray-action'] === 'commit')!;
    click(path);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    // Its buttons are never inside the card's own button: each is its own focus stop.
    expect(path.some((el) => el.props['data-job-tray-open'] !== undefined)).toBe(false);
  });

  it('is a list item whose button says what it opens, with the card’s buttons beside it', () => {
    const { html } = card(() => {}, () => {});
    expect(html).toMatch(/^<li[^>]*data-job-tray-card="job-1"/);
    expect(html).toContain('<button type="button" aria-label="Open thread: Fix the login form"');
    expect(html).toContain('cursor-pointer');
    // The card's button is empty: the Commit button follows it, not inside it.
    expect(html).toMatch(/data-job-tray-open="true"><\/button>/);
    expect(html).toContain('data-job-tray-action="commit"');
  });
});

describe('a job card in the overview (board 14)', () => {
  // A stand-in for a DOM element: `closest` finds the selector when the click landed in one of `inside`.
  const at = (inside: string | null) => ({ closest: (selector: string) => (inside && selector.split(',').some((s) => s.trim() === inside) ? {} : null) }) as unknown as EventTarget;

  it('opens its thread from a click on its frame, not from its buttons or links', () => {
    expect(opensFromFrame(at(null))).toBe(true);
    expect(opensFromFrame(at('button'))).toBe(false);
    expect(opensFromFrame(at('a'))).toBe(false);
    expect(opensFromFrame(at('[role="button"]'))).toBe(false);
    expect(opensFromFrame(null)).toBe(true);
  });
});
