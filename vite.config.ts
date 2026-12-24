import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { generateSitemapXml } from './src/utilities/sitemapGenerator';
import { TOOLS } from './src/tools/toolRegistry';
import { ensureGuideLocaleLoaded, getToolHowToGuide } from './src/tools/toolGuides';
import { SITE_PAGE_ORDER, getLocalizedSitePageMeta } from './src/data/sitePageMeta';
import { ensureToolLocaleLoaded, getLocalizedTool } from './src/translations/toolTranslations';
import { SupportedLanguage } from './src/types';
import { buildLocalizedPath, SUPPORTED_LANG_CODES } from './src/utilities/localeRouting';
import {
  DEFAULT_ROBOTS,
  HOME_DESCRIPTION,
  HOME_KEYWORDS,
  HOME_TITLE,
  NOINDEX_ROBOTS,
  OG_IMAGE_PATH,
  OG_LOCALE_BY_LANG,
  SITE_NAME,
  buildHomeJsonLd,
  buildHreflangAlternates,
  buildSitePageJsonLd,
  buildSitemapJsonLd,
  buildToolJsonLd,
  buildToolSeoDescription,
  buildToolSeoKeywords,
  buildToolSeoTitle,
  getLocalizedHomeSeo,
  getRelatedToolsForSeo,
  resolveAbsoluteUrl,
} from './src/utilities/seoMeta';

// Pre-render all 10 non-English languages across all 80 tool landing pages, Trust/Legal pages, and Sitemap
const PRERENDER_TOOL_LANGS: readonly SupportedLanguage[] = SUPPORTED_LANG_CODES.filter(
  (code): code is SupportedLanguage => code !== 'en'
);

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function buildPrerenderedHtml(
  templateHtml: string,
  opts: {
    routePath: string;
    canonicalBaseRoute?: string;
    lang?: SupportedLanguage;
    baseUrl: string;
    title: string;
    description: string;
    keywords?: string;
    heading: string;
    bodySummary: string;
    howToSteps?: string[];
    relatedLinks?: Array<{ href: string; label: string }>;
    robots?: string;
    jsonLd?: Record<string, unknown>;
    basePath?: string;
  }
): string {
  const lang: SupportedLanguage = opts.lang || 'en';
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const ogLocale = OG_LOCALE_BY_LANG[lang] || 'en_US';
  const canonicalUrl = resolveAbsoluteUrl(opts.baseUrl, opts.routePath);
  const ogImageUrl = resolveAbsoluteUrl(opts.baseUrl, OG_IMAGE_PATH);
  const safeTitle = escapeHtmlAttr(opts.title);
  const safeDesc = escapeHtmlAttr(opts.description);
  const safeKeywords = escapeHtmlAttr(opts.keywords || HOME_KEYWORDS);
  const safeCanon = escapeHtmlAttr(canonicalUrl);
  const safeOgImage = escapeHtmlAttr(ogImageUrl);
  const robotsValue = opts.robots || DEFAULT_ROBOTS;
  const safeRobots = escapeHtmlAttr(robotsValue);
  const isNoIndex = robotsValue.toLowerCase().includes('noindex');

  const hreflangTags =
    !isNoIndex && opts.canonicalBaseRoute
      ? buildHreflangAlternates(opts.baseUrl, opts.canonicalBaseRoute)
          .map(
            (alt) =>
              `    <link rel="alternate" hreflang="${escapeHtmlAttr(alt.hreflang)}" href="${escapeHtmlAttr(alt.href)}" />`
          )
          .join('\n')
      : '';

  const stepsHtml =
    opts.howToSteps && opts.howToSteps.length > 0
      ? `<h2>How to Use ${escapeHtmlAttr(opts.heading)}</h2><ol>${opts.howToSteps
          .map((step) => `<li>${escapeHtmlAttr(step)}</li>`)
          .join('')}</ol>`
      : '';

  const relatedHtml =
    opts.relatedLinks && opts.relatedLinks.length > 0
      ? `<nav aria-label="Related tools"><h2>Related Tools</h2><ul>${opts.relatedLinks
          .map((item) => `<li><a href="${escapeHtmlAttr(item.href)}">${escapeHtmlAttr(item.label)}</a></li>`)
          .join('')}</ul></nav>`
      : '';

  const html = templateHtml
    .replace(/<html\s+lang="[^"]*"/i, `<html lang="${lang}" dir="${dir}"`)
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"[\s\S]*?content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+name="keywords"[\s\S]*?content="[^"]*"\s*\/?>/i,
      `<meta name="keywords" content="${safeKeywords}" />`
    )
    .replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="robots" content="${safeRobots}" />`
    )
    .replace(
      /<meta\s+name="googlebot"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="googlebot" content="${safeRobots}" />`
    )
    .replace(
      /<meta\s+property="og:locale"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:locale" content="${escapeHtmlAttr(ogLocale)}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+property="og:description"[\s\S]*?content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${safeOgImage}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"[\s\S]*?content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:image" content="${safeOgImage}" />`
    )
    .replace(
      /<script(?:\s+id="dynamic-route-jsonld")?\s+type="application\/ld\+json">[\s\S]*?<\/script>/i,
      isNoIndex
        ? ''
        : `<link rel="canonical" href="${safeCanon}" />\n${hreflangTags ? `${hreflangTags}\n` : ''}    <meta property="og:url" content="${safeCanon}" />\n    <script id="dynamic-route-jsonld" type="application/ld+json">${safeJsonLd(opts.jsonLd || {})}</script>`
    )
    .replace(
      /<div id="root"><\/div>/i,
      `<div id="root"></div>\n    <noscript><main style="max-width:760px;margin:2rem auto;padding:1rem;font-family:sans-serif"><h1>${escapeHtmlAttr(opts.heading)}</h1><p>${escapeHtmlAttr(opts.bodySummary)}</p>${stepsHtml}${relatedHtml}<p><a href="${escapeHtmlAttr(opts.basePath || '/')}">Back to ${SITE_NAME}</a> · <a href="${escapeHtmlAttr(`${(opts.basePath || '/').replace(/\/$/, '')}/sitemap`)}">All ${TOOLS.length} Tools</a></p></main></noscript>`
    );

  return html;
}

function resolveRequestOrigin(headers: Record<string, string | string[] | undefined>): string {
  const rawProto = headers['x-forwarded-proto'];
  const rawHost = headers['x-forwarded-host'] || headers.host;
  const proto = Array.isArray(rawProto) ? rawProto[0] : rawProto;
  const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  if (host) {
    const scheme = proto
      ? proto.split(',')[0].trim()
      : host.startsWith('localhost') || host.startsWith('127.0.0.1')
      ? 'http'
      : 'https';
    return `${scheme}://${host.split(',')[0].trim()}`;
  }
  return process.env.APP_URL || process.env.VITE_SITE_URL || 'http://localhost:3000';
}

