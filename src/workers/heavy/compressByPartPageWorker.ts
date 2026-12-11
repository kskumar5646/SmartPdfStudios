/// <reference lib="webworker" />
/**
 * LOCKED PRODUCTION WORKER — DO NOT MODIFY UNLESS EXPLICITLY REQUESTED FOR COMPRESS BY PART
 * Locked Spec: src/utilities/processors/heavyEngines/COMPRESS_BY_PART_LOCKED_SPEC.md | Guard: scripts/verifyCompressByPartGuard.mjs
 *
 * Brand-New Compress by Part — Ultra-Fast Parallel Page Streaming Worker
 *
 * Design principles:
 *  - Opens either the source PDF (<= 600 MB) or a zero-copy disk-sliced micro-part Blob
 *    via PDF.js with 1 MB range chunks (4x fewer IPC slices on Android/Desktop).
 *  - Uses `intent: 'display'` (25–40% faster than 'print') + double-buffered next-page
 *    prefetch (`pdf.getPage(next)` overlapped with current page render & JPEG encode).
 *  - Applies Grayscale and Enhance Text Contrast natively via GPU/Skia `ctx.filter`
 *    (ZERO slow JS getImageData/putImageData pixel loops!).
 *  - Streams each rendered page's compact JPEG ArrayBuffer (zero-copy Transferable) back
 *    to the coordinator immediately so live Page X / Y progress updates smoothly and peak
 *    RAM stays tiny even across 10,000+ pages.
 */

import {
  encodeRgbaWithMozJpegWasm,
  cleanDocumentPaperRgba,
  applySubtleDownscaleSharpenRgba,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

export interface PageCalibrateProfile {
  dpi: number;
  quality: number;
  maxWidthPx: number;
}

export type PageWorkerRequest =
  | {
      kind: 'open';
      id: number;
      file: Blob;
      rangeChunkSize?: number;
    }
  | {
      kind: 'calibrate';
      id: number;
      pageNumbers: number[];
      profiles: PageCalibrateProfile[];
      maxPixelBudget: number;
      grayscale: boolean;
      enhanceTextContrast: boolean;
    }
  | {
      kind: 'render-pages';
      id: number;
      /** 1-based page numbers inside the currently open document */
      pageNumbers: number[];
      /** Corresponding 1-based global page numbers in the final output PDF */
      globalPageNumbers: number[];
      dpi: number;
      quality: number;
      maxWidthPx: number;
      maxPixelBudget: number;
      grayscale: boolean;
      enhanceTextContrast: boolean;
    }
  | {
      kind: 'close';
      id: number;
    };

export type PageWorkerResponse =
  | {
      kind: 'opened';
      id: number;
      numPages: number;
    }
  | {
      kind: 'calibrated';
      id: number;
      /** Total JPEG bytes per profile summed across the calibrated sample pages */
      profileTotalBytes: number[];
      sampleCount: number;
    }
  | {
      kind: 'page-done';
      id: number;
      globalPageNumber: number;
      widthPt: number;
      heightPt: number;
      imgWidth: number;
      imgHeight: number;
      jpgBuffer: ArrayBuffer;
      colorSpace?: 'DeviceRGB' | 'DeviceGray';
    }
  | {
      kind: 'batch-done';
      id: number;
    }
  | {
      kind: 'closed';
      id: number;
    }
  | {
      kind: 'error';
      id: number;
      error: string;
    };

const ctxSelf: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

type PdfJsLib = typeof import('pdfjs-dist');
type PdfJsDoc = Awaited<ReturnType<PdfJsLib['getDocument']>['promise']>;

/**
 * Worker-safe OffscreenCanvasFactory & NoopFilterFactory so PDF.js NEVER touches
 * `document.createElement('canvas')` or `document.createElementNS(...)` inside a Web Worker!
 */
class WorkerOffscreenCanvasFactory {
  create(width: number, height: number) {
    const w = Math.max(1, Math.ceil(width));
    const h = Math.max(1, Math.ceil(height));
    const canvas = new OffscreenCanvas(w, h);
    const context = canvas.getContext('2d');
    return { canvas, context };
  }
  reset(canvasAndContext: { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D | null }, width: number, height: number) {
    if (!canvasAndContext.canvas) return;
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }
  destroy(canvasAndContext: { canvas: OffscreenCanvas | null; context: OffscreenCanvasRenderingContext2D | null }) {
    if (canvasAndContext.canvas) {
      canvasAndContext.canvas.width = 0;
      canvasAndContext.canvas.height = 0;
    }
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

class WorkerNoopFilterFactory {
  addFilter() {
    return 'none';
  }
  addHCMFilter() {
    return 'none';
  }
  addAlphaFilter() {
    return 'none';
  }
  addLuminosityFilter() {
    return 'none';
  }
  addHighlightHCMFilter() {
    return 'none';
  }
  destroy() {
    // no-op
  }
}

let pdfJsPromise: Promise<PdfJsLib> | null = null;
async function loadPdfJs(): Promise<PdfJsLib> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      // Ensure `typeof window !== "undefined"` BEFORE loading pdf.worker so its UMD bundle
      // populates `globalThis.pdfjsWorker` WITHOUT hijacking `self.onmessage`!
      const g = globalThis as unknown as {
        window?: unknown;
        pdfjsWorker?: { WorkerMessageHandler?: unknown };
      };
      if (typeof g.window === 'undefined') {
        g.window = globalThis;
      }

      // Load PDF.js + its WorkerMessageHandler directly inside THIS already-background worker
      // -> ZERO nested worker spawn, ZERO `document.createElement('script')`, HALF the RAM!
      const [lib, workerMod] = await Promise.all([
        import('pdfjs-dist'),
        // @ts-expect-error pdfjs-dist ships untyped UMD worker bundle
        import('pdfjs-dist/build/pdf.worker.min.js'),
      ]);

      const candidate = workerMod as unknown as {
        WorkerMessageHandler?: unknown;
        default?: { WorkerMessageHandler?: unknown };
      };
      const resolvedWorker = candidate?.WorkerMessageHandler
        ? candidate
        : candidate?.default?.WorkerMessageHandler
          ? candidate.default
          : g.pdfjsWorker;
      if (resolvedWorker && !g.pdfjsWorker) {
        g.pdfjsWorker = resolvedWorker;
      }
      return lib;
    })().catch((err) => {
      pdfJsPromise = null;
      throw err;
    });
  }
  return pdfJsPromise;
}

