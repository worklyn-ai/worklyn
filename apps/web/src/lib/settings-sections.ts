/** Settings' pages (D198), by their address: /settings/<id>. */
export const SETTINGS_SECTIONS = [
  'ai',
  'quick-tasks',
  'team',
  'integrations',
  'chat-changes',
  'storage',
  'clone',
  'telegram',
  'notifications',
  'ai-tools',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Where an address from before Settings had pages belongs, or null when it is fine: the AI
 * section's anchor, and services' sign-in pages, which come back to /settings?flow=…
 */
export function movedSettings(section: string | undefined, search: string, hash: string) {
  if (section) {
    return (SETTINGS_SECTIONS as readonly string[]).includes(section) ? null : '/settings';
  }
  if (hash === '#ai') return '/settings/ai';
  const params = new URLSearchParams(search);
  const back = ['flow', 'flow_error', 'connector', 'connector_error'].some((k) => params.has(k));
  return back ? `/settings/integrations${search}` : null;
}
