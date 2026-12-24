/**
 * Disk-Sliced 1 GB+ Office <-> PDF Streaming Engines
 *
 * 1. PDF to Excel (`pdfToExcelDiskSlicedEngine`):
 *    - Indexes large PDFs (40 MB – 1 GB+) via `getOrIndexDiskDocument` (~5 MB RAM)
 *    - Streams tiny sub-PDF batches (12–24 pages) through PDF.js for exact table/column alignment
 *    - Streams .xlsx (OOXML inline-string sheets), .csv, .tsv, and .json directly to OPFS disk (~25–50 MB peak RAM)
 *
 * 2. PDF to PowerPoint (`pdfToPowerPointDiskSlicedEngine`):
 *    - Indexes large PDFs (35 MB – 1 GB+) via `getOrIndexDiskDocument` + tiny sub-PDF batches
 *    - Renders one reusable canvas at a time and streams valid OOXML .pptx slides & JPEG media
 *      straight to OPFS disk via `OpfsStreamingZipBuilder` (~35–60 MB peak RAM)
 *
 * 3. PowerPoint to PDF (`powerpointToPdfDiskSlicedEngine`):
 *    - Opens large .pptx archives (25 MB – 1 GB+) via `DiskZipReader` (file.slice() only, ~2 MB RAM)
 *    - Parses & renders ONE slide + its embedded images at a time onto ONE reusable canvas
 *    - Streams JPEG pages directly into an OPFS-backed PDF 1.4 file (~40–60 MB peak RAM)
 */

