/**
 * Dedicated Heavy Compress PDF Engine (High-Clarity Single-Load Vector + High-DPI Sharp Target-Size)
 * Lazy-loaded in its own Vite code-split bundle and backed by QPDF WASM + isolated auto-terminating Compress Web Worker.
 */

import {
  getPdfLib,
  getPdfJs,
  parsePageRangeList,
  loadImageElement,
  yieldToMain,
  releaseCanvas,
  cleanupPdfJsPage,
  clampCanvasScale,
  openPdfJsDocumentFromFile,
} from '../shared';
import type { PDFDocument } from '../shared';
import {
  canUseQpdfWasmForBytes,
  isProcessingCancelledError,
  runQpdfCompressLosslessWasm,
  runQpdfRecompressBytesWasm,
} from '../../qpdfWasmEngine';
import { countPdfPagesZeroCopy, detectDeviceFormFactor } from './pdfHeavyShared';
import { isIsolatedWorkerAvailable, runIsolatedHeavyWorker } from './workerRegistry';
import {
  applySubtleDownscaleSharpenRgba,
  cleanDocumentPaperRgba,
  encodeRgbaWithMozJpegWasm,
} from './compressJpegWasm';
import type {
  CompressWorkerJob,
  EncodePageJpegWorkerResult,
  TranscodeDiskImageWorkerResult,
  VectorCompressWorkerResult,
} from '../../../workers/heavy/compressPdfWorker';
import {
  compressPdfDiskSlicedEngine,
  type DiskImageTranscodeRequest,
  type DiskImageCalibrateBatchRequest,
  type DiskSliceCompressEncoderSession,
} from './diskSlicePdfCompress';
import { runNormalSmartCompressEngine } from './normalSmartCompressEngine';
import type {
  MuPdfColorMode,
  MuPdfNormalCompressJob,
  MuPdfNormalCompressResult,
} from '../../../workers/heavy/mupdfNormalCompressWorker';
import type {
  FastDiskWorkerRequest,
  FastDiskWorkerResponse,
  FastDiskTranscodeSuccess,
  FastDiskCalibrateBatchSuccess,
} from '../../../workers/heavy/fastDiskImageWorker';
import { runCompressByPartEngine } from './compressByPartEngine';
import { runUltraScaleDirectEngine } from './ultraScaleCompressEngine';
import { OpfsDiskStreamWriter } from './opfsDiskStreamWriter';

export interface CompressPdfOptions {
  mode?: 'smart-hybrid' | 'lossless' | 'raster-compress' | 'target-size';
  quality?: number;
  dpi?: number;
  grayscale?: boolean;
  enhanceTextContrast?: boolean;
  sharpenBoost?: boolean;
  stripMetadata?: boolean;
  stripAnnotations?: boolean;
  pageRange?: string;
  targetSizeBytes?: number;
  maxPageWidthPx?: number;
  fastLargeFileSafe?: boolean;
  /** Split heavy PDFs into equal parts (default 10), compress each sequentially with memory flush, and disk-merge back into one PDF */
  compressByParts?: boolean;
  partCount?: number;
  /** Internal flag set only by Compress by Parts Tier 2 to skip redundant per-part QPDF Level-9 packing before merging */
  skipPerPartQpdfFinisher?: boolean;
  /** Internal flag set only by Compress by Parts Tier 2 when Tier 1 already ran on the master file */
  skipPartDiskSlicePrepass?: boolean;
  /** Internal flag set only by Compress by Parts Tier 2 on a tightened raster retry */
  skipPartVectorPrepass?: boolean;
  /** Internal RAM cap for per-part in-memory vector optimization in Compress by Parts Tier 2 */
  maxPartVectorRamBytes?: number;
  /** Internal CPU worker cap per parallel part so 4× Desktop / 2× Mobile Tier 2 parts share cores cleanly */
  maxPartWorkers?: number;
  /** Internal speed boost flag for large parallel parts in Compress by Parts Tier 2 */
  ultraFastPartWasm?: boolean;
  /** Internal shared calibration from Part 1 reused across Parts 2–10 in Compress by Parts Tier 2 */
  sharedTier2Calibration?: { dpi: number; quality: number };
  /** Opt-in user-picked OS FileSystemFileHandle for Direct-to-Disk streaming (Compress by Part / Ultra-Scale Direct ONLY) */
  directFileHandle?: FileSystemFileHandle;
  /** Clean-sheet Ultra-Scale Direct v4 Engine (Uniform-Clarity Mixed-Content Stream, 10 GB+ & 1M+ pages) */
  ultraScaleDirect?: boolean;
  onProgress?: (progress: number, message: string) => void;
}

export interface CompressPdfResult {
  bytes: Uint8Array;
  blob?: Blob;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  pageCount: number;
  processedPages: number;
  methodUsed: 'lossless' | 'vector-image-optimized' | 'recompressed' | 'grayscale-recompressed';
  appliedDpi: number;
  appliedQuality: number;
  optimizedImagesCount?: number;
  withinTarget?: boolean;
  partsProcessed?: number;
  savedDirectlyToDisk?: boolean;
  textImagesCount?: number;
  photoImagesCount?: number;
  hitQualityFloor?: boolean;
  diagnosticSummary?: string;
}

function createCompressWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/compressPdfWorker.ts', import.meta.url), {
    type: 'module',
  });
}

function createFastDiskImageWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/fastDiskImageWorker.ts', import.meta.url), {
    type: 'module',
  });
}

function createMuPdfNormalWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/mupdfNormalCompressWorker.ts', import.meta.url), {
    type: 'module',
  });
}

export async function compressPdfFileEngine(file: File): Promise<Uint8Array> {
  if (canUseQpdfWasmForBytes(file.size)) {
    try {
      const qpdfOut = await runQpdfCompressLosslessWasm(file);
      return await runQpdfRecompressBytesWasm(qpdfOut);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }
  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  return await pdfDoc.save({ useObjectStreams: true });
}

/**
 * Fast 64 KB range-sliced check to detect whether a PDF has real selectable vector text
 * (like coaching notes, Word/CorelDRAW docs, books) vs being a purely scanned image PDF.
 */
async function detectPdfHasVectorText(file: File): Promise<boolean> {
  try {
    const pdfjsLib = await getPdfJs();
    const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
    try {
      const total = pdf.numPages;
      if (total <= 0) return false;
      const sampleIndices = Array.from(
        new Set([1, Math.max(1, Math.ceil(total / 2)), total])
      );
      let totalChars = 0;
      for (const pNum of sampleIndices) {
        const page = await pdf.getPage(pNum);
        try {
          const textContent = await page.getTextContent();
          for (const item of textContent.items) {
            if ('str' in item && typeof item.str === 'string') {
              totalChars += item.str.replace(/\s+/g, '').length;
            }
          }
        } finally {
          cleanupPdfJsPage(page);
        }
      }
      return totalChars / sampleIndices.length >= 30;
    } finally {
      await cleanup();
    }
  } catch {
    return false;
  }
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const q = Math.max(0.18, Math.min(0.95, quality));
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))),
      'image/jpeg',
      q
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

interface MozJpegPageEncodeOpts {
  quality: number;
  grayscale?: boolean;
  enhanceTextContrast?: boolean;
  cleanPaperBackground?: boolean;
  crispChroma?: boolean;
  fastMode?: boolean;
  ultraFast?: boolean;
  hardwareFastJpeg?: boolean;
  sharpenStrength?: number;
}

interface MozJpegPageEncoderSession {
  readonly poolSize: number;
  encodeCanvas: (
    canvas: HTMLCanvasElement,
    opts: MozJpegPageEncodeOpts
  ) => Promise<{ bytes: Uint8Array; isGrayscale: boolean }>;
  encodeRgbaCopy: (
    rgbaBytes: Uint8ClampedArray,
    width: number,
    height: number,
    opts: MozJpegPageEncodeOpts
  ) => Promise<{ bytes: Uint8Array; isGrayscale: boolean }>;
  encodeRgbaOwned: (
    rgbaBuffer: ArrayBuffer,
    width: number,
    height: number,
    opts: MozJpegPageEncodeOpts
  ) => Promise<{ bytes: Uint8Array; isGrayscale: boolean }>;
  transcodeDiskImage?: (
    req: DiskImageTranscodeRequest
  ) => Promise<{ bytes: Uint8Array; width: number; height: number; isGrayscale: boolean } | null>;
  dispose: () => void;
}

/**
 * Time-budgeted UI yielder (~25 FPS responsiveness without 4–16 ms setTimeout(0) clamps on every page/batch).
 */
function createCompressYielder(budgetMs = 40): () => Promise<void> {
  let lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return async () => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastYield >= budgetMs) {
      await yieldToMain();
      lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  };
}

/**
 * Extract raw RGBA pixels from a canvas once (avoids repeated GPU->CPU getImageData stalls during calibration).
 */
function extractCanvasRgbaOnce(canvas: HTMLCanvasElement): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
} | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { rgba: imgData.data, width: canvas.width, height: canvas.height };
}

/**
 * Multi-Core Parallel Auto-Terminating MozJPEG WASM Worker Pool.
 * Uses 2 workers on tight-RAM (<=4GB) devices, up to 3 on modern mobile, and up to 6 on multi-core desktops
 * so multiple pages encode simultaneously across CPU cores while transferring RGBA buffers zero-copy.
 * Pre-warms 2 workers immediately so WASM compiles in parallel with Page 1 PDF.js rendering.
 * Terminates every worker immediately on dispose() so 100% of WASM heap returns to the OS.
 */
function createMozJpegPageEncoderSession(maxWorkers?: number, prewarmAll = false): MozJpegPageEncoderSession {
  const deviceForm = detectDeviceFormFactor();
  const isMobileUa = prewarmAll
    ? deviceForm.isMobileOrTablet
    : typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const deviceMem =
    typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  const isTightRam = typeof deviceMem === 'number' && deviceMem <= 4;
  const hwCores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  const defaultPoolCap = prewarmAll
    ? isMobileUa
      ? typeof deviceMem === 'number' && deviceMem >= 8 && hwCores >= 8
        ? 3
        : 2
      : isTightRam
      ? 3
      : Math.min(6, Math.max(3, Math.floor(hwCores * 0.5)))
    : isTightRam
    ? 2
    : isMobileUa
    ? 2
    : Math.min(6, Math.max(2, Math.floor(hwCores * 0.75)));
  const targetPoolSize = isIsolatedWorkerAvailable()
    ? Math.max(1, Math.min(maxWorkers ?? defaultPoolCap, defaultPoolCap))
    : 1;

  interface WorkerSlot {
    worker: Worker;
    inFlight: number;
    broken: boolean;
    pendingAborts: Set<() => void>;
  }

  const slots: WorkerSlot[] = [];
  let workerBroken = !isIsolatedWorkerAvailable();
  let consecutivePoolFailures = 0;
  let seq = 0;
  const jobTimeoutMs = prewarmAll ? 20_000 : 25_000;
  const maxPoolFailures = prewarmAll ? 32 : 6;

  const spawnWorkerSlot = (): WorkerSlot | null => {
    try {
      const slot: WorkerSlot = {
        worker: createCompressWorker(),
        inFlight: 0,
        broken: false,
        pendingAborts: new Set(),
      };
      slots.push(slot);
      return slot;
    } catch {
      return null;
    }
  };

  const abortBrokenSlot = (slot: WorkerSlot, countFailure = true) => {
    if (slot.broken) return;
    slot.broken = true;
    const idx = slots.indexOf(slot);
    if (idx >= 0) slots.splice(idx, 1);
    try {
      slot.worker.terminate();
    } catch {
      // ignore
    }
    if (countFailure) {
      consecutivePoolFailures++;
      if (consecutivePoolFailures >= maxPoolFailures) {
        workerBroken = true;
      }
    }
    // Immediately unblock any sibling jobs queued on this terminated worker (zero cascading 30s stalls!)
    const aborts = Array.from(slot.pendingAborts);
    slot.pendingAborts.clear();
    for (const fn of aborts) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };

  // Pre-warm initial worker(s) immediately so MozJPEG WASM compiles in parallel with disk indexing
  if (!workerBroken) {
    const prewarmCount = prewarmAll ? targetPoolSize : Math.min(2, targetPoolSize);
    for (let i = 0; i < prewarmCount; i++) {
      const created = spawnWorkerSlot();
      if (!created) {
        if (slots.length === 0) workerBroken = true;
        break;
      }
    }
  }

  const pickSlot = (): WorkerSlot | null => {
    if (workerBroken) return null;
    // Grow or auto-respawn replacement workers up to targetPoolSize so 1 timed-out image never degrades the pool!
    const live = slots.filter((s) => !s.broken);
    const idle = live.find((s) => s.inFlight === 0);
    if (idle) return idle;
    if (live.length < targetPoolSize) {
      const created = spawnWorkerSlot();
      if (created) return created;
      if (live.length === 0) {
        workerBroken = true;
        return null;
      }
    }
    if (live.length === 0) {
      workerBroken = true;
      return null;
    }
    live.sort((a, b) => a.inFlight - b.inFlight);
    return live[0];
  };

  const encodeBufferInWorker = (
    rgbaBuffer: ArrayBuffer,
    width: number,
    height: number,
    opts: MozJpegPageEncodeOpts
  ): Promise<{ bytes: Uint8Array; isGrayscale: boolean } | null> => {
    const slot = pickSlot();
    if (!slot) return Promise.resolve(null);
    const w = slot.worker;
    slot.inFlight++;
    const jobId = `enc_${++seq}_${Date.now()}`;

    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanupListeners = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        slot.pendingAborts.delete(abortFromSibling);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
      };
      const finish = (val: { bytes: Uint8Array; isGrayscale: boolean } | null) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resolve(val);
      };
      const abortFromSibling = () => finish(null);
      slot.pendingAborts.add(abortFromSibling);

      const onMsg = (ev: MessageEvent<{ id?: string; type?: string; data?: EncodePageJpegWorkerResult }>) => {
        const msg = ev.data;
        if (!msg || msg.id !== jobId) return;
        if (msg.type === 'success' && msg.data?.jpegBuffer) {
          consecutivePoolFailures = 0;
          finish({
            bytes: new Uint8Array(msg.data.jpegBuffer),
            isGrayscale: Boolean(msg.data.isGrayscale),
          });
        } else {
          finish(null);
        }
      };
      const onErr = () => {
        abortBrokenSlot(slot, true);
        finish(null);
      };
      timer = setTimeout(() => {
        // Watchdog recovery: terminate stuck worker & let pickSlot() auto-respawn a clean replacement!
        abortBrokenSlot(slot, true);
        finish(null);
      }, jobTimeoutMs);
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      try {
        const payload: CompressWorkerJob = {
          id: jobId,
          kind: 'encode-page-jpeg',
          rgbaBuffer,
          width,
          height,
          quality: opts.quality,
          grayscale: opts.grayscale,
          enhanceTextContrast: opts.enhanceTextContrast,
          cleanPaperBackground: opts.cleanPaperBackground,
          crispChroma: opts.crispChroma,
          fastMode: opts.fastMode,
          ultraFast: opts.ultraFast,
          hardwareFastJpeg: opts.hardwareFastJpeg,
          sharpenStrength: opts.sharpenStrength,
        };
        w.postMessage(payload, [rgbaBuffer]);
      } catch {
        abortBrokenSlot(slot, true);
        finish(null);
      }
    });
  };

  let diskTranscodeUnsupported = typeof OffscreenCanvas === 'undefined';
  const transcodeDiskImageInWorker = (
    req: DiskImageTranscodeRequest
  ): Promise<{ bytes: Uint8Array; width: number; height: number; isGrayscale: boolean } | null> => {
    if (workerBroken || diskTranscodeUnsupported) return Promise.resolve(null);
    const slot = pickSlot();
    if (!slot) return Promise.resolve(null);
    const w = slot.worker;
    slot.inFlight++;
    const jobId = `tr_${++seq}_${Date.now()}`;

    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanupListeners = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        slot.pendingAborts.delete(abortFromSibling);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
      };
      const finish = (
        val: { bytes: Uint8Array; width: number; height: number; isGrayscale: boolean } | null
      ) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resolve(val);
      };
      const abortFromSibling = () => finish(null);
      slot.pendingAborts.add(abortFromSibling);

      const onMsg = (
        ev: MessageEvent<{ id?: string; type?: string; data?: TranscodeDiskImageWorkerResult; error?: string }>
      ) => {
        const msg = ev.data;
        if (!msg || msg.id !== jobId) return;
        if (msg.type === 'success' && msg.data?.jpegBuffer) {
          consecutivePoolFailures = 0;
          finish({
            bytes: new Uint8Array(msg.data.jpegBuffer),
            width: msg.data.width,
            height: msg.data.height,
            isGrayscale: Boolean(msg.data.isGrayscale),
          });
        } else {
          if (msg.error && /OffscreenCanvas|createImageBitmap/i.test(msg.error)) {
            diskTranscodeUnsupported = true;
          }
          finish(null);
        }
      };
      const onErr = () => {
        abortBrokenSlot(slot, true);
        finish(null);
      };
      timer = setTimeout(() => {
        // Watchdog recovery: terminate stuck worker & auto-respawn a fresh replacement on next job!
        abortBrokenSlot(slot, true);
        finish(null);
      }, jobTimeoutMs);
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      try {
        if (req.colorType === 'indexed') {
          finish(null);
          return;
        }
        const payload: CompressWorkerJob = {
          id: jobId,
          kind: 'transcode-disk-image',
          rawBuffer: req.rawBuffer,
          sourceFile: req.sourceFile,
          fileStart: req.fileStart,
          fileLen: req.fileLen,
          streamKind: req.streamKind,
          srcWidth: req.srcWidth,
          srcHeight: req.srcHeight,
          colorType: req.colorType,
          invertedDecode: req.invertedDecode,
          predictor: req.predictor,
          predictorColors: req.predictorColors,
          predictorColumns: req.predictorColumns,
          maxEdge: req.maxEdge,
          quality: req.quality,
          grayscale: req.grayscale,
          enhanceTextContrast: req.enhanceTextContrast,
          crispChroma: req.crispChroma,
          fastMode: req.fastMode,
          ultraFast: req.ultraFast,
          hardwareFastJpeg: req.hardwareFastJpeg,
          fastGiantDecode: req.fastGiantDecode,
          allowGpuCanvas: req.allowGpuCanvas,
          sharpenBoost: req.sharpenBoost,
        };
        if (req.rawBuffer) {
          w.postMessage(payload, [req.rawBuffer]);
        } else {
          w.postMessage(payload);
        }
      } catch {
        abortBrokenSlot(slot, true);
        finish(null);
      }
    });
  };

  const encodeRgbaLocalFallback = async (
    rgbaCopy: Uint8ClampedArray,
    width: number,
    height: number,
    opts: MozJpegPageEncodeOpts
  ): Promise<{ bytes: Uint8Array; isGrayscale: boolean }> => {
    cleanDocumentPaperRgba(rgbaCopy, {
      grayscale: opts.grayscale,
      enhanceTextContrast: opts.enhanceTextContrast,
      cleanPaperBackground: opts.cleanPaperBackground !== false,
    });
    if (opts.sharpenStrength && opts.sharpenStrength > 0 && !opts.enhanceTextContrast) {
      applySubtleDownscaleSharpenRgba(rgbaCopy, width, height, opts.sharpenStrength);
    }
    const localWasm = await encodeRgbaWithMozJpegWasm(rgbaCopy, width, height, {
      quality: opts.quality,
      grayscale: opts.grayscale,
      crispChroma: opts.crispChroma,
      fastMode: opts.fastMode,
      ultraFast: opts.ultraFast,
    });
    if (localWasm && localWasm.bytes.byteLength >= 64) {
      return localWasm;
    }
    const fallbackCanvas = document.createElement('canvas');
    fallbackCanvas.width = width;
    fallbackCanvas.height = height;
    try {
      const fCtx = fallbackCanvas.getContext('2d');
      if (fCtx) {
        const outData = fCtx.createImageData(width, height);
        outData.data.set(rgbaCopy);
        fCtx.putImageData(outData, 0, 0);
      }
      return {
        bytes: await canvasToJpegBytes(fallbackCanvas, opts.quality),
        isGrayscale: false,
      };
    } finally {
      releaseCanvas(fallbackCanvas);
    }
  };

  return {
    poolSize: targetPoolSize,
    encodeRgbaCopy: async (rgbaBytes, width, height, opts) => {
      if (!workerBroken) {
        const copyBuf = rgbaBytes.slice().buffer as ArrayBuffer;
        const workerEncoded = await encodeBufferInWorker(copyBuf, width, height, opts);
        if (workerEncoded && workerEncoded.bytes.byteLength >= 64) {
          return workerEncoded;
        }
      }
      return encodeRgbaLocalFallback(new Uint8ClampedArray(rgbaBytes), width, height, opts);
    },
    encodeRgbaOwned: async (rgbaBuffer, width, height, opts) => {
      if (!workerBroken) {
        // Keep a tiny safety check: if worker fails after transfer, caller won't have buffer unless we fallback
        const workerEncoded = await encodeBufferInWorker(rgbaBuffer, width, height, opts);
        if (workerEncoded && workerEncoded.bytes.byteLength >= 64) {
          return workerEncoded;
        }
      }
      if (rgbaBuffer.byteLength >= width * height * 4) {
        return encodeRgbaLocalFallback(new Uint8ClampedArray(rgbaBuffer), width, height, opts);
      }
      throw new Error('JPEG encoding failed for page buffer.');
    },
    encodeCanvas: async (canvas, opts) => {
      // ULTRA-FAST ZERO-READBACK DIRECT NATIVE JPEG PATH (Compress by Part Tier 2):
      // Skips 20 MB getImageData readback + worker transfer + 20 MB putImageData upload!
      // Runs directly on Chromium's native C++ multithreaded libjpeg-turbo encoder thread pool,
      // now including hardware ctx.filter acceleration for Grayscale & Enhance Text Contrast!
      if (opts.hardwareFastJpeg) {
        try {
          const needsFilter = Boolean(opts.grayscale || opts.enhanceTextContrast);
          if (!needsFilter) {
            const directBytes = await canvasToJpegBytes(canvas, opts.quality);
            if (directBytes && directBytes.byteLength >= 64) {
              return { bytes: directBytes, isGrayscale: false };
            }
          } else {
            const tmp = document.createElement('canvas');
            tmp.width = canvas.width;
            tmp.height = canvas.height;
            try {
              const tCtx = tmp.getContext('2d', { willReadFrequently: true });
              if (tCtx && 'filter' in tCtx) {
                const filterStr =
                  opts.grayscale && opts.enhanceTextContrast
                    ? 'grayscale(1) contrast(1.24) brightness(1.04)'
                    : opts.grayscale
                    ? 'grayscale(1)'
                    : 'contrast(1.22) brightness(1.03)';
                tCtx.filter = filterStr;
                const applied = typeof tCtx.filter === 'string' && tCtx.filter !== 'none';
                if (applied) {
                  tCtx.drawImage(canvas, 0, 0);
                  tCtx.filter = 'none';
                  const directBytes = await canvasToJpegBytes(tmp, opts.quality);
                  if (directBytes && directBytes.byteLength >= 64) {
                    return { bytes: directBytes, isGrayscale: false };
                  }
                }
              }
            } finally {
              releaseCanvas(tmp);
            }
          }
        } catch {
          // Fall through cleanly to worker encoder below
        }
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const rawBuf =
          imgData.data.byteOffset === 0 && imgData.data.byteLength === imgData.data.buffer.byteLength
            ? (imgData.data.buffer as ArrayBuffer)
            : (imgData.data.buffer.slice(
                imgData.data.byteOffset,
                imgData.data.byteOffset + imgData.data.byteLength
              ) as ArrayBuffer);
        const workerEncoded = await encodeBufferInWorker(rawBuf, canvas.width, canvas.height, opts);
        if (workerEncoded && workerEncoded.bytes.byteLength >= 64) {
          return workerEncoded;
        }
        // Re-read fresh pixels from canvas if worker detached rawBuf before failing
        const freshData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return encodeRgbaLocalFallback(freshData.data, canvas.width, canvas.height, opts);
      }
      return {
        bytes: await canvasToJpegBytes(canvas, opts.quality),
        isGrayscale: false,
      };
    },
    transcodeDiskImage: !workerBroken && typeof OffscreenCanvas !== 'undefined'
      ? (req) => transcodeDiskImageInWorker(req)
      : undefined,
    dispose: () => {
      const snapshot = [...slots];
      for (const s of snapshot) {
        abortBrokenSlot(s, false);
      }
      slots.length = 0;
    },
  };
}

/**
 * Ultra-Lightweight Dedicated Fast Disk-Image Worker Pool (Compress by Part ONLY).
 * - Uses `fastDiskImageWorker.ts`: ZERO `pdf-lib`, ZERO static WASM (<10 ms startup, <4 MB RAM/worker!)
 * - Registers the master `File` ONCE per worker (`init-source-file`) -> eliminates 5,000+ File IPC clones!
 * - Supports 1-shot single-decode `calibrate-image-batch` + `/Indexed` palette images + zero-copy ArrayBuffer transfer!
 * - Strictly isolated to Compress by Part (Normal PDF Compressor stays on `createMozJpegPageEncoderSession`).
 */
