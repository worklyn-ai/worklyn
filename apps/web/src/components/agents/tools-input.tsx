import { useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ToolsInputProps {
  id: string;
  value: string[];
  onChange: (tools: string[]) => void;
  invalid?: boolean;
}

/** Chip editor for Claude Code tool names. Enter or comma adds; Backspace removes the last. */
export function ToolsInput({ id, value, onChange, invalid }: ToolsInputProps) {
  const [draft, setDraft] = useState('');

  const add = () => {
    const tool = draft.trim().replace(/,$/, '');
    if (tool && !value.includes(tool)) onChange([...value, tool]);
    setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add();
    } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div
      className={cn(
        'flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border bg-transparent px-2 py-1.5 transition-colors focus-within:border-foreground/30',
        invalid && 'border-destructive',
      )}
    >
      <AnimatePresence initial={false}>
        {value.map((tool) => (
          <motion.span
            key={tool}
            layout
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            className="inline-flex items-center gap-1 rounded-md border bg-accent/60 py-0.5 pl-2 pr-1 font-mono text-xs"
          >
            {tool}
            <button
              type="button"
              onClick={() => onChange(value.filter((t) => t !== tool))}
              aria-label={`Remove ${tool}`}
              className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.span>
        ))}
      </AnimatePresence>
      <input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={add}
        placeholder={value.length === 0 ? 'Read, Edit, Bash(npm test:*)…' : 'Add tool'}
        className="min-w-24 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground"
        spellCheck={false}
      />
    </div>
  );
}
