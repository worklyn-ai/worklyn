import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { Database } from '@worklyn/db';
import { KIT_MAX, KIT_PICTURES, draftDeviceSchema, type DraftDevice } from '@worklyn/shared';
import { newId, nowIso } from './context.js';
import { keepAssets, type ReadProjectFile } from './drawing-assets.js';

/*
 * The UI kit (D254). An AI that draws a screen from a list of colours gets the layout right and
 * the elements wrong. So the elements are drawn once, from the project's own code and the
 * screenshots someone adds, and a person compares them with the real app. From then on a draft
 * only decides what goes where: it reads this one page in place of many files, and Worklyn puts
 * the kit's styles in, so they are the same in every draft and cost nothing to write again.
 *
 * Nothing here knows a language or library: the kit is a picture in HTML of whatever the app is
 * built with.
 */

const KIT = /```worklyn-kit[ \t]*(\{[^\n]*\})[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/i;
const KIT_START = /```worklyn-kit[\s\S]*$/i;
const FILES = 40;

const short = (max: number) => z.string().trim().max(max).catch('');
const headSchema = z.object({
  title: short(80),
  library: short(120),
  device: draftDeviceSchema.catch('web'),
  files: z.array(z.string()).catch([]),
});

interface Kit {
  title: string;
  library: string;
  device: DraftDevice;
  files: string[];
  html: string;
}

/** Only plain paths inside the repository: they are given to git later. */
const plainPath = (f: string) =>
  /^[\w@()[\]. +-][\w@()[\]. +/-]{0,300}$/.test(f) && !f.startsWith('-') && !f.includes('..');

/** Split an answer into its text and the kit it made; `lost` when there was one it can't use. */
export function extractKit(text: string): { shown: string; kit: Kit | null; lost: boolean } {
  const m = KIT.exec(text);
  if (!m) {
    const lost = KIT_START.test(text);
    return { shown: lost ? text.replace(KIT_START, '').trim() : text, kit: null, lost };
  }
  const shown = text.replace(m[0], () => '').trim();
  const html = m[2]!.trim();
  try {
    const head = headSchema.safeParse(JSON.parse(m[1]!));
    if (head.success && kitStyle(html) && html.length <= KIT_MAX) {
      const files = [...new Set(head.data.files.map((f) => f.replace(/\\/g, '/').trim()))];
      return {
        shown,
        kit: { ...head.data, files: files.filter(plainPath).slice(0, FILES), html },
        lost: false,
      };
    }
  } catch {
    // Not a kit that can be shown.
  }
  return { shown, kit: null, lost: true };
}

/** What an answer that made a kit says to the person. */
export const KIT_MADE =
  'The kit is ready. Compare it with the real app in the project, under **Look and knowledge**, and approve it there. Tell me here what is not right.';
export const KIT_LOST = 'The kit was cut off or too large. Ask for it again.';

