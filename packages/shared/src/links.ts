import { z } from 'zod';

/* ---------- Links people give with a request (D267) ---------- */

export const MAX_LINKS = 8;

/** A web address as someone types or pastes it, complete; null when it is none. */
export function readLink(typed: string): string | null {
  const raw = typed.trim();
  if (!raw || raw.length > 2_000 || /\s/.test(raw)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    // A name and password in an address would be shown to everyone who reads the request.
    if (url.username || url.password || !/[^.]\.[^.]/.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export const linksSchema = z
  .array(z.string().refine((l) => readLink(l) === l, 'One of the links isn’t a web address'))
  .max(MAX_LINKS, `At most ${MAX_LINKS} links`);

/** All of them once, in this order, as many as fit. */
export const joinLinks = (...lists: string[][]): string[] =>
  [...new Set(lists.flat())].slice(0, MAX_LINKS);

/** The web addresses in what someone wrote. */
export const linksIn = (text: string): string[] =>
  joinLinks(
    (text.match(/https?:\/\/[^\s<>"'`“”]+/gi) ?? []).flatMap((found) => {
      // The full stop after a link is the sentence's, and so is a bracket it didn't open.
      let link = found.replace(/[.,;:!?*]+$/, '');
      if (link.endsWith(')') && !link.includes('(')) link = link.slice(0, -1);
      return readLink(link) ?? [];
    }),
  );

export interface LinkLook {
  /** The integration whose logo it gets, by its id in the catalog. */
  service: string | null;
  /** What it is, as far as its address says. */
  name: string;
  /** Where it goes: always the real address, so nobody is led somewhere else. */
  host: string;
}

const words = (part: string | undefined): string => {
  let text = part ?? '';
  try {
    text = decodeURIComponent(text);
  } catch {
    // Kept as it is.
  }
  return text.replace(/[-_+]+/g, ' ').trim();
};

/** What a link shows, only from its address: nothing is opened or loaded for it. */
export function linkLook(link: string): LinkLook {
  const url = new URL(link);
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const look = (service: string | null, name: string): LinkLook => ({
    service,
    name: name.slice(0, 120) || host,
    host,
  });
  if (on('atlassian.net')) {
    if (parts[0] === 'wiki') {
      const at = parts.indexOf('pages');
      return look('atlassian', (at > 0 && words(parts[at + 2])) || 'Confluence page');
    }
    const issue = [parts.at(-1), url.searchParams.get('selectedIssue')].find((p) =>
      /^[A-Z][A-Z\d_]+-\d+$/.test(p ?? ''),
    );
    return look('atlassian', issue ? `Jira ${issue}` : 'Jira');
  }
  if (on('linear.app')) {
    const at = parts.indexOf('issue');
    return look(
      'linear',
      at > 0 ? `${parts[at + 1] ?? ''} ${words(parts[at + 2])}`.trim() : 'Linear',
    );
  }
  if (on('notion.so') || on('notion.site') || on('notion.com')) {
    return look('notion', words(parts.at(-1)?.replace(/-?[\da-f]{32}$/i, '')) || 'Notion page');
  }
  if (on('figma.com')) return look('figma', words(parts[2]) || 'Figma file');
  if (host === 'github.com' || host === 'gitlab.com') {
    const service = host === 'github.com' ? 'github' : 'gitlab';
    const at = parts.findIndex((p) => ['issues', 'pull', 'merge_requests'].includes(p));
    const repo = parts[at > 0 && parts[at - 1] === '-' ? at - 2 : at > 0 ? at - 1 : 1];
    return at > 0 && /^\d+$/.test(parts[at + 1] ?? '')
      ? look(
          service,
          `${repo} ${parts[at] === 'issues' ? '#' : service === 'github' ? 'pull request ' : 'merge request '}${parts[at + 1]}`,
        )
      : look(service, parts.slice(0, 2).join('/'));
  }
  if (on('asana.com')) return look('asana', 'Asana task');
  if (on('canva.com')) return look('canva', 'Canva design');
  if (on('sentry.io')) return look('sentry', 'Sentry issue');
  // A code or a number says nothing; the site's name does.
  const last = words(parts.at(-1)?.replace(/\.(html?|php|aspx?)$/i, ''));
  return look(
    null,
    /^[\p{L}][\p{L}\d ,.'’&]{2,60}$/u.test(last) && last.includes(' ') ? last : host,
  );
}
