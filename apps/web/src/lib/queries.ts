import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  keepPreviousData,
  type InfiniteData,
} from '@tanstack/react-query';
import type {
  ClientRequests,
  RequestAssign,
  AiChoice,
  Clone,
  CloneInput,
  CloneReview,
  AiOverview,
  Attachment,
  Memory,
  ProjectSecret,
  MemoryInput,
  MemoryUpdateInput,
  MemoryBulkInput,
  ProjectMap,
  ChatCommand,
  ChatProposal,
  Conversation,
  ConversationDetail,
  SendMessageInput,
  RepoInspection,
  MyConnections,
  ServerInfo,
  CreatedInvite,
  InviteAcceptInput,
  InvitePreview,
  Team,
  UserRole,
  AgentRole,
  HarnessAgentsResponse,
  ProjectAgent,
  ProjectAgentInput,
  Agent,
  AgentCreateInput,
  AgentUpdateInput,
  FolderListing,
  TaskPage,
  GitConnectionInput,
  LoginInput,
  Me,
  PasswordChange,
  ProfileInput,
  PlanLimits,
  Project,
  KitStartInput,
  ProjectKnowledge,
  ProjectHarnessInfo,
  ProjectInput,
  ProjectSetupInput,
  ProjectSetupResult,
  ProjectStartInput,
  ProjectUpdateInput,
  ReferenceAddInput,
  SetupInput,
  SetupStatus,
  Person,
  ReworkInput,
  Task,
  TaskInput,
  ExecutionEvent,
  Worker,
  Goal,
  GoalPage,
  GoalInput,
  Plan,
  Approval,
  EnrolledWorker,
  WorkerInput,
  WorkerUpdateInput,
  FlowSettings,
  FlowSettingsInput,
  Connector,
  ConnectorInput,
  ConnectorOAuthStart,
  ConnectorUpdate,
  GoalTaskInput,
  GoalTaskUpdate,
  Automation,
  AutomationRunPage,
  AutomationCreateInput,
  AutomationUpdate,
  Inbox,
  InboxView,
  TelegramSend,
  TelegramStatus,
  TryResult,
  Usage,
  MyFolder,
  ProjectBranches,
  ProjectSource,
  ChatChanges,
  ShipCheck,
  WorkRequest,
} from '@worklyn/shared';
import { isBuilder } from '@worklyn/shared';
import { clearDrafts } from '@/lib/drafts';
import { api, ApiRequestError } from '@/lib/api';
import { seen } from '@/lib/see-as';
import { forgetSetupToken, setupToken } from '@/lib/setup-token';
import { queueWelcome } from '@/lib/welcome';

export const keys = {
  me: ['me'] as const,
  setup: ['setup'] as const,
  projects: ['projects'] as const,
  agents: ['agents'] as const,
};

/* ---------- Auth ---------- */

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async (): Promise<Me | null> => {
      try {
        return await api<Me>('GET', '/api/auth/me');
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
  });
}

export function useSetupStatus(enabled: boolean) {
  return useQuery({
    queryKey: keys.setup,
    queryFn: () => api<SetupStatus>('GET', '/api/setup'),
    enabled,
  });
}

export function useSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SetupInput) => {
      const token = setupToken();
      return api<Me>('POST', '/api/setup', input, token ? { 'x-setup-token': token } : {});
    },
    onSuccess: (me) => {
      forgetSetupToken();
      qc.setQueryData(keys.me, me);
      qc.setQueryData(keys.setup, { needsSetup: false });
    },
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api<Me>('POST', '/api/auth/login', input),
    onSuccess: (me) => qc.setQueryData(keys.me, me),
  });
}

/** True when the signed-in person is a workspace owner (D63). */
export function useIsOwner(): boolean {
  return useMe().data?.user.role === 'owner';
}

/**
 * Folders to browse: on the Worklyn PC, for adding a local project (D79), or on YOUR computer,
 * listed by your own worker, for your own clone (D128).
 */
export function useLocalFolders(path: string | null, where: 'server' | 'mine' = 'server') {
  const base = where === 'mine' ? '/api/me/folders' : '/api/local-folders';
  return useQuery({
    queryKey: ['local-folders', where, path ?? ''],
    queryFn: () =>
      api<FolderListing>('GET', path ? `${base}?path=${encodeURIComponent(path)}` : base),
    retry: false,
    staleTime: 10_000,
  });
}

/** Detect a repo's branch and whether it is a local folder (D67). */
export function useInspectRepo() {
  return useMutation({
    mutationFn: (repoUrl: string) =>
      api<RepoInspection>('POST', '/api/projects/inspect', { repoUrl }),
  });
}

/* ---------- Your accounts (D66) ---------- */

export function useMyConnections() {
  return useQuery({
    queryKey: ['me', 'connections'],
    queryFn: () => api<MyConnections>('GET', '/api/me/connections'),
  });
}

export function useStartMyFlow() {
  return useMutation({
    mutationFn: (url: string) =>
      api<{ authorizationUrl: string }>('POST', '/api/me/connections/flow/start', { url }),
  });
}

/** Your git account (D80): a token for a host, or this computer's git. */
export function useSaveGitConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: GitConnectionInput) =>
      api<MyConnections>('PUT', '/api/me/connections/git', input),
    onSuccess: (c) => qc.setQueryData(['me', 'connections'], c),
  });
}

export function useDisconnectMine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: 'flow' | 'git') => api<void>('DELETE', `/api/me/connections/${kind}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'connections'] }),
  });
}

/** Your own account in a connected service (D113): sign in on its page, or paste a token. */
export function useStartMyService() {
  return useMutation({
    mutationFn: (id: string) =>
      api<{ authorizationUrl: string }>('POST', `/api/me/services/${id}/oauth/start`),
  });
}

export function useSaveMyServiceToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, token }: { id: string; token: string }) =>
      api<void>('PUT', `/api/me/services/${id}/token`, { token }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'connections'] }),
  });
}

export function useDisconnectMyService() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/me/services/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'connections'] }),
  });
}

/* ---------- Project memory and map (D70) ---------- */

const memoryKey = (projectId: string) => ['projects', projectId, 'memories'];

export function useMemories(projectId: string) {
  return useQuery({
    queryKey: memoryKey(projectId),
    queryFn: () => api<Memory[]>('GET', `/api/projects/${projectId}/memories`),
  });
}

export function useAddMemory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: MemoryInput) =>
      api<Memory>('POST', `/api/projects/${projectId}/memories`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId] }),
  });
}

export function useUpdateMemory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: MemoryUpdateInput }) =>
      api<Memory>('PATCH', `/api/memories/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId] }),
  });
}

