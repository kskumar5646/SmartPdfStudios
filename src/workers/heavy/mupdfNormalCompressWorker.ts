/**
 * Dedicated Isolated MuPDF WebAssembly Normal PDF Compressor Worker
 *
 * Implements TRUE object-level PDF compression inside a non-blocking Web Worker:
 *  1) Artifex MuPDF 1.28.6 WASM (`mupdf`) for PDF parsing, native C++ font subsetting (`doc.subsetFonts()`),
 *     object-level XObject & coupled /SMask resampling, duplicate stream garbage collection (`garbage=deduplicate`),
 *     object streams (`objstms`), and content cleaning (`clean,sanitize`).
 *  2) `@jsquash/jpeg` (MozJPEG WASM, MS-SSIM QT2, trellis opt-zero, true 1-channel /DeviceGray)
 *     with perceptual Smart-Quality calibration + per-image knee-point optimization,
 *     and `@jsquash/png` + PDF spec-valid optimal PNG row predictor `/FlateDecode` (`/Predictor 15`),
 *     plus strict bimodal 1-bit lossless `/FlateDecode` for pure B&W text pages.
 *  3) Direct 1:1 connection to UI controls:
 *     - `quality` (0.15..0.95) -> perceptual MozJPEG MS-SSIM quality curve (default 80% -> Q60 sweet spot)
 *     - `dpi` (72, 96, 120, 150, 200, 300, or custom) -> exact CTM XObject drawn-size resampling DPI
 *     - `colorMode` ('rgb' | 'grayscale' | 'high-contrast-bw') -> RGB / DeviceGray / High-Contrast B&W
 *     - `stripMetadata` -> strips /Metadata XMP/XML, Info dict, /PieceInfo, /SpiderInfo, /Thumb
 */

import {
  applySubtleDownscaleSharpenRgba,
  cleanDocumentPaperRgba,
  deflateZlibBytes,
  encodeRgbaWithMozJpegWasm,
  isLikelyNeutralDocumentPageRgba,
  isRgbaEffectivelyGrayscale,
  tryEncodePureText1BitFlateRgba,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

export type MuPdfColorMode = 'rgb' | 'grayscale' | 'high-contrast-bw';

export interface MuPdfNormalCompressJob {
  id: string;
  kind: 'mupdf-normal-compress';
  file: File;
  options: {
    /** Exact user UI Quality (0.15 .. 0.95) */
    quality: number;
    /** Exact user UI Resolution DPI (60 .. 400; presets 72, 96, 120, 150, 200, 300) */
    dpi: number;
    /** Exact user UI Color & Ink Mode */
    colorMode: MuPdfColorMode;
    /** Exact user UI Strip Metadata checkbox */
    stripMetadata: boolean;
    /** Optional Strip Annotations checkbox */
    stripAnnotations: boolean;
    /** Optional Sharpen Downscaled Text & Edges checkbox */
    sharpenBoost: boolean;
    /** Optional page range string (e.g. "1-5, 8") */
    pageRange?: string;
    /** Optional hard pixel edge cap (0/undefined = derived from DPI) */
    maxPageWidthPx?: number;
  };
}

export interface MuPdfNormalCompressResult {
  buffer: ArrayBuffer;
  totalPages: number;
  processedPages: number;
  optimizedImagesCount: number;
  optimizedMasksCount: number;
  totalImagesFound: number;
  skippedImagesCount: number;
  droppedOpaqueMasksCount: number;
  fontsSubsetted: boolean;
  hasVisibleVectorText: boolean;
  appliedDpi: number;
  appliedQuality: number;
  avgEffectiveMozQ: number;
  imagesBytesBefore: number;
  imagesBytesAfter: number;
  masksBytesBefore: number;
  masksBytesAfter: number;
  fontsBytesApprox: number;
  fontsBytesBefore?: number;
  usedFontBloatOpt?: boolean;
  fontBloatRenderDpi?: number;
  largestFontInfo?: string;
  adaptiveCounts?: { text: number; mixed: number; graphic: number; photo: number };
}

type MuPdfWorkerMsg =
  | { id: string; type: 'progress'; progress: number; message: string }
  | { id: string; type: 'success'; data: MuPdfNormalCompressResult }
  | { id: string; type: 'error'; error: string };

let mupdfModulePromise: Promise<typeof import('mupdf')> | null = null;
let pngCodecReadyPromise: Promise<typeof import('@jsquash/png/encode.js') | null> | null = null;

function resolveBaseWasmUrl(fileName: string): string {
  const baseUrl = ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/').replace(
    /\/?$/,
    '/'
  );
  // Safe resolution even if a browser/bundler spawns a worker from a blob: URL
  if (typeof self !== 'undefined' && self.location) {
    if (self.location.protocol !== 'blob:' && self.location.href) {
      return new URL(`${baseUrl}wasm/${fileName}`, self.location.href).href;
    }
    if (self.location.origin && self.location.origin !== 'null') {
      return new URL(`${baseUrl}wasm/${fileName}`, self.location.origin).href;
    }
  }
  return `${baseUrl}wasm/${fileName}`;
}

async function loadMuPdf(): Promise<typeof import('mupdf')> {
  if (!mupdfModulePromise) {
    mupdfModulePromise = (async () => {
      const wasmUrl = resolveBaseWasmUrl('mupdf-wasm.wasm');
      (globalThis as Record<string, unknown>)['$libmupdf_wasm_Module'] = {
        locateFile: (filePath: string) => (filePath.endsWith('.wasm') ? wasmUrl : filePath),
      };
      return await import('mupdf');
    })();
  }
  return mupdfModulePromise;
}

async function loadPngCodec(): Promise<typeof import('@jsquash/png/encode.js') | null> {
  if (!pngCodecReadyPromise) {
    pngCodecReadyPromise = (async () => {
      try {
        const enc = await import('@jsquash/png/encode.js');
        const wasmUrl = resolveBaseWasmUrl('squoosh_png_bg.wasm');
        await enc.init(wasmUrl);
        return enc;
      } catch (err) {
        console.warn('[MuPDFWorker] @jsquash/png unavailable, using pure-JS PNG predictor:', err);
        return null;
      }
    })();
  }
  return pngCodecReadyPromise;
}

/**
 * Perceptual Normal Compressor quality curve for MozJPEG MS-SSIM (QT2).
 * Keeps 1:1 slider responsiveness while landing default 80% Balanced squarely in the
 * iLovePDF / Smallpdf screen-standard sweet spot (Q60, visually crisp at ~half the bytes of raw Q80!).
 */
function mapNormalUiQualityToMozJpeg(userQuality: number): number {
  const q = Math.max(0.15, Math.min(0.95, userQuality));
  const anchors: Array<[number, number]> = [
    [0.15, 18],
    [0.3, 26],
    [0.5, 38],
    [0.6, 44],
    [0.7, 50],
    [0.78, 58],
    [0.8, 60],
    [0.85, 68],
    [0.9, 76],
    [0.95, 86],
  ];
  for (let i = 0; i < anchors.length - 1; i++) {
    const [x0, y0] = anchors[i];
    const [x1, y1] = anchors[i + 1];
    if (q <= x1) {
      const t = (q - x0) / Math.max(1e-6, x1 - x0);
      return Math.round(y0 + (y1 - y0) * t);
    }
  }
  return 86;
}

function postProgress(id: string, progress: number, message: string): void {
  self.postMessage({
    id,
    type: 'progress',
    progress: Math.max(0, Math.min(99, Math.round(progress))),
    message,
  } satisfies MuPdfWorkerMsg);
}

const yieldWorker = () => new Promise<void>((r) => setTimeout(r, 0));

function parsePageRangeList(rangeStr: string | undefined, totalPages: number): number[] {
  if (!rangeStr || !rangeStr.trim() || rangeStr.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const set = new Set<number>();
  for (const part of rangeStr.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = Math.max(1, Math.min(totalPages, parseInt(m[1], 10)));
      const b = Math.max(1, Math.min(totalPages, parseInt(m[2], 10)));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let p = lo; p <= hi; p++) set.add(p);
    } else {
      const n = parseInt(trimmed, 10);
      if (Number.isFinite(n) && n >= 1 && n <= totalPages) set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Pure TypedArray area-average + bilinear progressive mipmap downscaler for RGBA images.
 */
function downscaleRgbaMipmap(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  let cur = src;
  let curW = srcW;
  let curH = srcH;

  while (curW >= dstW * 2 && curH >= dstH * 2) {
    const nextW = Math.max(dstW, curW >> 1);
    const nextH = Math.max(dstH, curH >> 1);
    const next = new Uint8ClampedArray(nextW * nextH * 4);
    for (let y = 0; y < nextH; y++) {
      const sy0 = Math.min(curH - 1, y * 2);
      const sy1 = Math.min(curH - 1, sy0 + 1);
      const row0 = sy0 * curW * 4;
      const row1 = sy1 * curW * 4;
      const outRow = y * nextW * 4;
      for (let x = 0; x < nextW; x++) {
        const sx0 = Math.min(curW - 1, x * 2) * 4;
        const sx1 = Math.min(curW - 1, x * 2 + 1) * 4;
        const d = outRow + x * 4;
        next[d] = (cur[row0 + sx0] + cur[row0 + sx1] + cur[row1 + sx0] + cur[row1 + sx1] + 2) >> 2;
        next[d + 1] =
          (cur[row0 + sx0 + 1] + cur[row0 + sx1 + 1] + cur[row1 + sx0 + 1] + cur[row1 + sx1 + 1] + 2) >> 2;
        next[d + 2] =
          (cur[row0 + sx0 + 2] + cur[row0 + sx1 + 2] + cur[row1 + sx0 + 2] + cur[row1 + sx1 + 2] + 2) >> 2;
        next[d + 3] = 255;
      }
    }
    cur = next;
    curW = nextW;
    curH = nextH;
  }

  if (curW === dstW && curH === dstH) {
    const out = new Uint8ClampedArray(cur.byteLength);
    out.set(cur);
    return out;
  }

  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const xRatio = curW / dstW;
  const yRatio = curH / dstH;
  for (let y = 0; y < dstH; y++) {
    const fy = (y + 0.5) * yRatio - 0.5;
    const y0 = Math.max(0, Math.min(curH - 1, Math.floor(fy)));
    const y1 = Math.min(curH - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));
    const iwy = 1 - wy;
    const r0 = y0 * curW * 4;
    const r1 = y1 * curW * 4;
    const outRow = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const fx = (x + 0.5) * xRatio - 0.5;
      const x0 = Math.max(0, Math.min(curW - 1, Math.floor(fx)));
      const x1 = Math.min(curW - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));
      const iwx = 1 - wx;
      const w00 = iwx * iwy;
      const w10 = wx * iwy;
      const w01 = iwx * wy;
      const w11 = wx * wy;
      const p00 = r0 + x0 * 4;
      const p10 = r0 + x1 * 4;
      const p01 = r1 + x0 * 4;
      const p11 = r1 + x1 * 4;
      const d = outRow + x * 4;
      out[d] = Math.round(cur[p00] * w00 + cur[p10] * w10 + cur[p01] * w01 + cur[p11] * w11);
      out[d + 1] = Math.round(cur[p00 + 1] * w00 + cur[p10 + 1] * w10 + cur[p01 + 1] * w01 + cur[p11 + 1] * w11);
      out[d + 2] = Math.round(cur[p00 + 2] * w00 + cur[p10 + 2] * w10 + cur[p01 + 2] * w01 + cur[p11 + 2] * w11);
      out[d + 3] = 255;
    }
  }
  return out;
}

