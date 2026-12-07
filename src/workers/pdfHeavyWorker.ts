/**
 * Heavy PDF Module Web Worker
 * Runs pure pdf-lib and JSZip structural tasks off the main UI thread so 300+ MB files
 * never freeze the interface and can be immediately cancelled via worker termination.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';
import JSZip from 'jszip';

export type HeavyPdfWorkerJob =
  | {
      id: string;
      kind: 'split-advanced';
      file: File;
      options: {
        mode: 'range' | 'every-page' | 'fixed-chunks' | 'multi-ranges' | 'odd-even';
        rangeInput?: string;
        chunkSize?: number;
        reverseOrder?: boolean;
        prefix?: string;
        compressOutput?: boolean;
      };
    }
  | {
      id: string;
      kind: 'rotate-pages';
      file: File;
      rotationAngle: number;
      pageRange: 'all' | 'odd' | 'even' | 'landscape' | 'portrait' | number[];
      perPageOverrides?: Record<number, number>;
    }
  | {
      id: string;
      kind: 'compress-lossless';
      file: File;
      options: {
        stripMetadata?: boolean;
        stripAnnotations?: boolean;
        pageRange?: string;
      };
    }
  | {
      id: string;
      kind: 'remove-pages';
      file: File;
      options: {
        mode: 'custom' | 'odd' | 'even' | 'keep-only';
        pagesInput?: string;
      };
    }
  | {
      id: string;
      kind: 'organize-pages';
      file: File;
      plan: Array<{ sourcePage: number | 'blank'; rotation?: number }>;
      addPageNumbers?: boolean;
    }
  | {
      id: string;
      kind: 'duplicate-pages';
      file: File;
      options: {
        scope: 'custom' | 'all' | 'first' | 'last' | 'odd' | 'even';
        pagesInput?: string;
        totalCopies?: number;
        placement?: 'adjacent' | 'append-end' | 'reverse-end' | 'repeat-deck';
      };
    }
  | {
      id: string;
      kind: 'merge-advanced';
      entries: Array<{ file: File; pageRange?: string }>;
      options: {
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
      };
    }
  | {
      id: string;
      kind: 'streaming-merge';
      entries: Array<{ file: File; pageRange?: string }>;
      options: {
        mergeMode?: 'sequential' | 'reverse';
        insertBlankAfterOdd?: boolean;
        skipFirstPagePerFile?: boolean;
        outputTitle?: string;
        outputAuthor?: string;
      };
    };

export interface HeavyPdfWorkerResponse {
  id: string;
  type: 'progress' | 'success' | 'error';
  progress?: number;
  stageMessage?: string;
  data?: unknown;
  error?: string;
}

const yieldWorker = () => new Promise<void>((r) => setTimeout(r, 0));

function toTransferableBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function parsePageRangeList(input: string | undefined, totalPages: number): number[] {
  if (!input || !input.trim() || input.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const set = new Set<number>();
  const tokens = input.split(/[,;\s]+/).filter(Boolean);
  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)-(\d+|z)$/i);
    if (rangeMatch) {
      const start = Math.max(1, parseInt(rangeMatch[1], 10));
      const end =
        rangeMatch[2].toLowerCase() === 'z'
          ? totalPages
          : Math.min(totalPages, parseInt(rangeMatch[2], 10));
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let p = lo; p <= hi; p++) {
        if (p >= 1 && p <= totalPages) set.add(p);
      }
    } else {
      const single = parseInt(tok, 10);
      if (Number.isFinite(single) && single >= 1 && single <= totalPages) {
        set.add(single);
      }
    }
  }
  const res = Array.from(set).sort((a, b) => a - b);
  return res.length > 0 ? res : Array.from({ length: totalPages }, (_, i) => i + 1);
}

function parseOrderedPagesInput(input: string | undefined, totalPages: number): number[] {
  if (!input || !input.trim() || input.trim().toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const out: number[] = [];
  const seen = new Set<number>();
  const tokens = input.split(/[,;\s]+/).filter(Boolean);
  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)-(\d+|z)$/i);
    if (rangeMatch) {
      const a = parseInt(rangeMatch[1], 10);
      const b = rangeMatch[2].toLowerCase() === 'z' ? totalPages : parseInt(rangeMatch[2], 10);
      const step = a <= b ? 1 : -1;
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
        if (p >= 1 && p <= totalPages && !seen.has(p)) {
          seen.add(p);
          out.push(p);
        }
      }
    } else {
      const single = parseInt(tok, 10);
      if (Number.isFinite(single) && single >= 1 && single <= totalPages && !seen.has(single)) {
        seen.add(single);
        out.push(single);
      }
    }
  }
  return out;
}

function postProgress(id: string, progress: number, stageMessage: string) {
  self.postMessage({
    id,
    type: 'progress',
    progress,
    stageMessage,
  } satisfies HeavyPdfWorkerResponse);
}

self.onmessage = async (event: MessageEvent<HeavyPdfWorkerJob>) => {
  const job = event.data;
  const { id } = job;

  try {
    if (job.kind === 'split-advanced') {
      postProgress(id, 20, 'Reading PDF in background worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const totalPages = sourcePdf.getPageCount();
      const opts = job.options;
      const cleanPrefix = (opts.prefix || 'split').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'split';
      const useObjectStreams = opts.compressOutput !== false;

      if (opts.mode === 'range') {
        let selectedPages = parseOrderedPagesInput(opts.rangeInput, totalPages);
        if (selectedPages.length === 0) {
          throw new Error(`No valid page numbers found (document has ${totalPages} pages).`);
        }
        if (opts.reverseOrder) selectedPages = [...selectedPages].reverse();
        const splitDoc = await PDFDocument.create();
        const zeroIndices = selectedPages.map((p) => p - 1);
        for (let i = 0; i < zeroIndices.length; i += 25) {
          const copied = await splitDoc.copyPages(sourcePdf, zeroIndices.slice(i, i + 25));
          copied.forEach((p) => splitDoc.addPage(p));
          postProgress(id, 30 + Math.round(((i + 25) / zeroIndices.length) * 55), `Splitting pages (${Math.min(i + 25, zeroIndices.length)}/${zeroIndices.length})...`);
          await yieldWorker();
        }
        const outBytes = await splitDoc.save({ useObjectStreams, addDefaultPage: false });
        const blob = new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });
        self.postMessage({
          id,
          type: 'success',
          data: {
            blob,
            isZip: false,
            outputCount: 1,
            totalPagesExtracted: selectedPages.length,
            ext: 'pdf',
          },
        } satisfies HeavyPdfWorkerResponse);
        return;
      }

      const zip = new JSZip();
      let outputCount = 0;
      let totalPagesExtracted = 0;

      if (opts.mode === 'odd-even') {
        const scopePages = parsePageRangeList(opts.rangeInput, totalPages);
        const ordered = opts.reverseOrder ? [...scopePages].reverse() : scopePages;
        const oddPages = ordered.filter((p) => p % 2 === 1);
        const evenPages = ordered.filter((p) => p % 2 === 0);

        for (const group of [
          { name: `${cleanPrefix}_odd_pages.pdf`, list: oddPages },
          { name: `${cleanPrefix}_even_pages.pdf`, list: evenPages },
        ]) {
          if (group.list.length === 0) continue;
          const partDoc = await PDFDocument.create();
          const idxList = group.list.map((p) => p - 1);
          for (let i = 0; i < idxList.length; i += 25) {
            const copied = await partDoc.copyPages(sourcePdf, idxList.slice(i, i + 25));
            copied.forEach((p) => partDoc.addPage(p));
            await yieldWorker();
          }
          const partBytes = await partDoc.save({ useObjectStreams, addDefaultPage: false });
          zip.file(group.name, partBytes);
          outputCount++;
          totalPagesExtracted += group.list.length;
        }
      } else if (opts.mode === 'every-page') {
        let pages = parsePageRangeList(opts.rangeInput, totalPages);
        if (opts.reverseOrder) pages = [...pages].reverse();
        const padWidth = Math.max(2, String(totalPages).length);
        for (let i = 0; i < pages.length; i++) {
          const pNum = pages[i];
          const partDoc = await PDFDocument.create();
          const [copied] = await partDoc.copyPages(sourcePdf, [pNum - 1]);
          partDoc.addPage(copied);
          const partBytes = await partDoc.save({ useObjectStreams, addDefaultPage: false });
          zip.file(`${cleanPrefix}_page_${String(pNum).padStart(padWidth, '0')}.pdf`, partBytes);
          outputCount++;
          totalPagesExtracted++;
          if ((i + 1) % 5 === 0) {
            postProgress(id, 25 + Math.round(((i + 1) / pages.length) * 60), `Extracting page ${i + 1} of ${pages.length} in worker...`);
            await yieldWorker();
          }
        }
      } else if (opts.mode === 'fixed-chunks') {
        const chunk = Math.max(1, Math.min(totalPages, Math.round(opts.chunkSize || 2)));
        let pages = parsePageRangeList(opts.rangeInput, totalPages);
        if (opts.reverseOrder) pages = [...pages].reverse();
        for (let start = 0; start < pages.length; start += chunk) {
          const slice = pages.slice(start, start + chunk);
          const partDoc = await PDFDocument.create();
          const sliceIdx = slice.map((p) => p - 1);
          for (let i = 0; i < sliceIdx.length; i += 25) {
            const copied = await partDoc.copyPages(sourcePdf, sliceIdx.slice(i, i + 25));
            copied.forEach((p) => partDoc.addPage(p));
            await yieldWorker();
          }
          const partBytes = await partDoc.save({ useObjectStreams, addDefaultPage: false });
          zip.file(
            `${cleanPrefix}_part_${String(outputCount + 1).padStart(2, '0')}_p${slice[0]}-p${slice[slice.length - 1]}.pdf`,
            partBytes
          );
          outputCount++;
          totalPagesExtracted += slice.length;
          postProgress(id, 25 + Math.round(((start + chunk) / pages.length) * 60), `Creating chunk ${outputCount}...`);
          await yieldWorker();
        }
      } else {
        const tokens = (opts.rangeInput || `1-${totalPages}`)
          .split(/[;,]/)
          .map((t) => t.trim())
          .filter(Boolean);
        const groups = tokens.length > 0 ? tokens : [`1-${totalPages}`];
        for (let gIdx = 0; gIdx < groups.length; gIdx++) {
          let groupPages = parseOrderedPagesInput(groups[gIdx], totalPages);
          if (groupPages.length === 0) continue;
          if (opts.reverseOrder) groupPages = [...groupPages].reverse();
          const partDoc = await PDFDocument.create();
          const groupIdxList = groupPages.map((p) => p - 1);
          for (let i = 0; i < groupIdxList.length; i += 25) {
            const copied = await partDoc.copyPages(sourcePdf, groupIdxList.slice(i, i + 25));
            copied.forEach((p) => partDoc.addPage(p));
            await yieldWorker();
          }
          const partBytes = await partDoc.save({ useObjectStreams, addDefaultPage: false });
          const safeLabel = groups[gIdx].replace(/[^a-zA-Z0-9_-]+/g, '_');
          zip.file(`${cleanPrefix}_section_${gIdx + 1}_(${safeLabel}).pdf`, partBytes);
          outputCount++;
          totalPagesExtracted += groupPages.length;
          postProgress(id, 25 + Math.round(((gIdx + 1) / groups.length) * 60), `Building section ${gIdx + 1} of ${groups.length}...`);
          await yieldWorker();
        }
        if (outputCount === 0) {
          throw new Error(`No valid page ranges found in "${opts.rangeInput || ''}".`);
        }
      }

      postProgress(id, 90, 'Packaging split PDF files into ZIP archive...');
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      self.postMessage({
        id,
        type: 'success',
        data: {
          blob: zipBlob,
          isZip: true,
          outputCount,
          totalPagesExtracted,
          ext: 'zip',
        },
      } satisfies HeavyPdfWorkerResponse);
      return;
    }

    if (job.kind === 'rotate-pages') {
      postProgress(id, 25, 'Loading PDF inside background worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const pdfDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const pages = pdfDoc.getPages();

      for (let idx = 0; idx < pages.length; idx++) {
        const page = pages[idx];
        const pageNum = idx + 1;
        const currentRotation = page.getRotation().angle || 0;

        if (job.perPageOverrides && Object.keys(job.perPageOverrides).length > 0) {
          const override = job.perPageOverrides[pageNum];
          if (override && override % 360 !== 0) {
            page.setRotation(degrees((((currentRotation + override) % 360) + 360) % 360));
          }
          if ((idx + 1) % 60 === 0) await yieldWorker();
          continue;
        }

        let shouldRotate = false;
        if (job.pageRange === 'all') {
          shouldRotate = true;
        } else if (job.pageRange === 'odd') {
          shouldRotate = pageNum % 2 !== 0;
        } else if (job.pageRange === 'even') {
          shouldRotate = pageNum % 2 === 0;
        } else if (job.pageRange === 'landscape' || job.pageRange === 'portrait') {
          const { width, height } = page.getSize();
          const swapped = Math.abs(currentRotation) % 180 === 90;
          const effW = swapped ? height : width;
          const effH = swapped ? width : height;
          shouldRotate = job.pageRange === 'landscape' ? effW > effH : effH >= effW;
        } else if (Array.isArray(job.pageRange)) {
          shouldRotate = job.pageRange.includes(pageNum);
        }

        if (shouldRotate) {
          page.setRotation(degrees((((currentRotation + job.rotationAngle) % 360) + 360) % 360));
        }
        if ((idx + 1) % 60 === 0) {
          postProgress(id, 30 + Math.round(((idx + 1) / pages.length) * 50), `Rotating page ${idx + 1} of ${pages.length}...`);
          await yieldWorker();
        }
      }

      postProgress(id, 90, 'Saving rotated PDF...');
      const out = await pdfDoc.save({ useObjectStreams: job.file.size <= 100 * 1024 * 1024, updateFieldAppearances: false });
      const buffer = toTransferableBuffer(out);
      self.postMessage(
        { id, type: 'success', data: buffer } satisfies HeavyPdfWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    if (job.kind === 'compress-lossless') {
      postProgress(id, 25, 'Compressing PDF streams in background worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const srcDoc = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const totalPages = srcDoc.getPageCount();
      const hasRange =
        job.options.pageRange &&
        job.options.pageRange.trim() &&
        job.options.pageRange.trim().toLowerCase() !== 'all';
      const selected = hasRange ? parsePageRangeList(job.options.pageRange, totalPages) : undefined;
      const pageIndices =
        selected && selected.length > 0 && selected.length < totalPages
          ? selected.map((p) => p - 1)
          : null;

      let outDoc: PDFDocument;
      if (pageIndices) {
        outDoc = await PDFDocument.create();
        for (let i = 0; i < pageIndices.length; i += 25) {
          const copied = await outDoc.copyPages(srcDoc, pageIndices.slice(i, i + 25));
          copied.forEach((p) => outDoc.addPage(p));
          await yieldWorker();
        }
      } else {
        outDoc = srcDoc;
      }

      if (job.options.stripMetadata) {
        outDoc.setTitle('');
        outDoc.setAuthor('');
        outDoc.setSubject('');
        outDoc.setKeywords([]);
        outDoc.setCreator('');
        outDoc.setProducer('');
      }

      if (job.options.stripAnnotations) {
        for (const pg of outDoc.getPages()) {
          try {
            pg.node.delete(PDFName.of('Annots'));
          } catch {
            // ignore
          }
        }
      }

      postProgress(id, 80, 'Writing optimized object streams...');
      const saved = await outDoc.save({
        useObjectStreams: job.file.size <= 100 * 1024 * 1024,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      const buffer = toTransferableBuffer(saved);
      self.postMessage(
        {
          id,
          type: 'success',
          data: {
            buffer,
            totalPages,
            processedPages: pageIndices ? pageIndices.length : totalPages,
          },
        } satisfies HeavyPdfWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    if (job.kind === 'remove-pages') {
      postProgress(id, 25, 'Parsing PDF inside background worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const totalPages = sourcePdf.getPageCount();
      let removedPages: number[] = [];

      if (job.options.mode === 'odd') {
        for (let p = 1; p <= totalPages; p++) if (p % 2 === 1) removedPages.push(p);
      } else if (job.options.mode === 'even') {
        for (let p = 1; p <= totalPages; p++) if (p % 2 === 0) removedPages.push(p);
      } else if (job.options.mode === 'keep-only') {
        const raw = (job.options.pagesInput || '').trim();
        if (!raw) throw new Error('Enter the page numbers or ranges you want to keep.');
        const keepList = parseOrderedPagesInput(raw, totalPages);
        if (keepList.length === 0) throw new Error(`No valid page numbers found (PDF has ${totalPages} pages).`);
        const keepSet = new Set(keepList);
        for (let p = 1; p <= totalPages; p++) if (!keepSet.has(p)) removedPages.push(p);
      } else {
        const raw = (job.options.pagesInput || '').trim();
        if (!raw) throw new Error('Enter page numbers or ranges to delete (e.g. 2, 4-5).');
        removedPages = Array.from(new Set(parseOrderedPagesInput(raw, totalPages))).sort((a, b) => a - b);
        if (removedPages.length === 0) throw new Error(`No valid page numbers found (PDF has ${totalPages} pages).`);
      }

      const removeIdxSet = new Set(removedPages.map((p) => p - 1));
      const pagesToKeep = sourcePdf.getPageIndices().filter((idx) => !removeIdxSet.has(idx));
      if (pagesToKeep.length === 0) {
        throw new Error('Cannot delete every page in the PDF. At least 1 page must remain.');
      }

      const newPdf = await PDFDocument.create();
      for (let i = 0; i < pagesToKeep.length; i += 25) {
        const copiedPages = await newPdf.copyPages(sourcePdf, pagesToKeep.slice(i, i + 25));
        copiedPages.forEach((p) => newPdf.addPage(p));
        postProgress(id, 40 + Math.round(((i + 25) / pagesToKeep.length) * 45), `Keeping ${Math.min(i + 25, pagesToKeep.length)}/${pagesToKeep.length} pages...`);
        await yieldWorker();
      }
      const saved = await newPdf.save({ useObjectStreams: job.file.size <= 100 * 1024 * 1024, updateFieldAppearances: false });
      const buffer = toTransferableBuffer(saved);
      self.postMessage(
        {
          id,
          type: 'success',
          data: {
            buffer,
            removedPages,
            remainingCount: pagesToKeep.length,
            originalCount: totalPages,
          },
        } satisfies HeavyPdfWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    if (job.kind === 'organize-pages') {
      postProgress(id, 25, 'Loading PDF inside background worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const sourceCount = sourcePdf.getPageCount();
      const newPdf = await PDFDocument.create();
      const refPage = sourcePdf.getPage(0);
      const refSize = refPage ? refPage.getSize() : { width: 595.28, height: 841.89 };

      let stepIdx = 0;
      while (stepIdx < job.plan.length) {
        const step = job.plan[stepIdx];
        if (step.sourcePage === 'blank') {
          const blank = newPdf.addPage([refSize.width, refSize.height]);
          if (step.rotation) {
            blank.setRotation(degrees(((step.rotation % 360) + 360) % 360));
          }
          stepIdx++;
          continue;
        }
        const batchSteps: Array<{ srcIdx: number; rotation: number }> = [];
        while (stepIdx < job.plan.length && batchSteps.length < 25) {
          const cur = job.plan[stepIdx];
          if (cur.sourcePage === 'blank') break;
          const srcIdx = cur.sourcePage - 1;
          if (srcIdx >= 0 && srcIdx < sourceCount) {
            batchSteps.push({ srcIdx, rotation: cur.rotation || 0 });
          }
          stepIdx++;
        }
        if (batchSteps.length > 0) {
          const copiedList = await newPdf.copyPages(sourcePdf, batchSteps.map((b) => b.srcIdx));
          copiedList.forEach((copied, i) => {
            const extraRot = batchSteps[i].rotation;
            if (extraRot !== 0) {
              const curAngle = copied.getRotation().angle || 0;
              copied.setRotation(degrees((((curAngle + extraRot) % 360) + 360) % 360));
            }
            newPdf.addPage(copied);
          });
          await yieldWorker();
        }
      }
      if (newPdf.getPageCount() === 0) throw new Error('No valid pages remained after organizing.');

      if (job.addPageNumbers) {
        const font = await newPdf.embedFont(StandardFonts.Helvetica);
        const outPages = newPdf.getPages();
        const total = outPages.length;
        outPages.forEach((p, idx) => {
          const box = p.getCropBox() || p.getMediaBox();
          const cx = box.x || 0;
          const cy = box.y || 0;
          const bw = box.width || p.getSize().width;
          const bh = box.height || p.getSize().height;
          const rot = ((((Math.round((p.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
          const visW = rot === 90 || rot === 270 ? bh : bw;
          const label = `${idx + 1} / ${total}`;
          const textW = font.widthOfTextAtSize(label, 9.5);
          const vx = Math.max(12, (visW - textW) / 2);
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

          p.drawText(label, {
            x: ux,
            y: uy,
            size: 9.5,
            font,
            rotate: degrees(rot),
            color: rgb(0.28, 0.35, 0.45),
          });
        });
      }

      const saved = await newPdf.save({ useObjectStreams: job.file.size <= 100 * 1024 * 1024, updateFieldAppearances: false });
      const buffer = toTransferableBuffer(saved);
      self.postMessage(
        {
          id,
          type: 'success',
          data: { buffer, totalPages: newPdf.getPageCount() },
        } satisfies HeavyPdfWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    if (job.kind === 'duplicate-pages') {
      postProgress(id, 25, 'Loading PDF in background worker...');
      let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      fileBytes = null;
      const totalPages = sourcePdf.getPageCount();
      const totalCopies = Math.max(2, Math.min(20, Math.round(job.options.totalCopies || 2)));
      const placement = job.options.placement || 'adjacent';
      const targetIndices = new Set<number>();

      if (job.options.scope === 'all') {
        for (let i = 0; i < totalPages; i++) targetIndices.add(i);
      } else if (job.options.scope === 'first') {
        targetIndices.add(0);
      } else if (job.options.scope === 'last') {
        targetIndices.add(totalPages - 1);
      } else if (job.options.scope === 'odd') {
        for (let i = 0; i < totalPages; i++) if ((i + 1) % 2 === 1) targetIndices.add(i);
      } else if (job.options.scope === 'even') {
        for (let i = 0; i < totalPages; i++) if ((i + 1) % 2 === 0) targetIndices.add(i);
      } else {
        const parsed = parsePageRangeList(job.options.pagesInput || '1', totalPages);
        parsed.forEach((p) => targetIndices.add(p - 1));
        if (targetIndices.size === 0) targetIndices.add(0);
      }

      const outputSequence: number[] = [];
      if (placement === 'repeat-deck') {
        for (let round = 0; round < totalCopies; round++) {
          for (let i = 0; i < totalPages; i++) outputSequence.push(i);
        }
      } else if (placement === 'adjacent') {
        for (let i = 0; i < totalPages; i++) {
          const count = targetIndices.has(i) ? totalCopies : 1;
          for (let c = 0; c < count; c++) outputSequence.push(i);
        }
      } else if (placement === 'append-end') {
        for (let i = 0; i < totalPages; i++) outputSequence.push(i);
        const sortedTargets = Array.from(targetIndices).sort((a, b) => a - b);
        for (let round = 1; round < totalCopies; round++) {
          for (const idx of sortedTargets) outputSequence.push(idx);
        }
      } else {
        for (let i = 0; i < totalPages; i++) outputSequence.push(i);
        const revTargets = Array.from(targetIndices).sort((a, b) => b - a);
        for (let round = 1; round < totalCopies; round++) {
          for (const idx of revTargets) outputSequence.push(idx);
        }
      }

      const newPdf = await PDFDocument.create();
      for (let i = 0; i < outputSequence.length; i += 25) {
        const copiedList = await newPdf.copyPages(sourcePdf, outputSequence.slice(i, i + 25));
        copiedList.forEach((copied) => newPdf.addPage(copied));
        await yieldWorker();
      }
      const saved = await newPdf.save({ useObjectStreams: job.file.size <= 100 * 1024 * 1024, updateFieldAppearances: false });
      const buffer = toTransferableBuffer(saved);
      self.postMessage(
        {
          id,
          type: 'success',
          data: { buffer, originalPages: totalPages, outputPages: newPdf.getPageCount() },
        } satisfies HeavyPdfWorkerResponse,
        { transfer: [buffer] }
      );
      return;
    }

    if (job.kind === 'merge-advanced') {
      postProgress(id, 22, 'Merging PDF files in background worker...');
      const opts = job.options || {};
      const mergeMode = opts.mergeMode || 'sequential';
      const pageSizeMode = opts.pageSizeMode || 'original';
      const orderedEntries = mergeMode === 'reverse' ? [...job.entries].reverse() : [...job.entries];

      const mergedPdf = await PDFDocument.create();
      const helvetica = await mergedPdf.embedFont(StandardFonts.Helvetica);
      const helveticaBold = await mergedPdf.embedFont(StandardFonts.HelveticaBold);

      let fixedSize: { width: number; height: number } | null =
        pageSizeMode === 'a4'
          ? { width: 595.28, height: 841.89 }
          : pageSizeMode === 'letter'
          ? { width: 612, height: 792 }
          : null;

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
        targetSize: { width: number; height: number } | null
      ) => {
        if (!targetSize) {
          const [copied] = await mergedPdf.copyPages(sourcePdf, [zeroIdx]);
          mergedPdf.addPage(copied);
          return;
        }
        try {
          const srcPage = sourcePdf.getPage(zeroIdx);
          const { bw, bh, rot, visW, visH } = getVisualPageMetrics(srcPage);
          if (Math.abs(visW - targetSize.width) < 2 && Math.abs(visH - targetSize.height) < 2) {
            const [copied] = await mergedPdf.copyPages(sourcePdf, [zeroIdx]);
            mergedPdf.addPage(copied);
            return;
          }
          const embedded = await mergedPdf.embedPage(srcPage);
          const outPage = mergedPdf.addPage([targetSize.width, targetSize.height]);
          const ew = embedded.width || bw || targetSize.width;
          const eh = embedded.height || bh || targetSize.height;
          const effVisW = rot === 90 || rot === 270 ? eh : ew;
          const effVisH = rot === 90 || rot === 270 ? ew : eh;
          const scale = Math.min(targetSize.width / effVisW, targetSize.height / effVisH);
          const drawW = ew * scale;
          const drawH = eh * scale;
          const ox = (targetSize.width - effVisW * scale) / 2;
          const oy = (targetSize.height - effVisH * scale) / 2;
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

      const tocEntries: Array<{ name: string; pages: number; startPage: number }> = [];
      let mergedFileCount = 0;

      for (let fIdx = 0; fIdx < orderedEntries.length; fIdx++) {
        const entry = orderedEntries[fIdx];
        let bytes: ArrayBuffer | null = await entry.file.arrayBuffer();
        const sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
        bytes = null;
        const count = sourcePdf.getPageCount();
        if (count === 0) continue;

        const selected1Based = parsePageRangeList(entry.pageRange, count);
        let pageIndices = selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < count);
        if (opts.skipFirstPagePerFile && pageIndices.length > 1) {
          pageIndices = pageIndices.slice(1);
        }
        if (pageIndices.length === 0) continue;

        const firstMetrics = getVisualPageMetrics(sourcePdf.getPage(pageIndices[0]));
        const firstDim = { width: firstMetrics.visW || 595.28, height: firstMetrics.visH || 841.89 };
        if (!fixedSize && pageSizeMode === 'match-first') {
          fixedSize = firstDim;
        }
        const divSize = fixedSize || firstDim;

        if (opts.addDividerPages) {
          const divPage = mergedPdf.addPage([divSize.width, divSize.height]);
          const labelText = entry.file.name.replace(/\.pdf$/i, '').replace(/[^\x20-\x7E]/g, ' ').trim() || `Document ${fIdx + 1}`;
          divPage.drawRectangle({ x: 0, y: divSize.height - 90, width: divSize.width, height: 90, color: rgb(0.027, 0.165, 0.4) });
          divPage.drawText(`SECTION ${fIdx + 1} OF ${orderedEntries.length}`, {
            x: 48,
            y: divSize.height - 56,
            size: 18,
            font: helveticaBold,
            color: rgb(1, 1, 1),
          });
          divPage.drawText(labelText.slice(0, 68), {
            x: 48,
            y: divSize.height * 0.56,
            size: 22,
            font: helveticaBold,
            color: rgb(0.027, 0.165, 0.4),
          });
        }

        const sectionStartPage = mergedPdf.getPageCount() + 1;
        tocEntries.push({ name: entry.file.name, pages: pageIndices.length, startPage: sectionStartPage });

        if (!fixedSize) {
          for (let i = 0; i < pageIndices.length; i += 25) {
            const copied = await mergedPdf.copyPages(sourcePdf, pageIndices.slice(i, i + 25));
            copied.forEach((p) => mergedPdf.addPage(p));
            await yieldWorker();
          }
        } else {
          for (let i = 0; i < pageIndices.length; i++) {
            await appendNormalizedPage(sourcePdf, pageIndices[i], fixedSize);
            if ((i + 1) % 20 === 0) await yieldWorker();
          }
        }

        if (opts.insertBlankAfterOdd && pageIndices.length % 2 === 1 && fIdx < orderedEntries.length - 1) {
          mergedPdf.addPage([divSize.width, divSize.height]);
        }
        mergedFileCount++;
        postProgress(id, 25 + Math.round(((fIdx + 1) / orderedEntries.length) * 55), `Merged ${fIdx + 1} of ${orderedEntries.length} files in worker...`);
        await yieldWorker();
      }

      if (mergedPdf.getPageCount() === 0) throw new Error('No valid PDF pages found in the selected files.');

      if (opts.addTocPage && tocEntries.length > 0) {
        const refSize = fixedSize || { width: 595.28, height: 841.89 };
        const tocPage = mergedPdf.insertPage(0, [refSize.width, refSize.height]);
        tocPage.drawRectangle({ x: 0, y: refSize.height - 86, width: refSize.width, height: 86, color: rgb(0.027, 0.165, 0.4) });
        tocPage.drawText('TABLE OF CONTENTS', { x: 44, y: refSize.height - 52, size: 20, font: helveticaBold, color: rgb(1, 1, 1) });
        let yCursor = refSize.height - 130;
        for (let idx = 0; idx < tocEntries.length && yCursor > 60; idx++) {
          const item = tocEntries[idx];
          const cleanName = item.name.replace(/[^\x20-\x7E]/g, ' ').trim() || `Document ${idx + 1}`;
          tocPage.drawText(`${idx + 1}. ${cleanName.slice(0, 48)}`, { x: 44, y: yCursor, size: 11, font: helveticaBold, color: rgb(0.09, 0.17, 0.3) });
          tocPage.drawText(`p. ${item.startPage + 1} (${item.pages}p)`, { x: refSize.width - 130, y: yCursor, size: 10, font: helvetica, color: rgb(0.01, 0.52, 0.78) });
          yCursor -= 24;
        }
      }

      if (opts.addPageNumbers) {
        const allOut = mergedPdf.getPages();
        const total = allOut.length;
        for (let i = 0; i < total; i++) {
          const page = allOut[i];
          const { cx, cy, bw, bh, rot, visW } = getVisualPageMetrics(page);
          const numText = `${i + 1} / ${total}`;
          const tw = helvetica.widthOfTextAtSize(numText, 9);
          const vx = Math.max(12, (visW - tw) / 2);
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
          page.drawText(numText, {
            x: ux,
            y: uy,
            size: 9,
            font: helvetica,
            rotate: degrees(rot),
            color: rgb(0.35, 0.42, 0.52),
          });
          if ((i + 1) % 60 === 0) await yieldWorker();
        }
      }

      if (opts.outputTitle?.trim()) mergedPdf.setTitle(opts.outputTitle.trim());
      if (opts.outputAuthor?.trim()) mergedPdf.setAuthor(opts.outputAuthor.trim());

      const totalInputBytes = orderedEntries.reduce((s, e) => s + e.file.size, 0);
      const useObjStreams = opts.compressOutput !== false && totalInputBytes <= 100 * 1024 * 1024;
      postProgress(id, 90, 'Saving merged PDF in background worker...');
      const bytes = await mergedPdf.save({
        useObjectStreams: useObjStreams,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      const outPageCount = mergedPdf.getPageCount();
      if (bytes.byteLength >= 50 * 1024 * 1024) {
        // Return disk-backed Blob directly for heavy merges so main thread allocates 0 JS heap!
        const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
        self.postMessage({
          id,
          type: 'success',
          data: { blob, totalPages: outPageCount, mergedFileCount },
        } satisfies HeavyPdfWorkerResponse);
      } else {
        const buffer = toTransferableBuffer(bytes);
        self.postMessage(
          {
            id,
            type: 'success',
            data: { buffer, totalPages: outPageCount, mergedFileCount },
          } satisfies HeavyPdfWorkerResponse,
          { transfer: [buffer] }
        );
      }
      return;
    }

    if (job.kind === 'streaming-merge') {
      /**
       * One-File-At-A-Time Streaming Blob-Chunk PDF Merger:
       * Loads ONLY ONE source PDF into RAM at a time, serializes its reachable objects
       * directly into 4 MB disk-backed Blob chunks, and frees the file completely before reading the next.
       * Merges 400 MB - 800+ MB PDFs even on mobile/Android Chrome with ~80-150 MB peak RAM!
       */
      const opts = job.options || {};
      const orderedEntries = opts.mergeMode === 'reverse' ? [...job.entries].reverse() : [...job.entries];
      const encoder = new TextEncoder();

      const blobParts: BlobPart[] = [];
      let byteCursor = 0;

      // 4 MB reusable staging buffer flushed to disk-backed Blobs to keep JS heap tiny
      const CHUNK_CAP = 4 * 1024 * 1024;
      let stageBuf = new Uint8Array(CHUNK_CAP);
      let stagePos = 0;

      const flushStage = () => {
        if (stagePos > 0) {
          blobParts.push(new Blob([stageBuf.slice(0, stagePos)]));
          stagePos = 0;
        }
      };

      const writeBytes = (bytes: Uint8Array) => {
        const len = bytes.byteLength;
        if (len === 0) return;
        byteCursor += len;
        if (len >= 256 * 1024) {
          flushStage();
          blobParts.push(new Blob([bytes as unknown as BlobPart]));
          return;
        }
        if (stagePos + len > CHUNK_CAP) {
          flushStage();
        }
        stageBuf.set(bytes, stagePos);
        stagePos += len;
      };

      const writeAscii = (text: string) => {
        writeBytes(encoder.encode(text));
      };

      // Standard PDF 1.7 binary header (15 bytes)
      writeBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

      // Object 1 = Master /Catalog, Object 2 = Master /Pages
      const offsets: number[] = [0, 0, 0];
      const allPageObjNums: number[] = [];
      let nextObjNum = 3;
      let mergedFileCount = 0;

      const masterPagesRef = PDFRef.of(2, 0);
      const typeName = PDFName.of('Type');
      const catalogName = PDFName.of('Catalog');
      const pagesName = PDFName.of('Pages');
      const pageName = PDFName.of('Page');
      const parentName = PDFName.of('Parent');
      const structParentsName = PDFName.of('StructParents');
      const structTreeRootName = PDFName.of('StructTreeRoot');
      const thumbName = PDFName.of('Thumb');
      const pieceInfoName = PDFName.of('PieceInfo');
      const destsName = PDFName.of('Dests');
      const lengthName = PDFName.of('Length');
      const inheritableKeys = [
        PDFName.of('Resources'),
        PDFName.of('MediaBox'),
        PDFName.of('CropBox'),
        PDFName.of('Rotate'),
      ];

      const streamOneFile = async (entry: { file: File; pageRange?: string }, fIdx: number): Promise<void> => {
        const filePctBase = Math.round((fIdx / orderedEntries.length) * 86);
        postProgress(
          id,
          Math.max(5, filePctBase),
          `Streaming file ${fIdx + 1} of ${orderedEntries.length} (${entry.file.name})...`
        );

        let rawBuf: ArrayBuffer | null = await entry.file.arrayBuffer();
        const srcDoc = await PDFDocument.load(rawBuf, { ignoreEncryption: true, throwOnInvalidObject: false });
        rawBuf = null;

        const count = srcDoc.getPageCount();
        if (count === 0) return;

        const selected1Based = parsePageRangeList(entry.pageRange, count);
        let pageIndices = selected1Based.map((p) => p - 1).filter((idx) => idx >= 0 && idx < count);
        if (opts.skipFirstPagePerFile && pageIndices.length > 1) {
          pageIndices = pageIndices.slice(1);
        }
        if (pageIndices.length === 0) return;

        const context = srcDoc.context;
        const objToRef = new Map<unknown, PDFRef>();
        for (const [r, o] of context.enumerateIndirectObjects()) {
          objToRef.set(o, r);
        }

        const selectedPageRefs: PDFRef[] = [];
        const selectedPageRefSet = new Set<string>();
        let lastPageDim = { width: 595.28, height: 841.89 };

        for (const pIdx of pageIndices) {
          const pg = srcDoc.getPage(pIdx);
          const leaf = pg.node;
          const sz = pg.getSize();
          if (sz.width > 0 && sz.height > 0) lastPageDim = sz;

          // Materialize any inherited /Resources, /MediaBox, /CropBox, /Rotate onto page dict before detaching /Parent
          for (const attrKey of inheritableKeys) {
            if (!leaf.get(attrKey)) {
              const inherited = leaf.getInheritableAttribute(attrKey);
              if (inherited) leaf.set(attrKey, inherited);
            }
          }
          leaf.delete(structParentsName);
          leaf.delete(thumbName);
          leaf.delete(pieceInfoName);

          const pRef = objToRef.get(leaf);
          if (pRef) {
            selectedPageRefs.push(pRef);
            selectedPageRefSet.add(pRef.toString());
          }
        }

        if (selectedPageRefs.length === 0) return;

        // BFS: Discover ONLY indirect objects reachable from selected pages (excluding old Catalog/Pages/unselected Pages)
        const localRefMap = new Map<string, number>();
        const bfsOrder: Array<{ srcRef: PDFRef; newObjNum: number }> = [];
        const queue: PDFRef[] = [];

        for (const pRef of selectedPageRefs) {
          const key = pRef.toString();
          if (!localRefMap.has(key)) {
            const assigned = nextObjNum++;
            localRefMap.set(key, assigned);
            allPageObjNums.push(assigned);
            bfsOrder.push({ srcRef: pRef, newObjNum: assigned });
            queue.push(pRef);
          } else {
            // Same page requested twice in range
            allPageObjNums.push(localRefMap.get(key)!);
          }
        }

        const canIncludeRef = (ref: PDFRef): boolean => {
          const key = ref.toString();
          if (localRefMap.has(key)) return false;
          const target = context.lookup(ref);
          if (!target) return false;
          if (target instanceof PDFDict) {
            const t = target.get(typeName);
            if (t === catalogName || t === pagesName) return false;
            if (t === pageName && !selectedPageRefSet.has(key)) return false;
          }
          return true;
        };

        const enqueueChildRefs = (node: unknown, isPageDict: boolean): void => {
          if (!node) return;
          if (node instanceof PDFRef) {
            if (canIncludeRef(node)) {
              const assigned = nextObjNum++;
              localRefMap.set(node.toString(), assigned);
              bfsOrder.push({ srcRef: node, newObjNum: assigned });
              queue.push(node);
            }
          } else if (node instanceof PDFDict) {
            for (const [k, v] of node.entries()) {
              if (isPageDict && k === parentName) continue;
              if (k === structTreeRootName || k === pieceInfoName || k === thumbName || k === destsName) continue;
              enqueueChildRefs(v, false);
            }
          } else if (node instanceof PDFArray) {
            const len = node.size();
            for (let i = 0; i < len; i++) {
              enqueueChildRefs(node.get(i), false);
            }
          } else if (node instanceof PDFStream) {
            enqueueChildRefs(node.dict, false);
          }
        };

        let qHead = 0;
        while (qHead < queue.length) {
          const curRef = queue[qHead++];
          const curObj = context.lookup(curRef);
          if (curObj) {
            enqueueChildRefs(curObj, selectedPageRefSet.has(curRef.toString()));
          }
          if (qHead % 500 === 0) await yieldWorker();
        }

        // Remap refs in-place & serialize every reachable object directly into Blob chunks
        const remapRefs = (node: unknown, isPageDict: boolean): void => {
          if (node instanceof PDFDict) {
            if (isPageDict) {
              node.set(parentName, masterPagesRef);
            }
            for (const [k, v] of node.entries()) {
              if (isPageDict && k === parentName) continue;
              if (k === pieceInfoName || k === thumbName || k === structTreeRootName) {
                node.delete(k);
                continue;
              }
              if (v instanceof PDFRef) {
                const mapped = localRefMap.get(v.toString());
                node.set(k, mapped !== undefined ? PDFRef.of(mapped, 0) : PDFNull);
              } else {
                remapRefs(v, false);
              }
            }
          } else if (node instanceof PDFArray) {
            const len = node.size();
            for (let i = 0; i < len; i++) {
              const item = node.get(i);
              if (item instanceof PDFRef) {
                const mapped = localRefMap.get(item.toString());
                node.set(i, mapped !== undefined ? PDFRef.of(mapped, 0) : PDFNull);
              } else {
                remapRefs(item, false);
              }
            }
          } else if (node instanceof PDFStream) {
            remapRefs(node.dict, false);
          }
        };

        for (let i = 0; i < bfsOrder.length; i++) {
          const { srcRef, newObjNum } = bfsOrder[i];
          const obj = context.lookup(srcRef);
          if (!obj) continue;

          remapRefs(obj, selectedPageRefSet.has(srcRef.toString()));

          offsets[newObjNum] = byteCursor;
          writeAscii(`${newObjNum} 0 obj\n`);

          if (obj instanceof PDFRawStream && obj.contents.byteLength >= 128 * 1024) {
            // Zero-copy fast path for heavy image/font streams: write dict + push raw stream directly as Blob!
            obj.dict.set(lengthName, PDFNumber.of(obj.contents.byteLength));
            const dictBytes = new Uint8Array(obj.dict.sizeInBytes());
            obj.dict.copyBytesInto(dictBytes, 0);
            writeBytes(dictBytes);
            writeAscii('\nstream\n');
            writeBytes(obj.contents);
            writeAscii('\nendstream\nendobj\n');
          } else {
            const sz = obj.sizeInBytes();
            const serialized = new Uint8Array(sz);
            obj.copyBytesInto(serialized, 0);
            writeBytes(serialized);
            writeAscii('\nendobj\n');
          }

          if (i > 0 && i % 350 === 0) await yieldWorker();
        }

        if (opts.insertBlankAfterOdd && pageIndices.length % 2 === 1 && fIdx < orderedEntries.length - 1) {
          const blankNum = nextObjNum++;
          offsets[blankNum] = byteCursor;
          writeAscii(
            `${blankNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${lastPageDim.width.toFixed(2)} ${lastPageDim.height.toFixed(2)}] >>\nendobj\n`
          );
          allPageObjNums.push(blankNum);
        }

        mergedFileCount++;
      };

      for (let fIdx = 0; fIdx < orderedEntries.length; fIdx++) {
        await streamOneFile(orderedEntries[fIdx], fIdx);
        // Yield between files so V8 immediately garbage collects the finished file's ArrayBuffer & AST!
        await yieldWorker();
      }

      if (allPageObjNums.length === 0) {
        throw new Error('No valid PDF pages found in the selected files.');
      }

      postProgress(id, 92, 'Writing final PDF cross-reference table...');

      // Emit Master /Catalog (1 0 obj)
      offsets[1] = byteCursor;
      writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

      // Emit Master /Pages (2 0 obj)
      offsets[2] = byteCursor;
      writeAscii(`2 0 obj\n<< /Type /Pages /Kids [${allPageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${allPageObjNums.length} >>\nendobj\n`);

      // Optional /Info dictionary for Title / Author (encoded safely as UTF-16BE hex string so Unicode works too!)
      let infoObjNum = 0;
      const cleanTitle = (opts.outputTitle || '').trim();
      const cleanAuthor = (opts.outputAuthor || '').trim();
      if (cleanTitle || cleanAuthor) {
        const toPdfHexUtf16 = (str: string): string => {
          let hex = 'FEFF';
          for (let ci = 0; ci < str.length; ci++) {
            hex += str.charCodeAt(ci).toString(16).toUpperCase().padStart(4, '0');
          }
          return `<${hex}>`;
        };
        const infoParts: string[] = [];
        if (cleanTitle) infoParts.push(`/Title ${toPdfHexUtf16(cleanTitle)}`);
        if (cleanAuthor) infoParts.push(`/Author ${toPdfHexUtf16(cleanAuthor)}`);
        infoObjNum = nextObjNum++;
        offsets[infoObjNum] = byteCursor;
        writeAscii(`${infoObjNum} 0 obj\n<< ${infoParts.join(' ')} >>\nendobj\n`);
      }

      // Emit ISO 32000-1 standard xref table + trailer
      const xrefStart = byteCursor;
      writeAscii(`xref\n0 ${nextObjNum}\n0000000000 65535 f \n`);
      const XREF_BATCH = 2000;
      for (let start = 1; start < nextObjNum; start += XREF_BATCH) {
        const end = Math.min(nextObjNum, start + XREF_BATCH);
        let lines = '';
        for (let n = start; n < end; n++) {
          const off = offsets[n] || 0;
          lines += `${String(off).padStart(10, '0')} 00000 n \n`;
        }
        writeAscii(lines);
      }

      const infoTrailer = infoObjNum > 0 ? ` /Info ${infoObjNum} 0 R` : '';
      writeAscii(`trailer\n<< /Size ${nextObjNum} /Root 1 0 R${infoTrailer} >>\nstartxref\n${xrefStart}\n%%EOF\n`);
      flushStage();

      const mergedBlob = new Blob(blobParts, { type: 'application/pdf' });
      self.postMessage({
        id,
        type: 'success',
        data: {
          blob: mergedBlob,
          totalPages: allPageObjNums.length,
          mergedFileCount,
        },
      } satisfies HeavyPdfWorkerResponse);
      return;
    }

    throw new Error(`Unsupported heavy PDF worker job.`);
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Heavy PDF worker execution failed.',
    } satisfies HeavyPdfWorkerResponse);
  }
};
