import { useEffect, useState } from 'react';
import { healthResponseSchema, type HealthResponse } from '@worklyn/shared';

export type ServerStatus = 'checking' | 'online' | 'offline';

/**
 * Polls /api/health and validates the response with the shared schema. While the server is
 * unreachable it checks more often, so the app notices the moment it is back (D94);
 * `recovered` is true for a few seconds after that.
 */
export function useHealth(intervalMs = 10_000, offlineMs = 3_000) {
  const [status, setStatus] = useState<ServerStatus>('checking');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [recovered, setRecovered] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let recoveredTimer: ReturnType<typeof setTimeout> | undefined;
    let wasOffline = false;

    const check = async () => {
      controller?.abort();
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 5_000);
      let online = false;
      try {
        const res = await fetch('/api/health', { signal: controller.signal });
        const data = healthResponseSchema.parse(await res.json());
        online = true;
        if (!cancelled) {
          // Same answer: keep the same object, so the app shell does not re-render.
          setHealth((prev) => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
          setStatus('online');
          if (wasOffline) {
            setRecovered(true);
            clearTimeout(recoveredTimer);
            recoveredTimer = setTimeout(() => setRecovered(false), 3_000);
          }
        }
      } catch {
        if (!cancelled) {
          setStatus('offline');
          setRecovered(false);
        }
      } finally {
        clearTimeout(timeout);
      }
      wasOffline = !online;
      if (!cancelled) timer = setTimeout(() => void check(), online ? intervalMs : offlineMs);
    };

    void check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(recoveredTimer);
      controller?.abort();
    };
  }, [intervalMs, offlineMs]);

  return { status, health, recovered };
}
