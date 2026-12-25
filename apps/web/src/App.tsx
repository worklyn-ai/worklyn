import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes, Navigate, useLocation } from 'react-router';
import { AuthGate } from '@/components/auth-gate';
import { AppShell } from '@/components/layout/app-shell';
import { Toaster } from '@/components/toaster';
import { PageProgress } from '@/components/ui/loading';
import { TooltipProvider } from '@/components/ui/tooltip';
import { appWindow, deskAt } from '@/lib/app-window';
import { useBusinessView } from '@/lib/business-view';
import { useMe } from '@/lib/queries';
import { ThemeProvider } from '@/lib/theme';
import { PreloadPages, routes, SharePage, WorkerLinkPage } from '@/routes';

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
              {/* A link to lend a computer (D236): for people who may have no account. */}
              <Route
                path="worker"
                element={
                  <Lazy>
                    <WorkerLinkPage />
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
  const me = useMe().data;
  // The desktop app has its own screens for everyone (D232): after an invite, or after signing
  // in to another service, they open again.
  const toDesk = !!appWindow && !!me;
  useEffect(() => {
    if (!toDesk) return;
    const { pathname, search } = window.location;
    const place = pathname.startsWith('/invite/') || pathname === '/home' ? '/' : pathname;
    window.location.replace(deskAt(place + search));
  }, [toDesk]);
  if (toDesk) return null;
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
