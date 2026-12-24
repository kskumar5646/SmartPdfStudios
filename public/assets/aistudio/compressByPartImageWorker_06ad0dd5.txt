/// <reference lib="webworker" />
/**
 * LOCKED PRODUCTION WORKER — DO NOT MODIFY UNLESS EXPLICITLY REQUESTED FOR COMPRESS BY PART
 * Locked Spec: src/utilities/processors/heavyEngines/COMPRESS_BY_PART_LOCKED_SPEC.md | Guard: scripts/verifyCompressByPartGuard.mjs
 *
 * Brand-New Compress by Part — Ultra-Light Parallel Image Worker
 *
 * Design principles:
 *  - ZERO pdf-lib, ZERO pdf.js, ZERO static WASM (<8 ms boot, ~3 MB RAM/worker).
 *  - Hardware-accelerated decode (`createImageBitmap`), native C++ zlib inflate
 *    (`DecompressionStream`), GPU/Skia `OffscreenCanvas` scaling + filters, and
 *    hardware JPEG encoding (`convertToBlob('image/jpeg', q)`).
 *  - Reuses a single persistent OffscreenCanvas per worker to eliminate GC churn
 *    across 10,000+ images on 4 GB RAM phones and tablets.
 *  - Supports zero-copy direct `File.slice()` reads inside the worker as well as
 *    transferred `ArrayBuffer` payloads from a sequential read-ahead reader.
 */

import {
  encodeRgbaWithMozJpegWasm,
  cleanDocumentPaperRgba,
  applySubtleDownscaleSharpenRgba,
} from '../../utilities/processors/heavyEngines/compressJpegWasm';

export type PartImageStreamKind = 'dct' | 'flate-dct' | 'a85-dct' | 'ahex-dct' | 'flate' | 'raw';
export type PartImageColorType = 'rgb' | 'gray' | 'cmyk' | 'indexed';

export interface PartImageTranscodeJob {
  kind: 'transcode';
  id: number;
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  streamKind: PartImageStreamKind;
  srcWidth: number;
  srcHeight: number;
  colorType: PartImageColorType;
  bitsPerComponent?: number;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  quality: number;
  maxDimPx: number;
  scaleFactor?: number;
  /** Use MozJPEG WASM (trellis + MS-SSIM quant table + true 1-channel DeviceGray) for Smallest/Extreme sharpness */
  useMozJpeg?: boolean;
  grayscale: boolean;
  enhanceTextContrast: boolean;
  /** Keep original if transcoded size >= originalSize * keepThreshold (unless visual transform requested) */
  originalBytes: number;
}

export interface PartImageCalibrateProfile {
  quality: number;
  maxDimPx: number;
  scaleFactor?: number;
}

export interface PartImageCalibrateJob {
  kind: 'calibrate';
  id: number;
  rawBuffer?: ArrayBuffer;
  sourceFile?: File;
  fileStart?: number;
  fileLen?: number;
  streamKind: PartImageStreamKind;
  srcWidth: number;
  srcHeight: number;
  colorType: PartImageColorType;
  bitsPerComponent?: number;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  useMozJpeg?: boolean;
  grayscale: boolean;
  enhanceTextContrast: boolean;
  profiles: PartImageCalibrateProfile[];
}

export type PartImageWorkerRequest = PartImageTranscodeJob | PartImageCalibrateJob;

export interface PartImageTranscodeReply {
  kind: 'transcode';
  id: number;
  ok: boolean;
  skipped?: boolean;
  jpgBuffer?: ArrayBuffer;
  outWidth?: number;
  outHeight?: number;
  outColorSpace?: 'DeviceRGB' | 'DeviceGray';
}

export interface PartImageCalibrateReply {
  kind: 'calibrate';
  id: number;
  ok: boolean;
  sizes: number[];
}

export type PartImageWorkerResponse = PartImageTranscodeReply | PartImageCalibrateReply;

const ctxSelf: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

// Persistent canvases per worker:
// - GPU-accelerated canvas for hardware OffscreenCanvas.convertToBlob (Balanced / Max Quality)
// - CPU-backed `willReadFrequently` canvas for ultra-fast getImageData -> MozJPEG WASM (Smallest / Extreme)
let workCanvas: OffscreenCanvas | null = null;
let workCtx: OffscreenCanvasRenderingContext2D | null = null;
let mozCanvas: OffscreenCanvas | null = null;
let mozCtx: OffscreenCanvasRenderingContext2D | null = null;

function getCanvas(
  w: number,
  h: number,
  forPixelRead = false
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (forPixelRead) {
    if (!mozCanvas) {
      mozCanvas = new OffscreenCanvas(w, h);
      mozCtx = mozCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    } else {
      if (mozCanvas.width !== w) mozCanvas.width = w;
      if (mozCanvas.height !== h) mozCanvas.height = h;
      if (!mozCtx) {
        mozCtx = mozCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
      }
    }
    if (!mozCtx) return null;
    return { canvas: mozCanvas, ctx: mozCtx };
  }

  if (!workCanvas) {
    workCanvas = new OffscreenCanvas(w, h);
    workCtx = workCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
  } else {
    if (workCanvas.width !== w) workCanvas.width = w;
    if (workCanvas.height !== h) workCanvas.height = h;
    if (!workCtx) {
      workCtx = workCanvas.getContext('2d', { alpha: false, willReadFrequently: false });
    }
  }
  if (!workCtx) return null;
  return { canvas: workCanvas, ctx: workCtx };
}

