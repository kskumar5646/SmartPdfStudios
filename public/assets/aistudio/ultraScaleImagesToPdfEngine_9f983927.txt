/**
 * Ultra-Scale JPG / Images to PDF Streaming Engine (40,000–100,000+ Images & 10 GB+ Ready)
 *
 * 100% isolated from `Compress by Part v2` and `buildDiskSlicedPdfPart`.
 *
 * Key Architectural Capabilities:
 *  1. Zero-Decode Direct Raw JPEG Streaming (100% Original Quality, ~30–50 MB Constant RAM):
 *     Parses JPEG SOF0/SOF1/SOF2 dimensions, color space (Gray/RGB/CMYK + Adobe APP14), and
 *     EXIF Orientation (1–8) directly from binary headers, then streams raw JPEG bytes straight
 *     into PDF `/Filter /DCTDecode` without ever decoding into Canvas or holding the full PDF in RAM!
 *  2. Byte-Budgeted Prefetch Micro-Batching:
 *     Overlaps file-read IPC across 2–8 small images at a time (strictly capped at 4–12 MB RAM)
 *     while streaming into `OpfsDiskStreamWriter` (Native OPFS SyncAccessHandle Worker OR
 *     16 MB ping-pong double-buffered Direct-to-Disk `showSaveFilePicker` with 0 MB OPFS quota!).
 *  3. Reusable Offscreen/Canvas Fallback for PNG / WebP / BMP / GIF / SVG & Scan Filters:
 *     Converts non-JPEG images or scan-filtered (`magic` / `bw` / `grayscale`) images one-by-one
 *     using a single reused canvas and immediately calls `ImageBitmap.close()` to prevent GPU leaks.
 *  4. Balanced B-Tree `/Pages` + Automatic 64-Bit PDF 1.5+ Cross-Reference Stream:
 *     40,000+ page PDFs open instantaneously in Acrobat/Chrome and scale safely beyond 9.31 GB.
 *  5. 4 GB Mobile Cool & Safe Guard:
 *     Adaptive thermal micro-pauses, browser storage quota pre-check, Screen Wake Lock,
 *     `beforeunload` protection, graceful skipping of corrupt files, and instant cancellation.
 */

import {
  isProcessingCancelledError,
  PROCESSING_CANCELLED_TOKEN,
} from '../../qpdfWasmEngine';
import { registerCancelableTask } from './workerRegistry';
import {
  createYieldController,
  OpfsDiskStreamWriter,
} from './opfsDiskStreamWriter';
import {
  acquireSplitRuntimeGuard,
  checkBrowserStorageForOpfsSplit,
  deflateBytesBestEffort,
  resolveUltraSplitDeviceProfile,
  type UltraSplitDeviceProfile,
  type UltraSplitSafetyMode,
} from './ultraScaleSplitEngine';

const PDF_BINARY_HEADER = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a,
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
]);

const BYTES_STREAM_CLOSE = new Uint8Array([
  0x0a, 0x65, 0x6e, 0x64, 0x73, 0x74, 0x72, 0x65, 0x61, 0x6d, 0x0a, 0x65, 0x6e, 0x64, 0x6f, 0x62, 0x6a, 0x0a,
]); // \nendstream\nendobj\n

// ============================================================================
// Public Types
// ============================================================================

export type ImageSortMode = 'as-selected' | 'natural-asc' | 'natural-desc';
export type ImageToPdfQualityMode = 'lossless' | 'high' | 'compact';

export interface UltraImagesToPdfOptions {
  orientation?: 'portrait' | 'landscape' | 'auto';
  pageSize?: 'a4' | 'letter' | 'fit';
  margin?: 'none' | 'small' | 'normal';
  scanFilter?: 'original' | 'magic' | 'bw' | 'grayscale';
  /**
   * Quality mode:
   * - 'lossless' (default): 100% Original Raw JPEG + 100% Pixel-Perfect Lossless PDF FlateDecode for PNG/WebP/BMP screenshots (zero text blur!)
   * - 'high': 100% Original Raw JPEG + 96% High-Quality JPEG for PNG/WebP/BMP (balanced PDF size)
   * - 'compact': Compact 82% JPEG for smaller PDF size
   */
  qualityMode?: ImageToPdfQualityMode;
  jpegQuality?: number;
  sortMode?: ImageSortMode;
  /** Optional clockwise rotation override per input file (0 | 90 | 180 | 270) */
  rotations?: number[];
  safetyMode?: UltraSplitSafetyMode;
  /** Desktop Chrome/Edge direct single-file output handle (0 MB OPFS quota for 10 GB+ PDFs!) */
  directFileHandle?: FileSystemFileHandle;
  onProgress?: (progress: number, message: string) => void;
}

export interface UltraImagesToPdfResult {
  blob: Blob;
  totalPages: number;
  skippedCount: number;
  savedDirectlyToDisk?: boolean;
  totalOutputBytes?: number;
  deviceProfileLabel?: string;
}

// ============================================================================
// Natural Filename Comparator (page_1, page_2, ..., page_10, page_100!)
// ============================================================================

const NATURAL_COLLATOR =
  typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    : null;

export function compareFileNamesNatural(a: File, b: File): number {
  const pathA = (a as File & { webkitRelativePath?: string }).webkitRelativePath || a.name;
  const pathB = (b as File & { webkitRelativePath?: string }).webkitRelativePath || b.name;
  if (NATURAL_COLLATOR) {
    return NATURAL_COLLATOR.compare(pathA, pathB);
  }
  return pathA.localeCompare(pathB, undefined, { numeric: true, sensitivity: 'base' });
}

// ============================================================================
// Flat Growable Float64Array XRef Offset Table
// ============================================================================

class GrowableXRefTable {
  private buf: Float64Array;

  constructor(initialCapacity = 65536) {
    this.buf = new Float64Array(Math.max(4096, initialCapacity));
  }

  private ensure(id: number): void {
    if (id < this.buf.length) return;
    let nextCap = this.buf.length;
    while (nextCap <= id) nextCap *= 2;
    const grown = new Float64Array(nextCap);
    grown.set(this.buf);
    this.buf = grown;
  }

