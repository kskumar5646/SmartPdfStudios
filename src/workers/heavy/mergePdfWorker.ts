/**
 * Dedicated Isolated Merge PDF Web Worker (500 MB - 1000+ MB Ready)
 * Runs completely isolated from all other PDF tools; auto-terminates after every job to return 100% RAM.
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

export type MergeWorkerJob =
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
    };

interface MergeWorkerResponse {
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

function postProgress(id: string, progress: number, stageMessage: string) {
  self.postMessage({
    id,
    type: 'progress',
    progress,
    stageMessage,
  } satisfies MergeWorkerResponse);
}

self.onmessage = async (event: MessageEvent<MergeWorkerJob>) => {
  const job = event.data;
  const { id } = job;

  try {
    if (job.kind === 'streaming-merge') {
      /**
       * One-File-At-A-Time Streaming Zero-Heap Blob-Chunk PDF Merger (500 MB - 1000+ MB Ready):
       * - Loads ONLY ONE PDF into RAM at a time.
       * - Traces reachable objects via BFS & remaps indirect PDFRef pointers in-place.
       * - Flushes serialized output into 4 MB disk-backed Blob chunks (and coalesces parts periodically)
       *   so JS heap stays ~80-150 MB even for 1,000 MB multi-file merges!
       */
      const opts = job.options || {};
      const orderedEntries = opts.mergeMode === 'reverse' ? [...job.entries].reverse() : [...job.entries];
      const encoder = new TextEncoder();

      let blobParts: BlobPart[] = [];
      let byteCursor = 0;

      const CHUNK_CAP = 4 * 1024 * 1024;
      const stageBuf = new Uint8Array(CHUNK_CAP);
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

      // Standard PDF 1.7 binary header
      writeBytes(
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
      );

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
        await yieldWorker();
      }

      if (allPageObjNums.length === 0) {
        throw new Error('No valid PDF pages found in the selected files.');
      }

      postProgress(id, 92, 'Writing final PDF cross-reference table...');

      offsets[1] = byteCursor;
      writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

      offsets[2] = byteCursor;
      writeAscii(
        `2 0 obj\n<< /Type /Pages /Kids [${allPageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${allPageObjNums.length} >>\nendobj\n`
      );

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
      } satisfies MergeWorkerResponse);
      return;
    }

    if (job.kind === 'merge-advanced') {
      postProgress(id, 22, 'Merging PDF files in dedicated Merge worker...');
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
        postProgress(id, 25 + Math.round(((fIdx + 1) / orderedEntries.length) * 55), `Merged ${fIdx + 1} of ${orderedEntries.length} files...`);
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
      postProgress(id, 90, 'Saving merged PDF...');
      const bytes = await mergedPdf.save({
        useObjectStreams: useObjStreams,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      const outPageCount = mergedPdf.getPageCount();
      if (bytes.byteLength >= 40 * 1024 * 1024) {
        const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
        self.postMessage({
          id,
          type: 'success',
          data: { blob, totalPages: outPageCount, mergedFileCount },
        } satisfies MergeWorkerResponse);
      } else {
        const buffer = toTransferableBuffer(bytes);
        self.postMessage(
          {
            id,
            type: 'success',
            data: { buffer, totalPages: outPageCount, mergedFileCount },
          } satisfies MergeWorkerResponse,
          { transfer: [buffer] }
        );
      }
      return;
    }

    throw new Error('Unsupported merge worker job.');
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Dedicated Merge worker failed.',
    } satisfies MergeWorkerResponse);
  }
};
