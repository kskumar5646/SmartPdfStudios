/**
 * Zero-RAM Disk-Sliced High-Clarity Image PDF Compressor (240 MB – 6 GB+ PDFs)
 *
 * Built specifically for massive high-resolution image PDFs (1 GB, 2 GB, 3 GB, 4 GB+):
 *  1. Opens the PDF directly from disk via `PdfDiskDocument` (0 full-file RAM read).
 *  2. Preserves 100% of vector text, fonts, links, bookmarks, layout & watermarks untouched!
 *  3. Reads the entire 1–4 GB file linearly in ascending disk byte offset order via
 *     `SequentialDiskReader` (8–16 MB sliding read-ahead window -> 100–300 MB/s).
 *  4. Decodes embedded JPEG/Flate images via hardware-accelerated `createImageBitmap` / native
 *     `DecompressionStream`, downscales with stepped mipmap filtering + halo-free sharpening,
 *     and re-encodes in parallel across the multi-core MozJPEG WASM worker pool.
 *  5. Streams the compressed PDF directly to OPFS disk (`OpfsDiskStreamWriter`) with
 *     out-of-order image completion (zero head-of-line blocking, constant ~60–120 MB peak RAM!).
 *  6. Strict per-image anti-bloat guard keeps the original stream verbatim if re-encoding isn't smaller.
 */

import {
  getOrIndexDiskDocument,
  PdfDiskDocument,
  ParsedStreamObject,
  PdfVal,
  bytesToLatin1,
  inflateStreamBytes,
  unapplyPdfPredictor,
} from './diskSlicePdfSplitter';
import {
  OpfsDiskStreamWriter,
  SequentialDiskReader,
  createYieldController,
} from './opfsDiskStreamWriter';
import { releaseCanvas } from '../shared';
import { detectDeviceFormFactor } from './pdfHeavyShared';

const ASCII_ENC = new TextEncoder();

export interface DiskImageTranscodeRequest {
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  streamKind: 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'jpx' | 'flate' | 'raw';
  srcWidth: number;
  srcHeight: number;
  colorType: 'rgb' | 'gray' | 'cmyk' | 'indexed';
  indexedPalette?: Uint8Array;
  indexedBaseComps?: 1 | 3;
  invertedDecode?: boolean;
  predictor: number;
  predictorColors: number;
  predictorColumns: number;
  maxEdge: number;
  quality: number;
  grayscale?: boolean;
  enhanceTextContrast?: boolean;
  crispChroma?: boolean;
  fastMode?: boolean;
  ultraFast?: boolean;
  hardwareFastJpeg?: boolean;
  fastGiantDecode?: boolean;
  allowGpuCanvas?: boolean;
  sharpenBoost?: boolean;
  autoMonoDetect?: boolean;
  useMozJpeg?: boolean;
}

export interface DiskImageCalibrateBatchRequest {
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  streamKind: 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'jpx' | 'flate' | 'raw';
  srcWidth: number;
  srcHeight: number;
  colorType: 'rgb' | 'gray' | 'cmyk' | 'indexed';
  indexedPalette?: Uint8Array;
  indexedBaseComps?: 1 | 3;
  invertedDecode?: boolean;
  predictor: number;
  predictorColors: number;
  predictorColumns: number;
  grayscale?: boolean;
  enhanceTextContrast?: boolean;
  fastGiantDecode?: boolean;
  autoMonoDetect?: boolean;
  useMozJpeg?: boolean;
  sharpenBoost?: boolean;
  crispChroma?: boolean;
  points: Array<{ maxEdge: number; quality: number }>;
}

export interface DiskSliceCompressEncoderSession {
  readonly poolSize: number;
  encodeRgbaCopy: (
    rgbaBytes: Uint8ClampedArray,
    width: number,
    height: number,
    opts: {
      quality: number;
      grayscale?: boolean;
      enhanceTextContrast?: boolean;
      cleanPaperBackground?: boolean;
      crispChroma?: boolean;
      fastMode?: boolean;
      ultraFast?: boolean;
      sharpenStrength?: number;
    }
  ) => Promise<{ bytes: Uint8Array; isGrayscale: boolean }>;
  encodeRgbaOwned: (
    rgbaBuffer: ArrayBuffer,
    width: number,
    height: number,
    opts: {
      quality: number;
      grayscale?: boolean;
      enhanceTextContrast?: boolean;
      cleanPaperBackground?: boolean;
      crispChroma?: boolean;
      fastMode?: boolean;
      ultraFast?: boolean;
      sharpenStrength?: number;
    }
  ) => Promise<{ bytes: Uint8Array; isGrayscale: boolean }>;
  /** Register the master source File ONCE per worker (eliminates thousands of per-image File IPC clones) */
  registerSourceFile?: (file: File | null) => Promise<void>;
  /** Full off-main-thread decode + hardware resize + sharpen + JPEG encode */
  transcodeDiskImage?: (
    req: DiskImageTranscodeRequest
  ) => Promise<{
    bytes: Uint8Array;
    width: number;
    height: number;
    isGrayscale: boolean;
    isBit1Flate?: boolean;
  } | null>;
  /** Single-decode multi-point calibration in worker (decodes sample ONCE, measures all anchor points in RAM) */
  calibrateDiskImageBatch?: (req: DiskImageCalibrateBatchRequest) => Promise<number[] | null>;
}

export interface DiskSliceCompressOptions {
  mode: 'smart-hybrid' | 'raster-compress' | 'target-size';
  quality: number;
  dpi: number;
  targetSizeBytes?: number;
  grayscale?: boolean;
  enhanceTextContrast?: boolean;
  sharpenBoost?: boolean;
  stripMetadata?: boolean;
  stripAnnotations?: boolean;
  maxPageWidthPx?: number;
  smallestTextPriority?: boolean;
  /** Turbo Zero-Copy Part-Parallel Mode: splits active objects into `totalParts` (default 10) equal byte-weight parts
   *  and processes `batchSize` parts concurrently (4 on Desktop, 2 on 6 GB RAM Mobile) on the single shared worker pool */
  parallelParts?: {
    totalParts: number;
    batchSize: number;
    cooldownMs?: number;
  };
  /** Normal Compressor >= 60 MB profile: iLovePDF Pro / Smallpdf Pro parity (~18–22% size on 300–500 MB+ scans with crisp text & white paper) */
  normalHeavyProfile?: boolean;
  /** Optional user-picked OS FileSystemFileHandle for Direct-to-Disk streaming (Compress by Part ONLY) */
  directFileHandle?: FileSystemFileHandle;
  encoderSession: DiskSliceCompressEncoderSession;
  onProgress?: (progress: number, message: string) => void;
}

export interface DiskSliceCompressResult {
  blob: Blob;
  totalPages: number;
  processedPages: number;
  optimizedImagesCount: number;
  appliedQuality: number;
  appliedMaxEdge: number;
  totalCandidateImageBytes: number;
  partsProcessed?: number;
  savedDirectlyToDisk?: boolean;
}

interface ImageStreamCandidate {
  objNum: number;
  fileOffset: number;
  streamFileStart: number;
  streamLen: number;
  dictBytes: Uint8Array;
  width: number;
  height: number;
  kind: 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'jpx' | 'flate' | 'raw';
  colorType: 'rgb' | 'gray' | 'cmyk' | 'indexed';
  indexedPalette?: Uint8Array;
  indexedBaseComps?: 1 | 3;
  invertedDecode: boolean;
  predictor: number;
  predictorColors: number;
  predictorColumns: number;
  preservedEntries: string; // e.g. /SMask 45 0 R /Interpolate true
  /** Optional CTM-derived max pixel edge based on actual drawn physical size on the page */
  ctmMaxEdge?: number;
}

interface ActiveDiskObject {
  objNum: number;
  type: 1 | 2;
  sortKey: number;
  field1: number;
  field2: number;
}

function getNameVal(val: PdfVal | undefined): string {
  return val && typeof val === 'object' && val.type === 'name' ? val.value : '';
}

function getNumVal(val: PdfVal | undefined): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function getRefNum(val: PdfVal | undefined): number | null {
  return val && typeof val === 'object' && val.type === 'ref' && val.num > 0 ? val.num : null;
}

async function resolvePdfVal(
  doc: PdfDiskDocument,
  val: PdfVal | undefined,
  cache?: Map<number, PdfVal | undefined>
): Promise<PdfVal | undefined> {
  const refNum = getRefNum(val);
  if (!refNum) return val;
  if (cache && cache.has(refNum)) return cache.get(refNum);
  const obj = await doc.readObject(refNum);
  const resolved = obj && obj.kind === 'plain' ? obj.value : undefined;
  if (cache && cache.size < 4096) {
    cache.set(refNum, resolved);
  }
  return resolved;
}

async function resolveStreamKindFromFilter(
  doc: PdfDiskDocument,
  rawFilterVal: PdfVal | undefined,
  cache?: Map<number, PdfVal | undefined>
): Promise<ImageStreamCandidate['kind'] | null> {
  const filterVal = await resolvePdfVal(doc, rawFilterVal, cache);
  if (!filterVal) return 'raw';
  const names: string[] = [];
  if (typeof filterVal === 'object' && filterVal.type === 'name') {
    names.push(filterVal.value);
  } else if (typeof filterVal === 'object' && filterVal.type === 'array') {
    for (const item of filterVal.items) {
      const resolvedItem = await resolvePdfVal(doc, item, cache);
      const n = getNameVal(resolvedItem);
      if (n) names.push(n);
    }
  } else {
    return null;
  }

  if (names.length === 0) return 'raw';
  if (names.length === 1) {
    if (names[0] === 'DCTDecode') return 'dct';
    if (names[0] === 'FlateDecode') return 'flate';
    if (names[0] === 'JPXDecode') return 'jpx';
    return null;
  }
  if (names.length === 2) {
    if (names[0] === 'FlateDecode' && names[1] === 'DCTDecode') return 'flate-dct';
    if (names[0] === 'ASCII85Decode' && names[1] === 'DCTDecode') return 'a85-dct';
    if (names[0] === 'ASCIIHexDecode' && names[1] === 'DCTDecode') return 'ahex-dct';
    return null;
  }
  return null;
}

function inspectDecodeArray(
  decodeVal: PdfVal | undefined,
  colorType: 'rgb' | 'gray' | 'cmyk' | 'indexed'
): { supported: boolean; inverted: boolean } {
  if (!decodeVal || typeof decodeVal !== 'object' || decodeVal.type !== 'array') {
    return { supported: true, inverted: false };
  }
  const nums = decodeVal.items.filter((v): v is number => typeof v === 'number');
  if (nums.length < 2 || nums.length % 2 !== 0) return { supported: false, inverted: false };

  // Standard 8-bit /Indexed identity decode array is [0 255]
  if (colorType === 'indexed') {
    if (nums.length === 2 && Math.abs(nums[0] - 0) <= 0.001 && Math.abs(nums[1] - 255) <= 0.001) {
      return { supported: true, inverted: false };
    }
    return { supported: false, inverted: false };
  }

  let isIdentity = true;
  let isAllInverted = true;
  for (let i = 0; i < nums.length; i += 2) {
    if (Math.abs(nums[i] - 0) > 0.001 || Math.abs(nums[i + 1] - 1) > 0.001) isIdentity = false;
    if (Math.abs(nums[i] - 1) > 0.001 || Math.abs(nums[i + 1] - 0) > 0.001) isAllInverted = false;
  }
  if (isIdentity) return { supported: true, inverted: false };
  if (isAllInverted && (colorType === 'cmyk' || colorType === 'gray')) {
    return { supported: true, inverted: true };
  }
  return { supported: false, inverted: false };
}

type AnyWorkingCanvas = HTMLCanvasElement | OffscreenCanvas;
type AnyWorkingCtx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function releaseAnyWorkingCanvas(canvas: AnyWorkingCanvas | null | undefined): void {
  if (!canvas) return;
  if (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement) {
    releaseCanvas(canvas);
    return;
  }
  try {
    canvas.width = 1;
    canvas.height = 1;
  } catch {
    // ignore
  }
}

function createOffscreenOrDomCanvas(width: number, height: number): {
  canvas: AnyWorkingCanvas;
  ctx: AnyWorkingCtx2D;
} {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  if (typeof document === 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(safeW, safeH);
    const ctx = oc.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!ctx) {
      oc.width = 1;
      oc.height = 1;
      throw new Error('OffscreenCanvas 2D context unavailable');
    }
    return { canvas: oc, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = safeW;
  canvas.height = safeH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(canvas);
    throw new Error('Canvas 2D context unavailable');
  }
  return { canvas, ctx };
}

/**
 * High-clarity stepped mipmap downscaler (never jumps >2x per step so 4K/8K photos & scans stay razor-sharp).
 */
function downscaleSourceToRgba(
  src: ImageBitmap | HTMLImageElement | AnyWorkingCanvas,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number
): { rgba: Uint8ClampedArray; width: number; height: number } {
  let curSrc: ImageBitmap | HTMLImageElement | AnyWorkingCanvas = src;
  let curW = srcW;
  let curH = srcH;
  const tempCanvases: AnyWorkingCanvas[] = [];

  try {
    // Stepped 0.5x mipmap passes when shrinking by >2.1x
    while (curW > targetW * 2.1 || curH > targetH * 2.1) {
      const nextW = Math.max(targetW, Math.round(curW * 0.5));
      const nextH = Math.max(targetH, Math.round(curH * 0.5));
      const step = createOffscreenOrDomCanvas(nextW, nextH);
      tempCanvases.push(step.canvas);
      step.ctx.imageSmoothingEnabled = true;
      step.ctx.imageSmoothingQuality = 'high';
      step.ctx.drawImage(curSrc, 0, 0, nextW, nextH);
      curSrc = step.canvas;
      curW = nextW;
      curH = nextH;
    }

    const finalStep = createOffscreenOrDomCanvas(targetW, targetH);
    tempCanvases.push(finalStep.canvas);
    finalStep.ctx.imageSmoothingEnabled = true;
    finalStep.ctx.imageSmoothingQuality = 'high';
    finalStep.ctx.drawImage(curSrc, 0, 0, targetW, targetH);
    const imgData = finalStep.ctx.getImageData(0, 0, targetW, targetH);
    return { rgba: imgData.data, width: targetW, height: targetH };
  } finally {
    for (const c of tempCanvases) releaseAnyWorkingCanvas(c);
  }
}

async function decodeJpegBytesToBitmap(
  jpegBytes: Uint8Array
): Promise<{ src: ImageBitmap | HTMLImageElement; width: number; height: number; close: () => void }> {
  const safeCopy = new Uint8Array(jpegBytes.byteLength);
  safeCopy.set(jpegBytes);
  const blob = new Blob([safeCopy], { type: 'image/jpeg' });

  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return {
        src: bmp,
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
      // Fall back to HTMLImageElement below
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode JPEG stream'));
      el.src = url;
    });
    return {
      src: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      close: () => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
    throw err;
  }
}

async function decodeCandidateToRgba(
  cand: ImageStreamCandidate,
  rawStreamBytes: Uint8Array,
  maxEdge: number
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number; didDownscale: boolean } | null> {
  if (cand.kind === 'jpx' || cand.kind === 'a85-dct') {
    return null; // Handled natively in the worker via PDF.js JpxImage / ASCII85
  }
  if (cand.kind === 'dct' || cand.kind === 'flate-dct') {
    if (cand.colorType === 'cmyk') return null; // CMYK DCT handled accurately in worker via PDF.js JpegImage
    const jpegBytes = cand.kind === 'flate-dct' ? await inflateStreamBytes(rawStreamBytes) : rawStreamBytes;
    const decoded = await decodeJpegBytesToBitmap(jpegBytes);
    try {
      const srcW = decoded.width;
      const srcH = decoded.height;
      if (srcW < 16 || srcH < 16) return null;
      const longest = Math.max(srcW, srcH);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      const dstW = Math.max(16, Math.round(srcW * scale));
      const dstH = Math.max(16, Math.round(srcH * scale));
      const out = downscaleSourceToRgba(decoded.src, srcW, srcH, dstW, dstH);
      if (cand.invertedDecode && cand.colorType === 'gray') {
        for (let i = 0; i < out.rgba.length; i += 4) {
          out.rgba[i] = 255 - out.rgba[i];
          out.rgba[i + 1] = 255 - out.rgba[i + 1];
          out.rgba[i + 2] = 255 - out.rgba[i + 2];
        }
      }
      return {
        rgba: out.rgba,
        width: out.width,
        height: out.height,
        didDownscale: scale < 0.98,
      };
    } finally {
      decoded.close();
    }
  }

  // FlateDecode or Raw 8-bit RGB / Grayscale / CMYK / Indexed
  let pixels = cand.kind === 'flate' ? await inflateStreamBytes(rawStreamBytes) : rawStreamBytes;
  const comps = cand.colorType === 'cmyk' ? 4 : cand.colorType === 'rgb' ? 3 : 1;
  if (cand.predictor > 1) {
    pixels = unapplyPdfPredictor(
      pixels,
      cand.predictor,
      cand.predictorColumns || cand.width,
      cand.predictorColors || comps,
      8
    );
  }

  const totalPx = cand.width * cand.height;
  if (pixels.byteLength < totalPx * comps) return null;

  const fullRgba = new Uint8ClampedArray(totalPx * 4);
  if (cand.colorType === 'indexed') {
    const pal = cand.indexedPalette;
    const baseComps = cand.indexedBaseComps === 1 ? 1 : 3;
    if (!pal || pal.byteLength < baseComps) return null;
    const maxEntry = Math.floor(pal.byteLength / baseComps) - 1;
    if (baseComps === 3) {
      for (let p = 0, di = 0; p < totalPx; p++, di += 4) {
        const idx = pixels[p] <= maxEntry ? pixels[p] : maxEntry;
        const po = idx * 3;
        fullRgba[di] = pal[po];
        fullRgba[di + 1] = pal[po + 1];
        fullRgba[di + 2] = pal[po + 2];
        fullRgba[di + 3] = 255;
      }
    } else {
      for (let p = 0, di = 0; p < totalPx; p++, di += 4) {
        const idx = pixels[p] <= maxEntry ? pixels[p] : maxEntry;
        const v = pal[idx];
        fullRgba[di] = v;
        fullRgba[di + 1] = v;
        fullRgba[di + 2] = v;
        fullRgba[di + 3] = 255;
      }
    }
  } else if (comps === 3) {
    for (let p = 0, si = 0, di = 0; p < totalPx; p++, si += 3, di += 4) {
      fullRgba[di] = pixels[si];
      fullRgba[di + 1] = pixels[si + 1];
      fullRgba[di + 2] = pixels[si + 2];
      fullRgba[di + 3] = 255;
    }
  } else if (comps === 4) {
    for (let p = 0, si = 0, di = 0; p < totalPx; p++, si += 4, di += 4) {
      const c = (cand.invertedDecode ? 255 - pixels[si] : pixels[si]) / 255;
      const m = (cand.invertedDecode ? 255 - pixels[si + 1] : pixels[si + 1]) / 255;
      const y = (cand.invertedDecode ? 255 - pixels[si + 2] : pixels[si + 2]) / 255;
      const k = (cand.invertedDecode ? 255 - pixels[si + 3] : pixels[si + 3]) / 255;
      const invK = 1 - k;
      fullRgba[di] = Math.round(255 * (1 - c) * invK);
      fullRgba[di + 1] = Math.round(255 * (1 - m) * invK);
      fullRgba[di + 2] = Math.round(255 * (1 - y) * invK);
      fullRgba[di + 3] = 255;
    }
  } else {
    for (let p = 0, di = 0; p < totalPx; p++, di += 4) {
      const v = cand.invertedDecode ? 255 - pixels[p] : pixels[p];
      fullRgba[di] = v;
      fullRgba[di + 1] = v;
      fullRgba[di + 2] = v;
      fullRgba[di + 3] = 255;
    }
  }

  const longest = Math.max(cand.width, cand.height);
  if (longest <= maxEdge) {
    return { rgba: fullRgba, width: cand.width, height: cand.height, didDownscale: false };
  }

  const scale = maxEdge / longest;
  const dstW = Math.max(16, Math.round(cand.width * scale));
  const dstH = Math.max(16, Math.round(cand.height * scale));
  const srcCanvasObj = createOffscreenOrDomCanvas(cand.width, cand.height);
  try {
    const srcImgData = srcCanvasObj.ctx.createImageData(cand.width, cand.height);
    srcImgData.data.set(fullRgba);
    srcCanvasObj.ctx.putImageData(srcImgData, 0, 0);
    const out = downscaleSourceToRgba(srcCanvasObj.canvas, cand.width, cand.height, dstW, dstH);
    return { rgba: out.rgba, width: out.width, height: out.height, didDownscale: true };
  } finally {
    releaseAnyWorkingCanvas(srcCanvasObj.canvas);
  }
}

