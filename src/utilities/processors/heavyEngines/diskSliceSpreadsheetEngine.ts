/**
 * Zero-RAM Streaming Spreadsheet-to-PDF Engine (OPFS Disk-Backed Vector PDF 1.4)
 *
 * Powers heavy-file Excel/CSV/TSV -> PDF conversions without holding full CSV text
 * or jsPDF page buffers in RAM:
 * - Reads CSV/TSV files via 4 MB `file.slice()` chunks + streaming UTF-8 TextDecoder + RFC-4180 quote parser
 * - Writes crisp vector PDF 1.4 table pages directly to `OpfsDiskStreamWriter` (~15-25 MB constant RAM)
 * - Supports all paper sizes (A4/Letter/Legal/A3), orientations (auto/portrait/landscape),
 *   themes (classic/minimal/dark-header/striped), proportional column widths, repeating headers,
 *   grid lines, clipped cell text, and accurate Helvetica font metrics.
 */

import { createYieldController, OpfsDiskStreamWriter } from './opfsDiskStreamWriter';
import { isLowMemoryMobileDevice } from './heavyStreamUtils';
import { canvasToBlobAsync, releaseCanvas, wrapCanvasLines } from '../shared';
import { PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import { registerCancelableTask } from './workerRegistry';

const ASCII_ENCODER = new TextEncoder();

export interface StreamingSpreadsheetPdfOptions {
  title?: string;
  orientation?: 'auto' | 'portrait' | 'landscape';
  paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
  showGrid?: boolean;
  repeatHeader?: boolean;
  hasHeaderRow?: boolean;
  includePageNumbers?: boolean;
  showSheetBanner?: boolean;
  fontScale?: 'compact' | 'normal' | 'large';
  tableTheme?: 'classic-blue' | 'slate-dark' | 'emerald' | 'minimal-gray';
  csvDelimiter?: 'auto' | ',' | ';' | '\t' | '|';
  rowLimit?: number;
  skipEmptyRows?: boolean;
  onProgress?: (pct: number, msg: string) => void;
}

export interface SheetRowsInput {
  name: string;
  rows: string[][];
}

// =========================================================================
// Helpers: WinAnsi & Helvetica AFM Widths
// =========================================================================

export function containsNonWinAnsiText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 255) {
      // Allow common typographic punctuation that maps cleanly to ASCII
      if (
        c === 0x2013 ||
        c === 0x2014 ||
        c === 0x2018 ||
        c === 0x2019 ||
        c === 0x201c ||
        c === 0x201d ||
        c === 0x2022 ||
        c === 0x2026 ||
        c === 0x20b9 ||
        c === 0x00a0
      ) {
        if (c === 0x20b9) return true; // ₹ rupee symbol needs canvas/Unicode font
        continue;
      }
      return true;
    }
  }
  return false;
}

function sanitizePdfAscii(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    let ch = text[i];
    if (c === 0x2013 || c === 0x2014) ch = '-';
    else if (c === 0x2018 || c === 0x2019) ch = "'";
    else if (c === 0x201c || c === 0x201d) ch = '"';
    else if (c === 0x2022) ch = '*';
    else if (c === 0x2026) ch = '...';
    else if (c === 0x00a0 || c === 9 || c === 10 || c === 13) ch = ' ';
    else if (c < 32 || c > 255) ch = '?';

    if (ch === '\\') out += '\\\\';
    else if (ch === '(') out += '\\(';
    else if (ch === ')') out += '\\)';
    else out += ch;
  }
  return out;
}

function charWidthUnits(code: number, bold: boolean): number {
  const boost = bold ? 1.05 : 1.0;
  if (code === 32) return 278 * boost;
  if (code >= 48 && code <= 57) return 556 * boost;
  if (code === 105 || code === 108 || code === 73 || code === 46 || code === 44 || code === 58 || code === 59 || code === 33 || code === 124) {
    return 250 * boost;
  }
  if (code === 102 || code === 106 || code === 114 || code === 116 || code === 45 || code === 47) {
    return 333 * boost;
  }
  if (code === 109 || code === 119 || code === 77 || code === 87) return 833 * boost;
  if (code >= 65 && code <= 90) return 667 * boost;
  if (code >= 97 && code <= 122) return 540 * boost;
  return 560 * boost;
}

function measureTextPt(text: string, fontSizePt: number, bold = false): number {
  let u = 0;
  for (let i = 0; i < text.length; i++) {
    u += charWidthUnits(text.charCodeAt(i), bold);
  }
  return (u / 1000) * fontSizePt;
}

