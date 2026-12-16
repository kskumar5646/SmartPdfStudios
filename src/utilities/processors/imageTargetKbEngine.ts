/**
 * Dedicated Studio-Grade Target-KB & Govt-Portal Image Compression Engine
 * Used by the Image Compressor tool (`compressImageToTargetSize` & `compressImageFile`).
 *
 * Capabilities:
 * 1. FULL ORIGINAL RESOLUTION FIRST — preserves original W×H whenever MozJPEG / WebP / PNG-8
 *    fits cleanly inside the KB budget (or uses exact exam dimensions when requested).
 * 2. TRUE MOZJPEG WASM — Baseline SOF0 mode for 100% Govt Exam portal compatibility (NIC, TCS iON,
 *    NSDL PAN, UPSC, SSC, IBPS, NTA) + Progressive SOF2 mode for maximum web/photo efficiency.
 * 3. MIN–MAX KB BAND + 4 KB FLOOR — hits strict exam portal ranges (e.g. 4–30 KB, 10–20 KB, 20–50 KB)
 *    with 1000-byte / 1024-byte safety margin and standards-compliant JPEG COM padding if needed.
 * 4. EXACT JFIF APP0 DPI INJECTOR — writes real 200 DPI / 300 DPI density tags for PAN/IBPS/SSC portals.
 * 5. SIGNATURE WHITE-PAPER CLEANER + FACE-SAFE SMART CROP + OPTIONAL NAME & DATE STRIP.
 * 6. TRUE INDEXED PNG-8 QUANTIZATION (Median-Cut + Floyd-Steinberg + Deflate).
 */

import mozjpegEncFactory, {
  type EncodeOptions,
  type MozJPEGModule,
  type MozJpegColorSpace,
} from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';
import mozjpegWasmAssetUrl from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url';
import {
  applySmartPhotoClarity,
  canvasToBlobAsync,
  clampCanvasDimensions,
  drawImageProgressiveCrisp,
  loadImageFromFile,
  releaseCanvas,
  yieldToMain,
} from './shared';

export interface TargetKbCompressOptions {
  sharpenBoost?: boolean;
  clarityPriority?: 'sharp' | 'balanced' | 'dimensions';
  autoSharpFormat?: boolean;
  contentProfile?: 'auto' | 'photo' | 'document';
  strictSafetyMargin?: boolean;
  /** Minimum target size in KB (for strict Govt Exam ranges like 20–50 KB or 10–20 KB). */
  minTargetKb?: number;
  /** Force Baseline SOF0 JPEG for maximum compatibility with Indian Govt portals (NIC/NSDL/TCS iON). */
  baselineJpeg?: boolean;
  /** Embed real JFIF APP0 DPI density metadata (e.g. 200 or 300 DPI for SSC/IBPS/PAN). */
  targetDpi?: number;
  /** Exact target pixel dimensions (for Govt Exam photo/signature presets). */
  exactWidth?: number;
  exactHeight?: number;
  /** Framing mode when exactWidth & exactHeight are set: face-safe cover crop or clean white contain. */
  fitMode?: 'cover-face' | 'contain-white';
  /** Whiten grey/yellow camera paper & sharpen ink strokes for crisp 4–30 KB signatures. */
  signatureClean?: boolean;
  /** Optional Name & Date of Photo strip at bottom of passport photo (SSC/RRB/State forms). */
  nameDateCaption?: { name?: string; date?: string };
  /** Use 1000-byte decimal KB ceiling & 1024-byte floor so no portal counter rejects rounding. */
  decimalKbSafety?: boolean;
}

export interface TargetKbCompressResult {
  blob: Blob;
  width: number;
  height: number;
  appliedQuality: number;
  usedFormat: 'image/jpeg' | 'image/png' | 'image/webp';
  withinTarget: boolean;
  withinMinRange?: boolean;
  dpi?: number;
  isBaselineJpeg?: boolean;
}

// ============================================================================
// 1. Dedicated MozJPEG WASM Loader (Baseline + Progressive)
// ============================================================================
let imgMozJpegPromise: Promise<MozJPEGModule | null> | null = null;
let imgMozJpegDisabled = false;

function resolveWasmUrl(assetUrl: string): string {
  try {
    if (typeof window !== 'undefined' && window.location?.href) {
      return new URL(assetUrl, window.location.href).href;
    }
    if (typeof self !== 'undefined' && self.location?.href) {
      return new URL(assetUrl, self.location.href).href;
    }
  } catch {
    // ignore URL resolution edge cases
  }
  return assetUrl;
}

async function getImgMozJpegModule(): Promise<MozJPEGModule | null> {
  if (imgMozJpegDisabled || typeof WebAssembly === 'undefined') return null;
  if (!imgMozJpegPromise) {
    imgMozJpegPromise = (async () => {
      try {
        const resolved = resolveWasmUrl(mozjpegWasmAssetUrl);
        return await mozjpegEncFactory({
          noInitialRun: true,
          locateFile: (filePath: string) =>
            filePath.endsWith('.wasm') ? resolved : filePath,
        });
      } catch {
        imgMozJpegDisabled = true;
        return null;
      }
    })();
  }
  return imgMozJpegPromise;
}

function isMonochromeRgba(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  const totalPx = width * height;
  if (totalPx <= 0) return false;
  const step = Math.max(1, Math.floor(totalPx / 4096));
  let chromatic = 0;
  let sampled = 0;
  for (let p = 0; p < totalPx; p += step) {
    const o = p * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    if (Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) > 12) {
      chromatic++;
      if (chromatic > 16) return false;
    }
    sampled++;
  }
  return sampled > 0 && chromatic / sampled < 0.004;
}

/**
 * Injects or updates a standards-compliant 18-byte JFIF APP0 DPI header (e.g., 200 or 300 DPI)
 * right after the JPEG SOI marker (`0xFF 0xD8`), without touching image pixel data.
 */
async function injectJpegDpiHeader(blob: Blob, dpi: number): Promise<Blob> {
  const safeDpi = Math.max(72, Math.min(1200, Math.round(dpi)));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return blob;
  }

  // Build standard 18-byte JFIF 1.01 APP0 segment with units=1 (dots per inch)
  const app0 = new Uint8Array(18);
  app0[0] = 0xff;
  app0[1] = 0xe0;
  app0[2] = 0x00;
  app0[3] = 0x10; // length = 16
  app0[4] = 0x4a; // 'J'
  app0[5] = 0x46; // 'F'
  app0[6] = 0x49; // 'I'
  app0[7] = 0x46; // 'F'
  app0[8] = 0x00;
  app0[9] = 0x01; // major 1
  app0[10] = 0x01; // minor 1
  app0[11] = 0x01; // density units: 1 = pixels per inch (DPI)
  app0[12] = (safeDpi >> 8) & 0xff;
  app0[13] = safeDpi & 0xff;
  app0[14] = (safeDpi >> 8) & 0xff;
  app0[15] = safeDpi & 0xff;
  app0[16] = 0x00; // no thumbnail X
  app0[17] = 0x00; // no thumbnail Y

  // Check if existing APP0 JFIF segment is right at offset 2
  if (
    bytes.length >= 20 &&
    bytes[2] === 0xff &&
    bytes[3] === 0xe0 &&
    bytes[6] === 0x4a &&
    bytes[7] === 0x46 &&
    bytes[8] === 0x49 &&
    bytes[9] === 0x46 &&
    bytes[10] === 0x00
  ) {
    const segLen = (bytes[4] << 8) | bytes[5];
    const restStart = 4 + segLen;
    if (restStart <= bytes.length) {
      const out = new Uint8Array(2 + app0.length + (bytes.length - restStart));
      out[0] = 0xff;
      out[1] = 0xd8;
      out.set(app0, 2);
      out.set(bytes.subarray(restStart), 2 + app0.length);
      return new Blob([out], { type: 'image/jpeg' });
    }
  }

  // Otherwise insert APP0 right after SOI
  const out = new Uint8Array(bytes.length + app0.length);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(app0, 2);
  out.set(bytes.subarray(2), 2 + app0.length);
  return new Blob([out], { type: 'image/jpeg' });
}

