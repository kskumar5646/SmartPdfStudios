import React from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  Image as ImageIcon,
  Info,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ProcessingState, ToolDefinition } from '../../types';
import { TranslationDictionary } from '../../translations';
import {
  PdfComparisonResult,
  PdfInfoResult,
  PdfSearchMatchItem,
} from '../../utilities/pdfProcessors';
import {
  createTrackedBlobUrl,
  dataUrlToBlob,
  revokeTrackedBlobUrl,
  saveBlobReliably,
} from '../../utilities/processors/shared';

function downloadDataUrlImmediately(dataUrl: string, fileName: string): void {
  const blob = dataUrlToBlob(dataUrl);
  const url = createTrackedBlobUrl(blob);
  void saveBlobReliably(async () => blob, fileName, { existingBlobUrl: url }).finally(() => {
    setTimeout(() => revokeTrackedBlobUrl(url), 60_000);
  });
}

interface ToolResultInspectorsProps {
  tool: ToolDefinition;
  processingState: ProcessingState;
  t: TranslationDictionary;
  tx: (phrase: string) => string;
  renderedGalleryPages: Array<{ pageNumber: number; dataUrl: string; fileName: string }>;
  excelPreviewRows: (string | number)[][];
  ocrStats: { totalPages: number; scannedPages: number; ocrPagesRecognized?: number; wordCount: number } | null;
  imgOcrConfidence: number | null;
  readerPages: Array<{ pageNumber: number; text: string; imageUrl?: string }>;
  readerActivePage: number;
  setReaderActivePage: React.Dispatch<React.SetStateAction<number>>;
  readerZoom: number;
  setReaderZoom: React.Dispatch<React.SetStateAction<number>>;
  searchMatchesResult: PdfSearchMatchItem[];
  shareQrUrl: string;
  shareTitle: string;
  copiedText: boolean;
  setCopiedText: React.Dispatch<React.SetStateAction<boolean>>;
  copyTextReliable: (text: string) => Promise<boolean>;
  showTemporaryShareStatus: (msg: string, durationMs?: number) => void;
  onUpdateExtractedText: (nextText: string) => void;
  inspectedInfo: PdfInfoResult | null;
  comparisonResult: PdfComparisonResult | null;
}

