import { useState } from 'react';
import { WelcomeChecklist } from '@/components/welcome-checklist';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Bot,
  Check,
  FolderGit2,
  Inbox,
  Rocket,
  Sparkles,
  Target,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { AGENT_ROLE_LABELS, AGENT_ROLES, type AgentState } from '@worklyn/shared';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { AnimatedNumber } from '@/components/effects/animated-number';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import {
  useAgents,
  useApprovals,
  useMe,
  useWorkProjects,
  useTaskPage,
  useWorkers,
} from '@/lib/queries';
import { useShell } from '@/lib/shell-context';
import { cn } from '@/lib/utils';

const STATE_META: Record<AgentState, { label: string; dot: string }> = {
  idle: { label: 'Idle', dot: 'bg-muted-foreground/50' },
  thinking: { label: 'Thinking', dot: 'bg-primary' },
  editing: { label: 'Editing files', dot: 'bg-sky-400' },
  running: { label: 'Running command', dot: 'bg-emerald-400' },
  waiting_review: { label: 'Waiting for review', dot: 'bg-warning' },
  failed: { label: 'Failed', dot: 'bg-destructive' },
};

const PREVIEW_STATES = Object.keys(STATE_META) as AgentState[];

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07 } },
};
const item = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] as const } },
};

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function StatTile({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <motion.div variants={item}>
      <SpotlightCard className="p-5">
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">{label}</span>
          <Icon className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
        </div>
        <div className="mt-3 text-3xl font-semibold tracking-tight">
          <AnimatedNumber value={value} />
        </div>
        <div className="mt-1 text-xs text-muted-foreground">{hint}</div>
      </SpotlightCard>
    </motion.div>
  );
}

interface Step {
  title: string;
  description: string;
  done: boolean;
  to?: string;
}

