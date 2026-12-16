import {
  drawImageProgressiveCrisp,
  applySmartPhotoClarity,
  canvasToBlobAsync,
  mergeLinesIntoParagraphs,
  cleanRecognizedOcrText,
  prepareOcrCanvasFromSource,
  resolveTesseractPsm,
  loadImageFromFile,
  parseHexToRgb,
  rgbToColorFormats,
  clampCanvasDimensions,
  releaseCanvas,
  yieldToMain,
} from './shared';
import type {
  OcrLanguageCode,
  OcrPreprocessMode,
  OcrLayoutMode,
} from './shared';
import { registerCancelableTask } from './heavyEngines/workerRegistry';
import { PROCESSING_CANCELLED_TOKEN } from '../qpdfWasmEngine';

function isMobileImageDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1)
  );
}

/**
 * Guaranteed cross-browser separable 3-pass box blur (Gaussian approximation) directly on RGBA ImageData.
 * Works identically on iOS Safari, Android WebView, Firefox, Chrome, and Desktop Safari even when ctx.filter is ignored.
 */
function applyPixelGaussianBlurRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  passes = 3
): void {
  const r = Math.max(1, Math.min(80, Math.round(radius)));
  if (width < 2 || height < 2 || r < 1) return;
  const tmp = new Uint8ClampedArray(data.length);
  const windowSize = r * 2 + 1;

  for (let pass = 0; pass < passes; pass++) {
    // Horizontal pass: data -> tmp
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      for (let k = -r; k <= r; k++) {
        const cx = k < 0 ? 0 : k >= width ? width - 1 : k;
        const idx = rowOffset + cx * 4;
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
        sumA += data[idx + 3];
      }
      for (let x = 0; x < width; x++) {
        const outIdx = rowOffset + x * 4;
        tmp[outIdx] = Math.round(sumR / windowSize);
        tmp[outIdx + 1] = Math.round(sumG / windowSize);
        tmp[outIdx + 2] = Math.round(sumB / windowSize);
        tmp[outIdx + 3] = Math.round(sumA / windowSize);

        const removeX = x - r < 0 ? 0 : x - r;
        const addX = x + r + 1 >= width ? width - 1 : x + r + 1;
        const remIdx = rowOffset + removeX * 4;
        const addIdx = rowOffset + addX * 4;
        sumR += data[addIdx] - data[remIdx];
        sumG += data[addIdx + 1] - data[remIdx + 1];
        sumB += data[addIdx + 2] - data[remIdx + 2];
        sumA += data[addIdx + 3] - data[remIdx + 3];
      }
    }

    // Vertical pass: tmp -> data
    const stride = width * 4;
    for (let x = 0; x < width; x++) {
      const colOffset = x * 4;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      for (let k = -r; k <= r; k++) {
        const cy = k < 0 ? 0 : k >= height ? height - 1 : k;
        const idx = cy * stride + colOffset;
        sumR += tmp[idx];
        sumG += tmp[idx + 1];
        sumB += tmp[idx + 2];
        sumA += tmp[idx + 3];
      }
      for (let y = 0; y < height; y++) {
        const outIdx = y * stride + colOffset;
        data[outIdx] = Math.round(sumR / windowSize);
        data[outIdx + 1] = Math.round(sumG / windowSize);
        data[outIdx + 2] = Math.round(sumB / windowSize);
        data[outIdx + 3] = Math.round(sumA / windowSize);

        const removeY = y - r < 0 ? 0 : y - r;
        const addY = y + r + 1 >= height ? height - 1 : y + r + 1;
        const remIdx = removeY * stride + colOffset;
        const addIdx = addY * stride + colOffset;
        sumR += tmp[addIdx] - tmp[remIdx];
        sumG += tmp[addIdx + 1] - tmp[remIdx + 1];
        sumB += tmp[addIdx + 2] - tmp[remIdx + 2];
        sumA += tmp[addIdx + 3] - tmp[remIdx + 3];
      }
    }
  }
}


// 1. Image Compression / Format Conversion using Studio MozJPEG WASM + PNG-8 + Anti-Blur Engine
export async function compressImageFile(
  file: File,
  quality: number, // 0.1 to 1.0
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  maxDimension?: number,
  bgColor = '#ffffff',
  options?: {
    sharpenBoost?: boolean;
    contentProfile?: 'auto' | 'photo' | 'document';
    baselineJpeg?: boolean;
    targetDpi?: number;
    signatureClean?: boolean;
  }
): Promise<{ blob: Blob; width: number; height: number; dpi?: number; isBaselineJpeg?: boolean }> {
  try {
    const { runStudioQualityImageCompression } = await import('./imageTargetKbEngine');
    return await runStudioQualityImageCompression(file, quality, format, maxDimension, bgColor, options);
  } catch {
    // Graceful HTML5 Canvas fallback if WASM is unavailable
    const sharpenBoost = options?.sharpenBoost !== false;
    const contentProfile = options?.contentProfile || 'auto';
    const img = await loadImageFromFile(file);

    let width = img.width;
    let height = img.height;
    const effectiveMaxDim =
      maxDimension && maxDimension > 0
        ? maxDimension
        : width * height > 25_000_000
        ? 4800
        : 0;

    if (effectiveMaxDim > 0 && (width > effectiveMaxDim || height > effectiveMaxDim)) {
      if (width > height) {
        height = Math.max(1, Math.round((height * effectiveMaxDim) / width));
        width = effectiveMaxDim;
      } else {
        width = Math.max(1, Math.round((width * effectiveMaxDim) / height));
        height = effectiveMaxDim;
      }
    }

    const downscaleRatio = width / Math.max(1, img.width);
    const sharpenStrength = sharpenBoost
      ? downscaleRatio < 0.55
        ? 0.28
        : downscaleRatio < 0.92
        ? 0.2
        : 0.1
      : 0;

    const canvas = drawImageProgressiveCrisp(img, width, height, bgColor, format, 0);
    try {
      if (sharpenStrength > 0.01 || contentProfile !== 'auto') {
        applySmartPhotoClarity(canvas, contentProfile, sharpenStrength);
      }
      const blob = await canvasToBlobAsync(canvas, format, quality);
      return { blob, width, height };
    } finally {
      releaseCanvas(canvas);
    }
  }
}

// 1a. Compress image crisply & legibly to match a Target File Size / Govt Exam Min–Max KB Band
export async function compressImageToTargetSize(
  file: File,
  targetKb: number,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  maxDimension?: number,
  bgColor = '#ffffff',
  options?: import('./imageTargetKbEngine').TargetKbCompressOptions
): Promise<import('./imageTargetKbEngine').TargetKbCompressResult> {
  const { runTargetKbImageCompression } = await import('./imageTargetKbEngine');
  return runTargetKbImageCompression(file, targetKb, format, maxDimension, bgColor, options);
}

// 1b. Real Image Resizing by explicit Dimensions + Fit Mode
export async function resizeImageFile(
  file: File,
  targetWidth: number,
  targetHeight: number,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  quality = 0.92,
  options?: {
    fitMode?: 'stretch' | 'contain' | 'cover';
    bgColor?: string;
    smoothing?: boolean;
  }
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  const rawWidth = Math.max(1, targetWidth > 0 ? Math.round(targetWidth) : img.width);
  const rawHeight = Math.max(1, targetHeight > 0 ? Math.round(targetHeight) : img.height);
  const safeResize = clampCanvasDimensions(rawWidth, rawHeight);
  const finalWidth = safeResize.width;
  const finalHeight = safeResize.height;
  const fitMode = options?.fitMode || 'stretch';
  const bgColor = options?.bgColor || '#ffffff';

  const canvas = document.createElement('canvas');
  canvas.width = finalWidth;
  canvas.height = finalHeight;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available.');

    ctx.imageSmoothingEnabled = options?.smoothing !== false;
    ctx.imageSmoothingQuality = 'high';

    if (format === 'image/jpeg' || (fitMode === 'contain' && bgColor !== 'transparent')) {
      ctx.fillStyle = bgColor === 'transparent' ? '#ffffff' : bgColor;
      ctx.fillRect(0, 0, finalWidth, finalHeight);
    }

    if (fitMode === 'contain') {
      const scale = Math.min(finalWidth / img.width, finalHeight / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const dx = (finalWidth - drawW) / 2;
      const dy = (finalHeight - drawH) / 2;
      ctx.drawImage(img, dx, dy, drawW, drawH);
    } else if (fitMode === 'cover') {
      const scale = Math.max(finalWidth / img.width, finalHeight / img.height);
      const srcW = finalWidth / scale;
      const srcH = finalHeight / scale;
      const sx = (img.width - srcW) / 2;
      const sy = (img.height - srcH) / 2;
      ctx.drawImage(img, sx, sy, srcW, srcH, 0, 0, finalWidth, finalHeight);
    } else {
      ctx.drawImage(img, 0, 0, finalWidth, finalHeight);
    }

    const blob = await canvasToBlobAsync(canvas, format, Math.max(0.05, Math.min(1, quality)));
    return { blob, width: finalWidth, height: finalHeight };
  } finally {
    releaseCanvas(canvas);
  }
}

// 1c. Real Image Cropping (Box Area OR 4-Side Edge Margins)
export interface CropImageOptions {
  mode?: 'margins' | 'box';
  // margin percentages (0..45)
  topPct?: number;
  bottomPct?: number;
  leftPct?: number;
  rightPct?: number;
  // box percentages (0..100)
  xPct?: number;
  yPct?: number;
  wPct?: number;
  hPct?: number;
  quality?: number;
}

export async function cropImageFile(
  file: File,
  cropMarginPercent = 10,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  options?: CropImageOptions
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;

  if (options?.mode === 'box') {
    const xPct = Math.max(0, Math.min(95, options.xPct ?? 5));
    const yPct = Math.max(0, Math.min(95, options.yPct ?? 5));
    const wPct = Math.max(5, Math.min(100 - xPct, options.wPct ?? 90));
    const hPct = Math.max(5, Math.min(100 - yPct, options.hPct ?? 90));
    sx = Math.round((img.width * xPct) / 100);
    sy = Math.round((img.height * yPct) / 100);
    sw = Math.max(10, Math.round((img.width * wPct) / 100));
    sh = Math.max(10, Math.round((img.height * hPct) / 100));
  } else {
    const topPct = Math.max(0, Math.min(45, options?.topPct ?? cropMarginPercent));
    const bottomPct = Math.max(0, Math.min(45, options?.bottomPct ?? cropMarginPercent));
    const leftPct = Math.max(0, Math.min(45, options?.leftPct ?? cropMarginPercent));
    const rightPct = Math.max(0, Math.min(45, options?.rightPct ?? cropMarginPercent));
    const mxLeft = Math.round((img.width * leftPct) / 100);
    const mxRight = Math.round((img.width * rightPct) / 100);
    const myTop = Math.round((img.height * topPct) / 100);
    const myBottom = Math.round((img.height * bottomPct) / 100);
    sx = mxLeft;
    sy = myTop;
    sw = Math.max(10, img.width - mxLeft - mxRight);
    sh = Math.max(10, img.height - myTop - myBottom);
  }

  const safeCrop = clampCanvasDimensions(sw, sh);
  const outW = safeCrop.width;
  const outH = safeCrop.height;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
    }

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

    const blob = await canvasToBlobAsync(canvas, format, Math.max(0.1, Math.min(1, options?.quality ?? 0.94)));
    return { blob, width: outW, height: outH };
  } finally {
    releaseCanvas(canvas);
  }
}

