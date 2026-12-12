/**
 * Ultra-Scale Split PDF Engine (10 GB+ & 1,000,000+ Pages + 4 GB Mobile Cool & Safe Guard)
 *
 * 100% isolated from `Compress by Part v2` and `buildDiskSlicedPdfPart`.
 *
 * Key Architectural Upgrades:
 *  1. O(1) Instant Page Counter (`countPdfPagesUltraFast`):
 *     Reads ONLY `/Root -> /Pages -> /Count` via 2 disk slices (< 50 ms, < 5 MB RAM even on 10 Lakh+ pages).
 *  2. O(log N) Lazy `/Pages` Tree Seeker:
 *     Skips entire non-overlapping `/Pages` subtrees using `/Count` so extracting e.g. pages 500,001–500,500
 *     from a 10 GB / 10 Lakh-page PDF finishes in seconds with minimal disk I/O.
 *  3. Two-Pass Zero-Heap Bitset BFS (`Uint8Array` bitsets + `Uint32Array` maps + iterative quicksort):
 *     Never caches parsed dict ASTs across objects and never loads unselected pages into RAM.
 *     Keeps peak JS RAM around ~20–90 MB even for 1,000,000+ pages!
 *  4. Balanced B-Tree `/Pages` Hierarchy (max 128–256 kids per `/Pages` node):
 *     Prevents giant flat `/Kids` strings so 80,000–1,000,000+ page split PDFs open instantly in Acrobat/Chrome.
 *  5. Automatic 64-Bit PDF 1.5+ Cross-Reference Stream (`/Type /XRef`, `/W [1 6 2]`):
 *     Breaks the 9.31 GB classic 10-digit ASCII `xref` limit (supports up to 256 TB offsets).
 *  6. Adaptive Mobile Thermal & Storage Safety Guard (`cool` / `balanced` / `turbo`):
 *     - Auto-detects 4 GB RAM mobile devices -> 6 MB sliding window, 8 MB thermal-breathing micro-pauses
 *       so UFS/eMMC flash & SoC stay cool without crashing or draining battery.
 *     - Storage quota pre-check (`navigator.storage.estimate`) + immediate per-part OPFS cleanup after ZIP copy.
 *     - Direct-to-Disk (`showSaveFilePicker`) & Direct-to-Folder (`showDirectoryPicker`) streaming on Desktop
 *       for zero OPFS quota usage and zero giant-ZIP double-copy.
 */

import { detectDeviceFormFactor } from './pdfHeavyShared';
import { registerCancelableTask } from './workerRegistry';
import {
  isProcessingCancelledError,
  PROCESSING_CANCELLED_TOKEN,
} from '../../qpdfWasmEngine';

import {
  bytesToLatin1,
  collectIndirectRefsFromBytes,
  DiskSliceEncryptedPdfError,
  isIntegerString,
  PdfDiskDocument,
  readTokenBounds,
  type PdfVal,
} from './diskSlicePdfSplitter';
import {
  createYieldController,
  disposeOpfsBlobNow,
  OpfsDiskStreamWriter,
  OpfsStreamingZipBuilder,
  SequentialDiskReader,
} from './opfsDiskStreamWriter';
import { ensureUnlockedPdfFileForProcessing } from './heavyStreamUtils';

let ultraSplitCancelled = false;
function throwIfCancelled(): void {
  if (ultraSplitCancelled) {
    throw new Error(PROCESSING_CANCELLED_TOKEN);
  }
}

const ASCII_ENCODER = new TextEncoder();
const PDF_BINARY_HEADER = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a,
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
]);

// ============================================================================
// Public Types & Adaptive Device Safety Profiles
// ============================================================================

export type UltraSplitSafetyMode = 'auto' | 'cool' | 'balanced' | 'turbo';

export type UltraSplitMode =
  | 'range'
  | 'every-page'
  | 'fixed-chunks'
  | 'multi-ranges'
  | 'odd-even'
  | 'equal-parts'
  | 'target-size';

export interface UltraSplitDeviceProfile {
  tier: 'cool' | 'balanced' | 'turbo';
  label: string;
  shortBadge: string;
  readAheadBytes: number;
  bfsBatchSize: number;
  thermalBytesInterval: number;
  thermalYieldMs: number;
  uiYieldBudgetMs: number;
  enablePrefetch: boolean;
  maxBTreeKids: number;
  isMobileOrLowRam: boolean;
  deviceRamGb: number;
}

export interface UltraSplitOptions {
  mode: UltraSplitMode;
  rangeInput?: string;
  chunkSize?: number;
  equalPartsCount?: number;
  targetPartSizeMb?: number;
  reverseOrder?: boolean;
  prefix?: string;
  compressOutput?: boolean;
  password?: string;
  safetyMode?: UltraSplitSafetyMode;
  /** Desktop Chrome/Edge direct single-file output handle (0 MB OPFS quota) */
  directFileHandle?: FileSystemFileHandle;
  /** Desktop Chrome/Edge direct folder output handle (writes each split part directly as .pdf, no giant ZIP!) */
  directDirectoryHandle?: FileSystemDirectoryHandle;
  onProgress?: (pct: number, msg: string) => void;
}

export interface UltraSplitResult {
  blob: Blob;
  isZip: boolean;
  outputCount: number;
  totalPagesExtracted: number;
  ext: 'pdf' | 'zip';
  savedDirectlyToDisk?: boolean;
  savedDirectlyToFolder?: boolean;
  savedFileNames?: string[];
  totalOutputBytes?: number;
  deviceProfileLabel?: string;
}

export function resolveUltraSplitDeviceProfile(
  safetyMode: UltraSplitSafetyMode = 'auto'
): UltraSplitDeviceProfile {
  const form = detectDeviceFormFactor();
  const navMem =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;
  const deviceRamGb = typeof navMem === 'number' && navMem > 0 ? navMem : form.isMobile ? 4 : 8;
  const cpuCores =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : form.isMobile
        ? 4
        : 8;

  const isMobileOrLowRam = form.isMobile || deviceRamGb <= 4;

  let resolvedTier: 'cool' | 'balanced' | 'turbo';
  if (safetyMode === 'cool' || safetyMode === 'balanced' || safetyMode === 'turbo') {
    resolvedTier = safetyMode;
  } else if (isMobileOrLowRam) {
    resolvedTier = 'cool';
  } else if (form.isTablet || deviceRamGb <= 8 || cpuCores <= 6) {
    resolvedTier = 'balanced';
  } else {
    resolvedTier = 'turbo';
  }

  if (resolvedTier === 'cool') {
    return {
      tier: 'cool',
      label: `Cool & Safe Guard (${deviceRamGb} GB RAM · Low-Heat Mobile Pacing)`,
      shortBadge: 'Cool & Safe',
      readAheadBytes: 6 * 1024 * 1024,
      bfsBatchSize: 48,
      thermalBytesInterval: 8 * 1024 * 1024,
      thermalYieldMs: 12,
      uiYieldBudgetMs: 36,
      enablePrefetch: false,
      maxBTreeKids: 128,
      isMobileOrLowRam,
      deviceRamGb,
    };
  }

  if (resolvedTier === 'balanced') {
    return {
      tier: 'balanced',
      label: `Balanced Stream (${deviceRamGb} GB RAM · 16 MB Read-Ahead)`,
      shortBadge: 'Balanced',
      readAheadBytes: 16 * 1024 * 1024,
      bfsBatchSize: 96,
      thermalBytesInterval: 32 * 1024 * 1024,
      thermalYieldMs: 4,
      uiYieldBudgetMs: 48,
      enablePrefetch: true,
      maxBTreeKids: 128,
      isMobileOrLowRam,
      deviceRamGb,
    };
  }

  return {
    tier: 'turbo',
    label: `Turbo SSD Stream (${deviceRamGb} GB+ · 32 MB Double-Buffered)`,
    shortBadge: 'Turbo SSD',
    readAheadBytes: 32 * 1024 * 1024,
    bfsBatchSize: 160,
    thermalBytesInterval: 0,
    thermalYieldMs: 0,
    uiYieldBudgetMs: 55,
    enablePrefetch: true,
    maxBTreeKids: 256,
    isMobileOrLowRam,
    deviceRamGb,
  };
}

// ============================================================================
// Compact Interval Range Parser (Zero 1M-Element Allocations!)
// ============================================================================

export interface PageInterval {
  /** 1-based inclusive start (may be > end if reverse, unless parity step is used) */
  start: number;
  /** 1-based inclusive end */
  end: number;
  /** 1 for contiguous, 2 for odd/even parity runs */
  step: number;
  /** True if iterating downward from max(start, end) to min(start, end) */
  descending: boolean;
}

export function parsePageIntervalsCompact(
  rangeText: string | undefined,
  totalPages: number
): PageInterval[] {
  if (totalPages <= 0) return [];
  const raw = (rangeText || '').trim();
  if (!raw || /^all$/i.test(raw)) {
    return [{ start: 1, end: totalPages, step: 1, descending: false }];
  }

  const tokens = raw
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const out: PageInterval[] = [];
  for (const tok of tokens) {
    if (/^all$/i.test(tok)) {
      out.push({ start: 1, end: totalPages, step: 1, descending: false });
      continue;
    }
    if (/^odd$/i.test(tok)) {
      const lastOdd = totalPages % 2 === 1 ? totalPages : totalPages - 1;
      if (lastOdd >= 1) out.push({ start: 1, end: lastOdd, step: 2, descending: false });
      continue;
    }
    if (/^even$/i.test(tok)) {
      const lastEven = totalPages % 2 === 0 ? totalPages : totalPages - 1;
      if (lastEven >= 2) out.push({ start: 2, end: lastEven, step: 2, descending: false });
      continue;
    }

    const dashIdx = tok.indexOf('-');
    if (dashIdx >= 0) {
      const leftStr = tok.slice(0, dashIdx).trim();
      const rightStr = tok.slice(dashIdx + 1).trim();
      const a = leftStr === '' ? 1 : parseInt(leftStr, 10);
      const b =
        rightStr === '' || /^(end|last|z)$/i.test(rightStr)
          ? totalPages
          : parseInt(rightStr, 10);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const ca = Math.max(1, Math.min(totalPages, a));
      const cb = Math.max(1, Math.min(totalPages, b));
      if (ca <= cb) {
        out.push({ start: ca, end: cb, step: 1, descending: false });
      } else {
        out.push({ start: cb, end: ca, step: 1, descending: true });
      }
    } else {
      const n = parseInt(tok, 10);
      if (Number.isFinite(n) && n >= 1 && n <= totalPages) {
        out.push({ start: n, end: n, step: 1, descending: false });
      }
    }
  }
  return out;
}

