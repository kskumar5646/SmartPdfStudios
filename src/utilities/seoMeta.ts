import { TOOLS, POPULAR_TOOL_IDS } from '../tools/toolRegistry';
import { getToolHowToGuide } from '../tools/toolGuides';
import { getToolEditorialContent } from '../tools/popularToolFaqs';
import { SITE_PAGES } from '../data/sitePages';
import { SitePageId, SupportedLanguage, ToolDefinition } from '../types';

export const SITE_NAME = 'Smart PDF Studio';
export const PUBLISHER_NAME = 'Smart PDF Studio Group';
export const PUBLISHER_EMAIL = 'smartpdfstudio2026@gmail.com';
export const HOME_TITLE = 'Smart PDF Studio – Free Online PDF & Image Tools';
export const HOME_DESCRIPTION =
  'Edit, merge, split, compress, convert, and sign PDFs & images 100% free in your browser. Zero uploads, private local processing across 80 tools.';
export const HOME_KEYWORDS =
  'PDF tools, merge PDF, compress PDF, split PDF, PDF to Word, PDF to Excel, PDF to PowerPoint, image compressor, sign PDF, OCR PDF, free online PDF editor, private browser PDF tools, Smart PDF Studio';

export const OG_IMAGE_PATH = '/og-card.jpg';
export const OG_IMAGE_WIDTH = 1376;
export const OG_IMAGE_HEIGHT = 768;
export const OG_IMAGE_TYPE = 'image/jpeg';
export const OG_IMAGE_ALT =
  'Smart PDF Studio – 80 Free Browser PDF & Image Tools with 100% Private Local Processing';

export const DEFAULT_ROBOTS =
  'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
export const NOINDEX_ROBOTS = 'noindex, nofollow, noarchive';

export const OG_LOCALE_BY_LANG: Record<SupportedLanguage, string> = {
  en: 'en_US',
  hi: 'hi_IN',
  de: 'de_DE',
  es: 'es_ES',
  fr: 'fr_FR',
  pt: 'pt_BR',
  ru: 'ru_RU',
  ar: 'ar_SA',
  zh: 'zh_CN',
  ja: 'ja_JP',
};

function cleanOrigin(origin?: string): string {
  if (!origin) return '';
  return origin.trim().replace(/\/+$/, '');
}

