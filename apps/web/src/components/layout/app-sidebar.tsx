import type { ComponentType, ReactNode } from 'react';
import { motion } from 'motion/react';
import { NavLink, useMatch, useResolvedPath } from 'react-router';
import { ChatRecents } from '@/components/layout/chat-recents';
import { Logo, LogoMark } from '@/components/layout/logo';
import { StatusCounters } from '@/components/layout/status-counters';
import { UserMenu } from '@/components/layout/user-menu';
import { statusText, StatusPill } from '@/components/status-pill';
import { UpdateNote } from '@/components/layout/update-note';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ServerStatus } from '@/hooks/use-health';
import { NAV_ITEMS, type NavItem } from '@/lib/nav';
import { useApprovals } from '@/lib/queries';
import { useRequests } from '@/lib/requests';
import { useSidebarOpen } from '@/lib/sidebar';
import { cn } from '@/lib/utils';

const SHORTCUT =
  typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘B' : 'Ctrl+B';

/** A tooltip to the right of the item, shown only while the sidebar is closed. */
function SideTip({
  show,
  label,
  children,
}: {
  show: boolean;
  label: string;
  children: React.ReactElement;
}) {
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

function NavEntry({
  item,
  index,
  badge = 0,
  collapsed,
  roomy,
}: {
  item: NavItem;
  index: number;
  badge?: number;
  collapsed: boolean;
  roomy: boolean;
}) {
  const end = item.to === '/chat';
  // Worked out here rather than through NavLink's className/children functions: the
  // tooltip trigger (Radix Slot) merges className as a string and would break them.
  const isActive = useMatch({ path: useResolvedPath(item.to).pathname, end }) !== null;

  return (
    <motion.li
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: 0.04 * index, duration: 0.3 }}
    >
      <SideTip show={collapsed} label={badge > 0 ? `${item.label} (${badge})` : item.label}>
        <NavLink
          to={item.to}
          end={end}
          aria-label={collapsed ? item.label : undefined}
          className={cn(
            'group relative flex items-center rounded-xl text-sm outline-none transition-colors',
            collapsed ? 'size-10 justify-center' : cn('gap-3 px-3', roomy ? 'h-11' : 'h-9'),
            'focus-visible:ring-2 focus-visible:ring-ring/60',
            isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            !isActive && collapsed && 'hover:bg-accent/70',
          )}
        >
          {isActive && (
            <motion.span
              layoutId="sidebar-active"
              className={cn(
                'absolute inset-0 rounded-xl',
                collapsed ? 'bg-primary/15' : 'bg-primary/10',
              )}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            />
          )}
          <item.icon
            strokeWidth={collapsed ? 1.75 : 2}
            className={cn(
              'relative shrink-0 transition-transform duration-300 group-hover:scale-110',
              collapsed ? 'h-[18px] w-[18px]' : 'h-4 w-4',
              isActive && 'text-primary',
            )}
          />
          {!collapsed && <span className="relative flex-1 truncate font-medium">{item.label}</span>}
          {badge > 0 &&
            (collapsed ? (
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-warning ring-2 ring-background" />
            ) : (
              <motion.span
                key={badge}
                initial={{ scale: 0.6 }}
                animate={{ scale: 1 }}
                className="relative min-w-5 rounded-full bg-warning px-1.5 text-center text-[11px] font-semibold leading-5 text-black"
              >
                {badge}
              </motion.span>
            ))}
        </NavLink>
      </SideTip>
    </motion.li>
  );
}

function SectionTitle({
  collapsed,
  named = false,
  children,
}: {
  collapsed: boolean;
  /** Someone's name: written as it is. */
  named?: boolean;
  children: string;
}) {
  if (collapsed) return <div className="mx-2 mb-2 border-t" aria-hidden />;
  return (
    <div
      title={named ? children : undefined}
      className={cn(
        'px-3 pb-2 font-medium',
        named
          ? 'truncate text-sm text-foreground'
          : 'text-[11px] tracking-wider text-muted-foreground/70 uppercase',
      )}
    >
      {children}
    </div>
  );
}

/**
 * The open/close glyph (one icon for both, as in TikTok): a rounded square outline whose
 * left column is filled solid.
 */
function SidebarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={cn('h-5 w-5 shrink-0', className)}>
      <rect
        x="3.75"
        y="3.75"
        width="16.5"
        height="16.5"
        rx="3.25"
        stroke="currentColor"
        strokeWidth={1.5}
      />
      {/* The filled column follows the frame's rounded left corners. */}
      <path
        d="M7 3.75H9.75V20.25H7A3.25 3.25 0 0 1 3.75 17V7A3.25 3.25 0 0 1 7 3.75Z"
        fill="currentColor"
      />
    </svg>
  );
}

