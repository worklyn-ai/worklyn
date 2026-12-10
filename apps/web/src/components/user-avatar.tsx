import { useState } from 'react';
import { cn } from '@/lib/utils';

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
}

/**
 * Soft tints for initials, one per person (from their name), so people in a stack are told
 * apart at a glance; light and dark variants keep the letters readable.
 */
const TINTS = [
  'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  'bg-orange-500/15 text-orange-800 dark:text-orange-300',
];

export function tintFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length]!;
}

/**
 * A person: their photo when they have one (D93), otherwise their initials. Size and text
 * size come from className, e.g. "size-8 text-xs".
 */
export function UserAvatar({
  name,
  url,
  className,
}: {
  name: string;
  url: string | null | undefined;
  className?: string;
}) {
  // A photo that fails to load (removed meanwhile) falls back to initials.
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!url && failed !== url;
  return (
    <span
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold ring-1 ring-inset ring-border select-none',
        showPhoto ? 'bg-muted/40' : tintFor(name),
        className,
      )}
    >
      {showPhoto ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onError={() => setFailed(url)}
          className="size-full object-cover"
        />
      ) : (
        <span aria-hidden>{initials(name)}</span>
      )}
    </span>
  );
}