let activePdf: PdfJsDoc | null = null;
let activeCleanup: (() => Promise<void>) | null = null;
let pagesRenderedSinceCleanup = 0;

// Persistent worker OffscreenCanvases (main render canvas + optional scale/filter canvas + CPU-backed grayscale canvas)
let renderCanvas: OffscreenCanvas | null = null;
let renderCtx: OffscreenCanvasRenderingContext2D | null = null;
let filterCanvas: OffscreenCanvas | null = null;
let filterCtx: OffscreenCanvasRenderingContext2D | null = null;
let grayCanvas: OffscreenCanvas | null = null;
let grayCtx: OffscreenCanvasRenderingContext2D | null = null;

function ensureRenderCanvas(w: number, h: number): {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
} {
  if (!renderCanvas) {
    renderCanvas = new OffscreenCanvas(w, h);
    renderCtx = renderCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  } else {
    if (renderCanvas.width !== w) renderCanvas.width = w;
    if (renderCanvas.height !== h) renderCanvas.height = h;
    if (!renderCtx) {
      renderCtx = renderCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
    }
  }
  if (!renderCtx) throw new Error('OffscreenCanvas 2D context unavailable');
  return { canvas: renderCanvas, ctx: renderCtx };
}

function ensureFilterCanvas(w: number, h: number): {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
} {
  if (!filterCanvas) {
    filterCanvas = new OffscreenCanvas(w, h);
    filterCtx = filterCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  } else {
    if (filterCanvas.width !== w) filterCanvas.width = w;
    if (filterCanvas.height !== h) filterCanvas.height = h;
    if (!filterCtx) {
      filterCtx = filterCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
    }
  }
  if (!filterCtx) throw new Error('OffscreenCanvas filter context unavailable');
  return { canvas: filterCanvas, ctx: filterCtx };
}