export function countIntervalPages(intervals: PageInterval[]): number {
  let total = 0;
  for (const iv of intervals) {
    const lo = Math.min(iv.start, iv.end);
    const hi = Math.max(iv.start, iv.end);
    if (hi < lo) continue;
    const step = Math.max(1, iv.step);
    total += Math.floor((hi - lo) / step) + 1;
  }
  return total;
}

export function reverseIntervals(intervals: PageInterval[]): PageInterval[] {
  const out: PageInterval[] = [];
  for (let i = intervals.length - 1; i >= 0; i--) {
    const iv = intervals[i];
    out.push({
      start: iv.start,
      end: iv.end,
      step: iv.step,
      descending: !iv.descending,
    });
  }
  return out;
}

/**
 * O(tokens) UI helper: Checks if a specific 1-based page number is included in `rangeText`
 * without EVER allocating a 1,000,000-element array or Set!
 */
export function isPageInRangeText(
  pageNum: number,
  rangeText: string | undefined,
  totalPages: number
): boolean {
  if (pageNum < 1 || pageNum > totalPages) return false;
  const intervals = parsePageIntervalsCompact(rangeText, totalPages);
  for (const iv of intervals) {
    const lo = Math.min(iv.start, iv.end);
    const hi = Math.max(iv.start, iv.end);
    if (pageNum >= lo && pageNum <= hi) {
      if (iv.step <= 1) return true;
      if ((pageNum - lo) % iv.step === 0) return true;
    }
  }
  return false;
}

/**
 * O(tokens) UI helper: Counts total selected pages in `rangeText` (clamped to `totalPages`)
 * without allocating any page arrays.
 */
export function countSelectedPagesInRangeText(
  rangeText: string | undefined,
  totalPages: number
): number {
  if (totalPages <= 0) return 0;
  return countIntervalPages(parsePageIntervalsCompact(rangeText, totalPages));
}

export function sliceIntervals(
  intervals: PageInterval[],
  startOffsetZeroBased: number,
  takeCount: number
): PageInterval[] {
  if (takeCount <= 0 || intervals.length === 0) return [];
  const out: PageInterval[] = [];
  let skipped = 0;
  let remaining = takeCount;

  for (const iv of intervals) {
    const lo = Math.min(iv.start, iv.end);
    const hi = Math.max(iv.start, iv.end);
    const step = Math.max(1, iv.step);
    const len = Math.floor((hi - lo) / step) + 1;
    if (skipped + len <= startOffsetZeroBased) {
      skipped += len;
      continue;
    }

    const localStartIdx = Math.max(0, startOffsetZeroBased - skipped);
    const avail = len - localStartIdx;
    const take = Math.min(avail, remaining);
    if (take > 0) {
      if (!iv.descending) {
        const s = lo + localStartIdx * step;
        const e = s + (take - 1) * step;
        out.push({ start: s, end: e, step, descending: false });
      } else {
        const topVal = hi - localStartIdx * step;
        const botVal = topVal - (take - 1) * step;
        out.push({ start: botVal, end: topVal, step, descending: true });
      }
      remaining -= take;
    }
    skipped += len;
    if (remaining <= 0) break;
  }

  return out;
}

function getFirstLastPageOfIntervals(intervals: PageInterval[]): { first: number; last: number } {
  if (intervals.length === 0) return { first: 1, last: 1 };
  const f = intervals[0];
  const l = intervals[intervals.length - 1];
  const first = f.descending ? Math.max(f.start, f.end) : Math.min(f.start, f.end);
  const last = l.descending ? Math.min(l.start, l.end) : Math.max(l.start, l.end);
  return { first, last };
}

// ============================================================================
// Runtime Safety Guards (Wake Lock + Unload Guard + Storage Quota Pre-Check)
// ============================================================================

export function acquireSplitRuntimeGuard(fileSizeBytes: number): () => void {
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

export async function checkBrowserStorageForOpfsSplit(
  estimatedNeededBytes: number,
  isMobileOrLowRam: boolean
): Promise<void> {
  if (estimatedNeededBytes < 120 * 1024 * 1024) return;
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.estimate !== 'function'
    ) {
      return;
    }
    const est = await navigator.storage.estimate();
    const quota = typeof est.quota === 'number' ? est.quota : 0;
    const usage = typeof est.usage === 'number' ? est.usage : 0;
    if (quota <= 0) return;
    const available = Math.max(0, quota - usage);
    // On Mobile Chrome/WebView, storage.estimate() often reports an artificially small initial quota
    // before expanding dynamically, and OpfsDiskStreamWriter has lossless quota fallback.
    // Only hard-block when storage is critically low (< 32 MB) or clearly exceeds the total quota.
    const criticallyLow = available < 32 * 1024 * 1024;
    const clearlyImpossible = isMobileOrLowRam
      ? estimatedNeededBytes > quota * 0.98
      : available < estimatedNeededBytes + 64 * 1024 * 1024;
    if (criticallyLow || clearlyImpossible) {
      const availGb = (available / (1024 * 1024 * 1024)).toFixed(2);
      const reqGb = ((estimatedNeededBytes + 64 * 1024 * 1024) / (1024 * 1024 * 1024)).toFixed(2);
      throw new Error(
        isMobileOrLowRam
          ? `Not enough free browser storage (${availGb} GB free, ~${reqGb} GB needed for this output). Free up storage space or process a smaller page range at a time.`
          : `Not enough free browser storage (${availGb} GB free, ~${reqGb} GB needed). Enable Direct-to-Disk / Direct-to-Folder saving or process a smaller range.`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Not enough free browser storage')) {
      throw err;
    }
    // Ignore unsupported storage.estimate() environments
  }
}

// ============================================================================
// O(1) Instant Page Counter (Reads ONLY /Root -> /Pages -> /Count!)
// ============================================================================

const instantPageCountCache = new WeakMap<File, Promise<number>>();

/**
 * Counts exact pages on up to 10 GB+ / 1,000,000+ page PDFs in ~30–120 ms using < 5 MB RAM
 * by reading ONLY the XRef header and `/Root -> /Pages -> /Count` (never walking 1M leaf pages!).
 */
export async function countPdfPagesUltraFast(file: File): Promise<number> {
  const existing = instantPageCountCache.get(file);
  if (existing) return existing;

  const task = (async () => {
    const doc = new PdfDiskDocument(file);
    await doc.init(undefined, { skipPageTree: true });
    const catalog = await doc.readObject(doc.rootObjNum);
    if (
      !catalog ||
      catalog.kind !== 'plain' ||
      !catalog.value ||
      typeof catalog.value !== 'object' ||
      catalog.value.type !== 'dict'
    ) {
      return 0;
    }
    const pagesRef = catalog.value.map.get('Pages');
    if (!pagesRef || typeof pagesRef !== 'object' || pagesRef.type !== 'ref') {
      return 0;
    }
    const pagesRoot = await doc.readObject(pagesRef.num);
    doc.clearReadCache();
    doc.clearObjStmCache();
    if (
      !pagesRoot ||
      pagesRoot.kind !== 'plain' ||
      !pagesRoot.value ||
      typeof pagesRoot.value !== 'object' ||
      pagesRoot.value.type !== 'dict'
    ) {
      return 0;
    }
    const countVal = pagesRoot.value.map.get('Count');
    if (typeof countVal === 'number' && Number.isFinite(countVal) && countVal > 0) {
      return Math.floor(countVal);
    }
    return 0;
  })();

  instantPageCountCache.set(file, task);
  try {
    return await task;
  } catch (err) {
    instantPageCountCache.delete(file);
    throw err;
  }
}

// ============================================================================
// Lazy O(log N) Page-Tree Seeker (Skips Unused Subtrees via /Count!)
// ============================================================================

interface InheritedAttrEntry {
  raw: Map<string, Uint8Array>;
  refs: number[];
}

export interface ResolvedPartPages {
  /** Ordered 1-based selected page object numbers (flat TypedArray: 4 MB per 1M pages!) */
  pageObjNums: Uint32Array;
  /** Index into `inheritedPool` for each selected page (2 MB per 1M pages!) */
  inheritIndices: Uint16Array;
  /** Deduplicated inherited attribute palettes from ancestor `/Pages` nodes */
  inheritedPool: InheritedAttrEntry[];
  /** All `/Pages` tree container object numbers visited during resolution */
  pagesTreeObjNums?: Set<number>;
}

const INHERITABLE_KEYS = ['MediaBox', 'CropBox', 'Resources', 'Rotate'];

async function isLeafPageQuick(doc: PdfDiskDocument, objNum: number): Promise<boolean> {
  const obj = await doc.readObject(objNum);
  if (
    !obj ||
    obj.kind !== 'plain' ||
    !obj.value ||
    typeof obj.value !== 'object' ||
    obj.value.type !== 'dict'
  ) {
    return false;
  }
  const typeVal = obj.value.map.get('Type');
  const typeName =
    typeVal && typeof typeVal === 'object' && typeVal.type === 'name' ? typeVal.value : '';
  return typeName === 'Page' && !obj.value.map.has('Kids');
}

function getIntervalBounds(intervals: PageInterval[]): { minPage: number; maxPage: number } {
  let minPage = Number.MAX_SAFE_INTEGER;
  let maxPage = 0;
  for (const iv of intervals) {
    const lo = Math.min(iv.start, iv.end);
    const hi = Math.max(iv.start, iv.end);
    if (lo < minPage) minPage = lo;
    if (hi > maxPage) maxPage = hi;
  }
  return { minPage, maxPage };
}

function rangeOverlapsIntervals(
  rangeLo: number,
  rangeHi: number,
  intervals: PageInterval[]
): boolean {
  for (const iv of intervals) {
    const lo = Math.min(iv.start, iv.end);
    const hi = Math.max(iv.start, iv.end);
    if (rangeLo <= hi && rangeHi >= lo) return true;
  }
  return false;
}

