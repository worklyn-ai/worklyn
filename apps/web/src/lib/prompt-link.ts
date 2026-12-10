/**
 * Prompt links (D149): a link that opens the new-task form already filled in, to share or
 * bookmark. It never starts anything by itself: the person reads it and clicks Start.
 */
export interface TaskDraft {
  projectId: string;
  role: 'backend' | 'frontend' | 'architect' | 'qa';
  agentId: string;
  title: string;
  description: string;
}

const ROLES = ['backend', 'frontend', 'architect', 'qa'] as const;
/** Long text makes links some apps cut off; the form allows more once opened. */
export const MAX_LINK_DESCRIPTION = 6000;

export function promptLink(origin: string, d: Partial<TaskDraft>): string {
  const q = new URLSearchParams();
  q.set('new', d.projectId || '1');
  if (d.role && d.role !== 'backend') q.set('role', d.role);
  if (d.agentId) q.set('agent', d.agentId);
  if (d.title?.trim()) q.set('title', d.title.trim().slice(0, 120));
  if (d.description?.trim()) {
    q.set('prompt', d.description.trim().slice(0, MAX_LINK_DESCRIPTION));
  }
  return `${origin}/tasks?${q}`;
}

/** The draft in a link, or null when the address isn't one. */
export function readPromptLink(params: URLSearchParams): Partial<TaskDraft> | null {
  const project = params.get('new');
  if (!project) return null;
  const role = params.get('role');
  const agent = params.get('agent') ?? '';
  return {
    ...(project !== '1' && /^[\w-]{1,64}$/.test(project) && { projectId: project }),
    ...(role && (ROLES as readonly string[]).includes(role) && { role: role as TaskDraft['role'] }),
    ...(/^[\w-]{1,64}$/.test(agent) && { agentId: agent }),
    title: (params.get('title') ?? '').slice(0, 120),
    description: (params.get('prompt') ?? '').slice(0, MAX_LINK_DESCRIPTION),
  };
}

/** The link parameters, to remove from the address once the form has them. */
export const PROMPT_LINK_PARAMS = ['new', 'role', 'agent', 'title', 'prompt'];
