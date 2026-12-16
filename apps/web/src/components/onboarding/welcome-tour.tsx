import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ClipboardCheck,
  MessageSquare,
  Rocket,
  Route,
  type LucideIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useIsOwner } from '@/lib/queries';
import { finishWelcome, welcomePending } from '@/lib/welcome';
import { cn } from '@/lib/utils';

/*
 * The first look around (D190): right after someone creates a workspace or joins one, five
 * short steps say how Worklyn works, one at a time, each sliding in after the last. It shows
 * once per browser, and ends at adding a first project.
 */

interface Step {
  icon: LucideIcon;
  title: string;
  text: string;
}

const STEPS: Step[] = [
  {
    icon: MessageSquare,
    title: 'Start with a chat',
    text: 'Ask about a project, or say what you want built. The AI asks what it needs, with options to click.',
  },
  {
    icon: Route,
    title: 'Agree on a plan',
    text: 'A goal gets a plan from the Manager. Nothing starts until you approve it.',
  },
  {
    icon: Bot,
    title: 'Agents build it',
    text: 'Specialist agents work on your own machines, each task on its own git branch. Watch them live.',
  },
  {
    icon: ClipboardCheck,
    title: 'You review',
    text: 'Read the result, try it, then accept or send it back with what to change.',
  },
  {
    icon: Rocket,
    title: 'Ship when you say so',
    text: 'Accepted work comes together on the goal’s branch. Nothing reaches your main branch without you.',
  },
];

export function WelcomeTour() {
  const [open, setOpen] = useState(welcomePending);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const still = useReducedMotion() ?? false;
  const navigate = useNavigate();
  const owner = useIsOwner();
  if (!open) return null;

  const close = (then?: string) => {
    finishWelcome();
    setOpen(false);
    if (then) void navigate(then);
  };
  const go = (to: number) => {
    setDir(to > step ? 1 : -1);
    setStep(to);
  };
  const last = step === STEPS.length - 1;
  const s = STEPS[step]!;
  const Icon = s.icon;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      className="fixed inset-0 z-50 grid place-items-center bg-background/80 p-4 backdrop-blur-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (e.key === 'ArrowRight' && !last) go(step + 1);
        if (e.key === 'ArrowLeft' && step > 0) go(step - 1);
      }}
    >
      <motion.div
        initial={still ? false : { opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-md overflow-hidden rounded-2xl border bg-card"
      >
        <div className="flex items-center justify-between px-6 pt-5">
          <span className="text-xs text-muted-foreground">
            Welcome to Worklyn · {step + 1} of {STEPS.length}
          </span>
          <button
            type="button"
            onClick={() => close()}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Skip
          </button>
        </div>
        {/* Progress: each step fills as you reach it. */}
        <div className="mt-3 flex gap-1.5 px-6">
          {STEPS.map((_, i) => (
            <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10">
              <motion.span
                className="block h-full rounded-full bg-ember"
                initial={false}
                animate={{ width: i <= step ? '100%' : '0%' }}
                transition={{ duration: still ? 0 : 0.45, ease: 'easeOut' }}
              />
            </span>
          ))}
        </div>

        <div className="relative h-56 px-6">
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.div
              key={step}
              custom={dir}
              initial={still ? false : { opacity: 0, x: dir * 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, x: dir * -28 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-x-6 top-8 flex flex-col gap-4"
            >
              <motion.span
                initial={still ? false : { scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{
                  delay: still ? 0 : 0.12,
                  type: 'spring',
                  stiffness: 320,
                  damping: 18,
                }}
                className="grid size-12 place-items-center rounded-xl border bg-background"
              >
                <Icon className="h-5 w-5 text-ember" strokeWidth={1.75} />
              </motion.span>
              <h2 id="welcome-title" className="text-xl font-semibold tracking-tight">
                {s.title}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{s.text}</p>
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center justify-between border-t px-6 py-4">
          <Button
            variant="ghost"
            size="sm"
            className={cn(step === 0 && 'invisible')}
            onClick={() => go(step - 1)}
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
          {last ? (
            <Button
              size="sm"
              autoFocus
              onClick={() => close(owner ? '/projects?new=1' : undefined)}
            >
              {owner ? 'Add your first project' : 'Start exploring'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button size="sm" autoFocus onClick={() => go(step + 1)}>
              Next
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
