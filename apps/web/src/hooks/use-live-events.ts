import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LiveEvent, Me } from '@worklyn/shared';
import { setLiveText } from '@/lib/live-text';
import { automationKeys, goalKeys, keys, taskKeys, type TaskEventsData } from '@/lib/queries';

/**
 * Subscribes to server-sent events and keeps the query cache live: task changes refetch,
 * execution events are appended in place (no refetch per event). Refetches are batched: a burst
 * of events (a plan creating many tasks) refetches each query once, not once per event.
 */
export function useLiveEvents(enabled: boolean) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    let source: EventSource;
    const pending = new Map<string, readonly unknown[]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const invalidate = (queryKey: readonly unknown[]) => {
      pending.set(JSON.stringify(queryKey), queryKey);
      timer ??= setTimeout(() => {
        timer = undefined;
        for (const key of pending.values()) void qc.invalidateQueries({ queryKey: key });
        pending.clear();
      }, 200);
    };

    const onMessage = (message: MessageEvent) => {
      let event: LiveEvent;
      try {
        event = JSON.parse(message.data as string) as LiveEvent;
      } catch {
        return;
      }
      switch (event.type) {
        case 'task.updated':
          invalidate(taskKeys.all);
          invalidate(goalKeys.all);
          invalidate(['approvals']);
          // Work that moved on no longer needs you (D204).
          invalidate(automationKeys.inbox);
          break;
        case 'goal.updated':
          invalidate(goalKeys.all);
          invalidate(taskKeys.all);
          invalidate(['approvals']);
          invalidate(automationKeys.inbox);
          break;
        case 'execution.event':
          qc.setQueryData<TaskEventsData>(taskKeys.events(event.taskId), (prev) => {
            // A new attempt started: refetch instead of mixing attempts.
            if (!prev || prev.executionId !== event.executionId) {
              invalidate(taskKeys.events(event.taskId));
              return prev;
            }
            if (prev.events.some((e) => e.seq === event.seq)) return prev;
            // The newest 2000, like the server sends on load: a long run stays light.
            return {
              ...prev,
              events: [...prev.events, { seq: event.seq, at: event.at, event: event.event }].slice(
                -2000,
              ),
            };
          });
          // Agent state animations follow the latest event.
          if (
            event.event.type === 'tool_use' ||
            event.event.type === 'done' ||
            event.event.type === 'started'
          ) {
            invalidate(taskKeys.detail(event.taskId));
          }
          break;
        case 'execution.partial':
          setLiveText(event.taskId, event.text);
          break;
        case 'workers.updated':
          invalidate(['workers']);
          // Your computers and who they are signed in as (D113).
          invalidate(['me', 'connections']);
          // Which AIs are online, and the workspace's choice (D96).
          invalidate(['ai']);
          break;
        case 'team.updated':
          // Which projects can be opened may have changed, and with it every list (D217).
          void qc.invalidateQueries();
          break;
        case 'limits.updated':
          invalidate(['plan-limits']);
          break;
        case 'chat.updated':
          invalidate(['conversations']);
          break;
        case 'request.updated':
          invalidate(['requests']);
          invalidate(automationKeys.inbox);
          break;
        case 'automations.updated':
          invalidate(automationKeys.all);
          break;
        case 'inbox.updated':
          // Only your own Inbox changes what you see.
          if (qc.getQueryData<Me | null>(keys.me)?.user.id === event.userId) {
            invalidate(automationKeys.inbox);
            // Linking Telegram from the phone shows up here at once (D119).
            invalidate(['telegram']);
          }
          break;
      }
    };

    // Live state that may have moved before this connection opened; after a reconnect,
    // everything, since anything could have changed while offline (D94).
    let connected = false;
    const onOpen = () => {
      if (connected) {
        void qc.invalidateQueries();
        return;
      }
      connected = true;
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: ['task-events'] });
      void qc.invalidateQueries({ queryKey: ['workers'] });
      void qc.invalidateQueries({ queryKey: goalKeys.all });
    };

    const listen = () => {
      source = new EventSource('/api/events');
      source.onmessage = onMessage;
      source.onopen = onOpen;
    };
    listen();
    // A browser may keep a page someone left, to come back to it quickly, and with it this
    // connection. It allows six per site: after six such pages, Worklyn no longer loaded.
    const leave = () => source.close();
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) listen();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', back);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', back);
      source.close();
    };
  }, [enabled, qc]);
}