/**
 * Safely pads a valid JPEG with standard JPEG COM (`0xFF 0xFE`) metadata comment segment(s)
 * ONLY when a strict Govt Exam portal requires a minimum file size (e.g. >= 10 KB or >= 20 KB)
 * and even maximum-quality encoding was smaller than the portal's minimum threshold.
 */
async function padJpegToMinBytes(blob: Blob, desiredBytes: number): Promise<Blob> {
  if (blob.size >= desiredBytes) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return blob;
  }

  // Find insertion offset right after initial APP0/APP1 header (never splits SOI or APP0 JFIF!)
  let insertAt = 2;
  if (bytes.length >= 6 && bytes[2] === 0xff && bytes[3] === 0xe0) {
    const segLen = (bytes[4] << 8) | bytes[5];
    if (4 + segLen < bytes.length) {
      insertAt = 4 + segLen;
    }
  }

  let needed = desiredBytes - bytes.length;
  const chunks: Uint8Array[] = [];
  while (needed > 4) {
    // Each COM segment: 2 bytes marker (FF FE) + 2 bytes length + payload (max 65000)
    const segPayload = Math.min(64000, needed - 4);
    const segLenField = segPayload + 2;
    const seg = new Uint8Array(4 + segPayload);
    seg[0] = 0xff;
    seg[1] = 0xfe;
    seg[2] = (segLenField >> 8) & 0xff;
    seg[3] = segLenField & 0xff;
    seg.fill(0x20, 4); // benign ASCII space padding
    chunks.push(seg);
    needed -= seg.length;
  }

  if (chunks.length === 0) return blob;
  const padTotal = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(bytes.length + padTotal);
  out.set(bytes.subarray(0, insertAt), 0);
  let cursor = insertAt;
  for (const ch of chunks) {
    out.set(ch, cursor);
    cursor += ch.length;
  }
  out.set(bytes.subarray(insertAt), cursor);
  return new Blob([out], { type: 'image/jpeg' });
}

/**
 * Encodes raw RGBA pixels into a studio-grade MozJPEG Blob.
 * Supports both Baseline Standard JPEG (`SOF0` for Govt portals) and Progressive JPEG (`SOF2`).
 */
async function encodeMozJpeg(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quality01: number,
  options?: { crispChroma?: boolean; isGray?: boolean; fastTrellis?: boolean; baseline?: boolean }
): Promise<Blob | null> {
  const mod = await getImgMozJpegModule();
  if (!mod) return null;

  const qInt = Math.max(12, Math.min(96, Math.round(quality01 * 100)));
  const isGray = options?.isGray ?? false;
  const colorSpace = (isGray ? 1 : 3) as MozJpegColorSpace;
  const chromaSubsample = isGray ? 1 : options?.crispChroma ? 1 : 2;
  const fast = Boolean(options?.fastTrellis);
  const useBaseline = Boolean(options?.baseline);

  const encodeOptions: EncodeOptions = {
    quality: qInt,
    baseline: useBaseline,
    arithmetic: false,
    progressive: !useBaseline,
    optimize_coding: true,
    smoothing: 0,
    color_space: colorSpace,
    quant_table: 3, // MozJPEG psychovisual ImageMagick/Robidoux table — crisp faces & text!
    trellis_multipass: !fast,
    trellis_opt_zero: true,
    trellis_opt_table: !fast,
    trellis_loops: 1,
    auto_subsample: false,
    chroma_subsample: chromaSubsample,
    separate_chroma_quality: false,
    chroma_quality: qInt,
  };

  try {
    const pixelBytes: BufferSource =
      rgba.buffer instanceof ArrayBuffer
        ? new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)
        : new Uint8Array(rgba);
    const view = mod.encode(pixelBytes, width, height, encodeOptions);
    if (!view || view.byteLength < 64) return null;
    const owned = new Uint8Array(view.byteLength);
    owned.set(view);
    return new Blob([owned], { type: 'image/jpeg' });
  } catch {
    return null;
  }
}

/**
 * Halo-free thresholded luminance edge sharpening ONLY for downscaled canvases.
 */
function applyHaloFreeDownscaleSharpen(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): void {
  if (width < 4 || height < 4 || strength <= 0.01) return;
  const totalPx = width * height;
  const lum = new Uint8Array(totalPx);
  for (let p = 0, o = 0; p < totalPx; p++, o += 4) {
    lum[p] = (77 * rgba[o] + 150 * rgba[o + 1] + 29 * rgba[o + 2]) >> 8;
  }

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const c = lum[idx];
      const avg4 = (lum[idx - 1] + lum[idx + 1] + lum[idx - width] + lum[idx + width]) >> 2;
      const diff = c - avg4;
      if (diff <= 4 && diff >= -4) continue;
      let boost = Math.round(diff * strength);
      if (boost > 18) boost = 18;
      else if (boost < -18) boost = -18;
      const o = idx * 4;
      const nr = rgba[o] + boost;
      const ng = rgba[o + 1] + boost;
      const nb = rgba[o + 2] + boost;
      rgba[o] = nr > 255 ? 255 : nr < 0 ? 0 : nr;
      rgba[o + 1] = ng > 255 ? 255 : ng < 0 ? 0 : ng;
      rgba[o + 2] = nb > 255 ? 255 : nb < 0 ? 0 : nb;
    }
  }
}

/**
 * White-Paper Signature & Declaration Cleaner:
 * Automatically detects the photographed paper brightness (even under dim/yellow indoor lights),
 * whitens the background to pure #FFFFFF, and deepens blue/black ink cleanly with anti-aliased edges.
 * Dramatically improves sharpness AND cuts file size by 40–55% for 4 KB–20 KB exam signatures!
 */
