import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { isBuilder } from '@worklyn/shared';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { PageProgress } from '@/components/ui/loading';
import { deskAt } from '@/lib/app-window';
import { setBusinessView, useIsClient } from '@/lib/business-view';
import { useOnDesk } from '@/lib/on-desk';
import { useConversation, useMe } from '@/lib/queries';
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

/** A page that isn't in this view: a developer goes back to theirs, at the same address. */
function Elsewhere() {
  const role = useMe().data?.user.role;
  const builds = !!role && isBuilder(role);
  const desk = useOnDesk();
  const { pathname } = useLocation();
  useEffect(() => {
    if (!builds) return;
    setBusinessView(false);
    // The app keeps other tabs for each view: this place opens in the developers' ones.
    if (desk) window.location.replace(deskAt(pathname));
  }, [builds, desk, pathname]);
  return builds ? <PageProgress /> : <Navigate to="/home" replace />;
}

/** A developer's link to a chat about code opens in the developers' view. */
function OwnChat({ children }: { children: ReactNode }) {
  const chat = useConversation(useParams().id ?? null).data?.conversation;
  return chat && chat.purpose !== 'request' ? <Elsewhere /> : children;
}

/** Every place of people who don't build, on the web and on the desktop. */
export function businessRoutes(client: boolean) {
  const page = (it: ReactNode) => <Suspense fallback={<PageProgress />}>{it}</Suspense>;
  const chat = page(
    <OwnChat>
      <RequestChatPage />
    </OwnChat>,
  );
  return (
    <>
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
    </>
  );
}

/** The same pages in a pane of the desktop app, which has its own frame (D231). */
export function BusinessPages() {
  const client = useIsClient();
  return (
    <Routes>
      <Route index element={<Navigate to="/home" replace />} />
      {businessRoutes(client)}
    </Routes>
  );
}