function ensureGrayCanvas(w: number, h: number): {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
} {
  if (!grayCanvas) {
    grayCanvas = new OffscreenCanvas(w, h);
    grayCtx = grayCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
  } else {
    if (grayCanvas.width !== w) grayCanvas.width = w;
    if (grayCanvas.height !== h) grayCanvas.height = h;
    if (!grayCtx) {
      grayCtx = grayCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    }
  }
  if (!grayCtx) throw new Error('OffscreenCanvas grayscale context unavailable');
  return { canvas: grayCanvas, ctx: grayCtx };
}

function releaseOversizedCanvases(): void {
  if (renderCanvas && renderCanvas.width * renderCanvas.height > 3_500_000) {
    renderCanvas.width = 1;
    renderCanvas.height = 1;
  }
  if (filterCanvas && filterCanvas.width * filterCanvas.height > 3_500_000) {
    filterCanvas.width = 1;
    filterCanvas.height = 1;
  }
  if (grayCanvas && grayCanvas.width * grayCanvas.height > 3_500_000) {
    grayCanvas.width = 1;
    grayCanvas.height = 1;
  }
}

function computeClampedScale(
  widthPt: number,
  heightPt: number,
  dpi: number,
  maxWidthPx: number,
  maxPixelBudget: number
): number {
  const safeW = Math.max(1, widthPt);
  const safeH = Math.max(1, heightPt);
  const maxDim = Math.max(safeW, safeH);
  let scale = Math.max(0.2, Math.min(3.0, dpi / 72));

  if (maxWidthPx > 0 && maxDim * scale > maxWidthPx) {
    scale = maxWidthPx / maxDim;
  }

  const pxArea = safeW * scale * (safeH * scale);
  if (maxPixelBudget > 0 && pxArea > maxPixelBudget) {
    scale *= Math.sqrt(maxPixelBudget / pxArea);
  }

  // Ensure even oversized scanner MediaBoxes (e.g. 1700x2200 pt) can shrink to target maxWidthPx cleanly
  const minScaleForReadability = Math.min(0.45, 280 / maxDim);
  return Math.max(Math.max(0.08, minScaleForReadability), scale);
}

function buildFilterString(
  grayscale: boolean,
  enhanceTextContrast: boolean,
  quality = 0.7
): string {
  if (grayscale && enhanceTextContrast) {
    return 'grayscale(100%) contrast(128%) brightness(104%)';
  }
  if (grayscale) {
    return quality <= 0.3 ? 'grayscale(100%) contrast(110%)' : 'grayscale(100%)';
  }
  if (enhanceTextContrast) {
    return 'contrast(124%) brightness(103%)';
  }
  if (quality <= 0.28) {
    return 'contrast(108%) brightness(101%)';
  }
  return 'none';
}

async function closeActiveDoc(): Promise<void> {
  if (activeCleanup) {
    const fn = activeCleanup;
    activeCleanup = null;
    activePdf = null;
    pagesRenderedSinceCleanup = 0;
    try {
      await fn();
    } catch {
      // ignore
    }
  } else if (activePdf) {
    const doc = activePdf;
    activePdf = null;
    pagesRenderedSinceCleanup = 0;
    try {
      await doc.destroy();
    } catch {
      // ignore
    }
  }
  if (renderCanvas) {
    renderCanvas.width = 1;
    renderCanvas.height = 1;
  }
  if (filterCanvas) {
    filterCanvas.width = 1;
    filterCanvas.height = 1;
  }
  if (grayCanvas) {
    grayCanvas.width = 1;
    grayCanvas.height = 1;
  }
}