function normalizeBasePath(raw?: string): string {
  const cleaned = (raw || '/').trim().replace(/\/+/g, '/');
  if (!cleaned || cleaned === '/') return '/';
  const withLeading = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

function dynamicSitemapPlugin(basePath = '/'): Plugin {
  const basePrefix = basePath === '/' ? '' : basePath.replace(/\/+$/, '');
  const serveSitemap = (
    req: { url?: string; method?: string; headers: Record<string, string | string[] | undefined> },
    res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (chunk?: string) => void },
    next: () => void
  ) => {
    const requestPath = (req.url || '').split('?')[0];
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      (requestPath === '/sitemap.xml' ||
        requestPath === '/api/sitemap' ||
        requestPath === '/api/sitemap.xml')
    ) {
      const origin = resolveRequestOrigin(req.headers);
      const xml = generateSitemapXml(origin);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.end(req.method === 'HEAD' ? '' : xml);
      return;
    }
    next();
  };

  return {
    name: 'dynamic-sitemap-xml',
    enforce: 'post',
    configureServer(server) {
      server.middlewares.use(serveSitemap);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveSitemap);
    },
    async generateBundle(_options, bundle) {
      await Promise.all(
        PRERENDER_TOOL_LANGS.map((l) =>
          Promise.all([ensureGuideLocaleLoaded(l), ensureToolLocaleLoaded(l)])
        )
      );
      const envSiteUrl = process.env.VITE_SITE_URL?.trim() || '';
      const envAppUrl = process.env.APP_URL?.trim() || '';
      const isInternalDevUrl =
        /ais-dev-|localhost|127\.0\.0\.1/i.test(envAppUrl);
      const configuredBase = envSiteUrl || (!isInternalDevUrl ? envAppUrl : '');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: generateSitemapXml(configuredBase),
      });

      const indexChunk = bundle['index.html'];
      const templateHtml =
        indexChunk && indexChunk.type === 'asset' && typeof indexChunk.source === 'string'
          ? indexChunk.source
          : null;

      if (!templateHtml) return;

      // 1. Enrich root English homepage index.html with canonical URL, hreflang alternates, and complete @graph JSON-LD
      if (indexChunk && indexChunk.type === 'asset') {
        indexChunk.source = buildPrerenderedHtml(templateHtml, {
          routePath: '/',
          canonicalBaseRoute: '/',
          lang: 'en',
          baseUrl: configuredBase,
          basePath,
          title: HOME_TITLE,
          description: HOME_DESCRIPTION,
          keywords: HOME_KEYWORDS,
          heading: `${SITE_NAME} – ${TOOLS.length} Free Browser PDF & Image Tools`,
          bodySummary: HOME_DESCRIPTION,
          relatedLinks: TOOLS.slice(0, 12).map((t) => ({
            href: `${basePrefix}/tool/${t.id}`,
            label: t.name,
          })),
          jsonLd: buildHomeJsonLd(configuredBase, 'en'),
        });
      }

      // 1b. Pre-render localized homepage HTML for all non-English languages (/es, /pt, /id, /hi, /ru, /de, /fr, /ar, /zh, /ja)
      for (const langCode of SUPPORTED_LANG_CODES) {
        if (langCode === 'en') continue;
        const homeSeo = getLocalizedHomeSeo(langCode);
        const localizedHomeRoute = buildLocalizedPath('/', langCode);
        this.emitFile({
          type: 'asset',
          fileName: `${langCode}/index.html`,
          source: buildPrerenderedHtml(templateHtml, {
            routePath: localizedHomeRoute,
            canonicalBaseRoute: '/',
            lang: langCode,
            baseUrl: configuredBase,
            basePath,
            title: homeSeo.title,
            description: homeSeo.description,
            keywords: homeSeo.keywords,
            heading: homeSeo.heading,
            bodySummary: homeSeo.description,
            relatedLinks: TOOLS.slice(0, 12).map((t) => {
              const loc = getLocalizedTool(t, langCode);
              return {
                href: `${basePrefix}${buildLocalizedPath(`/tool/${t.id}`, langCode)}`,
                label: loc.name,
              };
            }),
            jsonLd: buildHomeJsonLd(configuredBase, langCode),
          }),
        });
      }

      // 2. Pre-render static SEO landing HTML for every tool route (/tool/<id>) + top global markets (/es, /pt, /id, /hi, /ru)
      const toolLanguagesToPrerender: readonly SupportedLanguage[] = ['en', ...PRERENDER_TOOL_LANGS];
      for (const tool of TOOLS) {
        const baseToolRoute = `/tool/${tool.id}`;
        const related = getRelatedToolsForSeo(tool, 6);

        for (const langCode of toolLanguagesToPrerender) {
          const localizedTool = getLocalizedTool(tool, langCode);
          const routePath = buildLocalizedPath(baseToolRoute, langCode);
          const pageTitle = buildToolSeoTitle(localizedTool.name, langCode);
          const pageDesc = buildToolSeoDescription(localizedTool, langCode);
          const howTo = getToolHowToGuide(localizedTool, langCode);
          const html = buildPrerenderedHtml(templateHtml, {
            routePath,
            canonicalBaseRoute: baseToolRoute,
            lang: langCode,
            baseUrl: configuredBase,
            basePath,
            title: pageTitle,
            description: pageDesc,
            keywords: buildToolSeoKeywords(localizedTool, langCode),
            heading: localizedTool.name,
            bodySummary: pageDesc,
            howToSteps: howTo.steps,
            relatedLinks: related.map((r) => {
              const locRel = getLocalizedTool(r, langCode);
              return {
                href: `${basePrefix}${buildLocalizedPath(`/tool/${r.id}`, langCode)}`,
                label: locRel.name,
              };
            }),
            jsonLd: buildToolJsonLd(localizedTool, configuredBase, langCode),
          });
          const fileName =
            langCode === 'en'
              ? `tool/${tool.id}/index.html`
              : `${langCode}/tool/${tool.id}/index.html`;
          this.emitFile({
            type: 'asset',
            fileName,
            source: html,
          });
        }
      }

      // 3. Pre-render static SEO HTML for Trust, Legal & HTML Sitemap routes across all 11 languages
      for (const langCode of SUPPORTED_LANG_CODES) {
        for (const pageId of SITE_PAGE_ORDER) {
          const doc = getLocalizedSitePageMeta(pageId, langCode);
          if (!doc) continue;
          const routeSlug = doc.slug.replace(/^\/+/, '');
          const localizedRoutePath = buildLocalizedPath(doc.slug, langCode);
          const html = buildPrerenderedHtml(templateHtml, {
            routePath: localizedRoutePath,
            canonicalBaseRoute: doc.slug,
            lang: langCode,
            baseUrl: configuredBase,
            basePath,
            title: doc.metaTitle,
            description: doc.metaDescription,
            heading: doc.title,
            bodySummary: doc.subtitle || doc.metaDescription,
            jsonLd: buildSitePageJsonLd(pageId, configuredBase, langCode),
          });
          this.emitFile({
            type: 'asset',
            fileName:
              langCode === 'en'
                ? `${routeSlug}/index.html`
                : `${langCode}/${routeSlug}/index.html`,
            source: html,
          });
        }

        const localizedSitemapRoute = buildLocalizedPath('/sitemap', langCode);
        this.emitFile({
          type: 'asset',
          fileName: langCode === 'en' ? 'sitemap/index.html' : `${langCode}/sitemap/index.html`,
          source: buildPrerenderedHtml(templateHtml, {
            routePath: localizedSitemapRoute,
            canonicalBaseRoute: '/sitemap',
            lang: langCode,
            baseUrl: configuredBase,
            basePath,
            title: `Sitemap – All ${TOOLS.length} PDF & Image Tools | ${SITE_NAME}`,
            description: `Complete HTML & XML directory covering all ${TOOLS.length} browser PDF and image tools, Trust pages, and Legal policies for ${SITE_NAME}.`,
            heading: `${SITE_NAME} Sitemap`,
            bodySummary: `Browse all ${TOOLS.length} client-side PDF and image tools, About, Contact, and Legal pages.`,
            relatedLinks: TOOLS.map((t) => {
              const loc = getLocalizedTool(t, langCode);
              return {
                href: `${basePrefix}${buildLocalizedPath(`/tool/${t.id}`, langCode)}`,
                label: loc.name,
              };
            }),
            robots: DEFAULT_ROBOTS,
            jsonLd: buildSitemapJsonLd(configuredBase, langCode),
          }),
        });
      }

      // 4. Pre-render explicit noindex 404.html so non-existent routes are never indexed
      this.emitFile({
        type: 'asset',
        fileName: '404.html',
        source: buildPrerenderedHtml(templateHtml, {
          routePath: '/404',
          lang: 'en',
          baseUrl: configuredBase,
          basePath,
          title: `Page Not Found | ${SITE_NAME}`,
          description: `The requested page or temporary file could not be found on ${SITE_NAME}.`,
          heading: 'Page Not Found',
          bodySummary: `This page or temporary resource does not exist. Return to ${SITE_NAME} to access our PDF and image tools.`,
          robots: NOINDEX_ROBOTS,
        }),
      });
    },
  };
}

