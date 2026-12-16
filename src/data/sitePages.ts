import { SitePageDocument, SitePageId } from '../types';
import { ABOUT_PAGE, CONTACT_PAGE } from './aboutContactPages';
import {
  COOKIE_POLICY_PAGE,
  DISCLAIMER_PAGE,
  PRIVACY_POLICY_PAGE,
  TERMS_CONDITIONS_PAGE,
} from './legalPages';
import { parseLocalizedPath } from '../utilities/localeRouting';

export const SITE_PAGE_ORDER: SitePageId[] = [
  'about',
  'contact',
  'privacy-policy',
  'terms-and-conditions',
  'disclaimer',
  'cookie-policy',
];

export const SITE_PAGES: Record<SitePageId, SitePageDocument> = {
  about: ABOUT_PAGE,
  contact: CONTACT_PAGE,
  'privacy-policy': PRIVACY_POLICY_PAGE,
  'terms-and-conditions': TERMS_CONDITIONS_PAGE,
  disclaimer: DISCLAIMER_PAGE,
  'cookie-policy': COOKIE_POLICY_PAGE,
};

export function resolveSitePageFromLocation(
  pathname: string = window.location.pathname,
  search: string = window.location.search
): SitePageId | null {
  const { routePath } = parseLocalizedPath(pathname);
  const cleanPath = routePath.replace(/\/+$/, '').toLowerCase();
  const normalizedSlug = cleanPath.startsWith('/') ? cleanPath.slice(1) : cleanPath;

  if (normalizedSlug && (SITE_PAGE_ORDER as string[]).includes(normalizedSlug)) {
    return normalizedSlug as SitePageId;
  }

  try {
    const params = new URLSearchParams(search);
    const queryPage = params.get('page')?.toLowerCase().trim();
    if (queryPage && (SITE_PAGE_ORDER as string[]).includes(queryPage)) {
      return queryPage as SitePageId;
    }
  } catch {
    // Ignore malformed query strings
  }

  return null;
}
