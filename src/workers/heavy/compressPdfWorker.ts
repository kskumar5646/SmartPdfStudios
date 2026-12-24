/**
 * Dedicated Isolated Compress PDF Web Worker (MozJPEG WASM + CTM Display-DPI + Zero-Heap Streaming)
 * Runs vector-preserving image optimization (MozJPEG WASM Trellis + Optimized Huffman + True 1-Channel Grayscale,
 * CTM Display-DPI smart downscaling, CMYK/RGB/Gray/CalRGB/CalGray/Indexed 1-8bit + chained filters + paired SMask scaling),
 * deep stream/font/XObject deduplication, uncompressed content-stream deflation, and off-main-thread streaming page encoding.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from 'pdf-lib';
import {
  applySubtleDownscaleSharpenRgba,
  cleanDocumentPaperRgba,
  deflateZlibBytes,
  encodeRgbaWithMozJpegWasm,
  isLikelyNeutralDocumentPageRgba,
  isRgbaEffectivelyGrayscale,
  tryEncodePureText1BitFlateRgba,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

interface PdfJsImageDecodersModule {
  JpxImage?: new () => {
    parse: (data: Uint8Array) => void;
    width: number;
    height: number;
    componentsCount: number;
    tiles: Array<{ left: number; top: number; width: number; height: number; items: Uint8ClampedArray }>;
  };
  JpegImage?: new (opts?: { decodeTransform?: Int32Array | null; colorTransform?: number }) => {
    parse: (data: Uint8Array) => void;
    width: number;
    height: number;
    numComponents: number;
    getData: (opts: { width: number; height: number; forceRGBA?: boolean; isSourcePDF?: boolean }) => Uint8ClampedArray;
  };
}

let cachedImageDecodersPromise: Promise<PdfJsImageDecodersModule | null> | null = null;
async function getPdfJsImageDecoders(): Promise<PdfJsImageDecodersModule | null> {
  if (!cachedImageDecodersPromise) {
    cachedImageDecodersPromise = (async () => {
      try {
        // @ts-expect-error pdfjs-dist does not ship .d.ts for image_decoders/pdf.image_decoders.js
        const mod = (await import('pdfjs-dist/image_decoders/pdf.image_decoders.js')) as unknown as {
          default?: PdfJsImageDecodersModule;
          JpxImage?: PdfJsImageDecodersModule['JpxImage'];
          JpegImage?: PdfJsImageDecodersModule['JpegImage'];
        };
        const resolved = mod.default || mod;
        return {
          JpxImage: resolved.JpxImage || mod.JpxImage,
          JpegImage: resolved.JpegImage || mod.JpegImage,
        };
      } catch {
        return null;
      }
    })();
  }
  return cachedImageDecodersPromise;
}

export type CompressWorkerJob =
  | {
      id: string;
      kind: 'compress-lossless';
      file: File;
      options: {
        stripMetadata?: boolean;
        stripAnnotations?: boolean;
        pageRange?: string;
      };
    }
  | {
      id: string;
      kind: 'streaming-repack-lossless';
      file: File;
      options: {
        stripMetadata?: boolean;
        stripAnnotations?: boolean;
        pageRange?: string;
      };
    }
  | {
      id: string;
      kind: 'vector-compress';
      file: File;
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
        /** STRICTLY Smallest Size only: protect all vector text, colors, design & watermarks while compressing photos harder */
        smallestTextPriority?: boolean;
        /** Optional CTM clarity margin multiplier (defaults to 1.12; Normal quality-driven mode uses 1.04 for exact iLovePDF/Smallpdf DPI parity) */
        ctmMargin?: number;
        /** Normal quality-driven mode: uniform crisp downscale sharpening & smarter DCT anti-bloat threshold */
        qualityDrivenSharp?: boolean;
        /** Brand-new Normal Smart Compressor (6-pillar: knee-point calibration, neutral paper clean, 1-bit Flate, font/stream Flate, ahex-dct) */
        normalSmartMode?: boolean;
        normalPreset?: 'balanced' | 'smallest' | 'max-quality';
      };
    }
  | {
      id: string;
      kind: 'encode-page-jpeg';
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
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
  | {
      id: string;
      kind: 'transcode-disk-image';
      rawBuffer?: ArrayBuffer;
      sourceFile?: File;
      fileStart?: number;
      fileLen?: number;
      streamKind: 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'jpx' | 'flate' | 'raw';
      srcWidth: number;
      srcHeight: number;
      colorType: 'rgb' | 'gray' | 'cmyk';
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
    };

export interface VectorCompressWorkerResult {
  buffer?: ArrayBuffer;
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
}

export interface EncodePageJpegWorkerResult {
  jpegBuffer: ArrayBuffer;
  isGrayscale: boolean;
}

export interface TranscodeDiskImageWorkerResult {
  jpegBuffer: ArrayBuffer;
  width: number;
  height: number;
  isGrayscale: boolean;
}

interface CompressWorkerResponse {
  id: string;
  type: 'progress' | 'success' | 'error';
  progress?: number;
  stageMessage?: string;
  data?: unknown;
  error?: string;
}

let lastWorkerYieldAt = 0;
const yieldWorker = (): Promise<void> => {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastWorkerYieldAt < 80) return Promise.resolve();
  lastWorkerYieldAt = now;
  return new Promise<void>((r) => setTimeout(r, 0));
};

function toTransferableBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function parsePageRangeList(input: string | undefined, totalPages: number): number[] {
  if (!input || !input.trim() || input.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const set = new Set<number>();
  const tokens = input.split(/[,;\s]+/).filter(Boolean);
  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)-(\d+|z)$/i);
    if (rangeMatch) {
      const start = Math.max(1, parseInt(rangeMatch[1], 10));
      const end =
        rangeMatch[2].toLowerCase() === 'z'
          ? totalPages
          : Math.min(totalPages, parseInt(rangeMatch[2], 10));
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let p = lo; p <= hi; p++) {
        if (p >= 1 && p <= totalPages) set.add(p);
      }
    } else {
      const single = parseInt(tok, 10);
      if (Number.isFinite(single) && single >= 1 && single <= totalPages) {
        set.add(single);
      }
    }
  }
  const res = Array.from(set).sort((a, b) => a - b);
  return res.length > 0 ? res : Array.from({ length: totalPages }, (_, i) => i + 1);
}

function postProgress(id: string, progress: number, stageMessage: string) {
  self.postMessage({
    id,
    type: 'progress',
    progress,
    stageMessage,
  } satisfies CompressWorkerResponse);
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

async function deflateBytesNative(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function' || raw.byteLength < 64) return null;
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    void writer.write(copy);
    void writer.close();
    const compressedBuf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(compressedBuf);
  } catch {
    return null;
  }
}

/**
 * Decode PDF ASCII85 stream payload cleanly (used for chained filters like [/ASCII85Decode /DCTDecode]).
 */
function decodeAscii85(input: Uint8Array): Uint8Array | null {
  try {
    const out: number[] = [];
    const tuple: number[] = [];
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === 126) {
        // '~' -> expect '>' end marker
        break;
      }
      if (ch <= 32) continue; // whitespace
      if (ch === 122) {
        // 'z' shorthand for four zero bytes
        if (tuple.length !== 0) return null;
        out.push(0, 0, 0, 0);
        continue;
      }
      if (ch < 33 || ch > 117) return null;
      tuple.push(ch - 33);
      if (tuple.length === 5) {
        const val =
          (((tuple[0] * 85 + tuple[1]) * 85 + tuple[2]) * 85 + tuple[3]) * 85 + tuple[4];
        out.push((val >>> 24) & 255, (val >>> 16) & 255, (val >>> 8) & 255, val & 255);
        tuple.length = 0;
      }
    }
    if (tuple.length > 0) {
      const padCount = 5 - tuple.length;
      for (let p = 0; p < padCount; p++) tuple.push(84);
      const val =
        (((tuple[0] * 85 + tuple[1]) * 85 + tuple[2]) * 85 + tuple[3]) * 85 + tuple[4];
      const keep = 4 - padCount;
      if (keep >= 1) out.push((val >>> 24) & 255);
      if (keep >= 2) out.push((val >>> 16) & 255);
      if (keep >= 3) out.push((val >>> 8) & 255);
    }
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

/**
 * Decode PDF ASCIIHex stream payload cleanly (used for chained filters like [/ASCIIHexDecode /DCTDecode]).
 */
function decodeAsciiHex(input: Uint8Array): Uint8Array | null {
  try {
    const out: number[] = [];
    let hi = -1;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === 62) break; // '>' EOD marker
      if (ch <= 32) continue; // whitespace
      let v = -1;
      if (ch >= 48 && ch <= 57) v = ch - 48;
      else if (ch >= 65 && ch <= 70) v = ch - 55;
      else if (ch >= 97 && ch <= 102) v = ch - 87;
      else return null;
      if (hi < 0) {
        hi = v;
      } else {
        out.push((hi << 4) | v);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi << 4);
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

/**
 * Unpack 1-bit, 2-bit, 4-bit, or 16-bit per component packed scanlines into 8-bit component values.
 */
function unpackSubByteSamples(
  packed: Uint8Array,
  width: number,
  height: number,
  colors: number,
  bpc: number,
  isIndexed: boolean
): Uint8Array | null {
  if (bpc === 8) return packed;
  if (bpc === 16) {
    const samplesTotal = width * height * colors;
    if (packed.length < samplesTotal * 2) return null;
    const out = new Uint8Array(samplesTotal);
    for (let i = 0, s = 0; i < samplesTotal; i++, s += 2) {
      // Big-endian 16-bit sample -> take high byte (equivalent to >> 8)
      out[i] = packed[s];
    }
    return out;
  }
  if (bpc !== 1 && bpc !== 2 && bpc !== 4) return null;
  const samplesPerRow = width * colors;
  const rowStrideBytes = Math.ceil((samplesPerRow * bpc) / 8);
  if (packed.length < height * rowStrideBytes) return null;

  const out = new Uint8Array(height * samplesPerRow);
  const mask = (1 << bpc) - 1;
  const maxVal = mask;

  for (let y = 0; y < height; y++) {
    const srcRow = y * rowStrideBytes;
    const dstRow = y * samplesPerRow;
    let bitPos = 0;
    for (let x = 0; x < samplesPerRow; x++) {
      const byteIdx = srcRow + (bitPos >> 3);
      const shift = 8 - bpc - (bitPos & 7);
      const rawVal = (packed[byteIdx] >> shift) & mask;
      out[dstRow + x] = isIndexed ? rawVal : Math.round((rawVal * 255) / maxVal);
      bitPos += bpc;
    }
  }
  return out;
}

function unpredictFlatePixels(
  data: Uint8Array,
  width: number,
  height: number,
  colors: number,
  predictor: number,
  bpc = 8
): Uint8Array | null {
  const rowBytes = Math.ceil((width * colors * bpc) / 8);
  const expectedRaw = height * rowBytes;

  if (predictor <= 1) {
    return data.length >= expectedRaw ? data : null;
  }

  if (predictor === 2) {
    if (bpc !== 8 || data.length < expectedRaw) return null;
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
    const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));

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

function releaseOffscreen(canvas: OffscreenCanvas | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

let workerHwJpegDisabled = false;
let workerHwJpegConsecutiveFails = 0;
let workerGpuCanvasDisabled = false;

interface WorkerFastCanvasSlot {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  isGpu: boolean;
  busy: boolean;
}

const workerFastCanvasSlots: WorkerFastCanvasSlot[] = [];
const WORKER_MAX_PIPELINED_CANVAS_SLOTS = 2;

let cachedOffscreenFilterSupport: boolean | null = null;
function supportsOffscreenCtxFilter(ctx: OffscreenCanvasRenderingContext2D): boolean {
  if (cachedOffscreenFilterSupport !== null) return cachedOffscreenFilterSupport;
  try {
    if (!('filter' in ctx)) {
      cachedOffscreenFilterSupport = false;
      return false;
    }
    const prev = ctx.filter;
    ctx.filter = 'grayscale(1)';
    const ok = typeof ctx.filter === 'string' && ctx.filter.includes('grayscale');
    ctx.filter = prev || 'none';
    cachedOffscreenFilterSupport = ok;
    return ok;
  } catch {
    cachedOffscreenFilterSupport = false;
    return false;
  }
}

function buildHardwareCanvasFilter(grayscale: boolean, enhanceTextContrast: boolean): string {
  if (grayscale && enhanceTextContrast) return 'grayscale(1) contrast(1.24) brightness(1.04)';
  if (grayscale) return 'grayscale(1)';
  if (enhanceTextContrast) return 'contrast(1.22) brightness(1.03)';
  return 'none';
}

function withWorkerOpTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * 2-slot pipelined CPU-backed OffscreenCanvas pool per worker for Compress by Part.
 * - Allows 2 concurrent images per worker to overlap decode + Skia SIMD draw + convertToBlob safely (zero canvas race!).
 * - Always uses `{ willReadFrequently: true, alpha: false }` so 8–12 concurrent Web Workers NEVER deadlock
 *   Chromium's shared GPU command buffer or trigger Android/Desktop GPU context loss mid-job!
 */
function acquireWorkerFastCanvasSlot(
  w: number,
  h: number,
  _useGpu = false
): { slot: WorkerFastCanvasSlot; transient: boolean } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const safeW = Math.max(16, Math.round(w));
  const safeH = Math.max(16, Math.round(h));

  let found = workerFastCanvasSlots.find((s) => !s.busy);
  if (!found && workerFastCanvasSlots.length < WORKER_MAX_PIPELINED_CANVAS_SLOTS) {
    try {
      const canvas = new OffscreenCanvas(safeW, safeH);
      const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
      if (ctx) {
        found = { canvas, ctx, isGpu: false, busy: true };
        workerFastCanvasSlots.push(found);
        return { slot: found, transient: false };
      }
    } catch {
      return null;
    }
  }
  if (found) {
    found.busy = true;
    if (found.canvas.width !== safeW) found.canvas.width = safeW;
    if (found.canvas.height !== safeH) found.canvas.height = safeH;
    return { slot: found, transient: false };
  }

  // All 2 persistent slots busy (rare burst) -> create a transient canvas freed immediately after encode
  try {
    const canvas = new OffscreenCanvas(safeW, safeH);
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!ctx) return null;
    return { slot: { canvas, ctx, isGpu: false, busy: true }, transient: true };
  } catch {
    return null;
  }
}

function releaseWorkerFastCanvasSlot(acquired: { slot: WorkerFastCanvasSlot; transient: boolean } | null): void {
  if (!acquired) return;
  if (acquired.transient) {
    releaseOffscreen(acquired.slot.canvas);
  } else {
    acquired.slot.busy = false;
  }
}

/**
 * Safe timeout-guarded native SIMD OffscreenCanvas JPEG encode.
 * Uses CPU-backed canvas (zero GPU deadlock / zero Android OOM!)
 * and only disables itself after 3 consecutive failures so one giant slow scan never
 * degrades the remaining 5,000 pages to 15× slower software WASM.
 */