// 43. Image Upscaler (1.5x / 2x / 3x / 4x + Edge Sharpening + Clarity Boost, zero border artifact)
export async function upscaleImageFile(
  file: File,
  scaleFactor: 1.5 | 2 | 3 | 4 = 2,
  sharpen = true,
  format: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
  options?: { sharpenAmount?: number; contrastBoost?: boolean; quality?: number }
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  const mobile = isMobileImageDevice();
  const safeUp = clampCanvasDimensions(img.width * scaleFactor, img.height * scaleFactor, {
    maxSide: mobile ? 3200 : 4096,
    maxPixels: mobile ? 10_000_000 : 16_777_216,
  });
  const targetW = safeUp.width;
  const targetH = safeUp.height;

  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  try {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas context not available.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    if (options?.contrastBoost) {
      ctx.filter = 'contrast(108%) saturate(106%)';
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    ctx.filter = 'none';

    // Apply crisp 3x3 unsharp kernel while preserving all edge/border pixels intact
    const amount = options?.sharpenAmount ?? (sharpen ? 0.38 : 0);
    if (sharpen && amount > 0 && targetW * targetH <= 16_777_216 && targetW > 2 && targetH > 2) {
      const src = ctx.getImageData(0, 0, targetW, targetH);
      const out = ctx.createImageData(targetW, targetH);
      const d = src.data;
      const o = out.data;
      // Copy source pixels first so 1px outer borders keep exact RGBA values (fixes black/transparent border bug)
      o.set(d);
      for (let y = 1; y < targetH - 1; y++) {
        if ((y & 127) === 0) {
          if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
          await yieldToMain();
        }
        for (let x = 1; x < targetW - 1; x++) {
          const idx = (y * targetW + x) * 4;
          for (let c = 0; c < 3; c++) {
            const center = d[idx + c];
            const avg =
              (d[((y - 1) * targetW + x) * 4 + c] +
                d[((y + 1) * targetW + x) * 4 + c] +
                d[(y * targetW + (x - 1)) * 4 + c] +
                d[(y * targetW + (x + 1)) * 4 + c]) *
              0.25;
            o[idx + c] = Math.max(0, Math.min(255, Math.round(center + (center - avg) * amount)));
          }
          o[idx + 3] = d[idx + 3];
        }
      }
      ctx.putImageData(out, 0, 0);
    }

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    const blob = await canvasToBlobAsync(canvas, format, Math.max(0.1, Math.min(1, options?.quality ?? 0.95)));
    return { blob, width: targetW, height: targetH };
  } finally {
    unregisterCancel();
    releaseCanvas(canvas);
  }
}

export async function removeImageBackground(
  file: File,
  options: {
    tolerance: number;
    sampleMode: 'corners' | 'white' | 'black' | 'green' | 'custom';
    algorithm?: 'ai-subject' | 'flood-fill' | 'global';
    modelQuality?: 'fast' | 'hd';
    customColorHex?: string;
    feather?: number;
    replacementBg?: string; // 'transparent' or hex color
    format?: 'image/png' | 'image/webp' | 'image/jpeg';
    quality?: number;
    onProgress?: (percent: number, stageMessage: string) => void;
  }
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  engineUsed?: 'ai-subject' | 'flood-fill' | 'global' | 'flood-fill-fallback';
}> {
  const { processRemoveImageBackground } = await import('./bgRemovalEngine');
  return processRemoveImageBackground(file, options);
}

// 45. Meme Generator (Overlay OR Modern Top Caption Bar + Font/Stroke/Alignment Controls)
export async function generateMemeImage(
  file: File,
  options: {
    topText: string;
    bottomText: string;
    middleText?: string;
    fontSize: number;
    textColor: string;
    strokeColor?: string;
    strokeWidth?: number;
    fontFamily?: 'Impact' | 'Arial Black' | 'Comic Sans MS' | 'sans-serif';
    textAlign?: 'center' | 'left' | 'right';
    layoutStyle?: 'overlay' | 'top-bar';
    uppercase: boolean;
    format: 'image/jpeg' | 'image/png' | 'image/webp';
    quality?: number;
  }
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  const safeMeme = clampCanvasDimensions(img.width, img.height);
  const drawW = safeMeme.width;
  const drawH = safeMeme.height;
  const layoutStyle = options.layoutStyle || 'overlay';
  const fontFamily = options.fontFamily || 'Impact';
  const scaleRatio = Math.max(0.85, drawW / 600);
  const pxSize = Math.round((options.fontSize || 40) * scaleRatio);

  // Measure lines helper
  const measureWrapped = (ctx: CanvasRenderingContext2D, rawText: string, maxW: number): string[] => {
    const text = options.uppercase ? rawText.toUpperCase() : rawText;
    if (!text.trim()) return [];
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    words.forEach((w) => {
      const candidate = current ? `${current} ${w}` : w;
      if (ctx.measureText(candidate).width > maxW && current) {
        lines.push(current);
        current = w;
      } else {
        current = candidate;
      }
    });
    if (current) lines.push(current);
    return lines;
  };

  let topBarHeight = 0;
  let topBarLines: string[] = [];

  if (layoutStyle === 'top-bar' && options.topText.trim()) {
    const probeCanvas = document.createElement('canvas');
    const probe = probeCanvas.getContext('2d');
    if (probe) {
      probe.font = `700 ${Math.round(pxSize * 0.85)}px "${fontFamily}", "Arial Black", sans-serif`;
      topBarLines = measureWrapped(probe, options.topText, drawW * 0.9);
      topBarHeight = Math.max(Math.round(pxSize * 2), Math.round(topBarLines.length * pxSize * 1.08 + pxSize * 0.9));
    }
    releaseCanvas(probeCanvas);
  }

  const canvas = document.createElement('canvas');
  canvas.width = drawW;
  canvas.height = drawH + topBarHeight;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available.');

    if (options.format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (topBarHeight > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, topBarHeight);
      ctx.fillStyle = '#0f172a';
      const barFontPx = Math.round(pxSize * 0.85);
      ctx.font = `700 ${barFontPx}px "${fontFamily}", "Arial Black", sans-serif`;
      ctx.textAlign = options.textAlign || 'center';
      const barX =
        options.textAlign === 'left'
          ? Math.round(drawW * 0.05)
          : options.textAlign === 'right'
          ? Math.round(drawW * 0.95)
          : drawW / 2;
      const barLineH = barFontPx * 1.18;
      topBarLines.forEach((line, idx) => {
        ctx.fillText(line, barX, barFontPx * 1.05 + idx * barLineH);
      });
    }

    ctx.drawImage(img, 0, topBarHeight, drawW, drawH);

    ctx.font = `900 ${pxSize}px "${fontFamily}", "Arial Black", sans-serif`;
    const align = options.textAlign || 'center';
    ctx.textAlign = align;
    ctx.fillStyle = options.textColor || '#ffffff';
    ctx.strokeStyle = options.strokeColor || '#000000';
    ctx.lineWidth = Math.max(1, Math.round((options.strokeWidth ?? 6) * scaleRatio));
    ctx.lineJoin = 'round';

    const anchorX =
      align === 'left'
        ? Math.round(drawW * 0.05)
        : align === 'right'
        ? Math.round(drawW * 0.95)
        : drawW / 2;

    const drawWrapped = (rawText: string, anchorY: number, mode: 'top' | 'middle' | 'bottom') => {
      const lines = measureWrapped(ctx, rawText, drawW * 0.9);
      if (lines.length === 0) return;
      const lineHeight = pxSize * 1.15;
      lines.forEach((line, idx) => {
        let y = anchorY + idx * lineHeight;
        if (mode === 'bottom') {
          y = anchorY - (lines.length - 1 - idx) * lineHeight;
        } else if (mode === 'middle') {
          const blockOffset = ((lines.length - 1) * lineHeight) / 2;
          y = anchorY - blockOffset + idx * lineHeight;
        }
        if ((options.strokeWidth ?? 6) > 0) {
          ctx.strokeText(line, anchorX, y);
        }
        ctx.fillText(line, anchorX, y);
      });
    };

    if (layoutStyle === 'overlay') {
      drawWrapped(options.topText, pxSize + 18 * scaleRatio, 'top');
    }
    if (options.middleText && options.middleText.trim()) {
      drawWrapped(options.middleText, topBarHeight + drawH / 2, 'middle');
    }
    drawWrapped(options.bottomText, canvas.height - 20 * scaleRatio, 'bottom');

    const blob = await canvasToBlobAsync(canvas, options.format, Math.max(0.1, Math.min(1, options.quality ?? 0.92)));
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    releaseCanvas(canvas);
  }
}

// 46. Photo Editor & 2K/4K HD Quality Enhancer (Iterative Multi-Stage Super-Resolution, Pre-Upscale Denoise, Auto-Clean Tone/WB, Multi-Radius Local Clarity & Scale-Adaptive Unsharp Mask)
export type PhotoEnhanceMode =
  | 'off'
  | 'hd-1080p'
  | 'ultra-2k'
  | 'studio-4k'
  | 'balanced'
  | 'ultra'
  | 'studio-2x';
export type PhotoTargetResolution = 'auto' | 'original' | '1080p' | '2k' | '4k';
export type PhotoPresetId =
  | 'none'
  | 'hd-clean'
  | 'portrait'
  | 'document-clean'
  | 'vivid'
  | 'bw'
  | 'vintage'
  | 'cool'
  | 'warm'
  | 'dramatic';
export type PhotoCropAspect = 'original' | '1:1' | '4:5' | '16:9' | '3:2' | '4:3';
export type PhotoOutputFormat = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Fast O(W*H) separable sliding-window box blur on a single-channel Float32Array.
 * Independent of radius size — runs smoothly even at 4K (3840x2160).
 */
function boxBlurFloat(
  src: Float32Array,
  tmp: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(width, height) / 2) - 1));
  if (r < 1) {
    dst.set(src);
    return;
  }
  const winSize = 2 * r + 1;
  const invWin = 1 / winSize;

  // Horizontal pass: src -> tmp
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = src[row] * (r + 1);
    for (let k = 1; k <= r; k++) {
      sum += src[row + Math.min(width - 1, k)];
    }
    tmp[row] = sum * invWin;
    for (let x = 1; x < width; x++) {
      const addIdx = x + r < width ? x + r : width - 1;
      const subIdx = x - r - 1 >= 0 ? x - r - 1 : 0;
      sum += src[row + addIdx] - src[row + subIdx];
      tmp[row + x] = sum * invWin;
    }
  }

  // Vertical pass: tmp -> dst
  for (let x = 0; x < width; x++) {
    let sum = tmp[x] * (r + 1);
    for (let k = 1; k <= r; k++) {
      sum += tmp[Math.min(height - 1, k) * width + x];
    }
    dst[x] = sum * invWin;
    for (let y = 1; y < height; y++) {
      const addY = y + r < height ? y + r : height - 1;
      const subY = y - r - 1 >= 0 ? y - r - 1 : 0;
      sum += tmp[addY * width + x] - tmp[subY * width + x];
      dst[y * width + x] = sum * invWin;
    }
  }
}

/**
 * Edge-preserving 3x3 bilateral-style range filter applied BEFORE upscaling
 * so JPEG compression blocks, dust & sensor noise are removed instead of enlarged.
 */