  set(id: number, offset: number): void {
    if (id <= 0) return;
    this.ensure(id);
    this.buf[id] = offset;
  }

  get(id: number): number {
    return id > 0 && id < this.buf.length ? this.buf[id] : 0;
  }
}

// ============================================================================
// Pure Binary JPEG Header + EXIF Orientation + Adobe CMYK Parser (Zero Decode!)
// ============================================================================

interface ParsedJpegHeader {
  width: number;
  height: number;
  components: 1 | 3 | 4;
  exifOrientation: number; // 1..8
  invertCmyk: boolean;
}

function parseExifOrientation(buf: Uint8Array, start: number, len: number): number {
  if (len < 14 || start + len > buf.length) return 1;
  // Check "Exif\0\0"
  if (
    buf[start] !== 0x45 ||
    buf[start + 1] !== 0x78 ||
    buf[start + 2] !== 0x69 ||
    buf[start + 3] !== 0x66 ||
    buf[start + 4] !== 0x00 ||
    buf[start + 5] !== 0x00
  ) {
    return 1;
  }

  const tiff = start + 6;
  const end = start + len;
  if (tiff + 8 > end) return 1;

  const isLittle = buf[tiff] === 0x49 && buf[tiff + 1] === 0x49;
  const isBig = buf[tiff] === 0x4d && buf[tiff + 1] === 0x4d;
  if (!isLittle && !isBig) return 1;

  const readU16 = (off: number): number =>
    isLittle ? buf[off] | (buf[off + 1] << 8) : (buf[off] << 8) | buf[off + 1];
  const readU32 = (off: number): number =>
    isLittle
      ? (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0
      : ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;

  if (readU16(tiff + 2) !== 42) return 1;
  const ifd0Offset = readU32(tiff + 4);
  const ifdStart = tiff + ifd0Offset;
  if (ifdStart + 2 > end) return 1;

  const entryCount = readU16(ifdStart);
  let pos = ifdStart + 2;
  for (let i = 0; i < entryCount && pos + 12 <= end; i++) {
    const tag = readU16(pos);
    if (tag === 0x0112) {
      const val = readU16(pos + 8);
      return val >= 1 && val <= 8 ? val : 1;
    }
    pos += 12;
  }
  return 1;
}

function parseJpegHeaderBytes(buf: Uint8Array): ParsedJpegHeader | null {
  const len = buf.byteLength;
  if (len < 24 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;

  let pos = 2;
  let exifOrientation = 1;
  let hasAdobeApp14 = false;
  let adobeTransform = 0;

  while (pos + 4 <= len) {
    // Skip any fill 0xFF padding bytes
    if (buf[pos] !== 0xff) {
      pos++;
      continue;
    }
    while (pos < len && buf[pos] === 0xff) pos++;
    if (pos >= len) break;

    const marker = buf[pos++];
    // Standalone markers without length
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) break; // EOI
      continue;
    }
    if (marker === 0xda) {
      // SOS (Start of Scan) reached before SOF -> cannot parse header here
      break;
    }

    if (pos + 2 > len) break;
    const segLen = (buf[pos] << 8) | buf[pos + 1];
    if (segLen < 2 || pos + segLen > len) break;
    const dataStart = pos + 2;
    const dataLen = segLen - 2;

    if (marker === 0xe1 && exifOrientation === 1) {
      exifOrientation = parseExifOrientation(buf, dataStart, dataLen);
    } else if (
      marker === 0xee &&
      dataLen >= 12 &&
      buf[dataStart] === 0x41 && // A
      buf[dataStart + 1] === 0x64 && // d
      buf[dataStart + 2] === 0x6f && // o
      buf[dataStart + 3] === 0x62 && // b
      buf[dataStart + 4] === 0x65 // e
    ) {
      hasAdobeApp14 = true;
      adobeTransform = buf[dataStart + 11];
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      // SOF0 (Baseline), SOF1 (Extended Sequential), SOF2 (Progressive) -> all supported by PDF /DCTDecode!
      if (dataLen < 6) return null;
      const precision = buf[dataStart];
      const height = (buf[dataStart + 1] << 8) | buf[dataStart + 2];
      const width = (buf[dataStart + 3] << 8) | buf[dataStart + 4];
      const components = buf[dataStart + 5];
      if (precision !== 8 || width <= 0 || height <= 0) return null;
      if (components !== 1 && components !== 3 && components !== 4) return null;
      return {
        width,
        height,
        components,
        exifOrientation,
        invertCmyk: components === 4 && (hasAdobeApp14 || adobeTransform === 2),
      };
    } else if (
      (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
    ) {
      // Arithmetic / Lossless / Differential SOF -> not supported by PDF /DCTDecode; fall back to Canvas
      return null;
    }

    pos += segLen;
  }

  return null;
}

// ============================================================================
// Reusable Canvas Fallback for PNG / WebP / GIF / BMP / SVG & Scan Filters
// ============================================================================

class ReusableImageTranscoder {
  private canvas: HTMLCanvasElement | null = null;

  private getCanvas(w: number, h: number): HTMLCanvasElement {
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    return this.canvas;
  }

  /**
   * Decodes PNG/WebP/BMP/GIF/AVIF/SVG (or filtered/compact JPEG) into either:
   *  - 100% pixel-perfect lossless PDF FlateDecode with PNG Sub predictor (`qualityMode === 'lossless'`)
   *  - High-quality / compact JPEG (`qualityMode === 'high' | 'compact'`)
   *
   * Uses a Smart Pixel-Area Cap (16 MP on 4GB mobile / 28 MP on desktop, up to 12288–16384px side)
   * so long scrolling screenshots (e.g. 1080×10,000px) keep 100% crisp original width & text!
   */
  async transcodeImage(
    file: File,
    scanFilter: 'original' | 'magic' | 'bw' | 'grayscale',
    qualityMode: ImageToPdfQualityMode,
    jpegQuality: number,
    isLowRam: boolean
  ): Promise<{
    bytes: Uint8Array;
    width: number;
    height: number;
    encoding: 'dct' | 'flate-png-predictor';
  } | null> {
    let bitmap: ImageBitmap | null = null;
    let imgEl: HTMLImageElement | null = null;
    let tempUrl: string | null = null;

    try {
      let srcW = 0;
      let srcH = 0;

      if (typeof createImageBitmap === 'function' && !/\.svg$/i.test(file.name)) {
        try {
          bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
          srcW = bitmap.width;
          srcH = bitmap.height;
        } catch {
          bitmap = null;
        }
      }

      if (!bitmap) {
        tempUrl = URL.createObjectURL(file);
        imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Image decode failed'));
          img.src = tempUrl!;
        });
        srcW = imgEl.naturalWidth || imgEl.width;
        srcH = imgEl.naturalHeight || imgEl.height;
      }

      if (srcW <= 0 || srcH <= 0) return null;

      // Smart Pixel-Area Cap: keeps 1080x10000 scrolling screenshots & 4K screenshots at 1:1 full resolution
      // while protecting 4 GB mobile GPUs from 100 MP canvas OOM crashes!
      const maxPixels = isLowRam ? 16_000_000 : 28_000_000;
      const initialMaxSide = isLowRam ? 12288 : 16384;
      const sideAttempts = initialMaxSide > 4096 ? [initialMaxSide, 4096] : [4096];

      for (let attempt = 0; attempt < sideAttempts.length; attempt++) {
        const maxSide = sideAttempts[attempt];
        const areaScale = Math.sqrt(maxPixels / Math.max(1, srcW * srcH));
        const sideScale = maxSide / Math.max(srcW, srcH);
        const scale = Math.min(1, areaScale, sideScale);
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));

        try {
          const canvas = this.getCanvas(targetW, targetH);
          const needsPixelRead = scanFilter !== 'original' || qualityMode === 'lossless';
          const ctx = canvas.getContext('2d', { willReadFrequently: needsPixelRead });
          if (!ctx) return null;

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.imageSmoothingEnabled = scale < 1;
          if (scale < 1) {
            ctx.imageSmoothingQuality = 'high';
          }
          if (bitmap) {
            ctx.drawImage(bitmap, 0, 0, targetW, targetH);
          } else if (imgEl) {
            ctx.drawImage(imgEl, 0, 0, targetW, targetH);
          }

          let imgData: ImageData | null = null;
          if (scanFilter !== 'original') {
            imgData = ctx.getImageData(0, 0, targetW, targetH);
            const d = imgData.data;
            if (scanFilter === 'grayscale') {
              for (let i = 0; i < d.length; i += 4) {
                const g = Math.min(255, Math.max(0, Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])));
                d[i] = g;
                d[i + 1] = g;
                d[i + 2] = g;
              }
            } else if (scanFilter === 'bw') {
              for (let i = 0; i < d.length; i += 4) {
                const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                const v = lum > 152 ? 255 : lum < 92 ? 0 : Math.round(((lum - 92) / 60) * 255);
                d[i] = v;
                d[i + 1] = v;
                d[i + 2] = v;
              }
            } else if (scanFilter === 'magic') {
              for (let i = 0; i < d.length; i += 4) {
                let r = (d[i] - 128) * 1.28 + 144;
                let g = (d[i + 1] - 128) * 1.28 + 144;
                let b = (d[i + 2] - 128) * 1.28 + 144;
                if (r > 218 && g > 218 && b > 218) {
                  r = 255;
                  g = 255;
                  b = 255;
                }
                d[i] = Math.min(255, Math.max(0, Math.round(r)));
                d[i + 1] = Math.min(255, Math.max(0, Math.round(g)));
                d[i + 2] = Math.min(255, Math.max(0, Math.round(b)));
              }
            }
            if (qualityMode !== 'lossless') {
              ctx.putImageData(imgData, 0, 0);
            }
          }

          // 100% Pixel-Perfect Lossless PDF FlateDecode (PNG Sub Predictor + native C++ zlib)!
          // Eliminates all JPEG 4:2:0 text blur & ringing halos on screenshots!
          if (qualityMode === 'lossless') {
            const pixels = imgData ?? ctx.getImageData(0, 0, targetW, targetH);
            const d = pixels.data;
            const rowBytes = 1 + targetW * 3;
            const packed = new Uint8Array(rowBytes * targetH);
            let src = 0;
            let dst = 0;
            for (let y = 0; y < targetH; y++) {
              packed[dst++] = 1; // PNG Sub filter (type 1)
              let prevR = 0;
              let prevG = 0;
              let prevB = 0;
              for (let x = 0; x < targetW; x++) {
                const r = d[src];
                const g = d[src + 1];
                const b = d[src + 2];
                src += 4;
                packed[dst++] = (r - prevR) & 0xff;
                packed[dst++] = (g - prevG) & 0xff;
                packed[dst++] = (b - prevB) & 0xff;
                prevR = r;
                prevG = g;
                prevB = b;
              }
            }
            const compressed = await deflateBytesBestEffort(packed);
            if (compressed.deflated && compressed.bytes.byteLength > 0) {
              return {
                bytes: compressed.bytes,
                width: targetW,
                height: targetH,
                encoding: 'flate-png-predictor',
              };
            }
          }

          // High-Quality / Compact JPEG fallback
          const q =
            qualityMode === 'compact'
              ? Math.max(0.55, Math.min(0.85, jpegQuality))
              : Math.max(0.88, Math.min(0.97, jpegQuality));
          const jpgBlob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))),
              'image/jpeg',
              q
            );
          });
          const bytes = new Uint8Array(await jpgBlob.arrayBuffer());
          return { bytes, width: targetW, height: targetH, encoding: 'dct' };
        } catch {
          if (attempt === sideAttempts.length - 1) return null;
          // Retry once at safer 4096px GPU texture cap on older mobile GPUs
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      if (bitmap) {
        try {
          bitmap.close();
        } catch {
          // ignore
        }
      }
      if (tempUrl) {
        try {
          URL.revokeObjectURL(tempUrl);
        } catch {
          // ignore
        }
      }
    }
  }

  dispose(): void {
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
  }
}

