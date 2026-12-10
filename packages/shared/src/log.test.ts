import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, formatDuration, logTableHeader, parseLogLevel } from './log.js';

/** A stream that records what was written, and is not a terminal (so no colours). */
function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  }) as unknown as NodeJS.WriteStream;
  return { lines, stream };
}

describe('logger', () => {
  it('prints time, level, scope, message and meta on one line', () => {
    const { lines, stream } = capture();
    const log = createLogger('server', { level: 'info', out: stream, err: stream });
    log.info('Worker connected', { name: 'office pc', agents: 2 });
    expect(lines[0]).toMatch(
      /^ {2}\d\d:\d\d:\d\d {2}● info {3}server {2}Worker connected {2}name="office pc" agents=2\n$/,
    );
  });

  it('hides lines below the level and undefined meta', () => {
    const { lines, stream } = capture();
    const log = createLogger('worker', { level: 'warn', out: stream, err: stream });
    log.info('quiet');
    log.debug('quieter');
    log.warn('Lost the connection', { running: undefined });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('▲ warn   worker  Lost the connection\n');
    expect(log.enabled('info')).toBe(false);
  });

  it('adds the error message and a short stack', () => {
    const { lines, stream } = capture();
    const log = createLogger('http', { level: 'info', out: stream, err: stream });
    log.error('Request failed', new Error('boom'));
    const [first, ...stack] = lines[0]!.trimEnd().split('\n');
    expect(first).toContain('✖ error  http    Request failed: boom');
    expect(stack.length).toBeGreaterThan(0);
    expect(stack.length).toBeLessThanOrEqual(4);
  });

  it('child loggers keep the sink but change the scope', () => {
    const { lines, stream } = capture();
    createLogger('server', { level: 'info', out: stream, err: stream })
      .child('flow')
      .success('Sync works again');
    expect(lines[0]).toContain('✔ ok     flow    Sync works again');
  });
});

describe('helpers', () => {
  it('formats durations', () => {
    expect(formatDuration(820)).toBe('820ms');
    expect(formatDuration(42_000)).toBe('42s');
    expect(formatDuration(252_000)).toBe('4m 12s');
    expect(formatDuration(3_900_000)).toBe('1h 5m');
  });

  it('parses log levels, defaulting to info', () => {
    expect(parseLogLevel('DEBUG')).toBe('debug');
    expect(parseLogLevel(' warn ')).toBe('warn');
    expect(parseLogLevel('loud')).toBe('info');
    expect(parseLogLevel(undefined)).toBe('info');
  });
});

describe('log table header', () => {
  it('lines its column titles up with the log lines', () => {
    const { lines, stream } = capture();
    const log = createLogger('server', { level: 'info', out: stream, err: stream });
    log.info('Hello');
    const [titles] = logTableHeader(stream).split('\n');
    const line = lines[0]!;
    // Each title starts where its column starts in a real line.
    expect(titles!.indexOf('LEVEL')).toBe(line.indexOf('●'));
    expect(titles!.indexOf('SOURCE')).toBe(line.indexOf('server'));
    expect(titles!.indexOf('MESSAGE')).toBe(line.indexOf('Hello'));
  });
});
