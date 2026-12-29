export { startWorker, type WorkerHandle, type WorkerOptions } from './worker.js';
export { parseStreamLine } from './claude.js';
export {
  git,
  prepareRepo,
  ensureGoalBranch,
  previewMerge,
  withRepoLock,
  type MergeOutcome,
} from './git.js';
export { commitMessage, runMerge, runPush, runShip } from './runner.js';
export { engineCommandsFromEnv, type EngineCommands } from './engines.js';
export { buildProjectMap, projectLook } from './project-map.js';
export { FolderError, isGitRepo, listFolders } from './folders.js';
export { clearStaleGitLocks, isLockError, STALE_LOCK_MS } from './stale-locks.js';
export { healRepo } from './heal-repo.js';
