/// <reference lib="webworker" />
/**
 * Ultra-Scale Direct — Hardware-Accelerated & MozJPEG Parallel Image Worker
 * (100% Isolated from Compress by Part v2)
 *
 * Designed for 10 GB+ PDFs and up to 1,000,000 pages with adaptive RAM safety:
 *  - Zero pdf-lib, zero pdf.js (<5 ms boot, ~3 MB base RAM per worker).
 *  - Persistent OffscreenCanvas reuse per worker to prevent GC pauses across 100k+ images.
 *  - Balanced / Max Quality: Hardware GPU/Skia OffscreenCanvas + createImageBitmap pre-resize
 *    for peak MB/s throughput and #1 visual crispness.
 *  - Smallest (10-20%) / Extreme (10-15%): MozJPEG WASM (trellis + MS-SSIM quant table).
 *  - Crisp Grayscale / Black & White: Dedicated raw-RGB -> cleanDocumentPaperRgba ->
 *    halo-free downscale sharpen -> true 1-channel /DeviceGray MozJPEG pipeline.
 */

import {
  encodeRgbaWithMozJpegWasm,
  cleanDocumentPaperRgba,
  applySubtleDownscaleSharpenRgba,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

export type UltraImageStreamKind = 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'flate' | 'raw';
export type UltraImageColorType = 'rgb' | 'gray' | 'cmyk' | 'indexed';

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
  sharpenBoost?: boolean;
  originalBytes: number;
  /** Low-RAM mobile cap on worker pixel buffer to prevent OOM */
  maxPixelBudget?: number;
}

export interface UltraImageCalibrateProfile {
  quality: number;
  maxDimPx: number;
  scaleFactor?: number;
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
  sharpenBoost?: boolean;
  maxPixelBudget?: number;
  profiles: UltraImageCalibrateProfile[];
}

export type UltraImageWorkerRequest = UltraImageTranscodeJob | UltraImageCalibrateJob;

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

export type UltraImageWorkerResponse = UltraImageTranscodeReply | UltraImageCalibrateReply;

const ctxSelf: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

// Persistent canvases per worker (1 GPU canvas + 1 CPU pixel-read canvas)
let gpuCanvas: OffscreenCanvas | null = null;
let gpuCtx: OffscreenCanvasRenderingContext2D | null = null;
let cpuCanvas: OffscreenCanvas | null = null;
let cpuCtx: OffscreenCanvasRenderingContext2D | null = null;

function getCanvas(
  w: number,
  h: number,
  forPixelRead: boolean
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (forPixelRead) {
    if (!cpuCanvas) {
      cpuCanvas = new OffscreenCanvas(w, h);
      cpuCtx = cpuCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    } else {
      if (cpuCanvas.width !== w) cpuCanvas.width = w;
      if (cpuCanvas.height !== h) cpuCanvas.height = h;
      if (!cpuCtx) cpuCtx = cpuCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    }
    return cpuCtx ? { canvas: cpuCanvas, ctx: cpuCtx } : null;
  }

  if (!gpuCanvas) {
    gpuCanvas = new OffscreenCanvas(w, h);
    gpuCtx = gpuCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  } else {
    if (gpuCanvas.width !== w) gpuCanvas.width = w;
    if (gpuCanvas.height !== h) gpuCanvas.height = h;
    if (!gpuCtx) gpuCtx = gpuCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  }
  return gpuCtx ? { canvas: gpuCanvas, ctx: gpuCtx } : null;
}

function trimOversizedCanvases(limitPx: number): void {
  const cap = Math.max(1_800_000, limitPx);
  if (gpuCanvas && gpuCanvas.width * gpuCanvas.height > cap) {
    gpuCanvas.width = 1;
    gpuCanvas.height = 1;
  }
  if (cpuCanvas && cpuCanvas.width * cpuCanvas.height > cap) {
    cpuCanvas.width = 1;
    cpuCanvas.height = 1;
  }
}

