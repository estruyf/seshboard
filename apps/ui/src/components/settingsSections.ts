import { Activity, AppWindow, Bot, LayoutDashboard, Archive, RefreshCw, BellRing, Bookmark, Brain, Gauge, Globe, House, Info, ListTree, MessageSquare, MessageSquarePlus, Palette, Puzzle, SlidersHorizontal, Smartphone, type LucideIcon, Users, Zap } from 'lucide-react';
import type { SettingsSection } from '../state/sessionsStore.ts';

/**
 * What a Settings page is about: `top` is the Overview, then Seshboard itself, the agents it runs, and what it talks
 * to. `create` is the things you make (prompts, pipelines, triggers…): lists you add to rather than preferences. It is
 * open until you fold it, and stays folded then (`state/settingsFold.ts`). `bottom` is the rarely used ones under a line.
 */
export type SettingsGroup = 'top' | 'app' | 'agents' | 'connect' | 'create' | 'bottom';

export interface SettingsPage {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: SettingsGroup;
}

/** The headers over the groups; Overview and the bottom block have none on screen, only this name for screen readers. */
export const SETTINGS_GROUP_LABEL: Record<SettingsGroup, string> = {
  top: 'Overview',
  app: 'App',
  agents: 'Agents',
  connect: 'Connect',
  create: 'Create',
  bottom: 'System',
};

const GROUP_ORDER: readonly SettingsGroup[] = ['top', 'app', 'agents', 'connect', 'create', 'bottom'];

/** Settings' pages, in the order its menu lists them; the command palette's Settings pages follow it too. */
export const SETTINGS_SECTIONS: readonly SettingsPage[] = [
  { id: 'overview', label: 'Overview', icon: House, group: 'top' },
  { id: 'general', label: 'General', icon: SlidersHorizontal, group: 'app' },
  { id: 'theme', label: 'Appearance', icon: Palette, group: 'app' },
  { id: 'notifications', label: 'Attention', icon: BellRing, group: 'app' },
  { id: 'browser', label: 'Browser', icon: Globe, group: 'app' },
  { id: 'sessions', label: 'Projects and sessions', icon: Archive, group: 'app' },
  { id: 'profiles', label: 'Profiles', icon: Users, group: 'agents' },
  { id: 'newSessions', label: 'New sessions', icon: MessageSquarePlus, group: 'agents' },
  { id: 'conversation', label: 'Conversation', icon: MessageSquare, group: 'agents' },
  { id: 'usage', label: 'Usage', icon: Gauge, group: 'agents' },
  { id: 'memory', label: 'Memory', icon: Brain, group: 'agents' },
  { id: 'remote', label: 'Remote', icon: Smartphone, group: 'connect' },
  { id: 'extensions', label: 'Extensions', icon: AppWindow, group: 'connect' },
  { id: 'sync', label: 'Sync and backup', icon: RefreshCw, group: 'connect' },
  { id: 'prompts', label: 'Prompts', icon: Bookmark, group: 'create' },
  { id: 'pipelines', label: 'Pipelines', icon: ListTree, group: 'create' },
  { id: 'triggers', label: 'Triggers', icon: Zap, group: 'create' },
  { id: 'companions', label: 'Companions', icon: Bot, group: 'create' },
  { id: 'canvases', label: 'Canvases', icon: LayoutDashboard, group: 'create' },
  { id: 'mods', label: 'Mods', icon: Puzzle, group: 'create' },
  { id: 'diagnostics', label: 'Diagnostics', icon: Activity, group: 'bottom' },
  { id: 'about', label: 'About', icon: Info, group: 'bottom' },
];

/** Whether a page is one of Create's, which the menu can fold. */
export const inCreate = (page: SettingsSection): boolean => SETTINGS_SECTIONS.some((s) => s.id === page && s.group === 'create');

/** Pages shown only while something is on: Browser with the browser (Settings › General › Allow browser). */
export function settingsPageShown(page: SettingsSection, options: { browser: boolean }): boolean {
  return page !== 'browser' || options.browser;
}

/** The pages under each group, groups in the menu's order (the bottom block last), pages in the order of `sections`. */
export function navGroups<T extends { group: SettingsGroup }>(sections: readonly T[]): Array<{ group: SettingsGroup; pages: T[] }> {
  return GROUP_ORDER.map((group) => ({ group, pages: sections.filter((page) => page.group === group) })).filter((g) => g.pages.length > 0);
}

/** Each page's place in the menu, for sorting things by page (search's results). */
export const settingsPageOrder = (page: SettingsSection) => SETTINGS_SECTIONS.findIndex((s) => s.id === page);

/** A Settings page's name, as its menu lists it. */
export const settingsSectionLabel = (section: SettingsSection) => SETTINGS_SECTIONS.find((s) => s.id === section)?.label ?? 'Settings';
