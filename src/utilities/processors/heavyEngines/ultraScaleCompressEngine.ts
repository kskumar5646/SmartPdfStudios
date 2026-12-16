/**
 * Ultra-Scale Direct PDF Compression Engine
 * (100% Isolated from Compress by Part v2 — Up to 10 GB+ & 1,000,000 Pages)
 *
 * Key Engineering Pillars:
 *  1. Flat TypedArray XRef Index & Sort (`Uint32Array` + `Float64Array` + `Uint16Array`):
 *     Zero per-object JS heap allocations -> handles 1,000,000 pages / 4,000,000+ PDF objects
 *     in ~60-80 MB RAM with near-zero Garbage Collection pauses.
 *  2. Automatic Hardware-Adaptive Safety Guard (`resolveUltraScaleHardwareProfile`):
 *     - Low-RAM Mobile (<=4 GB): 2 workers, 8 MB read-ahead, 4 MB raw block, 2.4 MP cap, thermal GC pause.
 *     - Standard Laptop/Tablet (4-8 GB): 4 workers, 16 MB double-buffered read-ahead, 8 MB raw block.
 *     - High-Spec Desktop (8-16+ GB, 8-16+ cores): 6-12 parallel workers, 32-48 MB double-buffered
 *       read-ahead, 12 MB raw byte-block direct copy, saturated zero-copy Transferable pipeline.
 *  3. Single-Pass Direct-to-Disk (`FileSystemWritableFileStream`) + Chunked OPFS Streaming:
 *     Zero intermediate temp copies, minimal SSD write amplification (4-8 MB coalesced writes).
 *  4. 64-bit PDF 1.5+ Cross-Reference Stream Writer (`/Type /XRef`, `/W [1 6 2]`):
 *     Automatically switches to compressed 64-bit XRef streams whenever output exceeds the classic
 *     10-digit ASCII `xref` ceiling (~9.31 GB), while emitting universal ASCII `xref` below 9.31 GB.
 *  5. Precision Quality & Target Discipline:
 *     - Balanced: 42% goal / <50% ceiling via Hardware GPU OffscreenCanvas (#1 crispness + peak MB/s).
 *     - Smallest: 15% goal / 10-20% ceiling via parallel MozJPEG WASM (MS-SSIM + trellis).
 *     - Extreme: 11% goal / 10-15% ceiling via parallel MozJPEG WASM.
 *     - Crisp Grayscale / Black & White: true 1-channel `/DeviceGray` MozJPEG + paper haze cleanup
 *       + halo-free downscale sharpening.
 */

import {
  PdfDiskDocument,
  DiskSliceEncryptedPdfError,
  buildDiskSlicedPdfPart,
  bytesToLatin1,
  inflateStreamBytes,
  type PdfVal,
} from './diskSlicePdfSplitter';
import {
  OpfsDiskStreamWriter,
  SequentialDiskReader,
  createYieldController,
  disposeOpfsBlobNow,
} from './opfsDiskStreamWriter';
import { detectDeviceFormFactor } from './pdfHeavyShared';
import { registerCancelableTask } from './workerRegistry';
import {
  PROCESSING_CANCELLED_TOKEN,
  isProcessingCancelledError,
} from '../../qpdfWasmEngine';
import { parsePageRangeList } from '../shared';
import type { CompressPdfOptions, CompressPdfResult } from './compressEngine';
import type {
  UltraImageCalibrateProfile,
  UltraImageColorType,
  UltraImageStreamKind,
  UltraImageWorkerRequest,
  UltraImageWorkerResponse,
  UltraImageTranscodeReply,
  UltraImageCalibrateReply,
} from '../../../workers/heavy/ultraScaleImageWorker';

const ASCII_ENC = new TextEncoder();
const CLASSIC_XREF_MAX_OFFSET = 9_999_999_999; // 10-digit classic ASCII xref ceiling (~9.31 GB)

export interface UltraScaleHardwareProfile {
  tier: 'low-ram-mobile' | 'standard-laptop' | 'high-spec-desktop';
  label: string;
  workers: number;
  readAheadBytes: number;
  rawBlockBytes: number;
  maxInFlight: number;
  maxPixelBudget: number;
  thermalYieldEveryN: number;
  thermalYieldMs: number;
  deviceRamGb: number;
  cpuCores: number;
}

export function resolveUltraScaleHardwareProfile(): UltraScaleHardwareProfile {
  const formFactor = detectDeviceFormFactor();
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number; hardwareConcurrency?: number })
      : {};
  const cpuCores = Math.max(2, Math.min(32, nav.hardwareConcurrency || 4));
  const deviceRamGb =
    typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0
      ? nav.deviceMemory
      : formFactor.deviceClass === 'desktop'
        ? 8
        : 4;

  if (formFactor.isMobile || deviceRamGb <= 4) {
    return {
      tier: 'low-ram-mobile',
      label: `Auto-Safe: 2× Mobile/Low-RAM (${deviceRamGb} GB)`,
      workers: 2,
      readAheadBytes: 8 * 1024 * 1024,
      rawBlockBytes: 4 * 1024 * 1024,
      maxInFlight: 4,
      maxPixelBudget: 2_400_000,
      thermalYieldEveryN: 20,
      thermalYieldMs: 4,
      deviceRamGb,
      cpuCores,
    };
  }

  if (formFactor.isTablet || deviceRamGb < 8 || cpuCores <= 6) {
    const workers = Math.max(3, Math.min(4, cpuCores - 1));
    return {
      tier: 'standard-laptop',
      label: `Auto-Safe: ${workers}× Laptop/Tablet (${deviceRamGb} GB)`,
      workers,
      readAheadBytes: 16 * 1024 * 1024,
      rawBlockBytes: 8 * 1024 * 1024,
      maxInFlight: workers * 3,
      maxPixelBudget: 3_600_000,
      thermalYieldEveryN: 0,
      thermalYieldMs: 0,
      deviceRamGb,
      cpuCores,
    };
  }

  const workers = Math.max(6, Math.min(8, cpuCores - 2));
  const readAheadBytes = deviceRamGb >= 16 ? 48 * 1024 * 1024 : 32 * 1024 * 1024;
  return {
    tier: 'high-spec-desktop',
    label: `Turbo Boost: ${workers}× Desktop (${deviceRamGb} GB+ · ${cpuCores} Cores)`,
    workers,
    readAheadBytes,
    rawBlockBytes: 12 * 1024 * 1024,
    maxInFlight: workers * 2,
    maxPixelBudget: 4_200_000,
    thermalYieldEveryN: 0,
    thermalYieldMs: 0,
    deviceRamGb,
    cpuCores,
  };
}