function applyEdgePreservingDenoise(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number // 0..100
): void {
  if (strength <= 0 || width < 3 || height < 3) return;
  const passes = strength >= 65 && width * height <= 2_500_000 ? 2 : 1;
  const passStrength = passes === 2 ? strength * 0.72 : strength;

  for (let pass = 0; pass < passes; pass++) {
    const copy = new Uint8ClampedArray(data);
    const blend = Math.min(0.92, (passStrength / 100) * 0.88);
    const rangeThreshold = 14 + (passStrength / 100) * 32;
    const invTwoSigmaSq = 1 / (2 * rangeThreshold * rangeThreshold);

    for (let y = 1; y < height - 1; y++) {
      const rowOff = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = (rowOff + x) * 4;
        const cr = copy[idx];
        const cg = copy[idx + 1];
        const cb = copy[idx + 2];

        let sumR = cr * 1.8;
        let sumG = cg * 1.8;
        let sumB = cb * 1.8;
        let sumW = 1.8;

        for (let dy = -1; dy <= 1; dy++) {
          const nRow = (y + dy) * width;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nIdx = (nRow + x + dx) * 4;
            const nr = copy[nIdx];
            const ng = copy[nIdx + 1];
            const nb = copy[nIdx + 2];
            const dr = nr - cr;
            const dg = ng - cg;
            const db = nb - cb;
            const distSq = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
            const spatialW = dx === 0 || dy === 0 ? 1.0 : 0.65;
            const w = spatialW * Math.exp(-distSq * invTwoSigmaSq);
            sumR += nr * w;
            sumG += ng * w;
            sumB += nb * w;
            sumW += w;
          }
        }

        const avgR = sumR / sumW;
        const avgG = sumG / sumW;
        const avgB = sumB / sumW;
        data[idx] = clampByte(cr + (avgR - cr) * blend);
        data[idx + 1] = clampByte(cg + (avgG - cg) * blend);
        data[idx + 2] = clampByte(cb + (avgB - cb) * blend);
      }
    }
  }
}

/**
 * Auto-Clean (percentile dynamic range stretch + natural gray-world white balance),
 * Shadows/Highlights recovery, natural micro-vibrance, and Warmth adjustment.
 */
function applyToneCleanAndRecovery(
  data: Uint8ClampedArray,
  pixelCount: number,
  opts: {
    autoClean: boolean;
    clarity: number; // 0..100
    shadows: number; // -50..50
    highlights: number; // -50..50
    warmth: number; // -50..50
    hdPolish: boolean;
  }
): void {
  const { autoClean, clarity, shadows, highlights, warmth, hdPolish } = opts;
  if (!autoClean && !hdPolish && clarity <= 0 && shadows === 0 && highlights === 0 && warmth === 0) {
    return;
  }

  let loLum = 0;
  let hiLum = 255;
  let wbR = 1;
  let wbG = 1;
  let wbB = 1;

  if (autoClean || clarity > 0 || hdPolish) {
    const hist = new Uint32Array(256);
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const stride = pixelCount > 500_000 ? 4 : 1;
    let sampled = 0;

    for (let i = 0; i < pixelCount; i += stride) {
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      hist[lum]++;
      sumR += r;
      sumG += g;
      sumB += b;
      sampled++;
    }

    const lowTarget = Math.max(1, Math.floor(sampled * 0.012));
    const highTarget = Math.max(1, Math.floor(sampled * 0.988));
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= lowTarget) {
        loLum = v;
        break;
      }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= highTarget) {
        hiLum = v;
        break;
      }
    }

    if (autoClean && sampled > 0) {
      const avgR = sumR / sampled;
      const avgG = sumG / sampled;
      const avgB = sumB / sampled;
      const gray = (avgR + avgG + avgB) / 3;
      if (avgR > 12 && avgG > 12 && avgB > 12) {
        // Balanced 48% gray-world cast correction keeps natural skin & warm lighting believable
        wbR = 1 + (Math.min(1.2, Math.max(0.82, gray / avgR)) - 1) * 0.48;
        wbG = 1 + (Math.min(1.14, Math.max(0.86, gray / avgG)) - 1) * 0.36;
        wbB = 1 + (Math.min(1.2, Math.max(0.82, gray / avgB)) - 1) * 0.48;
      }
    }
  }

  const stretchRange = hiLum - loLum;
  const doStretch = (autoClean || clarity > 0 || hdPolish) && stretchRange > 20 && stretchRange < 248;
  const stretchStrength = autoClean
    ? Math.min(0.88, 0.66 + (clarity / 100) * 0.22)
    : Math.min(0.7, (clarity / 100) * 0.52 + (hdPolish ? 0.25 : 0));
  const clarityPop = (clarity / 100) * 0.34 + (hdPolish ? 0.1 : 0);
  const shadowShift = shadows / 100; // -0.5..0.5
  const highlightShift = highlights / 100; // -0.5..0.5
  const warmR = 1 + (warmth / 100) * 0.24;
  const warmB = 1 - (warmth / 100) * 0.24;

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    let r = data[idx] * wbR * warmR;
    let g = data[idx + 1] * wbG;
    let b = data[idx + 2] * wbB * warmB;

    if (doStretch) {
      const sr = ((r - loLum) * 255) / stretchRange;
      const sg = ((g - loLum) * 255) / stretchRange;
      const sb = ((b - loLum) * 255) / stretchRange;
      r = r + (sr - r) * stretchStrength;
      g = g + (sg - g) * stretchStrength;
      b = b + (sb - b) * stretchStrength;
    }

    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    // Shadows & Highlights recovery
    if (shadowShift !== 0 || highlightShift !== 0) {
      const clampedLum = Math.max(0, Math.min(1, lum));
      const shadowWeight = Math.pow(1 - clampedLum, 2.0);
      const highlightWeight = Math.pow(clampedLum, 2.0);
      const delta = shadowShift * shadowWeight * 98 + highlightShift * highlightWeight * 88;
      r += delta;
      g += delta;
      b += delta;
    }

    // Crisp midtone S-curve + selective micro-vibrance (protects already-vivid colors from clipping)
    if (clarityPop > 0) {
      const nLum = Math.max(0, Math.min(1, (0.299 * r + 0.587 * g + 0.114 * b) / 255));
      const sCurveDelta = Math.sin(nLum * Math.PI * 2) * -19 * clarityPop;
      r += sCurveDelta;
      g += sCurveDelta;
      b += sCurveDelta;

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const satNorm = maxC > 1 ? (maxC - minC) / maxC : 0;
      const vibranceGain = 1 + clarityPop * 0.28 * (1 - satNorm * 0.65);
      const midAvg = (r + g + b) / 3;
      r = midAvg + (r - midAvg) * vibranceGain;
      g = midAvg + (g - midAvg) * vibranceGain;
      b = midAvg + (b - midAvg) * vibranceGain;
    }

    data[idx] = clampByte(r);
    data[idx + 1] = clampByte(g);
    data[idx + 2] = clampByte(b);
  }
}

/**
 * Fast intermediate edge-steepening pass executed between iterative upscale stages.
 * Reconstructs crisp edge transitions before the next 1.4x enlargement step so 2K/4K output never looks soft.
 */
function applyInterStageEdgeBoost(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  gain: number // ~0.45..0.85
): void {
  if (gain <= 0 || width < 3 || height < 3) return;
  const total = width * height;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    lum[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const center = lum[p];
      const blur =
        (lum[p - width - 1] +
          2 * lum[p - width] +
          lum[p - width + 1] +
          2 * lum[p - 1] +
          4 * center +
          2 * lum[p + 1] +
          lum[p + width - 1] +
          2 * lum[p + width] +
          lum[p + width + 1]) /
        16;
      const diff = center - blur;
      if (Math.abs(diff) < 0.45) continue;
      // Soft-knee clamp prevents ringing/halos while keeping edges razor-steep
      const rawDelta = diff * gain;
      const delta = (28 * rawDelta) / (28 + Math.abs(rawDelta));
      const idx = p * 4;
      data[idx] = clampByte(data[idx] + delta);
      data[idx + 1] = clampByte(data[idx + 1] + delta);
      data[idx + 2] = clampByte(data[idx + 2] + delta);
    }
  }
}

/**
 * Final 2K/4K Scale-Adaptive Multi-Radius Local Clarity (Dehaze) + Gaussian Unsharp Mask.
 * Uses fast O(1) separable sliding-window blur so sharpening radius scales properly with 2K/4K resolution!
 */
