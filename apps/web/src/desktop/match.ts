/**
 * How well a place fits what was typed, from 0 (hidden) to 1: every word must be in its name or
 * its hint, and names count more. Loose letters would find "gift" in "Integrations and preferences".
 */
export function matchOf(typed: string, label: string, hint = ''): number {
  const name = label.toLowerCase();
  const all = `${name} ${hint.toLowerCase()}`;
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every((w) => all.includes(w))) return 0;
  const text = words.join(' ');
  if (name.startsWith(text)) return 1;
  if (name.includes(` ${text}`)) return 0.9;
  return words.every((w) => name.includes(w)) ? 0.7 : 0.3;
}
