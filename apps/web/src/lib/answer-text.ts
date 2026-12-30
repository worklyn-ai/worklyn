/*
 * What an AI answers can carry a block for Worklyn (a draft, a proposal). The server takes it
 * out of the finished answer; while the answer is still being written, that is done here.
 */

const BLOCK = /```worklyn-(?!study)[\s\S]*?(?:\n[ \t]*```(?=\s|$)|$)/gi;

/** An unfinished answer as people read it: no blocks, and no first half of one. */
export const readable = (text: string): string =>
  text
    .replace(BLOCK, '')
    // What the AI learned about a project is text for people too.
    .replace(/```worklyn-study[^\n]*\n?/i, '')
    .replace(/(^|\n)[ \t]*`{1,3}(?:w[\w-]*)?$/i, '')
    .trim();

/** A finished answer still has its draft in it when that was cut off or can't be shown. */
export const hasLostDraft = (text: string): boolean => /^[ \t]*```worklyn-draft/im.test(text);

/** Which block is being written right now, if any: "draft", "proposal"… */
export const blockBeingWritten = (text: string): string | null =>
  /```worklyn-(?!study)(\w+)(?:(?!\n[ \t]*```(?:\s|$))[\s\S])*$/i.exec(text)?.[1]?.toLowerCase() ??
  null;

export interface BeingDrawn {
  kit: boolean;
  title: string;
  device: string;
  /** How much of the page is written, in letters. */
  length: number;
}

/** The draft or UI kit being drawn right now (D266): its first line names it. */
export function draftBeingDrawn(text: string): BeingDrawn | null {
  const block = blockBeingWritten(text);
  if (block !== 'draft' && block !== 'kit') return null;
  const [, head = '', page = ''] =
    /```worklyn-(?:draft|kit)([^\n]*)\n?((?:(?!```worklyn-)[\s\S])*)$/i.exec(text) ?? [];
  let named: { title?: unknown; device?: unknown } = {};
  try {
    named = (JSON.parse(head) ?? {}) as typeof named;
  } catch {
    // Its first line isn't complete yet.
  }
  return {
    kit: block === 'kit',
    title: typeof named.title === 'string' ? named.title.slice(0, 120) : '',
    device: typeof named.device === 'string' ? named.device : '',
    length: page.length,
  };
}
