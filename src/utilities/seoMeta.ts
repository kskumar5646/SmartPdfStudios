import { TOOLS, POPULAR_TOOL_IDS } from '../tools/toolRegistry';
import { getToolHowToGuide } from '../tools/toolGuides';
import { getToolEditorialContent } from '../tools/popularToolFaqs';
import { getLocalizedSitePageMeta } from '../data/sitePageMeta';
import { SitePageId, SupportedLanguage, ToolDefinition } from '../types';
import { buildLocalizedPath, SUPPORTED_LANG_CODES } from './localeRouting';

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
  id: 'id_ID',
  ru: 'ru_RU',
  ar: 'ar_SA',
  zh: 'zh_CN',
  ja: 'ja_JP',
};

export interface LocalizedHomeSeoPack {
  title: string;
  description: string;
  keywords: string;
  heading: string;
}

const LOCALIZED_HOME_SEO: Record<SupportedLanguage, LocalizedHomeSeoPack> = {
  en: {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    keywords: HOME_KEYWORDS,
    heading: `${SITE_NAME} – ${TOOLS.length} Free Browser PDF & Image Tools`,
  },
  hi: {
    title: 'Smart PDF Studio – मुफ़्त ऑनलाइन PDF और इमेज टूल्स',
    description:
      'ब्राउज़र में 100% मुफ़्त PDF मर्ज, कंप्रेस, स्प्लिट, कन्वर्ट, एडिट और साइन करें। बिना फाइल अपलोड किए 80 प्राइवेट PDF व इमेज टूल्स।',
    keywords:
      'PDF टूल्स, PDF मर्ज, PDF कंप्रेस, PDF से Word, JPG से PDF, फ्री ऑनलाइन PDF एडिटर, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} मुफ़्त ऑनलाइन PDF और इमेज टूल्स`,
  },
  es: {
    title: 'Smart PDF Studio – Herramientas PDF e Imagen Gratis Online',
    description:
      'Edita, une, divide, comprime, convierte y firma PDF e imágenes 100% gratis en tu navegador. Sin subir archivos, 80 herramientas privadas.',
    keywords:
      'herramientas PDF, unir PDF, comprimir PDF, dividir PDF, PDF a Word, JPG a PDF, editor PDF gratis online, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} Herramientas PDF e Imagen Gratis`,
  },
  pt: {
    title: 'Smart PDF Studio – Ferramentas de PDF e Imagem Grátis Online',
    description:
      'Edite, junte, divida, comprima, converta e assine PDFs e imagens 100% grátis no navegador. Sem uploads, 80 ferramentas locais e privadas.',
    keywords:
      'ferramentas PDF, juntar PDF, comprimir PDF, dividir PDF, PDF para Word, JPG para PDF, editor PDF grátis online, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} Ferramentas de PDF e Imagem Grátis`,
  },
  id: {
    title: 'Smart PDF Studio – Alat PDF & Gambar Online Gratis',
    description:
      'Edit, gabung, pisah, kompres, konversi, dan tanda tangani PDF & gambar 100% gratis di browser. Tanpa unggah file, 80 alat privat lokal.',
    keywords:
      'alat PDF, gabung PDF, kompres PDF, pisah PDF, PDF ke Word, JPG ke PDF, editor PDF gratis online, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} Alat PDF & Gambar Online Gratis`,
  },
  ru: {
    title: 'Smart PDF Studio – Бесплатные Онлайн PDF и Фото Инструменты',
    description:
      'Объединяйте, сжимайте, разделяйте, конвертируйте и подписывайте PDF и изображения 100% бесплатно в браузере без загрузки файлов на сервер.',
    keywords:
      'PDF инструменты, объединить PDF, сжать PDF, разделить PDF, PDF в Word, JPG в PDF, бесплатный PDF редактор онлайн, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} Бесплатных PDF и Фото Инструментов`,
  },
  de: {
    title: 'Smart PDF Studio – Kostenlose Online PDF- & Bild-Tools',
    description:
      'PDFs & Bilder 100% kostenlos im Browser bearbeiten, zusammenfügen, komprimieren, umwandeln und signieren. Ohne Upload, 80 private Tools.',
    keywords:
      'PDF Tools, PDF zusammenfügen, PDF komprimieren, PDF teilen, PDF in Word, kostenloser PDF Editor online, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} Kostenlose PDF- & Bild-Tools`,
  },
  fr: {
    title: 'Smart PDF Studio – Outils PDF et Image Gratuits en Ligne',
    description:
      'Modifiez, fusionnez, divisez, compressez, convertissez et signez vos PDF et images 100% gratuitement dans votre navigateur, sans envoi serveur.',
    keywords:
      'outils PDF, fusionner PDF, compresser PDF, diviser PDF, PDF en Word, éditeur PDF gratuit en ligne, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} Outils PDF & Image Gratuits`,
  },
  ar: {
    title: 'Smart PDF Studio – أدوات PDF والصور المجانية عبر المتصفح',
    description:
      'دمج وضغط وتقسيم وتحويل وتوقيع ملفات PDF والصور مجاناً 100% داخل متصفحك بدون رفع الملفات لأي خادم عبر 80 أداة سريعة وآمنة.',
    keywords:
      'أدوات PDF, دمج PDF, ضغط PDF, تقسيم PDF, تحويل PDF إلى Word, محرر PDF مجاني, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} أداة PDF وصور مجانية`,
  },
  zh: {
    title: 'Smart PDF Studio – 免费在线 PDF 与图片处理工具',
    description:
      '在浏览器中 100% 免费合并、压缩、拆分、转换和签名 PDF 与图片。无需上传文件，80 款本地隐私工具极速处理。',
    keywords:
      'PDF工具, 合并PDF, 压缩PDF, 拆分PDF, PDF转Word, 图片转PDF, 免费在线PDF编辑器, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} 款免费在线 PDF 与图片工具`,
  },
  ja: {
    title: 'Smart PDF Studio – 無料オンライン PDF・画像ツール',
    description:
      'ブラウザ上で100%無料・安全にPDFや画像の結合・圧縮・分割・変換・署名が可能。ファイル送信不要の80種類のローカル処理ツール。',
    keywords:
      'PDFツール, PDF結合, PDF圧縮, PDF分割, PDF Word変換, 無料オンラインPDF編集, Smart PDF Studio',
    heading: `${SITE_NAME} – ${TOOLS.length} 種類の無料 PDF・画像ツール`,
  },
};

