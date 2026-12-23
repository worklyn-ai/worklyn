import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { InfoTip } from '@/components/ui/info-tip';
import { Label } from '@/components/ui/label';

interface FieldProps {
  id: string;
  label: string;
  error?: string | undefined;
  /** What someone must know as they fill it in; anything longer goes in `info` (D198). */
  hint?: ReactNode;
  /** Help behind an ⓘ beside the label, with a docs page to read more. */
  info?: ReactNode;
  docs?: string;
  children: ReactNode;
}

/** Label + control + animated error/hint. The control should set id and aria-invalid. */
export function Field({ id, label, error, hint, info, docs, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
        <Label htmlFor={id} className="text-[13px] font-medium">
          {label}
        </Label>
        {info && (
          <InfoTip about={label} {...(docs && { docs })}>
            {info}
          </InfoTip>
        )}
      </div>
      {children}
      <AnimatePresence mode="wait" initial={false}>
        {error ? (
          <motion.p
            key="error"
            id={`${id}-error`}
            role="alert"
            className="text-xs text-destructive"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            {error}
          </motion.p>
        ) : hint ? (
          <motion.p
            key="hint"
            className="text-xs text-muted-foreground"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {hint}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
