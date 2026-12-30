import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Link2, X } from 'lucide-react';
import { catalogEntry, joinLinks, linkLook, MAX_LINKS, readLink } from '@worklyn/shared';
import { ConnectorTile } from '@/components/settings/connector-tile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** Links as small cards (D267): the service's logo, what it is, and where it really goes. */
export function RequestLinks({
  links,
  onRemove,
}: {
  links: string[];
  onRemove?: (link: string) => void;
}) {
  if (!links.length) return null;
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {links.map((link) => {
        const { service, name, host } = linkLook(link);
        const entry = service && catalogEntry(service);
        return (
          <li key={link} className="flex min-w-0 items-center rounded-xl border bg-card">
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              title={link}
              className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl p-2.5 text-sm transition-colors outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {entry ? (
                <ConnectorTile entry={entry} size="sm" />
              ) : (
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] border text-muted-foreground">
                  <Link2 className="size-4" aria-hidden />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">{host}</span>
              </span>
              {!onRemove && (
                <ExternalLink
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground/60 group-hover:text-foreground"
                />
              )}
            </a>
            {onRemove && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="mr-1 shrink-0 text-muted-foreground"
                aria-label={`Remove the link ${name}`}
                onClick={() => onRemove(link)}
              >
                <X className="size-4" />
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Paste a link and it becomes a card. */
export function EditLinks({
  links,
  onLinks,
}: {
  links: string[];
  onLinks: (links: string[]) => void;
}) {
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // A form with something else in here isn't sent without it: the browser says why.
  useEffect(() => {
    field.current?.setCustomValidity(wrong ? 'This isn’t a web address' : '');
  }, [wrong]);
  const add = (value: string) => {
    if (!value.trim()) return setWrong(false);
    const link = readLink(value);
    setWrong(!link);
    if (!link) return;
    onLinks(joinLinks(links, [link]));
    setTyped('');
  };
  return (
    <div className="flex flex-col gap-2">
      <RequestLinks links={links} onRemove={(l) => onLinks(links.filter((x) => x !== l))} />
      {links.length < MAX_LINKS && (
        <Input
          ref={field}
          aria-label="Add a link"
          aria-invalid={wrong}
          inputMode="url"
          placeholder="Paste a link: Jira, Notion, Figma, a web page…"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setWrong(false);
          }}
          onPaste={(e) => {
            const link = typed ? null : readLink(e.clipboardData.getData('text'));
            if (!link) return;
            e.preventDefault();
            add(link);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            // Adds the link; it doesn't send the form.
            e.preventDefault();
            add(typed);
          }}
          onBlur={() => add(typed)}
        />
      )}
      {wrong && (
        <p role="alert" className="text-xs text-destructive">
          This isn’t a web address
        </p>
      )}
    </div>
  );
}
