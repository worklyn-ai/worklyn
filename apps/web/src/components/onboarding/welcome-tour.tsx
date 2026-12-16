import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useIsOwner } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { finishWelcome, welcomePending } from '@/lib/welcome';
import { SCENES } from './film-scenes';

/*
 * The welcome film (D191): right after someone creates or joins a workspace, Worklyn's flow is
 * drawn in front of them, scene by scene, like a short video: Chat, Plan, Agents, Review, Ship.
 * Each scene is line art that draws itself; it plays on by itself, and can be paused, stepped
 * through or skipped. Shown once per browser; it ends at adding a first project.
 */

/** How long each scene plays before the next. */
const SCENE_MS = 5600;

export function WelcomeTour() {
  const [open, setOpen] = useState(welcomePending);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [playing, setPlaying] = useState(true);
  const still = useReducedMotion() ?? false;
  const navigate = useNavigate();
  const owner = useIsOwner();
  const last = step === SCENES.length - 1;

  // Plays on by itself, like a video, and stops on the last scene.
  useEffect(() => {
    if (!open || !playing || last) return;
    const id = window.setTimeout(() => {
      setDir(1);
      setStep((s) => s + 1);
    }, SCENE_MS);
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
  const scene = SCENES[step]!;
  const Art = scene.Art;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      className="fixed inset-0 z-50 grid place-items-center bg-background/85 p-4 backdrop-blur-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (e.key === 'ArrowRight' && !last) go(step + 1);
        if (e.key === 'ArrowLeft' && step > 0) go(step - 1);
        if (e.key === ' ') {
          e.preventDefault();
          setPlaying((p) => !p);
        }
      }}
    >
      <motion.div
        initial={still ? false : { opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-2xl overflow-hidden rounded-2xl border bg-card"
      >
        {/* Like a story: a bar per scene, the current one filling as it plays. */}
        <div className="flex gap-1.5 px-6 pt-5">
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
        <div className="flex items-center justify-between px-6 pt-3 text-xs text-muted-foreground">
          <span>Welcome to Worklyn</span>
          <div className="flex items-center gap-3">
            {!last && (
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? 'Pause' : 'Play'}
                className="hover:text-foreground"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
            )}
            <button type="button" onClick={() => close()} className="hover:text-foreground">
              Skip
            </button>
          </div>
        </div>

        {/* The stage: each scene is drawn anew. */}
        <div className="relative mx-6 mt-3 aspect-[16/9] overflow-hidden rounded-xl border bg-background">
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.svg
              key={step}
              viewBox="0 0 480 270"
              aria-hidden
              initial={still ? false : { opacity: 0, x: dir * 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, x: dir * -30 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 h-full w-full"
            >
              <Art />
            </motion.svg>
          </AnimatePresence>
        </div>

        {/* The brand thread: the flow's five words, the ember line reaching the current one. */}
        <div className="relative mx-6 mt-5 flex justify-between">
          <span className="absolute top-[5px] right-[6px] left-[6px] h-px bg-foreground/15" />
          <motion.span
            className="absolute top-[5px] left-[6px] h-px bg-ember"
            initial={false}
            animate={{ width: `calc(${(step / (SCENES.length - 1)) * 100}% - ${step ? 12 : 0}px)` }}
            transition={{ duration: still ? 0 : 0.8, ease: [0.65, 0, 0.35, 1] }}
          />
          {SCENES.map((s, i) => (
            <button
              key={s.word}
              type="button"
              onClick={() => go(i)}
              className="relative flex flex-col items-center gap-1.5"
            >
              <span
                className={cn(
                  'size-[11px] rounded-full border-2 transition-colors duration-500',
                  i <= step ? 'border-ember bg-ember' : 'border-foreground/25 bg-card',
                )}
              />
              <span
                className={cn(
                  'text-[11px] transition-colors duration-500',
                  i === step ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                {s.word}
              </span>
            </button>
          ))}
        </div>

        <div className="h-20 px-6 pt-4">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={still ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.4, delay: still ? 0 : 0.15 }}
            >
              <h2 id="welcome-title" className="text-lg font-semibold tracking-tight">
                {scene.title}
              </h2>
              <p className="text-sm text-muted-foreground">{scene.text}</p>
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
            <Button size="sm" variant="outline" autoFocus onClick={() => go(step + 1)}>
              Next
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
