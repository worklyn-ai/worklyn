/** The most places in one message: more is hard to check in the next version. */
export const MAX_PLACES = 10;

/** One place in a draft someone pointed at (D265), and what should change there. */
export interface DraftPlace {
  /** Where it is in the page, so the draft can show its number there. */
  path: string;
  label: string;
  screen: string;
  text: string;
}

const where = (p: Pick<DraftPlace, 'label' | 'screen'>) =>
  [p.label && `“${p.label}”`, p.screen && `on the screen “${p.screen}”`].filter(Boolean).join(' ');

/**
 * All the changes as one message, so the AI draws once. `files` says for each place which files
 * of the message are its own, counted from 1.
 */
export function changesMessage(
  places: DraftPlace[],
  { version, files = [] }: { version?: number; files?: number[][] } = {},
): string {
  const about = version ? ` (version ${version})` : '';
  const wish = (p: DraftPlace, i: number) => {
    const own = files[i] ?? [];
    if (!own.length) return p.text.trim();
    // With one place all files are about it.
    if (places.length === 1) return p.text.trim() || 'Make it like the picture.';
    const which = `attached ${own.length === 1 ? 'file' : 'files'} ${own.join(' and ')}`;
    return p.text.trim() ? `${p.text.trim()} (see ${which})` : `Make it like ${which}.`;
  };
  if (places.length === 1) {
    const at = where(places[0]!);
    return `Draft${about}${at && `, ${at}`}: ${wish(places[0]!, 0)}`;
  }
  return [
    `Draft${about}, ${places.length} changes:`,
    ...places.map((p, i) => `${i + 1}. ${where(p) || 'A place without a name'}: ${wish(p, i)}`),
  ].join('\n');
}