// ============================================================================
// Direct Zero-Decode Binary PNG Parser (Opaque 8-Bit RGB / Grayscale IDAT)
// ============================================================================

interface DirectEmbeddablePng {
  width: number;
  height: number;
  components: 1 | 3;
  idatBytes: Uint8Array;
}

/**
 * Extracts raw zlib-compressed IDAT bytes directly from opaque 8-bit non-interlaced
 * RGB (colorType=2) or Grayscale (colorType=0) PNGs with ZERO Canvas decoding!
 * Works for arbitrarily tall scrolling screenshots (e.g. 1080×25,000px) with 0% blur and 0% GPU RAM.
 */
function parseDirectEmbeddablePng(bytes: Uint8Array): DirectEmbeddablePng | null {
  const len = bytes.byteLength;
  if (len < 33) return null;
  // Verify 8-byte PNG signature
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return null;
  }

  let width = 0;
  let height = 0;
  let components: 1 | 3 | 0 = 0;
  let sawIhdr = false;
  const idatSlices: Uint8Array[] = [];
  let totalIdatLen = 0;

  let pos = 8;
  while (pos + 12 <= len) {
    const chunkLen =
      ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;
    const t0 = bytes[pos + 4];
    const t1 = bytes[pos + 5];
    const t2 = bytes[pos + 6];
    const t3 = bytes[pos + 7];
    const dataStart = pos + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > len) return null;

    // 'IHDR'
    if (t0 === 0x49 && t1 === 0x48 && t2 === 0x44 && t3 === 0x52) {
      if (chunkLen < 13) return null;
      width =
        ((bytes[dataStart] << 24) |
          (bytes[dataStart + 1] << 16) |
          (bytes[dataStart + 2] << 8) |
          bytes[dataStart + 3]) >>>
        0;
      height =
        ((bytes[dataStart + 4] << 24) |
          (bytes[dataStart + 5] << 16) |
          (bytes[dataStart + 6] << 8) |
          bytes[dataStart + 7]) >>>
        0;
      const bitDepth = bytes[dataStart + 8];
      const colorType = bytes[dataStart + 9];
      const compression = bytes[dataStart + 10];
      const filterMethod = bytes[dataStart + 11];
      const interlace = bytes[dataStart + 12];

      // Only direct-embed standard 8-bit non-interlaced Grayscale (0) or Truecolor RGB (2)
      if (
        width <= 0 ||
        height <= 0 ||
        bitDepth !== 8 ||
        compression !== 0 ||
        filterMethod !== 0 ||
        interlace !== 0 ||
        (colorType !== 0 && colorType !== 2)
      ) {
        return null;
      }
      components = colorType === 0 ? 1 : 3;
      sawIhdr = true;
    } else if (t0 === 0x74 && t1 === 0x52 && t2 === 0x4e && t3 === 0x53) {
      // 'tRNS' chunk present -> has simple transparency; fall back to white-flattened lossless Canvas
      return null;
    } else if (t0 === 0x49 && t1 === 0x44 && t2 === 0x41 && t3 === 0x54) {
      // 'IDAT'
      if (chunkLen > 0) {
        idatSlices.push(bytes.subarray(dataStart, dataEnd));
        totalIdatLen += chunkLen;
      }
    } else if (t0 === 0x49 && t1 === 0x45 && t2 === 0x4e && t3 === 0x44) {
      // 'IEND'
      break;
    }

    pos = dataEnd + 4; // skip 4-byte CRC
  }

  if (!sawIhdr || components === 0 || totalIdatLen === 0) return null;

  let idatBytes: Uint8Array;
  if (idatSlices.length === 1) {
    idatBytes = idatSlices[0];
  } else {
    idatBytes = new Uint8Array(totalIdatLen);
    let offset = 0;
    for (let i = 0; i < idatSlices.length; i++) {
      idatBytes.set(idatSlices[i], offset);
      offset += idatSlices[i].byteLength;
    }
  }

  return { width, height, components, idatBytes };
}

