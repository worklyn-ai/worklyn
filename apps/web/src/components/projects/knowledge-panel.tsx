import { useState } from 'react';
import {
  BookOpenCheck,
  ChevronRight,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  BRAND_CORNERS,
  BRAND_MAX_COLORS,
  STUDY_MAX,
  brandIsEmpty,
  type AppLook,
  type Brand,
  type Project,
  type ProjectKnowledge,
} from '@worklyn/shared';
import { Markdown } from '@/components/chat/markdown';
import { UiKits } from '@/components/projects/ui-kit';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Field } from '@/components/forms/field';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { ColorPicker } from '@/components/ui/color-picker';
import { Input } from '@/components/ui/input';
import { Shimmer } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { brandFromLook } from '@/lib/brand';
import { isDark, mix, parseHex } from '@/lib/color';
import {
  useIsOwner,
  useProjectKnowledge,
  useSaveStudy,
  useStudyProject,
  useUpdateProject,
} from '@/lib/queries';
import { studyParts, studyText } from '@/lib/study';
import { cn } from '@/lib/utils';

/** Fewer files than this is a new project: there is nothing to read yet. */
const WORTH_READING = 15;

function useRead(project: Project) {
  const study = useStudyProject();
  return {
    pending: study.isPending,
    read: () =>
      study.mutate(project.id, {
        onSuccess: () => toast.success(`An AI is reading ${project.name}`),
        onError: (err) => toast.error(errorMessage(err)),
      }),
  };
}

/** On a project that was moved in and never read: say so where people start work (D248). */
export function UnreadProject({ project }: { project: Project }) {
  const { data } = useProjectKnowledge(project.id);
  const { read, pending } = useRead(project);
  if (!data || data.study || data.look.files < WORTH_READING) return null;
  const busy = data.reading?.busy;
  return (
    <SpotlightCard className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <BookOpenCheck className="size-4 text-primary" />
          {busy ? 'Getting to know this project' : 'Worklyn doesn’t know this project yet'}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {busy
            ? 'An AI is reading it. This takes a few minutes; you can go on working.'
            : (data.reading?.error ??
              'Let an AI read it once. Drafts, chats and agents then start from what is really there.')}
        </p>
      </div>
      {busy ? (
        <Button asChild variant="outline" className="shrink-0">
          <Link to={`/chat/${data.reading!.conversationId}`}>
            <Loader2 className="size-4 animate-spin" />
            Watch
          </Link>
        </Button>
      ) : (
        <Button className="shrink-0" disabled={pending} onClick={read}>
          {pending && <Loader2 className="size-4 animate-spin" />}
          Read the project
        </Button>
      )}
    </SpotlightCard>
  );
}

