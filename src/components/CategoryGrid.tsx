import React from 'react';
import {
  TOOLS,
  VISUAL_CATEGORIES,
  filterToolsByVisualCategory,
} from '../tools/toolRegistry';
import { ToolIcon, getToolEdgeClass } from '../icons/ToolIcons';
import { ArrowRight, LayoutGrid } from 'lucide-react';
import { SupportedLanguage, ToolCategory } from '../types';
import {
  TranslationDictionary,
  VISUAL_CATEGORY_TRANSLATIONS,
  formatLocalizedToolCount,
} from '../translations';

interface CategoryGridProps {
  onSelectCategoryFilter: (category: ToolCategory, visualCategoryId?: string) => void;
  t: TranslationDictionary;
  currentLang: SupportedLanguage;
}

export const CategoryGrid: React.FC<CategoryGridProps> = React.memo(({
  onSelectCategoryFilter,
  t,
  currentLang,
}) => {
  return (
    <section id="categories" className="py-8 lg:py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header matching mockup */}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-6">
          <h2 className="text-xl sm:text-2xl font-extrabold text-[#172b4d] dark:text-white tracking-tight flex items-center gap-2">
            <LayoutGrid className="w-5 h-5 text-[#1665d8] dark:text-cyan-400 shrink-0" />
            <span>{t.ws.exploreAllToolsTitle}</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#64748b] dark:text-slate-400">
            {t.ws.exploreAllToolsSub}
          </p>
        </div>

        {/* 8 Horizontal White Category Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {VISUAL_CATEGORIES.map((cat) => {
            const localized = VISUAL_CATEGORY_TRANSLATIONS[currentLang]?.[cat.id] || cat;
            const liveCount = filterToolsByVisualCategory(cat.id, TOOLS).length;
            const countLabel = formatLocalizedToolCount(liveCount, currentLang);
            return (
              <div
                key={cat.id}
                onClick={() =>
                  onSelectCategoryFilter(cat.filterCategory as ToolCategory, cat.id)
                }
                className={`crystal-card ${getToolEdgeClass(cat.icon)} group p-4 rounded-[24px] cursor-pointer flex items-center gap-3.5`}
              >
                {/* Crisp chamfered glass bevel reflections matched to logo color */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 w-28 h-20 rounded-tl-[24px] crystal-bevel-tl opacity-100"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 right-0 w-28 h-20 rounded-br-[24px] crystal-bevel-br opacity-90 group-hover:opacity-100 transition-opacity"
                />

                <div className="relative z-10 shrink-0 crystal-icon-shell">
                  <ToolIcon name={cat.icon} size={50} />
                </div>

                <div className="relative z-10 min-w-0 flex-1">
                  <h3 className="text-sm sm:text-base font-extrabold text-[#0f172a] dark:text-white group-hover:text-[#1459c8] dark:group-hover:text-cyan-200 transition-colors leading-tight">
                    {localized.title}
                  </h3>
                  <div className="text-xs font-bold text-[#1459c8] dark:text-cyan-300 mt-0.5">
                    {countLabel}
                  </div>
                  <p className="text-[#475569] dark:text-slate-200/95 text-[11px] leading-snug mt-1 line-clamp-1">
                    {localized.description}
                  </p>
                </div>

                <ArrowRight className="w-4 h-4 shrink-0 text-[#1459c8] dark:text-cyan-300 relative z-10 self-end opacity-90 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
});
