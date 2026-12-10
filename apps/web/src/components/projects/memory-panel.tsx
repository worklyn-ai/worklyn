import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bot, Brain, Check, Pin, PinOff, Plus, Trash2, UserRound, X } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { MEMORY_KIND_LABELS, type Memory, type MemoryKind } from '@worklyn/shared';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Pager } from '@/components/ui/pager';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import {
  useAddMemory,
  useBulkMemories,
  useDeleteMemory,
  useMemories,
  useUpdateMemory,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Shimmer } from '@/components/ui/loading';

const KINDS = Object.keys(MEMORY_KIND_LABELS) as MemoryKind[];
const KIND_OPTIONS = KINDS.map((k) => ({ value: k, label: MEMORY_KIND_LABELS[k] }));

function Source({ m }: { m: Memory }) {
  if (m.source === 'agent') {
    return (
      <span className="inline-flex items-center gap-1">
        <Bot className="h-3 w-3" />
        Suggested by an agent
        {m.sourceTaskId && (
          <>
            {' · '}
            <Link to={`/tasks/${m.sourceTaskId}`} className="underline underline-offset-2">
              task
            </Link>
          </>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <UserRound className="h-3 w-3" />
      {m.source === 'review' ? 'From a review' : 'Added'}
      {m.createdBy && ` by ${m.createdBy.name}`}
    </span>
  );
}

function MemoryRow({
  m,
  projectId,
  selected,
  onSelect,
}: {
  m: Memory;
  projectId: string;
  selected: boolean;
  onSelect: (on: boolean) => void;
}) {
  const update = useUpdateMemory(projectId);
  const remove = useDeleteMemory(projectId);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  const suggested = m.status === 'suggested';
  const save = () =>
    update.mutate(
      { id: m.id, input: { text } },
      { onSuccess: () => setEditing(false), onError: (err) => toast.error(errorMessage(err)) },
    );
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className={cn(
        'flex gap-3 rounded-xl border p-3',
        suggested && 'border-dashed',
        selected && 'border-primary/50 bg-primary/5',
      )}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={(on) => onSelect(on === true)}
        aria-label={'Select: ' + m.text.slice(0, 40)}
        className="mt-1"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Pick
            size="sm"
            aria-label="Kind"
            value={m.kind}
            onChange={(kind) => update.mutate({ id: m.id, input: { kind: kind as MemoryKind } })}
            options={KIND_OPTIONS}
            className="h-6 border-transparent px-1.5 text-[11px] text-muted-foreground hover:border-input"
          />
          {m.pinned && <Pin className="h-3 w-3 text-primary" aria-label="Pinned" />}
        </div>
        {editing ? (
          <div className="mt-1 flex gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            <Button size="sm" onClick={save} disabled={update.isPending}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="mt-1 block w-full text-left text-sm [overflow-wrap:anywhere] hover:text-foreground/80"
            title="Click to edit"
          >
            {m.text}
          </button>
        )}
        <p className="mt-1 text-[11px] text-muted-foreground">
          <Source m={m} /> · {timeAgo(m.createdAt)}
        </p>
      </div>
      <div className="flex shrink-0 items-start gap-1">
        {suggested ? (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => update.mutate({ id: m.id, input: { status: 'active' } })}
            >
              <Check className="h-3.5 w-3.5" />
              Keep
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground"
              aria-label="Dismiss"
              onClick={() => remove.mutate(m.id)}
            >
              <X className="h-4 w-4" />
            </Button>
          </>
        ) : (
          <>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground"
              aria-label={m.pinned ? 'Unpin' : 'Pin to the top'}
              onClick={() => update.mutate({ id: m.id, input: { pinned: !m.pinned } })}
            >
              {m.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              aria-label="Delete"
              onClick={() => remove.mutate(m.id)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </>
        )}
      </div>
    </motion.li>
  );
}

type Filter = 'all' | 'review' | 'kept';
const PAGE_SIZE = 10;

/**
 * Project memory (D70): what every agent on this project reads before it works. Filtered by
 * kept or to review, ten at a time, with many kept or removed at once (D142).
 */
export function MemoryPanel({ projectId }: { projectId: string }) {
  const memories = useMemories(projectId);
  const add = useAddMemory(projectId);
  const bulk = useBulkMemories(projectId);
  const [kind, setKind] = useState<MemoryKind>('convention');
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmRemove, setConfirmRemove] = useState(false);

  const list = memories.data ?? [];
  const toReview = list.filter((m) => m.status === 'suggested');
  const kept = list.filter((m) => m.status === 'active');
  // To review first: those wait for someone.
  const shownAll =
    filter === 'review' ? toReview : filter === 'kept' ? kept : [...toReview, ...kept];
  const pages = Math.max(1, Math.ceil(shownAll.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = shownAll.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  // Only what still exists counts as selected.
  const chosen = list.filter((m) => selected.has(m.id));
  const chosenToReview = chosen.filter((m) => m.status === 'suggested').length;
  const pageAllSelected = shown.length > 0 && shown.every((m) => selected.has(m.id));

  const pick = (f: Filter) => {
    setFilter(f);
    setPage(0);
    setSelected(new Set());
    setConfirmRemove(false);
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const togglePage = (on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const m of shown) {
        if (on) next.add(m.id);
        else next.delete(m.id);
      }
      return next;
    });
  const run = (action: 'keep' | 'remove') =>
    bulk.mutate(
      {
        ids: (action === 'keep' ? chosen.filter((m) => m.status === 'suggested') : chosen).map(
          (m) => m.id,
        ),
        action,
      },
      {
        onSuccess: ({ changed }) => {
          toast.success(
            action === 'keep'
              ? `Kept ${changed} note${changed === 1 ? '' : 's'}`
              : `Removed ${changed} note${changed === 1 ? '' : 's'}`,
          );
          setSelected(new Set());
          setConfirmRemove(false);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 3) return;
    add.mutate(
      { kind, text: text.trim() },
      {
        onSuccess: () => {
          setText('');
          toast.success('Remembered');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const tabs: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: list.length },
    { id: 'review', label: 'To review', count: toReview.length },
    { id: 'kept', label: 'Kept', count: kept.length },
  ];

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
        <Pick
          aria-label="Kind"
          value={kind}
          onChange={(v) => setKind(v as MemoryKind)}
          options={KIND_OPTIONS}
        />
        <Input
          aria-label="What to remember"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Services return Result objects instead of throwing"
          className="min-w-0 flex-1"
        />
        <Button type="submit" disabled={text.trim().length < 3 || add.isPending}>
          <Plus className="h-4 w-4" />
          Remember
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Show" className="flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={filter === t.id}
              onClick={() => pick(t.id)}
              className={cn(
                'rounded-full px-3 py-1.5 text-sm transition-colors',
                filter === t.id
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
              <span className="ml-1.5 text-muted-foreground tabular-nums">{t.count}</span>
            </button>
          ))}
        </div>
        {shown.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              checked={pageAllSelected}
              onCheckedChange={(on) => togglePage(on === true)}
              aria-label="Select everything on this page"
            />
            Select this page
          </label>
        )}
      </div>

      {chosen.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 px-3 py-2 text-sm shadow-sm backdrop-blur">
          <span className="font-medium tabular-nums">{chosen.length} selected</span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {chosenToReview > 0 && (
              <Button size="sm" disabled={bulk.isPending} onClick={() => run('keep')}>
                <Check className="h-3.5 w-3.5" />
                Keep {chosenToReview}
              </Button>
            )}
            {confirmRemove ? (
              <Button
                size="sm"
                variant="destructive"
                disabled={bulk.isPending}
                onClick={() => run('remove')}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove {chosen.length} for good
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="text-destructive"
                disabled={bulk.isPending}
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelected(new Set());
                setConfirmRemove(false);
              }}
            >
              <X className="h-3.5 w-3.5" />
              Clear selection
            </Button>
          </span>
        </div>
      )}

      {memories.isPending ? (
        <Shimmer className="h-24 rounded-xl" />
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          <Brain className="h-6 w-6" strokeWidth={1.5} />
          {filter === 'review'
            ? 'Nothing to review. When you accept a task, its agent may suggest one note; unreviewed ones go after 30 days.'
            : filter === 'kept'
              ? 'Nothing kept yet.'
              : 'Nothing yet. Add conventions, decisions and pitfalls; agents also suggest what they learn.'}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          <AnimatePresence initial={false}>
            {shown.map((m) => (
              <MemoryRow
                key={m.id}
                m={m}
                projectId={projectId}
                selected={selected.has(m.id)}
                onSelect={(on) => toggle(m.id, on)}
              />
            ))}
          </AnimatePresence>
        </ul>
      )}
      <Pager page={current} pageSize={PAGE_SIZE} total={shownAll.length} onPage={setPage} />
    </div>
  );
}
