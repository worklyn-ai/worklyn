import type { ResetHere } from '@worklyn/server';

/** Why nothing was reset (D251). */
export const notChecked = (why: 'no' | 'unable') =>
  why === 'no'
    ? 'This computer did not confirm that it is you. Nothing was changed.'
    : 'This computer could not ask for your password, so nothing was changed. On Linux you can run it as root instead, with WORKLYN_DATA_DIR set to Worklyn’s folder.';

/** What `worklyn reset-password` says (D250). The link's secret is after the #, as for setup. */
export function resetText(
  result: ResetHere,
  at: { origin: string; running: boolean; dataDir: string; cli: string },
): { ok: boolean; lines: string[] } {
  switch (result.kind) {
    case 'made':
      return {
        ok: true,
        lines: [
          `New password for ${result.name} (${result.email})`,
          '',
          `  ${at.origin}/#reset=${result.reset.token}`,
          '',
          ...(at.running ? [] : [`Worklyn is not running: start it first (${at.cli}).`]),
          'Open this link and choose the new password. It works once, for 15 minutes.',
          'They are then signed out everywhere. Keep the link to yourself.',
        ],
      };
    case 'who':
      return {
        ok: false,
        lines: [
          'Say whose password, by their email:',
          `  ${at.cli} reset-password <email>`,
          `Owners here: ${result.owners.join(', ')}`,
        ],
      };
    case 'no_data':
      return {
        ok: false,
        lines: [
          `There is no Worklyn account in ${at.dataDir}.`,
          'If its data is in another folder, set WORKLYN_DATA_DIR to that folder first.',
        ],
      };
    case 'old_data':
      return {
        ok: false,
        lines: ['The Worklyn that runs here is older. Update and start it once, then try again.'],
      };
  }
}
