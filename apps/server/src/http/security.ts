import type { FastifyInstance, FastifyRequest } from 'fastify';

/**
 * Browser hardening for every response:
 * - no framing (stops clickjacking of Approve / Merge / Add worker),
 * - a strict Content-Security-Policy (only Worklyn's own scripts, no plugins, no <base>),
 * - no MIME sniffing, no Referer to other sites, HSTS when served over HTTPS.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // React and Motion set inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  // Agent photos and image previews (data: and blob: URLs made in the page).
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    // A draft (D219) is shown in a locked frame of the app itself.
    if (!reply.hasHeader('X-Frame-Options')) reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', CSP);
    if (request.protocol === 'https') {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });
}

/** "Host: example.com:5690" → "example.com"; "[::1]:5690" → "::1". */
export function hostnameOf(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(1, end) : null;
  }
  const colon = h.lastIndexOf(':');
  return colon > 0 && h.indexOf(':') === colon ? h.slice(0, colon) : h;
}

/**
 * Refuse requests whose Host header is not one of this server's own names. This blocks DNS
 * rebinding: a web page on evil.example that re-points its name at 127.0.0.1 can otherwise
 * talk to a local Worklyn as if it were same-origin (and, before setup, claim the owner
 * account and run agents on this machine).
 */
export function registerHostCheck(app: FastifyInstance, allowedHosts: ReadonlySet<string>) {
  app.addHook('onRequest', async (request, reply) => {
    if (isBearerOnly(request.url)) return;
    const host = hostnameOf(request.headers.host);
    if (host && allowedHosts.has(host)) return;
    return reply.code(421).send({
      error: 'unknown_host',
      message:
        'This server does not answer to that address. If you reach Worklyn through another name, add it to WORKLYN_ALLOWED_HOSTS (or set WORKLYN_PUBLIC_URL).',
    });
  });
}

/**
 * Endpoints that only take a bearer credential (workers, agents, the public worker
 * package). A rebinding page has no credential to send, so they don't need the Host check,
 * and workers keep working when they reach the server through another name.
 */
const BEARER_ONLY = [
  /^\/git\//,
  /^\/api\/worker\/ws(\?|$)/,
  /^\/download\//,
  /^\/mcp\//,
  // Automation webhooks (D115): proven by their own secret.
  /^\/hooks\//,
];

export function isBearerOnly(url: string): boolean {
  return BEARER_ONLY.some((re) => re.test(url));
}

/** The names this server answers to: this machine, the bind address and configured names. */
export function allowedHostsFor(opts: {
  host: string;
  lanAddresses: string[];
  machineName: string;
  publicUrl?: string | undefined;
  extra: string[];
}): Set<string> {
  const hosts = new Set(['localhost', '127.0.0.1', '::1']);
  const add = (h: string | null | undefined) => {
    const name = h
      ?.trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    if (name) hosts.add(name);
  };
  if (opts.host === '0.0.0.0' || opts.host === '::') {
    opts.lanAddresses.forEach(add);
    add(opts.machineName);
    add(`${opts.machineName}.local`);
  } else {
    add(opts.host);
  }
  if (opts.publicUrl) add(new URL(opts.publicUrl).hostname);
  opts.extra.forEach(add);
  return hosts;
}

/**
 * The origin people reach this server on, for links that leave and come back (sign-in
 * redirects): WORKLYN_PUBLIC_URL when set, otherwise the address of this request. The Host
 * check and the same-origin check (auth-plugin) make sure that address is one of ours.
 */
export function publicOrigin(request: FastifyRequest, publicUrl?: string): string {
  if (publicUrl) return publicUrl;
  return `${request.protocol}://${request.host}`;
}
