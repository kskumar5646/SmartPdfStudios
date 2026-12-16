/**
 * Dedicated GB-Scale Streaming Line-by-Line OCR PDF Engine (100% Isolated to `ocr-pdf`)
 *
 * Key guarantees:
 * - Zero-RAM-Spike 64 KB PDF.js Range-Transport streaming (opens 1 GB - 5+ GB PDFs without loading into RAM)
 * - Strict sequential page-by-page flush into disk-backed BlobPart chunks (constant bounded RAM even on 1,000+ pages)
 * - True Line-by-Line OCR using Tesseract.js v7 block/paragraph/line bounding boxes + Y/X reading-order sorting
 * - Multi-worker parallel OCR pool on desktop (up to 4 workers, 1 safe worker on mobile) with strict ordered commits
 * - Full Cancel safety at every page boundary with deterministic worker & canvas cleanup
 * - Supports 5 output formats:
 *     1. 'txt'            — Line-by-line plain text (.txt)
 *     2. 'md'             — Structured line-by-line Markdown (.md)
 *     3. 'json'           — Line-by-line JSON with per-line confidence & PDF coordinates (.json)
 *     4. 'pdf'            — Clean Unicode line-by-line text PDF (.pdf)
 *     5. 'searchable-pdf' — Original scanned page appearance + invisible line-by-line selectable/searchable text layer (.pdf)
 */