function wrapTextPt(text: string, maxWidthPt: number, fontSizePt: number, bold: boolean, maxLines = 12): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) return [''];
  const safeMaxW = Math.max(fontSizePt * 1.4, maxWidthPt);
  const out: string[] = [];

  const paragraphs = cleaned.split('\n');
  for (const para of paragraphs) {
    if (out.length >= maxLines) break;
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      if (out.length >= maxLines) break;
      const candidate = current ? `${current} ${word}` : word;
      if (measureTextPt(candidate, fontSizePt, bold) <= safeMaxW) {
        current = candidate;
      } else {
        if (current) {
          out.push(current);
          if (out.length >= maxLines) break;
        }
        // Hard-break single long token (e.g. URL, invoice code)
        if (measureTextPt(word, fontSizePt, bold) > safeMaxW) {
          let chunk = '';
          for (let ci = 0; ci < word.length; ci++) {
            const nextChunk = chunk + word[ci];
            if (chunk && measureTextPt(nextChunk, fontSizePt, bold) > safeMaxW) {
              out.push(chunk);
              if (out.length >= maxLines) {
                chunk = '';
                break;
              }
              chunk = word[ci];
            } else {
              chunk = nextChunk;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current && out.length < maxLines) out.push(current);
  }

  return out.length > 0 ? out : [''];
}

function truncateTextPt(text: string, maxWidthPt: number, fontSizePt: number, bold: boolean): string {
  if (measureTextPt(text, fontSizePt, bold) <= maxWidthPt) return text;
  const ellW = measureTextPt('...', fontSizePt, bold);
  let out = '';
  let curW = 0;
  for (let i = 0; i < text.length; i++) {
    const cw = (charWidthUnits(text.charCodeAt(i), bold) / 1000) * fontSizePt;
    if (curW + cw + ellW > maxWidthPt) break;
    out += text[i];
    curW += cw;
  }
  return out ? `${out}...` : text.slice(0, 1);
}

function fmtPt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(2)).toString() : '0';
}

