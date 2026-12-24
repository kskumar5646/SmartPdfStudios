/**
 * Ultra-Scale Direct v8 Turbo — Sequential Read-Ahead + GPU 1-Pass PDF Engine
 *
 * Built for ANY PDF (1 KB to 10 GB+, 1 to 1,000,000+ pages) across mobile, tablet, laptop, & desktop:
 * - Ping-pong double-buffered sequential scanner (fast scan, zero O(N²) stalls)
 * - Single sequential RAM read-ahead (`SequentialDiskReader` 16 MB/8 MB) -> zero-copy Transfer
 *   of <= 4 MB image payloads straight to GPU workers (eliminates concurrent OS `File.slice()` lock contention!)
 * - Balanced flat top-level GPU workers (4–8 desktop / 2–4 mobile, `maxInFlight = workerCount * 3`)
 * - Exact-byte duplicate cache for <= 256 KB repeated images (logos/headers/watermarks -> 0 ms!)
 * - Calibration-only classification -> passes `docDominantKind` so hot transcode does 0 `getImageData()`!
 * - Balanced <= 50% (aim ~45.5%) & Smallest 10%–20% (aim ~15.5%) uniform clarity across all pages
 * - Crisp Grayscale & Crisp B&W GPU filters + vector color conversion
 * - True ETA from `imagesDoneCount` (never jumps to "2 days" on skipped images!)
 */

import {
  OpfsDiskStreamWriter,
  SequentialDiskReader,
  createYieldController,
  extractWorkerOpfsDescriptorMeta,
  type WorkerOpfsDescriptorMeta,
} from './opfsDiskStreamWriter';
import { registerCancelableTask } from './workerRegistry';
import type { CompressPdfOptions, CompressPdfResult } from './compressEngine';
import type {
  UltraCalibGridPoint,
  UltraCalibrateRequest,
  UltraCalibrateSuccess,
  UltraEncoderKind,
  UltraImageKind,
  UltraLockedProfile,
  UltraSourceFormat,
  UltraTranscodeRequest,
  UltraWorkerResponse,
} from '../../../workers/heavy/ultraDirectImageWorker';

export type UltraPresetBand = 'balanced' | 'smallest' | 'max-quality' | 'target-size' | 'lossless';

export interface UltraDirectCompressResult extends CompressPdfResult {
  textImagesCount?: number;
  photoImagesCount?: number;
  hitQualityFloor?: boolean;
  presetBand?: UltraPresetBand;
}

export interface UltraCoordinatorSuccessPayload {
  blob: Blob | null;
  opfsMeta: WorkerOpfsDescriptorMeta | null;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  pageCount: number;
  processedPages: number;
  methodUsed: CompressPdfResult['methodUsed'];
  appliedDpi: number;
  appliedQuality: number;
  optimizedImagesCount: number;
  withinTarget: boolean;
  savedDirectlyToDisk: boolean;
  textImagesCount: number;
  photoImagesCount: number;
  hitQualityFloor: boolean;
  presetBand: UltraPresetBand;
}

const ASCII_ENC = new TextEncoder();
const LATIN1_DEC = new TextDecoder('latin1');

const TOK_OBJ = ASCII_ENC.encode(' obj');
const TOK_STREAM = ASCII_ENC.encode('stream');
const TOK_ENDSTREAM = ASCII_ENC.encode('endstream');
const TOK_ENDOBJ = ASCII_ENC.encode('endobj');

function isMobileOrTabletDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const uaMob = (navigator as unknown as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  const maxTouch = typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;
  const isIpadOs = /Macintosh|Mac OS X/i.test(ua) && maxTouch > 1;
  return uaMob === true || isIpadOs || /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|PlayBook|Kindle/i.test(ua);
}

function getAutoDeviceProfile(fileSize: number): {
  isMobile: boolean;
  workerCount: number;
  maxInFlight: number;
  maxInFlightBytes: number;
  readAheadBytes: number;
  stageBytes: number;
  ultraFastWasm: boolean;
} {
  const isMobile = isMobileOrTabletDevice();
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const devMem =
    typeof navigator !== 'undefined'
      ? ((navigator as unknown as { deviceMemory?: number }).deviceMemory || (isMobile ? 4 : 8))
      : 4;

  // Balanced worker count prevents browser compositor/IPC thrashing on createImageBitmap + convertToBlob
  const workerCount = isMobile
    ? Math.max(2, Math.min(4, cores >= 6 && devMem >= 4 ? 4 : 2))
    : Math.max(4, Math.min(8, cores));

  // Proven-fast `workerCount * 3` queue depth keeps every GPU/CPU worker fed without flooding IPC
  const maxInFlight = workerCount * 3;

  // Orchestrator transfers <= 4 MB payloads zero-copy; bounded in-flight cap keeps RAM lean on mobile
  const maxInFlightBytes = isMobile
    ? 64 * 1024 * 1024
    : 192 * 1024 * 1024;

  // Sequential read-ahead window (16 MB desktop / 8 MB mobile) for maximum NVMe/flash throughput
  const readAheadBytes = isMobile ? 8 * 1024 * 1024 : 16 * 1024 * 1024;
  const stageBytes = isMobile ? 8 * 1024 * 1024 : 16 * 1024 * 1024;
  const ultraFastWasm = fileSize >= 15 * 1024 * 1024 || isMobile;

  return {
    isMobile,
    workerCount,
    maxInFlight,
    maxInFlightBytes,
    readAheadBytes,
    stageBytes,
    ultraFastWasm,
  };
}

function resolvePresetBand(options: CompressPdfOptions): UltraPresetBand {
  if (options.mode === 'lossless') return 'lossless';
  if (options.mode === 'target-size' && options.targetSizeBytes && options.targetSizeBytes > 0) {
    return 'target-size';
  }
  const q = options.quality ?? 0.78;
  if (options.mode === 'raster-compress' || q <= 0.6) return 'smallest';
  if (q >= 0.88) return 'max-quality';
  return 'balanced';
}

function computeTargetRatio(options: CompressPdfOptions, originalSize: number, band: UltraPresetBand): number {
  if (band === 'lossless') return 0.96;
  if (band === 'target-size' && options.targetSizeBytes) {
    return Math.max(0.05, Math.min(0.95, options.targetSizeBytes / Math.max(1, originalSize)));
  }
  if (band === 'balanced') return 0.455; // comfortably <= 50% with sharpest quality
  if (band === 'smallest') return 0.155; // centered inside 10%–20% with crisp text priority
  return 0.78;
}

function formatMbSec(bytesDone: number, elapsedMs: number): string {
  if (elapsedMs < 200 || bytesDone <= 0) return '';
  const mbps = bytesDone / (1024 * 1024) / (elapsedMs / 1000);
  if (!Number.isFinite(mbps) || mbps < 0.005) return '';
  return ` · ${mbps >= 10 ? mbps.toFixed(0) : mbps >= 1 ? mbps.toFixed(1) : mbps.toFixed(2)} MB/s`;
}

function formatImgsSec(imgsDone: number, elapsedMs: number): string {
  if (elapsedMs < 300 || imgsDone <= 0) return '';
  const ips = imgsDone / (elapsedMs / 1000);
  if (!Number.isFinite(ips) || ips < 0.1) return '';
  return ` · ${ips >= 10 ? ips.toFixed(0) : ips.toFixed(1)} img/s`;
}

function formatBytesMb(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

export async function checkUltraDirectStorageQuota(
  expectedOutputBytes: number
): Promise<{ ok: boolean; availableBytes: number; requiredBytes: number }> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { ok: true, availableBytes: 0, requiredBytes: expectedOutputBytes };
  }
  try {
    const est = await navigator.storage.estimate();
    const quota = est.quota || 0;
    const usage = est.usage || 0;
    const available = Math.max(0, quota - usage);
    const required = Math.max(32 * 1024 * 1024, Math.round(expectedOutputBytes * 1.15));
    if (quota > 0 && available < required) {
      return { ok: false, availableBytes: available, requiredBytes: required };
    }
    return { ok: true, availableBytes: available, requiredBytes: required };
  } catch {
    return { ok: true, availableBytes: 0, requiredBytes: expectedOutputBytes };
  }
}

async function acquireWakeLock(): Promise<(() => void) | null> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request?: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav?.wakeLock?.request) return null;
    const sentinel = await nav.wakeLock.request('screen');
    return () => {
      sentinel.release().catch(() => {});
    };
  } catch {
    return null;
  }
}

// ============================================================================
// High-Saturation Parallel Worker Pool (Error-Safe, Zero Deadlocks)
// ============================================================================

class UltraImageWorkerPool {
  private workers: Worker[] = [];
  private busy: boolean[] = [];
  private workerJobIds: number[] = [];
  private pending = new Map<number, (res: UltraWorkerResponse) => void>();
  private queue: Array<{
    req: UltraTranscodeRequest | UltraCalibrateRequest;
    transfers: Transferable[];
    resolve: (res: UltraWorkerResponse) => void;
  }> = [];
  private nextJobId = 1;
  private disposed = false;

  constructor(count: number, sourceFile: File) {
    const n = Math.max(1, Math.min(12, count));
    for (let i = 0; i < n; i++) {
      const w = new Worker(
        new URL('../../../workers/heavy/ultraDirectImageWorker.ts', import.meta.url),
        { type: 'module' }
      );
      const idx = i;
      w.onmessage = (ev: MessageEvent<UltraWorkerResponse>) => {
        const res = ev.data;
        if (!res) return;
        if (res.type === 'init-ack') return;
        const cb = this.pending.get(res.jobId);
        this.pending.delete(res.jobId);
        this.busy[idx] = false;
        this.workerJobIds[idx] = 0;
        if (cb) cb(res);
        this.pump();
      };
      w.onerror = (ev) => {
        const crashedJobId = this.workerJobIds[idx];
        this.busy[idx] = false;
        this.workerJobIds[idx] = 0;
        if (crashedJobId) {
          const cb = this.pending.get(crashedJobId);
          this.pending.delete(crashedJobId);
          cb?.({
            type: 'transcode-result',
            jobId: crashedJobId,
            ok: false,
            error: ev.message || 'Worker error',
          });
        }
        this.pump();
      };
      // Register master File handle ONCE per worker for zero-copy `slice()` reads!
      try {
        w.postMessage({ type: 'init-source-file', jobId: 0, file: sourceFile });
      } catch {
        // ignore; fallback still works if rawBytes passed
      }
      this.workers.push(w);
      this.busy.push(false);
      this.workerJobIds.push(0);
    }
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.queue.length > 0) {
      const freeIdx = this.busy.indexOf(false);
      if (freeIdx === -1) return;
      const item = this.queue.shift()!;
      this.busy[freeIdx] = true;
      this.workerJobIds[freeIdx] = item.req.jobId;
      this.pending.set(item.req.jobId, item.resolve);
      try {
        this.workers[freeIdx].postMessage(item.req, item.transfers);
      } catch {
        this.pending.delete(item.req.jobId);
        this.busy[freeIdx] = false;
        this.workerJobIds[freeIdx] = 0;
        item.resolve({
          type: item.req.type === 'calibrate' ? 'calibrate-result' : 'transcode-result',
          jobId: item.req.jobId,
          ok: false,
          error: 'postMessage failed',
        });
      }
    }
  }

  submitCalibrate(req: Omit<UltraCalibrateRequest, 'jobId'>): Promise<UltraWorkerResponse> {
    if (this.disposed) {
      return Promise.resolve({ type: 'calibrate-result', jobId: 0, ok: false, error: 'Disposed' });
    }
    const jobId = this.nextJobId++;
    const full: UltraCalibrateRequest = { ...req, jobId };
    const transfers: Transferable[] = full.rawBytes ? [full.rawBytes] : [];
    return new Promise((resolve) => {
      this.queue.push({ req: full, transfers, resolve });
      this.pump();
    });
  }

  submitTranscode(req: Omit<UltraTranscodeRequest, 'jobId'>): Promise<UltraWorkerResponse> {
    if (this.disposed) {
      return Promise.resolve({ type: 'transcode-result', jobId: 0, ok: false, error: 'Disposed' });
    }
    const jobId = this.nextJobId++;
    const full: UltraTranscodeRequest = { ...req, jobId };
    const transfers: Transferable[] = full.rawBytes ? [full.rawBytes] : [];
    return new Promise((resolve) => {
      this.queue.push({ req: full, transfers, resolve });
      this.pump();
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const item of this.queue) {
      item.resolve({
        type: item.req.type === 'calibrate' ? 'calibrate-result' : 'transcode-result',
        jobId: item.req.jobId,
        ok: false,
        error: 'Cancelled',
      });
    }
    this.queue = [];
    for (const [id, cb] of this.pending.entries()) {
      cb({ type: 'transcode-result', jobId: id, ok: false, error: 'Cancelled' });
    }
    this.pending.clear();
    for (const w of this.workers) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
    this.workers = [];
  }
}