function applySignatureWhitePaperClean(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): void {
  const totalPx = width * height;
  if (totalPx <= 0) return;

  // Build luminance histogram to find the paper background peak (top 72nd–88th percentile)
  const hist = new Uint32Array(256);
  for (let p = 0, o = 0; p < totalPx; p++, o += 4) {
    const lum = (77 * rgba[o] + 150 * rgba[o + 1] + 29 * rgba[o + 2]) >> 8;
    hist[lum]++;
  }

  const target75 = Math.floor(totalPx * 0.72);
  let acc = 0;
  let paperLum = 215;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target75) {
      paperLum = v;
      break;
    }
  }

  // Guard against inverted or solid-black images
  if (paperLum < 95) return;

  const whiteCut = Math.max(120, Math.min(242, Math.round(paperLum * 0.88)));
  const inkAnchor = Math.max(25, Math.round(whiteCut * 0.42));
  const span = Math.max(24, whiteCut - inkAnchor);

  for (let p = 0, o = 0; p < totalPx; p++, o += 4) {
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const lum = (77 * r + 150 * g + 29 * b) >> 8;

    if (lum >= whiteCut) {
      rgba[o] = 255;
      rgba[o + 1] = 255;
      rgba[o + 2] = 255;
    } else if (lum <= inkAnchor) {
      // Deepen dark ink while keeping authentic blue vs black pen color
      rgba[o] = Math.max(0, Math.round(r * 0.62));
      rgba[o + 1] = Math.max(0, Math.round(g * 0.62));
      rgba[o + 2] = Math.max(0, Math.round(b * 0.72));
    } else {
      // Smooth S-curve anti-aliased transition between ink edge and pure white paper
      const t = (lum - inkAnchor) / span; // 0..1
      const s = t * t * (3 - 2 * t);
      const targetLum = inkAnchor * 0.62 + s * (255 - inkAnchor * 0.62);
      const ratio = targetLum / Math.max(1, lum);
      const nr = Math.round(r * ratio + (255 - r * ratio) * (s * 0.45));
      const ng = Math.round(g * ratio + (255 - g * ratio) * (s * 0.45));
      const nb = Math.round(b * ratio + (255 - b * ratio) * (s * 0.35));
      rgba[o] = nr > 255 ? 255 : nr < 0 ? 0 : nr;
      rgba[o + 1] = ng > 255 ? 255 : ng < 0 ? 0 : ng;
      rgba[o + 2] = nb > 255 ? 255 : nb < 0 ? 0 : nb;
    }
  }
}

/**
 * Draws an image into exact target pixel dimensions without distortion:
 * - 'cover-face': Face-safe smart crop (centers horizontally, upper-biased 25% vertically so heads stay intact)
 * - 'contain-white': Fits entire image cleanly inside white background with subtle margin (no signature clipping)
 * Optionally renders a crisp SSC/RRB Name + Date of Photo strip at the bottom inside the exact frame.
 */
function renderExactDimensionCanvas(
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
  fitMode: 'cover-face' | 'contain-white',
  bgColor: string,
  format: 'image/jpeg' | 'image/png' | 'image/webp',
  nameDateCaption?: { name?: string; date?: string }
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(16, Math.round(targetW));
  canvas.height = Math.max(16, Math.round(targetH));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const cleanName = (nameDateCaption?.name || '').trim();
  const cleanDate = (nameDateCaption?.date || '').trim();
  const hasCaption = Boolean(cleanName || cleanDate);
  const stripH = hasCaption ? Math.max(24, Math.round(canvas.height * (cleanName && cleanDate ? 0.17 : 0.11))) : 0;
  const photoH = Math.max(16, canvas.height - stripH);

  if (format === 'image/jpeg' || fitMode === 'contain-white') {
    ctx.fillStyle = fitMode === 'contain-white' ? '#ffffff' : bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const srcW = Math.max(1, img.width);
  const srcH = Math.max(1, img.height);
  const srcRatio = srcW / srcH;
  const dstRatio = canvas.width / photoH;

  if (fitMode === 'cover-face') {
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcRatio > dstRatio) {
      // Source wider than target: crop left/right symmetrically
      sw = srcH * dstRatio;
      sx = (srcW - sw) * 0.5;
    } else if (srcRatio < dstRatio) {
      // Source taller than target: upper-bias (25% from top) so candidate's head/face isn't cropped!
      sh = srcW / dstRatio;
      sy = (srcH - sh) * 0.25;
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, photoH);
  } else {
    // Contain with subtle 3% safe white padding so signature strokes never touch the border
    const padX = Math.max(2, Math.round(canvas.width * 0.03));
    const padY = Math.max(2, Math.round(photoH * 0.04));
    const innerW = Math.max(8, canvas.width - padX * 2);
    const innerH = Math.max(8, photoH - padY * 2);
    const scale = Math.min(innerW / srcW, innerH / srcH);
    const dw = Math.max(1, Math.round(srcW * scale));
    const dh = Math.max(1, Math.round(srcH * scale));
    const dx = Math.round((canvas.width - dw) * 0.5);
    const dy = Math.round((photoH - dh) * 0.5);
    ctx.drawImage(img, 0, 0, srcW, srcH, dx, dy, dw, dh);
  }

  // Optional crisp white Name + Date of Photo strip at bottom
  if (hasCaption && stripH > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, photoH, canvas.width, stripH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, photoH + 0.5);
    ctx.lineTo(canvas.width, photoH + 0.5);
    ctx.stroke();

    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxTextW = canvas.width - 10;

    const drawFittedLine = (text: string, centerY: number, basePx: number) => {
      let fontPx = Math.max(8, Math.round(basePx));
      ctx.font = `700 ${fontPx}px Arial, Helvetica, sans-serif`;
      while (fontPx > 7 && ctx.measureText(text).width > maxTextW) {
        fontPx--;
        ctx.font = `700 ${fontPx}px Arial, Helvetica, sans-serif`;
      }
      ctx.fillText(text, canvas.width * 0.5, centerY, maxTextW);
    };

    if (cleanName && cleanDate) {
      drawFittedLine(cleanName.toUpperCase(), photoH + stripH * 0.32, stripH * 0.34);
      drawFittedLine(`DOP: ${cleanDate}`, photoH + stripH * 0.72, stripH * 0.31);
    } else if (cleanName) {
      drawFittedLine(cleanName.toUpperCase(), photoH + stripH * 0.52, stripH * 0.48);
    } else if (cleanDate) {
      drawFittedLine(`DOP: ${cleanDate}`, photoH + stripH * 0.52, stripH * 0.48);
    }
  }

  return canvas;
}

// ============================================================================
// 2. True In-Browser Indexed PNG-8 Quantizer (Median-Cut + Floyd-Steinberg + Deflate)
// ============================================================================
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

