/// <reference lib="webworker" />
/**
 * Ultra-Scale Direct v4 — Clean-Sheet High-Throughput Image & Stream Worker
 *
 * Engineered for 10 GB+ / 1,000,000+ page PDFs across 4 GB / 6 GB phones,
 * tablets, laptops, and desktops:
 *   - Single-pass Flate inflate + branchless PNG predictor unfiltering (never decodes twice).
 *   - Direct Uint32Array box downsampling (zero inner-loop division, integer CMYK).
 *   - LUT-accelerated 1/2/4-bit gray & indexed unpacking.
 *   - Zero-readback GPU OffscreenCanvas.convertToBlob for ultra-fast Balanced / Best Quality.
 *   - MozJPEG WASM (MS-SSIM QT2 + DeviceGray + fast paper cleanup) for Smallest & Best Quality B&W.
 *   - Strict OffscreenCanvas & RGBA scratch trimming to prevent OOM on 4 GB / 6 GB mobile devices.
 *   - Lazy JPEG 2000 (/JPXDecode) & inverted CMYK JPEG decoding via pdfjs-dist.
 *   - Worker-side Deflate & binary PDF content-stream grayscale converter.
 */

import {
  applySubtleDownscaleSharpenRgba,
  cleanDocumentPaperRgba,
  encodeRgbaWithMozJpegWasm,
  isRgbaEffectivelyGrayscale,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

export type UltraImageStreamKind = 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'flate' | 'raw' | 'jpx';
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
  fileStart?: number;
  fileLen?: number;
  streamKind: UltraImageStreamKind;
  srcWidth: number;
  srcHeight: number;
  colorType: UltraImageColorType;
  bitsPerComponent: number;
  invertDecode?: boolean;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  quality: number;
  maxDimPx: number;
  scaleFactor?: number;
  useMozJpeg: boolean;
  grayscale: boolean;
  enhanceTextContrast: boolean;
  cleanPaper: boolean;
  sharpenBoost: boolean;
  fastScale: boolean;
  crispChroma?: boolean;
  originalBytes: number;
  keepThreshold?: number;
}

export interface UltraImageCalibrateJob {
  kind: 'calibrate';
  id: number;
  rawBuffer?: ArrayBuffer;
  fileStart?: number;
  fileLen?: number;
  streamKind: UltraImageStreamKind;
  srcWidth: number;
  srcHeight: number;
  colorType: UltraImageColorType;
  bitsPerComponent: number;
  invertDecode?: boolean;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  useMozJpeg: boolean;
  grayscale: boolean;
  enhanceTextContrast: boolean;
  cleanPaper: boolean;
  sharpenBoost: boolean;
  fastScale: boolean;
  crispChroma?: boolean;
  profiles: UltraImageCalibrateProfile[];
}

export interface UltraImageDeflateJob {
  kind: 'deflate';
  id: number;
  rawBuffer?: ArrayBuffer;
  fileStart?: number;
  fileLen?: number;
  forceReturn?: boolean;
}

export interface UltraImageGrayscaleContentJob {
  kind: 'grayscale-content';
  id: number;
  rawBuffer?: ArrayBuffer;
  fileStart?: number;
  fileLen?: number;
  isFlate: boolean;
  enhanceTextContrast?: boolean;
  deflateIfUnchanged?: boolean;
}

export interface UltraImageInitFileJob {
  kind: 'init-file';
  id: number;
  file: File;
  maxSlots?: number;
}

export interface UltraImageWarmMozJob {
  kind: 'warm-moz';
  id: number;
}

export type UltraImageWorkerRequest =
  | UltraImageInitFileJob
  | UltraImageWarmMozJob
  | UltraImageTranscodeJob
  | UltraImageCalibrateJob
  | UltraImageDeflateJob
  | UltraImageGrayscaleContentJob;

export interface UltraImageTranscodeReply {
  kind: 'transcode';
  id: number;
  ok: boolean;
  skipped: boolean;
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
  outBuffer?: ArrayBuffer;
}

export interface UltraImageGrayscaleContentReply {
  kind: 'grayscale-content';
  id: number;
  ok: boolean;
  outBuffer?: ArrayBuffer;
  outFlate?: boolean;
}

export interface UltraImageInitFileReply {
  kind: 'init-file';
  id: number;
  ok: boolean;
}

export interface UltraImageWarmMozReply {
  kind: 'warm-moz';
  id: number;
  ok: boolean;
}

export type UltraImageWorkerResponse =
  | UltraImageInitFileReply
  | UltraImageWarmMozReply
  | UltraImageTranscodeReply
  | UltraImageCalibrateReply
  | UltraImageDeflateReply
  | UltraImageGrayscaleContentReply;

// ============================================================================
// Worker Context, Canvas Slot Pool & Memory Guards
// ============================================================================

const ctxSelf = self as unknown as DedicatedWorkerGlobalScope;
const IS_LITTLE_ENDIAN = (() => {
  const b = new ArrayBuffer(4);
  new Uint32Array(b)[0] = 0x01020304;
  return new Uint8Array(b)[0] === 4;
})();

const MAX_RETAINED_CANVAS_PX = 2048 * 2048;
const MAX_RETAINED_SCRATCH_BYTES = 8 * 1024 * 1024;

interface CanvasSlot {
  canvas: OffscreenCanvas | null;
  ctx: OffscreenCanvasRenderingContext2D | null;
  cpuCanvas: OffscreenCanvas | null;
  cpuCtx: OffscreenCanvasRenderingContext2D | null;
  rgbaScratch: Uint8ClampedArray<ArrayBuffer> | null;
  lumScratch: Uint8Array | null;
}

const MAX_SLOTS = 3;
let activeSlotCount = 2;
const slots: CanvasSlot[] = Array.from({ length: MAX_SLOTS }, () => ({
  canvas: null,
  ctx: null,
  cpuCanvas: null,
  cpuCtx: null,
  rgbaScratch: null,
  lumScratch: null,
}));
const freeSlots: number[] = [1, 0];
const slotWaiters: Array<(idx: number) => void> = [];
let registeredSourceFile: File | null = null;
let mozWarmed = false;

function configureSlotCount(n: number): void {
  const clamped = Math.max(1, Math.min(MAX_SLOTS, Math.floor(n)));
  if (clamped === activeSlotCount) return;
  activeSlotCount = clamped;
  freeSlots.length = 0;
  for (let i = clamped - 1; i >= 0; i--) freeSlots.push(i);
}

function acquireSlot(): Promise<number> {
  if (freeSlots.length > 0) return Promise.resolve(freeSlots.pop()!);
  return new Promise((resolve) => slotWaiters.push(resolve));
}

function releaseSlot(idx: number): void {
  const waiter = slotWaiters.shift();
  if (waiter) waiter(idx);
  else if (idx < activeSlotCount) freeSlots.push(idx);
}

function getSlotCpuCanvas(
  slot: CanvasSlot,
  w: number,
  h: number
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (!slot.cpuCanvas || !slot.cpuCtx) {
    slot.cpuCanvas = new OffscreenCanvas(w, h);
    slot.cpuCtx = slot.cpuCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
  } else if (slot.cpuCanvas.width !== w || slot.cpuCanvas.height !== h) {
    slot.cpuCanvas.width = w;
    slot.cpuCanvas.height = h;
  }
  return slot.cpuCtx ? { canvas: slot.cpuCanvas, ctx: slot.cpuCtx } : null;
}

function getSlotRgbaScratch(slot: CanvasSlot, byteLen: number): Uint8ClampedArray<ArrayBuffer> {
  if (!slot.rgbaScratch || slot.rgbaScratch.byteLength < byteLen) {
    slot.rgbaScratch = new Uint8ClampedArray(byteLen);
  }
  return slot.rgbaScratch.byteLength === byteLen
    ? slot.rgbaScratch
    : slot.rgbaScratch.subarray(0, byteLen);
}

function getSlotLumScratch(slot: CanvasSlot, pxCount: number): Uint8Array {
  if (!slot.lumScratch || slot.lumScratch.byteLength < pxCount) {
    slot.lumScratch = new Uint8Array(pxCount);
  }
  return slot.lumScratch.byteLength === pxCount
    ? slot.lumScratch
    : slot.lumScratch.subarray(0, pxCount);
}

