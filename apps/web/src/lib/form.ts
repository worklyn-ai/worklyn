import type { z } from 'zod';
import { ApiRequestError } from '@/lib/api';

/** Validate locally with the shared schema; returns field errors or the parsed value. */
export function validate<S extends z.ZodType>(
  schema: S,
  values: unknown,
): { ok: true; data: z.output<S> } | { ok: false; errors: Record<string, string> } {
  const result = schema.safeParse(values);
  if (result.success) return { ok: true, data: result.data };
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.');
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}

/** Server field errors, if the error carries any. */
export function serverFieldErrors(err: unknown): Record<string, string> {
  return err instanceof ApiRequestError ? err.fieldErrors() : {};
}