export async function resolvePartPagesLazy(
  doc: PdfDiskDocument,
  rootPagesObjNum: number,
  intervals: PageInterval[],
  allowCountSkip: boolean,
  yieldIfNeeded: () => Promise<void>,
  onScanProgress?: (found: number, target: number) => void,
  checkCancelled: () => void = throwIfCancelled
): Promise<ResolvedPartPages> {
  const totalWanted = countIntervalPages(intervals);
  if (totalWanted <= 0) {
    return {
      pageObjNums: new Uint32Array(0),
      inheritIndices: new Uint16Array(0),
      inheritedPool: [{ raw: new Map(), refs: [] }],
    };
  }

  const { minPage, maxPage } = getIntervalBounds(intervals);
  const span = maxPage - minPage + 1;
  // Use dense flat TypedArray whenever span <= 2.5M and reasonably dense; else sparse Map
  const useDenseSpan = span <= 2_500_000 && totalWanted * 10 >= span;
  const denseObjNums = useDenseSpan ? new Uint32Array(span) : null;
  const denseInheritIdx = useDenseSpan ? new Uint16Array(span) : null;
  const sparseObjMap = useDenseSpan ? null : new Map<number, number>();
  const sparseInheritMap = useDenseSpan ? null : new Map<number, number>();

  const inheritedPool: InheritedAttrEntry[] = [{ raw: new Map(), refs: [] }];
  let foundInSpan = 0;
  let currentPageCursor = 1; // 1-based leaf index cursor
  const visitedNodes = new Set<number>();
  const pagesTreeObjNums = new Set<number>();
  let visitedCounter = 0;

  const recordLeafPage = (pageOneBased: number, objNum: number, inheritIdx: number) => {
    if (pageOneBased < minPage || pageOneBased > maxPage) return;
    if (useDenseSpan) {
      const idx = pageOneBased - minPage;
      if (denseObjNums![idx] === 0) {
        denseObjNums![idx] = objNum;
        denseInheritIdx![idx] = inheritIdx;
        foundInSpan++;
      }
    } else if (rangeOverlapsIntervals(pageOneBased, pageOneBased, intervals)) {
      if (!sparseObjMap!.has(pageOneBased)) {
        sparseObjMap!.set(pageOneBased, objNum);
        sparseInheritMap!.set(pageOneBased, inheritIdx);
        foundInSpan++;
      }
    }
  };

  const walk = async (
    nodeObjNum: number,
    preloadedObj: Awaited<ReturnType<PdfDiskDocument['readObject']>>,
    inheritIdx: number,
    depth: number
  ): Promise<void> => {
    if (depth > 96 || visitedNodes.has(nodeObjNum)) return;
    checkCancelled();
    visitedNodes.add(nodeObjNum);
    visitedCounter++;

    const obj = preloadedObj || (await doc.readObject(nodeObjNum));
    if (
      !obj ||
      obj.kind !== 'plain' ||
      !obj.value ||
      typeof obj.value !== 'object' ||
      obj.value.type !== 'dict'
    ) {
      return;
    }

    const dict = obj.value.map;
    const typeVal = dict.get('Type');
    const typeName =
      typeVal && typeof typeVal === 'object' && typeVal.type === 'name' ? typeVal.value : '';
    const kidsVal = dict.get('Kids');

    if (typeName === 'Pages' || (typeName !== 'Page' && kidsVal)) {
      pagesTreeObjNums.add(nodeObjNum);
      const declaredCountRaw = dict.get('Count');
      const declaredCount =
        typeof declaredCountRaw === 'number' && Number.isFinite(declaredCountRaw) && declaredCountRaw >= 0
          ? Math.floor(declaredCountRaw)
          : -1;

      // O(log N) Subtree Skip! If this entire /Pages branch doesn't intersect ANY requested interval, skip it!
      if (
        allowCountSkip &&
        declaredCount > 0 &&
        !rangeOverlapsIntervals(currentPageCursor, currentPageCursor + declaredCount - 1, intervals)
      ) {
        currentPageCursor += declaredCount;
        return;
      }

      // Check if this /Pages node introduces inheritable keys (deduplicated in inheritedPool)
      let nextInheritIdx = inheritIdx;
      let clonedEntry: InheritedAttrEntry | null = null;
      for (const k of INHERITABLE_KEYS) {
        const bounds = obj.value.rawEntries.get(k);
        if (bounds) {
          if (!clonedEntry) {
            const base = inheritedPool[inheritIdx];
            clonedEntry = {
              raw: new Map(base.raw),
              refs: [...base.refs],
            };
          }
          const snippet = obj.rawBytes.slice(bounds.start, bounds.end);
          clonedEntry.raw.set(k, snippet);
          const refsInSnippet = collectIndirectRefsFromBytes(snippet);
          for (const r of refsInSnippet) clonedEntry.refs.push(r);
        }
      }
      if (clonedEntry && inheritedPool.length < 65534) {
        nextInheritIdx = inheritedPool.length;
        inheritedPool.push(clonedEntry);
      }

      let kidsItems: PdfVal[] = [];
      if (kidsVal && typeof kidsVal === 'object' && kidsVal.type === 'array') {
        kidsItems = kidsVal.items;
      } else if (kidsVal && typeof kidsVal === 'object' && kidsVal.type === 'ref') {
        const resolvedKids = await doc.readObject(kidsVal.num);
        if (
          resolvedKids &&
          resolvedKids.kind === 'plain' &&
          resolvedKids.value &&
          typeof resolvedKids.value === 'object' &&
          resolvedKids.value.type === 'array'
        ) {
          kidsItems = resolvedKids.value.items;
        }
      }

      const kidObjNums: number[] = [];
      for (const kItem of kidsItems) {
        if (kItem && typeof kItem === 'object' && kItem.type === 'ref' && kItem.num > 0) {
          kidObjNums.push(kItem.num);
        }
      }

      // O(1) Leaf-Batch Shortcut: if /Count === Kids.length and first + last kid are /Type /Page,
      // record all needed leaf pages with ZERO extra disk reads!
      if (declaredCount > 0 && declaredCount === kidObjNums.length) {
        const firstOk = await isLeafPageQuick(doc, kidObjNums[0]);
        const lastOk =
          kidObjNums.length === 1
            ? firstOk
            : firstOk && (await isLeafPageQuick(doc, kidObjNums[kidObjNums.length - 1]));
        if (firstOk && lastOk) {
          for (let k = 0; k < kidObjNums.length; k++) {
            const pObjNum = kidObjNums[k];
            if (!visitedNodes.has(pObjNum)) {
              visitedNodes.add(pObjNum);
              recordLeafPage(currentPageCursor, pObjNum, nextInheritIdx);
              currentPageCursor++;
            }
          }
          if (visitedCounter % 8 === 0) {
            onScanProgress?.(foundInSpan, totalWanted);
            await yieldIfNeeded();
          }
          return;
        }
      }

      // Parallel pre-fetch for intermediate /Pages children
      const BATCH = 16;
      for (let i = 0; i < kidObjNums.length; i += BATCH) {
        checkCancelled();
        // Early stop once we've passed maxPage!
        if (allowCountSkip && currentPageCursor > maxPage) break;
        const slice = kidObjNums.slice(i, i + BATCH);
        const loaded = await Promise.all(slice.map((id) => doc.readObject(id)));
        for (let j = 0; j < slice.length; j++) {
          if (allowCountSkip && currentPageCursor > maxPage) break;
          await walk(slice[j], loaded[j], nextInheritIdx, depth + 1);
        }
        if (i % 64 === 0) {
          onScanProgress?.(foundInSpan, totalWanted);
          await yieldIfNeeded();
        }
      }
      return;
    }

    // Leaf /Page node
    recordLeafPage(currentPageCursor, nodeObjNum, inheritIdx);
    currentPageCursor++;
  };

  await walk(rootPagesObjNum, null, 0, 0);

  // Materialize exact ordered selected pages in flat TypedArrays
  const pageObjNums = new Uint32Array(totalWanted);
  const inheritIndices = new Uint16Array(totalWanted);
  let writeIdx = 0;

  for (const iv of intervals) {
    const lo = Math.min(iv.start, iv.end);
    const hi = Math.max(iv.start, iv.end);
    const step = Math.max(1, iv.step);

    if (!iv.descending) {
      for (let p = lo; p <= hi; p += step) {
        const objNum = useDenseSpan
          ? denseObjNums![p - minPage]
          : sparseObjMap!.get(p) || 0;
        if (objNum > 0 && writeIdx < totalWanted) {
          pageObjNums[writeIdx] = objNum;
          inheritIndices[writeIdx] = useDenseSpan
            ? denseInheritIdx![p - minPage]
            : sparseInheritMap!.get(p) || 0;
          writeIdx++;
        }
      }
    } else {
      for (let p = hi; p >= lo; p -= step) {
        const objNum = useDenseSpan
          ? denseObjNums![p - minPage]
          : sparseObjMap!.get(p) || 0;
        if (objNum > 0 && writeIdx < totalWanted) {
          pageObjNums[writeIdx] = objNum;
          inheritIndices[writeIdx] = useDenseSpan
            ? denseInheritIdx![p - minPage]
            : sparseInheritMap!.get(p) || 0;
          writeIdx++;
        }
      }
    }
  }

  return {
    pageObjNums: writeIdx === totalWanted ? pageObjNums : pageObjNums.subarray(0, writeIdx),
    inheritIndices: writeIdx === totalWanted ? inheritIndices : inheritIndices.subarray(0, writeIdx),
    inheritedPool,
    pagesTreeObjNums,
  };
}

// ============================================================================
// TypedArray Reference Rewriter (Supports Balanced B-Tree /Parent <id> 0 R!)
// ============================================================================

const SKIP_REWRITE_PAGE_KEYS = new Set([
  'B',
  'StructParents',
  'StructParent',
  'Dests',
  'OpenAction',
  'Outlines',
  'PageLabels',
  'AcroForm',
  'Threads',
  'Thumb',
  'Metadata',
]);

function parseNonNegIntBytes(buf: Uint8Array, start: number, end: number): number {
  if (end <= start || end - start > 15) return -1;
  let n = 0;
  for (let i = start; i < end; i++) {
    const c = buf[i];
    if (c < 0x30 || c > 0x39) return -1;
    n = n * 10 + (c - 0x30);
  }
  return n;
}

function matchAsciiNameBytes(buf: Uint8Array, start: number, end: number, target: string): boolean {
  if (end - start !== target.length) return false;
  for (let i = 0; i < target.length; i++) {
    if (buf[start + i] !== target.charCodeAt(i)) return false;
  }
  return true;
}

