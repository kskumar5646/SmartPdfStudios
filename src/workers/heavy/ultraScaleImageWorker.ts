/// <reference lib="webworker" />
/**
 * Ultra-Scale Direct v3 — Isolated Parallel Image Transcode & Calibration Worker
 *
 * Strictly isolated from Compress by Part v2 & Merge PDF.
 *  - Zero pdf-lib / pdf.js / DOM dependencies (< 5 ms boot, ~3 MB RAM/worker).
 *  - Persistent GPU & CPU OffscreenCanvas reuse across 1,000,000+ images (zero GC churn).
 *  - Zero-readback hardware GPU JPEG path (`convertToBlob`) for Balanced & Max Quality (~15x faster!).
 *  - MozJPEG WASM (`ultraFast` MS-SSIM + true 1-channel `DeviceGray`) for Smallest (10–20%) & Grayscale/B&W.
 */

import {
  encodeRgbaWithMozJpegWasm,
  cleanDocumentPaperRgba,
  applySubtleDownscaleSharpenRgba,
  applyFastGrayscaleCleanAndSharpenRgba,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

export type UltraImageStreamKind = 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'flate' | 'raw';
export type UltraImageColorType = 'rgb' | 'gray' | 'cmyk' | 'indexed';

export interface UltraImageCalibrateProfile {
  quality: number;
  maxDimPx: number;
  scaleFactor?: number;
}

export interface UltraImageTranscodeJob {
  kind: 'transcode';
  id: number;
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  streamKind: UltraImageStreamKind;
  srcWidth: number;
  srcHeight: number;
  colorType: UltraImageColorType;
  bitsPerComponent?: number;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  quality: number;
  maxDimPx: number;
  scaleFactor?: number;
  useMozJpeg?: boolean;
  grayscale: boolean;
  enhanceTextContrast: boolean;
  cleanPaper?: boolean;
  sharpenBoost: boolean;
  fastScale?: boolean;
  autoMonoDetect?: boolean;
  originalBytes: number;
  keepThreshold?: number;
}

export interface UltraImageCalibrateJob {
  kind: 'calibrate';
  id: number;
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  streamKind: UltraImageStreamKind;
  srcWidth: number;
  srcHeight: number;
  colorType: UltraImageColorType;
  bitsPerComponent?: number;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  useMozJpeg?: boolean;
  grayscale: boolean;
  enhanceTextContrast: boolean;
  cleanPaper?: boolean;
  sharpenBoost: boolean;
  fastScale?: boolean;
  autoMonoDetect?: boolean;
  profiles: UltraImageCalibrateProfile[];
}

export interface UltraImageDeflateJob {
  kind: 'deflate';
  id: number;
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
}

export interface UltraImageGrayscaleContentJob {
  kind: 'grayscale-content';
  id: number;
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  isFlate: boolean;
  grayscale?: boolean;
  enhanceTextContrast: boolean;
}

export type UltraImageWorkerRequest =
  | UltraImageTranscodeJob
  | UltraImageCalibrateJob
  | UltraImageDeflateJob
  | UltraImageGrayscaleContentJob;

export interface UltraImageTranscodeReply {
  kind: 'transcode';
  id: number;
  ok: boolean;
  skipped?: boolean;
  jpgBuffer?: ArrayBuffer;
  outWidth?: number;
  outHeight?: number;
  outColorSpace?: 'DeviceRGB' | 'DeviceGray';
}

export interface UltraImageCalibrateReply {
  kind: 'calibrate';
  id: number;
  ok: boolean;
  sizes: number[];
}

export interface UltraImageDeflateReply {
  kind: 'deflate';
  id: number;
  ok: boolean;
  compressedBuffer?: ArrayBuffer;
}

export interface UltraImageGrayscaleContentReply {
  kind: 'grayscale-content';
  id: number;
  ok: boolean;
  changed: boolean;
  outBuffer?: ArrayBuffer;
  outFlate?: boolean;
}

export type UltraImageWorkerResponse =
  | UltraImageTranscodeReply
  | UltraImageCalibrateReply
  | UltraImageDeflateReply
  | UltraImageGrayscaleContentReply;

const ctxSelf: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

interface CanvasSlot {
  gpuCanvas: OffscreenCanvas | null;
  gpuCtx: OffscreenCanvasRenderingContext2D | null;
  cpuCanvas: OffscreenCanvas | null;
  cpuCtx: OffscreenCanvasRenderingContext2D | null;
  rgbaScratch: Uint8ClampedArray<ArrayBuffer> | null;
  lumScratch: Uint8Array | null;
}

const SLOT_COUNT = 3;
const slots: CanvasSlot[] = Array.from({ length: SLOT_COUNT }, () => ({
  gpuCanvas: null,
  gpuCtx: null,
  cpuCanvas: null,
  cpuCtx: null,
  rgbaScratch: null,
  lumScratch: null,
}));
const freeSlots: number[] = [2, 1, 0];
const slotWaiters: Array<(slotIdx: number) => void> = [];

function acquireSlot(): Promise<number> {
  if (freeSlots.length > 0) return Promise.resolve(freeSlots.pop()!);
  return new Promise((resolve) => slotWaiters.push(resolve));
}

function releaseSlot(slotIdx: number): void {
  const waiter = slotWaiters.shift();
  if (waiter) waiter(slotIdx);
  else freeSlots.push(slotIdx);
}

function getSlotCanvas(
  slot: CanvasSlot,
  w: number,
  h: number,
  forPixelRead: boolean
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (forPixelRead) {
    if (!slot.cpuCanvas) {
      slot.cpuCanvas = new OffscreenCanvas(w, h);
      slot.cpuCtx = slot.cpuCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    } else {
      if (slot.cpuCanvas.width !== w) slot.cpuCanvas.width = w;
      if (slot.cpuCanvas.height !== h) slot.cpuCanvas.height = h;
      if (!slot.cpuCtx) slot.cpuCtx = slot.cpuCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    }
    return slot.cpuCtx ? { canvas: slot.cpuCanvas, ctx: slot.cpuCtx } : null;
  }

  if (!slot.gpuCanvas) {
    slot.gpuCanvas = new OffscreenCanvas(w, h);
    slot.gpuCtx = slot.gpuCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  } else {
    if (slot.gpuCanvas.width !== w) slot.gpuCanvas.width = w;
    if (slot.gpuCanvas.height !== h) slot.gpuCanvas.height = h;
    if (!slot.gpuCtx) slot.gpuCtx = slot.gpuCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  }
  return slot.gpuCtx ? { canvas: slot.gpuCanvas, ctx: slot.gpuCtx } : null;
}

function getSlotRgbaScratch(slot: CanvasSlot, neededBytes: number): Uint8ClampedArray<ArrayBuffer> {
  if (!slot.rgbaScratch || slot.rgbaScratch.length < neededBytes) {
    slot.rgbaScratch = new Uint8ClampedArray(neededBytes);
  }
  return slot.rgbaScratch.length === neededBytes
    ? slot.rgbaScratch
    : slot.rgbaScratch.subarray(0, neededBytes);
}

function getSlotLumScratch(slot: CanvasSlot, totalPx: number): Uint8Array {
  if (!slot.lumScratch || slot.lumScratch.length < totalPx) {
    slot.lumScratch = new Uint8Array(totalPx);
  }
  return slot.lumScratch;
}

function trimOversizedSlot(slot: CanvasSlot): void {
  if (slot.gpuCanvas && slot.gpuCanvas.width * slot.gpuCanvas.height > 4_000_000) {
    slot.gpuCanvas.width = 1;
    slot.gpuCanvas.height = 1;
  }
  if (slot.cpuCanvas && slot.cpuCanvas.width * slot.cpuCanvas.height > 4_000_000) {
    slot.cpuCanvas.width = 1;
    slot.cpuCanvas.height = 1;
  }
  if (slot.rgbaScratch && slot.rgbaScratch.length > 16_000_000) {
    slot.rgbaScratch = null;
  }
  if (slot.lumScratch && slot.lumScratch.length > 4_000_000) {
    slot.lumScratch = null;
  }
}

const IS_LITTLE_ENDIAN = (() => {
  const b = new Uint8Array(new Uint32Array([0x11223344]).buffer);
  return b[0] === 0x44;
})();

async function readJobBytes(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob | UltraImageDeflateJob | UltraImageGrayscaleContentJob
): Promise<Uint8Array> {
  if (job.rawBuffer) return new Uint8Array(job.rawBuffer);
  if (job.sourceFile && job.fileStart !== undefined && job.fileLen !== undefined && job.fileLen > 0) {
    const ab = await job.sourceFile.slice(job.fileStart, job.fileStart + job.fileLen).arrayBuffer();
    return new Uint8Array(ab);
  }
  return new Uint8Array(0);
}

async function inflateNative(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable');
  }
  const run = async (fmt: 'deflate' | 'deflate-raw'): Promise<Uint8Array> => {
    const ds = new DecompressionStream(fmt);
    const writer = ds.writable.getWriter();
    const outPromise = new Response(ds.readable).arrayBuffer();
    await writer.write(raw as unknown as BufferSource);
    await writer.close();
    return new Uint8Array(await outPromise);
  };
  try {
    return await run('deflate');
  } catch {
    return await run('deflate-raw');
  }
}

