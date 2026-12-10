import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  allowedHostsFor,
  hostnameOf,
  registerHostCheck,
  registerSecurityHeaders,
} from './http/security.js';

async function app() {
  const a = Fastify();
  registerHostCheck(a, new Set(['localhost', '127.0.0.1', 'worklyn.example.com']));
  registerSecurityHeaders(a);
  a.get('/api/x', async () => ({ ok: true }));
  a.get('/git/p/info/refs', async () => 'refs');
  return a;
}

describe('Host check (DNS rebinding)', () => {
  it('answers its own names and refuses others', async () => {
    const a = await app();
    const ok = await a.inject({ url: '/api/x', headers: { host: 'localhost:5690' } });
    expect(ok.statusCode).toBe(200);
    const named = await a.inject({ url: '/api/x', headers: { host: 'WORKLYN.example.com' } });
    expect(named.statusCode).toBe(200);
    const evil = await a.inject({ url: '/api/x', headers: { host: 'evil.example:5690' } });
    expect(evil.statusCode).toBe(421);
    expect(evil.json()).toMatchObject({ error: 'unknown_host' });
  });

  it('lets bearer-only endpoints (workers) through on any name', async () => {
    const a = await app();
    const res = await a.inject({ url: '/git/p/info/refs', headers: { host: '10.0.0.9:5690' } });
    expect(res.statusCode).toBe(200);
  });

  it('parses Host headers', () => {
    expect(hostnameOf('[::1]:5690')).toBe('::1');
    expect(hostnameOf('Example.com:80')).toBe('example.com');
    expect(hostnameOf('example.com')).toBe('example.com');
    expect(hostnameOf(undefined)).toBeNull();
  });

  it('allows LAN names only when listening on every interface', () => {
    const base = { lanAddresses: ['192.168.1.20'], machineName: 'Studio', extra: [] };
    expect([...allowedHostsFor({ ...base, host: '127.0.0.1' })]).not.toContain('192.168.1.20');
    const all = allowedHostsFor({
      ...base,
      host: '0.0.0.0',
      publicUrl: 'https://worklyn.example.com',
      extra: ['proxy.internal'],
    });
    for (const h of [
      '192.168.1.20',
      'studio',
      'studio.local',
      'worklyn.example.com',
      'proxy.internal',
    ]) {
      expect(all.has(h)).toBe(true);
    }
  });
});

describe('Security headers', () => {
  it('forbids framing and inline scripts', async () => {
    const a = await app();
    const res = await a.inject({ url: '/api/x', headers: { host: 'localhost' } });
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
  });
});
