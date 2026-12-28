import { Fragment, useState, type ReactNode } from 'react';
import { Check, Code2, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { copyText } from '@/lib/clipboard';

/**
 * A small, safe Markdown renderer for chat answers: it builds React elements (never HTML
 * strings), so nothing an agent writes can run in the page.
 */

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (!(await copyText(code))) throw new Error('not copied');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the code and copy it manually.');
    }
  };
  return (
    <div className="my-3 overflow-hidden rounded-2xl border bg-muted/50">
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Code2 className="h-3.5 w-3.5" />
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label="Copy code"
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 pt-1 pb-4 font-mono text-[13px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** Inline: `code`, **bold**, *italic*, [links](https://…) and bare https:// links. */
function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    const t = m[0];
    if (m[1]) {
      out.push(
        <code key={k} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.88em]">
          {t.slice(1, -1)}
        </code>,
      );
    } else if (m[2]) {
      out.push(<strong key={k}>{inline(t.slice(2, -2), k)}</strong>);
    } else if (m[3]) {
      out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    } else if (m[4]) {
      const label = t.slice(1, t.indexOf(']('));
      out.push(
        <a
          key={k}
          href={m[5]}
          target="_blank"
          rel="noreferrer"
          className="text-primary underline underline-offset-2"
        >
          {label}
        </a>,
      );
    } else {
      out.push(
        <a
          key={k}
          href={t}
          target="_blank"
          rel="noreferrer"
          className="break-all text-primary underline underline-offset-2"
        >
          {t}
        </a>,
      );
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const cells = (l: string) =>
  l
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${k++}`;
    // More may follow the language: ```js title="a.js". Backticks there mean it is not a block.
    const fence = /^\s*```+\s*([\w+#.-]*)[^`]*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```+\s*$/.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push(<CodeBlock key={key} lang={fence[1] ?? ''} code={body.join('\n')} />);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const cls = level <= 2 ? 'mt-5 mb-2 text-lg font-semibold' : 'mt-4 mb-1.5 font-semibold';
      blocks.push(
        <p key={key} className={cls}>
          {inline(heading[2]!, key)}
        </p>,
      );
      i++;
      continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1]!)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push(
        <div key={key} className="my-3 overflow-x-auto rounded-xl border">
          {/* Columns keep a readable width; a wide table scrolls sideways instead of breaking words. */}
          <table className="w-max min-w-full text-sm [overflow-wrap:break-word]">
            <thead>
              <tr>
                {head.map((h, j) => (
                  <th
                    key={j}
                    className="border-b px-3 py-2 text-left font-semibold whitespace-nowrap"
                  >
                    {inline(h, `${key}h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-b last:border-0">
                  {r.map((c, ci) => (
                    <td key={ci} className="max-w-[18rem] min-w-[6rem] px-3 py-2 align-top">
                      {inline(c, `${key}r${ri}c${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!))
        body.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      blocks.push(
        <blockquote key={key} className="my-3 border-l-2 pl-4 text-muted-foreground">
          {inline(body.join(' '), key)}
        </blockquote>,
      );
      continue;
    }
    const bullet = /^\s*[-*]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const marker = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && marker.test(lines[i]!)) {
        let item = lines[i++]!.replace(marker, '');
        // Continuation lines (indented, not a new item).
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !marker.test(lines[i]!)) {
          item += ` ${lines[i++]!.trim()}`;
        }
        items.push(item);
      }
      const List = ordered ? 'ol' : 'ul';
      blocks.push(
        <List key={key} className={`my-2 space-y-1 pl-6 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((it, j) => (
            <li key={j}>{inline(it, `${key}-${j}`)}</li>
          ))}
        </List>,
      );
      continue;
    }
    // Always takes this line, whatever it is: a line nobody takes would be read forever.
    const para: string[] = [lines[i++]!];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^\s*```/.test(lines[i]!) &&
      !/^#{1,4}\s/.test(lines[i]!) &&
      !bullet.test(lines[i]!) &&
      !numbered.test(lines[i]!) &&
      !/^\s*>/.test(lines[i]!)
    ) {
      para.push(lines[i++]!);
    }
    blocks.push(
      <p key={key} className="my-2 leading-7">
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `${key}-${j}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="min-w-0 [overflow-wrap:anywhere]">{blocks}</div>;
}
