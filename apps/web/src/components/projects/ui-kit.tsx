import { useState } from 'react';
import {
  ChevronRight,
  Check,
  LayoutTemplate,
  Loader2,
  MessageSquare,
  RotateCcw,
} from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  KIT_PICTURES,
  type Project,
  type ProjectKit,
  type ProjectKnowledge,
} from '@worklyn/shared';
import { AttachButton, ComposerFiles, useComposerFiles } from '@/components/chat/attachments';
import { DeleteButton } from '@/components/delete-button';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Field } from '@/components/forms/field';
import { DraftViewer } from '@/components/requests/draft-frame';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useKitAction, useMakeKit } from '@/lib/queries';
import { cn } from '@/lib/utils';

/*
 * The UI kit (D254): an app's real buttons, inputs and tables on one page. An AI draws it from
 * the code and screenshots, someone compares it with the real app, and drafts are made from it.
 */

const appName = (app: string) => app || 'The whole project';

function MakeKit({
  project,
  apps,
  first,
  onDone,
}: {
  project: Project;
  apps: string[];
  first: string;
  onDone: () => void;
}) {
  const make = useMakeKit(project.id);
  const pictures = useComposerFiles();
  const [app, setApp] = useState(first);
  const add = (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    const room = KIT_PICTURES - pictures.files.length;
    if (images.length > room) toast.error(`Up to ${KIT_PICTURES} screenshots`);
    pictures.add(images.slice(0, Math.max(0, room)));
  };
  const start = () =>
    make.mutate(
      { app, attachmentIds: pictures.ready },
      { onSuccess: onDone, onError: (err) => toast.error(errorMessage(err)) },
    );
  return (
    <div
      className="flex flex-col gap-4 border-t p-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        add([...e.dataTransfer.files]);
      }}
      onPaste={(e) => {
        if (e.clipboardData.files.length) add([...e.clipboardData.files]);
      }}
    >
      {apps.length > 1 && (
        <div className="max-w-sm">
          <Field id="kit-app" label="App">
            <Pick
              aria-label="App"
              value={app}
              onChange={setApp}
              options={apps.map((a) => ({ value: a, label: appName(a) }))}
            />
          </Field>
        </div>
      )}
      <div>
        <p className="text-sm font-medium">Screenshots of the real app</p>
        <p className="mt-0.5 mb-2 text-xs text-muted-foreground">
          3 to 5 make it much closer: a list, a form, a dialog.
        </p>
        <ComposerFiles files={pictures.files} onRemove={pictures.remove} />
        <AttachButton label="Add screenshots" onAdd={add} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={make.isPending || pictures.uploading} onClick={start}>
          {make.isPending && <Loader2 className="size-3.5 animate-spin" />}
          Make the kit
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The kit in its locked frame, with the screenshots to compare it with. */
function KitPicture({ project, kit }: { project: Project; kit: ProjectKit }) {
  const [gone, setGone] = useState<string[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const pictures = kit.pictures.filter((id) => !gone.includes(id));
  const at = shown && pictures.includes(shown) ? shown : pictures[0];
  return (
    <div className={cn('grid gap-5', at && 'xl:grid-cols-2')}>
      <DraftViewer
        draft={kit}
        src={`/api/projects/${project.id}/kits/${kit.id}`}
        className="h-[36rem] min-w-0"
      />
      {at && (
        <div className="flex h-[36rem] min-w-0 flex-col gap-3">
          <div className="flex h-8 items-center gap-1">
            <p className="flex-1 text-xs text-muted-foreground">The real app</p>
            {pictures.length > 1 &&
              pictures.map((id, i) => (
                <button
                  key={id}
                  type="button"
                  aria-label={`Screenshot ${i + 1}`}
                  aria-pressed={id === at}
                  onClick={() => setShown(id)}
                  className={cn(
                    'size-7 rounded-md text-xs transition-colors',
                    id === at
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {i + 1}
                </button>
              ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-muted/30">
            <img
              src={`/api/attachments/${at}`}
              alt="The real app"
              onError={() => setGone((g) => [...g, at])}
              className="mx-auto max-w-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Kit({ project, kit }: { project: Project; kit: ProjectKit }) {
  const action = useKitAction(project.id);
  const waiting = !kit.approved;
  const [open, setOpen] = useState(waiting);
  const act = (what: 'approve' | 'remove') =>
    action.mutate(
      { id: kit.id, action: what },
      {
        onSuccess: () => {
          if (what !== 'approve') return;
          setOpen(false);
          toast.success('New drafts are made from this kit');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const by = kit.approved?.by ? ` by ${kit.approved.by}` : '';
  return (
    <div className="border-t">
      <div className="flex flex-wrap items-center gap-2 px-5 py-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:underline"
        >
          <ChevronRight
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">
              {kit.title}
              {kit.app && kit.app !== kit.title && (
                <span className="font-normal text-muted-foreground"> · {kit.app}</span>
              )}
            </span>
            <span
              className={cn(
                'block truncate text-xs',
                waiting || kit.behind ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {waiting
                ? 'Does it look like the real app?'
                : kit.behind
                  ? 'The design changed since. Make it again when it shows.'
                  : `Approved ${timeAgo(kit.approved!.at)}${by}`}
              {kit.library && <span className="text-muted-foreground"> · {kit.library}</span>}
            </span>
          </span>
        </button>
        {kit.conversationId && (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/chat/${kit.conversationId}`}>
              <MessageSquare className="size-3.5" />
              Say what’s not right
            </Link>
          </Button>
        )}
        <DeleteButton
          title="Delete this kit?"
          description="Drafts that were made from it stay as they are."
          pending={action.isPending}
          onConfirm={() => act('remove')}
        />
        {waiting && (
          <Button size="sm" disabled={action.isPending} onClick={() => act('approve')}>
            <Check className="size-3.5" />
            Approve
          </Button>
        )}
      </div>
      {open && (
        <div className="px-5 pb-5">
          <KitPicture project={project} kit={kit} />
        </div>
      )}
    </div>
  );
}

export function UiKits({ project, data }: { project: Project; data: ProjectKnowledge }) {
  const [making, setMaking] = useState(false);
  const { kits, kitChats } = data;
  // Any project can have one, also when Worklyn doesn't recognise its screens by itself.
  const apps = [
    ...new Set([
      ...data.look.apps.filter((a) => a.screenCount || a.parts.length).map((a) => a.path),
      ...kits.map((k) => k.app),
      '',
    ]),
  ];
  const first = apps.find((a) => !kits.some((k) => k.app === a)) ?? apps[0]!;
  const busy = kitChats.filter((c) => c.busy);
  const failed = kitChats.filter((c) => c.error);
  if (project.referenceOnly) return null;
  return (
    <SpotlightCard className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <LayoutTemplate className="size-4 text-primary" />
            UI kit
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            The app’s real buttons, inputs and tables. Drafts are made from them.
          </p>
        </div>
        {!making && (
          <Button size="sm" variant="outline" onClick={() => setMaking(true)}>
            {kits.length > 0 && <RotateCcw className="size-3.5" />}
            {kits.length ? 'Make again' : 'Make the kit'}
          </Button>
        )}
      </div>
      {making && (
        <MakeKit
          project={project}
          apps={apps}
          first={kits.length ? kits[0]!.app : first}
          onDone={() => setMaking(false)}
        />
      )}
      {[...busy, ...failed].map((c) => (
        <div key={c.app} className="flex items-center gap-2 border-t px-5 py-3 text-sm">
          {c.busy && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />}
          <span className={cn('min-w-0 flex-1 truncate', c.error && 'text-destructive')}>
            {c.busy ? `An AI is drawing it: ${appName(c.app)}` : `It failed: ${c.error}`}
          </span>
          <Button asChild variant="ghost" size="sm">
            <Link to={`/chat/${c.conversationId}`}>{c.busy ? 'Watch' : 'Its chat'}</Link>
          </Button>
        </div>
      ))}
      {[...kits]
        .sort((a, b) => Number(!!a.approved) - Number(!!b.approved))
        .map((k) => (
          <Kit key={`${k.id}${k.approved ? '-ok' : ''}`} project={project} kit={k} />
        ))}
    </SpotlightCard>
  );
}