function pdfjsAssetsPlugin(): Plugin {
  const cmapsDir = path.resolve(__dirname, 'node_modules/pdfjs-dist/cmaps');
  const standardFontsDir = path.resolve(__dirname, 'node_modules/pdfjs-dist/standard_fonts');

  const servePdfJsAsset = (
    req: { url?: string; method?: string },
    res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (chunk?: Uint8Array | string) => void },
    next: () => void
  ) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const requestPath = (req.url || '').split('?')[0];
    if (requestPath.startsWith('/__sps_download__/') || requestPath === '/__sps_sw_ping__') {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(req.method === 'HEAD' ? '' : 'Virtual download stream not active.');
      return;
    }
    let baseDir: string | null = null;
    let relName = '';
    if (requestPath.startsWith('/pdfjs/cmaps/')) {
      baseDir = cmapsDir;
      relName = requestPath.slice('/pdfjs/cmaps/'.length);
    } else if (requestPath.startsWith('/pdfjs/standard_fonts/')) {
      baseDir = standardFontsDir;
      relName = requestPath.slice('/pdfjs/standard_fonts/'.length);
    }
    if (!baseDir || !relName || relName.includes('..') || relName.includes('/') || relName.includes('\\')) {
      next();
      return;
    }
    const fullPath = path.join(baseDir, relName);
    if (!fs.existsSync(fullPath)) {
      next();
      return;
    }
    const data = fs.readFileSync(fullPath);
    res.statusCode = 200;
    const ext = path.extname(relName).toLowerCase();
    const contentType =
      ext === '.ttf'
        ? 'font/ttf'
        : ext === '.pfb'
          ? 'application/octet-stream'
          : ext === '.bcmap'
            ? 'application/octet-stream'
            : 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(req.method === 'HEAD' ? '' : data);
  };

  return {
    name: 'pdfjs-cmaps-and-standard-fonts',
    configureServer(server) {
      server.middlewares.use(servePdfJsAsset);
    },
    configurePreviewServer(server) {
      server.middlewares.use(servePdfJsAsset);
    },
    generateBundle() {
      const emitDir = (srcDir: string, outPrefix: string) => {
        if (!fs.existsSync(srcDir)) return;
        for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          const source = fs.readFileSync(path.join(srcDir, entry.name));
          this.emitFile({
            type: 'asset',
            fileName: `${outPrefix}/${entry.name}`,
            source,
          });
        }
      };
      emitDir(cmapsDir, 'pdfjs/cmaps');
      emitDir(standardFontsDir, 'pdfjs/standard_fonts');
    },
  };
}

