import { installKind, updateSteps, WORKLYN_VERSION } from '@worklyn/shared';

/** "A newer Worklyn is out" (D188), with the update command for how this one was started. */
export function updateNotice(latest: string, script = process.argv[1] ?? ''): string[] {
  return [
    `Worklyn v${latest} is out (this is v${WORKLYN_VERSION}). What's new: https://www.worklyn.team/changelog`,
    `Update: ${updateSteps(installKind(script, process.env))}. Your data is kept.`,
  ];
}