export function rewritePdfBytesWithTypedMap(
  buf: Uint8Array,
  oldToNew: Uint32Array,
  options?: {
    exactStreamLen?: number;
    isPageDict?: boolean;
    parentObjId?: number;
    inheritedRaw?: Map<string, Uint8Array>;
  }
): Uint8Array {
  const isPage = options?.isPageDict === true;
  const parentId = options?.parentObjId ?? 2;
  const exactLen = typeof options?.exactStreamLen === 'number' ? options.exactStreamLen : null;

  let outChunks: Uint8Array[] | null = null;
  let copyCursor = 0;

  const flushUpTo = (pos: number) => {
    if (pos > copyCursor) {
      if (!outChunks) outChunks = [];
      outChunks.push(buf.subarray(copyCursor, pos));
      copyCursor = pos;
    }
  };
  const pushAscii = (s: string) => {
    if (!outChunks) outChunks = [];
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0x7f;
    outChunks.push(bytes);
  };

  interface Frame {
    kind: 'dict' | 'array';
    expectKey: boolean;
  }
  const stack: Frame[] = [];
  const seenTopKeys = isPage ? new Set<string>() : null;
  let lastTopDictCloseStart = -1;

  let replaceValueMode: 'none' | 'parent' | 'length' | 'null' = 'none';
  let replaceValueStackDepth = 0;
  let replaceValueStart = -1;

  let pos = 0;
  const bufLen = buf.length;
  while (pos < bufLen) {
    const tok = readTokenBounds(buf, pos);
    if (!tok) break;

    const top = stack.length > 0 ? stack[stack.length - 1] : null;

    if (replaceValueMode !== 'none' && replaceValueStart < 0) {
      replaceValueStart = tok.start;
    }

    if (tok.kind === '<<') {
      stack.push({ kind: 'dict', expectKey: true });
      pos = tok.end;
      continue;
    }
    if (tok.kind === '>>') {
      if (stack.length === 1) {
        lastTopDictCloseStart = tok.start;
      }
      if (stack.length > 0) stack.pop();
      pos = tok.end;
      if (replaceValueMode !== 'none' && stack.length === replaceValueStackDepth) {
        flushUpTo(replaceValueStart);
        if (replaceValueMode === 'parent') pushAscii(`${parentId} 0 R`);
        else if (replaceValueMode === 'length' && exactLen !== null) pushAscii(String(exactLen));
        else pushAscii('null');
        copyCursor = pos;
        replaceValueMode = 'none';
        replaceValueStart = -1;
        replaceValueStackDepth = 0;
      }
      if (stack.length > 0 && stack[stack.length - 1].kind === 'dict') {
        stack[stack.length - 1].expectKey = true;
      }
      continue;
    }
    if (tok.kind === '[') {
      stack.push({ kind: 'array', expectKey: false });
      pos = tok.end;
      continue;
    }
    if (tok.kind === ']') {
      if (stack.length > 0) stack.pop();
      pos = tok.end;
      if (replaceValueMode !== 'none' && stack.length === replaceValueStackDepth) {
        flushUpTo(replaceValueStart);
        if (replaceValueMode === 'parent') pushAscii(`${parentId} 0 R`);
        else if (replaceValueMode === 'length' && exactLen !== null) pushAscii(String(exactLen));
        else pushAscii('null');
        copyCursor = pos;
        replaceValueMode = 'none';
        replaceValueStart = -1;
        replaceValueStackDepth = 0;
      }
      if (stack.length > 0 && stack[stack.length - 1].kind === 'dict') {
        stack[stack.length - 1].expectKey = true;
      }
      continue;
    }

    if (top && top.kind === 'dict' && top.expectKey) {
      top.expectKey = false;
      pos = tok.end;
      if (tok.kind === 'name' && stack.length === 1) {
        const ns = tok.start + 1;
        const ne = tok.end;
        if (isPage) {
          const keyName = bytesToLatin1(buf, ns, ne);
          seenTopKeys!.add(keyName);
          if (exactLen !== null && keyName === 'Length') {
            replaceValueMode = 'length';
            replaceValueStackDepth = 1;
            replaceValueStart = -1;
          } else if (keyName === 'Parent') {
            replaceValueMode = 'parent';
            replaceValueStackDepth = 1;
            replaceValueStart = -1;
          } else if (SKIP_REWRITE_PAGE_KEYS.has(keyName)) {
            replaceValueMode = 'null';
            replaceValueStackDepth = 1;
            replaceValueStart = -1;
          }
        } else if (exactLen !== null && matchAsciiNameBytes(buf, ns, ne, 'Length')) {
          replaceValueMode = 'length';
          replaceValueStackDepth = 1;
          replaceValueStart = -1;
        }
      }
      continue;
    }

    // Check if value token starts an indirect reference `N G R` (zero string allocations!)
    let tokenEnd = tok.end;
    let isRef = false;
    let refNum = 0;
    let directIntVal = -1;
    if (tok.kind === 'word') {
      const n1 = parseNonNegIntBytes(buf, tok.start, tok.end);
      if (n1 >= 0) {
        directIntVal = n1;
        const t2 = readTokenBounds(buf, tok.end);
        if (t2 && t2.kind === 'word' && parseNonNegIntBytes(buf, t2.start, t2.end) >= 0) {
          const t3 = readTokenBounds(buf, t2.end);
          if (t3 && t3.kind === 'word' && t3.end - t3.start === 1 && buf[t3.start] === 0x52) {
            isRef = true;
            refNum = n1;
            tokenEnd = t3.end;
          }
        }
      }
    }

    pos = tokenEnd;

    if (replaceValueMode !== 'none' && stack.length === replaceValueStackDepth) {
      // Zero-copy shortcut: if `/Length` is already the exact direct integer `exactLen`, keep bytes untouched!
      if (replaceValueMode === 'length' && exactLen !== null && !isRef && directIntVal === exactLen) {
        replaceValueMode = 'none';
        replaceValueStart = -1;
        replaceValueStackDepth = 0;
      } else {
        flushUpTo(replaceValueStart);
        if (replaceValueMode === 'parent') pushAscii(`${parentId} 0 R`);
        else if (replaceValueMode === 'length' && exactLen !== null) pushAscii(String(exactLen));
        else pushAscii('null');
        copyCursor = tokenEnd;
        replaceValueMode = 'none';
        replaceValueStart = -1;
        replaceValueStackDepth = 0;
      }
    } else if (isRef) {
      const mapped = refNum > 0 && refNum < oldToNew.length ? oldToNew[refNum] : 0;
      // Only rewrite when the ID actually changed (or mapped to null)
      if (mapped !== refNum || mapped === 0) {
        flushUpTo(tok.start);
        pushAscii(mapped > 0 ? `${mapped} 0 R` : 'null');
        copyCursor = tokenEnd;
      }
    }

    if (top && top.kind === 'dict') {
      top.expectKey = true;
    }
  }

  // Inject missing /Parent or inherited keys right before closing `>>` on Page dict
  let injectParts: Uint8Array[] | null = null;
  if (isPage && lastTopDictCloseStart >= 0 && seenTopKeys) {
    if (!seenTopKeys.has('Parent')) {
      injectParts = [ASCII_ENCODER.encode(` /Parent ${parentId} 0 R`)];
    }
    if (options?.inheritedRaw && options.inheritedRaw.size > 0) {
      for (const [k, rawSnippet] of options.inheritedRaw.entries()) {
        if (!seenTopKeys.has(k)) {
          if (!injectParts) injectParts = [];
          const rewrittenSnippet = rewritePdfBytesWithTypedMap(rawSnippet, oldToNew);
          injectParts.push(ASCII_ENCODER.encode(` /${k} `));
          injectParts.push(rewrittenSnippet);
        }
      }
    }
  }

  // Zero-allocation fast path! 90%+ of image/content stream dicts are byte-for-byte unchanged!
  if (!outChunks && !injectParts) {
    return buf;
  }

  if (injectParts && injectParts.length > 0 && lastTopDictCloseStart >= copyCursor) {
    flushUpTo(lastTopDictCloseStart);
    if (!outChunks) outChunks = [];
    for (const ip of injectParts) outChunks.push(ip);
    outChunks.push(buf.subarray(lastTopDictCloseStart));
  } else {
    flushUpTo(bufLen);
  }

  if (!outChunks || outChunks.length === 0) return buf;
  if (outChunks.length === 1) return outChunks[0];

  let totalLen = 0;
  for (let i = 0; i < outChunks.length; i++) totalLen += outChunks[i].byteLength;
  const merged = new Uint8Array(totalLen);
  let writeOff = 0;
  for (let i = 0; i < outChunks.length; i++) {
    const c = outChunks[i];
    merged.set(c, writeOff);
    writeOff += c.byteLength;
  }
  return merged;
}

// ============================================================================
// Iterative Quicksort on Parallel TypedArrays (Zero Stack Overflow, Zero GC!)
// ============================================================================

export function sortEmitOrderByDiskOffset(oldNums: Uint32Array, offsets: Float64Array): void {
  const n = oldNums.length;
  if (n <= 1) return;

  const stackLo = new Int32Array(128);
  const stackHi = new Int32Array(128);
  let top = 0;
  stackLo[top] = 0;
  stackHi[top] = n - 1;
  top++;

  while (top > 0) {
    top--;
    const lo = stackLo[top];
    const hi = stackHi[top];

    if (hi - lo <= 24) {
      for (let i = lo + 1; i <= hi; i++) {
        const keyOff = offsets[i];
        const keyNum = oldNums[i];
        let j = i - 1;
        while (j >= lo && offsets[j] > keyOff) {
          offsets[j + 1] = offsets[j];
          oldNums[j + 1] = oldNums[j];
          j--;
        }
        offsets[j + 1] = keyOff;
        oldNums[j + 1] = keyNum;
      }
      continue;
    }

    // Median-of-three pivot
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] < offsets[lo]) {
      const to = offsets[lo]; offsets[lo] = offsets[mid]; offsets[mid] = to;
      const tn = oldNums[lo]; oldNums[lo] = oldNums[mid]; oldNums[mid] = tn;
    }
    if (offsets[hi] < offsets[lo]) {
      const to = offsets[lo]; offsets[lo] = offsets[hi]; offsets[hi] = to;
      const tn = oldNums[lo]; oldNums[lo] = oldNums[hi]; oldNums[hi] = tn;
    }
    if (offsets[mid] < offsets[hi]) {
      const to = offsets[mid]; offsets[mid] = offsets[hi]; offsets[hi] = to;
      const tn = oldNums[mid]; oldNums[mid] = oldNums[hi]; oldNums[hi] = tn;
    }
    const pivot = offsets[hi];

    let i = lo;
    let j = hi - 1;
    for (;;) {
      while (i <= j && offsets[i] < pivot) i++;
      while (j >= i && offsets[j] > pivot) j--;
      if (i >= j) break;
      const to = offsets[i]; offsets[i] = offsets[j]; offsets[j] = to;
      const tn = oldNums[i]; oldNums[i] = oldNums[j]; oldNums[j] = tn;
      i++;
      j--;
    }
    const to = offsets[i]; offsets[i] = offsets[hi]; offsets[hi] = to;
    const tn = oldNums[i]; oldNums[i] = oldNums[hi]; oldNums[hi] = tn;

    const leftLen = i - 1 - lo;
    const rightLen = hi - (i + 1);
    if (leftLen > rightLen) {
      if (lo < i - 1) { stackLo[top] = lo; stackHi[top] = i - 1; top++; }
      if (i + 1 < hi) { stackLo[top] = i + 1; stackHi[top] = hi; top++; }
    } else {
      if (i + 1 < hi) { stackLo[top] = i + 1; stackHi[top] = hi; top++; }
      if (lo < i - 1) { stackLo[top] = lo; stackHi[top] = i - 1; top++; }
    }
  }
}