function trimOversizedSlot(slot: CanvasSlot): void {
  if (slot.canvas && slot.canvas.width * slot.canvas.height > MAX_RETAINED_CANVAS_PX) {
    slot.canvas.width = 1;
    slot.canvas.height = 1;
  }
  if (slot.cpuCanvas && slot.cpuCanvas.width * slot.cpuCanvas.height > MAX_RETAINED_CANVAS_PX) {
    slot.cpuCanvas.width = 1;
    slot.cpuCanvas.height = 1;
  }
  if (slot.rgbaScratch && slot.rgbaScratch.byteLength > MAX_RETAINED_SCRATCH_BYTES) {
    slot.rgbaScratch = null;
  }
  if (slot.lumScratch && slot.lumScratch.byteLength > MAX_RETAINED_CANVAS_PX) {
    slot.lumScratch = null;
  }
}

// ============================================================================
// Lazy pdfjs-dist Decoders (only loaded for /JPXDecode or inverted CMYK JPEG)
// ============================================================================

interface PdfJsImageDecoders {
  JpxImage?: new () => {
    width: number;
    height: number;
    componentsCount?: number;
    tiles?: Array<{ items: Uint8Array | Uint8ClampedArray; width: number; height: number; left?: number; top?: number }>;
    parse(data: Uint8Array): void;
  };
  JpegImage?: new (opts?: { decodeTransform?: Int32Array }) => {
    width: number;
    height: number;
    parse(data: Uint8Array): void;
    getData(opts: { width: number; height: number; forceRGBA?: boolean; isSourcePDF?: boolean }): Uint8Array | null;
  };
}

let cachedDecodersPromise: Promise<PdfJsImageDecoders | null> | null = null;
function getPdfJsImageDecoders(): Promise<PdfJsImageDecoders | null> {
  if (!cachedDecodersPromise) {
    cachedDecodersPromise = (async () => {
      try {
        // @ts-expect-error pdfjs-dist does not ship .d.ts for image_decoders/pdf.image_decoders.js
        const mod = (await import('pdfjs-dist/image_decoders/pdf.image_decoders.js')) as unknown as {
          default?: PdfJsImageDecoders;
          JpxImage?: PdfJsImageDecoders['JpxImage'];
          JpegImage?: PdfJsImageDecoders['JpegImage'];
        };
        const resolved = mod?.default ?? mod;
        const out: PdfJsImageDecoders = {
          JpxImage: resolved?.JpxImage || mod?.JpxImage,
          JpegImage: resolved?.JpegImage || mod?.JpegImage,
        };
        return out.JpxImage || out.JpegImage ? out : null;
      } catch {
        return null;
      }
    })();
  }
  return cachedDecodersPromise;
}

// ============================================================================
// Binary Helpers, Fast Inflate/Deflate & ASCII Stream Decoders
// ============================================================================

async function readJobBytes(job: {
  rawBuffer?: ArrayBuffer;
  fileStart?: number;
  fileLen?: number;
}): Promise<Uint8Array> {
  if (job.rawBuffer) return new Uint8Array(job.rawBuffer);
  if (registeredSourceFile && job.fileStart !== undefined && job.fileLen && job.fileLen > 0) {
    const ab = await registeredSourceFile.slice(job.fileStart, job.fileStart + job.fileLen).arrayBuffer();
    return new Uint8Array(ab);
  }
  return new Uint8Array(0);
}

async function inflateNative(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined' || raw.byteLength === 0) return raw;
  const run = async (format: 'deflate' | 'deflate-raw') => {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    const outPromise = new Response(ds.readable).arrayBuffer();
    await writer.write(raw as unknown as BufferSource);
    await writer.close();
    return new Uint8Array(await outPromise);
  };
  try {
    return await run('deflate');
  } catch {
    try {
      return await run('deflate-raw');
    } catch {
      return raw;
    }
  }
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

function decodeAsciiHex(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(src.length / 2));
  let hi = -1;
  let o = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === 0x3e) break; // '>'
    let v = -1;
    if (c >= 48 && c <= 57) v = c - 48;
    else if (c >= 65 && c <= 70) v = c - 55;
    else if (c >= 97 && c <= 102) v = c - 87;
    else continue;
    if (hi < 0) hi = v;
    else {
      out[o++] = (hi << 4) | v;
      hi = -1;
    }
  }
  if (hi >= 0) out[o++] = hi << 4;
  return out.subarray(0, o);
}

function decodeAscii85(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil((src.length * 4) / 5) + 4);
  const tuple = [0, 0, 0, 0, 0];
  let count = 0;
  let o = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c <= 32) continue;
    if (c === 126 && src[i + 1] === 62) break; // '~>'
    if (c === 122 && count === 0) {
      out[o++] = 0;
      out[o++] = 0;
      out[o++] = 0;
      out[o++] = 0;
      continue;
    }
    if (c < 33 || c > 117) continue;
    tuple[count++] = c - 33;
    if (count === 5) {
      let val = (((tuple[0] * 85 + tuple[1]) * 85 + tuple[2]) * 85 + tuple[3]) * 85 + tuple[4];
      out[o + 3] = val & 0xff;
      val >>>= 8;
      out[o + 2] = val & 0xff;
      val >>>= 8;
      out[o + 1] = val & 0xff;
      val >>>= 8;
      out[o] = val & 0xff;
      o += 4;
      count = 0;
    }
  }
  if (count > 1) {
    for (let j = count; j < 5; j++) tuple[j] = 84;
    let val = (((tuple[0] * 85 + tuple[1]) * 85 + tuple[2]) * 85 + tuple[3]) * 85 + tuple[4];
    const emit = count - 1;
    if (emit >= 1) out[o++] = (val >>> 24) & 0xff;
    if (emit >= 2) out[o++] = (val >>> 16) & 0xff;
    if (emit >= 3) out[o++] = (val >>> 8) & 0xff;
  }
  return out.subarray(0, o);
}

// ============================================================================
// Branchless PNG / TIFF Predictor Unfilter (Hoisted Filter Loop, Zero Math.abs)
// ============================================================================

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
      const prefix = colors < rowBytes ? colors : rowBytes;
      for (let x = 0; x < prefix; x++) out[off + x] = data[off + x];
      for (let x = prefix; x < rowBytes; x++) {
        out[off + x] = (data[off + x] + out[off + x - colors]) & 0xff;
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
      const inStart = r * stride + 1;
      const outOff = r * rawRowLen;
      const prevOff = (r - 1) * rawRowLen;
      const f = data[inStart - 1];
      if (f === 0) {
        out.set(data.subarray(inStart, inStart + rawRowLen), outOff);
      } else if (f === 1) {
        const prefix = bpp < rawRowLen ? bpp : rawRowLen;
        for (let x = 0; x < prefix; x++) out[outOff + x] = data[inStart + x];
        for (let x = prefix; x < rawRowLen; x++) {
          out[outOff + x] = (data[inStart + x] + out[outOff + x - bpp]) & 0xff;
        }
      } else if (f === 2) {
        if (r === 0) {
          out.set(data.subarray(inStart, inStart + rawRowLen), outOff);
        } else {
          for (let x = 0; x < rawRowLen; x++) {
            out[outOff + x] = (data[inStart + x] + out[prevOff + x]) & 0xff;
          }
        }
      } else if (f === 3) {
        const prefix = bpp < rawRowLen ? bpp : rawRowLen;
        if (r === 0) {
          for (let x = 0; x < prefix; x++) out[outOff + x] = data[inStart + x];
          for (let x = prefix; x < rawRowLen; x++) {
            out[outOff + x] = (data[inStart + x] + (out[outOff + x - bpp] >> 1)) & 0xff;
          }
        } else {
          for (let x = 0; x < prefix; x++) {
            out[outOff + x] = (data[inStart + x] + (out[prevOff + x] >> 1)) & 0xff;
          }
          for (let x = prefix; x < rawRowLen; x++) {
            out[outOff + x] =
              (data[inStart + x] + ((out[outOff + x - bpp] + out[prevOff + x]) >> 1)) & 0xff;
          }
        }
      } else if (f === 4) {
        const prefix = bpp < rawRowLen ? bpp : rawRowLen;
        if (r === 0) {
          for (let x = 0; x < prefix; x++) out[outOff + x] = data[inStart + x];
          for (let x = prefix; x < rawRowLen; x++) {
            out[outOff + x] = (data[inStart + x] + out[outOff + x - bpp]) & 0xff;
          }
        } else {
          for (let x = 0; x < prefix; x++) {
            out[outOff + x] = (data[inStart + x] + out[prevOff + x]) & 0xff;
          }
          for (let x = prefix; x < rawRowLen; x++) {
            const a = out[outOff + x - bpp];
            const b = out[prevOff + x];
            const c = out[prevOff + x - bpp];
            const p = a + b - c;
            const pa = p >= a ? p - a : a - p;
            const pb = p >= b ? p - b : b - p;
            const pc = p >= c ? p - c : c - p;
            const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            out[outOff + x] = (data[inStart + x] + pred) & 0xff;
          }
        }
      } else {
        out.set(data.subarray(inStart, inStart + rawRowLen), outOff);
      }
    }
    return out;
  }
  return data;
}

