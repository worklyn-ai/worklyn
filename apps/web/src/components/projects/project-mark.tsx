import { useState } from 'react';
import type { PickOption } from '@/components/ui/select';
import { initials, tintFor } from '@/components/user-avatar';
import { useProjectLogos } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * A project: its logo, else its initials in its own colour (D249). Square with soft corners,
 * where people and agents are round. Sizes come from className, e.g. "size-10 text-sm".
 */
export function ProjectMark({
  id,
  name,
  className,
}: {
  id: string;
  name: string;
  className?: string;
}) {
  const url = useProjectLogos().data?.[id];
  const [failed, setFailed] = useState<string | null>(null);
  const shown = url && failed !== url ? url : null;
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-[26%] text-[9px] leading-none font-semibold ring-1 ring-border ring-inset select-none',
        !shown && tintFor(name),
        className,
      )}
    >
      {shown ? (
        <img
          src={shown}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => setFailed(shown)}
          className="size-full object-cover"
        />
      ) : (
        initials(name).slice(0, className?.includes('text-') ? 2 : 1)
      )}
    </span>
  );
}

/** Its logo and name in a line of text. */
export function ProjectName({ id, name }: { id: string; name: string }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-bottom">
      <ProjectMark id={id} name={name} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A project in a select. */
export const projectOption = (p: { id: string; name: string }, before = ''): PickOption => ({
  value: p.id,
  label: (
    <span className="flex min-w-0 items-center gap-2">
      <ProjectMark id={p.id} name={p.name} />
      <span className="truncate">
        {before}
        {p.name}
      </span>
    </span>
  ),
});
