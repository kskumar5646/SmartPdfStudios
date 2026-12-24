# Compress by Part v2 — LOCKED Architecture & Blueprint Specification

> **STATUS: LOCKED & VERIFIED PRODUCTION BASELINE**
> **DO NOT MODIFY** the Compress by Part v2 engine, workers, target ratios, dual encoder, or fallback thresholds unless the user explicitly asks to modify **Compress by Part**.
> Every `npm run build` automatically runs `scripts/verifyCompressByPartGuard.mjs` to enforce these invariants.

---

## 1. Strict Scope Isolation

Compress by Part v2 lives in **3 isolated files** and is invoked only when `options.compressByParts` is enabled in `compressEngine.ts`:

1. `src/utilities/processors/heavyEngines/compressByPartEngine.ts` — Main coordinator (Path 1, Path 2, Path 3).
2. `src/workers/heavy/compressByPartImageWorker.ts` — Parallel image transcoder & calibrator (Path 2).
3. `src/workers/heavy/compressByPartPageWorker.ts` — Parallel PDF.js direct-stream page worker (Path 3).

**Rules:**
- NEVER couple Normal PDF Compressor (`compressEngine.ts` standard paths, `diskSlicePdfCompress.ts`, `compressPdfWorker.ts`) to changes in Compress by Part, and vice versa.
- NEVER delete or bypass `registerCancelableTask` or Direct-to-Disk (`directFileHandle`) / Chunked OPFS streaming (`OpfsDiskStreamWriter`).

---

## 2. Locked Compression Mode Targets

Defined in `resolveCompressionIntent()` (`compressByPartEngine.ts`):

| Mode | Goal Ratio | Hard Ceiling | Encoder Strategy |
| :--- | :--- | :--- | :--- |
| **Balanced** (`smart-hybrid`, default) | **42%** of original | **49%** (strictly `< 50%`) | Hardware GPU/Skia `OffscreenCanvas` (maximum speed + crisp readability) |
| **Smallest** (`raster-compress` / `q <= 0.6`) | **15%** of original | **20%** (strictly `10%–20%`) | **MozJPEG WASM** (`ultraFast: true`, MS-SSIM quant table 2 + auto 1-channel `/DeviceGray`) |
| **Extreme** (`raster-compress`, `q <= 0.35`) | **11%** of original | **15%** | **MozJPEG WASM** (`ultraFast: true` + auto 1-channel `/DeviceGray`) |
| **Max Quality** (`smart-hybrid`, `q >= 0.85`) | Uncapped clarity | Uncapped | Hardware `OffscreenCanvas`, `scaleFactor = 1` |
| **Target Size** (`target-size`) | **93%** of target | **100%** of target | Hardware `OffscreenCanvas` (or MozJPEG WASM when target `<= 28%` of original) |
| **Lossless** (`lossless`, no visual filters) | Lossless repack | Original | Path 1 zero-copy disk-sliced repack |

---

## 3. Three-Path Architecture

### Path 1 · Lossless Binary Repack
- Uses `buildDiskSlicedPdfPart` for pure lossless repack with optional page range and Direct-to-Disk write.

### Path 2 · Turbo Stream Binary Engine (Primary Fast Path)
1. **Adaptive Zero-IPC-Storm Discovery:**
   - Dense PDFs (`avgTargetGap < 512 KB`, e.g. 10,418-page 1 GB merged docs): single linear 12–24 MB double-buffered `SequentialDiskReader`.
   - Sparse giant-image PDFs (`avgTargetGap >= 512 KB`, e.g. 5 GB 200-page scans): 16×/32× parallel `Promise.all` header probes.
   - Low `minCandidateBytes` floor (`4 KB – 16 KB`) so tiled/striped scanned PDFs catch all image tiles.
2. **Broad Image Stream Support (99% Real-World PDFs Stay on Path 2):**
   - Filters: `/DCTDecode`, `/FlateDecode`, `[/FlateDecode /DCTDecode]`, `[/ASCII85Decode /DCTDecode]`, `[/ASCIIHexDecode /DCTDecode]`, and raw uncompressed streams.
   - ColorSpaces: `/DeviceRGB`, `/CalRGB`, `/DeviceGray`, `/CalGray`, `/DeviceCMYK`, `/ICCBased` (cached), `/Indexed` (8/4/2-bit inline or indirect Flate/string palettes via `resolveIndexedPaletteBytes`), plus self-describing JPEG fallback when ColorSpace is `/Separation`/`/DeviceN`/omitted.
3. **In-Place Non-Image Bloat Removal (Zero PDF.js Overhead):**
   - **Stream Deduplication:** Dual-lane FNV-1a fingerprinting (`computeStreamFingerprint`) across identical streams (`>= 4 KB`, excluding system/page/catalog/annot/metadata objects) with PDF-spec-safe indirect reference rewriting (`rewriteIndirectRefsInPdfBytes`) skipping `%` comments, nested `(...)` literal strings, and `<...>` hex strings. Duplicate images are transcoded once and stored once.
   - **Uncompressed Stream Deflate:** Native C++ `CompressionStream('deflate')` (`deflateNativeBytes` + `buildDeflatedStreamDictBytes`) compresses uncompressed non-image streams (`>= 2 KB`) whenever savings `>= 15%`.