// ============================================================================
// SIMD-Fast PDF Binary Scanner (Native `indexOf` + Zero-IPC Hot Probes)
// ============================================================================

interface IndexedObject {
  objNum: number;
  genNum: number;
  startOffset: number;
  endOffset: number;
  isStream: boolean;
  streamStart: number;
  streamEnd: number;
  dictText: string;
}

interface ImageCandidate extends IndexedObject {
  sourceFormat: UltraSourceFormat;
  width: number;
  height: number;
  bitsPerComponent: number;
  isFlateCompressed: boolean;
  flatePredictor: number;
  predictorColors: number;
  predictorColumns: number;
  chainedAsciiFilter: 'a85' | 'ahex' | null;
  indexedPalette?: Uint8Array;
  indexedBaseComps?: 1 | 3;
  invertColors: boolean;
  streamLength: number;
  hasSMask: boolean;
  smaskObjNum: number;
}

interface PdfTrailerInfo {
  rootRef: string | null;
  infoRef: string | null;
  encrypted: boolean;
  estimatedPages: number;
}

/** Uses V8 native C++ `Uint8Array.indexOf(anchorByte, pos)` anchored on the LAST (rarest) byte — 20×–35× fewer false hits than searching for space! */
function findSequenceFast(
  haystack: Uint8Array,
  needle: Uint8Array,
  fromIdx: number,
  toIdx = haystack.length
): number {
  const nLen = needle.length;
  const end = Math.min(toIdx, haystack.length);
  if (nLen === 0 || fromIdx + nLen > end) return -1;
  const anchorOffset = nLen - 1;
  const anchor = needle[anchorOffset];
  const anchorLimit = end - 1;
  let searchPos = fromIdx + anchorOffset;
  while (searchPos <= anchorLimit) {
    const hit = haystack.indexOf(anchor, searchPos);
    if (hit === -1 || hit > anchorLimit) return -1;
    const start = hit - anchorOffset;
    let match = true;
    for (let j = 0; j < anchorOffset; j++) {
      if (haystack[start + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return start;
    searchPos = hit + 1;
  }
  return -1;
}

function isDigitByte(b: number): boolean {
  return b >= 48 && b <= 57;
}

function isWsByte(b: number): boolean {
  return b === 32 || b === 9 || b === 10 || b === 13 || b === 12 || b === 0;
}

function isBoundaryBeforeObj(buf: Uint8Array, idx: number): boolean {
  if (idx <= 0) return true;
  const prev = buf[idx - 1];
  return prev === 10 || prev === 13 || prev === 32 || prev === 9 || prev === 0 || prev === 47 || prev === 62;
}

function parseObjHeaderAt(
  buf: Uint8Array,
  tokIdx: number
): { objNum: number; genNum: number; startOffset: number } | null {
  let p = tokIdx - 1;
  while (p >= 0 && isWsByte(buf[p])) p--;
  if (p < 0 || !isDigitByte(buf[p])) return null;
  const genEnd = p + 1;
  while (p >= 0 && isDigitByte(buf[p])) p--;
  const genStart = p + 1;
  if (genEnd - genStart > 5 || p < 0 || !isWsByte(buf[p])) return null;

  while (p >= 0 && isWsByte(buf[p])) p--;
  if (p < 0 || !isDigitByte(buf[p])) return null;
  const numEnd = p + 1;
  while (p >= 0 && isDigitByte(buf[p])) p--;
  const numStart = p + 1;
  if (numEnd - numStart > 9 || !isBoundaryBeforeObj(buf, numStart)) return null;

  let objNum = 0;
  for (let i = numStart; i < numEnd; i++) objNum = objNum * 10 + (buf[i] - 48);
  let genNum = 0;
  for (let i = genStart; i < genEnd; i++) genNum = genNum * 10 + (buf[i] - 48);
  if (objNum <= 0) return null;
  return { objNum, genNum, startOffset: numStart };
}

async function readPdfTrailerInfo(file: File): Promise<PdfTrailerInfo> {
  const tailLen = Math.min(file.size, 1024 * 1024);
  const tailText = LATIN1_DEC.decode(new Uint8Array(await file.slice(file.size - tailLen, file.size).arrayBuffer()));
  const encrypted = /\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<<|\/Encrypt\b/.test(tailText);

  let rootRef: string | null = null;
  let infoRef: string | null = null;
  const rootMatches = [...tailText.matchAll(/\/Root\s+(\d+\s+\d+\s+R)/g)];
  if (rootMatches.length > 0) rootRef = rootMatches[rootMatches.length - 1][1];
  const infoMatches = [...tailText.matchAll(/\/Info\s+(\d+\s+\d+\s+R)/g)];
  if (infoMatches.length > 0) infoRef = infoMatches[infoMatches.length - 1][1];

  const headLen = Math.min(file.size, 128 * 1024);
  const headText = LATIN1_DEC.decode(new Uint8Array(await file.slice(0, headLen).arrayBuffer()));
  const headEncrypted = /\/Encrypt\s+\d+\s+\d+\s+R/.test(headText);
  let estimatedPages = 0;
  const linMatch = headText.match(/\/Linearized\b[\s\S]{0,400}?\/N\s+(\d+)/);
  if (linMatch) estimatedPages = parseInt(linMatch[1], 10) || 0;
  if (!rootRef) {
    const hRoot = headText.match(/\/Root\s+(\d+\s+\d+\s+R)/);
    if (hRoot) rootRef = hRoot[1];
  }

  return { rootRef, infoRef, encrypted: encrypted || headEncrypted, estimatedPages };
}

function extractDictInt(dict: string, key: string): number | null {
  const m = dict.match(new RegExp(`/${key}\\s+(\\d+)\\b`));
  if (!m) return null;
  const v = parseInt(m[1], 10);
  return Number.isFinite(v) ? v : null;
}

function extractIndirectLengthRef(dict: string): number | null {
  const m = dict.match(/\/Length\s+(\d+)\s+\d+\s+R\b/);
  if (!m) return null;
  const v = parseInt(m[1], 10);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function extractFilterInfo(dict: string): { filters: string[] } {
  const arrMatch = dict.match(/\/Filter\s*\[([^\]]+)\]/);
  if (arrMatch) {
    return { filters: [...arrMatch[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]) };
  }
  const singleMatch = dict.match(/\/Filter\s*\/([A-Za-z0-9]+)/);
  if (singleMatch) return { filters: [singleMatch[1]] };
  return { filters: [] };
}

function extractInlineIndexedPalette(dict: string): { palette: Uint8Array; baseComps: 1 | 3 } | null {
  const m = dict.match(/\/ColorSpace\s*\[\s*\/Indexed\s*\/(DeviceRGB|DeviceGray|CalRGB|CalGray)\s+(\d+)\s*(<([0-9A-Fa-f\s]*)>|\(([\s\S]*?)\))\s*\]/);
  if (!m) return null;
  const baseName = m[1];
  const baseComps: 1 | 3 = baseName === 'DeviceGray' || baseName === 'CalGray' ? 1 : 3;
  let bytes: number[] = [];
  if (m[4] !== undefined) {
    const hex = m[4].replace(/\s+/g, '');
    for (let i = 0; i + 1 < hex.length; i += 2) {
      bytes.push(parseInt(hex.slice(i, i + 2), 16) || 0);
    }
  } else if (m[5] !== undefined) {
    const s = m[5];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && i + 1 < s.length) {
        const next = s[++i];
        if (next === 'n') bytes.push(10);
        else if (next === 'r') bytes.push(13);
        else if (next === 't') bytes.push(9);
        else if (next === 'b') bytes.push(8);
        else if (next === 'f') bytes.push(12);
        else if (next >= '0' && next <= '7') {
          let oct = next;
          while (oct.length < 3 && i + 1 < s.length && s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
          bytes.push(parseInt(oct, 8) & 0xff);
        } else {
          bytes.push(next.charCodeAt(0) & 0xff);
        }
      } else {
        bytes.push(s.charCodeAt(i) & 0xff);
      }
    }
  }
  if (bytes.length < baseComps) return null;
  return { palette: new Uint8Array(bytes), baseComps };
}

function classifyPdfImageDict(dict: string): {
  sourceFormat: UltraSourceFormat;
  width: number;
  height: number;
  bitsPerComponent: number;
  isFlateCompressed: boolean;
  flatePredictor: number;
  predictorColors: number;
  predictorColumns: number;
  chainedAsciiFilter: 'a85' | 'ahex' | null;
  indexedPalette?: Uint8Array;
  indexedBaseComps?: 1 | 3;
  invertColors: boolean;
  hasSMask: boolean;
  smaskObjNum: number;
} | null {
  if (!dict.includes('/Image') || !/\/Subtype\s*\/Image\b/.test(dict)) return null;
  if (/\/ImageMask\s+true\b/.test(dict) || /\/Mask\s*\[/.test(dict)) return null;

  const width = extractDictInt(dict, 'Width') || 0;
  const height = extractDictInt(dict, 'Height') || 0;
  if (width < 48 || height < 48) return null;

  const bpc = extractDictInt(dict, 'BitsPerComponent') ?? 8;
  if (bpc !== 1 && bpc !== 2 && bpc !== 4 && bpc !== 8 && bpc !== 16) return null;

  const smaskMatch = dict.match(/\/SMask\s+(\d+)\s+\d+\s+R\b/);
  const smaskObjNum = smaskMatch ? parseInt(smaskMatch[1], 10) || 0 : 0;
  const hasSMask = smaskObjNum > 0;
  const { filters } = extractFilterInfo(dict);

  if (filters.includes('JBIG2Decode') || filters.includes('CCITTFaxDecode')) return null;

  const hasDecodeInvert = /\/Decode\s*\[\s*1(\.0*)?\s+0(\.0*)?/.test(dict);
  const isCmyk = dict.includes('/DeviceCMYK');
  const isGray = dict.includes('/DeviceGray') || dict.includes('/CalGray');
  const isRgb = dict.includes('/DeviceRGB') || dict.includes('/CalRGB');
  const isIcc = dict.includes('/ICCBased');
  const isIndexed = dict.includes('/Indexed');

  // JPEG 2000 (/JPXDecode)
  if (filters.length === 1 && filters[0] === 'JPXDecode') {
    return {
      sourceFormat: 'jpx',
      width,
      height,
      bitsPerComponent: 8,
      isFlateCompressed: false,
      flatePredictor: 1,
      predictorColors: isCmyk ? 4 : isGray ? 1 : 3,
      predictorColumns: width,
      chainedAsciiFilter: null,
      invertColors: hasDecodeInvert,
      hasSMask,
      smaskObjNum,
    };
  }

  // DCTDecode & chained DCT filters (Flate+DCT, ASCII85+DCT, ASCIIHex+DCT)
  const isPlainDct = filters.length === 1 && filters[0] === 'DCTDecode';
  const isFlateDct = filters.length === 2 && filters[0] === 'FlateDecode' && filters[1] === 'DCTDecode';
  const isA85Dct = filters.length === 2 && filters[0] === 'ASCII85Decode' && filters[1] === 'DCTDecode';
  const isAHexDct = filters.length === 2 && filters[0] === 'ASCIIHexDecode' && filters[1] === 'DCTDecode';
  if (isPlainDct || isFlateDct || isA85Dct || isAHexDct) {
    if (bpc !== 8) return null;
    const fmt: UltraSourceFormat = isFlateDct
      ? 'flate-dct'
      : isA85Dct
        ? 'a85-dct'
        : isAHexDct
          ? 'ahex-dct'
          : 'jpeg';
    return {
      sourceFormat: fmt,
      width,
      height,
      bitsPerComponent: 8,
      isFlateCompressed: false,
      flatePredictor: 1,
      predictorColors: isCmyk ? 4 : isGray ? 1 : 3,
      predictorColumns: width,
      chainedAsciiFilter: null,
      invertColors: hasDecodeInvert,
      hasSMask,
      smaskObjNum,
    };
  }

  // Raw / Flate / ASCII85+Flate / ASCIIHex+Flate
  const isRaw = filters.length === 0;
  const isFlate = filters.length === 1 && filters[0] === 'FlateDecode';
  const isA85Flate = filters.length === 2 && filters[0] === 'ASCII85Decode' && filters[1] === 'FlateDecode';
  const isAHexFlate = filters.length === 2 && filters[0] === 'ASCIIHexDecode' && filters[1] === 'FlateDecode';
  if (!isRaw && !isFlate && !isA85Flate && !isAHexFlate) return null;

  const hasFlate = isFlate || isA85Flate || isAHexFlate;
  const chainedAsciiFilter: 'a85' | 'ahex' | null = isA85Flate ? 'a85' : isAHexFlate ? 'ahex' : null;
  const flatePredictor = hasFlate ? extractDictInt(dict, 'Predictor') || 1 : 1;
  if (flatePredictor !== 1 && flatePredictor !== 2 && flatePredictor < 10) return null;
  const predictorColumns = hasFlate ? extractDictInt(dict, 'Columns') || width : width;

  if (isIndexed) {
    const palInfo = extractInlineIndexedPalette(dict);
    if (!palInfo || bpc === 16) return null;
    return {
      sourceFormat: 'raw-indexed',
      width,
      height,
      bitsPerComponent: bpc,
      isFlateCompressed: hasFlate,
      flatePredictor,
      predictorColors: 1,
      predictorColumns,
      chainedAsciiFilter,
      indexedPalette: palInfo.palette,
      indexedBaseComps: palInfo.baseComps,
      invertColors: false,
      hasSMask,
      smaskObjNum,
    };
  }

  if (isGray) {
    return {
      sourceFormat: 'raw-gray',
      width,
      height,
      bitsPerComponent: bpc,
      isFlateCompressed: hasFlate,
      flatePredictor,
      predictorColors: extractDictInt(dict, 'Colors') || 1,
      predictorColumns,
      chainedAsciiFilter,
      invertColors: hasDecodeInvert,
      hasSMask,
      smaskObjNum,
    };
  }
  if (isRgb || (!isCmyk && !isIcc)) {
    return {
      sourceFormat: 'raw-rgb',
      width,
      height,
      bitsPerComponent: bpc,
      isFlateCompressed: hasFlate,
      flatePredictor,
      predictorColors: extractDictInt(dict, 'Colors') || 3,
      predictorColumns,
      chainedAsciiFilter,
      invertColors: hasDecodeInvert,
      hasSMask,
      smaskObjNum,
    };
  }
  if (isCmyk) {
    return {
      sourceFormat: 'raw-cmyk',
      width,
      height,
      bitsPerComponent: bpc,
      isFlateCompressed: hasFlate,
      flatePredictor,
      predictorColors: extractDictInt(dict, 'Colors') || 4,
      predictorColumns,
      chainedAsciiFilter,
      invertColors: hasDecodeInvert,
      hasSMask,
      smaskObjNum,
    };
  }
  return null;
}

function buildUpdatedImageDict(
  oldDict: string,
  newWidth: number,
  newHeight: number,
  isGrayscale: boolean,
  newLength: number,
  stripSMask = false
): string {
  let body = oldDict.trim();
  if (body.startsWith('<<')) body = body.slice(2);
  if (body.endsWith('>>')) body = body.slice(0, -2);

  const keysToStrip = [
    'Length',
    'Width',
    'Height',
    'BitsPerComponent',
    'ColorSpace',
    'Filter',
    'DecodeParms',
    'Decode',
    'ColorTransform',
    'Intent',
    'Matte',
    ...(stripSMask ? ['SMask'] : []),
  ];

  for (const key of keysToStrip) {
    body = body.replace(new RegExp(`/${key}\\s*\\[[^\\]]*\\]`, 'g'), '');
    body = body.replace(new RegExp(`/${key}\\s*<<[\\s\\S]*?>>`, 'g'), '');
    body = body.replace(new RegExp(`/${key}\\s+\\d+\\s+\\d+\\s+R\\b`, 'g'), '');
    body = body.replace(new RegExp(`/${key}\\s*(?:/[A-Za-z0-9._+-]+|[-+]?\\d+(?:\\.\\d+)?|true|false)`, 'g'), '');
  }

  const hasType = /\/Type\s*\/XObject\b/.test(body);
  const hasSubtype = /\/Subtype\s*\/Image\b/.test(body);
  const extraEntries = [
    !hasType ? '/Type /XObject' : '',
    !hasSubtype ? '/Subtype /Image' : '',
    `/Width ${newWidth}`,
    `/Height ${newHeight}`,
    '/BitsPerComponent 8',
    `/ColorSpace ${isGrayscale ? '/DeviceGray' : '/DeviceRGB'}`,
    '/Filter /DCTDecode',
    `/Length ${newLength}`,
  ]
    .filter(Boolean)
    .join(' ');

  const cleaned = body.replace(/\s+/g, ' ').trim();
  return `<< ${cleaned ? cleaned + ' ' : ''}${extraEntries} >>`;
}

async function inflateStreamNative(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  const tryFmt = async (fmt: 'deflate' | 'deflate-raw'): Promise<Uint8Array | null> => {
    try {
      const ds = new DecompressionStream(fmt);
      const wr = ds.writable.getWriter();
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      void wr.write(copy).catch(() => {});
      void wr.close().catch(() => {});
      const ab = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(ab);
    } catch {
      return null;
    }
  };
  return (await tryFmt('deflate')) || (await tryFmt('deflate-raw'));
}

async function deflateStreamNative(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || raw.byteLength < 64) return null;
  try {
    const cs = new CompressionStream('deflate');
    const wr = cs.writable.getWriter();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    void wr.write(copy).catch(() => {});
    void wr.close().catch(() => {});
    const ab = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(ab);
  } catch {
    return null;
  }
}

function unpredGrayMask(raw: Uint8Array, w: number, h: number, predictor: number): Uint8Array | null {
  if (predictor <= 1) return raw.byteLength >= w * h ? raw : null;
  if (predictor === 2) {
    if (raw.byteLength < w * h) return null;
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const base = y * w;
      for (let x = 0; x < w; x++) {
        out[base + x] = x === 0 ? raw[base] : (raw[base + x] + out[base + x - 1]) & 0xff;
      }
    }
    return out;
  }
  if (predictor >= 10 && predictor <= 15) {
    const stride = w + 1;
    if (raw.byteLength < stride * h) return null;
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const sOff = y * stride;
      const dOff = y * w;
      const pOff = dOff - w;
      const filt = raw[sOff];
      for (let x = 0; x < w; x++) {
        const val = raw[sOff + 1 + x];
        const left = x > 0 ? out[dOff + x - 1] : 0;
        const up = y > 0 ? out[pOff + x] : 0;
        const upLeft = y > 0 && x > 0 ? out[pOff + x - 1] : 0;
        if (filt === 0) out[dOff + x] = val;
        else if (filt === 1) out[dOff + x] = (val + left) & 0xff;
        else if (filt === 2) out[dOff + x] = (val + up) & 0xff;
        else if (filt === 3) out[dOff + x] = (val + ((left + up) >> 1)) & 0xff;
        else if (filt === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          out[dOff + x] = (val + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
        } else out[dOff + x] = val;
      }
    }
    return out;
  }
  return null;
}

async function resizeMaskFast(
  gray: Uint8Array,
  smW: number,
  smH: number,
  tw: number,
  th: number
): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
    try {
      const rgba = new Uint8ClampedArray(smW * smH * 4);
      for (let i = 0, o = 0; i < gray.length; i++, o += 4) {
        const v = gray[i];
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 255;
      }
      const bmp = await createImageBitmap(new ImageData(rgba, smW, smH), {
        resizeWidth: tw,
        resizeHeight: th,
        resizeQuality: 'medium',
      });
      const cv = new OffscreenCanvas(tw, th);
      const ctx = cv.getContext('2d', { willReadFrequently: true, alpha: false });
      if (ctx) {
        ctx.drawImage(bmp, 0, 0, tw, th);
        bmp.close();
        const scaled = ctx.getImageData(0, 0, tw, th).data;
        const out = new Uint8Array(tw * th);
        for (let i = 0, o = 0; i < out.length; i++, o += 4) out[i] = scaled[o];
        return out;
      }
      bmp.close();
    } catch {
      // fall through to box filter
    }
  }
  const outGray = new Uint8Array(tw * th);
  const sx = smW / tw;
  const sy = smH / th;
  for (let dy = 0; dy < th; dy++) {
    const y0 = Math.floor(dy * sy);
    const y1 = Math.min(smH, Math.max(y0 + 1, Math.ceil((dy + 1) * sy)));
    for (let dx = 0; dx < tw; dx++) {
      const x0 = Math.floor(dx * sx);
      const x1 = Math.min(smW, Math.max(x0 + 1, Math.ceil((dx + 1) * sx)));
      let sum = 0;
      let cnt = 0;
      for (let y = y0; y < y1; y++) {
        const ro = y * smW;
        for (let x = x0; x < x1; x++) {
          sum += gray[ro + x];
          cnt++;
        }
      }
      outGray[dy * tw + dx] = (sum / cnt + 0.5) | 0;
    }
  }
  return outGray;
}

