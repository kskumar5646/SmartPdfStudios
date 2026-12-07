/**
 * Dedicated Isolated Split PDF Web Worker (Non-Mutating Streaming BFS Blob Splitter + Zero-Copy STORE ZIP)
 * Auto-terminates after every split job so 0 MB stays pinned in browser RAM.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib';
import { StreamingStoreZipBuilder } from '../../utilities/processors/heavyEngines/heavyStreamUtils';

export interface SplitWorkerJob {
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

interface SplitWorkerResponse {
  id: string;
  type: 'progress' | 'success' | 'error';
  progress?: number;
  stageMessage?: string;
  data?: unknown;
  error?: string;
}

const yieldWorker = () => new Promise<void>((r) => setTimeout(r, 0));

function postProgress(id: string, progress: number, stageMessage: string) {
  self.postMessage({
    id,
    type: 'progress',
    progress,
    stageMessage,
  } satisfies SplitWorkerResponse);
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

/**
 * Non-Mutating Zero-Copy Streaming BFS Page Extractor directly into 4 MB disk-backed Blob chunks.
 * Leaves `sourcePdf` 100% unmodified so it can safely extract unlimited parts across all 5 split modes
 * without pdf-lib's copyPages() + save() double-RAM explosion!
 */
async function streamExtractPagesToBlob(
  sourcePdf: PDFDocument,
  objToRef: Map<unknown, PDFRef>,
  selectedPages1Based: number[],
  progressOpts?: { id: string; basePct: number; spanPct: number }
): Promise<Blob> {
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
    if (stagePos + len > CHUNK_CAP) flushStage();
    stageBuf.set(bytes, stagePos);
    stagePos += len;
  };

  const writeAscii = (text: string) => writeBytes(encoder.encode(text));

  writeBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const context = sourcePdf.context;
  const selectedPageRefs: PDFRef[] = [];
  const selectedPageRefSet = new Set<string>();
  const pageInheritedExtras = new Map<string, Array<[PDFName, PDFObject]>>();

  for (const pNum of selectedPages1Based) {
    const pg = sourcePdf.getPage(pNum - 1);
    const leaf = pg.node;
    const pRef = objToRef.get(leaf);
    if (!pRef) continue;
    const pKey = pRef.toString();

    if (!pageInheritedExtras.has(pKey)) {
      const extras: Array<[PDFName, PDFObject]> = [];
      for (const attrKey of inheritableKeys) {
        if (!leaf.get(attrKey)) {
          const inherited = leaf.getInheritableAttribute(attrKey);
          if (inherited) extras.push([attrKey, inherited]);
        }
      }
      pageInheritedExtras.set(pKey, extras);
    }

    selectedPageRefs.push(pRef);
    selectedPageRefSet.add(pKey);
  }

  const offsets: number[] = [0, 0, 0];
  const allPageObjNums: number[] = [];
  const localRefMap = new Map<string, number>();
  const bfsOrder: Array<{ srcRef: PDFRef; newObjNum: number }> = [];
  const queue: PDFRef[] = [];
  let nextObjNum = 3;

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

  const enqueueChildRefs = (node: unknown, isPageDict: boolean, pageRefKey?: string): void => {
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
        if (isPageDict && (k === parentName || k === structParentsName)) continue;
        if (k === structTreeRootName || k === pieceInfoName || k === thumbName || k === destsName) continue;
        enqueueChildRefs(v, false);
      }
      if (isPageDict && pageRefKey) {
        const extras = pageInheritedExtras.get(pageRefKey);
        if (extras) {
          for (const [, v] of extras) enqueueChildRefs(v, false);
        }
      }
    } else if (node instanceof PDFArray) {
      const len = node.size();
      for (let i = 0; i < len; i++) enqueueChildRefs(node.get(i), false);
    } else if (node instanceof PDFStream) {
      enqueueChildRefs(node.dict, false);
    }
  };

  let qHead = 0;
  while (qHead < queue.length) {
    const curRef = queue[qHead++];
    const curKey = curRef.toString();
    const curObj = context.lookup(curRef);
    if (curObj) {
      const isPg = selectedPageRefSet.has(curKey);
      enqueueChildRefs(curObj, isPg, isPg ? curKey : undefined);
    }
    if (qHead % 500 === 0) await yieldWorker();
  }

  const writePrimitive = (obj: PDFObject) => {
    const sz = obj.sizeInBytes();
    const buf = new Uint8Array(sz);
    obj.copyBytesInto(buf, 0);
    writeBytes(buf);
  };

  const writeDictWithRemap = (
    dict: PDFDict,
    isPageDict: boolean,
    pageRefKey?: string,
    overrideLength?: number
  ) => {
    writeAscii('<<\n');
    if (isPageDict) {
      writeAscii('/Parent 2 0 R\n');
    }
    let wroteLength = false;
    for (const [k, v] of dict.entries()) {
      if (isPageDict && (k === parentName || k === structParentsName)) continue;
      if (k === pieceInfoName || k === thumbName || k === structTreeRootName || k === destsName) continue;
      if (overrideLength !== undefined && k === lengthName) {
        writeAscii(`/Length ${overrideLength}\n`);
        wroteLength = true;
        continue;
      }
      writePrimitive(k);
      writeAscii(' ');
      writeNodeWithRemap(v);
      writeAscii('\n');
    }
    if (isPageDict && pageRefKey) {
      const extras = pageInheritedExtras.get(pageRefKey);
      if (extras) {
        for (const [ek, ev] of extras) {
          writePrimitive(ek);
          writeAscii(' ');
          writeNodeWithRemap(ev);
          writeAscii('\n');
        }
      }
    }
    if (overrideLength !== undefined && !wroteLength) {
      writeAscii(`/Length ${overrideLength}\n`);
    }
    writeAscii('>>');
  };

  const writeNodeWithRemap = (node: unknown): void => {
    if (!node) {
      writeAscii('null');
      return;
    }
    if (node instanceof PDFRef) {
      const mapped = localRefMap.get(node.toString());
      writeAscii(mapped !== undefined ? `${mapped} 0 R` : 'null');
      return;
    }
    if (node instanceof PDFDict) {
      writeDictWithRemap(node, false);
      return;
    }
    if (node instanceof PDFArray) {
      writeAscii('[ ');
      const len = node.size();
      for (let i = 0; i < len; i++) {
        writeNodeWithRemap(node.get(i));
        writeAscii(' ');
      }
      writeAscii(']');
      return;
    }
    writePrimitive(node as PDFObject);
  };

  for (let i = 0; i < bfsOrder.length; i++) {
    const { srcRef, newObjNum } = bfsOrder[i];
    const obj = context.lookup(srcRef);
    if (!obj) continue;
    const srcKey = srcRef.toString();
    const isPage = selectedPageRefSet.has(srcKey);

    offsets[newObjNum] = byteCursor;
    writeAscii(`${newObjNum} 0 obj\n`);

    if (obj instanceof PDFRawStream) {
      writeDictWithRemap(obj.dict, false, undefined, obj.contents.byteLength);
      writeAscii('\nstream\n');
      writeBytes(obj.contents);
      writeAscii('\nendstream\nendobj\n');
    } else if (obj instanceof PDFStream) {
      const streamBytes = obj.getContents();
      writeDictWithRemap(obj.dict, false, undefined, streamBytes.byteLength);
      writeAscii('\nstream\n');
      writeBytes(streamBytes);
      writeAscii('\nendstream\nendobj\n');
    } else if (obj instanceof PDFDict) {
      writeDictWithRemap(obj, isPage, isPage ? srcKey : undefined);
      writeAscii('\nendobj\n');
    } else {
      writeNodeWithRemap(obj);
      writeAscii('\nendobj\n');
    }

    if (i > 0 && i % 350 === 0) {
      if (progressOpts) {
        const pct = Math.min(
          94,
          progressOpts.basePct + Math.round((i / Math.max(1, bfsOrder.length)) * progressOpts.spanPct)
        );
        postProgress(
          progressOpts.id,
          pct,
          `Streaming split PDF objects (${Math.round((i / Math.max(1, bfsOrder.length)) * 100)}%)...`
        );
      }
      await yieldWorker();
    }
  }

  offsets[1] = byteCursor;
  writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = byteCursor;
  writeAscii(
    `2 0 obj\n<< /Type /Pages /Kids [${allPageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${allPageObjNums.length} >>\nendobj\n`
  );

  const xrefStart = byteCursor;
  writeAscii(`xref\n0 ${nextObjNum}\n0000000000 65535 f \n`);
  for (let start = 1; start < nextObjNum; start += 2000) {
    const end = Math.min(nextObjNum, start + 2000);
    let lines = '';
    for (let n = start; n < end; n++) {
      lines += `${String(offsets[n] || 0).padStart(10, '0')} 00000 n \n`;
    }
    writeAscii(lines);
  }
  writeAscii(`trailer\n<< /Size ${nextObjNum} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  flushStage();

  return new Blob(blobParts, { type: 'application/pdf' });
}

self.onmessage = async (event: MessageEvent<SplitWorkerJob>) => {
  const job = event.data;
  const { id } = job;

  try {
    postProgress(id, 12, 'Loading PDF structure in dedicated Split worker...');
    let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
    const sourcePdf = await PDFDocument.load(fileBytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
    });
    fileBytes = null;

    const totalPages = sourcePdf.getPageCount();
    const opts = job.options;
    const cleanPrefix = (opts.prefix || 'split').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'split';

    // Build reverse lookup map ONCE (reused safely across all parts because streamExtractPagesToBlob is non-mutating!)
    const objToRef = new Map<unknown, PDFRef>();
    for (const [r, o] of sourcePdf.context.enumerateIndirectObjects()) {
      objToRef.set(o, r);
    }

    if (opts.mode === 'range') {
      let selectedPages = parseOrderedPagesInput(opts.rangeInput, totalPages);
      if (selectedPages.length === 0) {
        throw new Error(`No valid page numbers found (document has ${totalPages} pages).`);
      }
      if (opts.reverseOrder) selectedPages = [...selectedPages].reverse();

      // Use Zero-Heap Streaming BFS Blob Extraction for medium/heavy files (> 15 MB)
      if (job.file.size > 15 * 1024 * 1024) {
        postProgress(id, 26, `Streaming ${selectedPages.length} extracted page(s) directly to Blob...`);
        const blob = await streamExtractPagesToBlob(sourcePdf, objToRef, selectedPages, {
          id,
          basePct: 28,
          spanPct: 64,
        });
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
        } satisfies SplitWorkerResponse);
        return;
      }

      const useObjectStreams = opts.compressOutput !== false;
      const splitDoc = await PDFDocument.create();
      const zeroIndices = selectedPages.map((p) => p - 1);
      for (let i = 0; i < zeroIndices.length; i += 25) {
        const copied = await splitDoc.copyPages(sourcePdf, zeroIndices.slice(i, i + 25));
        copied.forEach((p) => splitDoc.addPage(p));
        postProgress(
          id,
          30 + Math.round(((i + 25) / zeroIndices.length) * 55),
          `Splitting pages (${Math.min(i + 25, zeroIndices.length)}/${zeroIndices.length})...`
        );
        await yieldWorker();
      }
      const outBytes = await splitDoc.save({ useObjectStreams, addDefaultPage: false, updateFieldAppearances: false });
      const blob = new Blob([outBytes as unknown as BlobPart], { type: 'application/pdf' });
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
      } satisfies SplitWorkerResponse);
      return;
    }

    // Multi-part ZIP modes: Build task list first, then stream each part non-destructively into disk-backed STORE ZIP!
    const partsToBuild: Array<{ name: string; pages: number[] }> = [];

    if (opts.mode === 'odd-even') {
      const scopePages = parsePageRangeList(opts.rangeInput, totalPages);
      const ordered = opts.reverseOrder ? [...scopePages].reverse() : scopePages;
      const oddPages = ordered.filter((p) => p % 2 === 1);
      const evenPages = ordered.filter((p) => p % 2 === 0);
      if (oddPages.length > 0) partsToBuild.push({ name: `${cleanPrefix}_odd_pages.pdf`, pages: oddPages });
      if (evenPages.length > 0) partsToBuild.push({ name: `${cleanPrefix}_even_pages.pdf`, pages: evenPages });
    } else if (opts.mode === 'every-page') {
      let pages = parsePageRangeList(opts.rangeInput, totalPages);
      if (opts.reverseOrder) pages = [...pages].reverse();
      const padWidth = Math.max(2, String(totalPages).length);
      for (const pNum of pages) {
        partsToBuild.push({
          name: `${cleanPrefix}_page_${String(pNum).padStart(padWidth, '0')}.pdf`,
          pages: [pNum],
        });
      }
    } else if (opts.mode === 'fixed-chunks') {
      const chunk = Math.max(1, Math.min(totalPages, Math.round(opts.chunkSize || 2)));
      let pages = parsePageRangeList(opts.rangeInput, totalPages);
      if (opts.reverseOrder) pages = [...pages].reverse();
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
      const tokens = (opts.rangeInput || `1-${totalPages}`)
        .split(/[;,]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const groups = tokens.length > 0 ? tokens : [`1-${totalPages}`];
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        let groupPages = parseOrderedPagesInput(groups[gIdx], totalPages);
        if (groupPages.length === 0) continue;
        if (opts.reverseOrder) groupPages = [...groupPages].reverse();
        const safeLabel = groups[gIdx].replace(/[^a-zA-Z0-9_-]+/g, '_');
        partsToBuild.push({
          name: `${cleanPrefix}_section_${gIdx + 1}_(${safeLabel}).pdf`,
          pages: groupPages,
        });
      }
      if (partsToBuild.length === 0) {
        throw new Error(`No valid page ranges found in "${opts.rangeInput || ''}".`);
      }
    }

    const zipBuilder = new StreamingStoreZipBuilder();
    let totalPagesExtracted = 0;

    for (let i = 0; i < partsToBuild.length; i++) {
      const part = partsToBuild[i];
      const partBlob = await streamExtractPagesToBlob(sourcePdf, objToRef, part.pages);
      await zipBuilder.addFile(part.name, partBlob);
      totalPagesExtracted += part.pages.length;

      if ((i + 1) % 2 === 0 || i === partsToBuild.length - 1) {
        postProgress(
          id,
          24 + Math.round(((i + 1) / Math.max(1, partsToBuild.length)) * 68),
          `Streaming split file ${i + 1} of ${partsToBuild.length}...`
        );
        await yieldWorker();
      }
    }

    postProgress(id, 95, 'Finalizing zero-copy ZIP archive...');
    const zipBlob = zipBuilder.finish('application/zip');
    self.postMessage({
      id,
      type: 'success',
      data: {
        blob: zipBlob,
        isZip: true,
        outputCount: partsToBuild.length,
        totalPagesExtracted,
        ext: 'zip',
      },
    } satisfies SplitWorkerResponse);
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Dedicated Split worker failed.',
    } satisfies SplitWorkerResponse);
  }
};
