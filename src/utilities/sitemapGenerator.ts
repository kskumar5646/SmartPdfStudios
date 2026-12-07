import { TOOLS } from '../tools/toolRegistry';
import { SITE_PAGES, SITE_PAGE_ORDER } from '../data/sitePages';

export type SitemapChangeFreq =
  | 'always'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'yearly'
  | 'never';

export interface SitemapEntry {
  path: string;
  loc: string;
  lastmod: string;
  changefreq: SitemapChangeFreq;
  priority: number;
  section: 'home' | 'page' | 'tool';
  label: string;
  category?: string;
}

const DEFAULT_LASTMOD = new Date().toISOString().slice(0, 10);

export function normalizeBaseUrl(baseUrl?: string): string {
  if (typeof baseUrl === 'string') {
    const trimmed = baseUrl.trim().replace(/\/+$/, '');
    return trimmed;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildLoc(normalizedBase: string, path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return normalizedBase ? `${normalizedBase}${cleanPath}` : cleanPath;
}

export function getSitemapEntries(
  baseUrl?: string,
  lastmod: string = DEFAULT_LASTMOD
): SitemapEntry[] {
  const base = normalizeBaseUrl(baseUrl);
  const entries: SitemapEntry[] = [];

  // 1. Homepage
  entries.push({
    path: '/',
    loc: buildLoc(base, '/'),
    lastmod,
    changefreq: 'daily',
    priority: 1.0,
    section: 'home',
    label: 'Smart PDF Studio Home',
    category: 'Core',
  });

  // 2. Dynamically list all Trust, Info & Legal pages
  const higherPriorityPages = new Set([
    'about',
    'contact',
    'privacy-policy',
    'terms-and-conditions',
  ]);
  for (const pageId of SITE_PAGE_ORDER) {
    const doc = SITE_PAGES[pageId];
    if (!doc) continue;
    entries.push({
      path: doc.slug,
      loc: buildLoc(base, doc.slug),
      lastmod,
      changefreq: 'monthly',
      priority: higherPriorityPages.has(pageId) ? 0.8 : 0.7,
      section: 'page',
      label: doc.navLabel,
      category: 'Pages',
    });
  }

  // 3. Dedicated HTML Sitemap directory page
  entries.push({
    path: '/sitemap',
    loc: buildLoc(base, '/sitemap'),
    lastmod,
    changefreq: 'weekly',
    priority: 0.6,
    section: 'page',
    label: 'HTML Sitemap',
    category: 'Pages',
  });

  // 4. Dynamically list every tool in toolRegistry
  for (const tool of TOOLS) {
    const toolPath = `/tool/${tool.id}`;
    entries.push({
      path: toolPath,
      loc: buildLoc(base, toolPath),
      lastmod,
      changefreq: 'weekly',
      priority: tool.popular ? 0.9 : 0.8,
      section: 'tool',
      label: tool.name,
      category: tool.category,
    });
  }

  return entries;
}

export function generateSitemapXml(
  baseUrl?: string,
  lastmod: string = DEFAULT_LASTMOD
): string {
  const entries = getSitemapEntries(baseUrl, lastmod);
  const urlBlocks = entries.map(
    (entry) =>
      `  <url>\n` +
      `    <loc>${escapeXml(entry.loc)}</loc>\n` +
      `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n` +
      `    <changefreq>${entry.changefreq}</changefreq>\n` +
      `    <priority>${entry.priority.toFixed(1)}</priority>\n` +
      `  </url>`
  );

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${urlBlocks.join('\n')}\n` +
    `</urlset>\n`
  );
}