async function readJobBytes(job: UltraImageTranscodeJob | UltraImageCalibrateJob): Promise<Uint8Array> {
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
  const run = async (format: 'deflate' | 'deflate-raw', input: Uint8Array): Promise<Uint8Array> => {
    const part: Uint8Array =
      input.byteOffset === 0 &&
      input.byteLength === input.buffer.byteLength &&
      input.buffer instanceof ArrayBuffer
        ? input
        : input.slice();
    const stream = new Blob([part as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  };
  try {
    return await run('deflate', raw);
  } catch {
    let trimmedEnd = raw.length;
    while (
      trimmedEnd > 2 &&
      (raw[trimmedEnd - 1] === 0x0a ||
        raw[trimmedEnd - 1] === 0x0d ||
        raw[trimmedEnd - 1] === 0x20 ||
        raw[trimmedEnd - 1] === 0x00)
    ) {
      trimmedEnd--;
    }
    if (trimmedEnd < raw.length) {
      try {
        return await run('deflate', raw.subarray(0, trimmedEnd));
      } catch {
        // continue to deflate-raw fallback
      }
    }
    const stripped = raw.length > 2 && (raw[0] & 0x0f) === 8 ? raw.subarray(2, trimmedEnd) : raw.subarray(0, trimmedEnd);
    return await run('deflate-raw', stripped);
  }
}

function unapplyPredictor(
  data: Uint8Array,
  predictor: number,
  colors: number,
  columns: number
): Uint8Array {
  if (predictor <= 1) return data;
  const bpp = Math.max(1, colors);
  const rowBytes = columns * bpp;
  if (rowBytes <= 0) return data;

  if (predictor === 2) {
    const out = new Uint8Array(data.length);
    const rows = Math.floor(data.length / rowBytes);
    for (let r = 0; r < rows; r++) {
      const base = r * rowBytes;
      for (let i = 0; i < bpp && base + i < data.length; i++) out[base + i] = data[base + i];
      for (let i = bpp; i < rowBytes; i++) out[base + i] = (data[base + i] + out[base + i - bpp]) & 0xff;
    }
    return out;
  }

  if (predictor >= 10 && predictor <= 15) {
    const stride = rowBytes + 1;
    const rows = Math.floor(data.length / stride);
    if (rows <= 0) return data;
    const out = new Uint8Array(rows * rowBytes);
    for (let r = 0; r < rows; r++) {
      const srcOff = r * stride;
      const dstOff = r * rowBytes;
      const filter = data[srcOff];
      const prevOff = (r - 1) * rowBytes;
      if (filter === 0) {
        out.set(data.subarray(srcOff + 1, srcOff + 1 + rowBytes), dstOff);
      } else if (filter === 1) {
        for (let i = 0; i < rowBytes; i++) {
          const left = i >= bpp ? out[dstOff + i - bpp] : 0;
          out[dstOff + i] = (data[srcOff + 1 + i] + left) & 0xff;
        }
      } else if (filter === 2) {
        for (let i = 0; i < rowBytes; i++) {
          const up = r > 0 ? out[prevOff + i] : 0;
          out[dstOff + i] = (data[srcOff + 1 + i] + up) & 0xff;
        }
      } else if (filter === 3) {
        for (let i = 0; i < rowBytes; i++) {
          const left = i >= bpp ? out[dstOff + i - bpp] : 0;
          const up = r > 0 ? out[prevOff + i] : 0;
          out[dstOff + i] = (data[srcOff + 1 + i] + ((left + up) >>> 1)) & 0xff;
        }
      } else if (filter === 4) {
        for (let i = 0; i < rowBytes; i++) {
          const a = i >= bpp ? out[dstOff + i - bpp] : 0;
          const b = r > 0 ? out[prevOff + i] : 0;
          const c = r > 0 && i >= bpp ? out[prevOff + i - bpp] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          out[dstOff + i] = (data[srcOff + 1 + i] + pr) & 0xff;
        }
      } else {
        out.set(data.subarray(srcOff + 1, srcOff + 1 + rowBytes), dstOff);
      }
    }
    return out;
  }
  return data;
}

function decodeAscii85(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil((raw.length * 4) / 5) + 8);
  let outPos = 0;
  let tuple = 0;
  let count = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b <= 32) continue;
    if (b === 126) break;
    if (b === 122 && count === 0) {
      out[outPos++] = 0;
      out[outPos++] = 0;
      out[outPos++] = 0;
      out[outPos++] = 0;
      continue;
    }
    if (b < 33 || b > 117) continue;
    tuple = tuple * 85 + (b - 33);
    count++;
    if (count === 5) {
      out[outPos++] = (tuple >>> 24) & 0xff;
      out[outPos++] = (tuple >>> 16) & 0xff;
      out[outPos++] = (tuple >>> 8) & 0xff;
      out[outPos++] = tuple & 0xff;
      tuple = 0;
      count = 0;
    }
  }
  if (count > 1) {
    for (let k = count; k < 5; k++) tuple = tuple * 85 + 84;
    for (let k = 0; k < count - 1; k++) out[outPos++] = (tuple >>> (24 - k * 8)) & 0xff;
  }
  return out.subarray(0, outPos);
}

