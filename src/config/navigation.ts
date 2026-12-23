import { Blocks, Bot, Film, LayoutDashboard, LayoutTemplate, Mic2, MonitorUp, Scissors, Settings, type LucideIcon } from 'lucide-react';

export type ModuleId = 'dashboard' | 'editor' | 'templates' | 'clipper' | 'voice' | 'agents' | 'skills' | 'render' | 'settings';

export interface ModuleNavItem {
  id: ModuleId;
  label: string;
  shortLabel: string;
  description: string;
  icon: LucideIcon;
  group: 'workspace' | 'production' | 'system';
}

export const MODULES: ModuleNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Dashboard', description: 'Projects, recent activity and assistant', icon: LayoutDashboard, group: 'workspace' },
  { id: 'editor', label: 'Editor', shortLabel: 'Editor', description: 'Multi-track timeline and preview', icon: Film, group: 'production' },
  { id: 'templates', label: 'Template Studio', shortLabel: 'Templates', description: 'Structured templates and slot bindings', icon: LayoutTemplate, group: 'production' },
  { id: 'clipper', label: 'AI Video Clipper', shortLabel: 'Clipper', description: 'Long-to-short candidate review', icon: Scissors, group: 'production' },
  { id: 'voice', label: 'Voice Studio', shortLabel: 'Voice', description: 'Uploaded audio and Gemini TTS', icon: Mic2, group: 'production' },
  { id: 'agents', label: 'Agent Office', shortLabel: 'Agents', description: 'Agent registry, tasks and approvals', icon: Bot, group: 'production' },
  { id: 'skills', label: 'Skills Hub', shortLabel: 'Skills', description: 'Audited skill packages and permissions', icon: Blocks, group: 'system' },
  { id: 'render', label: 'Render Center', shortLabel: 'Render', description: 'Export queue and output verification', icon: MonitorUp, group: 'system' },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings', description: 'Providers, privacy and appearance', icon: Settings, group: 'system' },
];

export const MODULE_GROUPS: Array<{ id: ModuleNavItem['group']; label: string }> = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'production', label: 'Production' },
  { id: 'system', label: 'System' },
];
