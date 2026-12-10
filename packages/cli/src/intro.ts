/**
 * The big startup logo (D98, D104): the Worklyn mark, five rounded tiles in a "W" like the web
 * logo, and the name in block letters, in the terminal's own text colour (white on dark, black
 * on light), with the middle tile in the logo's ember (D158). In a terminal that can show it, it fades in from left to right (about 0.6 s,
 * while the server starts underneath); piped output, NO_COLOR, CI and WORKLYN_NO_ANIMATION get
 * it at once, and a narrow window gets a compact one.
 */

/**
 * The five tiles, drawn on a pixel grid and turned into half blocks (two pixels per cell),
 * plus which cells belong to the middle (ember) tile alone.
 */
function drawMark(): { rows: string[]; ember: boolean[][] } {
  const tile = 6;
  const step = 5;
  const corners = [0, 1, 2, 3, 4].map((i) => [i * step, i % 2 ? step : 0] as const);
  const width = 4 * step + tile;
  const height = step + tile;
  const half = (tile - 1) / 2;
  const inTile = (i: number, x: number, y: number) => {
    const [cx, cy] = corners[i]!;
    return Math.abs(x - cx - half) + Math.abs(y - cy - half) <= half + 1;
  };
  const on = (x: number, y: number) => corners.some((_, i) => inTile(i, x, y));
  const other = (x: number, y: number) => corners.some((_, i) => i !== 2 && inTile(i, x, y));
  const rows: string[] = [];
  const ember: boolean[][] = [];
  for (let y = 0; y < height; y += 2) {
    let row = '';
    const marks: boolean[] = [];
    for (let x = 0; x < width; x++) {
      const top = on(x, y);
      const bottom = on(x, y + 1);
      row += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
      marks.push((inTile(2, x, y) || inTile(2, x, y + 1)) && !other(x, y) && !other(x, y + 1));
    }
    rows.push(row.trimEnd());
    ember.push(marks);
  }
  return { rows, ember };
}
const { rows: MARK, ember: EMBER } = drawMark();
const MARK_WIDTH = Math.max(...MARK.map((r) => r.length)) + 1;

/** WORKLYN in three-row half-block letters. */
const LETTERS: string[][] = [
  ['██   ██', '██ █ ██', '▀█▀ ▀█▀'],
  ['▄█▀▀█▄', '██  ██', '▀█▄▄█▀'],
  ['██▀▀█▄', '██▄▄█▀', '██  ▀█'],
  ['██ ▄█▀', '████  ', '██ ▀█▄'],
  ['██    ', '██    ', '██▄▄▄▄'],
  ['██  ██', '▀█▄▄█▀', '  ██  '],
  ['██▄  ██', '██▀█▄██', '██  ▀██'],
];
const NAME = [0, 1, 2].map((row) => LETTERS.map((l) => l[row]).join(' '));

const INDENT = 2;
const GAP = 4;
const TAGLINE = 'Supervised AI software teams';

/** The art as rows of text, plus the line under the name. */
function layout(columns: number, version: string) {
  const wide = columns >= INDENT + MARK_WIDTH + GAP + NAME[0]!.length + 2;
  const rows = MARK.map((m, i) => {
    const left = m.padEnd(MARK_WIDTH);
    // The name sits on rows 1–3, beside the tiles.
    if (wide && i >= 1 && i <= NAME.length) return `${left}${' '.repeat(GAP)}${NAME[i - 1]}`;
    return left;
  });
  // Text shown plainly (not as art): [row, column, text, style].
  const text: [number, number, string, 'name' | 'dim'][] = wide
    ? [[4, MARK_WIDTH + GAP, `${version}  ·  ${TAGLINE}`, 'dim']]
    : [
        [1, MARK_WIDTH + 3, 'Worklyn', 'name'],
        [2, MARK_WIDTH + 3, version, 'dim'],
        [3, MARK_WIDTH + 3, TAGLINE, 'dim'],
      ];
  const width = Math.max(...rows.map((r) => r.length));
  return { rows, text, width };
}

interface Look {
  /** 24-bit colour, 256 colours, or none. */
  depth: 24 | 8 | 1;
}