// ============================================================================
// Single-Pass Flate/Raw Decoding + Fast LUT Unpacking + Direct Box Downsample
// ============================================================================

async function inflateAndUnfilterFlateRaw(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  raw: Uint8Array
): Promise<Uint8Array> {
  let pixels = job.streamKind === 'flate' ? await inflateNative(raw) : raw;
  if (job.predictor && job.predictor > 1) {
    const bpc = job.bitsPerComponent || 8;
    const spp =
      job.colorType === 'indexed' || job.colorType === 'gray'
        ? 1
        : job.colorType === 'cmyk'
          ? 4
          : 3;
    pixels = unfilterPredictor(
      pixels,
      job.predictor,
      job.predictorColors || spp,
      bpc,
      job.predictorColumns || job.srcWidth
    );
  }
  return pixels;
}

// Precomputed 32-bit RGBA LUTs for 1/2/4-bit gray & indexed unpacking
const GRAY1_LUT = new Uint32Array([0xffffffff, 0xff000000]);
const GRAY1_INV_LUT = new Uint32Array([0xff000000, 0xffffffff]);
const GRAY2_LUT = new Uint32Array(
  Array.from({ length: 4 }, (_, i) => {
    const v = Math.round((i * 255) / 3);
    return (0xff000000 | (v << 16) | (v << 8) | v) >>> 0;
  })
);
const GRAY4_LUT = new Uint32Array(
  Array.from({ length: 16 }, (_, i) => {
    const v = Math.round((i * 255) / 15);
    return (0xff000000 | (v << 16) | (v << 8) | v) >>> 0;
  })
);

function buildIndexedLut32(pal: Uint8Array, isGrayPal: boolean): Uint32Array {
  const baseComps = isGrayPal ? 1 : 3;
  const maxEntry = Math.max(0, Math.floor(pal.byteLength / baseComps) - 1);
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const si = i <= maxEntry ? i : maxEntry;
    if (isGrayPal) {
      const v = pal[si] ?? 0;
      lut[i] = (0xff000000 | (v << 16) | (v << 8) | v) >>> 0;
    } else {
      const po = si * 3;
      const r = pal[po] ?? 0;
      const g = pal[po + 1] ?? 0;
      const b = pal[po + 2] ?? 0;
      lut[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    }
  }
  return lut;
}

