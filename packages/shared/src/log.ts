/**
 * Terminal logging for the server, workers and CLI (Node only; not exported from the
 * package root so the web bundle never sees it).
 *
 *   TIME      LEVEL    SOURCE  MESSAGE
 *   10:42:07  ● info   server  Started: Add search  worker=office-pc
 *   10:42:09  ✔ ok     server  Ready for review: Add search  worker=office-pc took=4m 12s
 *   10:42:11  ▲ warn   flow    Sync with the workspace Flow failed  reason="401 Unauthorized"
 *
 * Colours follow the terminal: off when output is piped or NO_COLOR is set, forced with
 * FORCE_COLOR. Level from WORKLYN_LOG_LEVEL (error | warn | info | debug; default info).
 */
import { inspect, styleText } from 'node:util';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type Kind = LogLevel | 'success';
type Style = Parameters<typeof styleText>[0];
/** One colour or modifier (Style also allows a list). */
type Color = Exclude<Style, readonly unknown[]>;
export type LogMeta = Record<string, unknown>;

export interface Logger {
  debug(msg: string, meta?: LogMeta): void;
  info(msg: string, meta?: LogMeta): void;
  /** Something finished well (shown as info, in green). */
  success(msg: string, meta?: LogMeta): void;
  warn(msg: string, meta?: LogMeta): void;
  error(msg: string, err?: unknown, meta?: LogMeta): void;
  /** Whether a level would be printed (skip building costly messages). */
  enabled(level: LogLevel): boolean;
  /** The same logger under another scope, e.g. log.child('flow'). */
  child(scope: string): Logger;
}

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const KINDS: Record<Kind, { icon: string; label: string; style: Color; rank: number }> = {
  debug: { icon: '·', label: 'debug', style: 'gray', rank: RANK.debug },
  info: { icon: '●', label: 'info', style: 'cyan', rank: RANK.info },
  success: { icon: '✔', label: 'ok', style: 'green', rank: RANK.info },
  warn: { icon: '▲', label: 'warn', style: 'yellow', rank: RANK.warn },
  error: { icon: '✖', label: 'error', style: 'red', rank: RANK.error },
};

/** Each scope keeps one colour, so lines from the same part are easy to follow. */
const SCOPE_STYLES: Color[] = ['magenta', 'blue', 'cyan', 'yellow', 'green', 'magentaBright'];
const KNOWN_SCOPES: Record<string, Color> = {
  server: 'magenta',
  worker: 'blue',
  http: 'gray',
  flow: 'cyan',
  git: 'yellow',
  update: 'green',
};
const scopeStyle = (scope: string): Color => {
  const known = KNOWN_SCOPES[scope];
  if (known) return known;
  let h = 0;
  for (const c of scope) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SCOPE_STYLES[h % SCOPE_STYLES.length]!;
};

export function parseLogLevel(value: string | undefined): LogLevel {
  const v = value?.trim().toLowerCase();
  return v === 'debug' || v === 'info' || v === 'warn' || v === 'error' ? v : 'info';
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const clock = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

const metaValue = (v: unknown): string => {
  if (typeof v === 'string') return /[\s="]/.test(v) ? JSON.stringify(v) : v;
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return String(v);
  return inspect(v, { breakLength: Infinity, depth: 2, colors: false });
};

/** "4m 12s", "820ms": for durations in log lines. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

interface Sink {
  level: LogLevel;
  out: NodeJS.WriteStream;
  err: NodeJS.WriteStream;
}

/**
 * Log lines are a table: fixed-width columns, so a header can sit above them.
 *   TIME      LEVEL    SOURCE  MESSAGE
 *   11:10:28  ✔ ok     server  Worker connected
 */
const COL = { time: 8, level: 7, scope: 6 } as const;
const GAP = '  ';
/** Where the message column starts; continuation lines (stacks) line up under it. */
const MESSAGE_INDENT = ' '.repeat(2 + COL.time + COL.level + COL.scope + GAP.length * 3);

/** The column titles and a rule, printed once above the first log line. */
export function logTableHeader(stream: NodeJS.WriteStream = process.stdout): string {
  const dim = (text: string) => styleText(['gray', 'bold'], text, { stream, validateStream: true });
  const titles = ['TIME'.padEnd(COL.time), 'LEVEL'.padEnd(COL.level), 'SOURCE'.padEnd(COL.scope)];
  const rule = [COL.time, COL.level, COL.scope, 40].map((w) => '─'.repeat(w)).join(GAP);
  return `  ${dim(`${titles.join(GAP)}${GAP}MESSAGE`)}\n  ${styleText('gray', rule, { stream, validateStream: true })}\n`;
}

function makeLogger(scope: string, sink: Sink): Logger {
  const write = (kind: Kind, msg: string, meta?: LogMeta, error?: unknown) => {
    const k = KINDS[kind];
    if (k.rank < RANK[sink.level]) return;
    const stream = kind === 'error' || kind === 'warn' ? sink.err : sink.out;
    const paint = (style: Style, text: string) =>
      styleText(style, text, { stream, validateStream: true });

    const parts = [
      paint('gray', clock(new Date())),
      `${paint(k.style, k.icon)} ${paint([k.style, 'bold'], k.label.padEnd(COL.level - 2))}`,
      paint(scopeStyle(scope), scope.padEnd(COL.scope)),
      kind === 'error' ? paint('red', msg) : msg,
    ];
    let line = `  ${parts.join(GAP)}`;

    const entries = Object.entries(meta ?? {}).filter(([, v]) => v !== undefined);
    if (entries.length) {
      line += `  ${entries.map(([key, v]) => `${paint('gray', `${key}=`)}${metaValue(v)}`).join(' ')}`;
    }

    if (error !== undefined) {
      const e = error instanceof Error ? error : new Error(String(error));
      if (e.message && !msg.includes(e.message)) line += paint('red', `: ${e.message}`);
      // A short stack under the line; the whole one at debug level.
      const frames = (e.stack ?? '').split('\n').slice(1);
      const shown = sink.level === 'debug' ? frames : frames.slice(0, 4);
      if (shown.length)
        line += `\n${paint('gray', shown.map((f) => `${MESSAGE_INDENT}${f.trim()}`).join('\n'))}`;
    }
    stream.write(`${line}\n`);
  };

  return {
    debug: (msg, meta) => write('debug', msg, meta),
    info: (msg, meta) => write('info', msg, meta),
    success: (msg, meta) => write('success', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    error: (msg, err, meta) => write('error', msg, meta, err),
    enabled: (level) => RANK[level] >= RANK[sink.level],
    child: (child) => makeLogger(child, sink),
  };
}

export interface LoggerOptions {
  level?: LogLevel;
  out?: NodeJS.WriteStream;
  err?: NodeJS.WriteStream;
}

/** A logger for one part of Worklyn (`server`, `worker`, ...). */
export function createLogger(scope: string, options: LoggerOptions = {}): Logger {
  return makeLogger(scope, {
    level: options.level ?? parseLogLevel(process.env.WORKLYN_LOG_LEVEL),
    out: options.out ?? process.stdout,
    err: options.err ?? process.stderr,
  });
}

/** Colour helper for banners and one-off CLI output, following the same rules. */
export function paint(
  style: Style,
  text: string,
  stream: NodeJS.WriteStream = process.stdout,
): string {
  return styleText(style, text, { stream, validateStream: true });
}

/** Logs nothing (tests, embedded use). */
export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  success: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  enabled: () => false,
  child: () => silentLogger,
};