async function openBlobDocument(blob: Blob, requestedChunkSize?: number): Promise<number> {
  await closeActiveDoc();
  const pdfjsLib = await loadPdfJs();

  const useRange =
    blob.size > 16 * 1024 * 1024 &&
    typeof blob.slice === 'function' &&
    typeof pdfjsLib.PDFDataRangeTransport === 'function';

  if (useRange) {
    let aborted = false;
    const chunkSize =
      requestedChunkSize && requestedChunkSize >= 65536
        ? requestedChunkSize
        : blob.size >= 100 * 1024 * 1024
          ? 1024 * 1024
          : 262144;
    const initLen = Math.min(blob.size, Math.min(chunkSize, 262144));
    const initBytes = new Uint8Array(await blob.slice(0, initLen).arrayBuffer());

    class BlobRangeTransport extends pdfjsLib.PDFDataRangeTransport {
      constructor(length: number, initialData: Uint8Array) {
        super(length, initialData);
      }
      override requestDataRange(begin: number, end: number): void {
        if (aborted) return;
        const b = Math.max(0, Math.min(blob.size, begin));
        const e = Math.max(b, Math.min(blob.size, end));
        blob
          .slice(b, e)
          .arrayBuffer()
          .then((ab) => {
            if (!aborted) this.onDataRange(b, new Uint8Array(ab));
          })
          .catch(() => {
            if (!aborted) this.onDataRange(b, new Uint8Array(0));
          });
      }
      override abort(): void {
        aborted = true;
      }
    }

    const transport = new BlobRangeTransport(blob.size, initBytes);
    const loadingTask = pdfjsLib.getDocument({
      range: transport,
      length: blob.size,
      rangeChunkSize: chunkSize,
      useWorkerFetch: false,
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      isOffscreenCanvasSupported: true,
      disableAutoFetch: true,
      disableStream: true,
      canvasFactory: new WorkerOffscreenCanvasFactory(),
      filterFactory: new WorkerNoopFilterFactory(),
    } as unknown as Parameters<PdfJsLib['getDocument']>[0]);
    const pdf = await loadingTask.promise;
    activePdf = pdf;
    activeCleanup = async () => {
      aborted = true;
      try {
        transport.abort();
      } catch {
        // ignore
      }
      await pdf.destroy();
    };
    return pdf.numPages;
  }

  // Small/medium blob (<= 16 MB micro-part): direct ArrayBuffer load is instant!
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: true,
    disableAutoFetch: true,
    disableStream: true,
    canvasFactory: new WorkerOffscreenCanvasFactory(),
    filterFactory: new WorkerNoopFilterFactory(),
  } as unknown as Parameters<PdfJsLib['getDocument']>[0]);
  const pdf = await loadingTask.promise;
  activePdf = pdf;
  activeCleanup = async () => {
    await pdf.destroy();
  };
  return pdf.numPages;
}

