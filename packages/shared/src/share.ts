import { z } from 'zod';

/** Read-only guest links to one task or goal (D150). */
export const shareLinkSchema = z.object({
  id: z.string(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  views: z.number(),
});
export type ShareLink = z.infer<typeof shareLinkSchema>;
export type CreatedShareLink = ShareLink & { token: string };
export const shareInputSchema = z.object({
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
});

export interface SharedFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface SharedTask {
  title: string;
  description: string;
  status: string;
  summary: string | null;
  changes: SharedFile[];
  /** The diff, when the code can still be read. */
  patch: string | null;
}

/** What a guest sees: nothing about the team beyond the work itself. */
export interface SharedView {
  kind: 'task' | 'goal';
  workspace: string;
  project: string;
  title: string;
  status: string;
  updatedAt: string;
  expiresAt: string;
  task: SharedTask | null;
  goal: {
    prompt: string;
    progress: { merged: number; total: number };
    tasks: SharedTask[];
  } | null;
}

/** Storage and health for owners (D151). Sizes may be partial when a folder is huge. */
export interface Diagnostics {
  version: string;
  node: string;
  platform: string;
  uptimeSec: number;
  dataDir: string;
  database: { dialect: string; bytes: number | null };
  freeBytes: number | null;
  folders: { name: string; bytes: number; partial: boolean }[];
  counts: { tasks: number; executions: number; events: number; auditLogs: number };
}

export interface CleanupResult {
  events: number;
  sessions: number;
  shareLinks: number;
  bytesBefore: number | null;
  bytesAfter: number | null;
}
export const cleanupInputSchema = z.object({
  eventsDays: z.union([z.literal(30), z.literal(90), z.literal(180)]),
});