export function kitInstructions(project: string, app: string): string {
  const where = app
    ? `the app in the folder \`${app}\` of the project "${project}"`
    : `"${project}"`;
  return `You draw the UI kit of ${where}: one HTML page with its real elements, which later drafts of new screens are put together from. It is a picture of the app as people see it today, not a new design, and it has to pass for a screenshot. You only read; you change nothing.

The app can be anything: a website, a phone app, a desktop program, in any language, with any UI library, with several, or with none. So find out first, from the files and not from the name:
1. What it is built with and which version: the manifest or project file, and the entry point.
2. Its theme: the colours, fonts, text sizes, spacing, corners, borders and shadows it sets, in whatever form it sets them (style sheets, variables, a theme object or class, resource files, a config).
3. Its own shared parts and how they look in each state. Where the app uses a library's part without changing it, draw that library's default look for that version and platform, with the app's theme applied. Where the app changes it, the app's change counts.
4. Its page frame (menu, header, navigation) and one typical screen from top to bottom.

Read what you need and no more: "Look and screens" and "About this project" say where to look, search before you open, open about 15 files at most, and only the parts that matter of long ones. Open or search several at once in one step: it is quicker and costs less.

When there are attached screenshots of the real app, open every one. They are the truth: measure from them, and where the code seems to say something else, follow the screenshot. If you can't open pictures, say so. If the app has no screens at all, say that and send no kit. If it is new and has hardly any style yet, use the brand guide and the defaults of its library, and say so.

Then answer with at most four short sentences for a developer: what it is built with, and what you were not sure about. Then the kit, once:
\`\`\`worklyn-kit {"title":"Shop app","library":"Name and version of the UI library","device":"phone","files":["path/to/theme","path/to/button"]}
<style>
:root{--k-main:#1f3bdb;…}
body{…}
.k-button{…}
.k-button.is-disabled{…}
</style>
<main data-screen="Parts">
<section data-part="Buttons">…</section>
</main>
<main data-screen="Example">…</main>
\`\`\`
- device: "phone", "web" or "desktop": what the app really runs on. files: up to 15 files whose change would change this kit, as paths from the root of the repository.
- "Parts" has one <section data-part="Name"> for each of these the app has, in this order: Text (titles, body, small, links), Buttons (each kind, icon button, disabled), Inputs (text, select, date, search, checkbox, radio, switch; filled, empty, with an error), Cards, Lists, Tables, Tabs, Badges and labels, Messages (success, error, empty), Dialog or sheet, Menu, Header or app bar, Bottom bar. Add what is special for this app; leave out what it doesn't have. No headings of your own over them: Worklyn shows the name of each part.
- "Example" is that one typical screen of the real app, whole, with its frame, made only from these parts. People compare it with a screenshot.
- Every class starts with "k-", states are "is-…" beside it. Name them for what they are (k-button, k-button-outline, k-row). All looks are in the <style>, with the app's values as variables at the top; only a place or a width may be in a style attribute. No styles for bare elements except body.
- Real sizes: a phone is 390 wide with things to tap in the size the app gives them, a window 1200, and a web page fills whatever width it gets, as the real one does: never a fixed width or a frame around it. A screen is min-height:100vh and never a height in pixels, and bars at the bottom stay on it (position:sticky or fixed), so they are seen on every device. Never draw the phone, its clock or the window's title bar. "web" also needs its @media rules, as in the app.
- Icons: inline SVG that looks like the app's own icon set. Put each one once in a hidden <svg> at the top, as <symbol id="i-name" viewBox=…>, and show it with <svg class="k-icon"><use href="#i-name"/></svg>.
- The real logo, never one of your own: when it is a picture file in the repository, write <img class="k-logo" alt="…" src="file:path/from/the/root/logo.svg">; when the app draws it in code, copy those shapes. Worklyn puts the file in, so don't open or copy it. A menu shows what the app shows there: only the mark, or mark and name.
- The real font: when its file (woff2, woff, ttf, otf) is in the repository, name it once in the <style>: @font-face{font-family:"Name";src:url("file:path/from/the/root/name.woff2");font-weight:100 900}, for a font with one file for each weight only the regular and the bold one. When it comes from a package or the web, name it first in font-family, with the closest common font after it.
- Other pictures are a plain box in the right size and colour.
- Only HTML, one <style> and inline SVG: no scripts, no links to other sites, no other pictures or fonts. Short made-up texts in the app's language, never real names, data, keys or addresses. Keep it small, because every draft reads it: at most 28,000 characters in all, light look only, one short line for each class, only classes that are used, one element for each kind and state, three rows in a list or table. No line with only three backticks inside.
- When someone says what is not right, open the attached kit file, change that, keep the rest, and send the whole kit again.`;
}