export function getLocalizedHomeSeo(lang: SupportedLanguage = 'en'): LocalizedHomeSeoPack {
  return LOCALIZED_HOME_SEO[lang] || LOCALIZED_HOME_SEO.en;
}

const TOOL_TITLE_LABELS: Record<SupportedLanguage, { long: string; short: string }> = {
  en: { long: 'Free Online Tool', short: 'Free Tool' },
  hi: { long: 'मुफ़्त ऑनलाइन टूल', short: 'मुफ़्त टूल' },
  es: { long: 'Gratis Online', short: 'Gratis' },
  pt: { long: 'Grátis Online', short: 'Grátis' },
  id: { long: 'Gratis Online', short: 'Gratis' },
  ru: { long: 'Бесплатно Онлайн', short: 'Бесплатно' },
  de: { long: 'Kostenlos Online', short: 'Kostenlos' },
  fr: { long: 'Gratuit en Ligne', short: 'Gratuit' },
  ar: { long: 'أداة مجانية أونلاين', short: 'مجاني' },
  zh: { long: '免费在线工具', short: '免费工具' },
  ja: { long: '無料オンラインツール', short: '無料ツール' },
};

const TOOL_DESC_SUFFIX: Record<SupportedLanguage, { long: string; short: string }> = {
  en: {
    long: ' 100% free & private in your browser with zero file uploads.',
    short: ' Free & private in your browser—no uploads.',
  },
  hi: {
    long: ' 100% मुफ़्त और सुरक्षित—सीधे आपके ब्राउज़र में, बिना फ़ाइल अपलोड किए।',
    short: ' मुफ़्त और निजी, सीधे ब्राउज़र में।',
  },
  es: {
    long: ' 100% gratis y privado en tu navegador, sin subir archivos.',
    short: ' Gratis y privado en tu navegador.',
  },
  pt: {
    long: ' 100% grátis e privado no seu navegador, sem enviar arquivos.',
    short: ' Grátis e privado no navegador.',
  },
  id: {
    long: ' 100% gratis & privat langsung di browser Anda tanpa unggah file.',
    short: ' Gratis & privat di browser tanpa unggah.',
  },
  ru: {
    long: ' 100% бесплатно и приватно в браузере без загрузки файлов.',
    short: ' Бесплатно и локально в браузере.',
  },
  de: {
    long: ' 100% kostenlos & privat im Browser, ganz ohne Datei-Upload.',
    short: ' Kostenlos & privat im Browser.',
  },
  fr: {
    long: ' 100% gratuit et privé dans votre navigateur, sans envoi de fichier.',
    short: ' Gratuit et privé dans votre navigateur.',
  },
  ar: {
    long: ' مجاني وخاص 100% داخل متصفحك بدون رفع أي ملفات.',
    short: ' مجاني وآمن داخل المتصفح.',
  },
  zh: {
    long: ' 在浏览器中100%免费本地处理，无需上传文件，保护隐私。',
    short: ' 浏览器免费本地处理，无需上传。',
  },
  ja: {
    long: ' ファイル送信不要・ブラウザ内で100%無料＆安全に処理します。',
    short: ' ブラウザ内で無料・安全に処理。',
  },
};

