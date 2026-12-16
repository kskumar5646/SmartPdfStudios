import {
  getPdfLib,
  getJsPDF,
  getJSZip,
  getPdfJs,
  parsePageRangeList,
  uint8ArrayToBlob,
  formatBytes,
  mergeLinesIntoParagraphs,
  cleanRecognizedOcrText,
  prepareOcrCanvasFromSource,
  resolveTesseractPsm,
  hasNonWinAnsiUnicode,
  blocksContainUnicode,
  loadImageElement,
  wrapCanvasLines,
  parseHexRgbTuple,
  analyzeTextToRichBlocks,
  computeProportionalColWidths,
  shouldPrependTitle,
  htmlStringToRichBlocks,
  loadImageFromFile,
  yieldToMain,
  releaseCanvas,
  cleanupPdfJsPage,
  destroyPdfJsDoc,
  clampCanvasScale,
  clampCanvasDimensions,
  canvasToBlobAsync,
  getPdfJsFontOptions,
  openPdfJsDocumentFromFile,
} from './shared';
import type {
  PDFDocument,
  PDFPage,
  PDFFont,
  pptxgen,
  OcrPreprocessMode,
  OcrLayoutMode,
  RichDocBlock,
} from './shared';
import {
  canUseQpdfWasmForBytes,
  isProcessingCancelledError,
  PROCESSING_CANCELLED_TOKEN,
  runQpdfRepairWasm,
  runQpdfRotateWasm,
} from '../qpdfWasmEngine';
import { registerCancelableTask } from './heavyEngines/workerRegistry';
import {
  isHeavyPdfWorkerAvailable,
  runInHeavyPdfWorker,
} from '../pdfWorkerClient';
import type { MergePdfEntry, MergePdfAdvancedOptions } from './heavyEngines/mergeEngine';
import type { CompressPdfOptions, CompressPdfResult } from './heavyEngines/compressEngine';
import type { WatermarkPdfOptions } from './heavyEngines/watermarkEngine';
import type { ProtectPdfOptions, UnlockPdfOptions } from './heavyEngines/securityEngine';
import type { SignPdfOptions } from './heavyEngines/signEngine';
import {
  ensureUnlockedPdfFileForProcessing,
  isLowMemoryMobileDevice,
  OpfsStreamingPdf14ImageBuilder,
  StreamingPdf14ImageBuilder,
  StreamingStoreZipBuilder,
} from './heavyEngines/heavyStreamUtils';

export type { MergePdfEntry, MergePdfAdvancedOptions, CompressPdfOptions, CompressPdfResult, SignPdfOptions };

// 2. Merge Multiple PDFs (Lazy-loaded Dedicated Heavy Engine + Isolated Merge Worker)
export async function mergePdfFiles(files: File[]): Promise<Uint8Array> {
  const { mergePdfFilesEngine } = await import('./heavyEngines/mergeEngine');
  return mergePdfFilesEngine(files);
}

// 2b. Advanced Multi-Option Merge PDF (Ultra-Scale 10 GB+ / 1M+ Pages + Isolated Merge Worker)
export async function mergePdfAdvanced(
  entries: MergePdfEntry[],
  options?: MergePdfAdvancedOptions
): ReturnType<typeof import('./heavyEngines/mergeEngine').mergePdfAdvancedEngine> {
  const { mergePdfAdvancedEngine } = await import('./heavyEngines/mergeEngine');
  return mergePdfAdvancedEngine(entries, options);
}

// 3. Compress PDF (Lazy-loaded Dedicated Heavy Engine + Isolated Compress Worker)
export async function compressPdfFile(file: File): Promise<Uint8Array> {
  const { compressPdfFileEngine } = await import('./heavyEngines/compressEngine');
  return compressPdfFileEngine(file);
}

export async function compressPdfAdvanced(
  file: File,
  options: CompressPdfOptions = {}
): Promise<CompressPdfResult> {
  const { compressPdfAdvancedEngine } = await import('./heavyEngines/compressEngine');
  return compressPdfAdvancedEngine(file, options);
}

// 4. Split PDF (Lazy-loaded Dedicated Heavy Engine + Isolated Split Worker)
export async function splitPdfFile(
  file: File,
  pageNumbers: number[] // 1-indexed
): Promise<Uint8Array> {
  const { splitPdfFileEngine } = await import('./heavyEngines/splitEngine');
  return splitPdfFileEngine(file, pageNumbers);
}

// Helper: Hex (#rrggbb) -> [r, g, b] floats 0..1
function hexToRgb01(hexStr: string | undefined, fallback: [number, number, number] = [0.05, 0.25, 0.55]): [number, number, number] {
  const clean = (hexStr || '').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return fallback;
}

function toRomanNumeral(num: number): string {
  const map: Array<[number, string]> = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let n = Math.max(1, Math.floor(num));
  let res = '';
  for (const [val, sym] of map) {
    while (n >= val) {
      res += sym;
      n -= val;
    }
  }
  return res;
}

function isWinAnsiEncodable(text: string): boolean {
  // Standard PDF WinAnsi accepts printable ASCII (0x20-0x7E) and Latin-1 Supplement (0xA0-0xFF) plus whitespace
  return /^[\t\n\r \x21-\x7E\xA0-\xFF]*$/.test(text);
}

// Render any Unicode text (e.g. Hindi/Devanagari/Symbols/Emojis) to crisp high-DPI PNG bytes for PDF embedding
async function renderUnicodeTextPng(
  text: string,
  options: {
    fontSize: number;
    colorHex: string;
    bold?: boolean;
    italic?: boolean;
    fontFamily?: 'sans' | 'serif' | 'mono';
    opacity?: number;
  }
): Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number }> {
  const scale = 3;
  const fSize = Math.max(7, options.fontSize || 12);
  const family =
    options.fontFamily === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : options.fontFamily === 'mono'
        ? '"Courier New", monospace'
        : 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const weight = options.bold ? '700 ' : '';
  const style = options.italic ? 'italic ' : '';

  const probe = document.createElement('canvas');
  const canvas = document.createElement('canvas');
  try {
    const pCtx = probe.getContext('2d');
    if (!pCtx) throw new Error('Canvas 2D unavailable.');
    pCtx.font = `${style}${weight}${fSize * scale}px ${family}`;
    const metrics = pCtx.measureText(text);
    const wPx = Math.max(16, Math.ceil(metrics.width + 12 * scale));
    const hPx = Math.max(16, Math.ceil(fSize * 1.45 * scale));

    canvas.width = wPx;
    canvas.height = hPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable.');

    ctx.clearRect(0, 0, wPx, hPx);
    ctx.font = `${style}${weight}${fSize * scale}px ${family}`;
    ctx.fillStyle = options.colorHex || '#172b4d';
    ctx.globalAlpha = options.opacity !== undefined ? Math.max(0.05, Math.min(1, options.opacity)) : 1;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 6 * scale, hPx / 2);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Unicode text raster failed'))), 'image/png');
    });
    return {
      pngBytes: new Uint8Array(await blob.arrayBuffer()),
      widthPt: wPx / scale,
      heightPt: hPx / scale,
    };
  } finally {
    releaseCanvas(canvas);
    releaseCanvas(probe);
  }
}

async function drawUnicodeSafeText(
  pdfDoc: PDFDocument,
  page: PDFPage,
  text: string,
  vectorFont: PDFFont,
  opts: {
    x: number;
    y: number;
    size: number;
    colorHex: string;
    opacity?: number;
    rotateDeg?: number;
    bold?: boolean;
    italic?: boolean;
    fontFamily?: 'sans' | 'serif' | 'mono';
    centerPivot?: { cx: number; cy: number };
  }
): Promise<void> {
  const { rgb, degrees } = await getPdfLib();
  const clean = text.replace(/\r/g, '');
  if (!clean) return;
  const rotDeg = opts.rotateDeg || 0;
  const [r, g, b] = hexToRgb01(opts.colorHex);

  if (isWinAnsiEncodable(clean)) {
    const tw = vectorFont.widthOfTextAtSize(clean, opts.size);
    const th = vectorFont.heightAtSize(opts.size);
    let drawX = opts.x;
    let drawY = opts.y;
    if (opts.centerPivot) {
      const rad = (rotDeg * Math.PI) / 180;
      const dx = tw / 2;
      const dy = th / 2;
      drawX = opts.centerPivot.cx - (dx * Math.cos(rad) - dy * Math.sin(rad));
      drawY = opts.centerPivot.cy - (dx * Math.sin(rad) + dy * Math.cos(rad));
    }
    page.drawText(clean, {
      x: drawX,
      y: drawY,
      size: opts.size,
      font: vectorFont,
      color: rgb(r, g, b),
      opacity: opts.opacity !== undefined ? opts.opacity : 1,
      ...(rotDeg !== 0 ? { rotate: degrees(rotDeg) } : {}),
    });
    return;
  }

  const rendered = await renderUnicodeTextPng(clean, {
    fontSize: opts.size,
    colorHex: opts.colorHex,
    bold: opts.bold,
    italic: opts.italic,
    fontFamily: opts.fontFamily,
    opacity: opts.opacity,
  });
  const pngImg = await pdfDoc.embedPng(rendered.pngBytes);
  const rad = (rotDeg * Math.PI) / 180;
  const offX = -6;
  const offY = -rendered.heightPt * 0.22;
  let drawX = opts.x + (offX * Math.cos(rad) - offY * Math.sin(rad));
  let drawY = opts.y + (offX * Math.sin(rad) + offY * Math.cos(rad));
  if (opts.centerPivot) {
    const dx = rendered.widthPt / 2;
    const dy = rendered.heightPt / 2;
    drawX = opts.centerPivot.cx - (dx * Math.cos(rad) - dy * Math.sin(rad));
    drawY = opts.centerPivot.cy - (dx * Math.sin(rad) + dy * Math.cos(rad));
  }
  page.drawImage(pngImg, {
    x: drawX,
    y: drawY,
    width: rendered.widthPt,
    height: rendered.heightPt,
    ...(rotDeg !== 0 ? { rotate: degrees(rotDeg) } : {}),
  });
}

// 5. Rotate PDF Pages (Supports Ranges, Orientation Filtering & Per-Page Overrides)
export async function rotatePdfPages(
  file: File,
  rotationAngle: number, // 90, 180, 270
  pageRange: 'all' | 'odd' | 'even' | 'landscape' | 'portrait' | number[] = 'all',
  perPageOverrides?: Record<number, number>
): Promise<Uint8Array> {
  const normAngle = (((rotationAngle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const hasOverrides = Boolean(perPageOverrides && Object.keys(perPageOverrides).length > 0);

  // Tier 1: Native QPDF WASM Rotation inside Web Worker
  if (
    !hasOverrides &&
    (normAngle === 90 || normAngle === 180 || normAngle === 270) &&
    (pageRange === 'all' || (Array.isArray(pageRange) && pageRange.length > 0)) &&
    canUseQpdfWasmForBytes(file.size)
  ) {
    try {
      const pageSpec = pageRange === 'all' ? '1-z' : pageRange.join(',');
      return await runQpdfRotateWasm(file, normAngle, pageSpec);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 2: Background Module Web Worker (handles odd/even/landscape/portrait & perPageOverrides off main thread)
  if (isHeavyPdfWorkerAvailable()) {
    try {
      const buf = await runInHeavyPdfWorker<ArrayBuffer>((id) => ({
        id,
        kind: 'rotate-pages',
        file,
        rotationAngle,
        pageRange,
        perPageOverrides,
      }));
      return new Uint8Array(buf);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  const { PDFDocument, degrees } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  let fileBytes: ArrayBuffer | null = await readyFile.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  fileBytes = null; // Free raw input buffer immediately after parsing
  const pages = pdfDoc.getPages();

  for (let idx = 0; idx < pages.length; idx++) {
    const page = pages[idx];
    const pageNum = idx + 1;
    const currentRotation = page.getRotation().angle || 0;

    if (perPageOverrides && Object.keys(perPageOverrides).length > 0) {
      const override = perPageOverrides[pageNum];
      if (override && override % 360 !== 0) {
        page.setRotation(degrees((((currentRotation + override) % 360) + 360) % 360));
      }
      if ((idx + 1) % 60 === 0) await yieldToMain();
      continue;
    }

    let shouldRotate = false;
    if (pageRange === 'all') {
      shouldRotate = true;
    } else if (pageRange === 'odd') {
      shouldRotate = pageNum % 2 !== 0;
    } else if (pageRange === 'even') {
      shouldRotate = pageNum % 2 === 0;
    } else if (pageRange === 'landscape' || pageRange === 'portrait') {
      const { width, height } = page.getSize();
      const swapped = Math.abs(currentRotation) % 180 === 90;
      const effW = swapped ? height : width;
      const effH = swapped ? width : height;
      shouldRotate = pageRange === 'landscape' ? effW > effH : effH >= effW;
    } else if (Array.isArray(pageRange)) {
      shouldRotate = pageRange.includes(pageNum);
    }

    if (shouldRotate) {
      page.setRotation(degrees((((currentRotation + rotationAngle) % 360) + 360) % 360));
    }
    if ((idx + 1) % 60 === 0) await yieldToMain();
  }

  return await pdfDoc.save({ useObjectStreams: true });
}

// 6. Watermark PDF (Lazy-loaded Dedicated Heavy Engine + Isolated Watermark Worker + Disk-Backed Blob Streaming)
export async function watermarkPdfFile(
  file: File,
  watermarkText: string,
  options?: WatermarkPdfOptions
): Promise<Blob> {
  const { watermarkPdfFileEngine } = await import('./heavyEngines/watermarkEngine');
  return watermarkPdfFileEngine(file, watermarkText, options);
}

// 7. Add Page Numbers to PDF (6 Positions, 5 Number Styles, Margin Control & Page Range)
export async function addPageNumbersToPdf(
  file: File,
  position:
    | 'bottom-center'
    | 'bottom-right'
    | 'bottom-left'
    | 'top-center'
    | 'top-right'
    | 'top-left' = 'bottom-center',
  startingNumber = 1,
  options?: {
    format?: 'page-n-of-total' | 'n-only' | 'dash-n-dash' | 'page-n' | 'roman';
    fontSize?: number;
    skipFirstPage?: boolean;
    color?: string;
    marginPreset?: 'compact' | 'normal' | 'wide';
    pageRange?: string;
  }
): Promise<Uint8Array> {
  const { PDFDocument, rgb, degrees, StandardFonts } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const fileBytes = await readyFile.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pages = pdfDoc.getPages();
  const total = pages.length;
  const format = options?.format || 'page-n-of-total';
  const fontSize = Math.max(7, Math.min(26, options?.fontSize || 10));
  const skipFirst = !!options?.skipFirstPage;
  const [r, g, b] = hexToRgb01(options?.color || '#334155', [0.2, 0.25, 0.33]);
  const marginX = options?.marginPreset === 'compact' ? 22 : options?.marginPreset === 'wide' ? 46 : 32;
  const marginY = options?.marginPreset === 'compact' ? 16 : options?.marginPreset === 'wide' ? 40 : 26;

  const allowedPages =
    options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(options.pageRange, total))
      : null;

  pages.forEach((page, idx) => {
    const pOneBased = idx + 1;
    if (skipFirst && idx === 0) return;
    if (allowedPages && !allowedPages.has(pOneBased)) return;

    const box = page.getCropBox() || page.getMediaBox();
    const cx = box.x || 0;
    const cy = box.y || 0;
    const bw = box.width || page.getSize().width;
    const bh = box.height || page.getSize().height;
    const rot = ((((Math.round((page.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
    const visW = rot === 90 || rot === 270 ? bh : bw;
    const visH = rot === 90 || rot === 270 ? bw : bh;

    const displayNum = startingNumber + idx - (skipFirst ? 1 : 0);
    const totalDisplay = total + startingNumber - 1 - (skipFirst ? 1 : 0);

    let text = `Page ${displayNum} of ${Math.max(displayNum, totalDisplay)}`;
    if (format === 'n-only') {
      text = `${displayNum}`;
    } else if (format === 'dash-n-dash') {
      text = `- ${displayNum} -`;
    } else if (format === 'page-n') {
      text = `Page ${displayNum}`;
    } else if (format === 'roman') {
      text = toRomanNumeral(displayNum);
    }

    const textWidth = font.widthOfTextAtSize(text, fontSize);
    let vx = Math.max(8, (visW - textWidth) / 2);
    let vy = Math.min(visH - fontSize, marginY);

    if (position.startsWith('top')) {
      vy = Math.max(marginY, visH - marginY - fontSize * 0.85);
    }
    if (position.endsWith('right')) {
      vx = Math.max(marginX, visW - textWidth - marginX);
    } else if (position.endsWith('left')) {
      vx = marginX;
    }

    // Map visual coordinates (vx, vy) into PDF user-space accounting for CropBox origin & /Rotate
    let ux = cx + vx;
    let uy = cy + vy;
    if (rot === 90) {
      ux = cx + bw - vy;
      uy = cy + vx;
    } else if (rot === 180) {
      ux = cx + bw - vx;
      uy = cy + bh - vy;
    } else if (rot === 270) {
      ux = cx + vy;
      uy = cy + bh - vx;
    }

    page.drawText(text, {
      x: ux,
      y: uy,
      size: fontSize,
      font,
      rotate: degrees(rot),
      color: rgb(r, g, b),
    });
  });

  return await pdfDoc.save();
}

interface PdfLibVisualGeo {
  cx: number;
  cy: number;
  bw: number;
  bh: number;
  rot: number;
  visW: number;
  visH: number;
}

function getPdfLibVisualGeo(page: PDFPage): PdfLibVisualGeo {
  const box = page.getCropBox() || page.getMediaBox();
  const rawSz = page.getSize();
  const cx = box.x || 0;
  const cy = box.y || 0;
  const bw = box.width || rawSz.width || 595.28;
  const bh = box.height || rawSz.height || 841.89;
  const rot = ((((Math.round((page.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
  return {
    cx,
    cy,
    bw,
    bh,
    rot,
    visW: rot === 90 || rot === 270 ? bh : bw,
    visH: rot === 90 || rot === 270 ? bw : bh,
  };
}

function mapVisualPt(geo: PdfLibVisualGeo, vx: number, vy: number): { x: number; y: number } {
  if (geo.rot === 90) return { x: geo.cx + geo.bw - vy, y: geo.cy + vx };
  if (geo.rot === 180) return { x: geo.cx + geo.bw - vx, y: geo.cy + geo.bh - vy };
  if (geo.rot === 270) return { x: geo.cx + vy, y: geo.cy + geo.bh - vx };
  return { x: geo.cx + vx, y: geo.cy + vy };
}

// 7b. Dedicated Header & Footer Stamping Engine (Supports {page}, {pages}, {date}, Left/Center/Right, Divider, Unicode & CropBox/Rotate)
export async function addHeaderFooterToPdf(
  file: File,
  options: {
    headerText?: string;
    footerText?: string;
    headerAlign?: 'left' | 'center' | 'right';
    footerAlign?: 'left' | 'center' | 'right';
    includePageNumber?: boolean;
    pageNumberPlacement?: 'footer-right' | 'footer-center' | 'header-right' | 'none';
    includeDate?: boolean;
    showDividerLine?: boolean;
    fontSize?: number;
    color?: string;
    marginPreset?: 'compact' | 'normal' | 'wide';
    skipFirstPage?: boolean;
    pageRange?: string;
  }
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const fileBytes = await readyFile.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = pdfDoc.getPages();
  const total = pages.length;
  const fSize = Math.max(7, Math.min(20, options.fontSize || 9.5));
  const colorHex = options.color || '#1e293b';
  const [r, g, b] = hexToRgb01(colorHex, [0.12, 0.16, 0.23]);
  const marginY = options.marginPreset === 'compact' ? 18 : options.marginPreset === 'wide' ? 38 : 26;
  const marginX = 32;
  const dateStr = new Date().toLocaleDateString();

  const allowedPages =
    options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(options.pageRange, total))
      : null;

  const formatTokens = (raw: string, pNum: number) =>
    raw
      .replace(/\{page\}/gi, String(pNum))
      .replace(/\{pages\}|\{total\}/gi, String(total))
      .replace(/\{date\}/gi, dateStr);

  for (let idx = 0; idx < pages.length; idx++) {
    const pNum = idx + 1;
    if (options.skipFirstPage && idx === 0) continue;
    if (allowedPages && !allowedPages.has(pNum)) continue;

    const page = pages[idx];
    const geo = getPdfLibVisualGeo(page);
    const width = geo.visW;
    const height = geo.visH;
    const headerStr = formatTokens(options.headerText || '', pNum).trim();
    const footerStr = formatTokens(options.footerText || '', pNum).trim();
    const pageNumStr = options.includePageNumber ? `Page ${pNum} of ${total}` : '';

    const measureApprox = (txt: string, fn: PDFFont) =>
      isWinAnsiEncodable(txt) ? fn.widthOfTextAtSize(txt, fSize) : txt.length * fSize * 0.56;

    const computeX = (txt: string, fn: PDFFont, align: 'left' | 'center' | 'right') => {
      const tw = measureApprox(txt, fn);
      if (align === 'right') return Math.max(marginX, width - tw - marginX);
      if (align === 'center') return Math.max(marginX, (width - tw) / 2);
      return marginX;
    };

    const topY = height - marginY - fSize * 0.35;
    if (headerStr) {
      const hx = computeX(headerStr, boldFont, options.headerAlign || 'left');
      const pt = mapVisualPt(geo, hx, topY);
      await drawUnicodeSafeText(pdfDoc, page, headerStr, boldFont, {
        x: pt.x,
        y: pt.y,
        size: fSize,
        colorHex,
        bold: true,
        rotateDeg: geo.rot,
      });
    }
    if (options.includeDate && (!headerStr || options.headerAlign !== 'right')) {
      const dx = computeX(dateStr, font, 'right');
      const pt = mapVisualPt(geo, dx, topY);
      await drawUnicodeSafeText(pdfDoc, page, dateStr, font, {
        x: pt.x,
        y: pt.y,
        size: Math.max(7.5, fSize - 0.5),
        colorHex,
        opacity: 0.78,
        rotateDeg: geo.rot,
      });
    }
    if (pageNumStr && options.pageNumberPlacement === 'header-right') {
      const px = computeX(pageNumStr, font, 'right');
      const pt = mapVisualPt(geo, px, topY);
      await drawUnicodeSafeText(pdfDoc, page, pageNumStr, font, {
        x: pt.x,
        y: pt.y,
        size: fSize,
        colorHex,
        rotateDeg: geo.rot,
      });
    }

    if (options.showDividerLine && (headerStr || options.includeDate || options.pageNumberPlacement === 'header-right')) {
      page.drawLine({
        start: mapVisualPt(geo, marginX, topY - 6),
        end: mapVisualPt(geo, width - marginX, topY - 6),
        thickness: 0.6,
        color: rgb(r, g, b),
        opacity: 0.35,
      });
    }

    const botY = marginY;
    if (footerStr) {
      const fx = computeX(footerStr, font, options.footerAlign || 'left');
      const pt = mapVisualPt(geo, fx, botY);
      await drawUnicodeSafeText(pdfDoc, page, footerStr, font, {
        x: pt.x,
        y: pt.y,
        size: fSize,
        colorHex,
        rotateDeg: geo.rot,
      });
    }
    if (pageNumStr && (options.pageNumberPlacement === 'footer-right' || options.pageNumberPlacement === 'footer-center')) {
      const align = options.pageNumberPlacement === 'footer-center' ? 'center' : 'right';
      const px = computeX(pageNumStr, font, align);
      const pt = mapVisualPt(geo, px, botY);
      await drawUnicodeSafeText(pdfDoc, page, pageNumStr, font, {
        x: pt.x,
        y: pt.y,
        size: fSize,
        colorHex,
        rotateDeg: geo.rot,
      });
    }

    if (options.showDividerLine && (footerStr || (pageNumStr && options.pageNumberPlacement !== 'none' && options.pageNumberPlacement !== 'header-right'))) {
      page.drawLine({
        start: mapVisualPt(geo, marginX, botY + fSize + 5),
        end: mapVisualPt(geo, width - marginX, botY + fSize + 5),
        thickness: 0.6,
        color: rgb(r, g, b),
        opacity: 0.35,
      });
    }
  }

  return await pdfDoc.save();
}

// Helper: Normalize any image file or byte buffer into clean JPEG or PNG bytes for PDF embedding
async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to encode blob to data URL.'));
    reader.readAsDataURL(blob);
  });
}

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua)) return true;
  // iPadOS 13+ desktop UA detection
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

async function normalizeImageBytesForPdf(
  input: File | Uint8Array,
  mimeHint = ''
): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg'; dataUrl: string }> {
  const rawBytes = input instanceof File ? new Uint8Array(await input.arrayBuffer()) : input;
  const mime = (input instanceof File ? input.type : mimeHint).toLowerCase();

  const isJpegMagic =
    rawBytes.length >= 3 && rawBytes[0] === 0xff && rawBytes[1] === 0xd8 && rawBytes[2] === 0xff;
  const isPngMagic =
    rawBytes.length >= 4 &&
    rawBytes[0] === 0x89 &&
    rawBytes[1] === 0x50 &&
    rawBytes[2] === 0x4e &&
    rawBytes[3] === 0x47;

  // Always decode through browser Image + Canvas to resolve EXIF orientation, WebP, GIF, BMP, SVG, or CMYK quirks
  const blob = new Blob([rawBytes as unknown as BlobPart], {
    type: mime || (isPngMagic ? 'image/png' : isJpegMagic ? 'image/jpeg' : 'image/png'),
  });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = objectUrl;
    });

    const isMobNorm = isMobileDevice();
    let w = Math.max(1, img.naturalWidth || img.width || 1200);
    let h = Math.max(1, img.naturalHeight || img.height || 900);
    // Upscale vector SVGs without pixel raster blur & clamp extreme phone megapixel bitmaps safely
    if (mime.includes('svg') && Math.max(w, h) < 1600) {
      const s = 1600 / Math.max(w, h);
      w = Math.round(w * s);
      h = Math.round(h * s);
    }
    const clamped = clampCanvasDimensions(w, h, {
      maxSide: isMobNorm ? 2400 : 3600,
      maxPixels: isMobNorm ? 4_200_000 : 10_000_000,
    });
    w = clamped.width;
    h = clamped.height;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable');

      const preserveAlpha = isPngMagic || mime.includes('png') || mime.includes('webp') || mime.includes('svg') || mime.includes('gif');
      if (!preserveAlpha) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);

      const outMime = preserveAlpha ? 'image/png' : 'image/jpeg';
      const outBlob = await canvasToBlobAsync(canvas, outMime, 0.92);
      const outBytes = new Uint8Array(await outBlob.arrayBuffer());
      const dataUrl = await blobToDataUrl(outBlob);
      return { bytes: outBytes, kind: preserveAlpha ? 'png' : 'jpg', dataUrl };
    } finally {
      releaseCanvas(canvas);
    }
  } catch {
    if (isPngMagic || isJpegMagic) {
      const fallbackMime = isPngMagic ? 'image/png' : 'image/jpeg';
      const dataUrl = await blobToDataUrl(new Blob([rawBytes as unknown as BlobPart], { type: fallbackMime }));
      return { bytes: rawBytes, kind: isPngMagic ? 'png' : 'jpg', dataUrl };
    }
    throw new Error('Unsupported or corrupted image file.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Helper: Apply document scanner enhancement filters to an image file (with local adaptive shadow removal)
async function applyScanFilterToImageBytes(
  file: File,
  scanFilter: 'original' | 'magic' | 'bw' | 'grayscale',
  jpegQuality = 0.9
): Promise<{ bytes: Uint8Array; kind: 'jpg' | 'png' }> {
  const img = await loadImageFromFile(file);
  const isMobScan = isMobileDevice();
  const maxDim = isMobScan ? 1800 : 2400;
  const clamped = clampCanvasDimensions(img.width || 1, img.height || 1, {
    maxSide: maxDim,
    maxPixels: isMobScan ? 2_800_000 : 5_600_000,
  });
  const w = clamped.width;
  const h = clamped.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: scanFilter !== 'original' });
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);

    if (scanFilter !== 'original') {
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      const totalPx = w * h;
      const lumArr = new Float32Array(totalPx);
      for (let p = 0, i = 0; p < totalPx; p++, i += 4) {
        lumArr[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }

      // Integral image for fast illumination-compensated scan cleanup ('bw' and 'magic')
      let integral: Float64Array | null = null;
      if (scanFilter === 'bw' || scanFilter === 'magic') {
        integral = new Float64Array((w + 1) * (h + 1));
        const stride = w + 1;
        for (let y = 1; y <= h; y++) {
          let rowSum = 0;
          const lumRowOff = (y - 1) * w;
          const intRowOff = y * stride;
          const prevRowOff = (y - 1) * stride;
          for (let x = 1; x <= w; x++) {
            rowSum += lumArr[lumRowOff + x - 1];
            integral[intRowOff + x] = integral[prevRowOff + x] + rowSum;
          }
        }
      }

      const radius = Math.max(12, Math.round(Math.min(w, h) / 28));
      const stride = w + 1;

      for (let y = 0; y < h; y++) {
        const y1 = Math.max(0, y - radius);
        const y2 = Math.min(h - 1, y + radius);
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          const i = p * 4;
          const lum = lumArr[p];

          if (scanFilter === 'grayscale') {
            const c = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.18 + 134)));
            d[i] = c;
            d[i + 1] = c;
            d[i + 2] = c;
          } else if (integral) {
            const x1 = Math.max(0, x - radius);
            const x2 = Math.min(w - 1, x + radius);
            const area = (x2 - x1 + 1) * (y2 - y1 + 1);
            const localMean =
              (integral[(y2 + 1) * stride + (x2 + 1)] -
                integral[y1 * stride + (x2 + 1)] -
                integral[(y2 + 1) * stride + x1] +
                integral[y1 * stride + x1]) /
              Math.max(1, area);

            if (scanFilter === 'bw') {
              // Bradley-Roth adaptive threshold handles camera shadows cleanly while preserving anti-aliased edges
              const val = lum < localMean * 0.87 ? 0 : lum < localMean * 0.93 ? Math.round(((lum - localMean * 0.87) / Math.max(1, localMean * 0.06)) * 255) : 255;
              d[i] = val;
              d[i + 1] = val;
              d[i + 2] = val;
            } else {
              // Magic color scan: normalize paper illumination toward pure white while keeping crisp colored ink & highlights
              const r = d[i];
              const g = d[i + 1];
              const b = d[i + 2];
              const chroma = Math.max(r, g, b) - Math.min(r, g, b);
              const isNeutralPaper = chroma < 34 && lum >= localMean * 0.92 && lum > 110;
              if (isNeutralPaper) {
                d[i] = 255;
                d[i + 1] = 255;
                d[i + 2] = 255;
              } else {
                const paperGain = 248 / Math.max(130, localMean * 1.05);
                const nr = Math.min(255, Math.round(r * paperGain));
                const ng = Math.min(255, Math.round(g * paperGain));
                const nb = Math.min(255, Math.round(b * paperGain));
                d[i] = Math.max(0, Math.min(255, Math.round((nr - 128) * 1.24 + 122)));
                d[i + 1] = Math.max(0, Math.min(255, Math.round((ng - 128) * 1.24 + 122)));
                d[i + 2] = Math.max(0, Math.min(255, Math.round((nb - 128) * 1.24 + 122)));
              }
            }
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const jpgBlob = await canvasToBlobAsync(
      canvas,
      'image/jpeg',
      Math.max(0.55, Math.min(0.98, jpegQuality))
    );
    return { bytes: new Uint8Array(await jpgBlob.arrayBuffer()), kind: 'jpg' };
  } finally {
    releaseCanvas(canvas);
  }
}

// 8. Convert Images (JPG/PNG/WebP/GIF/BMP/SVG) to PDF with page sizing, margins & scan filters
export async function imagesToPdf(
  files: File[],
  options?: {
    orientation?: 'portrait' | 'landscape' | 'auto';
    pageSize?: 'a4' | 'letter' | 'fit';
    margin?: 'none' | 'small' | 'normal';
    scanFilter?: 'original' | 'magic' | 'bw' | 'grayscale';
    jpegQuality?: number;
  }
): Promise<Uint8Array> {
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });
  try {
    const { PDFDocument } = await getPdfLib();
    const pdfDoc = await PDFDocument.create();
    const orientation = options?.orientation || 'auto';
    const pageSize = options?.pageSize || 'a4';
    const marginOption = options?.margin || 'small';
    const scanFilter = options?.scanFilter || 'original';

    const marginPoints = marginOption === 'none' ? 0 : marginOption === 'small' ? 24 : 48;

    // Standard sizes in points: A4 is 595.28 x 841.89, Letter is 612 x 792
    const standardWidth = pageSize === 'letter' ? 612 : 595.28;
    const standardHeight = pageSize === 'letter' ? 792 : 841.89;

    for (let i = 0; i < files.length; i++) {
      if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
      const file = files[i];
      const normalized =
        scanFilter !== 'original' || (options?.jpegQuality && options.jpegQuality < 0.9)
          ? await applyScanFilterToImageBytes(file, scanFilter, options?.jpegQuality ?? 0.9)
          : await normalizeImageBytesForPdf(file);
      if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);

      let embeddedImg;
      try {
        embeddedImg =
          normalized.kind === 'png'
            ? await pdfDoc.embedPng(normalized.bytes)
            : await pdfDoc.embedJpg(normalized.bytes);
      } catch {
        embeddedImg =
          normalized.kind === 'png'
            ? await pdfDoc.embedJpg(normalized.bytes)
            : await pdfDoc.embedPng(normalized.bytes);
      }

      const imgWidth = embeddedImg.width;
      const imgHeight = embeddedImg.height;

      if (pageSize === 'fit') {
        const page = pdfDoc.addPage([imgWidth, imgHeight]);
        page.drawImage(embeddedImg, { x: 0, y: 0, width: imgWidth, height: imgHeight });
        await yieldToMain();
        continue;
      }

      let targetPageWidth = standardWidth;
      let targetPageHeight = standardHeight;

      if (orientation === 'landscape' || (orientation === 'auto' && imgWidth > imgHeight)) {
        targetPageWidth = standardHeight;
        targetPageHeight = standardWidth;
      }

      const printableWidth = targetPageWidth - marginPoints * 2;
      const printableHeight = targetPageHeight - marginPoints * 2;

      const scale = Math.min(printableWidth / imgWidth, printableHeight / imgHeight);
      const scaledWidth = imgWidth * scale;
      const scaledHeight = imgHeight * scale;

      const x = marginPoints + (printableWidth - scaledWidth) / 2;
      const y = marginPoints + (printableHeight - scaledHeight) / 2;

      const page = pdfDoc.addPage([targetPageWidth, targetPageHeight]);
      page.drawImage(embeddedImg, {
        x,
        y,
        width: scaledWidth,
        height: scaledHeight,
      });
      await yieldToMain();
    }

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    return await pdfDoc.save();
  } finally {
    unregisterCancel();
  }
}

export async function imagesToPdfUltraScale(
  files: File[],
  options?: import('./heavyEngines/ultraScaleImagesToPdfEngine').UltraImagesToPdfOptions
): Promise<import('./heavyEngines/ultraScaleImagesToPdfEngine').UltraImagesToPdfResult> {
  const m = await import('./heavyEngines/ultraScaleImagesToPdfEngine');
  return m.runUltraScaleImagesToPdfEngine(files, options);
}


// 9. Crop PDF Margins (Origin-Safe, Rotation-Aware, Sets CropBox + MediaBox + Optional Page Range)
export async function cropPdfFile(
  file: File,
  marginPercentOrOptions:
    | number
    | { top?: number; bottom?: number; left?: number; right?: number; pageRange?: string }
): Promise<Uint8Array> {
  const { PDFDocument, PDFName } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const fileBytes = await readyFile.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const total = pages.length;

  const pageRangeStr =
    typeof marginPercentOrOptions === 'object' ? marginPercentOrOptions.pageRange : undefined;
  const targetSet =
    pageRangeStr && pageRangeStr.trim() && pageRangeStr.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(pageRangeStr, total))
      : null;

  pages.forEach((page, idx) => {
    if (targetSet && !targetSet.has(idx + 1)) return;

    const rawBox = page.getCropBox() || page.getMediaBox();
    const bx = Math.min(rawBox.x, rawBox.x + rawBox.width);
    const by = Math.min(rawBox.y, rawBox.y + rawBox.height);
    const bw = Math.abs(rawBox.width) || 612;
    const bh = Math.abs(rawBox.height) || 792;
    const rot = ((((Math.round((page.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);

    let visualTop = 0;
    let visualBottom = 0;
    let visualLeft = 0;
    let visualRight = 0;

    if (typeof marginPercentOrOptions === 'number') {
      visualTop = marginPercentOrOptions;
      visualBottom = marginPercentOrOptions;
      visualLeft = marginPercentOrOptions;
      visualRight = marginPercentOrOptions;
    } else {
      visualTop = marginPercentOrOptions.top || 0;
      visualBottom = marginPercentOrOptions.bottom || 0;
      visualLeft = marginPercentOrOptions.left || 0;
      visualRight = marginPercentOrOptions.right || 0;
    }

    visualTop = Math.max(0, Math.min(47, visualTop));
    visualBottom = Math.max(0, Math.min(47, visualBottom));
    visualLeft = Math.max(0, Math.min(47, visualLeft));
    visualRight = Math.max(0, Math.min(47, visualRight));
    if (visualLeft + visualRight > 94) {
      const k = 94 / (visualLeft + visualRight);
      visualLeft *= k;
      visualRight *= k;
    }
    if (visualTop + visualBottom > 94) {
      const k = 94 / (visualTop + visualBottom);
      visualTop *= k;
      visualBottom *= k;
    }

    // Map visual edges to PDF unrotated box edges depending on page rotation
    let pctTop = visualTop;
    let pctBottom = visualBottom;
    let pctLeft = visualLeft;
    let pctRight = visualRight;
    if (rot === 90) {
      pctLeft = visualTop;
      pctTop = visualRight;
      pctRight = visualBottom;
      pctBottom = visualLeft;
    } else if (rot === 180) {
      pctTop = visualBottom;
      pctBottom = visualTop;
      pctLeft = visualRight;
      pctRight = visualLeft;
    } else if (rot === 270) {
      pctRight = visualTop;
      pctBottom = visualRight;
      pctLeft = visualBottom;
      pctTop = visualLeft;
    }

    const insetTop = (bh * pctTop) / 100;
    const insetBottom = (bh * pctBottom) / 100;
    const insetLeft = (bw * pctLeft) / 100;
    const insetRight = (bw * pctRight) / 100;

    const newX = bx + insetLeft;
    const newY = by + insetBottom;
    const newWidth = Math.max(24, bw - insetLeft - insetRight);
    const newHeight = Math.max(24, bh - insetTop - insetBottom);

    page.setCropBox(newX, newY, newWidth, newHeight);
    page.setMediaBox(newX, newY, newWidth, newHeight);
    // Remove stale TrimBox/BleedBox/ArtBox so viewers never clip or show old bounds
    page.node.delete(PDFName.of('TrimBox'));
    page.node.delete(PDFName.of('BleedBox'));
    page.node.delete(PDFName.of('ArtBox'));
  });

  return await pdfDoc.save();
}

// 10. Extract Structured Text & Coordinate Columns from PDF (Per Page via PDF.js)
export interface ExtractedPdfCell {
  x: number;
  w: number;
  text: string;
  fontSize: number;
  isBold?: boolean;
}

export interface ExtractedPdfRow {
  y: number;
  text: string;
  cells: ExtractedPdfCell[];
  fontSize: number;
  isBold?: boolean;
  isHeading?: boolean;
  isList?: boolean;
}

export interface ExtractedPdfPage {
  pageNumber: number;
  width?: number;
  height?: number;
  text: string;
  lines: string[];
  rows?: ExtractedPdfRow[];
}

export async function getPdfPagesContent(
  file: File,
  pageRange?: string,
  onProgress?: (done: number, total: number) => void
): Promise<ExtractedPdfPage[]> {
  const pdfjsLib = await getPdfJs();
  const pages: ExtractedPdfPage[] = [];

  let cleanupPdf: (() => Promise<void>) | null = null;
  try {
    const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
    const pdf = opened.pdf;
    cleanupPdf = opened.cleanup;
    const targetPages = parsePageRangeList(pageRange, pdf.numPages);

    for (let idx = 0; idx < targetPages.length; idx++) {
      const i = targetPages[idx];
      const page = await pdf.getPage(i);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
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

          if (!lineMap.has(bucket)) lineMap.set(bucket, []);
          lineMap.get(bucket)!.push({ x, y, w, fontSize, isBold, str });
        }

        const sortedBuckets = Array.from(lineMap.keys()).sort((a, b) => b - a);
        const allSizes = sortedBuckets.flatMap((b) => lineMap.get(b)!.map((it) => it.fontSize)).sort((a, b) => a - b);
        const medianFontSize = allSizes.length > 0 ? allSizes[Math.floor(allSizes.length / 2)] : 11;

        const rows: ExtractedPdfRow[] = [];
        const lines: string[] = [];

        for (const bucket of sortedBuckets) {
          const rowItems = lineMap.get(bucket)!.sort((a, b) => a.x - b.x);
          const cells: ExtractedPdfCell[] = [];

          for (const it of rowItems) {
            const prev = cells[cells.length - 1];
            if (prev) {
              const gap = it.x - (prev.x + prev.w);
              const columnSplitThreshold = Math.max(10, prev.fontSize * 1.15);
              if (gap <= columnSplitThreshold) {
                const needsSpace = gap > Math.max(1.2, prev.fontSize * 0.16) && !prev.text.endsWith(' ') && !it.str.startsWith(' ');
                prev.text = `${prev.text}${needsSpace ? ' ' : ''}${it.str}`.replace(/\s+/g, ' ').trim();
                prev.w = Math.max(prev.w, it.x + it.w - prev.x);
                prev.fontSize = Math.max(prev.fontSize, it.fontSize);
                prev.isBold = prev.isBold || it.isBold;
                continue;
              }
            }
            cells.push({
              x: it.x,
              w: it.w,
              text: it.str.trim(),
              fontSize: it.fontSize,
              isBold: it.isBold,
            });
          }

          const cleanCells = cells.filter((c) => c.text.length > 0);
          if (cleanCells.length === 0) continue;

          const rowText = cleanCells.map((c) => c.text).join(cleanCells.length > 1 ? '  ' : ' ').trim();
          const maxFont = Math.max(...cleanCells.map((c) => c.fontSize));
          const rowBold = cleanCells.every((c) => c.isBold);
          const isList = /^([•●▪◦\-*]|\d+[.)])\s+/.test(rowText);
          const isHeading =
            cleanCells.length === 1 &&
            !isList &&
            rowText.length <= 95 &&
            (maxFont >= medianFontSize * 1.2 ||
              (rowBold && rowText.length <= 65 && !/[.,;]$/.test(rowText)) ||
              (rowText === rowText.toUpperCase() && /[A-Z]{3,}/.test(rowText) && rowText.length <= 55));

          rows.push({
            y: bucket,
            text: rowText,
            cells: cleanCells,
            fontSize: maxFont,
            isBold: rowBold,
            isHeading,
            isList,
          });
          lines.push(rowText);
        }

        const pageText = lines.join('\n').trim();
        pages.push({
          pageNumber: i,
          width: viewport.width,
          height: viewport.height,
          text: pageText,
          lines,
          rows,
        });
      } finally {
        cleanupPdfJsPage(page);
      }
      if ((idx + 1) % 5 === 0 || idx === targetPages.length - 1) {
        onProgress?.(idx + 1, targetPages.length);
      }
      if ((idx + 1) % 10 === 0) await yieldToMain();
    }
  } catch (err) {
    console.warn('PDF.js structured page extraction fallback', err);
  } finally {
    if (cleanupPdf) await cleanupPdf();
  }

  if (pages.length > 0) {
    return pages;
  }

  // Fallback: parse text literals from PDF content stream (bounded on huge files to prevent UTF-16 heap blowup)
  const fallbackSlice = file.size > 60 * 1024 * 1024 ? file.slice(0, 25 * 1024 * 1024) : file;
  const buffer = await fallbackSlice.arrayBuffer();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const rawText = decoder.decode(buffer);

  const matchedLines: string[] = [];
  const regex = /\(([^()]{2,})\)\s*T[jJ]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawText)) !== null) {
    if (match[1] && match[1].trim().length > 0) {
      const cleaned = match[1]
        .replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)))
        .replace(/\\([()\\])/g, '$1')
        .trim();
      if (cleaned) matchedLines.push(cleaned);
    }
  }

  if (matchedLines.length > 0) {
    return [{
      pageNumber: 1,
      text: matchedLines.join('\n'),
      lines: matchedLines,
      rows: matchedLines.map((l, idx) => ({
        y: 750 - idx * 14,
        text: l,
        cells: [{ x: 40, w: 300, text: l, fontSize: 11 }],
        fontSize: 11,
      })),
    }];
  }

  return [{
    pageNumber: 1,
    text: '',
    lines: [],
    rows: [],
  }];
}

function escapeXmlChars(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isPageScannedOrBrokenText(page: ExtractedPdfPage): boolean {
  const trimmed = page.text.trim();
  if (!trimmed) return true;
  const replacementOrControl = (trimmed.match(/[\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;
  if (replacementOrControl > 2 || replacementOrControl / Math.max(1, trimmed.length) > 0.08) {
    return true;
  }
  const realLetters = (
    trimmed.match(/[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u4E00-\u9FFF\u3040-\u30FF]/g) || []
  ).length;
  return realLetters < 18;
}

function countMeaningfulChars(text: string): number {
  return (
    text.match(/[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u4E00-\u9FFF\u3040-\u30FF]/g) || []
  ).length;
}

// Helper: Run real Tesseract.js OCR across scanned/image PDF pages
async function ocrScannedPdfPages(
  file: File,
  pageNumbers: number[],
  options?: {
    language?: string;
    preprocess?: OcrPreprocessMode;
    layoutMode?: OcrLayoutMode;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{
  textByPage: Map<number, string>;
  averageConfidence: number | null;
}> {
  const pdfjsLib = await getPdfJs();
  const textByPage = new Map<number, string>();
  if (pageNumbers.length === 0) return { textByPage, averageConfidence: null };

  const lang = options?.language || 'eng';
  const preprocess = options?.preprocess || 'auto';
  const layoutMode = options?.layoutMode || 'auto';
  options?.onProgress?.(12, `Initializing OCR engine (${lang.toUpperCase()}) for ${pageNumbers.length} page(s)...`);

  const { pdf: pdfJsDoc, cleanup: cleanupPdf } = await openPdfJsDocumentFromFile(pdfjsLib, file);
  const { createWorker, OEM, PSM } = await import('tesseract.js');

  const mobile = isLowMemoryMobileDevice();
  const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  // Bounded parallel worker pool: up to 2 workers on desktop when >= 3 pages (2x faster while keeping RAM safe!)
  const workerCount = !mobile && pageNumbers.length >= 3 && hw >= 4 ? 2 : 1;
  const psmVal = resolveTesseractPsm(layoutMode, PSM as unknown as Record<string, string>);
  let completedPages = 0;
  let activePageNumber = pageNumbers[0] || 1;

  const workers: Array<Awaited<ReturnType<typeof createWorker>>> = [];
  const confidenceScores: number[] = [];
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    for (const wk of workers) {
      void wk.terminate().catch(() => {});
    }
  });

  try {
    for (let w = 0; w < workerCount; w++) {
      if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
      const wk = await createWorker(lang, OEM.LSTM_ONLY, {
        logger:
          w === 0
            ? (m) => {
                if (cancelled) return;
                if (
                  (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') &&
                  typeof m.progress === 'number'
                ) {
                  options?.onProgress?.(
                    12 + Math.round(m.progress * 3),
                    `Loading OCR engine core (${Math.round(m.progress * 100)}%)...`
                  );
                } else if (m.status === 'loading language traineddata' && typeof m.progress === 'number') {
                  options?.onProgress?.(
                    15 + Math.round(m.progress * 8),
                    `Downloading ${lang.toUpperCase()} OCR language pack (${Math.round(m.progress * 100)}%)...`
                  );
                } else if (m.status === 'recognizing text' && typeof m.progress === 'number' && workerCount === 1) {
                  const spanPerPage = 68 / Math.max(1, pageNumbers.length);
                  const pct = Math.min(93, Math.round(24 + (completedPages + m.progress) * spanPerPage));
                  options?.onProgress?.(
                    pct,
                    `OCR scanning page ${activePageNumber} (${completedPages + 1}/${pageNumbers.length}) — ${Math.round(m.progress * 100)}%...`
                  );
                }
              }
            : undefined,
      });
      if (cancelled) {
        await wk.terminate().catch(() => {});
        throw new Error(PROCESSING_CANCELLED_TOKEN);
      }
      await wk.setParameters({
        tessedit_pageseg_mode: psmVal as never,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      workers.push(wk);
    }

    let nextJobIdx = 0;
    const runWorkerLoop = async (wk: Awaited<ReturnType<typeof createWorker>>) => {
      while (nextJobIdx < pageNumbers.length) {
        if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
        const myIdx = nextJobIdx++;
        const pNum = pageNumbers[myIdx];
        if (pNum < 1 || pNum > pdfJsDoc.numPages) {
          completedPages++;
          continue;
        }
        activePageNumber = pNum;

        const basePct = Math.min(92, Math.round(24 + (completedPages / Math.max(1, pageNumbers.length)) * 68));
        options?.onProgress?.(
          basePct,
          `OCR scanning page ${pNum} (${Math.min(completedPages + 1, pageNumbers.length)}/${pageNumbers.length})${workerCount > 1 ? ` [${workerCount}x parallel]` : ''}...`
        );

        const page = await pdfJsDoc.getPage(pNum);
        let rawCanvas: HTMLCanvasElement | null = null;
        let ocrCanvas: HTMLCanvasElement | null = null;
        try {
          if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
          const baseVp = page.getViewport({ scale: 1 });
          const maxDim = Math.max(baseVp.width, baseVp.height, 1);
          const rawScale = Math.min(3.2, Math.max(1.8, 2600 / maxDim));
          const clampedScale = clampCanvasScale(baseVp.width, baseVp.height, rawScale, 3600, 10_500_000);
          const vp = page.getViewport({ scale: clampedScale });

          rawCanvas = document.createElement('canvas');
          rawCanvas.width = Math.max(1, Math.round(vp.width));
          rawCanvas.height = Math.max(1, Math.round(vp.height));
          const ctx = rawCanvas.getContext('2d');
          if (!ctx) continue;

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
          ocrCanvas = prepareOcrCanvasFromSource(rawCanvas, preprocess, 28);
          releaseCanvas(rawCanvas);
          rawCanvas = null;

          const { data } = await wk.recognize(
            ocrCanvas,
            layoutMode === 'auto-rotate' ? { rotateAuto: true } : undefined
          );
          if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
          const cleaned = cleanRecognizedOcrText(data?.text || '');
          if (cleaned) {
            textByPage.set(pNum, cleaned);
            if (typeof data?.confidence === 'number' && data.confidence > 0) {
              confidenceScores.push(Math.round(data.confidence));
            }
          }
        } finally {
          releaseCanvas(rawCanvas);
          releaseCanvas(ocrCanvas);
          cleanupPdfJsPage(page);
        }
        completedPages++;
        const donePct = Math.min(93, Math.round(24 + (completedPages / Math.max(1, pageNumbers.length)) * 68));
        options?.onProgress?.(
          donePct,
          `OCR completed ${completedPages}/${pageNumbers.length} page(s)...`
        );
        await yieldToMain();
      }
    };

    await Promise.all(workers.map((wk) => runWorkerLoop(wk)));
  } catch (err) {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    throw err;
  } finally {
    unregisterCancel();
    await Promise.all(workers.map((wk) => wk.terminate().catch(() => {})));
    await cleanupPdf();
  }

  const averageConfidence =
    confidenceScores.length > 0
      ? Math.round(confidenceScores.reduce((a, b) => a + b, 0) / confidenceScores.length)
      : null;

  return { textByPage, averageConfidence };
}

// 10b. Extract Text from PDF (Clean readable full text)
export async function extractTextFromPdf(
  file: File,
  options?: {
    includePageHeaders?: boolean;
    mergeBrokenLines?: boolean;
    pageRange?: string;
    ocrMap?: Map<number, string>;
  }
): Promise<string> {
  const pages = await getPdfPagesContent(file, options?.pageRange);
  const includeHeaders = options?.includePageHeaders ?? pages.length > 1;
  const parts: string[] = [];

  for (const p of pages) {
    const ocrText = options?.ocrMap?.get(p.pageNumber)?.trim() || '';
    let body = p.text.trim() || ocrText;
    if (body && options?.mergeBrokenLines) {
      body = mergeLinesIntoParagraphs(body);
    }
    if (!body) {
      parts.push(
        includeHeaders
          ? `--- Page ${p.pageNumber} ---\n[No readable text detected on this page.]`
          : ''
      );
    } else {
      parts.push(includeHeaders ? `--- Page ${p.pageNumber} ---\n${body}` : body);
    }
  }

  const combined = parts.filter((s) => s.trim().length > 0).join('\n\n');
  return (
    combined ||
    `No readable text was detected in "${file.name}". Try selecting the matching document OCR language or enabling Force OCR.`
  );
}

// 10c. Advanced Real OCR (Tesseract on Scanned Pages) / Text / Markdown / JSON / PDF Export
export async function extractPdfContentAdvanced(
  file: File,
  options?: {
    format?: 'txt' | 'md' | 'json' | 'pdf';
    includePageHeaders?: boolean;
    mergeBrokenLines?: boolean;
    pageRange?: string;
    language?: string;
    forceOcr?: boolean;
    preprocess?: OcrPreprocessMode;
    layoutMode?: OcrLayoutMode;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{
  blob: Blob;
  previewText: string;
  fileNameExt: string;
  totalPages: number;
  scannedPages: number;
  ocrPagesRecognized: number;
  averageConfidence: number | null;
  wordCount: number;
}> {
  const fmt = options?.format || 'txt';
  options?.onProgress?.(8, 'Inspecting PDF pages for embedded text layer...');
  const pages = await getPdfPagesContent(file, options?.pageRange, (done, total) => {
    const pct = Math.min(22, 8 + Math.round((done / Math.max(1, total)) * 14));
    options?.onProgress?.(pct, `Reading embedded text layer (${done}/${total} pages)...`);
  });
  const title = file.name.replace(/\.[^/.]+$/, '');
  const scannedPageNums = pages
    .filter((p) => options?.forceOcr || isPageScannedOrBrokenText(p))
    .map((p) => p.pageNumber);
  const scannedPages = pages.filter((p) => isPageScannedOrBrokenText(p)).length;

  let ocrMap = new Map<number, string>();
  let averageConfidence: number | null = null;
  if (scannedPageNums.length > 0) {
    const ocrResult = await ocrScannedPdfPages(file, scannedPageNums, {
      language: options?.language || 'eng',
      preprocess: options?.preprocess || 'auto',
      layoutMode: options?.layoutMode || 'auto',
      onProgress: options?.onProgress,
    });
    ocrMap = ocrResult.textByPage;
    averageConfidence = ocrResult.averageConfidence;
  }

  options?.onProgress?.(94, `Formatting ${fmt.toUpperCase()} OCR output...`);
  const processedPages = pages.map((p) => {
    const ocrText = ocrMap.get(p.pageNumber)?.trim() || '';
    const embeddedText = p.text.trim();
    const needsOcrFallback = isPageScannedOrBrokenText(p);
    // Use OCR when forced, when page had sparse/broken text, or when OCR yielded substantially more real content
    const useOcr = Boolean(
      ocrText &&
        (options?.forceOcr ||
          !embeddedText ||
          (needsOcrFallback && countMeaningfulChars(ocrText) >= countMeaningfulChars(embeddedText)))
    );
    let content = useOcr ? ocrText : embeddedText;
    if (content && options?.mergeBrokenLines) {
      content = mergeLinesIntoParagraphs(content);
    }
    const rows =
      useOcr
        ? content.split(/\r?\n/).filter(Boolean).map((line, i) => ({
            y: 760 - i * 14,
            text: line,
            cells: [{ x: 40, w: 300, text: line, fontSize: 11 }],
            fontSize: 11,
            isHeading: false,
            isList: /^([•●▪◦\-*]|\d+[.)])\s+/.test(line.trim()),
          }))
        : p.rows || [];
    return {
      pageNumber: p.pageNumber,
      text: content,
      rows,
      ocrApplied: useOcr,
    };
  });

  const allText = processedPages.map((p) => p.text).filter(Boolean).join('\n\n');
  const wordCount = allText ? allText.split(/\s+/).filter(Boolean).length : 0;
  const ocrPagesRecognized = processedPages.filter((p) => p.ocrApplied).length;

  if (fmt === 'json') {
    const payload = {
      document: file.name,
      extractedAt: new Date().toISOString(),
      ocrLanguage: options?.language || 'eng',
      averageConfidence,
      totalPages: processedPages.length,
      scannedPagesDetected: scannedPages,
      ocrPagesRecognized,
      wordCount,
      pages: processedPages.map((p) => ({
        pageNumber: p.pageNumber,
        ocrApplied: p.ocrApplied,
        wordCount: p.text ? p.text.split(/\s+/).filter(Boolean).length : 0,
        text: p.text,
        lines: p.rows.map((r) => r.text),
      })),
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    return {
      blob: new Blob([jsonStr], { type: 'application/json;charset=utf-8' }),
      previewText: jsonStr,
      fileNameExt: 'json',
      totalPages: processedPages.length,
      scannedPages,
      ocrPagesRecognized,
      averageConfidence,
      wordCount,
    };
  }

  if (fmt === 'md') {
    const mdLines: string[] = [`# ${title}`, ''];
    for (const p of processedPages) {
      if (options?.includePageHeaders !== false) {
        mdLines.push(`## Page ${p.pageNumber}${p.ocrApplied ? ' (OCR)' : ''}`, '');
      }
      if (p.rows.length > 0 && !p.ocrApplied) {
        for (const r of p.rows) {
          if (r.isHeading) mdLines.push(`### ${r.text}`, '');
          else if (r.isList) mdLines.push(`- ${r.text.replace(/^[•●▪◦\-*]\s*/, '')}`);
          else mdLines.push(r.text, '');
        }
      } else if (p.text) {
        mdLines.push(p.text, '');
      } else {
        mdLines.push('> *[Blank page or no recognizable text detected]*', '');
      }
    }
    const mdStr = mdLines.join('\n').trim();
    return {
      blob: new Blob([mdStr], { type: 'text/markdown;charset=utf-8' }),
      previewText: mdStr,
      fileNameExt: 'md',
      totalPages: processedPages.length,
      scannedPages,
      ocrPagesRecognized,
      averageConfidence,
      wordCount,
    };
  }

  if (fmt === 'pdf') {
    const blocks: RichDocBlock[] = [];
    for (let idx = 0; idx < processedPages.length; idx++) {
      const p = processedPages[idx];
      if (idx > 0) blocks.push({ type: 'pagebreak' });
      if (options?.includePageHeaders !== false) {
        blocks.push({ type: 'h2', text: `Page ${p.pageNumber}${p.ocrApplied ? ' (OCR Recognized)' : ''}` });
      }
      if (p.text) {
        p.text.split(/\r?\n\s*\r?\n/).forEach((para) => {
          blocks.push({ type: 'p', text: para });
        });
      } else {
        blocks.push({
          type: 'quote',
          text: `Page ${p.pageNumber}: No recognizable text found.`,
        });
      }
    }
    const pdfBlob = await renderRichDocumentToPdf(blocks, { title, fontSize: 11, margin: 'normal' });
    const txtPreview = processedPages
      .map((p) => (options?.includePageHeaders !== false ? `--- Page ${p.pageNumber} ---\n${p.text}` : p.text))
      .filter((s) => s.trim().length > 0)
      .join('\n\n');
    return {
      blob: pdfBlob,
      previewText: txtPreview || 'OCR PDF generated.',
      fileNameExt: 'pdf',
      totalPages: processedPages.length,
      scannedPages,
      ocrPagesRecognized,
      averageConfidence,
      wordCount,
    };
  }

  const includeHeaders = options?.includePageHeaders ?? processedPages.length > 1;
  const txtStr =
    processedPages
      .map((p) => {
        const header = includeHeaders ? `--- Page ${p.pageNumber}${p.ocrApplied ? ' (OCR)' : ''} ---\n` : '';
        return p.text ? `${header}${p.text}` : includeHeaders ? `${header}[No readable text detected on this page.]` : '';
      })
      .filter((s) => s.trim().length > 0)
      .join('\n\n') ||
    `No readable text was detected in "${file.name}". Try selecting the matching document OCR language or switching Scan Enhancement to Sharp B&W.`;

  return {
    blob: new Blob([txtStr], { type: 'text/plain;charset=utf-8' }),
    previewText: txtStr,
    fileNameExt: 'txt',
    totalPages: processedPages.length,
    scannedPages,
    ocrPagesRecognized,
    averageConfidence,
    wordCount,
  };
}

// Helper: Detect aligned column bands on a PDF page using horizontal interval overlap
// (handles left-aligned text, centered headers, AND right-aligned numbers without splitting columns!)
function buildAlignedPageTable(rows: ExtractedPdfRow[]): string[][] | null {
  const multiCellRows = rows.filter((r) => r.cells.length >= 2);
  if (multiCellRows.length < 2) return null;

  // Build column bands by merging overlapping horizontal cell intervals [x, x + w]
  type ColBand = { minX: number; maxX: number };
  const allCells: Array<{ x0: number; x1: number }> = [];
  for (const r of multiCellRows) {
    for (const c of r.cells) {
      const w = Math.max(4, c.w || c.text.length * (c.fontSize || 10) * 0.5);
      allCells.push({ x0: c.x, x1: c.x + w });
    }
  }
  allCells.sort((a, b) => a.x0 - b.x0);

  const bands: ColBand[] = [];
  for (const cell of allCells) {
    const last = bands[bands.length - 1];
    if (!last) {
      bands.push({ minX: cell.x0, maxX: cell.x1 });
    } else if (cell.x0 <= last.maxX + 4) {
      // Check whether merging would collapse two separate cells from the SAME row
      const mergedMin = Math.min(last.minX, cell.x0);
      const mergedMax = Math.max(last.maxX, cell.x1);
      let sameRowConflict = false;
      for (const r of multiCellRows) {
        let hits = 0;
        for (const rc of r.cells) {
          const rx1 = rc.x + Math.max(4, rc.w || rc.text.length * 5);
          if (rc.x <= mergedMax && rx1 >= mergedMin) {
            hits++;
            if (hits >= 2) {
              sameRowConflict = true;
              break;
            }
          }
        }
        if (sameRowConflict) break;
      }
      if (!sameRowConflict) {
        last.minX = mergedMin;
        last.maxX = mergedMax;
      } else {
        bands.push({ minX: cell.x0, maxX: cell.x1 });
      }
    } else {
      bands.push({ minX: cell.x0, maxX: cell.x1 });
    }
  }

  if (bands.length < 2 || bands.length > 24) return null;

  const matrix: string[][] = rows.map((r) => {
    const out = new Array<string>(bands.length).fill('');
    let prevAssignedIdx = -1;
    r.cells.forEach((cell) => {
      const cx0 = cell.x;
      const cx1 = cell.x + Math.max(4, cell.w || cell.text.length * 5);
      const cMid = (cx0 + cx1) / 2;

      let bestIdx = 0;
      let bestScore = -Infinity;
      for (let bi = 0; bi < bands.length; bi++) {
        const b = bands[bi];
        const overlap = Math.max(0, Math.min(cx1, b.maxX) - Math.max(cx0, b.minX));
        const bMid = (b.minX + b.maxX) / 2;
        const dist = Math.abs(cMid - bMid);
        // Prefer overlapping band, break ties by center proximity
        const score = overlap > 0 ? 10000 + overlap - dist * 0.01 : -dist;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = bi;
        }
      }
      // Preserve left-to-right column separation if two distinct cells on the same row hit the same band
      if (bestIdx <= prevAssignedIdx && prevAssignedIdx + 1 < bands.length && out[bestIdx]) {
        bestIdx = prevAssignedIdx + 1;
      }
      prevAssignedIdx = bestIdx;
      out[bestIdx] = out[bestIdx] ? `${out[bestIdx]} ${cell.text}` : cell.text;
    });
    return out;
  });

  // Drop columns that are completely empty across all rows
  const nonEmptyCols = bands
    .map((_, ci) => ci)
    .filter((ci) => matrix.some((r) => r[ci].trim().length > 0));
  if (nonEmptyCols.length < 2) return null;

  return matrix.map((r) => nonEmptyCols.map((ci) => r[ci].trim()));
}

// Helper: Merge wrapped single-column PDF prose lines into natural paragraphs while keeping headings, lists & tables intact
function groupConsecutiveProseRows(rows: ExtractedPdfRow[], pageWidth?: number): ExtractedPdfRow[] {
  if (!rows || rows.length === 0) return [];
  const usableW = pageWidth && pageWidth > 120 ? pageWidth - 90 : 420;
  const out: ExtractedPdfRow[] = [];

  const isKeyValueOrStructured = (text: string) =>
    /^[A-Za-z0-9\u0900-\u097F][^:\n]{1,34}:\s+\S/.test(text) ||
    /^(Page\s+\d+|Note:|Important:|Table\s+\d+|Figure\s+\d+)/i.test(text);

  for (const cur of rows) {
    const prev = out[out.length - 1];
    const curClean = cur.text.trim();
    if (!curClean) continue;

    if (
      prev &&
      prev.cells.length <= 1 &&
      cur.cells.length <= 1 &&
      !prev.isHeading &&
      !cur.isHeading &&
      !prev.isList &&
      !cur.isList &&
      !isKeyValueOrStructured(prev.text) &&
      !isKeyValueOrStructured(curClean) &&
      Math.abs(prev.fontSize - cur.fontSize) <= 1.8
    ) {
      const yGap = prev.y > 0 && cur.y > 0 ? prev.y - cur.y : cur.fontSize * 1.25;
      const lineStepLimit = Math.max(prev.fontSize, cur.fontSize) * 1.9;
      const prevWidth = prev.cells[0]?.w || prev.text.length * prev.fontSize * 0.48;
      const prevLooksShortParaEnd =
        /[.:;!?।]$/.test(prev.text) && prevWidth < usableW * 0.72;

      if (yGap >= -2 && yGap <= lineStepLimit && !prevLooksShortParaEnd) {
        const dehyphenate =
          prev.text.endsWith('-') &&
          prev.text.length > 2 &&
          /[a-zA-Z]$/.test(prev.text.slice(0, -1)) &&
          /^[a-z]/.test(curClean);
        prev.text = dehyphenate
          ? `${prev.text.slice(0, -1)}${curClean}`
          : `${prev.text} ${curClean}`;
        prev.y = cur.y;
        prev.isBold = Boolean(prev.isBold && cur.isBold);
        if (prev.cells[0] && cur.cells[0]) {
          prev.cells[0] = {
            ...prev.cells[0],
            text: prev.text,
            w: Math.max(prev.cells[0].w, cur.cells[0].w),
          };
        }
        continue;
      }
    }

    out.push({
      ...cur,
      text: curClean,
      cells: cur.cells.map((c) => ({ ...c })),
    });
  }

  return out;
}

// Helper: Automatically OCR scanned/image PDF pages so Word, Excel, PPTX & HTML converters extract real editable text
async function enrichScannedPagesWithOcr(
  file: File,
  pages: ExtractedPdfPage[],
  options?: {
    language?: string;
    layoutMode?: OcrLayoutMode;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{ pages: ExtractedPdfPage[]; ocrAppliedPages: number }> {
  const scannedNums = pages.filter((p) => isPageScannedOrBrokenText(p)).map((p) => p.pageNumber);
  if (scannedNums.length === 0) {
    return { pages, ocrAppliedPages: 0 };
  }

  try {
    const ocrRes = await ocrScannedPdfPages(file, scannedNums, {
      language: options?.language || 'eng',
      preprocess: 'auto',
      layoutMode: options?.layoutMode || 'auto',
      onProgress: options?.onProgress,
    });

    let ocrAppliedPages = 0;
    const enriched = pages.map((page) => {
      const ocrText = ocrRes.textByPage.get(page.pageNumber);
      if (!ocrText || countMeaningfulChars(ocrText) <= countMeaningfulChars(page.text)) {
        return page;
      }
      ocrAppliedPages++;
      const lines = ocrText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const rows: ExtractedPdfRow[] = lines.map((line, idx) => {
        const splitParts = line.includes('\t')
          ? line.split('\t').map((s) => s.trim()).filter(Boolean)
          : /\s{3,}/.test(line)
            ? line.split(/\s{3,}/).map((s) => s.trim()).filter(Boolean)
            : [line];
        const cells: ExtractedPdfCell[] = splitParts.map((part, ci) => ({
          x: 40 + ci * 120,
          w: Math.max(30, part.length * 6),
          text: part,
          fontSize: 11,
        }));
        const isList = /^([•●▪◦\-*]|\d+[.)])\s+/.test(line);
        const isHeading =
          splitParts.length === 1 &&
          !isList &&
          line.length <= 72 &&
          !/[.,;]$/.test(line) &&
          (idx === 0 || (line === line.toUpperCase() && /[A-Z]{3,}/.test(line)));
        return {
          y: 760 - idx * 14,
          text: line,
          cells,
          fontSize: isHeading ? 14 : 11,
          isBold: isHeading,
          isHeading,
          isList,
        };
      });
      return {
        ...page,
        text: ocrText,
        lines,
        rows,
      };
    });

    return { pages: enriched, ocrAppliedPages };
  } catch {
    return { pages, ocrAppliedPages: 0 };
  }
}

// 11a. Ultra-Scale Turbo PDF to Word Converter (10 GB+ Ready, Dual-Tier Streaming, Direct-to-Disk, Auto-Split)
export async function pdfToWordUltraScale(
  file: File,
  options?: import('./heavyEngines/ultraScalePdfToWordEngine').UltraPdfToWordOptions
): Promise<import('./heavyEngines/ultraScalePdfToWordEngine').UltraPdfToWordResult> {
  const m = await import('./heavyEngines/ultraScalePdfToWordEngine');
  return m.runUltraScalePdfToWordEngine(file, options);
}

// 11. PDF to Word Converter (Genuine OOXML .docx + .rtf + .doc with Streaming Heavy-File Engine)
export async function pdfToWordDocx(
  file: File,
  options?: {
    format?: 'docx' | 'doc' | 'rtf';
    mode?: 'editable-layout' | 'hybrid' | 'exact-visual';
    fontFamily?: 'Calibri' | 'Arial' | 'Times New Roman' | 'Georgia';
    fontSize?: number;
    lineSpacing?: 'single' | '1.15' | '1.5';
    pageBreaks?: boolean;
    pageRange?: string;
    language?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  // For heavy PDFs (>= 40 MB up to 10 GB+), route to the isolated Ultra-Scale Turbo PDF to Word Engine
  if (file.size >= 40 * 1024 * 1024) {
    const { runUltraScalePdfToWordEngine } = await import('./heavyEngines/ultraScalePdfToWordEngine');
    const res = await runUltraScalePdfToWordEngine(file, options);
    return res.blob;
  }

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  options?.onProgress?.(6, 'Reading PDF pages & layout structure...');
  const rawPages = await getPdfPagesContent(file, options?.pageRange, (done, total) => {
    const pct = Math.min(28, 6 + Math.round((done / Math.max(1, total)) * 22));
    options?.onProgress?.(pct, `Analyzing PDF layout (${done}/${total} pages)...`);
  });
  checkCancelled();

  const title = file.name.replace(/\.[^/.]+$/, '');
  const format = options?.format || 'docx';
  const mode = options?.mode || 'editable-layout';
  const fontFamily = options?.fontFamily || 'Calibri';
  const fontSizePt = options?.fontSize || 11;
  const lineSpacingVal = options?.lineSpacing === 'single' ? 240 : options?.lineSpacing === '1.5' ? 360 : 276;
  const lineSpacingCss = options?.lineSpacing === 'single' ? '1.15' : options?.lineSpacing === '1.5' ? '1.65' : '1.4';
  const usePageBreaks = options?.pageBreaks !== false;
  const mobile = isLowMemoryMobileDevice();
  const isHeavyPdf = file.size > (mobile ? 25 : 60) * 1024 * 1024 || rawPages.length > (mobile ? 25 : 50);

  // Automatically OCR scanned PDFs in editable/hybrid modes, bounded safely on heavy multi-page PDFs
  // so 100-500 page scanned files never hang or OOM mobile RAM (remaining scanned pages embed visual snapshots!).
  let pages = rawPages;
  if (mode !== 'exact-visual') {
    const scannedCandidates = rawPages.filter((p) => isPageScannedOrBrokenText(p));
    const maxAutoOcrPages = mobile ? (isHeavyPdf ? 8 : 16) : isHeavyPdf ? 18 : 40;
    if (scannedCandidates.length > 0 && scannedCandidates.length <= maxAutoOcrPages) {
      const ocrOut = await enrichScannedPagesWithOcr(file, rawPages, {
        language: options?.language || 'eng',
        layoutMode: 'auto',
        onProgress: (pct, msg) => {
          const mapped = Math.min(62, 28 + Math.round((pct / 100) * 34));
          options?.onProgress?.(mapped, msg);
        },
      });
      checkCancelled();
      pages = ocrOut.pages;
    } else if (scannedCandidates.length > maxAutoOcrPages) {
      // OCR the first batch of scanned pages; remaining scanned pages smoothly fall back to crisp visual snapshots
      const subsetToOcr = scannedCandidates.slice(0, maxAutoOcrPages);
      const ocrSubsetOut = await enrichScannedPagesWithOcr(file, subsetToOcr, {
        language: options?.language || 'eng',
        layoutMode: 'auto',
        onProgress: (pct, msg) => {
          const mapped = Math.min(62, 28 + Math.round((pct / 100) * 34));
          options?.onProgress?.(mapped, msg);
        },
      });
      checkCancelled();
      const ocrByPage = new Map<number, ExtractedPdfPage>();
      ocrSubsetOut.pages.forEach((p) => ocrByPage.set(p.pageNumber, p));
      pages = rawPages.map((p) => ocrByPage.get(p.pageNumber) || p);
    }
  }

  // A. Genuine RTF format (streaming array of lines with periodic yields)
  if (format === 'rtf') {
    options?.onProgress?.(68, 'Formatting Word RTF document...');
    const rtfLines: string[] = [
      '{\\rtf1\\ansi\\deff0',
      `{\\fonttbl{\\f0\\fswiss ${fontFamily};}}`,
      '{\\colortbl;\\red7\\green42\\blue102;\\red30\\green41\\blue59;\\red100\\green116\\blue139;}',
      `\\fs${fontSizePt * 2}\\cf2`,
      `{\\b\\fs${(fontSizePt + 7) * 2}\\cf1 ${escapeRtfUnicode(title)}}\\par\\par`,
    ];
    for (let idx = 0; idx < pages.length; idx++) {
      checkCancelled();
      const p = pages[idx];
      if (idx > 0 && usePageBreaks) rtfLines.push('\\page');
      rtfLines.push(`{\\i\\fs18\\cf3 Page ${p.pageNumber}}\\par`);
      const baseRows: ExtractedPdfRow[] =
        p.rows && p.rows.length > 0
          ? p.rows
          : p.lines.map((l) => ({ y: 0, text: l, cells: [], fontSize: fontSizePt, isHeading: false, isList: false }));
      const rows = groupConsecutiveProseRows(baseRows, p.width);
      rows.forEach((r) => {
        if (r.isHeading) {
          rtfLines.push(`{\\b\\fs${(fontSizePt + 3) * 2}\\cf1 ${escapeRtfUnicode(r.text)}}\\par`);
        } else {
          const cellLine = r.cells && r.cells.length > 1 ? r.cells.map((c) => c.text).join('\\tab ') : r.text;
          rtfLines.push(`${escapeRtfUnicode(cellLine)}\\par`);
        }
      });
      rtfLines.push('\\par');
      if ((idx + 1) % 20 === 0) {
        options?.onProgress?.(68 + Math.round(((idx + 1) / Math.max(1, pages.length)) * 28), `Writing RTF page ${idx + 1}/${pages.length}...`);
        await yieldToMain();
      }
    }
    rtfLines.push('}');
    return new Blob([rtfLines.join('\n')], { type: 'application/rtf;charset=utf-8' });
  }

  // Shared 64 KB PDF.js Range-Transport single-page image renderer (ZERO multi-page bitmap accumulation!)
  const pagesNeedingImageSet = new Set<number>(
    pages
      .filter((p) => mode === 'exact-visual' || mode === 'hybrid' || p.text.trim().length === 0)
      .map((p) => p.pageNumber)
  );
  const desiredSnapScale =
    mode === 'exact-visual'
      ? mobile
        ? isHeavyPdf
          ? 1.15
          : 1.45
        : isHeavyPdf
          ? 1.35
          : 1.85
      : mobile
        ? isHeavyPdf
          ? 0.9
          : 1.1
        : isHeavyPdf
          ? 1.05
          : 1.3;
  const snapQuality = mobile ? (isHeavyPdf ? 0.72 : 0.8) : isHeavyPdf ? 0.78 : 0.86;
  const snapMaxDim = mobile ? 1400 : 1900;
  const snapMaxPx = mobile ? 2_200_000 : 3_800_000;

  // B. Legacy Word HTML (.doc) — streams BlobPart[] chunks instead of giant string concat
  if (format === 'doc') {
    const htmlParts: BlobPart[] = [
      `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>\n<head><meta charset="utf-8"><title>${escapeXmlChars(title)}</title>\n<style>body { font-family: '${fontFamily}', Calibri, Arial, sans-serif; font-size: ${fontSizePt}pt; line-height: ${lineSpacingCss}; color: #1e293b; margin: 42px; }</style>\n</head><body><h1 style="color:#072a66; border-bottom:2px solid #0284c7; padding-bottom:6px;">${escapeXmlChars(title)}</h1>`,
    ];

    let pdfDocForSnaps: Awaited<ReturnType<typeof openPdfJsDocumentFromFile>> | null = null;
    try {
      if (pagesNeedingImageSet.size > 0) {
        const pdfjsLib = await getPdfJs();
        pdfDocForSnaps = await openPdfJsDocumentFromFile(pdfjsLib, file);
      }

      for (let pIdx = 0; pIdx < pages.length; pIdx++) {
        checkCancelled();
        const page = pages[pIdx];
        options?.onProgress?.(
          64 + Math.round(((pIdx + 1) / Math.max(1, pages.length)) * 32),
          `Formatting Word (.DOC) page ${pIdx + 1}/${pages.length}...`
        );
        const pageBreakStyle = usePageBreaks && pIdx < pages.length - 1 ? 'page-break-after: always;' : '';
        let chunk = `<div style="${pageBreakStyle} margin-bottom: 28px;"><div style="font-size: 9pt; color: #64748b; text-align: right; margin-bottom: 10px;">Page ${page.pageNumber}</div>`;

        let snapDataUrl: string | null = null;
        if (pdfDocForSnaps && pagesNeedingImageSet.has(page.pageNumber)) {
          let canvas: HTMLCanvasElement | null = null;
          let jsPage: Awaited<ReturnType<typeof pdfDocForSnaps.pdf.getPage>> | null = null;
          try {
            jsPage = await pdfDocForSnaps.pdf.getPage(page.pageNumber);
            const baseVp = jsPage.getViewport({ scale: 1 });
            const safeScale = clampCanvasScale(baseVp.width, baseVp.height, desiredSnapScale, snapMaxDim, snapMaxPx);
            const vp = jsPage.getViewport({ scale: safeScale });
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await jsPage.render({ canvasContext: ctx, viewport: vp }).promise;
              snapDataUrl = canvas.toDataURL('image/jpeg', snapQuality);
            }
          } catch {
            snapDataUrl = null;
          } finally {
            releaseCanvas(canvas);
            cleanupPdfJsPage(jsPage);
          }
        }

        if (mode === 'exact-visual' && snapDataUrl) {
          chunk += `<p style="text-align:center;"><img src="${snapDataUrl}" style="max-width:100%; height:auto; border:1px solid #cbd5e1;" /></p>`;
        } else {
          if (snapDataUrl && (mode === 'hybrid' || !page.text.trim())) {
            chunk += `<p style="text-align:center; margin-bottom:14px;"><img src="${snapDataUrl}" style="max-width:90%; height:auto; border:1px solid #cbd5e1;" /></p>`;
          }
          const rows = groupConsecutiveProseRows(page.rows || [], page.width);
          let ri = 0;
          while (ri < rows.length) {
            if (rows[ri].cells.length >= 2) {
              const tableRun: ExtractedPdfRow[] = [];
              while (ri < rows.length && rows[ri].cells.length >= 2) {
                tableRun.push(rows[ri]);
                ri++;
              }
              const aligned = buildAlignedPageTable(tableRun);
              if (aligned) {
                chunk += `<table style="width:100%; border-collapse:collapse; margin:10px 0;">`;
                aligned.forEach((tr, rIndex) => {
                  chunk += `<tr>${tr
                    .map(
                      (td) =>
                        `<td style="border:1px solid #cbd5e1; padding:6px 8px; ${rIndex === 0 ? 'background:#eef2ff; font-weight:bold;' : ''}">${escapeXmlChars(td)}</td>`
                    )
                    .join('')}</tr>`;
                });
                chunk += `</table>`;
                continue;
              }
              tableRun.forEach((r) => {
                chunk += `<p style="margin-bottom:8pt;">${escapeXmlChars(r.text)}</p>`;
              });
            } else {
              const r = rows[ri];
              if (r.isHeading) {
                chunk += `<h2 style="color:#072a66; font-size:${fontSizePt + 3}pt; margin:14px 0 6px;">${escapeXmlChars(r.text)}</h2>`;
              } else if (r.isList) {
                chunk += `<p style="margin-left:20px; margin-bottom:5pt;">${escapeXmlChars(r.text)}</p>`;
              } else {
                chunk += `<p style="margin-bottom:8pt;">${escapeXmlChars(r.text)}</p>`;
              }
              ri++;
            }
          }
        }
        chunk += `</div>`;
        htmlParts.push(new Blob([chunk]));
        if ((pIdx + 1) % 4 === 0) await yieldToMain();
      }
    } finally {
      if (pdfDocForSnaps) await pdfDocForSnaps.cleanup();
    }

    htmlParts.push('</body></html>');
    return new Blob(htmlParts, { type: 'application/msword;charset=utf-8' });
  }

  // C. Genuine OOXML .DOCX Package — Zero-Heap Streaming STORE-Mode ZIP (never holds 100+ page images in RAM!)
  const zipBuilder = new StreamingStoreZipBuilder();
  const halfPts = fontSizePt * 2;
  const heading1HalfPts = (fontSizePt + 5) * 2;
  const heading2HalfPts = (fontSizePt + 3) * 2;

  const mediaRels: Array<{ id: string; target: string; pageNumber: number; widthPx: number; heightPx: number }> = [];
  const mediaByPage = new Map<number, { id: string; target: string; widthPx: number; heightPx: number }>();
  let relIdx = 2; // rId1 reserved for styles.xml

  if (pagesNeedingImageSet.size > 0) {
    let pdfDocForSnaps: Awaited<ReturnType<typeof openPdfJsDocumentFromFile>> | null = null;
    try {
      const pdfjsLib = await getPdfJs();
      pdfDocForSnaps = await openPdfJsDocumentFromFile(pdfjsLib, file);

      for (let idx = 0; idx < pages.length; idx++) {
        checkCancelled();
        const pNum = pages[idx].pageNumber;
        if (!pagesNeedingImageSet.has(pNum)) continue;
        options?.onProgress?.(
          64 + Math.round(((idx + 1) / Math.max(1, pages.length)) * 22),
          `Rendering page visuals (${idx + 1}/${pages.length})...`
        );

        let canvas: HTMLCanvasElement | null = null;
        let jsPage: Awaited<ReturnType<typeof pdfDocForSnaps.pdf.getPage>> | null = null;
        try {
          jsPage = await pdfDocForSnaps.pdf.getPage(pNum);
          const baseVp = jsPage.getViewport({ scale: 1 });
          const safeScale = clampCanvasScale(baseVp.width, baseVp.height, desiredSnapScale, snapMaxDim, snapMaxPx);
          const vp = jsPage.getViewport({ scale: safeScale });
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await jsPage.render({ canvasContext: ctx, viewport: vp }).promise;

            const jpgBlob = await new Promise<Blob | null>((resolve) => {
              canvas!.toBlob((b) => resolve(b), 'image/jpeg', snapQuality);
            });
            const widthPx = canvas.width;
            const heightPx = canvas.height;
            releaseCanvas(canvas);
            canvas = null;

            if (jpgBlob && jpgBlob.size > 0) {
              const target = `media/page_${pNum}.jpg`;
              const rId = `rId${relIdx++}`;
              await zipBuilder.addFile(`word/${target}`, jpgBlob);
              const meta = { id: rId, target, pageNumber: pNum, widthPx, heightPx };
              mediaRels.push(meta);
              mediaByPage.set(pNum, meta);
            }
          }
        } catch {
          // Skip individual page render failure without breaking entire conversion
        } finally {
          releaseCanvas(canvas);
          cleanupPdfJsPage(jsPage);
        }

        if ((idx + 1) % 3 === 0) await yieldToMain();
      }
    } catch {
      // Continue with text-only DOCX if snapshot rendering unavailable
    } finally {
      if (pdfDocForSnaps) await pdfDocForSnaps.cleanup();
    }
  }

  const makeParagraphXml = (text: string, opts?: { style?: string; bold?: boolean; indent?: number; color?: string; spaceAfter?: number }) => {
    const pProps: string[] = [];
    if (opts?.style) pProps.push(`<w:pStyle w:val="${opts.style}"/>`);
    if (opts?.indent) pProps.push(`<w:ind w:left="${opts.indent}"/>`);
    pProps.push(`<w:spacing w:after="${opts?.spaceAfter ?? 120}" w:line="${lineSpacingVal}" w:lineRule="auto"/>`);

    const rProps: string[] = [];
    if (opts?.bold) rProps.push('<w:b/>');
    if (opts?.color) rProps.push(`<w:color w:val="${opts.color}"/>`);

    return `<w:p><w:pPr>${pProps.join('')}</w:pPr><w:r>${rProps.length ? `<w:rPr>${rProps.join('')}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXmlChars(text)}</w:t></w:r></w:p>`;
  };

  const makeImageParagraphXml = (rId: string, pageNum: number, widthPx: number, heightPx: number) => {
    const maxW = 5669280;
    const maxH = 7559040;
    const aspect = widthPx / Math.max(1, heightPx);
    let cx = maxW;
    let cy = Math.round(cx / aspect);
    if (cy > maxH) {
      cy = maxH;
      cx = Math.round(cy * aspect);
    }
    return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="160"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${pageNum}" name="Page ${pageNum}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${pageNum}" name="page_${pageNum}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  };

  const makeTableXml = (matrix: string[][]) => {
    const colCount = Math.max(1, matrix[0]?.length || 1);
    const totalTwips = 9360;
    const weights = Array.from({ length: colCount }, (_, ci) => {
      const maxLen = Math.max(
        4,
        ...matrix.slice(0, 60).map((r) => (r[ci] || '').trim().length)
      );
      return Math.min(36, maxLen);
    });
    const sumW = weights.reduce((a, b) => a + b, 0) || colCount;
    const colWidths = weights.map((w) => Math.max(600, Math.floor((w / sumW) * totalTwips)));
    const gridXml = `<w:tblGrid>${colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;

    const rowsXml = matrix
      .map((row, rIdx) => {
        const trPr = rIdx === 0 ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>';
        const cellsXml = Array.from({ length: colCount }, (_, ci) => {
          const cell = row[ci] || '';
          const fill = rIdx === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="E8F1FC"/>' : rIdx % 2 === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>' : '';
          const rPr = rIdx === 0 ? '<w:rPr><w:b/><w:color w:val="072A66"/></w:rPr>' : '';
          return `<w:tc><w:tcPr><w:tcW w:w="${colWidths[ci]}" w:type="dxa"/>${fill}</w:tcPr><w:p><w:pPr><w:spacing w:after="40" w:before="40"/></w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escapeXmlChars(cell)}</w:t></w:r></w:p></w:tc>`;
        }).join('');
        return `<w:tr>${trPr}${cellsXml}</w:tr>`;
      })
      .join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${totalTwips}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/></w:tblBorders></w:tblPr>${gridXml}${rowsXml}</w:tbl>`;
  };

  const docXmlBlobParts: BlobPart[] = [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">\n  <w:body>\n`,
  ];

  const firstHeading = pages[0]?.rows?.find((r) => r.text.trim())?.text?.trim().toLowerCase() || '';
  if (mode !== 'exact-visual' && firstHeading !== title.trim().toLowerCase()) {
    docXmlBlobParts.push(makeParagraphXml(title, { style: 'Title', bold: true, color: '072A66', spaceAfter: 180 }), '\n');
  }

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const pageXml: string[] = [];

    if (pIdx > 0 && usePageBreaks) {
      pageXml.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    }
    const mediaMeta = mediaByPage.get(page.pageNumber);

    if (mode === 'exact-visual' && mediaMeta) {
      pageXml.push(makeImageParagraphXml(mediaMeta.id, page.pageNumber, mediaMeta.widthPx, mediaMeta.heightPx));
      docXmlBlobParts.push(pageXml.join('\n'), '\n');
      if ((pIdx + 1) % 30 === 0) await yieldToMain();
      continue;
    }

    if (pages.length > 1) {
      pageXml.push(makeParagraphXml(`Page ${page.pageNumber}`, { color: '64748B', spaceAfter: 80 }));
    }

    if (mode === 'hybrid' && mediaMeta) {
      pageXml.push(makeImageParagraphXml(mediaMeta.id, page.pageNumber, mediaMeta.widthPx, mediaMeta.heightPx));
    }

    const rows = groupConsecutiveProseRows(page.rows || [], page.width);
    if (rows.length === 0) {
      if (mediaMeta) {
        pageXml.push(makeImageParagraphXml(mediaMeta.id, page.pageNumber, mediaMeta.widthPx, mediaMeta.heightPx));
      } else {
        pageXml.push(makeParagraphXml(`[Page ${page.pageNumber} had no selectable text layer.]`, { color: '64748B' }));
      }
      docXmlBlobParts.push(pageXml.join('\n'), '\n');
      if ((pIdx + 1) % 30 === 0) await yieldToMain();
      continue;
    }

    let ri = 0;
    while (ri < rows.length) {
      if (rows[ri].cells.length >= 2) {
        const tableRun: ExtractedPdfRow[] = [];
        while (ri < rows.length && rows[ri].cells.length >= 2) {
          tableRun.push(rows[ri]);
          ri++;
        }
        const aligned = buildAlignedPageTable(tableRun);
        if (aligned) {
          pageXml.push(makeTableXml(aligned));
          pageXml.push(makeParagraphXml('', { spaceAfter: 60 }));
          continue;
        }
        tableRun.forEach((r) => pageXml.push(makeParagraphXml(r.text)));
      } else {
        const r = rows[ri];
        if (r.isHeading) {
          pageXml.push(makeParagraphXml(r.text, { style: 'Heading2', bold: true, color: '0369A1', spaceAfter: 100 }));
        } else if (r.isList) {
          pageXml.push(makeParagraphXml(r.text, { indent: 360, spaceAfter: 80 }));
        } else {
          pageXml.push(makeParagraphXml(r.text, { bold: r.isBold }));
        }
        ri++;
      }
    }

    docXmlBlobParts.push(pageXml.join('\n'), '\n');
    if ((pIdx + 1) % 30 === 0) await yieldToMain();
  }

  docXmlBlobParts.push(
    `    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>\n  </w:body>\n</w:document>`
  );

  await zipBuilder.addFile(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  );

  await zipBuilder.addFile(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  await zipBuilder.addFile(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${mediaRels
    .map(
      (m) =>
        `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.target}"/>`
    )
    .join('\n  ')}
</Relationships>`
  );

  await zipBuilder.addFile(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr>
      <w:rFonts w:ascii="${fontFamily}" w:hAnsi="${fontFamily}" w:cs="${fontFamily}"/>
      <w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>
      <w:color w:val="1E293B"/>
    </w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="${lineSpacingVal}" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:color w:val="072A66"/><w:sz w:val="${heading1HalfPts}"/><w:szCs w:val="${heading1HalfPts}"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:color w:val="0369A1"/><w:sz w:val="${heading2HalfPts}"/><w:szCs w:val="${heading2HalfPts}"/></w:rPr></w:style>
</w:styles>`
  );

  options?.onProgress?.(94, 'Packaging Word (.DOCX) document...');
  await zipBuilder.addFile('word/document.xml', new Blob(docXmlBlobParts, { type: 'application/xml' }));

  return zipBuilder.finish('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  } finally {
    unregisterCancel();
  }
}

function escapeRtfUnicode(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (str[i] === '\\' || str[i] === '{' || str[i] === '}') {
      out += '\\' + str[i];
    } else if (code > 127) {
      const signed = code > 32767 ? code - 65536 : code;
      out += `\\u${signed}?`;
    } else {
      out += str[i];
    }
  }
  return out;
}

// 17. Remove Pages from PDF
export async function removePdfPages(
  file: File,
  pagesToRemove: number[] // 1-indexed
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const newPdf = await PDFDocument.create();

  const removeSet = new Set(pagesToRemove.map((p) => p - 1));
  const pagesToKeep = sourcePdf
    .getPageIndices()
    .filter((idx) => !removeSet.has(idx));

  if (pagesToKeep.length === 0) {
    throw new Error('Cannot remove all pages. At least one page must remain.');
  }

  const copiedPages = await newPdf.copyPages(sourcePdf, pagesToKeep);
  copiedPages.forEach((page) => newPdf.addPage(page));

  return await newPdf.save();
}

// 18. Reorder Pages
export async function reorderPdfPages(
  file: File,
  order: 'reverse' | number[]
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const newPdf = await PDFDocument.create();
  const totalPages = sourcePdf.getPageCount();

  let indices: number[];
  if (order === 'reverse') {
    indices = sourcePdf.getPageIndices().reverse();
  } else {
    indices = order
      .map((p) => p - 1)
      .filter((idx) => idx >= 0 && idx < totalPages);
  }

  if (indices.length === 0) {
    indices = sourcePdf.getPageIndices();
  }

  const copiedPages = await newPdf.copyPages(sourcePdf, indices);
  copiedPages.forEach((page) => newPdf.addPage(page));

  return await newPdf.save();
}

// 19. Duplicate Pages
export async function duplicatePdfPages(
  file: File,
  pageNumbersToDuplicate: number[]
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const newPdf = await PDFDocument.create();
  const totalPages = sourcePdf.getPageCount();

  const validPagesToDuplicate = new Set(
    pageNumbersToDuplicate
      .map((p) => p - 1)
      .filter((idx) => idx >= 0 && idx < totalPages)
  );

  for (let idx = 0; idx < totalPages; idx++) {
    const [page] = await newPdf.copyPages(sourcePdf, [idx]);
    newPdf.addPage(page);

    if (validPagesToDuplicate.has(idx)) {
      const [dupPage] = await newPdf.copyPages(sourcePdf, [idx]);
      newPdf.addPage(dupPage);
    }
    if ((idx + 1) % 25 === 0) await yieldToMain();
  }

  return await newPdf.save();
}

// 19b. Render Lightweight Visual Page Thumbnails for Organize / Split / Delete / Duplicate Grid
export async function renderPdfPageThumbnails(
  file: File,
  maxPages = 24
): Promise<{ totalPages: number; thumbnails: Record<number, string> }> {
  const thumbnails: Record<number, string> = {};
  // For heavy PDFs (>60 MB) or when caller requests 0 thumbs, count pages via O(1) Ultra-Fast /Pages /Count (<50 ms, <5 MB RAM on 10 GB / 1M+ pages!)
  if (maxPages <= 0 || file.size > 60 * 1024 * 1024) {
    try {
      const { countPdfPagesUltraFast } = await import('./heavyEngines/ultraScaleSplitEngine');
      const instantCount = await countPdfPagesUltraFast(file);
      if (instantCount > 0) {
        return { totalPages: instantCount, thumbnails };
      }
    } catch {
      // Fall through to full disk-sliced count if /Count was missing
    }
    try {
      const { countPdfPagesDiskSliced } = await import('./heavyEngines/diskSlicePdfSplitter');
      const totalPages = await countPdfPagesDiskSliced(file);
      if (totalPages > 0) {
        return { totalPages, thumbnails };
      }
    } catch {
      // Fallback to PDF.js only if file fits safely inside ArrayBuffer limits
    }
    if (file.size > 350 * 1024 * 1024) {
      return { totalPages: 0, thumbnails };
    }
  }

  const pdfjsLib = await getPdfJs();
  const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
  try {
    const totalPages = pdf.numPages;
    if (maxPages <= 0 || file.size > 60 * 1024 * 1024) {
      return { totalPages, thumbnails };
    }
    const isMediumHeavy = file.size > 25 * 1024 * 1024;
    const effectiveMax = isMediumHeavy ? Math.min(maxPages, 6) : maxPages;
    const limit = Math.min(totalPages, effectiveMax);
    const desiredScale = isMediumHeavy ? 0.28 : 0.42;

    for (let i = 1; i <= limit; i++) {
      let canvas: HTMLCanvasElement | null = null;
      let page: Awaited<ReturnType<typeof pdf.getPage>> | null = null;
      try {
        page = await pdf.getPage(i);
        const baseVp = page.getViewport({ scale: 1 });
        const safeScale = clampCanvasScale(baseVp.width, baseVp.height, desiredScale, 1200, 1_400_000);
        const vp = page.getViewport({ scale: safeScale });
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          thumbnails[i] = canvas.toDataURL('image/jpeg', 0.72);
        }
      } catch {
        // skip individual thumbnail failure
      } finally {
        releaseCanvas(canvas);
        cleanupPdfJsPage(page);
      }
      if (isMediumHeavy) {
        await new Promise((r) => setTimeout(r, 28));
      } else {
        await yieldToMain();
      }
    }

    return { totalPages, thumbnails };
  } finally {
    await cleanup();
  }
}

// Helper: Detect truly blank PDF pages (no text + >=99.4% blank white pixels, streams via 64 KB slices)
export async function detectBlankPdfPages(
  file: File,
  onProgress?: (pct: number, msg: string) => void
): Promise<number[]> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  const pdfjsLib = await getPdfJs();
  const blankPages: number[] = [];
  const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);

  try {
    const total = pdf.numPages;
    for (let i = 1; i <= total; i++) {
      checkCancelled();
      let canvas: HTMLCanvasElement | null = null;
      let page: Awaited<ReturnType<typeof pdf.getPage>> | null = null;
      try {
        page = await pdf.getPage(i);
        const txt = await page.getTextContent();
        const hasText = txt.items.some((it) => 'str' in it && !!(it as { str?: string }).str?.trim());
        if (hasText) continue;

        const baseVp = page.getViewport({ scale: 1 });
        const safeScale = clampCanvasScale(baseVp.width, baseVp.height, 0.25, 1024, 1_000_000);
        const vp = page.getViewport({ scale: safeScale });
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const totalPx = data.length / 4;
        let nonWhite = 0;
        for (let p = 0; p < data.length; p += 4) {
          if (data[p] < 245 || data[p + 1] < 245 || data[p + 2] < 245) {
            nonWhite++;
          }
        }
        if (totalPx > 0 && nonWhite / totalPx < 0.006) {
          blankPages.push(i);
        }
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
        // skip unreadable page
      } finally {
        releaseCanvas(canvas);
        cleanupPdfJsPage(page);
      }
      if (i % 5 === 0 || i === total) {
        onProgress?.(
          Math.min(58, 12 + Math.round((i / Math.max(1, total)) * 46)),
          `Scanning page ${i} of ${total} for blank sheets (${blankPages.length} found)...`
        );
      }
      if (i % 10 === 0) await yieldToMain();
    }
  } finally {
    unregisterCancel();
    await cleanup();
  }

  return blankPages;
}

// Helper: Parse strict ordered explicit page sequence or ranges (e.g. "3, 1-2, 5")
function parseOrderedPagesInput(input: string | undefined, totalPages: number): number[] {
  if (!input || !input.trim() || input.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const out: number[] = [];
  input.split(',').forEach((seg) => {
    const t = seg.trim();
    if (!t) return;
    if (t.includes('-')) {
      const [aRaw, bRaw] = t.split('-');
      const a = parseInt(aRaw.trim(), 10);
      const b = parseInt(bRaw.trim(), 10);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const lo = Math.max(1, Math.min(totalPages, a));
        const hi = Math.max(1, Math.min(totalPages, b));
        if (a <= b) {
          for (let p = lo; p <= hi; p++) out.push(p);
        } else {
          for (let p = hi; p >= lo; p--) out.push(p);
        }
      }
    } else {
      const n = parseInt(t, 10);
      if (Number.isFinite(n) && n >= 1 && n <= totalPages) {
        out.push(n);
      }
    }
  });
  return out;
}

// 19c. Advanced Split PDF (Ultra-Scale 10 GB+ / 1M+ Pages Engine + Isolated Streaming Split Worker)
export async function splitPdfAdvanced(
  file: File,
  options: Parameters<typeof import('./heavyEngines/splitEngine').splitPdfAdvancedEngine>[1]
): ReturnType<typeof import('./heavyEngines/splitEngine').splitPdfAdvancedEngine> {
  const { splitPdfAdvancedEngine } = await import('./heavyEngines/splitEngine');
  return splitPdfAdvancedEngine(file, options);
}

// 19d. Advanced Remove Pages (Ranges, Odd, Even, Auto Blank Detection, Keep-Only Invert)
export async function removePdfPagesAdvanced(
  file: File,
  options: {
    mode: 'custom' | 'odd' | 'even' | 'blank' | 'keep-only';
    pagesInput?: string;
  }
): Promise<{
  bytes: Uint8Array;
  removedPages: number[];
  remainingCount: number;
  originalCount: number;
}> {
  if (options.mode !== 'blank' && isHeavyPdfWorkerAvailable()) {
    try {
      const workerMode = options.mode;
      const workerRes = await runInHeavyPdfWorker<{
        buffer: ArrayBuffer;
        removedPages: number[];
        remainingCount: number;
        originalCount: number;
      }>((id) => ({
        id,
        kind: 'remove-pages',
        file,
        options: { mode: workerMode, pagesInput: options.pagesInput },
      }));
      return {
        bytes: new Uint8Array(workerRes.buffer),
        removedPages: workerRes.removedPages,
        remainingCount: workerRes.remainingCount,
        originalCount: workerRes.originalCount,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const totalPages = sourcePdf.getPageCount();
  let removedPages: number[] = [];

  if (options.mode === 'odd') {
    for (let p = 1; p <= totalPages; p++) {
      if (p % 2 === 1) removedPages.push(p);
    }
  } else if (options.mode === 'even') {
    for (let p = 1; p <= totalPages; p++) {
      if (p % 2 === 0) removedPages.push(p);
    }
  } else if (options.mode === 'blank') {
    removedPages = await detectBlankPdfPages(file);
    if (removedPages.length === 0) {
      throw new Error('No blank pages were detected inside this PDF.');
    }
  } else if (options.mode === 'keep-only') {
    const raw = (options.pagesInput || '').trim();
    if (!raw) throw new Error('Enter the page numbers or ranges you want to keep.');
    const keepList = parseOrderedPagesInput(raw, totalPages);
    if (keepList.length === 0) {
      throw new Error(`No valid page numbers found (PDF has ${totalPages} page${totalPages > 1 ? 's' : ''}).`);
    }
    const keepSet = new Set(keepList);
    for (let p = 1; p <= totalPages; p++) {
      if (!keepSet.has(p)) removedPages.push(p);
    }
  } else {
    const raw = (options.pagesInput || '').trim();
    if (!raw) throw new Error('Enter page numbers or ranges to delete (e.g. 2, 4-5).');
    removedPages = parseOrderedPagesInput(raw, totalPages);
    removedPages = Array.from(new Set(removedPages)).sort((a, b) => a - b);
    if (removedPages.length === 0) {
      throw new Error(`No valid page numbers found (PDF has ${totalPages} page${totalPages > 1 ? 's' : ''}).`);
    }
  }

  const removeIdxSet = new Set(removedPages.map((p) => p - 1));
  const pagesToKeep = sourcePdf.getPageIndices().filter((idx) => !removeIdxSet.has(idx));

  if (pagesToKeep.length === 0) {
    throw new Error('Cannot delete every page in the PDF. At least 1 page must remain.');
  }

  const newPdf = await PDFDocument.create();
  for (let i = 0; i < pagesToKeep.length; i += 25) {
    const copiedPages = await newPdf.copyPages(sourcePdf, pagesToKeep.slice(i, i + 25));
    copiedPages.forEach((p) => newPdf.addPage(p));
    await yieldToMain();
  }

  return {
    bytes: await newPdf.save(),
    removedPages,
    remainingCount: pagesToKeep.length,
    originalCount: totalPages,
  };
}

// 19e. Advanced Organize PDF (Reorder, Per-Page Rotate, Delete, Duplicate, Blank Insert, Optional Page Numbers)
export interface OrganizePageStep {
  sourcePage: number | 'blank';
  rotation?: number;
}

export async function organizePdfAdvanced(
  file: File,
  plan: OrganizePageStep[],
  options?: {
    addPageNumbers?: boolean;
  }
): Promise<{
  bytes: Uint8Array;
  totalPages: number;
}> {
  if (!plan || plan.length === 0) {
    throw new Error('At least one page must remain in the organized PDF.');
  }

  if (isHeavyPdfWorkerAvailable()) {
    try {
      const workerRes = await runInHeavyPdfWorker<{ buffer: ArrayBuffer; totalPages: number }>((id) => ({
        id,
        kind: 'organize-pages',
        file,
        plan,
        addPageNumbers: options?.addPageNumbers,
      }));
      return {
        bytes: new Uint8Array(workerRes.buffer),
        totalPages: workerRes.totalPages,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  const { PDFDocument, rgb, degrees, StandardFonts } = await getPdfLib();

  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const sourceCount = sourcePdf.getPageCount();
  const newPdf = await PDFDocument.create();

  // Reference page dimensions for inserted blank pages
  const refPage = sourcePdf.getPage(0);
  const refSize = refPage ? refPage.getSize() : { width: 595.28, height: 841.89 };

  let stepIdx = 0;
  while (stepIdx < plan.length) {
    const step = plan[stepIdx];
    if (step.sourcePage === 'blank') {
      const blank = newPdf.addPage([refSize.width, refSize.height]);
      if (step.rotation) {
        blank.setRotation(degrees(((step.rotation % 360) + 360) % 360));
      }
      stepIdx++;
      continue;
    }

    // Batch consecutive non-blank steps cleanly
    const batchSteps: Array<{ srcIdx: number; rotation: number }> = [];
    while (stepIdx < plan.length && batchSteps.length < 25) {
      const cur = plan[stepIdx];
      if (cur.sourcePage === 'blank') break;
      const srcIdx = cur.sourcePage - 1;
      if (srcIdx >= 0 && srcIdx < sourceCount) {
        batchSteps.push({ srcIdx, rotation: cur.rotation || 0 });
      }
      stepIdx++;
    }
    if (batchSteps.length > 0) {
      const copiedList = await newPdf.copyPages(
        sourcePdf,
        batchSteps.map((b) => b.srcIdx)
      );
      copiedList.forEach((copied, i) => {
        const extraRot = batchSteps[i].rotation;
        if (extraRot !== 0) {
          const curAngle = copied.getRotation().angle || 0;
          copied.setRotation(degrees((((curAngle + extraRot) % 360) + 360) % 360));
        }
        newPdf.addPage(copied);
      });
      await yieldToMain();
    }
  }

  if (newPdf.getPageCount() === 0) {
    throw new Error('No valid pages remained after organizing.');
  }

  if (options?.addPageNumbers) {
    const font = await newPdf.embedFont(StandardFonts.Helvetica);
    const outPages = newPdf.getPages();
    const total = outPages.length;
    outPages.forEach((p, idx) => {
      const box = p.getCropBox() || p.getMediaBox();
      const cx = box.x || 0;
      const cy = box.y || 0;
      const bw = box.width || p.getSize().width;
      const bh = box.height || p.getSize().height;
      const rot = ((((Math.round((p.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
      const visW = rot === 90 || rot === 270 ? bh : bw;
      const label = `${idx + 1} / ${total}`;
      const textW = font.widthOfTextAtSize(label, 9.5);
      const vx = Math.max(12, (visW - textW) / 2);
      const vy = 16;

      let ux = cx + vx;
      let uy = cy + vy;
      if (rot === 90) {
        ux = cx + bw - vy;
        uy = cy + vx;
      } else if (rot === 180) {
        ux = cx + bw - vx;
        uy = cy + bh - vy;
      } else if (rot === 270) {
        ux = cx + vy;
        uy = cy + bh - vx;
      }

      p.drawText(label, {
        x: ux,
        y: uy,
        size: 9.5,
        font,
        rotate: degrees(rot),
        color: rgb(0.28, 0.35, 0.45),
      });
    });
  }

  return {
    bytes: await newPdf.save(),
    totalPages: newPdf.getPageCount(),
  };
}

// 19f. Advanced Duplicate Pages (Multi-Range, Repeat Count N, and Placement Strategy)
export async function duplicatePdfPagesAdvanced(
  file: File,
  options: {
    scope: 'custom' | 'all' | 'first' | 'last' | 'odd' | 'even';
    pagesInput?: string;
    totalCopies?: number;
    placement?: 'adjacent' | 'append-end' | 'reverse-end' | 'repeat-deck';
  }
): Promise<{
  bytes: Uint8Array;
  originalPages: number;
  outputPages: number;
}> {
  if (isHeavyPdfWorkerAvailable()) {
    try {
      const workerRes = await runInHeavyPdfWorker<{
        buffer: ArrayBuffer;
        originalPages: number;
        outputPages: number;
      }>((id) => ({
        id,
        kind: 'duplicate-pages',
        file,
        options,
      }));
      return {
        bytes: new Uint8Array(workerRes.buffer),
        originalPages: workerRes.originalPages,
        outputPages: workerRes.outputPages,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const totalPages = sourcePdf.getPageCount();
  const totalCopies = Math.max(2, Math.min(20, Math.round(options.totalCopies || 2)));
  const placement = options.placement || 'adjacent';

  const targetIndices = new Set<number>();
  if (options.scope === 'all') {
    for (let i = 0; i < totalPages; i++) targetIndices.add(i);
  } else if (options.scope === 'first') {
    targetIndices.add(0);
  } else if (options.scope === 'last') {
    targetIndices.add(totalPages - 1);
  } else if (options.scope === 'odd') {
    for (let i = 0; i < totalPages; i++) {
      if ((i + 1) % 2 === 1) targetIndices.add(i);
    }
  } else if (options.scope === 'even') {
    for (let i = 0; i < totalPages; i++) {
      if ((i + 1) % 2 === 0) targetIndices.add(i);
    }
  } else {
    const parsed = parsePageRangeList(options.pagesInput || '1', totalPages);
    parsed.forEach((p) => targetIndices.add(p - 1));
    if (targetIndices.size === 0) targetIndices.add(0);
  }

  const outputSequence: number[] = [];

  if (placement === 'repeat-deck') {
    for (let round = 0; round < totalCopies; round++) {
      for (let i = 0; i < totalPages; i++) {
        outputSequence.push(i);
      }
    }
  } else if (placement === 'adjacent') {
    for (let i = 0; i < totalPages; i++) {
      const count = targetIndices.has(i) ? totalCopies : 1;
      for (let c = 0; c < count; c++) {
        outputSequence.push(i);
      }
    }
  } else if (placement === 'append-end') {
    for (let i = 0; i < totalPages; i++) outputSequence.push(i);
    const sortedTargets = Array.from(targetIndices).sort((a, b) => a - b);
    for (let round = 1; round < totalCopies; round++) {
      for (const idx of sortedTargets) outputSequence.push(idx);
    }
  } else {
    // 'reverse-end'
    for (let i = 0; i < totalPages; i++) outputSequence.push(i);
    const revTargets = Array.from(targetIndices).sort((a, b) => b - a);
    for (let round = 1; round < totalCopies; round++) {
      for (const idx of revTargets) outputSequence.push(idx);
    }
  }

  const newPdf = await PDFDocument.create();
  for (let i = 0; i < outputSequence.length; i += 25) {
    const copiedList = await newPdf.copyPages(sourcePdf, outputSequence.slice(i, i + 25));
    copiedList.forEach((copied) => newPdf.addPage(copied));
    await yieldToMain();
  }

  return {
    bytes: await newPdf.save(),
    originalPages: totalPages,
    outputPages: newPdf.getPageCount(),
  };
}

// 20. Resize PDF Pages (True Proportional Content Scaling, Orientation, Margins & Page Range)
export async function resizePdfPages(
  file: File,
  sizeName: 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5' | 'Tabloid',
  options?: {
    orientation?: 'auto' | 'portrait' | 'landscape';
    scaleMode?: 'fit' | 'fill' | 'center';
    marginPt?: number;
    pageRange?: string;
  }
): Promise<Uint8Array> {
  const { PDFDocument, degrees } = await getPdfLib();
  const dimensionsMap: Record<string, [number, number]> = {
    A5: [419.53, 595.28],
    A4: [595.28, 841.89],
    Letter: [612.0, 792.0],
    Legal: [612.0, 1008.0],
    A3: [841.89, 1190.55],
    Tabloid: [792.0, 1224.0],
  };

  const baseDim = dimensionsMap[sizeName] || dimensionsMap.A4;
  const orientation = options?.orientation || 'auto';
  const scaleMode = options?.scaleMode || 'fit';
  const marginPt = Math.max(0, Math.min(144, options?.marginPt ?? 0));

  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const fileBytes = await readyFile.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const total = sourcePdf.getPageCount();
  const newPdf = await PDFDocument.create();

  const targetSet =
    options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(options.pageRange, total))
      : null;

  for (let i = 0; i < total; i++) {
    if (targetSet && !targetSet.has(i + 1)) {
      const [copied] = await newPdf.copyPages(sourcePdf, [i]);
      newPdf.addPage(copied);
      continue;
    }

    const srcPage = sourcePdf.getPage(i);
    const rawBox = srcPage.getCropBox() || srcPage.getMediaBox();
    const cx = Math.min(rawBox.x, rawBox.x + rawBox.width);
    const cy = Math.min(rawBox.y, rawBox.y + rawBox.height);
    const bw = Math.abs(rawBox.width) || srcPage.getSize().width || 612;
    const bh = Math.abs(rawBox.height) || srcPage.getSize().height || 792;
    const rot = ((((Math.round((srcPage.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
    const visW = rot === 90 || rot === 270 ? bh : bw;
    const visH = rot === 90 || rot === 270 ? bw : bh;
    const isSrcLandscape = visW > visH;

    let targetW = baseDim[0];
    let targetH = baseDim[1];
    if (orientation === 'landscape' || (orientation === 'auto' && isSrcLandscape)) {
      targetW = Math.max(baseDim[0], baseDim[1]);
      targetH = Math.min(baseDim[0], baseDim[1]);
    } else if (orientation === 'portrait') {
      targetW = Math.min(baseDim[0], baseDim[1]);
      targetH = Math.max(baseDim[0], baseDim[1]);
    }

    const newPage = newPdf.addPage([targetW, targetH]);
    try {
      // Embed ONLY the visible CropBox so cropped margins stay clipped!
      const embedded = await newPdf.embedPage(srcPage, {
        left: cx,
        bottom: cy,
        right: cx + bw,
        top: cy + bh,
      });
      const availW = Math.max(20, targetW - marginPt * 2);
      const availH = Math.max(20, targetH - marginPt * 2);

      let s: number;
      if (scaleMode === 'fill') {
        // Proportional cover-fill (never stretches or distorts content!)
        s = Math.max(availW / Math.max(1, visW), availH / Math.max(1, visH));
      } else if (scaleMode === 'center') {
        s = Math.min(1, availW / Math.max(1, visW), availH / Math.max(1, visH));
      } else {
        s = Math.min(availW / Math.max(1, visW), availH / Math.max(1, visH));
      }

      const drawW = visW * s;
      const drawH = visH * s;
      const dx = (targetW - drawW) / 2;
      const dy = (targetH - drawH) / 2;

      // Apply exact un-rotation so /Rotate 90/180/270 pages draw upright & centered!
      let x = dx;
      let y = dy;
      let drawAngle = 0;
      if (rot === 90) {
        drawAngle = -90;
        x = dx;
        y = dy + drawH;
      } else if (rot === 180) {
        drawAngle = 180;
        x = dx + drawW;
        y = dy + drawH;
      } else if (rot === 270) {
        drawAngle = 90;
        x = dx + drawW;
        y = dy;
      }

      newPage.drawPage(embedded, {
        x,
        y,
        xScale: s,
        yScale: s,
        rotate: degrees(drawAngle),
      });
    } catch {
      newPage.setSize(targetW, targetH);
    }
    if ((i + 1) % 25 === 0) await yieldToMain();
  }

  return await newPdf.save();
}

// 21. Edit PDF Metadata
export async function editPdfMetadata(
  file: File,
  meta: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string[];
    producer?: string;
  }
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });

  if (meta.title !== undefined) pdfDoc.setTitle(meta.title);
  if (meta.author !== undefined) pdfDoc.setAuthor(meta.author);
  if (meta.subject !== undefined) pdfDoc.setSubject(meta.subject);
  if (meta.keywords !== undefined) pdfDoc.setKeywords(meta.keywords);
  if (meta.producer !== undefined) pdfDoc.setProducer(meta.producer);
  pdfDoc.setModificationDate(new Date());

  return await pdfDoc.save();
}

// 22. Get PDF Technical Info (Full Specs, Page Breakdown, Word Stats & Font Detection)
export interface PdfPageSpecItem {
  page: number;
  widthPt: number;
  heightPt: number;
  sizeLabel: string;
  orientation: 'Portrait' | 'Landscape' | 'Square';
  wordCount: number;
}

export interface PdfInfoResult {
  pageCount: number;
  title: string;
  author: string;
  subject: string;
  creator: string;
  producer: string;
  keywords: string;
  creationDate: string;
  modificationDate: string;
  firstPageWidth: number;
  firstPageHeight: number;
  fileSizeFormatted: string;
  isEncrypted: boolean;
  totalWords: number;
  totalChars: number;
  detectedFonts: string[];
  pageSpecs: PdfPageSpecItem[];
}

function detectStandardPaperLabel(w: number, h: number): string {
  const minD = Math.min(w, h);
  const maxD = Math.max(w, h);
  if (Math.abs(minD - 595) <= 6 && Math.abs(maxD - 842) <= 6) return 'A4';
  if (Math.abs(minD - 612) <= 6 && Math.abs(maxD - 792) <= 6) return 'Letter';
  if (Math.abs(minD - 612) <= 6 && Math.abs(maxD - 1008) <= 6) return 'Legal';
  if (Math.abs(minD - 420) <= 6 && Math.abs(maxD - 595) <= 6) return 'A5';
  if (Math.abs(minD - 842) <= 6 && Math.abs(maxD - 1191) <= 6) return 'A3';
  return `${Math.round(w)}×${Math.round(h)} pt`;
}

function formatPdfMetaDate(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'Not specified';
  const cleaned = raw.trim().replace(/^D:/i, '');
  const m = cleaned.match(/^(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (m) {
    const year = Number(m[1]);
    const month = Math.max(1, Number(m[2] || '1')) - 1;
    const day = Math.max(1, Number(m[3] || '1'));
    const hour = Number(m[4] || '0');
    const min = Number(m[5] || '0');
    const sec = Number(m[6] || '0');
    const d = new Date(year, month, day, hour, min, sec);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString();
  }
  return raw.trim();
}

export async function getPdfInfo(
  file: File,
  options?: {
    includeWordStats?: boolean;
    includeFonts?: boolean;
    includeAllPages?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<PdfInfoResult> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const pdfjsLib = await getPdfJs();
    const { pdf: pdfJsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
    try {
      checkCancelled();
      const totalPages = pdfJsDoc.numPages || 0;
      let infoObj: Record<string, unknown> = {};
      try {
        const meta = await pdfJsDoc.getMetadata();
        if (meta?.info && typeof meta.info === 'object') {
          infoObj = meta.info as Record<string, unknown>;
        }
      } catch {
        // optional metadata
      }

      const readStr = (key: string): string => {
        const val = infoObj[key];
        return typeof val === 'string' && val.trim() ? val.trim() : 'Not specified';
      };

      const wantWordStats = options?.includeWordStats !== false;
      const wantFonts = options?.includeFonts !== false;
      const wantAllPages = options?.includeAllPages !== false;
      const textLimit = wantAllPages ? totalPages : Math.min(3, totalPages);

      let totalWords = 0;
      let totalChars = 0;
      const fontSet = new Set<string>();
      const pageSpecs: PdfPageSpecItem[] = [];
      let firstPageWidth = 0;
      let firstPageHeight = 0;

      for (let i = 1; i <= totalPages; i++) {
        checkCancelled();
        const p = await pdfJsDoc.getPage(i);
        try {
          const vp1 = p.getViewport({ scale: 1 });
          const wPt = Math.round(vp1.width);
          const hPt = Math.round(vp1.height);
          if (i === 1) {
            firstPageWidth = wPt;
            firstPageHeight = hPt;
          }

          let pWords = 0;
          if ((wantWordStats || wantFonts) && i <= textLimit) {
            const content = await p.getTextContent();
            const pageText = (content.items as Array<{ str?: string; fontName?: string }>)
              .map((item) => {
                if (wantFonts && item.fontName && content.styles?.[item.fontName]?.fontFamily) {
                  fontSet.add(content.styles[item.fontName].fontFamily);
                }
                return item.str || '';
              })
              .join(' ');
            const cleaned = pageText.trim();
            pWords = cleaned ? cleaned.split(/\s+/).length : 0;
            if (wantWordStats) {
              totalWords += pWords;
              totalChars += cleaned.length;
            }
            if (wantFonts && content.styles) {
              Object.values(content.styles).forEach((st) => {
                if (st?.fontFamily) fontSet.add(st.fontFamily);
              });
            }
          }

          const orientation: 'Portrait' | 'Landscape' | 'Square' =
            Math.abs(wPt - hPt) <= 2 ? 'Square' : wPt > hPt ? 'Landscape' : 'Portrait';
          pageSpecs.push({
            page: i,
            widthPt: wPt,
            heightPt: hPt,
            sizeLabel: detectStandardPaperLabel(vp1.width, vp1.height),
            orientation,
            wordCount: pWords,
          });
        } finally {
          cleanupPdfJsPage(p);
        }

        if (i % 10 === 0 || i === totalPages) {
          options?.onProgress?.(
            Math.min(95, Math.round((i / Math.max(1, totalPages)) * 90)),
            `Inspecting page ${i} of ${totalPages}...`
          );
          await yieldToMain();
        }
      }

      return {
        pageCount: totalPages,
        title: readStr('Title'),
        author: readStr('Author'),
        subject: readStr('Subject'),
        creator: readStr('Creator'),
        producer: readStr('Producer'),
        keywords: readStr('Keywords'),
        creationDate: formatPdfMetaDate(infoObj.CreationDate),
        modificationDate: formatPdfMetaDate(infoObj.ModDate),
        firstPageWidth,
        firstPageHeight,
        fileSizeFormatted: formatBytes(file.size),
        isEncrypted: Boolean(infoObj.IsEncrypted || infoObj.EncryptFilterName),
        totalWords,
        totalChars,
        detectedFonts: Array.from(fontSet),
        pageSpecs,
      };
    } finally {
      await cleanup();
    }
  } finally {
    unregisterCancel();
  }
}

// Helper: Coerce numeric cells when appropriate so Excel formulas work cleanly
function parseCellValue(raw: string): string | number {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^-?\d{1,12}(\.\d+)?$/.test(trimmed) && !/^0\d+/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

// 23. PDF to Excel / CSV (Coordinate-aware column clustering + Multi-sheet + Live preview rows)
export async function pdfToExcelSpreadsheet(
  file: File,
  options?: {
    delimiterMode?: 'auto' | 'comma' | 'tab' | 'spaces';
    includeStats?: boolean;
    sheetName?: string;
    outputFormat?: 'xlsx' | 'csv';
    sheetMode?: 'single' | 'per-page';
    pageRange?: string;
  }
): Promise<Blob> {
  const result = await buildPdfExcelWorkbook(file, options);
  return result.blob;
}

export async function buildPdfExcelWorkbook(
  file: File,
  options?: {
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
): Promise<{ blob: Blob; previewRows: (string | number)[][]; sheetCount: number }> {
  // Large-file streaming path (40 MB – 1 GB+): disk-sliced PDF batches + OPFS streaming XLSX/CSV/TSV/JSON writer
  if (file.size >= 150 * 1024 * 1024 || (file.size >= 40 * 1024 * 1024 && options?.ocrMode !== 'force-ocr')) {
    const { pdfToExcelDiskSlicedEngine } = await import('./heavyEngines/diskSliceOfficeSuiteEngines');
    return pdfToExcelDiskSlicedEngine(file, options);
  }
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  options?.onProgress?.(6, 'Streaming PDF pages & detecting table coordinates...');
  const rawPages = await getPdfPagesContent(file, options?.pageRange, (done, total) => {
    const pct = Math.min(54, 8 + Math.round((done / Math.max(1, total)) * 46));
    options?.onProgress?.(pct, `Reading PDF structure (${done}/${total} pages)...`);
  });
  checkCancelled();
  const ocrMode = options?.ocrMode || 'auto';
  const scannedCount = rawPages.filter((p) => isPageScannedOrBrokenText(p)).length;
  // On huge multi-page PDFs (> 35 scanned pages), avoid unintended 30-min OCR hangs unless user chose 'force-ocr' or a focused pageRange
  const shouldRunOcr =
    ocrMode === 'force-ocr'
      ? true
      : ocrMode === 'text-only'
        ? false
        : scannedCount > 0 && (scannedCount <= 35 || Boolean(options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'));

  const pagesToProcess =
    ocrMode === 'force-ocr'
      ? rawPages.map((p) => ({ ...p, text: '' }))
      : rawPages;

  let pages = rawPages;
  if (shouldRunOcr) {
    const ocrRes = await enrichScannedPagesWithOcr(file, pagesToProcess, {
      language: options?.language || 'eng',
      layoutMode: 'sparse',
      onProgress: (pct, msg) => {
        const mapped = Math.min(82, 55 + Math.round((pct / 100) * 27));
        options?.onProgress?.(mapped, msg);
      },
    });
    checkCancelled();
    // Preserve original embedded text as safe fallback if OCR returned empty for a page in force-ocr mode
    pages = ocrRes.pages.map((p, idx) =>
      p.text.trim().length > 0 ? p : rawPages[idx] || p
    );
  }
  checkCancelled();
  options?.onProgress?.(84, 'Aligning detected columns & building spreadsheet...');

  const includeStats = options?.includeStats ?? false;
  const mode = options?.delimiterMode || 'auto';
  const outputFormat = options?.outputFormat || 'xlsx';
  const sheetMode = options?.sheetMode || 'single';
  const shouldParseNums = options?.parseNumbers !== false;
  const skipBlankRows = options?.skipBlankRows !== false;
  const includePageDividers = options?.includePageDividers !== false;

  const formatCell = (raw: string): string | number => {
    const trimmed = raw.trim();
    if (!shouldParseNums) return trimmed;
    return parseCellValue(trimmed);
  };

  const extractPageRows = (page: ExtractedPdfPage): { rows: (string | number)[][]; isAlignedTable: boolean } => {
    const pageRows = page.rows || [];

    if (mode === 'auto' && pageRows.length > 0) {
      const multiCount = pageRows.filter((r) => r.cells.length >= 2).length;
      if (multiCount >= 2) {
        const out: (string | number)[][] = [];
        let ri = 0;
        let usedAlignedTable = false;
        while (ri < pageRows.length) {
          if (pageRows[ri].cells.length >= 2) {
            const tblRun: ExtractedPdfRow[] = [];
            while (ri < pageRows.length && pageRows[ri].cells.length >= 2) {
              tblRun.push(pageRows[ri]);
              ri++;
            }
            const aligned = tblRun.length >= 2 ? buildAlignedPageTable(tblRun) : null;
            if (aligned && aligned.length > 0) {
              usedAlignedTable = true;
              aligned.forEach((cells) => {
                const parsed = cells.map(formatCell);
                if (skipBlankRows && parsed.every((c) => String(c).trim() === '')) return;
                if (includeStats) {
                  const joined = cells.filter(Boolean).join(' ');
                  const words = joined.split(/\s+/).filter(Boolean).length;
                  out.push([page.pageNumber, ...parsed, words, joined.length]);
                } else {
                  out.push(parsed);
                }
              });
              continue;
            }
            for (const tr of tblRun) {
              const cells = tr.cells.map((c) => formatCell(c.text));
              if (skipBlankRows && cells.every((c) => String(c).trim() === '')) continue;
              if (includeStats) {
                const words = tr.text.split(/\s+/).filter(Boolean).length;
                out.push([page.pageNumber, ...cells, words, tr.text.length]);
              } else {
                out.push(cells);
              }
            }
          } else {
            const line = pageRows[ri].text.trim();
            if (line) {
              const parsed = /\s{3,}|\t|\|/.test(line)
                ? line.split(/\t|\||\s{3,}/).map((c) => formatCell(c))
                : [formatCell(line)];
              if (!skipBlankRows || parsed.some((c) => String(c).trim() !== '')) {
                if (includeStats) {
                  const words = line.split(/\s+/).filter(Boolean).length;
                  out.push([page.pageNumber, ...parsed, words, line.length]);
                } else {
                  out.push(parsed);
                }
              }
            }
            ri++;
          }
        }
        if (out.length > 0) return { rows: out, isAlignedTable: usedAlignedTable };
      }
    }

    const parsedRows: (string | number)[][] = [];
    for (const r of pageRows) {
      const line = r.text.trim();
      if (!line) continue;
      let parts: string[] = [];
      if (mode === 'tab') {
        parts = line.split('\t');
      } else if (mode === 'comma') {
        parts = line.split(',');
      } else if (mode === 'spaces') {
        parts = line.split(/\s{2,}/);
      } else if (r.cells.length > 1) {
        parts = r.cells.map((c) => c.text);
      } else if (line.includes('\t')) {
        parts = line.split('\t');
      } else if (line.includes('|')) {
        parts = line.split('|');
      } else if (/\s{2,}/.test(line)) {
        parts = line.split(/\s{2,}/);
      } else if (
        // Only split on commas in auto mode if line genuinely looks like unquoted CSV
        // (never shred formatted numbers like "1,250,000" or normal prose sentences!)
        !/\d,\d{3}\b/.test(line) &&
        line.split(',').length >= 3 &&
        line.split(',').every((seg) => seg.trim().length > 0 && seg.trim().length <= 26)
      ) {
        parts = line.split(',');
      } else {
        parts = [line];
      }

      const cleaned = parts.map((p) => formatCell(p));
      if (skipBlankRows && cleaned.every((c) => String(c).trim() === '')) continue;
      if (includeStats) {
        const words = line.split(/\s+/).filter(Boolean).length;
        parsedRows.push([page.pageNumber, ...cleaned, words, line.length]);
      } else {
        parsedRows.push(cleaned);
      }
    }
    return { rows: parsedRows, isAlignedTable: false };
  };

  const normalizeMatrixWidths = (rows: (string | number)[][]): (string | number)[][] => {
    let maxCols = 1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].length > maxCols) maxCols = rows[i].length;
    }
    return rows.map((r) => {
      if (r.length >= maxCols) return r;
      const padded = [...r];
      while (padded.length < maxCols) padded.push('');
      return padded;
    });
  };

  const appendStatsHeaderIfNeeded = (rows: (string | number)[][]) => {
    if (!includeStats || rows.length === 0) return;
    let maxCols = 1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].length > maxCols) maxCols = rows[i].length;
    }
    const dataCols = Math.max(1, maxCols - 3);
    const hdr: string[] = ['Page'];
    for (let c = 1; c <= dataCols; c++) {
      hdr.push(dataCols === 1 ? 'Extracted Content' : `Column ${c}`);
    }
    hdr.push('Words', 'Characters');
    rows.forEach((r) => {
      if (r.length < maxCols && r.length >= 3) {
        const tail = r.slice(r.length - 2);
        const head = r.slice(0, r.length - 2);
        while (head.length < 1 + dataCols) head.push('');
        r.splice(0, r.length, ...head, ...tail);
      }
    });
    rows.unshift(hdr);
  };

  const calcColWidths = (rows: (string | number)[][]) => {
    let maxCols = 1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].length > maxCols) maxCols = rows[i].length;
    }
    const sample = rows.length > 500 ? rows.slice(0, 500) : rows;
    return Array.from({ length: maxCols }, (_, ci) => {
      let maxLen = 8;
      for (let i = 0; i < sample.length; i++) {
        const len = String(sample[i][ci] ?? '').length;
        if (len > maxLen) maxLen = len;
      }
      return { wch: Math.min(48, Math.max(10, maxLen + 3)) };
    });
  };

  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  let previewRows: (string | number)[][] = [];
  let sheetCount = 0;

  if (sheetMode === 'per-page' && outputFormat === 'xlsx') {
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const extracted = extractPageRows(p);
      let pageMatrix = extracted.rows;
      if (pageMatrix.length === 0) {
        pageMatrix = [[`Page ${p.pageNumber} had no selectable table or text content.`]];
      } else if (includeStats) {
        appendStatsHeaderIfNeeded(pageMatrix);
      }
      const norm = normalizeMatrixWidths(pageMatrix);
      if (previewRows.length === 0) previewRows = norm.slice(0, 15);
      const ws = XLSX.utils.aoa_to_sheet(norm);
      ws['!cols'] = calcColWidths(norm);
      XLSX.utils.book_append_sheet(workbook, ws, `Page ${p.pageNumber}`.slice(0, 31));
      sheetCount++;
      if ((i + 1) % 15 === 0) await yieldToMain();
    }
  } else {
    const allRows: (string | number)[][] = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const extracted = extractPageRows(p);
      if (extracted.rows.length > 0) {
        if (includePageDividers && pages.length > 1 && allRows.length > 0 && !includeStats) {
          allRows.push([`--- Page ${p.pageNumber} ---`]);
        }
        allRows.push(...extracted.rows);
      }
      if ((i + 1) % 15 === 0) await yieldToMain();
    }
    if (allRows.length === 0) {
      allRows.push(['Notice', `No selectable text/table layer detected in ${file.name}.`]);
    } else if (includeStats) {
      appendStatsHeaderIfNeeded(allRows);
    }
    const norm = normalizeMatrixWidths(allRows);
    previewRows = norm.slice(0, 15);

    if (outputFormat === 'json') {
      checkCancelled();
      // Unified JSON schema across both standard & GB-scale engines: array of header-keyed row objects
      let jsonRecords: Record<string, string | number>[] = [];
      if (norm.length >= 2) {
        const headers = norm[0].map((v, i) => String(v ?? '').trim() || `Column_${i + 1}`);
        jsonRecords = norm.slice(1).map((row) => {
          const obj: Record<string, string | number> = {};
          for (let ci = 0; ci < Math.max(headers.length, row.length); ci++) {
            const key = headers[ci] || `Column_${ci + 1}`;
            obj[key] = row[ci] ?? '';
          }
          return obj;
        });
      } else if (norm.length === 1) {
        const obj: Record<string, string | number> = {};
        norm[0].forEach((val, i) => {
          obj[`Column_${i + 1}`] = val ?? '';
        });
        jsonRecords = [obj];
      }
      const jsonStr = JSON.stringify(jsonRecords, null, 2);
      return {
        blob: new Blob([jsonStr], { type: 'application/json;charset=utf-8' }),
        previewRows,
        sheetCount: 1,
      };
    }

    if (outputFormat === 'tsv') {
      const tsvLines: string[] = [];
      for (let i = 0; i < norm.length; i++) {
        tsvLines.push(norm[i].map((c) => String(c ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'));
        if ((i + 1) % 2000 === 0) await yieldToMain();
      }
      return {
        blob: new Blob(['\uFEFF' + tsvLines.join('\n')], { type: 'text/tab-separated-values;charset=utf-8' }),
        previewRows,
        sheetCount: 1,
      };
    }

    if (outputFormat === 'csv') {
      const csvParts: string[] = ['\uFEFF'];
      const escCsv = (val: string | number) => {
        const s = String(val ?? '');
        if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
        return s;
      };
      let chunkBuf = '';
      for (let i = 0; i < norm.length; i++) {
        chunkBuf += norm[i].map(escCsv).join(',') + '\n';
        if (chunkBuf.length >= 262144) {
          csvParts.push(chunkBuf);
          chunkBuf = '';
          await yieldToMain();
        }
      }
      if (chunkBuf.length > 0) csvParts.push(chunkBuf);
      options?.onProgress?.(98, 'Finalizing CSV spreadsheet...');
      return {
        blob: new Blob(csvParts, { type: 'text/csv;charset=utf-8' }),
        previewRows,
        sheetCount: 1,
      };
    }

    const ws = XLSX.utils.aoa_to_sheet(norm);
    ws['!cols'] = calcColWidths(norm);
    const sheetTitle = (options?.sheetName && options.sheetName.trim()) || 'Extracted Data';
    XLSX.utils.book_append_sheet(workbook, ws, sheetTitle.slice(0, 31));
    sheetCount = 1;
  }

  checkCancelled();
  options?.onProgress?.(96, 'Writing XLSX workbook...');
  const xlsxBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  return {
    blob: new Blob([xlsxBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    previewRows,
    sheetCount,
  };
  } finally {
    unregisterCancel();
  }
}

function stripInvalidPptXmlChars(text: string): string {
  return (text || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
}

async function fitImageInsideBox(
  dataUrl: string,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): Promise<{ x: number; y: number; w: number; h: number }> {
  try {
    const img = await loadImageElement(dataUrl);
    const natW = Math.max(1, img.naturalWidth || img.width || 16);
    const natH = Math.max(1, img.naturalHeight || img.height || 9);
    const scale = Math.min(boxW / natW, boxH / natH);
    const w = Math.max(0.2, natW * scale);
    const h = Math.max(0.2, natH * scale);
    return {
      x: boxX + (boxW - w) / 2,
      y: boxY + (boxH - h) / 2,
      w,
      h,
    };
  } catch {
    return { x: boxX, y: boxY, w: boxW, h: boxH };
  }
}

// 24. PDF to PowerPoint Slides (.pptx with Hybrid Visual+Text, Pure Editable Tables, or Slide Images)
export async function pdfToPowerPointSlides(
  file: File,
  options?: {
    theme?: 'navy' | 'light' | 'emerald' | 'crimson';
    ratio?: '16x9' | '4x3';
    title?: string;
    author?: string;
    bulletDensity?: 'compact' | 'detailed';
    conversionMode?: 'hybrid' | 'editable-text' | 'slide-images';
    pageRange?: string;
    includeCoverSlide?: boolean;
    language?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  // Large-file streaming path (35 MB – 1 GB+): disk-sliced PDF batches + OPFS streaming PPTX ZIP writer
  if (file.size >= 35 * 1024 * 1024) {
    const { pdfToPowerPointDiskSlicedEngine } = await import('./heavyEngines/diskSliceOfficeSuiteEngines');
    return pdfToPowerPointDiskSlicedEngine(file, options);
  }
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  const is4x3 = options?.ratio === '4x3';
  pptx.layout = is4x3 ? 'LAYOUT_4x3' : 'LAYOUT_16x9';
  pptx.author = stripInvalidPptXmlChars((options?.author && options.author.trim()) || 'Smart PDF Studio');

  const slideW = 10.0;
  const slideH = is4x3 ? 7.5 : 5.625;

  const themeKey = options?.theme || 'navy';
  const themeColors = {
    navy: { bg: '07162D', card: '1E293B', accent: '38BDF8', border: '334155', text: 'E2E8F0', title: '38BDF8', subtext: '94A3B8', tblHeader: '0F2A52' },
    light: { bg: 'F8FAFC', card: 'FFFFFF', accent: '0284C7', border: 'CBD5E1', text: '1E293B', title: '0284C7', subtext: '64748B', tblHeader: '072A66' },
    emerald: { bg: '064E3B', card: '065F46', accent: '34D399', border: '047857', text: 'F0FDF4', title: '34D399', subtext: 'A7F3D0', tblHeader: '022C22' },
    crimson: { bg: '450A0A', card: '7F1D1D', accent: 'FB7185', border: '991B1B', text: 'FFF1F2', title: 'FB7185', subtext: 'FECDD3', tblHeader: '2D0606' },
  }[themeKey];

  const conversionMode = options?.conversionMode || 'hybrid';
  const bulletDensity = options?.bulletDensity || 'detailed';
  options?.onProgress?.(10, 'Streaming PDF pages for slide extraction...');
  const rawPages = await getPdfPagesContent(file, options?.pageRange, (done, tot) => {
    options?.onProgress?.(10 + Math.round((done / Math.max(1, tot)) * 22), `Analyzing page ${done} of ${tot}...`);
  });
  checkCancelled();
  const { pages } =
    conversionMode === 'editable-text'
      ? await enrichScannedPagesWithOcr(file, rawPages, {
          language: options?.language || 'eng',
          layoutMode: 'auto',
          onProgress: (pct, msg) => {
            options?.onProgress?.(32 + Math.round((pct / 100) * 18), msg);
          },
        })
      : { pages: rawPages };
  checkCancelled();
  const docTitle = stripInvalidPptXmlChars((options?.title && options.title.trim()) || file.name.replace(/\.[^/.]+$/, '')) || 'Presentation';
  pptx.title = docTitle;

  // Pre-render page images for slide-images, hybrid, or scanned/graphical PDF pages
  const pageImageUrls = new Map<number, string>();
  const needsPageImages = conversionMode === 'slide-images' || conversionMode === 'hybrid' || pages.some((p) => !p.text.trim());
  if (needsPageImages) {
    try {
      const isVeryHeavyPdf = file.size > 180 * 1024 * 1024 || pages.length > 60;
      const isHeavyPdf = file.size > 90 * 1024 * 1024 || pages.length > 35;
      const targetIndices = pages.map((p) => p.pageNumber);
      const rendered = await convertPdfToAllImages(file, 'image/jpeg', {
        scale: isVeryHeavyPdf
          ? conversionMode === 'slide-images' ? 1.15 : 0.95
          : conversionMode === 'slide-images' ? (isHeavyPdf ? 1.3 : 2.0) : isHeavyPdf ? 1.1 : 1.7,
        quality: isVeryHeavyPdf ? 0.76 : isHeavyPdf ? 0.8 : conversionMode === 'slide-images' ? 0.92 : 0.9,
        pageIndices: targetIndices,
        skipZip: true,
        onProgress: (pct, msg) => {
          options?.onProgress?.(44 + Math.round((pct / 100) * 36), msg);
        },
      });
      checkCancelled();
      rendered.pages.forEach((rp) => pageImageUrls.set(rp.pageNumber, rp.dataUrl));
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      // continue cleanly without raster thumbnails if rendering fails
    }
  }
  checkCancelled();
  options?.onProgress?.(82, 'Building PowerPoint (.pptx) slides...');

  // 1. Optional Cover Slide (omitted on slide-images mode for direct 1:1 page deck)
  const includeCover = options?.includeCoverSlide !== false && conversionMode !== 'slide-images';
  if (includeCover) {
    const coverSlide = pptx.addSlide();
    coverSlide.background = { color: themeColors.bg };

    coverSlide.addShape(pptx.ShapeType.rect, {
      x: 1.0,
      y: slideH * 0.27,
      w: slideW - 2.0,
      h: 0.07,
      fill: { color: themeColors.accent },
    });

    coverSlide.addText(docTitle.toUpperCase(), {
      x: 0.8,
      y: slideH * 0.32,
      w: slideW - 1.6,
      h: 1.3,
      fontSize: 24,
      fontFace: 'Arial',
      bold: true,
      color: themeColors.title,
      align: 'center',
      valign: 'middle',
    });

    coverSlide.addText(`Presentation Deck • ${pages.length} Page${pages.length > 1 ? 's' : ''}`, {
      x: 1.0,
      y: slideH * 0.63,
      w: slideW - 2.0,
      h: 0.45,
      fontSize: 13,
      fontFace: 'Arial',
      color: themeColors.subtext,
      align: 'center',
    });

    coverSlide.addText(`Prepared by ${pptx.author} • Smart PDF Studio`, {
      x: 1.0,
      y: slideH * 0.74,
      w: slideW - 2.0,
      h: 0.4,
      fontSize: 10,
      fontFace: 'Arial',
      color: themeColors.accent,
      align: 'center',
    });
  }

  // 2. Content Slides
  let contentSlideCount = 0;

  const addSlideFooter = (slide: pptxgen.Slide, pageNum: number, slideNum: number) => {
    slide.addText(stripInvalidPptXmlChars(`${docTitle}  |  Slide ${slideNum} • Page ${pageNum}`), {
      x: 0.6,
      y: slideH - 0.36,
      w: slideW - 1.2,
      h: 0.26,
      fontSize: 8.5,
      fontFace: 'Arial',
      color: themeColors.subtext,
      align: 'right',
    });
  };

  const addSlideHeader = (slide: pptxgen.Slide, headingText: string) => {
    slide.addText(stripInvalidPptXmlChars(headingText), {
      x: 0.6,
      y: 0.3,
      w: slideW - 1.2,
      h: 0.52,
      fontSize: 17,
      fontFace: 'Arial',
      bold: true,
      color: themeColors.title,
      valign: 'middle',
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.6,
      y: 0.86,
      w: slideW - 1.2,
      h: 0.03,
      fill: { color: themeColors.accent },
    });
  };

  for (const page of pages) {
    checkCancelled();
    const pageImg = pageImageUrls.get(page.pageNumber);

    // Pure visual / scanned PDF page or Exact Slide Images mode
    if (conversionMode === 'slide-images' || (!page.text.trim() && pageImg)) {
      contentSlideCount++;
      const slide = pptx.addSlide();
      slide.background = { color: themeColors.bg };
      if (pageImg) {
        const fitted = await fitImageInsideBox(pageImg, 0.28, 0.22, slideW - 0.56, slideH - 0.66);
        slide.addShape(pptx.ShapeType.rect, {
          x: fitted.x - 0.03,
          y: fitted.y - 0.03,
          w: fitted.w + 0.06,
          h: fitted.h + 0.06,
          fill: { color: themeColors.card },
          line: { color: themeColors.border, width: 0.75 },
        });
        slide.addImage({
          data: pageImg,
          x: fitted.x,
          y: fitted.y,
          w: fitted.w,
          h: fitted.h,
        });
      }
      addSlideFooter(slide, page.pageNumber, contentSlideCount);
      continue;
    }

    const rows = page.rows || [];
    const lines = (page.lines || []).map((l) => stripInvalidPptXmlChars(l).trim()).filter(Boolean);
    if (lines.length === 0 && !pageImg) continue;

    // Smart heading detection across the top rows instead of blindly grabbing line[0]
    let headingIdx = -1;
    if (rows.length > 0) {
      const topWindow = rows.slice(0, Math.min(3, rows.length));
      const explicitIdx = topWindow.findIndex((r) => r.isHeading);
      if (explicitIdx >= 0) {
        headingIdx = explicitIdx;
      } else {
        const sizes = rows.map((r) => r.fontSize).sort((a, b) => a - b);
        const medianSize = sizes[Math.floor(sizes.length / 2)] || 11;
        let bestFontIdx = 0;
        let bestFont = 0;
        topWindow.forEach((r, idx) => {
          if (r.text.trim().length <= 95 && r.fontSize > bestFont) {
            bestFont = r.fontSize;
            bestFontIdx = idx;
          }
        });
        headingIdx = bestFont >= medianSize * 1.12 || rows[0].cells.length === 1 ? bestFontIdx : 0;
      }
    }

    const rawHeading = stripInvalidPptXmlChars(
      (headingIdx >= 0 && rows[headingIdx]?.text) || lines[0] || `Page ${page.pageNumber}`
    ).trim();
    const slideHeading = rawHeading.length > 68 ? rawHeading.slice(0, 65) + '...' : rawHeading;

    // Build contiguous segments of tables and merged prose/bullets excluding the picked slide heading row
    type PageSegment =
      | { kind: 'table'; matrix: string[][] }
      | { kind: 'text'; items: Array<{ text: string; isHeading?: boolean; isList?: boolean }> };

    const remainingRows = groupConsecutiveProseRows(
      rows.filter((_, idx) => idx !== headingIdx),
      page.width
    );
    const segments: PageSegment[] = [];
    let rIdx = 0;
    while (rIdx < remainingRows.length) {
      if (remainingRows[rIdx].cells.length >= 2) {
        const tblRun: ExtractedPdfRow[] = [];
        while (rIdx < remainingRows.length && remainingRows[rIdx].cells.length >= 2) {
          tblRun.push(remainingRows[rIdx]);
          rIdx++;
        }
        const aligned = buildAlignedPageTable(tblRun);
        if (aligned && aligned.length >= 2) {
          segments.push({
            kind: 'table',
            matrix: aligned.map((row) => row.map((cell) => stripInvalidPptXmlChars(cell))),
          });
          continue;
        }
        const fallbackItems = tblRun
          .map((r) => ({ text: stripInvalidPptXmlChars(r.text).trim(), isHeading: r.isHeading, isList: r.isList }))
          .filter((item) => item.text.length > 0);
        if (fallbackItems.length > 0) {
          const prev = segments[segments.length - 1];
          if (prev && prev.kind === 'text') prev.items.push(...fallbackItems);
          else segments.push({ kind: 'text', items: fallbackItems });
        }
      } else {
        const cur = remainingRows[rIdx];
        const cleanText = stripInvalidPptXmlChars(cur.text).trim();
        if (cleanText) {
          const prev = segments[segments.length - 1];
          const item = { text: cleanText, isHeading: cur.isHeading, isList: cur.isList };
          if (prev && prev.kind === 'text') prev.items.push(item);
          else segments.push({ kind: 'text', items: [item] });
        }
        rIdx++;
      }
    }

    if (segments.length === 0) {
      const fallbackText = lines
        .slice(1)
        .map((l) => ({ text: stripInvalidPptXmlChars(l) }))
        .filter((i) => i.text.length > 0);
      if (fallbackText.length > 0) {
        segments.push({ kind: 'text', items: fallbackText });
      } else {
        segments.push({ kind: 'text', items: [{ text: rawHeading }] });
      }
    }

    let pageThumbAttached = false;

    for (const seg of segments) {
      if (seg.kind === 'table') {
        const rawMatrix = seg.matrix;
        const maxCols = Math.min(10, Math.max(...rawMatrix.map((r) => r.length), 1));
        const trimmedMatrix = rawMatrix.map((r) => {
          const cells = r.slice(0, maxCols);
          while (cells.length < maxCols) cells.push('');
          return cells;
        });

        const headerRow = trimmedMatrix[0];
        const dataRows = trimmedMatrix.slice(1);
        const rowsPerSlide = bulletDensity === 'compact' ? 8 : 11;

        for (let start = 0; start < Math.max(1, dataRows.length); start += rowsPerSlide) {
          contentSlideCount++;
          const chunkRows = dataRows.length > 0 ? [headerRow, ...dataRows.slice(start, start + rowsPerSlide)] : [headerRow];
          const slide = pptx.addSlide();
          slide.background = { color: themeColors.bg };
          addSlideHeader(slide, start === 0 ? slideHeading : `${slideHeading} (Table Cont.)`);

          const showImgSide = conversionMode === 'hybrid' && !pageThumbAttached && !!pageImg;
          if (showImgSide) pageThumbAttached = true;
          const tblW = showImgSide ? slideW * 0.6 : slideW - 1.2;

          // Compute content-aware column widths so narrow numeric cols don't push text cols too tiny
          const colWeights = Array.from({ length: maxCols }, (_, ci) => {
            const maxLen = Math.max(...chunkRows.map((r) => (r[ci] || '').length), 4);
            return Math.min(36, Math.max(6, maxLen));
          });
          const weightSum = colWeights.reduce((acc, v) => acc + v, 0) || maxCols;
          const colW = colWeights.map((w) => Number(((w / weightSum) * tblW).toFixed(3)));

          const tblFontSize = maxCols > 6 ? 8 : bulletDensity === 'compact' ? 9.5 : 8.5;
          const pptRows = chunkRows.map((r, ri) =>
            r.map((cell) => ({
              text: cell || ' ',
              options: {
                bold: ri === 0,
                color: ri === 0 ? 'FFFFFF' : themeColors.text,
                fill: { color: ri === 0 ? themeColors.tblHeader : ri % 2 === 1 ? themeColors.card : themeColors.bg },
                fontSize: tblFontSize,
                fontFace: 'Arial',
                border: { pt: 0.5, color: themeColors.border },
                valign: 'middle' as const,
                margin: [3, 5, 3, 5] as [number, number, number, number],
              },
            }))
          );

          slide.addTable(pptRows, {
            x: 0.6,
            y: 1.04,
            w: tblW,
            colW,
            autoPage: false,
          });

          if (showImgSide && pageImg) {
            const fitted = await fitImageInsideBox(pageImg, 0.78 + tblW, 1.04, slideW - tblW - 1.38, slideH - 1.56);
            slide.addImage({
              data: pageImg,
              x: fitted.x,
              y: fitted.y,
              w: fitted.w,
              h: fitted.h,
            });
          }

          addSlideFooter(slide, page.pageNumber, contentSlideCount);
        }
        continue;
      }

      // Text / Subheadings / Bullets chunked cleanly by item count AND estimated wrapped line budget
      const bulletFontSize = bulletDensity === 'compact' ? 12.5 : 10.5;
      const maxItemsPerSlide = bulletDensity === 'compact' ? 6 : 9;
      const maxLineBudget = bulletDensity === 'compact' ? 11 : 16;

      let cursor = 0;
      let chunkIndex = 0;
      while (cursor < seg.items.length) {
        const showImgSide = conversionMode === 'hybrid' && !pageThumbAttached && !!pageImg;
        const cardW = showImgSide ? slideW * 0.58 : slideW - 1.2;
        const charsPerLine = Math.max(36, Math.floor((cardW - 0.5) * (bulletFontSize <= 11 ? 14 : 11.5)));

        const batch: Array<{ text: string; isHeading?: boolean; isList?: boolean }> = [];
        let usedLines = 0;
        while (cursor < seg.items.length && batch.length < maxItemsPerSlide) {
          const item = seg.items[cursor];
          const clean = item.text.replace(/^[•●▪◦\-*]\s*/, '');
          const estLines = Math.max(1, Math.ceil(clean.length / charsPerLine));
          if (batch.length > 0 && usedLines + estLines > maxLineBudget) break;
          batch.push(item);
          usedLines += estLines;
          cursor++;
        }

        contentSlideCount++;
        if (showImgSide) pageThumbAttached = true;

        const slide = pptx.addSlide();
        slide.background = { color: themeColors.bg };
        addSlideHeader(slide, chunkIndex === 0 ? slideHeading : `${slideHeading} (Cont.)`);

        const cardH = slideH - 1.52;
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.6,
          y: 1.04,
          w: cardW,
          h: cardH,
          fill: { color: themeColors.card },
          line: { color: themeColors.border, width: 1 },
        });

        const formattedTextItems = batch.map((item) => {
          const cleaned = item.text.replace(/^[•●▪◦\-*]\s*/, '');
          const isSub = !!item.isHeading && !item.isList;
          return {
            text: cleaned,
            options: {
              fontSize: isSub ? bulletFontSize + 1.5 : bulletFontSize,
              fontFace: 'Arial',
              bold: isSub,
              color: isSub ? themeColors.title : themeColors.text,
              bullet: !isSub,
              paraSpaceAfter: bulletDensity === 'compact' ? 9 : 5.5,
            },
          };
        });

        slide.addText(formattedTextItems, {
          x: 0.82,
          y: 1.2,
          w: cardW - 0.44,
          h: cardH - 0.32,
          valign: 'top',
        });

        if (showImgSide && pageImg) {
          const fitted = await fitImageInsideBox(pageImg, 0.78 + cardW, 1.04, slideW - cardW - 1.38, cardH);
          slide.addImage({
            data: pageImg,
            x: fitted.x,
            y: fitted.y,
            w: fitted.w,
            h: fitted.h,
          });
        }

        addSlideFooter(slide, page.pageNumber, contentSlideCount);
        chunkIndex++;
      }
    }
  }

  if (contentSlideCount === 0) {
    const fallbackSlide = pptx.addSlide();
    fallbackSlide.background = { color: themeColors.bg };
    addSlideHeader(fallbackSlide, docTitle);
    fallbackSlide.addText(
      [{ text: 'No readable slide content was found inside this PDF.', options: { fontSize: 13, color: themeColors.text } }],
      { x: 0.8, y: 1.4, w: slideW - 1.6, h: 3.5 }
    );
  }

  checkCancelled();
  options?.onProgress?.(95, 'Packaging PowerPoint (.pptx) deck...');
  const ab = (await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer;
  return new Blob([ab], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  } finally {
    unregisterCancel();
  }
}

// Editable AcroForm Vector PDF Generator (allows clicking & editing text directly inside PDF viewers/Acrobat)
async function buildEditableAcroFormPdf(
  blocks: RichDocBlock[],
  options?: {
    title?: string;
    fontSize?: number;
    margin?: 'compact' | 'normal' | 'wide';
    orientation?: 'portrait' | 'landscape';
    showPageNumbers?: boolean;
    fontColor?: string;
    headingColor?: string;
    fontFamily?: 'helvetica' | 'times' | 'courier';
    lineSpacing?: 'compact' | 'normal' | 'relaxed';
    headingStyle?: 'dark-bold' | 'underline' | 'accent-bar';
  }
): Promise<Blob> {
  const { PDFDocument, rgb, StandardFonts } = await getPdfLib();
  const pdfDoc = await PDFDocument.create();
  const toWinAnsiSafe = (input: string): string =>
    input
      .replace(/\u2026/g, '...')
      .replace(/[\u2010\u2011\u2012]/g, '-')
      .replace(/\u20B9/g, 'Rs.')
      .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/g, ' ');

  if (options?.title) pdfDoc.setTitle(toWinAnsiSafe(options.title));
  pdfDoc.setCreator('Smart PDF Studio');

  const form = pdfDoc.getForm();
  const fam = options?.fontFamily || 'helvetica';
  const regularFont = await pdfDoc.embedFont(
    fam === 'times'
      ? StandardFonts.TimesRoman
      : fam === 'courier'
        ? StandardFonts.Courier
        : StandardFonts.Helvetica
  );
  const boldFont = await pdfDoc.embedFont(
    fam === 'times'
      ? StandardFonts.TimesRomanBold
      : fam === 'courier'
        ? StandardFonts.CourierBold
        : StandardFonts.HelveticaBold
  );

  const orientation = options?.orientation || 'portrait';
  const pageW = orientation === 'landscape' ? 841.89 : 595.28;
  const pageH = orientation === 'landscape' ? 595.28 : 841.89;
  const marginPt = options?.margin === 'compact' ? 36 : options?.margin === 'wide' ? 68 : 50;
  const contentW = pageW - marginPt * 2;
  const basePt = options?.fontSize || 11;
  const lineSpacingMult = options?.lineSpacing === 'compact' ? 1.25 : options?.lineSpacing === 'relaxed' ? 1.65 : 1.45;
  const [br, bg, bb] = parseHexRgbTuple(options?.fontColor, [30, 41, 59]);
  const [hr, hg, hb] = parseHexRgbTuple(options?.headingColor, [9, 19, 38]);
  const bodyColor = rgb(br / 255, bg / 255, bb / 255);
  const headColor = rgb(hr / 255, hg / 255, hb / 255);
  const headingStyle = options?.headingStyle || 'dark-bold';

  const pages: PDFPage[] = [];
  let page = pdfDoc.addPage([pageW, pageH]);
  pages.push(page);
  let cursorTop = marginPt;
  const bottomLimit = pageH - marginPt - 28;
  let fieldCounter = 0;

  const newPage = () => {
    page = pdfDoc.addPage([pageW, pageH]);
    pages.push(page);
    cursorTop = marginPt;
  };

  const countWrappedLines = (text: string, font: PDFFont, size: number, maxW: number): number => {
    const safeMaxW = Math.max(40, maxW - 8);
    const paras = text.split(/\r?\n/);
    let total = 0;
    for (const para of paras) {
      if (!para.trim()) {
        total += 1;
        continue;
      }
      const words = para.split(/\s+/);
      let line = '';
      for (const w of words) {
        const cand = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(cand, size) <= safeMaxW) {
          line = cand;
        } else {
          if (line) total += 1;
          const wordW = font.widthOfTextAtSize(w, size);
          if (wordW > safeMaxW) {
            const extraLines = Math.max(1, Math.ceil(wordW / safeMaxW) - 1);
            total += extraLines;
          }
          line = w;
        }
      }
      if (line) total += 1;
    }
    return Math.max(1, total);
  };

  const addEditableBlockField = (
    text: string,
    opts: {
      size: number;
      bold?: boolean;
      color: ReturnType<typeof rgb>;
      extraGap?: number;
      prefix?: string;
      indentLeft?: number;
      accentBar?: boolean;
      underlineThickness?: number;
      quoteBg?: boolean;
    }
  ) => {
    const rawBlock = opts.prefix ? `${opts.prefix}${text}` : text;
    const cleanText = toWinAnsiSafe(rawBlock).trimEnd();
    const fontToUse = opts.bold ? boldFont : regularFont;
    const indent = opts.indentLeft ?? 0;
    const fieldW = Math.max(80, contentW - indent);
    const linesCount = countWrappedLines(cleanText, fontToUse, opts.size, fieldW);
    const boxHeight = Math.max(opts.size * 1.6, linesCount * opts.size * lineSpacingMult + 8);
    if (cursorTop + boxHeight > bottomLimit && cursorTop > marginPt + 12) {
      newPage();
    }
    const yBottom = Math.max(marginPt, pageH - cursorTop - boxHeight);

    if (opts.quoteBg) {
      page.drawRectangle({
        x: marginPt,
        y: yBottom,
        width: contentW,
        height: boxHeight,
        color: rgb(0.97, 0.98, 0.99),
      });
    }
    if (opts.accentBar) {
      page.drawRectangle({
        x: marginPt,
        y: yBottom + 2,
        width: 3,
        height: Math.max(10, boxHeight - 4),
        color: headColor,
      });
    }

    fieldCounter += 1;
    const tf = form.createTextField(`editable_block_${fieldCounter}`);
    tf.enableMultiline();
    tf.setText(cleanText);
    tf.setFontSize(opts.size);
    tf.addToPage(page, {
      x: marginPt + indent,
      y: yBottom,
      width: fieldW,
      height: boxHeight,
      font: fontToUse,
      textColor: opts.color,
      borderWidth: 0,
    });
    tf.defaultUpdateAppearances(fontToUse);

    if (opts.underlineThickness && opts.underlineThickness > 0) {
      page.drawLine({
        start: { x: marginPt, y: yBottom + 1.5 },
        end: { x: pageW - marginPt, y: yBottom + 1.5 },
        thickness: opts.underlineThickness,
        color: headColor,
      });
    }

    cursorTop += boxHeight + (opts.extraGap ?? 6);
  };

  if (options?.title) {
    addEditableBlockField(options.title, {
      size: Math.min(22, basePt + 6),
      bold: true,
      color: headColor,
      extraGap: 10,
      underlineThickness: 1.2,
    });
  }

  for (const block of blocks) {
    if (block.type === 'pagebreak') {
      newPage();
      continue;
    }
    if (block.type === 'hr') {
      if (cursorTop + 14 > bottomLimit) newPage();
      page.drawLine({
        start: { x: marginPt, y: pageH - cursorTop - 6 },
        end: { x: pageW - marginPt, y: pageH - cursorTop - 6 },
        thickness: 0.75,
        color: rgb(0.78, 0.83, 0.88),
      });
      cursorTop += 14;
      continue;
    }
    if (block.type === 'h1' || block.type === 'h2' || block.type === 'h3') {
      const sz = block.type === 'h1' ? basePt + 5 : block.type === 'h2' ? basePt + 3 : basePt + 1.5;
      addEditableBlockField(block.text, {
        size: sz,
        bold: true,
        color: headColor,
        extraGap: 6,
        indentLeft: headingStyle === 'accent-bar' ? 10 : 0,
        accentBar: headingStyle === 'accent-bar',
        underlineThickness:
          headingStyle === 'underline' && (block.type === 'h1' || block.type === 'h2')
            ? block.type === 'h1'
              ? 1.15
              : 0.75
            : 0,
      });
      continue;
    }
    if (block.type === 'list') {
      addEditableBlockField(block.text, {
        size: basePt,
        bold: false,
        color: bodyColor,
        prefix: `${block.bullet || '•'} `,
        indentLeft: 8,
        extraGap: 4,
      });
      continue;
    }
    if (block.type === 'quote') {
      addEditableBlockField(block.text, {
        size: basePt,
        bold: false,
        color: bodyColor,
        indentLeft: 12,
        accentBar: true,
        quoteBg: true,
        extraGap: 7,
      });
      continue;
    }
    if (block.type === 'code') {
      addEditableBlockField(block.text, {
        size: Math.max(9, basePt - 1),
        bold: false,
        color: bodyColor,
        indentLeft: 8,
        quoteBg: true,
        extraGap: 6,
      });
      continue;
    }
    if (block.type === 'p') {
      addEditableBlockField(block.text, {
        size: basePt,
        bold: !!block.bold,
        color: bodyColor,
        extraGap: 7,
      });
    }
  }

  if (options?.showPageNumbers !== false) {
    const total = pages.length;
    pages.forEach((pg, idx) => {
      const label = `Page ${idx + 1} of ${total}`;
      const lw = regularFont.widthOfTextAtSize(label, 8.5);
      pg.drawText(label, {
        x: (pageW - lw) / 2,
        y: 22,
        size: 8.5,
        font: regularFont,
        color: rgb(0.58, 0.64, 0.72),
      });
    });
  }

  const saved = await pdfDoc.save();
  return uint8ArrayToBlob(saved);
}

async function renderRichDocumentCanvasPdf(
  blocks: RichDocBlock[],
  options?: {
    title?: string;
    fontSize?: number;
    margin?: 'compact' | 'normal' | 'wide';
    orientation?: 'portrait' | 'landscape';
    paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
    showPageNumbers?: boolean;
    fontColor?: string;
    headingColor?: string;
    fontFamily?: 'helvetica' | 'times' | 'courier';
    lineSpacing?: 'compact' | 'normal' | 'relaxed';
    headingStyle?: 'dark-bold' | 'underline' | 'accent-bar';
    highQuality?: boolean;
    showGrid?: boolean;
    repeatHeader?: boolean;
    onProgress?: (pct: number, msg: string) => void;
    checkCancelled?: () => void;
  }
): Promise<Blob> {
  const orientation = options?.orientation || 'portrait';
  const paper = options?.paperSize || 'a4';
  const paperDims: Record<string, [number, number]> = {
    a4: [210, 297],
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    a3: [297, 420],
  };
  const [baseW, baseH] = paperDims[paper] || [210, 297];
  const mmW = orientation === 'landscape' ? baseH : baseW;
  const mmH = orientation === 'landscape' ? baseW : baseH;
  const mobile = isLowMemoryMobileDevice();
  const isHq = options?.highQuality !== false;
  // Cap canvas resolution safely (mobile & heavy docs stay crisp without exhausting GPU/RAM)
  const rawPxPerMm = isHq ? (mobile ? 6.4 : 7.6) : 5.4;
  const maxAllowedScale = Math.sqrt((mobile ? 5_200_000 : 9_000_000) / Math.max(1, mmW * mmH));
  const PX_PER_MM = Math.min(rawPxPerMm, maxAllowedScale);
  const W = Math.round(mmW * PX_PER_MM);
  const H = Math.round(mmH * PX_PER_MM);

  const marginMm = options?.margin === 'compact' ? 13 : options?.margin === 'wide' ? 24 : 18;
  const M = marginMm * PX_PER_MM;
  const contentW = W - M * 2;
  const bottomLimit = H - M - 40;
  const baseFontPt = options?.fontSize || 11;
  const basePx = baseFontPt * (PX_PER_MM / 5.6) * 1.9;
  const spacingMult = options?.lineSpacing === 'compact' ? 1.28 : options?.lineSpacing === 'relaxed' ? 1.72 : 1.48;
  const bodyHex = options?.fontColor || '#1e293b';
  const headHex = options?.headingColor || '#091326';
  const headingStyle = options?.headingStyle || 'dark-bold';
  const showGrid = options?.showGrid !== false;
  const repeatHeader = options?.repeatHeader !== false;

  const fontFamily =
    options?.fontFamily === 'times'
      ? '"Noto Serif Devanagari", "Noto Serif", Georgia, "Times New Roman", serif'
      : options?.fontFamily === 'courier'
        ? '"Courier New", "Noto Sans Mono", monospace'
        : '"Noto Sans Devanagari", "Noto Sans", "Segoe UI", system-ui, -apple-system, sans-serif';

  // Stream ONE canvas at a time directly into disk-backed StreamingPdf14ImageBuilder (~25 MB peak RAM even on 300+ page Hindi/image DOCX!)
  const pagePtW = (mmW * 72) / 25.4;
  const pagePtH = (mmH * 72) / 25.4;
  const pdfBuilder = new StreamingPdf14ImageBuilder();
  const jpegQuality = isHq ? (mobile ? 0.88 : 0.92) : 0.84;
  let curCanvas: HTMLCanvasElement | null = null;
  let renderedPageCount = 0;

  const flushCurrentCanvas = async () => {
    if (!curCanvas) return;
    renderedPageCount++;
    if (options?.showPageNumbers !== false) {
      const fctx = curCanvas.getContext('2d');
      if (fctx) {
        fctx.save();
        fctx.font = `400 ${Math.max(12, Math.round(PX_PER_MM * 2.9))}px ${fontFamily}`;
        fctx.fillStyle = '#94a3b8';
        fctx.textAlign = 'center';
        fctx.fillText(
          `Smart PDF Studio  |  Page ${renderedPageCount}`,
          W / 2,
          H - Math.max(18, Math.round(marginMm * PX_PER_MM * 0.42))
        );
        fctx.restore();
      }
    }
    const jpgBlob = await canvasToBlobAsync(curCanvas!, 'image/jpeg', jpegQuality);
    const cw = curCanvas.width;
    const ch = curCanvas.height;
    releaseCanvas(curCanvas);
    curCanvas = null;

    const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
    pdfBuilder.addJpegPage(jpgBytes, cw, ch, pagePtW, pagePtH);
    if (renderedPageCount % 3 === 0) await yieldToMain();
  };

  const createPage = async () => {
    await flushCurrentCanvas();
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const cx = c.getContext('2d')!;
    cx.fillStyle = '#ffffff';
    cx.fillRect(0, 0, W, H);
    curCanvas = c;
    return { canvas: c, ctx: cx, y: M };
  };

  try {
    let { ctx, y } = await createPage();
    const ensureSpace = async (neededPx: number) => {
      if (y + neededPx > bottomLimit && y > M + 30) {
        const next = await createPage();
        ctx = next.ctx;
        y = next.y;
      }
    };

    if (shouldPrependTitle(options?.title, blocks) && options?.title) {
      ctx.font = `800 ${Math.round(basePx * 1.55)}px ${fontFamily}`;
      ctx.fillStyle = headHex;
      const titleLines = wrapCanvasLines(ctx, options.title, contentW);
      for (const line of titleLines) {
        await ensureSpace(basePx * 1.9);
        ctx.fillText(line, M, y + basePx * 1.3);
        y += basePx * 1.8;
      }
      ctx.strokeStyle = headHex;
      ctx.lineWidth = Math.round(PX_PER_MM * 0.55);
      ctx.beginPath();
      ctx.moveTo(M, y + 6);
      ctx.lineTo(W - M, y + 6);
      ctx.stroke();
      y += Math.round(PX_PER_MM * 5.2);
    }

    let canvasBlockIdx = 0;
    const totalCanvasBlocks = Math.max(1, blocks.length);
    for (const block of blocks) {
      canvasBlockIdx++;
      if (canvasBlockIdx % 25 === 0) {
        options?.checkCancelled?.();
        if (options?.onProgress) {
          const pct = Math.min(95, 55 + Math.round((canvasBlockIdx / totalCanvasBlocks) * 38));
          options.onProgress(pct, `Rendering Unicode document layout (${renderedPageCount + 1} pages)...`);
        }
        await yieldToMain();
      }
      if (block.type === 'pagebreak') {
        const next = await createPage();
        ctx = next.ctx;
        y = next.y;
        continue;
      }
      if (block.type === 'hr') {
        await ensureSpace(32);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = Math.max(2, PX_PER_MM * 0.35);
        ctx.beginPath();
        ctx.moveTo(M, y + 14);
        ctx.lineTo(W - M, y + 14);
        ctx.stroke();
        y += 32;
        continue;
      }
      if (block.type === 'h1' || block.type === 'h2' || block.type === 'h3') {
        const scale = block.type === 'h1' ? 1.48 : block.type === 'h2' ? 1.26 : 1.12;
        const fSize = Math.round(basePx * scale);
        const hFont = `800 ${fSize}px ${fontFamily}`;
        ctx.font = hFont;
        const lines = wrapCanvasLines(ctx, block.text, contentW - (headingStyle === 'accent-bar' ? 18 : 0));
        const step = fSize * 1.35;
        await ensureSpace(lines.length * step + 20);
        ctx.font = hFont;
        y += Math.round(PX_PER_MM * 1.6);
        const startHeadY = y;
        const textStartX = headingStyle === 'accent-bar' ? M + 16 : M;
        ctx.fillStyle = headHex;
        for (const line of lines) {
          ctx.fillText(line, textStartX, y + fSize);
          y += step;
        }
        if (headingStyle === 'accent-bar') {
          ctx.fillStyle = headHex;
          ctx.fillRect(M, startHeadY + 4, 6, Math.max(fSize, y - startHeadY - 4));
        } else if (headingStyle === 'underline' && (block.type === 'h1' || block.type === 'h2')) {
          ctx.strokeStyle = headHex;
          ctx.lineWidth = block.type === 'h1' ? 3 : 2;
          ctx.beginPath();
          ctx.moveTo(M, y + 4);
          ctx.lineTo(W - M, y + 4);
          ctx.stroke();
          y += 6;
        }
        y += Math.round(PX_PER_MM * 1.6);
        continue;
      }
      if (block.type === 'list') {
        const listFont = `400 ${basePx}px ${fontFamily}`;
        ctx.font = listFont;
        const bullet = block.bullet || '•';
        const indent = Math.round(PX_PER_MM * 5.2);
        const lines = wrapCanvasLines(ctx, block.text, contentW - indent);
        const lineH = basePx * spacingMult;
        for (let idx = 0; idx < lines.length; idx++) {
          await ensureSpace(lineH);
          ctx.font = listFont;
          ctx.fillStyle = headHex;
          if (idx === 0) ctx.fillText(bullet, M + 4, y + basePx);
          ctx.fillStyle = bodyHex;
          ctx.fillText(lines[idx], M + indent, y + basePx);
          y += lineH;
        }
        y += 8;
        continue;
      }
      if (block.type === 'quote') {
        const quoteFont = `italic ${basePx}px ${fontFamily}`;
        ctx.font = quoteFont;
        const lines = wrapCanvasLines(ctx, block.text, contentW - 44);
        const lineH = basePx * spacingMult;
        const totalH = lines.length * lineH + 20;
        await ensureSpace(Math.min(totalH, 220));
        ctx.font = quoteFont;
        const startY = y;
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(M, startY, contentW, totalH);
        ctx.fillStyle = headHex;
        ctx.fillRect(M, startY, 7, totalH);
        ctx.fillStyle = bodyHex;
        let ly = startY + 10;
        for (const line of lines) {
          ctx.fillText(line, M + 26, ly + basePx);
          ly += lineH;
        }
        y = startY + totalH + 16;
        continue;
      }
      if (block.type === 'code') {
        const codePx = Math.max(18, basePx * 0.88);
        const codeFont = `400 ${codePx}px "Courier New", monospace`;
        ctx.font = codeFont;
        const lines = wrapCanvasLines(ctx, block.text, contentW - 36);
        const lineH = codePx * 1.4;
        for (let i = 0; i < lines.length; i++) {
          await ensureSpace(lineH + 14);
          ctx.font = codeFont;
          ctx.fillStyle = '#f1f5f9';
          ctx.fillRect(M, y, contentW, lineH + 6);
          ctx.fillStyle = bodyHex;
          ctx.fillText(lines[i], M + 18, y + codePx);
          y += lineH;
        }
        y += 16;
        continue;
      }
      if (block.type === 'image') {
        try {
          const img = await loadImageElement(block.dataUrl);
          const maxImgH = bottomLimit - M - 48;
          const scale = Math.min(contentW / img.width, maxImgH / img.height, 1);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          await ensureSpace(drawH + 24);
          ctx.drawImage(img, M, y, drawW, drawH);
          y += drawH + 18;
        } catch {
          // skip unreadable image
        }
        continue;
      }
      if (block.type === 'table') {
        const colCount = Math.min(
          24,
          Math.max(block.headers.length, ...block.rows.map((r) => r.length), 1)
        );
        const colWidths = computeProportionalColWidths(block.headers, block.rows, colCount, contentW);
        const cellPx = Math.max(13, basePx * (colCount > 14 ? 0.6 : colCount > 10 ? 0.68 : colCount > 6 ? 0.76 : 0.85));
        const pad = colCount > 10 ? 6 : colCount > 8 ? 8 : 12;
        const drawTableRow = async (cells: string[], isHeader: boolean, rowIndex: number) => {
          const rowFont = `${isHeader ? '700' : '400'} ${cellPx}px ${fontFamily}`;
          ctx.font = rowFont;
          const wrappedCols: string[][] = [];
          let maxLines = 1;
          for (let c = 0; c < colCount; c++) {
            const val = cells[c] ?? '';
            const lines = wrapCanvasLines(ctx, val, Math.max(20, colWidths[c] - pad * 2));
            wrappedCols.push(lines);
            if (lines.length > maxLines) maxLines = lines.length;
          }
          const rowH = Math.min(bottomLimit - M - 24, maxLines * cellPx * 1.35 + pad * 2);
          if (y + rowH > bottomLimit && y > M + 30) {
            const next = await createPage();
            ctx = next.ctx;
            y = next.y;
            if (!isHeader && repeatHeader && block.headers.length > 0) {
              await drawTableRow(block.headers, true, 0);
            }
          }
          // Re-apply rowFont AFTER page break / repeated header so body rows NEVER inherit 10px default or header bold!
          ctx.font = rowFont;
          ctx.fillStyle = isHeader ? headHex : rowIndex % 2 === 1 ? '#f8fafc' : '#ffffff';
          ctx.fillRect(M, y, contentW, rowH);
          if (showGrid) {
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1.6;
            ctx.strokeRect(M, y, contentW, rowH);
          }
          let cxPos = M;
          for (let c = 0; c < colCount; c++) {
            if (showGrid && c > 0) {
              ctx.beginPath();
              ctx.moveTo(cxPos, y);
              ctx.lineTo(cxPos, y + rowH);
              ctx.stroke();
            }
            ctx.save();
            ctx.beginPath();
            ctx.rect(cxPos + 2, y + 2, Math.max(4, colWidths[c] - 4), Math.max(4, rowH - 4));
            ctx.clip();
            ctx.fillStyle = isHeader ? '#ffffff' : bodyHex;
            wrappedCols[c].forEach((ln, li) => {
              ctx.fillText(ln, cxPos + pad, y + pad + cellPx + li * cellPx * 1.35);
            });
            ctx.restore();
            cxPos += colWidths[c];
          }
          y += rowH;
        };
        if (block.headers.length > 0) await drawTableRow(block.headers, true, 0);
        for (let ri = 0; ri < block.rows.length; ri++) {
          await drawTableRow(block.rows[ri], false, ri + 1);
          if ((ri + 1) % 250 === 0) await yieldToMain();
        }
        y += 18;
        continue;
      }

      // Paragraph
      if (block.type !== 'p') continue;
      const weight = block.bold ? '700' : '400';
      const style = block.italic ? 'italic ' : '';
      const paraFont = `${style}${weight} ${basePx}px ${fontFamily}`;
      ctx.font = paraFont;
      const lines = wrapCanvasLines(ctx, block.text, contentW);
      const lineH = basePx * spacingMult;
      for (const line of lines) {
        await ensureSpace(lineH);
        ctx.font = paraFont;
        ctx.fillStyle = bodyHex;
        if (line === '') {
          y += lineH * 0.55;
        } else {
          let tx = M;
          if (block.align === 'center') tx = M + (contentW - ctx.measureText(line).width) / 2;
          else if (block.align === 'right') tx = W - M - ctx.measureText(line).width;
          ctx.fillText(line, tx, y + basePx);
          y += lineH;
        }
      }
      y += 10;
    }

    await flushCurrentCanvas();
    return pdfBuilder.finish(options?.title);
  } finally {
    if (curCanvas) releaseCanvas(curCanvas);
  }
}

async function renderRichDocumentToPdf(
  blocks: RichDocBlock[],
  options?: {
    title?: string;
    fontSize?: number;
    margin?: 'compact' | 'normal' | 'wide';
    orientation?: 'portrait' | 'landscape';
    paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
    showPageNumbers?: boolean;
    fontColor?: string;
    headingColor?: string;
    fontFamily?: 'helvetica' | 'times' | 'courier';
    lineSpacing?: 'compact' | 'normal' | 'relaxed';
    headingStyle?: 'dark-bold' | 'underline' | 'accent-bar';
    highQuality?: boolean;
    editablePdf?: boolean;
    showGrid?: boolean;
    onProgress?: (pct: number, msg: string) => void;
    checkCancelled?: () => void;
  }
): Promise<Blob> {
  const jsPDF = await getJsPDF();
  if (blocks.length === 0) {
    blocks = [{ type: 'p', text: 'Document converted cleanly with Smart PDF Studio.' }];
  }

  const hasUnicode = blocksContainUnicode(blocks, options?.title || '');

  // Editable AcroForm PDF Mode (clickable editable fields inside Chrome/Acrobat/Form Filler)
  if (options?.editablePdf && !hasUnicode) {
    return buildEditableAcroFormPdf(blocks, options);
  }

  if (hasUnicode) {
    return renderRichDocumentCanvasPdf(blocks, options);
  }

  const orientation = options?.orientation || 'portrait';
  const paper = options?.paperSize || 'a4';
  const paperDimsMm: Record<string, [number, number]> = {
    a4: [210, 297],
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    a3: [297, 420],
  };
  const [baseW, baseH] = paperDimsMm[paper] || [210, 297];
  const pageW = orientation === 'landscape' ? baseH : baseW;
  const pageH = orientation === 'landscape' ? baseW : baseH;
  const doc = new jsPDF({ orientation, unit: 'mm', format: [pageW, pageH], compress: true });
  if (options?.title) doc.setProperties({ title: options.title, creator: 'Smart PDF Studio' });
  const fontSize = options?.fontSize || 11;
  const margin = options?.margin === 'compact' ? 13 : options?.margin === 'wide' ? 24 : 18;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - margin - 10;
  const fam = options?.fontFamily || 'helvetica';
  const spacingMult = options?.lineSpacing === 'compact' ? 0.39 : options?.lineSpacing === 'relaxed' ? 0.54 : 0.45;
  const [br, bg, bb] = parseHexRgbTuple(options?.fontColor, [30, 41, 59]);
  const [hr, hg, hb] = parseHexRgbTuple(options?.headingColor, [9, 19, 38]);
  const headingStyle = options?.headingStyle || 'dark-bold';
  const showGrid = options?.showGrid !== false;
  let y = margin;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit && y > margin + 6) {
      doc.addPage([pageW, pageH], orientation);
      y = margin;
    }
  };

  if (shouldPrependTitle(options?.title, blocks) && options?.title) {
    doc.setFont(fam, 'bold');
    doc.setFontSize(Math.min(22, fontSize + 6));
    doc.setTextColor(hr, hg, hb);
    const titleLines: string[] = doc.splitTextToSize(options.title, contentW);
    titleLines.forEach((ln) => {
      ensureSpace(8);
      doc.text(ln, margin, y + 5);
      y += 7.5;
    });
    doc.setDrawColor(hr, hg, hb);
    doc.setLineWidth(0.65);
    doc.line(margin, y + 1, pageW - margin, y + 1);
    y += 7;
  }

  let processedBlocks = 0;
  const totalBlocks = Math.max(1, blocks.length);
  for (const block of blocks) {
    processedBlocks++;
    if (processedBlocks % 60 === 0) {
      options?.checkCancelled?.();
      if (options?.onProgress) {
        const pct = Math.min(95, 55 + Math.round((processedBlocks / totalBlocks) * 38));
        options.onProgress(pct, `Building PDF pages (${processedBlocks}/${totalBlocks} blocks)...`);
      }
      await yieldToMain();
    }
    if (block.type === 'pagebreak') {
      doc.addPage([pageW, pageH], orientation);
      y = margin;
      continue;
    }
    if (block.type === 'hr') {
      ensureSpace(6);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.35);
      doc.line(margin, y + 2.5, pageW - margin, y + 2.5);
      y += 6;
      continue;
    }
    if (block.type === 'h1' || block.type === 'h2' || block.type === 'h3') {
      const sz = block.type === 'h1' ? fontSize + 5.5 : block.type === 'h2' ? fontSize + 3 : fontSize + 1.5;
      doc.setFont(fam, 'bold');
      doc.setFontSize(sz);
      doc.setTextColor(hr, hg, hb);
      const padLeft = headingStyle === 'accent-bar' ? 4 : 0;
      const lines: string[] = doc.splitTextToSize(block.text, contentW - padLeft);
      const step = sz * 0.45 + 1.5;
      ensureSpace(lines.length * step + 5);
      y += 2;
      const blockTop = y;
      lines.forEach((ln) => {
        doc.text(ln, margin + padLeft, y + sz * 0.35);
        y += step;
      });
      if (headingStyle === 'accent-bar') {
        doc.setFillColor(hr, hg, hb);
        doc.rect(margin, blockTop, 1.5, Math.max(sz * 0.45, y - blockTop - 1), 'F');
      } else if (headingStyle === 'underline' && (block.type === 'h1' || block.type === 'h2')) {
        doc.setDrawColor(hr, hg, hb);
        doc.setLineWidth(block.type === 'h1' ? 0.55 : 0.35);
        doc.line(margin, y - 0.5, pageW - margin, y - 0.5);
        y += 1.5;
      }
      y += 2.5;
      continue;
    }
    if (block.type === 'list') {
      doc.setFont(fam, 'normal');
      doc.setFontSize(fontSize);
      const bullet = block.bullet || '-';
      const indent = 6;
      const lines: string[] = doc.splitTextToSize(block.text, contentW - indent);
      const step = fontSize * spacingMult + 1.4;
      lines.forEach((ln, idx) => {
        ensureSpace(step);
        if (idx === 0) {
          doc.setTextColor(hr, hg, hb);
          doc.text(bullet, margin + 1, y + fontSize * 0.32);
        }
        doc.setTextColor(br, bg, bb);
        doc.text(ln, margin + indent, y + fontSize * 0.32);
        y += step;
      });
      y += 1.5;
      continue;
    }
    if (block.type === 'quote') {
      doc.setFont(fam, 'italic');
      doc.setFontSize(fontSize);
      const lines: string[] = doc.splitTextToSize(block.text, contentW - 8);
      const step = fontSize * spacingMult + 1.4;
      const totalH = lines.length * step + 4;
      ensureSpace(Math.min(totalH, 45));
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentW, totalH, 'F');
      doc.setFillColor(hr, hg, hb);
      doc.rect(margin, y, 1.4, totalH, 'F');
      doc.setTextColor(br, bg, bb);
      let ly = y + 3;
      lines.forEach((ln) => {
        doc.text(ln, margin + 5, ly + fontSize * 0.3);
        ly += step;
      });
      y += totalH + 3.5;
      continue;
    }
    if (block.type === 'code') {
      const codeSize = Math.max(8, fontSize - 1.5);
      doc.setFont('courier', 'normal');
      doc.setFontSize(codeSize);
      const lines: string[] = doc.splitTextToSize(block.text, contentW - 6);
      const step = codeSize * 0.44 + 1.4;
      lines.forEach((ln) => {
        ensureSpace(step + 2);
        doc.setFillColor(241, 245, 249);
        doc.rect(margin, y, contentW, step + 0.5, 'F');
        doc.setTextColor(br, bg, bb);
        doc.text(ln, margin + 3, y + codeSize * 0.35);
        y += step;
      });
      y += 3;
      continue;
    }
    if (block.type === 'image') {
      try {
        const img = await loadImageElement(block.dataUrl);
        const pxToMm = 0.264583;
        const rawW = img.width * pxToMm;
        const rawH = img.height * pxToMm;
        const maxH = bottomLimit - margin - 10;
        const scale = Math.min(contentW / rawW, maxH / rawH, 1);
        const drawW = rawW * scale;
        const drawH = rawH * scale;
        ensureSpace(drawH + 5);
        let embedDataUrl = block.dataUrl;
        let imgType: 'PNG' | 'JPEG' = block.dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        // Normalize WebP / GIF / SVG / unknown data URLs through Canvas so jsPDF never drops them silently
        if (!/^data:image\/(png|jpeg|jpg);/i.test(embedDataUrl)) {
          const normC = document.createElement('canvas');
          const safeD = clampCanvasDimensions(img.width || 1, img.height || 1, { maxSide: 1600, maxPixels: 2_500_000 });
          normC.width = safeD.width;
          normC.height = safeD.height;
          try {
            const nctx = normC.getContext('2d');
            if (nctx) {
              nctx.fillStyle = '#ffffff';
              nctx.fillRect(0, 0, normC.width, normC.height);
              nctx.drawImage(img, 0, 0, normC.width, normC.height);
              embedDataUrl = normC.toDataURL('image/jpeg', 0.92);
              imgType = 'JPEG';
            }
          } finally {
            releaseCanvas(normC);
          }
        }
        doc.addImage(embedDataUrl, imgType, margin, y, drawW, drawH, undefined, 'FAST');
        y += drawH + 4;
      } catch {
        // skip invalid image
      }
      continue;
    }
    if (block.type === 'table') {
      const colCount = Math.min(
        18,
        Math.max(block.headers.length, ...block.rows.map((r) => r.length), 1)
      );
      const colWidths = computeProportionalColWidths(block.headers, block.rows, colCount, contentW);
      const cellFontSize = Math.max(6.8, Math.min(fontSize - (colCount > 8 ? 3 : 1.5), 9.5));
      const step = cellFontSize * 0.42 + 1.15;

      const drawVectorRow = (cells: string[], isHeader: boolean, rowIdx: number) => {
        doc.setFont(fam, isHeader ? 'bold' : 'normal');
        doc.setFontSize(cellFontSize);
        const wrappedCols: string[][] = [];
        let maxLines = 1;
        for (let c = 0; c < colCount; c++) {
          const val = cells[c] ?? '';
          const lines: string[] = doc.splitTextToSize(val, Math.max(6, colWidths[c] - 3.2));
          wrappedCols.push(lines.length > 0 ? lines : ['']);
          if (lines.length > maxLines) maxLines = lines.length;
        }
        const rowH = maxLines * step + 3.8;
        if (y + rowH > bottomLimit && y > margin + 8) {
          doc.addPage([pageW, pageH], orientation);
          y = margin;
          if (!isHeader && block.headers.length > 0) drawVectorRow(block.headers, true, 0);
        }
        if (isHeader) doc.setFillColor(hr, hg, hb);
        else if (rowIdx % 2 === 1) doc.setFillColor(248, 250, 252);
        else doc.setFillColor(255, 255, 255);

        doc.rect(margin, y, contentW, rowH, 'F');
        if (showGrid) {
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.2);
          doc.rect(margin, y, contentW, rowH, 'S');
        }
        let xCursor = margin;
        for (let c = 0; c < colCount; c++) {
          if (showGrid && c > 0) {
            doc.line(xCursor, y, xCursor, y + rowH);
          }
          if (isHeader) doc.setTextColor(255, 255, 255);
          else doc.setTextColor(br, bg, bb);
          wrappedCols[c].forEach((ln, li) => {
            doc.text(ln, xCursor + 1.8, y + 2.4 + cellFontSize * 0.35 + li * step);
          });
          xCursor += colWidths[c];
        }
        y += rowH;
      };

      if (block.headers.length > 0) drawVectorRow(block.headers, true, 0);
      for (let ri = 0; ri < block.rows.length; ri++) {
        drawVectorRow(block.rows[ri], false, ri + 1);
        if ((ri + 1) % 150 === 0) await yieldToMain();
      }
      y += 4;
      continue;
    }

    // Paragraph
    if (block.type !== 'p') continue;
    const fontStyle = block.bold && block.italic ? 'bolditalic' : block.bold ? 'bold' : block.italic ? 'italic' : 'normal';
    doc.setFont(fam, fontStyle);
    doc.setFontSize(fontSize);
    doc.setTextColor(br, bg, bb);
    const step = fontSize * spacingMult + 1.5;
    const paras = block.text.split(/\r?\n/);
    for (const para of paras) {
      if (!para.trim()) {
        y += step * 0.6;
        continue;
      }
      const lines: string[] = doc.splitTextToSize(para, contentW);
      for (const ln of lines) {
        ensureSpace(step);
        if (block.align === 'center') {
          doc.text(ln, pageW / 2, y + fontSize * 0.35, { align: 'center' });
        } else if (block.align === 'right') {
          doc.text(ln, pageW - margin, y + fontSize * 0.35, { align: 'right' });
        } else {
          doc.text(ln, margin, y + fontSize * 0.35);
        }
        y += step;
      }
    }
    y += 2;
  }

  if (options?.showPageNumbers !== false) {
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      doc.setFont(fam, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(148, 163, 184);
      doc.text(`Page ${p} of ${total}`, pageW / 2, pageH - 8, { align: 'center' });
    }
  }

  return doc.output('blob');
}

// Helper: Parse RFC-4180 CSV / TSV / Semicolon strings reliably with UTF-8 support
function parseDelimitedText(
  raw: string,
  delimiterOverride: 'auto' | ',' | ';' | '\t' | '|' = 'auto'
): string[][] {
  const clean = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let delimiter = ',';
  if (delimiterOverride && delimiterOverride !== 'auto') {
    delimiter = delimiterOverride;
  } else {
    const firstLine = clean.split('\n').find((l) => l.trim().length > 0) || '';
    const counts = {
      ',': (firstLine.match(/,/g) || []).length,
      ';': (firstLine.match(/;/g) || []).length,
      '\t': (firstLine.match(/\t/g) || []).length,
      '|': (firstLine.match(/\|/g) || []).length,
    };
    let best = counts[','];
    ([';', '\t', '|'] as const).forEach((d) => {
      if (counts[d] > best) {
        best = counts[d];
        delimiter = d;
      }
    });
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

// Helper: Parse OpenDocument (.ods) spreadsheets directly from content.xml if SheetJS yields empty
async function parseOdsXmlSheets(file: File): Promise<{ name: string; rows: string[][] }[]> {
  const JSZip = await getJSZip();
  try {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const contentXml = zip.file('content.xml');
    if (!contentXml) return [];
    const xmlStr = await contentXml.async('text');
    const dom = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const allEls = Array.from(dom.getElementsByTagName('*'));
    const tables = allEls.filter((el) => el.localName === 'table');
    const sheets: { name: string; rows: string[][] }[] = [];
    tables.forEach((tbl, tIdx) => {
      const sheetName = tbl.getAttribute('table:name') || tbl.getAttribute('name') || `Sheet ${tIdx + 1}`;
      const rows: string[][] = [];
      const rowNodes = Array.from(tbl.children).filter((c) => c.localName === 'table-row');
      rowNodes.forEach((rNode) => {
        const repeatRow = Math.min(20, parseInt(rNode.getAttribute('table:number-rows-repeated') || '1', 10) || 1);
        const cells: string[] = [];
        Array.from(rNode.children).forEach((cNode) => {
          if (cNode.localName !== 'table-cell' && cNode.localName !== 'covered-table-cell') return;
          const repeatCol = Math.min(10, parseInt(cNode.getAttribute('table:number-columns-repeated') || '1', 10) || 1);
          const txt = (cNode.textContent || '').replace(/\s+/g, ' ').trim();
          for (let k = 0; k < repeatCol; k++) cells.push(txt);
        });
        while (cells.length > 0 && !cells[cells.length - 1]) cells.pop();
        if (cells.some(Boolean)) {
          for (let r = 0; r < (cells.length ? repeatRow : 1); r++) rows.push(cells);
        }
      });
      if (rows.length > 0) sheets.push({ name: sheetName, rows });
    });
    return sheets;
  } catch {
    return [];
  }
}

// 24b. Excel / ODS / CSV to PDF Document (Streaming high-MB support, paper sizes, themes, sheet filters, repeated headers & Unicode support)
export async function excelToPdfDocument(
  file: File,
  options?: {
    orientation?: 'landscape' | 'portrait' | 'auto';
    paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
    showGrid?: boolean;
    repeatHeader?: boolean;
    hasHeaderRow?: boolean;
    includePageNumbers?: boolean;
    showSheetBanner?: boolean;
    fontScale?: 'compact' | 'normal' | 'large';
    tableTheme?: 'classic-blue' | 'slate-dark' | 'emerald' | 'minimal-gray';
    sheetFilter?: string; // 'all' | 'first' | '1,3' | 'Sales,Summary'
    csvDelimiter?: 'auto' | ',' | ';' | '\t' | '|';
    rowLimit?: number; // 0 or undefined = all rows
    skipEmptyRows?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  const lowerName = file.name.toLowerCase();
  const isDelimitedText =
    lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt');

  // Heavy CSV/TSV (>= 4 MB, up to 2 GB+!): stream directly from disk via 4 MB slices -> OPFS PDF!
  if (isDelimitedText && file.size >= 4 * 1024 * 1024) {
    const {
      inspectDelimitedFileSample,
      streamDelimitedFileToPdfOpfs,
      streamDelimitedUnicodeCsvToPdfOpfs,
    } = await import('./heavyEngines/diskSliceSpreadsheetEngine');
    const sample = await inspectDelimitedFileSample(file, options?.csvDelimiter || 'auto');
    const streamOpts = {
      title: file.name.replace(/\.[^/.]+$/, ''),
      orientation: options?.orientation || 'auto',
      paperSize: options?.paperSize || 'a4',
      showGrid: options?.showGrid,
      repeatHeader: options?.repeatHeader,
      hasHeaderRow: options?.hasHeaderRow,
      includePageNumbers: options?.includePageNumbers,
      showSheetBanner: options?.showSheetBanner,
      fontScale: options?.fontScale,
      tableTheme: options?.tableTheme,
      csvDelimiter: options?.csvDelimiter,
      rowLimit: options?.rowLimit,
      skipEmptyRows: options?.skipEmptyRows,
      onProgress: options?.onProgress,
    };
    if (!sample.hasUnicode) {
      return streamDelimitedFileToPdfOpfs(file, streamOpts);
    }
    return streamDelimitedUnicodeCsvToPdfOpfs(file, streamOpts);
  }

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterExcelCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  options?.onProgress?.(10, 'Parsing spreadsheet sheets & cell data...');
  const jsPDF = await getJsPDF();
  const sheets: { name: string; rows: string[][] }[] = [];
  const skipEmptyRows = options?.skipEmptyRows !== false;
  const maxRowsCap = options?.rowLimit && options.rowLimit > 0 ? Math.round(options.rowLimit) : 0;

  const matchesSheetFilter = (sheetName: string, idx: number): boolean => {
    const filterRaw = (options?.sheetFilter || 'all').trim();
    if (!filterRaw || filterRaw.toLowerCase() === 'all') return true;
    if (filterRaw.toLowerCase() === 'first') return idx === 0;
    const tokens = filterRaw.split(/[;,]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (tokens.length === 0) return true;
    return tokens.some((tok) => tok === String(idx + 1) || tok === sheetName.toLowerCase());
  };

  if (isDelimitedText) {
    let rawText: string | null = await file.text();
    let parsedRows = parseDelimitedText(rawText, options?.csvDelimiter || 'auto');
    rawText = null;
    if (maxRowsCap > 0 && parsedRows.length > maxRowsCap) {
      parsedRows = parsedRows.slice(0, maxRowsCap);
    }
    if (parsedRows.length > 0) {
      sheets.push({ name: file.name.replace(/\.[^/.]+$/, ''), rows: parsedRows });
    }
  } else {
    let data: ArrayBuffer | null = await file.arrayBuffer();
    try {
      const XLSX = await import('xlsx');
      const workbook = XLSX.read(data, { type: 'array', cellDates: true });
      data = null;
      for (let sIdx = 0; sIdx < workbook.SheetNames.length; sIdx++) {
        const sheetName = workbook.SheetNames[sIdx];
        if (!matchesSheetFilter(sheetName, sIdx)) {
          delete workbook.Sheets[sheetName];
          continue;
        }
        const sheet = workbook.Sheets[sheetName];
        const rawRows: (string | number | boolean | null)[][] = XLSX.utils.sheet_to_json(sheet, {
          header: 1,
          defval: '',
          raw: false,
        });
        delete workbook.Sheets[sheetName]; // Free parsed sheet cells immediately

        const cleanedRows: string[][] = [];
        const limit = maxRowsCap > 0 ? Math.min(maxRowsCap, rawRows.length) : rawRows.length;
        for (let rIdx = 0; rIdx < rawRows.length; rIdx++) {
          const mapped = rawRows[rIdx].map((v) => (v !== undefined && v !== null ? String(v).trim() : ''));
          if (skipEmptyRows && !mapped.some((c) => c.length > 0)) continue;
          cleanedRows.push(mapped);
          if (cleanedRows.length >= limit) break;
          if ((rIdx + 1) % 1500 === 0) await yieldToMain();
        }
        if (cleanedRows.length > 0) {
          sheets.push({ name: sheetName, rows: cleanedRows });
        }
        await yieldToMain();
      }
    } catch {
      data = null;
      if (lowerName.endsWith('.ods')) {
        const odsSheets = await parseOdsXmlSheets(file);
        sheets.push(...odsSheets.filter((s, idx) => matchesSheetFilter(s.name, idx)));
      } else {
        const text = await file.text().catch(() => '');
        const fallbackRows = parseDelimitedText(text, options?.csvDelimiter || 'auto');
        if (fallbackRows.length > 0) sheets.push({ name: 'Sheet1', rows: fallbackRows });
      }
    }
    if (sheets.length === 0 && lowerName.endsWith('.ods')) {
      const odsSheets = await parseOdsXmlSheets(file);
      sheets.push(...odsSheets.filter((s, idx) => matchesSheetFilter(s.name, idx)));
    }
  }

  if (sheets.length === 0) {
    sheets.push({
      name: 'Sheet1',
      rows: [['Document', 'Status'], [file.name, 'No tabular rows detected in uploaded spreadsheet.']],
    });
  }

  const maxDetectedCols = sheets.reduce((mx, s) => {
    const sampleMax = s.rows.slice(0, 60).reduce((rm, r) => Math.max(rm, r.length), 1);
    return Math.max(mx, sampleMax);
  }, 1);
  const resolvedOrientation: 'landscape' | 'portrait' =
    options?.orientation === 'auto'
      ? maxDetectedCols > 6
        ? 'landscape'
        : 'portrait'
      : options?.orientation || 'landscape';

  const paper = options?.paperSize || 'a4';
  const paperDims: Record<string, [number, number]> = {
    a4: [210, 297],
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    a3: [297, 420],
  };
  const [baseW, baseH] = paperDims[paper] || [210, 297];
  const pageWidth = resolvedOrientation === 'landscape' ? baseH : baseW;
  const pageHeight = resolvedOrientation === 'landscape' ? baseW : baseH;

  const showGrid = options?.showGrid ?? true;
  const repeatHeader = options?.repeatHeader !== false;
  const hasHeaderRow = options?.hasHeaderRow !== false;
  const includePageNumbers = options?.includePageNumbers !== false;
  const showSheetBanner = options?.showSheetBanner !== false;
  const fontScale = options?.fontScale || 'normal';
  const theme = options?.tableTheme || 'classic-blue';

  const themePal =
    theme === 'slate-dark'
      ? { banner: [30, 41, 59] as const, hdr: [15, 23, 42] as const, hdrHex: '#0f172a', alt: [241, 245, 249] as const }
      : theme === 'emerald'
        ? { banner: [5, 150, 105] as const, hdr: [6, 78, 59] as const, hdrHex: '#064e3b', alt: [236, 253, 245] as const }
        : theme === 'minimal-gray'
          ? { banner: [100, 116, 139] as const, hdr: [51, 65, 85] as const, hdrHex: '#334155', alt: [248, 250, 252] as const }
          : { banner: [2, 132, 199] as const, hdr: [7, 42, 102] as const, hdrHex: '#072a66', alt: [244, 247, 252] as const };

  let hasUnicode = false;
  for (let s = 0; s < sheets.length && !hasUnicode; s++) {
    if (hasNonWinAnsiUnicode(sheets[s].name)) {
      hasUnicode = true;
      break;
    }
    const rList = sheets[s].rows;
    for (let r = 0; r < rList.length; r++) {
      if (rList[r].some(hasNonWinAnsiUnicode)) {
        hasUnicode = true;
        break;
      }
      if ((r + 1) % 2000 === 0) await yieldToMain();
    }
  }

  // Expand wide sheets (> 20 columns) into clean horizontal column bands so NO columns are silently cut off!
  const expandedSheets: { name: string; rows: string[][] }[] = [];
  const MAX_BAND_COLS = 18;
  for (const s of sheets) {
    checkCancelled();
    let sheetMaxCols = 1;
    for (const r of s.rows) {
      let last = r.length;
      while (last > 0 && !r[last - 1]) last--;
      if (last > sheetMaxCols) sheetMaxCols = last;
    }
    if (sheetMaxCols <= 24) {
      expandedSheets.push(s);
    } else {
      for (let startCol = 0; startCol < sheetMaxCols; startCol += MAX_BAND_COLS) {
        const endCol = Math.min(sheetMaxCols, startCol + MAX_BAND_COLS);
        const bandRows = s.rows.map((r) => r.slice(startCol, endCol));
        if (bandRows.some((r) => r.some((c) => c && c.length > 0))) {
          expandedSheets.push({
            name: `${s.name} (Cols ${startCol + 1}–${endCol})`,
            rows: bandRows,
          });
        }
      }
    }
  }
  const activeSheets = expandedSheets.length > 0 ? expandedSheets : sheets;

  // If Unicode (Hindi, CJK, Hangul, Arabic, ₹) is present, render through streaming Canvas table PDF engine
  if (hasUnicode) {
    const blocks: RichDocBlock[] = [];
    activeSheets.forEach((s, idx) => {
      if (idx > 0) blocks.push({ type: 'pagebreak' });
      if (showSheetBanner) blocks.push({ type: 'h2', text: s.name });
      blocks.push({
        type: 'table',
        headers: hasHeaderRow ? s.rows[0] || [] : [],
        rows: hasHeaderRow ? s.rows.slice(1) : s.rows,
      });
    });
    return await renderRichDocumentCanvasPdf(blocks, {
      title: showSheetBanner ? file.name.replace(/\.[^/.]+$/, '') : undefined,
      orientation: resolvedOrientation,
      paperSize: paper,
      fontSize: fontScale === 'compact' ? 8.5 : fontScale === 'large' ? 11.5 : 10,
      margin: 'compact',
      showGrid,
      repeatHeader,
      showPageNumbers: includePageNumbers,
      headingColor: themePal.hdrHex,
      onProgress: options?.onProgress,
      checkCancelled,
    });
  }

  // For large non-Unicode workbooks (>= 2000 rows or > 18 cols), stream directly into OPFS Vector PDF 1.4
  const totalWorkbookRows = activeSheets.reduce((sum, s) => sum + s.rows.length, 0);
  if (totalWorkbookRows >= 2000 || maxDetectedCols > 18) {
    const { streamWorkbookSheetsToPdfOpfs } = await import('./heavyEngines/diskSliceSpreadsheetEngine');
    return await streamWorkbookSheetsToPdfOpfs(activeSheets, {
      title: file.name.replace(/\.[^/.]+$/, ''),
      orientation: options?.orientation || 'auto',
      paperSize: paper,
      showGrid,
      repeatHeader,
      hasHeaderRow,
      includePageNumbers,
      showSheetBanner,
      fontScale,
      tableTheme: theme,
      onProgress: options?.onProgress,
    });
  }

  options?.onProgress?.(45, `Formatting ${totalWorkbookRows.toLocaleString()} rows into vector PDF...`);
  const doc = new jsPDF({ orientation: resolvedOrientation, unit: 'mm', format: [pageWidth, pageHeight], compress: true });
  const title = file.name.replace(/\.[^/.]+$/, '');
  const margin = 12;
  const tableWidth = pageWidth - margin * 2;
  const fontAdjust = fontScale === 'compact' ? -1.2 : fontScale === 'large' ? 1.4 : 0;

  for (let sIdx = 0; sIdx < activeSheets.length; sIdx++) {
    checkCancelled();
    const sheetData = activeSheets[sIdx];
    if (sIdx > 0) doc.addPage([pageWidth, pageHeight], resolvedOrientation);
    const rows = sheetData.rows;

    let maxCols = 1;
    rows.forEach((r) => {
      let lastNonEmpty = r.length;
      while (lastNonEmpty > 0 && !r[lastNonEmpty - 1]) lastNonEmpty--;
      if (lastNonEmpty > maxCols) maxCols = lastNonEmpty;
    });
    maxCols = Math.min(maxCols, 26);

    const weights: number[] = new Array(maxCols).fill(6);
    rows.slice(0, 120).forEach((r) => {
      for (let c = 0; c < maxCols; c++) {
        const len = (r[c] || '').length;
        weights[c] = Math.min(42, Math.max(weights[c], Math.ceil(len * 0.85) + 3));
      }
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0) || maxCols;
    const colWidths = weights.map((w) => (w / totalWeight) * tableWidth);

    const drawBanner = () => {
      if (!showSheetBanner) return;
      doc.setFillColor(themePal.banner[0], themePal.banner[1], themePal.banner[2]);
      doc.rect(margin, 10, tableWidth, 10, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(10.5);
      doc.setFont('helvetica', 'bold');
      const fullBanner = `${title}  -  ${sheetData.name}`;
      const fittedLines: string[] = doc.splitTextToSize(fullBanner, Math.max(20, tableWidth - 8));
      const bannerLine = fittedLines.length > 1 ? `${fittedLines[0].slice(0, -3)}...` : fittedLines[0] || sheetData.name;
      doc.text(bannerLine, margin + 4, 16.6);
    };

    drawBanner();
    let y = showSheetBanner ? 24 : 12;
    const baseCellFont = Math.max(5.5, (maxCols > 16 ? 6.0 : maxCols > 12 ? 6.8 : maxCols > 8 ? 7.6 : 8.6) + fontAdjust);
    const lineStep = baseCellFont * 0.42 + 1.1;
    const maxRowHeight = Math.max(20, pageHeight - (showSheetBanner ? 42 : 30));

    const drawRow = (row: string[], isHeader: boolean, rowIdx: number) => {
      doc.setFont('helvetica', isHeader ? 'bold' : 'normal');
      doc.setFontSize(baseCellFont);

      const wrappedCols: string[][] = [];
      let maxLines = 1;
      for (let c = 0; c < maxCols; c++) {
        const val = row[c] || '';
        const lines: string[] = doc.splitTextToSize(val, Math.max(5, colWidths[c] - 3));
        const cappedLines = lines.length > 18 ? [...lines.slice(0, 17), `${lines[17].slice(0, 18)}...`] : lines;
        wrappedCols.push(cappedLines.length ? cappedLines : ['']);
        if (cappedLines.length > maxLines) maxLines = cappedLines.length;
      }
      const rowH = Math.min(maxRowHeight, Math.max(6.2, maxLines * lineStep + 2.8));

      if (y + rowH > pageHeight - 15) {
        doc.addPage([pageWidth, pageHeight], resolvedOrientation);
        drawBanner();
        y = showSheetBanner ? 24 : 12;
        if (!isHeader && hasHeaderRow && repeatHeader && rows[0]) {
          drawRow(rows[0], true, 0);
        }
      }

      // Restore exact font weight & size AFTER page break / repeated header (prevents bold-font leak on row 1 of each page!)
      doc.setFont('helvetica', isHeader ? 'bold' : 'normal');
      doc.setFontSize(baseCellFont);

      if (isHeader) {
        doc.setFillColor(themePal.hdr[0], themePal.hdr[1], themePal.hdr[2]);
        doc.rect(margin, y, tableWidth, rowH, 'F');
      } else if (rowIdx % 2 === 1) {
        doc.setFillColor(themePal.alt[0], themePal.alt[1], themePal.alt[2]);
        doc.rect(margin, y, tableWidth, rowH, 'F');
      } else {
        doc.setFillColor(255, 255, 255);
        doc.rect(margin, y, tableWidth, rowH, 'F');
      }

      if (showGrid) {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.2);
        doc.rect(margin, y, tableWidth, rowH, 'S');
      }

      let x = margin;
      for (let c = 0; c < maxCols; c++) {
        if (showGrid && c > 0) {
          doc.setDrawColor(203, 213, 225);
          doc.line(x, y, x, y + rowH);
        }
        doc.setTextColor(isHeader ? 255 : 30, isHeader ? 255 : 41, isHeader ? 255 : 59);
        wrappedCols[c].forEach((ln, li) => {
          const ty = y + 2.1 + baseCellFont * 0.35 + li * lineStep;
          if (ty <= y + rowH - 1.2) {
            doc.text(ln, x + 1.5, ty);
          }
        });
        x += colWidths[c];
      }
      y += rowH;
    };

    for (let idx = 0; idx < rows.length; idx++) {
      drawRow(rows[idx], hasHeaderRow && idx === 0, idx);
      if ((idx + 1) % 250 === 0) {
        options?.onProgress?.(
          Math.min(92, 45 + Math.round(((idx + 1) / Math.max(1, rows.length)) * 45)),
          `Formatting ${sheetData.name} (${idx + 1}/${rows.length} rows)...`
        );
        await yieldToMain();
      }
    }
  }

  if (includePageNumbers) {
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(`Smart PDF Studio  |  Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 6, { align: 'center' });
    }
  }

  options?.onProgress?.(98, 'Finalizing PDF document...');
  return doc.output('blob');
  } finally {
    unregisterExcelCancel();
  }
}

// Helper: Shared Presentation Slide to PDF Renderer (used by PowerPoint & ODP)
interface ParsedSlideData {
  title: string;
  bullets: string[];
  tables: string[][][];
  images: string[];
}

function getSlideThemePalette(theme: 'light' | 'navy' | 'emerald' | 'crimson') {
  return theme === 'navy'
    ? { bg: [7, 21, 43] as const, bgHex: '#07152b', card: [15, 34, 64] as const, cardHex: '#0f2240', bar: [2, 132, 199] as const, barHex: '#0284c7', title: [255, 255, 255] as const, text: [226, 232, 240] as const, textHex: '#e2e8f0', border: [56, 189, 248] as const, borderHex: '#38bdf8', altRowHex: '#152c52' }
    : theme === 'emerald'
      ? { bg: [236, 253, 245] as const, bgHex: '#ecfdf5', card: [255, 255, 255] as const, cardHex: '#ffffff', bar: [5, 150, 105] as const, barHex: '#059669', title: [6, 78, 59] as const, text: [30, 41, 59] as const, textHex: '#1e293b', border: [167, 243, 208] as const, borderHex: '#a7f3d0', altRowHex: '#f0fdf4' }
      : theme === 'crimson'
        ? { bg: [255, 241, 242] as const, bgHex: '#fff1f2', card: [255, 255, 255] as const, cardHex: '#ffffff', bar: [225, 29, 72] as const, barHex: '#e11d48', title: [136, 19, 55] as const, text: [30, 41, 59] as const, textHex: '#1e293b', border: [254, 205, 211] as const, borderHex: '#fecdd3', altRowHex: '#fff5f5' }
        : { bg: [248, 250, 252] as const, bgHex: '#f8fafc', card: [255, 255, 255] as const, cardHex: '#ffffff', bar: [7, 42, 102] as const, barHex: '#072a66', title: [15, 23, 42] as const, text: [30, 41, 59] as const, textHex: '#1e293b', border: [203, 213, 225] as const, borderHex: '#cbd5e1', altRowHex: '#f1f5f9' };
}

async function renderThemedSlidesCanvasPdf(
  slides: ParsedSlideData[],
  deckTitle: string,
  theme: 'light' | 'navy' | 'emerald' | 'crimson'
): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const pal = getSlideThemePalette(theme);
  const W = 1600;
  const H = 900;
  const fontFamily = '"Noto Sans Devanagari", "Noto Sans", "Segoe UI", system-ui, -apple-system, sans-serif';
  const pages: HTMLCanvasElement[] = [];

  const drawSlideFrame = (slideTitle: string, sIdx: number, continued = false) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = pal.bgHex;
    ctx.fillRect(0, 0, W, H);

    // Top title banner
    ctx.fillStyle = pal.barHex;
    ctx.fillRect(68, 48, W - 136, 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 30px ${fontFamily}`;
    const heading = `${slideTitle.slice(0, 72)}${continued ? ' (cont.)' : ''}`;
    ctx.fillText(heading, 96, 95);

    // Main slide card
    ctx.fillStyle = pal.cardHex;
    ctx.strokeStyle = pal.borderHex;
    ctx.lineWidth = 2;
    ctx.fillRect(68, 138, W - 136, H - 208);
    ctx.strokeRect(68, 138, W - 136, H - 208);

    // Footer
    ctx.fillStyle = '#94a3b8';
    ctx.font = `400 18px ${fontFamily}`;
    const footer = `${deckTitle}  |  Slide ${sIdx + 1} of ${slides.length}`;
    ctx.fillText(footer, (W - ctx.measureText(footer).width) / 2, H - 28);

    pages.push(c);
    return ctx;
  };

  for (let sIdx = 0; sIdx < slides.length; sIdx++) {
    const slide = slides[sIdx];
    let ctx = drawSlideFrame(slide.title, sIdx, false);
    const cardLeft = 98;
    const cardRight = W - 98;
    const cardBottom = H - 92;
    let curY = 186;

    const hasSidebarImages = slide.images.length > 0 && slide.images.length <= 2 && slide.bullets.length > 0;
    const contentW = hasSidebarImages ? 900 : cardRight - cardLeft;

    if (hasSidebarImages) {
      let imgY = 166;
      const boxX = cardLeft + contentW + 36;
      const boxW = cardRight - boxX;
      for (const dataUrl of slide.images) {
        try {
          const img = await loadImageElement(dataUrl);
          const sc = Math.min(boxW / img.width, 300 / img.height);
          const iw = img.width * sc;
          const ih = img.height * sc;
          ctx.drawImage(img, boxX + (boxW - iw) / 2, imgY, iw, ih);
          imgY += ih + 24;
        } catch {
          // skip
        }
      }
    }

    const items =
      slide.bullets.length > 0
        ? slide.bullets
        : slide.tables.length === 0 && slide.images.length === 0
          ? [slide.title]
          : [];

    ctx.font = `400 24px ${fontFamily}`;
    for (const bullet of items) {
      const wrapped = wrapCanvasLines(ctx, `•  ${bullet}`, contentW);
      const blockH = wrapped.length * 34 + 14;
      if (curY + blockH > cardBottom) {
        ctx = drawSlideFrame(slide.title, sIdx, true);
        curY = 186;
        ctx.font = `400 24px ${fontFamily}`;
      }
      ctx.fillStyle = pal.textHex;
      wrapped.forEach((ln) => {
        ctx.fillText(ln, cardLeft, curY);
        curY += 34;
      });
      curY += 10;
    }

    // Wrapped dynamic-height tables
    for (const tbl of slide.tables) {
      if (tbl.length === 0) continue;
      const tblW = hasSidebarImages && curY < 500 ? contentW : cardRight - cardLeft;
      const colCount = Math.max(...tbl.map((r) => r.length), 1);
      const colW = tblW / colCount;
      const cellFont = colCount > 5 ? 16 : 19;
      const pad = 12;

      const drawRow = (row: string[], isHdr: boolean, rowIndex: number) => {
        ctx.font = `${isHdr ? '700' : '400'} ${cellFont}px ${fontFamily}`;
        const cellWrapped = Array.from({ length: colCount }, (_, ci) =>
          wrapCanvasLines(ctx, row[ci] || '', colW - pad * 2)
        );
        const maxLines = Math.max(...cellWrapped.map((l) => l.length), 1);
        const rowH = maxLines * (cellFont * 1.35) + pad * 2;
        if (curY + rowH > cardBottom) {
          ctx = drawSlideFrame(slide.title, sIdx, true);
          curY = 176;
          if (!isHdr && tbl.length > 0) drawRow(tbl[0], true, 0);
        }
        ctx.fillStyle = isHdr ? pal.barHex : rowIndex % 2 === 1 ? pal.altRowHex : pal.cardHex;
        ctx.fillRect(cardLeft, curY, tblW, rowH);
        ctx.strokeStyle = pal.borderHex;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cardLeft, curY, tblW, rowH);
        for (let ci = 0; ci < colCount; ci++) {
          if (ci > 0) {
            ctx.beginPath();
            ctx.moveTo(cardLeft + ci * colW, curY);
            ctx.lineTo(cardLeft + ci * colW, curY + rowH);
            ctx.stroke();
          }
          ctx.fillStyle = isHdr ? '#ffffff' : pal.textHex;
          cellWrapped[ci].forEach((ln, li) => {
            ctx.fillText(ln, cardLeft + ci * colW + pad, curY + pad + cellFont + li * cellFont * 1.35);
          });
        }
        curY += rowH;
      };

      tbl.forEach((row, rIdx) => drawRow(row, rIdx === 0, rIdx));
      curY += 22;
    }

    // Remaining images (when >2 images or image-first slide) in clean grid
    if (!hasSidebarImages && slide.images.length > 0) {
      const availH = cardBottom - curY;
      if (availH < 220) {
        ctx = drawSlideFrame(slide.title, sIdx, true);
        curY = 170;
      }
      const cols = slide.images.length === 1 ? 1 : 2;
      const cellW = (cardRight - cardLeft - (cols - 1) * 28) / cols;
      const cellH = Math.min(340, cardBottom - curY - 12);
      for (let idx = 0; idx < slide.images.length; idx++) {
        if (idx > 0 && idx % cols === 0) {
          curY += cellH + 24;
          if (curY + 180 > cardBottom) {
            ctx = drawSlideFrame(slide.title, sIdx, true);
            curY = 170;
          }
        }
        const colIdx = idx % cols;
        const gx = cardLeft + colIdx * (cellW + 28);
        try {
          const img = await loadImageElement(slide.images[idx]);
          const sc = Math.min(cellW / img.width, cellH / img.height);
          const iw = img.width * sc;
          const ih = img.height * sc;
          ctx.drawImage(img, gx + (cellW - iw) / 2, curY + (cellH - ih) / 2, iw, ih);
        } catch {
          // skip
        }
      }
    }
  }

  const mmW = 297;
  const mmH = 167.06;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [mmW, mmH] });
  pages.forEach((c, idx) => {
    if (idx > 0) doc.addPage([mmW, mmH], 'landscape');
    doc.addImage(c.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, mmW, mmH);
  });
  return doc.output('blob');
}

async function renderSlidesToPdf(
  slides: ParsedSlideData[],
  deckTitle: string,
  theme: 'light' | 'navy' | 'emerald' | 'crimson' = 'light'
): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const anyUnicode =
    hasNonWinAnsiUnicode(deckTitle) ||
    slides.some(
      (s) =>
        hasNonWinAnsiUnicode(s.title) ||
        s.bullets.some(hasNonWinAnsiUnicode) ||
        s.tables.some((tbl) => tbl.some((r) => r.some(hasNonWinAnsiUnicode)))
    );

  // If slides contain Unicode scripts (Devanagari, CJK, emojis, etc.), render themed widescreen slides cleanly via Canvas
  if (anyUnicode) {
    return renderThemedSlidesCanvasPdf(slides, deckTitle, theme);
  }

  const palette = getSlideThemePalette(theme);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = 297;
  const pageH = 210;

  for (let sIdx = 0; sIdx < slides.length; sIdx++) {
    const slide = slides[sIdx];
    const startSlideFrame = (continued = false) => {
      if (sIdx > 0 || continued) doc.addPage('a4', 'landscape');
      doc.setFillColor(palette.bg[0], palette.bg[1], palette.bg[2]);
      doc.rect(0, 0, pageW, pageH, 'F');

      // Top title bar
      doc.setFillColor(palette.bar[0], palette.bar[1], palette.bar[2]);
      doc.rect(14, 12, pageW - 28, 16, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      const heading = `${slide.title.slice(0, 72)}${continued ? ' (cont.)' : ''}`;
      doc.text(heading, 20, 22.5);

      // Main white/themed slide card
      doc.setFillColor(palette.card[0], palette.card[1], palette.card[2]);
      doc.setDrawColor(palette.border[0], palette.border[1], palette.border[2]);
      doc.setLineWidth(0.4);
      doc.roundedRect(14, 33, pageW - 28, 160, 3, 3, 'FD');

      doc.setFontSize(8.5);
      doc.setTextColor(148, 163, 184);
      doc.text(`${deckTitle}  |  Slide ${sIdx + 1} of ${slides.length}`, pageW / 2, 202, { align: 'center' });
    };

    startSlideFrame(false);
    let currentY = 46;
    const useSidebarImages = slide.images.length > 0 && slide.images.length <= 2 && slide.bullets.length > 0;
    const textWidth = useSidebarImages ? 156 : 248;

    // Embedded images in sidebar when 1-2 images accompany bullet text
    if (useSidebarImages) {
      let imgY = 40;
      for (const dataUrl of slide.images) {
        try {
          const imgEl = await loadImageElement(dataUrl);
          const scale = Math.min(82 / imgEl.width, 68 / imgEl.height);
          const iw = imgEl.width * scale;
          const ih = imgEl.height * scale;
          const fmt = dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
          doc.addImage(dataUrl, fmt, 192 + (82 - iw) / 2, imgY, iw, ih);
          imgY += ih + 6;
        } catch {
          // ignore
        }
      }
    }

    doc.setTextColor(palette.text[0], palette.text[1], palette.text[2]);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);

    const items = slide.bullets.length > 0 ? slide.bullets : slide.tables.length === 0 && slide.images.length === 0 ? [slide.title] : [];
    for (const bullet of items) {
      const wrapped: string[] = doc.splitTextToSize(`•  ${bullet}`, textWidth);
      const blockH = wrapped.length * 6.4 + 3.8;
      if (currentY + blockH > 186) {
        startSlideFrame(true);
        currentY = 46;
        doc.setTextColor(palette.text[0], palette.text[1], palette.text[2]);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(12);
      }
      doc.text(wrapped, 24, currentY);
      currentY += blockH;
    }

    // Slide tables with real cell word-wrapping & dynamic row height
    for (const tbl of slide.tables) {
      if (tbl.length === 0) continue;
      const tblWidth = useSidebarImages && currentY < 130 ? textWidth : pageW - 48;
      const colCount = Math.max(...tbl.map((r) => r.length), 1);
      const colW = tblWidth / colCount;
      const cellFontPt = colCount > 6 ? 8 : 9.2;
      const lineStepMm = cellFontPt * 0.45;

      const drawPdfTableRow = (row: string[], isHeader: boolean, rowIdx: number) => {
        doc.setFontSize(cellFontPt);
        doc.setFont('helvetica', isHeader ? 'bold' : 'normal');
        const cellLines = Array.from({ length: colCount }, (_, c) =>
          doc.splitTextToSize(row[c] || '', Math.max(8, colW - 4)) as string[]
        );
        const maxLines = Math.max(...cellLines.map((l) => l.length), 1);
        const rowH = Math.max(7.5, maxLines * lineStepMm + 4);

        if (currentY + rowH > 186) {
          startSlideFrame(true);
          currentY = 42;
          if (!isHeader && tbl.length > 0) drawPdfTableRow(tbl[0], true, 0);
        }

        if (isHeader) doc.setFillColor(palette.bar[0], palette.bar[1], palette.bar[2]);
        else if (rowIdx % 2 === 1) doc.setFillColor(theme === 'navy' ? 21 : 241, theme === 'navy' ? 44 : 245, theme === 'navy' ? 82 : 249);
        else doc.setFillColor(palette.card[0], palette.card[1], palette.card[2]);

        doc.rect(24, currentY, tblWidth, rowH, 'FD');
        doc.setDrawColor(palette.border[0], palette.border[1], palette.border[2]);
        for (let c = 1; c < colCount; c++) {
          doc.line(24 + c * colW, currentY, 24 + c * colW, currentY + rowH);
        }
        doc.setFontSize(cellFontPt);
        doc.setFont('helvetica', isHeader ? 'bold' : 'normal');
        if (isHeader) doc.setTextColor(255, 255, 255);
        else doc.setTextColor(palette.text[0], palette.text[1], palette.text[2]);

        for (let c = 0; c < colCount; c++) {
          doc.text(cellLines[c], 26 + c * colW, currentY + 4.8);
        }
        currentY += rowH;
      };

      tbl.forEach((row, rIdx) => drawPdfTableRow(row, rIdx === 0, rIdx));
      currentY += 6;
    }

    // Multi-image grid / standalone visual layout when not already in sidebar
    if (!useSidebarImages && slide.images.length > 0) {
      if (currentY > 140) {
        startSlideFrame(true);
        currentY = 40;
      }
      const cols = slide.images.length === 1 ? 1 : 2;
      const cellW = (pageW - 48 - (cols - 1) * 6) / cols;
      const cellH = Math.min(72, Math.max(40, 184 - currentY));
      for (let i = 0; i < slide.images.length; i++) {
        if (i > 0 && i % cols === 0) {
          currentY += cellH + 6;
          if (currentY + cellH > 188) {
            startSlideFrame(true);
            currentY = 40;
          }
        }
        const colIdx = i % cols;
        const gx = 24 + colIdx * (cellW + 6);
        try {
          const imgEl = await loadImageElement(slide.images[i]);
          const sc = Math.min(cellW / imgEl.width, cellH / imgEl.height);
          const iw = imgEl.width * sc;
          const ih = imgEl.height * sc;
          const fmt = slide.images[i].startsWith('data:image/png') ? 'PNG' : 'JPEG';
          doc.addImage(slide.images[i], fmt, gx + (cellW - iw) / 2, currentY + (cellH - ih) / 2, iw, ih);
        } catch {
          // ignore
        }
      }
    }
  }

  return doc.output('blob');
}

// ── OOXML Spatial Helpers for Faithful PowerPoint (.pptx) to PDF Rendering ──

interface PptBox {
  x: number;
  y: number;
  w: number;
  h: number;
  hasBounds: boolean;
}

interface PptRun {
  text: string;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  color: string;
}

interface PptPara {
  align: 'left' | 'center' | 'right';
  runs: PptRun[];
  text: string;
}

type PptVisualElement =
  | {
      kind: 'shape';
      geom: string;
      box: PptBox;
      fillColor: string | null;
      strokeColor: string | null;
      strokeWidthPt: number;
      valign: 'top' | 'middle' | 'bottom';
      paragraphs: PptPara[];
    }
  | {
      kind: 'image';
      box: PptBox;
      dataUrl: string;
    }
  | {
      kind: 'table';
      box: PptBox;
      colWidthsRatio: number[];
      rows: Array<{ cells: Array<{ text: string; fillColor: string | null; bold: boolean; color: string | null }> }>;
    };

interface PptVisualSlide {
  bgColor: string | null;
  bgImageUrl: string | null;
  elements: PptVisualElement[];
  hasPositionedElements: boolean;
  parsed: ParsedSlideData;
}

function isInsideMcFallback(el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (cur.localName === 'Fallback' && cur.parentElement?.localName === 'AlternateContent') {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function hasAncestorLocalName(el: Element, names: string[]): boolean {
  let cur = el.parentElement;
  while (cur) {
    if (names.includes(cur.localName)) return true;
    cur = cur.parentElement;
  }
  return false;
}

function getDirectChildrenByLocal(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter((c) => c.localName === localName);
}

function findFirstDescendantLocal(parent: Element, localName: string): Element | null {
  const all = Array.from(parent.getElementsByTagName('*'));
  return all.find((el) => el.localName === localName && !isInsideMcFallback(el)) || null;
}

function resolvePptZipPath(
  baseDir: string,
  target: string,
  lowerZipMap: Map<string, string>
): string | null {
  let clean = (target || '').trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // keep raw
  }
  clean = clean.replace(/\\/g, '/');
  const combined = clean.startsWith('/') ? clean.slice(1) : baseDir ? `${baseDir}/${clean}` : clean;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const normalized = parts.join('/');
  return lowerZipMap.get(normalized.toLowerCase()) || null;
}

function inferImageMimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

function applyLumTint(hex: string, lumMod?: number, lumOff?: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `#${clean}`;
  let r = parseInt(clean.slice(0, 2), 16) / 255;
  let g = parseInt(clean.slice(2, 4), 16) / 255;
  let b = parseInt(clean.slice(4, 6), 16) / 255;
  const mod = lumMod !== undefined ? lumMod / 100000 : 1;
  const off = lumOff !== undefined ? lumOff / 100000 : 0;
  r = Math.max(0, Math.min(1, r * mod + off));
  g = Math.max(0, Math.min(1, g * mod + off));
  b = Math.max(0, Math.min(1, b * mod + off));
  const toHex = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function resolveColorFromNode(
  container: Element | null,
  themeMap: Record<string, string>
): string | null {
  if (!container) return null;
  if (getDirectChildrenByLocal(container, 'noFill').length > 0) return null;

  const solidFill = container.localName === 'solidFill' ? container : getDirectChildrenByLocal(container, 'solidFill')[0] || null;
  const target = solidFill || container;

  const srgb = findFirstDescendantLocal(target, 'srgbClr');
  if (srgb) {
    const val = (srgb.getAttribute('val') || '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(val)) {
      const lumModNode = findFirstDescendantLocal(srgb, 'lumMod');
      const lumOffNode = findFirstDescendantLocal(srgb, 'lumOff');
      const lumMod = lumModNode ? parseInt(lumModNode.getAttribute('val') || '', 10) : undefined;
      const lumOff = lumOffNode ? parseInt(lumOffNode.getAttribute('val') || '', 10) : undefined;
      return applyLumTint(val, Number.isFinite(lumMod) ? lumMod : undefined, Number.isFinite(lumOff) ? lumOff : undefined);
    }
  }

  const scheme = findFirstDescendantLocal(target, 'schemeClr');
  if (scheme) {
    const val = (scheme.getAttribute('val') || '').trim();
    const base = themeMap[val];
    if (base) {
      const lumModNode = findFirstDescendantLocal(scheme, 'lumMod');
      const lumOffNode = findFirstDescendantLocal(scheme, 'lumOff');
      const lumMod = lumModNode ? parseInt(lumModNode.getAttribute('val') || '', 10) : undefined;
      const lumOff = lumOffNode ? parseInt(lumOffNode.getAttribute('val') || '', 10) : undefined;
      return applyLumTint(base, Number.isFinite(lumMod) ? lumMod : undefined, Number.isFinite(lumOff) ? lumOff : undefined);
    }
  }

  const sys = findFirstDescendantLocal(target, 'sysClr');
  if (sys) {
    const lastClr = (sys.getAttribute('lastClr') || '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(lastClr)) return `#${lastClr}`;
  }

  return null;
}

interface GroupMap {
  offX: number;
  offY: number;
  extW: number;
  extH: number;
  chOffX: number;
  chOffY: number;
  chExtW: number;
  chExtH: number;
}

function mapEmuBox(xfrmEl: Element | null, groups: GroupMap[]): PptBox {
  const EMU_PER_INCH = 914400;
  if (!xfrmEl) return { x: 0, y: 0, w: 0, h: 0, hasBounds: false };
  const off = getDirectChildrenByLocal(xfrmEl, 'off')[0];
  const ext = getDirectChildrenByLocal(xfrmEl, 'ext')[0];
  if (!off || !ext) return { x: 0, y: 0, w: 0, h: 0, hasBounds: false };

  let x = parseFloat(off.getAttribute('x') || '0');
  let y = parseFloat(off.getAttribute('y') || '0');
  let w = parseFloat(ext.getAttribute('cx') || '0');
  let h = parseFloat(ext.getAttribute('cy') || '0');
  if (!Number.isFinite(x) || !Number.isFinite(y) || w <= 0 || h <= 0) {
    return { x: 0, y: 0, w: 0, h: 0, hasBounds: false };
  }

  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g.chExtW > 0 && g.chExtH > 0 && g.extW > 0 && g.extH > 0) {
      const sx = g.extW / g.chExtW;
      const sy = g.extH / g.chExtH;
      x = g.offX + (x - g.chOffX) * sx;
      y = g.offY + (y - g.chOffY) * sy;
      w *= sx;
      h *= sy;
    }
  }

  return {
    x: x / EMU_PER_INCH,
    y: y / EMU_PER_INCH,
    w: w / EMU_PER_INCH,
    h: h / EMU_PER_INCH,
    hasBounds: w > 0 && h > 0,
  };
}

function extractTxBodyParagraphs(
  txBody: Element | null,
  themeMap: Record<string, string>,
  defaultFontPt: number,
  defaultColor: string
): PptPara[] {
  if (!txBody) return [];
  const pNodes = getDirectChildrenByLocal(txBody, 'p');
  const out: PptPara[] = [];

  pNodes.forEach((p, pIdx) => {
    const pPr = getDirectChildrenByLocal(p, 'pPr')[0] || null;
    const algnAttr = pPr?.getAttribute('algn') || 'l';
    const align: 'left' | 'center' | 'right' =
      algnAttr === 'ctr' ? 'center' : algnAttr === 'r' ? 'right' : 'left';
    const defRPr = pPr ? getDirectChildrenByLocal(pPr, 'defRPr')[0] || null : null;

    const hasBuNone = pPr ? getDirectChildrenByLocal(pPr, 'buNone').length > 0 : false;
    const buCharEl = pPr ? getDirectChildrenByLocal(pPr, 'buChar')[0] || null : null;
    const buAutoEl = pPr ? getDirectChildrenByLocal(pPr, 'buAutoNum')[0] || null : null;

    const runs: PptRun[] = [];
    for (const child of Array.from(p.children)) {
      if (child.localName === 'r' || child.localName === 'fld') {
        const rPr = getDirectChildrenByLocal(child, 'rPr')[0] || defRPr;
        const szAttr = rPr?.getAttribute('sz');
        const fontSizePt = szAttr && Number.isFinite(parseInt(szAttr, 10)) ? parseInt(szAttr, 10) / 100 : defaultFontPt;
        const bold = rPr?.getAttribute('b') === '1' || rPr?.getAttribute('b') === 'true';
        const italic = rPr?.getAttribute('i') === '1' || rPr?.getAttribute('i') === 'true';
        const color = resolveColorFromNode(rPr, themeMap) || defaultColor;
        const tEl = getDirectChildrenByLocal(child, 't')[0];
        const txt = tEl?.textContent || '';
        if (txt) runs.push({ text: txt, fontSizePt, bold, italic, color });
      } else if (child.localName === 'br') {
        runs.push({ text: '\n', fontSizePt: defaultFontPt, bold: false, italic: false, color: defaultColor });
      } else if (child.localName === 't' && child.textContent) {
        runs.push({ text: child.textContent, fontSizePt: defaultFontPt, bold: false, italic: false, color: defaultColor });
      }
    }

    let fullText = runs.map((r) => r.text).join('').replace(/\u00a0/g, ' ').trim();
    if (!fullText) return;

    if (!hasBuNone) {
      if (buCharEl) {
        const ch = buCharEl.getAttribute('char') || '•';
        const bulletPrefix = ch === 'n' || ch === 'l' ? '•' : ch;
        if (!fullText.startsWith(bulletPrefix) && !/^[•●▪◦\-*]/.test(fullText)) {
          fullText = `${bulletPrefix} ${fullText}`;
          if (runs.length > 0) runs[0] = { ...runs[0], text: `${bulletPrefix} ${runs[0].text}` };
        }
      } else if (buAutoEl && !/^\d+[.)]/.test(fullText)) {
        const prefix = `${pIdx + 1}. `;
        fullText = `${prefix}${fullText}`;
        if (runs.length > 0) runs[0] = { ...runs[0], text: `${prefix}${runs[0].text}` };
      }
    }

    out.push({ align, runs, text: fullText });
  });

  return out;
}

async function renderVisualPptxSlidesToPdf(
  visualSlides: PptVisualSlide[],
  deckWIn: number,
  deckHIn: number,
  deckTitle: string,
  fallbackTheme: 'light' | 'navy' | 'emerald' | 'crimson',
  onProgress?: (pct: number, msg: string) => void,
  checkCancelled?: () => void
): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const mmW = Math.max(120, Math.min(420, deckWIn * 25.4));
  const mmH = Math.max(80, Math.min(320, deckHIn * 25.4));
  const DPI = isLowMemoryMobileDevice() ? 130 : 160;
  const W = Math.round(deckWIn * DPI);
  const H = Math.round(deckHIn * DPI);
  const PT_TO_PX = DPI / 72;
  const fontFamily = '"Noto Sans Devanagari", "Noto Sans", "Segoe UI", system-ui, -apple-system, sans-serif';
  const pal = getSlideThemePalette(fallbackTheme);

  const doc = new jsPDF({
    orientation: mmW >= mmH ? 'landscape' : 'portrait',
    unit: 'mm',
    format: [mmW, mmH],
  });

  for (let sIdx = 0; sIdx < visualSlides.length; sIdx++) {
    checkCancelled?.();
    onProgress?.(
      Math.min(96, 48 + Math.round(((sIdx + 1) / Math.max(1, visualSlides.length)) * 46)),
      `Rendering slide ${sIdx + 1} of ${visualSlides.length} into PDF...`
    );
    const vSlide = visualSlides[sIdx];
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;

    // If this slide lacks positioned OOXML coordinates, paint it in clean themed slide layout
    if (!vSlide.hasPositionedElements) {
      ctx.fillStyle = pal.bgHex;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = pal.barHex;
      ctx.fillRect(68, 48, W - 136, 74);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 30px ${fontFamily}`;
      ctx.fillText(vSlide.parsed.title.slice(0, 72), 96, 95);
      ctx.fillStyle = pal.cardHex;
      ctx.strokeStyle = pal.borderHex;
      ctx.lineWidth = 2;
      ctx.fillRect(68, 138, W - 136, H - 208);
      ctx.strokeRect(68, 138, W - 136, H - 208);

      let cy = 188;
      ctx.font = `400 24px ${fontFamily}`;
      for (const b of vSlide.parsed.bullets) {
        const wrapped = wrapCanvasLines(ctx, `•  ${b}`, W - 200);
        ctx.fillStyle = pal.textHex;
        for (const ln of wrapped) {
          if (cy > H - 96) break;
          ctx.fillText(ln, 98, cy);
          cy += 34;
        }
        cy += 8;
      }

      for (const tbl of vSlide.parsed.tables) {
        if (tbl.length === 0 || cy > H - 140) continue;
        const tblW = W - 200;
        const cols = Math.max(...tbl.map((r) => r.length), 1);
        const colWidths = computeProportionalColWidths(tbl[0] || [], tbl.slice(1), cols, tblW);
        tbl.forEach((row, rIdx) => {
          if (cy > H - 96) return;
          ctx.font = `${rIdx === 0 ? '700' : '400'} 18px ${fontFamily}`;
          const cellLines = Array.from({ length: cols }, (_, ci) =>
            wrapCanvasLines(ctx, row[ci] || '', Math.max(24, colWidths[ci] - 20))
          );
          const maxL = Math.max(...cellLines.map((l) => l.length), 1);
          const rH = maxL * 24 + 18;
          ctx.fillStyle = rIdx === 0 ? pal.barHex : rIdx % 2 === 1 ? pal.altRowHex : pal.cardHex;
          ctx.fillRect(98, cy, tblW, rH);
          ctx.strokeStyle = pal.borderHex;
          ctx.strokeRect(98, cy, tblW, rH);
          let cxPos = 98;
          for (let ci = 0; ci < cols; ci++) {
            if (ci > 0) {
              ctx.beginPath();
              ctx.moveTo(cxPos, cy);
              ctx.lineTo(cxPos, cy + rH);
              ctx.stroke();
            }
            ctx.fillStyle = rIdx === 0 ? '#ffffff' : pal.textHex;
            cellLines[ci].forEach((ln, li) => ctx.fillText(ln, cxPos + 10, cy + 25 + li * 24));
            cxPos += colWidths[ci];
          }
          cy += rH;
        });
      }
      ctx.fillStyle = '#94a3b8';
      ctx.font = `400 18px ${fontFamily}`;
      const fTxt = `${deckTitle}  |  Slide ${sIdx + 1} of ${visualSlides.length}`;
      ctx.fillText(fTxt, (W - ctx.measureText(fTxt).width) / 2, H - 28);
    } else {
      // Positioned OOXML canvas rendering
      ctx.fillStyle = vSlide.bgColor || '#ffffff';
      ctx.fillRect(0, 0, W, H);

      if (vSlide.bgImageUrl) {
        try {
          const bgImg = await loadImageElement(vSlide.bgImageUrl);
          ctx.drawImage(bgImg, 0, 0, W, H);
        } catch {
          // ignore
        }
      }

      for (const el of vSlide.elements) {
        if (!el.box.hasBounds) continue;
        const bx = el.box.x * DPI;
        const by = el.box.y * DPI;
        const bw = el.box.w * DPI;
        const bh = el.box.h * DPI;

        if (el.kind === 'image') {
          try {
            const img = await loadImageElement(el.dataUrl);
            ctx.drawImage(img, bx, by, bw, bh);
          } catch {
            // skip unreadable image
          }
          continue;
        }

        if (el.kind === 'table') {
          const cols = Math.max(el.colWidthsRatio.length, ...el.rows.map((r) => r.cells.length), 1);
          const colWidthsPx =
            el.colWidthsRatio.length === cols
              ? el.colWidthsRatio.map((r) => r * bw)
              : Array.from({ length: cols }, () => bw / cols);
          const cellFontPx = Math.max(13, Math.min(20, (cols > 6 ? 9.5 : 11) * PT_TO_PX));
          const pad = 8;
          let ty = by;

          el.rows.forEach((row, rIdx) => {
            const isHdr = rIdx === 0;
            const wrappedCells = Array.from({ length: cols }, (_, ci) => {
              const cell = row.cells[ci];
              const isBold = isHdr || !!cell?.bold;
              ctx.font = `${isBold ? '700' : '400'} ${cellFontPx}px ${fontFamily}`;
              return wrapCanvasLines(ctx, cell?.text || '', Math.max(20, colWidthsPx[ci] - pad * 2));
            });
            const maxLines = Math.max(...wrappedCells.map((l) => l.length), 1);
            const rowH = Math.max(cellFontPx + pad * 2, maxLines * cellFontPx * 1.32 + pad * 1.6);

            let cx = bx;
            for (let ci = 0; ci < cols; ci++) {
              const cw = colWidthsPx[ci];
              const cell = row.cells[ci];
              const defaultBg = isHdr ? '#1e293b' : rIdx % 2 === 1 ? '#f8fafc' : '#ffffff';
              ctx.fillStyle = cell?.fillColor || defaultBg;
              ctx.fillRect(cx, ty, cw, rowH);
              ctx.strokeStyle = '#94a3b8';
              ctx.lineWidth = 1;
              ctx.strokeRect(cx, ty, cw, rowH);

              const textColor = cell?.color || (isHdr && !cell?.fillColor ? '#ffffff' : '#0f172a');
              ctx.fillStyle = textColor;
              ctx.font = `${isHdr || cell?.bold ? '700' : '400'} ${cellFontPx}px ${fontFamily}`;
              wrappedCells[ci].forEach((ln, li) => {
                ctx.fillText(ln, cx + pad, ty + pad + cellFontPx * 0.92 + li * cellFontPx * 1.32);
              });
              cx += cw;
            }
            ty += rowH;
          });
          continue;
        }

        // Shape / TextBox
        const drawShapePath = () => {
          ctx.beginPath();
          if (el.geom === 'ellipse') {
            ctx.ellipse(bx + bw / 2, by + bh / 2, Math.max(1, bw / 2), Math.max(1, bh / 2), 0, 0, Math.PI * 2);
          } else if (el.geom === 'roundRect') {
            const r = Math.min(18, bw * 0.08, bh * 0.16);
            ctx.moveTo(bx + r, by);
            ctx.lineTo(bx + bw - r, by);
            ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
            ctx.lineTo(bx + bw, by + bh - r);
            ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
            ctx.lineTo(bx + r, by + bh);
            ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
            ctx.lineTo(bx, by + r);
            ctx.quadraticCurveTo(bx, by, bx + r, by);
          } else if (el.geom === 'line') {
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + bw, by + bh);
          } else {
            ctx.rect(bx, by, bw, bh);
          }
          ctx.closePath();
        };

        if (el.fillColor && el.geom !== 'line') {
          drawShapePath();
          ctx.fillStyle = el.fillColor;
          ctx.fill();
        }
        if (el.strokeColor) {
          drawShapePath();
          ctx.strokeStyle = el.strokeColor;
          ctx.lineWidth = Math.max(1, el.strokeWidthPt * PT_TO_PX);
          ctx.stroke();
        }

        if (el.paragraphs.length > 0) {
          const padX = Math.min(18, bw * 0.05);
          const padY = Math.min(14, bh * 0.06);
          const innerW = Math.max(24, bw - padX * 2);
          const innerH = Math.max(18, bh - padY * 2);

          // Fit scale if text overflows shape height vertically
          let fontScale = 1.0;
          const measureTotalHeight = (scale: number) => {
            let totalH = 0;
            for (const p of el.paragraphs) {
              const rep = p.runs[0];
              const px = Math.max(10, (rep?.fontSizePt || 14) * PT_TO_PX * scale);
              ctx.font = `${rep?.italic ? 'italic ' : ''}${rep?.bold ? '700' : '400'} ${px}px ${fontFamily}`;
              const lines = wrapCanvasLines(ctx, p.text, innerW);
              totalH += lines.length * px * 1.32 + px * 0.28;
            }
            return totalH;
          };

          let totalTextH = measureTotalHeight(1.0);
          while (totalTextH > innerH && fontScale > 0.58) {
            fontScale -= 0.08;
            totalTextH = measureTotalHeight(fontScale);
          }

          let textY =
            el.valign === 'middle'
              ? by + padY + Math.max(0, (innerH - totalTextH) / 2)
              : el.valign === 'bottom'
                ? by + bh - padY - Math.min(innerH, totalTextH)
                : by + padY;

          ctx.save();
          ctx.beginPath();
          ctx.rect(bx, by, bw, bh);
          ctx.clip();

          for (const p of el.paragraphs) {
            const rep = p.runs[0];
            const px = Math.max(10, (rep?.fontSizePt || 14) * PT_TO_PX * fontScale);
            const bold = p.runs.some((r) => r.bold);
            const italic = p.runs.every((r) => r.italic);
            ctx.font = `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ${px}px ${fontFamily}`;
            ctx.fillStyle = rep?.color || (vSlide.bgColor && /^#0|^#1|^#2|^#3|^#4/i.test(vSlide.bgColor) && !el.fillColor ? '#f8fafc' : '#0f172a');
            const wrapped = wrapCanvasLines(ctx, p.text, innerW);
            const lineH = px * 1.32;
            for (const ln of wrapped) {
              if (textY + px > by + bh + 4) break;
              let tx = bx + padX;
              const lw = ctx.measureText(ln).width;
              if (p.align === 'center') tx = bx + padX + (innerW - lw) / 2;
              else if (p.align === 'right') tx = bx + bw - padX - lw;
              ctx.fillText(ln, tx, textY + px * 0.88);
              textY += lineH;
            }
            textY += px * 0.25;
          }

          ctx.restore();
        }
      }
    }

    if (sIdx > 0) doc.addPage([mmW, mmH], mmW >= mmH ? 'landscape' : 'portrait');
    doc.addImage(c.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, mmW, mmH);
    c.width = 0;
    c.height = 0;
  }

  return doc.output('blob');
}

// 24c. PowerPoint (.pptx / .ppt) to PDF Document
export async function powerpointToPdfDocument(
  file: File,
  options?: {
    theme?: 'light' | 'navy' | 'emerald' | 'crimson';
    layoutMode?: 'preserve-layout' | 'structured-theme';
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.odp')) {
    return odpToPdfDocument(file, { theme: options?.theme, onProgress: options?.onProgress });
  }
  // Large-file streaming path (12 MB+ on mobile / 20 MB+ on desktop): disk-sliced ZIP slide reader + OPFS streaming PDF-1.4 writer
  const streamThreshold = isLowMemoryMobileDevice() ? 12 * 1024 * 1024 : 20 * 1024 * 1024;
  if (file.size >= streamThreshold) {
    const { powerpointToPdfDiskSlicedEngine } = await import('./heavyEngines/diskSliceOfficeSuiteEngines');
    return powerpointToPdfDiskSlicedEngine(file, options);
  }
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterPptCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  options?.onProgress?.(10, 'Reading presentation archive & slide theme...');
  const JSZip = await getJSZip();
  const title = file.name.replace(/\.[^/.]+$/, '');
  const layoutMode = options?.layoutMode || 'preserve-layout';
  const slides: ParsedSlideData[] = [];
  const visualSlides: PptVisualSlide[] = [];
  let deckWIn = 10.0;
  let deckHIn = 5.625;

  try {
    const arrayBuffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const lowerZipMap = new Map<string, string>();
    Object.keys(zip.files).forEach((k) => {
      if (!zip.files[k].dir) lowerZipMap.set(k.toLowerCase(), k);
    });

    // 1. Parse Theme Color Scheme (ppt/theme/theme1.xml)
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
    const themeXmlKey = lowerZipMap.get('ppt/theme/theme1.xml');
    if (themeXmlKey) {
      try {
        const tDoc = new DOMParser().parseFromString(await zip.files[themeXmlKey].async('text'), 'application/xml');
        const clrScheme = Array.from(tDoc.getElementsByTagName('*')).find((el) => el.localName === 'clrScheme');
        if (clrScheme) {
          Array.from(clrScheme.children).forEach((slot) => {
            const srgb = findFirstDescendantLocal(slot, 'srgbClr');
            const sys = findFirstDescendantLocal(slot, 'sysClr');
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
        // use safe defaults
      }
    }

    // 2. Determine true presentation slide order & deck size from ppt/presentation.xml
    let orderedSlidePaths: string[] = [];
    const presKey = lowerZipMap.get('ppt/presentation.xml');
    const presRelsKey = lowerZipMap.get('ppt/_rels/presentation.xml.rels');

    if (presKey) {
      const presDoc = new DOMParser().parseFromString(await zip.files[presKey].async('text'), 'application/xml');
      const sldSz = Array.from(presDoc.getElementsByTagName('*')).find((el) => el.localName === 'sldSz');
      if (sldSz) {
        const cx = parseInt(sldSz.getAttribute('cx') || '', 10);
        const cy = parseInt(sldSz.getAttribute('cy') || '', 10);
        if (Number.isFinite(cx) && Number.isFinite(cy) && cx > 914400 && cy > 914400) {
          deckWIn = cx / 914400;
          deckHIn = cy / 914400;
        }
      }

      const presRelMap: Record<string, string> = {};
      if (presRelsKey) {
        const rDoc = new DOMParser().parseFromString(await zip.files[presRelsKey].async('text'), 'application/xml');
        Array.from(rDoc.getElementsByTagName('*')).forEach((r) => {
          if (r.localName === 'Relationship') {
            const id = r.getAttribute('Id') || '';
            const target = r.getAttribute('Target') || '';
            if (id && target) {
              const resolved = resolvePptZipPath('ppt', target, lowerZipMap);
              if (resolved) presRelMap[id] = resolved;
            }
          }
        });
      }

      const sldIdLst = Array.from(presDoc.getElementsByTagName('*')).find((el) => el.localName === 'sldIdLst');
      if (sldIdLst) {
        Array.from(sldIdLst.children)
          .filter((el) => el.localName === 'sldId')
          .forEach((sldId) => {
            const rId =
              sldId.getAttribute('r:id') ||
              sldId.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
              '';
            const slideZipKey = presRelMap[rId];
            if (slideZipKey && !orderedSlidePaths.includes(slideZipKey)) {
              orderedSlidePaths.push(slideZipKey);
            }
          });
      }
    }

    if (orderedSlidePaths.length === 0) {
      orderedSlidePaths = Object.keys(zip.files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => parseInt(a.match(/\d+/)![0], 10) - parseInt(b.match(/\d+/)![0], 10));
    }

    // Cache layout placeholder bounding boxes per layout file
    const layoutPlaceholderCache = new Map<string, Map<string, PptBox>>();
    const getLayoutPlaceholders = async (layoutPath: string): Promise<Map<string, PptBox>> => {
      if (layoutPlaceholderCache.has(layoutPath)) return layoutPlaceholderCache.get(layoutPath)!;
      const map = new Map<string, PptBox>();
      try {
        const lDoc = new DOMParser().parseFromString(await zip.files[layoutPath].async('text'), 'application/xml');
        Array.from(lDoc.getElementsByTagName('*'))
          .filter((n) => n.localName === 'sp' && !isInsideMcFallback(n))
          .forEach((sp) => {
            const ph = findFirstDescendantLocal(sp, 'ph');
            const spPr = getDirectChildrenByLocal(sp, 'spPr')[0] || null;
            const xfrm = spPr ? getDirectChildrenByLocal(spPr, 'xfrm')[0] || null : null;
            const box = mapEmuBox(xfrm, []);
            if (ph && box.hasBounds) {
              const pType = ph.getAttribute('type') || 'body';
              const pIdx = ph.getAttribute('idx') || '';
              if (pIdx) map.set(`idx:${pIdx}`, box);
              if (!map.has(`type:${pType}`)) map.set(`type:${pType}`, box);
            }
          });
      } catch {
        // ignore
      }
      layoutPlaceholderCache.set(layoutPath, map);
      return map;
    };

    for (let slideLoopIdx = 0; slideLoopIdx < orderedSlidePaths.length; slideLoopIdx++) {
      checkCancelled();
      const slidePath = orderedSlidePaths[slideLoopIdx];
      options?.onProgress?.(
        Math.min(46, 14 + Math.round(((slideLoopIdx + 1) / Math.max(1, orderedSlidePaths.length)) * 32)),
        `Parsing slide ${slideLoopIdx + 1} of ${orderedSlidePaths.length}...`
      );
      const xmlString = await zip.files[slidePath].async('text');
      const xmlDoc = new DOMParser().parseFromString(xmlString, 'application/xml');
      const slideDir = slidePath.split('/').slice(0, -1).join('/');
      const slideFileName = slidePath.split('/').pop()!;
      const relsKey = lowerZipMap.get(`${slideDir}/_rels/${slideFileName}.rels`.toLowerCase());

      const relMap: Record<string, string> = {};
      let layoutPath: string | null = null;
      if (relsKey) {
        const relXml = new DOMParser().parseFromString(await zip.files[relsKey].async('text'), 'application/xml');
        Array.from(relXml.getElementsByTagName('*')).forEach((r) => {
          if (r.localName === 'Relationship') {
            const id = r.getAttribute('Id') || '';
            const target = r.getAttribute('Target') || '';
            const rType = r.getAttribute('Type') || '';
            const resolved = resolvePptZipPath(slideDir, target, lowerZipMap);
            if (id && resolved) {
              relMap[id] = resolved;
              if (rType.endsWith('/slideLayout')) layoutPath = resolved;
            }
          }
        });
      }

      const layoutPhMap = layoutPath ? await getLayoutPlaceholders(layoutPath) : new Map<string, PptBox>();
      const decodedMediaCache = new Map<string, string>();
      const loadSlideMedia = async (rId: string): Promise<string | null> => {
        if (!rId || !relMap[rId]) return null;
        if (decodedMediaCache.has(rId)) return decodedMediaCache.get(rId)!;
        const mediaKey = relMap[rId];
        if (!zip.files[mediaKey]) return null;
        try {
          const imgBytes = await zip.files[mediaKey].async('uint8array');
          const norm = await normalizeImageBytesForPdf(imgBytes, inferImageMimeFromPath(mediaKey));
          decodedMediaCache.set(rId, norm.dataUrl);
          return norm.dataUrl;
        } catch {
          return null;
        }
      };

      // Background
      const cSld = Array.from(xmlDoc.getElementsByTagName('*')).find((el) => el.localName === 'cSld') || null;
      const bgEl = cSld ? getDirectChildrenByLocal(cSld, 'bg')[0] || null : null;
      const bgPr = bgEl ? getDirectChildrenByLocal(bgEl, 'bgPr')[0] || null : null;
      const bgColor = resolveColorFromNode(bgPr, themeMap);
      let bgImageUrl: string | null = null;
      if (bgPr) {
        const bgBlip = findFirstDescendantLocal(bgPr, 'blip');
        if (bgBlip) {
          const bgRid =
            bgBlip.getAttribute('r:embed') ||
            bgBlip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ||
            '';
          bgImageUrl = await loadSlideMedia(bgRid);
        }
      }

      let slideTitle = '';
      const bullets: string[] = [];
      const tables: string[][][] = [];
      const images: string[] = [];
      const visualElements: PptVisualElement[] = [];

      const spTree = cSld ? getDirectChildrenByLocal(cSld, 'spTree')[0] || null : null;

      const walkTree = async (container: Element, groups: GroupMap[]) => {
        for (const child of Array.from(container.children)) {
          if (isInsideMcFallback(child)) continue;

          if (child.localName === 'grpSp') {
            const grpSpPr = getDirectChildrenByLocal(child, 'grpSpPr')[0];
            const xfrm = grpSpPr ? getDirectChildrenByLocal(grpSpPr, 'xfrm')[0] : null;
            const off = xfrm ? getDirectChildrenByLocal(xfrm, 'off')[0] : null;
            const ext = xfrm ? getDirectChildrenByLocal(xfrm, 'ext')[0] : null;
            const chOff = xfrm ? getDirectChildrenByLocal(xfrm, 'chOff')[0] : null;
            const chExt = xfrm ? getDirectChildrenByLocal(xfrm, 'chExt')[0] : null;
            const gMap: GroupMap = {
              offX: parseFloat(off?.getAttribute('x') || '0') || 0,
              offY: parseFloat(off?.getAttribute('y') || '0') || 0,
              extW: parseFloat(ext?.getAttribute('cx') || '0') || 0,
              extH: parseFloat(ext?.getAttribute('cy') || '0') || 0,
              chOffX: parseFloat(chOff?.getAttribute('x') || '0') || 0,
              chOffY: parseFloat(chOff?.getAttribute('y') || '0') || 0,
              chExtW: parseFloat(chExt?.getAttribute('cx') || '0') || 0,
              chExtH: parseFloat(chExt?.getAttribute('cy') || '0') || 0,
            };
            await walkTree(child, gMap.extW > 0 && gMap.chExtW > 0 ? [...groups, gMap] : groups);
            continue;
          }

          if (child.localName === 'pic') {
            const spPr = getDirectChildrenByLocal(child, 'spPr')[0] || null;
            const xfrm = spPr ? getDirectChildrenByLocal(spPr, 'xfrm')[0] || null : null;
            const box = mapEmuBox(xfrm, groups);
            const blip = findFirstDescendantLocal(child, 'blip');
            const rId =
              blip?.getAttribute('r:embed') ||
              blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ||
              '';
            const dataUrl = await loadSlideMedia(rId);
            if (dataUrl) {
              images.push(dataUrl);
              visualElements.push({ kind: 'image', box, dataUrl });
            }
            continue;
          }

          if (child.localName === 'graphicFrame') {
            const xfrm = getDirectChildrenByLocal(child, 'xfrm')[0] || findFirstDescendantLocal(child, 'xfrm');
            const box = mapEmuBox(xfrm, groups);
            const tbl = findFirstDescendantLocal(child, 'tbl');
            if (tbl) {
              const gridEl = getDirectChildrenByLocal(tbl, 'tblGrid')[0];
              const gridCols = gridEl
                ? getDirectChildrenByLocal(gridEl, 'gridCol').map((gc) => Math.max(1, parseInt(gc.getAttribute('w') || '1', 10) || 1))
                : [];
              const gridSum = gridCols.reduce((a, b) => a + b, 0) || 1;
              const colWidthsRatio = gridCols.map((g) => g / gridSum);

              const tableRowsText: string[][] = [];
              const visualRows: Array<{ cells: Array<{ text: string; fillColor: string | null; bold: boolean; color: string | null }> }> = [];

              getDirectChildrenByLocal(tbl, 'tr').forEach((tr) => {
                const cellsText: string[] = [];
                const vCells: Array<{ text: string; fillColor: string | null; bold: boolean; color: string | null }> = [];
                getDirectChildrenByLocal(tr, 'tc').forEach((tc) => {
                  const txBody = getDirectChildrenByLocal(tc, 'txBody')[0] || null;
                  const tcPr = getDirectChildrenByLocal(tc, 'tcPr')[0] || null;
                  const cellParas = extractTxBodyParagraphs(txBody, themeMap, 11, '#0f172a');
                  const cellStr = cellParas.map((p) => p.text).join('\n').replace(/\s+/g, ' ').trim();
                  cellsText.push(cellStr);
                  vCells.push({
                    text: cellParas.map((p) => p.text).join('\n').trim(),
                    fillColor: resolveColorFromNode(tcPr, themeMap),
                    bold: cellParas.some((p) => p.runs.some((r) => r.bold)),
                    color: cellParas[0]?.runs[0]?.color || null,
                  });
                });
                if (cellsText.some(Boolean)) {
                  tableRowsText.push(cellsText);
                  visualRows.push({ cells: vCells });
                }
              });

              if (tableRowsText.length > 0) {
                tables.push(tableRowsText);
                visualElements.push({ kind: 'table', box, colWidthsRatio, rows: visualRows });
              }
            }
            continue;
          }

          if (child.localName === 'tbl') {
            // Standalone <a:tbl> inside minimal XML (like sample demo slides without graphicFrame)
            const tableRowsText: string[][] = [];
            getDirectChildrenByLocal(child, 'tr').forEach((tr) => {
              const rowCells = getDirectChildrenByLocal(tr, 'tc').map((tc) => {
                const txBody = getDirectChildrenByLocal(tc, 'txBody')[0] || null;
                const paras = extractTxBodyParagraphs(txBody, themeMap, 11, '#0f172a');
                return paras.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();
              });
              if (rowCells.some(Boolean)) tableRowsText.push(rowCells);
            });
            if (tableRowsText.length > 0) tables.push(tableRowsText);
            continue;
          }

          if (child.localName === 'sp' && !hasAncestorLocalName(child, ['tbl', 'graphicFrame'])) {
            const ph = findFirstDescendantLocal(child, 'ph');
            const phType = ph?.getAttribute('type') || '';
            const phIdx = ph?.getAttribute('idx') || '';
            const isTitleShape = phType === 'title' || phType === 'ctrTitle';

            const spPr = getDirectChildrenByLocal(child, 'spPr')[0] || null;
            const xfrm = spPr ? getDirectChildrenByLocal(spPr, 'xfrm')[0] || null : null;
            let box = mapEmuBox(xfrm, groups);
            if (!box.hasBounds && ph) {
              box =
                layoutPhMap.get(`idx:${phIdx}`) ||
                layoutPhMap.get(`type:${phType || 'body'}`) ||
                box;
            }

            const prstGeom = spPr ? getDirectChildrenByLocal(spPr, 'prstGeom')[0] : null;
            const geom = prstGeom?.getAttribute('prst') || 'rect';
            const fillColor = resolveColorFromNode(spPr, themeMap);
            const ln = spPr ? getDirectChildrenByLocal(spPr, 'ln')[0] || null : null;
            const strokeColor = resolveColorFromNode(ln, themeMap);
            const strokeWidthEmu = parseInt(ln?.getAttribute('w') || '12700', 10) || 12700;
            const strokeWidthPt = strokeWidthEmu / 12700;

            const txBody = getDirectChildrenByLocal(child, 'txBody')[0] || null;
            const bodyPr = txBody ? getDirectChildrenByLocal(txBody, 'bodyPr')[0] || null : null;
            const anchorAttr = bodyPr?.getAttribute('anchor') || 't';
            const valign: 'top' | 'middle' | 'bottom' =
              anchorAttr === 'ctr' ? 'middle' : anchorAttr === 'b' ? 'bottom' : 'top';

            const defaultTextColor =
              fillColor && /^#0|^#1|^#2|^#3|^#4/i.test(fillColor)
                ? '#f8fafc'
                : bgColor && /^#0|^#1|^#2|^#3|^#4/i.test(bgColor) && !fillColor
                  ? '#f8fafc'
                  : '#0f172a';
            const paragraphs = extractTxBodyParagraphs(
              txBody,
              themeMap,
              isTitleShape ? 24 : 14,
              defaultTextColor
            );

            paragraphs.forEach((p) => {
              const line = p.text.trim();
              if (!line) return;
              if ((isTitleShape && !slideTitle) || (!slideTitle && bullets.length === 0)) {
                slideTitle = line;
              } else {
                bullets.push(line);
              }
            });

            if (fillColor || strokeColor || paragraphs.length > 0) {
              visualElements.push({
                kind: 'shape',
                geom,
                box,
                fillColor,
                strokeColor,
                strokeWidthPt,
                valign,
                paragraphs,
              });
            }
          }
        }
      };

      if (spTree) {
        await walkTree(spTree, []);
      }

      // Fallback scan for orphaned media/text in unusual namespaces
      const allNodes = Array.from(xmlDoc.getElementsByTagName('*')).filter((n) => !isInsideMcFallback(n));
      if (images.length === 0) {
        for (const n of allNodes) {
          if (n.localName === 'blip') {
            const rId =
              n.getAttribute('r:embed') ||
              n.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ||
              '';
            const dataUrl = await loadSlideMedia(rId);
            if (dataUrl) images.push(dataUrl);
          }
        }
      }
      if (!slideTitle && bullets.length === 0 && tables.length === 0) {
        allNodes
          .filter((n) => n.localName === 'p' && !hasAncestorLocalName(n, ['tbl']))
          .forEach((p) => {
            const txt = Array.from(p.getElementsByTagName('*'))
              .filter((x) => x.localName === 't' && !isInsideMcFallback(x))
              .map((t) => t.textContent || '')
              .join('')
              .trim();
            if (!txt) return;
            if (!slideTitle) slideTitle = txt;
            else bullets.push(txt);
          });
      }

      if (slideTitle || bullets.length > 0 || tables.length > 0 || images.length > 0 || visualElements.length > 0) {
        const parsed: ParsedSlideData = {
          title: slideTitle || `Slide ${slides.length + 1}`,
          bullets,
          tables,
          images,
        };
        slides.push(parsed);
        const hasPositionedElements = visualElements.some((ve) => ve.box.hasBounds);
        visualSlides.push({
          bgColor,
          bgImageUrl,
          elements: visualElements,
          hasPositionedElements,
          parsed,
        });
      }
    }
  } catch {
    // Legacy binary .ppt fallback: extract clean UTF-16LE / ASCII text lines
    const buf = new Uint8Array(await file.arrayBuffer());
    const extracted = extractReadableStringsFromBinary(buf);
    if (extracted.length > 0) {
      for (let i = 0; i < extracted.length; i += 6) {
        const chunk = extracted.slice(i, i + 6);
        slides.push({
          title: chunk[0] || `Slide ${slides.length + 1}`,
          bullets: chunk.slice(1),
          tables: [],
          images: [],
        });
      }
    }
  }

  if (slides.length === 0) {
    slides.push({
      title,
      bullets: ['No readable slide text found inside this file. For legacy .ppt binary files, saving as .pptx yields full slide fidelity.'],
      tables: [],
      images: [],
    });
  }

  if (
    layoutMode === 'preserve-layout' &&
    visualSlides.length > 0 &&
    visualSlides.some((vs) => vs.hasPositionedElements)
  ) {
    return await renderVisualPptxSlidesToPdf(
      visualSlides,
      deckWIn,
      deckHIn,
      title,
      options?.theme || 'light',
      options?.onProgress,
      checkCancelled
    );
  }

  options?.onProgress?.(60, `Rendering ${slides.length} themed slides into PDF...`);
  return await renderSlidesToPdf(slides, title, options?.theme || 'light');
  } finally {
    unregisterPptCancel();
  }
}

// Helper: Extract clean readable UTF-16LE / ASCII strings from legacy binary (.doc / .ppt / .hwp)
function extractReadableStringsFromBinary(bytes: Uint8Array): string[] {
  const results: string[] = [];
  const skipNoise = /^(Root Entry|WordDocument|1Table|0Table|SummaryInformation|DocumentSummaryInformation|CompObj|Current User|PowerPoint Document|Pictures|Microsoft Word|Normal\.dotm)$/i;

  // 1. Check UTF-16LE runs (used by legacy MS Word .doc, .ppt, and .hwp)
  let u16Buf = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    const isReadable =
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0x0900 && code <= 0x097f) || // Devanagari
      (code >= 0xac00 && code <= 0xd7af) || // Hangul
      code === 0x0a ||
      code === 0x0d;
    if (isReadable) {
      u16Buf += String.fromCharCode(code);
    } else {
      if (u16Buf.trim().length >= 8) {
        const cleaned = u16Buf.replace(/\s+/g, ' ').trim();
        if (!skipNoise.test(cleaned) && /[a-zA-Z\u0900-\u097F\uAC00-\uD7AF]{3,}/.test(cleaned)) {
          results.push(cleaned);
        }
      }
      u16Buf = '';
    }
  }

  // 2. Also collect contiguous ASCII paragraphs if UTF-16LE yielded very little
  if (results.length < 3) {
    let ascii = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if ((b >= 0x20 && b <= 0x7e) || b === 0x0a || b === 0x0d || b === 0x09) {
        ascii += String.fromCharCode(b);
      } else {
        if (ascii.trim().length >= 12) {
          ascii
            .split(/[\r\n]+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 6 && !skipNoise.test(s) && !/^[A-Za-z0-9+/=]{24,}$/.test(s))
            .forEach((s) => results.push(s));
        }
        ascii = '';
      }
    }
  }

  return Array.from(new Set(results)).slice(0, 300);
}

// 24d. Word (.docx / .doc / .rtf / .txt) to PDF Document (Heavy-File Optimized with Image Downscaling, Media Cache & Streaming Canvas PDF)
export async function wordToPdfDocument(
  file: File,
  options?: {
    fontSize?: number;
    margin?: 'compact' | 'normal' | 'wide';
    paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
    orientation?: 'portrait' | 'landscape';
    showPageNumbers?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  // For heavy Word/RTF/TXT files (>= 25 MB up to 10 GB), use True Disk-Sliced ZIP64 Reader
  // + Single-Canvas Streaming PDF 1.4 Writer (~35 MB constant RAM, zero file.arrayBuffer()!)
  if (file.size >= 25 * 1024 * 1024) {
    const { wordToPdfDiskSlicedEngine } = await import('./heavyEngines/diskSliceOfficeEngines');
    return wordToPdfDiskSlicedEngine(file, options);
  }

  const JSZip = await getJSZip();
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.rtf')) {
    return rtfToPdfDocument(file, options);
  }
  if (lower.endsWith('.txt')) {
    options?.onProgress?.(25, 'Formatting text document to PDF...');
    const safeSlice = file.size > 25 * 1024 * 1024 ? file.slice(0, 25 * 1024 * 1024) : file;
    return generateTextPdf(await safeSlice.text(), file.name.replace(/\.[^/.]+$/, ''), options);
  }

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterWordCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  options?.onProgress?.(12, 'Reading Word document XML & embedded media...');

  const blocks: RichDocBlock[] = [];
  const docTitle = file.name.replace(/\.[^/.]+$/, '');
  const mobile = isLowMemoryMobileDevice();
  const isHeavyDocx = file.size > (mobile ? 12 : 25) * 1024 * 1024;
  const maxEmbedImgDim = mobile ? (isHeavyDocx ? 960 : 1200) : isHeavyDocx ? 1280 : 1500;
  const embedImgQuality = isHeavyDocx ? 0.8 : 0.86;
  const mediaDataUrlCache = new Map<string, string>();

  const compressEmbeddedDocxImage = async (rawBytes: Uint8Array, mediaPath: string): Promise<string> => {
    const cached = mediaDataUrlCache.get(mediaPath);
    if (cached) return cached;

    const lowerPath = mediaPath.toLowerCase();
    const mime = lowerPath.endsWith('.png')
      ? 'image/png'
      : lowerPath.endsWith('.webp')
        ? 'image/webp'
        : lowerPath.endsWith('.gif')
          ? 'image/gif'
          : 'image/jpeg';

    const blobUrl = URL.createObjectURL(new Blob([rawBytes as unknown as BlobPart], { type: mime }));
    let canvas: HTMLCanvasElement | null = null;
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('Image decode failed'));
        im.src = blobUrl;
      });
      const scale = Math.min(1, maxEmbedImgDim / Math.max(1, img.width, img.height));
      const tw = Math.max(1, Math.round(img.width * scale));
      const th = Math.max(1, Math.round(img.height * scale));
      canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, 0, 0, tw, th);
      const dataUrl = canvas.toDataURL('image/jpeg', embedImgQuality);
      if (mediaDataUrlCache.size < 180) {
        mediaDataUrlCache.set(mediaPath, dataUrl);
      }
      return dataUrl;
    } catch {
      const norm = await normalizeImageBytesForPdf(rawBytes, mime);
      if (mediaDataUrlCache.size < 180) {
        mediaDataUrlCache.set(mediaPath, norm.dataUrl);
      }
      return norm.dataUrl;
    } finally {
      releaseCanvas(canvas);
      URL.revokeObjectURL(blobUrl);
    }
  };

  try {
    let arrayBuffer: ArrayBuffer | null = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    arrayBuffer = null;
    const docXmlFile = zip.file('word/document.xml');

    // Resolve embedded images from word/_rels/document.xml.rels
    const relMap: Record<string, string> = {};
    const relsFile = zip.file('word/_rels/document.xml.rels');
    if (relsFile) {
      const relDom = new DOMParser().parseFromString(await relsFile.async('text'), 'application/xml');
      Array.from(relDom.getElementsByTagName('*')).forEach((r) => {
        if (r.localName === 'Relationship') {
          const id = r.getAttribute('Id') || '';
          const target = r.getAttribute('Target') || '';
          if (id && target) {
            relMap[id] = target.startsWith('word/') ? target : `word/${target.replace(/^\.\//, '')}`;
          }
        }
      });
    }

    if (docXmlFile) {
      const xmlString = await docXmlFile.async('text');
      const xmlDoc = new DOMParser().parseFromString(xmlString, 'application/xml');
      const body = Array.from(xmlDoc.getElementsByTagName('*')).find((el) => el.localName === 'body') || xmlDoc.documentElement;
      let walkedNodes = 0;

      const parseParagraph = async (p: Element) => {
        const allInP = Array.from(p.getElementsByTagName('*'));
        // Check embedded images in paragraph (downscaled & cached to prevent OOM on heavy photo DOCX!)
        for (const el of allInP) {
          if (el.localName === 'blip') {
            const rId = el.getAttribute('r:embed') || el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') || '';
            const mediaPath = relMap[rId];
            if (mediaPath && zip.files[mediaPath]) {
              try {
                const cached = mediaDataUrlCache.get(mediaPath);
                if (cached) {
                  blocks.push({ type: 'image', dataUrl: cached });
                } else {
                  const rawImg = await zip.files[mediaPath].async('uint8array');
                  const dataUrl = await compressEmbeddedDocxImage(rawImg, mediaPath);
                  blocks.push({ type: 'image', dataUrl });
                }
              } catch {
                // ignore unsupported image
              }
            }
          }
        }

        // Check for page break inside run
        const hasPageBreak = allInP.some(
          (n) => n.localName === 'br' && (n.getAttribute('w:type') || n.getAttribute('type')) === 'page'
        );

        // Collect text including tabs & soft line breaks
        let line = '';
        allInP.forEach((node) => {
          if (node.localName === 't') line += node.textContent || '';
          else if (node.localName === 'tab') line += '    ';
          else if ((node.localName === 'br' && (node.getAttribute('w:type') || node.getAttribute('type')) !== 'page') || node.localName === 'cr') line += '\n';
        });
        const trimmed = line.trim();
        if (!trimmed) {
          if (hasPageBreak && blocks.length > 0) blocks.push({ type: 'pagebreak' });
          return;
        }

        const pStyleEl = allInP.find((n) => n.localName === 'pStyle');
        const styleVal = (pStyleEl?.getAttribute('w:val') || pStyleEl?.getAttribute('val') || '').toLowerCase();
        const outlineLvlEl = allInP.find((n) => n.localName === 'outlineLvl');
        const outlineLvl = outlineLvlEl
          ? parseInt(outlineLvlEl.getAttribute('w:val') || outlineLvlEl.getAttribute('val') || '99', 10)
          : 99;
        const hasNumPr = allInP.some((n) => n.localName === 'numPr');
        const jcEl = allInP.find((n) => n.localName === 'jc');
        const jcVal = (jcEl?.getAttribute('w:val') || jcEl?.getAttribute('val') || '').toLowerCase();
        const align: 'left' | 'center' | 'right' =
          jcVal === 'center' ? 'center' : jcVal === 'right' ? 'right' : 'left';
        const runCount = Math.max(1, allInP.filter((n) => n.localName === 'r').length);
        const boldRunCount = allInP.filter((n) => n.localName === 'r' && Array.from(n.getElementsByTagName('*')).some((x) => x.localName === 'b')).length;
        const isBoldPara = boldRunCount > 0 && boldRunCount >= Math.ceil(runCount * 0.8);

        if (styleVal.includes('title') || styleVal === 'heading1' || styleVal === '1' || outlineLvl === 0) {
          blocks.push({ type: 'h1', text: trimmed });
        } else if (styleVal === 'heading2' || styleVal === '2' || outlineLvl === 1) {
          blocks.push({ type: 'h2', text: trimmed });
        } else if (styleVal.includes('heading') || styleVal === '3' || outlineLvl === 2) {
          blocks.push({ type: 'h3', text: trimmed });
        } else if (hasNumPr) {
          blocks.push({ type: 'list', text: trimmed });
        } else {
          blocks.push({ type: 'p', text: trimmed, bold: isBoldPara, align });
        }

        if (hasPageBreak) {
          blocks.push({ type: 'pagebreak' });
        }
      };

      const walkBodyContainer = async (container: Element) => {
        for (const child of Array.from(container.children)) {
          walkedNodes++;
          if (walkedNodes % 40 === 0) await yieldToMain();
          if (child.localName === 'p') {
            await parseParagraph(child);
          } else if (child.localName === 'tbl') {
            const tableRows: string[][] = [];
            const trs = Array.from(child.children).filter((c) => c.localName === 'tr');
            for (let tIdx = 0; tIdx < trs.length; tIdx++) {
              const tr = trs[tIdx];
              const cells = Array.from(tr.children)
                .filter((c) => c.localName === 'tc')
                .map((tc) => {
                  const pEls = Array.from(tc.children).filter((p) => p.localName === 'p');
                  return pEls
                    .map((p) => {
                      let cellTxt = '';
                      Array.from(p.getElementsByTagName('*')).forEach((n) => {
                        if (n.localName === 't') cellTxt += n.textContent || '';
                        else if (n.localName === 'br' || n.localName === 'cr') cellTxt += '\n';
                        else if (n.localName === 'tab') cellTxt += ' ';
                      });
                      return cellTxt.trim();
                    })
                    .filter(Boolean)
                    .join('\n');
                });
              if (cells.some(Boolean)) tableRows.push(cells);
              if ((tIdx + 1) % 80 === 0) await yieldToMain();
            }
            if (tableRows.length > 0) {
              blocks.push({
                type: 'table',
                headers: tableRows[0],
                rows: tableRows.slice(1),
              });
            }
          } else if (child.localName === 'sdt') {
            const sdtContent = Array.from(child.children).find((c) => c.localName === 'sdtContent');
            if (sdtContent) await walkBodyContainer(sdtContent);
          } else if (child.localName === 'ins' || child.localName === 'txbxContent' || child.localName === 'smartTag') {
            await walkBodyContainer(child);
          }
        }
      };

      await walkBodyContainer(body);
    }
  } catch {
    // Legacy binary .doc fallback (bounded slice on gigantic files to avoid OOM)
    const docSlice = file.size > 40 * 1024 * 1024 ? file.slice(0, 40 * 1024 * 1024) : file;
    const buf = new Uint8Array(await docSlice.arrayBuffer());
    const extracted = extractReadableStringsFromBinary(buf);
    extracted.forEach((line) => blocks.push({ type: 'p', text: line }));
  }

  mediaDataUrlCache.clear();

  if (blocks.length === 0) {
    blocks.push({
      type: 'p',
      text: `Document "${file.name}" contained no readable text blocks. Try saving legacy .doc files as .docx for complete layout preservation.`,
    });
  }

  // For heavy image-rich DOCX (> 12 MB or > 18 images), stream directly via StreamingPdf14ImageBuilder
  // instead of holding all images in jsPDF's in-memory string buffer!
  checkCancelled();
  options?.onProgress?.(52, `Rendering ${blocks.length} Word elements into PDF...`);
  const imageBlockCount = blocks.reduce((cnt, b) => cnt + (b.type === 'image' ? 1 : 0), 0);
  if (isHeavyDocx || imageBlockCount > 18) {
    return await renderRichDocumentCanvasPdf(blocks, {
      title: docTitle,
      fontSize: options?.fontSize || 11,
      margin: options?.margin || 'normal',
      paperSize: options?.paperSize || 'a4',
      orientation: options?.orientation || 'portrait',
      showPageNumbers: options?.showPageNumbers,
      highQuality: !mobile,
      onProgress: options?.onProgress,
      checkCancelled,
    });
  }

  return await renderRichDocumentToPdf(blocks, {
    title: docTitle,
    fontSize: options?.fontSize || 11,
    margin: options?.margin || 'normal',
    paperSize: options?.paperSize || 'a4',
    orientation: options?.orientation || 'portrait',
    showPageNumbers: options?.showPageNumbers,
    onProgress: options?.onProgress,
    checkCancelled,
  });
  } finally {
    unregisterWordCancel();
  }
}

// 25. Text to PDF (Smart Headline Detection, Font Color, Typography, HD Quality & Editable PDF Mode)
export async function generateTextPdf(
  textContent: string,
  title?: string,
  options?: {
    fontSize?: number;
    margin?: 'compact' | 'normal' | 'wide';
    orientation?: 'portrait' | 'landscape';
    paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
    showPageNumbers?: boolean;
    autoDetectHeadings?: boolean;
    fontColor?: string;
    headingColor?: string;
    fontFamily?: 'helvetica' | 'times' | 'courier';
    lineSpacing?: 'compact' | 'normal' | 'relaxed';
    headingStyle?: 'dark-bold' | 'underline' | 'accent-bar';
    highQuality?: boolean;
    editablePdf?: boolean;
    onProgress?: (pct: number, msg: string) => void;
    checkCancelled?: () => void;
  }
): Promise<Blob> {
  const raw = textContent || 'No content provided.';
  const blocks = analyzeTextToRichBlocks(raw, options?.autoDetectHeadings !== false);
  return renderRichDocumentToPdf(blocks, {
    title: title && title.trim() ? title.trim() : undefined,
    fontSize: options?.fontSize || 11,
    margin: options?.margin || 'normal',
    orientation: options?.orientation || 'portrait',
    paperSize: options?.paperSize || 'a4',
    showPageNumbers: options?.showPageNumbers,
    fontColor: options?.fontColor,
    headingColor: options?.headingColor,
    fontFamily: options?.fontFamily,
    lineSpacing: options?.lineSpacing,
    headingStyle: options?.headingStyle,
    highQuality: options?.highQuality,
    editablePdf: options?.editablePdf,
    onProgress: options?.onProgress,
    checkCancelled: options?.checkCancelled,
  });
}

// 25b. HTML to PDF (Real DOM styling, headings, lists, tables, blockquotes, code & embedded images)
export async function htmlToPdfDocument(
  htmlContent: string,
  title?: string,
  options?: {
    fontSize?: number;
    margin?: 'compact' | 'normal' | 'wide';
    orientation?: 'portrait' | 'landscape';
    paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
    showPageNumbers?: boolean;
    onProgress?: (pct: number, msg: string) => void;
    checkCancelled?: () => void;
  }
): Promise<Blob> {
  const blocks = htmlStringToRichBlocks(htmlContent);
  if (blocks.length === 0) {
    return generateTextPdf(htmlContent, title, options);
  }
  return renderRichDocumentToPdf(blocks, {
    title: title && title.trim() ? title.trim() : undefined,
    fontSize: options?.fontSize || 11,
    margin: options?.margin || 'normal',
    orientation: options?.orientation || 'portrait',
    paperSize: options?.paperSize || 'a4',
    showPageNumbers: options?.showPageNumbers,
    onProgress: options?.onProgress,
    checkCancelled: options?.checkCancelled,
  });
}

// 28. Redact PDF (Real Coordinate Text Matching, Regex PII Auto-Detection, Multi-Box Manual Redaction, Overlay Label & Burn-In Erase)
export async function redactPdfFile(
  file: File,
  options?:
    | string
    | {
        keywords?: string;
        caseSensitive?: boolean;
        wholeWord?: boolean;
        detectEmails?: boolean;
        detectPhones?: boolean;
        detectCards?: boolean;
        detectSsn?: boolean;
        detectUrls?: boolean;
        boxColor?: string;
        overlayLabel?: '' | '[REDACTED]' | '[CONFIDENTIAL]' | 'XXXX';
        burnInPermanent?: boolean;
        burnInDpi?: 150 | 200 | 300;
        pageRange?: string;
        manualZone?: {
          enabled: boolean;
          page: 'all' | number;
          xPct: number;
          yPct: number;
          wPct: number;
          hPct: number;
        };
        manualZones?: Array<{
          page: 'all' | number;
          xPct: number;
          yPct: number;
          wPct: number;
          hPct: number;
        }>;
      }
): Promise<{ bytes: Uint8Array; blob?: Blob; matchCount: number; pagesAffected: number }> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
  const { PDFDocument, rgb, StandardFonts, degrees } = await getPdfLib();
  const pdfjsLib = await getPdfJs();
  const { findRedactionRectsOnPdfJsItems } = await import('./heavyEngines/diskSliceMediumPdfTools');
  const opts = typeof options === 'string' ? { keywords: options } : options || {};
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  checkCancelled();
  let rawBytes: ArrayBuffer | null = await readyFile.arrayBuffer();
  const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
  rawBytes = null;
  const labelFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = pdfDoc.getPages();
  const totalPages = pages.length;

  const targetSet =
    opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(opts.pageRange, totalPages))
      : null;

  const boxHex = opts.boxColor || '#000000';
  const [r, g, b] = hexToRgb01(boxHex, [0, 0, 0]);
  const isLightBox = r * 0.299 + g * 0.587 + b * 0.114 > 0.65;
  const labelColor = isLightBox ? rgb(0.1, 0.1, 0.12) : rgb(1, 1, 1);
  const overlayLabel = (opts.overlayLabel || '').trim();

  const drawMaskedRectUserSpace = (page: PDFPage, x: number, y: number, w: number, h: number, rotDeg = 0) => {
    page.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      color: rgb(r, g, b),
      ...(rotDeg !== 0 ? { rotate: degrees(rotDeg) } : {}),
      ...(isLightBox ? { borderColor: rgb(0.35, 0.35, 0.4), borderWidth: 0.75 } : {}),
    });
    if (overlayLabel && w >= 28 && h >= 10) {
      const sz = Math.max(5.5, Math.min(10, h * 0.52, (w * 0.86) / Math.max(1, overlayLabel.length * 0.58)));
      const tw = labelFont.widthOfTextAtSize(overlayLabel, sz);
      if (tw <= w - 4) {
        const lx = (w - tw) / 2;
        const ly = (h - sz) / 2 + 1;
        const rad = (rotDeg * Math.PI) / 180;
        page.drawText(overlayLabel, {
          x: x + lx * Math.cos(rad) - ly * Math.sin(rad),
          y: y + lx * Math.sin(rad) + ly * Math.cos(rad),
          size: sz,
          font: labelFont,
          color: labelColor,
          ...(rotDeg !== 0 ? { rotate: degrees(rotDeg) } : {}),
        });
      }
    }
  };

  const keywordList = (opts.keywords || '')
    .split(/[,;\n]/)
    .map((k) => k.trim())
    .filter(Boolean);

  const escapeReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patternParts: string[] = [];

  for (const kw of keywordList) {
    const esc = escapeReg(kw);
    patternParts.push(opts.wholeWord ? `\\b${esc}\\b` : esc);
  }
  if (opts.detectEmails) {
    patternParts.push('[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}');
  }
  if (opts.detectPhones) {
    patternParts.push('(?:\\+?\\d{1,3}[\\s.-]?)?(?:\\(\\d{2,4}\\)|\\d{2,4})[\\s.-]?\\d{3,4}[\\s.-]?\\d{4}');
  }
  if (opts.detectCards) {
    patternParts.push('\\b(?:\\d[ -]*?){13,19}\\b');
  }
  if (opts.detectSsn) {
    patternParts.push('\\b\\d{3}[- ]\\d{2}[- ]\\d{4}\\b');
  }
  if (opts.detectUrls) {
    patternParts.push('(?:https?:\\/\\/|www\\.)[^\\s<>()]+');
  }

  let matchCount = 0;
  const affectedPageIndices = new Set<number>();

  if (patternParts.length > 0) {
    const combinedRegex = new RegExp(
      `(${patternParts.join('|')})`,
      opts.caseSensitive ? 'g' : 'gi'
    );

    // Stream via RangeTransport and release every page + document cleanly (zero memory leak!)
    const { pdf: pdfJsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, readyFile);
    try {
      for (let i = 0; i < totalPages; i++) {
        checkCancelled();
        const pNum = i + 1;
        if (targetSet && !targetSet.has(pNum)) continue;

        const jsPage = await pdfJsDoc.getPage(pNum);
        try {
          const txtContent = await jsPage.getTextContent();
          const libPage = pages[i];
          // PDF.js item.transform is already in raw PDF user-space, so matches align accurately even on rotated/cropped pages!
          const matchedRects = findRedactionRectsOnPdfJsItems(txtContent.items, combinedRegex);
          for (const rect of matchedRects) {
            drawMaskedRectUserSpace(libPage, rect.x, rect.y, rect.w, rect.h, 0);
            matchCount++;
            affectedPageIndices.add(i);
          }
        } finally {
          cleanupPdfJsPage(jsPage);
        }
        if ((i + 1) % 20 === 0) await yieldToMain();
      }
    } finally {
      await cleanup();
    }
  }

  const allManualBoxes = [
    ...(opts.manualZones || []),
    ...(opts.manualZone?.enabled ? [opts.manualZone] : []),
  ];

  for (const mz of allManualBoxes) {
    checkCancelled();
    for (let i = 0; i < totalPages; i++) {
      const pNum = i + 1;
      if (targetSet && !targetSet.has(pNum)) continue;
      if (mz.page !== 'all' && mz.page !== pNum) continue;

      const page = pages[i];
      const geo = getPdfLibVisualGeo(page);
      const boxW = Math.max(12, (Math.max(2, Math.min(100, mz.wPct)) / 100) * geo.visW);
      const boxH = Math.max(10, (Math.max(2, Math.min(100, mz.hPct)) / 100) * geo.visH);
      const boxX = (Math.max(0, Math.min(98, mz.xPct)) / 100) * geo.visW;
      const topDist = (Math.max(0, Math.min(98, mz.yPct)) / 100) * geo.visH;
      const boxY = Math.max(0, geo.visH - topDist - boxH);
      const pt = mapVisualPt(geo, boxX, boxY);

      drawMaskedRectUserSpace(page, pt.x, pt.y, boxW, boxH, geo.rot);
      matchCount++;
      affectedPageIndices.add(i);
    }
  }

  checkCancelled();
  const intermediateBytes = await pdfDoc.save();

  if (opts.burnInPermanent) {
    checkCancelled();
    const targetDpi = opts.burnInDpi === 300 ? 300 : opts.burnInDpi === 150 ? 150 : 200;
    const intermediateFile = new File([intermediateBytes as unknown as BlobPart], file.name, {
      type: 'application/pdf',
    });
    const burned = await flattenPdfFileViaCanvas(intermediateFile, {
      dpi: targetDpi,
      stripMetadata: true,
      pageRange: opts.pageRange,
    });
    return {
      bytes:
        burned.blob.size <= 35 * 1024 * 1024
          ? new Uint8Array(await burned.blob.arrayBuffer())
          : new Uint8Array(0),
      blob: burned.blob,
      matchCount,
      pagesAffected: affectedPageIndices.size,
    };
  }

  return {
    bytes: intermediateBytes,
    matchCount,
    pagesAffected: affectedPageIndices.size,
  };
  } finally {
    unregisterCancel();
  }
}

// 29. Annotate PDF (Sticky Note, Stamp Badge, Highlight Banner, Colors, Multi-Line Wrapping & Placement)
export async function annotatePdfFile(
  file: File,
  noteText: string,
  highlightColorOrOptions?:
    | string
    | {
        type?: 'sticky-note' | 'stamp' | 'highlight-bar';
        title?: string;
        text?: string;
        fillColor?: string;
        accentColor?: string;
        placement?: 'top-right' | 'top-left' | 'top-center' | 'center' | 'bottom-right' | 'bottom-left' | 'custom';
        xPercent?: number;
        yPercent?: number;
        fontSize?: number;
        opacity?: number;
        pageRange?: string;
      }
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts, degrees } = await getPdfLib();
  const opts =
    typeof highlightColorOrOptions === 'string'
      ? { fillColor: highlightColorOrOptions }
      : highlightColorOrOptions || {};

  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const fileBytes = await readyFile.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = pdfDoc.getPages();
  const total = pages.length;

  const type = opts.type || 'sticky-note';
  const fillHex = opts.fillColor || '#fef08a';
  const accentHex = opts.accentColor || '#b45309';
  const [fr, fg, fb] = hexToRgb01(fillHex, [0.99, 0.94, 0.54]);
  const [ar, ag, ab] = hexToRgb01(accentHex, [0.7, 0.32, 0.04]);
  const opacity = opts.opacity !== undefined ? Math.max(0.2, Math.min(1, opts.opacity)) : 0.92;
  const fSize = Math.max(8, Math.min(20, opts.fontSize || 10));
  const titleStr = (opts.title || 'REVIEW NOTE').trim();
  const bodyStr = (opts.text ?? noteText ?? 'Verified and approved.').trim() || 'Reviewed';
  const placement = opts.placement || 'top-right';

  const targetSet =
    opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(opts.pageRange, total))
      : null;

  for (let i = 0; i < total; i++) {
    if (targetSet && !targetSet.has(i + 1)) continue;
    const page = pages[i];
    const geo = getPdfLibVisualGeo(page);
    const width = geo.visW;
    const height = geo.visH;
    const rotOpt = geo.rot !== 0 ? { rotate: degrees(geo.rot) } : {};

    if (type === 'stamp') {
      const stampText = bodyStr.toUpperCase().slice(0, 36);
      const estW = Math.max(130, stampText.length * (fSize * 0.72) + 32);
      const boxW = Math.min(width - 40, estW);
      const boxH = fSize * 2.4 + 12;

      let sx = width - boxW - 28;
      let sy = height - boxH - 28;
      if (placement === 'top-left') { sx = 28; sy = height - boxH - 28; }
      else if (placement === 'top-center') { sx = (width - boxW) / 2; sy = height - boxH - 28; }
      else if (placement === 'center') { sx = (width - boxW) / 2; sy = (height - boxH) / 2; }
      else if (placement === 'bottom-left') { sx = 28; sy = 28; }
      else if (placement === 'bottom-right') { sx = width - boxW - 28; sy = 28; }
      else if (placement === 'custom') {
        sx = Math.max(10, Math.min(width - boxW - 10, ((opts.xPercent ?? 70) / 100) * width - boxW / 2));
        sy = Math.max(10, Math.min(height - boxH - 10, height - ((opts.yPercent ?? 15) / 100) * height - boxH / 2));
      }

      const outerPt = mapVisualPt(geo, sx, sy);
      const innerPt = mapVisualPt(geo, sx + 3, sy + 3);
      const centerPt = mapVisualPt(geo, sx + boxW / 2, sy + boxH / 2);

      page.drawRectangle({
        x: outerPt.x,
        y: outerPt.y,
        width: boxW,
        height: boxH,
        color: rgb(fr, fg, fb),
        opacity: opacity * 0.35,
        borderColor: rgb(ar, ag, ab),
        borderWidth: 2.2,
        ...rotOpt,
      });
      page.drawRectangle({
        x: innerPt.x,
        y: innerPt.y,
        width: boxW - 6,
        height: boxH - 6,
        borderColor: rgb(ar, ag, ab),
        borderWidth: 0.8,
        ...rotOpt,
      });
      await drawUnicodeSafeText(pdfDoc, page, stampText, bold, {
        x: 0,
        y: 0,
        size: Math.min(18, fSize + 2),
        colorHex: accentHex,
        bold: true,
        opacity,
        rotateDeg: geo.rot,
        centerPivot: { cx: centerPt.x, cy: centerPt.y },
      });
      continue;
    }

    if (type === 'highlight-bar') {
      const boxW = Math.min(width - 56, Math.max(220, width * 0.72));
      const boxH = fSize * 2.2 + 10;
      let hx = (width - boxW) / 2;
      let hy = height - boxH - 32;
      if (placement === 'top-left') { hx = 28; hy = height - boxH - 32; }
      else if (placement === 'top-right') { hx = width - boxW - 28; hy = height - boxH - 32; }
      else if (placement === 'center') { hx = (width - boxW) / 2; hy = (height - boxH) / 2; }
      else if (placement === 'bottom-left') { hx = 28; hy = 32; }
      else if (placement === 'bottom-right') { hx = width - boxW - 28; hy = 32; }
      else if (placement === 'custom') {
        hx = Math.max(10, Math.min(width - boxW - 10, ((opts.xPercent ?? 50) / 100) * width - boxW / 2));
        hy = Math.max(10, Math.min(height - boxH - 10, height - ((opts.yPercent ?? 20) / 100) * height - boxH / 2));
      }

      const barPt = mapVisualPt(geo, hx, hy);
      const txtPt = mapVisualPt(geo, hx + 10, hy + boxH / 2 - fSize * 0.35);

      page.drawRectangle({
        x: barPt.x,
        y: barPt.y,
        width: boxW,
        height: boxH,
        color: rgb(fr, fg, fb),
        opacity: Math.min(0.65, opacity),
        borderColor: rgb(ar, ag, ab),
        borderWidth: 1,
        ...rotOpt,
      });
      await drawUnicodeSafeText(pdfDoc, page, bodyStr.slice(0, 90), bold, {
        x: txtPt.x,
        y: txtPt.y,
        size: fSize,
        colorHex: '#0f172a',
        bold: true,
        rotateDeg: geo.rot,
      });
      continue;
    }

    // Default: Multi-line wrapped Sticky Note Card
    const boxW = Math.min(240, width - 48);
    const maxChars = Math.max(20, Math.floor((boxW - 20) / (fSize * 0.52)));
    const words = bodyStr.split(/\s+/);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length > maxChars) {
        if (cur) lines.push(cur);
        cur = w;
      } else {
        cur = (cur + ' ' + w).trim();
      }
      if (lines.length >= 5) break;
    }
    if (cur && lines.length < 5) lines.push(cur);
    if (lines.length === 0) lines.push('Note');

    const lineH = fSize + 3.5;
    const boxH = 26 + lines.length * lineH + 10;

    let nx = width - boxW - 28;
    let ny = height - boxH - 28;
    if (placement === 'top-left') { nx = 28; ny = height - boxH - 28; }
    else if (placement === 'top-center') { nx = (width - boxW) / 2; ny = height - boxH - 28; }
    else if (placement === 'center') { nx = (width - boxW) / 2; ny = (height - boxH) / 2; }
    else if (placement === 'bottom-left') { nx = 28; ny = 28; }
    else if (placement === 'bottom-right') { nx = width - boxW - 28; ny = 28; }
    else if (placement === 'custom') {
      nx = Math.max(10, Math.min(width - boxW - 10, ((opts.xPercent ?? 75) / 100) * width - boxW / 2));
      ny = Math.max(10, Math.min(height - boxH - 10, height - ((opts.yPercent ?? 15) / 100) * height - boxH / 2));
    }

    const notePt = mapVisualPt(geo, nx, ny);
    const stripPt = mapVisualPt(geo, nx, ny + boxH - 18);
    const titlePt = mapVisualPt(geo, nx + 9, ny + boxH - 13);

    page.drawRectangle({
      x: notePt.x,
      y: notePt.y,
      width: boxW,
      height: boxH,
      color: rgb(fr, fg, fb),
      opacity,
      borderColor: rgb(ar, ag, ab),
      borderWidth: 1.4,
      ...rotOpt,
    });

    page.drawRectangle({
      x: stripPt.x,
      y: stripPt.y,
      width: boxW,
      height: 18,
      color: rgb(ar, ag, ab),
      opacity: 0.22,
      ...rotOpt,
    });
    await drawUnicodeSafeText(pdfDoc, page, titleStr.slice(0, 32), bold, {
      x: titlePt.x,
      y: titlePt.y,
      size: Math.max(8, fSize - 1),
      colorHex: accentHex,
      bold: true,
      rotateDeg: geo.rot,
    });

    for (let li = 0; li < lines.length; li++) {
      const linePt = mapVisualPt(geo, nx + 9, ny + boxH - 30 - li * lineH);
      await drawUnicodeSafeText(pdfDoc, page, lines[li], font, {
        x: linePt.x,
        y: linePt.y,
        size: fSize,
        colorHex: '#0f172a',
        rotateDeg: geo.rot,
      });
    }
  }

  return await pdfDoc.save();
}

// Helper: Rasterize PDF bytes cleanly via Canvas (used by Full Flatten & Permanent Burn-In Redaction)
async function flattenPdfBytesViaCanvas(
  pdfBytes: ArrayBuffer | Uint8Array,
  options: { dpi?: number; stripMetadata?: boolean; pageRange?: string }
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const pdfjsLib = await getPdfJs();
  const srcBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const targetSet =
    options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(options.pageRange, totalPages))
      : null;

  const loadingTask = pdfjsLib.getDocument({
    data: srcBytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
    ...getPdfJsFontOptions(),
  });
  const jsDoc = await loadingTask.promise;
  const desiredScale = Math.max(1.2, Math.min(3.2, (options.dpi || 180) / 72));
  const outDoc = await PDFDocument.create();

  try {
    for (let i = 1; i <= totalPages; i++) {
      if (targetSet && !targetSet.has(i)) {
        const [copied] = await outDoc.copyPages(srcDoc, [i - 1]);
        outDoc.addPage(copied);
        if (i % 25 === 0) await yieldToMain();
        continue;
      }

      const jsPage = await jsDoc.getPage(i);
      let canvas: HTMLCanvasElement | null = null;
      try {
        const unscaledVp = jsPage.getViewport({ scale: 1 });
        const safeScale = clampCanvasScale(unscaledVp.width, unscaledVp.height, desiredScale, 3600, 10_500_000);
        const renderVp = jsPage.getViewport({ scale: safeScale });
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await jsPage.render({ canvasContext: ctx, viewport: renderVp }).promise;

        const jpgBlob = await canvasToBlobAsync(canvas!, 'image/jpeg', 0.92);
        releaseCanvas(canvas);
        canvas = null;
        const jpgImg = await outDoc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
        const outPage = outDoc.addPage([unscaledVp.width, unscaledVp.height]);
        outPage.drawImage(jpgImg, {
          x: 0,
          y: 0,
          width: unscaledVp.width,
          height: unscaledVp.height,
        });
      } finally {
        releaseCanvas(canvas);
        cleanupPdfJsPage(jsPage);
      }
      await yieldToMain();
    }
  } finally {
    await destroyPdfJsDoc(jsDoc);
  }

  if (options.stripMetadata) {
    outDoc.setTitle('');
    outDoc.setAuthor('');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setCreator('Smart PDF Studio');
  }

  return await outDoc.save();
}

// Streaming File-backed Canvas Rasterizer (Zero 600 MB ArrayBuffer copy — handles 500–600 MB PDFs & mobile cleanly)
export async function flattenPdfFileViaCanvas(
  file: File,
  options: {
    dpi?: number;
    stripMetadata?: boolean;
    pageRange?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{ blob: Blob; totalPages: number }> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    const pdfjsLib = await getPdfJs();
    const { pdf: jsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
    checkCancelled();
    const totalPages = jsDoc.numPages;
    const targetSet =
      options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
        ? new Set(parseOrderedPagesInput(options.pageRange, totalPages))
        : null;

    const mobile = isLowMemoryMobileDevice();
    const isHeavyFile = file.size > 80 * 1024 * 1024 || totalPages > 80 || (mobile && totalPages > 35);
    const maxSafeDpi = mobile ? 150 : isHeavyFile ? 150 : 300;
    const effectiveDpi = Math.min(options.dpi || 180, maxSafeDpi);
    const desiredScale = Math.max(1.0, Math.min(3.0, effectiveDpi / 72));
    const jpgQuality = isHeavyFile ? 0.84 : 0.92;

    const isFullDocumentBake = !targetSet || targetSet.size >= totalPages;
    const useStreamingBuilder = isFullDocumentBake && (isHeavyFile || mobile || totalPages >= 40);

    if (useStreamingBuilder) {
      const pdfBuilder = new StreamingPdf14ImageBuilder();
      try {
        for (let i = 1; i <= totalPages; i++) {
          checkCancelled();
          const jsPage = await jsDoc.getPage(i);
          let canvas: HTMLCanvasElement | null = null;
          try {
            const unscaledVp = jsPage.getViewport({ scale: 1 });
            const maxSide = mobile ? 1800 : isHeavyFile ? 2400 : 3200;
            const maxPixels = mobile ? 3_200_000 : isHeavyFile ? 5_200_000 : 9_500_000;
            const safeScale = clampCanvasScale(unscaledVp.width, unscaledVp.height, desiredScale, maxSide, maxPixels);
            const renderVp = jsPage.getViewport({ scale: safeScale });
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(renderVp.width));
            canvas.height = Math.max(1, Math.round(renderVp.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await jsPage.render({ canvasContext: ctx, viewport: renderVp }).promise;
            checkCancelled();

            const cw = canvas.width;
            const ch = canvas.height;
            const jpgBlob = await canvasToBlobAsync(canvas!, 'image/jpeg', jpgQuality);
            releaseCanvas(canvas);
            canvas = null;

            const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
            pdfBuilder.addJpegPage(jpgBytes, cw, ch, unscaledVp.width, unscaledVp.height);
          } finally {
            releaseCanvas(canvas);
            cleanupPdfJsPage(jsPage);
          }

          if (i % 3 === 0 || i === totalPages) {
            options.onProgress?.(15 + Math.round((i / totalPages) * 78), `Flattening page ${i} of ${totalPages}...`);
          }
          await yieldToMain();
        }
      } finally {
        await cleanup();
      }

      checkCancelled();
      options.onProgress?.(95, 'Finalizing flattened PDF...');
      const blob = pdfBuilder.finish(options.stripMetadata ? '' : file.name.replace(/\.pdf$/i, ''));
      return { blob, totalPages };
    }

    const { PDFDocument } = await getPdfLib();
    const outDoc = await PDFDocument.create();

    // Only load source pdf-lib if partial pageRange requires copying untouched pages on a modest file
    let srcDoc: PDFDocument | null = null;
    if (targetSet && targetSet.size < totalPages && file.size <= 160 * 1024 * 1024) {
      let ab: ArrayBuffer | null = await file.arrayBuffer();
      checkCancelled();
      srcDoc = await PDFDocument.load(ab, { ignoreEncryption: true });
      ab = null;
    }

    try {
      for (let i = 1; i <= totalPages; i++) {
        checkCancelled();
        if (targetSet && !targetSet.has(i) && srcDoc) {
          const [copied] = await outDoc.copyPages(srcDoc, [i - 1]);
          outDoc.addPage(copied);
          if (i % 25 === 0) await yieldToMain();
          continue;
        }

        const jsPage = await jsDoc.getPage(i);
        let canvas: HTMLCanvasElement | null = null;
        try {
          const unscaledVp = jsPage.getViewport({ scale: 1 });
          const maxSide = mobile ? 1800 : isHeavyFile ? 2400 : 3600;
          const maxPixels = mobile ? 3_200_000 : isHeavyFile ? 5_200_000 : 10_500_000;
          const safeScale = clampCanvasScale(unscaledVp.width, unscaledVp.height, desiredScale, maxSide, maxPixels);
          const renderVp = jsPage.getViewport({ scale: safeScale });
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(renderVp.width));
          canvas.height = Math.max(1, Math.round(renderVp.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await jsPage.render({ canvasContext: ctx, viewport: renderVp }).promise;
          checkCancelled();

          const jpgBlob = await canvasToBlobAsync(canvas!, 'image/jpeg', jpgQuality);
          releaseCanvas(canvas);
          canvas = null;
          const jpgImg = await outDoc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
          const outPage = outDoc.addPage([unscaledVp.width, unscaledVp.height]);
          outPage.drawImage(jpgImg, {
            x: 0,
            y: 0,
            width: unscaledVp.width,
            height: unscaledVp.height,
          });
        } finally {
          releaseCanvas(canvas);
          cleanupPdfJsPage(jsPage);
        }

        if (i % 5 === 0 || i === totalPages) {
          options.onProgress?.(15 + Math.round((i / totalPages) * 75), `Flattening page ${i} of ${totalPages}...`);
        }
        await yieldToMain();
      }
    } finally {
      await cleanup();
    }

    checkCancelled();
    if (options.stripMetadata) {
      outDoc.setTitle('');
      outDoc.setAuthor('');
      outDoc.setSubject('');
      outDoc.setKeywords([]);
      outDoc.setCreator('Smart PDF Studio');
    }

    options.onProgress?.(94, 'Saving flattened PDF...');
    const bytes = await outDoc.save({ useObjectStreams: !isHeavyFile });
    return { blob: new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }), totalPages };
  } finally {
    unregisterCancel();
  }
}

// 29b. Advanced Flatten PDF (Forms Only, Forms + Annotations Strip, or Full Static Non-Editable Bake)
export async function flattenPdfAdvanced(
  file: File,
  options: {
    mode: 'forms' | 'forms-and-annots' | 'full-raster';
    dpi?: number;
    stripMetadata?: boolean;
    pageRange?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{ bytes: Uint8Array; blob?: Blob; flattenedFormsCount: number; strippedAnnotsCount: number; totalPages: number }> {
  // Fast zero-duplicate-RAM path for full-raster mode (streams directly via PDF.js RangeTransport!)
  if (options.mode === 'full-raster') {
    const baked = await flattenPdfFileViaCanvas(file, {
      dpi: options.dpi || 200,
      stripMetadata: options.stripMetadata,
      pageRange: options.pageRange,
      onProgress: options.onProgress,
    });
    return {
      bytes: new Uint8Array(0),
      blob: baked.blob,
      flattenedFormsCount: 0,
      strippedAnnotsCount: 0,
      totalPages: baked.totalPages,
    };
  }

  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    const { PDFDocument, PDFName } = await getPdfLib();
    options.onProgress?.(15, 'Loading PDF document...');
    let rawBytes: ArrayBuffer | null = await file.arrayBuffer();
    checkCancelled();
    const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
    rawBytes = null;
    checkCancelled();
    const pages = pdfDoc.getPages();
    let flattenedFormsCount = 0;
    let strippedAnnotsCount = 0;

    try {
      const form = pdfDoc.getForm();
      flattenedFormsCount = form.getFields().length;
      if (flattenedFormsCount > 0) {
        options.onProgress?.(45, `Flattening ${flattenedFormsCount} form fields...`);
        form.flatten();
      }
    } catch {
      // Document may not contain AcroForms
    }
    checkCancelled();

    if (options.mode === 'forms-and-annots') {
      const total = pages.length;
      const targetSet =
        options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
          ? new Set(parseOrderedPagesInput(options.pageRange, total))
          : null;

      for (let idx = 0; idx < pages.length; idx++) {
        if (idx % 50 === 0) {
          checkCancelled();
          await yieldToMain();
        }
        if (targetSet && !targetSet.has(idx + 1)) continue;
        const page = pages[idx];
        const annotsKey = PDFName.of('Annots');
        const existing = page.node.get(annotsKey);
        if (existing) {
          strippedAnnotsCount++;
          page.node.delete(annotsKey);
        }
      }
    }

    if (options.stripMetadata) {
      pdfDoc.setTitle('');
      pdfDoc.setAuthor('');
      pdfDoc.setSubject('');
      pdfDoc.setKeywords([]);
    }

    checkCancelled();
    options.onProgress?.(85, 'Saving flattened PDF...');
    const intermediate = await pdfDoc.save({ useObjectStreams: file.size <= 80 * 1024 * 1024 });

    return {
      bytes: intermediate,
      flattenedFormsCount,
      strippedAnnotsCount,
      totalPages: pages.length,
    };
  } finally {
    unregisterCancel();
  }
}

// Helper: Render a single loaded PDF.js page onto OffscreenCanvas / Canvas (fast & bounded RAM)
async function renderLoadedPdfPageToImage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfDoc: any,
  pageNumber: number,
  format: 'image/jpeg' | 'image/png' | 'image/webp',
  scale: number,
  quality: number,
  transparentBg: boolean,
  includeDataUrl = true
): Promise<{ blob: Blob; dataUrl: string }> {
  const clampedPage = Math.min(Math.max(1, pageNumber), pdfDoc.numPages);
  const page = await pdfDoc.getPage(clampedPage);
  let canvas: HTMLCanvasElement | null = null;
  let offscreen: OffscreenCanvas | null = null;

  try {
    // Gracefully clamp huge poster/architectural pages inside safe browser Canvas limits (~4096px side / 14M px)
    const baseVp = page.getViewport({ scale: 1 });
    const safeScale = clampCanvasScale(baseVp.width, baseVp.height, scale, 4096, 14_000_000);

    const viewport = page.getViewport({ scale: safeScale });
    const targetW = Math.max(1, Math.round(viewport.width));
    const targetH = Math.max(1, Math.round(viewport.height));

    let blob: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        offscreen = new OffscreenCanvas(targetW, targetH);
        const octx = offscreen.getContext('2d');
        if (octx) {
          if (!(transparentBg && format === 'image/png')) {
            octx.fillStyle = '#ffffff';
            octx.fillRect(0, 0, targetW, targetH);
          }
          await page.render({
            canvasContext: octx as unknown as CanvasRenderingContext2D,
            viewport,
            background: transparentBg && format === 'image/png' ? 'rgba(0,0,0,0)' : '#ffffff',
          }).promise;
          blob = await offscreen.convertToBlob({ type: format, quality });
          offscreen.width = 0;
          offscreen.height = 0;
          offscreen = null;
        }
      } catch {
        if (offscreen) {
          offscreen.width = 0;
          offscreen.height = 0;
          offscreen = null;
        }
        blob = null;
      }
    }

    if (!blob) {
      canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available.');

      if (!(transparentBg && format === 'image/png')) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      await page.render({
        canvasContext: ctx,
        viewport,
        background: transparentBg && format === 'image/png' ? 'rgba(0,0,0,0)' : '#ffffff',
      }).promise;

      blob = await canvasToBlobAsync(canvas!, format, quality);
      releaseCanvas(canvas);
      canvas = null;
    }

    const dataUrl = includeDataUrl ? await blobToDataUrl(blob) : '';
    return { blob, dataUrl };
  } finally {
    if (offscreen) {
      offscreen.width = 0;
      offscreen.height = 0;
    }
    releaseCanvas(canvas);
    cleanupPdfJsPage(page);
  }
}

// 30. PDF to JPG/PNG Image Renderer using Mozilla PDF.js & Canvas
export async function convertPdfToImage(
  file: File,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  pageNumber = 1,
  options?: {
    scale?: number;
    quality?: number;
    transparentBg?: boolean;
    skipFallback?: boolean;
  }
): Promise<{ blob: Blob; dataUrl: string }> {
  const pdfjsLib = await getPdfJs();
  const scale = options?.scale || 2.0;
  const quality = options?.quality !== undefined ? options?.quality : 0.95;
  const transparentBg = Boolean(options?.transparentBg);

  let cleanupPdf: (() => Promise<void>) | null = null;
  try {
    const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
    cleanupPdf = opened.cleanup;
    return await renderLoadedPdfPageToImage(opened.pdf, pageNumber, format, scale, quality, transparentBg);
  } catch (err) {
    if (options?.skipFallback) {
      throw err;
    }
    console.warn('PDF.js rendering fallback triggered:', err);
    return renderFallbackPdfPage(file, format, pageNumber);
  } finally {
    if (cleanupPdf) await cleanupPdf();
  }
}

// Fallback visual renderer if PDF.js fails
async function renderFallbackPdfPage(
  file: File,
  format: 'image/jpeg' | 'image/png' | 'image/webp',
  pageNumber: number
): Promise<{ blob: Blob; dataUrl: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 1600;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context not available.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(15, 15, canvas.width - 30, canvas.height - 30);

  const text = await extractTextFromPdf(file);
  const lines = text.split('\n').filter((l) => l.trim().length > 0);

  ctx.fillStyle = '#0284c7';
  ctx.fillRect(40, 50, 400, 16);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 36px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(file.name.replace(/\.[^/.]+$/, ''), 40, 110);

  ctx.fillStyle = '#64748b';
  ctx.font = '18px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Page ${pageNumber} • Converted with Smart PDF Studio`, 40, 145);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, 165);
  ctx.lineTo(canvas.width - 40, 165);
  ctx.stroke();

  ctx.fillStyle = '#334155';
  ctx.font = '22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  let y = 210;

  const startLine = (pageNumber - 1) * 35;
  const displayLines = lines.slice(startLine, startLine + 35);

  for (let i = 0; i < displayLines.length; i++) {
    ctx.fillText(displayLines[i].slice(0, 75), 40, y);
    y += 32;
    if (y > canvas.height - 80) break;
  }

  try {
    const blob = await canvasToBlobAsync(canvas, format, 0.95);
    const dataUrl = canvas.toDataURL(format, 0.95);
    return { blob, dataUrl };
  } finally {
    releaseCanvas(canvas);
  }
}

// 30b. Convert PDF selected or all pages to image array & OPFS Streaming ZIP (Zero 50-Page Cap, Zero RAM Bloat!)
export async function convertPdfToAllImages(
  file: File,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  options?: {
    scale?: number;
    quality?: number;
    pageIndices?: number[];
    transparentBg?: boolean;
    skipZip?: boolean;
    maxPreviewPages?: number;
    directFileHandle?: FileSystemFileHandle;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{
  pages: { pageNumber: number; dataUrl: string; blob: Blob }[];
  zipBlob: Blob;
  totalRenderedPages: number;
  savedDirectlyToDisk?: boolean;
}> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  const { PDFDocument } = await getPdfLib();
  const pdfjsLib = await getPdfJs();
  const scale = options?.scale || 2.0;
  const quality = options?.quality !== undefined ? options?.quality : 0.92;
  const transparentBg = Boolean(options?.transparentBg);
  const ext = format === 'image/png' ? 'png' : format === 'image/webp' ? 'webp' : 'jpg';
  const maxPreviewPages = options?.maxPreviewPages ?? 16;
  const pages: { pageNumber: number; dataUrl: string; blob: Blob }[] = [];
  let totalRenderedPages = 0;

  const zipSink: {
    zip: InstanceType<Awaited<ReturnType<typeof getJSZip>>> | null;
    streamingZip: {
      addFile: (name: string, blob: Blob) => Promise<void>;
      finish: (mime?: string) => Promise<Blob>;
      abort: () => Promise<void>;
      savedToDirectFile?: boolean;
    } | null;
  } = { zip: null, streamingZip: null };

  const ensureZipSink = async (pageCount: number) => {
    if (options?.skipZip || zipSink.zip || zipSink.streamingZip) return;
    if (options?.directFileHandle || pageCount >= 8 || file.size >= 12 * 1024 * 1024) {
      try {
        const { OpfsStreamingZipBuilder } = await import('./heavyEngines/opfsDiskStreamWriter');
        zipSink.streamingZip = new OpfsStreamingZipBuilder({
          expectedBytes: Math.max(file.size, pageCount * 350 * 1024),
          directFileHandle: options?.directFileHandle,
        });
        return;
      } catch {
        zipSink.streamingZip = null;
      }
    }
    const JSZip = await getJSZip();
    zipSink.zip = new JSZip();
  };

  const appendZipEntry = async (entryName: string, blob: Blob) => {
    if (zipSink.streamingZip) {
      await zipSink.streamingZip.addFile(entryName, blob);
    } else if (zipSink.zip) {
      zipSink.zip.file(entryName, blob);
    }
  };

  let cleanupPdf: (() => Promise<void>) | null = null;
  try {
    try {
      checkCancelled();
      const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
      const pdf = opened.pdf;
      cleanupPdf = opened.cleanup;
      const totalPages = pdf.numPages;

      let pagesToProcess: number[];
      if (options?.pageIndices && options.pageIndices.length > 0) {
        pagesToProcess = options.pageIndices.filter((p) => p >= 1 && p <= totalPages);
        if (pagesToProcess.length === 0) pagesToProcess = [1];
      } else {
        // Render ALL pages (no silent 50-page truncation!) — OPFS streaming keeps RAM flat even on 1,000+ pages
        pagesToProcess = Array.from({ length: totalPages }, (_, i) => i + 1);
      }

      const willStreamZip = !options?.skipZip && pagesToProcess.length > 1;
      if (willStreamZip) {
        await ensureZipSink(pagesToProcess.length);
      }

      for (let idx = 0; idx < pagesToProcess.length; idx++) {
        checkCancelled();
        const p = pagesToProcess[idx];
        const needPreviewDataUrl = pages.length < maxPreviewPages;
        const retainEntry = !willStreamZip || needPreviewDataUrl;
        const single = await renderLoadedPdfPageToImage(
          pdf,
          p,
          format,
          scale,
          quality,
          transparentBg,
          needPreviewDataUrl
        );
        checkCancelled();
        if (retainEntry) {
          pages.push({ pageNumber: p, dataUrl: needPreviewDataUrl ? single.dataUrl : '', blob: single.blob });
        }
        if (willStreamZip) {
          await appendZipEntry(`page_${String(p).padStart(String(totalPages).length, '0')}.${ext}`, single.blob);
        }
        totalRenderedPages++;
        options?.onProgress?.(
          Math.min(92, Math.round(((idx + 1) / pagesToProcess.length) * 90)),
          `Rendering page ${idx + 1} of ${pagesToProcess.length}...`
        );
        await yieldToMain();
      }
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        if (zipSink.streamingZip) await zipSink.streamingZip.abort().catch(() => {});
        throw err;
      }
      if (file.size > 120 * 1024 * 1024) {
        if (zipSink.streamingZip) await zipSink.streamingZip.abort().catch(() => {});
        throw new Error(
          err instanceof Error
            ? `Unable to render heavy PDF pages: ${err.message}`
            : 'Unable to render this heavy PDF file into images.'
        );
      }
      console.warn('PDF.js batch rendering fallback triggered:', err);
      if (zipSink.streamingZip) {
        await zipSink.streamingZip.abort().catch(() => {});
        zipSink.streamingZip = null;
      }
      zipSink.zip = null;
      pages.length = 0;
      totalRenderedPages = 0;

      const bytes = await file.arrayBuffer();
      checkCancelled();
      const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const totalPages = pdfDoc.getPageCount();
      const pagesToProcess =
        options?.pageIndices && options.pageIndices.length > 0
          ? options.pageIndices.filter((p) => p >= 1 && p <= totalPages)
          : Array.from({ length: totalPages }, (_, i) => i + 1);

      const willStreamZip = !options?.skipZip && pagesToProcess.length > 1;
      if (willStreamZip) {
        await ensureZipSink(pagesToProcess.length);
      }

      for (let idx = 0; idx < pagesToProcess.length; idx++) {
        checkCancelled();
        const p = pagesToProcess[idx];
        const single = await renderFallbackPdfPage(file, format, p);
        const needPreviewDataUrl = pages.length < maxPreviewPages;
        if (!willStreamZip || needPreviewDataUrl) {
          pages.push({ pageNumber: p, dataUrl: needPreviewDataUrl ? single.dataUrl : '', blob: single.blob });
        }
        if (willStreamZip) {
          await appendZipEntry(`page_${String(p).padStart(String(totalPages).length, '0')}.${ext}`, single.blob);
        }
        totalRenderedPages++;
        options?.onProgress?.(
          Math.min(92, Math.round(((idx + 1) / pagesToProcess.length) * 90)),
          `Rendering fallback page ${idx + 1} of ${pagesToProcess.length}...`
        );
        await yieldToMain();
      }
    } finally {
      if (cleanupPdf) await cleanupPdf();
    }

    checkCancelled();
    let zipBlob: Blob;
    let savedDirectlyToDisk = false;
    if (zipSink.streamingZip) {
      options?.onProgress?.(95, 'Finalizing streamed images ZIP archive...');
      try {
        zipBlob = await zipSink.streamingZip.finish('application/zip');
        savedDirectlyToDisk = Boolean(zipSink.streamingZip.savedToDirectFile);
      } catch {
        await zipSink.streamingZip.abort().catch(() => {});
        const JSZip = await getJSZip();
        const fallbackZip = new JSZip();
        for (const p of pages) {
          fallbackZip.file(`page_${p.pageNumber}.${ext}`, p.blob);
        }
        zipBlob = await fallbackZip.generateAsync({ type: 'blob', compression: 'STORE' });
      }
    } else if (zipSink.zip) {
      options?.onProgress?.(95, 'Packaging rendered images into ZIP...');
      // Images (JPEG/PNG/WEBP) are already compressed; STORE avoids DEFLATE RAM spikes on heavy PDFs!
      zipBlob = await zipSink.zip.generateAsync({
        type: 'blob',
        compression: 'STORE',
      });
    } else {
      zipBlob = pages[0]?.blob || new Blob([], { type: format });
    }
    return {
      pages,
      zipBlob,
      totalRenderedPages: Math.max(totalRenderedPages, pages.length),
      savedDirectlyToDisk,
    };
  } finally {
    unregisterCancel();
  }
}

// 30c. Convert PDF to clean Responsive HTML Document (.html)
export async function convertPdfToHtmlDocument(
  file: File,
  options?: {
    includePageImages?: boolean;
    pageRange?: string;
    language?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  options?.onProgress?.(8, 'Reading PDF text & table structure for HTML...');
  const rawPages = await getPdfPagesContent(file, options?.pageRange, (done, total) => {
    options?.onProgress?.(8 + Math.round((done / Math.max(1, total)) * 26), `Analyzing page ${done}/${total}...`);
  });
  checkCancelled();
  const { pages } = await enrichScannedPagesWithOcr(file, rawPages, {
    language: options?.language || 'eng',
    layoutMode: 'auto',
    onProgress: (pct, msg) => {
      options?.onProgress?.(34 + Math.round((pct / 100) * 24), msg);
    },
  });
  checkCancelled();
  const title = file.name.replace(/\.[^/.]+$/, '');
  const includeImages = options?.includePageImages ?? true;

  const thumbMap = new Map<number, string>();
  if (includeImages || pages.some((p) => !p.text.trim())) {
    try {
      // Cap embedded base64 page figures cleanly on huge PDFs so HTML stays fast to open in browsers
      const maxHtmlImagePages = isLowMemoryMobileDevice() ? 30 : 80;
      const rendered = await convertPdfToAllImages(file, 'image/jpeg', {
        scale: pages.length > 30 ? 1.05 : 1.35,
        quality: pages.length > 30 ? 0.76 : 0.86,
        pageIndices: pages.slice(0, maxHtmlImagePages).map((p) => p.pageNumber),
        skipZip: true,
        onProgress: (pct, msg) => {
          options?.onProgress?.(58 + Math.round((pct / 100) * 32), msg);
        },
      });
      checkCancelled();
      rendered.pages.forEach((rp) => thumbMap.set(rp.pageNumber, rp.dataUrl));
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      // optional thumbnails
    }
  }
  checkCancelled();
  options?.onProgress?.(94, 'Assembling responsive Web HTML document...');

  const sectionsHtml = pages
    .map((p) => {
      const rows = groupConsecutiveProseRows(p.rows || [], p.width);
      let contentHtml = '';
      let ri = 0;
      while (ri < rows.length) {
        if (rows[ri].cells.length >= 2) {
          const tableRun: ExtractedPdfRow[] = [];
          while (ri < rows.length && rows[ri].cells.length >= 2) {
            tableRun.push(rows[ri]);
            ri++;
          }
          const aligned = buildAlignedPageTable(tableRun);
          if (aligned) {
            contentHtml += `<div class="table-wrap"><table><thead><tr>${aligned[0]
              .map((h) => `<th>${escapeXmlChars(h)}</th>`)
              .join('')}</tr></thead><tbody>${aligned
              .slice(1)
              .map((r) => `<tr>${r.map((c) => `<td>${escapeXmlChars(c)}</td>`).join('')}</tr>`)
              .join('')}</tbody></table></div>`;
            continue;
          }
          tableRun.forEach((r) => {
            contentHtml += `<p>${escapeXmlChars(r.text)}</p>`;
          });
        } else {
          const r = rows[ri];
          if (r.isHeading) contentHtml += `<h2>${escapeXmlChars(r.text)}</h2>`;
          else if (r.isList) contentHtml += `<p class="list-item">${escapeXmlChars(r.text)}</p>`;
          else contentHtml += `<p>${escapeXmlChars(r.text)}</p>`;
          ri++;
        }
      }

      const imgUrl = thumbMap.get(p.pageNumber);
      const imgBlock = imgUrl
        ? `<figure><img src="${imgUrl}" alt="Page ${p.pageNumber}" /><figcaption>Page ${p.pageNumber} Visual Reference</figcaption></figure>`
        : '';

      return `<section class="pdf-page"><div class="page-badge">Page ${p.pageNumber}</div>${
        contentHtml || '<p class="muted">Scanned or graphical PDF page</p>'
      }${imgBlock}</section>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeXmlChars(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #1e293b; margin: 0; padding: 32px 16px; line-height: 1.65; }
    .container { max-width: 920px; margin: 0 auto; }
    h1 { color: #072a66; font-size: 28px; margin-bottom: 24px; border-bottom: 3px solid #0284c7; padding-bottom: 10px; }
    .pdf-page { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px; margin-bottom: 24px; box-shadow: 0 4px 16px rgba(15,23,42,0.05); }
    .page-badge { display: inline-block; font-size: 12px; font-weight: 700; color: #0369a1; background: #e0f2fe; padding: 3px 10px; border-radius: 999px; margin-bottom: 14px; }
    h2 { color: #072a66; font-size: 18px; margin: 18px 0 8px; }
    p { margin: 0 0 11px; }
    p.list-item { padding-left: 18px; }
    p.muted { color: #64748b; font-style: italic; }
    .table-wrap { overflow-x: auto; margin: 14px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #072a66; color: #ffffff; font-weight: 600; }
    tr:nth-child(even) td { background: #f8fafc; }
    figure { margin: 18px 0 0; padding-top: 14px; border-top: 1px dashed #cbd5e1; text-align: center; }
    figure img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid #e2e8f0; }
    figcaption { font-size: 12px; color: #64748b; margin-top: 6px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>${escapeXmlChars(title)}</h1>
    ${sectionsHtml}
  </div>
</body>
</html>`;

  return new Blob([html], { type: 'text/html;charset=utf-8' });
  } finally {
    unregisterCancel();
  }
}

// 30d. Convert PDF to ISO PDF/A Archival Conformance (Real XMP PDF/A Metadata Stream + Optional Form Flattening)
export async function convertPdfToPdfA(
  file: File,
  meta: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string[];
    conformance?: 'PDF/A-1b' | 'PDF/A-2b';
    flattenForms?: boolean;
  }
): Promise<Uint8Array> {
  const { PDFDocument, PDFName } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });

  const conformance = meta.conformance || 'PDF/A-1b';
  const partNum = conformance === 'PDF/A-2b' ? '2' : '1';
  const title = meta.title || pdfDoc.getTitle() || file.name.replace(/\.[^/.]+$/, '');
  const author = meta.author || pdfDoc.getAuthor() || 'Smart PDF Studio';
  const subject = meta.subject || pdfDoc.getSubject() || 'Archival PDF/A Document';
  const keywords = meta.keywords || ['pdf/a', 'archive'];
  const nowIso = new Date().toISOString();

  pdfDoc.setTitle(title);
  pdfDoc.setAuthor(author);
  pdfDoc.setSubject(subject);
  pdfDoc.setKeywords(keywords);
  pdfDoc.setCreator('Smart PDF Studio');
  pdfDoc.setProducer(`Smart PDF Studio (${conformance} Archival Converter)`);
  pdfDoc.setModificationDate(new Date());

  if (meta.flattenForms) {
    try {
      const form = pdfDoc.getForm();
      form.flatten();
    } catch {
      // no interactive form fields present
    }
  }

  // Embed real ISO-19005 XMP PDF/A Metadata Stream in PDF Catalog
  const xmpXml = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdfaid:part>${partNum}</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmlChars(title)}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${escapeXmlChars(author)}</rdf:li></rdf:Seq></dc:creator>
      <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmlChars(subject)}</rdf:li></rdf:Alt></dc:description>
      <pdf:Keywords>${escapeXmlChars(keywords.join(', '))}</pdf:Keywords>
      <pdf:Producer>Smart PDF Studio (${conformance})</pdf:Producer>
      <xmp:CreatorTool>Smart PDF Studio</xmp:CreatorTool>
      <xmp:ModifyDate>${nowIso}</xmp:ModifyDate>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

  try {
    const metadataStream = pdfDoc.context.stream(xmpXml, {
      Type: 'Metadata',
      Subtype: 'XML',
    });
    const metadataRef = pdfDoc.context.register(metadataStream);
    pdfDoc.catalog.set(PDFName.of('Metadata'), metadataRef);
    const markInfoDict = pdfDoc.context.obj({ Marked: true });
    pdfDoc.catalog.set(PDFName.of('MarkInfo'), markInfoDict);
  } catch {
    // non-fatal metadata attachment fallback
  }

  return await pdfDoc.save();
}

// 31. PDF Comparison (Line Diff, Page-by-Page Breakdown & Metadata Inspection)
export interface PdfComparisonResult {
  matchPercentage: number;
  infoA: { name: string; size: string; pageCount: number; words: number; lines: number };
  infoB: { name: string; size: string; pageCount: number; words: number; lines: number };
  differences: string[];
  addedLines: string[];
  removedLines: string[];
  pageComparisons: Array<{
    page: number;
    wordsA: number;
    wordsB: number;
    similarity: number;
    status: 'Identical' | 'Modified' | 'Added' | 'Removed';
  }>;
  thumbA?: string;
  thumbB?: string;
}

function computeLineSimilarity(linesA: string[], linesB: string[]): number {
  if (linesA.length === 0 && linesB.length === 0) return 100;
  if (linesA.length === 0 || linesB.length === 0) return 0;
  const maxLen = Math.max(linesA.length, linesB.length);
  const bagB = new Map<string, number>();
  linesB.forEach((l) => bagB.set(l, (bagB.get(l) || 0) + 1));

  let matched = 0;
  linesA.forEach((l) => {
    const cnt = bagB.get(l) || 0;
    if (cnt > 0) {
      matched++;
      bagB.set(l, cnt - 1);
    }
  });
  return Math.round((matched / maxLen) * 100);
}

export async function comparePdfDocuments(
  fileA: File,
  fileB: File,
  options?: {
    caseSensitive?: boolean;
    ignoreWhitespace?: boolean;
    includeMetadata?: boolean;
    renderVisualThumbs?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<PdfComparisonResult> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const pdfjsLib = await getPdfJs();

    // Stream each PDF sequentially via 64 KB FileSliceRangeTransport (zero ArrayBuffer copies — safe up to 600+ MB per file!)
    const inspectPdfStreaming = async (
      file: File,
      label: string,
      progStart: number,
      progSpan: number
    ): Promise<{
      pageCount: number;
      pagesText: string[];
      firstSize?: { width: number; height: number };
      title: string;
      thumb?: string;
    }> => {
      checkCancelled();
      const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
      try {
        const pageCount = pdf.numPages;
        let title = '';
        if (options?.includeMetadata !== false) {
          try {
            const meta = await pdf.getMetadata();
            const infoObj = meta?.info as Record<string, unknown> | undefined;
            if (infoObj && typeof infoObj.Title === 'string') title = infoObj.Title;
          } catch {
            // optional metadata
          }
        }

        let firstSize: { width: number; height: number } | undefined;
        let thumb: string | undefined;
        const pagesText: string[] = [];

        for (let i = 1; i <= pageCount; i++) {
          checkCancelled();
          const page = await pdf.getPage(i);
          try {
            if (i === 1) {
              const vp1 = page.getViewport({ scale: 1 });
              firstSize = { width: vp1.width, height: vp1.height };
              if (options?.renderVisualThumbs !== false && typeof document !== 'undefined') {
                try {
                  const rendered = await renderLoadedPdfPageToImage(pdf, 1, 'image/jpeg', 0.7, 0.76, false);
                  thumb = rendered.dataUrl;
                } catch {
                  // optional thumbnail
                }
              }
            }
            const tc = await page.getTextContent();
            const lines = new Map<number, Array<{ x: number; str: string }>>();
            (tc.items as Array<{ str?: string; transform?: number[] }>).forEach((it) => {
              const s = it.str || '';
              if (!s.trim()) return;
              const yKey = Math.round((it.transform?.[5] ?? 0) / 4) * 4;
              const x = it.transform?.[4] ?? 0;
              const arr = lines.get(yKey) || [];
              arr.push({ x, str: s });
              lines.set(yKey, arr);
            });
            const sorted = Array.from(lines.entries())
              .sort((a, b) => b[0] - a[0])
              .map(([, segs]) => segs.sort((a, b) => a.x - b.x).map((s) => s.str).join(' ').trim())
              .filter(Boolean);
            pagesText.push(sorted.join('\n'));
          } finally {
            cleanupPdfJsPage(page);
          }
          if (i % 10 === 0 || i === pageCount) {
            options?.onProgress?.(
              progStart + Math.round((i / Math.max(1, pageCount)) * progSpan),
              `Scanning ${label}: page ${i} of ${pageCount}...`
            );
            await yieldToMain();
          }
        }

        return { pageCount, pagesText, firstSize, title, thumb };
      } finally {
        await cleanup();
      }
    };

    options?.onProgress?.(8, 'Opening Document A via disk stream...');
    const resA = await inspectPdfStreaming(fileA, 'Document A', 10, 40);
    checkCancelled();
    options?.onProgress?.(52, 'Opening Document B via disk stream...');
    const resB = await inspectPdfStreaming(fileB, 'Document B', 52, 40);
    checkCancelled();
    options?.onProgress?.(94, 'Computing line-by-line differences...');

    const pagesA = resA.pagesText;
    const pagesB = resB.pagesText;

  const normalize = (txt: string) => {
    let v = options?.ignoreWhitespace !== false ? txt.replace(/[ \t]+/g, ' ').trim() : txt;
    if (!options?.caseSensitive) v = v.toLowerCase();
    return v;
  };

  const allLinesA = pagesA.flatMap((p) => p.split('\n').map((l) => l.trim()).filter(Boolean));
  const allLinesB = pagesB.flatMap((p) => p.split('\n').map((l) => l.trim()).filter(Boolean));

  const normLinesA = allLinesA.map(normalize);
  const normLinesB = allLinesB.map(normalize);

  const setNormA = new Set(normLinesA);
  const setNormB = new Set(normLinesB);

  const removedLines = allLinesA.filter((l) => !setNormB.has(normalize(l))).slice(0, 30);
  const addedLines = allLinesB.filter((l) => !setNormA.has(normalize(l))).slice(0, 30);

  const wordsA = pagesA.join(' ').split(/\s+/).filter(Boolean);
  const wordsB = pagesB.join(' ').split(/\s+/).filter(Boolean);

  const maxPages = Math.max(pagesA.length, pagesB.length);
  const pageComparisons: PdfComparisonResult['pageComparisons'] = [];
  for (let i = 0; i < maxPages; i++) {
    const pA = pagesA[i];
    const pB = pagesB[i];
    const wA = pA ? pA.split(/\s+/).filter(Boolean).length : 0;
    const wB = pB ? pB.split(/\s+/).filter(Boolean).length : 0;
    if (pA === undefined) {
      pageComparisons.push({ page: i + 1, wordsA: 0, wordsB: wB, similarity: 0, status: 'Added' });
    } else if (pB === undefined) {
      pageComparisons.push({ page: i + 1, wordsA: wA, wordsB: 0, similarity: 0, status: 'Removed' });
    } else {
      const lA = pA.split('\n').map(normalize).filter(Boolean);
      const lB = pB.split('\n').map(normalize).filter(Boolean);
      const sim = computeLineSimilarity(lA, lB);
      pageComparisons.push({
        page: i + 1,
        wordsA: wA,
        wordsB: wB,
        similarity: sim,
        status: sim === 100 && wA === wB ? 'Identical' : 'Modified',
      });
    }
  }

  const matchPercentage = computeLineSimilarity(normLinesA, normLinesB);

  const diffs: string[] = [];
  if (resA.pageCount !== resB.pageCount) {
    diffs.push(`Page count differs: "${fileA.name}" has ${resA.pageCount} pages vs "${fileB.name}" has ${resB.pageCount} pages.`);
  } else {
    diffs.push(`Both documents have ${resA.pageCount} page(s).`);
  }

  if (Math.abs(fileA.size - fileB.size) > 512) {
    diffs.push(`File size difference: ${formatBytes(Math.abs(fileA.size - fileB.size))} (${formatBytes(fileA.size)} vs ${formatBytes(fileB.size)}).`);
  }

  if (options?.includeMetadata !== false) {
    const szA = resA.firstSize;
    const szB = resB.firstSize;
    if (szA && szB && (Math.round(szA.width) !== Math.round(szB.width) || Math.round(szA.height) !== Math.round(szB.height))) {
      diffs.push(`Page dimensions differ: ${Math.round(szA.width)}×${Math.round(szA.height)}pt vs ${Math.round(szB.width)}×${Math.round(szB.height)}pt.`);
    }
    if ((resA.title || '') !== (resB.title || '')) {
      diffs.push(`Document Title changed: "${resA.title || 'None'}" → "${resB.title || 'None'}".`);
    }
  }

  diffs.push(`Lines added in Doc B: ${addedLines.length} | Lines removed from Doc A: ${removedLines.length}.`);
  if (matchPercentage >= 95 && addedLines.length === 0 && removedLines.length === 0) {
    diffs.push('Text contents are identical across both PDFs.');
  } else if (matchPercentage >= 70) {
    diffs.push(`High structural similarity (${matchPercentage}% line match).`);
  } else {
    diffs.push(`Significant textual divergence detected (${matchPercentage}% line match).`);
  }

  return {
    matchPercentage,
    infoA: {
      name: fileA.name,
      size: formatBytes(fileA.size),
      pageCount: resA.pageCount,
      words: wordsA.length,
      lines: allLinesA.length,
    },
    infoB: {
      name: fileB.name,
      size: formatBytes(fileB.size),
      pageCount: resB.pageCount,
      words: wordsB.length,
      lines: allLinesB.length,
    },
    differences: diffs,
    addedLines,
    removedLines,
    pageComparisons,
    thumbA: resA.thumb,
    thumbB: resB.thumb,
  };
  } finally {
    unregisterCancel();
  }
}

// Shared helpers for Convert-to-PDF document parsers (Windows-1252, Snappy IWA, HWP Deflate, Path Resolve)
const CP1252_HIGH_MAP: Record<number, string> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
  0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘',
  0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
  0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};

function decodeWindows1252Byte(code: number): string {
  if (code >= 0x80 && code <= 0x9f) {
    return CP1252_HIGH_MAP[code] ?? ' ';
  }
  return String.fromCharCode(code);
}

function resolveZipRelativePath(baseDir: string, href: string): string {
  let decoded = href;
  try {
    decoded = decodeURIComponent(href);
  } catch {
    decoded = href;
  }
  const cleanHref = decoded.split('#')[0].split('?')[0].replace(/^\/+/, '');
  const combined = baseDir ? `${baseDir}${cleanHref}` : cleanHref;
  const parts = combined.split('/');
  const out: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/** Pure-TS Snappy raw block decompressor for modern Apple iWork (.pages) .iwa streams */
function decompressSnappyBlock(src: Uint8Array, maxOutBytes = 6 * 1024 * 1024): Uint8Array | null {
  let pos = 0;
  let shift = 0;
  let uncompressedLen = 0;
  while (pos < src.length && shift < 35) {
    const b = src[pos++];
    uncompressedLen |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  if (uncompressedLen <= 0 || uncompressedLen > maxOutBytes) return null;
  const out = new Uint8Array(uncompressedLen);
  let outPos = 0;

  while (pos < src.length && outPos < uncompressedLen) {
    const tag = src[pos++];
    const type = tag & 0x03;
    if (type === 0) {
      let len = (tag >>> 2) + 1;
      if (len > 60) {
        const extraBytes = len - 60;
        if (pos + extraBytes > src.length) return null;
        len = 0;
        for (let k = 0; k < extraBytes; k++) len |= src[pos++] << (8 * k);
        len += 1;
      }
      if (pos + len > src.length || outPos + len > uncompressedLen) return null;
      out.set(src.subarray(pos, pos + len), outPos);
      pos += len;
      outPos += len;
    } else {
      let len = 0;
      let offset = 0;
      if (type === 1) {
        if (pos >= src.length) return null;
        len = ((tag >>> 2) & 0x07) + 4;
        offset = ((tag & 0xe0) << 3) | src[pos++];
      } else if (type === 2) {
        if (pos + 2 > src.length) return null;
        len = (tag >>> 2) + 1;
        offset = src[pos] | (src[pos + 1] << 8);
        pos += 2;
      } else {
        if (pos + 4 > src.length) return null;
        len = (tag >>> 2) + 1;
        offset = (src[pos] | (src[pos + 1] << 8) | (src[pos + 2] << 16) | (src[pos + 3] << 24)) >>> 0;
        pos += 4;
      }
      if (offset === 0 || offset > outPos || outPos + len > uncompressedLen) return null;
      for (let k = 0; k < len; k++) {
        out[outPos] = out[outPos - offset];
        outPos++;
      }
    }
  }
  return outPos > 0 ? out.subarray(0, outPos) : null;
}

/** Extracts Snappy-compressed chunks from Apple iWork .iwa files (4-byte framed header: type 0x00 + 24-bit LE length) */
function extractReadableTextFromIwaBytes(iwaBytes: Uint8Array): string[] {
  const results: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const collectUtf8Phrases = (buf: Uint8Array) => {
    const str = decoder.decode(buf);
    const matches = str.match(/[\p{L}\p{N}][\p{L}\p{N} ,.;:!?'"()\-–—/₹€$%]{6,500}/gu) || [];
    for (const m of matches) {
      const cleaned = m.replace(/\s+/g, ' ').trim();
      if (
        cleaned.length >= 8 &&
        !/^(TSWP|TSP|KN|TN|TP|SFU|Helvetica|Arial|Times|Calibri|iWork|Apple|Document|Metadata|Archive|Stylesheet)/i.test(cleaned) &&
        !/^[A-Za-z0-9_.-]+\.(iwa|jpg|png|pdf|xml)$/i.test(cleaned)
      ) {
        results.push(cleaned);
      }
    }
  };

  let pos = 0;
  let decompressedAny = false;
  while (pos + 4 <= iwaBytes.length && results.length < 1500) {
    const chunkType = iwaBytes[pos];
    const chunkLen = iwaBytes[pos + 1] | (iwaBytes[pos + 2] << 8) | (iwaBytes[pos + 3] << 16);
    if (chunkType !== 0 || chunkLen <= 0 || pos + 4 + chunkLen > iwaBytes.length) break;
    const chunk = iwaBytes.subarray(pos + 4, pos + 4 + chunkLen);
    const plain = decompressSnappyBlock(chunk);
    if (plain && plain.byteLength > 0) {
      decompressedAny = true;
      collectUtf8Phrases(plain);
    }
    pos += 4 + chunkLen;
  }

  if (!decompressedAny) {
    extractReadableStringsFromBinary(iwaBytes).forEach((s) => results.push(s));
  }
  return Array.from(new Set(results)).slice(0, 1200);
}

/** Best-effort deflate-raw / zlib decompression for legacy HWP 5.0 OLE2 compressed BodyText sections */
async function tryDecompressStreamBytes(bytes: Uint8Array, format: 'deflate-raw' | 'deflate'): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    const writePromise = writer.write(bytes as unknown as BufferSource).then(() => writer.close()).catch(() => {});
    const chunks: Uint8Array[] = [];
    let total = 0;
    const MAX_OUT = 6 * 1024 * 1024;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
        if (total > MAX_OUT) break;
      }
    }
    await writePromise;
    if (total === 0) return null;
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

export interface RichDocConvertOptions {
  fontSize?: number;
  margin?: 'compact' | 'normal' | 'wide';
  paperSize?: 'a4' | 'letter' | 'legal' | 'a3';
  orientation?: 'portrait' | 'landscape';
  showPageNumbers?: boolean;
  onProgress?: (pct: number, msg: string) => void;
}

// 32. OpenOffice ODT to PDF (Namespace-safe headings, lists, tables, embedded Pictures + live progress & cancellation)
export async function odtToPdfDocument(
  file: File,
  options?: RichDocConvertOptions
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    options?.onProgress?.(10, 'Opening OpenDocument Text (.odt) archive...');
    const JSZip = await getJSZip();
    const blocks: RichDocBlock[] = [];
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      checkCancelled();
      const contentXml = zip.file('content.xml');
      if (contentXml) {
        options?.onProgress?.(25, 'Parsing ODT headings, tables & embedded images...');
        const xmlStr = await contentXml.async('text');
        const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
        const officeText = Array.from(xmlDoc.getElementsByTagName('*')).find((el) => el.localName === 'text') || xmlDoc.documentElement;

        const appendEmbeddedImages = async (el: Element) => {
          const imgEls = Array.from(el.getElementsByTagName('*')).filter((n) => n.localName === 'image');
          for (const im of imgEls) {
            const href = (im.getAttribute('xlink:href') || im.getAttribute('href') || '').replace(/^\.\//, '');
            if (href && zip.files[href]) {
              try {
                const norm = await normalizeImageBytesForPdf(await zip.files[href].async('uint8array'));
                blocks.push({ type: 'image', dataUrl: norm.dataUrl });
              } catch {
                // skip unsupported image
              }
            }
          }
        };

        let walked = 0;
        const walkOdt = async (node: Element) => {
          for (const child of Array.from(node.children)) {
            walked++;
            if (walked % 50 === 0) {
              checkCancelled();
              await yieldToMain();
            }
            if (child.localName === 'h') {
              const level = parseInt(child.getAttribute('text:outline-level') || '1', 10);
              const txt = (child.textContent || '').replace(/\s+/g, ' ').trim();
              if (txt) blocks.push({ type: level <= 1 ? 'h1' : level === 2 ? 'h2' : 'h3', text: txt });
            } else if (child.localName === 'p') {
              await appendEmbeddedImages(child);
              const txt = (child.textContent || '').replace(/\s+/g, ' ').trim();
              if (txt) blocks.push({ type: 'p', text: txt });
            } else if (child.localName === 'list') {
              const items = Array.from(child.getElementsByTagName('*')).filter((el) => el.localName === 'list-item');
              items.forEach((li) => {
                const txt = (li.textContent || '').replace(/\s+/g, ' ').trim();
                if (txt) blocks.push({ type: 'list', text: txt });
              });
            } else if (child.localName === 'table') {
              const rows: string[][] = [];
              const tableRows = Array.from(child.children).filter((r) => r.localName === 'table-row');
              for (const tr of tableRows) {
                const cellEls = Array.from(tr.children).filter((c) => c.localName === 'table-cell');
                const cells: string[] = [];
                for (const c of cellEls) {
                  await appendEmbeddedImages(c);
                  cells.push((c.textContent || '').replace(/\s+/g, ' ').trim());
                }
                if (cells.some(Boolean)) rows.push(cells);
              }
              if (rows.length > 0) blocks.push({ type: 'table', headers: rows[0], rows: rows.slice(1) });
            } else {
              await walkOdt(child);
            }
          }
        };
        await walkOdt(officeText);
      }
    } catch (e) {
      if (isProcessingCancelledError(e)) throw e;
      const raw = await file.text().catch(() => '');
      const cleaned = raw.replace(/<[^>]*>/g, ' ').replace(/[^\x20-\x7E\u00A0-\uFFFF\n]/g, ' ').trim();
      if (cleaned) blocks.push({ type: 'p', text: cleaned });
    }

    checkCancelled();
    options?.onProgress?.(52, `Rendering ${blocks.length} ODT elements to PDF...`);
    return await renderRichDocumentToPdf(blocks, {
      title: file.name.replace(/\.[^/.]+$/, ''),
      fontSize: options?.fontSize || 11,
      margin: options?.margin || 'normal',
      paperSize: options?.paperSize || 'a4',
      orientation: options?.orientation || 'portrait',
      showPageNumbers: options?.showPageNumbers,
      onProgress: options?.onProgress,
      checkCancelled,
    });
  } finally {
    unregisterCancel();
  }
}

// 33. OpenOffice ODP to PDF (Auto-routes .pptx/.ppt cleanly + namespace-safe titles, bullets, tables & Pictures)
export async function odpToPdfDocument(
  file: File,
  options?: { theme?: 'navy' | 'light' | 'emerald' | 'crimson'; onProgress?: (pct: number, msg: string) => void }
): Promise<Blob> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pptx') || lower.endsWith('.ppt')) {
    return powerpointToPdfDocument(file, {
      theme: options?.theme || 'light',
      layoutMode: 'preserve-layout',
      onProgress: options?.onProgress,
    });
  }

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    options?.onProgress?.(10, 'Opening OpenDocument Presentation (.odp)...');
    const JSZip = await getJSZip();
    const slides: ParsedSlideData[] = [];
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      checkCancelled();
      // If user renamed a PPTX to .odp, route to PowerPoint engine cleanly!
      if (zip.file('ppt/presentation.xml') && !zip.file('content.xml')) {
        unregisterCancel();
        return powerpointToPdfDocument(file, {
          theme: options?.theme || 'light',
          layoutMode: 'preserve-layout',
          onProgress: options?.onProgress,
        });
      }
      const contentXml = zip.file('content.xml');
      if (contentXml) {
        const xmlStr = await contentXml.async('text');
        const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
        const drawPages = Array.from(xmlDoc.getElementsByTagName('*')).filter((el) => el.localName === 'page');

        for (let pIdx = 0; pIdx < drawPages.length; pIdx++) {
          checkCancelled();
          options?.onProgress?.(
            Math.min(58, 16 + Math.round(((pIdx + 1) / Math.max(1, drawPages.length)) * 42)),
            `Parsing slide ${pIdx + 1} of ${drawPages.length}...`
          );
          const pageNode = drawPages[pIdx];
          const allInPage = Array.from(pageNode.getElementsByTagName('*'));
          let slideTitle = '';
          const bullets: string[] = [];
          const tables: string[][][] = [];
          const images: string[] = [];

          for (const el of allInPage) {
            if (el.localName === 'image') {
              const href = (el.getAttribute('xlink:href') || el.getAttribute('href') || '').replace(/^\.\//, '');
              if (href && zip.files[href]) {
                try {
                  const norm = await normalizeImageBytesForPdf(await zip.files[href].async('uint8array'));
                  images.push(norm.dataUrl);
                } catch {
                  // skip
                }
              }
            } else if (el.localName === 'table') {
              const tblRows: string[][] = [];
              Array.from(el.children)
                .filter((r) => r.localName === 'table-row')
                .forEach((tr) => {
                  const cells = Array.from(tr.children)
                    .filter((c) => c.localName === 'table-cell')
                    .map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
                  if (cells.some(Boolean)) tblRows.push(cells);
                });
              if (tblRows.length > 0) tables.push(tblRows);
            } else if (el.localName === 'h' || el.localName === 'p') {
              if (el.closest && el.closest('table')) continue;
              const val = (el.textContent || '').replace(/\s+/g, ' ').trim();
              if (!val) continue;
              if (!slideTitle) slideTitle = val;
              else bullets.push(val);
            }
          }

          if (slideTitle || bullets.length > 0 || tables.length > 0 || images.length > 0) {
            slides.push({
              title: slideTitle || `Slide ${slides.length + 1}`,
              bullets,
              tables,
              images,
            });
          }
          if ((pIdx + 1) % 6 === 0) await yieldToMain();
        }
      }
    } catch (e) {
      if (isProcessingCancelledError(e)) throw e;
    }

    if (slides.length === 0) {
      slides.push({
        title: file.name.replace(/\.[^/.]+$/, ''),
        bullets: ['OpenDocument Presentation (.odp) contained no extractable text slides.'],
        tables: [],
        images: [],
      });
    }

    checkCancelled();
    options?.onProgress?.(65, `Rendering ${slides.length} presentation slides to PDF...`);
    return await renderSlidesToPdf(slides, file.name.replace(/\.[^/.]+$/, ''), options?.theme || 'light');
  } finally {
    unregisterCancel();
  }
}

// 34. RTF to PDF Converter (Plain-TXT guard + Windows-1252 hex decode + true brace-depth stack parser)
export async function rtfToPdfDocument(
  file: File,
  options?: RichDocConvertOptions
): Promise<Blob> {
  if (file.size >= 25 * 1024 * 1024) {
    const { wordToPdfDiskSlicedEngine } = await import('./heavyEngines/diskSliceOfficeEngines');
    return wordToPdfDiskSlicedEngine(file, options);
  }

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    options?.onProgress?.(12, 'Reading RTF document content...');
    const raw = await file.text();
    checkCancelled();

    // Guard: If user uploaded a plain .txt file (not starting with {\rtf), render directly without eating { } or \!
    if (!raw.trimStart().startsWith('{\\rtf')) {
      options?.onProgress?.(45, 'Formatting plain text file to PDF...');
      return await generateTextPdf(raw, file.name.replace(/\.[^/.]+$/, ''), {
        ...options,
        checkCancelled,
      });
    }

    const skipDestinations = new Set([
      'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
      'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'footnote',
      'latentstyles', 'themedata', 'colorschememapping', 'datastore', 'xmlnstbl', 'fldinst',
      'listtable', 'listoverridetable', 'rsidtbl', 'mmathPr', 'generator',
    ]);

    interface RtfState {
      uc: number;
      skip: boolean;
    }

    const stack: RtfState[] = [];
    let state: RtfState = { uc: 1, skip: false };
    let skipChars = 0;
    let out = '';

    for (let i = 0; i < raw.length; i++) {
      if ((i & 0x1ffff) === 0 && i > 0) {
        checkCancelled();
        options?.onProgress?.(Math.min(48, 15 + Math.round((i / raw.length) * 33)), 'Parsing RTF formatting & Unicode...');
        await yieldToMain();
      }
      const ch = raw[i];
      if (ch === '{') {
        stack.push({ ...state });
      } else if (ch === '}') {
        state = stack.pop() || { uc: 1, skip: false };
        skipChars = 0;
      } else if (ch === '\\') {
        i++;
        if (i >= raw.length) break;
        const next = raw[i];
        if (next === '*' && !state.skip) {
          state.skip = true;
          continue;
        }
        if (next === '\\' || next === '{' || next === '}') {
          if (!state.skip) out += next;
          continue;
        }
        if (next === '~') {
          if (!state.skip) out += ' ';
          continue;
        }
        if (next === '-' || next === '_') {
          if (!state.skip) out += '-';
          continue;
        }
        if (next === '\r' || next === '\n') {
          if (!state.skip) out += '\n';
          continue;
        }
        if (next === "'") {
          const hex = raw.slice(i + 1, i + 3);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) {
            i += 2;
            if (!state.skip) {
              if (skipChars > 0) skipChars--;
              else out += decodeWindows1252Byte(parseInt(hex, 16));
            }
          }
          continue;
        }

        const match = raw.slice(i, i + 40).match(/^([a-zA-Z]+)(-?\d+)? ?/);
        if (match) {
          const word = match[1];
          const param = match[2] !== undefined ? parseInt(match[2], 10) : undefined;
          i += match[0].length - 1;

          if (skipDestinations.has(word)) {
            state.skip = true;
            continue;
          }
          if (state.skip) continue;

          if (word === 'uc' && param !== undefined) {
            state.uc = Math.max(0, param);
          } else if (word === 'u' && param !== undefined) {
            const code = param < 0 ? 65536 + param : param;
            out += String.fromCharCode(code);
            skipChars = state.uc;
          } else if (word === 'par' || word === 'line') {
            out += '\n';
          } else if (word === 'tab' || word === 'cell') {
            out += word === 'cell' ? '  |  ' : '    ';
          } else if (word === 'row') {
            out += '\n';
          } else if (word === 'emdash') {
            out += '—';
          } else if (word === 'endash') {
            out += '–';
          } else if (word === 'bullet') {
            out += '• ';
          } else if (word === 'lquote' || word === 'rquote') {
            out += "'";
          } else if (word === 'ldblquote' || word === 'rdblquote') {
            out += '"';
          }
        }
      } else if (ch === '\r' || ch === '\n') {
        // RTF ignores raw newlines
      } else {
        if (!state.skip) {
          if (skipChars > 0) skipChars--;
          else out += ch;
        }
      }
    }

    checkCancelled();
    options?.onProgress?.(54, 'Generating styled PDF pages...');
    const cleaned = out.replace(/\n{3,}/g, '\n\n').trim();
    return await generateTextPdf(
      cleaned || `RTF Document: ${file.name}\n\nNo plain text paragraphs detected.`,
      file.name.replace(/\.[^/.]+$/, ''),
      {
        ...options,
        checkCancelled,
      }
    );
  } finally {
    unregisterCancel();
  }
}

// 35. HWP / HWPX to PDF Converter (HWPX paragraphs/tables/BinData images + HWP 5.0 zlib deflate + Hangul Unicode Canvas)
export async function hwpToPdfDocument(
  file: File,
  options?: RichDocConvertOptions
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    options?.onProgress?.(10, 'Opening Hangul (.hwp / .hwpx) document...');
    const JSZip = await getJSZip();
    const blocks: RichDocBlock[] = [];
    const buf = await file.arrayBuffer();
    checkCancelled();

    try {
      const zip = await JSZip.loadAsync(buf);
      // Map BinData image IDs (e.g. "image1" -> "BinData/image1.png")
      const binDataMap = new Map<string, string>();
      for (const k of Object.keys(zip.files)) {
        if (/^BinData\/.+\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(k)) {
          const base = (k.split('/').pop() || k).replace(/\.[^/.]+$/, '').toLowerCase();
          binDataMap.set(base, k);
          binDataMap.set(k.toLowerCase(), k);
        }
      }

      const sectionFiles = Object.keys(zip.files)
        .filter((k) => /Contents\/section\d+\.xml/i.test(k))
        .sort((a, b) => parseInt(a.match(/\d+/)![0], 10) - parseInt(b.match(/\d+/)![0], 10));

      for (let sIdx = 0; sIdx < sectionFiles.length; sIdx++) {
        checkCancelled();
        options?.onProgress?.(
          Math.min(50, 15 + Math.round(((sIdx + 1) / Math.max(1, sectionFiles.length)) * 35)),
          `Parsing HWPX section ${sIdx + 1} of ${sectionFiles.length}...`
        );
        const xml = await zip.files[sectionFiles[sIdx]].async('text');
        const dom = new DOMParser().parseFromString(xml, 'application/xml');
        const allNodes = Array.from(dom.getElementsByTagName('*'));
        for (const node of allNodes) {
          if (node.localName === 'img') {
            const refId = (node.getAttribute('binaryItemIDRef') || '').toLowerCase();
            const imgPath = binDataMap.get(refId);
            if (imgPath && zip.files[imgPath]) {
              try {
                const norm = await normalizeImageBytesForPdf(await zip.files[imgPath].async('uint8array'));
                blocks.push({ type: 'image', dataUrl: norm.dataUrl });
              } catch {
                // skip
              }
            }
          } else if (node.localName === 'tbl') {
            const rows: string[][] = [];
            Array.from(node.getElementsByTagName('*'))
              .filter((r) => r.localName === 'tr')
              .forEach((tr) => {
                const cells = Array.from(tr.children)
                  .filter((c) => c.localName === 'tc')
                  .map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
                if (cells.some(Boolean)) rows.push(cells);
              });
            if (rows.length > 0) blocks.push({ type: 'table', headers: rows[0], rows: rows.slice(1) });
          } else if (node.localName === 'p') {
            if (node.closest && node.closest('tbl')) continue;
            const line = Array.from(node.getElementsByTagName('*'))
              .filter((t) => t.localName === 't')
              .map((t) => t.textContent || '')
              .join('')
              .trim();
            if (line) blocks.push({ type: 'p', text: line });
          }
        }
        await yieldToMain();
      }
    } catch (e) {
      if (isProcessingCancelledError(e)) throw e;
      // Legacy binary .hwp OLE2 extractor: try decompressing embedded zlib/deflate-raw streams + UTF-16LE Hangul scan
      options?.onProgress?.(28, 'Scanning legacy binary .hwp streams...');
      const bytes = new Uint8Array(buf);
      const collected = new Set<string>();

      // Scan for zlib headers (0x78 0x9C / 0x78 0xDA / 0x78 0x01) inside OLE2 compound storage
      let deflateHits = 0;
      for (let i = 0; i + 16 < bytes.length && deflateHits < 12; i++) {
        if (bytes[i] === 0x78 && (bytes[i + 1] === 0x9c || bytes[i + 1] === 0xda || bytes[i + 1] === 0x01)) {
          const slice = bytes.subarray(i, Math.min(bytes.length, i + 512 * 1024));
          const inflated = await tryDecompressStreamBytes(slice, 'deflate');
          if (inflated && inflated.byteLength > 32) {
            deflateHits++;
            extractReadableStringsFromBinary(inflated).forEach((l) => collected.add(l));
            i += 256;
          }
        }
      }

      // Also scan uncompressed UTF-16LE Hangul/ASCII runs
      extractReadableStringsFromBinary(bytes).forEach((l) => collected.add(l));
      Array.from(collected).slice(0, 800).forEach((l) => blocks.push({ type: 'p', text: l }));
    }

    checkCancelled();
    options?.onProgress?.(56, `Rendering ${blocks.length} Hangul document blocks...`);
    return await renderRichDocumentToPdf(blocks, {
      title: file.name.replace(/\.[^/.]+$/, ''),
      fontSize: options?.fontSize || 11,
      margin: options?.margin || 'normal',
      paperSize: options?.paperSize || 'a4',
      orientation: options?.orientation || 'portrait',
      showPageNumbers: options?.showPageNumbers,
      onProgress: options?.onProgress,
      checkCancelled,
    });
  } finally {
    unregisterCancel();
  }
}

// 36. EPUB to PDF Converter (Full-book OPF Spine order — NO 50-chapter / 20-image truncation + URL-decoded lazy image resolution!)
export async function epubToPdfDocument(
  file: File,
  options?: RichDocConvertOptions
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    options?.onProgress?.(8, 'Opening EPUB eBook package & reading OPF spine...');
    const JSZip = await getJSZip();
    const blocks: RichDocBlock[] = [];
    let bookTitle = file.name.replace(/\.[^/.]+$/, '');

    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      checkCancelled();
      // Case-insensitive lookup map for resilient ZIP path matching
      const zipPathLookup = new Map<string, string>();
      for (const k of Object.keys(zip.files)) {
        if (!zip.files[k].dir) {
          zipPathLookup.set(k, k);
          zipPathLookup.set(k.toLowerCase(), k);
          try {
            const dec = decodeURIComponent(k);
            zipPathLookup.set(dec, k);
            zipPathLookup.set(dec.toLowerCase(), k);
          } catch {
            // ignore
          }
        }
      }
      const findZipKey = (p: string): string | null =>
        zipPathLookup.get(p) || zipPathLookup.get(p.toLowerCase()) || null;

      let orderedEntries: string[] = [];
      let opfDir = '';

      const containerFile = zip.file('META-INF/container.xml');
      if (containerFile) {
        const cDom = new DOMParser().parseFromString(await containerFile.async('text'), 'application/xml');
        const rootfile = Array.from(cDom.getElementsByTagName('*')).find((e) => e.localName === 'rootfile');
        const fullPath = rootfile?.getAttribute('full-path') || '';
        const exactOpfKey = findZipKey(fullPath);
        if (exactOpfKey) {
          opfDir = exactOpfKey.includes('/') ? exactOpfKey.slice(0, exactOpfKey.lastIndexOf('/') + 1) : '';
          const opfDom = new DOMParser().parseFromString(await zip.files[exactOpfKey].async('text'), 'application/xml');
          const titleEl = Array.from(opfDom.getElementsByTagName('*')).find((e) => e.localName === 'title');
          if (titleEl?.textContent?.trim()) bookTitle = titleEl.textContent.trim();

          const manifest: Record<string, string> = {};
          Array.from(opfDom.getElementsByTagName('*'))
            .filter((e) => e.localName === 'item')
            .forEach((item) => {
              const id = item.getAttribute('id') || '';
              const href = item.getAttribute('href') || '';
              if (id && href) {
                const resolved = resolveZipRelativePath(opfDir, href);
                const actualKey = findZipKey(resolved);
                if (actualKey) manifest[id] = actualKey;
              }
            });

          Array.from(opfDom.getElementsByTagName('*'))
            .filter((e) => e.localName === 'itemref')
            .forEach((ref) => {
              const idref = ref.getAttribute('idref') || '';
              if (manifest[idref] && !orderedEntries.includes(manifest[idref])) {
                orderedEntries.push(manifest[idref]);
              }
            });
        }
      }

      if (orderedEntries.length === 0) {
        orderedEntries = Object.keys(zip.files)
          .filter((k) => /\.(xhtml|html|htm)$/i.test(k) && !/toc|nav/i.test(k))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      }

      // Lazy on-demand image cache (supports up to 250 images across the entire book without preloading everything!)
      const decodedImgCache = new Map<string, string>();
      const MAX_BOOK_IMAGES = isLowMemoryMobileDevice() ? 120 : 260;

      const resolveChapterImageMap = async (chapterPath: string, html: string): Promise<Record<string, string>> => {
        const chapterDir = chapterPath.includes('/') ? chapterPath.slice(0, chapterPath.lastIndexOf('/') + 1) : '';
        const localMap: Record<string, string> = {};
        const srcMatches = html.matchAll(/(?:src|xlink:href|href)=["']([^"']+\.(?:jpg|jpeg|png|webp|gif|svg))["']/gi);
        for (const m of srcMatches) {
          const rawSrc = m[1];
          if (!rawSrc || rawSrc.startsWith('http') || rawSrc.startsWith('data:')) continue;
          const resolvedRel = resolveZipRelativePath(chapterDir, rawSrc);
          const resolvedOpf = resolveZipRelativePath(opfDir, rawSrc);
          const baseName = (resolvedRel.split('/').pop() || rawSrc).toLowerCase();
          let zipKey = findZipKey(resolvedRel) || findZipKey(resolvedOpf);
          if (!zipKey) {
            // Fallback search by filename only
            for (const [k, actual] of zipPathLookup.entries()) {
              if (k.endsWith(`/${baseName}`) || k === baseName) {
                zipKey = actual;
                break;
              }
            }
          }
          if (!zipKey) continue;

          let dataUrl = decodedImgCache.get(zipKey);
          if (!dataUrl && decodedImgCache.size < MAX_BOOK_IMAGES) {
            try {
              const norm = await normalizeImageBytesForPdf(await zip.files[zipKey].async('uint8array'));
              dataUrl = norm.dataUrl;
              decodedImgCache.set(zipKey, dataUrl);
            } catch {
              // skip corrupt image
            }
          }
          if (dataUrl) {
            localMap[rawSrc] = dataUrl;
            localMap[resolvedRel] = dataUrl;
            localMap[rawSrc.split('/').pop() || rawSrc] = dataUrl;
          }
        }
        return localMap;
      };

      const totalChapters = Math.min(orderedEntries.length, 1500);
      for (let cIdx = 0; cIdx < totalChapters; cIdx++) {
        checkCancelled();
        const entry = orderedEntries[cIdx];
        options?.onProgress?.(
          Math.min(54, 12 + Math.round(((cIdx + 1) / Math.max(1, totalChapters)) * 42)),
          `Reading EPUB chapter ${cIdx + 1} of ${totalChapters}...`
        );
        const html = await zip.files[entry].async('text');
        const chapterImgMap = await resolveChapterImageMap(entry, html);
        const chapterBlocks = htmlStringToRichBlocks(html, chapterImgMap);
        if (chapterBlocks.length > 0) {
          if (blocks.length > 0) blocks.push({ type: 'pagebreak' });
          blocks.push(...chapterBlocks);
        }
        if ((cIdx + 1) % 6 === 0) await yieldToMain();
      }
      decodedImgCache.clear();
    } catch (e) {
      if (isProcessingCancelledError(e)) throw e;
    }

    checkCancelled();
    options?.onProgress?.(56, `Rendering full eBook (${blocks.length} blocks) to PDF...`);
    return await renderRichDocumentToPdf(blocks, {
      title: bookTitle,
      fontSize: options?.fontSize || 11,
      margin: options?.margin || 'normal',
      paperSize: options?.paperSize || 'a4',
      orientation: options?.orientation || 'portrait',
      showPageNumbers: options?.showPageNumbers,
      onProgress: options?.onProgress,
      checkCancelled,
    });
  } finally {
    unregisterCancel();
  }
}

// 37. Apple iWork Pages to PDF Converter (Preview PDF -> iWork XML -> Snappy-decompressed .iwa full text -> Preview JPG fallback)
export async function pagesToPdfDocument(
  file: File,
  options?: RichDocConvertOptions
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    options?.onProgress?.(10, 'Opening Apple Pages (.pages) archive...');
    const JSZip = await getJSZip();
    const blocks: RichDocBlock[] = [];
    const previewBlocks: RichDocBlock[] = [];
    const docTitle = file.name.replace(/\.[^/.]+$/, '');

    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      checkCancelled();
      // 1. Best case: embedded full Apple QuickLook Preview.pdf (100% lossless!)
      const quickLookPdf = zip.file('QuickLook/Preview.pdf') || zip.file('preview.pdf');
      if (quickLookPdf) {
        options?.onProgress?.(85, 'Extracting native Apple Pages PDF preview...');
        const pdfBytes = await quickLookPdf.async('uint8array');
        return uint8ArrayToBlob(pdfBytes);
      }

      // 2. iWork '09 index.xml or embedded XML text
      const xmlFiles = Object.keys(zip.files).filter((k) => k.endsWith('.xml'));
      for (const f of xmlFiles.slice(0, 15)) {
        checkCancelled();
        const str = await zip.files[f].async('text');
        const dom = new DOMParser().parseFromString(str, 'application/xml');
        Array.from(dom.getElementsByTagName('*'))
          .filter((el) => el.localName === 'p' || el.localName === 'span')
          .forEach((el) => {
            const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (t.length > 2) blocks.push({ type: 'p', text: t });
          });
      }

      // 3. Modern iWork (2013–2026) Snappy-compressed .iwa streams: decompress ALL Document/*.iwa!
      if (blocks.length === 0) {
        const iwaFiles = Object.keys(zip.files)
          .filter((k) => k.endsWith('.iwa'))
          .sort((a, b) => {
            const aDoc = /Document/i.test(a) ? 0 : 1;
            const bDoc = /Document/i.test(b) ? 0 : 1;
            return aDoc - bDoc || a.localeCompare(b);
          });
        const limit = Math.min(iwaFiles.length, 40);
        for (let idx = 0; idx < limit; idx++) {
          checkCancelled();
          options?.onProgress?.(
            Math.min(50, 18 + Math.round(((idx + 1) / Math.max(1, limit)) * 32)),
            `Decompressing Apple Pages data (${idx + 1}/${limit})...`
          );
          const bytes = await zip.files[iwaFiles[idx]].async('uint8array');
          const extracted = extractReadableTextFromIwaBytes(bytes);
          extracted.forEach((s) => blocks.push({ type: 'p', text: s }));
          if ((idx + 1) % 5 === 0) await yieldToMain();
        }
      }

      // 4. Collect preview thumbnail images as fallback ONLY if no document text was extracted (fixes 1-page thumbnail bug!)
      if (blocks.length === 0) {
        const previewImgs = Object.keys(zip.files)
          .filter((k) => /^(preview(-web|-micro)?|QuickLook\/Thumbnail)\.(jpg|jpeg|png)$/i.test(k))
          .sort();
        for (const imgKey of previewImgs) {
          try {
            const norm = await normalizeImageBytesForPdf(await zip.files[imgKey].async('uint8array'));
            previewBlocks.push({ type: 'image', dataUrl: norm.dataUrl });
          } catch {
            // ignore
          }
        }
      }
    } catch (e) {
      if (isProcessingCancelledError(e)) throw e;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extracted = extractReadableTextFromIwaBytes(bytes);
      extracted.forEach((s) => blocks.push({ type: 'p', text: s }));
    }

    const finalBlocks = blocks.length > 0 ? blocks : previewBlocks;
    checkCancelled();
    options?.onProgress?.(56, `Rendering ${finalBlocks.length} Apple Pages elements to PDF...`);
    return await renderRichDocumentToPdf(finalBlocks, {
      title: docTitle,
      fontSize: options?.fontSize || 11,
      margin: options?.margin || 'normal',
      paperSize: options?.paperSize || 'a4',
      orientation: options?.orientation || 'portrait',
      showPageNumbers: options?.showPageNumbers,
      onProgress: options?.onProgress,
      checkCancelled,
    });
  } finally {
    unregisterCancel();
  }
}

// 38. ZIP Archive to PDF Converter (Fault-Isolated Per-Entry Conversion + OPFS Ultra-Scale Streaming Merge + Live Progress & Cancel!)
export async function zipToPdfDocument(
  file: File,
  includeManifestOrOptions:
    | boolean
    | {
        includeManifest?: boolean;
        onProgress?: (pct: number, msg: string) => void;
      } = true
): Promise<Blob> {
  const includeManifest =
    typeof includeManifestOrOptions === 'boolean'
      ? includeManifestOrOptions
      : includeManifestOrOptions.includeManifest !== false;
  const onProgress =
    typeof includeManifestOrOptions === 'object' ? includeManifestOrOptions.onProgress : undefined;

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    onProgress?.(5, 'Reading ZIP archive table of contents...');
    const JSZip = await getJSZip();
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    checkCancelled();

    const entryNames = Object.keys(zip.files)
      .filter((n) => {
        if (zip.files[n].dir || n.startsWith('__MACOSX/')) return false;
        const base = (n.split('/').pop() || n).toLowerCase();
        return base !== '.ds_store' && base !== 'thumbs.db' && base !== 'desktop.ini';
      })
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    const partPdfFiles: File[] = [];
    const skippedEntries: string[] = [];
    let partCounter = 0;

    const pushPdfPart = (blob: Blob, label: string) => {
      if (blob && blob.size > 0) {
        partCounter++;
        partPdfFiles.push(new File([blob], `part_${partCounter}_${label}.pdf`, { type: 'application/pdf' }));
      }
    };

    // Batch consecutive images into a single zero-RAM Ultra-Scale Image-to-PDF stream part!
    let pendingImgFiles: File[] = [];
    const flushPendingImages = async () => {
      if (pendingImgFiles.length === 0) return;
      const batch = pendingImgFiles;
      pendingImgFiles = [];
      try {
        const res = await imagesToPdfUltraScale(batch, {
          orientation: 'auto',
          pageSize: 'a4',
          margin: 'small',
          qualityMode: 'high',
          sortMode: 'as-selected',
        });
        pushPdfPart(res.blob, 'images');
      } catch {
        skippedEntries.push(`${batch.length} image(s) (unreadable)`);
      }
    };

    const totalEntries = entryNames.length;
    for (let idx = 0; idx < totalEntries; idx++) {
      checkCancelled();
      const name = entryNames[idx];
      const lower = name.toLowerCase();
      const entry = zip.files[name];
      const shortName = name.split('/').pop() || name;

      onProgress?.(
        Math.min(84, 10 + Math.round(((idx + 1) / Math.max(1, totalEntries)) * 74)),
        `Converting ${idx + 1}/${totalEntries}: ${shortName}`
      );

      if (/\.(jpg|jpeg|jfif|png|webp|gif|bmp|svg|avif)$/i.test(lower)) {
        try {
          const blob = await entry.async('blob');
          const mimeHint = lower.endsWith('.png')
            ? 'image/png'
            : lower.endsWith('.svg')
              ? 'image/svg+xml'
              : lower.endsWith('.webp')
                ? 'image/webp'
                : 'image/jpeg';
          pendingImgFiles.push(new File([blob], shortName, { type: mimeHint }));
          if (pendingImgFiles.length >= 25) {
            await flushPendingImages();
          }
        } catch {
          skippedEntries.push(name);
        }
        continue;
      }

      // Flush any accumulated images before adding non-image documents so exact archive order is preserved!
      await flushPendingImages();

      try {
        if (lower.endsWith('.pdf')) {
          const blob = await entry.async('blob');
          if (blob.size > 32) pushPdfPart(blob, shortName);
        } else if (/\.(html|htm)$/i.test(lower)) {
          const html = await entry.async('text');
          pushPdfPart(await htmlToPdfDocument(html, name, { fontSize: 10.5, margin: 'normal' }), shortName);
        } else if (/\.(csv|tsv)$/i.test(lower)) {
          const csvBlob = await entry.async('blob');
          const csvFile = new File([csvBlob], name, { type: 'text/csv' });
          pushPdfPart(await excelToPdfDocument(csvFile, { orientation: 'auto', showGrid: true }), shortName);
        } else if (/\.(docx|doc)$/i.test(lower)) {
          const docFile = new File([await entry.async('blob')], name);
          pushPdfPart(await wordToPdfDocument(docFile), shortName);
        } else if (/\.(xlsx|xls|ods)$/i.test(lower)) {
          const xlsFile = new File([await entry.async('blob')], name);
          pushPdfPart(await excelToPdfDocument(xlsFile), shortName);
        } else if (/\.(pptx|ppt)$/i.test(lower)) {
          const pptFile = new File([await entry.async('blob')], name);
          pushPdfPart(await powerpointToPdfDocument(pptFile), shortName);
        } else if (lower.endsWith('.odt')) {
          const odtFile = new File([await entry.async('blob')], name);
          pushPdfPart(await odtToPdfDocument(odtFile), shortName);
        } else if (lower.endsWith('.odp')) {
          const odpFile = new File([await entry.async('blob')], name);
          pushPdfPart(await odpToPdfDocument(odpFile), shortName);
        } else if (lower.endsWith('.epub')) {
          const epubFile = new File([await entry.async('blob')], name);
          pushPdfPart(await epubToPdfDocument(epubFile), shortName);
        } else if (/\.(hwp|hwpx)$/i.test(lower)) {
          const hwpFile = new File([await entry.async('blob')], name);
          pushPdfPart(await hwpToPdfDocument(hwpFile), shortName);
        } else if (lower.endsWith('.pages')) {
          const pagesFile = new File([await entry.async('blob')], name);
          pushPdfPart(await pagesToPdfDocument(pagesFile), shortName);
        } else if (lower.endsWith('.rtf')) {
          const rtfFile = new File([await entry.async('blob')], name, { type: 'application/rtf' });
          pushPdfPart(await rtfToPdfDocument(rtfFile), shortName);
        } else if (/\.(txt|md|json|log|xml)$/i.test(lower)) {
          const text = await entry.async('text');
          pushPdfPart(await generateTextPdf(text, name, { fontSize: 10.5, margin: 'normal' }), shortName);
        }
      } catch (entryErr) {
        if (isProcessingCancelledError(entryErr)) throw entryErr;
        // Fault-isolation: skip corrupt/password-protected entry without crashing entire ZIP!
        skippedEntries.push(name);
      }
      await yieldToMain();
    }

    await flushPendingImages();
    checkCancelled();

    // Build optional Manifest Cover Page (supports up to 1,000 entries + skipped file notice)
    if (includeManifest) {
      const manifestLimit = 1000;
      const manifestRows = entryNames.slice(0, manifestLimit).map((name, i) => [
        String(i + 1),
        name,
        (name.split('.').pop() || 'file').toUpperCase(),
      ]);
      if (entryNames.length > manifestLimit) {
        manifestRows.push([
          '...',
          `+${(entryNames.length - manifestLimit).toLocaleString()} additional entries`,
          'MORE',
        ]);
      }
      const manifestBlocks: RichDocBlock[] = [
        {
          type: 'p',
          text: `Total archive entries: ${entryNames.length.toLocaleString()}${
            skippedEntries.length > 0 ? `  |  Skipped/Unsupported: ${skippedEntries.length}` : ''
          }`,
          bold: true,
        },
        {
          type: 'table',
          headers: ['#', 'File Path', 'Type'],
          rows: manifestRows,
        },
      ];
      if (skippedEntries.length > 0) {
        manifestBlocks.push({
          type: 'p',
          text: `Skipped entries (corrupted, encrypted, or unsupported): ${skippedEntries.slice(0, 40).join(', ')}${
            skippedEntries.length > 40 ? ` (+${skippedEntries.length - 40} more)` : ''
          }`,
        });
      }
      const manifestBlob = await renderRichDocumentToPdf(manifestBlocks, {
        title: `ZIP Archive Summary: ${file.name}`,
        fontSize: 10,
        margin: 'normal',
        showPageNumbers: false,
      });
      partPdfFiles.unshift(new File([manifestBlob], '00_manifest.pdf', { type: 'application/pdf' }));
    }

    if (partPdfFiles.length === 0) {
      return await generateTextPdf(
        `Archive "${file.name}" contained no supported files to render.`,
        file.name
      );
    }
    if (partPdfFiles.length === 1) {
      onProgress?.(98, 'Finalizing PDF...');
      return partPdfFiles[0];
    }

    // Merge all generated parts using Ultra-Scale OPFS Streaming Merger (constant RAM even for 500 MB+ ZIP bundles!)
    onProgress?.(88, `Streaming & merging ${partPdfFiles.length} converted PDF sections...`);
    const { mergePdfAdvancedEngine } = await import('./heavyEngines/mergeEngine');
    const merged = await mergePdfAdvancedEngine(
      partPdfFiles.map((f) => ({ file: f, pageRange: 'all' })),
      {
        onProgress: (p, m) => {
          onProgress?.(88 + Math.round((p / 100) * 11), m);
        },
      }
    );
    return merged.blob ?? uint8ArrayToBlob(merged.bytes);
  } finally {
    unregisterCancel();
  }
}

// 39. Edit PDF Content (Multi-Element, Multi-Line Wrapping, Whiteout Cover Patch, X/Y Positioning & Unicode Safe)
export interface PdfEditElement {
  text: string;
  placement: 'top-left' | 'top-center' | 'center' | 'bottom-left' | 'bottom-right' | 'custom';
  xPercent?: number;
  yPercent?: number;
  fontSize: number;
  colorHex: string;
  bgStyle: 'none' | 'box' | 'whiteout';
  fontFamily?: 'sans' | 'serif' | 'mono';
  bold?: boolean;
  opacity?: number;
  pageScope: 'all' | 'first' | 'last' | 'custom';
  pageRange?: string;
}

export async function editPdfContent(
  file: File,
  optionsOrElements:
    | PdfEditElement[]
    | {
        text: string;
        placement: 'top-left' | 'top-center' | 'center' | 'bottom-left' | 'bottom-right' | 'custom';
        xPercent?: number;
        yPercent?: number;
        fontSize: number;
        colorHex: string;
        includeBox?: boolean;
        bgStyle?: 'none' | 'box' | 'whiteout';
        fontFamily?: 'sans' | 'serif' | 'mono';
        bold?: boolean;
        opacity?: number;
        pageScope: 'all' | 'first' | 'last' | 'custom';
        pageRange?: string;
      }
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts, degrees } = await getPdfLib();
  const elements: PdfEditElement[] = Array.isArray(optionsOrElements)
    ? optionsOrElements
    : [
        {
          ...optionsOrElements,
          bgStyle: optionsOrElements.bgStyle || (optionsOrElements.includeBox ? 'box' : 'none'),
        },
      ];

  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const pdfDoc = await PDFDocument.load(await readyFile.arrayBuffer(), { ignoreEncryption: true });
  const fonts = {
    sansRegular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    sansBold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    serifRegular: await pdfDoc.embedFont(StandardFonts.TimesRoman),
    serifBold: await pdfDoc.embedFont(StandardFonts.TimesRomanBold),
    monoRegular: await pdfDoc.embedFont(StandardFonts.Courier),
    monoBold: await pdfDoc.embedFont(StandardFonts.CourierBold),
  };

  const pages = pdfDoc.getPages();
  const totalPages = pages.length;

  for (const el of elements) {
    const fSize = Math.max(7, Math.min(54, el.fontSize || 14));
    const isBold = el.bold !== undefined ? el.bold : true;
    const fam = el.fontFamily || 'sans';
    const font =
      fam === 'serif'
        ? isBold
          ? fonts.serifBold
          : fonts.serifRegular
        : fam === 'mono'
          ? isBold
            ? fonts.monoBold
            : fonts.monoRegular
          : isBold
            ? fonts.sansBold
            : fonts.sansRegular;

    const [r, g, b] = hexToRgb01(el.colorHex || '#072a66', [0.03, 0.16, 0.4]);
    const lines = (el.text || 'Edited with Smart PDF Studio')
      .replace(/\r/g, '')
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l, i, arr) => l.length > 0 || arr.length === 1);

    const customSet =
      el.pageScope === 'custom' && el.pageRange?.trim()
        ? new Set(parseOrderedPagesInput(el.pageRange, totalPages))
        : null;

    for (let idx = 0; idx < pages.length; idx++) {
      const pNum = idx + 1;
      if (el.pageScope === 'first' && idx !== 0) continue;
      if (el.pageScope === 'last' && idx !== totalPages - 1) continue;
      if (el.pageScope === 'custom' && customSet && !customSet.has(pNum)) continue;

      const page = pages[idx];
      const geo = getPdfLibVisualGeo(page);
      const width = geo.visW;
      const height = geo.visH;
      const rotOpt = geo.rot !== 0 ? { rotate: degrees(geo.rot) } : {};

      const lineHeights = fSize * 1.3;
      const lineWidths = lines.map((line) =>
        isWinAnsiEncodable(line) ? font.widthOfTextAtSize(line, fSize) : line.length * fSize * 0.58
      );
      const maxTw = Math.max(20, ...lineWidths);
      const totalH = lines.length * lineHeights;

      let x = 40;
      let topBaselineY = height - 56;

      if (el.placement === 'top-center') {
        x = Math.max(20, (width - maxTw) / 2);
        topBaselineY = height - 52;
      } else if (el.placement === 'center') {
        x = Math.max(20, (width - maxTw) / 2);
        topBaselineY = height / 2 + totalH / 2 - fSize;
      } else if (el.placement === 'bottom-left') {
        x = 40;
        topBaselineY = 38 + (lines.length - 1) * lineHeights;
      } else if (el.placement === 'bottom-right') {
        x = Math.max(20, width - maxTw - 40);
        topBaselineY = 38 + (lines.length - 1) * lineHeights;
      } else if (el.placement === 'custom') {
        const cx = ((el.xPercent ?? 50) / 100) * width;
        const cyFromTop = ((el.yPercent ?? 20) / 100) * height;
        x = Math.max(12, Math.min(width - maxTw - 12, cx - maxTw / 2));
        topBaselineY = Math.max(20 + (lines.length - 1) * lineHeights, height - cyFromTop);
      }

      const boxBottomY = topBaselineY - (lines.length - 1) * lineHeights - 7;
      const boxPt = mapVisualPt(geo, x - 8, boxBottomY);
      if (el.bgStyle === 'whiteout') {
        page.drawRectangle({
          x: boxPt.x,
          y: boxPt.y,
          width: maxTw + 16,
          height: totalH + 10,
          color: rgb(1, 1, 1),
          opacity: 1,
          ...rotOpt,
        });
      } else if (el.bgStyle === 'box') {
        page.drawRectangle({
          x: boxPt.x,
          y: boxPt.y,
          width: maxTw + 16,
          height: totalH + 10,
          color: rgb(0.95, 0.97, 1),
          borderColor: rgb(r, g, b),
          borderWidth: 1,
          opacity: el.opacity !== undefined ? el.opacity : 0.95,
          ...rotOpt,
        });
      }

      for (let li = 0; li < lines.length; li++) {
        const linePt = mapVisualPt(geo, x, topBaselineY - li * lineHeights);
        await drawUnicodeSafeText(pdfDoc, page, lines[li], font, {
          x: linePt.x,
          y: linePt.y,
          size: fSize,
          colorHex: el.colorHex || '#072a66',
          opacity: el.opacity !== undefined ? el.opacity : 1,
          bold: isBold,
          fontFamily: fam,
          rotateDeg: geo.rot,
        });
      }
    }
  }

  return await pdfDoc.save();
}

// 40. Detect & Fill PDF Forms (AcroForm Text/Checkbox/Dropdown/Radio + Dynamic Custom Overlay Entries)
export interface DetailedPdfFormField {
  name: string;
  type: 'text' | 'checkbox' | 'dropdown' | 'radio';
  value: string;
  options?: string[];
}

export async function inspectPdfFormFieldsDetailed(file: File): Promise<DetailedPdfFormField[]> {
  const { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup } = await getPdfLib();
  try {
    const pdfDoc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const form = pdfDoc.getForm();
    const out: DetailedPdfFormField[] = [];
    for (const f of form.getFields()) {
      const name = f.getName();
      if (f instanceof PDFTextField) {
        out.push({ name, type: 'text', value: f.getText() || '' });
      } else if (f instanceof PDFCheckBox) {
        out.push({ name, type: 'checkbox', value: f.isChecked() ? 'true' : 'false' });
      } else if (f instanceof PDFDropdown) {
        out.push({
          name,
          type: 'dropdown',
          value: f.getSelected()?.[0] || '',
          options: f.getOptions(),
        });
      } else if (f instanceof PDFRadioGroup) {
        out.push({
          name,
          type: 'radio',
          value: f.getSelected() || '',
          options: f.getOptions(),
        });
      } else {
        out.push({ name, type: 'text', value: '' });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function inspectPdfFormFields(file: File): Promise<string[]> {
  const detailed = await inspectPdfFormFieldsDetailed(file);
  return detailed.map((d) => d.name);
}

export async function fillPdfFormFields(
  file: File,
  options: {
    fieldValues: Record<string, string>;
    applicantName: string;
    applicantEmail: string;
    fillDate: string;
    notes: string;
    flatten: boolean;
    customFields?: Array<{ label: string; value: string }>;
    placement?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right' | 'center' | 'append-summary';
    targetPage?: number;
    inkColor?: string;
    alwaysStampCustom?: boolean;
  }
): Promise<{ bytes: Uint8Array; filledAcroCount: number }> {
  const { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, rgb, StandardFonts, degrees } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const pdfDoc = await PDFDocument.load(await readyFile.arrayBuffer(), { ignoreEncryption: true });
  const form = pdfDoc.getForm();
  const fields = form.getFields();
  let filledAcroCount = 0;

  for (const field of fields) {
    const name = field.getName();
    const val = options.fieldValues[name];
    if (val === undefined || val === '') continue;
    try {
      if (field instanceof PDFTextField) {
        field.setText(val);
        filledAcroCount++;
      } else if (field instanceof PDFCheckBox) {
        if (val === 'true' || val === '1' || val.toLowerCase() === 'yes') field.check();
        else field.uncheck();
        filledAcroCount++;
      } else if (field instanceof PDFDropdown || field instanceof PDFRadioGroup) {
        const allowed = field.getOptions();
        if (allowed.includes(val)) {
          field.select(val);
          filledAcroCount++;
        }
      }
    } catch {
      // skip incompatible field cleanly
    }
  }

  if (options.flatten && fields.length > 0) {
    try {
      form.flatten();
    } catch {
      // ignore exotic widget flatten errors
    }
  }

  // Stamp structured form entry block if no AcroForm fields matched OR user opted to stamp custom rows
  const shouldStampOverlay = filledAcroCount === 0 || !!options.alwaysStampCustom || options.placement === 'append-summary';
  if (shouldStampOverlay) {
    const pages = pdfDoc.getPages();
    let targetPage: PDFPage | undefined;
    if (options.placement === 'append-summary') {
      targetPage = pdfDoc.addPage([595.28, 841.89]);
    } else {
      const idx = Math.max(0, Math.min(pages.length - 1, (options.targetPage || 1) - 1));
      targetPage = pages[idx];
    }

    if (targetPage) {
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const geo = getPdfLibVisualGeo(targetPage);
      const width = geo.visW;
      const height = geo.visH;
      const rotOpt = geo.rot !== 0 ? { rotate: degrees(geo.rot) } : {};
      const colorHex = options.inkColor || '#072a66';
      const [ir, ig, ib] = hexToRgb01(colorHex, [0.03, 0.16, 0.4]);

      const rows: Array<{ label: string; value: string }> = [
        ...(options.applicantName ? [{ label: 'Name', value: options.applicantName }] : []),
        ...(options.applicantEmail ? [{ label: 'Email', value: options.applicantEmail }] : []),
        ...(options.fillDate ? [{ label: 'Date', value: options.fillDate }] : []),
        ...(options.customFields || []).filter((cf) => cf.label.trim() || cf.value.trim()),
        ...(options.notes ? [{ label: 'Notes', value: options.notes }] : []),
      ];

      const boxW = options.placement === 'append-summary' ? width - 72 : Math.min(340, width - 56);
      const rowH = 17;
      const boxH = 38 + Math.max(1, rows.length) * rowH;

      let bx = 32;
      let by = 32;
      if (options.placement === 'bottom-right') {
        bx = Math.max(20, width - boxW - 32);
        by = 32;
      } else if (options.placement === 'top-left') {
        bx = 32;
        by = Math.max(20, height - boxH - 32);
      } else if (options.placement === 'top-right') {
        bx = Math.max(20, width - boxW - 32);
        by = Math.max(20, height - boxH - 32);
      } else if (options.placement === 'center') {
        bx = (width - boxW) / 2;
        by = (height - boxH) / 2;
      } else if (options.placement === 'append-summary') {
        bx = 36;
        by = height - boxH - 56;
      }

      const boxPt = mapVisualPt(geo, bx, by);
      const hdrPt = mapVisualPt(geo, bx, by + boxH - 24);
      const hdrTxtPt = mapVisualPt(geo, bx + 10, by + boxH - 16);

      targetPage.drawRectangle({
        x: boxPt.x,
        y: boxPt.y,
        width: boxW,
        height: boxH,
        color: rgb(0.96, 0.98, 1),
        borderColor: rgb(ir, ig, ib),
        borderWidth: 1.3,
        ...rotOpt,
      });

      targetPage.drawRectangle({
        x: hdrPt.x,
        y: hdrPt.y,
        width: boxW,
        height: 24,
        color: rgb(ir, ig, ib),
        ...rotOpt,
      });

      await drawUnicodeSafeText(pdfDoc, targetPage, 'FORM SUBMISSION DETAILS', bold, {
        x: hdrTxtPt.x,
        y: hdrTxtPt.y,
        size: 9.5,
        colorHex: '#ffffff',
        bold: true,
        rotateDeg: geo.rot,
      });

      for (let ri = 0; ri < rows.length; ri++) {
        const line = `${rows[ri].label}: ${rows[ri].value}`.slice(0, 72);
        const rowPt = mapVisualPt(geo, bx + 10, by + boxH - 40 - ri * rowH);
        await drawUnicodeSafeText(pdfDoc, targetPage, line, font, {
          x: rowPt.x,
          y: rowPt.y,
          size: 9,
          colorHex,
          rotateDeg: geo.rot,
        });
      }
    }
  }

  return {
    bytes: await pdfDoc.save(),
    filledAcroCount,
  };
}

// 41. Prepare Signature Request PDF Packet (Unicode-Safe High-DPI Block, Dual Signers, Placement & Initials)
export async function prepareSignatureRequestPdf(
  file: File,
  meta: {
    signerName: string;
    signerEmail: string;
    role: string;
    message: string;
    addDedicatedSignPage?: boolean;
    placement?: 'append-page' | 'last-bottom' | 'all-bottom' | 'last-top';
    accentColor?: string;
    requestHeader?: string;
    dueDate?: string;
    includeInitials?: boolean;
    includeDateLine?: boolean;
    includeVerificationId?: boolean;
    includeCoSigner?: boolean;
    coSignerName?: string;
    coSignerEmail?: string;
    coSignerRole?: string;
  }
): Promise<Uint8Array> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
  const { PDFDocument, rgb, StandardFonts, degrees } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  checkCancelled();
  const pdfDoc = await PDFDocument.load(await readyFile.arrayBuffer(), { ignoreEncryption: true });
  const placement = meta.placement || (meta.addDedicatedSignPage ? 'append-page' : 'last-bottom');
  const accentHex = meta.accentColor || '#072a66';
  const reqHeader = (meta.requestHeader || 'SIGNATURE REQUESTED — AUTHORIZATION BLOCK').toUpperCase();
  const hasCoSigner = Boolean(meta.includeCoSigner && (meta.coSignerName?.trim() || meta.coSignerEmail?.trim()));
  const verifyId = `REQ-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  const renderCardPng = async (): Promise<{ bytes: ArrayBuffer; aspectRatio: number }> => {
    const cw = 1040;
    const ch = hasCoSigner ? 420 : 270;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');

    ctx.fillStyle = '#f8fbff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, cw - 4, ch - 4);

    // Header strip
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, cw, 48);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(reqHeader, 24, 31);

    if (meta.dueDate?.trim()) {
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`Due: ${meta.dueDate.trim()}`, cw - 24, 30);
      ctx.textAlign = 'left';
    }

    const drawSignerRow = (
      topY: number,
      tag: string,
      name: string,
      email: string,
      role: string
    ) => {
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(
        `${tag}: ${name || 'Recipient'} ${email ? `(${email})` : ''}`,
        24,
        topY + 26
      );
      ctx.fillStyle = '#475569';
      ctx.font = '16px sans-serif';
      ctx.fillText(`Role: ${role || 'Authorized Representative'}`, 24, topY + 52);

      // Signature line
      const lineY = topY + 104;
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(24, lineY);
      ctx.lineTo(meta.includeInitials ? 520 : 660, lineY);
      ctx.stroke();
      ctx.fillStyle = accentHex;
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('X  Authorized Signature', 24, lineY + 20);

      if (meta.includeInitials) {
        ctx.beginPath();
        ctx.moveTo(550, lineY);
        ctx.lineTo(710, lineY);
        ctx.stroke();
        ctx.fillText('Initials', 550, lineY + 20);
      }

      if (meta.includeDateLine !== false) {
        const dx = meta.includeInitials ? 740 : 700;
        ctx.beginPath();
        ctx.moveTo(dx, lineY);
        ctx.lineTo(cw - 24, lineY);
        ctx.stroke();
        ctx.fillText('Date Signed', dx, lineY + 20);
      }
    };

    drawSignerRow(62, 'Primary Signer', meta.signerName, meta.signerEmail, meta.role);

    if (hasCoSigner) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(24, 206);
      ctx.lineTo(cw - 24, 206);
      ctx.stroke();
      drawSignerRow(
        216,
        'Co-Signer / Witness',
        meta.coSignerName || 'Witness / Reviewer',
        meta.coSignerEmail || '',
        meta.coSignerRole || 'Witness'
      );
    }

    // Bottom note + optional Verification ID
    const footerY = ch - 20;
    ctx.fillStyle = '#334155';
    ctx.font = 'italic 14px sans-serif';
    ctx.fillText(
      `Note: ${(meta.message || 'Please review and sign on the designated line.').slice(0, 88)}`,
      24,
      footerY
    );
    if (meta.includeVerificationId !== false) {
      ctx.font = 'bold 13px monospace';
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(verifyId, cw - 24, footerY);
      ctx.textAlign = 'left';
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Card encode failed'))), 'image/png');
    });
    const pngBytes = await blob.arrayBuffer();
    releaseCanvas(canvas);
    return { bytes: pngBytes, aspectRatio: ch / cw };
  };

  checkCancelled();
  const cardPng = await renderCardPng();
  const embeddedCard = await pdfDoc.embedPng(cardPng.bytes);

  const targetPages: PDFPage[] = [];
  if (placement === 'append-page') {
    const newPage = pdfDoc.addPage([595.28, 841.89]);
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    newPage.drawText('DOCUMENT SIGNATURE & EXECUTION SHEET', {
      x: 42,
      y: 790,
      size: 14,
      font: bold,
      color: rgb(0.03, 0.16, 0.4),
    });
    newPage.drawLine({
      start: { x: 42, y: 780 },
      end: { x: 553, y: 780 },
      thickness: 1.5,
      color: rgb(0.8, 0.85, 0.92),
    });
    targetPages.push(newPage);
  } else if (placement === 'all-bottom') {
    targetPages.push(...pdfDoc.getPages());
  } else {
    targetPages.push(pdfDoc.getPages()[pdfDoc.getPageCount() - 1]);
  }

  for (let i = 0; i < targetPages.length; i++) {
    checkCancelled();
    const page = targetPages[i];
    const geo = getPdfLibVisualGeo(page);
    const maxW = Math.min(515, Math.max(120, geo.visW - 48));
    const maxH = Math.max(64, geo.visH - 64);
    const drawW = Math.min(maxW, maxH / cardPng.aspectRatio);
    const drawH = drawW * cardPng.aspectRatio;
    const drawX = Math.max(16, (geo.visW - drawW) / 2);
    const drawY =
      placement === 'append-page'
        ? Math.max(24, geo.visH - drawH - 96)
        : placement === 'last-top'
          ? Math.max(24, geo.visH - drawH - 28)
          : 28;
    const pt = mapVisualPt(geo, drawX, drawY);
    page.drawImage(embeddedCard, {
      x: pt.x,
      y: pt.y,
      width: drawW,
      height: drawH,
      ...(geo.rot !== 0 ? { rotate: degrees(geo.rot) } : {}),
    });
    if ((i + 1) % 30 === 0) await yieldToMain();
  }

  checkCancelled();
  return await pdfDoc.save();
  } finally {
    unregisterCancel();
  }
}

// 42. Repair & Recover PDF (Streaming Deep Visual Recovery + Cooperative Cancel)
export async function repairPdfDocument(
  file: File,
  deepVisualRecovery = false,
  onProgress?: (pct: number, msg: string) => void
): Promise<Uint8Array | Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const isMob = isLowMemoryMobileDevice();
    const inMemoryCap = (isMob ? 75 : 180) * 1024 * 1024;
    const isHeavyFile = file.size > inMemoryCap;

    if (!isHeavyFile && !deepVisualRecovery && canUseQpdfWasmForBytes(file.size)) {
      onProgress?.(25, 'Rebuilding cross-reference table & objects via QPDF...');
      try {
        return await runQpdfRepairWasm(file);
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
      }
    }

    checkCancelled();
    if (!deepVisualRecovery) {
      if (isHeavyFile) {
        onProgress?.(20, 'Rebuilding large PDF cross-reference & page tree via zero-RAM OPFS streaming...');
        try {
          const { getOrIndexDiskDocument, DiskSliceEncryptedPdfError } = await import(
            './heavyEngines/diskSlicePdfSplitter'
          );
          const { organizePdfDiskSlicedEngine } = await import('./heavyEngines/diskSlicePdfPageTools');
          const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file, {
            onProgress,
            throwOnPasswordRequired: false,
          });
          checkCancelled();
          const diskDoc = await getOrIndexDiskDocument(readyFile);
          if (diskDoc.hasEncrypt) {
            throw new DiskSliceEncryptedPdfError();
          }
          const pageCount = diskDoc.pages.length;
          if (pageCount > 0) {
            const items = Array.from({ length: pageCount }, (_, idx) => ({
              sourcePage: idx + 1,
              rotation: 0,
            }));
            return await organizePdfDiskSlicedEngine(readyFile, items, {
              onProgress: (pct, msg) =>
                onProgress?.(Math.min(98, 20 + Math.round((pct / 100) * 78)), msg),
            });
          }
        } catch (err) {
          if (isProcessingCancelledError(err)) throw err;
          // If structural XRef/Pages are unreadable or encrypted, fall through to OPFS Deep Visual Recovery
        }
      } else {
        onProgress?.(40, 'Reconstructing PDF page tree...');
        const { PDFDocument } = await getPdfLib();
        const bytes = await file.arrayBuffer();
        checkCancelled();
        try {
          const source = await PDFDocument.load(bytes, {
            ignoreEncryption: true,
            throwOnInvalidObject: false,
            updateMetadata: false,
          });
          const rebuilt = await PDFDocument.create();
          const copied = await rebuilt.copyPages(source, source.getPageIndices());
          copied.forEach((p) => rebuilt.addPage(p));
          checkCancelled();
          onProgress?.(92, 'Saving repaired PDF...');
          return await rebuilt.save({ useObjectStreams: true });
        } catch (err) {
          if (isProcessingCancelledError(err)) throw err;
          // fall through to streaming deep visual recovery
        }
      }
    }

    // Deep recovery: stream ONE page at a time through PDF.js -> Canvas -> StreamingPdf14ImageBuilder / OpfsStreamingPdf14ImageBuilder
    // Keeps peak RAM ~25 MB even on 500 MB–3 GB corrupted PDFs!
    checkCancelled();
    const pdfjsLib = await getPdfJs();
    const targetScale = isMob ? 1.35 : 1.65;
    const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
    const opfsBuilder = isHeavyFile ? new OpfsStreamingPdf14ImageBuilder(file.size) : null;
    const memBuilder = isHeavyFile ? null : new StreamingPdf14ImageBuilder();

    try {
      const numPages = pdf.numPages || 0;
      if (numPages === 0) throw new Error('No readable pages could be recovered from this PDF.');

      for (let i = 1; i <= numPages; i++) {
        checkCancelled();
        onProgress?.(
          Math.min(92, Math.round(10 + ((i - 1) / numPages) * 82)),
          `Deep recovering page ${i} of ${numPages}...`
        );
        const page = await pdf.getPage(i);
        const canvas = document.createElement('canvas');
        try {
          const vp1 = page.getViewport({ scale: 1 });
          const safeScale = clampCanvasScale(vp1.width, vp1.height, targetScale);
          const vp = page.getViewport({ scale: safeScale });
          const safeDims = clampCanvasDimensions(vp.width, vp.height, {
            maxPixels: isMob ? 6_000_000 : 12_000_000,
          });
          canvas.width = safeDims.width;
          canvas.height = safeDims.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas 2D context unavailable for page recovery.');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          const renderScaleX = canvas.width / Math.max(1, vp.width);
          const renderScaleY = canvas.height / Math.max(1, vp.height);
          if (Math.abs(renderScaleX - 1) > 0.01 || Math.abs(renderScaleY - 1) > 0.01) {
            ctx.scale(renderScaleX, renderScaleY);
          }
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          checkCancelled();

          const jpgBlob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.88);
          const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          if (opfsBuilder) {
            await opfsBuilder.addJpegPage(jpgBytes, canvas.width, canvas.height, vp1.width, vp1.height);
          } else if (memBuilder) {
            memBuilder.addJpegPage(jpgBytes, canvas.width, canvas.height, vp1.width, vp1.height);
          }
        } finally {
          releaseCanvas(canvas);
          cleanupPdfJsPage(page);
        }
        await yieldToMain();
      }

      checkCancelled();
      onProgress?.(96, 'Finalizing recovered PDF...');
      return opfsBuilder ? await opfsBuilder.finish() : memBuilder!.finish();
    } catch (err) {
      if (opfsBuilder) await opfsBuilder.abort();
      throw err;
    } finally {
      await cleanup();
    }
  } finally {
    unregisterCancel();
  }
}

// Lazy on-demand single-page renderer for PDF Reader (zero multi-page RAM accumulation)
export async function renderSinglePdfReaderPage(
  file: File,
  pageNumber: number,
  scale?: number
): Promise<string> {
  const pdfjsLib = await getPdfJs();
  const isMob = isLowMemoryMobileDevice();
  const desiredScale = scale ?? (isMob ? 1.1 : 1.35);
  const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
  try {
    const safePageNum = Math.max(1, Math.min(pageNumber, pdf.numPages || 1));
    const page = await pdf.getPage(safePageNum);
    const canvas = document.createElement('canvas');
    try {
      const vp1 = page.getViewport({ scale: 1 });
      const safeScale = clampCanvasScale(vp1.width, vp1.height, desiredScale);
      const vp = page.getViewport({ scale: safeScale });
      const safeDims = clampCanvasDimensions(vp.width, vp.height, {
        maxPixels: isMob ? 4_500_000 : 10_000_000,
      });
      canvas.width = safeDims.width;
      canvas.height = safeDims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context unavailable for PDF Reader.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const sx = canvas.width / Math.max(1, vp.width);
      const sy = canvas.height / Math.max(1, vp.height);
      if (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) {
        ctx.scale(sx, sy);
      }
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      return canvas.toDataURL('image/jpeg', 0.84);
    } finally {
      releaseCanvas(canvas);
      cleanupPdfJsPage(page);
    }
  } finally {
    await cleanup();
  }
}

// =========================================================================
// UTILITIES SUITE ADVANCED PROCESSORS (Search PDF, Color Picker, Share PDF)
// =========================================================================

// 52. Search PDF Page-by-Page (Streaming + Exact Case-Sensitive, Whole Word, Regex, Page Range & CSV/JSON/TXT Export)
export interface PdfSearchMatchItem {
  page: number;
  matchCount: number;
  snippets: string[];
}

export async function searchPdfAdvanced(
  file: File,
  options: {
    query: string;
    caseSensitive?: boolean;
    wholeWord?: boolean;
    useRegex?: boolean;
    pageRange?: string;
    contextChars?: number;
    outputFormat?: 'txt' | 'csv' | 'json';
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{
  totalMatches: number;
  pagesMatched: number;
  totalPagesScanned: number;
  matches: PdfSearchMatchItem[];
  reportText: string;
  blob: Blob;
  ext: string;
}> {
  const cleanQuery = options.query.trim();
  if (!cleanQuery) {
    throw new Error('Please enter a keyword, phrase, or pattern to search.');
  }

  let patternSource = options.useRegex
    ? cleanQuery
    : cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (options.wholeWord && !options.useRegex) {
    patternSource = `\\b${patternSource}\\b`;
  }

  const flags = options.caseSensitive ? 'g' : 'gi';
  let regex: RegExp;
  try {
    regex = new RegExp(patternSource, flags);
  } catch {
    throw new Error('Invalid Regular Expression pattern.');
  }

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const pdfjsLib = await getPdfJs();
    const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
    try {
      const totalPdfPages = pdf.numPages || 0;
      const pagesToScan = parsePageRangeList(options.pageRange, totalPdfPages);
      const ctxLen = Math.max(25, Math.min(180, options.contextChars ?? 65));
      const matches: PdfSearchMatchItem[] = [];
      let totalMatches = 0;

      for (let idx = 0; idx < pagesToScan.length; idx++) {
        checkCancelled();
        const pNum = pagesToScan[idx];
        const page = await pdf.getPage(pNum);
        let pageText = '';
        try {
          const tc = await page.getTextContent();
          pageText = (tc.items as Array<{ str?: string }>)
            .map((i) => i.str || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        } finally {
          cleanupPdfJsPage(page);
        }

        if (pageText) {
          regex.lastIndex = 0;
          const snippets: string[] = [];
          let pageCount = 0;
          let m: RegExpExecArray | null;
          const maxMatchesPerPage = 5000;
          while ((m = regex.exec(pageText)) !== null) {
            pageCount++;
            if (m[0].length === 0) {
              regex.lastIndex++;
              if (pageCount >= maxMatchesPerPage) break;
              continue;
            }
            if (snippets.length < 10) {
              const start = Math.max(0, m.index - ctxLen);
              const end = Math.min(pageText.length, m.index + m[0].length + ctxLen);
              const prefix = start > 0 ? '...' : '';
              const suffix = end < pageText.length ? '...' : '';
              snippets.push(`${prefix}${pageText.slice(start, end).trim()}${suffix}`);
            }
            if (pageCount >= maxMatchesPerPage) break;
          }

          if (pageCount > 0) {
            totalMatches += pageCount;
            matches.push({ page: pNum, matchCount: pageCount, snippets });
          }
        }

        if ((idx + 1) % 10 === 0 || idx + 1 === pagesToScan.length) {
          options.onProgress?.(
            Math.min(95, Math.round(((idx + 1) / Math.max(1, pagesToScan.length)) * 90)),
            `Scanning page ${pNum} (${idx + 1}/${pagesToScan.length})...`
          );
          await yieldToMain();
        }
      }

      const reportLines = [
        'SMART PDF STUDIO — SEARCH REPORT',
        '================================',
        `File: ${file.name}`,
        `Query: "${cleanQuery}" (${options.caseSensitive ? 'Case-Sensitive' : 'Case-Insensitive'}${options.wholeWord ? ', Whole Word' : ''}${options.useRegex ? ', Regex' : ''})`,
        `Pages Scanned: ${pagesToScan.length} of ${totalPdfPages}`,
        `Total Occurrences: ${totalMatches} across ${matches.length} page(s)`,
        '',
        ...matches.flatMap((pm) => [
          `--- Page ${pm.page} (${pm.matchCount} match${pm.matchCount > 1 ? 'es' : ''}) ---`,
          ...pm.snippets.map((s, idx) => `  ${idx + 1}. ${s}`),
          '',
        ]),
      ];
      if (matches.length === 0) {
        reportLines.push('No matching occurrences were found in the selected page range.');
      }
      const reportText = reportLines.join('\n');

      const outFmt = options.outputFormat || 'txt';
      let blob: Blob;
      if (outFmt === 'json') {
        blob = new Blob(
          [
            JSON.stringify(
              {
                file: file.name,
                query: cleanQuery,
                caseSensitive: !!options.caseSensitive,
                wholeWord: !!options.wholeWord,
                useRegex: !!options.useRegex,
                pagesScanned: pagesToScan.length,
                totalMatches,
                matches,
              },
              null,
              2
            ),
          ],
          { type: 'application/json;charset=utf-8' }
        );
      } else if (outFmt === 'csv') {
        const csvRows = [
          ['Page', 'Occurrences', 'Snippet'].join(','),
          ...matches.flatMap((pm) =>
            pm.snippets.map((s) =>
              [pm.page, pm.matchCount, `"${s.replace(/"/g, '""')}"`].join(',')
            )
          ),
        ];
        blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8' });
      } else {
        blob = new Blob([reportText], { type: 'text/plain;charset=utf-8' });
      }

      return {
        totalMatches,
        pagesMatched: matches.length,
        totalPagesScanned: pagesToScan.length,
        matches,
        reportText,
        blob,
        ext: outFmt,
      };
    } finally {
      await cleanup();
    }
  } finally {
    unregisterCancel();
  }
}

// 54. Share PDF Packet Preparation (Compression Level + Optional Cover Sheet Page + Cancel + Canvas Cleanup)
export async function prepareSharePdfPacket(
  file: File,
  options: {
    compressionLevel: 'none' | 'balanced' | 'maximum';
    prependCoverPage?: boolean;
    shareTitle?: string;
    shareNote?: string;
    senderName?: string;
  }
): Promise<Uint8Array> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const { PDFDocument } = await getPdfLib();
    let workingBytes: Uint8Array;
    if (options.compressionLevel === 'none') {
      workingBytes = new Uint8Array(await file.arrayBuffer());
    } else if (options.compressionLevel === 'maximum') {
      const compRes = await compressPdfAdvanced(file, {
        mode: 'raster-compress',
        quality: 0.55,
        dpi: 110,
        stripMetadata: true,
        stripAnnotations: true,
      });
      checkCancelled();
      workingBytes =
        compRes.bytes && compRes.bytes.byteLength > 0
          ? compRes.bytes
          : compRes.blob
          ? new Uint8Array(await compRes.blob.arrayBuffer())
          : new Uint8Array(await file.arrayBuffer());
    } else {
      workingBytes = await compressPdfFile(file);
    }

    checkCancelled();
    if (!options.prependCoverPage) {
      return workingBytes;
    }

    const targetPdf = await PDFDocument.load(workingBytes, { ignoreEncryption: true });
    const coverPdf = await PDFDocument.create();
    const page = coverPdf.addPage([595, 842]);

    // Render crisp 2x Unicode-safe cover sheet on Canvas so any script (English/Hindi/Emoji) renders cleanly
    const cw = 1190;
    const ch = 1684;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    let pngBytes: ArrayBuffer;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context unavailable for cover sheet.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);

      // Header accent bar
      ctx.fillStyle = '#072a66';
      ctx.fillRect(0, 0, cw, 220);

      ctx.fillStyle = '#93c5fd';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('SHARED DOCUMENT COVER SHEET', 96, 86);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 42px sans-serif';
      ctx.fillText((options.shareTitle || 'Shared Document Packet').slice(0, 48), 96, 154);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(`Source Document: ${file.name}`, 96, 320);

      ctx.fillStyle = '#475569';
      ctx.font = '22px sans-serif';
      ctx.fillText(
        `Prepared Date: ${new Date().toLocaleDateString()}   |   Attached Pages: ${targetPdf.getPageCount()}`,
        96,
        370
      );
      if (options.senderName?.trim()) {
        ctx.fillText(`Shared By: ${options.senderName.trim()}`, 96, 412);
      }

      // Note Card
      ctx.fillStyle = '#f4f7fd';
      ctx.fillRect(96, 480, cw - 192, 420);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(96, 480, cw - 192, 420);

      ctx.fillStyle = '#072a66';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('Recipient Message / Instructions:', 132, 540);

      ctx.fillStyle = '#1e293b';
      ctx.font = '24px sans-serif';
      const noteLines = wrapCanvasLines(
        ctx,
        options.shareNote?.trim() || 'Please review the attached PDF pages.',
        cw - 264
      );
      noteLines.slice(0, 8).forEach((ln: string, idx: number) => {
        ctx.fillText(ln, 132, 600 + idx * 36);
      });

      const pngBlob = await canvasToBlobAsync(canvas, 'image/png', 0.95);
      pngBytes = await pngBlob.arrayBuffer();
    } finally {
      releaseCanvas(canvas);
    }

    checkCancelled();
    const embedded = await coverPdf.embedPng(pngBytes);
    page.drawImage(embedded, { x: 0, y: 0, width: 595, height: 842 });

    const merged = await PDFDocument.create();
    const [coverCopied] = await merged.copyPages(coverPdf, [0]);
    merged.addPage(coverCopied);
    const existingPages = await merged.copyPages(targetPdf, targetPdf.getPageIndices());
    existingPages.forEach((p) => merged.addPage(p));
    return await merged.save({ useObjectStreams: true });
  } finally {
    unregisterCancel();
  }
}

// =========================================================================
// SECURITY SUITE ADVANCED PROCESSORS (Protect PDF, Unlock PDF, Sign PDF)
// =========================================================================

// 53. Real Protect PDF (Lazy-loaded Dedicated Security Engine + Single-Pass Isolated Worker + Disk-Backed Blob)
export async function protectPdfFile(
  file: File,
  options: ProtectPdfOptions
): Promise<{
  blob: Blob;
  algorithmUsed: 'aes-256' | 'rc4-128';
  savedDirectlyToDisk?: boolean;
  totalOutputBytes?: number;
}> {
  const { protectPdfFileEngine } = await import('./heavyEngines/securityEngine');
  return protectPdfFileEngine(file, options);
}

// 54. Real Unlock PDF (Lazy-loaded Dedicated Security Engine + Isolated Unlock Worker + 64 KB Streaming Rebuild)
export async function unlockPdfFile(
  file: File,
  options?: UnlockPdfOptions
): Promise<{
  blob: Blob;
  pagesUnlocked: number;
  usedRebuild: boolean;
  savedDirectlyToDisk?: boolean;
  totalOutputBytes?: number;
}> {
  const { unlockPdfFileEngine } = await import('./heavyEngines/securityEngine');
  return unlockPdfFileEngine(file, options);
}

// 55. Advanced Sign PDF Processor (Lazy-loaded Dedicated Heavy Sign Engine + Isolated Worker + 64 KB Range-Transport Fallback)
export async function signPdfFile(
  file: File,
  options: SignPdfOptions
): Promise<{ blob: Blob; pagesSigned: number; previewPage?: number }> {
  const { signPdfFileEngine } = await import('./heavyEngines/signEngine');
  return signPdfFileEngine(file, options);
}