function decodeAsciiHex(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(raw.length / 2) + 2);
  let outPos = 0;
  let hi = -1;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b === 62) break;
    let nib = -1;
    if (b >= 48 && b <= 57) nib = b - 48;
    else if (b >= 65 && b <= 70) nib = b - 55;
    else if (b >= 97 && b <= 102) nib = b - 87;
    else continue;
    if (hi < 0) hi = nib;
    else {
      out[outPos++] = (hi << 4) | nib;
      hi = -1;
    }
  }
  if (hi >= 0) out[outPos++] = hi << 4;
  return out.subarray(0, outPos);
}

function packRawPixelsToImageData(
  pixels: Uint8Array,
  w: number,
  h: number,
  colorType: UltraImageColorType,
  bpc = 8,
  palette?: Uint8Array,
  paletteBase: 'rgb' | 'gray' = 'rgb'
): ImageData | null {
  const totalPx = w * h;
  if (totalPx <= 0 || totalPx > 32_000_000) return null;
  const rgba = new Uint8ClampedArray(totalPx * 4);

  if (colorType === 'indexed') {
    if (!palette || palette.length === 0) return null;
    const stride = paletteBase === 'gray' ? 1 : 3;
    const maxEntry = Math.max(0, Math.floor(palette.length / stride) - 1);
    const rowBytes = Math.ceil((w * bpc) / 8);
    if (pixels.length < rowBytes * h) return null;
    let d = 0;
    for (let y = 0; y < h; y++) {
      const rowStart = y * rowBytes;
      if (bpc === 8) {
        for (let x = 0; x < w; x++) {
          const idx = Math.min(maxEntry, pixels[rowStart + x]) * stride;
          if (stride === 1) {
            const g = palette[idx];
            rgba[d] = g;
            rgba[d + 1] = g;
            rgba[d + 2] = g;
          } else {
            rgba[d] = palette[idx];
            rgba[d + 1] = palette[idx + 1];
            rgba[d + 2] = palette[idx + 2];
          }
          rgba[d + 3] = 255;
          d += 4;
        }
      } else if (bpc === 4 || bpc === 2) {
        const mask = (1 << bpc) - 1;
        const perByte = 8 / bpc;
        for (let x = 0; x < w; x++) {
          const byteVal = pixels[rowStart + (x >>> (bpc === 4 ? 1 : 2))];
          const shift = 8 - bpc - (x % perByte) * bpc;
          const idx = Math.min(maxEntry, (byteVal >>> shift) & mask) * stride;
          if (stride === 1) {
            const g = palette[idx];
            rgba[d] = g;
            rgba[d + 1] = g;
            rgba[d + 2] = g;
          } else {
            rgba[d] = palette[idx];
            rgba[d + 1] = palette[idx + 1];
            rgba[d + 2] = palette[idx + 2];
          }
          rgba[d + 3] = 255;
          d += 4;
        }
      } else {
        return null;
      }
    }
    return new ImageData(rgba, w, h);
  }

  if (colorType === 'rgb') {
    if (bpc !== 8 || pixels.length < totalPx * 3) return null;
    let s = 0;
    let d = 0;
    for (let i = 0; i < totalPx; i++) {
      rgba[d] = pixels[s];
      rgba[d + 1] = pixels[s + 1];
      rgba[d + 2] = pixels[s + 2];
      rgba[d + 3] = 255;
      s += 3;
      d += 4;
    }
    return new ImageData(rgba, w, h);
  }

  if (colorType === 'gray') {
    if (bpc === 8) {
      if (pixels.length < totalPx) return null;
      let d = 0;
      for (let i = 0; i < totalPx; i++) {
        const g = pixels[i];
        rgba[d] = g;
        rgba[d + 1] = g;
        rgba[d + 2] = g;
        rgba[d + 3] = 255;
        d += 4;
      }
      return new ImageData(rgba, w, h);
    }
    if (bpc === 4 || bpc === 2) {
      const rowBytes = Math.ceil((w * bpc) / 8);
      if (pixels.length < rowBytes * h) return null;
      const mask = (1 << bpc) - 1;
      const perByte = 8 / bpc;
      const scale = Math.round(255 / mask);
      let d = 0;
      for (let y = 0; y < h; y++) {
        const rowStart = y * rowBytes;
        for (let x = 0; x < w; x++) {
          const byteVal = pixels[rowStart + (x >>> (bpc === 4 ? 1 : 2))];
          const shift = 8 - bpc - (x % perByte) * bpc;
          const g = ((byteVal >>> shift) & mask) * scale;
          rgba[d] = g;
          rgba[d + 1] = g;
          rgba[d + 2] = g;
          rgba[d + 3] = 255;
          d += 4;
        }
      }
      return new ImageData(rgba, w, h);
    }
    return null;
  }

  if (colorType === 'cmyk') {
    if (bpc !== 8 || pixels.length < totalPx * 4) return null;
    let s = 0;
    let d = 0;
    for (let i = 0; i < totalPx; i++) {
      const c = pixels[s] / 255;
      const m = pixels[s + 1] / 255;
      const y = pixels[s + 2] / 255;
      const k = pixels[s + 3] / 255;
      const invK = 1 - k;
      rgba[d] = Math.round(255 * (1 - c) * invK);
      rgba[d + 1] = Math.round(255 * (1 - m) * invK);
      rgba[d + 2] = Math.round(255 * (1 - y) * invK);
      rgba[d + 3] = 255;
      s += 4;
      d += 4;
    }
    return new ImageData(rgba, w, h);
  }

  return null;
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  maxDimPx: number,
  scaleFactor = 1,
  maxPixelBudget = 4_500_000
): { outW: number; outH: number } {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const maxSide = Math.max(safeW, safeH);

  let scale = Math.max(0.18, Math.min(1, Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1));
  if (maxDimPx > 0 && maxSide > maxDimPx) {
    scale = Math.min(scale, maxDimPx / maxSide);
  }

  // Protect medium-resolution text pages (640-1850 px longest side) from harsh scaleFactor shrinkage
  if (maxSide >= 640 && maxSide <= 1850) {
    const readableTargetPx =
      maxDimPx > 0
        ? Math.max(Math.min(720, maxDimPx), Math.round(maxDimPx * 0.85))
        : 720;
    const medFloor = Math.min(maxSide, readableTargetPx);
    if (maxSide * scale < medFloor) {
      scale = Math.min(1, medFloor / maxSide);
    }
  }

  const projectedPx = safeW * scale * (safeH * scale);
  if (maxPixelBudget > 0 && projectedPx > maxPixelBudget) {
    scale *= Math.sqrt(maxPixelBudget / projectedPx);
  }
  if (scale >= 0.995) {
    return { outW: safeW, outH: safeH };
  }

  const minSafeLongest = maxSide >= 480 ? 280 : Math.min(maxSide, 160);
  if (maxSide * scale < minSafeLongest) {
    scale = Math.min(1, minSafeLongest / maxSide);
  }

  return {
    outW: Math.max(16, Math.round(safeW * scale)),
    outH: Math.max(16, Math.round(safeH * scale)),
  };
}