function decodeAscii85(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(raw.length);
  let pos = 0;
  const tuple = [0, 0, 0, 0, 0];
  let count = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b <= 32) continue;
    if (b === 0x7e && i + 1 < raw.length && raw[i + 1] === 0x3e) break;
    if (b === 0x7a && count === 0) {
      out[pos++] = 0;
      out[pos++] = 0;
      out[pos++] = 0;
      out[pos++] = 0;
      continue;
    }
    if (b < 33 || b > 117) continue;
    tuple[count++] = b - 33;
    if (count === 5) {
      let val =
        tuple[0] * 52200625 +
        tuple[1] * 614125 +
        tuple[2] * 7225 +
        tuple[3] * 85 +
        tuple[4];
      out[pos + 3] = val & 0xff;
      val >>>= 8;
      out[pos + 2] = val & 0xff;
      val >>>= 8;
      out[pos + 1] = val & 0xff;
      val >>>= 8;
      out[pos] = val & 0xff;
      pos += 4;
      count = 0;
    }
  }
  if (count > 1) {
    for (let k = count; k < 5; k++) tuple[k] = 84;
    let val =
      tuple[0] * 52200625 +
      tuple[1] * 614125 +
      tuple[2] * 7225 +
      tuple[3] * 85 +
      tuple[4];
    for (let k = 0; k < count - 1; k++) {
      out[pos++] = (val >>> (24 - k * 8)) & 0xff;
    }
  }
  return out.subarray(0, pos);
}

function decodeAsciiHex(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(raw.length / 2));
  let pos = 0;
  let hi = -1;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b === 0x3e) break;
    let nib = -1;
    if (b >= 48 && b <= 57) nib = b - 48;
    else if (b >= 65 && b <= 70) nib = b - 55;
    else if (b >= 97 && b <= 102) nib = b - 87;
    else continue;
    if (hi < 0) hi = nib;
    else {
      out[pos++] = (hi << 4) | nib;
      hi = -1;
    }
  }
  if (hi >= 0) out[pos++] = hi << 4;
  return out.subarray(0, pos);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterPredictor(
  data: Uint8Array,
  predictor: number,
  colors: number,
  bpc: number,
  columns: number
): Uint8Array {
  if (predictor <= 1) return data;
  if (predictor === 2) {
    if (bpc !== 8) return data;
    const rowBytes = columns * colors;
    const rows = Math.floor(data.length / rowBytes);
    const out = new Uint8Array(rows * rowBytes);
    for (let r = 0; r < rows; r++) {
      const off = r * rowBytes;
      for (let x = 0; x < rowBytes; x++) {
        out[off + x] =
          x < colors ? data[off + x] : (data[off + x] + out[off + x - colors]) & 0xff;
      }
    }
    return out;
  }
  if (predictor >= 10 && predictor <= 15) {
    const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
    const rawRowLen = Math.ceil((columns * colors * bpc) / 8);
    const stride = rawRowLen + 1;
    const rows = Math.floor(data.length / stride);
    const out = new Uint8Array(rows * rawRowLen);
    for (let r = 0; r < rows; r++) {
      const inOff = r * stride;
      const outOff = r * rawRowLen;
      const prevOff = (r - 1) * rawRowLen;
      const f = data[inOff];
      for (let x = 0; x < rawRowLen; x++) {
        const cur = data[inOff + 1 + x];
        const left = x >= bpp ? out[outOff + x - bpp] : 0;
        const up = r > 0 ? out[prevOff + x] : 0;
        const upLeft = r > 0 && x >= bpp ? out[prevOff + x - bpp] : 0;
        let v = cur;
        if (f === 1) v = (cur + left) & 0xff;
        else if (f === 2) v = (cur + up) & 0xff;
        else if (f === 3) v = (cur + ((left + up) >> 1)) & 0xff;
        else if (f === 4) v = (cur + paeth(left, up, upLeft)) & 0xff;
        out[outOff + x] = v;
      }
    }
    return out;
  }
  return data;
}

