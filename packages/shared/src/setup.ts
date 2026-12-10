import { z } from 'zod';

/* ---------- Set a project up on your own computer (D132) ---------- */

const folder = z.string().trim().min(1).max(1000);

/** "I already have it": check that this folder on your computer is a clone of the project. */
export const checkMyFolderInputSchema = z.object({ folder });

/** "Get a copy here": make a clone in `parent`, in a new folder called `name`. */
export const cloneMyFolderInputSchema = z.object({
  parent: folder,
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\\/:*?"<>|]+$/, 'A folder name, without \\ / : * ? " < > |')
    .refine((n) => n !== '.' && n !== '..', 'A folder name'),
});

/** Where the project lives, for the clone command people can also run themselves. */
export const projectSourceSchema = z.object({
  /** The project's real remote, without any password or token; null when it has none. */
  upstream: z.string().nullable(),
  defaultBranch: z.string(),
  /** A suggested folder name for a new clone. */
  name: z.string(),
});
export type ProjectSource = z.infer<typeof projectSourceSchema>;

/** A clone of the project on your computer, checked or just made by your own worker. */
export const myFolderSchema = z.object({ folder: z.string() });
export type MyFolder = z.infer<typeof myFolderSchema>;

/** Set or forget where a project is on your computer (null forgets it), D134. */
export const myFolderInputSchema = z.object({ folder: folder.nullable() });
/** Your projects' folders on your computer: project id → folder (D134). */
export type MyProjectFolders = Record<string, string>;
