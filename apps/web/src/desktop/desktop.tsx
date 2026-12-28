import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { BrowserRouter } from 'react-router';
import { Columns2 } from 'lucide-react';
import { AuthGate } from '@/components/auth-gate';
import { SeeingBar } from '@/components/business/seeing-bar';
import { ConnectionBanner } from '@/components/layout/connection-banner';
import { useHealth } from '@/hooks/use-health';
import { useLiveEvents } from '@/hooks/use-live-events';
import { useMyAccountsOpen } from '@/lib/accounts';
import { AgentDirectoryProvider } from '@/lib/agent-directory';
import { useBusinessView } from '@/lib/business-view';
import { appWindow } from '@/lib/app-window';
import { useAlerts } from '@/lib/notify';
import { useAgents, useApprovals, useInbox, useMe } from '@/lib/queries';
import { useSidebarOpen } from '@/lib/sidebar';
import { welcomePending } from '@/lib/welcome';
import { PreloadPages } from '@/routes';
import {
  beside,
  close,
  firstDesk,
  fit,
  go,
  HOME,
  MIN_PANE,
  openTab,
  pack,
  placeOf,
  roomFor,
  show,
  step,
  unpack,
  type Desk,
} from './desk';
import { MenuEdge } from './menu-edge';
import { keepWidth, keptWidth } from './menu-width';
import { Panes } from './panes';
import { PlaceRouter } from './place';
import { Pulse } from './pulse';
import { RequestPulse } from './request-pulse';
import { QuickAsk } from './quick-ask';
import { DeskSearch } from './search';
import { Sidebar } from './sidebar';
import { TitleBar } from './title-bar';

const MyAccountsSheet = lazy(async () => ({
  default: (await import('@/components/accounts/my-accounts-sheet')).MyAccountsSheet,
}));

/** The same guide for someone new as on the web (D235). */
const JoinedGuide = lazy(async () => ({
  default: (await import('@/components/onboarding/welcome-guide')).JoinedGuide,
}));

/** The desktop app (D231): the same places as on the web, on a desk that shows several at once. */
export function Desktop() {
  const { data: me, isPending } = useMe();
  const business = useBusinessView();
  // The app's terminal is on the person's own computer, so everyone has it (D247), but only
  // while they are signed in.
  const signedIn = !!me;
  useEffect(() => {
    if (!isPending) appWindow?.builds?.(signedIn);
  }, [signedIn, isPending]);
  if (!me) {
    return (
      <div className="h-full overflow-y-auto">
        {/* The window is moved by its top, also before anyone is signed in. */}
        <div className="dt-bar fixed inset-x-0 top-0 h-11" />
        <BrowserRouter>
          <AuthGate>{null}</AuthGate>
        </BrowserRouter>
      </div>
    );
  }
  // Each view has its own tabs: what a developer had open is there again after a look around.
  return <Workspace key={`${me.user.id}${business}`} userId={me.user.id} business={business} />;
}

/** The place a link inside Worklyn goes to; null for anything else. */
function linkOf(target: EventTarget | null): string | null {
  const a = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return null;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) return null;
  return url.pathname + url.search + url.hash;
}

/** A place asked for in the address, e.g. after signing in to another service. */
function asked(): string | null {
  const path = new URLSearchParams(window.location.search).get('open');
  if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
  return path && /^\/(?![/\\])/.test(path) ? path : null;
}

/** After the page broke twice, the app asks for one without the tabs that were open (D252). */
const FRESH = new URLSearchParams(window.location.search).has('fresh');

function useDesk(userId: string, business: boolean) {
  const key = `worklyn.desk.${userId}${business ? '.business' : ''}`;
  const home = business ? '/home' : HOME;
  const [desk, setDesk] = useState<Desk>(() => {
    try {
      return (FRESH ? null : unpack(localStorage.getItem(key))) ?? firstDesk(home);
    } catch {
      return firstDesk(home);
    }
  });
  const kept = pack(desk);
  useEffect(() => {
    try {
      localStorage.setItem(key, kept);
    } catch {
      // Not kept in private windows; fine.
    }
  }, [key, kept]);
  return [desk, setDesk] as const;
}

/** What only people who build have: their agents by name, and news of the work. */
function Builders({ userId, children }: { userId: string; children: ReactNode }) {
  const me = useMe().data;
  const approvals = useApprovals().data;
  const needs = useInbox('needs').data;
  const inbox = useMemo(() => needs?.pages.flatMap((p) => p.items), [needs]);
  useAlerts(approvals, inbox, userId, me?.user.role === 'owner');
  const agents = useAgents().data;
  return (
    <AgentDirectoryProvider agents={agents}>
      <PreloadPages />
      {children}
    </AgentDirectoryProvider>
  );
}

