import { useState } from 'react';
import { Ghost, X } from 'lucide-react';
import { toast } from 'sonner';
import { CLONE_SMALL, CLONE_TRUST, type CloneMode } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { useClone, useUpdateClone } from '@/lib/queries';
import { cn } from '@/lib/utils';

const MODES: { value: CloneMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Off', hint: 'You review everything yourself.' },
  {
    value: 'shadow',
    label: 'Shadow',
    hint: 'It looks at your results first and suggests: accept, or what to send back. You decide; Worklyn counts how often it agrees with you.',
  },
  {
    value: 'act',
    label: 'Act',
    hint: 'Also sends clear problems back (twice at most per task) and answers agents when it’s sure. Accepting stays with you unless you allow small accepts; shipping always does.',
  },
];

/** How often the clone agreed with you, once there's something to go on. */
export function agreement(compared: number, agreed: number): string {
  if (compared === 0) return 'No decisions to compare yet';
  return `Agreed with you ${agreed} of ${compared} times (${Math.round((agreed / compared) * 100)}%)`;
}

/**
 * Your shadow clone (D185): it reviews your tasks first, the way you would, on your own machine
 * with your AI account.
 */
export function CloneCard() {
  const clone = useClone();
  const [open, setOpen] = useState(false);
  const c = clone.data;
  const mode = MODES.find((m) => m.value === (c?.mode ?? 'off'))!;
  return (
    <>
      <SpotlightCard className="flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Ghost className="h-4 w-4 text-ember" strokeWidth={1.75} />
            Your shadow clone
          </span>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-xs',
              c?.mode === 'off' || !c ? 'text-muted-foreground' : 'border-success/40 text-success',
            )}
          >
            {mode.label}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Reviews your tasks first, the way you would, so you only look at work that already passed
          you.
        </p>
        {c && c.mode !== 'off' && (
          <p className="text-xs text-muted-foreground">{agreement(c.compared, c.agreed)}</p>
        )}
        <Button variant="outline" size="sm" className="self-start" onClick={() => setOpen(true)}>
          {c?.mode === 'off' || !c ? 'Set it up' : 'Teach and tune'}
        </Button>
      </SpotlightCard>
      <CloneSheet open={open} onOpenChange={setOpen} />
    </>
  );
}

function CloneSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const clone = useClone();
  const update = useUpdateClone();
  const c = clone.data;
  const save = (input: Parameters<typeof update.mutate>[0], done: string) =>
    update.mutate(input, {
      onSuccess: () => toast.success(done),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-6 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Ghost className="h-4 w-4 text-ember" strokeWidth={1.75} />
            Your shadow clone
          </SheetTitle>
          <SheetDescription>
            When a task you asked for is ready, your clone looks first, on your own machine with
            your AI account and its fastest model. Only you have it; everything it does is labelled
            as your clone’s.
          </SheetDescription>
        </SheetHeader>

        <section className="flex flex-col gap-2 px-4">
          <h3 className="text-sm font-medium">What it may do</h3>
          <div role="radiogroup" aria-label="Clone mode" className="flex flex-col gap-2">
            {MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={c?.mode === m.value}
                disabled={!c || update.isPending}
                onClick={() =>
                  c?.mode !== m.value && save({ mode: m.value }, `Your clone: ${m.label}`)
                }
                className={cn(
                  'flex flex-col gap-0.5 rounded-xl border p-3 text-left transition-colors',
                  c?.mode === m.value ? 'border-foreground/40 bg-accent/40' : 'hover:bg-accent/30',
                )}
              >
                <span className="text-sm font-medium">{m.label}</span>
                <span className="text-xs text-muted-foreground">{m.hint}</span>
              </button>
            ))}
          </div>
          {c && <p className="text-xs text-muted-foreground">{agreement(c.compared, c.agreed)}</p>}
        </section>

        {c && (
          <section className="flex flex-col gap-2 px-4">
            <div className="flex items-start justify-between gap-4 rounded-xl border p-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">Allow small accepts</span>
                <span className="text-xs text-muted-foreground">
                  In Act, it may accept small results by itself: quick tasks, or up to{' '}
                  {CLONE_SMALL.files} files and {CLONE_SMALL.lines} changed lines. Never shipping,
                  never your main branch.
                </span>
                {!c.canAutoAccept && (
                  <span className="mt-1 text-xs text-muted-foreground">
                    Unlocks after {CLONE_TRUST.decisions} decisions at{' '}
                    {Math.round(CLONE_TRUST.agreement * 100)}% agreement or more (now {c.compared}{' '}
                    of {CLONE_TRUST.decisions}
                    {c.compared ? `, ${Math.round((c.agreed / c.compared) * 100)}%` : ''}).
                  </span>
                )}
              </div>
              <Switch
                aria-label="Allow small accepts"
                checked={c.autoAccept}
                disabled={!c.canAutoAccept || update.isPending}
                onCheckedChange={(on) =>
                  save({ autoAccept: on }, on ? 'Small accepts on' : 'Small accepts off')
                }
              />
            </div>
          </section>
        )}

        <section className="flex flex-col gap-2 px-4">
          <h3 className="text-sm font-medium">How you work</h3>
          <p className="text-xs text-muted-foreground">
            In your own words: what you always check, what you never accept, your style.
          </p>
          {c && (
            <ProfileEditor
              key={c.profile}
              saved={c.profile}
              pending={update.isPending}
              onSave={(profile) => save({ profile }, 'Saved how you work')}
            />
          )}
        </section>

        <section className="flex flex-col gap-2 px-4 pb-6">
          <h3 className="text-sm font-medium">Learned from you</h3>
          <p className="text-xs text-muted-foreground">
            Your Request changes comments, the decisions from your chats, and your answers to
            agents. A [Project] line only applies there. Remove anything it shouldn’t keep.
          </p>
          {c?.learned.length ? (
            <ul className="flex flex-col divide-y rounded-xl border">
              {c.learned.map((line, i) => (
                <li key={`${i}-${line}`} className="flex items-start gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">{line}</span>
                  <button
                    type="button"
                    aria-label="Forget this"
                    className="mt-0.5 text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      save({ learned: c.learned.filter((_, j) => j !== i) }, 'Forgotten')
                    }
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
              Nothing yet. It learns from your reviews, chat decisions and answers while it’s on.
            </p>
          )}
        </section>
      </SheetContent>
    </Sheet>
  );
}

/** Starts from what's saved; saving it remounts with the new text. */
function ProfileEditor({
  saved,
  pending,
  onSave,
}: {
  saved: string;
  pending: boolean;
  onSave: (profile: string) => void;
}) {
  const [profile, setProfile] = useState(saved);
  return (
    <>
      <Textarea
        value={profile}
        onChange={(e) => setProfile(e.target.value)}
        rows={7}
        maxLength={8000}
        placeholder={
          'e.g.\n- Every change needs a test.\n- Keep functions small; no new dependencies without a reason.\n- UI text is short and plain.'
        }
      />
      <Button
        size="sm"
        className="self-start"
        disabled={pending || profile === saved}
        onClick={() => onSave(profile)}
      >
        Save
      </Button>
    </>
  );
}