/** Keep or remove many memories at once (D142). */
export function useBulkMemories(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: MemoryBulkInput) =>
      api<{ changed: number }>('POST', '/api/projects/' + projectId + '/memories/bulk', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId] }),
  });
}

export function useDeleteMemory(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/memories/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId] }),
  });
}

export function useProjectMap(projectId: string) {
  return useQuery({
    queryKey: ['projects', projectId, 'map'],
    queryFn: () => api<ProjectMap>('GET', `/api/projects/${projectId}/map`),
    // Task and worker changes refetch it live; this only catches the rest.
    refetchInterval: 15_000,
  });
}

/* ---------- Chat (D69) ---------- */

export function useConversations(filter: { projectId?: string; requests?: boolean } = {}) {
  return useQuery({
    queryKey: ['conversations', 'list', filter.requests ? 'requests' : (filter.projectId ?? 'all')],
    queryFn: () =>
      api<Conversation[]>(
        'GET',
        filter.requests
          ? '/api/conversations?purpose=request'
          : `/api/conversations${filter.projectId ? `?projectId=${filter.projectId}` : ''}`,
      ),
  });
}

/** A task's own chat, if it has one yet. */
export function useTaskConversation(taskId: string) {
  return useQuery({
    queryKey: ['conversations', 'task', taskId],
    queryFn: async () =>
      (await api<Conversation[]>('GET', `/api/conversations?taskId=${taskId}`))[0] ?? null,
  });
}

export function useConversation(id: string | null) {
  return useQuery({
    queryKey: ['conversations', 'detail', id],
    queryFn: () => api<ConversationDetail>('GET', `/api/conversations/${id}`),
    enabled: Boolean(id),
  });
}

export function useCreateConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      projectId: string;
      taskId?: string | null;
      /** "agent": design an agent with the AI (D100). */
      purpose?: 'chat' | 'agent' | 'automation' | 'request';
    }) => api<Conversation>('POST', '/api/conversations', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations'] }),
  });
}

export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SendMessageInput }) =>
      api<ConversationDetail>('POST', `/api/conversations/${id}/messages`, input),
    onSuccess: (d) => {
      qc.setQueryData(['conversations', 'detail', d.conversation.id], d);
      void qc.invalidateQueries({ queryKey: ['conversations', 'list'] });
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

/** "Not now" on a suggested goal or tasks, or "Show it" again (D166). */
export function useProposalAside(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, aside }: { messageId: string; aside: boolean }) =>
      api<ConversationDetail>(
        'POST',
        `/api/conversations/${conversationId}/messages/${messageId}/aside`,
        { aside },
      ),
    onSuccess: (d) => qc.setQueryData(['conversations', 'detail', conversationId], d),
  });
}

/** Answer a question card (D174): an option, or the person's own words. */
export function useAnswerChoice(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, choice }: { messageId: string; choice: string }) =>
      api<ConversationDetail>(
        'POST',
        `/api/conversations/${conversationId}/messages/${messageId}/choose`,
        { choice },
      ),
    onSuccess: (d) => qc.setQueryData(['conversations', 'detail', conversationId], d),
  });
}

/** Who runs a goal's tasks (D183): a teammate, or null for whoever started it. */
export function useAssignGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, assigneeId }: { id: string; assigneeId: string | null }) =>
      api<Goal>('PUT', `/api/goals/${id}/assignee`, { assigneeId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: goalKeys.all });
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

/** Who runs a task (D183): a teammate, or null for its goal's choice or whoever asked. */
export function useAssignTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, assigneeId }: { id: string; assigneeId: string | null }) =>
      api<Task>('PUT', `/api/tasks/${id}/assignee`, { assigneeId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: goalKeys.all });
    },
  });
}

export function useAcceptProposal(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      messageId,
      proposal,
      assigneeId = null,
      managerPlans = false,
    }: {
      messageId: string;
      proposal: ChatProposal;
      /** Who runs it (D183); null = me. */
      assigneeId?: string | null;
      /** Let the Manager plan the goal instead of using the chat's plan (D183). */
      managerPlans?: boolean;
    }) =>
      api<ConversationDetail>(
        'POST',
        `/api/conversations/${conversationId}/messages/${messageId}/accept`,
        { proposal, assigneeId, managerPlans },
      ),
    onSuccess: (d) => {
      qc.setQueryData(['conversations', 'detail', conversationId], d);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: goalKeys.all });
    },
  });
}

/** Upload one file for a chat message (D71). */
export function useUploadAttachment() {
  return useMutation({
    mutationFn: async (file: File) => {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
        reader.onerror = () => reject(new Error('Could not read the file'));
        reader.readAsDataURL(file);
      });
      return api<Attachment>('POST', '/api/attachments', {
        name: file.name || 'pasted-image.png',
        mime: file.type || 'application/octet-stream',
        data,
      });
    },
  });
}

export function useRenameConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      api<Conversation>('PATCH', `/api/conversations/${id}`, { title }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations'] }),
  });
}

/** Change the AI a chat uses (D96); shown at once, saved in the background. */
export function useSetConversationAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ai }: { id: string; ai: AiChoice }) =>
      api<Conversation>('PATCH', `/api/conversations/${id}`, { ai }),
    onMutate: ({ id, ai }) => {
      qc.setQueryData<ConversationDetail>(['conversations', 'detail', id], (d) =>
        d ? { ...d, conversation: { ...d.conversation, ai } } : d,
      );
    },
    onSettled: (_c, _e, { id }) =>
      qc.invalidateQueries({ queryKey: ['conversations', 'detail', id] }),
  });
}

export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/conversations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations'] }),
  });
}

/* ---------- Server info (D65) ---------- */

export function useServerInfo() {
  const role = useMe().data?.user.role;
  return useQuery({
    // About the server: not for Business people (D218).
    enabled: isBuilder(role),
    queryKey: ['server-info'],
    queryFn: () => api<ServerInfo>('GET', '/api/server-info'),
    staleTime: 60_000,
  });
}

