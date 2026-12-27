import { useState } from 'react';
import { BookOpenCheck, Loader2, MessageSquare, Palette, Pencil, Plus, X } from 'lucide-react';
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
import { parseHex } from '@/lib/color';
import {
  useIsOwner,
  useProjectKnowledge,
  useSaveStudy,
  useStudyProject,
  useUpdateProject,
} from '@/lib/queries';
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
  const [text, setText] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const { study, reading } = data;
  const store = (value: string) =>
    save.mutate(value, {
      onSuccess: () => setText(null),
      onError: (err) => toast.error(errorMessage(err)),
    });
  return (
    <SpotlightCard className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">What the AI knows</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {study
              ? `Written ${timeAgo(study.at)}${study.behind ? `, ${study.behind} ${study.behind === 1 ? 'commit' : 'commits'} ago` : ''}. Every agent, chat and draft starts from it.`
              : 'Nobody has read this project yet.'}
          </p>
        </div>
        {reading && (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/chat/${reading.conversationId}`}>
              <MessageSquare className="size-3.5" />
              Open its chat
            </Link>
          </Button>
        )}
        {study && text === null && (
          <Button variant="ghost" size="sm" onClick={() => setText(study.text)}>
            <Pencil className="size-3.5" />
            Edit
          </Button>
        )}
        <Button
          size="sm"
          variant={study ? 'outline' : 'default'}
          disabled={pending || reading?.busy}
          onClick={read}
        >
          {(pending || reading?.busy) && <Loader2 className="size-3.5 animate-spin" />}
          {reading?.busy ? 'Reading…' : study ? 'Read it again' : 'Read the project'}
        </Button>
      </div>
      {reading?.error && !reading.busy && (
        <p className="mt-3 text-sm text-destructive">The last reading failed: {reading.error}</p>
      )}
      {text !== null ? (
        <div className="mt-4 flex flex-col gap-2">
          <Textarea
            aria-label="What the AI knows"
            rows={18}
            maxLength={STUDY_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="font-mono text-xs"
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={save.isPending} onClick={() => store(text)}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setText(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        study && (
          <>
            <div
              className={cn(
                'mt-4 text-sm',
                !whole && 'max-h-72 overflow-hidden mask-b-from-60% mask-b-to-100%',
              )}
            >
              <Markdown text={study.text} />
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 text-muted-foreground"
              onClick={() => setWhole(!whole)}
            >
              {whole ? 'Show less' : 'Show all'}
            </Button>
          </>
        )
      )}
    </SpotlightCard>
  );
}

const EMPTY: Brand = { colors: [], font: '', corners: null, rules: '' };
const CORNER_LABEL = { square: 'Square', soft: 'Slightly rounded', round: 'Very round' };

function BrandGuide({ project, data }: { project: Project; data: ProjectKnowledge }) {
  const isOwner = useIsOwner();
  const update = useUpdateProject();
  const [draft, setDraft] = useState<Brand | null>(null);
  const brand = draft ?? data.brand ?? EMPTY;
  const found = data.look.apps.find((a) => a.colors.length);
  const change = (more: Partial<Brand>) => setDraft({ ...brand, ...more });
  const color = (i: number, more: Partial<Brand['colors'][number]>) =>
    change({ colors: brand.colors.map((c, j) => (j === i ? { ...c, ...more } : c)) });
  const wrong = brand.colors.some((c) => !c.name.trim() || !parseHex(c.value));
  const save = () =>
    update.mutate(
      {
        id: project.id,
        input: {
          brand: brandIsEmpty(brand)
            ? null
            : { ...brand, colors: brand.colors.map((c) => ({ ...c, value: parseHex(c.value)! })) },
        },
      },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success('Brand guide saved');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  return (
    <SpotlightCard className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Brand guide</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Optional. New screens and drafts keep to it, also where the code shows something else.
          </p>
        </div>
        {isOwner && found && brandIsEmpty(brand) && (
          <Button size="sm" variant="outline" onClick={() => setDraft(brandFromLook(found))}>
            <Palette className="size-3.5" />
            Start from the project
          </Button>
        )}
      </div>
      {!isOwner && brandIsEmpty(brand) ? (
        <p className="mt-4 text-sm text-muted-foreground">None yet. An owner can add one.</p>
      ) : (
        <fieldset disabled={!isOwner} className="mt-4 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-sm font-medium">Colours</p>
            <ul className="flex flex-col gap-2">
              {brand.colors.map((c, i) => (
                <li key={i} className="flex items-center gap-2">
                  {isOwner ? (
                    <ColorPicker
                      value={parseHex(c.value) ?? '#888888'}
                      active
                      onChange={(value) => color(i, { value })}
                    />
                  ) : (
                    <span className="size-6 rounded-full border" style={{ background: c.value }} />
                  )}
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
                  {isOwner && (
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
                  )}
                </li>
              ))}
            </ul>
            {isOwner && brand.colors.length < BRAND_MAX_COLORS && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() =>
                  change({ colors: [...brand.colors, { name: '', value: '#1f6feb' }] })
                }
              >
                <Plus className="size-3.5" />
                Add a colour
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-4">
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
                rows={4}
                maxLength={1500}
                placeholder="One main button per screen. Friendly, short texts. Never use red except for errors."
                value={brand.rules}
                onChange={(e) => change({ rules: e.target.value })}
              />
            </Field>
          </div>
        </fieldset>
      )}
      {draft && (
        <div className="mt-4 flex gap-2">
          <Button size="sm" disabled={wrong || update.isPending} onClick={save}>
            {update.isPending && <Loader2 className="size-3.5 animate-spin" />}
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
      )}
    </SpotlightCard>
  );
}

function Found({ app }: { app: AppLook }) {
  const row = (label: string, text: string) =>
    text && (
      <div className="flex gap-3 text-sm">
        <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
        <dd className="min-w-0 flex-1 break-words">{text}</dd>
      </div>
    );
  return (
    <div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      {app.path && <p className="font-mono text-xs text-muted-foreground">{app.path}</p>}
      {app.colors.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          {app.colors.map((c) => (
            <li key={c.name} className="flex items-center gap-1.5 text-xs" title={c.value}>
              <span className="size-4 rounded-full border" style={{ background: c.value }} />
              {c.name}
            </li>
          ))}
        </ul>
      )}
      <dl className="flex flex-col gap-1.5">
        {row('Fonts', app.fonts.join(', '))}
        {row('Corners', app.corners.join(', '))}
        {row('Shared parts', app.parts.join(', '))}
        {row(
          'Screens',
          app.screens.join(', ') +
            (app.screenCount > app.screens.length
              ? `, and ${app.screenCount - app.screens.length} more`
              : ''),
        )}
      </dl>
    </div>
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
  return (
    <div className="flex flex-col gap-4">
      <Study project={project} data={data} />
      <BrandGuide project={project} data={data} />
      {data.look.apps.length > 0 && (
        <SpotlightCard className="p-5">
          <h2 className="text-sm font-semibold">Found in the files</h2>
          <p className="mt-0.5 mb-4 text-xs text-muted-foreground">
            Read without an AI, always up to date.
          </p>
          <div className="divide-y">
            {data.look.apps.map((a) => (
              <Found key={a.path} app={a} />
            ))}
          </div>
        </SpotlightCard>
      )}
    </div>
  );
}