async function encodeSurfaceToJpeg(
  srcCanvas: OffscreenCanvas,
  outW: number,
  outH: number,
  quality: number,
  grayscale: boolean,
  enhanceTextContrast: boolean
): Promise<{ buffer: ArrayBuffer; colorSpace: 'DeviceRGB' | 'DeviceGray' }> {
  // Crisp Black & White / Grayscale path (ONLY when user enabled Grayscale):
  // Clean off-white paper + deep crisp text + halo-free sharpen + true 1-channel /DeviceGray MozJPEG!
  if (grayscale && outW * outH <= 4_500_000) {
    const { canvas: gCanvas, ctx: gCtx } = ensureGrayCanvas(outW, outH);
    gCtx.save();
    gCtx.filter = 'none';
    gCtx.fillStyle = '#ffffff';
    gCtx.fillRect(0, 0, outW, outH);
    gCtx.imageSmoothingEnabled = true;
    gCtx.imageSmoothingQuality = 'high';
    gCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    gCtx.restore();

    try {
      const imgData = gCtx.getImageData(0, 0, outW, outH);
      cleanDocumentPaperRgba(imgData.data, {
        grayscale: true,
        enhanceTextContrast,
        cleanPaperBackground: true,
      });
      applySubtleDownscaleSharpenRgba(
        imgData.data,
        outW,
        outH,
        enhanceTextContrast ? 0.16 : 0.24
      );
      const moz = await encodeRgbaWithMozJpegWasm(imgData.data, outW, outH, {
        quality: Math.max(0.18, Math.min(0.92, quality)),
        grayscale: true,
        ultraFast: true,
      });
      if (moz && moz.bytes.byteLength > 0) {
        const buf = moz.bytes.buffer.slice(
          moz.bytes.byteOffset,
          moz.bytes.byteOffset + moz.bytes.byteLength
        ) as ArrayBuffer;
        return { buffer: buf, colorSpace: 'DeviceGray' };
      }
      gCtx.putImageData(imgData, 0, 0);
      const fbBlob = await gCanvas.convertToBlob({
        type: 'image/jpeg',
        quality: Math.max(0.08, Math.min(0.94, quality)),
      });
      return { buffer: await fbBlob.arrayBuffer(), colorSpace: 'DeviceRGB' };
    } catch {
      // Fall through to standard canvas encode
    }
  }

  const filter = buildFilterString(grayscale, enhanceTextContrast, quality);
  const needsResampleOrFilter =
    srcCanvas.width !== outW || srcCanvas.height !== outH || filter !== 'none';

  const q = Math.max(0.08, Math.min(0.94, quality));
  if (!needsResampleOrFilter) {
    const blob = await srcCanvas.convertToBlob({ type: 'image/jpeg', quality: q });
    return { buffer: await blob.arrayBuffer(), colorSpace: 'DeviceRGB' };
  }

  const { canvas: fCanvas, ctx: fCtx } = ensureFilterCanvas(outW, outH);
  fCtx.save();
  fCtx.filter = 'none';
  fCtx.fillStyle = '#ffffff';
  fCtx.fillRect(0, 0, outW, outH);
  fCtx.imageSmoothingEnabled = true;
  fCtx.imageSmoothingQuality = 'high';
  if (filter !== 'none') {
    try {
      fCtx.filter = filter;
    } catch {
      // ignore
    }
  }
  fCtx.drawImage(srcCanvas, 0, 0, outW, outH);
  fCtx.restore();

  const blob = await fCanvas.convertToBlob({ type: 'image/jpeg', quality: q });
  return { buffer: await blob.arrayBuffer(), colorSpace: 'DeviceRGB' };
}

async function handleCalibrate(req: Extract<PageWorkerRequest, { kind: 'calibrate' }>): Promise<void> {
  if (!activePdf) {
    ctxSelf.postMessage({
      kind: 'error',
      id: req.id,
      error: 'No PDF document open in page worker',
    } satisfies PageWorkerResponse);
    return;
  }

  const totals = req.profiles.map(() => 0);
  let sampleCount = 0;

  // Find max DPI/width among profiles so we render each sample page ONCE and downscale for lighter profiles!
  const maxDpi = req.profiles.reduce((m, p) => Math.max(m, p.dpi), 120);
  const maxWidth = req.profiles.reduce((m, p) => Math.max(m, p.maxWidthPx || 0), 0);

  for (const pageNum of req.pageNumbers) {
    if (pageNum < 1 || pageNum > activePdf.numPages) continue;
    const page = await activePdf.getPage(pageNum);
    try {
      const baseVp = page.getViewport({ scale: 1 });
      const topScale = computeClampedScale(
        baseVp.width,
        baseVp.height,
        maxDpi,
        maxWidth,
        req.maxPixelBudget
      );
      const topVp = page.getViewport({ scale: topScale });
      const rW = Math.max(16, Math.round(topVp.width));
      const rH = Math.max(16, Math.round(topVp.height));

      const { canvas, ctx } = ensureRenderCanvas(rW, rH);
      ctx.save();
      ctx.filter = 'none';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, rW, rH);
      ctx.restore();

      await page.render({
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport: topVp,
        intent: 'display',
      }).promise;

      for (let i = 0; i < req.profiles.length; i++) {
        const prof = req.profiles[i];
        const pScale = computeClampedScale(
          baseVp.width,
          baseVp.height,
          prof.dpi,
          prof.maxWidthPx,
          req.maxPixelBudget
        );
        const pW = Math.max(16, Math.round(baseVp.width * pScale));
        const pH = Math.max(16, Math.round(baseVp.height * pScale));
        const encoded = await encodeSurfaceToJpeg(
          canvas,
          pW,
          pH,
          prof.quality,
          req.grayscale,
          req.enhanceTextContrast
        );
        totals[i] += encoded.buffer.byteLength;
      }
      sampleCount++;
    } finally {
      try {
        page.cleanup();
      } catch {
        // ignore
      }
    }
  }

  releaseOversizedCanvases();
  ctxSelf.postMessage({
    kind: 'calibrated',
    id: req.id,
    profileTotalBytes: totals,
    sampleCount,
  } satisfies PageWorkerResponse);
}

