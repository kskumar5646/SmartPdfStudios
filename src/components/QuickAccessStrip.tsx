import React, { useState } from 'react';
import { ToolDefinition, SupportedLanguage } from '../types';
import { ToolIcon, getToolEdgeClass } from '../icons/ToolIcons';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { getLocalizedCategoryName } from '../translations';
import { Bookmark, Clock, Star, ArrowRight, Trash2 } from 'lucide-react';

interface QuickAccessStripProps {
  favoriteTools: ToolDefinition[];
  recentTools: ToolDefinition[];
  favoriteIds: string[];
  onToggleFavorite: (toolId: string) => void;
  onClearRecents: () => void;
  onSelectTool: (tool: ToolDefinition) => void;
  currentLang: SupportedLanguage;
}

export const QuickAccessStrip: React.FC<QuickAccessStripProps> = React.memo(({
  favoriteTools,
  recentTools,
  favoriteIds,
  onToggleFavorite,
  onClearRecents,
  onSelectTool,
  currentLang,
}) => {
  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;
  const [activeTab, setActiveTab] = useState<'favorites' | 'recent'>(() =>
    favoriteTools.length > 0 ? 'favorites' : 'recent'
  );

  if (favoriteTools.length === 0 && recentTools.length === 0) {
    return null;
  }

  const effectiveTab =
    activeTab === 'favorites' && favoriteTools.length === 0 && recentTools.length > 0
      ? 'recent'
      : activeTab === 'recent' && recentTools.length === 0 && favoriteTools.length > 0
      ? 'favorites'
      : activeTab;

  const displayedTools = effectiveTab === 'favorites' ? favoriteTools : recentTools;

  return (
    <section className="pt-8 pb-2">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2 p-1 rounded-xl bg-slate-100 dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('favorites')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                effectiveTab === 'favorites'
                  ? 'bg-white dark:bg-[#1665d8] text-[#172b4d] dark:text-white shadow-xs'
                  : 'text-[#64748b] dark:text-slate-400 hover:text-[#172b4d] dark:hover:text-white'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5 text-amber-500" />
              <span>{ft.pinnedFavorites}</span>
              <span className="tabular-nums opacity-75">({favoriteTools.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('recent')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                effectiveTab === 'recent'
                  ? 'bg-white dark:bg-[#1665d8] text-[#172b4d] dark:text-white shadow-xs'
                  : 'text-[#64748b] dark:text-slate-400 hover:text-[#172b4d] dark:hover:text-white'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-[#1665d8] dark:text-cyan-300" />
              <span>{ft.recentlyUsed}</span>
              <span className="tabular-nums opacity-75">({recentTools.length})</span>
            </button>
          </div>

          {effectiveTab === 'recent' && recentTools.length > 0 && (
            <button
              type="button"
              onClick={onClearRecents}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748b] dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition cursor-pointer px-2 py-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{ft.clearRecents}</span>
            </button>
          )}
        </div>

        {displayedTools.length === 0 ? (
          <div className="p-5 rounded-2xl bg-white dark:bg-[#091830] border border-slate-200/80 dark:border-slate-800 text-xs sm:text-sm text-[#64748b] dark:text-slate-400">
            {ft.noFavoritesYet}
          </div>
        ) : (
          <div className="flex sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5 -mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto sm:overflow-visible pb-2 sm:pb-0 snap-x snap-mandatory scrollbar-none">
            {displayedTools.map((tool) => {
              const isFav = favoriteIds.includes(tool.id);
              return (
                <div
                  key={tool.id}
                  onClick={() => onSelectTool(tool)}
                  className={`crystal-card ${getToolEdgeClass(tool.iconName)} group w-[72vw] max-w-[260px] sm:w-auto sm:max-w-none shrink-0 sm:shrink snap-start p-4 rounded-[24px] cursor-pointer flex items-center justify-between gap-3`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 w-28 h-20 rounded-tl-[24px] crystal-bevel-tl opacity-100"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 right-0 w-28 h-20 rounded-br-[24px] crystal-bevel-br opacity-90 group-hover:opacity-100 transition-opacity"
                  />

                  <div className="relative z-10 flex items-center gap-3 min-w-0">
                    <div className="shrink-0 crystal-icon-shell">
                      <ToolIcon name={tool.iconName} size={40} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-[#0f172a] dark:text-white group-hover:text-[#1459c8] dark:group-hover:text-cyan-200 truncate">
                        {tool.name}
                      </h3>
                      <p className="text-[11px] font-medium text-[#475569] dark:text-slate-200/90 truncate">
                        {getLocalizedCategoryName(tool.category, currentLang)}
                      </p>
                    </div>
                  </div>

                  <div className="relative z-10 flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(tool.id);
                      }}
                      aria-label={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                      title={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                      className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-white/80 dark:hover:bg-white/15 transition cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          isFav
                            ? 'text-amber-400 fill-amber-400'
                            : 'text-slate-400 dark:text-slate-300 hover:text-amber-400'
                        }`}
                      />
                    </button>
                    <ArrowRight className="w-4 h-4 text-[#1459c8] dark:text-cyan-300 group-hover:translate-x-0.5 transition-transform" />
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
