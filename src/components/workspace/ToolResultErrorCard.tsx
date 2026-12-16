import React from 'react';
import { AlertCircle, RotateCcw, Sparkles } from 'lucide-react';
import { ProcessingState, SupportedLanguage, ToolDefinition } from '../../types';
import { TranslationDictionary } from '../../translations';

interface ToolResultErrorCardProps {
  processingState: ProcessingState;
  tool: ToolDefinition;
  files: File[];
  allTools: ToolDefinition[];
  currentLang: SupportedLanguage;
  t: TranslationDictionary;
  tx: (phrase: string) => string;
  onChainTool?: (nextTool: ToolDefinition, files: File[]) => void;
  mergeMode: 'sequential' | 'interleave' | 'reverse';
  setMergeMode: (mode: 'sequential' | 'interleave' | 'reverse') => void;
  setCompressMode: (mode: 'smart-hybrid' | 'lossless' | 'raster-compress' | 'target-size') => void;
  setCompressFastLargeFileSafe: (val: boolean) => void;
  protectMode: 'vector-encrypt' | 'flatten-encrypt';
  setProtectMode: (mode: 'vector-encrypt' | 'flatten-encrypt') => void;
  excelOcrMode: 'auto' | 'text-only' | 'force-ocr';
  setExcelOcrMode: (mode: 'auto' | 'text-only' | 'force-ocr') => void;
  setExcelPdfSheetFilter: (val: string) => void;
  setExcelPdfRowLimit: (val: number) => void;
  onClearError: () => void;
  onRetry?: () => void;
}

export const ToolResultErrorCard: React.FC<ToolResultErrorCardProps> = ({
  processingState,
  tool,
  files,
  allTools,
  currentLang,
  t,
  tx,
  onChainTool,
  mergeMode,
  setMergeMode,
  setCompressMode,
  setCompressFastLargeFileSafe,
  protectMode,
  setProtectMode,
  excelOcrMode,
  setExcelOcrMode,
  setExcelPdfSheetFilter,
  setExcelPdfRowLimit,
  onClearError,
  onRetry,
}) => {
  if (processingState.status !== 'error') return null;

  const isNetworkOrEngineFetchError = Boolean(
    processingState.errorMessage &&
      /fetch|network|timeout|timed out|traineddata|tesseract|onnx|wasm|model|worker|abort/i.test(
        processingState.errorMessage
      )
  );

  return (
    <div className="mt-6 p-4 sm:p-5 rounded-2xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-500/40 text-red-800 dark:text-red-100 text-xs sm:text-sm space-y-3">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <strong className="block text-red-900 dark:text-red-200 font-extrabold text-sm">
            {processingState.errorTitle || t.ws.operationFailed}
          </strong>
          <p className="text-red-700 dark:text-red-200/90 leading-relaxed">
            {processingState.errorMessage ? tx(processingState.errorMessage) : ''}
          </p>
          {isNetworkOrEngineFetchError && (
            <p className="text-xs text-red-600/90 dark:text-red-300/90 pt-0.5">
              {currentLang === 'hi'
                ? 'यदि AI/OCR इंजन पहली बार डाउनलोड होते समय नेटवर्क रुका था, तो इंटरनेट जांचें और "फिर से प्रयास करें" दबाएं।'
                : currentLang === 'id'
                ? 'Jika unduhan mesin AI/OCR terputus karena koneksi, periksa internet lalu tekan "Coba Lagi".'
                : 'If an AI or OCR engine download was interrupted, check your connection and click Retry.'}
            </p>
          )}
        </div>
      </div>

      {onRetry && !processingState.isMemoryLimitError && files.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => {
              onClearError();
              onRetry();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] text-white text-xs font-bold cursor-pointer transition shadow-xs"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>
              {currentLang === 'hi'
                ? 'फिर से प्रयास करें'
                : currentLang === 'id'
                ? 'Coba Lagi'
                : tx('Retry')}
            </span>
          </button>
          <button
            type="button"
            onClick={onClearError}
            className="px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-500/40 bg-white/80 dark:bg-slate-900/60 hover:bg-white text-red-700 dark:text-red-200 text-xs font-semibold cursor-pointer transition"
          >
            {currentLang === 'hi' ? 'बंद करें' : currentLang === 'id' ? 'Tutup' : tx('Dismiss')}
          </button>
        </div>
      )}

      {processingState.errorSolutions && processingState.errorSolutions.length > 0 && (
        <div className="p-3.5 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-red-200/80 dark:border-red-500/30 space-y-2">
          <div className="text-xs font-extrabold text-[#072a66] dark:text-cyan-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>
              {currentLang === 'hi'
                ? 'समाधान — इस फाइल को चलाने के लिए क्या करें:'
                : 'Recommended Solutions — What You Can Do:'}
            </span>
          </div>
          <ol className="list-decimal pl-4 space-y-1.5 text-xs text-[#172b4d] dark:text-slate-200 leading-relaxed">
            {processingState.errorSolutions.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>

          {processingState.isMemoryLimitError && (
            <div className="pt-2 flex flex-wrap gap-2">
              {tool.id !== 'split-pdf' &&
                files[0] &&
                files[0].name.toLowerCase().endsWith('.pdf') &&
                onChainTool &&
                (() => {
                  const splitTool = allTools.find((tl) => tl.id === 'split-pdf');
                  if (!splitTool) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => onChainTool(splitTool, [files[0]])}
                      className="px-3 py-1.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] text-white text-xs font-bold cursor-pointer transition shadow-xs"
                    >
                      {currentLang === 'hi'
                        ? 'Split PDF से छोटे हिस्से करें'
                        : 'Divide File First (Open Split PDF)'}
                    </button>
                  );
                })()}

              {tool.id === 'merge-pdf' && mergeMode === 'interleave' && (
                <button
                  type="button"
                  onClick={() => {
                    setMergeMode('sequential');
                    onClearError();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition"
                >
                  {currentLang === 'hi' ? 'Sequential मोड अपनाएं' : 'Switch to Sequential Mode'}
                </button>
              )}

              {(tool.id === 'compress-pdf' || tool.id === 'pdf-compressor') && (
                <button
                  type="button"
                  onClick={() => {
                    setCompressMode('lossless');
                    setCompressFastLargeFileSafe(true);
                    onClearError();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition"
                >
                  {currentLang === 'hi' ? 'Vector Lossless सेफ मोड अपनाएं' : 'Switch to Vector Lossless Mode'}
                </button>
              )}

              {tool.id === 'protect-pdf' && protectMode === 'flatten-encrypt' && (
                <button
                  type="button"
                  onClick={() => {
                    setProtectMode('vector-encrypt');
                    onClearError();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition"
                >
                  {currentLang === 'hi' ? 'Vector Encryption मोड अपनाएं' : 'Switch to Vector Encryption'}
                </button>
              )}

              {tool.id === 'pdf-to-excel' && excelOcrMode !== 'text-only' && (
                <button
                  type="button"
                  onClick={() => {
                    setExcelOcrMode('text-only');
                    onClearError();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition"
                >
                  {currentLang === 'hi' ? 'Fast Text-Only (High-MB) अपनाएं' : 'Switch to Fast Text-Only Mode'}
                </button>
              )}

              {tool.id === 'excel-to-pdf' && (
                <button
                  type="button"
                  onClick={() => {
                    setExcelPdfSheetFilter('first');
                    setExcelPdfRowLimit(5000);
                    onClearError();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition"
                >
                  {currentLang === 'hi' ? 'पहली शीट + 5,000 रो सीमा सेट करें' : 'Use First Sheet + 5,000 Row Limit'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