function buildFilterString(
  grayscale: boolean,
  enhanceTextContrast: boolean,
  quality: number
): string {
  if (grayscale && enhanceTextContrast) return 'grayscale(100%) contrast(128%) brightness(104%)';
  if (grayscale) return quality <= 0.3 ? 'grayscale(100%) contrast(110%)' : 'grayscale(100%)';
  if (enhanceTextContrast) return 'contrast(122%) brightness(103%)';
  if (quality <= 0.28) return 'contrast(107%) brightness(101%)';
  return 'none';
}

async function decodeToBitmap(
  rawBytes: Uint8Array,
  streamKind: UltraImageStreamKind,
  srcWidth: number,
  srcHeight: number,
  colorType: UltraImageColorType,
  bpc?: number,
  palette?: Uint8Array,
  paletteBase?: 'rgb' | 'gray',
  predictor?: number,
  predictorColors?: number,
  predictorColumns?: number,
  hintTargetW?: number,
  hintTargetH?: number
): Promise<ImageBitmap | null> {
  if (
    streamKind === 'dct' ||
    streamKind === 'flate-dct' ||
    streamKind === 'a85-dct' ||
    streamKind === 'ahex-dct'
  ) {
    const jpegBytes =
      streamKind === 'flate-dct'
        ? await inflateNative(rawBytes)
        : streamKind === 'a85-dct'
          ? decodeAscii85(rawBytes)
          : streamKind === 'ahex-dct'
            ? decodeAsciiHex(rawBytes)
            : rawBytes;
    const blob = new Blob([jpegBytes as unknown as BlobPart], { type: 'image/jpeg' });
    if (hintTargetW && hintTargetH && (hintTargetW < srcWidth || hintTargetH < srcHeight)) {
      try {
        return await createImageBitmap(blob, {
          resizeWidth: hintTargetW,
          resizeHeight: hintTargetH,
          resizeQuality: 'high',
        });
      } catch {
        // Fallback to standard decode
      }
    }
    return await createImageBitmap(blob);
  }

  const pixelBytes = streamKind === 'flate' ? await inflateNative(rawBytes) : rawBytes;
  const channels = colorType === 'gray' || colorType === 'indexed' ? 1 : colorType === 'cmyk' ? 4 : 3;
  const finalPixels =
    predictor && predictor > 1
      ? unapplyPredictor(pixelBytes, predictor, predictorColors || channels, predictorColumns || srcWidth)
      : pixelBytes;

  const imgData = packRawPixelsToImageData(
    finalPixels,
    srcWidth,
    srcHeight,
    colorType,
    bpc || 8,
    palette,
    paletteBase || 'rgb'
  );
  if (!imgData) return null;
  if (hintTargetW && hintTargetH && (hintTargetW < srcWidth || hintTargetH < srcHeight)) {
    try {
      return await createImageBitmap(imgData, {
        resizeWidth: hintTargetW,
        resizeHeight: hintTargetH,
        resizeQuality: 'high',
      });
    } catch {
      // Fallback
    }
  }
  return await createImageBitmap(imgData);
}