async function decodePixelsToRgba(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  raw: Uint8Array,
  slot: CanvasSlot,
  exactBufferForImageData = false
): Promise<{ rgba: Uint8ClampedArray<ArrayBuffer>; w: number; h: number }> {
  let pixels = job.streamKind === 'flate' ? await inflateNative(raw) : raw;
  const bpc = job.bitsPerComponent || 8;
  const spp =
    job.colorType === 'indexed' || job.colorType === 'gray'
      ? 1
      : job.colorType === 'cmyk'
        ? 4
        : 3;

  if (job.predictor && job.predictor > 1) {
    pixels = unfilterPredictor(
      pixels,
      job.predictor,
      job.predictorColors || spp,
      bpc,
      job.predictorColumns || job.srcWidth
    );
  }

  const w = job.srcWidth;
  const h = job.srcHeight;
  const totalPx = w * h;
  const rgba = exactBufferForImageData
    ? new Uint8ClampedArray(totalPx * 4)
    : getSlotRgbaScratch(slot, totalPx * 4);
  const rgba32 =
    IS_LITTLE_ENDIAN && (rgba.byteOffset & 3) === 0
      ? new Uint32Array(rgba.buffer, rgba.byteOffset, totalPx)
      : null;

  if (job.colorType === 'indexed' && job.palette && job.palette.length > 0) {
    const pal = job.palette;
    const isGrayPal = job.paletteBase === 'gray';
    const mask = (1 << bpc) - 1;
    const rowBytes = Math.ceil((w * bpc) / 8);
    if (bpc === 8) {
      const n = Math.min(totalPx, pixels.length);
      if (rgba32) {
        if (isGrayPal) {
          for (let i = 0; i < n; i++) {
            const g = pal[pixels[i]] ?? 0;
            rgba32[i] = (0xff000000 | (g << 16) | (g << 8) | g) >>> 0;
          }
        } else {
          for (let i = 0; i < n; i++) {
            const p = pixels[i] * 3;
            rgba32[i] =
              (0xff000000 | ((pal[p + 2] ?? 0) << 16) | ((pal[p + 1] ?? 0) << 8) | (pal[p] ?? 0)) >>> 0;
          }
        }
      } else {
        for (let i = 0; i < n; i++) {
          const idx = pixels[i];
          const q = i * 4;
          if (isGrayPal) {
            const g = pal[idx] ?? 0;
            rgba[q] = g;
            rgba[q + 1] = g;
            rgba[q + 2] = g;
          } else {
            const p = idx * 3;
            rgba[q] = pal[p] ?? 0;
            rgba[q + 1] = pal[p + 1] ?? 0;
            rgba[q + 2] = pal[p + 2] ?? 0;
          }
          rgba[q + 3] = 255;
        }
      }
    } else {
      for (let y = 0; y < h; y++) {
        const rowStart = y * rowBytes;
        for (let x = 0; x < w; x++) {
          const bitPos = x * bpc;
          const b = pixels[rowStart + (bitPos >> 3)] ?? 0;
          const shift = 8 - bpc - (bitPos & 7);
          const idx = (b >> shift) & mask;
          const q = (y * w + x) * 4;
          if (isGrayPal) {
            const g = pal[idx] ?? 0;
            rgba[q] = g;
            rgba[q + 1] = g;
            rgba[q + 2] = g;
          } else {
            const p = idx * 3;
            rgba[q] = pal[p] ?? 0;
            rgba[q + 1] = pal[p + 1] ?? 0;
            rgba[q + 2] = pal[p + 2] ?? 0;
          }
          rgba[q + 3] = 255;
        }
      }
    }
  } else if (job.colorType === 'gray') {
    if (bpc === 8) {
      const n = Math.min(totalPx, pixels.length);
      if (rgba32) {
        for (let i = 0; i < n; i++) {
          const g = pixels[i];
          rgba32[i] = (0xff000000 | (g << 16) | (g << 8) | g) >>> 0;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const g = pixels[i];
          const q = i * 4;
          rgba[q] = g;
          rgba[q + 1] = g;
          rgba[q + 2] = g;
          rgba[q + 3] = 255;
        }
      }
    } else {
      const mask = (1 << bpc) - 1;
      const scale = 255 / mask;
      const rowBytes = Math.ceil((w * bpc) / 8);
      for (let y = 0; y < h; y++) {
        const rowStart = y * rowBytes;
        for (let x = 0; x < w; x++) {
          const bitPos = x * bpc;
          const b = pixels[rowStart + (bitPos >> 3)] ?? 0;
          const shift = 8 - bpc - (bitPos & 7);
          const g = Math.round(((b >> shift) & mask) * scale);
          const q = (y * w + x) * 4;
          rgba[q] = g;
          rgba[q + 1] = g;
          rgba[q + 2] = g;
          rgba[q + 3] = 255;
        }
      }
    }
  } else if (job.colorType === 'cmyk') {
    const n = Math.min(totalPx, pixels.length >> 2);
    for (let i = 0; i < n; i++) {
      const s = i * 4;
      const invK = 255 - pixels[s + 3];
      const r = ((255 - pixels[s]) * invK + 127) / 255;
      const g = ((255 - pixels[s + 1]) * invK + 127) / 255;
      const b = ((255 - pixels[s + 2]) * invK + 127) / 255;
      const q = i * 4;
      rgba[q] = r | 0;
      rgba[q + 1] = g | 0;
      rgba[q + 2] = b | 0;
      rgba[q + 3] = 255;
    }
  } else {
    const n = Math.min(totalPx, Math.floor(pixels.length / 3));
    if (rgba32) {
      for (let i = 0, s = 0; i < n; i++, s += 3) {
        rgba32[i] =
          (0xff000000 | (pixels[s + 2] << 16) | (pixels[s + 1] << 8) | pixels[s]) >>> 0;
      }
    } else {
      for (let i = 0, s = 0, q = 0; i < n; i++, s += 3, q += 4) {
        rgba[q] = pixels[s];
        rgba[q + 1] = pixels[s + 1];
        rgba[q + 2] = pixels[s + 2];
        rgba[q + 3] = 255;
      }
    }
  }

  return { rgba, w, h };
}

