/**
 * Dedicated Heavy Split PDF Engine (Streaming Zero-Heap Blob Splitter + Multi-Mode ZIP)
 * Lazy-loaded in its own Vite chunk and backed by:
 *   Tier 1: QPDF WASM (<= 38 MB mobile / <= 85 MB desktop single-range)
 *   Tier 2: Isolated Auto-Terminating Split Web Worker (Non-Mutating BFS Streaming + Zero-Copy STORE ZIP)
 *   Tier 3: 64 KB PDF.js Range-Transport Streaming Fallback (for gigantic 150-600+ MB files on mobile/desktop!)
 */

import {
  getPdfLib,
  getPdfJs,
  parsePageRangeList,
  uint8ArrayToBlob,
  yieldToMain,
  releaseCanvas,
  cleanupPdfJsPage,
  clampCanvasScale,
  openPdfJsDocumentFromFile,
} from '../shared';
import {
  canUseQpdfWasmForBytes,
  isProcessingCancelledError,
  runQpdfSplitRangeWasm,
} from '../../qpdfWasmEngine';
import { countPdfPagesZeroCopy, parseOrderedPagesInput } from './pdfHeavyShared';
import {
  getSafePdfLibLoadCapBytes,
  isLowMemoryMobileDevice,
  StreamingPdf14ImageBuilder,
  StreamingStoreZipBuilder,
} from './heavyStreamUtils';
import { isIsolatedWorkerAvailable, runIsolatedHeavyWorker } from './workerRegistry';
import type { SplitWorkerJob } from '../../../workers/heavy/splitPdfWorker';
import {
  DiskSliceEncryptedPdfError,
  splitPdfDiskSlicedEngine,
} from './diskSlicePdfSplitter';

function createSplitWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/splitPdfWorker.ts', import.meta.url), {
    type: 'module',
  });
}

export async function splitPdfFileEngine(
  file: File,
  pageNumbers: number[]
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const fileBytes = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
  const splitDoc = await PDFDocument.create();

  const totalPages = sourcePdf.getPageCount();
  const validIndices = pageNumbers
    .map((p) => p - 1)
    .filter((idx) => idx >= 0 && idx < totalPages);

  if (validIndices.length === 0) {
    throw new Error('No valid pages specified for extraction.');
  }

  for (let i = 0; i < validIndices.length; i += 25) {
    const copiedPages = await splitDoc.copyPages(sourcePdf, validIndices.slice(i, i + 25));
    copiedPages.forEach((page) => splitDoc.addPage(page));
    await yieldToMain();
  }

  return await splitDoc.save();
}

/**
 * Heavy-File Fallback: 64 KB PDF.js Range-Transport Streaming Split.
 * Note: pdfjs-dist internally allocates `new Uint8Array(file.size)`, so only invoke on files within safe ArrayBuffer caps.
 */