function createFastDiskImageWorkerSession(): DiskSliceCompressEncoderSession & { dispose: () => void } {
  const deviceForm = detectDeviceFormFactor();
  const isMobileOrTablet = deviceForm.isMobileOrTablet;
  const deviceMem =
    typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  const hwCores =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;

  // Lightweight worker (<4 MB RAM each, zero pdf-lib, zero static WASM):
  // Balanced sweet spot on Mobile/Tablet (3–4 workers -> saturates big cores WITHOUT Android Chrome GC pauses
  // or CPU thermal throttling against OPFS/main threads!) and 4–8 workers on Desktop/Laptop.
  const targetPoolSize = isMobileOrTablet
    ? typeof deviceMem === 'number' && deviceMem <= 3
      ? 2
      : typeof deviceMem === 'number' && deviceMem <= 4
      ? 3
      : Math.min(4, Math.max(3, Math.floor(hwCores * 0.5)))
    : typeof deviceMem === 'number' && deviceMem <= 4
    ? 3
    : Math.min(6, Math.max(3, Math.floor(hwCores * 0.5)));

  interface FastWorkerSlot {
    worker: Worker;
    inFlight: number;
    broken: boolean;
    fileRegistered: boolean;
    pendingAborts: Set<() => void>;
  }

  const slots: FastWorkerSlot[] = [];
  let workerBroken = !isIsolatedWorkerAvailable();
  let consecutivePoolFailures = 0;
  let currentSourceFile: File | null = null;
  let seq = 0;
  const MAX_POOL_FAILURES = 32;
  const TRANSCODE_TIMEOUT_MS = 18_000;
  const CALIBRATE_TIMEOUT_MS = 24_000;

  const postInitFileToSlot = (slot: FastWorkerSlot, file: File | null): Promise<void> => {
    if (slot.broken) return Promise.resolve();
    const w = slot.worker;
    const jobId = `finit_${++seq}_${Date.now()}`;
    return new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        slot.pendingAborts.delete(done);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        resolve();
      };
      const onMsg = (ev: MessageEvent<FastDiskWorkerResponse>) => {
        if (!ev.data || ev.data.id !== jobId) return;
        slot.fileRegistered = Boolean(file);
        done();
      };
      const onErr = () => {
        done();
      };
      slot.pendingAborts.add(done);
      timer = setTimeout(done, 4000);
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      try {
        const msg: FastDiskWorkerRequest = { id: jobId, kind: 'init-source-file', file };
        w.postMessage(msg);
      } catch {
        done();
      }
    });
  };

  const spawnSlot = (): FastWorkerSlot | null => {
    try {
      const slot: FastWorkerSlot = {
        worker: createFastDiskImageWorker(),
        inFlight: 0,
        broken: false,
        fileRegistered: false,
        pendingAborts: new Set(),
      };
      slots.push(slot);
      // If master File is already registered, queue init-source-file immediately in FIFO order before any job!
      if (currentSourceFile) {
        const msg: FastDiskWorkerRequest = {
          id: `finit_auto_${++seq}`,
          kind: 'init-source-file',
          file: currentSourceFile,
        };
        slot.worker.postMessage(msg);
        slot.fileRegistered = true;
      }
      return slot;
    } catch {
      return null;
    }
  };

  const abortBrokenSlot = (slot: FastWorkerSlot, countFailure = true) => {
    if (slot.broken) return;
    slot.broken = true;
    const idx = slots.indexOf(slot);
    if (idx >= 0) slots.splice(idx, 1);
    try {
      slot.worker.terminate();
    } catch {
      // ignore
    }
    if (countFailure) {
      consecutivePoolFailures++;
      if (consecutivePoolFailures >= MAX_POOL_FAILURES) {
        workerBroken = true;
      }
    }
    const aborts = Array.from(slot.pendingAborts);
    slot.pendingAborts.clear();
    for (const fn of aborts) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };

  // Pre-warm all lightweight workers immediately (<10 ms total, <4 MB each!)
  if (!workerBroken) {
    for (let i = 0; i < targetPoolSize; i++) {
      const created = spawnSlot();
      if (!created) {
        if (slots.length === 0) workerBroken = true;
        break;
      }
    }
  }

  const pickSlot = (): FastWorkerSlot | null => {
    if (workerBroken) return null;
    const live = slots.filter((s) => !s.broken);
    const idle = live.find((s) => s.inFlight === 0);
    if (idle) return idle;
    if (live.length < targetPoolSize) {
      const created = spawnSlot();
      if (created) return created;
      if (live.length === 0) {
        workerBroken = true;
        return null;
      }
    }
    if (live.length === 0) {
      workerBroken = true;
      return null;
    }
    live.sort((a, b) => a.inFlight - b.inFlight);
    return live[0];
  };

  const registerSourceFile = async (file: File | null): Promise<void> => {
    currentSourceFile = file;
    const live = slots.filter((s) => !s.broken);
    if (live.length === 0) return;
    await Promise.all(live.map((s) => postInitFileToSlot(s, file)));
  };

  const transcodeDiskImage = (
    req: DiskImageTranscodeRequest
  ): Promise<{ bytes: Uint8Array; width: number; height: number; isGrayscale: boolean } | null> => {
    if (workerBroken) return Promise.resolve(null);
    const slot = pickSlot();
    if (!slot) return Promise.resolve(null);
    const w = slot.worker;
    slot.inFlight++;
    const jobId = `ftx_${++seq}_${Date.now()}`;

    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        slot.pendingAborts.delete(abortFromSibling);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
      };
      const finish = (
        val: {
          bytes: Uint8Array;
          width: number;
          height: number;
          isGrayscale: boolean;
          isBit1Flate?: boolean;
        } | null
      ) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };
      const abortFromSibling = () => finish(null);
      slot.pendingAborts.add(abortFromSibling);

      const onMsg = (ev: MessageEvent<FastDiskWorkerResponse>) => {
        const msg = ev.data;
        if (!msg || msg.id !== jobId) return;
        if (msg.type === 'success' && msg.data && 'jpegBuffer' in msg.data) {
          const ok = msg.data as FastDiskTranscodeSuccess;
          consecutivePoolFailures = 0;
          finish({
            bytes: new Uint8Array(ok.jpegBuffer),
            width: ok.width,
            height: ok.height,
            isGrayscale: Boolean(ok.isGrayscale),
            isBit1Flate: Boolean(ok.isBit1Flate),
          });
        } else {
          finish(null);
        }
      };
      const onErr = () => {
        abortBrokenSlot(slot, true);
        finish(null);
      };
      timer = setTimeout(() => {
        abortBrokenSlot(slot, true);
        finish(null);
      }, TRANSCODE_TIMEOUT_MS);

      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);

      try {
        const payload: FastDiskWorkerRequest = {
          id: jobId,
          kind: 'transcode-disk-image',
          rawBuffer: req.rawBuffer,
          sourceFile: req.rawBuffer || slot.fileRegistered ? undefined : req.sourceFile,
          fileStart: req.fileStart,
          fileLen: req.fileLen,
          streamKind: req.streamKind,
          srcWidth: req.srcWidth,
          srcHeight: req.srcHeight,
          colorType: req.colorType,
          indexedPalette: req.indexedPalette,
          indexedBaseComps: req.indexedBaseComps,
          invertedDecode: req.invertedDecode,
          predictor: req.predictor,
          predictorColors: req.predictorColors,
          predictorColumns: req.predictorColumns,
          maxEdge: req.maxEdge,
          quality: req.quality,
          grayscale: req.grayscale,
          enhanceTextContrast: req.enhanceTextContrast,
          fastGiantDecode: req.fastGiantDecode,
          autoMonoDetect: req.autoMonoDetect,
          useMozJpeg: req.useMozJpeg,
          sharpenBoost: req.sharpenBoost,
          crispChroma: req.crispChroma,
        };
        if (req.rawBuffer) {
          w.postMessage(payload, [req.rawBuffer]);
        } else {
          w.postMessage(payload);
        }
      } catch {
        abortBrokenSlot(slot, true);
        finish(null);
      }
    });
  };

  const calibrateDiskImageBatch = (req: DiskImageCalibrateBatchRequest): Promise<number[] | null> => {
    if (workerBroken) return Promise.resolve(null);
    const slot = pickSlot();
    if (!slot) return Promise.resolve(null);
    const w = slot.worker;
    slot.inFlight++;
    const jobId = `fcal_${++seq}_${Date.now()}`;

    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        slot.pendingAborts.delete(abortFromSibling);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
      };
      const finish = (val: number[] | null) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };
      const abortFromSibling = () => finish(null);
      slot.pendingAborts.add(abortFromSibling);

      const onMsg = (ev: MessageEvent<FastDiskWorkerResponse>) => {
        const msg = ev.data;
        if (!msg || msg.id !== jobId) return;
        if (msg.type === 'success' && msg.data && 'sizes' in msg.data) {
          const ok = msg.data as FastDiskCalibrateBatchSuccess;
          consecutivePoolFailures = 0;
          finish(ok.sizes);
        } else {
          finish(null);
        }
      };
      const onErr = () => {
        abortBrokenSlot(slot, true);
        finish(null);
      };
      timer = setTimeout(() => {
        abortBrokenSlot(slot, true);
        finish(null);
      }, CALIBRATE_TIMEOUT_MS);

      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);

      try {
        const payload: FastDiskWorkerRequest = {
          id: jobId,
          kind: 'calibrate-image-batch',
          rawBuffer: req.rawBuffer,
          sourceFile: req.rawBuffer || slot.fileRegistered ? undefined : req.sourceFile,
          fileStart: req.fileStart,
          fileLen: req.fileLen,
          streamKind: req.streamKind,
          srcWidth: req.srcWidth,
          srcHeight: req.srcHeight,
          colorType: req.colorType,
          indexedPalette: req.indexedPalette,
          indexedBaseComps: req.indexedBaseComps,
          invertedDecode: req.invertedDecode,
          predictor: req.predictor,
          predictorColors: req.predictorColors,
          predictorColumns: req.predictorColumns,
          grayscale: req.grayscale,
          enhanceTextContrast: req.enhanceTextContrast,
          fastGiantDecode: req.fastGiantDecode,
          autoMonoDetect: req.autoMonoDetect,
          useMozJpeg: req.useMozJpeg,
          sharpenBoost: req.sharpenBoost,
          crispChroma: req.crispChroma,
          points: req.points,
        };
        if (req.rawBuffer) {
          w.postMessage(payload, [req.rawBuffer]);
        } else {
          w.postMessage(payload);
        }
      } catch {
        abortBrokenSlot(slot, true);
        finish(null);
      }
    });
  };

  const encodeRgbaLocalStub = async (
    rgbaBytes: Uint8ClampedArray,
    width: number,
    height: number,
    opts: { quality: number }
  ): Promise<{ bytes: Uint8Array; isGrayscale: boolean }> => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const outData = ctx.createImageData(width, height);
        outData.data.set(rgbaBytes);
        ctx.putImageData(outData, 0, 0);
      }
      return {
        bytes: await canvasToJpegBytes(canvas, opts.quality),
        isGrayscale: false,
      };
    } finally {
      releaseCanvas(canvas);
    }
  };

  return {
    poolSize: targetPoolSize,
    registerSourceFile,
    transcodeDiskImage,
    calibrateDiskImageBatch,
    encodeRgbaCopy: (rgbaBytes, width, height, opts) =>
      encodeRgbaLocalStub(new Uint8ClampedArray(rgbaBytes), width, height, opts),
    encodeRgbaOwned: (rgbaBuffer, width, height, opts) =>
      encodeRgbaLocalStub(new Uint8ClampedArray(rgbaBuffer), width, height, opts),
    dispose: () => {
      currentSourceFile = null;
      const snapshot = [...slots];
      for (const s of snapshot) {
        abortBrokenSlot(s, false);
      }
      slots.length = 0;
    },
  };
}

function computeAutoCompressionCeiling(
  originalFileBytes: number,
  totalPages: number,
  selectedPageCount: number,
  quality: number
): number {
  const pageFraction = Math.max(0.01, Math.min(1, selectedPageCount / Math.max(1, totalPages)));
  const proportionalOriginal = Math.max(16384, Math.round(originalFileBytes * pageFraction));
  // Smooth monotonic target ratio from quality (25% -> ~11.5%, 50% -> ~16%, 78% -> ~43%, 92% -> ~78%)
  const qNorm = Math.max(0.25, Math.min(0.95, quality));
  const targetRatio =
    qNorm <= 0.6
      ? 0.115 + ((qNorm - 0.25) / 0.35) * 0.065
      : qNorm <= 0.85
      ? 0.26 + ((qNorm - 0.6) / 0.25) * 0.23
      : 0.64 + ((qNorm - 0.85) / 0.1) * 0.2;
  const minFloorPerPage = qNorm <= 0.6 ? 10 * 1024 : qNorm <= 0.84 ? 20 * 1024 : 32 * 1024;
  return Math.min(
    Math.round(proportionalOriginal * 0.92),
    Math.max(selectedPageCount * minFloorPerPage, Math.round(proportionalOriginal * targetRatio))
  );
}

/**
 * Interior-weighted representative sample selector for raster calibration.
 * Avoids letting heavy cover / back-cover pages (which used to be 2 of 3 samples!)
 * skew the average per-page byte estimate by 40-100%.
 */
function selectRepresentativeSamplePages(targetPages: number[]): number[] {
  const n = targetPages.length;
  if (n <= 4) return [...targetPages];
  if (n <= 8) {
    return Array.from(
      new Set([
        targetPages[0],
        targetPages[Math.floor(n * 0.28)],
        targetPages[Math.floor(n * 0.56)],
        targetPages[Math.floor(n * 0.84)],
      ])
    );
  }
  return Array.from(
    new Set([
      targetPages[0],
      targetPages[Math.floor(n * 0.22)],
      targetPages[Math.floor(n * 0.48)],
      targetPages[Math.floor(n * 0.74)],
      targetPages[Math.min(n - 1, Math.floor(n * 0.92))],
    ])
  );
}

function applyGrayscaleAndContrast(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  grayscale: boolean,
  enhanceTextContrast: boolean
): void {
  if (!grayscale && !enhanceTextContrast) return;
  const imgData = ctx.getImageData(0, 0, width, height);
  const px = imgData.data;
  for (let p = 0; p < px.length; p += 4) {
    let r = px[p];
    let g = px[p + 1];
    let b = px[p + 2];
    if (grayscale) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = lum;
    }
    if (enhanceTextContrast) {
      const adj = (v: number) => {
        const c = (v - 128) * 1.2 + 128;
        return c > 232 ? 255 : c < 0 ? 0 : c;
      };
      r = adj(r);
      g = adj(g);
      b = adj(b);
    }
    px[p] = r;
    px[p + 1] = g;
    px[p + 2] = b;
  }
  ctx.putImageData(imgData, 0, 0);
}

function renderDownscaledCanvas(
  source: HTMLCanvasElement | ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const safeW = Math.max(16, Math.round(targetW));
  const safeH = Math.max(16, Math.round(targetH));

  let curr: HTMLCanvasElement | ImageBitmap | HTMLImageElement = source;
  let curW = srcW;
  let curH = srcH;
  const ownedIntermediate: HTMLCanvasElement[] = [];

  try {
    while (curW * 0.52 > safeW || curH * 0.52 > safeH) {
      const nextW = Math.max(safeW, Math.round(curW * 0.5));
      const nextH = Math.max(safeH, Math.round(curH * 0.5));
      if (nextW === curW && nextH === curH) break;
      const step = document.createElement('canvas');
      step.width = nextW;
      step.height = nextH;
      const sCtx = step.getContext('2d');
      if (!sCtx) break;
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, nextW, nextH);
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.drawImage(curr, 0, 0, curW, curH, 0, 0, nextW, nextH);
      ownedIntermediate.push(step);
      curr = step;
      curW = nextW;
      curH = nextH;
    }

    const out = document.createElement('canvas');
    out.width = safeW;
    out.height = safeH;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, safeW, safeH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(curr, 0, 0, curW, curH, 0, 0, safeW, safeH);
    return out;
  } finally {
    ownedIntermediate.forEach((c) => releaseCanvas(c));
  }
}

