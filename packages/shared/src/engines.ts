import { z } from 'zod';

/**
 * The coding AIs Worklyn can run (D96). Each is a command-line agent the machine owner has
 * installed and signed in to; Worklyn starts it headless and reads its JSON event stream.
 */
export const engineIdSchema = z.enum([
  'claude',
  'codex',
  'gemini',
  'opencode',
  'antigravity',
  'copilot',
]);
export type EngineId = z.infer<typeof engineIdSchema>;

/** Every AI, in the order they are listed. */
export const ENGINE_ORDER: readonly EngineId[] = engineIdSchema.options;

/**
 * What "automatic" may pick: the first one a machine has. Not OpenCode (D195): its models can be
 * billed per use, or be a small local one, so a person chooses it. Nor Antigravity and Copilot
 * (D196) until they have worked with the real programs.
 */
export const AUTOMATIC_ENGINES: readonly EngineId[] = ['claude', 'codex', 'gemini'];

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
  /** The same in PowerShell, when it isn't the same command. */
  installWindows?: string;
  docs: string;
  /**
   * Well-known models, most capable first, offered while no machine has reported its own (D197).
   * Any other id can be entered too. Empty when they depend on the machine altogether.
   */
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
  // Any provider's models, local ones included (D195). Version 2, not the older opencode-ai.
  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    short: 'OpenCode',
    vendor: 'Any model',
    command: 'opencode',
    install: 'npm install -g @opencode/cli',
    docs: 'https://opencode.ai/docs',
    models: [],
  },
  // Which models depends on the Google account (D196): each machine reports its own.
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity CLI',
    short: 'Antigravity',
    vendor: 'Google',
    command: 'agy',
    install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    installWindows: 'irm https://antigravity.google/cli/install.ps1 | iex',
    docs: 'https://antigravity.google/docs/cli',
    models: [],
  },
  copilot: {
    id: 'copilot',
    name: 'GitHub Copilot CLI',
    short: 'Copilot',
    vendor: 'GitHub',
    command: 'copilot',
    install: 'npm install -g @github/copilot',
    docs: 'https://docs.github.com/copilot/how-tos/copilot-cli',
    models: [
      { id: 'claude-opus-5.5', label: 'Claude Opus 5.5', hint: 'Most capable' },
      { id: 'claude-sonnet-5.5', label: 'Claude Sonnet 5.5', hint: 'Balanced' },
      { id: 'claude-haiku-5.5', label: 'Claude Haiku 5.5', hint: 'Fastest' },
    ],
  },
};

/** The command that installs an AI, for PowerShell when the machine is Windows. */
export const installCommand = (id: EngineId, windows: boolean): string =>
  (windows && ENGINES[id].installWindows) || ENGINES[id].install;

/** The AIs' names in a sentence: "Claude Code, Codex or Gemini CLI". */
export function engineNames(ids: readonly EngineId[] = ENGINE_ORDER): string {
  const names = ids.map((id) => ENGINES[id].name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names.join('');
}

/** The AI's fastest well-known model, used for quick tasks (D107); null when it has none. */
export function fastestModel(engine: EngineId): string | null {
  return ENGINES[engine].models.at(-1)?.id ?? null;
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
  /** The models the machine reported (D197): a fastest one it no longer has is not used. */
  reported?: readonly string[],
): string | null {
  if (chosen) return chosen;
  if (!quick.task || !quick.enabled || quick.attempt !== 1) return null;
  const fastest = fastestModel(engine);
  return fastest && reported?.length && !reported.includes(fastest) ? null : fastest;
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
  const known = ENGINES[engine].models.find((m) => m.id === model)?.label;
  if (known) return known;
  // OpenCode's are provider/model, e.g. "huggingface/zai-org/GLM-5.3": "GLM-5.3".
  if (engine === 'opencode') return model.slice(model.lastIndexOf('/') + 1) || model;
  // Models newer than this list (D197): "gpt-6.3-astra" is "GPT-6.3 Astra".
  const gpt = /^gpt-(\d[\d.]*)((?:-[a-z]+)*)$/.exec(model);
  if (gpt)
    return `GPT-${gpt[1]}${gpt[2]!.replace(/-(.)/g, (_, c: string) => ` ${c.toUpperCase()}`)}`;
  // "claude-opus-5-5" is "Opus 5.5", "fable" is "Fable".
  const claude =
    engine === 'claude' &&
    /^(?:claude-)?([a-z])([a-z]+)(?:-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?)?$/.exec(model);
  if (!claude) return model;
  const version = [claude[3], claude[4]].filter(Boolean).join('.');
  return `${claude[1]!.toUpperCase()}${claude[2]}${version && ` ${version}`}`;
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

/** The most models a machine reports for one AI; a full list may be cut short. */
export const MAX_REPORTED_MODELS = 300;

/**
 * One limit of the plan an AI is signed in with (D199), e.g. "5 hours: 36% used". It covers the
 * whole account, work outside Worklyn included.
 */
export const planWindowSchema = z.object({
  kind: z.enum(['session', 'daily', 'weekly', 'monthly', 'other']),
  /** What it is for when it isn't everything, e.g. one model. */
  name: z.string().max(80).nullable(),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.string().datetime({ offset: true }).nullable(),
});
export type PlanWindow = z.infer<typeof planWindowSchema>;
export const planWindowsSchema = z.array(planWindowSchema).max(12);

/** The AIs that can say how much of the plan is used. */
export const LIMITS_ENGINES: readonly EngineId[] = ['claude', 'codex', 'copilot'];

/** An AI installed on a machine, as the worker reports it. */
export const installedEngineSchema = z.object({
  id: engineIdSchema,
  version: z.string().max(60),
  /** The models it says it has there (D195, D197); absent when it can't say. */
  models: z.array(modelIdSchema).max(MAX_REPORTED_MODELS).optional(),
  /** Its own names for them, by id, e.g. "Opus 5.6" for "opus". */
  modelNames: z.record(modelIdSchema, z.string().max(80)).optional(),
  account: engineAccountSchema.optional(),
  /** How much of its plan was used, and when that was read (D199); kept by the server. */
  limits: z.object({ at: z.string(), windows: planWindowsSchema }).optional(),
});
export type InstalledEngine = z.infer<typeof installedEngineSchema>;