export const LOCAL_ORIGIN = /\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/;

/**
 * The address other machines should use: the page's own address, unless it is localhost, in
 * which case this machine's network address. `reachable` is false when the server only
 * listens on this machine.
 */
export function useShareableOrigin(): { origin: string; local: boolean; reachable: boolean } {
  const info = useServerInfo().data;
  const here = window.location.origin;
  const local = LOCAL_ORIGIN.test(here);
  const network = info?.networkUrls[0];
  return {
    origin: local && network ? network : here,
    local: local && !network,
    reachable: info ? info.reachableFromNetwork || !local : true,
  };
}

/* ---------- Team (D63) ---------- */

export function useTeam() {
  return useQuery({ queryKey: ['team'], queryFn: () => api<Team>('GET', '/api/team') });
}

/** How much of the team's AI each Business person may use (D223). */
export function useSetBusinessMessages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (limit: number | null) =>
      api<Team>('PUT', '/api/team/business-messages', { limit }),
    onSuccess: (team) => qc.setQueryData(['team'], team),
  });
}

/** Who handles a new request (D253). */
export function useSetRequestAssign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assign: RequestAssign) => api<Team>('PUT', '/api/team/request-assign', { assign }),
    onSuccess: (team) => {
      qc.setQueryData(['team'], team);
      void qc.invalidateQueries({ queryKey: ['requests'] });
    },
  });
}

export function useSetClientRequests() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (first: ClientRequests) => api<Team>('PUT', '/api/team/client-requests', { first }),
    onSuccess: (team) => {
      qc.setQueryData(['team'], team);
      void qc.invalidateQueries({ queryKey: ['requests'] });
    },
  });
}

export function useCreateInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { role: UserRole; projectIds: string[] | null; client: string }) =>
      api<CreatedInvite>('POST', '/api/team/invites', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }),
  });
}

export function useRevokeInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/team/invites/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }),
  });
}

export function useSetMemberRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, role }: { id: string; role: UserRole }) =>
      api<Team>('PATCH', `/api/team/members/${id}`, { role }),
    onSuccess: (team) => qc.setQueryData(['team'], team),
  });
}

/** Lead developer: decides on requests; in Business: approver of large ones (D218, D246). */
export function useSetMemberDecides() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, canDecide }: { id: string; canDecide: boolean }) =>
      api<Team>('PATCH', `/api/team/members/${id}`, { canDecide }),
    onSuccess: (team) => qc.setQueryData(['team'], team),
  });
}

/** Which projects a member can open (D217); null: all. */
export function useSetMemberProjects() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, projectIds }: { id: string; projectIds: string[] | null }) =>
      api<Team>('PUT', `/api/team/members/${id}/projects`, { projectIds }),
    onSuccess: (team) => qc.setQueryData(['team'], team),
  });
}

export function useRemoveMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/team/members/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }),
  });
}

export function useInvitePreview(token: string) {
  return useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<InvitePreview>('GET', `/api/invites/${token}`),
    retry: false,
  });
}

export function useAcceptInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ token, input }: { token: string; input: InviteAcceptInput }) =>
      api<Me>('POST', `/api/invites/${token}/accept`, input),
    onSuccess: (me) => {
      queueWelcome();
      qc.setQueryData(keys.me, me);
    },
  });
}

/* ---------- Your profile (D93) ---------- */

/** Every profile change answers with the fresh `me`; teammates' lists show it too. */
function useProfileMutation<V>(fn: (v: V) => Promise<Me>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (me) => {
      qc.setQueryData(keys.me, me);
      void qc.invalidateQueries({ queryKey: ['team'] });
    },
  });
}

export const useUpdateProfile = () =>
  useProfileMutation((input: ProfileInput) => api<Me>('PATCH', '/api/me/profile', input));
export const useSetAvatar = () =>
  useProfileMutation((image: string) => api<Me>('PUT', '/api/me/avatar', { image }));
export function useChangePassword() {
  return useMutation({
    mutationFn: (input: PasswordChange) => api<void>('PUT', '/api/me/password', input),
  });
}
export const useRemoveAvatar = () =>
  useProfileMutation((_: void) => api<Me>('DELETE', '/api/me/avatar'));

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('POST', '/api/auth/logout'),
    onSuccess: () => {
      clearDrafts();
      // Update `me` in place so mounted observers (the auth gate) see the sign-out, then drop
      // all other cached data. Clearing the whole cache would orphan those observers.
      qc.setQueryData(keys.me, null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
    },
  });
}

/* ---------- Projects ---------- */

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => api<Project[]>('GET', '/api/projects'),
  });
}

/**
 * Projects work can start in (D164): without reference-only ones, which other projects' agents
 * only read. For task, chat, goal and automation pickers, filters and counts.
 */
export function useWorkProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => api<Project[]>('GET', '/api/projects'),
    select: (projects: Project[]) => projects.filter((p) => !p.referenceOnly),
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectInput) => api<Project>('POST', '/api/projects', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ProjectUpdateInput }) =>
      api<Project>('PATCH', `/api/projects/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  });
}

/* ---------- What Worklyn knows about a project (D248) ---------- */

/** Starts with "projects", so saving the project refreshes it; an answer in its chat does too. */
/** Logos of the projects you can open (D249): one small answer, shared by every place. */
export function useProjectLogos() {
  return useQuery({
    queryKey: ['project-logos'],
    queryFn: () => api<Record<string, string>>('GET', '/api/project-logos'),
    staleTime: 5 * 60_000,
  });
}

export function useSetProjectLogo(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (image: string | null) =>
      image
        ? api('PUT', `/api/projects/${projectId}/logo`, { image })
        : api('DELETE', `/api/projects/${projectId}/logo`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['project-logos'] }),
  });
}

export function useFoundLogos(projectId: string) {
  return useQuery({
    queryKey: ['projects', projectId, 'found-logos'],
    queryFn: () => api<string[]>('GET', `/api/projects/${projectId}/found-logos`),
  });
}

export function useProjectKnowledge(projectId: string) {
  return useQuery({
    queryKey: ['projects', projectId, 'knowledge'],
    queryFn: () => api<ProjectKnowledge>('GET', `/api/projects/${projectId}/knowledge`),
    refetchInterval: (q) =>
      q.state.data?.reading?.busy || q.state.data?.kitChats.some((c) => c.busy) ? 5_000 : false,
  });
}

/** The UI kit (D254): an AI draws it, someone approves it. */
export function useMakeKit(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: KitStartInput) =>
      api<Conversation>('POST', `/api/projects/${projectId}/kits`, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['projects', projectId, 'knowledge'] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

export function useKitAction(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'remove' }) =>
      action === 'approve'
        ? api('POST', `/api/projects/${projectId}/kits/${id}/approve`, {})
        : api('DELETE', `/api/projects/${projectId}/kits/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId, 'knowledge'] }),
  });
}

