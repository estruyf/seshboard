import { LayoutDashboard as LayoutDashboardIcon, AppWindow as AppWindowIcon, FileText as FileTextIcon, Newspaper as NewspaperIcon, NotebookPen as NotebookPenIcon, PenLine as PenLineIcon, BookOpen as BookOpenIcon, Image as ImageIcon, Images as ImagesIcon, Camera as CameraIcon, Video as VideoIcon, Music as MusicIcon, GitPullRequest as GitPullRequestIcon, GitBranch as GitBranchIcon, Bug as BugIcon, Kanban as KanbanIcon, ListChecks as ListChecksIcon, Calendar as CalendarIcon, Clock as ClockIcon, ChartBar as ChartBarIcon, ChartLine as ChartLineIcon, Database as DatabaseIcon, Server as ServerIcon, Terminal as TerminalIcon, Code as CodeIcon, Globe as GlobeIcon, Mail as MailIcon, MessageSquare as MessageSquareIcon, Users as UsersIcon, Bell as BellIcon, Star as StarIcon, Heart as HeartIcon, Rocket as RocketIcon, Package as PackageIcon, ShoppingCart as ShoppingCartIcon, Wallet as WalletIcon, Map as MapIcon, Compass as CompassIcon, Palette as PaletteIcon, Sparkles as SparklesIcon, FlaskConical as FlaskConicalIcon, Folder as FolderIcon, Shield as ShieldIcon, Settings as SettingsIcon, type LucideIcon } from 'lucide-react';
import { canvasIconUrl, type CanvasIconInfo, type CanvasIconName } from '@seshboard/protocol/client';
import { canvasInitial } from './canvasPanel.ts';

/** The lucide icons a canvas can name (`CANVAS_ICONS`), by name. */
const LUCIDE: Record<CanvasIconName, LucideIcon> = {
  'layout-dashboard': LayoutDashboardIcon,
  'app-window': AppWindowIcon,
  'file-text': FileTextIcon,
  'newspaper': NewspaperIcon,
  'notebook-pen': NotebookPenIcon,
  'pen-line': PenLineIcon,
  'book-open': BookOpenIcon,
  'image': ImageIcon,
  'images': ImagesIcon,
  'camera': CameraIcon,
  'video': VideoIcon,
  'music': MusicIcon,
  'git-pull-request': GitPullRequestIcon,
  'git-branch': GitBranchIcon,
  'bug': BugIcon,
  'kanban': KanbanIcon,
  'list-checks': ListChecksIcon,
  'calendar': CalendarIcon,
  'clock': ClockIcon,
  'chart-bar': ChartBarIcon,
  'chart-line': ChartLineIcon,
  'database': DatabaseIcon,
  'server': ServerIcon,
  'terminal': TerminalIcon,
  'code': CodeIcon,
  'globe': GlobeIcon,
  'mail': MailIcon,
  'message-square': MessageSquareIcon,
  'users': UsersIcon,
  'bell': BellIcon,
  'star': StarIcon,
  'heart': HeartIcon,
  'rocket': RocketIcon,
  'package': PackageIcon,
  'shopping-cart': ShoppingCartIcon,
  'wallet': WalletIcon,
  'map': MapIcon,
  'compass': CompassIcon,
  'palette': PaletteIcon,
  'sparkles': SparklesIcon,
  'flask-conical': FlaskConicalIcon,
  'folder': FolderIcon,
  'shield': ShieldIcon,
  'settings': SettingsIcon,
};

/**
 * A canvas's mark on the rails, in the Canvases list and in Settings (#384): its lucide icon, its checked `icon.svg`
 * drawn as a mask in the text colour (an `<img>` couldn't take `currentColor`), or its letter in a circle. All three
 * follow light and dark and the selected state.
 */
export function CanvasIcon({ name, icon, size = 18 }: { name: string; icon?: CanvasIconInfo | null; size?: number }) {
  if (icon?.kind === 'lucide') {
    const Icon = LUCIDE[icon.name];
    return <Icon size={size - 1} aria-hidden className="shrink-0" data-canvas-icon="lucide" />;
  }
  if (icon?.kind === 'svg') {
    const url = canvasIconUrl(icon.svg);
    return (
      <span
        aria-hidden
        className="shrink-0 bg-current"
        style={{ width: size - 1, height: size - 1, maskImage: url, WebkitMaskImage: url, maskSize: 'contain', WebkitMaskSize: 'contain', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', maskPosition: 'center', WebkitMaskPosition: 'center' }}
        data-canvas-icon="svg"
      />
    );
  }
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-current text-[10px] leading-none font-bold" style={{ width: size, height: size }} aria-hidden data-canvas-icon="letter">
      {canvasInitial(name)}
    </span>
  );
}
