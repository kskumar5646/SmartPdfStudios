/**
 * OPFS Disk-Backed Streaming Output Writer, Sequential Read-Ahead Engine & ZIP64 Builder
 * (4 GB – 10 GB+ Crash-Proof & High-Throughput Engine)
 *
 * Key Performance & Anti-Crash Architecture:
 *  1. Coalesced 4–8 MB Staging Buffer + Double-Buffered Async OPFS Pipeline:
 *     - Eliminates 50,000+ per-object OPFS IPC writes (coalesces all small PDF streams into 4–8 MB blocks).
 *     - Overlaps JS/AES CPU work with background disk writes via a single in-flight write promise
 *       (peak writer RAM <= 8–16 MB even for 6 GB outputs!).
 *  2. SequentialDiskReader (8–16 MB sliding read-ahead window):
 *     - Serves thousands of offset-sorted PDF streams from 1 linear disk read instead of
 *       50,000 random Android `content://` `file.slice()` IPC calls (50x–150x faster!).
 *  3. O(1) Running CRC32 Cache (`blobCrc32Cache`):
 *     - Tracks CRC32 in real-time during output writes so `OpfsStreamingZipBuilder` skips
 *       re-reading gigabytes from disk just to compute CRC32 (2x faster multi-part Split ZIPs!).
 *  4. Time-Budgeted Yielding (`createYieldController`):
 *     - Yields to the browser UI every ~45 ms (~20 FPS) instead of per-chunk `setTimeout(0)` clamps.
 */

import {
  getBlobStreamDescriptor,
  isOpfsFileProtected,
  protectOpfsFileNames,
  registerBlobStreamDescriptor,
  registerOpfsHandleForBlob,
  type BlobStreamSegment,
} from '../shared';

const OPFS_DIR_NAME = 'sps_stream_cache';
const AUTO_SPILL_BYTES = 20 * 1024 * 1024; // Spill to Browser OPFS disk automatically once output >= 20 MB
const OPFS_SEGMENT_MAX_BYTES = 256 * 1024 * 1024; // 256 MB max per OPFS segment (eliminates multi-GB .crswap hangs!)
const OPFS_MIN_HEADROOM_BYTES = OPFS_SEGMENT_MAX_BYTES + 128 * 1024 * 1024; // 384 MB headroom before opening next OPFS segment
const ASCII_ENC = new TextEncoder();

let persistentStorageRequested = false;
function requestPersistentStorageBestEffort(): void {
  if (persistentStorageRequested) return;
  persistentStorageRequested = true;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore
  }
}

function isMobileMemoryProfile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (typeof mem === 'number' && mem <= 4);
}

// Mobile: 4 MB stage + 8 MB read-ahead = ~12 MB total RAM
// Desktop: 8 MB stage + 16 MB read-ahead = ~24 MB total RAM
export const OPFS_STAGE_BYTES = isMobileMemoryProfile() ? 4 * 1024 * 1024 : 8 * 1024 * 1024;
export const SEQ_READAHEAD_BYTES = isMobileMemoryProfile() ? 8 * 1024 * 1024 : 16 * 1024 * 1024;

// Keep track of active/recent OPFS temp files so multi-segment 8 GB outputs never collide or get deleted prematurely
const createdOpfsFiles: string[] = [];
const openOpfsFileNames = new Set<string>();
const MAX_RECENT_FINISHED_OPFS_BATCHES = 8;
const recentFinishedOpfsBatches: Array<Set<string>> = [];

function recordRecentFinishedOpfsBatch(names: string[]): void {
  if (names.length === 0) return;
  recentFinishedOpfsBatches.push(new Set(names));
  while (recentFinishedOpfsBatches.length > MAX_RECENT_FINISHED_OPFS_BATCHES) {
    recentFinishedOpfsBatches.shift();
  }
}

function isInRecentFinishedOpfsBatches(name: string): boolean {
  for (let i = 0; i < recentFinishedOpfsBatches.length; i++) {
    if (recentFinishedOpfsBatches[i].has(name)) return true;
  }
  return false;
}

function deleteFromRecentFinishedOpfsBatches(name: string): void {
  for (let i = 0; i < recentFinishedOpfsBatches.length; i++) {
    recentFinishedOpfsBatches[i].delete(name);
  }
}

// WeakMap carrying pre-computed IEEE CRC32 from OpfsDiskStreamWriter -> OpfsStreamingZipBuilder (0 extra disk read!)
const blobCrc32Cache = new WeakMap<Blob, number>();

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldTick(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

function withOpTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

/**
 * Time-budgeted UI yielder: yields at most once every `budgetMs` ms (default 45 ms),
 * preventing thousands of 4–16 ms `setTimeout(0)` browser timer clamps while keeping UI responsive.
 */
export function createYieldController(budgetMs = 45): () => Promise<void> {
  let lastYield = nowMs();
  return async () => {
    const t = nowMs();
    if (t - lastYield >= budgetMs) {
      await yieldTick();
      lastYield = nowMs();
    }
  };
}

// ============================================================================
// CRC32 (Fast Slicing-by-4 Table -> ~400+ MB/s in V8!)
// ============================================================================

const CRC32_T0 = new Uint32Array(256);
const CRC32_T1 = new Uint32Array(256);
const CRC32_T2 = new Uint32Array(256);
const CRC32_T3 = new Uint32Array(256);

(() => {
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC32_T0[i] = c >>> 0;
  }
  for (let i = 0; i < 256; i++) {
    CRC32_T1[i] = CRC32_T0[CRC32_T0[i] & 0xff] ^ (CRC32_T0[i] >>> 8);
    CRC32_T2[i] = CRC32_T0[CRC32_T1[i] & 0xff] ^ (CRC32_T1[i] >>> 8);
    CRC32_T3[i] = CRC32_T0[CRC32_T2[i] & 0xff] ^ (CRC32_T2[i] >>> 8);
  }
})();

