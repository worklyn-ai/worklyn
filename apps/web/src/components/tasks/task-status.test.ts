import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelativeTime, timeAgo } from './task-status';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says "just now" under a minute', () => {
    expect(timeAgo(ago(0))).toBe('just now');
    expect(timeAgo(ago(59_000))).toBe('just now');
  });

  it('counts whole minutes', () => {
    expect(timeAgo(ago(60_000))).toBe('1m ago');
    expect(timeAgo(ago(5 * 60_000 + 30_000))).toBe('5m ago');
    expect(timeAgo(ago(59 * 60_000))).toBe('59m ago');
  });

  it('counts whole hours', () => {
    expect(timeAgo(ago(3_600_000))).toBe('1h ago');
    expect(timeAgo(ago(23 * 3_600_000))).toBe('23h ago');
  });

  it('counts whole days', () => {
    expect(timeAgo(ago(86_400_000))).toBe('1d ago');
    expect(timeAgo(ago(30 * 86_400_000))).toBe('30d ago');
  });

  it('treats a date in the future as "just now"', () => {
    expect(timeAgo(ago(-5 * 60_000))).toBe('just now');
  });
});

describe('RelativeTime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders a <time> with the exact local date and time as its title', () => {
    const iso = ago(5 * 60_000);
    const element = RelativeTime({ iso });
    expect(element.type).toBe('time');
    expect(element.props.dateTime).toBe(iso);
    expect(element.props.title).toBe(new Date(iso).toLocaleString());
    expect(element.props.children).toBe('5m ago');
  });
});