/** The terminal's own text colour, no tint: bold, dim while fading in, grey for the tagline. */
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const GREY = '\x1b[90m';
const RESET = '\x1b[0m';
/** The logo's ember, #ff7a1a (D158): true colour, or the nearest of 256. */
const emberCode = (depth: Look['depth']) =>
  depth === 24 ? '\x1b[1;38;2;255;122;26m' : '\x1b[1;38;5;208m';

/**
 * One frame. `reveal` is how far it has faded in (in columns; Infinity = done): cells past it
 * are hidden, cells just behind it are dim, the rest are bold.
 */
function frame(
  art: ReturnType<typeof layout>,
  look: Look,
  reveal: number,
  showText: boolean,
): string[] {
  const color = look.depth > 1;
  return art.rows.map((row, r) => {
    let out = ' '.repeat(INDENT);
    let last = '';
    const cells = [...row];
    const texts = showText ? art.text.filter(([tr]) => tr === r) : [];
    const end = Math.max(cells.length, ...texts.map(([, c, t]) => c + t.length));
    for (let x = 0; x < end; x++) {
      const t = texts.find(([, c, s]) => x >= c && x < c + s.length);
      if (t) {
        const ch = t[2][x - t[1]]!;
        const code = !color ? '' : t[3] === 'name' ? BOLD : GREY;
        if (code !== last) out += RESET + code;
        last = code;
        out += ch;
        continue;
      }
      const ch = cells[x] ?? ' ';
      if (ch === ' ' || x > reveal) {
        out += ' ';
        continue;
      }
      if (!color) {
        out += ch;
        continue;
      }
      const code = reveal - x < 4 ? DIM : EMBER[r]?.[x] ? emberCode(look.depth) : BOLD;
      if (code !== last) out += RESET + code;
      last = code;
      out += ch;
    }
    return (last ? out + RESET : out).replace(/\s+$/, '');
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * Show the logo. Resolves once it has finished; anything else written to stdout meanwhile
 * (start-up logs) is held and printed after it, so the animation never tears.
 */
export async function playIntro(version: string): Promise<void> {
  const out = process.stdout;
  const env = process.env;
  const tty = !!out.isTTY;
  const depth: Look['depth'] = !tty
    ? 1
    : out.hasColors?.(2 ** 24)
      ? 24
      : out.hasColors?.(256)
        ? 8
        : 1;
  const look: Look = { depth };
  const art = layout(tty ? out.columns || 80 : 120, version);
  const still = () => out.write(`\n${frame(art, look, Infinity, true).join('\n')}\n\n`);

  const animate =
    tty &&
    depth > 1 &&
    !env.CI &&
    !env.NO_COLOR &&
    env.WORKLYN_NO_ANIMATION !== '1' &&
    env.WORKLYN_NO_ANIMATION !== 'true';
  if (!animate) {
    still();
    return;
  }

  const write = out.write.bind(out);
  const held: [unknown, unknown[]][] = [];
  // Hold everyone else's output while the frames redraw in place.
  out.write = ((chunk: unknown, ...rest: unknown[]) => {
    held.push([chunk, rest]);
    const cb = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
    cb?.();
    return true;
  }) as typeof out.write;
  const showCursor = () => write('\x1b[?25h');
  process.once('exit', showCursor);

  try {
    write('\n\x1b[?25l');
    const frames = 22;
    const height = art.rows.length;
    for (let f = 0; f <= frames; f++) {
      const reveal = easeOut(f / frames) * (art.width + 6) - 2;
      const lines = frame(art, look, reveal, f >= frames - 6);
      write(`${f ? `\x1b[${height}F` : ''}${lines.map((l) => `\x1b[2K${l}`).join('\n')}\n`);
      await sleep(26);
    }
    write(
      `\x1b[${height}F${frame(art, look, Infinity, true)
        .map((l) => `\x1b[2K${l}`)
        .join('\n')}\n\n`,
    );
  } finally {
    showCursor();
    process.removeListener('exit', showCursor);
    out.write = write as typeof out.write;
    for (const [chunk, rest] of held)
      write(chunk as string, ...(rest.filter((r) => typeof r !== 'function') as []));
  }
}