/**
 * Inspects an `/SMask` stream: returns `{ action: 'opaque' }` if every pixel >= 252
 * (dummy mask common in Canva/Figma/Chrome/Word PDFs -> safe to strip!),
 * or returns a fast resized PNG-Sub-filter (Predictor 11) deflated mask.
 * Bounded strictly to <= 4 MB raw / <= 12 MP so it never stalls the pipeline.
 */
async function inspectAndProcessSMask(
  file: File,
  smaskObj: IndexedObject,
  targetW: number,
  targetH: number,
  allowResize: boolean
): Promise<
  | { action: 'opaque' }
  | { action: 'resized'; bytes: Uint8Array; dict: string }
  | { action: 'unchanged' }
> {
  if (!smaskObj.isStream || !smaskObj.dictText.includes('/Image')) return { action: 'unchanged' };
  const smW = extractDictInt(smaskObj.dictText, 'Width') || 0;
  const smH = extractDictInt(smaskObj.dictText, 'Height') || 0;
  const bpc = extractDictInt(smaskObj.dictText, 'BitsPerComponent') ?? 8;
  if (smW < 8 || smH < 8 || bpc !== 8 || smW * smH > 12_000_000) return { action: 'unchanged' };

  const { filters } = extractFilterInfo(smaskObj.dictText);
  const isFlate = filters.length === 1 && filters[0] === 'FlateDecode';
  const isRaw = filters.length === 0;
  if (!isFlate && !isRaw) return { action: 'unchanged' };

  const rawLen = smaskObj.streamEnd - smaskObj.streamStart;
  if (rawLen <= 0 || rawLen > 4 * 1024 * 1024) return { action: 'unchanged' };

  try {
    const ab = await file.slice(smaskObj.streamStart, smaskObj.streamEnd).arrayBuffer();
    const inflated = isFlate ? await inflateStreamNative(new Uint8Array(ab)) : new Uint8Array(ab);
    if (!inflated) return { action: 'unchanged' };

    const predictor = isFlate ? extractDictInt(smaskObj.dictText, 'Predictor') || 1 : 1;
    const gray = unpredGrayMask(inflated, smW, smH, predictor);
    if (!gray) return { action: 'unchanged' };

    // Fast strided pre-check rejects real alpha masks in ~0.05ms!
    let allOpaque = true;
    const stride = gray.length > 65536 ? 32 : 1;
    for (let i = 0; i < gray.length; i += stride) {
      if (gray[i] < 252) {
        allOpaque = false;
        break;
      }
    }
    if (allOpaque && stride > 1) {
      for (let i = 0; i < gray.length; i++) {
        if (gray[i] < 252) {
          allOpaque = false;
          break;
        }
      }
    }
    if (allOpaque) return { action: 'opaque' };

    if (!allowResize) return { action: 'unchanged' };

    const tw = Math.max(1, Math.round(targetW));
    const th = Math.max(1, Math.round(targetH));
    if (tw >= smW * 0.90 && th >= smH * 0.90) return { action: 'unchanged' };

    const outGray = await resizeMaskFast(gray, smW, smH, tw, th);

    // PNG Sub-filter (Predictor 11) + native deflate
    const pngRows = new Uint8Array(th * (tw + 1));
    for (let y = 0; y < th; y++) {
      const dOff = y * (tw + 1);
      const sOff = y * tw;
      pngRows[dOff] = 1;
      let prev = 0;
      for (let x = 0; x < tw; x++) {
        const cur = outGray[sOff + x];
        pngRows[dOff + 1 + x] = (cur - prev) & 0xff;
        prev = cur;
      }
    }
    const deflated = await deflateStreamNative(pngRows);
    const finalBytes = deflated && deflated.byteLength < outGray.byteLength ? deflated : outGray;
    const dict =
      deflated && deflated.byteLength < outGray.byteLength
        ? `<< /Type /XObject /Subtype /Image /Width ${tw} /Height ${th} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 11 /Colors 1 /BitsPerComponent 8 /Columns ${tw} >> /Length ${finalBytes.byteLength} >>`
        : `<< /Type /XObject /Subtype /Image /Width ${tw} /Height ${th} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${finalBytes.byteLength} >>`;
    return { action: 'resized', bytes: finalBytes, dict };
  } catch {
    return { action: 'unchanged' };
  }
}