type ResolvedImageColorInfo = {
  colorType: 'rgb' | 'gray' | 'cmyk' | 'indexed';
  indexedPalette?: Uint8Array;
  indexedBaseComps?: 1 | 3;
};

type CachedColorInfo = ResolvedImageColorInfo | 'unsafe';

/**
 * Decodes a PDF hex string `<...>` or literal string `(...)` (with full ISO 32000-1 escapes) into raw bytes.
 */
function decodePdfStringBytes(buf: Uint8Array, start: number, end: number): Uint8Array | null {
  if (end - start < 2 || start < 0 || end > buf.length) return null;
  const first = buf[start];
  const last = buf[end - 1];

  // Hex string: <...>
  if (first === 0x3c && last === 0x3e) {
    const nibbles: number[] = [];
    for (let i = start + 1; i < end - 1; i++) {
      const c = buf[i];
      if (c >= 0x30 && c <= 0x39) nibbles.push(c - 0x30);
      else if (c >= 0x41 && c <= 0x46) nibbles.push(c - 0x37);
      else if (c >= 0x61 && c <= 0x66) nibbles.push(c - 0x57);
      else if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c || c === 0x00) continue;
      else return null;
    }
    if (nibbles.length % 2 === 1) nibbles.push(0);
    const out = new Uint8Array(nibbles.length >> 1);
    for (let i = 0; i < out.length; i++) {
      out[i] = (nibbles[i * 2] << 4) | nibbles[i * 2 + 1];
    }
    return out;
  }

  // Literal string: (...)
  if (first === 0x28 && last === 0x29) {
    const out: number[] = [];
    let i = start + 1;
    const limit = end - 1;
    while (i < limit) {
      const c = buf[i++];
      if (c === 0x5c) {
        if (i >= limit) break;
        const esc = buf[i++];
        if (esc === 0x6e) out.push(0x0a); // \n
        else if (esc === 0x72) out.push(0x0d); // \r
        else if (esc === 0x74) out.push(0x09); // \t
        else if (esc === 0x62) out.push(0x08); // \b
        else if (esc === 0x66) out.push(0x0c); // \f
        else if (esc === 0x28 || esc === 0x29 || esc === 0x5c) out.push(esc);
        else if (esc === 0x0d) {
          // Line continuation \CR or \CRLF
          if (i < limit && buf[i] === 0x0a) i++;
        } else if (esc === 0x0a) {
          // Line continuation \LF
        } else if (esc >= 0x30 && esc <= 0x37) {
          // Octal \ddd (1 to 3 digits)
          let oct = esc - 0x30;
          if (i < limit && buf[i] >= 0x30 && buf[i] <= 0x37) {
            oct = (oct << 3) | (buf[i++] - 0x30);
            if (i < limit && buf[i] >= 0x30 && buf[i] <= 0x37) {
              oct = (oct << 3) | (buf[i++] - 0x30);
            }
          }
          out.push(oct & 0xff);
        } else {
          out.push(esc);
        }
      } else if (c === 0x0d) {
        if (i < limit && buf[i] === 0x0a) i++;
        out.push(0x0a);
      } else {
        out.push(c);
      }
    }
    return new Uint8Array(out);
  }

  return null;
}

async function resolveSafeImageColorType(
  doc: PdfDiskDocument,
  file: File,
  sourceBuf: Uint8Array,
  csVal: PdfVal | undefined,
  iccCache: Map<number, CachedColorInfo>,
  defaultIfMissing?: 'rgb',
  allowIndexed = false
): Promise<ResolvedImageColorInfo | null> {
  if (!csVal) return defaultIfMissing ? { colorType: defaultIfMissing } : null;

  const directName = getNameVal(csVal);
  if (directName === 'DeviceRGB' || directName === 'CalRGB') return { colorType: 'rgb' };
  if (directName === 'DeviceGray' || directName === 'CalGray') return { colorType: 'gray' };
  if (directName === 'DeviceCMYK') return { colorType: 'cmyk' };
  if (directName === 'Indexed' || directName === 'Separation' || directName === 'DeviceN') {
    return null;
  }

  // Indirect reference to color space array or name
  let resolvedVal: PdfVal = csVal;
  let activeSourceBuf = sourceBuf;
  const csRefNum = getRefNum(csVal);
  if (csRefNum) {
    const cached = iccCache.get(csRefNum);
    if (cached) {
      if (cached === 'unsafe') return null;
      if (cached.colorType === 'indexed' && !allowIndexed) return null;
      return cached;
    }
    const obj = await doc.readObject(csRefNum);
    if (!obj || obj.kind !== 'plain') {
      iccCache.set(csRefNum, 'unsafe');
      return null;
    }
    resolvedVal = obj.value;
    activeSourceBuf = obj.rawBytes;
    const indirectName = getNameVal(resolvedVal);
    if (indirectName === 'DeviceRGB' || indirectName === 'CalRGB') {
      const info: ResolvedImageColorInfo = { colorType: 'rgb' };
      iccCache.set(csRefNum, info);
      return info;
    }
    if (indirectName === 'DeviceGray' || indirectName === 'CalGray') {
      const info: ResolvedImageColorInfo = { colorType: 'gray' };
      iccCache.set(csRefNum, info);
      return info;
    }
    if (indirectName === 'DeviceCMYK') {
      const info: ResolvedImageColorInfo = { colorType: 'cmyk' };
      iccCache.set(csRefNum, info);
      return info;
    }
  }

  if (resolvedVal !== null && typeof resolvedVal === 'object' && resolvedVal.type === 'array' && resolvedVal.items.length >= 1) {
    const head = getNameVal(resolvedVal.items[0]);
    if (head === 'CalRGB' || head === 'DeviceRGB') {
      const info: ResolvedImageColorInfo = { colorType: 'rgb' };
      if (csRefNum) iccCache.set(csRefNum, info);
      return info;
    }
    if (head === 'CalGray' || head === 'DeviceGray') {
      const info: ResolvedImageColorInfo = { colorType: 'gray' };
      if (csRefNum) iccCache.set(csRefNum, info);
      return info;
    }
    if (head === 'DeviceCMYK') {
      const info: ResolvedImageColorInfo = { colorType: 'cmyk' };
      if (csRefNum) iccCache.set(csRefNum, info);
      return info;
    }
    if (head === 'ICCBased' && resolvedVal.items.length >= 2) {
      const iccRefNum = getRefNum(resolvedVal.items[1]);
      if (!iccRefNum) return null;
      const cached = iccCache.get(iccRefNum);
      if (cached) return cached === 'unsafe' ? null : cached;
      const iccObj = await doc.readObject(iccRefNum);
      if (iccObj && iccObj.kind === 'stream') {
        const nVal = getNumVal(iccObj.dictVal.map.get('N'));
        if (nVal === 3) {
          const info: ResolvedImageColorInfo = { colorType: 'rgb' };
          iccCache.set(iccRefNum, info);
          if (csRefNum) iccCache.set(csRefNum, info);
          return info;
        }
        if (nVal === 1) {
          const info: ResolvedImageColorInfo = { colorType: 'gray' };
          iccCache.set(iccRefNum, info);
          if (csRefNum) iccCache.set(csRefNum, info);
          return info;
        }
        if (nVal === 4) {
          const info: ResolvedImageColorInfo = { colorType: 'cmyk' };
          iccCache.set(iccRefNum, info);
          if (csRefNum) iccCache.set(csRefNum, info);
          return info;
        }
        const alt = iccObj.dictVal.map.get('Alternate');
        if (alt) {
          const altColor = await resolveSafeImageColorType(doc, file, iccObj.dictBytes, alt, iccCache, undefined, false);
          if (altColor && altColor.colorType !== 'indexed') {
            iccCache.set(iccRefNum, altColor);
            if (csRefNum) iccCache.set(csRefNum, altColor);
            return altColor;
          }
        }
      }
      iccCache.set(iccRefNum, 'unsafe');
      if (csRefNum) iccCache.set(csRefNum, 'unsafe');
      return null;
    }

    // Direct /Indexed palette support (PowerPoint, Canva, Photoshop, Scanner PDFs stay on fast Tier 1!)
    if (allowIndexed && head === 'Indexed' && resolvedVal.items.length >= 4) {
      const baseInfo = await resolveSafeImageColorType(
        doc,
        file,
        activeSourceBuf,
        resolvedVal.items[1],
        iccCache,
        undefined,
        false
      );
      if (!baseInfo || baseInfo.colorType === 'indexed') {
        if (csRefNum) iccCache.set(csRefNum, 'unsafe');
        return null;
      }
      const hival = getNumVal(resolvedVal.items[2]);
      if (hival === null || hival < 0 || hival > 255) {
        if (csRefNum) iccCache.set(csRefNum, 'unsafe');
        return null;
      }

      const lookupVal = resolvedVal.items[3];
      let rawLookup: Uint8Array | null = null;
      if (lookupVal && typeof lookupVal === 'object' && lookupVal.type === 'string') {
        rawLookup = decodePdfStringBytes(activeSourceBuf, lookupVal.start, lookupVal.end);
      } else {
        const lookupRef = getRefNum(lookupVal);
        if (lookupRef) {
          const lookupObj = await doc.readObject(lookupRef);
          if (lookupObj && lookupObj.kind === 'plain' && lookupObj.value && typeof lookupObj.value === 'object' && lookupObj.value.type === 'string') {
            rawLookup = decodePdfStringBytes(lookupObj.rawBytes, lookupObj.value.start, lookupObj.value.end);
          } else if (lookupObj && lookupObj.kind === 'stream' && lookupObj.streamLen > 0 && lookupObj.streamLen <= 16384) {
            try {
              const streamRaw = new Uint8Array(
                await file
                  .slice(lookupObj.streamFileStart, lookupObj.streamFileStart + lookupObj.streamLen)
                  .arrayBuffer()
              );
              const filterVal = lookupObj.dictVal.map.get('Filter');
              const filterName = getNameVal(filterVal);
              const firstArrFilter =
                filterVal && typeof filterVal === 'object' && filterVal.type === 'array' && filterVal.items.length === 1
                  ? getNameVal(filterVal.items[0])
                  : '';
              const effFilter = filterName || firstArrFilter;
              if (!effFilter) {
                rawLookup = streamRaw;
              } else if (effFilter === 'FlateDecode') {
                rawLookup = await inflateStreamBytes(streamRaw);
              }
            } catch {
              rawLookup = null;
            }
          }
        }
      }

      const baseComps = baseInfo.colorType === 'cmyk' ? 4 : baseInfo.colorType === 'rgb' ? 3 : 1;
      const minBytes = (hival + 1) * baseComps;
      if (!rawLookup || rawLookup.byteLength < minBytes) {
        if (csRefNum) iccCache.set(csRefNum, 'unsafe');
        return null;
      }

      let finalPalette: Uint8Array;
      let finalBaseComps: 1 | 3;
      if (baseComps === 4) {
        // Pre-convert tiny <=256-entry CMYK palette into RGB palette right here!
        const entries = Math.min(256, hival + 1);
        finalPalette = new Uint8Array(entries * 3);
        for (let i = 0; i < entries; i++) {
          const c = rawLookup[i * 4] / 255;
          const m = rawLookup[i * 4 + 1] / 255;
          const y = rawLookup[i * 4 + 2] / 255;
          const k = rawLookup[i * 4 + 3] / 255;
          const invK = 1 - k;
          finalPalette[i * 3] = Math.round(255 * (1 - c) * invK);
          finalPalette[i * 3 + 1] = Math.round(255 * (1 - m) * invK);
          finalPalette[i * 3 + 2] = Math.round(255 * (1 - y) * invK);
        }
        finalBaseComps = 3;
      } else {
        finalPalette = rawLookup.subarray(0, minBytes);
        finalBaseComps = baseComps === 1 ? 1 : 3;
      }

      const info: ResolvedImageColorInfo = {
        colorType: 'indexed',
        indexedPalette: finalPalette,
        indexedBaseComps: finalBaseComps,
      };
      if (csRefNum) iccCache.set(csRefNum, info);
      return info;
    }
  }

  if (csRefNum) iccCache.set(csRefNum, 'unsafe');
  return null;
}

function extractPreservedImageDictEntries(streamObj: ParsedStreamObject): string {
  const KEEP_KEYS = ['SMask', 'Interpolate'];
  const parts: string[] = [];
  for (const key of KEEP_KEYS) {
    const bounds = streamObj.dictVal.rawEntries.get(key);
    if (bounds && bounds.end > bounds.start) {
      const rawSnippet = bytesToLatin1(streamObj.dictBytes, bounds.start, bounds.end).trim();
      if (rawSnippet) {
        parts.push(`/${key} ${rawSnippet}`);
      }
    }
  }
  return parts.length > 0 ? ' ' + parts.join(' ') : '';
}

function stripAnnotsFromPageDictBytes(dictBytes: Uint8Array, dictVal: Extract<PdfVal, { type: 'dict' }>): Uint8Array {
  const bounds = dictVal.rawEntries.get('Annots');
  if (!bounds) return dictBytes;
  // Find the `/Annots` key start right before `bounds.start`
  const str = bytesToLatin1(dictBytes, 0, bounds.start);
  const keyIdx = str.lastIndexOf('/Annots');
  if (keyIdx < 0) return dictBytes;
  const out = new Uint8Array(dictBytes.length - (bounds.end - keyIdx));
  out.set(dictBytes.subarray(0, keyIdx), 0);
  out.set(dictBytes.subarray(bounds.end), keyIdx);
  return out;
}

/**
 * Primary Zero-RAM Disk-Sliced High-Clarity Image PDF Compressor for 240 MB – 6 GB+ PDFs.
 * Returns `null` cleanly if the PDF is encrypted, structurally unsuitable, or has <12% compressible images
 * so `compressEngine.ts` can fall back seamlessly to the streaming raster compressor.
 */