function trimCanvasIfOversized(): void {
  if (workCanvas && workCanvas.width * workCanvas.height > 4_000_000) {
    workCanvas.width = 1;
    workCanvas.height = 1;
  }
  if (mozCanvas && mozCanvas.width * mozCanvas.height > 4_000_000) {
    mozCanvas.width = 1;
    mozCanvas.height = 1;
  }
}

async function readJobBytes(job: PartImageTranscodeJob | PartImageCalibrateJob): Promise<Uint8Array> {
  if (job.rawBuffer) {
    return new Uint8Array(job.rawBuffer);
  }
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
  const runDecompress = async (format: 'deflate' | 'deflate-raw'): Promise<Uint8Array> => {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    const readPromise = new Response(ds.readable).arrayBuffer();
    try {
      await writer.write(raw as unknown as BufferSource);
      await writer.close();
    } catch {
      try {
        await writer.abort();
      } catch {
        // ignore
      }
    }
    return new Uint8Array(await readPromise);
  };

  try {
    return await runDecompress('deflate');
  } catch {
    return await runDecompress('deflate-raw');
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

  // TIFF Predictor 2 (Horizontal differencing)
  if (predictor === 2) {
    const out = new Uint8Array(data.length);
    const rows = Math.floor(data.length / rowBytes);
    for (let r = 0; r < rows; r++) {
      const base = r * rowBytes;
      for (let i = 0; i < bpp && base + i < data.length; i++) {
        out[base + i] = data[base + i];
      }
      for (let i = bpp; i < rowBytes; i++) {
        out[base + i] = (data[base + i] + out[base + i - bpp]) & 0xff;
      }
    }
    return out;
  }

  // PNG Predictors (10..15): 1 filter byte prepended per row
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
    if (b === 126) break; // '~>'
    if (b === 122 && count === 0) {
      // 'z' shorthand for four zero bytes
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
    for (let k = 0; k < count - 1; k++) {
      out[outPos++] = (tuple >>> (24 - k * 8)) & 0xff;
    }
  }
  return out.subarray(0, outPos);
}

function decodeAsciiHex(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(raw.length / 2) + 2);
  let outPos = 0;
  let hi = -1;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b === 62) break; // '>'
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
  colorType: PartImageColorType,
  bpc = 8,
  palette?: Uint8Array,
  paletteBase: 'rgb' | 'gray' = 'rgb'
): ImageData | null {
  const totalPx = w * h;
  if (totalPx <= 0 || totalPx > 36_000_000) return null;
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
    if (bpc !== 8) return null;
    const needed = totalPx * 3;
    if (pixels.length < needed) return null;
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
    if (bpc !== 8) return null;
    const needed = totalPx * 4;
    if (pixels.length < needed) return null;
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
  scaleFactor = 1
): { outW: number; outH: number } {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const maxSide = Math.max(safeW, safeH);

  let scale = Math.max(0.18, Math.min(1, Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1));
  if (maxDimPx > 0 && maxSide > maxDimPx) {
    scale = Math.min(scale, maxDimPx / maxSide);
  }
  if (scale >= 0.995) {
    return { outW: safeW, outH: safeH };
  }

  // Keep small graphics/icons readable while letting full pages scale down cleanly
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
  // Subtle edge contrast at ultra-tight compression keeps small text crisp and readable
  if (quality <= 0.28) {
    return 'contrast(108%) brightness(101%)';
  }
  return 'none';
}

async function decodeToBitmap(
  rawBytes: Uint8Array,
  streamKind: PartImageStreamKind,
  srcWidth: number,
  srcHeight: number,
  colorType: PartImageColorType,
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
    if (
      hintTargetW &&
      hintTargetH &&
      (hintTargetW < srcWidth || hintTargetH < srcHeight)
    ) {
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
      ? unapplyPredictor(
          pixelBytes,
          predictor,
          predictorColors || channels,
          predictorColumns || srcWidth
        )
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
  useMozJpeg = false,
  crispGrayscalePipeline = false,
  wasDownscaled = false
): Promise<{ buffer: ArrayBuffer; colorSpace: 'DeviceRGB' | 'DeviceGray' } | null> {
  const canTryMoz = (useMozJpeg || crispGrayscalePipeline) && outW * outH <= 4_500_000;
  const surface = getCanvas(outW, outH, canTryMoz);
  if (!surface) return null;
  const { canvas, ctx } = surface;

  ctx.save();
  ctx.filter = 'none';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // When crispGrayscalePipeline is active, draw raw full-color RGB so our precision LUT computes true luminance
  // & cleans paper haze without muddy double-filtering from CSS grayscale(100%).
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
        // Crisp Black & White / Grayscale paper cleanup (pure-white paper + deep black ink + smooth photo tones)
        cleanDocumentPaperRgba(imgData.data, {
          grayscale: true,
          enhanceTextContrast,
          cleanPaperBackground: true,
        });
        if (wasDownscaled || quality <= 0.65) {
          applySubtleDownscaleSharpenRgba(
            imgData.data,
            outW,
            outH,
            enhanceTextContrast ? 0.16 : 0.25
          );
        }
      }
      const moz = await encodeRgbaWithMozJpegWasm(imgData.data, outW, outH, {
        quality: Math.max(0.18, Math.min(0.92, quality)),
        grayscale: crispGrayscalePipeline || grayscale,
        ultraFast: true,
      });
      if (moz && moz.bytes.byteLength > 0) {
        trimCanvasIfOversized();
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
      // Clean fallback to hardware OffscreenCanvas JPEG
    }
  }

  const q = Math.max(0.08, Math.min(0.95, quality));
  const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
  const ab = await outBlob.arrayBuffer();
  trimCanvasIfOversized();
  return { buffer: ab, colorSpace: 'DeviceRGB' };
}