function GettingStarted({
  serverOnline,
  hasProject,
  hasWorker,
}: {
  serverOnline: boolean;
  hasProject: boolean;
  hasWorker: boolean;
}) {
  const steps: Step[] = [
    {
      title: 'Install Worklyn',
      description: 'Server and web UI are running.',
      done: serverOnline,
    },
    {
      title: 'Create a project',
      description: 'Connect a git repository.',
      done: hasProject,
      to: '/projects',
    },
    {
      title: 'Connect a worker',
      description: 'This machine or another one.',
      done: hasWorker,
      to: '/workers',
    },
    {
      title: 'Give your first goal',
      description: 'The Manager proposes a plan.',
      done: false,
      to: '/goals',
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <SpotlightCard className="p-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold">Get started</h3>
          <p className="text-sm text-muted-foreground">
            {doneCount} of {steps.length} complete
          </p>
        </div>
        <Rocket className="h-5 w-5 text-primary" />
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-primary to-ember"
          initial={{ width: 0 }}
          animate={{ width: `${(doneCount / steps.length) * 100}%` }}
          transition={{ duration: 1, ease: [0.22, 1, 0.36, 1], delay: 0.3 }}
        />
      </div>
      <ol className="mt-5 flex flex-col gap-1">
        {steps.map((step, i) => {
          const body = (
            <>
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
                  step.done
                    ? 'border-transparent bg-success text-white'
                    : 'bg-background/50 text-muted-foreground',
                )}
              >
                {step.done ? (
                  <motion.span
                    initial={{ scale: 0, rotate: -45 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ type: 'spring', delay: 0.5 }}
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  </motion.span>
                ) : (
                  i + 1
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    'block text-sm font-medium',
                    step.done && 'text-muted-foreground line-through decoration-1',
                  )}
                >
                  {step.title}
                </span>
                <span className="block text-xs text-muted-foreground">{step.description}</span>
              </span>
              {step.to && !step.done && (
                <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-1 group-hover:text-foreground" />
              )}
            </>
          );
          return (
            <li key={step.title}>
              {step.to && !step.done ? (
                <Link
                  to={step.to}
                  className="group flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-accent/60"
                >
                  {body}
                </Link>
              ) : (
                <div className="flex items-center gap-3 p-2">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </SpotlightCard>
  );
}

function ActivityFeed() {
  return (
    <SpotlightCard className="flex flex-col p-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold">Activity</h3>
          <p className="text-sm text-muted-foreground">Everything your team does, live.</p>
        </div>
        <Sparkles className="h-5 w-5 text-primary" />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-10 text-center">
        <div className="relative flex h-20 w-20 items-center justify-center">
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="absolute inset-0 rounded-full border border-primary/40"
              animate={{ scale: [0.4, 1.4], opacity: [0.8, 0] }}
              transition={{ duration: 3, repeat: Infinity, delay: i, ease: 'easeOut' }}
            />
          ))}
          <span className="h-3 w-3 rounded-full bg-primary" />
        </div>
        <div>
          <div className="text-sm font-medium">Quiet for now</div>
          <p className="mt-1 max-w-xs text-xs text-muted-foreground">
            Plans, edits, test runs and approvals will stream here as your agents work.
          </p>
        </div>
      </div>
    </SpotlightCard>
  );
}

export function DashboardPage() {
  const { status } = useShell();
  const projects = useWorkProjects();
  const agents = useAgents();
  const { data: me } = useMe();
  const projectCount = projects.data?.length ?? 0;
  // Just what's running now (D84), not every task the team ever ran.
  const running = useTaskPage({ status: 'running,ready', page: 0, pageSize: 50 });
  const tasks = { data: running.data?.items };
  const workers = useWorkers();
  const approvalCount = useApprovals().data?.length ?? 0;
  // Live state per role from running tasks; falls back to the preview selector.
  const live = new Map<string, AgentState>();
  for (const t of tasks.data ?? []) {
    if (t.status === 'running' && t.latestExecution) live.set(t.role, t.latestExecution.agentState);
  }
  const activeCount = (tasks.data ?? []).filter(
    (t) => t.status === 'running' || t.status === 'ready',
  ).length;
  const firstName = me?.user.name.split(/\s+/)[0];
  const [preview, setPreview] = useState<AgentState>('idle');

  return (
    <motion.div
      variants={container}
      initial="hidden"
      animate="show"
      className="flex flex-col gap-8"
    >
      <motion.section variants={item}>
        <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          AI workforce, human in control
        </div>
        <h1 className="text-gradient mt-4 text-4xl font-semibold tracking-tight md:text-5xl">
          {greeting()}
          {firstName ? `, ${firstName}` : ''}.
        </h1>
        <p className="mt-2 max-w-2xl text-base text-muted-foreground md:text-lg">
          Your AI team is ready. Give it a goal: the Manager proposes a plan, you approve, and the
          team builds it across your machines.
        </p>
      </motion.section>

      {/* First steps (D152), until they are done or dismissed. */}
      <motion.section variants={item}>
        <WelcomeChecklist />
      </motion.section>

      <motion.section variants={container} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          icon={FolderGit2}
          label="Projects"
          value={projectCount}
          hint={projectCount ? 'Connected repositories' : 'Create your first'}
        />
        <StatTile
          icon={Bot}
          label="Agents"
          value={agents.data?.length ?? AGENT_ROLES.length}
          hint="Ready to work"
        />
        <StatTile
          icon={Target}
          label="Active tasks"
          value={activeCount}
          hint={activeCount ? 'Agents at work' : 'Nothing running'}
        />
        <StatTile
          icon={Inbox}
          label="Needs review"
          value={approvalCount}
          hint={approvalCount ? 'Waiting for you' : "You're all caught up"}
        />
      </motion.section>

      <motion.section variants={item}>
        <SpotlightCard className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold">Agent floor</h2>
              <p className="text-sm text-muted-foreground">
                Every agent's live state. Preview the animations below.
              </p>
            </div>
            <div
              className="flex flex-wrap gap-1 rounded-xl border bg-background/40 p-1"
              role="radiogroup"
              aria-label="Preview agent state"
            >
              {PREVIEW_STATES.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={preview === s}
                  onClick={() => setPreview(s)}
                  className={cn(
                    'relative rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                    preview === s
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {preview === s && (
                    <motion.span
                      layoutId="preview-pill"
                      className="absolute inset-0 rounded-lg bg-card ring-1 ring-border"
                      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                    />
                  )}
                  <span className="relative">{STATE_META[s].label.split(' ')[0]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {AGENT_ROLES.map((role, i) => (
              <motion.div
                key={role}
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ delay: 0.25 + i * 0.07, type: 'spring', stiffness: 220, damping: 22 }}
                whileHover={{ y: -4 }}
                className="group relative flex flex-col items-center gap-4 overflow-clip rounded-2xl border bg-background/30 px-3 pb-4 pt-7 text-center"
              >
                <div
                  className="pointer-events-none absolute inset-x-0 -top-10 h-24 opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-20"
                  style={{ background: ROLE_STYLE[role].glow }}
                />
                <AgentAvatar role={role} state={live.get(role) ?? preview} />
                <div className="relative">
                  <div className="text-sm font-semibold">{AGENT_ROLE_LABELS[role]}</div>
                  <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        STATE_META[live.get(role) ?? preview].dot,
                      )}
                    />
                    {STATE_META[live.get(role) ?? preview].label}
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
          {preview !== 'idle' && (
            <p className="mt-4 text-center text-xs text-muted-foreground">
              Preview only. Real states stream from running agents.
            </p>
          )}
        </SpotlightCard>
      </motion.section>

      <motion.section variants={item} className="grid gap-4 lg:grid-cols-2">
        <GettingStarted
          serverOnline={status === 'online'}
          hasProject={projectCount > 0}
          hasWorker={workers.data?.some((w) => w.online) ?? false}
        />
        <ActivityFeed />
      </motion.section>

      <motion.section variants={item}>
        <SpotlightCard className="flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center">
          <FolderGit2 className="h-7 w-7 shrink-0 text-primary" strokeWidth={1.25} />
          <div className="flex-1">
            <div className="font-semibold">Connect your first repository</div>
            <p className="text-sm text-muted-foreground">
              Projects link Worklyn to a git repo and, optionally, a Flow project.
            </p>
          </div>
          <Link
            to="/projects"
            className="group inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go to projects
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </SpotlightCard>
      </motion.section>
    </motion.div>
  );
}
