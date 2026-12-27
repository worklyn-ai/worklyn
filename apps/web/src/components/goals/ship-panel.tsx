import { useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  Loader2,
  Rocket,
  TriangleAlert,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Goal, ShipCheck } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { openMyAccounts, toastAccountError } from '@/lib/accounts';
import { errorMessage } from '@/lib/api';
import {
  useIsOwner,
  useMyConnections,
  useOpenPullRequest,
  useResolveConflicts,
  useShipCheck,
  usePushGoal,
  useShipGoal,
} from '@/lib/queries';

const POLICY_TEXT = {
  never: 'This project never pushes: the merge stays in Worklyn until you push it yourself.',
  ask: 'You choose whether to push the result to the remote.',
  auto: 'This project pushes automatically after you approve the merge.',
} as const;

function Done({
  title,
  detail,
  children,
}: {
  title: string;
  detail: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <SpotlightCard className="flex flex-col gap-4 border-success/30 p-6 sm:flex-row sm:items-center">
      <motion.span
        initial={{ scale: 0, rotate: -30 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 16 }}
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-success/15 text-success"
      >
        <CheckCircle2 className="h-6 w-6" />
      </motion.span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title}</div>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      {children}
    </SpotlightCard>
  );
}

/** An opened pull/merge request (GitHub, GitLab, Gitea/Forgejo, Bitbucket) rather than a form link. */
const OPENED_REQUEST = /\/(pull|pulls|merge_requests|pull-requests)\/\d+/;

/**
 * Whether it still fits the branch it goes into (D249), before anything is merged. With a
 * conflict, an agent settles it on the goal's own branch and the result is reviewed first.
 */
