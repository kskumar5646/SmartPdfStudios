import { SupportedLanguage } from '../types';
import { stripBasePath } from './basePath';

export const DEFAULT_LANGUAGE: SupportedLanguage = 'en';

export const SUPPORTED_LANG_CODES: readonly SupportedLanguage[] = [
  'en',
  'hi',
  'es',
  'pt',
  'id',
  'ru',
  'de',
  'fr',
  'ar',
  'zh',
  'ja',
] as const;

const SUPPORTED_LANG_SET = new Set<string>(SUPPORTED_LANG_CODES);

export function isSupportedLanguage(value: string | null | undefined): value is SupportedLanguage {
  return Boolean(value && SUPPORTED_LANG_SET.has(value.toLowerCase()));
}

/**
 * Parses a URL pathname into an optional explicit language prefix and the underlying route path.
 * Examples:
 * - "/"                  -> { lang: null, routePath: "/" }
 * - "/tool/merge-pdf"    -> { lang: null, routePath: "/tool/merge-pdf" }
 * - "/pt"                -> { lang: "pt", routePath: "/" }
 * - "/pt/"               -> { lang: "pt", routePath: "/" }
 * - "/pt/tool/merge-pdf" -> { lang: "pt", routePath: "/tool/merge-pdf" }
 * - "/en/about"          -> { lang: "en", routePath: "/about" }
 */
export function parseLocalizedPath(pathname: string): {
  lang: SupportedLanguage | null;
  routePath: string;
} {
  const cleanRaw = stripBasePath(pathname || '/');
  const trimmed = cleanRaw.replace(/\/+$/, '') || '/';
  if (trimmed === '/') {
    return { lang: null, routePath: '/' };
  }

  const segments = trimmed.split('/').filter(Boolean);
  const first = segments[0]?.toLowerCase();
  if (first && SUPPORTED_LANG_SET.has(first)) {
    const rest = segments.slice(1);
    return {
      lang: first as SupportedLanguage,
      routePath: rest.length > 0 ? `/${rest.join('/')}` : '/',
    };
  }

  return { lang: null, routePath: trimmed };
}

/**
 * Builds a clean SEO-friendly path for a given route and language.
 * English uses clean root paths ("/", "/tool/merge-pdf"), while other languages use
 * dedicated sub-paths ("/pt", "/pt/tool/merge-pdf", "/es/about", "/id/tool/compress-pdf").
 */
export function buildLocalizedPath(routePath: string, lang: SupportedLanguage): string {
  const normalizedRoute =
    !routePath || routePath === '/'
      ? '/'
      : `/${routePath.replace(/^\/+/, '').replace(/\/+$/, '')}`;

  if (lang === DEFAULT_LANGUAGE) {
    return normalizedRoute;
  }

  return normalizedRoute === '/' ? `/${lang}` : `/${lang}${normalizedRoute}`;
}

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|googlebot|bingbot|yandex|baiduspider|duckduckbot|applebot|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegrambot|discordbot|pinterest|lighthouse|pagespeed|headlesschrome/i;

/**
 * Returns true if the current user-agent appears to be a search crawler or link-preview bot.
 * Crawlers must never be auto-redirected based on Accept-Language/navigator.languages.
 */
export function isSearchEngineBot(userAgent?: string): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  return BOT_UA_PATTERN.test(ua);
}

/**
 * Maps browser language tags (e.g. "pt-BR", "es-MX", "id-ID", "in-ID", "hi-IN")
 * to our supported language codes, falling back cleanly to English.
 */
export function detectBrowserLanguage(): SupportedLanguage {
  if (typeof navigator === 'undefined') return DEFAULT_LANGUAGE;

  const candidates: string[] = [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    candidates.push(...navigator.languages);
  }
  if (navigator.language) {
    candidates.push(navigator.language);
  }

  for (const rawTag of candidates) {
    if (!rawTag || typeof rawTag !== 'string') continue;
    const primary = rawTag.trim().toLowerCase().split(/[-_]/)[0];
    if (!primary) continue;
    // Legacy ISO 639-1 code for Indonesian ("in") used by some older Android WebViews
    if (primary === 'in') return 'id';
    if (SUPPORTED_LANG_SET.has(primary)) {
      return primary as SupportedLanguage;
    }
  }

  return DEFAULT_LANGUAGE;
}

/**
 * Resolves the active language on initial app load with SEO-safe precedence:
 * 1. Explicit language prefix in URL (/pt/..., /es/..., /id/..., /en/...) ALWAYS wins.
 * 2. Saved manual preference in localStorage wins next.
 * 3. For first-time human visitors without a saved preference, auto-detect from browser language.
 *    Search engine bots stay on the canonical URL's language ('en' for unprefixed URLs).
 */
export function resolveInitialLanguage(
  pathname: string,
  savedLang: string | null | undefined
): { lang: SupportedLanguage; autoDetected: boolean; hasUrlPrefix: boolean } {
  const { lang: urlLang } = parseLocalizedPath(pathname);
  if (urlLang) {
    return { lang: urlLang, autoDetected: false, hasUrlPrefix: true };
  }

  if (isSupportedLanguage(savedLang)) {
    return { lang: savedLang, autoDetected: false, hasUrlPrefix: false };
  }

  if (isSearchEngineBot()) {
    return { lang: DEFAULT_LANGUAGE, autoDetected: false, hasUrlPrefix: false };
  }

  const detected = detectBrowserLanguage();
  return {
    lang: detected,
    autoDetected: detected !== DEFAULT_LANGUAGE,
    hasUrlPrefix: false,
  };
}
