import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Check, FileText, Laptop, MonitorDot, Server, Smartphone } from 'lucide-react';
import type { AgentRole, EngineId } from '@worklyn/shared';
import type { AgentMood } from '@/components/agent-avatar';
import { AiLogo } from '@/components/ai/ai-logo';
import { cn } from '@/lib/utils';

/*
 * The guide's scenes (D235), drawn in a 640×400 frame: small pieces of the real product that
 * come in one after another. The five agents are not part of a scene: they stay on the stage
 * and walk to their place in the next one (see CAST), which ties the scenes together.
 */

export const STAGE = { width: 640, height: 400 };
const EASE = [0.22, 1, 0.36, 1] as const;

/** Comes in softly, `t` seconds into its scene. */
function In({
  t,
  className,
  children,
  x = 0,
}: {
  t: number;
  className?: string;
  children?: ReactNode;
  x?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: x ? 0 : 14, x }}
      animate={{ opacity: 1, y: 0, x: 0 }}
      transition={{ duration: 0.7, delay: t, ease: EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

const card = 'absolute rounded-xl border bg-card shadow-lg shadow-black/10';

/** A button that someone presses, `t` seconds into its scene. */
function Pressed({ t, children, className }: { t: number; children: string; className?: string }) {
  return (
    <motion.span
      animate={{ scale: [1, 0.92, 1] }}
      transition={{ duration: 0.35, delay: t }}
      className={cn(
        'relative inline-flex h-7 items-center overflow-hidden rounded-md bg-foreground px-3 text-xs font-medium text-background',
        className,
      )}
    >
      {children}
      <motion.span
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.25, delay: t + 0.2 }}
        className="absolute inset-0 flex items-center justify-center bg-success text-black"
      >
        <Check className="size-4" strokeWidth={3} />
      </motion.span>
    </motion.span>
  );
}

const TEAM: { x: number; name: string; does: string }[] = [
  { x: 84, name: 'Manager', does: 'makes the plan' },
  { x: 202, name: 'Architect', does: 'designs it' },
  { x: 320, name: 'Backend', does: 'builds the server' },
  { x: 438, name: 'Frontend', does: 'builds the screens' },
  { x: 556, name: 'QA', does: 'tests and reviews' },
];

function Team() {
  return TEAM.map((a, i) => (
    <div key={a.name} style={{ left: a.x - 58 }} className="absolute top-[236px] w-29 text-center">
      <In t={0.5 + i * 0.12}>
        <div className="text-sm font-semibold">{a.name}</div>
        <div className="text-xs text-muted-foreground">{a.does}</div>
      </In>
    </div>
  ));
}

const STEPS = ['Check codes on the server', 'Add the field at checkout', 'Test it end to end'];

function Plan() {
  return (
    <>
      <In
        t={0.2}
        className="absolute top-6 right-4 rounded-2xl rounded-br-sm bg-foreground px-4 py-2.5 text-sm text-background"
      >
        Add promo codes to the checkout
      </In>
      <In t={0.9} className={cn(card, 'top-[92px] left-[176px] w-[420px] p-5')}>
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FileText className="size-4 text-ember" />
          The plan
        </div>
        <ul className="mt-3 flex flex-col gap-2.5">
          {STEPS.map((s, i) => (
            <li key={s}>
              <In t={1.4 + i * 0.35} className="flex items-center gap-3 text-sm">
                <span className="flex size-5 items-center justify-center rounded-full bg-foreground/8 text-[11px] font-medium">
                  {i + 1}
                </span>
                {s}
              </In>
            </li>
          ))}
        </ul>
        <In t={2.7} className="mt-5 flex items-center justify-between border-t pt-4">
          <span className="text-xs text-muted-foreground">Nothing starts before you say yes</span>
          <Pressed t={3.9}>Approve</Pressed>
        </In>
      </In>
    </>
  );
}