async function zlibDeflateRaw(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    writer.write(copy).catch(() => {});
    writer.close().catch(() => {});
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

interface ColorBucket {
  pixels: Uint32Array;
  weights: Uint32Array;
  count: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  aMin: number;
  aMax: number;
  totalWeight: number;
}

function computeBucketBounds(
  pixels: Uint32Array,
  weights: Uint32Array,
  count: number
): ColorBucket {
  let rMin = 255, rMax = 0;
  let gMin = 255, gMax = 0;
  let bMin = 255, bMax = 0;
  let aMin = 255, aMax = 0;
  let totalWeight = 0;
  for (let i = 0; i < count; i++) {
    const c = pixels[i];
    const r = (c >>> 16) & 0xff;
    const g = (c >>> 8) & 0xff;
    const b = c & 0xff;
    const a = (c >>> 24) & 0xff;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    if (a < aMin) aMin = a;
    if (a > aMax) aMax = a;
    totalWeight += weights[i];
  }
  return { pixels, weights, count, rMin, rMax, gMin, gMax, bMin, bMax, aMin, aMax, totalWeight };
}

function buildMedianCutPalette(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number
): Uint8Array {
  const totalPx = width * height;
  const hist = new Map<number, number>();
  const step = totalPx > 500_000 ? Math.floor(totalPx / 250_000) : 1;
  for (let p = 0; p < totalPx; p += step) {
    const o = p * 4;
    const a = rgba[o + 3] < 12 ? 0 : (rgba[o + 3] & 0xf8) | 0x04;
    const r = a === 0 ? 0 : (rgba[o] & 0xf8) | 0x04;
    const g = a === 0 ? 0 : (rgba[o + 1] & 0xf8) | 0x04;
    const b = a === 0 ? 0 : (rgba[o + 2] & 0xf8) | 0x04;
    const key = (((a << 24) | (r << 16) | (g << 8) | b) >>> 0);
    hist.set(key, (hist.get(key) || 0) + 1);
  }

  const uniqueCount = hist.size;
  const initPixels = new Uint32Array(uniqueCount);
  const initWeights = new Uint32Array(uniqueCount);
  let idx = 0;
  hist.forEach((w, k) => {
    initPixels[idx] = k;
    initWeights[idx] = w;
    idx++;
  });

  if (uniqueCount === 0) {
    return new Uint8Array([255, 255, 255, 255]);
  }

  const buckets: ColorBucket[] = [computeBucketBounds(initPixels, initWeights, uniqueCount)];

  while (buckets.length < maxColors) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < buckets.length; i++) {
      const bk = buckets[i];
      if (bk.count <= 1) continue;
      const range = Math.max(
        bk.rMax - bk.rMin,
        bk.gMax - bk.gMin,
        bk.bMax - bk.bMin,
        (bk.aMax - bk.aMin) * 1.25
      );
      const score = range * Math.sqrt(bk.totalWeight);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;

    const bk = buckets[bestIdx];
    const rRange = bk.rMax - bk.rMin;
    const gRange = bk.gMax - bk.gMin;
    const bRange = bk.bMax - bk.bMin;
    const aRange = (bk.aMax - bk.aMin) * 1.25;
    const shift =
      aRange >= rRange && aRange >= gRange && aRange >= bRange
        ? 24
        : gRange >= rRange && gRange >= bRange
        ? 8
        : rRange >= bRange
        ? 16
        : 0;

    const order = new Int32Array(bk.count);
    for (let i = 0; i < bk.count; i++) order[i] = i;
    order.sort(
      (i1, i2) => ((bk.pixels[i1] >>> shift) & 0xff) - ((bk.pixels[i2] >>> shift) & 0xff)
    );

    const halfW = bk.totalWeight * 0.5;
    let accW = 0;
    let split = 1;
    for (let i = 0; i < bk.count - 1; i++) {
      accW += bk.weights[order[i]];
      split = i + 1;
      if (accW >= halfW) break;
    }

    const leftPx = new Uint32Array(split);
    const leftWt = new Uint32Array(split);
    for (let i = 0; i < split; i++) {
      const oi = order[i];
      leftPx[i] = bk.pixels[oi];
      leftWt[i] = bk.weights[oi];
    }
    const rightLen = bk.count - split;
    const rightPx = new Uint32Array(rightLen);
    const rightWt = new Uint32Array(rightLen);
    for (let i = 0; i < rightLen; i++) {
      const oi = order[split + i];
      rightPx[i] = bk.pixels[oi];
      rightWt[i] = bk.weights[oi];
    }

    buckets[bestIdx] = computeBucketBounds(leftPx, leftWt, split);
    buckets.push(computeBucketBounds(rightPx, rightWt, rightLen));
  }

  const entries: Array<[number, number, number, number]> = buckets.map((bk) => {
    let sr = 0, sg = 0, sb = 0, sa = 0, sw = 0;
    for (let i = 0; i < bk.count; i++) {
      const c = bk.pixels[i];
      const w = bk.weights[i];
      sr += ((c >>> 16) & 0xff) * w;
      sg += ((c >>> 8) & 0xff) * w;
      sb += (c & 0xff) * w;
      sa += ((c >>> 24) & 0xff) * w;
      sw += w;
    }
    const inv = 1 / Math.max(1, sw);
    const a = Math.round(sa * inv);
    return [
      Math.round(sr * inv),
      Math.round(sg * inv),
      Math.round(sb * inv),
      a > 246 ? 255 : a < 10 ? 0 : a,
    ];
  });
  entries.sort((e1, e2) => e1[3] - e2[3]);

  const palette = new Uint8Array(entries.length * 4);
  for (let i = 0; i < entries.length; i++) {
    palette[i * 4] = entries[i][0];
    palette[i * 4 + 1] = entries[i][1];
    palette[i * 4 + 2] = entries[i][2];
    palette[i * 4 + 3] = entries[i][3];
  }
  return palette;
}

async function encodeIndexedPng8(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number
): Promise<Blob | null> {
  if (typeof CompressionStream === 'undefined') return null;

  const palette = buildMedianCutPalette(rgba, width, height, maxColors);
  const palLen = palette.length >> 2;
  if (palLen === 0 || palLen > 256) return null;

  await yieldToMain();

  const lookupCache = new Map<number, number>();
  const findNearest = (r: number, g: number, b: number, a: number): number => {
    const key =
      ((((a & 0xf8) << 24) | ((r & 0xf8) << 16) | ((g & 0xf8) << 8) | (b & 0xf8)) >>> 0);
    const hit = lookupCache.get(key);
    if (hit !== undefined) return hit;

    let bestIdx = 0;
    let bestDist = 0x7fffffff;
    for (let i = 0; i < palLen; i++) {
      const po = i * 4;
      const dr = r - palette[po];
      const dg = g - palette[po + 1];
      const db = b - palette[po + 2];
      const da = a - palette[po + 3];
      const d = dr * dr * 2 + dg * dg * 4 + db * db + da * da * 6;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
        if (d === 0) break;
      }
    }
    if (lookupCache.size < 65536) {
      lookupCache.set(key, bestIdx);
    }
    return bestIdx;
  };

  const stride = width + 1;
  const rawScanlines = new Uint8Array(stride * height);
  const errCurr = new Float32Array((width + 2) * 4);
  const errNext = new Float32Array((width + 2) * 4);

  for (let y = 0; y < height; y++) {
    if ((y & 127) === 0) await yieldToMain();
    errNext.fill(0);
    const rowOff = y * stride;
    rawScanlines[rowOff] = 0;

    for (let x = 0; x < width; x++) {
      const srcOff = (y * width + x) * 4;
      const eOff = (x + 1) * 4;
      const r = Math.max(0, Math.min(255, Math.round(rgba[srcOff] + errCurr[eOff])));
      const g = Math.max(0, Math.min(255, Math.round(rgba[srcOff + 1] + errCurr[eOff + 1])));
      const b = Math.max(0, Math.min(255, Math.round(rgba[srcOff + 2] + errCurr[eOff + 2])));
      const a = Math.max(0, Math.min(255, Math.round(rgba[srcOff + 3] + errCurr[eOff + 3])));

      const pIdx = findNearest(r, g, b, a);
      rawScanlines[rowOff + 1 + x] = pIdx;

      const po = pIdx * 4;
      const er = (r - palette[po]) * 0.72;
      const eg = (g - palette[po + 1]) * 0.72;
      const eb = (b - palette[po + 2]) * 0.72;
      const ea = (a - palette[po + 3]) * 0.5;

      const rOff = (x + 2) * 4;
      errCurr[rOff] += er * 0.4375;
      errCurr[rOff + 1] += eg * 0.4375;
      errCurr[rOff + 2] += eb * 0.4375;
      errCurr[rOff + 3] += ea * 0.4375;

      const dlOff = x * 4;
      errNext[dlOff] += er * 0.1875;
      errNext[dlOff + 1] += eg * 0.1875;
      errNext[dlOff + 2] += eb * 0.1875;
      errNext[dlOff + 3] += ea * 0.1875;

      errNext[eOff] += er * 0.3125;
      errNext[eOff + 1] += eg * 0.3125;
      errNext[eOff + 2] += eb * 0.3125;
      errNext[eOff + 3] += ea * 0.3125;

      errNext[rOff] += er * 0.0625;
      errNext[rOff + 1] += eg * 0.0625;
      errNext[rOff + 2] += eb * 0.0625;
      errNext[rOff + 3] += ea * 0.0625;
    }
    errCurr.set(errNext);
  }

  const compressedIdat = await zlibDeflateRaw(rawScanlines);
  if (!compressedIdat) return null;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8;
  ihdrData[9] = 3;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  const ihdr = makePngChunk('IHDR', ihdrData);

  const plteData = new Uint8Array(palLen * 3);
  let lastNonOpaque = -1;
  for (let i = 0; i < palLen; i++) {
    plteData[i * 3] = palette[i * 4];
    plteData[i * 3 + 1] = palette[i * 4 + 1];
    plteData[i * 3 + 2] = palette[i * 4 + 2];
    if (palette[i * 4 + 3] < 255) lastNonOpaque = i;
  }
  const plte = makePngChunk('PLTE', plteData);

  const trns =
    lastNonOpaque >= 0
      ? (() => {
          const trnsData = new Uint8Array(lastNonOpaque + 1);
          for (let i = 0; i <= lastNonOpaque; i++) {
            trnsData[i] = palette[i * 4 + 3];
          }
          return makePngChunk('tRNS', trnsData);
        })()
      : null;

  const idat = makePngChunk('IDAT', compressedIdat);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const parts = trns ? [sig, ihdr, plte, trns, idat, iend] : [sig, ihdr, plte, idat, iend];
  let totalLen = 0;
  for (let i = 0; i < parts.length; i++) totalLen += parts[i].byteLength;
  const pngBytes = new Uint8Array(new ArrayBuffer(totalLen));
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    pngBytes.set(parts[i], offset);
    offset += parts[i].byteLength;
  }
  return new Blob([pngBytes], { type: 'image/png' });
}

