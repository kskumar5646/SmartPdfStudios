/**
 * Ultra-Scale Direct v4 — Clean-Sheet 10 GB+ & 1,000,000+ Page PDF Compression Engine
 *
 * Built from scratch for maximum sustained speed and rock-solid stability across
 * 4 GB / 6 GB RAM phones, tablets, laptops, and desktops:
 *
 *   1. All Core Modes First-Class:
 *      - Best Quality (`max-quality`): crisp 2000–2400px, q=0.88–0.94, medium-quality scaling.
 *      - Balanced (`balanced`): ~45–49.2% (strictly < 50%) with fast GPU-native encoding & A1 clarity.
 *      - Smallest / Extreme (`smallest` / `extreme`): 10–20% with MozJPEG WASM MS-SSIM QT2 clarity.
 *      - Best Quality B&W (`bw-hq`): true 1-channel /DeviceGray MozJPEG + paper cleanup + sharpen.
 *      - Lossless (`lossless`) & Target Size (`target-size`) & Page Range subsetting.
 *   2. Zero-Promise Flat-Typed-Array Scanning (`10 GB+` / `1M+` pages):
 *      - Skips `/Pages` tree traversal (`skipPageTree: true`), reads `/Count` in milliseconds.
 *      - Iterative in-place offset sort + zero-allocation byte-level dictionary scanner.
 *   3. Adobe-Style Fast-Skip Layer (0.002 ms per image, BEFORE copy / dedup / IPC):
 *      - JPEG DQT header quality estimator (skips already-compressed & low-Q JPEGs instantly).
 *      - 1-bit crisp scan protection & low-BPP double-compression guard.
 *      - Separate self-learning 20-bin histograms: colorDct, grayDct, flateColor, flateMono,
 *        rawArea (keyed by log2 pixel area), wrapDct (flate-dct/a85-dct/ahex-dct), and jpx.
 *      - Fast stream dedup LRU cache for repeated logos, headers & backgrounds.
 *   4. Device-Aware Memory & Max-Throughput Pipeline:
 *      - Tuned profiles for <=3 GB, 4 GB, 6 GB+ mobile/tablet, and laptop/desktop.
 *      - Single-pass sequential disk prefetch (zero random File.slice seek storms).
 *      - Runs at full configured device capacity with no artificial cooling pauses.
 *   5. Streaming 64-Bit PDF 1.5+ Cross-Reference Stream (`/W [1 6 2]`) + Chunked OPFS Direct-to-Disk:
 *      - Valid up to 256 TB & 20M+ objects (no 4.5M cap), zero contiguous XRef RAM spikes,
 *        built for 20 GB+ & 2,000,000+ page PDFs with zero RAM accumulation for downloads.
 */

import {
  PdfDiskDocument,
  DiskSliceEncryptedPdfError,
  buildDiskSlicedPdfPart,
  bytesToLatin1,
  type PdfVal,
} from './diskSlicePdfSplitter';
import {
  OpfsDiskStreamWriter,
  SequentialDiskReader,
  createYieldController,
} from './opfsDiskStreamWriter';
import { detectDeviceFormFactor } from './pdfHeavyShared';
import { ensureUnlockedPdfFileForProcessing } from './heavyStreamUtils';
import {
  registerCancelableTask,
  isIsolatedWorkerAvailable,
  runIsolatedHeavyWorker,
} from './workerRegistry';
import {
  PROCESSING_CANCELLED_TOKEN,
  isProcessingCancelledError,
} from '../../qpdfWasmEngine';
import { parsePageRangeList } from '../shared';
import type { CompressPdfOptions, CompressPdfResult } from './compressEngine';
import type {
  UltraImageCalibrateJob,
  UltraImageCalibrateProfile,
  UltraImageCalibrateReply,
  UltraImageColorType,
  UltraImageDeflateJob,
  UltraImageDeflateReply,
  UltraImageGrayscaleContentJob,
  UltraImageGrayscaleContentReply,
  UltraImageInitFileJob,
  UltraImageStreamKind,
  UltraImageTranscodeJob,
  UltraImageTranscodeReply,
  UltraImageWarmMozJob,
  UltraImageWorkerRequest,
  UltraImageWorkerResponse,
} from '../../../workers/heavy/ultraScaleImageWorker';

const ASCII_ENC = new TextEncoder();
const LATIN1_DEC = new TextDecoder('latin1');
const STREAM_OPEN_BYTES = ASCII_ENC.encode('\nstream\n');
const ENDSTREAM_BYTES = ASCII_ENC.encode('\nendstream\nendobj\n');
const ENDOBJ_BYTES = ASCII_ENC.encode('\nendobj\n');

// ============================================================================
// Runtime Guard (Wake Lock + Accidental Tab Close Protection)
// ============================================================================

function acquireRuntimeGuard(fileSizeBytes: number): () => void {
  let active = true;
  let wakeSentinel: { release: () => Promise<void> } | null = null;

  const requestWake = async () => {
    if (!active || fileSizeBytes < 25 * 1024 * 1024) return;
    try {
      const nav =
        typeof navigator !== 'undefined'
          ? (navigator as unknown as {
              wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
            })
          : null;
      if (nav?.wakeLock?.request) {
        const s = await nav.wakeLock.request('screen');
        if (!active) void s.release().catch(() => {});
        else wakeSentinel = s;
      }
    } catch {
      // optional
    }
  };
  void requestWake();

  const onVis = () => {
    if (active && typeof document !== 'undefined' && document.visibilityState === 'visible' && !wakeSentinel) {
      void requestWake();
    }
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);

  let onUnload: ((e: BeforeUnloadEvent) => void) | null = null;
  if (fileSizeBytes >= 100 * 1024 * 1024 && typeof window !== 'undefined') {
    onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
  }

  return () => {
    active = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    if (onUnload && typeof window !== 'undefined') window.removeEventListener('beforeunload', onUnload);
    if (wakeSentinel) {
      const s = wakeSentinel;
      wakeSentinel = null;
      void s.release().catch(() => {});
    }
  };
}

// ============================================================================
// Device Tier Profile (4 GB / 6 GB Mobile, Tablet, Laptop, Desktop)
// ============================================================================

interface DeviceProfile {
  isMobileOrTablet: boolean;
  isLowMemMobile: boolean;
  is4GbMobile: boolean;
  workerCount: number;
  slotsPerWorker: number;
  scanBufBytes: number;
  seqBufBytes: number;
  imageSeqBufBytes: number;
  maxInFlight: number;
  maxInFlightRawBytes: number;
  maxInlineSeqStreamLen: number;
  maxCoalesceBytes: number;
  writerStageBytes: number;
  writerSegmentBytes: number;
  writerHeadroomBytes: number;
  dedupMaxBytes: number;
  maxInlineDeflates: number;
  maxInlineDeflateBytes: number;
  maxInlineGray: number;
  maxInlineGrayBytes: number;
  compactObjLimit: number;
}

function resolveDeviceProfile(expectedOutBytes: number): DeviceProfile {
  const form = detectDeviceFormFactor();
  const isMobileOrTablet = form.isMobileOrTablet;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const devMem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  const isLowMemMobile = isMobileOrTablet && Boolean(devMem && devMem <= 3);
  const is4GbMobile = isMobileOrTablet && !isLowMemMobile && Boolean(devMem && devMem <= 4.5);

  if (isLowMemMobile) {
    return {
      isMobileOrTablet,
      isLowMemMobile: true,
      is4GbMobile: false,
      workerCount: 2,
      slotsPerWorker: 2,
      scanBufBytes: 10 * 1024 * 1024,
      seqBufBytes: 8 * 1024 * 1024,
      imageSeqBufBytes: 16 * 1024 * 1024,
      maxInFlight: 8,
      maxInFlightRawBytes: 20 * 1024 * 1024,
      maxInlineSeqStreamLen: 4 * 1024 * 1024,
      maxCoalesceBytes: 8 * 1024 * 1024,
      writerStageBytes: 8 * 1024 * 1024,
      writerSegmentBytes: 64 * 1024 * 1024,
      writerHeadroomBytes: 64 * 1024 * 1024,
      dedupMaxBytes: 16 * 1024 * 1024,
      maxInlineDeflates: 8,
      maxInlineDeflateBytes: 8 * 1024 * 1024,
      maxInlineGray: 8,
      maxInlineGrayBytes: 6 * 1024 * 1024,
      compactObjLimit: 4_500_000,
    };
  }

  if (is4GbMobile) {
    const wc = cores >= 6 ? 4 : 3;
    return {
      isMobileOrTablet,
      isLowMemMobile: false,
      is4GbMobile: true,
      workerCount: wc,
      slotsPerWorker: 2,
      scanBufBytes: 14 * 1024 * 1024,
      seqBufBytes: 12 * 1024 * 1024,
      imageSeqBufBytes: 20 * 1024 * 1024,
      maxInFlight: Math.max(12, wc * 3),
      maxInFlightRawBytes: 28 * 1024 * 1024,
      maxInlineSeqStreamLen: 5 * 1024 * 1024,
      maxCoalesceBytes: 12 * 1024 * 1024,
      writerStageBytes: 12 * 1024 * 1024,
      writerSegmentBytes: 96 * 1024 * 1024,
      writerHeadroomBytes: 96 * 1024 * 1024,
      dedupMaxBytes: 24 * 1024 * 1024,
      maxInlineDeflates: 12,
      maxInlineDeflateBytes: 12 * 1024 * 1024,
      maxInlineGray: 12,
      maxInlineGrayBytes: 8 * 1024 * 1024,
      compactObjLimit: 4_500_000,
    };
  }

  if (isMobileOrTablet) {
    // 6 GB+ phones & tablets: sustained full configured capacity
    const wc = cores >= 8 ? 7 : cores >= 6 ? 5 : 3;
    return {
      isMobileOrTablet,
      isLowMemMobile: false,
      is4GbMobile: false,
      workerCount: wc,
      slotsPerWorker: 2,
      scanBufBytes: 24 * 1024 * 1024,
      seqBufBytes: 20 * 1024 * 1024,
      imageSeqBufBytes: 32 * 1024 * 1024,
      maxInFlight: Math.max(20, wc * 5),
      maxInFlightRawBytes: 64 * 1024 * 1024,
      maxInlineSeqStreamLen: 8 * 1024 * 1024,
      maxCoalesceBytes: 20 * 1024 * 1024,
      writerStageBytes: 20 * 1024 * 1024,
      writerSegmentBytes: expectedOutBytes >= 800 * 1024 * 1024 ? 128 * 1024 * 1024 : 96 * 1024 * 1024,
      writerHeadroomBytes: 96 * 1024 * 1024,
      dedupMaxBytes: 40 * 1024 * 1024,
      maxInlineDeflates: 20,
      maxInlineDeflateBytes: 20 * 1024 * 1024,
      maxInlineGray: 20,
      maxInlineGrayBytes: 14 * 1024 * 1024,
      compactObjLimit: 8_000_000,
    };
  }

  // Laptop / Desktop (all logical cores up to 16, sustained full capacity)
  const wc = Math.max(4, Math.min(16, cores));
  return {
    isMobileOrTablet: false,
    isLowMemMobile: false,
    is4GbMobile: false,
    workerCount: wc,
    slotsPerWorker: 3,
    scanBufBytes: 64 * 1024 * 1024,
    seqBufBytes: 48 * 1024 * 1024,
    imageSeqBufBytes: 64 * 1024 * 1024,
    maxInFlight: Math.max(48, wc * 10),
    maxInFlightRawBytes: 224 * 1024 * 1024,
    maxInlineSeqStreamLen: 16 * 1024 * 1024,
    maxCoalesceBytes: 48 * 1024 * 1024,
    writerStageBytes: 48 * 1024 * 1024,
    writerSegmentBytes: 256 * 1024 * 1024,
    writerHeadroomBytes: 192 * 1024 * 1024,
    dedupMaxBytes: 96 * 1024 * 1024,
    maxInlineDeflates: 36,
    maxInlineDeflateBytes: 40 * 1024 * 1024,
    maxInlineGray: 36,
    maxInlineGrayBytes: 28 * 1024 * 1024,
    compactObjLimit: 16_000_000,
  };
}

// ============================================================================
// Typed-Array Sort, Formatting, Hashing & JPEG DQT Header Inspector
// ============================================================================

function sortTypedByDiskOffset(objNums: Uint32Array, offsets: Float64Array, length: number): void {
  if (length <= 1) return;
  const stack: number[] = [0, length - 1];
  while (stack.length > 0) {
    const hi = stack.pop()!;
    const lo = stack.pop()!;
    if (hi - lo <= 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const keyOff = offsets[i];
        const keyNum = objNums[i];
        let j = i - 1;
        while (j >= lo && offsets[j] > keyOff) {
          offsets[j + 1] = offsets[j];
          objNums[j + 1] = objNums[j];
          j--;
        }
        offsets[j + 1] = keyOff;
        objNums[j + 1] = keyNum;
      }
      continue;
    }
    const pivot = offsets[(lo + hi) >>> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (offsets[i] < pivot) i++;
      while (offsets[j] > pivot) j--;
      if (i <= j) {
        const to = offsets[i];
        offsets[i] = offsets[j];
        offsets[j] = to;
        const tn = objNums[i];
        objNums[i] = objNums[j];
        objNums[j] = tn;
        i++;
        j--;
      }
    }
    if (lo < j) {
      if (j - lo < hi - i) {
        if (i < hi) stack.push(i, hi);
        stack.push(lo, j);
      } else {
        stack.push(lo, j);
        if (i < hi) stack.push(i, hi);
      }
    } else if (i < hi) {
      stack.push(i, hi);
    }
  }
}

/** Sort Type-2 objects by (parent ObjStm ID, index) so every ObjStm decompresses AT MOST ONCE */
function sortTypedType2ByStm(
  objNums: Uint32Array,
  stmIds: Uint32Array,
  idxs: Uint16Array,
  length: number
): void {
  if (length <= 1) return;
  const stack: number[] = [0, length - 1];
  while (stack.length > 0) {
    const hi = stack.pop()!;
    const lo = stack.pop()!;
    if (hi - lo <= 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const kStm = stmIds[i];
        const kIdx = idxs[i];
        const kObj = objNums[i];
        let j = i - 1;
        while (j >= lo && (stmIds[j] > kStm || (stmIds[j] === kStm && idxs[j] > kIdx))) {
          stmIds[j + 1] = stmIds[j];
          idxs[j + 1] = idxs[j];
          objNums[j + 1] = objNums[j];
          j--;
        }
        stmIds[j + 1] = kStm;
        idxs[j + 1] = kIdx;
        objNums[j + 1] = kObj;
      }
      continue;
    }
    const mid = (lo + hi) >>> 1;
    const pStm = stmIds[mid];
    const pIdx = idxs[mid];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (stmIds[i] < pStm || (stmIds[i] === pStm && idxs[i] < pIdx)) i++;
      while (stmIds[j] > pStm || (stmIds[j] === pStm && idxs[j] > pIdx)) j--;
      if (i <= j) {
        const ts = stmIds[i]; stmIds[i] = stmIds[j]; stmIds[j] = ts;
        const ti = idxs[i]; idxs[i] = idxs[j]; idxs[j] = ti;
        const to = objNums[i]; objNums[i] = objNums[j]; objNums[j] = to;
        i++;
        j--;
      }
    }
    if (lo < j) {
      if (j - lo < hi - i) {
        if (i < hi) stack.push(i, hi);
        stack.push(lo, j);
      } else {
        stack.push(lo, j);
        if (i < hi) stack.push(i, hi);
      }
    } else if (i < hi) {
      stack.push(i, hi);
    }
  }
}

function formatMbSec(bytes: number, elapsedMs: number): string {
  if (elapsedMs < 500 || bytes <= 0) return '';
  const mbSec = bytes / (1024 * 1024) / (elapsedMs / 1000);
  if (!Number.isFinite(mbSec) || mbSec < 0.05) return '';
  return mbSec >= 10 ? ` · ${mbSec.toFixed(0)} MB/s` : ` · ${mbSec.toFixed(1)} MB/s`;
}

