import { Monitor } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ProjectIcon as Icon, ProjectInfo } from '@seshboard/protocol/client';
import { basename } from '../lib/format.ts';
import { accentFromPixels, letterColor } from '../lib/projectColor.ts';
import { isQuestionsFolder } from '../lib/questions.ts';
import { companionOfFolder } from '../state/companions.ts';
import { useCompanions } from '../state/companionsStore.ts';
import { CompanionAvatar } from './companions/CompanionAvatar.tsx';
import { useAvatarState } from './companions/useCompanionFace.ts';
import { usePreferences } from '../state/preferencesStore.ts';
import { useComputers } from '../state/computersStore.ts';
import { useProjects } from '../state/projectsStore.ts';
import { useThemes } from '../state/themeStore.ts';
import { useComputerTint } from './computers/ComputerChip.tsx';
import { ProjectTileView } from './ProjectTileView.tsx';

/** Sampled icon colours by icon (null: no clear colour), so each icon is drawn and read once. */
const iconColors = new Map<string, Promise<string | null>>();

/** The cache key of an icon: its picture or its emoji. */
const iconKey = (icon: Icon) => (icon.kind === 'image' ? icon.dataUrl : `emoji:${icon.value}`);

/** Draws an image or emoji icon small and reads the colour it shows. */
function sampleIcon(icon: Icon): Promise<string | null> {
  const key = iconKey(icon);
  let color = iconColors.get(key);
  if (!color) {
    color = (async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      if (icon.kind === 'image') {
        const img = new Image();
        img.src = icon.dataUrl;
        await img.decode();
        ctx.drawImage(img, 0, 0, 32, 32);
      } else {
        ctx.font = '28px "Apple Color Emoji", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(icon.value, 16, 17);
      }
      return accentFromPixels(ctx.getImageData(0, 0, 32, 32).data);
    })().catch(() => null);
    iconColors.set(key, color);
  }
  return color;
}

/**
 * The colour a project's icon shows, for borders and glows that point at it: the letter tile's
 * colour, or the main colour of its image or emoji (the name's colour when that has none). Null
 * without a folder, and for quick questions, which have no project colour. `name`: a project on another computer's, whose
 * `root` is only a key.
 */
export function useProjectColor(project: ProjectInfo | undefined, root: string | null, name?: string): string | null {
  const question = useProjects((s) => isQuestionsFolder(root, s.questionsDirs) || companionOfFolder(root, s.companionFolders) !== null);
  const there = useComputers((s) => (root ? s.icons.get(root) : undefined));
  const icon = project?.icon ?? there ?? null;
  // Compared by key: the projects list comes back as new objects on every reload.
  const key = icon ? iconKey(icon) : null;
  const [sampled, setSampled] = useState<{ key: string; color: string | null } | null>(null);
  useEffect(() => {
    if (!icon || !key) return;
    let cancelled = false;
    void sampleIcon(icon).then((color) => !cancelled && setSampled({ key, color }));
    return () => {
      cancelled = true;
    };
  }, [key]);
  // Minimal mode draws no coloured frames, and Project colours off or a monochrome theme no project colours: callers
  // then draw their neutral look.
  const minimal = usePreferences((s) => s.prefs.minimalMode);
  const colored = usePreferences((s) => s.prefs.projectColors);
  const monochrome = useThemes((s) => s.active.entry.file.monochrome === true);
  if (!root || question || minimal || !colored || monochrome) return null;
  const fallback = letterColor(name ?? project?.name ?? basename(root));
  return (key && sampled?.key === key ? sampled.color : null) ?? fallback;
}

/**
 * A project's icon: its image, its emoji, or its first letter on a coloured tile (`letters={2}`: two, for a project on
 * another computer without an icon). Quick questions have their own, in neutral colours. `remote` marks a
 * project on another computer (named by `name`, its `root` is only a key, `remoteProjectKey`, which finds the icon that computer sent): a 13px badge with a monitor at the bottom
 * right, where it shows next to this computer's sessions and projects. As that computer's id, the badge takes its
 * colour; `true` leaves the colour to an element around it (`useComputerTint`).
 */
export function ProjectIcon({ project, root, size = 14, name: given, remote = false, letters = 1 }: { project: ProjectInfo | undefined; root: string; size?: number; name?: string; remote?: boolean | string; letters?: 1 | 2 }) {
  if (remote) return <RemoteProjectIcon root={root} size={size} name={given} letters={letters} computerId={typeof remote === 'string' ? remote : undefined} />;
  return <ProjectTile project={project} root={root} size={size} name={given} letters={letters} />;
}

function RemoteProjectIcon({ root, size, name, letters, computerId }: { root: string; size: number; name: string | undefined; letters: 1 | 2; computerId: string | undefined }) {
  const tint = useComputerTint(computerId);
  return (
    <span className="relative flex shrink-0" style={tint} data-remote-badge>
      <ProjectTile project={undefined} root={root} size={size} name={name} letters={letters} />
      <span className="absolute -right-1 -bottom-1 flex size-[13px] items-center justify-center rounded-[4px] bg-sidebar text-remote ring-1 ring-sidebar" aria-hidden>
        <Monitor size={9} strokeWidth={2.5} />
      </span>
    </span>
  );
}

function ProjectTile({ project, root, size, name: given, letters }: { project: ProjectInfo | undefined; root: string; size: number; name?: string; letters: 1 | 2 }) {
  const question = useProjects((s) => given === undefined && isQuestionsFolder(root, s.questionsDirs));
  // A companion's folder: its mark and its name, never the folder's id.
  const companion = useProjects((s) => (given === undefined ? (companionOfFolder(root, s.companionFolders)?.name ?? null) : null));
  const name = given ?? companion ?? project?.name ?? basename(root);
  const there = useComputers((s) => s.icons.get(root));
  const shown = project ?? (there ? { icon: there } : undefined);
  // Project colours off (Settings › Appearance): pictures and emoji in grey, letters in grey on a neutral tile.
  const colored = usePreferences((s) => s.prefs.projectColors);
  if (companion !== null) return <CompanionFolderAvatar root={root} size={size} fallback={<ProjectTileView project={project} name={name} size={size} letters={letters} colored={colored} companion />} />;
  return <ProjectTileView project={shown} name={name} size={size} letters={letters} colored={colored} question={question} />;
}

/** A companion's folder where a project's icon goes (its chat's header, Home, panes): its head at 16 or 24, in its state now. */
function CompanionFolderAvatar({ root, size, fallback }: { root: string; size: number; fallback: ReactNode }) {
  const companion = useCompanions((s) => companionOfFolder(root, s.companions));
  const face = useAvatarState(companion);
  if (!companion) return fallback;
  return <CompanionAvatar companion={companion} state={face} size={size <= 18 ? 16 : 24} labelled={false} />;
}
