import { useNavigate } from 'react-router';
import { isBuilder } from '@worklyn/shared';
import { setBusinessView, useBusinessView } from '@/lib/business-view';
import { useMe } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** Owners and members (D225) build as developers, or ask as Business people do (D218). */
export function ViewToggle({
  className,
  stay = false,
}: {
  className?: string;
  /** The desktop app keeps the tabs of each view, so nothing has to open. */
  stay?: boolean;
}) {
  const business = useBusinessView();
  const navigate = useNavigate();
  const role = useMe().data?.user.role;
  if (!role || !isBuilder(role)) return null;
  return (
    <div
      role="radiogroup"
      aria-label="View"
      className={cn('flex h-9 shrink-0 items-center rounded-full border p-0.5 text-xs', className)}
    >
      {['Developer', 'Business'].map((label, i) => {
        const on = business === (i === 1);
        return (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              if (on) return;
              setBusinessView(i === 1);
              if (!stay) void navigate(i === 1 ? '/home' : '/chat');
            }}
            className={cn(
              'h-full flex-1 rounded-full px-3 transition-colors',
              on ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
