import { LayoutDashboard as LayoutDashboardIcon, AppWindow as AppWindowIcon, FileText as FileTextIcon, Newspaper as NewspaperIcon, NotebookPen as NotebookPenIcon, PenLine as PenLineIcon, BookOpen as BookOpenIcon, Image as ImageIcon, Images as ImagesIcon, Camera as CameraIcon, Video as VideoIcon, Music as MusicIcon, GitPullRequest as GitPullRequestIcon, GitBranch as GitBranchIcon, Bug as BugIcon, Kanban as KanbanIcon, ListChecks as ListChecksIcon, Calendar as CalendarIcon, Clock as ClockIcon, ChartBar as ChartBarIcon, ChartLine as ChartLineIcon, Database as DatabaseIcon, Server as ServerIcon, Terminal as TerminalIcon, Code as CodeIcon, Globe as GlobeIcon, Mail as MailIcon, MessageSquare as MessageSquareIcon, Users as UsersIcon, Bell as BellIcon, Star as StarIcon, Heart as HeartIcon, Rocket as RocketIcon, Package as PackageIcon, ShoppingCart as ShoppingCartIcon, Wallet as WalletIcon, Map as MapIcon, Compass as CompassIcon, Palette as PaletteIcon, Sparkles as SparklesIcon, FlaskConical as FlaskConicalIcon, Folder as FolderIcon, Shield as ShieldIcon, Settings as SettingsIcon, type LucideIcon } from 'lucide-react';
import { useContext } from 'react';
import { canvasIconUrl, type CanvasIconName, type CanvasMessageView, type RemoteCanvas } from '@seshboard/protocol/remote-client';
import { PhoneCanvasesContext } from './PhoneCanvases.tsx';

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

/** A canvas's mark, as on the computer: its lucide icon, its checked `icon.svg` drawn as a mask in the text colour, or its letter. */
function CanvasMark({ name, icon }: { name: string; icon: RemoteCanvas['icon'] }) {
  if (icon?.kind === 'lucide') {
    const Icon = LUCIDE[icon.name];
    return <Icon className="size-3.5 shrink-0" aria-hidden />;
  }
  if (icon?.kind === 'svg') {
    const url = canvasIconUrl(icon.svg);
    return <span aria-hidden className="size-3.5 shrink-0 bg-current" style={{ maskImage: url, WebkitMaskImage: url, maskSize: 'contain', WebkitMaskSize: 'contain', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', maskPosition: 'center', WebkitMaskPosition: 'center' }} />;
  }
  return <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] border-current text-[9px] leading-none font-bold">{(name.trim().charAt(0) || 'C').toUpperCase()}</span>;
}

/** Over a message a canvas sent (`host.send`): its icon and name, in the bubble's own colour. A tap opens the canvas where this phone can show it. */
export function CanvasFrom({ message, className = '' }: { message: CanvasMessageView; className?: string }) {
  const canvases = useContext(PhoneCanvasesContext);
  const canvas = canvases?.find(message.canvas, message.project) ?? null;
  const label = (
    <>
      <CanvasMark name={message.name} icon={canvas?.icon ?? null} />
      <span className="min-w-0 truncate">
        <span className="sr-only">From the canvas </span>
        {message.name}
      </span>
    </>
  );
  const line = `flex w-fit max-w-full min-w-0 items-center gap-1.5 text-ui font-semibold ${className}`;
  if (!canvases || !canvas) return <p className={line} data-canvas-from={message.canvas}>{label}</p>;
  return (
    // A tap on it is not a tap on the bubble. The line under it says it can be tapped.
    <button type="button" onPointerDown={(event) => event.stopPropagation()} onPointerUp={(event) => event.stopPropagation()} onClick={(event) => (event.stopPropagation(), canvases.open(message.canvas, message.project))} className={`${line} -my-1 min-h-9 underline decoration-current/40 underline-offset-2 pointer-fine:min-h-6`} aria-label={`Open ${message.name}`} data-canvas-from={message.canvas} data-canvas-from-open>
      {label}
    </button>
  );
}
