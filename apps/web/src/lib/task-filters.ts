/** Task status groups (D84): the Tasks page tabs and the sidebar counters share them. */
export const TASK_FILTERS = [
  { key: 'all', label: 'All', statuses: '' },
  { key: 'running', label: 'Running', statuses: 'running,ready,pending' },
  { key: 'review', label: 'Needs review', statuses: 'review' },
  { key: 'blocked', label: 'Blocked', statuses: 'failed,merge_conflict' },
  { key: 'done', label: 'Done', statuses: 'merged,accepted' },
  { key: 'cancelled', label: 'Cancelled', statuses: 'cancelled' },
] as const;