// ============================================================================
// 64-Bit PDF 1.5+ Cross-Reference Stream Writer (Breaks 9.31 GB Limit!)
// ============================================================================

export async function deflateBytesBestEffort(raw: Uint8Array): Promise<{ bytes: Uint8Array; deflated: boolean }> {
  try {
    if (typeof CompressionStream === 'function') {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const writePromise = writer.write(raw as Uint8Array<ArrayBuffer>).then(() => writer.close());
      const reader = cs.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
      await writePromise;
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      return { bytes: merged, deflated: true };
    }
  } catch {
    // Fallback to uncompressed XRef stream
  }
  return { bytes: raw, deflated: false };
}

async function writePdfXRefAuto64(
  writer: OpfsDiskStreamWriter,
  offsets: Float64Array,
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
        const off = Math.floor(offsets[id] || 0);
        if (off > 0) {
          chunk += `${String(off).padStart(10, '0')} 00000 n \n`;
        } else {
          chunk += '0000000000 65535 f \n';
        }
      }
      await writer.writeAscii(chunk);
    }
    await writer.writeAscii(`trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
    return;
  }

  // PDF 1.5+ 64-bit Cross-Reference Stream (/W [1 6 2] => 9 bytes/entry, 48-bit offsets = 256 TB!)
  const xrefObjId = nextObjId;
  const totalSize = nextObjId + 1;
  const entryBytes = new Uint8Array(totalSize * 9);

  // Entry 0: free head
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
    writeEntry(id, offsets[id] || 0);
  }
  writeEntry(xrefObjId, xrefStart);

  const { bytes: payload, deflated } = await deflateBytesBestEffort(entryBytes);
  const filterStr = deflated ? '/Filter /FlateDecode ' : '';
  await writer.writeAscii(
    `${xrefObjId} 0 obj\n<< /Type /XRef /Size ${totalSize} /W [1 6 2] /Root 1 0 R ${filterStr}/Length ${payload.byteLength} >>\nstream\n`
  );
  await writer.writeBytes(payload);
  await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${xrefStart}\n%%EOF\n`);
}

// ============================================================================
// Balanced B-Tree /Pages Builder (Instant Viewer Open for 1,000,000+ Pages!)
// ============================================================================

interface PagesTreeNode {
  objId: number;
  parentObjId: number; // 0 for root (Obj 2)
  kidIds: number[];
  leafCount: number;
}

function buildBalancedPagesTree(
  orderedLeafPageObjIds: Uint32Array,
  maxKidsPerNode: number
): {
  nodes: PagesTreeNode[];
  leafParentIds: Uint32Array;
  nextObjIdAfterTree: number;
} {
  const count = orderedLeafPageObjIds.length;
  const leafParentIds = new Uint32Array(count);

  if (count <= maxKidsPerNode) {
    const kidIds: number[] = new Array(count);
    for (let i = 0; i < count; i++) {
      kidIds[i] = orderedLeafPageObjIds[i];
      leafParentIds[i] = 2;
    }
    return {
      nodes: [{ objId: 2, parentObjId: 0, kidIds, leafCount: count }],
      leafParentIds,
      nextObjIdAfterTree: 3,
    };
  }

  // Build levels bottom-up; assign object IDs top-down starting at 2 (root = 2)
  interface TempNode {
    kids: number[];
    childNodes?: TempNode[];
    leafStartIdx?: number;
    leafLen?: number;
    leafCount: number;
    objId: number;
    parentObjId: number;
  }

  let currentLevel: TempNode[] = [];
  for (let i = 0; i < count; i += maxKidsPerNode) {
    const end = Math.min(count, i + maxKidsPerNode);
    const kids: number[] = new Array(end - i);
    for (let k = i; k < end; k++) kids[k - i] = orderedLeafPageObjIds[k];
    currentLevel.push({
      kids,
      leafStartIdx: i,
      leafLen: end - i,
      leafCount: end - i,
      objId: 0,
      parentObjId: 0,
    });
  }

  while (currentLevel.length > 1) {
    const nextLevel: TempNode[] = [];
    for (let i = 0; i < currentLevel.length; i += maxKidsPerNode) {
      const group = currentLevel.slice(i, Math.min(currentLevel.length, i + maxKidsPerNode));
      let totalLeaves = 0;
      for (const ch of group) totalLeaves += ch.leafCount;
      nextLevel.push({
        kids: [],
        childNodes: group,
        leafCount: totalLeaves,
        objId: 0,
        parentObjId: 0,
      });
    }
    currentLevel = nextLevel;
  }

  const root = currentLevel[0];
  let nextId = 2;
  const bfsNodes: TempNode[] = [root];
  root.objId = nextId++;
  root.parentObjId = 0;

  for (let i = 0; i < bfsNodes.length; i++) {
    const node = bfsNodes[i];
    if (node.childNodes) {
      node.kids = new Array(node.childNodes.length);
      for (let c = 0; c < node.childNodes.length; c++) {
        const child = node.childNodes[c];
        child.objId = nextId++;
        child.parentObjId = node.objId;
        node.kids[c] = child.objId;
        bfsNodes.push(child);
      }
    } else if (typeof node.leafStartIdx === 'number' && typeof node.leafLen === 'number') {
      const end = node.leafStartIdx + node.leafLen;
      for (let p = node.leafStartIdx; p < end; p++) {
        leafParentIds[p] = node.objId;
      }
    }
  }

  const nodes: PagesTreeNode[] = bfsNodes.map((n) => ({
    objId: n.objId,
    parentObjId: n.parentObjId,
    kidIds: n.kids,
    leafCount: n.leafCount,
  }));

  return {
    nodes,
    leafParentIds,
    nextObjIdAfterTree: nextId,
  };
}

// ============================================================================
// Two-Pass Zero-Heap Single-Part Streaming Builder
// ============================================================================

