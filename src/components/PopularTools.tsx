import React from 'react';
import { ToolDefinition, SupportedLanguage } from '../types';
import { ToolIcon, getToolEdgeClass } from '../icons/ToolIcons';
import { TranslationDictionary } from '../translations';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { ArrowRight, Star, Bookmark } from 'lucide-react';

interface PopularToolsProps {
  popularTools: ToolDefinition[];
  onSelectTool: (tool: ToolDefinition) => void;
  onViewAllTools?: () => void;
  t: TranslationDictionary;
  currentLang?: SupportedLanguage;
  favoriteIds?: string[];
  onToggleFavorite?: (toolId: string) => void;
}

export const PopularTools: React.FC<PopularToolsProps> = React.memo(({
  popularTools,
  onSelectTool,
  onViewAllTools,
  t,
  currentLang = 'en',
  favoriteIds = [],
  onToggleFavorite,
}) => {
  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;
  return (
    <section className="pt-10 pb-8 lg:pt-12 lg:pb-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header matching mockup */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#172b4d] dark:text-white tracking-tight flex items-center gap-2">
              <Star className="w-5 h-5 text-amber-400 fill-amber-400 shrink-0" />
              <span>{t.popularTitle}</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#64748b] dark:text-slate-400">
              {t.popularSubtitle}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              if (onViewAllTools) {
                onViewAllTools();
              } else {
                document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' });
              }
            }}
            className="text-xs sm:text-sm font-semibold text-[#1665d8] dark:text-cyan-400 hover:text-[#124ea8] dark:hover:text-cyan-300 flex items-center gap-1 transition cursor-pointer"
          >
            <span>{t.ws.viewAllTools}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* Responsive Cards Grid (Horizontal swipe on mobile, 2 cols on tablet, 4 cols on desktop) */}
        <div className="flex sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5 -mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto sm:overflow-visible pt-3.5 pb-3 sm:pb-0 snap-x snap-mandatory scrollbar-none">
          {popularTools.map((tool, idx) => {
            const isFeatured = tool.id === 'image-compressor' || idx === 0;
            const isFav = favoriteIds.includes(tool.id);
            return (
              <div key={tool.id} className="relative group w-[78vw] max-w-[285px] sm:w-auto sm:max-w-none shrink-0 sm:shrink snap-start">
                {/* Featured "Most Popular" Badge */}
                {isFeatured && (
                  <span className="absolute -top-2.5 right-4 z-20 px-3 py-0.5 rounded-full text-[11px] font-bold bg-gradient-to-r from-amber-100 to-amber-200 dark:from-amber-300/95 dark:to-amber-200/95 text-amber-950 shadow-xs border border-amber-300/75 whitespace-nowrap">
                    {t.ws.mostPopular}
                  </span>
                )}

                <div
                  onClick={() => onSelectTool(tool)}
                  className={`crystal-card ${getToolEdgeClass(tool.iconName)} relative z-10 p-4 sm:p-5 rounded-[24px] cursor-pointer flex flex-col justify-between min-h-[150px] ${
                    isFeatured ? 'crystal-card-featured' : ''
                  }`}
                >
                  {/* Crisp chamfered glass bevel reflections matched to logo color */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 w-32 h-24 rounded-tl-[24px] crystal-bevel-tl opacity-100"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 right-0 w-32 h-24 rounded-br-[24px] crystal-bevel-br opacity-90 group-hover:opacity-100 transition-opacity"
                  />

                  <div className="relative z-10 flex items-start gap-3.5 sm:gap-4 pr-1">
                    <div className="shrink-0 mt-0.5 crystal-icon-shell">
                      <ToolIcon name={tool.iconName} size={52} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base font-extrabold text-[#0f172a] dark:text-white group-hover:text-[#1459c8] dark:group-hover:text-cyan-200 transition-colors leading-snug mb-1">
                        {tool.name}
                      </h3>
                      <p className="text-[#475569] dark:text-slate-200/95 text-xs leading-relaxed line-clamp-2">
                        {tool.shortDescription}
                      </p>
                    </div>
                  </div>

                  {/* Bottom Row: Favorite Pin + Realistic Glossy Arrow Button */}
                  <div className="relative z-10 flex items-center justify-between mt-3">
                    {onToggleFavorite ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(tool.id);
                        }}
                        aria-label={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                        title={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                        className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/80 dark:hover:bg-white/15 transition cursor-pointer"
                      >
                        <Bookmark
                          className={`w-4 h-4 ${
                            isFav
                              ? 'text-amber-500 fill-amber-400'
                              : 'text-slate-400 dark:text-slate-300 hover:text-amber-500'
                          }`}
                        />
                      </button>
                    ) : (
                      <span />
                    )}
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-b from-[#1d5fd1] to-[#0a2558] dark:from-[#38bdf8] dark:to-[#0284c7] text-white flex items-center justify-center group-hover:from-[#2563eb] group-hover:to-[#123c8a] dark:group-hover:from-[#7dd3fc] dark:group-hover:to-[#0ea5e9] dark:group-hover:text-slate-950 transition-all shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.6),0_5px_12px_rgba(10,37,88,0.3)]">
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
});
