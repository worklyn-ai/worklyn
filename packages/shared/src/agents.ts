import { z } from 'zod';

/** MVP agent roles (decision D22). */
export const agentRoleSchema = z.enum(['manager', 'architect', 'backend', 'frontend', 'qa']);
export type AgentRole = z.infer<typeof agentRoleSchema>;

/** Live agent states shown in the UI (architecture §10). */
export const agentStateSchema = z.enum([
  'idle',
  'thinking',
  'editing',
  'running',
  'waiting_review',
  'failed',
]);
export type AgentState = z.infer<typeof agentStateSchema>;

export const AGENT_ROLE_LABELS: Record<AgentRole, string> = {
  manager: 'Manager',
  architect: 'Architect',
  backend: 'Backend Developer',
  frontend: 'Frontend Developer',
  qa: 'QA / Reviewer',
};

export const AGENT_ROLES = agentRoleSchema.options;

/* ---------- Imported harness agents (D59) ---------- */

/** How an imported agent combines with the Worklyn role it fills. */
export const projectAgentModeSchema = z.enum(['append', 'replace']);
export type ProjectAgentMode = z.infer<typeof projectAgentModeSchema>;

/** An agent definition found in the repo's .claude/agents folder. */
export const harnessAgentSchema = z.object({
  path: z.string(),
  name: z.string(),
  description: z.string(),
  tools: z.array(z.string()).nullable(),
  model: z.string().nullable(),
  instructions: z.string(),
  suggestedRole: agentRoleSchema.nullable(),
});
export type HarnessAgent = z.infer<typeof harnessAgentSchema>;

/** A Worklyn role filled by an imported agent, for one project. */
export const projectAgentSchema = z.object({
  role: agentRoleSchema,
  sourcePath: z.string(),
  name: z.string(),
  description: z.string(),
  tools: z.array(z.string()).nullable(),
  mode: projectAgentModeSchema,
  useTools: z.boolean(),
  updatedAt: z.string(),
});
export type ProjectAgent = z.infer<typeof projectAgentSchema>;

export const harnessAgentsResponseSchema = z.object({
  found: z.array(harnessAgentSchema),
  assigned: z.array(projectAgentSchema),
  /** Why the repo could not be read, if it could not. */
  error: z.string().nullable(),
});
export type HarnessAgentsResponse = z.infer<typeof harnessAgentsResponseSchema>;

export const projectAgentInputSchema = z.object({
  sourcePath: z
    .string()
    .regex(/^\.claude\/agents\/(?!.*\.\.)[A-Za-z0-9._/-]{1,200}\.md$/, 'Pick an agent file'),
  mode: projectAgentModeSchema.default('append'),
  useTools: z.boolean().default(false),
});
export type ProjectAgentInput = z.input<typeof projectAgentInputSchema>;

/* ---------- Agent studio (D73) ---------- */

export const workRoleOfAgentSchema = agentRoleSchema.exclude(['manager']);

/** What an agent wears over its body (D216); without one, nothing. */
export const agentOutfitSchema = z.enum(['police']);
export type AgentOutfit = z.infer<typeof agentOutfitSchema>;

export const AGENT_OUTFIT_LABELS: Record<AgentOutfit, string> = { police: 'Cyber police' };

/** Which body an agent has (one of the five designs), its colour and what it wears. */
export const agentLookSchema = z.object({
  body: agentRoleSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour'),
  outfit: agentOutfitSchema.optional(),
});
export type AgentLook = z.infer<typeof agentLookSchema>;

export const AGENT_BODY_LABELS: Record<AgentRole, string> = {
  manager: 'Commander',
  architect: 'Builder',
  backend: 'Engine',
  frontend: 'Designer',
  qa: 'Inspector',
};

export const AGENT_COLORS = [
  '#a78bfa',
  '#38bdf8',
  '#34d399',
  '#fb923c',
  '#facc15',
  '#f472b6',
  '#f87171',
  '#94a3b8',
] as const;

/** "deep" gives the agent a large thinking budget for hard problems. */
export const agentThinkingSchema = z.enum(['normal', 'deep']);
export type AgentThinking = z.infer<typeof agentThinkingSchema>;

/** Face photos are cropped and shrunk in the browser; this caps the stored data URL. */
export const AGENT_PHOTO_MAX_CHARS = 400_000;
export const agentPhotoSchema = z
  .string()
  .max(AGENT_PHOTO_MAX_CHARS, 'The photo is too large')
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Use a PNG, JPEG or WebP image');

/* ---------- Agents drafted with AI (D100) ---------- */

/** Claude Code tool names, optionally with a permission pattern, e.g. Bash(npm test:*). */
export const AGENT_TOOL = /^[A-Za-z][A-Za-z0-9_]*(\([^()]{1,200}\))?$/;

/** Tools that only look: what an agent gets when the AI's list is unusable. */
export const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep'];

/**
 * An agent the AI proposes from a conversation. It is only ever a draft: a person reviews it
 * in the agent form, which validates it again, before anything is created. Parsing is lenient
 * where a slip should not lose the whole draft (an unknown tool is dropped, an odd role or
 * colour falls back), strict where it matters (a name and instructions).
 */
export const agentDraftSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: workRoleOfAgentSchema.catch('backend'),
  description: z.string().trim().max(300).catch(''),
  instructions: z.string().trim().min(1).max(20_000),
  allowedTools: z
    .array(z.unknown())
    .max(50)
    .transform((tools) => [
      ...new Set(
        tools
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim())
          .filter((t) => AGENT_TOOL.test(t)),
      ),
    ])
    .catch([...READ_ONLY_TOOLS]),
  thinking: agentThinkingSchema.catch('normal'),
  maxTurns: z.number().int().min(1).max(500).optional().catch(undefined),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .catch(undefined),
});
export type AgentDraft = z.infer<typeof agentDraftSchema>;

/** What a draft's tools let the agent do, for the person reviewing it. */
export function agentToolRisks(tools: string[]): {
  changesFiles: boolean;
  anyCommand: boolean;
  commands: string[];
  web: boolean;
} {
  const names = tools.map((t) => t.replace(/\(.*$/, ''));
  return {
    changesFiles: names.some((n) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(n)),
    anyCommand: tools.includes('Bash') || tools.some((t) => /^Bash\(\s*\*?\s*\)$/.test(t)),
    commands: tools
      .map((t) => /^Bash\((.+)\)$/.exec(t)?.[1]?.replace(/:\*$/, '').trim())
      .filter((c): c is string => !!c && c !== '*'),
    web: names.some((n) => ['WebFetch', 'WebSearch'].includes(n)),
  };
}