// ============================================================================
// 3. Main Full-Resolution-First & Govt-Exam Target-KB Compression Engine
// ============================================================================
interface CachedFrame {
  canvas: HTMLCanvasElement;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  isGray: boolean;
}

/**
 * Reads an existing JFIF APP0 DPI value from a source JPEG file (if present) so we preserve
 * 300 DPI / 600 DPI photos instead of downgrading them to 200 DPI.
 */
async function readSourceJpegDpi(file: File): Promise<number | undefined> {
  try {
    if (!/jpe?g$/i.test(file.name) && file.type !== 'image/jpeg') return undefined;
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (head.length < 18 || head[0] !== 0xff || head[1] !== 0xd8) return undefined;
    if (
      head[2] === 0xff &&
      head[3] === 0xe0 &&
      head[6] === 0x4a &&
      head[7] === 0x46 &&
      head[8] === 0x49 &&
      head[9] === 0x46 &&
      head[10] === 0x00 &&
      head[11] === 0x01
    ) {
      const xDpi = (head[12] << 8) | head[13];
      if (xDpi >= 72 && xDpi <= 1200) return xDpi;
    }
  } catch {
    // ignore
  }
  return undefined;
}

export async function runTargetKbImageCompression(
  file: File,
  targetKb: number,
  format: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  maxDimension?: number,
  bgColor = '#ffffff',
  options?: TargetKbCompressOptions
): Promise<TargetKbCompressResult> {
  // Unlocked down to 4 KB for ultra-small signatures, icons, and strict portal limits
  const safeTargetKb = Math.max(4, Number.isFinite(targetKb) ? targetKb : 50);

  // Silent Universal Portal-Safe Intelligence:
  // Any JPG Target-KB job <= 100 KB automatically uses Standard Baseline MozJPEG (SOF0),
  // 1000-byte decimal KB ceiling (passes both 1000B & 1024B validators), and >= 200 DPI JFIF header!
  const autoPortalSafe = format === 'image/jpeg' && safeTargetKb <= 100;
  const decimalKbSafety = options?.decimalKbSafety ?? autoPortalSafe;
  const baselineJpeg = options?.baselineJpeg ?? autoPortalSafe;

  const rawTargetBytes = decimalKbSafety ? Math.floor(safeTargetKb * 1000) : safeTargetKb * 1024;

  // Preserve original high DPI (e.g. 300 DPI) or write clean 200 DPI JFIF header for <= 100 KB JPGs
  const sourceDpi = format === 'image/jpeg' ? await readSourceJpegDpi(file) : undefined;
  const targetDpi =
    typeof options?.targetDpi === 'number' && options.targetDpi >= 72
      ? Math.round(options.targetDpi)
      : autoPortalSafe
      ? Math.max(200, sourceDpi || 200)
      : sourceDpi;

  const dpiHeaderReserve = targetDpi && format === 'image/jpeg' ? 32 : 0;
  const targetBytes =
    options?.strictSafetyMargin === false
      ? Math.max(2048, rawTargetBytes - dpiHeaderReserve)
      : Math.max(
          2048,
          Math.min(rawTargetBytes - 256 - dpiHeaderReserve, Math.floor(rawTargetBytes * 0.985) - dpiHeaderReserve)
        );

  const requestedMinKb =
    typeof options?.minTargetKb === 'number' && Number.isFinite(options.minTargetKb) && options.minTargetKb > 0
      ? Math.max(2, options.minTargetKb)
      : 0;
  let minTargetBytes =
    requestedMinKb > 0
      ? Math.ceil(requestedMinKb * 1024 * 1.03)
      : 0;
  if (minTargetBytes > 0 && minTargetBytes >= targetBytes) {
    minTargetBytes = Math.max(2048, Math.floor(targetBytes * 0.85));
  }

  const sharpenBoost = options?.sharpenBoost !== false;
  const clarityPriority = options?.clarityPriority || 'sharp';
  // Never silently switch explicit JPG to WebP; PNG may still auto-fallback when enabled
  const autoSharpFormat =
    format === 'image/jpeg' ? false : options?.autoSharpFormat !== false;
  const contentProfile = options?.contentProfile || 'auto';
  // Selecting the existing universal "Document / Sign" profile silently activates clean white-paper normalization!
  const signatureClean = options?.signatureClean ?? contentProfile === 'document';
  const hasExactDims = Boolean(
    options?.exactWidth && options.exactWidth >= 32 && options?.exactHeight && options.exactHeight >= 32
  );
  const fitMode = options?.fitMode || 'cover-face';
  const hasNameDate = Boolean(
    options?.nameDateCaption?.name?.trim() || options?.nameDateCaption?.date?.trim()
  );

  const img = await loadImageFromFile(file);

  let baseW = hasExactDims ? Math.round(options!.exactWidth!) : img.width;
  let baseH = hasExactDims ? Math.round(options!.exactHeight!) : img.height;

  if (!hasExactDims) {
    const effectiveMaxDim =
      maxDimension && maxDimension > 0
        ? maxDimension
        : baseW * baseH > 24_000_000
        ? 4800
        : 0;
    if (effectiveMaxDim > 0 && (baseW > effectiveMaxDim || baseH > effectiveMaxDim)) {
      if (baseW > baseH) {
        baseH = Math.max(16, Math.round((baseH * effectiveMaxDim) / baseW));
        baseW = effectiveMaxDim;
      } else {
        baseW = Math.max(16, Math.round((baseW * effectiveMaxDim) / baseH));
        baseH = effectiveMaxDim;
      }
    }
  }

  // Helper to apply final JFIF DPI header + optional Min-KB enforcement cleanly to any JPEG result
  const finalizeResult = async (res: TargetKbCompressResult): Promise<TargetKbCompressResult> => {
    let finalBlob = res.blob;
    if (res.usedFormat === 'image/jpeg') {
      if (targetDpi) {
        finalBlob = await injectJpegDpiHeader(finalBlob, targetDpi);
      }
      if (minTargetBytes > 0 && finalBlob.size < minTargetBytes && finalBlob.size < rawTargetBytes - 64) {
        const sweetSpot = Math.min(
          rawTargetBytes - 256,
          minTargetBytes + Math.min(2048, Math.floor(Math.max(0, rawTargetBytes - 256 - minTargetBytes) * 0.25))
        );
        if (sweetSpot > finalBlob.size) {
          finalBlob = await padJpegToMinBytes(finalBlob, sweetSpot);
        }
      }
    }
    const withinMax = finalBlob.size <= rawTargetBytes;
    const withinMin = requestedMinKb > 0 ? finalBlob.size >= requestedMinKb * 1000 : true;
    return {
      ...res,
      blob: finalBlob,
      withinTarget: withinMax,
      withinMinRange: withinMin,
      dpi: res.usedFormat === 'image/jpeg' ? targetDpi : undefined,
      isBaselineJpeg: res.usedFormat === 'image/jpeg' ? baselineJpeg : undefined,
    };
  };

  // Fast pass-through ONLY when original already meets size, format, and needs no portal/profile processing
  const normalizedOrigType = file.type.toLowerCase();
  if (
    !hasExactDims &&
    !signatureClean &&
    !hasNameDate &&
    !autoPortalSafe &&
    minTargetBytes === 0 &&
    file.size <= targetBytes &&
    baseW === img.width &&
    baseH === img.height &&
    contentProfile === 'auto' &&
    ((format === 'image/jpeg' && (normalizedOrigType === 'image/jpeg' || normalizedOrigType === 'image/jpg')) ||
      (format === 'image/png' && normalizedOrigType === 'image/png') ||
      (format === 'image/webp' && normalizedOrigType === 'image/webp'))
  ) {
    let detachedBlob: Blob;
    try {
      detachedBlob =
        file.size <= 48 * 1024 * 1024
          ? new Blob([await file.arrayBuffer()], { type: format })
          : file.slice(0, file.size, format);
    } catch {
      detachedBlob = file.slice(0, file.size, format);
    }
    return finalizeResult({
      blob: detachedBlob,
      width: img.width,
      height: img.height,
      appliedQuality: 1,
      usedFormat: format,
      withinTarget: true,
    });
  }

  const frameCache = new Map<string, CachedFrame>();

  const getFrame = (
    scale: number,
    fmt: 'image/jpeg' | 'image/png' | 'image/webp'
  ): CachedFrame => {
    const width = Math.max(32, Math.round(baseW * scale));
    const height = Math.max(32, Math.round(baseH * scale));
    const key = `${fmt}:${width}x${height}`;
    const existing = frameCache.get(key);
    if (existing) return existing;

    if (frameCache.size >= 4) {
      const oldestKey = frameCache.keys().next().value;
      if (oldestKey !== undefined) {
        releaseCanvas(frameCache.get(oldestKey)?.canvas);
        frameCache.delete(oldestKey);
      }
    }

    const canvas =
      hasExactDims || hasNameDate
        ? renderExactDimensionCanvas(
            img,
            width,
            height,
            fitMode,
            bgColor,
            fmt,
            options?.nameDateCaption
          )
        : drawImageProgressiveCrisp(img, width, height, bgColor, fmt, 0);

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }

    const isDownscaled = width < img.width * 0.96 || height < img.height * 0.96;
    if (signatureClean) {
      const sigData = ctx.getImageData(0, 0, width, height);
      applySignatureWhitePaperClean(sigData.data, width, height);
      ctx.putImageData(sigData, 0, 0);
    } else if (contentProfile !== 'auto') {
      applySmartPhotoClarity(canvas, contentProfile, isDownscaled && sharpenBoost ? 0.14 : 0);
    }

    const imgData = ctx.getImageData(0, 0, width, height);
    if (isDownscaled && sharpenBoost && contentProfile === 'auto' && !signatureClean) {
      const ratio = width / Math.max(1, img.width);
      const strength = ratio < 0.45 ? 0.24 : ratio < 0.75 ? 0.18 : 0.12;
      applyHaloFreeDownscaleSharpen(imgData.data, width, height, strength);
      ctx.putImageData(imgData, 0, 0);
    }

    const isGray = isMonochromeRgba(imgData.data, width, height);
    const frame: CachedFrame = {
      canvas,
      rgba: imgData.data,
      width,
      height,
      isGray,
    };
    frameCache.set(key, frame);
    return frame;
  };

  const encodeLossyFrame = async (
    frame: CachedFrame,
    quality01: number,
    fmt: 'image/jpeg' | 'image/webp',
    fastProbe = false,
    forceCrispChroma = false
  ): Promise<Blob> => {
    if (fmt === 'image/jpeg') {
      const crispChroma = forceCrispChroma || quality01 >= 0.8 || contentProfile === 'document';
      const mozBlob = await encodeMozJpeg(
        frame.rgba,
        frame.width,
        frame.height,
        quality01,
        {
          crispChroma,
          isGray: frame.isGray,
          fastTrellis: fastProbe,
          baseline: baselineJpeg,
        }
      );
      if (mozBlob) return mozBlob;
    }
    return canvasToBlobAsync(frame.canvas, fmt, Math.max(0.1, Math.min(0.98, quality01)));
  };

  const maximizeQualityAtFrame = async (
    frame: CachedFrame,
    fmt: 'image/jpeg' | 'image/webp',
    lowQInit: number,
    highQInit: number,
    initialLowBlob?: Blob
  ): Promise<{ blob: Blob; quality: number }> => {
    let lowQ = lowQInit;
    let highQ = highQInit;
    let bestBlob = initialLowBlob || (await encodeLossyFrame(frame, lowQInit, fmt, true));
    let bestQ = lowQInit;

    for (let step = 0; step < 8; step++) {
      await yieldToMain();
      const midQ = (lowQ + highQ) * 0.5;
      const attempt = await encodeLossyFrame(frame, midQ, fmt, step < 6);
      if (attempt.size <= targetBytes) {
        bestBlob = attempt;
        bestQ = midQ;
        lowQ = midQ;
      } else {
        highQ = midQ;
      }
      if (highQ - lowQ < 0.008) break;
    }

    if (fmt === 'image/jpeg') {
      const studioBlob = await encodeLossyFrame(frame, bestQ, fmt, false);
      if (studioBlob.size <= targetBytes) {
        const nudgeQ = Math.min(0.96, bestQ + 0.025);
        const nudgedBlob = await encodeLossyFrame(frame, nudgeQ, fmt, false);
        if (nudgedBlob.size <= targetBytes && nudgedBlob.size >= studioBlob.size) {
          return { blob: nudgedBlob, quality: nudgeQ };
        }
        return { blob: studioBlob, quality: bestQ };
      }
    }

    return { blob: bestBlob, quality: bestQ };
  };

  const optimizeLossy = async (
    fmt: 'image/jpeg' | 'image/webp'
  ): Promise<TargetKbCompressResult> => {
    const fullFrame = getFrame(1, fmt);

    // 1. Check if 100% base/exact resolution fits at studio-max quality (Q = 0.95)
    const fullHighBlob = await encodeLossyFrame(fullFrame, 0.95, fmt, false, minTargetBytes > 0);
    if (fullHighBlob.size <= targetBytes) {
      // If below minTargetBytes, try Q=0.96 with 4:4:4 crisp chroma to naturally fill the KB budget with max visual fidelity
      let bestHigh = fullHighBlob;
      let bestQ = 0.95;
      if (
        fmt === 'image/jpeg' &&
        ((minTargetBytes > 0 && bestHigh.size < minTargetBytes) ||
          (autoPortalSafe && bestHigh.size < targetBytes * 0.85))
      ) {
        const maxChromaBlob = await encodeLossyFrame(fullFrame, 0.97, fmt, false, true);
        if (maxChromaBlob.size <= targetBytes && maxChromaBlob.size > bestHigh.size) {
          bestHigh = maxChromaBlob;
          bestQ = 0.97;
        }
      }
      return {
        blob: bestHigh,
        width: fullFrame.width,
        height: fullFrame.height,
        appliedQuality: bestQ,
        usedFormat: fmt,
        withinTarget: bestHigh.size <= rawTargetBytes,
      };
    }

    // 2. FULL-RESOLUTION-FIRST (or LOCKED EXACT-DIMENSIONS) CHECK
    // When exact exam pixel dimensions are set (e.g. 276×354 or 213×213), never break dimensions
    // unless even Q=14% cannot fit (virtually never happens at passport/signature sizes!).
    const fullResFloorQ = hasExactDims
      ? 0.14
      : clarityPriority === 'dimensions'
      ? 0.16
      : clarityPriority === 'balanced'
      ? 0.24
      : 0.3;

    await yieldToMain();
    const fullFloorBlob = await encodeLossyFrame(fullFrame, fullResFloorQ, fmt, false);
    if (fullFloorBlob.size <= targetBytes || hasExactDims) {
      const bestFull =
        fullFloorBlob.size <= targetBytes
          ? await maximizeQualityAtFrame(fullFrame, fmt, fullResFloorQ, 0.95, fullFloorBlob)
          : { blob: fullFloorBlob, quality: fullResFloorQ };
      return {
        blob: bestFull.blob,
        width: fullFrame.width,
        height: fullFrame.height,
        appliedQuality: Number(bestFull.quality.toFixed(2)),
        usedFormat: fmt,
        withinTarget: bestFull.blob.size <= rawTargetBytes,
      };
    }

    // 3. Downscale binary search ONLY when full resolution physically cannot fit
    const scaleProbeQ =
      clarityPriority === 'dimensions'
        ? 0.26
        : clarityPriority === 'balanced'
        ? 0.36
        : 0.44;

    const minScale = Math.max(0.06, Math.min(0.4, 140 / Math.max(baseW, baseH, 140)));
    const areaEstimate = Math.sqrt(targetBytes / Math.max(1, fullFloorBlob.size));
    let lowScale = minScale;
    let highScale = Math.min(0.97, Math.max(minScale + 0.05, areaEstimate * 1.38));
    let bestScale = minScale;
    let bestScaleBlob: Blob | null = null;
    let bestScaleFrame: CachedFrame | null = null;
    let smallestSeen: { blob: Blob; frame: CachedFrame; q: number } = {
      blob: fullFloorBlob,
      frame: fullFrame,
      q: fullResFloorQ,
    };

    for (let step = 0; step < 8; step++) {
      await yieldToMain();
      const midScale = (lowScale + highScale) * 0.5;
      const candidateFrame = getFrame(midScale, fmt);
      const attempt = await encodeLossyFrame(candidateFrame, scaleProbeQ, fmt, true);

      if (attempt.size < smallestSeen.blob.size) {
        smallestSeen = { blob: attempt, frame: candidateFrame, q: scaleProbeQ };
      }
      if (attempt.size <= targetBytes) {
        bestScale = midScale;
        bestScaleBlob = attempt;
        bestScaleFrame = candidateFrame;
        lowScale = midScale;
      } else {
        highScale = midScale;
      }
      if (highScale - lowScale < 0.015) break;
    }

    if (!bestScaleBlob || !bestScaleFrame) {
      let fbQ = Math.max(0.14, scaleProbeQ - 0.14);
      let fbScale = minScale;
      let fbFrame = getFrame(fbScale, fmt);
      let fbBlob = await encodeLossyFrame(fbFrame, fbQ, fmt, false);

      for (let i = 0; i < 6 && fbBlob.size > targetBytes; i++) {
        await yieldToMain();
        fbQ = Math.max(0.12, fbQ - 0.04);
        fbScale = Math.max(0.04, fbScale * 0.8);
        fbFrame = getFrame(fbScale, fmt);
        fbBlob = await encodeLossyFrame(fbFrame, fbQ, fmt, false);
      }

      const winner =
        fbBlob.size <= smallestSeen.blob.size
          ? { blob: fbBlob, frame: fbFrame, q: fbQ }
          : smallestSeen;
      return {
        blob: winner.blob,
        width: winner.frame.width,
        height: winner.frame.height,
        appliedQuality: Number(winner.q.toFixed(2)),
        usedFormat: fmt,
        withinTarget: winner.blob.size <= rawTargetBytes,
      };
    }

    const refineCandidates = [
      bestScale,
      Math.min(0.98, bestScale * 1.1),
      Math.max(minScale, bestScale * 0.94),
    ];

    const qualityWeight =
      clarityPriority === 'sharp' ? 0.72 : clarityPriority === 'balanced' ? 0.58 : 0.42;

    let winner: {
      blob: Blob;
      width: number;
      height: number;
      quality: number;
      score: number;
    } = {
      blob: bestScaleBlob,
      width: bestScaleFrame.width,
      height: bestScaleFrame.height,
      quality: scaleProbeQ,
      score:
        Math.sqrt(bestScaleFrame.width * bestScaleFrame.height) *
        Math.pow(scaleProbeQ, qualityWeight),
    };

    for (const sc of refineCandidates) {
      const f = getFrame(sc, fmt);
      const minQForCandidate = Math.max(0.24, fullResFloorQ);
      const floorCheck = await encodeLossyFrame(f, minQForCandidate, fmt, true);
      if (floorCheck.size > targetBytes) continue;

      const opt = await maximizeQualityAtFrame(f, fmt, minQForCandidate, 0.95, floorCheck);
      if (opt.blob.size > targetBytes) continue;

      const score =
        Math.sqrt(f.width * f.height) * Math.pow(opt.quality, qualityWeight);
      if (score > winner.score) {
        winner = {
          blob: opt.blob,
          width: f.width,
          height: f.height,
          quality: opt.quality,
          score,
        };
      }
    }

    return {
      blob: winner.blob,
      width: winner.width,
      height: winner.height,
      appliedQuality: Number(winner.quality.toFixed(2)),
      usedFormat: fmt,
      withinTarget: winner.blob.size <= rawTargetBytes,
    };
  };

  try {
    if (format === 'image/png') {
      const fullFrame = getFrame(1, 'image/png');

      const fullPng32 = await canvasToBlobAsync(fullFrame.canvas, 'image/png', 1);
      if (fullPng32.size <= targetBytes) {
        return finalizeResult({
          blob: fullPng32,
          width: fullFrame.width,
          height: fullFrame.height,
          appliedQuality: 1,
          usedFormat: 'image/png',
          withinTarget: fullPng32.size <= rawTargetBytes,
        });
      }

      for (const paletteColors of [256, 128, 64]) {
        await yieldToMain();
        const png8 = await encodeIndexedPng8(
          fullFrame.rgba,
          fullFrame.width,
          fullFrame.height,
          paletteColors
        );
        if (png8 && png8.size <= targetBytes) {
          return finalizeResult({
            blob: png8,
            width: fullFrame.width,
            height: fullFrame.height,
            appliedQuality: Number((paletteColors / 256).toFixed(2)),
            usedFormat: 'image/png',
            withinTarget: png8.size <= rawTargetBytes,
          });
        }
      }

      if (autoSharpFormat) {
        const webpCandidate = await optimizeLossy('image/webp');
        if (
          webpCandidate.withinTarget &&
          webpCandidate.blob.type === 'image/webp' &&
          webpCandidate.width >= fullFrame.width * 0.72
        ) {
          return finalizeResult(webpCandidate);
        }
      }

      let low = 0.12;
      let high = 0.94;
      let bestPng: { blob: Blob; width: number; height: number } | null = null;
      let smallestPng: { blob: Blob; width: number; height: number } = {
        blob: fullPng32,
        width: fullFrame.width,
        height: fullFrame.height,
      };

      for (let i = 0; i < 7; i++) {
        await yieldToMain();
        const mid = (low + high) * 0.5;
        const scFrame = getFrame(mid, 'image/png');
        const png8 =
          (await encodeIndexedPng8(scFrame.rgba, scFrame.width, scFrame.height, 256)) ||
          (await canvasToBlobAsync(scFrame.canvas, 'image/png', 1));
        if (png8.size < smallestPng.blob.size) {
          smallestPng = { blob: png8, width: scFrame.width, height: scFrame.height };
        }
        if (png8.size <= targetBytes) {
          bestPng = { blob: png8, width: scFrame.width, height: scFrame.height };
          low = mid;
        } else {
          high = mid;
        }
      }

      const finalPng = bestPng || smallestPng;
      if (
        autoSharpFormat &&
        Math.max(baseW, baseH) >= 480 &&
        Math.max(finalPng.width, finalPng.height) < Math.max(baseW, baseH) * 0.55
      ) {
        const webpAttempt = await optimizeLossy('image/webp');
        if (
          webpAttempt.blob.type === 'image/webp' &&
          webpAttempt.width > finalPng.width * 1.25
        ) {
          return finalizeResult(webpAttempt);
        }
        const jpgAttempt = await optimizeLossy('image/jpeg');
        if (jpgAttempt.width > finalPng.width * 1.25) {
          return finalizeResult(jpgAttempt);
        }
      }

      return finalizeResult({
        blob: finalPng.blob,
        width: finalPng.width,
        height: finalPng.height,
        appliedQuality: 0.9,
        usedFormat: 'image/png',
        withinTarget: finalPng.blob.size <= rawTargetBytes,
      });
    }

    const res = await optimizeLossy(format);
    return finalizeResult(res);
  } finally {
    frameCache.forEach((f) => releaseCanvas(f.canvas));
    frameCache.clear();
  }
}

