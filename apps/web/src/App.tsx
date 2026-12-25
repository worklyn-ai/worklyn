import { lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes, Navigate, useLocation } from 'react-router';
import { AuthGate } from '@/components/auth-gate';
import { AppShell } from '@/components/layout/app-shell';
import { Toaster } from '@/components/toaster';
import { PageProgress } from '@/components/ui/loading';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useBusinessView } from '@/lib/business-view';
import { ThemeProvider } from '@/lib/theme';

// Pages load on demand so the first screen stays small, then all of them load in the
// background (see PreloadPages), so moving between pages never waits for code.
const loaders: (() => Promise<unknown>)[] = [];
function page<M>(load: () => Promise<M>, pick: (m: M) => ComponentType) {
  loaders.push(load);
  return lazy(async () => ({ default: pick(await load()) }));
}

/** Once the app is idle after sign-in, fetch every page's code (small, cached by the browser). */
function PreloadPages() {
  useEffect(() => {
    const run = () => loaders.forEach((load) => void load().catch(() => undefined));
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(run, 500);
    return () => clearTimeout(t);
  }, []);
  return null;
}

const ProjectsPage = page(
  () => import('@/pages/projects'),
  (m) => m.ProjectsPage,
);
const AgentsPage = page(
  () => import('@/pages/agents'),
  (m) => m.AgentsPage,
);
const AutomationsPage = page(
  () => import('@/pages/automations'),
  (m) => m.AutomationsPage,
);
const TasksPage = page(
  () => import('@/pages/tasks'),
  (m) => m.TasksPage,
);
const TaskDetailPage = page(
  () => import('@/pages/task-detail'),
  (m) => m.TaskDetailPage,
);
const LivePage = page(
  () => import('@/pages/live'),
  (m) => m.LivePage,
);
const WorkersPage = page(
  () => import('@/pages/workers'),
  (m) => m.WorkersPage,
);
const UsagePage = page(
  () => import('@/pages/usage'),
  (m) => m.UsagePage,
);
const GoalsPage = page(
  () => import('@/pages/goals'),
  (m) => m.GoalsPage,
);
const GoalDetailPage = page(
  () => import('@/pages/goal-detail'),
  (m) => m.GoalDetailPage,
);
const ProjectDetailPage = page(
  () => import('@/pages/project-detail'),
  (m) => m.ProjectDetailPage,
);
const ChatPage = page(
  () => import('@/pages/chat'),
  (m) => m.ChatPage,
);
const ApprovalsPage = page(
  () => import('@/pages/approvals'),
  (m) => m.ApprovalsPage,
);
const RequestsPage = page(
  () => import('@/pages/requests'),
  (m) => m.RequestsPage,
);
const RequestDetailPage = page(
  () => import('@/pages/request-detail'),
  (m) => m.RequestDetailPage,
);
const SettingsPage = page(
  () => import('@/pages/settings'),
  (m) => m.SettingsPage,
);
const SharePage = page(
  () => import('@/pages/share'),
  (m) => m.SharePage,
);
const ComingSoonPage = page(
  () => import('@/pages/coming-soon'),
  (m) => m.ComingSoonPage,
);

/** What people who don't build see (D218); an owner can look at it too. */
const BusinessApp = lazy(async () => ({
  default: (await import('@/components/business/business-app')).BusinessApp,
}));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageProgress />}>{children}</Suspense>;
}

const routes: [string, ComponentType][] = [
  ['projects', ProjectsPage],
  ['agents', AgentsPage],
  ['tasks', TasksPage],
  ['tasks/:id', TaskDetailPage],
  ['live', LivePage],
  ['workers', WorkersPage],
  ['goals', GoalsPage],
  ['goals/:id', GoalDetailPage],
  ['requests', RequestsPage],
  ['requests/:id', RequestDetailPage],
  ['approvals', ApprovalsPage],
  ['automations', AutomationsPage],
  ['chat', ChatPage],
  ['projects/:id', ProjectDetailPage],
  ['chat/:id', ChatPage],
  ['settings/:section?', SettingsPage],
  // Usage (D131): opened from Settings → Coding AI, not the sidebar.
  ['usage', UsagePage],
  ['*', ComingSoonPage],
];

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={300}>
          <BrowserRouter>
            <Routes>
              {/* Read-only guest links (D150): no sign-in. */}
              <Route
                path="share/:token"
                element={
                  <Lazy>
                    <SharePage />
                  </Lazy>
                }
              />
              <Route path="*" element={<SignedIn />} />
            </Routes>
          </BrowserRouter>
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

/**
 * Worklyn opens on New chat (D194). The query is kept: a finished account sign-in comes back
 * to `/?account=…`. It sits outside the app shell, whose page transition would keep it alive
 * and redirect a second time.
 */
function Home() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/chat', search }} replace />;
}

function SignedIn() {
  const business = useBusinessView();
  if (business) {
    return (
      <AuthGate>
        <Lazy>
          <BusinessApp />
        </Lazy>
      </AuthGate>
    );
  }
  return (
    <AuthGate>
      <PreloadPages />
      <Routes>
        <Route index element={<Home />} />
        <Route element={<AppShell />}>
          {routes.map(([path, Page]) => (
            <Route
              key={path}
              path={path}
              element={
                <Lazy>
                  <Page />
                </Lazy>
              }
            />
          ))}
        </Route>
      </Routes>
    </AuthGate>
  );
}
