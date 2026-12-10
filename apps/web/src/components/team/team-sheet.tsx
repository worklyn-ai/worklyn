import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Link2, Loader2, UserMinus, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CreatedInvite, TeamMember, UserRole } from '@worklyn/shared';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import {
  useCreateInvite,
  useMe,
  useRemoveMember,
  useRevokeInvite,
  useSetMemberRole,
  useTeam,
  useShareableOrigin,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Shimmer } from '@/components/ui/loading';
import { UserAvatar } from '@/components/user-avatar';
import { copyText } from '@/lib/clipboard';

export const ROLE_LABEL: Record<UserRole, string> = { owner: 'Owner', member: 'Member' };

function RolePicker({
  value,
  onChange,
  disabled,
  label,
}: {
  value: UserRole;
  onChange: (r: UserRole) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border p-0.5">
      {(['member', 'owner'] as const).map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={value === r}
          disabled={disabled}
          onClick={() => value !== r && onChange(r)}
          className={cn(
            'rounded-md px-2 py-1 text-xs transition-colors disabled:opacity-50',
            value === r ? 'bg-primary/10 text-foreground' : 'text-muted-foreground',
          )}
        >
          {ROLE_LABEL[r]}
        </button>
      ))}
    </div>
  );
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (!(await copyText(link))) throw new Error('not copied');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the link and copy it manually.');
    }
  };
  return (
    <div className="flex items-center gap-2 rounded-xl border bg-background/60 p-1.5 pl-3">
      <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={link}>
        {link}
      </span>
      <Button size="sm" variant="outline" onClick={() => void copy()}>
        {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

function InviteBlock() {
  const create = useCreateInvite();
  const [role, setRole] = useState<UserRole>('member');
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const { origin, local, reachable } = useShareableOrigin();
  const link = created ? `${origin}/invite/${created.token}` : null;
  const localOnly = local || !reachable;

  return (
    <section className="rounded-xl border p-4">
      <h3 className="text-sm font-semibold">Invite a teammate</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        They open the link, choose their own password, and sign in with their own account. Links
        work once and expire after 7 days.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <RolePicker value={role} onChange={setRole} label="Role for the invite" />
        <Button
          size="sm"
          className="ml-auto"
          disabled={create.isPending}
          onClick={() =>
            create.mutate(role, {
              onSuccess: (c) => setCreated(c),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        >
          {create.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Link2 className="h-3.5 w-3.5" />
          )}
          Create invite link
        </Button>
      </div>
      <AnimatePresence>
        {link && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="mt-3 flex flex-col gap-2">
              <CopyLink link={link} />
              <p className="text-xs text-muted-foreground">
                Send it privately (chat or email): anyone with the link can join as{' '}
                {created?.invite.role === 'owner' ? 'an owner' : 'a member'}.
                {localOnly &&
                  (reachable
                    ? ' This link uses localhost, which only works on this PC: open Worklyn by its network address and create the link there.'
                    : ' Others can only open it once Worklyn listens on the network: restart it with WORKLYN_HOST=0.0.0.0 and allow it through the firewall.')}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function MemberRow({ m, isMe, canManage }: { m: TeamMember; isMe: boolean; canManage: boolean }) {
  const setRole = useSetMemberRole();
  const remove = useRemoveMember();
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex items-center gap-3 py-3">
      <UserAvatar name={m.name} url={m.avatarUrl} className="size-9 text-xs" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">
          {m.name}
          {isMe && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}
        </div>
        <div className="truncate text-xs text-muted-foreground">{m.email}</div>
      </div>
      {canManage && !isMe ? (
        <>
          <RolePicker
            value={m.role}
            label={`Role of ${m.name}`}
            disabled={setRole.isPending}
            onChange={(role) =>
              setRole.mutate(
                { id: m.id, role },
                {
                  onSuccess: () =>
                    toast.success(`${m.name} is now ${ROLE_LABEL[role].toLowerCase()}`),
                  onError: (err) => toast.error(errorMessage(err)),
                },
              )
            }
          />
          {confirming ? (
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(m.id, {
                    onSuccess: () => toast.success(`${m.name} was removed`),
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
              >
                Remove
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                aria-label="Keep"
                onClick={() => setConfirming(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              aria-label={`Remove ${m.name}`}
              onClick={() => setConfirming(true)}
            >
              <UserMinus className="h-4 w-4" />
            </Button>
          )}
        </>
      ) : (
        <span className="rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {ROLE_LABEL[m.role]}
        </span>
      )}
    </li>
  );
}

export function TeamSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
        {open && <TeamBody />}
      </SheetContent>
    </Sheet>
  );
}

function TeamBody() {
  const team = useTeam();
  const me = useMe();
  const revoke = useRevokeInvite();
  const isOwner = me.data?.user.role === 'owner';

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Team</SheetTitle>
        <SheetDescription>
          Everyone here sees the same projects, goals and live agents. Members create goals and
          review work; owners also manage the workspace and ship to git.
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
        {isOwner && <InviteBlock />}

        <section>
          <h3 className="text-sm font-semibold">
            Members
            {team.data && (
              <span className="ml-1.5 font-normal text-muted-foreground">
                {team.data.members.length}
              </span>
            )}
          </h3>
          {team.isPending ? (
            <Shimmer className="mt-3 h-24 rounded-xl" />
          ) : team.isError ? (
            <p className="mt-2 text-sm text-destructive">{errorMessage(team.error)}</p>
          ) : (
            <ul className="mt-1 divide-y">
              {team.data.members.map((m) => (
                <MemberRow key={m.id} m={m} isMe={m.id === me.data?.user.id} canManage={isOwner} />
              ))}
            </ul>
          )}
        </section>

        {isOwner && team.data && team.data.invites.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold">Open invites</h3>
            <ul className="mt-1 divide-y">
              {team.data.invites.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <Link2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div>{ROLE_LABEL[i.role]} invite</div>
                    <div className="text-xs text-muted-foreground">
                      Created {timeAgo(i.createdAt)}
                      {i.createdBy && ` by ${i.createdBy}`}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={revoke.isPending}
                    onClick={() =>
                      revoke.mutate(i.id, {
                        onSuccess: () => toast.success('Invite link turned off'),
                        onError: (err) => toast.error(errorMessage(err)),
                      })
                    }
                  >
                    Turn off
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
