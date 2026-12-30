import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bot,
  Brain,
  CheckCircle2,
  ChevronRight,
  FilePen,
  FileText,
  Globe,
  Info,
  MessageSquare,
  Play,
  Search,
  SquareTerminal,
  Wrench,
  XCircle,
  type LucideIcon,
  BookMarked,
} from 'lucide-react';
import type { ExecutionEvent, RuntimeEvent } from '@worklyn/shared';
import { cn } from '@/lib/utils';

const TOOL_ICONS: Record<string, LucideIcon> = {
  Read: FileText,
  Edit: FilePen,
  MultiEdit: FilePen,
  Write: FilePen,
  NotebookEdit: FilePen,
  Bash: SquareTerminal,
  PowerShell: SquareTerminal,
  Grep: Search,
  Glob: Search,
  WebFetch: Globe,
  WebSearch: Globe,
  Skill: BookMarked,
  Agent: Bot,
  Task: Bot,
};

const TOOL_VERBS: Record<string, string> = {
  Read: 'Read',
  Edit: 'Edited',
  MultiEdit: 'Edited',
  Write: 'Wrote',
  NotebookEdit: 'Edited',
  Bash: 'Ran',
  PowerShell: 'Ran',
  Grep: 'Searched',
  Glob: 'Listed',
  WebFetch: 'Fetched',
  WebSearch: 'Searched the web',
  Skill: 'Used skill',
  Agent: 'Delegated to',
  Task: 'Delegated to',
};

type ToolUse = Extract<RuntimeEvent, { type: 'tool_use' }>;
type ToolResult = Extract<RuntimeEvent, { type: 'tool_result' }>;

interface Row {
  key: string;
  event: RuntimeEvent;
  result?: ToolResult;
}

/**
 * An agent's message without the machine-readable block a question or suggestion is sent in
 * (D174, D176): a question shows as its text, anything else as a pointer to the chat.
 */
export function readableMessage(text: string): string {
  return text.replace(/```worklyn-proposal\s*\n([\s\S]*?)\n```/g, (_, body: string) => {
    try {
      const p = JSON.parse(body) as { kind?: unknown; question?: unknown };
      if (p.kind === 'choices' && typeof p.question === 'string') {
        return `**Question for you:** ${p.question} (answer it in the Chat tab)`;
      }
    } catch {
      /* not JSON: shown as a suggestion */
    }
    return '(A suggestion: see the Chat tab)';
  });
}

/** Pairs tool results with their tool call so each action reads as one row. */
function toRows(events: ExecutionEvent[]): Row[] {
  const rows: Row[] = [];
  const byToolId = new Map<string, Row>();
  for (const e of events) {
    if (e.event.type === 'tool_result') {
      const row = byToolId.get(e.event.id);
      if (row) {
        row.result = e.event;
        continue;
      }
    }
    const row: Row = { key: String(e.seq), event: e.event };
    if (e.event.type === 'tool_use') byToolId.set(e.event.id, row);
    rows.push(row);
  }
  return rows;
}

function ToolRow({
  use,
  result,
  live,
}: {
  use: ToolUse;
  result?: ToolResult | undefined;
  live: boolean;
}) {
  const [open, setOpen] = useState(false);
  const Icon = TOOL_ICONS[use.tool] ?? Wrench;
  const pending = !result && live;
  const failed = result && !result.ok;

  return (
    <div>
      <button
        type="button"
        onClick={() => result?.preview && setOpen((o) => !o)}
        className={cn(
          'group flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm transition-colors',
          result?.preview && 'hover:bg-accent/50',
        )}
      >
        <span
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-background/60',
            failed ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">{TOOL_VERBS[use.tool] ?? use.tool} </span>
          <span className={cn('font-mono text-[12.5px]', use.tool === 'Bash' && 'text-foreground')}>
            {use.summary || use.tool}
          </span>
        </span>
        {pending ? (
          <span className="flex gap-0.5" aria-label="In progress">
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="h-1 w-1 rounded-full bg-success"
                animate={{ opacity: [0.2, 1, 0.2] }}
                transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }}
              />
            ))}
          </span>
        ) : failed ? (
          <XCircle className="h-3.5 w-3.5 text-destructive" />
        ) : result ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-success/80" />
        ) : null}
        {result?.preview && (
          <ChevronRight
            className={cn(
              'h-3.5 w-3.5 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          />
        )}
      </button>
      <AnimatePresence initial={false}>
        {open && result?.preview && (
          <motion.pre
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="ml-12 mt-1 max-h-60 overflow-auto rounded-lg border bg-background/60 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground"
          >
            {result.preview}
          </motion.pre>
        )}
      </AnimatePresence>
    </div>
  );
}

function TextRow({
  icon: Icon,
  text,
  tone,
}: {
  icon: LucideIcon;
  text: string;
  tone?: 'muted' | 'error';
}) {
  return (
    <div className="flex gap-3 px-2 py-1.5 text-sm">
      <span
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-background/60',
          tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <p
        className={cn(
          'min-w-0 flex-1 pt-1 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]',
          tone === 'muted' && 'text-muted-foreground',
          tone === 'error' && 'text-destructive',
        )}
      >
        {text}
      </p>
    </div>
  );
}

function EventRow({ row, live }: { row: Row; live: boolean }) {
  const e = row.event;
  switch (e.type) {
    case 'tool_use':
      return <ToolRow use={e} result={row.result} live={live} />;
    case 'message':
      return <TextRow icon={MessageSquare} text={readableMessage(e.text)} />;
    case 'thinking':
      return <TextRow icon={Brain} text={e.text} tone="muted" />;
    case 'started':
      return (
        <TextRow icon={Play} text={`Agent started${e.model ? ` · ${e.model}` : ''}`} tone="muted" />
      );
    case 'log':
      return <TextRow icon={Info} text={e.text} tone={e.level === 'error' ? 'error' : 'muted'} />;
    case 'done':
      return (
        <TextRow
          icon={e.ok ? CheckCircle2 : XCircle}
          text={
            e.ok
              ? e.turns
                ? `Finished in ${e.turns} turns`
                : 'Finished'
              : 'Agent stopped with an error'
          }
          tone={e.ok ? 'muted' : 'error'}
        />
      );
    case 'tool_result':
      return null; // orphan result (its tool call is outside the window)
  }
}

export function ActivityTimeline({
  events,
  live,
  heightClass = 'max-h-[60vh]',
}: {
  events: ExecutionEvent[];
  live: boolean;
  /** Tailwind height limit for the scroll area. */
  heightClass?: string;
}) {
  const rows = useMemo(() => toRows(events), [events]);
  const endRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Follow new activity unless the user scrolled up to read.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [rows.length]);

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-muted-foreground">
        <motion.span
          className="h-2.5 w-2.5 rounded-full bg-success"
          animate={{ scale: [1, 1.6, 1], opacity: [1, 0.5, 1] }}
          transition={{ duration: 1.4, repeat: Infinity }}
        />
        {live ? 'Waiting for the agent to start…' : 'No activity recorded.'}
      </div>
    );
  }

  return (
    <div ref={containerRef} className={cn(heightClass, 'overflow-y-auto pr-1')}>
      <div className="flex flex-col gap-0.5">
        <AnimatePresence initial={false}>
          {rows.map((row) => (
            <motion.div
              key={row.key}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
            >
              <EventRow row={row} live={live} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <div ref={endRef} />
    </div>
  );
}