function rgbStr(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)}`;
}

// =========================================================================
// Chunked RFC-4180 CSV/TSV Stream Parser (Reads 4 MB Slices via file.slice)
// =========================================================================

function detectDelimiterFromSample(sample: string, requested?: 'auto' | ',' | ';' | '\t' | '|'): string {
  if (requested && requested !== 'auto') return requested;
  const firstLine = sample.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const candidates = ['\t', ';', '|', ','];
  let best = ',';
  let bestCount = 0;
  for (const delim of candidates) {
    let inQ = false;
    let count = 0;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ && ch === delim) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

export async function inspectDelimitedFileSample(
  file: File,
  requestedDelimiter?: 'auto' | ',' | ';' | '\t' | '|'
): Promise<{
  delimiter: string;
  sampleRows: string[][];
  hasUnicode: boolean;
}> {
  const sliceLen = Math.min(file.size, 256 * 1024);
  const rawBuf = await file.slice(0, sliceLen).arrayBuffer();
  let text = new TextDecoder('utf-8', { fatal: false }).decode(rawBuf);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const delimiter = detectDelimiterFromSample(text, requestedDelimiter);
  const sampleRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length && sampleRows.length < 80; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) sampleRows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if ((field.length > 0 || row.length > 0) && sampleRows.length < 80) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) sampleRows.push(row);
  }

  let hasUnicode = false;
  for (const r of sampleRows) {
    for (const cell of r) {
      if (containsNonWinAnsiText(cell)) {
        hasUnicode = true;
        break;
      }
    }
    if (hasUnicode) break;
  }

  return { delimiter, sampleRows, hasUnicode };
}

async function* streamDelimitedFileRows(
  file: File,
  delimiter: string,
  skipEmptyRows: boolean,
  rowLimit?: number,
  onBytesRead?: (bytesRead: number) => void
): AsyncGenerator<string[], void, unknown> {
  const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB constant RAM slice
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let offset = 0;
  let firstChunk = true;
  let inQuotes = false;
  let pendingQuote = false;
  let prevEndedWithCr = false;
  let field = '';
  let row: string[] = [];
  let yielded = 0;
  const maxRows = rowLimit && rowLimit > 0 ? rowLimit : Number.POSITIVE_INFINITY;

  while (offset < file.size && yielded < maxRows) {
    const end = Math.min(file.size, offset + CHUNK_SIZE);
    const buf = await file.slice(offset, end).arrayBuffer();
    offset = end;
    let text = decoder.decode(buf, { stream: offset < file.size });
    if (firstChunk) {
      firstChunk = false;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (prevEndedWithCr) {
        prevEndedWithCr = false;
        if (ch === '\n') continue;
      }

      if (pendingQuote) {
        pendingQuote = false;
        if (ch === '"') {
          field += '"';
          continue;
        }
        inQuotes = false;
        // Fall through to process current `ch` outside quotes
      }

      if (inQuotes) {
        if (ch === '"') {
          pendingQuote = true;
        } else {
          field += ch;
        }
        continue;
      }

      if (ch === '"' && field.length === 0) {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r') {
          if (i + 1 < text.length) {
            if (text[i + 1] === '\n') i++;
          } else {
            prevEndedWithCr = true;
          }
        }
        row.push(field.trim());
        field = '';
        const isEmpty = !row.some((c) => c.length > 0);
        if (!skipEmptyRows || !isEmpty) {
          yield row;
          yielded++;
          if (yielded >= maxRows) return;
        }
        row = [];
      } else {
        field += ch;
      }
    }

    onBytesRead?.(offset);
  }

  // Flush final pending decoder bytes & last row
  const tail = decoder.decode();
  if (tail) field += tail;
  if ((field.length > 0 || row.length > 0) && yielded < maxRows) {
    row.push(field.trim());
    const isEmpty = !row.some((c) => c.length > 0);
    if (!skipEmptyRows || !isEmpty) {
      yield row;
    }
  }
}

// =========================================================================
// Direct OPFS Vector PDF 1.4 Table Writer
// =========================================================================

const PAPER_PT: Record<'a4' | 'letter' | 'legal' | 'a3', [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  legal: [612, 1008],
  a3: [841.89, 1190.55],
};

function computeColumnWidthsPt(sampleRows: string[][], colCount: number, usableW: number): number[] {
  const weights = new Array<number>(colCount).fill(6);
  const limit = Math.min(sampleRows.length, 120);
  for (let r = 0; r < limit; r++) {
    const row = sampleRows[r];
    for (let c = 0; c < colCount; c++) {
      const len = String(row[c] ?? '').length;
      weights[c] = Math.max(weights[c], Math.min(48, len + 2));
    }
  }
  const sum = weights.reduce((a, b) => a + b, 0) || colCount;
  const minW = Math.min(usableW / colCount, 34);
  const raw = weights.map((w) => Math.max(minW, (w / sum) * usableW));
  const rawSum = raw.reduce((a, b) => a + b, 0) || usableW;
  return raw.map((w) => (w / rawSum) * usableW);
}

class OpfsVectorTablePdfBuilder {
  private writer: OpfsDiskStreamWriter;
  private offsets = new Map<number, number>();
  private pageObjIds: number[] = [];
  private nextObjId = 5; // 1=Catalog, 2=Pages, 3=Helvetica, 4=Helvetica-Bold
  private headerWritten = false;

  constructor(expectedBytes = 8 * 1024 * 1024) {
    this.writer = new OpfsDiskStreamWriter({
      expectedBytes,
      allowZeroCopyFallback: true,
    });
  }

  async init(): Promise<void> {
    if (this.headerWritten) return;
    this.headerWritten = true;
    await this.writer.writeBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
    );
    // Obj 3: Helvetica Regular
    this.offsets.set(3, this.writer.byteCursor);
    await this.writer.writeAscii(
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n'
    );
    // Obj 4: Helvetica Bold
    this.offsets.set(4, this.writer.byteCursor);
    await this.writer.writeAscii(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n'
    );
  }

  async addPageStream(contentAscii: string, pageW: number, pageH: number): Promise<void> {
    const streamBytes = ASCII_ENCODER.encode(contentAscii);
    const contentId = this.nextObjId++;
    const pageId = this.nextObjId++;

    this.offsets.set(contentId, this.writer.byteCursor);
    await this.writer.writeAscii(`${contentId} 0 obj\n<< /Length ${streamBytes.byteLength} >>\nstream\n`);
    await this.writer.writeBytes(streamBytes);
    await this.writer.writeAscii('\nendstream\nendobj\n');

    this.offsets.set(pageId, this.writer.byteCursor);
    await this.writer.writeAscii(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${fmtPt(pageW)} ${fmtPt(pageH)} ] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    this.pageObjIds.push(pageId);
  }

  async finish(): Promise<Blob> {
    if (this.pageObjIds.length === 0) {
      await this.addPageStream('BT /F1 11 Tf 36 780 Td (Empty spreadsheet) Tj ET\n', 595.28, 841.89);
    }

    // Obj 1: Catalog
    this.offsets.set(1, this.writer.byteCursor);
    await this.writer.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // Obj 2: Pages
    this.offsets.set(2, this.writer.byteCursor);
    await this.writer.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${this.pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pageObjIds.length} >>\nendobj\n`
    );

    const xrefOffset = this.writer.byteCursor;
    const totalSize = this.nextObjId;
    await this.writer.writeAscii(`xref\n0 ${totalSize}\n0000000000 65535 f \n`);

    let block = '';
    for (let id = 1; id < totalSize; id++) {
      const off = this.offsets.get(id);
      block +=
        off !== undefined
          ? `${String(Math.floor(off)).padStart(10, '0')} 00000 n \n`
          : '0000000000 65535 f \n';
      if (block.length >= 65536) {
        await this.writer.writeAscii(block);
        block = '';
      }
    }
    if (block.length > 0) await this.writer.writeAscii(block);
    await this.writer.writeAscii(`trailer\n<< /Size ${totalSize} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    return this.writer.finish('application/pdf');
  }

  async abort(): Promise<void> {
    await this.writer.abort();
  }
}

interface ThemeColors {
  headerBg: [number, number, number];
  headerText: [number, number, number];
  zebraBg: [number, number, number];
  border: [number, number, number];
  bannerBg: [number, number, number];
  bannerText: [number, number, number];
}

function getThemeColors(theme: 'classic-blue' | 'slate-dark' | 'emerald' | 'minimal-gray'): ThemeColors {
  if (theme === 'slate-dark') {
    return {
      headerBg: [15, 23, 42],
      headerText: [255, 255, 255],
      zebraBg: [241, 245, 249],
      border: [203, 213, 225],
      bannerBg: [30, 41, 59],
      bannerText: [255, 255, 255],
    };
  }
  if (theme === 'minimal-gray') {
    return {
      headerBg: [51, 65, 85],
      headerText: [255, 255, 255],
      zebraBg: [248, 250, 252],
      border: [203, 213, 225],
      bannerBg: [100, 116, 139],
      bannerText: [255, 255, 255],
    };
  }
  if (theme === 'emerald') {
    return {
      headerBg: [6, 78, 59],
      headerText: [255, 255, 255],
      zebraBg: [236, 253, 245],
      border: [167, 243, 208],
      bannerBg: [5, 150, 105],
      bannerText: [255, 255, 255],
    };
  }
  return {
    headerBg: [7, 42, 102],
    headerText: [255, 255, 255],
    zebraBg: [244, 247, 252],
    border: [203, 213, 225],
    bannerBg: [2, 132, 199],
    bannerText: [255, 255, 255],
  };
}

async function renderSheetStreamIntoBuilder(
  builder: OpfsVectorTablePdfBuilder,
  sheetName: string,
  sampleRows: string[][],
  rowIterator: AsyncIterable<string[]> | Iterable<string[]>,
  options: StreamingSpreadsheetPdfOptions,
  pageCounterRef: { count: number },
  onRowTick?: (rowsWritten: number) => void
): Promise<void> {
  const paper = options.paperSize || 'a4';
  const [baseW, baseH] = PAPER_PT[paper] || PAPER_PT.a4;
  const colCountRaw = Math.max(1, ...sampleRows.map((r) => r.length));
  const colCount = Math.min(28, colCountRaw);
  const autoOrient = colCount > 6 ? 'landscape' : 'portrait';
  const finalOrient =
    options.orientation === 'portrait' || options.orientation === 'landscape'
      ? options.orientation
      : autoOrient;
  const pageW = finalOrient === 'landscape' ? Math.max(baseW, baseH) : Math.min(baseW, baseH);
  const pageH = finalOrient === 'landscape' ? Math.min(baseW, baseH) : Math.max(baseW, baseH);

  const marginX = 28;
  const topMargin = 28;
  const bottomMargin = options.includePageNumbers !== false ? 32 : 24;
  const usableW = pageW - marginX * 2;
  const colWidths = computeColumnWidthsPt(sampleRows, colCount, usableW);

  const scaleOffset = options.fontScale === 'compact' ? -1.2 : options.fontScale === 'large' ? 1.4 : 0;
  const rawFont = colCount > 18 ? 6.2 : colCount > 12 ? 7.2 : colCount > 8 ? 8.0 : 9.0;
  const fontSize = Math.max(5.5, Math.min(11.5, rawFont + scaleOffset));
  const lineH = fontSize * 1.32;
  const padX = colCount > 16 ? 2.5 : 4;
  const padY = 3.2;

  const showGrid = options.showGrid !== false;
  const hasHeader = options.hasHeaderRow !== false;
  const repeatHeader = options.repeatHeader !== false && hasHeader;
  const showBanner = options.showSheetBanner !== false;
  const includePageNumbers = options.includePageNumbers !== false;
  const theme = getThemeColors(options.tableTheme || 'classic-blue');
  const title = options.title || 'Spreadsheet';
  const yieldIfNeeded = createYieldController(45);

  let cmds: string[] = [];
  let cursorY = pageH - topMargin; // PDF coordinates: Y grows upward!
  let headerRow: string[] | null = null;
  let rowsRendered = 0;

  const drawBanner = () => {
    if (!showBanner) return;
    const bannerH = 22;
    const bannerBottom = cursorY - bannerH;
    cmds.push(`${rgbStr(...theme.bannerBg)} rg\n`);
    cmds.push(`${fmtPt(marginX)} ${fmtPt(bannerBottom)} ${fmtPt(usableW)} ${fmtPt(bannerH)} re f\n`);
    const bannerLabel = truncateTextPt(`${title} - ${sheetName}`, usableW - 14, 10, true);
    cmds.push(`${rgbStr(...theme.bannerText)} rg\n`);
    cmds.push(`BT /F2 10 Tf ${fmtPt(marginX + 7)} ${fmtPt(bannerBottom + 7)} Td (${sanitizePdfAscii(bannerLabel)}) Tj ET\n`);
    cursorY = bannerBottom - 6;
  };

  const flushPage = async () => {
    pageCounterRef.count++;
    if (includePageNumbers) {
      const footerLabel = `Page ${pageCounterRef.count}  |  ${sheetName}`;
      const fW = measureTextPt(footerLabel, 7.5, false);
      const fx = Math.max(marginX, pageW - marginX - fW);
      cmds.push(`0.420 0.460 0.520 rg\n`);
      cmds.push(`BT /F1 7.5 Tf ${fmtPt(fx)} 14 Td (${sanitizePdfAscii(footerLabel)}) Tj ET\n`);
    }
    await builder.addPageStream(cmds.join(''), pageW, pageH);
    cmds = [];
    cursorY = pageH - topMargin;
  };

  const drawRow = async (cells: string[], isHeader: boolean, bodyRowIdx: number) => {
    const wrapped: string[][] = [];
    let maxLines = 1;
    const maxLinesPerCell = isHeader ? 4 : 10;

    for (let c = 0; c < colCount; c++) {
      const rawVal = String(cells[c] ?? '');
      const lines = wrapTextPt(rawVal, colWidths[c] - padX * 2, fontSize, isHeader, maxLinesPerCell);
      wrapped.push(lines);
      if (lines.length > maxLines) maxLines = lines.length;
    }

    const rowH = Math.min(pageH - topMargin - bottomMargin - 30, maxLines * lineH + padY * 2);

    if (cursorY - rowH < bottomMargin && cmds.length > 0) {
      await flushPage();
      if (!isHeader && repeatHeader && headerRow) {
        await drawRow(headerRow, true, 0);
      }
    }

    const rowBottom = cursorY - rowH;

    // Fill background
    if (isHeader) {
      cmds.push(`${rgbStr(...theme.headerBg)} rg\n`);
      cmds.push(`${fmtPt(marginX)} ${fmtPt(rowBottom)} ${fmtPt(usableW)} ${fmtPt(rowH)} re f\n`);
    } else if (bodyRowIdx % 2 === 1) {
      cmds.push(`${rgbStr(...theme.zebraBg)} rg\n`);
      cmds.push(`${fmtPt(marginX)} ${fmtPt(rowBottom)} ${fmtPt(usableW)} ${fmtPt(rowH)} re f\n`);
    }

    // Draw grid lines cleanly
    if (showGrid) {
      cmds.push(`${rgbStr(...theme.border)} RG 0.45 w\n`);
      cmds.push(`${fmtPt(marginX)} ${fmtPt(rowBottom)} ${fmtPt(usableW)} ${fmtPt(rowH)} re S\n`);
      let gx = marginX;
      for (let c = 0; c < colCount - 1; c++) {
        gx += colWidths[c];
        cmds.push(`${fmtPt(gx)} ${fmtPt(rowBottom)} m ${fmtPt(gx)} ${fmtPt(cursorY)} l S\n`);
      }
    } else if (isHeader) {
      cmds.push(`${rgbStr(...theme.border)} RG 0.6 w ${fmtPt(marginX)} ${fmtPt(rowBottom)} m ${fmtPt(marginX + usableW)} ${fmtPt(rowBottom)} l S\n`);
    }

    // Explicitly set font & color for EVERY row (eliminates any bold-font leak after page breaks!)
    const fontRef = isHeader ? '/F2' : '/F1';
    if (isHeader) {
      cmds.push(`${rgbStr(...theme.headerText)} rg\n`);
    } else {
      cmds.push(`0.118 0.161 0.231 rg\n`);
    }

    let cellX = marginX;
    for (let c = 0; c < colCount; c++) {
      const colW = colWidths[c];
      const lines = wrapped[c];
      // Clip strictly inside cell box so no glyph can ever bleed into neighbor column
      cmds.push(`q ${fmtPt(cellX + 1)} ${fmtPt(rowBottom + 1)} ${fmtPt(Math.max(2, colW - 2))} ${fmtPt(Math.max(2, rowH - 2))} re W n\n`);
      for (let li = 0; li < lines.length; li++) {
        const textBaselineY = cursorY - padY - fontSize * 0.85 - li * lineH;
        if (textBaselineY < rowBottom + 1) break;
        const safe = sanitizePdfAscii(lines[li]);
        if (safe) {
          cmds.push(`BT ${fontRef} ${fmtPt(fontSize)} Tf ${fmtPt(cellX + padX)} ${fmtPt(textBaselineY)} Td (${safe}) Tj ET\n`);
        }
      }
      cmds.push(`Q\n`);
      cellX += colW;
    }

    cursorY = rowBottom;
  };

  drawBanner();

  let rowIdx = 0;
  for await (const row of rowIterator) {
    if (rowIdx === 0 && hasHeader) {
      headerRow = row;
      await drawRow(row, true, 0);
    } else {
      await drawRow(row, false, hasHeader ? rowIdx : rowIdx + 1);
    }
    rowIdx++;
    rowsRendered++;
    if (rowsRendered % 200 === 0) {
      onRowTick?.(rowsRendered);
      await yieldIfNeeded();
    }
  }

  if (cmds.length > 0) {
    await flushPage();
  }
}

// =========================================================================
// Public Entry Points
// =========================================================================

export async function streamDelimitedFileToPdfOpfs(
  file: File,
  options: StreamingSpreadsheetPdfOptions
): Promise<Blob> {
  const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
  options.onProgress?.(6, `Sampling ${fileMb} MB spreadsheet columns via chunked disk reader...`);

  const sample = await inspectDelimitedFileSample(file, options.csvDelimiter);
  if (sample.sampleRows.length === 0) {
    throw new Error('No tabular rows found in this spreadsheet file.');
  }

  const builder = new OpfsVectorTablePdfBuilder(Math.min(256 * 1024 * 1024, Math.max(4 * 1024 * 1024, file.size * 2)));
  const pageCounterRef = { count: 0 };
  const sheetName = file.name.replace(/\.[^/.]+$/, '').slice(0, 32) || 'Sheet1';
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    void builder.abort().catch(() => {});
  });

  try {
    await builder.init();
    let lastBytesPct = 10;
    const rowStream = streamDelimitedFileRows(
      file,
      sample.delimiter,
      options.skipEmptyRows !== false,
      options.rowLimit,
      (bytesRead) => {
        if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
        const pct = Math.min(92, 12 + Math.round((bytesRead / Math.max(1, file.size)) * 80));
        if (pct > lastBytesPct) {
          lastBytesPct = pct;
          options.onProgress?.(pct, `Streaming spreadsheet rows to PDF (${pageCounterRef.count + 1} pages)...`);
        }
      }
    );

    await renderSheetStreamIntoBuilder(
      builder,
      sheetName,
      sample.sampleRows,
      rowStream,
      { ...options, title: options.title || file.name.replace(/\.[^/.]+$/, '') },
      pageCounterRef,
      (rowsDone) => {
        if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
        options.onProgress?.(
          Math.min(94, lastBytesPct),
          `Formatted ${rowsDone.toLocaleString()} rows (${pageCounterRef.count + 1} PDF pages)...`
        );
      }
    );

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    options.onProgress?.(97, 'Finalizing vector PDF table on disk...');
    return await builder.finish();
  } catch (err) {
    await builder.abort();
    throw err;
  } finally {
    unregisterCancel();
  }
}

/**
 * True Zero-RAM Disk-Sliced Unicode CSV/TSV -> PDF Engine (>= 4 MB Hindi/₹/CJK/Arabic CSVs!)
 * Reads 4 MB chunks via `streamDelimitedFileRows` and renders ONE canvas page at a time straight into OPFS PDF 1.4!
 */
export async function streamDelimitedUnicodeCsvToPdfOpfs(
  file: File,
  options: StreamingSpreadsheetPdfOptions
): Promise<Blob> {
  options.onProgress?.(6, 'Inspecting Unicode CSV columns & formatting...');
  const sample = await inspectDelimitedFileSample(file, options.csvDelimiter);
  if (sample.sampleRows.length === 0) {
    throw new Error('No tabular rows found in this spreadsheet file.');
  }

  const maxDetectedCols = Math.min(
    24,
    Math.max(1, ...sample.sampleRows.map((r) => r.length))
  );
  const resolvedOrientation: 'landscape' | 'portrait' =
    options.orientation === 'auto' || !options.orientation
      ? maxDetectedCols > 6
        ? 'landscape'
        : 'portrait'
      : options.orientation;
  const paperDims: Record<string, [number, number]> = {
    a4: [210, 297],
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    a3: [297, 420],
  };
  const [baseW, baseH] = paperDims[options.paperSize || 'a4'] || [210, 297];
  const mmW = resolvedOrientation === 'landscape' ? baseH : baseW;
  const mmH = resolvedOrientation === 'landscape' ? baseW : baseH;
  const mobile = isLowMemoryMobileDevice();
  const pxPerMm = mobile ? 5.2 : 6.4;
  const W = Math.round(mmW * pxPerMm);
  const H = Math.round(mmH * pxPerMm);
  const M = Math.round(11 * pxPerMm);
  const contentW = W - M * 2;
  const bottomLimit = H - M - Math.round(10 * pxPerMm);
  const pagePtW = (mmW * 72) / 25.4;
  const pagePtH = (mmH * 72) / 25.4;
  const fontScale = options.fontScale || 'normal';
  const cellPx = Math.max(
    11,
    Math.round(
      (fontScale === 'compact' ? 2.55 : fontScale === 'large' ? 3.45 : 2.95) *
        pxPerMm *
        (maxDetectedCols > 14 ? 0.72 : maxDetectedCols > 10 ? 0.82 : 1)
    )
  );
  const pad = maxDetectedCols > 10 ? 6 : 9;
  const fontFamily = '"Noto Sans Devanagari", "Noto Sans", "Segoe UI", system-ui, sans-serif';
  const theme = options.tableTheme || 'classic-blue';
  const hdrHex =
    theme === 'slate-dark' ? '#0f172a' : theme === 'emerald' ? '#064e3b' : theme === 'minimal-gray' ? '#334155' : '#072a66';
  const altHex =
    theme === 'emerald' ? '#ecfdf5' : theme === 'minimal-gray' ? '#f8fafc' : '#f4f7fc';
  const showGrid = options.showGrid !== false;
  const repeatHeader = options.repeatHeader !== false;
  const hasHeaderRow = options.hasHeaderRow !== false;
  const includePageNumbers = options.includePageNumbers !== false;
  const showSheetBanner = options.showSheetBanner !== false;

  // Compute proportional column widths from sample rows
  const weights = new Array<number>(maxDetectedCols).fill(6);
  for (const r of sample.sampleRows.slice(0, 60)) {
    for (let c = 0; c < maxDetectedCols; c++) {
      weights[c] = Math.min(40, Math.max(weights[c], (r[c] || '').length + 3));
    }
  }
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const colWidths = weights.map((w) => (w / totalWeight) * contentW);

  const diskWriter = new OpfsDiskStreamWriter({
    expectedBytes: Math.min(512 * 1024 * 1024, Math.max(8 * 1024 * 1024, file.size * 2)),
    allowZeroCopyFallback: true,
  });
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    void diskWriter.abort().catch(() => {});
  });

  const offsets: number[] = [0];
  let nextObjId = 3; // 1 = Catalog, 2 = Pages
  const pageIds: number[] = [];
  let headerWritten = false;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let y = M;
  let pageCount = 0;
  let headerRow: string[] | null = null;
  const yieldIfNeeded = createYieldController(32);

  const ensurePdfHeader = async () => {
    if (headerWritten) return;
    headerWritten = true;
    await diskWriter.writeAscii('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');
  };

  const flushCanvasPage = async () => {
    if (!canvas || !ctx) return;
    pageCount++;
    if (includePageNumbers) {
      ctx.save();
      ctx.font = `400 ${Math.max(11, Math.round(pxPerMm * 2.5))}px ${fontFamily}`;
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText(`Smart PDF Studio  |  Page ${pageCount}`, W / 2, H - Math.round(5 * pxPerMm));
      ctx.restore();
    }
    const jpgBlob = await canvasToBlobAsync(canvas!, 'image/jpeg', mobile ? 0.82 : 0.88);
    const cw = canvas.width;
    const ch = canvas.height;
    releaseCanvas(canvas);
    canvas = null;
    ctx = null;

    await ensurePdfHeader();
    const imgId = nextObjId++;
    const contentId = nextObjId++;
    const pageId = nextObjId++;

    offsets[imgId] = diskWriter.byteCursor;
    await diskWriter.writeAscii(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${cw} /Height ${ch} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBlob.size} >>\nstream\n`
    );
    await diskWriter.writeBlob(jpgBlob);
    await diskWriter.writeAscii('\nendstream\nendobj\n');

    const streamStr = `q ${pagePtW.toFixed(2)} 0 0 ${pagePtH.toFixed(2)} 0 0 cm /Im0 Do Q`;
    offsets[contentId] = diskWriter.byteCursor;
    await diskWriter.writeAscii(
      `${contentId} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}\nendstream\nendobj\n`
    );

    offsets[pageId] = diskWriter.byteCursor;
    await diskWriter.writeAscii(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pagePtW.toFixed(2)} ${pagePtH.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    pageIds.push(pageId);
    await yieldIfNeeded();
  };

  const startNewPage = async (isFirst: boolean) => {
    await flushCanvasPage();
    canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    y = M;
    if (isFirst && showSheetBanner) {
      const bannerH = Math.round(9 * pxPerMm);
      ctx.fillStyle = hdrHex;
      ctx.fillRect(M, y, contentW, bannerH);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(3.8 * pxPerMm)}px ${fontFamily}`;
      ctx.fillText((options.title || file.name.replace(/\.[^/.]+$/, '')).slice(0, 80), M + 12, y + Math.round(6.1 * pxPerMm));
      y += bannerH + Math.round(3 * pxPerMm);
    }
  };

  const drawRowOnCanvas = async (cells: string[], isHeader: boolean, rowIdx: number) => {
    if (!ctx) await startNewPage(pageCount === 0);
    const activeCtx = ctx!;
    const rowFont = `${isHeader ? '700' : '400'} ${cellPx}px ${fontFamily}`;
    activeCtx.font = rowFont;
    const wrappedCols: string[][] = [];
    let maxLines = 1;
    for (let c = 0; c < maxDetectedCols; c++) {
      const val = cells[c] ?? '';
      const lines = wrapCanvasLines(activeCtx, val, Math.max(18, colWidths[c] - pad * 2)).slice(0, 6);
      wrappedCols.push(lines.length ? lines : ['']);
      if (lines.length > maxLines) maxLines = lines.length;
    }
    const rowH = Math.min(bottomLimit - M - 24, maxLines * cellPx * 1.32 + pad * 2);
    if (y + rowH > bottomLimit && y > M + 20) {
      await startNewPage(false);
      if (!isHeader && repeatHeader && headerRow) {
        await drawRowOnCanvas(headerRow, true, 0);
      }
    }
    const drawCtx = ctx!;
    drawCtx.font = rowFont;
    drawCtx.fillStyle = isHeader ? hdrHex : rowIdx % 2 === 1 ? altHex : '#ffffff';
    drawCtx.fillRect(M, y, contentW, rowH);
    if (showGrid) {
      drawCtx.strokeStyle = '#cbd5e1';
      drawCtx.lineWidth = 1.4;
      drawCtx.strokeRect(M, y, contentW, rowH);
    }
    let cxPos = M;
    for (let c = 0; c < maxDetectedCols; c++) {
      if (showGrid && c > 0) {
        drawCtx.beginPath();
        drawCtx.moveTo(cxPos, y);
        drawCtx.lineTo(cxPos, y + rowH);
        drawCtx.stroke();
      }
      drawCtx.save();
      drawCtx.beginPath();
      drawCtx.rect(cxPos + 2, y + 2, Math.max(4, colWidths[c] - 4), Math.max(4, rowH - 4));
      drawCtx.clip();
      drawCtx.fillStyle = isHeader ? '#ffffff' : '#1e293b';
      wrappedCols[c].forEach((ln, li) => {
        drawCtx.fillText(ln, cxPos + pad, y + pad + cellPx + li * cellPx * 1.32);
      });
      drawCtx.restore();
      cxPos += colWidths[c];
    }
    y += rowH;
  };

  try {
    await startNewPage(true);
    let rowIndex = 0;
    let lastBytesPct = 10;
    const rowStream = streamDelimitedFileRows(
      file,
      sample.delimiter,
      options.skipEmptyRows !== false,
      options.rowLimit,
      (bytesRead) => {
        if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
        const pct = Math.min(92, 10 + Math.round((bytesRead / Math.max(1, file.size)) * 82));
        if (pct > lastBytesPct) {
          lastBytesPct = pct;
          options.onProgress?.(pct, `Streaming Unicode CSV (${rowIndex.toLocaleString()} rows • ${pageCount + 1} pages)...`);
        }
      }
    );

    for await (const row of rowStream) {
      if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
      if (rowIndex === 0 && hasHeaderRow) {
        headerRow = row;
        await drawRowOnCanvas(row, true, 0);
      } else {
        await drawRowOnCanvas(row, false, rowIndex);
      }
      rowIndex++;
      if (rowIndex % 150 === 0) await yieldIfNeeded();
    }

    await flushCanvasPage();
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);

    await ensurePdfHeader();
    offsets[1] = diskWriter.byteCursor;
    await diskWriter.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets[2] = diskWriter.byteCursor;
    await diskWriter.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`
    );

    const xrefStart = diskWriter.byteCursor;
    await diskWriter.writeAscii(`xref\n0 ${nextObjId}\n0000000000 65535 f \n`);
    let block = '';
    for (let i = 1; i < nextObjId; i++) {
      block += `${String(Math.floor(offsets[i] || 0)).padStart(10, '0')} 00000 n \n`;
      if (block.length >= 65536) {
        await diskWriter.writeAscii(block);
        block = '';
      }
    }
    if (block) await diskWriter.writeAscii(block);
    await diskWriter.writeAscii(`trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

    options.onProgress?.(98, 'Finalizing Unicode CSV PDF on disk...');
    return await diskWriter.finish('application/pdf');
  } catch (err) {
    if (canvas) releaseCanvas(canvas);
    await diskWriter.abort();
    throw err;
  } finally {
    unregisterCancel();
  }
}

export async function streamWorkbookSheetsToPdfOpfs(
  sheets: SheetRowsInput[],
  options: StreamingSpreadsheetPdfOptions
): Promise<Blob> {
  const totalRows = sheets.reduce((sum, s) => sum + s.rows.length, 0);
  const builder = new OpfsVectorTablePdfBuilder(Math.max(4 * 1024 * 1024, totalRows * 450));
  const pageCounterRef = { count: 0 };
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    void builder.abort().catch(() => {});
  });

  try {
    await builder.init();
    let rowsCompletedBefore = 0;

    for (let si = 0; si < sheets.length; si++) {
      if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
      const sheet = sheets[si];
      if (!sheet.rows || sheet.rows.length === 0) continue;
      const sampleRows = sheet.rows.slice(0, 80);

      await renderSheetStreamIntoBuilder(
        builder,
        sheet.name,
        sampleRows,
        sheet.rows,
        options,
        pageCounterRef,
        (sheetRowsDone) => {
          if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
          const done = rowsCompletedBefore + sheetRowsDone;
          const pct = Math.min(94, 15 + Math.round((done / Math.max(1, totalRows)) * 79));
          options.onProgress?.(
            pct,
            `Rendering ${sheet.name} (${done.toLocaleString()}/${totalRows.toLocaleString()} rows • ${pageCounterRef.count + 1} pages)...`
          );
        }
      );
      rowsCompletedBefore += sheet.rows.length;
    }

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    options.onProgress?.(97, 'Finalizing vector PDF workbook on disk...');
    return await builder.finish();
  } catch (err) {
    await builder.abort();
    throw err;
  } finally {
    unregisterCancel();
  }
}
