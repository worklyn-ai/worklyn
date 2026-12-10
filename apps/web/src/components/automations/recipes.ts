import {
  AGENT_ROLE_LABELS,
  type AutomationAction,
  type AutomationCheck,
  type AutomationDraft,
  type FlowStep,
} from '@worklyn/shared';
import {
  Archive,
  BookOpenText,
  ClipboardList,
  ScrollText,
  Tags,
  Workflow,
  FlaskConical,
  GitCommitHorizontal,
  LifeBuoy,
  PackageCheck,
  ShieldCheck,
  Sunrise,
  type LucideIcon,
} from 'lucide-react';

/** A custom agent's name, if it has one (D111). */
export type AgentNamer = (agentId: string | null) => string | null;

/** What an automation does, in one plain sentence (D110). */
export function describeSteps(
  check: AutomationCheck | null,
  action: AutomationAction,
  nameOf: AgentNamer = () => null,
): string {
  const act = actionText(action, nameOf);
  if (!check) return act ? capitalize(act) : 'Does nothing yet';
  return act ? `Runs a check; if it fails, ${act}` : 'Runs a check and reports the result';
}

function actionText(action: AutomationAction, nameOf: AgentNamer): string | null {
  switch (action.kind) {
    case 'none':
      return null;
    case 'ask': {
      const who =
        nameOf(action.agentId) ??
        (action.role !== 'manager' ? `the ${AGENT_ROLE_LABELS[action.role]}` : null);
      return who ? `${who} answers and sends it to you` : 'asks the AI and sends you the answer';
    }
    case 'task': {
      const who = nameOf(action.agentId);
      return who
        ? action.title
          ? `${who} works on “${action.title}”`
          : `${who} does its usual job`
        : `the ${AGENT_ROLE_LABELS[action.role]} works on “${action.title}”`;
    }
    case 'goal':
      return `the Manager plans “${action.title}”`;
  }
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "in 5m", "in 3h", "tomorrow 09:00", "Mon 09:00". */
export function whenNext(iso: string | null): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  const ms = at.getTime() - Date.now();
  if (ms < 60_000) return 'any moment';
  if (ms < 3_600_000) return `in ${Math.round(ms / 60_000)}m`;
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (ms < 12 * 3_600_000) return `in ${Math.round(ms / 3_600_000)}h`;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (at.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`;
  if (at.toDateString() === new Date().toDateString()) return `today ${time}`;
  return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

export interface Recipe {
  id: string;
  icon: LucideIcon;
  /** Tailwind classes for the icon tile. */
  tint: string;
  blurb: string;
  /** Needs a command, so only owners can use it as is. */
  usesCommand: boolean;
  /** Its steps, for a flow recipe, are in flow. */
  draft: Omit<AutomationDraft, 'flow'>;
  /** A flow recipe's steps (D116). */
  flow?: FlowStep[];
}

/** Ready-made automations: most runs cost nothing, the AI steps in when it is needed. */
export const RECIPES: Recipe[] = [
  // Flows (D116): several steps, an AI reviewer, and a person where it matters.
  {
    id: 'issue-to-review',
    icon: Workflow,
    tint: 'from-blue-500/25 to-indigo-400/15 text-blue-600 dark:text-blue-300',
    blurb:
      'A new issue in your tracker is built, checked by an AI reviewer, and opened as a pull request.',
    usesCommand: false,
    draft: {
      name: 'Issue to review',
      schedule: null,
      check: null,
      action: { kind: 'none' },
      notify: 'always',
      event: { kind: 'service_item', serviceId: '', tool: '', args: {} },
    },
    flow: [
      {
        id: 's1',
        kind: 'agent',
        mode: 'job',
        role: 'backend',
        agentId: null,
        ai: null,
        title: '{{trigger.item.key}}',
        prompt:
          'Build what this issue asks for, with tests. Keep the change focused.\n\n{{trigger.details}}',
        planApproval: 'person',
      },
      {
        id: 's2',
        kind: 'review',
        target: null,
        role: 'qa',
        agentId: null,
        ai: null,
        criteria:
          'It does what the issue asks, the tests pass, and nothing unrelated changed.\n\n{{trigger.details}}',
        maxRounds: 2,
      },
      {
        id: 's3',
        kind: 'if',
        when: { step: 's2', is: 'failure', contains: null },
        then: [
          {
            id: 's4',
            kind: 'approval',
            message:
              'The AI reviewer is not satisfied with {{trigger.item.key}}: {{steps.s2.summary}}\n\nOpen the pull request anyway?',
            timeoutHours: 24,
          },
        ],
        else: [],
      },
      { id: 's5', kind: 'ship', target: 's1', how: 'pull_request' },
      {
        id: 's6',
        kind: 'notify',
        title: '{{trigger.item.key}} is ready for your review',
        body: '{{steps.s5.summary}}',
      },
    ],
  },
  {
    id: 'nightly-fix-reviewed',
    icon: Workflow,
    tint: 'from-emerald-500/25 to-cyan-400/15 text-emerald-600 dark:text-emerald-300',
    blurb: 'Tests every night; if they fail an agent fixes them and an AI reviewer checks the fix.',
    usesCommand: true,
    draft: {
      name: 'Nightly tests, fixed and reviewed',
      schedule: { frequency: 'daily', time: '02:00', weekday: 1 },
      check: null,
      action: { kind: 'none' },
      notify: 'problems',
      event: null,
    },
    flow: [
      { id: 's1', kind: 'check', command: 'npm ci && npm test', timeoutMinutes: 15 },
      {
        id: 's2',
        kind: 'if',
        when: { step: 's1', is: 'failure', contains: null },
        then: [
          {
            id: 's3',
            kind: 'agent',
            mode: 'job',
            role: 'backend',
            agentId: null,
            ai: null,
            title: 'Fix the failing tests',
            prompt:
              'The nightly tests failed. Fix the cause (not the tests, unless they are wrong).\n\nWhat they printed:\n{{steps.s1.summary}}',
            planApproval: 'person',
          },
          {
            id: 's4',
            kind: 'review',
            target: null,
            role: 'qa',
            agentId: null,
            ai: null,
            criteria: 'The tests pass again and the fix addresses the cause, not the symptom.',
            maxRounds: 2,
          },
          { id: 's5', kind: 'notify', title: 'The nightly fix is ready for your review', body: '' },
        ],
        else: [],
      },
    ],
  },
  {
    id: 'nightly-tests',
    icon: FlaskConical,
    tint: 'from-emerald-500/25 to-teal-400/15 text-emerald-600 dark:text-emerald-300',
    blurb: 'Runs your tests every night. Only when they fail does an agent fix them.',
    usesCommand: true,
    draft: {
      name: 'Nightly tests',
      schedule: { frequency: 'daily', time: '02:00', weekday: 1 },
      check: { command: 'npm ci && npm test', timeoutMinutes: 15 },
      action: {
        kind: 'task',
        role: 'backend',
        agentId: null,
        title: 'Fix the failing tests',
        prompt:
          'The nightly tests failed. Find out why from the output below, fix the cause (not the tests, unless they are wrong), and run them again.',
        saveTo: null,
        postTo: null,
      },
      notify: 'problems',
      event: null,
    },
  },
  {
    id: 'morning-brief',
    icon: Sunrise,
    tint: 'from-amber-500/25 to-orange-400/15 text-amber-600 dark:text-amber-300',
    blurb: 'A short summary of what changed, waiting in your Inbox each workday.',
    usesCommand: false,
    draft: {
      name: 'Morning brief',
      schedule: { frequency: 'weekdays', time: '09:00', weekday: 1 },
      check: null,
      action: {
        kind: 'ask',
        role: 'manager',
        agentId: null,
        prompt:
          'Give me a short morning brief for this project: what changed since yesterday (from the git history), anything that looks risky or unfinished, and the two or three things worth looking at next. Keep it under 200 words.',
      },
      notify: 'always',
      event: null,
    },
  },
  {
    id: 'package-updates',
    icon: PackageCheck,
    tint: 'from-sky-500/25 to-blue-400/15 text-sky-600 dark:text-sky-300',
    blurb: 'Safe package updates each week, tested and ready for your review.',
    usesCommand: false,
    draft: {
      name: 'Weekly package updates',
      schedule: { frequency: 'weekly', time: '10:00', weekday: 1 },
      check: null,
      action: {
        kind: 'task',
        role: 'backend',
        agentId: null,
        title: 'Update packages',
        prompt:
          'Update outdated dependencies to their latest patch and minor versions (no major upgrades), using the project’s package manager. Run the tests. List what changed, and anything a person should look at.',
        saveTo: null,
        postTo: null,
      },
      notify: 'always',
      event: null,
    },
  },
  {
    id: 'security-review',
    icon: ShieldCheck,
    tint: 'from-rose-500/25 to-red-400/15 text-rose-600 dark:text-rose-300',
    blurb: 'Every Friday, a read-only look at the week’s changes for security issues.',
    usesCommand: false,
    draft: {
      name: 'Weekly security review',
      schedule: { frequency: 'weekly', time: '15:00', weekday: 5 },
      check: null,
      action: {
        kind: 'ask',
        role: 'manager',
        agentId: null,
        prompt:
          'Review the code changed in the last 7 days (use the git history) for security issues: leaked secrets, injection, missing permission checks, unsafe input handling. List each finding with the file, why it matters and how to fix it. Say plainly if you found nothing.',
      },
      notify: 'always',
      event: null,
    },
  },
  {
    id: 'docs-in-sync',
    icon: BookOpenText,
    tint: 'from-violet-500/25 to-fuchsia-400/15 text-violet-600 dark:text-violet-300',
    blurb: 'Keeps the README and docs in step with the week’s code changes.',
    usesCommand: false,
    draft: {
      name: 'Docs in sync',
      schedule: { frequency: 'weekly', time: '16:00', weekday: 4 },
      check: null,
      action: {
        kind: 'task',
        role: 'frontend',
        agentId: null,
        title: 'Bring the docs up to date',
        prompt:
          'Compare the README and docs with the code changed in the last 7 days. Update anything out of date (commands, options, examples). Change docs only. If nothing needs changing, say so and make no changes.',
        saveTo: null,
        postTo: null,
      },
      notify: 'problems',
      event: null,
    },
  },
  // Work that isn't code (D114): reports, issue tracking, notes.
  {
    id: 'weekly-status',
    icon: ClipboardList,
    tint: 'from-indigo-500/25 to-blue-400/15 text-indigo-600 dark:text-indigo-300',
    blurb:
      'A weekly status report from the project and your tracker, posted where your team reads.',
    usesCommand: false,
    draft: {
      name: 'Weekly status report',
      schedule: { frequency: 'weekly', time: '16:00', weekday: 5 },
      check: null,
      action: {
        kind: 'task',
        role: 'architect',
        agentId: null,
        title: 'Weekly status report',
        prompt:
          'Write this week’s status report: what was finished, what is in progress, what is blocked and what comes next. Use the git history and, if connected, the team’s issue tracker. Keep it short and clear for people who don’t read code. Change no code.',
        saveTo: null,
        postTo: null,
      },
      notify: 'always',
      event: null,
    },
  },
  {
    id: 'triage-issues',
    icon: Tags,
    tint: 'from-cyan-500/25 to-teal-400/15 text-cyan-600 dark:text-cyan-300',
    blurb: 'New issues get a label, a priority and a suggested owner every morning.',
    usesCommand: false,
    draft: {
      name: 'Triage new issues',
      schedule: { frequency: 'weekdays', time: '09:30', weekday: 1 },
      check: null,
      action: {
        kind: 'task',
        role: 'qa',
        agentId: null,
        title: 'Triage new issues',
        prompt:
          'In the team’s issue tracker, go through the issues opened since the last run that have no label or priority. For each: add a fitting label and priority, suggest who should take it in a short comment, and point out duplicates. Don’t close or delete anything, and change no code.',
        saveTo: null,
        postTo: null,
      },
      notify: 'problems',
      event: null,
    },
  },
  {
    id: 'release-notes',
    icon: ScrollText,
    tint: 'from-pink-500/25 to-rose-400/15 text-pink-600 dark:text-pink-300',
    blurb: 'Release notes drafted from the week’s changes, saved for your review.',
    usesCommand: false,
    draft: {
      name: 'Release notes draft',
      schedule: { frequency: 'weekly', time: '17:00', weekday: 5 },
      check: null,
      action: {
        kind: 'task',
        role: 'architect',
        agentId: null,
        title: 'Draft release notes',
        prompt:
          'Draft release notes for the changes merged in the last 7 days: new features, improvements and fixes, in plain language for users. Leave out internal changes. Change no code.',
        saveTo: 'docs/release-notes/{date}.md',
        postTo: null,
      },
      notify: 'always',
      event: null,
    },
  },
  {
    id: 'stale-tasks',
    icon: Archive,
    tint: 'from-slate-500/25 to-zinc-400/15 text-slate-600 dark:text-slate-300',
    blurb: 'Tasks idle for a month get a friendly nudge in your tracker, every Monday.',
    usesCommand: false,
    draft: {
      name: 'Nudge stale tasks',
      schedule: { frequency: 'weekly', time: '09:00', weekday: 1 },
      check: null,
      action: {
        kind: 'task',
        role: 'qa',
        agentId: null,
        title: 'Nudge stale tasks',
        prompt:
          'In the team’s task tracker, find open tasks with no activity for 30 days or more. Comment on each, asking its owner for an update, and mention the ones that look done or no longer needed. Don’t close or delete anything, and change no code.',
        saveTo: null,
        postTo: null,
      },
      notify: 'problems',
      event: null,
    },
  },
  // Started by something that happens (D115).
  {
    id: 'review-commits',
    icon: GitCommitHorizontal,
    tint: 'from-orange-500/25 to-amber-400/15 text-orange-600 dark:text-orange-300',
    blurb: 'Every new commit on main gets a quick read-only review for bugs and risks.',
    usesCommand: false,
    draft: {
      name: 'Review new commits',
      schedule: null,
      check: null,
      action: {
        kind: 'ask',
        role: 'qa',
        agentId: null,
        prompt:
          'Review the new commits listed below (read the changes with git). Point out likely bugs, security risks and missing tests, each with the file and a suggested fix. Say plainly if everything looks fine.',
      },
      notify: 'problems',
      event: { kind: 'push' },
    },
  },
  {
    id: 'explain-failures',
    icon: LifeBuoy,
    tint: 'from-red-500/25 to-orange-400/15 text-red-600 dark:text-red-300',
    blurb: 'When a task fails, get a plain explanation of why and what to do next.',
    usesCommand: false,
    draft: {
      name: 'Explain failed tasks',
      schedule: null,
      check: null,
      action: {
        kind: 'ask',
        role: 'architect',
        agentId: null,
        prompt:
          'A task just failed (details below). Explain in plain words why it most likely failed and what to change (in the task, the code or the setup) so it succeeds next time.',
      },
      notify: 'always',
      event: { kind: 'task_finished', outcome: 'failed' },
    },
  },
];
