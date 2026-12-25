import { useState } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { CLONE_SMALL, CLONE_TRUST, type CloneMode } from '@worklyn/shared';
import {
  ChoiceList,
  SettingsList,
  SettingsPane,
  ToggleRow,
} from '@/components/settings/settings-row';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Shimmer } from '@/components/ui/loading';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { useClone, useUpdateClone } from '@/lib/queries';

export const CLONE_MODES: { value: CloneMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Off', hint: 'You review everything yourself.' },
  {
    value: 'shadow',
    label: 'Shadow',
    hint: 'It suggests: accept, or what to send back. You decide.',
  },
  {
    value: 'act',
    label: 'Act',
    hint: 'Also sends clear problems back, and answers agents when it’s sure.',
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
export function ClonePane() {
  const clone = useClone();
  const update = useUpdateClone();
  const c = clone.data;
  const save = (input: Parameters<typeof update.mutate>[0], done: string) =>
    update.mutate(input, {
      onSuccess: () => toast.success(done),
      onError: (err) => toast.error(errorMessage(err)),
    });

  const about = {
    title: 'Shadow clone',
    description: 'Reviews your tasks first, the way you would.',
    info: 'It runs on your own machine with your AI account and its fastest model. Only you have it, and everything it does is labelled as your clone’s.',
    docs: 'shadow-clone',
  };
  // All at once, so nothing moves while someone reads or presses it.
  if (clone.isPending) {
    return (
      <SettingsPane {...about}>
        <Shimmer className="h-96 rounded-xl" />
      </SettingsPane>
    );
  }

  return (
    <SettingsPane {...about}>
      <section className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1 text-sm font-medium">
          What it may do
          <InfoTip about="what it may do" docs="shadow-clone#trust-it-earns">
            It sends a task back twice at most. Accepting stays with you unless you allow small
            accepts, and shipping always does.
          </InfoTip>
        </h3>
        <ChoiceList
          label="Clone mode"
          options={CLONE_MODES}
          value={c?.mode}
          disabled={!c || update.isPending}
          onPick={(m) => save({ mode: m.value }, `Your clone: ${m.label}`)}
        />
        {c && <p className="text-xs text-muted-foreground">{agreement(c.compared, c.agreed)}</p>}
      </section>

      {c && (
        <SettingsList>
          <ToggleRow
            title="Allow small accepts"
            note={
              c.canAutoAccept
                ? `Up to ${CLONE_SMALL.files} files and ${CLONE_SMALL.lines} lines. Never shipping.`
                : `Unlocks after ${CLONE_TRUST.decisions} decisions at ${Math.round(CLONE_TRUST.agreement * 100)}% agreement. Now ${c.compared}${c.compared ? `, ${Math.round((c.agreed / c.compared) * 100)}%` : ''}.`
            }
            info={`In Act, it may accept quick tasks, or up to ${CLONE_SMALL.files} files and ${CLONE_SMALL.lines} changed lines, by itself. Never your main branch.`}
            checked={c.autoAccept}
            disabled={!c.canAutoAccept || update.isPending}
            onChange={(on) =>
              save({ autoAccept: on }, on ? 'Small accepts on' : 'Small accepts off')
            }
          />
        </SettingsList>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">How you work</h3>
        <p className="text-xs text-muted-foreground">
          What you always check, and what you never accept.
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

      <section className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1 text-sm font-medium">
          Learned from you
          <InfoTip about="what it learned" docs="shadow-clone#it-learns-from-you">
            From your Request changes comments, decisions in your chats, and your answers to agents.
            A [Project] line only applies there.
          </InfoTip>
        </h3>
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
            Nothing yet
          </p>
        )}
      </section>
    </SettingsPane>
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