export function useStudyProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Conversation>('POST', `/api/projects/${id}/study`, {}),
    onSuccess: (_, id) => {
      void qc.invalidateQueries({ queryKey: ['projects', id, 'knowledge'] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

export function useSaveStudy(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api('PUT', `/api/projects/${projectId}/study`, { text }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId, 'knowledge'] }),
  });
}

/* ---------- Project builder (D162) ---------- */

const setupDone = (qc: ReturnType<typeof useQueryClient>, r: ProjectSetupResult) => {
  void qc.invalidateQueries({ queryKey: keys.projects });
  void qc.invalidateQueries({ queryKey: ['projects', r.project.id, 'harness'] });
  if (r.tasks.length) void qc.invalidateQueries({ queryKey: taskKeys.all });
};

/** Start a project from nothing: a new repository on the Worklyn PC. */
export function useStartProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectStartInput) =>
      api<ProjectSetupResult>('POST', '/api/projects/start', input),
    onSuccess: (r) => setupDone(qc, r),
  });
}

/** Set a project up for agents, now or later. */
export function useSetupProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, setup }: { id: string; setup: ProjectSetupInput }) =>
      api<ProjectSetupResult>('POST', `/api/projects/${id}/setup`, setup),
    onSuccess: (r) => setupDone(qc, r),
  });
}

/** What a project's repository has for agents. */
/** Add a project to read: a git URL, a git folder, or any plain folder (D163). */
export function useAddReference() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ReferenceAddInput) =>
      api<{ project: Project; copied: boolean }>('POST', '/api/projects/reference', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  });
}

/** What a new or existing project can start with (D177). */
export function useWorkflows(from: { projectId?: string | null; harnessFrom?: string | null }) {
  const q = new URLSearchParams();
  if (from.projectId) q.set('projectId', from.projectId);
  if (from.harnessFrom) q.set('harnessFrom', from.harnessFrom);
  return useQuery({
    queryKey: ['workflows', from.projectId ?? null, from.harnessFrom ?? null],
    queryFn: () => api<ChatCommand[]>('GET', `/api/workflows?${q.toString()}`),
    staleTime: 60_000,
  });
}

/** The /commands a project's chat can run (D175). */
export function useChatCommands(projectId: string | null) {
  return useQuery({
    queryKey: ['projects', projectId, 'commands'],
    queryFn: () => api<ChatCommand[]>('GET', `/api/projects/${projectId}/commands`),
    enabled: !!projectId,
    staleTime: 60_000,
  });
}

/** What new work can start from (D226). */
export function useProjectBranches(projectId: string | null) {
  return useQuery({
    queryKey: ['projects', projectId, 'branches'],
    queryFn: () => api<ProjectBranches>('GET', `/api/projects/${projectId}/branches`),
    enabled: !!projectId,
    staleTime: 60_000,
    retry: false,
  });
}

export function useProjectHarness(projectId: string | null) {
  return useQuery({
    queryKey: ['projects', projectId, 'harness'],
    queryFn: () => api<ProjectHarnessInfo>('GET', `/api/projects/${projectId}/harness`),
    enabled: !!projectId,
    staleTime: 60_000,
  });
}

/* ---------- Imported harness agents (D59) ---------- */

const harnessKey = (projectId: string) => ['projects', projectId, 'harness-agents'];

export function useHarnessAgents(projectId: string | null) {
  return useQuery({
    queryKey: harnessKey(projectId ?? ''),
    queryFn: () => api<HarnessAgentsResponse>('GET', `/api/projects/${projectId}/harness-agents`),
    enabled: Boolean(projectId),
  });
}

export function useAssignProjectAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ role, input }: { role: AgentRole; input: ProjectAgentInput }) =>
      api<ProjectAgent>('PUT', `/api/projects/${projectId}/agents/${role}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: harnessKey(projectId) }),
  });
}

export function useRemoveProjectAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (role: AgentRole) =>
      api<void>('DELETE', `/api/projects/${projectId}/agents/${role}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: harnessKey(projectId) }),
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/projects/${id}`),
    onSuccess: () => {
      // What it had in the Inbox is gone too (D243).
      void qc.invalidateQueries({ queryKey: automationKeys.inbox });
      return qc.invalidateQueries({ queryKey: keys.projects });
    },
  });
}

/* ---------- Agents ---------- */

export function useAgents() {
  return useQuery({ queryKey: keys.agents, queryFn: () => api<Agent[]>('GET', '/api/agents') });
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AgentCreateInput) => api<Agent>('POST', '/api/agents', input),
    onSuccess: (_agent, input) => {
      void qc.invalidateQueries({ queryKey: keys.agents });
      // Made from an AI draft (D100): its card now shows the agent.
      if (input.fromMessageId) void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

export function useDeleteAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/agents/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.agents }),
  });
}

export function useUpdateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AgentUpdateInput }) =>
      api<Agent>('PATCH', `/api/agents/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.agents }),
  });
}

/* ---------- Tasks & workers ---------- */

export const taskKeys = {
  all: ['tasks'] as const,
  list: (projectId?: string) => ['tasks', 'list', projectId ?? 'all'] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
  events: (id: string) => ['task-events', id] as const,
};

