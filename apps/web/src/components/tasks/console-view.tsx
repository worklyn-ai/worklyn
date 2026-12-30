import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { ArrowDown, Check, Copy, FolderOpen, Maximize2, Minimize2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ExecutionEvent, RuntimeEvent, TaskFile } from '@worklyn/shared';
import { api } from '@/lib/api';
import {
  EDITORS,
  FILE_REF,
  agentFolder,
  editorUrl,
  commandDir,
  inDir,
  isAbsolutePath,
  relativeTo,
  setEditor,
  setProjectFolder,
  useEditor,
  useProjectFolder,
  type Editor,
} from '@/lib/editor';
import { useLiveText } from '@/lib/live-text';
import { cn } from '@/lib/utils';
import { FileViewer, type OpenFile } from './file-viewer';
import { ProjectFolderDialog } from './project-folder-dialog';
import { copyText } from '@/lib/clipboard';

/** Opens a file the agent named (D125): click views it, Ctrl/⌘+click opens your editor. */
type OpenFileFn = (path: string, line: number | null, ctrl: boolean) => void;
const OpenFileContext = createContext<OpenFileFn | null>(null);
/** Tooltip for file links; set once per console. */
const LinkHintContext = createContext('');

/** Tools whose summary is a file path. */
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

function FileLink({
  path,
  line = null,
  children,
}: {
  path: string;
  line?: number | null;
  children?: React.ReactNode;
}) {
  const open = useContext(OpenFileContext);
  const hint = useContext(LinkHintContext);
  if (!open) return <>{children ?? path}</>;
  return (
    <button
      type="button"
      title={hint}
      onClick={(e) => {
        e.stopPropagation();
        open(path, line, e.ctrlKey || e.metaKey);
      }}
      className="cursor-pointer text-left underline decoration-zinc-600 decoration-dotted underline-offset-2 hover:text-sky-300 hover:decoration-sky-300"
    >
      {children ?? path}
    </button>
  );
}