function fmtSize(b: number): string {
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)}GB`;
  return `${(b / (1024 * 1024)).toFixed(0)}MB`;
}

function fmtTime(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)}h`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)}m`;
  return `${Math.round(ms / 1000)}s`;
}

function computeFastStreamHash(u8: Uint8Array): string {
  const len = u8.byteLength;
  let h1 = (2166136261 ^ len) >>> 0;
  let h2 = (0x9e3779b1 ^ len) >>> 0;
  const step = Math.max(1, Math.floor(len / 96));
  for (let i = 0; i < len; i += step) {
    h1 = Math.imul(h1 ^ u8[i], 16777619) >>> 0;
    h2 = Math.imul(h2 ^ u8[len - 1 - i], 2246822507) >>> 0;
  }
  const tailStart = Math.max(0, len - 16);
  for (let i = tailStart; i < len; i++) {
    h1 = Math.imul(h1 ^ u8[i], 16777619) >>> 0;
  }
  return `${len}:${h1.toString(36)}:${h2.toString(36)}`;
}

// Standard ISO/IEC 10918-1 Annex K luminance quantization table sum
const STD_LUMA_DQT_SUM =
  16 + 11 + 12 + 14 + 12 + 10 + 16 + 14 +
  13 + 14 + 18 + 17 + 16 + 19 + 24 + 40 +
  26 + 24 + 22 + 22 + 24 + 49 + 35 + 37 +
  29 + 40 + 58 + 51 + 61 + 60 + 57 + 51 +
  56 + 55 + 64 + 72 + 92 + 78 + 64 + 68 +
  87 + 69 + 55 + 56 + 80 + 109 + 81 + 87 +
  95 + 98 + 103 + 104 + 103 + 62 + 77 + 113 +
  121 + 112 + 100 + 120 + 92 + 101 + 103 + 99;

function estimateJpegDqtQuality(bytes: Uint8Array): number {
  const limit = Math.min(bytes.byteLength, 8192);
  if (limit < 70 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return -1;
  let pos = 2;
  while (pos + 4 < limit) {
    if (bytes[pos] !== 0xff) return -1;
    while (pos < limit && bytes[pos] === 0xff) pos++;
    if (pos >= limit) return -1;
    const marker = bytes[pos++];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xda || marker === 0xd9) break;
    if (pos + 2 > limit) return -1;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > bytes.byteLength) return -1;
    if (marker === 0xdb) {
      let tp = pos + 2;
      const segEnd = pos + segLen;
      while (tp < segEnd) {
        const pqTq = bytes[tp++];
        const pq = pqTq >> 4;
        const tq = pqTq & 0x0f;
        const entryBytes = pq === 0 ? 1 : pq === 1 ? 2 : 0;
        if (entryBytes === 0 || tp + 64 * entryBytes > segEnd) return -1;
        if (tq === 0) {
          let sum = 0;
          if (pq === 0) {
            for (let k = 0; k < 64; k++) sum += bytes[tp + k];
          } else {
            for (let k = 0; k < 64; k++) sum += (bytes[tp + k * 2] << 8) | bytes[tp + k * 2 + 1];
          }
          if (sum <= 0) return -1;
          const s = (sum / STD_LUMA_DQT_SUM) * 100;
          const q = s <= 100 ? Math.round((200 - s) / 2) : Math.round(5000 / s);
          return q < 1 ? 1 : q > 100 ? 100 : q;
        }
        tp += 64 * entryBytes;
      }
    }
    pos += segLen;
  }
  return -1;
}

// ============================================================================
// Intent Resolution (Best Quality | Balanced <50% | Smallest 10-20% | B&W HQ)
// ============================================================================

type UltraTier = 'max-quality' | 'balanced' | 'smallest' | 'extreme' | 'bw-hq' | 'target-size';

interface UltraIntent {
  tier: UltraTier;
  goalBytes?: number;
  hardCeilingBytes?: number;
  defaultQuality: number;
  minQuality: number;
  maxQuality: number;
  defaultDpi: number;
  defaultMaxDimPx: number;
  minMaxDimPx: number;
  minScaleFactor: number;
  preferMozJpeg: boolean;
}

function resolveUltraIntent(
  refBytes: number,
  options: CompressPdfOptions,
  isMobileOrTablet: boolean
): UltraIntent {
  const mode = options.mode || 'smart-hybrid';
  const quality = Math.max(0.2, Math.min(0.95, options.quality ?? 0.78));
  const dpi = Math.max(72, Math.min(300, options.dpi ?? 150));
  const userMaxW = options.maxPageWidthPx && options.maxPageWidthPx > 0 ? options.maxPageWidthPx : 0;
  const grayscale = Boolean(options.grayscale);
  const enhanceTextContrast = Boolean(options.enhanceTextContrast);

  if (mode === 'target-size' && options.targetSizeBytes && options.targetSizeBytes > 0) {
    const target = Math.max(16384, Math.round(options.targetSizeBytes));
    return {
      tier: 'target-size',
      goalBytes: Math.max(12288, Math.round(target * 0.93)),
      hardCeilingBytes: target,
      defaultQuality: 0.68,
      minQuality: 0.1,
      maxQuality: 0.9,
      defaultDpi: 120,
      defaultMaxDimPx: userMaxW || (isMobileOrTablet ? 1320 : 1560),
      minMaxDimPx: 400,
      minScaleFactor: 0.25,
      preferMozJpeg: grayscale || target < refBytes * 0.35,
    };
  }

  // Dedicated Best-Quality Black & White preset (UI sends raster-compress + 150 DPI + q=0.72 + gray + enhance)
  if (grayscale && enhanceTextContrast && quality >= 0.58 && dpi >= 120) {
    return {
      tier: 'bw-hq',
      goalBytes: Math.round(refBytes * 0.34),
      hardCeilingBytes: Math.round(refBytes * 0.48),
      defaultQuality: Math.max(0.68, Math.min(0.84, quality)),
      minQuality: 0.34,
      maxQuality: 0.88,
      defaultDpi: dpi,
      defaultMaxDimPx: userMaxW || (isMobileOrTablet ? 1754 : 2100),
      minMaxDimPx: 1120,
      minScaleFactor: 0.65,
      preferMozJpeg: true,
    };
  }

  // Best Quality (smart-hybrid >= 0.88)
  if (mode === 'smart-hybrid' && quality >= 0.88) {
    return {
      tier: 'max-quality',
      goalBytes: Math.round(refBytes * 0.72),
      hardCeilingBytes: Math.round(refBytes * 0.85),
      defaultQuality: quality,
      minQuality: 0.74,
      maxQuality: 0.94,
      defaultDpi: Math.max(180, dpi),
      defaultMaxDimPx: userMaxW || (isMobileOrTablet ? 2000 : 2400),
      minMaxDimPx: 1400,
      minScaleFactor: 0.8,
      preferMozJpeg: grayscale,
    };
  }

  // Smallest / Extreme (10–20%): tries ultra-fast Native first; auto-upgrades to MozJPEG MS-SSIM QT2 if q<0.38 or >ceiling!
  // Grayscale / B&W always stays on true 1-channel /DeviceGray MozJPEG for crispness & compact size.
  if (mode === 'raster-compress' || quality <= 0.6) {
    const isExt = quality <= 0.35;
    return {
      tier: isExt ? 'extreme' : 'smallest',
      goalBytes: Math.round(refBytes * (isExt ? 0.13 : 0.16)),
      hardCeilingBytes: Math.round(refBytes * (isExt ? 0.165 : 0.194)),
      defaultQuality: isExt ? 0.34 : 0.48,
      minQuality: isExt ? 0.12 : 0.16,
      maxQuality: 0.74,
      defaultDpi: isExt ? 96 : 112,
      defaultMaxDimPx: userMaxW || (isExt ? 1080 : 1280),
      minMaxDimPx: isExt ? 480 : 600,
      minScaleFactor: isExt ? 0.32 : 0.38,
      preferMozJpeg: grayscale,
    };
  }

  // Balanced (~45–49.2%, strictly < 50% with Smallpdf/iLovePDF-grade A4 crisp clarity & fast native encoding)
  return {
    tier: 'balanced',
    goalBytes: Math.round(refBytes * 0.46),
    hardCeilingBytes: Math.round(refBytes * 0.492),
    defaultQuality: quality,
    minQuality: 0.3,
    maxQuality: 0.86,
    defaultDpi: Math.min(200, Math.max(130, dpi)),
    defaultMaxDimPx: userMaxW || (isMobileOrTablet ? 1654 : 1920),
    minMaxDimPx: 860,
    minScaleFactor: 0.54,
    preferMozJpeg: grayscale,
  };
}

function buildCalibrationProfiles(intent: UltraIntent): UltraImageCalibrateProfile[] {
  const d = intent.defaultMaxDimPx;
  if (intent.tier === 'max-quality') {
    return [
      { quality: intent.maxQuality, maxDimPx: d, scaleFactor: 1 },
      { quality: intent.defaultQuality, maxDimPx: d, scaleFactor: 1 },
      { quality: intent.minQuality, maxDimPx: Math.max(intent.minMaxDimPx, Math.round(d * 0.85)), scaleFactor: 1 },
    ];
  }
  if (intent.tier === 'bw-hq') {
    return [
      { quality: 0.8, maxDimPx: d, scaleFactor: 1 },
      { quality: 0.68, maxDimPx: Math.max(1460, Math.round(d * 0.94)), scaleFactor: 0.94 },
      { quality: 0.54, maxDimPx: Math.max(1260, Math.round(d * 0.84)), scaleFactor: 0.84 },
      { quality: intent.minQuality, maxDimPx: intent.minMaxDimPx, scaleFactor: intent.minScaleFactor },
    ];
  }
  if (intent.tier === 'smallest' || intent.tier === 'extreme') {
    const ext = intent.tier === 'extreme';
    return [
      { quality: ext ? 0.48 : 0.56, maxDimPx: d, scaleFactor: 1 },
      { quality: ext ? 0.38 : 0.45, maxDimPx: Math.max(ext ? 800 : 940, Math.round(d * 0.9)), scaleFactor: 0.9 },
      { quality: ext ? 0.28 : 0.35, maxDimPx: Math.max(ext ? 680 : 800, Math.round(d * 0.78)), scaleFactor: 0.78 },
      { quality: ext ? 0.2 : 0.25, maxDimPx: Math.max(intent.minMaxDimPx, Math.round(d * 0.64)), scaleFactor: 0.64 },
      { quality: intent.minQuality, maxDimPx: intent.minMaxDimPx, scaleFactor: intent.minScaleFactor },
    ];
  }
  if (intent.tier === 'target-size') {
    return [
      { quality: 0.78, maxDimPx: Math.round(d * 1.02), scaleFactor: 1 },
      { quality: 0.58, maxDimPx: Math.round(d * 0.88), scaleFactor: 0.88 },
      { quality: 0.4, maxDimPx: Math.max(540, Math.round(d * 0.72)), scaleFactor: 0.72 },
      { quality: 0.24, maxDimPx: Math.max(460, Math.round(d * 0.54)), scaleFactor: 0.54 },
      { quality: intent.minQuality, maxDimPx: intent.minMaxDimPx, scaleFactor: intent.minScaleFactor },
    ];
  }
  // Balanced (<50% with Smallpdf/iLovePDF smooth quality/resolution taper)
  return [
    { quality: Math.min(intent.maxQuality, 0.8), maxDimPx: d, scaleFactor: 1 },
    { quality: Math.min(intent.maxQuality, 0.7), maxDimPx: Math.max(1460, Math.round(d * 0.95)), scaleFactor: 0.95 },
    { quality: 0.6, maxDimPx: Math.max(1280, Math.round(d * 0.88)), scaleFactor: 0.88 },
    { quality: 0.48, maxDimPx: Math.max(1120, Math.round(d * 0.78)), scaleFactor: 0.78 },
    { quality: 0.36, maxDimPx: Math.max(920, Math.round(d * 0.65)), scaleFactor: 0.65 },
    { quality: intent.minQuality, maxDimPx: intent.minMaxDimPx, scaleFactor: Math.max(intent.minScaleFactor, 0.54) },
  ];
}

// ============================================================================
// Fast Zero-Allocation Byte-Level PDF Dict Inspection
// ============================================================================

const SUBTYPE_IMAGE = ASCII_ENC.encode('Image');
const FILTER_KEY = ASCII_ENC.encode('/Filter');
const FLATE_DECODE = ASCII_ENC.encode('/FlateDecode');
const DECODEPARMS_KEY = ASCII_ENC.encode('/DecodeParms');
const DP_KEY = ASCII_ENC.encode('/DP');
const PREDICTOR_KEY = ASCII_ENC.encode('/Predictor');
const COLORS_KEY = ASCII_ENC.encode('/Colors');
const COLUMNS_KEY = ASCII_ENC.encode('/Columns');
const METADATA_KEY = ASCII_ENC.encode('/Metadata');
const ANNOTS_KEY = ASCII_ENC.encode('/Annots');
const COLOR_C_KEY = ASCII_ENC.encode('/C');
const LENGTH1_KEY = ASCII_ENC.encode('/Length1');
const FONTFILE_KEY = ASCII_ENC.encode('/FontFile');
const CMAPNAME_KEY = ASCII_ENC.encode('/CMapName');
const SUBTYPE_XML_KEY = ASCII_ENC.encode('/XML');
const SUBTYPE_TYPE1C_KEY = ASCII_ENC.encode('/Type1C');
const ICC_N_KEY = ASCII_ENC.encode('/N ');

function isNonContentGraySkipStream(dictBytes: Uint8Array): boolean {
  return (
    indexOfBytes(dictBytes, LENGTH1_KEY) >= 0 ||
    indexOfBytes(dictBytes, FONTFILE_KEY) >= 0 ||
    indexOfBytes(dictBytes, CMAPNAME_KEY) >= 0 ||
    indexOfBytes(dictBytes, METADATA_KEY) >= 0 ||
    indexOfBytes(dictBytes, SUBTYPE_XML_KEY) >= 0 ||
    indexOfBytes(dictBytes, SUBTYPE_TYPE1C_KEY) >= 0 ||
    indexOfBytes(dictBytes, ICC_N_KEY) >= 0
  );
}

const RE_FILTER = /\/Filter\s*(\/([A-Za-z0-9]+)|\[\s*([^\]]+)\])/;
const RE_CS_NAME = /\/ColorSpace\s*\/([A-Za-z0-9]+)/;
const RE_CS_REF = /\/ColorSpace\s*(\d+)\s+\d+\s+R/;
const RE_CS_ARR = /\/ColorSpace\s*\[\s*\/([A-Za-z0-9]+)(?:\s+(\d+)\s+\d+\s+R)?\s*\]/;
const RE_CS_ARR_OPEN = /\/ColorSpace\s*\[/;
const RE_TYPE_METADATA = /\/Type\s*\/Metadata(?=[\s/<>\[\]()])/;
const RE_METADATA_REF = /\/Metadata\s+\d+\s+\d+\s+R/g;
const RE_ANNOTS = /\/Annots\s*(\[\s*[^\]]*\]|\d+\s+\d+\s+R)/g;
const RE_C_ARRAY = /\/C\s*\[/;
const RE_C_RGB = /(\/C\s*\[\s*)(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s*\]/g;
const RE_SMASK_VAL = /\/SMask\s+(\d+\s+\d+\s+R|true|false|\[[^\]]*\])/;
const RE_MASK_VAL = /\/Mask\s+(\d+\s+\d+\s+R|true|false|\[[^\]]*\])/;
const RE_INTERP_VAL = /\/Interpolate\s+(\d+\s+\d+\s+R|true|false|\[[^\]]*\])/;

// Compact O(1) object bitmask flags (replaces 4 Set/Map hash lookups per object on 1M-20M object PDFs)
const FLAG_SKIP_SYS = 1;
const FLAG_CANDIDATE = 2;
const FLAG_DEFLATE = 4;
const FLAG_GRAY_CONTENT = 8;
const FLAG_FAST_SKIPPED = 16;

function indexOfBytes(hay: Uint8Array, needle: Uint8Array, start = 0): number {
  const nl = needle.length;
  const end = hay.length - nl;
  const first = needle[0];
  outer: for (let i = start; i <= end; i++) {
    if (hay[i] !== first) continue;
    for (let j = 1; j < nl; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function getPdfName(val: PdfVal | undefined): string {
  if (val && typeof val === 'object' && val.type === 'name') return val.value;
  return '';
}

function getPdfNumber(val: PdfVal | undefined): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

function isPdfKeyBoundary(b: number): boolean {
  return b <= 32 || b === 47 || b === 60 || b === 62 || b === 91 || b === 93 || b === 40 || b === 41;
}

function readFastAsciiInt(dictBytes: Uint8Array, keyAscii: string): number {
  const kl = keyAscii.length;
  const len = dictBytes.length;
  for (let i = 0; i <= len - kl; i++) {
    if (dictBytes[i] !== 47) continue; // '/'
    let ok = true;
    for (let j = 1; j < kl; j++) {
      if (dictBytes[i + j] !== keyAscii.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let p = i + kl;
    if (p >= len || !isPdfKeyBoundary(dictBytes[p])) continue;
    while (p < len && dictBytes[p] <= 32) p++;
    if (p >= len || dictBytes[p] < 48 || dictBytes[p] > 57) return -1;
    let val = 0;
    while (p < len && dictBytes[p] >= 48 && dictBytes[p] <= 57) {
      val = val * 10 + (dictBytes[p] - 48);
      p++;
    }
    return val;
  }
  return -1;
}

function hasPdfKey(dictBytes: Uint8Array, keyAscii: string): boolean {
  const kl = keyAscii.length;
  const len = dictBytes.length;
  for (let i = 0; i <= len - kl; i++) {
    if (dictBytes[i] !== 47) continue;
    let ok = true;
    for (let j = 1; j < kl; j++) {
      if (dictBytes[i + j] !== keyAscii.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const end = i + kl;
    if (end >= len || isPdfKeyBoundary(dictBytes[end])) return true;
  }
  return false;
}

function readRawDictValueString(dictBytes: Uint8Array, keyAscii: string): string | undefined {
  const text = LATIN1_DEC.decode(dictBytes);
  const re = new RegExp(`${keyAscii}\\s+(\\d+\\s+\\d+\\s+R|true|false|\\[[^\\]]*\\])`);
  const m = re.exec(text);
  return m ? m[1].trim() : undefined;
}

function getDictFilterNames(map: Map<string, PdfVal>): string[] {
  const f = map.get('Filter');
  if (!f) return [];
  if (typeof f === 'object' && f.type === 'name') return [f.value];
  if (typeof f === 'object' && f.type === 'array') {
    const out: string[] = [];
    for (const item of f.items) {
      if (item && typeof item === 'object' && item.type === 'name') out.push(item.value);
    }
    return out;
  }
  return [];
}

interface FastImageHeaderResult {
  action: 'skip' | 'candidate' | 'ast';
  streamKind?: UltraImageStreamKind;
  srcWidth?: number;
  srcHeight?: number;
  colorType?: UltraImageColorType;
  bitsPerComponent?: number;
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
  smaskRaw?: string;
  maskRaw?: string;
  interpRaw?: string;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
}

function matchesAsciiKeyValue(dictBytes: Uint8Array, keyAscii: string, valAscii: string): boolean {
  const kl = keyAscii.length;
  const vl = valAscii.length;
  const len = dictBytes.length;
  for (let i = 0; i <= len - kl; i++) {
    if (dictBytes[i] !== 47) continue;
    let ok = true;
    for (let j = 1; j < kl; j++) {
      if (dictBytes[i + j] !== keyAscii.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let p = i + kl;
    if (p >= len || !isPdfKeyBoundary(dictBytes[p])) continue;
    while (p < len && dictBytes[p] <= 32) p++;
    if (p + vl > len) return false;
    let vok = true;
    for (let j = 0; j < vl; j++) {
      if (dictBytes[p + j] !== valAscii.charCodeAt(j)) {
        vok = false;
        break;
      }
    }
    if (!vok) continue;
    const end = p + vl;
    if (end >= len || isPdfKeyBoundary(dictBytes[end])) return true;
  }
  return false;
}

function scanImageDictBytesFast(
  dictBytes: Uint8Array,
  streamLen: number,
  minCandidateBytes: number,
  minImgDim: number,
  colorCache?: Map<number, ResolvedColorInfo | null>
): FastImageHeaderResult {
  // Zero-allocation pure-byte fast rejects before TextDecoder or regexes
  if (streamLen < minCandidateBytes) return { action: 'skip' };
  if (indexOfBytes(dictBytes, SUBTYPE_IMAGE) < 0) return { action: 'skip' };
  if (!matchesAsciiKeyValue(dictBytes, '/Subtype', '/Image')) return { action: 'skip' };
  if (hasPdfKey(dictBytes, '/ImageMask') && matchesAsciiKeyValue(dictBytes, '/ImageMask', 'true')) {
    return { action: 'skip' };
  }
  if (hasPdfKey(dictBytes, '/Decode')) return { action: 'ast' };

  const srcWidth = readFastAsciiInt(dictBytes, '/Width');
  const srcHeight = readFastAsciiInt(dictBytes, '/Height');
  if (srcWidth < minImgDim || srcHeight < minImgDim) return { action: 'skip' };

  const rawBpc = readFastAsciiInt(dictBytes, '/BitsPerComponent');
  const bpc = rawBpc > 0 ? rawBpc : 8;
  if (bpc !== 8 && bpc !== 4 && bpc !== 2 && bpc !== 1) return { action: 'skip' };

  const subtypeStr = LATIN1_DEC.decode(dictBytes);

  // Classify filter
  let streamKind: UltraImageStreamKind | null = null;
  const fIdx = indexOfBytes(dictBytes, FILTER_KEY);
  if (fIdx < 0) {
    streamKind = 'raw';
  } else {
    const fm = RE_FILTER.exec(subtypeStr);
    if (!fm) return { action: 'ast' };
    if (fm[2]) {
      if (fm[2] === 'DCTDecode') streamKind = 'dct';
      else if (fm[2] === 'FlateDecode') streamKind = 'flate';
      else if (fm[2] === 'JPXDecode') {
        const smi = readFastAsciiInt(dictBytes, '/SMaskInData');
        if (smi === 1 || smi === 2) return { action: 'skip' };
        streamKind = 'jpx';
      } else {
        return { action: 'skip' };
      }
    } else if (fm[3]) {
      const names = fm[3].match(/\/([A-Za-z0-9]+)/g)?.map((s) => s.slice(1)) || [];
      if (names.length === 1) {
        if (names[0] === 'DCTDecode') streamKind = 'dct';
        else if (names[0] === 'FlateDecode') streamKind = 'flate';
        else if (names[0] === 'JPXDecode') streamKind = 'jpx';
        else return { action: 'skip' };
      } else if (names.length === 2 && names[1] === 'DCTDecode') {
        if (names[0] === 'FlateDecode') streamKind = 'flate-dct';
        else if (names[0] === 'ASCII85Decode') streamKind = 'a85-dct';
        else if (names[0] === 'ASCIIHexDecode') streamKind = 'ahex-dct';
        else return { action: 'skip' };
      } else {
        return { action: 'skip' };
      }
    }
  }
  if (!streamKind) return { action: 'skip' };

  // Fast ColorSpace detection with O(1) indirect/ICCBased cache hit (avoids 1M+ AST fallbacks!)
  let colorType: UltraImageColorType | null = null;
  let csPalette: Uint8Array | undefined;
  let csPaletteBase: 'rgb' | 'gray' | undefined;
  const csMatch = RE_CS_NAME.exec(subtypeStr);
  if (csMatch) {
    if (csMatch[1] === 'DeviceRGB' || csMatch[1] === 'CalRGB') colorType = 'rgb';
    else if (csMatch[1] === 'DeviceGray' || csMatch[1] === 'CalGray') colorType = 'gray';
    else if (csMatch[1] === 'DeviceCMYK') colorType = 'cmyk';
    else return { action: 'ast' };
  } else {
    const refMatch = RE_CS_REF.exec(subtypeStr);
    if (refMatch) {
      const cached = colorCache?.get(Number(refMatch[1]));
      if (cached) {
        colorType = cached.colorType;
        csPalette = cached.palette;
        csPaletteBase = cached.paletteBase;
      } else {
        return { action: 'ast' };
      }
    } else {
      const arrMatch = RE_CS_ARR.exec(subtypeStr);
      if (arrMatch) {
        const tag = arrMatch[1];
        if (!arrMatch[2] && (tag === 'DeviceRGB' || tag === 'CalRGB')) colorType = 'rgb';
        else if (!arrMatch[2] && (tag === 'DeviceGray' || tag === 'CalGray')) colorType = 'gray';
        else if (!arrMatch[2] && tag === 'DeviceCMYK') colorType = 'cmyk';
        else if (tag === 'ICCBased' && arrMatch[2]) {
          const cached = colorCache?.get(Number(arrMatch[2]));
          if (cached) {
            colorType = cached.colorType;
            csPalette = cached.palette;
            csPaletteBase = cached.paletteBase;
          } else {
            return { action: 'ast' };
          }
        } else {
          return { action: 'ast' };
        }
      } else if (RE_CS_ARR_OPEN.test(subtypeStr)) {
        return { action: 'ast' };
      } else if (streamKind !== 'flate' && streamKind !== 'raw') {
        colorType = 'rgb';
      } else {
        return { action: 'ast' };
      }
    }
  }
  if (bpc !== 8 && streamKind === 'flate' && colorType !== 'gray' && colorType !== 'indexed') return { action: 'skip' };
  if (bpc !== 8 && streamKind === 'raw' && colorType !== 'gray' && colorType !== 'indexed') return { action: 'skip' };

  let predictor: number | undefined;
  let predictorColors: number | undefined;
  let predictorColumns: number | undefined;
  if (streamKind === 'flate') {
    const dpIdx = indexOfBytes(dictBytes, DECODEPARMS_KEY);
    const shortIdx = dpIdx >= 0 ? dpIdx : indexOfBytes(dictBytes, DP_KEY);
    if (shortIdx >= 0) {
      const sub = dictBytes.subarray(shortIdx);
      if (indexOfBytes(sub, PREDICTOR_KEY) >= 0) {
        const p = readFastAsciiInt(sub, '/Predictor');
        if (p > 1) {
          predictor = p;
          if (indexOfBytes(sub, COLORS_KEY) >= 0) {
            const c = readFastAsciiInt(sub, '/Colors');
            if (c > 0) predictorColors = c;
          }
          if (indexOfBytes(sub, COLUMNS_KEY) >= 0) {
            const col = readFastAsciiInt(sub, '/Columns');
            if (col > 0) predictorColumns = col;
          }
        }
      }
    }
  }

  return {
    action: 'candidate',
    streamKind,
    srcWidth,
    srcHeight,
    colorType,
    bitsPerComponent: bpc,
    palette: csPalette,
    paletteBase: csPaletteBase,
    predictor,
    predictorColors,
    predictorColumns,
    smaskRaw: hasPdfKey(dictBytes, '/SMask') ? RE_SMASK_VAL.exec(subtypeStr)?.[1].trim() : undefined,
    maskRaw: hasPdfKey(dictBytes, '/Mask') ? RE_MASK_VAL.exec(subtypeStr)?.[1].trim() : undefined,
    interpRaw: hasPdfKey(dictBytes, '/Interpolate') ? RE_INTERP_VAL.exec(subtypeStr)?.[1].trim() : undefined,
  };
}

interface ResolvedColorInfo {
  colorType: UltraImageColorType;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
}

function decodePdfStringTokenBytes(src: Uint8Array, start: number, end: number): Uint8Array {
  if (start >= end) return new Uint8Array(0);
  if (src[start] === 0x3c) {
    // Hex string <...>
    const out = new Uint8Array(Math.ceil((end - start) / 2));
    let hi = -1;
    let o = 0;
    for (let i = start + 1; i < end; i++) {
      const c = src[i];
      if (c === 0x3e) break;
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
  if (src[start] === 0x28) {
    // Literal string (...)
    const out = new Uint8Array(end - start);
    let o = 0;
    let depth = 1;
    for (let i = start + 1; i < end; i++) {
      const c = src[i];
      if (c === 0x5c && i + 1 < end) {
        const n = src[++i];
        if (n === 110) out[o++] = 10;
        else if (n === 114) out[o++] = 13;
        else if (n === 116) out[o++] = 9;
        else if (n === 98) out[o++] = 8;
        else if (n === 102) out[o++] = 12;
        else if (n >= 48 && n <= 55) {
          let oct = n - 48;
          if (i + 1 < end && src[i + 1] >= 48 && src[i + 1] <= 55) oct = (oct << 3) | (src[++i] - 48);
          if (i + 1 < end && src[i + 1] >= 48 && src[i + 1] <= 55) oct = (oct << 3) | (src[++i] - 48);
          out[o++] = oct & 0xff;
        } else if (n === 13 || n === 10) {
          if (n === 13 && i + 1 < end && src[i + 1] === 10) i++;
        } else {
          out[o++] = n;
        }
      } else if (c === 0x28) {
        depth++;
        out[o++] = c;
      } else if (c === 0x29) {
        depth--;
        if (depth === 0) break;
        out[o++] = c;
      } else {
        out[o++] = c;
      }
    }
    return out.subarray(0, o);
  }
  return src.subarray(start, end);
}

async function resolveIndexedPaletteBytes(
  doc: PdfDiskDocument,
  lookupVal: PdfVal | undefined,
  ownerBytes: Uint8Array,
  paletteCache: Map<number, Uint8Array | null>,
  seqReader?: SequentialDiskReader
): Promise<Uint8Array | undefined> {
  if (!lookupVal) return undefined;
  if (lookupVal && typeof lookupVal === 'object' && lookupVal.type === 'ref') {
    if (paletteCache.has(lookupVal.num)) return paletteCache.get(lookupVal.num) ?? undefined;
    const obj = await doc.readObject(lookupVal.num, seqReader ? { seqReader } : { directSlice: true });
    let bytes: Uint8Array | undefined;
    if (obj && obj.kind === 'plain' && obj.value && typeof obj.value === 'object' && obj.value.type === 'string') {
      bytes = decodePdfStringTokenBytes(obj.rawBytes, obj.value.start, obj.value.end);
    } else if (obj && obj.kind === 'stream' && obj.streamLen > 0 && obj.streamLen <= 65536) {
      const slice = await doc.file.slice(obj.streamFileStart, obj.streamFileStart + obj.streamLen).arrayBuffer();
      const raw = new Uint8Array(slice);
      const filt = getDictFilterNames(obj.dictVal.map);
      if (filt.length === 1 && filt[0] === 'FlateDecode' && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate');
        const w = ds.writable.getWriter();
        const outP = new Response(ds.readable).arrayBuffer();
        await w.write(raw as unknown as BufferSource);
        await w.close();
        bytes = new Uint8Array(await outP);
      } else {
        bytes = raw;
      }
    }
    paletteCache.set(lookupVal.num, bytes ?? null);
    return bytes;
  }
  if (lookupVal && typeof lookupVal === 'object' && lookupVal.type === 'string') {
    return decodePdfStringTokenBytes(ownerBytes, lookupVal.start, lookupVal.end);
  }
  return undefined;
}

async function resolveImageColorInfo(
  doc: PdfDiskDocument,
  csVal: PdfVal | undefined,
  ownerBytes: Uint8Array,
  colorCache: Map<number, ResolvedColorInfo | null>,
  paletteCache: Map<number, Uint8Array | null>,
  seqReader?: SequentialDiskReader
): Promise<ResolvedColorInfo | null> {
  if (!csVal) return null;
  if (typeof csVal === 'object' && csVal.type === 'name') {
    if (csVal.value === 'DeviceRGB' || csVal.value === 'CalRGB') return { colorType: 'rgb' };
    if (csVal.value === 'DeviceGray' || csVal.value === 'CalGray') return { colorType: 'gray' };
    if (csVal.value === 'DeviceCMYK') return { colorType: 'cmyk' };
    return null;
  }
  if (typeof csVal === 'object' && csVal.type === 'ref') {
    if (colorCache.has(csVal.num)) return colorCache.get(csVal.num) ?? null;
    const obj = await doc.readObject(csVal.num, seqReader ? { seqReader } : { directSlice: true });
    let resolved: ResolvedColorInfo | null = null;
    if (obj && obj.kind === 'plain') {
      resolved = await resolveImageColorInfo(doc, obj.value, obj.rawBytes, colorCache, paletteCache, seqReader);
    }
    colorCache.set(csVal.num, resolved);
    return resolved;
  }
  if (typeof csVal === 'object' && csVal.type === 'array' && csVal.items.length >= 1) {
    const tag = getPdfName(csVal.items[0]);
    if (tag === 'ICCBased' && csVal.items[1] && typeof csVal.items[1] === 'object' && csVal.items[1].type === 'ref') {
      const num = csVal.items[1].num;
      if (colorCache.has(num)) return colorCache.get(num) ?? null;
      const obj = await doc.readObject(num, seqReader ? { seqReader } : { directSlice: true });
      let res: ResolvedColorInfo | null = null;
      if (obj && obj.kind === 'stream') {
        const n = getPdfNumber(obj.dictVal.map.get('N'));
        if (n === 1) res = { colorType: 'gray' };
        else if (n === 3) res = { colorType: 'rgb' };
        else if (n === 4) res = { colorType: 'cmyk' };
      }
      colorCache.set(num, res);
      return res;
    }
    if (tag === 'CalRGB') return { colorType: 'rgb' };
    if (tag === 'CalGray') return { colorType: 'gray' };
    if (tag === 'Indexed' && csVal.items.length >= 4) {
      const base = await resolveImageColorInfo(doc, csVal.items[1], ownerBytes, colorCache, paletteCache, seqReader);
      if (base && (base.colorType === 'rgb' || base.colorType === 'gray')) {
        const pal = await resolveIndexedPaletteBytes(doc, csVal.items[3], ownerBytes, paletteCache, seqReader);
        if (pal && pal.byteLength > 0) {
          return { colorType: 'indexed', palette: pal, paletteBase: base.colorType };
        }
      }
    }
  }
  return null;
}

// ============================================================================
// Worker Pool
// ============================================================================

type PendingResolver = {
  resolve: (r: UltraImageWorkerResponse) => void;
  reject: (e: Error) => void;
};

class UltraScaleImageWorkerPool {
  private workers: Worker[] = [];
  private loads: number[] = [];
  private rrCursor = 0;
  private pending = new Map<number, PendingResolver>();
  private nextId = 1;
  private disposed = false;
  private mozWarmed = false;

  constructor(count: number, private readonly maxSlots: number) {
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('../../../workers/heavy/ultraScaleImageWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (ev: MessageEvent<UltraImageWorkerResponse>) => {
        const reply = ev.data;
        if (!reply || typeof reply.id !== 'number') return;
        const p = this.pending.get(reply.id);
        if (p) {
          this.pending.delete(reply.id);
          if (this.loads[i] > 0) this.loads[i]--;
          p.resolve(reply);
        }
      };
      w.onerror = () => {
        // Reject only stuck jobs assigned? Safe fallback: reject pending on fatal worker crash
        for (const [id, p] of this.pending.entries()) {
          p.reject(new Error('Image worker crashed.'));
          this.pending.delete(id);
        }
      };
      this.workers.push(w);
      this.loads.push(0);
    }
  }

  private pickWorkerIdx(): number {
    const len = this.loads.length;
    if (len <= 1) return 0;
    const start = this.rrCursor % len;
    let best = start;
    let bestLoad = this.loads[best] ?? 0;
    for (let step = 1; step < len; step++) {
      const idx = (start + step) % len;
      if (this.loads[idx] < bestLoad) {
        best = idx;
        bestLoad = this.loads[idx];
      }
    }
    this.rrCursor = (best + 1) % len;
    return best;
  }

  async initSourceFile(file: File): Promise<void> {
    await Promise.all(
      this.workers.map((w) => {
        const id = this.nextId++;
        return new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 4000);
          this.pending.set(id, {
            resolve: () => {
              clearTimeout(timer);
              resolve();
            },
            reject: () => {
              clearTimeout(timer);
              resolve();
            },
          });
          w.postMessage({ kind: 'init-file', id, file, maxSlots: this.maxSlots } satisfies UltraImageInitFileJob);
        });
      })
    );
  }

  async warmMozJpeg(): Promise<void> {
    if (this.mozWarmed || this.disposed || this.workers.length === 0) return;
    this.mozWarmed = true;
    await Promise.all(
      this.workers.map((w) => {
        const id = this.nextId++;
        return new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 5000);
          this.pending.set(id, {
            resolve: () => {
              clearTimeout(timer);
              resolve();
            },
            reject: () => {
              clearTimeout(timer);
              resolve();
            },
          });
          w.postMessage({ kind: 'warm-moz', id } satisfies UltraImageWarmMozJob);
        });
      })
    );
  }

  run(
    job:
      | Omit<UltraImageTranscodeJob, 'id'>
      | Omit<UltraImageCalibrateJob, 'id'>
      | Omit<UltraImageDeflateJob, 'id'>
      | Omit<UltraImageGrayscaleContentJob, 'id'>,
    transfer?: Transferable[]
  ): Promise<UltraImageWorkerResponse> {
    if (this.disposed || this.workers.length === 0) {
      return Promise.reject(new Error('Worker pool disposed.'));
    }
    const id = this.nextId++;
    const wIdx = this.pickWorkerIdx();
    this.loads[wIdx]++;
    const payload = { ...job, id } as UltraImageWorkerRequest;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        if (transfer && transfer.length > 0) this.workers[wIdx].postMessage(payload, transfer);
        else this.workers[wIdx].postMessage(payload);
      } catch (err) {
        this.pending.delete(id);
        if (this.loads[wIdx] > 0) this.loads[wIdx]--;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const w of this.workers) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
    this.workers.length = 0;
    this.loads.length = 0;
    for (const [, p] of this.pending.entries()) {
      p.reject(new Error(PROCESSING_CANCELLED_TOKEN));
    }
    this.pending.clear();
  }
}

// ============================================================================
// PDF Dictionary & 64-Bit Cross-Reference Stream Writers
// ============================================================================

interface UltraImageCandidate {
  objNum: number;
  genNum: number;
  streamStart: number;
  streamLen: number;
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
  smaskRaw?: string;
  maskRaw?: string;
  interpRaw?: string;
}

function stripMetadataOrAnnotsFromDictBytes(
  dictBytes: Uint8Array,
  stripMetadata: boolean,
  stripAnnotations: boolean,
  grayscale: boolean,
  enhanceTextContrast: boolean
): Uint8Array {
  // Pure-byte quick reject skips 95%+ of TextDecoder + regex calls on huge PDFs
  const hasMeta = stripMetadata && indexOfBytes(dictBytes, METADATA_KEY) >= 0;
  const hasAnnots = stripAnnotations && indexOfBytes(dictBytes, ANNOTS_KEY) >= 0;
  const hasC = grayscale && indexOfBytes(dictBytes, COLOR_C_KEY) >= 0;
  if (!hasMeta && !hasAnnots && !hasC) return dictBytes;

  let s = LATIN1_DEC.decode(dictBytes);
  let changed = false;
  if (hasMeta) {
    RE_METADATA_REF.lastIndex = 0;
    const next = s.replace(RE_METADATA_REF, '');
    if (next !== s) {
      s = next;
      changed = true;
    }
  }
  if (hasAnnots) {
    RE_ANNOTS.lastIndex = 0;
    const next = s.replace(RE_ANNOTS, '');
    if (next !== s) {
      s = next;
      changed = true;
    }
  }
  if (hasC && RE_C_ARRAY.test(s)) {
    RE_C_RGB.lastIndex = 0;
    const next = s.replace(RE_C_RGB, (_m, pre, r, g, b) => {
      let y = Math.max(0, Math.min(1, 0.299 * +r + 0.587 * +g + 0.114 * +b));
      if (enhanceTextContrast) y = y < 0.45 ? y * 0.52 : y > 0.93 ? 1 : y;
      return `${pre}${y.toFixed(3)} ]`;
    });
    if (next !== s) {
      s = next;
      changed = true;
    }
  }
  return changed ? ASCII_ENC.encode(s) : dictBytes;
}

function buildRewrittenContentDictBytes(
  dictBytes: Uint8Array,
  newLength: number,
  outFlate: boolean
): Uint8Array | null {
  const s = LATIN1_DEC.decode(dictBytes)
    .replace(/\/Length\s+\d+(?:\s+\d+\s+R)?/, '')
    .replace(/\/Filter\s*(?:\[\s*\/FlateDecode\s*\]|\/FlateDecode)/, '');
  const idx = s.lastIndexOf('>>');
  if (idx < 0) return null;
  const flateStr = outFlate ? ' /Filter /FlateDecode' : '';
  return ASCII_ENC.encode(`${s.slice(0, idx)}${flateStr} /Length ${newLength} ${s.slice(idx)}`);
}

function buildDeflatedStreamDictBytes(dictBytes: Uint8Array, newLength: number): Uint8Array | null {
  const s = LATIN1_DEC.decode(dictBytes).replace(/\/Length\s+\d+(?:\s+\d+\s+R)?/, '');
  const idx = s.lastIndexOf('>>');
  if (idx < 0) return null;
  return ASCII_ENC.encode(`${s.slice(0, idx)} /Filter /FlateDecode /Length ${newLength} ${s.slice(idx)}`);
}

function buildRewrittenImageDict(
  cand: UltraImageCandidate,
  outW: number,
  outH: number,
  outLen: number,
  colorSpace: 'DeviceRGB' | 'DeviceGray'
): string {
  return (
    `<< /Type /XObject /Subtype /Image /Width ${outW} /Height ${outH} /ColorSpace /${colorSpace}` +
    ` /BitsPerComponent 8 /Filter /DCTDecode /Length ${outLen}` +
    (cand.smaskRaw ? ` /SMask ${cand.smaskRaw}` : '') +
    (cand.maskRaw ? ` /Mask ${cand.maskRaw}` : '') +
    (cand.interpRaw ? ` /Interpolate ${cand.interpRaw}` : '') +
    ' >>'
  );
}

function containsPdfEofMarker(u8: Uint8Array): boolean {
  const limit = u8.length - 4;
  let pos = 0;
  while (pos < limit) {
    const idx = u8.indexOf(0x25, pos); // SIMD-accelerated search for '%'
    if (idx < 0 || idx >= limit) return false;
    if (
      u8[idx + 1] === 0x25 &&
      u8[idx + 2] === 0x45 &&
      u8[idx + 3] === 0x4f &&
      u8[idx + 4] === 0x46
    ) {
      return true;
    }
    pos = idx + 1;
  }
  return false;
}

interface PackedObjStmChunk {
  stmId: number;
  stmOffset: number;
  objNums: Uint32Array;
}

async function writeAuto64XRefTrailer(
  writer: OpfsDiskStreamWriter,
  maxObjNum: number,
  offsets: Float64Array | null,
  gens: Uint16Array | null,
  sparseOffsets: Map<number, number> | null,
  sparseGens: Map<number, number> | null,
  rootObjNum: number,
  infoObjNum: number,
  stripMetadata: boolean,
  packedChunks?: PackedObjStmChunk[]
): Promise<void> {
  const xrefStart = writer.byteCursor;
  const hasPacked = Boolean(packedChunks && packedChunks.length > 0);
  const getOff = (id: number): number =>
    offsets ? (id < offsets.length ? offsets[id] : 0) : (sparseOffsets?.get(id) ?? 0);
  const getGen = (id: number): number =>
    gens ? (id < gens.length ? gens[id] : 0) : (sparseGens?.get(id) ?? 0);
  const infoPart = !stripMetadata && infoObjNum > 0 && getOff(infoObjNum) > 0 ? ` /Info ${infoObjNum} 0 R` : '';
  const needs64 = hasPacked || xrefStart >= 9_999_999_999 || maxObjNum >= 1_500_000 || !offsets || !gens;

  if (!needs64) {
    const totalEntries = maxObjNum + 1;
    await writer.writeAscii(`xref\n0 ${totalEntries}\n`);
    const CHUNK = 4000;
    const entryBuf = new Uint8Array(CHUNK * 20);
    const freeEntry = [48, 48, 48, 48, 48, 48, 48, 48, 48, 48, 32, 54, 53, 53, 51, 53, 32, 102, 32, 10];
    for (let start = 0; start < totalEntries; start += CHUNK) {
      const end = Math.min(totalEntries, start + CHUNK);
      let pos = 0;
      for (let n = start; n < end; n++) {
        const off = n > 0 ? offsets![n] : 0;
        if (n > 0 && off > 0) {
          let v = Math.floor(off);
          for (let d = 9; d >= 0; d--) {
            entryBuf[pos + d] = 48 + (v % 10);
            v = Math.floor(v / 10);
          }
          entryBuf[pos + 10] = 32;
          let g = gens![n] || 0;
          for (let d = 15; d >= 11; d--) {
            entryBuf[pos + d] = 48 + (g % 10);
            g = Math.floor(g / 10);
          }
          entryBuf[pos + 16] = 32;
          entryBuf[pos + 17] = 110;
          entryBuf[pos + 18] = 32;
          entryBuf[pos + 19] = 10;
        } else {
          for (let k = 0; k < 20; k++) entryBuf[pos + k] = freeEntry[k];
        }
        pos += 20;
      }
      const view = entryBuf.subarray(0, pos);
      if (!writer.tryWriteBytesSync(view)) await writer.writeBytes(view);
    }
    await writer.writeAscii(
      `trailer\n<< /Size ${totalEntries} /Root ${rootObjNum} 0 R${infoPart} >>\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`
    );
    return;
  }

  // PDF 1.5+ 64-Bit Cross-Reference Stream (/W [1 6 2] => valid up to 256 TB & 20M+ objects!)
  let highestId = maxObjNum;
  if (hasPacked) {
    for (const c of packedChunks!) {
      if (c.stmId > highestId) highestId = c.stmId;
    }
  }
  const xrefObjId = highestId + 1;
  const totalSize = xrefObjId + 1;

  const write6Byte = (buf: Uint8Array, base: number, typeByte: number, field1: number, field2: number) => {
    buf[base] = typeByte;
    // Bitwise split eliminates 5 Math.floor(v / 256) divisions per XRef entry
    const lo = field1 >>> 0;
    const hi = field1 >= 4294967296 ? Math.floor(field1 / 4294967296) : 0;
    buf[base + 1] = (hi >>> 8) & 0xff;
    buf[base + 2] = hi & 0xff;
    buf[base + 3] = (lo >>> 24) & 0xff;
    buf[base + 4] = (lo >>> 16) & 0xff;
    buf[base + 5] = (lo >>> 8) & 0xff;
    buf[base + 6] = lo & 0xff;
    buf[base + 7] = (field2 >>> 8) & 0xff;
    buf[base + 8] = field2 & 0xff;
  };

  // Large 2M–20M+ object PDFs: stream /W [1 6 2] directly in 144 KB chunks (ZERO contiguous RAM spike!)
  if (totalSize > 2_000_000) {
    if (hasPacked) {
      // Reuse unused Type-1 offset slots with exact negative sentinels -(stmId * 65536 + idx + 1)
      // (IEEE-754 double stays exact well past 100M objects -> O(1) lookup, 0 extra RAM!)
      for (const c of packedChunks!) {
        for (let idx = 0; idx < c.objNums.length; idx++) {
          const oid = c.objNums[idx];
          const encoded = -(c.stmId * 65536 + idx + 1);
          if (offsets) {
            if (oid < offsets.length) offsets[oid] = encoded;
          } else {
            sparseOffsets?.set(oid, encoded);
          }
        }
      }
    }

    const totalByteLen = totalSize * 9;
    await writer.writeAscii(
      `${xrefObjId} 0 obj\n<< /Type /XRef /Size ${totalSize} /W [1 6 2] /Root ${rootObjNum} 0 R${infoPart} /Length ${totalByteLen} >>\nstream\n`
    );

    const CHUNK = 32_768; // 294,912 bytes (~288 KB) per chunk — halves writer calls on 2M-20M+ objects
    const chunkBuf = new Uint8Array(CHUNK * 9);
    const packedCount = hasPacked ? packedChunks!.length : 0;

    for (let start = 0; start < totalSize; start += CHUNK) {
      const end = Math.min(totalSize, start + CHUNK);
      const count = end - start;
      let pos = 0;
      for (let n = start; n < end; n++) {
        if (n === 0) {
          chunkBuf[pos] = 0;
          chunkBuf[pos + 1] = 0; chunkBuf[pos + 2] = 0; chunkBuf[pos + 3] = 0;
          chunkBuf[pos + 4] = 0; chunkBuf[pos + 5] = 0; chunkBuf[pos + 6] = 0;
          chunkBuf[pos + 7] = 0xff;
          chunkBuf[pos + 8] = 0xff;
        } else if (n === xrefObjId) {
          write6Byte(chunkBuf, pos, 1, xrefStart, 0);
        } else if (n > maxObjNum) {
          const ci = n - maxObjNum - 1;
          if (ci >= 0 && ci < packedCount && packedChunks![ci].stmId === n) {
            write6Byte(chunkBuf, pos, 1, packedChunks![ci].stmOffset, 0);
          } else {
            chunkBuf[pos] = 0;
            chunkBuf[pos + 1] = 0; chunkBuf[pos + 2] = 0; chunkBuf[pos + 3] = 0;
            chunkBuf[pos + 4] = 0; chunkBuf[pos + 5] = 0; chunkBuf[pos + 6] = 0;
            chunkBuf[pos + 7] = 0; chunkBuf[pos + 8] = 0;
          }
        } else {
          const val = getOff(n);
          if (val > 0) {
            write6Byte(chunkBuf, pos, 1, val, getGen(n));
          } else if (val < 0) {
            const code = -val - 1;
            const idx = code & 0xffff;
            const stmId = Math.floor(code / 65536);
            write6Byte(chunkBuf, pos, 2, stmId, idx);
          } else {
            chunkBuf[pos] = 0;
            chunkBuf[pos + 1] = 0; chunkBuf[pos + 2] = 0; chunkBuf[pos + 3] = 0;
            chunkBuf[pos + 4] = 0; chunkBuf[pos + 5] = 0; chunkBuf[pos + 6] = 0;
            chunkBuf[pos + 7] = 0; chunkBuf[pos + 8] = 0;
          }
        }
        pos += 9;
      }
      const view = count === CHUNK ? chunkBuf : chunkBuf.subarray(0, pos);
      if (!writer.tryWriteBytesSync(view)) await writer.writeBytes(view);
    }

    await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`);
    return;
  }

  // Standard <=2M object PDFs: single-shot Flate-compressed /W [1 6 2] XRef stream (~18 MB max)
  const entryBytes = new Uint8Array(totalSize * 9);
  entryBytes[0] = 0;
  entryBytes[7] = 0xff;
  entryBytes[8] = 0xff;

  for (let n = 1; n <= maxObjNum; n++) {
    const off = getOff(n);
    if (off > 0) write6Byte(entryBytes, n * 9, 1, off, getGen(n));
  }
  if (hasPacked) {
    for (const c of packedChunks!) {
      write6Byte(entryBytes, c.stmId * 9, 1, c.stmOffset, 0);
      for (let idx = 0; idx < c.objNums.length; idx++) {
        write6Byte(entryBytes, c.objNums[idx] * 9, 2, c.stmId, idx);
      }
    }
  }
  write6Byte(entryBytes, xrefObjId * 9, 1, xrefStart, 0);

  let streamOut: Uint8Array = entryBytes;
  let flatePart = '';
  if (typeof CompressionStream !== 'undefined' && entryBytes.byteLength >= 1024) {
    try {
      const cs = new CompressionStream('deflate');
      const w = cs.writable.getWriter();
      const outP = new Response(cs.readable).arrayBuffer();
      await w.write(entryBytes as unknown as BufferSource);
      await w.close();
      const comp = new Uint8Array(await outP);
      if (comp.byteLength < entryBytes.byteLength * 0.92) {
        streamOut = comp;
        flatePart = ' /Filter /FlateDecode';
      }
    } catch {
      // fall back to uncompressed XRef stream
    }
  }

  await writer.writeAscii(
    `${xrefObjId} 0 obj\n<< /Type /XRef /Size ${totalSize} /W [1 6 2] /Root ${rootObjNum} 0 R${infoPart}${flatePart} /Length ${streamOut.byteLength} >>\nstream\n`
  );
  await writer.writeBytes(streamOut);
  await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`);
}

// ============================================================================
// Main Entry Points
// ============================================================================

export async function runUltraScaleDirectEngine(
  file: File,
  options: CompressPdfOptions = {}
): Promise<CompressPdfResult> {
  const releaseGuard = acquireRuntimeGuard(file.size);
  try {
    if (!options.directFileHandle && isIsolatedWorkerAvailable()) {
      const { onProgress: _p, directFileHandle: _h, ...cloneSafeOptions } = options;
      try {
        return await runIsolatedHeavyWorker<
          { id: string; file: File; options: Omit<CompressPdfOptions, 'onProgress' | 'directFileHandle'> },
          CompressPdfResult
        >(
          () =>
            new Worker(new URL('../../../workers/heavy/ultraScaleCoordinatorWorker.ts', import.meta.url), {
              type: 'module',
            }),
          (id) => ({ id, file, options: cloneSafeOptions }),
          { onProgress: options.onProgress, inactivityTimeoutMs: 180_000 }
        );
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
        // Seamless fallback if nested workers aren't supported
      }
    }
    return await runUltraScaleDirectInThread(file, options);
  } finally {
    releaseGuard();
  }
}

export async function runUltraScaleDirectInThread(
  file: File,
  options: CompressPdfOptions = {}
): Promise<CompressPdfResult> {
  const originalFullSize = file.size;
  let cancelled = false;
  let activePool: UltraScaleImageWorkerPool | null = null;
  let activeWriter: OpfsDiskStreamWriter | null = null;
  let activeImageSeqReader: SequentialDiskReader | null = null;
  const tempOpfsBlobs: Blob[] = [];

  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    activePool?.dispose();
    if (activeWriter) void activeWriter.abort().catch(() => {});
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const yieldIfNeeded = createYieldController(typeof window === 'undefined' ? 120 : 35);

  const isLosslessMode = options.mode === 'lossless';
  const grayscale = Boolean(options.grayscale);
  const enhanceTextContrast = Boolean(options.enhanceTextContrast);
  const sharpenBoost = Boolean(options.sharpenBoost);
  const stripMetadata = Boolean(options.stripMetadata);
  const stripAnnotations = Boolean(options.stripAnnotations);
  const cleanPaper = enhanceTextContrast;

  try {
    options.onProgress?.(2, 'Preparing PDF...');
    const { file: workingFile } = await ensureUnlockedPdfFileForProcessing(file, {
      onProgress: options.onProgress,
    });
    checkCancelled();

    const approxDev = resolveDeviceProfile(workingFile.size * 0.5);
    let doc = new PdfDiskDocument(workingFile);
    const hasPageRange = Boolean(options.pageRange && options.pageRange.trim().length > 0);
    await doc.init(
      (pct) => options.onProgress?.(Math.min(8, pct), 'Reading PDF...'),
      { skipPageTree: !hasPageRange }
    );
    checkCancelled();

    let totalOriginalPages = doc.pages.length || 0;
    if (totalOriginalPages === 0 && doc.rootObjNum > 0) {
      try {
        const root = await doc.readObject(doc.rootObjNum, { directSlice: true });
        if (root && root.kind === 'plain' && root.value && typeof root.value === 'object' && root.value.type === 'dict') {
          const pagesRef = root.value.map.get('Pages');
          if (pagesRef && typeof pagesRef === 'object' && pagesRef.type === 'ref') {
            const pagesObj = await doc.readObject(pagesRef.num, { directSlice: true });
            if (pagesObj && pagesObj.kind === 'plain' && pagesObj.value && typeof pagesObj.value === 'object' && pagesObj.value.type === 'dict') {
              totalOriginalPages = getPdfNumber(pagesObj.value.map.get('Count'));
            }
          }
        }
      } catch {
        // leave 0 if unavailable
      }
    }

    // Optional Page Range subset extraction
    let activeFile = workingFile;
    let processedPagesCount = totalOriginalPages;
    if (hasPageRange && doc.pages.length > 0) {
      const selected = parsePageRangeList(options.pageRange!, doc.pages.length).filter(
        (p) => p >= 1 && p <= doc.pages.length
      );
      if (selected.length > 0 && selected.length < doc.pages.length) {
        options.onProgress?.(8, 'Extracting selected pages...');
        const slicedBlob = await buildDiskSlicedPdfPart(doc, selected, (d, t) => {
          options.onProgress?.(8 + Math.round((d / Math.max(1, t)) * 4), 'Preparing selected pages...');
        });
        tempOpfsBlobs.push(slicedBlob);
        activeFile = new File([slicedBlob], workingFile.name, { type: 'application/pdf' });
        processedPagesCount = selected.length;
        doc = new PdfDiskDocument(activeFile);
        await doc.init(undefined, { skipPageTree: true });
        checkCancelled();
      }
    }

    // Resolve Intent & Device Profile
    const intent = resolveUltraIntent(activeFile.size, options, approxDev.isMobileOrTablet);
    const expectedOutBytes = isLosslessMode
      ? Math.max(64 * 1024, Math.round(activeFile.size * 0.92))
      : Math.max(64 * 1024, Math.round(intent.goalBytes ?? activeFile.size * 0.45));
    const dev = resolveDeviceProfile(expectedOutBytes);

    // Phase 1: Flat Typed-Array XRef Indexing + Disk-Offset Sort (0 JS object allocations!)
    options.onProgress?.(10, 'Scanning PDF...');
    const maxObjNum = doc.maxObjNum;
    const isCompactObjSpace = maxObjNum <= dev.compactObjLimit;
    let type1Cap = Math.min(Math.max(1024, Math.min(maxObjNum, 250_000)), 500_000);
    let type1Objs = new Uint32Array(type1Cap);
    let type1Offs = new Float64Array(type1Cap);
    let type1Count = 0;
    let type2Cap = 1024;
    let type2Objs = new Uint32Array(type2Cap);
    let type2StmIds = new Uint32Array(type2Cap);
    let type2Idxs = new Uint16Array(type2Cap);
    let type2Count = 0;
    const objGensCompact = isCompactObjSpace ? new Uint16Array(maxObjNum + 1) : null;
    const objGensSparse = isCompactObjSpace ? null : new Map<number, number>();

    for (let objNum = 1; objNum <= maxObjNum; objNum++) {
      const t = doc.xref.getType(objNum);
      if (t === 1) {
        if (type1Count >= type1Cap) {
          const nextCap = Math.min(maxObjNum + 1, type1Cap * 2);
          const nextObjs = new Uint32Array(nextCap);
          const nextOffs = new Float64Array(nextCap);
          nextObjs.set(type1Objs);
          nextOffs.set(type1Offs);
          type1Objs = nextObjs;
          type1Offs = nextOffs;
          type1Cap = nextCap;
        }
        type1Objs[type1Count] = objNum;
        type1Offs[type1Count] = doc.xref.getField1(objNum);
        const gen = doc.xref.getField2(objNum);
        if (objGensCompact) objGensCompact[objNum] = gen;
        else if (gen) objGensSparse!.set(objNum, gen);
        type1Count++;
      } else if (t === 2) {
        if (type2Count >= type2Cap) {
          const nextCap = Math.min(maxObjNum + 1, type2Cap * 2);
          const nextT2 = new Uint32Array(nextCap);
          const nextStm = new Uint32Array(nextCap);
          const nextIdx = new Uint16Array(nextCap);
          nextT2.set(type2Objs);
          nextStm.set(type2StmIds);
          nextIdx.set(type2Idxs);
          type2Objs = nextT2;
          type2StmIds = nextStm;
          type2Idxs = nextIdx;
          type2Cap = nextCap;
        }
        type2Objs[type2Count] = objNum;
        type2StmIds[type2Count] = doc.xref.getField1(objNum);
        type2Idxs[type2Count] = doc.xref.getField2(objNum);
        type2Count++;
      }
      if ((objNum & 0x3ffff) === 0) {
        checkCancelled();
        await yieldIfNeeded();
      }
    }

    sortTypedByDiskOffset(type1Objs, type1Offs, type1Count);
    if (type2Count > 1) sortTypedType2ByStm(type2Objs, type2StmIds, type2Idxs, type2Count);
    type2StmIds = new Uint32Array(0);
    type2Idxs = new Uint16Array(0);
    checkCancelled();

    // Phase 2: Single-Pass Sequential Binary Scan (Zero-Promise hot path!)
    const scanStartMs = performance.now();
    const minCandidateBytes =
      intent.tier === 'smallest' || intent.tier === 'extreme' ? 1200 : 2048;
    const minImgDim = intent.tier === 'smallest' || intent.tier === 'extreme' ? 40 : 48;

    const candidates: UltraImageCandidate[] = [];
    const candidateByObjNum = new Map<number, UltraImageCandidate>();
    const objFlags = isCompactObjSpace ? new Uint8Array(maxObjNum + 1) : null;
    const skipSystemSet = new Set<number>();
    const deflateSet = new Set<number>();
    const deflateTargets: Array<{ objNum: number; start: number; len: number }> = [];
    const grayContentSet = new Set<number>();
    const grayContentTargets: Array<{ objNum: number; start: number; len: number; isFlate: boolean; deflateIfUnchanged?: boolean }> = [];
    const seenOffsets = new Set<number>();
    const colorCache = new Map<number, ResolvedColorInfo | null>();
    const paletteCache = new Map<number, Uint8Array | null>();

    const markSkipSys = (n: number) => {
      if (objFlags) objFlags[n] |= FLAG_SKIP_SYS;
      else skipSystemSet.add(n);
    };
    const isSkipSys = (n: number): boolean =>
      objFlags ? (objFlags[n] & FLAG_SKIP_SYS) !== 0 : skipSystemSet.has(n);
    const markDeflate = (n: number) => {
      if (objFlags) objFlags[n] |= FLAG_DEFLATE;
      else deflateSet.add(n);
    };
    const isDeflate = (n: number): boolean =>
      objFlags ? (objFlags[n] & FLAG_DEFLATE) !== 0 : deflateSet.has(n);
    const markGrayContent = (n: number) => {
      if (objFlags) objFlags[n] |= FLAG_GRAY_CONTENT;
      else grayContentSet.add(n);
    };
    const isGrayContent = (n: number): boolean =>
      objFlags ? (objFlags[n] & FLAG_GRAY_CONTENT) !== 0 : grayContentSet.has(n);
    const markCandidate = (n: number) => {
      if (objFlags) objFlags[n] |= FLAG_CANDIDATE;
    };
    const isCandidate = (n: number): boolean =>
      objFlags ? (objFlags[n] & FLAG_CANDIDATE) !== 0 : candidateByObjNum.has(n);

    let totalCandidateImageBytes = 0;
    let totalUncompressedNonImageBytes = 0;
    let jpxCandCount = 0;

    const minScanSpan = grayscale ? 48 : Math.min(2048, minCandidateBytes);
    const avgGap = activeFile.size / Math.max(1, type1Count);
    const useSparseProbe = avgGap >= 2 * 1024 * 1024;
    const scanReader = useSparseProbe
      ? null
      : new SequentialDiskReader(activeFile, dev.scanBufBytes, true);

    const handleAstFallback = async (objNum: number, genNum: number) => {
      const parsed = await doc.readObject(objNum, scanReader ? { seqReader: scanReader } : { directSlice: true });
      if (!parsed || parsed.kind !== 'stream') return;
      const tName = getPdfName(parsed.dictVal.map.get('Type'));
      if (tName === 'XRef' || tName === 'ObjStm') {
        markSkipSys(objNum);
        return;
      }
      if (tName === 'Metadata' && stripMetadata) {
        markSkipSys(objNum);
        return;
      }
      const subName = getPdfName(parsed.dictVal.map.get('Subtype'));
      const filters = getDictFilterNames(parsed.dictVal.map);

      if (subName !== 'Image') {
        const isFl = filters.length === 1 && filters[0] === 'FlateDecode';
        const isRawNonImg = filters.length === 0;
        const canDeflate =
          isRawNonImg &&
          tName !== 'Metadata' &&
          parsed.streamLen >= 2048 &&
          parsed.streamLen <= 8 * 1024 * 1024;
        if (
          grayscale &&
          parsed.streamLen >= 48 &&
          parsed.streamLen <= 4 * 1024 * 1024 &&
          (isRawNonImg || isFl) &&
          tName !== 'Metadata' &&
          subName !== 'XML' &&
          subName !== 'Type1C' &&
          tName !== 'FontFile' &&
          !parsed.dictVal.map.has('Length1') &&
          !parsed.dictVal.map.has('CMapName') &&
          !parsed.dictVal.map.has('N')
        ) {
          markGrayContent(objNum);
          grayContentTargets.push({
            objNum,
            start: parsed.streamFileStart,
            len: parsed.streamLen,
            isFlate: isFl,
            deflateIfUnchanged: canDeflate,
          });
          if (canDeflate) totalUncompressedNonImageBytes += parsed.streamLen;
        } else if (canDeflate) {
          markDeflate(objNum);
          deflateTargets.push({ objNum, start: parsed.streamFileStart, len: parsed.streamLen });
          totalUncompressedNonImageBytes += parsed.streamLen;
        }
        return;
      }

      if (parsed.streamLen < minCandidateBytes || parsed.dictVal.map.get('ImageMask') === true) return;
      const bpc = getPdfNumber(parsed.dictVal.map.get('BitsPerComponent')) || 8;
      if (bpc !== 8 && bpc !== 4 && bpc !== 2 && bpc !== 1) return;
      const srcWidth = getPdfNumber(parsed.dictVal.map.get('Width'));
      const srcHeight = getPdfNumber(parsed.dictVal.map.get('Height'));
      if (srcWidth < minImgDim || srcHeight < minImgDim) return;

      let streamKind: UltraImageStreamKind | null = null;
      if (filters.length === 0) streamKind = 'raw';
      else if (filters.length === 1 && filters[0] === 'DCTDecode') streamKind = 'dct';
      else if (filters.length === 1 && filters[0] === 'FlateDecode') streamKind = 'flate';
      else if (filters.length === 1 && filters[0] === 'JPXDecode') {
        const smi = getPdfNumber(parsed.dictVal.map.get('SMaskInData'));
        if (smi === 1 || smi === 2) return;
        streamKind = 'jpx';
      } else if (filters.length === 2 && filters[1] === 'DCTDecode') {
        if (filters[0] === 'FlateDecode') streamKind = 'flate-dct';
        else if (filters[0] === 'ASCII85Decode') streamKind = 'a85-dct';
        else if (filters[0] === 'ASCIIHexDecode') streamKind = 'ahex-dct';
      }
      if (!streamKind) return;

      const isSelfCoded = streamKind !== 'flate' && streamKind !== 'raw';
      let colorInfo = await resolveImageColorInfo(
        doc,
        parsed.dictVal.map.get('ColorSpace'),
        parsed.dictBytes,
        colorCache,
        paletteCache,
        scanReader ?? undefined
      );
      if (!colorInfo && isSelfCoded && !parsed.dictVal.map.has('Decode')) {
        colorInfo = { colorType: 'rgb' };
      }
      if (!colorInfo) return;
      if (bpc !== 8 && !isSelfCoded && colorInfo.colorType !== 'indexed' && colorInfo.colorType !== 'gray') return;

      let invertDecode = false;
      if (colorInfo.colorType === 'cmyk' && parsed.dictVal.map.has('Decode')) {
        const decVal = parsed.dictVal.map.get('Decode');
        const nums =
          decVal && typeof decVal === 'object' && decVal.type === 'array'
            ? decVal.items.filter((v): v is number => typeof v === 'number')
            : [];
        if (nums.length === 8 && nums.every((v, idx) => Math.abs(v - (idx % 2 === 0 ? 1 : 0)) <= 0.001)) {
          invertDecode = true;
        } else {
          return;
        }
      }
      if (seenOffsets.has(parsed.streamFileStart)) return;
      seenOffsets.add(parsed.streamFileStart);

      const dp = parsed.dictVal.map.get('DecodeParms') || parsed.dictVal.map.get('DP');
      let predictor: number | undefined;
      let predictorColors: number | undefined;
      let predictorColumns: number | undefined;
      if (streamKind === 'flate' && dp && typeof dp === 'object') {
        const d =
          dp.type === 'dict'
            ? dp
            : dp.type === 'array' && dp.items[0] && typeof dp.items[0] === 'object' && dp.items[0].type === 'dict'
              ? dp.items[0]
              : null;
        if (d) {
          predictor = getPdfNumber(d.map.get('Predictor')) || undefined;
          predictorColors = getPdfNumber(d.map.get('Colors')) || undefined;
          predictorColumns = getPdfNumber(d.map.get('Columns')) || undefined;
        }
      }

      const cand: UltraImageCandidate = {
        objNum,
        genNum,
        streamStart: parsed.streamFileStart,
        streamLen: parsed.streamLen,
        streamKind,
        srcWidth,
        srcHeight,
        colorType: colorInfo.colorType,
        bitsPerComponent: bpc,
        invertDecode,
        palette: colorInfo.palette,
        paletteBase: colorInfo.paletteBase,
        predictor,
        predictorColors,
        predictorColumns,
        smaskRaw: readRawDictValueString(parsed.dictBytes, '/SMask'),
        maskRaw: readRawDictValueString(parsed.dictBytes, '/Mask'),
        interpRaw: readRawDictValueString(parsed.dictBytes, '/Interpolate'),
      };
      if (streamKind === 'jpx') jpxCandCount++;
      candidates.push(cand);
      candidateByObjNum.set(objNum, cand);
      markCandidate(objNum);
      totalCandidateImageBytes += parsed.streamLen;
    };

    let lastScanUiMs = scanStartMs;
    try {
      for (let i = 0; i < type1Count; i++) {
        checkCancelled();
        if ((i & 0x3fff) === 0 && i > 0) {
          const now = performance.now();
          if (now - lastScanUiMs >= 250) {
            lastScanUiMs = now;
            const pct = 10 + Math.round((i / Math.max(1, type1Count)) * 8);
            options.onProgress?.(Math.min(18, pct), 'Scanning PDF...');
            await yieldIfNeeded();
          }
        }
        const objNum = type1Objs[i];
        const curOff = type1Offs[i];
        const nextOff = i + 1 < type1Count ? type1Offs[i + 1] : activeFile.size;
        if (nextOff - curOff < minScanSpan) continue;
        const genNum = objGensCompact ? objGensCompact[objNum] : (objGensSparse?.get(objNum) ?? 0);

        if (scanReader) {
          let fast = doc.readObjectFastSyncIfHot(objNum, scanReader);
          if (!fast) {
            await scanReader.readRange(curOff, Math.min(8192, Math.max(256, activeFile.size - curOff)));
            fast = doc.readObjectFastSyncIfHot(objNum, scanReader);
          }
          if (fast) {
            if (fast.typeTag === 'XRef' || fast.typeTag === 'ObjStm') {
              markSkipSys(objNum);
              continue;
            }
            if (fast.kind === 'plain') continue;
            if (
              stripMetadata &&
              indexOfBytes(fast.dictBytes, METADATA_KEY) >= 0 &&
              RE_TYPE_METADATA.test(LATIN1_DEC.decode(fast.dictBytes))
            ) {
              markSkipSys(objNum);
              continue;
            }
            const res = scanImageDictBytesFast(fast.dictBytes, fast.streamLen, minCandidateBytes, minImgDim, colorCache);
            if (res.action === 'candidate' && res.streamKind && res.srcWidth && res.srcHeight && res.colorType) {
              if (!seenOffsets.has(fast.streamFileStart)) {
                seenOffsets.add(fast.streamFileStart);
                const cand: UltraImageCandidate = {
                  objNum,
                  genNum,
                  streamStart: fast.streamFileStart,
                  streamLen: fast.streamLen,
                  streamKind: res.streamKind,
                  srcWidth: res.srcWidth,
                  srcHeight: res.srcHeight,
                  colorType: res.colorType,
                  bitsPerComponent: res.bitsPerComponent ?? 8,
                  palette: res.palette,
                  paletteBase: res.paletteBase,
                  predictor: res.predictor,
                  predictorColors: res.predictorColors,
                  predictorColumns: res.predictorColumns,
                  smaskRaw: res.smaskRaw,
                  maskRaw: res.maskRaw,
                  interpRaw: res.interpRaw,
                };
                if (res.streamKind === 'jpx') jpxCandCount++;
                candidates.push(cand);
                candidateByObjNum.set(objNum, cand);
                markCandidate(objNum);
                totalCandidateImageBytes += fast.streamLen;
              }
              continue;
            }
            if (res.action === 'ast') {
              await handleAstFallback(objNum, genNum);
              continue;
            }
            // Non-image stream: optionally mark for grayscale vector rewrite or deflate (never duplicate work!)
            if (fast.streamLen >= 48 && fast.streamLen <= 8 * 1024 * 1024) {
              const hasFilter = indexOfBytes(fast.dictBytes, FILTER_KEY) >= 0;
              const canDeflate = !hasFilter && fast.streamLen >= 2048;
              const isFl = hasFilter && indexOfBytes(fast.dictBytes, FLATE_DECODE) >= 0;
              if (
                grayscale &&
                fast.streamLen <= 4 * 1024 * 1024 &&
                (!hasFilter || isFl) &&
                !isNonContentGraySkipStream(fast.dictBytes)
              ) {
                markGrayContent(objNum);
                grayContentTargets.push({
                  objNum,
                  start: fast.streamFileStart,
                  len: fast.streamLen,
                  isFlate: isFl,
                  deflateIfUnchanged: canDeflate,
                });
                if (canDeflate) totalUncompressedNonImageBytes += fast.streamLen;
              } else if (canDeflate) {
                markDeflate(objNum);
                deflateTargets.push({ objNum, start: fast.streamFileStart, len: fast.streamLen });
                totalUncompressedNonImageBytes += fast.streamLen;
              }
            }
            continue;
          }
        }
        await handleAstFallback(objNum, genNum);
      }
    } finally {
      scanReader?.release();
    }
    const scanElapsedMs = Math.max(0, performance.now() - scanStartMs);
    checkCancelled();

    // Sort candidates by stream offset (matches sequential emit order for 100% cache hit!)
    candidates.sort((a, b) => a.streamStart - b.streamStart);

    const nonImageRawBytes = Math.max(0, activeFile.size - totalCandidateImageBytes);
    const effectiveNonImageBytes = Math.max(0, nonImageRawBytes - Math.round(totalUncompressedNonImageBytes * 0.55));
    // Always use crisp mipmap ('medium') downscaling on 4 GB+ phones, tablets, laptops & desktops
    // so Balanced/Smallest text & Hindi matras match Smallpdf/iLovePDF clarity!
    const fastScale =
      !enhanceTextContrast &&
      !grayscale &&
      intent.tier !== 'max-quality' &&
      dev.isLowMemMobile;

    // Phase 3: Stratified Calibration (~1-2 seconds)
    let useMozJpeg = intent.preferMozJpeg;
    const profiles = buildCalibrationProfiles(intent);
    let chosenProfile = profiles[Math.min(1, profiles.length - 1)];
    let skipTightJpegCutoff = 0;
    let skipTightGrayJpegCutoff = 0;
    let calElapsedMs = 0;
    const imageSeqReader =
      !isLosslessMode && candidates.length > 0
        ? new SequentialDiskReader(activeFile, dev.imageSeqBufBytes, true, true)
        : null;
    activeImageSeqReader = imageSeqReader;

    if (!isLosslessMode && candidates.length > 0) {
      const calStartMs = performance.now();
      // Overlap initial sequential SSD read-ahead with Phase 3 calibration (zero cold-start stall in Phase 4!)
      if (imageSeqReader) {
        const firstStart = candidates[0].streamStart;
        const firstLen = Math.min(candidates[0].streamLen, activeFile.size - firstStart);
        if (firstLen > 0) void imageSeqReader.readRange(firstStart, firstLen).catch(() => {});
      }
      activePool = new UltraScaleImageWorkerPool(dev.workerCount, dev.slotsPerWorker);
      await activePool.initSourceFile(activeFile);
      checkCancelled();

      options.onProgress?.(18, 'Optimizing compression settings...');

      const sampleIdxSet = new Set<number>();
      const stratN = Math.min(candidates.length, dev.isMobileOrTablet ? 8 : 10);
      for (let s = 0; s < stratN; s++) {
        sampleIdxSet.add(Math.min(candidates.length - 1, Math.floor(((s + 0.5) / stratN) * candidates.length)));
      }
      // Sequential disk-offset order maximizes OS read-ahead hits during calibration
      // (MozJPEG WASM initializes lazily in parallel with disk reads — zero global barrier stall!)
      const sortedSampleIdxs = Array.from(sampleIdxSet).sort(
        (a, b) => candidates[a].streamStart - candidates[b].streamStart
      );

      const calibrateSamples = async (mozMode: boolean) => {
        let origSum = 0;
        const profSums = new Float64Array(profiles.length);
        const visual = grayscale || enhanceTextContrast;
        await Promise.all(
          sortedSampleIdxs.map(async (idx) => {
            const c = candidates[idx];
            origSum += c.streamLen;
            const reply = (await activePool!.run({
              kind: 'calibrate',
              fileStart: c.streamStart,
              fileLen: c.streamLen,
              streamKind: c.streamKind,
              srcWidth: c.srcWidth,
              srcHeight: c.srcHeight,
              colorType: c.colorType,
              bitsPerComponent: c.bitsPerComponent,
              invertDecode: c.invertDecode,
              palette: c.palette,
              paletteBase: c.paletteBase,
              predictor: c.predictor,
              predictorColors: c.predictorColors,
              predictorColumns: c.predictorColumns,
              useMozJpeg: mozMode,
              grayscale,
              enhanceTextContrast,
              cleanPaper,
              sharpenBoost,
              fastScale,
              crispChroma: intent.tier === 'max-quality',
              profiles,
            })) as UltraImageCalibrateReply;
            if (reply.ok && reply.sizes.length === profiles.length) {
              for (let p = 0; p < profiles.length; p++) {
                const sz = reply.sizes[p] > 0 ? reply.sizes[p] : c.streamLen;
                profSums[p] += !visual && sz >= c.streamLen * 0.96 ? c.streamLen : sz;
              }
            } else {
              for (let p = 0; p < profiles.length; p++) profSums[p] += c.streamLen;
            }
          })
        );
        return { origSum, profSums };
      };

      const ceiling = intent.hardCeilingBytes ?? activeFile.size * 0.492;
      const goal = intent.goalBytes ?? activeFile.size * 0.46;
      const pickBest = (origSum: number, profSums: Float64Array) => {
        let minProj = Infinity;
        let minIdx = profiles.length - 1;
        for (let p = 0; p < profiles.length; p++) {
          const ratio = origSum > 0 ? Math.min(1, (profSums[p] / origSum) * 1.06) : 1;
          const proj = effectiveNonImageBytes + totalCandidateImageBytes * ratio;
          if (proj < minProj) {
            minProj = proj;
            minIdx = p;
          }
          if (proj <= ceiling) {
            return { chosen: profiles[p], chosenIdx: p, chosenProj: proj, fitsCeiling: true, minProj: Math.min(minProj, proj) };
          }
        }
        return { chosen: profiles[minIdx], chosenIdx: minIdx, chosenProj: minProj, fitsCeiling: false, minProj };
      };

      let calRes = await calibrateSamples(useMozJpeg);
      checkCancelled();
      let picked = pickBest(calRes.origSum, calRes.profSums);

      // Balanced stays on ultra-fast Native unless it misses <50% or drops below q=0.44; Smallest/Extreme upgrade below q=0.38 for Smallpdf/iLovePDF clarity!
      if (
        !useMozJpeg &&
        ((intent.tier === 'balanced' && (!picked.fitsCeiling || picked.chosen.quality < 0.44)) ||
          ((intent.tier === 'smallest' || intent.tier === 'extreme' || intent.tier === 'target-size') &&
            (!picked.fitsCeiling || picked.chosen.quality < 0.38)))
      ) {
        // MozJPEG compiles lazily per worker concurrently with disk reads/decodes (zero barrier!)
        const mozCal = await calibrateSamples(true);
        checkCancelled();
        const mozPicked = pickBest(mozCal.origSum, mozCal.profSums);
        if (
          (mozPicked.fitsCeiling && !picked.fitsCeiling) ||
          (mozPicked.fitsCeiling && picked.fitsCeiling && mozPicked.chosenIdx < picked.chosenIdx) ||
          (!mozPicked.fitsCeiling && !picked.fitsCeiling && mozPicked.minProj < picked.minProj * 0.99)
        ) {
          useMozJpeg = true;
          calRes = mozCal;
          picked = mozPicked;
        }
      }

      chosenProfile = picked.chosen;
      if (!grayscale && !enhanceTextContrast && candidates.length >= 12) {
        if (picked.chosenProj <= goal * 0.9) {
          skipTightJpegCutoff = intent.tier === 'balanced' ? 0.68 : intent.tier === 'max-quality' ? 0.95 : 0.28;
        } else if ((intent.tier === 'balanced' || intent.tier === 'max-quality') && chosenProfile.quality >= 0.72) {
          skipTightJpegCutoff = chosenProfile.quality >= 0.8 ? 0.62 : 0.48;
        }
      } else if (grayscale && !enhanceTextContrast && candidates.length >= 12 && picked.chosenProj <= goal * 0.94) {
        skipTightGrayJpegCutoff = intent.tier === 'balanced' ? 1.1 : intent.tier === 'max-quality' ? 1.7 : 0.5;
      }
      calElapsedMs = Math.max(0, performance.now() - calStartMs);
    }

    if (!activePool && (deflateTargets.length >= 4 || (grayscale && grayContentTargets.length > 0)) && typeof Worker !== 'undefined') {
      activePool = new UltraScaleImageWorkerPool(dev.workerCount, dev.slotsPerWorker);
      await activePool.initSourceFile(activeFile);
      checkCancelled();
    }

    // Phase 4: Single-Pass Sequential Pipelined Rewrite -> Chunked OPFS / Direct-to-Disk
    const writer = new OpfsDiskStreamWriter({
      expectedBytes: expectedOutBytes,
      useSyncWorker: !options.directFileHandle && typeof window !== 'undefined',
      directFileHandle: options.directFileHandle,
      stageBytes: dev.writerStageBytes,
      segmentMaxBytes: dev.writerSegmentBytes,
      minHeadroomBytes: dev.writerHeadroomBytes,
      fastSyncWrite: true,
      skipSegmentVerify: true,
    });
    activeWriter = writer;

    const seqReader = new SequentialDiskReader(activeFile, dev.seqBufBytes, true);
    const sharedHotReader = {
      readRangeSyncIfHot: (s: number, l: number) =>
        imageSeqReader?.peekSyncIfHot(s, l) ?? seqReader.readRangeSyncIfHot(s, l),
    };

    const newOffsets = new Float64Array(isCompactObjSpace ? maxObjNum + 1 : 0);
    const sparseOffsets = isCompactObjSpace ? null : new Map<number, number>();
    const setNewOffset = (id: number, off: number) => {
      if (sparseOffsets) sparseOffsets.set(id, off);
      else newOffsets[id] = off;
    };

    const inFlightMap = new Map<number, Promise<UltraImageTranscodeReply>>();
    const pendingDeflates = new Map<number, Promise<UltraImageDeflateReply>>();
    const pendingDeflateBytesMap = new Map<number, number>();
    const pendingGray = new Map<number, Promise<UltraImageGrayscaleContentReply>>();
    const pendingGrayBytesMap = new Map<number, number>();
    let pendingDeflateBytes = 0;
    let pendingGrayBytes = 0;
    let nextDeflateIdx = 0;
    let nextGrayIdx = 0;

    // Fast LRU dedup cache
    const DEDUP_MAX_SRC_BYTES = 2 * 1024 * 1024;
    const DEDUP_MAX_ITEM_BYTES = 1024 * 1024;
    const dedupCache = new Map<string, { jpgBytes: Uint8Array; outWidth: number; outHeight: number; outColorSpace: 'DeviceRGB' | 'DeviceGray' }>();
    const dedupInFlight = new Map<string, Promise<UltraImageTranscodeReply>>();
    const seenDedupHashes = new Set<string>();
    let dedupCacheBytes = 0;
    let dedupHitCount = 0;
    let dedupMissStreak = 0;

    const storeDedupCache = (fp: string, entry: { jpgBytes: Uint8Array; outWidth: number; outHeight: number; outColorSpace: 'DeviceRGB' | 'DeviceGray' }) => {
      dedupCache.set(fp, entry);
      dedupCacheBytes += entry.jpgBytes.byteLength;
      while (dedupCacheBytes > dev.dedupMaxBytes && dedupCache.size > 0) {
        const oldestKey = dedupCache.keys().next().value;
        if (!oldestKey) break;
        const oldest = dedupCache.get(oldestKey);
        dedupCache.delete(oldestKey);
        if (oldest) dedupCacheBytes = Math.max(0, dedupCacheBytes - oldest.jpgBytes.byteLength);
      }
    };

    // Separate self-learning 20-bin skip histograms (zero cross-contamination!)
    const BINS = 20;
    const BPP_STEP = 0.2;
    const colorBinSkip = new Uint32Array(BINS);
    const colorBinOpt = new Uint32Array(BINS);
    const grayBinSkip = new Uint32Array(BINS);
    const grayBinOpt = new Uint32Array(BINS);
    const flateColorBinSkip = new Uint32Array(BINS);
    const flateColorBinOpt = new Uint32Array(BINS);
    const flateMonoBinSkip = new Uint32Array(BINS);
    const flateMonoBinOpt = new Uint32Array(BINS);
    const rawBinSkip = new Uint32Array(BINS); // keyed by log2(pixelArea)
    const rawBinOpt = new Uint32Array(BINS);
    const wrapDctBinSkip = new Uint32Array(BINS); // flate-dct / a85-dct / ahex-dct
    const wrapDctBinOpt = new Uint32Array(BINS);
    const jpxBinSkip = new Uint32Array(BINS);
    const jpxBinOpt = new Uint32Array(BINS);
    let histLearnedAtQ = chosenProfile.quality;
    let histLearnedAtDim = chosenProfile.maxDimPx;
    let histProbeCounter = 0;

    const resetHistograms = (qNow: number, dimNow: number) => {
      colorBinSkip.fill(0); colorBinOpt.fill(0);
      grayBinSkip.fill(0); grayBinOpt.fill(0);
      flateColorBinSkip.fill(0); flateColorBinOpt.fill(0);
      flateMonoBinSkip.fill(0); flateMonoBinOpt.fill(0);
      rawBinSkip.fill(0); rawBinOpt.fill(0);
      wrapDctBinSkip.fill(0); wrapDctBinOpt.fill(0);
      jpxBinSkip.fill(0); jpxBinOpt.fill(0);
      histLearnedAtQ = qNow;
      histLearnedAtDim = dimNow;
    };

    const pickHist = (cand: UltraImageCandidate, isNativeGray: boolean) => {
      if (cand.streamKind === 'dct') {
        return isNativeGray
          ? { sk: grayBinSkip, op: grayBinOpt, isExpensive: false, isArea: false }
          : { sk: colorBinSkip, op: colorBinOpt, isExpensive: false, isArea: false };
      }
      if (cand.streamKind === 'flate-dct' || cand.streamKind === 'a85-dct' || cand.streamKind === 'ahex-dct') {
        return { sk: wrapDctBinSkip, op: wrapDctBinOpt, isExpensive: true, isArea: false };
      }
      if (cand.streamKind === 'jpx') {
        return { sk: jpxBinSkip, op: jpxBinOpt, isExpensive: true, isArea: false };
      }
      if (cand.streamKind === 'raw') {
        return { sk: rawBinSkip, op: rawBinOpt, isExpensive: false, isArea: true };
      }
      if (cand.streamKind === 'flate') {
        return isNativeGray || cand.bitsPerComponent === 1
          ? { sk: flateMonoBinSkip, op: flateMonoBinOpt, isExpensive: false, isArea: false }
          : { sk: flateColorBinSkip, op: flateColorBinOpt, isExpensive: false, isArea: false };
      }
      return null;
    };

    const getHistBin = (cand: UltraImageCandidate, isArea: boolean): number => {
      const px = Math.max(1, cand.srcWidth * cand.srcHeight);
      if (isArea) return Math.max(0, Math.min(BINS - 1, Math.floor(Math.log2(px)) - 4));
      const bpp = (cand.streamLen * 8) / px;
      return Number.isFinite(bpp) && bpp > 0 ? Math.min(BINS - 1, Math.floor(bpp / BPP_STEP)) : -1;
    };

    try {
      await writer.writeBytes(
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
      );

      const totalEmitCount = type1Count + type2Count;
      let activeMaxInFlight = dev.maxInFlight;
      let activeMaxInFlightRawBytes = dev.maxInFlightRawBytes;
      let inFlightRawBytes = 0;
      let nextDispatchCandIdx = 0;
      const fastSkippedSet = new Set<number>();
      const markFastSkipped = (n: number) => {
        if (objFlags) objFlags[n] |= FLAG_FAST_SKIPPED;
        else fastSkippedSet.add(n);
      };
      const isFastSkipped = (n: number): boolean =>
        objFlags ? (objFlags[n] & FLAG_FAST_SKIPPED) !== 0 : fastSkippedSet.has(n);
      const clearFastSkipped = (n: number) => {
        if (objFlags) objFlags[n] &= ~FLAG_FAST_SKIPPED;
        else fastSkippedSet.delete(n);
      };

      let qualityNudge = 0;
      let scaleNudge = 1;
      let dynamicKeepThreshold = 0.96;
      let overCeilingPressure = false;
      let expectedOrigDone = 0;
      let actualCompDone = 0;
      let skippedFastBytes = 0;

      let optimizedImagesCount = 0;
      let skippedKeepOrigCount = 0;
      let skippedFlateCount = 0;
      let skippedWrapDctCount = 0;
      let skippedJpxCount = 0;
      let skippedRawCount = 0;
      let fastSkippedCount = 0;
      let dqtSkipCount = 0;
      let lowQPassCount = 0;
      let decodeFailCount = 0;

      const computeEffectiveParams = () => {
        const isMonoMode = grayscale || enhanceTextContrast;
        let qFloor = intent.minQuality;
        let dimFloor = intent.minMaxDimPx;
        if (isMonoMode && !overCeilingPressure) {
          if (intent.tier === 'balanced' || intent.tier === 'bw-hq') {
            qFloor = Math.max(qFloor, 0.36);
            dimFloor = Math.max(dimFloor, 1120);
          } else if (intent.tier === 'smallest') {
            qFloor = Math.max(qFloor, 0.22);
            dimFloor = Math.max(dimFloor, 780);
          }
        }
        // Prevent Balanced from ballooning to wasteful q=0.88 / 2233px
        const qCeil =
          intent.tier === 'balanced' && !isMonoMode
            ? Math.min(intent.maxQuality, Math.max(chosenProfile.quality, 0.84))
            : intent.maxQuality;
        const dimCeil =
          intent.tier === 'balanced' && !isMonoMode
            ? Math.max(chosenProfile.maxDimPx, dev.isMobileOrTablet ? 1654 : 1920)
            : Number.MAX_SAFE_INTEGER;
        const qEff = Math.max(qFloor, Math.min(qCeil, chosenProfile.quality + qualityNudge));
        const sfEff = chosenProfile.scaleFactor
          ? Math.max(intent.minScaleFactor, Math.min(1, chosenProfile.scaleFactor * scaleNudge))
          : undefined;
        const dimEff = Math.max(dimFloor, Math.min(dimCeil, Math.round(chosenProfile.maxDimPx * scaleNudge)));
        return { qEff, sfEff, dimEff };
      };

      const recordOutcome = (cand: UltraImageCandidate, wasSkipped: boolean) => {
        if (enhanceTextContrast) return;
        const isNativeGray = cand.colorType === 'gray' || (cand.colorType === 'indexed' && cand.paletteBase === 'gray');
        if (grayscale && !isNativeGray) return;
        const pair = pickHist(cand, isNativeGray);
        if (!pair) return;
        const { qEff, dimEff } = computeEffectiveParams();
        if (qEff < histLearnedAtQ - 0.04 || dimEff < histLearnedAtDim * 0.92) resetHistograms(qEff, dimEff);
        if (cand.srcWidth > dimEff * 1.06 || cand.srcHeight > dimEff * 1.06) return;
        const bin = getHistBin(cand, pair.isArea);
        if (bin < 0) return;
        if (wasSkipped) pair.sk[bin]++;
        else pair.op[bin]++;
      };

      const evaluateFastPass = (cand: UltraImageCandidate): 'none' | 'lowq' | 'tight' => {
        const isNativeGray = cand.colorType === 'gray' || (cand.colorType === 'indexed' && cand.paletteBase === 'gray');
        const pixels = Math.max(1, cand.srcWidth * cand.srcHeight);
        const bpp = (cand.streamLen * 8) / pixels;
        const { qEff, dimEff } = computeEffectiveParams();
        const withinRes = cand.srcWidth <= dimEff * 1.15 && cand.srcHeight <= dimEff * 1.15;

        // 1-bit crisp scan protection
        if (cand.bitsPerComponent === 1 && (cand.streamKind === 'flate' || cand.streamKind === 'raw')) {
          if (bpp <= 0.45) return 'lowq';
          if (!grayscale && !enhanceTextContrast && !overCeilingPressure && withinRes) {
            if (qEff >= 0.68 && bpp <= 1.2) return 'lowq';
            if (qEff >= 0.62 && bpp <= 0.9) return 'lowq';
          }
        }
        // Low-quality JPEG direct pass-through (avoids double-compression blur!)
        if (cand.streamKind === 'dct' && withinRes) {
          if (isNativeGray) {
            if (bpp <= 0.18) return 'lowq';
          } else if (!grayscale && !enhanceTextContrast) {
            if (bpp <= 0.16) return 'lowq';
            if (!overCeilingPressure && bpp <= 0.24) return 'lowq';
            if (
              !overCeilingPressure &&
              (intent.tier === 'balanced' || intent.tier === 'max-quality') &&
              Math.max(cand.srcWidth, cand.srcHeight) <= 1280 &&
              bpp <= 0.32
            ) {
              return 'lowq';
            }
          }
        }

        const pair = pickHist(cand, isNativeGray);
        if (!pair) return 'none';
        if (cand.srcWidth > dimEff * 1.06 || cand.srcHeight > dimEff * 1.06) return 'none';
        if (expectedOrigDone > 1024 * 1024 && overCeilingPressure) return 'none';
        let nearCeilingLock = false;
        if (expectedOrigDone > 1024 * 1024) {
          const proj = effectiveNonImageBytes + actualCompDone + Math.max(0, totalCandidateImageBytes - expectedOrigDone) * (actualCompDone / expectedOrigDone);
          const ceil = intent.hardCeilingBytes ?? activeFile.size * 0.492;
          if (proj > ceil * 0.985) nearCeilingLock = true;
        }
        const maxFrac = !grayscale && !enhanceTextContrast && qEff >= 0.68 ? 0.92 : 0.65;
        if (skippedFastBytes + cand.streamLen > totalCandidateImageBytes * maxFrac) return 'none';

        if (!nearCeilingLock && cand.streamKind === 'dct') {
          const cut = grayscale && !enhanceTextContrast && isNativeGray
            ? skipTightGrayJpegCutoff
            : isNativeGray
              ? skipTightJpegCutoff * 0.55
              : skipTightJpegCutoff;
          if (cut > 0 && bpp <= cut) return 'tight';
        }

        if (!enhanceTextContrast && (!grayscale || isNativeGray)) {
          if (qEff < histLearnedAtQ - 0.04 || dimEff < histLearnedAtDim * 0.92) {
            resetHistograms(qEff, dimEff);
            return 'none';
          }
          const bin = getHistBin(cand, pair.isArea);
          if (bin < 0) return 'none';
          const sk = pair.sk[bin];
          const op = pair.op[bin];
          const tot = sk + op;
          if (nearCeilingLock) {
            // Even near the ceiling, skip bins proven >=96% uncompressible (probe every 24) to avoid 100% wasted re-encodes
            if (tot >= 16 && sk / tot >= 0.96 && ++histProbeCounter % 24 !== 0) return 'tight';
            return 'none';
          }
          const minSamples = pair.isExpensive ? 3 : 4;
          const minRate = pair.isExpensive ? 0.8 : 0.85;
          let skip = (tot >= minSamples && sk / tot >= minRate) || (sk >= 3 && op === 0);
          if (!skip && tot === 0 && bin + 1 < BINS) {
            const nt = pair.sk[bin + 1] + pair.op[bin + 1];
            if (nt >= minSamples && pair.sk[bin + 1] / nt >= 0.9) skip = true;
          }
          if (skip) {
            // Probe proven high-skip bins far less often (ceiling lock above guarantees budget safety!)
            const probeEvery =
              tot >= 48 && sk / tot >= 0.96
                ? 64
                : tot >= 12 && sk / tot >= 0.94
                  ? 24
                  : pair.isExpensive && tot >= 6 && sk / tot >= 0.9
                    ? 20
                    : 12;
            if (++histProbeCounter % probeEvery !== 0) return 'tight';
          }
        }
        return 'none';
      };

      let imagePumpPromise: Promise<void> | null = null;
      let imagePumpNeedsRerun = false;

      const runPrimeImageQueue = async (): Promise<void> => {
        if (isLosslessMode || !activePool || !imageSeqReader) return;
        const minWorkerFeed = dev.isLowMemMobile || dev.is4GbMobile
          ? Math.min(4, activeMaxInFlight)
          : Math.max(4, Math.min(dev.workerCount, activeMaxInFlight));
        while (
          !cancelled &&
          inFlightMap.size < activeMaxInFlight &&
          (inFlightMap.size < minWorkerFeed || inFlightRawBytes < activeMaxInFlightRawBytes) &&
          nextDispatchCandIdx < candidates.length
        ) {
          const cand = candidates[nextDispatchCandIdx++];
          const passKind = evaluateFastPass(cand);
          if (passKind !== 'none') {
            markFastSkipped(cand.objNum);
            skippedFastBytes += cand.streamLen;
            if (passKind === 'lowq') lowQPassCount++;
            continue;
          }

          let rawCopy: ArrayBuffer | undefined;
          let dedupFp = '';
          const checkDedup =
            (dedupHitCount > 0 || dedupMissStreak < 64) &&
            cand.streamLen >= 1024 &&
            cand.streamLen <= DEDUP_MAX_SRC_BYTES &&
            !cand.palette &&
            !cand.predictor;

          if (cand.streamLen > 0 && cand.streamLen <= dev.maxInlineSeqStreamLen) {
            const view =
              imageSeqReader.readRangeSyncIfHot(cand.streamStart, cand.streamLen) ??
              (await imageSeqReader.readRange(cand.streamStart, cand.streamLen));
            if (cancelled) return;
            if (view.byteLength === cand.streamLen) {
              // Adobe-style JPEG DQT header fast-path (before RAM copy, dedup hash & worker IPC!)
              if (cand.streamKind === 'dct' && !enhanceTextContrast && view.byteLength >= 128) {
                const isNativeGray = cand.colorType === 'gray' || (cand.colorType === 'indexed' && cand.paletteBase === 'gray');
                if (!grayscale || isNativeGray) {
                  const { qEff, dimEff } = computeEffectiveParams();
                  if (cand.srcWidth <= dimEff * 1.05 && cand.srcHeight <= dimEff * 1.05) {
                    let allow = !overCeilingPressure;
                    if (allow && expectedOrigDone > 1024 * 1024) {
                      const proj = effectiveNonImageBytes + actualCompDone + Math.max(0, totalCandidateImageBytes - expectedOrigDone) * (actualCompDone / expectedOrigDone);
                      const ceil = intent.hardCeilingBytes ?? activeFile.size * 0.492;
                      if (proj > ceil * 0.985) allow = false;
                    }
                    if (allow) {
                      const estQ = estimateJpegDqtQuality(view);
                      if (estQ > 0) {
                        const isLowQ = isNativeGray ? estQ <= 44 : estQ <= 48;
                        const withinFrac = skippedFastBytes + cand.streamLen <= totalCandidateImageBytes * 0.92;
                        if (isLowQ || (estQ <= Math.round(qEff * 100) && withinFrac)) {
                          markFastSkipped(cand.objNum);
                          skippedFastBytes += cand.streamLen;
                          dqtSkipCount++;
                          if (isLowQ) lowQPassCount++;
                          continue;
                        }
                      }
                    }
                  }
                }
              }
              if (checkDedup) {
                dedupFp = `${computeFastStreamHash(view)}:${cand.srcWidth}x${cand.srcHeight}:${cand.colorType}:${cand.streamKind}:${cand.bitsPerComponent}:${cand.invertDecode ? 1 : 0}`;
                const cached = dedupCache.get(dedupFp);
                if (cached) {
                  dedupHitCount++;
                  dedupMissStreak = 0;
                  dedupCache.delete(dedupFp);
                  dedupCache.set(dedupFp, cached);
                  inFlightMap.set(
                    cand.objNum,
                    Promise.resolve({
                      kind: 'transcode',
                      id: 0,
                      ok: true,
                      skipped: false,
                      jpgBuffer: cached.jpgBytes.slice().buffer,
                      outWidth: cached.outWidth,
                      outHeight: cached.outHeight,
                      outColorSpace: cached.outColorSpace,
                    })
                  );
                  continue;
                }
                const shared = dedupInFlight.get(dedupFp);
                if (shared) {
                  dedupHitCount++;
                  dedupMissStreak = 0;
                  inFlightMap.set(cand.objNum, shared);
                  continue;
                }
                dedupMissStreak++;
                if (dedupMissStreak >= 64 && dedupHitCount === 0) {
                  dedupCache.clear();
                  seenDedupHashes.clear();
                  dedupCacheBytes = 0;
                }
              }
              rawCopy = view.slice().buffer;
            }
          }

          const tracked = rawCopy ? rawCopy.byteLength : 0;
          inFlightRawBytes += tracked;
          const { qEff, sfEff, dimEff } = computeEffectiveParams();
          const activeFp = dedupHitCount > 0 || dedupMissStreak < 64 ? dedupFp : '';
          const runP = activePool
            .run(
              {
                kind: 'transcode',
                rawBuffer: rawCopy,
                fileStart: rawCopy ? undefined : cand.streamStart,
                fileLen: rawCopy ? undefined : cand.streamLen,
                streamKind: cand.streamKind,
                srcWidth: cand.srcWidth,
                srcHeight: cand.srcHeight,
                colorType: cand.colorType,
                bitsPerComponent: cand.bitsPerComponent,
                invertDecode: cand.invertDecode,
                palette: cand.palette,
                paletteBase: cand.paletteBase,
                predictor: cand.predictor,
                predictorColors: cand.predictorColors,
                predictorColumns: cand.predictorColumns,
                quality: qEff,
                maxDimPx: dimEff,
                scaleFactor: sfEff,
                useMozJpeg,
                grayscale,
                enhanceTextContrast,
                cleanPaper,
                sharpenBoost,
                fastScale,
                crispChroma: intent.tier === 'max-quality',
                originalBytes: cand.streamLen,
                keepThreshold: dynamicKeepThreshold,
              } satisfies Omit<UltraImageTranscodeJob, 'id'>,
              rawCopy ? [rawCopy] : undefined
            )
            .then((r) => {
              const reply = r as UltraImageTranscodeReply;
              if (activeFp) {
                dedupInFlight.delete(activeFp);
                if (reply.ok && !reply.skipped && reply.jpgBuffer && reply.jpgBuffer.byteLength >= 64 && reply.jpgBuffer.byteLength <= DEDUP_MAX_ITEM_BYTES) {
                  // Two-strike dedup: avoid copying compressed JPEGs into cache until a hash repeats or hits!
                  if (dedupHitCount > 0 || seenDedupHashes.has(activeFp)) {
                    storeDedupCache(activeFp, {
                      jpgBytes: new Uint8Array(reply.jpgBuffer).slice(),
                      outWidth: reply.outWidth || cand.srcWidth,
                      outHeight: reply.outHeight || cand.srcHeight,
                      outColorSpace: reply.outColorSpace || 'DeviceRGB',
                    });
                  } else if (seenDedupHashes.size < 4096) {
                    seenDedupHashes.add(activeFp);
                  }
                }
              }
              return reply;
            })
            .finally(() => {
              if (tracked > 0) inFlightRawBytes = Math.max(0, inFlightRawBytes - tracked);
              if (!cancelled && nextDispatchCandIdx < candidates.length && inFlightMap.size < activeMaxInFlight) {
                void triggerImagePump();
              }
            });
          runP.catch(() => {
            if (activeFp) dedupInFlight.delete(activeFp);
          });
          if (activeFp) dedupInFlight.set(activeFp, runP);
          inFlightMap.set(cand.objNum, runP);
        }
      };

      const triggerImagePump = (): Promise<void> => {
        if (imagePumpPromise) {
          imagePumpNeedsRerun = true;
          return imagePumpPromise;
        }
        imagePumpPromise = (async () => {
          do {
            imagePumpNeedsRerun = false;
            await runPrimeImageQueue();
          } while (imagePumpNeedsRerun && !cancelled);
        })().finally(() => {
          imagePumpPromise = null;
        });
        return imagePumpPromise;
      };

      const triggerDeflatePump = () => {
        if (!activePool) return;
        while (
          !cancelled &&
          nextDeflateIdx < deflateTargets.length &&
          pendingDeflates.size < dev.maxInlineDeflates &&
          pendingDeflateBytes < dev.maxInlineDeflateBytes
        ) {
          const item = deflateTargets[nextDeflateIdx++];
          pendingDeflateBytes += item.len;
          pendingDeflateBytesMap.set(item.objNum, item.len);
          // Turbo hot-buffer zero-seek feed: transfer already-buffered slices (up to 1 MB) instead of competing disk seeks
          let rawCopy: ArrayBuffer | undefined;
          if (item.len > 0 && item.len <= 1024 * 1024) {
            const hot = sharedHotReader.readRangeSyncIfHot(item.start, item.len);
            if (hot && hot.byteLength === item.len) {
              rawCopy = hot.slice().buffer;
            }
          }
          const p = activePool
            .run(
              {
                kind: 'deflate',
                rawBuffer: rawCopy,
                fileStart: rawCopy ? undefined : item.start,
                fileLen: rawCopy ? undefined : item.len,
              } satisfies Omit<UltraImageDeflateJob, 'id'>,
              rawCopy ? [rawCopy] : undefined
            )
            .then((r) => r as UltraImageDeflateReply);
          pendingDeflates.set(item.objNum, p);
        }
      };

      const triggerGrayPump = () => {
        if (!activePool || !grayscale) return;
        while (
          !cancelled &&
          nextGrayIdx < grayContentTargets.length &&
          pendingGray.size < dev.maxInlineGray &&
          pendingGrayBytes < dev.maxInlineGrayBytes
        ) {
          const item = grayContentTargets[nextGrayIdx++];
          pendingGrayBytes += item.len;
          pendingGrayBytesMap.set(item.objNum, item.len);
          let rawCopy: ArrayBuffer | undefined;
          if (item.len > 0 && item.len <= 1024 * 1024) {
            const hot = sharedHotReader.readRangeSyncIfHot(item.start, item.len);
            if (hot && hot.byteLength === item.len) {
              rawCopy = hot.slice().buffer;
            }
          }
          const p = activePool
            .run(
              {
                kind: 'grayscale-content',
                rawBuffer: rawCopy,
                fileStart: rawCopy ? undefined : item.start,
                fileLen: rawCopy ? undefined : item.len,
                isFlate: item.isFlate,
                enhanceTextContrast,
                deflateIfUnchanged: item.deflateIfUnchanged,
              } satisfies Omit<UltraImageGrayscaleContentJob, 'id'>,
              rawCopy ? [rawCopy] : undefined
            )
            .then((r) => r as UltraImageGrayscaleContentReply);
          pendingGray.set(item.objNum, p);
        }
      };

      await triggerImagePump();
      triggerDeflatePump();
      triggerGrayPump();

      const processStartMs = performance.now();
      let lastUiMs = processStartMs;
      let emittedDone = 0;

      // Adaptive Size & Quality Controller (full speed — no thermal/cooling throttling)
      let controllerChecks = 0;

      const updateAdaptiveMonitor = () => {
        if (expectedOrigDone < 512 * 1024) return;
        controllerChecks++;
        if (controllerChecks % (controllerChecks < 120 ? 6 : 12) !== 0) return;

        const actualRatio = actualCompDone / expectedOrigDone;
        const proj = effectiveNonImageBytes + actualCompDone + Math.max(0, totalCandidateImageBytes - expectedOrigDone) * actualRatio;
        const ceiling = intent.hardCeilingBytes ?? activeFile.size * 0.492;
        const lowerSoft =
          intent.tier === 'smallest'
            ? activeFile.size * 0.115
            : intent.tier === 'extreme'
              ? activeFile.size * 0.1
              : intent.tier === 'balanced'
                ? activeFile.size * 0.44
                : intent.tier === 'bw-hq'
                  ? activeFile.size * 0.3
                  : (intent.goalBytes ?? activeFile.size * 0.46) * 0.88;
        const minScaleNudge = intent.tier === 'balanced' ? 0.68 : intent.tier === 'max-quality' ? 0.88 : intent.tier === 'bw-hq' ? 0.74 : 0.56;
        overCeilingPressure = proj > ceiling * 1.03;

        if (proj > ceiling * 1.005) {
          const overFrac = Math.min(1, (proj - ceiling) / Math.max(1, ceiling));
          qualityNudge = Math.max(-0.24, qualityNudge - (overFrac > 0.2 ? 0.05 : overFrac > 0.08 ? 0.035 : 0.02));
          scaleNudge = Math.max(minScaleNudge, scaleNudge * (overFrac > 0.2 ? 0.92 : overFrac > 0.08 ? 0.95 : 0.975));
          dynamicKeepThreshold = overFrac > 0.08 ? 0.995 : 0.985;
        } else if (proj < lowerSoft) {
          const underFrac = Math.min(1, (lowerSoft - proj) / Math.max(1, lowerSoft));
          qualityNudge = Math.min(0.36, qualityNudge + (underFrac > 0.2 ? 0.04 : 0.02));
          scaleNudge = Math.min(1.3, scaleNudge * (underFrac > 0.2 ? 1.05 : 1.025));
          dynamicKeepThreshold = 0.96;
        }
      };

      const buildLiveText = (_curBytes: number, _nowMs: number, tag?: string): string =>
        tag ? 'Finalizing PDF...' : 'Compressing PDF...';

      const releaseDeflate = (objNum: number) => {
        if (!pendingDeflates.has(objNum)) return;
        pendingDeflates.delete(objNum);
        const b = pendingDeflateBytesMap.get(objNum) || 0;
        if (b > 0) {
          pendingDeflateBytes = Math.max(0, pendingDeflateBytes - b);
          pendingDeflateBytesMap.delete(objNum);
        }
      };

      const releaseGray = (objNum: number) => {
        if (!pendingGray.has(objNum)) return;
        pendingGray.delete(objNum);
        const b = pendingGrayBytesMap.get(objNum) || 0;
        if (b > 0) {
          pendingGrayBytes = Math.max(0, pendingGrayBytes - b);
          pendingGrayBytesMap.delete(objNum);
        }
      };

      const tryWriteStreamOptimized = async (
        objNum: number,
        genNum: number,
        dictBytes: Uint8Array,
        streamStart: number,
        streamLen: number
      ): Promise<boolean> => {
        if (grayscale && isGrayContent(objNum)) {
          const gp = pendingGray.get(objNum);
          if (gp) {
            const reply = await gp;
            releaseGray(objNum);
            triggerGrayPump();
            if (reply.ok && reply.outBuffer) {
              const outBytes = new Uint8Array(reply.outBuffer);
              const cleanDict = stripMetadata || stripAnnotations || grayscale
                ? stripMetadataOrAnnotsFromDictBytes(dictBytes, stripMetadata, stripAnnotations, grayscale, enhanceTextContrast)
                : dictBytes;
              const newDict = buildRewrittenContentDictBytes(cleanDict, outBytes.byteLength, Boolean(reply.outFlate));
              if (newDict) {
                releaseDeflate(objNum);
                setNewOffset(objNum, writer.byteCursor);
                if (!writer.tryWriteAsciiSync(`${objNum} ${genNum} obj\n`)) await writer.writeAscii(`${objNum} ${genNum} obj\n`);
                if (!writer.tryWriteBytesSync(newDict)) await writer.writeBytes(newDict);
                if (!writer.tryWriteBytesSync(STREAM_OPEN_BYTES)) await writer.writeBytes(STREAM_OPEN_BYTES);
                if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
                if (!writer.tryWriteBytesSync(ENDSTREAM_BYTES)) await writer.writeBytes(ENDSTREAM_BYTES);
                return true;
              }
            }
          }
        }
        if (isDeflate(objNum)) {
          const dp = pendingDeflates.get(objNum);
          if (dp) {
            const reply = await dp;
            releaseDeflate(objNum);
            triggerDeflatePump();
            if (reply.ok && reply.outBuffer) {
              const outBytes = new Uint8Array(reply.outBuffer);
              const newDict = buildDeflatedStreamDictBytes(dictBytes, outBytes.byteLength);
              if (newDict) {
                setNewOffset(objNum, writer.byteCursor);
                if (!writer.tryWriteAsciiSync(`${objNum} ${genNum} obj\n`)) await writer.writeAscii(`${objNum} ${genNum} obj\n`);
                if (!writer.tryWriteBytesSync(newDict)) await writer.writeBytes(newDict);
                if (!writer.tryWriteBytesSync(STREAM_OPEN_BYTES)) await writer.writeBytes(STREAM_OPEN_BYTES);
                if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
                if (!writer.tryWriteBytesSync(ENDSTREAM_BYTES)) await writer.writeBytes(ENDSTREAM_BYTES);
                return true;
              }
            }
          }
        }
        void streamStart;
        void streamLen;
        return false;
      };

      const emitOneObject = async (objNum: number, genNum: number) => {
        if (isSkipSys(objNum)) return;

        const cand = !isLosslessMode && isCandidate(objNum) ? candidateByObjNum.get(objNum) : undefined;
        if (cand) {
          let p = inFlightMap.get(objNum);
          while (!cancelled && !p && !isFastSkipped(objNum) && nextDispatchCandIdx < candidates.length) {
            const prevDispatch = nextDispatchCandIdx;
            await triggerImagePump();
            checkCancelled();
            p = inFlightMap.get(objNum);
            if (!p && !isFastSkipped(objNum) && nextDispatchCandIdx === prevDispatch) {
              if (inFlightMap.size === 0) break;
              await Promise.race(inFlightMap.values()).catch(() => {});
              checkCancelled();
              p = inFlightMap.get(objNum);
            }
          }
          if (isFastSkipped(objNum)) {
            clearFastSkipped(objNum);
            fastSkippedCount++;
            expectedOrigDone += cand.streamLen;
            actualCompDone += cand.streamLen;
            updateAdaptiveMonitor();
          } else if (p) {
            inFlightMap.delete(objNum);
            void triggerImagePump();
            const reply = await p;
            checkCancelled();
            expectedOrigDone += cand.streamLen;

            if (reply.ok && !reply.skipped && reply.jpgBuffer && reply.jpgBuffer.byteLength >= 64) {
              const jpgBytes = new Uint8Array(reply.jpgBuffer);
              actualCompDone += jpgBytes.byteLength;
              optimizedImagesCount++;
              recordOutcome(cand, false);
              updateAdaptiveMonitor();

              setNewOffset(objNum, writer.byteCursor);
              const dict = buildRewrittenImageDict(
                cand,
                reply.outWidth || cand.srcWidth,
                reply.outHeight || cand.srcHeight,
                jpgBytes.byteLength,
                reply.outColorSpace || 'DeviceRGB'
              );
              const head = `${objNum} ${genNum} obj\n${dict}\nstream\n`;
              if (!writer.tryWriteAsciiSync(head)) await writer.writeAscii(head);
              if (!writer.tryWriteBytesSync(jpgBytes)) await writer.writeBytes(jpgBytes);
              if (!writer.tryWriteBytesSync(ENDSTREAM_BYTES)) await writer.writeBytes(ENDSTREAM_BYTES);
              return;
            }

            if (!reply.ok) decodeFailCount++;
            else {
              skippedKeepOrigCount++;
              if (cand.streamKind === 'flate') skippedFlateCount++;
              else if (cand.streamKind === 'jpx') skippedJpxCount++;
              else if (cand.streamKind === 'raw') skippedRawCount++;
              else if (cand.streamKind === 'flate-dct' || cand.streamKind === 'a85-dct' || cand.streamKind === 'ahex-dct') {
                skippedWrapDctCount++;
              }
              recordOutcome(cand, true);
            }
            actualCompDone += cand.streamLen;
            updateAdaptiveMonitor();
          }
        }

        // Fast sync-hot object copy
        const fast = doc.readObjectFastSyncIfHot(objNum, sharedHotReader);
        if (fast) {
          if (fast.typeTag === 'XRef' || fast.typeTag === 'ObjStm') return;
          if (fast.kind === 'plain') {
            setNewOffset(objNum, writer.byteCursor);
            const outBytes =
              stripMetadata || stripAnnotations || grayscale
                ? stripMetadataOrAnnotsFromDictBytes(fast.rawBytes, stripMetadata, stripAnnotations, grayscale, enhanceTextContrast)
                : fast.rawBytes;
            if (!writer.tryWriteAsciiSync(`${objNum} ${genNum} obj\n`)) await writer.writeAscii(`${objNum} ${genNum} obj\n`);
            if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
            if (!writer.tryWriteBytesSync(ENDOBJ_BYTES)) await writer.writeBytes(ENDOBJ_BYTES);
            return;
          }
          const safeLen = Math.max(0, Math.min(fast.streamLen, activeFile.size - fast.streamFileStart));
          if (await tryWriteStreamOptimized(objNum, genNum, fast.dictBytes, fast.streamFileStart, safeLen)) return;

          setNewOffset(objNum, writer.byteCursor);
          const head = `${objNum} ${genNum} obj\n`;
          if (!writer.tryWriteAsciiSync(head)) await writer.writeAscii(head);
          if (!writer.tryWriteBytesSync(fast.dictBytes)) await writer.writeBytes(fast.dictBytes);
          if (!writer.tryWriteBytesSync(STREAM_OPEN_BYTES)) await writer.writeBytes(STREAM_OPEN_BYTES);
          const hot = sharedHotReader.readRangeSyncIfHot(fast.streamFileStart, safeLen);
          if (hot && hot.byteLength === safeLen) {
            if (!writer.tryWriteBytesSync(hot)) await writer.writeBytes(hot);
          } else {
            await writer.writeFileSlice(activeFile, fast.streamFileStart, safeLen, undefined, seqReader);
          }
          if (!writer.tryWriteBytesSync(ENDSTREAM_BYTES)) await writer.writeBytes(ENDSTREAM_BYTES);
          return;
        }

        // Fallback AST object read
        const parsed = await doc.readObject(objNum, { seqReader });
        if (!parsed) return;
        if (parsed.kind === 'plain') {
          setNewOffset(objNum, writer.byteCursor);
          const outBytes =
            stripMetadata || stripAnnotations || grayscale
              ? stripMetadataOrAnnotsFromDictBytes(parsed.rawBytes, stripMetadata, stripAnnotations, grayscale, enhanceTextContrast)
              : parsed.rawBytes;
          await writer.writeAscii(`${objNum} ${genNum} obj\n`);
          await writer.writeBytes(outBytes);
          await writer.writeAscii('\nendobj\n');
          return;
        }
        const tName = getPdfName(parsed.dictVal.map.get('Type'));
        if (tName === 'XRef' || tName === 'ObjStm') return;
        const safeLen = Math.max(0, Math.min(parsed.streamLen, activeFile.size - parsed.streamFileStart));
        if (await tryWriteStreamOptimized(objNum, genNum, parsed.dictBytes, parsed.streamFileStart, safeLen)) return;

        setNewOffset(objNum, writer.byteCursor);
        await writer.writeAscii(`${objNum} ${genNum} obj\n`);
        await writer.writeBytes(parsed.dictBytes);
        await writer.writeAscii('\nstream\n');
        await writer.writeFileSlice(activeFile, parsed.streamFileStart, safeLen, undefined, seqReader);
        await writer.writeAscii('\nendstream\nendobj\n');
      };

      // Emit Type-1 disk-offset sorted objects with coalesced raw block copy
      const maxCoalesceBytes = dev.maxCoalesceBytes;
      // Turbo zero-copy block coalescing: copies consecutive unchanged objects AND already fast-skipped
      // images verbatim in a single DMA-speed chunk (eliminates dict re-parsing & duplicate disk reads!)
      const isObjCoalesceable = (id: number): boolean => {
        if (objFlags) {
          const f = objFlags[id];
          if ((f & (FLAG_SKIP_SYS | FLAG_DEFLATE)) !== 0) return false;
          return (f & FLAG_CANDIDATE) === 0 || (f & FLAG_FAST_SKIPPED) !== 0;
        }
        if (skipSystemSet.has(id) || deflateSet.has(id)) return false;
        return !candidateByObjNum.has(id) || fastSkippedSet.has(id);
      };
      for (let i = 0; i < type1Count; i++) {
        checkCancelled();
        const objNum = type1Objs[i];
        const genNum = objGensCompact ? objGensCompact[objNum] : (objGensSparse?.get(objNum) ?? 0);

        const canCoalesce =
          !stripMetadata &&
          !stripAnnotations &&
          !grayscale &&
          isObjCoalesceable(objNum);
        if (canCoalesce) {
          let runEnd = i;
          while (runEnd + 1 < type1Count) {
            const nextObj = type1Objs[runEnd + 1];
            const nextStart = type1Offs[runEnd + 1];
            if (nextStart <= type1Offs[runEnd]) break;
            if (nextStart - type1Offs[i] > maxCoalesceBytes) break;
            if (!isObjCoalesceable(nextObj)) break;
            runEnd++;
          }
          if (runEnd > i) {
            const blockStart = type1Offs[i];
            const lastEnd = runEnd + 1 < type1Count ? type1Offs[runEnd + 1] : activeFile.size;
            const blockLen = Math.max(0, Math.min(maxCoalesceBytes, lastEnd - blockStart));
            const hotBlock =
              sharedHotReader.readRangeSyncIfHot(blockStart, blockLen) ??
              (blockLen <= maxCoalesceBytes ? await seqReader.readRange(blockStart, blockLen) : null);
            if (hotBlock && hotBlock.byteLength === blockLen && !containsPdfEofMarker(hotBlock)) {
              const baseCursor = writer.byteCursor;
              if (!writer.tryWriteBytesSync(hotBlock)) await writer.writeBytes(hotBlock);
              let absorbedFastSkip = false;
              for (let k = i; k <= runEnd; k++) {
                const kObj = type1Objs[k];
                setNewOffset(kObj, baseCursor + (type1Offs[k] - blockStart));
                if (isFastSkipped(kObj)) {
                  clearFastSkipped(kObj);
                  const c = candidateByObjNum.get(kObj);
                  if (c) {
                    fastSkippedCount++;
                    expectedOrigDone += c.streamLen;
                    actualCompDone += c.streamLen;
                    absorbedFastSkip = true;
                  }
                }
              }
              if (absorbedFastSkip) updateAdaptiveMonitor();
              emittedDone += runEnd - i + 1;
              i = runEnd;
              const now = performance.now();
              if (now - lastUiMs >= 220) {
                lastUiMs = now;
                const pct = 20 + Math.round((emittedDone / Math.max(1, totalEmitCount)) * 74);
                options.onProgress?.(Math.min(95, pct), buildLiveText(type1Offs[i], now));
                await yieldIfNeeded();
              }
              continue;
            }
          }
        }

        await emitOneObject(objNum, genNum);
        emittedDone++;

        if ((emittedDone & 255) === 0 || i === type1Count - 1) {
          const now = performance.now();
          if (now - lastUiMs >= 220 || i === type1Count - 1) {
            lastUiMs = now;
            const pct = 20 + Math.round((emittedDone / Math.max(1, totalEmitCount)) * 74);
            options.onProgress?.(Math.min(95, pct), buildLiveText(type1Offs[i], now));
            await yieldIfNeeded();
          }
        }
      }

      // Emit Type-2 objects (sorted by parent ObjStm for 0 thrash + parallel worker-pool ObjStm deflate!)
      const repackType2 = type2Count >= 256;
      const PACK_LIMIT = 1000;
      const PACK_BYTE_LIMIT = 1024 * 1024;
      const MAX_PENDING_PACKS = dev.isMobileOrTablet ? 6 : 16;
      const packedChunks: PackedObjStmChunk[] = [];
      let nextSynthId = maxObjNum + 1;
      let packObjs: number[] = [];
      let packBytes: Uint8Array[] = [];
      let packTotalLen = 0;

      interface PendingPackWrite {
        objNums: Uint32Array;
        firstLen: number;
        combined: Uint8Array;
        compPromise: Promise<Uint8Array | null>;
      }
      const pendingPacks: PendingPackWrite[] = [];

      const drainOnePendingPack = async () => {
        const item = pendingPacks.shift();
        if (!item) return;
        const comp = await item.compPromise;
        const useComp = comp !== null && comp.byteLength < item.combined.byteLength * 0.94;
        const streamOut = useComp ? comp! : item.combined;
        const flateStr = useComp ? ' /Filter /FlateDecode' : '';
        const stmId = nextSynthId++;
        const stmOffset = writer.byteCursor;
        const head = `${stmId} 0 obj\n<< /Type /ObjStm /N ${item.objNums.length} /First ${item.firstLen}${flateStr} /Length ${streamOut.byteLength} >>\nstream\n`;
        if (!writer.tryWriteAsciiSync(head)) await writer.writeAscii(head);
        if (!writer.tryWriteBytesSync(streamOut)) await writer.writeBytes(streamOut);
        if (!writer.tryWriteBytesSync(ENDSTREAM_BYTES)) await writer.writeBytes(ENDSTREAM_BYTES);
        packedChunks.push({ stmId, stmOffset, objNums: item.objNums });
      };

      const enqueuePack = async () => {
        if (packObjs.length === 0) return;
        const headerParts: string[] = new Array(packObjs.length);
        let relOff = 0;
        for (let idx = 0; idx < packObjs.length; idx++) {
          headerParts[idx] = `${packObjs[idx]} ${relOff}`;
          relOff += packBytes[idx].byteLength + 1;
        }
        const headerBytes = ASCII_ENC.encode(`${headerParts.join(' ')}\n`);
        const combined = new Uint8Array(headerBytes.byteLength + relOff);
        combined.set(headerBytes, 0);
        let wp = headerBytes.byteLength;
        for (let idx = 0; idx < packBytes.length; idx++) {
          combined.set(packBytes[idx], wp);
          wp += packBytes[idx].byteLength;
          combined[wp++] = 10;
        }
        const objNumsCopy = new Uint32Array(packObjs);
        packObjs = [];
        packBytes = [];
        packTotalLen = 0;

        let compPromise: Promise<Uint8Array | null>;
        if (activePool && combined.byteLength >= 512) {
          const sendAb = combined.slice().buffer;
          compPromise = activePool
            .run({ kind: 'deflate', rawBuffer: sendAb, forceReturn: false } satisfies Omit<UltraImageDeflateJob, 'id'>, [sendAb])
            .then((r) => {
              const rep = r as UltraImageDeflateReply;
              return rep.ok && rep.outBuffer ? new Uint8Array(rep.outBuffer) : null;
            })
            .catch(() => null);
        } else if (typeof CompressionStream !== 'undefined' && combined.byteLength >= 512) {
          compPromise = (async () => {
            try {
              const cs = new CompressionStream('deflate');
              const w = cs.writable.getWriter();
              const outP = new Response(cs.readable).arrayBuffer();
              await w.write(combined as unknown as BufferSource);
              await w.close();
              return new Uint8Array(await outP);
            } catch {
              return null;
            }
          })();
        } else {
          compPromise = Promise.resolve(null);
        }

        pendingPacks.push({ objNums: objNumsCopy, firstLen: headerBytes.byteLength, combined, compPromise });
        if (pendingPacks.length >= MAX_PENDING_PACKS) await drainOnePendingPack();
      };

      for (let i = 0; i < type2Count; i++) {
        checkCancelled();
        const objNum = type2Objs[i];
        const parsed = await doc.readObject(objNum, { seqReader });
        if (parsed && parsed.kind === 'plain') {
          const outBytes =
            stripMetadata || stripAnnotations || grayscale
              ? stripMetadataOrAnnotsFromDictBytes(parsed.rawBytes, stripMetadata, stripAnnotations, grayscale, enhanceTextContrast)
              : parsed.rawBytes;
          if (repackType2 && objNum !== doc.rootObjNum && objNum !== doc.infoObjNum && outBytes.byteLength <= 65536) {
            packObjs.push(objNum);
            packBytes.push(outBytes);
            packTotalLen += outBytes.byteLength;
            if (packObjs.length >= PACK_LIMIT || packTotalLen >= PACK_BYTE_LIMIT) await enqueuePack();
          } else {
            setNewOffset(objNum, writer.byteCursor);
            if (!writer.tryWriteAsciiSync(`${objNum} 0 obj\n`)) await writer.writeAscii(`${objNum} 0 obj\n`);
            if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
            if (!writer.tryWriteBytesSync(ENDOBJ_BYTES)) await writer.writeBytes(ENDOBJ_BYTES);
          }
        }
        emittedDone++;
        if ((emittedDone & 255) === 0 || i === type2Count - 1) {
          const now = performance.now();
          if (now - lastUiMs >= 220 || i === type2Count - 1) {
            lastUiMs = now;
            const pct = 20 + Math.round((emittedDone / Math.max(1, totalEmitCount)) * 74);
            options.onProgress?.(
              Math.min(95, pct),
              buildLiveText(activeFile.size, now, 'finalizing')
            );
            await yieldIfNeeded();
          }
        }
      }
      if (repackType2 && packObjs.length > 0) await enqueuePack();
      while (pendingPacks.length > 0) await drainOnePendingPack();

      // Phase 5: Write 64-Bit Auto Cross-Reference Trailer (zero 4.5M cap, streaming for >2M objects!)
      options.onProgress?.(96, 'Finalizing PDF...');
      await writeAuto64XRefTrailer(
        writer,
        maxObjNum,
        isCompactObjSpace ? newOffsets : null,
        objGensCompact,
        sparseOffsets,
        objGensSparse,
        doc.rootObjNum,
        doc.infoObjNum,
        stripMetadata,
        packedChunks.length > 0 ? packedChunks : undefined
      );

      const finalBlob = await writer.finish('application/pdf');
      const finalSize = finalBlob.size || writer.byteCursor;
      const savedBytes = Math.max(0, originalFullSize - finalSize);
      const savedPercent = originalFullSize > 0 ? Math.round((savedBytes / originalFullSize) * 100) : 0;

      options.onProgress?.(100, 'Compression complete!');
      return {
        bytes: new Uint8Array(0),
        blob: finalBlob,
        originalSize: originalFullSize,
        compressedSize: finalSize,
        savedBytes,
        savedPercent,
        pageCount: totalOriginalPages,
        processedPages: processedPagesCount,
        methodUsed: isLosslessMode ? 'lossless' : grayscale ? 'grayscale-recompressed' : 'vector-image-optimized',
        appliedDpi: Math.round(intent.defaultDpi),
        appliedQuality: chosenProfile.quality,
        optimizedImagesCount,
        withinTarget: intent.hardCeilingBytes ? finalSize <= intent.hardCeilingBytes : true,
        savedDirectlyToDisk: writer.savedToDirectFile,
      };
    } catch (err) {
      await writer.abort().catch(() => {});
      throw err;
    } finally {
      inFlightMap.clear();
      pendingDeflates.clear();
      pendingGray.clear();
      dedupCache.clear();
      dedupInFlight.clear();
      imageSeqReader?.release();
      seqReader.release();
    }
  } catch (err) {
    if (err instanceof DiskSliceEncryptedPdfError) throw err;
    if (isProcessingCancelledError(err)) throw err;
    throw err;
  } finally {
    unregisterCancel();
    activePool?.dispose();
    activeImageSeqReader?.release();
    for (const b of tempOpfsBlobs) {
      void (b as { release?: () => Promise<void> }).release?.().catch?.(() => {});
    }
  }
}
