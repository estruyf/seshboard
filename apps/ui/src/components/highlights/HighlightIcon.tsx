import { ArrowRight, Bell, Check, DollarSign, Eye, FileText, Flag, GitPullRequest, Info, Lightbulb, Lock, MessageSquareWarning, OctagonAlert, Split, Star, Terminal, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { HighlightIcon as IconName } from '@seshboard/protocol/client';

/** A block's icon by its name (`HIGHLIGHT_ICONS`). */
export const HIGHLIGHT_ICON: Record<IconName, LucideIcon> = {
  info: Info,
  lightbulb: Lightbulb,
  message: MessageSquareWarning,
  triangle: TriangleAlert,
  octagon: OctagonAlert,
  trash: Trash2,
  split: Split,
  file: FileText,
  arrow: ArrowRight,
  lock: Lock,
  dollar: DollarSign,
  pull: GitPullRequest,
  terminal: Terminal,
  check: Check,
  flag: Flag,
  bell: Bell,
  eye: Eye,
  star: Star,
};

export function HighlightIcon({ name, size = 14, className = '' }: { name: IconName; size?: number; className?: string }) {
  const Icon = HIGHLIGHT_ICON[name] ?? Info;
  return <Icon size={size} strokeWidth={2} aria-hidden className={`shrink-0 ${className}`} data-highlight-icon-name={name} />;
}