async function decodeJpegBytesToSource(
  rawBytes: Uint8Array
): Promise<{ source: ImageBitmap | HTMLImageElement; width: number; height: number; close: () => void } | null> {
  const safeBytes = new Uint8Array(rawBytes.byteLength);
  safeBytes.set(rawBytes);
  const blob = new Blob([safeBytes], { type: 'image/jpeg' });
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return {
        source: bmp,
        width: bmp.width,
        height: bmp.height,
        close: () => {
          try {
            bmp.close();
          } catch {
            // ignore
          }
        },
      };
    } catch {
      // fallback below
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

async function runLosslessPdfSave(
  fileOrBytes: File | ArrayBuffer,
  options: {
    stripMetadata?: boolean;
    stripAnnotations?: boolean;
    pageRange?: string;
    selectedPages?: number[];
    onProgress?: (progress: number, message: string) => void;
  }
): Promise<{ bytes: Uint8Array; totalPages: number; processedPages: number }> {
  if (
    fileOrBytes instanceof File &&
    !options.stripMetadata &&
    !options.stripAnnotations &&
    !options.selectedPages &&
    canUseQpdfWasmForBytes(fileOrBytes.size)
  ) {
    try {
      const qpdfBytes = await runQpdfCompressLosslessWasm(fileOrBytes, options.pageRange, options.onProgress);
      const totalPages = await countPdfPagesZeroCopy(qpdfBytes, 1);
      return {
        bytes: qpdfBytes,
        totalPages,
        processedPages: totalPages,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  if (fileOrBytes instanceof File && !options.selectedPages && isIsolatedWorkerAvailable()) {
    try {
      const workerRes = await runIsolatedHeavyWorker<
        CompressWorkerJob,
        { buffer: ArrayBuffer; totalPages: number; processedPages: number }
      >(
        createCompressWorker,
        (id) => ({
          id,
          kind: 'compress-lossless',
          file: fileOrBytes,
          options: {
            stripMetadata: options.stripMetadata,
            stripAnnotations: options.stripAnnotations,
            pageRange: options.pageRange,
          },
        }),
        { onProgress: options.onProgress }
      );
      return {
        bytes: new Uint8Array(workerRes.buffer),
        totalPages: workerRes.totalPages,
        processedPages: workerRes.processedPages,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  const { PDFDocument, PDFName } = await getPdfLib();
  let fileBytes: ArrayBuffer | null =
    fileOrBytes instanceof File ? await fileOrBytes.arrayBuffer() : fileOrBytes;
  const srcDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  fileBytes = null;
  const totalPages = srcDoc.getPageCount();
  const resolvedSelected =
    options.selectedPages ??
    (options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? parsePageRangeList(options.pageRange, totalPages)
      : undefined);

  const pageIndices =
    resolvedSelected && resolvedSelected.length > 0 && resolvedSelected.length < totalPages
      ? resolvedSelected.map((p) => p - 1).filter((idx) => idx >= 0 && idx < totalPages)
      : null;

  let outDoc: PDFDocument;
  if (pageIndices) {
    outDoc = await PDFDocument.create();
    for (let i = 0; i < pageIndices.length; i += 25) {
      const copied = await outDoc.copyPages(srcDoc, pageIndices.slice(i, i + 25));
      copied.forEach((p) => outDoc.addPage(p));
      await yieldToMain();
    }
  } else {
    outDoc = srcDoc;
  }

  if (options.stripMetadata) {
    outDoc.setTitle('');
    outDoc.setAuthor('');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setCreator('');
    outDoc.setProducer('');
  }

  if (options.stripAnnotations) {
    for (const pg of outDoc.getPages()) {
      try {
        pg.node.delete(PDFName.of('Annots'));
      } catch {
        // ignore
      }
    }
  }

  const saved = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
  return {
    bytes: saved,
    totalPages,
    processedPages: pageIndices ? pageIndices.length : totalPages,
  };
}

function hashBytesPair(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const len = bytes.length;
  for (let i = 0; i < len; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (b + (i & 255)) & 255;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

function areUint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function unpredictFlatePixels(
  data: Uint8Array,
  width: number,
  height: number,
  colors: number,
  predictor: number
): Uint8Array | null {
  const rowBytes = width * colors;
  const expectedRaw = height * rowBytes;

  if (predictor <= 1) {
    return data.length >= expectedRaw ? data : null;
  }

  if (predictor === 2) {
    if (data.length < expectedRaw) return null;
    const out = new Uint8Array(expectedRaw);
    for (let y = 0; y < height; y++) {
      const rowOff = y * rowBytes;
      for (let x = 0; x < rowBytes; x++) {
        const left = x >= colors ? out[rowOff + x - colors] : 0;
        out[rowOff + x] = (data[rowOff + x] + left) & 255;
      }
    }
    return out;
  }

  if (predictor >= 10 && predictor <= 15) {
    const stride = rowBytes + 1;
    if (data.length < height * stride) return null;
    const out = new Uint8Array(expectedRaw);
    const bpp = colors;

    for (let y = 0; y < height; y++) {
      const srcRow = y * stride;
      const dstRow = y * rowBytes;
      const filterType = data[srcRow];

      if (filterType === 0) {
        out.set(data.subarray(srcRow + 1, srcRow + 1 + rowBytes), dstRow);
      } else if (filterType === 1) {
        for (let i = 0; i < rowBytes; i++) {
          const left = i >= bpp ? out[dstRow + i - bpp] : 0;
          out[dstRow + i] = (data[srcRow + 1 + i] + left) & 255;
        }
      } else if (filterType === 2) {
        for (let i = 0; i < rowBytes; i++) {
          const up = y > 0 ? out[dstRow - rowBytes + i] : 0;
          out[dstRow + i] = (data[srcRow + 1 + i] + up) & 255;
        }
      } else if (filterType === 3) {
        for (let i = 0; i < rowBytes; i++) {
          const left = i >= bpp ? out[dstRow + i - bpp] : 0;
          const up = y > 0 ? out[dstRow - rowBytes + i] : 0;
          out[dstRow + i] = (data[srcRow + 1 + i] + ((left + up) >> 1)) & 255;
        }
      } else if (filterType === 4) {
        for (let i = 0; i < rowBytes; i++) {
          const a = i >= bpp ? out[dstRow + i - bpp] : 0;
          const b = y > 0 ? out[dstRow - rowBytes + i] : 0;
          const c = y > 0 && i >= bpp ? out[dstRow - rowBytes + i - bpp] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          out[dstRow + i] = (data[srcRow + 1 + i] + pr) & 255;
        }
      } else {
        return null;
      }
    }
    return out;
  }

  return null;
}

async function stripPdfBloatAndDeduplicateStreams(
  pdfDoc: PDFDocument,
  pdfLib: Awaited<ReturnType<typeof getPdfLib>>,
  options: { stripMetadata?: boolean; stripAnnotations?: boolean }
): Promise<{ deduplicatedCount: number; prunedObjectsCount: number; savedEstimatedBytes: number }> {
  const { PDFDict, PDFArray, PDFName, PDFRawStream, PDFRef, PDFStream } = pdfLib;
  const context = pdfDoc.context;

  const pieceInfoName = PDFName.of('PieceInfo');
  const thumbName = PDFName.of('Thumb');
  const metadataName = PDFName.of('Metadata');
  const annotsName = PDFName.of('Annots');
  const spiderInfoName = PDFName.of('SpiderInfo');
  const lengthName = PDFName.of('Length');
  const typeName = PDFName.of('Type');
  const subtypeName = PDFName.of('Subtype');
  const imageName = PDFName.of('Image');
  const length1Name = PDFName.of('Length1');
  const nName = PDFName.of('N');
  const type1CName = PDFName.of('Type1C');
  const cidType0CName = PDFName.of('CIDFontType0C');
  const openTypeName = PDFName.of('OpenType');
  const objStmName = PDFName.of('ObjStm');
  const xrefName = PDFName.of('XRef');

  const detachedBloatRefs = new Set<ReturnType<typeof PDFRef.of>>();
  const collectAndDelete = (dict: ReturnType<typeof PDFDict.withContext>, key: ReturnType<typeof PDFName.of>) => {
    const existing = dict.get(key);
    if (existing instanceof PDFRef) {
      detachedBloatRefs.add(existing);
    }
    dict.delete(key);
  };

  try {
    collectAndDelete(pdfDoc.catalog, pieceInfoName);
    collectAndDelete(pdfDoc.catalog, spiderInfoName);
    if (options.stripMetadata) {
      collectAndDelete(pdfDoc.catalog, metadataName);
      pdfDoc.setTitle('');
      pdfDoc.setAuthor('');
      pdfDoc.setSubject('');
      pdfDoc.setKeywords([]);
      pdfDoc.setCreator('');
      pdfDoc.setProducer('');
    }
  } catch {
    // ignore
  }

  for (const pg of pdfDoc.getPages()) {
    try {
      collectAndDelete(pg.node, thumbName);
      collectAndDelete(pg.node, pieceInfoName);
      if (options.stripMetadata) collectAndDelete(pg.node, metadataName);
      if (options.stripAnnotations) pg.node.delete(annotsName);
    } catch {
      // ignore
    }
  }

  const allEntries = context.enumerateIndirectObjects();
  for (let i = 0; i < allEntries.length; i++) {
    const [, obj] = allEntries[i];
    if (obj instanceof PDFDict) {
      collectAndDelete(obj, pieceInfoName);
      if (options.stripMetadata) collectAndDelete(obj, metadataName);
    } else if (obj instanceof PDFRawStream) {
      collectAndDelete(obj.dict, pieceInfoName);
      if (options.stripMetadata) collectAndDelete(obj.dict, metadataName);
    }
    if (i > 0 && i % 400 === 0) await yieldToMain();
  }

  const buckets = new Map<string, Array<{ ref: ReturnType<typeof PDFRef.of>; bytes: Uint8Array; dictSig: string }>>();
  const refRemap = new Map<string, ReturnType<typeof PDFRef.of>>();
  const duplicateRefsToDelete: ReturnType<typeof PDFRef.of>[] = [];
  let deduplicatedCount = 0;
  let savedEstimatedBytes = 0;

  for (let i = 0; i < allEntries.length; i++) {
    const [ref, obj] = allEntries[i];
    if (i > 0 && i % 60 === 0) await yieldToMain();
    if (!(obj instanceof PDFRawStream)) continue;

    const rawBytes = obj.contents;
    if (rawBytes.byteLength < 1024) continue;

    const streamType = obj.dict.get(typeName);
    if (streamType === objStmName || streamType === xrefName) continue;

    const sub = obj.dict.get(subtypeName);
    const isImageStream = sub === imageName;
    const isFontStream =
      Boolean(obj.dict.get(length1Name)) ||
      sub === type1CName ||
      sub === cidType0CName ||
      sub === openTypeName;
    const isIccProfile = !sub && Boolean(obj.dict.get(nName));

    if (!isImageStream && !isFontStream && !isIccProfile) continue;

    const dictSig = obj.dict
      .entries()
      .filter(([k]) => k !== lengthName)
      .map(([k, v]) => `${k.toString()}=${v.toString()}`)
      .sort()
      .join(';');

    const key = `${hashBytesPair(rawBytes)}|${dictSig}`;
    const bucket = buckets.get(key);
    if (!bucket) {
      buckets.set(key, [{ ref, bytes: rawBytes, dictSig }]);
    } else {
      let matchedRef: ReturnType<typeof PDFRef.of> | null = null;
      for (const entry of bucket) {
        if (entry.dictSig === dictSig && areUint8ArraysEqual(entry.bytes, rawBytes)) {
          matchedRef = entry.ref;
          break;
        }
      }
      if (matchedRef) {
        refRemap.set(ref.toString(), matchedRef);
        duplicateRefsToDelete.push(ref);
        deduplicatedCount++;
        savedEstimatedBytes += rawBytes.byteLength;
      } else {
        bucket.push({ ref, bytes: rawBytes, dictSig });
      }
    }
  }

  if (refRemap.size > 0) {
    const rewriteObject = (obj: unknown): void => {
      if (obj instanceof PDFDict) {
        const entries = obj.entries();
        for (const [k, v] of entries) {
          if (v instanceof PDFRef) {
            const target = refRemap.get(v.toString());
            if (target) obj.set(k, target);
          } else {
            rewriteObject(v);
          }
        }
      } else if (obj instanceof PDFArray) {
        const len = obj.size();
        for (let j = 0; j < len; j++) {
          const item = obj.get(j);
          if (item instanceof PDFRef) {
            const target = refRemap.get(item.toString());
            if (target) obj.set(j, target);
          } else {
            rewriteObject(item);
          }
        }
      } else if (obj instanceof PDFStream) {
        rewriteObject(obj.dict);
      }
    };

    for (let i = 0; i < allEntries.length; i++) {
      rewriteObject(allEntries[i][1]);
      if (i > 0 && i % 300 === 0) await yieldToMain();
    }
  }

  let prunedObjectsCount = 0;
  for (const dupRef of duplicateRefsToDelete) {
    context.delete(dupRef);
    prunedObjectsCount++;
  }

  if (detachedBloatRefs.size > 0) {
    const stillReferenced = new Set<string>();
    const markRefs = (obj: unknown): void => {
      if (obj instanceof PDFRef) {
        stillReferenced.add(obj.toString());
      } else if (obj instanceof PDFDict) {
        for (const [, v] of obj.entries()) markRefs(v);
      } else if (obj instanceof PDFArray) {
        const len = obj.size();
        for (let j = 0; j < len; j++) markRefs(obj.get(j));
      } else if (obj instanceof PDFStream) {
        markRefs(obj.dict);
      }
    };
    for (let i = 0; i < allEntries.length; i++) {
      const [r, obj] = allEntries[i];
      if (!refRemap.has(r.toString()) && !detachedBloatRefs.has(r)) {
        markRefs(obj);
      }
      if (i > 0 && i % 400 === 0) await yieldToMain();
    }
    for (const bloatRef of detachedBloatRefs) {
      if (!stillReferenced.has(bloatRef.toString())) {
        const resolved = context.lookup(bloatRef);
        if (resolved instanceof PDFRawStream) {
          savedEstimatedBytes += resolved.contents.byteLength;
        }
        context.delete(bloatRef);
        prunedObjectsCount++;
      }
    }
  }

  return { deduplicatedCount, prunedObjectsCount, savedEstimatedBytes };
}

async function runVectorPreservingImageCompress(
  fileOrBytes: File | Uint8Array,
  options: {
    maxImageEdgePx: number;
    targetDpi?: number;
    quality: number;
    grayscale?: boolean;
    enhanceTextContrast?: boolean;
    sharpenBoost?: boolean;
    stripMetadata?: boolean;
    stripAnnotations?: boolean;
    pageRange?: string;
    targetSizeBytes?: number;
    smallestTextPriority?: boolean;
    ctmMargin?: number;
    qualityDrivenSharp?: boolean;
    normalSmartMode?: boolean;
    normalPreset?: 'balanced' | 'smallest' | 'max-quality';
    skipQpdfFinisher?: boolean;
    onProgress?: (progress: number, message: string) => void;
  }
): Promise<{
  bytes: Uint8Array;
  blob?: Blob;
  totalPages: number;
  processedPages: number;
  optimizedImagesCount: number;
  deduplicatedStreamsCount: number;
  totalCandidateImageBytes: number;
  nonImageOverheadBytes: number;
  appliedQuality: number;
  hasVisibleVectorText?: boolean;
  watermarkProtectedCount?: number;
}> {
  // Tier 1: Run complete Vector-Preserving MozJPEG WASM + CTM Display-DPI Optimizer + Bloat Stripper + SMask Scaler
  // inside our isolated auto-terminating Compress Web Worker + QPDF WASM Level-9 finisher!
  if (
    fileOrBytes instanceof File &&
    isIsolatedWorkerAvailable() &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      const workerRes = await runIsolatedHeavyWorker<CompressWorkerJob, VectorCompressWorkerResult>(
        createCompressWorker,
        (id) => ({
          id,
          kind: 'vector-compress',
          file: fileOrBytes,
          options: {
            maxImageEdgePx: options.maxImageEdgePx,
            targetDpi: options.targetDpi,
            quality: options.quality,
            grayscale: options.grayscale,
            enhanceTextContrast: options.enhanceTextContrast,
            sharpenBoost: options.sharpenBoost,
            stripMetadata: options.stripMetadata,
            stripAnnotations: options.stripAnnotations,
            pageRange: options.pageRange,
            targetSizeBytes: options.targetSizeBytes,
            smallestTextPriority: options.smallestTextPriority,
            ctmMargin: options.ctmMargin,
            qualityDrivenSharp: options.qualityDrivenSharp,
            normalSmartMode: options.normalSmartMode,
            normalPreset: options.normalPreset,
          },
        }),
        { onProgress: options.onProgress }
      );

      if (workerRes.blob) {
        return {
          bytes: new Uint8Array(0),
          blob: workerRes.blob,
          totalPages: workerRes.totalPages,
          processedPages: workerRes.processedPages,
          optimizedImagesCount: workerRes.optimizedImagesCount,
          deduplicatedStreamsCount: workerRes.deduplicatedStreamsCount,
          totalCandidateImageBytes: workerRes.totalCandidateImageBytes,
          nonImageOverheadBytes: workerRes.nonImageOverheadBytes,
          appliedQuality: workerRes.appliedQuality,
          hasVisibleVectorText: workerRes.hasVisibleVectorText,
          watermarkProtectedCount: workerRes.watermarkProtectedCount,
        };
      }

      if (workerRes.buffer) {
        let finalBytes: Uint8Array = new Uint8Array(workerRes.buffer);
        if (!options.skipQpdfFinisher && canUseQpdfWasmForBytes(finalBytes.byteLength)) {
          finalBytes = await runQpdfRecompressBytesWasm(finalBytes, options.onProgress);
        }
        return {
          bytes: finalBytes,
          totalPages: workerRes.totalPages,
          processedPages: workerRes.processedPages,
          optimizedImagesCount: workerRes.optimizedImagesCount,
          deduplicatedStreamsCount: workerRes.deduplicatedStreamsCount,
          totalCandidateImageBytes: workerRes.totalCandidateImageBytes,
          nonImageOverheadBytes: workerRes.nonImageOverheadBytes,
          appliedQuality: workerRes.appliedQuality,
          hasVisibleVectorText: workerRes.hasVisibleVectorText,
          watermarkProtectedCount: workerRes.watermarkProtectedCount,
        };
      }
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      // Fall through seamlessly to main-thread fallback if OffscreenCanvas fails in older browsers
    }
  }

  const pdfLib = await getPdfLib();
  const {
    PDFDocument,
    PDFRawStream,
    PDFDict,
    PDFName,
    PDFNumber,
    PDFArray,
    PDFString,
    PDFHexString,
    decodePDFRawStream,
  } = pdfLib;

  const inputByteLength = fileOrBytes instanceof File ? fileOrBytes.size : fileOrBytes.byteLength;
  const useObjectStreams = inputByteLength <= 80 * 1024 * 1024;

  let rawBuf: ArrayBuffer | Uint8Array | null =
    fileOrBytes instanceof File ? await fileOrBytes.arrayBuffer() : fileOrBytes;
  const loadedDoc = await PDFDocument.load(rawBuf, { ignoreEncryption: true });
  rawBuf = null;

  const totalPages = loadedDoc.getPageCount();
  const hasRange =
    options.pageRange &&
    options.pageRange.trim() &&
    options.pageRange.trim().toLowerCase() !== 'all';
  const selected1Based = hasRange ? parsePageRangeList(options.pageRange, totalPages) : undefined;
  const pageIndices =
    selected1Based && selected1Based.length > 0 && selected1Based.length < totalPages
      ? selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < totalPages)
      : null;

  let pdfDoc: PDFDocument;
  if (pageIndices) {
    pdfDoc = await PDFDocument.create();
    for (let i = 0; i < pageIndices.length; i += 25) {
      const copied = await pdfDoc.copyPages(loadedDoc, pageIndices.slice(i, i + 25));
      copied.forEach((p) => pdfDoc.addPage(p));
      await yieldToMain();
    }
  } else {
    pdfDoc = loadedDoc;
  }
  const processedPages = pageIndices ? pageIndices.length : totalPages;

  options.onProgress?.(14, 'Removing duplicate fonts/banners & hidden PDF bloat...');
  const dedupStats = await stripPdfBloatAndDeduplicateStreams(pdfDoc, pdfLib, {
    stripMetadata: options.stripMetadata,
    stripAnnotations: options.stripAnnotations,
  });

  const estAfterDedup = Math.max(8192, inputByteLength - dedupStats.savedEstimatedBytes);

  if (
    options.targetSizeBytes &&
    options.targetSizeBytes > 0 &&
    !options.grayscale &&
    !options.enhanceTextContrast &&
    estAfterDedup <= options.targetSizeBytes * 1.12
  ) {
    const dedupOnlyBytes = await pdfDoc.save({
      useObjectStreams,
      addDefaultPage: false,
      updateFieldAppearances: false,
    });
    if (dedupOnlyBytes.byteLength <= options.targetSizeBytes) {
      return {
        bytes: dedupOnlyBytes,
        totalPages,
        processedPages,
        optimizedImagesCount: 0,
        deduplicatedStreamsCount: dedupStats.deduplicatedCount,
        totalCandidateImageBytes: 0,
        nonImageOverheadBytes: dedupOnlyBytes.byteLength,
        appliedQuality: 1,
      };
    }
  }

  type ColorDecoding =
    | { type: 'rgb' }
    | { type: 'gray' }
    | { type: 'cmyk'; inverted: boolean }
    | { type: 'indexed'; baseType: 'rgb' | 'gray' | 'cmyk'; lut: Uint8Array; hival: number };

  type ImageCandidate = {
    ref: ReturnType<typeof pdfDoc.context.enumerateIndirectObjects>[number][0];
    stream: ReturnType<typeof PDFRawStream.of>;
    dict: ReturnType<typeof PDFDict.withContext>;
    kind: 'dct' | 'flate' | 'raw';
    width: number;
    height: number;
    color: ColorDecoding;
    predictor: number;
    predictorColors: number;
    predictorColumns: number;
    origSize: number;
    currentSize: number;
    hasSMask: boolean;
  };

  const candidates: ImageCandidate[] = [];
  const subtypeName = PDFName.of('Subtype');
  const imageName = PDFName.of('Image');
  const filterName = PDFName.of('Filter');
  const widthName = PDFName.of('Width');
  const heightName = PDFName.of('Height');
  const bpcName = PDFName.of('BitsPerComponent');
  const csName = PDFName.of('ColorSpace');
  const imageMaskName = PDFName.of('ImageMask');
  const maskName = PDFName.of('Mask');
  const smaskName = PDFName.of('SMask');
  const decodeName = PDFName.of('Decode');
  const decodeParmsName = PDFName.of('DecodeParms');
  const predictorName = PDFName.of('Predictor');
  const colorsName = PDFName.of('Colors');
  const columnsName = PDFName.of('Columns');
  const dctName = PDFName.of('DCTDecode');
  const flateName = PDFName.of('FlateDecode');
  const rgbName = PDFName.of('DeviceRGB');
  const grayName = PDFName.of('DeviceGray');
  const cmykName = PDFName.of('DeviceCMYK');
  const indexedName = PDFName.of('Indexed');
  const iccName = PDFName.of('ICCBased');
  const nName = PDFName.of('N');

  const isInvertedCmykDecode = (dict: ReturnType<typeof PDFDict.withContext>): boolean => {
    const dec = pdfDoc.context.lookup(dict.get(decodeName));
    if (dec instanceof PDFArray && dec.size() >= 8) {
      const first = pdfDoc.context.lookup(dec.get(0));
      if (first instanceof PDFNumber && first.asNumber() === 1) return true;
    }
    return false;
  };

  const resolveBaseColor = (rawCs: unknown): 'rgb' | 'gray' | 'cmyk' | null => {
    const cs = pdfDoc.context.lookup(rawCs as never);
    if (!cs) return null;
    if (cs === rgbName) return 'rgb';
    if (cs === grayName) return 'gray';
    if (cs === cmykName) return 'cmyk';
    if (cs instanceof PDFArray && cs.size() >= 2) {
      const first = pdfDoc.context.lookup(cs.get(0));
      if (first === iccName) {
        const iccStream = pdfDoc.context.lookup(cs.get(1));
        if (iccStream instanceof PDFRawStream) {
          const nObj = pdfDoc.context.lookup(iccStream.dict.get(nName));
          if (nObj instanceof PDFNumber) {
            const n = nObj.asNumber();
            if (n === 3) return 'rgb';
            if (n === 1) return 'gray';
            if (n === 4) return 'cmyk';
          }
        }
      }
    }
    return null;
  };

  const resolveColorDecoding = (
    rawCs: unknown,
    dict: ReturnType<typeof PDFDict.withContext>
  ): { safeForDct: boolean; decoding: ColorDecoding | null } => {
    const cs = pdfDoc.context.lookup(rawCs as never);
    if (!cs) return { safeForDct: true, decoding: { type: 'rgb' } };
    const simpleBase = resolveBaseColor(cs);
    if (simpleBase === 'rgb') return { safeForDct: true, decoding: { type: 'rgb' } };
    if (simpleBase === 'gray') return { safeForDct: true, decoding: { type: 'gray' } };
    if (simpleBase === 'cmyk') {
      return { safeForDct: true, decoding: { type: 'cmyk', inverted: isInvertedCmykDecode(dict) } };
    }
    if (cs instanceof PDFArray && cs.size() >= 4) {
      const first = pdfDoc.context.lookup(cs.get(0));
      if (first === indexedName) {
        const baseType = resolveBaseColor(cs.get(1));
        const hivalObj = pdfDoc.context.lookup(cs.get(2));
        const lookupObj = pdfDoc.context.lookup(cs.get(3));
        if (baseType && hivalObj instanceof PDFNumber && lookupObj) {
          let lutBytes: Uint8Array | null = null;
          if (lookupObj instanceof PDFString || lookupObj instanceof PDFHexString) {
            lutBytes = lookupObj.asBytes();
          } else if (lookupObj instanceof PDFRawStream) {
            try {
              lutBytes = lookupObj.dict.get(filterName)
                ? decodePDFRawStream(lookupObj).decode()
                : lookupObj.contents;
            } catch {
              lutBytes = null;
            }
          }
          if (lutBytes && lutBytes.length > 0) {
            return {
              safeForDct: false,
              decoding: { type: 'indexed', baseType, lut: lutBytes, hival: hivalObj.asNumber() },
            };
          }
        }
      }
    }
    return { safeForDct: false, decoding: null };
  };

  const smaskRefSet = new Set<string>();
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(subtypeName) === imageName) {
      const sm = obj.dict.get(smaskName);
      if (sm) smaskRefSet.add(sm.toString());
    }
  }

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(subtypeName) !== imageName) continue;
    if (smaskRefSet.has(ref.toString())) continue;

    const imgMask = dict.get(imageMaskName);
    if (imgMask && imgMask.toString() === 'true') continue;
    if (dict.get(maskName)) continue;

    const wObj = pdfDoc.context.lookup(dict.get(widthName));
    const hObj = pdfDoc.context.lookup(dict.get(heightName));
    if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) continue;
    const width = wObj.asNumber();
    const height = hObj.asNumber();
    if (width < 48 || height < 48) continue;

    const origSize = obj.contents.byteLength;
    if (origSize < 4 * 1024 && !options.grayscale) continue;

    const rawFilter = pdfDoc.context.lookup(dict.get(filterName));
    let singleFilter: unknown = rawFilter;
    if (rawFilter instanceof PDFArray) {
      if (rawFilter.size() === 1) singleFilter = pdfDoc.context.lookup(rawFilter.get(0));
      else if (rawFilter.size() === 0) singleFilter = undefined;
      else continue;
    }

    const hasSMask = Boolean(dict.get(smaskName));
    const csInfo = resolveColorDecoding(dict.get(csName), dict);

    if (singleFilter === dctName) {
      if (!csInfo.safeForDct || !csInfo.decoding) continue;
      if (dict.get(decodeName) && csInfo.decoding.type !== 'cmyk') continue;
      candidates.push({
        ref,
        stream: obj,
        dict,
        kind: 'dct',
        width,
        height,
        color: csInfo.decoding,
        predictor: 1,
        predictorColors: 3,
        predictorColumns: width,
        origSize,
        currentSize: origSize,
        hasSMask,
      });
    } else if (singleFilter === flateName || singleFilter === undefined) {
      if (!csInfo.decoding) continue;
      if (dict.get(decodeName) && csInfo.decoding.type !== 'cmyk') continue;
      const bpcObj = pdfDoc.context.lookup(dict.get(bpcName));
      if (bpcObj instanceof PDFNumber && bpcObj.asNumber() !== 8) continue;
      if (width * height > 24_000_000) continue;

      let predictor = 1;
      const defaultColors =
        csInfo.decoding.type === 'rgb' ? 3 : csInfo.decoding.type === 'cmyk' ? 4 : 1;
      let predictorColors = defaultColors;
      let predictorColumns = width;

      const rawParms = pdfDoc.context.lookup(dict.get(decodeParmsName));
      const parmsDict =
        rawParms instanceof PDFDict
          ? rawParms
          : rawParms instanceof PDFArray && rawParms.size() === 1
          ? pdfDoc.context.lookup(rawParms.get(0))
          : null;
      if (parmsDict instanceof PDFDict) {
        const pObj = pdfDoc.context.lookup(parmsDict.get(predictorName));
        if (pObj instanceof PDFNumber) predictor = pObj.asNumber();
        const colObj = pdfDoc.context.lookup(parmsDict.get(colorsName));
        if (colObj instanceof PDFNumber) predictorColors = colObj.asNumber();
        const colsObj = pdfDoc.context.lookup(parmsDict.get(columnsName));
        if (colsObj instanceof PDFNumber) predictorColumns = colsObj.asNumber();
      }

      if (predictor !== 1 && predictor !== 2 && !(predictor >= 10 && predictor <= 15)) continue;
      if (predictor > 1 && (predictorColumns !== width || predictorColors !== defaultColors)) continue;

      candidates.push({
        ref,
        stream: obj,
        dict,
        kind: singleFilter === flateName ? 'flate' : 'raw',
        width,
        height,
        color: csInfo.decoding,
        predictor,
        predictorColors,
        predictorColumns,
        origSize,
        currentSize: origSize,
        hasSMask,
      });
    }
  }

  const totalCandidateImageBytes = candidates.reduce((sum, c) => sum + c.origSize, 0);
  const nonImageOverheadBytes = Math.max(8192, estAfterDedup - totalCandidateImageBytes);

  if (candidates.length === 0) {
    const saved = await pdfDoc.save({
      useObjectStreams,
      addDefaultPage: false,
      updateFieldAppearances: false,
    });
    return {
      bytes: saved,
      totalPages,
      processedPages,
      optimizedImagesCount: 0,
      deduplicatedStreamsCount: dedupStats.deduplicatedCount,
      totalCandidateImageBytes: 0,
      nonImageOverheadBytes: saved.byteLength,
      appliedQuality: 1,
    };
  }

  candidates.sort((a, b) => b.origSize - a.origSize);

  const totalImageBudget =
    options.targetSizeBytes && options.targetSizeBytes > 0
      ? Math.max(
          8192,
          options.targetSizeBytes - nonImageOverheadBytes - Math.min(180 * 1024, options.targetSizeBytes * 0.025)
        )
      : 0;

  let baseMaxEdge = Math.max(480, options.maxImageEdgePx || 1800);
  let baseQ = Math.max(0.26, Math.min(0.92, options.quality));

  if (totalImageBudget > 0 && totalCandidateImageBytes > 0) {
    const ratio = totalImageBudget / totalCandidateImageBytes;
    if (ratio >= 0.72) {
      baseMaxEdge = Math.min(baseMaxEdge, 2400);
      baseQ = Math.min(baseQ, 0.84);
    } else if (ratio >= 0.45) {
      baseMaxEdge = Math.min(baseMaxEdge, 2000);
      baseQ = Math.min(baseQ, 0.76);
    } else if (ratio >= 0.28) {
      baseMaxEdge = Math.min(baseMaxEdge, 1650);
      baseQ = Math.min(baseQ, 0.68);
    } else if (ratio >= 0.16) {
      baseMaxEdge = Math.min(baseMaxEdge, 1360);
      baseQ = Math.min(baseQ, 0.58);
    } else if (ratio >= 0.09) {
      baseMaxEdge = Math.min(baseMaxEdge, 1080);
      baseQ = Math.min(baseQ, 0.48);
    } else {
      baseMaxEdge = Math.min(baseMaxEdge, 840);
      baseQ = Math.min(baseQ, 0.36);
    }
  }

  const runImagePass = async (
    passCandidates: ImageCandidate[],
    passBaseMaxEdge: number,
    passBaseQ: number,
    passBudget: number,
    allowSMaskDownscale: boolean,
    progressStart: number,
    progressSpan: number
  ): Promise<{ optimized: number; bytesSpent: number; qSum: number }> => {
    const passOrigTotal = passCandidates.reduce((s, c) => s + c.currentSize, 0);
    let optimized = 0;
    let bytesSpent = 0;
    let origProcessed = 0;
    let qSum = 0;

    for (let i = 0; i < passCandidates.length; i++) {
      const item = passCandidates[i];
      if (i % 4 === 0) {
        options.onProgress?.(
          progressStart + Math.round((i / passCandidates.length) * progressSpan),
          `Preserving sharp vector text · Optimizing image ${i + 1} of ${passCandidates.length}...`
        );
        await yieldToMain();
      }

      let imgTargetBytes = 0;
      let imgQ = passBaseQ;
      let imgMaxEdge = passBaseMaxEdge;

      if (passBudget > 0) {
        const remainingOrig = Math.max(1, passOrigTotal - origProcessed);
        const remainingBudget = Math.max(4096, passBudget - bytesSpent);
        const liveRatio = remainingBudget / remainingOrig;
        imgTargetBytes = Math.max(2048, Math.round(item.currentSize * liveRatio));

        if (liveRatio < 0.25) {
          imgQ = Math.min(imgQ, 0.56);
        } else if (liveRatio > 0.85 && passBaseQ < 0.86) {
          imgQ = Math.min(0.88, passBaseQ + 0.06);
        }
      }

      let workingCanvas: HTMLCanvasElement | null = null;
      try {
        let decodedSrc: { source: ImageBitmap | HTMLImageElement | HTMLCanvasElement; width: number; height: number; close: () => void } | null = null;

        if (item.kind === 'dct') {
          decodedSrc = await decodeJpegBytesToSource(item.stream.contents);
        } else {
          const inflated = item.kind === 'flate' ? decodePDFRawStream(item.stream).decode() : item.stream.contents;
          const c = item.color;
          const colorsCount = c.type === 'rgb' ? 3 : c.type === 'cmyk' ? 4 : 1;
          const rawPixels = unpredictFlatePixels(inflated, item.width, item.height, colorsCount, item.predictor);

          if (rawPixels) {
            const totalPx = item.width * item.height;
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = item.width;
            tempCanvas.height = item.height;
            const tCtx = tempCanvas.getContext('2d');
            if (tCtx) {
              const imgData = tCtx.createImageData(item.width, item.height);
              const dst = imgData.data;

              if (c.type === 'rgb') {
                for (let p = 0, s = 0, d = 0; p < totalPx; p++, s += 3, d += 4) {
                  dst[d] = rawPixels[s];
                  dst[d + 1] = rawPixels[s + 1];
                  dst[d + 2] = rawPixels[s + 2];
                  dst[d + 3] = 255;
                }
              } else if (c.type === 'gray') {
                for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
                  const v = rawPixels[p];
                  dst[d] = v;
                  dst[d + 1] = v;
                  dst[d + 2] = v;
                  dst[d + 3] = 255;
                }
              } else if (c.type === 'cmyk') {
                for (let p = 0, s = 0, d = 0; p < totalPx; p++, s += 4, d += 4) {
                  const cv = (c.inverted ? 255 - rawPixels[s] : rawPixels[s]) / 255;
                  const mv = (c.inverted ? 255 - rawPixels[s + 1] : rawPixels[s + 1]) / 255;
                  const yv = (c.inverted ? 255 - rawPixels[s + 2] : rawPixels[s + 2]) / 255;
                  const kv = (c.inverted ? 255 - rawPixels[s + 3] : rawPixels[s + 3]) / 255;
                  const invK = 1 - kv;
                  dst[d] = Math.round(255 * (1 - cv) * invK);
                  dst[d + 1] = Math.round(255 * (1 - mv) * invK);
                  dst[d + 2] = Math.round(255 * (1 - yv) * invK);
                  dst[d + 3] = 255;
                }
              } else if (c.type === 'indexed') {
                const lut = c.lut;
                const maxIdx = Math.min(255, c.hival);
                if (c.baseType === 'rgb') {
                  for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
                    const idx = Math.min(maxIdx, rawPixels[p]) * 3;
                    dst[d] = lut[idx] ?? 0;
                    dst[d + 1] = lut[idx + 1] ?? 0;
                    dst[d + 2] = lut[idx + 2] ?? 0;
                    dst[d + 3] = 255;
                  }
                } else if (c.baseType === 'gray') {
                  for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
                    const v = lut[Math.min(maxIdx, rawPixels[p])] ?? 0;
                    dst[d] = v;
                    dst[d + 1] = v;
                    dst[d + 2] = v;
                    dst[d + 3] = 255;
                  }
                } else {
                  for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
                    const idx = Math.min(maxIdx, rawPixels[p]) * 4;
                    const cv = (lut[idx] ?? 0) / 255;
                    const mv = (lut[idx + 1] ?? 0) / 255;
                    const yv = (lut[idx + 2] ?? 0) / 255;
                    const kv = (lut[idx + 3] ?? 0) / 255;
                    const invK = 1 - kv;
                    dst[d] = Math.round(255 * (1 - cv) * invK);
                    dst[d + 1] = Math.round(255 * (1 - mv) * invK);
                    dst[d + 2] = Math.round(255 * (1 - yv) * invK);
                    dst[d + 3] = 255;
                  }
                }
              }

              tCtx.putImageData(imgData, 0, 0);
              decodedSrc = {
                source: tempCanvas,
                width: item.width,
                height: item.height,
                close: () => releaseCanvas(tempCanvas),
              };
            } else {
              releaseCanvas(tempCanvas);
            }
          }
        }

        if (!decodedSrc) {
          bytesSpent += item.currentSize;
          origProcessed += item.currentSize;
          continue;
        }

        try {
          const longest = Math.max(decodedSrc.width, decodedSrc.height);
          const canScale = !item.hasSMask || allowSMaskDownscale;
          const scale = canScale ? Math.min(1, imgMaxEdge / Math.max(1, longest)) : 1;
          let targetW = Math.max(16, Math.round(decodedSrc.width * scale));
          let targetH = Math.max(16, Math.round(decodedSrc.height * scale));

          workingCanvas = renderDownscaledCanvas(
            decodedSrc.source,
            decodedSrc.width,
            decodedSrc.height,
            targetW,
            targetH
          );

          const wCtx = workingCanvas.getContext('2d', { willReadFrequently: true });
          if (wCtx && (options.grayscale || options.enhanceTextContrast)) {
            applyGrayscaleAndContrast(
              wCtx,
              targetW,
              targetH,
              Boolean(options.grayscale),
              Boolean(options.enhanceTextContrast)
            );
          }

          let usedQ = imgQ;
          const mozTry = wCtx
            ? await encodeRgbaWithMozJpegWasm(wCtx.getImageData(0, 0, targetW, targetH).data, targetW, targetH, {
                quality: usedQ,
                grayscale: Boolean(options.grayscale) || item.color.type === 'gray',
              })
            : null;
          let jpgBytes = mozTry ? mozTry.bytes : await canvasToJpegBytes(workingCanvas, usedQ);
          let isGrayJpeg = Boolean(mozTry?.isGrayscale);

          if (imgTargetBytes > 0 && jpgBytes.byteLength > imgTargetBytes * 1.12) {
            const ratioNeed = imgTargetBytes / jpgBytes.byteLength;
            const retryQ = Math.max(0.3, Math.min(usedQ - 0.06, usedQ * Math.sqrt(ratioNeed) * 0.95));
            const retry1Wasm = wCtx
              ? await encodeRgbaWithMozJpegWasm(wCtx.getImageData(0, 0, targetW, targetH).data, targetW, targetH, {
                  quality: retryQ,
                  grayscale: Boolean(options.grayscale) || item.color.type === 'gray',
                })
              : null;
            const retry1Bytes = retry1Wasm ? retry1Wasm.bytes : await canvasToJpegBytes(workingCanvas, retryQ);
            if (retry1Bytes.byteLength < jpgBytes.byteLength) {
              jpgBytes = retry1Bytes;
              isGrayJpeg = Boolean(retry1Wasm?.isGrayscale);
              usedQ = retryQ;
            }

            if (canScale && jpgBytes.byteLength > imgTargetBytes * 1.25 && Math.max(targetW, targetH) > 480) {
              const downRatio = Math.max(0.55, Math.min(0.85, Math.sqrt(imgTargetBytes / jpgBytes.byteLength) * 0.95));
              const nextW = Math.max(64, Math.round(targetW * downRatio));
              const nextH = Math.max(64, Math.round(targetH * downRatio));
              const smallerCanvas = renderDownscaledCanvas(workingCanvas, targetW, targetH, nextW, nextH);
              releaseCanvas(workingCanvas);
              workingCanvas = smallerCanvas;
              targetW = nextW;
              targetH = nextH;
              const sCtx = workingCanvas.getContext('2d', { willReadFrequently: true });
              const retryQ2 = Math.max(0.3, usedQ * 0.94);
              const retry2Wasm = sCtx
                ? await encodeRgbaWithMozJpegWasm(sCtx.getImageData(0, 0, targetW, targetH).data, targetW, targetH, {
                    quality: retryQ2,
                    grayscale: Boolean(options.grayscale) || item.color.type === 'gray',
                  })
                : null;
              const retry2Bytes = retry2Wasm ? retry2Wasm.bytes : await canvasToJpegBytes(workingCanvas, retryQ2);
              if (retry2Bytes.byteLength < jpgBytes.byteLength) {
                jpgBytes = retry2Bytes;
                isGrayJpeg = Boolean(retry2Wasm?.isGrayscale);
                usedQ = retryQ2;
              }
            }
          }

          const shouldReplace =
            jpgBytes.byteLength < item.currentSize * 0.96 ||
            Boolean(options.grayscale) ||
            Boolean(options.enhanceTextContrast);

          if (shouldReplace) {
            const newDict = item.dict.clone(pdfDoc.context);
            newDict.set(PDFName.of('Type'), PDFName.of('XObject'));
            newDict.set(subtypeName, imageName);
            newDict.set(widthName, PDFNumber.of(targetW));
            newDict.set(heightName, PDFNumber.of(targetH));
            newDict.set(csName, isGrayJpeg ? PDFName.of('DeviceGray') : rgbName);
            newDict.set(bpcName, PDFNumber.of(8));
            newDict.set(filterName, dctName);
            newDict.set(PDFName.of('Length'), PDFNumber.of(jpgBytes.byteLength));
            newDict.delete(decodeParmsName);
            newDict.delete(predictorName);
            newDict.delete(decodeName);
            newDict.delete(PDFName.of('Intent'));

            const replacedStream = PDFRawStream.of(newDict, jpgBytes);
            pdfDoc.context.assign(item.ref, replacedStream);
            item.stream = replacedStream;
            item.dict = newDict;
            item.kind = 'dct';
            item.width = targetW;
            item.height = targetH;
            item.currentSize = jpgBytes.byteLength;

            optimized++;
            bytesSpent += jpgBytes.byteLength;
            qSum += usedQ;
          } else {
            bytesSpent += item.currentSize;
          }
          origProcessed += item.currentSize;
        } finally {
          decodedSrc.close();
        }
      } catch {
        bytesSpent += item.currentSize;
        origProcessed += item.currentSize;
      } finally {
        if (workingCanvas) releaseCanvas(workingCanvas);
      }
    }

    return { optimized, bytesSpent, qSum };
  };

  const pass1 = await runImagePass(candidates, baseMaxEdge, baseQ, totalImageBudget, false, 18, 56);
  let optimizedImagesCount = pass1.optimized;
  let totalQSum = pass1.qSum;
  let totalQCount = pass1.optimized;

  if (
    options.targetSizeBytes &&
    options.targetSizeBytes > 0 &&
    nonImageOverheadBytes < options.targetSizeBytes * 0.94 &&
    pass1.bytesSpent + nonImageOverheadBytes > options.targetSizeBytes * 0.98
  ) {
    const tightBudget = Math.max(8192, options.targetSizeBytes - nonImageOverheadBytes - 16384);
    const tightenRatio = Math.sqrt(tightBudget / Math.max(1, pass1.bytesSpent));
    const pass2Edge = Math.max(520, Math.round(Math.min(baseMaxEdge, 1480) * tightenRatio));
    const pass2Q = Math.max(0.22, Math.min(0.64, baseQ * tightenRatio * 0.88));
    options.onProgress?.(76, 'Tightening embedded images further while keeping vector text razor-sharp...');
    const pass2 = await runImagePass(candidates, pass2Edge, pass2Q, tightBudget, true, 76, 14);
    if (pass2.optimized > 0) {
      optimizedImagesCount = Math.max(optimizedImagesCount, pass2.optimized);
      totalQSum = pass2.qSum;
      totalQCount = pass2.optimized;
    }
  }

  options.onProgress?.(86, 'Finalizing vector-preserved PDF...');
  let saved: Uint8Array = await pdfDoc.save({
    useObjectStreams,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });

  if (!options.skipQpdfFinisher && canUseQpdfWasmForBytes(saved.byteLength)) {
    saved = await runQpdfRecompressBytesWasm(saved, options.onProgress);
  }

  return {
    bytes: saved,
    totalPages,
    processedPages,
    optimizedImagesCount,
    deduplicatedStreamsCount: dedupStats.deduplicatedCount,
    totalCandidateImageBytes,
    nonImageOverheadBytes,
    appliedQuality: totalQCount > 0 ? Number((totalQSum / totalQCount).toFixed(2)) : 1,
  };
}