/** Keep what the AI drew; the approved one stays in use until someone approves this one. */
export async function saveKit(
  db: Kysely<Database>,
  conversationId: string,
  kit: Kit,
  read: ReadProjectFile,
): Promise<void> {
  const chat = await db
    .selectFrom('conversations')
    .select(['organization_id', 'project_id', 'kit_app'])
    .where('id', '=', conversationId)
    .executeTakeFirst();
  if (!chat) return;
  const app = chat.kit_app ?? '';
  const pictures = await picturesOf(db, conversationId);
  const project = { id: chat.project_id, orgId: chat.organization_id };
  const html = await keepAssets(db, project, kit.html, read);
  await db.transaction().execute(async (trx) => {
    await trx
      .deleteFrom('project_kits')
      .where('project_id', '=', chat.project_id)
      .where('app', '=', app)
      .where('approved_at', 'is', null)
      .execute();
    await trx
      .insertInto('project_kits')
      .values({
        id: newId(),
        organization_id: chat.organization_id,
        project_id: chat.project_id,
        app,
        title: kit.title || app || 'UI kit',
        library: kit.library,
        device: kit.device,
        html,
        files: JSON.stringify(kit.files),
        pictures: JSON.stringify(pictures),
        conversation_id: conversationId,
        created_at: nowIso(),
      })
      .execute();
  });
}

/** The pictures people added in this chat, the newest first ones kept. */
async function picturesOf(db: Kysely<Database>, conversationId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('messages')
    .select('attachments')
    .where('conversation_id', '=', conversationId)
    .where('role', '=', 'user')
    .where('attachments', 'is not', null)
    .orderBy('created_at', 'desc')
    .execute();
  const ids = rows.flatMap((r) => JSON.parse(r.attachments ?? '[]') as string[]);
  if (!ids.length) return [];
  const images = await db
    .selectFrom('attachments')
    .select('id')
    .where('id', 'in', ids)
    .where('mime', 'like', 'image/%')
    .execute();
  const known = new Set(images.map((i) => i.id));
  return ids.filter((id) => known.has(id)).slice(0, KIT_PICTURES);
}

/* ---------- Drafts made from it ---------- */

/** The name a kit's file has for the AI, and by which a draft says which kit it uses. */
export const kitName = (app: string) =>
  `kit${app ? `-${app.replace(/[^a-z\d]+/gi, '-').replace(/^-+|-+$/g, '')}` : ''}.html`;

/** The approved kits of a project, by that name. */
export async function approvedKits(db: Kysely<Database>, projectId: string) {
  const rows = await db
    .selectFrom('project_kits')
    .select(['app', 'title', 'device', 'html'])
    .where('project_id', '=', projectId)
    .where('approved_at', 'is not', null)
    .orderBy('app')
    .execute();
  return rows.map((r) => ({ ...r, name: kitName(r.app) }));
}

const STYLE = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
const FROM_KIT = /<(style|svg) data-kit>[\s\S]*?<\/\1>\s*/gi;
const kitStyle = (html: string) =>
  [...html.matchAll(STYLE)]
    .map((m) => m[1]!.trim())
    .filter(Boolean)
    .join('\n');

/** The kit's icons that a drawing shows with <use href="#…">. */
function kitIcons(kit: string, html: string): string {
  const used = new Set([...html.matchAll(/<use\b[^>]*href="#([^"]+)"/gi)].map((m) => m[1]!));
  const icons = [...kit.matchAll(/<symbol\b[^>]*\bid="([^"]+)"[\s\S]*?<\/symbol>/gi)]
    .filter((m) => used.has(m[1]!))
    .map((m) => m[0]);
  return icons.length ? `<svg data-kit>${icons.join('')}</svg>` : '';
}

/**
 * What a drawing's own styles show and hide, and nothing else of them. It goes after the kit's:
 * a label the draft hides until something is tapped must not be shown by the kit's display.
 */
const showsAndHides = (html: string) =>
  kitStyle(html)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{([^{}]*)\}/g, (_, body: string) => {
      const kept = body.split(';').filter((d) => /^\s*(display|visibility)\s*:/i.test(d));
      return `{${kept.map((d) => d.trim()).join(';')}}`;
    })
    .replace(/[^{}]*\{\}/g, '')
    .trim();