function applyMultiScaleClarityAndSharpen(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opts: {
    sharpen: number; // 0..100
    clarity: number; // 0..100
    actualScale: number; // output / source multiplier (e.g. 1..4)
  }
): void {
  const { sharpen, clarity, actualScale } = opts;
  if ((sharpen <= 0 && clarity <= 0) || width < 5 || height < 5) return;

  const total = width * height;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    lum[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  const tmp = new Float32Array(total);
  let fineBlur: Float32Array | null = null;
  let wideBlur: Float32Array | null = null;

  // Fine detail unsharp mask: 2-pass separable box blur = smooth Gaussian approximation
  if (sharpen > 0) {
    const fineRadius = Math.max(1, Math.min(3, Math.round(Math.max(1, Math.sqrt(actualScale) * 1.15))));
    fineBlur = new Float32Array(total);
    const finePass1 = new Float32Array(total);
    boxBlurFloat(lum, tmp, finePass1, width, height, fineRadius);
    boxBlurFloat(finePass1, tmp, fineBlur, width, height, fineRadius);
  }

  // Wide-radius local contrast / clarity (dehaze & HD depth)
  if (clarity > 0) {
    const wideRadius = Math.max(4, Math.min(16, Math.round(Math.max(width, height) / 240)));
    wideBlur = new Float32Array(total);
    boxBlurFloat(lum, tmp, wideBlur, width, height, wideRadius);
  }

  const fineAmount =
    sharpen > 0 ? (sharpen / 100) * (1.7 + Math.min(0.95, Math.max(0, actualScale - 1) * 0.35)) : 0;
  const wideAmount = clarity > 0 ? (clarity / 100) * 0.58 : 0;

  for (let i = 0; i < total; i++) {
    const cLum = lum[i];
    let delta = 0;

    if (wideBlur) {
      const localDiff = cLum - wideBlur[i];
      // Midtone bell weight keeps deep blacks clean and prevents blowing out highlights
      const normL = cLum / 255;
      const midWeight = 0.45 + 0.55 * Math.sin(normL * Math.PI);
      const rawClarity = localDiff * wideAmount * midWeight;
      delta += (34 * rawClarity) / (34 + Math.abs(rawClarity));
    }

    if (fineBlur) {
      const fineDiff = cLum - fineBlur[i];
      if (Math.abs(fineDiff) > 0.5) {
        const rawFine = fineDiff * fineAmount;
        // Soft-knee overshoot limit preserves natural crisp edges without white halo ringing
        delta += (54 * rawFine) / (54 + Math.abs(rawFine));
      }
    }

    if (delta !== 0) {
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Luminance-preserving blend: 75% additive + 25% proportional keeps chroma natural in shadows/highlights
      const safeLum = cLum > 8 ? cLum : 8;
      const ratio = Math.max(0.55, Math.min(1.55, (cLum + delta) / safeLum));
      data[idx] = clampByte((r + delta) * 0.75 + r * ratio * 0.25);
      data[idx + 1] = clampByte((g + delta) * 0.75 + g * ratio * 0.25);
      data[idx + 2] = clampByte((b + delta) * 0.75 + b * ratio * 0.25);
    }
  }
}

export async function editPhotoWithFilters(
  file: File,
  options: {
    brightness: number;
    contrast: number;
    saturation: number;
    sepia?: number;
    grayscale?: number;
    hueRotate?: number;
    blur?: number;
    vignette?: number;
    rotateDeg?: 0 | 90 | 180 | 270;
    flipH?: boolean;
    flipV?: boolean;
    preset: PhotoPresetId;
    enhanceHighQuality?: PhotoEnhanceMode;
    targetResolution?: PhotoTargetResolution;
    autoClean?: boolean;
    denoise?: number; // 0..100
    sharpen?: number; // 0..100
    clarity?: number; // 0..100
    shadows?: number; // -50..50
    highlights?: number; // -50..50
    warmth?: number; // -50..50
    upscaleFactor?: 1 | 1.5 | 2 | 3 | 4;
    maxWidth?: number; // legacy optional cap
    cropAspect?: PhotoCropAspect;
    captionText: string;
    captionPosition?: 'bottom' | 'top';
    captionBgColor?: string;
    captionTextColor?: string;
    format: PhotoOutputFormat;
    quality?: number;
    targetKb?: number;
  }
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  appliedEnhanceLabel: string;
  resolutionTier: string;
  scaleMultiplier: number;
}> {
  const img = await loadImageFromFile(file);
  const originalWidth = img.width;
  const originalHeight = img.height;

  // Normalize legacy & new Enhance Towards High Quality modes
  const rawMode: PhotoEnhanceMode = options.enhanceHighQuality || 'off';
  const enhanceMode: 'off' | 'hd-1080p' | 'ultra-2k' | 'studio-4k' =
    rawMode === 'balanced'
      ? 'hd-1080p'
      : rawMode === 'ultra'
      ? 'ultra-2k'
      : rawMode === 'studio-2x'
      ? 'studio-4k'
      : rawMode;

  let effDenoise = options.denoise ?? 0;
  let effSharpen = options.sharpen ?? 0;
  let effClarity = options.clarity ?? 0;
  let effAutoClean = Boolean(options.autoClean);
  const userUpscaleFactor = options.upscaleFactor ?? 1;
  let modeMinLongestEdge = 0;
  let enhanceLabel = 'Standard';

  if (enhanceMode === 'hd-1080p') {
    effAutoClean = true;
    effDenoise = Math.max(effDenoise, 28);
    effClarity = Math.max(effClarity, 38);
    effSharpen = Math.max(effSharpen, 54);
    modeMinLongestEdge = 1920;
    enhanceLabel = 'Enhance Towards High Quality · Full HD (1080p)';
  } else if (enhanceMode === 'ultra-2k') {
    effAutoClean = true;
    effDenoise = Math.max(effDenoise, 40);
    effClarity = Math.max(effClarity, 52);
    effSharpen = Math.max(effSharpen, 68);
    modeMinLongestEdge = 2560;
    enhanceLabel = 'Enhance Towards High Quality · 2K QHD';
  } else if (enhanceMode === 'studio-4k') {
    effAutoClean = true;
    effDenoise = Math.max(effDenoise, 48);
    effClarity = Math.max(effClarity, 62);
    effSharpen = Math.max(effSharpen, 82);
    modeMinLongestEdge = 3840;
    enhanceLabel = 'Enhance Towards High Quality · 4K UHD';
  } else if (options.preset === 'hd-clean') {
    effAutoClean = true;
    effDenoise = Math.max(effDenoise, 30);
    effClarity = Math.max(effClarity, 40);
    effSharpen = Math.max(effSharpen, 52);
    enhanceLabel = 'HD Clean Preset';
  } else if (options.preset === 'document-clean') {
    effAutoClean = true;
    effDenoise = Math.max(effDenoise, 22);
    effClarity = Math.max(effClarity, 62);
    effSharpen = Math.max(effSharpen, 68);
    enhanceLabel = 'Document Clean Preset';
  } else if (effAutoClean || effDenoise > 0 || effSharpen > 0 || effClarity > 0) {
    enhanceLabel = 'Custom HD Enhancement';
  }

  // Step 1: Orient (Rotate / Flip) + Center Aspect Crop into mobile-safe native source canvas
  const mobile = isMobileImageDevice();
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  const rot = options.rotateDeg || 0;
  const swap = rot === 90 || rot === 270;
  const rawOrientedW = swap ? img.height : img.width;
  const rawOrientedH = swap ? img.width : img.height;
  // Clamp huge 48MP-50MP smartphone photos safely before canvas allocation so iOS/Android never OOM-crash
  const safeOriented = clampCanvasDimensions(rawOrientedW, rawOrientedH, {
    maxSide: mobile ? 3072 : 6144,
    maxPixels: mobile ? 9_000_000 : 28_000_000,
  });
  const orientedW = safeOriented.width;
  const orientedH = safeOriented.height;
  const drawSrcW = Math.max(1, Math.round(img.width * safeOriented.scale));
  const drawSrcH = Math.max(1, Math.round(img.height * safeOriented.scale));

  const orientedCanvas = document.createElement('canvas');
  orientedCanvas.width = orientedW;
  orientedCanvas.height = orientedH;
  const oCtx = orientedCanvas.getContext('2d');
  if (!oCtx) {
    unregisterCancel();
    releaseCanvas(orientedCanvas);
    throw new Error('Canvas context not available.');
  }
  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.save();
  oCtx.translate(orientedW / 2, orientedH / 2);
  if (rot) oCtx.rotate((rot * Math.PI) / 180);
  oCtx.scale(options.flipH ? -1 : 1, options.flipV ? -1 : 1);
  oCtx.drawImage(img, -drawSrcW / 2, -drawSrcH / 2, drawSrcW, drawSrcH);
  oCtx.restore();

  let srcX = 0;
  let srcY = 0;
  let srcW = orientedW;
  let srcH = orientedH;
  const aspectMap: Record<PhotoCropAspect, number | null> = {
    original: null,
    '1:1': 1,
    '4:5': 4 / 5,
    '16:9': 16 / 9,
    '3:2': 3 / 2,
    '4:3': 4 / 3,
  };
  const targetRatio = aspectMap[options.cropAspect || 'original'];
  if (targetRatio) {
    const currentRatio = orientedW / Math.max(1, orientedH);
    if (currentRatio > targetRatio) {
      srcW = Math.max(1, Math.round(orientedH * targetRatio));
      srcX = Math.floor((orientedW - srcW) / 2);
    } else if (currentRatio < targetRatio) {
      srcH = Math.max(1, Math.round(orientedW / targetRatio));
      srcY = Math.floor((orientedH - srcH) / 2);
    }
  }

  const rasterFormat: 'image/jpeg' | 'image/png' | 'image/webp' =
    options.format === 'application/pdf' ? 'image/jpeg' : options.format;

  // Build cropped source canvas with user color filters applied BEFORE upscaling
  let filterStr = `brightness(${options.brightness}%) contrast(${options.contrast}%) saturate(${options.saturation}%)`;
  if ((options.sepia ?? 0) > 0) filterStr += ` sepia(${options.sepia}%)`;
  if ((options.grayscale ?? 0) > 0) filterStr += ` grayscale(${options.grayscale}%)`;
  if ((options.hueRotate ?? 0) !== 0) filterStr += ` hue-rotate(${options.hueRotate}deg)`;

  if (options.preset === 'bw') filterStr += ' grayscale(100%) contrast(110%)';
  else if (options.preset === 'vintage') filterStr += ' sepia(50%) contrast(108%) brightness(102%)';
  else if (options.preset === 'vivid') filterStr += ' saturate(140%) contrast(112%)';
  else if (options.preset === 'cool') filterStr += ' hue-rotate(14deg) saturate(110%)';
  else if (options.preset === 'warm') filterStr += ' sepia(20%) saturate(120%) brightness(103%)';
  else if (options.preset === 'dramatic') filterStr += ' contrast(132%) saturate(88%) brightness(96%)';
  else if (options.preset === 'hd-clean') filterStr += ' contrast(106%) saturate(108%)';
  else if (options.preset === 'portrait') filterStr += ' brightness(103%) contrast(105%) saturate(108%)';
  else if (options.preset === 'document-clean') filterStr += ' brightness(108%) contrast(124%) saturate(75%)';

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) {
    releaseCanvas(orientedCanvas);
    throw new Error('Canvas context not available.');
  }
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  if (rasterFormat === 'image/jpeg') {
    sCtx.fillStyle = '#ffffff';
    sCtx.fillRect(0, 0, srcW, srcH);
  }
  sCtx.filter = filterStr;
  sCtx.drawImage(orientedCanvas, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
  sCtx.filter = 'none';
  releaseCanvas(orientedCanvas);

  // Step 2: Pre-Upscale Native Cleanup (Denoise + Auto-Tone + White Balance + Shadows/Highlights)
  // Running denoise at native 1x scale cleans JPEG blocks/grain BEFORE upscaling so artifacts are NOT magnified.
  const needsPreClean =
    effDenoise > 0 ||
    effAutoClean ||
    effClarity > 0 ||
    enhanceMode !== 'off' ||
    (options.shadows ?? 0) !== 0 ||
    (options.highlights ?? 0) !== 0 ||
    (options.warmth ?? 0) !== 0;

  if (needsPreClean && srcW * srcH <= 16_777_216) {
    await yieldToMain();
    const srcImgData = sCtx.getImageData(0, 0, srcW, srcH);
    const sd = srcImgData.data;

    if (effDenoise > 0) {
      applyEdgePreservingDenoise(sd, srcW, srcH, effDenoise);
      await yieldToMain();
    }

    applyToneCleanAndRecovery(sd, srcW * srcH, {
      autoClean: effAutoClean,
      clarity: effClarity,
      shadows: options.shadows ?? 0,
      highlights: options.highlights ?? 0,
      warmth: options.warmth ?? 0,
      hdPolish: enhanceMode !== 'off',
    });

    sCtx.putImageData(srcImgData, 0, 0);
  }

  // Step 3: Compute TRUE target output dimensions (with mobile-safe RAM caps so 2K/4K Float32 buffers never OOM-crash phones)
  if (cancelled) {
    unregisterCancel();
    releaseCanvas(srcCanvas);
    throw new Error(PROCESSING_CANCELLED_TOKEN);
  }
  const maxSafeEdge = mobile ? 2560 : 4096;
  const maxSafePixels = mobile ? 6_500_000 : 16_777_216;
  const srcLongest = Math.max(srcW, srcH);
  const targetRes: PhotoTargetResolution = options.targetResolution || 'auto';

  let targetLongest = srcLongest;
  if (targetRes === '1080p') {
    targetLongest = 1920;
  } else if (targetRes === '2k') {
    targetLongest = 2560;
  } else if (targetRes === '4k') {
    targetLongest = 3840;
  } else if (targetRes === 'original') {
    targetLongest = Math.round(srcLongest * userUpscaleFactor);
  } else {
    // 'auto' mode: driven by Enhance Mode minimum (1920 / 2560 / 3840) AND user upscale factor
    targetLongest = Math.max(
      srcLongest,
      modeMinLongestEdge,
      Math.round(srcLongest * userUpscaleFactor)
    );
    if (options.maxWidth && options.maxWidth > 0 && targetLongest > options.maxWidth) {
      targetLongest = options.maxWidth;
    }
  }

  targetLongest = Math.max(1, Math.min(maxSafeEdge, targetLongest));
  const finalScale = targetLongest / Math.max(1, srcLongest);
  const safeOut = clampCanvasDimensions(srcW * finalScale, srcH * finalScale, {
    maxSide: maxSafeEdge,
    maxPixels: maxSafePixels,
  });
  const outW = safeOut.width;
  const outH = safeOut.height;
  const actualScale = Math.max(outW / Math.max(1, srcW), outH / Math.max(1, srcH));

  // Step 4: Iterative Multi-Stage Super-Resolution Upscale (<=1.42x per step) with Inter-Stage Edge Sharpening
  let currentCanvas: HTMLCanvasElement = srcCanvas;
  let currW = srcW;
  let currH = srcH;

  if (outW > currW || outH > currH) {
    const maxStepRatio = 1.42;
    let safetyIter = 0;
    while ((currW < outW || currH < outH) && safetyIter < 8) {
      safetyIter++;
      const remainScale = Math.max(outW / currW, outH / currH);
      const isFinalStep = remainScale <= maxStepRatio + 0.04;
      const nextW = isFinalStep ? outW : Math.min(outW, Math.round(currW * maxStepRatio));
      const nextH = isFinalStep ? outH : Math.min(outH, Math.round(currH * maxStepRatio));

      const stepCanvas = document.createElement('canvas');
      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      const stepCtx = stepCanvas.getContext('2d', { willReadFrequently: true });
      if (!stepCtx) {
        releaseCanvas(currentCanvas);
        throw new Error('Canvas context not available.');
      }
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      if (rasterFormat === 'image/jpeg') {
        stepCtx.fillStyle = '#ffffff';
        stepCtx.fillRect(0, 0, nextW, nextH);
      }
      stepCtx.drawImage(currentCanvas, 0, 0, currW, currH, 0, 0, nextW, nextH);
      releaseCanvas(currentCanvas);

      // Inter-stage edge reconstruction keeps edges sharp across 2x-4x super-resolution steps
      if (!isFinalStep && (effSharpen > 0 || enhanceMode !== 'off') && nextW * nextH <= 16_777_216) {
        await yieldToMain();
        const stageData = stepCtx.getImageData(0, 0, nextW, nextH);
        const stageGain = 0.45 + Math.min(0.4, (effSharpen / 100) * 0.4);
        applyInterStageEdgeBoost(stageData.data, nextW, nextH, stageGain);
        stepCtx.putImageData(stageData, 0, 0);
      }

      currentCanvas = stepCanvas;
      currW = nextW;
      currH = nextH;
      if (cancelled) {
        unregisterCancel();
        releaseCanvas(currentCanvas);
        throw new Error(PROCESSING_CANCELLED_TOKEN);
      }
      await yieldToMain();
    }
  } else if (outW < currW || outH < currH) {
    // High-quality progressive downscale when user explicitly picked a smaller resolution target
    const downCanvas = document.createElement('canvas');
    downCanvas.width = outW;
    downCanvas.height = outH;
    const dCtx = downCanvas.getContext('2d', { willReadFrequently: true });
    if (!dCtx) {
      releaseCanvas(currentCanvas);
      throw new Error('Canvas context not available.');
    }
    dCtx.imageSmoothingEnabled = true;
    dCtx.imageSmoothingQuality = 'high';
    if (rasterFormat === 'image/jpeg') {
      dCtx.fillStyle = '#ffffff';
      dCtx.fillRect(0, 0, outW, outH);
    }
    dCtx.drawImage(currentCanvas, 0, 0, currW, currH, 0, 0, outW, outH);
    releaseCanvas(currentCanvas);
    currentCanvas = downCanvas;
    currW = outW;
    currH = outH;
  }

  const canvas = currentCanvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(canvas);
    throw new Error('Canvas context not available.');
  }

  // Optional Soft Focus Blur (guaranteed cross-browser via pixel Gaussian blur fallback)
  if ((options.blur ?? 0) > 0) {
    const blurRadius = Math.max(1, Math.min(36, Math.round(options.blur || 0)));
    const imgData = ctx.getImageData(0, 0, outW, outH);
    applyPixelGaussianBlurRgba(imgData.data, outW, outH, blurRadius, 2);
    ctx.putImageData(imgData, 0, 0);
  }

  // Step 5: Final Scale-Adaptive Multi-Radius Local Clarity (Dehaze) + Unsharp Mask
  if ((effSharpen > 0 || effClarity > 0) && outW * outH <= maxSafePixels) {
    if (cancelled) {
      unregisterCancel();
      releaseCanvas(canvas);
      throw new Error(PROCESSING_CANCELLED_TOKEN);
    }
    await yieldToMain();
    const finalImgData = ctx.getImageData(0, 0, outW, outH);
    applyMultiScaleClarityAndSharpen(finalImgData.data, outW, outH, {
      sharpen: effSharpen,
      clarity: effClarity,
      actualScale: Math.max(1, actualScale),
    });
    ctx.putImageData(finalImgData, 0, 0);
  }

  // Step 6: Optional Vignette
  if ((options.vignette ?? 0) > 0) {
    const vigAlpha = Math.max(0, Math.min(0.85, (options.vignette ?? 0) / 100));
    const grad = ctx.createRadialGradient(
      outW / 2,
      outH / 2,
      Math.min(outW, outH) * 0.3,
      outW / 2,
      outH / 2,
      Math.hypot(outW, outH) * 0.56
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${vigAlpha})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
  }

  // Step 7: Optional Caption Banner
  if (options.captionText.trim()) {
    const barH = Math.max(44, Math.round(outH * 0.095));
    const barY = options.captionPosition === 'top' ? 0 : outH - barH;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = options.captionBgColor || '#072a66';
    ctx.fillRect(0, barY, outW, barH);
    ctx.globalAlpha = 1;
    ctx.fillStyle = options.captionTextColor || '#ffffff';
    ctx.font = `bold ${Math.round(barH * 0.44)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(options.captionText.trim(), outW / 2, barY + barH / 2, outW - 32);
    ctx.restore();
  }

  const maxOutEdge = Math.max(outW, outH);
  const resolutionTier =
    maxOutEdge >= 3200
      ? '4K UHD'
      : maxOutEdge >= 2200
      ? '2K QHD'
      : maxOutEdge >= 1650
      ? 'Full HD 1080p'
      : maxOutEdge >= 1200
      ? 'HD'
      : 'Standard';

  // Step 8: Export at High Bitrate (default 0.96 so 2K/4K crispness is never lost to JPEG compression)
  const baseQuality = Math.max(0.5, Math.min(1, options.quality ?? 0.96));
  try {
    let imageBlob: Blob;

    if (
      options.targetKb &&
      options.targetKb >= 15 &&
      (rasterFormat === 'image/jpeg' || rasterFormat === 'image/webp')
    ) {
      const targetBytes = Math.round(options.targetKb * 1024 * 0.98);
      let hi = baseQuality;
      let lo = 0.32;
      const bestBlob = await canvasToBlobAsync(canvas, rasterFormat, hi);
      if (bestBlob.size > targetBytes) {
        let underBest: Blob | null = null;
        for (let iter = 0; iter < 7; iter++) {
          const mid = (lo + hi) / 2;
          const probe = await canvasToBlobAsync(canvas, rasterFormat, mid);
          if (probe.size <= targetBytes) {
            underBest = probe;
            lo = mid;
          } else {
            hi = mid;
          }
        }
        imageBlob = underBest || (await canvasToBlobAsync(canvas, rasterFormat, lo));
      } else {
        imageBlob = bestBlob;
      }
    } else {
      imageBlob = await canvasToBlobAsync(canvas, rasterFormat, baseQuality);
    }

    if (options.format === 'application/pdf') {
      const { PDFDocument } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.create();
      const imgBytes = new Uint8Array(await imageBlob.arrayBuffer());
      const embedded = await pdfDoc.embedJpg(imgBytes);
      const maxPt = 842;
      const ptScale = Math.min(1, maxPt / Math.max(outW, outH));
      const pageW = Math.max(72, Math.round(outW * ptScale));
      const pageH = Math.max(72, Math.round(outH * ptScale));
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
      const pdfBytes = await pdfDoc.save();
      const pdfBlob = new Blob([pdfBytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
      return {
        blob: pdfBlob,
        width: outW,
        height: outH,
        originalWidth,
        originalHeight,
        appliedEnhanceLabel: enhanceLabel,
        resolutionTier,
        scaleMultiplier: Number(actualScale.toFixed(2)),
      };
    }

    return {
      blob: imageBlob,
      width: outW,
      height: outH,
      originalWidth,
      originalHeight,
      appliedEnhanceLabel: enhanceLabel,
      resolutionTier,
      scaleMultiplier: Number(actualScale.toFixed(2)),
    };
  } finally {
    unregisterCancel();
    releaseCanvas(canvas);
  }
}

// 47. Rotate & Flip Image (Supports Right-Angle AND Arbitrary Custom Angles -180..180)
export async function rotateImageFile(
  file: File,
  angleDeg: number,
  flipH: boolean,
  flipV: boolean,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  options?: { bgColor?: string; quality?: number }
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  const normAngle = ((angleDeg % 360) + 360) % 360;
  const rad = (angleDeg * Math.PI) / 180;

  let rawOutW = img.width;
  let rawOutH = img.height;
  if (normAngle === 90 || normAngle === 270) {
    rawOutW = img.height;
    rawOutH = img.width;
  } else if (normAngle !== 0 && normAngle !== 180) {
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    rawOutW = Math.max(1, Math.ceil(img.width * cos + img.height * sin));
    rawOutH = Math.max(1, Math.ceil(img.width * sin + img.height * cos));
  }

  // Clamp rotated bounding box safely (45-deg rotations expand canvas area up to 2x on mobile!)
  const safeRot = clampCanvasDimensions(rawOutW, rawOutH);
  const outW = safeRot.width;
  const outH = safeRot.height;
  const drawW = Math.max(1, Math.round(img.width * safeRot.scale));
  const drawH = Math.max(1, Math.round(img.height * safeRot.scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const bgColor = options?.bgColor || (format === 'image/jpeg' ? '#ffffff' : 'transparent');
    if (format === 'image/jpeg' || bgColor !== 'transparent') {
      ctx.fillStyle = bgColor === 'transparent' ? '#ffffff' : bgColor;
      ctx.fillRect(0, 0, outW, outH);
    }

    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(rad);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);

    const blob = await canvasToBlobAsync(canvas, format, Math.max(0.1, Math.min(1, options?.quality ?? 0.94)));
    return { blob, width: outW, height: outH };
  } finally {
    releaseCanvas(canvas);
  }
}

// 48. HTML to Image Renderer (Rich SVG foreignObject + Styled DOM Canvas Fallback)
export async function renderHtmlToImage(
  htmlContent: string,
  options: {
    width: number;
    bgColor: string;
    format: 'image/png' | 'image/jpeg' | 'image/webp';
    padding?: number;
    pixelScale?: 1 | 2;
    quality?: number;
    customCss?: string;
  }
): Promise<{ blob: Blob; width: number; height: number }> {
  const width = Math.max(360, Math.min(2000, options.width || 1000));
  const padding = Math.max(0, Math.min(96, options.padding ?? 36));
  const pixelScale = options.pixelScale || 1;
  const bgColor = options.bgColor || '#f8fafc';

  const parser = new DOMParser();
  const parsedDoc = parser.parseFromString(htmlContent || '<h1>Smart PDF Studio</h1><p>No HTML provided.</p>', 'text/html');

  // Remove unsafe external/script/active tags & inline event handlers so probe and SVG never run scripts
  parsedDoc
    .querySelectorAll('script, iframe, object, embed, link, meta, base, form')
    .forEach((el) => el.remove());
  parsedDoc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if (
        (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') &&
        (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))
      ) {
        el.removeAttribute(attr.name);
      }
    }
  });

  // Collect inline <style> blocks and prevent </style> tag breakout
  let inlineStyles = '';
  parsedDoc.querySelectorAll('style').forEach((s) => {
    inlineStyles += (s.textContent || '').replace(/<\/style/gi, '<\\/style');
  });
  const safeCustomCss = (options.customCss || '').replace(/<\/style/gi, '<\\/style');

  const bodyHtml = parsedDoc.body ? parsedDoc.body.innerHTML : '';
  // Estimate natural rendered height via an offscreen DOM probe
  let measuredHeight = 560;
  const probe = document.createElement('div');
  try {
    probe.style.position = 'fixed';
    probe.style.left = '-99999px';
    probe.style.top = '0';
    probe.style.width = `${width}px`;
    probe.style.padding = `${padding}px`;
    probe.style.boxSizing = 'border-box';
    probe.style.fontFamily = 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif';
    probe.style.lineHeight = '1.55';
    const probeStyle = document.createElement('style');
    probeStyle.textContent = `${inlineStyles}\n${safeCustomCss}`;
    probe.appendChild(probeStyle);
    if (parsedDoc.body) {
      Array.from(parsedDoc.body.childNodes).forEach((n) => probe.appendChild(n.cloneNode(true)));
    }
    document.body.appendChild(probe);
    measuredHeight = Math.max(320, Math.min(4000, Math.ceil(probe.scrollHeight + 16)));
  } catch {
    measuredHeight = 600;
  } finally {
    if (probe.parentNode) {
      probe.parentNode.removeChild(probe);
    }
  }

  // Primary Engine: True CSS + HTML SVG foreignObject rasterizer
  try {
    // Strip external URL images inside sanitized SVG copy so canvas export succeeds cleanly
    const cleanDoc = parser.parseFromString(bodyHtml, 'text/html');
    cleanDoc.querySelectorAll('img').forEach((imgEl) => {
      const src = imgEl.getAttribute('src') || '';
      if (!src.startsWith('data:')) {
        imgEl.remove();
      }
    });

    const serializer = new XMLSerializer();
    const wrapper = cleanDoc.createElement('div');
    wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    wrapper.setAttribute(
      'style',
      `width:${width}px;min-height:${measuredHeight}px;padding:${padding}px;box-sizing:border-box;background:${bgColor};color:#0f172a;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.55;overflow:hidden;`
    );
    const defaultCss = `
      h1{font-size:2em;font-weight:800;margin:0 0 0.45em;color:#072a66;line-height:1.2;}
      h2{font-size:1.5em;font-weight:700;margin:0.8em 0 0.4em;color:#0f172a;}
      h3{font-size:1.18em;font-weight:700;margin:0.7em 0 0.3em;}
      p{margin:0 0 0.7em;color:#334155;font-size:15px;}
      ul,ol{margin:0.5em 0 0.9em;padding-left:1.5em;color:#334155;}
      li{margin-bottom:0.3em;}
      blockquote{border-left:4px solid #0b5ed7;background:#eff6ff;padding:12px 16px;margin:0.8em 0;border-radius:0 8px 8px 0;color:#1e3a8a;}
      pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#f1f5f9;border-radius:6px;padding:2px 6px;font-size:0.9em;}
      pre{padding:12px 14px;overflow-x:auto;}
      table{width:100%;border-collapse:collapse;margin:0.8em 0;background:#ffffff;border-radius:8px;overflow:hidden;}
      th{background:#072a66;color:#ffffff;text-align:left;padding:10px 12px;font-size:13px;}
      td{border-bottom:1px solid #e2e8f0;padding:9px 12px;font-size:13px;color:#1e293b;}
    `;
    const styleNode = cleanDoc.createElement('style');
    styleNode.textContent = `${defaultCss}\n${inlineStyles}\n${safeCustomCss}`;
    wrapper.appendChild(styleNode);
    Array.from(cleanDoc.body.childNodes).forEach((n) => wrapper.appendChild(n.cloneNode(true)));

    const xhtmlStr = serializer.serializeToString(wrapper);
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${measuredHeight}"><foreignObject width="100%" height="100%">${xhtmlStr}</foreignObject></svg>`;
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

    const svgImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('SVG foreignObject load error'));
      im.src = svgDataUrl;
    });

    const safeHtmlCanvas = clampCanvasDimensions(width * pixelScale, measuredHeight * pixelScale);
    const canvas = document.createElement('canvas');
    canvas.width = safeHtmlCanvas.width;
    canvas.height = safeHtmlCanvas.height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available.');
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const effScaleX = canvas.width / width;
      const effScaleY = canvas.height / measuredHeight;
      ctx.scale(effScaleX, effScaleY);
      ctx.drawImage(svgImg, 0, 0, width, measuredHeight);

      const blob = await canvasToBlobAsync(
        canvas,
        options.format,
        Math.max(0.1, Math.min(1, options.quality ?? 0.95))
      );
      return { blob, width: canvas.width, height: canvas.height };
    } finally {
      releaseCanvas(canvas);
    }
  } catch {
    // Fallback structured DOM-to-Canvas renderer (zero taint risk)
    const blocks: Array<{ kind: 'h1' | 'h2' | 'p' | 'li' | 'quote' | 'tr'; text: string; cells?: string[] }> = [];
    parsedDoc.body.querySelectorAll('h1,h2,h3,p,li,blockquote,tr,pre').forEach((el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'tr') {
        const cells = Array.from(el.querySelectorAll('th,td')).map((c) => (c.textContent || '').trim());
        if (cells.length) blocks.push({ kind: 'tr', text: cells.join('  |  '), cells });
      } else {
        const txt = (el.textContent || '').trim();
        if (!txt) return;
        const kind = tag === 'h1' ? 'h1' : tag === 'h2' || tag === 'h3' ? 'h2' : tag === 'li' ? 'li' : tag === 'blockquote' ? 'quote' : 'p';
        blocks.push({ kind, text: txt });
      }
    });
    if (blocks.length === 0) {
      (parsedDoc.body?.innerText || htmlContent)
        .split(/\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((t) => blocks.push({ kind: 'p', text: t }));
    }

    const estH = Math.max(480, Math.min(4000, padding * 2 + blocks.length * 46));
    const safeFbCanvas = clampCanvasDimensions(width * pixelScale, estH * pixelScale);
    const canvas = document.createElement('canvas');
    canvas.width = safeFbCanvas.width;
    canvas.height = safeFbCanvas.height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available.');
      ctx.scale(canvas.width / width, canvas.height / estH);
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, width, estH);

      let y = padding + 28;
      const maxW = width - padding * 2;
      blocks.forEach((b) => {
        if (y > estH - padding) return;
        if (b.kind === 'h1') {
          ctx.fillStyle = '#072a66';
          ctx.font = 'bold 30px sans-serif';
          ctx.fillText(b.text, padding, y, maxW);
          y += 46;
        } else if (b.kind === 'h2') {
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 22px sans-serif';
          ctx.fillText(b.text, padding, y, maxW);
          y += 38;
        } else if (b.kind === 'quote') {
          ctx.fillStyle = '#eff6ff';
          ctx.fillRect(padding, y - 20, maxW, 34);
          ctx.fillStyle = '#0b5ed7';
          ctx.fillRect(padding, y - 20, 5, 34);
          ctx.fillStyle = '#1e3a8a';
          ctx.font = 'italic 16px sans-serif';
          ctx.fillText(b.text, padding + 16, y + 3, maxW - 24);
          y += 44;
        } else if (b.kind === 'tr' && b.cells) {
          const colW = maxW / Math.max(1, b.cells.length);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(padding, y - 20, maxW, 30);
          ctx.strokeStyle = '#cbd5e1';
          ctx.strokeRect(padding, y - 20, maxW, 30);
          ctx.fillStyle = '#1e293b';
          ctx.font = '14px sans-serif';
          b.cells.forEach((c, idx) => ctx.fillText(c, padding + idx * colW + 10, y, colW - 16));
          y += 32;
        } else {
          ctx.fillStyle = '#334155';
          ctx.font = '16px sans-serif';
          ctx.fillText(b.kind === 'li' ? `•  ${b.text}` : b.text, padding + (b.kind === 'li' ? 12 : 0), y, maxW - 16);
          y += 30;
        }
      });

      const blob = await canvasToBlobAsync(
        canvas,
        options.format,
        Math.max(0.1, Math.min(1, options.quality ?? 0.95))
      );
      return { blob, width: canvas.width, height: canvas.height };
    } finally {
      releaseCanvas(canvas);
    }
  }
}