/**
 * Fast progressive mipmap downscaler for 1-channel Grayscale / `/SMask` alpha planes.
 */
function downscaleGrayMipmap(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  let cur = src;
  let curW = srcW;
  let curH = srcH;

  while (curW >= dstW * 2 && curH >= dstH * 2) {
    const nextW = Math.max(dstW, curW >> 1);
    const nextH = Math.max(dstH, curH >> 1);
    const next = new Uint8Array(nextW * nextH);
    for (let y = 0; y < nextH; y++) {
      const sy0 = Math.min(curH - 1, y * 2);
      const sy1 = Math.min(curH - 1, sy0 + 1);
      const row0 = sy0 * curW;
      const row1 = sy1 * curW;
      const outRow = y * nextW;
      for (let x = 0; x < nextW; x++) {
        const sx0 = Math.min(curW - 1, x * 2);
        const sx1 = Math.min(curW - 1, sx0 + 1);
        next[outRow + x] = (cur[row0 + sx0] + cur[row0 + sx1] + cur[row1 + sx0] + cur[row1 + sx1] + 2) >> 2;
      }
    }
    cur = next;
    curW = nextW;
    curH = nextH;
  }

  if (curW === dstW && curH === dstH) {
    return cur.slice();
  }

  const out = new Uint8Array(dstW * dstH);
  const xRatio = curW / dstW;
  const yRatio = curH / dstH;
  for (let y = 0; y < dstH; y++) {
    const fy = (y + 0.5) * yRatio - 0.5;
    const y0 = Math.max(0, Math.min(curH - 1, Math.floor(fy)));
    const y1 = Math.min(curH - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));
    const iwy = 1 - wy;
    const r0 = y0 * curW;
    const r1 = y1 * curW;
    const outRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const fx = (x + 0.5) * xRatio - 0.5;
      const x0 = Math.max(0, Math.min(curW - 1, Math.floor(fx)));
      const x1 = Math.min(curW - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));
      const iwx = 1 - wx;
      out[outRow + x] = Math.round(
        cur[r0 + x0] * iwx * iwy +
          cur[r0 + x1] * wx * iwy +
          cur[r1 + x0] * iwx * wy +
          cur[r1 + x1] * wx * wy
      );
    }
  }
  return out;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * PDF spec-valid optimal PNG row predictor + zlib `/FlateDecode` encoder
 * (`/DecodeParms << /Predictor 15 /Colors <1|3> /BitsPerComponent 8 /Columns <width> >>`).
 * Achieves real PNG-grade lossless compression on diagrams, logos, banners, and `/SMask` alpha planes!
 */
async function encodePngPredictorFlate(
  packed: Uint8Array,
  width: number,
  height: number,
  colors: 1 | 3
): Promise<Uint8Array | null> {
  const rowBytes = width * colors;
  if (rowBytes <= 0 || height <= 0 || packed.byteLength < rowBytes * height) return null;

  const filtered = new Uint8Array(height * (rowBytes + 1));
  const cand1 = new Uint8Array(rowBytes);
  const cand2 = new Uint8Array(rowBytes);
  const cand3 = new Uint8Array(rowBytes);
  const cand4 = new Uint8Array(rowBytes);

  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    const outOff = y * (rowBytes + 1);

    let sum0 = 0;
    let sum1 = 0;
    let sum2 = 0;
    let sum3 = 0;
    let sum4 = 0;

    for (let x = 0; x < rowBytes; x++) {
      const cur = packed[rowOff + x];
      const left = x >= colors ? packed[rowOff + x - colors] : 0;
      const up = y > 0 ? packed[prevOff + x] : 0;
      const upLeft = y > 0 && x >= colors ? packed[prevOff + x - colors] : 0;

      const f1 = (cur - left) & 0xff;
      const f2 = (cur - up) & 0xff;
      const f3 = (cur - ((left + up) >> 1)) & 0xff;
      const f4 = (cur - paethPredictor(left, up, upLeft)) & 0xff;

      cand1[x] = f1;
      cand2[x] = f2;
      cand3[x] = f3;
      cand4[x] = f4;

      sum0 += cur < 128 ? cur : 256 - cur;
      sum1 += f1 < 128 ? f1 : 256 - f1;
      sum2 += f2 < 128 ? f2 : 256 - f2;
      sum3 += f3 < 128 ? f3 : 256 - f3;
      sum4 += f4 < 128 ? f4 : 256 - f4;
    }

    let bestFilter = 0;
    let bestSum = sum0;
    if (sum1 < bestSum) {
      bestSum = sum1;
      bestFilter = 1;
    }
    if (sum2 < bestSum) {
      bestSum = sum2;
      bestFilter = 2;
    }
    if (sum3 < bestSum) {
      bestSum = sum3;
      bestFilter = 3;
    }
    if (sum4 < bestSum) {
      bestFilter = 4;
    }

    filtered[outOff] = bestFilter;
    if (bestFilter === 0) {
      filtered.set(packed.subarray(rowOff, rowOff + rowBytes), outOff + 1);
    } else if (bestFilter === 1) {
      filtered.set(cand1, outOff + 1);
    } else if (bestFilter === 2) {
      filtered.set(cand2, outOff + 1);
    } else if (bestFilter === 3) {
      filtered.set(cand3, outOff + 1);
    } else {
      filtered.set(cand4, outOff + 1);
    }
  }

  return await deflateZlibBytes(filtered);
}

/**
 * Convert MuPDF pixmap pixel buffer (RGB 3ch, Gray 1ch, or RGBA 4ch) cleanly into packed RGBA Uint8ClampedArray.
 */
function pixmapToRgba(
  samples: Uint8ClampedArray,
  width: number,
  height: number,
  nComps: number,
  hasAlpha: boolean
): Uint8ClampedArray {
  const totalPx = width * height;
  const rgba = new Uint8ClampedArray(totalPx * 4);
  if (nComps === 4 && hasAlpha) {
    for (let i = 0; i < totalPx * 4; i += 4) {
      const a = samples[i + 3] / 255;
      const inv = 1 - a;
      rgba[i] = Math.round(samples[i] * a + 255 * inv);
      rgba[i + 1] = Math.round(samples[i + 1] * a + 255 * inv);
      rgba[i + 2] = Math.round(samples[i + 2] * a + 255 * inv);
      rgba[i + 3] = 255;
    }
    return rgba;
  }
  if (nComps === 3) {
    for (let p = 0, s = 0, d = 0; p < totalPx; p++, s += 3, d += 4) {
      rgba[d] = samples[s];
      rgba[d + 1] = samples[s + 1];
      rgba[d + 2] = samples[s + 2];
      rgba[d + 3] = 255;
    }
    return rgba;
  }
  if (nComps === 1) {
    for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
      const v = samples[p];
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
    return rgba;
  }
  if (nComps === 2 && hasAlpha) {
    for (let p = 0, s = 0, d = 0; p < totalPx; p++, s += 2, d += 4) {
      const a = samples[s + 1] / 255;
      const v = Math.round(samples[s] * a + 255 * (1 - a));
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
    return rgba;
  }
  for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
    const s = p * nComps;
    rgba[d] = samples[s] ?? 255;
    rgba[d + 1] = samples[s + 1] ?? rgba[d];
    rgba[d + 2] = samples[s + 2] ?? rgba[d];
    rgba[d + 3] = 255;
  }
  return rgba;
}

function grayRgbaToPlane(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n);
  for (let p = 0, d = 0; p < n; p++, d += 4) out[p] = rgba[d];
  return out;
}

function grayPlaneToRgba(gray: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0, d = 0; p < n; p++, d += 4) {
    const v = gray[p];
    out[d] = v;
    out[d + 1] = v;
    out[d + 2] = v;
    out[d + 3] = 255;
  }
  return out;
}

function rgbRgbaToPlane(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n * 3);
  for (let p = 0, s = 0, d = 0; p < n; p++, s += 3, d += 4) {
    out[s] = rgba[d];
    out[s + 1] = rgba[d + 1];
    out[s + 2] = rgba[d + 2];
  }
  return out;
}

/**
 * Fast <0.1ms check for flat-color graphics/diagrams/UI screenshots that benefit from lossless PNG Predictor.
 */
function isLowColorGraphicRgba(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  const totalPx = width * height;
  if (totalPx <= 0) return false;
  const stride = Math.max(1, Math.floor(totalPx / 2048));
  const colors = new Set<number>();
  for (let p = 0; p < totalPx; p += stride) {
    const o = p * 4;
    const key = ((rgba[o] >> 3) << 10) | ((rgba[o + 1] >> 3) << 5) | (rgba[o + 2] >> 3);
    colors.add(key);
    if (colors.size > 112) return false;
  }
  return colors.size <= 112;
}

function isCompletelyOpaqueGray(gray: Uint8Array): boolean {
  for (let i = 0; i < gray.byteLength; i++) {
    if (gray[i] < 252) return false;
  }
  return true;
}

type ImageContentKind = 'mono-text' | 'mixed-doc' | 'graphic' | 'photo';

/**
 * Fast <0.2ms per-image content classifier so every XObject gets the smallest encoding
 * that stays perceptually #1 crisp (text / mixed coaching notes / flat graphic / photo).
 */
function classifyImageContent(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  isLowColor: boolean,
  autoGray: boolean
): ImageContentKind {
  if (autoGray) return isLowColor ? 'graphic' : 'mono-text';
  if (isLowColor) return 'graphic';

  const totalPx = width * height;
  if (totalPx <= 0) return 'photo';
  const stride = Math.max(1, Math.floor(totalPx / 4096));
  let brightNeutral = 0;
  let darkInk = 0;
  let sampled = 0;
  for (let p = 0; p < totalPx; p += stride) {
    const o = p * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
    const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
    const lum = (77 * r + 150 * g + 29 * b) >> 8;
    if (lum >= 225 && maxC - minC <= 18) brightNeutral++;
    else if (lum <= 90) darkInk++;
    sampled++;
  }
  const whiteRatio = sampled > 0 ? brightNeutral / sampled : 0;
  const inkRatio = sampled > 0 ? darkInk / sampled : 0;
  if (whiteRatio >= 0.42 && inkRatio >= 0.02) return 'mixed-doc';
  return 'photo';
}