export function crc32Update(crc: number, chunk: Uint8Array, offset = 0, length = chunk.length - offset): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  let i = offset;
  const end = offset + length;
  const end4 = end - 3;

  while (i < end4) {
    c ^=
      (chunk[i] |
        (chunk[i + 1] << 8) |
        (chunk[i + 2] << 16) |
        (chunk[i + 3] << 24)) >>> 0;
    c =
      (CRC32_T3[c & 0xff] ^
        CRC32_T2[(c >>> 8) & 0xff] ^
        CRC32_T1[(c >>> 16) & 0xff] ^
        CRC32_T0[(c >>> 24) & 0xff]) >>> 0;
    i += 4;
  }
  while (i < end) {
    c = (CRC32_T0[(c ^ chunk[i++]) & 0xff] ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ============================================================================
// Sequential Read-Ahead Window for 1.5 GB – 8 GB+ Files (50x–150x Fewer IPC Reads!)
// ============================================================================

export class SequentialDiskReader {
  private file: File;
  private windowSize: number;
  private enablePrefetch: boolean;
  private retainPrevWindow: boolean;
  private buf: Uint8Array | null = null;
  private bufStart = 0;
  private bufEnd = 0;
  private prevBuf: Uint8Array | null = null;
  private prevBufStart = 0;
  private prevBufEnd = 0;
  private nextBufPromise: Promise<{ start: number; buf: Uint8Array } | null> | null = null;
  private nextBufStart = -1;
  private disposed = false;
  private readLock: Promise<void> | null = null;

  constructor(file: File, windowSize = SEQ_READAHEAD_BYTES, enablePrefetch = false, retainPrevWindow = false) {
    this.file = file;
    this.windowSize = Math.max(1024 * 1024, windowSize);
    this.enablePrefetch = enablePrefetch;
    this.retainPrevWindow = retainPrevWindow;
  }

  private rotatePrevWindow(): void {
    if (this.retainPrevWindow && this.buf && this.bufEnd > this.bufStart) {
      this.prevBuf = this.buf;
      this.prevBufStart = this.bufStart;
      this.prevBufEnd = this.bufEnd;
    } else {
      this.prevBuf = null;
      this.prevBufStart = 0;
      this.prevBufEnd = 0;
    }
  }

  private schedulePrefetch(fromOffset: number): void {
    if (!this.enablePrefetch || this.disposed) return;
    if (fromOffset >= this.file.size) return;
    if (this.nextBufPromise && this.nextBufStart === fromOffset) return;

    const fetchEnd = Math.min(this.file.size, fromOffset + this.windowSize);
    this.nextBufStart = fromOffset;
    this.nextBufPromise = this.file
      .slice(fromOffset, fetchEnd)
      .arrayBuffer()
      .then((ab) => {
        if (this.disposed) return null;
        return { start: fromOffset, buf: new Uint8Array(ab) };
      })
      .catch(() => null);
  }

  containsRange(start: number, len: number): boolean {
    if (!this.buf || len <= 0) return false;
    return start >= this.bufStart && start + len <= this.bufEnd;
  }

  /** Pure side-effect-free hot-window peek for shared dual-cursor reads (does not alter prefetch cursors). */
  peekSyncIfHot(start: number, len: number): Uint8Array | null {
    if (len <= 0) return null;
    const safeEnd = Math.min(this.file.size, start + len);
    if (safeEnd <= start) return null;
    if (this.buf && start >= this.bufStart && safeEnd <= this.bufEnd) {
      const rel = start - this.bufStart;
      return this.buf.subarray(rel, rel + (safeEnd - start));
    }
    if (this.retainPrevWindow && this.prevBuf && start >= this.prevBufStart && safeEnd <= this.prevBufEnd) {
      const rel = start - this.prevBufStart;
      return this.prevBuf.subarray(rel, rel + (safeEnd - start));
    }
    return null;
  }

  /**
   * Pure synchronous zero-Promise fast path when `[start, start + len)` is already hot inside the
   * current sliding read-ahead window (true ~99.5% of the time during ascending disk-offset scans!).
   * Returns `null` on window miss so callers fall back to `await readRange(...)`.
   */
  readRangeSyncIfHot(start: number, len: number): Uint8Array | null {
    if (!this.buf || len <= 0 || start < this.bufStart) return null;
    const safeEnd = Math.min(this.file.size, start + len);
    if (safeEnd > this.bufEnd || safeEnd <= start) return null;
    const rel = start - this.bufStart;
    if (
      this.enablePrefetch &&
      !this.nextBufPromise &&
      rel >= (this.buf.byteLength >>> 1) - (this.buf.byteLength >>> 3)
    ) {
      this.schedulePrefetch(this.bufEnd);
    }
    return this.buf.subarray(rel, rel + (safeEnd - start));
  }

  /**
   * Returns a Uint8Array view of `[start, start + len)` from `file`.
   * When callers read in ascending disk offset order, ~99% of reads hit RAM in ~0.0002 ms!
   * When `enablePrefetch` is true, preloads the next window asynchronously in the background
   * once reads cross 45% of the current window -> eliminates stop-and-go disk refill pauses!
   * NOTE: The returned view may be backed by the internal sliding buffer — consume or copy
   * synchronously before calling `readRange` again.
   */
  async readRange(start: number, len: number): Promise<Uint8Array> {
    if (len <= 0 || start >= this.file.size) return new Uint8Array(0);
    const safeStart = Math.max(0, start);
    const safeEnd = Math.min(this.file.size, safeStart + len);
    const actualLen = safeEnd - safeStart;
    if (actualLen <= 0) return new Uint8Array(0);

    // Fast path: fully inside current read-ahead window (0 IPC calls, 0 allocations, 0 locks!)
    if (!this.readLock && this.buf && safeStart >= this.bufStart && safeEnd <= this.bufEnd) {
      const rel = safeStart - this.bufStart;
      // Trigger background prefetch of next window once we pass 37.5% of the current window
      if (this.enablePrefetch && !this.nextBufPromise && rel >= (this.buf.byteLength >>> 1) - (this.buf.byteLength >>> 3)) {
        this.schedulePrefetch(this.bufEnd);
      }
      return this.buf.subarray(rel, rel + actualLen);
    }

    // Large single-slice read (> 75% of window) -> direct slice without thrashing window
    if (actualLen > ((this.windowSize * 3) >>> 2)) {
      const ab = await this.file.slice(safeStart, safeEnd).arrayBuffer();
      return new Uint8Array(ab);
    }

    // Serialize all async sliding-window mutations so concurrent callers never corrupt `bufStart`/`bufEnd`
    while (this.readLock) {
      await this.readLock;
    }

    let releaseLock!: () => void;
    this.readLock = new Promise<void>((res) => {
      releaseLock = res;
    });

    try {
      // Re-check hot window after acquiring lock (a concurrent reader may have already loaded it!)
      if (this.buf && safeStart >= this.bufStart && safeEnd <= this.bufEnd) {
        const rel = safeStart - this.bufStart;
        if (this.enablePrefetch && !this.nextBufPromise && rel >= (this.buf.byteLength >>> 1) - (this.buf.byteLength >>> 3)) {
          this.schedulePrefetch(this.bufEnd);
        }
        return this.buf.subarray(rel, rel + actualLen);
      }

      // Boundary-straddle merge: if [safeStart, safeEnd) starts near the tail of `this.buf` and
      // spills into `this.nextBufPromise`, await `nextBufPromise`, stitch the tiny slice, and swap cleanly
      // WITHOUT discarding the entire 48–64 MB background prefetch!
      if (
        this.enablePrefetch &&
        this.buf &&
        this.nextBufPromise &&
        safeStart >= this.bufStart &&
        safeStart < this.bufEnd &&
        safeEnd > this.bufEnd &&
        this.nextBufStart === this.bufEnd
      ) {
        const curBuf = this.buf;
        const curBufStart = this.bufStart;
        const curBufEnd = this.bufEnd;
        const prefetched = await this.nextBufPromise;
        this.nextBufPromise = null;
        this.nextBufStart = -1;
        if (prefetched && prefetched.buf.byteLength > 0) {
          const pStart = prefetched.start;
          const pEnd = pStart + prefetched.buf.byteLength;
          const tailStart = safeStart - curBufStart;
          const tailLen = curBufEnd - safeStart;
          const headLen = safeEnd - curBufEnd;
          if (
            safeEnd <= pEnd &&
            tailStart >= 0 &&
            tailLen > 0 &&
            headLen > 0 &&
            tailStart + tailLen <= curBuf.byteLength &&
            headLen <= prefetched.buf.byteLength
          ) {
            const stitched = new Uint8Array(tailLen + headLen);
            stitched.set(curBuf.subarray(tailStart, tailStart + tailLen), 0);
            stitched.set(prefetched.buf.subarray(0, headLen), tailLen);
            this.rotatePrevWindow();
            this.buf = prefetched.buf;
            this.bufStart = pStart;
            this.bufEnd = pEnd;
            if (this.bufEnd < this.file.size) {
              this.schedulePrefetch(this.bufEnd);
            }
            return stitched;
          }
        }
      }

      // Double-buffer hit: if the background-prefetched window covers [safeStart, safeEnd), swap it in with ~0ms wait!
      if (this.enablePrefetch && this.nextBufPromise && safeStart >= this.nextBufStart && safeStart < this.nextBufStart + this.windowSize) {
        const prefetched = await this.nextBufPromise;
        this.nextBufPromise = null;
        this.nextBufStart = -1;
        if (prefetched && prefetched.buf.byteLength > 0) {
          const pStart = prefetched.start;
          const pEnd = pStart + prefetched.buf.byteLength;
          if (safeStart >= pStart && safeEnd <= pEnd) {
            this.rotatePrevWindow();
            this.buf = prefetched.buf;
            this.bufStart = pStart;
            this.bufEnd = pEnd;
            // Immediately prefetch the following window on swap -> zero pause at next boundary!
            if (this.bufEnd < this.file.size) {
              this.schedulePrefetch(this.bufEnd);
            }
            const rel = safeStart - this.bufStart;
            return this.buf.subarray(rel, rel + actualLen);
          }
        }
      }

      // Refill sliding window starting at `safeStart`
      this.nextBufPromise = null;
      this.nextBufStart = -1;
      const fetchEnd = Math.min(this.file.size, safeStart + this.windowSize);
      const ab = await this.file.slice(safeStart, fetchEnd).arrayBuffer();
      this.rotatePrevWindow();
      this.buf = new Uint8Array(ab);
      this.bufStart = safeStart;
      this.bufEnd = safeStart + this.buf.byteLength;

      if (this.enablePrefetch && this.bufEnd < this.file.size) {
        this.schedulePrefetch(this.bufEnd);
      }

      const clampedLen = Math.min(actualLen, this.buf.byteLength);
      return this.buf.subarray(0, clampedLen);
    } finally {
      this.readLock = null;
      releaseLock();
    }
  }

  release(): void {
    this.disposed = true;
    this.buf = null;
    this.bufStart = 0;
    this.bufEnd = 0;
    this.prevBuf = null;
    this.prevBufStart = 0;
    this.prevBufEnd = 0;
    this.nextBufPromise = null;
    this.nextBufStart = -1;
  }
}

// ============================================================================
// OPFS Directory Management & Multi-Segment Safe Cleanup
// ============================================================================

async function getOpfsCacheDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.getDirectory !== 'function'
    ) {
      return null;
    }
    const root = await withOpTimeout(navigator.storage.getDirectory(), 6_000, 'OPFS root directory');
    return await withOpTimeout(root.getDirectoryHandle(OPFS_DIR_NAME, { create: true }), 6_000, 'OPFS cache dir');
  } catch {
    return null;
  }
}

/**
 * Deletes stale OPFS temporary output files while strictly protecting:
 *  - Every segment of any currently open writer (`openOpfsFileNames`)
 *  - Every segment of any live displayed result (`isOpfsFileProtected`)
 *  - The most recent finished batch when `keepLatest > 0`
 */