export function resolveAbsoluteUrl(origin: string, path: string): string {
  const base = cleanOrigin(origin);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${cleanPath}` : cleanPath;
}

function truncateAtWord(text: string, maxLen: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  const sliced = normalized.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const base = lastSpace > maxLen * 0.65 ? sliced.slice(0, lastSpace) : sliced;
  return `${base.replace(/[.,;:\-–—]+$/, '')}.`;
}

export function buildToolSeoTitle(toolName: string): string {
  const longTitle = `${toolName} – Free Online Tool | ${SITE_NAME}`;
  if (longTitle.length <= 62) return longTitle;
  const mediumTitle = `${toolName} – Free Tool | ${SITE_NAME}`;
  if (mediumTitle.length <= 62) return mediumTitle;
  return `${toolName} | ${SITE_NAME}`;
}

export function buildToolSeoDescription(tool: ToolDefinition): string {
  const baseDesc = tool.description.replace(/\s+/g, ' ').trim();
  const suffix = ' 100% free & private in your browser with zero file uploads.';
  if (baseDesc.length + suffix.length <= 160) {
    return `${baseDesc}${suffix}`;
  }
  const shortSuffix = ' Free & private in your browser—no uploads.';
  if (baseDesc.length + shortSuffix.length <= 160) {
    return `${baseDesc}${shortSuffix}`;
  }
  return truncateAtWord(baseDesc, 158);
}

export function buildToolSeoKeywords(tool: ToolDefinition): string {
  const terms = new Set<string>([
    tool.name,
    `free ${tool.name.toLowerCase()}`,
    `${tool.name.toLowerCase()} online`,
    `${tool.category.toLowerCase()} tool`,
    ...tool.keywords,
    'browser PDF tool',
    'private client-side processing',
    SITE_NAME,
  ]);
  return Array.from(terms).slice(0, 14).join(', ');
}

export function getRelatedToolsForSeo(tool: ToolDefinition, limit = 6): ToolDefinition[] {
  const sameCategory = TOOLS.filter((t) => t.id !== tool.id && t.category === tool.category);
  const result = sameCategory.slice(0, limit);
  if (result.length < limit) {
    for (const popId of POPULAR_TOOL_IDS) {
      if (result.length >= limit) break;
      if (popId === tool.id || result.some((r) => r.id === popId)) continue;
      const found = TOOLS.find((t) => t.id === popId);
      if (found) result.push(found);
    }
  }
  return result;
}

export function buildHomeJsonLd(origin: string): Record<string, unknown> {
  const siteUrl = resolveAbsoluteUrl(origin, '/');
  const ogImageUrl = resolveAbsoluteUrl(origin, OG_IMAGE_PATH);
  const logoUrl = resolveAbsoluteUrl(origin, '/pwa-512x512.png');

  const popularTools = POPULAR_TOOL_IDS.map((id) => TOOLS.find((t) => t.id === id)).filter(
    (t): t is ToolDefinition => Boolean(t)
  );
  const featuredTools = popularTools.length > 0 ? popularTools : TOOLS.slice(0, 12);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${siteUrl}#organization`,
        name: PUBLISHER_NAME,
        alternateName: SITE_NAME,
        url: siteUrl,
        email: PUBLISHER_EMAIL,
        address: {
          '@type': 'PostalAddress',
          addressCountry: 'IN',
        },
        logo: {
          '@type': 'ImageObject',
          url: logoUrl,
          width: 512,
          height: 512,
        },
        description: HOME_DESCRIPTION,
      },
      {
        '@type': 'WebSite',
        '@id': `${siteUrl}#website`,
        name: SITE_NAME,
        url: siteUrl,
        description: HOME_DESCRIPTION,
        inLanguage: ['en', 'hi', 'de', 'es', 'fr', 'pt', 'ru', 'ar', 'zh', 'ja'],
        publisher: { '@id': `${siteUrl}#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${resolveAbsoluteUrl(origin, '/')}?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'WebApplication',
        '@id': `${siteUrl}#webapp`,
        name: SITE_NAME,
        url: siteUrl,
        image: ogImageUrl,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'All',
        browserRequirements: 'Requires HTML5 and JavaScript',
        isAccessibleForFree: true,
        description: HOME_DESCRIPTION,
        publisher: { '@id': `${siteUrl}#organization` },
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        featureList: [
          'Merge PDF',
          'Split PDF',
          'Compress PDF to Target KB/MB',
          'PDF to Word (.docx)',
          'Word to PDF',
          'PDF to Excel (.xlsx / .csv)',
          'Excel to PDF',
          'PDF to PowerPoint (.pptx)',
          'PowerPoint to PDF',
          'PDF to JPG & PNG',
          'Images to PDF',
          'Image Compressor & Bulk ZIP',
          'OCR Searchable PDF',
          'Sign PDF & Fill Forms',
          'Protect & Unlock PDF',
          'Watermark & Page Numbers',
          'Edit, Crop & Organize PDF',
          'QR Code & Barcode Generator',
        ],
      },
      {
        '@type': 'ItemList',
        '@id': `${siteUrl}#popular-tools`,
        name: 'Popular PDF & Image Tools',
        numberOfItems: featuredTools.length,
        itemListElement: featuredTools.map((t, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: t.name,
          description: t.shortDescription,
          url: resolveAbsoluteUrl(origin, `/tool/${t.id}`),
        })),
      },
      {
        '@type': 'FAQPage',
        '@id': `${siteUrl}#faq`,
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Are my PDFs and images uploaded to any server on Smart PDF Studio?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'No. Every tool in Smart PDF Studio runs 100% locally inside your web browser. Your files never leave your device and are never uploaded to external servers.',
            },
          },
          {
            '@type': 'Question',
            name: 'Is Smart PDF Studio completely free to use?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: `Yes. All ${TOOLS.length} PDF, Office, and image tools are 100% free with no account registration, no watermarks, and no daily file limits.`,
            },
          },
          {
            '@type': 'Question',
            name: 'Does Smart PDF Studio work on mobile phones, tablets, and desktops?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes. Smart PDF Studio is built for modern Chrome, Safari, Firefox, and Edge browsers across Android, iOS, Windows, macOS, and Linux.',
            },
          },
          {
            '@type': 'Question',
            name: 'Can Smart PDF Studio handle large PDF and Office files?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes. Heavy PDF operations such as Merge, Split, Compress, and Office conversions use streaming local disk processing to handle large documents smoothly without crashing browser memory.',
            },
          },
        ],
      },
    ],
  };
}

