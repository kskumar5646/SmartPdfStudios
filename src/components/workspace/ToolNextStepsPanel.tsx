import React, { useEffect, useState } from 'react';
import { ArrowRight, LayoutGrid, Paperclip, Search, Wand2, X } from 'lucide-react';
import { ToolDefinition } from '../../types';
import { ToolIcon } from '../../icons/ToolIcons';
import {
  getNextStepTools,
  isToolCompatibleWithOutput,
  searchToolsSmart,
} from '../../tools/toolSearchHelper';

interface ToolNextStepsPanelProps {
  tool: ToolDefinition;
  allTools: ToolDefinition[];
  resultUrl?: string;
  resultFileName?: string;
  chainingToolId: string | null;
  onChainToTool: (nextTool: ToolDefinition) => void;
  nextStepsTitle: string;
  nextStepsSub: string;
  tx: (phrase: string) => string;
}

export const ToolNextStepsPanel: React.FC<ToolNextStepsPanelProps> = ({
  tool,
  allTools,
  resultUrl,
  resultFileName,
  chainingToolId,
  onChainToTool,
  nextStepsTitle,
  nextStepsSub,
  tx,
}) => {
  const [nextToolsQuery, setNextToolsQuery] = useState<string>('');
  const [showAllNextTools, setShowAllNextTools] = useState<boolean>(false);

  useEffect(() => {
    setNextToolsQuery('');
    setShowAllNextTools(false);
  }, [tool.id, resultUrl]);

  if (allTools.length === 0 || !resultUrl) return null;

  const otherToolsPool = allTools.filter((item) => item.id !== tool.id);
  const suggestedNextTools = getNextStepTools(tool, resultFileName, allTools, 6);
  const suggestedRank = new Map(suggestedNextTools.map((nt, idx) => [nt.id, idx]));
  const compatibleTools = otherToolsPool
    .filter((item) => isToolCompatibleWithOutput(item, resultFileName, tool))
    .sort((a, b) => {
      const ra = suggestedRank.has(a.id) ? suggestedRank.get(a.id)! : 999;
      const rb = suggestedRank.has(b.id) ? suggestedRank.get(b.id)! : 999;
      if (ra !== rb) return ra - rb;
      if (a.popular && !b.popular) return -1;
      if (!a.popular && b.popular) return 1;
      return a.name.localeCompare(b.name);
    });

  const trimmedQuery = nextToolsQuery.trim();
  const isSearchingOrExpanded = Boolean(trimmedQuery) || showAllNextTools;
  const filteredPool = trimmedQuery
    ? searchToolsSmart(otherToolsPool, trimmedQuery)
    : otherToolsPool;

  const filteredCompatible = trimmedQuery
    ? filteredPool.filter((item) => isToolCompatibleWithOutput(item, resultFileName, tool))
    : compatibleTools;
  const compatibleIdSet = new Set(filteredCompatible.map((item) => item.id));
  const filteredOther = filteredPool.filter((item) => !compatibleIdSet.has(item.id));

  const defaultCards =
    suggestedNextTools.length > 0 ? suggestedNextTools : compatibleTools.slice(0, 6);

  const renderToolCard = (nt: ToolDefinition, autoAttach: boolean) => {
    const isBusy = chainingToolId === nt.id;
    return (
      <button
        key={nt.id}
        type="button"
        disabled={Boolean(chainingToolId)}
        onClick={() => onChainToTool(nt)}
        className={`group p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 hover:bg-blue-50 dark:hover:bg-[#102b57] border border-slate-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-cyan-400/50 flex items-center justify-between gap-2 transition cursor-pointer text-left ${
          isBusy ? 'opacity-70 ring-2 ring-[#0b5ed7]/40' : ''
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="shrink-0 rounded-lg">
            <ToolIcon name={nt.iconName} size={32} />
          </div>
          <div className="min-w-0">
            <span className="block text-xs font-bold text-[#172b4d] dark:text-white truncate">
              {nt.name}
            </span>
            {autoAttach && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                <Paperclip className="w-2.5 h-2.5 shrink-0" />
                <span>{isBusy ? tx('Attaching...') : tx('Auto-attach')}</span>
              </span>
            )}
          </div>
        </div>
        <ArrowRight className="w-3.5 h-3.5 text-[#0b5ed7] dark:text-cyan-300 shrink-0 transition-transform group-hover:translate-x-0.5" />
      </button>
    );
  };

  return (
    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="min-w-0">
          <h3 className="text-xs sm:text-sm font-extrabold text-[#172b4d] dark:text-white flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-[#0b5ed7] dark:text-cyan-400 shrink-0" />
            <span>{nextStepsTitle}</span>
          </h3>
          <p className="text-[11px] text-[#64748b] dark:text-slate-400">
            {compatibleTools.length > 0
              ? tx('Pick any compatible tool below — your processed file attaches automatically.')
              : nextStepsSub}
          </p>
        </div>

        {/* Search Bar + All Tools Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative flex-1 sm:w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={nextToolsQuery}
              onChange={(e) => setNextToolsQuery(e.target.value)}
              placeholder={tx('Search tools...')}
              aria-label={tx('Search other tools')}
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-[#172b4d] dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#0b5ed7] dark:focus:border-cyan-400 transition"
            />
            {nextToolsQuery && (
              <button
                type="button"
                onClick={() => setNextToolsQuery('')}
                aria-label={tx('Clear search')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowAllNextTools((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer whitespace-nowrap ${
              showAllNextTools
                ? 'bg-[#0b5ed7] text-white border-[#0b5ed7] shadow-xs'
                : 'bg-white dark:bg-slate-900 text-[#172b4d] dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
            <span>
              {showAllNextTools
                ? tx('Hide All')
                : `${tx('All Tools')} (${otherToolsPool.length})`}
            </span>
          </button>
        </div>
      </div>

      {!isSearchingOrExpanded ? (
        defaultCards.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {defaultCards.map((nt) => renderToolCard(nt, true))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 text-xs text-[#64748b] dark:text-slate-400">
            <span>
              {tx('Use Search or All Tools to continue working with another tool.')}
            </span>
            <button
              type="button"
              onClick={() => setShowAllNextTools(true)}
              className="font-bold text-[#0b5ed7] dark:text-cyan-400 hover:underline cursor-pointer"
            >
              {tx('Browse All Tools')} →
            </button>
          </div>
        )
      ) : filteredCompatible.length === 0 && filteredOther.length === 0 ? (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <p className="text-xs text-[#64748b] dark:text-slate-400">
            {tx('No matching tools found for')} "{trimmedQuery}".
          </p>
          <button
            type="button"
            onClick={() => setNextToolsQuery('')}
            className="text-xs font-bold text-[#0b5ed7] dark:text-cyan-400 hover:underline cursor-pointer"
          >
            {tx('Clear search')}
          </button>
        </div>
      ) : (
        <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
          {filteredCompatible.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                <span className="inline-flex items-center gap-1.5">
                  <Paperclip className="w-3 h-3" />
                  <span>
                    {tx('Compatible Tools — Auto-attaches File')} ({filteredCompatible.length})
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {filteredCompatible.map((nt) => renderToolCard(nt, true))}
              </div>
            </div>
          )}

          {filteredOther.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {tx('Other Tools — Opens Fresh')} ({filteredOther.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {filteredOther.map((nt) => renderToolCard(nt, false))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