async function safeOffscreenConvertToJpegBuffer(
  canvas: OffscreenCanvas,
  quality: number
): Promise<ArrayBuffer | null> {
  if (workerHwJpegDisabled) return null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const markFail = () => {
    workerHwJpegConsecutiveFails++;
    if (workerHwJpegConsecutiveFails >= 3) {
      workerHwJpegDisabled = true;
    }
  };
  try {
    const q = Math.max(0.16, Math.min(0.95, quality));
    const blob = await Promise.race<Blob | null>([
      canvas.convertToBlob({ type: 'image/jpeg', quality: q }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 12_000);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (!blob || blob.size < 64) {
      markFail();
      return null;
    }
    const buf = await withWorkerOpTimeout(blob.arrayBuffer(), 8_000, 'blob.arrayBuffer');
    if (!buf || buf.byteLength < 64) {
      markFail();
      return null;
    }
    workerHwJpegConsecutiveFails = 0;
    return buf;
  } catch {
    if (timer) clearTimeout(timer);
    markFail();
    return null;
  }
}

/**
 * Encode an OffscreenCanvas using MozJPEG WASM (Trellis + Optimized Huffman + True 1-Channel Grayscale)
 * with graceful fallback to native OffscreenCanvas.convertToBlob if WASM fails.
 */
async function encodeOffscreenToJpeg(
  canvas: OffscreenCanvas,
  quality: number,
  opts: { grayscale?: boolean; crispChroma?: boolean; fastMode?: boolean } = {}
): Promise<{ bytes: Uint8Array; isGrayscale: boolean }> {
  const q = Math.max(0.18, Math.min(0.95, quality));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    try {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const wasmEncoded = await encodeRgbaWithMozJpegWasm(imgData.data, canvas.width, canvas.height, {
        quality: q,
        grayscale: opts.grayscale,
        crispChroma: opts.crispChroma,
        fastMode: opts.fastMode,
      });
      if (wasmEncoded && wasmEncoded.bytes.byteLength >= 64) {
        return wasmEncoded;
      }
    } catch {
      // fall through cleanly to OffscreenCanvas fallback
    }
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    isGrayscale: false,
  };
}

function renderDownscaledOffscreen(
  source: ImageBitmap | OffscreenCanvas,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  fillBg: string | null = '#ffffff',
  fastQuality = false,
  cssFilter?: string
): OffscreenCanvas {
  const safeW = Math.max(16, Math.round(targetW));
  const safeH = Math.max(16, Math.round(targetH));
  const smoothQ: ImageSmoothingQuality = fastQuality ? 'medium' : 'high';
  const mipThreshold = fastQuality ? 0.42 : 0.52;

  let curr: ImageBitmap | OffscreenCanvas = source;
  let curW = srcW;
  let curH = srcH;
  const intermediates: OffscreenCanvas[] = [];

  try {
    // Progressive 50% mipmap steps prevent high-ratio bilinear aliasing/blur
    while (curW * mipThreshold > safeW || curH * mipThreshold > safeH) {
      const nextW = Math.max(safeW, Math.round(curW * 0.5));
      const nextH = Math.max(safeH, Math.round(curH * 0.5));
      if (nextW === curW && nextH === curH) break;
      const step = new OffscreenCanvas(nextW, nextH);
      const sCtx = step.getContext('2d', { willReadFrequently: true });
      if (!sCtx) break;
      if (fillBg) {
        sCtx.fillStyle = fillBg;
        sCtx.fillRect(0, 0, nextW, nextH);
      }
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = smoothQ;
      sCtx.drawImage(curr, 0, 0, curW, curH, 0, 0, nextW, nextH);
      intermediates.push(step);
      curr = step;
      curW = nextW;
      curH = nextH;
    }

    const out = new OffscreenCanvas(safeW, safeH);
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('OffscreenCanvas 2D unavailable.');
    if (fillBg) {
      ctx.fillStyle = fillBg;
      ctx.fillRect(0, 0, safeW, safeH);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = smoothQ;
    if (cssFilter && cssFilter !== 'none') {
      ctx.filter = cssFilter;
    }
    ctx.drawImage(curr, 0, 0, curW, curH, 0, 0, safeW, safeH);
    if (cssFilter && cssFilter !== 'none') {
      ctx.filter = 'none';
    }
    return out;
  } finally {
    intermediates.forEach((c) => releaseOffscreen(c));
  }
}

/**
 * Parse page content streams (plus Form XObjects) to measure the actual maximum display width & height
 * (in PDF points, 1/72 inch) of each embedded Image XObject via the PDF Current Transformation Matrix (CTM).
 * This allows DPI-exact downsampling: a 2400px photo placed in a 1-inch logo box shrinks
 * to 150px (99% smaller, zero visual loss!) while full-page diagrams preserve crisp resolution!
 */
async function computeImageDisplaySizesInWorker(pdfDoc: PDFDocument): Promise<{
  displayMap: Map<
    string,
    {
      maxWidthPt: number;
      maxHeightPt: number;
      pageUseCount: number;
      maxPageCoverage: number;
      lastPageIdx: number;
    }
  >;
  hasVisibleVectorText: boolean;
}> {
  const displayMap = new Map<
    string,
    {
      maxWidthPt: number;
      maxHeightPt: number;
      pageUseCount: number;
      maxPageCoverage: number;
      lastPageIdx: number;
    }
  >();
  const context = pdfDoc.context;
  const resourcesName = PDFName.of('Resources');
  const fontName = PDFName.of('Font');
  const xObjectName = PDFName.of('XObject');
  const contentsName = PDFName.of('Contents');
  const subtypeName = PDFName.of('Subtype');
  const formName = PDFName.of('Form');
  const imageName = PDFName.of('Image');
  const matrixName = PDFName.of('Matrix');
  let pagesWithVisibleText = 0;
  let scannedPages = 0;

  const mulMatrix = (
    m1: [number, number, number, number, number, number],
    m2: [number, number, number, number, number, number]
  ): [number, number, number, number, number, number] => [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];

  const decodeStreamToAscii = (streamObj: PDFRawStream): string | null => {
    try {
      const raw = streamObj.dict.get(PDFName.of('Filter'))
        ? decodePDFRawStream(streamObj).decode()
        : streamObj.contents;
      if (raw.byteLength > 4 * 1024 * 1024) return null; // skip gigantic vector streams for speed
      let s = '';
      const CHUNK = 32768;
      for (let i = 0; i < raw.length; i += CHUNK) {
        s += String.fromCharCode(...raw.subarray(i, Math.min(raw.length, i + CHUNK)));
      }
      return s;
    } catch {
      return null;
    }
  };

  const scanStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const MAX_CTM_SCAN_MS = 4500;

  const walkStream = (
    contentStr: string,
    xObjDict: PDFDict | null,
    initialCtm: [number, number, number, number, number, number],
    depth: number,
    visitedForms: Set<string>,
    pageIdx: number,
    pageAreaPt: number,
    pageTextCounter: { visibleOps: number }
  ) => {
    if (depth > 6) return;
    const stack: Array<{ ctm: [number, number, number, number, number, number]; tr: number }> = [];
    let ctm: [number, number, number, number, number, number] = [...initialCtm];
    let textRenderMode = 0;
    const numBuf: number[] = [];
    let lastName = '';

    // True PDF content-stream lexer: properly skips (...) literal strings (including nested parens & escapes),
    // <...> hex strings, %... comments, and BI...ID...EI inline image binary payloads, and resets numBuf on EVERY operator!
    // Prevents text like "(Q.1)" or "(10 cm)" from ever corrupting the CTM matrix!
    const len = contentStr.length;
    let i = 0;
    const isDelim = (ch: number) =>
      ch <= 32 ||
      ch === 40 || // (
      ch === 41 || // )
      ch === 60 || // <
      ch === 62 || // >
      ch === 91 || // [
      ch === 93 || // ]
      ch === 123 || // {
      ch === 125 || // }
      ch === 47 || // /
      ch === 37; // %

    while (i < len) {
      const ch = contentStr.charCodeAt(i);
      if (ch <= 32) {
        i++;
        continue;
      }
      // PDF comment % ... \n
      if (ch === 37) {
        while (i < len && contentStr.charCodeAt(i) !== 10 && contentStr.charCodeAt(i) !== 13) i++;
        continue;
      }
      // PDF literal string (...) with nested parens and backslash escapes
      if (ch === 40) {
        let parenDepth = 1;
        i++;
        while (i < len && parenDepth > 0) {
          const c = contentStr.charCodeAt(i);
          if (c === 92) {
            i += 2; // skip escaped char
            continue;
          }
          if (c === 40) parenDepth++;
          else if (c === 41) parenDepth--;
          i++;
        }
        continue;
      }
      // PDF dictionary << ... >> or hex string <...>
      if (ch === 60) {
        if (i + 1 < len && contentStr.charCodeAt(i + 1) === 60) {
          i += 2;
          continue;
        }
        i++;
        while (i < len && contentStr.charCodeAt(i) !== 62) i++;
        i++;
        continue;
      }
      if (ch === 62 || ch === 91 || ch === 93 || ch === 123 || ch === 125 || ch === 41) {
        i++;
        continue;
      }
      // PDF Name /Foo
      if (ch === 47) {
        const start = i + 1;
        i++;
        while (i < len && !isDelim(contentStr.charCodeAt(i))) i++;
        lastName = contentStr.slice(start, i);
        continue;
      }

      // Number or Operator token
      const start = i;
      while (i < len && !isDelim(contentStr.charCodeAt(i))) i++;
      const tok = contentStr.slice(start, i);

      // Fast numeric check
      const c0 = tok.charCodeAt(0);
      if (
        (c0 >= 48 && c0 <= 57) ||
        c0 === 45 || // -
        c0 === 43 || // +
        c0 === 46 // .
      ) {
        const parsed = Number(tok);
        if (Number.isFinite(parsed)) {
          numBuf.push(parsed);
          if (numBuf.length > 16) numBuf.shift();
          continue;
        }
      }

      // Skip inline image binary payload between ID and EI
      if (tok === 'ID') {
        const eiIdx = contentStr.indexOf('EI', i + 1);
        if (eiIdx === -1) break;
        i = eiIdx + 2;
        numBuf.length = 0;
        lastName = '';
        continue;
      }

      if (tok === 'q') {
        if (stack.length < 64) stack.push({ ctm: [...ctm], tr: textRenderMode });
      } else if (tok === 'Q') {
        const prev = stack.pop();
        if (prev) {
          ctm = prev.ctm;
          textRenderMode = prev.tr;
        }
      } else if (tok === 'BT') {
        textRenderMode = 0;
      } else if (tok === 'Tr') {
        if (numBuf.length >= 1) {
          textRenderMode = Math.round(numBuf[numBuf.length - 1]);
        }
      } else if (tok === 'Tj' || tok === 'TJ' || tok === "'" || tok === '"') {
        // Ignore rendering mode 3 (invisible OCR text layer behind scanned book pages!)
        if (textRenderMode !== 3) {
          pageTextCounter.visibleOps++;
        }
      } else if (tok === 'cm') {
        if (numBuf.length >= 6) {
          const n = numBuf.length;
          const mat: [number, number, number, number, number, number] = [
            numBuf[n - 6],
            numBuf[n - 5],
            numBuf[n - 4],
            numBuf[n - 3],
            numBuf[n - 2],
            numBuf[n - 1],
          ];
          ctm = mulMatrix(mat, ctm);
        }
      } else if (tok === 'Do') {
        if (lastName && xObjDict) {
          const xRef = xObjDict.get(PDFName.of(lastName));
          if (xRef instanceof PDFRef) {
            const target = context.lookup(xRef);
            if (target instanceof PDFRawStream) {
              const sub = target.dict.get(subtypeName);
              if (sub === imageName) {
                const dispW = Math.hypot(ctm[0], ctm[1]);
                const dispH = Math.hypot(ctm[2], ctm[3]);
                if (Number.isFinite(dispW) && Number.isFinite(dispH) && dispW > 4 && dispH > 4) {
                  const coverage = pageAreaPt > 1 ? Math.min(1.5, (dispW * dispH) / pageAreaPt) : 0;
                  const key = xRef.toString();
                  const prev = displayMap.get(key);
                  if (!prev) {
                    displayMap.set(key, {
                      maxWidthPt: dispW,
                      maxHeightPt: dispH,
                      pageUseCount: 1,
                      maxPageCoverage: coverage,
                      lastPageIdx: pageIdx,
                    });
                  } else {
                    if (dispW > prev.maxWidthPt) prev.maxWidthPt = dispW;
                    if (dispH > prev.maxHeightPt) prev.maxHeightPt = dispH;
                    if (coverage > prev.maxPageCoverage) prev.maxPageCoverage = coverage;
                    if (prev.lastPageIdx !== pageIdx) {
                      prev.pageUseCount++;
                      prev.lastPageIdx = pageIdx;
                    }
                  }
                }
              } else if (sub === formName && depth < 6) {
                const formKey = xRef.toString();
                if (!visitedForms.has(formKey)) {
                  visitedForms.add(formKey);
                  let formCtm = ctm;
                  const formMat = context.lookup(target.dict.get(matrixName));
                  if (formMat instanceof PDFArray && formMat.size() === 6) {
                    const vals: number[] = [];
                    for (let k = 0; k < 6; k++) {
                      const v = context.lookup(formMat.get(k));
                      vals.push(v instanceof PDFNumber ? v.asNumber() : k === 0 || k === 3 ? 1 : 0);
                    }
                    formCtm = mulMatrix(vals as [number, number, number, number, number, number], ctm);
                  }
                  const formRes = context.lookup(target.dict.get(resourcesName));
                  const formXObjRaw =
                    formRes instanceof PDFDict ? context.lookup(formRes.get(xObjectName)) : null;
                  const formXObj = formXObjRaw instanceof PDFDict ? formXObjRaw : xObjDict;
                  const formStr = decodeStreamToAscii(target);
                  if (formStr) {
                    walkStream(
                      formStr,
                      formXObj instanceof PDFDict ? formXObj : null,
                      formCtm,
                      depth + 1,
                      visitedForms,
                      pageIdx,
                      pageAreaPt,
                      pageTextCounter
                    );
                  }
                  visitedForms.delete(formKey);
                }
              }
            }
          }
        }
        lastName = '';
      }

      // CRITICAL: Clear operand stack on EVERY PDF operator so unrelated operands (rg, Tm, re, Tf) never leak into cm!
      numBuf.length = 0;
    }
  };

  const userUnitName = PDFName.of('UserUnit');
  const pages = pdfDoc.getPages();
  for (let p = 0; p < pages.length; p++) {
    try {
      scannedPages++;
      const pageObj = pages[p];
      const leaf = pageObj.node;
      const resObj =
        context.lookup(leaf.get(resourcesName)) ||
        context.lookup(leaf.getInheritableAttribute(resourcesName));
      const xObjRaw =
        resObj instanceof PDFDict ? context.lookup(resObj.get(xObjectName)) : null;
      const xObj = xObjRaw instanceof PDFDict ? xObjRaw : null;
      const hasFonts =
        resObj instanceof PDFDict && Boolean(context.lookup(resObj.get(fontName)));

      // Pure vector-text page (has fonts and no image XObjects)
      if (!xObj) {
        if (hasFonts) pagesWithVisibleText++;
        continue;
      }

      const uuObj = context.lookup(leaf.get(userUnitName));
      const userUnit =
        uuObj instanceof PDFNumber && uuObj.asNumber() > 0 && uuObj.asNumber() <= 75000
          ? uuObj.asNumber()
          : 1;
      const { width: pW, height: pH } = pageObj.getSize();
      const pageAreaPt = Math.max(1, pW * pH * userUnit * userUnit);

      const contents = context.lookup(leaf.get(contentsName));
      const streams: PDFRawStream[] = [];
      if (contents instanceof PDFRawStream) {
        streams.push(contents);
      } else if (contents instanceof PDFArray) {
        for (let s = 0; s < contents.size(); s++) {
          const item = context.lookup(contents.get(s));
          if (item instanceof PDFRawStream) streams.push(item);
        }
      }

      if (streams.length > 0) {
        const joined = streams
          .map((st) => decodeStreamToAscii(st) || '')
          .filter(Boolean)
          .join('\n');
        if (joined) {
          const pageTextCounter = { visibleOps: 0 };
          walkStream(
            joined,
            xObj,
            [userUnit, 0, 0, userUnit, 0, 0],
            0,
            new Set<string>(),
            p,
            pageAreaPt,
            pageTextCounter
          );
          if (pageTextCounter.visibleOps >= 2) {
            pagesWithVisibleText++;
          }
        }
      }
    } catch {
      // skip malformed page stream cleanly
    }
    if (p > 0 && p % 20 === 0) {
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - scanStartMs;
      if (elapsed > MAX_CTM_SCAN_MS) break;
      await yieldWorker();
    }
  }

  const hasVisibleVectorText =
    scannedPages > 0 && pagesWithVisibleText >= Math.max(1, Math.ceil(scannedPages * 0.25));

  return { displayMap, hasVisibleVectorText };
}

async function stripBloatAndDeduplicateWorker(
  pdfDoc: PDFDocument,
  options: { stripMetadata?: boolean; stripAnnotations?: boolean }
): Promise<{ deduplicatedCount: number; prunedObjectsCount: number; savedEstimatedBytes: number }> {
  const context = pdfDoc.context;
  const pieceInfoName = PDFName.of('PieceInfo');
  const thumbName = PDFName.of('Thumb');
  const metadataName = PDFName.of('Metadata');
  const annotsName = PDFName.of('Annots');
  const spiderInfoName = PDFName.of('SpiderInfo');
  const structTreeRootName = PDFName.of('StructTreeRoot');
  const structParentsName = PDFName.of('StructParents');
  const lengthName = PDFName.of('Length');
  const typeName = PDFName.of('Type');
  const subtypeName = PDFName.of('Subtype');
  const imageName = PDFName.of('Image');
  const formName = PDFName.of('Form');
  const filterName = PDFName.of('Filter');
  const flateName = PDFName.of('FlateDecode');
  const length1Name = PDFName.of('Length1');
  const nName = PDFName.of('N');
  const type1CName = PDFName.of('Type1C');
  const cidType0CName = PDFName.of('CIDFontType0C');
  const openTypeName = PDFName.of('OpenType');
  const objStmName = PDFName.of('ObjStm');
  const xrefName = PDFName.of('XRef');

  const detachedBloatRefs = new Set<PDFRef>();
  const collectAndDelete = (dict: PDFDict, key: PDFName) => {
    const existing = dict.get(key);
    if (existing instanceof PDFRef) detachedBloatRefs.add(existing);
    dict.delete(key);
  };

  try {
    collectAndDelete(pdfDoc.catalog, pieceInfoName);
    collectAndDelete(pdfDoc.catalog, spiderInfoName);
    collectAndDelete(pdfDoc.catalog, structTreeRootName);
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
      pg.node.delete(structParentsName);
      if (options.stripMetadata) collectAndDelete(pg.node, metadataName);
      if (options.stripAnnotations) pg.node.delete(annotsName);
    } catch {
      // ignore
    }
  }

  const allEntries = context.enumerateIndirectObjects();
  let savedEstimatedBytes = 0;

  // Compress uncompressed non-image streams (content streams, fonts, vector paths) using native deflate!
  for (let i = 0; i < allEntries.length; i++) {
    const [ref, obj] = allEntries[i];
    if (obj instanceof PDFDict) {
      collectAndDelete(obj, pieceInfoName);
      if (options.stripMetadata) collectAndDelete(obj, metadataName);
    } else if (obj instanceof PDFRawStream) {
      collectAndDelete(obj.dict, pieceInfoName);
      if (options.stripMetadata) collectAndDelete(obj.dict, metadataName);

      const sub = obj.dict.get(subtypeName);
      const streamType = obj.dict.get(typeName);
      if (
        !obj.dict.get(filterName) &&
        sub !== imageName &&
        streamType !== objStmName &&
        streamType !== xrefName &&
        obj.contents.byteLength >= 1024 &&
        obj.contents.byteLength <= 16 * 1024 * 1024
      ) {
        const deflated = await deflateBytesNative(obj.contents);
        if (deflated && deflated.byteLength < obj.contents.byteLength * 0.9) {
          savedEstimatedBytes += obj.contents.byteLength - deflated.byteLength;
          const newDict = obj.dict.clone(context);
          newDict.set(filterName, flateName);
          newDict.set(lengthName, PDFNumber.of(deflated.byteLength));
          context.assign(ref, PDFRawStream.of(newDict, deflated));
          allEntries[i] = [ref, context.lookup(ref) as typeof obj];
        }
      }
    }
    if (i > 0 && i % 350 === 0) await yieldWorker();
  }

  const buckets = new Map<string, Array<{ ref: PDFRef; bytes: Uint8Array; dictSig: string }>>();
  const refRemap = new Map<string, PDFRef>();
  const duplicateRefsToDelete: PDFRef[] = [];
  let deduplicatedCount = 0;

  for (let i = 0; i < allEntries.length; i++) {
    const [ref, obj] = allEntries[i];
    if (i > 0 && i % 80 === 0) await yieldWorker();
    if (!(obj instanceof PDFRawStream)) continue;

    const rawBytes = obj.contents;
    if (rawBytes.byteLength < 768) continue;

    const streamType = obj.dict.get(typeName);
    if (streamType === objStmName || streamType === xrefName) continue;

    const sub = obj.dict.get(subtypeName);
    const isImageStream = sub === imageName;
    const isFormXObject = sub === formName;
    const isFontStream =
      Boolean(obj.dict.get(length1Name)) ||
      sub === type1CName ||
      sub === cidType0CName ||
      sub === openTypeName;
    const isIccProfile = !sub && Boolean(obj.dict.get(nName));

    if (!isImageStream && !isFontStream && !isIccProfile && !isFormXObject) continue;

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
      let matchedRef: PDFRef | null = null;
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
        for (const [k, v] of obj.entries()) {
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
      if (i > 0 && i % 350 === 0) await yieldWorker();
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
      if (i > 0 && i % 400 === 0) await yieldWorker();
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

/**
 * Stream a modified PDFDocument cleanly into 4 MB disk-backed Blob chunks (Zero-Heap save for 85-260+ MB PDFs)
 */
async function streamPdfDocToBlob(
  srcDoc: PDFDocument,
  pageIndices: number[],
  options: { stripMetadata?: boolean; stripAnnotations?: boolean },
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  const encoder = new TextEncoder();
  let blobParts: BlobPart[] = [];
  let byteCursor = 0;
  const CHUNK_CAP = 4 * 1024 * 1024;
  const stageBuf = new Uint8Array(CHUNK_CAP);
  let stagePos = 0;

  const flushStage = () => {
    if (stagePos > 0) {
      blobParts.push(new Blob([stageBuf.slice(0, stagePos)]));
      stagePos = 0;
    }
  };

  const writeBytes = (bytes: Uint8Array) => {
    const len = bytes.byteLength;
    if (len === 0) return;
    byteCursor += len;
    if (len >= 256 * 1024) {
      flushStage();
      blobParts.push(new Blob([bytes as unknown as BlobPart]));
      return;
    }
    if (stagePos + len > CHUNK_CAP) flushStage();
    stageBuf.set(bytes, stagePos);
    stagePos += len;
  };

  const writeAscii = (text: string) => writeBytes(encoder.encode(text));
  writeBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const context = srcDoc.context;
  const objToRef = new Map<unknown, PDFRef>();
  for (const [r, o] of context.enumerateIndirectObjects()) {
    objToRef.set(o, r);
  }

  const masterPagesRef = PDFRef.of(2, 0);
  const typeName = PDFName.of('Type');
  const catalogName = PDFName.of('Catalog');
  const pagesName = PDFName.of('Pages');
  const pageName = PDFName.of('Page');
  const parentName = PDFName.of('Parent');
  const structParentsName = PDFName.of('StructParents');
  const structTreeRootName = PDFName.of('StructTreeRoot');
  const thumbName = PDFName.of('Thumb');
  const pieceInfoName = PDFName.of('PieceInfo');
  const metadataName = PDFName.of('Metadata');
  const annotsName = PDFName.of('Annots');
  const destsName = PDFName.of('Dests');
  const lengthName = PDFName.of('Length');
  const inheritableKeys = [
    PDFName.of('Resources'),
    PDFName.of('MediaBox'),
    PDFName.of('CropBox'),
    PDFName.of('Rotate'),
  ];

  const selectedPageRefs: PDFRef[] = [];
  const selectedPageRefSet = new Set<string>();
  for (const pIdx of pageIndices) {
    const pg = srcDoc.getPage(pIdx);
    const leaf = pg.node;
    for (const attrKey of inheritableKeys) {
      if (!leaf.get(attrKey)) {
        const inherited = leaf.getInheritableAttribute(attrKey);
        if (inherited) leaf.set(attrKey, inherited);
      }
    }
    leaf.delete(structParentsName);
    leaf.delete(thumbName);
    leaf.delete(pieceInfoName);
    if (options.stripMetadata) leaf.delete(metadataName);
    if (options.stripAnnotations) leaf.delete(annotsName);

    const pRef = objToRef.get(leaf);
    if (pRef) {
      selectedPageRefs.push(pRef);
      selectedPageRefSet.add(pRef.toString());
    }
  }

  const offsets: number[] = [0, 0, 0];
  const allPageObjNums: number[] = [];
  const localRefMap = new Map<string, number>();
  const bfsOrder: Array<{ srcRef: PDFRef; newObjNum: number }> = [];
  const queue: PDFRef[] = [];
  let nextObjNum = 3;

  for (const pRef of selectedPageRefs) {
    const key = pRef.toString();
    if (!localRefMap.has(key)) {
      const assigned = nextObjNum++;
      localRefMap.set(key, assigned);
      allPageObjNums.push(assigned);
      bfsOrder.push({ srcRef: pRef, newObjNum: assigned });
      queue.push(pRef);
    } else {
      allPageObjNums.push(localRefMap.get(key)!);
    }
  }

  const canIncludeRef = (ref: PDFRef): boolean => {
    const key = ref.toString();
    if (localRefMap.has(key)) return false;
    const target = context.lookup(ref);
    if (!target) return false;
    if (target instanceof PDFDict) {
      const t = target.get(typeName);
      if (t === catalogName || t === pagesName) return false;
      if (t === pageName && !selectedPageRefSet.has(key)) return false;
    }
    return true;
  };

  const enqueueChildRefs = (node: unknown, isPageDict: boolean): void => {
    if (!node) return;
    if (node instanceof PDFRef) {
      if (canIncludeRef(node)) {
        const assigned = nextObjNum++;
        localRefMap.set(node.toString(), assigned);
        bfsOrder.push({ srcRef: node, newObjNum: assigned });
        queue.push(node);
      }
    } else if (node instanceof PDFDict) {
      for (const [k, v] of node.entries()) {
        if (isPageDict && k === parentName) continue;
        if (k === structTreeRootName || k === pieceInfoName || k === thumbName || k === destsName) continue;
        if (options.stripMetadata && k === metadataName) continue;
        if (options.stripAnnotations && k === annotsName) continue;
        enqueueChildRefs(v, false);
      }
    } else if (node instanceof PDFArray) {
      const len = node.size();
      for (let i = 0; i < len; i++) enqueueChildRefs(node.get(i), false);
    } else if (node instanceof PDFStream) {
      enqueueChildRefs(node.dict, false);
    }
  };

  let qHead = 0;
  while (qHead < queue.length) {
    const curRef = queue[qHead++];
    const curObj = context.lookup(curRef);
    if (curObj) enqueueChildRefs(curObj, selectedPageRefSet.has(curRef.toString()));
    if (qHead % 500 === 0) await yieldWorker();
  }

  const remapRefs = (node: unknown, isPageDict: boolean): void => {
    if (node instanceof PDFDict) {
      if (isPageDict) node.set(parentName, masterPagesRef);
      for (const [k, v] of node.entries()) {
        if (isPageDict && k === parentName) continue;
        if (
          k === pieceInfoName ||
          k === thumbName ||
          k === structTreeRootName ||
          (options.stripMetadata && k === metadataName) ||
          (options.stripAnnotations && k === annotsName)
        ) {
          node.delete(k);
          continue;
        }
        if (v instanceof PDFRef) {
          const mapped = localRefMap.get(v.toString());
          node.set(k, mapped !== undefined ? PDFRef.of(mapped, 0) : PDFNull);
        } else {
          remapRefs(v, false);
        }
      }
    } else if (node instanceof PDFArray) {
      const len = node.size();
      for (let i = 0; i < len; i++) {
        const item = node.get(i);
        if (item instanceof PDFRef) {
          const mapped = localRefMap.get(item.toString());
          node.set(i, mapped !== undefined ? PDFRef.of(mapped, 0) : PDFNull);
        } else {
          remapRefs(item, false);
        }
      }
    } else if (node instanceof PDFStream) {
      remapRefs(node.dict, false);
    }
  };

  for (let i = 0; i < bfsOrder.length; i++) {
    const { srcRef, newObjNum } = bfsOrder[i];
    const obj = context.lookup(srcRef);
    if (!obj) continue;

    remapRefs(obj, selectedPageRefSet.has(srcRef.toString()));

    offsets[newObjNum] = byteCursor;
    writeAscii(`${newObjNum} 0 obj\n`);

    if (obj instanceof PDFRawStream && obj.contents.byteLength >= 128 * 1024) {
      obj.dict.set(lengthName, PDFNumber.of(obj.contents.byteLength));
      const dictBytes = new Uint8Array(obj.dict.sizeInBytes());
      obj.dict.copyBytesInto(dictBytes, 0);
      writeBytes(dictBytes);
      writeAscii('\nstream\n');
      writeBytes(obj.contents);
      writeAscii('\nendstream\nendobj\n');
    } else {
      const sz = obj.sizeInBytes();
      const serialized = new Uint8Array(sz);
      obj.copyBytesInto(serialized, 0);
      writeBytes(serialized);
      writeAscii('\nendobj\n');
    }

    if (i > 0 && i % 350 === 0) {
      onProgress?.(
        82 + Math.round((i / bfsOrder.length) * 14),
        `Streaming optimized PDF (${Math.round((i / bfsOrder.length) * 100)}%)...`
      );
      await yieldWorker();
    }
  }

  offsets[1] = byteCursor;
  writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = byteCursor;
  writeAscii(`2 0 obj\n<< /Type /Pages /Kids [${allPageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${allPageObjNums.length} >>\nendobj\n`);

  const xrefStart = byteCursor;
  writeAscii(`xref\n0 ${nextObjNum}\n0000000000 65535 f \n`);
  for (let start = 1; start < nextObjNum; start += 2000) {
    const end = Math.min(nextObjNum, start + 2000);
    let lines = '';
    for (let n = start; n < end; n++) {
      lines += `${String(offsets[n] || 0).padStart(10, '0')} 00000 n \n`;
    }
    writeAscii(lines);
  }
  writeAscii(`trailer\n<< /Size ${nextObjNum} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  flushStage();

  return new Blob(blobParts, { type: 'application/pdf' });
}

/**
 * Optimize or downscale a paired grayscale /SMask stream to match its parent image's new (targetW, targetH).
 * Also detects 100%-opaque dummy /SMask streams (super common in Canva/Figma/Chrome/PowerPoint PDFs)
 * and strips them completely — saving 30-50% of PDF size with ZERO visual change!
 */
async function downscalePairedSMaskInWorker(
  pdfDoc: PDFDocument,
  smaskRef: PDFRef,
  targetW: number,
  targetH: number,
  allowDeleteIfOpaque: boolean
): Promise<'stripped-opaque' | 'scaled' | 'unchanged' | 'failed'> {
  const smObj = pdfDoc.context.lookup(smaskRef);
  if (!(smObj instanceof PDFRawStream)) return 'failed';

  const subtypeName = PDFName.of('Subtype');
  const imageName = PDFName.of('Image');
  const widthName = PDFName.of('Width');
  const heightName = PDFName.of('Height');
  const filterName = PDFName.of('Filter');
  const flateName = PDFName.of('FlateDecode');
  const dctName = PDFName.of('DCTDecode');
  const bpcName = PDFName.of('BitsPerComponent');
  const decodeParmsName = PDFName.of('DecodeParms');
  const predictorName = PDFName.of('Predictor');
  const grayName = PDFName.of('DeviceGray');
  const csName = PDFName.of('ColorSpace');

  if (smObj.dict.get(subtypeName) !== imageName) return 'failed';
  const wObj = pdfDoc.context.lookup(smObj.dict.get(widthName));
  const hObj = pdfDoc.context.lookup(smObj.dict.get(heightName));
  if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) return 'failed';
  const smW = wObj.asNumber();
  const smH = hObj.asNumber();
  const sameDims = smW === targetW && smH === targetH;
  if (sameDims && smObj.contents.byteLength < 8 * 1024) return 'unchanged';
  if (smW < 8 || smH < 8 || smW * smH > 24_000_000) return sameDims ? 'unchanged' : 'failed';

  const rawFilter = pdfDoc.context.lookup(smObj.dict.get(filterName));
  let singleFilter: unknown = rawFilter;
  if (rawFilter instanceof PDFArray) {
    if (rawFilter.size() === 1) singleFilter = pdfDoc.context.lookup(rawFilter.get(0));
    else if (rawFilter.size() === 0) singleFilter = undefined;
    else return sameDims ? 'unchanged' : 'failed';
  }

  let srcCanvas: OffscreenCanvas | null = null;
  let scaledCanvas: OffscreenCanvas | null = null;
  let bmp: ImageBitmap | null = null;

  try {
    let rawGray: Uint8Array | null = null;

    if (singleFilter === dctName) {
      const copy = new Uint8Array(smObj.contents.byteLength);
      copy.set(smObj.contents);
      bmp = await createImageBitmap(new Blob([copy], { type: 'image/jpeg' }));
      scaledCanvas = renderDownscaledOffscreen(bmp, bmp.width, bmp.height, targetW, targetH, '#000000');
      const outCtx = scaledCanvas.getContext('2d', { willReadFrequently: true });
      if (!outCtx) return sameDims ? 'unchanged' : 'failed';
      const outRgba = outCtx.getImageData(0, 0, targetW, targetH).data;
      rawGray = new Uint8Array(targetW * targetH);
      for (let p = 0, s = 0; p < rawGray.length; p++, s += 4) rawGray[p] = outRgba[s];
    } else if (singleFilter === flateName || singleFilter === undefined) {
      const bpcObj = pdfDoc.context.lookup(smObj.dict.get(bpcName));
      const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
      if (bpc !== 8 && bpc !== 4 && bpc !== 2 && bpc !== 1) return sameDims ? 'unchanged' : 'failed';

      let predictor = 1;
      const rawParms = pdfDoc.context.lookup(smObj.dict.get(decodeParmsName));
      const parmsDict =
        rawParms instanceof PDFDict
          ? rawParms
          : rawParms instanceof PDFArray && rawParms.size() === 1
          ? pdfDoc.context.lookup(rawParms.get(0))
          : null;
      if (parmsDict instanceof PDFDict) {
        const pObj = pdfDoc.context.lookup(parmsDict.get(predictorName));
        if (pObj instanceof PDFNumber) predictor = pObj.asNumber();
      }
      if (predictor !== 1 && predictor !== 2 && !(predictor >= 10 && predictor <= 15)) {
        return sameDims ? 'unchanged' : 'failed';
      }

      const inflated = singleFilter === flateName ? decodePDFRawStream(smObj).decode() : smObj.contents;
      const unpred = unpredictFlatePixels(inflated, smW, smH, 1, predictor, bpc);
      if (!unpred) return sameDims ? 'unchanged' : 'failed';
      const gray = unpackSubByteSamples(unpred, smW, smH, 1, bpc, false);
      if (!gray) return sameDims ? 'unchanged' : 'failed';

      // Fast check: is this /SMask 100% opaque (every single pixel >= 252)?
      let allOpaque = true;
      for (let p = 0; p < gray.length; p++) {
        if (gray[p] < 252) {
          allOpaque = false;
          break;
        }
      }
      if (allOpaque) {
        if (allowDeleteIfOpaque) {
          try {
            pdfDoc.context.delete(smaskRef);
          } catch {
            // ignore
          }
        }
        return 'stripped-opaque';
      }

      if (sameDims) {
        rawGray = gray;
      } else {
        srcCanvas = new OffscreenCanvas(smW, smH);
        const sCtx = srcCanvas.getContext('2d');
        if (!sCtx) return 'failed';
        const imgData = sCtx.createImageData(smW, smH);
        const dst = imgData.data;
        const totalPx = smW * smH;
        for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
          const v = gray[p];
          dst[d] = v;
          dst[d + 1] = v;
          dst[d + 2] = v;
          dst[d + 3] = 255;
        }
        sCtx.putImageData(imgData, 0, 0);
        scaledCanvas = renderDownscaledOffscreen(srcCanvas, smW, smH, targetW, targetH, '#000000');
        const outCtx = scaledCanvas.getContext('2d', { willReadFrequently: true });
        if (!outCtx) return 'failed';
        const outRgba = outCtx.getImageData(0, 0, targetW, targetH).data;
        rawGray = new Uint8Array(targetW * targetH);
        for (let p = 0, s = 0; p < rawGray.length; p++, s += 4) rawGray[p] = outRgba[s];
      }
    } else {
      return sameDims ? 'unchanged' : 'failed';
    }

    if (!rawGray) return sameDims ? 'unchanged' : 'failed';

    // Check opaqueness on DCT masks too
    let allOpaque = true;
    for (let p = 0; p < rawGray.length; p++) {
      if (rawGray[p] < 252) {
        allOpaque = false;
        break;
      }
    }
    if (allOpaque) {
      if (allowDeleteIfOpaque) {
        try {
          pdfDoc.context.delete(smaskRef);
        } catch {
          // ignore
        }
      }
      return 'stripped-opaque';
    }

    // Apply PNG Sub-filter (Predictor 11) before deflate — shrinks smooth alpha masks 2-3x smaller!
    const pngRows = new Uint8Array(targetH * (targetW + 1));
    for (let y = 0; y < targetH; y++) {
      const dstRow = y * (targetW + 1);
      const srcRow = y * targetW;
      pngRows[dstRow] = 1; // PNG Sub filter
      let prev = 0;
      for (let x = 0; x < targetW; x++) {
        const cur = rawGray[srcRow + x];
        pngRows[dstRow + 1 + x] = (cur - prev) & 255;
        prev = cur;
      }
    }

    const deflatedPng = await deflateBytesNative(pngRows);
    const deflatedRaw = !deflatedPng ? await deflateBytesNative(rawGray) : null;

    let finalBytes: Uint8Array;
    let usePngPred = false;
    let useFlate = false;
    if (deflatedPng && (!deflatedRaw || deflatedPng.byteLength <= deflatedRaw.byteLength)) {
      finalBytes = deflatedPng;
      usePngPred = true;
      useFlate = true;
    } else if (deflatedRaw) {
      finalBytes = deflatedRaw;
      useFlate = true;
    } else {
      finalBytes = rawGray;
    }

    // If dimensions didn't change and recompression didn't save meaningfully, keep original SMask untouched
    if (sameDims && finalBytes.byteLength >= smObj.contents.byteLength * 0.92) {
      return 'unchanged';
    }

    const newDict = smObj.dict.clone(pdfDoc.context);
    newDict.set(PDFName.of('Type'), PDFName.of('XObject'));
    newDict.set(subtypeName, imageName);
    newDict.set(widthName, PDFNumber.of(targetW));
    newDict.set(heightName, PDFNumber.of(targetH));
    newDict.set(csName, grayName);
    newDict.set(bpcName, PDFNumber.of(8));

    if (usePngPred) {
      newDict.set(filterName, flateName);
      const dp = pdfDoc.context.obj({
        Predictor: 11,
        Colors: 1,
        BitsPerComponent: 8,
        Columns: targetW,
      });
      newDict.set(decodeParmsName, dp);
    } else if (useFlate) {
      newDict.set(filterName, flateName);
      newDict.delete(decodeParmsName);
    } else {
      newDict.delete(filterName);
      newDict.delete(decodeParmsName);
    }
    newDict.set(PDFName.of('Length'), PDFNumber.of(finalBytes.byteLength));
    newDict.delete(predictorName);

    pdfDoc.context.assign(smaskRef, PDFRawStream.of(newDict, finalBytes));
    return 'scaled';
  } catch {
    return sameDims ? 'unchanged' : 'failed';
  } finally {
    if (bmp) {
      try {
        bmp.close();
      } catch {
        // ignore
      }
    }
    releaseOffscreen(srcCanvas);
    releaseOffscreen(scaledCanvas);
  }
}

self.onmessage = async (event: MessageEvent<CompressWorkerJob>) => {
  const job = event.data;
  const { id } = job;

  try {
    // 0. Dedicated Off-Main-Thread Streaming Page Encoder (MozJPEG WASM for Normal Compressor; Native SIMD Hardware JPEG for Compress by Part)
    if (job.kind === 'encode-page-jpeg') {
      const rgba = new Uint8ClampedArray(job.rgbaBuffer);
      const needsPixelFilter =
        Boolean(job.grayscale) ||
        Boolean(job.enhanceTextContrast) ||
        (!job.hardwareFastJpeg && job.cleanPaperBackground !== false);
      if (needsPixelFilter) {
        cleanDocumentPaperRgba(rgba, {
          grayscale: job.grayscale,
          enhanceTextContrast: job.enhanceTextContrast,
          cleanPaperBackground: job.cleanPaperBackground !== false,
        });
      }
      if (
        !job.hardwareFastJpeg &&
        job.sharpenStrength &&
        job.sharpenStrength > 0 &&
        !job.enhanceTextContrast
      ) {
        applySubtleDownscaleSharpenRgba(rgba, job.width, job.height, job.sharpenStrength);
      }

      // 10× Faster Native Hardware SIMD JPEG (2-slot pipelined OffscreenCanvas -> zero realloc GC!)
      if (job.hardwareFastJpeg && !workerHwJpegDisabled && typeof OffscreenCanvas !== 'undefined') {
        const acquired = acquireWorkerFastCanvasSlot(job.width, job.height, false);
        try {
          const reusable = acquired?.slot;
          if (reusable) {
            try {
              const imgData = new ImageData(rgba as ImageDataArray, job.width, job.height);
              reusable.ctx.putImageData(imgData, 0, 0);
            } catch {
              const idata = reusable.ctx.createImageData(job.width, job.height);
              idata.data.set(rgba);
              reusable.ctx.putImageData(idata, 0, 0);
            }
            const jpegBuffer = await safeOffscreenConvertToJpegBuffer(reusable.canvas, job.quality);
            if (jpegBuffer) {
              self.postMessage(
                {
                  id,
                  type: 'success',
                  data: {
                    jpegBuffer,
                    isGrayscale: false,
                  } satisfies EncodePageJpegWorkerResult,
                } satisfies CompressWorkerResponse,
                { transfer: [jpegBuffer] }
              );
              return;
            }
          }
        } catch {
          // Fall through cleanly to MozJPEG WASM
        } finally {
          releaseWorkerFastCanvasSlot(acquired);
        }
      }

      const wasmRes = await encodeRgbaWithMozJpegWasm(rgba, job.width, job.height, {
        quality: job.quality,
        grayscale: job.grayscale,
        crispChroma: job.crispChroma,
        fastMode: job.fastMode,
        ultraFast: job.ultraFast,
      });

      if (wasmRes && wasmRes.bytes.byteLength >= 64) {
        const jpegBuffer = toTransferableBuffer(wasmRes.bytes);
        self.postMessage(
          {
            id,
            type: 'success',
            data: {
              jpegBuffer,
              isGrayscale: wasmRes.isGrayscale,
            } satisfies EncodePageJpegWorkerResult,
          } satisfies CompressWorkerResponse,
          { transfer: [jpegBuffer] }
        );
        return;
      }

      // Safe OffscreenCanvas fallback if WASM fails
      if (typeof OffscreenCanvas !== 'undefined') {
        const c = new OffscreenCanvas(job.width, job.height);
        try {
          const ctx = c.getContext('2d');
          if (!ctx) throw new Error('OffscreenCanvas context unavailable');
          const idata = ctx.createImageData(job.width, job.height);
          idata.data.set(rgba);
          ctx.putImageData(idata, 0, 0);
          const blob = await c.convertToBlob({
            type: 'image/jpeg',
            quality: Math.max(0.18, Math.min(0.95, job.quality)),
          });
          const jpegBuffer = await blob.arrayBuffer();
          self.postMessage(
            {
              id,
              type: 'success',
              data: {
                jpegBuffer,
                isGrayscale: false,
              } satisfies EncodePageJpegWorkerResult,
            } satisfies CompressWorkerResponse,
            { transfer: [jpegBuffer] }
          );
          return;
        } finally {
          releaseOffscreen(c);
        }
      }

      throw new Error('JPEG encoding unavailable in worker.');
    }

    // 0b. Full Off-Main-Thread Disk Image Transcoder (DCT / CMYK / JPX / Flate+DCT / Flate / Raw -> Resize -> MozJPEG WASM)
    if (job.kind === 'transcode-disk-image') {
      if (typeof OffscreenCanvas === 'undefined') {
        throw new Error('OffscreenCanvas unavailable in worker');
      }

      const inflateRawWorker = async (input: Uint8Array): Promise<Uint8Array> => {
        if (typeof DecompressionStream !== 'function') {
          throw new Error('DecompressionStream unavailable in worker');
        }
        const inflateFormat = async (fmt: 'deflate' | 'deflate-raw'): Promise<Uint8Array> => {
          const ds = new DecompressionStream(fmt);
          const wr = ds.writable.getWriter();
          const copy = new Uint8Array(input.byteLength);
          copy.set(input);
          // Attach error handlers so corrupt streams never leave unhandled rejections or hang ds.readable!
          void wr.write(copy).catch(() => {});
          void wr.close().catch(() => {});
          const ab = await withWorkerOpTimeout(
            new Response(ds.readable).arrayBuffer(),
            10_000,
            'DecompressionStream'
          );
          return new Uint8Array(ab);
        };
        try {
          return await inflateFormat('deflate');
        } catch {
          return await inflateFormat('deflate-raw');
        }
      };

      const downscaleRgbaIfNeeded = (
        fullRgba: Uint8ClampedArray,
        w: number,
        h: number
      ): { rgba: Uint8ClampedArray; outW: number; outH: number; didDownscale: boolean } => {
        const longest = Math.max(w, h);
        if (longest <= job.maxEdge) {
          return { rgba: fullRgba, outW: w, outH: h, didDownscale: false };
        }
        const scale = job.maxEdge / longest;
        const dstW = Math.max(16, Math.round(w * scale));
        const dstH = Math.max(16, Math.round(h * scale));
        const srcCanvas = new OffscreenCanvas(w, h);
        try {
          const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
          if (!sCtx) throw new Error('OffscreenCanvas context unavailable');
          const idata = sCtx.createImageData(w, h);
          idata.data.set(fullRgba);
          sCtx.putImageData(idata, 0, 0);
          const down = renderDownscaledOffscreen(srcCanvas, w, h, dstW, dstH, null, Boolean(job.hardwareFastJpeg));
          try {
            const dCtx = down.getContext('2d', { willReadFrequently: true });
            if (!dCtx) throw new Error('OffscreenCanvas context unavailable');
            return { rgba: dCtx.getImageData(0, 0, dstW, dstH).data, outW: dstW, outH: dstH, didDownscale: true };
          } finally {
            releaseOffscreen(down);
          }
        } finally {
          releaseOffscreen(srcCanvas);
        }
      };

      let cachedRawBytes: Uint8Array | null = job.rawBuffer ? new Uint8Array(job.rawBuffer) : null;
      const hasDirectFileSlice =
        Boolean(job.sourceFile) &&
        typeof job.fileStart === 'number' &&
        typeof job.fileLen === 'number' &&
        job.fileLen > 0;
      const getRawBytes = async (): Promise<Uint8Array> => {
        if (cachedRawBytes) return cachedRawBytes;
        if (hasDirectFileSlice) {
          const ab = await withWorkerOpTimeout(
            job.sourceFile!.slice(job.fileStart!, job.fileStart! + job.fileLen!).arrayBuffer(),
            10_000,
            'sourceFile.slice'
          );
          cachedRawBytes = new Uint8Array(ab);
          return cachedRawBytes;
        }
        throw new Error('Missing image stream buffer in worker');
      };

      let rgba: Uint8ClampedArray | null = null;
      let outW = 0;
      let outH = 0;
      let didDownscale = false;

      if (job.streamKind === 'jpx') {
        const rawBytes = await getRawBytes();
        const decoders = await getPdfJsImageDecoders();
        if (!decoders?.JpxImage || rawBytes.byteLength <= 32) {
          throw new Error('JPX decoder unavailable');
        }
        const jpx = new decoders.JpxImage();
        jpx.parse(rawBytes);
        if (jpx.width < 16 || jpx.height < 16 || !jpx.tiles || jpx.tiles.length === 0) {
          throw new Error('Invalid JPX image');
        }
        const jw = jpx.width;
        const jh = jpx.height;
        const comps = jpx.componentsCount || 3;
        const fullRgba = new Uint8ClampedArray(jw * jh * 4);
        fullRgba.fill(255);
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
                const v = tItems[si];
                fullRgba[di] = v;
                fullRgba[di + 1] = v;
                fullRgba[di + 2] = v;
              } else if (comps === 3) {
                fullRgba[di] = tItems[si];
                fullRgba[di + 1] = tItems[si + 1];
                fullRgba[di + 2] = tItems[si + 2];
              } else if (comps === 4) {
                if (job.colorType === 'cmyk') {
                  const cv = (job.invertedDecode ? 255 - tItems[si] : tItems[si]) / 255;
                  const mv = (job.invertedDecode ? 255 - tItems[si + 1] : tItems[si + 1]) / 255;
                  const yv = (job.invertedDecode ? 255 - tItems[si + 2] : tItems[si + 2]) / 255;
                  const kv = (job.invertedDecode ? 255 - tItems[si + 3] : tItems[si + 3]) / 255;
                  const invK = 1 - kv;
                  fullRgba[di] = Math.round(255 * (1 - cv) * invK);
                  fullRgba[di + 1] = Math.round(255 * (1 - mv) * invK);
                  fullRgba[di + 2] = Math.round(255 * (1 - yv) * invK);
                } else {
                  fullRgba[di] = tItems[si];
                  fullRgba[di + 1] = tItems[si + 1];
                  fullRgba[di + 2] = tItems[si + 2];
                }
              }
            }
          }
        }
        const scaled = downscaleRgbaIfNeeded(fullRgba, jw, jh);
        rgba = scaled.rgba;
        outW = scaled.outW;
        outH = scaled.outH;
        didDownscale = scaled.didDownscale;
      } else if (
        job.streamKind === 'dct' ||
        job.streamKind === 'flate-dct' ||
        job.streamKind === 'a85-dct' ||
        job.streamKind === 'ahex-dct'
      ) {
        // ZERO-COPY DIRECT FILE SLICE PATH for standard DCT JPEGs (0 main-thread memcpy, 0 JS ArrayBuffer allocation!):
        // Browser's native C++ libjpeg-turbo decodes directly from the OS file descriptor with fast IDCT scaling!
        let directDctBlob: Blob | null =
          job.streamKind === 'dct' && job.colorType !== 'cmyk' && hasDirectFileSlice
            ? job.sourceFile!.slice(job.fileStart!, job.fileStart! + job.fileLen!, 'image/jpeg')
            : null;
        let dctBytes: Uint8Array | null = null;
        const getDctBytes = async (): Promise<Uint8Array> => {
          if (dctBytes) return dctBytes;
          const rawBytes = await getRawBytes();
          if (job.streamKind === 'flate-dct') {
            dctBytes = await inflateRawWorker(rawBytes);
          } else if (job.streamKind === 'a85-dct') {
            const decodedA85 = decodeAscii85(rawBytes);
            if (!decodedA85 || decodedA85.byteLength < 64) throw new Error('Invalid ASCII85 JPEG');
            dctBytes = decodedA85;
          } else if (job.streamKind === 'ahex-dct') {
            const decodedHex = decodeAsciiHex(rawBytes);
            if (!decodedHex || decodedHex.byteLength < 64) throw new Error('Invalid ASCIIHex JPEG');
            dctBytes = decodedHex;
          } else {
            dctBytes = rawBytes;
          }
          return dctBytes;
        };

        // CMYK JPEGs (CorelDRAW/InDesign/Acrobat/Photoshop) decode accurately through PDF.js JpegImage with /Decode inversion!
        let decodedViaPdfJs = false;
        if (job.colorType === 'cmyk') {
          try {
            const decoders = await getPdfJsImageDecoders();
            if (decoders?.JpegImage) {
              const cmykBytes = await getDctBytes();
              const decodeTransform = job.invertedDecode
                ? new Int32Array([-256, 255, -256, 255, -256, 255, -256, 255])
                : null;
              const jpeg = new decoders.JpegImage({ decodeTransform });
              jpeg.parse(cmykBytes);
              if (jpeg.width >= 16 && jpeg.height >= 16) {
                const rawDecoded = jpeg.getData({
                  width: jpeg.width,
                  height: jpeg.height,
                  forceRGBA: true,
                  isSourcePDF: true,
                });
                if (rawDecoded && rawDecoded.length >= jpeg.width * jpeg.height * 4) {
                  const fullRgba = new Uint8ClampedArray(
                    rawDecoded.buffer,
                    rawDecoded.byteOffset,
                    jpeg.width * jpeg.height * 4
                  );
                  const scaled = downscaleRgbaIfNeeded(fullRgba, jpeg.width, jpeg.height);
                  rgba = scaled.rgba;
                  outW = scaled.outW;
                  outH = scaled.outH;
                  didDownscale = scaled.didDownscale;
                  decodedViaPdfJs = true;
                }
              }
            }
          } catch {
            decodedViaPdfJs = false;
          }
        }

        if (!decodedViaPdfJs) {
          let bmp: ImageBitmap | null = null;
          let usedHardwareResize = false;
          if (typeof createImageBitmap === 'function') {
            const blob = directDctBlob || new Blob([(await getDctBytes()) as BlobPart], { type: 'image/jpeg' });
            directDctBlob = null;
            const hintLongest = Math.max(job.srcWidth || 0, job.srcHeight || 0);
            const wantHintResize =
              job.srcWidth >= 16 && job.srcHeight >= 16 && hintLongest > job.maxEdge;
            const hintScale = wantHintResize ? job.maxEdge / hintLongest : 1;
            const hintDstW = wantHintResize ? Math.max(16, Math.round(job.srcWidth * hintScale)) : 0;
            const hintDstH = wantHintResize ? Math.max(16, Math.round(job.srcHeight * hintScale)) : 0;

            if (wantHintResize) {
              try {
                bmp = await withWorkerOpTimeout(
                  createImageBitmap(blob, {
                    imageOrientation: 'none',
                    resizeWidth: hintDstW,
                    resizeHeight: hintDstH,
                    // Fast hardware IDCT 1/2–1/8 JPEG decode on giant >= 500 MB PDFs (30–40% faster decode!)
                    resizeQuality: job.fastGiantDecode ? 'low' : job.hardwareFastJpeg ? 'medium' : 'high',
                  }),
                  10_000,
                  'createImageBitmap(resize)'
                );
                usedHardwareResize = true;
              } catch {
                bmp = null;
              }
            }
            if (!bmp) {
              try {
                bmp = await withWorkerOpTimeout(
                  createImageBitmap(blob, { imageOrientation: 'none' }),
                  10_000,
                  'createImageBitmap'
                );
              } catch {
                try {
                  bmp = await withWorkerOpTimeout(createImageBitmap(blob), 10_000, 'createImageBitmap(basic)');
                } catch {
                  bmp = null;
                }
              }
            }
          }

          if (bmp) {
            try {
              const bw = bmp.width;
              const bh = bmp.height;
              if (bw < 16 || bh < 16) throw new Error('Image dimensions too small');
              const longest = Math.max(bw, bh);
              const scale = longest > job.maxEdge ? job.maxEdge / longest : 1;
              outW = Math.max(16, Math.round(bw * scale));
              outH = Math.max(16, Math.round(bh * scale));
              didDownscale = usedHardwareResize || scale < 0.98;

              // ULTRA-FAST ZERO-READBACK NATIVE SIMD PATH (Compress by Part ONLY — 10× faster than WASM, CPU-backed so 0 Android GPU OOM!):
              // Now ALSO accelerates Grayscale & Enhance Text Contrast via native Skia ctx.filter (0 getImageData, 0 JS pixel loops)!
              const needsGrayFilter = Boolean(job.grayscale) && job.colorType !== 'gray';
              const needsContrastFilter = Boolean(job.enhanceTextContrast);
              const needsHwCssFilter = needsGrayFilter || needsContrastFilter;
              const canUseZeroReadbackHardware =
                Boolean(job.hardwareFastJpeg) &&
                !workerHwJpegDisabled &&
                !(job.colorType === 'gray' && Boolean(job.invertedDecode));
              if (canUseZeroReadbackHardware) {
                let tempDownCanvas: OffscreenCanvas | null = null;
                const acquired = acquireWorkerFastCanvasSlot(outW, outH, Boolean(job.allowGpuCanvas));
                try {
                  if (!acquired) throw new Error('OffscreenCanvas context unavailable');
                  const reusable = acquired.slot;
                  const filterAllowed = !needsHwCssFilter || supportsOffscreenCtxFilter(reusable.ctx);
                  if (filterAllowed) {
                    const cssFilter = needsHwCssFilter
                      ? buildHardwareCanvasFilter(needsGrayFilter, needsContrastFilter)
                      : 'none';
                    let targetCanvas: OffscreenCanvas | null = null;
                    const needsSteppedMip =
                      !job.fastGiantDecode &&
                      scale < 0.98 &&
                      (bw * 0.42 > outW || bh * 0.42 > outH);
                    if (needsSteppedMip) {
                      tempDownCanvas = renderDownscaledOffscreen(bmp, bw, bh, outW, outH, null, true, cssFilter);
                      targetCanvas = tempDownCanvas;
                    } else {
                      reusable.ctx.imageSmoothingEnabled = true;
                      reusable.ctx.imageSmoothingQuality = job.fastGiantDecode ? 'low' : 'medium';
                      try {
                        if (cssFilter !== 'none') reusable.ctx.filter = cssFilter;
                        reusable.ctx.drawImage(bmp, 0, 0, outW, outH);
                      } finally {
                        if (cssFilter !== 'none') reusable.ctx.filter = 'none';
                      }
                      targetCanvas = reusable.canvas;
                    }
                    const jpegBuffer = await safeOffscreenConvertToJpegBuffer(targetCanvas, job.quality);
                    if (jpegBuffer) {
                      self.postMessage(
                        {
                          id,
                          type: 'success',
                          data: {
                            jpegBuffer,
                            width: outW,
                            height: outH,
                            isGrayscale: false,
                          } satisfies TranscodeDiskImageWorkerResult,
                        } satisfies CompressWorkerResponse,
                        { transfer: [jpegBuffer] }
                      );
                      return;
                    } else if (reusable.isGpu) {
                      workerGpuCanvasDisabled = true;
                    }
                  }
                } catch {
                  if (acquired?.slot.isGpu) workerGpuCanvasDisabled = true;
                  // Fall through cleanly to RGBA/MozJPEG path below
                } finally {
                  if (tempDownCanvas) releaseOffscreen(tempDownCanvas);
                  releaseWorkerFastCanvasSlot(acquired);
                }
              }

              if (scale < 0.98) {
                const down = renderDownscaledOffscreen(bmp, bw, bh, outW, outH, null);
                try {
                  const ctx = down.getContext('2d', { willReadFrequently: true });
                  if (!ctx) throw new Error('OffscreenCanvas context unavailable');
                  rgba = ctx.getImageData(0, 0, outW, outH).data;
                } finally {
                  releaseOffscreen(down);
                }
              } else {
                const canvas = new OffscreenCanvas(outW, outH);
                try {
                  const ctx = canvas.getContext('2d', { willReadFrequently: true });
                  if (!ctx) throw new Error('OffscreenCanvas context unavailable');
                  ctx.drawImage(bmp, 0, 0, outW, outH);
                  rgba = ctx.getImageData(0, 0, outW, outH).data;
                } finally {
                  releaseOffscreen(canvas);
                }
              }
            } finally {
              try {
                bmp.close();
              } catch {
                // ignore
              }
            }
          } else {
            // Fallback to PDF.js JpegImage when browser rejects unusual PDF JPEG markers
            const decoders = await getPdfJsImageDecoders();
            if (!decoders?.JpegImage) throw new Error('JPEG decode failed');
            const jpeg = new decoders.JpegImage();
            jpeg.parse(await getDctBytes());
            if (jpeg.width < 16 || jpeg.height < 16) throw new Error('Invalid JPEG dimensions');
            const rawDecoded = jpeg.getData({
              width: jpeg.width,
              height: jpeg.height,
              forceRGBA: true,
              isSourcePDF: true,
            });
            const fullRgba = new Uint8ClampedArray(
              rawDecoded.buffer,
              rawDecoded.byteOffset,
              jpeg.width * jpeg.height * 4
            );
            const scaled = downscaleRgbaIfNeeded(fullRgba, jpeg.width, jpeg.height);
            rgba = scaled.rgba;
            outW = scaled.outW;
            outH = scaled.outH;
            didDownscale = scaled.didDownscale;
          }
        }
      } else {
        // FlateDecode or raw uncompressed 8-bit RGB / Grayscale / CMYK stream
        const rawBytes = await getRawBytes();
        let pixels: Uint8Array = job.streamKind === 'flate' ? await inflateRawWorker(rawBytes) : rawBytes;
        const comps = job.colorType === 'cmyk' ? 4 : job.colorType === 'rgb' ? 3 : 1;
        if (job.predictor > 1) {
          const unpred = unpredictFlatePixels(
            pixels,
            job.predictorColumns || job.srcWidth,
            job.srcHeight,
            job.predictorColors || comps,
            job.predictor,
            8
          );
          if (!unpred) throw new Error('Predictor decode failed');
          pixels = unpred;
        }

        const totalPx = job.srcWidth * job.srcHeight;
        if (pixels.byteLength < totalPx * comps) {
          throw new Error('Truncated pixel stream');
        }

        const fullRgba = new Uint8ClampedArray(totalPx * 4);
        if (comps === 3) {
          for (let p = 0, si = 0, di = 0; p < totalPx; p++, si += 3, di += 4) {
            fullRgba[di] = pixels[si];
            fullRgba[di + 1] = pixels[si + 1];
            fullRgba[di + 2] = pixels[si + 2];
            fullRgba[di + 3] = 255;
          }
        } else if (comps === 4) {
          // Fast integer CMYK -> RGB conversion (zero per-pixel float division or Math.round!)
          if (job.invertedDecode) {
            for (let p = 0, si = 0, di = 0; p < totalPx; p++, si += 4, di += 4) {
              const invK = pixels[si + 3];
              fullRgba[di] = (pixels[si] * invK + 127) / 255;
              fullRgba[di + 1] = (pixels[si + 1] * invK + 127) / 255;
              fullRgba[di + 2] = (pixels[si + 2] * invK + 127) / 255;
              fullRgba[di + 3] = 255;
            }
          } else {
            for (let p = 0, si = 0, di = 0; p < totalPx; p++, si += 4, di += 4) {
              const invK = 255 - pixels[si + 3];
              fullRgba[di] = ((255 - pixels[si]) * invK + 127) / 255;
              fullRgba[di + 1] = ((255 - pixels[si + 1]) * invK + 127) / 255;
              fullRgba[di + 2] = ((255 - pixels[si + 2]) * invK + 127) / 255;
              fullRgba[di + 3] = 255;
            }
          }
        } else {
          if (job.invertedDecode) {
            for (let p = 0, di = 0; p < totalPx; p++, di += 4) {
              const v = 255 - pixels[p];
              fullRgba[di] = v;
              fullRgba[di + 1] = v;
              fullRgba[di + 2] = v;
              fullRgba[di + 3] = 255;
            }
          } else {
            for (let p = 0, di = 0; p < totalPx; p++, di += 4) {
              const v = pixels[p];
              fullRgba[di] = v;
              fullRgba[di + 1] = v;
              fullRgba[di + 2] = v;
              fullRgba[di + 3] = 255;
            }
          }
        }

        // Zero-copy direct hardware resize & encode for Flate/Raw scans on Compress by Part!
        // Uses ImageData(fullRgba) -> createImageBitmap(..., { resizeWidth, resizeHeight }) to eliminate
        // BOTH the extra 24–48 MB pixel copy AND the full-size source OffscreenCanvas allocation!
        const needsFlateGrayFilter = Boolean(job.grayscale) && job.colorType !== 'gray';
        const needsFlateContrastFilter = Boolean(job.enhanceTextContrast);
        const needsFlateCssFilter = needsFlateGrayFilter || needsFlateContrastFilter;
        const canDirectEncodeFlate = Boolean(job.hardwareFastJpeg) && !workerHwJpegDisabled;
        if (canDirectEncodeFlate) {
          const longest = Math.max(job.srcWidth, job.srcHeight);
          const scale = longest > job.maxEdge ? job.maxEdge / longest : 1;
          const dstW = Math.max(16, Math.round(job.srcWidth * scale));
          const dstH = Math.max(16, Math.round(job.srcHeight * scale));
          let srcCanvas: OffscreenCanvas | null = null;
          let tempDown: OffscreenCanvas | null = null;
          let directBmp: ImageBitmap | null = null;
          const acquired = acquireWorkerFastCanvasSlot(dstW, dstH, Boolean(job.allowGpuCanvas));
          try {
            const reusable = acquired?.slot ?? null;
            const filterAllowed =
              !needsFlateCssFilter || (reusable !== null && supportsOffscreenCtxFilter(reusable.ctx));
            if (reusable && filterAllowed) {
              const cssFilter = needsFlateCssFilter
                ? buildHardwareCanvasFilter(needsFlateGrayFilter, needsFlateContrastFilter)
                : 'none';
              let targetCanvas: OffscreenCanvas | null = null;
              let imgData: ImageData | null = null;
              try {
                imgData = new ImageData(fullRgba as ImageDataArray, job.srcWidth, job.srcHeight);
              } catch {
                imgData = null;
              }

              if (scale >= 0.98 && cssFilter === 'none') {
                if (imgData) {
                  reusable.ctx.putImageData(imgData, 0, 0);
                } else {
                  const idata = reusable.ctx.createImageData(dstW, dstH);
                  idata.data.set(fullRgba);
                  reusable.ctx.putImageData(idata, 0, 0);
                }
                targetCanvas = reusable.canvas;
              } else if (imgData && typeof createImageBitmap === 'function') {
                // Direct zero-copy C++/Skia resize directly from ImageData (no 48 MB srcCanvas allocation!)
                try {
                  directBmp = await withWorkerOpTimeout(
                    scale < 0.98
                      ? createImageBitmap(imgData, {
                          resizeWidth: dstW,
                          resizeHeight: dstH,
                          resizeQuality: job.fastGiantDecode ? 'low' : 'medium',
                        })
                      : createImageBitmap(imgData),
                    10_000,
                    'createImageBitmap(flate)'
                  );
                } catch {
                  directBmp = null;
                }
                if (directBmp) {
                  reusable.ctx.imageSmoothingEnabled = true;
                  reusable.ctx.imageSmoothingQuality = job.fastGiantDecode ? 'low' : 'medium';
                  try {
                    if (cssFilter !== 'none') reusable.ctx.filter = cssFilter;
                    reusable.ctx.drawImage(directBmp, 0, 0, dstW, dstH);
                  } finally {
                    if (cssFilter !== 'none') reusable.ctx.filter = 'none';
                  }
                  targetCanvas = reusable.canvas;
                }
              }

              if (!targetCanvas) {
                srcCanvas = new OffscreenCanvas(job.srcWidth, job.srcHeight);
                const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
                if (sCtx) {
                  if (imgData) {
                    sCtx.putImageData(imgData, 0, 0);
                  } else {
                    const idata = sCtx.createImageData(job.srcWidth, job.srcHeight);
                    idata.data.set(fullRgba);
                    sCtx.putImageData(idata, 0, 0);
                  }
                  if (
                    !job.fastGiantDecode &&
                    scale < 0.98 &&
                    (job.srcWidth * 0.42 > dstW || job.srcHeight * 0.42 > dstH)
                  ) {
                    tempDown = renderDownscaledOffscreen(
                      srcCanvas,
                      job.srcWidth,
                      job.srcHeight,
                      dstW,
                      dstH,
                      null,
                      true,
                      cssFilter
                    );
                    targetCanvas = tempDown;
                  } else {
                    reusable.ctx.imageSmoothingEnabled = true;
                    reusable.ctx.imageSmoothingQuality = job.fastGiantDecode ? 'low' : 'medium';
                    try {
                      if (cssFilter !== 'none') reusable.ctx.filter = cssFilter;
                      reusable.ctx.drawImage(srcCanvas, 0, 0, dstW, dstH);
                    } finally {
                      if (cssFilter !== 'none') reusable.ctx.filter = 'none';
                    }
                    targetCanvas = reusable.canvas;
                  }
                }
              }
              if (targetCanvas) {
                const jpegBuffer = await safeOffscreenConvertToJpegBuffer(targetCanvas, job.quality);
                if (jpegBuffer) {
                  self.postMessage(
                    {
                      id,
                      type: 'success',
                      data: {
                        jpegBuffer,
                        width: dstW,
                        height: dstH,
                        isGrayscale: false,
                      } satisfies TranscodeDiskImageWorkerResult,
                    } satisfies CompressWorkerResponse,
                    { transfer: [jpegBuffer] }
                  );
                  return;
                } else if (reusable.isGpu) {
                  workerGpuCanvasDisabled = true;
                }
              }
            }
          } catch {
            if (acquired?.slot.isGpu) workerGpuCanvasDisabled = true;
            // Fall through cleanly to RGBA/MozJPEG path below
          } finally {
            if (directBmp) {
              try {
                directBmp.close();
              } catch {
                // ignore
              }
            }
            if (tempDown) releaseOffscreen(tempDown);
            if (srcCanvas) releaseOffscreen(srcCanvas);
            releaseWorkerFastCanvasSlot(acquired);
          }
        }

        const scaled = downscaleRgbaIfNeeded(fullRgba, job.srcWidth, job.srcHeight);
        rgba = scaled.rgba;
        outW = scaled.outW;
        outH = scaled.outH;
        didDownscale = scaled.didDownscale;
      }

      if (!rgba || outW < 16 || outH < 16) {
        throw new Error('Invalid decoded image');
      }

      const wantGray = Boolean(job.grayscale) || job.colorType === 'gray';
      const invertGrayPost =
        job.colorType === 'gray' &&
        Boolean(job.invertedDecode) &&
        job.streamKind !== 'flate' &&
        job.streamKind !== 'raw';
      const needsRgbaClean =
        invertGrayPost ||
        Boolean(job.enhanceTextContrast) ||
        (wantGray && job.colorType !== 'gray');
      if (needsRgbaClean) {
        cleanDocumentPaperRgba(rgba, {
          invertRgb: invertGrayPost,
          grayscale: wantGray,
          enhanceTextContrast: job.enhanceTextContrast,
          cleanPaperBackground: false,
        });
      }
      if (
        !job.hardwareFastJpeg &&
        didDownscale &&
        job.sharpenBoost !== false &&
        !job.enhanceTextContrast &&
        job.quality >= 0.28
      ) {
        applySubtleDownscaleSharpenRgba(rgba, outW, outH, 0.14);
      }

      if (job.hardwareFastJpeg && !workerHwJpegDisabled) {
        const acquired = acquireWorkerFastCanvasSlot(outW, outH, false);
        try {
          const reusable = acquired?.slot;
          if (reusable) {
            try {
              const imgData = new ImageData(rgba as ImageDataArray, outW, outH);
              reusable.ctx.putImageData(imgData, 0, 0);
            } catch {
              const idata = reusable.ctx.createImageData(outW, outH);
              idata.data.set(rgba);
              reusable.ctx.putImageData(idata, 0, 0);
            }
            const jpegBuffer = await safeOffscreenConvertToJpegBuffer(reusable.canvas, job.quality);
            if (jpegBuffer) {
              self.postMessage(
                {
                  id,
                  type: 'success',
                  data: {
                    jpegBuffer,
                    width: outW,
                    height: outH,
                    isGrayscale: false,
                  } satisfies TranscodeDiskImageWorkerResult,
                } satisfies CompressWorkerResponse,
                { transfer: [jpegBuffer] }
              );
              return;
            }
          }
        } catch {
          // Fall through cleanly to MozJPEG WASM below
        } finally {
          releaseWorkerFastCanvasSlot(acquired);
        }
      }

      const wasmRes = await encodeRgbaWithMozJpegWasm(rgba, outW, outH, {
        quality: job.quality,
        grayscale: wantGray,
        crispChroma: job.crispChroma,
        fastMode: job.fastMode !== false,
        ultraFast: job.ultraFast,
      });

      if (wasmRes && wasmRes.bytes.byteLength >= 64) {
        const jpegBuffer = toTransferableBuffer(wasmRes.bytes);
        self.postMessage(
          {
            id,
            type: 'success',
            data: {
              jpegBuffer,
              width: outW,
              height: outH,
              isGrayscale: wasmRes.isGrayscale,
            } satisfies TranscodeDiskImageWorkerResult,
          } satisfies CompressWorkerResponse,
          { transfer: [jpegBuffer] }
        );
        return;
      }

      const fallbackCanvas = new OffscreenCanvas(outW, outH);
      try {
        const fCtx = fallbackCanvas.getContext('2d');
        if (!fCtx) throw new Error('OffscreenCanvas context unavailable');
        const idata = fCtx.createImageData(outW, outH);
        idata.data.set(rgba);
        fCtx.putImageData(idata, 0, 0);
        const outBlob = await fallbackCanvas.convertToBlob({
          type: 'image/jpeg',
          quality: Math.max(0.18, Math.min(0.95, job.quality)),
        });
        const jpegBuffer = await outBlob.arrayBuffer();
        self.postMessage(
          {
            id,
            type: 'success',
            data: {
              jpegBuffer,
              width: outW,
              height: outH,
              isGrayscale: false,
            } satisfies TranscodeDiskImageWorkerResult,
          } satisfies CompressWorkerResponse,
          { transfer: [jpegBuffer] }
        );
        return;
      } finally {
        releaseOffscreen(fallbackCanvas);
      }
    }

    if (job.kind === 'vector-compress') {
      if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
        throw new Error('OffscreenCanvas unavailable in worker');
      }

      postProgress(id, 8, 'Loading PDF for compression...');
      const inputByteLength = job.file.size;
      const streamOutputAsBlob = inputByteLength > 85 * 1024 * 1024;
      const useObjectStreams = inputByteLength <= 80 * 1024 * 1024;

      let rawBuf: ArrayBuffer | null = await job.file.arrayBuffer();
      const loadedDoc = await PDFDocument.load(rawBuf, { ignoreEncryption: true, throwOnInvalidObject: false });
      rawBuf = null;

      const totalPages = loadedDoc.getPageCount();
      if (totalPages === 0) throw new Error('PDF contains no readable pages.');

      const hasRange =
        job.options.pageRange &&
        job.options.pageRange.trim() &&
        job.options.pageRange.trim().toLowerCase() !== 'all';
      const selected1Based = hasRange ? parsePageRangeList(job.options.pageRange, totalPages) : undefined;
      const pageIndices =
        selected1Based && selected1Based.length > 0 && selected1Based.length < totalPages
          ? selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < totalPages)
          : null;

      let pdfDoc: PDFDocument;
      if (pageIndices && !streamOutputAsBlob) {
        pdfDoc = await PDFDocument.create();
        for (let i = 0; i < pageIndices.length; i += 25) {
          const copied = await pdfDoc.copyPages(loadedDoc, pageIndices.slice(i, i + 25));
          copied.forEach((p) => pdfDoc.addPage(p));
          await yieldWorker();
        }
      } else {
        pdfDoc = loadedDoc;
      }
      const processedPages = pageIndices ? pageIndices.length : totalPages;

      postProgress(id, 13, 'Deduplicating repeated fonts/banners, deflating streams & stripping bloat...');
      const dedupStats = await stripBloatAndDeduplicateWorker(pdfDoc, {
        stripMetadata: job.options.stripMetadata,
        stripAnnotations: job.options.stripAnnotations,
      });

      postProgress(id, 17, 'Analyzing page image display DPI (CTM layout) for exact smart downsampling...');
      const layoutAnalysis = await computeImageDisplaySizesInWorker(pdfDoc);
      const imageDisplaySizes = layoutAnalysis.displayMap;
      const hasVisibleVectorText = layoutAnalysis.hasVisibleVectorText;
      const isSmallestTextPriority = Boolean(
        job.options.smallestTextPriority && !job.options.grayscale && !job.options.enhanceTextContrast
      );

      const estAfterDedup = Math.max(8192, inputByteLength - dedupStats.savedEstimatedBytes);

      type ColorDecoding =
        | { type: 'rgb' }
        | { type: 'gray'; inverted?: boolean }
        | { type: 'cmyk'; inverted: boolean }
        | { type: 'indexed'; baseType: 'rgb' | 'gray' | 'cmyk'; lut: Uint8Array; hival: number };

      type ImageCandidate = {
        ref: PDFRef;
        stream: PDFRawStream;
        dict: PDFDict;
        kind: 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'flate' | 'a85-flate' | 'raw' | 'jpx';
        width: number;
        height: number;
        bpc: number;
        color: ColorDecoding;
        predictor: number;
        origSize: number;
        currentSize: number;
        smaskRef: PDFRef | null;
        smaskShared: boolean;
        displayWidthPt: number | null;
        displayHeightPt: number | null;
        pageUseCount: number;
        maxPageCoverage: number;
        isWatermarkOrLogo: boolean;
        isFullPageTextScan: boolean;
        /** Pristine pre-Pass-1 source retained for zero-generation-loss iterative refinement, then freed before save */
        origStream: PDFRawStream | null;
        origDict: PDFDict | null;
        origKind: 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'flate' | 'a85-flate' | 'raw' | 'jpx';
        origWidth: number;
        origHeight: number;
      };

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
      const jpxName = PDFName.of('JPXDecode');
      const ascii85Name = PDFName.of('ASCII85Decode');
      const rgbName = PDFName.of('DeviceRGB');
      const grayName = PDFName.of('DeviceGray');
      const cmykName = PDFName.of('DeviceCMYK');
      const indexedName = PDFName.of('Indexed');
      const iccName = PDFName.of('ICCBased');
      const alternateName = PDFName.of('Alternate');
      const calRgbName = PDFName.of('CalRGB');
      const calGrayName = PDFName.of('CalGray');
      const nName = PDFName.of('N');

      const isNonIdentityDecode = (dict: PDFDict): boolean => {
        const dec = pdfDoc.context.lookup(dict.get(decodeName));
        if (!(dec instanceof PDFArray) || dec.size() === 0) return false;
        for (let i = 0; i + 1 < dec.size(); i += 2) {
          const a = pdfDoc.context.lookup(dec.get(i));
          const b = pdfDoc.context.lookup(dec.get(i + 1));
          if (!(a instanceof PDFNumber) || !(b instanceof PDFNumber)) return true;
          if (a.asNumber() !== 0 || b.asNumber() !== 1) return true;
        }
        return false;
      };

      const isInvertedGrayDecode = (dict: PDFDict): boolean => {
        const dec = pdfDoc.context.lookup(dict.get(decodeName));
        if (dec instanceof PDFArray && dec.size() === 2) {
          const a = pdfDoc.context.lookup(dec.get(0));
          const b = pdfDoc.context.lookup(dec.get(1));
          if (a instanceof PDFNumber && b instanceof PDFNumber && a.asNumber() === 1 && b.asNumber() === 0) {
            return true;
          }
        }
        return false;
      };

      const isInvertedCmykDecode = (dict: PDFDict): boolean => {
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
        if (cs instanceof PDFArray && cs.size() >= 1) {
          const first = pdfDoc.context.lookup(cs.get(0));
          if (first === rgbName || first === calRgbName) return 'rgb';
          if (first === grayName || first === calGrayName) return 'gray';
          if (first === cmykName) return 'cmyk';
          if (first === iccName && cs.size() >= 2) {
            const iccStream = pdfDoc.context.lookup(cs.get(1));
            if (iccStream instanceof PDFRawStream) {
              const nObj = pdfDoc.context.lookup(iccStream.dict.get(nName));
              if (nObj instanceof PDFNumber) {
                const n = nObj.asNumber();
                if (n === 3) return 'rgb';
                if (n === 1) return 'gray';
                if (n === 4) return 'cmyk';
              }
              const alt = iccStream.dict.get(alternateName);
              if (alt) return resolveBaseColor(alt);
            }
          }
        }
        return null;
      };

      const resolveColorDecoding = (
        rawCs: unknown,
        dict: PDFDict
      ): { safeForDct: boolean; decoding: ColorDecoding | null } => {
        const cs = pdfDoc.context.lookup(rawCs as never);
        if (!cs) return { safeForDct: true, decoding: { type: 'rgb' } };
        const simpleBase = resolveBaseColor(cs);
        if (simpleBase === 'rgb') return { safeForDct: true, decoding: { type: 'rgb' } };
        if (simpleBase === 'gray') {
          return { safeForDct: true, decoding: { type: 'gray', inverted: isInvertedGrayDecode(dict) } };
        }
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

      const smaskUseCount = new Map<string, number>();
      const allObjects = pdfDoc.context.enumerateIndirectObjects();
      for (const [, obj] of allObjects) {
        if (obj instanceof PDFRawStream && obj.dict.get(subtypeName) === imageName) {
          const sm = obj.dict.get(smaskName);
          if (sm instanceof PDFRef) {
            const k = sm.toString();
            smaskUseCount.set(k, (smaskUseCount.get(k) || 0) + 1);
          }
        }
      }

      const candidates: ImageCandidate[] = [];
      for (const [ref, obj] of allObjects) {
        if (!(obj instanceof PDFRawStream)) continue;
        const dict = obj.dict;
        if (dict.get(subtypeName) !== imageName) continue;
        if (smaskUseCount.has(ref.toString())) continue;

        const imgMask = dict.get(imageMaskName);
        if (imgMask && imgMask.toString() === 'true') continue;
        if (dict.get(maskName)) continue;

        const wObj = pdfDoc.context.lookup(dict.get(widthName));
        const hObj = pdfDoc.context.lookup(dict.get(heightName));
        if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) continue;
        const width = wObj.asNumber();
        const height = hObj.asNumber();
        if (width < 32 || height < 32) continue;

        const origSize = obj.contents.byteLength;
        if (origSize < 2 * 1024 && !job.options.grayscale) continue;

        // Parse single or chained PDF stream filters
        const rawFilter = pdfDoc.context.lookup(dict.get(filterName));
        const filterChain: unknown[] = [];
        if (rawFilter instanceof PDFArray) {
          for (let f = 0; f < rawFilter.size(); f++) {
            filterChain.push(pdfDoc.context.lookup(rawFilter.get(f)));
          }
        } else if (rawFilter) {
          filterChain.push(rawFilter);
        }

        let kind: ImageCandidate['kind'] | null = null;
        if (filterChain.length === 0) {
          kind = 'raw';
        } else if (filterChain.length === 1) {
          if (filterChain[0] === dctName) kind = 'dct';
          else if (filterChain[0] === flateName) kind = 'flate';
          else if (filterChain[0] === jpxName) kind = 'jpx';
        } else if (filterChain.length === 2) {
          if (filterChain[0] === flateName && filterChain[1] === dctName) kind = 'flate-dct';
          else if (filterChain[0] === ascii85Name && filterChain[1] === dctName) kind = 'a85-dct';
          else if (filterChain[0] === PDFName.of('ASCIIHexDecode') && filterChain[1] === dctName) kind = 'ahex-dct';
          else if (filterChain[0] === ascii85Name && filterChain[1] === flateName) kind = 'a85-flate';
        }
        if (!kind) continue;

        const rawSm = dict.get(smaskName);
        const smaskRef = rawSm instanceof PDFRef ? rawSm : null;
        const smaskShared = smaskRef ? (smaskUseCount.get(smaskRef.toString()) || 0) > 1 : false;
        const csInfo = resolveColorDecoding(dict.get(csName), dict);
        const disp = imageDisplaySizes.get(ref.toString());
        // Safety guard: never trust a suspiciously tiny CTM size (<48pt) on a large image (>=500px)
        const dispValid =
          disp &&
          disp.maxWidthPt >= 8 &&
          disp.maxHeightPt >= 8 &&
          disp.maxWidthPt <= 5000 &&
          disp.maxHeightPt <= 5000 &&
          !(Math.max(width, height) >= 500 && Math.max(disp.maxWidthPt, disp.maxHeightPt) < 48);
        const displayWidthPt = dispValid ? disp.maxWidthPt : null;
        const displayHeightPt = dispValid ? disp.maxHeightPt : null;
        const pageUseCount = disp ? disp.pageUseCount : 1;
        const maxPageCoverage = disp ? disp.maxPageCoverage : 0;
        // STRICTLY Smallest Size Text-Priority role classification (never active in Balanced / Max Quality)
        const isWatermarkOrLogo =
          isSmallestTextPriority &&
          (smaskRef !== null ||
            (processedPages >= 3 && pageUseCount >= 2) ||
            (origSize <= 80 * 1024 && Math.max(width, height) <= 720 && maxPageCoverage > 0 && maxPageCoverage < 0.35));
        const isFullPageTextScan =
          isSmallestTextPriority &&
          !isWatermarkOrLogo &&
          !hasVisibleVectorText &&
          (maxPageCoverage >= 0.65 || (maxPageCoverage === 0 && Math.max(width, height) >= 900));

        if (kind === 'dct' || kind === 'flate-dct' || kind === 'a85-dct' || kind === 'ahex-dct' || kind === 'jpx') {
          if (kind !== 'jpx' && (!csInfo.safeForDct || !csInfo.decoding)) continue;
          const allowedNonIdentity =
            csInfo.decoding?.type === 'cmyk' ||
            (csInfo.decoding?.type === 'gray' && Boolean(csInfo.decoding.inverted));
          if (kind !== 'jpx' && isNonIdentityDecode(dict) && !allowedNonIdentity) continue;
          candidates.push({
            ref,
            stream: obj,
            dict,
            kind,
            width,
            height,
            bpc: 8,
            color: csInfo.decoding || { type: 'rgb' },
            predictor: 1,
            origSize,
            currentSize: origSize,
            smaskRef,
            smaskShared,
            displayWidthPt,
            displayHeightPt,
            pageUseCount,
            maxPageCoverage,
            isWatermarkOrLogo,
            isFullPageTextScan,
            origStream: null,
            origDict: null,
            origKind: kind,
            origWidth: width,
            origHeight: height,
          });
        } else {
          if (!csInfo.decoding) continue;
          const allowedNonIdentity =
            csInfo.decoding.type === 'cmyk' ||
            (csInfo.decoding.type === 'gray' && Boolean(csInfo.decoding.inverted));
          if (isNonIdentityDecode(dict) && !allowedNonIdentity) continue;
          const bpcObj = pdfDoc.context.lookup(dict.get(bpcName));
          const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
          if (bpc !== 16 && bpc !== 8 && bpc !== 4 && bpc !== 2 && bpc !== 1) continue;
          if (width * height > 64_000_000) continue;

          let predictor = 1;
          const defaultColors =
            csInfo.decoding.type === 'rgb' ? 3 : csInfo.decoding.type === 'cmyk' ? 4 : 1;
          let predictorColors = defaultColors;
          let predictorColumns = width;

          const rawParms = pdfDoc.context.lookup(dict.get(decodeParmsName));
          const parmsDict =
            rawParms instanceof PDFDict
              ? rawParms
              : rawParms instanceof PDFArray && rawParms.size() >= 1
              ? pdfDoc.context.lookup(rawParms.get(rawParms.size() - 1))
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
            kind,
            width,
            height,
            bpc,
            color: csInfo.decoding,
            predictor,
            origSize,
            currentSize: origSize,
            smaskRef,
            smaskShared,
            displayWidthPt,
            displayHeightPt,
            pageUseCount,
            maxPageCoverage,
            isWatermarkOrLogo,
            isFullPageTextScan,
            origStream: null,
            origDict: null,
            origKind: kind,
            origWidth: width,
            origHeight: height,
          });
        }
      }

      const watermarkProtectedCount = isSmallestTextPriority
        ? candidates.filter((c) => c.isWatermarkOrLogo).length
        : 0;

      const totalCandidateImageBytes = candidates.reduce((sum, c) => sum + c.origSize, 0);
      // Measure TRUE live non-image bytes directly from active PDF objects instead of raw inputByteLength!
      // Prevents incremental-save history / dead revisions / uncompressed XRefs from artificially starving image budget!
      const candidateRefSet = new Set<string>(candidates.map((c) => c.ref.toString()));
      let liveNonCandidateStreamBytes = 0;
      for (const [ref, obj] of allObjects) {
        if (obj instanceof PDFRawStream && !candidateRefSet.has(ref.toString())) {
          liveNonCandidateStreamBytes += obj.contents.byteLength;
        }
      }
      const liveEstimatedOverhead = Math.max(8192, liveNonCandidateStreamBytes + allObjects.length * 130);
      const fileSubtractedOverhead = Math.max(8192, estAfterDedup - totalCandidateImageBytes);
      const nonImageOverheadBytes = Math.min(liveEstimatedOverhead, fileSubtractedOverhead);

      candidates.sort((a, b) => b.origSize - a.origSize);

      const hasTargetBudget = Boolean(job.options.targetSizeBytes && job.options.targetSizeBytes > 0);
      // Retain pristine original stream refs for zero-generation-loss iterative refinement (capped on >130 MB PDFs for mobile RAM safety)
      if (hasTargetBudget) {
        const maxRetainCount = inputByteLength > 130 * 1024 * 1024 ? 64 : candidates.length;
        for (let idx = 0; idx < Math.min(candidates.length, maxRetainCount); idx++) {
          candidates[idx].origStream = candidates[idx].stream;
          candidates[idx].origDict = candidates[idx].dict;
        }
      }

      const totalImageBudget =
        hasTargetBudget
          ? Math.max(
              6144,
              job.options.targetSizeBytes! -
                nonImageOverheadBytes -
                Math.min(140 * 1024, job.options.targetSizeBytes! * 0.018)
            )
          : 0;

      let baseMaxEdge = Math.max(480, job.options.maxImageEdgePx || 2400);
      let baseTargetDpi = Math.max(72, Math.min(300, job.options.targetDpi || 150));
      let baseQ = Math.max(0.26, Math.min(0.94, job.options.quality));
      const ctmMargin =
        typeof job.options.ctmMargin === 'number' && job.options.ctmMargin >= 1.0 && job.options.ctmMargin <= 1.25
          ? job.options.ctmMargin
          : 1.12;
      const isQualityDrivenSharp = Boolean(job.options.qualityDrivenSharp);
      const isNormalSmart = Boolean(job.options.normalSmartMode);
      const normalPreset = job.options.normalPreset || 'balanced';

      const fastMozMode = candidates.length > 8 || inputByteLength > 3 * 1024 * 1024;

      // Helper to decode a candidate image into an ImageBitmap or OffscreenCanvas once
      // When preferOriginal is true, decodes from pristine pre-Pass-1 source (ZERO double-JPEG generation loss!)
      const decodeCandidateSource = async (
        item: ImageCandidate,
        preferOriginal = false
      ): Promise<{
        srcObj: ImageBitmap | OffscreenCanvas | null;
        srcW: number;
        srcH: number;
        bmp: ImageBitmap | null;
        tempSrcCanvas: OffscreenCanvas | null;
      }> => {
        const useOrig = preferOriginal && item.origStream !== null && item.origDict !== null;
        const srcStream = useOrig ? item.origStream! : item.stream;
        const srcDict = useOrig ? item.origDict! : item.dict;
        const srcKind = useOrig ? item.origKind : item.kind;
        const srcItemW = useOrig ? item.origWidth : item.width;
        const srcItemH = useOrig ? item.origHeight : item.height;

        let bmp: ImageBitmap | null = null;
        let tempSrcCanvas: OffscreenCanvas | null = null;
        let srcObj: ImageBitmap | OffscreenCanvas | null = null;
        let srcW = srcItemW;
        let srcH = srcItemH;

        if (srcKind === 'jpx') {
          const decoders = await getPdfJsImageDecoders();
          if (decoders?.JpxImage && srcStream.contents.byteLength > 32) {
            const jpx = new decoders.JpxImage();
            jpx.parse(srcStream.contents);
            if (jpx.width > 0 && jpx.height > 0 && jpx.tiles && jpx.tiles.length > 0) {
              srcW = jpx.width;
              srcH = jpx.height;
              const comps = jpx.componentsCount || 3;
              tempSrcCanvas = new OffscreenCanvas(srcW, srcH);
              const tCtx = tempSrcCanvas.getContext('2d');
              if (tCtx) {
                const imgData = tCtx.createImageData(srcW, srcH);
                const dst = imgData.data;
                dst.fill(255);
                for (const tile of jpx.tiles) {
                  const tItems = tile.items;
                  const tw = tile.width;
                  const th = tile.height;
                  const ox = tile.left || 0;
                  const oy = tile.top || 0;
                  for (let y = 0; y < th; y++) {
                    const dy = oy + y;
                    if (dy < 0 || dy >= srcH) continue;
                    for (let x = 0; x < tw; x++) {
                      const dx = ox + x;
                      if (dx < 0 || dx >= srcW) continue;
                      const srcIdx = (y * tw + x) * comps;
                      const dstIdx = (dy * srcW + dx) * 4;
                      if (comps === 1) {
                        const v = tItems[srcIdx];
                        dst[dstIdx] = v;
                        dst[dstIdx + 1] = v;
                        dst[dstIdx + 2] = v;
                        dst[dstIdx + 3] = 255;
                      } else if (comps === 3) {
                        dst[dstIdx] = tItems[srcIdx];
                        dst[dstIdx + 1] = tItems[srcIdx + 1];
                        dst[dstIdx + 2] = tItems[srcIdx + 2];
                        dst[dstIdx + 3] = 255;
                      } else if (comps === 4) {
                        if (item.color.type === 'cmyk') {
                          const cv = (item.color.inverted ? 255 - tItems[srcIdx] : tItems[srcIdx]) / 255;
                          const mv = (item.color.inverted ? 255 - tItems[srcIdx + 1] : tItems[srcIdx + 1]) / 255;
                          const yv = (item.color.inverted ? 255 - tItems[srcIdx + 2] : tItems[srcIdx + 2]) / 255;
                          const kv = (item.color.inverted ? 255 - tItems[srcIdx + 3] : tItems[srcIdx + 3]) / 255;
                          const invK = 1 - kv;
                          dst[dstIdx] = Math.round(255 * (1 - cv) * invK);
                          dst[dstIdx + 1] = Math.round(255 * (1 - mv) * invK);
                          dst[dstIdx + 2] = Math.round(255 * (1 - yv) * invK);
                          dst[dstIdx + 3] = 255;
                        } else {
                          dst[dstIdx] = tItems[srcIdx];
                          dst[dstIdx + 1] = tItems[srcIdx + 1];
                          dst[dstIdx + 2] = tItems[srcIdx + 2];
                          dst[dstIdx + 3] = 255;
                        }
                      }
                    }
                  }
                }
                tCtx.putImageData(imgData, 0, 0);
                srcObj = tempSrcCanvas;
              }
            }
          }
        } else if (srcKind === 'dct' || srcKind === 'flate-dct' || srcKind === 'a85-dct' || srcKind === 'ahex-dct') {
          let dctRaw: Uint8Array | null = null;
          if (srcKind === 'dct') {
            dctRaw = srcStream.contents;
          } else if (srcKind === 'flate-dct') {
            const tempDict = srcDict.clone(pdfDoc.context);
            tempDict.set(filterName, flateName);
            dctRaw = decodePDFRawStream(PDFRawStream.of(tempDict, srcStream.contents)).decode();
          } else if (srcKind === 'a85-dct') {
            dctRaw = decodeAscii85(srcStream.contents);
          } else if (srcKind === 'ahex-dct') {
            dctRaw = decodeAsciiHex(srcStream.contents);
          }
          if (dctRaw && dctRaw.byteLength > 64) {
            // For CMYK JPEGs (CorelDRAW/InDesign/Acrobat), use PDF.js JpegImage first so PDF /Decode inversion is 100% accurate!
            let decodedViaPdfJs = false;
            if (item.color.type === 'cmyk') {
              try {
                const decoders = await getPdfJsImageDecoders();
                if (decoders?.JpegImage) {
                  const decodeTransform = item.color.inverted
                    ? new Int32Array([-256, 255, -256, 255, -256, 255, -256, 255])
                    : null;
                  const jpeg = new decoders.JpegImage({ decodeTransform });
                  jpeg.parse(dctRaw);
                  if (jpeg.width > 0 && jpeg.height > 0) {
                    const rgba = jpeg.getData({
                      width: jpeg.width,
                      height: jpeg.height,
                      forceRGBA: true,
                      isSourcePDF: true,
                    });
                    tempSrcCanvas = new OffscreenCanvas(jpeg.width, jpeg.height);
                    const tCtx = tempSrcCanvas.getContext('2d');
                    if (tCtx) {
                      const idata = tCtx.createImageData(jpeg.width, jpeg.height);
                      idata.data.set(rgba);
                      tCtx.putImageData(idata, 0, 0);
                      srcObj = tempSrcCanvas;
                      srcW = jpeg.width;
                      srcH = jpeg.height;
                      decodedViaPdfJs = true;
                    }
                  }
                }
              } catch {
                // fall back to createImageBitmap below
              }
            }
            if (!decodedViaPdfJs) {
              try {
                const safeCopy = new Uint8Array(dctRaw.byteLength);
                safeCopy.set(dctRaw);
                bmp = await createImageBitmap(new Blob([safeCopy], { type: 'image/jpeg' }));
                srcObj = bmp;
                srcW = bmp.width;
                srcH = bmp.height;
              } catch {
                // Fallback to PDF.js JpegImage if browser rejects unusual JPEG headers
                const decoders = await getPdfJsImageDecoders();
                if (decoders?.JpegImage) {
                  const jpeg = new decoders.JpegImage();
                  jpeg.parse(dctRaw);
                  if (jpeg.width > 0 && jpeg.height > 0) {
                    const rgba = jpeg.getData({
                      width: jpeg.width,
                      height: jpeg.height,
                      forceRGBA: true,
                      isSourcePDF: true,
                    });
                    tempSrcCanvas = new OffscreenCanvas(jpeg.width, jpeg.height);
                    const tCtx = tempSrcCanvas.getContext('2d');
                    if (tCtx) {
                      const idata = tCtx.createImageData(jpeg.width, jpeg.height);
                      idata.data.set(rgba);
                      tCtx.putImageData(idata, 0, 0);
                      srcObj = tempSrcCanvas;
                      srcW = jpeg.width;
                      srcH = jpeg.height;
                    }
                  }
                }
              }
            }
          }
        } else {
          let inflated: Uint8Array | null = null;
          if (srcKind === 'flate') {
            inflated = decodePDFRawStream(srcStream).decode();
          } else if (srcKind === 'a85-flate') {
            const a85 = decodeAscii85(srcStream.contents);
            if (a85) {
              const tempDict = srcDict.clone(pdfDoc.context);
              tempDict.set(filterName, flateName);
              inflated = decodePDFRawStream(PDFRawStream.of(tempDict, a85)).decode();
            }
          } else {
            inflated = srcStream.contents;
          }

          if (inflated) {
            const c = item.color;
            const colorsCount = c.type === 'rgb' ? 3 : c.type === 'cmyk' ? 4 : 1;
            const unpred = unpredictFlatePixels(inflated, srcItemW, srcItemH, colorsCount, item.predictor, item.bpc);
            const rawPixels = unpred
              ? unpackSubByteSamples(unpred, srcItemW, srcItemH, colorsCount, item.bpc, c.type === 'indexed')
              : null;

            if (rawPixels) {
              const totalPx = srcItemW * srcItemH;
              tempSrcCanvas = new OffscreenCanvas(srcItemW, srcItemH);
              const tCtx = tempSrcCanvas.getContext('2d');
              if (tCtx) {
                const imgData = tCtx.createImageData(srcItemW, srcItemH);
                const dst = imgData.data;

                if (c.type === 'rgb') {
                  for (let p = 0, s = 0, d = 0; p < totalPx; p++, s += 3, d += 4) {
                    dst[d] = rawPixels[s];
                    dst[d + 1] = rawPixels[s + 1];
                    dst[d + 2] = rawPixels[s + 2];
                    dst[d + 3] = 255;
                  }
                } else if (c.type === 'gray') {
                  const inv = Boolean(c.inverted);
                  for (let p = 0, d = 0; p < totalPx; p++, d += 4) {
                    const v = inv ? 255 - rawPixels[p] : rawPixels[p];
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
                srcObj = tempSrcCanvas;
              }
            }
          }
        }
        return { srcObj, srcW, srcH, bmp, tempSrcCanvas };
      };

      // Stratified 8-Image Cumulative-Byte-Quantile Calibration for Balanced (~50%), Smallest (10-20%), & Target Size!
      // Samples across 8 cumulative-byte quantiles (immune to outlier cover PNGs!) so Pass-1 locks onto
      // the exact highest sharp DPI & MozJPEG MS-SSIM quality that hits the target budget with ZERO generation loss!
      let calibratedRatio = 0.5;
      if (isNormalSmart && !hasTargetBudget && candidates.length > 0) {
        // Brand-New Normal Smart Quality-First Knee-Point Calibration (NO fixed % ratio targets!):
        // Samples up to 6 representative images across byte quantiles, cleans neutral paper backgrounds,
        // and locks onto the sharpest perceptual knee point where size drops sharply BEFORE blur begins!
        postProgress(id, 18, 'Calibrating sharpest quality knee-point...');
        const normalPoolBytes = candidates.reduce((s, c) => s + c.origSize, 0);
        const qMarks = [0.1, 0.28, 0.48, 0.68, 0.84, 0.94];
        const idxSet = new Set<number>();
        if (candidates.length <= 6) {
          for (let idx = 0; idx < candidates.length; idx++) idxSet.add(idx);
        } else {
          let cum = 0;
          let qp = 0;
          for (let idx = 0; idx < candidates.length && qp < qMarks.length; idx++) {
            cum += candidates[idx].origSize;
            while (qp < qMarks.length && cum >= normalPoolBytes * qMarks[qp]) {
              idxSet.add(idx);
              qp++;
            }
          }
          if (idxSet.size === 0) idxSet.add(0);
        }
        const normalSamples: Array<{
          rgba: Uint8ClampedArray;
          w: number;
          h: number;
          isGray: boolean;
        }> = [];
        const sweepDpi =
          normalPreset === 'max-quality'
            ? Math.max(196, Math.min(240, baseTargetDpi))
            : normalPreset === 'smallest'
            ? hasVisibleVectorText
              ? Math.max(108, Math.min(138, baseTargetDpi))
              : Math.max(128, Math.min(144, baseTargetDpi))
            : Math.max(140, Math.min(165, baseTargetDpi));
        const sweepEdge =
          normalPreset === 'max-quality'
            ? Math.min(Math.max(baseMaxEdge, 2200), 2800)
            : normalPreset === 'smallest'
            ? hasVisibleVectorText
              ? Math.min(baseMaxEdge, 1520)
              : Math.min(baseMaxEdge, 1780)
            : Math.min(Math.max(baseMaxEdge, 1750), 2050);

        for (const sIdx of idxSet) {
          const sItem = candidates[sIdx];
          let decBmp: ImageBitmap | null = null;
          let decTmp: OffscreenCanvas | null = null;
          let drawTmp: OffscreenCanvas | null = null;
          try {
            const dec = await decodeCandidateSource(sItem, false);
            decBmp = dec.bmp;
            decTmp = dec.tempSrcCanvas;
            if (!dec.srcObj) continue;
            const canScale = !sItem.smaskShared;
            let scale = 1;
            if (canScale) {
              scale = Math.min(1, sweepEdge / Math.max(1, Math.max(dec.srcW, dec.srcH)));
              if (sItem.displayWidthPt && sItem.displayHeightPt) {
                const nW = Math.max(Math.min(dec.srcW, 96), Math.ceil((sItem.displayWidthPt / 72) * sweepDpi * 1.05));
                const nH = Math.max(Math.min(dec.srcH, 96), Math.ceil((sItem.displayHeightPt / 72) * sweepDpi * 1.05));
                const ctmS = Math.min(1, Math.max(nW / Math.max(1, dec.srcW), nH / Math.max(1, dec.srcH)));
                if (ctmS < scale) scale = ctmS;
              }
            }
            const tw = Math.max(16, Math.round(dec.srcW * scale));
            const th = Math.max(16, Math.round(dec.srcH * scale));
            drawTmp = renderDownscaledOffscreen(dec.srcObj, dec.srcW, dec.srcH, tw, th, sItem.smaskRef ? null : '#ffffff');
            const dCtx = drawTmp.getContext('2d', { willReadFrequently: true });
            if (!dCtx) continue;
            const idata = dCtx.getImageData(0, 0, tw, th);
            const isNeutralDoc = !sItem.smaskRef && isLikelyNeutralDocumentPageRgba(idata.data, tw, th);
            const isGray = sItem.color.type === 'gray' || isRgbaEffectivelyGrayscale(idata.data, tw, th);
            if (isNeutralDoc) {
              cleanDocumentPaperRgba(idata.data, { cleanPaperBackground: true });
            }
            if (scale < 0.8 && job.options.sharpenBoost !== false) {
              applySubtleDownscaleSharpenRgba(idata.data, tw, th, isNeutralDoc ? 0.16 : 0.12);
            }
            normalSamples.push({ rgba: idata.data, w: tw, h: th, isGray });
          } catch {
            // ignore unreadable sample
          } finally {
            if (decBmp) {
              try {
                decBmp.close();
              } catch {
                // ignore
              }
            }
            releaseOffscreen(decTmp);
            releaseOffscreen(drawTmp);
          }
        }

        const qLadder =
          normalPreset === 'max-quality'
            ? [0.8, 0.72, 0.64]
            : normalPreset === 'smallest'
            ? [0.54, 0.46, 0.4, 0.34]
            : [0.68, 0.58, 0.5, 0.44];
        let bestQ = qLadder[0];
        if (normalSamples.length > 0) {
          let prevBytes = 0;
          for (let li = 0; li < qLadder.length; li++) {
            const qVal = qLadder[li];
            let sumBytes = 0;
            for (const fr of normalSamples) {
              const enc = await encodeRgbaWithMozJpegWasm(fr.rgba, fr.w, fr.h, {
                quality: qVal,
                grayscale: fr.isGray,
                crispChroma: false,
                fastMode: true,
              });
              sumBytes += enc ? enc.bytes.byteLength : Math.round((fr.w * fr.h) / 4);
            }
            if (li === 0) {
              prevBytes = Math.max(1, sumBytes);
              bestQ = qVal;
            } else {
              const stepSaving = (prevBytes - sumBytes) / Math.max(1, prevBytes);
              // Step down only while marginal size drop stays meaningful (>= 11% per Q step);
              // for 'smallest' allow down to 8% savings while keeping readable floor >= 0.34!
              const kneeThreshold = normalPreset === 'smallest' ? 0.08 : 0.11;
              if (stepSaving >= kneeThreshold) {
                bestQ = qVal;
                prevBytes = Math.max(1, sumBytes);
              } else {
                break;
              }
            }
          }
        }
        baseTargetDpi = sweepDpi;
        baseMaxEdge = sweepEdge;
        baseQ = bestQ;
      }
      if (totalImageBudget > 0 && totalCandidateImageBytes > 0 && candidates.length > 0) {
        postProgress(id, 18, 'Balancing clarity & file size...');
        // In Smallest Size Text-Priority mode, sample non-watermark images so protected logos/watermarks never skew photo calibration
        const calibrationPool = isSmallestTextPriority
          ? (() => {
              const nonWm = candidates.filter((c) => !c.isWatermarkOrLogo);
              return nonWm.length > 0 ? nonWm : candidates;
            })()
          : candidates;
        const calibrationPoolBytes = calibrationPool.reduce((s, c) => s + c.origSize, 0);
        const quantiles = [0.06, 0.18, 0.3, 0.44, 0.58, 0.72, 0.84, 0.94];
        const sampleIndexSet = new Set<number>();
        if (calibrationPool.length <= 8) {
          for (let idx = 0; idx < calibrationPool.length; idx++) sampleIndexSet.add(idx);
        } else {
          let cum = 0;
          let qPtr = 0;
          for (let idx = 0; idx < calibrationPool.length && qPtr < quantiles.length; idx++) {
            cum += calibrationPool[idx].origSize;
            while (qPtr < quantiles.length && cum >= calibrationPoolBytes * quantiles[qPtr]) {
              sampleIndexSet.add(idx);
              qPtr++;
            }
          }
          if (sampleIndexSet.size === 0) sampleIndexSet.add(0);
        }
        const sampleItems = Array.from(sampleIndexSet).map((idx) => calibrationPool[idx]);

        const decodedSamples: Array<{
          item: ImageCandidate;
          srcObj: ImageBitmap | OffscreenCanvas;
          srcW: number;
          srcH: number;
          bmp: ImageBitmap | null;
          tempSrcCanvas: OffscreenCanvas | null;
        }> = [];

        try {
          for (const sItem of sampleItems) {
            try {
              const dec = await decodeCandidateSource(sItem, true);
              if (dec.srcObj) {
                decodedSamples.push({
                  item: sItem,
                  srcObj: dec.srcObj,
                  srcW: dec.srcW,
                  srcH: dec.srcH,
                  bmp: dec.bmp,
                  tempSrcCanvas: dec.tempSrcCanvas,
                });
              }
            } catch {
              // skip unreadable sample
            }
          }

          if (decodedSamples.length > 0) {
            const isCrispDocTransform = Boolean(job.options.grayscale || job.options.enhanceTextContrast);
            const sampleTiers: Array<{ dpi: number; edge: number; minQ: number }> = isCrispDocTransform
              ? [
                  // Laser-Crisp B&W / Text Contrast Boost: keep high DPI (>=165) & clean Q (>=0.56) so text stays razor-sharp!
                  { dpi: 260, edge: Math.min(baseMaxEdge, 3000), minQ: 0.68 },
                  { dpi: 220, edge: Math.min(baseMaxEdge, 2550), minQ: 0.62 },
                  { dpi: 190, edge: Math.min(baseMaxEdge, 2200), minQ: 0.58 },
                  { dpi: 165, edge: Math.min(baseMaxEdge, 1900), minQ: 0.56 },
                ]
              : isSmallestTextPriority
              ? hasVisibleVectorText
                ? [
                    // Digital PDF (all languages' vector text, colors, design & watermarks stay 100% crisp!):
                    // Compress embedded photos aggressively to crush MB cleanly.
                    { dpi: 220, edge: Math.min(baseMaxEdge, 2400), minQ: 0.56 },
                    { dpi: 168, edge: Math.min(baseMaxEdge, 1900), minQ: 0.48 },
                    { dpi: 130, edge: Math.min(baseMaxEdge, 1500), minQ: 0.4 },
                    { dpi: 100, edge: Math.min(baseMaxEdge, 1180), minQ: 0.34 },
                    { dpi: 78, edge: Math.min(baseMaxEdge, 940), minQ: 0.28 },
                    { dpi: 62, edge: Math.min(baseMaxEdge, 760), minQ: 0.24 },
                  ]
                : [
                    // Scanned PDF (text & watermarks are inside page images):
                    // Start at high clarity and gracefully step down only if needed so already-compressed scans also hit 10–30%!
                    { dpi: 240, edge: Math.min(baseMaxEdge, 2700), minQ: 0.56 },
                    { dpi: 196, edge: Math.min(baseMaxEdge, 2250), minQ: 0.5 },
                    { dpi: 162, edge: Math.min(baseMaxEdge, 1880), minQ: 0.44 },
                    { dpi: 132, edge: Math.min(baseMaxEdge, 1520), minQ: 0.38 },
                    { dpi: 108, edge: Math.min(baseMaxEdge, 1180), minQ: 0.34 },
                    { dpi: 92, edge: Math.min(baseMaxEdge, 960), minQ: 0.3 },
                    { dpi: 78, edge: Math.min(baseMaxEdge, 800), minQ: 0.26 },
                  ]
              : [
                  { dpi: 280, edge: Math.min(baseMaxEdge, 3200), minQ: 0.64 },
                  { dpi: 230, edge: Math.min(baseMaxEdge, 2700), minQ: 0.58 },
                  { dpi: 188, edge: Math.min(baseMaxEdge, 2200), minQ: 0.52 },
                  { dpi: 152, edge: Math.min(baseMaxEdge, 1800), minQ: 0.46 },
                  { dpi: 124, edge: Math.min(baseMaxEdge, 1480), minQ: 0.4 },
                  { dpi: 102, edge: Math.min(baseMaxEdge, 1220), minQ: 0.36 },
                  { dpi: 84, edge: Math.min(baseMaxEdge, 1020), minQ: 0.3 },
                  { dpi: 72, edge: Math.min(baseMaxEdge, 860), minQ: 0.26 },
                ];

            let calibrated = false;
            for (let t = 0; t < sampleTiers.length; t++) {
              const tier = sampleTiers[t];
              const isLast = t === sampleTiers.length - 1;
              const preparedFrames: Array<{
                rgba: Uint8ClampedArray;
                w: number;
                h: number;
                isGray: boolean;
                origSize: number;
              }> = [];

              for (const ds of decodedSamples) {
                const canScale = !ds.item.smaskShared;
                let scale = 1;
                if (canScale) {
                  const longest = Math.max(ds.srcW, ds.srcH);
                  scale = Math.min(1, tier.edge / Math.max(1, longest));
                  if (ds.item.displayWidthPt && ds.item.displayHeightPt) {
                    const neededW = Math.max(Math.min(ds.srcW, 96), Math.ceil((ds.item.displayWidthPt / 72) * tier.dpi * ctmMargin));
                    const neededH = Math.max(Math.min(ds.srcH, 96), Math.ceil((ds.item.displayHeightPt / 72) * tier.dpi * ctmMargin));
                    const ctmScale = Math.min(1, Math.max(neededW / Math.max(1, ds.srcW), neededH / Math.max(1, ds.srcH)));
                    if (ctmScale < scale) scale = ctmScale;
                  }
                }
                const tw = Math.max(16, Math.round(ds.srcW * scale));
                const th = Math.max(16, Math.round(ds.srcH * scale));
                const tmpCanvas = renderDownscaledOffscreen(
                  ds.srcObj,
                  ds.srcW,
                  ds.srcH,
                  tw,
                  th,
                  ds.item.smaskRef ? null : '#ffffff'
                );
                try {
                  const ctx = tmpCanvas.getContext('2d', { willReadFrequently: true });
                  if (ctx) {
                    const idata = ctx.getImageData(0, 0, tw, th);
                    const invertGray = ds.item.color.type === 'gray' && Boolean(ds.item.color.inverted) && ds.item.origKind !== 'flate' && ds.item.origKind !== 'a85-flate' && ds.item.origKind !== 'raw';
                    const isGray =
                      Boolean(job.options.grayscale) ||
                      ds.item.color.type === 'gray' ||
                      isRgbaEffectivelyGrayscale(idata.data, tw, th);
                    if (invertGray || job.options.grayscale || job.options.enhanceTextContrast) {
                      cleanDocumentPaperRgba(idata.data, {
                        invertRgb: invertGray,
                        grayscale: Boolean(job.options.grayscale),
                        enhanceTextContrast: Boolean(job.options.enhanceTextContrast),
                        cleanPaperBackground: false,
                      });
                    } else if (scale < 0.65 && job.options.sharpenBoost !== false) {
                      applySubtleDownscaleSharpenRgba(idata.data, tw, th, 0.1);
                    }
                    preparedFrames.push({ rgba: idata.data, w: tw, h: th, isGray, origSize: ds.item.origSize });
                  }
                } finally {
                  releaseOffscreen(tmpCanvas);
                }
              }

              if (preparedFrames.length === 0) break;

              // Equal-stratum ratio averaging across cumulative-byte quantiles (unbiased estimator!)
              // Use crisp 4:2:0 so 100% of bits go into luminance sharpness & high DPI!
              const measureTierQ = async (qVal: number): Promise<{ proj: number; ratio: number }> => {
                let ratioSum = 0;
                for (const fr of preparedFrames) {
                  const enc = await encodeRgbaWithMozJpegWasm(fr.rgba, fr.w, fr.h, {
                    quality: qVal,
                    grayscale: fr.isGray,
                    crispChroma: false,
                    fastMode: true,
                  });
                  const sz = enc ? enc.bytes.byteLength : Math.round(fr.origSize * 0.5);
                  ratioSum += Math.min(fr.origSize, sz) / Math.max(1, fr.origSize);
                }
                const ratioEst = ratioSum / preparedFrames.length;
                return { proj: totalCandidateImageBytes * ratioEst, ratio: ratioEst };
              };

              const hiQ = 0.9;
              const hiRes = await measureTierQ(hiQ);
              if (hiRes.proj <= totalImageBudget * 0.97) {
                baseTargetDpi = tier.dpi;
                baseMaxEdge = tier.edge;
                baseQ = hiQ;
                calibratedRatio = hiRes.ratio;
                calibrated = true;
                break;
              }

              const estQ = Math.max(
                tier.minQ,
                Math.min(hiQ - 0.03, hiQ * Math.pow(totalImageBudget / Math.max(1, hiRes.proj), 0.72))
              );
              const estRes = await measureTierQ(estQ);
              let lo = tier.minQ;
              let hi = hiQ;
              let winQ = -1;
              let winRatio = estRes.ratio;

              if (estRes.proj <= totalImageBudget * 0.97) {
                winQ = estQ;
                winRatio = estRes.ratio;
                lo = estQ;
              } else {
                hi = estQ;
                if (estQ > tier.minQ + 0.02) {
                  const loRes = await measureTierQ(tier.minQ);
                  if (loRes.proj <= totalImageBudget * 0.97 || isLast) {
                    winQ = tier.minQ;
                    winRatio = loRes.ratio;
                  }
                } else if (isLast) {
                  winQ = tier.minQ;
                  winRatio = estRes.ratio;
                }
              }

              if (winQ > 0) {
                // 3 fast bisection refinements to utilize ~96% of target MB for maximum sharpness!
                for (let step = 0; step < 3; step++) {
                  if (hi - lo < 0.03) break;
                  const mid = (lo + hi) / 2;
                  const midRes = await measureTierQ(mid);
                  if (midRes.proj <= totalImageBudget * 0.965) {
                    winQ = mid;
                    winRatio = midRes.ratio;
                    lo = mid;
                  } else {
                    hi = mid;
                  }
                }
                baseTargetDpi = tier.dpi;
                baseMaxEdge = tier.edge;
                baseQ = Number(winQ.toFixed(2));
                calibratedRatio = Math.max(0.02, Math.min(1, winRatio));
                calibrated = true;
                break;
              }
            }

            if (!calibrated) {
              if (isCrispDocTransform) {
                baseTargetDpi = 165;
                baseMaxEdge = Math.min(baseMaxEdge, 1900);
                baseQ = 0.56;
              } else if (isSmallestTextPriority && !hasVisibleVectorText) {
                baseTargetDpi = 78;
                baseMaxEdge = Math.min(baseMaxEdge, 800);
                baseQ = 0.26;
              } else if (isSmallestTextPriority && hasVisibleVectorText) {
                baseTargetDpi = 62;
                baseMaxEdge = Math.min(baseMaxEdge, 760);
                baseQ = 0.24;
              } else {
                baseTargetDpi = 72;
                baseMaxEdge = Math.min(baseMaxEdge, 860);
                baseQ = 0.26;
              }
              calibratedRatio = Math.max(0.04, Math.min(0.6, totalImageBudget / Math.max(1, totalCandidateImageBytes)));
            }
          }
        } finally {
          for (const ds of decodedSamples) {
            if (ds.bmp) {
              try {
                ds.bmp.close();
              } catch {
                // ignore
              }
            }
            releaseOffscreen(ds.tempSrcCanvas);
          }
        }
      }

      const runWorkerImagePass = async (
        passCandidates: ImageCandidate[],
        passBaseMaxEdge: number,
        passTargetDpi: number,
        passBaseQ: number,
        passBudget: number,
        progressStart: number,
        progressSpan: number,
        preferOriginalSource = false
      ): Promise<{ optimized: number; bytesSpent: number; qSum: number }> => {
        const passOrigTotal = passCandidates.reduce((s, c) => s + c.currentSize, 0);
        let optimized = 0;
        let bytesSpent = 0;
        let origProcessed = 0;
        let qSum = 0;

        for (let i = 0; i < passCandidates.length; i++) {
          const item = passCandidates[i];
          if (i % 3 === 0) {
            postProgress(
              id,
              progressStart + Math.round((i / Math.max(1, passCandidates.length)) * progressSpan),
              `Optimizing image ${i + 1} of ${passCandidates.length}...`
            );
            await yieldWorker();
          }

          let imgTargetBytes = 0;
          let imgQ = passBaseQ;
          let imgMaxEdge = passBaseMaxEdge;
          let imgDpi = passTargetDpi;

          // Calibrated Pace Tracking: NEVER blindly crush images from raw target/origSize!
          // Respect the calibrated (DPI, Edge, Q) and only gently nudge Q if real spend drifts off pace.
          if (passBudget > 0) {
            const remainingBudget = Math.max(4096, passBudget - bytesSpent);
            const expectedSpendFraction = origProcessed / Math.max(1, passOrigTotal);
            const actualSpendFraction = bytesSpent / Math.max(1, passBudget);

            const minPaceQ =
              isSmallestTextPriority && item.isFullPageTextScan
                ? 0.26
                : isSmallestTextPriority && hasVisibleVectorText && !item.isWatermarkOrLogo
                ? 0.24
                : 0.26;

            if (i >= 3) {
              const paceDiff = expectedSpendFraction - actualSpendFraction;
              if (paceDiff > 0.1) {
                imgQ = Math.min(0.9, passBaseQ + 0.05);
              } else if (paceDiff < -0.05) {
                const trim = Math.min(0.18, Math.abs(paceDiff) * 0.95);
                imgQ = Math.max(minPaceQ, passBaseQ - trim);
              }
            }

            const expectedItemBytes = Math.max(
              4096,
              Math.round(item.currentSize * Math.max(calibratedRatio, passBudget / Math.max(1, passOrigTotal)))
            );
            // Soft per-image ceiling only catches extreme outliers (never crushes normal JPEGs in mixed Flate+JPEG PDFs!)
            imgTargetBytes = Math.min(
              Math.max(4096, Math.round(remainingBudget * 0.45)),
              Math.round(expectedItemBytes * 1.75)
            );
          }

          // STRICTLY Smallest Size Text & Watermark Priority Guards (ZERO effect on Balanced / Max Quality):
          if (isSmallestTextPriority) {
            if (item.isWatermarkOrLogo) {
              // Keep repeating watermarks, transparent overlays (/SMask), and logos crisp & intact!
              imgDpi = Math.max(imgDpi, 165);
              imgMaxEdge = Math.max(imgMaxEdge, 1400);
              imgQ = Math.max(imgQ, 0.76);
              imgTargetBytes = 0;
            } else if (item.isFullPageTextScan) {
              // Scanned page where Hindi/English/10-language text is inside pixels: keep readable floor while hitting compact size!
              imgDpi = Math.max(imgDpi, isQualityDrivenSharp ? 96 : 78);
              imgMaxEdge = Math.max(imgMaxEdge, isQualityDrivenSharp ? 1120 : 800);
              imgQ = Math.max(imgQ, isQualityDrivenSharp ? 0.44 : 0.26);
            }
          }

          let workingCanvas: OffscreenCanvas | null = null;
          let tempSrcCanvas: OffscreenCanvas | null = null;
          let bmp: ImageBitmap | null = null;

          try {
            const decoded = await decodeCandidateSource(item, preferOriginalSource);
            bmp = decoded.bmp;
            tempSrcCanvas = decoded.tempSrcCanvas;
            const srcObj = decoded.srcObj;
            const srcW = decoded.srcW;
            const srcH = decoded.srcH;

            if (!srcObj) {
              bytesSpent += item.currentSize;
              origProcessed += item.currentSize;
              continue;
            }

            // Compute CTM-exact target dimensions with 1.12x clarity margin for high sharpness without bloating!
            const canScale = !item.smaskShared;
            let scale = 1;
            if (canScale) {
              const longest = Math.max(srcW, srcH);
              const edgeScale = Math.min(1, imgMaxEdge / Math.max(1, longest));
              scale = edgeScale;

              if (item.displayWidthPt && item.displayHeightPt) {
                const neededW = Math.max(Math.min(srcW, 96), Math.ceil((item.displayWidthPt / 72) * imgDpi * ctmMargin));
                const neededH = Math.max(Math.min(srcH, 96), Math.ceil((item.displayHeightPt / 72) * imgDpi * ctmMargin));
                const ctmScale = Math.min(1, Math.max(neededW / Math.max(1, srcW), neededH / Math.max(1, srcH)));
                if (ctmScale < scale) scale = ctmScale;
              }
            }

            let targetW = Math.max(16, Math.round(srcW * scale));
            let targetH = Math.max(16, Math.round(srcH * scale));

            let smaskWillScale = false;
            if (item.smaskRef && !item.smaskShared && (targetW !== srcW || targetH !== srcH)) {
              smaskWillScale = true;
            } else if (item.smaskRef && item.smaskShared) {
              targetW = srcW;
              targetH = srcH;
            }

            // Skip tiny already-compressed JPEGs that don't need downscaling (saves huge time on icon/thumbnail-heavy PDFs)
            if (
              item.kind === 'dct' &&
              item.currentSize < 12 * 1024 &&
              scale >= 0.94 &&
              !job.options.grayscale &&
              !job.options.enhanceTextContrast &&
              imgTargetBytes === 0 &&
              !item.smaskRef
            ) {
              bytesSpent += item.currentSize;
              origProcessed += item.currentSize;
              continue;
            }

            // Preserve raw RGB edges when image has an /SMask (no white halo bleeding!)
            workingCanvas = renderDownscaledOffscreen(
              srcObj,
              srcW,
              srcH,
              targetW,
              targetH,
              item.smaskRef ? null : '#ffffff'
            );
            const wCtx = workingCanvas.getContext('2d', { willReadFrequently: true });
            const origWasGray = item.color.type === 'gray';
            const activeKind = preferOriginalSource && item.origStream ? item.origKind : item.kind;
            const invertGray =
              item.color.type === 'gray' &&
              Boolean(item.color.inverted) &&
              activeKind !== 'flate' &&
              activeKind !== 'a85-flate' &&
              activeKind !== 'raw';
            let forceGray = Boolean(job.options.grayscale) || origWasGray;
            let workingRgba: Uint8ClampedArray | null = null;

            if (wCtx) {
              const imgData = wCtx.getImageData(0, 0, targetW, targetH);
              workingRgba = imgData.data;
              if (!forceGray && isRgbaEffectivelyGrayscale(workingRgba, targetW, targetH)) {
                forceGray = true;
              }
              if (invertGray || job.options.grayscale || job.options.enhanceTextContrast) {
                cleanDocumentPaperRgba(workingRgba, {
                  invertRgb: invertGray,
                  grayscale: Boolean(job.options.grayscale),
                  enhanceTextContrast: Boolean(job.options.enhanceTextContrast),
                  cleanPaperBackground: false, // keep photos natural inside vector PDFs
                });
                wCtx.putImageData(imgData, 0, 0);
              } else if (
                isNormalSmart &&
                !item.smaskRef &&
                isLikelyNeutralDocumentPageRgba(workingRgba, targetW, targetH)
              ) {
                // Clean pure-white neutral scanner haze (>245) without touching ink or colorful photos!
                cleanDocumentPaperRgba(workingRgba, { cleanPaperBackground: true });
                if (job.options.sharpenBoost !== false && scale < 0.85 && imgQ >= 0.32) {
                  applySubtleDownscaleSharpenRgba(workingRgba, targetW, targetH, 0.16);
                }
                wCtx.putImageData(imgData, 0, 0);
              } else if (
                job.options.sharpenBoost !== false &&
                (isQualityDrivenSharp ? scale < 0.8 && imgQ >= 0.42 : scale < 0.65 && imgQ > 0.42)
              ) {
                // Halo-free thresholded edge recovery on downscaled document/photo frames (ignores flat paper/sky noise)
                applySubtleDownscaleSharpenRgba(
                  workingRgba,
                  targetW,
                  targetH,
                  isQualityDrivenSharp ? 0.16 : 0.1
                );
              }
            }

            const encodeCurrentWorking = async (
              qVal: number,
              crispChroma: boolean
            ): Promise<{ bytes: Uint8Array; isGrayscale: boolean }> => {
              if (workingRgba && workingCanvas) {
                const wasmRes = await encodeRgbaWithMozJpegWasm(workingRgba, workingCanvas.width, workingCanvas.height, {
                  quality: qVal,
                  grayscale: forceGray,
                  crispChroma,
                  fastMode: fastMozMode,
                });
                if (wasmRes && wasmRes.bytes.byteLength >= 64) {
                  return wasmRes;
                }
              }
              return encodeOffscreenToJpeg(workingCanvas!, qVal, {
                grayscale: forceGray,
                crispChroma,
                fastMode: fastMozMode,
              });
            };

            let usedQ = imgQ;
            // Use 4:2:0 for embedded JPEGs; reserve 4:4:4 for lossless/Flate high quality!
            const useCrisp444 =
              passBudget === 0 && usedQ >= (isQualityDrivenSharp ? 0.84 : 0.88) && item.kind !== 'dct';
            let encoded = await encodeCurrentWorking(usedQ, useCrisp444);
            let jpgBytes = encoded.bytes;
            let encodedIsGray = encoded.isGrayscale;

            // Gentle outlier guard only when an image significantly blows past its soft ceiling
            const outlierMinQ = isSmallestTextPriority && item.isFullPageTextScan ? 0.3 : 0.24;
            if (imgTargetBytes > 0 && jpgBytes.byteLength > imgTargetBytes * 1.18 && usedQ > outlierMinQ + 0.02) {
              const ratioNeed = imgTargetBytes / jpgBytes.byteLength;
              const minOutlierDownRatio = isSmallestTextPriority && item.isFullPageTextScan ? 0.74 : 0.66;
              // Try Q reduction first without blurring dimensions unless overshoot is extreme (>2.2x)
              if (canScale && ratioNeed < 0.45 && Math.max(targetW, targetH) > (item.isFullPageTextScan ? 1080 : 640)) {
                const downRatio = Math.max(minOutlierDownRatio, Math.min(0.86, Math.sqrt(ratioNeed) * 0.96));
                const nextW = Math.max(64, Math.round(targetW * downRatio));
                const nextH = Math.max(64, Math.round(targetH * downRatio));
                const smallerCanvas = renderDownscaledOffscreen(
                  workingCanvas,
                  targetW,
                  targetH,
                  nextW,
                  nextH,
                  item.smaskRef ? null : '#ffffff'
                );
                releaseOffscreen(workingCanvas);
                workingCanvas = smallerCanvas;
                targetW = nextW;
                targetH = nextH;
                const sCtx = workingCanvas.getContext('2d', { willReadFrequently: true });
                workingRgba = sCtx ? sCtx.getImageData(0, 0, targetW, targetH).data : null;
                if (workingRgba && job.options.sharpenBoost !== false && !job.options.enhanceTextContrast) {
                  applySubtleDownscaleSharpenRgba(workingRgba, targetW, targetH, 0.1);
                }
                if (item.smaskRef && !item.smaskShared) smaskWillScale = true;
              }
              const retryQ = Math.max(outlierMinQ, Math.min(usedQ - 0.06, usedQ * Math.sqrt(ratioNeed) * 0.96));
              const retry1 = await encodeCurrentWorking(retryQ, false);
              if (retry1.bytes.byteLength < jpgBytes.byteLength) {
                jpgBytes = retry1.bytes;
                encodedIsGray = retry1.isGrayscale;
                usedQ = retryQ;
              }
            }

            // Gentle anti-bloat guard for forced grayscale/contrast: never drop below 0.54 Q (prevents fuzzy halos on crisp text!)
            if (
              (job.options.grayscale || job.options.enhanceTextContrast) &&
              jpgBytes.byteLength > item.currentSize * 1.12 &&
              usedQ > 0.62
            ) {
              const tighterQ = Math.max(0.54, usedQ - 0.1);
              const tighter = await encodeCurrentWorking(tighterQ, false);
              if (tighter.bytes.byteLength < jpgBytes.byteLength) {
                jpgBytes = tighter.bytes;
                encodedIsGray = tighter.isGrayscale;
                usedQ = tighterQ;
              }
            }

            // Normal Smart: test lossless 1-bit Flate on strictly bimodal B&W text scans (zero JPEG blur, 2x–4x smaller!)
            let isBit1Flate = false;
            if (
              isNormalSmart &&
              workingRgba &&
              !item.smaskRef &&
              !job.options.grayscale &&
              !job.options.enhanceTextContrast &&
              encodedIsGray &&
              jpgBytes.byteLength > 2048
            ) {
              const bit1 = await tryEncodePureText1BitFlateRgba(workingRgba, targetW, targetH);
              if (bit1 && bit1.byteLength < jpgBytes.byteLength * 0.94) {
                jpgBytes = bit1;
                isBit1Flate = true;
              }
            }

            // Avoid generational JPEG re-compression loss for tiny savings when not targeting a strict byte limit
            const minReplaceRatio = isNormalSmart
              ? isBit1Flate || item.kind !== 'dct' || scale < 0.94
                ? 0.985
                : 0.96
              : isQualityDrivenSharp
              ? item.kind !== 'dct' || scale < 0.94
                ? 0.96
                : 0.92
              : passBudget > 0 || item.kind !== 'dct'
              ? 0.97
              : 0.94;
            const shouldReplace =
              jpgBytes.byteLength < item.currentSize * minReplaceRatio ||
              Boolean(job.options.grayscale) ||
              Boolean(job.options.enhanceTextContrast);

            if (shouldReplace) {
              let stripOpaqueSmask = false;
              if (item.smaskRef && !item.smaskShared) {
                const smStatus = await downscalePairedSMaskInWorker(
                  pdfDoc,
                  item.smaskRef,
                  targetW,
                  targetH,
                  true
                );
                if (smStatus === 'stripped-opaque') {
                  stripOpaqueSmask = true;
                  item.smaskRef = null;
                } else if (smStatus === 'failed' && smaskWillScale) {
                  releaseOffscreen(workingCanvas);
                  workingCanvas = renderDownscaledOffscreen(srcObj, srcW, srcH, srcW, srcH, null);
                  targetW = srcW;
                  targetH = srcH;
                  const fallbackEnc = await encodeOffscreenToJpeg(workingCanvas, usedQ, {
                    grayscale: forceGray,
                    fastMode: fastMozMode,
                  });
                  jpgBytes = fallbackEnc.bytes;
                  encodedIsGray = fallbackEnc.isGrayscale;
                  if (jpgBytes.byteLength >= item.currentSize * 0.98 && !job.options.grayscale) {
                    bytesSpent += item.currentSize;
                    origProcessed += item.currentSize;
                    continue;
                  }
                }
              }

              const newDict = item.dict.clone(pdfDoc.context);
              newDict.set(PDFName.of('Type'), PDFName.of('XObject'));
              newDict.set(subtypeName, imageName);
              newDict.set(widthName, PDFNumber.of(targetW));
              newDict.set(heightName, PDFNumber.of(targetH));
              newDict.set(csName, isBit1Flate || encodedIsGray ? grayName : rgbName);
              newDict.set(bpcName, PDFNumber.of(isBit1Flate ? 1 : 8));
              newDict.set(filterName, isBit1Flate ? flateName : dctName);
              newDict.set(PDFName.of('Length'), PDFNumber.of(jpgBytes.byteLength));
              newDict.delete(decodeParmsName);
              newDict.delete(predictorName);
              newDict.delete(decodeName);
              newDict.delete(PDFName.of('Intent'));
              if (isBit1Flate) newDict.delete(PDFName.of('Interpolate'));
              if (stripOpaqueSmask) newDict.delete(smaskName);

              const replacedStream = PDFRawStream.of(newDict, jpgBytes);
              pdfDoc.context.assign(item.ref, replacedStream);
              item.stream = replacedStream;
              item.dict = newDict;
              item.kind = isBit1Flate ? 'flate' : 'dct';
              item.width = targetW;
              item.height = targetH;
              item.currentSize = jpgBytes.byteLength;

              optimized++;
              bytesSpent += jpgBytes.byteLength;
              qSum += usedQ;
            } else {
              // Even if parent JPEG stayed untouched, strip 100%-opaque dummy /SMask streams!
              if (item.smaskRef && !item.smaskShared) {
                const smStatus = await downscalePairedSMaskInWorker(pdfDoc, item.smaskRef, srcW, srcH, true);
                if (smStatus === 'stripped-opaque') {
                  item.dict.delete(smaskName);
                  item.smaskRef = null;
                  optimized++;
                }
              }
              bytesSpent += item.currentSize;
            }
            origProcessed += item.currentSize;
          } catch {
            bytesSpent += item.currentSize;
            origProcessed += item.currentSize;
          } finally {
            if (bmp) {
              try {
                bmp.close();
              } catch {
                // ignore
              }
            }
            releaseOffscreen(tempSrcCanvas);
            releaseOffscreen(workingCanvas);
          }
        }

        return { optimized, bytesSpent, qSum };
      };

      let optimizedImagesCount = 0;
      let totalQSum = 0;
      let totalQCount = 0;

      if (candidates.length > 0) {
        const pass1StartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const pass1 = await runWorkerImagePass(
          candidates,
          baseMaxEdge,
          baseTargetDpi,
          baseQ,
          totalImageBudget,
          20,
          56
        );
        optimizedImagesCount = pass1.optimized;
        totalQSum = pass1.qSum;
        totalQCount = pass1.optimized;

        const pass1ElapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - pass1StartMs;
        void pass1ElapsedMs;
        // Iterative Zero-Generation-Loss Refinement (up to 3 clean passes from pristine original streams):
        // Converges multi-page vector PDFs strictly inside Balanced (~50%), Smallest (10-20%), or Target MB
        // WITHOUT double-JPEG blur and WITHOUT ever rasterizing crisp vector text!
        let curTotalImgBytes = pass1.bytesSpent;
        let curEdge = baseMaxEdge;
        let curDpi = baseTargetDpi;
        let curQ = baseQ;

        const maxRefineRounds = isSmallestTextPriority && hasVisibleVectorText ? 4 : 3;
        for (let refineRound = 0; refineRound < maxRefineRounds; refineRound++) {
          const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - pass1StartMs;
          if (
            !hasTargetBudget ||
            elapsed >= 90000 ||
            nonImageOverheadBytes >= job.options.targetSizeBytes! * 0.96 ||
            curTotalImgBytes + nonImageOverheadBytes <= job.options.targetSizeBytes! * 1.005
          ) {
            break;
          }

          const refinablePool = isSmallestTextPriority
            ? candidates.filter((c) => !c.isWatermarkOrLogo)
            : candidates;
          if (refinablePool.length === 0) break;

          const sortedCurrent = [...refinablePool].sort((a, b) => b.currentSize - a.currentSize);
          const topHeavy: ImageCandidate[] = [];
          let heavyCurrent = 0;
          const overshoot = curTotalImgBytes + nonImageOverheadBytes - job.options.targetSizeBytes!;
          const minHeavyCoverage = Math.max(curTotalImgBytes * 0.82, overshoot * 2.8);
          for (const c of sortedCurrent) {
            if (topHeavy.length >= 260) break;
            topHeavy.push(c);
            heavyCurrent += c.currentSize;
            if (heavyCurrent >= minHeavyCoverage && topHeavy.length >= 20) break;
          }

          const restBytes = Math.max(0, curTotalImgBytes - heavyCurrent);
          const tightBudget = Math.max(
            6144,
            job.options.targetSizeBytes! - nonImageOverheadBytes - restBytes - 12288
          );
          if (tightBudget >= heavyCurrent) break;

          const neededRatio = Math.max(0.18, Math.min(0.95, tightBudget / Math.max(1, heavyCurrent)));
          const sqrtRatio = Math.sqrt(neededRatio);
          const isCrispDocTransformRefine = Boolean(job.options.grayscale || job.options.enhanceTextContrast);
          const minRefineEdge = isCrispDocTransformRefine
            ? 1850
            : isSmallestTextPriority
            ? hasVisibleVectorText
              ? 520
              : 800
            : 580;
          const minRefineDpi = isCrispDocTransformRefine
            ? 160
            : isSmallestTextPriority
            ? hasVisibleVectorText
              ? 58
              : 78
            : 72;
          const minRefineQ = isCrispDocTransformRefine
            ? 0.54
            : isSmallestTextPriority
            ? hasVisibleVectorText
              ? 0.24
              : 0.26
            : 0.26;

          // Prefer clean proportional DPI/Edge trim over extreme low-Q muddiness
          const nextEdge =
            neededRatio >= 0.82
              ? curEdge
              : Math.max(minRefineEdge, Math.round(curEdge * Math.min(0.94, sqrtRatio * 1.01)));
          const nextDpi =
            neededRatio >= 0.82
              ? curDpi
              : Math.max(minRefineDpi, Math.round(curDpi * Math.min(0.94, sqrtRatio * 1.01)));
          const nextQ = Math.max(
            minRefineQ,
            Math.min(curQ - 0.04, Number((curQ * sqrtRatio * 0.95).toFixed(2)))
          );
          if (
            (isCrispDocTransformRefine || (isSmallestTextPriority && !hasVisibleVectorText)) &&
            nextDpi >= curDpi &&
            nextQ >= curQ - 0.01
          ) {
            // Reached text-clarity floor cleanly — stop before hurting Hindi/English letter sharpness!
            break;
          }
          calibratedRatio = neededRatio;
          postProgress(
            id,
            72 + refineRound * 2,
            `Quality-first refinement pass ${refineRound + 2}: locking target size while keeping text razor-sharp...`
          );
          const refPass = await runWorkerImagePass(
            topHeavy,
            nextEdge,
            nextDpi,
            nextQ,
            tightBudget,
            72 + refineRound * 2,
            2,
            true // decode from pristine original stream -> ZERO JPEG-on-JPEG generation blur!
          );
          curTotalImgBytes = candidates.reduce((s, c) => s + c.currentSize, 0);
          curEdge = nextEdge;
          curDpi = nextDpi;
          curQ = nextQ;
          if (refPass.optimized > 0) {
            optimizedImagesCount = Math.max(optimizedImagesCount, refPass.optimized);
            totalQSum = refPass.qSum;
            totalQCount = refPass.optimized;
          } else {
            break;
          }
        }

        // Release all retained original stream references immediately so GC frees RAM before streaming output!
        for (let idx = 0; idx < candidates.length; idx++) {
          candidates[idx].origStream = null;
          candidates[idx].origDict = null;
        }
      }

      const appliedQuality = totalQCount > 0 ? Number((totalQSum / totalQCount).toFixed(2)) : 1;

      // Normal Smart Pillar 3 & 4: losslessly Flate-compress any remaining uncompressed font, content, or vector streams!
      if (isNormalSmart) {
        const objStmN = PDFName.of('ObjStm');
        const xrefN = PDFName.of('XRef');
        const typeN = PDFName.of('Type');
        const metadataN = PDFName.of('Metadata');
        const xmlSubN = PDFName.of('XML');
        const lengthN = PDFName.of('Length');
        const currObjects = pdfDoc.context.enumerateIndirectObjects();
        for (let oi = 0; oi < currObjects.length; oi++) {
          const [ref, obj] = currObjects[oi];
          if (!(obj instanceof PDFRawStream)) continue;
          const d = obj.dict;
          const st = d.get(typeN);
          const sub = d.get(subtypeName);
          if (st === objStmN || st === xrefN || sub === imageName) continue;
          if (job.options.stripMetadata && (st === metadataN || sub === xmlSubN)) {
            d.set(lengthN, PDFNumber.of(0));
            d.delete(filterName);
            pdfDoc.context.assign(ref, PDFRawStream.of(d, new Uint8Array(0)));
            continue;
          }
          if (d.get(filterName) !== undefined) continue;
          const rawLen = obj.contents.byteLength;
          if (rawLen < 512 || rawLen > 12 * 1024 * 1024) continue;
          const deflated = await deflateZlibBytes(obj.contents);
          if (deflated && deflated.byteLength < rawLen * 0.88) {
            d.set(filterName, flateName);
            d.set(lengthN, PDFNumber.of(deflated.byteLength));
            pdfDoc.context.assign(ref, PDFRawStream.of(d, deflated));
          }
          if (oi > 0 && oi % 120 === 0) await yieldWorker();
        }
      }

      if (streamOutputAsBlob) {
        postProgress(id, 82, 'Streaming large vector-optimized PDF to disk-backed Blob...');
        const indicesToWrite = pageIndices ?? Array.from({ length: totalPages }, (_, i) => i);
        const blob = await streamPdfDocToBlob(
          pdfDoc,
          indicesToWrite,
          {
            stripMetadata: job.options.stripMetadata,
            stripAnnotations: job.options.stripAnnotations,
          },
          (p, msg) => postProgress(id, p, msg)
        );
        self.postMessage({
          id,
          type: 'success',
          data: {
            blob,
            totalPages,
            processedPages,
            optimizedImagesCount,
            deduplicatedStreamsCount: dedupStats.deduplicatedCount,
            totalCandidateImageBytes,
            nonImageOverheadBytes,
            appliedQuality,
            hasVisibleVectorText,
            watermarkProtectedCount,
          } satisfies VectorCompressWorkerResult,
        } satisfies CompressWorkerResponse);
        return;
      }

      postProgress(id, 82, 'Saving optimized vector PDF streams...');
      const saved = await pdfDoc.save({
        useObjectStreams,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      const buffer = toTransferableBuffer(saved);
      self.postMessage(
        {
          id,
          type: 'success',
          data: {
            buffer,
            totalPages,
            processedPages,
            optimizedImagesCount,
            deduplicatedStreamsCount: dedupStats.deduplicatedCount,
            totalCandidateImageBytes,
            nonImageOverheadBytes,
            appliedQuality,
            hasVisibleVectorText,
            watermarkProtectedCount,
          } satisfies VectorCompressWorkerResult,
        } satisfies CompressWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    if (job.kind === 'streaming-repack-lossless') {
      postProgress(id, 15, 'Streaming lossless repack in dedicated Compress worker...');
      let rawBuf: ArrayBuffer | null = await job.file.arrayBuffer();
      const srcDoc = await PDFDocument.load(rawBuf, { ignoreEncryption: true, throwOnInvalidObject: false });
      rawBuf = null;

      const totalPages = srcDoc.getPageCount();
      if (totalPages === 0) throw new Error('PDF contains no readable pages.');

      const hasRange =
        job.options.pageRange &&
        job.options.pageRange.trim() &&
        job.options.pageRange.trim().toLowerCase() !== 'all';
      const selected1Based = hasRange
        ? parsePageRangeList(job.options.pageRange, totalPages)
        : Array.from({ length: totalPages }, (_, i) => i + 1);
      const pageIndices = selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < totalPages);
      if (pageIndices.length === 0) throw new Error('No valid pages found in specified range.');

      const blob = await streamPdfDocToBlob(
        srcDoc,
        pageIndices,
        {
          stripMetadata: job.options.stripMetadata,
          stripAnnotations: job.options.stripAnnotations,
        },
        (p, msg) => postProgress(id, p, msg)
      );

      self.postMessage({
        id,
        type: 'success',
        data: {
          blob,
          totalPages,
          processedPages: pageIndices.length,
        },
      } satisfies CompressWorkerResponse);
      return;
    }

    if (job.kind === 'compress-lossless') {
      postProgress(id, 20, 'Deduplicating & compressing PDF streams in dedicated Compress worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const srcDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const totalPages = srcDoc.getPageCount();
      const hasRange =
        job.options.pageRange &&
        job.options.pageRange.trim() &&
        job.options.pageRange.trim().toLowerCase() !== 'all';
      const selected = hasRange ? parsePageRangeList(job.options.pageRange, totalPages) : undefined;
      const pageIndices =
        selected && selected.length > 0 && selected.length < totalPages
          ? selected.map((p) => p - 1)
          : null;

      let outDoc: PDFDocument;
      if (pageIndices) {
        outDoc = await PDFDocument.create();
        for (let i = 0; i < pageIndices.length; i += 25) {
          const copied = await outDoc.copyPages(srcDoc, pageIndices.slice(i, i + 25));
          copied.forEach((p) => outDoc.addPage(p));
          await yieldWorker();
        }
      } else {
        outDoc = srcDoc;
      }

      await stripBloatAndDeduplicateWorker(outDoc, {
        stripMetadata: job.options.stripMetadata,
        stripAnnotations: job.options.stripAnnotations,
      });

      postProgress(id, 78, 'Writing optimized object streams...');
      const saved = await outDoc.save({
        useObjectStreams: job.file.size <= 80 * 1024 * 1024,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      const buffer = toTransferableBuffer(saved);
      self.postMessage(
        {
          id,
          type: 'success',
          data: {
            buffer,
            totalPages,
            processedPages: pageIndices ? pageIndices.length : totalPages,
          },
        } satisfies CompressWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    throw new Error('Unsupported compress worker job.');
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Dedicated Compress worker failed.',
    } satisfies CompressWorkerResponse);
  }
};
