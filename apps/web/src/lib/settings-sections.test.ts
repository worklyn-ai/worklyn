import { describe, expect, it } from 'vitest';
import { movedSettings } from './settings-sections';

describe('old settings addresses (D198)', () => {
  it('go to the page that now has them', () => {
    expect(movedSettings(undefined, '', '#ai')).toBe('/settings/ai');
    expect(movedSettings(undefined, '?flow=connected', '')).toBe(
      '/settings/integrations?flow=connected',
    );
    expect(movedSettings(undefined, '?connector_error=No%20access', '')).toBe(
      '/settings/integrations?connector_error=No%20access',
    );
    expect(movedSettings('nope', '', '')).toBe('/settings');
  });
  it('leaves the others alone', () => {
    expect(movedSettings(undefined, '', '')).toBeNull();
    expect(movedSettings('integrations', '?flow=connected', '')).toBeNull();
  });
});
