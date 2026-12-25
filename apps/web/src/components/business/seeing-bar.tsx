import { Button } from '@/components/ui/button';
import { seen, stopSeeing } from '@/lib/see-as';

/** While an owner looks at Worklyn as a client does (D225). */
export function SeeingBar() {
  if (!seen) return null;
  return (
    <div
      role="status"
      className="sticky bottom-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-warning/40 bg-background/95 px-4 py-3 text-sm backdrop-blur-md md:px-8"
    >
      <span className="min-w-0">
        You see what <span className="font-medium">{seen.name}</span> ({seen.client}) sees. You can
        look, not change.
      </span>
      <Button size="sm" onClick={() => stopSeeing()}>
        Stop
      </Button>
    </div>
  );
}
