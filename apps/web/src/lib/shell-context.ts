import { useOutletContext } from 'react-router';
import type { ServerStatus } from '@/hooks/use-health';

/** Data the app shell shares with every page (single health poller). */
export interface ShellContext {
  status: ServerStatus;
}

export function useShell(): ShellContext {
  return useOutletContext<ShellContext>();
}