/** Text with the file references in it turned into links. */
function Linkified({ text, dir = null }: { text: string; dir?: string | null }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(FILE_REF)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    const line = m[2] ?? m[3];
    parts.push(
      <FileLink key={at} path={inDir(dir, m[1]!)} line={line ? Number(line) : null}>
        {m[0]}
      </FileLink>,
    );
    last = at + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/**
 * The agent's run as a terminal (D123, D124): what it says, the commands it ran with their
 * output, and its file edits as diffs, in one monospace stream that follows live work. Quiet
 * steps (reading, searching) fold into one line; long output folds to its first lines.
 */

type ToolUse = Extract<RuntimeEvent, { type: 'tool_use' }>;
type ToolResult = Extract<RuntimeEvent, { type: 'tool_result' }>;

interface Call {
  key: string;
  use: ToolUse;
  result?: ToolResult;
}

type Block =
  | { kind: 'event'; key: string; event: Exclude<RuntimeEvent, ToolUse | ToolResult> }
  | { kind: 'call'; key: string; call: Call }
  | { kind: 'quiet'; key: string; calls: Call[] };

/** Tools that only look around: a run of them reads as one line. */
const QUIET = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebSearch', 'WebFetch', 'TodoWrite']);

/** How the terminal names each tool, like Claude Code's own console. */
const TOOL_NAMES: Record<string, string> = {
  Edit: 'Update',
  MultiEdit: 'Update',
  Write: 'Write',
  NotebookEdit: 'Update',
  Read: 'Read',
  Bash: 'Bash',
  PowerShell: 'PowerShell',
  Grep: 'Search',
  Glob: 'Search',
  WebFetch: 'Fetch',
  WebSearch: 'Web search',
  Skill: 'Skill',
  Agent: 'Agent',
  Task: 'Agent',
};

/** Pairs results with their calls, and folds runs of quiet calls together. */
export function toBlocks(events: ExecutionEvent[]): Block[] {
  const blocks: Block[] = [];
  const byToolId = new Map<string, Call>();
  for (const e of events) {
    const ev = e.event;
    if (ev.type === 'tool_result') {
      const call = byToolId.get(ev.id);
      if (call) call.result = ev;
      continue; // a result whose call is outside the loaded window shows nothing
    }
    const key = String(e.seq);
    if (ev.type === 'tool_use') {
      const call: Call = { key, use: ev };
      byToolId.set(ev.id, call);
      const last = blocks.at(-1);
      if (QUIET.has(ev.tool)) {
        if (last?.kind === 'quiet') last.calls.push(call);
        else blocks.push({ kind: 'quiet', key, calls: [call] });
      } else {
        blocks.push({ kind: 'call', key, call });
      }
      continue;
    }
    blocks.push({ kind: 'event', key, event: ev });
  }
  return blocks;
}

/** "Read 3 files, searched 2 patterns" for a run of quiet calls. */
export function quietSummary(calls: Call[]): string {
  const count = (tools: string[]) => calls.filter((c) => tools.includes(c.use.tool)).length;
  const parts: [number, string, string][] = [
    [count(['Read', 'LS']), 'Read', 'file'],
    [count(['Grep', 'Glob']), 'searched', 'pattern'],
    [count(['WebSearch']), 'searched the web', 'time'],
    [count(['WebFetch']), 'fetched', 'page'],
    [count(['TodoWrite']), 'updated the plan', 'time'],
  ];
  const text = parts
    .filter(([n]) => n > 0)
    .map(([n, verb, noun]) => `${verb} ${n} ${noun}${n === 1 ? '' : 's'}`)
    .join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type DiffLine = { op: ' ' | '-' | '+'; text: string };

/** A line diff (longest common subsequence), for the small texts an edit carries. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  // Too big for a full table: show it as removed then added.
  if (a.length * b.length > 250_000) {
    return [
      ...a.map((text) => ({ op: '-' as const, text })),
      ...b.map((text) => ({ op: '+' as const, text })),
    ];
  }
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ op: '-', text: a[i++]! });
    } else {
      out.push({ op: '+', text: b[j++]! });
    }
  }
  while (i < a.length) out.push({ op: '-', text: a[i++]! });
  while (j < b.length) out.push({ op: '+', text: b[j++]! });
  return out;
}

/** Lines shown before "… +N lines" (output and diffs). */
const FOLD_AT = 8;

function MoreLines({ hidden, onClick }: { hidden: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline"
    >
      … +{hidden} line{hidden === 1 ? '' : 's'} (show)
    </button>
  );
}

function Output({
  text,
  failed,
  dir = null,
}: {
  text: string;
  failed: boolean;
  /** The folder the command ran in: its output's paths are relative to it. */
  dir?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const lines = text.replace(/\s+$/, '').split('\n');
  const shown = open ? lines : lines.slice(0, FOLD_AT);
  return (
    <div className="flex gap-1 pl-4">
      <span className="shrink-0 text-zinc-600">⎿</span>
      <div className="min-w-0 flex-1">
        <pre
          className={cn(
            'whitespace-pre-wrap [overflow-wrap:anywhere]',
            failed ? 'text-rose-300' : 'text-zinc-400',
          )}
        >
          <Linkified text={shown.join('\n')} dir={dir} />
        </pre>
        {lines.length > FOLD_AT && !open && (
          <MoreLines hidden={lines.length - FOLD_AT} onClick={() => setOpen(true)} />
        )}
      </div>
    </div>
  );
}

function Diff({ changes }: { changes: NonNullable<ToolUse['changes']> }) {
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => changes.flatMap((c) => lineDiff(c.old, c.new)), [changes]);
  const added = lines.filter((l) => l.op === '+').length;
  const removed = lines.filter((l) => l.op === '-').length;
  const limit = FOLD_AT * 2;
  const shown = open ? lines : lines.slice(0, limit);
  return (
    <div className="pl-4">
      <div className="text-zinc-400">
        <span className="text-zinc-600">⎿ </span>
        {[
          added && `Added ${added} line${added === 1 ? '' : 's'}`,
          removed && `${added ? 'removed' : 'Removed'} ${removed} line${removed === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(', ') || 'No changes'}
      </div>
      <div className="mt-0.5 overflow-x-auto">
        {shown.map((l, n) => (
          <div
            key={n}
            className={cn(
              'flex whitespace-pre',
              l.op === '+' && 'bg-emerald-950/70 text-emerald-200',
              l.op === '-' && 'bg-rose-950/70 text-rose-200',
              l.op === ' ' && 'text-zinc-400',
            )}
          >
            <span className="w-5 shrink-0 select-none text-center opacity-70">
              {l.op === ' ' ? '' : l.op}
            </span>
            <span>{l.text || ' '}</span>
          </div>
        ))}
      </div>
      {lines.length > limit && !open && (
        <MoreLines hidden={lines.length - limit} onClick={() => setOpen(true)} />
      )}
    </div>
  );
}

function Dot({ result, live }: { result?: ToolResult | undefined; live: boolean }) {
  const failed = result && !result.ok;
  const pending = !result && live;
  return (
    <span
      className={cn(
        'shrink-0',
        failed ? 'text-rose-400' : pending ? 'text-amber-300' : 'text-emerald-400',
      )}
    >
      {pending ? (
        <motion.span
          animate={{ opacity: [1, 0.25, 1] }}
          transition={{ duration: 1, repeat: Infinity }}
        >
          ●
        </motion.span>
      ) : (
        '●'
      )}
    </span>
  );
}

const CallLine = memo(function CallLine({ call, live }: { call: Call; live: boolean }) {
  const { use, result } = call;
  const name = TOOL_NAMES[use.tool] ?? use.tool;
  return (
    <div>
      <div className="flex gap-2">
        <Dot result={result} live={live} />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="font-semibold text-zinc-100">{name}</span>
          {use.summary && (
            <span className="text-zinc-300">
              ({FILE_TOOLS.has(use.tool) ? <FileLink path={use.summary} /> : use.summary})
            </span>
          )}
        </span>
      </div>
      {use.changes?.length ? (
        <Diff changes={use.changes} />
      ) : result?.preview ? (
        <Output
          text={result.preview}
          failed={!result.ok}
          dir={use.tool === 'Bash' || use.tool === 'PowerShell' ? commandDir(use.summary) : null}
        />
      ) : null}
    </div>
  );
});

const QuietLine = memo(function QuietLine({ calls, live }: { calls: Call[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const last = calls.at(-1)!;
  const failed = calls.some((c) => c.result && !c.result.ok);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex gap-2 text-left text-zinc-400 hover:text-zinc-200"
      >
        <Dot
          result={failed ? calls.find((c) => c.result && !c.result.ok)!.result : last.result}
          live={live}
        />
        <span>
          {quietSummary(calls)}
          <span className="text-zinc-600"> {open ? '(hide)' : '(show)'}</span>
        </span>
      </button>
      {open && (
        <div className="mt-0.5 flex flex-col pl-4">
          {calls.map((c) => (
            <div key={c.key} className="flex gap-1 [overflow-wrap:anywhere] text-zinc-500">
              <span className="shrink-0 text-zinc-600">⎿</span>
              <span>
                {TOOL_NAMES[c.use.tool] ?? c.use.tool}{' '}
                {FILE_TOOLS.has(c.use.tool) && c.use.summary ? (
                  <FileLink path={c.use.summary} />
                ) : (
                  c.use.summary
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

const EventLine = memo(function EventLine({
  event: e,
}: {
  event: Extract<Block, { kind: 'event' }>['event'];
}) {
  switch (e.type) {
    case 'message':
      return <p className="whitespace-pre-wrap text-zinc-100 [overflow-wrap:anywhere]">{e.text}</p>;
    case 'thinking':
      return (
        <p className="whitespace-pre-wrap text-zinc-500 italic [overflow-wrap:anywhere]">
          ✻ {e.text}
        </p>
      );
    case 'started':
      return <p className="text-zinc-500">▶ Agent started{e.model ? ` · ${e.model}` : ''}</p>;
    case 'log':
      return (
        <p
          className={cn(
            'whitespace-pre-wrap [overflow-wrap:anywhere]',
            e.level === 'error'
              ? 'text-rose-400'
              : e.level === 'warn'
                ? 'text-amber-300'
                : 'text-zinc-500',
          )}
        >
          {e.text}
        </p>
      );
    case 'done':
      return (
        <p className={e.ok ? 'text-emerald-400' : 'text-rose-400'}>
          {e.ok
            ? e.turns
              ? `✓ Finished in ${e.turns} turns`
              : '✓ Finished'
            : '✗ Agent stopped with an error'}
        </p>
      );
  }
});

/** The whole run as plain text, for Copy. */
export function consoleText(blocks: Block[]): string {
  const out: string[] = [];
  const call = (c: Call) => {
    out.push(`● ${TOOL_NAMES[c.use.tool] ?? c.use.tool}(${c.use.summary})`);
    for (const ch of c.use.changes ?? []) {
      for (const l of lineDiff(ch.old, ch.new)) out.push(`  ${l.op} ${l.text}`);
    }
    if (!c.use.changes?.length && c.result?.preview) {
      out.push(...c.result.preview.split('\n').map((l) => `  ⎿ ${l}`));
    }
  };
  for (const b of blocks) {
    if (b.kind === 'call') call(b.call);
    else if (b.kind === 'quiet') b.calls.forEach(call);
    else if (b.event.type === 'message' || b.event.type === 'log') out.push(b.event.text);
    else if (b.event.type === 'thinking') out.push(`✻ ${b.event.text}`);
    else if (b.event.type === 'started') out.push(`▶ Agent started`);
    else if (b.event.type === 'done') out.push(b.event.ok ? '✓ Finished' : '✗ Stopped');
    out.push('');
  }
  return out.join('\n').trim();
}

function ToolButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
    >
      {children}
    </button>
  );
}

export function ConsoleView({
  events,
  live,
  taskId,
  projectId,
  projectName = 'this project',
  ownMachine = false,
  heightClass = 'max-h-[60vh]',
}: {
  events: ExecutionEvent[];
  live: boolean;
  /** For the answer the agent is writing right now (D95), and its files (D125). */
  taskId?: string;
  /** Whose clone on this computer Ctrl+click opens files in (D126). */
  projectId?: string;
  projectName?: string;
  /** The task ran on the viewer's own computer: Ctrl+click opens the agent's own folder. */
  ownMachine?: boolean;
  /** Tailwind height limit for the scroll area. */
  heightClass?: string;
}) {
  const blocks = useMemo(() => toBlocks(events), [events]);
  const writing = useLiveText(taskId ?? '');
  const containerRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const [copied, setCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [viewing, setViewing] = useState<OpenFile | null>(null);
  const editor = useEditor();
  const editorName = EDITORS.find((e) => e.id === editor)?.name ?? 'your editor';
  const folder = useMemo(() => agentFolder(events), [events]);
  const canOpenLocally = ownMachine && Boolean(folder);
  // Your own clone of the project (D126), for tasks that ran on another machine.
  const projectFolder = useProjectFolder(projectId);
  const [askFolder, setAskFolder] = useState<{ open: OpenFile | null } | null>(null);

  /** Opens a project file in your clone: the server first finds its full path (D125). */
  const openInClone = async (base: string, file: OpenFile) => {
    let path = file.path;
    if (taskId) {
      try {
        path = (
          await api<TaskFile>(
            'GET',
            `/api/tasks/${taskId}/file?path=${encodeURIComponent(file.path)}`,
          )
        ).path;
      } catch {
        /* not pushed yet or not found: try the path as named */
      }
    }
    window.location.href = editorUrl(editor, `${base.replace(/[\\/]$/, '')}/${path}`, file.line);
  };

  const openFileNow: OpenFileFn = (path, line, ctrl) => {
    const rel = relativeTo(folder, path);
    const outside = isAbsolutePath(rel);
    if (ctrl && canOpenLocally) {
      // The agent's own folder on this computer: exactly what it wrote.
      const abs = outside ? rel : `${folder!.replace(/[\\/]$/, '')}/${rel}`;
      window.location.href = editorUrl(editor, abs, line);
      return;
    }
    if (outside) {
      toast.info(
        'That file is outside the project, so it can only open on the machine that ran it.',
      );
      return;
    }
    if (ctrl && projectId) {
      if (projectFolder) void openInClone(projectFolder, { path: rel, line });
      else setAskFolder({ open: { path: rel, line } });
      return;
    }
    setViewing({ path: rel, line });
  };
  // One stable function for the lines (they are memoized), always calling the latest one.
  const openFileRef = useRef(openFileNow);
  useLayoutEffect(() => {
    openFileRef.current = openFileNow;
  });
  const openFile = useCallback<OpenFileFn>(
    (path, line, ctrl) => openFileRef.current(path, line, ctrl),
    [],
  );
  const linkHint =
    projectId || canOpenLocally
      ? `Click to view · Ctrl+click to open in ${editorName}`
      : 'Click to view as the agent left it';

  // The answer being written, unless it already arrived as a message.
  const lastMessage = [...blocks]
    .reverse()
    .find((b) => b.kind === 'event' && b.event.type === 'message');
  const typing =
    live &&
    writing?.trim() &&
    !(
      lastMessage?.kind === 'event' &&
      lastMessage.event.type === 'message' &&
      lastMessage.event.text.startsWith(writing.trim().slice(0, 200))
    )
      ? writing
      : null;

  // Follow new output unless the reader scrolled up, like a terminal.
  useEffect(() => {
    const el = containerRef.current;
    if (el && following) el.scrollTop = el.scrollHeight;
  }, [blocks, typing, following, full]);

  // Esc leaves full screen.
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  const onScroll = () => {
    const el = containerRef.current;
    if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const copy = async () => {
    try {
      if (!(await copyText(consoleText(blocks)))) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: nothing to do */
    }
  };

  return (
    <OpenFileContext.Provider value={taskId ? openFile : null}>
      <LinkHintContext.Provider value={linkHint}>
        {(() => {
          const panel = (
            <div
              className={cn(
                'relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#0c0c0c]',
                // Above the page (and its side cards), below the file viewer (z-50).
                full ? 'fixed inset-4 z-40 shadow-2xl' : heightClass,
              )}
            >
              <div className="flex items-center justify-between border-b border-zinc-800/80 px-3 py-1.5">
                <span className="font-mono text-[11px] text-zinc-500">
                  {live ? 'running' : 'finished'} · {events.length} events
                </span>
                <div className="flex items-center gap-0.5">
                  {(canOpenLocally || projectId) && (
                    <label
                      className="mr-1 flex items-center gap-1 font-mono text-[11px] text-zinc-500"
                      title="Ctrl+click a file to open it in this editor"
                    >
                      Open in
                      <select
                        value={editor}
                        onChange={(e) => setEditor(e.target.value as Editor)}
                        className="rounded border border-zinc-800 bg-zinc-900 px-1 py-0.5 text-zinc-300 outline-none focus-visible:ring-1 focus-visible:ring-zinc-500"
                      >
                        {EDITORS.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {projectId && (
                    <ToolButton
                      label={
                        projectFolder
                          ? `Your ${projectName} folder: ${projectFolder} (change)`
                          : `Set where ${projectName} is on this computer`
                      }
                      onClick={() => setAskFolder({ open: null })}
                    >
                      <FolderOpen
                        className={cn('h-3.5 w-3.5', projectFolder && 'text-emerald-400/80')}
                      />
                    </ToolButton>
                  )}
                  <ToolButton
                    label={copied ? 'Copied' : 'Copy the console'}
                    onClick={() => void copy()}
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </ToolButton>
                  <ToolButton
                    label={full ? 'Leave full screen (Esc)' : 'Full screen'}
                    onClick={() => setFull((f) => !f)}
                  >
                    {full ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                  </ToolButton>
                </div>
              </div>
              <div
                ref={containerRef}
                onScroll={onScroll}
                role="log"
                aria-live={live ? 'polite' : 'off'}
                aria-label="Agent console"
                className="min-h-0 flex-1 overflow-y-auto p-4 font-mono text-[12.5px] leading-relaxed text-zinc-200"
              >
                {blocks.length === 0 && !typing ? (
                  <p className="text-zinc-500">
                    {live ? 'Waiting for the agent to start…' : 'No activity recorded.'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {blocks.map((b) =>
                      b.kind === 'call' ? (
                        <CallLine key={b.key} call={b.call} live={live} />
                      ) : b.kind === 'quiet' ? (
                        <QuietLine key={b.key} calls={b.calls} live={live} />
                      ) : (
                        <EventLine key={b.key} event={b.event} />
                      ),
                    )}
                    {typing && (
                      <p className="whitespace-pre-wrap text-zinc-100 [overflow-wrap:anywhere]">
                        {typing}
                      </p>
                    )}
                  </div>
                )}
                {live && (blocks.length > 0 || typing) && (
                  <motion.span
                    aria-hidden
                    className="mt-3 inline-block h-4 w-2 bg-zinc-300"
                    animate={{ opacity: [1, 0, 1] }}
                    transition={{ duration: 1, repeat: Infinity }}
                  />
                )}
              </div>
              {!following && (
                <button
                  type="button"
                  onClick={() => setFollowing(true)}
                  className="absolute right-4 bottom-4 inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1.5 font-mono text-[11px] text-zinc-200 shadow-lg hover:bg-zinc-800"
                >
                  <ArrowDown className="h-3 w-3" />
                  {live ? 'Jump to latest' : 'Jump to end'}
                </button>
              )}
            </div>
          );
          if (!full) return panel;
          // Full screen sits on the page itself, so nothing on the page can cover it.
          return (
            <>
              <div
                className={cn(
                  heightClass,
                  'flex items-center justify-center rounded-xl border border-dashed border-zinc-700 font-mono text-xs text-zinc-500',
                )}
              >
                The console is in full screen
              </div>
              {createPortal(
                <>
                  <div
                    aria-hidden
                    onClick={() => setFull(false)}
                    className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
                  />
                  {panel}
                </>,
                document.body,
              )}
            </>
          );
        })()}
        {taskId && (
          <FileViewer
            taskId={taskId}
            file={viewing}
            onClose={() => setViewing(null)}
            localFolder={canOpenLocally ? folder : projectFolder}
          />
        )}
        {projectId && (
          <ProjectFolderDialog
            open={askFolder !== null}
            projectName={projectName}
            current={projectFolder}
            editorName={editorName}
            onClose={() => setAskFolder(null)}
            onSave={(saved) => {
              const pending = askFolder?.open ?? null;
              setProjectFolder(projectId, saved);
              setAskFolder(null);
              if (saved && pending) void openInClone(saved, pending);
            }}
          />
        )}
      </LinkHintContext.Provider>
    </OpenFileContext.Provider>
  );
}
