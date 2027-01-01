const SHARED_HOSTS = ['vercel.app', 'netlify.app', 'onrender.com'];
const isLocal = (host) => host === 'localhost' || host.endsWith('.localhost');
const isIp = (host) => /^(\d{1,3}\.){3}\d{1,3}$/.test(host);

/** The diner site's address without protocol, such as "localhost:3000" or "my-site.netlify.app". */
function siteDomain() {
  const fallback = process.env.NODE_ENV === 'production' ? process.env.FRONTEND_URL : '';
  return (process.env.BASE_DOMAIN || fallback || 'localhost:3000').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
}

/**
 * Whether restaurants live at site/spice (path) instead of spice.site (subdomain).
 * localhost always has subdomains. IP addresses and free hosting never do, whatever ROUTING_MODE says.
 */
function usesPathRouting(domain = siteDomain()) {
  const host = domain.split(':')[0].toLowerCase();
  if (isLocal(host)) return false;
  if (isIp(host) || SHARED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  return process.env.ROUTING_MODE === 'path';
}

/** Address of a page on a restaurant's own site. */
function restaurantUrl(slug, path = '') {
  const domain = siteDomain();
  const host = domain.split(':')[0].toLowerCase();
  const pathMode = usesPathRouting(domain);
  const plain = isLocal(host) || isIp(host) || (!pathMode && process.env.NODE_ENV !== 'production');
  const origin = `${plain ? 'http' : 'https'}://`;
  return pathMode ? `${origin}${domain}/${slug}${path}` : `${origin}${slug}.${domain}${path}`;
}

module.exports = { siteDomain, usesPathRouting, restaurantUrl };
