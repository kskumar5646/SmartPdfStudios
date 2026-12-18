# Ultra-Scale & Heavy Tools — LOCKED Architecture & Isolation Specification

> **STATUS: LOCKED & VERIFIED PRODUCTION BASELINE**
> **DO NOT MODIFY** any Ultra-Scale or Heavy engine below unless the user explicitly asks to modify **that specific tool**.
> Every `npm run build` automatically runs `scripts/verifyHeavyToolsGuard.mjs` (alongside `verifyMergePdfGuard.mjs` and `verifyCompressByPartGuard.mjs`) to enforce these invariants.

---

## 1. Locked Tool Isolation Boundaries

Each heavy tool lives in its own isolated module(s) and MUST NEVER be coupled to or broken by changes to Compress PDF (or any other tool):

1. **Split PDF**
   - `src/utilities/processors/heavyEngines/splitEngine.ts` (`splitPdfFileEngine`, `splitPdfAdvancedEngine`)
   - `src/utilities/processors/heavyEngines/ultraScaleSplitEngine.ts` (`runUltraScaleSplitEngine`, `countPdfPagesUltraFast`, `resolveUltraSplitDeviceProfile`, `acquireSplitRuntimeGuard`, `checkBrowserStorageForOpfsSplit`, `rewritePdfBytesWithTypedMap`)
   - `src/utilities/processors/heavyEngines/diskSlicePdfSplitter.ts` (`PdfDiskDocument`, `buildDiskSlicedPdfPart`, `splitPdfDiskSlicedEngine`)
   - `src/workers/heavy/splitPdfWorker.ts`

2. **Images to PDF (Ultra-Scale)**
   - `src/utilities/processors/heavyEngines/ultraScaleImagesToPdfEngine.ts` (`runUltraScaleImagesToPdfEngine`, `compareFileNamesNatural`)

3. **PDF to Word & Office Suite**
   - `src/utilities/processors/heavyEngines/ultraScalePdfToWordEngine.ts` (`runUltraScalePdfToWordEngine`)
   - `src/utilities/processors/heavyEngines/diskSliceOfficeEngines.ts` (`DiskZipReader`, `wordToPdfDiskSlicedEngine`, `pdfToWordDiskSlicedEngine`)
   - `src/utilities/processors/heavyEngines/diskSliceOfficeSuiteEngines.ts` (`pdfToExcelDiskSlicedEngine`, `pdfToPowerPointDiskSlicedEngine`, `powerpointToPdfDiskSlicedEngine`)
   - `src/utilities/processors/heavyEngines/diskSliceSpreadsheetEngine.ts` (`streamDelimitedFileToPdfOpfs`, `streamDelimitedUnicodeCsvToPdfOpfs`, `streamWorkbookSheetsToPdfOpfs`)

4. **Sign, Watermark & Overlay**
   - `src/utilities/processors/heavyEngines/signEngine.ts` (`signPdfFileEngine`)
   - `src/utilities/processors/heavyEngines/watermarkEngine.ts` (`watermarkPdfFileEngine`)
   - `src/utilities/processors/heavyEngines/ultraScaleOverlayEngine.ts` (`runUltraScaleSignPdfEngine`, `runUltraScaleWatermarkPdfEngine`)
   - `src/utilities/processors/heavyEngines/diskSlicePdfOverlay.ts` (`signPdfDiskSlicedEngine`, `watermarkPdfDiskSlicedEngine`, `stripMetadataIncrementalDiskSliced`)
   - `src/workers/heavy/signPdfWorker.ts`, `src/workers/heavy/watermarkPdfWorker.ts`

5. **Security (Protect / Unlock)**
   - `src/utilities/processors/heavyEngines/securityEngine.ts` (`protectPdfFileEngine`, `unlockPdfFileEngine`)
   - `src/utilities/processors/heavyEngines/ultraScaleSecurityEngine.ts` (`runUltraScaleProtectPdfEngine`, `runUltraScaleUnlockPdfEngine`)
   - `src/utilities/processors/heavyEngines/diskSlicePdfProtect.ts` (`protectPdfDiskSlicedEngine`)
   - `src/utilities/processors/heavyEngines/diskSlicePdfUnlock.ts` (`unlockPdfDiskSlicedEngine`)
   - `src/workers/heavy/securityPdfWorker.ts`

6. **Organize, OCR & Page/Privacy Heavy Tools**
   - `src/utilities/processors/heavyEngines/organizePdfFastEngine.ts` (`runFastOrganizePdfEngine`, `runUltraScaleLazyOrganize`)
   - `src/utilities/processors/heavyEngines/ocrPdfStreamEngine.ts` (`runStreamingLineByLineOcrPdf`)
   - `src/utilities/processors/heavyEngines/diskSlicePdfPageTools.ts` (`rotatePdfPerPageDiskSlicedEngine`, `addPageNumbersDiskSlicedEngine`, `cropPdfDiskSlicedEngine`, `resizePdfDiskSlicedEngine`, `organizePdfDiskSlicedEngine`)
   - `src/utilities/processors/heavyEngines/diskSliceMediumPdfTools.ts` (`formFillerDiskSlicedEngine`, `flattenFormsDiskSlicedEngine`, `redactPdfDiskSlicedEngine`, `sanitizePdfPrivacyDiskSlicedEngine`, `stripPdfClutterDiskSlicedEngine`)

7. **Shared Streaming Disk / Worker Infrastructure & Standard Compress Baseline**
   - `src/utilities/processors/heavyEngines/opfsDiskStreamWriter.ts` (`OpfsDiskStreamWriter`, `SequentialDiskReader`, `OpfsStreamingZipBuilder`, `createYieldController`)
   - `src/workers/heavy/opfsSyncWriterWorker.ts`
   - `src/utilities/processors/heavyEngines/workerRegistry.ts` (`registerCancelableTask`, `runIsolatedHeavyWorker`, `terminateAllIsolatedHeavyWorkers`)
   - `src/utilities/processors/heavyEngines/compressEngine.ts` (`compressPdfFileEngine`, `compressPdfAdvancedEngine`)
   - `src/utilities/processors/heavyEngines/diskSlicePdfCompress.ts` (`compressPdfDiskSlicedEngine`)
   - `src/workers/heavy/compressPdfWorker.ts`, `src/workers/heavy/fastDiskImageWorker.ts`
