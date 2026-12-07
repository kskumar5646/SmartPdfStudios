import React, { useMemo } from 'react';
import { ToolDefinition, SupportedLanguage } from '../types';
import { ToolIcon, getToolEdgeClass } from '../icons/ToolIcons';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { getSuggestedToolsForFiles } from '../tools/toolSearchHelper';
import { UploadCloud, X, FileText, Image as ImageIcon, File, ArrowRight } from 'lucide-react';

interface SmartDropOverlayProps {
  isDraggingOverPage: boolean;
  droppedFiles: File[];
  allTools: ToolDefinition[];
  onSelectToolWithFiles: (tool: ToolDefinition, files: File[]) => void;
  onCancel: () => void;
  currentLang: SupportedLanguage;
}

function formatQuickBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SmartDropOverlay: React.FC<SmartDropOverlayProps> = ({
  isDraggingOverPage,
  droppedFiles,
  allTools,
  onSelectToolWithFiles,
  onCancel,
  currentLang,
}) => {
  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  const { kind, suggested } = useMemo(
    () => getSuggestedToolsForFiles(droppedFiles, allTools),
    [droppedFiles, allTools]
  );

  if (!isDraggingOverPage && droppedFiles.length === 0) {
    return null;
  }

  // While actively dragging a file over the homepage (before drop)
  if (isDraggingOverPage && droppedFiles.length === 0) {
    return (
      <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-[#04183a]/75 p-6">
        <div className="w-full max-w-xl rounded-3xl border-2 border-dashed border-cyan-300 bg-[#072a66]/90 p-10 text-center text-white shadow-2xl">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-cyan-400/20 border border-cyan-300/40 flex items-center justify-center mb-4">
            <UploadCloud className="w-8 h-8 text-cyan-300" />
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold">{ft.dropAnywhereTitle}</h2>
          <p className="text-sm text-blue-100/90 mt-2">{ft.dropAnywhereSub}</p>
        </div>
      </div>
    );
  }

  const fileTypeLabel =
    kind === 'pdf'
      ? ft.pdfFileType
      : kind === 'image'
      ? ft.imageFileType
      : kind === 'document'
      ? ft.documentFileType
      : ft.mixedFilesType;

  const totalSize = droppedFiles.reduce((acc, f) => acc + f.size, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ft.recommendedToolsLabel}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#091830] border border-slate-200 dark:border-cyan-500/30 shadow-2xl overflow-hidden"
      >
        {/* Header with detected file summary */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 bg-gradient-to-r from-[#04183a] to-[#0a3885] text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              {kind === 'pdf' ? (
                <FileText className="w-5 h-5 text-cyan-300" />
              ) : kind === 'image' ? (
                <ImageIcon className="w-5 h-5 text-cyan-300" />
              ) : (
                <File className="w-5 h-5 text-cyan-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-cyan-300">
                {fileTypeLabel} · {droppedFiles.length}{' '}
                {droppedFiles.length === 1 ? droppedFiles[0].name : `${ft.detectedFilesLabel}`} ·{' '}
                <span className="tabular-nums">{formatQuickBytes(totalSize)}</span>
              </div>
              <h2 className="text-base sm:text-lg font-extrabold truncate">
                {ft.recommendedToolsLabel}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label={ft.cancelDrop}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Suggested Tools Grid */}
        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-h-[65vh] overflow-y-auto">
          {suggested.map((tool) => (
            <button
              key={tool.id}
              type="button"
              onClick={() => onSelectToolWithFiles(tool, droppedFiles)}
              className={`crystal-card ${getToolEdgeClass(tool.iconName)} group text-left p-4 rounded-[24px] cursor-pointer flex items-center justify-between gap-3`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 w-24 h-20 rounded-tl-[24px] crystal-bevel-tl opacity-85"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 right-0 w-24 h-20 rounded-br-[24px] crystal-bevel-br opacity-75 group-hover:opacity-100 transition-opacity"
              />
              <div className="relative z-10 flex items-center gap-3 min-w-0">
                <div className="shrink-0 crystal-icon-shell">
                  <ToolIcon name={tool.iconName} size={44} />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-[#172b4d] dark:text-white group-hover:text-[#1665d8] dark:group-hover:text-cyan-300 truncate">
                    {tool.name}
                  </div>
                  <div className="text-xs text-[#64748b] dark:text-slate-400 line-clamp-1">
                    {tool.shortDescription}
                  </div>
                </div>
              </div>
              <ArrowRight className="relative z-10 w-4 h-4 text-[#1665d8] dark:text-cyan-300 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>
          ))}
        </div>

        <div className="px-5 py-3 bg-slate-50 dark:bg-[#07152b] border-t border-slate-200/80 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-xs font-bold text-[#64748b] dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {ft.cancelDrop}
          </button>
        </div>
      </div>
    </div>
  );
};
