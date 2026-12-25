import {
  BadgeCheck,
  CalendarDays,
  Frame as FrameIcon,
  House,
  ListChecks,
  PackageCheck,
  Settings,
  SquarePen,
} from 'lucide-react';
import { useIsClient } from '@/lib/business-view';
import type { NavItem } from '@/lib/nav';
import { useMe } from '@/lib/queries';
import { useRequests } from '@/lib/requests';

const NAV: NavItem[] = [
  { to: '/home', label: 'Home', icon: House, description: '', section: 'workspace' },
  { to: '/chat', label: 'New chat', icon: SquarePen, description: '', section: 'workspace' },
  { to: '/requests', label: 'Requests', icon: ListChecks, description: '', section: 'workspace' },
  { to: '/drafts', label: 'Drafts', icon: FrameIcon, description: '', section: 'workspace' },
  { to: '/plan', label: 'Plan', icon: CalendarDays, description: '', section: 'workspace' },
  { to: '/try', label: 'Try it', icon: PackageCheck, description: '', section: 'workspace' },
  {
    to: '/to-approve',
    label: 'Approvals',
    icon: BadgeCheck,
    description: '',
    section: 'workspace',
  },
  { to: '/settings', label: 'Settings', icon: Settings, description: '', section: 'system' },
];

/**
 * Clients (D224) ask, follow and try, so theirs is short (D229): what is ready to try is on Home,
 * and there is no chat with the AI.
 */
const CLIENT_NAV = NAV.filter((i) =>
  ['/home', '/chat', '/requests', '/settings'].includes(i.to),
).map((i): NavItem => ({
  ...i,
  section: 'workspace',
  ...(i.to === '/chat' && { to: '/new', label: 'New request' }),
}));

/** Their menu as it is for this person now, with what waits for them. */
export function useBusinessNav(): {
  items: NavItem[];
  title: string | null;
  badges: Record<string, number>;
} {
  const me = useMe().data?.user;
  // A member's tick is for reviewing, not for approving.
  const decides = me?.canDecide && me.role !== 'member';
  const client = useIsClient();
  const waiting = (useRequests().data ?? []).filter((r) => r.needsYou);
  const count = (status: string) => waiting.filter((r) => r.status === status).length;
  const checks = waiting.filter((r) => r.checking).length;
  return {
    items: client ? CLIENT_NAV : NAV.filter((i) => i.to !== '/to-approve' || decides),
    title: client ? (me?.client ?? null) : null,
    badges: client
      ? { '/home': count('try'), '/requests': count('question') }
      : {
          '/requests': count('question') + checks,
          '/try': count('try'),
          '/to-approve': count('approval'),
        },
  };
}

const ALL = [...NAV, ...CLIENT_NAV.filter((i) => i.to === '/new')];
/** The menu entry a place belongs to; an open chat is just "Chat". */
export function businessItem(path: string): NavItem | undefined {
  const item = ALL.find((i) => path.startsWith(i.to));
  return item?.to === '/chat' && path !== '/chat' ? { ...item, label: 'Chat' } : item;
}
