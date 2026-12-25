import type { ReactNode } from 'react';
import { Link, useMatch } from 'react-router';
import { Moon, Sun, Zap } from 'lucide-react';
import type { ServerStatus } from '@/hooks/use-health';
import { AgentAvatar } from '@/components/agent-avatar';
import { useBusinessNav } from '@/components/business/nav';
import { ChatRecents } from '@/components/layout/chat-recents';
import { UpdateNote } from '@/components/layout/update-note';
import { UserMenu } from '@/components/layout/user-menu';
import { StatusPill } from '@/components/status-pill';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { moodOf } from '@/lib/agent-mood';
import { useBusinessView, useIsClient } from '@/lib/business-view';
import { NAV_ITEMS, type NavItem } from '@/lib/nav';
import { useApprovals } from '@/lib/queries';
import { useRequests } from '@/lib/requests';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { doingOf, useCrew } from './crew';
import { IconButton } from './icon-button';
import { WorkspaceButton } from './workspace-button';

const FREE_SHOWN = 6;

function Tip({ show, label, children }: { show: boolean; label: string; children: ReactNode }) {
  if (!show) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function NavRow({ item, badge, open }: { item: NavItem; badge: number; open: boolean }) {
  const here = useMatch({ path: item.to, end: item.to === '/chat' }) !== null;
  return (
    <li>
      <Tip show={!open} label={badge ? `${item.label} (${badge})` : item.label}>
        <Link
          to={item.to}
          aria-label={open ? undefined : item.label}
          aria-current={here ? 'page' : undefined}
          className={cn(
            'relative flex h-8 items-center rounded-lg text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
            open ? 'gap-2.5 px-2.5' : 'w-10 justify-center',
            here
              ? 'bg-foreground/9 text-foreground'
              : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
          )}
        >
          <item.icon className="size-4 shrink-0" />
          {open && <span className="flex-1 truncate">{item.label}</span>}
          {badge > 0 &&
            (open ? (
              <span className="min-w-5 rounded-full bg-warning px-1.5 text-center text-[11px] leading-5 font-semibold text-black">
                {badge}
              </span>
            ) : (
              <span className="absolute top-1.5 right-2 size-2 rounded-full bg-warning" />
            ))}
        </Link>
      </Tip>
    </li>
  );
}

function Title({ open, children }: { open: boolean; children: string }) {
  if (!open) return <div className="mx-2 mb-2 border-t" aria-hidden />;
  return (
    <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wider text-muted-foreground/70 uppercase">
      {children}
    </div>
  );
}

/** Your agents, live: what each does now, and who is free. */
function Crew({ open }: { open: boolean }) {
  const { busy, free } = useCrew();
  if (!busy.length && !free.length) return null;
  return (
    <section aria-label="Crew">
      <Title open={open}>Crew</Title>
      <ul className="flex flex-col gap-0.5">
        {busy.slice(0, 8).map((t) => (
          <li key={t.id}>
            <Tip show={!open} label={`${t.title}: ${doingOf(t)}`}>
              <Link
                to={`/tasks/${t.id}`}
                aria-label={open ? undefined : t.title}
                title={open ? t.title : undefined}
                className={cn(
                  'flex items-center rounded-lg transition-colors outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring',
                  open ? 'gap-2.5 px-1.5 py-1' : 'size-10 justify-center',
                )}
              >
                <AgentAvatar role={t.role} agentId={t.agentId} state={moodOf(t)} size={30} />
                {open && (
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[13px] font-medium">{t.title}</span>
                    <span className="block truncate text-[11px] text-running">{doingOf(t)}</span>
                  </span>
                )}
              </Link>
            </Tip>
          </li>
        ))}
      </ul>
      {open && free.length > 0 && (
        <Link
          to="/agents"
          className="mt-1 flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] text-muted-foreground transition-colors outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {free.slice(0, FREE_SHOWN).map((a) => (
            <AgentAvatar key={a.id} role={a.role} agentId={a.custom ? a.id : null} size={22} />
          ))}
          <span className="ml-1 truncate">{free.length} free</span>
        </Link>
      )}
    </section>
  );
}

