/**
 * Dedicated Heavy Merge PDF Engine (500 MB - 1000+ MB Ready)
 * Lazy-loaded in its own Vite code-split bundle and backed by an isolated auto-terminating Merge Web Worker.
 */

import {
  getPdfLib,
  parsePageRangeList,
  uint8ArrayToBlob,
  formatBytes,
  hasNonWinAnsiUnicode,
  yieldToMain,
  releaseCanvas,
} from '../shared';
import type { PDFDocument } from '../shared';
import {
  canUseQpdfWasmForBytes,
  isProcessingCancelledError,
  runQpdfMergeWasm,
} from '../../qpdfWasmEngine';
import { countPdfPagesZeroCopy } from './pdfHeavyShared';
import { isIsolatedWorkerAvailable, runIsolatedHeavyWorker } from './workerRegistry';
import type { MergeWorkerJob } from '../../../workers/heavy/mergePdfWorker';
import { mergePdfsDiskSlicedEngine } from './diskSlicePdfMerger';
import { runUltraScaleMergeEngine } from './ultraScaleMergeEngine';
import type { UltraSplitSafetyMode } from './ultraScaleSplitEngine';

export interface MergePdfEntry {
  file: File;
  pageRange?: string;
}

export interface MergePdfAdvancedOptions {
  mergeMode?: 'sequential' | 'interleave' | 'reverse';
  pageSizeMode?: 'original' | 'a4' | 'letter' | 'match-first';
  insertBlankAfterOdd?: boolean;
  addDividerPages?: boolean;
  addPageNumbers?: boolean;
  addTocPage?: boolean;
  outputTitle?: string;
  outputAuthor?: string;
  compressOutput?: boolean;
  skipFirstPagePerFile?: boolean;
  password?: string;
  safetyMode?: UltraSplitSafetyMode;
  directFileHandle?: FileSystemFileHandle;
  onProgress?: (progress: number, message: string) => void;
}

function createMergeWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/mergePdfWorker.ts', import.meta.url), {
    type: 'module',
  });
}

function renderMergeBannerCanvas(
  lines: Array<{ text: string; font: string; color: string; y: number }>,
  width = 1190,
  height = 1684,
  accentTitle?: string
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#072a66';
    ctx.fillRect(0, 0, width, 160);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(0, 160, width, 10);
    if (accentTitle) {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 42px sans-serif';
      ctx.fillText(accentTitle, 80, 102);
    }
    lines.forEach((l) => {
      ctx.fillStyle = l.color;
      ctx.font = l.font;
      ctx.fillText(l.text, 80, l.y);
    });
  }
  return canvas;
}