// ============================================================================
// Page Geometry & EXIF Orientation PDF Matrix Builder
// ============================================================================

function fmtNum(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function rotateExifClockwise90(orient: number): number {
  switch (orient) {
    case 1: return 6;
    case 6: return 3;
    case 3: return 8;
    case 8: return 1;
    case 2: return 7;
    case 7: return 4;
    case 4: return 5;
    case 5: return 2;
    default: return 6;
  }
}

function composeExifWithUserRotation(exifOrientation: number, extraDeg: number): number {
  const steps = ((((Math.round((extraDeg || 0) / 90) * 90) % 360) + 360) % 360) / 90;
  let o = exifOrientation >= 1 && exifOrientation <= 8 ? exifOrientation : 1;
  for (let s = 0; s < steps; s++) {
    o = rotateExifClockwise90(o);
  }
  return o;
}

function buildPageLayoutAndContentStream(
  rawWidth: number,
  rawHeight: number,
  exifOrientation: number,
  pageSize: 'a4' | 'letter' | 'fit',
  orientation: 'portrait' | 'landscape' | 'auto',
  marginPoints: number,
  extraRotationDeg = 0
): { pageW: number; pageH: number; contentAscii: string } {
  const effectiveExif = composeExifWithUserRotation(exifOrientation, extraRotationDeg);
  const swapsAxes = effectiveExif >= 5 && effectiveExif <= 8;
  const visW = swapsAxes ? rawHeight : rawWidth;
  const visH = swapsAxes ? rawWidth : rawHeight;

  let pageW: number;
  let pageH: number;
  let dx: number;
  let dy: number;
  let dw: number;
  let dh: number;

  if (pageSize === 'fit') {
    pageW = visW;
    pageH = visH;
    dx = 0;
    dy = 0;
    dw = visW;
    dh = visH;
  } else {
    const baseW = pageSize === 'letter' ? 612 : 595.28;
    const baseH = pageSize === 'letter' ? 792 : 841.89;
    const isLandscape =
      orientation === 'landscape' || (orientation === 'auto' && visW > visH);
    pageW = isLandscape ? baseH : baseW;
    pageH = isLandscape ? baseW : baseH;
    const printableW = Math.max(10, pageW - marginPoints * 2);
    const printableH = Math.max(10, pageH - marginPoints * 2);
    const scale = Math.min(printableW / visW, printableH / visH);
    dw = visW * scale;
    dh = visH * scale;
    dx = marginPoints + (printableW - dw) / 2;
    dy = marginPoints + (printableH - dh) / 2;
  }

  let a: number;
  let b: number;
  let c: number;
  let d: number;
  let e: number;
  let f: number;

  switch (effectiveExif) {
    case 2: // Flip H
      a = -dw; b = 0; c = 0; d = dh; e = dx + dw; f = dy;
      break;
    case 3: // 180 deg
      a = -dw; b = 0; c = 0; d = -dh; e = dx + dw; f = dy + dh;
      break;
    case 4: // Flip V
      a = dw; b = 0; c = 0; d = -dh; e = dx; f = dy + dh;
      break;
    case 5: // Transpose
      a = 0; b = -dh; c = -dw; d = 0; e = dx + dw; f = dy + dh;
      break;
    case 6: // 90 deg CW (standard vertical phone JPEG)
      a = 0; b = -dh; c = dw; d = 0; e = dx; f = dy + dh;
      break;
    case 7: // Transverse
      a = 0; b = dh; c = dw; d = 0; e = dx; f = dy;
      break;
    case 8: // 270 deg CW (90 deg CCW)
      a = 0; b = dh; c = -dw; d = 0; e = dx + dw; f = dy;
      break;
    default: // 1 (Normal)
      a = dw; b = 0; c = 0; d = dh; e = dx; f = dy;
      break;
  }

  const contentAscii = `q\n${fmtNum(a)} ${fmtNum(b)} ${fmtNum(c)} ${fmtNum(d)} ${fmtNum(e)} ${fmtNum(f)} cm\n/Im0 Do\nQ\n`;
  return { pageW, pageH, contentAscii };
}

// ============================================================================
// Auto 64-Bit XRef Writer (Supports >9.31 GB & >1.5M Objects!)
// ============================================================================

async function writeImagesPdfXRefAuto64(
  writer: OpfsDiskStreamWriter,
  offsets: GrowableXRefTable,
  nextObjId: number
): Promise<void> {
  const xrefStart = writer.byteCursor;
  const needsXRef64Stream = xrefStart >= 9_999_999_999 || nextObjId >= 1_500_000;

  if (!needsXRef64Stream) {
    await writer.writeAscii(`xref\n0 ${nextObjId}\n0000000000 65535 f \n`);
    for (let start = 1; start < nextObjId; start += 2500) {
      const end = Math.min(nextObjId, start + 2500);
      let chunk = '';
      for (let id = start; id < end; id++) {
        const off = Math.floor(offsets.get(id));
        if (off > 0) {
          chunk += `${String(off).padStart(10, '0')} 00000 n \n`;
        } else {
          chunk += '0000000000 65535 f \n';
        }
      }
      await writer.writeAscii(chunk);
    }
    await writer.writeAscii(
      `trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`
    );
    return;
  }

  // PDF 1.5+ 64-Bit Cross-Reference Stream (/W [1 6 2] => 48-bit byte offsets up to 256 TB!)
  const xrefObjId = nextObjId;
  const totalSize = nextObjId + 1;
  const entryBytes = new Uint8Array(totalSize * 9);
  entryBytes[0] = 0;
  entryBytes[7] = 0xff;
  entryBytes[8] = 0xff;

  const writeEntry = (id: number, offsetVal: number) => {
    const base = id * 9;
    if (offsetVal > 0) {
      entryBytes[base] = 1;
      let v = Math.floor(offsetVal);
      entryBytes[base + 6] = v & 0xff;
      v = Math.floor(v / 256);
      entryBytes[base + 5] = v & 0xff;
      v = Math.floor(v / 256);
      entryBytes[base + 4] = v & 0xff;
      v = Math.floor(v / 256);
      entryBytes[base + 3] = v & 0xff;
      v = Math.floor(v / 256);
      entryBytes[base + 2] = v & 0xff;
      v = Math.floor(v / 256);
      entryBytes[base + 1] = v & 0xff;
      entryBytes[base + 7] = 0;
      entryBytes[base + 8] = 0;
    } else {
      entryBytes[base] = 0;
      entryBytes[base + 7] = 0xff;
      entryBytes[base + 8] = 0xff;
    }
  };

  for (let id = 1; id < nextObjId; id++) {
    writeEntry(id, offsets.get(id));
  }
  writeEntry(xrefObjId, xrefStart);

  const { bytes: payload, deflated } = await deflateBytesBestEffort(entryBytes);
  const filterStr = deflated ? '/Filter /FlateDecode ' : '';
  await writer.writeAscii(
    `${xrefObjId} 0 obj\n<< /Type /XRef /Size ${totalSize} /W [1 6 2] /Root 1 0 R ${filterStr}/Length ${payload.byteLength} >>\nstream\n`
  );
  await writer.writeBytes(payload);
  await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`);
}

// ============================================================================
// Prepared Image Item (Either Direct Raw JPEG OR Canvas-Transcoded JPEG)
// ============================================================================

type PreparedImageForPdf =
  | {
      kind: 'raw-bytes';
      encoding: 'dct' | 'flate-png-predictor';
      bytes: Uint8Array;
      width: number;
      height: number;
      components: 1 | 3 | 4;
      exifOrientation: number;
      invertCmyk: boolean;
    }
  | {
      kind: 'huge-file-slice';
      encoding: 'dct';
      file: File;
      byteLength: number;
      width: number;
      height: number;
      components: 1 | 3 | 4;
      exifOrientation: number;
      invertCmyk: boolean;
    };

function isLikelyJpegFile(file: File): boolean {
  const t = (file.type || '').toLowerCase();
  if (t === 'image/jpeg' || t === 'image/jpg') return true;
  return /\.(jpe?g|jfif)$/i.test(file.name);
}

function isLikelyPngFile(file: File): boolean {
  const t = (file.type || '').toLowerCase();
  if (t === 'image/png') return true;
  return /\.png$/i.test(file.name);
}

// ============================================================================
// Main Entry Point: Ultra-Scale JPG / Images to PDF Engine
// ============================================================================

export async function runUltraScaleImagesToPdfEngine(
  inputFiles: File[],
  options?: UltraImagesToPdfOptions
): Promise<UltraImagesToPdfResult> {
  if (!inputFiles || inputFiles.length === 0) {
    throw new Error('Please select at least 1 image file.');
  }

  const sortMode: ImageSortMode = options?.sortMode ?? 'as-selected';
  const rawRotations = options?.rotations;
  const indexedInput = inputFiles.map((file, idx) => ({
    file,
    rot: rawRotations ? (rawRotations[idx] || 0) : 0,
  }));
  const orderedEntries =
    sortMode === 'natural-asc'
      ? [...indexedInput].sort((a, b) => compareFileNamesNatural(a.file, b.file))
      : sortMode === 'natural-desc'
        ? [...indexedInput].sort((a, b) => compareFileNamesNatural(b.file, a.file))
        : indexedInput;
  const orderedFiles = orderedEntries.map((e) => e.file);
  const orderedRotations = orderedEntries.map((e) => e.rot);

  const totalInputFiles = orderedFiles.length;
  let totalInputBytes = 0;
  for (let i = 0; i < totalInputFiles; i++) {
    totalInputBytes += orderedFiles[i].size;
  }

  const orientation = options?.orientation || 'auto';
  const pageSize = options?.pageSize || 'a4';
  const marginOption = options?.margin || 'small';
  const scanFilter = options?.scanFilter || 'original';
  const qualityMode: ImageToPdfQualityMode =
    options?.qualityMode ?? (scanFilter === 'original' ? 'lossless' : 'high');
  const jpegQuality =
    options?.jpegQuality ?? (qualityMode === 'compact' ? 0.82 : 0.96);
  const allowRawJpegFastPath =
    scanFilter === 'original' && qualityMode !== 'compact';
  const marginPoints = marginOption === 'none' ? 0 : marginOption === 'small' ? 24 : 48;

  const profile: UltraSplitDeviceProfile = resolveUltraSplitDeviceProfile(options?.safetyMode ?? 'auto');
  const yieldIfNeeded = createYieldController(profile.uiYieldBudgetMs);

  // Tuned I/O & prefetch budgets per device tier
  const stageBytes =
    profile.tier === 'turbo'
      ? 16 * 1024 * 1024
      : profile.tier === 'balanced'
        ? 8 * 1024 * 1024
        : 4 * 1024 * 1024;
  const maxBatchFiles = profile.tier === 'turbo' ? 8 : profile.tier === 'balanced' ? 5 : 2;
  const maxBatchBytes =
    profile.tier === 'turbo'
      ? 12 * 1024 * 1024
      : profile.tier === 'balanced'
        ? 8 * 1024 * 1024
        : 3 * 1024 * 1024;
  const hugeSingleJpegThreshold = 6 * 1024 * 1024;
  const thermalInterval =
    profile.tier === 'cool' ? 12 * 1024 * 1024 : profile.tier === 'balanced' ? 48 * 1024 * 1024 : 0;
  const thermalPauseMs = profile.tier === 'cool' ? 8 : profile.tier === 'balanced' ? 3 : 0;

  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  const releaseGuard = acquireSplitRuntimeGuard(totalInputBytes);
  let activeWriter: OpfsDiskStreamWriter | null = null;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    if (activeWriter) {
      void activeWriter.abort().catch(() => {});
    }
  });

  const transcoder = new ReusableImageTranscoder();

  try {
    checkCancelled();

    // Estimate final PDF size (slightly above raw JPEG total for object headers + XRef)
    const estimatedOutputBytes = Math.max(
      4 * 1024 * 1024,
      totalInputBytes + totalInputFiles * 512
    );

    if (!options?.directFileHandle) {
      await checkBrowserStorageForOpfsSplit(estimatedOutputBytes, profile.isMobileOrLowRam);
    }

    const writer = new OpfsDiskStreamWriter({
      expectedBytes: estimatedOutputBytes,
      allowZeroCopyFallback: true,
      useSyncWorker: !options?.directFileHandle,
      stageBytes,
      directFileHandle: options?.directFileHandle,
    });
    activeWriter = writer;

    const offsets = new GrowableXRefTable(Math.min(2_000_000, Math.max(4096, totalInputFiles * 3 + 1024)));
    // Obj 1 = /Catalog, Obj 2 = Root /Pages
    let nextObjId = 3;
    const maxKids = profile.maxBTreeKids;
    const directTag = options?.directFileHandle ? 'Direct-to-Disk · ' : '';

    interface LeafBranch {
      branchObjId: number;
      pageObjIds: number[];
    }
    const leafBranches: LeafBranch[] = [];
    let currentBranch: LeafBranch = { branchObjId: nextObjId++, pageObjIds: [] };
    leafBranches.push(currentBranch);

    let totalPagesWritten = 0;
    let skippedCount = 0;
    let bytesSinceThermal = 0;

    const writeAsciiFast = (text: string): Promise<void> | void => {
      if (!writer.tryWriteAsciiSync(text)) {
        return writer.writeAscii(text);
      }
    };
    const writeBytesFast = (bytes: Uint8Array): Promise<void> | void => {
      if (!writer.tryWriteBytesSync(bytes)) {
        return writer.writeBytes(bytes);
      }
    };

    const prepareSingleImage = async (file: File): Promise<PreparedImageForPdf | null> => {
      if (!file || file.size < 16) return null;

      // Fast path 1: Direct raw JPEG embedding (ZERO Canvas decode, 100% original quality!)
      // (Also skip re-encoding already tiny JPEGs < 180 KB in compact mode to preserve speed & clarity.)
      if ((allowRawJpegFastPath || file.size < 180 * 1024) && scanFilter === 'original' && isLikelyJpegFile(file)) {
        if (file.size > hugeSingleJpegThreshold) {
          // Read only the first 128 KB to inspect SOF + EXIF, then stream the whole file directly from disk!
          const headLen = Math.min(file.size, 128 * 1024);
          const headBuf = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
          const hdr = parseJpegHeaderBytes(headBuf);
          if (hdr) {
            return {
              kind: 'huge-file-slice',
              encoding: 'dct',
              file,
              byteLength: file.size,
              width: hdr.width,
              height: hdr.height,
              components: hdr.components,
              exifOrientation: hdr.exifOrientation,
              invertCmyk: hdr.invertCmyk,
            };
          }
        } else {
          const rawBytes = new Uint8Array(await file.arrayBuffer());
          const hdr = parseJpegHeaderBytes(rawBytes);
          if (hdr) {
            return {
              kind: 'raw-bytes',
              encoding: 'dct',
              bytes: rawBytes,
              width: hdr.width,
              height: hdr.height,
              components: hdr.components,
              exifOrientation: hdr.exifOrientation,
              invertCmyk: hdr.invertCmyk,
            };
          }
        }
      }

      // Fast path 2: Direct Zero-Decode Lossless PNG IDAT pass-through (100% bit-for-bit lossless, 0% blur!)
      if (
        qualityMode === 'lossless' &&
        scanFilter === 'original' &&
        isLikelyPngFile(file) &&
        file.size <= 32 * 1024 * 1024
      ) {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const png = parseDirectEmbeddablePng(rawBytes);
        if (png) {
          return {
            kind: 'raw-bytes',
            encoding: 'flate-png-predictor',
            bytes: png.idatBytes,
            width: png.width,
            height: png.height,
            components: png.components,
            exifOrientation: 1,
            invertCmyk: false,
          };
        }
      }

      // Path 3: Lossless FlateDecode (for RGBA PNG / WebP / BMP / GIF screenshots) or High/Compact JPEG
      const converted = await transcoder.transcodeImage(
        file,
        scanFilter,
        qualityMode,
        jpegQuality,
        profile.isMobileOrLowRam
      );
      if (!converted) return null;
      return {
        kind: 'raw-bytes',
        encoding: converted.encoding,
        bytes: converted.bytes,
        width: converted.width,
        height: converted.height,
        components: 3,
        exifOrientation: 1,
        invertCmyk: false,
      };
    };

    try {
      await writer.writeBytes(PDF_BINARY_HEADER);

      options?.onProgress?.(
        2,
        `${directTag}${profile.shortBadge} · Streaming ${totalInputFiles.toLocaleString()} images into PDF...`
      );

      let cursor = 0;
      let lastReportedIdx = -1;

      while (cursor < totalInputFiles) {
        checkCancelled();

        // Build a RAM-budgeted micro-batch (2–8 files, <= maxBatchBytes) so OS file reads overlap in parallel!
        const batchStartCursor = cursor;
        const batchFiles: File[] = [];
        let batchBytes = 0;
        while (cursor < totalInputFiles && batchFiles.length < maxBatchFiles) {
          const nextFile = orderedFiles[cursor];
          if (batchFiles.length > 0 && batchBytes + nextFile.size > maxBatchBytes) break;
          batchFiles.push(nextFile);
          batchBytes += nextFile.size;
          cursor++;
          // If this single file is huge or needs Canvas transcoding, process cleanly one-by-one
          if (nextFile.size >= hugeSingleJpegThreshold || !allowRawJpegFastPath || !isLikelyJpegFile(nextFile)) {
            break;
          }
        }

        const prepareSingleImageSafe = (f: File): Promise<PreparedImageForPdf | null> => {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const timeoutP = new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 20_000);
          });
          return Promise.race([
            prepareSingleImage(f).catch(() => null),
            timeoutP,
          ]).finally(() => {
            if (timer !== null) clearTimeout(timer);
          });
        };

        const preparedBatch =
          batchFiles.length === 1
            ? [await prepareSingleImageSafe(batchFiles[0])]
            : await Promise.all(batchFiles.map((f) => prepareSingleImageSafe(f)));

        for (let b = 0; b < preparedBatch.length; b++) {
          const item = preparedBatch[b];
          preparedBatch[b] = null; // Immediately release reference for GC
          if (!item) {
            skippedCount++;
            continue;
          }

          if (currentBranch.pageObjIds.length >= maxKids) {
            currentBranch = { branchObjId: nextObjId++, pageObjIds: [] };
            leafBranches.push(currentBranch);
          }

          const imgObjId = nextObjId++;
          const contentObjId = nextObjId++;
          const pageObjId = nextObjId++;
          currentBranch.pageObjIds.push(pageObjId);

          const colorSpace =
            item.components === 1
              ? '/DeviceGray'
              : item.components === 4
                ? '/DeviceCMYK'
                : '/DeviceRGB';
          const decodeEntry = item.invertCmyk ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
          const byteLen = item.kind === 'raw-bytes' ? item.bytes.byteLength : item.byteLength;
          const filterEntry =
            item.encoding === 'flate-png-predictor'
              ? `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${item.components} /BitsPerComponent 8 /Columns ${item.width} >>`
              : '/Filter /DCTDecode';

          // 1. Emit Image XObject (`/Filter /DCTDecode` for raw JPEG or lossless `/Filter /FlateDecode` for PNG/Screenshots!)
          offsets.set(imgObjId, writer.byteCursor);
          const pImgHdr = writeAsciiFast(
            `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${item.width} /Height ${item.height} /ColorSpace ${colorSpace}${decodeEntry} /BitsPerComponent 8 ${filterEntry} /Length ${byteLen} >>\nstream\n`
          );
          if (pImgHdr) await pImgHdr;

          if (item.kind === 'raw-bytes') {
            const pImgBytes = writeBytesFast(item.bytes);
            if (pImgBytes) await pImgBytes;
          } else {
            await writer.writeFileSlice(item.file, 0, item.byteLength);
          }
          const pImgClose = writeBytesFast(BYTES_STREAM_CLOSE);
          if (pImgClose) await pImgClose;

          // 2. Emit Page Content Stream (exact CTM for page size + margins + EXIF + user rotation!)
          const userRotDeg = orderedRotations[batchStartCursor + b] || 0;
          const { pageW, pageH, contentAscii } = buildPageLayoutAndContentStream(
            item.width,
            item.height,
            item.exifOrientation,
            pageSize,
            orientation,
            marginPoints,
            userRotDeg
          );

          offsets.set(contentObjId, writer.byteCursor);
          const pContent = writeAsciiFast(
            `${contentObjId} 0 obj\n<< /Length ${contentAscii.length} >>\nstream\n${contentAscii}endstream\nendobj\n`
          );
          if (pContent) await pContent;

          // 3. Emit `/Page` Object pointing directly to its pre-allocated B-Tree leaf branch!
          offsets.set(pageObjId, writer.byteCursor);
          const pPage = writeAsciiFast(
            `${pageObjId} 0 obj\n<< /Type /Page /Parent ${currentBranch.branchObjId} 0 R /MediaBox [0 0 ${fmtNum(pageW)} ${fmtNum(pageH)}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
          );
          if (pPage) await pPage;

          totalPagesWritten++;

          if (thermalInterval > 0) {
            bytesSinceThermal += byteLen;
            if (bytesSinceThermal >= thermalInterval) {
              bytesSinceThermal = 0;
              await new Promise((r) => setTimeout(r, thermalPauseMs));
            }
          }
        }

        if (cursor - lastReportedIdx >= 32 || cursor >= totalInputFiles) {
          lastReportedIdx = cursor;
          const pct = Math.max(3, Math.min(91, Math.round((cursor / totalInputFiles) * 90)));
          options?.onProgress?.(
            pct,
            `${directTag}${profile.shortBadge} · Converting image ${cursor.toLocaleString()} / ${totalInputFiles.toLocaleString()}...`
          );
          await yieldIfNeeded();
        }
      }

      if (totalPagesWritten === 0) {
        throw new Error('Could not read any valid images from the selected files.');
      }

      checkCancelled();
      options?.onProgress?.(
        93,
        `${directTag}${profile.shortBadge} · Building balanced page tree (${totalPagesWritten.toLocaleString()} pages)...`
      );

      // Build Balanced B-Tree `/Pages` Hierarchy rooted at Obj 2
      interface TreeEntry {
        objId: number;
        leafCount: number;
        childIds: number[];
      }
      let currentLevel: TreeEntry[] = leafBranches
        .filter((lb) => lb.pageObjIds.length > 0)
        .map((lb) => ({
          objId: lb.branchObjId,
          leafCount: lb.pageObjIds.length,
          childIds: lb.pageObjIds,
        }));

      const nodesToEmit: Array<{
        objId: number;
        parentObjId: number;
        kidIds: number[];
        leafCount: number;
      }> = [];

      while (currentLevel.length > maxKids) {
        const nextLevel: TreeEntry[] = [];
        for (let i = 0; i < currentLevel.length; i += maxKids) {
          const group = currentLevel.slice(i, Math.min(currentLevel.length, i + maxKids));
          const parentId = nextObjId++;
          const kidIds: number[] = new Array(group.length);
          let sumLeaves = 0;
          for (let g = 0; g < group.length; g++) {
            const ch = group[g];
            kidIds[g] = ch.objId;
            sumLeaves += ch.leafCount;
            nodesToEmit.push({
              objId: ch.objId,
              parentObjId: parentId,
              kidIds: ch.childIds,
              leafCount: ch.leafCount,
            });
          }
          nextLevel.push({
            objId: parentId,
            leafCount: sumLeaves,
            childIds: kidIds,
          });
        }
        currentLevel = nextLevel;
      }

      const rootKidIds: number[] = new Array(currentLevel.length);
      for (let i = 0; i < currentLevel.length; i++) {
        const ch = currentLevel[i];
        rootKidIds[i] = ch.objId;
        nodesToEmit.push({
          objId: ch.objId,
          parentObjId: 2,
          kidIds: ch.childIds,
          leafCount: ch.leafCount,
        });
      }

      // Emit Object 1: Master /Catalog
      offsets.set(1, writer.byteCursor);
      await writer.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

      // Emit Object 2: Master Root /Pages
      offsets.set(2, writer.byteCursor);
      await writer.writeAscii(
        `2 0 obj\n<< /Type /Pages /Kids [${rootKidIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPagesWritten} >>\nendobj\n`
      );

      // Emit all intermediate & leaf-parent `/Pages` nodes
      for (let i = 0; i < nodesToEmit.length; i++) {
        const node = nodesToEmit[i];
        offsets.set(node.objId, writer.byteCursor);
        let kidsStr = '';
        for (let k = 0; k < node.kidIds.length; k++) {
          kidsStr += (k > 0 ? ' ' : '') + `${node.kidIds[k]} 0 R`;
        }
        const p = writeAsciiFast(
          `${node.objId} 0 obj\n<< /Type /Pages /Parent ${node.parentObjId} 0 R /Kids [${kidsStr}] /Count ${node.leafCount} >>\nendobj\n`
        );
        if (p) await p;
        if (i % 128 === 0) {
          checkCancelled();
          await yieldIfNeeded();
        }
      }

      // Write Classic ASCII XRef or Automatic 64-Bit PDF 1.5+ XRef Stream
      options?.onProgress?.(97, `${directTag}${profile.shortBadge} · Writing PDF cross-reference index...`);
      await writeImagesPdfXRefAuto64(writer, offsets, nextObjId);

      options?.onProgress?.(99, 'Finalizing PDF...');
      const expectedTotalBytes = writer.byteCursor;
      const blob = await writer.finish('application/pdf');
      const savedDirectly = writer.savedToDirectFile;
      activeWriter = null;

      return {
        blob,
        totalPages: totalPagesWritten,
        skippedCount,
        savedDirectlyToDisk: savedDirectly,
        totalOutputBytes: blob.size || expectedTotalBytes,
        deviceProfileLabel: profile.label,
      };
    } catch (innerErr) {
      activeWriter = null;
      await writer.abort();
      throw innerErr;
    }
  } catch (err) {
    if (isProcessingCancelledError(err)) throw err;
    throw err;
  } finally {
    transcoder.dispose();
    unregisterCancel();
    releaseGuard();
  }
}