// ============================================================================
// 4. Studio MozJPEG Quality-Mode Compressor (30–50% Smaller for Everyday Users!)
// ============================================================================
export async function runStudioQualityImageCompression(
  file: File,
  quality: number,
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
  const sharpenBoost = options?.sharpenBoost !== false;
  const contentProfile = options?.contentProfile || 'auto';
  const baselineJpeg = Boolean(options?.baselineJpeg);
  const signatureClean = Boolean(options?.signatureClean);
  const targetDpi =
    typeof options?.targetDpi === 'number' && options.targetDpi >= 72
      ? Math.round(options.targetDpi)
      : undefined;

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

  // Respect mobile Safari / tablet canvas pixel limits (< 16.7 MP) so 48MP photos never crash mobile browsers
  const safeCanvasDims = clampCanvasDimensions(width, height);
  width = safeCanvasDims.width;
  height = safeCanvasDims.height;

  const downscaleRatio = width / Math.max(1, img.width);
  const isDownscaled = downscaleRatio < 0.96;

  const canvas = drawImageProgressiveCrisp(img, width, height, bgColor, format, 0);
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    if (signatureClean) {
      const sigData = ctx.getImageData(0, 0, width, height);
      applySignatureWhitePaperClean(sigData.data, width, height);
      ctx.putImageData(sigData, 0, 0);
    } else if (contentProfile !== 'auto') {
      applySmartPhotoClarity(canvas, contentProfile, isDownscaled && sharpenBoost ? 0.14 : 0);
    }

    const imgData = ctx.getImageData(0, 0, width, height);
    if (isDownscaled && sharpenBoost && contentProfile === 'auto' && !signatureClean) {
      const strength = downscaleRatio < 0.45 ? 0.24 : downscaleRatio < 0.75 ? 0.18 : 0.12;
      applyHaloFreeDownscaleSharpen(imgData.data, width, height, strength);
      ctx.putImageData(imgData, 0, 0);
    }

    let blob: Blob | null = null;
    if (format === 'image/jpeg') {
      const isGray = isMonochromeRgba(imgData.data, width, height);
      blob = await encodeMozJpeg(imgData.data, width, height, quality, {
        crispChroma: quality >= 0.85 || contentProfile === 'document',
        isGray,
        fastTrellis: false,
        baseline: baselineJpeg,
      });
    } else if (format === 'image/png' && quality < 0.95) {
      const colors = quality >= 0.75 ? 256 : quality >= 0.5 ? 128 : 64;
      blob = await encodeIndexedPng8(imgData.data, width, height, colors);
    }

    if (!blob) {
      blob = await canvasToBlobAsync(canvas, format, quality);
    }

    if (format === 'image/jpeg' && targetDpi) {
      blob = await injectJpegDpiHeader(blob, targetDpi);
    }

    return {
      blob,
      width,
      height,
      dpi: format === 'image/jpeg' ? targetDpi : undefined,
      isBaselineJpeg: format === 'image/jpeg' ? baselineJpeg : undefined,
    };
  } finally {
    releaseCanvas(canvas);
  }
}
