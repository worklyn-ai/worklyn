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
    const source = new EventSource('/api/events');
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

    source.onmessage = (message) => {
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
          break;
        case 'goal.updated':
          invalidate(goalKeys.all);
          invalidate(taskKeys.all);
          invalidate(['approvals']);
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
        case 'chat.updated':
          invalidate(['conversations']);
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
    source.onopen = () => {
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

    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [enabled, qc]);
}