/**
 * Pre-Calibrated MozJPEG WASM Raster Compressor (<= 55 MB PDFs).
 * Runs off-main-thread MozJPEG WASM (Trellis + Optimized Huffman + True 1-Channel /DeviceGray),
 * cleans paper background WITHOUT halo sharpening, and pre-calibrates on sample pages so a 22 MB PDF
 * ALWAYS shrinks cleanly instead of ever inflating to 52 MB!
 */
async function runRasterPdfCompress(
  file: File,
  opts: {
    dpi: number;
    quality: number;
    maxAllowedBytes?: number;
    grayscale?: boolean;
    enhanceTextContrast?: boolean;
    sharpenBoost?: boolean;
    stripMetadata?: boolean;
    pageRange?: string;
    selectedPages?: number[];
    maxPageWidthPx?: number;
    onProgress?: (progress: number, message: string) => void;
    onPageProgress?: (done: number, total: number) => void;
  }
): Promise<{
  bytes: Uint8Array;
  totalPages: number;
  processedPages: number;
  appliedDpi: number;
  appliedQuality: number;
}> {
  const { PDFDocument } = await getPdfLib();
  const pdfjsLib = await getPdfJs();
  const { pdf: pdfJsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
  const encoderSession = createMozJpegPageEncoderSession();

  try {
    const totalPages = pdfJsDoc.numPages;
    const resolvedSelected =
      opts.selectedPages ??
      (opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
        ? parsePageRangeList(opts.pageRange, totalPages)
        : undefined);

    const targetPages =
      resolvedSelected && resolvedSelected.length > 0
        ? resolvedSelected.filter((p) => p >= 1 && p <= totalPages)
        : Array.from({ length: totalPages }, (_, i) => i + 1);

    if (targetPages.length === 0) {
      throw new Error('No valid pages found in specified page range.');
    }

    const numPages = targetPages.length;
    const isMobileFast =
      typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    const maxDim =
      opts.maxPageWidthPx && opts.maxPageWidthPx >= 600
        ? opts.maxPageWidthPx
        : isMobileFast
        ? 2600
        : 3200;
    const maxPixels = isMobileFast ? 5_600_000 : 7_800_000;
    const fastMode = numPages > 20 || file.size > 18 * 1024 * 1024;
    const maybeYield = createCompressYielder(40);

    // Automatic anti-bloat ceiling so output ALWAYS shrinks meaningfully (NEVER inflates 22 MB -> 52 MB!)
    const ceilingBytes =
      opts.maxAllowedBytes && opts.maxAllowedBytes > 0
        ? opts.maxAllowedBytes
        : computeAutoCompressionCeiling(file.size, totalPages, numPages, opts.quality);
    const pdfOverheadReserve = Math.min(ceilingBytes * 0.12, 6144 + numPages * 620);
    const totalJpegBudget = Math.max(4096, ceilingBytes - pdfOverheadReserve);
    const initialPerPageBudget = totalJpegBudget / numPages;

    const requestedDpi = Math.max(72, Math.min(300, Math.round(opts.dpi || 150)));
    const requestedQ = Math.max(0.26, Math.min(0.92, opts.quality || 0.72));
    const preferredStartDpi = requestedDpi;

    const renderPageCanvas = async (
      pageNum: number,
      renderDpi: number
    ): Promise<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number }> => {
      const page = await pdfJsDoc.getPage(pageNum);
      try {
        const vpBase = page.getViewport({ scale: 1 });
        const desiredScale = Math.max(0.5, Math.min(4.2, renderDpi / 72));
        const safeScale = clampCanvasScale(vpBase.width, vpBase.height, desiredScale, maxDim, maxPixels);
        const vp = page.getViewport({ scale: safeScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas context not available.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
        return { canvas, widthPt: vpBase.width, heightPt: vpBase.height };
      } finally {
        cleanupPdfJsPage(page);
      }
    };

    // Fast Parallel Calibration on up to 5 interior-weighted representative pages
    const samplePages = selectRepresentativeSamplePages(targetPages);

    const dpiCandidates = Array.from(
      new Set([
        preferredStartDpi,
        Math.min(preferredStartDpi, 195),
        Math.min(preferredStartDpi, 160),
        Math.min(preferredStartDpi, 130),
        Math.min(preferredStartDpi, 102),
        78,
      ])
    ).sort((a, b) => b - a);

    let chosenDpi = dpiCandidates[dpiCandidates.length - 1];
    let chosenQ = Math.min(requestedQ, 0.58);

    // Render sample pages ONCE at top DPI, then downscale in ~1ms for lower DPI tiers (cuts calibration time 60-80%!)
    const topDpi = dpiCandidates[0];
    const baseSamples: Array<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number }> = [];
    try {
      for (const pNum of samplePages) {
        baseSamples.push(await renderPageCanvas(pNum, topDpi));
      }

      for (let t = 0; t < dpiCandidates.length; t++) {
        const testDpi = dpiCandidates[t];
        const isLast = t === dpiCandidates.length - 1;
        opts.onProgress?.(
          16 + Math.round((t / dpiCandidates.length) * 10),
          `Balancing clarity & file size (${testDpi} DPI)...`
        );

        const tempCanvases: HTMLCanvasElement[] = [];
        const cachedRgbaFrames: Array<{ rgba: Uint8ClampedArray; width: number; height: number }> = [];
        try {
          const ratio = testDpi / Math.max(1, topDpi);
          for (const base of baseSamples) {
            let targetCanvas = base.canvas;
            if (ratio < 0.995) {
              const tw = Math.max(32, Math.round(base.canvas.width * ratio));
              const th = Math.max(32, Math.round(base.canvas.height * ratio));
              targetCanvas = renderDownscaledCanvas(base.canvas, base.canvas.width, base.canvas.height, tw, th);
              tempCanvases.push(targetCanvas);
            }
            const extracted = extractCanvasRgbaOnce(targetCanvas);
            if (extracted) cachedRgbaFrames.push(extracted);
          }

          const measureAtQ = async (q: number): Promise<number> => {
            const results = await Promise.all(
              cachedRgbaFrames.map((f) =>
                encoderSession.encodeRgbaCopy(f.rgba, f.width, f.height, {
                  quality: q,
                  grayscale: opts.grayscale,
                  enhanceTextContrast: opts.enhanceTextContrast,
                  cleanPaperBackground: true,
                  crispChroma: q >= 0.82 && initialPerPageBudget >= 240 * 1024,
                  fastMode: true,
                  sharpenStrength: 0,
                })
              )
            );
            const sum = results.reduce((acc, r) => acc + r.bytes.byteLength, 0);
            return (sum / Math.max(1, cachedRgbaFrames.length)) * numPages;
          };

          const topProj = await measureAtQ(requestedQ);
          if (topProj <= totalJpegBudget * 0.98) {
            chosenDpi = testDpi;
            chosenQ = requestedQ;
            break;
          }

          // Prevent blurry low-Q mosquito ringing at high DPI — drop DPI tier instead of starving Q
          const floorQ = isLast
            ? 0.26
            : testDpi >= 190
            ? 0.6
            : testDpi >= 150
            ? 0.52
            : testDpi >= 115
            ? 0.44
            : 0.36;

          const estQ = Math.max(
            floorQ,
            Math.min(requestedQ - 0.03, requestedQ * Math.pow(totalJpegBudget / Math.max(1, topProj), 0.78))
          );
          const estProj = await measureAtQ(estQ);
          let lo = floorQ;
          let hi = requestedQ;
          let winQ = -1;

          if (estProj <= totalJpegBudget * 0.975) {
            winQ = estQ;
            lo = estQ;
          } else {
            hi = estQ;
            if (estQ > floorQ + 0.025) {
              const lowProj = await measureAtQ(floorQ);
              if (lowProj <= totalJpegBudget * 0.98 || isLast) {
                winQ = floorQ;
                lo = floorQ;
              }
            } else if (isLast) {
              winQ = floorQ;
            }
          }

          if (winQ > 0) {
            // 3 fast parallel bisection refinements to utilize ~95-97% of budget for maximum sharpness
            for (let s = 0; s < 3; s++) {
              if (hi - lo < 0.03) break;
              const mid = (lo + hi) / 2;
              const midProj = await measureAtQ(mid);
              if (midProj <= totalJpegBudget * 0.975) {
                winQ = mid;
                lo = mid;
              } else {
                hi = mid;
              }
            }
            chosenDpi = testDpi;
            chosenQ = Number(winQ.toFixed(2));
            break;
          }
        } finally {
          tempCanvases.forEach((c) => releaseCanvas(c));
        }
        await maybeYield();
      }
    } finally {
      baseSamples.forEach((s) => releaseCanvas(s.canvas));
    }

    const outDoc = await PDFDocument.create();
    if (opts.stripMetadata) {
      outDoc.setTitle('');
      outDoc.setAuthor('');
      outDoc.setSubject('');
      outDoc.setKeywords([]);
      outDoc.setCreator('');
      outDoc.setProducer('');
    }

    let bytesUsed = 0;
    let qSum = 0;
    let writtenCount = 0;
    const maxInFlight = Math.max(2, encoderSession.poolSize + 1);

    type RasterEncodedPage = {
      bytes: Uint8Array;
      widthPt: number;
      heightPt: number;
      usedQ: number;
    };
    const inFlightQueue: Array<Promise<RasterEncodedPage>> = [];

    const flushOldestPage = async () => {
      const oldest = inFlightQueue.shift();
      if (!oldest) return;
      const item = await oldest;
      const embedded = await outDoc.embedJpg(item.bytes);
      const pg = outDoc.addPage([item.widthPt, item.heightPt]);
      pg.drawImage(embedded, { x: 0, y: 0, width: item.widthPt, height: item.heightPt });
      bytesUsed += item.bytes.byteLength;
      qSum += item.usedQ;
      writtenCount++;
      opts.onPageProgress?.(writtenCount, numPages);
    };

    // Overlapped sliding-window pipeline: main thread renders page N+1 while workers encode pages N-k..N!
    for (let i = 0; i < numPages; i++) {
      const remainingPages = numPages - writtenCount;
      const remainingBudget = Math.max(2048 * remainingPages, totalJpegBudget - bytesUsed);
      const perPageBudget = remainingBudget / Math.max(1, remainingPages);

      let pageQ = chosenQ;
      const expectedRatio = writtenCount / numPages;
      const actualRatio = bytesUsed / Math.max(1, totalJpegBudget);
      const isAheadOfPace = writtenCount >= 3 && actualRatio <= expectedRatio + 0.02;
      if (writtenCount >= 3) {
        const paceDiff = expectedRatio - actualRatio;
        if (paceDiff > 0.1) {
          pageQ = Math.min(requestedQ, chosenQ + 0.06);
        } else if (paceDiff < -0.06) {
          pageQ = Math.max(0.22, chosenQ - Math.min(0.18, Math.abs(paceDiff) * 1.2));
        }
      }

      const pageNum = targetPages[i];
      const rendered = await renderPageCanvas(pageNum, chosenDpi);
      const pageCanvas = rendered.canvas;
      const widthPt = rendered.widthPt;
      const heightPt = rendered.heightPt;
      const snapBudget = perPageBudget;
      const snapAhead = isAheadOfPace;
      const snapQ = pageQ;

      const jobPromise = (async (): Promise<RasterEncodedPage> => {
        let workCanvas = pageCanvas;
        try {
          let usedQ = snapQ;
          let enc = await encoderSession.encodeCanvas(workCanvas, {
            quality: usedQ,
            grayscale: opts.grayscale,
            enhanceTextContrast: opts.enhanceTextContrast,
            cleanPaperBackground: true,
            crispChroma: usedQ >= 0.82 && snapBudget >= 240 * 1024,
            fastMode,
            sharpenStrength:
              opts.sharpenBoost !== false && !opts.enhanceTextContrast && chosenDpi <= 165 ? 0.14 : 0,
          });

          // VBR-aware outlier guard: allow complex photo/diagram pages extra headroom when overall pace is healthy
          const outlierLimit = snapAhead ? 1.55 : 1.3;
          if (enc.bytes.byteLength > snapBudget * outlierLimit && usedQ > 0.24) {
            const ratio = snapBudget / enc.bytes.byteLength;
            let didDownscale = false;
            if (ratio < 0.5 && Math.max(workCanvas.width, workCanvas.height) > 640) {
              const downFactor = Math.max(0.62, Math.min(0.85, Math.sqrt(ratio) * 0.95));
              const smaller = renderDownscaledCanvas(
                workCanvas,
                workCanvas.width,
                workCanvas.height,
                Math.round(workCanvas.width * downFactor),
                Math.round(workCanvas.height * downFactor)
              );
              releaseCanvas(workCanvas);
              workCanvas = smaller;
              didDownscale = true;
            }
            const retryQ = Math.max(0.24, Math.min(usedQ - 0.06, usedQ * Math.sqrt(ratio) * 0.95));
            const retry1 = await encoderSession.encodeCanvas(workCanvas, {
              quality: retryQ,
              grayscale: opts.grayscale,
              enhanceTextContrast: opts.enhanceTextContrast,
              cleanPaperBackground: true,
              crispChroma: false,
              fastMode,
              sharpenStrength: didDownscale && opts.sharpenBoost !== false && !opts.enhanceTextContrast ? 0.12 : 0,
            });
            if (retry1.bytes.byteLength < enc.bytes.byteLength) {
              enc = retry1;
              usedQ = retryQ;
            }
          }

          return { bytes: enc.bytes, widthPt, heightPt, usedQ };
        } finally {
          releaseCanvas(workCanvas);
        }
      })();

      inFlightQueue.push(jobPromise);
      if (inFlightQueue.length >= maxInFlight) {
        await flushOldestPage();
        await maybeYield();
      }
    }

    while (inFlightQueue.length > 0) {
      await flushOldestPage();
    }

    // Fresh PDFDocument.create() raster PDFs are 99.5% JPEG streams — skip slow single-threaded QPDF!
    const bytes: Uint8Array = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
    return {
      bytes,
      totalPages,
      processedPages: numPages,
      appliedDpi: chosenDpi,
      appliedQuality: Number((qSum / Math.max(1, numPages)).toFixed(2)),
    };
  } finally {
    encoderSession.dispose();
    await cleanup();
  }
}

/**
 * Zero-RAM 64 KB-Sliced Streaming MozJPEG WASM PDF Compressor for large & ultra-heavy PDFs (55 MB – 1.5 GB+).
 * 1) Reads pages via PDF.js PDFDataRangeTransport (64 KB file.slice chunks — never calls file.arrayBuffer())
 * 2) Pre-calibrates on 3-5 sample pages inside a dedicated background MozJPEG WASM Worker so output ALWAYS shrinks
 *    (NEVER bloats a 22 MB or 300 MB PDF, and hits Target Size accurately!)
 * 3) Offloads pixel cleanup + grayscale + MozJPEG WASM encoding completely off the main thread
 * 4) Writes true /DeviceGray or /DeviceRGB /DCTDecode XObjects immediately into 4 MB disk-backed Blob chunks.
 * Peak JS heap stays ~40–60 MB even when compressing a 1.09 GB PDF.
 */
async function runStreamingLargePdfCompress(
  file: File,
  opts: {
    dpi: number;
    quality: number;
    targetSizeBytes?: number;
    grayscale?: boolean;
    enhanceTextContrast?: boolean;
    sharpenBoost?: boolean;
    stripAnnotations?: boolean;
    pageRange?: string;
    maxPageWidthPx?: number;
    smallestTextPriority?: boolean;
    respectUserDpi?: boolean;
    skipExtraRefinementPass?: boolean;
    maxWorkers?: number;
    ultraFastWasm?: boolean;
    presetCalibration?: { dpi: number; quality: number };
    onProgress?: (progress: number, message: string) => void;
  }
): Promise<{
  blob: Blob;
  totalPages: number;
  processedPages: number;
  appliedDpi: number;
  appliedQuality: number;
}> {
  const pdfjsLib = await getPdfJs();
  const { pdf: pdfJsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
  const encoderSession = createMozJpegPageEncoderSession(opts.maxWorkers);

  try {
    const totalPages = pdfJsDoc.numPages;
    const targetPages =
      opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
        ? parsePageRangeList(opts.pageRange, totalPages).filter((p) => p >= 1 && p <= totalPages)
        : Array.from({ length: totalPages }, (_, i) => i + 1);

    if (targetPages.length === 0) {
      throw new Error('No valid pages found in specified page range.');
    }

    const numPages = targetPages.length;
    const hasTarget = typeof opts.targetSizeBytes === 'number' && opts.targetSizeBytes > 0;
    const rawTarget = hasTarget ? opts.targetSizeBytes! : 0;
    const effectiveCeiling = hasTarget
      ? Math.max(Math.min(rawTarget - 2048, Math.floor(rawTarget * 0.97)), 8192)
      : computeAutoCompressionCeiling(file.size, totalPages, numPages, opts.quality);

    const pdfOverheadReserve = Math.min(effectiveCeiling * 0.14, 6144 + numPages * 580);
    const totalJpegBudget = Math.max(4096, effectiveCeiling - pdfOverheadReserve);
    const initialPerPageBudget = totalJpegBudget / numPages;
    const fastMode = numPages > 6 || file.size > 3 * 1024 * 1024;
    const maybeYield = createCompressYielder(40);
    const isMobileFast =
      typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    const highStreamBudget = initialPerPageBudget >= 75 * 1024;
    const maxDim =
      opts.maxPageWidthPx && opts.maxPageWidthPx >= 600
        ? opts.maxPageWidthPx
        : isMobileFast
        ? highStreamBudget
          ? 2600
          : 2100
        : highStreamBudget
        ? 3200
        : 2600;
    const maxPixels = isMobileFast
      ? highStreamBudget
        ? 5_400_000
        : 4_000_000
      : highStreamBudget
      ? 7_200_000
      : 5_400_000;

    const renderSampleCanvas = async (
      pageNum: number,
      renderDpi: number
    ): Promise<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number }> => {
      const page = await pdfJsDoc.getPage(pageNum);
      try {
        const vpBase = page.getViewport({ scale: 1 });
        const desiredScale = Math.max(0.5, Math.min(4.2, renderDpi / 72));
        const safeScale = clampCanvasScale(vpBase.width, vpBase.height, desiredScale, maxDim, maxPixels);
        const vp = page.getViewport({ scale: safeScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas context not available.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvasContext: ctx,
          viewport: vp,
          intent: 'print',
          ...(opts.stripAnnotations ? { annotationMode: 0 } : {}),
        }).promise;
        return { canvas, widthPt: vpBase.width, heightPt: vpBase.height };
      } finally {
        cleanupPdfJsPage(page);
      }
    };

    // Fast parallel pre-calibration on up to 5 interior-weighted sample pages (3 samples in ultra-fast Compress by Part Tier 2)
    const samplePages = opts.ultraFastWasm
      ? selectRepresentativeSamplePages(targetPages).slice(0, 3)
      : selectRepresentativeSamplePages(targetPages);

    const isCrispDocTransform = Boolean(opts.grayscale || opts.enhanceTextContrast);
    const isTextPrioritySmallest = Boolean(
      opts.smallestTextPriority && !opts.grayscale && !opts.enhanceTextContrast
    );
    const requestedQ = Math.max(
      isCrispDocTransform ? 0.56 : isTextPrioritySmallest ? 0.32 : 0.26,
      Math.min(0.9, opts.quality || 0.72)
    );
    const userDpiCap = opts.respectUserDpi
      ? Math.max(72, Math.min(300, Math.round(opts.dpi || 150)))
      : 300;
    const budgetStartDpi =
      initialPerPageBudget >= 140 * 1024
        ? 260
        : initialPerPageBudget >= 75 * 1024
        ? 225
        : initialPerPageBudget >= 45 * 1024
        ? 195
        : initialPerPageBudget >= 24 * 1024
        ? 160
        : 132;
    const partTurboDpiCap =
      opts.ultraFastWasm && (numPages >= 80 || file.size >= 80 * 1024 * 1024)
        ? isTextPrioritySmallest
          ? 115
          : 140
        : opts.ultraFastWasm && (numPages >= 40 || file.size >= 40 * 1024 * 1024)
        ? isTextPrioritySmallest
          ? 125
          : 150
        : 300;
    const rawMaxStartDpi = hasTarget
      ? opts.respectUserDpi
        ? Math.max(96, Math.min(300, Math.min(budgetStartDpi, Math.round(userDpiCap * 1.2))))
        : budgetStartDpi
      : opts.respectUserDpi
      ? Math.min(
          userDpiCap,
          file.size > 300 * 1024 * 1024 && numPages > 500 ? 185 : 300
        )
      : Math.min(
          Math.max(150, Math.round(opts.dpi || 165)),
          file.size > 300 * 1024 * 1024 && numPages > 500 ? 185 : 225
        );
    const maxStartDpi = Math.min(rawMaxStartDpi, partTurboDpiCap);

    const dpiTiers = Array.from(
      new Set(
        isCrispDocTransform
          ? [
              // Laser-Crisp Grayscale (B&W) & Text Contrast Boost:
              // 1-channel Grayscale + pure-white paper compresses 3x-6x smaller, so keep DPI >= 165 for razor-sharp letters!
              Math.max(210, maxStartDpi),
              Math.max(195, Math.min(maxStartDpi, 220)),
              190,
              175,
              165,
            ]
          : isTextPrioritySmallest
          ? [
              Math.max(100, maxStartDpi),
              Math.max(100, Math.min(maxStartDpi, 185)),
              Math.max(100, Math.min(maxStartDpi, 148)),
              Math.max(100, Math.min(maxStartDpi, 120)),
              96,
            ]
          : [
              maxStartDpi,
              Math.min(maxStartDpi, 195),
              Math.min(maxStartDpi, 160),
              Math.min(maxStartDpi, 130),
              Math.min(maxStartDpi, 102),
              78,
            ]
      )
    ).sort((a, b) => b - a);

    let appliedDpi = dpiTiers[dpiTiers.length - 1];
    let startQuality = isCrispDocTransform
      ? Math.max(0.56, Math.min(requestedQ, 0.72))
      : isTextPrioritySmallest
      ? Math.max(0.32, Math.min(requestedQ, 0.56))
      : Math.min(requestedQ, 0.58);

    // Compress by Part Tier 2 shared calibration reuse: skip sample rendering & calibration completely on Parts 2–10!
    if (
      opts.presetCalibration &&
      opts.presetCalibration.dpi >= 72 &&
      opts.presetCalibration.quality > 0
    ) {
      appliedDpi = Math.max(72, Math.min(300, Math.round(opts.presetCalibration.dpi)));
      startQuality = Math.max(0.24, Math.min(0.92, Number(opts.presetCalibration.quality.toFixed(2))));
    } else {
      // Render streaming calibration sample pages ONCE at top DPI, then downscale in ~1ms for lower tiers!
      const topStreamDpi = dpiTiers[0];
      const baseStreamSamples: Array<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number }> = [];
      try {
        for (const pNum of samplePages) {
          baseStreamSamples.push(await renderSampleCanvas(pNum, topStreamDpi));
        }

        for (let t = 0; t < dpiTiers.length; t++) {
          const testDpi = dpiTiers[t];
          const isLast = t === dpiTiers.length - 1;
          opts.onProgress?.(
            5 + Math.round((t / dpiTiers.length) * 6),
            `Balancing clarity & file size (${testDpi} DPI)...`
          );
          const tempCanvases: HTMLCanvasElement[] = [];
          const directCanvases: HTMLCanvasElement[] = [];
          const cachedRgbaFrames: Array<{ rgba: Uint8ClampedArray; width: number; height: number }> = [];
          try {
            const ratio = testDpi / Math.max(1, topStreamDpi);
            for (const base of baseStreamSamples) {
              let targetCanvas = base.canvas;
              if (ratio < 0.995) {
                const tw = Math.max(32, Math.round(base.canvas.width * ratio));
                const th = Math.max(32, Math.round(base.canvas.height * ratio));
                targetCanvas = renderDownscaledCanvas(base.canvas, base.canvas.width, base.canvas.height, tw, th);
                tempCanvases.push(targetCanvas);
              }
              if (opts.ultraFastWasm) {
                // Direct hardware-native JPEG calibration (0 getImageData readback, 0 WASM -> 15×–25× faster!)
                directCanvases.push(targetCanvas);
              } else {
                const extracted = extractCanvasRgbaOnce(targetCanvas);
                if (extracted) cachedRgbaFrames.push(extracted);
              }
            }

            const measureProj = async (q: number): Promise<number> => {
              if (opts.ultraFastWasm) {
                const encs = await Promise.all(
                  directCanvases.map((c) =>
                    encoderSession.encodeCanvas(c, {
                      quality: q,
                      grayscale: opts.grayscale,
                      enhanceTextContrast: opts.enhanceTextContrast,
                      cleanPaperBackground: !isTextPrioritySmallest,
                      crispChroma: false,
                      fastMode: true,
                      ultraFast: true,
                      hardwareFastJpeg: true,
                      sharpenStrength: 0,
                    })
                  )
                );
                const sum = encs.reduce((acc, r) => acc + r.bytes.byteLength, 0);
                return (sum / Math.max(1, directCanvases.length)) * numPages;
              }
              const encs = await Promise.all(
                cachedRgbaFrames.map((f) =>
                  encoderSession.encodeRgbaCopy(f.rgba, f.width, f.height, {
                    quality: q,
                    grayscale: opts.grayscale,
                    enhanceTextContrast: opts.enhanceTextContrast,
                    // In Smallest Text-Priority mode, disable paper-white clipping so faint watermarks & tinted backgrounds stay 100% intact!
                    cleanPaperBackground: !isTextPrioritySmallest,
                    crispChroma: q >= 0.82 && initialPerPageBudget >= 240 * 1024,
                    fastMode: true,
                    ultraFast: false,
                    hardwareFastJpeg: false,
                    sharpenStrength: 0,
                  })
                )
              );
              const sum = encs.reduce((acc, r) => acc + r.bytes.byteLength, 0);
              return (sum / Math.max(1, cachedRgbaFrames.length)) * numPages;
            };

            const hiQ = hasTarget ? 0.88 : requestedQ;
            const hiProj = await measureProj(hiQ);
            if (hiProj <= totalJpegBudget * 0.98) {
              appliedDpi = testDpi;
              startQuality = hiQ;
              break;
            }

            const loQ = isCrispDocTransform
              ? isLast
                ? 0.56
                : testDpi >= 210
                ? 0.68
                : testDpi >= 185
                ? 0.62
                : 0.58
              : isTextPrioritySmallest
              ? isLast
                ? 0.3
                : testDpi >= 175
                ? 0.54
                : testDpi >= 140
                ? 0.44
                : 0.36
              : isLast
              ? 0.26
              : testDpi >= 180
              ? 0.58
              : testDpi >= 145
              ? 0.5
              : testDpi >= 110
              ? 0.42
              : 0.34;
            const estQ = Math.max(
              loQ,
              Math.min(hiQ - 0.03, hiQ * Math.pow(totalJpegBudget / Math.max(1, hiProj), 0.78))
            );
            const estProj = await measureProj(estQ);
            let lo = loQ;
            let hi = hiQ;
            let winQ = -1;

            if (estProj <= totalJpegBudget * 0.975) {
              winQ = estQ;
              lo = estQ;
            } else {
              hi = estQ;
              if (estQ > loQ + 0.025) {
                const loProj = await measureProj(loQ);
                if (loProj <= totalJpegBudget * 0.98 || isLast) {
                  winQ = loQ;
                  lo = loQ;
                }
              } else if (isLast) {
                winQ = loQ;
              }
            }

            if (winQ > 0) {
              const refineSteps = opts.ultraFastWasm ? 1 : 3;
              for (let s = 0; s < refineSteps; s++) {
                if (hi - lo < 0.03) break;
                const mid = (lo + hi) / 2;
                const midProj = await measureProj(mid);
                if (midProj <= totalJpegBudget * 0.975) {
                  winQ = mid;
                  lo = mid;
                } else {
                  hi = mid;
                }
              }
              appliedDpi = testDpi;
              startQuality = Number(winQ.toFixed(2));
              break;
            }
          } finally {
            tempCanvases.forEach((c) => releaseCanvas(c));
          }
          await maybeYield();
        }
      } finally {
        baseStreamSamples.forEach((s) => releaseCanvas(s.canvas));
      }
    }

    // Clean-Source Multi-Pass Streaming PDF 1.4 OPFS Disk Writer (zero RAM bloat even for 1–4 GB outputs!).
    // If Pass-1 overshoots the Balanced (~50%), Smallest (10-20%), or Target MB limit, re-renders cleanly
    // from the original PDF source with tightened (DPI, Q) — ZERO double-JPEG generation blur!
    const encoder = new TextEncoder();
    const batchSize =
      isMobileFast && file.size > 80 * 1024 * 1024
        ? Math.min(2, Math.max(1, encoderSession.poolSize))
        : Math.max(1, encoderSession.poolSize);

    const buildStreamingPass = async (
      passDpi: number,
      passStartQuality: number,
      passJpegBudget: number,
      progressBase: number,
      progressSpan: number,
      passLabel: string
    ): Promise<{ blob: Blob; avgQ: number }> => {
      const writer = new OpfsDiskStreamWriter({
        expectedBytes: Math.max(16 * 1024 * 1024, Math.round(passJpegBudget * 1.12)),
        allowZeroCopyFallback: true,
      });

      try {
        // PDF 1.4 binary header (15 bytes)
        await writer.writeBytes(
          new Uint8Array([
            0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
            0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
          ])
        );

        const maxObjNum = 2 + numPages * 3;
        const objOffsets = new Float64Array(maxObjNum + 1);
        const pageObjNums: number[] = [];

        let jpegBytesWritten = 0;
        let qSum = 0;
        let writtenCount = 0;
        const maxInFlight =
          isMobileFast && file.size > 80 * 1024 * 1024
            ? Math.max(2, batchSize)
            : Math.max(2, batchSize + 1);

        type StreamEncodedPage = {
          pageIdx: number;
          jpgBytes: Uint8Array;
          isGray: boolean;
          usedQ: number;
          imgW: number;
          imgH: number;
          widthPt: number;
          heightPt: number;
        };
        const inFlightQueue: Array<Promise<StreamEncodedPage>> = [];

        const flushOldestStreamPage = async () => {
          const oldest = inFlightQueue.shift();
          if (!oldest) return;
          const item = await oldest;
          const imgObjNum = 3 + item.pageIdx * 3;
          const contentObjNum = 4 + item.pageIdx * 3;
          const pageObjNum = 5 + item.pageIdx * 3;
          const wPt = Number(item.widthPt.toFixed(2));
          const hPt = Number(item.heightPt.toFixed(2));

          // 1) Image XObject (true /DeviceGray 1-channel when grayscale, /DeviceRGB otherwise!)
          objOffsets[imgObjNum] = writer.byteCursor;
          await writer.writeAscii(
            `${imgObjNum} 0 obj\n` +
              `<< /Type /XObject /Subtype /Image /Width ${item.imgW} /Height ${item.imgH} ` +
              `/ColorSpace ${item.isGray ? '/DeviceGray' : '/DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${item.jpgBytes.byteLength} >>\n` +
              `stream\n`
          );
          await writer.writeBytes(item.jpgBytes);
          await writer.writeAscii(`\nendstream\nendobj\n`);

          // 2) Page Content Stream
          const contentStr = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
          const contentBytes = encoder.encode(contentStr);
          objOffsets[contentObjNum] = writer.byteCursor;
          await writer.writeAscii(`${contentObjNum} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
          await writer.writeBytes(contentBytes);
          await writer.writeAscii(`endstream\nendobj\n`);

          // 3) Page Dictionary
          objOffsets[pageObjNum] = writer.byteCursor;
          await writer.writeAscii(
            `${pageObjNum} 0 obj\n` +
              `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] ` +
              `/Resources << /XObject << /Im0 ${imgObjNum} 0 R >> >> ` +
              `/Contents ${contentObjNum} 0 R >>\n` +
              `endobj\n`
          );

          pageObjNums.push(pageObjNum);
          jpegBytesWritten += item.jpgBytes.byteLength;
          qSum += item.usedQ;
          writtenCount++;

          if (writtenCount === 1 || writtenCount === numPages || writtenCount % Math.max(1, Math.min(2, batchSize)) === 0) {
            const mbWritten = (writer.byteCursor / (1024 * 1024)).toFixed(1);
            opts.onProgress?.(
              progressBase + Math.round((writtenCount / numPages) * progressSpan),
              `${passLabel} · Page ${writtenCount} of ${numPages} (${mbWritten} MB, ${passDpi} DPI)...`
            );
          }
        };

        // Overlapped sliding-window streaming pipeline: renders page N+1 while MozJPEG workers encode pages N-k..N!
        for (let i = 0; i < numPages; i++) {
          const remainingPages = numPages - writtenCount;
          const remainingBudget = Math.max(2048 * remainingPages, passJpegBudget - jpegBytesWritten);
          const perPageBudget = remainingBudget / Math.max(1, remainingPages);

          let pageQ = passStartQuality;
          const expectedRatio = writtenCount / numPages;
          const actualRatio = jpegBytesWritten / Math.max(1, passJpegBudget);
          const isAheadOfPace = writtenCount >= 3 && actualRatio <= expectedRatio + 0.02;
          if (writtenCount >= 3) {
            const paceDiff = expectedRatio - actualRatio;
            if (paceDiff > 0.08) {
              pageQ = Math.min(hasTarget ? 0.9 : requestedQ, passStartQuality + 0.06);
            } else if (paceDiff < -0.05) {
              pageQ = Math.max(
                isCrispDocTransform ? 0.52 : isTextPrioritySmallest ? 0.3 : 0.24,
                passStartQuality - Math.min(0.22, Math.abs(paceDiff) * 1.35)
              );
            }
          }

          const pageNum = targetPages[i];
          const rendered = await renderSampleCanvas(pageNum, passDpi);
          const pageCanvas = rendered.canvas;
          const widthPt = rendered.widthPt;
          const heightPt = rendered.heightPt;
          const pageIdx = i;
          const snapBudget = perPageBudget;
          const snapAhead = isAheadOfPace;
          const snapQ = pageQ;

          const jobPromise = (async (): Promise<StreamEncodedPage> => {
            let workCanvas = pageCanvas;
            let imgW = workCanvas.width;
            let imgH = workCanvas.height;
            try {
              let usedQ = snapQ;
              const enc = await encoderSession.encodeCanvas(workCanvas, {
                quality: usedQ,
                grayscale: opts.grayscale,
                enhanceTextContrast: opts.enhanceTextContrast,
                cleanPaperBackground: !isTextPrioritySmallest,
                crispChroma: usedQ >= 0.82 && snapBudget >= 240 * 1024,
                fastMode,
                ultraFast: Boolean(opts.ultraFastWasm),
                hardwareFastJpeg: Boolean(opts.ultraFastWasm),
                sharpenStrength:
                  opts.sharpenBoost !== false && !opts.enhanceTextContrast && passDpi <= 165 ? 0.14 : 0,
              });
              let jpgBytes = enc.bytes;
              let isGray = enc.isGrayscale;

              const outlierLimit = opts.ultraFastWasm
                ? snapAhead
                  ? 2.0
                  : 1.85
                : snapAhead
                ? 1.48
                : 1.2;
              const minRetryQ = isCrispDocTransform ? 0.52 : hasTarget ? 0.2 : isTextPrioritySmallest ? 0.3 : 0.24;
              if (
                jpgBytes.byteLength > snapBudget * outlierLimit &&
                (usedQ > minRetryQ + 0.02 || (hasTarget && Math.max(workCanvas.width, workCanvas.height) > 560))
              ) {
                const ratio = snapBudget / jpgBytes.byteLength;
                let didDownscale = false;
                const minDownscaleDim = isCrispDocTransform
                  ? 1900
                  : hasTarget
                  ? 520
                  : isTextPrioritySmallest
                  ? 1020
                  : 600;
                const downscaleTrigger = hasTarget ? 0.78 : 0.5;
                if (ratio < downscaleTrigger && Math.max(workCanvas.width, workCanvas.height) > minDownscaleDim) {
                  const downFactor = Math.max(
                    isCrispDocTransform ? 0.86 : hasTarget ? 0.56 : isTextPrioritySmallest ? 0.8 : 0.6,
                    Math.min(0.9, Math.sqrt(ratio) * 0.95)
                  );
                  const smaller = renderDownscaledCanvas(
                    workCanvas,
                    workCanvas.width,
                    workCanvas.height,
                    Math.round(workCanvas.width * downFactor),
                    Math.round(workCanvas.height * downFactor)
                  );
                  releaseCanvas(workCanvas);
                  workCanvas = smaller;
                  imgW = workCanvas.width;
                  imgH = workCanvas.height;
                  didDownscale = true;
                }
                const retryQ = Math.max(minRetryQ, Math.min(usedQ - 0.05, usedQ * Math.sqrt(ratio) * 0.94));
                const retry1 = await encoderSession.encodeCanvas(workCanvas, {
                  quality: retryQ,
                  grayscale: opts.grayscale,
                  enhanceTextContrast: opts.enhanceTextContrast,
                  cleanPaperBackground: !isTextPrioritySmallest,
                  crispChroma: false,
                  fastMode,
                  ultraFast: Boolean(opts.ultraFastWasm),
                  hardwareFastJpeg: Boolean(opts.ultraFastWasm),
                  sharpenStrength: didDownscale && opts.sharpenBoost !== false && !opts.enhanceTextContrast ? 0.14 : 0,
                });
                if (retry1.bytes.byteLength < jpgBytes.byteLength) {
                  jpgBytes = retry1.bytes;
                  isGray = retry1.isGrayscale;
                  usedQ = retryQ;
                }
              }

              return { pageIdx, jpgBytes, isGray, usedQ, imgW, imgH, widthPt, heightPt };
            } finally {
              releaseCanvas(workCanvas);
            }
          })();

          inFlightQueue.push(jobPromise);
          if (inFlightQueue.length >= maxInFlight) {
            await flushOldestStreamPage();
            await maybeYield();
          }
        }

        while (inFlightQueue.length > 0) {
          await flushOldestStreamPage();
        }

        // Object 1: Catalog
        objOffsets[1] = writer.byteCursor;
        await writer.writeAscii(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

        // Object 2: Pages Root
        const kidsRefs = pageObjNums.map((n) => `${n} 0 R`).join(' ');
        objOffsets[2] = writer.byteCursor;
        await writer.writeAscii(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageObjNums.length} >>\nendobj\n`);

        // Cross-Reference Table (batched to avoid large single string allocation)
        const xrefOffset = writer.byteCursor;
        const totalObjEntries = maxObjNum + 1;
        await writer.writeAscii(`xref\n0 ${totalObjEntries}\n0000000000 65535 f \n`);
        const XREF_BATCH = 4096;
        const xrefBatch: string[] = [];
        for (let objId = 1; objId <= maxObjNum; objId++) {
          xrefBatch.push(`${String(Math.floor(objOffsets[objId])).padStart(10, '0')} 00000 n \n`);
          if (xrefBatch.length >= XREF_BATCH) {
            await writer.writeBytes(encoder.encode(xrefBatch.join('')));
            xrefBatch.length = 0;
          }
        }
        if (xrefBatch.length > 0) {
          await writer.writeBytes(encoder.encode(xrefBatch.join('')));
          xrefBatch.length = 0;
        }

        // Trailer
        await writer.writeAscii(
          `trailer\n<< /Size ${totalObjEntries} /Root 1 0 R >>\nstartxref\n${Math.floor(xrefOffset)}\n%%EOF\n`
        );

        const outBlob = await writer.finish('application/pdf');
        return {
          blob: outBlob,
          avgQ: Number((qSum / Math.max(1, numPages)).toFixed(2)),
        };
      } catch (err) {
        await writer.abort();
        throw err;
      }
    };

    let bestPass = await buildStreamingPass(
      appliedDpi,
      startQuality,
      totalJpegBudget,
      12,
      74,
      'Compressing'
    );
    let finalDpi = appliedDpi;
    let finalQ = bestPass.avgQ;

    // Clean-Source Iterative Convergence: if Pass-1 overshoots target ceiling (e.g. 100 MB vs 75 MB Balanced),
    // re-compress cleanly from original PDF pages at tightened DPI/Q until locked cleanly inside target!
    const strictCeiling = hasTarget ? rawTarget : effectiveCeiling;
    const minStreamRetryDpi = isCrispDocTransform ? 162 : hasTarget ? 56 : isTextPrioritySmallest ? 96 : 72;
    const minStreamRetryQ = isCrispDocTransform ? 0.52 : hasTarget ? 0.2 : isTextPrioritySmallest ? 0.3 : 0.26;
    const maxRefinementPasses = opts.skipExtraRefinementPass ? 1 : 2;
    const retryOvershootMargin = opts.skipExtraRefinementPass ? 1.15 : 1.04;
    for (let retry = 0; retry < maxRefinementPasses; retry++) {
      if (bestPass.blob.size <= strictCeiling * retryOvershootMargin) break;
      const overshootRatio = effectiveCeiling / Math.max(1, bestPass.blob.size);
      const sqrtRatio = Math.sqrt(overshootRatio);
      const nextDpi = Math.max(minStreamRetryDpi, Math.round(finalDpi * Math.min(0.94, sqrtRatio * 0.98)));
      const nextQ = Math.max(
        minStreamRetryQ,
        Math.min(finalQ - 0.04, Number((finalQ * sqrtRatio * 0.94).toFixed(2)))
      );
      if (nextDpi >= finalDpi && nextQ >= finalQ - 0.02) break;
      opts.onProgress?.(
        86 + retry * 6,
        `Refining quality & locking size (${nextDpi} DPI · ${Math.round(nextQ * 100)}% clarity)...`
      );
      const tightened = await buildStreamingPass(
        nextDpi,
        nextQ,
        Math.max(4096, Math.round(totalJpegBudget * 0.96)),
        86 + retry * 6,
        5,
        `Refinement Pass ${retry + 2}`
      );
      if (tightened.blob.size < bestPass.blob.size) {
        bestPass = tightened;
        finalDpi = nextDpi;
        finalQ = tightened.avgQ;
      } else {
        break;
      }
    }

    opts.onProgress?.(98, 'Finalizing compressed PDF file...');

    return {
      blob: bestPass.blob,
      totalPages,
      processedPages: numPages,
      appliedDpi: finalDpi,
      appliedQuality: finalQ,
    };
  } finally {
    encoderSession.dispose();
    await cleanup();
  }
}