/** One page of tasks (D84); the previous page stays on screen while the next loads. */
export function useTaskPage(filter: {
  status?: string;
  q?: string;
  page: number;
  pageSize: number;
  projectId?: string;
  askedBy?: string;
  /** Only what this agent did (D212). */
  agent?: string;
}) {
  const params = new URLSearchParams({
    limit: String(filter.pageSize),
    offset: String(filter.page * filter.pageSize),
    ...(filter.status && { status: filter.status }),
    ...(filter.q && { q: filter.q }),
    ...(filter.projectId && { projectId: filter.projectId }),
    ...(filter.askedBy && { askedBy: filter.askedBy }),
    ...(filter.agent && { agent: filter.agent }),
  });
  return useQuery({
    queryKey: [...taskKeys.all, 'page', params.toString()],
    queryFn: () => api<TaskPage>('GET', `/api/tasks/page?${params.toString()}`),
    placeholderData: keepPreviousData,
  });
}

/** Work tasks per status (D84): cheap counts for the sidebar. */
export function useTaskCounts(
  filter: { projectId?: string; askedBy?: string; agent?: string } = {},
) {
  const params = new URLSearchParams({
    ...(filter.projectId && { projectId: filter.projectId }),
    ...(filter.askedBy && { askedBy: filter.askedBy }),
    ...(filter.agent && { agent: filter.agent }),
  }).toString();
  return useQuery({
    queryKey: [...taskKeys.all, 'counts', params],
    queryFn: () =>
      api<Record<string, number>>('GET', `/api/tasks/counts${params ? `?${params}` : ''}`),
  });
}

/** Who is involved in a task (D108). */
export function useTaskPeople(id: string) {
  return useQuery({
    queryKey: [...taskKeys.all, 'people', id],
    queryFn: () => api<Person[]>('GET', `/api/tasks/${id}/people`),
  });
}

export function useTask(id: string) {
  return useQuery({
    queryKey: taskKeys.detail(id),
    queryFn: () => api<Task>('GET', `/api/tasks/${id}`),
  });
}

export interface TaskEventsData {
  executionId: string | null;
  events: ExecutionEvent[];
}

export function useTaskEvents(id: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: taskKeys.events(id),
    queryFn: () => api<TaskEventsData>('GET', `/api/tasks/${id}/events`),
  });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskInput) => api<Task>('POST', '/api/tasks', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export function useTaskAction(action: 'cancel' | 'retry') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Task>('POST', `/api/tasks/${id}/${action}`),
    onSuccess: (task) => {
      qc.setQueryData(taskKeys.detail(task.id), task);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      if (action === 'retry') void qc.invalidateQueries({ queryKey: taskKeys.events(task.id) });
    },
  });
}

/** Retry a stopped task; onMyMachine runs it on your own machines with your Claude (D83). */
/** Move your task from someone else's machine to yours, keeping its work (D139). */
export function useMoveTaskToMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Task>('POST', `/api/tasks/${id}/move-to-me`),
    onSuccess: (task) => {
      qc.setQueryData(taskKeys.detail(task.id), task);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: taskKeys.events(task.id) });
    },
  });
}

export function useRetryTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, onMyMachine }: { id: string; onMyMachine: boolean }) =>
      api<Task>('POST', `/api/tasks/${id}/retry`, { onMyMachine }),
    onSuccess: (task) => {
      qc.setQueryData(taskKeys.detail(task.id), task);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: taskKeys.events(task.id) });
    },
  });
}

/* ---------- AI (D96) ---------- */

/** Which coding AI the workspace uses and what each machine has. */
export function useAiOverview(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['ai'],
    queryFn: () => api<AiOverview>('GET', '/api/ai'),
    staleTime: 30_000,
  });
}

export function useSetWorkspaceAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (choice: AiChoice) => api<AiOverview>('PUT', '/api/ai', choice),
    onSuccess: (overview) => qc.setQueryData(['ai'], overview),
  });
}

/** Whether quick tasks run on each AI's fastest model (D107). */
export function useSetQuickFast() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => api<AiOverview>('PUT', '/api/ai/quick', { enabled }),
    onSuccess: (overview) => qc.setQueryData(['ai'], overview),
  });
}

/** Pick the AI and model for a task's next runs. */
export function useSetTaskAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ai }: { id: string; ai: AiChoice }) =>
      api<Task>('PUT', `/api/tasks/${id}/ai`, { ai }),
    onSuccess: (task) => {
      qc.setQueryData(taskKeys.detail(task.id), task);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

/** Usage (D131) since an instant: yours, or the team's (owners). */
export function useUsage(since: string, view: 'me' | 'team') {
  const tzOffset = -new Date().getTimezoneOffset();
  return useQuery({
    queryKey: ['usage', since, view],
    queryFn: () =>
      api<Usage>(
        'GET',
        `/api/usage?since=${encodeURIComponent(since)}&tzOffset=${tzOffset}&view=${view}`,
      ),
    staleTime: 30_000,
  });
}

/**
 * Plan limits (D199): what was read last shows at once; while this is on screen the machines are
 * asked again every minute, and `refresh` asks now.
 */
export function usePlanLimits(view: 'me' | 'team') {
  const qc = useQueryClient();
  const last = useQuery({
    queryKey: ['plan-limits', view],
    queryFn: () => api<PlanLimits>('GET', `/api/usage/limits?view=${view}`),
    staleTime: 30_000,
  });
  const asked = useQuery({
    queryKey: ['plan-limits-refresh', view],
    queryFn: async () => {
      const limits = await api<PlanLimits>('POST', `/api/usage/limits/refresh?view=${view}`);
      qc.setQueryData(['plan-limits', view], limits);
      return Date.now();
    },
    staleTime: 20_000,
    refetchInterval: 60_000,
    retry: false,
  });
  return { last, refresh: () => void asked.refetch(), refreshing: asked.isFetching };
}

/** Where a project lives, to clone it yourself (D132). */
export function useProjectSource(projectId: string) {
  return useQuery({
    queryKey: ['project-source', projectId],
    queryFn: () => api<ProjectSource>('GET', `/api/projects/${projectId}/source`),
    staleTime: 5 * 60_000,
  });
}

/** "I already have it": your worker checks the folder is a clone of the project (D132). */
export function useCheckMyFolder() {
  return useMutation({
    mutationFn: ({ projectId, folder }: { projectId: string; folder: string }) =>
      api<MyFolder>('POST', `/api/projects/${projectId}/my-folder/check`, { folder }),
  });
}

/** "Get a copy here": your worker clones the project from the Worklyn server (D132). */
export function useCloneMyFolder() {
  return useMutation({
    mutationFn: ({
      projectId,
      parent,
      name,
    }: {
      projectId: string;
      parent: string;
      name: string;
    }) => api<MyFolder>('POST', `/api/projects/${projectId}/my-folder/clone`, { parent, name }),
  });
}

export function useWorkers() {
  return useQuery({ queryKey: ['workers'], queryFn: () => api<Worker[]>('GET', '/api/workers') });
}

/* ---------- Goals ---------- */

/** Put a task's branch into your folder (D77, D127); `folder` = your own clone. */
export function useTryTask() {
  return useMutation({
    mutationFn: ({ id, folder }: { id: string; folder: string | null }) =>
      api<TryResult>('POST', `/api/tasks/${id}/try`, { folder }),
  });
}

/** Open a pull request for one task (D77). */
export function useTaskPullRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Task>('POST', `/api/tasks/${id}/pull-request`),
    onSuccess: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

/** An accepted task outside a goal, into the main branch (D257). */
export function useMergeTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Task>('POST', `/api/tasks/${id}/merge`),
    onSettled: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

/** Delete a task or a goal made by mistake (D74). */
export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/tasks/${id}`),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: taskKeys.detail(id) });
      return qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

export function useDeleteGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/goals/${id}`),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: goalKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      return qc.invalidateQueries({ queryKey: goalKeys.all });
    },
  });
}