function decodePixelsToRgba(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  pixels: Uint8Array,
  slot: CanvasSlot,
  exactBufferForImageData = false
): { rgba: Uint8ClampedArray<ArrayBuffer>; w: number; h: number } {
  const bpc = job.bitsPerComponent || 8;
  const w = job.srcWidth;
  const h = job.srcHeight;
  const totalPx = w * h;
  const rgba = exactBufferForImageData
    ? new Uint8ClampedArray(totalPx * 4)
    : getSlotRgbaScratch(slot, totalPx * 4);
  const out32 = IS_LITTLE_ENDIAN ? new Uint32Array(rgba.buffer, rgba.byteOffset, totalPx) : null;
  const rowBytes = Math.ceil((w * (job.colorType === 'indexed' || job.colorType === 'gray' ? 1 : job.colorType === 'cmyk' ? 4 : 3) * bpc) / 8);

  if (job.colorType === 'indexed' && job.palette && job.palette.length > 0 && out32) {
    const lut = buildIndexedLut32(job.palette, job.paletteBase === 'gray');
    if (bpc === 8) {
      const limit = Math.min(totalPx, pixels.byteLength);
      for (let i = 0; i < limit; i++) out32[i] = lut[pixels[i]];
      return { rgba, w, h };
    }
    const mask = (1 << bpc) - 1;
    for (let y = 0; y < h; y++) {
      const srcRow = y * rowBytes;
      const dstRow = y * w;
      for (let x = 0; x < w; x++) {
        const bitPos = x * bpc;
        const byteIdx = srcRow + (bitPos >> 3);
        const shift = 8 - bpc - (bitPos & 7);
        const idx = byteIdx < pixels.byteLength ? (pixels[byteIdx] >> shift) & mask : 0;
        out32[dstRow + x] = lut[idx];
      }
    }
    return { rgba, w, h };
  }

  if (job.colorType === 'gray') {
    if (bpc === 8 && out32) {
      const limit = Math.min(totalPx, pixels.byteLength);
      for (let i = 0; i < limit; i++) {
        const v = pixels[i];
        out32[i] = (0xff000000 | (v << 16) | (v << 8) | v) >>> 0;
      }
      return { rgba, w, h };
    }
    if (bpc === 1 && out32) {
      const lut1 = job.invertDecode ? GRAY1_INV_LUT : GRAY1_LUT;
      for (let y = 0; y < h; y++) {
        const srcRow = y * rowBytes;
        const dstRow = y * w;
        for (let x = 0; x < w; x++) {
          const byteIdx = srcRow + (x >> 3);
          const bit = byteIdx < pixels.byteLength ? (pixels[byteIdx] >> (7 - (x & 7))) & 1 : 0;
          out32[dstRow + x] = lut1[bit];
        }
      }
      return { rgba, w, h };
    }
    if ((bpc === 2 || bpc === 4) && out32) {
      const levels = (1 << bpc) - 1;
      const lut = bpc === 2 ? GRAY2_LUT : GRAY4_LUT;
      for (let y = 0; y < h; y++) {
        const srcRow = y * rowBytes;
        const dstRow = y * w;
        for (let x = 0; x < w; x++) {
          const bitPos = x * bpc;
          const byteIdx = srcRow + (bitPos >> 3);
          const shift = 8 - bpc - (bitPos & 7);
          const val = byteIdx < pixels.byteLength ? (pixels[byteIdx] >> shift) & levels : 0;
          out32[dstRow + x] = lut[val];
        }
      }
      return { rgba, w, h };
    }
    // Generic fallback
    const levels = (1 << bpc) - 1;
    for (let y = 0; y < h; y++) {
      const srcRow = y * rowBytes;
      const dstRow = y * w * 4;
      for (let x = 0; x < w; x++) {
        const bitPos = x * bpc;
        const byteIdx = srcRow + (bitPos >> 3);
        const shift = 8 - bpc - (bitPos & 7);
        const v = byteIdx < pixels.byteLength ? Math.round((((pixels[byteIdx] >> shift) & levels) * 255) / levels) : 0;
        const di = dstRow + x * 4;
        rgba[di] = v;
        rgba[di + 1] = v;
        rgba[di + 2] = v;
        rgba[di + 3] = 255;
      }
    }
    return { rgba, w, h };
  }

  if (job.colorType === 'cmyk') {
    const inv = Boolean(job.invertDecode);
    const limit = Math.min(totalPx, Math.floor(pixels.byteLength / 4));
    if (out32) {
      for (let i = 0; i < limit; i++) {
        const si = i * 4;
        const c = inv ? pixels[si] : 255 - pixels[si];
        const m = inv ? pixels[si + 1] : 255 - pixels[si + 1];
        const y = inv ? pixels[si + 2] : 255 - pixels[si + 2];
        const invK = inv ? pixels[si + 3] : 255 - pixels[si + 3];
        const r = ((c * invK + 127) * 257) >>> 16;
        const g = ((m * invK + 127) * 257) >>> 16;
        const b = ((y * invK + 127) * 257) >>> 16;
        out32[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      }
    } else {
      for (let i = 0; i < limit; i++) {
        const si = i * 4;
        const di = i * 4;
        const c = inv ? pixels[si] : 255 - pixels[si];
        const m = inv ? pixels[si + 1] : 255 - pixels[si + 1];
        const y = inv ? pixels[si + 2] : 255 - pixels[si + 2];
        const invK = inv ? pixels[si + 3] : 255 - pixels[si + 3];
        rgba[di] = ((c * invK + 127) * 257) >>> 16;
        rgba[di + 1] = ((m * invK + 127) * 257) >>> 16;
        rgba[di + 2] = ((y * invK + 127) * 257) >>> 16;
        rgba[di + 3] = 255;
      }
    }
    return { rgba, w, h };
  }

  // DeviceRGB (8 bpc)
  const limit = Math.min(totalPx, Math.floor(pixels.byteLength / 3));
  if (out32) {
    for (let i = 0; i < limit; i++) {
      const si = i * 3;
      out32[i] = (0xff000000 | (pixels[si + 2] << 16) | (pixels[si + 1] << 8) | pixels[si]) >>> 0;
    }
  } else {
    for (let i = 0; i < limit; i++) {
      const si = i * 3;
      const di = i * 4;
      rgba[di] = pixels[si];
      rgba[di + 1] = pixels[si + 1];
      rgba[di + 2] = pixels[si + 2];
      rgba[di + 3] = 255;
    }
  }
  return { rgba, w, h };
}

function tryDirectBoxDownsampleRgba(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  pixels: Uint8Array,
  dstW: number,
  dstH: number
): Uint8ClampedArray<ArrayBuffer> | null {
  const bpc = job.bitsPerComponent || 8;
  const srcW = job.srcWidth;
  const srcH = job.srcHeight;
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return null;
  if (Math.max(srcW, srcH) <= Math.max(dstW, dstH) * 1.12) return null;

  // Fast 1-bit grayscale direct box downsample (avoids 30-50 MB full-res RGBA allocation on 3000x4000 scans!)
  if (bpc === 1 && job.colorType === 'gray') {
    const rowBytes = (srcW + 7) >> 3;
    if (pixels.byteLength < rowBytes * srcH) return null;
    const outRgba = new Uint8ClampedArray(dstW * dstH * 4);
    const out32 = IS_LITTLE_ENDIAN ? new Uint32Array(outRgba.buffer) : null;
    const inv = Boolean(job.invertDecode);
    const scaleX = srcW / dstW;
    const scaleY = srcH / dstH;
    const sx0Arr = new Int32Array(dstW);
    const sx1Arr = new Int32Array(dstW);
    for (let dx = 0; dx < dstW; dx++) {
      const s0 = Math.floor(dx * scaleX);
      sx0Arr[dx] = s0;
      sx1Arr[dx] = Math.min(srcW, Math.max(s0 + 1, Math.min(s0 + 16, Math.ceil((dx + 1) * scaleX))));
    }
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 16, Math.ceil((dy + 1) * scaleY))));
      const dstRowPx = dy * dstW;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = sx0Arr[dx];
        const sx1 = sx1Arr[dx];
        let black = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rowOff = sy * rowBytes;
          for (let sx = sx0; sx < sx1; sx++) {
            const bit = (pixels[rowOff + (sx >> 3)] >> (7 - (sx & 7))) & 1;
            black += inv ? bit ^ 1 : bit;
            cnt++;
          }
        }
        const v = 255 - ((black * 255 + (cnt >> 1)) / cnt | 0);
        if (out32) out32[dstRowPx + dx] = (0xff000000 | (v << 16) | (v << 8) | v) >>> 0;
        else {
          const di = (dstRowPx + dx) * 4;
          outRgba[di] = v;
          outRgba[di + 1] = v;
          outRgba[di + 2] = v;
          outRgba[di + 3] = 255;
        }
      }
    }
    return outRgba;
  }

  if (bpc !== 8) return null;

  const spp =
    job.colorType === 'indexed' || job.colorType === 'gray'
      ? 1
      : job.colorType === 'cmyk'
        ? 4
        : 3;
  if (pixels.byteLength < srcW * srcH * spp) return null;

  const outRgba = new Uint8ClampedArray(dstW * dstH * 4);
  const out32 = IS_LITTLE_ENDIAN ? new Uint32Array(outRgba.buffer) : null;
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const sx0Arr = new Int32Array(dstW);
  const sx1Arr = new Int32Array(dstW);
  for (let dx = 0; dx < dstW; dx++) {
    const s0 = Math.floor(dx * scaleX);
    sx0Arr[dx] = s0;
    sx1Arr[dx] = Math.min(srcW, Math.max(s0 + 1, Math.min(s0 + 16, Math.ceil((dx + 1) * scaleX))));
  }

  if (job.colorType === 'indexed' && job.palette && job.palette.length > 0) {
    const pal = job.palette;
    const isGrayPal = job.paletteBase === 'gray';
    const baseComps = isGrayPal ? 1 : 3;
    const maxEntry = Math.max(0, Math.floor(pal.byteLength / baseComps) - 1);
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 16, Math.ceil((dy + 1) * scaleY))));
      const dstRowPx = dy * dstW;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = sx0Arr[dx];
        const sx1 = sx1Arr[dx];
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
        const half = cnt >> 1;
        const r = ((rSum + half) / cnt) | 0;
        const g = ((gSum + half) / cnt) | 0;
        const b = ((bSum + half) / cnt) | 0;
        if (out32) out32[dstRowPx + dx] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
        else {
          const di = (dstRowPx + dx) * 4;
          outRgba[di] = r;
          outRgba[di + 1] = g;
          outRgba[di + 2] = b;
          outRgba[di + 3] = 255;
        }
      }
    }
    return outRgba;
  }

  if (spp === 3) {
    const rowStride = srcW * 3;
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 16, Math.ceil((dy + 1) * scaleY))));
      const dstRowPx = dy * dstW;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = sx0Arr[dx];
        const sx1 = sx1Arr[dx];
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          let p = sy * rowStride + sx0 * 3;
          for (let sx = sx0; sx < sx1; sx++) {
            rSum += pixels[p];
            gSum += pixels[p + 1];
            bSum += pixels[p + 2];
            p += 3;
            cnt++;
          }
        }
        const half = cnt >> 1;
        const r = ((rSum + half) / cnt) | 0;
        const g = ((gSum + half) / cnt) | 0;
        const b = ((bSum + half) / cnt) | 0;
        if (out32) out32[dstRowPx + dx] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
        else {
          const di = (dstRowPx + dx) * 4;
          outRgba[di] = r;
          outRgba[di + 1] = g;
          outRgba[di + 2] = b;
          outRgba[di + 3] = 255;
        }
      }
    }
    return outRgba;
  }

  if (spp === 1) {
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 16, Math.ceil((dy + 1) * scaleY))));
      const dstRowPx = dy * dstW;
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = sx0Arr[dx];
        const sx1 = sx1Arr[dx];
        let sum = 0;
        let cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rowOff = sy * srcW;
          for (let sx = sx0; sx < sx1; sx++) {
            sum += pixels[rowOff + sx];
            cnt++;
          }
        }
        const v = ((sum + (cnt >> 1)) / cnt) | 0;
        if (out32) out32[dstRowPx + dx] = (0xff000000 | (v << 16) | (v << 8) | v) >>> 0;
        else {
          const di = (dstRowPx + dx) * 4;
          outRgba[di] = v;
          outRgba[di + 1] = v;
          outRgba[di + 2] = v;
          outRgba[di + 3] = 255;
        }
      }
    }
    return outRgba;
  }

  // CMYK (spp === 4)
  const inv = Boolean(job.invertDecode);
  const rowStride = srcW * 4;
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.min(sy0 + 16, Math.ceil((dy + 1) * scaleY))));
    const dstRowPx = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = sx0Arr[dx];
      const sx1 = sx1Arr[dx];
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let p = sy * rowStride + sx0 * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const c = inv ? pixels[p] : 255 - pixels[p];
          const m = inv ? pixels[p + 1] : 255 - pixels[p + 1];
          const y = inv ? pixels[p + 2] : 255 - pixels[p + 2];
          const invK = inv ? pixels[p + 3] : 255 - pixels[p + 3];
          rSum += ((c * invK + 127) * 257) >>> 16;
          gSum += ((m * invK + 127) * 257) >>> 16;
          bSum += ((y * invK + 127) * 257) >>> 16;
          p += 4;
          cnt++;
        }
      }
      const half = cnt >> 1;
      const r = ((rSum + half) / cnt) | 0;
      const g = ((gSum + half) / cnt) | 0;
      const b = ((bSum + half) / cnt) | 0;
      if (out32) out32[dstRowPx + dx] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      else {
        const di = (dstRowPx + dx) * 4;
        outRgba[di] = r;
        outRgba[di + 1] = g;
        outRgba[di + 2] = b;
        outRgba[di + 3] = 255;
      }
    }
  }
  return outRgba;
}

