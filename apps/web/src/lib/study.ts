/** What an AI wrote about a project, in its parts (D252): one "## Title" each. */
export interface StudyPart {
  /** '' = what stands before the first title. */
  title: string;
  text: string;
}

export function studyParts(study: string): StudyPart[] {
  const parts: StudyPart[] = [{ title: '', text: '' }];
  for (const line of study.replace(/\r\n/g, '\n').split('\n')) {
    const title = /^##\s+(\S.*)$/.exec(line)?.[1]?.trim();
    if (title) parts.push({ title, text: '' });
    else parts.at(-1)!.text += `${line}\n`;
  }
  return parts.map((p) => ({ ...p, text: p.text.trim() })).filter((p) => p.title || p.text);
}

/** Together again; a part without text goes. */
export const studyText = (parts: StudyPart[]): string =>
  parts
    .filter((p) => p.text.trim())
    .map((p) => (p.title ? `## ${p.title}\n${p.text.trim()}` : p.text.trim()))
    .join('\n\n');