// 49. Watermark Image (Text OR Logo Image + 9-Position Grid + Tile + Custom Angle + Shadow)
export type WatermarkImgPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'tile';

export async function watermarkImageFile(
  file: File,
  options: {
    mode?: 'text' | 'image';
    text: string;
    logoFile?: File | null;
    logoScalePercent?: number;
    opacity: number;
    fontSize: number;
    color: string;
    angleDeg?: number;
    shadow?: boolean;
    position: WatermarkImgPosition;
    format: 'image/jpeg' | 'image/png' | 'image/webp';
    quality?: number;
  }
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  const safeWm = clampCanvasDimensions(img.width, img.height);
  const baseW = safeWm.width;
  const baseH = safeWm.height;
  const canvas = document.createElement('canvas');
  canvas.width = baseW;
  canvas.height = baseH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available.');

    if (options.format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, baseW, baseH);
    }
    ctx.drawImage(img, 0, 0, baseW, baseH);
    const scaleRatio = Math.max(0.8, baseW / 650);
    const alpha = Math.max(0.08, Math.min(1, options.opacity || 0.45));
    const rotRad = ((options.angleDeg ?? (options.position === 'center' || options.position === 'tile' ? -25 : 0)) * Math.PI) / 180;
    const margin = 28 * scaleRatio;

    if (options.mode === 'image' && options.logoFile) {
      const logoImg = await loadImageFromFile(options.logoFile);
      const pct = Math.max(8, Math.min(80, options.logoScalePercent ?? 25)) / 100;
      const drawW = Math.round(baseW * pct);
      const drawH = Math.round((drawW * logoImg.height) / Math.max(1, logoImg.width));

      ctx.save();
      ctx.globalAlpha = alpha;
      if (options.position === 'tile') {
        const stepX = Math.max(120, drawW + 70);
        const stepY = Math.max(100, drawH + 70);
        for (let x = margin; x < baseW; x += stepX) {
          for (let y = margin; y < baseH; y += stepY) {
            ctx.save();
            ctx.translate(x + drawW / 2, y + drawH / 2);
            ctx.rotate(rotRad);
            ctx.drawImage(logoImg, -drawW / 2, -drawH / 2, drawW, drawH);
            ctx.restore();
          }
        }
      } else {
        let cx = baseW / 2;
        let cy = baseH / 2;
        if (options.position.includes('left')) cx = margin + drawW / 2;
        else if (options.position.includes('right')) cx = baseW - margin - drawW / 2;
        if (options.position.includes('top')) cy = margin + drawH / 2;
        else if (options.position.includes('bottom')) cy = baseH - margin - drawH / 2;

        ctx.translate(cx, cy);
        ctx.rotate(rotRad);
        ctx.drawImage(logoImg, -drawW / 2, -drawH / 2, drawW, drawH);
      }
      ctx.restore();
    } else {
      const px = Math.round((options.fontSize || 34) * scaleRatio);
      ctx.save();
      ctx.font = `bold ${px}px sans-serif`;
      ctx.fillStyle = options.color || '#ffffff';
      ctx.globalAlpha = alpha;
      ctx.textBaseline = 'middle';
      if (options.shadow !== false) {
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = Math.max(4, px * 0.12);
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 2;
      }

      const label = options.text.trim() || 'Smart PDF Studio';

      if (options.position === 'tile') {
        const stepX = Math.max(180, ctx.measureText(label).width + 90);
        const stepY = px * 3.4;
        ctx.textAlign = 'center';
        for (let x = 40; x < baseW + 60; x += stepX) {
          for (let y = 60; y < baseH + 60; y += stepY) {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rotRad);
            ctx.fillText(label, 0, 0);
            ctx.restore();
          }
        }
      } else {
        let cx = baseW / 2;
        let cy = baseH / 2;
        ctx.textAlign = 'center';
        if (options.position.includes('left')) {
          cx = margin;
          ctx.textAlign = 'left';
        } else if (options.position.includes('right')) {
          cx = baseW - margin;
          ctx.textAlign = 'right';
        }
        if (options.position.includes('top')) cy = margin + px * 0.5;
        else if (options.position.includes('bottom')) cy = baseH - margin - px * 0.5;

        ctx.translate(cx, cy);
        ctx.rotate(rotRad);
        ctx.fillText(label, 0, 0);
      }
      ctx.restore();
    }

    const blob = await canvasToBlobAsync(canvas, options.format, Math.max(0.1, Math.min(1, options.quality ?? 0.93)));
    return { blob, width: baseW, height: baseH };
  } finally {
    releaseCanvas(canvas);
  }
}