export const ToolResultInspectors: React.FC<ToolResultInspectorsProps> = ({
  tool,
  processingState,
  t,
  tx,
  renderedGalleryPages,
  excelPreviewRows,
  ocrStats,
  imgOcrConfidence,
  readerPages,
  readerActivePage,
  setReaderActivePage,
  readerZoom,
  setReaderZoom,
  searchMatchesResult,
  shareQrUrl,
  shareTitle,
  copiedText,
  setCopiedText,
  copyTextReliable,
  showTemporaryShareStatus,
  onUpdateExtractedText,
  inspectedInfo,
  comparisonResult,
}) => {
  return (
    <>
      {/* Live Rendered Page 1 Document Preview for PDF Outputs */}
      {processingState.previewUrl &&
        processingState.resultFileName?.toLowerCase().endsWith('.pdf') &&
        tool.id !== 'pdf-reader' && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs font-bold text-[#64748b] dark:text-slate-400 mb-2">
              <span className="flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-[#0b5ed7] dark:text-cyan-400" />
                <span>{t.ws.pageOutputPreview}</span>
              </span>
              <span className="text-[11px] font-medium">
                {processingState.resultFileName}
              </span>
            </div>
            <div className="rounded-xl bg-slate-100/80 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3 flex justify-center max-h-[420px] overflow-auto">
              <img
                src={processingState.previewUrl}
                alt="Generated PDF Page 1 Preview"
                className="max-w-full max-h-[380px] object-contain rounded-lg shadow-sm bg-white"
              />
            </div>
          </div>
        )}

      {/* Rendered Multi-Page Image Gallery (PDF to JPG / PNG / PDF Converter) */}
      {renderedGalleryPages.length > 0 && (
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between text-xs font-bold text-[#172b4d] dark:text-slate-200">
            <span className="flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-[#0b5ed7] dark:text-cyan-400" />
              <span>{t.ws.renderedPagesGallery} ({renderedGalleryPages.length})</span>
            </span>
            <span className="text-[11px] font-medium text-[#64748b] dark:text-slate-400">
              {t.ws.clickPageToDownload}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[420px] overflow-y-auto pr-1">
            {renderedGalleryPages.map((pg) => (
              <div
                key={pg.pageNumber}
                className="group rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-2 flex flex-col gap-2"
              >
                <div className="relative rounded-lg overflow-hidden bg-white dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 aspect-[3/4] flex items-center justify-center">
                  <img
                    src={pg.dataUrl}
                    alt={`Page ${pg.pageNumber}`}
                    className="max-w-full max-h-full object-contain"
                  />
                  <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-slate-900/80 text-white text-[10px] font-bold">
                    {t.ws.pageSingle} {pg.pageNumber}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    downloadDataUrlImmediately(pg.dataUrl, pg.fileName);
                  }}
                  className="w-full py-1.5 px-2 rounded-lg bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>{t.ws.savePage} {pg.pageNumber}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Extracted Spreadsheet Table Preview (PDF to Excel / CSV) */}
      {excelPreviewRows.length > 0 && (
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#172b4d] dark:text-slate-200">
            <span className="flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>{t.ws.liveSpreadsheetPreview} ({t.ws.firstRowsLabel} {excelPreviewRows.length})</span>
            </span>
            <span className="text-[11px] font-medium text-[#64748b] dark:text-slate-400">
              {processingState.resultFileName}
            </span>
          </div>
          <div className="max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
            <table className="w-full text-left border-collapse text-xs">
              <tbody>
                {excelPreviewRows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={
                      rIdx === 0
                        ? 'bg-[#072a66] text-white font-bold sticky top-0'
                        : rIdx % 2 === 0
                        ? 'bg-slate-50/70 dark:bg-slate-900/50 text-[#172b4d] dark:text-slate-200'
                        : 'bg-white dark:bg-slate-950 text-[#172b4d] dark:text-slate-300'
                    }
                  >
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="px-3 py-1.5 border-b border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap max-w-[220px] truncate"
                        title={String(cell)}
                      >
                        {cell === '' ? '—' : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OCR / Text Extraction Diagnostics Bar */}
      {ocrStats && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-cyan-950/60 text-[#072a66] dark:text-cyan-300 font-bold border border-blue-200 dark:border-cyan-500/30">
              {ocrStats.totalPages} {t.ws.pagesProcessedLabel}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-500/30">
              {ocrStats.wordCount} {t.ws.wordsExtractedLabel}
            </span>
            {imgOcrConfidence !== null && (
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold border border-indigo-200 dark:border-indigo-500/30">
                {imgOcrConfidence}% {t.ws.ocrConfidenceLabel}
              </span>
            )}
            {(ocrStats.ocrPagesRecognized ?? 0) > 0 ? (
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold border border-amber-200 dark:border-amber-500/40">
                {ocrStats.ocrPagesRecognized} {t.ws.pagePlural} (Tesseract OCR)
              </span>
            ) : (
              ocrStats.scannedPages > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold border border-amber-200 dark:border-amber-500/40">
                  {ocrStats.scannedPages} {t.ws.pagePlural} (OCR)
                </span>
              )
            )}
          </div>
        </div>
      )}

      {/* Interactive Multi-Page PDF Reader Viewer */}
      {tool.id === 'pdf-reader' && readerPages.length > 0 && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={readerActivePage <= 1}
                onClick={() => setReaderActivePage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> {t.ws.prevPage}
              </button>
              <span className="text-xs font-bold text-[#172b4d] dark:text-white px-2">
                {t.ws.pageSingle} {readerActivePage} / {readerPages.length}
              </span>
              <button
                type="button"
                disabled={readerActivePage >= readerPages.length}
                onClick={() => setReaderActivePage((p) => Math.min(readerPages.length, p + 1))}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                {t.ws.nextPage} <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReaderZoom((z) => Math.max(75, z - 25))}
                className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-mono font-bold text-[#072a66] dark:text-cyan-300 w-11 text-center">
                {readerZoom}%
              </span>
              <button
                type="button"
                onClick={() => setReaderZoom((z) => Math.min(175, z + 25))}
                className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="max-h-[460px] overflow-auto rounded-xl bg-slate-200/70 dark:bg-slate-950 p-3 flex justify-center">
            {readerPages[readerActivePage - 1]?.imageUrl ? (
              <img
                src={readerPages[readerActivePage - 1].imageUrl}
                alt={`Page ${readerActivePage}`}
                style={{ width: `${readerZoom}%`, maxWidth: 'none' }}
                className="rounded-lg shadow-md transition-all"
              />
            ) : (
              <div className="py-16 px-4 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Rendering page {readerActivePage}...
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Search PDF Matches List */}
      {tool.id === 'search-pdf' && searchMatchesResult.length > 0 && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#072a66] dark:text-cyan-400">
            <span className="flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5" />
              <span>{t.ws.matchedPagesBreakdown} ({searchMatchesResult.length} {t.ws.pagePlural})</span>
            </span>
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {searchMatchesResult.map((m) => (
              <div key={m.page} className="p-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold text-[#072a66] dark:text-cyan-300">
                  <span>{t.ws.pageSingle} {m.page}</span>
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-cyan-950 text-[10px]">
                    {m.matchCount}×
                  </span>
                </div>
                {m.snippets.slice(0, 3).map((s, idx) => (
                  <p key={idx} className="text-[11px] text-[#475569] dark:text-slate-300 leading-snug">
                    • {s}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Share PDF Quick QR Badge Download Bar */}
      {tool.id === 'share-pdf' && shareQrUrl && (
        <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-slate-900/70 border border-blue-200 dark:border-cyan-500/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img src={shareQrUrl} alt="Share QR Badge" className="w-14 h-14 rounded-lg border border-slate-200 bg-white p-1" />
            <div className="text-xs">
              <strong className="block text-[#072a66] dark:text-white">{shareTitle}</strong>
              <span className="text-[#64748b] dark:text-slate-400 text-[11px]">{t.ws.qrBadgeReady}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              downloadDataUrlImmediately(shareQrUrl, 'share_qr_badge.png');
            }}
            className="px-3 py-1.5 rounded-lg bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.ws.saveQrBadge}</span>
          </button>
        </div>
      )}

      {/* Extracted Text Box */}
      {processingState.extractedText && (
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="flex justify-between items-center text-xs font-bold text-[#64748b] dark:text-slate-400 mb-1.5">
            <span>{t.ws.extractedContentReport}</span>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextReliable(processingState.extractedText || '');
                if (ok) {
                  setCopiedText(true);
                  setTimeout(() => setCopiedText(false), 2000);
                } else {
                  showTemporaryShareStatus(tx('Browser blocked clipboard access here. Please select and copy the text manually.'), 3500);
                }
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-[11px] font-bold transition cursor-pointer"
            >
              {copiedText ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedText ? t.ws.copied : t.ws.copyToClipboard}</span>
            </button>
          </div>
          <textarea
            rows={8}
            value={processingState.extractedText}
            onChange={(e) => onUpdateExtractedText(e.target.value)}
            className="w-full p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[#172b4d] dark:text-slate-200 font-mono text-xs leading-relaxed"
          />
        </div>
      )}

      {/* Inspected Document Technical Specifications */}
      {inspectedInfo && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[#0b5ed7] dark:text-cyan-400 flex items-center gap-2">
              <Info className="w-4 h-4" />
              <span>{t.ws.techSpecsTitle}</span>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-[#172b4d] dark:text-slate-200">
              {inspectedInfo.isEncrypted ? t.ws.encryptedLabel : t.ws.unlockedStandardLabel}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.totalPagesLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white font-mono text-sm">{inspectedInfo.pageCount}</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.dimensionsLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white font-mono text-sm">{inspectedInfo.firstPageWidth} × {inspectedInfo.firstPageHeight} pt</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.fileSizeLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white font-mono text-sm">{inspectedInfo.fileSizeFormatted}</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.titleLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white truncate">{inspectedInfo.title}</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.authorLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white truncate">{inspectedInfo.author}</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.producerLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white truncate">{inspectedInfo.producer}</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.wordsCharsLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white font-mono">{inspectedInfo.totalWords.toLocaleString()}w / {inspectedInfo.totalChars.toLocaleString()}c</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.createdLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white truncate">{inspectedInfo.creationDate}</strong>
            </div>
            <div>
              <span className="text-[#64748b] dark:text-slate-400">{t.ws.keywordsLabel}</span>
              <strong className="block text-[#172b4d] dark:text-white truncate">{inspectedInfo.keywords}</strong>
            </div>
          </div>

          {inspectedInfo.detectedFonts.length > 0 && (
            <div>
              <span className="block text-[11px] font-bold text-[#64748b] dark:text-slate-400 mb-1">
                {t.ws.detectedFontsLabel} ({inspectedInfo.detectedFonts.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {inspectedInfo.detectedFonts.slice(0, 12).map((f) => (
                  <span key={f} className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-[#172b4d] dark:text-slate-200">
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}

          {inspectedInfo.pageSpecs.length > 0 && (
            <div className="max-h-44 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead className="bg-slate-100 dark:bg-slate-800 text-[#172b4d] dark:text-slate-200 sticky top-0">
                  <tr>
                    <th className="px-2.5 py-1.5">{t.ws.pageSingle}</th>
                    <th className="px-2.5 py-1.5">{t.ws.dimensionsLabel}</th>
                    <th className="px-2.5 py-1.5">{t.ws.outputFormat}</th>
                    <th className="px-2.5 py-1.5">{t.ws.pageOrientation}</th>
                    <th className="px-2.5 py-1.5">#</th>
                  </tr>
                </thead>
                <tbody>
                  {inspectedInfo.pageSpecs.map((ps) => (
                    <tr key={ps.page} className="border-t border-slate-100 dark:border-slate-800 text-[#172b4d] dark:text-slate-300">
                      <td className="px-2.5 py-1 font-bold">#{ps.page}</td>
                      <td className="px-2.5 py-1 font-mono">{ps.widthPt}×{ps.heightPt} pt</td>
                      <td className="px-2.5 py-1">{ps.sizeLabel}</td>
                      <td className="px-2.5 py-1">{ps.orientation}</td>
                      <td className="px-2.5 py-1 font-mono">{ps.wordCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Comparison Result Box */}
      {comparisonResult && (
        <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-slate-900/80 border border-blue-200 dark:border-cyan-500/30 space-y-4">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold uppercase tracking-wider text-[#0b5ed7] dark:text-cyan-400">{t.ws.comparisonFindings}</span>
            <span className="px-2.5 py-1 rounded-full bg-blue-100 dark:bg-cyan-500/20 text-[#0b5ed7] dark:text-cyan-300 text-xs font-bold">
              {comparisonResult.matchPercentage}% {t.ws.contentMatch}
            </span>
          </div>

          {/* Side-by-side Doc A vs Doc B */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { tag: t.ws.documentALabel, info: comparisonResult.infoA, thumb: comparisonResult.thumbA },
              { tag: t.ws.documentBLabel, info: comparisonResult.infoB, thumb: comparisonResult.thumbB },
            ].map((side) => (
              <div key={side.tag} className="p-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-3">
                {side.thumb && (
                  <img src={side.thumb} alt={side.tag} className="w-14 h-18 object-cover rounded-lg border border-slate-200 shrink-0 bg-white" />
                )}
                <div className="min-w-0 text-xs">
                  <span className="text-[10px] font-bold uppercase text-[#072a66] dark:text-cyan-400">{side.tag}</span>
                  <strong className="block text-[#172b4d] dark:text-white truncate">{side.info.name}</strong>
                  <span className="text-[11px] text-[#64748b] dark:text-slate-400">
                    {side.info.pageCount}p • {side.info.words} • {side.info.size}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5 text-xs text-[#172b4d] dark:text-slate-300">
            {comparisonResult.differences.map((diff: string, i: number) => (
              <div key={i} className="flex items-start gap-2">
                <span className="text-[#0b5ed7] dark:text-cyan-400 font-bold">•</span>
                <span>{diff}</span>
              </div>
            ))}
          </div>

          {comparisonResult.pageComparisons.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {comparisonResult.pageComparisons.map((pc) => (
                <span
                  key={pc.page}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${
                    pc.status === 'Identical'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                      : pc.status === 'Modified'
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                      : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30'
                  }`}
                >
                  {t.ws.pageSingle} {pc.page}: {pc.similarity}% ({pc.status})
                </span>
              ))}
            </div>
          )}

          {(comparisonResult.removedLines.length > 0 || comparisonResult.addedLines.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] max-h-40 overflow-y-auto">
              <div className="p-2.5 rounded-lg bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-500/30 space-y-1">
                <strong className="block text-red-700 dark:text-red-300">{t.ws.removedFromDocALabel} ({comparisonResult.removedLines.length})</strong>
                {comparisonResult.removedLines.slice(0, 6).map((ln, i) => (
                  <div key={i} className="truncate text-red-800 dark:text-red-200 font-mono">- {ln}</div>
                ))}
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 space-y-1">
                <strong className="block text-emerald-700 dark:text-emerald-300">{t.ws.addedInDocBLabel} ({comparisonResult.addedLines.length})</strong>
                {comparisonResult.addedLines.slice(0, 6).map((ln, i) => (
                  <div key={i} className="truncate text-emerald-800 dark:text-emerald-200 font-mono">+ {ln}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
};
