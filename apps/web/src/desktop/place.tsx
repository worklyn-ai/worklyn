import { createElement, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { createPath, NavigationType, parsePath, Router, type Navigator } from 'react-router';
import { ChartColumn, ListChecks, MessageSquare } from 'lucide-react';
import { businessItem } from '@/components/business/nav';
import { useBusinessView } from '@/lib/business-view';
import { findNavItem } from '@/lib/nav';
import { useConversations, useGoals, useProjects, useTask } from '@/lib/queries';
import { useRequests } from '@/lib/requests';
import type { Place } from './desk';

/**
 * A page's own address bar: links and buttons inside it move this tab and nothing else.
 * React Router allows no router inside another, so each pane and the frame have one each.
 */
export function PlaceRouter({
  place,
  onGo,
  onStep,
  children,
}: {
  place: Place;
  onGo: (path: string, how: { replace: boolean; state?: unknown }) => void;
  onStep: (by: number) => void;
  children: ReactNode;
}) {
  const url = (to: Parameters<Navigator['push']>[0]) =>
    typeof to === 'string' ? to : createPath(to);
  const navigator: Navigator = {
    createHref: url,
    push: (to, state) => onGo(url(to), { replace: false, state }),
    replace: (to, state) => onGo(url(to), { replace: true, state }),
    go: onStep,
  };
  const { pathname = '/', search = '', hash = '' } = parsePath(place.path);
  return (
    <Router
      navigationType={NavigationType.Pop}
      navigator={navigator}
      location={{ pathname, search, hash, state: place.state ?? null, key: place.path }}
    >
      {children}
    </Router>
  );
}

const itemOf = (path: string, business: boolean) =>
  business ? businessItem(path) : findNavItem(path);

function iconOf(path: string, business: boolean): LucideIcon {
  if (/^\/tasks\/./.test(path)) return ListChecks;
  if (/^\/chat\/./.test(path)) return MessageSquare;
  if (path.startsWith('/usage')) return ChartColumn;
  return itemOf(path, business)?.icon ?? MessageSquare;
}

/** The menu's own icon for a place. */
export const PlaceIcon = ({ path, className }: { path: string; className?: string }) =>
  createElement(iconOf(path, useBusinessView()), { className });

function TaskTitle({ id }: { id: string }) {
  return <>{useTask(id).data?.title ?? 'Task'}</>;
}
function ChatTitle({ id }: { id: string }) {
  return <>{useConversations().data?.find((c) => c.id === id)?.title ?? 'Chat'}</>;
}
function GoalTitle({ id }: { id: string }) {
  return <>{useGoals().data?.find((g) => g.id === id)?.title ?? 'Goal'}</>;
}
function ProjectTitle({ id }: { id: string }) {
  return <>{useProjects().data?.find((p) => p.id === id)?.name ?? 'Project'}</>;
}
function RequestTitle({ id }: { id: string }) {
  return <>{useRequests().data?.find((r) => r.id === id)?.title ?? 'Request'}</>;
}
const TITLES = {
  tasks: TaskTitle,
  chat: ChatTitle,
  goals: GoalTitle,
  projects: ProjectTitle,
  requests: RequestTitle,
};

/** What a tab is called: the thing that is open, or the menu's own word for the page. */
export function PlaceTitle({ path }: { path: string }) {
  const business = useBusinessView();
  const [, page = '', id] = path.split(/[?#]/)[0]!.split('/');
  const Title = id ? TITLES[page as keyof typeof TITLES] : undefined;
  if (Title) return <Title id={id!} />;
  return <>{page === 'usage' ? 'Usage' : (itemOf(path, business)?.label ?? 'Not found')}</>;
}
