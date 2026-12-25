import { lazy, useEffect, type ComponentType } from 'react';

// Pages load on demand so the first screen stays small, then all of them load in the
// background (see PreloadPages), so moving between pages never waits for code.
const loaders: (() => Promise<unknown>)[] = [];
function page<M>(load: () => Promise<M>, pick: (m: M) => ComponentType) {
  loaders.push(load);
  return lazy(async () => ({ default: pick(await load()) }));
}

/** Once the app is idle after sign-in, fetch every page's code (small, cached by the browser). */
export function PreloadPages() {
  useEffect(() => {
    const run = () => loaders.forEach((load) => void load().catch(() => undefined));
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(run, 500);
    return () => clearTimeout(t);
  }, []);
  return null;
}

const ProjectsPage = page(
  () => import('@/pages/projects'),
  (m) => m.ProjectsPage,
);
const AgentsPage = page(
  () => import('@/pages/agents'),
  (m) => m.AgentsPage,
);
const AutomationsPage = page(
  () => import('@/pages/automations'),
  (m) => m.AutomationsPage,
);
const TasksPage = page(
  () => import('@/pages/tasks'),
  (m) => m.TasksPage,
);
const TaskDetailPage = page(
  () => import('@/pages/task-detail'),
  (m) => m.TaskDetailPage,
);
const LivePage = page(
  () => import('@/pages/live'),
  (m) => m.LivePage,
);
const WorkersPage = page(
  () => import('@/pages/workers'),
  (m) => m.WorkersPage,
);
const UsagePage = page(
  () => import('@/pages/usage'),
  (m) => m.UsagePage,
);
const GoalsPage = page(
  () => import('@/pages/goals'),
  (m) => m.GoalsPage,
);
const GoalDetailPage = page(
  () => import('@/pages/goal-detail'),
  (m) => m.GoalDetailPage,
);
const ProjectDetailPage = page(
  () => import('@/pages/project-detail'),
  (m) => m.ProjectDetailPage,
);
const ChatPage = page(
  () => import('@/pages/chat'),
  (m) => m.ChatPage,
);
const ApprovalsPage = page(
  () => import('@/pages/approvals'),
  (m) => m.ApprovalsPage,
);
const RequestsPage = page(
  () => import('@/pages/requests'),
  (m) => m.RequestsPage,
);
const RequestDetailPage = page(
  () => import('@/pages/request-detail'),
  (m) => m.RequestDetailPage,
);
const SettingsPage = page(
  () => import('@/pages/settings'),
  (m) => m.SettingsPage,
);
export const SharePage = page(
  () => import('@/pages/share'),
  (m) => m.SharePage,
);
export const WorkerLinkPage = page(
  () => import('@/pages/worker-link'),
  (m) => m.WorkerLinkPage,
);
const ComingSoonPage = page(
  () => import('@/pages/coming-soon'),
  (m) => m.ComingSoonPage,
);

/** Every place of the developers' Worklyn, on the web and on the desktop (D231). */
export const routes: [string, ComponentType][] = [
  ['projects', ProjectsPage],
  ['agents', AgentsPage],
  ['tasks', TasksPage],
  ['tasks/:id', TaskDetailPage],
  ['live', LivePage],
  ['workers', WorkersPage],
  ['goals', GoalsPage],
  ['goals/:id', GoalDetailPage],
  ['requests', RequestsPage],
  ['requests/:id', RequestDetailPage],
  ['approvals', ApprovalsPage],
  ['automations', AutomationsPage],
  ['chat', ChatPage],
  ['projects/:id', ProjectDetailPage],
  ['chat/:id', ChatPage],
  ['settings/:section?', SettingsPage],
  // Usage (D131): opened from Settings → Coding AI, not the sidebar.
  ['usage', UsagePage],
  ['*', ComingSoonPage],
];
