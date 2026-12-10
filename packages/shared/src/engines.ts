import { z } from 'zod';

/**
 * The coding AIs Worklyn can run (D96). Each is a command-line agent the machine owner has
 * installed and signed in to; Worklyn starts it headless and reads its JSON event stream.
 */
export const engineIdSchema = z.enum(['claude', 'codex', 'gemini']);
export type EngineId = z.infer<typeof engineIdSchema>;

/** Preference when the choice is "automatic": the first one a machine has. */
export const ENGINE_ORDER: readonly EngineId[] = ['claude', 'codex', 'gemini'];

export interface EngineModel {
  /** What is passed to the AI's --model. */
  id: string;
  label: string;
  hint: string;
}

export interface EngineInfo {
  id: EngineId;
  /** Product name, e.g. "Claude Code". */
  name: string;
  /** Short name for tight spaces, e.g. "Claude". */
  short: string;
  vendor: string;
  /** The command it installs. */
  command: string;
  /** How to install it. */
  install: string;
  docs: string;
  /** Well-known models, most capable first. Any other id can be entered too. */
  models: EngineModel[];
}

export const ENGINES: Record<EngineId, EngineInfo> = {
  claude: {
    id: 'claude',
    name: 'Claude Code',
    short: 'Claude',
    vendor: 'Anthropic',
    command: 'claude',
    install: 'npm install -g @anthropic-ai/claude-code',
    docs: 'https://claude.com/claude-code',
    models: [
      { id: 'opus', label: 'Opus', hint: 'Most capable' },
      { id: 'sonnet', label: 'Sonnet', hint: 'Balanced' },
      { id: 'haiku', label: 'Haiku', hint: 'Fastest' },
    ],
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    short: 'Codex',
    vendor: 'OpenAI',
    command: 'codex',
    install: 'npm install -g @openai/codex',
    docs: 'https://developers.openai.com/codex/cli',
    models: [
      { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', hint: 'Most capable' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', hint: 'Balanced' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', hint: 'Fastest' },
    ],
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini CLI',
    short: 'Gemini',
    vendor: 'Google',
    command: 'gemini',
    install: 'npm install -g @google/gemini-cli',
    docs: 'https://github.com/google-gemini/gemini-cli',
    models: [
      { id: 'pro', label: 'Gemini Pro', hint: 'Most capable' },
      { id: 'flash', label: 'Gemini Flash', hint: 'Balanced' },
      { id: 'flash-lite', label: 'Gemini Flash-Lite', hint: 'Fastest' },
    ],
  },
};

/** The AI's fastest well-known model, used for quick tasks (D107). */
export function fastestModel(engine: EngineId): string {
  return ENGINES[engine].models.at(-1)!.id;
}

/**
 * Which model a run uses (D107): the chosen one; else, for a quick task's first attempt when the
 * workspace allows it, the AI's fastest; else null (the AI's own default). A quick task that comes
 * back for rework or is retried runs on the normal model.
 */
export function runModel(
  engine: EngineId,
  chosen: string | null,
  quick: { task: boolean; attempt: number; enabled: boolean },
): string | null {
  if (chosen) return chosen;
  return quick.task && quick.enabled && quick.attempt === 1 ? fastestModel(engine) : null;
}

/**
 * A model alias or id, e.g. "opus", "gpt-6.2-sol" or "claude-opus-5-5[1m]". Passed to the AI as
 * one argument, never through a shell.
 */
export const MODEL_ID = /^[A-Za-z0-9][\w.:[\]/-]{0,80}$/;
export const modelIdSchema = z.string().trim().regex(MODEL_ID, 'Use a model name like "sonnet"');

/**
 * Which AI and model to use. engine null = decide automatically (whatever the machine has);
 * model null = that AI's own default. A model always belongs to an engine.
 */
export const aiChoiceSchema = z
  .object({
    engine: engineIdSchema.nullable(),
    model: modelIdSchema.nullable(),
  })
  .refine((c) => c.engine !== null || c.model === null, {
    message: 'Pick the AI for this model',
    path: ['model'],
  });
export type AiChoice = z.infer<typeof aiChoiceSchema>;

export const AUTO_AI: AiChoice = { engine: null, model: null };

/** "Claude Code · Sonnet", "Gemini CLI", "Automatic". */
export function aiLabel(choice: AiChoice | null | undefined, short = false): string {
  if (!choice?.engine) return 'Automatic';
  const engine = ENGINES[choice.engine];
  const name = short ? engine.short : engine.name;
  if (!choice.model) return name;
  const model = modelLabel(choice.engine, choice.model);
  // "Gemini Flash", not "Gemini · Gemini Flash".
  if (short && model.startsWith(`${name} `)) return model;
  return `${name} · ${model}`;
}

export function modelLabel(engine: EngineId, model: string): string {
  return ENGINES[engine].models.find((m) => m.id === model)?.label ?? model;
}

/**
 * Who an AI on a machine is signed in as, read from its own config files (D97): labels only,
 * never a token. Shown to the machine's owner.
 */
export const engineAccountSchema = z.object({
  /** How it signs in: a personal subscription, an API key, or a cloud provider. */
  method: z.enum(['subscription', 'api-key', 'cloud']).nullable(),
  email: z.string().max(200).nullable(),
  /** Organization or team name, when there is one. */
  organization: z.string().max(200).nullable(),
  /** The plan, e.g. "Max", "Plus", when the AI records it. */
  plan: z.string().max(60).nullable(),
  /** The model it uses when Worklyn does not choose one (its own setting). */
  defaultModel: z.string().max(100).nullable(),
});
export type EngineAccount = z.infer<typeof engineAccountSchema>;

/** An AI installed on a machine, as the worker reports it. */
export const installedEngineSchema = z.object({
  id: engineIdSchema,
  version: z.string().max(60),
  account: engineAccountSchema.optional(),
});
export type InstalledEngine = z.infer<typeof installedEngineSchema>;
