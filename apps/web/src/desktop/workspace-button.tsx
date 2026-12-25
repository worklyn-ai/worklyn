import { ChevronsUpDown } from 'lucide-react';
import { appWindow } from '@/lib/app-window';
import { useMe } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** Which Worklyn this is, and the way to the others (D236). Only in the Windows app. */
export function WorkspaceButton({ open }: { open: boolean }) {
  const { data: me } = useMe();
  if (!appWindow?.workspaces || !me) return null;
  const { name } = me.organization;
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-label={`Switch workspace, now ${name}`}
      title={open ? undefined : `${name}: switch workspace`}
      onClick={(e) => {
        const at = e.currentTarget.getBoundingClientRect();
        appWindow?.workspaces?.(at.left, at.bottom + 4);
      }}
      className={cn(
        'flex h-9 shrink-0 items-center rounded-lg text-[13px] font-medium transition-colors outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring',
        open ? 'w-full gap-2.5 px-2' : 'w-10 justify-center',
      )}
    >
      <span
        aria-hidden
        className="grid size-5 shrink-0 place-items-center rounded-md bg-foreground/10 text-[11px] font-semibold uppercase"
      >
        {[...name.trim()][0] ?? 'W'}
      </span>
      {open && (
        <>
          <span className="min-w-0 flex-1 truncate text-left">{name}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </>
      )}
    </button>
  );
}