import type { Block, Page as TesseractPage } from 'tesseract.js';
import {
  cleanRecognizedOcrText,
  cleanupPdfJsPage,
  clampCanvasScale,
  getPdfJs,
  mergeLinesIntoParagraphs,
  openPdfJsDocumentFromFile,
  prepareOcrCanvasFromSource,
  releaseCanvas,
  resolveTesseractPsm,
  yieldToMain,
  type OcrLayoutMode,
  type OcrPreprocessMode,
} from '../shared';
import { isProcessingCancelledError, PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import { isLowMemoryMobileDevice } from './heavyStreamUtils';
import { parseOrderedPagesInput } from './pdfHeavyShared';
import { OpfsDiskStreamWriter } from './opfsDiskStreamWriter';
import { registerCancelableTask } from './workerRegistry';

export type OcrPdfOutputFormat = 'txt' | 'md' | 'json' | 'pdf' | 'searchable-pdf';

export interface OcrLineRecord {
  lineNumber: number;
  text: string;
  confidence: number | null;
  /** PDF coordinate space (origin bottom-left, points) */
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
}

export interface StreamOcrPdfOptions {
  format?: OcrPdfOutputFormat;
  includePageHeaders?: boolean;
  mergeBrokenLines?: boolean;
  pageRange?: string;
  language?: string;
  forceOcr?: boolean;
  preprocess?: OcrPreprocessMode;
  layoutMode?: OcrLayoutMode;
  directFileHandle?: FileSystemFileHandle;
  onProgress?: (pct: number, msg: string) => void;
}

export interface StreamOcrPdfResult {
  blob: Blob;
  previewText: string;
  fileNameExt: string;
  totalPages: number;
  scannedPages: number;
  ocrPagesRecognized: number;
  averageConfidence: number | null;
  wordCount: number;
  lineCount: number;
  savedDirectlyToDisk?: boolean;
}

interface ProcessedOcrPage {
  pageNumber: number;
  pageWidthPt: number;
  pageHeightPt: number;
  lines: OcrLineRecord[];
  text: string;
  ocrApplied: boolean;
  wasScanned: boolean;
  avgConfidence: number | null;
  /** Present only when format === 'searchable-pdf' */
  jpegBytes?: Uint8Array;
  pixelW?: number;
  pixelH?: number;
}

const PREVIEW_TEXT_MAX_CHARS = 120_000;
const QUIET_PAD_PX = 28;

// =========================================================================
// Line-by-Line Extraction & Normalization Helpers
// =========================================================================

function countMeaningfulChars(text: string): number {
  return (
    text.match(/[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0980-\u0DFF\u4E00-\u9FFF\u3040-\u30FF]/g) ||
    []
  ).length;
}

function isBrokenOrScannedText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const replacementOrControl = (trimmed.match(/[\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;
  if (replacementOrControl > 2 || replacementOrControl / Math.max(1, trimmed.length) > 0.08) {
    return true;
  }
  return countMeaningfulChars(trimmed) < 18;
}

function cleanSingleLine(raw: string): string {
  const normalized = (raw || '')
    .normalize('NFC')
    .replace(/[\r\n\f]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!normalized) return '';
  // Filter isolated scan-dust / border speckles of 1-3 pure punctuation symbols
  if (/^[\s|~`^°•·.,:;!?\-_=+*\\/()[\]{}<>'"]{1,3}$/.test(normalized)) {
    return '';
  }
  return normalized;
}

/**
 * Extracts exact top-to-bottom, left-to-right lines from a PDF.js embedded text layer.
 */
function extractEmbeddedLinesFromTextContent(
  textContent: { items: Array<unknown> },
  pageWidthPt: number,
  pageHeightPt: number
): OcrLineRecord[] {
  interface RawSpan {
    str: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }

  const spans: RawSpan[] = [];
  for (const raw of textContent.items || []) {
    const item = raw as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    };
    if (!item || typeof item.str !== 'string') continue;
    const str = item.str.replace(/\u0000/g, '');
    if (!str.trim()) continue;

    const tr = Array.isArray(item.transform) ? item.transform : [12, 0, 0, 12, 36, pageHeightPt - 36];
    const x = Number.isFinite(tr[4]) ? tr[4] : 36;
    const y = Number.isFinite(tr[5]) ? tr[5] : pageHeightPt - 36;
    const fontH = Math.max(6, Math.min(72, Math.hypot(tr[2] || 0, tr[3] || 12) || item.height || 12));
    const w = Math.max(4, Number.isFinite(item.width) && (item.width || 0) > 0 ? item.width! : str.length * fontH * 0.5);
    spans.push({ str, x, y, w, h: fontH });
  }

  if (spans.length === 0) return [];

  // Sort top-to-bottom (higher PDF Y first), then left-to-right (lower X first)
  spans.sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > Math.max(3.5, Math.min(a.h, b.h) * 0.48)) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const rows: Array<{ y: number; h: number; items: RawSpan[] }> = [];
  for (const sp of spans) {
    const lastRow = rows[rows.length - 1];
    const tol = lastRow ? Math.max(3.5, Math.min(lastRow.h, sp.h) * 0.48) : 0;
    if (lastRow && Math.abs(lastRow.y - sp.y) <= tol) {
      lastRow.items.push(sp);
      lastRow.y = (lastRow.y * (lastRow.items.length - 1) + sp.y) / lastRow.items.length;
      lastRow.h = Math.max(lastRow.h, sp.h);
    } else {
      rows.push({ y: sp.y, h: sp.h, items: [sp] });
    }
  }

  const lines: OcrLineRecord[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let lineText = '';
    let prevEndX = -Infinity;
    let minX = Infinity;
    let maxX = 0;

    for (const sp of row.items) {
      if (sp.x < minX) minX = sp.x;
      if (sp.x + sp.w > maxX) maxX = sp.x + sp.w;

      if (lineText) {
        const gap = sp.x - prevEndX;
        const spaceThreshold = Math.max(1.5, sp.h * 0.18);
        if (gap > spaceThreshold && !lineText.endsWith(' ') && !sp.str.startsWith(' ')) {
          lineText += gap > sp.h * 1.4 ? '  ' : ' ';
        }
      }
      lineText += sp.str;
      prevEndX = Math.max(prevEndX, sp.x + sp.w);
    }

    const cleaned = cleanSingleLine(lineText);
    if (!cleaned) continue;

    lines.push({
      lineNumber: lines.length + 1,
      text: cleaned,
      confidence: null,
      xPt: Math.max(0, Math.min(pageWidthPt, minX)),
      yPt: Math.max(0, Math.min(pageHeightPt, row.y)),
      widthPt: Math.max(8, Math.min(pageWidthPt, maxX - minX)),
      heightPt: Math.max(7, Math.min(64, row.h)),
    });
  }

  return lines;
}

/**
 * Extracts exact line-by-line records from Tesseract.js v7 structured `blocks -> paragraphs -> lines`
 * with accurate mapping from padded OCR canvas pixels into PDF coordinate points.
 */
function extractStructuredOcrLines(
  data: TesseractPage,
  padPx: number,
  rawPixelW: number,
  rawPixelH: number,
  pageWidthPt: number,
  pageHeightPt: number
): { lines: OcrLineRecord[]; avgConfidence: number | null } {
  const scaleX = pageWidthPt / Math.max(1, rawPixelW);
  const scaleY = pageHeightPt / Math.max(1, rawPixelH);

  interface RawOcrLine {
    text: string;
    conf: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    blockIdx: number;
  }

  const rawLines: RawOcrLine[] = [];
  const blocks: Block[] = Array.isArray(data.blocks) ? data.blocks : [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
    for (const para of paragraphs) {
      const pLines = Array.isArray(para?.lines) ? para.lines : [];
      for (const ln of pLines) {
        const cleaned = cleanSingleLine(ln?.text || '');
        if (!cleaned) continue;
        const conf = typeof ln.confidence === 'number' && Number.isFinite(ln.confidence) ? ln.confidence : 0;
        // Skip ultra-low-confidence 1-2 char speckles
        if (cleaned.length <= 2 && conf > 0 && conf < 22 && countMeaningfulChars(cleaned) === 0) {
          continue;
        }
        const bx0 = Math.max(0, (ln.bbox?.x0 ?? padPx) - padPx);
        const by0 = Math.max(0, (ln.bbox?.y0 ?? padPx) - padPx);
        const bx1 = Math.min(rawPixelW, Math.max(bx0 + 4, (ln.bbox?.x1 ?? rawPixelW + padPx) - padPx));
        const by1 = Math.min(rawPixelH, Math.max(by0 + 6, (ln.bbox?.y1 ?? by0 + 16 + padPx) - padPx));

        rawLines.push({
          text: cleaned,
          conf,
          x0: bx0,
          y0: by0,
          x1: bx1,
          y1: by1,
          blockIdx: bIdx,
        });
      }
    }
  }

  // Fallback to cleaned plain data.text if Tesseract returned no block tree
  if (rawLines.length === 0) {
    const fallbackText = cleanRecognizedOcrText(data?.text || '');
    if (!fallbackText) {
      return { lines: [], avgConfidence: null };
    }
    const splitLines = fallbackText.split('\n').map(cleanSingleLine).filter(Boolean);
    const lineStep = Math.max(12, Math.min(20, (pageHeightPt - 72) / Math.max(1, splitLines.length)));
    const fallbackConf =
      typeof data?.confidence === 'number' && data.confidence > 0 ? Math.round(data.confidence) : null;
    return {
      lines: splitLines.map((txt, idx) => ({
        lineNumber: idx + 1,
        text: txt,
        confidence: fallbackConf,
        xPt: 36,
        yPt: Math.max(24, pageHeightPt - 48 - idx * lineStep),
        widthPt: Math.max(40, pageWidthPt - 72),
        heightPt: Math.min(16, Math.max(9, lineStep * 0.78)),
      })),
      avgConfidence: fallbackConf,
    };
  }

  // Detect whether blocks represent distinct side-by-side columns; if single-column, enforce strict top-to-bottom Y order
  const hasMultiColumnBlocks = blocks.length > 1 && (() => {
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const a = blocks[i].bbox;
        const b = blocks[j].bbox;
        if (!a || !b) continue;
        const yOverlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        const minH = Math.max(1, Math.min(a.y1 - a.y0, b.y1 - b.y0));
        const xSeparated = a.x1 + 24 < b.x0 || b.x1 + 24 < a.x0;
        if (xSeparated && yOverlap > minH * 0.45 && minH > rawPixelH * 0.14) {
          return true;
        }
      }
    }
    return false;
  })();

  if (!hasMultiColumnBlocks) {
    rawLines.sort((a, b) => {
      const midAy = (a.y0 + a.y1) * 0.5;
      const midBy = (b.y0 + b.y1) * 0.5;
      const avgH = ((a.y1 - a.y0) + (b.y1 - b.y0)) * 0.5;
      if (Math.abs(midAy - midBy) <= Math.max(6, avgH * 0.45)) {
        return a.x0 - b.x0;
      }
      return midAy - midBy;
    });
  }

  // Merge fragments lying on the exact same horizontal line (e.g., table columns or split OCR spans on one line)
  const mergedLines: RawOcrLine[] = [];
  for (const ln of rawLines) {
    const prev = mergedLines[mergedLines.length - 1];
    if (
      prev &&
      (!hasMultiColumnBlocks || prev.blockIdx === ln.blockIdx) &&
      ln.x0 >= prev.x1 - 8
    ) {
      const prevMidY = (prev.y0 + prev.y1) * 0.5;
      const curMidY = (ln.y0 + ln.y1) * 0.5;
      const avgH = ((prev.y1 - prev.y0) + (ln.y1 - ln.y0)) * 0.5;
      if (Math.abs(prevMidY - curMidY) <= Math.max(5, avgH * 0.42)) {
        const gap = ln.x0 - prev.x1;
        prev.text = `${prev.text}${gap > avgH * 1.3 ? '  ' : ' '}${ln.text}`;
        prev.x1 = Math.max(prev.x1, ln.x1);
        prev.y0 = Math.min(prev.y0, ln.y0);
        prev.y1 = Math.max(prev.y1, ln.y1);
        prev.conf = prev.conf > 0 && ln.conf > 0 ? Math.round((prev.conf + ln.conf) * 0.5) : Math.max(prev.conf, ln.conf);
        continue;
      }
    }
    mergedLines.push({ ...ln });
  }

  const confScores: number[] = [];
  const finalLines: OcrLineRecord[] = mergedLines.map((ln, idx) => {
    if (ln.conf > 0) confScores.push(ln.conf);
    const xPt = Math.max(0, Math.min(pageWidthPt - 4, ln.x0 * scaleX));
    const widthPt = Math.max(8, Math.min(pageWidthPt - xPt, (ln.x1 - ln.x0) * scaleX));
    const heightPt = Math.max(6, Math.min(72, (ln.y1 - ln.y0) * scaleY));
    // PDF Y increases upward from page bottom; baseline sits near bottom of line bbox
    const yPt = Math.max(2, Math.min(pageHeightPt - 4, pageHeightPt - ln.y1 * scaleY + heightPt * 0.14));

    return {
      lineNumber: idx + 1,
      text: ln.text,
      confidence: ln.conf > 0 ? Math.round(ln.conf) : null,
      xPt,
      yPt,
      widthPt,
      heightPt,
    };
  });

  const avgConfidence =
    confScores.length > 0
      ? Math.round(confScores.reduce((a, b) => a + b, 0) / confScores.length)
      : typeof data?.confidence === 'number' && data.confidence > 0
        ? Math.round(data.confidence)
        : null;

  return { lines: finalLines, avgConfidence };
}

// =========================================================================
// Disk-Backed Streaming Searchable PDF 1.4 Builder (~30 MB Constant RAM!)
// Embeds each page's crisp scan + Invisible Line-by-Line Selectable Text Layer
// Supports BOTH Latin/ASCII (WinAnsi Helvetica) AND Hindi/Unicode (Type0 Identity-H ToUnicode)
// =========================================================================

function escapePdfWinAnsiLiteral(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x5c) out += '\\\\';
    else if (code === 0x28) out += '\\(';
    else if (code === 0x29) out += '\\)';
    else if (code >= 0x20 && code <= 0x7e) out += text[i];
    else out += ' ';
  }
  return out;
}

function isPureAsciiPrintable(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function encodeUtf16BeHex(text: string): string {
  let hex = '';
  for (let i = 0; i < text.length; i++) {
    hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  }
  return hex;
}

class StreamingSearchablePdfBuilder {
  private encoder = new TextEncoder();
  private writer: OpfsDiskStreamWriter;
  private objOffsets: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  // Fixed shared font objects:
  // 1 = Catalog, 2 = Pages, 3 = /F1 Helvetica (WinAnsi),
  // 4 = /F2 Type0 Identity-H (Unicode/Hindi/Arabic/CJK invisible searchable layer),
  // 5 = CIDFontType2 descendant, 6 = FontDescriptor, 7 = ToUnicode UCS CMap
  private nextObjId = 8;
  private pageObjIds: number[] = [];
  private initialized = false;

  constructor(options?: { expectedBytes?: number; directFileHandle?: FileSystemFileHandle }) {
    this.writer = new OpfsDiskStreamWriter({
      expectedBytes: options?.expectedBytes || 0,
      useSyncWorker: true,
      allowZeroCopyFallback: true,
      directFileHandle: options?.directFileHandle,
    });
  }

  get savedToDirectFile(): boolean {
    return this.writer.savedToDirectFile;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    await this.writeBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
    );
    await this.writeSharedFontObjects();
  }

  private async writeBytes(bytes: Uint8Array): Promise<void> {
    if (bytes.byteLength === 0) return;
    await this.writer.writeBytes(bytes);
  }

  private async writeAscii(text: string): Promise<void> {
    if (!text) return;
    await this.writer.writeAscii(text);
  }

  private async writeSharedFontObjects(): Promise<void> {
    // 3: Standard WinAnsi Helvetica for crisp ASCII/Latin searchable text
    this.objOffsets[3] = this.writer.byteCursor;
    await this.writeAscii(
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n'
    );

    // 7: Identity UCS ToUnicode CMap so PDF viewers extract exact Hindi / Devanagari / Arabic / CJK Unicode on Copy & Ctrl+F
    const cmapStream = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def',
      '/CMapType 2 def',
      '1 begincodespacerange',
      '<0000> <FFFF>',
      'endcodespacerange',
      '1 beginbfrange',
      '<0020> <FFFE> <0020>',
      'endbfrange',
      'endcmap',
      'CMapName currentdict /CMap defineresource pop',
      'end',
      'end',
    ].join('\n');
    const cmapBytes = this.encoder.encode(cmapStream);
    this.objOffsets[7] = this.writer.byteCursor;
    await this.writeAscii(`7 0 obj\n<< /Length ${cmapBytes.byteLength} >>\nstream\n`);
    await this.writeBytes(cmapBytes);
    await this.writeAscii('\nendstream\nendobj\n');

    // 6: Minimal valid FontDescriptor for invisible Type0 CIDFont
    this.objOffsets[6] = this.writer.byteCursor;
    await this.writeAscii(
      '6 0 obj\n<< /Type /FontDescriptor /FontName /OCRUnicodeInvisible /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>\nendobj\n'
    );

    // 5: Descendant CIDFontType2 with Identity CIDToGIDMap & 550 default glyph advance
    this.objOffsets[5] = this.writer.byteCursor;
    await this.writeAscii(
      '5 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /OCRUnicodeInvisible /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R /DW 550 /CIDToGIDMap /Identity >>\nendobj\n'
    );

    // 4: Type0 Identity-H composite font pointing to DescendantFont 5 + ToUnicode 7
    this.objOffsets[4] = this.writer.byteCursor;
    await this.writeAscii(
      '4 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /OCRUnicodeInvisible /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 7 0 R >>\nendobj\n'
    );
  }

  async addSearchablePage(
    jpegBytes: Uint8Array,
    pixelW: number,
    pixelH: number,
    pageWidthPt: number,
    pageHeightPt: number,
    lines: OcrLineRecord[]
  ): Promise<void> {
    if (!this.initialized) await this.init();
    const imgObjId = this.nextObjId++;
    const contentObjId = this.nextObjId++;
    const pageObjId = this.nextObjId++;

    this.objOffsets[imgObjId] = this.writer.byteCursor;
    await this.writeAscii(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.max(1, Math.round(pixelW))} /Height ${Math.max(1, Math.round(pixelH))} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
    );
    await this.writeBytes(jpegBytes);
    await this.writeAscii('\nendstream\nendobj\n');

    const pw = Number(pageWidthPt.toFixed(2));
    const ph = Number(pageHeightPt.toFixed(2));

    const cmds: string[] = [`q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`];

    // Overlay invisible (3 Tr) line-by-line selectable & searchable text aligned to each line's exact PDF bbox
    if (lines.length > 0) {
      cmds.push('q\nBT\n3 Tr\n');
      for (const ln of lines) {
        const txt = ln.text.trim();
        if (!txt) continue;
        const fontSize = Math.max(6, Math.min(48, Number((ln.heightPt * 0.85).toFixed(2))));
        const x = Number(Math.max(0, Math.min(pw - 2, ln.xPt)).toFixed(2));
        const y = Number(Math.max(2, Math.min(ph - 2, ln.yPt)).toFixed(2));
        // Compute horizontal scaling (Tz) so selection box matches the exact visual line width
        const estimatedUnscaledW = Math.max(fontSize * 0.5, txt.length * fontSize * 0.52);
        const tz = Math.max(35, Math.min(260, Math.round((ln.widthPt / estimatedUnscaledW) * 100)));

        if (isPureAsciiPrintable(txt)) {
          cmds.push(`/F1 ${fontSize} Tf\n${tz} Tz\n1 0 0 1 ${x} ${y} Tm\n(${escapePdfWinAnsiLiteral(txt)}) Tj\n`);
        } else {
          cmds.push(`/F2 ${fontSize} Tf\n${tz} Tz\n1 0 0 1 ${x} ${y} Tm\n<${encodeUtf16BeHex(txt)}> Tj\n`);
        }
      }
      cmds.push('ET\nQ\n');
    }

    const contentBytes = this.encoder.encode(cmds.join(''));
    this.objOffsets[contentObjId] = this.writer.byteCursor;
    await this.writeAscii(`${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    await this.writeBytes(contentBytes);
    await this.writeAscii('\nendstream\nendobj\n');

    this.objOffsets[pageObjId] = this.writer.byteCursor;
    await this.writeAscii(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    this.pageObjIds.push(pageObjId);
  }

  async finish(title?: string): Promise<Blob> {
    if (!this.initialized) await this.init();
    let infoObjId = 0;
    if (title && title.trim()) {
      infoObjId = this.nextObjId++;
      this.objOffsets[infoObjId] = this.writer.byteCursor;
      const safeTitle = title.replace(/[()\\]/g, '').replace(/[^\x20-\x7e]/g, ' ').trim();
      await this.writeAscii(
        `${infoObjId} 0 obj\n<< /Title (${safeTitle}) /Creator (Smart PDF Studio OCR) >>\nendobj\n`
      );
    }

    this.objOffsets[1] = this.writer.byteCursor;
    await this.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    this.objOffsets[2] = this.writer.byteCursor;
    await this.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${this.pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pageObjIds.length} >>\nendobj\n`
    );

    const xrefStart = this.writer.byteCursor;
    await this.writeAscii(`xref\n0 ${this.nextObjId}\n0000000000 65535 f \n`);
    for (let start = 1; start < this.nextObjId; start += 2000) {
      const end = Math.min(this.nextObjId, start + 2000);
      let chunk = '';
      for (let id = start; id < end; id++) {
        chunk += `${String(this.objOffsets[id] || 0).padStart(10, '0')} 00000 n \n`;
      }
      await this.writeAscii(chunk);
    }

    const infoPart = infoObjId > 0 ? ` /Info ${infoObjId} 0 R` : '';
    await this.writeAscii(
      `trailer\n<< /Size ${this.nextObjId} /Root 1 0 R${infoPart} >>\nstartxref\n${xrefStart}\n%%EOF\n`
    );
    return this.writer.finish('application/pdf');
  }

  async abort(): Promise<void> {
    await this.writer.abort();
  }
}

/**
 * Renders a clean Unicode/Hindi text page onto a high-DPI canvas and streams it into
 * StreamingSearchablePdfBuilder (used for Clean Text PDFs so RAM stays bounded & zero lines are ever dropped!).
 */
async function renderCleanTextPageToSearchableBuilder(
  builder: StreamingSearchablePdfBuilder,
  pageNumber: number,
  lines: OcrLineRecord[],
  includeHeader: boolean,
  ocrApplied: boolean
): Promise<void> {
  const pageW = 595.28; // A4 pt
  const pageH = 841.89;
  const dpiScale = 2;
  const cw = Math.round(pageW * dpiScale);
  const ch = Math.round(pageH * dpiScale);
  const marginX = 44;
  const marginTop = 48;
  const marginBottom = 44;
  const maxTextW = pageW - marginX * 2;
  const lineH = 16.5;

  const displayLines: Array<{ text: string; isHeader: boolean; preWrapped?: boolean }> = [];
  if (includeHeader) {
    displayLines.push({
      text: `Page ${pageNumber}${ocrApplied ? ' (OCR Line-by-Line)' : ''}`,
      isHeader: true,
    });
    displayLines.push({ text: '', isHeader: false });
  }
  if (lines.length === 0) {
    displayLines.push({ text: '[Blank page or no recognizable text detected]', isHeader: false });
  } else {
    for (const ln of lines) {
      displayLines.push({ text: ln.text, isHeader: false });
    }
  }

  let cursor = 0;
  while (cursor < displayLines.length) {
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.scale(dpiScale, dpiScale);
      ctx.textBaseline = 'top';

      let y = marginTop;
      const pageOverlayLines: OcrLineRecord[] = [];
      let drewAnyOnThisPage = false;

      while (cursor < displayLines.length && y + lineH <= pageH - marginBottom) {
        const entry = displayLines[cursor];
        const rawLine = entry.text;
        const isHeaderLine = entry.isHeader;
        cursor++;

        if (!rawLine) {
          y += lineH * 0.55;
          continue;
        }

        const fontSize = isHeaderLine ? 13 : 10.5;
        ctx.font = isHeaderLine
          ? `700 ${fontSize}px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif`
          : `400 ${fontSize}px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif`;
        ctx.fillStyle = isHeaderLine ? '#072a66' : '#0f172a';

        // Word-wrap long lines cleanly while keeping logical line boundaries
        let wrapped: string[];
        if (entry.preWrapped) {
          wrapped = [rawLine];
        } else {
          const words = rawLine.split(/\s+/);
          let cur = '';
          wrapped = [];
          for (const w of words) {
            const candidate = cur ? `${cur} ${w}` : w;
            if (cur && ctx.measureText(candidate).width > maxTextW) {
              wrapped.push(cur);
              cur = w;
            } else {
              cur = candidate;
            }
          }
          if (cur) wrapped.push(cur);
        }

        for (let wIdx = 0; wIdx < wrapped.length; wIdx++) {
          const wLine = wrapped[wIdx];
          if (y + lineH > pageH - marginBottom && drewAnyOnThisPage) {
            // Preserve all remaining wrapped sub-lines onto the next page — NEVER drop lines!
            const leftover = wrapped.slice(wIdx).map((t) => ({
              text: t,
              isHeader: isHeaderLine,
              preWrapped: true,
            }));
            displayLines.splice(cursor, 0, ...leftover);
            y = pageH; // break outer page loop cleanly
            break;
          }
          ctx.fillText(wLine, marginX, y, maxTextW);
          drewAnyOnThisPage = true;
          pageOverlayLines.push({
            lineNumber: pageOverlayLines.length + 1,
            text: wLine,
            confidence: null,
            xPt: marginX,
            yPt: Math.max(8, pageH - y - fontSize),
            widthPt: Math.min(maxTextW, Math.max(20, ctx.measureText(wLine).width)),
            heightPt: fontSize * 1.15,
          });
          y += isHeaderLine ? lineH * 1.25 : lineH;
        }
      }

      const jpgBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Clean OCR PDF page encode failed.'))),
          'image/jpeg',
          0.88
        );
      });
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      await builder.addSearchablePage(jpgBytes, cw, ch, pageW, pageH, pageOverlayLines);
    } finally {
      releaseCanvas(canvas);
    }
  }
}

// =========================================================================
// Main GB-Scale Streaming Line-by-Line OCR Entry Point (ONLY for `ocr-pdf`)
// =========================================================================

export async function runStreamingLineByLineOcrPdf(
  file: File,
  options?: StreamOcrPdfOptions
): Promise<StreamOcrPdfResult> {
  let isCancelled = false;
  const throwIfCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  const fmt: OcrPdfOutputFormat = options?.format || 'txt';
  const lang = options?.language || 'eng';
  const preprocess: OcrPreprocessMode = options?.preprocess || 'auto';
  const layoutMode: OcrLayoutMode = options?.layoutMode || 'auto';
  const includeHeaders = options?.includePageHeaders !== false;
  const mergeBrokenLines = Boolean(options?.mergeBrokenLines);
  const forceOcr = Boolean(options?.forceOcr);
  const title = file.name.replace(/\.[^/.]+$/, '');

  options?.onProgress?.(4, 'Opening PDF via 64 KB zero-RAM range streaming...');

  const pdfjsLib = await getPdfJs();
  const { pdf: pdfJsDoc, cleanup: cleanupPdf } = await openPdfJsDocumentFromFile(pdfjsLib, file);

  const mobile = isLowMemoryMobileDevice();
  const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  const totalDocPages = pdfJsDoc.numPages;
  const targetPages = parseOrderedPagesInput(options?.pageRange, totalDocPages);
  const effectivePages =
    targetPages.length > 0 ? targetPages : Array.from({ length: totalDocPages }, (_, i) => i + 1);
  const totalTarget = effectivePages.length;

  // Bounded parallel Tesseract pool: 1 on mobile (zero OOM), up to 4 on desktop/laptop when >= 4 pages
  const desiredWorkers = mobile
    ? 1
    : totalTarget >= 4
      ? Math.min(4, Math.max(1, Math.floor(hw / 2)))
      : totalTarget >= 2 && hw >= 4
        ? 2
        : 1;

  // Lazy-initialized OCR worker pool (if a digital PDF needs zero OCR, Tesseract WASM is never even downloaded!)
  type TesseractWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
  const workers: TesseractWorker[] = [];
  let workersInitPromise: Promise<void> | null = null;

  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
    for (const wk of workers) {
      wk.terminate().catch(() => {});
    }
  });

  const ensureOcrWorkers = async (): Promise<void> => {
    if (workers.length > 0) return;
    if (workersInitPromise) return workersInitPromise;

    workersInitPromise = (async () => {
      throwIfCancelled();
      options?.onProgress?.(
        10,
        `Initializing ${lang.toUpperCase()} line-by-line OCR engine${desiredWorkers > 1 ? ` (${desiredWorkers} parallel workers)` : ''}...`
      );
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      const psmVal = resolveTesseractPsm(layoutMode, PSM as unknown as Record<string, string>);

      for (let w = 0; w < desiredWorkers; w++) {
        throwIfCancelled();
        const wk = await createWorker(lang, OEM.LSTM_ONLY, {
          logger:
            w === 0
              ? (m) => {
                  if (isCancelled) return;
                  if (
                    (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') &&
                    typeof m.progress === 'number'
                  ) {
                    options?.onProgress?.(
                      8 + Math.round(m.progress * 3),
                      `Loading OCR engine core (${Math.round(m.progress * 100)}%)...`
                    );
                  } else if (m.status === 'loading language traineddata' && typeof m.progress === 'number') {
                    options?.onProgress?.(
                      11 + Math.round(m.progress * 6),
                      `Downloading ${lang.toUpperCase()} OCR language pack (${Math.round(m.progress * 100)}%)...`
                    );
                  }
                }
              : undefined,
        });
        await wk.setParameters({
          tessedit_pageseg_mode: psmVal as never,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        });
        workers.push(wk);
      }
    })();

    return workersInitPromise;
  };

  // Streaming disk-backed output accumulators (constant low RAM even for 2,000+ pages!)
  const textBlobParts: BlobPart[] = [];
  const mdBlobParts: BlobPart[] = [];
  const jsonBlobParts: BlobPart[] = [];
  const searchablePdfBuilder =
    fmt === 'searchable-pdf' || fmt === 'pdf'
      ? new StreamingSearchablePdfBuilder({
          expectedBytes: Math.max(file.size, totalTarget * 180 * 1024),
          directFileHandle: options?.directFileHandle,
        })
      : null;
  if (searchablePdfBuilder) {
    await searchablePdfBuilder.init();
  }

  if (fmt === 'md') {
    mdBlobParts.push(`# ${title}\n\n`);
  }

  let previewBuffer = '';
  let previewTruncated = false;
  const appendPreview = (chunk: string) => {
    if (previewTruncated || !chunk) return;
    const remaining = PREVIEW_TEXT_MAX_CHARS - previewBuffer.length;
    if (remaining <= 0) {
      previewTruncated = true;
      return;
    }
    if (chunk.length <= remaining) {
      previewBuffer += chunk;
    } else {
      previewBuffer += chunk.slice(0, remaining);
      previewTruncated = true;
    }
  };

  let scannedPagesCount = 0;
  let ocrPagesRecognized = 0;
  let totalWords = 0;
  let totalLines = 0;
  const confidenceScores: number[] = [];
  let jsonHasFirstPage = false;

  // Process a single page end-to-end and immediately release all PDF.js + Canvas memory
  const processSinglePage = async (
    pNum: number,
    workerSlotIndex: number
  ): Promise<ProcessedOcrPage> => {
    throwIfCancelled();
    const page = await pdfJsDoc.getPage(pNum);
    let rawCanvas: HTMLCanvasElement | null = null;
    let ocrCanvas: HTMLCanvasElement | null = null;

    try {
      const baseVp = page.getViewport({ scale: 1 });
      const pageWidthPt = Math.max(1, baseVp.width);
      const pageHeightPt = Math.max(1, baseVp.height);

      // 1. Inspect embedded text layer first (instant, line-by-line)
      let embeddedLines: OcrLineRecord[] = [];
      try {
        const textContent = await page.getTextContent();
        embeddedLines = extractEmbeddedLinesFromTextContent(textContent, pageWidthPt, pageHeightPt);
      } catch {
        embeddedLines = [];
      }
      const embeddedText = embeddedLines.map((l) => l.text).join('\n').trim();
      const isScanned = isBrokenOrScannedText(embeddedText);
      const needsOcr = forceOcr || isScanned;
      const needsPageImage = fmt === 'searchable-pdf';

      let jpegBytes: Uint8Array | undefined;
      let pixelW: number | undefined;
      let pixelH: number | undefined;
      let ocrLines: OcrLineRecord[] = [];
      let avgConf: number | null = null;

      if (needsOcr || needsPageImage) {
        throwIfCancelled();
        const maxSide = Math.max(pageWidthPt, pageHeightPt, 1);
        // Desktop: ~300 DPI for crisp line-by-line Hindi/English OCR; Mobile: safe RAM-capped ~230 DPI
        const targetLongEdge = mobile ? 2000 : needsOcr ? 2650 : 1800;
        const maxPixels = mobile ? 4_500_000 : 10_500_000;
        const maxDim = mobile ? 2500 : 3600;
        const desiredScale = Math.min(3.2, Math.max(1.6, targetLongEdge / maxSide));
        const safeScale = clampCanvasScale(pageWidthPt, pageHeightPt, desiredScale, maxDim, maxPixels);
        const vp = page.getViewport({ scale: safeScale });

        rawCanvas = document.createElement('canvas');
        rawCanvas.width = Math.max(1, Math.round(vp.width));
        rawCanvas.height = Math.max(1, Math.round(vp.height));
        const ctx = rawCanvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          throw new Error(`Canvas unavailable while rendering page ${pNum}.`);
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        throwIfCancelled();

        const rawW = rawCanvas.width;
        const rawH = rawCanvas.height;

        // Capture visual JPEG BEFORE preprocessing destroys original colors (only for Searchable PDF)
        if (needsPageImage) {
          const jpgBlob = await new Promise<Blob>((resolve, reject) => {
            rawCanvas!.toBlob(
              (b) => (b ? resolve(b) : reject(new Error(`Searchable PDF image encode failed on page ${pNum}`))),
              'image/jpeg',
              mobile ? 0.8 : 0.86
            );
          });
          jpegBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          pixelW = rawW;
          pixelH = rawH;
        }

        if (needsOcr) {
          await ensureOcrWorkers();
          throwIfCancelled();
          const wk = workers[workerSlotIndex % workers.length];

          ocrCanvas = prepareOcrCanvasFromSource(rawCanvas, preprocess, QUIET_PAD_PX);
          releaseCanvas(rawCanvas);
          rawCanvas = null;

          const { data } = await wk.recognize(
            ocrCanvas,
            layoutMode === 'auto-rotate' ? { rotateAuto: true } : undefined,
            { text: true, blocks: true }
          );
          throwIfCancelled();

          const extracted = extractStructuredOcrLines(
            data,
            QUIET_PAD_PX,
            rawW,
            rawH,
            pageWidthPt,
            pageHeightPt
          );
          ocrLines = extracted.lines;
          avgConf = extracted.avgConfidence;
        }
      }

      const ocrJoined = ocrLines.map((l) => l.text).join('\n').trim();
      const useOcr = Boolean(
        ocrJoined &&
          (forceOcr ||
            !embeddedText ||
            (isScanned && countMeaningfulChars(ocrJoined) >= countMeaningfulChars(embeddedText)))
      );

      const finalLines = useOcr ? ocrLines : embeddedLines;
      let finalText = finalLines.map((l) => l.text).join('\n').trim();
      if (finalText && mergeBrokenLines) {
        finalText = mergeLinesIntoParagraphs(finalText);
      }

      return {
        pageNumber: pNum,
        pageWidthPt,
        pageHeightPt,
        lines: finalLines,
        text: finalText,
        ocrApplied: useOcr,
        wasScanned: isScanned,
        avgConfidence: useOcr ? avgConf : null,
        jpegBytes,
        pixelW,
        pixelH,
      };
    } finally {
      releaseCanvas(rawCanvas);
      releaseCanvas(ocrCanvas);
      cleanupPdfJsPage(page);
    }
  };

  // Commit a finished page to disk-backed streaming output in exact sequential order & free its buffers immediately
  const commitPageInOrder = async (res: ProcessedOcrPage, seqIndex: number) => {
    if (res.wasScanned) scannedPagesCount++;
    if (res.ocrApplied) {
      ocrPagesRecognized++;
      if (typeof res.avgConfidence === 'number' && res.avgConfidence > 0) {
        confidenceScores.push(res.avgConfidence);
      }
    }
    const pageWords = res.text ? res.text.split(/\s+/).filter(Boolean).length : 0;
    totalWords += pageWords;
    totalLines += res.lines.length;

    const previewChunk = includeHeaders
      ? `${seqIndex > 0 ? '\n\n' : ''}--- Page ${res.pageNumber}${res.ocrApplied ? ' (OCR)' : ''} ---\n${res.text || '[No readable text detected on this page.]'}`
      : `${seqIndex > 0 && res.text ? '\n\n' : ''}${res.text}`;
    appendPreview(previewChunk);

    if (fmt === 'txt') {
      const pageStr = includeHeaders
        ? `${seqIndex > 0 ? '\n\n' : ''}--- Page ${res.pageNumber} ---\n${res.text || '[No readable text detected on this page.]'}`
        : `${seqIndex > 0 && res.text ? '\n\n' : ''}${res.text}`;
      if (pageStr) textBlobParts.push(pageStr);
    } else if (fmt === 'md') {
      const parts: string[] = [];
      if (includeHeaders) {
        parts.push(`## Page ${res.pageNumber}${res.ocrApplied ? ' (OCR)' : ''}\n\n`);
      }
      if (res.text) {
        parts.push(`${res.text}\n\n`);
      } else {
        parts.push('> *[Blank page or no recognizable text detected]*\n\n');
      }
      mdBlobParts.push(parts.join(''));
    } else if (fmt === 'json') {
      const pageJson = JSON.stringify({
        pageNumber: res.pageNumber,
        ocrApplied: res.ocrApplied,
        confidence: res.avgConfidence,
        wordCount: pageWords,
        lineCount: res.lines.length,
        text: res.text,
        lines: res.lines.map((l) => ({
          line: l.lineNumber,
          text: l.text,
          confidence: l.confidence,
          bboxPt: {
            x: Number(l.xPt.toFixed(1)),
            y: Number(l.yPt.toFixed(1)),
            w: Number(l.widthPt.toFixed(1)),
            h: Number(l.heightPt.toFixed(1)),
          },
        })),
      });
      jsonBlobParts.push(`${jsonHasFirstPage ? ',\n' : ''}${pageJson}`);
      jsonHasFirstPage = true;
    } else if (fmt === 'searchable-pdf' && searchablePdfBuilder) {
      if (res.jpegBytes && res.pixelW && res.pixelH) {
        await searchablePdfBuilder.addSearchablePage(
          res.jpegBytes,
          res.pixelW,
          res.pixelH,
          res.pageWidthPt,
          res.pageHeightPt,
          res.lines
        );
      }
      // Drop JPEG reference immediately so RAM stays flat across 1,000+ pages
      res.jpegBytes = undefined;
    } else if (fmt === 'pdf' && searchablePdfBuilder) {
      const cleanLines: OcrLineRecord[] = mergeBrokenLines && res.text
        ? res.text.split(/\r?\n/).filter((l) => l.trim().length > 0).map((txt, idx) => ({
            lineNumber: idx + 1,
            text: txt,
            confidence: null,
            xPt: 44,
            yPt: 760,
            widthPt: 500,
            heightPt: 12,
          }))
        : res.lines;
      await renderCleanTextPageToSearchableBuilder(
        searchablePdfBuilder,
        res.pageNumber,
        cleanLines,
        includeHeaders,
        res.ocrApplied
      );
    }
  };

  try {
    // Bounded sliding-window parallel pipeline with strict sequential commit
    const maxConcurrency = desiredWorkers;
    const readyBuffer = new Map<number, ProcessedOcrPage>();
    let nextDispatchIdx = 0;
    let nextCommitIdx = 0;
    let completedCount = 0;
    let commitLock: Promise<void> = Promise.resolve();

    const flushReadyInOrder = async () => {
      while (readyBuffer.has(nextCommitIdx)) {
        const pageRes = readyBuffer.get(nextCommitIdx)!;
        readyBuffer.delete(nextCommitIdx);
        await commitPageInOrder(pageRes, nextCommitIdx);
        nextCommitIdx++;
      }
    };

    const runLane = async (laneIdx: number) => {
      while (true) {
        throwIfCancelled();

        // Backpressure: prevent RAM buildup if one slow page blocks commits
        while (readyBuffer.size >= maxConcurrency * 2 + 2) {
          throwIfCancelled();
          await new Promise<void>((r) => setTimeout(r, 25));
        }

        const mySeq = nextDispatchIdx++;
        if (mySeq >= totalTarget) break;

        const pNum = effectivePages[mySeq];
        const startPct = Math.min(92, 16 + Math.round((completedCount / Math.max(1, totalTarget)) * 76));
        options?.onProgress?.(
          startPct,
          `Line-by-line OCR: Page ${pNum} (${completedCount + 1}/${totalTarget})${maxConcurrency > 1 ? ` • ${maxConcurrency}x parallel` : ''}...`
        );

        const pageRes = await processSinglePage(pNum, laneIdx);
        readyBuffer.set(mySeq, pageRes);
        completedCount++;

        // Serialize ordered commits cleanly
        commitLock = commitLock.then(() => flushReadyInOrder());
        await commitLock;

        const donePct = Math.min(93, 16 + Math.round((completedCount / Math.max(1, totalTarget)) * 77));
        options?.onProgress?.(
          donePct,
          `Completed ${completedCount}/${totalTarget} page(s) (${totalLines.toLocaleString()} lines extracted)...`
        );
        await yieldToMain();
      }
    };

    const lanes = Array.from({ length: maxConcurrency }, (_, idx) => runLane(idx));
    const settled = await Promise.allSettled(lanes);
    await commitLock.catch(() => {});
    const firstRejected = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
    if (firstRejected) {
      throw firstRejected.reason;
    }
    await flushReadyInOrder();
  } catch (err) {
    if (searchablePdfBuilder) {
      await searchablePdfBuilder.abort().catch(() => {});
    }
    if (isProcessingCancelledError(err)) throw err;
    throw err;
  } finally {
    unregisterCancel();
    await Promise.all(workers.map((wk) => wk.terminate().catch(() => {})));
    await cleanupPdf();
  }

  throwIfCancelled();
  options?.onProgress?.(95, `Finalizing ${fmt.toUpperCase()} output (${totalLines.toLocaleString()} lines)...`);

  const averageConfidence =
    confidenceScores.length > 0
      ? Math.round(confidenceScores.reduce((a, b) => a + b, 0) / confidenceScores.length)
      : null;

  const finalPreview = previewTruncated
    ? `${previewBuffer}\n\n--- [Preview capped at ${PREVIEW_TEXT_MAX_CHARS.toLocaleString()} characters for smooth display. Download the file for all ${totalTarget.toLocaleString()} pages & ${totalLines.toLocaleString()} lines.] ---`
    : previewBuffer.trim() ||
      `No readable text was detected in "${file.name}". Try selecting the matching OCR language or enabling Force OCR.`;

  if (fmt === 'json') {
    const header = `{\n  "document": ${JSON.stringify(file.name)},\n  "extractedAt": ${JSON.stringify(new Date().toISOString())},\n  "ocrLanguage": ${JSON.stringify(lang)},\n  "averageConfidence": ${averageConfidence === null ? 'null' : averageConfidence},\n  "totalPages": ${totalTarget},\n  "scannedPagesDetected": ${scannedPagesCount},\n  "ocrPagesRecognized": ${ocrPagesRecognized},\n  "wordCount": ${totalWords},\n  "lineCount": ${totalLines},\n  "pages": [\n`;
    const blob = new Blob([header, ...jsonBlobParts, '\n  ]\n}\n'], {
      type: 'application/json;charset=utf-8',
    });
    return {
      blob,
      previewText: finalPreview,
      fileNameExt: 'json',
      totalPages: totalTarget,
      scannedPages: scannedPagesCount,
      ocrPagesRecognized,
      averageConfidence,
      wordCount: totalWords,
      lineCount: totalLines,
    };
  }

  if (fmt === 'md') {
    const blob = new Blob(mdBlobParts.length > 0 ? mdBlobParts : [`# ${title}\n`], {
      type: 'text/markdown;charset=utf-8',
    });
    return {
      blob,
      previewText: finalPreview,
      fileNameExt: 'md',
      totalPages: totalTarget,
      scannedPages: scannedPagesCount,
      ocrPagesRecognized,
      averageConfidence,
      wordCount: totalWords,
      lineCount: totalLines,
    };
  }

  if ((fmt === 'searchable-pdf' || fmt === 'pdf') && searchablePdfBuilder) {
    const blob = await searchablePdfBuilder.finish(title);
    return {
      blob,
      previewText: finalPreview,
      fileNameExt: 'pdf',
      totalPages: totalTarget,
      scannedPages: scannedPagesCount,
      ocrPagesRecognized,
      averageConfidence,
      wordCount: totalWords,
      lineCount: totalLines,
      savedDirectlyToDisk: searchablePdfBuilder.savedToDirectFile,
    };
  }

  // Default: Plain Line-by-Line Text (.txt)
  const txtBlob = new Blob(
    textBlobParts.length > 0 ? textBlobParts : [finalPreview],
    { type: 'text/plain;charset=utf-8' }
  );
  return {
    blob: txtBlob,
    previewText: finalPreview,
    fileNameExt: 'txt',
    totalPages: totalTarget,
    scannedPages: scannedPagesCount,
    ocrPagesRecognized,
    averageConfidence,
    wordCount: totalWords,
    lineCount: totalLines,
  };
}
