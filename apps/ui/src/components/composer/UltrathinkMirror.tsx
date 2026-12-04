import { useLayoutEffect, useRef, type RefObject } from 'react';
import { CircleDot, File, Folder, GitPullRequest, MessageSquare } from 'lucide-react';
import type { MessageMark } from './messageMarks.ts';
import type { TagLook } from './tags.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon, useProjectColor } from '../ProjectIcon.tsx';

/**
 * The message drawn under its own text box, so the word ultrathink and a slash command at the start can have a
 * colour: a textarea can't colour part of its text. The command only changes colour, never weight, so each character
 * keeps the width the box gives it. While this shows, the box's own text is transparent (its caret, selection and spell check stay), so each
 * character sits where the box has it. It wraps like the box does: same type and padding (`className`), and the box's
 * width without its scrollbar. It follows the box's scroll.
 *
 * The scroll offset and the scrollbar's width are written straight to the element, not through state, so they are in
 * the same frame as the box's own scroll (state would paint the old offset first).
 */
export function UltrathinkMirror({ text, parts, textarea, className, disabled, tagLooks }: { text: string; parts: MessageMark[]; textarea: RefObject<HTMLTextAreaElement | null>; className: string; disabled?: boolean; tagLooks?: ReadonlyMap<string, TagLook> }) {
  const lines = useRef<HTMLDivElement>(null);
  const sync = () => {
    const el = textarea.current;
    const inner = lines.current;
    if (!el || !inner) return;
    // The margin leaves the room the box's scrollbar takes, in the box's own (fractional) layout units.
    inner.style.marginRight = `${el.offsetWidth - el.clientWidth}px`;
    inner.style.transform = `translateY(${-el.scrollTop}px)`;
  };
  // Kept current for the listeners below, which are set up once.
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    const run = () => syncRef.current();
    el.addEventListener('scroll', run);
    const observer = new ResizeObserver(run);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', run);
      observer.disconnect();
    };
  }, [textarea]);
  // Typing changes the height and the scroll position without a scroll event.
  useLayoutEffect(sync, [text]);
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 overflow-hidden ${disabled ? 'opacity-60' : ''}`} data-ultrathink-mirror>
      <div ref={lines} className={`break-words whitespace-pre-wrap text-text ${className}`}>
        {parts.map((part, i) =>
          part.mark === 'ultrathink' ? (
            <span key={i} className="ultrathink-word" data-ultrathink-word>
              {part.text}
            </span>
          ) : part.mark === 'tag' ? (
            <TagPill key={i} token={part.text} look={tagLooks?.get(part.text)} />
          ) : part.mark === 'command' ? (
            <span key={i} className="text-accent-ink" data-command-mark>
              {part.text}
            </span>
          ) : (
            part.text
          ),
        )}
        {/* A last empty line has no height of its own. */}
        {text.endsWith('\n') && '​'}
      </div>
    </div>
  );
}

const TAG_ICONS = { file: File, folder: Folder, session: MessageSquare, issue: CircleDot, pr: GitPullRequest } as const;

/**
 * A tag as a pill: an icon over its `@` or `#` (the sign stays, see-through, so every letter keeps its place in the
 * box) and a colour by kind. A project has its own icon and colour, a session the link colour, a file or an issue a
 * neutral tint. The icon starts where the sign does. The rest of the tag is drawn a few pixels to the right (more
 * after a `#`, which is narrower than the icon), and the pill's tint reaches that far: a gap, with no letter in the
 * box moved.
 */
function TagPill({ token, look }: { token: string; look: TagLook | undefined }) {
  const root = look?.kind === 'project' ? (look.root ?? null) : null;
  const project = useProjects((s) => (root ? s.projects.get(root) : undefined));
  const color = useProjectColor(project, root);
  const tint = root && color ? `color-mix(in srgb, ${color} 22%, transparent)` : look?.kind === 'session' ? 'color-mix(in srgb, var(--color-link) 15%, transparent)' : 'color-mix(in srgb, var(--color-text) 10%, transparent)';
  const shift = token[0] === '#' ? 4 : 1;
  const Icon = look && look.kind !== 'project' ? TAG_ICONS[look.kind] : null;
  const size = token[0] === '#' ? 9 : 10;
  return (
    <span
      className={`rounded-sm ${look?.kind === 'session' ? 'text-link' : 'text-text'}`}
      style={{ backgroundColor: tint, boxShadow: `0 0 0 2px ${tint}, ${shift + 2}px 0 0 0 ${tint}` }}
      data-tag-pill={token}
      data-tag-kind={look?.kind}
    >
      <span className="relative">
        <span className="text-transparent">{token[0]}</span>
        <span className="absolute top-0 bottom-0 left-0 flex items-center">
          {root ? <ProjectIcon project={project} root={root} size={size} /> : Icon ? <Icon size={size} strokeWidth={2.25} /> : <span>{token[0]}</span>}
        </span>
      </span>
      <span className="relative" style={{ left: shift }}>
        {token.slice(1)}
      </span>
    </span>
  );
}