function Menu({
  items,
  badges,
  title,
  open,
}: {
  items: NavItem[];
  badges: Record<string, number>;
  title?: string | null;
  open: boolean;
}) {
  return (['workspace', 'system'] as const).map((section) => {
    const here = items.filter((i) => i.section === section);
    const name = section === 'system' ? 'System' : title;
    if (!here.length) return null;
    return (
      <div key={section}>
        {name && <Title open={open}>{name}</Title>}
        <ul className="flex flex-col gap-px">
          {here.map((item) => (
            <NavRow key={item.to} item={item} badge={badges[item.to] ?? 0} open={open} />
          ))}
        </ul>
      </div>
    );
  });
}

function BuilderMenu({ open }: { open: boolean }) {
  const approvals = useApprovals().data?.length ?? 0;
  const requests = useRequests().data?.filter((r) => r.needsYou).length ?? 0;
  return (
    <Menu
      items={NAV_ITEMS}
      badges={{ '/approvals': approvals, '/requests': requests }}
      open={open}
    />
  );
}

/** People who ask for work, and clients: their own few places (D218, D224). */
function BusinessMenu({ open }: { open: boolean }) {
  return <Menu {...useBusinessNav()} open={open} />;
}

/** The web's menu, word for word and in its order, with the crew under it. */
export function Sidebar({
  open,
  status,
  version,
  onAsk,
  edge,
}: {
  open: boolean;
  status: ServerStatus;
  version: string | undefined;
  onAsk: () => void;
  /** Its right edge, to drag. */
  edge: ReactNode;
}) {
  const business = useBusinessView();
  const client = useIsClient();
  const { resolved, setTheme } = useTheme();
  const next = resolved === 'dark' ? 'light' : 'dark';
  return (
    <aside
      className={cn(
        'relative flex shrink-0 flex-col',
        open ? 'w-(--menu-now)' : 'w-14 items-center',
      )}
    >
      {edge}
      <div className={cn('flex w-full px-2 empty:hidden', !open && 'justify-center')}>
        <WorkspaceButton open={open} />
      </div>
      <nav
        aria-label="Main"
        className="flex min-h-0 w-full flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] px-2 pt-1 pb-3"
      >
        {business ? <BusinessMenu open={open} /> : <BuilderMenu open={open} />}
        {!business && <Crew open={open} />}
        {open && !client && <ChatRecents requests={business} />}
      </nav>
      <div className={cn('flex w-full flex-col gap-1 px-2 pb-1', !open && 'items-center')}>
        {!business && (
          <Tip show={!open} label="Quick ask (Ctrl Shift Space)">
            <button
              type="button"
              onClick={onAsk}
              aria-label={open ? undefined : 'Quick ask'}
              className={cn(
                'flex h-8 items-center rounded-lg text-[13px] text-muted-foreground transition-colors outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                open ? '@container gap-2.5 px-2.5' : 'w-10 justify-center',
              )}
            >
              <Zap className="size-4 shrink-0" />
              {open && (
                <>
                  <span className="flex-1 truncate text-left font-medium">Quick ask</span>
                  <kbd className="hidden font-mono text-[10px] @min-[11rem]:block">
                    Ctrl ⇧ Space
                  </kbd>
                </>
              )}
            </button>
          </Tip>
        )}
        <div className={cn(open && 'px-2.5')}>
          <StatusPill status={status} {...(version && { version })} bare compact={!open} />
          <UpdateNote compact={!open} />
        </div>
        <div className="flex items-center gap-1">
          <UserMenu compact={!open} arrows={false} />
          {open && (
            <IconButton
              icon={resolved === 'dark' ? Moon : Sun}
              label={`Switch to ${next} theme`}
              onClick={() => setTheme(next)}
            />
          )}
        </div>
      </div>
    </aside>
  );
}
