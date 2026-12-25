import { useEffect, useState } from 'react';
import { LayoutGroup } from 'motion/react';
import { Menu } from 'lucide-react';
import { useLocation } from 'react-router';
import type { SidebarMenu } from '@/components/layout/app-sidebar';
import { Logo } from '@/components/layout/logo';
import { UpdateNote } from '@/components/layout/update-note';
import { UserMenu } from '@/components/layout/user-menu';
import { ViewToggle } from '@/components/layout/view-toggle';
import { StatusPill } from '@/components/status-pill';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { ServerStatus } from '@/hooks/use-health';
import { useMyAccountsOpen } from '@/lib/accounts';

/** The sidebar on a phone (D200): the same menu, sliding in from a button in the top bar. */
export function MobileMenu({
  status,
  version,
  nav: Nav,
  waiting,
}: {
  status: ServerStatus;
  version?: string;
  nav: SidebarMenu;
  waiting: number;
}) {
  const [open, setOpen] = useState(false);
  // Going somewhere closes it, however it happened: a link, the back button, a new chat.
  const { key } = useLocation();
  const [shownAt, setShownAt] = useState(key);
  if (key !== shownAt) {
    setShownAt(key);
    setOpen(false);
  }
  // "Your accounts" opens over the page, not over this menu.
  const [accounts, setAccounts] = useMyAccountsOpen();
  if (accounts) {
    setAccounts(false);
    setOpen(false);
  }
  // A phone turned on its side, or a wider window, has the sidebar again.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 48rem)');
    const close = () => wide.matches && setOpen(false);
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={waiting > 0 ? `Open menu (${waiting} waiting for you)` : 'Open menu'}
        className="relative -ml-2 grid size-10 shrink-0 place-items-center rounded-xl text-muted-foreground outline-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 md:hidden"
      >
        <Menu className="size-5" />
        {waiting > 0 && (
          <span className="absolute top-2 right-2 size-2 rounded-full bg-warning ring-2 ring-background" />
        )}
      </SheetTrigger>
      <SheetContent
        side="left"
        aria-describedby={undefined}
        // Focus the menu, not its first link: no ring appears after a tap.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        className="w-[min(19rem,85vw)] gap-0 bg-background px-3 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] outline-none data-[state=closed]:duration-200 data-[state=open]:duration-300"
      >
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <div className="pl-2">
          <Logo animate={false} />
        </div>
        <ViewToggle className="mx-1 mt-4 h-10 text-sm sm:hidden" />
        {/* Its own group: the highlight must not fly over from the hidden sidebar's. */}
        <LayoutGroup id="mobile-menu">
          <Nav roomy />
        </LayoutGroup>
        <div className="flex flex-col gap-2 border-t pt-3">
          <div className="px-2">
            <StatusPill status={status} {...(version !== undefined && { version })} bare />
            <UpdateNote />
          </div>
          <UserMenu />
        </div>
      </SheetContent>
    </Sheet>
  );
}
