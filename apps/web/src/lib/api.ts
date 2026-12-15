import { apiErrorSchema, type ApiError } from '@worklyn/shared';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: NonNullable<ApiError['issues']> = [],
  ) {
    super(message);
  }

  /** Field path → message, for showing errors next to inputs. */
  fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.issues.map((i) => [i.path, i.message]));
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const UNREACHABLE =
  "Can't reach the Worklyn server right now: it may be restarting, or its computer is asleep. Try again in a moment.";

export async function api<T>(
  method: Method,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...extraHeaders,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    // No answer at all: the server is restarting, or its computer is asleep or offline.
    throw new ApiRequestError(0, 'unreachable', UNREACHABLE);
  }
  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    // Worklyn's own error, whatever its status: a failed merge or push answers 502 with the
    // reason ("conflicts in…", the git error), and that reason is what the person needs.
    const parsed = apiErrorSchema.safeParse(data);
    if (parsed.success) {
      throw new ApiRequestError(
        res.status,
        parsed.data.error,
        parsed.data.message,
        parsed.data.issues,
      );
    }
    // No Worklyn answer behind it: a proxy in front of a server that is down.
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new ApiRequestError(res.status, 'unreachable', UNREACHABLE);
    }
    throw new ApiRequestError(res.status, 'http_error', `Request failed (${res.status})`);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}
