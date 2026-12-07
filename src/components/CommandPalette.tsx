import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ToolDefinition, SupportedLanguage } from '../types';
import { ToolIcon } from '../icons/ToolIcons';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { getLocalizedCategoryName } from '../translations';
import { searchToolsSmart } from '../tools/toolSearchHelper';
import { Search, X, ArrowRight, Star, Clock, Bookmark } from 'lucide-react';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  tools: ToolDefinition[];
  favoriteIds: string[];
  recentIds: string[];
  onToggleFavorite: (toolId: string) => void;
  onSelectTool: (tool: ToolDefinition) => void;
  currentLang: SupportedLanguage;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  tools,
  favoriteIds,
  recentIds,
  onToggleFavorite,
  onSelectTool,
  currentLang,
}) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'all' | 'favorites' | 'recent'>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  const baseList = useMemo(() => {
    if (tab === 'favorites') {
      return tools.filter((t) => favoriteIds.includes(t.id));
    }
    if (tab === 'recent') {
      const mapById = new Map(tools.map((t) => [t.id, t]));
      return recentIds
        .map((id) => mapById.get(id))
        .filter((t): t is ToolDefinition => Boolean(t));
    }
    return tools;
  }, [tools, tab, favoriteIds, recentIds]);

  const results = useMemo(() => {
    return searchToolsSmart(baseList, query).slice(0, 14);
  }, [baseList, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, tab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length > 0 ? (prev - 1 + results.length) % results.length : 0
        );
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        onSelectTool(results[activeIndex]);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, results, activeIndex, onSelectTool, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-14 sm:pt-20 px-4 bg-slate-950/60"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ft.commandPaletteTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#091830] border border-slate-200 dark:border-cyan-500/30 shadow-2xl overflow-hidden"
      >
        {/* Top Search Input Bar */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-5 h-5 text-[#1665d8] dark:text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ft.commandPalettePlaceholder}
            className="flex-1 bg-transparent text-sm sm:text-base text-[#172b4d] dark:text-white placeholder-slate-400 focus:outline-hidden"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={ft.closeHint}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-slate-50 dark:bg-[#07152b] border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('all')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                tab === 'all'
                  ? 'bg-[#072a66] dark:bg-[#1665d8] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              {ft.allToolsTab} ({tools.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('favorites')}
              className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                tab === 'favorites'
                  ? 'bg-[#072a66] dark:bg-[#1665d8] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <Bookmark className="w-3 h-3" />
              <span>{ft.favoritesTab} ({favoriteIds.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('recent')}
              className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                tab === 'recent'
                  ? 'bg-[#072a66] dark:bg-[#1665d8] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>{ft.recentTab} ({recentIds.length})</span>
            </button>
          </div>
          <span className="hidden sm:inline text-[11px] text-slate-400">
            {ft.commandPaletteHint}
          </span>
        </div>

        {/* Results List */}
        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <div className="py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
              {ft.noCommandResults}
            </div>
          ) : (
            results.map((tool, index) => {
              const isSelected = index === activeIndex;
              const isFav = favoriteIds.includes(tool.id);
              return (
                <div
                  key={tool.id}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => {
                    onSelectTool(tool);
                    onClose();
                  }}
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-[#102b57] border border-blue-200 dark:border-cyan-500/35'
                      : 'border border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="shrink-0 rounded-xl">
                      <ToolIcon name={tool.iconName} size={38} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#172b4d] dark:text-white truncate">
                          {tool.name}
                        </span>
                        <span className="text-[11px] text-[#64748b] dark:text-cyan-300/80 shrink-0">
                          · {getLocalizedCategoryName(tool.category, currentLang)}
                        </span>
                      </div>
                      <p className="text-xs text-[#64748b] dark:text-slate-400 truncate">
                        {tool.shortDescription}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(tool.id);
                      }}
                      aria-label={isFav ? ft.removeFromFavorites : ft.addToFavorites}
                      className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-amber-100/70 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          isFav ? 'text-amber-400 fill-amber-400' : 'text-slate-400'
                        }`}
                      />
                    </button>
                    <ArrowRight
                      className={`w-4 h-4 transition ${
                        isSelected
                          ? 'text-[#1665d8] dark:text-cyan-300 translate-x-0.5'
                          : 'text-slate-400'
                      }`}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Keyboard Footer Hints */}
        <div className="hidden sm:flex items-center justify-between px-4 py-2 bg-slate-50 dark:bg-[#07152b] border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-4">
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">↑↓</kbd>{' '}
              {ft.navigateHint}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">Enter</kbd>{' '}
              {ft.openHint}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">Esc</kbd>{' '}
              {ft.closeHint}
            </span>
          </div>
          <span className="font-mono">Ctrl + K / ⌘K</span>
        </div>
      </div>
    </div>
  );
};