4. **Raw Byte-Block Direct Copy:**
   - When `redirectMap.size === 0`, contiguous runs of untouched non-image Type-1 objects up to 4 MB (Mobile) / 8 MB (Desktop) are copied in a single raw memory block guarded by `containsPdfEofMarker`.
5. **Stratified + Heavy-Tail Calibration & Live Closed-Loop Control:**
   - Calibrates up to 16 candidates (12 offset-stratified + 4 top-size quartile) across multi-step `(quality, maxDimPx, scaleFactor)` ladders.
   - Live controller checks every 12 images and dynamically tunes `liveQuality`, `liveMaxDimPx`, and `liveScaleFactor`.
6. **Smart Fallback Thresholds (Never Abandon Fast Turbo Stream for Minor Margins):**
   - Pre-calibration ceilings on `effectiveNonImageBytes` (post-dedup + post-deflate): Balanced `54%`, Smallest `27%`, Extreme `22%`, Target Size `94%`.
   - Post-calibration fallback ceilings on `projectedTotalBytes`: Balanced `56%`, Smallest `26%`, Extreme `20%`, Target Size `110%`.

### Path 3 · Parallel Direct-Stream Page Engine (Fallback for Vector-Heavy / Encrypted / Extreme Non-Image PDFs)
1. **Worker-Safe PDF.js Bootstrap (`compressByPartPageWorker.ts`):**
   - Sets `globalThis.window = globalThis` BEFORE importing `pdfjs-dist/build/pdf.worker.min.js` to populate `globalThis.pdfjsWorker` in-thread without hijacking `self.onmessage` or referencing `document`.
   - Supplies `WorkerOffscreenCanvasFactory`, `WorkerNoopFilterFactory`, and `disableFontFace: true`.
2. **Micro-Part Streaming & Adaptive Core Scaling:**
   - Micro-part threshold: `700 MB` (Mobile/Tablet) / `1.1 GB` (Desktop).
   - Micro-part chunk size: `160` pages (Mobile/Tablet) / `220` pages (Desktop), async-prefetched via serialized `requestMicroBlob`.
   - Adaptive parallel workers: `2×` on `<= 4 GB` RAM phones, `3×–4×` on 6–8+ core tablets/high-RAM phones, `4×–8×` on 8–12+ core desktops/laptops.
   - Pixel budget cap: `1.45 MP` (Mobile) / `2.1 MP` (Desktop) on `>= 4,000`-page documents.
3. **Accurate Calibration & Live Closed-Loop Control:**
   - 6 evenly distributed sample pages across 8–9 `(dpi, quality, maxWidthPx)` profiles.
   - `computeClampedScale` allows low scale floor (`>= 0.08`) so oversized scanner MediaBoxes shrink cleanly.
   - Live closed-loop controller every 16 committed pages adapts `liveQuality`, `liveDpi`, and `liveMaxW`.
4. **Zero Merge Pass:**
   - Ordered sliding commit window writes JPEG pages directly into ONE single output PDF via `OpfsDiskStreamWriter`.

---

## 4. Cancellation & UI Telemetry Invariants

- **Zero Unhandled Rejections on Cancel:**
  - `inFlightMap` prefetched promises (`promise.catch(() => {})`) and `prefetchedMicroBlobs` promises (`p.catch(() => {})`) always attach silent handlers before storage.
  - `flushCommittedPages` checks `if (isCancelled() || !writer) return;` and `catch` awaits/absorbs `writeChain.catch(() => {})`.
  - Calibration `catch` in Path 3 rethrows `__PROCESSING_CANCELLED__`.
- **Live Engine Mode Indicator:**
  - Path 2 emits `Turbo Stream · Parts ... · Compressing Page X / Y · Z MB/s`.
  - Path 3 emits `Page Render · Parts ... · Compressing Page X / Y · Z MB/s`.
  - Both remain compatible with `ProcessingProgressCard.tsx` regex parsers.

---

## 5. Locked Crisp Grayscale / Black & White Pipeline (Active ONLY when `grayscale === true`)

- **Strict Isolation:** Activates ONLY when `grayscale` is checked; color Balanced / Smallest / Extreme / Max Quality paths and Normal PDF Compressor are 100% untouched.
- **Path 2 (`compressByPartImageWorker.ts`) & Path 3 (`compressByPartPageWorker.ts`):**
  1. Draws raw full-color RGB onto a dedicated CPU-backed `willReadFrequently: true` OffscreenCanvas (avoiding muddy CSS `grayscale(100%)` double-filtering).
  2. Runs `cleanDocumentPaperRgba(..., { grayscale: true, enhanceTextContrast, cleanPaperBackground: true })` to lift off-white scan haze to pure crisp white (`255`), deepen faded colored headings/text to dark ink, and keep natural grayscale shading in photos.
  3. Runs `applySubtleDownscaleSharpenRgba(...)` for halo-free crisp Hindi/English strokes after resizing.
  4. Encodes via `encodeRgbaWithMozJpegWasm(..., { grayscale: true, ultraFast: true })` emitting true 1-channel **`/ColorSpace /DeviceGray`** JPEGs (`35%–50%` smaller natively -> calibration automatically selects higher resolution and sharper quality while still hitting Balanced `<50%`, Smallest `10%–20%`, and Extreme `10%–15%` across 2–5 GB PDFs!).