const WORK: { task: string; on: string; Icon: typeof Laptop; to: number }[] = [
  { task: 'Check codes on the server', on: 'Your PC', Icon: MonitorDot, to: 0.92 },
  { task: 'Add the field at checkout', on: 'A laptop', Icon: Laptop, to: 0.78 },
  { task: 'Test it end to end', on: 'An office server', Icon: Server, to: 0.6 },
];

const ROWS = ['top-[22px]', 'top-[134px]', 'top-[246px]'];

function Build() {
  return WORK.map((w, i) => (
    <In
      key={w.task}
      t={0.4 + i * 0.18}
      x={24}
      className={cn(card, 'left-[132px] w-[460px] px-5 py-4', ROWS[i])}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{w.task}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <w.Icon className="size-3.5" />
          {w.on}
        </span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/8">
        <motion.div
          className="h-full origin-left rounded-full bg-running"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: w.to }}
          transition={{ duration: 4.2, delay: 0.9 + i * 0.2, ease: [0.3, 0.1, 0.3, 1] }}
        />
      </div>
    </In>
  ));
}

const DIFF: { add?: boolean; code: string }[] = [
  { code: 'const total = sum(items);' },
  { add: true, code: 'const promo = findPromo(code);' },
  { add: true, code: 'if (promo) total -= promo.off(total);' },
  { code: 'return total;' },
];

function Review() {
  return (
    <In t={0.2} className={cn(card, 'top-[52px] left-[60px] w-[440px] overflow-hidden')}>
      <div className="flex items-center justify-between border-b px-4 py-2.5 text-xs">
        <span className="font-mono text-muted-foreground">src/checkout.js</span>
        <span className="font-mono text-success">+2</span>
      </div>
      <div className="py-2 font-mono text-[12.5px] leading-7">
        {DIFF.map((l, i) => (
          <motion.div
            key={l.code}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.7 + i * 0.25 }}
            className={cn('flex gap-3 px-4', l.add && 'bg-success/12')}
          >
            <span className={cn('w-2', l.add ? 'text-success' : 'text-transparent')}>+</span>
            {l.code}
          </motion.div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t px-4 py-3">
        <In t={2} className="flex items-center gap-2 text-xs text-muted-foreground">
          <Check className="size-3.5 text-success" />
          Tests pass
        </In>
        <In t={2.4} className="flex items-center gap-2">
          <span className="inline-flex h-7 items-center rounded-md border px-3 text-xs font-medium">
            Request changes
          </span>
          <Pressed t={3.8}>Accept</Pressed>
        </In>
      </div>
    </In>
  );
}

const AIS: [EngineId, string][] = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['gemini', 'Gemini CLI'],
  ['copilot', 'GitHub Copilot'],
  ['antigravity', 'Antigravity'],
  ['opencode', 'OpenCode'],
];
const TOOLS = ['github', 'gitlab', 'atlassian', 'linear', 'notion', 'sentry', 'figma', 'supabase'];

function Tools() {
  return (
    <div className="absolute inset-x-6 top-4">
      <div className="grid grid-cols-3 gap-3">
        {AIS.map(([id, name], i) => (
          <In
            key={id}
            t={0.2 + i * 0.09}
            className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3.5 text-sm font-medium"
          >
            <AiLogo engine={id} className="size-5" />
            {name}
          </In>
        ))}
      </div>
      <div className="mt-6 flex justify-between">
        {TOOLS.map((id, i) => (
          <In
            key={id}
            t={1.1 + i * 0.07}
            className="flex size-13 items-center justify-center rounded-xl border bg-white"
          >
            <img src={`/integrations/${id}.svg`} alt="" className="size-6 object-contain" />
          </In>
        ))}
      </div>
    </div>
  );
}

const STAGES = ['Asked', 'Building', 'Done'];