import {
  canvasToBlobAsync,
  clampCanvasScale,
  cleanupPdfJsPage,
  getPdfJs,
  openPdfJsDocumentFromFile,
  parsePageRangeList,
  releaseCanvas,
} from '../shared';
import { isLowMemoryMobileDevice } from './heavyStreamUtils';
import {
  OpfsDiskStreamWriter,
  OpfsStreamingZipBuilder,
  createYieldController,
} from './opfsDiskStreamWriter';
import {
  buildDiskSlicedPdfPart,
  DiskSliceEncryptedPdfError,
  getOrIndexDiskDocument,
  readFileSliceBytes,
} from './diskSlicePdfSplitter';
import { DiskZipReader } from './diskSliceOfficeEngines';
import { isProcessingCancelledError, PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import { registerCancelableTask } from './workerRegistry';

const UTF8_ENC = new TextEncoder();
const UTF8_DEC = new TextDecoder('utf-8', { fatal: false });

// ============================================================================
// Shared XML, Canvas & OPFS PDF 1.4 Streaming Helpers
// ============================================================================

function stripIllegalXmlChars(s: string): string {
  // Remove XML 1.0 illegal control characters (preserve tab, LF, CR)
  return (s || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g, '');
}

function escapeXml(s: string): string {
  return stripIllegalXmlChars(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToExcelLetters(colIdx0: number): string {
  let n = colIdx0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeExcelSheetName(raw: string, fallback: string): string {
  const cleaned = stripIllegalXmlChars(raw || '')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || fallback;
  return base.slice(0, 31);
}

function parseCellValue(raw: string): string | number {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^0\d+/.test(trimmed)) return trimmed; // preserve leading-zero IDs / postal codes
  const normalized = trimmed.replace(/^[$€£₹¥]\s*/, '').replace(/,/g, '');
  if (/^-?\d+(\.\d+)?$/.test(normalized)) {
    const num = Number(normalized);
    if (Number.isFinite(num) && Math.abs(num) < 1e15) return num;
  }
  return trimmed;
}

function escapeCsvCell(val: string | number, sep: string): string {
  const s = String(val ?? '');
  if (s.includes(sep) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return await canvasToBlobAsync(canvas, 'image/jpeg', quality);
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  const paragraphs = (text || '').split(/\r?\n/);
  for (const para of paragraphs) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        if (line) out.push(line);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of Array.from(word)) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              out.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          line = chunk;
        } else {
          line = word;
        }
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/** Local OPFS-backed PDF 1.4 JPEG-page streaming builder (~12 MB flat RAM for 1 GB+ PDFs) */
class StreamingOpfsPdf14Writer {
  private writer: OpfsDiskStreamWriter;
  private offsets: number[] = [0];
  private nextObjId = 3; // 1 = Catalog, 2 = Pages
  private pageIds: number[] = [];
  private started = false;

  constructor(expectedBytes = 0) {
    this.writer = new OpfsDiskStreamWriter({
      expectedBytes,
      allowZeroCopyFallback: true,
    });
  }

  private async ensureHeader(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.writer.writeBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
    );
  }

  async addJpegPage(jpgBlob: Blob, imgW: number, imgH: number, pagePtW: number, pagePtH: number): Promise<void> {
    await this.ensureHeader();
    const imgId = this.nextObjId++;
    const contentId = this.nextObjId++;
    const pageId = this.nextObjId++;

    this.offsets[imgId] = this.writer.byteCursor;
    await this.writer.writeAscii(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBlob.size} >>\nstream\n`
    );
    await this.writer.writeBlob(jpgBlob);
    await this.writer.writeAscii('\nendstream\nendobj\n');

    const streamOps = `q ${pagePtW.toFixed(2)} 0 0 ${pagePtH.toFixed(2)} 0 0 cm /Im0 Do Q\n`;
    const opsBytes = UTF8_ENC.encode(streamOps);
    this.offsets[contentId] = this.writer.byteCursor;
    await this.writer.writeAscii(`${contentId} 0 obj\n<< /Length ${opsBytes.byteLength} >>\nstream\n`);
    await this.writer.writeBytes(opsBytes);
    await this.writer.writeAscii('\nendstream\nendobj\n');

    this.offsets[pageId] = this.writer.byteCursor;
    await this.writer.writeAscii(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pagePtW.toFixed(2)} ${pagePtH.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    this.pageIds.push(pageId);
  }

  async finish(): Promise<Blob> {
    await this.ensureHeader();
    this.offsets[1] = this.writer.byteCursor;
    await this.writer.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    this.offsets[2] = this.writer.byteCursor;
    await this.writer.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${this.pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pageIds.length} >>\nendobj\n`
    );

    const xrefStart = this.writer.byteCursor;
    await this.writer.writeAscii(`xref\n0 ${this.nextObjId}\n0000000000 65535 f \n`);
    let block = '';
    for (let i = 1; i < this.nextObjId; i++) {
      block += `${String(Math.floor(this.offsets[i] || 0)).padStart(10, '0')} 00000 n \n`;
      if (block.length >= 65536) {
        await this.writer.writeAscii(block);
        block = '';
      }
    }
    if (block) await this.writer.writeAscii(block);

    await this.writer.writeAscii(
      `trailer\n<< /Size ${this.nextObjId} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
    );
    return this.writer.finish('application/pdf');
  }

  async abort(): Promise<void> {
    await this.writer.abort();
  }
}

// ============================================================================
// Shared PDF.js Page Text-Row Extractor (Used by PDF -> Excel & PDF -> PPTX)
// ============================================================================

interface ExtractedCellItem {
  x: number;
  w: number;
  text: string;
}

interface ExtractedTextRow {
  y: number;
  cells: ExtractedCellItem[];
  text: string;
  fontSize: number;
  isHeading: boolean;
}

async function extractStructuredRowsFromPdfJsPage(page: any): Promise<{
  rows: ExtractedTextRow[];
  lines: string[];
  text: string;
}> {
  const content = await page.getTextContent();
  const styles = (content as { styles?: Record<string, { fontFamily?: string }> }).styles || {};
  const items = content.items as Array<{
    str?: string;
    transform?: number[];
    width?: number;
    height?: number;
    fontName?: string;
  }>;

  type RawItem = { x: number; y: number; w: number; fontSize: number; isBold: boolean; str: string };
  const lineMap = new Map<number, RawItem[]>();

  for (const item of items) {
    const str = item.str ?? '';
    if (!str.trim()) continue;
    const t = item.transform || [11, 0, 0, 11, 0, 0];
    const x = t[4] ?? 0;
    const y = t[5] ?? 0;
    const fontSize = Math.max(6, Math.round((Math.hypot(t[0], t[1]) || item.height || 11) * 10) / 10);
    const fontStyleName = `${item.fontName || ''} ${styles[item.fontName || '']?.fontFamily || ''}`;
    const isBold = /bold|black|heavy|semibold|demi/i.test(fontStyleName);
    const w = item.width && item.width > 0 ? item.width : str.length * fontSize * 0.5;
    const bucket = Math.round(y / 3.5) * 3.5;

    let arr = lineMap.get(bucket);
    if (!arr) {
      arr = [];
      lineMap.set(bucket, arr);
    }
    arr.push({ x, y, w, fontSize, isBold, str });
  }

  const sortedBuckets = Array.from(lineMap.keys()).sort((a, b) => b - a);
  const allSizes = sortedBuckets
    .flatMap((b) => lineMap.get(b)!.map((it) => it.fontSize))
    .sort((a, b) => a - b);
  const medianFontSize = allSizes.length > 0 ? allSizes[Math.floor(allSizes.length / 2)] : 11;

  const rows: ExtractedTextRow[] = [];
  const lines: string[] = [];

  for (const bucket of sortedBuckets) {
    const rowItems = lineMap.get(bucket)!.sort((a, b) => a.x - b.x);
    const cells: ExtractedCellItem[] = [];

    for (const it of rowItems) {
      const prev = cells[cells.length - 1];
      if (prev) {
        const gap = it.x - (prev.x + prev.w);
        const colGapThreshold = Math.max(11, it.fontSize * 1.15);
        if (gap < colGapThreshold) {
          const needsSpace = gap > it.fontSize * 0.16 && !prev.text.endsWith(' ') && !it.str.startsWith(' ');
          prev.text += (needsSpace ? ' ' : '') + it.str;
          prev.w = Math.max(prev.w, it.x + it.w - prev.x);
        } else {
          cells.push({ x: it.x, w: it.w, text: it.str.trim() });
        }
      } else {
        cells.push({ x: it.x, w: it.w, text: it.str.trim() });
      }
    }

    const cleanedCells = cells
      .map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() }))
      .filter((c) => c.text.length > 0);
    if (cleanedCells.length === 0) continue;

    const avgSize = rowItems.reduce((acc, it) => acc + it.fontSize, 0) / rowItems.length;
    const boldRatio = rowItems.filter((it) => it.isBold).length / rowItems.length;
    const rowText = cleanedCells.map((c) => c.text).join(cleanedCells.length > 1 ? '  ' : ' ');
    const isHeading =
      cleanedCells.length === 1 &&
      rowText.length <= 130 &&
      (avgSize >= medianFontSize * 1.2 || (boldRatio >= 0.6 && avgSize >= medianFontSize * 1.05));

    rows.push({
      y: bucket,
      cells: cleanedCells,
      text: rowText,
      fontSize: avgSize,
      isHeading,
    });
    lines.push(rowText);
  }

  return { rows, lines, text: lines.join('\n') };
}

/**
 * Streams a 40 MB – 1 GB+ PDF in tiny adaptive sub-PDF batches through PDF.js,
 * invoking `onPage` for each selected page while keeping peak RAM under ~35 MB!
 */
async function streamPdfPagesInBatches(
  file: File,
  pageRange: string | undefined,
  batchSize: number,
  onTotalPages: (selectedCount: number, totalDocPages: number) => void,
  onPage: (pdfJsPage: any, originalPageNum: number, doneIdx: number, selectedCount: number) => Promise<void>,
  checkCancelled?: () => void
): Promise<void> {
  checkCancelled?.();
  const pdfjsLib = await getPdfJs();
  const yieldIfNeeded = createYieldController(45);

  let indexedDoc: Awaited<ReturnType<typeof getOrIndexDiskDocument>> | null = null;
  try {
    indexedDoc = await getOrIndexDiskDocument(file);
  } catch (err) {
    if (isProcessingCancelledError(err)) throw err;
    if (err instanceof DiskSliceEncryptedPdfError) {
      indexedDoc = null;
    } else {
      indexedDoc = null;
    }
  }

  checkCancelled?.();
  if (indexedDoc && indexedDoc.pages.length > 0) {
    const totalDocPages = indexedDoc.pages.length;
    const selectedPages = parsePageRangeList(pageRange, totalDocPages);
    const totalSelected = selectedPages.length;
    onTotalPages(totalSelected, totalDocPages);

    // Adapt batch size so each sliced sub-PDF stays roughly <= 18–28 MB
    const avgBytesPerPage = file.size / Math.max(1, totalDocPages);
    const maxPagesByBytes = Math.max(1, Math.floor((22 * 1024 * 1024) / Math.max(1, avgBytesPerPage)));
    const safeBatchSize = Math.max(1, Math.min(batchSize, maxPagesByBytes));

    let doneIdx = 0;
    for (let start = 0; start < totalSelected; start += safeBatchSize) {
      checkCancelled?.();
      const sliceNums = selectedPages.slice(start, Math.min(totalSelected, start + safeBatchSize));
      let batchBlob: Blob | null = null;
      let batchUrl = '';
      let batchPdf: any = null;
      let localProcessed = 0;
      try {
        batchBlob = await buildDiskSlicedPdfPart(indexedDoc, sliceNums);
        checkCancelled?.();
        const ab = await batchBlob.arrayBuffer();
        batchBlob = null;
        const task = pdfjsLib.getDocument({
          data: new Uint8Array(ab),
          disableAutoFetch: true,
          disableStream: true,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
        });
        batchPdf = await task.promise;

        for (let localIdx = 0; localIdx < sliceNums.length; localIdx++) {
          checkCancelled?.();
          const origPageNum = sliceNums[localIdx];
          const page = await batchPdf.getPage(localIdx + 1);
          try {
            await onPage(page, origPageNum, doneIdx, totalSelected);
          } finally {
            cleanupPdfJsPage(page);
          }
          localProcessed = localIdx + 1;
          doneIdx++;
          await yieldIfNeeded();
        }
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
        // Fallback for remaining pages in this batch via FileSliceRangeTransport if sub-PDF fails on unusual PDF objects
        if (localProcessed < sliceNums.length) {
          const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
          try {
            for (let localIdx = localProcessed; localIdx < sliceNums.length; localIdx++) {
              checkCancelled?.();
              const origPageNum = sliceNums[localIdx];
              const page = await opened.pdf.getPage(origPageNum);
              try {
                await onPage(page, origPageNum, doneIdx, totalSelected);
              } finally {
                cleanupPdfJsPage(page);
              }
              doneIdx++;
              await yieldIfNeeded();
            }
          } finally {
            await opened.cleanup();
          }
        }
      } finally {
        if (batchPdf) {
          try {
            await batchPdf.cleanup();
            await batchPdf.destroy();
          } catch {
            // ignore
          }
        }
        if (batchUrl) URL.revokeObjectURL(batchUrl);
      }
    }
    return;
  }

  // Encrypted or fallback path: 64 KB range-transport streaming (zero full-file ArrayBuffer copy)
  const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
  try {
    const selectedPages = parsePageRangeList(pageRange, opened.pdf.numPages);
    const totalSelected = selectedPages.length;
    onTotalPages(totalSelected, opened.pdf.numPages);

    for (let idx = 0; idx < totalSelected; idx++) {
      checkCancelled?.();
      const origPageNum = selectedPages[idx];
      const page = await opened.pdf.getPage(origPageNum);
      try {
        await onPage(page, origPageNum, idx, totalSelected);
      } finally {
        cleanupPdfJsPage(page);
      }
      await yieldIfNeeded();
    }
  } finally {
    await opened.cleanup();
  }
}

// ============================================================================
// 1. PDF -> EXCEL / CSV / TSV / JSON Disk-Sliced 1 GB+ Streaming Engine
// ============================================================================

export interface DiskSlicedPdfToExcelOptions {
  delimiterMode?: 'auto' | 'comma' | 'tab' | 'spaces';
  includeStats?: boolean;
  sheetName?: string;
  outputFormat?: 'xlsx' | 'csv' | 'tsv' | 'json';
  sheetMode?: 'single' | 'per-page';
  pageRange?: string;
  language?: string;
  ocrMode?: 'auto' | 'text-only' | 'force-ocr';
  parseNumbers?: boolean;
  skipBlankRows?: boolean;
  includePageDividers?: boolean;
  onProgress?: (pct: number, msg: string) => void;
}

function buildPageExcelRows(
  rows: ExtractedTextRow[],
  delimiterMode: 'auto' | 'comma' | 'tab' | 'spaces',
  parseNumbers: boolean,
  skipBlankRows: boolean
): (string | number)[][] {
  const formatCell = (raw: string): string | number => {
    const trimmed = raw.trim();
    if (!parseNumbers) return trimmed;
    return parseCellValue(trimmed);
  };

  if (delimiterMode === 'auto' && rows.length > 0) {
    const multiCount = rows.filter((r) => r.cells.length >= 2).length;
    if (multiCount >= Math.max(1, Math.floor(rows.length * 0.25))) {
      // Cluster X-coordinates into aligned columns
      const allXs = rows.flatMap((r) => r.cells.map((c) => c.x)).sort((a, b) => a - b);
      const colAnchors: number[] = [];
      const tolerance = 24;
      for (const x of allXs) {
        if (colAnchors.length === 0 || x - colAnchors[colAnchors.length - 1] > tolerance) {
          colAnchors.push(x);
        } else {
          colAnchors[colAnchors.length - 1] = colAnchors[colAnchors.length - 1] * 0.7 + x * 0.3;
        }
      }

      if (colAnchors.length >= 2 && colAnchors.length <= 36) {
        const grid: (string | number)[][] = [];
        for (const r of rows) {
          const outRow: (string | number)[] = new Array(colAnchors.length).fill('');
          for (const c of r.cells) {
            let bestIdx = 0;
            let bestDist = Infinity;
            for (let k = 0; k < colAnchors.length; k++) {
              const d = Math.abs(c.x - colAnchors[k]);
              if (d < bestDist) {
                bestDist = d;
                bestIdx = k;
              }
            }
            const formatted = formatCell(c.text);
            outRow[bestIdx] = outRow[bestIdx] ? `${outRow[bestIdx]} ${formatted}` : formatted;
          }
          if (!skipBlankRows || outRow.some((v) => String(v).trim() !== '')) {
            grid.push(outRow);
          }
        }
        return grid;
      }
    }
  }

  const out: (string | number)[][] = [];
  for (const r of rows) {
    const line = r.text.trim();
    if (!line) {
      if (!skipBlankRows) out.push(['']);
      continue;
    }
    let parts: string[];
    if (delimiterMode === 'comma') {
      parts = line.split(',');
    } else if (delimiterMode === 'tab') {
      parts = line.split('\t');
    } else if (delimiterMode === 'spaces') {
      parts = line.split(/\s{2,}/);
    } else if (r.cells.length >= 2) {
      parts = r.cells.map((c) => c.text);
    } else if (line.includes('\t')) {
      parts = line.split('\t');
    } else if (line.includes('  ')) {
      parts = line.split(/\s{2,}/);
    } else if ((line.match(/,/g) || []).length >= 2) {
      parts = line.split(',');
    } else {
      parts = [line];
    }
    const rowVals = parts.map((p) => formatCell(p));
    if (!skipBlankRows || rowVals.some((v) => String(v).trim() !== '')) {
      out.push(rowVals);
    }
  }
  return out;
}

function buildXlsxRowXml(rowNum1: number, cells: (string | number)[], styleIdx = 0): string {
  let xml = `<row r="${rowNum1}">`;
  const styleAttr = styleIdx > 0 ? ` s="${styleIdx}"` : '';
  for (let cIdx = 0; cIdx < cells.length; cIdx++) {
    const val = cells[cIdx];
    if (val === '' || val === null || val === undefined) continue;
    const ref = `${colIndexToExcelLetters(cIdx)}${rowNum1}`;
    if (typeof val === 'number' && Number.isFinite(val)) {
      xml += `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
    } else {
      const str = String(val);
      const safe = escapeXml(str);
      const preserve = /^\s|\s$/.test(str) ? ' xml:space="preserve"' : '';
      xml += `<c r="${ref}"${styleAttr} t="inlineStr"><is><t${preserve}>${safe}</t></is></c>`;
    }
  }
  xml += '</row>\n';
  return xml;
}

const XLSX_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF072A66"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF5FF"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

export async function pdfToExcelDiskSlicedEngine(
  file: File,
  options?: DiskSlicedPdfToExcelOptions
): Promise<{ blob: Blob; previewRows: (string | number)[][]; sheetCount: number }> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  const delimiterMode = options?.delimiterMode || 'auto';
  const outputFormat = options?.outputFormat || 'xlsx';
  const sheetMode = outputFormat === 'xlsx' ? options?.sheetMode || 'single' : 'single';
  const parseNumbers = options?.parseNumbers !== false;
  const skipBlankRows = options?.skipBlankRows !== false;
  const includePageDividers = options?.includePageDividers !== false;
  const includeStats = Boolean(options?.includeStats);
  const baseSheetName = sanitizeExcelSheetName(options?.sheetName || 'Extracted Data', 'Extracted Data');

  options?.onProgress?.(4, `Indexing ${(file.size / (1024 * 1024)).toFixed(0)} MB PDF for streaming table extraction...`);

  const previewRows: (string | number)[][] = [];
  let totalRowsWritten = 0;
  let totalPagesProcessed = 0;
  let totalColsMax = 1;
  let totalNonEmptyCells = 0;

  try {
  // CSV / TSV / JSON direct OPFS streaming path
  if (outputFormat === 'csv' || outputFormat === 'tsv' || outputFormat === 'json') {
    const sep = outputFormat === 'tsv' ? '\t' : ',';
    const mime =
      outputFormat === 'json'
        ? 'application/json;charset=utf-8'
        : outputFormat === 'tsv'
        ? 'text/tab-separated-values;charset=utf-8'
        : 'text/csv;charset=utf-8';
    const writer = new OpfsDiskStreamWriter({
      expectedBytes: Math.min(512 * 1024 * 1024, Math.max(4 * 1024 * 1024, Math.round(file.size * 0.15))),
      allowZeroCopyFallback: true,
    });

    try {
      if (outputFormat === 'json') {
        await writer.writeBytes(UTF8_ENC.encode('[\n'));
      } else {
        // UTF-8 BOM so Excel opens UTF-8 CSV/TSV cleanly with Hindi/Unicode support
        await writer.writeBytes(new Uint8Array([0xef, 0xbb, 0xbf]));
      }

      let jsonFirst = true;
      let jsonHeaders: string[] | null = null;
      let jsonSingleHeaderRow: (string | number)[] | null = null;
      let textBuf = '';
      const flushBuf = async (force = false) => {
        if (textBuf.length >= 262144 || (force && textBuf.length > 0)) {
          await writer.writeBytes(UTF8_ENC.encode(textBuf));
          textBuf = '';
        }
      };

      const batchSize = isLowMemoryMobileDevice() ? 10 : 20;
      await streamPdfPagesInBatches(
        file,
        options?.pageRange,
        batchSize,
        (selectedCount) => {
          options?.onProgress?.(8, `Streaming ${selectedCount} PDF pages to ${outputFormat.toUpperCase()}...`);
        },
        async (pdfPage, origPageNum, doneIdx, selectedCount) => {
          checkCancelled();
          const extracted = await extractStructuredRowsFromPdfJsPage(pdfPage);
          const grid = buildPageExcelRows(extracted.rows, delimiterMode, parseNumbers, skipBlankRows);
          totalPagesProcessed++;

          if (includePageDividers && selectedCount > 1 && outputFormat !== 'json') {
            const divider = [`--- Page ${origPageNum} ---`];
            if (previewRows.length < 120) previewRows.push(divider);
            textBuf += `${escapeCsvCell(divider[0], sep)}\n`;
            totalRowsWritten++;
          }

          for (const row of grid) {
            totalRowsWritten++;
            if (row.length > totalColsMax) totalColsMax = row.length;
            for (const c of row) {
              if (String(c ?? '').trim()) totalNonEmptyCells++;
            }
            const joinedLine = row.map((v) => String(v ?? '')).join(' ').trim();
            const rowWords = joinedLine ? joinedLine.split(/\s+/).filter(Boolean).length : 0;
            const outRow = includeStats && outputFormat !== 'json'
              ? [origPageNum, ...row, rowWords, joinedLine.length]
              : row;
            if (previewRows.length < 120) previewRows.push(outRow);

            if (outputFormat === 'json') {
              if (!jsonHeaders) {
                jsonHeaders = row.map((v, i) => String(v || '').trim() || `Column_${i + 1}`);
                jsonSingleHeaderRow = row;
              } else {
                const obj: Record<string, string | number> = {};
                if (includeStats) obj.Page = origPageNum;
                for (let i = 0; i < Math.max(jsonHeaders.length, row.length); i++) {
                  const key = jsonHeaders[i] || `Column_${i + 1}`;
                  obj[key] = row[i] ?? '';
                }
                if (includeStats) {
                  obj.Words = rowWords;
                  obj.Characters = joinedLine.length;
                }
                textBuf += `${jsonFirst ? '  ' : ',\n  '}${JSON.stringify(obj)}`;
                jsonFirst = false;
              }
            } else {
              textBuf += `${outRow.map((c) => escapeCsvCell(c, sep)).join(sep)}\n`;
            }
            await flushBuf(false);
          }

          const pct = Math.min(94, 10 + Math.round(((doneIdx + 1) / Math.max(1, selectedCount)) * 84));
          options?.onProgress?.(pct, `Streaming table data (${doneIdx + 1}/${selectedCount} pages)...`);
        },
        checkCancelled
      );

      if (outputFormat === 'json') {
        const finalHeaders = jsonHeaders as string[] | null;
        const finalSingleRow = jsonSingleHeaderRow as string[] | null;
        if (jsonFirst && finalSingleRow && finalHeaders) {
          const obj: Record<string, string | number> = {};
          finalHeaders.forEach((k, i) => {
            obj[`Column_${i + 1}`] = finalSingleRow[i] ?? k;
          });
          textBuf += `  ${JSON.stringify(obj)}`;
        }
        textBuf += '\n]\n';
      } else if (includeStats) {
        textBuf += `\n${escapeCsvCell('--- Summary ---', sep)}\n`;
        textBuf += `${escapeCsvCell('Pages Processed', sep)}${sep}${totalPagesProcessed}\n`;
        textBuf += `${escapeCsvCell('Total Rows', sep)}${sep}${totalRowsWritten}\n`;
        textBuf += `${escapeCsvCell('Max Columns', sep)}${sep}${totalColsMax}\n`;
        textBuf += `${escapeCsvCell('Non-Empty Cells', sep)}${sep}${totalNonEmptyCells}\n`;
      }
      await flushBuf(true);
      options?.onProgress?.(98, `Finalizing ${outputFormat.toUpperCase()} file...`);
      const blob = await writer.finish(mime);
      return { blob, previewRows, sheetCount: 1 };
    } catch (err) {
      await writer.abort();
      throw err;
    }
  }

  // XLSX true OPFS Streaming OOXML Builder (supports 1 GB+ PDFs & massive spreadsheets at ~25 MB RAM!)
  const zip = new OpfsStreamingZipBuilder({
    expectedBytes: Math.min(1024 * 1024 * 1024, Math.max(8 * 1024 * 1024, Math.round(file.size * 0.25))),
  });

  const sheetMeta: { id: number; name: string; path: string }[] = [];
  const usedSheetNames = new Set<string>();
  const allocateSheetName = (desired: string): string => {
    let base = sanitizeExcelSheetName(desired, 'Sheet');
    let candidate = base;
    let suffix = 2;
    while (usedSheetNames.has(candidate.toLowerCase())) {
      const tag = `_${suffix++}`;
      candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    }
    usedSheetNames.add(candidate.toLowerCase());
    return candidate;
  };

  let singleSheetWriter: OpfsDiskStreamWriter | null = null;
  try {
    const batchSize = isLowMemoryMobileDevice() ? 10 : 20;

    if (sheetMode === 'single') {
      singleSheetWriter = new OpfsDiskStreamWriter({
        expectedBytes: Math.max(4 * 1024 * 1024, Math.round(file.size * 0.2)),
        trackCrc32: true,
        allowZeroCopyFallback: true,
      });

      await singleSheetWriter.writeAscii(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>\n'
      );

      let rowNum = 0;
      let xmlBuf = '';
      const flushXml = async (force = false) => {
        if (xmlBuf.length >= 262144 || (force && xmlBuf.length > 0)) {
          await singleSheetWriter!.writeBytes(UTF8_ENC.encode(xmlBuf));
          xmlBuf = '';
        }
      };

      await streamPdfPagesInBatches(
        file,
        options?.pageRange,
        batchSize,
        (selectedCount) => {
          options?.onProgress?.(8, `Streaming ${selectedCount} PDF pages into Excel workbook...`);
        },
        async (pdfPage, origPageNum, doneIdx, selectedCount) => {
          const extracted = await extractStructuredRowsFromPdfJsPage(pdfPage);
          const grid = buildPageExcelRows(extracted.rows, delimiterMode, parseNumbers, skipBlankRows);
          totalPagesProcessed++;

          if (includePageDividers && selectedCount > 1) {
            rowNum++;
            totalRowsWritten++;
            const divRow = [`Page ${origPageNum}`];
            if (previewRows.length < 120) previewRows.push(divRow);
            xmlBuf += buildXlsxRowXml(rowNum, divRow, 1);
          }

          for (const row of grid) {
            rowNum++;
            totalRowsWritten++;
            if (row.length > totalColsMax) totalColsMax = row.length;
            for (const c of row) {
              if (String(c ?? '').trim()) totalNonEmptyCells++;
            }
            if (previewRows.length < 120) previewRows.push(row);
            xmlBuf += buildXlsxRowXml(rowNum, row, rowNum === 1 ? 1 : 0);
            await flushXml(false);
          }

          const pct = Math.min(86, 10 + Math.round(((doneIdx + 1) / Math.max(1, selectedCount)) * 76));
          options?.onProgress?.(pct, `Extracting tables (${doneIdx + 1}/${selectedCount} pages)...`);
        },
        checkCancelled
      );

      if (rowNum === 0) {
        xmlBuf += buildXlsxRowXml(1, ['No extractable text rows detected in selected PDF pages.'], 0);
        previewRows.push(['No extractable text rows detected in selected PDF pages.']);
      }

      xmlBuf += '</sheetData></worksheet>';
      await flushXml(true);

      options?.onProgress?.(90, 'Streaming worksheet into Excel (.xlsx) package...');
      const sheetBlob = await singleSheetWriter.finish('application/xml');
      singleSheetWriter = null;

      const sName = allocateSheetName(baseSheetName);
      sheetMeta.push({ id: 1, name: sName, path: 'xl/worksheets/sheet1.xml' });
      await zip.addFile('xl/worksheets/sheet1.xml', sheetBlob);
    } else {
      // Per-page sheets: stream each page's worksheet straight into the OPFS ZIP builder!
      let sheetIdx = 0;
      await streamPdfPagesInBatches(
        file,
        options?.pageRange,
        batchSize,
        (selectedCount) => {
          options?.onProgress?.(8, `Streaming ${selectedCount} PDF pages as individual Excel sheets...`);
        },
        async (pdfPage, origPageNum, doneIdx, selectedCount) => {
          const extracted = await extractStructuredRowsFromPdfJsPage(pdfPage);
          const grid = buildPageExcelRows(extracted.rows, delimiterMode, parseNumbers, skipBlankRows);
          totalPagesProcessed++;
          sheetIdx++;

          let xml =
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>\n';

          let rNum = 0;
          for (const row of grid) {
            rNum++;
            totalRowsWritten++;
            if (row.length > totalColsMax) totalColsMax = row.length;
            for (const c of row) {
              if (String(c ?? '').trim()) totalNonEmptyCells++;
            }
            if (previewRows.length < 120) previewRows.push(row);
            xml += buildXlsxRowXml(rNum, row, rNum === 1 ? 1 : 0);
          }
          if (rNum === 0) {
            xml += buildXlsxRowXml(1, [`Page ${origPageNum} — no text rows detected`], 0);
          }
          xml += '</sheetData></worksheet>';

          const path = `xl/worksheets/sheet${sheetIdx}.xml`;
          const sName = allocateSheetName(`Page ${origPageNum}`);
          sheetMeta.push({ id: sheetIdx, name: sName, path });
          await zip.addFile(path, xml);

          const pct = Math.min(90, 10 + Math.round(((doneIdx + 1) / Math.max(1, selectedCount)) * 80));
          options?.onProgress?.(pct, `Building sheet ${doneIdx + 1}/${selectedCount}...`);
        },
        checkCancelled
      );
    }

    if (includeStats) {
      const statId = sheetMeta.length + 1;
      const statPath = `xl/worksheets/sheet${statId}.xml`;
      const statRows: (string | number)[][] = [
        ['Metric', 'Value'],
        ['Source File', file.name],
        ['Source Size (MB)', Number((file.size / (1024 * 1024)).toFixed(2))],
        ['Pages Processed', totalPagesProcessed],
        ['Total Extracted Rows', totalRowsWritten],
        ['Max Detected Columns', totalColsMax],
        ['Non-Empty Cells', totalNonEmptyCells],
      ];
      let statXml =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>\n';
      statRows.forEach((r, idx) => {
        statXml += buildXlsxRowXml(idx + 1, r, idx === 0 ? 1 : 0);
      });
      statXml += '</sheetData></worksheet>';
      sheetMeta.push({ id: statId, name: allocateSheetName('Summary'), path: statPath });
      await zip.addFile(statPath, statXml);
    }

    // Write valid OOXML workbook metadata files
    const contentTypesOverrides = sheetMeta
      .map(
        (s) =>
          `  <Override PartName="/${s.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('\n');

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${contentTypesOverrides}
</Types>`;

    const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const sheetsXml = sheetMeta
      .map((s) => `    <sheet name="${escapeXml(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`)
      .join('\n');

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
${sheetsXml}
  </sheets>
</workbook>`;

    const wbRelsEntries = sheetMeta
      .map(
        (s) =>
          `  <Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`
      )
      .join('\n');

    const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${wbRelsEntries}
  <Relationship Id="rId${sheetMeta.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    await zip.addFile('[Content_Types].xml', contentTypesXml);
    await zip.addFile('_rels/.rels', rootRelsXml);
    await zip.addFile('xl/workbook.xml', workbookXml);
    await zip.addFile('xl/_rels/workbook.xml.rels', wbRelsXml);
    await zip.addFile('xl/styles.xml', XLSX_STYLES_XML);

    options?.onProgress?.(98, 'Finalizing Excel (.xlsx) archive...');
    const blob = await zip.finish('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return { blob, previewRows, sheetCount: sheetMeta.length };
  } catch (err) {
    if (singleSheetWriter) await singleSheetWriter.abort();
    await zip.abort();
    throw err;
  }
  } finally {
    unregisterCancel();
  }
}

// ============================================================================
// 2. PDF -> POWERPOINT (.pptx) Disk-Sliced 1 GB+ Streaming Engine
// ============================================================================

export interface DiskSlicedPdfToPptOptions {
  theme?: 'navy' | 'light' | 'emerald' | 'crimson';
  ratio?: '16x9' | '4x3';
  title?: string;
  author?: string;
  bulletDensity?: 'compact' | 'detailed';
  conversionMode?: 'hybrid' | 'editable-text' | 'slide-images';
  pageRange?: string;
  includeCoverSlide?: boolean;
  onProgress?: (pct: number, msg: string) => void;
}

const PPT_THEMES = {
  navy: { bg: '07162D', card: '1E293B', accent: '38BDF8', text: 'E2E8F0', title: '38BDF8', subtext: '94A3B8' },
  light: { bg: 'F8FAFC', card: 'FFFFFF', accent: '0284C7', text: '1E293B', title: '0284C7', subtext: '64748B' },
  emerald: { bg: '064E3B', card: '065F46', accent: '34D399', text: 'F0FDF4', title: '34D399', subtext: 'A7F3D0' },
  crimson: { bg: '450A0A', card: '7F1D1D', accent: 'FB7185', text: 'FFF1F2', title: 'FB7185', subtext: 'FECDD3' },
} as const;

function buildPptTextBoxXml(
  id: number,
  name: string,
  x: number,
  y: number,
  cx: number,
  cy: number,
  paragraphs: { text: string; fontSizePt: number; bold?: boolean; colorHex: string; align?: 'l' | 'ctr' | 'r'; bullet?: boolean }[],
  fillHex?: string
): string {
  const fillXml = fillHex ? `<a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill>` : '<a:noFill/>';
  const pXml = paragraphs
    .map((p) => {
      const algn = p.align || 'l';
      const sz = Math.round(p.fontSizePt * 100);
      const bAttr = p.bold ? ' b="1"' : '';
      const prefix = p.bullet ? '• ' : '';
      return `<a:p><a:pPr algn="${algn}" marL="${p.bullet ? 180000 : 0}"/><a:r><a:rPr lang="en-US" sz="${sz}"${bAttr} dirty="0"><a:solidFill><a:srgbClr val="${p.colorHex}"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escapeXml(prefix + p.text)}</a:t></a:r></a:p>`;
    })
    .join('');

  return `<p:sp>
  <p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    ${fillXml}
    <a:ln><a:noFill/></a:ln>
  </p:spPr>
  <p:txBody>
    <a:bodyPr wrap="square" lIns="91440" tIns="54864" rIns="91440" bIns="54864"/>
    <a:lstStyle/>
    ${pXml || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}
  </p:txBody>
</p:sp>`;
}

function buildPptPicXml(id: number, name: string, rId: string, x: number, y: number, cx: number, cy: number): string {
  return `<p:pic>
  <p:nvPicPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
  <p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
  <p:spPr>
    <a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
  </p:spPr>
</p:pic>`;
}

function buildPptSlideXml(bgHex: string, shapesXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapesXml}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

function buildPptSlideRelsXml(imgRelTarget?: string): string {
  const imgRel = imgRelTarget
    ? `\n  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${imgRelTarget}"/>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${imgRel}
</Relationships>`;
}

const PPT_THEME_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="0284C7"/></a:accent1><a:accent2><a:srgbClr val="059669"/></a:accent2>
      <a:accent3><a:srgbClr val="D97706"/></a:accent3><a:accent4><a:srgbClr val="7C3AED"/></a:accent4>
      <a:accent5><a:srgbClr val="E11D48"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6>
      <a:hlink><a:srgbClr val="0284C7"/></a:hlink><a:folHlink><a:srgbClr val="6366F1"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Office">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`;

const PPT_SLIDE_MASTER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;

const PPT_SLIDE_LAYOUT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

export async function pdfToPowerPointDiskSlicedEngine(
  file: File,
  options?: DiskSlicedPdfToPptOptions
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  const theme = PPT_THEMES[options?.theme || 'navy'];
  const is4x3 = options?.ratio === '4x3';
  const slideW = is4x3 ? 9144000 : 12192000; // EMUs (10" or 13.333")
  const slideH = 6858000; // EMUs (7.5")
  const conversionMode = options?.conversionMode || 'hybrid';
  const bulletDensity = options?.bulletDensity || 'detailed';
  const docTitle = stripIllegalXmlChars((options?.title && options.title.trim()) || file.name.replace(/\.[^/.]+$/, '')) || 'Presentation';
  const author = stripIllegalXmlChars((options?.author && options.author.trim()) || 'Document Studio');
  const includeCover = options?.includeCoverSlide !== false && conversionMode !== 'slide-images';
  const mobile = isLowMemoryMobileDevice();

  options?.onProgress?.(4, `Indexing ${(file.size / (1024 * 1024)).toFixed(0)} MB PDF for streaming slide deck...`);

  const zip = new OpfsStreamingZipBuilder({
    expectedBytes: Math.min(1024 * 1024 * 1024, Math.max(12 * 1024 * 1024, Math.round(file.size * 0.75))),
  });

  const canvas = document.createElement('canvas');
  let slideCount = 0;
  let imageCount = 0;

  try {
    const batchSize = mobile ? 5 : 10;

    await streamPdfPagesInBatches(
      file,
      options?.pageRange,
      batchSize,
      (selectedCount) => {
        options?.onProgress?.(8, `Streaming ${selectedCount} PDF pages into PowerPoint slides...`);
      },
      async (pdfPage, origPageNum, doneIdx, selectedCount) => {
        checkCancelled();
        // Add optional Cover Slide before first page
        if (doneIdx === 0 && includeCover) {
          slideCount++;
          const coverShapes =
            `<p:sp><p:nvSpPr><p:cNvPr id="2" name="AccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr><a:xfrm><a:off x="${Math.round(slideW * 0.1)}" y="${Math.round(slideH * 0.28)}"/><a:ext cx="${Math.round(slideW * 0.8)}" cy="65000"/></a:xfrm>` +
            `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${theme.accent}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>` +
            buildPptTextBoxXml(3, 'CoverTitle', slideW * 0.08, slideH * 0.34, slideW * 0.84, slideH * 0.24, [
              { text: docTitle.toUpperCase(), fontSizePt: 30, bold: true, colorHex: theme.title, align: 'ctr' },
            ]) +
            buildPptTextBoxXml(4, 'CoverSub', slideW * 0.1, slideH * 0.58, slideW * 0.8, slideH * 0.12, [
              { text: `Presentation Deck • ${selectedCount} Slide${selectedCount > 1 ? 's' : ''}`, fontSizePt: 15, colorHex: theme.subtext, align: 'ctr' },
            ]);
          await zip.addFile(`ppt/slides/slide${slideCount}.xml`, buildPptSlideXml(theme.bg, coverShapes));
          await zip.addFile(`ppt/slides/_rels/slide${slideCount}.xml.rels`, buildPptSlideRelsXml());
        }

        const needsText = conversionMode !== 'slide-images';
        const extracted = needsText ? await extractStructuredRowsFromPdfJsPage(pdfPage) : { rows: [], lines: [], text: '' };
        const needsImage =
          conversionMode === 'slide-images' ||
          conversionMode === 'hybrid' ||
          extracted.lines.length === 0;

        let imgRelTarget: string | undefined;
        let imgW = 1280;
        let imgH = 720;

        if (needsImage) {
          const baseVp = pdfPage.getViewport({ scale: 1.0 });
          const targetScale =
            conversionMode === 'slide-images'
              ? mobile
                ? 1.1
                : selectedCount > 150
                ? 1.15
                : 1.4
              : mobile
              ? 0.9
              : selectedCount > 150
              ? 0.95
              : 1.15;
          const safeScale = clampCanvasScale(baseVp.width, baseVp.height, targetScale);
          const vp = pdfPage.getViewport({ scale: safeScale });
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          imgW = canvas.width;
          imgH = canvas.height;

          const ctx = canvas.getContext('2d', { alpha: false });
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
            const jpgQuality = selectedCount > 180 ? 0.74 : 0.82;
            const jpgBlob = await canvasToJpegBlob(canvas, jpgQuality);
            imageCount++;
            const mediaName = `image${imageCount}.jpg`;
            await zip.addFile(`ppt/media/${mediaName}`, jpgBlob);
            imgRelTarget = `../media/${mediaName}`;
          }
          // Shrink canvas immediately between pages to keep GPU backing store tiny
          canvas.width = 1;
          canvas.height = 1;
        }

        slideCount++;
        let shapesXml = '';

        if (conversionMode === 'slide-images' || (!extracted.lines.length && imgRelTarget)) {
          // Full-bleed crisp aspect-fitted page image
          const pad = 160000;
          const boxW = slideW - pad * 2;
          const boxH = slideH - pad * 2;
          const imgRatio = imgW / Math.max(1, imgH);
          const boxRatio = boxW / boxH;
          let drawW = boxW;
          let drawH = boxH;
          if (imgRatio > boxRatio) {
            drawH = boxW / imgRatio;
          } else {
            drawW = boxH * imgRatio;
          }
          const offX = (slideW - drawW) / 2;
          const offY = (slideH - drawH) / 2;
          if (imgRelTarget) {
            shapesXml += buildPptPicXml(2, `SlideImage_${origPageNum}`, 'rId2', offX, offY, drawW, drawH);
          }
        } else if (conversionMode === 'hybrid' && imgRelTarget) {
          // Hybrid: Header + Left crisp visual snapshot + Right editable bullet card
          const headingLine = extracted.rows.find((r) => r.isHeading)?.text || `Page ${origPageNum}`;
          const maxBullets = bulletDensity === 'compact' ? 7 : 12;
          const bullets = extracted.lines
            .filter((l) => l.trim() && l.trim() !== headingLine.trim())
            .slice(0, maxBullets)
            .map((l) => (l.length > 155 ? `${l.slice(0, 152)}...` : l));

          shapesXml += buildPptTextBoxXml(2, 'Header', 420000, 260000, slideW - 840000, 620000, [
            { text: headingLine.slice(0, 96), fontSizePt: 20, bold: true, colorHex: theme.title },
          ]);

          const leftX = 420000;
          const leftY = 1020000;
          const leftMaxW = Math.round(slideW * 0.44);
          const leftMaxH = slideH - 1440000;
          const imgRatio = imgW / Math.max(1, imgH);
          let picW = leftMaxW;
          let picH = picW / imgRatio;
          if (picH > leftMaxH) {
            picH = leftMaxH;
            picW = picH * imgRatio;
          }
          const picX = leftX + (leftMaxW - picW) / 2;
          const picY = leftY + (leftMaxH - picH) / 2;
          shapesXml += buildPptPicXml(3, `Visual_${origPageNum}`, 'rId2', picX, picY, picW, picH);

          const rightX = leftX + leftMaxW + 320000;
          const rightW = slideW - rightX - 420000;
          const bulletParas =
            bullets.length > 0
              ? bullets.map((b) => ({ text: b, fontSizePt: 13, colorHex: theme.text, bullet: true }))
              : [{ text: `Slide ${origPageNum} visual content`, fontSizePt: 13, colorHex: theme.subtext }];
          shapesXml += buildPptTextBoxXml(4, 'ContentCard', rightX, leftY, rightW, leftMaxH, bulletParas, theme.card);
        } else {
          // Pure Editable Text Slide
          const headingLine = extracted.rows.find((r) => r.isHeading)?.text || `Page ${origPageNum}`;
          const maxBullets = bulletDensity === 'compact' ? 9 : 16;
          const bullets = extracted.lines
            .filter((l) => l.trim() && l.trim() !== headingLine.trim())
            .slice(0, maxBullets)
            .map((l) => (l.length > 180 ? `${l.slice(0, 177)}...` : l));

          shapesXml += buildPptTextBoxXml(2, 'SlideHeading', 500000, 320000, slideW - 1000000, 680000, [
            { text: headingLine.slice(0, 110), fontSizePt: 22, bold: true, colorHex: theme.title },
          ]);
          const bodyParas =
            bullets.length > 0
              ? bullets.map((b) => ({ text: b, fontSizePt: 14, colorHex: theme.text, bullet: true }))
              : [{ text: `Page ${origPageNum}`, fontSizePt: 14, colorHex: theme.subtext }];
          shapesXml += buildPptTextBoxXml(3, 'SlideBody', 500000, 1120000, slideW - 1000000, slideH - 1520000, bodyParas, theme.card);
        }

        await zip.addFile(`ppt/slides/slide${slideCount}.xml`, buildPptSlideXml(theme.bg, shapesXml));
        await zip.addFile(`ppt/slides/_rels/slide${slideCount}.xml.rels`, buildPptSlideRelsXml(imgRelTarget));

        const pct = Math.min(93, 10 + Math.round(((doneIdx + 1) / Math.max(1, selectedCount)) * 83));
        options?.onProgress?.(pct, `Building slide ${doneIdx + 1}/${selectedCount}...`);
      },
      checkCancelled
    );

    if (slideCount === 0) {
      slideCount = 1;
      const emptyShapes = buildPptTextBoxXml(2, 'Empty', 600000, 2600000, slideW - 1200000, 1000000, [
        { text: docTitle, fontSizePt: 26, bold: true, colorHex: theme.title, align: 'ctr' },
      ]);
      await zip.addFile('ppt/slides/slide1.xml', buildPptSlideXml(theme.bg, emptyShapes));
      await zip.addFile('ppt/slides/_rels/slide1.xml.rels', buildPptSlideRelsXml());
    }

    // Write standard OOXML PPTX package files
    const slideOverrides = Array.from({ length: slideCount }, (_, i) =>
      `  <Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    ).join('\n');

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
${slideOverrides}
</Types>`;

    const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

    const sldIdList = Array.from({ length: slideCount }, (_, i) =>
      `    <p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`
    ).join('\n');

    const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>
${sldIdList}
  </p:sldIdLst>
  <p:sldSz cx="${slideW}" cy="${slideH}"${is4x3 ? ' type="screen4x3"' : ' type="screen16x9"'}/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

    const slideRels = Array.from({ length: slideCount }, (_, i) =>
      `  <Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    ).join('\n');

    const presRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
${slideRels}
  <Relationship Id="rId${slideCount + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`;

    const masterRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

    const layoutRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

    const nowIso = new Date().toISOString();
    const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(docTitle)}</dc:title>
  <dc:creator>${escapeXml(author)}</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
</cp:coreProperties>`;

    const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Presentation Engine</Application>
  <Slides>${slideCount}</Slides>
</Properties>`;

    await zip.addFile('[Content_Types].xml', contentTypesXml);
    await zip.addFile('_rels/.rels', rootRelsXml);
    await zip.addFile('docProps/core.xml', coreXml);
    await zip.addFile('docProps/app.xml', appXml);
    await zip.addFile('ppt/presentation.xml', presentationXml);
    await zip.addFile('ppt/_rels/presentation.xml.rels', presRelsXml);
    await zip.addFile('ppt/theme/theme1.xml', PPT_THEME_XML);
    await zip.addFile('ppt/slideMasters/slideMaster1.xml', PPT_SLIDE_MASTER_XML);
    await zip.addFile('ppt/slideMasters/_rels/slideMaster1.xml.rels', masterRelsXml);
    await zip.addFile('ppt/slideLayouts/slideLayout1.xml', PPT_SLIDE_LAYOUT_XML);
    await zip.addFile('ppt/slideLayouts/_rels/slideLayout1.xml.rels', layoutRelsXml);

    options?.onProgress?.(98, 'Finalizing PowerPoint (.pptx) file...');
    return await zip.finish('application/vnd.openxmlformats-officedocument.presentationml.presentation');
  } catch (err) {
    await zip.abort();
    throw err;
  } finally {
    unregisterCancel();
    releaseCanvas(canvas);
  }
}

// ============================================================================
// 3. POWERPOINT (.pptx / .ppt) -> PDF Disk-Sliced 1 GB+ Streaming Engine
// ============================================================================

export interface DiskSlicedPptToPdfOptions {
  theme?: 'light' | 'navy' | 'emerald' | 'crimson';
  layoutMode?: 'preserve-layout' | 'structured-theme';
  onProgress?: (pct: number, msg: string) => void;
}

function findFirstLocal(parent: Element | Document, localName: string): Element | null {
  const nodes = parent.getElementsByTagName('*');
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].localName === localName) return nodes[i];
  }
  return null;
}

