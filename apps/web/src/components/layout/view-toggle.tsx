import { useNavigate } from 'react-router';
import { setBusinessView, useBusinessView } from '@/lib/business-view';
import { useIsOwner } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** Owners look at Worklyn as developers or as Business people do (D218). */
export function ViewToggle() {
  const business = useBusinessView();
  const navigate = useNavigate();
  if (!useIsOwner()) return null;
  return (
    <div
      role="radiogroup"
      aria-label="View"
      // On a phone only in the Business view, where the bar has room: the way back.
      className={cn(
        'h-9 shrink-0 items-center rounded-full border p-0.5 text-xs sm:flex',
        business ? 'flex' : 'hidden',
      )}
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
              void navigate(i === 1 ? '/home' : '/chat');
            }}
            className={cn(
              'h-full rounded-full px-3 transition-colors',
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
