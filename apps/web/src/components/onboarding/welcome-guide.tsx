import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import { useNavigate } from 'react-router';
import { AgentAvatar } from '@/components/agent-avatar';
import { Logo, LogoMark } from '@/components/layout/logo';
import { Button } from '@/components/ui/button';
import { useIsOwner, useMe } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { finishWelcome, welcomePending } from '@/lib/welcome';
import { CAST_ROLES, SCENES, STAGE } from './guide-scenes';

/*
 * The welcome guide (D235, after the film of D191 and D192): what Worklyn is good for, in six
 * short scenes over the whole window. On a new Worklyn it comes first, before anyone makes an
 * account; people who join a workspace see it right after. It plays by itself, and can be
 * paused, stepped through or skipped.
 */

const SCENE_MS = 6500;
const TITLE_MS = 3000;
/** -1 is the opening title; 0 and up are the scenes. */
const FIRST = -1;
const EASE = [0.22, 1, 0.36, 1] as const;

/** Each scene has its light in another place, so the whole window moves on with it. */
const LIGHT = ['50% 40%', '66% 30%', '24% 50%', '60% 46%', '78% 38%', '50% 30%', '70% 56%'];

/** The scene and the agents, drawn in one frame that grows and shrinks with the window. */
function Stage({ step }: { step: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () =>
      setScale(Math.min(el.clientWidth / STAGE.width, el.clientHeight / STAGE.height, 1.5));
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const { Art, cast } = SCENES[step]!;
  return (
    <div ref={box} aria-hidden className="relative size-full min-h-0">
      <div
        className="absolute top-1/2 left-1/2"
        style={{ ...STAGE, transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        <AnimatePresence initial={false}>
          <motion.div
            key={step}
            className="absolute inset-0"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.3 }}
          >
            <Art />
          </motion.div>
        </AnimatePresence>
        {CAST_ROLES.map((role, i) => {
          const at = cast[i]!;
          return (
            <motion.div
              key={role}
              className="absolute top-0 left-0"
              initial={{ x: at.x - 50, y: at.y - 20, scale: at.size / 100, opacity: 0 }}
              animate={{ x: at.x - 50, y: at.y - 50, scale: at.size / 100, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 90, damping: 17, delay: i * 0.05 }}
            >
              <AgentAvatar role={role} size={100} state={at.mood} badge={false} />
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

function Opening({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <LogoMark size={150} />
      <motion.h1
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.55, duration: 0.8, ease: EASE }}
        className="text-4xl font-semibold tracking-tight md:text-6xl"
      >
        {title}
      </motion.h1>
      <motion.p
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8, duration: 0.8, ease: EASE }}
        className="mt-4 max-w-lg text-base text-balance text-muted-foreground md:text-xl"
      >
        {text}
      </motion.p>
    </div>
  );
}

function Guide({
  title,
  text,
  onClose,
  end,
}: {
  title: string;
  text: string;
  onClose: () => void;
  /** What to press after the last scene. */
  end: React.ReactNode;
}) {
  const still = useReducedMotion() ?? false;
  const [step, setStep] = useState(FIRST);
  const [playing, setPlaying] = useState(!still);
  const last = step === SCENES.length - 1;
  const scene = step >= 0 ? SCENES[step]! : null;
  const go = (to: number) => setStep(Math.max(FIRST, Math.min(SCENES.length - 1, to)));

  // The scenes move on when their bar is full, so pausing holds both at the same point.
  useEffect(() => {
    if (step !== FIRST || !playing) return;
    const id = window.setTimeout(() => setStep(0), TITLE_MS);
    return () => window.clearTimeout(id);
  }, [step, playing]);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Worklyn"
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.4 }}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background outline-none"
      ref={(el) => {
        if (el && !el.contains(document.activeElement)) el.focus();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        if (e.key === 'ArrowRight') go(step + 1);
        if (e.key === 'ArrowLeft') go(step - 1);
        if (e.key === ' ' && e.target === e.currentTarget) {
          e.preventDefault();
          setPlaying((p) => !p);
        }
      }}
    >
      <motion.div
        aria-hidden
        className="pointer-events-none absolute size-[110vmax] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--ember)_9%,transparent),transparent)]"
        initial={false}
        animate={{
          left: LIGHT[step + 1]!.split(' ')[0],
          top: LIGHT[step + 1]!.split(' ')[1],
        }}
        transition={{ duration: still ? 0 : 1.6, ease: EASE }}
      />
      {/* The desktop app keeps this free for the window's own buttons (desktop.css). */}
      <div className="guide-top" />
      <header className="relative flex items-center justify-between px-6 pt-4 md:px-10">
        <span className={cn('transition-opacity duration-500', !scene && 'opacity-0')}>
          <Logo animate={false} />
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          Skip
        </button>
      </header>

      <main className="relative flex min-h-0 flex-1 items-center justify-center px-6 md:px-10">
        <AnimatePresence mode="wait">
          {scene ? (
            <motion.div
              key="scenes"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4 }}
              className="mx-auto flex size-full max-w-7xl flex-col gap-4 py-4 lg:flex-row-reverse lg:items-center lg:gap-14"
            >
              <div className="min-h-0 flex-1 self-stretch lg:flex-[1.5]">
                <Stage step={step} />
              </div>
              <div className="min-h-40 shrink-0 text-center lg:min-h-0 lg:flex-1 lg:text-left">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={step}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8, transition: { duration: 0.2 } }}
                    transition={{ duration: 0.6, ease: EASE }}
                  >
                    <h2 className="text-3xl font-semibold tracking-tight text-balance lg:text-5xl lg:leading-[1.08]">
                      {scene.title}
                    </h2>
                    <p className="mx-auto mt-3 max-w-md text-base text-pretty text-muted-foreground lg:mx-0 lg:mt-5 lg:text-lg">
                      {scene.text}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.div>
          ) : (
            <motion.div key="opening" exit={{ opacity: 0, y: -16 }} transition={{ duration: 0.35 }}>
              <Opening title={title} text={text} />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <footer className="relative flex flex-wrap items-center justify-between gap-3 px-6 pt-2 pb-6 md:px-10 md:pb-8">
        <div className="flex items-center gap-1.5">
          {SCENES.map((s, i) => (
            <button
              key={s.title}
              type="button"
              aria-label={`${i + 1}: ${s.title}`}
              aria-current={i === step}
              onClick={() => go(i)}
              className="group py-3 outline-none"
            >
              <span
                className={cn(
                  'block h-1.5 overflow-hidden rounded-full transition-all duration-500 group-focus-visible:ring-2 group-focus-visible:ring-ring/60',
                  i === step ? 'w-10' : 'w-1.5 group-hover:bg-foreground/40',
                  i < step ? 'bg-ember' : 'bg-foreground/15',
                )}
              >
                {i === step && (
                  <span
                    className={cn('block h-full bg-ember', !last && !still && 'guide-bar')}
                    style={{
                      animationDuration: `${SCENE_MS}ms`,
                      animationPlayState: playing ? 'running' : 'paused',
                    }}
                    onAnimationEnd={() => go(step + 1)}
                  />
                )}
              </span>
            </button>
          ))}
          {!still && !last && (
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? 'Pause' : 'Play'}
              className="ml-2 rounded-md p-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
          )}
        </div>
        <div className="ml-auto flex gap-2">
          {step > FIRST && (
            <Button variant="ghost" onClick={() => go(step - 1)}>
              <ArrowLeft className="size-4" />
              Back
            </Button>
          )}
          {last ? (
            end
          ) : (
            <Button variant="outline" onClick={() => go(step + 1)}>
              Next
              <ArrowRight className="size-4" />
            </Button>
          )}
        </div>
      </footer>
    </motion.div>
  );
}