// 50. Blur Face / Multi-Region Privacy Redactor on Image
export interface BlurImageRegionItem {
  id: string;
  centerXPercent: number;
  centerYPercent: number;
  radiusPercent: number;
  widthPercent?: number;
  heightPercent?: number;
  shape?: 'circle' | 'rect';
}

export async function blurImageRegion(
  file: File,
  options: {
    centerXPercent: number;
    centerYPercent: number;
    radiusPercent: number;
    regions?: BlurImageRegionItem[];
    strength: number;
    style: 'gaussian' | 'pixelate' | 'blackout';
    format: 'image/jpeg' | 'image/png' | 'image/webp';
    quality?: number;
  }
): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImageFromFile(file);
  const safeBlur = clampCanvasDimensions(img.width, img.height);
  const baseW = safeBlur.width;
  const baseH = safeBlur.height;
  const canvas = document.createElement('canvas');
  canvas.width = baseW;
  canvas.height = baseH;
  let pixelatedCanvas: HTMLCanvasElement | null = null;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas context not available.');

    if (options.format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, baseW, baseH);
    }
    ctx.drawImage(img, 0, 0, baseW, baseH);

    const regions: BlurImageRegionItem[] =
      options.regions && options.regions.length > 0
        ? options.regions
        : [
            {
              id: 'default',
              centerXPercent: options.centerXPercent,
              centerYPercent: options.centerYPercent,
              radiusPercent: options.radiusPercent,
              shape: 'circle',
            },
          ];

    // Prepare pixelated buffer once if needed
    if (options.style === 'pixelate') {
      const pixelSize = Math.max(8, Math.round(options.strength * 1.15));
      const smallW = Math.max(2, Math.round(baseW / pixelSize));
      const smallH = Math.max(2, Math.round(baseH / pixelSize));
      pixelatedCanvas = document.createElement('canvas');
      pixelatedCanvas.width = baseW;
      pixelatedCanvas.height = baseH;
      const tmp = document.createElement('canvas');
      tmp.width = smallW;
      tmp.height = smallH;
      try {
        const tCtx = tmp.getContext('2d');
        const pCtx = pixelatedCanvas.getContext('2d');
        if (tCtx && pCtx) {
          if (options.format === 'image/jpeg') {
            tCtx.fillStyle = '#ffffff';
            tCtx.fillRect(0, 0, smallW, smallH);
          }
          tCtx.drawImage(img, 0, 0, smallW, smallH);
          pCtx.imageSmoothingEnabled = false;
          pCtx.drawImage(tmp, 0, 0, smallW, smallH, 0, 0, baseW, baseH);
        }
      } finally {
        releaseCanvas(tmp);
      }
    }

    for (const r of regions) {
      const cx = (r.centerXPercent / 100) * baseW;
      const cy = (r.centerYPercent / 100) * baseH;
      const radius = Math.max(16, (r.radiusPercent / 100) * Math.min(baseW, baseH));
      const rectW = Math.max(24, ((r.widthPercent ?? r.radiusPercent * 2) / 100) * baseW);
      const rectH = Math.max(20, ((r.heightPercent ?? r.radiusPercent * 1.4) / 100) * baseH);

      ctx.save();
      ctx.beginPath();
      if (r.shape === 'rect') {
        ctx.rect(cx - rectW / 2, cy - rectH / 2, rectW, rectH);
      } else {
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      }
      ctx.clip();

      if (options.style === 'blackout') {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(0, 0, baseW, baseH);
      } else if (options.style === 'pixelate' && pixelatedCanvas) {
        ctx.drawImage(pixelatedCanvas, 0, 0);
      } else {
        // Cross-browser pixel-level Gaussian blur on the ROI (100% immune to iOS Safari/WebView ignoring ctx.filter)
        const blurPx = Math.max(8, Math.round(options.strength * Math.max(1, Math.min(baseW, baseH) / 720)));
        const pad = Math.min(64, blurPx * 2);
        const halfW = r.shape === 'rect' ? rectW / 2 : radius;
        const halfH = r.shape === 'rect' ? rectH / 2 : radius;
        const roiX = Math.max(0, Math.floor(cx - halfW - pad));
        const roiY = Math.max(0, Math.floor(cy - halfH - pad));
        const roiR = Math.min(baseW, Math.ceil(cx + halfW + pad));
        const roiB = Math.min(baseH, Math.ceil(cy + halfH + pad));
        const roiW = Math.max(2, roiR - roiX);
        const roiH = Math.max(2, roiB - roiY);

        // Downscale giant ROI patches slightly for fast smooth blur + zero memory spike
        const maxPatchDim = 420;
        const patchScale = Math.min(1, maxPatchDim / Math.max(roiW, roiH));
        const pW = Math.max(2, Math.round(roiW * patchScale));
        const pH = Math.max(2, Math.round(roiH * patchScale));
        const patchCanvas = document.createElement('canvas');
        patchCanvas.width = pW;
        patchCanvas.height = pH;
        try {
          const pCtx = patchCanvas.getContext('2d', { willReadFrequently: true });
          if (pCtx) {
            pCtx.imageSmoothingEnabled = true;
            pCtx.imageSmoothingQuality = 'high';
            pCtx.drawImage(canvas, roiX, roiY, roiW, roiH, 0, 0, pW, pH);
            const patchData = pCtx.getImageData(0, 0, pW, pH);
            const scaledRadius = Math.max(3, Math.round(blurPx * patchScale));
            applyPixelGaussianBlurRgba(patchData.data, pW, pH, scaledRadius, 3);
            pCtx.putImageData(patchData, 0, 0);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(patchCanvas, 0, 0, pW, pH, roiX, roiY, roiW, roiH);
          }
        } finally {
          releaseCanvas(patchCanvas);
        }
      }
      ctx.restore();
    }

    const blob = await canvasToBlobAsync(canvas, options.format, Math.max(0.1, Math.min(1, options.quality ?? 0.93)));
    return { blob, width: baseW, height: baseH };
  } finally {
    if (pixelatedCanvas) releaseCanvas(pixelatedCanvas);
    releaseCanvas(canvas);
  }
}

