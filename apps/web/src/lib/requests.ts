import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AskingSettings,
  AskingSettingsInput,
  Conversation,
  DraftListItem,
  FollowUpInput,
  Request,
  RequestActionInput,
  RequestFormInput,
  RequestProject,
  RequestSummary,
  SendPartsInput,
  SendRequestInput,
} from '@worklyn/shared';
import { api } from '@/lib/api';

/** Requests from people who don't build (D218). */
export function useRequests() {
  return useQuery({
    queryKey: ['requests', 'list'],
    queryFn: () => api<RequestSummary[]>('GET', '/api/requests'),
    staleTime: 30_000,
    // How far the work is changes without a word about the request itself (D220).
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'building') ? 20_000 : false),
  });
}

export function useRequest(id: string) {
  return useQuery({
    queryKey: ['requests', 'detail', id],
    queryFn: () => api<Request>('GET', `/api/requests/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'building' ? 20_000 : false),
  });
}

export function useRequestProjects() {
  return useQuery({
    queryKey: ['requests', 'projects'],
    queryFn: () => api<RequestProject[]>('GET', '/api/request-projects'),
  });
}

export function useSendRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendRequestInput) => api<Request>('POST', '/api/requests', input),
    onSuccess: (r) => {
      qc.setQueryData(['requests', 'detail', r.id], r);
      void qc.invalidateQueries({ queryKey: ['requests', 'list'] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

/** Written by hand (D224). */
export function useSendForm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RequestFormInput) => api<Request>('POST', '/api/request-forms', input),
    onSuccess: (r) => {
      qc.setQueryData(['requests', 'detail', r.id], r);
      void qc.invalidateQueries({ queryKey: ['requests', 'list'] });
    },
  });
}

/** A big need as several requests (D221). */
export function useSendParts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendPartsInput) =>
      api<{ ids: string[] }>('POST', '/api/request-parts', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

export function useActOnRequest(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: RequestActionInput) =>
      api<Request>('POST', `/api/requests/${id}/act`, action),
    onSuccess: (r) => {
      qc.setQueryData(['requests', 'detail', id], r);
      void qc.invalidateQueries({ queryKey: ['requests', 'list'] });
    },
    // Someone else decided first: show what it is now.
    onError: () => void qc.invalidateQueries({ queryKey: ['requests'] }),
  });
}

/** Something to fix or change once it is done (D227). */
export function useFollowUp(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: FollowUpInput) =>
      api<Request>('POST', `/api/requests/${id}/follow-ups`, input),
    onSuccess: (r) => {
      qc.setQueryData(['requests', 'detail', r.id], r);
      void qc.invalidateQueries({ queryKey: ['requests', 'detail', id] });
      void qc.invalidateQueries({ queryKey: ['requests', 'list'] });
    },
  });
}

/** For good (D225). */
export function useDeleteRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/requests/${id}`),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: ['requests', 'detail', id] });
      void qc.invalidateQueries({ queryKey: ['requests', 'list'] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: () => void qc.invalidateQueries({ queryKey: ['requests'] }),
  });
}

/** "This is what I mean" (D219). */
export function useConfirmDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('POST', `/api/request-drafts/${id}/confirm`, {}),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['conversations', 'detail'] }),
        qc.invalidateQueries({ queryKey: ['conversations', 'drafts'] }),
      ]),
  });
}

/** The draft with its earlier versions; its chat stays (D247). */
export function useDeleteDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/api/request-drafts/${id}`),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['conversations', 'detail'] }),
        qc.invalidateQueries({ queryKey: ['conversations', 'drafts'] }),
      ]),
  });
}

/** My drafts, one per chat (D220). */
export function useDrafts() {
  return useQuery({
    queryKey: ['conversations', 'drafts'],
    queryFn: () => api<DraftListItem[]>('GET', '/api/request-drafts'),
  });
}

/** A developer's own chat about a request (D220). */
export function useDiscussRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Conversation>('POST', `/api/requests/${id}/discuss`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations', 'list'] }),
  });
}

const asking = ['me', 'asking'];

export function useAskingSettings() {
  return useQuery({
    queryKey: asking,
    queryFn: () => api<AskingSettings>('GET', '/api/me/asking'),
  });
}

export function useSetAskingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AskingSettingsInput) =>
      api<AskingSettings>('PATCH', '/api/me/asking', input),
    onSuccess: (now) => qc.setQueryData(asking, now),
  });
}

export function useStopAnswer() {
  return useMutation({
    mutationFn: (id: string) => api<void>('POST', `/api/conversations/${id}/stop`, {}),
  });
}