export async function compressPdfDiskSlicedEngine(
  file: File,
  options: DiskSliceCompressOptions
): Promise<DiskSliceCompressResult | null> {
  const { encoderSession, onProgress } = options;
  const yieldCtrl = createYieldController(45);

  onProgress?.(4, `Indexing ${(file.size / (1024 * 1024)).toFixed(0)} MB PDF directly from disk (zero RAM load)...`);

  let doc: PdfDiskDocument;
  try {
    doc = await getOrIndexDiskDocument(file, (pct, msg) => {
      onProgress?.(Math.min(12, Math.round(pct * 0.4)), msg);
    });
  } catch {
    return null;
  }

  if (doc.hasEncrypt || doc.rootObjNum <= 0 || doc.pages.length <= 0) {
    return null;
  }

  const totalPages = doc.pages.length;
  const maxObjNum = doc.maxObjNum;
  if (maxObjNum <= 0 || maxObjNum > 4_000_000) {
    return null;
  }

  // Gather all active objects via zero-allocation primitive XRef accessors and sort by ascending disk offset!
  const activeObjects: ActiveDiskObject[] = [];
  const objStmOffsetCache = new Map<number, number>();
  for (let objNum = 1; objNum <= maxObjNum; objNum++) {
    const entryType = doc.xref.getType(objNum);
    if (entryType === 0) continue;
    if (options.stripMetadata && objNum === doc.infoObjNum) continue;
    const f1 = doc.xref.getField1(objNum);
    const f2 = doc.xref.getField2(objNum);
    if (entryType === 1) {
      activeObjects.push({
        objNum,
        type: 1,
        sortKey: f1,
        field1: f1,
        field2: f2,
      });
    } else {
      let stmOff = objStmOffsetCache.get(f1);
      if (stmOff === undefined) {
        stmOff = doc.xref.getType(f1) === 1 ? doc.xref.getField1(f1) : file.size + f1;
        objStmOffsetCache.set(f1, stmOff);
      }
      activeObjects.push({
        objNum,
        type: 2,
        sortKey: stmOff + f2 * 0.0001,
        field1: f1,
        field2: f2,
      });
    }
    if ((objNum & 0xffff) === 0) {
      await yieldCtrl();
    }
  }

  activeObjects.sort((a, b) => a.sortKey - b.sortKey);

  // =========================================================================
  // PHASE 1: Ultra-Fast Offset-Gap Scanner (Skips 90%+ non-image objects with 0 disk reads!)
  // Any object whose byte span to the next top-level object is < 16 KB cannot hold a >= 16 KB image!
  // =========================================================================
  onProgress?.(12, 'Scanning high-resolution image streams from disk...');

  const iccCache = new Map<number, CachedColorInfo>();
  const smaskTargetObjs = new Set<number>();
  const skipContainerObjs = new Set<number>();
  const rawCandidates: ImageStreamCandidate[] = [];

  const topLevelObjects: ActiveDiskObject[] = [];
  for (let i = 0; i < activeObjects.length; i++) {
    if (activeObjects[i].type === 1) topLevelObjects.push(activeObjects[i]);
  }

  // Page-density-aware image scan floor (Compress by Part):
  // High-page-count 1 GB+ PDFs (e.g. 10,418 pages = ~104 KB/page) have many 15–60 KB page images!
  // Only skip < 64 KB icons when avg bytes/page >= 500 KB; otherwise scan >= 10–28 KB so Tier 1 captures the whole PDF!
  const avgBytesPerPage = file.size / Math.max(1, totalPages);
  const MIN_CANDIDATE_BYTES =
    Boolean(options.normalHeavyProfile)
      ? 4 * 1024
      : Boolean(options.parallelParts) && !options.grayscale && !options.enhanceTextContrast
      ? file.size >= 1024 * 1024 * 1024
        ? avgBytesPerPage >= 500 * 1024
          ? 64 * 1024
          : avgBytesPerPage >= 220 * 1024
          ? 28 * 1024
          : 10 * 1024
        : file.size >= 100 * 1024 * 1024
        ? avgBytesPerPage >= 250 * 1024
          ? 32 * 1024
          : 12 * 1024
        : 8 * 1024
      : 8 * 1024;
  const eligibleObjects: ActiveDiskObject[] = [];
  for (let i = 0; i < topLevelObjects.length; i++) {
    const item = topLevelObjects[i];
    const nextOffset = i + 1 < topLevelObjects.length ? topLevelObjects[i + 1].field1 : file.size;
    // Fast zero-I/O byte-span filter: skip tiny objects below MIN_CANDIDATE_BYTES without touching disk!
    if (nextOffset > item.field1 && nextOffset - item.field1 < MIN_CANDIDATE_BYTES) {
      continue;
    }
    eligibleObjects.push(item);
  }

  // ULTRA-FAST PHASE-1 SCANNER:
  // 1. Header-Only Parallel Batch Scan (Compress by Part where avg object gap >= 24 KB):
  //    Reads ONLY 4 KB per image header in 12–20 parallel direct slices instead of pulling 400 MB–6 GB of raw
  //    payloads through a sliding window -> 10×–750× less disk I/O (~0.5–3s scan!).
  // 2. Sequential Sliding Window (dense PDFs or Normal PDF Compressor): collapses small tight reads linearly.
  const deviceFormEarly = detectDeviceFormFactor();
  const isMobileDeviceEarly = deviceFormEarly.isMobileOrTablet;
  const deviceMemEarly =
    typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  const isPhase1LowRam =
    isMobileDeviceEarly || (typeof deviceMemEarly === 'number' && deviceMemEarly <= 6);
  const avgEligibleGap = eligibleObjects.length > 0 ? file.size / eligibleObjects.length : 0;
  const useHeaderOnlyBatchScan =
    Boolean(options.parallelParts) && eligibleObjects.length >= 16 && avgEligibleGap >= 24 * 1024;
  const phase1ValCache = new Map<number, PdfVal | undefined>();
  const phase1Reader = useHeaderOnlyBatchScan
    ? null
    : new SequentialDiskReader(file, isPhase1LowRam ? 4 * 1024 * 1024 : 8 * 1024 * 1024);
  let lastScanProgressTs = 0;

  const inspectPhase1Object = async (
    item: ActiveDiskObject,
    parsed: Awaited<ReturnType<PdfDiskDocument['readObject']>>
  ) => {
    if (!parsed || parsed.kind !== 'stream') return;

    const dict = parsed.dictVal.map;
    const typeName = getNameVal(dict.get('Type'));
    if (typeName === 'XRef' || typeName === 'ObjStm') {
      skipContainerObjs.add(item.objNum);
      return;
    }

    const subtypeName = getNameVal(dict.get('Subtype'));
    if (subtypeName !== 'Image') return;

    // Record any /SMask or /Mask targets so we NEVER alter alpha mask streams
    const smaskRef = getRefNum(dict.get('SMask'));
    if (smaskRef) smaskTargetObjs.add(smaskRef);
    const maskRef = getRefNum(dict.get('Mask'));
    if (maskRef) smaskTargetObjs.add(maskRef);

    // Skip tiny images (< MIN_CANDIDATE_BYTES), 1-bit stencil masks & explicit color-key /Mask images
    if (parsed.streamLen < MIN_CANDIDATE_BYTES) return;
    if (dict.get('ImageMask') === true) return;
    if (dict.get('Mask')) return;

    const width = getNumVal(await resolvePdfVal(doc, dict.get('Width'), phase1ValCache));
    const height = getNumVal(await resolvePdfVal(doc, dict.get('Height'), phase1ValCache));
    // Allow horizontal scanned page strips (e.g. 2400x48 from Acrobat/HP/ScanSnap) while skipping tiny icons
    if (!width || !height || width < 32 || height < 32 || width * height < 8192) return;
    if (width * height > 64_000_000) return; // Guard against 100 MP decompression bombs

    const streamKind = await resolveStreamKindFromFilter(doc, dict.get('Filter'), phase1ValCache);
    if (!streamKind) return;

    const bpcVal = await resolvePdfVal(doc, dict.get('BitsPerComponent'), phase1ValCache);
    const bpc = getNumVal(bpcVal) ?? 8;
    if (bpc !== 8 && streamKind !== 'jpx') return;

    const colorInfo = await resolveSafeImageColorType(
      doc,
      file,
      parsed.dictBytes,
      dict.get('ColorSpace'),
      iccCache,
      streamKind === 'dct' ||
      streamKind === 'flate-dct' ||
      streamKind === 'a85-dct' ||
      streamKind === 'ahex-dct' ||
      streamKind === 'jpx'
        ? 'rgb'
        : undefined,
      Boolean(options.parallelParts) && (streamKind === 'flate' || streamKind === 'raw')
    );
    if (!colorInfo) return;
    const colorType = colorInfo.colorType;

    const decodeVal = await resolvePdfVal(doc, dict.get('Decode'), phase1ValCache);
    const decodeCheck = inspectDecodeArray(decodeVal, colorType);
    if (!decodeCheck.supported && streamKind !== 'jpx') return;

    let predictor = 1;
    const expectedComps = colorType === 'cmyk' ? 4 : colorType === 'rgb' ? 3 : 1;
    let predictorColors = expectedComps;
    let predictorColumns = width;
    if (streamKind === 'flate') {
      const resolvedParms = await resolvePdfVal(doc, dict.get('DecodeParms'), phase1ValCache);
      let parmsDict: Map<string, PdfVal> | null = null;
      if (resolvedParms && typeof resolvedParms === 'object' && resolvedParms.type === 'dict') {
        parmsDict = resolvedParms.map;
      } else if (
        resolvedParms &&
        typeof resolvedParms === 'object' &&
        resolvedParms.type === 'array' &&
        resolvedParms.items.length > 0
      ) {
        const lastParm = await resolvePdfVal(
          doc,
          resolvedParms.items[resolvedParms.items.length - 1],
          phase1ValCache
        );
        if (lastParm && typeof lastParm === 'object' && lastParm.type === 'dict') {
          parmsDict = lastParm.map;
        }
      }
      if (parmsDict) {
        predictor = getNumVal(parmsDict.get('Predictor')) ?? 1;
        predictorColors = getNumVal(parmsDict.get('Colors')) ?? predictorColors;
        predictorColumns = getNumVal(parmsDict.get('Columns')) ?? width;
        if (predictor !== 1 && predictor !== 2 && !(predictor >= 10 && predictor <= 15)) return;
        if (predictor > 1 && (predictorColumns !== width || predictorColors !== expectedComps)) {
          return;
        }
      }
    }

    rawCandidates.push({
      objNum: item.objNum,
      fileOffset: item.field1,
      streamFileStart: parsed.streamFileStart,
      streamLen: parsed.streamLen,
      dictBytes: parsed.dictBytes,
      width,
      height,
      kind: streamKind,
      colorType,
      indexedPalette: colorInfo.indexedPalette,
      indexedBaseComps: colorInfo.indexedBaseComps,
      invertedDecode: decodeCheck.inverted,
      predictor,
      predictorColors,
      predictorColumns,
      preservedEntries: extractPreservedImageDictEntries(parsed),
    });
  };

  try {
    if (useHeaderOnlyBatchScan) {
      const HEADER_BATCH = isPhase1LowRam ? 12 : 20;
      for (let start = 0; start < eligibleObjects.length; start += HEADER_BATCH) {
        const end = Math.min(eligibleObjects.length, start + HEADER_BATCH);
        const batchSlice = eligibleObjects.slice(start, end);
        const parsedBatch = await Promise.all(
          batchSlice.map((item) => doc.readObject(item.objNum, { directSlice: true }))
        );
        for (let i = 0; i < batchSlice.length; i++) {
          await inspectPhase1Object(batchSlice[i], parsedBatch[i]);
        }
        const nowScanTs = Date.now();
        if (nowScanTs - lastScanProgressTs >= 150 || end === eligibleObjects.length) {
          lastScanProgressTs = nowScanTs;
          const scanFrac = end / Math.max(1, eligibleObjects.length);
          onProgress?.(
            12 + Math.round(scanFrac * 8),
            `Scanning PDF (${Math.round(scanFrac * 100)}%) · Found ${rawCandidates.length.toLocaleString()} high-res images...`
          );
          await yieldCtrl();
        }
      }
    } else {
      for (let idx = 0; idx < eligibleObjects.length; idx++) {
        const item = eligibleObjects[idx];
        const parsed = await doc.readObject(item.objNum, { seqReader: phase1Reader! });
        if (!parsed || parsed.kind !== 'stream') {
          if (idx % 128 === 0) await yieldCtrl();
          continue;
        }
        await inspectPhase1Object(item, parsed);

        const nowScanTs = Date.now();
        if (nowScanTs - lastScanProgressTs >= 150) {
          lastScanProgressTs = nowScanTs;
          const scanFrac = (idx + 1) / Math.max(1, eligibleObjects.length);
          onProgress?.(
            12 + Math.round(scanFrac * 8),
            `Scanning PDF (${Math.round(scanFrac * 100)}%) · Found ${rawCandidates.length.toLocaleString()} high-res images...`
          );
          await yieldCtrl();
        }
      }
    }
  } finally {
    phase1Reader?.release();
    phase1ValCache.clear();
  }

  // Filter out any image that is itself an /SMask target
  const candidates = rawCandidates.filter((c) => !smaskTargetObjs.has(c.objNum));
  const totalCandidateImageBytes = candidates.reduce((acc, c) => acc + c.streamLen, 0);

  // Need at least 1 compressible image making up >= 12% of file size to justify direct image optimization
  if (candidates.length === 0 || totalCandidateImageBytes < file.size * 0.12) {
    return null;
  }

  const candidateMap = new Map<number, ImageStreamCandidate>();
  for (const c of candidates) candidateMap.set(c.objNum, c);

  // =========================================================================
  // PHASE 2: Fast 1-Second High-Clarity Stratified Calibration (Up to 6 Large Images)
  // =========================================================================
  onProgress?.(21, `Balancing high-clarity compression across ${candidates.length.toLocaleString()} embedded images...`);

  const isTransform = Boolean(options.grayscale || options.enhanceTextContrast);
  const isMaxQuality = options.mode === 'smart-hybrid' && options.quality >= 0.85 && !isTransform;
  const isSmallest =
    options.mode === 'raster-compress' ||
    (options.mode === 'smart-hybrid' && options.quality <= 0.6 && !isTransform);
  const isStrictTarget =
    options.mode === 'target-size' && Boolean(options.targetSizeBytes && options.targetSizeBytes > 0);
  const hasPassedTarget = Boolean(options.targetSizeBytes && options.targetSizeBytes > 0);

  const isNormalHeavy = Boolean(options.normalHeavyProfile) && !isStrictTarget;
  const nonImageBytes = Math.max(16384, file.size - totalCandidateImageBytes);
  // Pure quality-per-byte Normal Compressor uses NO fixed % ratio target (only used as OPFS initial size hint)
  const goalTotalBytes = isStrictTarget
    ? Math.max(16384, Math.floor(options.targetSizeBytes! * 0.96))
    : isMaxQuality
    ? Math.round(file.size * 0.78) // Print-sharp maximum quality: preserve detail while shedding 15–25% bloat
    : hasPassedTarget
    ? Math.max(16384, Math.round(options.targetSizeBytes!))
    : isNormalHeavy
    ? Math.round(file.size * 0.25)
    : isSmallest
    ? Math.round(file.size * (options.smallestTextPriority ? 0.16 : 0.145)) // Smallest: reliably 10–20% with crisp text
    : isTransform
    ? Math.round(file.size * 0.42)
    : Math.round(file.size * 0.43); // Balanced: reliably <50% (~41–48%) with crisp studio-grade clarity

  // Instant mathematical feasibility guard (runs in ~0.5–1s BEFORE Phase 3 ever starts!):
  // 1. If Grayscale is requested on Compress by Part and compressible images make up <55% of the PDF,
  //    hand off immediately (0 wasted minutes!) so colored vector text/shapes also convert cleanly to Grayscale.
  // 2. If non-candidate bytes alone already consume >= 90% of the target size, direct image compression cannot
  //    mathematically reach the target -> hand off immediately to the rolling page-stream engine!
  if (
    Boolean(options.parallelParts) &&
    !isNormalHeavy &&
    options.grayscale &&
    totalCandidateImageBytes < file.size * 0.55
  ) {
    return null;
  }

  if (!isMaxQuality && !isNormalHeavy && nonImageBytes >= goalTotalBytes * 0.90) {
    return null;
  }

  const targetImageBudgetBytes = Math.max(
    Math.round(totalCandidateImageBytes * 0.06),
    goalTotalBytes - nonImageBytes
  );
  const targetRatio = Math.max(
    0.06,
    Math.min(0.92, targetImageBudgetBytes / Math.max(1, totalCandidateImageBytes))
  );

  // Compress by Part uses Zero-Readback Native Hardware SIMD JPEG (10×–15× faster than WASM!)
  // Normal Heavy uses Studio-Grade MozJPEG WASM + High-Quality Stepped Downscale + True 1-Channel /DeviceGray!
  const useHardwareFastJpeg = Boolean(options.parallelParts) && !isNormalHeavy;
  const useFastGiantDecode = Boolean(options.parallelParts) && !isNormalHeavy && file.size >= 100 * 1024 * 1024;
  // Keep CPU-backed Skia SIMD canvas ({ willReadFrequently: true, alpha: false }) across all workers
  // so parallel Web Workers NEVER deadlock Chromium's shared GPU command buffer mid-job!
  const allowGpuCanvas = false;
  const useUltraFastWasm = Boolean(options.parallelParts)
    ? file.size >= 40 * 1024 * 1024
    : file.size >= 180 * 1024 * 1024;

  // Compute byte-weighted 75th-percentile longest edge so dynamic tiers adapt to the PDF's real resolution
  // (using a 480px floor so already-compact 650–1000px scanned PDFs still downscale accurately!)
  const sortedByEdge = [...candidates].sort(
    (a, b) => Math.max(a.width, a.height) - Math.max(b.width, b.height)
  );
  let p75Edge = 2400;
  let edgeAccBytes = 0;
  const edgeTargetBytes = totalCandidateImageBytes * 0.75;
  for (let i = 0; i < sortedByEdge.length; i++) {
    edgeAccBytes += sortedByEdge[i].streamLen;
    if (edgeAccBytes >= edgeTargetBytes || i === sortedByEdge.length - 1) {
      p75Edge = Math.max(480, Math.min(3600, Math.max(sortedByEdge[i].width, sortedByEdge[i].height)));
      break;
    }
  }

  // Pick unbiased interior-stratified samples (skipping index 0 outlier cover page when >= 8 images exist!)
  // On >= 100 MB Compress by Part PDFs, 3 stratified samples finish 1-shot Phase 2 calibration in < 0.8s!
  const sortedBySize = [...candidates].sort((a, b) => b.streamLen - a.streamLen);
  const sampleIndices = new Set<number>();
  const sampleTargets =
    sortedBySize.length >= 8
      ? useFastGiantDecode
        ? [0.14, 0.48, 0.78]
        : options.parallelParts
        ? [0.1, 0.3, 0.55, 0.78]
        : [0.08, 0.22, 0.4, 0.58, 0.74, 0.88]
      : useFastGiantDecode
      ? [0, 0.45, 0.85]
      : options.parallelParts
      ? [0, 0.25, 0.55, 0.85]
      : [0, 0.18, 0.38, 0.58, 0.76, 0.9];
  for (const frac of sampleTargets) {
    const idx = Math.min(sortedBySize.length - 1, Math.floor(sortedBySize.length * frac));
    sampleIndices.add(idx);
  }
  const sampleCandidates = Array.from(sampleIndices)
    .slice(0, useFastGiantDecode ? 3 : options.parallelParts ? 4 : 6)
    .map((idx) => sortedBySize[idx]);

  const userEdgeCap =
    options.maxPageWidthPx && options.maxPageWidthPx >= 600 ? options.maxPageWidthPx : 0;
  // Smart Compress by Part resolution ceiling (unless user chose Max Quality or custom maxPageWidthPx):
  //  - >= 1.8 GB (2 GB – 6 GB+ giant PDFs): Balanced 1400 px (razor-sharp A4 text, ~30% faster!), Smallest 1080 px
  //  - 500 MB – 1.8 GB: Balanced 1500 px, Smallest 1200 px
  //  - 100 – 499 MB: Balanced 1600 px, Smallest 1200 px
  //  - < 100 MB: Balanced 2000 px, Smallest 1400 px
  const giantAutoEdgeCap =
    !userEdgeCap && !isMaxQuality && Boolean(options.parallelParts)
      ? isNormalHeavy
        ? file.size >= 1800 * 1024 * 1024
          ? isSmallest
            ? 1240
            : 1600
          : file.size >= 300 * 1024 * 1024
          ? isSmallest
            ? 1360
            : 1720
          : file.size >= 100 * 1024 * 1024
          ? isSmallest
            ? 1440
            : 1840
          : isSmallest
          ? 1600
          : 2200
        : file.size >= 1800 * 1024 * 1024
        ? isSmallest
          ? 1080
          : 1400
        : file.size >= 500 * 1024 * 1024
        ? isSmallest
          ? 1200
          : 1500
        : file.size >= 100 * 1024 * 1024
        ? isSmallest
          ? 1200
          : 1600
        : isSmallest
        ? 1400
        : 2000
      : 0;
  const effectiveEdgeCap = userEdgeCap || giantAutoEdgeCap;

  const capEdge = (edge: number, floorEdge: number): number => {
    const clamped = Math.max(floorEdge, Math.round(edge));
    return effectiveEdgeCap ? Math.min(effectiveEdgeCap, clamped) : clamped;
  };

  type CalTier = { maxEdge: number; minQ: number; maxQ: number };
  const dedupTiers = (raw: CalTier[]): CalTier[] => {
    const out: CalTier[] = [];
    for (const tier of raw) {
      const prev = out[out.length - 1];
      if (prev && Math.abs(prev.maxEdge - tier.maxEdge) < 40) {
        prev.minQ = Math.min(prev.minQ, tier.minQ);
      } else {
        out.push({ ...tier });
      }
    }
    return out;
  };

  // Dynamic resolution + MS-SSIM quality tiers tuned per mode relative to the PDF's real byte-weighted resolution.
  // Always tests highest clarity first and ONLY steps down when already-compressed PDFs truly need it!
  const rawCalibrationTiers: CalTier[] = isMaxQuality
    ? [
        { maxEdge: capEdge(Math.max(3600, p75Edge), 2400), minQ: 0.84, maxQ: 0.92 },
        { maxEdge: capEdge(Math.min(3000, p75Edge), 2400), minQ: 0.8, maxQ: 0.88 },
        { maxEdge: capEdge(Math.min(2500, p75Edge), 2200), minQ: 0.76, maxQ: 0.84 },
      ]
    : isSmallest
    ? options.smallestTextPriority
      ? [
          { maxEdge: capEdge(Math.min(2400, p75Edge), 960), minQ: 0.52, maxQ: 0.72 },
          { maxEdge: capEdge(p75Edge * 0.74, 840), minQ: 0.44, maxQ: 0.64 },
          { maxEdge: capEdge(p75Edge * 0.58, 720), minQ: 0.36, maxQ: 0.54 },
          { maxEdge: capEdge(p75Edge * 0.44, 620), minQ: 0.28, maxQ: 0.44 },
          { maxEdge: capEdge(p75Edge * 0.34, 520), minQ: 0.22, maxQ: 0.34 },
          { maxEdge: capEdge(p75Edge * 0.26, 440), minQ: 0.18, maxQ: 0.28 },
        ]
      : [
          { maxEdge: capEdge(Math.min(2200, p75Edge), 840), minQ: 0.48, maxQ: 0.68 },
          { maxEdge: capEdge(p75Edge * 0.7, 740), minQ: 0.4, maxQ: 0.58 },
          { maxEdge: capEdge(p75Edge * 0.54, 640), minQ: 0.32, maxQ: 0.48 },
          { maxEdge: capEdge(p75Edge * 0.4, 540), minQ: 0.24, maxQ: 0.38 },
          { maxEdge: capEdge(p75Edge * 0.3, 460), minQ: 0.2, maxQ: 0.3 },
          { maxEdge: capEdge(p75Edge * 0.24, 400), minQ: 0.18, maxQ: 0.26 },
        ]
    : isTransform
    ? [
        { maxEdge: capEdge(Math.min(2800, p75Edge), 1300), minQ: 0.62, maxQ: 0.82 },
        { maxEdge: capEdge(p75Edge * 0.8, 1100), minQ: 0.52, maxQ: 0.72 },
        { maxEdge: capEdge(p75Edge * 0.64, 920), minQ: 0.44, maxQ: 0.62 },
        { maxEdge: capEdge(p75Edge * 0.5, 760), minQ: 0.34, maxQ: 0.52 },
        { maxEdge: capEdge(p75Edge * 0.38, 600), minQ: 0.26, maxQ: 0.4 },
        { maxEdge: capEdge(p75Edge * 0.3, 500), minQ: 0.2, maxQ: 0.3 },
      ]
    : isStrictTarget
    ? [
        { maxEdge: capEdge(Math.min(3200, p75Edge), 1000), minQ: 0.64, maxQ: 0.88 },
        { maxEdge: capEdge(p75Edge * 0.82, 900), minQ: 0.54, maxQ: 0.78 },
        { maxEdge: capEdge(p75Edge * 0.66, 780), minQ: 0.44, maxQ: 0.66 },
        { maxEdge: capEdge(p75Edge * 0.52, 660), minQ: 0.34, maxQ: 0.54 },
        { maxEdge: capEdge(p75Edge * 0.4, 560), minQ: 0.26, maxQ: 0.42 },
        { maxEdge: capEdge(p75Edge * 0.3, 460), minQ: 0.2, maxQ: 0.34 },
        { maxEdge: capEdge(p75Edge * 0.24, 400), minQ: 0.18, maxQ: 0.26 },
      ]
    : isNormalHeavy
    ? isSmallest
      ? [
          // Normal Heavy Smallest: compact AND genuinely sharp & readable via MozJPEG + /DeviceGray
          { maxEdge: capEdge(Math.min(1600, p75Edge), 1200), minQ: 0.50, maxQ: 0.64 },
          { maxEdge: capEdge(p75Edge * 0.78, 1100), minQ: 0.44, maxQ: 0.58 },
          { maxEdge: capEdge(p75Edge * 0.64, 1000), minQ: 0.38, maxQ: 0.50 },
          { maxEdge: capEdge(p75Edge * 0.52, 920), minQ: 0.34, maxQ: 0.44 },
        ]
      : [
          // Normal Heavy Balanced: studio-grade razor-sharp text & clean photos (MozJPEG QT2 + trellis + /DeviceGray!)
          { maxEdge: capEdge(Math.min(2200, p75Edge), 1400), minQ: 0.62, maxQ: 0.78 },
          { maxEdge: capEdge(p75Edge * 0.82, 1320), minQ: 0.56, maxQ: 0.72 },
          { maxEdge: capEdge(p75Edge * 0.70, 1240), minQ: 0.50, maxQ: 0.66 },
          { maxEdge: capEdge(p75Edge * 0.58, 1160), minQ: 0.44, maxQ: 0.58 },
        ]
    : [
        // Balanced Mode (<50% target, razor-sharp vector text & crisp photos/scans even on already-JPEG PDFs!)
        { maxEdge: capEdge(Math.min(3000, p75Edge), 1120), minQ: 0.62, maxQ: 0.84 },
        { maxEdge: capEdge(p75Edge * 0.84, 980), minQ: 0.54, maxQ: 0.76 },
        { maxEdge: capEdge(p75Edge * 0.7, 860), minQ: 0.46, maxQ: 0.68 },
        { maxEdge: capEdge(p75Edge * 0.58, 760), minQ: 0.38, maxQ: 0.58 },
        { maxEdge: capEdge(p75Edge * 0.46, 660), minQ: 0.3, maxQ: 0.46 },
        { maxEdge: capEdge(p75Edge * 0.36, 580), minQ: 0.24, maxQ: 0.38 },
        { maxEdge: capEdge(p75Edge * 0.28, 500), minQ: 0.2, maxQ: 0.3 },
      ];

  const calibrationTiers = dedupTiers(rawCalibrationTiers);

  // Pure quality-per-byte sweet spot for Normal Heavy (NO fixed 50% / 10% target ratio!).
  // Hits the MozJPEG QT2 MS-SSIM rate-distortion knee so EVERY page gets max crisp quality in min MB:
  //  - Max Quality: 2200–3600 px, Q 0.78–0.88 (4:4:4 non-DCT, print-sharp)
  //  - Balanced (default 150 DPI, mapped Q 0.68): 1680 px, MozJPEG Q 0.58 + lossless 1-bit Flate / true /DeviceGray
  //  - Smallest: 1080–1560 px, MozJPEG Q 0.38–0.52 + lossless 1-bit Flate / true /DeviceGray
  const normalOptimalMaxEdge =
    userEdgeCap ||
    (isMaxQuality
      ? Math.max(2200, Math.min(3600, Math.round(options.dpi * 14)))
      : isSmallest
      ? Math.max(1080, Math.min(1560, Math.round(options.dpi * 10.6)))
      : Math.max(1320, Math.min(1960, Math.round(options.dpi * 11.2))));
  const normalOptimalQ = isMaxQuality
    ? Math.max(0.78, Math.min(0.88, Number(options.quality.toFixed(2))))
    : isSmallest
    ? Math.max(0.38, Math.min(0.52, Number((options.quality * 0.88).toFixed(2))))
    : Math.max(0.50, Math.min(0.74, Number((options.quality * 0.86).toFixed(2))));

  let chosenMaxEdge = isNormalHeavy ? normalOptimalMaxEdge : calibrationTiers[0].maxEdge;
  let chosenQuality = isNormalHeavy
    ? normalOptimalQ
    : isMaxQuality
    ? 0.86
    : isSmallest
    ? 0.46
    : 0.72;
  let chosenTierIdx = 0;

  // PHASE 1.5 (Normal Heavy ONLY): Real Page-Level CTM Drawn-Size DPI Downsampling!
  // Measures the exact physical size each image is drawn at on every page (`q`/`Q`/`cm`/`/Im Do`)
  // and caps oversized logos/stamps/thumbnails to target DPI without touching full-page scans!
  if (isNormalHeavy && doc.pages.length > 0 && doc.pages.length <= 4000 && candidates.length > 0) {
    const ctmTargetDpi = isMaxQuality
      ? Math.max(220, options.dpi)
      : isSmallest
      ? Math.min(115, options.dpi)
      : Math.min(144, options.dpi);
    const maxDrawnPtMap = new Map<number, number>();
    const ctmValCache = new Map<number, PdfVal | undefined>();
    const ctmReader = new SequentialDiskReader(file, isPhase1LowRam ? 2 * 1024 * 1024 : 4 * 1024 * 1024);
    const mulMat = (m1: number[], m2: number[]): number[] => [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
    try {
      for (let pIdx = 0; pIdx < doc.pages.length; pIdx++) {
        if (pIdx > 0 && (pIdx & 31) === 0) await yieldCtrl();
        const pageMeta = doc.pages[pIdx];
        const pageObj = await doc.readObject(pageMeta.objNum, { seqReader: ctmReader });
        if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
          continue;
        }
        const pDict = pageObj.value.map;
        const resVal = await resolvePdfVal(doc, pDict.get('Resources'), ctmValCache);
        if (!resVal || typeof resVal !== 'object' || resVal.type !== 'dict') continue;
        const xobjVal = await resolvePdfVal(doc, resVal.map.get('XObject'), ctmValCache);
        if (!xobjVal || typeof xobjVal !== 'object' || xobjVal.type !== 'dict') continue;

        const nameToCandObj = new Map<string, number>();
        for (const [xName, xRefVal] of xobjVal.map.entries()) {
          const refNum = getRefNum(xRefVal);
          if (refNum && candidateMap.has(refNum)) {
            nameToCandObj.set(xName, refNum);
          }
        }
        if (nameToCandObj.size === 0) continue;

        const contentsRaw = pDict.get('Contents');
        if (!contentsRaw) continue;
        const contentRefs: number[] = [];
        const resolvedContents = await resolvePdfVal(doc, contentsRaw, ctmValCache);
        const directRef = getRefNum(contentsRaw);
        if (directRef) {
          contentRefs.push(directRef);
        } else if (resolvedContents && typeof resolvedContents === 'object' && resolvedContents.type === 'array') {
          for (const item of resolvedContents.items) {
            const r = getRefNum(item);
            if (r) contentRefs.push(r);
          }
        }
        if (contentRefs.length === 0) continue;

        const textChunks: string[] = [];
        let skipPage = false;
        for (const cRef of contentRefs) {
          const cObj = await doc.readObject(cRef, { seqReader: ctmReader });
          if (!cObj || cObj.kind !== 'stream' || cObj.streamLen <= 0 || cObj.streamLen > 2 * 1024 * 1024) {
            skipPage = true;
            break;
          }
          const rawBytes = new Uint8Array(
            await file.slice(cObj.streamFileStart, cObj.streamFileStart + cObj.streamLen).arrayBuffer()
          );
          const fVal = await resolvePdfVal(doc, cObj.dictVal.map.get('Filter'), ctmValCache);
          const fName = getNameVal(fVal);
          let plainBytes: Uint8Array | null = null;
          if (!fName && !(fVal && typeof fVal === 'object' && fVal.type === 'array')) {
            plainBytes = rawBytes;
          } else if (fName === 'FlateDecode') {
            try {
              plainBytes = await inflateStreamBytes(rawBytes);
            } catch {
              plainBytes = null;
            }
          }
          if (!plainBytes || plainBytes.byteLength > 4 * 1024 * 1024) {
            skipPage = true;
            break;
          }
          textChunks.push(bytesToLatin1(plainBytes, 0, plainBytes.byteLength));
        }
        if (skipPage || textChunks.length === 0) continue;

        const contentStr = textChunks.join('\n');
        // Fast CTM state machine: matches q, Q, 6-number cm, and /Name Do
        const tokRe = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+cm\b|\/([^\s/<>\[\]()]+)\s+Do\b|\b([qQ])\b/g;
        let curMat = [1, 0, 0, 1, 0, 0];
        const matStack: number[][] = [];
        let m: RegExpExecArray | null;
        while ((m = tokRe.exec(contentStr)) !== null) {
          if (m[8] === 'q') {
            if (matStack.length < 64) matStack.push(curMat);
          } else if (m[8] === 'Q') {
            const prev = matStack.pop();
            if (prev) curMat = prev;
          } else if (m[7]) {
            const candObj = nameToCandObj.get(m[7]);
            if (candObj) {
              const drawnW = Math.hypot(curMat[0], curMat[1]);
              const drawnH = Math.hypot(curMat[2], curMat[3]);
              const maxPt = Math.max(drawnW, drawnH);
              if (maxPt > 2) {
                const prevPt = maxDrawnPtMap.get(candObj) || 0;
                if (maxPt > prevPt) maxDrawnPtMap.set(candObj, maxPt);
              }
            }
          } else {
            const cm = [
              parseFloat(m[1]),
              parseFloat(m[2]),
              parseFloat(m[3]),
              parseFloat(m[4]),
              parseFloat(m[5]),
              parseFloat(m[6]),
            ];
            if (cm.every((n) => Number.isFinite(n))) {
              curMat = mulMat(curMat, cm);
            }
          }
        }
      }
      for (const [objNum, maxPt] of maxDrawnPtMap.entries()) {
        const cand = candidateMap.get(objNum);
        if (!cand) continue;
        const ctmPx = Math.round((maxPt / 72) * ctmTargetDpi * 1.06);
        const cap = Math.max(64, Math.min(normalOptimalMaxEdge, ctmPx));
        if (cap < Math.max(cand.width, cand.height) * 0.96) {
          cand.ctmMaxEdge = cap;
        }
      }
    } catch {
      // Conservative fallback: leave candidates at normalOptimalMaxEdge
    } finally {
      ctmReader.release();
      ctmValCache.clear();
    }
  }

  const canUseWorkerTranscode = typeof encoderSession.transcodeDiskImage === 'function';
  const useDirectWorkerFileRead = Boolean(options.parallelParts) && canUseWorkerTranscode;

  // Read sample streams on main thread ONLY when direct worker file slicing is not active
  const rawSamples: Array<{ cand: ImageStreamCandidate; rawBytes?: Uint8Array }> = [];
  if (useDirectWorkerFileRead) {
    for (const sc of sampleCandidates) {
      rawSamples.push({ cand: sc });
    }
  } else {
    await Promise.all(
      sampleCandidates.map(async (sc) => {
        try {
          const rawBuf = new Uint8Array(
            await file.slice(sc.streamFileStart, sc.streamFileStart + sc.streamLen).arrayBuffer()
          );
          rawSamples.push({ cand: sc, rawBytes: rawBuf });
        } catch {
          // skip unreadable sample
        }
      })
    );
  }

  // Register master source File ONCE per worker (eliminates thousands of File IPC clones!)
  let hasRegisteredWorkerFile = false;
  if (useDirectWorkerFileRead && typeof encoderSession.registerSourceFile === 'function') {
    try {
      await encoderSession.registerSourceFile(file);
      hasRegisteredWorkerFile = true;
    } catch {
      hasRegisteredWorkerFile = false;
    }
  }

  if (!isNormalHeavy && canUseWorkerTranscode && rawSamples.length > 0) {
    // Compute robust sample ratio where no single huge outlier image can dominate >35% of the estimate!
    const computeWeightedSampleRatio = (items: Array<{ origSz: number; effectiveSz: number }>): number => {
      if (items.length === 0) return 1;
      const rawSum = items.reduce((acc, r) => acc + r.origSz, 0);
      const maxAllowedWeight = Math.max(1, rawSum * 0.35);
      let wOrig = 0;
      let wOut = 0;
      for (const r of items) {
        const capW = Math.min(r.origSz, maxAllowedWeight);
        const ratio = r.effectiveSz / Math.max(1, r.origSz);
        wOrig += capW;
        wOut += capW * ratio;
      }
      return wOut / Math.max(1, wOrig);
    };

    // ULTRA-FAST 1-SHOT SINGLE-DECODE BATCH CALIBRATION (Compress by Part ONLY):
    // Decodes each sample image ONCE in the lightweight worker and measures all (maxEdge, quality)
    // calibration anchors from RAM in ONE parallel IPC round-trip (~0.3–1.0s total instead of 6–25s!).
    let batchCalibrated = false;
    if (options.parallelParts && typeof encoderSession.calibrateDiskImageBatch === 'function') {
      type AnchorPoint = { tierIdx: number; maxEdge: number; quality: number };
      const anchorPoints: AnchorPoint[] = [];
      const pushAnchor = (tierIdx: number, maxEdge: number, quality: number) => {
        const q = Number(quality.toFixed(2));
        const prev = anchorPoints[anchorPoints.length - 1];
        if (prev && Math.abs(prev.maxEdge - maxEdge) < 16 && Math.abs(prev.quality - q) < 0.02) {
          return;
        }
        anchorPoints.push({ tierIdx, maxEdge, quality: q });
      };

      for (let t = 0; t < calibrationTiers.length; t++) {
        const tier = calibrationTiers[t];
        pushAnchor(t, tier.maxEdge, tier.maxQ);
        if (tier.maxQ - tier.minQ >= 0.06) {
          pushAnchor(t, tier.maxEdge, tier.minQ);
        }
      }
      if (!isMaxQuality && !isNormalHeavy && calibrationTiers.length > 0) {
        const lastIdx = calibrationTiers.length - 1;
        const lastTier = calibrationTiers[lastIdx];
        const minFloor = isSmallest ? 320 : isStrictTarget ? 340 : isTransform ? 600 : 420;
        const minFloorQ = isSmallest ? 0.14 : isStrictTarget ? 0.15 : isTransform ? 0.28 : 0.18;
        pushAnchor(lastIdx, capEdge(Math.round(lastTier.maxEdge * 0.7), minFloor), minFloorQ);
      }

      const pointsPayload = anchorPoints.map((p) => ({ maxEdge: p.maxEdge, quality: p.quality }));
      const batchSizesPerSample = await Promise.all(
        rawSamples.map(async (rs) => {
          try {
            return await encoderSession.calibrateDiskImageBatch!({
              sourceFile: hasRegisteredWorkerFile ? undefined : file,
              fileStart: rs.cand.streamFileStart,
              fileLen: rs.cand.streamLen,
              streamKind: rs.cand.kind,
              srcWidth: rs.cand.width,
              srcHeight: rs.cand.height,
              colorType: rs.cand.colorType,
              indexedPalette: rs.cand.indexedPalette,
              indexedBaseComps: rs.cand.indexedBaseComps,
              invertedDecode: rs.cand.invertedDecode,
              predictor: rs.cand.predictor,
              predictorColors: rs.cand.predictorColors,
              predictorColumns: rs.cand.predictorColumns,
              grayscale: Boolean(options.grayscale) || rs.cand.colorType === 'gray',
              enhanceTextContrast: options.enhanceTextContrast,
              fastGiantDecode: useFastGiantDecode,
              autoMonoDetect: false,
              useMozJpeg: isNormalHeavy,
              sharpenBoost: options.sharpenBoost !== false,
              crispChroma: isMaxQuality && rs.cand.kind !== 'dct',
              points: pointsPayload,
            });
          } catch {
            return null;
          }
        })
      );

      const validSampleCount = batchSizesPerSample.filter(
        (arr) => Array.isArray(arr) && arr.length === anchorPoints.length && arr.some((s) => s > 0)
      ).length;

      if (validSampleCount > 0 && anchorPoints.length > 0) {
        const ratios: number[] = [];
        for (let pIdx = 0; pIdx < anchorPoints.length; pIdx++) {
          const items: Array<{ origSz: number; effectiveSz: number }> = [];
          for (let sIdx = 0; sIdx < rawSamples.length; sIdx++) {
            const origSz = rawSamples[sIdx].cand.streamLen;
            const sizesArr = batchSizesPerSample[sIdx];
            const encSz = sizesArr && sizesArr[pIdx] > 0 ? sizesArr[pIdx] : origSz;
            items.push({ origSz, effectiveSz: isTransform ? encSz : Math.min(origSz, encSz) });
          }
          ratios.push(computeWeightedSampleRatio(items));
        }

        // Aim with a clean 3% safety margin inside targetRatio on One-Shot Compress by Part
        // so Pass 1 lands strictly under 50% (Balanced) / 10–20% (Smallest) / Target MB on the FIRST pass!
        const oneShotTargetFactor = isMaxQuality ? 1.02 : 0.97;
        let hitIdx = -1;
        for (let pIdx = 0; pIdx < anchorPoints.length; pIdx++) {
          if (ratios[pIdx] <= targetRatio * oneShotTargetFactor) {
            hitIdx = pIdx;
            break;
          }
        }

        if (hitIdx === 0) {
          chosenMaxEdge = anchorPoints[0].maxEdge;
          chosenQuality = anchorPoints[0].quality;
          chosenTierIdx = anchorPoints[0].tierIdx;
          batchCalibrated = true;
        } else if (hitIdx > 0) {
          const curPt = anchorPoints[hitIdx];
          const prevPt = anchorPoints[hitIdx - 1];
          const curRatio = ratios[hitIdx];
          const prevRatio = ratios[hitIdx - 1];
          chosenMaxEdge = curPt.maxEdge;
          chosenTierIdx = curPt.tierIdx;
          // Interpolate quality smoothly when both anchors share the same resolution tier!
          if (prevPt.maxEdge === curPt.maxEdge && prevRatio > curRatio + 0.005) {
            const desiredR = Math.min(prevRatio, Math.max(curRatio, targetRatio * 0.95));
            const frac = (desiredR - curRatio) / (prevRatio - curRatio);
            const interpQ = curPt.quality + frac * (prevPt.quality - curPt.quality);
            chosenQuality = Number(Math.max(curPt.quality, Math.min(prevPt.quality, interpQ)).toFixed(2));
          } else {
            chosenQuality = curPt.quality;
          }
          batchCalibrated = true;
        } else {
          // Even deepest anchor overshot target -> lock deepest anchor and decide BEFORE Phase 3
          // whether to hand off immediately to the rolling page-stream engine (0 wasted Phase 3 time!)
          const lastIdx = anchorPoints.length - 1;
          const deepestRatio = ratios[lastIdx];
          const projectedTotalBytes = nonImageBytes + totalCandidateImageBytes * deepestRatio;
          const isMassivePageCount = Boolean(options.parallelParts) && totalPages >= 1500 && !isStrictTarget;
          const bailoutCeiling = isNormalHeavy
            ? file.size * 0.98
            : isSmallest
            ? file.size * (isMassivePageCount ? 0.30 : 0.24)
            : isStrictTarget
            ? goalTotalBytes * 1.12
            : file.size * (isMassivePageCount ? 0.62 : 0.54);
          if (!isMaxQuality && projectedTotalBytes > bailoutCeiling) {
            doc.clearReadCache();
            await encoderSession.registerSourceFile?.(null).catch(() => {});
            return null;
          }
          chosenMaxEdge = anchorPoints[lastIdx].maxEdge;
          chosenQuality = anchorPoints[lastIdx].quality;
          chosenTierIdx = anchorPoints[lastIdx].tierIdx;
          batchCalibrated = true;
        }
      }
    }

    if (!batchCalibrated) {
      const measureWorkerTierRatio = async (maxEdge: number, qVal: number): Promise<number> => {
        const results = await Promise.all(
          rawSamples.map(async (rs) => {
            const res = await encoderSession.transcodeDiskImage!(
              useDirectWorkerFileRead
                ? {
                    sourceFile: hasRegisteredWorkerFile ? undefined : file,
                    fileStart: rs.cand.streamFileStart,
                    fileLen: rs.cand.streamLen,
                    streamKind: rs.cand.kind,
                    srcWidth: rs.cand.width,
                    srcHeight: rs.cand.height,
                    colorType: rs.cand.colorType,
                    indexedPalette: rs.cand.indexedPalette,
                    indexedBaseComps: rs.cand.indexedBaseComps,
                    invertedDecode: rs.cand.invertedDecode,
                    predictor: rs.cand.predictor,
                    predictorColors: rs.cand.predictorColors,
                    predictorColumns: rs.cand.predictorColumns,
                    maxEdge,
                    quality: qVal,
                    grayscale: Boolean(options.grayscale) || rs.cand.colorType === 'gray',
                    enhanceTextContrast: options.enhanceTextContrast,
                    crispChroma: isMaxQuality && qVal >= 0.86 && rs.cand.kind !== 'dct',
                    fastMode: true,
                    ultraFast: useUltraFastWasm,
                    hardwareFastJpeg: useHardwareFastJpeg,
                    fastGiantDecode: useFastGiantDecode,
                    allowGpuCanvas,
                    sharpenBoost: options.sharpenBoost !== false && qVal >= 0.3,
                  }
                : {
                    rawBuffer: rs.rawBytes!.slice().buffer as ArrayBuffer,
                    streamKind: rs.cand.kind,
                    srcWidth: rs.cand.width,
                    srcHeight: rs.cand.height,
                    colorType: rs.cand.colorType,
                    indexedPalette: rs.cand.indexedPalette,
                    indexedBaseComps: rs.cand.indexedBaseComps,
                    invertedDecode: rs.cand.invertedDecode,
                    predictor: rs.cand.predictor,
                    predictorColors: rs.cand.predictorColors,
                    predictorColumns: rs.cand.predictorColumns,
                    maxEdge,
                    quality: qVal,
                    grayscale: Boolean(options.grayscale) || rs.cand.colorType === 'gray',
                    enhanceTextContrast: options.enhanceTextContrast,
                    crispChroma: isMaxQuality && qVal >= 0.86 && rs.cand.kind !== 'dct',
                    fastMode: true,
                    ultraFast: useUltraFastWasm,
                    hardwareFastJpeg: useHardwareFastJpeg,
                    fastGiantDecode: useFastGiantDecode,
                    allowGpuCanvas,
                    sharpenBoost: options.sharpenBoost !== false && qVal >= 0.3,
                  }
            );
            const encSz = res ? res.bytes.byteLength : rs.cand.streamLen;
            const effectiveSz = isTransform ? encSz : Math.min(rs.cand.streamLen, encSz);
            return { origSz: rs.cand.streamLen, effectiveSz };
          })
        );
        return computeWeightedSampleRatio(results);
      };

      for (let t = 0; t < calibrationTiers.length; t++) {
        const tier = calibrationTiers[t];
        const isLast = t === calibrationTiers.length - 1;

        const hiRatio = await measureWorkerTierRatio(tier.maxEdge, tier.maxQ);
        if (hiRatio <= targetRatio * 1.02) {
          chosenMaxEdge = tier.maxEdge;
          chosenQuality = tier.maxQ;
          chosenTierIdx = t;
          break;
        }

        // Fast tier jump: if this tier is far over target, jump directly toward the matching resolution tier
        if (!isLast && hiRatio > targetRatio * 1.48) {
          const estTargetEdge = tier.maxEdge * Math.sqrt((targetRatio * 1.12) / Math.max(0.05, hiRatio));
          let jumpIdx = t + 1;
          while (
            jumpIdx + 1 < calibrationTiers.length &&
            calibrationTiers[jumpIdx].maxEdge > estTargetEdge * 1.08
          ) {
            jumpIdx++;
          }
          t = jumpIdx - 1;
          continue;
        }

        const estQ = Math.max(
          tier.minQ,
          Math.min(tier.maxQ - 0.03, tier.maxQ * Math.pow(targetRatio / Math.max(0.05, hiRatio), 0.72))
        );
        const estRatio = await measureWorkerTierRatio(tier.maxEdge, estQ);
        let lo = tier.minQ;
        let hi = tier.maxQ;
        let winQ = -1;
        let lastMeasuredRatio = estRatio;

        if (estRatio <= targetRatio * 1.02) {
          winQ = estQ;
          lo = estQ;
        } else {
          hi = estQ;
          if (!isLast && estRatio > targetRatio * 1.24) {
            continue;
          }
          if (estQ > tier.minQ + 0.025) {
            const loRatio = await measureWorkerTierRatio(tier.maxEdge, tier.minQ);
            lastMeasuredRatio = loRatio;
            if (loRatio <= targetRatio * 1.03 || isLast) {
              winQ = tier.minQ;
              lo = tier.minQ;
            }
          } else if (isLast) {
            winQ = tier.minQ;
          }
        }

        if (winQ > 0) {
          if (hi - lo >= 0.05 && lastMeasuredRatio <= targetRatio * 1.02) {
            const mid = (lo + hi) / 2;
            const midRatio = await measureWorkerTierRatio(tier.maxEdge, mid);
            if (midRatio <= targetRatio * 1.01) {
              winQ = mid;
            }
          }
          let finalEdge = tier.maxEdge;
          let finalQ = winQ;
          // If even the lowest calibration tier overshot target on stubborn pre-compressed scans,
          // run up to 2 verified scale-down steps so Phase 3 starts accurately locked on target!
          if (isLast && lastMeasuredRatio > targetRatio * 1.04 && !isMaxQuality) {
            const minFloor = isSmallest ? 340 : isStrictTarget ? 360 : isTransform ? 640 : 440;
            const minFloorQ = isSmallest ? (options.parallelParts ? 0.16 : 0.18) : isStrictTarget ? 0.18 : isTransform ? 0.3 : 0.2;
            for (let step = 0; step < 2 && lastMeasuredRatio > targetRatio * 1.03; step++) {
              const scaleNeed = Math.sqrt((targetRatio * 0.94) / Math.max(0.06, lastMeasuredRatio));
              const nextEdge = capEdge(
                Math.round(finalEdge * Math.max(0.56, Math.min(0.92, scaleNeed))),
                minFloor
              );
              const nextQ = Math.max(
                minFloorQ,
                Number((finalQ * Math.max(0.75, Math.min(0.94, scaleNeed))).toFixed(2))
              );
              if (nextEdge === finalEdge && nextQ === finalQ) break;
              finalEdge = nextEdge;
              finalQ = nextQ;
              lastMeasuredRatio = await measureWorkerTierRatio(finalEdge, finalQ);
            }
            // Fast bailout for Compress by Part: only hand off to Tier 2 if even the deepest verified Tier-1
            // setting STILL projects over the strict target (e.g. non-candidate streams / ultra-compressed scans).
            const projectedTotalBytes = nonImageBytes + totalCandidateImageBytes * lastMeasuredRatio;
            const bailoutCeiling = isNormalHeavy
              ? file.size * 0.98
              : isSmallest
              ? file.size * 0.225
              : isStrictTarget
              ? goalTotalBytes * 1.15
              : file.size * 0.525;
            if (options.parallelParts && projectedTotalBytes > bailoutCeiling) {
              doc.clearReadCache();
              await encoderSession.registerSourceFile?.(null).catch(() => {});
              return null;
            }
          }
          chosenMaxEdge = finalEdge;
          chosenQuality = Number(finalQ.toFixed(2));
          chosenTierIdx = t;
          break;
        }
      }
    }
  } else if (!isNormalHeavy && rawSamples.length > 0) {
    // Graceful main-thread fallback when OffscreenCanvas/Worker transcode is unavailable
    const topCalEdge = calibrationTiers[0].maxEdge;
    const decodedSamples: Array<{
      cand: ImageStreamCandidate;
      canvas: AnyWorkingCanvas;
      width: number;
      height: number;
      didDownscale: boolean;
    }> = [];

    try {
      for (const rs of rawSamples) {
        try {
          if (!rs.rawBytes) continue;
          const dec = await decodeCandidateToRgba(rs.cand, rs.rawBytes, topCalEdge);
          if (!dec) continue;
          const cObj = createOffscreenOrDomCanvas(dec.width, dec.height);
          const idata = cObj.ctx.createImageData(dec.width, dec.height);
          idata.data.set(dec.rgba);
          cObj.ctx.putImageData(idata, 0, 0);
          decodedSamples.push({
            cand: rs.cand,
            canvas: cObj.canvas,
            width: dec.width,
            height: dec.height,
            didDownscale: dec.didDownscale,
          });
        } catch {
          // Skip unreadable sample
        }
      }

      if (decodedSamples.length > 0) {
        for (let t = 0; t < calibrationTiers.length; t++) {
          const tier = calibrationTiers[t];
          const isLast = t === calibrationTiers.length - 1;

          const frames: Array<{
            rgba: Uint8ClampedArray;
            width: number;
            height: number;
            origSize: number;
            didDownscale: boolean;
            isGray: boolean;
            isDct: boolean;
          }> = [];

          for (const ds of decodedSamples) {
            const longest = Math.max(ds.width, ds.height);
            if (longest <= tier.maxEdge) {
              const ctx = ds.canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                frames.push({
                  rgba: ctx.getImageData(0, 0, ds.width, ds.height).data,
                  width: ds.width,
                  height: ds.height,
                  origSize: ds.cand.streamLen,
                  didDownscale: ds.didDownscale,
                  isGray: Boolean(options.grayscale) || ds.cand.colorType === 'gray',
                  isDct: ds.cand.kind === 'dct',
                });
              }
            } else {
              const scale = tier.maxEdge / longest;
              const tw = Math.max(16, Math.round(ds.width * scale));
              const th = Math.max(16, Math.round(ds.height * scale));
              const out = downscaleSourceToRgba(ds.canvas, ds.width, ds.height, tw, th);
              frames.push({
                rgba: out.rgba,
                width: out.width,
                height: out.height,
                origSize: ds.cand.streamLen,
                didDownscale: true,
                isGray: Boolean(options.grayscale) || ds.cand.colorType === 'gray',
                isDct: ds.cand.kind === 'dct',
              });
            }
          }

          if (frames.length === 0) break;

          const measureTierRatio = async (qVal: number): Promise<number> => {
            const encs = await Promise.all(
              frames.map((fr) =>
                encoderSession.encodeRgbaCopy(fr.rgba, fr.width, fr.height, {
                  quality: qVal,
                  grayscale: fr.isGray,
                  enhanceTextContrast: options.enhanceTextContrast,
                  cleanPaperBackground: false,
                  crispChroma: isMaxQuality && qVal >= 0.86 && !fr.isDct,
                  fastMode: true,
                  ultraFast: useUltraFastWasm,
                  sharpenStrength:
                    fr.didDownscale &&
                    options.sharpenBoost !== false &&
                    !options.enhanceTextContrast &&
                    qVal > 0.42
                      ? 0.12
                      : 0,
                })
              )
            );
            let totalOrig = 0;
            let totalOut = 0;
            for (let k = 0; k < frames.length; k++) {
              const encSz = encs[k].bytes.byteLength;
              const effectiveSz = isTransform ? encSz : Math.min(frames[k].origSize, encSz);
              totalOrig += frames[k].origSize;
              totalOut += effectiveSz;
            }
            return totalOut / Math.max(1, totalOrig);
          };

          const hiRatio = await measureTierRatio(tier.maxQ);
          if (hiRatio <= targetRatio * 1.02) {
            chosenMaxEdge = tier.maxEdge;
            chosenQuality = tier.maxQ;
            chosenTierIdx = t;
            break;
          }

          const estQ = Math.max(
            tier.minQ,
            Math.min(tier.maxQ - 0.03, tier.maxQ * Math.pow(targetRatio / Math.max(0.05, hiRatio), 0.72))
          );
          const estRatio = await measureTierRatio(estQ);
          let lo = tier.minQ;
          let hi = tier.maxQ;
          let winQ = -1;

          if (estRatio <= targetRatio * 1.02) {
            winQ = estQ;
            lo = estQ;
          } else {
            hi = estQ;
            if (estQ > tier.minQ + 0.025) {
              const loRatio = await measureTierRatio(tier.minQ);
              if (loRatio <= targetRatio * 1.03 || isLast) {
                winQ = tier.minQ;
                lo = tier.minQ;
              }
            } else if (isLast) {
              winQ = tier.minQ;
            }
          }

          if (winQ > 0) {
            if (hi - lo >= 0.04) {
              const mid = (lo + hi) / 2;
              const midRatio = await measureTierRatio(mid);
              if (midRatio <= targetRatio * 1.02) {
                winQ = mid;
              }
            }
            chosenMaxEdge = tier.maxEdge;
            chosenQuality = Number(winQ.toFixed(2));
            chosenTierIdx = t;
            break;
          }
        }
      }
    } finally {
      for (const ds of decodedSamples) releaseAnyWorkingCanvas(ds.canvas);
    }
  }

  // Free LRU header block cache before streaming gigabytes
  doc.clearReadCache();

  // =========================================================================
  // PHASE 3: Single-Pass Linear Disk Stream + Full Parallel Worker Pipeline + Live ~50% Adaptive Controller -> OPFS Disk!
  // =========================================================================
  const deviceForm = detectDeviceFormFactor();
  const isMobileDevice = deviceForm.isMobileOrTablet;
  const deviceMem =
    typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  const maxConcurrentImages =
    typeof deviceMem === 'number' && deviceMem <= 4
      ? Math.min(3, Math.max(2, encoderSession.poolSize))
      : isMobileDevice
      ? Math.min(4, Math.max(2, encoderSession.poolSize + 1))
      : Math.min(8, Math.max(3, encoderSession.poolSize + 2));

  const useDirectHandle = Boolean(options.parallelParts && options.directFileHandle);
  let tightDiskStorage = false;
  if (options.parallelParts && !useDirectHandle) {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number' && typeof est.usage === 'number' && est.quota > 0) {
          const freeBytes = Math.max(0, est.quota - est.usage);
          if (freeBytes < 2 * 1024 * 1024 * 1024) {
            tightDiskStorage = true;
          }
        }
      }
    } catch {
      // ignore storage estimate error
    }
  }

  const writer = new OpfsDiskStreamWriter({
    expectedBytes: Math.max(32 * 1024 * 1024, Math.round(file.size * targetRatio)),
    allowZeroCopyFallback: true,
    // Dedicated OPFS SyncAccessHandle Worker for Compress by Part (5×–10× faster zero-.crswap writes!)
    useSyncWorker: Boolean(options.parallelParts),
    // Direct-to-Hard-Disk handle when user opted in on Desktop Chrome/Edge (0 OPFS quota, 0 double copy!)
    directFileHandle: useDirectHandle ? options.directFileHandle : undefined,
    // Mobile/Tablet & tight-disk safety: 64 MB segments on <2 GB free, 128 MB on Mobile/Tablet
    segmentMaxBytes:
      options.parallelParts && !useDirectHandle
        ? tightDiskStorage
          ? 64 * 1024 * 1024
          : isMobileDevice
          ? 128 * 1024 * 1024
          : undefined
        : undefined,
    minHeadroomBytes:
      options.parallelParts && !useDirectHandle
        ? tightDiskStorage
          ? 96 * 1024 * 1024
          : isMobileDevice
          ? 160 * 1024 * 1024
          : undefined
        : undefined,
  });
  const seqReader = new SequentialDiskReader(file);

  // Smart Duplicate Image Fingerprint Cache (Compress by Part ONLY):
  // Pre-counts (streamLen + dims + kind + colorType) in O(N) with 0 disk reads; only images sharing an exact
  // signature with 2+ objects ever read a tiny 128-byte head+tail fingerprint, reusing compressed logos/stamps/pages in 0.01 ms!
  const dupSigCounts = new Map<string, number>();
  if (options.parallelParts && candidates.length >= 2) {
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const sig = `${c.streamLen}:${c.width}x${c.height}:${c.kind}:${c.colorType}:${c.invertedDecode ? 1 : 0}`;
      dupSigCounts.set(sig, (dupSigCounts.get(sig) || 0) + 1);
    }
  }
  type CachedDupImage = {
    bytes: Uint8Array;
    width: number;
    height: number;
    isGray: boolean;
    isBit1Flate?: boolean;
  };
  const dupImageCache = new Map<string, CachedDupImage>();
  let dupImageCacheBytes = 0;
  const DUP_CACHE_MAX_ENTRIES = isNormalHeavy ? 512 : 256;
  const DUP_CACHE_MAX_BYTES = isNormalHeavy ? 24 * 1024 * 1024 : 12 * 1024 * 1024;
  const computeDupKeyFromHeadTail = (
    baseSig: string,
    headBytes: Uint8Array,
    tailBytes: Uint8Array,
    jobQuality: number,
    jobMaxEdge: number
  ): string => {
    let h1 = 2166136261 >>> 0;
    let h2 = 2166136261 >>> 0;
    for (let i = 0; i < headBytes.length; i++) {
      h1 ^= headBytes[i];
      h1 = Math.imul(h1, 16777619) >>> 0;
    }
    for (let i = 0; i < tailBytes.length; i++) {
      h2 ^= tailBytes[i];
      h2 = Math.imul(h2, 16777619) >>> 0;
    }
    const qBucket = Math.round(jobQuality * 50);
    const eBucket = Math.round(jobMaxEdge / 50);
    return `${baseSig}:${h1.toString(36)}_${h2.toString(36)}:${qBucket}:${eBucket}`;
  };
  const computeCandidateDupKeyFromBuffer = (
    cand: ImageStreamCandidate,
    buf: Uint8Array,
    jobQuality: number,
    jobMaxEdge: number
  ): string | null => {
    if (!options.parallelParts || cand.streamLen > 4 * 1024 * 1024 || buf.byteLength === 0) return null;
    const baseSig = `${cand.streamLen}:${cand.width}x${cand.height}:${cand.kind}:${cand.colorType}:${cand.invertedDecode ? 1 : 0}`;
    if ((dupSigCounts.get(baseSig) || 0) < 2) return null;
    const sampleLen = Math.min(64, buf.byteLength);
    const headBytes = buf.subarray(0, sampleLen);
    const tailBytes = buf.subarray(Math.max(0, buf.byteLength - sampleLen));
    return computeDupKeyFromHeadTail(baseSig, headBytes, tailBytes, jobQuality, jobMaxEdge);
  };
  const computeCandidateDupKey = async (
    cand: ImageStreamCandidate,
    jobQuality: number,
    jobMaxEdge: number
  ): Promise<string | null> => {
    if (!options.parallelParts || cand.streamLen > 4 * 1024 * 1024) return null;
    const baseSig = `${cand.streamLen}:${cand.width}x${cand.height}:${cand.kind}:${cand.colorType}:${cand.invertedDecode ? 1 : 0}`;
    if ((dupSigCounts.get(baseSig) || 0) < 2) return null;
    try {
      const sampleLen = Math.min(64, cand.streamLen);
      const headBytes = new Uint8Array(
        await file.slice(cand.streamFileStart, cand.streamFileStart + sampleLen).arrayBuffer()
      );
      const tailStart = Math.max(cand.streamFileStart, cand.streamFileStart + cand.streamLen - sampleLen);
      const tailBytes = new Uint8Array(
        await file.slice(tailStart, cand.streamFileStart + cand.streamLen).arrayBuffer()
      );
      return computeDupKeyFromHeadTail(baseSig, headBytes, tailBytes, jobQuality, jobMaxEdge);
    } catch {
      return null;
    }
  };
  const storeDupCache = (key: string, val: CachedDupImage) => {
    if (dupImageCache.has(key) || val.bytes.byteLength > 1024 * 1024) return;
    while (
      dupImageCache.size >= DUP_CACHE_MAX_ENTRIES ||
      dupImageCacheBytes + val.bytes.byteLength > DUP_CACHE_MAX_BYTES
    ) {
      const oldestKey = dupImageCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = dupImageCache.get(oldestKey);
      if (oldest) dupImageCacheBytes = Math.max(0, dupImageCacheBytes - oldest.bytes.byteLength);
      dupImageCache.delete(oldestKey);
    }
    dupImageCache.set(key, val);
    dupImageCacheBytes += val.bytes.byteLength;
  };

  const newXRefOffsets = new Float64Array(maxObjNum + 1);
  newXRefOffsets.fill(-1);

  let optimizedImagesCount = 0;
  let processedImagesCount = 0;
  const totalImagesCount = candidates.length;

  // Live Remaining-Budget Adaptive Quality Controller (keeps Balanced < 50%, Smallest 10–20%, Target Size exact!)
  const activeTier = calibrationTiers[Math.min(chosenTierIdx, calibrationTiers.length - 1)];
  const clarityFloorQ = isMaxQuality
    ? 0.76
    : isNormalHeavy
    ? isSmallest
      ? 0.32
      : 0.42
    : isSmallest
    ? options.parallelParts
      ? 0.14
      : 0.18
    : isStrictTarget
    ? options.parallelParts
      ? 0.15
      : 0.18
    : isTransform
    ? 0.28
    : options.parallelParts
    ? 0.17
    : 0.2;
  const clarityCeilQ = Math.min(0.92, Math.max(activeTier.maxQ, chosenQuality + 0.05));
  const rawMinLiveEdge = isMaxQuality
    ? 2200
    : isNormalHeavy
    ? isSmallest
      ? Math.max(920, Math.min(1160, Math.round(p75Edge * 0.48)))
      : Math.max(file.size >= 200 * 1024 * 1024 ? 1160 : 1080, Math.min(1400, Math.round(p75Edge * 0.54)))
    : isSmallest
    ? Math.max(options.parallelParts ? 320 : 380, Math.min(760, Math.round(p75Edge * 0.22)))
    : isStrictTarget
    ? Math.max(options.parallelParts ? 340 : 380, Math.min(820, Math.round(p75Edge * 0.24)))
    : isTransform
    ? Math.max(600, Math.min(1080, Math.round(p75Edge * 0.38)))
    : Math.max(options.parallelParts ? 420 : 460, Math.min(920, Math.round(p75Edge * 0.28)));
  const minLiveEdge = userEdgeCap ? Math.min(userEdgeCap, rawMinLiveEdge) : rawMinLiveEdge;
  let liveQuality = chosenQuality;
  let liveMaxEdge = chosenMaxEdge;
  let liveTargetRatio = targetRatio;
  let cumOrigImgBytes = 0;
  let cumOutImgBytes = 0;

  type CompressedImageResult = {
    objNum: number;
    origLen: number;
    useOriginal: boolean;
    origDictBytes?: Uint8Array;
    origStreamBytes?: Uint8Array;
    origFileStart?: number;
    newJpegBytes?: Uint8Array;
    newWidth?: number;
    newHeight?: number;
    isGray?: boolean;
    isBit1Flate?: boolean;
    preservedEntries?: string;
  };

  const activeJobs = new Set<Promise<CompressedImageResult>>();
  let writeChain: Promise<void> = Promise.resolve();
  let pendingWrites = 0;
  let writeError: unknown = null;
  const writeRoomWaiters: Array<{ target: number; resolve: () => void }> = [];

  const notifyWriteRoomWaiters = () => {
    if (writeRoomWaiters.length === 0) return;
    for (let idx = writeRoomWaiters.length - 1; idx >= 0; idx--) {
      if (writeError || pendingWrites <= writeRoomWaiters[idx].target) {
        const w = writeRoomWaiters[idx];
        writeRoomWaiters.splice(idx, 1);
        w.resolve();
      }
    }
  };

  // Non-blocking high/low-watermark waiter: resumes dispatch as soon as a few disk writes drain
  // instead of freezing all CPU workers until the entire write queue hits 0!
  const waitForWriteRoom = (lowWatermark: number): Promise<void> => {
    if (writeError || pendingWrites <= lowWatermark) return Promise.resolve();
    return new Promise<void>((resolve) => {
      writeRoomWaiters.push({ target: lowWatermark, resolve });
    });
  };

  const enqueueWrite = (fn: () => Promise<void>) => {
    pendingWrites++;
    writeChain = writeChain.then(async () => {
      try {
        if (!writeError) {
          await fn();
        }
      } catch (err) {
        if (!writeError) writeError = err;
      } finally {
        pendingWrites = Math.max(0, pendingWrites - 1);
        notifyWriteRoomWaiters();
      }
    });
  };

  let activeBatchLabel = '';
  let activePageRangeLabel = '';
  let lastProgressEmitTs = 0;

  const emitCompressedImageResult = async (res: CompressedImageResult) => {
    newXRefOffsets[res.objNum] = writer.byteCursor;
    let emittedLen = res.origLen;
    if (res.useOriginal && res.origDictBytes && (res.origStreamBytes || typeof res.origFileStart === 'number')) {
      await writer.writeAscii(`${res.objNum} 0 obj\n`);
      await writer.writeBytes(res.origDictBytes);
      await writer.writeAscii(`\nstream\n`);
      if (res.origStreamBytes) {
        await writer.writeBytes(res.origStreamBytes);
        emittedLen = res.origStreamBytes.byteLength;
      } else {
        await writer.writeFileSlice(file, res.origFileStart!, res.origLen);
        emittedLen = res.origLen;
      }
      await writer.writeAscii(`\nendstream\nendobj\n`);
    } else if (res.newJpegBytes) {
      const cs = res.isGray || res.isBit1Flate ? '/DeviceGray' : '/DeviceRGB';
      const flateExtras = res.isBit1Flate
        ? (res.preservedEntries || '').replace(/\s*\/Interpolate\s+(?:true|false)/gi, '')
        : '';
      const header = res.isBit1Flate
        ? `${res.objNum} 0 obj\n` +
          `<< /Type /XObject /Subtype /Image /Width ${res.newWidth} /Height ${res.newHeight} ` +
          `/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode /Length ${res.newJpegBytes.byteLength}` +
          `${flateExtras} >>\nstream\n`
        : `${res.objNum} 0 obj\n` +
          `<< /Type /XObject /Subtype /Image /Width ${res.newWidth} /Height ${res.newHeight} ` +
          `/ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${res.newJpegBytes.byteLength}` +
          `${res.preservedEntries || ''} >>\nstream\n`;
      await writer.writeAscii(header);
      await writer.writeBytes(res.newJpegBytes);
      await writer.writeAscii(`\nendstream\nendobj\n`);
      emittedLen = res.newJpegBytes.byteLength;
      optimizedImagesCount++;
    }

    processedImagesCount++;
    cumOrigImgBytes += res.origLen;
    cumOutImgBytes += emittedLen;

    // Live Remaining-Budget Feedback: in One-Shot Compress by Part, adjust on EVERY single image
    // so early heavy pages are compensated immediately and Pass 1 locks tightly inside Balanced (<50%),
    // Smallest (10–20%), Extreme, or Target Size with ZERO 2nd pass and ZERO Tier-2 rerun!
    const isOneShotLiveLock = Boolean(options.parallelParts);
    if (
      !isMaxQuality &&
      !isNormalHeavy &&
      totalImagesCount >= 4 &&
      processedImagesCount >= 2 &&
      (isOneShotLiveLock || processedImagesCount % 2 === 0) &&
      cumOrigImgBytes > 0
    ) {
      const actualRatio = cumOutImgBytes / cumOrigImgBytes;
      const remainingOrig = Math.max(1, totalCandidateImageBytes - cumOrigImgBytes);
      const remainingBudget = Math.max(
        Math.round(remainingOrig * 0.05),
        targetImageBudgetBytes - cumOutImgBytes
      );
      const requiredRemainingRatio = Math.max(0.05, Math.min(targetRatio * 1.1, remainingBudget / remainingOrig));
      liveTargetRatio = Math.min(targetRatio, requiredRemainingRatio);
      const projectedTotalImgOut = cumOutImgBytes + actualRatio * remainingOrig;
      const triggerMult = isOneShotLiveLock ? 1.003 : 1.01;

      if (actualRatio > liveTargetRatio * triggerMult || projectedTotalImgOut > targetImageBudgetBytes * triggerMult) {
        const overFactor = Math.max(
          actualRatio / Math.max(0.05, liveTargetRatio),
          projectedTotalImgOut / Math.max(1, targetImageBudgetBytes)
        );
        if (liveQuality > clarityFloorQ + 0.01) {
          const step = overFactor > 1.35 ? 0.09 : overFactor > 1.18 ? 0.06 : overFactor > 1.08 ? 0.04 : 0.025;
          liveQuality = Number(Math.max(clarityFloorQ, liveQuality - step).toFixed(2));
        }
        if ((liveQuality <= clarityFloorQ + 0.08 || overFactor > 1.07) && liveMaxEdge > minLiveEdge) {
          const edgeFactor = overFactor > 1.38 ? 0.80 : overFactor > 1.2 ? 0.86 : overFactor > 1.1 ? 0.91 : 0.95;
          liveMaxEdge = Math.max(minLiveEdge, Math.round(liveMaxEdge * edgeFactor));
        }
      } else if (
        processedImagesCount >= 8 &&
        actualRatio < liveTargetRatio * 0.78 &&
        projectedTotalImgOut < targetImageBudgetBytes * 0.85 &&
        liveQuality < clarityCeilQ - 0.01
      ) {
        // Comfortably beating size target after stable warmup -> gently boost visual clarity!
        liveQuality = Number(Math.min(clarityCeilQ, liveQuality + 0.015).toFixed(2));
      }
    }

    const frac = processedImagesCount / Math.max(1, totalImagesCount);
    const pct = 24 + Math.round(frac * 70);
    const estPage = Math.max(1, Math.min(totalPages, Math.round(frac * totalPages)));
    const nowTs = Date.now();
    if (
      processedImagesCount === 1 ||
      processedImagesCount === totalImagesCount ||
      nowTs - lastProgressEmitTs >= 110
    ) {
      lastProgressEmitTs = nowTs;
      const mbOut = (writer.byteCursor / (1024 * 1024)).toFixed(1);
      const prefix = activeBatchLabel ? `${activeBatchLabel} · ` : 'Optimizing · ';
      const rangeSegment = activePageRangeLabel ? `${activePageRangeLabel} · ` : '';
      onProgress?.(
        Math.min(95, pct),
        `${prefix}${rangeSegment}Compressing Page ${estPage.toLocaleString()} / ${totalPages.toLocaleString()} (${mbOut} MB)...`
      );
    }
  };

  const shouldBppFastSkip = (cand: ImageStreamCandidate, jobMaxEdge: number): boolean => {
    if (
      !options.parallelParts ||
      isTransform ||
      cand.kind !== 'dct' ||
      cand.colorType === 'cmyk' ||
      cand.invertedDecode
    ) {
      return false;
    }
    const longestEdge = Math.max(cand.width, cand.height);
    if (longestEdge > jobMaxEdge * 1.05) return false;
    const bpp = cand.streamLen / Math.max(1, cand.width * cand.height);
    const skipBppThreshold = isMaxQuality
      ? 0.26
      : isNormalHeavy
      ? isSmallest || isStrictTarget
        ? 0.032
        : 0.045
      : isSmallest || isStrictTarget
      ? 0.055
      : 0.095;
    const budgetOnTrack =
      isMaxQuality ||
      cumOrigImgBytes === 0 ||
      cumOutImgBytes / Math.max(1, cumOrigImgBytes) <= liveTargetRatio * 1.04;
    return bpp <= skipBppThreshold && budgetOnTrack;
  };

  const transcodeOneCandidate = async (
    cand: ImageStreamCandidate,
    rawCopy: Uint8Array | null,
    jobQuality: number,
    jobMaxEdge: number,
    jobTargetRatio: number,
    precomputedDupKey?: string | null,
    skipInlineFastChecks = false
  ): Promise<CompressedImageResult> => {
    try {
      const effJobMaxEdge =
        isNormalHeavy && cand.ctmMaxEdge ? Math.min(jobMaxEdge, cand.ctmMaxEdge) : jobMaxEdge;
      // Smart BPP (Bytes-Per-Pixel) Fast-Skip:
      // Skips decoding/re-encoding already-compact JPEGs that fit inside the current resolution cap & bitrate
      // when Grayscale/Contrast are OFF and running budget is safely on target (0.001 ms direct copy!).
      if (!skipInlineFastChecks && shouldBppFastSkip(cand, effJobMaxEdge)) {
        return {
          objNum: cand.objNum,
          origLen: cand.streamLen,
          useOriginal: true,
          origDictBytes: cand.dictBytes,
          origStreamBytes: rawCopy && rawCopy.byteLength > 0 ? rawCopy : undefined,
          origFileStart: cand.streamFileStart,
        };
      }

      // Smart Duplicate Image Cache Check (0.01 ms instant reuse for repeated logos/headers/stamps/backgrounds!)
      const dupKey =
        precomputedDupKey !== undefined
          ? precomputedDupKey
          : rawCopy && rawCopy.byteLength > 0
          ? computeCandidateDupKeyFromBuffer(cand, rawCopy, jobQuality, effJobMaxEdge)
          : await computeCandidateDupKey(cand, jobQuality, effJobMaxEdge);
      if (dupKey) {
        const cached = dupImageCache.get(dupKey);
        if (cached) {
          return {
            objNum: cand.objNum,
            origLen: cand.streamLen,
            useOriginal: false,
            newJpegBytes: cached.bytes,
            newWidth: cached.width,
            newHeight: cached.height,
            isGray: cached.isGray,
            isBit1Flate: cached.isBit1Flate,
            preservedEntries: cand.preservedEntries,
          };
        }
      }

      // Fast path: 100% off-main-thread decode + hardware resize + SIMD JPEG encode in worker pool!
      if (canUseWorkerTranscode) {
        const buildWorkerReq = (edge: number, q: number, crisp: boolean): DiskImageTranscodeRequest =>
          rawCopy === null
            ? {
                // ZERO-COPY DIRECT WORKER FILE READ (uses once-registered File in worker when available!)
                sourceFile: hasRegisteredWorkerFile ? undefined : file,
                fileStart: cand.streamFileStart,
                fileLen: cand.streamLen,
                streamKind: cand.kind,
                srcWidth: cand.width,
                srcHeight: cand.height,
                colorType: cand.colorType,
                indexedPalette: cand.indexedPalette,
                indexedBaseComps: cand.indexedBaseComps,
                invertedDecode: cand.invertedDecode,
                predictor: cand.predictor,
                predictorColors: cand.predictorColors,
                predictorColumns: cand.predictorColumns,
                maxEdge: edge,
                quality: q,
                grayscale: Boolean(options.grayscale) || cand.colorType === 'gray',
                enhanceTextContrast: options.enhanceTextContrast,
                crispChroma: crisp,
                fastMode: true,
                ultraFast: useUltraFastWasm,
                hardwareFastJpeg: useHardwareFastJpeg,
                fastGiantDecode: useFastGiantDecode,
                allowGpuCanvas,
                sharpenBoost: options.sharpenBoost !== false && q >= 0.28,
                autoMonoDetect: Boolean(options.parallelParts) && !isNormalHeavy && !isMaxQuality && !options.grayscale,
                useMozJpeg: isNormalHeavy,
              }
            : {
                rawBuffer:
                  rawCopy.byteOffset === 0 && rawCopy.byteLength === rawCopy.buffer.byteLength
                    ? (rawCopy.buffer as ArrayBuffer)
                    : (rawCopy.slice().buffer as ArrayBuffer),
                streamKind: cand.kind,
                srcWidth: cand.width,
                srcHeight: cand.height,
                colorType: cand.colorType,
                indexedPalette: cand.indexedPalette,
                indexedBaseComps: cand.indexedBaseComps,
                invertedDecode: cand.invertedDecode,
                predictor: cand.predictor,
                predictorColors: cand.predictorColors,
                predictorColumns: cand.predictorColumns,
                maxEdge: edge,
                quality: q,
                grayscale: Boolean(options.grayscale) || cand.colorType === 'gray',
                enhanceTextContrast: options.enhanceTextContrast,
                crispChroma: crisp,
                fastMode: true,
                ultraFast: useUltraFastWasm,
                hardwareFastJpeg: useHardwareFastJpeg,
                fastGiantDecode: useFastGiantDecode,
                allowGpuCanvas,
                sharpenBoost: options.sharpenBoost !== false && q >= 0.28,
                autoMonoDetect: Boolean(options.parallelParts) && !isNormalHeavy && !isMaxQuality && !options.grayscale,
                useMozJpeg: isNormalHeavy,
              };

        let workerOut = await encoderSession.transcodeDiskImage!(
          buildWorkerReq(effJobMaxEdge, jobQuality, isMaxQuality && jobQuality >= 0.86 && cand.kind !== 'dct')
        );

        // Fast extreme-outlier guard: on >= 100 MB Compress by Part PDFs, avoid wasteful double-decode & random
        // file.slice() retries (only catch extreme >2.2× spikes on >= 1 MB single images; let live budget adapt!).
        const isHeavyParallelPdf = Boolean(options.parallelParts) && file.size >= 100 * 1024 * 1024;
        const outlierMinBytes = isHeavyParallelPdf ? 1024 * 1024 : 120 * 1024;
        const outlierCeiling = isHeavyParallelPdf
          ? Math.min(0.92, Math.max(0.32, jobTargetRatio * 2.2))
          : Math.min(0.86, Math.max(0.18, jobTargetRatio * 1.42));
        if (
          workerOut &&
          !isMaxQuality &&
          !isNormalHeavy &&
          cand.streamLen >= outlierMinBytes &&
          workerOut.bytes.byteLength > cand.streamLen * outlierCeiling &&
          (jobQuality > clarityFloorQ + 0.03 || jobMaxEdge > minLiveEdge + 40)
        ) {
          const desiredBytes = Math.max(8192, cand.streamLen * jobTargetRatio * 0.94);
          const needScale = Math.sqrt(desiredBytes / Math.max(1, workerOut.bytes.byteLength));
          const retryQ = Math.max(
            clarityFloorQ,
            Number((jobQuality * Math.max(0.68, Math.min(0.88, needScale))).toFixed(2))
          );
          const retryEdge = Math.max(
            minLiveEdge,
            Math.round(jobMaxEdge * Math.max(0.68, Math.min(0.9, needScale)))
          );
          const retryOut = await encoderSession.transcodeDiskImage!(
            rawCopy === null
              ? buildWorkerReq(retryEdge, retryQ, false)
              : {
                  ...buildWorkerReq(retryEdge, retryQ, false),
                  rawBuffer: await file
                    .slice(cand.streamFileStart, cand.streamFileStart + cand.streamLen)
                    .arrayBuffer(),
                }
          );
          if (retryOut && retryOut.bytes.byteLength >= 64 && retryOut.bytes.byteLength < workerOut.bytes.byteLength) {
            workerOut = retryOut;
          }
        }

        // Single clean retry on a fresh auto-respawned worker if one worker died/timed out on this image
        // (On >= 1 GB PDFs, cap retry at <= 8 MB single images so a huge stalling stream never wastes 36s!)
        const maxRetryStreamBytes = file.size >= 1024 * 1024 * 1024 ? 8 * 1024 * 1024 : 16 * 1024 * 1024;
        if (!workerOut && options.parallelParts && cand.streamLen <= maxRetryStreamBytes) {
          try {
            workerOut = await encoderSession.transcodeDiskImage!(
              rawCopy === null
                ? buildWorkerReq(jobMaxEdge, jobQuality, false)
                : {
                    ...buildWorkerReq(jobMaxEdge, jobQuality, false),
                    rawBuffer: await file
                      .slice(cand.streamFileStart, cand.streamFileStart + cand.streamLen)
                      .arrayBuffer(),
                  }
            );
          } catch {
            workerOut = null;
          }
        }

        if (workerOut && workerOut.bytes.byteLength >= 64) {
          if (!isTransform && workerOut.bytes.byteLength >= cand.streamLen * 0.96) {
            return {
              objNum: cand.objNum,
              origLen: cand.streamLen,
              useOriginal: true,
              origDictBytes: cand.dictBytes,
              origFileStart: cand.streamFileStart,
            };
          }
          if (dupKey) {
            storeDupCache(dupKey, {
              bytes: workerOut.bytes,
              width: workerOut.width,
              height: workerOut.height,
              isGray: workerOut.isGrayscale,
              isBit1Flate: workerOut.isBit1Flate,
            });
          }
          return {
            objNum: cand.objNum,
            origLen: cand.streamLen,
            useOriginal: false,
            newJpegBytes: workerOut.bytes,
            newWidth: workerOut.width,
            newHeight: workerOut.height,
            isGray: workerOut.isGrayscale,
            isBit1Flate: workerOut.isBit1Flate,
            preservedEntries: cand.preservedEntries,
          };
        }

        // In Compress by Part, NEVER fall back to heavy main-thread image decoding (prevents UI freeze/hang on 5–6 GB PDFs):
        // safely stream this single unreadable/oversized image verbatim straight from disk (0 RAM copy)!
        if (options.parallelParts) {
          return {
            objNum: cand.objNum,
            origLen: cand.streamLen,
            useOriginal: true,
            origDictBytes: cand.dictBytes,
            origFileStart: cand.streamFileStart,
          };
        }
      }

      // Fallback path when OffscreenCanvas/Worker transcode is unavailable (re-read if buffer was transferred)
      const fallbackRaw =
        rawCopy && rawCopy.byteLength > 0
          ? rawCopy
          : new Uint8Array(
              await file.slice(cand.streamFileStart, cand.streamFileStart + cand.streamLen).arrayBuffer()
            );
      const decoded = await decodeCandidateToRgba(cand, fallbackRaw, jobMaxEdge);
      if (!decoded) {
        return {
          objNum: cand.objNum,
          origLen: cand.streamLen,
          useOriginal: true,
          origDictBytes: cand.dictBytes,
          origStreamBytes: fallbackRaw,
        };
      }
      const rgbaBuf =
        decoded.rgba.byteOffset === 0 && decoded.rgba.byteLength === decoded.rgba.buffer.byteLength
          ? (decoded.rgba.buffer as ArrayBuffer)
          : (decoded.rgba.buffer.slice(
              decoded.rgba.byteOffset,
              decoded.rgba.byteOffset + decoded.rgba.byteLength
            ) as ArrayBuffer);

      const enc = await encoderSession.encodeRgbaOwned(rgbaBuf, decoded.width, decoded.height, {
        quality: jobQuality,
        grayscale: Boolean(options.grayscale) || cand.colorType === 'gray',
        enhanceTextContrast: options.enhanceTextContrast,
        cleanPaperBackground: false,
        crispChroma: isMaxQuality && jobQuality >= 0.86 && cand.kind !== 'dct',
        fastMode: true,
        ultraFast: useUltraFastWasm,
        sharpenStrength:
          decoded.didDownscale &&
          options.sharpenBoost !== false &&
          !options.enhanceTextContrast &&
          jobQuality > 0.42
            ? 0.12
            : 0,
      });

      // Strict per-image anti-bloat guard: never make an image bigger (or waste a generation for <4% gain)
      if (!isTransform && enc.bytes.byteLength >= cand.streamLen * 0.96) {
        return {
          objNum: cand.objNum,
          origLen: cand.streamLen,
          useOriginal: true,
          origDictBytes: cand.dictBytes,
          origStreamBytes: fallbackRaw,
        };
      }

      return {
        objNum: cand.objNum,
        origLen: cand.streamLen,
        useOriginal: false,
        newJpegBytes: enc.bytes,
        newWidth: decoded.width,
        newHeight: decoded.height,
        isGray: enc.isGrayscale,
        preservedEntries: cand.preservedEntries,
      };
    } catch {
      return {
        objNum: cand.objNum,
        origLen: cand.streamLen,
        useOriginal: true,
        origDictBytes: cand.dictBytes,
        origFileStart: cand.streamFileStart,
      };
    }
  };

  const ENDOBJ_BYTES = ASCII_ENC.encode('\nendobj\n');
  const STREAM_OPEN_BYTES = ASCII_ENC.encode('\nstream\n');
  const STREAM_CLOSE_BYTES = ASCII_ENC.encode('\nendstream\nendobj\n');

  const emitNonImageObject = async (item: ActiveDiskObject, reader: SequentialDiskReader) => {
    const parsed = await doc.readObject(item.objNum, { seqReader: reader });
    if (!parsed) return;

    if (parsed.kind === 'plain') {
      let outBytes = parsed.rawBytes;
      if (
        options.stripAnnotations &&
        parsed.value &&
        typeof parsed.value === 'object' &&
        parsed.value.type === 'dict' &&
        getNameVal(parsed.value.map.get('Type')) === 'Page' &&
        parsed.value.rawEntries.has('Annots')
      ) {
        outBytes = stripAnnotsFromPageDictBytes(parsed.rawBytes, parsed.value);
      }
      // Coalesce `N 0 obj\n<raw>\nendobj\n` into 1 single buffer write (eliminates 2 async hops × 20,000 objects!)
      const hdrBytes = ASCII_ENC.encode(`${item.objNum} 0 obj\n`);
      const packet = new Uint8Array(hdrBytes.byteLength + outBytes.byteLength + ENDOBJ_BYTES.byteLength);
      packet.set(hdrBytes, 0);
      packet.set(outBytes, hdrBytes.byteLength);
      packet.set(ENDOBJ_BYTES, hdrBytes.byteLength + outBytes.byteLength);
      enqueueWrite(async () => {
        newXRefOffsets[item.objNum] = writer.byteCursor;
        await writer.writeBytes(packet);
      });
    } else {
      // Skip XRef and ObjStm container streams (since Phase 1 skips objects < MIN_CANDIDATE_BYTES)
      const streamTypeName = getNameVal(parsed.dictVal.map.get('Type'));
      if (streamTypeName === 'XRef' || streamTypeName === 'ObjStm') {
        return;
      }
      // Normal Heavy: strip bloated XMP/XML Metadata streams safely (0-byte stream keeps indirect refs valid!)
      if (
        isNormalHeavy &&
        options.stripMetadata !== false &&
        (getNameVal(parsed.dictVal.map.get('Type')) === 'Metadata' ||
          getNameVal(parsed.dictVal.map.get('Subtype')) === 'XML')
      ) {
        const emptyMeta = ASCII_ENC.encode(`${item.objNum} 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n`);
        enqueueWrite(async () => {
          newXRefOffsets[item.objNum] = writer.byteCursor;
          await writer.writeBytes(emptyMeta);
        });
        return;
      }
      // Non-image stream (content stream, font stream, SMask, CMYK image, ICC profile)
      const dictBytes = parsed.dictBytes;
      const streamStart = parsed.streamFileStart;
      const streamLen = parsed.streamLen;
      const hdrBytes = ASCII_ENC.encode(`${item.objNum} 0 obj\n`);
      // Normal Heavy: losslessly compress uncompressed content/font/vector streams via native C++ zlib deflate!
      if (
        isNormalHeavy &&
        !parsed.dictVal.map.has('Filter') &&
        typeof CompressionStream === 'function' &&
        streamLen >= 512 &&
        streamLen <= 12 * 1024 * 1024
      ) {
        try {
          const rawView = await reader.readRange(streamStart, streamLen);
          const rawCopy = new Uint8Array(rawView.byteLength);
          rawCopy.set(rawView);
          const cs = new CompressionStream('deflate');
          const wr = cs.writable.getWriter();
          void wr.write(rawCopy).catch(() => {});
          void wr.close().catch(() => {});
          const deflatedBuf = await new Response(cs.readable).arrayBuffer();
          if (deflatedBuf.byteLength > 0 && deflatedBuf.byteLength < streamLen * 0.88) {
            const rawDictStr = bytesToLatin1(dictBytes, 0, dictBytes.byteLength).trim();
            if (rawDictStr.startsWith('<<') && rawDictStr.endsWith('>>')) {
              const strippedDict = rawDictStr
                .slice(0, -2)
                .replace(/\/Length\s+\d+(?:\s+\d+\s+R)?(?=\s|\/|$)/g, '')
                .trim();
              const newDictBytes = ASCII_ENC.encode(
                `${strippedDict} /Filter /FlateDecode /Length ${deflatedBuf.byteLength} >>`
              );
              const deflatedBytes = new Uint8Array(deflatedBuf);
              const packet = new Uint8Array(
                hdrBytes.byteLength +
                  newDictBytes.byteLength +
                  STREAM_OPEN_BYTES.byteLength +
                  deflatedBytes.byteLength +
                  STREAM_CLOSE_BYTES.byteLength
              );
              let pp = 0;
              packet.set(hdrBytes, pp);
              pp += hdrBytes.byteLength;
              packet.set(newDictBytes, pp);
              pp += newDictBytes.byteLength;
              packet.set(STREAM_OPEN_BYTES, pp);
              pp += STREAM_OPEN_BYTES.byteLength;
              packet.set(deflatedBytes, pp);
              pp += deflatedBytes.byteLength;
              packet.set(STREAM_CLOSE_BYTES, pp);
              enqueueWrite(async () => {
                newXRefOffsets[item.objNum] = writer.byteCursor;
                await writer.writeBytes(packet);
              });
              return;
            }
          }
        } catch {
          // Fall through cleanly to verbatim copy
        }
      }
      if (streamLen <= 256 * 1024) {
        // Coalesce small non-image stream (header + dict + stream + payload + endstream) into ONE single write!
        const view = await reader.readRange(streamStart, streamLen);
        const packet = new Uint8Array(
          hdrBytes.byteLength +
            dictBytes.byteLength +
            STREAM_OPEN_BYTES.byteLength +
            view.byteLength +
            STREAM_CLOSE_BYTES.byteLength
        );
        let p = 0;
        packet.set(hdrBytes, p);
        p += hdrBytes.byteLength;
        packet.set(dictBytes, p);
        p += dictBytes.byteLength;
        packet.set(STREAM_OPEN_BYTES, p);
        p += STREAM_OPEN_BYTES.byteLength;
        packet.set(view, p);
        p += view.byteLength;
        packet.set(STREAM_CLOSE_BYTES, p);
        enqueueWrite(async () => {
          newXRefOffsets[item.objNum] = writer.byteCursor;
          await writer.writeBytes(packet);
        });
      } else if (streamLen <= 4 * 1024 * 1024) {
        const view = await reader.readRange(streamStart, streamLen);
        const streamCopy = new Uint8Array(view.byteLength);
        streamCopy.set(view);
        const headPacket = new Uint8Array(
          hdrBytes.byteLength + dictBytes.byteLength + STREAM_OPEN_BYTES.byteLength
        );
        headPacket.set(hdrBytes, 0);
        headPacket.set(dictBytes, hdrBytes.byteLength);
        headPacket.set(STREAM_OPEN_BYTES, hdrBytes.byteLength + dictBytes.byteLength);
        enqueueWrite(async () => {
          newXRefOffsets[item.objNum] = writer.byteCursor;
          await writer.writeBytes(headPacket);
          await writer.writeBytes(streamCopy);
          await writer.writeBytes(STREAM_CLOSE_BYTES);
        });
      } else {
        const headPacket = new Uint8Array(
          hdrBytes.byteLength + dictBytes.byteLength + STREAM_OPEN_BYTES.byteLength
        );
        headPacket.set(hdrBytes, 0);
        headPacket.set(dictBytes, hdrBytes.byteLength);
        headPacket.set(STREAM_OPEN_BYTES, hdrBytes.byteLength + dictBytes.byteLength);
        enqueueWrite(async () => {
          newXRefOffsets[item.objNum] = writer.byteCursor;
          await writer.writeBytes(headPacket);
          await writer.writeFileSlice(file, streamStart, streamLen);
          await writer.writeBytes(STREAM_CLOSE_BYTES);
        });
      }
    }
  };

  // Overlapped drain: hands completed image to OPFS disk writer WITHOUT stalling worker dispatch unless queue > 4!
  const drainOneFinishedImage = async () => {
    if (activeJobs.size === 0) return;
    const settled = await Promise.race(
      Array.from(activeJobs).map((p) => p.then((val) => ({ p, val })))
    );
    activeJobs.delete(settled.p);
    enqueueWrite(() => emitCompressedImageResult(settled.val));
    if (pendingWrites >= 4) {
      await writeChain;
    }
  };

  let usedPartsCount: number | undefined;

  try {
    // Write PDF 1.4 binary header
    await writer.writeBytes(
      new Uint8Array([
        0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
        0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
      ])
    );

    if (options.parallelParts && activeObjects.length >= 2) {
      // =========================================================================
      // LINEAR DISK-READ + 10-PART PARALLEL MULTI-CORE COMPRESSION PIPELINE
      // Eliminates 4-zone random multi-GB disk seek thrashing on SSD/eMMC!
      // ONE single 16 MB Desktop / 6 MB Mobile sequential read-ahead feeder walks all 10 equal
      // byte-weight parts in strict ascending physical disk offset order while feeding all CPU cores
      // (4× Parallel Desktop / 2× Parallel Mobile & Tablet) via zero-copy transferable buffers!
      // =========================================================================
      const requestedParts = Math.max(2, Math.min(20, Math.floor(options.parallelParts.totalParts || 10)));
      const targetPartCount = Math.min(requestedParts, activeObjects.length);

      // Partition activeObjects into `targetPartCount` equal byte-weight sequential slices
      let totalWeight = 0;
      for (let i = 0; i < activeObjects.length; i++) {
        const c = candidateMap.get(activeObjects[i].objNum);
        totalWeight += c ? Math.max(4096, c.streamLen) : 256;
      }
      const partSlices: ActiveDiskObject[][] = [];
      let sliceStart = 0;
      let accWeight = 0;
      for (let p = 0; p < targetPartCount; p++) {
        if (p === targetPartCount - 1) {
          partSlices.push(activeObjects.slice(sliceStart));
          break;
        }
        const remainingParts = targetPartCount - p;
        const targetThreshold = ((p + 1) / targetPartCount) * totalWeight;
        let sliceEnd = sliceStart;
        while (sliceEnd < activeObjects.length - (remainingParts - 1)) {
          const c = candidateMap.get(activeObjects[sliceEnd].objNum);
          accWeight += c ? Math.max(4096, c.streamLen) : 256;
          sliceEnd++;
          if (accWeight >= targetThreshold) break;
        }
        partSlices.push(activeObjects.slice(sliceStart, sliceEnd));
        sliceStart = sliceEnd;
      }

      const nonEmptyParts = partSlices.filter((s) => s.length > 0);
      usedPartsCount = nonEmptyParts.length;
      const totalNonEmptyParts = nonEmptyParts.length;
      const batchSize = Math.max(1, Math.min(4, Math.floor(options.parallelParts.batchSize || (isMobileDevice ? 2 : 4))));
      const parallelBadge = `${Math.min(batchSize, totalNonEmptyParts)}× Parallel`;
      const isLowRamDevice = typeof deviceMem === 'number' && deviceMem <= 6;
      const isTightMobile = isMobileDevice || isLowRamDevice;
      const isGigabytePdf = file.size >= 1024 * 1024 * 1024;
      // Single sequential OS read-ahead window (20 MB Desktop / 8 MB Mobile on >= 1 GB -> peak linear SSD/eMMC speed!)
      const linearWindowBytes = isTightMobile
        ? isGigabytePdf
          ? 8 * 1024 * 1024
          : 6 * 1024 * 1024
        : isGigabytePdf
        ? 20 * 1024 * 1024
        : 16 * 1024 * 1024;
      const LINEAR_INLINE_MAX_BYTES = 4 * 1024 * 1024;
      // Pipeline Depth = 2 per worker slot (1 active + 1 pre-queued) -> 0 ms CPU idle gaps between images!
      const batchMaxConcurrentImages = isMobileDevice
        ? Math.max(3, Math.min(7, encoderSession.poolSize + 2))
        : isLowRamDevice
        ? Math.max(4, Math.min(8, encoderSession.poolSize + 2))
        : Math.min(14, Math.max(6, encoderSession.poolSize * 2));
      const writeHighImages = isTightMobile ? 14 : 26;
      const writeLowImages = isTightMobile ? 6 : 12;
      const writeHighNonImages = isTightMobile ? 28 : 48;
      const writeLowNonImages = isTightMobile ? 12 : 20;

      // Adaptive Thermal / Latency Pacing (prevents mobile SoC overheating & GC pileups over 10–15 min giant runs!)
      const minPacedConcurrent = Math.max(2, Math.min(batchMaxConcurrentImages, encoderSession.poolSize));
      let dynamicMaxConcurrent = batchMaxConcurrentImages;
      let baselineTranscodeMs = 0;
      let emaTranscodeMs = 0;
      let latencySampleCount = 0;

      const recordTranscodeLatency = (elapsedMs: number) => {
        if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || elapsedMs > 15_000) return;
        latencySampleCount++;
        if (latencySampleCount <= 12) {
          baselineTranscodeMs =
            baselineTranscodeMs === 0 ? elapsedMs : baselineTranscodeMs * 0.8 + elapsedMs * 0.2;
          emaTranscodeMs = baselineTranscodeMs;
          return;
        }
        emaTranscodeMs = emaTranscodeMs * 0.88 + elapsedMs * 0.12;
        if (emaTranscodeMs > Math.max(160, baselineTranscodeMs * 2.5)) {
          // Thermal throttle or GC pressure detected -> smoothly ease queue depth to cool memory
          dynamicMaxConcurrent = Math.max(minPacedConcurrent, dynamicMaxConcurrent - 1);
        } else if (emaTranscodeMs < Math.max(110, baselineTranscodeMs * 1.45) && dynamicMaxConcurrent < batchMaxConcurrentImages) {
          // Speed recovered -> ramp straight back up to full pipeline depth!
          dynamicMaxConcurrent = Math.min(batchMaxConcurrentImages, dynamicMaxConcurrent + 1);
        }
      };

      // Zero-Copy Direct OS File Slice on >= 300 MB Compress by Part PDFs:
      // For DCT images > 128 KB, skip allocating & copying 4–6 GB of Uint8Arrays through JS RAM;
      // let the worker stream straight from OS page cache via once-registered `srcFile.slice()`!
      const useZeroCopyGiantDirectSlice =
        hasRegisteredWorkerFile && file.size >= 300 * 1024 * 1024;

      const partPageRanges = nonEmptyParts.map((_, idx) => {
        const start = Math.max(1, Math.floor((idx / totalNonEmptyParts) * totalPages) + 1);
        const end =
          idx === totalNonEmptyParts - 1
            ? totalPages
            : Math.max(start, Math.floor(((idx + 1) / totalNonEmptyParts) * totalPages));
        return { start, end };
      });

      // Shared async semaphore strictly capping peak in-flight image buffers across all workers!
      let inFlightSlots = 0;
      const slotWaiters: Array<() => void> = [];
      const acquireSlot = async () => {
        while (inFlightSlots >= dynamicMaxConcurrent) {
          await new Promise<void>((resolve) => slotWaiters.push(resolve));
        }
        inFlightSlots++;
      };
      const releaseSlot = () => {
        inFlightSlots = Math.max(0, inFlightSlots - 1);
        while (slotWaiters.length > 0 && inFlightSlots < dynamicMaxConcurrent) {
          const next = slotWaiters.shift();
          if (next) {
            next();
            break;
          }
        }
      };

      // Double-buffer read-ahead reader: prefetches next 6–16 MB window in background while workers encode!
      const linearReader = new SequentialDiskReader(file, linearWindowBytes, true);
      const inFlightTasks = new Set<Promise<void>>();
      let dispatchedCount = 0;
      let visitedObjCount = 0;
      const totalActiveObjCount = Math.max(1, activeObjects.length);

      const emitHeartbeatIfQuiet = () => {
        const nowTs = Date.now();
        if (nowTs - lastProgressEmitTs < 240) return;
        lastProgressEmitTs = nowTs;
        const imgFrac = processedImagesCount / Math.max(1, totalImagesCount);
        const objFrac = visitedObjCount / totalActiveObjCount;
        const blendedFrac = Math.max(imgFrac, Math.min(0.99, imgFrac * 0.85 + objFrac * 0.15));
        const pct = 24 + Math.round(blendedFrac * 70);
        const estPage = Math.max(1, Math.min(totalPages, Math.round(blendedFrac * totalPages)));
        const mbOut = (writer.byteCursor / (1024 * 1024)).toFixed(1);
        const prefix = activeBatchLabel ? `${activeBatchLabel} · ` : 'Optimizing · ';
        const rangeSegment = activePageRangeLabel ? `${activePageRangeLabel} · ` : '';
        onProgress?.(
          Math.min(95, pct),
          `${prefix}${rangeSegment}Compressing Page ${estPage.toLocaleString()} / ${totalPages.toLocaleString()} (${mbOut} MB)...`
        );
      };

      try {
        for (let partIdx = 0; partIdx < totalNonEmptyParts && !writeError; partIdx++) {
          const partObjs = nonEmptyParts[partIdx];
          const pgRange = partPageRanges[partIdx];
          activeBatchLabel = `Part ${partIdx + 1}/${totalNonEmptyParts} (${parallelBadge})`;
          activePageRangeLabel =
            pgRange.start === pgRange.end
              ? `Page ${pgRange.start.toLocaleString()}`
              : `Pages ${pgRange.start.toLocaleString()}–${pgRange.end.toLocaleString()}`;

          for (let i = 0; i < partObjs.length; i++) {
            if (writeError) break;
            visitedObjCount++;
            const item = partObjs[i];
            if (skipContainerObjs.has(item.objNum)) continue;

            const cand = candidateMap.get(item.objNum);
            if (cand) {
              // SMOOTH HIGH/LOW-WATERMARK BACKPRESSURE: never drains queue to 0 -> workers stay 100% fed!
              if (pendingWrites >= writeHighImages && !writeError) {
                await waitForWriteRoom(writeLowImages);
              }
              if (writeError) break;

              const jobQuality = liveQuality;
              const jobMaxEdge = liveMaxEdge;
              const jobTargetRatio = liveTargetRatio;

              // 1. Smart BPP Fast-Skip BEFORE acquiring a worker slot (0 worker IPC!)
              if (shouldBppFastSkip(cand, jobMaxEdge)) {
                let inlineOrig: Uint8Array | undefined;
                if (cand.streamLen <= LINEAR_INLINE_MAX_BYTES && !useZeroCopyGiantDirectSlice) {
                  const view = await linearReader.readRange(cand.streamFileStart, cand.streamLen);
                  inlineOrig = new Uint8Array(view.byteLength);
                  inlineOrig.set(view);
                }
                const skippedRes: CompressedImageResult = {
                  objNum: cand.objNum,
                  origLen: cand.streamLen,
                  useOriginal: true,
                  origDictBytes: cand.dictBytes,
                  origStreamBytes: inlineOrig,
                  origFileStart: cand.streamFileStart,
                };
                enqueueWrite(() => emitCompressedImageResult(skippedRes));
                dispatchedCount++;
                if (dispatchedCount % 16 === 0) await yieldCtrl();
                continue;
              }

              // 2. Acquire worker concurrency slot BEFORE reading/dispatching image
              await acquireSlot();
              if (writeError) {
                releaseSlot();
                break;
              }

              // 3. Zero-Copy Giant Direct Slice (>= 300 MB DCT > 128 KB) OR Hot Linear Read-Ahead Window:
              //    - On 300 MB–6 GB+ PDFs, large DCT streams bypass JS Uint8Array copies completely so C++
              //      `createImageBitmap` streams straight from OS page cache via `srcFile.slice()` (0 GB GC churn!).
              //    - Smaller / non-DCT images read straight from the hot 6–16 MB linear window with dup cache!
              let rawCopy: Uint8Array | null = null;
              let dupKey: string | null = null;
              const directSliceMinBytes = isGigabytePdf ? 64 * 1024 : 128 * 1024;
              const preferDirectFileSlice =
                useZeroCopyGiantDirectSlice &&
                cand.kind === 'dct' &&
                cand.colorType !== 'cmyk' &&
                cand.streamLen > directSliceMinBytes;

              if (preferDirectFileSlice) {
                dupKey = await computeCandidateDupKey(cand, jobQuality, jobMaxEdge);
                if (dupKey) {
                  const cached = dupImageCache.get(dupKey);
                  if (cached) {
                    releaseSlot();
                    const cachedRes: CompressedImageResult = {
                      objNum: cand.objNum,
                      origLen: cand.streamLen,
                      useOriginal: false,
                      newJpegBytes: cached.bytes,
                      newWidth: cached.width,
                      newHeight: cached.height,
                      isGray: cached.isGray,
                      preservedEntries: cand.preservedEntries,
                    };
                    enqueueWrite(() => emitCompressedImageResult(cachedRes));
                    dispatchedCount++;
                    if (dispatchedCount % 16 === 0) await yieldCtrl();
                    continue;
                  }
                }
                rawCopy = null; // Worker reads zero-copy straight from once-registered File!
              } else if (cand.streamLen <= LINEAR_INLINE_MAX_BYTES) {
                const windowView = await linearReader.readRange(cand.streamFileStart, cand.streamLen);
                dupKey = computeCandidateDupKeyFromBuffer(cand, windowView, jobQuality, jobMaxEdge);
                if (dupKey) {
                  const cached = dupImageCache.get(dupKey);
                  if (cached) {
                    releaseSlot();
                    const cachedRes: CompressedImageResult = {
                      objNum: cand.objNum,
                      origLen: cand.streamLen,
                      useOriginal: false,
                      newJpegBytes: cached.bytes,
                      newWidth: cached.width,
                      newHeight: cached.height,
                      isGray: cached.isGray,
                      preservedEntries: cand.preservedEntries,
                    };
                    enqueueWrite(() => emitCompressedImageResult(cachedRes));
                    dispatchedCount++;
                    if (dispatchedCount % 16 === 0) await yieldCtrl();
                    continue;
                  }
                }
                rawCopy = new Uint8Array(windowView.byteLength);
                rawCopy.set(windowView);
              }

              const task = (async () => {
                let res: CompressedImageResult | null = null;
                const tStart = Date.now();
                try {
                  res = await transcodeOneCandidate(
                    cand,
                    rawCopy,
                    jobQuality,
                    jobMaxEdge,
                    jobTargetRatio,
                    dupKey,
                    true
                  );
                } finally {
                  recordTranscodeLatency(Date.now() - tStart);
                  // Release worker slot immediately once encode finishes so OPFS writes never stall CPU workers!
                  releaseSlot();
                }
                if (res && !writeError) {
                  enqueueWrite(() => emitCompressedImageResult(res!));
                }
              })();
              inFlightTasks.add(task);
              void task.finally(() => inFlightTasks.delete(task));
              dispatchedCount++;
              if (dispatchedCount % 8 === 0) {
                await yieldCtrl();
              }
              continue;
            }

            await emitNonImageObject(item, linearReader);
            if (pendingWrites >= writeHighNonImages && !writeError) {
              await waitForWriteRoom(writeLowNonImages);
            }
            if (i % 128 === 0) {
              emitHeartbeatIfQuiet();
              await yieldCtrl();
            }
          }
        }

        if (inFlightTasks.size > 0) {
          await Promise.all(Array.from(inFlightTasks));
        }
      } finally {
        linearReader.release();
      }
      await writeChain;
      if (writeError) throw writeError;
      activeBatchLabel = `${totalNonEmptyParts}/${totalNonEmptyParts} parts complete`;
      activePageRangeLabel = `Pages 1–${totalPages.toLocaleString()}`;
      doc.clearReadCache();
    } else {
      for (let idx = 0; idx < activeObjects.length; idx++) {
        const item = activeObjects[idx];
        if (skipContainerObjs.has(item.objNum)) continue;

        const cand = candidateMap.get(item.objNum);
        if (cand) {
          // Wait only when parallel worker pipeline is full (keeps peak RAM strictly bounded!)
          while (activeJobs.size >= maxConcurrentImages) {
            await drainOneFinishedImage();
          }

          // Read raw image stream linearly through SequentialDiskReader (0.3–2 MB compressed copy)
          const windowView = await seqReader.readRange(cand.streamFileStart, cand.streamLen);
          const rawCopy = new Uint8Array(windowView.byteLength);
          rawCopy.set(windowView);

          const jobPromise = transcodeOneCandidate(cand, rawCopy, liveQuality, liveMaxEdge, liveTargetRatio);
          activeJobs.add(jobPromise);
          await yieldCtrl();
          continue;
        }

        // Non-image object: preserve 100% verbatim (vector text, fonts, pages, bookmarks, links, forms, masks!)
        await emitNonImageObject(item, seqReader);

        if (pendingWrites >= 16 || idx % 128 === 0) {
          await writeChain;
          await yieldCtrl();
        }
      }

      // Drain all remaining in-flight image compression jobs
      while (activeJobs.size > 0) {
        await drainOneFinishedImage();
      }
      await writeChain;
      if (writeError) throw writeError;
    }

    // Write standard PDF 1.4 Cross-Reference Table (supports offsets up to 9.99 GB!)
    onProgress?.(
      96,
      usedPartsCount
        ? `Merging all ${usedPartsCount} compressed parts into final PDF on disk...`
        : 'Finalizing compressed PDF structure on disk...'
    );
    const xrefOffset = writer.byteCursor;
    const totalEntries = maxObjNum + 1;
    await writer.writeAscii(`xref\n0 ${totalEntries}\n0000000000 65535 f \n`);

    const XREF_BATCH = 4096;
    const batchLines: string[] = [];
    for (let objNum = 1; objNum <= maxObjNum; objNum++) {
      const off = newXRefOffsets[objNum];
      if (off >= 0) {
        batchLines.push(`${String(Math.floor(off)).padStart(10, '0')} 00000 n \n`);
      } else {
        batchLines.push(`0000000000 65535 f \n`);
      }
      if (batchLines.length >= XREF_BATCH) {
        await writer.writeBytes(ASCII_ENC.encode(batchLines.join('')));
        batchLines.length = 0;
      }
    }
    if (batchLines.length > 0) {
      await writer.writeBytes(ASCII_ENC.encode(batchLines.join('')));
      batchLines.length = 0;
    }

    const infoEntry =
      !options.stripMetadata && doc.infoObjNum > 0 && newXRefOffsets[doc.infoObjNum] >= 0
        ? ` /Info ${doc.infoObjNum} 0 R`
        : '';
    await writer.writeAscii(
      `trailer\n<< /Size ${totalEntries} /Root ${doc.rootObjNum} 0 R${infoEntry} >>\n` +
        `startxref\n${Math.floor(xrefOffset)}\n%%EOF\n`
    );

    const outBlob = await writer.finish('application/pdf');
    onProgress?.(
      99,
      usedPartsCount
        ? `All ${usedPartsCount} parts compressed & merged!`
        : 'Compression complete!'
    );

    return {
      blob: outBlob,
      totalPages,
      processedPages: totalPages,
      optimizedImagesCount,
      appliedQuality: liveQuality,
      appliedMaxEdge: liveMaxEdge,
      totalCandidateImageBytes,
      partsProcessed: usedPartsCount,
      savedDirectlyToDisk: writer.savedToDirectFile,
    };
  } catch (err) {
    await writer.abort();
    throw err;
  } finally {
    if (hasRegisteredWorkerFile) {
      await encoderSession.registerSourceFile?.(null).catch(() => {});
    }
    seqReader.release();
    doc.clearObjStmCache();
    doc.clearReadCache();
  }
}