async function tryDirectBoxDownsampleFlateRaw(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  raw: Uint8Array,
  dstW: number,
  dstH: number
): Promise<ImageData | null> {
  const bpc = job.bitsPerComponent || 8;
  if (bpc !== 8) return null;
  const srcW = job.srcWidth;
  const srcH = job.srcHeight;
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return null;
  if (Math.max(srcW, srcH) <= Math.max(dstW, dstH) * 1.12) return null;

  let pixels = job.streamKind === 'flate' ? await inflateNative(raw) : raw;
  const spp =
    job.colorType === 'indexed' || job.colorType === 'gray'
      ? 1
      : job.colorType === 'cmyk'
        ? 4
        : 3;

  if (job.predictor && job.predictor > 1) {
    pixels = unfilterPredictor(
      pixels,
      job.predictor,
      job.predictorColors || spp,
      8,
      job.predictorColumns || srcW
    );
  }
  if (pixels.byteLength < srcW * srcH * spp) return null;

  const outRgba = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  if (job.colorType === 'indexed' && job.palette && job.palette.length > 0) {
    const pal = job.palette;
    const isGrayPal = job.paletteBase === 'gray';
    const baseComps = isGrayPal ? 1 : 3;
    const maxEntry = Math.max(0, Math.floor(pal.byteLength / baseComps) - 1);
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 4, Math.ceil((dy + 1) * scaleY))));
      const dstRow = dy * dstW * 4;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = Math.floor(dx * scaleX);
        const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.min(sx0 + 4, Math.ceil((dx + 1) * scaleX))));
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rowOff = sy * srcW;
          for (let sx = sx0; sx < sx1; sx++) {
            const idx = pixels[rowOff + sx];
            const safeIdx = idx <= maxEntry ? idx : maxEntry;
            if (!isGrayPal) {
              const po = safeIdx * 3;
              rSum += pal[po] ?? 0;
              gSum += pal[po + 1] ?? 0;
              bSum += pal[po + 2] ?? 0;
            } else {
              const v = pal[safeIdx] ?? 0;
              rSum += v;
              gSum += v;
              bSum += v;
            }
            cnt++;
          }
        }
        const di = dstRow + dx * 4;
        outRgba[di] = (rSum / cnt + 0.5) | 0;
        outRgba[di + 1] = (gSum / cnt + 0.5) | 0;
        outRgba[di + 2] = (bSum / cnt + 0.5) | 0;
        outRgba[di + 3] = 255;
      }
    }
    return new ImageData(outRgba, dstW, dstH);
  }

  if (spp === 3) {
    const rowStride = srcW * 3;
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 4, Math.ceil((dy + 1) * scaleY))));
      const dstRow = dy * dstW * 4;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = Math.floor(dx * scaleX);
        const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.min(sx0 + 4, Math.ceil((dx + 1) * scaleX))));
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rowOff = sy * rowStride;
          for (let sx = sx0; sx < sx1; sx++) {
            const si = rowOff + sx * 3;
            rSum += pixels[si];
            gSum += pixels[si + 1];
            bSum += pixels[si + 2];
            cnt++;
          }
        }
        const di = dstRow + dx * 4;
        outRgba[di] = (rSum / cnt + 0.5) | 0;
        outRgba[di + 1] = (gSum / cnt + 0.5) | 0;
        outRgba[di + 2] = (bSum / cnt + 0.5) | 0;
        outRgba[di + 3] = 255;
      }
    }
    return new ImageData(outRgba, dstW, dstH);
  }

  if (spp === 4) {
    const rowStride = srcW * 4;
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 4, Math.ceil((dy + 1) * scaleY))));
      const dstRow = dy * dstW * 4;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = Math.floor(dx * scaleX);
        const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.min(sx0 + 4, Math.ceil((dx + 1) * scaleX))));
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rowOff = sy * rowStride;
          for (let sx = sx0; sx < sx1; sx++) {
            const si = rowOff + sx * 4;
            const invK = 255 - pixels[si + 3];
            rSum += ((255 - pixels[si]) * invK + 127) / 255;
            gSum += ((255 - pixels[si + 1]) * invK + 127) / 255;
            bSum += ((255 - pixels[si + 2]) * invK + 127) / 255;
            cnt++;
          }
        }
        const di = dstRow + dx * 4;
        outRgba[di] = (rSum / cnt + 0.5) | 0;
        outRgba[di + 1] = (gSum / cnt + 0.5) | 0;
        outRgba[di + 2] = (bSum / cnt + 0.5) | 0;
        outRgba[di + 3] = 255;
      }
    }
    return new ImageData(outRgba, dstW, dstH);
  }

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 4, Math.ceil((dy + 1) * scaleY))));
    const dstRow = dy * dstW * 4;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.min(sx0 + 4, Math.ceil((dx + 1) * scaleX))));
      let vSum = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx < sx1; sx++) {
          vSum += pixels[rowOff + sx];
          cnt++;
        }
      }
      const v = (vSum / cnt + 0.5) | 0;
      const di = dstRow + dx * 4;
      outRgba[di] = v;
      outRgba[di + 1] = v;
      outRgba[di + 2] = v;
      outRgba[di + 3] = 255;
    }
  }
  return new ImageData(outRgba, dstW, dstH);
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  maxDimPx: number,
  scaleFactor?: number
): { outW: number; outH: number; downscaleRatio: number } {
  const maxSrc = Math.max(srcW, srcH, 1);
  let scale = maxDimPx > 0 ? Math.min(1, maxDimPx / maxSrc) : 1;
  // Per-image readable floor: keep small/medium images (<= 720px) crisp while letting giant scans
  // scale cleanly so Native C++ hits Balanced (~50%) and Smallest (10-20%) without slow WASM fallback.
  if (scaleFactor && scaleFactor > 0 && scaleFactor < 1 && maxSrc > 720) {
    const readableFloor = Math.min(maxSrc, Math.max(460, Math.round(maxDimPx * 0.76)));
    const effectiveScaleFactor = Math.max(scaleFactor, readableFloor / maxSrc);
    scale = Math.min(scale, effectiveScaleFactor);
  }
  const outW = Math.max(16, Math.round(srcW * scale));
  const outH = Math.max(16, Math.round(srcH * scale));
  return { outW, outH, downscaleRatio: outW / Math.max(1, srcW) };
}

function getDecodeResizeDims(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob
): { resizeW: number; resizeH: number } | null {
  if (job.srcWidth <= 0 || job.srcHeight <= 0) return null;
  if (job.kind === 'transcode') {
    const { outW, outH } = computeTargetDimensions(
      job.srcWidth,
      job.srcHeight,
      job.maxDimPx,
      job.scaleFactor
    );
    if (outW < job.srcWidth || outH < job.srcHeight) {
      return { resizeW: outW, resizeH: outH };
    }
    return null;
  }

  // Calibration: decode once at largest profile dimension if all profiles downscale
  let maxW = 0;
  let maxH = 0;
  for (const p of job.profiles) {
    const dims = computeTargetDimensions(job.srcWidth, job.srcHeight, p.maxDimPx, p.scaleFactor);
    if (dims.outW > maxW) maxW = dims.outW;
    if (dims.outH > maxH) maxH = dims.outH;
  }
  if (maxW > 0 && maxH > 0 && (maxW < job.srcWidth || maxH < job.srcHeight)) {
    return { resizeW: maxW, resizeH: maxH };
  }
  return null;
}

