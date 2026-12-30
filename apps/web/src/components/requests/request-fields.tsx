import { Frame, Plus, X } from 'lucide-react';
import { requestTextSchema, type RequestText } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { DayInput } from '@/components/ui/day-input';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { formatDay } from '@/lib/due';
import { EditLinks, RequestLinks } from './request-links';

const label = 'mb-1.5 block text-xs text-muted-foreground';

export const asText = ({ title, why, doneWhen, due, dueOn, links }: RequestText): RequestText => ({
  title,
  why,
  doneWhen,
  due,
  dueOn,
  links,
});

/** As it is sent, or what is still missing. */
export const readText = (text: RequestText) =>
  requestTextSchema.safeParse({
    ...text,
    doneWhen: text.doneWhen.map((d) => d.trim()).filter(Boolean),
    due: text.dueOn ? null : text.due?.trim() || null,
  });

/** What a request says, to read or to edit. */
export function RequestFields({
  text,
  onText,
  editing,
  titled = true,
  hints,
}: {
  text: RequestText;
  onText: (text: RequestText) => void;
  editing: boolean;
  /** False where its name stands above already. */
  titled?: boolean;
  /** For an empty form: examples, and a label on the name too. */
  hints?: { title: string; why: string; point: string };
}) {
  const setPoint = (i: number, value: string) =>
    onText({ ...text, doneWhen: text.doneWhen.map((d, j) => (j === i ? value : d)) });
  return editing ? (
    <>
      <div>
        {hints && <span className={label}>What you need, in a few words</span>}
        <Input
          aria-label="Name"
          value={text.title}
          maxLength={120}
          placeholder={hints?.title}
          onChange={(e) => onText({ ...text, title: e.target.value })}
        />
      </div>
      <div>
        <span className={label}>Why</span>
        <Textarea
          aria-label="Why"
          rows={hints ? 5 : 3}
          placeholder={hints?.why}
          value={text.why}
          onChange={(e) => onText({ ...text, why: e.target.value })}
        />
      </div>
      <div>
        <span className={label}>Done when</span>
        <ul className="flex flex-col gap-2">
          {text.doneWhen.map((d, i) => (
            <li key={i} className="flex gap-1">
              <Input
                aria-label={`Done when ${i + 1}`}
                placeholder={i === 0 ? hints?.point : undefined}
                value={d}
                maxLength={300}
                onChange={(e) => setPoint(i, e.target.value)}
              />
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 text-muted-foreground"
                aria-label={`Remove point ${i + 1}`}
                disabled={text.doneWhen.length === 1}
                onClick={() =>
                  onText({ ...text, doneWhen: text.doneWhen.filter((_, j) => j !== i) })
                }
              >
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
        {text.doneWhen.length < 10 && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 text-muted-foreground"
            onClick={() => onText({ ...text, doneWhen: [...text.doneWhen, ''] })}
          >
            <Plus className="size-3.5" />
            Add a point
          </Button>
        )}
      </div>
      <div>
        <span className={label}>Links</span>
        <EditLinks links={text.links} onLinks={(links) => onText({ ...text, links })} />
      </div>
      <div>
        <span className={label}>Wanted by</span>
        <div className="flex items-center gap-1">
          <DayInput
            aria-label="Wanted by"
            className="w-44"
            value={text.dueOn}
            onDay={(dueOn) => onText({ ...text, dueOn, due: null })}
          />
          {text.dueOn && (
            <Button variant="ghost" size="sm" onClick={() => onText({ ...text, dueOn: null })}>
              No date
            </Button>
          )}
        </div>
      </div>
    </>
  ) : (
    <>
      {titled && <p className="text-base font-semibold">{text.title}</p>}
      <div>
        <span className={label}>Why</span>
        <p className="whitespace-pre-wrap">{text.why}</p>
      </div>
      <div>
        <span className={label}>Done when</span>
        <ul className="flex flex-col gap-1.5">
          {text.doneWhen.map((d, i) => (
            <li key={i} className="flex gap-2.5">
              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-ember" />
              <span className="min-w-0">{d}</span>
            </li>
          ))}
        </ul>
      </div>
      {text.links.length > 0 && (
        <div>
          <span className={label}>Links</span>
          <RequestLinks links={text.links} />
        </div>
      )}
      {(text.dueOn || text.due) && (
        <div>
          <span className={label}>Wanted by</span>
          <p>{text.dueOn ? formatDay(text.dueOn) : text.due}</p>
        </div>
      )}
    </>
  );
}

/** Whether a drawing goes along (D219). */
export function DraftGoes({ note }: { note: string | null }) {
  if (note === null) return null;
  return (
    <p className="flex items-center gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
      <Frame className="size-4 shrink-0" />
      {note ? `Goes with the draft “${note}”` : 'No draft is confirmed, so none goes along'}
    </p>
  );
}