export function buildToolJsonLd(
  tool: ToolDefinition,
  origin: string,
  lang: SupportedLanguage = 'en'
): Record<string, unknown> {
  const siteUrl = resolveAbsoluteUrl(origin, '/');
  const toolUrl = resolveAbsoluteUrl(origin, `/tool/${tool.id}`);
  const ogImageUrl = resolveAbsoluteUrl(origin, OG_IMAGE_PATH);
  const seoDesc = buildToolSeoDescription(tool);
  const howTo = getToolHowToGuide(tool, lang);
  const editorial = getToolEditorialContent(tool, lang);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        '@id': `${toolUrl}#app`,
        name: `${tool.name} – ${SITE_NAME}`,
        url: toolUrl,
        image: ogImageUrl,
        applicationCategory: 'UtilitiesApplication',
        applicationSubCategory: `${tool.category} Tool`,
        operatingSystem: 'All',
        browserRequirements: 'Requires HTML5 and JavaScript',
        isAccessibleForFree: true,
        keywords: buildToolSeoKeywords(tool),
        description: seoDesc,
        publisher: {
          '@type': 'Organization',
          name: PUBLISHER_NAME,
          url: siteUrl,
          email: PUBLISHER_EMAIL,
        },
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${toolUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: siteUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: `${tool.category} Tools`,
            item: resolveAbsoluteUrl(origin, '/sitemap'),
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: tool.name,
            item: toolUrl,
          },
        ],
      },
      {
        '@type': 'HowTo',
        '@id': `${toolUrl}#howto`,
        name: `How to use ${tool.name} online`,
        description: seoDesc,
        totalTime: 'PT1M',
        tool: [{ '@type': 'HowToTool', name: 'Web Browser' }],
        step: howTo.steps.map((stepText, idx) => ({
          '@type': 'HowToStep',
          position: idx + 1,
          name: `Step ${idx + 1}`,
          text: stepText,
        })),
      },
      {
        '@type': 'FAQPage',
        '@id': `${toolUrl}#faq`,
        mainEntity: editorial.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.answer,
          },
        })),
      },
    ],
  };
}

export function buildSitePageJsonLd(pageId: SitePageId, origin: string): Record<string, unknown> {
  const doc = SITE_PAGES[pageId];
  const siteUrl = resolveAbsoluteUrl(origin, '/');
  const pageUrl = resolveAbsoluteUrl(origin, doc.slug);
  const pageType =
    pageId === 'about'
      ? 'AboutPage'
      : pageId === 'contact'
        ? 'ContactPage'
        : 'WebPage';

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': pageType,
        '@id': `${pageUrl}#webpage`,
        name: doc.metaTitle,
        description: doc.metaDescription,
        url: pageUrl,
        isPartOf: {
          '@type': 'WebSite',
          name: SITE_NAME,
          url: siteUrl,
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: siteUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: doc.navLabel || doc.title,
            item: pageUrl,
          },
        ],
      },
    ],
  };
}

export function buildSitemapJsonLd(origin: string): Record<string, unknown> {
  const siteUrl = resolveAbsoluteUrl(origin, '/');
  const sitemapUrl = resolveAbsoluteUrl(origin, '/sitemap');

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${sitemapUrl}#collection`,
        name: `Sitemap – All ${TOOLS.length} PDF & Image Tools | ${SITE_NAME}`,
        description: `Complete HTML & XML sitemap directory covering all ${TOOLS.length} browser PDF and image tools, Trust pages, and Legal policies for ${SITE_NAME}.`,
        url: sitemapUrl,
        isPartOf: {
          '@type': 'WebSite',
          name: SITE_NAME,
          url: siteUrl,
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${sitemapUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: siteUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Sitemap',
            item: sitemapUrl,
          },
        ],
      },
      {
        '@type': 'ItemList',
        name: `All ${TOOLS.length} ${SITE_NAME} Tools`,
        numberOfItems: TOOLS.length,
        itemListElement: TOOLS.slice(0, 30).map((t, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: t.name,
          url: resolveAbsoluteUrl(origin, `/tool/${t.id}`),
        })),
      },
    ],
  };
}