export async function mergePdfFilesEngine(files: File[]): Promise<Uint8Array> {
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  if (files.length >= 2 && canUseQpdfWasmForBytes(totalBytes)) {
    try {
      return await runQpdfMergeWasm(files.map((file) => ({ file })));
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }
  const { PDFDocument } = await getPdfLib();
  const mergedPdf = await PDFDocument.create();

  for (const file of files) {
    const fileBytes = await file.arrayBuffer();
    const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
    const indices = sourcePdf.getPageIndices();
    for (let i = 0; i < indices.length; i += 25) {
      const batch = indices.slice(i, i + 25);
      const copiedPages = await mergedPdf.copyPages(sourcePdf, batch);
      copiedPages.forEach((page) => mergedPdf.addPage(page));
      await yieldToMain();
    }
  }

  return await mergedPdf.save();
}

export async function mergePdfAdvancedEngine(
  entries: MergePdfEntry[],
  options?: MergePdfAdvancedOptions
): Promise<{
  bytes: Uint8Array;
  blob?: Blob;
  totalPages: number;
  mergedFileCount: number;
  savedDirectlyToDisk?: boolean;
  totalOutputBytes?: number;
  deviceProfileLabel?: string;
}> {
  if (entries.length < 2) {
    throw new Error('Please select at least 2 PDF files to merge.');
  }

  const mergeMode = options?.mergeMode || 'sequential';
  const pageSizeMode = options?.pageSizeMode || 'original';
  const orderedEntries = mergeMode === 'reverse' ? [...entries].reverse() : [...entries];

  const totalMergeBytes = orderedEntries.reduce((s, e) => s + e.file.size, 0);
  const cleanTitle = (options?.outputTitle || '').trim();
  const hasCustomTitle = Boolean(
    cleanTitle &&
      cleanTitle !== 'Merged PDF Document' &&
      cleanTitle.toLowerCase() !== 'merged_documents'
  );
  const hasSpecialLayout =
    mergeMode === 'interleave' ||
    pageSizeMode !== 'original' ||
    Boolean(options?.insertBlankAfterOdd) ||
    Boolean(options?.addDividerPages) ||
    Boolean(options?.addPageNumbers) ||
    Boolean(options?.addTocPage) ||
    Boolean(options?.skipFirstPagePerFile) ||
    hasCustomTitle ||
    Boolean(options?.outputAuthor?.trim());

  let lastMergeError: unknown = null;

  // Can use our Zero-RAM Ultra-Scale Disk-Sliced Binary Merger (20 MB – 10 GB+ & 1,000,000+ pages!)?
  const canUseDiskSlicedMerge =
    mergeMode !== 'interleave' &&
    pageSizeMode === 'original' &&
    !options?.addDividerPages &&
    !options?.addPageNumbers &&
    !options?.addTocPage;

  const useUltraMergeFirst =
    canUseDiskSlicedMerge &&
    (totalMergeBytes >= 5 * 1024 * 1024 ||
      orderedEntries.length >= 4 ||
      Boolean(options?.directFileHandle) ||
      Boolean(options?.password) ||
      Boolean(options?.safetyMode && options.safetyMode !== 'auto'));

  // Tier 0: Ultra-Scale Streaming Binary Merger (10 GB+ & 1M+ Pages, Balanced B-Tree /Pages, 64-Bit XRef,
  // Direct-to-Disk Save, 4 GB Mobile Cool & Safe Guard)
  if (useUltraMergeFirst) {
    try {
      const ultraRes = await runUltraScaleMergeEngine(entries, {
        mergeMode: mergeMode === 'reverse' ? 'reverse' : 'sequential',
        insertBlankAfterOdd: options?.insertBlankAfterOdd,
        skipFirstPagePerFile: options?.skipFirstPagePerFile,
        outputTitle: hasCustomTitle ? cleanTitle : undefined,
        outputAuthor: options?.outputAuthor?.trim() || undefined,
        password: options?.password,
        safetyMode: options?.safetyMode,
        directFileHandle: options?.directFileHandle,
        onProgress: options?.onProgress,
      });
      return {
        bytes: new Uint8Array(0),
        blob: ultraRes.blob,
        totalPages: ultraRes.totalPages,
        mergedFileCount: ultraRes.mergedFileCount,
        savedDirectlyToDisk: ultraRes.savedDirectlyToDisk,
        totalOutputBytes: ultraRes.totalOutputBytes,
        deviceProfileLabel: ultraRes.deviceProfileLabel,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      if (
        err instanceof Error &&
        /Not enough free browser storage|password-encrypted|password-protected|Could not read pages|No valid PDF pages/i.test(
          err.message
        )
      ) {
        throw err;
      }
      lastMergeError = err;
      // If directFileHandle was requested or total exceeds safe non-ultra caps (>300 MB), don't mask into RAM worker
      if (options?.directFileHandle || totalMergeBytes > 300 * 1024 * 1024) {
        throw err;
      }
    }
  }

  // Tier 0B: Legacy Disk-Sliced Merger fallback (if Ultra-Scale encountered an edge structure on 35–300 MB)
  if (canUseDiskSlicedMerge && !options?.directFileHandle && (totalMergeBytes >= 35 * 1024 * 1024 || orderedEntries.length >= 15)) {
    try {
      const diskRes = await mergePdfsDiskSlicedEngine(entries, {
        mergeMode: mergeMode === 'reverse' ? 'reverse' : 'sequential',
        insertBlankAfterOdd: options?.insertBlankAfterOdd,
        skipFirstPagePerFile: options?.skipFirstPagePerFile,
        outputTitle: hasCustomTitle ? cleanTitle : undefined,
        outputAuthor: options?.outputAuthor?.trim() || undefined,
        onProgress: options?.onProgress,
      });
      return {
        bytes: new Uint8Array(0),
        blob: diskRes.blob,
        totalPages: diskRes.totalPages,
        mergedFileCount: diskRes.mergedFileCount,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      if (
        err instanceof Error &&
        /password-encrypted|Could not read pages|No valid PDF pages/i.test(err.message)
      ) {
        throw err;
      }
      lastMergeError = err;
    }
  }

  // Can use our dedicated One-File-At-A-Time Streaming Blob Worker Merger (fallback)?
  const canUseStreamingMerge = canUseDiskSlicedMerge && isIsolatedWorkerAvailable();

  // Tier 1A: Isolated Streaming Blob Worker Fallback (> 50 MB if Tier 0 disk-sliced could not handle a rare structure)
  if (canUseStreamingMerge && totalMergeBytes > 50 * 1024 * 1024) {
    try {
      const streamRes = await runIsolatedHeavyWorker<
        MergeWorkerJob,
        { blob: Blob; totalPages: number; mergedFileCount: number }
      >(
        createMergeWorker,
        (id) => ({
          id,
          kind: 'streaming-merge',
          entries,
          options: {
            mergeMode: mergeMode === 'reverse' ? 'reverse' : 'sequential',
            insertBlankAfterOdd: options?.insertBlankAfterOdd,
            skipFirstPagePerFile: options?.skipFirstPagePerFile,
            outputTitle: hasCustomTitle ? cleanTitle : undefined,
            outputAuthor: options?.outputAuthor?.trim() || undefined,
          },
        }),
        { onProgress: options?.onProgress }
      );
      return {
        bytes: new Uint8Array(0),
        blob: streamRes.blob,
        totalPages: streamRes.totalPages,
        mergedFileCount: streamRes.mergedFileCount,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      lastMergeError = err;
      if (totalMergeBytes > 160 * 1024 * 1024) {
        throw new Error(
          `Streaming merge could not complete for ${formatBytes(totalMergeBytes)} (${err instanceof Error ? err.message : 'unexpected PDF structure'}).`
        );
      }
    }
  }

  // Tier 1B: Native C++ QPDF WASM inside Web Worker (fastest for <= 50 MB clean merges)
  if (!hasSpecialLayout && canUseQpdfWasmForBytes(totalMergeBytes)) {
    try {
      const qpdfBytes = await runQpdfMergeWasm(
        orderedEntries,
        options?.onProgress,
        options?.compressOutput !== false
      );
      const mergedBlob = uint8ArrayToBlob(qpdfBytes);
      const totalPages = await countPdfPagesZeroCopy(qpdfBytes, orderedEntries.length);
      return {
        bytes: qpdfBytes,
        blob: mergedBlob,
        totalPages,
        mergedFileCount: orderedEntries.length,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      lastMergeError = err;
    }
  }

  // Tier 1C: Isolated Streaming Blob Merger for <= 50 MB when custom Title/Author set or QPDF unavailable
  if (canUseStreamingMerge && totalMergeBytes <= 50 * 1024 * 1024) {
    try {
      const streamRes = await runIsolatedHeavyWorker<
        MergeWorkerJob,
        { blob: Blob; totalPages: number; mergedFileCount: number }
      >(
        createMergeWorker,
        (id) => ({
          id,
          kind: 'streaming-merge',
          entries,
          options: {
            mergeMode: mergeMode === 'reverse' ? 'reverse' : 'sequential',
            insertBlankAfterOdd: options?.insertBlankAfterOdd,
            skipFirstPagePerFile: options?.skipFirstPagePerFile,
            outputTitle: hasCustomTitle ? cleanTitle : undefined,
            outputAuthor: options?.outputAuthor?.trim() || undefined,
          },
        }),
        { onProgress: options?.onProgress }
      );
      return {
        bytes: new Uint8Array(0),
        blob: streamRes.blob,
        totalPages: streamRes.totalPages,
        mergedFileCount: streamRes.mergedFileCount,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      lastMergeError = err;
    }
  }

  // Tier 2: Isolated Merge Worker (for special overlays: dividers, TOC, page numbers, A4 normalize)
  const hasUnicodeBannerRisk =
    hasNonWinAnsiUnicode(options?.outputTitle || '') ||
    hasNonWinAnsiUnicode(options?.outputAuthor || '') ||
    ((options?.addDividerPages || options?.addTocPage) &&
      orderedEntries.some((e) => hasNonWinAnsiUnicode(e.file.name)));

  if (mergeMode !== 'interleave' && !hasUnicodeBannerRisk && isIsolatedWorkerAvailable()) {
    try {
      const workerOptions = {
        mergeMode: options?.mergeMode,
        pageSizeMode: options?.pageSizeMode,
        insertBlankAfterOdd: options?.insertBlankAfterOdd,
        addDividerPages: options?.addDividerPages,
        addPageNumbers: options?.addPageNumbers,
        addTocPage: options?.addTocPage,
        outputTitle: hasCustomTitle ? cleanTitle : undefined,
        outputAuthor: options?.outputAuthor,
        compressOutput: options?.compressOutput,
        skipFirstPagePerFile: options?.skipFirstPagePerFile,
      };
      const workerRes = await runIsolatedHeavyWorker<
        MergeWorkerJob,
        { buffer?: ArrayBuffer; blob?: Blob; totalPages: number; mergedFileCount: number }
      >(
        createMergeWorker,
        (id) => ({
          id,
          kind: 'merge-advanced',
          entries,
          options: workerOptions,
        }),
        { onProgress: options?.onProgress }
      );
      return {
        bytes: workerRes.buffer ? new Uint8Array(workerRes.buffer) : new Uint8Array(0),
        blob: workerRes.blob,
        totalPages: workerRes.totalPages,
        mergedFileCount: workerRes.mergedFileCount,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      lastMergeError = err;
      if (totalMergeBytes > 160 * 1024 * 1024) {
        throw new Error(
          `Your device ran low on free browser RAM while merging ${formatBytes(totalMergeBytes)}. Close unused browser tabs and try again with default settings (no divider/page-number overlays).`
        );
      }
    }
  }

  if (totalMergeBytes > 200 * 1024 * 1024 && lastMergeError) {
    throw lastMergeError;
  }

  // Tier 3: Main-thread fallback (interleave mode or Unicode canvas dividers/TOC)
  const { PDFDocument, rgb, StandardFonts, degrees } = await getPdfLib();
  const mergedPdf = await PDFDocument.create();
  const helvetica = await mergedPdf.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await mergedPdf.embedFont(StandardFonts.HelveticaBold);

  const getVisualPageMetrics = (pg: ReturnType<PDFDocument['getPage']>) => {
    const box = pg.getCropBox() || pg.getMediaBox();
    const rawSz = pg.getSize();
    const cx = box.x || 0;
    const cy = box.y || 0;
    const bw = box.width || rawSz.width || 595.28;
    const bh = box.height || rawSz.height || 841.89;
    const rot = ((((Math.round((pg.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
    const visW = rot === 90 || rot === 270 ? bh : bw;
    const visH = rot === 90 || rot === 270 ? bw : bh;
    return { cx, cy, bw, bh, rot, visW, visH };
  };

  const appendNormalizedPage = async (
    sourcePdf: PDFDocument,
    zeroIdx: number,
    fixedSize: { width: number; height: number } | null
  ) => {
    if (!fixedSize) {
      const [copied] = await mergedPdf.copyPages(sourcePdf, [zeroIdx]);
      mergedPdf.addPage(copied);
      return;
    }
    try {
      const srcPage = sourcePdf.getPage(zeroIdx);
      const { bw, bh, rot, visW, visH } = getVisualPageMetrics(srcPage);
      if (Math.abs(visW - fixedSize.width) < 2 && Math.abs(visH - fixedSize.height) < 2) {
        const [copied] = await mergedPdf.copyPages(sourcePdf, [zeroIdx]);
        mergedPdf.addPage(copied);
        return;
      }
      const embedded = await mergedPdf.embedPage(srcPage);
      const outPage = mergedPdf.addPage([fixedSize.width, fixedSize.height]);
      const ew = embedded.width || bw || fixedSize.width;
      const eh = embedded.height || bh || fixedSize.height;
      const effVisW = rot === 90 || rot === 270 ? eh : ew;
      const effVisH = rot === 90 || rot === 270 ? ew : eh;
      const scale = Math.min(fixedSize.width / effVisW, fixedSize.height / effVisH);
      const drawW = ew * scale;
      const drawH = eh * scale;
      const ox = (fixedSize.width - effVisW * scale) / 2;
      const oy = (fixedSize.height - effVisH * scale) / 2;
      let drawX = ox;
      let drawY = oy;
      let drawRot = 0;
      if (rot === 90) {
        drawX = ox;
        drawY = oy + drawW;
        drawRot = -90;
      } else if (rot === 180) {
        drawX = ox + drawW;
        drawY = oy + drawH;
        drawRot = 180;
      } else if (rot === 270) {
        drawX = ox + drawH;
        drawY = oy;
        drawRot = 90;
      }
      outPage.drawPage(embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
        ...(drawRot !== 0 ? { rotate: degrees(drawRot) } : {}),
      });
    } catch {
      const [copied] = await mergedPdf.copyPages(sourcePdf, [zeroIdx]);
      mergedPdf.addPage(copied);
    }
  };

  const resolveFixedSize = (firstSize: { width: number; height: number }): { width: number; height: number } | null => {
    if (pageSizeMode === 'a4') return { width: 595.28, height: 841.89 };
    if (pageSizeMode === 'letter') return { width: 612, height: 792 };
    if (pageSizeMode === 'match-first') return firstSize;
    return null;
  };

  const drawDividerPage = async (
    file: File,
    pageCountForSection: number,
    sIdx: number,
    totalSections: number,
    divSize: { width: number; height: number }
  ) => {
    const divPage = mergedPdf.addPage([divSize.width, divSize.height]);
    const labelText = file.name.replace(/\.pdf$/i, '');
    if (hasNonWinAnsiUnicode(labelText)) {
      const canvas = renderMergeBannerCanvas(
        [
          { text: `Section ${sIdx + 1} of ${totalSections}`, font: 'bold 34px sans-serif', color: '#0284c7', y: 480 },
          { text: labelText, font: 'bold 54px sans-serif', color: '#072a66', y: 580 },
          { text: `${pageCountForSection} Page(s) • ${formatBytes(file.size)}`, font: '28px sans-serif', color: '#475569', y: 650 },
        ],
        1190,
        1684,
        'DOCUMENT SECTION'
      );
      try {
        const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
        if (pngBlob) {
          const img = await mergedPdf.embedPng(await pngBlob.arrayBuffer());
          divPage.drawImage(img, { x: 0, y: 0, width: divSize.width, height: divSize.height });
        }
      } finally {
        releaseCanvas(canvas);
      }
    } else {
      divPage.drawRectangle({
        x: 0,
        y: divSize.height - 90,
        width: divSize.width,
        height: 90,
        color: rgb(0.027, 0.165, 0.4),
      });
      divPage.drawText(`SECTION ${sIdx + 1} OF ${totalSections}`, {
        x: 48,
        y: divSize.height - 56,
        size: 18,
        font: helveticaBold,
        color: rgb(1, 1, 1),
      });
      const safeName = labelText.slice(0, 68);
      divPage.drawText(safeName, {
        x: 48,
        y: divSize.height * 0.56,
        size: 22,
        font: helveticaBold,
        color: rgb(0.027, 0.165, 0.4),
      });
      divPage.drawText(`${pageCountForSection} page(s) included • ${formatBytes(file.size)}`, {
        x: 48,
        y: divSize.height * 0.5,
        size: 12,
        font: helvetica,
        color: rgb(0.39, 0.45, 0.55),
      });
    }
  };

  const tocEntries: Array<{ name: string; pages: number; startPage: number }> = [];
  let fixedSize: { width: number; height: number } | null =
    pageSizeMode === 'a4'
      ? { width: 595.28, height: 841.89 }
      : pageSizeMode === 'letter'
      ? { width: 612, height: 792 }
      : null;
  let mergedFileCount = 0;

  if (mergeMode === 'interleave') {
    interface LoadedSource {
      file: File;
      pdfDoc: PDFDocument;
      pageIndices: number[];
      firstSize: { width: number; height: number };
    }
    const loadedSources: LoadedSource[] = [];
    for (const entry of orderedEntries) {
      let bytes: ArrayBuffer | null = await entry.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
      bytes = null;
      const count = sourcePdf.getPageCount();
      if (count === 0) continue;
      const selected1Based = parsePageRangeList(entry.pageRange, count);
      let pageIndices = selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < count);
      if (options?.skipFirstPagePerFile && pageIndices.length > 1) {
        pageIndices = pageIndices.slice(1);
      }
      if (pageIndices.length === 0) continue;
      const firstPage = sourcePdf.getPage(pageIndices[0]);
      const firstMetrics = getVisualPageMetrics(firstPage);
      loadedSources.push({
        file: entry.file,
        pdfDoc: sourcePdf,
        pageIndices,
        firstSize: { width: firstMetrics.visW || 595.28, height: firstMetrics.visH || 841.89 },
      });
      await yieldToMain();
    }
    if (loadedSources.length === 0) {
      throw new Error('No valid PDF pages found in the selected files.');
    }
    fixedSize = resolveFixedSize(loadedSources[0].firstSize);
    mergedFileCount = loadedSources.length;

    const maxPages = loadedSources.reduce((m, s) => Math.max(m, s.pageIndices.length), 0);
    loadedSources.forEach((s) => {
      tocEntries.push({ name: s.file.name, pages: s.pageIndices.length, startPage: 1 });
    });
    let appended = 0;
    for (let i = 0; i < maxPages; i++) {
      for (const src of loadedSources) {
        if (i < src.pageIndices.length) {
          await appendNormalizedPage(src.pdfDoc, src.pageIndices[i], fixedSize);
          appended++;
          if (appended % 15 === 0) await yieldToMain();
        }
      }
    }
  } else {
    for (let eIdx = 0; eIdx < orderedEntries.length; eIdx++) {
      const entry = orderedEntries[eIdx];
      let bytes: ArrayBuffer | null = await entry.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
      bytes = null;

      const count = sourcePdf.getPageCount();
      if (count === 0) continue;
      const selected1Based = parsePageRangeList(entry.pageRange, count);
      let pageIndices = selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < count);
      if (options?.skipFirstPagePerFile && pageIndices.length > 1) {
        pageIndices = pageIndices.slice(1);
      }
      if (pageIndices.length === 0) continue;

      const firstPage = sourcePdf.getPage(pageIndices[0]);
      const firstMetrics = getVisualPageMetrics(firstPage);
      const firstSize = { width: firstMetrics.visW || 595.28, height: firstMetrics.visH || 841.89 };
      if (mergedFileCount === 0 && !fixedSize) {
        fixedSize = resolveFixedSize(firstSize);
      }

      const divSize = fixedSize || firstSize;
      if (options?.addDividerPages) {
        await drawDividerPage(entry.file, pageIndices.length, mergedFileCount, orderedEntries.length, divSize);
      }

      const startPage = mergedPdf.getPageCount() + 1;
      if (!fixedSize) {
        for (let b = 0; b < pageIndices.length; b += 25) {
          const chunk = pageIndices.slice(b, b + 25);
          const copied = await mergedPdf.copyPages(sourcePdf, chunk);
          copied.forEach((pg) => mergedPdf.addPage(pg));
          await yieldToMain();
        }
      } else {
        for (let p = 0; p < pageIndices.length; p++) {
          await appendNormalizedPage(sourcePdf, pageIndices[p], fixedSize);
          if ((p + 1) % 15 === 0) await yieldToMain();
        }
      }

      tocEntries.push({
        name: entry.file.name,
        pages: pageIndices.length,
        startPage,
      });

      if (options?.insertBlankAfterOdd && pageIndices.length % 2 !== 0) {
        const lastSize = fixedSize || sourcePdf.getPage(pageIndices[pageIndices.length - 1]).getSize();
        mergedPdf.addPage([lastSize.width || 595.28, lastSize.height || 841.89]);
      }

      mergedFileCount++;
      await yieldToMain();
    }

    if (mergedFileCount === 0) {
      throw new Error('No valid PDF pages found in the selected files.');
    }
  }

  if (options?.addTocPage) {
    const tocSize = fixedSize || { width: 595.28, height: 841.89 };
    const tocPage = mergedPdf.insertPage(0, [tocSize.width, tocSize.height]);
    const shiftedEntries = tocEntries.map((e) => ({ ...e, startPage: e.startPage + 1 }));
    const hasUnicodeNames = shiftedEntries.some((e) => hasNonWinAnsiUnicode(e.name)) || hasNonWinAnsiUnicode(options.outputTitle || '');

    if (hasUnicodeNames) {
      const tocLines: Array<{ text: string; font: string; color: string; y: number }> = [
        {
          text: `${shiftedEntries.length} Documents Merged • Total ${mergedPdf.getPageCount()} Pages`,
          font: '26px sans-serif',
          color: '#475569',
          y: 240,
        },
      ];
      shiftedEntries.slice(0, 22).forEach((entry, i) => {
        const y = 320 + i * 56;
        tocLines.push({
          text: `${i + 1}. ${entry.name} (${entry.pages} pg) — Starts at Page ${entry.startPage}`,
          font: 'bold 26px sans-serif',
          color: '#0f172a',
          y,
        });
      });
      const canvas = renderMergeBannerCanvas(
        tocLines,
        1190,
        1684,
        options.outputTitle?.trim() || 'TABLE OF CONTENTS'
      );
      try {
        const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
        if (pngBlob) {
          const img = await mergedPdf.embedPng(await pngBlob.arrayBuffer());
          tocPage.drawImage(img, { x: 0, y: 0, width: tocSize.width, height: tocSize.height });
        }
      } finally {
        releaseCanvas(canvas);
      }
    } else {
      tocPage.drawRectangle({
        x: 0,
        y: tocSize.height - 84,
        width: tocSize.width,
        height: 84,
        color: rgb(0.027, 0.165, 0.4),
      });
      tocPage.drawText((options.outputTitle?.trim() || 'MERGED DOCUMENT — TABLE OF CONTENTS').slice(0, 56), {
        x: 42,
        y: tocSize.height - 50,
        size: 16,
        font: helveticaBold,
        color: rgb(1, 1, 1),
      });
      tocPage.drawText(
        `Combined ${shiftedEntries.length} PDF files • Total ${mergedPdf.getPageCount()} pages • Mode: ${mergeMode.toUpperCase()}`,
        {
          x: 42,
          y: tocSize.height - 115,
          size: 10.5,
          font: helvetica,
          color: rgb(0.35, 0.42, 0.52),
        }
      );

      let cursorY = tocSize.height - 155;
      shiftedEntries.slice(0, 26).forEach((entry, i) => {
        if (cursorY < 60) return;
        const label = `${i + 1}. ${entry.name}`.slice(0, 58);
        tocPage.drawText(label, {
          x: 42,
          y: cursorY,
          size: 11,
          font: helveticaBold,
          color: rgb(0.09, 0.13, 0.2),
        });
        const metaTxt = mergeMode === 'interleave' ? `${entry.pages} pg` : `${entry.pages} pg  |  Page ${entry.startPage}`;
        tocPage.drawText(metaTxt, {
          x: tocSize.width - 170,
          y: cursorY,
          size: 10.5,
          font: helvetica,
          color: rgb(0.04, 0.37, 0.84),
        });
        tocPage.drawLine({
          start: { x: 42, y: cursorY - 8 },
          end: { x: tocSize.width - 42, y: cursorY - 8 },
          thickness: 0.5,
          color: rgb(0.88, 0.91, 0.94),
        });
        cursorY -= 26;
      });
    }
  }

  const totalPages = mergedPdf.getPageCount();
  if (options?.addPageNumbers) {
    for (let i = 0; i < totalPages; i++) {
      const pg = mergedPdf.getPage(i);
      const { cx, cy, bw, bh, rot, visW } = getVisualPageMetrics(pg);
      const label = `Page ${i + 1} of ${totalPages}`;
      const txtW = helvetica.widthOfTextAtSize(label, 9.5);
      const vx = Math.max(20, (visW - txtW) / 2);
      const vy = 16;
      let ux = cx + vx;
      let uy = cy + vy;
      if (rot === 90) {
        ux = cx + bw - vy;
        uy = cy + vx;
      } else if (rot === 180) {
        ux = cx + bw - vx;
        uy = cy + bh - vy;
      } else if (rot === 270) {
        ux = cx + vy;
        uy = cy + bh - vx;
      }
      pg.drawText(label, {
        x: ux,
        y: uy,
        size: 9.5,
        font: helvetica,
        rotate: degrees(rot),
        color: rgb(0.28, 0.33, 0.42),
      });
    }
  }

  if (options?.outputTitle && !hasNonWinAnsiUnicode(options.outputTitle)) {
    mergedPdf.setTitle(options.outputTitle.trim());
  } else {
    mergedPdf.setTitle('Merged PDF Document');
  }
  if (options?.outputAuthor?.trim() && !hasNonWinAnsiUnicode(options.outputAuthor)) {
    mergedPdf.setAuthor(options.outputAuthor.trim());
  }
  mergedPdf.setProducer('Smart PDF Studio');

  const bytes = await mergedPdf.save({
    useObjectStreams: options?.compressOutput !== false,
    addDefaultPage: false,
  });
  return {
    bytes,
    totalPages,
    mergedFileCount,
  };
}
