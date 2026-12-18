import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TrayQuestionFrame } from './TrayQuestionFrame.tsx';

type Props = { children?: ReactNode; [key: string]: unknown };
type Handler = (event: unknown) => void;

const QUESTION = 'Which four highlights should What’s new show for 1.6.0: companions, canvases, the Settings overview, or the fix cards in the conversation?';

/** The path from the card to the first element `pick` matches, through the elements the frame writes out. */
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
  return pick(node) ? here : pathTo(node.props.children, pick, here);
}

/** A click on the element a hook names, bubbling up as the DOM does until a handler stops it. */
function click(tree: ReactNode, hook: string): Array<ReactElement<Props>> {
  const path = pathTo(tree, (el) => el.props[hook] !== undefined)!;
  let stopped = false;
  const event = { stopPropagation: () => void (stopped = true) };
  for (const el of [...path].reverse()) {
    (el.props.onClick as Handler | undefined)?.(event);
    if (stopped) break;
  }
  return path;
}

function card(over: Partial<Parameters<typeof TrayQuestionFrame>[0]> = {}) {
  const calls = { onToggle: vi.fn(), onChoice: vi.fn(), onSee: vi.fn(), onJob: vi.fn(), onDraft: vi.fn(), onOwnAnswer: vi.fn() };
  const props: Parameters<typeof TrayQuestionFrame>[0] = {
    id: 'q1',
    question: QUESTION,
    by: 'Nova asks · 7m',
    face: createElement('i'),
    open: false,
    onToggle: calls.onToggle,
    choices: createElement('button', { type: 'button', onClick: calls.onChoice, 'data-choice': true }, 'Those four'),
    onSee: calls.onSee,
    job: createElement('button', { type: 'button', onClick: calls.onJob, 'data-chip': true }, 'Release notes'),
    draft: '',
    onDraft: calls.onDraft,
    onOwnAnswer: calls.onOwnAnswer,
    busy: false,
    later: false,
    ...over,
  };
  return { calls, tree: TrayQuestionFrame(props), html: renderToStaticMarkup(createElement(TrayQuestionFrame, props)) };
}

const key = (tree: ReactNode, pressed: string, isComposing = false) => {
  const focus = vi.fn();
  const event = { key: pressed, nativeEvent: { isComposing }, preventDefault: vi.fn(), stopPropagation: vi.fn(), currentTarget: { querySelector: () => ({ focus }) } };
  ((tree as ReactElement<Props>).props.onKeyDown as Handler)(event);
  return { ...event, focus };
};

describe('a question’s card in Waiting on you', () => {
  it('shows the context and opens the associated thread without toggling the answer field', () => {
    const openThread = vi.fn();
    const { tree, html, calls } = card({ openThread, context: 'The beta goes out today.' });
    expect(html).toContain('The beta goes out today.');
    click(tree, 'data-job-tray-question-text');
    expect(openThread).toHaveBeenCalledOnce();
    expect(calls.onToggle).not.toHaveBeenCalled();
  });

  it('opens and closes from a click on the card, through a button (so Enter and Space too)', () => {
    const closed = card();
    const path = click(closed.tree, 'data-job-tray-question-open');
    expect(path.at(-1)!.type).toBe('button');
    expect(closed.calls.onToggle).toHaveBeenCalledTimes(1);
    const open = card({ open: true });
    click(open.tree, 'data-job-tray-question-open');
    expect(open.calls.onToggle).toHaveBeenCalledTimes(1);
  });

  it('closed: two lines of the question, all of it in the name and the tooltip, and only its choices', () => {
    const { html } = card();
    expect(html).toContain(`aria-expanded="false" aria-label="${QUESTION}" data-tooltip="${QUESTION}"`);
    expect(html).toContain('line-clamp-2');
    expect(html).toContain('Those four');
    for (const hook of ['data-job-tray-question-see', 'data-chip', 'data-job-tray-question-own']) expect(html).not.toContain(hook);
  });

  it('open: the whole question, See, its job and the answer field', () => {
    const { html } = card({ open: true });
    expect(html).toContain('aria-expanded="true" aria-controls="tray-question-q1"');
    expect(html).not.toContain('line-clamp-2');
    for (const hook of ['data-job-tray-question-see', 'data-chip', 'data-job-tray-question-own', 'data-choice']) expect(html).toContain(hook);
    const bare = card({ open: true, onSee: null, job: null }).html;
    expect(bare).not.toContain('data-job-tray-question-about');
  });

  it('runs its choices, See and the job’s chip without opening or closing', () => {
    const { calls, tree } = card({ open: true });
    for (const [hook, call] of [['data-choice', calls.onChoice], ['data-job-tray-question-see', calls.onSee], ['data-chip', calls.onJob]] as const) {
      const path = click(tree, hook);
      expect(call).toHaveBeenCalledTimes(1);
      // Beside the card's button, never in it.
      expect(path.some((el) => el.props['data-job-tray-question-open'] !== undefined)).toBe(false);
    }
    expect(calls.onToggle).not.toHaveBeenCalled();
  });

  it('closes on Esc, with the focus back on the card, before the session hears the key', () => {
    const { calls, tree } = card({ open: true });
    const esc = key(tree, 'Escape');
    expect(calls.onToggle).toHaveBeenCalledTimes(1);
    expect(esc.stopPropagation).toHaveBeenCalled();
    expect(esc.focus).toHaveBeenCalled();
    key(tree, 'a');
    key(tree, 'Escape', true);
    expect(calls.onToggle).toHaveBeenCalledTimes(1);
    const closed = card();
    expect(key(closed.tree, 'Escape').stopPropagation).not.toHaveBeenCalled();
    expect(closed.calls.onToggle).not.toHaveBeenCalled();
  });

  it('sends your own words trimmed, never an empty answer or a second one', () => {
    const submit = (over: Parameters<typeof card>[0]) => {
      const { calls, tree } = card({ open: true, ...over });
      const form = pathTo(tree, (el) => el.type === 'form')!.at(-1)!;
      (form.props.onSubmit as Handler)({ preventDefault: () => {} });
      return calls.onOwnAnswer;
    };
    expect(submit({ draft: '  Only companions and canvases ' })).toHaveBeenCalledWith('Only companions and canvases');
    expect(submit({ draft: '   ' })).not.toHaveBeenCalled();
    expect(submit({ draft: 'Yes', busy: true })).not.toHaveBeenCalled();
  });
});
