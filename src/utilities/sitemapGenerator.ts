import { TOOLS } from '../tools/toolRegistry';
import { SITE_PAGE_META, SITE_PAGE_ORDER } from '../data/sitePageMeta';
import { SupportedLanguage } from '../types';
import { buildLocalizedPath, SUPPORTED_LANG_CODES } from './localeRouting';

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
  lastmod: string = DEFAULT_LASTMOD,
  lang: SupportedLanguage = 'en'
): SitemapEntry[] {
  const base = normalizeBaseUrl(baseUrl);
  const entries: SitemapEntry[] = [];

  // 1. Homepage
  const homePath = buildLocalizedPath('/', lang);
  entries.push({
    path: homePath,
    loc: buildLoc(base, homePath),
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
    const doc = SITE_PAGE_META[pageId];
    if (!doc) continue;
    const pagePath = buildLocalizedPath(doc.slug, lang);
    entries.push({
      path: pagePath,
      loc: buildLoc(base, pagePath),
      lastmod,
      changefreq: 'monthly',
      priority: higherPriorityPages.has(pageId) ? 0.8 : 0.7,
      section: 'page',
      label: doc.navLabel,
      category: 'Pages',
    });
  }

  // 3. Dedicated HTML Sitemap directory page
  const sitemapPath = buildLocalizedPath('/sitemap', lang);
  entries.push({
    path: sitemapPath,
    loc: buildLoc(base, sitemapPath),
    lastmod,
    changefreq: 'weekly',
    priority: 0.6,
    section: 'page',
    label: 'HTML Sitemap',
    category: 'Pages',
  });

  // 4. Dynamically list every tool in toolRegistry
  for (const tool of TOOLS) {
    const toolPath = buildLocalizedPath(`/tool/${tool.id}`, lang);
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

function buildXhtmlAlternateLinks(normalizedBase: string, canonicalRoutePath: string): string {
  const links = SUPPORTED_LANG_CODES.map((langCode) => {
    const href = buildLoc(normalizedBase, buildLocalizedPath(canonicalRoutePath, langCode));
    return `    <xhtml:link rel="alternate" hreflang="${langCode}" href="${escapeXml(href)}" />`;
  });
  const xDefaultHref = buildLoc(normalizedBase, buildLocalizedPath(canonicalRoutePath, 'en'));
  links.push(
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(xDefaultHref)}" />`
  );
  return links.join('\n');
}

export function generateSitemapXml(
  baseUrl?: string,
  lastmod: string = DEFAULT_LASTMOD
): string {
  const base = normalizeBaseUrl(baseUrl);
  const baseEntries = getSitemapEntries(base, lastmod, 'en');
  const urlBlocks: string[] = [];

  for (const entry of baseEntries) {
    const alternatesXml = buildXhtmlAlternateLinks(base, entry.path);
    const langsToEmit: readonly SupportedLanguage[] =
      entry.section === 'home' || entry.section === 'tool'
        ? SUPPORTED_LANG_CODES
        : ['en'];

    for (const langCode of langsToEmit) {
      const loc = buildLoc(base, buildLocalizedPath(entry.path, langCode));
      urlBlocks.push(
        `  <url>\n` +
          `    <loc>${escapeXml(loc)}</loc>\n` +
          `${alternatesXml}\n` +
          `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n` +
          `    <changefreq>${entry.changefreq}</changefreq>\n` +
          `    <priority>${entry.priority.toFixed(1)}</priority>\n` +
          `  </url>`
      );
    }
  }

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
    `${urlBlocks.join('\n')}\n` +
    `</urlset>\n`
  );
}
