import { lazy, Suspense, useEffect, type ReactNode } from 'react';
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
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { ShellFrame } from '@/components/layout/app-shell';
import { NavList } from '@/components/layout/app-sidebar';
import { ChatRecents } from '@/components/layout/chat-recents';
import { isBuilder } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { PageProgress } from '@/components/ui/loading';
import { useLiveEvents } from '@/hooks/use-live-events';
import { setBusinessView, useIsClient } from '@/lib/business-view';
import type { NavItem } from '@/lib/nav';
import { useConversation, useMe } from '@/lib/queries';
import { seen, stopSeeing } from '@/lib/see-as';
import { useRequests } from '@/lib/requests';
import { RequestDetailPage } from '@/pages/request-detail';
import { RequestsPage } from '@/pages/requests';

const RequestChatPage = lazy(async () => ({
  default: (await import('@/pages/request-chat')).RequestChatPage,
}));

const ClientNewPage = lazy(async () => ({
  default: (await import('@/pages/client-new')).ClientNewPage,
}));
const BusinessHomePage = lazy(async () => ({
  default: (await import('@/pages/business-home')).BusinessHomePage,
}));
const BusinessDraftsPage = lazy(async () => ({
  default: (await import('@/pages/business-drafts')).BusinessDraftsPage,
}));
const BusinessPlanPage = lazy(async () => ({
  default: (await import('@/pages/business-plan')).BusinessPlanPage,
}));
const BusinessSettingsPage = lazy(async () => ({
  default: (await import('@/pages/business-settings')).BusinessSettingsPage,
}));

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

function BusinessNav({ collapsed = false, roomy = false }) {
  const me = useMe().data?.user;
  // A member's tick is for reviewing, not for approving.
  const decides = me?.canDecide && me.role !== 'member';
  const client = useIsClient();
  const waiting = (useRequests().data ?? []).filter((r) => r.needsYou);
  const count = (status: string) => waiting.filter((r) => r.status === status).length;
  const checks = waiting.filter((r) => r.checking).length;
  return (
    <NavList
      collapsed={collapsed}
      roomy={roomy}
      items={client ? CLIENT_NAV : NAV.filter((i) => i.to !== '/to-approve' || decides)}
      title={client ? me?.client : null}
      badges={
        client
          ? { '/home': count('try'), '/requests': count('question') }
          : {
              '/requests': count('question') + checks,
              '/try': count('try'),
              '/to-approve': count('approval'),
            }
      }
    >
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
      {seen && (
        <div
          role="status"
          className="sticky bottom-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-warning/40 bg-background/95 px-4 py-3 text-sm backdrop-blur-md md:px-8"
        >
          <span className="min-w-0">
            You see what <span className="font-medium">{seen.name}</span> ({seen.client}) sees. You
            can look, not change.
          </span>
          <Button size="sm" onClick={() => stopSeeing()}>
            Stop
          </Button>
        </div>
      )}
    </ShellFrame>
  );
}

/** A page that isn't in this view: a developer goes back to theirs, at the same address. */
function Elsewhere() {
  const role = useMe().data?.user.role;
  const builds = !!role && isBuilder(role);
  useEffect(() => {
    if (builds) setBusinessView(false);
  }, [builds]);
  return builds ? <PageProgress /> : <Navigate to="/home" replace />;
}

/** A developer's link to a chat about code opens in the developers' view. */
function OwnChat({ children }: { children: ReactNode }) {
  const chat = useConversation(useParams().id ?? null).data?.conversation;
  return chat && chat.purpose !== 'request' ? <Elsewhere /> : children;
}

/** Worklyn for people who don't build (D218): ask, follow, try. */
export function BusinessApp() {
  const client = useIsClient();
  const chat = (
    <Suspense fallback={<PageProgress />}>
      <OwnChat>
        <RequestChatPage />
      </OwnChat>
    </Suspense>
  );
  const page = (it: ReactNode) => <Suspense fallback={<PageProgress />}>{it}</Suspense>;
  return (
    <Routes>
      <Route index element={<Navigate to="/home" replace />} />
      <Route element={<Frame />}>
        {client ? (
          <Route path="new" element={page(<ClientNewPage />)} />
        ) : (
          <>
            <Route path="chat" element={chat} />
            <Route path="chat/:id" element={chat} />
            <Route path="drafts" element={page(<BusinessDraftsPage />)} />
            <Route path="to-approve" element={<RequestsPage only="approve" />} />
            <Route path="plan" element={page(<BusinessPlanPage />)} />
            <Route path="try" element={<RequestsPage only="try" />} />
          </>
        )}
        <Route path="home" element={page(<BusinessHomePage />)} />
        <Route path="settings" element={page(<BusinessSettingsPage />)} />
        <Route path="requests" element={<RequestsPage />} />
        <Route path="requests/:id" element={<RequestDetailPage />} />
        <Route path="*" element={<Elsewhere />} />
      </Route>
    </Routes>
  );
}
