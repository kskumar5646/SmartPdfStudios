/**
 * Normalizes Vite's configured BASE_URL so the app works seamlessly both at
 * root domains ('/') and GitHub Pages project sub-paths ('/Smart-PDF-Studios/').
 */
const RAW_BASE = (
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) ||
  '/'
).trim();

export const BASE_PATH = RAW_BASE.endsWith('/')
  ? RAW_BASE.startsWith('/')
    ? RAW_BASE
    : `/${RAW_BASE}`
  : `${RAW_BASE.startsWith('/') ? '' : '/'}${RAW_BASE}/`;

const BASE_PREFIX = BASE_PATH === '/' ? '' : BASE_PATH.slice(0, -1);

/** Strips the configured BASE_PATH prefix from window.location.pathname */
export function stripBasePath(pathname: string): string {
  const safe = pathname || '/';
  if (!BASE_PREFIX) return safe;
  const lowerPath = safe.toLowerCase();
  const lowerPrefix = BASE_PREFIX.toLowerCase();
  if (lowerPath === lowerPrefix) {
    return '/';
  }
  if (lowerPath.startsWith(`${lowerPrefix}/`)) {
    const rest = safe.slice(BASE_PREFIX.length);
    return rest || '/';
  }
  return safe;
}

/** Prefixes an internal route or public asset path with BASE_PATH */
export function withBasePath(routePath: string): string {
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
  if (!BASE_PREFIX) return normalized;
  if (normalized === '/') return BASE_PATH;
  return `${BASE_PREFIX}${normalized}`;
}

/** Returns origin + base path without trailing slash (for canonical & JSON-LD URLs) */
export function getAppBaseOrigin(): string {
  if (typeof window === 'undefined') return BASE_PREFIX;
  return `${window.location.origin}${BASE_PREFIX}`;
}
