import { lazy, Suspense, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { LogoMark } from '@/components/layout/logo';
import { Button } from '@/components/ui/button';
import { useMe, useSetupStatus } from '@/lib/queries';
import { useLocation } from 'react-router';
import { welcomeSeen } from '@/lib/welcome';
import { inviteTokenFromPath } from '@/lib/invite-token';
import { useResetToken } from '@/lib/reset-token';
import { LoginPage } from '@/pages/auth/login-page';
import { SetupPage } from '@/pages/auth/setup-page';

/** What Worklyn is good for (D235); it loads only on a new one. */
const FirstGuide = lazy(async () => ({
  default: (await import('@/components/onboarding/welcome-guide')).FirstGuide,
}));

/** Pages people rarely open load when they do. */
const InvitePage = lazy(async () => ({
  default: (await import('@/pages/auth/invite-page')).InvitePage,
}));
const ResetPage = lazy(async () => ({
  default: (await import('@/pages/auth/reset-page')).ResetPage,
}));

/** A new Worklyn: first what it does, then the first account. */
function FirstStart() {
  const [guide, setGuide] = useState(() => !welcomeSeen());
  if (!guide) return <SetupPage />;
  return (
    <Suspense fallback={<Splash />}>
      <FirstGuide onDone={() => setGuide(false)} />
    </Suspense>
  );
}

function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div role="status" aria-label="Loading Worklyn">
        <LogoMark size={64} working />
      </div>
    </div>
  );
}

function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <div className="text-lg font-semibold">Can't reach the Worklyn server</div>
      <p className="max-w-sm text-sm text-muted-foreground">
        Make sure <code className="font-mono">worklyn</code> is running, then try again.
      </p>
      <Button variant="outline" onClick={onRetry}>
        <RefreshCw className="h-4 w-4" />
        Retry
      </Button>
    </div>
  );
}

/** Shows setup (first run), login, or the app depending on the session. */
export function AuthGate({ children }: { children: ReactNode }) {
  const me = useMe();
  const signedOut = me.isSuccess && me.data === null;
  const setup = useSetupStatus(signedOut);
  const inviteToken = inviteTokenFromPath(useLocation().pathname);
  const reset = useResetToken();
  const [email, setEmail] = useState('');

  if (me.isPending) return <Splash />;
  if (reset.token && !me.isError) {
    return (
      <Suspense fallback={<Splash />}>
        <ResetPage
          key={reset.token}
          token={reset.token}
          onDone={(known) => {
            setEmail(known ?? '');
            reset.done();
          }}
        />
      </Suspense>
    );
  }
  if (inviteToken && !me.isError) {
    return (
      <Suspense fallback={<Splash />}>
        <InvitePage token={inviteToken} />
      </Suspense>
    );
  }
  if (me.isError) return <Unreachable onRetry={() => void me.refetch()} />;
  if (signedOut) {
    if (setup.isPending) return <Splash />;
    if (setup.isError) return <Unreachable onRetry={() => void setup.refetch()} />;
    return setup.data.needsSetup ? <FirstStart /> : <LoginPage known={email} />;
  }
  return <>{children}</>;
}