// 51. Real In-Browser Image OCR via Tesseract.js + Pixel-Level Adaptive Pre-processing
export async function extractTextFromImageOcr(
  file: File,
  options: {
    language: OcrLanguageCode;
    preprocess: OcrPreprocessMode;
    outputFormat: 'txt' | 'md' | 'json';
    layoutMode?: OcrLayoutMode;
    mergeBrokenLines?: boolean;
    onProgress?: (pct: number, statusText: string) => void;
  }
): Promise<{
  blob: Blob;
  text: string;
  wordCount: number;
  confidence: number;
  fileNameExt: string;
}> {
  options.onProgress?.(10, 'Preparing image resolution & scan contrast...');
  const img = await loadImageFromFile(file);
  const maxSide = Math.max(img.width, img.height, 1);

  // Normalize resolution cleanly: upscale small screenshots, cap giant 12MP photos safely
  let scale = 1;
  if (maxSide < 1800) {
    scale = Math.min(3.0, 2000 / maxSide);
  } else if (maxSide > 3000) {
    scale = 2600 / maxSide;
  }
  const safeOcr = clampCanvasDimensions(img.width * scale, img.height * scale, {
    maxSide: isMobileImageDevice() ? 2400 : 3000,
    maxPixels: isMobileImageDevice() ? 6_000_000 : 10_000_000,
  });
  const w = safeOcr.width;
  const h = safeOcr.height;

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = w;
  rawCanvas.height = h;
  const ctx = rawCanvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(rawCanvas);
    throw new Error('Canvas context not available.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  const ocrCanvas = prepareOcrCanvasFromSource(rawCanvas, options.preprocess, 28);
  releaseCanvas(rawCanvas);

  let cancelled = false;
  let activeWorker: { terminate: () => Promise<unknown> } | null = null;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    if (activeWorker) {
      void activeWorker.terminate().catch(() => {});
    }
  });

  try {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    options.onProgress?.(22, `Initializing OCR engine (${options.language.toUpperCase()})...`);
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    const worker = await createWorker(options.language, OEM.LSTM_ONLY, {
      logger: (m) => {
        if (cancelled) return;
        if (
          (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') &&
          typeof m.progress === 'number'
        ) {
          options.onProgress?.(
            22 + Math.round(m.progress * 3),
            `Loading OCR engine core (${Math.round(m.progress * 100)}%)...`
          );
        } else if (m.status === 'loading language traineddata' && typeof m.progress === 'number') {
          options.onProgress?.(
            25 + Math.round(m.progress * 10),
            `Downloading ${options.language.toUpperCase()} language pack (${Math.round(m.progress * 100)}%)...`
          );
        } else if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          options.onProgress?.(
            Math.min(94, 36 + Math.round(m.progress * 58)),
            `Recognizing text (${Math.round(m.progress * 100)}%)...`
          );
        }
      },
    });
    activeWorker = worker;

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    const layoutMode = options.layoutMode || 'auto';
    await worker.setParameters({
      tessedit_pageseg_mode: resolveTesseractPsm(layoutMode, PSM as unknown as Record<string, string>) as never,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });

    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    const { data } = await worker.recognize(
      ocrCanvas,
      layoutMode === 'auto-rotate' ? { rotateAuto: true } : undefined
    );
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    releaseCanvas(ocrCanvas);

    let extracted = cleanRecognizedOcrText(data.text || '');
    if (extracted && options.mergeBrokenLines) {
      extracted = mergeLinesIntoParagraphs(extracted);
    }

    const confidence = Math.round(data.confidence || 0);
    const words = extracted ? extracted.split(/\s+/).filter(Boolean).length : 0;

    const finalBody =
      extracted ||
      '(No readable text detected in this image. Try switching Pre-processing to Sharp B&W, changing Layout Mode to Sparse/Auto-Rotate, or selecting the matching language.)';
    let finalOut = finalBody;
    let mime = 'text/plain;charset=utf-8';
    let ext = 'txt';

    if (options.outputFormat === 'md') {
      finalOut = `# Image OCR Extract: ${file.name}\n\n- **Language**: ${options.language}\n- **Confidence**: ${confidence}%\n- **Words**: ${words}\n\n---\n\n${finalBody}`;
      mime = 'text/markdown;charset=utf-8';
      ext = 'md';
    } else if (options.outputFormat === 'json') {
      finalOut = JSON.stringify(
        {
          fileName: file.name,
          dimensions: `${img.width}x${img.height}`,
          language: options.language,
          preprocess: options.preprocess,
          layoutMode,
          confidencePercent: confidence,
          wordCount: words,
          lines: extracted ? extracted.split(/\r?\n/) : [],
          text: extracted,
        },
        null,
        2
      );
      mime = 'application/json;charset=utf-8';
      ext = 'json';
    }

    const blob = new Blob([finalOut], { type: mime });
    return {
      blob,
      text: finalOut,
      wordCount: words,
      confidence,
      fileNameExt: ext,
    };
  } catch (err) {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
    throw err;
  } finally {
    unregisterCancel();
    releaseCanvas(ocrCanvas);
    if (activeWorker) {
      await activeWorker.terminate().catch(() => {});
      activeWorker = null;
    }
  }
}