async function buildUltraScalePdfPart(
  doc: PdfDiskDocument,
  resolved: ResolvedPartPages,
  totalDocPages: number,
  profile: UltraSplitDeviceProfile,
  options?: {
    directFileHandle?: FileSystemFileHandle;
    trackCrc32?: boolean;
    onProgress?: (phase: 'scan' | 'write', done: number, total: number) => void;
    onWriterFinished?: (meta: { savedToDirectFile: boolean; totalBytes: number }) => void;
  }
): Promise<Blob> {
  const { pageObjNums, inheritIndices, inheritedPool } = resolved;
  const selectedCount = pageObjNums.length;
  if (selectedCount === 0) {
    throw new Error('No valid pages selected for extraction.');
  }

  const yieldIfNeeded = createYieldController(profile.uiYieldBudgetMs);
  const maxObj = Math.max(doc.maxObjNum, 16);
  const bitsetBytes = ((maxObj + 8) >>> 3) + 1;

  // Compact Bitsets (~0.5 MB for 4M PDF objects instead of 400 MB of JS Sets!)
  const reachableBits = new Uint8Array(bitsetBytes);
  const selectedPageBits = new Uint8Array(bitsetBytes);
  const excludedBits = new Uint8Array(bitsetBytes);

  const hasBit = (arr: Uint8Array, id: number): boolean =>
    id > 0 && id <= maxObj && (arr[id >>> 3] & (1 << (id & 7))) !== 0;
  const setBit = (arr: Uint8Array, id: number): void => {
    if (id > 0 && id <= maxObj) arr[id >>> 3] |= 1 << (id & 7);
  };
  const clearBit = (arr: Uint8Array, id: number): void => {
    if (id > 0 && id <= maxObj) arr[id >>> 3] &= ~(1 << (id & 7));
  };

  // Dynamic Uint32Array BFS queue (zero JS object boxing!)
  let queueBuf = new Uint32Array(Math.max(4096, Math.min(131072, selectedCount * 2)));
  let qHead = 0;
  let qTail = 0;

  const enqueue = (objNum: number) => {
    if (objNum <= 0 || objNum > maxObj) return;
    if (hasBit(reachableBits, objNum) || hasBit(excludedBits, objNum)) return;
    if (!doc.xref.get(objNum)) return;
    setBit(reachableBits, objNum);
    if (qTail >= queueBuf.length) {
      const nextBuf = new Uint32Array(queueBuf.length * 2);
      nextBuf.set(queueBuf);
      queueBuf = nextBuf;
    }
    queueBuf[qTail++] = objNum;
  };

  // Mark selected pages & enqueue them + used inherited refs
  const usedInheritPoolFlags = new Uint8Array(inheritedPool.length);
  for (let i = 0; i < selectedCount; i++) {
    const pObj = pageObjNums[i];
    setBit(selectedPageBits, pObj);
    enqueue(pObj);
    const ihIdx = inheritIndices[i];
    if (ihIdx < usedInheritPoolFlags.length && usedInheritPoolFlags[ihIdx] === 0) {
      usedInheritPoolFlags[ihIdx] = 1;
      for (const ref of inheritedPool[ihIdx].refs) {
        enqueue(ref);
      }
    }
  }

  // Pass 1: Offset-Sorted Batched BFS Discovery (ZERO Parsed Object Caching!)
  let visitedCount = 0;
  const batchIdsArr = new Uint32Array(profile.bfsBatchSize);
  const batchOffsArr = new Float64Array(profile.bfsBatchSize);

  while (qHead < qTail) {
    throwIfCancelled();
    const batchLen = Math.min(profile.bfsBatchSize, qTail - qHead);
    for (let i = 0; i < batchLen; i++) {
      const id = queueBuf[qHead++];
      batchIdsArr[i] = id;
      const xr = doc.xref.get(id);
      batchOffsArr[i] = xr && xr.type === 1 ? xr.field1 : 0;
    }

    const activeIds = batchIdsArr.subarray(0, batchLen);
    if (batchLen > 2) {
      sortEmitOrderByDiskOffset(activeIds, batchOffsArr.subarray(0, batchLen));
    }

    const loadedBatch = await Promise.all(
      Array.from(activeIds, (id) => doc.readObject(id))
    );

    for (let i = 0; i < batchLen; i++) {
      const currObjNum = activeIds[i];
      const parsed = loadedBatch[i];
      if (!parsed) {
        clearBit(reachableBits, currObjNum);
        continue;
      }

      const isSelectedPage = hasBit(selectedPageBits, currObjNum);

      // Zero-RAM Protection against unselected /Page or /Pages nodes referenced by annotations/links:
      if (
        !isSelectedPage &&
        parsed.kind === 'plain' &&
        parsed.value &&
        typeof parsed.value === 'object' &&
        parsed.value.type === 'dict'
      ) {
        const tVal = parsed.value.map.get('Type');
        const tName = tVal && typeof tVal === 'object' && tVal.type === 'name' ? tVal.value : '';
        if (tName === 'Page' || tName === 'Pages') {
          clearBit(reachableBits, currObjNum);
          setBit(excludedBits, currObjNum);
          continue;
        }
      }

      const bytesToScan = parsed.kind === 'stream' ? parsed.dictBytes : parsed.rawBytes;
      const refs = collectIndirectRefsFromBytes(bytesToScan, {
        skipLengthKey: parsed.kind === 'stream',
        isPageDict: isSelectedPage,
      });
      for (let r = 0; r < refs.length; r++) {
        enqueue(refs[r]);
      }
      visitedCount++;
    }

    if (visitedCount % 256 < batchLen) {
      options?.onProgress?.('scan', visitedCount, Math.max(visitedCount + (qTail - qHead), 1));
      await yieldIfNeeded();
    }
  }

  // Free BFS queue & header cache immediately before Pass 2!
  queueBuf = new Uint32Array(0);
  doc.clearReadCache();

  // Compute how many Balanced B-Tree /Pages nodes we need so we know exact ID offset!
  const dummyLeafIds = new Uint32Array(selectedCount);
  const { nodes: treeSkeleton, leafParentIds, nextObjIdAfterTree } = buildBalancedPagesTree(
    dummyLeafIds,
    profile.maxBTreeKids
  );

  // Assign new sequential IDs starting right after the Balanced B-Tree /Pages nodes
  const oldToNew = new Uint32Array(maxObj + 1);
  let nextObjId = nextObjIdAfterTree;

  // Map primary page objects + handle duplicates cleanly
  const orderedLeafNewIds = new Uint32Array(selectedCount);
  const primaryPageSlotByObj = new Map<number, number>(); // oldPageObj -> first slot index
  const duplicatePageClones: Array<{ newId: number; oldObjNum: number; slotIdx: number }> = [];

  for (let i = 0; i < selectedCount; i++) {
    const pObj = pageObjNums[i];
    if (oldToNew[pObj] === 0) {
      const assigned = nextObjId++;
      oldToNew[pObj] = assigned;
      orderedLeafNewIds[i] = assigned;
      primaryPageSlotByObj.set(pObj, i);
    } else {
      const cloneId = nextObjId++;
      orderedLeafNewIds[i] = cloneId;
      duplicatePageClones.push({ newId: cloneId, oldObjNum: pObj, slotIdx: i });
    }
  }

  // Patch real leaf object IDs into the leaf-parent /Pages tree nodes
  const finalTree = buildBalancedPagesTree(orderedLeafNewIds, profile.maxBTreeKids);
  const treeNodes = finalTree.nodes;
  const finalLeafParents = finalTree.leafParentIds;
  // Sanity: treeSkeleton.length === treeNodes.length (same count & branching factor)
  void treeSkeleton;
  void leafParentIds;

  // Count & map all remaining reachable dependency objects
  let emitCount = primaryPageSlotByObj.size;
  for (let id = 1; id <= maxObj; id++) {
    if (hasBit(reachableBits, id) && oldToNew[id] === 0) {
      oldToNew[id] = nextObjId++;
      emitCount++;
    }
  }

  // Build flat ascending physical disk-offset emit list (zero JS object array!)
  const emitOldNums = new Uint32Array(emitCount);
  const emitDiskOffsets = new Float64Array(emitCount);
  let eIdx = 0;
  for (let id = 1; id <= maxObj; id++) {
    if (oldToNew[id] !== 0) {
      emitOldNums[eIdx] = id;
      const xr = doc.xref.get(id);
      emitDiskOffsets[eIdx] = xr && xr.type === 1 ? xr.field1 : 0;
      eIdx++;
    }
  }
  sortEmitOrderByDiskOffset(emitOldNums, emitDiskOffsets);

  const estimatedBytes = Math.round(
    (doc.file.size * selectedCount) / Math.max(1, totalDocPages)
  );
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: estimatedBytes,
    allowZeroCopyFallback: true,
    directFileHandle: options?.directFileHandle,
    trackCrc32: options?.trackCrc32,
  });
  const seqReader = new SequentialDiskReader(
    doc.file,
    profile.readAheadBytes,
    profile.enablePrefetch
  );
  const offsets = new Float64Array(nextObjId);

  let bytesSinceThermalPause = 0;
  const maybeThermalPause = async (addedBytes: number) => {
    if (profile.thermalBytesInterval <= 0 || profile.thermalYieldMs <= 0) return;
    bytesSinceThermalPause += addedBytes;
    if (bytesSinceThermalPause >= profile.thermalBytesInterval) {
      bytesSinceThermalPause = 0;
      await new Promise((r) => setTimeout(r, profile.thermalYieldMs));
    }
  };

  try {
    // 1. Exact Binary PDF 1.7 Header
    await writer.writeBytes(PDF_BINARY_HEADER);

    // 2. Object 1: Catalog
    offsets[1] = writer.byteCursor;
    await writer.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // 3. Balanced B-Tree /Pages Nodes (Obj 2 .. nextObjIdAfterTree - 1)
    for (let t = 0; t < treeNodes.length; t++) {
      const tn = treeNodes[t];
      offsets[tn.objId] = writer.byteCursor;
      const parentPart = tn.parentObjId > 0 ? `/Parent ${tn.parentObjId} 0 R ` : '';
      const kidsStr = tn.kidIds.map((id) => `${id} 0 R`).join(' ');
      await writer.writeAscii(
        `${tn.objId} 0 obj\n<< /Type /Pages ${parentPart}/Kids [${kidsStr}] /Count ${tn.leafCount} >>\nendobj\n`
      );
      if (t % 64 === 0) {
        throwIfCancelled();
        await yieldIfNeeded();
      }
    }

    // 4. Pass 2: Single Linear Disk Scan Emit (Zero-Copy Streams + Thermal Pacing!)
    const totalToEmit = emitCount + duplicatePageClones.length;
    let emitted = 0;

    for (let idx = 0; idx < emitCount; idx++) {
      const oldNum = emitOldNums[idx];
      const newId = oldToNew[oldNum];
      const parsed = await doc.readObject(oldNum, { seqReader });

      offsets[newId] = writer.byteCursor;
      await writer.writeAscii(`${newId} 0 obj\n`);

      if (!parsed) {
        await writer.writeAscii('null\nendobj\n');
      } else if (parsed.kind === 'stream') {
        const actualLen = Math.max(0, Math.min(parsed.streamLen, doc.file.size - parsed.streamFileStart));
        const rewrittenDict = rewritePdfBytesWithTypedMap(parsed.dictBytes, oldToNew, {
          exactStreamLen: actualLen,
        });
        await writer.writeBytes(rewrittenDict);
        await writer.writeAscii('\nstream\n');
        await writer.writeFileSlice(doc.file, parsed.streamFileStart, actualLen, undefined, seqReader);
        await writer.writeAscii('\nendstream\nendobj\n');
        await maybeThermalPause(actualLen);
      } else {
        const pageSlot = primaryPageSlotByObj.get(oldNum);
        const isPage = pageSlot !== undefined;
        const parentObjId = isPage ? finalLeafParents[pageSlot] : 2;
        const inheritedRaw = isPage ? inheritedPool[inheritIndices[pageSlot]]?.raw : undefined;
        const rewritten = rewritePdfBytesWithTypedMap(parsed.rawBytes, oldToNew, {
          isPageDict: isPage,
          parentObjId,
          inheritedRaw,
        });
        await writer.writeBytes(rewritten);
        await writer.writeAscii('\nendobj\n');
      }

      emitted++;
      if (emitted % 128 === 0 || emitted === totalToEmit) {
        throwIfCancelled();
        options?.onProgress?.('write', emitted, totalToEmit);
        await yieldIfNeeded();
      }
    }

    // 5. Duplicate page clones (e.g. if user requested `1, 1, 2`)
    for (let c = 0; c < duplicatePageClones.length; c++) {
      const clone = duplicatePageClones[c];
      const parsed = await doc.readObject(clone.oldObjNum);
      offsets[clone.newId] = writer.byteCursor;
      await writer.writeAscii(`${clone.newId} 0 obj\n`);
      const parentObjId = finalLeafParents[clone.slotIdx];
      const inheritedRaw = inheritedPool[inheritIndices[clone.slotIdx]]?.raw;
      if (parsed && parsed.kind === 'plain') {
        const rewritten = rewritePdfBytesWithTypedMap(parsed.rawBytes, oldToNew, {
          isPageDict: true,
          parentObjId,
          inheritedRaw,
        });
        await writer.writeBytes(rewritten);
      } else {
        await writer.writeAscii(`<< /Type /Page /Parent ${parentObjId} 0 R /MediaBox [0 0 612 792] >>`);
      }
      await writer.writeAscii('\nendobj\n');
      emitted++;
    }

    // 6. Auto-Select Classic ASCII XRef OR 64-Bit PDF 1.5+ XRef Stream (>9.31 GB or >=1.5M objs)
    await writePdfXRefAuto64(writer, offsets, nextObjId);
    const totalBytes = writer.byteCursor;
    const finishedBlob = await writer.finish('application/pdf');
    options?.onWriterFinished?.({
      savedToDirectFile: writer.savedToDirectFile,
      totalBytes: finishedBlob.size || totalBytes,
    });
    return finishedBlob;
  } catch (err) {
    await writer.abort();
    throw err;
  } finally {
    seqReader.release();
    doc.clearReadCache();
  }
}

// ============================================================================
// Main Entry Point: Ultra-Scale Split Engine
// ============================================================================

const EVERY_PAGE_SAFETY_LIMIT = 2000;