function wasmCodecsAssetsPlugin(): Plugin {
  const assetMap: Record<string, string> = {
    'mupdf-wasm.wasm': path.resolve(__dirname, 'node_modules/mupdf/dist/mupdf-wasm.wasm'),
    'squoosh_png_bg.wasm': path.resolve(__dirname, 'node_modules/@jsquash/png/codec/pkg/squoosh_png_bg.wasm'),
  };

  const serveWasmAsset = (
    req: { url?: string; method?: string },
    res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (chunk?: Uint8Array | string) => void },
    next: () => void
  ) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const requestPath = (req.url || '').split('?')[0];
    if (!requestPath.startsWith('/wasm/')) {
      next();
      return;
    }
    const fileName = requestPath.slice('/wasm/'.length);
    const fullPath = assetMap[fileName];
    if (!fullPath || !fs.existsSync(fullPath)) {
      next();
      return;
    }
    const data = fs.readFileSync(fullPath);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/wasm');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(req.method === 'HEAD' ? '' : data);
  };

  return {
    name: 'mupdf-and-png-wasm-assets',
    configureServer(server) {
      server.middlewares.use(serveWasmAsset);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveWasmAsset);
    },
    generateBundle() {
      for (const [fileName, fullPath] of Object.entries(assetMap)) {
        if (!fs.existsSync(fullPath)) continue;
        this.emitFile({
          type: 'asset',
          fileName: `wasm/${fileName}`,
          source: fs.readFileSync(fullPath),
        });
      }
    },
  };
}

