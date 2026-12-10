import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Addresses Worklyn never calls on someone's behalf: link-local ranges, where cloud servers
 * answer with their own credentials (169.254.169.254 and friends), and "this network". Other
 * private addresses stay allowed, since integrations like Flow may run on the team's network.
 */
export function isForbiddenAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^::ffff:/, '');
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number) as [number, number];
    return (
      a === 0 || (a === 169 && b === 254) || (a === 100 && b === 100 && v === '100.100.100.200')
    );
  }
  return v === '::' || /^fe[89ab][0-9a-f]:/.test(v) || v.startsWith('fd00:ec2:');
}

async function assertAllowedUrl(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Only http(s) addresses are allowed, not ${url.protocol}`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.some(isForbiddenAddress)) {
    throw new Error(`${url.hostname} points to an address Worklyn doesn't call`);
  }
}

/**
 * fetch for addresses people type in (integration servers) and for what those servers point
 * to (sign-in servers): refuses link-local and metadata addresses, also after redirects.
 */
export const guardedFetch: typeof fetch = async (input, init) => {
  let url = new URL(input instanceof Request ? input.url : String(input));
  for (let hops = 0; hops < 5; hops++) {
    await assertAllowedUrl(url);
    const res = await fetch(input instanceof Request && hops === 0 ? input : url, {
      ...init,
      redirect: 'manual',
    });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    url = new URL(location, url);
  }
  throw new Error('Too many redirects');
};
