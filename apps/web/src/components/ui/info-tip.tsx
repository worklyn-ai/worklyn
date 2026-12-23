import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Popover } from 'radix-ui';
import { ArrowUpRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

const DOCS = 'https://www.worklyn.team/docs/';

/** "Learn more", to a page of the public docs, e.g. "integrations#safe-by-default". */
export function LearnMore({ page, className }: { page: string; className?: string }) {
  return (
    <a
      href={`${DOCS}${page}`}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'inline-flex items-center gap-0.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline',
        className,
      )}
    >
      Learn more
      <ArrowUpRight className="size-3" />
    </a>
  );
}

/**
 * Help that stays out of the way (D198): an ⓘ that opens when pointed at, and on a tap or a key
 * press too, so it works on a phone. Never for what someone must know before acting (cost,
 * deleting, security): that stays on the page.
 */
export function InfoTip({
  about,
  docs,
  children,
}: {
  /** What it explains, for screen readers. */
  about: string;
  /** A docs page to read more. */
  docs?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);
  // A mouse opens it by pointing; there is time to move onto it, e.g. for the link.
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(leaving.current);
      setOpen(true);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      leaving.current = setTimeout(() => setOpen(false), 150);
    },
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <button
          type="button"
          aria-label={`About ${about}`}
          aria-expanded={open}
          onClick={() => setOpen(true)}
          {...hover}
          // A finger needs more room than the icon shows.
          className="relative inline-grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground/70 outline-none transition-colors after:absolute after:-inset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Info className="size-3.5" />
        </button>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          {...hover}
          className="z-[60] flex max-w-72 flex-col items-start gap-1.5 rounded-xl border bg-popover px-3 py-2.5 text-xs leading-relaxed font-normal text-popover-foreground shadow-md outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
        >
          <div>{children}</div>
          {docs && <LearnMore page={docs} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