function tryDirectBoxDownsamplePixels(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  pixels: Uint8Array,
  dstW: number,
  dstH: number
): ImageData | null {
  const rgba = tryDirectBoxDownsampleRgba(job, pixels, dstW, dstH);
  return rgba ? new ImageData(rgba, dstW, dstH) : null;
}

// ============================================================================
// Geometry & Encoding
// ============================================================================

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  maxDimPx: number,
  scaleFactor?: number
): { outW: number; outH: number; downscaleRatio: number } {
  const maxSrc = Math.max(srcW, srcH);
  let ratio = 1;
  if (scaleFactor && scaleFactor > 0 && scaleFactor < 1) ratio = Math.min(ratio, scaleFactor);
  if (maxDimPx > 0 && maxSrc > maxDimPx) ratio = Math.min(ratio, maxDimPx / maxSrc);
  const outW = Math.max(8, Math.round(srcW * ratio));
  const outH = Math.max(8, Math.round(srcH * ratio));
  return { outW, outH, downscaleRatio: ratio };
}

function getDecodeResizeDims(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob
): { resizeW: number; resizeH: number } | null {
  if (job.srcWidth <= 0 || job.srcHeight <= 0) return null;
  let targetMax = 0;
  let targetSf = 0;
  if (job.kind === 'transcode') {
    targetMax = job.maxDimPx;
    targetSf = job.scaleFactor ?? 1;
  } else {
    for (const p of job.profiles) {
      if (p.maxDimPx > targetMax) targetMax = p.maxDimPx;
      if ((p.scaleFactor ?? 1) > targetSf) targetSf = p.scaleFactor ?? 1;
    }
  }
  const { outW, outH } = computeTargetDimensions(job.srcWidth, job.srcHeight, targetMax, targetSf || 1);
  if (outW >= job.srcWidth && outH >= job.srcHeight) return null;
  return { resizeW: outW, resizeH: outH };
}

async function createBitmapFast(
  source: ImageBitmapSource,
  resizeDims: { resizeW: number; resizeH: number } | null,
  fastScale: boolean
): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap === 'undefined') return null;
  try {
    if (resizeDims) {
      return await createImageBitmap(source, {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
        resizeWidth: resizeDims.resizeW,
        resizeHeight: resizeDims.resizeH,
        resizeQuality: fastScale ? 'low' : 'medium',
      });
    }
    return await createImageBitmap(source, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
  } catch {
    try {
      return await createImageBitmap(source);
    } catch {
      return null;
    }
  }
}

async function decodeToImageBitmap(
  job: UltraImageTranscodeJob | UltraImageCalibrateJob,
  raw: Uint8Array,
  slot: CanvasSlot,
  predecodedFlateRaw?: Uint8Array,
  skipDirectBox = false
): Promise<ImageBitmap | null> {
  if (raw.byteLength === 0) return null;
  const resizeDims = getDecodeResizeDims(job);

  if (job.streamKind === 'jpx') {
    if (raw.byteLength <= 32) return null;
    const decoders = await getPdfJsImageDecoders();
    if (!decoders?.JpxImage) return null;
    try {
      const jpx = new decoders.JpxImage();
      jpx.parse(raw);
      if (jpx.width < 16 || jpx.height < 16 || !jpx.tiles?.length) return null;
      const jw = jpx.width;
      const jh = jpx.height;
      const comps = jpx.componentsCount || 3;
      const fullRgba = new Uint8ClampedArray(jw * jh * 4);
      new Uint32Array(fullRgba.buffer).fill(0xffffffff);
      const inv = Boolean(job.invertDecode);
      for (const tile of jpx.tiles) {
        const tItems = tile.items;
        const tw = tile.width;
        const th = tile.height;
        const ox = tile.left || 0;
        const oy = tile.top || 0;
        for (let y = 0; y < th; y++) {
          const dy = oy + y;
          if (dy < 0 || dy >= jh) continue;
          for (let x = 0; x < tw; x++) {
            const dx = ox + x;
            if (dx < 0 || dx >= jw) continue;
            const si = (y * tw + x) * comps;
            const di = (dy * jw + dx) * 4;
            if (comps === 1) {
              const v = inv ? 255 - tItems[si] : tItems[si];
              fullRgba[di] = v;
              fullRgba[di + 1] = v;
              fullRgba[di + 2] = v;
            } else if (comps === 3) {
              fullRgba[di] = tItems[si];
              fullRgba[di + 1] = tItems[si + 1];
              fullRgba[di + 2] = tItems[si + 2];
            } else if (comps === 4) {
              const cVal = inv ? tItems[si] : 255 - tItems[si];
              const mVal = inv ? tItems[si + 1] : 255 - tItems[si + 1];
              const yVal = inv ? tItems[si + 2] : 255 - tItems[si + 2];
              const invK = inv ? tItems[si + 3] : 255 - tItems[si + 3];
              fullRgba[di] = ((cVal * invK + 127) * 257) >>> 16;
              fullRgba[di + 1] = ((mVal * invK + 127) * 257) >>> 16;
              fullRgba[di + 2] = ((yVal * invK + 127) * 257) >>> 16;
            }
          }
        }
      }
      return await createBitmapFast(new ImageData(fullRgba, jw, jh), resizeDims, job.fastScale);
    } catch {
      return null;
    }
  }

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
    if (job.colorType === 'cmyk' && job.invertDecode) {
      const decoders = await getPdfJsImageDecoders();
      if (decoders?.JpegImage && jpegBytes.byteLength >= 64) {
        try {
          const decodeTransform = new Int32Array([-256, 255, -256, 255, -256, 255, -256, 255]);
          const jpeg = new decoders.JpegImage({ decodeTransform });
          jpeg.parse(jpegBytes);
          if (jpeg.width >= 16 && jpeg.height >= 16) {
            const rawDecoded = jpeg.getData({
              width: jpeg.width,
              height: jpeg.height,
              forceRGBA: true,
              isSourcePDF: true,
            });
            if (rawDecoded && rawDecoded.length >= jpeg.width * jpeg.height * 4) {
              const clamped = new Uint8ClampedArray(jpeg.width * jpeg.height * 4);
              clamped.set(rawDecoded.subarray(0, clamped.length));
              return await createBitmapFast(new ImageData(clamped, jpeg.width, jpeg.height), resizeDims, job.fastScale);
            }
          }
        } catch {
          // fall through to native JPEG decode
        }
      }
    }
    const blob = new Blob([jpegBytes as unknown as BlobPart], { type: 'image/jpeg' });
    return await createBitmapFast(blob, resizeDims, job.fastScale);
  }

  const pixels = predecodedFlateRaw ?? (await inflateAndUnfilterFlateRaw(job, raw));
  if (resizeDims && !skipDirectBox) {
    const directImgData = tryDirectBoxDownsamplePixels(job, pixels, resizeDims.resizeW, resizeDims.resizeH);
    if (directImgData) return await createBitmapFast(directImgData, null, job.fastScale);
  }
  const { rgba, w, h } = decodePixelsToRgba(job, pixels, slot, true);
  return await createBitmapFast(new ImageData(rgba, w, h), resizeDims, job.fastScale);
}