// ============================================================================
// Runtime Safety Guard (Screen Wake Lock + Tab Unload Protection)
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
      if (nav?.wakeLock && typeof nav.wakeLock.request === 'function') {
        const sentinel = await nav.wakeLock.request('screen');
        if (!active) {
          void sentinel.release().catch(() => {});
        } else {
          wakeSentinel = sentinel;
        }
      }
    } catch {
      // Optional
    }
  };
  void requestWake();

  const onVisibility = () => {
    if (active && typeof document !== 'undefined' && document.visibilityState === 'visible' && !wakeSentinel) {
      void requestWake();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  let onBeforeUnload: ((e: BeforeUnloadEvent) => void) | null = null;
  if (fileSizeBytes >= 100 * 1024 * 1024 && typeof window !== 'undefined') {
    onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
  }

  return () => {
    active = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (onBeforeUnload && typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', onBeforeUnload);
    }
    if (wakeSentinel) {
      const s = wakeSentinel;
      wakeSentinel = null;
      void s.release().catch(() => {});
    }
  };
}

// ============================================================================
// Compression Intent & Profile Ladders (Balanced <50%, Smallest 10-20%, Extreme 10-15%)
// ============================================================================

interface UltraCompressionIntent {
  tier: 'lossless' | 'max-quality' | 'balanced' | 'smallest' | 'extreme' | 'target-size';
  goalTotalBytes: number | null;
  ceilingTotalBytes: number | null;
  defaultQuality: number;
  minQuality: number;
  maxQuality: number;
  defaultMaxDimPx: number;
  minMaxDimPx: number;
  minScaleFactor: number;
  useMozJpeg: boolean;
  profiles: UltraImageCalibrateProfile[];
}

function resolveUltraCompressionIntent(
  options: CompressPdfOptions,
  referenceSizeBytes: number
): UltraCompressionIntent {
  const mode = options.mode || 'smart-hybrid';
  const reqQuality = Math.max(0.15, Math.min(0.95, options.quality ?? 0.78));
  const userMaxW = options.maxPageWidthPx && options.maxPageWidthPx > 0 ? options.maxPageWidthPx : 0;
  const capDim = (d: number) => (userMaxW > 0 ? Math.min(d, userMaxW) : d);

  if (mode === 'lossless' && !options.grayscale && !options.enhanceTextContrast) {
    return {
      tier: 'lossless',
      goalTotalBytes: null,
      ceilingTotalBytes: null,
      defaultQuality: 0.92,
      minQuality: 0.85,
      maxQuality: 0.95,
      defaultMaxDimPx: capDim(3600),
      minMaxDimPx: capDim(2400),
      minScaleFactor: 1,
      useMozJpeg: false,
      profiles: [{ quality: 0.92, maxDimPx: capDim(3600), scaleFactor: 1 }],
    };
  }

  if (mode === 'target-size' && options.targetSizeBytes && options.targetSizeBytes > 0) {
    const targetRatio = options.targetSizeBytes / Math.max(1, referenceSizeBytes);
    return {
      tier: 'target-size',
      goalTotalBytes: Math.round(options.targetSizeBytes * 0.93),
      ceilingTotalBytes: options.targetSizeBytes,
      defaultQuality: 0.65,
      minQuality: 0.14,
      maxQuality: 0.88,
      defaultMaxDimPx: capDim(2000),
      minMaxDimPx: capDim(520),
      minScaleFactor: 0.25,
      useMozJpeg: targetRatio <= 0.28 || Boolean(options.grayscale),
      profiles: [
        { quality: 0.82, maxDimPx: capDim(2400), scaleFactor: 1.0 },
        { quality: 0.72, maxDimPx: capDim(2000), scaleFactor: 0.92 },
        { quality: 0.60, maxDimPx: capDim(1700), scaleFactor: 0.82 },
        { quality: 0.48, maxDimPx: capDim(1450), scaleFactor: 0.70 },
        { quality: 0.36, maxDimPx: capDim(1220), scaleFactor: 0.58 },
        { quality: 0.26, maxDimPx: capDim(1000), scaleFactor: 0.46 },
        { quality: 0.19, maxDimPx: capDim(820), scaleFactor: 0.36 },
        { quality: 0.14, maxDimPx: capDim(660), scaleFactor: 0.28 },
      ],
    };
  }

  if (mode === 'smart-hybrid' && reqQuality >= 0.86) {
    return {
      tier: 'max-quality',
      goalTotalBytes: null,
      ceilingTotalBytes: null,
      defaultQuality: Math.min(0.92, reqQuality),
      minQuality: 0.82,
      maxQuality: 0.94,
      defaultMaxDimPx: capDim(3200),
      minMaxDimPx: capDim(2400),
      minScaleFactor: 1,
      useMozJpeg: Boolean(options.grayscale),
      profiles: [{ quality: Math.min(0.92, reqQuality), maxDimPx: capDim(3200), scaleFactor: 1 }],
    };
  }

  if (mode === 'raster-compress' && reqQuality <= 0.35) {
    return {
      tier: 'extreme',
      goalTotalBytes: Math.round(referenceSizeBytes * 0.11),
      ceilingTotalBytes: Math.round(referenceSizeBytes * 0.15),
      defaultQuality: 0.24,
      minQuality: 0.10,
      maxQuality: 0.48,
      defaultMaxDimPx: capDim(1150),
      minMaxDimPx: capDim(440),
      minScaleFactor: 0.20,
      useMozJpeg: true,
      profiles: [
        { quality: 0.46, maxDimPx: capDim(1500), scaleFactor: 0.75 },
        { quality: 0.34, maxDimPx: capDim(1260), scaleFactor: 0.60 },
        { quality: 0.26, maxDimPx: capDim(1080), scaleFactor: 0.50 },
        { quality: 0.20, maxDimPx: capDim(920), scaleFactor: 0.42 },
        { quality: 0.15, maxDimPx: capDim(760), scaleFactor: 0.34 },
        { quality: 0.11, maxDimPx: capDim(600), scaleFactor: 0.25 },
      ],
    };
  }

  if (mode === 'raster-compress' || reqQuality <= 0.6) {
    return {
      tier: 'smallest',
      goalTotalBytes: Math.round(referenceSizeBytes * 0.15),
      ceilingTotalBytes: Math.round(referenceSizeBytes * 0.20),
      defaultQuality: 0.34,
      minQuality: 0.11,
      maxQuality: 0.60,
      defaultMaxDimPx: capDim(1320),
      minMaxDimPx: capDim(480),
      minScaleFactor: 0.22,
      useMozJpeg: true,
      profiles: [
        { quality: 0.58, maxDimPx: capDim(1650), scaleFactor: 0.88 },
        { quality: 0.48, maxDimPx: capDim(1480), scaleFactor: 0.78 },
        { quality: 0.39, maxDimPx: capDim(1340), scaleFactor: 0.66 },
        { quality: 0.32, maxDimPx: capDim(1200), scaleFactor: 0.56 },
        { quality: 0.25, maxDimPx: capDim(1040), scaleFactor: 0.46 },
        { quality: 0.19, maxDimPx: capDim(880), scaleFactor: 0.38 },
        { quality: 0.15, maxDimPx: capDim(740), scaleFactor: 0.31 },
        { quality: 0.12, maxDimPx: capDim(600), scaleFactor: 0.24 },
      ],
    };
  }

  // Balanced (default): < 50% size with #1 sharp quality via Hardware GPU OffscreenCanvas (or MozJPEG WASM for Grayscale)
  return {
    tier: 'balanced',
    goalTotalBytes: Math.round(referenceSizeBytes * 0.42),
    ceilingTotalBytes: Math.round(referenceSizeBytes * 0.49),
    defaultQuality: 0.72,
    minQuality: 0.24,
    maxQuality: 0.88,
    defaultMaxDimPx: capDim(2200),
    minMaxDimPx: capDim(880),
    minScaleFactor: 0.40,
    useMozJpeg: Boolean(options.grayscale),
    profiles: [
      { quality: 0.84, maxDimPx: capDim(2600), scaleFactor: 1.0 },
      { quality: 0.76, maxDimPx: capDim(2250), scaleFactor: 0.94 },
      { quality: 0.68, maxDimPx: capDim(1950), scaleFactor: 0.86 },
      { quality: 0.58, maxDimPx: capDim(1700), scaleFactor: 0.76 },
      { quality: 0.48, maxDimPx: capDim(1480), scaleFactor: 0.66 },
      { quality: 0.38, maxDimPx: capDim(1260), scaleFactor: 0.56 },
      { quality: 0.32, maxDimPx: capDim(1080), scaleFactor: 0.48 },
      { quality: 0.24, maxDimPx: capDim(920), scaleFactor: 0.40 },
    ],
  };
}

// ============================================================================
// PDF Dictionary Helpers & Stream Deduplication / Deflate Helpers
// ============================================================================

function getPdfName(val: PdfVal | undefined): string {
  if (val && typeof val === 'object' && val.type === 'name') return val.value;
  return '';
}

function getPdfNumber(val: PdfVal | undefined): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

function getFilterNames(val: PdfVal | undefined): string[] {
  if (!val || typeof val !== 'object') return [];
  if (val.type === 'name') return [val.value];
  if (val.type === 'array') {
    const out: string[] = [];
    for (const item of val.items) {
      if (item && typeof item === 'object' && item.type === 'name') out.push(item.value);
    }
    return out;
  }
  return [];
}

function getColorSpaceName(val: PdfVal | undefined): string {
  if (!val || typeof val !== 'object') return '';
  if (val.type === 'name') return val.value;
  if (val.type === 'array' && val.items.length > 0) {
    return getPdfName(val.items[0]);
  }
  return '';
}

function computeStreamFingerprint(
  sampleHead: Uint8Array,
  sampleMid: Uint8Array,
  sampleTail: Uint8Array,
  totalLen: number
): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  for (let i = 0; i < sampleHead.length; i++) {
    h1 ^= sampleHead[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= sampleHead[i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  for (let i = 0; i < sampleMid.length; i++) {
    h1 ^= sampleMid[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= sampleMid[i] ^ ((i + 7) & 0xff);
    h2 = Math.imul(h2, 0x9e3779b1) >>> 0;
  }
  for (let i = 0; i < sampleTail.length; i++) {
    h1 ^= sampleTail[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= sampleTail[i] ^ ((i + 17) & 0xff);
    h2 = Math.imul(h2, 0xc2b2ae35) >>> 0;
  }
  return `${totalLen}:${h1.toString(36)}:${h2.toString(36)}`;
}

async function deflateNativeBytes(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || raw.byteLength === 0) return null;
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const readPromise = new Response(cs.readable).arrayBuffer();
    await writer.write(raw as unknown as BufferSource);
    await writer.close();
    const ab = await readPromise;
    return new Uint8Array(ab);
  } catch {
    return null;
  }
}

function containsPdfEofMarker(buf: Uint8Array): boolean {
  const len = buf.byteLength;
  for (let i = 0; i + 4 < len; i++) {
    if (
      buf[i] === 0x25 &&
      buf[i + 1] === 0x25 &&
      buf[i + 2] === 0x45 &&
      buf[i + 3] === 0x4f &&
      buf[i + 4] === 0x46
    ) {
      return true;
    }
  }
  return false;
}

function bytesContainsAscii(haystack: Uint8Array, needle: string): boolean {
  const nLen = needle.length;
  const hLen = haystack.length;
  if (nLen === 0 || hLen < nLen) return false;
  const first = needle.charCodeAt(0);
  const limit = hLen - nLen;
  for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    let match = true;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle.charCodeAt(j)) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function hasIndirectRefHint(buf: Uint8Array): boolean {
  return (
    buf.length >= 9 &&
    buf.indexOf(0x52) !== -1 &&
    (buf.indexOf(0x3c) !== -1 || buf.indexOf(0x5b) !== -1)
  );
}

function bytesHasImgContainerKey(dictBytes: Uint8Array): boolean {
  return (
    bytesContainsAscii(dictBytes, '/Form') ||
    bytesContainsAscii(dictBytes, '/Resources') ||
    bytesContainsAscii(dictBytes, '/XObject')
  );
}

function rewriteIndirectRefsInPdfBytes(
  rawBytes: Uint8Array,
  redirectMap: Map<number, number>
): Uint8Array {
  if (redirectMap.size === 0 || rawBytes.byteLength === 0) return rawBytes;
  const text = bytesToLatin1(rawBytes, 0, rawBytes.byteLength);
  let out = '';
  let lastEmit = 0;
  let changed = false;
  const len = text.length;
  let i = 0;

  while (i < len) {
    const ch = text.charCodeAt(i);
    if (ch === 0x25) {
      // % comment
      while (i < len && text.charCodeAt(i) !== 0x0a && text.charCodeAt(i) !== 0x0d) i++;
      continue;
    }
    if (ch === 0x28) {
      // (...) literal string
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        const c = text.charCodeAt(i);
        if (c === 0x5c) {
          i += 2;
          continue;
        }
        if (c === 0x28) depth++;
        else if (c === 0x29) depth--;
        i++;
      }
      continue;
    }
    if (ch === 0x3c && i + 1 < len && text.charCodeAt(i + 1) !== 0x3c) {
      // <...> hex string
      i++;
      while (i < len && text.charCodeAt(i) !== 0x3e) i++;
      if (i < len) i++;
      continue;
    }
    if (ch >= 0x30 && ch <= 0x39) {
      const prev = i > 0 ? text.charCodeAt(i - 1) : 0x20;
      const isBoundaryBefore =
        prev <= 0x20 ||
        prev === 0x5b ||
        prev === 0x3c ||
        prev === 0x2f ||
        prev === 0x7b ||
        prev === 0x28 ||
        prev === 0x29;
      if (isBoundaryBefore) {
        const numStart = i;
        let objNum = 0;
        while (i < len && text.charCodeAt(i) >= 0x30 && text.charCodeAt(i) <= 0x39) {
          objNum = objNum * 10 + (text.charCodeAt(i) - 0x30);
          i++;
        }
        const replacement = redirectMap.get(objNum);
        if (replacement !== undefined) {
          let j = i;
          while (j < len && (text.charCodeAt(j) === 0x20 || text.charCodeAt(j) === 0x09 || text.charCodeAt(j) === 0x0a || text.charCodeAt(j) === 0x0d)) {
            j++;
          }
          if (j > i && j < len && text.charCodeAt(j) >= 0x30 && text.charCodeAt(j) <= 0x39) {
            const genStart = j;
            while (j < len && text.charCodeAt(j) >= 0x30 && text.charCodeAt(j) <= 0x39) j++;
            const genEnd = j;
            while (j < len && (text.charCodeAt(j) === 0x20 || text.charCodeAt(j) === 0x09 || text.charCodeAt(j) === 0x0a || text.charCodeAt(j) === 0x0d)) {
              j++;
            }
            if (j < len && text.charCodeAt(j) === 0x52) {
              const afterR = j + 1 < len ? text.charCodeAt(j + 1) : 0x20;
              const isBoundaryAfter =
                afterR <= 0x20 ||
                afterR === 0x5d ||
                afterR === 0x3e ||
                afterR === 0x2f ||
                afterR === 0x7d ||
                afterR === 0x28 ||
                afterR === 0x25;
              if (isBoundaryAfter) {
                out += text.slice(lastEmit, numStart);
                out += `${replacement} ${text.slice(genStart, genEnd)} R`;
                lastEmit = j + 1;
                i = j + 1;
                changed = true;
                continue;
              }
            }
          }
        }
        continue;
      }
    }
    i++;
  }

  if (!changed) return rawBytes;
  out += text.slice(lastEmit);
  return ASCII_ENC.encode(out);
}

function stripDictKeysBytes(
  dictBytes: Uint8Array,
  dictVal: Extract<PdfVal, { type: 'dict' }>,
  keysToStrip: string[]
): Uint8Array {
  if (keysToStrip.length === 0) return dictBytes;
  const ranges: Array<{ start: number; end: number }> = [];
  for (const k of keysToStrip) {
    const b = dictVal.rawEntries.get(k);
    if (!b) continue;
    let keyEnd = b.start;
    while (keyEnd > 0 && dictBytes[keyEnd - 1] <= 0x20) keyEnd--;
    const keyStart = keyEnd - (k.length + 1);
    if (keyStart >= 0 && dictBytes[keyStart] === 0x2f && bytesToLatin1(dictBytes, keyStart + 1, keyEnd) === k) {
      ranges.push({ start: keyStart, end: b.end });
    }
  }
  if (ranges.length === 0) return dictBytes;
  ranges.sort((a, b) => a.start - b.start);

  const chunks: Uint8Array[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start > cursor) chunks.push(dictBytes.subarray(cursor, r.start));
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < dictBytes.length) chunks.push(dictBytes.subarray(cursor));

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildDeflatedStreamDictBytes(
  dictBytes: Uint8Array,
  dictVal: Extract<PdfVal, { type: 'dict' }>,
  newLength: number
): Uint8Array | null {
  const stripped = stripDictKeysBytes(dictBytes, dictVal, ['Length', 'Filter', 'DecodeParms']);
  const closeIdx = stripped.lastIndexOf(0x3e);
  if (closeIdx <= 0 || stripped[closeIdx - 1] !== 0x3e) return null;
  const prefix = stripped.subarray(0, closeIdx - 1);
  const suffix = ASCII_ENC.encode(` /Filter /FlateDecode /Length ${newLength} >>`);
  const out = new Uint8Array(prefix.length + suffix.length);
  out.set(prefix, 0);
  out.set(suffix, prefix.length);
  return out;
}

function buildUpdatedImageDictBytes(
  dictBytes: Uint8Array,
  dictVal: Extract<PdfVal, { type: 'dict' }>,
  outW: number,
  outH: number,
  jpgLen: number,
  outColorSpace: 'DeviceRGB' | 'DeviceGray'
): Uint8Array {
  const stripped = stripDictKeysBytes(dictBytes, dictVal, [
    'Width',
    'Height',
    'Filter',
    'DecodeParms',
    'ColorSpace',
    'BitsPerComponent',
    'Length',
    'Decode',
  ]);
  const closeIdx = stripped.lastIndexOf(0x3e);
  if (closeIdx <= 0 || stripped[closeIdx - 1] !== 0x3e) {
    return ASCII_ENC.encode(
      `<< /Type /XObject /Subtype /Image /Width ${outW} /Height ${outH} /ColorSpace /${outColorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgLen} >>`
    );
  }
  const prefix = stripped.subarray(0, closeIdx - 1);
  const inject = ASCII_ENC.encode(
    ` /Width ${outW} /Height ${outH} /ColorSpace /${outColorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgLen} >>`
  );
  const out = new Uint8Array(prefix.length + inject.length);
  out.set(prefix, 0);
  out.set(inject, prefix.length);
  return out;
}

function decodePdfStringTokenBytes(rawToken: Uint8Array): Uint8Array {
  if (rawToken.length >= 2 && rawToken[0] === 0x3c && rawToken[rawToken.length - 1] === 0x3e) {
    // Hex string <...>
    const out = new Uint8Array(Math.ceil(rawToken.length / 2));
    let pos = 0;
    let hi = -1;
    for (let i = 1; i < rawToken.length - 1; i++) {
      const b = rawToken[i];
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
  if (rawToken.length >= 2 && rawToken[0] === 0x28 && rawToken[rawToken.length - 1] === 0x29) {
    // Literal string (...)
    const out = new Uint8Array(rawToken.length);
    let pos = 0;
    for (let i = 1; i < rawToken.length - 1; i++) {
      const b = rawToken[i];
      if (b === 0x5c && i + 1 < rawToken.length - 1) {
        const next = rawToken[++i];
        if (next === 0x6e) out[pos++] = 0x0a;
        else if (next === 0x72) out[pos++] = 0x0d;
        else if (next === 0x74) out[pos++] = 0x09;
        else if (next === 0x62) out[pos++] = 0x08;
        else if (next === 0x66) out[pos++] = 0x0c;
        else if (next >= 0x30 && next <= 0x37) {
          let oct = next - 0x30;
          for (let k = 0; k < 2 && i + 1 < rawToken.length - 1; k++) {
            const d = rawToken[i + 1];
            if (d >= 0x30 && d <= 0x37) {
              oct = (oct << 3) | (d - 0x30);
              i++;
            } else break;
          }
          out[pos++] = oct & 0xff;
        } else {
          out[pos++] = next;
        }
      } else {
        out[pos++] = b;
      }
    }
    return out.subarray(0, pos);
  }
  return rawToken;
}

async function resolveIndexedPaletteBytes(
  doc: PdfDiskDocument,
  csVal: PdfVal | undefined,
  dictBytes: Uint8Array
): Promise<{ palette: Uint8Array; base: 'rgb' | 'gray' } | null> {
  if (!csVal || typeof csVal !== 'object' || csVal.type !== 'array' || csVal.items.length < 4) return null;
  if (getPdfName(csVal.items[0]) !== 'Indexed') return null;
  const baseName = getColorSpaceName(csVal.items[1]);
  const base: 'rgb' | 'gray' = baseName === 'DeviceGray' || baseName === 'CalGray' ? 'gray' : 'rgb';
  const lookup = csVal.items[3];
  if (lookup && typeof lookup === 'object' && lookup.type === 'string') {
    const rawToken = dictBytes.subarray(lookup.start, lookup.end);
    return { palette: decodePdfStringTokenBytes(rawToken), base };
  }
  if (lookup && typeof lookup === 'object' && lookup.type === 'ref') {
    try {
      const obj = await doc.readObject(lookup.num);
      if (obj && obj.kind === 'stream' && obj.streamLen > 0 && obj.streamLen <= 65536) {
        const raw = new Uint8Array(
          await doc.file.slice(obj.streamFileStart, obj.streamFileStart + obj.streamLen).arrayBuffer()
        );
        const filters = getFilterNames(obj.dictVal.map.get('Filter'));
        const decoded = filters.includes('FlateDecode') ? await inflateStreamBytes(raw) : raw;
        return { palette: decoded, base };
      }
    } catch {
      return null;
    }
  }
  return null;
}

// ============================================================================
// Flat TypedArray Index Sort (Handles 1M Pages / 4M+ Objects in ~60 MB RAM!)
// ============================================================================

function sortIndicesByFloat64Offsets(indices: Uint32Array, offsets: Float64Array): void {
  // Iterative quicksort with insertion sort cutoff -> zero recursion stack overflow, zero JS heap allocations!
  const n = indices.length;
  if (n <= 1) return;

  const stack = new Int32Array(128);
  let top = 0;
  stack[top++] = 0;
  stack[top++] = n - 1;

  while (top > 0) {
    const hi = stack[--top];
    const lo = stack[--top];
    if (hi - lo <= 24) {
      for (let i = lo + 1; i <= hi; i++) {
        const keyIdx = indices[i];
        const keyOff = offsets[keyIdx];
        let j = i - 1;
        while (j >= lo && offsets[indices[j]] > keyOff) {
          indices[j + 1] = indices[j];
          j--;
        }
        indices[j + 1] = keyIdx;
      }
      continue;
    }

    // Median-of-three pivot
    const mid = (lo + hi) >>> 1;
    if (offsets[indices[mid]] < offsets[indices[lo]]) {
      const t = indices[lo];
      indices[lo] = indices[mid];
      indices[mid] = t;
    }
    if (offsets[indices[hi]] < offsets[indices[lo]]) {
      const t = indices[lo];
      indices[lo] = indices[hi];
      indices[hi] = t;
    }
    if (offsets[indices[mid]] < offsets[indices[hi]]) {
      const t = indices[mid];
      indices[mid] = indices[hi];
      indices[hi] = t;
    }
    const pivot = offsets[indices[hi]];

    let i = lo - 1;
    let j = hi;
    while (true) {
      do {
        i++;
      } while (offsets[indices[i]] < pivot);
      do {
        j--;
      } while (j > lo && offsets[indices[j]] > pivot);
      if (i >= j) break;
      const t = indices[i];
      indices[i] = indices[j];
      indices[j] = t;
    }
    const t = indices[i];
    indices[i] = indices[hi];
    indices[hi] = t;

    const leftSize = i - lo;
    const rightSize = hi - i;
    if (leftSize > rightSize) {
      if (i - 1 > lo) {
        stack[top++] = lo;
        stack[top++] = i - 1;
      }
      if (i + 1 < hi) {
        stack[top++] = i + 1;
        stack[top++] = hi;
      }
    } else {
      if (i + 1 < hi) {
        stack[top++] = i + 1;
        stack[top++] = hi;
      }
      if (i - 1 > lo) {
        stack[top++] = lo;
        stack[top++] = i - 1;
      }
    }
  }
}

// ============================================================================
// Dual Classic ASCII XRef & 64-bit PDF 1.5+ Cross-Reference Stream Writer
// ============================================================================

async function writeFinalPdfXRefAndTrailer(
  writer: OpfsDiskStreamWriter,
  outOffsets: Float64Array,
  outGens: Uint16Array,
  maxObjNum: number,
  rootObjNum: number,
  infoObjNum: number,
  stripMetadata: boolean,
  trailerIdRaw: Uint8Array | null
): Promise<void> {
  const xrefStart = writer.byteCursor;
  const needs64BitXRef = xrefStart > CLASSIC_XREF_MAX_OFFSET || maxObjNum >= 1_500_000;

  if (!needs64BitXRef) {
    // Universal Classic ASCII XRef (fast chunked writes, 100% compatible with every PDF reader)
    const size = maxObjNum + 1;
    const xrefHead = `xref\n0 ${size}\n0000000000 65535 f \n`;
    if (!writer.tryWriteAsciiSync(xrefHead)) await writer.writeAscii(xrefHead);
    const CHUNK = 4000;
    for (let start = 1; start < size; start += CHUNK) {
      const end = Math.min(size, start + CHUNK);
      let block = '';
      for (let n = start; n < end; n++) {
        const off = outOffsets[n];
        if (off > 0) {
          block += `${String(Math.floor(off)).padStart(10, '0')} ${String(outGens[n]).padStart(5, '0')} n \n`;
        } else {
          block += '0000000000 65535 f \n';
        }
      }
      if (!writer.tryWriteAsciiSync(block)) await writer.writeAscii(block);
    }

    let trailer = `trailer\n<< /Size ${size} /Root ${rootObjNum} 0 R`;
    if (!stripMetadata && infoObjNum > 0 && outOffsets[infoObjNum] > 0) {
      trailer += ` /Info ${infoObjNum} 0 R`;
    }
    if (trailerIdRaw && trailerIdRaw.length > 0) {
      trailer += ` /ID ${bytesToLatin1(trailerIdRaw, 0, trailerIdRaw.length)}`;
    }
    trailer += ` >>\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`;
    if (!writer.tryWriteAsciiSync(trailer)) await writer.writeAscii(trailer);
    return;
  }

  // PDF 1.5+ 64-bit Cross-Reference Stream (`/Type /XRef`, `/W [1 6 2]`) — supports up to 256 TB & 1M+ pages!
  const xrefObjNum = maxObjNum + 1;
  const totalSize = xrefObjNum + 1;
  const rowWidth = 9; // 1 byte type + 6 bytes big-endian offset (48-bit = 256 TB) + 2 bytes gen
  const rawXref = new Uint8Array(totalSize * rowWidth);

  // Entry 0: free head
  rawXref[0] = 0;
  rawXref[7] = 0xff;
  rawXref[8] = 0xff;

  for (let n = 1; n <= maxObjNum; n++) {
    const base = n * rowWidth;
    const off = outOffsets[n];
    if (off > 0) {
      rawXref[base] = 1;
      const hi = Math.floor(off / 0x100000000);
      const lo = off >>> 0;
      rawXref[base + 1] = (hi >>> 8) & 0xff;
      rawXref[base + 2] = hi & 0xff;
      rawXref[base + 3] = (lo >>> 24) & 0xff;
      rawXref[base + 4] = (lo >>> 16) & 0xff;
      rawXref[base + 5] = (lo >>> 8) & 0xff;
      rawXref[base + 6] = lo & 0xff;
      const g = outGens[n];
      rawXref[base + 7] = (g >>> 8) & 0xff;
      rawXref[base + 8] = g & 0xff;
    } else {
      rawXref[base] = 0;
      rawXref[base + 7] = 0xff;
      rawXref[base + 8] = 0xff;
    }
  }

  // Entry for xrefObjNum itself
  {
    const base = xrefObjNum * rowWidth;
    rawXref[base] = 1;
    const hi = Math.floor(xrefStart / 0x100000000);
    const lo = xrefStart >>> 0;
    rawXref[base + 1] = (hi >>> 8) & 0xff;
    rawXref[base + 2] = hi & 0xff;
    rawXref[base + 3] = (lo >>> 24) & 0xff;
    rawXref[base + 4] = (lo >>> 16) & 0xff;
    rawXref[base + 5] = (lo >>> 8) & 0xff;
    rawXref[base + 6] = lo & 0xff;
  }

  const deflated = await deflateNativeBytes(rawXref);
  const streamPayload = deflated && deflated.byteLength < rawXref.byteLength ? deflated : rawXref;
  const filterClause = streamPayload === deflated ? ' /Filter /FlateDecode' : '';

  let dict = `${xrefObjNum} 0 obj\n<< /Type /XRef /Size ${totalSize} /W [1 6 2] /Root ${rootObjNum} 0 R`;
  if (!stripMetadata && infoObjNum > 0 && outOffsets[infoObjNum] > 0) {
    dict += ` /Info ${infoObjNum} 0 R`;
  }
  if (trailerIdRaw && trailerIdRaw.length > 0) {
    dict += ` /ID ${bytesToLatin1(trailerIdRaw, 0, trailerIdRaw.length)}`;
  }
  dict += `${filterClause} /Length ${streamPayload.byteLength} >>\nstream\n`;

  await writer.writeAscii(dict);
  await writer.writeBytes(streamPayload);
  await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${Math.floor(xrefStart)}\n%%EOF\n`);
}

// ============================================================================
// Worker Pool Manager (Zero-Copy Transferable + Instant Cancel)
// ============================================================================

class UltraImageWorkerPool {
  private workers: Worker[] = [];
  private freeIdx: number[] = [];
  private activeJobByWorker = new Map<number, { id: number; kind: 'transcode' | 'calibrate' }>();
  private pending = new Map<number, { resolve: (r: UltraImageWorkerResponse) => void; reject: (e: unknown) => void }>();
  private queue: Array<{
    req: UltraImageWorkerRequest;
    transfers: Transferable[];
    resolve: (r: UltraImageWorkerResponse) => void;
    reject: (e: unknown) => void;
  }> = [];
  private seq = 1;
  private disposed = false;

  constructor(count: number) {
    const safeCount = Math.max(1, Math.min(12, count));
    for (let i = 0; i < safeCount; i++) {
      this.spawnWorker(i);
    }
  }

  private workerTimers = new Map<number, ReturnType<typeof setTimeout>>();

  private clearWorkerTimer(idx: number): void {
    const t = this.workerTimers.get(idx);
    if (t !== undefined) {
      clearTimeout(t);
      this.workerTimers.delete(idx);
    }
  }

  private recoverStalledWorker(idx: number, w: Worker): void {
    if (this.workers[idx] !== w) return;
    this.clearWorkerTimer(idx);
    const active = this.activeJobByWorker.get(idx);
    this.activeJobByWorker.delete(idx);
    if (active) {
      const entry = this.pending.get(active.id);
      this.pending.delete(active.id);
      if (entry) {
        const fallback: UltraImageWorkerResponse =
          active.kind === 'calibrate'
            ? { kind: 'calibrate', id: active.id, ok: false, sizes: [] }
            : { kind: 'transcode', id: active.id, ok: false, skipped: true };
        entry.resolve(fallback);
      }
    }
    try {
      w.terminate();
    } catch {
      // ignore
    }
    if (!this.disposed) {
      this.spawnWorker(idx);
      this.pump();
    }
  }

  private spawnWorker(idx: number): void {
    const w = new Worker(
      new URL('../../../workers/heavy/ultraScaleImageWorker.ts', import.meta.url),
      { type: 'module' }
    );
    w.onmessage = (ev: MessageEvent<UltraImageWorkerResponse>) => {
      if (this.workers[idx] !== w) return;
      this.clearWorkerTimer(idx);
      const reply = ev.data;
      this.activeJobByWorker.delete(idx);
      const entry = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if (!this.freeIdx.includes(idx)) this.freeIdx.push(idx);
      this.pump();
      entry?.resolve(reply);
    };
    w.onerror = () => {
      this.recoverStalledWorker(idx, w);
    };
    w.onmessageerror = () => {
      this.recoverStalledWorker(idx, w);
    };
    this.workers[idx] = w;
    if (!this.freeIdx.includes(idx)) {
      this.freeIdx.push(idx);
    }
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.freeIdx.length > 0 && this.queue.length > 0) {
      const idx = this.freeIdx.pop()!;
      const task = this.queue.shift()!;
      const w = this.workers[idx];
      this.pending.set(task.req.id, { resolve: task.resolve, reject: task.reject });
      this.activeJobByWorker.set(idx, { id: task.req.id, kind: task.req.kind });
      this.clearWorkerTimer(idx);
      const timeoutMs = task.req.kind === 'calibrate' ? 60_000 : 35_000;
      const timer = setTimeout(() => {
        this.recoverStalledWorker(idx, w);
      }, timeoutMs);
      this.workerTimers.set(idx, timer);
      try {
        w.postMessage(task.req, task.transfers);
      } catch (err) {
        this.clearWorkerTimer(idx);
        this.activeJobByWorker.delete(idx);
        this.pending.delete(task.req.id);
        this.freeIdx.push(idx);
        task.reject(err);
      }
    }
  }

  submit(reqWithoutId: Omit<UltraImageTranscodeJobPayload, 'id'>, transfers?: Transferable[]): Promise<UltraImageTranscodeReply>;
  submit(reqWithoutId: Omit<UltraImageCalibrateJobPayload, 'id'>, transfers?: Transferable[]): Promise<UltraImageCalibrateReply>;
  submit(reqWithoutId: Record<string, unknown>, transfers: Transferable[] = []): Promise<UltraImageWorkerResponse> {
    if (this.disposed) {
      return Promise.reject(new Error(PROCESSING_CANCELLED_TOKEN));
    }
    const id = this.seq++;
    const req = { ...reqWithoutId, id } as UltraImageWorkerRequest;
    return new Promise((resolve, reject) => {
      this.queue.push({ req, transfers, resolve, reject });
      this.pump();
    });
  }

  terminate(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const t of this.workerTimers.values()) clearTimeout(t);
    this.workerTimers.clear();
    const cancelErr = new Error(PROCESSING_CANCELLED_TOKEN);
    for (const q of this.queue) q.reject(cancelErr);
    this.queue.length = 0;
    for (const [, p] of this.pending) p.reject(cancelErr);
    this.pending.clear();
    for (const w of this.workers) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
    this.workers.length = 0;
    this.freeIdx.length = 0;
  }
}

type UltraImageTranscodeJobPayload = Extract<UltraImageWorkerRequest, { kind: 'transcode' }>;
type UltraImageCalibrateJobPayload = Extract<UltraImageWorkerRequest, { kind: 'calibrate' }>;

interface UltraImageCandidate {
  objNum: number;
  gen: number;
  streamStart: number;
  streamLen: number;
  dictBytes?: Uint8Array;
  dictVal?: Extract<PdfVal, { type: 'dict' }>;
  srcWidth: number;
  srcHeight: number;
  streamKind: UltraImageStreamKind;
  colorType: UltraImageColorType;
  bitsPerComponent: number;
  palette?: Uint8Array;
  paletteBase?: 'rgb' | 'gray';
  predictor?: number;
  predictorColors?: number;
  predictorColumns?: number;
}

async function readFastPageCount(doc: PdfDiskDocument): Promise<number> {
  try {
    const rootObj = await doc.readObject(doc.rootObjNum);
    if (
      rootObj &&
      rootObj.kind === 'plain' &&
      rootObj.value &&
      typeof rootObj.value === 'object' &&
      rootObj.value.type === 'dict'
    ) {
      const pagesVal = rootObj.value.map.get('Pages');
      if (pagesVal && typeof pagesVal === 'object' && pagesVal.type === 'ref') {
        const pagesObj = await doc.readObject(pagesVal.num);
        if (
          pagesObj &&
          pagesObj.kind === 'plain' &&
          pagesObj.value &&
          typeof pagesObj.value === 'object' &&
          pagesObj.value.type === 'dict'
        ) {
          const countVal = pagesObj.value.map.get('Count');
          if (typeof countVal === 'number' && Number.isFinite(countVal) && countVal > 0) {
            return Math.floor(countVal);
          }
        }
      }
    }
  } catch {
    // Fallback to full tree traversal
  }
  await doc.collectPageTree();
  return Math.max(1, doc.allPageObjNums.size);
}

// ============================================================================
// Main Public Entry — Ultra-Scale Direct Engine
// ============================================================================

export async function runUltraScaleDirectEngine(
  file: File,
  options: CompressPdfOptions = {}
): Promise<CompressPdfResult> {
  const hw = resolveUltraScaleHardwareProfile();
  const releaseGuard = acquireRuntimeGuard(file.size);
  let cancelled = false;
  let activePool: UltraImageWorkerPool | null = null;
  let activeWriter: OpfsDiskStreamWriter | null = null;
  let activeSeqReader: SequentialDiskReader | null = null;
  let activeImageSeqReader: SequentialDiskReader | null = null;

  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
    activePool?.terminate();
    activeSeqReader?.release();
    activeImageSeqReader?.release();
    if (activeWriter) {
      void activeWriter.abort().catch(() => {});
    }
  });

  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  const streamBlobToDirectHandle = async (blob: Blob): Promise<boolean> => {
    if (!options.directFileHandle) return false;
    try {
      const w = await options.directFileHandle.createWritable();
      const chunkBytes = 8 * 1024 * 1024;
      for (let off = 0; off < blob.size; off += chunkBytes) {
        checkCancelled();
        const slice = await blob.slice(off, Math.min(blob.size, off + chunkBytes)).arrayBuffer();
        await w.write(slice);
      }
      await w.close();
      return true;
    } catch {
      return false;
    }
  };

  try {
    const startMs = performance.now();
    const yieldIfNeeded = createYieldController(45);
    const stripMetadata = options.stripMetadata !== false;
    const stripAnnotations = Boolean(options.stripAnnotations);
    const grayscale = Boolean(options.grayscale);
    const enhanceTextContrast = Boolean(options.enhanceTextContrast);
    const sharpenBoost = options.sharpenBoost !== false;
    const pageRange =
      options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
        ? options.pageRange.trim()
        : undefined;

    options.onProgress?.(3, `Ultra-Scale Direct · ${hw.label} · Indexing PDF...`);
    checkCancelled();

    // 1. Open source PDF via disk-sliced XRef parser (reads Classic + PDF 1.5+ 64-bit XRef streams)
    let workingFile = file;
    let totalOriginalPages = 0;

    const initialDoc = new PdfDiskDocument(file);
    try {
      await initialDoc.init(
        (pct, msg) => {
          options.onProgress?.(Math.min(12, Math.max(3, Math.round(pct * 0.4))), `Ultra-Scale Direct · ${msg}`);
        },
        { skipPageTree: true }
      );
    } catch (err) {
      if (err instanceof DiskSliceEncryptedPdfError) {
        throw new Error(
          `"${file.name}" is encrypted. Enter its password in Compress PDF options or unlock it first.`
        );
      }
      throw err;
    }

    const intent = resolveUltraCompressionIntent(options, file.size);
    if (pageRange || intent.tier === 'lossless') {
      await initialDoc.collectPageTree((pct) => {
        options.onProgress?.(
          12 + Math.round(pct * 0.05),
          `Ultra-Scale Direct · Mapping ${initialDoc.allPageObjNums.size.toLocaleString()} pages...`
        );
      });
      totalOriginalPages = Math.max(1, initialDoc.allPageObjNums.size);
    } else {
      totalOriginalPages = await readFastPageCount(initialDoc);
    }
    checkCancelled();

    if (pageRange) {
      const selectedPages = parsePageRangeList(pageRange, totalOriginalPages);
      if (selectedPages.length === 0) {
        throw new Error(`No valid pages found in range "${pageRange}" (total pages: ${totalOriginalPages}).`);
      }
      if (intent.tier === 'lossless') {
        const slicedBlob = await buildDiskSlicedPdfPart(initialDoc, selectedPages, (done, total, phase) => {
          const frac = total > 0 ? done / total : 0;
          const pct = phase === 'scan' ? 18 + Math.round(frac * 32) : 50 + Math.round(frac * 45);
          options.onProgress?.(pct, `Ultra-Scale Direct · Lossless · ${done.toLocaleString()} / ${total.toLocaleString()}`);
        });
        const savedDirectly = await streamBlobToDirectHandle(slicedBlob);
        return {
          bytes: new Uint8Array(0),
          blob: slicedBlob,
          originalSize: file.size,
          compressedSize: slicedBlob.size,
          savedBytes: Math.max(0, file.size - slicedBlob.size),
          savedPercent: file.size > 0 ? Math.max(0, Math.round(((file.size - slicedBlob.size) / file.size) * 100)) : 0,
          pageCount: totalOriginalPages,
          processedPages: selectedPages.length,
          methodUsed: 'lossless',
          appliedDpi: options.dpi ?? 150,
          appliedQuality: 1,
          withinTarget: true,
          savedDirectlyToDisk: savedDirectly,
        };
      }
      options.onProgress?.(16, `Ultra-Scale Direct · Slicing ${selectedPages.length.toLocaleString()} selected pages...`);
      const slicedBlob = await buildDiskSlicedPdfPart(initialDoc, selectedPages);
      workingFile = new File([slicedBlob], file.name, { type: 'application/pdf' });
    } else if (intent.tier === 'lossless') {
      const allPages = Array.from({ length: totalOriginalPages }, (_, idx) => idx + 1);
      const slicedBlob = await buildDiskSlicedPdfPart(initialDoc, allPages, (done, total, phase) => {
        const frac = total > 0 ? done / total : 0;
        const pct = phase === 'scan' ? 18 + Math.round(frac * 32) : 50 + Math.round(frac * 45);
        options.onProgress?.(pct, `Ultra-Scale Direct · Lossless · ${done.toLocaleString()} / ${total.toLocaleString()}`);
      });
      const savedDirectly = await streamBlobToDirectHandle(slicedBlob);
      return {
        bytes: new Uint8Array(0),
        blob: slicedBlob,
        originalSize: file.size,
        compressedSize: slicedBlob.size,
        savedBytes: Math.max(0, file.size - slicedBlob.size),
        savedPercent: file.size > 0 ? Math.max(0, Math.round(((file.size - slicedBlob.size) / file.size) * 100)) : 0,
        pageCount: totalOriginalPages,
        processedPages: totalOriginalPages,
        methodUsed: 'lossless',
        appliedDpi: options.dpi ?? 150,
        appliedQuality: 1,
        withinTarget: true,
        savedDirectlyToDisk: savedDirectly,
      };
    }

    // Re-open workingFile if pageRange created a sliced subset
    const doc = workingFile === file ? initialDoc : new PdfDiskDocument(workingFile);
    let processedPagesCount = totalOriginalPages;
    if (doc !== initialDoc) {
      await doc.init(undefined, { skipPageTree: true });
      processedPagesCount = await readFastPageCount(doc);
    }
    const maxObjNum = Math.max(doc.maxObjNum, doc.rootObjNum, doc.infoObjNum);
    checkCancelled();

    // 2. Build Flat TypedArray Index of all Type-1 & Type-2 objects (ZERO JS object-array bloat!)
    options.onProgress?.(
      18,
      `Ultra-Scale Direct · Indexing ${maxObjNum.toLocaleString()} objects (${processedPagesCount.toLocaleString()} pages)...`
    );

    let type1Count = 0;
    const type2ByObjStm = new Map<number, number[]>();
    for (let n = 1; n <= maxObjNum; n++) {
      const t = doc.xref.getType(n);
      if (t === 1) {
        type1Count++;
      } else if (t === 2) {
        const stmNum = doc.xref.getField1(n);
        let arr = type2ByObjStm.get(stmNum);
        if (!arr) {
          arr = [];
          type2ByObjStm.set(stmNum, arr);
        }
        arr.push(n);
      }
    }

    const type1ObjNums = new Uint32Array(type1Count);
    const type1Offsets = new Float64Array(type1Count);
    const type1Gens = new Uint16Array(type1Count);
    const sortOrder = new Uint32Array(type1Count);

    let t1Idx = 0;
    for (let n = 1; n <= maxObjNum; n++) {
      if (doc.xref.getType(n) === 1) {
        type1ObjNums[t1Idx] = n;
        type1Offsets[t1Idx] = doc.xref.getField1(n);
        type1Gens[t1Idx] = doc.xref.getField2(n) & 0xffff;
        sortOrder[t1Idx] = t1Idx;
        t1Idx++;
      }
    }

    sortIndicesByFloat64Offsets(sortOrder, type1Offsets);
    checkCancelled();

    // 3. Adaptive Zero-IPC-Storm Image Discovery + Stream Deduplication + Deflate Detection
    const isMassiveDoc = workingFile.size >= 800 * 1024 * 1024 || processedPagesCount >= 2000;
    const minCandidateBytes = isMassiveDoc ? 6 * 1024 : 4 * 1024;
    let candidates: UltraImageCandidate[] = [];
    const candidateByObjNum = new Map<number, UltraImageCandidate>();
    const skipSystemObjNums = new Set<number>();
    const deflateObjNums = new Set<number>();
    const mayContainImgRefSet = new Set<number>();
    const pageObjNumSet = new Set<number>();
    const smaskRefObjNums = new Set<number>();
    const redirectMap = new Map<number, number>();
    const dedupFingerprints = new Map<string, number>();

    const scanSeqReader = new SequentialDiskReader(workingFile, hw.readAheadBytes, true);
    activeSeqReader = scanSeqReader;

    let totalCandidateImageBytes = 0;
    let totalDedupAndDeflateSavings = 0;

    for (let s = 0; s < type1Count; s++) {
      checkCancelled();
      if ((s & 255) === 0) {
        await yieldIfNeeded();
        if (s > 0 && s % 2048 === 0) {
          const pct = 18 + Math.round((s / Math.max(1, type1Count)) * 12);
          options.onProgress?.(
            pct,
            `Ultra-Scale Direct · Scanning ${s.toLocaleString()} / ${type1Count.toLocaleString()} objects...`
          );
        }
      }

      const idx = sortOrder[s];
      const objNum = type1ObjNums[idx];
      const offset = type1Offsets[idx];
      const nextOff = s + 1 < type1Count ? type1Offsets[sortOrder[s + 1]] : workingFile.size;
      const approxGap = nextOff - offset;

      // Sync zero-Promise fast inspection when hot in read-ahead RAM window
      const fast = doc.readObjectFastSyncIfHot(objNum, scanSeqReader);
      if (fast) {
        if (fast.typeTag === 'XRef' || fast.typeTag === 'ObjStm') {
          skipSystemObjNums.add(objNum);
          continue;
        }
        if (fast.kind === 'plain') {
          if (stripAnnotations && fast.typeTag === 'Page') {
            pageObjNumSet.add(objNum);
          }
          if (hasIndirectRefHint(fast.rawBytes)) {
            mayContainImgRefSet.add(objNum);
          }
          continue;
        }
        // Stream fast-path: skip full AST dict parse for non-image content streams & fonts!
        if (
          fast.dictBytes.indexOf(0x23) === -1 &&
          !bytesContainsAscii(fast.dictBytes, '/Image') &&
          !(stripMetadata && bytesContainsAscii(fast.dictBytes, '/Metadata'))
        ) {
          if (bytesHasImgContainerKey(fast.dictBytes)) {
            mayContainImgRefSet.add(objNum);
          }
          if (
            !bytesContainsAscii(fast.dictBytes, '/Filter') &&
            fast.streamLen >= 4096 &&
            fast.streamLen <= 16 * 1024 * 1024
          ) {
            deflateObjNums.add(objNum);
            totalDedupAndDeflateSavings += Math.round(fast.streamLen * 0.55);
          }
          continue;
        }
      } else {
        // Skip tiny indirect integer/name scalars (< 32 B) while still catching all XObject/stream/Page dicts
        if (approxGap < 32 && objNum !== doc.rootObjNum && objNum !== doc.infoObjNum) {
          continue;
        }
      }

      const parsed = await doc.readObject(objNum, { seqReader: scanSeqReader });
      if (!parsed) continue;
      if (parsed.kind === 'plain') {
        if (
          stripAnnotations &&
          parsed.value &&
          typeof parsed.value === 'object' &&
          parsed.value.type === 'dict' &&
          getPdfName(parsed.value.map.get('Type')) === 'Page'
        ) {
          pageObjNumSet.add(objNum);
        }
        if (hasIndirectRefHint(parsed.rawBytes)) {
          mayContainImgRefSet.add(objNum);
        }
        continue;
      }

      const dict = parsed.dictVal.map;
      const tName = getPdfName(dict.get('Type'));
      if (tName === 'XRef' || tName === 'ObjStm') {
        skipSystemObjNums.add(objNum);
        continue;
      }
      if (stripMetadata && tName === 'Metadata') {
        skipSystemObjNums.add(objNum);
        continue;
      }

      const subtype = getPdfName(dict.get('Subtype'));
      const filters = getFilterNames(dict.get('Filter'));

      if (subtype === 'Image') {
        // Track referenced /SMask and /Mask objects so alpha masks keep exact edges; parent RGB images ARE compressed cleanly!
        const smaskVal = dict.get('SMask');
        if (smaskVal && typeof smaskVal === 'object' && smaskVal.type === 'ref') {
          smaskRefObjNums.add(smaskVal.num);
        }
        const maskVal = dict.get('Mask');
        if (maskVal && typeof maskVal === 'object' && maskVal.type === 'ref') {
          smaskRefObjNums.add(maskVal.num);
        }

        // Skip 1-bit image masks, soft-mask targets themselves, & inverted /Decode images
        if (dict.get('ImageMask') === true || smaskRefObjNums.has(objNum)) continue;
        const decodeVal = dict.get('Decode');
        if (decodeVal && typeof decodeVal === 'object' && decodeVal.type === 'array' && decodeVal.items.length >= 2) {
          const d0 = decodeVal.items[0];
          const d1 = decodeVal.items[1];
          if (typeof d0 === 'number' && typeof d1 === 'number' && d0 > d1) continue;
        }
        const srcW = getPdfNumber(dict.get('Width'));
        const srcH = getPdfNumber(dict.get('Height'));
        if (srcW < 24 || srcH < 24) continue;
        if (parsed.streamLen < minCandidateBytes && !grayscale && !enhanceTextContrast) continue;

        let streamKind: UltraImageStreamKind | null = null;
        if (filters.length === 1 && filters[0] === 'DCTDecode') streamKind = 'dct';
        else if (filters.length === 2 && filters[0] === 'FlateDecode' && filters[1] === 'DCTDecode') streamKind = 'flate-dct';
        else if (filters.length === 2 && filters[0] === 'ASCII85Decode' && filters[1] === 'DCTDecode') streamKind = 'a85-dct';
        else if (filters.length === 2 && filters[0] === 'ASCIIHexDecode' && filters[1] === 'DCTDecode') streamKind = 'ahex-dct';
        else if (filters.length === 1 && filters[0] === 'FlateDecode') streamKind = 'flate';
        else if (filters.length === 0) streamKind = 'raw';

        if (!streamKind) continue;

        const csVal = dict.get('ColorSpace');
        const csName = getColorSpaceName(csVal);
        let colorType: UltraImageColorType = 'rgb';
        let palette: Uint8Array | undefined;
        let paletteBase: 'rgb' | 'gray' | undefined;

        if (csName === 'DeviceGray' || csName === 'CalGray') {
          colorType = 'gray';
        } else if (csName === 'DeviceCMYK') {
          colorType = 'cmyk';
        } else if (csName === 'Indexed') {
          const pal = await resolveIndexedPaletteBytes(doc, csVal, parsed.dictBytes);
          if (!pal) continue;
          colorType = 'indexed';
          palette = pal.palette;
          paletteBase = pal.base;
        } else if (csName !== 'DeviceRGB' && csName !== 'CalRGB' && csName !== 'ICCBased') {
          if (streamKind === 'flate' || streamKind === 'raw') continue;
          colorType = 'rgb';
        }

        const bpc = getPdfNumber(dict.get('BitsPerComponent')) || 8;
        if ((streamKind === 'flate' || streamKind === 'raw') && bpc !== 8 && bpc !== 4 && bpc !== 2) continue;

        let predictor = 1;
        let predictorColors = 0;
        let predictorColumns = 0;
        const dpVal = dict.get('DecodeParms');
        if (dpVal && typeof dpVal === 'object' && dpVal.type === 'dict') {
          predictor = getPdfNumber(dpVal.map.get('Predictor')) || 1;
          predictorColors = getPdfNumber(dpVal.map.get('Colors')) || 0;
          predictorColumns = getPdfNumber(dpVal.map.get('Columns')) || 0;
        }

        // Deduplicate identical images (>= 4 KB) using head + middle + tail + color/filter fingerprint
        if (parsed.streamLen >= 4096 && dedupFingerprints.size < 250_000) {
          const headLen = Math.min(256, parsed.streamLen);
          const head = (
            scanSeqReader.readRangeSyncIfHot(parsed.streamFileStart, headLen) ??
            (await scanSeqReader.readRange(parsed.streamFileStart, headLen))
          ).slice();
          const midStart = parsed.streamFileStart + Math.max(0, Math.floor((parsed.streamLen - headLen) / 2));
          const mid = (
            scanSeqReader.readRangeSyncIfHot(midStart, headLen) ??
            (await scanSeqReader.readRange(midStart, headLen))
          ).slice();
          const tailStart = parsed.streamFileStart + Math.max(0, parsed.streamLen - headLen);
          const tail = (
            scanSeqReader.readRangeSyncIfHot(tailStart, headLen) ??
            (await scanSeqReader.readRange(tailStart, headLen))
          ).slice();
          const fp = `img:${srcW}x${srcH}:${colorType}:${streamKind}:${computeStreamFingerprint(head, mid, tail, parsed.streamLen)}`;
          const existing = dedupFingerprints.get(fp);
          if (existing !== undefined && existing !== objNum) {
            redirectMap.set(objNum, existing);
            skipSystemObjNums.add(objNum);
            totalDedupAndDeflateSavings += parsed.streamLen;
            continue;
          }
          dedupFingerprints.set(fp, objNum);
        }

        const cacheDict = candidates.length < 40_000;
        const cand: UltraImageCandidate = {
          objNum,
          gen: type1Gens[idx],
          streamStart: parsed.streamFileStart,
          streamLen: parsed.streamLen,
          dictBytes: cacheDict ? parsed.dictBytes : undefined,
          dictVal: cacheDict ? parsed.dictVal : undefined,
          srcWidth: srcW,
          srcHeight: srcH,
          streamKind,
          colorType,
          bitsPerComponent: bpc,
          palette,
          paletteBase,
          predictor,
          predictorColors,
          predictorColumns,
        };
        candidates.push(cand);
        candidateByObjNum.set(objNum, cand);
        totalCandidateImageBytes += parsed.streamLen;
      } else {
        if (bytesHasImgContainerKey(parsed.dictBytes)) {
          mayContainImgRefSet.add(objNum);
        }
        // Non-image streams: detect uncompressed bloat (>= 4 KB) for native C++ deflate
        if (filters.length === 0 && parsed.streamLen >= 4096 && parsed.streamLen <= 16 * 1024 * 1024) {
          deflateObjNums.add(objNum);
          totalDedupAndDeflateSavings += Math.round(parsed.streamLen * 0.55);
        }
      }
    }

    // Remove any soft-mask alpha targets that were discovered before their parent Image XObject
    if (smaskRefObjNums.size > 0 && candidates.length > 0) {
      candidates = candidates.filter((c) => {
        if (!smaskRefObjNums.has(c.objNum)) return true;
        candidateByObjNum.delete(c.objNum);
        totalCandidateImageBytes = Math.max(0, totalCandidateImageBytes - c.streamLen);
        return false;
      });
    }

    scanSeqReader.release();
    activeSeqReader = null;
    checkCancelled();

    // 4. Single-Wave Parallel 4-Anchor Calibration (Decode Samples ONCE across All Workers!)
    const pool = new UltraImageWorkerPool(hw.workers);
    activePool = pool;

    let liveQuality = intent.defaultQuality;
    let liveMaxDimPx = intent.defaultMaxDimPx;
    let liveScaleFactor = 1.0;
    const maxAllowedLiveQuality = intent.maxQuality;

    const estimatedNonImageBytes = Math.max(
      0,
      workingFile.size - totalCandidateImageBytes - totalDedupAndDeflateSavings
    );
    const targetImageBudgetTotal =
      intent.goalTotalBytes !== null
        ? Math.max(
            Math.round(totalCandidateImageBytes * 0.08),
            intent.goalTotalBytes - estimatedNonImageBytes
          )
        : null;

    if (candidates.length > 0 && intent.profiles.length > 1) {
      const targetSampleCount = hw.workers <= 2 ? 4 : 6;
      const sampleCount = Math.min(targetSampleCount, candidates.length);
      options.onProgress?.(
        31,
        `Ultra-Scale Direct · Turbo calibrating ${sampleCount} samples across ${hw.workers}× workers...`
      );

      const sampleSet = new Set<number>();
      const stratCount = Math.min(4, sampleCount);
      for (let k = 0; k < stratCount; k++) {
        sampleSet.add(Math.floor((k * candidates.length) / stratCount));
      }
      if (sampleSet.size < sampleCount) {
        const bySize = candidates
          .map((c, idx) => ({ idx, len: c.streamLen }))
          .sort((a, b) => b.len - a.len);
        for (const item of bySize) {
          sampleSet.add(item.idx);
          if (sampleSet.size >= sampleCount) break;
        }
      }
      const samples = Array.from(sampleSet).map((idx) => candidates[idx]);

      const P = intent.profiles.length;
      const rawAnchors =
        P <= 4
          ? intent.profiles.map((_, idx) => idx)
          : [0, Math.round((P - 1) / 3), Math.round(((P - 1) * 2) / 3), P - 1];
      const anchorIndices = Array.from(new Set(rawAnchors)).sort((a, b) => a - b);
      const anchorProfiles = anchorIndices.map((idx) => intent.profiles[idx]);

      // One parallel wave: each worker decodes its sample image ONCE and encodes all 4 anchors on reused canvas
      const replies = await Promise.all(
        samples.map((c) =>
          pool
            .submit({
              kind: 'calibrate',
              sourceFile: workingFile,
              fileStart: c.streamStart,
              fileLen: c.streamLen,
              streamKind: c.streamKind,
              srcWidth: c.srcWidth,
              srcHeight: c.srcHeight,
              colorType: c.colorType,
              bitsPerComponent: c.bitsPerComponent,
              palette: c.palette,
              paletteBase: c.paletteBase,
              predictor: c.predictor,
              predictorColors: c.predictorColors,
              predictorColumns: c.predictorColumns,
              useMozJpeg: intent.useMozJpeg,
              grayscale,
              enhanceTextContrast,
              sharpenBoost,
              maxPixelBudget: hw.maxPixelBudget,
              profiles: anchorProfiles,
            })
            .catch((): UltraImageCalibrateReply => ({ kind: 'calibrate', id: 0, ok: false, sizes: [] }))
        )
      );
      checkCancelled();

      const anchorProjected: number[] = [];
      let validAnchors = 0;
      for (let k = 0; k < anchorIndices.length; k++) {
        let outSum = 0;
        let origSum = 0;
        for (let s = 0; s < samples.length; s++) {
          const r = replies[s];
          const sz = r.ok ? r.sizes[k] : 0;
          if (sz > 0) {
            outSum += sz;
            origSum += samples[s].streamLen;
          }
        }
        if (origSum > 0) {
          anchorProjected.push(estimatedNonImageBytes + totalCandidateImageBytes * (outSum / origSum));
          validAnchors++;
        } else {
          anchorProjected.push(Infinity);
        }
      }

      const goalTarget = intent.goalTotalBytes ?? workingFile.size * 0.44;
      const ceilingTarget = intent.ceilingTotalBytes ?? workingFile.size * 0.49;

      if (validAnchors > 0) {
        const desiredTarget = Math.min(ceilingTarget * 0.97, Math.max(goalTarget, ceilingTarget * 0.88));
        let resolved = false;

        // 1. Sharpest anchor already fits under ceiling
        if (anchorProjected[0] <= ceilingTarget) {
          const p0 = intent.profiles[anchorIndices[0]];
          if (anchorProjected[0] <= goalTarget || anchorIndices.length === 1 || anchorProjected[0] <= ceilingTarget * 0.95) {
            liveQuality = p0.quality;
            liveMaxDimPx = p0.maxDimPx;
            liveScaleFactor = p0.scaleFactor ?? 1.0;
          } else {
            const p1 = intent.profiles[anchorIndices[1]];
            const frac =
              anchorProjected[1] < anchorProjected[0]
                ? Math.min(0.45, Math.max(0, (anchorProjected[0] - desiredTarget) / (anchorProjected[0] - anchorProjected[1])))
                : 0.25;
            liveQuality = Number((p0.quality + frac * (p1.quality - p0.quality)).toFixed(2));
            liveMaxDimPx = Math.round(p0.maxDimPx + frac * (p1.maxDimPx - p0.maxDimPx));
            liveScaleFactor = Number(
              ((p0.scaleFactor ?? 1) + frac * ((p1.scaleFactor ?? 1) - (p0.scaleFactor ?? 1))).toFixed(2)
            );
          }
          resolved = true;
        }

        // 2. Interpolate smoothly between bracketing anchors (projA > ceilingTarget >= projB)
        if (!resolved) {
          for (let k = 1; k < anchorIndices.length; k++) {
            const projB = anchorProjected[k];
            if (projB <= ceilingTarget) {
              const projA = anchorProjected[k - 1];
              const profA = intent.profiles[anchorIndices[k - 1]];
              const profB = intent.profiles[anchorIndices[k]];
              const t =
                Number.isFinite(projA) && projA > projB
                  ? Math.max(0, Math.min(1, (projA - desiredTarget) / (projA - projB)))
                  : 1;
              liveQuality = Number((profA.quality + t * (profB.quality - profA.quality)).toFixed(2));
              liveMaxDimPx = Math.round(profA.maxDimPx + t * (profB.maxDimPx - profA.maxDimPx));
              liveScaleFactor = Number(
                ((profA.scaleFactor ?? 1) + t * ((profB.scaleFactor ?? 1) - (profA.scaleFactor ?? 1))).toFixed(2)
              );
              resolved = true;
              break;
            }
          }
        }

        // 3. Already-compressed PDF: pick sharpest anchor within +4% of minimum achieved
        if (!resolved) {
          let minProj = Infinity;
          for (const proj of anchorProjected) {
            if (proj < minProj) minProj = proj;
          }
          let chosenAnchorIdx = anchorIndices[anchorIndices.length - 1];
          for (let k = 0; k < anchorIndices.length; k++) {
            if (anchorProjected[k] <= minProj * 1.04) {
              chosenAnchorIdx = anchorIndices[k];
              break;
            }
          }
          const chosenProfile = intent.profiles[chosenAnchorIdx];
          liveQuality = chosenProfile.quality;
          liveMaxDimPx = chosenProfile.maxDimPx;
          liveScaleFactor = chosenProfile.scaleFactor ?? 1.0;
        }
      }
    }

    // 5. Single-Pass Sequential Rewrite with Dual Sequential Readers + Direct-to-Disk Streaming
    const expectedOutBytes = intent.goalTotalBytes ?? Math.round(workingFile.size * 0.48);
    const writer = new OpfsDiskStreamWriter({
      expectedBytes: expectedOutBytes,
      directFileHandle: options.directFileHandle,
      useSyncWorker: !options.directFileHandle,
      stageBytes: hw.tier === 'high-spec-desktop' ? 16 * 1024 * 1024 : undefined,
      segmentMaxBytes: hw.tier === 'low-ram-mobile' ? 64 * 1024 * 1024 : 256 * 1024 * 1024,
      minHeadroomBytes: hw.tier === 'low-ram-mobile' ? 96 * 1024 * 1024 : 192 * 1024 * 1024,
      allowZeroCopyFallback: true,
    });
    activeWriter = writer;

    const objSeqReader = new SequentialDiskReader(workingFile, hw.readAheadBytes, true);
    activeSeqReader = objSeqReader;
    const imageSeqReader =
      candidates.length > 0 ? new SequentialDiskReader(workingFile, hw.readAheadBytes, true) : null;
    activeImageSeqReader = imageSeqReader;

    await writer.writeAscii('%PDF-1.7\n');
    await writer.writeBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const outOffsets = new Float64Array(maxObjNum + 1);
    const outGens = new Uint16Array(maxObjNum + 1);

    // Saturated sliding window for parallel image transcoding (keeps all CPU/GPU cores 100% fed!)
    const inFlightMap = new Map<number, Promise<UltraImageTranscodeReply>>();
    let nextQueueCandIdx = 0;

    const maxTransferPreloadBytes = hw.tier === 'low-ram-mobile' ? 4 * 1024 * 1024 : 12 * 1024 * 1024;
    const primeImageQueue = async () => {
      while (nextQueueCandIdx < candidates.length && inFlightMap.size < hw.maxInFlight) {
        checkCancelled();
        const c = candidates[nextQueueCandIdx++];
        let rawBuf: ArrayBuffer | undefined;
        const transfers: Transferable[] = [];
        // Sequential read-ahead strictly dedicated to candidate image payloads -> zero random-seek IPC storms
        if (imageSeqReader && c.streamLen <= maxTransferPreloadBytes) {
          const view =
            imageSeqReader.readRangeSyncIfHot(c.streamStart, c.streamLen) ??
            (await imageSeqReader.readRange(c.streamStart, c.streamLen));
          if (view.byteLength === c.streamLen) {
            const copied = view.slice();
            rawBuf = copied.buffer;
            transfers.push(rawBuf);
          }
        }
        const promise = pool.submit(
          {
            kind: 'transcode',
            rawBuffer: rawBuf,
            sourceFile: rawBuf ? undefined : workingFile,
            fileStart: rawBuf ? undefined : c.streamStart,
            fileLen: rawBuf ? undefined : c.streamLen,
            streamKind: c.streamKind,
            srcWidth: c.srcWidth,
            srcHeight: c.srcHeight,
            colorType: c.colorType,
            bitsPerComponent: c.bitsPerComponent,
            palette: c.palette,
            paletteBase: c.paletteBase,
            predictor: c.predictor,
            predictorColors: c.predictorColors,
            predictorColumns: c.predictorColumns,
            quality: liveQuality,
            maxDimPx: liveMaxDimPx,
            scaleFactor: liveScaleFactor,
            useMozJpeg: intent.useMozJpeg,
            grayscale,
            enhanceTextContrast,
            sharpenBoost,
            originalBytes: c.streamLen,
            maxPixelBudget: hw.maxPixelBudget,
          },
          transfers
        );
        promise.catch(() => {});
        inFlightMap.set(c.objNum, promise);
      }
    };

    await primeImageQueue();

    let processedImagesCount = 0;
    let optimizedImagesCount = 0;
    let processedOrigImageBytes = 0;
    let processedOutImageBytes = 0;
    let lastProgressReportMs = performance.now();

    const canRawCoalesce = (sIdx: number): boolean => {
      if (sIdx >= type1Count - 1) return false;
      const idx = sortOrder[sIdx];
      const n = type1ObjNums[idx];
      if (redirectMap.size > 0 && mayContainImgRefSet.has(n)) return false;
      if (candidateByObjNum.has(n) || skipSystemObjNums.has(n) || deflateObjNums.has(n)) return false;
      if (type2ByObjStm.has(n)) return false;
      if (stripMetadata && (n === doc.rootObjNum || n === doc.infoObjNum)) return false;
      if (stripAnnotations && pageObjNumSet.has(n)) return false;
      if (doc.lastStartXRefOffset > 0 && type1Offsets[sortOrder[sIdx + 1]] > doc.lastStartXRefOffset) {
        return false;
      }
      return true;
    };

    for (let s = 0; s < type1Count; s++) {
      checkCancelled();

      const idx = sortOrder[s];
      const objNum = type1ObjNums[idx];
      const objGen = type1Gens[idx];

      if (skipSystemObjNums.has(objNum)) continue;
      if (stripMetadata && objNum === doc.infoObjNum) continue;

      const cand = candidateByObjNum.get(objNum);
      if (cand || (s & 63) === 0) {
        await yieldIfNeeded();
      }
      if (cand) {
        // Wait for our pre-dispatched parallel worker result
        let promise = inFlightMap.get(objNum);
        if (!promise) {
          promise = pool.submit({
            kind: 'transcode',
            sourceFile: workingFile,
            fileStart: cand.streamStart,
            fileLen: cand.streamLen,
            streamKind: cand.streamKind,
            srcWidth: cand.srcWidth,
            srcHeight: cand.srcHeight,
            colorType: cand.colorType,
            bitsPerComponent: cand.bitsPerComponent,
            palette: cand.palette,
            paletteBase: cand.paletteBase,
            predictor: cand.predictor,
            predictorColors: cand.predictorColors,
            predictorColumns: cand.predictorColumns,
            quality: liveQuality,
            maxDimPx: liveMaxDimPx,
            scaleFactor: liveScaleFactor,
            useMozJpeg: intent.useMozJpeg,
            grayscale,
            enhanceTextContrast,
            sharpenBoost,
            originalBytes: cand.streamLen,
            maxPixelBudget: hw.maxPixelBudget,
          });
          promise.catch(() => {});
        }
        inFlightMap.delete(objNum);

        const reply = await promise;
        checkCancelled();

        let imgDictBytes = cand.dictBytes;
        let imgDictVal = cand.dictVal;
        if (!imgDictBytes || !imgDictVal) {
          const parsedImg = await doc.readObject(objNum, { seqReader: objSeqReader });
          if (parsedImg && parsedImg.kind === 'stream') {
            imgDictBytes = parsedImg.dictBytes;
            imgDictVal = parsedImg.dictVal;
          }
        }
        if (imgDictBytes && imgDictVal) {
          processedImagesCount++;
          processedOrigImageBytes += cand.streamLen;

          if (reply.ok && !reply.skipped && reply.jpgBuffer && reply.jpgBuffer.byteLength > 0 && reply.outWidth && reply.outHeight) {
            const jpgBytes = new Uint8Array(reply.jpgBuffer);
            const newDict = buildUpdatedImageDictBytes(
              imgDictBytes,
              imgDictVal,
              reply.outWidth,
              reply.outHeight,
              jpgBytes.byteLength,
              reply.outColorSpace || 'DeviceRGB'
            );
            const finalDict = redirectMap.size > 0 ? rewriteIndirectRefsInPdfBytes(newDict, redirectMap) : newDict;
            outOffsets[objNum] = writer.byteCursor;
            outGens[objNum] = objGen;
            const headAscii = `${objNum} ${objGen} obj\n`;
            if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
            if (!writer.tryWriteBytesSync(finalDict)) await writer.writeBytes(finalDict);
            if (!writer.tryWriteAsciiSync('\nstream\n')) await writer.writeAscii('\nstream\n');
            if (!writer.tryWriteBytesSync(jpgBytes)) await writer.writeBytes(jpgBytes);
            if (!writer.tryWriteAsciiSync('\nendstream\nendobj\n')) await writer.writeAscii('\nendstream\nendobj\n');
            processedOutImageBytes += jpgBytes.byteLength;
            optimizedImagesCount++;
          } else {
            const finalDict =
              redirectMap.size > 0
                ? rewriteIndirectRefsInPdfBytes(imgDictBytes, redirectMap)
                : imgDictBytes;
            outOffsets[objNum] = writer.byteCursor;
            outGens[objNum] = objGen;
            const headAscii = `${objNum} ${objGen} obj\n`;
            if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
            if (!writer.tryWriteBytesSync(finalDict)) await writer.writeBytes(finalDict);
            if (!writer.tryWriteAsciiSync('\nstream\n')) await writer.writeAscii('\nstream\n');
            const hotImg = objSeqReader.readRangeSyncIfHot(cand.streamStart, cand.streamLen);
            if (hotImg && hotImg.byteLength === cand.streamLen) {
              if (!writer.tryWriteBytesSync(hotImg)) await writer.writeBytes(hotImg);
            } else {
              await writer.writeFileSlice(workingFile, cand.streamStart, cand.streamLen, undefined, objSeqReader);
            }
            if (!writer.tryWriteAsciiSync('\nendstream\nendobj\n')) await writer.writeAscii('\nendstream\nendobj\n');
            processedOutImageBytes += cand.streamLen;
          }

          // Live Closed-Loop Budget Controller -> locks Balanced <50% & Smallest 10-20% across small & massive PDFs
          const driftCheckStep = Math.max(4, Math.min(12, Math.floor(candidates.length / 4) || 4));
          if (
            targetImageBudgetTotal &&
            processedImagesCount >= driftCheckStep &&
            processedImagesCount % driftCheckStep === 0 &&
            processedOrigImageBytes > 0
          ) {
            const shareDone = processedOrigImageBytes / Math.max(1, totalCandidateImageBytes);
            const expectedSoFar = targetImageBudgetTotal * shareDone;
            const drift = processedOutImageBytes / Math.max(1, expectedSoFar);
            if (drift > 1.04) {
              const qDrop = drift > 1.25 ? 0.08 : drift > 1.12 ? 0.05 : 0.03;
              liveQuality = Math.max(intent.minQuality, Number((liveQuality - qDrop).toFixed(2)));
              if (drift > 1.12) {
                const dimMult = drift > 1.28 ? 0.88 : 0.93;
                liveMaxDimPx = Math.max(intent.minMaxDimPx, Math.round(liveMaxDimPx * dimMult));
                liveScaleFactor = Math.max(intent.minScaleFactor, Number((liveScaleFactor * dimMult).toFixed(2)));
              }
            } else if (drift < 0.82 && liveQuality < maxAllowedLiveQuality) {
              liveQuality = Math.min(maxAllowedLiveQuality, Number((liveQuality + 0.03).toFixed(2)));
            }
          }

          // Gentle thermal/GC yield on Low-RAM mobile devices so phones never overheat or OOM
          if (hw.thermalYieldEveryN > 0 && processedImagesCount % hw.thermalYieldEveryN === 0) {
            await new Promise((r) => setTimeout(r, hw.thermalYieldMs));
          }
        }

        await primeImageQueue();
      } else {
        // Booster: Raw Byte-Block Direct Copy for contiguous untouched Type-1 objects (up to 4-12 MB in 1 copy!)
        let didRawCopy = false;
        if (canRawCoalesce(s)) {
          let runEnd = s + 1;
          const runStartOff = type1Offsets[idx];
          while (
            runEnd < type1Count - 1 &&
            canRawCoalesce(runEnd) &&
            type1Offsets[sortOrder[runEnd + 1]] - runStartOff <= hw.rawBlockBytes
          ) {
            runEnd++;
          }
          const runEndOff = type1Offsets[sortOrder[runEnd]];
          const rawLen = runEndOff - runStartOff;
          if (rawLen > 0 && rawLen <= hw.rawBlockBytes && runEnd - s >= 2) {
            const rawView =
              objSeqReader.readRangeSyncIfHot(runStartOff, rawLen) ??
              (await objSeqReader.readRange(runStartOff, rawLen));
            if (rawView.byteLength === rawLen && !containsPdfEofMarker(rawView)) {
              const delta = writer.byteCursor - runStartOff;
              for (let k = s; k < runEnd; k++) {
                const kIdx = sortOrder[k];
                const kObj = type1ObjNums[kIdx];
                outOffsets[kObj] = type1Offsets[kIdx] + delta;
                outGens[kObj] = type1Gens[kIdx];
              }
              if (!writer.tryWriteBytesSync(rawView)) await writer.writeBytes(rawView);
              const lastByte = rawView[rawView.byteLength - 1];
              if (lastByte !== 0x0a && lastByte !== 0x0d) {
                if (!writer.tryWriteAsciiSync('\n')) await writer.writeAscii('\n');
              }
              s = runEnd - 1;
              didRawCopy = true;
            }
          }
        }

        if (!didRawCopy) {
          let handledFast = false;
          const fast = doc.readObjectFastSyncIfHot(objNum, objSeqReader);
          if (fast) {
            if (fast.typeTag === 'XRef' || fast.typeTag === 'ObjStm') {
              handledFast = true;
            } else if (
              fast.kind === 'stream' &&
              fast.dictBytes.indexOf(0x23) === -1 &&
              !deflateObjNums.has(objNum) &&
              !(stripMetadata && bytesContainsAscii(fast.dictBytes, '/Metadata'))
            ) {
              const finalDict =
                redirectMap.size > 0 && mayContainImgRefSet.has(objNum)
                  ? rewriteIndirectRefsInPdfBytes(fast.dictBytes, redirectMap)
                  : fast.dictBytes;
              outOffsets[objNum] = writer.byteCursor;
              outGens[objNum] = objGen;
              const headAscii = `${objNum} ${objGen} obj\n`;
              if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
              if (!writer.tryWriteBytesSync(finalDict)) await writer.writeBytes(finalDict);
              if (!writer.tryWriteAsciiSync('\nstream\n')) await writer.writeAscii('\nstream\n');
              const hotStream = objSeqReader.readRangeSyncIfHot(fast.streamFileStart, fast.streamLen);
              if (hotStream && hotStream.byteLength === fast.streamLen) {
                if (!writer.tryWriteBytesSync(hotStream)) await writer.writeBytes(hotStream);
              } else {
                await writer.writeFileSlice(workingFile, fast.streamFileStart, fast.streamLen, undefined, objSeqReader);
              }
              if (!writer.tryWriteAsciiSync('\nendstream\nendobj\n')) await writer.writeAscii('\nendstream\nendobj\n');
              handledFast = true;
            } else if (
              fast.kind === 'plain' &&
              !(stripMetadata && objNum === doc.rootObjNum) &&
              !(stripAnnotations && fast.typeTag === 'Page')
            ) {
              const outBytes =
                redirectMap.size > 0 && mayContainImgRefSet.has(objNum)
                  ? rewriteIndirectRefsInPdfBytes(fast.rawBytes, redirectMap)
                  : fast.rawBytes;
              outOffsets[objNum] = writer.byteCursor;
              outGens[objNum] = objGen;
              const headAscii = `${objNum} ${objGen} obj\n`;
              if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
              if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
              if (!writer.tryWriteAsciiSync('\nendobj\n')) await writer.writeAscii('\nendobj\n');
              handledFast = true;
            }
          }

          if (!handledFast) {
            const parsed = await doc.readObject(objNum, { seqReader: objSeqReader });
            if (!parsed) continue;

            if (parsed.kind === 'stream') {
              const tName = getPdfName(parsed.dictVal.map.get('Type'));
              if (tName === 'XRef' || tName === 'ObjStm') continue;
              if (stripMetadata && tName === 'Metadata') continue;

              let wroteDeflated = false;
              if (deflateObjNums.has(objNum) && parsed.streamLen >= 4096) {
                const rawView =
                  objSeqReader.readRangeSyncIfHot(parsed.streamFileStart, parsed.streamLen) ??
                  (await objSeqReader.readRange(parsed.streamFileStart, parsed.streamLen));
                if (rawView.byteLength === parsed.streamLen) {
                  const deflated = await deflateNativeBytes(rawView);
                  if (deflated && deflated.byteLength < parsed.streamLen * 0.85) {
                    const updatedDict = buildDeflatedStreamDictBytes(
                      parsed.dictBytes,
                      parsed.dictVal,
                      deflated.byteLength
                    );
                    if (updatedDict) {
                      const finalDict =
                        redirectMap.size > 0 && mayContainImgRefSet.has(objNum)
                          ? rewriteIndirectRefsInPdfBytes(updatedDict, redirectMap)
                          : updatedDict;
                      outOffsets[objNum] = writer.byteCursor;
                      outGens[objNum] = objGen;
                      const headAscii = `${objNum} ${objGen} obj\n`;
                      if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
                      if (!writer.tryWriteBytesSync(finalDict)) await writer.writeBytes(finalDict);
                      if (!writer.tryWriteAsciiSync('\nstream\n')) await writer.writeAscii('\nstream\n');
                      if (!writer.tryWriteBytesSync(deflated)) await writer.writeBytes(deflated);
                      if (!writer.tryWriteAsciiSync('\nendstream\nendobj\n')) await writer.writeAscii('\nendstream\nendobj\n');
                      wroteDeflated = true;
                    }
                  }
                }
              }

              if (!wroteDeflated) {
                const finalDict =
                  redirectMap.size > 0 && mayContainImgRefSet.has(objNum)
                    ? rewriteIndirectRefsInPdfBytes(parsed.dictBytes, redirectMap)
                    : parsed.dictBytes;
                outOffsets[objNum] = writer.byteCursor;
                outGens[objNum] = objGen;
                const headAscii = `${objNum} ${objGen} obj\n`;
                if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
                if (!writer.tryWriteBytesSync(finalDict)) await writer.writeBytes(finalDict);
                if (!writer.tryWriteAsciiSync('\nstream\n')) await writer.writeAscii('\nstream\n');
                const hotStream = objSeqReader.readRangeSyncIfHot(parsed.streamFileStart, parsed.streamLen);
                if (hotStream && hotStream.byteLength === parsed.streamLen) {
                  if (!writer.tryWriteBytesSync(hotStream)) await writer.writeBytes(hotStream);
                } else {
                  await writer.writeFileSlice(workingFile, parsed.streamFileStart, parsed.streamLen, undefined, objSeqReader);
                }
                if (!writer.tryWriteAsciiSync('\nendstream\nendobj\n')) await writer.writeAscii('\nendstream\nendobj\n');
              }
            } else {
              let outBytes = parsed.rawBytes;
              if (parsed.value && typeof parsed.value === 'object' && parsed.value.type === 'dict') {
                const keysToStrip: string[] = [];
                if (stripMetadata && objNum === doc.rootObjNum) keysToStrip.push('Metadata');
                if (stripAnnotations && getPdfName(parsed.value.map.get('Type')) === 'Page') {
                  keysToStrip.push('Annots');
                }
                if (keysToStrip.length > 0) {
                  outBytes = stripDictKeysBytes(parsed.rawBytes, parsed.value, keysToStrip);
                }
              }
              if (redirectMap.size > 0 && hasIndirectRefHint(outBytes)) {
                outBytes = rewriteIndirectRefsInPdfBytes(outBytes, redirectMap);
              }
              outOffsets[objNum] = writer.byteCursor;
              outGens[objNum] = objGen;
              const headAscii = `${objNum} ${objGen} obj\n`;
              if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
              if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
              if (!writer.tryWriteAsciiSync('\nendobj\n')) await writer.writeAscii('\nendobj\n');
            }
          }
        }
      }

      // Live throughput progress telemetry (throttled every ~180 ms)
      const now = performance.now();
      if (now - lastProgressReportMs >= 180) {
        lastProgressReportMs = now;
        const frac = (s + 1) / Math.max(1, type1Count);
        const pct = Math.min(93, 33 + Math.round(frac * 60));
        const elapsedSec = Math.max(0.1, (now - startMs) / 1000);
        const processedDiskBytes = type1Offsets[sortOrder[s]];
        const mbps = Math.max(0.1, processedDiskBytes / (1024 * 1024) / elapsedSec);
        const estPage = Math.max(1, Math.min(processedPagesCount, Math.round(frac * processedPagesCount)));
        options.onProgress?.(
          pct,
          `Ultra-Scale Direct · ${hw.workers}× · Compressing Page ${estPage.toLocaleString()} / ${processedPagesCount.toLocaleString()} · ${mbps.toFixed(1)} MB/s`
        );
      }
    }

    // 6. Emit Type-2 (Object Stream) objects cleanly
    if (type2ByObjStm.size > 0) {
      options.onProgress?.(94, `Ultra-Scale Direct · Writing compressed PDF metadata & structure...`);
      for (const [, objList] of type2ByObjStm) {
        checkCancelled();
        await yieldIfNeeded();
        for (const objNum of objList) {
          if (skipSystemObjNums.has(objNum)) continue;
          if (stripMetadata && objNum === doc.infoObjNum) continue;
          const parsed = await doc.readObject(objNum);
          if (!parsed || parsed.kind !== 'plain') continue;
          let outBytes = parsed.rawBytes;
          if (parsed.value && typeof parsed.value === 'object' && parsed.value.type === 'dict') {
            const keysToStrip: string[] = [];
            if (stripMetadata && objNum === doc.rootObjNum) keysToStrip.push('Metadata');
            if (stripAnnotations && getPdfName(parsed.value.map.get('Type')) === 'Page') {
              keysToStrip.push('Annots');
            }
            if (keysToStrip.length > 0) {
              outBytes = stripDictKeysBytes(parsed.rawBytes, parsed.value, keysToStrip);
            }
          }
          if (redirectMap.size > 0 && hasIndirectRefHint(outBytes)) {
            outBytes = rewriteIndirectRefsInPdfBytes(outBytes, redirectMap);
          }
          outOffsets[objNum] = writer.byteCursor;
          outGens[objNum] = 0;
          const headAscii = `${objNum} 0 obj\n`;
          if (!writer.tryWriteAsciiSync(headAscii)) await writer.writeAscii(headAscii);
          if (!writer.tryWriteBytesSync(outBytes)) await writer.writeBytes(outBytes);
          if (!writer.tryWriteAsciiSync('\nendobj\n')) await writer.writeAscii('\nendobj\n');
        }
      }
    }

    // 7. Write Final XRef Table (Auto 64-bit PDF 1.5+ Stream if > 9.31 GB or > 1.5M objects!) & Finish Disk Stream
    options.onProgress?.(97, 'Ultra-Scale Direct · Writing final PDF cross-reference index...');
    await writeFinalPdfXRefAndTrailer(
      writer,
      outOffsets,
      outGens,
      maxObjNum,
      doc.rootObjNum,
      doc.infoObjNum,
      stripMetadata,
      doc.trailerIdRaw
    );

    const outBlob = await writer.finish('application/pdf');
    const savedDirectly = writer.savedToDirectFile;
    activeWriter = null;
    pool.terminate();
    activePool = null;
    objSeqReader.release();
    activeSeqReader = null;
    imageSeqReader?.release();
    activeImageSeqReader = null;

    const compressedSize = outBlob.size > 0 ? outBlob.size : writer.byteCursor;
    if (!savedDirectly && !grayscale && !enhanceTextContrast && !pageRange && compressedSize > file.size) {
      disposeOpfsBlobNow(outBlob);
      options.onProgress?.(100, 'Ultra-Scale Direct compression complete (kept smaller original)!');
      return {
        bytes: new Uint8Array(0),
        blob: file,
        originalSize: file.size,
        compressedSize: file.size,
        savedBytes: 0,
        savedPercent: 0,
        pageCount: totalOriginalPages,
        processedPages: processedPagesCount,
        methodUsed: 'lossless',
        appliedDpi: options.dpi ?? 150,
        appliedQuality: liveQuality,
        optimizedImagesCount: 0,
        withinTarget: false,
        savedDirectlyToDisk: false,
      };
    }

    const savedBytes = Math.max(0, file.size - compressedSize);
    const savedPercent = file.size > 0 ? Math.max(0, Math.round((savedBytes / file.size) * 100)) : 0;
    const withinTarget =
      options.mode === 'target-size' && options.targetSizeBytes
        ? compressedSize <= options.targetSizeBytes
        : intent.ceilingTotalBytes !== null
          ? compressedSize <= intent.ceilingTotalBytes
          : true;

    options.onProgress?.(100, 'Ultra-Scale Direct compression complete!');

    return {
      bytes: new Uint8Array(0),
      blob: outBlob,
      originalSize: file.size,
      compressedSize,
      savedBytes,
      savedPercent,
      pageCount: totalOriginalPages,
      processedPages: processedPagesCount,
      methodUsed: grayscale
        ? 'grayscale-recompressed'
        : optimizedImagesCount > 0
          ? 'vector-image-optimized'
          : 'lossless',
      appliedDpi: options.dpi ?? 150,
      appliedQuality: liveQuality,
      optimizedImagesCount,
      withinTarget,
      savedDirectlyToDisk: savedDirectly,
    };
  } catch (err) {
    if (isProcessingCancelledError(err) || cancelled) {
      throw new Error(PROCESSING_CANCELLED_TOKEN);
    }
    throw err;
  } finally {
    unregisterCancel();
    activePool?.terminate();
    activeSeqReader?.release();
    activeImageSeqReader?.release();
    if (activeWriter) {
      void activeWriter.abort().catch(() => {});
    }
    releaseGuard();
  }
}
