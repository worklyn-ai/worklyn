import { useEffect, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { ExecutionEvent, MyProjectFolders } from '@worklyn/shared';
import { api } from '@/lib/api';

/**
 * Opening a file from the console in your own editor (D125), with the editor's link scheme.
 * Kept per browser: it is about the computer you are looking from.
 */
export type Editor = 'vscode' | 'cursor' | 'idea' | 'webstorm';

export const EDITORS: { id: Editor; name: string }[] = [
  { id: 'vscode', name: 'VS Code' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'idea', name: 'IntelliJ IDEA' },
  { id: 'webstorm', name: 'WebStorm' },
];

const KEY = 'worklyn.editor';
const listeners = new Set<() => void>();

function current(): Editor {
  const saved = localStorage.getItem(KEY);
  return EDITORS.some((e) => e.id === saved) ? (saved as Editor) : 'vscode';
}

export function setEditor(editor: Editor) {
  localStorage.setItem(KEY, editor);
  listeners.forEach((l) => l());
}

export function useEditor(): Editor {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, current);
}

/**
 * Where a project is cloned on this computer (D126), so Ctrl+click opens files in your editor
 * whichever machine ran the task. Kept per browser and per project.
 */
const folderKey = (projectId: string) => `worklyn.projectFolder.${projectId}`;

/** The page's query cache, so a change shows at once everywhere on the page. */
let queryClientRef: QueryClient | null = null;

export function setProjectFolder(projectId: string, folder: string | null) {
  storeLocally(projectId, folder);
  // The page shows it at once; the server confirms it below.
  queryClientRef?.setQueryData<MyProjectFolders>(['me', 'project-folders'], (old) => {
    const next = { ...(old ?? {}) };
    if (folder) next[projectId] = folder;
    else delete next[projectId];
    return next;
  });
  // Saved for this person on the server too, so every browser and address knows it (D134).
  void api('PUT', `/api/projects/${projectId}/my-folder`, { folder })
    .then(() => queryClientRef?.invalidateQueries({ queryKey: ['me', 'project-folders'] }))
    .catch(() => undefined);
}

function storeLocally(projectId: string, folder: string | null) {
  if ((localStorage.getItem(folderKey(projectId)) ?? null) === folder) return;
  if (folder) localStorage.setItem(folderKey(projectId), folder);
  else localStorage.removeItem(folderKey(projectId));
  listeners.forEach((l) => l());
}

/**
 * Where a project is on this person's computer (D126, D134): saved on the server for them, and
 * kept in this browser as a fast copy, so it shows at once and in any browser or address.
 */
export function useProjectFolder(projectId: string | undefined): string | null {
  const queryClient = useQueryClient();
  useEffect(() => {
    queryClientRef = queryClient;
  }, [queryClient]);
  const saved = useQuery({
    queryKey: ['me', 'project-folders'],
    queryFn: () => api<MyProjectFolders>('GET', '/api/me/project-folders'),
    staleTime: 60_000,
  });
  const fromServer = projectId && saved.data ? (saved.data[projectId] ?? null) : undefined;
  // The server's answer wins once it is in (also when another browser changed it).
  useEffect(() => {
    if (projectId && fromServer !== undefined) storeLocally(projectId, fromServer);
  }, [projectId, fromServer]);
  const local = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (projectId ? localStorage.getItem(folderKey(projectId)) : null),
  );
  return fromServer !== undefined ? fromServer : local;
}

/** A folder path as typed or pasted: quotes and trailing slashes removed; null if not absolute. */
export function cleanFolder(raw: string): string | null {
  const folder = raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\\/]+$/, '');
  return isAbsolutePath(folder) || /^[a-zA-Z]:$/.test(folder) ? folder : null;
}

/** The link that opens `file` (absolute, on this computer) at `line` in the editor. */
export function editorUrl(editor: Editor, file: string, line?: number | null): string {
  const path = file.replaceAll('\\', '/');
  switch (editor) {
    case 'vscode':
    case 'cursor':
      // vscode://file/C:/dir/file.ts:12
      return `${editor}://file/${encodeURI(path.replace(/^\//, ''))}${line ? `:${line}` : ''}`;
    case 'idea':
    case 'webstorm':
      return `${editor}://open?file=${encodeURIComponent(path)}${line ? `&line=${line}` : ''}`;
  }
}

/** The folder the agent worked in, from its run log ("Checkout ready: …" or "Worktree …"). */
export function agentFolder(events: ExecutionEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]!.event;
    if (ev.type !== 'log') continue;
    const m = /^(?:Checkout ready|Worktree ready on branch \S+): (.+)$/.exec(ev.text);
    if (m) return m[1]!.trim();
  }
  return null;
}

/** A path as the agent named it, made relative to its folder when it is inside it. */
export function relativeTo(folder: string | null, path: string): string {
  const p = path.replaceAll('\\', '/');
  if (!folder) return p;
  const f = folder.replaceAll('\\', '/').replace(/\/$/, '');
  return p.toLowerCase().startsWith(`${f.toLowerCase()}/`) ? p.slice(f.length + 1) : p;
}

/** Whether a path is absolute (Windows or POSIX), i.e. outside the project as named. */
export const isAbsolutePath = (p: string) => /^([a-zA-Z]:[\\/]|\/)/.test(p);

/**
 * The folder a command ran in, when it starts with `cd <dir> &&` (or `;`): paths in its output
 * are relative to that folder, not the project.
 */
export function commandDir(command: string): string | null {
  const m = /^\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*(?:&&|;)/.exec(command);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/** `path` read from inside `dir` (when `path` is relative). */
export function inDir(dir: string | null, path: string): string {
  if (!dir || isAbsolutePath(path)) return path;
  const clean = path.replaceAll('\\', '/').replace(/^\.\//, '');
  return `${dir.replaceAll('\\', '/').replace(/\/$/, '')}/${clean}`;
}

/**
 * File references in command output: `src/app.ts:12`, `C:\dir\Foo.java:40`, `a/b.tsx(3,5)`.
 * Only paths with a folder and an extension, so ordinary words aren't links.
 */
export const FILE_REF =
  /((?:[a-zA-Z]:[\\/]|\.{0,2}[\\/])?(?:[\w.@-]+[\\/])+[\w.@-]+\.[a-zA-Z][\w]{0,9})(?::(\d+)|\((\d+)(?:,\d+)?\))?/g;