// Studio Document B&W Tone LUTs (balanced for razor-sharp text + natural photo/table midtones!)
// - STUDIO_BW_HQ_LUT: clean pure-white paper (>=228), smooth anti-aliased shoulder (202..228),
//   rich dark ink (gamma 1.28 instead of harsh 1.58) so fine Hindi matras, shaded tables & photos stay crisp!
// - STUDIO_GRAY_CLEAN_LUT: lifts faint scan haze (>=238) cleanly to white with gentle gamma 1.14.
const STUDIO_BW_HQ_LUT = new Uint8Array(256);
const STUDIO_GRAY_CLEAN_LUT = new Uint8Array(256);
for (let v = 0; v < 256; v++) {
  if (v >= 228) {
    STUDIO_BW_HQ_LUT[v] = 255;
  } else if (v >= 202) {
    const t = (v - 202) / 26;
    const base = 255 * Math.pow((202 - 14) / 214, 1.28);
    const smooth = t * t * (3 - 2 * t);
    STUDIO_BW_HQ_LUT[v] = Math.min(255, Math.max(0, Math.round(base + (255 - base) * smooth)));
  } else if (v <= 20) {
    STUDIO_BW_HQ_LUT[v] = 0;
  } else {
    const norm = Math.max(0, (v - 14) / 214);
    STUDIO_BW_HQ_LUT[v] = Math.min(255, Math.max(0, Math.round(255 * Math.pow(norm, 1.28))));
  }

  if (v >= 238) {
    STUDIO_GRAY_CLEAN_LUT[v] = 255;
  } else if (v >= 220) {
    const t = (v - 220) / 18;
    const base = 255 * Math.pow(220 / 238, 1.14);
    const smooth = t * t * (3 - 2 * t);
    STUDIO_GRAY_CLEAN_LUT[v] = Math.min(255, Math.max(0, Math.round(base + (255 - base) * smooth)));
  } else if (v <= 12) {
    STUDIO_GRAY_CLEAN_LUT[v] = 0;
  } else {
    STUDIO_GRAY_CLEAN_LUT[v] = Math.min(255, Math.max(0, Math.round(255 * Math.pow(v / 238, 1.14))));
  }
}

function applyStudioBwCleanAndSharpenRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  enhanceTextContrast: boolean,
  sharpenStrength: number,
  inputIsAlreadyGray: boolean,
  lumScratch?: Uint8Array
): void {
  const totalPx = width * height;
  if (totalPx <= 0 || rgba.byteLength < totalPx * 4) return;
  const lut = enhanceTextContrast ? STUDIO_BW_HQ_LUT : STUDIO_GRAY_CLEAN_LUT;

  if (sharpenStrength <= 0 || width < 4 || height < 4) {
    const len = totalPx * 4;
    if (inputIsAlreadyGray) {
      for (let o = 0; o < len; o += 4) {
        const m = lut[rgba[o]];
        rgba[o] = m;
        rgba[o + 1] = m;
        rgba[o + 2] = m;
      }
    } else {
      for (let o = 0; o < len; o += 4) {
        const m = lut[(77 * rgba[o] + 150 * rgba[o + 1] + 29 * rgba[o + 2]) >> 8];
        rgba[o] = m;
        rgba[o + 1] = m;
        rgba[o + 2] = m;
      }
    }
    return;
  }

  const lum =
    lumScratch && lumScratch.length >= totalPx
      ? lumScratch.subarray(0, totalPx)
      : new Uint8Array(totalPx);

  if (inputIsAlreadyGray) {
    for (let p = 0, o = 0; p < totalPx; p++, o += 4) {
      const m = lut[rgba[o]];
      lum[p] = m;
      rgba[o] = m;
      rgba[o + 1] = m;
      rgba[o + 2] = m;
    }
  } else {
    for (let p = 0, o = 0; p < totalPx; p++, o += 4) {
      const m = lut[(77 * rgba[o] + 150 * rgba[o + 1] + 29 * rgba[o + 2]) >> 8];
      lum[p] = m;
      rgba[o] = m;
      rgba[o + 1] = m;
      rgba[o + 2] = m;
    }
  }

  // Halo-free mild document sharpen: deadzone |diff|<=5 & clamp +-14 prevents MozJPEG ringing noise on white paper
  const rowStride = width;
  const maxY = height - 1;
  const maxX = width - 1;
  const mulFixed = Math.round(sharpenStrength * 256);

  for (let y = 1; y < maxY; y++) {
    const row = y * rowStride;
    for (let x = 1; x < maxX; x++) {
      const idx = row + x;
      const c = lum[idx];
      const avg4 = (lum[idx - 1] + lum[idx + 1] + lum[idx - rowStride] + lum[idx + rowStride]) >> 2;
      const diff = c - avg4;
      if (diff <= 5 && diff >= -5) continue;
      let boost = (diff * mulFixed + 128) >> 8;
      if (boost > 14) boost = 14;
      else if (boost < -14) boost = -14;
      let nv = c + boost;
      if (nv > 255) nv = 255;
      else if (nv < 0) nv = 0;
      const o = idx * 4;
      rgba[o] = nv;
      rgba[o + 1] = nv;
      rgba[o + 2] = nv;
    }
  }
}

async function encodeRawRgbaWithMozJpeg(
  rgba: Uint8ClampedArray,
  outW: number,
  outH: number,
  downscaleRatio: number,
  profile: UltraImageCalibrateProfile,
  opts: {
    grayscale: boolean;
    enhanceTextContrast: boolean;
    cleanPaper: boolean;
    sharpenBoost: boolean;
    crispChroma?: boolean;
    knownGray?: boolean;
  },
  slot?: CanvasSlot
): Promise<{ buffer: ArrayBuffer; outW: number; outH: number; colorSpace: 'DeviceRGB' | 'DeviceGray' } | null> {
  const inputIsGray = Boolean(opts.knownGray);
  const isMono = opts.grayscale || inputIsGray || isRgbaEffectivelyGrayscale(rgba, outW, outH);
  const lumScratch = slot ? getSlotLumScratch(slot, outW * outH) : undefined;
  if (isMono && (opts.grayscale || opts.cleanPaper || opts.enhanceTextContrast)) {
    const sharpStr =
      downscaleRatio < 0.88
        ? opts.sharpenBoost
          ? 0.18
          : 0.14
        : opts.enhanceTextContrast
          ? 0.1
          : opts.sharpenBoost
            ? 0.12
            : 0;
    applyStudioBwCleanAndSharpenRgba(
      rgba,
      outW,
      outH,
      Boolean(opts.enhanceTextContrast),
      sharpStr,
      inputIsGray,
      lumScratch
    );
  } else {
    if (opts.cleanPaper || opts.enhanceTextContrast) {
      cleanDocumentPaperRgba(rgba, {
        grayscale: false,
        enhanceTextContrast: Boolean(opts.enhanceTextContrast),
        cleanPaperBackground: Boolean(opts.cleanPaper),
      });
    }
    if (opts.sharpenBoost || downscaleRatio < 0.85) {
      applySubtleDownscaleSharpenRgba(rgba, outW, outH, opts.sharpenBoost ? 0.22 : 0.16, lumScratch);
    }
  }
  const encoded = await encodeRgbaWithMozJpegWasm(rgba, outW, outH, {
    quality: profile.quality,
    grayscale: isMono,
    crispChroma: opts.crispChroma,
    ultraFast: true,
  });
  if (!encoded || encoded.bytes.byteLength < 64) return null;
  // Zero-copy reuse: encodeRgbaWithMozJpegWasm already returns an owned copy outside WASM memory
  const outBuf =
    encoded.bytes.byteOffset === 0 &&
    encoded.bytes.byteLength === encoded.bytes.buffer.byteLength &&
    encoded.bytes.buffer instanceof ArrayBuffer
      ? encoded.bytes.buffer
      : encoded.bytes.slice().buffer;
  return {
    buffer: outBuf,
    outW,
    outH,
    colorSpace: encoded.isGrayscale ? 'DeviceGray' : 'DeviceRGB',
  };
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
    cleanPaper: boolean;
    sharpenBoost: boolean;
    fastScale: boolean;
    crispChroma?: boolean;
    knownGray?: boolean;
  }
): Promise<{ buffer: ArrayBuffer; outW: number; outH: number; colorSpace: 'DeviceRGB' | 'DeviceGray' } | null> {
  const { outW, outH, downscaleRatio } = computeTargetDimensions(srcW, srcH, profile.maxDimPx, profile.scaleFactor);
  const clampedQ = Math.max(0.08, Math.min(0.95, profile.quality));
  const isUnscaled = bitmap.width === outW && bitmap.height === outH;

  // Fast Path: lock-free per-worker CPU OffscreenCanvas convertToBlob (zero shared GPU IPC contention across 4-16 workers!)
  if (!opts.useMozJpeg) {
    const target = getSlotCpuCanvas(slot, outW, outH);
    if (!target) return null;
    const { canvas, ctx } = target;
    const needsFilter = opts.enhanceTextContrast && !opts.grayscale;
    if (isUnscaled && !needsFilter) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0);
    } else {
      ctx.imageSmoothingEnabled = !isUnscaled;
      if (!isUnscaled) ctx.imageSmoothingQuality = opts.fastScale ? 'low' : 'medium';
      if (needsFilter) ctx.filter = 'contrast(1.14) brightness(1.02)';
      ctx.drawImage(bitmap, 0, 0, outW, outH);
      if (needsFilter) ctx.filter = 'none';
    }
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: clampedQ });
    return {
      buffer: await blob.arrayBuffer(),
      outW,
      outH,
      colorSpace: 'DeviceRGB',
    };
  }

  // Quality/Smallest/B&W Path: CPU-backed willReadFrequently canvas (zero GPU readback stalls!)
  const target = getSlotCpuCanvas(slot, outW, outH);
  if (!target) return null;
  const { canvas, ctx } = target;
  ctx.imageSmoothingEnabled = !isUnscaled;
  if (!isUnscaled) ctx.imageSmoothingQuality = opts.fastScale ? 'low' : 'medium';
  ctx.filter = 'none';
  ctx.drawImage(bitmap, 0, 0, outW, outH);

  const imgData = ctx.getImageData(0, 0, outW, outH);
  const mozRes = await encodeRawRgbaWithMozJpeg(imgData.data, outW, outH, downscaleRatio, profile, opts, slot);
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