export const goalKeys = {
  all: ['goals'] as const,
  detail: (id: string) => ['goals', id] as const,
};

export function useGoals() {
  return useQuery({ queryKey: goalKeys.all, queryFn: () => api<Goal[]>('GET', '/api/goals') });
}

/** One page of goals, newest activity first (D248). */
export function useGoalPage(filter: { page: number; pageSize: number; projectId: string }) {
  const params = new URLSearchParams({
    limit: String(filter.pageSize),
    offset: String(filter.page * filter.pageSize),
    ...(filter.projectId && { projectId: filter.projectId }),
  }).toString();
  return useQuery({
    queryKey: [...goalKeys.all, 'page', params],
    queryFn: () => api<GoalPage>('GET', `/api/goals/page?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useGoal(id: string) {
  return useQuery({
    queryKey: goalKeys.detail(id),
    queryFn: () => api<Goal>('GET', `/api/goals/${id}`),
  });
}

export function useCreateGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: GoalInput) => api<Goal>('POST', '/api/goals', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: goalKeys.all }),
  });
}

function useGoalMutation<V>(fn: (vars: V) => Promise<Goal>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (goal) => {
      qc.setQueryData(goalKeys.detail(goal.id), goal);
      void qc.invalidateQueries({ queryKey: goalKeys.all });
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

export const useApprovePlan = () =>
  useGoalMutation(({ id, plan, autoMerge }: { id: string; plan?: Plan; autoMerge?: boolean }) =>
    api<Goal>('POST', `/api/goals/${id}/approve`, {
      ...(plan && { plan }),
      ...(autoMerge !== undefined && { autoMerge }),
    }),
  );

/* Changing a running goal (D102): tasks that have not started, and auto-merge. */
export const useAddGoalTask = () =>
  useGoalMutation(({ id, task }: { id: string; task: GoalTaskInput }) =>
    api<Goal>('POST', `/api/goals/${id}/tasks`, task),
  );

export const useUpdateGoalTask = () =>
  useGoalMutation(({ id, taskId, patch }: { id: string; taskId: string; patch: GoalTaskUpdate }) =>
    api<Goal>('PATCH', `/api/goals/${id}/tasks/${taskId}`, patch),
  );

export const useRemoveGoalTask = () =>
  useGoalMutation(({ id, taskId }: { id: string; taskId: string }) =>
    api<Goal>('DELETE', `/api/goals/${id}/tasks/${taskId}`),
  );

/** Tokens a goal may use before it stops and asks (D263). */
export const useSetGoalTokenLimit = () =>
  useGoalMutation(({ id, tokenLimit }: { id: string; tokenLimit: number | null }) =>
    api<Goal>('PATCH', `/api/goals/${id}`, { tokenLimit }),
  );

/** QA's findings go to a developer, then QA looks again (D261). */
export const useRepairFindings = () =>
  useGoalMutation((taskId: string) => api<Goal>('POST', `/api/tasks/${taskId}/repair`));

export const useSetGoalAutoMerge = () =>
  useGoalMutation(({ id, autoMerge }: { id: string; autoMerge: boolean }) =>
    api<Goal>('PATCH', `/api/goals/${id}`, { autoMerge }),
  );

/** Put the whole goal branch in a local project's folder (D85). */
/** Put a goal's branch into your folder (D85, D127); `folder` = your own clone. */
export function useTryGoal() {
  return useMutation({
    mutationFn: ({ id, folder }: { id: string; folder: string | null }) =>
      api<TryResult>('POST', `/api/goals/${id}/try`, { folder }),
  });
}

export const useRegeneratePlan = () =>
  useGoalMutation(({ id, feedback }: { id: string; feedback: string }) =>
    api<Goal>('POST', `/api/goals/${id}/regenerate`, { feedback }),
  );

export function useAcceptTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Task>('POST', `/api/tasks/${id}/accept`),
    onSuccess: (task) => {
      qc.setQueryData(taskKeys.detail(task.id), task);
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: goalKeys.all });
    },
  });
}

/* ---------- Review loop ---------- */

export function useApprovals() {
  return useQuery({
    queryKey: ['approvals'],
    queryFn: () => api<Approval[]>('GET', '/api/approvals'),
  });
}

function useReviewInvalidation() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: taskKeys.all });
    void qc.invalidateQueries({ queryKey: goalKeys.all });
    void qc.invalidateQueries({ queryKey: ['approvals'] });
  };
}

export function useReworkTask() {
  const invalidate = useReviewInvalidation();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & ReworkInput) =>
      api<Task>('POST', `/api/tasks/${id}/rework`, input),
    onSuccess: invalidate,
  });
}

/** Whether a finished goal still merges cleanly (D249). */
export function useShipCheck(goalId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: [...goalKeys.detail(goalId), 'ship-check'],
    queryFn: () => api<ShipCheck>('GET', `/api/goals/${goalId}/ship-check`),
    staleTime: 20_000,
    refetchOnWindowFocus: true,
  });
}

export const useResolveConflicts = () =>
  useGoalMutation((id: string) => api<Goal>('POST', `/api/goals/${id}/resolve`));

/** The request this work was started for, with its agreed draft (D249). */
export function useWorkRequest(work: { taskId?: string; goalId?: string }) {
  const query = new URLSearchParams(work).toString();
  return useQuery({
    queryKey: ['requests', 'work', query],
    queryFn: () => api<{ request: WorkRequest | null }>('GET', `/api/work-request?${query}`),
    staleTime: 60_000,
  });
}

export function useShipGoal() {
  const invalidate = useReviewInvalidation();
  return useMutation({
    mutationFn: ({ id, push }: { id: string; push: boolean }) =>
      api<Goal>('POST', `/api/goals/${id}/ship`, { push }),
    onSuccess: invalidate,
    onError: invalidate,
  });
}

export function usePushGoal() {
  const invalidate = useReviewInvalidation();
  return useMutation({
    mutationFn: ({ id, ref }: { id: string; ref: 'default' | 'goal' }) =>
      api<Goal>('POST', `/api/goals/${id}/push`, { ref }),
    onSuccess: invalidate,
  });
}

/** Ship as a pull request (D64): push the goal branch and open a PR. */
export function useOpenPullRequest() {
  const invalidate = useReviewInvalidation();
  return useMutation({
    mutationFn: (id: string) => api<Goal>('POST', `/api/goals/${id}/pull-request`),
    onSuccess: invalidate,
  });
}

/* ---------- Worker enrollment ---------- */

export function useCreateWorker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WorkerInput) => api<EnrolledWorker>('POST', '/api/workers', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workers'] }),
  });
}

export function useUpdateWorker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: WorkerUpdateInput }) =>
      api<Worker>('PATCH', `/api/workers/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workers'] }),
  });
}

export function useRevokeWorker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/workers/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['workers'] }),
  });
}

