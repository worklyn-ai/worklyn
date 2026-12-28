import type { LucideIcon } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { keysHere } from '@/lib/keyboard-shortcuts';
import { cn } from '@/lib/utils';

export function IconButton({
  icon: Icon,
  label,
  keys,
  onClick,
  disabled,
  className,
}: {
  icon: LucideIcon;
  label: string;
  keys?: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30',
            className,
          )}
        >
          <Icon className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
        {keys && <span className="ml-2 opacity-60">{keysHere(keys)}</span>}
      </TooltipContent>
    </Tooltip>
  );
}
