import React, { useState } from 'react';
import { BrandLogo } from '../icons/BrandLogo';
import {
  SUPPORTED_LANGUAGES,
  TranslationDictionary,
  VISUAL_CATEGORY_TRANSLATIONS,
  formatLocalizedToolCount,
} from '../translations';
import { SupportedLanguage, ToolCategory } from '../types';
import {
  TOOLS,
  VISUAL_CATEGORIES,
  filterToolsByVisualCategory,
} from '../tools/toolRegistry';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { Globe, Moon, Sun, Menu, X, ChevronDown, Home, Search } from 'lucide-react';

interface HeaderProps {
  currentLang: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  isDark: boolean;
  onThemeToggle: () => void;
  t: TranslationDictionary;
  onNavigate: (section: 'home' | 'tools' | 'categories' | 'about' | 'contact') => void;
  onSelectCategoryFilter?: (category: ToolCategory, visualCategoryId?: string) => void;
  onOpenAbout: () => void;
  onOpenContact: () => void;
  onOpenCommandPalette?: () => void;
}

export const Header: React.FC<HeaderProps> = React.memo(({
  currentLang,
  onLanguageChange,
  isDark,
  onThemeToggle,
  t,
  onNavigate,
  onSelectCategoryFilter,
  onOpenAbout,
  onOpenContact,
  onOpenCommandPalette,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileCatsOpen, setMobileCatsOpen] = useState(false);
  const [langDropdownOpen, setLangDropdownOpen] = useState(false);
  const [catDropdownOpen, setCatDropdownOpen] = useState(false);
  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  const selectedLangObj =
    SUPPORTED_LANGUAGES.find((l) => l.code === currentLang) || SUPPORTED_LANGUAGES[0];

  const handleNavClick = (section: 'home' | 'tools' | 'categories' | 'about' | 'contact') => {
    setMobileMenuOpen(false);
    setMobileCatsOpen(false);
    setCatDropdownOpen(false);
    setLangDropdownOpen(false);
    if (section === 'about') {
      onOpenAbout();
    } else if (section === 'contact') {
      onOpenContact();
    } else {
      onNavigate(section);
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-gradient-to-r from-[#04183a] via-[#062457] to-[#04183a] border-b border-blue-800/40 shadow-md transition-colors">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 sm:h-18 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Brand Logo & Title */}
        <button
          onClick={() => handleNavClick('home')}
          className="flex items-center text-left focus:outline-hidden group cursor-pointer min-w-0 shrink"
        >
          <BrandLogo size={40} showText={true} subtitle={t.appSubtitle} compactHeader={true} />
        </button>

        {/* Center: Desktop Navigation (lg: 1024px+ so tablets never crowd or wrap) */}
        <nav className="hidden lg:flex items-center gap-0.5 xl:gap-2.5 shrink-0">
          <button
            onClick={() => handleNavClick('home')}
            className="px-2.5 xl:px-3 py-2 text-sm font-semibold text-white border-b-2 border-cyan-400 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <Home className="w-4 h-4 text-cyan-300" />
            <span>{t.navHome}</span>
          </button>

          <button
            onClick={() => handleNavClick('tools')}
            className="px-2.5 xl:px-3 py-2 rounded-lg text-sm font-medium text-blue-100 hover:text-white hover:bg-white/10 flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
          >
            <span>{t.navAllTools}</span>
            <ChevronDown className="w-3.5 h-3.5 text-blue-200/80" />
          </button>

          {/* Categories Dropdown */}
          <div className="relative">
            <button
              onClick={() => {
                setLangDropdownOpen(false);
                setCatDropdownOpen(!catDropdownOpen);
              }}
              className="px-2.5 xl:px-3 py-2 rounded-lg text-sm font-medium text-blue-100 hover:text-white hover:bg-white/10 flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
            >
              <span>{t.navCategories}</span>
              <ChevronDown className="w-3.5 h-3.5 text-blue-200/80" />
            </button>

            {catDropdownOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setCatDropdownOpen(false)} />
                <div className="absolute left-0 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-xl bg-white dark:bg-[#091830] border border-slate-200 dark:border-cyan-500/25 py-2 shadow-2xl z-50">
                  {VISUAL_CATEGORIES.map((cat) => {
                    const localizedCat = VISUAL_CATEGORY_TRANSLATIONS[currentLang]?.[cat.id] || cat;
                    const liveCount = filterToolsByVisualCategory(cat.id, TOOLS).length;
                    const countLabel = formatLocalizedToolCount(liveCount, currentLang);
                    return (
                      <button
                        key={cat.id}
                        onClick={() => {
                          setCatDropdownOpen(false);
                          if (onSelectCategoryFilter) {
                            onSelectCategoryFilter(cat.filterCategory as ToolCategory, cat.id);
                          } else {
                            handleNavClick('categories');
                          }
                        }}
                        className="w-full text-left px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 hover:text-[#0b5ed7] dark:hover:text-cyan-300 flex items-center justify-between transition cursor-pointer"
                      >
                        <span>{localizedCat.title}</span>
                        <span className="text-[10px] text-slate-400">{countLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <a
            href="/about"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('about');
            }}
            className="px-2.5 xl:px-3 py-2 rounded-lg text-sm font-medium text-blue-100 hover:text-white hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
          >
            {t.navAbout}
          </a>

          <a
            href="/contact"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('contact');
            }}
            className="px-2.5 xl:px-3 py-2 rounded-lg text-sm font-medium text-blue-100 hover:text-white hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
          >
            {t.navContact}
          </a>
        </nav>

        {/* Right side: Quick Find, Language Selector, Theme Pill & Mobile/Tablet Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label={ft.quickSearchBtn}
              title={`${ft.quickSearchBtn} (Ctrl+K)`}
              className="flex items-center justify-center gap-2 min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-[36px] px-2 sm:px-3 py-1.5 rounded-lg border border-blue-400/30 bg-[#0b2a5b]/80 hover:bg-[#113775] text-xs font-semibold text-white shadow-xs transition cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="hidden lg:inline whitespace-nowrap">{ft.quickSearchBtn}</span>
              <kbd className="hidden xl:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded bg-[#04183a]/80 border border-blue-400/30 text-cyan-200">
                Ctrl K
              </kbd>
            </button>
          )}

          {/* Language Selector Capsule */}
          <div className="relative">
            <button
              onClick={() => {
                setCatDropdownOpen(false);
                setMobileMenuOpen(false);
                setLangDropdownOpen(!langDropdownOpen);
              }}
              className="flex items-center gap-1.5 sm:gap-2 min-h-[38px] sm:min-h-[36px] px-2 sm:px-3 py-1.5 rounded-lg border border-blue-400/30 bg-[#0b2a5b]/80 hover:bg-[#113775] text-xs font-semibold text-white shadow-xs transition cursor-pointer"
              aria-label="Select language"
            >
              <Globe className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="hidden md:inline">{selectedLangObj.nativeName}</span>
              <span className="md:hidden uppercase text-[11px]">{selectedLangObj.code}</span>
              <ChevronDown className="w-3.5 h-3.5 text-blue-200 shrink-0" />
            </button>

            {langDropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setLangDropdownOpen(false)}
                />
                <div className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-1.5rem)] rounded-xl bg-white dark:bg-[#091830] border border-slate-200 dark:border-cyan-500/25 py-2 shadow-2xl z-50">
                  <div className="px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800 mb-1">
                    {t.ws.languageSettingTitle}
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <button
                        key={lang.code}
                        onClick={() => {
                          onLanguageChange(lang.code);
                          setLangDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3.5 py-2.5 sm:py-2 text-xs flex items-center justify-between transition cursor-pointer ${
                          currentLang === lang.code
                            ? 'bg-blue-50 dark:bg-cyan-500/20 text-[#0b5ed7] dark:text-cyan-300 font-bold'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span>{lang.nativeName}</span>
                          {lang.code === 'en' && (
                            <span className="text-[10px] text-slate-400 font-normal">{t.ws.defaultLabel}</span>
                          )}
                        </span>
                        <span className="text-[10px] text-slate-400 uppercase font-mono">{lang.code}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Sun / Moon Pill Toggle */}
          <button
            onClick={onThemeToggle}
            aria-label="Toggle theme"
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="flex items-center gap-0.5 sm:gap-1 p-1 rounded-full border border-blue-400/30 bg-[#0b2a5b]/80 hover:bg-[#113775] transition cursor-pointer shrink-0"
          >
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                !isDark ? 'bg-amber-400 text-slate-900 shadow-xs' : 'text-blue-200/70'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
            </span>
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                isDark ? 'bg-cyan-400 text-slate-950 shadow-xs' : 'text-blue-200/70'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
            </span>
          </button>

          {/* Mobile & Tablet Menu Hamburger Button (< lg / 1024px) */}
          <button
            onClick={() => {
              setLangDropdownOpen(false);
              setCatDropdownOpen(false);
              setMobileMenuOpen(!mobileMenuOpen);
            }}
            aria-label="Toggle mobile menu"
            aria-expanded={mobileMenuOpen}
            className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center p-2 rounded-lg border border-blue-400/30 bg-[#0b2a5b]/80 text-white hover:bg-[#113775] transition cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile & Tablet Drawer Navigation (< 1024px) */}
      {mobileMenuOpen && (
        <>
          <div
            className="lg:hidden fixed inset-0 top-16 z-30 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="lg:hidden relative z-40 border-t border-blue-800/60 bg-[#04183a] px-4 pt-3 pb-6 space-y-1.5 max-h-[calc(100vh-4.5rem)] overflow-y-auto shadow-2xl">
            <button
              onClick={() => handleNavClick('home')}
              className="w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold text-white bg-white/10 flex items-center gap-2.5 cursor-pointer"
            >
              <Home className="w-4 h-4 text-cyan-300" />
              <span>{t.navHome}</span>
            </button>
            <button
              onClick={() => handleNavClick('tools')}
              className="w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl text-sm font-medium text-blue-100 hover:bg-white/10 flex items-center justify-between cursor-pointer"
            >
              <span>{t.navAllTools}</span>
              <span className="text-[11px] font-mono text-cyan-300">{TOOLS.length}</span>
            </button>

            {/* Collapsible Categories list for Mobile & Tablet */}
            <div>
              <button
                type="button"
                onClick={() => setMobileCatsOpen((v) => !v)}
                className="w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl text-sm font-medium text-blue-100 hover:bg-white/10 flex items-center justify-between cursor-pointer"
              >
                <span>{t.navCategories}</span>
                <ChevronDown
                  className={`w-4 h-4 text-blue-200 transition-transform ${
                    mobileCatsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {mobileCatsOpen && (
                <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-2 pr-1">
                  {VISUAL_CATEGORIES.map((cat) => {
                    const localizedCat = VISUAL_CATEGORY_TRANSLATIONS[currentLang]?.[cat.id] || cat;
                    const liveCount = filterToolsByVisualCategory(cat.id, TOOLS).length;
                    const countLabel = formatLocalizedToolCount(liveCount, currentLang);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setMobileCatsOpen(false);
                          if (onSelectCategoryFilter) {
                            onSelectCategoryFilter(cat.filterCategory as ToolCategory, cat.id);
                          } else {
                            handleNavClick('categories');
                          }
                        }}
                        className="w-full min-h-[40px] text-left px-3 py-2 rounded-lg bg-white/5 hover:bg-white/12 text-xs font-semibold text-blue-100 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate">{localizedCat.title}</span>
                        <span className="text-[10px] text-cyan-300 shrink-0">{countLabel}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <a
              href="/about"
              onClick={(e) => {
                e.preventDefault();
                handleNavClick('about');
              }}
              className="flex items-center w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl text-sm font-medium text-blue-100 hover:bg-white/10"
            >
              {t.navAbout}
            </a>
            <a
              href="/contact"
              onClick={(e) => {
                e.preventDefault();
                handleNavClick('contact');
              }}
              className="flex items-center w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl text-sm font-medium text-blue-100 hover:bg-white/10"
            >
              {t.navContact}
            </a>
          </div>
        </>
      )}
    </header>
  );
});
