import React, { useState, useMemo } from 'react';
import { ToolDefinition, ToolCategory, SupportedLanguage } from '../types';
import {
  CATEGORIES,
  VISUAL_CATEGORIES,
  filterToolsByVisualCategory,
} from '../tools/toolRegistry';
import { ToolIcon, getToolEdgeClass } from '../icons/ToolIcons';
import {
  TranslationDictionary,
  VISUAL_CATEGORY_TRANSLATIONS,
  getLocalizedCategoryName,
} from '../translations';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { searchToolsSmart } from '../tools/toolSearchHelper';
import { Search, Layers, ArrowRight, Star, X } from 'lucide-react';

interface ToolGridProps {
  tools: ToolDefinition[];
  selectedCategory: ToolCategory;
  activeVisualCategoryId?: string | null;
  onSelectCategory: (cat: ToolCategory) => void;
  onClearVisualCategory?: () => void;
  onSelectTool: (tool: ToolDefinition) => void;
  t: TranslationDictionary;
  currentLang: SupportedLanguage;
  searchFilter: string;
  onSearchChange: (val: string) => void;
  favoriteIds?: string[];
  onToggleFavorite?: (toolId: string) => void;
}

export const ToolGrid: React.FC<ToolGridProps> = React.memo(({
  tools,
  selectedCategory,
  activeVisualCategoryId = null,
  onSelectCategory,
  onClearVisualCategory,
  onSelectTool,
  t,
  currentLang,
  searchFilter,
  onSearchChange,
  favoriteIds = [],
  onToggleFavorite,
}) => {
  const [internalSearch, setInternalSearch] = useState(searchFilter);
  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  const activeSearch = searchFilter || internalSearch;

  const activeVisualTitle = useMemo(() => {
    if (!activeVisualCategoryId) return null;
    return (
      VISUAL_CATEGORY_TRANSLATIONS[currentLang]?.[activeVisualCategoryId]?.title ||
      VISUAL_CATEGORIES.find((v) => v.id === activeVisualCategoryId)?.title ||
      null
    );
  }, [activeVisualCategoryId, currentLang]);

  // Filter tools based on visual group (when selected from Explore All Tools), category tab, and smart multilingual search
  const filteredTools = useMemo(() => {
    const categoryMatched = activeVisualCategoryId
      ? filterToolsByVisualCategory(activeVisualCategoryId, tools)
      : selectedCategory === 'All'
        ? tools
        : tools.filter((tool) => tool.category === selectedCategory);

    if (!activeSearch.trim()) return categoryMatched;
    return searchToolsSmart(categoryMatched, activeSearch);
  }, [tools, selectedCategory, activeVisualCategoryId, activeSearch]);

  return (
    <section id="tools" className="py-14 lg:py-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#2463c5] dark:text-cyan-400 mb-2">
            <Layers className="w-3.5 h-3.5" />
            <span>{t.ws.completeCatalogue}</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-[#172b4d] dark:text-white tracking-tight">
            {t.allToolsTitle}
          </h2>
          <p className="text-[#64748b] dark:text-slate-400 text-sm sm:text-base mt-2">
            {t.allToolsSubtitle}
          </p>
        </div>

        {/* Filter Bar & Search (stacked below lg: so tablet category pills never squeeze into a tiny box) */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3.5 lg:gap-4 mb-8">
          {/* Category Tabs */}
          <div className="w-full lg:w-auto overflow-x-auto scrollbar-none flex flex-nowrap sm:flex-wrap lg:flex-nowrap items-center sm:justify-center lg:justify-start gap-1.5 p-1.5 rounded-2xl lg:rounded-full bg-slate-100 dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => onSelectCategory(cat)}
                className={`h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                  selectedCategory === cat
                    ? 'bg-[#123568] dark:bg-[#2463c5] text-white shadow-xs'
                    : 'text-[#64748b] dark:text-slate-400 hover:text-[#172b4d] dark:hover:text-white hover:bg-white dark:hover:bg-slate-800/60'
                }`}
              >
                {getLocalizedCategoryName(cat, currentLang)}
              </button>
            ))}
          </div>

          {/* Quick Search Input */}
          <div className="w-full lg:w-72 relative shrink-0">
            <Search className="w-4 h-4 absolute start-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" />
            <input
              type="text"
              value={activeSearch}
              onChange={(e) => {
                setInternalSearch(e.target.value);
                onSearchChange(e.target.value);
              }}
              placeholder={t.ws.filterToolsPlaceholder}
              className="w-full ps-9 pe-4 py-2.5 lg:py-2 rounded-xl bg-white dark:bg-[#07152b] border border-[#cbd5e1] dark:border-slate-800 text-[#172b4d] dark:text-white text-xs sm:text-sm placeholder-[#64748b] focus:outline-hidden focus:border-[#2463c5] focus:ring-2 focus:ring-blue-500/15 shadow-2xs transition"
            />
          </div>
        </div>

        {/* Tool Count Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748b] dark:text-slate-400 mb-6 px-1">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {t.ws.showingTools}{' '}
              <strong className="text-[#2463c5] dark:text-cyan-400 font-bold">{filteredTools.length}</strong>{' '}
              {t.ws.ofTools} <strong className="text-[#172b4d] dark:text-white">{tools.length}</strong>{' '}
              {t.ws.toolsCountSuffix}
            </span>
            {activeVisualTitle && onClearVisualCategory && (
              <button
                type="button"
                onClick={onClearVisualCategory}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 dark:bg-cyan-950/50 text-[#1665d8] dark:text-cyan-300 border border-blue-200 dark:border-cyan-500/30 text-[11px] font-semibold hover:bg-blue-100 dark:hover:bg-cyan-900/50 transition cursor-pointer"
              >
                <span>{activeVisualTitle}</span>
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {activeSearch && (
            <button
              onClick={() => {
                setInternalSearch('');
                onSearchChange('');
              }}
              className="text-[#2463c5] dark:text-cyan-400 font-semibold hover:underline cursor-pointer"
            >
              {t.ws.clearSearchFilter}
            </button>
          )}
        </div>

        {/* Tools Cards Grid (All 60 tools responsive) */}
        {filteredTools.length === 0 ? (
          <div className="p-12 text-center rounded-2xl bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <p className="text-[#64748b] dark:text-slate-400 text-sm">{t.searchNoResults}</p>
            <button
              onClick={() => {
                setInternalSearch('');
                onSearchChange('');
                onSelectCategory('All');
                onClearVisualCategory?.();
              }}
              className="mt-4 px-4 py-2 rounded-lg bg-[#2463c5] text-white text-xs font-semibold hover:bg-[#1b4fa3] transition"
            >
              {t.ws.resetFilters}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {filteredTools.map((tool) => {
              const isFav = favoriteIds.includes(tool.id);
              return (
                <div
                  key={tool.id}
                  onClick={() => onSelectTool(tool)}
                  className={`crystal-card tool-grid-card ${getToolEdgeClass(tool.iconName)} group p-5 rounded-[24px] cursor-pointer flex flex-col justify-between`}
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

                  <div className="relative z-10">
                    <div className="flex items-start justify-between gap-2 mb-3.5">
                      <div className="shrink-0 crystal-icon-shell">
                        <ToolIcon name={tool.iconName} size={48} />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-bold tracking-wide text-[#1459c8] dark:text-cyan-200 text-right leading-tight">
                          {getLocalizedCategoryName(tool.category, currentLang)}
                        </span>
                        {onToggleFavorite && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(tool.id);
                            }}
                            aria-label={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                            title={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                            className="w-7 h-7 rounded-xl flex items-center justify-center hover:bg-white/80 dark:hover:bg-white/15 transition cursor-pointer shrink-0"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                isFav
                                  ? 'text-amber-400 fill-amber-400'
                                  : 'text-slate-400 dark:text-slate-300 hover:text-amber-400'
                              }`}
                            />
                          </button>
                        )}
                      </div>
                    </div>

                    <h3 className="text-base font-extrabold text-[#0f172a] dark:text-white group-hover:text-[#1459c8] dark:group-hover:text-cyan-200 transition-colors mb-1.5 leading-snug">
                      {tool.name}
                    </h3>
                    <p className="text-[#475569] dark:text-slate-200/95 text-xs leading-relaxed line-clamp-2">
                      {tool.shortDescription}
                    </p>
                  </div>

                  <div className="relative z-10 pt-3.5 mt-4 border-t border-slate-200/80 dark:border-white/15 flex items-center justify-between text-xs font-bold text-[#1e293b] dark:text-slate-100 group-hover:text-[#1459c8] dark:group-hover:text-cyan-200 transition-colors">
                    <span>{t.ws.startTool}</span>
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-b from-[#1d5fd1] to-[#0a2558] dark:from-[#38bdf8] dark:to-[#0284c7] text-white flex items-center justify-center group-hover:from-[#2563eb] group-hover:to-[#123c8a] dark:group-hover:from-[#7dd3fc] dark:group-hover:to-[#0ea5e9] dark:group-hover:text-slate-950 transition-all shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.6),0_5px_12px_rgba(10,37,88,0.28)]">
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});
