# Merge PDF — LOCKED Architecture & Blueprint Specification

> **STATUS: LOCKED & VERIFIED PRODUCTION BASELINE**
> **DO NOT MODIFY** the Merge PDF coordinator, Ultra-Scale Merger, Disk-Sliced Merger, or isolated Merge Web Worker unless the user explicitly asks to modify **Merge PDF**.
> Every `npm run build` automatically runs `scripts/verifyMergePdfGuard.mjs` to enforce these invariants.

---

## 1. Strict Scope Isolation

Merge PDF lives in **4 dedicated modules** plus explicit entry hooks in `pdfEngine.ts` and `ToolWorkspace.tsx`:

1. `src/utilities/processors/heavyEngines/mergeEngine.ts` — Multi-tier Merge coordinator (`mergePdfFilesEngine`, `mergePdfAdvancedEngine`).
2. `src/utilities/processors/heavyEngines/ultraScaleMergeEngine.ts` — Tier 0 Ultra-Scale Streaming Binary Merger (`10 GB+`, `1,000,000+` pages).
3. `src/utilities/processors/heavyEngines/diskSlicePdfMerger.ts` — Tier 0B Constant-RAM Disk-Sliced Fallback Merger (`mergePdfsDiskSlicedEngine`).
4. `src/workers/heavy/mergePdfWorker.ts` — Tier 1A/1C/2 Isolated Auto-Terminating Merge Web Worker (`streaming-merge` & `merge-advanced`).

**Rules:**
- NEVER couple Merge PDF engines or workers to Compress PDF (`compressByPartEngine.ts`, `ultraScaleCompressEngine.ts`), Split PDF, or unrelated tools.
- NEVER remove Direct-to-Disk (`directFileHandle`) support, OPFS SyncAccessHandle streaming (`OpfsDiskStreamWriter`), or instant cancellation (`registerCancelableTask`).

---

## 2. Multi-Tier Routing Architecture (`mergeEngine.ts`)

| Tier | Trigger Condition | Engine Strategy |
| :--- | :--- | :--- |
| **Tier 0** | Original page sizing, non-interleave, no dividers/page-numbers/TOC, and (`>= 5 MB` OR `>= 4` files OR `directFileHandle` OR `password` OR custom `safetyMode`) | `runUltraScaleMergeEngine` (Zero-RAM disk streaming, 64-bit XRef, Balanced B-Tree `/Pages`, 4 GB Mobile Guard) |
| **Tier 0B** | Original sizing fallback (`>= 35 MB` or `>= 15` files, no `directFileHandle`) | `mergePdfsDiskSlicedEngine` (~16–32 MB constant RAM) |
| **Tier 1A** | Fallback for `> 50 MB` when `canUseDiskSlicedMerge` & worker available | `mergePdfWorker` (`streaming-merge`, 4 MB Blob chunks) |
| **Tier 1B** | Clean merges `<= 50 MB` without custom layout | `runQpdfMergeWasm` (C++ QPDF in Worker + `countPdfPagesZeroCopy`) |
| **Tier 1C** | Clean merges `<= 50 MB` with custom metadata / QPDF fallback | `mergePdfWorker` (`streaming-merge`) |
| **Tier 2** | Dividers, TOC, page numbers, A4/Letter/`match-first` normalization (WinAnsi-safe) | `mergePdfWorker` (`merge-advanced`) via `runIsolatedHeavyWorker` |
| **Tier 3** | `interleave` mode OR non-WinAnsi Unicode titles/filenames (e.g., Hindi) | Main-thread `pdf-lib` with `renderMergeBannerCanvas` |

**Fail-Safe Guards:**
- Direct-to-Disk (`directFileHandle`) or `> 300 MB` failures in Tier 0 NEVER fall back silently into in-memory RAM workers.
- Encrypted or zero-page errors fail cleanly with actionable user messages.

---

## 3. Ultra-Scale Streaming & Memory Invariants (`ultraScaleMergeEngine.ts`)

1. **Whole-File Single-Pass Turbo Mode (`canUseSinglePassWholeFile`):**
   - Skips Pass-1 BFS completely when merging all pages cleanly (`maxObj <= 4_000_000`), excludes structural `/Catalog`, `/Pages`, `/Info`, `/Encrypt`, `/ObjStm`, `/XRef` objects, and emits in ascending disk offset order.
2. **Partial-Range Bitset BFS:**
   - Uses flat `Uint8Array` bitsets (`selectedPageBits`, `excludedBits`, `reachableBits`) + typed `Uint32Array` BFS queue (`collectIndirectRefsFromBytes`).
3. **Zero-Promise Sync-Hot Inner Loop:**
   - Uses `readObjectFastSyncIfHot`, `readRangeSyncIfHot`, `rewritePdfBytesWithTypedMap`, `tryWriteAsciiSync`, `tryWriteBytesSync`, and `4–16 MB` coalesced staging (`mergeStageBytes`) via `OpfsDiskStreamWriter` (`useSyncWorker: true` for OPFS, ping-pong async for `directFileHandle`).
4. **Streaming Balanced B-Tree `/Pages` & Automatic 64-Bit XRef:**
   - Pre-allocates leaf-parent `/Pages` branches (`LeafPagesBranch`, `profile.maxBTreeKids`) for instantaneous loading of 1,000,000+ pages.
   - `writeMergedXRefAuto64` automatically emits PDF 1.5+ 64-bit `/Type /XRef` (`/W [1 6 2]`) whenever `xrefStart >= 9_999_999_999` or `nextObjId >= 1_500_000`.
5. **4 GB Mobile Cool & Safe Guard & Runtime Resilience:**
   - Enforces `acquireSplitRuntimeGuard`, `checkBrowserStorageForOpfsSplit`, `maybeThermalPause`, `registerCancelableTask`, `disposePrefetchedDoc`, per-file password unlock (`ensureUnlockedPdfFileForProcessing`), UTF-16BE metadata (`toPdfHexUtf16`), and per-file `<= 180 MB` `pdf-lib` normalization fallback.

---

## 4. Worker Isolation, Visual Accuracy & UI Guards

- **Isolated Auto-Terminating Worker (`mergePdfWorker.ts`):**
  - Executed via `runIsolatedHeavyWorker(createMergeWorker, ...)` so worker heap is reclaimed 100% after every job.
  - `merge-advanced` and `mergeEngine.ts` Tier 3 preserve visual page orientation and `/CropBox` / `/MediaBox` via `getVisualPageMetrics` when normalizing sizes (`a4`, `letter`, `match-first`) or drawing page numbers.
  - Object streams disabled above `100 MB` in `merge-advanced` (`totalInputBytes <= 100 * 1024 * 1024`) to prevent mobile OOM on save.
- **UI Zero-Preview Guard (`ToolWorkspace.tsx`):**
  - Never loads merged PDFs `> 35 MB` or `savedDirectlyToDisk` results into PDF.js for thumbnail preview (`!mergedResult.savedDirectlyToDisk && blob.size <= 35 * 1024 * 1024`).
