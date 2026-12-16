import React, { useState } from 'react';
import { HeroIllustration } from './HeroIllustration';
import { BrandLogo } from '../icons/BrandLogo';
import { TranslationDictionary } from '../translations';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { searchToolsSmart } from '../tools/toolSearchHelper';
import { ToolDefinition, SupportedLanguage } from '../types';
import { Search, ShieldCheck, Zap, Monitor, Award, ArrowRight, UploadCloud } from 'lucide-react';

interface HeroProps {
  t: TranslationDictionary;
  tools: ToolDefinition[];
  currentLang: SupportedLanguage;
  onSelectTool: (tool: ToolDefinition) => void;
  onSearchSubmit: (query: string) => void;
  onQuickDropFiles?: (files: File[]) => void;
}

export const Hero: React.FC<HeroProps> = React.memo(({
  t,
  tools,
  currentLang,
  onSelectTool,
  onSearchSubmit,
  onQuickDropFiles,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  const matchedTools = searchQuery.trim()
    ? searchToolsSmart(tools, searchQuery).slice(0, 6)
    : [];

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      onSearchSubmit(searchQuery);
      setShowDropdown(false);
    }
  };

  return (
    <section className="relative overflow-x-clip bg-[#04183a] bg-gradient-to-br from-[#04183a] via-[#0a3885] to-[#041b42] pt-6 pb-8 sm:pt-8 sm:pb-10 lg:pt-12 lg:pb-12 text-white">
      {/* Subtle sweeping blue wave ribbons matching mockup */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <svg
          viewBox="0 0 1440 480"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="absolute inset-0 w-full h-full object-cover opacity-45"
          preserveAspectRatio="none"
        >
          <path
            d="M-80 340 C 260 220, 680 420, 1520 120 L 1520 480 L -80 480 Z"
            fill="url(#heroWave1)"
          />
          <path
            d="M-60 260 C 340 120, 820 340, 1520 60"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeOpacity="0.28"
          />
          <path
            d="M-60 390 C 380 280, 900 450, 1520 210"
            stroke="#60a5fa"
            strokeWidth="1.5"
            strokeOpacity="0.25"
          />
          <defs>
            <linearGradient id="heroWave1" x1="0" y1="120" x2="1440" y2="480" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0f4eb8" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#031333" stopOpacity="0.1" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
          {/* Left Column: Big PDF Emblem + Headline + Search Bar */}
          <div className="lg:col-span-7 flex flex-col text-left min-w-0">
            <div className="flex items-start sm:items-center gap-4 sm:gap-5 mb-4 min-w-0">
              <div className="hidden sm:block shrink-0">
                <BrandLogo size={88} showText={false} />
              </div>
              <div className="min-w-0">
                <h1 className="text-[26px] leading-[1.2] sm:text-5xl lg:text-[46px] lg:leading-[52px] font-extrabold tracking-tight text-white">
                  {t.heroHeadingBefore}
                  <span className="text-cyan-400">{t.heroHeadingPdf}</span>
                  {t.heroHeadingAfter}
                </h1>
                <p className="text-base sm:text-xl font-bold text-white/95 mt-1.5 tracking-tight">
                  {t.tagline}
                </p>
              </div>
            </div>

            <p className="text-blue-100/85 text-sm sm:text-base leading-relaxed mb-6 sm:mb-7 max-w-2xl">
              {t.heroDescription}
            </p>

            {/* White Search Bar with Integrated Royal Blue Search Button */}
            <div className="relative w-full max-w-2xl">
              <form
                onSubmit={handleSearch}
                className="flex items-center bg-white rounded-xl p-1 sm:p-1.5 shadow-2xl border border-white/20 gap-1"
              >
                <div className="pl-2.5 sm:pl-3 pr-1 sm:pr-2 text-slate-400 pointer-events-none shrink-0">
                  <Search className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setShowDropdown(true);
                  }}
                  onFocus={() => setShowDropdown(true)}
                  placeholder={t.searchPlaceholder}
                  className="flex-1 min-w-0 py-2 px-1 bg-transparent text-slate-800 placeholder-slate-400 text-xs sm:text-base focus:outline-hidden"
                />
                <button
                  type="submit"
                  className="px-3.5 sm:px-7 py-2 sm:py-2.5 rounded-lg bg-[#1665d8] hover:bg-[#1254b5] text-white font-bold text-xs sm:text-sm shadow-sm transition active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  {t.searchButton}
                </button>
              </form>

              {/* Live Search Autocomplete Dropdown */}
              {showDropdown && matchedTools.length > 0 && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowDropdown(false)} />
                  <div className="absolute left-0 right-0 mt-2 bg-white dark:bg-[#091830] border border-slate-200 dark:border-cyan-500/30 rounded-xl shadow-2xl p-2 z-40">
                    <div className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800">
                      {t.ws.matchingTools} ({matchedTools.length})
                    </div>
                    {matchedTools.map((tool) => (
                      <button
                        key={tool.id}
                        onClick={() => {
                          onSelectTool(tool);
                          setShowDropdown(false);
                          setSearchQuery('');
                        }}
                        className="w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between hover:bg-blue-50 dark:hover:bg-slate-800/80 transition group cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-[#1665d8] dark:bg-cyan-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#172b4d] dark:text-white group-hover:text-[#1665d8] dark:group-hover:text-cyan-400 transition truncate">
                              {tool.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                              {tool.shortDescription}
                            </div>
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#1665d8] dark:group-hover:text-cyan-400 transition shrink-0" />
                      </button>
                    ))}
                  </div>
                </>
              )}

              {/* Subtle Smart Homepage Drop hint + click picker */}
              {onQuickDropFiles && (
                <label className="mt-3 inline-flex items-center gap-2 text-xs text-cyan-200/90 hover:text-white cursor-pointer transition">
                  <UploadCloud className="w-4 h-4 text-cyan-300 shrink-0" />
                  <span className="underline decoration-cyan-400/40 underline-offset-4">{ft.dropStripLabel}</span>
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        onQuickDropFiles(Array.from(e.target.files));
                        e.target.value = '';
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </div>

          {/* Right Column: Laptop + Floating App Icons */}
          <div className="lg:col-span-5 flex justify-center items-center min-w-0">
            <HeroIllustration />
          </div>
        </div>

        {/* Bottom Row inside Hero: 4 Frosted Navy Trust Badges matching mockup */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5 mt-7 sm:mt-8">
          <div className="px-4 py-3.5 rounded-xl bg-[#0c2e6b]/90 border border-blue-400/25 flex items-center gap-3.5 shadow-sm">
            <div className="w-10 h-10 rounded-full bg-[#164b9e]/80 border border-blue-300/30 flex items-center justify-center text-cyan-300 shrink-0">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-bold text-white leading-tight">{t.badge1Title}</div>
              <div className="text-[11px] text-blue-100/80 mt-0.5">{t.badge1Sub}</div>
            </div>
          </div>

          <div className="px-4 py-3.5 rounded-xl bg-[#0c2e6b]/90 border border-blue-400/25 flex items-center gap-3.5 shadow-sm">
            <div className="w-10 h-10 rounded-full bg-[#164b9e]/80 border border-blue-300/30 flex items-center justify-center text-cyan-300 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-bold text-white leading-tight">{t.badge2Title}</div>
              <div className="text-[11px] text-blue-100/80 mt-0.5">{t.badge2Sub}</div>
            </div>
          </div>

          <div className="px-4 py-3.5 rounded-xl bg-[#0c2e6b]/90 border border-blue-400/25 flex items-center gap-3.5 shadow-sm">
            <div className="w-10 h-10 rounded-full bg-[#164b9e]/80 border border-blue-300/30 flex items-center justify-center text-cyan-300 shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-bold text-white leading-tight">{t.badge3Title}</div>
              <div className="text-[11px] text-blue-100/80 mt-0.5">{t.badge3Sub}</div>
            </div>
          </div>

          <div className="px-4 py-3.5 rounded-xl bg-[#0c2e6b]/90 border border-blue-400/25 flex items-center gap-3.5 shadow-sm">
            <div className="w-10 h-10 rounded-full bg-[#164b9e]/80 border border-blue-300/30 flex items-center justify-center text-cyan-300 shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-bold text-white leading-tight">{t.badge4Title}</div>
              <div className="text-[11px] text-blue-100/80 mt-0.5">{t.badge4Sub}</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});