/** On a new Worklyn, before its first account. */
export function FirstGuide({ onDone }: { onDone: () => void }) {
  const done = () => {
    finishWelcome();
    onDone();
  };
  return (
    <Guide
      title="Welcome to Worklyn"
      text="Your own team of AI agents that builds software with you."
      onClose={done}
      end={
        <Button autoFocus onClick={done}>
          Create your workspace
          <ArrowRight className="size-4" />
        </Button>
      }
    />
  );
}

/** For someone who just joined a workspace. */
export function JoinedGuide() {
  const [open, setOpen] = useState(welcomePending);
  const navigate = useNavigate();
  const owner = useIsOwner();
  const me = useMe().data;
  if (!open) return null;
  const close = (then?: string) => {
    finishWelcome();
    setOpen(false);
    if (then) void navigate(then);
  };
  const name = me?.user.name.split(' ')[0];
  return (
    <Guide
      title={name ? `Welcome, ${name}` : 'Welcome to Worklyn'}
      text={`${me?.organization.name ?? 'Your team'} works with a team of AI agents.`}
      onClose={() => close()}
      end={
        <>
          <Button
            variant={owner ? 'outline' : 'default'}
            autoFocus={!owner}
            onClick={() => close()}
          >
            Look around
          </Button>
          {owner && (
            <Button autoFocus onClick={() => close('/projects?new=1')}>
              Add your first project
              <ArrowRight className="size-4" />
            </Button>
          )}
        </>
      }
    />
  );
}