async function encodeBitmapToJpeg(
  bmp: ImageBitmap,
  outW: number,
  outH: number,
  quality: number,
  grayscale: boolean,
  enhanceTextContrast: boolean,
  useMozJpeg: boolean,
  crispGrayscalePipeline: boolean,
  wasDownscaled: boolean,
  sharpenBoost: boolean,
  maxPixelBudget: number
): Promise<{ buffer: ArrayBuffer; colorSpace: 'DeviceRGB' | 'DeviceGray' } | null> {
  const canTryMoz =
    (useMozJpeg || crispGrayscalePipeline) &&
    outW * outH <= Math.max(2_400_000, maxPixelBudget);
  const surface = getCanvas(outW, outH, canTryMoz);
  if (!surface) return null;
  const { canvas, ctx } = surface;

  ctx.save();
  ctx.filter = 'none';
  const sameSize = bmp.width === outW && bmp.height === outH;
  ctx.imageSmoothingEnabled = !sameSize;
  if (!sameSize) {
    ctx.imageSmoothingQuality = 'high';
  }

  if (!crispGrayscalePipeline) {
    const filter = buildFilterString(grayscale, enhanceTextContrast, quality);
    if (filter !== 'none') {
      try {
        ctx.filter = filter;
      } catch {
        // ignore if unsupported
      }
    }
  }
  ctx.drawImage(bmp, 0, 0, outW, outH);
  ctx.restore();

  if (canTryMoz) {
    try {
      const imgData = ctx.getImageData(0, 0, outW, outH);
      if (crispGrayscalePipeline) {
        cleanDocumentPaperRgba(imgData.data, {
          grayscale: true,
          enhanceTextContrast,
          cleanPaperBackground: true,
        });
        if (wasDownscaled || quality <= 0.65 || sharpenBoost) {
          applySubtleDownscaleSharpenRgba(
            imgData.data,
            outW,
            outH,
            enhanceTextContrast ? 0.16 : 0.24
          );
        }
      } else if (sharpenBoost && wasDownscaled) {
        applySubtleDownscaleSharpenRgba(imgData.data, outW, outH, 0.18);
      }

      const moz = await encodeRgbaWithMozJpegWasm(imgData.data, outW, outH, {
        quality: Math.max(0.10, Math.min(0.92, quality)),
        grayscale: crispGrayscalePipeline || grayscale,
        ultraFast: true,
      });
      if (moz && moz.bytes.byteLength > 0) {
        trimOversizedCanvases(maxPixelBudget);
        const buf = moz.bytes.buffer.slice(
          moz.bytes.byteOffset,
          moz.bytes.byteOffset + moz.bytes.byteLength
        ) as ArrayBuffer;
        return {
          buffer: buf,
          colorSpace: moz.isGrayscale ? 'DeviceGray' : 'DeviceRGB',
        };
      }
      if (crispGrayscalePipeline) {
        ctx.putImageData(imgData, 0, 0);
      }
    } catch {
      // Fallback to hardware OffscreenCanvas JPEG
    }
  }

  const q = Math.max(0.08, Math.min(0.95, quality));
  const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
  const ab = await outBlob.arrayBuffer();
  trimOversizedCanvases(maxPixelBudget);
  return { buffer: ab, colorSpace: 'DeviceRGB' };
}

