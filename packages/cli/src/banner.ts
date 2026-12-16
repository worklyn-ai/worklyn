import { stripVTControlCharacters } from 'node:util';
import { logTableHeader, paint } from '@worklyn/shared/log';

export interface BannerRow {
  label: string;
  value: string;
  /** Lines shown dimmed under the value (hints). */
  hint?: string[];
  kind?: 'url' | 'text' | 'muted';
}

const visible = (s: string) => stripVTControlCharacters(s).length;

/** Cut text to fit, keeping the end (paths and URLs are most telling at the end). */
const fit = (text: string, width: number) =>
  text.length <= width ? text : `…${text.slice(text.length - width + 1)}`;

/**
 * The startup card, then the header of the log table under it:
 *
 *   ╭──────────────────────────────────────────────────╮
 *   │  Worklyn v0.1.2                   ready in 340ms │
 *   ├──────────────────────────────────────────────────┤
 *   │  Open        http://localhost:5690               │
 *   │  Data        C:\Users\me\.worklyn                │
 *   ╰──────────────────────────────────────────────────╯
 *     Press Ctrl+C to stop.
 *
 *   TIME      LEVEL    SOURCE  MESSAGE
 *   ────────  ───────  ──────  ───────────────
 */
export function printBanner(
  title: string,
  rows: BannerRow[],
  readyMs?: number,
  /** Print the log table's header too; false when something comes between (D190). */
  header = true,
) {
  const pad = 2;
  const labelWidth = Math.max(...rows.map((r) => r.label.length)) + 3;
  const termWidth = process.stdout.columns || 100;
  // Wide enough for the longest value, never wider than the terminal.
  const longest = Math.max(
    44,
    ...rows.flatMap((r) => [r.value, ...(r.hint ?? [])].map((v) => labelWidth + v.length)),
  );
  const inner = Math.min(longest + pad * 2, Math.max(40, termWidth - 6));
  const valueWidth = inner - pad * 2 - labelWidth;

  const edge = (s: string) => paint('gray', s);
  const line = (content: string) =>
    `  ${edge('│')}${' '.repeat(pad)}${content}${' '.repeat(Math.max(0, inner - pad * 2 - visible(content)))}${' '.repeat(pad)}${edge('│')}`;

  const head = `${paint('bold', 'Worklyn')} ${paint('gray', title)}`;
  const ready = readyMs === undefined ? '' : paint('green', `ready in ${readyMs}ms`);
  const gap = inner - pad * 2 - visible(head) - visible(ready);

  const out = [
    '',
    `  ${edge(`╭${'─'.repeat(inner)}╮`)}`,
    line(`${head}${' '.repeat(Math.max(1, gap))}${ready}`),
    `  ${edge(`├${'─'.repeat(inner)}┤`)}`,
  ];
  for (const r of rows) {
    const text = fit(r.value, valueWidth);
    const value =
      r.kind === 'url'
        ? paint(['cyan', 'underline'], text)
        : r.kind === 'muted'
          ? paint('gray', text)
          : text;
    out.push(line(`${paint('bold', r.label.padEnd(labelWidth))}${value}`));
    for (const h of r.hint ?? [])
      out.push(line(`${' '.repeat(labelWidth)}${paint('gray', fit(h, valueWidth))}`));
  }
  out.push(
    `  ${edge(`╰${'─'.repeat(inner)}╯`)}`,
    `    ${paint('gray', 'Press')} Ctrl+C ${paint('gray', 'to stop.')}`,
    '',
  );
  process.stdout.write(`${out.join('\n')}\n${header ? logTableHeader() : ''}`);
}
