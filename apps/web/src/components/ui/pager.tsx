import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** "21–40 of 132" with previous / next (D84). Pages are 0-based. */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
  busy,
  compact = false,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  busy?: boolean;
  /** In a narrow place: only the arrows and the page. */
  compact?: boolean;
}) {
  if (total <= pageSize) return null;
  const pages = Math.ceil(total / pageSize);
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div
      className={cn(
        'flex items-center gap-3 text-sm text-muted-foreground',
        compact ? 'justify-center text-xs' : 'justify-between',
      )}
    >
      {!compact && (
        <span className="tabular-nums">
          {from}–{to} of {total}
        </span>
      )}
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          disabled={page === 0 || busy}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="min-w-16 text-center tabular-nums">
          {page + 1} / {pages}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={page >= pages - 1 || busy}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

/**
 * Pages of a list that is already loaded (D248). Give `of` what filters it: another filter starts
 * at the first page. When items go away, the last page that still exists is shown.
 */
export function usePages<T>(items: T[], pageSize: number, of = '') {
  const [at, setAt] = useState({ of, page: 0 });
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1);
  const page = at.of === of ? Math.min(at.page, last) : 0;
  return {
    shown: items.slice(page * pageSize, (page + 1) * pageSize),
    pager: {
      page,
      pageSize,
      total: items.length,
      onPage: (next: number) => setAt({ of, page: next }),
    },
  };
}