/** Fast calibration-only size probe: reads `blob.size` directly without allocating/copying an ArrayBuffer! */
async function measureBitmapEncodedSize(
  bitmap: ImageBitmap,
  slot: CanvasSlot,
  srcW: number,
  srcH: number,
  profile: UltraImageCalibrateProfile,
  opts: {
    useMozJpeg: boolean;
    grayscale: boolean;
    enhanceTextContrast: boolean;
    cleanPaper: boolean;
    sharpenBoost: boolean;
    fastScale: boolean;
    crispChroma?: boolean;
    knownGray?: boolean;
  }
): Promise<number> {
  if (opts.useMozJpeg) {
    const res = await encodeBitmap(bitmap, slot, srcW, srcH, profile, opts);
    return res ? res.buffer.byteLength : 0;
  }
  const { outW, outH } = computeTargetDimensions(srcW, srcH, profile.maxDimPx, profile.scaleFactor);
  const clampedQ = Math.max(0.08, Math.min(0.95, profile.quality));
  const target = getSlotCpuCanvas(slot, outW, outH);
  if (!target) return 0;
  const { canvas, ctx } = target;
  const isUnscaled = bitmap.width === outW && bitmap.height === outH;
  const needsFilter = opts.enhanceTextContrast && !opts.grayscale;
  if (isUnscaled && !needsFilter) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, 0, 0);
  } else {
    ctx.imageSmoothingEnabled = !isUnscaled;
    if (!isUnscaled) ctx.imageSmoothingQuality = opts.fastScale ? 'low' : 'medium';
    if (needsFilter) ctx.filter = 'contrast(1.14) brightness(1.02)';
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    if (needsFilter) ctx.filter = 'none';
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: clampedQ });
  return blob.size;
}

// ============================================================================
// Binary PDF Content Stream Grayscale Converter (for vector text/shapes)
// ============================================================================