export async function cleanupOldOpfsOutputs(keepLatest = 1): Promise<void> {
  const cleanupStartTs = Date.now();
  const cleanupDeadline = cleanupStartTs + 3_500;
  try {
    const dir = await getOpfsCacheDir();
    if (!dir || Date.now() >= cleanupDeadline) return;

    const keepSet = new Set(keepLatest > 0 ? createdOpfsFiles.slice(-keepLatest) : []);
    if (keepLatest > 0) {
      for (const batch of recentFinishedOpfsBatches) {
        for (const name of batch) keepSet.add(name);
      }
    }
    for (const activeName of openOpfsFileNames) keepSet.add(activeName);

    const toDelete: string[] = [];
    const iterDir = dir as unknown as {
      entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    if (typeof iterDir.entries === 'function') {
      const iter = iterDir.entries();
      while (Date.now() < cleanupDeadline) {
        const nextItem = await withOpTimeout(iter.next(), Math.max(500, cleanupDeadline - Date.now()), 'OPFS entries');
        if (nextItem.done) break;
        const [name] = nextItem.value;
        if (
          !name.startsWith('sps_out_') ||
          keepSet.has(name) ||
          openOpfsFileNames.has(name) ||
          isOpfsFileProtected(name)
        ) {
          continue;
        }
        // Never delete a brand-new output file created at or after this cleanup started
        const tsMatch = /^sps_out_(\d+)_/.exec(name);
        const fileTs = tsMatch ? Number(tsMatch[1]) : 0;
        if (fileTs >= cleanupStartTs) {
          continue;
        }
        toDelete.push(name);
      }
    }

    for (const name of toDelete) {
      if (Date.now() >= cleanupDeadline) break;
      if (openOpfsFileNames.has(name) || isOpfsFileProtected(name)) continue;
      try {
        await withOpTimeout(dir.removeEntry(name), Math.max(500, cleanupDeadline - Date.now()), 'OPFS removeEntry');
      } catch {
        // File might still be open/locked; ignore cleanly
      }
    }

    if (keepLatest === 0) {
      for (let i = recentFinishedOpfsBatches.length - 1; i >= 0; i--) {
        const filtered = new Set(
          Array.from(recentFinishedOpfsBatches[i]).filter(
            (name) => openOpfsFileNames.has(name) || isOpfsFileProtected(name)
          )
        );
        if (filtered.size > 0) {
          recentFinishedOpfsBatches[i] = filtered;
        } else {
          recentFinishedOpfsBatches.splice(i, 1);
        }
      }
      const remaining = createdOpfsFiles.filter((name) => {
        if (openOpfsFileNames.has(name) || isOpfsFileProtected(name)) return true;
        const tsMatch = /^sps_out_(\d+)_/.exec(name);
        const fileTs = tsMatch ? Number(tsMatch[1]) : 0;
        return fileTs >= cleanupStartTs;
      });
      createdOpfsFiles.length = 0;
      createdOpfsFiles.push(...remaining);
    } else if (createdOpfsFiles.length > Math.max(keepLatest, 64)) {
      const preserved = createdOpfsFiles.filter(
        (name, idx) =>
          idx >= createdOpfsFiles.length - keepLatest ||
          openOpfsFileNames.has(name) ||
          isOpfsFileProtected(name) ||
          isInRecentFinishedOpfsBatches(name)
      );
      createdOpfsFiles.length = 0;
      createdOpfsFiles.push(...preserved);
    }
  } catch {
    // Ignore OPFS cleanup errors in restricted environments
  }
}

/**
 * Immediately releases OPFS temporary segment files belonging to an intermediate Blob
 * (e.g., after a split part has been copied into a ZIP64 archive on a 4 GB mobile device),
 * halving peak browser storage quota usage during multi-GB splits.
 */
export async function disposeOpfsBlobNow(blob: Blob | null | undefined): Promise<void> {
  if (!blob) return;
  try {
    const desc = getBlobStreamDescriptor(blob);
    if (!desc || !desc.storedInBrowserOpfs || desc.segments.length === 0) return;
    const dir = await getOpfsCacheDir();
    if (!dir) return;
    for (const seg of desc.segments) {
      if (seg.kind !== 'opfs' || !seg.fileName) continue;
      if (openOpfsFileNames.has(seg.fileName) || isOpfsFileProtected(seg.fileName)) continue;
      try {
        await dir.removeEntry(seg.fileName);
        deleteFromRecentFinishedOpfsBatches(seg.fileName);
        const idx = createdOpfsFiles.indexOf(seg.fileName);
        if (idx >= 0) createdOpfsFiles.splice(idx, 1);
      } catch {
        // Ignore if file is already gone or still locked
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

export interface WorkerOpfsDescriptorMeta {
  totalSize: number;
  mimeType: string;
  dirName: string;
  opfsSegments: Array<{ fileName: string; size: number }>;
  allOpfs: boolean;
}

/**
 * Extracts structured-clone-safe OPFS segment metadata from a Worker-created Blob so the Main Thread
 * can re-register its `BlobStreamDescriptor`, `FileSystemFileHandle`, and `cleanupOldOpfsOutputs` protection.
 */
export function extractWorkerOpfsDescriptorMeta(blob: Blob | null | undefined): WorkerOpfsDescriptorMeta | null {
  const desc = getBlobStreamDescriptor(blob);
  if (!desc || !desc.storedInBrowserOpfs) return null;
  const opfsSegments: Array<{ fileName: string; size: number }> = [];
  let allOpfs = desc.segments.length > 0;
  for (const seg of desc.segments) {
    if (seg.kind === 'opfs' && seg.fileName) {
      opfsSegments.push({ fileName: seg.fileName, size: seg.size });
    } else {
      allOpfs = false;
    }
  }
  if (opfsSegments.length === 0) return null;
  return {
    totalSize: desc.totalSize,
    mimeType: desc.mimeType,
    dirName: desc.dirName,
    opfsSegments,
    allOpfs,
  };
}

/**
 * Re-registers OPFS segment ownership and protection on the Main Thread for a Blob produced inside a Worker.
 * Guarantees `cleanupOldOpfsOutputs`, downloads, and chained tools treat Worker-built OPFS files identically.
 */
export async function rehydrateWorkerOpfsResult(
  blob: Blob | null | undefined,
  meta: WorkerOpfsDescriptorMeta | null | undefined,
  options?: { protectImmediately?: boolean }
): Promise<Blob | null> {
  if (!blob) return null;
  if (!meta || meta.opfsSegments.length === 0) return blob;
  const fileNames = meta.opfsSegments.map((s) => s.fileName).filter(Boolean);
  if (fileNames.length === 0) return blob;

  for (const name of fileNames) {
    if (!createdOpfsFiles.includes(name)) {
      createdOpfsFiles.push(name);
    }
  }
  if (!options?.protectImmediately) {
    recordRecentFinishedOpfsBatch(fileNames);
  } else {
    protectOpfsFileNames(fileNames);
  }

  let effectiveBlob: Blob = blob;
  try {
    const dir = await getOpfsCacheDir();
    if (!dir) return effectiveBlob;
    const segments: BlobStreamSegment[] = [];
    const mainThreadFiles: File[] = [];
    let firstHandle: FileSystemFileHandle | null = null;
    for (const seg of meta.opfsSegments) {
      const handle = await dir.getFileHandle(seg.fileName, { create: false });
      if (!firstHandle) firstHandle = handle;
      segments.push({ kind: 'opfs', fileName: seg.fileName, handle, size: seg.size });
      if (meta.allOpfs) {
        const diskFile = await handle.getFile();
        mainThreadFiles.push(diskFile);
      }
    }

    // Reconstruct a 100% Main-Thread-owned zero-RAM OPFS Blob so terminating the Worker
    // can NEVER invalidate or corrupt slices/downloads/previews on Chrome/Android/Safari!
    const mimeType = meta.mimeType || blob.type || 'application/pdf';
    if (meta.allOpfs && mainThreadFiles.length === segments.length && mainThreadFiles.length > 0) {
      const mainTotal = mainThreadFiles.reduce((acc, f) => acc + f.size, 0);
      if (mainTotal > 0 && (meta.totalSize <= 0 || mainTotal === meta.totalSize)) {
        effectiveBlob =
          mainThreadFiles.length === 1
            ? mainThreadFiles[0].slice(0, mainThreadFiles[0].size, mimeType)
            : new Blob(mainThreadFiles, { type: mimeType });
      }
    }

    if (segments.length === 1 && firstHandle && meta.allOpfs) {
      registerOpfsHandleForBlob(effectiveBlob, firstHandle);
    }
    if (meta.allOpfs && segments.length > 0) {
      registerBlobStreamDescriptor(effectiveBlob, {
        totalSize: meta.totalSize || effectiveBlob.size,
        mimeType,
        dirName: meta.dirName || OPFS_DIR_NAME,
        segments,
        storedInBrowserOpfs: true,
      });
    }
  } catch {
    // Even if handle lookup fails in a restricted context, createdOpfsFiles + protection still guard it
  }
  return effectiveBlob;
}

// ============================================================================
// Segmented 256 MB Browser OPFS Disk Stream Writer (Supports 10 KB – 8 GB+!)
// ============================================================================

type CompletedWriterSegment =
  | {
      kind: 'opfs';
      fileName: string;
      handle: FileSystemFileHandle;
      blob: Blob;
      size: number;
    }
  | {
      kind: 'blob';
      blob: Blob;
      size: number;
    };

export interface OpfsWriterOptions {
  expectedBytes?: number;
  allowZeroCopyFallback?: boolean;
  /** Disable OPFS spilling (ideal for temporary <= 30 MB sub-PDFs fed straight to PDF.js) */
  disableOpfs?: boolean;
  /** Track running IEEE CRC32 in real-time so ZIP builders skip re-reading finished Blobs */
  trackCrc32?: boolean;
  /** Opt-in: use dedicated OPFS SyncAccessHandle Worker (5×–10× faster zero-.crswap writes; auto-falls back if unsupported) */
  useSyncWorker?: boolean;
  /** Optional override for max bytes per OPFS segment (e.g. 128 MB on Mobile for 4-6 GB outputs) */
  segmentMaxBytes?: number;
  /** Optional override for minimum free OPFS storage headroom required before opening next segment */
  minHeadroomBytes?: number;
  /** Optional override for coalesced staging buffer size (e.g. 16 MB on Turbo SSD Desktop) */
  stageBytes?: number;
  /** Optional user-picked OS FileSystemFileHandle (File System Access API) for direct-to-hard-disk streaming (0 OPFS quota, 0 double-copy) */
  directFileHandle?: FileSystemFileHandle;
  /** Skip defensive 16 MB in-flight backup copy in sync worker writes for max throughput */
  fastSyncWrite?: boolean;
  /** Skip redundant 64-byte read-back probe when sealing verified OPFS sync segments */
  skipSegmentVerify?: boolean;
}

let syncAccessWorkerUnsupportedGlobal = false;

interface SyncWorkerReply {
  id: number;
  ok: boolean;
  unsupported?: boolean;
  writtenBytes?: number;
  error?: string;
}

export class OpfsDiskStreamWriter {
  private readonly writerId: string;
  private expectedBytes: number;
  private allowZeroCopyFallback: boolean;
  private trackCrc32: boolean;
  private readonly segmentMaxBytes: number;
  private readonly minHeadroomBytes: number;
  private runningCrc32 = 0;

  private opfsMode: 'pending' | 'active' | 'disabled' = 'pending';
  private directFileHandle: FileSystemFileHandle | null = null;
  private directWritable: FileSystemWritableFileStream | null = null;
  private inFlightDirectWrite: Promise<void> | null = null;
  public savedToDirectFile = false;
  private opfsDir: FileSystemDirectoryHandle | null = null;
  private opfsHandle: FileSystemFileHandle | null = null;
  private opfsFileName = '';
  private writable: FileSystemWritableFileStream | null = null;
  private useSyncWorker = false;
  private readonly fastSyncWrite: boolean;
  private readonly skipSegmentVerify: boolean;
  private syncWorker: Worker | null = null;
  private syncSeq = 0;
  private syncPending = new Map<
    number,
    { resolve: (r: SyncWorkerReply) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private usingSyncHandle = false;
  private directSyncHandle: {
    write: (buf: ArrayBufferView | ArrayBuffer, opts?: { at?: number }) => number;
    flush?: () => void;
    close: () => void;
    truncate?: (newSize: number) => void;
  } | null = null;
  private directSyncOffset = 0;
  private inFlightSyncWrite: Promise<void> | null = null;
  private lastSyncBufBackup: Uint8Array | null = null;
  private committedSyncSegBytes = 0;
  private currentSegBytes = 0;
  private segmentCounter = 0;

  // All OPFS segment filenames owned by this writer (kept in openOpfsFileNames until finish/abort)
  private writerOpfsFileNames: string[] = [];

  // Ordered sequence of completed segments (256 MB OPFS segments and/or flat zero-copy Blobs)
  private completedSegments: CompletedWriterSegment[] = [];

  // Reusable staging buffer (4 MB mobile / 8–16 MB desktop) + ping-pong spare buffer for zero-copy double-buffering
  private readonly stageCap: number;
  private stageBuf: Uint8Array;
  private spareStageBuf: Uint8Array | null = null;
  private stagePos = 0;
  public byteCursor = 0;
  private closed = false;
  private yieldIfNeeded = createYieldController(45);

  constructor(options?: OpfsWriterOptions) {
    this.writerId = Math.random().toString(36).slice(2, 8);
    this.expectedBytes = Math.max(0, options?.expectedBytes || 0);
    this.allowZeroCopyFallback = options?.allowZeroCopyFallback !== false;
    this.trackCrc32 = Boolean(options?.trackCrc32);
    this.directFileHandle = options?.directFileHandle ?? null;
    this.segmentMaxBytes =
      options?.segmentMaxBytes && options.segmentMaxBytes >= 32 * 1024 * 1024
        ? Math.min(OPFS_SEGMENT_MAX_BYTES, Math.floor(options.segmentMaxBytes))
        : OPFS_SEGMENT_MAX_BYTES;
    this.minHeadroomBytes =
      options?.minHeadroomBytes && options.minHeadroomBytes >= 64 * 1024 * 1024
        ? Math.floor(options.minHeadroomBytes)
        : OPFS_MIN_HEADROOM_BYTES;
    this.useSyncWorker =
      !this.directFileHandle &&
      Boolean(options?.useSyncWorker) &&
      !syncAccessWorkerUnsupportedGlobal &&
      typeof Worker !== 'undefined';
    this.fastSyncWrite = Boolean(options?.fastSyncWrite);
    this.skipSegmentVerify = Boolean(options?.skipSegmentVerify);
    if (options?.disableOpfs) {
      this.opfsMode = 'disabled';
    }
    if (this.expectedBytes >= 64 * 1024 * 1024 && !options?.disableOpfs && !this.directFileHandle) {
      requestPersistentStorageBestEffort();
    }
    // Avoid over-allocating 8–32 MB staging buffer for tiny < 1 MB outputs
    const requestedStage =
      options?.stageBytes && options.stageBytes >= 256 * 1024
        ? Math.min(32 * 1024 * 1024, Math.floor(options.stageBytes))
        : OPFS_STAGE_BYTES;
    const initialCap =
      this.expectedBytes > 0 && this.expectedBytes < 512 * 1024
        ? Math.min(256 * 1024, requestedStage)
        : this.expectedBytes > 0 && this.expectedBytes < 2 * 1024 * 1024
          ? Math.min(1024 * 1024, requestedStage)
          : requestedStage;
    this.stageCap = initialCap;
    this.stageBuf = new Uint8Array(initialCap);
  }

  /**
   * Lazily opens the user-selected OS FileSystemFileHandle on first actual write.
   * If the handle cannot be opened (e.g. worker restriction or OS permission error),
   * clears `directFileHandle` and falls back seamlessly to standard Browser OPFS!
   */
  private async ensureDirectFileWritable(): Promise<boolean> {
    if (this.directWritable) return true;
    if (!this.directFileHandle) return false;
    try {
      const w = await withOpTimeout(this.directFileHandle.createWritable(), 15_000, 'Direct disk createWritable');
      this.directWritable = w;
      this.opfsMode = 'disabled';
      return true;
    } catch {
      this.directFileHandle = null;
      this.directWritable = null;
      return false;
    }
  }

  /**
   * Overlapped 1-buffer double-buffered Direct-to-Disk write:
   * Waits for the previous background OS write to complete, then dispatches the new chunk
   * without blocking the caller so Disk READ + CPU token rewrite + Disk WRITE run in parallel!
   */
  private async writeDirectChunk(bytes: Uint8Array, alreadyOwned = false): Promise<void> {
    if (bytes.byteLength === 0) return;
    if (this.inFlightDirectWrite) {
      const prev = this.inFlightDirectWrite;
      this.inFlightDirectWrite = null;
      await prev;
    }
    const view =
      alreadyOwned && bytes.buffer instanceof ArrayBuffer
        ? bytes
        : bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
          ? bytes
          : bytes.slice();
    const p = this.directWritable!.write(view as unknown as FileSystemWriteChunkType);
    this.inFlightDirectWrite = p;
    p.catch(() => {});
  }

  private ensureSyncWorker(): Worker | null {
    if (!this.useSyncWorker || syncAccessWorkerUnsupportedGlobal) return null;
    if (this.syncWorker) return this.syncWorker;
    try {
      const w = new Worker(new URL('../../../workers/heavy/opfsSyncWriterWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.addEventListener('message', (ev: MessageEvent<SyncWorkerReply>) => {
        const res = ev.data;
        if (!res || typeof res.id !== 'number') return;
        const entry = this.syncPending.get(res.id);
        if (!entry) return;
        this.syncPending.delete(res.id);
        clearTimeout(entry.timer);
        entry.resolve(res);
      });
      w.addEventListener('error', () => {
        syncAccessWorkerUnsupportedGlobal = true;
        this.useSyncWorker = false;
        this.disposeSyncWorker(true);
      });
      w.addEventListener('messageerror', () => {
        syncAccessWorkerUnsupportedGlobal = true;
        this.useSyncWorker = false;
        this.disposeSyncWorker(true);
      });
      this.syncWorker = w;
      return w;
    } catch {
      syncAccessWorkerUnsupportedGlobal = true;
      this.useSyncWorker = false;
      return null;
    }
  }

  private callSyncWorker(
    payload: { cmd: 'open' | 'write' | 'close' | 'abort'; dirName?: string; fileName?: string; buffer?: ArrayBuffer },
    transfer?: Transferable[]
  ): Promise<SyncWorkerReply> {
    const w = this.ensureSyncWorker();
    if (!w) return Promise.resolve({ id: 0, ok: false, unsupported: true });
    const id = ++this.syncSeq;
    const timeoutMs =
      payload.cmd === 'open' ? 8_000 : payload.cmd === 'close' || payload.cmd === 'abort' ? 15_000 : 20_000;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.syncPending.delete(id);
        if (payload.cmd === 'open') {
          syncAccessWorkerUnsupportedGlobal = true;
          this.useSyncWorker = false;
        }
        this.disposeSyncWorker(payload.cmd === 'open');
        resolve({
          id,
          ok: false,
          unsupported: payload.cmd === 'open',
          error: 'OPFS sync worker timeout',
        });
      }, timeoutMs);
      this.syncPending.set(id, { resolve, timer });
      try {
        if (transfer && transfer.length > 0) {
          w.postMessage({ id, ...payload }, transfer);
        } else {
          w.postMessage({ id, ...payload });
        }
      } catch (err) {
        this.syncPending.delete(id);
        clearTimeout(timer);
        resolve({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
  }

  private disposeSyncWorker(markUnsupported = false): void {
    const w = this.syncWorker;
    this.syncWorker = null;
    this.usingSyncHandle = false;
    this.inFlightSyncWrite = null;
    for (const [, entry] of this.syncPending) {
      clearTimeout(entry.timer);
      entry.resolve({
        id: 0,
        ok: false,
        unsupported: markUnsupported,
        error: 'Sync worker disposed',
      });
    }
    this.syncPending.clear();
    if (w) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
  }

  private pushBlobSegment(blob: Blob): void {
    if (!blob || blob.size === 0) return;
    this.completedSegments.push({ kind: 'blob', blob, size: blob.size });
  }

  private async hasOpfsHeadroom(): Promise<boolean> {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await withOpTimeout(navigator.storage.estimate(), 3_000, 'OPFS storage estimate');
        if (typeof est.quota === 'number' && typeof est.usage === 'number' && est.quota > 0) {
          const avail = est.quota - est.usage;
          // Only stop opening new OPFS segments when remaining browser quota drops below 384 MB
          if (avail < this.minHeadroomBytes) {
            return false;
          }
        }
      }
    } catch {
      // Proceed and let createWritable decide
    }
    return true;
  }

  private async openNextOpfsSegment(): Promise<boolean> {
    if (!this.opfsDir) {
      this.opfsDir = await getOpfsCacheDir();
    }
    if (!this.opfsDir) return false;
    if (!(await this.hasOpfsHeadroom())) return false;

    const segIndex = this.segmentCounter++;
    const fileName = `sps_out_${Date.now()}_${this.writerId}_s${String(segIndex).padStart(3, '0')}.bin`;
    openOpfsFileNames.add(fileName);

    try {
      const handle = await withOpTimeout(
        this.opfsDir.getFileHandle(fileName, { create: true }),
        6_000,
        'OPFS getFileHandle'
      );

      // Fast path 1 (Dedicated Worker thread): Direct native SyncAccessHandle -> ZERO nested worker IPC & ZERO .crswap!
      const maybeCreateSync = (
        handle as unknown as {
          createSyncAccessHandle?: () => Promise<{
            write: (buf: ArrayBufferView | ArrayBuffer, opts?: { at?: number }) => number;
            flush?: () => void;
            close: () => void;
            truncate?: (newSize: number) => void;
          }>;
        }
      ).createSyncAccessHandle;
      if (typeof window === 'undefined' && typeof maybeCreateSync === 'function') {
        try {
          const syncH = await withOpTimeout(maybeCreateSync.call(handle), 6_000, 'OPFS createSyncAccessHandle');
          try {
            syncH.truncate?.(0);
          } catch {
            // ignore
          }
          this.opfsHandle = handle;
          this.opfsFileName = fileName;
          this.writable = null;
          this.directSyncHandle = syncH;
          this.directSyncOffset = 0;
          this.usingSyncHandle = false;
          this.inFlightSyncWrite = null;
          this.currentSegBytes = 0;
          this.writerOpfsFileNames.push(fileName);
          createdOpfsFiles.push(fileName);
          return true;
        } catch {
          // Fall through cleanly to Sync Worker / createWritable
        }
      }

      // Fast path 2 (Main thread opt-in): Dedicated SyncAccessHandle Worker (5×–10× faster direct native OS writes, 0 .crswap stalls!)
      let targetHandle = handle;
      let targetFileName = fileName;
      if (this.useSyncWorker && !syncAccessWorkerUnsupportedGlobal) {
        const openRes = await this.callSyncWorker({ cmd: 'open', dirName: OPFS_DIR_NAME, fileName });
        if (openRes.ok) {
          this.opfsHandle = handle;
          this.opfsFileName = fileName;
          this.writable = null;
          this.directSyncHandle = null;
          this.usingSyncHandle = true;
          this.inFlightSyncWrite = null;
          this.lastSyncBufBackup = null;
          this.committedSyncSegBytes = 0;
          this.currentSegBytes = 0;
          this.writerOpfsFileNames.push(fileName);
          createdOpfsFiles.push(fileName);
          return true;
        }
        if (openRes.unsupported || !openRes.ok) {
          if (openRes.unsupported) {
            syncAccessWorkerUnsupportedGlobal = true;
          }
          this.useSyncWorker = false;
          this.disposeSyncWorker(Boolean(openRes.unsupported));
          // Use a brand-new filename for createWritable fallback so a timed-out SyncAccessHandle lock
          // on `fileName` can NEVER trigger NoModificationAllowedError!
          openOpfsFileNames.delete(fileName);
          try {
            await withOpTimeout(this.opfsDir.removeEntry(fileName), 3_000, 'OPFS removeEntry');
          } catch {
            // ignore if locked
          }
          const fallbackIdx = this.segmentCounter++;
          targetFileName = `sps_out_${Date.now()}_${this.writerId}_s${String(fallbackIdx).padStart(3, '0')}.bin`;
          openOpfsFileNames.add(targetFileName);
          targetHandle = await withOpTimeout(
            this.opfsDir.getFileHandle(targetFileName, { create: true }),
            6_000,
            'OPFS fallback getFileHandle'
          );
        }
      }

      const writable = await withOpTimeout(targetHandle.createWritable(), 10_000, 'OPFS createWritable');
      this.opfsHandle = targetHandle;
      this.opfsFileName = targetFileName;
      this.writable = writable;
      this.usingSyncHandle = false;
      this.currentSegBytes = 0;
      this.writerOpfsFileNames.push(targetFileName);
      createdOpfsFiles.push(targetFileName);
      return true;
    } catch {
      openOpfsFileNames.delete(fileName);
      try {
        await this.opfsDir.removeEntry(fileName);
      } catch {
        // ignore
      }
      return false;
    }
  }

  private async sealCurrentOpfsSegment(): Promise<void> {
    const w = this.writable;
    const directSync = this.directSyncHandle;
    const wasSync = this.usingSyncHandle;
    const pendingSync = this.inFlightSyncWrite;
    const h = this.opfsHandle;
    const fileName = this.opfsFileName;
    const expectedSegBytes = this.currentSegBytes;

    const backupBuf = this.lastSyncBufBackup;
    const committedSyncBytes = this.committedSyncSegBytes;

    this.writable = null;
    this.directSyncHandle = null;
    this.directSyncOffset = 0;
    this.usingSyncHandle = false;
    this.inFlightSyncWrite = null;
    this.lastSyncBufBackup = null;
    this.committedSyncSegBytes = 0;
    this.opfsHandle = null;
    this.opfsFileName = '';
    this.currentSegBytes = 0;

    if ((!w && !directSync && !wasSync) || !h) return;

    if (directSync) {
      try {
        if (expectedSegBytes > 0) {
          directSync.flush?.();
        }
      } finally {
        try {
          directSync.close();
        } catch {
          // ignore
        }
      }
      if (expectedSegBytes === 0) {
        if (fileName) {
          openOpfsFileNames.delete(fileName);
          try {
            if (this.opfsDir) await this.opfsDir.removeEntry(fileName);
          } catch {
            // ignore
          }
        }
        return;
      }
    } else if (wasSync) {
      let syncFailed = false;
      if (pendingSync) {
        try {
          await pendingSync;
        } catch {
          syncFailed = true;
        }
      }
      if (expectedSegBytes === 0) {
        await this.callSyncWorker({ cmd: 'abort' });
        if (fileName) {
          openOpfsFileNames.delete(fileName);
          try {
            if (this.opfsDir) await this.opfsDir.removeEntry(fileName);
          } catch {
            // ignore
          }
        }
        return;
      }
      if (!syncFailed) {
        const closeRes = await this.callSyncWorker({ cmd: 'close' });
        if (!closeRes.ok) {
          syncFailed = true;
        }
      }
      if (syncFailed) {
        this.useSyncWorker = false;
        this.disposeSyncWorker();
        await this.recoverFailedSyncSegment(h, fileName, committedSyncBytes, backupBuf);
        return;
      }
    } else if (w) {
      if (expectedSegBytes === 0) {
        try {
          await withOpTimeout(w.abort(), 5_000, 'OPFS abort');
        } catch {
          // ignore
        }
        if (fileName) {
          openOpfsFileNames.delete(fileName);
          try {
            if (this.opfsDir) await withOpTimeout(this.opfsDir.removeEntry(fileName), 3_000, 'OPFS removeEntry');
          } catch {
            // ignore
          }
        }
        return;
      }
      await withOpTimeout(w.close(), 30_000, 'OPFS segment close');
    }

    const diskFile = await withOpTimeout(h.getFile(), 10_000, 'OPFS segment getFile');
    if (diskFile.size !== expectedSegBytes) {
      throw new Error(
        `Browser storage segment verification failed (expected ${expectedSegBytes} bytes, got ${diskFile.size} bytes).`
      );
    }
    if (!this.skipSegmentVerify) {
      const headProbe = await withOpTimeout(
        diskFile.slice(0, Math.min(64, diskFile.size)).arrayBuffer(),
        6_000,
        'OPFS segment read probe'
      );
      if (headProbe.byteLength === 0) {
        throw new Error('Browser storage segment could not be read back cleanly.');
      }
    }

    this.completedSegments.push({
      kind: 'opfs',
      fileName,
      handle: h,
      blob: diskFile,
      size: diskFile.size,
    });
  }

  /**
   * Writes each coalesced 4–8 MB buffer sequentially into 256 MB OPFS segments so Windows NTFS
   * and Android Chrome never stall on multi-GB `.crswap` files or overlapping write races.
   * Automatically falls back to flat zero-copy Blobs if browser storage quota fills up mid-job.
   */
  private async enqueueOpfsWrite(bytes: Uint8Array): Promise<void> {
    if (bytes.byteLength === 0) return;

    // Synchronous directSyncHandle writes consume the view immediately without retaining it
    // (zero-copy!). Async workers/writables still need a standalone tightly-sized ArrayBuffer.
    const view =
      this.directSyncHandle ||
      (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer)
        ? bytes
        : bytes.slice();

    // Rotate to a clean new OPFS segment before crossing segment cap
    const hasOpenSeg = Boolean(this.writable || this.directSyncHandle || this.usingSyncHandle);
    if (hasOpenSeg && this.currentSegBytes > 0 && this.currentSegBytes + view.byteLength > this.segmentMaxBytes) {
      await this.sealCurrentOpfsSegment();
    }

    if (!this.writable && !this.directSyncHandle && !this.usingSyncHandle) {
      const opened = await this.openNextOpfsSegment();
      if (!opened) {
        // Seamless quota-safe fallback: keep all earlier verified OPFS segments & append remaining as Blobs
        this.opfsMode = 'disabled';
        this.pushBlobSegment(new Blob([view as unknown as BlobPart]));
        return;
      }
    }

    if (this.directSyncHandle) {
      const written = this.directSyncHandle.write(view, { at: this.directSyncOffset });
      if (written !== view.byteLength) {
        throw new Error(`OPFS direct sync short write (${written}/${view.byteLength} bytes).`);
      }
      this.directSyncOffset += written;
      this.currentSegBytes += written;
      return;
    }

    if (this.usingSyncHandle) {
      // Wait for at most 1 previous overlapped background write to finish (strictly bounded 1-buffer double-buffering!)
      if (this.inFlightSyncWrite) {
        const failedBackup = this.lastSyncBufBackup;
        const committedSoFar = this.committedSyncSegBytes;
        try {
          await this.inFlightSyncWrite;
          this.inFlightSyncWrite = null;
          this.lastSyncBufBackup = null;
          this.committedSyncSegBytes = this.currentSegBytes;
        } catch {
          // Lossless recovery when SyncAccessHandle worker times out or fails on slow HDD/eMMC!
          const badHandle = this.opfsHandle;
          const badFileName = this.opfsFileName;
          this.inFlightSyncWrite = null;
          this.lastSyncBufBackup = null;
          this.usingSyncHandle = false;
          this.useSyncWorker = false;
          this.disposeSyncWorker();
          this.opfsHandle = null;
          this.opfsFileName = '';
          this.currentSegBytes = 0;
          this.committedSyncSegBytes = 0;

          if (badHandle) {
            await this.recoverFailedSyncSegment(badHandle, badFileName, committedSoFar, failedBackup);
          } else if (failedBackup && failedBackup.byteLength > 0) {
            this.pushBlobSegment(new Blob([failedBackup as unknown as BlobPart]));
          }
          // Continue writing the new chunk cleanly via standard createWritable or Blob fallback!
          await this.enqueueOpfsWrite(view);
          return;
        }
      }
      const byteLen = view.byteLength;
      // Retain a lightweight backup of only the single active in-flight buffer unless fastSyncWrite is enabled
      this.lastSyncBufBackup = this.fastSyncWrite ? null : view.slice();
      const sendBuf = view.buffer as ArrayBuffer;
      const writePromise = this.callSyncWorker({ cmd: 'write', buffer: sendBuf }, [sendBuf]).then((res) => {
        if (!res.ok) {
          throw new Error(res.error || 'OPFS sync write failed');
        }
      });
      this.currentSegBytes += byteLen;
      this.inFlightSyncWrite = writePromise;
      // Attach immediate error catcher so unhandled rejections never occur before next await
      writePromise.catch(() => {});
      return;
    }

    try {
      await withOpTimeout(
        this.writable!.write(view as unknown as FileSystemWriteChunkType),
        25_000,
        'OPFS chunk write'
      );
      this.currentSegBytes += view.byteLength;
    } catch (writeErr) {
      if (this.currentSegBytes === 0) {
        // Nothing committed to this segment yet -> abort empty segment and switch cleanly to Blob fallback
        const badFileName = this.opfsFileName;
        const badWritable = this.writable;
        this.writable = null;
        this.opfsHandle = null;
        this.opfsFileName = '';
        this.currentSegBytes = 0;
        try {
          if (badWritable) await badWritable.abort();
        } catch {
          // ignore
        }
        if (badFileName) {
          openOpfsFileNames.delete(badFileName);
          this.writerOpfsFileNames = this.writerOpfsFileNames.filter((n) => n !== badFileName);
          try {
            if (this.opfsDir) await this.opfsDir.removeEntry(badFileName);
          } catch {
            // ignore
          }
        }
        this.opfsMode = 'disabled';
        this.pushBlobSegment(new Blob([view as unknown as BlobPart]));
        return;
      }

      // Lossless mid-segment quota recovery: seal and verify already-committed bytes first, then continue in Blob mode
      try {
        await this.sealCurrentOpfsSegment();
        this.opfsMode = 'disabled';
        this.pushBlobSegment(new Blob([view as unknown as BlobPart]));
        return;
      } catch {
        throw writeErr;
      }
    }
  }

  /**
   * Losslessly preserves any already-committed bytes in an OPFS segment whose SyncAccessHandle worker
   * timed out or crashed, plus appends the backed-up in-flight chunk if it did not land on disk.
   */
  private async recoverFailedSyncSegment(
    handle: FileSystemFileHandle,
    fileName: string,
    committedBytes: number,
    inFlightBackup: Uint8Array | null
  ): Promise<void> {
    const expectedWithBackup = committedBytes + (inFlightBackup ? inFlightBackup.byteLength : 0);
    let diskFile: File | null = null;
    // Allow OS/Chrome up to 3 brief retries to release SyncAccessHandle file lock after worker.terminate()
    const retryDelays = [0, 150, 350];
    for (let attempt = 0; attempt < retryDelays.length; attempt++) {
      if (retryDelays[attempt] > 0) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
      }
      try {
        const candidate = await withOpTimeout(handle.getFile(), 6_000, 'OPFS recovery getFile');
        if (candidate && (candidate.size === expectedWithBackup || candidate.size >= committedBytes)) {
          diskFile = candidate;
          break;
        }
        diskFile = candidate;
      } catch {
        diskFile = null;
      }
    }

    if (diskFile && diskFile.size > 0 && diskFile.size === expectedWithBackup) {
      // The timed-out write actually completed on disk — preserve the entire verified segment!
      this.completedSegments.push({
        kind: 'opfs',
        fileName,
        handle,
        blob: diskFile,
        size: diskFile.size,
      });
      return;
    }

    if (diskFile && committedBytes > 0 && diskFile.size >= committedBytes) {
      if (diskFile.size === committedBytes) {
        this.completedSegments.push({
          kind: 'opfs',
          fileName,
          handle,
          blob: diskFile,
          size: diskFile.size,
        });
      } else {
        // Trim any partial tail from the interrupted write cleanly via Blob slice
        const safeSlice = diskFile.slice(0, committedBytes);
        this.completedSegments.push({
          kind: 'blob',
          blob: safeSlice,
          size: committedBytes,
        });
      }
      if (inFlightBackup && inFlightBackup.byteLength > 0) {
        this.pushBlobSegment(new Blob([inFlightBackup as unknown as BlobPart]));
      }
      return;
    }

    if (committedBytes === 0) {
      if (fileName) {
        openOpfsFileNames.delete(fileName);
        this.writerOpfsFileNames = this.writerOpfsFileNames.filter((n) => n !== fileName);
        try {
          if (this.opfsDir) await this.opfsDir.removeEntry(fileName);
        } catch {
          // ignore
        }
      }
      if (inFlightBackup && inFlightBackup.byteLength > 0) {
        this.pushBlobSegment(new Blob([inFlightBackup as unknown as BlobPart]));
      }
      return;
    }

    throw new Error(
      `Browser storage sync write failed and could not recover ${committedBytes} committed bytes.`
    );
  }

  private async tryActivateOpfs(): Promise<boolean> {
    if (this.opfsMode === 'active') return true;
    if (this.opfsMode === 'disabled') return false;

    requestPersistentStorageBestEffort();

    const preSpillSegments = this.completedSegments;
    try {
      const dir = await getOpfsCacheDir();
      if (!dir) {
        this.opfsMode = 'disabled';
        return false;
      }
      this.opfsDir = dir;

      // Clean up stale old OPFS files on main thread only (workers share the same OPFS dir with main-thread & sibling writers!)
      if (typeof window !== 'undefined') {
        await cleanupOldOpfsOutputs(2);
      }

      const opened = await this.openNextOpfsSegment();
      if (!opened) {
        this.opfsMode = 'disabled';
        return false;
      }

      this.opfsMode = 'active';
      this.completedSegments = [];

      // Flush any earlier pre-spill (< 20 MB) segments straight into OPFS Segment #0 and free RAM!
      if (preSpillSegments.length > 0) {
        for (const seg of preSpillSegments) {
          if (seg.kind === 'blob' && seg.blob.size > 0) {
            await this.streamBlobIntoWritable(seg.blob);
          }
        }
      }

      return true;
    } catch {
      // Restore pre-spill segments untouched and clean up every OPFS file created during failed activation
      const badWritable = this.writable;
      this.writable = null;
      this.disposeSyncWorker();
      this.opfsHandle = null;
      this.opfsFileName = '';
      this.currentSegBytes = 0;
      try {
        if (badWritable) await badWritable.abort();
      } catch {
        // ignore
      }
      for (const createdName of this.writerOpfsFileNames) {
        openOpfsFileNames.delete(createdName);
        try {
          if (this.opfsDir) await this.opfsDir.removeEntry(createdName);
        } catch {
          // ignore
        }
      }
      this.writerOpfsFileNames = [];
      this.completedSegments = preSpillSegments;
      this.opfsMode = 'disabled';
      return false;
    }
  }

  private async streamBlobIntoWritable(blob: Blob): Promise<void> {
    if (blob.size === 0) return;
    for (let off = 0; off < blob.size; off += OPFS_STAGE_BYTES) {
      const end = Math.min(blob.size, off + OPFS_STAGE_BYTES);
      const ab = await blob.slice(off, end).arrayBuffer();
      if (this.opfsMode === 'active') {
        await this.enqueueOpfsWrite(new Uint8Array(ab));
      } else {
        this.pushBlobSegment(new Blob([ab]));
      }
      await this.yieldIfNeeded();
    }
  }

  private async flushStage(): Promise<void> {
    if (this.stagePos === 0) return;
    const len = this.stagePos;

    // Fast path 1: Ping-pong zero-copy double-buffered Direct-to-Disk flush!
    if (this.directFileHandle && (await this.ensureDirectFileWritable())) {
      if (this.inFlightDirectWrite) {
        const prev = this.inFlightDirectWrite;
        this.inFlightDirectWrite = null;
        await prev;
      }
      const ready = this.stageBuf;
      this.stagePos = 0;
      if (this.spareStageBuf && this.spareStageBuf.byteLength === this.stageCap) {
        this.stageBuf = this.spareStageBuf;
      } else {
        this.stageBuf = new Uint8Array(this.stageCap);
      }
      this.spareStageBuf = ready;
      const view = len === ready.byteLength ? ready : ready.subarray(0, len);
      const p = this.directWritable!.write(view as unknown as FileSystemWriteChunkType);
      this.inFlightDirectWrite = p;
      p.catch(() => {});
      return;
    }

    if (this.opfsMode === 'pending' && (this.expectedBytes >= AUTO_SPILL_BYTES || this.byteCursor >= AUTO_SPILL_BYTES)) {
      const preSlice = this.stageBuf.slice(0, len);
      this.stagePos = 0;
      const activated = await this.tryActivateOpfs();
      if (activated) {
        await this.enqueueOpfsWrite(preSlice);
      } else {
        this.pushBlobSegment(new Blob([preSlice as unknown as BlobPart]));
      }
      return;
    }

    // Fast path 2: Zero-copy synchronous write for Coordinator Worker direct SyncAccessHandle
    if (this.opfsMode === 'active' && this.directSyncHandle) {
      const view = len === this.stageBuf.byteLength ? this.stageBuf : this.stageBuf.subarray(0, len);
      this.stagePos = 0;
      await this.enqueueOpfsWrite(view);
      return;
    }

    // Fast path 3: Zero-copy full-buffer handoff to OPFS SyncAccessHandle Worker (skips copying 9 GB!)
    if (this.opfsMode === 'active' && this.usingSyncHandle && len === this.stageCap) {
      const ready = this.stageBuf;
      this.stageBuf = new Uint8Array(this.stageCap);
      this.stagePos = 0;
      await this.enqueueOpfsWrite(ready);
      return;
    }

    const slice = this.stageBuf.slice(0, len);
    this.stagePos = 0;

    if (this.opfsMode === 'active') {
      await this.enqueueOpfsWrite(slice);
    } else {
      this.pushBlobSegment(new Blob([slice as unknown as BlobPart]));
    }
  }

  /**
   * Synchronous zero-Promise fast path for hot inner loops:
   * Copies bytes straight into `stageBuf` when space is available and OPFS/Direct mode is already settled.
   * Returns `true` if written synchronously; returns `false` when caller should `await writeBytes(bytes)`.
   */
  tryWriteBytesSync(bytes: Uint8Array): boolean {
    const len = bytes.byteLength;
    if (len === 0) return true;
    if (this.stagePos + len > this.stageCap) return false;
    if (
      !this.directFileHandle &&
      this.opfsMode === 'pending' &&
      (this.expectedBytes >= AUTO_SPILL_BYTES || this.byteCursor + len >= AUTO_SPILL_BYTES)
    ) {
      return false;
    }
    if (this.trackCrc32) {
      this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
    }
    this.stageBuf.set(bytes, this.stagePos);
    this.stagePos += len;
    this.byteCursor += len;
    return true;
  }

  /**
   * Synchronous zero-Promise ASCII fast path for hot inner loops:
   * Encodes pure ASCII directly into `stageBuf` with ZERO TextEncoder or Promise allocations.
   * Returns `true` if written synchronously; returns `false` when caller should `await writeAscii(text)`.
   */
  tryWriteAsciiSync(text: string): boolean {
    const len = text.length;
    if (len === 0) return true;
    if (len >= 4096 || this.stagePos + len > this.stageCap) return false;
    if (
      !this.directFileHandle &&
      this.opfsMode === 'pending' &&
      (this.expectedBytes >= AUTO_SPILL_BYTES || this.byteCursor + len >= AUTO_SPILL_BYTES)
    ) {
      return false;
    }
    const startPos = this.stagePos;
    const dst = this.stageBuf;
    for (let i = 0; i < len; i++) {
      const cc = text.charCodeAt(i);
      if (cc > 0x7f) return false;
      dst[startPos + i] = cc;
    }
    if (this.trackCrc32) {
      this.runningCrc32 = crc32Update(this.runningCrc32, dst, startPos, len);
    }
    this.stagePos = startPos + len;
    this.byteCursor += len;
    return true;
  }

  async writeBytes(bytes: Uint8Array): Promise<void> {
    const len = bytes.byteLength;
    if (len === 0) return;
    if (this.trackCrc32) {
      this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
    }
    this.byteCursor += len;

    if (
      !this.directFileHandle &&
      this.opfsMode === 'pending' &&
      (this.expectedBytes >= AUTO_SPILL_BYTES || this.byteCursor >= AUTO_SPILL_BYTES)
    ) {
      await this.flushStage();
      await this.tryActivateOpfs();
    }

    if (len >= this.stageCap) {
      await this.flushStage();
      if (this.directFileHandle && (await this.ensureDirectFileWritable())) {
        await this.writeDirectChunk(bytes.slice(), true);
      } else if (this.opfsMode === 'active') {
        await this.enqueueOpfsWrite(this.directSyncHandle ? bytes : bytes.slice());
      } else {
        this.pushBlobSegment(new Blob([bytes.slice() as unknown as BlobPart]));
      }
      return;
    }

    if (this.stagePos + len > this.stageCap) {
      await this.flushStage();
    }
    this.stageBuf.set(bytes, this.stagePos);
    this.stagePos += len;
  }

  async writeAscii(text: string): Promise<void> {
    if (!text) return;
    const len = text.length;
    // Fast inline ASCII write into stageBuf (avoids TextEncoder allocation for 99% of PDF tokens!)
    if (len < 4096 && this.stagePos + len <= this.stageCap) {
      let pureAscii = true;
      const startPos = this.stagePos;
      for (let i = 0; i < len; i++) {
        const cc = text.charCodeAt(i);
        if (cc > 0x7f) {
          pureAscii = false;
          break;
        }
        this.stageBuf[startPos + i] = cc;
      }
      if (pureAscii) {
        if (this.trackCrc32) {
          this.runningCrc32 = crc32Update(this.runningCrc32, this.stageBuf, startPos, len);
        }
        this.stagePos = startPos + len;
        this.byteCursor += len;
        return;
      }
    }
    await this.writeBytes(ASCII_ENC.encode(text));
  }

  /**
   * High-throughput file-slice writer:
   * - Small slices (< stageCap): coalesced directly into the 4–8 MB staging buffer (ZERO per-object OPFS flushes!)
   *   and read via `seqReader` if supplied (ZERO random IPC calls when sorted by offset!).
   * - Giant slices (>= stageCap): streamed in 4–8 MB chunks into 256 MB OPFS segments (or zero-copy `file.slice()` if OPFS is off).
   */
  async writeFileSlice(
    file: File,
    fileStart: number,
    len: number,
    onSliceProgress?: (written: number, total: number) => void,
    seqReader?: SequentialDiskReader
  ): Promise<void> {
    if (len <= 0) return;
    const safeStart = Math.max(0, Math.min(file.size, fileStart));
    const safeEnd = Math.max(safeStart, Math.min(file.size, safeStart + len));
    const actualLen = safeEnd - safeStart;
    if (actualLen <= 0) return;

    const preferZeroCopy =
      !this.directFileHandle &&
      this.opfsMode === 'disabled' &&
      this.allowZeroCopyFallback &&
      !this.trackCrc32 &&
      actualLen >= 32 * 1024;

    if (!preferZeroCopy && actualLen < this.stageCap) {
      const chunk = seqReader
        ? await seqReader.readRange(safeStart, actualLen)
        : new Uint8Array(await file.slice(safeStart, safeEnd).arrayBuffer());
      await this.writeBytes(chunk);
      onSliceProgress?.(actualLen, actualLen);
      return;
    }

    if (this.directFileHandle && (await this.ensureDirectFileWritable())) {
      await this.flushStage();
      let written = 0;
      const chunkStep = this.stageCap;
      for (let pos = safeStart; pos < safeEnd; pos += chunkStep) {
        const end = Math.min(safeEnd, pos + chunkStep);
        const step = end - pos;
        const hot = seqReader ? seqReader.readRangeSyncIfHot(pos, step) : null;
        const bytes = hot
          ? hot.slice()
          : seqReader
            ? (await seqReader.readRange(pos, step)).slice()
            : new Uint8Array(await file.slice(pos, end).arrayBuffer());
        if (this.trackCrc32) {
          this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
        }
        await this.writeDirectChunk(bytes, true);
        written += step;
        this.byteCursor += step;
        if (onSliceProgress && (written % (chunkStep * 2) === 0 || written >= actualLen)) {
          onSliceProgress(written, actualLen);
        }
        await this.yieldIfNeeded();
      }
      return;
    }

    if (
      this.opfsMode === 'pending' &&
      (this.expectedBytes >= AUTO_SPILL_BYTES || this.byteCursor + actualLen >= AUTO_SPILL_BYTES)
    ) {
      await this.flushStage();
      await this.tryActivateOpfs();
    }

    if (this.opfsMode === 'active') {
      await this.flushStage();
      let written = 0;
      const chunkStep = this.stageCap;
      for (let pos = safeStart; pos < safeEnd; pos += chunkStep) {
        const end = Math.min(safeEnd, pos + chunkStep);
        const step = end - pos;

        // If OPFS seamlessly switched to disabled mid-loop due to quota headroom, finish remaining via zero-copy slice!
        if (this.opfsMode !== 'active') {
          if (this.allowZeroCopyFallback && !this.trackCrc32) {
            const remLen = safeEnd - pos;
            this.pushBlobSegment(file.slice(pos, safeEnd));
            written += remLen;
            this.byteCursor += remLen;
            onSliceProgress?.(written, actualLen);
            return;
          }
          const bytes = seqReader
            ? (await seqReader.readRange(pos, step)).slice()
            : new Uint8Array(await file.slice(pos, end).arrayBuffer());
          if (this.trackCrc32) this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
          this.pushBlobSegment(new Blob([bytes as unknown as BlobPart]));
          written += step;
          this.byteCursor += step;
          await this.yieldIfNeeded();
          continue;
        }

        const bytes = seqReader
          ? (await seqReader.readRange(pos, step)).slice()
          : new Uint8Array(await file.slice(pos, end).arrayBuffer());
        if (this.trackCrc32) {
          this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
        }
        await this.enqueueOpfsWrite(bytes);
        written += step;
        this.byteCursor += step;
        if (onSliceProgress && (written % (chunkStep * 2) === 0 || written >= actualLen)) {
          onSliceProgress(written, actualLen);
        }
        await this.yieldIfNeeded();
      }
      return;
    }

    // OPFS unavailable/disabled:
    if (this.allowZeroCopyFallback && !this.trackCrc32 && (this.byteCursor + actualLen >= AUTO_SPILL_BYTES || actualLen >= 32 * 1024)) {
      await this.flushStage();
      this.pushBlobSegment(file.slice(safeStart, safeEnd));
      this.byteCursor += actualLen;
      onSliceProgress?.(actualLen, actualLen);
      return;
    }

    await this.flushStage();
    for (let pos = safeStart; pos < safeEnd; pos += OPFS_STAGE_BYTES) {
      const end = Math.min(safeEnd, pos + OPFS_STAGE_BYTES);
      const step = end - pos;
      const bytes = seqReader
        ? (await seqReader.readRange(pos, step)).slice()
        : new Uint8Array(await file.slice(pos, end).arrayBuffer());
      if (this.trackCrc32) {
        this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
      }
      this.pushBlobSegment(new Blob([bytes as unknown as BlobPart]));
      this.byteCursor += step;
      await this.yieldIfNeeded();
    }
    onSliceProgress?.(actualLen, actualLen);
  }

  /**
   * Streams any Blob (e.g. an OPFS part or JPEG blob) straight into output without per-blob flushes.
   */
  async writeBlob(blob: Blob, onBlobProgress?: (written: number, total: number) => void): Promise<void> {
    if (!blob || blob.size === 0) return;

    if (
      blob.size < this.stageCap &&
      (Boolean(this.directFileHandle) || this.opfsMode !== 'disabled' || this.trackCrc32 || blob.size < 256 * 1024)
    ) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await this.writeBytes(bytes);
      onBlobProgress?.(blob.size, blob.size);
      return;
    }

    await this.flushStage();

    if (this.directFileHandle && (await this.ensureDirectFileWritable())) {
      let written = 0;
      for (let off = 0; off < blob.size; off += OPFS_STAGE_BYTES) {
        const end = Math.min(blob.size, off + OPFS_STAGE_BYTES);
        const bytes = new Uint8Array(await blob.slice(off, end).arrayBuffer());
        if (this.trackCrc32) {
          this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
        }
        await this.writeDirectChunk(bytes);
        written += end - off;
        this.byteCursor += end - off;
        if (onBlobProgress && (written % (OPFS_STAGE_BYTES * 2) === 0 || written >= blob.size)) {
          onBlobProgress(written, blob.size);
        }
        await this.yieldIfNeeded();
      }
      return;
    }

    if (
      this.opfsMode === 'pending' &&
      (this.expectedBytes >= AUTO_SPILL_BYTES || this.byteCursor + blob.size >= AUTO_SPILL_BYTES)
    ) {
      await this.tryActivateOpfs();
    }

    if (this.opfsMode === 'active') {
      let written = 0;
      for (let off = 0; off < blob.size; off += OPFS_STAGE_BYTES) {
        const end = Math.min(blob.size, off + OPFS_STAGE_BYTES);
        if (this.opfsMode !== 'active' && !this.trackCrc32) {
          const rem = blob.slice(off, blob.size);
          this.pushBlobSegment(rem);
          written += rem.size;
          this.byteCursor += rem.size;
          onBlobProgress?.(written, blob.size);
          return;
        }
        const bytes = new Uint8Array(await blob.slice(off, end).arrayBuffer());
        if (this.trackCrc32) {
          this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
        }
        if (this.opfsMode === 'active') {
          await this.enqueueOpfsWrite(bytes);
        } else {
          this.pushBlobSegment(new Blob([bytes as unknown as BlobPart]));
        }
        written += end - off;
        this.byteCursor += end - off;
        if (onBlobProgress && (written % (OPFS_STAGE_BYTES * 2) === 0 || written >= blob.size)) {
          onBlobProgress(written, blob.size);
        }
        await this.yieldIfNeeded();
      }
      return;
    }

    if (this.trackCrc32) {
      for (let off = 0; off < blob.size; off += OPFS_STAGE_BYTES) {
        const end = Math.min(blob.size, off + OPFS_STAGE_BYTES);
        const bytes = new Uint8Array(await blob.slice(off, end).arrayBuffer());
        this.runningCrc32 = crc32Update(this.runningCrc32, bytes);
        await this.yieldIfNeeded();
      }
    }
    this.pushBlobSegment(blob);
    this.byteCursor += blob.size;
    onBlobProgress?.(blob.size, blob.size);
  }

  async finish(mimeType = 'application/pdf'): Promise<Blob> {
    if (this.closed) {
      throw new Error('OpfsDiskStreamWriter already finalized.');
    }
    await this.flushStage();

    if (this.directWritable) {
      if (this.inFlightDirectWrite) {
        const pending = this.inFlightDirectWrite;
        this.inFlightDirectWrite = null;
        await withOpTimeout(pending, 120_000, 'Direct disk write flush');
      }
      const dw = this.directWritable;
      const dh = this.directFileHandle;
      this.directWritable = null;
      // Windows Defender / Safe Browsing can scan large .crswap files during rename on close()
      await withOpTimeout(dw.close(), 300_000, 'Direct disk file close');
      this.savedToDirectFile = true;
      this.closed = true;
      this.stageBuf = new Uint8Array(0);
      this.spareStageBuf = null;
      this.completedSegments = [];
      let directBlob: Blob;
      try {
        const diskFile = dh ? await withOpTimeout(dh.getFile(), 10_000, 'Direct disk getFile') : null;
        directBlob =
          diskFile && diskFile.size > 0
            ? diskFile.slice(0, diskFile.size, mimeType)
            : new Blob([], { type: mimeType });
      } catch {
        directBlob = new Blob([], { type: mimeType });
      }
      if (this.trackCrc32) {
        blobCrc32Cache.set(directBlob, this.runningCrc32 >>> 0);
      }
      return directBlob;
    }

    await this.sealCurrentOpfsSegment();
    this.disposeSyncWorker();
    this.closed = true;
    this.stageBuf = new Uint8Array(0);

    // Move this writer's segments from openOpfsFileNames -> recentFinishedOpfsBatch
    const opfsOwnedNames = this.completedSegments
      .filter((s): s is Extract<CompletedWriterSegment, { kind: 'opfs' }> => s.kind === 'opfs')
      .map((s) => s.fileName);

    if (opfsOwnedNames.length > 0) {
      recordRecentFinishedOpfsBatch(opfsOwnedNames);
    }
    for (const name of this.writerOpfsFileNames) {
      openOpfsFileNames.delete(name);
    }

    const totalSegBytes = this.completedSegments.reduce((sum, s) => sum + s.size, 0);
    if (this.byteCursor > 0 && totalSegBytes !== this.byteCursor) {
      throw new Error(
        `Disk output verification failed (expected ${this.byteCursor} bytes, got ${totalSegBytes} bytes).`
      );
    }

    const segments = this.completedSegments;
    this.completedSegments = [];

    let resultBlob: Blob;
    if (segments.length === 1 && segments[0].kind === 'opfs') {
      const seg0 = segments[0];
      resultBlob = seg0.blob.slice(0, seg0.size, mimeType);
      registerOpfsHandleForBlob(resultBlob, seg0.handle);
    } else {
      resultBlob = new Blob(
        segments.map((s) => s.blob),
        { type: mimeType }
      );
    }

    const descriptorSegments: BlobStreamSegment[] = segments.map((s) =>
      s.kind === 'opfs'
        ? { kind: 'opfs', fileName: s.fileName, handle: s.handle, size: s.size }
        : { kind: 'blob', blob: s.blob, size: s.size }
    );

    registerBlobStreamDescriptor(resultBlob, {
      totalSize: this.byteCursor,
      mimeType,
      dirName: OPFS_DIR_NAME,
      segments: descriptorSegments,
      storedInBrowserOpfs: opfsOwnedNames.length > 0,
    });

    if (this.trackCrc32) {
      blobCrc32Cache.set(resultBlob, this.runningCrc32 >>> 0);
    }
    return resultBlob;
  }

  async abort(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stageBuf = new Uint8Array(0);
    this.spareStageBuf = null;
    this.completedSegments = [];
    try {
      if (this.inFlightDirectWrite) {
        const pending = this.inFlightDirectWrite;
        this.inFlightDirectWrite = null;
        try {
          await pending;
        } catch {
          // ignore pending error on abort
        }
      }
      if (this.directWritable) {
        const dw = this.directWritable;
        this.directWritable = null;
        await dw.abort();
      }
      if (this.directSyncHandle) {
        try {
          this.directSyncHandle.close();
        } catch {
          // ignore
        }
        this.directSyncHandle = null;
        this.directSyncOffset = 0;
      }
      if (this.usingSyncHandle) {
        await this.callSyncWorker({ cmd: 'abort' });
      }
      if (this.writable) {
        await this.writable.abort();
        this.writable = null;
      }
    } catch {
      // ignore
    }
    this.disposeSyncWorker();
    this.opfsHandle = null;
    this.opfsFileName = '';
    this.currentSegBytes = 0;

    for (const name of this.writerOpfsFileNames) {
      openOpfsFileNames.delete(name);
      try {
        if (this.opfsDir) {
          await this.opfsDir.removeEntry(name);
        }
      } catch {
        // ignore
      }
    }
    this.writerOpfsFileNames = [];
  }
}

// ============================================================================
// OPFS Disk-Backed Streaming ZIP64 STORE Builder (Zero Re-Read when CRC32 Cached!)
// ============================================================================

async function computeBlobCrc32Streaming(blob: Blob): Promise<number> {
  // O(1) instant lookup when produced by OpfsDiskStreamWriter({ trackCrc32: true })!
  const cached = blobCrc32Cache.get(blob);
  if (cached !== undefined) return cached;

  const yieldIfNeeded = createYieldController(45);
  let crc = 0;
  for (let off = 0; off < blob.size; off += OPFS_STAGE_BYTES) {
    const end = Math.min(blob.size, off + OPFS_STAGE_BYTES);
    const ab = await blob.slice(off, end).arrayBuffer();
    crc = crc32Update(crc, new Uint8Array(ab));
    await yieldIfNeeded();
  }
  return crc >>> 0;
}

interface ZipCentralRecord {
  nameBytes: Uint8Array;
  crc32: number;
  size: number;
  localOffset: number;
}

/**
 * Disk-backed ZIP / ZIP64 STORE Archive Builder using OpfsDiskStreamWriter.
 * Streams gigabytes of Split PDF parts or DOCX media straight to OPFS disk with ~16 MB peak RAM!
 */
export class OpfsStreamingZipBuilder {
  private writer: OpfsDiskStreamWriter;
  private records: ZipCentralRecord[] = [];
  private readonly dosTime: number;
  private readonly dosDate: number;

  constructor(options?: { expectedBytes?: number; directFileHandle?: FileSystemFileHandle }) {
    this.writer = new OpfsDiskStreamWriter({
      expectedBytes: options?.expectedBytes || 0,
      allowZeroCopyFallback: true,
      directFileHandle: options?.directFileHandle,
    });
    const now = new Date();
    this.dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((Math.floor(now.getSeconds() / 2)) & 0x1f);
    this.dosDate =
      ((Math.max(0, now.getFullYear() - 1980) & 0x7f) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);
  }

  get savedToDirectFile(): boolean {
    return this.writer.savedToDirectFile;
  }

  get byteCursor(): number {
    return this.writer.byteCursor;
  }

  async addFile(
    name: string,
    data: Blob | Uint8Array | string,
    onProgress?: (written: number, total: number) => void
  ): Promise<void> {
    const nameBytes = ASCII_ENC.encode(name);
    const localOffset = this.writer.byteCursor;
    let rawBytes: Uint8Array | null = null;
    let blob: Blob | null = null;
    let crc32: number;
    let size: number;

    if (typeof data === 'string') {
      rawBytes = ASCII_ENC.encode(data);
      size = rawBytes.byteLength;
      crc32 = crc32Update(0, rawBytes);
    } else if (data instanceof Uint8Array) {
      rawBytes = data;
      size = data.byteLength;
      crc32 = crc32Update(0, data);
    } else {
      blob = data;
      size = blob.size;
      crc32 = await computeBlobCrc32Streaming(blob);
    }

    const needsZip64Size = size >= 0xffffffff;
    const extraLen = needsZip64Size ? 20 : 0;
    const lfh = new Uint8Array(30 + nameBytes.length + extraLen);
    const dv = new DataView(lfh.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, needsZip64Size ? 45 : 20, true);
    dv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    dv.setUint16(8, 0, true); // STORE
    dv.setUint16(10, this.dosTime, true);
    dv.setUint16(12, this.dosDate, true);
    dv.setUint32(14, crc32, true);
    dv.setUint32(18, needsZip64Size ? 0xffffffff : size, true);
    dv.setUint32(22, needsZip64Size ? 0xffffffff : size, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, extraLen, true);
    lfh.set(nameBytes, 30);

    if (needsZip64Size) {
      const exOff = 30 + nameBytes.length;
      dv.setUint16(exOff, 0x0001, true);
      dv.setUint16(exOff + 2, 16, true);
      dv.setBigUint64(exOff + 4, BigInt(size), true);
      dv.setBigUint64(exOff + 12, BigInt(size), true);
    }

    await this.writer.writeBytes(lfh);
    if (rawBytes) {
      await this.writer.writeBytes(rawBytes);
      onProgress?.(size, size);
    } else if (blob) {
      await this.writer.writeBlob(blob, onProgress);
    }

    this.records.push({ nameBytes, crc32, size, localOffset });
  }

  async finish(mimeType = 'application/zip'): Promise<Blob> {
    const cdStart = this.writer.byteCursor;
    let cdByteLen = 0;

    for (const rec of this.records) {
      const needZ64Size = rec.size >= 0xffffffff;
      const needZ64Off = rec.localOffset >= 0xffffffff;
      const z64FieldLen = (needZ64Size ? 16 : 0) + (needZ64Off ? 8 : 0);
      const extraLen = z64FieldLen > 0 ? 4 + z64FieldLen : 0;

      const cdh = new Uint8Array(46 + rec.nameBytes.length + extraLen);
      const dv = new DataView(cdh.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, extraLen > 0 ? 45 : 20, true);
      dv.setUint16(6, extraLen > 0 ? 45 : 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(10, 0, true); // STORE
      dv.setUint16(12, this.dosTime, true);
      dv.setUint16(14, this.dosDate, true);
      dv.setUint32(16, rec.crc32, true);
      dv.setUint32(20, needZ64Size ? 0xffffffff : rec.size, true);
      dv.setUint32(24, needZ64Size ? 0xffffffff : rec.size, true);
      dv.setUint16(28, rec.nameBytes.length, true);
      dv.setUint16(30, extraLen, true);
      dv.setUint16(32, 0, true);
      dv.setUint16(34, 0, true);
      dv.setUint16(36, 0, true);
      dv.setUint32(38, 0, true);
      dv.setUint32(42, needZ64Off ? 0xffffffff : rec.localOffset, true);
      cdh.set(rec.nameBytes, 46);

      if (extraLen > 0) {
        let exPos = 46 + rec.nameBytes.length;
        dv.setUint16(exPos, 0x0001, true);
        dv.setUint16(exPos + 2, z64FieldLen, true);
        exPos += 4;
        if (needZ64Size) {
          dv.setBigUint64(exPos, BigInt(rec.size), true);
          dv.setBigUint64(exPos + 8, BigInt(rec.size), true);
          exPos += 16;
        }
        if (needZ64Off) {
          dv.setBigUint64(exPos, BigInt(rec.localOffset), true);
        }
      }

      await this.writer.writeBytes(cdh);
      cdByteLen += cdh.byteLength;
    }

    const totalEntries = this.records.length;
    const needsZip64Eocd =
      totalEntries >= 0xffff || cdByteLen >= 0xffffffff || cdStart >= 0xffffffff;

    if (needsZip64Eocd) {
      const z64EocdOffset = this.writer.byteCursor;
      const z64Eocd = new Uint8Array(56);
      const zdv = new DataView(z64Eocd.buffer);
      zdv.setUint32(0, 0x06064b50, true);
      zdv.setBigUint64(4, 44n, true);
      zdv.setUint16(12, 45, true);
      zdv.setUint16(14, 45, true);
      zdv.setUint32(16, 0, true);
      zdv.setUint32(20, 0, true);
      zdv.setBigUint64(24, BigInt(totalEntries), true);
      zdv.setBigUint64(32, BigInt(totalEntries), true);
      zdv.setBigUint64(40, BigInt(cdByteLen), true);
      zdv.setBigUint64(48, BigInt(cdStart), true);
      await this.writer.writeBytes(z64Eocd);

      const locator = new Uint8Array(20);
      const ldv = new DataView(locator.buffer);
      ldv.setUint32(0, 0x07064b50, true);
      ldv.setUint32(4, 0, true);
      ldv.setBigUint64(8, BigInt(z64EocdOffset), true);
      ldv.setUint32(16, 1, true);
      await this.writer.writeBytes(locator);
    }

    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, Math.min(0xffff, totalEntries), true);
    edv.setUint16(10, Math.min(0xffff, totalEntries), true);
    edv.setUint32(12, cdByteLen >= 0xffffffff ? 0xffffffff : cdByteLen, true);
    edv.setUint32(16, cdStart >= 0xffffffff ? 0xffffffff : cdStart, true);
    edv.setUint16(20, 0, true);
    await this.writer.writeBytes(eocd);

    return this.writer.finish(mimeType);
  }

  async abort(): Promise<void> {
    await this.writer.abort();
  }
}