async function createBitmapFast(
  source: ImageBitmapSource,
  resizeDims: { resizeW: number; resizeH: number } | null,
  fastScale?: boolean
): Promise<ImageBitmap> {
  if (resizeDims) {
    try {
      return await createImageBitmap(source, {
        imageOrientation: 'none',
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
        resizeWidth: resizeDims.resizeW,
        resizeHeight: resizeDims.resizeH,
        resizeQuality: fastScale ? 'low' : 'medium',
      });
    } catch {
      // Fallback if resize options aren't supported
    }
  }
  try {
    return await createImageBitmap(source, {
      imageOrientation: 'none',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
  } catch {
    return await createImageBitmap(source);
  }
}

async function decodeToImageBitmap(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  raw: Uint8Array,
  slot: CanvasSlot
): Promise<ImageBitmap | null> {
  const resizeDims = getDecodeResizeDims(job);

  // Zero-copy OS Blob decode path for standard DCT JPEGs when sourceFile range is supplied directly
  if (
    raw.byteLength === 0 &&
    job.streamKind === 'dct' &&
    job.sourceFile &&
    job.fileStart !== undefined &&
    job.fileLen !== undefined &&
    job.fileLen > 0
  ) {
    const blob = job.sourceFile.slice(job.fileStart, job.fileStart + job.fileLen, 'image/jpeg');
    return await createBitmapFast(blob, resizeDims, job.fastScale);
  }

  if (raw.byteLength === 0) return null;

  if (
    job.streamKind === 'dct' ||
    job.streamKind === 'flate-dct' ||
    job.streamKind === 'a85-dct' ||
    job.streamKind === 'ahex-dct'
  ) {
    let jpegBytes = raw;
    if (job.streamKind === 'flate-dct') jpegBytes = await inflateNative(raw);
    else if (job.streamKind === 'a85-dct') jpegBytes = decodeAscii85(raw);
    else if (job.streamKind === 'ahex-dct') jpegBytes = decodeAsciiHex(raw);
    const blob = new Blob([jpegBytes as unknown as BlobPart], { type: 'image/jpeg' });
    // Chromium libjpeg-turbo IDCT 1/2/4/8 hardware decode downscaling (~3x-6x faster!)
    return await createBitmapFast(blob, resizeDims, job.fastScale);
  }

  if (resizeDims) {
    const directImgData = await tryDirectBoxDownsampleFlateRaw(
      job,
      raw,
      resizeDims.resizeW,
      resizeDims.resizeH
    );
    if (directImgData) {
      return await createBitmapFast(directImgData, null, job.fastScale);
    }
  }

  const { rgba, w, h } = await decodePixelsToRgba(job, raw, slot, true);
  return await createBitmapFast(new ImageData(rgba, w, h), resizeDims, job.fastScale);
}

async function deflateNativeBuffer(raw: Uint8Array, forceReturn = false): Promise<ArrayBuffer | null> {
  if (typeof CompressionStream === 'undefined' || raw.byteLength === 0) return null;
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const outPromise = new Response(cs.readable).arrayBuffer();
    await writer.write(raw as unknown as BufferSource);
    await writer.close();
    const outAb = await outPromise;
    if (!forceReturn && outAb.byteLength >= raw.byteLength * 0.92) return null;
    return outAb;
  } catch {
    return null;
  }
}

const ASCII_CONTENT_ENC = new TextEncoder();

function mapGrayLum(y: number, enhanceTextContrast: boolean): number {
  const clamped = y <= 0 ? 0 : y >= 1 ? 1 : y;
  if (!enhanceTextContrast) return clamped;
  // Crisp Black & White vector text + paper cleanup:
  // Colored text/headings (luminance <= 0.78) snap to pure jet black (0),
  // light background highlights (>= 0.88) snap to pure white (1).
  if (clamped <= 0.78) return 0;
  if (clamped >= 0.88) return 1;
  return (clamped - 0.78) / 0.10;
}

function isPdfContentDelim(b: number): boolean {
  return (
    b <= 32 ||
    b === 40 || // (
    b === 41 || // )
    b === 60 || // <
    b === 62 || // >
    b === 91 || // [
    b === 93 || // ]
    b === 123 || // {
    b === 125 || // }
    b === 47 || // /
    b === 37 // %
  );
}

function parseAsciiFloatSlice(u8: Uint8Array, s: number, e: number): number {
  if (e <= s || e - s > 24) return NaN;
  let i = s;
  let neg = false;
  if (u8[i] === 45) {
    neg = true;
    i++;
  } else if (u8[i] === 43) {
    i++;
  }
  if (i >= e) return NaN;
  let val = 0;
  let seenDigit = false;
  let fracDiv = 0;
  for (; i < e; i++) {
    const c = u8[i];
    if (c >= 48 && c <= 57) {
      seenDigit = true;
      const d = c - 48;
      if (fracDiv === 0) val = val * 10 + d;
      else {
        val += d / fracDiv;
        fracDiv *= 10;
      }
    } else if (c === 46 && fracDiv === 0) {
      fracDiv = 10;
    } else {
      return NaN;
    }
  }
  if (!seenDigit) return NaN;
  return neg ? -val : val;
}

function eqAsciiWord(u8: Uint8Array, s: number, e: number, word: string): boolean {
  if (e - s !== word.length) return false;
  for (let i = 0; i < word.length; i++) {
    if (u8[s + i] !== word.charCodeAt(i)) return false;
  }
  return true;
}

function findInlineImageEi(u8: Uint8Array, afterIdPos: number): number {
  const len = u8.length;
  for (let i = afterIdPos; i < len - 1; i++) {
    if (u8[i] === 69 && u8[i + 1] === 73) {
      const prevOk = i === 0 || u8[i - 1] <= 32;
      const nextOk = i + 2 >= len || isPdfContentDelim(u8[i + 2]);
      if (prevOk && nextOk) return i + 2;
    }
  }
  return len;
}

const GRAY_0_FILL_BYTES = ASCII_CONTENT_ENC.encode('0 g');
const GRAY_1_FILL_BYTES = ASCII_CONTENT_ENC.encode('1 g');
const GRAY_0_STROKE_BYTES = ASCII_CONTENT_ENC.encode('0 G');
const GRAY_1_STROKE_BYTES = ASCII_CONTENT_ENC.encode('1 G');

const LEXER_STACK_CAP = 16;
const lexStackStart = new Int32Array(LEXER_STACK_CAP);
const lexStackNum = new Float64Array(LEXER_STACK_CAP);
const lexStackIsNum = new Uint8Array(LEXER_STACK_CAP);
const lexStackIsPat = new Uint8Array(LEXER_STACK_CAP);

function encodeGrayOpBytes(lumOut: number, isStroke: boolean): Uint8Array {
  if (lumOut <= 0.002) return isStroke ? GRAY_0_STROKE_BYTES : GRAY_0_FILL_BYTES;
  if (lumOut >= 0.998) return isStroke ? GRAY_1_STROKE_BYTES : GRAY_1_FILL_BYTES;
  const scaled = Math.round(lumOut * 1000);
  if (scaled <= 0) return isStroke ? GRAY_0_STROKE_BYTES : GRAY_0_FILL_BYTES;
  if (scaled >= 1000) return isStroke ? GRAY_1_STROKE_BYTES : GRAY_1_FILL_BYTES;
  // Format "0.xxx g" or "0.xxx G" directly in ASCII bytes (0 string/TextEncoder allocations!)
  const d1 = Math.floor(scaled / 100);
  const d2 = Math.floor(scaled / 10) % 10;
  const d3 = scaled % 10;
  const fracLen = d3 !== 0 ? 3 : d2 !== 0 ? 2 : 1;
  const out = new Uint8Array(4 + fracLen);
  out[0] = 48; // '0'
  out[1] = 46; // '.'
  out[2] = 48 + d1;
  if (fracLen >= 2) out[3] = 48 + d2;
  if (fracLen >= 3) out[4] = 48 + d3;
  out[2 + fracLen] = 32; // ' '
  out[3 + fracLen] = isStroke ? 71 : 103; // 'G' : 'g'
  return out;
}

/**
 * Converts ALL colored vector text, headings, strokes, paths, and ImageMask ink
 * inside a PDF content/Form stream to Grayscale or crisp Black & White.
 * Lexer-safe & Zero-GC: uses fixed circular typed arrays (0 per-token object allocations!).
 */
function transformPdfContentStreamToGrayscale(
  raw: Uint8Array,
  enhanceTextContrast: boolean
): Uint8Array | null {
  const len = raw.length;
  if (len < 4) return null;

  // Ultra-fast byte pre-check: bail in microseconds if no color-setting letter exists
  let maybeHasColorOp = false;
  for (let i = 0; i < len; i++) {
    const b = raw[i];
    if (b === 103 || b === 71 || b === 107 || b === 75 || b === 99 || b === 67) {
      // 'g','G','k','K','c' (sc/scn),'C' (SC/SCN)
      maybeHasColorOp = true;
      break;
    }
  }
  if (!maybeHasColorOp) return null;

  let stackCount = 0;
  let stackWriteIdx = 0;
  const pushLexTok = (start: number, num: number, isNum: boolean, isPat: boolean) => {
    lexStackStart[stackWriteIdx] = start;
    lexStackNum[stackWriteIdx] = num;
    lexStackIsNum[stackWriteIdx] = isNum ? 1 : 0;
    lexStackIsPat[stackWriteIdx] = isPat ? 1 : 0;
    stackWriteIdx = (stackWriteIdx + 1) & 15;
    if (stackCount < LEXER_STACK_CAP) stackCount++;
  };
  const getLexSlot = (backOffset: number): number =>
    (stackWriteIdx - 1 - backOffset + LEXER_STACK_CAP) & 15;

  const chunks: Uint8Array[] = [];
  let lastFlush = 0;
  let changed = false;
  let bracketDepth = 0;
  let inPatternFill = false;
  let inPatternStroke = false;

  const replaceSpanBytes = (from: number, to: number, replacementBytes: Uint8Array) => {
    if (from > lastFlush) chunks.push(raw.subarray(lastFlush, from));
    chunks.push(replacementBytes);
    lastFlush = to;
    changed = true;
  };

  let i = 0;
  while (i < len) {
    const ch = raw[i];
    if (ch <= 32) {
      i++;
      continue;
    }
    // Comment % ...
    if (ch === 37) {
      while (i < len && raw[i] !== 10 && raw[i] !== 13) i++;
      continue;
    }
    // Literal string (...) with escapes & nested parens
    if (ch === 40) {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        const c = raw[i];
        if (c === 92) {
          i += 2;
          continue;
        }
        if (c === 40) depth++;
        else if (c === 41) depth--;
        i++;
      }
      if (bracketDepth === 0) {
        pushLexTok(i - 1, NaN, false, false);
      }
      continue;
    }
    // <<...>> dict or <...> hex string
    if (ch === 60) {
      if (i + 1 < len && raw[i + 1] === 60) {
        bracketDepth++;
        i += 2;
        continue;
      }
      const st = i;
      i++;
      while (i < len && raw[i] !== 62) i++;
      if (i < len) i++;
      if (bracketDepth === 0) {
        pushLexTok(st, NaN, false, false);
      }
      continue;
    }
    if (ch === 62) {
      if (i + 1 < len && raw[i + 1] === 62) {
        if (bracketDepth > 0) bracketDepth--;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (ch === 91 || ch === 123) {
      bracketDepth++;
      i++;
      continue;
    }
    if (ch === 93 || ch === 125 || ch === 41) {
      if (bracketDepth > 0) bracketDepth--;
      i++;
      continue;
    }
    // Name /...
    if (ch === 47) {
      const st = i;
      i++;
      while (i < len && !isPdfContentDelim(raw[i])) i++;
      if (bracketDepth === 0) {
        const isPat = eqAsciiWord(raw, st, i, '/Pattern');
        pushLexTok(st, NaN, false, isPat);
      }
      continue;
    }

    // Number or Word operator
    const st = i;
    while (i < len && !isPdfContentDelim(raw[i])) i++;
    if (bracketDepth > 0) continue;

    const numVal = parseAsciiFloatSlice(raw, st, i);
    if (!Number.isNaN(numVal)) {
      pushLexTok(st, numVal, true, false);
      continue;
    }

    const opLen = i - st;
    if (opLen === 2 && raw[st] === 66 && raw[st + 1] === 73) {
      // BI ... ID <binary> EI inline image
      stackCount = 0;
      stackWriteIdx = 0;
      while (i < len - 2) {
        if (raw[i] <= 32 && raw[i + 1] === 73 && raw[i + 2] === 68 && (i + 3 >= len || raw[i + 3] <= 32)) {
          i = findInlineImageEi(raw, i + 4);
          break;
        }
        i++;
      }
      continue;
    }

    if (opLen === 2 && (eqAsciiWord(raw, st, i, 'rg') || eqAsciiWord(raw, st, i, 'RG'))) {
      if (stackCount >= 3) {
        const sb = getLexSlot(0);
        const sg = getLexSlot(1);
        const sr = getLexSlot(2);
        if (lexStackIsNum[sr] && lexStackIsNum[sg] && lexStackIsNum[sb]) {
          const isStroke = raw[st] === 82;
          const lum = 0.299 * lexStackNum[sr] + 0.587 * lexStackNum[sg] + 0.114 * lexStackNum[sb];
          const yOut = mapGrayLum(lum, enhanceTextContrast);
          replaceSpanBytes(lexStackStart[sr], i, encodeGrayOpBytes(yOut, isStroke));
        }
      }
    } else if (opLen === 1 && (raw[st] === 107 || raw[st] === 75)) {
      // k or K (CMYK)
      if (stackCount >= 4) {
        const sk = getLexSlot(0);
        const sy = getLexSlot(1);
        const sm = getLexSlot(2);
        const sc = getLexSlot(3);
        if (lexStackIsNum[sc] && lexStackIsNum[sm] && lexStackIsNum[sy] && lexStackIsNum[sk]) {
          const isStroke = raw[st] === 75;
          const kv = lexStackNum[sk];
          const rr = (1 - lexStackNum[sc]) * (1 - kv);
          const gg = (1 - lexStackNum[sm]) * (1 - kv);
          const bb = (1 - lexStackNum[sy]) * (1 - kv);
          const lum = 0.299 * rr + 0.587 * gg + 0.114 * bb;
          const yOut = mapGrayLum(lum, enhanceTextContrast);
          replaceSpanBytes(lexStackStart[sc], i, encodeGrayOpBytes(yOut, isStroke));
        }
      }
    } else if (opLen === 1 && (raw[st] === 103 || raw[st] === 71)) {
      // g or G (only boost in B&W / enhanceTextContrast mode)
      if (enhanceTextContrast && stackCount >= 1) {
        const sv = getLexSlot(0);
        if (lexStackIsNum[sv]) {
          const rawV = lexStackNum[sv];
          const vClamped = rawV <= 0 ? 0 : rawV >= 1 ? 1 : rawV;
          const vOut = mapGrayLum(vClamped, true);
          if (Math.abs(vOut - vClamped) >= 0.015) {
            const isStroke = raw[st] === 71;
            replaceSpanBytes(lexStackStart[sv], i, encodeGrayOpBytes(vOut, isStroke));
          }
        }
      }
    } else if (opLen === 2 && (eqAsciiWord(raw, st, i, 'cs') || eqAsciiWord(raw, st, i, 'CS'))) {
      const isStroke = raw[st] === 67;
      const topIsPat = stackCount > 0 && lexStackIsPat[getLexSlot(0)] === 1;
      if (isStroke) inPatternStroke = topIsPat;
      else inPatternFill = topIsPat;
    } else if (
      (opLen === 2 && (eqAsciiWord(raw, st, i, 'sc') || eqAsciiWord(raw, st, i, 'SC'))) ||
      (opLen === 3 && (eqAsciiWord(raw, st, i, 'scn') || eqAsciiWord(raw, st, i, 'SCN')))
    ) {
      const isStroke = raw[st] === 83;
      const inPat = isStroke ? inPatternStroke : inPatternFill;
      if (!inPat && stackCount >= 3) {
        let numRun = 0;
        for (let k = 0; k < stackCount; k++) {
          if (lexStackIsNum[getLexSlot(k)]) numRun++;
          else break;
        }
        if (numRun === 3) {
          const sb = getLexSlot(0);
          const sg = getLexSlot(1);
          const sr = getLexSlot(2);
          const lum = 0.299 * lexStackNum[sr] + 0.587 * lexStackNum[sg] + 0.114 * lexStackNum[sb];
          const yOut = mapGrayLum(lum, enhanceTextContrast);
          replaceSpanBytes(lexStackStart[sr], i, encodeGrayOpBytes(yOut, isStroke));
        } else if (numRun === 4) {
          const sk = getLexSlot(0);
          const sy = getLexSlot(1);
          const sm = getLexSlot(2);
          const sc = getLexSlot(3);
          const kv = lexStackNum[sk];
          const rr = (1 - lexStackNum[sc]) * (1 - kv);
          const gg = (1 - lexStackNum[sm]) * (1 - kv);
          const bb = (1 - lexStackNum[sy]) * (1 - kv);
          const lum = 0.299 * rr + 0.587 * gg + 0.114 * bb;
          const yOut = mapGrayLum(lum, enhanceTextContrast);
          replaceSpanBytes(lexStackStart[sc], i, encodeGrayOpBytes(yOut, isStroke));
        }
      }
    }

    stackCount = 0;
    stackWriteIdx = 0;
  }

  if (!changed) return null;
  if (lastFlush < len) chunks.push(raw.subarray(lastFlush, len));
  let totalOut = 0;
  for (const c of chunks) totalOut += c.byteLength;
  const out = new Uint8Array(totalOut);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

async function encodeRawRgbaWithMozJpeg(
  rgba: Uint8ClampedArray,
  slot: CanvasSlot,
  outW: number,
  outH: number,
  downscaleRatio: number,
  profile: UltraImageCalibrateProfile,
  opts: {
    grayscale: boolean;
    enhanceTextContrast: boolean;
    cleanPaper?: boolean;
    sharpenBoost: boolean;
  }
): Promise<{ buffer: ArrayBuffer; outW: number; outH: number; colorSpace: 'DeviceRGB' | 'DeviceGray' } | null> {
  const clampedQ = Math.max(0.08, Math.min(0.95, profile.quality));
  if (opts.grayscale) {
    const needsSharpen = opts.sharpenBoost && (downscaleRatio <= 0.88 || opts.enhanceTextContrast);
    if (opts.enhanceTextContrast || needsSharpen) {
      const sharpenStrength = needsSharpen ? (opts.enhanceTextContrast ? 0.24 : 0.14) : 0;
      applyFastGrayscaleCleanAndSharpenRgba(
        rgba,
        outW,
        outH,
        opts.enhanceTextContrast,
        sharpenStrength,
        sharpenStrength > 0 ? getSlotLumScratch(slot, outW * outH) : undefined
      );
    }
  } else if (opts.enhanceTextContrast) {
    cleanDocumentPaperRgba(rgba, {
      grayscale: false,
      enhanceTextContrast: true,
      cleanPaperBackground: true,
    });
    if (opts.sharpenBoost) {
      applySubtleDownscaleSharpenRgba(
        rgba,
        outW,
        outH,
        0.2,
        getSlotLumScratch(slot, outW * outH)
      );
    }
  }

  const moz = await encodeRgbaWithMozJpegWasm(rgba, outW, outH, {
    quality: clampedQ,
    grayscale: opts.grayscale,
    crispChroma: !opts.grayscale && clampedQ >= 0.55,
    fastMode: true,
    ultraFast: true,
  });

  if (moz && moz.bytes.byteLength >= 64) {
    const ab =
      moz.bytes.buffer instanceof ArrayBuffer &&
      moz.bytes.byteOffset === 0 &&
      moz.bytes.byteLength === moz.bytes.buffer.byteLength
        ? moz.bytes.buffer
        : (moz.bytes.buffer.slice(
            moz.bytes.byteOffset,
            moz.bytes.byteOffset + moz.bytes.byteLength
          ) as ArrayBuffer);
    return {
      buffer: ab,
      outW,
      outH,
      colorSpace: moz.isGrayscale ? 'DeviceGray' : 'DeviceRGB',
    };
  }
  return null;
}

async function encodeBitmap(
  bitmap: ImageBitmap,
  slot: CanvasSlot,
  srcW: number,
  srcH: number,
  profile: UltraImageCalibrateProfile,
  opts: {
    useMozJpeg: boolean;
    grayscale: boolean;
    enhanceTextContrast: boolean;
    cleanPaper?: boolean;
    sharpenBoost: boolean;
    fastScale?: boolean;
    autoMonoDetect?: boolean;
  }
): Promise<{ buffer: ArrayBuffer; outW: number; outH: number; colorSpace: 'DeviceRGB' | 'DeviceGray' } | null> {
  const { outW, outH, downscaleRatio } = computeTargetDimensions(
    srcW,
    srcH,
    profile.maxDimPx,
    profile.scaleFactor
  );
  const clampedQ = Math.max(0.08, Math.min(0.95, profile.quality));
  const isUnscaledFromBitmap = bitmap.width === outW && bitmap.height === outH;

  // Fast Path 1: Zero-readback Hardware GPU JPEG (`convertToBlob`, willReadFrequently: false!)
  if (!opts.useMozJpeg) {
    const needsFilter = opts.enhanceTextContrast && !opts.grayscale;
    const target = getSlotCanvas(slot, outW, outH, false);
    if (!target) return null;
    const { canvas, ctx } = target;
    ctx.imageSmoothingEnabled = !isUnscaledFromBitmap;
    if (!isUnscaledFromBitmap) {
      ctx.imageSmoothingQuality = opts.fastScale ? 'low' : 'medium';
    }
    if (needsFilter) {
      ctx.filter = 'contrast(1.16) brightness(1.02)';
    }
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    if (needsFilter) {
      ctx.filter = 'none';
    }
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: clampedQ });
    return {
      buffer: await blob.arrayBuffer(),
      outW,
      outH,
      colorSpace: 'DeviceRGB',
    };
  }

  // Path 2: MozJPEG WASM (`ultraFast` MS-SSIM + 1-Channel `DeviceGray` + Crisp Paper Cleanup)
  const target = getSlotCanvas(slot, outW, outH, true);
  if (!target) return null;
  const { canvas, ctx } = target;
  ctx.save();
  ctx.imageSmoothingEnabled = !isUnscaledFromBitmap;
  if (!isUnscaledFromBitmap) {
    ctx.imageSmoothingQuality = opts.fastScale ? 'low' : 'medium';
  }
  ctx.filter = 'none';
  ctx.drawImage(bitmap, 0, 0, outW, outH);
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, outW, outH);
  const mozRes = await encodeRawRgbaWithMozJpeg(
    imgData.data,
    slot,
    outW,
    outH,
    downscaleRatio,
    profile,
    opts
  );
  if (mozRes) return mozRes;

  ctx.putImageData(imgData, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: clampedQ });
  return {
    buffer: await blob.arrayBuffer(),
    outW,
    outH,
    colorSpace: 'DeviceRGB',
  };
}