export default defineConfig(() => {
  const resolvedBase = normalizeBasePath(process.env.VITE_BASE_PATH);
  return {
    base: resolvedBase,
    plugins: [
      react(),
      tailwindcss(),
      dynamicSitemapPlugin(resolvedBase),
      pdfjsAssetsPlugin(),
      wasmCodecsAssetsPlugin(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    optimizeDeps: {
      include: [
        'pdfjs-dist',
        'pdf-lib',
        'jspdf',
        'jszip',
        'qrcode',
        'jsbarcode',
        'xlsx',
        'pptxgenjs',
        'tesseract.js',
        'qpdf-run',
      ],
      exclude: ['onnxruntime-web', 'mupdf', '@jsquash/png'],
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/app-[hash].js',
          chunkFileNames: 'assets/c-[hash].js',
          assetFileNames: 'assets/a-[hash][extname]',
          manualChunks(id) {
            if (id.includes('vite/preload-helper') || id.includes('commonjsHelpers')) {
              return 'preload';
            }
            if (!id.includes('node_modules')) return;
            if (id.includes('pdfjs-dist')) return 'v1';
            if (id.includes('tesseract.js')) return 'v2';
            if (id.includes('pptxgenjs')) return 'v3';
            if (id.includes('xlsx')) return 'v4';
            if (id.includes('html2canvas')) return 'v5';
            if (id.includes('pdf-lib')) return 'v6';
            if (id.includes('jspdf')) return 'v7';
            if (id.includes('jszip')) return 'v8';
            if (id.includes('qrcode') || id.includes('jsbarcode')) return 'v9';
            if (id.includes('lucide-react')) return 'v10';
            if (id.includes('react')) return 'v11';
          },
        },
      },
    },
    worker: {
      format: 'es',
      rollupOptions: {
        output: {
          entryFileNames: 'assets/w-[hash].js',
          chunkFileNames: 'assets/wc-[hash].js',
          assetFileNames: 'assets/wa-[hash][extname]',
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      ws: process.env.DISABLE_HMR === 'true' ? false : undefined,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