function Workspace({ userId, business }: { userId: string; business: boolean }) {
  const home = business ? '/home' : HOME;
  useLiveEvents(true);
  const { status, health, recovered } = useHealth();
  const [desk, setDesk] = useDesk(userId, business);
  const [room, setRoom] = useState(3);
  const [sidebar, setSidebar] = useSidebarOpen();
  const [menu, setMenu] = useState(keptWidth);
  const pages = desk.shown.length * MIN_PANE + 8;
  const [searching, setSearching] = useState(false);
  const [asking, setAsking] = useState(false);
  const [welcome] = useState(() => !business && welcomePending());
  const [dragged, setDragged] = useState<string | null>(null);
  const [accounts, setAccounts] = useMyAccountsOpen();
  const [accountsUsed, setAccountsUsed] = useState(false);
  if (accounts && !accountsUsed) setAccountsUsed(true);

  const onRoom = useCallback(
    (width: number) => {
      const fits = roomFor(width);
      setRoom(fits);
      setDesk((d) => fit(d, fits));
    },
    [setDesk],
  );
  const openHere = (path: string) => setDesk((d) => go(d, d.front, path));
  const openBeside = (path: string) => setDesk((d) => beside(d, path, room));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        setDesk((d) => step(d, d.front, e.key === 'ArrowLeft' ? -1 : 1));
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.shiftKey && e.code === 'Space') setAsking((o) => !o && !business);
      else if (e.shiftKey) return;
      else if (k === 'k') setSearching((o) => !o);
      else if (k === 't') setDesk((d) => openTab(d, home));
      else if (k === 'w') setDesk((d) => close(d, d.front, home));
      else if (/^[1-9]$/.test(k)) {
        setDesk((d) => (d.tabs[Number(k) - 1] ? show(d, d.tabs[Number(k) - 1]!.id) : d));
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setDesk, business, home]);

  useEffect(() => {
    const path = asked();
    if (path) setDesk((d) => go(d, d.front, path));
  }, [setDesk]);
  useEffect(
    () => appWindow?.onOpen((path) => setDesk((d) => beside(d, path, room))),
    [setDesk, room],
  );

  useEffect(
    () =>
      appWindow?.onPress((key) =>
        window.dispatchEvent(
          new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
        ),
      ),
    [],
  );

  // Ctrl+click or the middle button puts any link beside what is open, from everywhere.
  const onClick = (e: MouseEvent) => {
    if (!(e.ctrlKey || e.metaKey || e.button === 1)) return;
    const path = linkOf(e.target);
    if (!path) return;
    e.preventDefault();
    e.stopPropagation();
    openBeside(path);
  };
  const onDragStart = (e: DragEvent) => {
    const path = linkOf(e.target);
    // After this event: changing the page now would end the drag in Chrome.
    if (path) setTimeout(() => setDragged(path));
  };

  const front = desk.tabs.find((t) => t.id === desk.front)!;
  const frame = (
    <>
      <ConnectionBanner status={status} recovered={recovered} />
      <div
        className="dt-desk flex h-full flex-col"
        style={{ '--menu': `${menu}px`, '--pages': `${pages}px` } as CSSProperties}
        onClickCapture={onClick}
        onAuxClickCapture={onClick}
        onDragStartCapture={onDragStart}
        onDragEndCapture={() => setDragged(null)}
      >
        {/* The frame's own links act on the tab in front. */}
        <PlaceRouter
          place={placeOf(front)}
          onGo={(path, how) => setDesk((d) => go(d, d.front, path, how))}
          onStep={(by) => setDesk((d) => step(d, d.front, by))}
        >
          <TitleBar
            desk={desk}
            sidebar={sidebar}
            onSidebar={() => setSidebar(!sidebar)}
            onShow={(id) => setDesk((d) => show(d, id))}
            onClose={(id) => setDesk((d) => close(d, id, home))}
            onNew={() => setDesk((d) => openTab(d, home))}
            onSearch={() => setSearching(true)}
          />
          <DeskSearch
            open={searching}
            onOpenChange={setSearching}
            onGo={openHere}
            onBeside={openBeside}
          />
          {!business && <QuickAsk open={asking} onOpenChange={setAsking} onSent={openBeside} />}
          {welcome && (
            <Suspense>
              <JoinedGuide />
            </Suspense>
          )}
        </PlaceRouter>
        <div className="flex min-h-0 flex-1">
          <PlaceRouter
            place={placeOf(front)}
            onGo={(path, how) => setDesk((d) => go(d, d.front, path, how))}
            onStep={(by) => setDesk((d) => step(d, d.front, by))}
          >
            <Sidebar
              open={sidebar}
              status={status}
              version={health?.version}
              onAsk={() => setAsking(true)}
              edge={
                <MenuEdge
                  open={sidebar}
                  width={menu}
                  room={() => window.innerWidth - pages}
                  onOpen={setSidebar}
                  onWidth={(width) => {
                    setMenu(width);
                    keepWidth(width);
                  }}
                />
              }
            />
          </PlaceRouter>
          <div className="relative flex min-w-0 flex-1 flex-col">
            <Panes desk={desk} onDesk={setDesk} onRoom={onRoom} onBeside={openBeside} />
            {dragged && (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragged(null);
                  openBeside(dragged);
                }}
                className="absolute inset-0 z-40 flex justify-end pr-2 pb-2"
              >
                <div className="flex w-1/2 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-ember/60 bg-ember/8 text-sm font-medium">
                  <Columns2 className="size-5" />
                  Open beside
                </div>
              </div>
            )}
          </div>
        </div>
        <PlaceRouter
          place={placeOf(front)}
          onGo={(path, how) => setDesk((d) => go(d, d.front, path, how))}
          onStep={(by) => setDesk((d) => step(d, d.front, by))}
        >
          {business ? <RequestPulse /> : <Pulse />}
        </PlaceRouter>
        <SeeingBar />
      </div>
      {accountsUsed && (
        <Suspense fallback={null}>
          <MyAccountsSheet open={accounts} onOpenChange={setAccounts} />
        </Suspense>
      )}
    </>
  );
  return business ? frame : <Builders userId={userId}>{frame}</Builders>;
}
