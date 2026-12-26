import { describe, expect, it } from 'vitest';
import { repoLabel } from './projects';

describe('repoLabel', () => {
  it('shows a local folder the way its computer writes it', () => {
    expect(repoLabel('file:///C:/projects/my%20app')).toBe('C:\\projects\\my app');
    expect(repoLabel('file:///data/projects/my-app')).toBe('/data/projects/my-app');
  });

  it('shortens git addresses', () => {
    expect(repoLabel('https://github.com/acme/web.git')).toBe('github.com/acme/web');
    expect(repoLabel('git@github.com:acme/web.git')).toBe('github.com/acme/web');
  });
});