export interface HreflangAlternate {
  hreflang: string;
  href: string;
}

export function buildHreflangAlternates(origin: string, routePath: string): HreflangAlternate[] {
  const alternates: HreflangAlternate[] = SUPPORTED_LANG_CODES.map((langCode) => ({
    hreflang: langCode,
    href: resolveAbsoluteUrl(origin, buildLocalizedPath(routePath, langCode)),
  }));
  alternates.push({
    hreflang: 'x-default',
    href: resolveAbsoluteUrl(origin, buildLocalizedPath(routePath, 'en')),
  });
  return alternates;
}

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

export function buildToolSeoTitle(toolName: string, lang: SupportedLanguage = 'en'): string {
  const labels = TOOL_TITLE_LABELS[lang] || TOOL_TITLE_LABELS.en;
  const longTitle = `${toolName} – ${labels.long} | ${SITE_NAME}`;
  if (longTitle.length <= 64) return longTitle;
  const mediumTitle = `${toolName} – ${labels.short} | ${SITE_NAME}`;
  if (mediumTitle.length <= 64) return mediumTitle;
  return `${toolName} | ${SITE_NAME}`;
}

export function buildToolSeoDescription(
  tool: ToolDefinition,
  lang: SupportedLanguage = 'en'
): string {
  const baseDesc = tool.description.replace(/\s+/g, ' ').trim();
  const suffixes = TOOL_DESC_SUFFIX[lang] || TOOL_DESC_SUFFIX.en;
  if (baseDesc.length + suffixes.long.length <= 160) {
    return `${baseDesc}${suffixes.long}`;
  }
  if (baseDesc.length + suffixes.short.length <= 160) {
    return `${baseDesc}${suffixes.short}`;
  }
  return truncateAtWord(baseDesc, 158);
}