function convertVectorColorsToGrayscaleText(src: string): { text: string; changed: boolean } {
  let changed = false;
  let out = src.replace(
    /(^|[\s\[\]])(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(rg|RG)(?=$|[\s\[\]\/<>])/g,
    (_, lead, rStr, gStr, bStr, op) => {
      const r = parseFloat(rStr);
      const g = parseFloat(gStr);
      const b = parseFloat(bStr);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return _;
      const lum = Math.max(0, Math.min(1, 0.299 * r + 0.587 * g + 0.114 * b));
      changed = true;
      return `${lead}${lum.toFixed(3)} ${op === 'rg' ? 'g' : 'G'}`;
    }
  );
  out = out.replace(
    /(^|[\s\[\]])(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(k|K)(?=$|[\s\[\]\/<>])/g,
    (_, lead, cStr, mStr, yStr, kStr, op) => {
      const c = parseFloat(cStr);
      const m = parseFloat(mStr);
      const y = parseFloat(yStr);
      const k = parseFloat(kStr);
      if ([c, m, y, k].some((v) => !Number.isFinite(v))) return _;
      const lum = Math.max(0, Math.min(1, 0.299 * (1 - c) * (1 - k) + 0.587 * (1 - m) * (1 - k) + 0.114 * (1 - y) * (1 - k)));
      changed = true;
      return `${lead}${lum.toFixed(3)} ${op === 'k' ? 'g' : 'G'}`;
    }
  );
  return { text: out, changed };
}

async function scanPdfObjectsSequential(
  file: File,
  chunkSize: number,
  keepContentDicts: boolean,
  onScanProgress: (pct: number, msg: string) => void,
  isCancelled: () => boolean
): Promise<{
  objects: IndexedObject[];
  candidates: ImageCandidate[];
  pageCount: number;
  rootRef: string | null;
  infoRef: string | null;
}> {
  const fileSize = file.size;
  const yieldIfNeeded = createYieldController(16);
  const objects: IndexedObject[] = [];
  const candidates: ImageCandidate[] = [];
  const indirectLengthMap = new Map<number, number>();
  let pageCount = 0;
  let rootRef: string | null = null;
  let infoRef: string | null = null;

  const overlap = 256 * 1024;
  let cursor = 0;
  let lastProgressMs = 0;
  const scanStartMs = performance.now();

  // Ping-pong double buffer: prefetches the next chunk in the background while scanning the current one!
  let prefetchedAt = -1;
  let prefetchedPromise: Promise<Uint8Array> | null = null;

  const readDirect = async (start: number, len: number): Promise<Uint8Array> => {
    const safeStart = Math.max(0, start);
    const safeEnd = Math.min(fileSize, safeStart + len);
    if (safeEnd <= safeStart) return new Uint8Array(0);
    return new Uint8Array(await file.slice(safeStart, safeEnd).arrayBuffer());
  };

  const scheduleNextChunk = (nextCursor: number): void => {
    if (nextCursor >= fileSize) {
      prefetchedAt = -1;
      prefetchedPromise = null;
      return;
    }
    if (prefetchedAt === nextCursor && prefetchedPromise) return;
    prefetchedAt = nextCursor;
    const len = Math.min(chunkSize + overlap, fileSize - nextCursor);
    prefetchedPromise = readDirect(nextCursor, len);
  };

  const acquireChunk = async (at: number): Promise<Uint8Array> => {
    if (prefetchedAt === at && prefetchedPromise) {
      const p = prefetchedPromise;
      prefetchedAt = -1;
      prefetchedPromise = null;
      return p;
    }
    prefetchedAt = -1;
    prefetchedPromise = null;
    const len = Math.min(chunkSize + overlap, fileSize - at);
    return readDirect(at, len);
  };

  const resolveEndObjFromBufOrDisk = async (
    absStreamEnd: number,
    chunk: Uint8Array,
    chunkBase: number
  ): Promise<number> => {
    const rel = absStreamEnd - chunkBase;
    // Fast synchronous zero-IPC check inside hot buffer (widened to 512 B)
    if (rel >= 0 && rel + 16 <= chunk.length) {
      const eo = findSequenceFast(chunk, TOK_ENDOBJ, rel, Math.min(chunk.length, rel + 512));
      if (eo !== -1) return chunkBase + eo + TOK_ENDOBJ.length;
    }
    // Tiny direct OS probe (512 B) — NEVER refills a 32 MB sliding window!
    const probe = await readDirect(absStreamEnd, 512);
    const eo = findSequenceFast(probe, TOK_ENDOBJ, 0, probe.length);
    return eo !== -1 ? absStreamEnd + eo + TOK_ENDOBJ.length : -1;
  };

  while (cursor < fileSize) {
    if (isCancelled()) throw new Error('__PROCESSING_CANCELLED__');

    const chunk = await acquireChunk(cursor);
    if (chunk.length === 0) break;
    const limit = cursor + chunk.length >= fileSize ? chunk.length : Math.min(chunk.length, chunkSize);

    // Kick off background prefetch of next sequential chunk IMMEDIATELY!
    scheduleNextChunk(cursor + limit);

    let pos = 0;
    let jumpedOut = false;

    while (pos < limit) {
      const tokIdx = findSequenceFast(chunk, TOK_OBJ, pos, Math.min(chunk.length, limit + 16));
      if (tokIdx === -1) break;

      const parsed = parseObjHeaderAt(chunk, tokIdx);
      if (!parsed) {
        pos = tokIdx + TOK_OBJ.length;
        continue;
      }

      const dictStartRel = tokIdx + TOK_OBJ.length;
      const searchLimit = Math.min(chunk.length, dictStartRel + 32 * 1024);
      const streamRel = findSequenceFast(chunk, TOK_STREAM, dictStartRel, searchLimit);
      const endObjRel = findSequenceFast(chunk, TOK_ENDOBJ, dictStartRel, searchLimit);
      const isStream = streamRel !== -1 && (endObjRel === -1 || streamRel < endObjRel);

      if (!isStream) {
        if (endObjRel === -1) {
          pos = tokIdx + TOK_OBJ.length;
          continue;
        }
        const dictText = LATIN1_DEC.decode(chunk.subarray(dictStartRel, endObjRel));
        const endOffset = cursor + endObjRel + TOK_ENDOBJ.length;
        objects.push({
          objNum: parsed.objNum,
          genNum: parsed.genNum,
          startOffset: cursor + parsed.startOffset,
          endOffset,
          isStream: false,
          streamStart: -1,
          streamEnd: -1,
          dictText,
        });

        const trimmed = dictText.trim();
        if (trimmed.length <= 12 && /^\d+$/.test(trimmed)) {
          indirectLengthMap.set(parsed.objNum, parseInt(trimmed, 10));
        } else if (trimmed.includes('/Page') && /\/Type\s*\/Page\b(?!s\b)/.test(trimmed)) {
          pageCount++;
        } else if (!rootRef && trimmed.includes('/Catalog') && /\/Type\s*\/Catalog\b/.test(trimmed)) {
          rootRef = `${parsed.objNum} ${parsed.genNum} R`;
        }
        pos = Math.max(pos + 1, endObjRel + TOK_ENDOBJ.length);
        continue;
      }

      let dataStartRel = streamRel + TOK_STREAM.length;
      if (chunk[dataStartRel] === 13 && chunk[dataStartRel + 1] === 10) dataStartRel += 2;
      else if (chunk[dataStartRel] === 10 || chunk[dataStartRel] === 13) dataStartRel += 1;
      else {
        pos = tokIdx + TOK_OBJ.length;
        continue;
      }

      const dictText = LATIN1_DEC.decode(chunk.subarray(dictStartRel, streamRel));
      const absStreamStart = cursor + dataStartRel;
      const directLen = extractDictInt(dictText, 'Length');
      let absStreamEnd = -1;
      let absEndObj = -1;

      if (directLen !== null && directLen >= 0 && absStreamStart + directLen <= fileSize) {
        absStreamEnd = absStreamStart + directLen;
        absEndObj = await resolveEndObjFromBufOrDisk(absStreamEnd, chunk, cursor);
      }

      if (absEndObj === -1 && directLen === null) {
        const indRef = extractIndirectLengthRef(dictText);
        if (indRef !== null && indirectLengthMap.has(indRef)) {
          const rLen = indirectLengthMap.get(indRef)!;
          if (rLen >= 0 && absStreamStart + rLen <= fileSize) {
            absStreamEnd = absStreamStart + rLen;
            absEndObj = await resolveEndObjFromBufOrDisk(absStreamEnd, chunk, cursor);
          }
        }
      }

      // Check ALREADY-LOADED buffer first for `endstream` (zero disk I/O for forward indirect /Length!)
      if (absEndObj === -1 && dataStartRel < chunk.length) {
        const esLocal = findSequenceFast(chunk, TOK_ENDSTREAM, dataStartRel, chunk.length);
        if (esLocal !== -1) {
          let endS = cursor + esLocal;
          if (esLocal >= 2 && chunk[esLocal - 2] === 13 && chunk[esLocal - 1] === 10) endS -= 2;
          else if (esLocal >= 1 && (chunk[esLocal - 1] === 10 || chunk[esLocal - 1] === 13)) endS -= 1;
          absStreamEnd = endS;
          const tailAbs = cursor + esLocal + TOK_ENDSTREAM.length;
          const tailEo = await resolveEndObjFromBufOrDisk(tailAbs, chunk, cursor);
          absEndObj = tailEo !== -1 ? tailEo : tailAbs;
        }
      }

      // Bounded forward stream scan (starts AFTER current chunk end — never re-reads hot bytes! Capped at 64 MB)
      if (absEndObj === -1) {
        const step = chunkSize;
        const MAX_SCAN = 64 * 1024 * 1024;
        let scanPos = Math.max(absStreamStart, cursor + chunk.length - 64);
        while (scanPos < fileSize && scanPos - absStreamStart < MAX_SCAN) {
          const sChunk = await readDirect(scanPos, Math.min(step + 64, fileSize - scanPos));
          if (sChunk.length === 0) break;
          const esIdx = findSequenceFast(sChunk, TOK_ENDSTREAM, 0, sChunk.length);
          if (esIdx !== -1) {
            let endS = scanPos + esIdx;
            if (esIdx >= 2 && sChunk[esIdx - 2] === 13 && sChunk[esIdx - 1] === 10) endS -= 2;
            else if (esIdx >= 1 && (sChunk[esIdx - 1] === 10 || sChunk[esIdx - 1] === 13)) endS -= 1;
            absStreamEnd = endS;
            const tailPos = scanPos + esIdx + TOK_ENDSTREAM.length;
            const tailEo = await resolveEndObjFromBufOrDisk(tailPos, sChunk, scanPos);
            absEndObj = tailEo !== -1 ? tailEo : tailPos;
            break;
          }
          scanPos += step;
          await yieldIfNeeded();
        }
      }

      if (absStreamEnd === -1 || absEndObj === -1) {
        pos = tokIdx + TOK_OBJ.length;
        continue;
      }

      const streamLen = Math.max(0, absStreamEnd - absStreamStart);
      const isImgCandidate = streamLen >= 2048 && dictText.includes('/Image');
      const keepDict =
        isImgCandidate ||
        dictText.includes('/SMask') ||
        (keepContentDicts && streamLen <= 512 * 1024);
      const obj: IndexedObject = {
        objNum: parsed.objNum,
        genNum: parsed.genNum,
        startOffset: cursor + parsed.startOffset,
        endOffset: absEndObj,
        isStream: true,
        streamStart: absStreamStart,
        streamEnd: absStreamEnd,
        dictText: keepDict ? dictText : '',
      };
      objects.push(obj);

      if (isImgCandidate) {
        const imgMeta = classifyPdfImageDict(dictText);
        if (imgMeta) {
          candidates.push({ ...obj, ...imgMeta, streamLength: streamLen });
        }
      }

      if (absEndObj > cursor + limit) {
        cursor = absEndObj;
        // Drop stale prefetch if we jumped far past it
        if (prefetchedAt !== cursor) {
          prefetchedAt = -1;
          prefetchedPromise = null;
        }
        jumpedOut = true;
        break;
      }
      pos = Math.max(pos + 1, absEndObj - cursor);
    }

    if (!jumpedOut) cursor += limit;

    const now = performance.now();
    if (now - lastProgressMs >= 100 || cursor >= fileSize) {
      lastProgressMs = now;
      const pct = Math.min(99, Math.round((cursor / Math.max(1, fileSize)) * 100));
      const uiPct = 3 + Math.round((pct / 100) * 14);
      onScanProgress(
        uiPct,
        `Scan ${pct}% · ${formatBytesMb(cursor)} / ${formatBytesMb(fileSize)} (${candidates.length.toLocaleString()} images)${formatMbSec(cursor, now - scanStartMs)}`
      );
    }
    await yieldIfNeeded();
  }

  return { objects, candidates, pageCount, rootRef, infoRef };
}

// ============================================================================
// General Stratified Calibration (Log-Domain + Text-vs-Photo Priority)
// ============================================================================

function buildGeneralCalibrationGrid(band: UltraPresetBand): UltraCalibGridPoint[] {
  if (band === 'balanced') {
    return [
      { id: 'b1', scale: 1.0, quality: 0.84, cleanPaper: true, sharpenStrength: 0.14, crispChroma: true },
      { id: 'b2', scale: 0.92, quality: 0.72, cleanPaper: true, sharpenStrength: 0.20, crispChroma: false },
      { id: 'b3', scale: 0.82, quality: 0.60, cleanPaper: true, sharpenStrength: 0.26, crispChroma: false },
      { id: 'b4', scale: 0.74, quality: 0.52, cleanPaper: true, sharpenStrength: 0.28, crispChroma: false },
      { id: 'b5', scale: 0.66, quality: 0.46, cleanPaper: true, sharpenStrength: 0.30, crispChroma: false },
    ];
  }
  if (band === 'smallest') {
    return [
      { id: 's1', scale: 0.82, quality: 0.52, cleanPaper: true, sharpenStrength: 0.26, crispChroma: false },
      { id: 's2', scale: 0.68, quality: 0.42, cleanPaper: true, sharpenStrength: 0.28, crispChroma: false },
      { id: 's3', scale: 0.56, quality: 0.35, cleanPaper: true, sharpenStrength: 0.32, crispChroma: false },
      { id: 's4', scale: 0.48, quality: 0.31, cleanPaper: true, sharpenStrength: 0.34, crispChroma: false },
      { id: 's5', scale: 0.42, quality: 0.28, cleanPaper: true, sharpenStrength: 0.36, crispChroma: false },
    ];
  }
  if (band === 'max-quality') {
    return [
      { id: 'm1', scale: 1.0, quality: 0.90, cleanPaper: false, sharpenStrength: 0.08, crispChroma: true },
      { id: 'm2', scale: 0.92, quality: 0.80, cleanPaper: true, sharpenStrength: 0.14, crispChroma: false },
      { id: 'm3', scale: 0.85, quality: 0.72, cleanPaper: true, sharpenStrength: 0.18, crispChroma: false },
    ];
  }
  return [
    { id: 't1', scale: 0.96, quality: 0.80, cleanPaper: true, sharpenStrength: 0.14, crispChroma: true },
    { id: 't2', scale: 0.82, quality: 0.60, cleanPaper: true, sharpenStrength: 0.22, crispChroma: false },
    { id: 't3', scale: 0.66, quality: 0.44, cleanPaper: true, sharpenStrength: 0.28, crispChroma: false },
    { id: 't4', scale: 0.52, quality: 0.34, cleanPaper: true, sharpenStrength: 0.32, crispChroma: false },
    { id: 't5', scale: 0.42, quality: 0.28, cleanPaper: true, sharpenStrength: 0.36, crispChroma: false },
  ];
}

function getProfileFloors(band: UltraPresetBand): {
  text: Pick<UltraLockedProfile, 'minLongEdgePx' | 'minScaleFloor' | 'minQualityFloor'>;
  photo: Pick<UltraLockedProfile, 'minLongEdgePx' | 'minScaleFloor' | 'minQualityFloor'>;
} {
  if (band === 'balanced') {
    return {
      text: { minLongEdgePx: 1080, minScaleFloor: 0.66, minQualityFloor: 0.46 },
      photo: { minLongEdgePx: 820, minScaleFloor: 0.56, minQualityFloor: 0.38 },
    };
  }
  if (band === 'smallest') {
    return {
      text: { minLongEdgePx: 800, minScaleFloor: 0.42, minQualityFloor: 0.28 },
      photo: { minLongEdgePx: 500, minScaleFloor: 0.32, minQualityFloor: 0.20 },
    };
  }
  if (band === 'max-quality') {
    return {
      text: { minLongEdgePx: 1400, minScaleFloor: 0.85, minQualityFloor: 0.72 },
      photo: { minLongEdgePx: 1100, minScaleFloor: 0.80, minQualityFloor: 0.65 },
    };
  }
  return {
    text: { minLongEdgePx: 800, minScaleFloor: 0.42, minQualityFloor: 0.26 },
    photo: { minLongEdgePx: 500, minScaleFloor: 0.32, minQualityFloor: 0.20 },
  };
}

/** Stratified sampler across start/middle/end + skips tiny icons so calibration reflects real PDF content. */
function pickRepresentativeSamples(candidates: ImageCandidate[], maxSamples: number): ImageCandidate[] {
  const eligible = candidates.filter((c) => c.streamLength >= 8 * 1024);
  if (eligible.length <= maxSamples) return eligible;
  const picked: ImageCandidate[] = [];
  const step = (eligible.length - 1) / (maxSamples - 1);
  const used = new Set<number>();
  for (let i = 0; i < maxSamples; i++) {
    const idx = Math.round(i * step);
    if (!used.has(idx)) {
      used.add(idx);
      picked.push(eligible[idx]);
    }
  }
  return picked;
}

async function calibrateLockedProfiles(
  candidates: ImageCandidate[],
  originalSize: number,
  targetRatio: number,
  band: UltraPresetBand,
  pool: UltraImageWorkerPool,
  options: {
    forceGrayscale: boolean;
    enhanceTextContrast: boolean;
    sharpenBoost: boolean;
    ultraFastWasm: boolean;
    preferNativeTurbo: boolean;
    isMobile: boolean;
  },
  onProgress: (pct: number, msg: string) => void
): Promise<{
  textProfile: UltraLockedProfile;
  photoProfile: UltraLockedProfile;
  hitQualityFloor: boolean;
  predictedTotalBytes: number;
  dominantKind: 'text-scan' | 'photo' | 'mixed';
}> {
  const floors = getProfileFloors(band);
  const grid = buildGeneralCalibrationGrid(band);

  const totalImageBytes = candidates.reduce((acc, c) => acc + c.streamLength, 0);
  const fixedNonImageBytes = Math.max(0, originalSize - totalImageBytes);
  const targetTotalBytes = Math.round(originalSize * targetRatio);
  const targetImageBytes = Math.max(Math.round(originalSize * 0.04), targetTotalBytes - fixedNonImageBytes);

  const sampleCount = options.isMobile ? 6 : 9;
  const samples = pickRepresentativeSamples(candidates, sampleCount);
  if (samples.length === 0) {
    const mid = grid[Math.min(2, grid.length - 1)];
    return {
      textProfile: { scale: mid.scale, quality: mid.quality, sharpenStrength: mid.sharpenStrength, cleanPaper: mid.cleanPaper, crispChroma: mid.crispChroma, encoder: 'native-turbo', ...floors.text },
      photoProfile: { scale: Math.max(floors.photo.minScaleFloor, mid.scale - 0.06), quality: Math.max(floors.photo.minQualityFloor, mid.quality - 0.06), sharpenStrength: 0, cleanPaper: false, crispChroma: false, encoder: 'native-turbo', ...floors.photo },
      hitQualityFloor: false,
      predictedTotalBytes: targetTotalBytes,
      dominantKind: 'mixed',
    };
  }

  const modeLabel = options.forceGrayscale
    ? options.enhanceTextContrast
      ? 'Crisp B&W'
      : 'Grayscale'
    : band === 'balanced'
      ? 'Balanced ≤50%'
      : band === 'smallest'
        ? 'Smallest 10–20%'
        : band;
  onProgress(18, `Profile · Sampling ${samples.length} pages across full PDF (${modeLabel})...`);

  const calibResults: UltraCalibrateSuccess[] = [];
  await Promise.all(
    samples.map(async (sample) => {
      try {
        const res = await pool.submitCalibrate({
          type: 'calibrate',
          fileStart: sample.streamStart,
          fileLen: sample.streamEnd - sample.streamStart,
          sourceFormat: sample.sourceFormat,
          width: sample.width,
          height: sample.height,
          bitsPerComponent: sample.bitsPerComponent,
          isFlateCompressed: sample.isFlateCompressed,
          flatePredictor: sample.flatePredictor,
          predictorColors: sample.predictorColors,
          predictorColumns: sample.predictorColumns,
          chainedAsciiFilter: sample.chainedAsciiFilter,
          indexedPalette: sample.indexedPalette,
          indexedBaseComps: sample.indexedBaseComps,
          invertColors: sample.invertColors,
          originalStreamBytes: sample.streamLength,
          forceGrayscale: options.forceGrayscale,
          enhanceTextContrast: options.enhanceTextContrast,
          sharpenBoost: options.sharpenBoost,
          ultraFastWasm: true,
          preferNativeTurbo: true,
          grid,
        });
        if (res.ok && res.type === 'calibrate-result') calibResults.push(res);
      } catch {
        // skip bad sample
      }
    })
  );

  if (calibResults.length === 0) {
    const mid = grid[Math.min(2, grid.length - 1)];
    return {
      textProfile: { scale: mid.scale, quality: mid.quality, sharpenStrength: mid.sharpenStrength, cleanPaper: mid.cleanPaper, crispChroma: mid.crispChroma, encoder: 'native-turbo', ...floors.text },
      photoProfile: { scale: Math.max(floors.photo.minScaleFloor, mid.scale - 0.06), quality: Math.max(floors.photo.minQualityFloor, mid.quality - 0.06), sharpenStrength: 0, cleanPaper: false, crispChroma: false, encoder: 'native-turbo', ...floors.photo },
      hitQualityFloor: false,
      predictedTotalBytes: targetTotalBytes,
      dominantKind: 'mixed',
    };
  }

  // Separate text-scan vs photo ratio measurement to preserve MAXIMUM text crispness!
  const calcSubsetRatio = (subset: UltraCalibrateSuccess[], ptId: string): number => {
    let sumOrig = 0;
    let sumNew = 0;
    for (const r of subset) {
      const pt = r.points.find((p) => p.id === ptId);
      if (!pt) continue;
      sumOrig += r.originalStreamBytes;
      sumNew +=
        !options.forceGrayscale && !options.enhanceTextContrast
          ? Math.min(r.originalStreamBytes, pt.byteLength)
          : pt.byteLength;
    }
    return sumOrig > 0 ? sumNew / sumOrig : 1;
  };

  const photoScaleBias = band === 'smallest' ? 0.10 : band === 'balanced' ? 0.08 : 0.04;
  const photoQBias = band === 'smallest' ? 0.08 : band === 'balanced' ? 0.07 : 0.04;

  const textResults = calibResults.filter((r) => r.kind === 'text-scan');
  const photoResults = calibResults.filter((r) => r.kind === 'photo');
  const textOrigShare =
    calibResults.reduce((acc, r) => acc + r.originalStreamBytes, 0) > 0
      ? textResults.reduce((acc, r) => acc + r.originalStreamBytes, 0) /
        calibResults.reduce((acc, r) => acc + r.originalStreamBytes, 0)
      : 0.5;

  // Estimate projected PDF image bytes using mixed text + slightly tighter photo profile!
  const ratios = grid.map((g, idx) => {
    const photoPt = grid[Math.min(grid.length - 1, idx + 1)];
    const tR = textResults.length > 0 ? calcSubsetRatio(textResults, g.id) : calcSubsetRatio(calibResults, g.id);
    const pR = photoResults.length > 0 ? calcSubsetRatio(photoResults, photoPt.id) : calcSubsetRatio(calibResults, photoPt.id);
    const blendedRatio = textResults.length > 0 && photoResults.length > 0
      ? textOrigShare * tR + (1 - textOrigShare) * pR
      : calcSubsetRatio(calibResults, g.id);
    return { pt: g, projected: Math.round(totalImageBytes * blendedRatio) };
  });

  // Safety margin ensures general PDFs don't drift above 50% (Balanced) or 20% (Smallest)
  const safetyBudget =
    band === 'balanced'
      ? Math.round(targetImageBytes * 0.96)
      : band === 'smallest'
        ? Math.round(targetImageBytes * 0.94)
        : targetImageBytes;

  let textScale = grid[grid.length - 1].scale;
  let textQuality = grid[grid.length - 1].quality;
  let baseSharpen = grid[grid.length - 1].sharpenStrength;
  let baseClean = grid[grid.length - 1].cleanPaper;
  let baseCrisp = grid[grid.length - 1].crispChroma;
  let hitQualityFloor = true;
  let predictedImageBytes = ratios[ratios.length - 1].projected;

  for (let i = 0; i < ratios.length; i++) {
    if (ratios[i].projected <= safetyBudget) {
      hitQualityFloor = false;
      predictedImageBytes = ratios[i].projected;
      if (i === 0) {
        const g = ratios[0].pt;
        textScale = g.scale;
        textQuality = g.quality;
        baseSharpen = g.sharpenStrength;
        baseClean = g.cleanPaper;
        baseCrisp = g.crispChroma;
      } else {
        // Log-domain interpolation (JPEG size scales exponentially with quality & quadratically with scale!)
        const hi = ratios[i - 1];
        const lo = ratios[i];
        const logHi = Math.log(Math.max(1, hi.projected));
        const logLo = Math.log(Math.max(1, lo.projected));
        const logTgt = Math.log(Math.max(1, safetyBudget));
        const span = Math.max(0.0001, logHi - logLo);
        const t = Math.max(0, Math.min(1, (logTgt - logLo) / span));
        const k = t * 0.88;
        textScale = lo.pt.scale + (hi.pt.scale - lo.pt.scale) * k;
        textQuality = lo.pt.quality + (hi.pt.quality - lo.pt.quality) * k;
        baseSharpen = lo.pt.sharpenStrength + (hi.pt.sharpenStrength - lo.pt.sharpenStrength) * k;
        baseClean = lo.pt.cleanPaper || hi.pt.cleanPaper;
        baseCrisp = k > 0.65 && hi.pt.crispChroma;
        predictedImageBytes = safetyBudget;
      }
      break;
    }
  }

  textScale = Math.max(floors.text.minScaleFloor, Math.min(1, textScale));
  textQuality = Math.max(floors.text.minQualityFloor, Math.min(0.95, textQuality));

  const mixTag =
    textResults.length > 0 && photoResults.length > 0
      ? `Mixed ${textResults.length}T/${photoResults.length}P`
      : textResults.length > 0
        ? 'Text/Scan'
        : 'Photo';

  onProgress(
    22,
    `Profile locked [${modeLabel} · ${mixTag}] · Text ${Math.round(textScale * 100)}% / Q${Math.round(textQuality * 100)}`
  );

  const dominantKind: 'text-scan' | 'photo' | 'mixed' =
    textResults.length > 0 && photoResults.length === 0
      ? 'text-scan'
      : photoResults.length > 0 && textResults.length === 0
        ? 'photo'
        : textOrigShare >= 0.72
          ? 'text-scan'
          : textOrigShare <= 0.28
            ? 'photo'
            : 'mixed';

  return {
    textProfile: {
      scale: textScale,
      quality: textQuality,
      sharpenStrength: baseSharpen,
      cleanPaper: baseClean,
      crispChroma: baseCrisp,
      encoder: 'native-turbo',
      ...floors.text,
    },
    photoProfile: {
      scale: Math.max(floors.photo.minScaleFloor, textScale - photoScaleBias),
      quality: Math.max(floors.photo.minQualityFloor, textQuality - photoQBias),
      sharpenStrength: 0,
      cleanPaper: false,
      crispChroma: false,
      encoder: 'native-turbo',
      ...floors.photo,
    },
    hitQualityFloor,
    predictedTotalBytes: fixedNonImageBytes + predictedImageBytes,
    dominantKind,
  };
}

// ============================================================================
// Fast Compact 64-Bit /Type /XRef Stream Writer (Low RAM for 1M+ Objects)
// ============================================================================

function writeBigEndianBytes(dst: Uint8Array, pos: number, value: number, byteWidth: number): void {
  let v = Math.max(0, Math.floor(value));
  for (let i = byteWidth - 1; i >= 0; i--) {
    dst[pos + i] = v & 0xff;
    v = Math.floor(v / 256);
  }
}

async function write64BitXrefStreamCompact(
  writer: OpfsDiskStreamWriter,
  objNums: number[],
  genNums: number[],
  offsets: number[],
  rootRef: string | null,
  infoRef: string | null,
  maxObjNum: number
): Promise<void> {
  const xrefObjNum = maxObjNum + 1;
  const totalSize = xrefObjNum + 1;
  const count = objNums.length;

  // Index sort avoids cloning massive JS object arrays on 1,000,000+ pages!
  const order = new Int32Array(count + 1);
  for (let i = 0; i < count; i++) order[i] = i;
  order[count] = count;

  const xrefOffset = writer.byteCursor;
  objNums.push(xrefObjNum);
  genNums.push(0);
  offsets.push(xrefOffset);

  order.sort((a, b) => objNums[a] - objNums[b]);

  // Build sparse /Index runs
  const runs: Array<{ start: number; items: number[] }> = [];
  const types: number[] = [0];
  const f2: number[] = [0];
  const f3: number[] = [65535];
  runs.push({ start: 0, items: [0] });

  let prevObj = 0;
  for (let i = 0; i < order.length; i++) {
    const idx = order[i];
    const objN = objNums[idx];
    if (objN === prevObj) {
      // Latest revision wins
      const lastPos = types.length - 1;
      types[lastPos] = 1;
      f2[lastPos] = offsets[idx];
      f3[lastPos] = genNums[idx];
      continue;
    }
    const posIdx = types.length;
    types.push(1);
    f2.push(offsets[idx]);
    f3.push(genNums[idx]);

    const lastRun = runs[runs.length - 1];
    if (objN === lastRun.start + lastRun.items.length) {
      lastRun.items.push(posIdx);
    } else {
      runs.push({ start: objN, items: [posIdx] });
    }
    prevObj = objN;
  }

  const ENTRY_BYTES = 9; // [type:1][offset:6 (256 TB)][gen:2]
  const rawXref = new Uint8Array(types.length * ENTRY_BYTES);
  const indexParts: number[] = [];
  let wp = 0;
  for (const r of runs) {
    indexParts.push(r.start, r.items.length);
    for (let k = 0; k < r.items.length; k++) {
      const p = r.items[k];
      rawXref[wp] = types[p];
      writeBigEndianBytes(rawXref, wp + 1, f2[p], 6);
      writeBigEndianBytes(rawXref, wp + 7, f3[p], 2);
      wp += ENTRY_BYTES;
    }
  }

  let streamData: Uint8Array = rawXref;
  let filterPart = '';
  if (typeof CompressionStream !== 'undefined' && rawXref.byteLength >= 4096) {
    try {
      const cs = new CompressionStream('deflate');
      const ab = await new Response(new Blob([rawXref as unknown as BlobPart]).stream().pipeThrough(cs)).arrayBuffer();
      if (ab.byteLength < rawXref.byteLength) {
        streamData = new Uint8Array(ab);
        filterPart = ' /Filter /FlateDecode';
      }
    } catch {
      // keep raw
    }
  }

  const rootPart = rootRef ? ` /Root ${rootRef}` : '';
  const infoPart = infoRef ? ` /Info ${infoRef}` : '';
  const dict =
    `${xrefObjNum} 0 obj\n` +
    `<< /Type /XRef /Size ${totalSize} /W [1 6 2] /Index [${indexParts.join(' ')}]${rootPart}${infoPart}${filterPart} /Length ${streamData.byteLength} >>\n` +
    `stream\n`;

  await writer.writeAscii(dict);
  await writer.writeBytes(streamData);
  await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`);
}

// ============================================================================
// Core Turbo Streaming Engine (Coalesced Bulk Copies + Parallel Prefetch)
// ============================================================================

export async function runUltraDirectCompressInThread(
  file: File,
  options: CompressPdfOptions,
  isCancelled: () => boolean
): Promise<UltraDirectCompressResult> {
  const originalSize = file.size;
  if (originalSize <= 0) throw new Error(`"${file.name}" is empty (0 bytes).`);

  const band = resolvePresetBand(options);
  const targetRatio = computeTargetRatio(options, originalSize, band);
  const devProfile = getAutoDeviceProfile(originalSize);
  const forceGrayscale = Boolean(options.grayscale);
  const enhanceTextContrast = Boolean(options.enhanceTextContrast);
  const sharpenBoost = options.sharpenBoost !== false;
  const stripMetadata = options.stripMetadata !== false;
  // Balanced & Max-Quality use 5×–12× faster C++ Native Hardware JPEG (calibrated with itself!)
  const preferNativeTurbo = band === 'balanced' || band === 'max-quality';
  const processStartMs = performance.now();

  const onProgress = (pct: number, msg: string) => {
    options.onProgress?.(Math.max(0, Math.min(100, Math.round(pct))), msg);
  };

  const releaseWakeLock = await acquireWakeLock();
  let pool: UltraImageWorkerPool | null = null;
  let writer: OpfsDiskStreamWriter | null = null;
  let imageSeqReader: SequentialDiskReader | null = null;

  try {
    onProgress(1, 'Checking PDF header & device storage...');

    const trailer = await readPdfTrailerInfo(file);
    if (trailer.encrypted) {
      throw new Error(`"${file.name}" is password-protected. Please unlock it first before compressing.`);
    }

    const estimatedOutBytes = Math.max(16 * 1024, Math.round(originalSize * Math.min(1, targetRatio + 0.08)));
    if (!options.directFileHandle && originalSize >= 400 * 1024 * 1024) {
      const quotaCheck = await checkUltraDirectStorageQuota(estimatedOutBytes);
      if (!quotaCheck.ok) {
        const availMb = Math.round(quotaCheck.availableBytes / (1024 * 1024));
        const reqMb = Math.round(quotaCheck.requiredBytes / (1024 * 1024));
        throw new Error(
          `Not enough free browser storage (${availMb.toLocaleString()} MB available, ~${reqMb.toLocaleString()} MB needed). On Desktop Chrome/Edge choose "Save Directly to Disk", or split the PDF into smaller parts.`
        );
      }
    }

    // 1. Ping-pong double-buffered sequential scan (zero 32.25 MB bypass, zero O(N²) stalls!)
    const scan = await scanPdfObjectsSequential(
      file,
      devProfile.readAheadBytes,
      forceGrayscale,
      onProgress,
      isCancelled
    );
    if (scan.objects.length === 0) {
      throw new Error('Could not parse PDF structure for Ultra-Scale Direct compression.');
    }

    const latestObjByNum = new Map<number, IndexedObject>();
    let maxObjNum = 0;
    for (const obj of scan.objects) {
      latestObjByNum.set(obj.objNum, obj);
      if (obj.objNum > maxObjNum) maxObjNum = obj.objNum;
    }

    const candidates = scan.candidates
      .filter((c) => {
        const latest = latestObjByNum.get(c.objNum);
        return latest && latest.startOffset === c.startOffset;
      })
      .sort((a, b) => a.startOffset - b.startOffset);

    const candidateByObjNum = new Map<number, ImageCandidate>();
    for (const c of candidates) {
      candidateByObjNum.set(c.objNum, c);
    }

    const smaskRefCounts = new Map<number, number>();
    for (const o of latestObjByNum.values()) {
      if (o.dictText && o.dictText.includes('/SMask')) {
        const ms = o.dictText.matchAll(/\/SMask\s+(\d+)\s+\d+\s+R\b/g);
        for (const m of ms) {
          const sn = parseInt(m[1], 10) || 0;
          if (sn > 0) smaskRefCounts.set(sn, (smaskRefCounts.get(sn) || 0) + 1);
        }
      }
    }
    const smaskOverrides = new Map<number, { action: 'opaque' } | { action: 'resized'; bytes: Uint8Array; dict: string }>();
    // Skip blocking main-thread /SMask inflate/resize on large PDFs (>= 250 MB) to keep throughput maxed
    const allowSMaskCheck = originalSize < 250 * 1024 * 1024;
    const allowSMaskResize = originalSize < 120 * 1024 * 1024;

    const rootRef = trailer.rootRef || scan.rootRef;
    const infoRef = stripMetadata ? null : trailer.infoRef || scan.infoRef;
    const infoObjNum =
      stripMetadata && (trailer.infoRef || scan.infoRef)
        ? parseInt((trailer.infoRef || scan.infoRef)!.split(/\s+/)[0], 10)
        : -1;

    // 2. Stratified general calibration -> ONE uniform locked profile (FLAT top-level GPU workers!)
    pool = new UltraImageWorkerPool(devProfile.workerCount, file);
    const calib =
      band === 'lossless' || candidates.length === 0
        ? {
            textProfile: { scale: 1, quality: 0.92, sharpenStrength: 0, cleanPaper: false, crispChroma: true, encoder: 'native-turbo' as UltraEncoderKind, minLongEdgePx: 1400, minScaleFloor: 1, minQualityFloor: 0.85 },
            photoProfile: { scale: 1, quality: 0.92, sharpenStrength: 0, cleanPaper: false, crispChroma: true, encoder: 'native-turbo' as UltraEncoderKind, minLongEdgePx: 1400, minScaleFloor: 1, minQualityFloor: 0.85 },
            hitQualityFloor: false,
            predictedTotalBytes: originalSize,
            dominantKind: 'mixed' as const,
          }
        : await calibrateLockedProfiles(
            candidates,
            originalSize,
            targetRatio,
            band,
            pool,
            {
              forceGrayscale,
              enhanceTextContrast,
              sharpenBoost,
              ultraFastWasm: devProfile.ultraFastWasm,
              preferNativeTurbo: true,
              isMobile: devProfile.isMobile,
            },
            onProgress
          );

    if (isCancelled()) throw new Error('__PROCESSING_CANCELLED__');

    // 3. Coalesced high-throughput OPFS / Direct-to-Disk writer (FLAT top-level opfsSyncWriterWorker!)
    writer = new OpfsDiskStreamWriter({
      expectedBytes: Math.max(16 * 1024, Math.min(originalSize, calib.predictedTotalBytes)),
      stageBytes: devProfile.stageBytes,
      useSyncWorker: !options.directFileHandle,
      fastSyncWrite: true,
      skipSegmentVerify: true,
      directFileHandle: options.directFileHandle,
      segmentMaxBytes: devProfile.isMobile ? 128 * 1024 * 1024 : undefined,
    });

    await writer.writeAscii('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');

    const orderedObjects = [...latestObjByNum.values()]
      .filter((o) => o.objNum !== infoObjNum)
      .sort((a, b) => a.startOffset - b.startOffset);

    const xrefObjNums: number[] = [];
    const xrefGenNums: number[] = [];
    const xrefOffsets: number[] = [];

    let optimizedImagesCount = 0;
    let textImagesCount = 0;
    let photoImagesCount = 0;

    // 4. Single sequential RAM read-ahead -> zero-copy Transfer (<= 4 MB) -> GPU Workers!
    // Matches proven-fast Compress by Part: eliminates 12× concurrent OS File.slice() lock contention!
    imageSeqReader = new SequentialDiskReader(file, devProfile.readAheadBytes, true);
    const ZERO_COPY_MAX_BYTES = 4 * 1024 * 1024;
    const DUP_CACHE_ITEM_MAX = 256 * 1024;
    const DUP_CACHE_TOTAL_MAX = devProfile.isMobile ? 6 * 1024 * 1024 : 16 * 1024 * 1024;

    interface DupCacheEntry {
      srcBytes: Uint8Array;
      width: number;
      height: number;
      sourceFormat: UltraSourceFormat;
      res: UltraWorkerResponse;
    }
    const dupBuckets = new Map<string, DupCacheEntry[]>();
    let dupCacheBytes = 0;

    const fastHashBytes = (b: Uint8Array): number => {
      let h = 2166136261 >>> 0;
      const len = b.byteLength;
      const step = len > 256 ? Math.max(1, len >>> 5) : 1;
      for (let i = 0; i < len; i += step) {
        h ^= b[i];
        h = Math.imul(h, 16777619) >>> 0;
      }
      if (len > 0) {
        h ^= b[len - 1];
        h = Math.imul(h, 16777619) >>> 0;
      }
      return h >>> 0;
    };

    const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
      if (a.byteLength !== b.byteLength) return false;
      for (let i = 0; i < a.byteLength; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    };

    const lookupDupCache = (cand: ImageCandidate, srcView: Uint8Array): UltraWorkerResponse | null => {
      if (srcView.byteLength < 1024 || srcView.byteLength > DUP_CACHE_ITEM_MAX) return null;
      const key = `${srcView.byteLength}:${fastHashBytes(srcView)}:${cand.width}x${cand.height}:${cand.sourceFormat}`;
      const bucket = dupBuckets.get(key);
      if (!bucket) return null;
      for (const entry of bucket) {
        if (
          entry.width === cand.width &&
          entry.height === cand.height &&
          entry.sourceFormat === cand.sourceFormat &&
          bytesEqual(entry.srcBytes, srcView)
        ) {
          return entry.res;
        }
      }
      return null;
    };

    const storeDupCache = (cand: ImageCandidate, srcSnap: Uint8Array, res: UltraWorkerResponse): void => {
      if (!res.ok || res.type !== 'transcode-result') return;
      const outLen = res.jpegBytes ? res.jpegBytes.byteLength : 0;
      const entryCost = srcSnap.byteLength + outLen;
      if (dupCacheBytes + entryCost > DUP_CACHE_TOTAL_MAX) return;
      const key = `${srcSnap.byteLength}:${fastHashBytes(srcSnap)}:${cand.width}x${cand.height}:${cand.sourceFormat}`;
      let bucket = dupBuckets.get(key);
      if (!bucket) {
        bucket = [];
        dupBuckets.set(key, bucket);
      }
      bucket.push({
        srcBytes: srcSnap,
        width: cand.width,
        height: cand.height,
        sourceFormat: cand.sourceFormat,
        res,
      });
      dupCacheBytes += entryCost;
    };

    interface InFlightSlot {
      cand: ImageCandidate;
      streamBytes: number;
      promise: Promise<UltraWorkerResponse>;
      active: boolean;
      result: UltraWorkerResponse | null;
    }
    const slotsByObjNum = new Map<number, InFlightSlot>();
    let activeWorkerJobs = 0;
    let activeInFlightBytes = 0;
    let nextDispatchIdx = 0;
    let priming = false;
    let reprimeRequested = false;
    const maxReorderBuffered = devProfile.maxInFlight * 2;
    const compressStartMs = performance.now();

    const makeTranscodePromise = (
      cand: ImageCandidate,
      rawCopy?: ArrayBuffer
    ): Promise<UltraWorkerResponse> =>
      pool!.submitTranscode({
        type: 'transcode',
        rawBytes: rawCopy,
        fileStart: rawCopy ? undefined : cand.streamStart,
        fileLen: rawCopy ? undefined : cand.streamEnd - cand.streamStart,
        sourceFormat: cand.sourceFormat,
        width: cand.width,
        height: cand.height,
        bitsPerComponent: cand.bitsPerComponent,
        isFlateCompressed: cand.isFlateCompressed,
        flatePredictor: cand.flatePredictor,
        predictorColors: cand.predictorColors,
        predictorColumns: cand.predictorColumns,
        chainedAsciiFilter: cand.chainedAsciiFilter,
        indexedPalette: cand.indexedPalette,
        indexedBaseComps: cand.indexedBaseComps,
        invertColors: cand.invertColors,
        originalStreamBytes: cand.streamLength,
        forceGrayscale,
        enhanceTextContrast,
        sharpenBoost,
        ultraFastWasm: devProfile.ultraFastWasm,
        preferNativeTurbo: true,
        allowNativeFallback: true,
        docDominantKind: calib.dominantKind,
        isDeviceGrayPdf: cand.sourceFormat === 'raw-gray' || cand.predictorColors === 1,
        textProfile: calib.textProfile,
        photoProfile: calib.photoProfile,
      });

    const primeImageQueue = async (): Promise<void> => {
      if (band === 'lossless' || !pool || !imageSeqReader) return;
      if (priming) {
        reprimeRequested = true;
        return;
      }
      priming = true;
      try {
        do {
          reprimeRequested = false;
          while (
            nextDispatchIdx < candidates.length &&
            activeWorkerJobs < devProfile.maxInFlight &&
            slotsByObjNum.size < maxReorderBuffered &&
            activeInFlightBytes < devProfile.maxInFlightBytes
          ) {
            if (isCancelled()) return;
            const cand = candidates[nextDispatchIdx++];
            const streamLen = Math.max(0, cand.streamEnd - cand.streamStart);
            let rawCopy: ArrayBuffer | undefined;
            let dupSnap: Uint8Array | null = null;

            if (streamLen > 0 && streamLen <= ZERO_COPY_MAX_BYTES) {
              const view = await imageSeqReader.readRange(cand.streamStart, streamLen);
              const cached = lookupDupCache(cand, view);
              if (cached) {
                slotsByObjNum.set(cand.objNum, {
                  cand,
                  streamBytes: cand.streamLength,
                  promise: Promise.resolve(cached),
                  active: false,
                  result: cached,
                });
                continue;
              }
              const buf = new ArrayBuffer(view.byteLength);
              const copyArr = new Uint8Array(buf);
              copyArr.set(view);
              rawCopy = buf;
              if (view.byteLength <= DUP_CACHE_ITEM_MAX && dupCacheBytes < DUP_CACHE_TOTAL_MAX) {
                dupSnap = view.slice();
              }
            }

            const slot: InFlightSlot = {
              cand,
              streamBytes: cand.streamLength,
              promise: null as unknown as Promise<UltraWorkerResponse>,
              active: true,
              result: null,
            };
            activeWorkerJobs++;
            activeInFlightBytes += cand.streamLength;
            slot.promise = makeTranscodePromise(cand, rawCopy).then((res) => {
              slot.result = res;
              if (dupSnap) {
                storeDupCache(cand, dupSnap, res);
                dupSnap = null;
              }
              if (slot.active) {
                slot.active = false;
                activeWorkerJobs = Math.max(0, activeWorkerJobs - 1);
                activeInFlightBytes = Math.max(0, activeInFlightBytes - slot.streamBytes);
                void primeImageQueue();
              }
              return res;
            });
            slotsByObjNum.set(cand.objNum, slot);
          }
        } while (reprimeRequested && !isCancelled());
      } finally {
        priming = false;
      }
    };

    // Coalesce contiguous untouched object ranges into ONE bulk `writeFileSlice` directly from OS File!
    let runStart = -1;
    let runEnd = -1;
    const flushPendingRun = async (): Promise<void> => {
      if (runStart === -1 || runEnd <= runStart) {
        runStart = -1;
        runEnd = -1;
        return;
      }
      await writer!.writeFileSlice(file, runStart, runEnd - runStart);
      await writer!.writeAscii('\n');
      runStart = -1;
      runEnd = -1;
    };

    const yieldIfNeeded = createYieldController(16);
    const totalObjs = orderedObjects.length;
    let processedObjs = 0;
    let imagesDoneCount = 0;
    let inputBytesProcessed = 0;
    let lastProgressMs = 0;

    await primeImageQueue();

    for (const obj of orderedObjects) {
      if (isCancelled()) throw new Error('__PROCESSING_CANCELLED__');

      const smaskOverride = smaskOverrides.get(obj.objNum);
      const cand = candidateByObjNum.get(obj.objNum);
      const streamFilters =
        forceGrayscale && obj.isStream && !cand && obj.dictText.length > 0 && !obj.dictText.includes('/Image')
          ? extractFilterInfo(obj.dictText).filters
          : null;
      const needsVectorGrayCheck =
        Boolean(streamFilters) &&
        obj.streamEnd - obj.streamStart <= 512 * 1024 &&
        (streamFilters!.length === 0 || (streamFilters!.length === 1 && streamFilters![0] === 'FlateDecode'));

      // FAST PATH: untouched object -> coalesce directly into bulk byte range copy!
      if (!smaskOverride && (!cand || band === 'lossless') && !needsVectorGrayCheck) {
        if (runStart === -1) {
          runStart = obj.startOffset;
          runEnd = obj.endOffset;
          xrefObjNums.push(obj.objNum);
          xrefGenNums.push(obj.genNum);
          xrefOffsets.push(writer.byteCursor);
        } else if (obj.startOffset >= runEnd && obj.startOffset - runEnd <= 4) {
          xrefObjNums.push(obj.objNum);
          xrefGenNums.push(obj.genNum);
          xrefOffsets.push(writer.byteCursor + (obj.startOffset - runStart));
          runEnd = obj.endOffset;
        } else {
          await flushPendingRun();
          runStart = obj.startOffset;
          runEnd = obj.endOffset;
          xrefObjNums.push(obj.objNum);
          xrefGenNums.push(obj.genNum);
          xrefOffsets.push(writer.byteCursor);
        }
        inputBytesProcessed += Math.max(0, obj.endOffset - obj.startOffset);
        processedObjs++;
        continue;
      }

      await flushPendingRun();

      if (smaskOverride && smaskOverride.action === 'opaque') {
        inputBytesProcessed += Math.max(0, obj.endOffset - obj.startOffset);
        processedObjs++;
        continue;
      }

      xrefObjNums.push(obj.objNum);
      xrefGenNums.push(obj.genNum);
      xrefOffsets.push(writer.byteCursor);

      if (smaskOverride && smaskOverride.action === 'resized') {
        await writer.writeAscii(`${obj.objNum} ${obj.genNum} obj\n${smaskOverride.dict}\nstream\n`);
        await writer.writeBytes(smaskOverride.bytes);
        await writer.writeAscii('\nendstream\nendobj\n');
      } else if (cand && band !== 'lossless') {
        let slot = slotsByObjNum.get(cand.objNum);
        if (!slot && pool) {
          await primeImageQueue();
          slot = slotsByObjNum.get(cand.objNum);
        }
        if (!slot && pool) {
          const streamLen = Math.max(0, cand.streamEnd - cand.streamStart);
          let rawCopy: ArrayBuffer | undefined;
          if (streamLen > 0 && streamLen <= ZERO_COPY_MAX_BYTES && imageSeqReader) {
            const view = await imageSeqReader.readRange(cand.streamStart, streamLen);
            const buf = new ArrayBuffer(view.byteLength);
            new Uint8Array(buf).set(view);
            rawCopy = buf;
          }
          const newSlot: InFlightSlot = {
            cand,
            streamBytes: cand.streamLength,
            promise: null as unknown as Promise<UltraWorkerResponse>,
            active: true,
            result: null,
          };
          activeWorkerJobs++;
          activeInFlightBytes += cand.streamLength;
          newSlot.promise = makeTranscodePromise(cand, rawCopy).then((res) => {
            newSlot.result = res;
            if (newSlot.active) {
              newSlot.active = false;
              activeWorkerJobs = Math.max(0, activeWorkerJobs - 1);
              activeInFlightBytes = Math.max(0, activeInFlightBytes - newSlot.streamBytes);
              void primeImageQueue();
            }
            return res;
          });
          slotsByObjNum.set(cand.objNum, newSlot);
          slot = newSlot;
        }

        const res = slot!.result ?? (await slot!.promise);
        slotsByObjNum.delete(cand.objNum);
        void primeImageQueue();
        imagesDoneCount++;

        if (res.ok && res.type === 'transcode-result') {
          if (res.kind === 'text-scan') textImagesCount++;
          else photoImagesCount++;

          let stripSMask = false;
          if (
            allowSMaskCheck &&
            cand.smaskObjNum > 0 &&
            (smaskRefCounts.get(cand.smaskObjNum) || 0) === 1
          ) {
            const smObj = latestObjByNum.get(cand.smaskObjNum);
            if (smObj && smObj.startOffset > obj.startOffset) {
              const targetW = !res.skip && res.width > 0 ? res.width : cand.width;
              const targetH = !res.skip && res.height > 0 ? res.height : cand.height;
              const smRes = await inspectAndProcessSMask(file, smObj, targetW, targetH, allowSMaskResize);
              if (smRes.action === 'opaque') {
                stripSMask = true;
                smaskOverrides.set(cand.smaskObjNum, smRes);
              } else if (smRes.action === 'resized' && !res.skip) {
                smaskOverrides.set(cand.smaskObjNum, smRes);
              }
            }
          }

          if (!res.skip && res.jpegBytes && res.jpegBytes.byteLength > 0) {
            const newDict = buildUpdatedImageDict(
              cand.dictText,
              res.width,
              res.height,
              res.isGrayscale,
              res.jpegBytes.byteLength,
              stripSMask
            );
            await writer.writeAscii(`${obj.objNum} ${obj.genNum} obj\n${newDict}\nstream\n`);
            await writer.writeBytes(new Uint8Array(res.jpegBytes));
            await writer.writeAscii('\nendstream\nendobj\n');
            optimizedImagesCount++;
          } else if (stripSMask) {
            const origStream = new Uint8Array(await file.slice(obj.streamStart, obj.streamEnd).arrayBuffer());
            const updatedDict = obj.dictText
              .replace(/\/SMask\s+\d+\s+\d+\s+R\b/g, '')
              .replace(/\s+/g, ' ')
              .trim();
            await writer.writeAscii(`${obj.objNum} ${obj.genNum} obj\n${updatedDict}\nstream\n`);
            await writer.writeBytes(origStream);
            await writer.writeAscii('\nendstream\nendobj\n');
            optimizedImagesCount++;
          } else {
            await writer.writeFileSlice(file, obj.startOffset, obj.endOffset - obj.startOffset);
            await writer.writeAscii('\n');
          }
        } else {
          await writer.writeFileSlice(file, obj.startOffset, obj.endOffset - obj.startOffset);
          await writer.writeAscii('\n');
        }
      } else if (needsVectorGrayCheck) {
        const isFlateContent = streamFilters![0] === 'FlateDecode';
        const rawBytes = new Uint8Array(await file.slice(obj.streamStart, obj.streamEnd).arrayBuffer());
        const decodedBytes = isFlateContent ? await inflateStreamNative(rawBytes) : rawBytes;
        let wroteModified = false;
        if (decodedBytes && decodedBytes.byteLength <= 4 * 1024 * 1024) {
          const text = LATIN1_DEC.decode(decodedBytes);
          if (/\b(?:rg|RG|k|K)\b/.test(text)) {
            const conv = convertVectorColorsToGrayscaleText(text);
            if (conv.changed) {
              const rawOut = ASCII_ENC.encode(conv.text);
              const finalOut = isFlateContent ? (await deflateStreamNative(rawOut)) || rawOut : rawOut;
              const useFlate = isFlateContent && finalOut !== rawOut;
              let updatedDict = obj.dictText.replace(/\/Length\s+\d+(?:\s+\d+\s+R)?/, `/Length ${finalOut.byteLength}`);
              if (isFlateContent && !useFlate) {
                updatedDict = updatedDict.replace(/\/Filter\s*\/FlateDecode\b/, '');
              }
              await writer.writeAscii(`${obj.objNum} ${obj.genNum} obj\n${updatedDict}\nstream\n`);
              await writer.writeBytes(finalOut);
              await writer.writeAscii('\nendstream\nendobj\n');
              wroteModified = true;
            }
          }
        }
        if (!wroteModified) {
          await writer.writeFileSlice(file, obj.startOffset, obj.endOffset - obj.startOffset);
          await writer.writeAscii('\n');
        }
      }

      inputBytesProcessed += Math.max(0, obj.endOffset - obj.startOffset);
      processedObjs++;
      const now = performance.now();
      if (now - lastProgressMs >= 120 || processedObjs === totalObjs) {
        lastProgressMs = now;
        const pct = 23 + Math.round((processedObjs / Math.max(1, totalObjs)) * 72);
        const elapsed = now - compressStartMs;
        // Report `imagesDoneCount` (every processed image, not excluding skips!) so ETA is accurate
        onProgress(
          pct,
          `Compress ${imagesDoneCount.toLocaleString()}/${candidates.length.toLocaleString()} imgs · ${formatBytesMb(inputBytesProcessed)} / ${formatBytesMb(originalSize)}${formatMbSec(inputBytesProcessed, elapsed)}${formatImgsSec(imagesDoneCount, elapsed)}`
        );
      }
      await yieldIfNeeded();
    }

    await flushPendingRun();

    onProgress(97, `Finalize · Writing 64-bit XRef index (${xrefObjNums.length.toLocaleString()} objects)...`);
    await write64BitXrefStreamCompact(writer, xrefObjNums, xrefGenNums, xrefOffsets, rootRef, infoRef, maxObjNum);

    const outBlob = await writer.finish('application/pdf');
    const savedDirectlyToDisk = Boolean(writer.savedToDirectFile);
    const compressedSize = outBlob.size || writer.byteCursor;
    const savedBytes = Math.max(0, originalSize - compressedSize);
    const savedPercent = originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0;
    const ratioAchieved = originalSize > 0 ? compressedSize / originalSize : 1;

    const withinTarget =
      band === 'balanced'
        ? ratioAchieved <= 0.505
        : band === 'smallest'
          ? ratioAchieved <= 0.205
          : band === 'target-size' && options.targetSizeBytes
            ? compressedSize <= options.targetSizeBytes * 1.03
            : true;

    const effectivePages = Math.max(1, scan.pageCount || trailer.estimatedPages || 1);
    const methodUsed: CompressPdfResult['methodUsed'] =
      band === 'lossless'
        ? 'lossless'
        : forceGrayscale
          ? 'grayscale-recompressed'
          : 'vector-image-optimized';

    const totalSec = Math.max(0.1, (performance.now() - processStartMs) / 1000);
    onProgress(
      100,
      `Done in ${totalSec.toFixed(1)}s · ${formatBytesMb(originalSize)} → ${formatBytesMb(compressedSize)} (${savedPercent}% saved)${formatMbSec(originalSize, totalSec * 1000)}`
    );

    return {
      bytes: new Uint8Array(0),
      blob: outBlob,
      originalSize,
      compressedSize,
      savedBytes,
      savedPercent,
      pageCount: effectivePages,
      processedPages: effectivePages,
      methodUsed,
      appliedDpi: Math.round(150 * calib.textProfile.scale),
      appliedQuality: calib.textProfile.quality,
      optimizedImagesCount,
      withinTarget,
      savedDirectlyToDisk,
      textImagesCount,
      photoImagesCount,
      hitQualityFloor: calib.hitQualityFloor,
      presetBand: band,
    };
  } catch (err) {
    if (writer) await writer.abort().catch(() => {});
    throw err;
  } finally {
    pool?.dispose();
    imageSeqReader?.release();
    releaseWakeLock?.();
  }
}

/**
 * Flat Top-Level Worker Entry Point:
 * Runs lightweight async coordinator on main thread (with 16 ms UI yield slices, zero UI lag)
 * and spawns FLAT top-level image workers + OPFS sync writer worker — matching proven-fast Compress by Part.
 */
export async function runUltraDirectCompressEngine(
  file: File,
  options: CompressPdfOptions
): Promise<UltraDirectCompressResult> {
  let cancelled = false;
  const unregister = registerCancelableTask(() => {
    cancelled = true;
  });
  try {
    return await runUltraDirectCompressInThread(file, options, () => cancelled);
  } finally {
    unregister();
  }
}

export { extractWorkerOpfsDescriptorMeta };
