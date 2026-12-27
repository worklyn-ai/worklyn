import type { AppLook, Brand } from '@worklyn/shared';

const USES: [string, RegExp][] = [
  ['Main colour', /^(brand|primary|accent)$|^(brand|primary|accent)(?!.*(soft|fore|text|on|2))/i],
  ['Page', /^(page|background|bg|app-?bg|canvas)$/i],
  ['Cards', /^(card|surface|panel)$/i],
  ['Text', /^(ink|foreground|fg|text)$/i],
  ['Lines', /^(line|border)$/i],
  ['Errors', /danger|error|alert|destructive/i],
];

/** Corners as people say them, from what the code uses most. */
export function cornersOf(used: string[]): Brand['corners'] {
  for (const c of used) {
    // A pill says nothing: round tags stand in every design.
    if (/full|^99|^100/.test(c)) continue;
    const named = { rounded: 4, 'rounded-sm': 2, 'rounded-md': 6, 'rounded-lg': 8 }[c];
    const px = named ?? (c.startsWith('rounded') ? 14 : parseFloat(c) * (/em$/.test(c) ? 16 : 1));
    return px < 3 ? 'square' : px <= 12 ? 'soft' : 'round';
  }
  return null;
}

/** A first brand guide from what the project shows today, to correct by hand. */
export function brandFromLook(look: AppLook): Brand {
  return {
    colors: USES.flatMap(([name, is]) => {
      const c = look.colors.find((x) => is.test(x.name));
      return c ? [{ name, value: c.value }] : [];
    }),
    font: look.fonts[0] ?? '',
    corners: cornersOf(look.corners),
    rules: '',
  };
}
