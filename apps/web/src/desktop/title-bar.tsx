import { PanelLeft, Plus, Search, X } from 'lucide-react';
import { AiStatus } from '@/components/ai/ai-status';
import { InboxBell } from '@/components/layout/inbox-bell';
import { LogoMark } from '@/components/layout/logo';
import { ViewToggle } from '@/components/layout/view-toggle';
import { appWindow } from '@/lib/app-window';
import { useBusinessView } from '@/lib/business-view';
import { isMac, keysHere } from '@/lib/keyboard-shortcuts';
import { seen } from '@/lib/see-as';
import { cn } from '@/lib/utils';
import { placeOf, type Desk } from './desk';
import { IconButton } from './icon-button';
import { MenuLine } from './menu-line';
import { PlaceIcon, PlaceTitle } from './place';

/** The window's top line: what is open, search, and what the web has at the top right. */
export function TitleBar({
  desk,
  sidebar,
  onSidebar,
  onShow,
  onClose,
  onNew,
  onSearch,
}: {
  desk: Desk;
  sidebar: boolean;
  onSidebar: () => void;
  onShow: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onSearch: () => void;
}) {
  const business = useBusinessView();
  return (
    <header className="dt-bar flex h-11 shrink-0 items-center gap-1 pl-2">
      <div
        className={cn(
          'flex shrink-0 items-center gap-1',
          sidebar &&
            // A Mac has the menu at the top of the screen, and the window's buttons here.
            (appWindow && isMac
              ? 'w-[max(5rem,calc(var(--menu-now)-1rem-env(titlebar-area-x,0px)))]'
              : 'w-[max(13.5rem,calc(var(--menu-now)-1rem))]'),
        )}
      >
        <LogoMark size={34} />
        {/* In the app the logo and the window's name say Worklyn; the line is for the menu. */}
        {appWindow ? (
          <span className="flex-1">
            <MenuLine />
          </span>
        ) : (
          sidebar && (
            <span className="flex-1 font-brand text-lg leading-none font-semibold tracking-[-0.02em]">
              Worklyn
            </span>
          )
        )}
        <IconButton
          icon={PanelLeft}
          label={sidebar ? 'Close the menu' : 'Open the menu'}
          keys="Ctrl B"
          onClick={onSidebar}
        />
      </div>
      <div role="tablist" aria-label="Open" className="ml-1 flex min-w-0 items-center gap-0.5">
        {desk.tabs.map((t) => {
          const { path } = placeOf(t);
          const front = desk.front === t.id;
          const shown = desk.shown.includes(t.id);
          return (
            <div
              key={t.id}
              onAuxClick={(e) => e.button === 1 && onClose(t.id)}
              className={cn(
                'group relative flex h-8 max-w-52 min-w-9 items-center rounded-lg text-[13px] transition-colors',
                front
                  ? 'bg-foreground/9 text-foreground'
                  : shown
                    ? 'text-foreground hover:bg-foreground/5'
                    : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={front}
                onClick={() => onShow(t.id)}
                className="flex h-full min-w-0 items-center gap-2 rounded-lg pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PlaceIcon path={path} className="size-3.5 shrink-0" />
                <span className="truncate">
                  <PlaceTitle path={path} />
                </span>
              </button>
              <button
                type="button"
                aria-label="Close tab"
                onClick={() => onClose(t.id)}
                className={cn(
                  'mr-1.5 rounded p-0.5 transition-opacity hover:bg-foreground/10 focus-visible:opacity-100',
                  front ? 'opacity-60 hover:opacity-100' : 'opacity-0 group-hover:opacity-100',
                )}
              >
                <X className="size-3" />
              </button>
              {/* On the desk now, beside the one in front. */}
              {shown && !front && (
                <span className="absolute inset-x-3 -bottom-0.5 h-px bg-foreground/35" />
              )}
            </div>
          );
        })}
        <IconButton icon={Plus} label="New tab" keys="Ctrl T" onClick={onNew} />
      </div>
      <span className="min-w-4 flex-1" />
      <button
        type="button"
        onClick={onSearch}
        aria-label="Search or jump to anything"
        className="flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring lg:w-52"
      >
        <Search className="size-3.5" />
        <span className="hidden flex-1 text-left whitespace-nowrap lg:block">
          Search or jump to…
        </span>
        <kbd className="hidden font-mono text-[10px] lg:block">{keysHere('Ctrl K')}</kbd>
      </button>
      <ViewToggle stay className="hidden h-8 lg:flex" />
      {!business && <AiStatus />}
      {!seen && <InboxBell />}
    </header>
  );
}
