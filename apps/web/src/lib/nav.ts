import {
  Bot,
  Cpu,
  FolderKanban,
  ListChecks,
  MonitorPlay,
  Inbox,
  SquarePen,
  LayoutDashboard,
  Settings,
  Target,
  CalendarSync,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  description: string;
  section: 'workspace' | 'system';
}

export const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    label: 'Dashboard',
    icon: LayoutDashboard,
    description: 'Live overview of your AI team',
    section: 'workspace',
  },
  {
    to: '/projects',
    label: 'Projects',
    icon: FolderKanban,
    description: 'Git repositories your team works on',
    section: 'workspace',
  },
  {
    to: '/chat',
    label: 'New chat',
    icon: SquarePen,
    description: 'Ask agents about your code, or turn a talk into work',
    section: 'workspace',
  },
  {
    to: '/tasks',
    label: 'Tasks',
    icon: ListChecks,
    description: 'Jobs your agents run, live',
    section: 'workspace',
  },
  {
    to: '/live',
    label: 'Live',
    icon: MonitorPlay,
    description: 'Watch up to four agents side by side',
    section: 'workspace',
  },
  {
    to: '/goals',
    label: 'Goals',
    icon: Target,
    description: 'Plans, tasks and progress',
    section: 'workspace',
  },
  {
    to: '/automations',
    label: 'Automations',
    icon: CalendarSync,
    description: 'Work that runs by itself on a schedule',
    section: 'workspace',
  },
  {
    to: '/approvals',
    label: 'Approvals',
    icon: Inbox,
    description: 'Plans, results and merges waiting for you',
    section: 'workspace',
  },
  {
    to: '/agents',
    label: 'Agents',
    icon: Bot,
    description: 'Roles, instructions and tools',
    section: 'system',
  },
  {
    to: '/workers',
    label: 'Workers',
    icon: Cpu,
    description: 'Machines that run your agents',
    section: 'system',
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    description: 'Integrations and preferences',
    section: 'system',
  },
];

export function findNavItem(pathname: string): NavItem | undefined {
  if (pathname === '/') return NAV_ITEMS[0];
  const item = NAV_ITEMS.find((i) => i.to !== '/' && pathname.startsWith(i.to));
  // An open conversation is "Chat"; only the empty page is "New chat".
  if (item?.to === '/chat' && pathname !== '/chat') return { ...item, label: 'Chat' };
  return item;
}
