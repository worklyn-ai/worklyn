import { z } from 'zod';

/**
 * A project's commands (D144), from `worklyn.json` in the repository and approved by an owner:
 * set it up once per checkout, test it, run it (with where to open it).
 */
export const projectScriptsSchema = z.object({
  setup: z.string().trim().min(1).max(2000).optional(),
  test: z.string().trim().min(1).max(2000).optional(),
  dev: z.string().trim().min(1).max(2000).optional(),
  previewUrl: z.string().trim().url().max(500).optional(),
});
export type ProjectScripts = z.infer<typeof projectScriptsSchema>;

/** Whether two sets of commands are the same (an approval covers exactly what it saw). */
export function sameScripts(a: ProjectScripts | null, b: ProjectScripts | null): boolean {
  const norm = (s: ProjectScripts | null) =>
    JSON.stringify(s ? [s.setup ?? '', s.test ?? '', s.dev ?? '', s.previewUrl ?? ''] : null);
  return norm(a) === norm(b);
}

/** A project secret as people see it (D147): never its value. */
export const projectSecretSchema = z.object({
  name: z.string(),
  updatedAt: z.string(),
  updatedBy: z.string().nullable(),
});
export type ProjectSecret = z.infer<typeof projectSecretSchema>;

/**
 * Names that change how programs start or where git looks (D256): one of these as a "secret"
 * broke every command an agent ran, with an error nobody would connect to it.
 */
const SYSTEM_NAMES =
  /^(LD_|DYLD_|GIT_|NODE_OPTIONS$|NODE_PATH$|BASH_ENV$|ENV$|IFS$|SHELL$|COMSPEC$|PATHEXT$|SYSTEMROOT$|WINDIR$|TEMP$|TMP$|TMPDIR$|USERPROFILE$|APPDATA$|LOCALAPPDATA$|PYTHONPATH$|PYTHONSTARTUP$|PERL5OPT$|RUBYOPT$|JAVA_TOOL_OPTIONS$)/;

/** Environment-variable style names; Worklyn's own and the AI sign-ins are not allowed. */
export const secretNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]{1,63}$/, 'Use UPPER_SNAKE_CASE, like STRIPE_API_KEY')
  .refine(
    (n) =>
      !/^(WORKLYN_|ANTHROPIC_|CLAUDE_|OPENAI_|CODEX_|GEMINI_|GOOGLE_API_KEY$|PATH$|HOME$)/.test(
        n,
      ) && !SYSTEM_NAMES.test(n),
    {
      message: 'That name is reserved',
    },
  );
export const secretInputSchema = z.object({ value: z.string().min(1).max(10_000) });

/** The secrets an agent asked for in its answer (D147): lines like `NEEDS SECRET: NAME`. */
export function neededSecrets(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const m of text.matchAll(/NEEDS SECRET:\s*`?([A-Z][A-Z0-9_]{1,63})`?/g)) found.add(m[1]!);
  return [...found];
}
