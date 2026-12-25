import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Logo } from '@/components/layout/logo';
import { Button } from '@/components/ui/button';
import { useIsOwner, useMe } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { finishWelcome, welcomePending } from '@/lib/welcome';
import { SCENES } from './film-scenes';

/*
 * The welcome film (D191, D192): right after someone creates or joins a workspace, the whole
 * screen becomes a short film. An opening title (the Worklyn mark lands, "Welcome, name"), then
 * Worklyn's flow drawn scene by scene in line art: Chat, Plan, Agents, Review, Ship. It plays
 * on by itself and can be paused, stepped through or skipped. Shown once per browser; it ends
 * at adding a first project, or looking around first.
 */

/** How long each scene plays before the next; the opening title is shorter. */
const SCENE_MS = 5600;
const TITLE_MS = 3400;
/** -1 is the opening title; 0–4 are the scenes. */
const FIRST = -1;

const TILES = [0, 1, 2, 3, 4];

function Opening({ name, workspace }: { name: string; workspace: string }) {
  return (
    <div className="flex flex-col items-center gap-8 text-center">
      <div className="flex h-24 items-center gap-1">
        {TILES.map((i) => (
          <motion.span
            key={i}
            initial={{ opacity: 0, y: -40, rotate: 0 }}
            animate={{ opacity: 1, y: i % 2 ? 18 : -18, rotate: 45 }}
            transition={{ delay: 0.2 + i * 0.14, type: 'spring', stiffness: 260, damping: 16 }}
            className={cn('size-9 rounded-[9px]', i === 2 ? 'bg-ember' : 'bg-foreground')}
          />
        ))}
      </div>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.1, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
      >
        <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">
          Welcome{name ? `, ${name}` : ''}.
        </h1>
        <p className="mt-3 text-base text-muted-foreground md:text-lg">
          {workspace ? `${workspace} has an AI team now. ` : ''}Here is how it works, in half a
          minute.
        </p>
      </motion.div>
    </div>
  );
}

/** `top` is what the desktop app keeps above the film: room for the window's own buttons. */
export function WelcomeTour({ top }: { top?: ReactNode }) {
  const [open, setOpen] = useState(welcomePending);
  const [step, setStep] = useState(FIRST);
  const [dir, setDir] = useState(1);
  const [playing, setPlaying] = useState(true);
  const still = useReducedMotion() ?? false;
  const navigate = useNavigate();
  const owner = useIsOwner();
  const me = useMe().data;
  const last = step === SCENES.length - 1;

  // Plays on by itself, like a video, and stops on the last scene.
  useEffect(() => {
    if (!open || !playing || last) return;
    const id = window.setTimeout(
      () => {
        setDir(1);
        setStep((s) => s + 1);
      },
      step === FIRST ? TITLE_MS : SCENE_MS,
    );
    return () => window.clearTimeout(id);
  }, [open, playing, last, step]);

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
  const scene = step >= 0 ? SCENES[step]! : null;
  const firstName = me?.user.name.split(' ')[0] ?? '';

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Worklyn"
      tabIndex={-1}
      initial={still ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5 }}
      className="fixed inset-0 z-50 flex flex-col bg-background outline-none"
      ref={(el) => el?.focus()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (e.key === 'ArrowRight' && !last) go(step + 1);
        if (e.key === 'ArrowLeft' && step > FIRST) go(step - 1);
        if (e.key === ' ') {
          e.preventDefault();
          setPlaying((p) => !p);
        }
      }}
    >
      {top}
      {/* Like a story: a bar per scene across the top, the current one filling as it plays. */}
      <div className="flex gap-1.5 px-6 pt-4 md:px-10">
        {SCENES.map((s, i) => (
          <button
            key={s.word}
            type="button"
            aria-label={`Scene ${i + 1}: ${s.title}`}
            onClick={() => go(i)}
            className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10"
          >
            <span
              key={i === step ? `run-${step}` : 'still'}
              className={cn(
                'block h-full rounded-full bg-ember',
                i < step && 'w-full',
                i > step && 'w-0',
                i === step && (last ? 'w-full' : 'film-bar'),
              )}
              style={
                i === step && !last
                  ? {
                      animationDuration: `${SCENE_MS}ms`,
                      animationPlayState: playing ? 'running' : 'paused',
                    }
                  : undefined
              }
            />
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between px-6 pt-4 md:px-10">
        <Logo animate={false} />
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          {!last && (
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? 'Pause' : 'Play'}
              className="hover:text-foreground"
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
          )}
          <button type="button" onClick={() => close()} className="hover:text-foreground">
            Skip
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          {scene ? (
            <motion.div
              key={step}
              initial={still ? false : { opacity: 0, x: dir * 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, x: dir * -40 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className="flex w-full max-w-4xl flex-col items-center"
            >
              <svg viewBox="0 0 480 270" aria-hidden className="aspect-[16/9] max-h-[52vh] w-full">
                <scene.Art />
              </svg>
              <motion.div
                initial={still ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: still ? 0 : 0.3 }}
                className="mt-6 max-w-xl text-center"
              >
                <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">{scene.title}</h2>
                <p className="mt-3 text-base text-muted-foreground md:text-lg">{scene.text}</p>
              </motion.div>
            </motion.div>
          ) : (
            <motion.div
              key="opening"
              exit={still ? { opacity: 0 } : { opacity: 0, y: -20 }}
              transition={{ duration: 0.45 }}
            >
              <Opening name={firstName} workspace={me?.organization.name ?? ''} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* The brand thread: the flow's five words, the ember line reaching the current one. */}
      <div className="mx-auto w-full max-w-3xl px-6">
        <div className="relative flex justify-between">
          <span className="absolute top-[5px] right-[6px] left-[6px] h-px bg-foreground/15" />
          <motion.span
            className="absolute top-[5px] left-[6px] h-px bg-ember"
            initial={false}
            animate={{
              width: `calc(${(Math.max(0, step) / (SCENES.length - 1)) * 100}% - ${step > 0 ? 12 : 0}px)`,
            }}
            transition={{ duration: still ? 0 : 0.8, ease: [0.65, 0, 0.35, 1] }}
          />
          {SCENES.map((s, i) => (
            <button
              key={s.word}
              type="button"
              onClick={() => go(i)}
              className="relative flex flex-col items-center gap-2"
            >
              <span
                className={cn(
                  'size-[11px] rounded-full border-2 transition-colors duration-500',
                  i <= step ? 'border-ember bg-ember' : 'border-foreground/25 bg-background',
                )}
              />
              <span
                className={cn(
                  'text-xs transition-colors duration-500',
                  i === step ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                {s.word}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between px-6 py-6 md:px-10">
        <Button
          variant="ghost"
          className={cn(step === FIRST && 'invisible')}
          onClick={() => go(step - 1)}
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        {last ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => close()}>
              Look around first
            </Button>
            {owner && (
              <Button autoFocus onClick={() => close('/projects?new=1')}>
                Add your first project
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        ) : (
          <Button variant="outline" onClick={() => go(step + 1)}>
            Next
            <ArrowRight className="h-4 w-4" />
          </Button>
        )}
      </div>
    </motion.div>
  );
}