// 52. Real Sign Image Processor (Pure Realistic Transparent Ink / Drawn / Uploaded / Typed / Official Stamp)
export async function signImageFile(
  file: File,
  options: {
    mode: 'draw' | 'type' | 'stamp' | 'upload';
    drawnSignatureDataUrl?: string;
    hasDrawnSignature?: boolean;
    uploadedSignatureDataUrl?: string;
    uploadedRemoveWhiteBg?: boolean;
    typedFontStyle?: 'serif-italic' | 'cursive' | 'bold-sans';
    stampStyle?: 'round' | 'oval' | 'rect' | 'photo';
    stampCanvasDataUrl?: string;
    hasStampedPad?: boolean;
    extractedStampPhotoUrl?: string;
    signerName: string;
    signerTitle: string;
    inkColor: string;
    addDate: boolean;
    showCardBg: boolean;
    placement: 'bottom-right' | 'bottom-left' | 'bottom-center' | 'top-right' | 'top-left' | 'center' | 'custom';
    customXPercent?: number;
    customYPercent?: number;
    scalePercent: number;
    opacity: number;
    format: 'image/png' | 'image/jpeg' | 'image/webp';
    quality?: number;
  }
): Promise<{ blob: Blob; width: number; height: number }> {
  const { computeRealisticSignatureSize, renderUnifiedSignatureCanvas } = await import(
    './heavyEngines/signatureArtwork'
  );
  const img = await loadImageFromFile(file);
  const safeSign = clampCanvasDimensions(img.width, img.height);
  const baseW = safeSign.width;
  const baseH = safeSign.height;
  const canvas = document.createElement('canvas');
  canvas.width = baseW;
  canvas.height = baseH;
  let sigArtworkCanvas: HTMLCanvasElement | null = null;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available.');

    if (options.format === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, baseW, baseH);
    }
    ctx.drawImage(img, 0, 0, baseW, baseH);

    const renderedSig = await renderUnifiedSignatureCanvas({
      mode: options.mode,
      drawnSignatureDataUrl: options.drawnSignatureDataUrl,
      hasDrawnSignature: options.hasDrawnSignature,
      uploadedSignatureDataUrl: options.uploadedSignatureDataUrl,
      uploadedRemoveWhiteBg: options.uploadedRemoveWhiteBg,
      typedFontStyle: options.typedFontStyle,
      stampStyle: options.stampStyle,
      stampCanvasDataUrl: options.stampCanvasDataUrl,
      hasStampedPad: options.hasStampedPad,
      extractedStampPhotoUrl: options.extractedStampPhotoUrl,
      signerName: options.signerName,
      signerTitle: options.signerTitle,
      inkColor: options.inkColor,
      addDate: options.addDate,
      showCardBg: options.showCardBg,
    });
    sigArtworkCanvas = renderedSig.canvas;

    const scaleFrac = Math.max(0.12, Math.min(0.65, (options.scalePercent || 28) / 100));
    const { sigW: rawSigW, sigH: rawSigH } = computeRealisticSignatureSize(
      baseW,
      baseH,
      scaleFrac,
      renderedSig.badgeAspectRatio,
      options.mode === 'stamp'
    );
    const sigW = Math.max(12, Math.round(rawSigW));
    const sigH = Math.max(12, Math.round(rawSigH));

    const margin = Math.max(16, Math.round(baseW * 0.03));

    let boxX = baseW - sigW - margin;
    let boxY = baseH - sigH - margin;
    if (options.placement === 'bottom-left') {
      boxX = margin;
      boxY = baseH - sigH - margin;
    } else if (options.placement === 'bottom-center') {
      boxX = Math.round((baseW - sigW) / 2);
      boxY = baseH - sigH - margin;
    } else if (options.placement === 'top-right') {
      boxX = baseW - sigW - margin;
      boxY = margin;
    } else if (options.placement === 'top-left') {
      boxX = margin;
      boxY = margin;
    } else if (options.placement === 'center') {
      boxX = Math.round((baseW - sigW) / 2);
      boxY = Math.round((baseH - sigH) / 2);
    } else if (options.placement === 'custom') {
      const cx = Math.max(5, Math.min(95, options.customXPercent ?? 75)) / 100;
      const cy = Math.max(5, Math.min(95, options.customYPercent ?? 82)) / 100;
      boxX = Math.max(4, Math.min(baseW - sigW - 4, Math.round(cx * baseW - sigW / 2)));
      boxY = Math.max(4, Math.min(baseH - sigH - 4, Math.round(cy * baseH - sigH / 2)));
    }

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = Math.max(0.25, Math.min(1, options.opacity ?? 1));
    ctx.drawImage(sigArtworkCanvas, boxX, boxY, sigW, sigH);
    ctx.restore();

    const blob = await canvasToBlobAsync(
      canvas,
      options.format,
      Math.max(0.1, Math.min(1, options.quality ?? 0.94))
    );
    return { blob, width: baseW, height: baseH };
  } finally {
    if (sigArtworkCanvas) releaseCanvas(sigArtworkCanvas);
    releaseCanvas(canvas);
  }
}

// 53. Color Picker & Dominant Image Palette Extractor
export interface ExtractedColorSwatch {
  hex: string;
  rgb: string;
  hsl: string;
  cmyk: string;
  percent: number;
}

export async function extractImageDominantColors(
  file: File,
  maxColors = 6
): Promise<ExtractedColorSwatch[]> {
  const img = await loadImageFromFile(file);
  const sampleSize = 96;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
    const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

    const buckets = new Map<string, { rSum: number; gSum: number; bSum: number; count: number }>();
    let totalPixels = 0;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      totalPixels++;
      const qr = data[i] >> 4;
      const qg = data[i + 1] >> 4;
      const qb = data[i + 2] >> 4;
      const key = `${qr},${qg},${qb}`;
      const prev = buckets.get(key) || { rSum: 0, gSum: 0, bSum: 0, count: 0 };
      prev.rSum += data[i];
      prev.gSum += data[i + 1];
      prev.bSum += data[i + 2];
      prev.count++;
      buckets.set(key, prev);
    }

    const sorted = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
    const picked: Array<{ r: number; g: number; b: number; count: number }> = [];

    for (const b of sorted) {
      const r = Math.round(b.rSum / b.count);
      const g = Math.round(b.gSum / b.count);
      const bl = Math.round(b.bSum / b.count);
      const tooClose = picked.some(
        (p) => Math.hypot(p.r - r, p.g - g, p.b - bl) < 42
      );
      if (!tooClose) {
        picked.push({ r, g, b: bl, count: b.count });
        if (picked.length >= maxColors) break;
      }
    }

    return picked.map((p) => {
      const fmts = rgbToColorFormats(p.r, p.g, p.b);
      return {
        ...fmts,
        percent: totalPixels > 0 ? Math.max(1, Math.round((p.count / totalPixels) * 100)) : 0,
      };
    });
  } finally {
    releaseCanvas(canvas);
  }
}

export async function generateColorPaletteExportBlob(
  swatches: ExtractedColorSwatch[],
  primary: { hex: string; rgb: string; hsl: string; cmyk: string },
  format: 'png' | 'css' | 'json' | 'txt'
): Promise<{ blob: Blob; previewDataUrl?: string; reportText: string; ext: string }> {
  const list = swatches.length > 0 ? swatches : [{ ...primary, percent: 100 }];
  const reportText = [
    `Primary Picked Color: ${primary.hex.toUpperCase()}`,
    `RGB:  ${primary.rgb}`,
    `HSL:  ${primary.hsl}`,
    `CMYK: ${primary.cmyk}`,
    '',
    `Extracted Palette (${list.length} colors):`,
    ...list.map((c, i) => `${i + 1}. ${c.hex.toUpperCase()} | ${c.rgb} | ${c.hsl} (${c.percent}%)`),
  ].join('\n');

  if (format === 'css') {
    const css = `:root {\n  --color-primary: ${primary.hex};\n${list
      .map((c, idx) => `  --palette-${idx + 1}: ${c.hex}; /* ${c.rgb} */`)
      .join('\n')}\n}\n`;
    return { blob: new Blob([css], { type: 'text/css;charset=utf-8' }), reportText: css, ext: 'css' };
  }
  if (format === 'json') {
    const json = JSON.stringify({ primary, palette: list }, null, 2);
    return { blob: new Blob([json], { type: 'application/json;charset=utf-8' }), reportText: json, ext: 'json' };
  }
  if (format === 'txt') {
    return { blob: new Blob([reportText], { type: 'text/plain;charset=utf-8' }), reportText, ext: 'txt' };
  }

  // Visual PNG Palette Swatch Card
  const cardW = 840;
  const cardH = 380;
  const canvas = document.createElement('canvas');
  canvas.width = cardW;
  canvas.height = cardH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas not available.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cardW, cardH);

    ctx.fillStyle = '#072a66';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('COLOR PALETTE & EYEDROPPER SWATCH CARD', 32, 46);

    ctx.fillStyle = primary.hex;
    ctx.fillRect(32, 68, 96, 68);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(32, 68, 96, 68);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(`PRIMARY: ${primary.hex.toUpperCase()}`, 144, 92);
    ctx.font = '14px monospace';
    ctx.fillStyle = '#475569';
    ctx.fillText(`${primary.rgb}  •  ${primary.hsl}`, 144, 116);
    ctx.fillText(primary.cmyk, 144, 136);

    const count = list.length;
    const gap = 14;
    const swW = (cardW - 64 - gap * (count - 1)) / count;
    list.forEach((sw, i) => {
      const x = 32 + i * (swW + gap);
      ctx.fillStyle = sw.hex;
      ctx.fillRect(x, 168, swW, 132);
      ctx.strokeStyle = '#e2e8f0';
      ctx.strokeRect(x, 168, swW, 132);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(sw.hex.toUpperCase(), x, 322);
      ctx.fillStyle = '#64748b';
      ctx.font = '12px sans-serif';
      ctx.fillText(`${sw.percent}% share`, x, 342);
    });

    const previewDataUrl = canvas.toDataURL('image/png');
    const blob = await canvasToBlobAsync(canvas, 'image/png', 0.95);
    return { blob, previewDataUrl, reportText, ext: 'png' };
  } finally {
    releaseCanvas(canvas);
  }
}