const toggleClass =
  'group flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground outline-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60';

export type SidebarMenu = ComponentType<{ collapsed?: boolean; roomy?: boolean }>;

/** A menu; `roomy` has taller rows, for a finger. `children` go under it while it is open. */
export function NavList({
  items,
  badges = {},
  collapsed = false,
  roomy = false,
  title,
  children,
}: {
  items: NavItem[];
  badges?: Record<string, number>;
  collapsed?: boolean;
  roomy?: boolean;
  /** Above the first part, in place of "Workspace". */
  title?: string | null | undefined;
  children?: ReactNode;
}) {
  return (
    <nav
      className={cn(
        'mt-8 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto [scrollbar-width:thin]',
        collapsed ? 'items-center gap-3' : '-mx-1 px-1',
      )}
      aria-label="Main"
    >
      {(['workspace', 'system'] as const).map((section) => {
        const here = items.filter((i) => i.section === section);
        if (here.length === 0) return null;
        return (
          <div key={section}>
            <SectionTitle collapsed={collapsed} named={!!title && section === 'workspace'}>
              {section === 'system' ? 'System' : title || 'Workspace'}
            </SectionTitle>
            <ul className={cn('flex flex-col', collapsed ? 'gap-1' : 'gap-0.5')}>
              {here.map((item) => (
                <NavEntry
                  key={item.to}
                  item={item}
                  index={items.indexOf(item)}
                  collapsed={collapsed}
                  roomy={roomy}
                  badge={badges[item.to] ?? 0}
                />
              ))}
            </ul>
          </div>
        );
      })}
      {!collapsed && children}
    </nav>
  );
}

/** Everything developers can open. */
export function SidebarNav(props: { collapsed?: boolean; roomy?: boolean }) {
  const approvals = useApprovals().data?.length ?? 0;
  const requests = useRequests().data?.filter((r) => r.needsYou).length ?? 0;
  return (
    <NavList
      {...props}
      items={NAV_ITEMS}
      badges={{ '/approvals': approvals, '/requests': requests }}
    >
      <ChatRecents />
      <StatusCounters />
    </NavList>
  );
}

export function AppSidebar({
  status,
  version,
  nav: Nav,
}: {
  status: ServerStatus;
  version?: string;
  nav: SidebarMenu;
}) {
  const [open, setOpen] = useSidebarOpen();
  const collapsed = !open;

  return (
    <aside
      className={cn(
        'sticky top-0 hidden h-screen shrink-0 flex-col overflow-x-hidden border-r bg-sidebar py-5 backdrop-blur-xl transition-[width] duration-200 ease-out md:flex',
        collapsed ? 'w-16 items-center px-3' : 'w-64 px-3',
      )}
    >
      {collapsed ? (
        // Closed: the logo mark; hovering it turns it into the "open" button.
        <SideTip show label={`Open sidebar (${SHORTCUT})`}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open sidebar"
            className={cn(toggleClass, 'relative size-10')}
          >
            <LogoMark
              size={36}
              draw={false}
              className="transition-[opacity,transform] duration-200 group-hover:scale-75 group-hover:opacity-0 group-focus-visible:opacity-0"
            />
            <SidebarGlyph className="absolute scale-75 opacity-0 transition-[opacity,transform] duration-200 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100" />
          </button>
        </SideTip>
      ) : (
        <div className="flex items-center justify-between gap-2 pl-2">
          <Logo />
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close sidebar"
                className={toggleClass}
              >
                <SidebarGlyph />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              Close sidebar ({SHORTCUT})
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      <Nav collapsed={collapsed} />

      <div className={cn('flex flex-col gap-2 border-t pt-3', collapsed && 'items-center')}>
        {collapsed ? (
          <>
            <SideTip show label={statusLabel(status, version)}>
              <span className="flex h-6 w-10 items-center justify-center">
                <StatusPill status={status} bare compact />
              </span>
            </SideTip>
            <UpdateNote compact />
          </>
        ) : (
          <div className="px-2">
            <StatusPill status={status} {...(version !== undefined && { version })} bare />
            <UpdateNote />
          </div>
        )}
        <UserMenu compact={collapsed} />
      </div>
    </aside>
  );
}

function statusLabel(status: ServerStatus, version?: string) {
  const base = statusText(status);
  return version && status === 'online' ? `${base} · v${version}` : base;
}