/* ---------- Integrations ---------- */

export function useFlowSettings() {
  return useQuery({
    queryKey: ['integrations', 'flow'],
    queryFn: () => api<FlowSettings>('GET', '/api/integrations/flow'),
    refetchInterval: 15_000,
  });
}

export function useSaveFlowSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: FlowSettingsInput) =>
      api<FlowSettings>('PUT', '/api/integrations/flow', input),
    onSuccess: (s) => qc.setQueryData(['integrations', 'flow'], s),
  });
}

/** "Connect with Flow": get Flow's sign-in page, then the browser goes there. */
export function useStartFlowOAuth() {
  return useMutation({
    mutationFn: (url: string) =>
      api<{ authorizationUrl: string }>('POST', '/api/integrations/flow/oauth/start', { url }),
  });
}

/** Whether agents may make changes in Flow (D112): one workspace setting. */
export function useSetFlowChanges() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (allowChanges: boolean) =>
      api<FlowSettings>('PUT', '/api/integrations/flow/permissions', { allowChanges }),
    onSuccess: (s) => qc.setQueryData(['integrations', 'flow'], s),
  });
}

export function useDisconnectFlow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('DELETE', '/api/integrations/flow'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['integrations', 'flow'] }),
  });
}

export function useSyncFlowNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ ok: boolean }>('POST', '/api/integrations/flow/sync'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['integrations', 'flow'] });
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

/* ---------- Connectors (D92) ---------- */

const connectorKey = ['connectors'] as const;

export function useConnectors() {
  return useQuery({
    queryKey: connectorKey,
    queryFn: () => api<Connector[]>('GET', '/api/connectors'),
  });
}

/** Replace one connector in the cached list (or add it). */
function putConnector(qc: ReturnType<typeof useQueryClient>, c: Connector) {
  qc.setQueryData<Connector[]>(connectorKey, (list = []) =>
    list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? c : x)) : [...list, c],
  );
}

export function useAddConnector() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ConnectorInput) => api<Connector>('POST', '/api/connectors', input),
    onSuccess: (c) => putConnector(qc, c),
  });
}

export function useStartConnectorOAuth() {
  return useMutation({
    mutationFn: (input: ConnectorOAuthStart) =>
      api<{ authorizationUrl: string }>('POST', '/api/connectors/oauth/start', input),
  });
}

export function useUpdateConnector() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ConnectorUpdate }) =>
      api<Connector>('PATCH', `/api/connectors/${id}`, input),
    // Switches move at once; a failure puts them back.
    onMutate: async ({ id, input }) => {
      await qc.cancelQueries({ queryKey: connectorKey });
      const before = qc.getQueryData<Connector[]>(connectorKey);
      qc.setQueryData<Connector[]>(connectorKey, (list = []) =>
        list.map((c) => (c.id === id ? { ...c, ...input } : c)),
      );
      return { before };
    },
    onError: (_err, _vars, ctx) => qc.setQueryData(connectorKey, ctx?.before),
    onSuccess: (c) => putConnector(qc, c),
  });
}

export function useCheckConnector() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Connector>('POST', `/api/connectors/${id}/check`),
    onSuccess: (c) => putConnector(qc, c),
  });
}