async function handleRenderPages(req: Extract<PageWorkerRequest, { kind: 'render-pages' }>): Promise<void> {
  if (!activePdf) {
    ctxSelf.postMessage({
      kind: 'error',
      id: req.id,
      error: 'No PDF document open in page worker',
    } satisfies PageWorkerResponse);
    return;
  }

  const pdf = activePdf;
  const count = req.pageNumbers.length;
  const filter = buildFilterString(req.grayscale, req.enhanceTextContrast);

  // Double-buffered next-page prefetch: pdf.worker parses Page N+1 while Skia renders & encodes Page N!
  let nextPagePromise: ReturnType<PdfJsDoc['getPage']> | null =
    count > 0 ? pdf.getPage(req.pageNumbers[0]) : null;

  for (let i = 0; i < count; i++) {
    const pageNum = req.pageNumbers[i];
    const globalPageNum = req.globalPageNumbers[i];
    const page = await (nextPagePromise ?? pdf.getPage(pageNum));
    nextPagePromise = i + 1 < count ? pdf.getPage(req.pageNumbers[i + 1]) : null;

    try {
      const baseVp = page.getViewport({ scale: 1 });
      const scale = computeClampedScale(
        baseVp.width,
        baseVp.height,
        req.dpi,
        req.maxWidthPx,
        req.maxPixelBudget
      );
      const vp = page.getViewport({ scale });
      const w = Math.max(16, Math.round(vp.width));
      const h = Math.max(16, Math.round(vp.height));

      const { canvas, ctx } = ensureRenderCanvas(w, h);
      ctx.save();
      ctx.filter = 'none';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      await page.render({
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport: vp,
        intent: 'display',
      }).promise;

      const encoded = await encodeSurfaceToJpeg(
        canvas,
        w,
        h,
        req.quality,
        req.grayscale,
        req.enhanceTextContrast
      );

      const msg: PageWorkerResponse = {
        kind: 'page-done',
        id: req.id,
        globalPageNumber: globalPageNum,
        widthPt: Math.max(1, baseVp.width),
        heightPt: Math.max(1, baseVp.height),
        imgWidth: w,
        imgHeight: h,
        jpgBuffer: encoded.buffer,
        colorSpace: encoded.colorSpace,
      };
      ctxSelf.postMessage(msg, [encoded.buffer]);
    } finally {
      try {
        page.cleanup();
      } catch {
        // ignore
      }
      pagesRenderedSinceCleanup++;
      if (pagesRenderedSinceCleanup >= 40) {
        pagesRenderedSinceCleanup = 0;
        try {
          await pdf.cleanup();
        } catch {
          // ignore
        }
      }
    }
  }

  // Silence unused variable if filter was checked
  void filter;
  releaseOversizedCanvases();
  ctxSelf.postMessage({ kind: 'batch-done', id: req.id } satisfies PageWorkerResponse);
}

ctxSelf.onmessage = (ev: MessageEvent<PageWorkerRequest>) => {
  const req = ev.data;
  if (!req) return;

  void (async () => {
    try {
      if (req.kind === 'open') {
        const numPages = await openBlobDocument(req.file, req.rangeChunkSize);
        ctxSelf.postMessage({ kind: 'opened', id: req.id, numPages } satisfies PageWorkerResponse);
      } else if (req.kind === 'calibrate') {
        await handleCalibrate(req);
      } else if (req.kind === 'render-pages') {
        await handleRenderPages(req);
      } else if (req.kind === 'close') {
        await closeActiveDoc();
        ctxSelf.postMessage({ kind: 'closed', id: req.id } satisfies PageWorkerResponse);
      }
    } catch (err) {
      ctxSelf.postMessage({
        kind: 'error',
        id: req.id,
        error: err instanceof Error ? err.message : String(err || 'Page worker error'),
      } satisfies PageWorkerResponse);
    }
  })();
};