export async function runUltraScaleSplitEngine(
  file: File,
  options: UltraSplitOptions
): Promise<UltraSplitResult> {
  const profile = resolveUltraSplitDeviceProfile(options.safetyMode ?? 'auto');
  const releaseGuard = acquireSplitRuntimeGuard(file.size);
  ultraSplitCancelled = false;
  let activeZipBuilder: OpfsStreamingZipBuilder | null = null;
  const unregisterCancel = registerCancelableTask(() => {
    ultraSplitCancelled = true;
    if (activeZipBuilder) {
      void activeZipBuilder.abort().catch(() => {});
    }
  });

  try {
    throwIfCancelled();
    const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
    options.onProgress?.(6, `${profile.shortBadge} · Indexing ${fileMb.toLocaleString()} MB PDF structure...`);

    let workingFile = file;
    let doc = new PdfDiskDocument(workingFile);
    try {
      await doc.init(
        (pct, msg) => options.onProgress?.(Math.min(20, Math.max(8, pct)), `${profile.shortBadge} · ${msg}`),
        { skipPageTree: true }
      );
    } catch (initErr) {
      if (initErr instanceof DiskSliceEncryptedPdfError) {
        options.onProgress?.(10, 'Decrypting protected PDF before zero-copy split...');
        const unlocked = await ensureUnlockedPdfFileForProcessing(file, {
          password: options.password,
          onProgress: (pct, msg) => options.onProgress?.(Math.min(22, Math.max(10, pct)), msg),
        });
        workingFile = unlocked.file;
        doc = new PdfDiskDocument(workingFile);
        await doc.init(
          (pct, msg) => options.onProgress?.(Math.min(24, Math.max(12, pct)), `${profile.shortBadge} · ${msg}`),
          { skipPageTree: true }
        );
      } else {
        throw initErr;
      }
    }

    throwIfCancelled();

    // Locate /Root -> /Pages & exact page count in O(1)
    const catalog = await doc.readObject(doc.rootObjNum);
    if (
      !catalog ||
      catalog.kind !== 'plain' ||
      !catalog.value ||
      typeof catalog.value !== 'object' ||
      catalog.value.type !== 'dict'
    ) {
      throw new Error('Could not read PDF catalog (/Root).');
    }
    const pagesRef = catalog.value.map.get('Pages');
    if (!pagesRef || typeof pagesRef !== 'object' || pagesRef.type !== 'ref') {
      throw new Error('PDF catalog has no /Pages reference.');
    }
    const rootPagesObjNum = pagesRef.num;
    const pagesRootObj = await doc.readObject(rootPagesObjNum);
    let totalPages = 0;
    if (
      pagesRootObj &&
      pagesRootObj.kind === 'plain' &&
      pagesRootObj.value &&
      typeof pagesRootObj.value === 'object' &&
      pagesRootObj.value.type === 'dict'
    ) {
      const cVal = pagesRootObj.value.map.get('Count');
      if (typeof cVal === 'number' && Number.isFinite(cVal) && cVal > 0) {
        totalPages = Math.floor(cVal);
      }
    }

    // Rare fallback if root /Pages had no /Count
    if (totalPages <= 0) {
      await doc.collectPageTree();
      totalPages = doc.pages.length;
      doc.pages = [];
      doc.allPageObjNums.clear();
      doc.allPagesTreeObjNums.clear();
    }
    if (totalPages <= 0) {
      throw new Error('Could not find any pages in this PDF document.');
    }

    const cleanPrefix =
      (options.prefix || 'split').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'split';
    const yieldIfNeeded = createYieldController(profile.uiYieldBudgetMs);

    const resolvePagesRobust = async (
      intervals: PageInterval[],
      onScan?: (found: number, target: number) => void
    ): Promise<ResolvedPartPages> => {
      let resolved = await resolvePartPagesLazy(
        doc,
        rootPagesObjNum,
        intervals,
        true,
        yieldIfNeeded,
        onScan
      );
      if (resolved.pageObjNums.length === 0 && countIntervalPages(intervals) > 0) {
        // Fallback if intermediate /Pages node had corrupted /Count
        resolved = await resolvePartPagesLazy(
          doc,
          rootPagesObjNum,
          intervals,
          false,
          yieldIfNeeded,
          onScan
        );
      }
      return resolved;
    };

    // =========================================================================
    // SINGLE-PDF MODE: Extract Range (1 PDF)
    // =========================================================================
    if (options.mode === 'range') {
      let intervals = parsePageIntervalsCompact(options.rangeInput, totalPages);
      const wantedCount = countIntervalPages(intervals);
      if (wantedCount === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages.toLocaleString()} pages).`);
      }
      if (options.reverseOrder) intervals = reverseIntervals(intervals);

      const estOutBytes = Math.round((workingFile.size * wantedCount) / Math.max(1, totalPages));
      if (!options.directFileHandle) {
        await checkBrowserStorageForOpfsSplit(estOutBytes, profile.isMobileOrLowRam);
      }

      options.onProgress?.(
        22,
        `${profile.shortBadge} · Locating ${wantedCount.toLocaleString()} of ${totalPages.toLocaleString()} pages...`
      );
      const resolved = await resolvePagesRobust(intervals, (found, target) => {
        const pct = Math.min(34, 22 + Math.round((found / Math.max(1, target)) * 12));
        options.onProgress?.(
          pct,
          `${profile.shortBadge} · Seeking selected pages (${found.toLocaleString()} / ${target.toLocaleString()})...`
        );
      });

      let partWriterMeta = { savedToDirectFile: false, totalBytes: 0 };
      const blob = await buildUltraScalePdfPart(doc, resolved, totalPages, profile, {
        directFileHandle: options.directFileHandle,
        onWriterFinished: (meta) => {
          partWriterMeta = meta;
        },
        onProgress: (phase, done, total) => {
          if (phase === 'scan') {
            const pct = Math.min(64, 35 + Math.round((done / Math.max(1, total)) * 29));
            options.onProgress?.(
              pct,
              `${profile.shortBadge} · Mapping dependencies (${done.toLocaleString()} objects)...`
            );
          } else {
            const pct = Math.min(98, 65 + Math.round((done / Math.max(1, total)) * 33));
            const directTag = options.directFileHandle ? 'Direct-to-Disk · ' : '';
            options.onProgress?.(
              pct,
              `${directTag}${profile.shortBadge} · Streaming lossless PDF (${Math.round((done / Math.max(1, total)) * 100)}%)...`
            );
          }
        },
      });

      return {
        blob,
        isZip: false,
        outputCount: 1,
        totalPagesExtracted: resolved.pageObjNums.length,
        ext: 'pdf',
        savedDirectlyToDisk: partWriterMeta.savedToDirectFile,
        totalOutputBytes: blob.size || partWriterMeta.totalBytes,
        deviceProfileLabel: profile.label,
      };
    }

    // =========================================================================
    // MULTI-PART MODES (Fixed Chunks, Equal Parts, Target Size, Multi-Ranges, Odd/Even, Every Page)
    // =========================================================================
    const partsPlan: Array<{ name: string; intervals: PageInterval[]; pageCount: number }> = [];

    if (options.mode === 'odd-even') {
      let scope = parsePageIntervalsCompact(options.rangeInput || 'all', totalPages);
      if (scope.length === 0) scope = [{ start: 1, end: totalPages, step: 1, descending: false }];
      const buildParityFromScope = (wantOdd: boolean): PageInterval[] => {
        const out: PageInterval[] = [];
        for (const iv of scope) {
          const lo = Math.min(iv.start, iv.end);
          const hi = Math.max(iv.start, iv.end);
          if (iv.step === 2) {
            if ((lo % 2 === 1) === wantOdd) out.push(iv);
          } else {
            const firstMatch = (lo % 2 === 1) === wantOdd ? lo : lo + 1;
            const lastMatch = (hi % 2 === 1) === wantOdd ? hi : hi - 1;
            if (firstMatch <= lastMatch) {
              out.push({ start: firstMatch, end: lastMatch, step: 2, descending: iv.descending });
            }
          }
        }
        return options.reverseOrder ? reverseIntervals(out) : out;
      };
      const oddIvs = buildParityFromScope(true);
      const evenIvs = buildParityFromScope(false);
      const oddCount = countIntervalPages(oddIvs);
      const evenCount = countIntervalPages(evenIvs);
      if (oddCount > 0) partsPlan.push({ name: `${cleanPrefix}_odd_pages.pdf`, intervals: oddIvs, pageCount: oddCount });
      if (evenCount > 0) partsPlan.push({ name: `${cleanPrefix}_even_pages.pdf`, intervals: evenIvs, pageCount: evenCount });
    } else if (options.mode === 'every-page') {
      let scope = parsePageIntervalsCompact(options.rangeInput || 'all', totalPages);
      const totalSelected = countIntervalPages(scope);
      if (totalSelected === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages.toLocaleString()} pages).`);
      }
      if (totalSelected > EVERY_PAGE_SAFETY_LIMIT) {
        throw new Error(
          `"Every Page" mode would generate ${totalSelected.toLocaleString()} separate PDF files, which can freeze or crash browsers and unzippers. Please enter a range of up to ${EVERY_PAGE_SAFETY_LIMIT.toLocaleString()} pages, or switch to "Every N Pages", "Equal Parts", or "Target Size (MB)".`
        );
      }
      if (options.reverseOrder) scope = reverseIntervals(scope);
      const padWidth = Math.max(2, String(totalPages).length);
      for (let idx = 0; idx < totalSelected; idx++) {
        const single = sliceIntervals(scope, idx, 1);
        const { first } = getFirstLastPageOfIntervals(single);
        partsPlan.push({
          name: `${cleanPrefix}_page_${String(first).padStart(padWidth, '0')}.pdf`,
          intervals: single,
          pageCount: 1,
        });
      }
    } else if (options.mode === 'fixed-chunks') {
      let scope = parsePageIntervalsCompact(options.rangeInput || 'all', totalPages);
      const totalSelected = countIntervalPages(scope);
      if (totalSelected === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages.toLocaleString()} pages).`);
      }
      if (options.reverseOrder) scope = reverseIntervals(scope);
      const chunk = Math.max(1, Math.min(totalSelected, Math.round(options.chunkSize || 10)));
      const numParts = Math.ceil(totalSelected / chunk);
      const padWidth = Math.max(2, String(numParts).length);
      for (let pIdx = 0; pIdx < numParts; pIdx++) {
        const sub = sliceIntervals(scope, pIdx * chunk, chunk);
        const subCount = countIntervalPages(sub);
        const { first, last } = getFirstLastPageOfIntervals(sub);
        partsPlan.push({
          name: `${cleanPrefix}_part_${String(pIdx + 1).padStart(padWidth, '0')}_p${first}-p${last}.pdf`,
          intervals: sub,
          pageCount: subCount,
        });
      }
    } else if (options.mode === 'equal-parts') {
      let scope = parsePageIntervalsCompact(options.rangeInput || 'all', totalPages);
      const totalSelected = countIntervalPages(scope);
      if (totalSelected === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages.toLocaleString()} pages).`);
      }
      if (options.reverseOrder) scope = reverseIntervals(scope);
      const requestedParts = Math.max(2, Math.min(totalSelected, Math.min(500, Math.round(options.equalPartsCount || 2))));
      const baseChunk = Math.floor(totalSelected / requestedParts);
      const remainder = totalSelected % requestedParts;
      const padWidth = Math.max(2, String(requestedParts).length);
      let cursor = 0;
      for (let pIdx = 0; pIdx < requestedParts; pIdx++) {
        const take = baseChunk + (pIdx < remainder ? 1 : 0);
        if (take <= 0) continue;
        const sub = sliceIntervals(scope, cursor, take);
        cursor += take;
        const { first, last } = getFirstLastPageOfIntervals(sub);
        partsPlan.push({
          name: `${cleanPrefix}_part_${String(pIdx + 1).padStart(padWidth, '0')}_of_${requestedParts}_p${first}-p${last}.pdf`,
          intervals: sub,
          pageCount: take,
        });
      }
    } else if (options.mode === 'target-size') {
      let scope = parsePageIntervalsCompact(options.rangeInput || 'all', totalPages);
      const totalSelected = countIntervalPages(scope);
      if (totalSelected === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages.toLocaleString()} pages).`);
      }
      if (options.reverseOrder) scope = reverseIntervals(scope);
      const targetMb = Math.max(1, Math.min(8192, Number(options.targetPartSizeMb || 100)));
      // Aim for ~92% of requested target MB so shared fonts/resources stay cleanly under ceiling
      const targetBytes = targetMb * 1024 * 1024 * 0.92;
      const avgBytesPerPage = Math.max(512, workingFile.size / Math.max(1, totalPages));
      const pagesPerPart = Math.max(1, Math.min(totalSelected, Math.floor(targetBytes / avgBytesPerPage)));
      const numParts = Math.ceil(totalSelected / pagesPerPart);
      if (numParts > EVERY_PAGE_SAFETY_LIMIT) {
        throw new Error(
          `Target size ${targetMb} MB would split this PDF into ${numParts.toLocaleString()} files. Please choose a larger target MB per part (e.g., ${Math.ceil(fileMb / 100)} MB or higher).`
        );
      }
      const padWidth = Math.max(2, String(numParts).length);
      for (let pIdx = 0; pIdx < numParts; pIdx++) {
        const sub = sliceIntervals(scope, pIdx * pagesPerPart, pagesPerPart);
        const subCount = countIntervalPages(sub);
        const { first, last } = getFirstLastPageOfIntervals(sub);
        partsPlan.push({
          name: `${cleanPrefix}_part_${String(pIdx + 1).padStart(padWidth, '0')}_${targetMb}MB_p${first}-p${last}.pdf`,
          intervals: sub,
          pageCount: subCount,
        });
      }
    } else {
      // multi-ranges
      const rawGroups = (options.rangeInput || `1-${totalPages}`)
        .split(/[;,]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const groups = rawGroups.length > 0 ? rawGroups : [`1-${totalPages}`];
      const padWidth = Math.max(2, String(groups.length).length);
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        let ivs = parsePageIntervalsCompact(groups[gIdx], totalPages);
        const cnt = countIntervalPages(ivs);
        if (cnt === 0) continue;
        if (options.reverseOrder) ivs = reverseIntervals(ivs);
        const safeLabel = groups[gIdx].replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
        partsPlan.push({
          name: `${cleanPrefix}_section_${String(gIdx + 1).padStart(padWidth, '0')}_(${safeLabel}).pdf`,
          intervals: ivs,
          pageCount: cnt,
        });
      }
    }

    if (partsPlan.length === 0) {
      throw new Error(`No valid page ranges found in "${options.rangeInput || ''}".`);
    }

    let totalPlannedPages = 0;
    let largestPartPages = 0;
    for (const p of partsPlan) {
      totalPlannedPages += p.pageCount;
      if (p.pageCount > largestPartPages) largestPartPages = p.pageCount;
    }

    // =========================================================================
    // DIRECT-TO-FOLDER STREAMING (Desktop Chrome/Edge: ZERO ZIP, ZERO OPFS!)
    // =========================================================================
    if (options.directDirectoryHandle) {
      const savedFileNames: string[] = [];
      let totalPagesExtracted = 0;
      let totalBytesWritten = 0;

      for (let i = 0; i < partsPlan.length; i++) {
        throwIfCancelled();
        const part = partsPlan[i];
        const partBasePct = 22 + Math.round((i / Math.max(1, partsPlan.length)) * 75);
        const partSpanPct = Math.max(1, Math.round(75 / Math.max(1, partsPlan.length)));

        options.onProgress?.(
          partBasePct,
          `Direct-to-Folder · Saving part ${i + 1}/${partsPlan.length} (${part.name})...`
        );

        const resolved = await resolvePagesRobust(part.intervals);
        const fileHandle = await options.directDirectoryHandle.getFileHandle(part.name, {
          create: true,
        });
        let folderPartBytes = 0;
        const partBlob = await buildUltraScalePdfPart(doc, resolved, totalPages, profile, {
          directFileHandle: fileHandle,
          onWriterFinished: (meta) => {
            folderPartBytes = meta.totalBytes;
          },
          onProgress: (phase, done, total) => {
            const frac = phase === 'scan' ? (done / Math.max(1, total)) * 0.4 : 0.4 + (done / Math.max(1, total)) * 0.6;
            const subPct = Math.min(98, partBasePct + Math.round(frac * partSpanPct));
            options.onProgress?.(
              subPct,
              `Direct-to-Folder · Part ${i + 1}/${partsPlan.length} (${Math.round(frac * 100)}%)...`
            );
          },
        });
        savedFileNames.push(part.name);
        totalPagesExtracted += resolved.pageObjNums.length;
        totalBytesWritten += partBlob.size || folderPartBytes;
        await yieldIfNeeded();
      }

      // Return a tiny summary receipt Blob while all real PDFs are already saved directly in the chosen folder
      const summaryBlob = new Blob(
        [
          `Smart PDF Studio — Ultra-Scale Direct-to-Folder Split Summary\n` +
            `Source: ${file.name}\n` +
            `Parts Saved: ${savedFileNames.length}\n` +
            `Total Pages: ${totalPagesExtracted.toLocaleString()}\n\n` +
            savedFileNames.join('\n'),
        ],
        { type: 'text/plain' }
      );

      return {
        blob: summaryBlob,
        isZip: false,
        outputCount: savedFileNames.length,
        totalPagesExtracted,
        ext: 'pdf',
        savedDirectlyToDisk: true,
        savedDirectlyToFolder: true,
        savedFileNames,
        totalOutputBytes: totalBytesWritten,
        deviceProfileLabel: profile.label,
      };
    }

    // =========================================================================
    // STREAMING ZIP64 OUTPUT (With Immediate Per-Part OPFS Cleanup for 4 GB Mobile!)
    // =========================================================================
    const estZipBytes = Math.round((workingFile.size * totalPlannedPages) / Math.max(1, totalPages));
    const estPeakPartBytes = Math.round((workingFile.size * largestPartPages) / Math.max(1, totalPages));
    if (!options.directFileHandle) {
      // Peak OPFS = final ZIP + 1 active part (since we dispose each part right after copying into ZIP!)
      await checkBrowserStorageForOpfsSplit(estZipBytes + estPeakPartBytes, profile.isMobileOrLowRam);
    }

    const zipBuilder = new OpfsStreamingZipBuilder({
      expectedBytes: estZipBytes,
      directFileHandle: options.directFileHandle,
    });
    activeZipBuilder = zipBuilder;
    let totalPagesExtracted = 0;

    try {
      for (let i = 0; i < partsPlan.length; i++) {
        throwIfCancelled();
        const part = partsPlan[i];
        const partBasePct = 24 + Math.round((i / Math.max(1, partsPlan.length)) * 72);
        const partSpanPct = Math.max(1, Math.round(72 / Math.max(1, partsPlan.length)));

        options.onProgress?.(
          partBasePct,
          `${profile.shortBadge} · Building part ${i + 1}/${partsPlan.length} (${part.pageCount.toLocaleString()} pages)...`
        );

        const resolved = await resolvePagesRobust(part.intervals);
        const partBlob = await buildUltraScalePdfPart(doc, resolved, totalPages, profile, {
          trackCrc32: true,
          onProgress: (phase, done, total) => {
            const frac = phase === 'scan' ? (done / Math.max(1, total)) * 0.35 : 0.35 + (done / Math.max(1, total)) * 0.45;
            const subPct = Math.min(96, partBasePct + Math.round(frac * partSpanPct));
            options.onProgress?.(
              subPct,
              `${profile.shortBadge} · Part ${i + 1}/${partsPlan.length} (${Math.round((done / Math.max(1, total)) * 100)}%)...`
            );
          },
        });

        await zipBuilder.addFile(part.name, partBlob, (done, total) => {
          const subPct = Math.min(
            97,
            partBasePct + Math.round((0.8 + (done / Math.max(1, total)) * 0.2) * partSpanPct)
          );
          options.onProgress?.(
            subPct,
            `${profile.shortBadge} · Packaging part ${i + 1}/${partsPlan.length} into ZIP64...`
          );
        });

        // Immediately release this intermediate part's OPFS temp file so mobile storage stays lean!
        await disposeOpfsBlobNow(partBlob);
        totalPagesExtracted += resolved.pageObjNums.length;
        await yieldIfNeeded();
      }

      options.onProgress?.(98, `${profile.shortBadge} · Finalizing ZIP64 archive...`);
      const zipBlob = await zipBuilder.finish('application/zip');
      const zipSavedDirectly = zipBuilder.savedToDirectFile;
      const zipTotalBytes = zipBlob.size || zipBuilder.byteCursor;
      activeZipBuilder = null;

      return {
        blob: zipBlob,
        isZip: true,
        outputCount: partsPlan.length,
        totalPagesExtracted,
        ext: 'zip',
        savedDirectlyToDisk: zipSavedDirectly,
        totalOutputBytes: zipTotalBytes,
        deviceProfileLabel: profile.label,
      };
    } catch (zipErr) {
      activeZipBuilder = null;
      await zipBuilder.abort();
      throw zipErr;
    }
  } catch (err) {
    if (isProcessingCancelledError(err)) throw err;
    throw err;
  } finally {
    unregisterCancel();
    releaseGuard();
  }
}
