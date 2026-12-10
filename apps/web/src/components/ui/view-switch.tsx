import { useState } from 'react';
import { LayoutGrid, List } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ListView = 'cards' | 'list';

/** Cards or a list for a page, remembered in this browser under `key`. */
export function useListView(key: string, fallback: ListView): [ListView, (v: ListView) => void] {
  const [view, setView] = useState<ListView>(() => {
    const saved = localStorage.getItem(key);
    return saved === 'cards' || saved === 'list' ? saved : fallback;
  });
  return [
    view,
    (v) => {
      setView(v);
      localStorage.setItem(key, v);
    },
  ];
}

/** The Cards / List switch, next to a page's filters. */
export function ViewSwitch({
  value,
  onChange,
  label,
}: {
  value: ListView;
  onChange: (v: ListView) => void;
  /** e.g. "Show goals as". */
  label: string;
}) {
  const options = [
    { id: 'cards', label: 'Cards', Icon: LayoutGrid },
    { id: 'list', label: 'List', Icon: List },
  ] as const;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex h-9 items-center gap-0.5 rounded-md border p-0.5"
    >
      {options.map(({ id, label: name, Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          aria-label={name}
          title={name}
          onClick={() => onChange(id)}
          className={cn(
            'flex h-full items-center rounded px-2 transition-colors',
            value === id
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="h-4 w-4" />
        </button>
      ))}
    </div>
  );
}
