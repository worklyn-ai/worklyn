import { describe, expect, it } from 'vitest';
import { canAutoUpdateFrom, serverFolder } from './self-update.js';

describe('canAutoUpdateFrom', () => {
  it('allows HTTPS servers and this machine', () => {
    expect(canAutoUpdateFrom(new URL('https://worklyn.example.com'), {})).toBe(true);
    expect(canAutoUpdateFrom(new URL('http://localhost:5690'), {})).toBe(true);
    expect(canAutoUpdateFrom(new URL('http://127.0.0.1:5690'), {})).toBe(true);
  });

  it('refuses plain HTTP to another machine unless explicitly allowed', () => {
    const lan = new URL('http://192.168.1.20:5690');
    expect(canAutoUpdateFrom(lan, {})).toBe(false);
    expect(canAutoUpdateFrom(lan, { WORKLYN_ALLOW_HTTP_UPDATES: '1' })).toBe(true);
  });
});

describe('one update folder per server (D140)', () => {
  it('names the folder after the server address', () => {
    expect(serverFolder('http://192.168.178.58:5690')).toBe('192.168.178.58_5690');
    expect(serverFolder('https://worklyn.example.com')).toBe('worklyn.example.com_443');
    expect(serverFolder('http://[::1]:5690')).toBe('___1__5690');
    expect(serverFolder('not a url')).toBe('server');
  });
});
