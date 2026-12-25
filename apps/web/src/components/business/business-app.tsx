import { Navigate, Route, Routes, useLocation } from 'react-router';
import { ShellFrame } from '@/components/layout/app-shell';
import { NavList } from '@/components/layout/app-sidebar';
import { ChatRecents } from '@/components/layout/chat-recents';
import { useLiveEvents } from '@/hooks/use-live-events';
import { useIsClient } from '@/lib/business-view';
import { useMe } from '@/lib/queries';
import { businessRoutes } from './business-pages';
import { useBusinessNav } from './nav';
import { SeeingBar } from './seeing-bar';

function BusinessNav({ collapsed = false, roomy = false }) {
  const { items, title, badges } = useBusinessNav();
  const client = useIsClient();
  return (
    <NavList collapsed={collapsed} roomy={roomy} items={items} title={title} badges={badges}>
      {!client && <ChatRecents requests />}
    </NavList>
  );
}

const TITLES: [string, string][] = [
  ['/home', 'Home'],
  ['/new', 'New request'],
  ['/drafts', 'Drafts'],
  ['/plan', 'Plan'],
  ['/settings', 'Settings'],
  ['/requests', 'Requests'],
  ['/try', 'Try it'],
  ['/to-approve', 'Approvals'],
];

function Frame() {
  const { pathname } = useLocation();
  const company = useMe().data?.user.client;
  useLiveEvents(true);
  const title =
    TITLES.find(([to]) => pathname.startsWith(to))?.[1] ??
    (pathname === '/chat' ? 'New chat' : 'Chat');
  return (
    <ShellFrame
      title={title}
      {...(company && { place: company })}
      fullBleed={pathname.startsWith('/chat')}
      nav={BusinessNav}
    >
      <SeeingBar />
    </ShellFrame>
  );
}

/** Worklyn for people who don't build (D218): ask, follow, try. */
export function BusinessApp() {
  const client = useIsClient();
  return (
    <Routes>
      <Route index element={<Navigate to="/home" replace />} />
      <Route element={<Frame />}>{businessRoutes(client)}</Route>
    </Routes>
  );
}