async function handleTranscode(job: UltraImageTranscodeJob): Promise<void> {
  let bmp: ImageBitmap | null = null;
  try {
    const rawBytes = await readJobBytes(job);
    if (rawBytes.length === 0) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies UltraImageTranscodeReply);
      return;
    }

    const pxCap = job.maxPixelBudget ?? 4_500_000;
    const { outW, outH } = computeTargetDimensions(
      job.srcWidth,
      job.srcHeight,
      job.maxDimPx,
      job.scaleFactor ?? 1,
      pxCap
    );

    bmp = await decodeToBitmap(
      rawBytes,
      job.streamKind,
      job.srcWidth,
      job.srcHeight,
      job.colorType,
      job.bitsPerComponent,
      job.palette,
      job.paletteBase,
      job.predictor,
      job.predictorColors,
      job.predictorColumns,
      outW,
      outH
    );
    if (!bmp) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies UltraImageTranscodeReply);
      return;
    }

    const wasDownscaled = outW < job.srcWidth || outH < job.srcHeight;
    const encoded = await encodeBitmapToJpeg(
      bmp,
      outW,
      outH,
      job.quality,
      job.grayscale || job.colorType === 'gray',
      job.enhanceTextContrast,
      Boolean(job.useMozJpeg),
      Boolean(job.grayscale),
      wasDownscaled,
      Boolean(job.sharpenBoost),
      pxCap
    );

    if (!encoded || encoded.buffer.byteLength === 0) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies UltraImageTranscodeReply);
      return;
    }

    const hasVisualTransform = job.grayscale || job.enhanceTextContrast;
    if (!hasVisualTransform && job.originalBytes > 0 && encoded.buffer.byteLength >= job.originalBytes * 0.97) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: true, skipped: true } satisfies UltraImageTranscodeReply);
      return;
    }

    const reply: UltraImageTranscodeReply = {
      kind: 'transcode',
      id: job.id,
      ok: true,
      jpgBuffer: encoded.buffer,
      outWidth: outW,
      outHeight: outH,
      outColorSpace: encoded.colorSpace,
    };
    ctxSelf.postMessage(reply, [encoded.buffer]);
  } catch {
    ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies UltraImageTranscodeReply);
  } finally {
    if (bmp) {
      try {
        bmp.close();
      } catch {
        // ignore
      }
    }
  }
}