/** A draft as the AI reads it: the kit's styles are in the kit's own file. */
export const withoutKit = (html: string) => html.replace(FROM_KIT, '');

/**
 * A draft with its kit's styles in it, last, so what the AI wrote beside them can place an
 * element, show it and hide it, but not restyle it. A draft stays as it was when the kit changes later.
 */
export async function withKit(
  db: Kysely<Database>,
  projectId: string,
  drawn: { html: string; kit?: string | null },
): Promise<string> {
  const html = withoutKit(drawn.html);
  const kits = await approvedKits(db, projectId);
  const kit =
    kits.find((k) => drawn.kit && k.name === drawn.kit.replace(/^.*[\\/]|^\d+-/g, '')) ??
    // It forgot to say which: with one kit there is no doubt.
    (kits.length === 1 && /class\s*=\s*["'][^"']*\bk-/.test(html) ? kits[0] : undefined);
  if (!kit) return html;
  const style = `svg[data-kit]{display:none}\n${kitStyle(kit.html)}\n${showsAndHides(html)}`;
  return `${html}\n${kitIcons(kit.html, html)}<style data-kit>${style}</style>`;
}

/** For the chat with someone who asks for work; empty without an approved kit. */
export function kitNote(kits: { name: string; title: string; device: string }[]): string {
  if (!kits.length) return '';
  return `## The UI kit
A developer drew this product's real elements and checked them against the real app. ${kits.map((k) => `\`${k.name}\`: ${k.title} (${k.device})`).join('; ')}. It is attached; its file name may start with a number. Don't open it for a question or before there is something to draw.
For every draft of a screen, this replaces the drafts rule about opening the menu, styles and shared parts:
- Open the kit once, when you draw for the first time, and besides it only the screen that changes or the one most like the new one. Nothing else: this keeps you quick.
- Build the draft from the kit's elements: copy their HTML and k- classes, and take the page frame from its "Example" screen. Add "kit":"${kits[0]!.name}" to the draft's first line${kits.length > 1 ? ' (the name of the kit you used)' : ''}.
- Don't write the kit's styles or its icons (<symbol>) again: Worklyn puts them in; show an icon with <use> as the kit does. Your own <style> has only classes of your own for layout (grid, gaps, widths), never k- classes, colours, fonts, borders or corners.
- When you need an element the kit doesn't have, put it together from its parts and variables, and tell the person in a few plain words that this part is new.
- Never mention the kit itself to the person.`;
}

const file = (name: string, html: string) => ({
  name,
  mime: 'text/html',
  data: Buffer.from(html, 'utf8').toString('base64'),
});
export const kitFiles = (kits: { name: string; html: string }[]) =>
  kits.map((k) => file(k.name, k.html));

/** The kit a chat makes or corrects: its newest version, and which app it is of. */
export async function kitOfChat(db: Kysely<Database>, taskId: string) {
  const chat = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['conversations.id', 'conversations.kit_app'])
    .where('messages.task_id', '=', taskId)
    .executeTakeFirst();
  const made = chat
    ? await db
        .selectFrom('project_kits')
        .select('html')
        .where('conversation_id', '=', chat.id)
        .orderBy('created_at', 'desc')
        .executeTakeFirst()
    : undefined;
  const app = chat?.kit_app ?? '';
  return { app, files: made ? [file(kitName(app), made.html)] : [] };
}

/** Its parts get their names from Worklyn; the kit itself has no titles to imitate. */
export const KIT_LABELS = `<style>[data-part]{padding:20px 24px;border-bottom:1px solid #8882}[data-part]::before{content:attr(data-part);display:block;margin-bottom:12px;font:500 12px/1.4 system-ui,sans-serif;letter-spacing:0;text-transform:none;color:#888}</style>`;
