import React from 'react';
import { BrandLogo } from '../icons/BrandLogo';
import { TranslationDictionary, VISUAL_CATEGORY_TRANSLATIONS, getLocalizedCategoryName } from '../translations';
import { Mail, ShieldCheck } from 'lucide-react';
import { SupportedLanguage, ToolCategory, SitePageId } from '../types';

interface FooterProps {
  t: TranslationDictionary;
  currentLang: SupportedLanguage;
  onNavigateCategory: (category: ToolCategory) => void;
  onNavigateHome: () => void;
  onOpenAbout: () => void;
  onOpenContact: () => void;
  onOpenPage?: (pageId: SitePageId) => void;
  onOpenSitemap?: () => void;
}

export const Footer: React.FC<FooterProps> = React.memo(({
  t,
  currentLang,
  onNavigateCategory,
  onNavigateHome,
  onOpenAbout,
  onOpenContact,
  onOpenPage,
}) => {

  const handlePageLinkClick = (e: React.MouseEvent, pageId: SitePageId) => {
    e.preventDefault();
    if (onOpenPage) {
      onOpenPage(pageId);
    } else if (pageId === 'about') {
      onOpenAbout();
    } else if (pageId === 'contact') {
      onOpenContact();
    }
  };

  const visCat = VISUAL_CATEGORY_TRANSLATIONS[currentLang] || VISUAL_CATEGORY_TRANSLATIONS.en;

  return (
    <footer className="bg-[#041838] border-t border-blue-900/50 pt-12 pb-8 text-blue-100/80 text-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 pb-10 border-b border-blue-900/60">
          {/* Col 1: Brand + Social Icons */}
          <div className="lg:col-span-4 space-y-5">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigateHome();
              }}
              className="flex items-center text-left focus:outline-hidden cursor-pointer"
            >
              <BrandLogo size={44} showText={true} subtitle={t.appSubtitle} />
            </a>

            <div className="flex items-center gap-2.5 pt-1">
              {[
                { label: 'YouTube', glyph: '▶', title: 'YouTube – Smart PDF Studio Group' },
                { label: 'Facebook', glyph: 'f', title: 'Facebook – Smart PDF Studio Group' },
              ].map((soc) => (
                <a
                  key={soc.label}
                  href="/contact"
                  aria-label={soc.label}
                  title={soc.title}
                  onClick={(e) => handlePageLinkClick(e, 'contact')}
                  className="w-8 h-8 rounded-full bg-[#0d2d63] hover:bg-[#1665d8] border border-blue-400/25 flex items-center justify-center text-white text-[11px] font-bold transition"
                >
                  {soc.glyph}
                </a>
              ))}
            </div>
          </div>

          {/* Col 2: Tools */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              {t.ws.footerToolsHeading}
            </h4>
            <ul className="space-y-2 text-blue-100/75">
              <li>
                <button
                  onClick={() => onNavigateCategory('All')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.navAllTools}
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigateCategory('Convert')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {getLocalizedCategoryName('Convert', currentLang)}
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigateCategory('Organize')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {visCat['organize-pdf']?.title || 'Organize PDF'}
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigateCategory('Edit')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {visCat['edit-pdf']?.title || 'Edit PDF'}
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigateCategory('Image')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {visCat['image-tools']?.title || 'Image Tools'}
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigateCategory('Utilities')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {visCat['utilities']?.title || 'Utilities'}
                </button>
              </li>
            </ul>
          </div>

          {/* Col 3: Legal & Trust Pages */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              {t.ws.footerLegalHeading}
            </h4>
            <ul className="space-y-2 text-blue-100/75">
              <li>
                <a
                  href="/about"
                  onClick={(e) => handlePageLinkClick(e, 'about')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.navAbout}
                </a>
              </li>
              <li>
                <a
                  href="/contact"
                  onClick={(e) => handlePageLinkClick(e, 'contact')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.navContact}
                </a>
              </li>
              <li>
                <a
                  href="/privacy-policy"
                  onClick={(e) => handlePageLinkClick(e, 'privacy-policy')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.ws.footerPrivacyPolicy}
                </a>
              </li>
              <li>
                <a
                  href="/terms-and-conditions"
                  onClick={(e) => handlePageLinkClick(e, 'terms-and-conditions')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.ws.footerTermsConditions}
                </a>
              </li>
              <li>
                <a
                  href="/disclaimer"
                  onClick={(e) => handlePageLinkClick(e, 'disclaimer')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.ws.footerDisclaimer}
                </a>
              </li>
              <li>
                <a
                  href="/cookie-policy"
                  onClick={(e) => handlePageLinkClick(e, 'cookie-policy')}
                  className="hover:text-cyan-300 transition cursor-pointer"
                >
                  {t.ws.footerCookiePolicy}
                </a>
              </li>
            </ul>
          </div>

          {/* Col 4: Direct Support & Privacy */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              {t.navContact}
            </h4>
            <p className="text-xs text-blue-100/75 leading-relaxed">
              100% browser-based processing. Your files stay on your device and are never uploaded to external servers.
            </p>
            <div className="space-y-2 pt-1">
              <a
                href="mailto:smartpdfstudio2026@gmail.com"
                className="inline-flex items-center gap-2 text-xs font-medium text-cyan-300 hover:text-cyan-200 transition break-all"
              >
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span>smartpdfstudio2026@gmail.com</span>
              </a>
              <div className="flex items-center gap-2 text-[11px] text-emerald-300/90 font-medium">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Zero-Upload Local Processing</span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Copyright & Quick Links Row */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-blue-200/70 text-xs">
          <div>
            © {new Date().getFullYear()} Smart PDF Studio Group (India). {t.footerRights}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a
              href="/privacy-policy"
              onClick={(e) => handlePageLinkClick(e, 'privacy-policy')}
              className="hover:text-white transition"
            >
              {t.ws.footerPrivacy}
            </a>
            <span className="text-blue-400/40">|</span>
            <a
              href="/terms-and-conditions"
              onClick={(e) => handlePageLinkClick(e, 'terms-and-conditions')}
              className="hover:text-white transition"
            >
              {t.ws.footerTerms}
            </a>
            <span className="text-blue-400/40">|</span>
            <a
              href="/disclaimer"
              onClick={(e) => handlePageLinkClick(e, 'disclaimer')}
              className="hover:text-white transition"
            >
              {t.ws.footerDisclaimer}
            </a>
            <span className="text-blue-400/40">|</span>
            <a
              href="/cookie-policy"
              onClick={(e) => handlePageLinkClick(e, 'cookie-policy')}
              className="hover:text-white transition"
            >
              {t.ws.footerCookiePolicy}
            </a>
            <span className="text-blue-400/40">|</span>
            <a
              href="/about"
              onClick={(e) => handlePageLinkClick(e, 'about')}
              className="hover:text-white transition"
            >
              {t.navAbout}
            </a>
            <span className="text-blue-400/40">|</span>
            <a
              href="/contact"
              onClick={(e) => handlePageLinkClick(e, 'contact')}
              className="hover:text-white transition"
            >
              {t.navContact}
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
});