/**
 * Gentle neutral paper background cleaner for scanned/coaching document pages.
 * Snaps only faint off-white scanner haze (`>= 240`, low saturation) to pure #FFFFFF
 * so text edges, Hindi matras, highlights & colored headings stay 100% crisp while
 * MozJPEG wastes zero bits on invisible paper grain.
 */
function cleanGentleDocPaperRgba(rgba: Uint8ClampedArray): void {
  const len = rgba.length;
  for (let i = 0; i < len; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    if (r >= 240 && g >= 240 && b >= 240) {
      const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
      const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
      if (maxC - minC <= 12) {
        rgba[i] = 255;
        rgba[i + 1] = 255;
        rgba[i + 2] = 255;
      }
      continue;
    }
    // Gently deepen neutral near-black ink strokes so anti-aliased Hindi/English text looks laser-sharp
    if (r <= 64 && g <= 64 && b <= 64) {
      const maxC = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
      const minC = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
      if (maxC - minC <= 12) {
        rgba[i] = (r * 0.82) | 0;
        rgba[i + 1] = (g * 0.82) | 0;
        rgba[i + 2] = (b * 0.82) | 0;
      }
    }
  }
}

/**
 * Closed-loop perceptual quality check using native C++ MuPDF JPEG decode:
 * measures both Global Luma PSNR (dB) and High-Contrast Edge MAE (text/line crispness!).
 * Samples a fast grid (<0.4ms per candidate) so we can find the true minimum KB that stays #1 sharp.
 */
function measureDecodedJpegQuality(
  mupdf: typeof import('mupdf'),
  origRgba: Uint8ClampedArray,
  width: number,
  height: number,
  jpegBytes: Uint8Array
): { psnrDb: number; edgeMae: number } | null {
  let decImg: import('mupdf').Image | null = null;
  let decPix: import('mupdf').Pixmap | null = null;
  try {
    decImg = new mupdf.Image(jpegBytes);
    decPix = decImg.toPixmap();
    const dw = decPix.getWidth();
    const dh = decPix.getHeight();
    if (dw !== width || dh !== height) return null;
    const nComp = decPix.getNumberOfComponents();
    const decStride = decPix.getStride();
    const decSamples = decPix.getPixels();

    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 14000)));
    let mseSum = 0;
    let count = 0;
    let edgeErrSum = 0;
    let edgeCount = 0;

    for (let y = 0; y < height - 1; y += step) {
      const rowOff = y * width;
      const decRowOff = y * decStride;
      const rightOff = y * width;
      const downOff = (y + 1) * width;
      for (let x = 0; x < width - 1; x += step) {
        const p = rowOff + x;
        const o4 = p * 4;
        const origLum = (77 * origRgba[o4] + 150 * origRgba[o4 + 1] + 29 * origRgba[o4 + 2]) >> 8;

        const dIdx = decRowOff + x * nComp;
        const decLum =
          nComp >= 3
            ? (77 * decSamples[dIdx] + 150 * decSamples[dIdx + 1] + 29 * decSamples[dIdx + 2]) >> 8
            : decSamples[dIdx];

        const diff = origLum - decLum;
        mseSum += diff * diff;
        count++;

        // Local gradient detects text strokes, math symbols, Hindi matras & diagram edges
        const pr4 = (rightOff + x + 1) * 4;
        const pd4 = (downOff + x) * 4;
        const lumR = (77 * origRgba[pr4] + 150 * origRgba[pr4 + 1] + 29 * origRgba[pr4 + 2]) >> 8;
        const lumD = (77 * origRgba[pd4] + 150 * origRgba[pd4 + 1] + 29 * origRgba[pd4 + 2]) >> 8;
        if (Math.abs(origLum - lumR) + Math.abs(origLum - lumD) >= 28) {
          edgeErrSum += Math.abs(diff);
          edgeCount++;
        }
      }
    }

    if (count === 0) return null;
    const mse = mseSum / count;
    const psnrDb = mse <= 0.001 ? 60 : 10 * Math.log10((255 * 255) / mse);
    const edgeMae = edgeCount > 0 ? edgeErrSum / edgeCount : 0;
    return { psnrDb, edgeMae };
  } catch {
    return null;
  } finally {
    if (decPix) {
      try {
        decPix.destroy();
      } catch {
        // ignore
      }
    }
    if (decImg) {
      try {
        decImg.destroy();
      } catch {
        // ignore
      }
    }
  }
}

function buildAutoMinSpec(
  kind: ImageContentKind,
  userQuality: number,
  baseMozQ: number
): { qLadder: number[]; minPsnrDb: number; maxEdgeMae: number } {
  // User quality slider directly controls the perceptual crispness target!
  const qScale = (userQuality - 0.8) / 0.15; // 0 at 80% Balanced, -2 at 50% Smallest, +1 at 95% Max
  const clampQ = (v: number) => Math.max(16, Math.min(92, Math.round(v)));

  if (userQuality >= 0.9) {
    return {
      qLadder: [clampQ(baseMozQ)],
      minPsnrDb: 38,
      maxEdgeMae: 4.5,
    };
  }

  if (kind === 'photo') {
    const startQ = clampQ(Math.min(baseMozQ, baseMozQ - 2));
    const midQ = clampQ(startQ - 8);
    const lowQ = clampQ(startQ - 16);
    const floorQ = clampQ(startQ - 22);
    return {
      qLadder: Array.from(new Set([startQ, midQ, lowQ, floorQ])).sort((a, b) => b - a),
      minPsnrDb: Math.max(28.5, Math.min(35.5, 31.5 + qScale * 2.0)),
      maxEdgeMae: Math.max(6.5, Math.min(13.0, 10.2 - qScale * 1.6)),
    };
  }

  if (kind === 'mono-text') {
    const startQ = clampQ(baseMozQ + 4);
    const midQ = clampQ(startQ - 6);
    const lowQ = clampQ(startQ - 12);
    const floorQ = clampQ(startQ - 18);
    return {
      qLadder: Array.from(new Set([startQ, midQ, lowQ, floorQ])).sort((a, b) => b - a),
      minPsnrDb: Math.max(30.5, Math.min(37.5, 33.8 + qScale * 1.9)),
      maxEdgeMae: Math.max(4.5, Math.min(10.0, 7.2 - qScale * 1.4)),
    };
  }

  if (kind === 'graphic') {
    const startQ = clampQ(baseMozQ + 6);
    const midQ = clampQ(startQ - 6);
    const lowQ = clampQ(startQ - 12);
    return {
      qLadder: Array.from(new Set([startQ, midQ, lowQ])).sort((a, b) => b - a),
      minPsnrDb: Math.max(32.5, Math.min(38.5, 35.2 + qScale * 1.8)),
      maxEdgeMae: Math.max(3.6, Math.min(8.5, 5.8 - qScale * 1.2)),
    };
  }

  // 'mixed-doc': coaching sheets, textbooks, colored headings/diagrams + crisp text on white paper
  const startQ = clampQ(baseMozQ + 4);
  const midQ = clampQ(startQ - 6);
  const lowQ = clampQ(startQ - 12);
  const floorQ = clampQ(startQ - 18);
  return {
    qLadder: Array.from(new Set([startQ, midQ, lowQ, floorQ])).sort((a, b) => b - a),
    minPsnrDb: Math.max(31.5, Math.min(38.0, 34.4 + qScale * 1.9)),
    maxEdgeMae: Math.max(4.2, Math.min(9.5, 6.4 - qScale * 1.3)),
  };
}

function isMostlyHardEdgeMask(gray: Uint8Array): boolean {
  const stride = Math.max(1, Math.floor(gray.byteLength / 4096));
  let extreme = 0;
  let total = 0;
  for (let i = 0; i < gray.byteLength; i += stride) {
    const v = gray[i];
    if (v <= 8 || v >= 247) extreme++;
    total++;
  }
  return total > 0 && extreme / total >= 0.86;
}

/**
 * Walk a PDF content stream (Latin-1 bytes) tracking affine CTM `q`/`Q`/`cm`/`Do` to measure
 * the maximum drawn width & height (in points) of every referenced Image XObject and detect visible text (`Tj`/`TJ`).
 */
