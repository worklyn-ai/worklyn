import { describe, expect, it } from 'vitest';
import { catalogEntry, CONNECTOR_CATALOG, CONNECTOR_CATEGORIES } from './connectors.js';

describe('CONNECTOR_CATALOG', () => {
  it('has unique ids and a hosted https endpoint for every preset', () => {
    const ids = CONNECTOR_CATALOG.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of CONNECTOR_CATALOG) {
      expect(CONNECTOR_CATEGORIES).toContain(entry.category);
      expect(entry.url).toMatch(/^https:\/\//);
      expect(entry.auth.length).toBeGreaterThan(0);
      expect(entry.features.length).toBeGreaterThan(0);
    }
  });

  it('includes the PostHog preset with its official MCP server', () => {
    expect(catalogEntry('posthog')).toMatchObject({
      name: 'PostHog',
      category: 'Monitoring',
      url: 'https://mcp.posthog.com/mcp',
      auth: ['oauth'],
    });
  });

  it('includes the Health Vietnam preset with its zero-auth MCP server', () => {
    expect(catalogEntry('health-vietnam')).toMatchObject({
      name: 'Health Vietnam',
      category: 'Docs & knowledge',
      url: 'https://healthvietnam.com/mcp',
      auth: ['none'],
    });
  });
});