const ASCII_ENC = new TextEncoder();
const LATIN1_DEC = new TextDecoder('latin1');
const RE_GRAY_RGB = /(^|[\s\r\n])(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(rg|RG)(?=[\s\r\n/\[(<]|$)/g;
const RE_GRAY_CMYK = /(^|[\s\r\n])(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(k|K)(?=[\s\r\n/\[(<]|$)/g;

function hasContentColorOpByte(raw: Uint8Array): boolean {
  const len = raw.byteLength;
  for (let i = 0; i < len; i++) {
    const b = raw[i];
    // Quick scan for 'r' (rg), 'R' (RG), 'k', 'K' preceded by whitespace
    if ((b === 114 || b === 82) && i + 1 < len && (raw[i + 1] === 103 || raw[i + 1] === 71)) {
      if (i === 0 || raw[i - 1] <= 32) return true;
    } else if (b === 107 || b === 75) {
      if (i > 0 && raw[i - 1] <= 32 && (i + 1 >= len || raw[i + 1] <= 32 || raw[i + 1] === 47 || raw[i + 1] === 91 || raw[i + 1] === 40 || raw[i + 1] === 60)) {
        return true;
      }
    }
  }
  return false;
}

function convertContentStreamBytesToGray(raw: Uint8Array, enhanceContrast: boolean): Uint8Array | null {
  if (!hasContentColorOpByte(raw)) return null;
  let text: string;
  try {
    text = LATIN1_DEC.decode(raw);
  } catch {
    return null;
  }
  let changed = false;
  const lum = (r: number, g: number, b: number) => {
    let v = Math.max(0, Math.min(1, 0.299 * r + 0.587 * g + 0.114 * b));
    // Preserve light-gray table tints/borders (snap only >=0.93 to white) while deepening dark text cleanly
    if (enhanceContrast) v = v < 0.45 ? v * 0.52 : v > 0.93 ? 1 : v;
    return v.toFixed(3);
  };
  RE_GRAY_RGB.lastIndex = 0;
  RE_GRAY_CMYK.lastIndex = 0;
  const out = text
    .replace(RE_GRAY_RGB, (_m, pre, r, g, b, op) => {
      changed = true;
      return `${pre}${lum(+r, +g, +b)} ${op === 'RG' ? 'G' : 'g'}`;
    })
    .replace(RE_GRAY_CMYK, (_m, pre, c, m, y, k, op) => {
      changed = true;
      const r = 1 - Math.min(1, +c + +k);
      const g = 1 - Math.min(1, +m + +k);
      const b = 1 - Math.min(1, +y + +k);
      return `${pre}${lum(r, g, b)} ${op === 'K' ? 'G' : 'g'}`;
    });
  return changed ? ASCII_ENC.encode(out) : null;
}

// ============================================================================
// Worker Message Router
// ============================================================================

ctxSelf.onmessage = async (ev: MessageEvent<UltraImageWorkerRequest>) => {
  const job = ev.data;
  if (!job) return;

  if (job.kind === 'init-file') {
    registeredSourceFile = job.file;
    if (job.maxSlots) configureSlotCount(job.maxSlots);
    ctxSelf.postMessage({ kind: 'init-file', id: job.id, ok: true } satisfies UltraImageInitFileReply);
    return;
  }

  if (job.kind === 'warm-moz') {
    try {
      if (!mozWarmed) {
        const tiny = new Uint8ClampedArray(8 * 8 * 4);
        tiny.fill(255);
        await encodeRgbaWithMozJpegWasm(tiny, 8, 8, {
          quality: 0.75,
          grayscale: false,
          ultraFast: true,
        });
        mozWarmed = true;
      }
      ctxSelf.postMessage({ kind: 'warm-moz', id: job.id, ok: true } satisfies UltraImageWarmMozReply);
    } catch {
      ctxSelf.postMessage({ kind: 'warm-moz', id: job.id, ok: false } satisfies UltraImageWarmMozReply);
    }
    return;
  }

  if (job.kind === 'deflate') {
    try {
      const raw = await readJobBytes(job);
      const outBuffer = await deflateNativeBuffer(raw, Boolean(job.forceReturn));
      if (outBuffer) {
        ctxSelf.postMessage(
          { kind: 'deflate', id: job.id, ok: true, outBuffer } satisfies UltraImageDeflateReply,
          [outBuffer]
        );
      } else {
        ctxSelf.postMessage({ kind: 'deflate', id: job.id, ok: false } satisfies UltraImageDeflateReply);
      }
    } catch {
      ctxSelf.postMessage({ kind: 'deflate', id: job.id, ok: false } satisfies UltraImageDeflateReply);
    }
    return;
  }

  if (job.kind === 'grayscale-content') {
    try {
      const raw = await readJobBytes(job);
      const plain = job.isFlate ? await inflateNative(raw) : raw;
      const grayPlain = convertContentStreamBytesToGray(plain, Boolean(job.enhanceTextContrast));
      if (!grayPlain) {
        if (!job.isFlate && job.deflateIfUnchanged && raw.byteLength >= 2048) {
          const outBuffer = await deflateNativeBuffer(raw, false);
          if (outBuffer) {
            ctxSelf.postMessage(
              {
                kind: 'grayscale-content',
                id: job.id,
                ok: true,
                outBuffer,
                outFlate: true,
              } satisfies UltraImageGrayscaleContentReply,
              [outBuffer]
            );
            return;
          }
        }
        ctxSelf.postMessage({ kind: 'grayscale-content', id: job.id, ok: false } satisfies UltraImageGrayscaleContentReply);
        return;
      }
      const deflated = grayPlain.byteLength >= 256 ? await deflateNativeBuffer(grayPlain, true) : null;
      const outBuffer = deflated ?? grayPlain.slice().buffer;
      ctxSelf.postMessage(
        {
          kind: 'grayscale-content',
          id: job.id,
          ok: true,
          outBuffer,
          outFlate: Boolean(deflated),
        } satisfies UltraImageGrayscaleContentReply,
        [outBuffer]
      );
    } catch {
      ctxSelf.postMessage({ kind: 'grayscale-content', id: job.id, ok: false } satisfies UltraImageGrayscaleContentReply);
    }
    return;
  }

  const slotIdx = await acquireSlot();
  const slot = slots[slotIdx];
  let bitmap: ImageBitmap | null = null;
  try {
    const raw = await readJobBytes(job);
    const fallbackByteLen = raw.byteLength || job.fileLen || 0;
    const useMozJpeg = Boolean(job.useMozJpeg);
    const visualTransform = job.grayscale || job.enhanceTextContrast;
    const threshold = job.kind === 'transcode' ? (job.keepThreshold ?? 0.96) : 0.96;

    // Single-decode Flate/Raw fast path (inflate + unfilter executes AT MOST ONCE!)
    let predecodedFlateRaw: Uint8Array | undefined;
    let skipDirectBox = false;
    if (
      job.kind === 'transcode' &&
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
      predecodedFlateRaw = await inflateAndUnfilterFlateRaw(job, raw);

      if (useMozJpeg) {
        let directRgba: Uint8ClampedArray | null = null;
        if (outW === job.srcWidth && outH === job.srcHeight) {
          directRgba = decodePixelsToRgba(job, predecodedFlateRaw, slot, false).rgba;
        } else {
          // Turbo zero-copy bypass: box-downsample straight into MozJPEG WASM (skips ImageData, createImageBitmap, drawImage & getImageData!)
          skipDirectBox = true;
          directRgba = tryDirectBoxDownsampleRgba(job, predecodedFlateRaw, outW, outH);
        }
        if (directRgba) {
          const enc = await encodeRawRgbaWithMozJpeg(
            directRgba,
            outW,
            outH,
            downscaleRatio,
            { quality: job.quality, maxDimPx: job.maxDimPx, scaleFactor: job.scaleFactor },
            {
              grayscale: job.grayscale,
              enhanceTextContrast: job.enhanceTextContrast,
              cleanPaper: job.cleanPaper,
              sharpenBoost: job.sharpenBoost,
              crispChroma: job.crispChroma,
              knownGray: job.colorType === 'gray' || (job.colorType === 'indexed' && job.paletteBase === 'gray'),
            },
            slot
          );
          if (enc && (visualTransform || job.originalBytes <= 0 || enc.buffer.byteLength < job.originalBytes * threshold)) {
            ctxSelf.postMessage(
              {
                kind: 'transcode',
                id: job.id,
                ok: true,
                skipped: false,
                jpgBuffer: enc.buffer,
                outWidth: enc.outW,
                outHeight: enc.outH,
                outColorSpace: enc.colorSpace,
              } satisfies UltraImageTranscodeReply,
              [enc.buffer]
            );
            return;
          }
          ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: true, skipped: true } satisfies UltraImageTranscodeReply);
          return;
        }
      }

      if (!useMozJpeg && !(job.enhanceTextContrast && !job.grayscale)) {
        let imgData: ImageData | null = null;
        if (outW < job.srcWidth || outH < job.srcHeight) {
          skipDirectBox = true;
          imgData = tryDirectBoxDownsamplePixels(job, predecodedFlateRaw, outW, outH);
        } else {
          const { rgba, w, h } = decodePixelsToRgba(job, predecodedFlateRaw, slot, true);
          imgData = new ImageData(rgba, w, h);
        }
        if (imgData) {
          const target = getSlotCpuCanvas(slot, outW, outH);
          if (target) {
            target.ctx.putImageData(imgData, 0, 0);
            const blob = await target.canvas.convertToBlob({
              type: 'image/jpeg',
              quality: Math.max(0.08, Math.min(0.95, job.quality)),
            });
            const ab = await blob.arrayBuffer();
            if (
              ab.byteLength >= 64 &&
              (visualTransform || job.originalBytes <= 0 || ab.byteLength < job.originalBytes * threshold)
            ) {
              ctxSelf.postMessage(
                {
                  kind: 'transcode',
                  id: job.id,
                  ok: true,
                  skipped: false,
                  jpgBuffer: ab,
                  outWidth: outW,
                  outHeight: outH,
                  outColorSpace: 'DeviceRGB',
                } satisfies UltraImageTranscodeReply,
                [ab]
              );
              return;
            }
            ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: true, skipped: true } satisfies UltraImageTranscodeReply);
            return;
          }
        }
      }
    }

    bitmap = await decodeToImageBitmap(job, raw, slot, predecodedFlateRaw, skipDirectBox);
    if (!bitmap) {
      if (job.kind === 'calibrate') {
        ctxSelf.postMessage({
          kind: 'calibrate',
          id: job.id,
          ok: false,
          sizes: job.profiles.map(() => fallbackByteLen),
        } satisfies UltraImageCalibrateReply);
      } else {
        ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies UltraImageTranscodeReply);
      }
      return;
    }

    const srcW = job.srcWidth > 0 ? job.srcWidth : bitmap.width;
    const srcH = job.srcHeight > 0 ? job.srcHeight : bitmap.height;

    if (job.kind === 'calibrate') {
      const sizes: number[] = [];
      const calFastScale = job.crispChroma ? job.fastScale : true;
      const calOpts = {
        useMozJpeg,
        grayscale: job.grayscale,
        enhanceTextContrast: job.enhanceTextContrast,
        cleanPaper: job.cleanPaper,
        sharpenBoost: job.sharpenBoost,
        fastScale: calFastScale,
        crispChroma: job.crispChroma,
        knownGray: job.colorType === 'gray' || (job.colorType === 'indexed' && job.paletteBase === 'gray'),
      };
      for (const p of job.profiles) {
        const sz = await measureBitmapEncodedSize(bitmap, slot, srcW, srcH, p, calOpts);
        sizes.push(sz > 0 ? sz : fallbackByteLen);
      }
      ctxSelf.postMessage({ kind: 'calibrate', id: job.id, ok: true, sizes } satisfies UltraImageCalibrateReply);
      return;
    }

    const encoded = await encodeBitmap(
      bitmap,
      slot,
      srcW,
      srcH,
      { quality: job.quality, maxDimPx: job.maxDimPx, scaleFactor: job.scaleFactor },
      {
        useMozJpeg,
        grayscale: job.grayscale,
        enhanceTextContrast: job.enhanceTextContrast,
        cleanPaper: job.cleanPaper,
        sharpenBoost: job.sharpenBoost,
        fastScale: job.fastScale,
        crispChroma: job.crispChroma,
        knownGray: job.colorType === 'gray' || (job.colorType === 'indexed' && job.paletteBase === 'gray'),
      }
    );

    if (
      !encoded ||
      encoded.buffer.byteLength < 64 ||
      (!visualTransform && job.originalBytes > 0 && encoded.buffer.byteLength >= job.originalBytes * threshold)
    ) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: true, skipped: true } satisfies UltraImageTranscodeReply);
      return;
    }

    ctxSelf.postMessage(
      {
        kind: 'transcode',
        id: job.id,
        ok: true,
        skipped: false,
        jpgBuffer: encoded.buffer,
        outWidth: encoded.outW,
        outHeight: encoded.outH,
        outColorSpace: encoded.colorSpace,
      } satisfies UltraImageTranscodeReply,
      [encoded.buffer]
    );
  } catch {
    if (job.kind === 'calibrate') {
      ctxSelf.postMessage({
        kind: 'calibrate',
        id: job.id,
        ok: false,
        sizes: job.profiles.map(() => 0),
      } satisfies UltraImageCalibrateReply);
    } else {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies UltraImageTranscodeReply);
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