async function handleCalibrate(job: UltraImageCalibrateJob): Promise<void> {
  let bmp: ImageBitmap | null = null;
  try {
    const rawBytes = await readJobBytes(job);
    if (rawBytes.length === 0) {
      ctxSelf.postMessage({
        kind: 'calibrate',
        id: job.id,
        ok: false,
        sizes: job.profiles.map(() => 0),
      } satisfies UltraImageCalibrateReply);
      return;
    }

    const pxCap = job.maxPixelBudget ?? 4_500_000;
    const maxRequestedDim = job.profiles.reduce((m, p) => Math.max(m, p.maxDimPx || 0), 0);
    const baseTarget = computeTargetDimensions(
      job.srcWidth,
      job.srcHeight,
      maxRequestedDim > 0 ? maxRequestedDim : 2600,
      1,
      pxCap
    );

    bmp = await decodeToBitmap(
      rawBytes,
      job.streamKind,
      job.srcWidth,
      job.srcHeight,
      job.colorType,
      job.bitsPerComponent,
      job.palette,
      job.paletteBase,
      job.predictor,
      job.predictorColors,
      job.predictorColumns,
      baseTarget.outW,
      baseTarget.outH
    );

    if (!bmp) {
      ctxSelf.postMessage({
        kind: 'calibrate',
        id: job.id,
        ok: false,
        sizes: job.profiles.map(() => 0),
      } satisfies UltraImageCalibrateReply);
      return;
    }

    const sizes: number[] = [];
    for (const prof of job.profiles) {
      const { outW, outH } = computeTargetDimensions(
        job.srcWidth,
        job.srcHeight,
        prof.maxDimPx,
        prof.scaleFactor ?? 1,
        pxCap
      );
      const wasDownscaled = outW < job.srcWidth || outH < job.srcHeight;
      const encoded = await encodeBitmapToJpeg(
        bmp,
        outW,
        outH,
        prof.quality,
        job.grayscale || job.colorType === 'gray',
        job.enhanceTextContrast,
        Boolean(job.useMozJpeg),
        Boolean(job.grayscale),
        wasDownscaled,
        Boolean(job.sharpenBoost),
        pxCap
      );
      sizes.push(encoded ? encoded.buffer.byteLength : 0);
    }

    ctxSelf.postMessage({
      kind: 'calibrate',
      id: job.id,
      ok: true,
      sizes,
    } satisfies UltraImageCalibrateReply);
  } catch {
    ctxSelf.postMessage({
      kind: 'calibrate',
      id: job.id,
      ok: false,
      sizes: job.profiles.map(() => 0),
    } satisfies UltraImageCalibrateReply);
  } finally {
    if (bmp) {
      try {
        bmp.close();
      } catch {
        // ignore
      }
    }
  }
}

ctxSelf.onmessage = (ev: MessageEvent<UltraImageWorkerRequest>) => {
  const job = ev.data;
  if (!job) return;
  if (job.kind === 'transcode') {
    void handleTranscode(job);
  } else if (job.kind === 'calibrate') {
    void handleCalibrate(job);
  }
};
