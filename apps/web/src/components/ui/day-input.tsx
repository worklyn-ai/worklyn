import { useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { dayOf } from '@/lib/due';

/**
 * Picks a day, from today on. The browser keeps what is typed: a year that is half typed is no day
 * yet, and writing that back would empty the field.
 */
export function DayInput({
  start,
  onDay,
  ...props
}: Omit<ComponentProps<typeof Input>, 'type' | 'value' | 'defaultValue' | 'onChange'> & {
  start: string | null;
  /** Null while there is no whole date yet, or it is in the past. */
  onDay: (day: string | null) => void;
}) {
  // Kept as it was: React would write a changed default into the field too.
  const [first] = useState(start ?? '');
  return (
    <Input
      type="date"
      min={dayOf()}
      defaultValue={first}
      onChange={(e) => onDay(e.target.value >= dayOf() ? e.target.value : null)}
      {...props}
    />
  );
}
