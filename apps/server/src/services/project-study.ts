import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { STUDY_MAX, type Brand } from '@worklyn/shared';
import { nowIso } from './context.js';
import { parseBrand } from './projects.js';

/*
 * Getting to know a project (D248). A project that started in Worklyn grew up with it; one that
 * is moved in is a stranger. Its look is read from the files at no cost. What the files don't say
 * by themselves (what it is for, who uses it, how its screens belong together, its words and
 * rules) an AI reads once, when someone asks for it, and every agent starts from that.
 */

const BLOCK = /```worklyn-study[^\n]*\n([\s\S]*)\n[ \t]*```/i;

/** Split an answer into what to show and what to keep about the project, if anything. */
export function extractStudy(text: string): { shown: string; study: string | null } {
  const m = BLOCK.exec(text);
  const study = m?.[1]?.trim().slice(0, STUDY_MAX) ?? '';
  return study
    ? { shown: text.replace(m![0], () => `\n\n${study}\n\n`).trim(), study }
    : { shown: text, study: null };
}

export function studyInstructions(project: string): string {
  return `You get to know the project "${project}" for a team of AI agents and for the people who plan it. The project existed before it came to Worklyn, so nobody here knows it yet. You only read; you change nothing.

Read broadly before you write: the README and docs, the entry points, the routes or screens, the menu, header and page frame, the shared parts, the styles, the data model, sign-in and permissions, and two or three typical screens from top to bottom. Open real files; never guess from a name. Where something is unclear, say so.

Then answer with two or three sentences on what you found, and this block, which is kept and given to every agent and every drawing:
\`\`\`worklyn-study
## What it is
What the product does, for whom, in three sentences.
## Parts
Each main area with what people do there and where it is in the repository.
## Screens
How a typical screen is built, from outside to inside: menu, header, title, actions, content, empty and error states; widths and spacing; what it does on a phone. Then the main screens, one line each: what it shows and its most important actions, with the words on them.
## How a new screen is made here
Which files to copy or extend, which shared parts to use, how data gets there, where the texts are.
## People and permissions
Who uses it, and who may do what.
## Rules
Business rules and conventions that new work must not break.
## Words
The product's own words and what they mean.
## Open points
What you could not find out.
\`\`\`

Rules for the block: at most 6,000 characters, facts only, in English except the product's own words. Leave out a heading that has nothing true to say. Never write down keys, passwords, internal addresses, personal data or weaknesses in how the product is protected. No line with only three backticks inside. When someone asks for a correction, send the whole block again.`;
}

export async function saveStudy(db: Kysely<Database>, projectId: string, text: string) {
  const study = text.trim().slice(0, STUDY_MAX);
  await db
    .updateTable('projects')
    .set({ study: study || null, study_at: study ? nowIso() : null })
    .where('id', '=', projectId)
    .execute();
}

const CORNERS = { square: 'square', soft: 'slightly rounded', round: 'very round' };

export function brandText(b: Brand): string {
  const lines = [
    b.colors.length && `- Colours: ${b.colors.map((c) => `${c.name} ${c.value}`).join(', ')}`,
    b.font && `- Font: ${b.font}`,
    b.corners && `- Corners: ${CORNERS[b.corners]}`,
    b.rules && `- Rules:\n${b.rules}`,
  ].filter(Boolean);
  return `## Brand guide\nSet by the team. Everything people see keeps to it. Where the code shows something else, this guide decides for new work; don't restyle what exists unless the task asks for it.\n${lines.join('\n')}`;
}

/** What is known about the project, for every agent, chat and drawing. */
export async function knowledgeBlock(db: Kysely<Database>, projectId: string): Promise<string> {
  const row = await db
    .selectFrom('projects')
    .select(['brand', 'study', 'study_at'])
    .where('id', '=', projectId)
    .executeTakeFirst();
  const brand = parseBrand(row?.brand ?? null);
  return [
    brand && brandText(brand),
    row?.study &&
      `## About this project\nWritten down on ${row.study_at?.slice(0, 10)} after reading all of it. The files are right where they differ.\n\n${row.study.replace(/^(#+) /gm, '#$1 ')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