function findAllLocal(parent: Element | Document, localName: string): Element[] {
  const nodes = parent.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].localName === localName) out.push(nodes[i]);
  }
  return out;
}

function resolvePptRelativeTarget(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/^\/+/, '');
  if (target.startsWith('/')) return cleanTarget;
  const parts = (baseDir ? baseDir.split('/') : []).filter(Boolean);
  for (const seg of cleanTarget.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function resolvePptColorHex(el: Element | null, themeMap: Record<string, string>): string | null {
  if (!el) return null;
  const srgb = findFirstLocal(el, 'srgbClr');
  if (srgb) {
    const val = srgb.getAttribute('val') || '';
    if (/^[0-9a-fA-F]{6}$/.test(val)) return `#${val}`;
  }
  const scheme = findFirstLocal(el, 'schemeClr');
  if (scheme) {
    const key = scheme.getAttribute('val') || '';
    const mapped = themeMap[key];
    if (mapped) return `#${mapped}`;
  }
  return null;
}

async function decodeImageBlobToDrawable(
  blob: Blob
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void; dispose: () => void } | null> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(blob);
      return {
        width: bmp.width,
        height: bmp.height,
        draw: (ctx, x, y, w, h) => ctx.drawImage(bmp, x, y, w, h),
        dispose: () => {
          try {
            bmp.close();
          } catch {
            // ignore
          }
        },
      };
    }
  } catch {
    // fallback to HTMLImageElement
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        draw: (ctx, x, y, w, h) => ctx.drawImage(img, x, y, w, h),
        dispose: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export async function powerpointToPdfDiskSlicedEngine(
  file: File,
  options?: DiskSlicedPptToPdfOptions
): Promise<Blob> {
  const layoutMode = options?.layoutMode || 'preserve-layout';
  const themeStyle = PPT_THEMES[options?.theme || 'light'];
  const mobile = isLowMemoryMobileDevice();
  const yieldIfNeeded = createYieldController(45);

  options?.onProgress?.(4, `Opening ${(file.size / (1024 * 1024)).toFixed(0)} MB presentation via disk streaming...`);

  // Check if file is a ZIP / PPTX archive (PK\x03\x04) vs legacy binary .ppt
  const sig = await readFileSliceBytes(file, 0, 4);
  const isZipPptx = sig.length >= 2 && sig[0] === 0x50 && sig[1] === 0x4b;

  const pdfBuilder = new StreamingOpfsPdf14Writer(Math.min(1024 * 1024 * 1024, Math.max(8 * 1024 * 1024, Math.round(file.size * 0.7))));
  const canvas = document.createElement('canvas');
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    void pdfBuilder.abort().catch(() => {});
  });

  try {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    if (!isZipPptx) {
      // Legacy giant binary .ppt fallback: stream printable text slices in 2 MB chunks onto slides
      const slideW = mobile ? 1024 : 1360;
      const slideH = Math.round((slideW * 9) / 16);
      canvas.width = slideW;
      canvas.height = slideH;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      const SLICE = 2 * 1024 * 1024;
      const lines: string[] = [];
      for (let off = 0; off < Math.min(file.size, 64 * 1024 * 1024); off += SLICE) {
        const chunk = await readFileSliceBytes(file, off, Math.min(SLICE, file.size - off));
        const decoded = UTF8_DEC.decode(chunk);
        const matches = decoded.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:()\-_/'"%$₹€]{14,180}/g) || [];
        for (const m of matches) {
          const clean = m.replace(/\s+/g, ' ').trim();
          if (clean.length >= 16) lines.push(clean);
          if (lines.length >= 4000) break;
        }
        if (lines.length >= 4000) break;
        await yieldIfNeeded();
      }

      const perSlide = 14;
      const totalSlides = Math.max(1, Math.ceil(lines.length / perSlide));
      for (let s = 0; s < totalSlides; s++) {
        ctx.fillStyle = `#${themeStyle.bg}`;
        ctx.fillRect(0, 0, slideW, slideH);
        ctx.fillStyle = `#${themeStyle.title}`;
        ctx.font = `700 ${Math.round(slideW * 0.028)}px system-ui, sans-serif`;
        ctx.fillText(`${file.name.replace(/\.[^/.]+$/, '')} — Slide ${s + 1}`, 56, 72);

        ctx.fillStyle = `#${themeStyle.text}`;
        ctx.font = `400 ${Math.round(slideW * 0.018)}px system-ui, sans-serif`;
        let y = 132;
        const chunkLines = lines.slice(s * perSlide, (s + 1) * perSlide);
        for (const l of chunkLines) {
          const wrapped = wrapCanvasText(ctx, `• ${l}`, slideW - 112);
          for (const wl of wrapped) {
            if (y > slideH - 56) break;
            ctx.fillText(wl, 56, y);
            y += 32;
          }
        }
        const jpg = await canvasToJpegBlob(canvas, 0.84);
        await pdfBuilder.addJpegPage(jpg, slideW, slideH, 720, 405);
        await yieldIfNeeded();
      }

      options?.onProgress?.(98, 'Finalizing PDF file...');
      return await pdfBuilder.finish();
    }

    // True Disk-Sliced PPTX Engine via DiskZipReader (~2 MB RAM even for 1 GB .pptx!)
    const reader = new DiskZipReader(file);
    await reader.init();

    const lowerMap = new Map<string, string>();
    for (const key of reader.entries.keys()) {
      lowerMap.set(key.toLowerCase(), key);
    }

    const themeMap: Record<string, string> = {
      dk1: '0F172A',
      lt1: 'FFFFFF',
      dk2: '1E293B',
      lt2: 'F8FAFC',
      accent1: '0284C7',
      accent2: '059669',
      accent3: 'D97706',
      accent4: '7C3AED',
      accent5: 'E11D48',
      accent6: '0891B2',
      tx1: '0F172A',
      bg1: 'FFFFFF',
      tx2: '334155',
      bg2: 'F1F5F9',
    };

    const themeXmlKey = lowerMap.get('ppt/theme/theme1.xml');
    if (themeXmlKey) {
      const themeText = await reader.readEntryText(themeXmlKey, 2 * 1024 * 1024);
      if (themeText) {
        try {
          const tDoc = new DOMParser().parseFromString(themeText, 'application/xml');
          const clrScheme = findFirstLocal(tDoc, 'clrScheme');
          if (clrScheme) {
            Array.from(clrScheme.children).forEach((slot) => {
              const srgb = findFirstLocal(slot, 'srgbClr');
              const sys = findFirstLocal(slot, 'sysClr');
              const val = srgb?.getAttribute('val') || sys?.getAttribute('lastClr') || '';
              if (/^[0-9a-fA-F]{6}$/.test(val)) {
                themeMap[slot.localName] = val;
              }
            });
            themeMap.tx1 = themeMap.dk1;
            themeMap.bg1 = themeMap.lt1;
            themeMap.tx2 = themeMap.dk2;
            themeMap.bg2 = themeMap.lt2;
          }
        } catch {
          // keep default theme colors
        }
      }
    }

    // Parse slide deck size & true slide order from ppt/presentation.xml
    let deckWIn = 10.0;
    let deckHIn = 5.625;
    let orderedSlidePaths: string[] = [];

    const presKey = lowerMap.get('ppt/presentation.xml');
    const presRelsKey = lowerMap.get('ppt/_rels/presentation.xml.rels');

    if (presKey) {
      const presText = await reader.readEntryText(presKey, 10 * 1024 * 1024);
      if (presText) {
        const presDoc = new DOMParser().parseFromString(presText, 'application/xml');
        const sldSz = findFirstLocal(presDoc, 'sldSz');
        if (sldSz) {
          const cx = parseInt(sldSz.getAttribute('cx') || '', 10);
          const cy = parseInt(sldSz.getAttribute('cy') || '', 10);
          if (cx > 100000 && cy > 100000) {
            deckWIn = cx / 914400;
            deckHIn = cy / 914400;
          }
        }

        const relTargetById = new Map<string, string>();
        if (presRelsKey) {
          const relsText = await reader.readEntryText(presRelsKey, 10 * 1024 * 1024);
          if (relsText) {
            const relsDoc = new DOMParser().parseFromString(relsText, 'application/xml');
            findAllLocal(relsDoc, 'Relationship').forEach((rel) => {
              const id = rel.getAttribute('Id') || '';
              const target = rel.getAttribute('Target') || '';
              if (id && target) {
                relTargetById.set(id, resolvePptRelativeTarget('ppt', target));
              }
            });
          }
        }

        const sldIds = findAllLocal(presDoc, 'sldId');
        for (const sld of sldIds) {
          const rId =
            sld.getAttribute('r:id') ||
            sld.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
            '';
          const resolved = relTargetById.get(rId);
          if (resolved) {
            const exact = lowerMap.get(resolved.toLowerCase());
            if (exact) orderedSlidePaths.push(exact);
          }
        }
      }
    }

    // Fallback: enumerate ppt/slides/slideN.xml numerically if presentation.xml lacked ordering
    if (orderedSlidePaths.length === 0) {
      orderedSlidePaths = Array.from(reader.entries.keys())
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => {
          const na = parseInt(a.match(/\d+/)?.[0] || '0', 10);
          const nb = parseInt(b.match(/\d+/)?.[0] || '0', 10);
          return na - nb;
        });
    }

    if (orderedSlidePaths.length === 0) {
      throw new Error('No slides found inside PowerPoint archive.');
    }

    const pagePtW = deckWIn * 72;
    const pagePtH = deckHIn * 72;
    const targetCanvasW = mobile ? 1120 : orderedSlidePaths.length > 150 ? 1280 : 1600;
    const canvasW = targetCanvasW;
    const canvasH = Math.max(1, Math.round((canvasW * deckHIn) / Math.max(0.1, deckWIn)));
    const emuToPxX = canvasW / (deckWIn * 914400);
    const emuToPxY = canvasH / (deckHIn * 914400);

    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    const totalSlides = orderedSlidePaths.length;
    options?.onProgress?.(10, `Rendering ${totalSlides} slides directly to PDF...`);

    for (let sIdx = 0; sIdx < totalSlides; sIdx++) {
      const slidePath = orderedSlidePaths[sIdx];
      const slideText = await reader.readEntryText(slidePath, 16 * 1024 * 1024);
      if (!slideText) continue;

      const slideDoc = new DOMParser().parseFromString(slideText, 'application/xml');

      // Load ONLY this single slide's relationships map
      const slideFileName = slidePath.split('/').pop() || '';
      const slideRelsKey = lowerMap.get(`ppt/slides/_rels/${slideFileName}.rels`.toLowerCase());
      const slideRelMap = new Map<string, string>();
      if (slideRelsKey) {
        const sRelsText = await reader.readEntryText(slideRelsKey, 2 * 1024 * 1024);
        if (sRelsText) {
          const sRelsDoc = new DOMParser().parseFromString(sRelsText, 'application/xml');
          findAllLocal(sRelsDoc, 'Relationship').forEach((rel) => {
            const id = rel.getAttribute('Id') || '';
            const target = rel.getAttribute('Target') || '';
            if (id && target) {
              slideRelMap.set(id, resolvePptRelativeTarget('ppt/slides', target));
            }
          });
        }
      }

      // Draw slide background
      let bgHex = layoutMode === 'structured-theme' ? `#${themeStyle.bg}` : `#${themeMap.bg1 || 'FFFFFF'}`;
      if (layoutMode === 'preserve-layout') {
        const bgEl = findFirstLocal(slideDoc, 'bgPr');
        const customBg = resolvePptColorHex(bgEl, themeMap);
        if (customBg) bgHex = customBg;
      }
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, canvasW, canvasH);

      if (layoutMode === 'structured-theme') {
        // Structured editorial themed slide rendering
        ctx.fillStyle = `#${themeStyle.accent}`;
        ctx.fillRect(0, 0, canvasW, Math.round(canvasH * 0.015));

        const allParas: string[] = [];
        findAllLocal(slideDoc, 'p').forEach((pEl) => {
          const txt = findAllLocal(pEl, 't')
            .map((t) => t.textContent || '')
            .join('')
            .replace(/\s+/g, ' ')
            .trim();
          if (txt) allParas.push(txt);
        });

        const heading = allParas[0] || `Slide ${sIdx + 1}`;
        const bodyLines = allParas.slice(1);

        ctx.fillStyle = `#${themeStyle.title}`;
        ctx.font = `700 ${Math.round(canvasW * 0.032)}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(heading.slice(0, 80), 64, 96);

        // Draw first embedded image on right if present
        let hasRightImg = false;
        const firstPic = findFirstLocal(slideDoc, 'pic');
        if (firstPic) {
          const blip = findFirstLocal(firstPic, 'blip');
          const rId =
            blip?.getAttribute('r:embed') ||
            blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ||
            '';
          const mediaPath = slideRelMap.get(rId);
          const exactMedia = mediaPath ? lowerMap.get(mediaPath.toLowerCase()) : undefined;
          if (exactMedia) {
            const imgBlob = await reader.readEntryBlob(exactMedia);
            if (imgBlob) {
              const drawable = await decodeImageBlobToDrawable(imgBlob);
              if (drawable) {
                try {
                  const boxX = Math.round(canvasW * 0.56);
                  const boxY = 136;
                  const boxW = Math.round(canvasW * 0.39);
                  const boxH = canvasH - 196;
                  const ratio = drawable.width / Math.max(1, drawable.height);
                  let dw = boxW;
                  let dh = dw / ratio;
                  if (dh > boxH) {
                    dh = boxH;
                    dw = dh * ratio;
                  }
                  drawable.draw(ctx, boxX + (boxW - dw) / 2, boxY + (boxH - dh) / 2, dw, dh);
                  hasRightImg = true;
                } finally {
                  drawable.dispose();
                }
              }
            }
          }
        }

        const textMaxW = hasRightImg ? Math.round(canvasW * 0.48) : canvasW - 128;
        ctx.fillStyle = `#${themeStyle.text}`;
        const bodyPx = Math.round(canvasW * 0.019);
        ctx.font = `400 ${bodyPx}px system-ui, -apple-system, sans-serif`;
        let cursorY = 156;
        for (const bl of bodyLines) {
          const wrapped = wrapCanvasText(ctx, `• ${bl}`, textMaxW);
          for (const wl of wrapped) {
            if (cursorY > canvasH - 56) break;
            ctx.fillText(wl, 64, cursorY);
            cursorY += Math.round(bodyPx * 1.48);
          }
          cursorY += 8;
          if (cursorY > canvasH - 56) break;
        }
      } else {
        // Preserve-Layout Visual Slide Rendering (positioned shapes, images & tables in exact Z-order!)
        const spTree = findFirstLocal(slideDoc, 'spTree');
        const children = spTree ? Array.from(spTree.children) : [];

        for (const child of children) {
          const tag = child.localName;

          if (tag === 'pic') {
            const xfrm = findFirstLocal(child, 'xfrm');
            const off = xfrm ? findFirstLocal(xfrm, 'off') : null;
            const ext = xfrm ? findFirstLocal(xfrm, 'ext') : null;
            const x = parseInt(off?.getAttribute('x') || '0', 10) * emuToPxX;
            const y = parseInt(off?.getAttribute('y') || '0', 10) * emuToPxY;
            const w = parseInt(ext?.getAttribute('cx') || '0', 10) * emuToPxX;
            const h = parseInt(ext?.getAttribute('cy') || '0', 10) * emuToPxY;
            if (w <= 2 || h <= 2) continue;

            const blip = findFirstLocal(child, 'blip');
            const rId =
              blip?.getAttribute('r:embed') ||
              blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ||
              '';
            const mediaPath = slideRelMap.get(rId);
            const exactMedia = mediaPath ? lowerMap.get(mediaPath.toLowerCase()) : undefined;
            if (exactMedia) {
              const imgBlob = await reader.readEntryBlob(exactMedia);
              if (imgBlob) {
                const drawable = await decodeImageBlobToDrawable(imgBlob);
                if (drawable) {
                  try {
                    drawable.draw(ctx, x, y, w, h);
                  } finally {
                    drawable.dispose();
                  }
                }
              }
            }
          } else if (tag === 'sp') {
            const spPr = findFirstLocal(child, 'spPr');
            const xfrm = spPr ? findFirstLocal(spPr, 'xfrm') : null;
            const off = xfrm ? findFirstLocal(xfrm, 'off') : null;
            const ext = xfrm ? findFirstLocal(xfrm, 'ext') : null;

            const hasBox = Boolean(off && ext);
            const x = hasBox ? parseInt(off!.getAttribute('x') || '0', 10) * emuToPxX : 64;
            const y = hasBox ? parseInt(off!.getAttribute('y') || '0', 10) * emuToPxY : 64;
            const w = hasBox ? parseInt(ext!.getAttribute('cx') || '0', 10) * emuToPxX : canvasW - 128;
            const h = hasBox ? parseInt(ext!.getAttribute('cy') || '0', 10) * emuToPxY : canvasH - 128;

            // Optional shape solid fill
            if (spPr) {
              const solidFill = Array.from(spPr.children).find((c) => c.localName === 'solidFill') || null;
              const fillHex = resolvePptColorHex(solidFill, themeMap);
              if (fillHex && w > 2 && h > 2) {
                ctx.fillStyle = fillHex;
                ctx.fillRect(x, y, w, h);
              }
            }

            // Text body inside shape
            const txBody = findFirstLocal(child, 'txBody');
            if (txBody && w > 12 && h > 10) {
              const paras = findAllLocal(txBody, 'p');
              const padX = Math.max(8, canvasW * 0.008);
              let cursorY = y + Math.max(18, canvasH * 0.025);

              for (const pEl of paras) {
                const runs = findAllLocal(pEl, 'r');
                const pText = runs
                  .map((r) => findFirstLocal(r, 't')?.textContent || '')
                  .join('')
                  .replace(/\s+/g, ' ')
                  .trim();
                if (!pText) {
                  cursorY += 10;
                  continue;
                }

                const firstRPr = runs.length > 0 ? findFirstLocal(runs[0], 'rPr') : null;
                const szHundredths = parseInt(firstRPr?.getAttribute('sz') || '1800', 10);
                const ptSize = Math.max(9, Math.min(64, (Number.isFinite(szHundredths) ? szHundredths : 1800) / 100));
                const pxSize = Math.max(12, Math.round(ptSize * (canvasW / (deckWIn * 72))));
                const isBold = firstRPr?.getAttribute('b') === '1';
                const txtColor = resolvePptColorHex(firstRPr, themeMap) || `#${themeMap.tx1 || '0F172A'}`;

                const pPr = findFirstLocal(pEl, 'pPr');
                const algn = pPr?.getAttribute('algn') || 'l';

                ctx.fillStyle = txtColor;
                ctx.font = `${isBold ? '700' : '400'} ${pxSize}px system-ui, -apple-system, sans-serif`;

                const wrapped = wrapCanvasText(ctx, pText, Math.max(40, w - padX * 2));
                for (const wl of wrapped) {
                  if (cursorY > y + h + pxSize * 0.4) break;
                  let drawX = x + padX;
                  if (algn === 'ctr') {
                    drawX = x + Math.max(padX, (w - ctx.measureText(wl).width) / 2);
                  } else if (algn === 'r') {
                    drawX = x + Math.max(padX, w - padX - ctx.measureText(wl).width);
                  }
                  ctx.fillText(wl, drawX, cursorY);
                  cursorY += Math.round(pxSize * 1.32);
                }
                cursorY += 4;
              }
            }
          } else if (tag === 'graphicFrame') {
            // Render embedded PowerPoint table cleanly
            const tbl = findFirstLocal(child, 'tbl');
            if (tbl) {
              const xfrm = findFirstLocal(child, 'xfrm');
              const off = xfrm ? findFirstLocal(xfrm, 'off') : null;
              const ext = xfrm ? findFirstLocal(xfrm, 'ext') : null;
              const tx = parseInt(off?.getAttribute('x') || '0', 10) * emuToPxX || 64;
              const ty = parseInt(off?.getAttribute('y') || '0', 10) * emuToPxY || 120;
              const tw = parseInt(ext?.getAttribute('cx') || '0', 10) * emuToPxX || canvasW - 128;
              const th = parseInt(ext?.getAttribute('cy') || '0', 10) * emuToPxY || canvasH * 0.55;

              const trs = findAllLocal(tbl, 'tr');
              if (trs.length > 0) {
                const rowH = Math.max(24, Math.min(54, th / trs.length));
                const fontPx = Math.max(11, Math.min(18, Math.round(rowH * 0.44)));
                trs.forEach((tr, rIdx) => {
                  const tcs = findAllLocal(tr, 'tc');
                  const colW = tw / Math.max(1, tcs.length);
                  const ry = ty + rIdx * rowH;
                  tcs.forEach((tc, cIdx) => {
                    const cx = tx + cIdx * colW;
                    ctx.fillStyle = rIdx === 0 ? `#${themeMap.accent1 || '0284C7'}` : rIdx % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
                    ctx.fillRect(cx, ry, colW, rowH);
                    ctx.strokeStyle = '#CBD5E1';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(cx, ry, colW, rowH);

                    const cellTxt = findAllLocal(tc, 't')
                      .map((t) => t.textContent || '')
                      .join(' ')
                      .replace(/\s+/g, ' ')
                      .trim();
                    if (cellTxt) {
                      ctx.fillStyle = rIdx === 0 ? '#FFFFFF' : '#0F172A';
                      ctx.font = `${rIdx === 0 ? '700' : '400'} ${fontPx}px system-ui, sans-serif`;
                      const clipped = cellTxt.length > 42 ? `${cellTxt.slice(0, 39)}...` : cellTxt;
                      ctx.fillText(clipped, cx + 8, ry + rowH * 0.65, colW - 14);
                    }
                  });
                });
              }
            }
          }
        }
      }

      const jpgQuality = totalSlides > 150 ? 0.78 : 0.85;
      const jpgBlob = await canvasToJpegBlob(canvas, jpgQuality);
      await pdfBuilder.addJpegPage(jpgBlob, canvasW, canvasH, pagePtW, pagePtH);

      if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
      const pct = Math.min(94, 10 + Math.round(((sIdx + 1) / totalSlides) * 84));
      options?.onProgress?.(pct, `Converting slide ${sIdx + 1}/${totalSlides} to PDF...`);
      await yieldIfNeeded();
    }

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    options?.onProgress?.(98, 'Finalizing PDF document...');
    return await pdfBuilder.finish();
  } catch (err) {
    await pdfBuilder.abort();
    throw err;
  } finally {
    unregisterCancel();
    releaseCanvas(canvas);
  }
}