function Fits({ goal, check }: { goal: Goal; check: ShipCheck | undefined }) {
  const resolve = useResolveConflicts();
  if (!check || check.state === 'unknown') return null;
  if (check.state === 'clean') {
    return (
      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <CheckCircle2 className="size-3.5 shrink-0 text-success" />
        No conflicts with {goal.defaultBranch}
        {check.behind > 0 &&
          `, which got ${check.behind} new ${check.behind === 1 ? 'commit' : 'commits'} meanwhile`}
      </p>
    );
  }
  const shown = check.files.slice(0, 5);
  return (
    <div className="mt-4 rounded-xl border border-warning/40 bg-warning/5 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert className="size-4 shrink-0 text-warning" />
        {goal.defaultBranch} changed in the same places
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        Nothing is merged yet and nothing is lost. An agent can fit both together on the goal’s own
        branch. You check the result, then merge.
      </p>
      <ul className="mt-2 flex flex-col gap-0.5 font-mono text-xs text-muted-foreground">
        {shown.map((f) => (
          <li key={f} className="truncate" title={f}>
            {f}
          </li>
        ))}
        {check.files.length > shown.length && <li>+{check.files.length - shown.length} more</li>}
      </ul>
      <Button
        className="mt-3"
        disabled={resolve.isPending}
        onClick={() =>
          resolve.mutate(goal.id, {
            onSuccess: () => toast.success('An agent is settling the conflict'),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      >
        {resolve.isPending ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Wand2 className="size-4" />
        )}
        Let an agent settle it
      </Button>
    </div>
  );
}

/** Final approval for a completed goal, and what happened after (D27, D29, D64). */
export function ShipPanel({ goal }: { goal: Goal }) {
  const isOwner = useIsOwner();
  const mineData = useMyConnections().data;
  const git = mineData?.git;
  // A computer of yours online that can push (D113): used before any saved account.
  const pushingComputer = mineData?.computers.find((c) => c.signIns.some((s) => s.canPush));
  const ship = useShipGoal();
  const push = usePushGoal();
  const pr = useOpenPullRequest();
  const [alsoPush, setAlsoPush] = useState(goal.pushPolicy !== 'never');
  const busy = ship.isPending || push.isPending || pr.isPending;
  const { delivery } = goal;
  const check = useShipCheck(goal.id, goal.status === 'completed').data;
  const conflict = check?.state === 'conflict';

  /* ---------- Shipped as a pull request ---------- */
  if (goal.status === 'shipped' && delivery.prUrl !== null && delivery.pushedRef === goal.branch) {
    const opened = OPENED_REQUEST.test(delivery.prUrl);
    return (
      <Done
        title={opened ? `Pull request open into ${goal.defaultBranch}` : 'Goal branch pushed'}
        detail={
          opened
            ? 'Review and merge it on GitHub like any other change.'
            : 'Finish creating the pull request on GitHub (it is filled in for you).'
        }
      >
        <Button asChild>
          <a href={delivery.prUrl} target="_blank" rel="noreferrer">
            <ExternalLink className="h-4 w-4" />
            {opened ? 'Open pull request' : 'Create pull request'}
          </a>
        </Button>
      </Done>
    );
  }
  if (goal.status === 'shipped' && delivery.pushedRef === goal.branch) {
    return (
      <Done
        title="Goal branch pushed"
        detail={
          <>
            <span className="font-mono">{goal.branch}</span> is on the remote. Open a pull request
            into <span className="font-mono">{goal.defaultBranch}</span> on your git host.
          </>
        }
      />
    );
  }

  /* ---------- Merged into the default branch ---------- */
  if (goal.status === 'shipped') {
    const pushedDefault = delivery.pushedRef === goal.defaultBranch;
    return (
      <Done
        title={`Shipped to ${goal.defaultBranch}`}
        detail={
          <>
            Merge commit <span className="font-mono">{delivery.shipSha?.slice(0, 10)}</span>
            {pushedDefault ? ' · pushed to origin' : ' · not pushed yet'}
          </>
        }
      >
        {isOwner && !pushedDefault && goal.pushPolicy !== 'never' && (
          <Button
            disabled={busy}
            onClick={() =>
              push.mutate(
                { id: goal.id, ref: 'default' },
                {
                  onSuccess: () => toast.success(`Pushed ${goal.defaultBranch}`),
                  onError: (err) => toast.error(errorMessage(err)),
                },
              )
            }
          >
            {push.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CloudUpload className="h-4 w-4" />
            )}
            Push {goal.defaultBranch}
          </Button>
        )}
      </Done>
    );
  }

  /* ---------- Ready to ship ---------- */
  const canPR = goal.pushPolicy !== 'never';
  // Whose git account the pull request will use (D66, D80, D113).
  const prAs: ReactNode = git?.connected ? (
    git.provider === 'local' ? (
      'Pushed and opened from your computer, with its own git login.'
    ) : (
      `Opens as ${git.login} on ${git.host}, or from your computer when it is signed in there.`
    )
  ) : pushingComputer ? (
    `Pushed and opened as you from ${pushingComputer.name}, with its own sign-in.`
  ) : (
    <>
      {isOwner ? "Opens with this PC's git login. To open it as you, " : 'To open it as you, '}
      sign in on your computer with Worklyn running, or{' '}
      <button
        type="button"
        onClick={openMyAccounts}
        className="font-medium text-foreground underline underline-offset-2"
      >
        save a git account
      </button>
      .
    </>
  );
  const memberBlocked = !isOwner && !git?.connected && !pushingComputer;
  if (!isOwner && !canPR) {
    return (
      <SpotlightCard className="p-6">
        <div className="flex items-start gap-4">
          <Rocket className="mt-0.5 h-7 w-7 shrink-0 text-primary" strokeWidth={1.25} />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold">Ready to ship</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Every task is merged into <span className="font-mono">{goal.branch}</span>. A
              workspace owner merges it into <span className="font-mono">{goal.defaultBranch}</span>
              .
            </p>
          </div>
        </div>
      </SpotlightCard>
    );
  }

  const openPR = () =>
    pr.mutate(goal.id, {
      onSuccess: (g) =>
        g.delivery.prUrl && OPENED_REQUEST.test(g.delivery.prUrl)
          ? toast.success('Pull request opened', { description: g.delivery.prUrl })
          : toast.success('Goal branch pushed', {
              description: 'Finish creating the pull request on your git host.',
            }),
      onError: toastAccountError,
    });
  const merge = () =>
    ship.mutate(
      { id: goal.id, push: goal.pushPolicy === 'ask' && alsoPush },
      {
        onSuccess: () => toast.success(`Merged into ${goal.defaultBranch}`),
        // A conflict that came up this second shows in the panel, with what to do about it.
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <SpotlightCard className="p-6">
      <div className="flex items-start gap-4">
        <Rocket className="mt-0.5 h-7 w-7 shrink-0 text-primary" strokeWidth={1.25} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Ready to ship</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Every task is merged into <span className="font-mono">{goal.branch}</span>.{' '}
            {canPR ? (
              <>
                Open a pull request into <span className="font-mono">{goal.defaultBranch}</span> so
                the team reviews it on GitHub, or merge it directly.
              </>
            ) : (
              <>
                Approve the final merge into <span className="font-mono">{goal.defaultBranch}</span>
                . {POLICY_TEXT[goal.pushPolicy]}
              </>
            )}
          </p>

          <Fits goal={goal} check={check} />

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {canPR && (
              <Button
                variant={conflict ? 'outline' : 'default'}
                disabled={busy || memberBlocked}
                onClick={openPR}
              >
                {pr.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <GitPullRequest className="h-4 w-4" />
                )}
                Open pull request
              </Button>
            )}
            {isOwner && (
              <Button
                variant={canPR ? 'outline' : 'default'}
                disabled={busy || conflict}
                onClick={merge}
              >
                {ship.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <GitMerge className="h-4 w-4" />
                )}
                {canPR ? 'Merge directly' : `Merge into ${goal.defaultBranch}`}
              </Button>
            )}
            {isOwner && goal.pushPolicy === 'ask' && (
              <label className="ml-1 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={alsoPush}
                  onCheckedChange={(checked) => setAlsoPush(checked === true)}
                />
                push after a direct merge
              </label>
            )}
          </div>
          {canPR && <p className="mt-3 text-xs text-muted-foreground">{prAs}</p>}
          {!canPR && (
            <p className="mt-3 text-xs text-muted-foreground">
              To open pull requests, set this project&apos;s push policy to <em>Ask</em>.
            </p>
          )}
        </div>
      </div>
    </SpotlightCard>
  );
}