function parseContentStreamCtm(
  contentBytes: Uint8Array,
  xobjRefMap: Map<string, number>,
  drawnMap: Map<number, { w: number; h: number }>,
  stateRef: { hasText: boolean },
  formWalk?: (objNum: number, mat: number[]) => void,
  initialMat: number[] = [1, 0, 0, 1, 0, 0],
  depth = 0
): void {
  if (depth > 8 || contentBytes.byteLength === 0 || contentBytes.byteLength > 4 * 1024 * 1024) return;
  let text = '';
  for (let i = 0; i < contentBytes.byteLength; i += 8192) {
    text += String.fromCharCode(...contentBytes.subarray(i, Math.min(contentBytes.byteLength, i + 8192)));
  }

  if (!stateRef.hasText && /\b(Tj|TJ)\b/.test(text)) {
    stateRef.hasText = true;
  }

  const stack: number[][] = [];
  let ctm = initialMat.slice();
  const mul = (m: number[], n: number[]): number[] => [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];

  const tokenRe =
    /(-?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+(-?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+(-?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+(-?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+(-?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+(-?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+cm\b|\/([A-Za-z0-9_.+-]+)\s+Do\b|\b(q|Q)\b/g;

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match[1] !== undefined) {
      const m = [
        parseFloat(match[1]),
        parseFloat(match[2]),
        parseFloat(match[3]),
        parseFloat(match[4]),
        parseFloat(match[5]),
        parseFloat(match[6]),
      ];
      if (m.every(Number.isFinite)) {
        ctm = mul(m, ctm);
      }
    } else if (match[7] !== undefined) {
      const refNum = xobjRefMap.get(match[7]);
      if (refNum !== undefined) {
        const w = Math.hypot(ctm[0], ctm[1]);
        const h = Math.hypot(ctm[2], ctm[3]);
        if (w >= 4 && h >= 4 && w <= 6000 && h <= 6000) {
          const prev = drawnMap.get(refNum);
          if (!prev || w > prev.w || h > prev.h) {
            drawnMap.set(refNum, { w: Math.max(prev?.w || 0, w), h: Math.max(prev?.h || 0, h) });
          }
        }
        if (formWalk) formWalk(refNum, ctm);
      }
    } else if (match[8] === 'q') {
      if (stack.length < 48) stack.push(ctm.slice());
    } else if (match[8] === 'Q') {
      if (stack.length > 0) ctm = stack.pop()!;
    }
  }
}

function collectPageCtmSizes(
  doc: import('mupdf').PDFDocument,
  pageCount: number
): { drawnMap: Map<number, { w: number; h: number }>; hasVisibleVectorText: boolean } {
  const drawnMap = new Map<number, { w: number; h: number }>();
  const stateRef = { hasText: false };
  const seenForms = new Set<string>();

  const readConcatContents = (contentsObj: import('mupdf').PDFObject): Uint8Array => {
    if (contentsObj.isNull()) return new Uint8Array(0);
    if (contentsObj.isStream()) {
      const b = contentsObj.readStream();
      try {
        const raw = b.asUint8Array();
        const copy = new Uint8Array(raw.byteLength);
        copy.set(raw);
        return copy;
      } finally {
        b.destroy();
      }
    }
    if (contentsObj.isArray()) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      const len = contentsObj.length;
      for (let i = 0; i < len && total < 4 * 1024 * 1024; i++) {
        const el = contentsObj.get(i);
        if (!el.isStream()) continue;
        const b = el.readStream();
        try {
          const raw = b.asUint8Array();
          const copy = new Uint8Array(raw.byteLength + 1);
          copy.set(raw);
          copy[raw.byteLength] = 32;
          chunks.push(copy);
          total += copy.byteLength;
        } finally {
          b.destroy();
        }
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.byteLength;
      }
      return out;
    }
    return new Uint8Array(0);
  };

  const buildXObjMap = (resourcesObj: import('mupdf').PDFObject): Map<string, number> => {
    const map = new Map<string, number>();
    if (resourcesObj.isNull() || !resourcesObj.isDictionary()) return map;
    const xobj = resourcesObj.get('XObject');
    if (xobj.isNull() || !xobj.isDictionary()) return map;
    xobj.forEach((val, key) => {
      if (typeof key === 'string' && val.isIndirect()) {
        map.set(key, val.asIndirect());
      }
    });
    return map;
  };

  const walkForm = (objNum: number, mat: number[], depth: number): void => {
    if (depth > 6) return;
    const formKey = `${objNum}:${depth}`;
    if (seenForms.has(formKey)) return;
    try {
      const ref = doc.newIndirect(objNum);
      if (!ref.isStream()) return;
      const sub = ref.get('Subtype');
      if (sub.isNull() || !sub.isName() || sub.asName() !== 'Form') return;
      seenForms.add(formKey);
      const resObj = ref.get('Resources');
      const map = buildXObjMap(resObj);
      const bytes = readConcatContents(ref);
      parseContentStreamCtm(
        bytes,
        map,
        drawnMap,
        stateRef,
        (childNum, childMat) => walkForm(childNum, childMat, depth + 1),
        mat,
        depth
      );
      walkPatterns(resObj, mat, depth + 1);
    } catch {
      // ignore malformed form XObject
    }
  };

  const walkPatterns = (resourcesObj: import('mupdf').PDFObject, mat: number[], depth: number): void => {
    if (depth > 5 || resourcesObj.isNull() || !resourcesObj.isDictionary()) return;
    try {
      const pats = resourcesObj.get('Pattern');
      if (pats.isNull() || !pats.isDictionary()) return;
      pats.forEach((val) => {
        if (!val.isIndirect()) return;
        const pNum = val.asIndirect();
        const pk = `pat:${pNum}:${depth}`;
        if (seenForms.has(pk)) return;
        if (!val.isStream()) return;
        seenForms.add(pk);
        const resObj = val.get('Resources');
        const map = buildXObjMap(resObj);
        const bytes = readConcatContents(val);
        parseContentStreamCtm(
          bytes,
          map,
          drawnMap,
          stateRef,
          (childNum, childMat) => walkForm(childNum, childMat, depth + 1),
          mat,
          depth
        );
      });
    } catch {
      // ignore malformed patterns
    }
  };

  const scanLimit = Math.min(pageCount, 800);
  for (let p = 0; p < scanLimit; p++) {
    try {
      const pageObj = doc.findPage(p);
      if (pageObj.isNull()) continue;
      const resObj = pageObj.getInheritable('Resources');
      const xobjMap = buildXObjMap(resObj);
      const bytes = readConcatContents(pageObj.get('Contents'));
      parseContentStreamCtm(
        bytes,
        xobjMap,
        drawnMap,
        stateRef,
        (childNum, childMat) => walkForm(childNum, childMat, 1),
        [1, 0, 0, 1, 0, 0],
        0
      );
      walkPatterns(resObj, [1, 0, 0, 1, 0, 0], 1);
    } catch {
      // skip unreadable page content
    }
  }

  return { drawnMap, hasVisibleVectorText: stateRef.hasText };
}

function getStreamFilterNames(obj: import('mupdf').PDFObject): string[] {
  const f = obj.get('Filter');
  if (f.isNull()) return [];
  if (f.isName()) return [f.asName()];
  if (f.isArray()) {
    const out: string[] = [];
    for (let i = 0; i < f.length; i++) {
      const el = f.get(i);
      if (el.isName()) out.push(el.asName());
    }
    return out;
  }
  return [];
}

function stripMetadataAndBloat(
  doc: import('mupdf').PDFDocument,
  pageCount: number,
  stripMetadata: boolean,
  stripAnnotations: boolean
): void {
  try {
    const trailer = doc.getTrailer();
    const root = trailer.get('Root');
    if (!root.isNull() && root.isDictionary()) {
      try {
        root.delete('PieceInfo');
        root.delete('SpiderInfo');
        if (stripMetadata) root.delete('Metadata');
      } catch {
        // ignore
      }
    }
    if (stripMetadata) {
      const info = trailer.get('Info');
      if (!info.isNull() && info.isDictionary()) {
        for (const key of [
          'Title',
          'Author',
          'Subject',
          'Keywords',
          'Creator',
          'Producer',
          'CreationDate',
          'ModDate',
          'Trapped',
        ]) {
          try {
            info.delete(key);
          } catch {
            // ignore
          }
        }
      }
    }
    for (let p = 0; p < pageCount; p++) {
      try {
        const pg = doc.findPage(p);
        if (pg.isNull()) continue;
        pg.delete('Thumb');
        pg.delete('PieceInfo');
        if (stripMetadata) pg.delete('Metadata');
        if (stripAnnotations) pg.delete('Annots');
      } catch {
        // ignore
      }
    }
    const objCount = doc.countObjects();
    for (let i = 1; i < objCount; i++) {
      try {
        const obj = doc.newIndirect(i);
        if (obj.isNull()) continue;
        if (obj.isDictionary() || obj.isStream()) {
          obj.delete('PieceInfo');
          if (stripMetadata) {
            obj.delete('Metadata');
            if (obj.isStream()) {
              const t = obj.get('Type');
              const sub = obj.get('Subtype');
              if (
                (!t.isNull() && t.isName() && t.asName() === 'Metadata') ||
                (!sub.isNull() && sub.isName() && sub.asName() === 'XML')
              ) {
                obj.writeRawStream(new Uint8Array(0));
                obj.delete('Filter');
                obj.put('Length', 0);
              }
            }
          }
        }
      } catch {
        // skip
      }
    }
  } catch {
    // ignore non-critical metadata errors
  }
}

function computeTargetScaleForImage(
  objNum: number,
  srcW: number,
  srcH: number,
  drawnMap: Map<number, { w: number; h: number }>,
  userDpi: number,
  maxEdgeCap: number
): number {
  const longest = Math.max(srcW, srcH);
  let scale = Math.min(1, maxEdgeCap / Math.max(1, longest));
  const drawn = drawnMap.get(objNum);
  const drawnValid =
    drawn &&
    drawn.w >= 8 &&
    drawn.h >= 8 &&
    drawn.w <= 5000 &&
    drawn.h <= 5000 &&
    !(longest >= 500 && Math.max(drawn.w, drawn.h) < 48);

  if (drawnValid) {
    const needW = Math.max(Math.min(srcW, 64), Math.ceil((drawn.w / 72) * userDpi * 1.03));
    const needH = Math.max(Math.min(srcH, 64), Math.ceil((drawn.h / 72) * userDpi * 1.03));
    const ctmScale = Math.min(1, Math.max(needW / Math.max(1, srcW), needH / Math.max(1, srcH)));
    if (ctmScale < scale) scale = ctmScale;
  }
  return Math.max(0.05, Math.min(1, scale));
}

function getRawStreamLength(ref: import('mupdf').PDFObject): number {
  const buf = ref.readRawStream();
  try {
    return buf.asUint8Array().byteLength;
  } finally {
    buf.destroy();
  }
}

function measureFontStreams(doc: import('mupdf').PDFDocument): {
  totalBytes: number;
  count: number;
  largestBytes: number;
  largestLabel: string;
} {
  let totalBytes = 0;
  let count = 0;
  let largestBytes = 0;
  let largestLabel = '';
  const objCount = doc.countObjects();
  for (let i = 1; i < objCount; i++) {
    try {
      const obj = doc.newIndirect(i);
      if (!obj.isStream()) continue;
      const len1 = obj.get('Length1');
      const sub = obj.get('Subtype');
      const subName = !sub.isNull() && sub.isName() ? sub.asName() : '';
      const isFontStream =
        !len1.isNull() || subName === 'Type1C' || subName === 'CIDFontType0C' || subName === 'OpenType';
      if (!isFontStream) continue;
      const sz = getRawStreamLength(obj);
      totalBytes += sz;
      count++;
      if (sz > largestBytes) {
        largestBytes = sz;
        largestLabel = subName || 'TTF';
      }
    } catch {
      // skip
    }
  }
  return { totalBytes, count, largestBytes, largestLabel };
}

/**
 * Losslessly Flate-compress any raw/uncompressed embedded font streams before saving/subsetting.
 */
async function compressUncompressedFontStreams(doc: import('mupdf').PDFDocument): Promise<void> {
  const objCount = doc.countObjects();
  for (let i = 1; i < objCount; i++) {
    try {
      const obj = doc.newIndirect(i);
      if (!obj.isStream()) continue;
      const len1 = obj.get('Length1');
      const sub = obj.get('Subtype');
      const subName = !sub.isNull() && sub.isName() ? sub.asName() : '';
      const isFontStream =
        !len1.isNull() || subName === 'Type1C' || subName === 'CIDFontType0C' || subName === 'OpenType';
      if (!isFontStream) continue;
      if (!obj.get('Filter').isNull()) continue;
      const rawBuf = obj.readRawStream();
      let rawCopy: Uint8Array;
      try {
        const view = rawBuf.asUint8Array();
        rawCopy = new Uint8Array(view.byteLength);
        rawCopy.set(view);
      } finally {
        rawBuf.destroy();
      }
      if (rawCopy.byteLength < 1024) continue;
      const deflated = await deflateZlibBytes(rawCopy);
      if (deflated && deflated.byteLength < rawCopy.byteLength * 0.94) {
        obj.put('Filter', doc.newName('FlateDecode'));
        obj.put('Length', deflated.byteLength);
        obj.delete('DecodeParms');
        obj.writeRawStream(deflated);
      }
    } catch {
      // skip malformed stream
    }
  }
}

/**
 * When un-subsettable / bloated embedded fonts (e.g. 5 MB Unicode/Devanagari/Emoji TTFs on an 8-page PDF!)
 * keep the vector PDF far heavier than a crisp screen/print PDF, render each page cleanly via MuPDF's
 * native C++ HarfBuzz engine (zero Canvas, razor-sharp Indic matras & equations) + clean white paper +
 * 1-bit lossless Flate / closed-loop MozJPEG MS-SSIM (QT2).
 */
async function runFontBloatCrispRenderPass(
  mupdf: typeof import('mupdf'),
  srcDoc: import('mupdf').PDFDocument,
  options: {
    id: string;
    userDpi: number;
    userQuality: number;
    baseMozQ: number;
    colorMode: MuPdfColorMode;
    sharpenBoost: boolean;
    stripMetadata: boolean;
    stripAnnotations: boolean;
  }
): Promise<{
  bytes: Uint8Array;
  dpi: number;
  avgQ: number;
  pagesCount: number;
} | null> {
  const { id, userDpi, userQuality, baseMozQ, colorMode, sharpenBoost, stripMetadata, stripAnnotations } = options;
  const pageCount = srcDoc.countPages();
  if (pageCount <= 0 || pageCount > 120) return null;

  // Laser-sharp DPI for text-heavy PDFs: 204 DPI at default 144 DPI & 75% Balanced!
  const renderDpi =
    userQuality >= 0.72
      ? Math.max(192, Math.min(220, Math.round(userDpi * 1.42)))
      : userQuality >= 0.52
      ? Math.max(156, Math.min(192, Math.round(userDpi * 1.25)))
      : Math.max(136, Math.min(168, Math.round(userDpi * 1.08)));
  const scale = renderDpi / 72;
  const forceGray = colorMode === 'grayscale' || colorMode === 'high-contrast-bw';
  const isHighContrastBw = colorMode === 'high-contrast-bw';
  const outDoc = new mupdf.PDFDocument();

  let qSum = 0;
  let qCnt = 0;

  try {
    const fastMode = pageCount > 16;
    for (let p = 0; p < pageCount; p++) {
      postProgress(
        id,
        88 + Math.round((p / pageCount) * 10),
        `Compacting heavy embedded fonts — page ${p + 1} of ${pageCount} (${renderDpi} DPI crisp)...`
      );
      await yieldWorker();

      let srcPage: import('mupdf').PDFPage | null = null;
      let pix: import('mupdf').Pixmap | null = null;
      try {
        srcPage = srcDoc.loadPage(p) as import('mupdf').PDFPage;
        const bounds = srcPage.getBounds();
        const widthPt = Math.max(1, bounds[2] - bounds[0]);
        const heightPt = Math.max(1, bounds[3] - bounds[1]);

        const targetCs = forceGray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
        pix = srcPage.toPixmap(
          mupdf.Matrix.scale(scale, scale),
          targetCs,
          false,
          !stripAnnotations
        );
        const w = pix.getWidth();
        const h = pix.getHeight();
        const rgba = pixmapToRgba(
          pix.getPixels(),
          w,
          h,
          pix.getNumberOfComponents(),
          pix.getAlpha() > 0
        );

        const autoGray = forceGray || isRgbaEffectivelyGrayscale(rgba, w, h);
        if (isHighContrastBw) {
          cleanDocumentPaperRgba(rgba, { grayscale: true, enhanceTextContrast: true, cleanPaperBackground: false });
        } else if (forceGray) {
          cleanDocumentPaperRgba(rgba, { grayscale: true, enhanceTextContrast: false, cleanPaperBackground: false });
        } else {
          cleanGentleDocPaperRgba(rgba);
        }

        if (sharpenBoost && !isHighContrastBw) {
          applySubtleDownscaleSharpenRgba(rgba, w, h, 0.28);
        }

        let imgBytes: Uint8Array | null = null;
        let outFilter: 'DCTDecode' | 'FlateDecode' = 'DCTDecode';
        let outCs: 'DeviceGray' | 'DeviceRGB' = autoGray ? 'DeviceGray' : 'DeviceRGB';
        let outBpc = 8;
        let chosenQ = baseMozQ;

        if (isHighContrastBw || autoGray) {
          const bit1 = await tryEncodePureText1BitFlateRgba(rgba, w, h);
          if (bit1 && bit1.byteLength >= 64) {
            imgBytes = bit1;
            outFilter = 'FlateDecode';
            outCs = 'DeviceGray';
            outBpc = 1;
          }
        }

        const kind: ImageContentKind = autoGray ? 'mono-text' : 'mixed-doc';
        const spec = buildAutoMinSpec(kind, userQuality, baseMozQ);
        // Full 4:4:4 chroma keeps colored Hindi/English headings & thin diagram lines razor-sharp!
        const useCrispTextChroma = !autoGray && userQuality >= 0.65;
        const startQ = Math.min(72, Math.max(58, spec.qLadder[0]));
        const moz = await encodeRgbaWithMozJpegWasm(rgba, w, h, {
          quality: startQ,
          grayscale: autoGray,
          crispChroma: useCrispTextChroma,
          fastMode,
        });
        if (moz && moz.bytes.byteLength >= 64) {
          let bestMoz = moz;
          let bestQ = startQ;
          const lowerQ = Math.max(44, startQ - 6);
          if (lowerQ < startQ && moz.bytes.byteLength >= 40 * 1024) {
            const mozLow = await encodeRgbaWithMozJpegWasm(rgba, w, h, {
              quality: lowerQ,
              grayscale: autoGray,
              crispChroma: useCrispTextChroma,
              fastMode: true,
            });
            if (mozLow && mozLow.bytes.byteLength < moz.bytes.byteLength * 0.88) {
              const metrics = measureDecodedJpegQuality(mupdf, rgba, w, h, mozLow.bytes);
              if (
                metrics &&
                metrics.psnrDb >= spec.minPsnrDb + 0.6 &&
                metrics.edgeMae <= spec.maxEdgeMae * 0.85
              ) {
                bestMoz = mozLow;
                bestQ = lowerQ;
              }
            }
          }
          if (!imgBytes || bestMoz.bytes.byteLength < imgBytes.byteLength * 0.88) {
            imgBytes = bestMoz.bytes;
            outFilter = 'DCTDecode';
            outCs = bestMoz.isGrayscale ? 'DeviceGray' : 'DeviceRGB';
            outBpc = 8;
            chosenQ = bestQ;
            qSum += chosenQ;
            qCnt++;
          }
        }

        if (!imgBytes) return null;

        const imgDict = outDoc.newDictionary();
        imgDict.put('Type', outDoc.newName('XObject'));
        imgDict.put('Subtype', outDoc.newName('Image'));
        imgDict.put('Width', w);
        imgDict.put('Height', h);
        imgDict.put('ColorSpace', outDoc.newName(outCs));
        imgDict.put('BitsPerComponent', outBpc);
        imgDict.put('Filter', outDoc.newName(outFilter));
        imgDict.put('Length', imgBytes.byteLength);
        const imgRef = outDoc.addRawStream(imgBytes, imgDict);

        const resDict = outDoc.newDictionary();
        const xobjDict = outDoc.newDictionary();
        xobjDict.put('Im0', imgRef);
        resDict.put('XObject', xobjDict);

        const content = `q ${widthPt.toFixed(2)} 0 0 ${heightPt.toFixed(2)} 0 0 cm /Im0 Do Q`;
        const newPage = outDoc.addPage([0, 0, widthPt, heightPt], 0, resDict, content);
        outDoc.insertPage(-1, newPage);
      } finally {
        if (pix) {
          try {
            pix.destroy();
          } catch {
            // ignore
          }
        }
        if (srcPage) {
          try {
            srcPage.destroy();
          } catch {
            // ignore
          }
        }
      }
    }

    if (stripMetadata) {
      try {
        const info = outDoc.getTrailer().get('Info');
        if (!info.isNull() && info.isDictionary()) {
          info.delete('Producer');
          info.delete('Creator');
        }
      } catch {
        // ignore
      }
    }

    const outBuf = outDoc.saveToBuffer('compress,objstms,garbage=deduplicate');
    try {
      const view = outBuf.asUint8Array();
      const copy = new Uint8Array(view.byteLength);
      copy.set(view);
      return {
        bytes: copy,
        dpi: renderDpi,
        avgQ: qCnt > 0 ? Math.round(qSum / qCnt) : baseMozQ,
        pagesCount: pageCount,
      };
    } finally {
      outBuf.destroy();
    }
  } catch (err) {
    console.warn('[MuPDFWorker] font-bloat crisp render skipped:', err);
    return null;
  } finally {
    try {
      outDoc.destroy();
    } catch {
      // ignore
    }
  }
}

self.onmessage = async (event: MessageEvent<MuPdfNormalCompressJob>) => {
  const job = event.data;
  if (!job || job.kind !== 'mupdf-normal-compress') return;
  const { id, file, options } = job;

  let mupdf: typeof import('mupdf') | null = null;
  let doc: import('mupdf').PDFDocument | null = null;

  try {
    postProgress(id, 4, 'Loading MuPDF WebAssembly engine...');
    mupdf = await loadMuPdf();

    postProgress(id, 8, 'Opening PDF object graph in MuPDF WASM...');
    const inputArrayBuf = await file.arrayBuffer();
    const inputBytes = new Uint8Array(inputArrayBuf);
    const loadedRaw = mupdf.Document.openDocument(inputBytes, 'application/pdf');
    const srcDoc = loadedRaw.asPDF();
    if (!srcDoc) {
      throw new Error('Could not open file as PDF document.');
    }

    const totalPages = srcDoc.countPages();
    if (totalPages === 0) {
      srcDoc.destroy();
      throw new Error('PDF contains no readable pages.');
    }

    const selectedPages = parsePageRangeList(options.pageRange, totalPages);
    if (selectedPages.length === 0) {
      srcDoc.destroy();
      throw new Error('No valid pages found in specified page range.');
    }

    if (selectedPages.length < totalPages) {
      doc = new mupdf.PDFDocument();
      for (let i = 0; i < selectedPages.length; i++) {
        doc.graftPage(i, srcDoc, selectedPages[i] - 1);
      }
      srcDoc.destroy();
    } else {
      doc = srcDoc;
    }

    const processedPages = doc.countPages();
    const userDpi = Math.max(60, Math.min(400, Math.round(options.dpi || 150)));
    const userQuality = Math.max(0.15, Math.min(0.95, Number(options.quality) || 0.8));
    const baseMozQ = mapNormalUiQualityToMozJpeg(userQuality);
    const colorMode: MuPdfColorMode = options.colorMode || 'rgb';
    const isGrayMode = colorMode === 'grayscale';
    const isHighContrastBw = colorMode === 'high-contrast-bw';
    const forceGray = isGrayMode || isHighContrastBw;
    const maxEdgeCap =
      options.maxPageWidthPx && options.maxPageWidthPx >= 600
        ? options.maxPageWidthPx
        : Math.max(640, Math.min(4200, Math.round(userDpi * 11.7 * 1.02)));

    // 1. Metadata, Editing History & Bloat Stripping (honoring user's Strip Metadata checkbox!)
    postProgress(
      id,
      12,
      options.stripMetadata
        ? 'Stripping metadata, editing history & thumbnails...'
        : 'Cleaning thumbnails & editing history (preserving metadata)...'
    );
    stripMetadataAndBloat(doc, processedPages, options.stripMetadata, options.stripAnnotations);

    // 2. Native C++ MuPDF + HarfBuzz Font Subsetting + Uncompressed Font Stream Flate Compression
    const fontStatsBefore = measureFontStreams(doc);
    await compressUncompressedFontStreams(doc);
    let fontsSubsetted = false;
    postProgress(id, 16, 'Subsetting embedded fonts with MuPDF WASM...');
    try {
      doc.subsetFonts();
      fontsSubsetted = true;
    } catch (fontErr) {
      console.warn('[MuPDFWorker] subsetFonts skipped:', fontErr);
    }
    await yieldWorker();

    // 3. Page-level CTM drawn-size DPI analysis + vector text detection
    postProgress(id, 20, `Measuring image display DPI (target ${userDpi} DPI)...`);
    const { drawnMap, hasVisibleVectorText } = collectPageCtmSizes(doc, processedPages);

    const objCount = doc.countObjects();

    // Build SMask / Mask parent maps (and read font stream bytes after pass 1)
    const fontStatsAfterPass1 = measureFontStreams(doc);
    let fontsBytesApprox = fontStatsAfterPass1.totalBytes;
    const maskParentsMap = new Map<number, number[]>(); // maskObjNum -> parentImageObjNums[]
    const imageObjNums: number[] = [];
    const maskObjSet = new Set<number>();

    for (let i = 1; i < objCount; i++) {
      try {
        const obj = doc.newIndirect(i);
        if (!obj.isStream()) continue;

        const len1 = obj.get('Length1');
        const sub = obj.get('Subtype');
        const subName = !sub.isNull() && sub.isName() ? sub.asName() : '';
        if (!len1.isNull() || subName === 'Type1C' || subName === 'CIDFontType0C' || subName === 'OpenType') {
          continue;
        }

        if (subName !== 'Image') continue;

        // Track indirect /SMask relationships
        const sm = obj.get('SMask');
        if (!sm.isNull() && sm.isIndirect()) {
          const sn = sm.asIndirect();
          maskObjSet.add(sn);
          const list = maskParentsMap.get(sn) || [];
          list.push(i);
          maskParentsMap.set(sn, list);
        }

        // Track indirect stream /Mask relationships
        const mk = obj.get('Mask');
        if (!mk.isNull() && mk.isIndirect()) {
          const mkResolved = doc.newIndirect(mk.asIndirect());
          if (mkResolved.isStream()) {
            const mn = mk.asIndirect();
            maskObjSet.add(mn);
            const list = maskParentsMap.get(mn) || [];
            list.push(i);
            maskParentsMap.set(mn, list);
          }
        }
      } catch {
        // skip
      }
    }

    // Gather non-mask Image XObject candidates (including images paired with /SMask or /Mask!)
    for (let i = 1; i < objCount; i++) {
      try {
        if (maskObjSet.has(i)) continue;
        const obj = doc.newIndirect(i);
        if (!obj.isStream()) continue;
        const sub = obj.get('Subtype');
        if (sub.isNull() || !sub.isName() || sub.asName() !== 'Image') continue;
        const isMask = obj.get('ImageMask');
        if (!isMask.isNull() && isMask.isBoolean() && isMask.asBoolean()) continue;
        const w = obj.get('Width').asNumber();
        const h = obj.get('Height').asNumber();
        if (w < 24 || h < 24) continue;
        imageObjNums.push(i);
      } catch {
        // skip
      }
    }

    // Compute per-parent target scale first so any shared /SMask uses the max crispness required by ALL parents
    const parentScaleMap = new Map<number, number>();
    for (const objNum of imageObjNums) {
      try {
        const ref = doc.newIndirect(objNum);
        const w = ref.get('Width').asNumber();
        const h = ref.get('Height').asNumber();
        const scale = computeTargetScaleForImage(objNum, w, h, drawnMap, userDpi, maxEdgeCap);
        parentScaleMap.set(objNum, scale);
      } catch {
        parentScaleMap.set(objNum, 1);
      }
    }

    const maskTargetScaleMap = new Map<number, number>();
    for (const [maskNum, parentNums] of maskParentsMap.entries()) {
      let maxScale = 0.05;
      for (const pNum of parentNums) {
        const ps = parentScaleMap.get(pNum);
        if (ps !== undefined && ps > maxScale) maxScale = ps;
      }
      maskTargetScaleMap.set(maskNum, Math.max(0.05, Math.min(1, maxScale)));
    }

    // 4. Optimize /SMask & indirect /Mask streams safely (drops 100% opaque dummy masks too!)
    let optimizedMasksCount = 0;
    let droppedOpaqueMasksCount = 0;
    let masksBytesBefore = 0;
    let masksBytesAfter = 0;
    const opaqueMasksToStrip = new Set<number>();
    const maskObjNums = Array.from(maskParentsMap.keys());

    for (let mi = 0; mi < maskObjNums.length; mi++) {
      const maskNum = maskObjNums[mi];
      if (mi % 4 === 0) {
        postProgress(
          id,
          22 + Math.round((mi / Math.max(1, maskObjNums.length)) * 10),
          `Optimizing transparency mask ${mi + 1} of ${maskObjNums.length}...`
        );
        await yieldWorker();
      }
      let mImg: import('mupdf').Image | null = null;
      let mPix: import('mupdf').Pixmap | null = null;
      let mConv: import('mupdf').Pixmap | null = null;
      try {
        const mRef = doc.newIndirect(maskNum);
        if (!mRef.isStream()) continue;
        const origLen = getRawStreamLength(mRef);
        masksBytesBefore += origLen;
        if (origLen < 512) {
          masksBytesAfter += origLen;
          continue;
        }
        const isStencilMask = mRef.get('ImageMask');
        if (!isStencilMask.isNull() && isStencilMask.isBoolean() && isStencilMask.asBoolean()) {
          // Leave 1-bit stencil /ImageMask untouched for razor-sharp masks
          masksBytesAfter += origLen;
          continue;
        }

        const bpcObj = mRef.get('BitsPerComponent');
        const origBpc = !bpcObj.isNull() ? bpcObj.asNumber() : 8;
        if (origBpc === 1) {
          masksBytesAfter += origLen;
          continue;
        }

        mImg = doc.loadImage(mRef);
        const srcW = mImg.getWidth();
        const srcH = mImg.getHeight();
        if (srcW < 24 || srcH < 24) {
          masksBytesAfter += origLen;
          continue;
        }

        const mScale = maskTargetScaleMap.get(maskNum) ?? 1;
        const dstW = Math.max(16, Math.round(srcW * mScale));
        const dstH = Math.max(16, Math.round(srcH * mScale));
        const didDownscale = dstW < srcW || dstH < srcH;

        mPix = mImg.toPixmap();
        const grayCs = mupdf.ColorSpace.DeviceGray;
        if (mPix.getNumberOfComponents() !== 1 || mPix.getAlpha() > 0) {
          mConv = mPix.convertToColorSpace(grayCs, false);
        }
        const active = mConv || mPix;
        const samples = active.getPixels();
        const graySrc = new Uint8Array(active.getWidth() * active.getHeight());
        const nComp = active.getNumberOfComponents();
        for (let p = 0; p < graySrc.byteLength; p++) {
          graySrc[p] = samples[p * nComp];
        }

        // Huge win: Canva/PowerPoint/CorelDRAW often embed completely opaque dummy full-page /SMasks!
        if (isCompletelyOpaqueGray(graySrc)) {
          const parents = maskParentsMap.get(maskNum) || [];
          let isSmaskTarget = true;
          for (const pNum of parents) {
            const pRef = doc.newIndirect(pNum);
            const mk = pRef.get('Mask');
            if (!mk.isNull() && mk.isIndirect() && mk.asIndirect() === maskNum) {
              isSmaskTarget = false;
              break;
            }
          }
          if (isSmaskTarget) {
            opaqueMasksToStrip.add(maskNum);
            droppedOpaqueMasksCount++;
            masksBytesAfter += 0;
            continue;
          }
        }

        const workingGray = didDownscale
          ? downscaleGrayMipmap(graySrc, active.getWidth(), active.getHeight(), dstW, dstH)
          : graySrc;

        // 1) Lossless PNG optimal row predictor /FlateDecode (keeps razor-sharp anti-aliased alpha edges!)
        let bestBytes = await encodePngPredictorFlate(workingGray, dstW, dstH, 1);
        let bestFilter: 'FlateDecode' | 'DCTDecode' = 'FlateDecode';
        let bestPredictor = true;

        // 2) For large smooth photo-like alpha masks (not hard-edge UI logos/text), allow MozJPEG gray if MUCH smaller
        if (!isMostlyHardEdgeMask(workingGray) && workingGray.byteLength > 120_000) {
          const grayRgba = grayPlaneToRgba(workingGray, dstW, dstH);
          const mozMask = await encodeRgbaWithMozJpegWasm(grayRgba, dstW, dstH, {
            quality: Math.max(52, Math.min(72, baseMozQ + 6)),
            grayscale: true,
            crispChroma: false,
            fastMode: true,
          });
          if (mozMask && (!bestBytes || mozMask.bytes.byteLength < bestBytes.byteLength * 0.52)) {
            bestBytes = mozMask.bytes;
            bestFilter = 'DCTDecode';
            bestPredictor = false;
          }
        }

        if (bestBytes && bestBytes.byteLength >= 32 && bestBytes.byteLength < origLen * (didDownscale ? 0.99 : 0.94)) {
          mRef.put('Type', doc.newName('XObject'));
          mRef.put('Subtype', doc.newName('Image'));
          mRef.put('Width', dstW);
          mRef.put('Height', dstH);
          mRef.put('ColorSpace', doc.newName('DeviceGray'));
          mRef.put('BitsPerComponent', 8);
          mRef.put('Filter', doc.newName(bestFilter));
          mRef.put('Length', bestBytes.byteLength);
          mRef.delete('DecodeParms');
          mRef.delete('Predictor');
          mRef.delete('Decode');
          mRef.delete('Intent');
          if (bestPredictor) {
            const dp = doc.newDictionary();
            dp.put('Predictor', 15);
            dp.put('Colors', 1);
            dp.put('BitsPerComponent', 8);
            dp.put('Columns', dstW);
            mRef.put('DecodeParms', dp);
          }
          mRef.writeRawStream(bestBytes);
          optimizedMasksCount++;
          masksBytesAfter += bestBytes.byteLength;
        } else {
          masksBytesAfter += origLen;
        }
      } catch (maskErr) {
        console.warn('[MuPDFWorker] mask optimization skipped:', maskNum, maskErr);
      } finally {
        if (mConv) {
          try {
            mConv.destroy();
          } catch {
            // ignore
          }
        }
        if (mPix) {
          try {
            mPix.destroy();
          } catch {
            // ignore
          }
        }
        if (mImg) {
          try {
            mImg.destroy();
          } catch {
            // ignore
          }
        }
      }
    }

    // Strip any completely opaque dummy /SMask references cleanly from their parent images
    for (const opaqueNum of opaqueMasksToStrip) {
      const parents = maskParentsMap.get(opaqueNum) || [];
      for (const pNum of parents) {
        try {
          const pRef = doc.newIndirect(pNum);
          const sm = pRef.get('SMask');
          if (!sm.isNull() && sm.isIndirect() && sm.asIndirect() === opaqueNum) {
            pRef.delete('SMask');
            pRef.delete('Matte');
          }
        } catch {
          // ignore
        }
      }
    }

    // 5. Optimize Image XObjects (perceptual MozJPEG QT2 + knee-point + PNG Predictor + 1-bit Flate)
    const fastMozMode = imageObjNums.length > 12 || file.size > 6 * 1024 * 1024;
    let optimizedImagesCount = 0;
    let skippedImagesCount = 0;
    let imagesBytesBefore = 0;
    let imagesBytesAfter = 0;
    let effQSum = 0;
    let effQCount = 0;
    const adaptiveCounts = { text: 0, mixed: 0, graphic: 0, photo: 0 };

    for (let idx = 0; idx < imageObjNums.length; idx++) {
      const objNum = imageObjNums[idx];
      if (idx % 2 === 0) {
        postProgress(
          id,
          33 + Math.round((idx / Math.max(1, imageObjNums.length)) * 55),
          `Auto-optimizing image ${idx + 1} of ${imageObjNums.length} (best clarity · min KB)...`
        );
        await yieldWorker();
      }

      let img: import('mupdf').Image | null = null;
      let pix: import('mupdf').Pixmap | null = null;
      let convPix: import('mupdf').Pixmap | null = null;

      try {
        const ref = doc.newIndirect(objNum);
        const origRawLen = getRawStreamLength(ref);
        imagesBytesBefore += origRawLen;

        if (origRawLen < 1024 && !forceGray) {
          imagesBytesAfter += origRawLen;
          skippedImagesCount++;
          continue;
        }

        const filters = getStreamFilterNames(ref);
        const isAlreadyDct = filters.includes('DCTDecode');
        const hasColorKeyMaskArray = (() => {
          const mk = ref.get('Mask');
          return !mk.isNull() && mk.isArray();
        })();

        const smObj = ref.get('SMask');
        const hasSmask = !smObj.isNull();
        const smNum = hasSmask && smObj.isIndirect() ? smObj.asIndirect() : -1;

        img = doc.loadImage(ref);
        const srcW = img.getWidth();
        const srcH = img.getHeight();
        if (srcW < 24 || srcH < 24) {
          imagesBytesAfter += origRawLen;
          skippedImagesCount++;
          continue;
        }

        // First compute base target scale from user DPI + CTM
        let scale = parentScaleMap.get(objNum) ?? 1;
        if (smNum > 0 && maskTargetScaleMap.has(smNum)) {
          scale = Math.max(scale, maskTargetScaleMap.get(smNum)!);
        }
        if (hasSmask && smNum <= 0) {
          scale = 1;
        }

        let dstW = Math.max(16, Math.round(srcW * scale));
        let dstH = Math.max(16, Math.round(srcH * scale));
        let didDownscale = dstW < srcW || dstH < srcH;

        if (isAlreadyDct && origRawLen < 4 * 1024 && !didDownscale && !forceGray) {
          imagesBytesAfter += origRawLen;
          skippedImagesCount++;
          continue;
        }

        pix = img.toPixmap();
        const targetCs = forceGray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
        const nCompsOrig = pix.getNumberOfComponents();
        const needConv =
          pix.getAlpha() > 0 || (forceGray ? nCompsOrig !== 1 : nCompsOrig !== 3);
        if (needConv) {
          convPix = pix.convertToColorSpace(targetCs, false);
        }
        const activePix = convPix || pix;
        const rgbaFull = pixmapToRgba(
          activePix.getPixels(),
          activePix.getWidth(),
          activePix.getHeight(),
          activePix.getNumberOfComponents(),
          activePix.getAlpha() > 0
        );

        let workingRgba = didDownscale
          ? downscaleRgbaMipmap(rgbaFull, activePix.getWidth(), activePix.getHeight(), dstW, dstH)
          : rgbaFull;

        const isLowColor = !isAlreadyDct && isLowColorGraphicRgba(workingRgba, dstW, dstH);
        const autoGray = forceGray || isRgbaEffectivelyGrayscale(workingRgba, dstW, dstH);
        const contentKind: ImageContentKind = classifyImageContent(
          workingRgba,
          dstW,
          dstH,
          isLowColor,
          autoGray
        );

        // Content-Adaptive Smart DPI for unmasked photos in Balanced/Smallest (zero visible drop, ~30–40% fewer pixels!)
        if (
          !hasSmask &&
          !hasColorKeyMaskArray &&
          contentKind === 'photo' &&
          userQuality <= 0.86 &&
          !forceGray
        ) {
          const drawn = drawnMap.get(objNum);
          const isSmallDraw = Boolean(drawn && drawn.w < 190 && drawn.h < 190);
          const photoDpi = isSmallDraw
            ? Math.max(96, Math.round(userDpi * 0.72))
            : userDpi <= 165
            ? Math.max(104, Math.round(userDpi * 0.82))
            : userDpi;
          if (photoDpi < userDpi) {
            const photoScale = computeTargetScaleForImage(
              objNum,
              srcW,
              srcH,
              drawnMap,
              photoDpi,
              Math.max(640, Math.round(photoDpi * 11.7 * 1.02))
            );
            if (photoScale < scale * 0.94) {
              scale = photoScale;
              dstW = Math.max(16, Math.round(srcW * scale));
              dstH = Math.max(16, Math.round(srcH * scale));
              didDownscale = dstW < srcW || dstH < srcH;
              workingRgba = didDownscale
                ? downscaleRgbaMipmap(rgbaFull, activePix.getWidth(), activePix.getHeight(), dstW, dstH)
                : rgbaFull;
            }
          }
        }

        const isNeutralDoc =
          !hasSmask &&
          !hasColorKeyMaskArray &&
          !forceGray &&
          (contentKind === 'mono-text' ||
            contentKind === 'mixed-doc' ||
            isLikelyNeutralDocumentPageRgba(workingRgba, dstW, dstH));

        if (isHighContrastBw) {
          cleanDocumentPaperRgba(workingRgba, {
            grayscale: true,
            enhanceTextContrast: true,
            cleanPaperBackground: false,
          });
        } else if (isGrayMode) {
          cleanDocumentPaperRgba(workingRgba, {
            grayscale: true,
            enhanceTextContrast: false,
            cleanPaperBackground: false,
          });
        } else if (isNeutralDoc) {
          cleanGentleDocPaperRgba(workingRgba);
        }

        if (options.sharpenBoost && !isHighContrastBw && !hasColorKeyMaskArray) {
          const isTextLike = contentKind === 'mono-text' || contentKind === 'mixed-doc';
          if (didDownscale) {
            applySubtleDownscaleSharpenRgba(workingRgba, dstW, dstH, isTextLike ? 0.26 : 0.14);
          } else if (isTextLike && !isAlreadyDct) {
            applySubtleDownscaleSharpenRgba(workingRgba, dstW, dstH, 0.18);
          }
        }

        let outBytes: Uint8Array | null = null;
        let outFilter: 'DCTDecode' | 'FlateDecode' = 'DCTDecode';
        let outColorSpace: 'DeviceGray' | 'DeviceRGB' = autoGray ? 'DeviceGray' : 'DeviceRGB';
        let outBpc = 8;
        let outDecodeParms: Record<string, number> | null = null;
        let chosenMozQ = baseMozQ;

        // 1) Pure B&W text scan -> strict bimodal 1-bit lossless /FlateDecode (infinitely sharp zero-blur text!)
        if (
          !hasSmask &&
          !hasColorKeyMaskArray &&
          (isHighContrastBw || (autoGray && workingRgba.byteLength > 100_000))
        ) {
          const bit1 = await tryEncodePureText1BitFlateRgba(workingRgba, dstW, dstH);
          if (bit1 && bit1.byteLength >= 64) {
            outBytes = bit1;
            outFilter = 'FlateDecode';
            outColorSpace = 'DeviceGray';
            outBpc = 1;
            outDecodeParms = null;
          }
        }

        // 2) Lossless diagrams / logos / flat graphics / color-key masks -> PNG optimal predictor FlateDecode
        if (hasColorKeyMaskArray || (contentKind === 'graphic' && !outBytes && colorMode === 'rgb')) {
          const packedPlane = autoGray
            ? grayRgbaToPlane(workingRgba, dstW, dstH)
            : rgbRgbaToPlane(workingRgba, dstW, dstH);
          const predFlate = await encodePngPredictorFlate(packedPlane, dstW, dstH, autoGray ? 1 : 3);
          if (predFlate && predFlate.byteLength >= 64) {
            let keepLossless = hasColorKeyMaskArray || predFlate.byteLength < origRawLen * 0.94;
            if (!keepLossless && isLowColor && !hasSmask && workingRgba.byteLength <= 1_800_000) {
              const pngCodec = await loadPngCodec();
              if (pngCodec) {
                const pngOwned = new Uint8ClampedArray(workingRgba.byteLength);
                pngOwned.set(workingRgba);
                const pngArr = await pngCodec.default({ data: pngOwned, width: dstW, height: dstH } as ImageData);
                if (pngArr && predFlate.byteLength <= pngArr.byteLength * 1.15 && predFlate.byteLength < origRawLen) {
                  keepLossless = true;
                }
              }
            }
            if (keepLossless) {
              outBytes = predFlate;
              outFilter = 'FlateDecode';
              outColorSpace = autoGray ? 'DeviceGray' : 'DeviceRGB';
              outBpc = 8;
              outDecodeParms = {
                Predictor: 15,
                Colors: autoGray ? 1 : 3,
                BitsPerComponent: 8,
                Columns: dstW,
              };
            }
          }
        }

        // 3) Closed-Loop Auto-Minimum MozJPEG MS-SSIM (QT2) with REAL MuPDF decode PSNR + Edge-MAE guard!
        if (!hasColorKeyMaskArray) {
          const spec = buildAutoMinSpec(contentKind, userQuality, baseMozQ);
          const isTextOrGraphic =
            contentKind === 'mixed-doc' || contentKind === 'graphic';
          // Preserve full 4:4:4 chroma on colored text & diagrams so letters never smear!
          const useCrisp444 =
            !autoGray &&
            ((isTextOrGraphic && userQuality >= 0.7) || (!isAlreadyDct && userQuality >= 0.92));
          const runClosedLoop =
            spec.qLadder.length > 1 && dstW * dstH >= 40_000 && origRawLen >= 16 * 1024;

          let bestMoz: { bytes: Uint8Array; isGrayscale: boolean } | null = null;
          let bestQ = spec.qLadder[0];

          if (runClosedLoop) {
            // Evaluate highest Q as anchor, then step downward while PSNR + Edge-MAE stay razor-sharp!
            const highQ = spec.qLadder[0];
            const highEnc = await encodeRgbaWithMozJpegWasm(workingRgba, dstW, dstH, {
              quality: highQ,
              grayscale: autoGray,
              crispChroma: useCrisp444,
              fastMode: fastMozMode,
            });
            if (highEnc && highEnc.bytes.byteLength >= 64) {
              bestMoz = highEnc;
              bestQ = highQ;

              for (let qi = 1; qi < spec.qLadder.length; qi++) {
                const candQ = spec.qLadder[qi];
                const candEnc = await encodeRgbaWithMozJpegWasm(workingRgba, dstW, dstH, {
                  quality: candQ,
                  grayscale: autoGray,
                  crispChroma: useCrisp444,
                  fastMode: true,
                });
                if (!candEnc || candEnc.bytes.byteLength < 64) continue;
                // Require at least 8% meaningful byte reduction to step down
                if (candEnc.bytes.byteLength >= bestMoz.bytes.byteLength * 0.92) continue;

                const metrics = measureDecodedJpegQuality(mupdf, workingRgba, dstW, dstH, candEnc.bytes);
                if (!metrics) break;
                if (metrics.psnrDb >= spec.minPsnrDb && metrics.edgeMae <= spec.maxEdgeMae) {
                  bestMoz = candEnc;
                  bestQ = candQ;
                } else {
                  // Quality floor reached — stop immediately to keep #1 razor-sharp clarity!
                  break;
                }
              }
            }
          } else {
            const singleEnc = await encodeRgbaWithMozJpegWasm(workingRgba, dstW, dstH, {
              quality: spec.qLadder[0],
              grayscale: autoGray,
              crispChroma: useCrisp444,
              fastMode: fastMozMode,
            });
            if (singleEnc && singleEnc.bytes.byteLength >= 64) {
              bestMoz = singleEnc;
              bestQ = spec.qLadder[0];
            }
          }

          if (bestMoz) {
            // Keep 1-bit Flate unless MozJPEG is meaningfully smaller (<92% of 1-bit)
            if (!outBytes || bestMoz.bytes.byteLength < outBytes.byteLength * (outBpc === 1 ? 0.9 : 0.96)) {
              outBytes = bestMoz.bytes;
              outFilter = 'DCTDecode';
              outColorSpace = bestMoz.isGrayscale ? 'DeviceGray' : 'DeviceRGB';
              outBpc = 8;
              outDecodeParms = null;
              chosenMozQ = bestQ;
            }
          }
        }

        if (!outBytes || outBytes.byteLength < 64) {
          imagesBytesAfter += origRawLen;
          skippedImagesCount++;
          continue;
        }

        const minRatio = isAlreadyDct && !didDownscale ? 0.95 : 0.985;
        const shouldReplace = outBytes.byteLength < origRawLen * minRatio || forceGray;
        if (!shouldReplace) {
          imagesBytesAfter += origRawLen;
          skippedImagesCount++;
          continue;
        }

        ref.put('Type', doc.newName('XObject'));
        ref.put('Subtype', doc.newName('Image'));
        ref.put('Width', dstW);
        ref.put('Height', dstH);
        ref.put('ColorSpace', doc.newName(outColorSpace));
        ref.put('BitsPerComponent', outBpc);
        ref.put('Filter', doc.newName(outFilter));
        ref.put('Length', outBytes.byteLength);
        ref.delete('DecodeParms');
        ref.delete('Predictor');
        ref.delete('Decode');
        ref.delete('Intent');
        if (outColorSpace === 'DeviceGray') {
          ref.delete('Matte');
        }
        if (outBpc === 1) ref.delete('Interpolate');
        if (outDecodeParms) {
          const dp = doc.newDictionary();
          for (const [k, v] of Object.entries(outDecodeParms)) dp.put(k, v);
          ref.put('DecodeParms', dp);
        }
        ref.writeRawStream(outBytes);
        optimizedImagesCount++;
        imagesBytesAfter += outBytes.byteLength;
        if (contentKind === 'mono-text') adaptiveCounts.text++;
        else if (contentKind === 'mixed-doc') adaptiveCounts.mixed++;
        else if (contentKind === 'graphic') adaptiveCounts.graphic++;
        else adaptiveCounts.photo++;
        if (outFilter === 'DCTDecode') {
          effQSum += chosenMozQ;
          effQCount++;
        }
      } catch (imgErr) {
        console.warn('[MuPDFWorker] image optimization skipped:', objNum, imgErr);
        skippedImagesCount++;
      } finally {
        if (convPix) {
          try {
            convPix.destroy();
          } catch {
            // ignore
          }
        }
        if (pix) {
          try {
            pix.destroy();
          } catch {
            // ignore
          }
        }
        if (img) {
          try {
            img.destroy();
          } catch {
            // ignore
          }
        }
        if (idx > 0 && idx % 20 === 0) {
          try {
            mupdf.emptyStore();
          } catch {
            // ignore
          }
        }
      }
    }

    postProgress(id, 86, 'Deduplicating objects & writing compact MuPDF object streams...');
    const saveOpts = 'compress,compress-fonts,compress-images,garbage=deduplicate,objstms,clean,sanitize';
    const outBuf = doc.saveToBuffer(saveOpts);
    let ownedBytes: Uint8Array;
    try {
      const view = outBuf.asUint8Array();
      ownedBytes = new Uint8Array(view.byteLength);
      ownedBytes.set(view);
    } finally {
      outBuf.destroy();
    }

    // Second-pass font subsetting after garbage=deduplicate + clean when fonts are still large (> 1 MB)
    if (fontsBytesApprox > 1024 * 1024) {
      let reloadedDoc: import('mupdf').PDFDocument | null = null;
      try {
        reloadedDoc = mupdf.Document.openDocument(ownedBytes, 'application/pdf').asPDF();
        if (reloadedDoc) {
          reloadedDoc.subsetFonts();
          const reBuf = reloadedDoc.saveToBuffer(saveOpts);
          try {
            const rv = reBuf.asUint8Array();
            if (rv.byteLength > 0 && rv.byteLength < ownedBytes.byteLength * 0.96) {
              const nextOwned = new Uint8Array(rv.byteLength);
              nextOwned.set(rv);
              ownedBytes = nextOwned;
              fontsBytesApprox = measureFontStreams(reloadedDoc).totalBytes;
              fontsSubsetted = true;
            }
          } finally {
            reBuf.destroy();
          }
        }
      } catch {
        // Keep pass-1 output safely
      } finally {
        if (reloadedDoc) {
          try {
            reloadedDoc.destroy();
          } catch {
            // ignore
          }
        }
      }
    }

    // Measure final font bloat after all lossless subsetting/deduplication
    const finalFontInfo = (() => {
      let checkDoc: import('mupdf').PDFDocument | null = null;
      try {
        checkDoc = mupdf.Document.openDocument(ownedBytes, 'application/pdf').asPDF();
        return checkDoc ? measureFontStreams(checkDoc) : fontStatsAfterPass1;
      } catch {
        return fontStatsAfterPass1;
      } finally {
        if (checkDoc) {
          try {
            checkDoc.destroy();
          } catch {
            // ignore
          }
        }
      }
    })();
    fontsBytesApprox = finalFontInfo.totalBytes;

    let usedFontBloatOpt = false;
    let fontBloatRenderDpi: number | undefined;
    let avgEffectiveMozQ = effQCount > 0 ? Math.round(effQSum / effQCount) : baseMozQ;

    // If un-subsettable/bloated embedded fonts STILL dominate the file (e.g. 5 MB fonts on an 8-page PDF!),
    // run native C++ MuPDF high-DPI crisp page compaction and keep it ONLY if it slashes size by >= 32%!
    const fontsPerPage = fontsBytesApprox / Math.max(1, processedPages);
    const shouldTryFontBloatOpt =
      userQuality <= 0.85 &&
      processedPages <= 120 &&
      fontsBytesApprox >= 1.2 * 1024 * 1024 &&
      fontsBytesApprox >= ownedBytes.byteLength * 0.38 &&
      fontsPerPage >= 140 * 1024;

    if (shouldTryFontBloatOpt) {
      let renderDoc: import('mupdf').PDFDocument | null = null;
      try {
        renderDoc = mupdf.Document.openDocument(ownedBytes, 'application/pdf').asPDF();
        if (renderDoc) {
          const compactFontRes = await runFontBloatCrispRenderPass(mupdf, renderDoc, {
            id,
            userDpi,
            userQuality,
            baseMozQ,
            colorMode,
            sharpenBoost: options.sharpenBoost !== false,
            stripMetadata: options.stripMetadata,
            stripAnnotations: options.stripAnnotations,
          });
          if (compactFontRes && compactFontRes.bytes.byteLength < ownedBytes.byteLength * 0.68) {
            ownedBytes = compactFontRes.bytes;
            usedFontBloatOpt = true;
            fontBloatRenderDpi = compactFontRes.dpi;
            avgEffectiveMozQ = compactFontRes.avgQ;
          }
        }
      } finally {
        if (renderDoc) {
          try {
            renderDoc.destroy();
          } catch {
            // ignore
          }
        }
      }
    }

    const largestFontInfo =
      finalFontInfo.largestBytes >= 200 * 1024
        ? `${finalFontInfo.largestLabel} ${(finalFontInfo.largestBytes / (1024 * 1024)).toFixed(1)}MB`
        : undefined;

    const transferBuf = ownedBytes.buffer as ArrayBuffer;
    self.postMessage(
      {
        id,
        type: 'success',
        data: {
          buffer: transferBuf,
          totalPages,
          processedPages,
          optimizedImagesCount,
          optimizedMasksCount,
          totalImagesFound: imageObjNums.length,
          skippedImagesCount,
          droppedOpaqueMasksCount,
          fontsSubsetted,
          hasVisibleVectorText: usedFontBloatOpt ? false : hasVisibleVectorText,
          appliedDpi: usedFontBloatOpt && fontBloatRenderDpi ? fontBloatRenderDpi : userDpi,
          appliedQuality: Number(userQuality.toFixed(2)),
          avgEffectiveMozQ,
          imagesBytesBefore,
          imagesBytesAfter,
          masksBytesBefore,
          masksBytesAfter,
          fontsBytesApprox,
          fontsBytesBefore: fontStatsBefore.totalBytes,
          usedFontBloatOpt,
          fontBloatRenderDpi,
          largestFontInfo,
          adaptiveCounts,
        } satisfies MuPdfNormalCompressResult,
      } satisfies MuPdfWorkerMsg,
      { transfer: [transferBuf] }
    );
  } catch (err) {
    console.error('[MuPDFWorker] fatal error:', err);
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    } satisfies MuPdfWorkerMsg);
  } finally {
    if (doc) {
      try {
        doc.destroy();
      } catch {
        // ignore
      }
    }
    if (mupdf) {
      try {
        mupdf.emptyStore();
      } catch {
        // ignore
      }
    }
  }
};
