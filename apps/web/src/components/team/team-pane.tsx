import { useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Eye, FolderGit2, KeyRound, Link2, Loader2, UserMinus, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  BUSINESS_MESSAGES,
  type ClientRequests,
  type RequestAssign,
  type CreatedInvite,
  type Team,
  type TeamMember,
  type UserRole,
} from '@worklyn/shared';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Pick } from '@/components/ui/select';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { SettingsPane } from '@/components/settings/settings-row';
import { errorMessage } from '@/lib/api';
import { seeAs } from '@/lib/see-as';
import {
  useCreateInvite,
  useMe,
  useProjects,
  useRemoveMember,
  useRevokeInvite,
  useSetBusinessMessages,
  useSetClientRequests,
  useSetRequestAssign,
  useSetMemberDecides,
  useSetMemberRole,
  useTeam,
  useShareableOrigin,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { CopyLink, OnlyHere } from './copy-link';
import { ResetLink } from './reset-link';
import { accessLabel, MemberProjects, ProjectChoice } from './project-access';
import { Shimmer } from '@/components/ui/loading';
import { UserAvatar } from '@/components/user-avatar';
import { Pager, usePages } from '@/components/ui/pager';

export const ROLE_LABEL: Record<UserRole, string> = {
  owner: 'Owner',
  member: 'Member',
  business: 'Business',
  client: 'Client',
};

function RolePicker({
  value,
  onChange,
  disabled,
  label,
  client = false,
}: {
  value: UserRole;
  onChange: (r: UserRole) => void;
  disabled?: boolean;
  label: string;
  /** Only for an invite: nobody becomes a client, or stops being one, later (D224). */
  client?: boolean;
}) {
  const roles: UserRole[] = [
    ...(client ? (['client'] as const) : []),
    'business',
    'member',
    'owner',
  ];
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border p-0.5">
      {roles.map((r) => (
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

function InviteBlock({ companies }: { companies: string[] }) {
  const create = useCreateInvite();
  const [role, setRole] = useState<UserRole>('member');
  const [projectIds, setProjectIds] = useState<string[] | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const total = useProjects().data?.length ?? 0;
  const [company, setCompany] = useState('');
  const ids = useId();
  const client = role === 'client';
  const chosen = client ? (projectIds ?? []) : projectIds;
  const missing =
    client && !company.trim()
      ? 'Write the company first'
      : role !== 'owner' && chosen?.length === 0
        ? 'Tick at least one project'
        : undefined;
  const { origin } = useShareableOrigin();
  const link = created ? `${origin}/invite/${created.token}` : null;

  return (
    <section className="rounded-xl border p-4">
      <h3 className="flex items-center gap-1 text-sm font-semibold">
        Invite someone
        <InfoTip about="invites">
          They open the link, choose their own password, and sign in with their own account.
        </InfoTip>
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        A link works once and expires after 7 days.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <RolePicker value={role} onChange={setRole} label="Role for the invite" client />
        <Button
          size="sm"
          className="ml-auto"
          disabled={create.isPending || !!missing}
          title={missing}
          onClick={() =>
            create.mutate(
              { role, projectIds: role === 'owner' ? null : chosen, client: client ? company : '' },
              {
                onSuccess: (c) => setCreated(c),
                onError: (err) => toast.error(errorMessage(err)),
              },
            )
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
      {role === 'business' && (
        <p className="mt-3 text-xs text-muted-foreground">
          They ask for what they need in plain words and try the result. They never see code.
        </p>
      )}
      {client && (
        <div className="mt-3 flex flex-col gap-3">
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            They ask with a form and see only their own company’s requests.
            <InfoTip about="clients">
              They never see code, your team, notes marked “Only our team”, or what others asked
              for. They don’t use your AI account.
            </InfoTip>
          </p>
          <div>
            <label htmlFor={`${ids}-company`} className="mb-1.5 block text-xs font-medium">
              Company
            </label>
            <Input
              id={`${ids}-company`}
              list={`${ids}-companies`}
              value={company}
              maxLength={80}
              placeholder="Example Shop Ltd"
              className="sm:w-72"
              onChange={(e) => setCompany(e.target.value)}
            />
            <datalist id={`${ids}-companies`}>
              {companies.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
        </div>
      )}
      {role !== 'owner' && total > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center gap-1 text-xs font-medium">
            Projects they can open
            <InfoTip about="project access">
              The others stay hidden from them completely. You can change this any time.
            </InfoTip>
          </div>
          <ProjectChoice value={chosen} onChange={setProjectIds} named={client} />
        </div>
      )}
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
                {created?.invite.role === 'owner'
                  ? 'an owner'
                  : `${created?.invite.role === 'client' ? `a client from ${created.invite.client}` : created?.invite.role === 'business' ? 'a business teammate' : 'a member'} (${accessLabel(created?.invite.projectIds, total).toLowerCase()})`}
                .
                <OnlyHere />
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

const RoleBadge = ({ m }: { m: TeamMember }) => (
  <span className="max-w-48 truncate rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">
    {m.role === 'member' && m.canDecide ? 'Lead developer' : ROLE_LABEL[m.role]}
    {m.role === 'business' && m.canDecide && ' · Approver'}
    {m.client && ` · ${m.client}`}
  </span>
);

function MemberRow({ m, isMe, canManage }: { m: TeamMember; isMe: boolean; canManage: boolean }) {
  const setRole = useSetMemberRole();
  const remove = useRemoveMember();
  const [confirming, setConfirming] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [toBusiness, setToBusiness] = useState(false);
  const [resetting, setResetting] = useState(false);
  const decide = useSetMemberDecides();
  const change = (role: UserRole) =>
    setRole.mutate(
      { id: m.id, role },
      {
        onSuccess: () => {
          setToBusiness(false);
          toast.success(`${m.name} is now ${ROLE_LABEL[role].toLowerCase()}`);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const total = useProjects().data?.length ?? 0;
  const panel = useId();
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <UserAvatar name={m.name} url={m.avatarUrl} className="size-9 text-xs" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {m.name}
            {isMe && (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>
            )}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {confirming && m.role !== 'client' ? 'Also disconnects their computers' : m.email}
          </div>
          {canManage && m.role !== 'owner' && total > 0 && !choosing && (
            <button
              type="button"
              aria-expanded={choosing}
              aria-controls={panel}
              onClick={() => setChoosing(true)}
              className="mt-0.5 inline-flex items-center gap-1 rounded text-xs text-primary hover:underline"
            >
              <FolderGit2 className="size-3" />
              {accessLabel(m.projectIds, total)}
            </button>
          )}
          {canManage && m.role === 'client' && (
            <button
              type="button"
              onClick={() => seeAs({ id: m.id, name: m.name, client: m.client ?? '' })}
              className="mt-0.5 ml-3 inline-flex items-center gap-1 rounded text-xs text-primary hover:underline"
            >
              <Eye className="size-3" />
              See what they see
            </button>
          )}
        </div>
        {canManage && !isMe ? (
          <>
            {m.role === 'client' ? (
              <RoleBadge m={m} />
            ) : (
              <RolePicker
                value={m.role}
                label={`Role of ${m.name}`}
                disabled={setRole.isPending}
                onChange={(role) => (role === 'business' ? setToBusiness(true) : change(role))}
              />
            )}
            {m.role !== 'owner' && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 text-muted-foreground"
                aria-label={`Reset the password of ${m.name}`}
                title="Reset password"
                aria-expanded={resetting}
                onClick={() => setResetting((v) => !v)}
              >
                <KeyRound className="h-4 w-4" />
              </Button>
            )}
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
          <RoleBadge m={m} />
        )}
      </div>
      {resetting && m.role !== 'owner' && <ResetLink m={m} onDone={() => setResetting(false)} />}
      {toBusiness && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-3 text-xs">
          <span className="min-w-0 flex-1 basis-60">
            {m.name} no longer sees code. Their computers, AI tools and Telegram are disconnected.
          </span>
          <Button size="sm" variant="ghost" onClick={() => setToBusiness(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={setRole.isPending} onClick={() => change('business')}>
            Make Business
          </Button>
        </div>
      )}
      {canManage && m.role !== 'owner' && m.role !== 'client' && (
        <div className="mt-2 ml-12 flex w-fit items-center gap-1 text-xs text-muted-foreground">
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={m.canDecide}
              disabled={decide.isPending}
              onCheckedChange={(on) =>
                decide.mutate(
                  { id: m.id, canDecide: on === true },
                  { onError: (err) => toast.error(errorMessage(err)) },
                )
              }
            />
            {m.role === 'business' ? 'Approver' : 'Lead developer'}
          </label>
          {m.role === 'business' ? (
            <InfoTip about="approvers">
              Says yes or no to large or sensitive requests before the work starts, never to their
              own. Everyone in Business can ask for work without this.
            </InfoTip>
          ) : (
            <InfoTip about="lead developers">
              Decides on requests from Business and clients: accept, ask a question, set aside or
              decline, and start the work. Owners always can. Reviewing code and tasks doesn’t need
              this.
            </InfoTip>
          )}
        </div>
      )}
      {choosing && m.role !== 'owner' && (
        <div id={panel}>
          <MemberProjects m={m} onDone={() => setChoosing(false)} />
        </div>
      )}
    </li>
  );
}

/** Shown once someone is, or is invited as, Business. */
function BusinessMessages({ team }: { team: Team }) {
  const save = useSetBusinessMessages();
  const any = [...team.members, ...team.invites].some((p) => p.role === 'business');
  if (!any && team.businessMessages === null) return null;
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="flex items-center gap-1 text-sm font-semibold">
          AI messages for Business
          <InfoTip about="AI messages for Business">
            Business people use the team’s AI account. A limit keeps enough of it for your agents.
            Only messages to the AI count, not requests.
          </InfoTip>
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">For each person, in 24 hours.</p>
      </div>
      <Pick
        size="sm"
        aria-label="AI messages for each Business person"
        className="w-36"
        value={team.businessMessages === null ? '' : String(team.businessMessages)}
        onChange={(v) =>
          save.mutate(v ? Number(v) : null, {
            onSuccess: () => toast.success('Saved'),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
        options={[
          { value: '', label: 'No limit' },
          ...BUSINESS_MESSAGES.map((n) => ({ value: String(n), label: `${n} messages` })),
        ]}
      />
    </section>
  );
}

/** Shown once there are clients (D230). */
function ClientsFirst({ team }: { team: Team }) {
  const save = useSetClientRequests();
  const any = [...team.members, ...team.invites].some((p) => p.role === 'client');
  const first = team.clientRequests;
  if (!any && first === 'developers') return null;
  const nobody = !team.members.some((m) => m.role === 'business');
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="flex items-center gap-1 text-sm font-semibold">
          Client requests go to
          <InfoTip about="client requests">
            With Business first, a business person checks each request, asks what is missing, and
            passes it on. Members see it after that; owners always see it. Where no business person
            can open the project, it goes straight to the developers.
          </InfoTip>
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {nobody
            ? 'Business first needs a business person on the team.'
            : first === 'business'
              ? 'Developers get them once Business passes them on.'
              : 'Developers get them at once.'}
        </p>
      </div>
      <Pick
        size="sm"
        aria-label="Client requests go to"
        className="w-36"
        value={first}
        disabled={save.isPending || (nobody && first === 'developers')}
        onChange={(v) =>
          save.mutate(v as ClientRequests, {
            onSuccess: () => toast.success('Saved'),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
        options={[
          { value: 'developers', label: 'Developers' },
          { value: 'business', label: 'Business first' },
        ]}
      />
    </section>
  );
}

const ASSIGN: Record<RequestAssign, { label: string; says: string }> = {
  suggest: {
    label: 'Suggest someone',
    says: 'Worklyn suggests a developer. Whoever accepts it confirms, or picks another.',
  },
  auto: {
    label: 'Assign by itself',
    says: 'Worklyn gives each one to a developer at once, who then decides about it.',
  },
  anyone: { label: 'Anyone takes it', says: 'Whoever accepts a request handles it.' },
};

/** Shown once someone can ask for work (D253). */
function NewRequests({ team }: { team: Team }) {
  const save = useSetRequestAssign();
  const any = [...team.members, ...team.invites].some(
    (p) => p.role === 'business' || p.role === 'client',
  );
  const now = team.requestAssign;
  if (!any && now === 'suggest') return null;
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="flex items-center gap-1 text-sm font-semibold">
          Who handles a new request
          <InfoTip about="who handles a request">
            First whoever built what it follows, then who has the fewest open requests, then who
            finished one in that project. Only developers who can open the project. Owners hear
            about a request nobody answers for a working day.
          </InfoTip>
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{ASSIGN[now].says}</p>
      </div>
      <Pick
        size="sm"
        aria-label="Who handles a new request"
        className="w-40"
        value={now}
        disabled={save.isPending}
        onChange={(v) =>
          save.mutate(v as RequestAssign, {
            onSuccess: () => toast.success('Saved'),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
        options={Object.entries(ASSIGN).map(([value, { label }]) => ({ value, label }))}
      />
    </section>
  );
}

/** Who is in the workspace, and inviting more people (D63). */
export function TeamPane() {
  const team = useTeam();
  const members = usePages(team.data?.members ?? [], 10);
  const invites = usePages(team.data?.invites ?? [], 10);
  const me = useMe();
  const revoke = useRevokeInvite();
  const isOwner = me.data?.user.role === 'owner';
  const total = useProjects().data?.length ?? 0;

  return (
    <SettingsPane
      title="Team"
      description="Who is here, and which projects they can open."
      info="Business people ask for work and try it, without seeing code. Clients do the same from outside, for their company only. Members create goals and review work. Owners also manage the workspace and ship to git."
      docs="self-hosting#let-teammates-reach-it"
    >
      {isOwner && (
        <InviteBlock
          companies={[
            ...new Set(
              [...(team.data?.members ?? []), ...(team.data?.invites ?? [])].flatMap(
                (p) => p.client ?? [],
              ),
            ),
          ]}
        />
      )}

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
            {members.shown.map((m) => (
              <MemberRow key={m.id} m={m} isMe={m.id === me.data?.user.id} canManage={isOwner} />
            ))}
          </ul>
        )}
        <Pager {...members.pager} />
      </section>

      {isOwner && team.data && <BusinessMessages team={team.data} />}
      {isOwner && team.data && <NewRequests team={team.data} />}
      {isOwner && team.data && <ClientsFirst team={team.data} />}

      {isOwner && team.data && team.data.invites.length > 0 && (
        <section>
          <h3 className="text-sm font-semibold">Open invites</h3>
          <ul className="mt-1 divide-y">
            {invites.shown.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2.5 text-sm">
                <Link2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div>
                    {ROLE_LABEL[i.role]} invite{i.client && ` for ${i.client}`}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {i.role !== 'owner' && `${accessLabel(i.projectIds, total)} · `}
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
          <Pager {...invites.pager} />
        </section>
      )}
    </SettingsPane>
  );
}
