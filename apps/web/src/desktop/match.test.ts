import { describe, expect, it } from 'vitest';
import { matchOf } from './match';

describe('search on the desk', () => {
  it('finds whole parts of words, never loose letters', () => {
    expect(matchOf('gift', 'Settings', 'Integrations and preferences')).toBe(0);
    expect(matchOf('cart gift', 'Gift option in the cart')).toBeGreaterThan(0);
    expect(matchOf('gift shoes', 'Gift option in the cart')).toBe(0);
  });

  it('puts names before hints, and the start of a name first', () => {
    const order = [
      matchOf('task', 'Tasks', 'Every job'),
      matchOf('task', 'Quick task', ''),
      matchOf('task', 'Live', 'Watch tasks run'),
    ];
    expect(order).toEqual([...order].sort((a, b) => b - a));
    expect(new Set(order).size).toBe(3);
  });
});