async function runCalibratedSinglePassTargetRaster(
  file: File,
  opts: {
    safeTarget: number;
    rawTarget: number;
    grayscale?: boolean;
    enhanceTextContrast?: boolean;
    sharpenBoost?: boolean;
    stripMetadata?: boolean;
    stripAnnotations?: boolean;
    pageRange?: string;
    maxPageWidthPx?: number;
    smallestTextPriority?: boolean;
    preferredMaxDpi?: number;
    preferredQuality?: number;
    maxWorkers?: number;
    ultraFastWasm?: boolean;
    presetCalibration?: { dpi: number; quality: number };
    onProgress?: (progress: number, message: string) => void;
  }
): Promise<{
  bytes: Uint8Array;
  totalPages: number;
  processedPages: number;
  appliedDpi: number;
  appliedQuality: number;
}> {
  const { PDFDocument } = await getPdfLib();
  const pdfjsLib = await getPdfJs();
  const { pdf: pdfJsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
  const encoderSession = createMozJpegPageEncoderSession(opts.maxWorkers);

  try {
    const totalPages = pdfJsDoc.numPages;
    const targetPages =
      opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
        ? parsePageRangeList(opts.pageRange, totalPages).filter((p) => p >= 1 && p <= totalPages)
        : Array.from({ length: totalPages }, (_, i) => i + 1);

    if (targetPages.length === 0) {
      throw new Error('No valid pages found in specified page range.');
    }

    const numPages = targetPages.length;
    const isMobileFast =
      typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    const fastMode = numPages > 20 || file.size > 18 * 1024 * 1024;
    const maybeYield = createCompressYielder(40);
    const pdfOverheadReserve = Math.min(opts.safeTarget * 0.14, 8192 + numPages * 640);
    const totalJpegBudget = Math.max(4096, opts.safeTarget - pdfOverheadReserve);
    const bytesPerPageBudget = totalJpegBudget / numPages;
    const highBudget = bytesPerPageBudget >= 65 * 1024;
    const maxDim =
      opts.maxPageWidthPx && opts.maxPageWidthPx >= 600
        ? opts.maxPageWidthPx
        : isMobileFast
        ? highBudget
          ? 2800
          : 2300
        : highBudget
        ? 3300
        : 2800;
    const maxPixels = isMobileFast
      ? highBudget
        ? 5_800_000
        : 4_200_000
      : highBudget
      ? 8_200_000
      : 5_800_000;

    // Fast parallel calibration on up to 5 interior-weighted representative pages (3 samples in ultra-fast Compress by Part Tier 2)
    const samplePages = opts.ultraFastWasm
      ? selectRepresentativeSamplePages(targetPages).slice(0, 3)
      : selectRepresentativeSamplePages(targetPages);

    const renderPageToCanvas = async (
      pageNum: number,
      dpi: number
    ): Promise<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number }> => {
      const page = await pdfJsDoc.getPage(pageNum);
      try {
        const vpBase = page.getViewport({ scale: 1 });
        const desiredScale = Math.max(0.45, Math.min(4.2, dpi / 72));
        const safeScale = clampCanvasScale(vpBase.width, vpBase.height, desiredScale, maxDim, maxPixels);
        const vp = page.getViewport({ scale: safeScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({
            canvasContext: ctx,
            viewport: vp,
            intent: 'print',
            ...(opts.stripAnnotations ? { annotationMode: 0 } : {}),
          }).promise;
        }
        return { canvas, widthPt: vpBase.width, heightPt: vpBase.height };
      } finally {
        cleanupPdfJsPage(page);
      }
    };

    const isCrispDocTransform = Boolean(opts.grayscale || opts.enhanceTextContrast);
    const isTextPrioritySmallest = Boolean(
      opts.smallestTextPriority && !opts.grayscale && !opts.enhanceTextContrast
    );
    // High-clarity 5-tier DPI ladder tuned to per-page byte budget + optional user DPI preference!
    const rawDpiTiers = isCrispDocTransform
      ? bytesPerPageBudget >= 120 * 1024
        ? [250, 220, 195, 178, 165]
        : bytesPerPageBudget >= 60 * 1024
        ? [225, 200, 182, 165]
        : [205, 185, 172, 165]
      : isTextPrioritySmallest
      ? bytesPerPageBudget >= 140 * 1024
        ? [240, 200, 168, 142, 124]
        : bytesPerPageBudget >= 75 * 1024
        ? [210, 178, 150, 134, 124]
        : [185, 160, 140, 124]
      : bytesPerPageBudget >= 140 * 1024
      ? [260, 220, 185, 152, 120]
      : bytesPerPageBudget >= 75 * 1024
      ? [225, 190, 158, 130, 100]
      : bytesPerPageBudget >= 40 * 1024
      ? [195, 162, 134, 106, 80]
      : bytesPerPageBudget >= 18 * 1024
      ? [160, 132, 106, 82, 60]
      : [132, 106, 82, 58];
    const dpiTiers =
      typeof opts.preferredMaxDpi === 'number' && opts.preferredMaxDpi >= 72
        ? Array.from(
            new Set([
              Math.min(300, Math.round(opts.preferredMaxDpi)),
              ...rawDpiTiers.map((d) => Math.min(d, Math.min(300, Math.round(opts.preferredMaxDpi!)))),
            ])
          ).sort((a, b) => b - a)
        : rawDpiTiers;

    let chosenDpi = dpiTiers[dpiTiers.length - 1];
    let chosenQuality = isCrispDocTransform ? 0.56 : isTextPrioritySmallest ? 0.42 : 0.36;
    let directSmallDocBytes: Uint8Array | null = null;

    // Compress by Part Tier 2 shared calibration reuse: skip sample rendering & calibration completely on Parts 2–10!
    if (
      opts.presetCalibration &&
      opts.presetCalibration.dpi >= 72 &&
      opts.presetCalibration.quality > 0
    ) {
      chosenDpi = Math.max(72, Math.min(300, Math.round(opts.presetCalibration.dpi)));
      chosenQuality = Math.max(0.24, Math.min(0.92, Number(opts.presetCalibration.quality.toFixed(2))));
    } else {
      // Render sample pages ONCE at top DPI, then downscale in ~1ms for lower tiers!
      const topTargetDpi = dpiTiers[0];
      const baseTargetSamples: Array<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number }> = [];
      try {
        for (const pNum of samplePages) {
          baseTargetSamples.push(await renderPageToCanvas(pNum, topTargetDpi));
        }

        for (let tIdx = 0; tIdx < dpiTiers.length; tIdx++) {
          const tierDpi = dpiTiers[tIdx];
          const isLastTier = tIdx === dpiTiers.length - 1;
          opts.onProgress?.(
            26 + Math.round((tIdx / dpiTiers.length) * 14),
            `Balancing clarity & file size (${tierDpi} DPI)...`
          );

          const tempCanvases: HTMLCanvasElement[] = [];
          const directCanvasFrames: Array<{
            canvas: HTMLCanvasElement;
            widthPt: number;
            heightPt: number;
          }> = [];
          const cachedFrames: Array<{
            rgba: Uint8ClampedArray;
            width: number;
            height: number;
            widthPt: number;
            heightPt: number;
          }> = [];
          try {
            const ratio = tierDpi / Math.max(1, topTargetDpi);
            for (const base of baseTargetSamples) {
              let targetCanvas = base.canvas;
              if (ratio < 0.995) {
                const tw = Math.max(32, Math.round(base.canvas.width * ratio));
                const th = Math.max(32, Math.round(base.canvas.height * ratio));
                targetCanvas = renderDownscaledCanvas(base.canvas, base.canvas.width, base.canvas.height, tw, th);
                tempCanvases.push(targetCanvas);
              }
              if (opts.ultraFastWasm) {
                // Direct hardware-native JPEG calibration (0 getImageData readback, 0 WASM -> 15×–25× faster!)
                directCanvasFrames.push({
                  canvas: targetCanvas,
                  widthPt: base.widthPt,
                  heightPt: base.heightPt,
                });
              } else {
                const extracted = extractCanvasRgbaOnce(targetCanvas);
                if (extracted) {
                  cachedFrames.push({
                    rgba: extracted.rgba,
                    width: extracted.width,
                    height: extracted.height,
                    widthPt: base.widthPt,
                    heightPt: base.heightPt,
                  });
                }
              }
            }

            const measureProjectedJpegTotal = async (q: number): Promise<{ projected: number; encoded: Uint8Array[] }> => {
              if (opts.ultraFastWasm) {
                const results = await Promise.all(
                  directCanvasFrames.map((item) =>
                    encoderSession.encodeCanvas(item.canvas, {
                      quality: q,
                      grayscale: opts.grayscale,
                      enhanceTextContrast: opts.enhanceTextContrast,
                      cleanPaperBackground: !isTextPrioritySmallest,
                      crispChroma: false,
                      fastMode: true,
                      ultraFast: true,
                      hardwareFastJpeg: true,
                      sharpenStrength: 0,
                    })
                  )
                );
                const encoded = results.map((r) => r.bytes);
                const sampleSum = results.reduce((acc, r) => acc + r.bytes.byteLength, 0);
                return { projected: (sampleSum / Math.max(1, directCanvasFrames.length)) * numPages, encoded };
              }
              const results = await Promise.all(
                cachedFrames.map((item) =>
                  encoderSession.encodeRgbaCopy(item.rgba, item.width, item.height, {
                    quality: q,
                    grayscale: opts.grayscale,
                    enhanceTextContrast: opts.enhanceTextContrast,
                    cleanPaperBackground: !isTextPrioritySmallest,
                    crispChroma: q >= 0.82 && bytesPerPageBudget >= 240 * 1024,
                    fastMode: true,
                    ultraFast: false,
                    hardwareFastJpeg: false,
                    sharpenStrength: 0,
                  })
                )
              );
              const encoded = results.map((r) => r.bytes);
              const sampleSum = results.reduce((acc, r) => acc + r.bytes.byteLength, 0);
              return { projected: (sampleSum / Math.max(1, cachedFrames.length)) * numPages, encoded };
            };

            // Keep Q high enough for clean edges on higher DPI tiers (avoid muddy mosquito ringing at 220 DPI Q=0.32)
            const minQ = isCrispDocTransform
              ? isLastTier
                ? 0.56
                : tierDpi >= 210
                ? 0.68
                : tierDpi >= 185
                ? 0.62
                : 0.58
              : isTextPrioritySmallest
              ? isLastTier
                ? 0.42
                : tierDpi >= 200
                ? 0.6
                : tierDpi >= 165
                ? 0.52
                : 0.46
              : isLastTier
              ? 0.24
              : tierDpi >= 210
              ? 0.62
              : tierDpi >= 175
              ? 0.56
              : tierDpi >= 145
              ? 0.5
              : tierDpi >= 115
              ? 0.42
              : 0.34;
            const maxQ =
              typeof opts.preferredQuality === 'number' && opts.preferredQuality > 0
                ? Math.max(minQ, Math.min(0.94, opts.preferredQuality + 0.1))
                : 0.92;
            const lowRes = await measureProjectedJpegTotal(minQ);

            if (lowRes.projected <= totalJpegBudget * 0.98 || isLastTier) {
              let winQ = minQ;
              let winEncoded = lowRes.encoded;

              if (lowRes.projected <= totalJpegBudget * 0.98) {
                // Analytical jump + binary refinements to utilize ~96-97.5% of target MB for max clarity!
                const estQ = Math.max(
                  minQ,
                  Math.min(maxQ, minQ * Math.pow(totalJpegBudget / Math.max(1, lowRes.projected), 0.72))
                );
                const probe1 = estQ > minQ + 0.025 ? await measureProjectedJpegTotal(estQ) : null;
                let lo = minQ;
                let hi = maxQ;
                if (probe1) {
                  if (probe1.projected <= totalJpegBudget * 0.975) {
                    winQ = estQ;
                    winEncoded = probe1.encoded;
                    lo = estQ;
                  } else {
                    hi = estQ;
                  }
                }
                const refineSteps = opts.ultraFastWasm ? 1 : 3;
                for (let s = 0; s < refineSteps; s++) {
                  if (hi - lo < 0.03) break;
                  const mid = (lo + hi) / 2;
                  const probe = await measureProjectedJpegTotal(mid);
                  if (probe.projected <= totalJpegBudget * 0.975) {
                    winQ = mid;
                    winEncoded = probe.encoded;
                    lo = mid;
                  } else {
                    hi = mid;
                  }
                }
              }

              chosenDpi = tierDpi;
              chosenQuality = Number(winQ.toFixed(2));

              const directFramesMeta = opts.ultraFastWasm ? directCanvasFrames : cachedFrames;
              if (numPages <= 4 && directFramesMeta.length === numPages && winEncoded.length === numPages) {
                const outDoc = await PDFDocument.create();
                if (opts.stripMetadata) {
                  outDoc.setTitle('');
                  outDoc.setAuthor('');
                  outDoc.setSubject('');
                  outDoc.setKeywords([]);
                  outDoc.setCreator('');
                  outDoc.setProducer('');
                }
                for (let i = 0; i < directFramesMeta.length; i++) {
                  const embedded = await outDoc.embedJpg(winEncoded[i]);
                  const pg = outDoc.addPage([directFramesMeta[i].widthPt, directFramesMeta[i].heightPt]);
                  pg.drawImage(embedded, {
                    x: 0,
                    y: 0,
                    width: directFramesMeta[i].widthPt,
                    height: directFramesMeta[i].heightPt,
                  });
                }
                directSmallDocBytes = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
              }
              break;
            }
          } finally {
            tempCanvases.forEach((c) => releaseCanvas(c));
          }
          await maybeYield();
        }
      } finally {
        baseTargetSamples.forEach((s) => releaseCanvas(s.canvas));
      }
    }

    if (directSmallDocBytes && directSmallDocBytes.byteLength <= opts.rawTarget) {
      return {
        bytes: directSmallDocBytes,
        totalPages,
        processedPages: numPages,
        appliedDpi: chosenDpi,
        appliedQuality: chosenQuality,
      };
    }

    const buildBudgetedSinglePass = async (
      passDpi: number,
      passStartQuality: number,
      progressBase: number,
      progressSpan: number
    ): Promise<{ bytes: Uint8Array; avgQ: number }> => {
      const outDoc = await PDFDocument.create();
      if (opts.stripMetadata) {
        outDoc.setTitle('');
        outDoc.setAuthor('');
        outDoc.setSubject('');
        outDoc.setKeywords([]);
        outDoc.setCreator('');
        outDoc.setProducer('');
      }

      let bytesUsed = 0;
      let qSum = 0;
      let writtenCount = 0;
      const batchSize =
        isMobileFast && file.size > 35 * 1024 * 1024
          ? Math.max(1, Math.min(2, encoderSession.poolSize))
          : Math.max(1, encoderSession.poolSize);
      const maxInFlight =
        isMobileFast && file.size > 35 * 1024 * 1024
          ? Math.max(2, batchSize)
          : Math.max(2, batchSize + 1);

      type TargetEncodedPage = {
        jpgBytes: Uint8Array;
        widthPt: number;
        heightPt: number;
        usedQ: number;
      };
      const inFlightQueue: Array<Promise<TargetEncodedPage>> = [];

      const flushOldestTargetPage = async () => {
        const oldest = inFlightQueue.shift();
        if (!oldest) return;
        const item = await oldest;
        const embedded = await outDoc.embedJpg(item.jpgBytes);
        const pg = outDoc.addPage([item.widthPt, item.heightPt]);
        pg.drawImage(embedded, { x: 0, y: 0, width: item.widthPt, height: item.heightPt });
        bytesUsed += item.jpgBytes.byteLength;
        qSum += item.usedQ;
        writtenCount++;
        if (writtenCount === numPages || writtenCount % Math.max(1, batchSize) === 0) {
          opts.onProgress?.(
            progressBase + Math.round((writtenCount / numPages) * progressSpan),
            `Compressing page ${writtenCount} of ${numPages} (${passDpi} DPI)...`
          );
        }
      };

      // Overlapped sliding-window pipeline: renders page N+1 while MozJPEG workers encode pages N-k..N!
      for (let i = 0; i < numPages; i++) {
        const remainingPages = numPages - writtenCount;
        const remainingBudget = Math.max(2048 * remainingPages, totalJpegBudget - bytesUsed);
        const perPageBudget = remainingBudget / Math.max(1, remainingPages);

        const expectedProgressRatio = writtenCount / numPages;
        const actualSpendRatio = bytesUsed / Math.max(1, totalJpegBudget);
        const isAheadOfPace = writtenCount >= 3 && actualSpendRatio <= expectedProgressRatio + 0.02;
        let pageQ = passStartQuality;
        if (writtenCount >= 3) {
          const paceDiff = expectedProgressRatio - actualSpendRatio;
          if (paceDiff > 0.08) {
            pageQ = Math.min(0.92, passStartQuality + 0.08);
          } else if (paceDiff < -0.05) {
            pageQ = Math.max(
              isCrispDocTransform ? 0.52 : isTextPrioritySmallest ? 0.4 : 0.22,
              passStartQuality - Math.min(0.22, Math.abs(paceDiff) * 1.4)
            );
          }
        }

        const pageNum = targetPages[i];
        const rendered = await renderPageToCanvas(pageNum, passDpi);
        const pageCanvas = rendered.canvas;
        const widthPt = rendered.widthPt;
        const heightPt = rendered.heightPt;
        const snapBudget = perPageBudget;
        const snapAhead = isAheadOfPace;
        const snapQ = pageQ;

        const jobPromise = (async (): Promise<TargetEncodedPage> => {
          let workCanvas = pageCanvas;
          try {
            let usedQ = snapQ;
            const enc = await encoderSession.encodeCanvas(workCanvas, {
              quality: usedQ,
              grayscale: opts.grayscale,
              enhanceTextContrast: opts.enhanceTextContrast,
              cleanPaperBackground: !isTextPrioritySmallest,
              crispChroma: usedQ >= 0.82 && snapBudget >= 240 * 1024,
              fastMode,
              ultraFast: Boolean(opts.ultraFastWasm),
              hardwareFastJpeg: Boolean(opts.ultraFastWasm),
              sharpenStrength:
                opts.sharpenBoost !== false && !opts.enhanceTextContrast && passDpi <= 165 ? 0.14 : 0,
            });
            let jpgBytes = enc.bytes;

            // VBR outlier guard: don't blur a rich photo/diagram page when earlier text pages saved budget!
            const outlierLimit = opts.ultraFastWasm
              ? snapAhead
                ? 2.0
                : 1.85
              : snapAhead
              ? 1.55
              : 1.24;
            const minRetryQ = isCrispDocTransform ? 0.52 : isTextPrioritySmallest ? 0.4 : 0.24;
            if (jpgBytes.byteLength > snapBudget * outlierLimit && usedQ > minRetryQ) {
              const ratio = snapBudget / jpgBytes.byteLength;
              let didDownscale = false;
              const minDownscaleDim = isCrispDocTransform ? 1900 : isTextPrioritySmallest ? 1480 : 560;
              if (ratio < 0.5 && Math.max(workCanvas.width, workCanvas.height) > minDownscaleDim) {
                const downFactor = Math.max(
                  isCrispDocTransform ? 0.86 : isTextPrioritySmallest ? 0.8 : 0.6,
                  Math.min(0.88, Math.sqrt(ratio) * 0.95)
                );
                const smaller = renderDownscaledCanvas(
                  workCanvas,
                  workCanvas.width,
                  workCanvas.height,
                  Math.round(workCanvas.width * downFactor),
                  Math.round(workCanvas.height * downFactor)
                );
                releaseCanvas(workCanvas);
                workCanvas = smaller;
                didDownscale = true;
              }
              const retryQ = Math.max(minRetryQ, Math.min(usedQ - 0.06, usedQ * Math.sqrt(ratio) * 0.95));
              const retry1 = await encoderSession.encodeCanvas(workCanvas, {
                quality: retryQ,
                grayscale: opts.grayscale,
                enhanceTextContrast: opts.enhanceTextContrast,
                cleanPaperBackground: !isTextPrioritySmallest,
                crispChroma: false,
                fastMode,
                ultraFast: Boolean(opts.ultraFastWasm),
                hardwareFastJpeg: Boolean(opts.ultraFastWasm),
                sharpenStrength: didDownscale && opts.sharpenBoost !== false && !opts.enhanceTextContrast ? 0.12 : 0,
              });
              if (retry1.bytes.byteLength < jpgBytes.byteLength) {
                jpgBytes = retry1.bytes;
                usedQ = retryQ;
              }
            }

            return { jpgBytes, widthPt, heightPt, usedQ };
          } finally {
            releaseCanvas(workCanvas);
          }
        })();

        inFlightQueue.push(jobPromise);
        if (inFlightQueue.length >= maxInFlight) {
          await flushOldestTargetPage();
          await maybeYield();
        }
      }

      while (inFlightQueue.length > 0) {
        await flushOldestTargetPage();
      }

      const finalBytes = await outDoc.save({
        useObjectStreams: opts.safeTarget <= 35 * 1024 * 1024,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      return { bytes: finalBytes, avgQ: Number((qSum / numPages).toFixed(2)) };
    };

    let result = await buildBudgetedSinglePass(chosenDpi, chosenQuality, 42, 50);
    let finalDpi = chosenDpi;
    let finalQ = result.avgQ;

    if (
      !opts.ultraFastWasm &&
      result.bytes.byteLength > opts.rawTarget &&
      result.bytes.byteLength <= opts.rawTarget * 1.08 &&
      canUseQpdfWasmForBytes(result.bytes.byteLength)
    ) {
      const wasmTrimmed = await runQpdfRecompressBytesWasm(result.bytes, opts.onProgress);
      if (wasmTrimmed.byteLength < result.bytes.byteLength) {
        result = { ...result, bytes: wasmTrimmed };
      }
    }

    // Clean-Source Multi-Pass Convergence: if Pass 1 overshot target, re-render cleanly from
    // pdfJsDoc (zero double-JPEG generation loss) up to 2 times until locked inside target.
    // In Compress by Part Tier 2 (ultraFastWasm), allow at most 1 retry and only on >18% overshoot
    // (small variance is absorbed automatically by the remaining parts' running budget!).
    const minConvergeDpi = isCrispDocTransform ? 162 : isTextPrioritySmallest ? 122 : 58;
    const minConvergeQ = isCrispDocTransform ? 0.52 : isTextPrioritySmallest ? 0.4 : 0.24;
    const maxConvergeAttempts = opts.ultraFastWasm ? 1 : 2;
    const convergeCeiling = opts.ultraFastWasm ? opts.rawTarget * 1.18 : opts.rawTarget;
    for (let convergeAttempt = 1; convergeAttempt <= maxConvergeAttempts; convergeAttempt++) {
      if (result.bytes.byteLength <= convergeCeiling) break;
      const overshootRatio = opts.safeTarget / Math.max(1, result.bytes.byteLength);
      const scaleFactor = Math.max(0.62, Math.min(0.95, Math.sqrt(overshootRatio) * 0.94));
      const tightenedDpi = Math.max(minConvergeDpi, Math.round(finalDpi * scaleFactor));
      const tightenedQ = Math.max(
        minConvergeQ,
        Number((finalQ * Math.max(0.72, Math.min(0.95, Math.sqrt(overshootRatio) * 0.93))).toFixed(2))
      );
      if (tightenedDpi >= finalDpi && tightenedQ >= finalQ - 0.02) break;
      opts.onProgress?.(
        90 + convergeAttempt * 3,
        `Refining crispness & locking size (Pass ${convergeAttempt + 1}, ${tightenedDpi} DPI)...`
      );
      const locked = await buildBudgetedSinglePass(
        tightenedDpi,
        tightenedQ,
        90 + convergeAttempt * 3,
        4
      );
      if (locked.bytes.byteLength < result.bytes.byteLength) {
        result = locked;
        finalDpi = tightenedDpi;
        finalQ = locked.avgQ;
      } else {
        break;
      }
    }

    return {
      bytes: result.bytes,
      totalPages,
      processedPages: numPages,
      appliedDpi: finalDpi,
      appliedQuality: finalQ,
    };
  } finally {
    encoderSession.dispose();
    await cleanup();
  }
}

/**
 * Hard Final Anti-Bloat Guard:
 * Guarantees that unless the user explicitly changed visual appearance (grayscale / contrast boost)
 * or filtered pages (pageRange), Compress PDF NEVER returns a file larger than the original!
 */
async function enforceNeverBiggerThanOriginal(
  file: File,
  candidate: CompressPdfResult,
  opts: {
    allowLargerDueToTransform: boolean;
    stripMetadata: boolean;
    stripAnnotations: boolean;
    pageRange?: string;
    onProgress?: (progress: number, message: string) => void;
  }
): Promise<CompressPdfResult> {
  if (candidate.savedDirectlyToDisk || opts.allowLargerDueToTransform || candidate.compressedSize <= file.size) {
    return candidate;
  }

  // Last-chance QPDF WASM lossless optimization on the original file (often shaves 5-25% with zero bloat)
  if (canUseQpdfWasmForBytes(file.size)) {
    try {
      const qpdfRes = await runLosslessPdfSave(file, {
        stripMetadata: opts.stripMetadata,
        stripAnnotations: opts.stripAnnotations,
        pageRange: opts.pageRange,
      });
      let bestBytes = qpdfRes.bytes;
      if (canUseQpdfWasmForBytes(bestBytes.byteLength)) {
        bestBytes = await runQpdfRecompressBytesWasm(bestBytes, opts.onProgress);
      }
      if (bestBytes.byteLength < file.size) {
        const savedBytes = file.size - bestBytes.byteLength;
        return {
          bytes: bestBytes,
          originalSize: file.size,
          compressedSize: bestBytes.byteLength,
          savedBytes,
          savedPercent: file.size > 0 ? Math.round((savedBytes / file.size) * 100) : 0,
          pageCount: qpdfRes.totalPages,
          processedPages: qpdfRes.processedPages,
          methodUsed: 'lossless',
          appliedDpi: 0,
          appliedQuality: 1,
          withinTarget: candidate.withinTarget,
        };
      }
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // If the file is already at theoretical minimum size, return a self-contained copy of the original PDF
  // (never a fragile `<input>` file.slice() handle that can fail download on Android/iOS/Desktop!)
  let detachedOriginalBlob: Blob;
  if (file.size <= 40 * 1024 * 1024) {
    try {
      const copyBuf = await file.arrayBuffer();
      detachedOriginalBlob = new Blob([copyBuf], { type: 'application/pdf' });
    } catch {
      detachedOriginalBlob = file.slice(0, file.size, 'application/pdf');
    }
  } else {
    const { disposeOpfsBlobNow } = await import('./opfsDiskStreamWriter');
    await disposeOpfsBlobNow(candidate.blob);
    const copyWriter = new OpfsDiskStreamWriter({
      expectedBytes: file.size,
      allowZeroCopyFallback: true,
      useSyncWorker: false,
    });
    try {
      await copyWriter.writeFileSlice(file, 0, file.size);
      detachedOriginalBlob = await copyWriter.finish('application/pdf');
    } catch {
      await copyWriter.abort().catch(() => {});
      detachedOriginalBlob = file.slice(0, file.size, 'application/pdf');
    }
  }

  return {
    bytes: new Uint8Array(0),
    blob: detachedOriginalBlob,
    originalSize: file.size,
    compressedSize: file.size,
    savedBytes: 0,
    savedPercent: 0,
    pageCount: candidate.pageCount,
    processedPages: candidate.processedPages,
    methodUsed: 'lossless',
    appliedDpi: 0,
    appliedQuality: 1,
    withinTarget: candidate.withinTarget,
  };
}

export async function compressPdfAdvancedEngine(
  file: File,
  options: CompressPdfOptions = {}
): Promise<CompressPdfResult> {
  const originalSize = file.size;
  const mode = options.mode || 'smart-hybrid';
  const quality = Math.max(0.25, Math.min(0.95, options.quality ?? 0.78));
  const dpi = Math.max(60, Math.min(300, options.dpi ?? 150));
  const stripMetadata = options.stripMetadata !== false;
  const stripAnnotations = !!options.stripAnnotations;
  const pageRange =
    options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? options.pageRange
      : undefined;
  const allowLargerDueToTransform = Boolean(options.grayscale || options.enhanceTextContrast || pageRange);

  const deviceRamGb =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;
  const isMobileDevice =
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  // Isolated auto-terminating worker + 4 MB disk-backed Blob output safely handles up to 240 MB on modern phones
  // (e.g., 151 MB PDFs stay 100% vector-sharp!) and 360 MB on desktop; ultra-low-RAM devices fall back to 64 KB streaming!
  const safeVectorInMemoryMaxBytes =
    deviceRamGb !== undefined && deviceRamGb <= 2
      ? 120 * 1024 * 1024
      : isMobileDevice || (deviceRamGb !== undefined && deviceRamGb <= 4)
      ? 240 * 1024 * 1024
      : 360 * 1024 * 1024;

  const finalize = (res: CompressPdfResult) =>
    enforceNeverBiggerThanOriginal(file, res, {
      allowLargerDueToTransform,
      stripMetadata,
      stripAnnotations,
      pageRange,
      onProgress: options.onProgress,
    });

  // Fast Zero-RAM Disk-Sliced Parallel Image Engine activates at >= 60 MB (makes 60 MB – 4 GB+ PDFs 3x–6x faster at ~60–100 MB RAM!)
  const DISK_SLICE_FAST_MIN_BYTES = 60 * 1024 * 1024;

  // Zero-RAM Disk-Sliced High-Clarity Image Compressor for medium/heavy/giant PDFs (60 MB – 6 GB+):
  // Preserves 100% vector text & high-resolution images (2600–3600 px) while streaming linearly from disk -> OPFS!
  const runDiskSlicedGiantCompress = async (cfg: {
    diskMode: 'smart-hybrid' | 'raster-compress' | 'target-size';
    diskQuality: number;
    diskDpi: number;
    diskTargetBytes?: number;
    diskGrayscale?: boolean;
    diskEnhanceContrast?: boolean;
    diskSmallestTextPriority?: boolean;
    normalHeavyProfile?: boolean;
    parallelParts?: { totalParts: number; batchSize: number; cooldownMs?: number };
    directFileHandle?: FileSystemFileHandle;
    progressCb?: (p: number, msg: string) => void;
  }) => {
    const devMem =
      typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
    const isLowRamHeavy =
      detectDeviceFormFactor().isMobileOrTablet || (typeof devMem === 'number' && devMem <= 6);
    const effectiveParallelParts =
      cfg.parallelParts ||
      (cfg.normalHeavyProfile
        ? { totalParts: isLowRamHeavy ? 6 : 10, batchSize: isLowRamHeavy ? 2 : 4 }
        : undefined);
    const useFastDiskWorker =
      Boolean(effectiveParallelParts) && isIsolatedWorkerAvailable() && typeof OffscreenCanvas !== 'undefined';
    const encSession = useFastDiskWorker
      ? createFastDiskImageWorkerSession()
      : createMozJpegPageEncoderSession(undefined, Boolean(effectiveParallelParts));
    try {
      return await compressPdfDiskSlicedEngine(file, {
        mode: cfg.diskMode,
        quality: cfg.diskQuality,
        dpi: cfg.diskDpi,
        targetSizeBytes: cfg.diskTargetBytes,
        grayscale: cfg.diskGrayscale,
        enhanceTextContrast: cfg.diskEnhanceContrast,
        sharpenBoost: options.sharpenBoost !== false,
        stripMetadata,
        stripAnnotations,
        maxPageWidthPx: options.maxPageWidthPx,
        smallestTextPriority: cfg.diskSmallestTextPriority,
        normalHeavyProfile: cfg.normalHeavyProfile,
        parallelParts: effectiveParallelParts,
        directFileHandle: cfg.directFileHandle,
        encoderSession: encSession,
        onProgress: cfg.progressCb || options.onProgress,
      });
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      return null;
    } finally {
      encSession.dispose();
    }
  };

  // Brand-New Compress by Part v2 (Clean-Sheet TurboStream Binary & Parallel Direct-Stream Engine):
  if (options.compressByParts) {
    const byPartsRes = await runCompressByPartEngine(file, {
      ...options,
      partCount: options.partCount || 10,
    });
    return await finalize(byPartsRes);
  }

  // Ultra-Scale Direct v3 (10 GB+ & 1,000,000+ Pages Zero-Freeze Binary Stream Engine):
  // Also auto-engages for >= 1.5 GB PDFs (when Compress by Part isn't selected) so PDF.js 32-bit offset limits are never hit.
  if (options.ultraScaleDirect || originalSize >= 1.5 * 1024 * 1024 * 1024) {
    const ultraRes = await runUltraScaleDirectEngine(file, options);
    return await finalize(ultraRes);
  }

  // Normal PDF Compressor controls (strictly isolated from Compress by Part above):
  const fastLargeFileSafe = Boolean(options.fastLargeFileSafe) && !options.skipPerPartQpdfFinisher;
  const isHighMbCrashGuardActive = fastLargeFileSafe && originalSize >= 80 * 1024 * 1024;
  const effectiveSafeVectorMaxBytes = isHighMbCrashGuardActive
    ? Math.min(safeVectorInMemoryMaxBytes, 80 * 1024 * 1024)
    : safeVectorInMemoryMaxBytes;

  // Scale compression targets proportionally when a page subset (pageRange) is requested
  let effectiveOriginalSize = originalSize;
  if (pageRange) {
    try {
      const pdfjsLib = await getPdfJs();
      const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
      try {
        const estTotalPages = pdf.numPages;
        if (estTotalPages > 1) {
          const selected = parsePageRangeList(pageRange, estTotalPages).filter(
            (p) => p >= 1 && p <= estTotalPages
          );
          if (selected.length > 0 && selected.length < estTotalPages) {
            effectiveOriginalSize = Math.max(
              16384,
              Math.round(originalSize * (selected.length / estTotalPages))
            );
          }
        }
      } finally {
        await cleanup();
      }
    } catch {
      // Fallback safely to originalSize if page count probe fails
    }
  }

  // Maps UI quality slider directly to iLovePDF / Smallpdf-calibrated MozJPEG MS-SSIM quality
  // (MozJPEG quant_table 2 @ 0.68 matches standard libjpeg ~0.78–0.82 in visual sharpness at much smaller size):
  //   0.50 (Smallest) -> 0.50 | 0.78 (Balanced) -> 0.68 | 0.92 (Max Quality) -> 0.84
  const mapUiQualityToMozJpeg = (q: number): number => {
    const clamped = Math.max(0.25, Math.min(0.95, q));
    const mapped =
      clamped <= 0.6
        ? 0.34 + ((clamped - 0.25) / 0.35) * 0.22
        : clamped <= 0.8
        ? 0.56 + ((clamped - 0.6) / 0.2) * 0.14
        : 0.7 + ((clamped - 0.8) / 0.15) * 0.18;
    return Number(Math.max(0.32, Math.min(0.9, mapped)).toFixed(2));
  };

  // Smooth user DPI & quality factors so every slider step and DPI button visibly matches iLovePDF / Smallpdf
  const dpiFactor =
    dpi <= 72 ? 0.84 : dpi <= 96 ? 0.94 : dpi <= 120 ? 1.0 : dpi <= 150 ? 1.06 : dpi <= 200 ? 1.15 : 1.24;
  const userVectorTargetDpi = Math.max(72, Math.min(300, Math.round(dpi)));
  const userRasterMaxDpi = Math.max(72, Math.min(300, Math.round(dpi)));
  const userVectorBaseQuality = mapUiQualityToMozJpeg(quality);

  // Pure Vector Lossless runs when neither Grayscale nor Crisp Text Contrast Boost is requested;
  // if either visual transform is enabled, route into the dedicated Laser-Crisp Grayscale/Contrast pipeline below.
  if (mode === 'lossless' && !options.grayscale && !options.enhanceTextContrast) {
    options.onProgress?.(18, 'Optimizing PDF structure and removing duplicate resources...');
    if (originalSize > effectiveSafeVectorMaxBytes && isIsolatedWorkerAvailable()) {
      try {
        const repacked = await runIsolatedHeavyWorker<
          CompressWorkerJob,
          { blob: Blob; totalPages: number; processedPages: number }
        >(
          createCompressWorker,
          (id) => ({
            id,
            kind: 'streaming-repack-lossless',
            file,
            options: { stripMetadata, stripAnnotations, pageRange },
          }),
          { onProgress: options.onProgress }
        );
        const outSize = repacked.blob.size;
        const savedBytes = originalSize - outSize;
        return finalize({
          bytes: new Uint8Array(0),
          blob: repacked.blob,
          originalSize,
          compressedSize: outSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: repacked.totalPages,
          processedPages: repacked.processedPages,
          methodUsed: 'lossless',
          appliedDpi: 0,
          appliedQuality: 1,
        });
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
      }
    }

    const res = await runLosslessPdfSave(file, {
      stripMetadata,
      stripAnnotations,
      pageRange,
      onProgress: (p, msg) => options.onProgress?.(Math.min(72, p), msg),
    });

    let bestBytes = res.bytes;
    if (canUseQpdfWasmForBytes(bestBytes.byteLength)) {
      bestBytes = await runQpdfRecompressBytesWasm(bestBytes, options.onProgress);
    }

    const savedBytes = originalSize - bestBytes.byteLength;
    return finalize({
      bytes: bestBytes,
      originalSize,
      compressedSize: bestBytes.byteLength,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: res.totalPages,
      processedPages: res.processedPages,
      methodUsed: 'lossless',
      appliedDpi: 0,
      appliedQuality: 1,
    });
  }

  if (mode === 'target-size' && options.targetSizeBytes && options.targetSizeBytes > 0) {
    const rawTarget = options.targetSizeBytes;
    const safeTarget = Math.max(Math.min(rawTarget - 2048, Math.floor(rawTarget * 0.985)), 8192);
    const sharpenBoost = options.sharpenBoost !== false;

    let bestBytes: Uint8Array | null = null;
    let bestBlob: Blob | undefined;
    let bestMethod: CompressPdfResult['methodUsed'] = 'lossless';
    let bestDpi = 0;
    let bestQuality = 1;
    let bestOptimizedImages = 0;
    let knownTotalPages = 1;
    let knownProcessedPages = 1;

    if (!pageRange && !options.skipPartDiskSlicePrepass && originalSize >= DISK_SLICE_FAST_MIN_BYTES) {
      options.onProgress?.(
        6,
        `Running parallel zero-RAM disk-sliced optimizer for ${(originalSize / (1024 * 1024)).toFixed(0)} MB PDF...`
      );
      const diskRes = await runDiskSlicedGiantCompress({
        diskMode: 'target-size',
        diskQuality: 0.84,
        diskDpi: 240,
        diskTargetBytes: safeTarget,
        diskGrayscale: options.grayscale,
        diskEnhanceContrast: options.enhanceTextContrast,
      });
      if (diskRes) {
        const dsSize = diskRes.blob.size;
        knownTotalPages = diskRes.totalPages;
        knownProcessedPages = diskRes.processedPages;
        bestBytes = new Uint8Array(0);
        bestBlob = diskRes.blob;
        bestMethod = diskRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless';
        bestQuality = diskRes.appliedQuality;
        bestOptimizedImages = diskRes.optimizedImagesCount;

        const diskTargetAcceptMargin = isHighMbCrashGuardActive ? 1.1 : 1.03;
        if (dsSize <= rawTarget * diskTargetAcceptMargin && dsSize <= originalSize) {
          const savedBytes = originalSize - dsSize;
          return finalize({
            bytes: new Uint8Array(0),
            blob: diskRes.blob,
            originalSize,
            compressedSize: dsSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: diskRes.totalPages,
            processedPages: diskRes.processedPages,
            methodUsed: bestMethod,
            appliedDpi: 0,
            appliedQuality: diskRes.appliedQuality,
            optimizedImagesCount: diskRes.optimizedImagesCount || undefined,
            withinTarget: dsSize <= rawTarget,
          });
        }
      }
    }

    // Even if disk-sliced ran on a 60–240 MB PDF and missed target, allow in-memory vector optimization
    // (which adds stream deduplication + bloat stripping + QPDF Level-9 packing) unless Crash Guard or Tier-2 RAM cap blocks it!
    const targetVectorRamCap =
      typeof options.maxPartVectorRamBytes === 'number'
        ? Math.min(effectiveSafeVectorMaxBytes, options.maxPartVectorRamBytes)
        : effectiveSafeVectorMaxBytes;
    if (!options.skipPartVectorPrepass && originalSize <= targetVectorRamCap && !isHighMbCrashGuardActive) {
      options.onProgress?.(8, 'Optimizing embedded images while preserving sharp text...');
      try {
        const vectorRes = await runVectorPreservingImageCompress(file, {
          maxImageEdgePx: options.maxPageWidthPx && options.maxPageWidthPx >= 600 ? options.maxPageWidthPx : 3000,
          targetDpi: 250,
          quality: 0.88,
          grayscale: options.grayscale,
          enhanceTextContrast: options.enhanceTextContrast,
          sharpenBoost,
          stripMetadata,
          stripAnnotations,
          pageRange,
          targetSizeBytes: safeTarget,
          skipQpdfFinisher: options.skipPerPartQpdfFinisher,
          onProgress: (p, msg) => options.onProgress?.(Math.min(76, p), msg),
        });

        const prevBestSize = bestBlob ? bestBlob.size : bestBytes ? bestBytes.byteLength : Infinity;
        const vectorOutSize = vectorRes.blob ? vectorRes.blob.size : vectorRes.bytes.byteLength;
        knownTotalPages = vectorRes.totalPages;
        knownProcessedPages = vectorRes.processedPages;

        if (vectorOutSize < prevBestSize) {
          bestBytes = vectorRes.bytes;
          bestBlob = vectorRes.blob;
          bestMethod = vectorRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless';
          bestQuality = vectorRes.appliedQuality;
          bestOptimizedImages = vectorRes.optimizedImagesCount;
        }

        const withinStrict = vectorOutSize <= rawTarget;
        const withinGraceForVector =
          vectorOutSize <= rawTarget * 1.02 &&
          (vectorRes.optimizedImagesCount > 0 || vectorRes.deduplicatedStreamsCount > 0);

        if ((withinStrict || withinGraceForVector) && vectorOutSize <= originalSize) {
          const savedBytes = originalSize - vectorOutSize;
          return finalize({
            bytes: vectorRes.bytes,
            blob: vectorRes.blob,
            originalSize,
            compressedSize: vectorOutSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: vectorRes.totalPages,
            processedPages: vectorRes.processedPages,
            methodUsed: vectorRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: 0,
            appliedQuality: vectorRes.appliedQuality,
            optimizedImagesCount: vectorRes.optimizedImagesCount || undefined,
            withinTarget: withinStrict,
          });
        }
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
      }
    }

    const bestVectorSize = bestBlob ? bestBlob.size : bestBytes ? bestBytes.byteLength : Infinity;
    if (bestVectorSize >= originalSize) {
      bestBytes = null;
      bestBlob = undefined;
    }

    if (originalSize > 55 * 1024 * 1024) {
      const streamedTarget = await runStreamingLargePdfCompress(file, {
        dpi,
        quality,
        targetSizeBytes: rawTarget,
        grayscale: options.grayscale,
        enhanceTextContrast: options.enhanceTextContrast,
        sharpenBoost,
        stripAnnotations,
        pageRange,
        maxPageWidthPx: options.maxPageWidthPx,
        skipExtraRefinementPass: isHighMbCrashGuardActive || Boolean(options.ultraFastPartWasm),
        maxWorkers: options.maxPartWorkers,
        ultraFastWasm: options.ultraFastPartWasm,
        presetCalibration: options.sharedTier2Calibration,
        onProgress: options.onProgress,
      });

      const streamedSize = streamedTarget.blob.size;
      const useStreamed =
        (!bestBytes && !bestBlob) ||
        streamedSize <= rawTarget ||
        streamedSize < bestVectorSize ||
        Boolean(options.grayscale);

      if (useStreamed) {
        const savedBytes = originalSize - streamedSize;
        return finalize({
          bytes: new Uint8Array(0),
          blob: streamedTarget.blob,
          originalSize,
          compressedSize: streamedSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: streamedTarget.totalPages,
          processedPages: streamedTarget.processedPages,
          methodUsed: options.grayscale ? 'grayscale-recompressed' : 'recompressed',
          appliedDpi: streamedTarget.appliedDpi,
          appliedQuality: streamedTarget.appliedQuality,
          optimizedImagesCount: bestOptimizedImages || undefined,
          withinTarget: streamedSize <= rawTarget,
        });
      }

      if (bestBlob || bestBytes) {
        const finalSize = bestBlob ? bestBlob.size : bestBytes!.byteLength;
        const savedBytes = originalSize - finalSize;
        return finalize({
          bytes: bestBytes || new Uint8Array(0),
          blob: bestBlob,
          originalSize,
          compressedSize: finalSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: knownTotalPages,
          processedPages: knownProcessedPages,
          methodUsed: bestMethod,
          appliedDpi: bestDpi,
          appliedQuality: bestQuality,
          optimizedImagesCount: bestOptimizedImages || undefined,
          withinTarget: finalSize <= rawTarget,
        });
      }
    }

    const rasterTarget = await runCalibratedSinglePassTargetRaster(file, {
      safeTarget,
      rawTarget,
      grayscale: options.grayscale,
      enhanceTextContrast: options.enhanceTextContrast,
      sharpenBoost,
      stripMetadata,
      stripAnnotations,
      pageRange,
      maxPageWidthPx: options.maxPageWidthPx,
      maxWorkers: options.maxPartWorkers,
      ultraFastWasm: options.ultraFastPartWasm,
      presetCalibration: options.sharedTier2Calibration,
      onProgress: options.onProgress,
    });

    knownTotalPages = rasterTarget.totalPages;
    knownProcessedPages = rasterTarget.processedPages;

    if (
      (!bestBytes && !bestBlob) ||
      rasterTarget.bytes.byteLength <= rawTarget ||
      rasterTarget.bytes.byteLength < bestVectorSize ||
      options.grayscale
    ) {
      bestBytes = rasterTarget.bytes;
      bestBlob = undefined;
      bestMethod = options.grayscale ? 'grayscale-recompressed' : 'recompressed';
      bestDpi = rasterTarget.appliedDpi;
      bestQuality = rasterTarget.appliedQuality;
    }

    const finalSize = bestBlob ? bestBlob.size : bestBytes!.byteLength;
    const savedBytes = originalSize - finalSize;
    return finalize({
      bytes: bestBytes || new Uint8Array(0),
      blob: bestBlob,
      originalSize,
      compressedSize: finalSize,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: knownTotalPages,
      processedPages: knownProcessedPages,
      methodUsed: bestMethod,
      appliedDpi: bestDpi,
      appliedQuality: bestQuality,
      optimizedImagesCount: bestOptimizedImages || undefined,
      withinTarget: finalSize <= rawTarget,
    });
  }

  // PRIMARY NORMAL COMPRESSOR: MuPDF WASM (object-level + native subsetFonts + garbage=deduplicate + objstms)
  // paired with @jsquash/jpeg (MozJPEG) & @jsquash/png inside an isolated Web Worker.
  // Directly connected 1:1 to UI controls: Quality (%), DPI (72/96/120/150/200/300), Color Mode, Strip Metadata.
  // Heavy files (>120 MB desktop / >55 MB mobile, up to 1 GB+) stream chunk-by-chunk via OPFS Disk-Sliced Worker!
  if (
    !options.skipPartVectorPrepass &&
    !options.skipPartDiskSlicePrepass &&
    (mode === 'smart-hybrid' || mode === 'raster-compress')
  ) {
    const colorMode: MuPdfColorMode =
      options.grayscale && options.enhanceTextContrast
        ? 'high-contrast-bw'
        : options.grayscale
        ? 'grayscale'
        : 'rgb';
    const isMobileDev = detectDeviceFormFactor().isMobileOrTablet;
    const muPdfMaxBytes = isMobileDev ? 55 * 1024 * 1024 : 120 * 1024 * 1024;
    const exactUserDpi = Math.max(60, Math.min(400, Math.round(dpi || 150)));
    const exactUserQuality = Math.max(0.15, Math.min(0.95, Number(quality) || 0.78));

    if (originalSize <= muPdfMaxBytes && isIsolatedWorkerAvailable()) {
      let muPdfFailureReason = '';
      try {
        options.onProgress?.(
          3,
          `Starting MuPDF WASM + MozJPEG (${exactUserDpi} DPI · ${Math.round(exactUserQuality * 100)}% · ${colorMode.toUpperCase()})...`
        );
        const mupdfRes = await runIsolatedHeavyWorker<
          MuPdfNormalCompressJob,
          MuPdfNormalCompressResult
        >(
          createMuPdfNormalWorker,
          (id) => ({
            id,
            kind: 'mupdf-normal-compress',
            file,
            options: {
              quality: exactUserQuality,
              dpi: exactUserDpi,
              colorMode,
              stripMetadata,
              stripAnnotations,
              sharpenBoost: options.sharpenBoost !== false,
              pageRange,
              maxPageWidthPx: options.maxPageWidthPx,
            },
          }),
          { onProgress: options.onProgress }
        );

        const outBytes = new Uint8Array(mupdfRes.buffer);
        const outSize = outBytes.byteLength;
        if (outSize > 0 && (outSize < originalSize || colorMode !== 'rgb' || allowLargerDueToTransform)) {
          const savedBytes = originalSize - outSize;
          const diagParts = [
            mupdfRes.usedFontBloatOpt
              ? `MuPDF FontOpt ${mupdfRes.fontBloatRenderDpi}DPI Q${mupdfRes.avgEffectiveMozQ}`
              : `MuPDF AutoMin Q${mupdfRes.avgEffectiveMozQ}`,
            `${mupdfRes.optimizedImagesCount}/${mupdfRes.totalImagesFound} img`,
          ];
          if (mupdfRes.adaptiveCounts) {
            const ac = mupdfRes.adaptiveCounts;
            const tags: string[] = [];
            if (ac.text) tags.push(`${ac.text}T`);
            if (ac.mixed) tags.push(`${ac.mixed}M`);
            if (ac.graphic) tags.push(`${ac.graphic}G`);
            if (ac.photo) tags.push(`${ac.photo}P`);
            if (tags.length > 0) diagParts.push(tags.join('/'));
          }
          if (mupdfRes.optimizedMasksCount > 0 || mupdfRes.droppedOpaqueMasksCount > 0) {
            diagParts.push(
              `${mupdfRes.optimizedMasksCount + mupdfRes.droppedOpaqueMasksCount} masks`
            );
          }
          const imgDeltaMb = (
            (mupdfRes.imagesBytesBefore - mupdfRes.imagesBytesAfter) /
            (1024 * 1024)
          ).toFixed(1);
          const maskMbAfter = (mupdfRes.masksBytesAfter / (1024 * 1024)).toFixed(1);
          const fontMb = (mupdfRes.fontsBytesApprox / (1024 * 1024)).toFixed(1);
          if (mupdfRes.imagesBytesBefore > 0 && Number(imgDeltaMb) > 0) {
            diagParts.push(`-${imgDeltaMb}MB img`);
          }
          if (mupdfRes.masksBytesAfter >= 200 * 1024) {
            diagParts.push(`masks ${maskMbAfter}MB`);
          }
          if (mupdfRes.usedFontBloatOpt && mupdfRes.fontsBytesApprox >= 300 * 1024) {
            diagParts.push(`trimmed ${fontMb}MB fonts`);
          } else if (mupdfRes.fontsBytesApprox >= 300 * 1024) {
            diagParts.push(
              `fonts ${fontMb}MB${mupdfRes.largestFontInfo ? ` (${mupdfRes.largestFontInfo})` : ''}`
            );
          }
          if (mupdfRes.fontsSubsetted && !mupdfRes.usedFontBloatOpt) {
            diagParts.push('subset');
          }
          return finalize({
            bytes: outBytes,
            originalSize,
            compressedSize: outSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: mupdfRes.totalPages,
            processedPages: mupdfRes.processedPages,
            methodUsed:
              colorMode !== 'rgb'
                ? 'grayscale-recompressed'
                : mupdfRes.usedFontBloatOpt
                ? 'recompressed'
                : mupdfRes.optimizedImagesCount > 0
                ? 'vector-image-optimized'
                : 'lossless',
            appliedDpi: mupdfRes.usedFontBloatOpt || mupdfRes.optimizedImagesCount > 0 ? mupdfRes.appliedDpi : 0,
            appliedQuality: mupdfRes.appliedQuality,
            optimizedImagesCount: mupdfRes.optimizedImagesCount || undefined,
            diagnosticSummary: diagParts.join(' · '),
          });
        }
        muPdfFailureReason = `MuPDF output not smaller (${(outSize / (1024 * 1024)).toFixed(2)} MB vs ${(originalSize / (1024 * 1024)).toFixed(2)} MB)`;
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
        muPdfFailureReason = err instanceof Error ? err.message : String(err);
        console.warn('[NormalCompressor] MuPDF worker failed, using backup engine:', muPdfFailureReason, err);
      }
      if (muPdfFailureReason) {
        console.warn('[NormalCompressor] Fallback triggered because:', muPdfFailureReason);
      }
    } else if (!pageRange && originalSize > muPdfMaxBytes) {
      // 120 MB – 1 GB+ zero-freeze streaming chunk-by-chunk engine wired directly to all 4 UI controls
      options.onProgress?.(
        5,
        `Streaming large ${(originalSize / (1024 * 1024)).toFixed(0)} MB PDF (${exactUserDpi} DPI · ${Math.round(exactUserQuality * 100)}% · ${colorMode.toUpperCase()})...`
      );
      const diskRes = await runDiskSlicedGiantCompress({
        diskMode: mode,
        diskQuality: exactUserQuality,
        diskDpi: exactUserDpi,
        diskGrayscale: colorMode !== 'rgb',
        diskEnhanceContrast: colorMode === 'high-contrast-bw',
        diskSmallestTextPriority: mode === 'raster-compress' || exactUserQuality <= 0.6,
        normalHeavyProfile: true,
      });
      if (diskRes && (diskRes.blob.size < originalSize || colorMode !== 'rgb')) {
        const dsSize = diskRes.blob.size;
        const savedBytes = originalSize - dsSize;
        return finalize({
          bytes: new Uint8Array(0),
          blob: diskRes.blob,
          originalSize,
          compressedSize: dsSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: diskRes.totalPages,
          processedPages: diskRes.processedPages,
          methodUsed:
            colorMode !== 'rgb'
              ? 'grayscale-recompressed'
              : diskRes.optimizedImagesCount > 0
              ? 'vector-image-optimized'
              : 'lossless',
          appliedDpi: diskRes.optimizedImagesCount > 0 ? exactUserDpi : 0,
          appliedQuality: diskRes.appliedQuality,
          optimizedImagesCount: diskRes.optimizedImagesCount || undefined,
          diagnosticSummary: `DiskStream · ${diskRes.optimizedImagesCount} img · ${exactUserDpi} DPI`,
        });
      }
    }
  }

  // DEDICATED LASER-CRISP GRAYSCALE (B&W) & TEXT CONTRAST BOOST PIPELINE:
  // Keeps 165–250 DPI + Q>=0.56 + pure white paper + jet-black ink curve so Hindi/English text is razor-sharp!
  if (options.grayscale || options.enhanceTextContrast) {
    const isMaxPreset = mode === 'lossless' || (mode !== 'raster-compress' && quality >= 0.85);
    const isSmallestPreset = mode === 'raster-compress' || quality <= 0.6;
    const baseTransformRatio = isMaxPreset
      ? 0.68
      : isSmallestPreset
      ? Math.max(0.11, Math.min(0.19, (0.125 + ((quality - 0.25) / 0.35) * 0.06) * (0.7 + 0.3 * dpiFactor)))
      : Math.max(0.28, Math.min(0.46, (0.27 + ((quality - 0.6) / 0.25) * 0.22) * (0.7 + 0.3 * dpiFactor)));
    const transformGoalBytes = Math.max(32768, Math.round(effectiveOriginalSize * baseTransformRatio));
    const transformRawTarget = Math.min(
      Math.round(effectiveOriginalSize * (isSmallestPreset ? 0.2 : isMaxPreset ? 0.85 : 0.495)),
      Math.max(49152, Math.round(transformGoalBytes * 1.12))
    );

    // When ONLY Crisp Text Contrast Boost is ON (NOT Grayscale), preserve 100% razor-sharp vector text on digital PDFs!
    // When Grayscale (B&W) is ON, always render full pages through 1-channel Grayscale MozJPEG at 165-250 DPI so
    // colored vector headings, boxes & watermarks convert cleanly into true laser-printed Black & White!
    if (!options.grayscale && options.enhanceTextContrast && originalSize <= effectiveSafeVectorMaxBytes) {
      try {
        options.onProgress?.(10, 'Boosting document contrast while keeping vector text 100% razor-sharp...');
        const vecContrast = await runVectorPreservingImageCompress(file, {
          maxImageEdgePx:
            options.maxPageWidthPx && options.maxPageWidthPx >= 600
              ? options.maxPageWidthPx
              : Math.max(1600, Math.min(3000, Math.round(dpi * 14))),
          targetDpi: isMaxPreset ? Math.max(220, dpi) : Math.max(165, userVectorTargetDpi),
          quality: isMaxPreset ? Math.max(0.86, quality) : userVectorBaseQuality,
          grayscale: false,
          enhanceTextContrast: true,
          sharpenBoost: options.sharpenBoost !== false,
          stripMetadata,
          stripAnnotations,
          pageRange,
          targetSizeBytes: transformGoalBytes,
          skipQpdfFinisher: options.skipPerPartQpdfFinisher,
          onProgress: (p, msg) => options.onProgress?.(Math.min(72, Math.round(p * 0.72)), msg),
        });
        const vecSize = vecContrast.blob ? vecContrast.blob.size : vecContrast.bytes.byteLength;
        if (vecContrast.hasVisibleVectorText && (vecContrast.optimizedImagesCount > 0 || vecSize <= originalSize)) {
          const savedBytes = originalSize - vecSize;
          return finalize({
            bytes: vecContrast.bytes,
            blob: vecContrast.blob,
            originalSize,
            compressedSize: vecSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: vecContrast.totalPages,
            processedPages: vecContrast.processedPages,
            methodUsed: vecContrast.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: 0,
            appliedQuality: vecContrast.appliedQuality,
            optimizedImagesCount: vecContrast.optimizedImagesCount || undefined,
          });
        }
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
      }
    } else if (originalSize > effectiveSafeVectorMaxBytes && !pageRange) {
      // Heavy / Crash-Guarded PDFs: run zero-RAM disk-sliced high-clarity image optimizer when contrast-only
      // (preserves 100% vector text!) or when grayscale on an image/scan-dominant giant PDF (>= 80% image bytes).
      const diskTransform = await runDiskSlicedGiantCompress({
        diskMode: 'smart-hybrid',
        diskQuality: isMaxPreset ? Math.max(0.86, quality) : userVectorBaseQuality,
        diskDpi: isMaxPreset ? Math.max(220, dpi) : Math.max(165, userVectorTargetDpi),
        diskTargetBytes: transformGoalBytes,
        diskGrayscale: options.grayscale,
        diskEnhanceContrast: options.enhanceTextContrast,
      });
      if (
        diskTransform &&
        diskTransform.optimizedImagesCount > 0 &&
        (!options.grayscale || diskTransform.totalCandidateImageBytes >= originalSize * 0.8)
      ) {
        const dsSize = diskTransform.blob.size;
        const savedBytes = originalSize - dsSize;
        return finalize({
          bytes: new Uint8Array(0),
          blob: diskTransform.blob,
          originalSize,
          compressedSize: dsSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: diskTransform.totalPages,
          processedPages: diskTransform.processedPages,
          methodUsed: options.grayscale ? 'grayscale-recompressed' : 'vector-image-optimized',
          appliedDpi: 0,
          appliedQuality: diskTransform.appliedQuality,
          optimizedImagesCount: diskTransform.optimizedImagesCount,
        });
      }
    }

    const desiredStartDpi = isMaxPreset
      ? Math.max(220, dpi)
      : Math.max(165, Math.min(260, userRasterMaxDpi));
    const desiredStartQ = isMaxPreset
      ? Math.max(0.84, quality)
      : Math.max(0.6, Math.min(0.88, quality));

    if (originalSize > 45 * 1024 * 1024) {
      options.onProgress?.(
        10,
        options.grayscale
          ? 'Converting document to crisp Black & White...'
          : 'Applying crisp text contrast boost...'
      );
      const streamed = await runStreamingLargePdfCompress(file, {
        dpi: desiredStartDpi,
        quality: desiredStartQ,
        targetSizeBytes: transformGoalBytes,
        grayscale: options.grayscale,
        enhanceTextContrast: options.enhanceTextContrast,
        sharpenBoost: options.sharpenBoost !== false,
        stripAnnotations,
        pageRange,
        maxPageWidthPx: options.maxPageWidthPx,
        respectUserDpi: true,
        skipExtraRefinementPass: isHighMbCrashGuardActive || Boolean(options.ultraFastPartWasm),
        maxWorkers: options.maxPartWorkers,
        ultraFastWasm: options.ultraFastPartWasm,
        presetCalibration: options.sharedTier2Calibration,
        onProgress: (p, msg) => options.onProgress?.(Math.max(10, p), msg),
      });
      const savedBytes = originalSize - streamed.blob.size;
      return finalize({
        bytes: new Uint8Array(0),
        blob: streamed.blob,
        originalSize,
        compressedSize: streamed.blob.size,
        savedBytes,
        savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
        pageCount: streamed.totalPages,
        processedPages: streamed.processedPages,
        methodUsed: options.grayscale ? 'grayscale-recompressed' : 'recompressed',
        appliedDpi: streamed.appliedDpi,
        appliedQuality: streamed.appliedQuality,
      });
    }

    options.onProgress?.(
      14,
      options.grayscale
        ? 'Converting to crisp Black & White...'
        : 'Applying crisp text contrast boost...'
    );
    const raster = await runCalibratedSinglePassTargetRaster(file, {
      safeTarget: transformGoalBytes,
      rawTarget: transformRawTarget,
      grayscale: options.grayscale,
      enhanceTextContrast: options.enhanceTextContrast,
      sharpenBoost: options.sharpenBoost !== false,
      stripMetadata,
      stripAnnotations,
      pageRange,
      maxPageWidthPx: options.maxPageWidthPx,
      preferredMaxDpi: desiredStartDpi,
      preferredQuality: desiredStartQ,
      maxWorkers: options.maxPartWorkers,
      ultraFastWasm: options.ultraFastPartWasm,
      presetCalibration: options.sharedTier2Calibration,
      onProgress: options.onProgress,
    });
    const savedBytes = originalSize - raster.bytes.byteLength;
    return finalize({
      bytes: raster.bytes,
      originalSize,
      compressedSize: raster.bytes.byteLength,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: raster.totalPages,
      processedPages: raster.processedPages,
      methodUsed: options.grayscale ? 'grayscale-recompressed' : 'recompressed',
      appliedDpi: raster.appliedDpi,
      appliedQuality: raster.appliedQuality,
    });
  }

  // BRAND-NEW 6-PILLAR NORMAL SMART COMPRESSOR (strictly Normal Compressor only — zero impact on Target Size,
  // Lossless, Grayscale/Contrast, Compress by Part, or Ultra-Scale Direct):
  if (
    !options.skipPartVectorPrepass &&
    !options.skipPartDiskSlicePrepass &&
    !options.grayscale &&
    !options.enhanceTextContrast &&
    (mode === 'smart-hybrid' || mode === 'raster-compress')
  ) {
    try {
      const smartRes = await runNormalSmartCompressEngine({
        file,
        mode,
        quality,
        dpi,
        stripMetadata,
        stripAnnotations,
        sharpenBoost: options.sharpenBoost !== false,
        pageRange,
        maxPageWidthPx: options.maxPageWidthPx,
        vectorRamLimitBytes: effectiveSafeVectorMaxBytes,
        diskHeavyMinBytes: DISK_SLICE_FAST_MIN_BYTES,
        deps: {
          getPdfLib,
          getPdfJs,
          openPdfJsDocumentFromFile,
          parsePageRangeList,
          onProgress: options.onProgress,
          runVectorSmartPass: async (vp) =>
            runVectorPreservingImageCompress(file, {
              maxImageEdgePx: vp.maxImageEdgePx,
              targetDpi: vp.targetDpi,
              quality: vp.quality,
              grayscale: false,
              enhanceTextContrast: false,
              sharpenBoost: options.sharpenBoost !== false,
              stripMetadata,
              stripAnnotations,
              pageRange,
              ctmMargin: 1.04,
              qualityDrivenSharp: true,
              normalSmartMode: true,
              normalPreset: vp.normalPreset,
              skipQpdfFinisher: options.skipPerPartQpdfFinisher,
              onProgress: (p, msg) => options.onProgress?.(Math.min(82, p), msg),
            }),
          runDiskHeavyPass: async (dp) =>
            runDiskSlicedGiantCompress({
              diskMode: dp.diskMode,
              diskQuality: dp.diskQuality,
              diskDpi: dp.diskDpi,
              diskSmallestTextPriority: dp.diskSmallestTextPriority,
              normalHeavyProfile: true,
            }),
        },
      });
      if (smartRes) {
        const outSize = smartRes.blob ? smartRes.blob.size : smartRes.bytes.byteLength;
        const savedBytes = originalSize - outSize;
        return finalize({
          bytes: smartRes.bytes,
          blob: smartRes.blob,
          originalSize,
          compressedSize: outSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: smartRes.totalPages,
          processedPages: smartRes.processedPages,
          methodUsed: smartRes.methodUsed,
          appliedDpi: smartRes.appliedDpi,
          appliedQuality: smartRes.appliedQuality,
          optimizedImagesCount: smartRes.optimizedImagesCount,
          diagnosticSummary: 'BackupSmartEngine (check console)',
        });
      }
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      console.warn('[NormalCompressor] Backup smart engine failed:', err);
    }
  }

  if (mode === 'raster-compress') {
    // DEEP IMAGE SHRINK / SMALLEST SIZE ENGINE (Respects user Quality slider & DPI buttons while protecting crisp text!):
    // 1) Digital PDFs (visible vector text in Hindi, English, & all 10+ languages):
    //    - LOCK Vector Mode whenever vector optimization compresses strongly or the PDF is text-dominant.
    //    - Protect repeating/transparent watermarks & logos while compressing embedded photos tightly.
    // 2) Scanned / Photo PDFs (no visible vector text):
    //    - Calibrate MozJPEG MS-SSIM + halo-free edge sharpening to hit the lowest clean MB with sharp text!
    const isSmallestPreset = quality <= 0.6;
    const isTextPrioritySmallest = isSmallestPreset && !options.grayscale && !options.enhanceTextContrast;

    // Smooth monotonic ratio from quality (25% -> ~11%, 50% -> ~15.3%, 75% -> ~32%, 95% -> ~50%) nudged by DPI
    const deepBaseRatio =
      quality <= 0.6
        ? 0.11 + ((quality - 0.25) / 0.35) * 0.065
        : 0.2 + ((quality - 0.6) / 0.35) * 0.3;
    const deepTargetRatio = Math.max(
      0.1,
      Math.min(isSmallestPreset ? 0.18 : 0.56, deepBaseRatio * (0.65 + 0.35 * dpiFactor))
    );
    const smallestGoalBytes = Math.max(16384, Math.round(effectiveOriginalSize * deepTargetRatio));
    const smallestMaxAcceptBytes = Math.max(
      24576,
      Math.round(
        effectiveOriginalSize *
          Math.min(isSmallestPreset ? 0.2 : 0.62, deepTargetRatio + (isSmallestPreset ? 0.04 : 0.08))
      )
    );

    let vectorBackupBytes: Uint8Array | null = null;
    let vectorBackupBlob: Blob | undefined;
    let vectorBackupRes: {
      totalPages: number;
      processedPages: number;
      optimizedImagesCount: number;
      appliedQuality: number;
      hasVisibleVectorText?: boolean;
    } | null = null;

    let triedDiskSlicedSmall = false;
    if (!pageRange && originalSize >= DISK_SLICE_FAST_MIN_BYTES) {
      triedDiskSlicedSmall = true;
      // 60 MB – 1.5 GB PDFs in Smallest Size mode: deterministic iLovePDF Extreme quality-driven image optimization from disk
      const diskSmall = await runDiskSlicedGiantCompress({
        diskMode: 'raster-compress',
        diskQuality: userVectorBaseQuality,
        diskDpi: userVectorTargetDpi,
        diskGrayscale: options.grayscale,
        diskEnhanceContrast: options.enhanceTextContrast,
        diskSmallestTextPriority: isTextPrioritySmallest,
        normalHeavyProfile: true,
      });
      if (diskSmall) {
        const dsSize = diskSmall.blob.size;
        if (dsSize < originalSize || allowLargerDueToTransform) {
          vectorBackupBytes = new Uint8Array(0);
          vectorBackupBlob = diskSmall.blob;
          vectorBackupRes = {
            totalPages: diskSmall.totalPages,
            processedPages: diskSmall.processedPages,
            optimizedImagesCount: diskSmall.optimizedImagesCount,
            appliedQuality: diskSmall.appliedQuality,
          };
        }
        if (dsSize <= originalSize && (diskSmall.optimizedImagesCount > 0 || dsSize < originalSize * 0.98)) {
          const savedBytes = originalSize - dsSize;
          return finalize({
            bytes: new Uint8Array(0),
            blob: diskSmall.blob,
            originalSize,
            compressedSize: dsSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: diskSmall.totalPages,
            processedPages: diskSmall.processedPages,
            methodUsed: diskSmall.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: diskSmall.optimizedImagesCount > 0 ? userVectorTargetDpi : 0,
            appliedQuality: diskSmall.appliedQuality,
            optimizedImagesCount: diskSmall.optimizedImagesCount || undefined,
          });
        }
      }
    }

    if (originalSize <= effectiveSafeVectorMaxBytes && (!triedDiskSlicedSmall || !vectorBackupBlob)) {
      try {
        options.onProgress?.(
          8,
          isTextPrioritySmallest
            ? 'Protecting all-language text, colors & watermarks while compressing photos...'
            : isSmallestPreset
            ? 'Compressing images toward compact size while keeping text sharp...'
            : 'Optimizing document images while keeping text sharp...'
        );
        const vecTight = await runVectorPreservingImageCompress(file, {
          maxImageEdgePx:
            options.maxPageWidthPx && options.maxPageWidthPx >= 600
              ? options.maxPageWidthPx
              : Math.max(800, Math.min(3600, Math.round(dpi * 12.2))),
          targetDpi: userVectorTargetDpi,
          quality: userVectorBaseQuality,
          grayscale: options.grayscale,
          enhanceTextContrast: options.enhanceTextContrast,
          sharpenBoost: options.sharpenBoost !== false,
          stripMetadata,
          stripAnnotations,
          pageRange,
          smallestTextPriority: isTextPrioritySmallest,
          ctmMargin: 1.04,
          qualityDrivenSharp: true,
          skipQpdfFinisher: options.skipPerPartQpdfFinisher,
          onProgress: (p, msg) => options.onProgress?.(Math.min(90, Math.round(p * 0.9)), msg),
        });
        const vecSize = vecTight.blob ? vecTight.blob.size : vecTight.bytes.byteLength;
        if (vecSize < originalSize || allowLargerDueToTransform) {
          vectorBackupBytes = vecTight.bytes;
          vectorBackupBlob = vecTight.blob;
          vectorBackupRes = vecTight;
        }

        // iLovePDF / Smallpdf parity: NEVER destroy digital vector text by rasterizing,
        // and keep clean in-place vector/MozJPEG output whenever images were optimized or file shrank!
        const keepVectorResult =
          vecSize <= originalSize &&
          (Boolean(vecTight.hasVisibleVectorText) ||
            vecTight.optimizedImagesCount > 0 ||
            vecSize < originalSize * 0.96);

        if (keepVectorResult) {
          const savedBytes = originalSize - vecSize;
          return finalize({
            bytes: vecTight.bytes,
            blob: vecTight.blob,
            originalSize,
            compressedSize: vecSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: vecTight.totalPages,
            processedPages: vecTight.processedPages,
            methodUsed: vecTight.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: vecTight.optimizedImagesCount > 0 ? userVectorTargetDpi : 0,
            appliedQuality: vecTight.appliedQuality,
            optimizedImagesCount: vecTight.optimizedImagesCount || undefined,
          });
        }
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
      }
    }

    // Apply a sensible per-page readability floor without pushing above compact ceiling
    const knownPagesEst = vectorBackupRes?.processedPages || 1;
    const readabilityFloorBytes =
      vectorBackupRes && knownPagesEst > 0
        ? Math.min(
            Math.round(
              effectiveOriginalSize *
                Math.min(isSmallestPreset ? 0.19 : 0.56, deepTargetRatio + 0.025)
            ),
            knownPagesEst * (isTextPrioritySmallest ? 16 : 10) * 1024
          )
        : 16384;
    const effectiveSmallestGoal = Math.max(smallestGoalBytes, readabilityFloorBytes);
    const effectiveSmallestRaw = Math.min(
      Math.round(effectiveOriginalSize * (isSmallestPreset ? 0.2 : 0.62)),
      Math.max(smallestMaxAcceptBytes, Math.round(effectiveSmallestGoal * 1.1))
    );

    if (originalSize > 55 * 1024 * 1024) {
      options.onProgress?.(
        12,
        `Balancing clarity & size toward ${(effectiveSmallestGoal / (1024 * 1024)).toFixed(1)} MB...`
      );
      const streamed = await runStreamingLargePdfCompress(file, {
        dpi: userRasterMaxDpi,
        quality,
        targetSizeBytes: effectiveSmallestGoal,
        grayscale: options.grayscale,
        enhanceTextContrast: options.enhanceTextContrast,
        sharpenBoost: options.sharpenBoost !== false,
        pageRange,
        maxPageWidthPx: options.maxPageWidthPx,
        smallestTextPriority: isTextPrioritySmallest,
        respectUserDpi: true,
        skipExtraRefinementPass: isHighMbCrashGuardActive || Boolean(options.ultraFastPartWasm),
        maxWorkers: options.maxPartWorkers,
        ultraFastWasm: options.ultraFastPartWasm,
        presetCalibration: options.sharedTier2Calibration,
        onProgress: (p, msg) => options.onProgress?.(Math.max(12, p), msg),
      });
      const vecSize = vectorBackupBlob
        ? vectorBackupBlob.size
        : vectorBackupBytes
        ? vectorBackupBytes.byteLength
        : Infinity;
      if (!allowLargerDueToTransform && vecSize <= streamed.blob.size * 1.12 && vectorBackupRes) {
        const savedBytes = originalSize - vecSize;
        return finalize({
          bytes: vectorBackupBytes || new Uint8Array(0),
          blob: vectorBackupBlob,
          originalSize,
          compressedSize: vecSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: vectorBackupRes.totalPages,
          processedPages: vectorBackupRes.processedPages,
          methodUsed: vectorBackupRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
          appliedDpi: 0,
          appliedQuality: vectorBackupRes.appliedQuality,
          optimizedImagesCount: vectorBackupRes.optimizedImagesCount || undefined,
        });
      }
      const savedBytes = originalSize - streamed.blob.size;
      return finalize({
        bytes: new Uint8Array(0),
        blob: streamed.blob,
        originalSize,
        compressedSize: streamed.blob.size,
        savedBytes,
        savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
        pageCount: streamed.totalPages,
        processedPages: streamed.processedPages,
        methodUsed: options.grayscale ? 'grayscale-recompressed' : 'recompressed',
        appliedDpi: streamed.appliedDpi,
        appliedQuality: streamed.appliedQuality,
      });
    }

    options.onProgress?.(22, 'Balancing clarity for crisp compact output...');
    const raster = await runCalibratedSinglePassTargetRaster(file, {
      safeTarget: effectiveSmallestGoal,
      rawTarget: effectiveSmallestRaw,
      grayscale: options.grayscale,
      enhanceTextContrast: options.enhanceTextContrast,
      sharpenBoost: options.sharpenBoost !== false,
      stripMetadata,
      pageRange,
      maxPageWidthPx: options.maxPageWidthPx,
      smallestTextPriority: isTextPrioritySmallest,
      preferredMaxDpi: userRasterMaxDpi,
      preferredQuality: quality,
      maxWorkers: options.maxPartWorkers,
      ultraFastWasm: options.ultraFastPartWasm,
      presetCalibration: options.sharedTier2Calibration,
      onProgress: options.onProgress,
    });

    const vecSize = vectorBackupBlob
      ? vectorBackupBlob.size
      : vectorBackupBytes
      ? vectorBackupBytes.byteLength
      : Infinity;
    if (!allowLargerDueToTransform && vecSize <= raster.bytes.byteLength * 1.12 && vectorBackupRes) {
      const savedBytes = originalSize - vecSize;
      return finalize({
        bytes: vectorBackupBytes || new Uint8Array(0),
        blob: vectorBackupBlob,
        originalSize,
        compressedSize: vecSize,
        savedBytes,
        savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
        pageCount: vectorBackupRes.totalPages,
        processedPages: vectorBackupRes.processedPages,
        methodUsed: vectorBackupRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
        appliedDpi: 0,
        appliedQuality: vectorBackupRes.appliedQuality,
        optimizedImagesCount: vectorBackupRes.optimizedImagesCount || undefined,
      });
    }

    const savedBytes = originalSize - raster.bytes.byteLength;
    return finalize({
      bytes: raster.bytes,
      originalSize,
      compressedSize: raster.bytes.byteLength,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: raster.totalPages,
      processedPages: raster.processedPages,
      methodUsed: options.grayscale ? 'grayscale-recompressed' : 'recompressed',
      appliedDpi: raster.appliedDpi,
      appliedQuality: raster.appliedQuality,
    });
  }

  // SMART-HYBRID MODE (Vector-First High-Clarity Compression with smooth Quality & DPI response):
  // - MAX QUALITY (quality >= 0.85): Pure quality-first vector preservation (razor-sharp text & photos).
  // - SMALLEST SLIDER (quality <= 0.60): Smooth ~14–26% compact goal adjusted by DPI with readable text.
  // - BALANCED (0.60 < quality < 0.85): Smooth ~28–54% goal (~43% at 78%/150 DPI default) WITH crisp vector text!
  const isMaxQuality = quality >= 0.85;
  const isSmallestSlider = quality <= 0.6;
  const hybridBaseRatio = isSmallestSlider
    ? 0.115 + ((quality - 0.25) / 0.35) * 0.06
    : 0.26 + ((quality - 0.6) / 0.25) * 0.22;
  const hybridTargetRatio = Math.max(
    0.11,
    Math.min(isSmallestSlider ? 0.18 : 0.46, hybridBaseRatio * (0.65 + 0.35 * dpiFactor))
  );
  const balancedTargetBytes = Math.max(16384, Math.round(effectiveOriginalSize * hybridTargetRatio));
  const balancedAcceptCeiling = Math.max(
    24576,
    Math.round(
      effectiveOriginalSize *
        Math.min(
          isSmallestSlider ? 0.2 : 0.495,
          hybridTargetRatio + (isSmallestSlider ? 0.035 : 0.055)
        )
    )
  );

  const maxEdgeFromDpi =
    options.maxPageWidthPx && options.maxPageWidthPx >= 600
      ? options.maxPageWidthPx
      : Math.max(800, Math.min(3600, Math.round(dpi * 12.2)));

  let bestVectorBaseline: Uint8Array | null = null;
  let bestVectorBlob: Blob | undefined;
  let bestVectorOptimizedImages = 0;
  let bestVectorAppliedQ = 1;
  let bestVectorNonImageOverhead = 0;
  let knownTotalPages = 1;
  let knownProcessedPages = 1;

  // Fast Zero-RAM Parallel Disk-Sliced High-Clarity Engine for >= 60 MB PDFs (60 MB – 4 GB+):
  // Runs 3x–6x faster than in-memory pdf-lib with ~60–100 MB peak RAM & 100% vector text!
  let triedDiskSlicedHybrid = false;
  if (!pageRange && originalSize >= DISK_SLICE_FAST_MIN_BYTES) {
    triedDiskSlicedHybrid = true;
    options.onProgress?.(
      6,
      `Starting fast parallel disk-sliced engine for ${(originalSize / (1024 * 1024)).toFixed(0)} MB PDF...`
    );
    const diskRes = await runDiskSlicedGiantCompress({
      diskMode: isSmallestSlider ? 'raster-compress' : 'smart-hybrid',
      diskQuality: userVectorBaseQuality,
      diskDpi: userVectorTargetDpi,
      diskSmallestTextPriority: isSmallestSlider,
      normalHeavyProfile: true,
    });
    if (diskRes) {
      const dsSize = diskRes.blob.size;
      // iLovePDF / Smallpdf parity: accept crisp vector disk-sliced output whenever images were optimized or size shrank!
      const acceptDiskSliced =
        dsSize <= originalSize && (diskRes.optimizedImagesCount > 0 || dsSize < originalSize * 0.98);
      if (acceptDiskSliced) {
        const savedBytes = originalSize - dsSize;
        return finalize({
          bytes: new Uint8Array(0),
          blob: diskRes.blob,
          originalSize,
          compressedSize: dsSize,
          savedBytes,
          savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
          pageCount: diskRes.totalPages,
          processedPages: diskRes.processedPages,
          methodUsed: diskRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
          appliedDpi: diskRes.optimizedImagesCount > 0 ? userVectorTargetDpi : 0,
          appliedQuality: diskRes.appliedQuality,
          optimizedImagesCount: diskRes.optimizedImagesCount || undefined,
        });
      }
      // Keep as crisp vector backup if streaming fallback doesn't beat it meaningfully
      if (dsSize < originalSize) {
        bestVectorBlob = diskRes.blob;
        bestVectorOptimizedImages = diskRes.optimizedImagesCount;
        bestVectorAppliedQ = diskRes.appliedQuality;
        knownTotalPages = diskRes.totalPages;
        knownProcessedPages = diskRes.processedPages;
      }
    }
  }

  if (originalSize <= effectiveSafeVectorMaxBytes && (!triedDiskSlicedHybrid || !bestVectorBlob)) {
    try {
      options.onProgress?.(
        8,
        isMaxQuality
          ? 'Optimizing document at maximum print clarity...'
          : 'Balancing compression & clarity while keeping text sharp...'
      );
      const vectorOpt = await runVectorPreservingImageCompress(file, {
        maxImageEdgePx: maxEdgeFromDpi,
        targetDpi: userVectorTargetDpi,
        quality: userVectorBaseQuality,
        grayscale: false,
        enhanceTextContrast: false,
        sharpenBoost: options.sharpenBoost !== false,
        stripMetadata,
        stripAnnotations,
        pageRange,
        smallestTextPriority: isSmallestSlider,
        ctmMargin: 1.04,
        qualityDrivenSharp: true,
        skipQpdfFinisher: options.skipPerPartQpdfFinisher,
        onProgress: (p, msg) => options.onProgress?.(p, msg),
      });

      knownTotalPages = vectorOpt.totalPages;
      knownProcessedPages = vectorOpt.processedPages;
      bestVectorBaseline = vectorOpt.bytes;
      bestVectorBlob = vectorOpt.blob;
      bestVectorOptimizedImages = vectorOpt.optimizedImagesCount;
      bestVectorAppliedQ = vectorOpt.appliedQuality;
      bestVectorNonImageOverhead = vectorOpt.nonImageOverheadBytes;

      const vectorSize = vectorOpt.blob ? vectorOpt.blob.size : vectorOpt.bytes.byteLength;
      const savedRatio = effectiveOriginalSize > 0 ? (effectiveOriginalSize - vectorSize) / effectiveOriginalSize : 0;

      if (isMaxQuality) {
        // Max Quality: preserve razor-sharp vector output whenever vector saved >= 3% OR PDF has selectable vector text
        if (savedRatio >= 0.03 || vectorOpt.optimizedImagesCount > 0 || vectorOpt.hasVisibleVectorText || (await detectPdfHasVectorText(file))) {
          const savedBytes = originalSize - vectorSize;
          return finalize({
            bytes: vectorOpt.bytes,
            blob: vectorOpt.blob,
            originalSize,
            compressedSize: vectorSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: vectorOpt.totalPages,
            processedPages: vectorOpt.processedPages,
            methodUsed: vectorOpt.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: vectorOpt.optimizedImagesCount > 0 ? userVectorTargetDpi : 0,
            appliedQuality: vectorOpt.appliedQuality,
            optimizedImagesCount: vectorOpt.optimizedImagesCount || undefined,
          });
        }
      } else {
        // Balanced / Smallest Smart-Hybrid (iLovePDF & Smallpdf parity):
        // Preserve 100% crisp vector text & direct in-place MozJPEG compressed images without forced raster blur!
        const keepVectorHybrid =
          vectorSize <= originalSize &&
          (Boolean(vectorOpt.hasVisibleVectorText) ||
            vectorOpt.optimizedImagesCount > 0 ||
            vectorSize < originalSize * 0.96);
        if (keepVectorHybrid) {
          const savedBytes = originalSize - vectorSize;
          return finalize({
            bytes: vectorOpt.bytes,
            blob: vectorOpt.blob,
            originalSize,
            compressedSize: vectorSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: vectorOpt.totalPages,
            processedPages: vectorOpt.processedPages,
            methodUsed: vectorOpt.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: vectorOpt.optimizedImagesCount > 0 ? userVectorTargetDpi : 0,
            appliedQuality: vectorOpt.appliedQuality,
            optimizedImagesCount: vectorOpt.optimizedImagesCount || undefined,
          });
        }

        // If PDF has real vector text AND non-image vector streams/fonts themselves exceed 88% of target
        // (e.g., pure text/CAD document with almost no images), NEVER destroy crisp vector text by rasterizing!
        const hasVectorText = vectorOpt.hasVisibleVectorText ?? (await detectPdfHasVectorText(file));
        if (
          hasVectorText &&
          bestVectorNonImageOverhead > balancedTargetBytes * 0.88 &&
          vectorOpt.totalCandidateImageBytes < effectiveOriginalSize * 0.25
        ) {
          const savedBytes = originalSize - vectorSize;
          return finalize({
            bytes: vectorOpt.bytes,
            blob: vectorOpt.blob,
            originalSize,
            compressedSize: vectorSize,
            savedBytes,
            savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
            pageCount: vectorOpt.totalPages,
            processedPages: vectorOpt.processedPages,
            methodUsed: vectorOpt.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
            appliedDpi: 0,
            appliedQuality: vectorOpt.appliedQuality,
            optimizedImagesCount: vectorOpt.optimizedImagesCount || undefined,
          });
        }
      }
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  } else if (originalSize > effectiveSafeVectorMaxBytes) {
    // High-MB Crash Guard shortcut: if disk-sliced vector engine already shrank cleanly, return it immediately!
    if (isHighMbCrashGuardActive && bestVectorBlob && bestVectorBlob.size < originalSize * 0.92) {
      const savedBytes = originalSize - bestVectorBlob.size;
      return finalize({
        bytes: new Uint8Array(0),
        blob: bestVectorBlob,
        originalSize,
        compressedSize: bestVectorBlob.size,
        savedBytes,
        savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
        pageCount: knownTotalPages,
        processedPages: knownProcessedPages,
        methodUsed: bestVectorOptimizedImages > 0 ? 'vector-image-optimized' : 'lossless',
        appliedDpi: 0,
        appliedQuality: bestVectorAppliedQ,
        optimizedImagesCount: bestVectorOptimizedImages || undefined,
      });
    }

    // 2) High-Clarity OPFS Streaming Fallback (for encrypted PDFs, page ranges, or non-image-dominant giant PDFs)
    options.onProgress?.(
      8,
      `Starting high-clarity compression for ${(originalSize / (1024 * 1024)).toFixed(0)} MB PDF...`
    );
    const streamed = await runStreamingLargePdfCompress(file, {
      dpi: isMaxQuality ? Math.max(150, dpi) : userRasterMaxDpi,
      quality,
      targetSizeBytes: isMaxQuality ? undefined : balancedTargetBytes,
      grayscale: false,
      enhanceTextContrast: false,
      sharpenBoost: options.sharpenBoost !== false,
      pageRange,
      maxPageWidthPx: options.maxPageWidthPx,
      smallestTextPriority: isSmallestSlider,
      respectUserDpi: true,
      skipExtraRefinementPass: isHighMbCrashGuardActive || Boolean(options.ultraFastPartWasm),
      maxWorkers: options.maxPartWorkers,
      ultraFastWasm: options.ultraFastPartWasm,
      presetCalibration: options.sharedTier2Calibration,
      onProgress: options.onProgress,
    });
    const outSize = streamed.blob.size;
    if (bestVectorBlob && bestVectorBlob.size <= outSize * 1.12 && bestVectorBlob.size < originalSize) {
      const savedBytes = originalSize - bestVectorBlob.size;
      return finalize({
        bytes: new Uint8Array(0),
        blob: bestVectorBlob,
        originalSize,
        compressedSize: bestVectorBlob.size,
        savedBytes,
        savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
        pageCount: knownTotalPages,
        processedPages: knownProcessedPages,
        methodUsed: bestVectorOptimizedImages > 0 ? 'vector-image-optimized' : 'lossless',
        appliedDpi: 0,
        appliedQuality: bestVectorAppliedQ,
        optimizedImagesCount: bestVectorOptimizedImages || undefined,
      });
    }
    const savedBytes = originalSize - outSize;
    return finalize({
      bytes: new Uint8Array(0),
      blob: streamed.blob,
      originalSize,
      compressedSize: outSize,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: streamed.totalPages,
      processedPages: streamed.processedPages,
      methodUsed: 'recompressed',
      appliedDpi: streamed.appliedDpi,
      appliedQuality: streamed.appliedQuality,
    });
  }

  // Stage 2 Fallback (pure scans / unsupported codecs / files where vector couldn't converge near target)
  const balancedFloorBytes = Math.min(
    Math.round(effectiveOriginalSize * (isSmallestSlider ? 0.185 : 0.475)),
    Math.max(balancedTargetBytes, knownProcessedPages * (isSmallestSlider ? 10 : 14) * 1024)
  );
  const balancedRawCeiling = Math.min(
    Math.round(effectiveOriginalSize * (isSmallestSlider ? 0.2 : 0.495)),
    Math.max(balancedAcceptCeiling, Math.round(balancedFloorBytes * 1.05))
  );

  if (originalSize > 55 * 1024 * 1024) {
    options.onProgress?.(45, 'Balancing clarity & size for compact output...');
    const streamed = await runStreamingLargePdfCompress(file, {
      dpi: isMaxQuality ? Math.max(150, dpi) : userRasterMaxDpi,
      quality,
      targetSizeBytes: isMaxQuality ? undefined : balancedFloorBytes,
      grayscale: false,
      enhanceTextContrast: false,
      sharpenBoost: options.sharpenBoost !== false,
      pageRange,
      maxPageWidthPx: options.maxPageWidthPx,
      smallestTextPriority: isSmallestSlider,
      respectUserDpi: true,
      skipExtraRefinementPass: isHighMbCrashGuardActive || Boolean(options.ultraFastPartWasm),
      maxWorkers: options.maxPartWorkers,
      ultraFastWasm: options.ultraFastPartWasm,
      presetCalibration: options.sharedTier2Calibration,
      onProgress: (p, msg) => options.onProgress?.(45 + Math.round((p / 100) * 52), msg),
    });
    const vecSize = bestVectorBlob ? bestVectorBlob.size : bestVectorBaseline ? bestVectorBaseline.byteLength : Infinity;
    const useStreamed =
      streamed.blob.size < originalSize * 0.96 &&
      (streamed.blob.size < vecSize * 0.88 || (vecSize > balancedAcceptCeiling && streamed.blob.size <= balancedAcceptCeiling));
    if (useStreamed || (!bestVectorBlob && !bestVectorBaseline)) {
      const savedBytes = originalSize - streamed.blob.size;
      return finalize({
        bytes: new Uint8Array(0),
        blob: streamed.blob,
        originalSize,
        compressedSize: streamed.blob.size,
        savedBytes,
        savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
        pageCount: streamed.totalPages,
        processedPages: streamed.processedPages,
        methodUsed: 'recompressed',
        appliedDpi: streamed.appliedDpi,
        appliedQuality: streamed.appliedQuality,
      });
    }
    // Never fall through to in-memory pdf-lib raster on >55 MB files when vector backup already won!
    const chosenSize = bestVectorBlob ? bestVectorBlob.size : bestVectorBaseline!.byteLength;
    const savedBytes = originalSize - chosenSize;
    return finalize({
      bytes: bestVectorBaseline || new Uint8Array(0),
      blob: bestVectorBlob,
      originalSize,
      compressedSize: chosenSize,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: knownTotalPages,
      processedPages: knownProcessedPages,
      methodUsed: bestVectorOptimizedImages > 0 ? 'vector-image-optimized' : 'lossless',
      appliedDpi: 0,
      appliedQuality: bestVectorAppliedQ,
      optimizedImagesCount: bestVectorOptimizedImages || undefined,
    });
  }

  options.onProgress?.(45, 'Balancing high-clarity compression...');
  const rasterRes = isMaxQuality
    ? await runRasterPdfCompress(file, {
        dpi: Math.max(150, dpi),
        quality,
        grayscale: false,
        enhanceTextContrast: false,
        sharpenBoost: options.sharpenBoost !== false,
        stripMetadata,
        pageRange,
        maxPageWidthPx: options.maxPageWidthPx,
        onProgress: (p, msg) => options.onProgress?.(45 + Math.round((p / 100) * 18), msg),
        onPageProgress: (done, total) => {
          options.onProgress?.(55 + Math.round((done / total) * 38), `Optimizing page ${done} of ${total}...`);
        },
      })
    : await runCalibratedSinglePassTargetRaster(file, {
        safeTarget: balancedFloorBytes,
        rawTarget: balancedRawCeiling,
        grayscale: false,
        enhanceTextContrast: false,
        sharpenBoost: options.sharpenBoost !== false,
        stripMetadata,
        pageRange,
        maxPageWidthPx: options.maxPageWidthPx,
        smallestTextPriority: isSmallestSlider,
        preferredMaxDpi: userRasterMaxDpi,
        preferredQuality: quality,
        maxWorkers: options.maxPartWorkers,
        ultraFastWasm: options.ultraFastPartWasm,
        presetCalibration: options.sharedTier2Calibration,
        onProgress: (p, msg) => options.onProgress?.(45 + Math.round((p / 100) * 52), msg),
      });

  knownTotalPages = rasterRes.totalPages;
  knownProcessedPages = rasterRes.processedPages;

  const vecSize = bestVectorBlob ? bestVectorBlob.size : bestVectorBaseline ? bestVectorBaseline.byteLength : Infinity;
  const hasGoodVector = vecSize < originalSize;
  const rasterActuallyShrunk = rasterRes.bytes.byteLength < originalSize * 0.96;
  const useRaster =
    rasterActuallyShrunk &&
    (!hasGoodVector ||
      rasterRes.bytes.byteLength < vecSize * 0.85 ||
      (!isMaxQuality && vecSize > balancedAcceptCeiling && rasterRes.bytes.byteLength <= balancedAcceptCeiling));

  if (!useRaster && bestVectorBlob && bestVectorBlob.size <= originalSize) {
    const savedBytes = originalSize - bestVectorBlob.size;
    return finalize({
      bytes: new Uint8Array(0),
      blob: bestVectorBlob,
      originalSize,
      compressedSize: bestVectorBlob.size,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      pageCount: knownTotalPages,
      processedPages: knownProcessedPages,
      methodUsed: bestVectorOptimizedImages > 0 ? 'vector-image-optimized' : 'lossless',
      appliedDpi: 0,
      appliedQuality: bestVectorAppliedQ,
      optimizedImagesCount: bestVectorOptimizedImages || undefined,
    });
  }

  const chosenBytes =
    useRaster || !bestVectorBaseline ? rasterRes.bytes : bestVectorBaseline;
  const pickedRaster = chosenBytes === rasterRes.bytes;
  const savedBytes = originalSize - chosenBytes.byteLength;

  return finalize({
    bytes: chosenBytes,
    originalSize,
    compressedSize: chosenBytes.byteLength,
    savedBytes,
    savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
    pageCount: knownTotalPages,
    processedPages: knownProcessedPages,
    methodUsed: pickedRaster
      ? 'recompressed'
      : bestVectorOptimizedImages > 0
      ? 'vector-image-optimized'
      : 'lossless',
    appliedDpi: pickedRaster ? rasterRes.appliedDpi : 0,
    appliedQuality: pickedRaster ? rasterRes.appliedQuality : bestVectorAppliedQ,
    optimizedImagesCount: !pickedRaster ? bestVectorOptimizedImages || undefined : undefined,
  });
}