function Study({ project, data }: { project: Project; data: ProjectKnowledge }) {
  const { read, pending } = useRead(project);
  const save = useSaveStudy(project.id);
  const { study, reading } = data;
  const parts = studyParts(study?.text ?? '');
  const [at, setAt] = useState(0);
  const [text, setText] = useState<string | null>(null);
  const part = parts[at] ?? parts[0];
  const index = part ? parts.indexOf(part) : 0;
  const busy = pending || !!reading?.busy;
  const others = part ? studyText(parts.filter((p) => p !== part)).length + part.title.length : 0;
  const store = () =>
    save.mutate(studyText(parts.map((p, i) => (i === index ? { ...p, text: text ?? '' } : p))), {
      onSuccess: () => setText(null),
      onError: (err) => toast.error(errorMessage(err)),
    });
  const failed = reading?.error && !busy && (
    <p className="text-sm text-destructive">The last reading failed: {reading.error}</p>
  );
  const chat = reading && (
    <Button asChild variant="ghost" size="sm">
      <Link to={`/chat/${reading.conversationId}`}>
        <MessageSquare className="size-3.5" />
        {busy ? 'Watch' : 'Its chat'}
      </Link>
    </Button>
  );
  if (!study || !part) {
    return (
      <SpotlightCard className="flex flex-col items-center gap-4 px-6 py-12 text-center">
        <BookOpenCheck className="size-6 text-primary" />
        <div>
          <h2 className="font-semibold">
            {busy ? 'An AI is reading the project' : 'Nobody has read this project yet'}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {busy
              ? 'This takes a few minutes. You can go on working.'
              : 'An AI reads it once, and every agent, chat and draft starts from that.'}
          </p>
        </div>
        {failed}
        <div className="flex gap-2">
          {!busy && (
            <Button size="sm" onClick={read}>
              Read the project
            </Button>
          )}
          {chat}
        </div>
      </SpotlightCard>
    );
  }
  const behind = study.behind
    ? `, ${study.behind} ${study.behind === 1 ? 'commit' : 'commits'} ago`
    : '';
  return (
    <SpotlightCard className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">What agents know</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Written {timeAgo(study.at)}
            {behind}
          </p>
        </div>
        {chat}
        <Button size="sm" variant="outline" disabled={busy} onClick={read}>
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RotateCcw className="size-3.5" />
          )}
          {busy ? 'Reading…' : 'Read again'}
        </Button>
      </div>
      {failed && <div className="border-b px-5 py-3">{failed}</div>}
      <div className="flex flex-col md:flex-row">
        {parts.length > 1 && (
          <div
            role="tablist"
            aria-label="Parts"
            className="flex shrink-0 flex-wrap gap-1 border-b p-3 md:w-56 md:flex-col md:flex-nowrap md:border-r md:border-b-0"
          >
            {parts.map((p, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={i === index}
                disabled={text !== null}
                onClick={() => setAt(i)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-left text-sm transition-colors disabled:opacity-50',
                  i === index
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {p.title || 'In short'}
              </button>
            ))}
          </div>
        )}
        <div className="min-w-0 flex-1 p-5 md:min-h-80">
          <div className="mb-2 flex items-center gap-2">
            <h3 className="min-w-0 flex-1 text-lg font-semibold">{part.title || 'In short'}</h3>
            {text === null && (
              <Button variant="ghost" size="sm" onClick={() => setText(part.text)}>
                <Pencil className="size-3.5" />
                Edit
              </Button>
            )}
          </div>
          {text === null ? (
            <div className="max-w-3xl text-sm">
              <Markdown text={part.text} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Textarea
                aria-label={part.title || 'In short'}
                autoFocus
                rows={12}
                maxLength={Math.max(0, STUDY_MAX - others - 8 * parts.length)}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="leading-6"
              />
              <div className="flex gap-2">
                <Button size="sm" disabled={save.isPending} onClick={store}>
                  {save.isPending && <Loader2 className="size-3.5 animate-spin" />}
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setText(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </SpotlightCard>
  );
}

const EMPTY: Brand = { colors: [], font: '', corners: null, rules: '' };
const CORNER_LABEL = { square: 'Square', soft: 'Slightly rounded', round: 'Very round' };
const CORNER_PX = { square: 0, soft: 8, round: 18 };

/** A small screen in the project's colours, font and corners: what "the look" means. */
function LookPicture({ brand }: { brand: Brand }) {
  const named = (is: RegExp) => {
    const c = brand.colors.find((x) => is.test(x.name));
    return c ? parseHex(c.value) : null;
  };
  const page = named(/page|background/i) ?? '#ffffff';
  const card = named(/card|surface/i) ?? page;
  const text = named(/text|ink/i) ?? (isDark(page) ? '#f4f4f4' : '#1a1a1a');
  const line = named(/line|border/i) ?? mix(page, text, 14);
  const main =
    named(/main|primary|button|brand|accent/i) ?? parseHex(brand.colors[0]?.value ?? '') ?? text;
  const px = CORNER_PX[brand.corners ?? 'soft'];
  const bar = (width: string, share: number) => (
    <span
      className="block h-1.5 rounded-full"
      style={{ width, background: mix(page, text, share) }}
    />
  );
  return (
    <div
      aria-hidden
      className="flex h-52 overflow-hidden rounded-xl border select-none"
      style={{
        background: page,
        color: text,
        ...(brand.font && { fontFamily: `"${brand.font.replace(/["\\]/g, '')}", system-ui` }),
      }}
    >
      <div
        className="flex w-1/4 flex-col gap-3 border-r p-4"
        style={{ borderColor: line, background: card }}
      >
        <span className="mb-1 size-4" style={{ background: main, borderRadius: px / 3 }} />
        {bar('80%', 45)}
        {bar('60%', 22)}
        {bar('70%', 22)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <span className="text-lg leading-none font-semibold">Aa</span>
        <div
          className="flex flex-1 flex-col justify-between border p-4"
          style={{ borderColor: line, background: card, borderRadius: px }}
        >
          <span className="flex flex-col gap-2">
            {bar('55%', 60)}
            {bar('85%', 22)}
          </span>
          <span className="flex gap-2 text-xs font-medium">
            <span
              className="px-3 py-1.5"
              style={{ background: main, color: isDark(main) ? '#fff' : '#111', borderRadius: px }}
            >
              Save
            </span>
            <span className="border px-3 py-1.5" style={{ borderColor: line, borderRadius: px }}>
              Cancel
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

function LookFacts({ brand }: { brand: Brand }) {
  const fact = (label: string, value: string) =>
    value && (
      <div>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 text-sm whitespace-pre-line [overflow-wrap:anywhere]">{value}</dd>
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {brand.colors.length > 0 && (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
          {brand.colors.map((c, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2.5">
              <span className="size-8 shrink-0 rounded-lg border" style={{ background: c.value }} />
              <span className="min-w-0">
                <span className="block truncate text-sm">{c.name}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {c.value}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-2 gap-4">
        {fact('Font', brand.font)}
        {fact('Corners', brand.corners ? CORNER_LABEL[brand.corners] : '')}
      </dl>
      {brand.rules && <dl>{fact('Rules', brand.rules)}</dl>}
    </div>
  );
}

/** How the project looks: the team's guide, else what its files show (D248, D252). */
function Look({ project, data }: { project: Project; data: ProjectKnowledge }) {
  const isOwner = useIsOwner();
  const update = useUpdateProject();
  const [draft, setDraft] = useState<Brand | null>(null);
  const app = data.look.apps.find((a) => a.colors.length || a.fonts.length);
  const found = app ? brandFromLook(app) : EMPTY;
  const own = brandIsEmpty(data.brand) ? null : data.brand;
  const brand = draft ?? own ?? found;
  const save = (value: Brand | null) =>
    update.mutate(
      {
        id: project.id,
        input: {
          brand:
            value && !brandIsEmpty(value)
              ? {
                  ...value,
                  colors: value.colors.map((c) => ({ ...c, value: parseHex(c.value)! })),
                }
              : null,
        },
      },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success(value ? 'Look saved' : 'The look comes from the files again');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const wrong = draft?.colors.some((c) => !c.name.trim() || !parseHex(c.value));
  return (
    <SpotlightCard className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Look</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {own || draft
              ? 'Set by your team. New screens and drafts keep to it.'
              : brandIsEmpty(found)
                ? 'No colours or fonts found in the files.'
                : 'Found in the files. New screens and drafts follow it.'}
          </p>
        </div>
        {isOwner && !draft && (
          <>
            {own && (
              <Button
                size="sm"
                variant="ghost"
                disabled={update.isPending}
                onClick={() => save(null)}
              >
                Use the files’ look
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setDraft(own ?? found)}>
              <Pencil className="size-3.5" />
              {own ? 'Edit' : 'Set your own'}
            </Button>
          </>
        )}
      </div>
      {(draft || !brandIsEmpty(brand)) && (
        <div className="mt-5 grid gap-6 lg:grid-cols-2">
          <LookPicture brand={brand} />
          {draft ? <LookForm brand={draft} onChange={setDraft} /> : <LookFacts brand={brand} />}
        </div>
      )}
      {draft && (
        <div className="mt-5 flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button size="sm" disabled={wrong || update.isPending} onClick={() => save(draft)}>
            {update.isPending && <Loader2 className="size-3.5 animate-spin" />}
            Save
          </Button>
        </div>
      )}
    </SpotlightCard>
  );
}

function LookForm({ brand, onChange }: { brand: Brand; onChange: (b: Brand) => void }) {
  const change = (more: Partial<Brand>) => onChange({ ...brand, ...more });
  const color = (i: number, more: Partial<Brand['colors'][number]>) =>
    change({ colors: brand.colors.map((c, j) => (j === i ? { ...c, ...more } : c)) });
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div>
        <p className="mb-2 text-sm font-medium">Colours</p>
        <ul className="flex flex-col gap-2">
          {brand.colors.map((c, i) => (
            <li key={i} className="flex items-center gap-2">
              <ColorPicker
                value={parseHex(c.value) ?? '#888888'}
                active
                onChange={(value) => color(i, { value })}
              />
              <Input
                aria-label="What it is for"
                placeholder="Main buttons"
                maxLength={30}
                value={c.name}
                onChange={(e) => color(i, { name: e.target.value })}
                className="h-8 min-w-0 flex-1"
              />
              <Input
                aria-label={`Value of ${c.name || 'this colour'}`}
                maxLength={7}
                value={c.value}
                aria-invalid={!parseHex(c.value)}
                onChange={(e) => color(i, { value: e.target.value })}
                className="h-8 w-24 font-mono text-xs"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={`Remove ${c.name || 'this colour'}`}
                onClick={() => change({ colors: brand.colors.filter((_, j) => j !== i) })}
              >
                <X className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
        {brand.colors.length < BRAND_MAX_COLORS && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={() => change({ colors: [...brand.colors, { name: '', value: '#1f6feb' }] })}
          >
            <Plus className="size-3.5" />
            Add a colour
          </Button>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="brand-font" label="Font">
          <Input
            id="brand-font"
            placeholder="Inter"
            maxLength={60}
            value={brand.font}
            onChange={(e) => change({ font: e.target.value })}
          />
        </Field>
        <Field id="brand-corners" label="Corners">
          <Pick
            aria-label="Corners"
            value={brand.corners ?? ''}
            onChange={(v) => change({ corners: (v || null) as Brand['corners'] })}
            options={[
              { value: '', label: 'As in the project' },
              ...BRAND_CORNERS.map((v) => ({ value: v, label: CORNER_LABEL[v] })),
            ]}
          />
        </Field>
      </div>
      <Field id="brand-rules" label="Rules in your own words">
        <Textarea
          id="brand-rules"
          rows={3}
          maxLength={1500}
          placeholder="One main button per screen. Never use red except for errors."
          value={brand.rules}
          onChange={(e) => change({ rules: e.target.value })}
        />
      </Field>
    </div>
  );
}

/** One app of the repository: its counts, and the names behind them when opened. */
function AppFiles({ app, only }: { app: AppLook; only: boolean }) {
  const names = (label: string, list: string[], more = 0) =>
    list.length > 0 && (
      <div>
        <p className="mb-2 text-xs text-muted-foreground">{label}</p>
        <ul className="flex flex-wrap gap-1.5">
          {list.map((n) => (
            <li key={n} className="max-w-full truncate rounded-md border px-2 py-0.5 text-xs">
              {n}
            </li>
          ))}
          {more > 0 && <li className="px-1 py-0.5 text-xs text-muted-foreground">+{more} more</li>}
        </ul>
      </div>
    );
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
  return (
    <details open={only} className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3 text-sm outline-none focus-visible:bg-accent/40 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {app.path || 'The whole project'}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {[count(app.screenCount, 'screen'), count(app.parts.length, 'shared part')]
            .filter(Boolean)
            .join(', ')}
        </span>
      </summary>
      <div className="flex flex-col gap-4 px-5 pt-1 pb-5 pl-12">
        {names('Screens', app.screens, app.screenCount - app.screens.length)}
        {names('Shared parts', app.parts)}
        {!only && names('Fonts', app.fonts)}
      </div>
    </details>
  );
}

/** What Worklyn knows about a project beyond its files (D248). */
export function KnowledgePanel({ project }: { project: Project }) {
  const knowledge = useProjectKnowledge(project.id);
  if (knowledge.isPending) return <Shimmer className="h-64 rounded-xl" />;
  if (knowledge.isError) {
    return <p className="text-sm text-destructive">{errorMessage(knowledge.error)}</p>;
  }
  const { data } = knowledge;
  const apps = data.look.apps.filter((a) => a.screenCount || a.parts.length);
  return (
    <div className="flex flex-col gap-4">
      <Study project={project} data={data} />
      <UiKits project={project} data={data} />
      <Look project={project} data={data} />
      {apps.length > 0 && (
        <SpotlightCard className="overflow-hidden">
          <h2 className="border-b px-5 py-4 text-sm font-semibold">
            Screens and parts in the files
          </h2>
          <div className="divide-y">
            {apps.map((a) => (
              <AppFiles key={a.path} app={a} only={apps.length === 1} />
            ))}
          </div>
        </SpotlightCard>
      )}
    </div>
  );
}