async function handleTranscode(job: PartImageTranscodeJob): Promise<void> {
  let bmp: ImageBitmap | null = null;
  try {
    const rawBytes = await readJobBytes(job);
    if (rawBytes.length === 0) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies PartImageTranscodeReply);
      return;
    }

    const { outW, outH } = computeTargetDimensions(
      job.srcWidth,
      job.srcHeight,
      job.maxDimPx,
      job.scaleFactor ?? 1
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
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies PartImageTranscodeReply);
      return;
    }

    const drawW = outW;
    const drawH = outH;
    const wasDownscaled = drawW < job.srcWidth || drawH < job.srcHeight;

    const encoded = await encodeBitmapToJpeg(
      bmp,
      drawW,
      drawH,
      job.quality,
      job.grayscale || job.colorType === 'gray',
      job.enhanceTextContrast,
      Boolean(job.useMozJpeg),
      Boolean(job.grayscale),
      wasDownscaled
    );

    if (!encoded || encoded.buffer.byteLength === 0) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies PartImageTranscodeReply);
      return;
    }

    const hasVisualTransform = job.grayscale || job.enhanceTextContrast;
    // Anti-bloat guard: never make an image bigger unless visual transform (Grayscale/Contrast) was requested
    if (!hasVisualTransform && job.originalBytes > 0 && encoded.buffer.byteLength >= job.originalBytes * 0.97) {
      ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: true, skipped: true } satisfies PartImageTranscodeReply);
      return;
    }

    const reply: PartImageTranscodeReply = {
      kind: 'transcode',
      id: job.id,
      ok: true,
      jpgBuffer: encoded.buffer,
      outWidth: drawW,
      outHeight: drawH,
      outColorSpace: encoded.colorSpace,
    };
    ctxSelf.postMessage(reply, [encoded.buffer]);
  } catch {
    ctxSelf.postMessage({ kind: 'transcode', id: job.id, ok: false, skipped: true } satisfies PartImageTranscodeReply);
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

async function handleCalibrate(job: PartImageCalibrateJob): Promise<void> {
  let bmp: ImageBitmap | null = null;
  try {
    const rawBytes = await readJobBytes(job);
    if (rawBytes.length === 0) {
      ctxSelf.postMessage({
        kind: 'calibrate',
        id: job.id,
        ok: false,
        sizes: job.profiles.map(() => 0),
      } satisfies PartImageCalibrateReply);
      return;
    }

    // Decode at max profile width once so all smaller profiles reuse the same decoded bitmap!
    const maxRequestedDim = job.profiles.reduce((m, p) => Math.max(m, p.maxDimPx || 0), 0);
    const baseTarget = computeTargetDimensions(
      job.srcWidth,
      job.srcHeight,
      maxRequestedDim > 0 ? maxRequestedDim : 2400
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
      } satisfies PartImageCalibrateReply);
      return;
    }

    const sizes: number[] = [];
    for (const prof of job.profiles) {
      const { outW, outH } = computeTargetDimensions(
        job.srcWidth,
        job.srcHeight,
        prof.maxDimPx,
        prof.scaleFactor ?? 1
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
        wasDownscaled
      );
      sizes.push(encoded ? encoded.buffer.byteLength : 0);
    }

    ctxSelf.postMessage({
      kind: 'calibrate',
      id: job.id,
      ok: true,
      sizes,
    } satisfies PartImageCalibrateReply);
  } catch {
    ctxSelf.postMessage({
      kind: 'calibrate',
      id: job.id,
      ok: false,
      sizes: job.profiles.map(() => 0),
    } satisfies PartImageCalibrateReply);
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

ctxSelf.onmessage = (ev: MessageEvent<PartImageWorkerRequest>) => {
  const job = ev.data;
  if (!job) return;
  if (job.kind === 'transcode') {
    void handleTranscode(job);
  } else if (job.kind === 'calibrate') {
    void handleCalibrate(job);
  }
};