async function splitPdfRangeTransportStreaming(
  file: File,
  options: {
    mode: 'range' | 'every-page' | 'fixed-chunks' | 'multi-ranges' | 'odd-even';
    rangeInput?: string;
    chunkSize?: number;
    reverseOrder?: boolean;
    prefix?: string;
    compressOutput?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{
  blob: Blob;
  isZip: boolean;
  outputCount: number;
  totalPagesExtracted: number;
  ext: 'pdf' | 'zip';
}> {
  const pdfjsLib = await getPdfJs();
  const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
  const pdf = opened.pdf;
  const mobile = isLowMemoryMobileDevice();
  const desiredScale = mobile ? 1.55 : 1.85;
  const maxDim = mobile ? 2000 : 2600;
  const maxPixels = mobile ? 3_800_000 : 6_500_000;
  const jpegQuality = mobile ? 0.86 : 0.9;

  try {
    const totalPages = pdf.numPages;
    const cleanPrefix = (options.prefix || 'split').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'split';

    const buildPdfBlobForPages = async (pageNums: number[]): Promise<Blob> => {
      const builder = new StreamingPdf14ImageBuilder();
      for (let i = 0; i < pageNums.length; i++) {
        const pNum = pageNums[i];
        const page = await pdf.getPage(pNum);
        let canvas: HTMLCanvasElement | null = null;
        try {
          const baseVp = page.getViewport({ scale: 1 });
          const safeScale = clampCanvasScale(baseVp.width, baseVp.height, desiredScale, maxDim, maxPixels);
          const vp = page.getViewport({ scale: safeScale });
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          const jpgBlob = await new Promise<Blob>((resolve, reject) => {
            canvas!.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('Split page encode failed'))),
              'image/jpeg',
              jpegQuality
            );
          });
          const cw = canvas.width;
          const ch = canvas.height;
          releaseCanvas(canvas);
          canvas = null;

          const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          builder.addJpegPage(jpgBytes, cw, ch, baseVp.width, baseVp.height);
        } finally {
          releaseCanvas(canvas);
          cleanupPdfJsPage(page);
        }
        await yieldToMain();
      }
      return builder.finish();
    };

    if (options.mode === 'range') {
      let selectedPages = parseOrderedPagesInput(options.rangeInput, totalPages);
      if (selectedPages.length === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages} pages).`);
      }
      if (options.reverseOrder) selectedPages = [...selectedPages].reverse();
      options.onProgress?.(45, `Streaming ${selectedPages.length} pages...`);
      const blob = await buildPdfBlobForPages(selectedPages);
      return {
        blob,
        isZip: false,
        outputCount: 1,
        totalPagesExtracted: selectedPages.length,
        ext: 'pdf',
      };
    }

    const partsToBuild: Array<{ name: string; pages: number[] }> = [];
    if (options.mode === 'odd-even') {
      const scopePages = parsePageRangeList(options.rangeInput, totalPages);
      const ordered = options.reverseOrder ? [...scopePages].reverse() : scopePages;
      const oddPages = ordered.filter((p) => p % 2 === 1);
      const evenPages = ordered.filter((p) => p % 2 === 0);
      if (oddPages.length > 0) partsToBuild.push({ name: `${cleanPrefix}_odd_pages.pdf`, pages: oddPages });
      if (evenPages.length > 0) partsToBuild.push({ name: `${cleanPrefix}_even_pages.pdf`, pages: evenPages });
    } else if (options.mode === 'every-page') {
      let pages = parsePageRangeList(options.rangeInput, totalPages);
      if (options.reverseOrder) pages = [...pages].reverse();
      const padWidth = Math.max(2, String(totalPages).length);
      for (const pNum of pages) {
        partsToBuild.push({
          name: `${cleanPrefix}_page_${String(pNum).padStart(padWidth, '0')}.pdf`,
          pages: [pNum],
        });
      }
    } else if (options.mode === 'fixed-chunks') {
      const chunk = Math.max(1, Math.min(totalPages, Math.round(options.chunkSize || 2)));
      let pages = parsePageRangeList(options.rangeInput, totalPages);
      if (options.reverseOrder) pages = [...pages].reverse();
      let idx = 0;
      for (let start = 0; start < pages.length; start += chunk) {
        const slice = pages.slice(start, start + chunk);
        idx++;
        partsToBuild.push({
          name: `${cleanPrefix}_part_${String(idx).padStart(2, '0')}_p${slice[0]}-p${slice[slice.length - 1]}.pdf`,
          pages: slice,
        });
      }
    } else {
      const tokens = (options.rangeInput || `1-${totalPages}`)
        .split(/[;,]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const groups = tokens.length > 0 ? tokens : [`1-${totalPages}`];
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        let groupPages = parseOrderedPagesInput(groups[gIdx], totalPages);
        if (groupPages.length === 0) continue;
        if (options.reverseOrder) groupPages = [...groupPages].reverse();
        const safeLabel = groups[gIdx].replace(/[^a-zA-Z0-9_-]+/g, '_');
        partsToBuild.push({
          name: `${cleanPrefix}_section_${gIdx + 1}_(${safeLabel}).pdf`,
          pages: groupPages,
        });
      }
      if (partsToBuild.length === 0) {
        throw new Error(`No valid page ranges found in "${options.rangeInput || ''}".`);
      }
    }

    const zipBuilder = new StreamingStoreZipBuilder();
    let totalPagesExtracted = 0;
    for (let i = 0; i < partsToBuild.length; i++) {
      const part = partsToBuild[i];
      options.onProgress?.(
        Math.min(95, 25 + Math.round((i / Math.max(1, partsToBuild.length)) * 70)),
        `Splitting part ${i + 1}/${partsToBuild.length}...`
      );
      const partBlob = await buildPdfBlobForPages(part.pages);
      await zipBuilder.addFile(part.name, partBlob);
      totalPagesExtracted += part.pages.length;
      await yieldToMain();
    }

    return {
      blob: zipBuilder.finish('application/zip'),
      isZip: true,
      outputCount: partsToBuild.length,
      totalPagesExtracted,
      ext: 'zip',
    };
  } finally {
    await opened.cleanup();
  }
}

export async function splitPdfAdvancedEngine(
  file: File,
  options: {
    mode: 'range' | 'every-page' | 'fixed-chunks' | 'multi-ranges' | 'odd-even';
    rangeInput?: string;
    chunkSize?: number;
    reverseOrder?: boolean;
    prefix?: string;
    compressOutput?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{
  blob: Blob;
  isZip: boolean;
  outputCount: number;
  totalPagesExtracted: number;
  ext: 'pdf' | 'zip';
}> {
  const safeWorkerCap = getSafePdfLibLoadCapBytes();
  const pdfJsSafeCap = isLowMemoryMobileDevice() ? 320 * 1024 * 1024 : 950 * 1024 * 1024;
  let diskSliceError: unknown = null;

  // Tier 0 (Heavy & Ultra-Heavy PDFs > 35 MB up to 10 GB!):
  // True Zero-Copy Disk-Sliced Binary Splitter (~15-30 MB constant RAM, 100% lossless vector + original images!)
  if (file.size > 35 * 1024 * 1024) {
    try {
      return await splitPdfDiskSlicedEngine(file, options);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      diskSliceError = err;
      // If file is beyond what PDF.js/pdf-lib can allocate in ArrayBuffer (>320 MB mobile / >950 MB desktop), surface clear reason immediately
      if (file.size > pdfJsSafeCap) {
        if (err instanceof DiskSliceEncryptedPdfError) {
          throw new Error(
            'This giant encrypted PDF cannot be zero-copy split while password-encrypted. Please unlock/decrypt it first or use an unencrypted PDF.'
          );
        }
        const detail = err instanceof Error ? err.message : 'Unsupported PDF cross-reference structure';
        throw new Error(`Could not zero-copy split this ${Math.round(file.size / (1024 * 1024))} MB PDF: ${detail}`);
      }
    }
  }

  // Tier 1: Native QPDF WASM fast extraction (device-aware: <= 38 MB mobile / <= 85 MB desktop)
  if (
    options.mode === 'range' &&
    !options.reverseOrder &&
    canUseQpdfWasmForBytes(file.size)
  ) {
    try {
      options.onProgress?.(35, 'Extracting selected pages...');
      const cleanSpec = (options.rangeInput || '1-z').trim();
      const splitBytes = await runQpdfSplitRangeWasm(file, cleanSpec, options.compressOutput !== false);
      const extractedPages = await countPdfPagesZeroCopy(splitBytes, 1);
      return {
        blob: uint8ArrayToBlob(splitBytes),
        isZip: false,
        outputCount: 1,
        totalPagesExtracted: extractedPages,
        ext: 'pdf',
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 2: Isolated Split Web Worker (Non-Mutating Streaming BFS + Zero-Copy STORE ZIP64)
  if (isIsolatedWorkerAvailable() && file.size <= safeWorkerCap) {
    try {
      options.onProgress?.(45, 'Splitting PDF inside isolated background worker...');
      const { onProgress: _unused, ...workerOpts } = options;
      return await runIsolatedHeavyWorker<
        SplitWorkerJob,
        {
          blob: Blob;
          isZip: boolean;
          outputCount: number;
          totalPagesExtracted: number;
          ext: 'pdf' | 'zip';
        }
      >(createSplitWorker, (id) => ({
        id,
        kind: 'split-advanced',
        file,
        options: workerOpts,
      }));
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 3: Zero-Copy Disk-Sliced Binary Splitter fallback for <=35 MB files if worker failed
  if (file.size <= 35 * 1024 * 1024 && !diskSliceError) {
    try {
      return await splitPdfDiskSlicedEngine(file, options);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 4: PDF.js Range-Transport Streaming Fallback (for files <= pdfJsSafeCap)
  return splitPdfRangeTransportStreaming(file, options);
}