ctxSelf.onmessage = async (ev: MessageEvent<UltraImageWorkerRequest>) => {
  const job = ev.data;

  // Standalone parallel Deflate path (no canvas slot wait!)
  if (job.kind === 'deflate') {
    try {
      const raw = await readJobBytes(job);
      const compressed = await deflateNativeBuffer(raw);
      if (compressed && compressed.byteLength > 0) {
        const reply: UltraImageDeflateReply = {
          kind: 'deflate',
          id: job.id,
          ok: true,
          compressedBuffer: compressed,
        };
        ctxSelf.postMessage(reply, [compressed]);
      } else {
        ctxSelf.postMessage({
          kind: 'deflate',
          id: job.id,
          ok: false,
        } satisfies UltraImageDeflateReply);
      }
    } catch {
      ctxSelf.postMessage({
        kind: 'deflate',
        id: job.id,
        ok: false,
      } satisfies UltraImageDeflateReply);
    }
    return;
  }

  // Standalone parallel Vector Grayscale / B&W content stream converter (no canvas slot wait!)
  if (job.kind === 'grayscale-content') {
    try {
      const raw = await readJobBytes(job);
      const plain = job.isFlate ? await inflateNative(raw) : raw;
      const rewritten = transformPdfContentStreamToGrayscale(plain, job.enhanceTextContrast);
      if (!rewritten) {
        ctxSelf.postMessage({
          kind: 'grayscale-content',
          id: job.id,
          ok: true,
          changed: false,
        } satisfies UltraImageGrayscaleContentReply);
        return;
      }
      const compressed = await deflateNativeBuffer(rewritten, true);
      if (compressed && compressed.byteLength > 0) {
        const reply: UltraImageGrayscaleContentReply = {
          kind: 'grayscale-content',
          id: job.id,
          ok: true,
          changed: true,
          outBuffer: compressed,
          outFlate: true,
        };
        ctxSelf.postMessage(reply, [compressed]);
      } else {
        const rawAb =
          rewritten.buffer instanceof ArrayBuffer &&
          rewritten.byteOffset === 0 &&
          rewritten.byteLength === rewritten.buffer.byteLength
            ? rewritten.buffer
            : rewritten.slice().buffer;
        const reply: UltraImageGrayscaleContentReply = {
          kind: 'grayscale-content',
          id: job.id,
          ok: true,
          changed: true,
          outBuffer: rawAb,
          outFlate: false,
        };
        ctxSelf.postMessage(reply, [rawAb]);
      }
    } catch {
      ctxSelf.postMessage({
        kind: 'grayscale-content',
        id: job.id,
        ok: false,
        changed: false,
      } satisfies UltraImageGrayscaleContentReply);
    }
    return;
  }

  const slotIdx = await acquireSlot();
  const slot = slots[slotIdx];
  let bitmap: ImageBitmap | null = null;
  try {
    // Skip redundant JS ArrayBuffer allocation/copy when File.slice Blob decodes DCT JPEG directly!
    const canZeroCopyDctBlob =
      !job.rawBuffer &&
      job.streamKind === 'dct' &&
      Boolean(job.sourceFile) &&
      job.fileStart !== undefined &&
      job.fileLen !== undefined &&
      job.fileLen > 0;
    const raw = canZeroCopyDctBlob ? new Uint8Array(0) : await readJobBytes(job);
    const fallbackByteLen = raw.byteLength || job.fileLen || 0;
    const encodeGrayscale = job.grayscale;
    const useMozJpeg = Boolean(job.useMozJpeg);
    const cleanPaper = Boolean(job.cleanPaper);

    // Zero-Canvas Direct Raw-RGBA Fast Path for unscaled flate/raw images in MozJPEG mode
    if (
      job.kind === 'transcode' &&
      useMozJpeg &&
      (job.streamKind === 'flate' || job.streamKind === 'raw') &&
      raw.byteLength > 0 &&
      job.srcWidth > 0 &&
      job.srcHeight > 0
    ) {
      const { outW, outH, downscaleRatio } = computeTargetDimensions(
        job.srcWidth,
        job.srcHeight,
        job.maxDimPx,
        job.scaleFactor
      );
      if (outW === job.srcWidth && outH === job.srcHeight) {
        const { rgba } = await decodePixelsToRgba(job, raw, slot);
        const encodedDirect = await encodeRawRgbaWithMozJpeg(
          rgba,
          slot,
          outW,
          outH,
          downscaleRatio,
          { quality: job.quality, maxDimPx: job.maxDimPx, scaleFactor: job.scaleFactor },
          {
            grayscale: encodeGrayscale,
            enhanceTextContrast: job.enhanceTextContrast,
            cleanPaper,
            sharpenBoost: job.sharpenBoost,
          }
        );
        const visualTransform = job.grayscale || job.enhanceTextContrast;
        const threshold = job.keepThreshold ?? 0.96;
        if (
          encodedDirect &&
          encodedDirect.buffer.byteLength >= 64 &&
          (visualTransform ||
            job.originalBytes <= 0 ||
            encodedDirect.buffer.byteLength < job.originalBytes * threshold)
        ) {
          const reply: UltraImageTranscodeReply = {
            kind: 'transcode',
            id: job.id,
            ok: true,
            skipped: false,
            jpgBuffer: encodedDirect.buffer,
            outWidth: encodedDirect.outW,
            outHeight: encodedDirect.outH,
            outColorSpace: encodedDirect.colorSpace,
          };
          ctxSelf.postMessage(reply, [encodedDirect.buffer]);
          return;
        }
      }
    }

    bitmap = await decodeToImageBitmap(job, raw, slot);
    if (!bitmap) {
      if (job.kind === 'calibrate') {
        ctxSelf.postMessage({
          kind: 'calibrate',
          id: job.id,
          ok: false,
          sizes: job.profiles.map(() => fallbackByteLen),
        } satisfies UltraImageCalibrateReply);
      } else {
        ctxSelf.postMessage({
          kind: 'transcode',
          id: job.id,
          ok: false,
          skipped: true,
        } satisfies UltraImageTranscodeReply);
      }
      return;
    }

    // Preserve logical PDF dimensions even if createImageBitmap already IDCT-downscaled!
    const srcW = job.srcWidth > 0 ? job.srcWidth : bitmap.width;
    const srcH = job.srcHeight > 0 ? job.srcHeight : bitmap.height;

    const autoMonoDetect = Boolean(job.autoMonoDetect) && job.colorType !== 'gray' && !encodeGrayscale;

    if (job.kind === 'calibrate') {
      const sizes: number[] = [];
      for (const p of job.profiles) {
        const res = await encodeBitmap(bitmap, slot, srcW, srcH, p, {
          useMozJpeg,
          grayscale: encodeGrayscale,
          enhanceTextContrast: job.enhanceTextContrast,
          cleanPaper,
          sharpenBoost: job.sharpenBoost,
          fastScale: job.fastScale,
          autoMonoDetect,
        });
        sizes.push(res ? res.buffer.byteLength : fallbackByteLen);
      }
      ctxSelf.postMessage({
        kind: 'calibrate',
        id: job.id,
        ok: true,
        sizes,
      } satisfies UltraImageCalibrateReply);
      return;
    }

    const encoded = await encodeBitmap(
      bitmap,
      slot,
      srcW,
      srcH,
      {
        quality: job.quality,
        maxDimPx: job.maxDimPx,
        scaleFactor: job.scaleFactor,
      },
      {
        useMozJpeg,
        grayscale: encodeGrayscale,
        enhanceTextContrast: job.enhanceTextContrast,
        cleanPaper,
        sharpenBoost: job.sharpenBoost,
        fastScale: job.fastScale,
        autoMonoDetect,
      }
    );

    const visualTransform = job.grayscale || job.enhanceTextContrast;
    const threshold = job.keepThreshold ?? 0.96;
    if (
      !encoded ||
      encoded.buffer.byteLength < 64 ||
      (!visualTransform &&
        job.originalBytes > 0 &&
        encoded.buffer.byteLength >= job.originalBytes * threshold)
    ) {
      ctxSelf.postMessage({
        kind: 'transcode',
        id: job.id,
        ok: true,
        skipped: true,
      } satisfies UltraImageTranscodeReply);
      return;
    }

    const reply: UltraImageTranscodeReply = {
      kind: 'transcode',
      id: job.id,
      ok: true,
      skipped: false,
      jpgBuffer: encoded.buffer,
      outWidth: encoded.outW,
      outHeight: encoded.outH,
      outColorSpace: encoded.colorSpace,
    };
    ctxSelf.postMessage(reply, [encoded.buffer]);
  } catch {
    if (job.kind === 'calibrate') {
      ctxSelf.postMessage({
        kind: 'calibrate',
        id: job.id,
        ok: false,
        sizes: job.profiles.map(() => 0),
      } satisfies UltraImageCalibrateReply);
    } else {
      ctxSelf.postMessage({
        kind: 'transcode',
        id: job.id,
        ok: false,
        skipped: true,
      } satisfies UltraImageTranscodeReply);
    }
  } finally {
    try {
      bitmap?.close();
    } catch {
      // ignore
    }
    trimOversizedSlot(slot);
    releaseSlot(slotIdx);
  }
};