export function useRemoveConnector() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/connectors/${id}`),
    onSuccess: (_r, id) =>
      qc.setQueryData<Connector[]>(connectorKey, (list = []) => list.filter((c) => c.id !== id)),
  });
}

/* ---------- Automations and the Inbox (D110) ---------- */

export const automationKeys = {
  all: ['automations'] as const,
  inbox: ['inbox'] as const,
};

export function useAutomations() {
  return useQuery({
    queryKey: automationKeys.all,
    queryFn: () => api<Automation[]>('GET', '/api/automations'),
  });
}

/** One page of an automation's runs (D259); its newest are in the list already. */
export function useAutomationRuns(id: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [...automationKeys.all, id, 'runs', page, pageSize],
    queryFn: () =>
      api<AutomationRunPage>(
        'GET',
        `/api/automations/${id}/runs?limit=${pageSize}&offset=${page * pageSize}`,
      ),
    placeholderData: keepPreviousData,
  });
}

export function useSaveAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string | null;
      input: AutomationCreateInput | AutomationUpdate;
    }) =>
      id
        ? api<Automation>('PATCH', `/api/automations/${id}`, input)
        : api<Automation>('POST', '/api/automations', input),
    onSuccess: (saved) => {
      qc.setQueryData<Automation[]>(automationKeys.all, (list) =>
        list
          ? list.some((a) => a.id === saved.id)
            ? list.map((a) => (a.id === saved.id ? saved : a))
            : [saved, ...list]
          : list,
      );
      void qc.invalidateQueries({ queryKey: automationKeys.all });
    },
  });
}

export function useDeleteAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/automations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
  });
}

export function useRunAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Automation>('POST', `/api/automations/${id}/run`),
    onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
  });
}

/** The tools a flow may call in a connected service (D116). */
export function useServiceTools(serviceId: string | null) {
  return useQuery({
    queryKey: ['connectors', serviceId, 'tools'],
    queryFn: () =>
      api<{ name: string; description: string; readOnly: boolean; args: string[] }[]>(
        'GET',
        `/api/connectors/${serviceId}/tools`,
      ),
    enabled: !!serviceId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Approve or decline a flow's waiting step (D116). */
export function useDecideRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, approve }: { runId: string; approve: boolean }) =>
      api<Automation>('POST', `/api/automations/runs/${runId}/decision`, { approve }),
    onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
  });
}

/** A new webhook secret for an automation (D115), shown once. */
export function useNewWebhookSecret() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ secret: string }>('POST', `/api/automations/${id}/webhook-secret`),
    onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
  });
}

/** Your Inbox, a page at a time; the counts are on the first page (D204). */
export function useInbox(view: InboxView) {
  return useInfiniteQuery({
    queryKey: [...automationKeys.inbox, view],
    queryFn: ({ pageParam }) =>
      api<Inbox>(
        'GET',
        `/api/inbox?${new URLSearchParams({ view, ...(pageParam && { before: pageParam }) })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    staleTime: 30_000,
    // A client's Inbox is theirs (D225).
    enabled: !seen,
  });
}

export function useMarkInboxRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => api<void>('POST', '/api/inbox/read', ids ? { ids } : {}),
    onMutate: (ids) => {
      // Read at once; the server catches up.
      const now = new Date().toISOString();
      qc.setQueriesData<InfiniteData<Inbox>>(
        { queryKey: automationKeys.inbox },
        (inbox) =>
          inbox && {
            ...inbox,
            pages: inbox.pages.map((page) => ({
              ...page,
              items: page.items.map((n) =>
                !n.readAt && (!ids || ids.includes(n.id)) ? { ...n, readAt: now } : n,
              ),
              ...(!ids && { unread: 0, needsYou: 0 }),
            })),
          },
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: automationKeys.inbox }),
  });
}

/* ---------- Telegram (D119) ---------- */

export function useTelegram(waiting = false) {
  return useQuery({
    queryKey: ['telegram'],
    queryFn: () => api<TelegramStatus>('GET', '/api/telegram'),
    // While a link waits for Start in Telegram, look again often.
    refetchInterval: waiting ? 2_000 : 30_000,
  });
}

export function useConnectTelegram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => api<TelegramStatus>('PUT', '/api/telegram/bot', { token }),
    onSuccess: (s) => qc.setQueryData(['telegram'], s),
  });
}

export function useDisconnectTelegram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('DELETE', '/api/telegram/bot'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['telegram'] }),
  });
}

export function useLinkTelegram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ url: string }>('POST', '/api/telegram/link'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['telegram'] }),
  });
}

export function useTelegramSend() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (send: TelegramSend) =>
      api<TelegramStatus>('PATCH', '/api/telegram/link', { send }),
    onSuccess: (s) => qc.setQueryData(['telegram'], s),
  });
}

export function useUnlinkTelegram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('DELETE', '/api/telegram/link'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['telegram'] }),
  });
}

/* ---------- Project secrets (D147) ---------- */

export function useProjectSecrets(projectId: string | undefined) {
  return useQuery({
    queryKey: ['projects', projectId, 'secrets'],
    queryFn: () => api<ProjectSecret[]>('GET', `/api/projects/${projectId}/secrets`),
    enabled: !!projectId,
  });
}

export function useSetProjectSecret(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, value }: { name: string; value: string }) =>
      api<null>('PUT', `/api/projects/${projectId}/secrets/${encodeURIComponent(name)}`, { value }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId, 'secrets'] }),
  });
}

export function useDeleteProjectSecret(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api<null>('DELETE', `/api/projects/${projectId}/secrets/${encodeURIComponent(name)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', projectId, 'secrets'] }),
  });
}

/** Approve a proposed plan (D155): the agent then does the work. */
export function useApproveTaskPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      api<Task>('POST', `/api/tasks/${id}/approve-plan`, { note: note ?? '' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
    },
  });
}

/** Changes from chat (D169): what a chat may change in Flow and the connected services. */
export function useChatChanges() {
  return useQuery({
    queryKey: ['settings', 'chat-changes'],
    queryFn: () => api<{ chatChanges: ChatChanges }>('GET', '/api/settings/chat-changes'),
  });
}

export function useSetChatChanges() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (chatChanges: ChatChanges) =>
      api<{ chatChanges: ChatChanges }>('PUT', '/api/settings/chat-changes', { chatChanges }),
    onSuccess: (s) => qc.setQueryData(['settings', 'chat-changes'], s),
  });
}

/* ---------- Shadow clone (D185) ---------- */

export function useClone() {
  return useQuery({
    queryKey: ['me', 'clone'],
    queryFn: () => api<Clone>('GET', '/api/me/clone'),
  });
}

export function useUpdateClone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CloneInput) => api<Clone>('PUT', '/api/me/clone', input),
    onSuccess: (c) => qc.setQueryData(['me', 'clone'], c),
  });
}

/** The clone review of a task's latest attempt; refreshed with the task. */
export function useCloneReview(taskId: string) {
  return useQuery({
    queryKey: ['tasks', 'clone-review', taskId],
    queryFn: () => api<CloneReview | null>('GET', `/api/tasks/${taskId}/clone-review`),
  });
}

/** "Use this answer" (D186): answer the agent with your clone's suggestion. */
export function useUseCloneAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api<{ ok: true }>('POST', `/api/tasks/${taskId}/clone-review/use`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: taskKeys.all });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      void qc.invalidateQueries({ queryKey: ['me', 'clone'] });
    },
  });
}