export function buildToolSeoKeywords(
  tool: ToolDefinition,
  lang: SupportedLanguage = 'en'
): string {
  const localLabel = (TOOL_TITLE_LABELS[lang] || TOOL_TITLE_LABELS.en).long.toLowerCase();
  const terms = new Set<string>([
    tool.name,
    `${tool.name.toLowerCase()} ${localLabel}`,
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

export function buildHomeJsonLd(
  origin: string,
  lang: SupportedLanguage = 'en'
): Record<string, unknown> {
  const rootUrl = resolveAbsoluteUrl(origin, '/');
  const localizedHomeUrl = resolveAbsoluteUrl(origin, buildLocalizedPath('/', lang));
  const homeSeo = getLocalizedHomeSeo(lang);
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
        '@id': `${rootUrl}#organization`,
        name: PUBLISHER_NAME,
        alternateName: SITE_NAME,
        url: rootUrl,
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
        description: homeSeo.description,
      },
      {
        '@type': 'WebSite',
        '@id': `${localizedHomeUrl}#website`,
        name: SITE_NAME,
        url: localizedHomeUrl,
        description: homeSeo.description,
        inLanguage: [...SUPPORTED_LANG_CODES],
        publisher: { '@id': `${rootUrl}#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${localizedHomeUrl}?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'WebApplication',
        '@id': `${localizedHomeUrl}#webapp`,
        name: SITE_NAME,
        url: localizedHomeUrl,
        image: ogImageUrl,
        inLanguage: lang,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'All',
        browserRequirements: 'Requires HTML5 and JavaScript',
        isAccessibleForFree: true,
        description: homeSeo.description,
        publisher: { '@id': `${rootUrl}#organization` },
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
        '@id': `${localizedHomeUrl}#popular-tools`,
        name: 'Popular PDF & Image Tools',
        numberOfItems: featuredTools.length,
        itemListElement: featuredTools.map((t, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: t.name,
          description: t.shortDescription,
          url: resolveAbsoluteUrl(origin, buildLocalizedPath(`/tool/${t.id}`, lang)),
        })),
      },
      {
        '@type': 'FAQPage',
        '@id': `${localizedHomeUrl}#faq`,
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
  const siteUrl = resolveAbsoluteUrl(origin, buildLocalizedPath('/', lang));
  const toolUrl = resolveAbsoluteUrl(origin, buildLocalizedPath(`/tool/${tool.id}`, lang));
  const ogImageUrl = resolveAbsoluteUrl(origin, OG_IMAGE_PATH);
  const seoDesc = buildToolSeoDescription(tool, lang);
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
        inLanguage: lang,
        applicationCategory: 'UtilitiesApplication',
        applicationSubCategory: `${tool.category} Tool`,
        operatingSystem: 'All',
        browserRequirements: 'Requires HTML5 and JavaScript',
        isAccessibleForFree: true,
        keywords: buildToolSeoKeywords(tool, lang),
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
            item: resolveAbsoluteUrl(origin, buildLocalizedPath('/sitemap', lang)),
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
        name: `${tool.name} – ${SITE_NAME}`,
        inLanguage: lang,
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

export function buildSitePageJsonLd(
  pageId: SitePageId,
  origin: string,
  lang: SupportedLanguage = 'en'
): Record<string, unknown> {
  const doc = getLocalizedSitePageMeta(pageId, lang);
  const siteUrl = resolveAbsoluteUrl(origin, buildLocalizedPath('/', lang));
  const pageUrl = resolveAbsoluteUrl(origin, buildLocalizedPath(doc.slug, lang));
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
        inLanguage: lang,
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

export function buildSitemapJsonLd(
  origin: string,
  lang: SupportedLanguage = 'en'
): Record<string, unknown> {
  const siteUrl = resolveAbsoluteUrl(origin, buildLocalizedPath('/', lang));
  const sitemapUrl = resolveAbsoluteUrl(origin, buildLocalizedPath('/sitemap', lang));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${sitemapUrl}#collection`,
        name: `Sitemap – All ${TOOLS.length} PDF & Image Tools | ${SITE_NAME}`,
        description: `Complete HTML & XML sitemap directory covering all ${TOOLS.length} browser PDF and image tools, Trust pages, and Legal policies for ${SITE_NAME}.`,
        url: sitemapUrl,
        inLanguage: lang,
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
          url: resolveAbsoluteUrl(origin, buildLocalizedPath(`/tool/${t.id}`, lang)),
        })),
      },
    ],
  };
}
