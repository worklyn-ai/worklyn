import { paint } from '@worklyn/shared/log';

/*
 * The first start (D190): when Worklyn has no owner yet, after the banner it walks through the
 * first five minutes, one step at a time: each is written out behind a spinner that turns into
 * a check, then the next one follows. Piped output, CI, NO_COLOR and WORKLYN_NO_ANIMATION get
 * the same steps at once.
 */

export interface FirstStep {
  title: string;
  detail: string;
}

export const FIRST_STEPS: FirstStep[] = [
  { title: 'Create your workspace', detail: 'open the Setup link above, once' },
  {
    title: 'Sign in a coding AI',
    detail: 'Claude Code, Codex, Gemini CLI or another one, on this computer',
  },
  { title: 'Add a project', detail: 'any folder, a git URL, or start fresh' },
  { title: 'Give your team a goal', detail: 'the Manager plans it, you approve the plan' },
  { title: 'Review and ship', detail: 'nothing merges or ships without you' },
];

/** In our Docker image (D238) the AI is added with a command, and folders have to be shared. */
export const DOCKER_FIRST_STEPS: FirstStep[] = FIRST_STEPS.map((step) =>
  step.title === 'Sign in a coding AI'
    ? {
        ...step,
        detail: 'docker exec -it worklyn add-ai claude, then docker restart worklyn',
      }
    : step.title === 'Add a project'
      ? { ...step, detail: 'a git URL, or start fresh' }
      : step,
);

/** The steps for how this Worklyn runs: a server without agents has its AIs on other machines. */
export const firstSteps = (docker: boolean, runsAgents: boolean): FirstStep[] =>
  docker && runsAgents
    ? DOCKER_FIRST_STEPS
    : docker
      ? FIRST_STEPS.map((step) =>
          step.title === 'Sign in a coding AI'
            ? { title: 'Add a computer', detail: 'on the Workers page: agents run there' }
            : step,
        )
      : FIRST_STEPS;

const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One step's finished line. */
export function stepLine(i: number, step: FirstStep, mark = paint('green', '✔')): string {
  return `  ${mark} ${paint('dim', `${i + 1}.`)} ${paint('bold', step.title)}  ${paint('dim', step.detail)}`;
}

export function canAnimate(
  out: NodeJS.WriteStream = process.stdout,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const off = env.WORKLYN_NO_ANIMATION === '1' || env.WORKLYN_NO_ANIMATION === 'true';
  return Boolean(out.isTTY) && !env.CI && !env.NO_COLOR && !off;
}

export async function playFirstSteps(
  out: NodeJS.WriteStream = process.stdout,
  steps: FirstStep[] = FIRST_STEPS,
): Promise<void> {
  const title = `  ${paint('bold', 'Your first five minutes')}`;
  if (!canAnimate(out)) {
    out.write(`${title}\n${steps.map((s, i) => stepLine(i, s, '-')).join('\n')}\n\n`);
    return;
  }
  out.write('\x1b[?25l');
  const show = () => out.write('\x1b[?25h');
  process.once('exit', show);
  try {
    out.write(`${title}\n`);
    for (const [i, step] of steps.entries()) {
      // Written out behind a spinner, then checked.
      const text = `${step.title}  ${step.detail}`;
      const frames = 14;
      for (let f = 0; f <= frames; f++) {
        const shown = text.slice(0, Math.ceil((text.length * f) / frames));
        const [t, ...d] = shown.split('  ');
        const spin = paint('yellow', SPIN[f % SPIN.length]!);
        out.write(
          `\r\x1b[2K  ${spin} ${paint('dim', `${i + 1}.`)} ${paint('bold', t ?? '')}${d.length ? `  ${paint('dim', d.join('  '))}` : ''}`,
        );
        await sleep(28);
      }
      await sleep(140);
      out.write(`\r\x1b[2K${stepLine(i, step)}\n`);
      await sleep(120);
    }
    out.write('\n');
  } finally {
    show();
    process.removeListener('exit', show);
  }
}
