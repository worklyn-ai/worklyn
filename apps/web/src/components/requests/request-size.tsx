import type { RequestSize } from '@worklyn/shared';
import { SIZE_LABEL } from '@/components/requests/request-status';
import { InfoTip } from '@/components/ui/info-tip';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** How large it is, and whether someone must approve it whatever its size. */
export function SizePick({
  size,
  sensitive,
  onSize,
  onSensitive,
}: {
  size: RequestSize;
  sensitive: boolean;
  onSize: (size: RequestSize) => void;
  onSensitive: (on: boolean) => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">Size</span>
        <div role="radiogroup" aria-label="Size" className="flex rounded-lg border p-0.5">
          {(['S', 'M', 'L'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={size === s}
              onClick={() => onSize(s)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs transition-colors',
                size === s ? 'bg-accent text-foreground' : 'text-muted-foreground',
              )}
            >
              {SIZE_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      <label className="flex cursor-pointer items-center gap-2">
        <Switch checked={sensitive} onCheckedChange={onSensitive} />
        Sensitive
        <InfoTip about="sensitive requests">
          Payments, personal data, sign-in or legal rules. Large or sensitive requests wait for
          someone who may approve them.
        </InfoTip>
      </label>
    </>
  );
}
