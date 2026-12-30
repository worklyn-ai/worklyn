import { z } from 'zod';
import { agentRoleSchema } from './agents.js';
import { projectScriptsSchema } from './scripts.js';

/* ---------- Project memory (D70) ---------- */

export const memoryKindSchema = z.enum(['convention', 'decision', 'gotcha', 'preference', 'fact']);
export type MemoryKind = z.infer<typeof memoryKindSchema>;

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  convention: 'Convention',
  decision: 'Decision',
  gotcha: 'Pitfall',
  preference: 'Preference',
  fact: 'Fact',
};

export const memorySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  kind: memoryKindSchema,
  text: z.string(),
  status: z.enum(['active', 'suggested']),
  source: z.enum(['manual', 'agent', 'review']),
  sourceTaskId: z.string().nullable(),
  pinned: z.boolean(),
  createdBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Memory = z.infer<typeof memorySchema>;

export const memoryInputSchema = z.object({
  kind: memoryKindSchema.default('convention'),
  text: z.string().trim().min(3, 'Write what to remember').max(1000),
  pinned: z.boolean().default(false),
});
export type MemoryInput = z.input<typeof memoryInputSchema>;

export const memoryUpdateSchema = z
  .object({
    kind: memoryKindSchema,
    text: z.string().trim().min(3).max(1000),
    pinned: z.boolean(),
    /** Accept a suggestion. */
    status: z.literal('active'),
  })
  .partial();
export type MemoryUpdateInput = z.input<typeof memoryUpdateSchema>;

/* ---------- Project map (D70) ---------- */

export const projectMapSchema = z.object({
  /** What the repo brings (read from the default branch). */
  repo: z.object({
    claudeMd: z.boolean(),
    skills: z.array(z.string()),
    agents: z.array(z.string()),
    mcpServers: z.array(z.string()),
    /** The project map every agent starts from (D106), from the default branch. */
    brief: z.string(),
    /** What worklyn.json declares (D144); null = no file. scriptsError: it couldn't be read. */
    scripts: projectScriptsSchema.nullable(),
    scriptsError: z.string().nullable(),
    /** Commands Worklyn recognised when there is no worklyn.json (D262): to look at and approve. */
    suggested: projectScriptsSchema.nullable(),
    error: z.string().nullable(),
  }),
  harness: z.object({
    enabled: z.boolean(),
    plugins: z.array(z.string()),
    approvedMcp: z.array(z.string()),
    /** Agents get read-only Flow through Worklyn (D75) for this person. */
    flow: z.boolean(),
  }),
  memory: z.object({ active: z.number(), suggested: z.number() }),
  /** Worklyn roles, with how many of this project's tasks each is running now. */
  roles: z.array(
    z.object({ role: agentRoleSchema, running: z.number(), imported: z.string().nullable() }),
  ),
  /** Machines online now, and how many of this project's tasks each runs. */
  workers: z.array(z.object({ id: z.string(), name: z.string(), running: z.number() })),
});
export type ProjectMap = z.infer<typeof projectMapSchema>;

/** Keep or remove many memories of one project at once (D142). */
export const memoryBulkSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  action: z.enum(['keep', 'remove']),
});
export type MemoryBulkInput = z.infer<typeof memoryBulkSchema>;