function Together() {
  return (
    <>
      <In t={0.2} className={cn(card, 'top-[40px] left-[24px] w-[340px] p-5')}>
        <div className="text-xs text-muted-foreground">A client asks</div>
        <div className="mt-1 text-[15px] font-semibold">“Can we have a tea menu?”</div>
        <div className="mt-5 flex gap-2">
          {STAGES.map((s, i) => (
            <div key={s} className="flex-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-foreground/8">
                <motion.div
                  className="h-full origin-left rounded-full bg-success"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.8, delay: 1 + i * 0.9, ease: EASE }}
                />
              </div>
              <div className="mt-2 text-xs text-muted-foreground">{s}</div>
            </div>
          ))}
        </div>
      </In>
      <In
        t={0.8}
        className="absolute top-[14px] left-[424px] h-[300px] w-[168px] rounded-[28px] border-4 border-foreground/15 bg-card p-3"
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-foreground/15" />
        <In t={1.8} className="mt-7 rounded-xl border bg-background p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Smartphone className="size-3" />
            Telegram
          </div>
          <div className="mt-1.5 text-xs leading-snug font-medium">
            The tea menu is ready to review
          </div>
          <Pressed t={3.4} className="mt-3 w-full justify-center">
            Accept
          </Pressed>
        </In>
      </In>
    </>
  );
}

/** Where an agent stands: the middle of its body, how big, and what it is doing. */
export interface Spot {
  x: number;
  y: number;
  size: number;
  mood: AgentMood;
}
const spot = (x: number, y: number, size: number, mood: AgentMood = 'idle'): Spot => ({
  x,
  y,
  size,
  mood,
});
const row = (y: number, size: number, mood: AgentMood = 'idle') =>
  [200, 260, 320, 380, 440].map((x) => spot(x, y, size, mood)) as Cast;
type Cast = [Spot, Spot, Spot, Spot, Spot];
export const CAST_ROLES: AgentRole[] = ['manager', 'architect', 'backend', 'frontend', 'qa'];

export const SCENES: {
  title: string;
  text: string;
  Art: () => ReactNode;
  /** In the order of CAST_ROLES. */
  cast: Cast;
}[] = [
  {
    title: 'Meet your AI team',
    text: 'Not one chat, but a team. Each agent has its own job, and they work together on your project.',
    Art: Team,
    cast: TEAM.map((a) => spot(a.x, 176, 92)) as Cast,
  },
  {
    title: 'Say what you want',
    text: 'The Manager turns your words into a clear plan. You approve it before any work starts.',
    Art: Plan,
    cast: [
      spot(92, 190, 104, 'thinking'),
      spot(44, 330, 44),
      spot(84, 344, 44),
      spot(124, 330, 44),
      spot(164, 344, 44),
    ],
  },
  {
    title: 'They build it side by side',
    text: 'Several tasks at once, on your own computers. Watch every step live, or go and do something else.',
    Art: Build,
    cast: [
      spot(296, 366, 44),
      spot(348, 366, 44),
      spot(72, 60, 76, 'editing'),
      spot(72, 172, 76, 'editing'),
      spot(72, 284, 76, 'running'),
    ],
  },
  {
    title: 'You decide what goes in',
    text: 'See exactly what changed and try it. Accept it, or say what to fix. Nothing ships without your yes.',
    Art: Review,
    cast: [
      spot(196, 356, 44),
      spot(248, 356, 44),
      spot(300, 356, 44, 'done'),
      spot(352, 356, 44, 'done'),
      spot(560, 176, 112, 'waiting_review'),
    ],
  },
  {
    title: 'Use the AI and tools you have',
    text: 'Sign in with your own AI accounts, and mix them. Connect GitHub, Jira, Notion and many more.',
    Art: Tools,
    cast: row(318, 64),
  },
  {
    title: 'Good for the whole team',
    text: 'Clients and colleagues ask in plain words and follow the work. You can approve from your phone.',
    Art: Together,
    cast: [
      spot(64, 288, 56, 'done'),
      spot(128, 288, 56, 'done'),
      spot(192, 288, 56, 'done'),
      spot(256, 288, 56, 'done'),
      spot(320, 288, 56, 'done'),
    ],
  },
];
