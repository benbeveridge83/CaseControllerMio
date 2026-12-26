// No client secrets, cookies, account identifiers, or matter data are handled here.
export const PORTAL_ORIGIN = 'https://case-controller-mio.vercel.app';
export const PORTAL_HOME = PORTAL_ORIGIN + '/?client-portal=1';
const token = /^[a-f0-9]{64}$/i;
const providers = ['lawpay.com', 'affinipay.com'];
function parse(value) {
  try {
    if (typeof value !== 'string' || value.length > 8192 || /[\x00-\x20\x7f\\]/.test(value)) return null;
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null;
  } catch { return null; }
}
function unique(p, names) {
  return [...p.keys()].every(k => names.includes(k) && p.getAll(k).length === 1);
}
export function invitationUrl(value) {
  const u = parse(value?.trim());
  if (!u || u.origin !== PORTAL_ORIGIN || u.pathname !== '/' ||
    !unique(u.searchParams, ['client-portal','portal-tab']) ||
    u.searchParams.get('client-portal') !== '1') return null;
  const [kind, secret, ...rest] = u.hash.slice(1).split('/');
  return ['invite','reset'].includes(kind) && token.test(secret) && !rest.length ? u.href : null;
}
export function classifyNavigation(value) {
  if (value === 'about:blank') return 'internal';
  const u = parse(value);
  if (!u) return 'blocked';
  if (u.origin === PORTAL_ORIGIN) {
    if (u.pathname !== '/') return 'blocked';
    if (unique(u.searchParams,['client-portal','portal-tab']) && u.searchParams.get('client-portal') === '1' &&
      (!u.hash || invitationUrl(u.href))) return 'internal';
    if (unique(u.searchParams,['sign-agreement']) && u.searchParams.get('sign-agreement') && u.hash) return 'internal';
    return 'blocked';
  }
  if (providers.some(d => u.hostname === d || u.hostname.endsWith('.' + d))) return 'payment';
  // Agreement/document links are presigned, not a second account or API login.
  if (/^[a-z0-9]+\.supabase\.co$/.test(u.hostname) && u.pathname.startsWith('/storage/v1/object/sign/') && u.searchParams.has('token')) return 'document';
  return 'blocked';
}
