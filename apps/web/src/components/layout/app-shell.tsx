import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useLocation, useOutlet, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { useMyAccountsOpen } from '@/lib/accounts';
import { AppSidebar, SidebarNav, type SidebarMenu } from '@/components/layout/app-sidebar';
import { CommandMenu } from '@/components/layout/command-menu';
import { ConnectionBanner } from '@/components/layout/connection-banner';
import { InboxBell } from '@/components/layout/inbox-bell';
import { Logo, LogoMark } from '@/components/layout/logo';
import { MobileMenu } from '@/components/layout/mobile-menu';
import { ThemeToggle } from '@/components/layout/theme-toggle';
import { ViewToggle } from '@/components/layout/view-toggle';
import { AiStatus } from '@/components/ai/ai-status';
import { ProblemGuard } from '@/components/problem-guard';
import { StatusPill } from '@/components/status-pill';
import { useHealth } from '@/hooks/use-health';
import { useLiveEvents } from '@/hooks/use-live-events';
import { AgentDirectoryProvider } from '@/lib/agent-directory';
import { findNavItem } from '@/lib/nav';
import { useAgents, useApprovals, useInbox, useMe } from '@/lib/queries';
import { seen } from '@/lib/see-as';
import { useAlerts } from '@/lib/notify';
import { welcomePending } from '@/lib/welcome';

const MyAccountsSheet = lazy(async () => ({
  default: (await import('@/components/accounts/my-accounts-sheet')).MyAccountsSheet,
}));

/** The guide for someone new (D235); it loads only then. */
const JoinedGuide = lazy(async () => ({
  default: (await import('@/components/onboarding/welcome-guide')).JoinedGuide,
}));

/** The sidebar, the top bar and the page: the same for developers and Business people (D218). */
export function ShellFrame({
  title,
  place = 'Worklyn',
  fullBleed,
  nav = SidebarNav,
  waiting = 0,
  search,
  extra,
  children,
}: {
  title: string;
  /** Where they are: a client's company. */
  place?: string;
  fullBleed: boolean;
  /** Another menu than the developers'. */
  nav?: SidebarMenu;
  waiting?: number;
  search?: ReactNode;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const { status, health, recovered } = useHealth();
  const version = health?.version;
  const location = useLocation();
  const outlet = useOutlet();
  return (
    <div className="relative flex min-h-screen">
      <ConnectionBanner status={status} recovered={recovered} />
      <AppSidebar status={status} nav={nav} {...(version !== undefined && { version })} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b bg-background/85 px-4 py-3 sm:gap-4 backdrop-blur-md md:px-8">
          <div className="flex shrink-0 items-center gap-1 md:hidden">
            <MobileMenu
              status={status}
              nav={nav}
              waiting={waiting}
              {...(version !== undefined && { version })}
            />
            {/* The name too when there is room: a phone needs it for the buttons. */}
            <span className="sm:hidden">
              <LogoMark size={36} draw={false} />
            </span>
            <span className="hidden sm:block">
              <Logo />
            </span>
          </div>
          <div className="hidden min-w-0 items-center gap-2 text-sm md:flex">
            <span className="max-w-60 truncate text-muted-foreground">{place}</span>
            <span className="text-muted-foreground/40">/</span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={title}
                className="font-medium"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                {title}
              </motion.span>
            </AnimatePresence>
          </div>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
            {search}
            <div className="hidden sm:block md:hidden">
              <StatusPill status={status} />
            </div>
            {/* On a phone it is in the menu, where there is room. */}
            <ViewToggle className="hidden sm:flex" />
            {extra}
            {!seen && <InboxBell />}
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1">
          {/* Chat shows no title of its own: screen readers still hear where they are. */}
          {fullBleed && <h1 className="sr-only">{title}</h1>}
          <AnimatePresence mode="wait">
            <motion.div
              // Moving between settings changes the page beside the list, not the whole screen.
              key={location.pathname.replace(/^\/settings\/.*/, '/settings')}
              initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -8, filter: 'blur(4px)' }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              className={
                fullBleed ? 'w-full' : 'mx-auto w-full max-w-6xl px-4 py-8 md:px-8 md:py-10'
              }
            >
              <ProblemGuard at={location.pathname}>{outlet}</ProblemGuard>
            </motion.div>
          </AnimatePresence>
        </main>
        {children}
      </div>
    </div>
  );
}

export function AppShell() {
  useLiveEvents(true);
  // What waits for you or failed: a count in the tab title, a notification when away (D153).
  const me = useMe().data;
  const approvals = useApprovals().data;
  const needs = useInbox('needs').data;
  const inbox = useMemo(() => needs?.pages.flatMap((p) => p.items), [needs]);
  useAlerts(approvals, inbox, me?.user.id ?? '', me?.user.role === 'owner');
  const location = useLocation();
  const current = findNavItem(location.pathname);
  // Usage opens from Settings and is not in the menu (D131).
  const title = current?.label ?? (location.pathname === '/usage' ? 'Usage' : 'Not found');
  // Chat fills the whole content area, like a chat app.
  const fullBleed = location.pathname === '/chat' || location.pathname.startsWith('/chat/');
  const agents = useAgents();
  const [welcome] = useState(welcomePending);
  // Your accounts (D113): opens from the profile menu, a prompt, or after signing in.
  const [accountsOpen, setAccountsOpen] = useMyAccountsOpen();
  // Loaded when first opened; it stays after that, so it can slide out.
  const [accountsUsed, setAccountsUsed] = useState(false);
  if (accountsOpen && !accountsUsed) setAccountsUsed(true);
  const [params, setParams] = useSearchParams();
  const signedIn = params.get('account');
  useEffect(() => {
    if (!signedIn) return;
    toast.success(`Your ${signedIn} account is connected`, {
      description: 'Work you start now uses it.',
    });
    setAccountsOpen(true);
    setParams(
      (p) => {
        p.delete('account');
        return p;
      },
      { replace: true },
    );
  }, [signedIn, setAccountsOpen, setParams]);

  return (
    <AgentDirectoryProvider agents={agents.data}>
      <ShellFrame
        title={title}
        fullBleed={fullBleed}
        waiting={approvals?.length ?? 0}
        search={<CommandMenu />}
        extra={<AiStatus />}
      >
        {welcome && (
          <Suspense>
            <JoinedGuide />
          </Suspense>
        )}
      </ShellFrame>
      {accountsUsed && (
        <Suspense fallback={null}>
          <MyAccountsSheet open={accountsOpen} onOpenChange={setAccountsOpen} />
        </Suspense>
      )}
    </AgentDirectoryProvider>
  );
}
