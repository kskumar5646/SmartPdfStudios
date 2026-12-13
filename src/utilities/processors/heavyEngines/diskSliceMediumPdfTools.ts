/**
 * Disk-Sliced Incremental PDF Engines for 60 MB – 650 MB Files (Point #5 Tools)
 *
 * Keeps browser RAM under ~25–90 MB for 500–600 MB PDFs by reading only XRef/page dicts
 * via 64 KB file.slice() and appending a compact ISO 32000-1 incremental update onto a
 * zero-copy composite Blob (`new Blob([file.slice(0, file.size), tailBytes])`).
 *
 * Covers:
 * - Header & Footer (`headerFooterDiskSlicedEngine`)
 * - Annotate PDF (`annotatePdfDiskSlicedEngine`)
 * - Edit PDF (`editPdfDiskSlicedEngine`)
 * - PDF to PDF/A (`pdfToPdfADiskSlicedEngine`)
 * - Form Filler (`formFillerDiskSlicedEngine`)
 * - Flatten PDF — Forms / Annotations (`flattenFormsDiskSlicedEngine`)
 * - Redact PDF (`redactPdfDiskSlicedEngine` with streaming PDF.js RangeTransport + split-span matching)
 */

import {
  getPdfJs,
  openPdfJsDocumentFromFile,
  cleanupPdfJsPage,
  registerBlobStreamDescriptor,
  yieldToMain,
} from '../shared';
import { parseOrderedPagesInput } from './pdfHeavyShared';
import {
  bytesToLatin1,
  DiskSliceEncryptedPdfError,
  getOrIndexDiskDocument,
  parsePdfValue,
  PdfDiskDocument,
  PdfVal,
  readTokenBounds,
} from './diskSlicePdfSplitter';
import { createYieldController, OpfsDiskStreamWriter } from './opfsDiskStreamWriter';

const ASCII_ENCODER = new TextEncoder();

// =========================================================================
// Shared Low-Level PDF Helpers (Dict Editing, Incremental Update, Geometry)
// =========================================================================

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.abs(n) < 1e-6 ? 0 : Number(n.toFixed(4));
  return String(rounded);
}

function escapePdfLiteralString(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const ch = text[i];
    if (ch === '\\') out += '\\\\';
    else if (ch === '(') out += '\\(';
    else if (ch === ')') out += '\\)';
    else if (code >= 32 && code <= 126) out += ch;
    else if (code === 0x2013 || code === 0x2014) out += '-';
    else if (code === 0x2018 || code === 0x2019) out += "'";
    else if (code === 0x201c || code === 0x201d) out += '"';
    else if (code === 0x2022) out += '*';
    else out += ' ';
  }
  return out;
}

function escapeXmlChars(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function measureApproxFontWidth(text: string, fontSize: number, family: 'sans' | 'serif' | 'mono' = 'sans'): number {
  if (family === 'mono') return text.length * fontSize * 0.6;
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch >= '0' && ch <= '9') units += 556;
    else if (ch === ' ') units += 278;
    else if (ch === '-' || ch === '\u2013' || ch === '/') units += 310;
    else if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '.' || ch === ',' || ch === ':') units += 260;
    else if (ch === 'f' || ch === 't' || ch === 'r' || ch === 'j') units += 333;
    else if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') units += 820;
    else if (ch >= 'A' && ch <= 'Z') units += 670;
    else units += 540;
  }
  return (units / 1000) * fontSize;
}

function parseHexToPdfRgb(hex?: string, fallback: [number, number, number] = [0.12, 0.16, 0.23]): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  if (!clean) return fallback;
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return fallback;
  }
  return [r / 255, g / 255, b / 255];
}

function editTopLevelPdfDict(
  dictBytes: Uint8Array,
  replacements: Map<string, string | null>
): Uint8Array {
  const outChunks: Uint8Array[] = [];
  const pushAscii = (s: string) => outChunks.push(ASCII_ENCODER.encode(s));
  const seenKeys = new Set<string>();

  const stack: Array<{ kind: 'dict' | 'array'; expectKey: boolean }> = [];
  let copyCursor = 0;
  let pos = 0;
  let activeReplaceKey: string | null = null;
  let activeReplaceVal: string | null = null;
  let replaceDepth = 0;
  let keyStartForRemoval = -1;
  let topDictCloseStart = -1;

  const flushUpTo = (idx: number) => {
    if (idx > copyCursor) outChunks.push(dictBytes.subarray(copyCursor, idx));
  };

  while (pos < dictBytes.length) {
    const tok = readTokenBounds(dictBytes, pos);
    if (!tok) break;
    pos = tok.end;

    // Skipping nested value belonging to a replaced/deleted top-level key
    if (activeReplaceKey !== null && replaceDepth > 0 && stack.length > replaceDepth) {
      if (tok.kind === '<<') stack.push({ kind: 'dict', expectKey: true });
      else if (tok.kind === '[') stack.push({ kind: 'array', expectKey: false });
      else if (tok.kind === '>>' || tok.kind === ']') {
        stack.pop();
        if (stack.length === replaceDepth) {
          if (activeReplaceVal !== null) {
            pushAscii(` ${activeReplaceVal} `);
          } else {
            pushAscii(' ');
          }
          copyCursor = tok.end;
          activeReplaceKey = null;
          activeReplaceVal = null;
          replaceDepth = 0;
          keyStartForRemoval = -1;
          if (stack.length > 0 && stack[stack.length - 1].kind === 'dict') {
            stack[stack.length - 1].expectKey = true;
          }
        }
      }
      continue;
    }

    const top = stack.length > 0 ? stack[stack.length - 1] : null;

    if (tok.kind === '<<') {
      if (activeReplaceKey !== null && stack.length === replaceDepth) {
        flushUpTo(activeReplaceVal === null && keyStartForRemoval >= 0 ? keyStartForRemoval : tok.start);
        stack.push({ kind: 'dict', expectKey: true });
        continue;
      }
      stack.push({ kind: 'dict', expectKey: true });
      continue;
    }

    if (tok.kind === '>>') {
      if (stack.length === 1 && stack[0].kind === 'dict') {
        topDictCloseStart = tok.start;
      }
      if (stack.length > 0) stack.pop();
      if (stack.length > 0 && stack[stack.length - 1].kind === 'dict') {
        stack[stack.length - 1].expectKey = true;
      }
      continue;
    }

    if (tok.kind === '[') {
      if (activeReplaceKey !== null && stack.length === replaceDepth) {
        flushUpTo(activeReplaceVal === null && keyStartForRemoval >= 0 ? keyStartForRemoval : tok.start);
        stack.push({ kind: 'array', expectKey: false });
        continue;
      }
      stack.push({ kind: 'array', expectKey: false });
      continue;
    }

    if (tok.kind === ']') {
      if (stack.length > 0) stack.pop();
      if (stack.length > 0 && stack[stack.length - 1].kind === 'dict') {
        stack[stack.length - 1].expectKey = true;
      }
      continue;
    }

    if (top && top.kind === 'dict' && top.expectKey) {
      top.expectKey = false;
      if (tok.kind === 'name' && stack.length === 1) {
        const keyName = bytesToLatin1(dictBytes, tok.start + 1, tok.end);
        seenKeys.add(keyName);
        if (replacements.has(keyName)) {
          activeReplaceKey = keyName;
          activeReplaceVal = replacements.get(keyName) ?? null;
          replaceDepth = 1;
          keyStartForRemoval = tok.start;
        }
      }
      continue;
    }

    // Primitive value or indirect ref `N G R`
    let tokenEnd = tok.end;
    if (tok.kind === 'word') {
      const w1 = bytesToLatin1(dictBytes, tok.start, tok.end);
      if (/^[+-]?\d+$/.test(w1)) {
        const t2 = readTokenBounds(dictBytes, pos);
        if (t2 && t2.kind === 'word' && /^[+-]?\d+$/.test(bytesToLatin1(dictBytes, t2.start, t2.end))) {
          const t3 = readTokenBounds(dictBytes, t2.end);
          if (t3 && t3.kind === 'word' && t3.end - t3.start === 1 && dictBytes[t3.start] === 0x52) {
            tokenEnd = t3.end;
            pos = t3.end;
          }
        }
      }
    }

    if (activeReplaceKey !== null && stack.length === replaceDepth) {
      if (activeReplaceVal === null && keyStartForRemoval >= 0) {
        flushUpTo(keyStartForRemoval);
        pushAscii(' ');
      } else {
        flushUpTo(tok.start);
        pushAscii(` ${activeReplaceVal!} `);
      }
      copyCursor = tokenEnd;
      activeReplaceKey = null;
      activeReplaceVal = null;
      replaceDepth = 0;
      keyStartForRemoval = -1;
    }

    if (top && top.kind === 'dict') {
      top.expectKey = true;
    }
  }

  // Insert any missing keys right before top-level `>>`
  const missingParts: string[] = [];
  for (const [k, v] of replacements.entries()) {
    if (!seenKeys.has(k) && v !== null) {
      missingParts.push(` /${k} ${v} `);
    }
  }

  if (missingParts.length > 0 && topDictCloseStart >= copyCursor) {
    flushUpTo(topDictCloseStart);
    pushAscii(missingParts.join(''));
    outChunks.push(dictBytes.subarray(topDictCloseStart));
  } else {
    flushUpTo(dictBytes.length);
  }

  let total = 0;
  for (const c of outChunks) total += c.byteLength;
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of outChunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return merged;
}

class IncrementalPdfAppender {
  private chunks: Uint8Array[] = [];
  private relCursor = 0;
  private baseFileOffset: number;
  private entries = new Map<number, { offset: number; gen: number }>();
  public nextObjId: number;

  constructor(doc: PdfDiskDocument) {
    this.nextObjId = Math.max(doc.maxObjNum + 1, 1);
    const lead = ASCII_ENCODER.encode('\n');
    this.chunks.push(lead);
    this.baseFileOffset = doc.file.size - doc.pdfHeaderOffset;
    this.relCursor = lead.byteLength;
  }

  private writeBytes(b: Uint8Array) {
    if (b.byteLength === 0) return;
    this.chunks.push(b);
    this.relCursor += b.byteLength;
  }

  private writeAscii(s: string) {
    this.writeBytes(ASCII_ENCODER.encode(s));
  }

  writePlainObject(objNum: number, body: Uint8Array | string, gen = 0): number {
    this.entries.set(objNum, { offset: this.baseFileOffset + this.relCursor, gen });
    this.writeAscii(`${objNum} ${gen} obj\n`);
    if (typeof body === 'string') this.writeAscii(body);
    else this.writeBytes(body);
    this.writeAscii('\nendobj\n');
    if (objNum >= this.nextObjId) this.nextObjId = objNum + 1;
    return objNum;
  }

  writeStreamObject(objNum: number, dictHeaderWithoutClosing: string, streamBytes: Uint8Array, gen = 0): number {
    this.entries.set(objNum, { offset: this.baseFileOffset + this.relCursor, gen });
    this.writeAscii(`${objNum} ${gen} obj\n${dictHeaderWithoutClosing} /Length ${streamBytes.byteLength} >>\nstream\n`);
    this.writeBytes(streamBytes);
    this.writeAscii('\nendstream\nendobj\n');
    if (objNum >= this.nextObjId) this.nextObjId = objNum + 1;
    return objNum;
  }

  allocObjId(): number {
    return this.nextObjId++;
  }

  buildTailBytes(doc: PdfDiskDocument, infoObjNumOverride?: number | null): Uint8Array {
    const effectiveInfoObjNum =
      infoObjNumOverride === undefined ? doc.infoObjNum : infoObjNumOverride === null ? 0 : infoObjNumOverride;
    const infoPart = effectiveInfoObjNum > 0 ? ` /Info ${effectiveInfoObjNum} 0 R` : '';
    const idPart = doc.trailerIdRaw ? ` /ID ${bytesToLatin1(doc.trailerIdRaw, 0, doc.trailerIdRaw.length)}` : '';

    if (doc.lastXRefWasStream) {
      const xrefObjId = this.allocObjId();
      const xrefOffset = this.baseFileOffset + this.relCursor;
      this.entries.set(xrefObjId, { offset: xrefOffset, gen: 0 });
      const totalSize = Math.max(this.nextObjId, doc.maxObjNum + 1);

      const sortedNums = Array.from(this.entries.keys()).sort((a, b) => a - b);
      const subsections: Array<{ start: number; count: number; nums: number[] }> = [];
      for (const n of sortedNums) {
        const last = subsections[subsections.length - 1];
        if (last && last.start + last.count === n) {
          last.count++;
          last.nums.push(n);
        } else {
          subsections.push({ start: n, count: 1, nums: [n] });
        }
      }

      const bin = new Uint8Array(sortedNums.length * 11);
      const dv = new DataView(bin.buffer);
      let pos = 0;
      for (const sub of subsections) {
        for (const n of sub.nums) {
          const e = this.entries.get(n)!;
          bin[pos] = 1;
          dv.setBigUint64(pos + 1, BigInt(Math.floor(e.offset)), false);
          dv.setUint16(pos + 9, e.gen & 0xffff, false);
          pos += 11;
        }
      }

      const indexStr = subsections.map((s) => `${s.start} ${s.count}`).join(' ');
      this.writeAscii(
        `${xrefObjId} 0 obj\n<< /Type /XRef /Size ${totalSize} /W [1 8 2] /Index [${indexStr}] /Root ${doc.rootObjNum} 0 R${infoPart}${idPart} /Prev ${doc.lastStartXRefOffset} /Length ${bin.byteLength} >>\nstream\n`
      );
      this.writeBytes(bin);
      this.writeAscii(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`);
    } else {
      const xrefOffset = this.baseFileOffset + this.relCursor;
      const totalSize = Math.max(this.nextObjId, doc.maxObjNum + 1);
      const sortedNums = Array.from(this.entries.keys()).sort((a, b) => a - b);
      const subsections: Array<{ start: number; count: number; nums: number[] }> = [];
      for (const n of sortedNums) {
        const last = subsections[subsections.length - 1];
        if (last && last.start + last.count === n) {
          last.count++;
          last.nums.push(n);
        } else {
          subsections.push({ start: n, count: 1, nums: [n] });
        }
      }

      this.writeAscii('xref\n');
      for (const sub of subsections) {
        this.writeAscii(`${sub.start} ${sub.count}\n`);
        let block = '';
        for (const n of sub.nums) {
          const e = this.entries.get(n)!;
          block += `${String(Math.floor(e.offset)).padStart(10, '0')} ${String(e.gen).padStart(5, '0')} n \n`;
        }
        this.writeAscii(block);
      }

      this.writeAscii(
        `trailer\n<< /Size ${totalSize} /Root ${doc.rootObjNum} 0 R${infoPart}${idPart} /Prev ${doc.lastStartXRefOffset} >>\nstartxref\n${xrefOffset}\n%%EOF\n`
      );
    }

    let totalLen = 0;
    for (const c of this.chunks) totalLen += c.byteLength;
    const merged = new Uint8Array(totalLen);
    let writeOff = 0;
    for (const c of this.chunks) {
      merged.set(c, writeOff);
      writeOff += c.byteLength;
    }
    return merged;
  }
}

async function assembleIncrementalPdfBlob(
  file: File,
  tailBytes: Uint8Array,
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  const totalBytes = file.size + tailBytes.byteLength;
  if (file.size <= 24 * 1024 * 1024) {
    const ab = await file.arrayBuffer();
    return tailBytes.byteLength > 0
      ? new Blob([ab, tailBytes as unknown as BlobPart], { type: 'application/pdf' })
      : new Blob([ab], { type: 'application/pdf' });
  }

  onProgress?.(94, 'Writing self-contained PDF to browser storage...');
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: totalBytes,
    allowZeroCopyFallback: true,
    useSyncWorker: false,
  });
  try {
    await writer.writeFileSlice(file, 0, file.size, (written, total) => {
      const pct = Math.min(98, 94 + Math.round((written / Math.max(1, total)) * 4));
      onProgress?.(pct, 'Finalizing self-contained PDF output...');
    });
    if (tailBytes.byteLength > 0) {
      await writer.writeBytes(tailBytes);
    }
    const finalized = await writer.finish('application/pdf');
    if (finalized && finalized.size === totalBytes) {
      return finalized;
    }
  } catch {
    await writer.abort().catch(() => {});
  }

  // Last-resort fallback if browser OPFS storage is unavailable/full
  onProgress?.(96, 'Finalizing incremental PDF...');
  const baseSlice = file.slice(0, file.size, 'application/pdf');
  if (tailBytes.byteLength === 0) {
    return baseSlice;
  }
  const tailBlob = new Blob([tailBytes as unknown as BlobPart], { type: 'application/pdf' });
  const composite = new Blob([baseSlice, tailBlob], { type: 'application/pdf' });
  registerBlobStreamDescriptor(composite, {
    dirName: '',
    storedInBrowserOpfs: false,
    totalSize: baseSlice.size + tailBlob.size,
    mimeType: 'application/pdf',
    segments: [
      { kind: 'blob', blob: baseSlice, size: baseSlice.size },
      { kind: 'blob', blob: tailBlob, size: tailBlob.size },
    ],
  });
  return composite;
}

async function resolveNumericArray(doc: PdfDiskDocument, val: PdfVal | undefined): Promise<number[] | null> {
  if (!val) return null;
  let target: PdfVal = val;
  if (typeof target === 'object' && target !== null && target.type === 'ref') {
    const obj = await doc.readObject(target.num);
    if (!obj || obj.kind !== 'plain') return null;
    target = obj.value;
  }
  if (typeof target === 'object' && target !== null && target.type === 'array') {
    const nums = target.items.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    return nums.length >= 4 ? nums : null;
  }
  return null;
}

interface PageGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
  visW: number;
  visH: number;
}

async function resolvePageGeometry(
  doc: PdfDiskDocument,
  pageDict: Extract<PdfVal, { type: 'dict' }>,
  inheritedRaw: Map<string, Uint8Array>
): Promise<PageGeometry> {
  let box = await resolveNumericArray(doc, pageDict.map.get('CropBox'));
  if (!box) box = await resolveNumericArray(doc, pageDict.map.get('MediaBox'));
  if (!box) {
    const inh = inheritedRaw.get('CropBox') || inheritedRaw.get('MediaBox');
    if (inh) {
      const parsed = parsePdfValue(inh, 0);
      if (parsed.complete) box = await resolveNumericArray(doc, parsed.value);
    }
  }

  let rotate = 0;
  const rotVal = pageDict.map.get('Rotate');
  if (typeof rotVal === 'number') {
    rotate = rotVal;
  } else {
    const inhRot = inheritedRaw.get('Rotate');
    if (inhRot) {
      const parsed = parsePdfValue(inhRot, 0);
      if (parsed.complete && typeof parsed.value === 'number') rotate = parsed.value;
    }
  }
  rotate = ((((Math.round(rotate / 90) * 90) % 360) + 360) % 360);

  const x = box ? Math.min(box[0], box[2]) : 0;
  const y = box ? Math.min(box[1], box[3]) : 0;
  const width = box ? Math.abs(box[2] - box[0]) || 612 : 612;
  const height = box ? Math.abs(box[3] - box[1]) || 792 : 792;
  const isRotatedQuarter = rotate === 90 || rotate === 270;
  return {
    x,
    y,
    width,
    height,
    rotate,
    visW: isRotatedQuarter ? height : width,
    visH: isRotatedQuarter ? width : height,
  };
}

function getVisualToUserCtmString(geo: PageGeometry): string {
  const { x: cx, y: cy, width: w, height: h, rotate } = geo;
  if (rotate === 90) return `0 1 -1 0 ${fmtNum(cx + w)} ${fmtNum(cy)} cm`;
  if (rotate === 180) return `-1 0 0 -1 ${fmtNum(cx + w)} ${fmtNum(cy + h)} cm`;
  if (rotate === 270) return `0 -1 1 0 ${fmtNum(cx)} ${fmtNum(cy + h)} cm`;
  return `1 0 0 1 ${fmtNum(cx)} ${fmtNum(cy)} cm`;
}

async function resolveExistingContentsRefs(
  doc: PdfDiskDocument,
  pageDictVal: Extract<PdfVal, { type: 'dict' }>
): Promise<string[]> {
  const refs: string[] = [];
  const contentsVal = pageDictVal.map.get('Contents');
  if (contentsVal && typeof contentsVal === 'object') {
    if (contentsVal.type === 'ref') {
      const loaded = await doc.readObject(contentsVal.num);
      if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'array') {
        for (const item of loaded.value.items) {
          if (item && typeof item === 'object' && item.type === 'ref') {
            refs.push(`${item.num} ${item.gen} R`);
          }
        }
      } else {
        refs.push(`${contentsVal.num} ${contentsVal.gen} R`);
      }
    } else if (contentsVal.type === 'array') {
      for (const item of contentsVal.items) {
        if (item && typeof item === 'object' && item.type === 'ref') {
          refs.push(`${item.num} ${item.gen} R`);
        }
      }
    }
  }
  return refs;
}

async function injectPageOverlayResources(
  doc: PdfDiskDocument,
  appender: IncrementalPdfAppender,
  pageDictVal: Extract<PdfVal, { type: 'dict' }>,
  pageRawBytes: Uint8Array,
  inheritedRaw: Map<string, Uint8Array>,
  fontsToAdd: Map<string, number>,
  extGStatesToAdd: Map<string, number>,
  resRefCache: Map<number, string>
): Promise<string> {
  let resDictBytes: Uint8Array | null = null;
  let resDictVal: Extract<PdfVal, { type: 'dict' }> | null = null;
  let sourceResRefNum = 0;

  const resEntry = pageDictVal.map.get('Resources');
  if (resEntry && typeof resEntry === 'object' && resEntry.type === 'dict') {
    const bounds = pageDictVal.rawEntries.get('Resources');
    if (bounds) {
      resDictBytes = pageRawBytes.slice(bounds.start, bounds.end);
      const parsed = parsePdfValue(resDictBytes, 0);
      if (parsed.complete && parsed.value && typeof parsed.value === 'object' && parsed.value.type === 'dict') {
        resDictVal = parsed.value;
      }
    }
  } else if (resEntry && typeof resEntry === 'object' && resEntry.type === 'ref') {
    const cached = resRefCache.get(resEntry.num);
    if (cached) return cached;
    sourceResRefNum = resEntry.num;
    const loaded = await doc.readObject(resEntry.num);
    if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
      resDictBytes = loaded.rawBytes;
      resDictVal = loaded.value;
    }
  } else {
    const inhRes = inheritedRaw.get('Resources');
    if (inhRes) {
      const parsed = parsePdfValue(inhRes, 0);
      if (parsed.complete && parsed.value && typeof parsed.value === 'object') {
        if (parsed.value.type === 'dict') {
          resDictBytes = inhRes;
          resDictVal = parsed.value;
        } else if (parsed.value.type === 'ref') {
          const cached = resRefCache.get(parsed.value.num);
          if (cached) return cached;
          sourceResRefNum = parsed.value.num;
          const loaded = await doc.readObject(parsed.value.num);
          if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
            resDictBytes = loaded.rawBytes;
            resDictVal = loaded.value;
          }
        }
      }
    }
  }

  const buildInlineSubDict = (map: Map<string, number>) => {
    const parts: string[] = [];
    map.forEach((objId, k) => parts.push(`/${k} ${objId} 0 R`));
    return `<< ${parts.join(' ')} >>`;
  };

  if (!resDictBytes || !resDictVal) {
    const entries: string[] = [];
    if (fontsToAdd.size > 0) entries.push(`/Font ${buildInlineSubDict(fontsToAdd)}`);
    if (extGStatesToAdd.size > 0) entries.push(`/ExtGState ${buildInlineSubDict(extGStatesToAdd)}`);
    const newResId = appender.allocObjId();
    appender.writePlainObject(newResId, `<< ${entries.join(' ')} >>`);
    return `${newResId} 0 R`;
  }

  const mergeSubDict = async (keyName: string, toAdd: Map<string, number>): Promise<string | null> => {
    if (toAdd.size === 0) return null;
    const val = resDictVal!.map.get(keyName);
    let subBytes: Uint8Array | null = null;
    if (val && typeof val === 'object' && val.type === 'dict') {
      const b = resDictVal!.rawEntries.get(keyName);
      if (b) subBytes = resDictBytes!.slice(b.start, b.end);
    } else if (val && typeof val === 'object' && val.type === 'ref') {
      const loaded = await doc.readObject(val.num);
      if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
        subBytes = loaded.rawBytes;
      }
    }
    if (!subBytes) return buildInlineSubDict(toAdd);
    const repl = new Map<string, string | null>();
    toAdd.forEach((objId, k) => repl.set(k, `${objId} 0 R`));
    const edited = editTopLevelPdfDict(subBytes, repl);
    const newSubId = appender.allocObjId();
    appender.writePlainObject(newSubId, edited);
    return `${newSubId} 0 R`;
  };

  const resReplacements = new Map<string, string | null>();
  const fontVal = await mergeSubDict('Font', fontsToAdd);
  if (fontVal) resReplacements.set('Font', fontVal);
  const gsVal = await mergeSubDict('ExtGState', extGStatesToAdd);
  if (gsVal) resReplacements.set('ExtGState', gsVal);

  const updatedResBytes = editTopLevelPdfDict(resDictBytes, resReplacements);
  const newResId = appender.allocObjId();
  appender.writePlainObject(newResId, updatedResBytes);
  const resRefStr = `${newResId} 0 R`;
  if (sourceResRefNum > 0) {
    resRefCache.set(sourceResRefNum, resRefStr);
  }
  return resRefStr;
}

function getExistingGen(doc: PdfDiskDocument, objNum: number): number {
  const e = doc.xref.get(objNum);
  return e && e.type === 1 ? e.field2 : 0;
}

function wrapTextToWidth(text: string, maxWidth: number, fontSize: number, maxLines = 10): string[] {
  const words = text.replace(/\r/g, '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (measureApproxFontWidth(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.length > 0 ? lines : [text.slice(0, 60)];
}

function pdfTextOp(fontKey: string, fontSize: number, x: number, y: number, text: string): string {
  return `BT /${fontKey} ${fmtNum(fontSize)} Tf 1 0 0 1 ${fmtNum(x)} ${fmtNum(y)} Tm (${escapePdfLiteralString(text)}) Tj ET\n`;
}

// =========================================================================
// 1. Disk-Sliced Header & Footer Engine (60 MB – 650 MB, CropBox + /Rotate aware)
// =========================================================================

export async function headerFooterDiskSlicedEngine(
  file: File,
  options: {
    headerText?: string;
    footerText?: string;
    headerAlign?: 'left' | 'center' | 'right';
    footerAlign?: 'left' | 'center' | 'right';
    includePageNumber?: boolean;
    pageNumberPlacement?: 'footer-right' | 'footer-center' | 'header-right' | 'none';
    includeDate?: boolean;
    showDividerLine?: boolean;
    fontSize?: number;
    color?: string;
    marginPreset?: 'compact' | 'normal' | 'wide';
    skipFirstPage?: boolean;
    pageRange?: string;
  },
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  onProgress?.(10, 'Indexing PDF structure from disk...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  const total = doc.pages.length;
  if (total === 0) throw new Error('No pages found in PDF.');

  const appender = new IncrementalPdfAppender(doc);
  const regFontId = appender.allocObjId();
  appender.writePlainObject(regFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const boldFontId = appender.allocObjId();
  appender.writePlainObject(boldFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const gsMutedId = appender.allocObjId();
  appender.writePlainObject(gsMutedId, '<< /Type /ExtGState /ca 0.78 /CA 0.78 >>');
  const gsLineId = appender.allocObjId();
  appender.writePlainObject(gsLineId, '<< /Type /ExtGState /ca 0.35 /CA 0.35 >>');
  const gsFullId = appender.allocObjId();
  appender.writePlainObject(gsFullId, '<< /Type /ExtGState /ca 1 /CA 1 >>');

  const prefixId = appender.allocObjId();
  appender.writeStreamObject(prefixId, '<<', ASCII_ENCODER.encode('q\n'));

  const fontsMap = new Map<string, number>([
    ['SpsHfReg', regFontId],
    ['SpsHfBold', boldFontId],
  ]);
  const gsMap = new Map<string, number>([
    ['SpsHfFull', gsFullId],
    ['SpsHfMuted', gsMutedId],
    ['SpsHfLine', gsLineId],
  ]);
  const resRefCache = new Map<number, string>();

  const fSize = Math.max(7, Math.min(20, options.fontSize || 9.5));
  const [r, g, b] = parseHexToPdfRgb(options.color || '#1e293b');
  const marginY = options.marginPreset === 'compact' ? 18 : options.marginPreset === 'wide' ? 38 : 26;
  const marginX = 32;
  const dateStr = new Date().toLocaleDateString();

  const allowedPages =
    options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(options.pageRange, total))
      : null;

  const formatTokens = (raw: string, pNum: number) =>
    raw
      .replace(/\{page\}/gi, String(pNum))
      .replace(/\{pages\}|\{total\}/gi, String(total))
      .replace(/\{date\}/gi, dateStr);

  const yieldIfNeeded = createYieldController(40);

  for (let idx = 0; idx < total; idx++) {
    const pNum = idx + 1;
    if (options.skipFirstPage && idx === 0) continue;
    if (allowedPages && !allowedPages.has(pNum)) continue;

    const meta = doc.pages[idx];
    const pageObj = await doc.readObject(meta.objNum);
    if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
      continue;
    }

    const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
    const width = geo.visW;
    const height = geo.visH;

    const headerStr = formatTokens(options.headerText || '', pNum).trim();
    const footerStr = formatTokens(options.footerText || '', pNum).trim();
    const pageNumStr = options.includePageNumber ? `Page ${pNum} of ${total}` : '';

    const computeX = (txt: string, align: 'left' | 'center' | 'right', sz = fSize) => {
      const tw = measureApproxFontWidth(txt, sz);
      if (align === 'right') return Math.max(marginX, width - tw - marginX);
      if (align === 'center') return Math.max(marginX, (width - tw) / 2);
      return marginX;
    };

    const cmds: string[] = [
      'Q\nq\n',
      `${getVisualToUserCtmString(geo)}\n`,
      `${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} rg ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} RG\n`,
      '/SpsHfFull gs\n',
    ];

    const topY = height - marginY - fSize * 0.35;
    if (headerStr) {
      const hx = computeX(headerStr, options.headerAlign || 'left');
      cmds.push(pdfTextOp('SpsHfBold', fSize, hx, topY, headerStr));
    }
    if (options.includeDate && (!headerStr || options.headerAlign !== 'right')) {
      const dSize = Math.max(7.5, fSize - 0.5);
      const dx = computeX(dateStr, 'right', dSize);
      cmds.push('/SpsHfMuted gs\n');
      cmds.push(pdfTextOp('SpsHfReg', dSize, dx, topY, dateStr));
      cmds.push('/SpsHfFull gs\n');
    }
    if (pageNumStr && options.pageNumberPlacement === 'header-right') {
      const px = computeX(pageNumStr, 'right');
      cmds.push(pdfTextOp('SpsHfReg', fSize, px, topY, pageNumStr));
    }
    if (options.showDividerLine && (headerStr || options.includeDate || options.pageNumberPlacement === 'header-right')) {
      cmds.push(`/SpsHfLine gs 0.6 w ${fmtNum(marginX)} ${fmtNum(topY - 6)} m ${fmtNum(width - marginX)} ${fmtNum(topY - 6)} l S /SpsHfFull gs\n`);
    }

    const botY = marginY;
    if (footerStr) {
      const fx = computeX(footerStr, options.footerAlign || 'left');
      cmds.push(pdfTextOp('SpsHfReg', fSize, fx, botY, footerStr));
    }
    if (pageNumStr && (options.pageNumberPlacement === 'footer-right' || options.pageNumberPlacement === 'footer-center')) {
      const align = options.pageNumberPlacement === 'footer-center' ? 'center' : 'right';
      const px = computeX(pageNumStr, align);
      cmds.push(pdfTextOp('SpsHfReg', fSize, px, botY, pageNumStr));
    }
    if (options.showDividerLine && (footerStr || (pageNumStr && options.pageNumberPlacement !== 'none' && options.pageNumberPlacement !== 'header-right'))) {
      cmds.push(`/SpsHfLine gs 0.6 w ${fmtNum(marginX)} ${fmtNum(botY + fSize + 5)} m ${fmtNum(width - marginX)} ${fmtNum(botY + fSize + 5)} l S\n`);
    }
    cmds.push('Q\n');

    const overlayObjId = appender.allocObjId();
    appender.writeStreamObject(overlayObjId, '<<', ASCII_ENCODER.encode(cmds.join('')));

    const newResRef = await injectPageOverlayResources(
      doc,
      appender,
      pageObj.value,
      pageObj.rawBytes,
      meta.inheritedRaw,
      fontsMap,
      gsMap,
      resRefCache
    );
    const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
    const newContentsVal = `[${prefixId} 0 R ${existingRefs.join(' ')} ${overlayObjId} 0 R]`;

    const updatedPageBytes = editTopLevelPdfDict(
      pageObj.rawBytes,
      new Map([
        ['Resources', newResRef],
        ['Contents', newContentsVal],
      ])
    );
    appender.writePlainObject(meta.objNum, updatedPageBytes, getExistingGen(doc, meta.objNum));

    if ((idx + 1) % 32 === 0 || idx === total - 1) {
      onProgress?.(20 + Math.round(((idx + 1) / total) * 70), `Stamping headers & footers (${idx + 1}/${total} pages)...`);
      await yieldIfNeeded();
    }
  }

  const tailBytes = appender.buildTailBytes(doc);
  return assembleIncrementalPdfBlob(file, tailBytes, onProgress);
}

// =========================================================================
// 2. Disk-Sliced Annotate PDF Engine (60 MB – 650 MB, CropBox + /Rotate aware)
// =========================================================================

export async function annotatePdfDiskSlicedEngine(
  file: File,
  noteText: string,
  opts: {
    type?: 'sticky-note' | 'stamp' | 'highlight-bar';
    title?: string;
    text?: string;
    fillColor?: string;
    accentColor?: string;
    placement?: 'top-right' | 'top-left' | 'top-center' | 'center' | 'bottom-right' | 'bottom-left' | 'custom';
    xPercent?: number;
    yPercent?: number;
    fontSize?: number;
    opacity?: number;
    pageRange?: string;
  },
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  onProgress?.(10, 'Indexing PDF pages for zero-copy annotation...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  const total = doc.pages.length;
  if (total === 0) throw new Error('No pages found in PDF.');

  const appender = new IncrementalPdfAppender(doc);
  const regFontId = appender.allocObjId();
  appender.writePlainObject(regFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const boldFontId = appender.allocObjId();
  appender.writePlainObject(boldFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const opacity = opts.opacity !== undefined ? Math.max(0.2, Math.min(1, opts.opacity)) : 0.92;
  const gsMainId = appender.allocObjId();
  appender.writePlainObject(gsMainId, `<< /Type /ExtGState /ca ${fmtNum(opacity)} /CA ${fmtNum(opacity)} >>`);
  const gsSoftId = appender.allocObjId();
  appender.writePlainObject(gsSoftId, `<< /Type /ExtGState /ca ${fmtNum(opacity * 0.35)} /CA ${fmtNum(opacity)} >>`);
  const gsFullId = appender.allocObjId();
  appender.writePlainObject(gsFullId, '<< /Type /ExtGState /ca 1 /CA 1 >>');
  const prefixId = appender.allocObjId();
  appender.writeStreamObject(prefixId, '<<', ASCII_ENCODER.encode('q\n'));

  const fontsMap = new Map<string, number>([
    ['SpsAnReg', regFontId],
    ['SpsAnBold', boldFontId],
  ]);
  const gsMap = new Map<string, number>([
    ['SpsAnMain', gsMainId],
    ['SpsAnSoft', gsSoftId],
    ['SpsAnFull', gsFullId],
  ]);
  const resRefCache = new Map<number, string>();

  const type = opts.type || 'sticky-note';
  const [fr, fg, fb] = parseHexToPdfRgb(opts.fillColor || '#fef08a', [0.99, 0.94, 0.54]);
  const [ar, ag, ab] = parseHexToPdfRgb(opts.accentColor || '#b45309', [0.7, 0.32, 0.04]);
  const fSize = Math.max(8, Math.min(20, opts.fontSize || 10));
  const titleStr = (opts.title || 'REVIEW NOTE').trim();
  const bodyStr = (opts.text ?? noteText ?? 'Verified and approved.').trim() || 'Reviewed';
  const placement = opts.placement || 'top-right';

  const targetSet =
    opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(opts.pageRange, total))
      : null;

  const yieldIfNeeded = createYieldController(40);

  for (let i = 0; i < total; i++) {
    if (targetSet && !targetSet.has(i + 1)) continue;
    const meta = doc.pages[i];
    const pageObj = await doc.readObject(meta.objNum);
    if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
      continue;
    }

    const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
    const width = geo.visW;
    const height = geo.visH;

    const cmds: string[] = ['Q\nq\n', `${getVisualToUserCtmString(geo)}\n`];

    if (type === 'stamp') {
      const stampText = bodyStr.toUpperCase().slice(0, 36);
      const stampSize = Math.min(18, fSize + 2);
      const estW = Math.max(130, measureApproxFontWidth(stampText, stampSize) + 32);
      const boxW = Math.min(width - 40, estW);
      const boxH = fSize * 2.4 + 12;

      let sx = width - boxW - 28;
      let sy = height - boxH - 28;
      if (placement === 'top-left') { sx = 28; sy = height - boxH - 28; }
      else if (placement === 'top-center') { sx = (width - boxW) / 2; sy = height - boxH - 28; }
      else if (placement === 'center') { sx = (width - boxW) / 2; sy = (height - boxH) / 2; }
      else if (placement === 'bottom-left') { sx = 28; sy = 28; }
      else if (placement === 'bottom-right') { sx = width - boxW - 28; sy = 28; }
      else if (placement === 'custom') {
        sx = Math.max(10, Math.min(width - boxW - 10, ((opts.xPercent ?? 70) / 100) * width - boxW / 2));
        sy = Math.max(10, Math.min(height - boxH - 10, height - ((opts.yPercent ?? 15) / 100) * height - boxH / 2));
      }

      cmds.push(`/SpsAnSoft gs ${fmtNum(fr)} ${fmtNum(fg)} ${fmtNum(fb)} rg ${fmtNum(ar)} ${fmtNum(ag)} ${fmtNum(ab)} RG 2.2 w ${fmtNum(sx)} ${fmtNum(sy)} ${fmtNum(boxW)} ${fmtNum(boxH)} re B\n`);
      cmds.push(`/SpsAnMain gs 0.8 w ${fmtNum(sx + 3)} ${fmtNum(sy + 3)} ${fmtNum(boxW - 6)} ${fmtNum(boxH - 6)} re S\n`);
      const tw = measureApproxFontWidth(stampText, stampSize);
      cmds.push(`${fmtNum(ar)} ${fmtNum(ag)} ${fmtNum(ab)} rg\n`);
      cmds.push(pdfTextOp('SpsAnBold', stampSize, sx + Math.max(6, (boxW - tw) / 2), sy + (boxH - stampSize * 0.72) / 2, stampText));
    } else if (type === 'highlight-bar') {
      const boxW = Math.min(width - 56, Math.max(220, width * 0.72));
      const boxH = fSize * 2.2 + 10;
      let hx = (width - boxW) / 2;
      let hy = height - boxH - 30;
      if (placement === 'top-left') { hx = 28; hy = height - boxH - 30; }
      else if (placement === 'top-right') { hx = width - boxW - 28; hy = height - boxH - 30; }
      else if (placement === 'center') { hx = (width - boxW) / 2; hy = (height - boxH) / 2; }
      else if (placement === 'bottom-left') { hx = 28; hy = 28; }
      else if (placement === 'bottom-right') { hx = width - boxW - 28; hy = 28; }
      else if (placement === 'custom') {
        hx = Math.max(10, Math.min(width - boxW - 10, ((opts.xPercent ?? 50) / 100) * width - boxW / 2));
        hy = Math.max(10, Math.min(height - boxH - 10, height - ((opts.yPercent ?? 12) / 100) * height - boxH / 2));
      }

      cmds.push(`/SpsAnMain gs ${fmtNum(fr)} ${fmtNum(fg)} ${fmtNum(fb)} rg ${fmtNum(hx)} ${fmtNum(hy)} ${fmtNum(boxW)} ${fmtNum(boxH)} re f\n`);
      cmds.push(`/SpsAnFull gs ${fmtNum(ar)} ${fmtNum(ag)} ${fmtNum(ab)} rg ${fmtNum(hx)} ${fmtNum(hy)} 4 ${fmtNum(boxH)} re f\n`);
      const bannerTxt = `${titleStr ? `${titleStr}: ` : ''}${bodyStr}`.slice(0, 95);
      cmds.push(`0.06 0.09 0.16 rg\n`);
      cmds.push(pdfTextOp('SpsAnBold', fSize, hx + 12, hy + (boxH - fSize * 0.75) / 2, bannerTxt));
    } else {
      const boxW = Math.min(260, Math.max(180, width * 0.38));
      const wrapped = wrapTextToWidth(bodyStr, boxW - 22, fSize, 6);
      const lineH = fSize * 1.35;
      const boxH = 34 + wrapped.length * lineH;

      let nx = width - boxW - 24;
      let ny = height - boxH - 24;
      if (placement === 'top-left') { nx = 24; ny = height - boxH - 24; }
      else if (placement === 'top-center') { nx = (width - boxW) / 2; ny = height - boxH - 24; }
      else if (placement === 'center') { nx = (width - boxW) / 2; ny = (height - boxH) / 2; }
      else if (placement === 'bottom-left') { nx = 24; ny = 24; }
      else if (placement === 'bottom-right') { nx = width - boxW - 24; ny = 24; }
      else if (placement === 'custom') {
        nx = Math.max(10, Math.min(width - boxW - 10, ((opts.xPercent ?? 78) / 100) * width - boxW / 2));
        ny = Math.max(10, Math.min(height - boxH - 10, height - ((opts.yPercent ?? 16) / 100) * height - boxH / 2));
      }

      cmds.push(`/SpsAnMain gs ${fmtNum(fr)} ${fmtNum(fg)} ${fmtNum(fb)} rg ${fmtNum(ar)} ${fmtNum(ag)} ${fmtNum(ab)} RG 1.2 w ${fmtNum(nx)} ${fmtNum(ny)} ${fmtNum(boxW)} ${fmtNum(boxH)} re B\n`);
      cmds.push(`${fmtNum(ar)} ${fmtNum(ag)} ${fmtNum(ab)} rg ${fmtNum(nx)} ${fmtNum(ny + boxH - 20)} ${fmtNum(boxW)} 20 re f\n`);
      cmds.push('/SpsAnFull gs 1 1 1 rg\n');
      cmds.push(pdfTextOp('SpsAnBold', Math.max(8, fSize - 0.5), nx + 8, ny + boxH - 14, titleStr.slice(0, 32)));
      cmds.push('0.09 0.13 0.22 rg\n');
      for (let li = 0; li < wrapped.length; li++) {
        cmds.push(pdfTextOp('SpsAnReg', fSize, nx + 8, ny + boxH - 34 - li * lineH, wrapped[li]));
      }
    }
    cmds.push('Q\n');

    const overlayObjId = appender.allocObjId();
    appender.writeStreamObject(overlayObjId, '<<', ASCII_ENCODER.encode(cmds.join('')));

    const newResRef = await injectPageOverlayResources(
      doc,
      appender,
      pageObj.value,
      pageObj.rawBytes,
      meta.inheritedRaw,
      fontsMap,
      gsMap,
      resRefCache
    );
    const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
    const updatedPageBytes = editTopLevelPdfDict(
      pageObj.rawBytes,
      new Map([
        ['Resources', newResRef],
        ['Contents', `[${prefixId} 0 R ${existingRefs.join(' ')} ${overlayObjId} 0 R]`],
      ])
    );
    appender.writePlainObject(meta.objNum, updatedPageBytes, getExistingGen(doc, meta.objNum));

    if ((i + 1) % 32 === 0 || i === total - 1) {
      onProgress?.(20 + Math.round(((i + 1) / total) * 70), `Applying annotations (${i + 1}/${total} pages)...`);
      await yieldIfNeeded();
    }
  }

  const tailBytes = appender.buildTailBytes(doc);
  return assembleIncrementalPdfBlob(file, tailBytes, onProgress);
}

// =========================================================================
// 3. Disk-Sliced Edit PDF Engine (60 MB – 650 MB, CropBox + /Rotate aware)
// =========================================================================

export interface DiskEditElement {
  text: string;
  placement: 'top-left' | 'top-center' | 'center' | 'bottom-left' | 'bottom-right' | 'custom';
  xPercent?: number;
  yPercent?: number;
  fontSize: number;
  colorHex: string;
  bgStyle?: 'none' | 'box' | 'whiteout';
  fontFamily?: 'sans' | 'serif' | 'mono';
  bold?: boolean;
  opacity?: number;
  pageScope: 'all' | 'first' | 'last' | 'custom';
  pageRange?: string;
}

export async function editPdfDiskSlicedEngine(
  file: File,
  elements: DiskEditElement[],
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  onProgress?.(10, 'Indexing PDF structure for zero-copy text edits...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  const totalPages = doc.pages.length;
  if (totalPages === 0) throw new Error('No pages found in PDF.');

  const appender = new IncrementalPdfAppender(doc);
  const fontDefs: Array<[string, string]> = [
    ['SpsEdSR', '/Helvetica'],
    ['SpsEdSB', '/Helvetica-Bold'],
    ['SpsEdTR', '/Times-Roman'],
    ['SpsEdTB', '/Times-Bold'],
    ['SpsEdCR', '/Courier'],
    ['SpsEdCB', '/Courier-Bold'],
  ];
  const fontsMap = new Map<string, number>();
  for (const [key, baseFont] of fontDefs) {
    const id = appender.allocObjId();
    appender.writePlainObject(id, `<< /Type /Font /Subtype /Type1 /BaseFont ${baseFont} /Encoding /WinAnsiEncoding >>`);
    fontsMap.set(key, id);
  }

  const gsMap = new Map<string, number>();
  const opacityKeyCache = new Map<string, string>();
  const ensureOpacityGs = (op: number): string => {
    const clamped = Math.max(0.05, Math.min(1, op));
    const tag = clamped.toFixed(2);
    const existing = opacityKeyCache.get(tag);
    if (existing) return existing;
    const key = `SpsEdGs${opacityKeyCache.size}`;
    const id = appender.allocObjId();
    appender.writePlainObject(id, `<< /Type /ExtGState /ca ${fmtNum(clamped)} /CA ${fmtNum(clamped)} >>`);
    gsMap.set(key, id);
    opacityKeyCache.set(tag, key);
    return key;
  };
  ensureOpacityGs(1);

  const prefixId = appender.allocObjId();
  appender.writeStreamObject(prefixId, '<<', ASCII_ENCODER.encode('q\n'));
  const resRefCache = new Map<number, string>();

  const perPageElements = new Map<number, DiskEditElement[]>();
  for (const el of elements) {
    const customSet =
      el.pageScope === 'custom' && el.pageRange?.trim()
        ? new Set(parseOrderedPagesInput(el.pageRange, totalPages))
        : null;
    for (let idx = 0; idx < totalPages; idx++) {
      const pNum = idx + 1;
      if (el.pageScope === 'first' && idx !== 0) continue;
      if (el.pageScope === 'last' && idx !== totalPages - 1) continue;
      if (el.pageScope === 'custom' && customSet && !customSet.has(pNum)) continue;
      const list = perPageElements.get(idx) || [];
      list.push(el);
      perPageElements.set(idx, list);
    }
  }

  const targetIndices = Array.from(perPageElements.keys()).sort((a, b) => a - b);
  const yieldIfNeeded = createYieldController(40);

  for (let tIdx = 0; tIdx < targetIndices.length; tIdx++) {
    const idx = targetIndices[tIdx];
    const pageEls = perPageElements.get(idx)!;
    const meta = doc.pages[idx];
    const pageObj = await doc.readObject(meta.objNum);
    if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
      continue;
    }

    const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
    const width = geo.visW;
    const height = geo.visH;

    const cmds: string[] = ['Q\nq\n', `${getVisualToUserCtmString(geo)}\n`];

    for (const el of pageEls) {
      const fSize = Math.max(7, Math.min(54, el.fontSize || 14));
      const isBold = el.bold !== undefined ? el.bold : true;
      const fam = el.fontFamily || 'sans';
      const fontKey =
        fam === 'serif'
          ? isBold ? 'SpsEdTB' : 'SpsEdTR'
          : fam === 'mono'
            ? isBold ? 'SpsEdCB' : 'SpsEdCR'
            : isBold ? 'SpsEdSB' : 'SpsEdSR';

      const [r, g, b] = parseHexToPdfRgb(el.colorHex || '#072a66', [0.03, 0.16, 0.4]);
      const lines = (el.text || 'Edited with Smart PDF Studio')
        .replace(/\r/g, '')
        .split('\n')
        .map((l) => l.trimEnd())
        .filter((l, i, arr) => l.length > 0 || arr.length === 1);

      const lineHeights = fSize * 1.3;
      const maxTw = Math.max(20, ...lines.map((line) => measureApproxFontWidth(line, fSize, fam)));
      const totalH = lines.length * lineHeights;

      let x = 40;
      let topBaselineY = height - 56;
      if (el.placement === 'top-center') {
        x = Math.max(20, (width - maxTw) / 2);
        topBaselineY = height - 52;
      } else if (el.placement === 'center') {
        x = Math.max(20, (width - maxTw) / 2);
        topBaselineY = height / 2 + totalH / 2 - fSize;
      } else if (el.placement === 'bottom-left') {
        x = 40;
        topBaselineY = 38 + (lines.length - 1) * lineHeights;
      } else if (el.placement === 'bottom-right') {
        x = Math.max(20, width - maxTw - 40);
        topBaselineY = 38 + (lines.length - 1) * lineHeights;
      } else if (el.placement === 'custom') {
        const cx = ((el.xPercent ?? 50) / 100) * width;
        const cyFromTop = ((el.yPercent ?? 20) / 100) * height;
        x = Math.max(12, Math.min(width - maxTw - 12, cx - maxTw / 2));
        topBaselineY = Math.max(20 + (lines.length - 1) * lineHeights, height - cyFromTop);
      }

      const boxBottomY = topBaselineY - (lines.length - 1) * lineHeights - 7;
      if (el.bgStyle === 'whiteout') {
        cmds.push(`/${ensureOpacityGs(1)} gs 1 1 1 rg ${fmtNum(x - 8)} ${fmtNum(boxBottomY)} ${fmtNum(maxTw + 16)} ${fmtNum(totalH + 10)} re f\n`);
      } else if (el.bgStyle === 'box') {
        const bgGs = ensureOpacityGs(el.opacity !== undefined ? el.opacity : 0.95);
        cmds.push(`/${bgGs} gs 0.95 0.97 1 rg ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} RG 1 w ${fmtNum(x - 8)} ${fmtNum(boxBottomY)} ${fmtNum(maxTw + 16)} ${fmtNum(totalH + 10)} re B\n`);
      }

      const txtGs = ensureOpacityGs(el.opacity !== undefined ? el.opacity : 1);
      cmds.push(`/${txtGs} gs ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} rg\n`);
      for (let li = 0; li < lines.length; li++) {
        cmds.push(pdfTextOp(fontKey, fSize, x, topBaselineY - li * lineHeights, lines[li]));
      }
    }
    cmds.push('Q\n');

    const overlayObjId = appender.allocObjId();
    appender.writeStreamObject(overlayObjId, '<<', ASCII_ENCODER.encode(cmds.join('')));

    const newResRef = await injectPageOverlayResources(
      doc,
      appender,
      pageObj.value,
      pageObj.rawBytes,
      meta.inheritedRaw,
      fontsMap,
      gsMap,
      resRefCache
    );
    const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
    const updatedPageBytes = editTopLevelPdfDict(
      pageObj.rawBytes,
      new Map([
        ['Resources', newResRef],
        ['Contents', `[${prefixId} 0 R ${existingRefs.join(' ')} ${overlayObjId} 0 R]`],
      ])
    );
    appender.writePlainObject(meta.objNum, updatedPageBytes, getExistingGen(doc, meta.objNum));

    if ((tIdx + 1) % 32 === 0 || tIdx === targetIndices.length - 1) {
      onProgress?.(20 + Math.round(((tIdx + 1) / Math.max(1, targetIndices.length)) * 70), `Applying edits (${tIdx + 1}/${targetIndices.length} pages)...`);
      await yieldIfNeeded();
    }
  }

  const tailBytes = appender.buildTailBytes(doc);
  return assembleIncrementalPdfBlob(file, tailBytes, onProgress);
}

// =========================================================================
// 4. Disk-Sliced PDF to PDF/A Archival Engine (60 MB – 650 MB)
// =========================================================================

export async function pdfToPdfADiskSlicedEngine(
  file: File,
  meta: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string[];
    conformance?: 'PDF/A-1b' | 'PDF/A-2b';
    flattenForms?: boolean;
  },
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  onProgress?.(15, 'Indexing PDF catalog for ISO PDF/A archival embedding...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  if (doc.rootObjNum <= 0) throw new Error('Invalid PDF Catalog.');

  const rootObj = await doc.readObject(doc.rootObjNum);
  if (!rootObj || rootObj.kind !== 'plain' || !rootObj.value || typeof rootObj.value !== 'object' || rootObj.value.type !== 'dict') {
    throw new Error('Could not read PDF Catalog dictionary.');
  }

  const appender = new IncrementalPdfAppender(doc);
  const conformance = meta.conformance || 'PDF/A-1b';
  const partNum = conformance === 'PDF/A-2b' ? '2' : '1';
  const title = (meta.title || file.name.replace(/\.[^/.]+$/, '')).trim();
  const author = (meta.author || 'Smart PDF Studio').trim();
  const subject = (meta.subject || 'Archival PDF/A Document').trim();
  const keywords = meta.keywords && meta.keywords.length > 0 ? meta.keywords : ['pdf/a', 'archive'];
  const now = new Date();
  const nowIso = now.toISOString();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pdfDate = `D:${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}Z`;

  const xmpXml = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdfaid:part>${partNum}</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmlChars(title)}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${escapeXmlChars(author)}</rdf:li></rdf:Seq></dc:creator>
      <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmlChars(subject)}</rdf:li></rdf:Alt></dc:description>
      <pdf:Keywords>${escapeXmlChars(keywords.join(', '))}</pdf:Keywords>
      <pdf:Producer>Smart PDF Studio (${conformance})</pdf:Producer>
      <xmp:CreatorTool>Smart PDF Studio</xmp:CreatorTool>
      <xmp:ModifyDate>${nowIso}</xmp:ModifyDate>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

  onProgress?.(55, `Writing ${conformance} XMP archival metadata stream...`);
  const xmpObjId = appender.allocObjId();
  appender.writeStreamObject(xmpObjId, '<< /Type /Metadata /Subtype /XML', ASCII_ENCODER.encode(xmpXml));

  const infoObjId = doc.infoObjNum > 0 ? doc.infoObjNum : appender.allocObjId();
  const infoBody = `<< /Title (${escapePdfLiteralString(title)}) /Author (${escapePdfLiteralString(author)}) /Subject (${escapePdfLiteralString(subject)}) /Keywords (${escapePdfLiteralString(keywords.join(', '))}) /Creator (Smart PDF Studio) /Producer (Smart PDF Studio ${escapePdfLiteralString(conformance)}) /ModDate (${pdfDate}) >>`;
  appender.writePlainObject(infoObjId, infoBody, doc.infoObjNum > 0 ? getExistingGen(doc, doc.infoObjNum) : 0);

  const catalogRepl = new Map<string, string | null>([
    ['Metadata', `${xmpObjId} 0 R`],
    ['MarkInfo', '<< /Marked true >>'],
  ]);
  if (meta.flattenForms) {
    catalogRepl.set('AcroForm', null);
  }
  const updatedCatalog = editTopLevelPdfDict(rootObj.rawBytes, catalogRepl);
  appender.writePlainObject(doc.rootObjNum, updatedCatalog, getExistingGen(doc, doc.rootObjNum));

  onProgress?.(85, 'Building archival trailer...');
  const tailBytes = appender.buildTailBytes(doc, infoObjId);
  return assembleIncrementalPdfBlob(file, tailBytes, onProgress);
}

// =========================================================================
// 5. Disk-Sliced Form Filler Engine (60 MB – 650 MB, CropBox + /Rotate aware)
// =========================================================================

export async function formFillerDiskSlicedEngine(
  file: File,
  options: {
    applicantName: string;
    applicantEmail: string;
    fillDate: string;
    notes: string;
    flatten: boolean;
    customFields?: Array<{ label: string; value: string }>;
    placement?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right' | 'center' | 'append-summary';
    targetPage?: number;
    inkColor?: string;
  },
  onProgress?: (pct: number, msg: string) => void
): Promise<{ blob: Blob; filledAcroCount: number }> {
  onProgress?.(15, 'Indexing PDF for zero-copy form stamping...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  const totalPages = doc.pages.length;
  if (totalPages === 0) throw new Error('No pages found in PDF.');

  const appender = new IncrementalPdfAppender(doc);
  const regFontId = appender.allocObjId();
  appender.writePlainObject(regFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const boldFontId = appender.allocObjId();
  appender.writePlainObject(boldFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const fontsMap = new Map<string, number>([
    ['SpsFmReg', regFontId],
    ['SpsFmBold', boldFontId],
  ]);

  const [ir, ig, ib] = parseHexToPdfRgb(options.inkColor || '#072a66', [0.03, 0.16, 0.4]);
  const rows: Array<{ label: string; value: string }> = [
    ...(options.applicantName ? [{ label: 'Name', value: options.applicantName }] : []),
    ...(options.applicantEmail ? [{ label: 'Email', value: options.applicantEmail }] : []),
    ...(options.fillDate ? [{ label: 'Date', value: options.fillDate }] : []),
    ...(options.customFields || []).filter((cf) => cf.label.trim() || cf.value.trim()),
    ...(options.notes ? [{ label: 'Notes', value: options.notes }] : []),
  ];

  const buildOverlayCommands = (width: number, height: number, isSummary: boolean, prefixCtm?: string): string => {
    const boxW = isSummary ? width - 72 : Math.min(340, width - 56);
    const rowH = 17;
    const boxH = 38 + Math.max(1, rows.length) * rowH;

    let bx = 32;
    let by = 32;
    if (options.placement === 'bottom-right') {
      bx = Math.max(20, width - boxW - 32);
      by = 32;
    } else if (options.placement === 'top-left') {
      bx = 32;
      by = Math.max(20, height - boxH - 32);
    } else if (options.placement === 'top-right') {
      bx = Math.max(20, width - boxW - 32);
      by = Math.max(20, height - boxH - 32);
    } else if (options.placement === 'center') {
      bx = (width - boxW) / 2;
      by = (height - boxH) / 2;
    } else if (isSummary) {
      bx = 36;
      by = height - boxH - 56;
    }

    const cmds: string[] = [];
    if (prefixCtm) {
      cmds.push('Q\nq\n', `${prefixCtm}\n`);
    }
    cmds.push(`0.96 0.98 1 rg ${fmtNum(ir)} ${fmtNum(ig)} ${fmtNum(ib)} RG 1.3 w ${fmtNum(bx)} ${fmtNum(by)} ${fmtNum(boxW)} ${fmtNum(boxH)} re B\n`);
    cmds.push(`${fmtNum(ir)} ${fmtNum(ig)} ${fmtNum(ib)} rg ${fmtNum(bx)} ${fmtNum(by + boxH - 24)} ${fmtNum(boxW)} 24 re f\n`);
    cmds.push('1 1 1 rg\n');
    cmds.push(pdfTextOp('SpsFmBold', 9.5, bx + 10, by + boxH - 16, 'FORM SUBMISSION DETAILS'));
    cmds.push(`${fmtNum(ir)} ${fmtNum(ig)} ${fmtNum(ib)} rg\n`);
    for (let ri = 0; ri < rows.length; ri++) {
      const line = `${rows[ri].label}: ${rows[ri].value}`.slice(0, 72);
      cmds.push(pdfTextOp('SpsFmReg', 9, bx + 10, by + boxH - 40 - ri * rowH, line));
    }
    if (prefixCtm) cmds.push('Q\n');
    return cmds.join('');
  };

  let appendedSummary = false;
  if (options.placement === 'append-summary' && doc.rootObjNum > 0) {
    const rootObj = await doc.readObject(doc.rootObjNum);
    if (rootObj && rootObj.kind === 'plain' && rootObj.value && typeof rootObj.value === 'object' && rootObj.value.type === 'dict') {
      const pagesRef = rootObj.value.map.get('Pages');
      if (pagesRef && typeof pagesRef === 'object' && pagesRef.type === 'ref') {
        const pagesObj = await doc.readObject(pagesRef.num);
        if (pagesObj && pagesObj.kind === 'plain' && pagesObj.value && typeof pagesObj.value === 'object' && pagesObj.value.type === 'dict') {
          const kidsVal = pagesObj.value.map.get('Kids');
          let kidsArrayItems: PdfVal[] | null = null;
          if (kidsVal && typeof kidsVal === 'object' && kidsVal.type === 'array') {
            kidsArrayItems = kidsVal.items;
          } else if (kidsVal && typeof kidsVal === 'object' && kidsVal.type === 'ref') {
            const loadedKids = await doc.readObject(kidsVal.num);
            if (loadedKids && loadedKids.kind === 'plain' && loadedKids.value && typeof loadedKids.value === 'object' && loadedKids.value.type === 'array') {
              kidsArrayItems = loadedKids.value.items;
            }
          }
          if (kidsArrayItems) {
            const existingKidsRefs = kidsArrayItems
              .filter((k): k is Extract<PdfVal, { type: 'ref' }> => Boolean(k && typeof k === 'object' && k.type === 'ref'))
              .map((k) => `${k.num} ${k.gen} R`);

            const sumContentId = appender.allocObjId();
            appender.writeStreamObject(sumContentId, '<<', ASCII_ENCODER.encode(buildOverlayCommands(595.28, 841.89, true)));
            const sumPageId = appender.allocObjId();
            appender.writePlainObject(
              sumPageId,
              `<< /Type /Page /Parent ${pagesRef.num} 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /SpsFmReg ${regFontId} 0 R /SpsFmBold ${boldFontId} 0 R >> >> /Contents ${sumContentId} 0 R >>`
            );
            const updatedPagesDict = editTopLevelPdfDict(
              pagesObj.rawBytes,
              new Map([
                ['Kids', `[${existingKidsRefs.join(' ')} ${sumPageId} 0 R]`],
                ['Count', String(totalPages + 1)],
              ])
            );
            appender.writePlainObject(pagesRef.num, updatedPagesDict, getExistingGen(doc, pagesRef.num));
            appendedSummary = true;
          }
        }
      }
    }
  }

  if (!appendedSummary) {
    const idx = Math.max(0, Math.min(totalPages - 1, (options.targetPage || 1) - 1));
    const meta = doc.pages[idx];
    const pageObj = await doc.readObject(meta.objNum);
    if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
      throw new Error('Target page dictionary could not be read.');
    }
    const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
    const prefixId = appender.allocObjId();
    appender.writeStreamObject(prefixId, '<<', ASCII_ENCODER.encode('q\n'));
    const overlayId = appender.allocObjId();
    appender.writeStreamObject(
      overlayId,
      '<<',
      ASCII_ENCODER.encode(buildOverlayCommands(geo.visW, geo.visH, false, getVisualToUserCtmString(geo)))
    );
    const newResRef = await injectPageOverlayResources(
      doc,
      appender,
      pageObj.value,
      pageObj.rawBytes,
      meta.inheritedRaw,
      fontsMap,
      new Map(),
      new Map()
    );
    const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
    const updatedPageBytes = editTopLevelPdfDict(
      pageObj.rawBytes,
      new Map([
        ['Resources', newResRef],
        ['Contents', `[${prefixId} 0 R ${existingRefs.join(' ')} ${overlayId} 0 R]`],
      ])
    );
    appender.writePlainObject(meta.objNum, updatedPageBytes, getExistingGen(doc, meta.objNum));
  }

  if (options.flatten && doc.rootObjNum > 0) {
    const rootObj = await doc.readObject(doc.rootObjNum);
    if (rootObj && rootObj.kind === 'plain' && rootObj.value && typeof rootObj.value === 'object' && rootObj.value.type === 'dict') {
      if (rootObj.value.map.has('AcroForm')) {
        const updatedRoot = editTopLevelPdfDict(rootObj.rawBytes, new Map([['AcroForm', null]]));
        appender.writePlainObject(doc.rootObjNum, updatedRoot, getExistingGen(doc, doc.rootObjNum));
      }
    }
  }

  onProgress?.(85, 'Finalizing filled PDF...');
  const tailBytes = appender.buildTailBytes(doc);
  const blob = await assembleIncrementalPdfBlob(file, tailBytes, onProgress);
  return { blob, filledAcroCount: 0 };
}

// =========================================================================
// 6. Disk-Sliced Flatten Forms & Annotations Engine (60 MB – 650 MB)
// =========================================================================

export async function flattenFormsDiskSlicedEngine(
  file: File,
  options: {
    mode: 'forms' | 'forms-and-annots';
    stripMetadata?: boolean;
    pageRange?: string;
  },
  onProgress?: (pct: number, msg: string) => void
): Promise<{ blob: Blob; flattenedFormsCount: number; strippedAnnotsCount: number; totalPages: number }> {
  onProgress?.(12, 'Indexing PDF structure for zero-copy flattening...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  const totalPages = doc.pages.length;
  const appender = new IncrementalPdfAppender(doc);

  let flattenedFormsCount = 0;
  let strippedAnnotsCount = 0;

  if (doc.rootObjNum > 0) {
    const rootObj = await doc.readObject(doc.rootObjNum);
    if (rootObj && rootObj.kind === 'plain' && rootObj.value && typeof rootObj.value === 'object' && rootObj.value.type === 'dict') {
      const acroVal = rootObj.value.map.get('AcroForm');
      if (acroVal) {
        flattenedFormsCount = 1;
        if (typeof acroVal === 'object' && acroVal.type === 'ref') {
          const acroObj = await doc.readObject(acroVal.num);
          if (acroObj && acroObj.kind === 'plain' && acroObj.value && typeof acroObj.value === 'object' && acroObj.value.type === 'dict') {
            const fieldsVal = acroObj.value.map.get('Fields');
            if (fieldsVal && typeof fieldsVal === 'object' && fieldsVal.type === 'array') {
              flattenedFormsCount = Math.max(1, fieldsVal.items.length);
            }
          }
        }
        const rootRepl = new Map<string, string | null>([['AcroForm', null]]);
        if (options.stripMetadata && rootObj.value.map.has('Metadata')) {
          rootRepl.set('Metadata', null);
        }
        const updatedRoot = editTopLevelPdfDict(rootObj.rawBytes, rootRepl);
        appender.writePlainObject(doc.rootObjNum, updatedRoot, getExistingGen(doc, doc.rootObjNum));
      } else if (options.stripMetadata && rootObj.value.map.has('Metadata')) {
        const updatedRoot = editTopLevelPdfDict(rootObj.rawBytes, new Map([['Metadata', null]]));
        appender.writePlainObject(doc.rootObjNum, updatedRoot, getExistingGen(doc, doc.rootObjNum));
      }
    }
  }

  if (options.mode === 'forms-and-annots' || flattenedFormsCount > 0) {
    const targetSet =
      options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
        ? new Set(parseOrderedPagesInput(options.pageRange, totalPages))
        : null;
    const yieldIfNeeded = createYieldController(40);

    for (let i = 0; i < totalPages; i++) {
      if (targetSet && !targetSet.has(i + 1)) continue;
      const meta = doc.pages[i];
      const pageObj = await doc.readObject(meta.objNum);
      if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
        continue;
      }
      if (pageObj.value.map.has('Annots')) {
        strippedAnnotsCount++;
        const updatedPage = editTopLevelPdfDict(pageObj.rawBytes, new Map([['Annots', null]]));
        appender.writePlainObject(meta.objNum, updatedPage, getExistingGen(doc, meta.objNum));
      }
      if ((i + 1) % 48 === 0 || i === totalPages - 1) {
        onProgress?.(25 + Math.round(((i + 1) / Math.max(1, totalPages)) * 60), `Cleaning annotations (${i + 1}/${totalPages} pages)...`);
        await yieldIfNeeded();
      }
    }
  }

  let infoOverride: number | null | undefined = undefined;
  if (options.stripMetadata) {
    const infoObjId = doc.infoObjNum > 0 ? doc.infoObjNum : appender.allocObjId();
    appender.writePlainObject(infoObjId, '<< /Title () /Author () /Subject () /Keywords () /Creator (Smart PDF Studio) >>', doc.infoObjNum > 0 ? getExistingGen(doc, doc.infoObjNum) : 0);
    infoOverride = infoObjId;
  }

  const tailBytes = appender.buildTailBytes(doc, infoOverride);
  const blob = await assembleIncrementalPdfBlob(file, tailBytes, onProgress);
  return { blob, flattenedFormsCount, strippedAnnotsCount, totalPages };
}

// =========================================================================
// 7. Disk-Sliced Redact PDF Engine (60 MB – 650 MB, Split-Span + Rotated Exact)
// =========================================================================

export interface DiskRedactOptions {
  keywords?: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  detectEmails?: boolean;
  detectPhones?: boolean;
  detectCards?: boolean;
  detectSsn?: boolean;
  detectUrls?: boolean;
  boxColor?: string;
  overlayLabel?: string;
  pageRange?: string;
  manualZone?: {
    enabled: boolean;
    page: number | 'all';
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
  };
  manualZones?: Array<{
    page: number | 'all';
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
  }>;
}

interface TextItemSpan {
  str: string;
  tx: number;
  ty: number;
  width: number;
  height: number;
}

/**
 * Matches regexes against merged same-line PDF.js text runs so emails/phones/keywords
 * split across multiple PDF text operators are reliably caught and masked!
 */
export function findRedactionRectsOnPdfJsItems(
  rawItems: unknown[],
  combinedRegex: RegExp
): Array<{ x: number; y: number; w: number; h: number }> {
  const spans: TextItemSpan[] = [];
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== 'object' || !('str' in rawItem)) continue;
    const item = rawItem as { str?: string; transform?: number[]; width?: number; height?: number };
    const str = item.str || '';
    if (!str) continue;
    const tx = item.transform?.[4] ?? 0;
    const ty = item.transform?.[5] ?? 0;
    const estH = Math.max(8, item.height || Math.hypot(item.transform?.[2] || 0, item.transform?.[3] || 0) || 12);
    const estW = Math.max(estH * 0.35, item.width || str.length * estH * 0.52);
    spans.push({ str, tx, ty, width: estW, height: estH });
  }

  // Group text spans by visual baseline row (within 4pt Y tolerance)
  const rows: TextItemSpan[][] = [];
  for (const sp of spans) {
    let targetRow: TextItemSpan[] | null = null;
    for (let r = rows.length - 1; r >= Math.max(0, rows.length - 6); r--) {
      if (Math.abs(rows[r][0].ty - sp.ty) <= Math.max(4, sp.height * 0.38)) {
        targetRow = rows[r];
        break;
      }
    }
    if (targetRow) targetRow.push(sp);
    else rows.push([sp]);
  }

  const rects: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (const row of rows) {
    row.sort((a, b) => a.tx - b.tx);
    let combined = '';
    const segments: Array<{ start: number; end: number; span: TextItemSpan }> = [];

    for (let i = 0; i < row.length; i++) {
      const sp = row[i];
      if (i > 0) {
        const prev = row[i - 1];
        const gap = sp.tx - (prev.tx + prev.width);
        if (gap > Math.max(2.5, sp.height * 0.22) && !combined.endsWith(' ') && !sp.str.startsWith(' ')) {
          combined += ' ';
        }
      }
      const start = combined.length;
      combined += sp.str;
      segments.push({ start, end: combined.length, span: sp });
    }

    combinedRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = combinedRegex.exec(combined)) !== null) {
      const matchText = m[0];
      if (!matchText) {
        combinedRegex.lastIndex++;
        continue;
      }
      const mStart = m.index;
      const mEnd = m.index + matchText.length;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const seg of segments) {
        const oStart = Math.max(mStart, seg.start);
        const oEnd = Math.min(mEnd, seg.end);
        if (oEnd <= oStart) continue;
        const len = Math.max(1, seg.end - seg.start);
        const r0 = (oStart - seg.start) / len;
        const r1 = (oEnd - seg.start) / len;
        const sx0 = seg.span.tx + seg.span.width * r0;
        const sx1 = seg.span.tx + seg.span.width * r1;
        const sy0 = seg.span.ty - seg.span.height * 0.24;
        const sy1 = seg.span.ty + seg.span.height * 1.08;
        if (sx0 < minX) minX = sx0;
        if (sx1 > maxX) maxX = sx1;
        if (sy0 < minY) minY = sy0;
        if (sy1 > maxY) maxY = sy1;
      }

      if (Number.isFinite(minX) && maxX > minX) {
        rects.push({
          x: Math.max(0, minX - 2),
          y: Math.max(0, minY),
          w: Math.max(8, maxX - minX + 4),
          h: Math.max(10, maxY - minY),
        });
      }
    }
  }

  return rects;
}

export async function redactPdfDiskSlicedEngine(
  file: File,
  opts: DiskRedactOptions,
  onProgress?: (pct: number, msg: string) => void
): Promise<{ blob: Blob; matchCount: number; pagesAffected: number }> {
  onProgress?.(8, 'Indexing PDF for zero-copy redaction...');
  const doc = await getOrIndexDiskDocument(file);
  if (doc.hasEncrypt) throw new DiskSliceEncryptedPdfError();
  const totalPages = doc.pages.length;
  if (totalPages === 0) throw new Error('No pages found in PDF.');

  const targetSet =
    opts.pageRange && opts.pageRange.trim() && opts.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(opts.pageRange, totalPages))
      : null;

  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patternParts: string[] = [];
  const rawKeywords = (opts.keywords || '')
    .split(/[\n,;]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  for (const kw of rawKeywords) {
    const esc = escapeRegex(kw);
    patternParts.push(opts.wholeWord ? `\\b${esc}\\b` : esc);
  }
  if (opts.detectEmails) patternParts.push('[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}');
  if (opts.detectPhones) patternParts.push('(?:\\+?\\d{1,3}[\\s.-]?)?(?:\\(?\\d{3}\\)?[\\s.-]?)\\d{3}[\\s.-]?\\d{4}');
  if (opts.detectCards) patternParts.push('\\b(?:\\d[ -]*?){13,19}\\b');
  if (opts.detectSsn) patternParts.push('\\b\\d{3}[- ]\\d{2}[- ]\\d{4}\\b');
  if (opts.detectUrls) patternParts.push('(?:https?:\\/\\/|www\\.)[^\\s<>()]+');

  const rawRectsByPage = new Map<number, Array<{ x: number; y: number; w: number; h: number }>>();
  let matchCount = 0;

  if (patternParts.length > 0) {
    const combinedRegex = new RegExp(`(${patternParts.join('|')})`, opts.caseSensitive ? 'g' : 'gi');
    const pdfjsLib = await getPdfJs();
    onProgress?.(16, 'Streaming PDF pages to locate sensitive text...');
    const { pdf: pdfJsDoc, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, file);
    try {
      for (let i = 0; i < totalPages; i++) {
        const pNum = i + 1;
        if (targetSet && !targetSet.has(pNum)) continue;
        const jsPage = await pdfJsDoc.getPage(pNum);
        try {
          const txtContent = await jsPage.getTextContent();
          const pageRects = findRedactionRectsOnPdfJsItems(txtContent.items, combinedRegex);
          if (pageRects.length > 0) {
            rawRectsByPage.set(i, pageRects);
            matchCount += pageRects.length;
          }
        } finally {
          cleanupPdfJsPage(jsPage);
        }
        if ((i + 1) % 20 === 0 || i === totalPages - 1) {
          onProgress?.(16 + Math.round(((i + 1) / totalPages) * 44), `Scanning page ${i + 1}/${totalPages}...`);
          await yieldToMain();
        }
      }
    } finally {
      await cleanup();
    }
  }

  const allManualBoxes = [
    ...(opts.manualZones || []),
    ...(opts.manualZone?.enabled ? [opts.manualZone] : []),
  ];
  const manualByPage = new Map<number, Array<{ xPct: number; yPct: number; wPct: number; hPct: number }>>();
  for (const mz of allManualBoxes) {
    for (let i = 0; i < totalPages; i++) {
      const pNum = i + 1;
      if (targetSet && !targetSet.has(pNum)) continue;
      if (mz.page !== 'all' && mz.page !== pNum) continue;
      const arr = manualByPage.get(i) || [];
      arr.push(mz);
      manualByPage.set(i, arr);
      matchCount++;
    }
  }

  const affectedPages = Array.from(new Set([...rawRectsByPage.keys(), ...manualByPage.keys()])).sort((a, b) => a - b);
  if (affectedPages.length === 0) {
    const detached = await assembleIncrementalPdfBlob(file, new Uint8Array(0), onProgress);
    return { blob: detached, matchCount: 0, pagesAffected: 0 };
  }

  const appender = new IncrementalPdfAppender(doc);
  const boldFontId = appender.allocObjId();
  appender.writePlainObject(boldFontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const gsFullId = appender.allocObjId();
  appender.writePlainObject(gsFullId, '<< /Type /ExtGState /ca 1 /CA 1 >>');
  const prefixId = appender.allocObjId();
  appender.writeStreamObject(prefixId, '<<', ASCII_ENCODER.encode('q\n'));

  const fontsMap = new Map<string, number>([['SpsRdBold', boldFontId]]);
  const gsMap = new Map<string, number>([['SpsRdFull', gsFullId]]);
  const resRefCache = new Map<number, string>();

  const boxColorRaw = opts.boxColor || '#000000';
  const [br, bg, bb] =
    boxColorRaw === 'white'
      ? [1, 1, 1]
      : boxColorRaw === 'dark-navy'
        ? [0.03, 0.09, 0.22]
        : boxColorRaw === 'crimson'
          ? [0.55, 0.05, 0.1]
          : boxColorRaw === 'black'
            ? [0, 0, 0]
            : parseHexToPdfRgb(boxColorRaw, [0, 0, 0]);
  const isLightBox = br * 0.299 + bg * 0.587 + bb * 0.114 > 0.65;
  const [lr, lg, lb] = isLightBox ? [0.12, 0.12, 0.14] : [1, 1, 1];
  const labelStr = (opts.overlayLabel || '').trim();

  const drawBoxCmd = (x: number, y: number, w: number, h: number): string => {
    let s = `${fmtNum(br)} ${fmtNum(bg)} ${fmtNum(bb)} rg ${fmtNum(x)} ${fmtNum(y)} ${fmtNum(w)} ${fmtNum(h)} re f\n`;
    if (labelStr && w >= 24 && h >= 9) {
      const sz = Math.max(5.5, Math.min(10, h * 0.56));
      const tw = measureApproxFontWidth(labelStr, sz);
      if (tw <= w - 4) {
        s += `${fmtNum(lr)} ${fmtNum(lg)} ${fmtNum(lb)} rg\n`;
        s += pdfTextOp('SpsRdBold', sz, x + (w - tw) / 2, y + (h - sz * 0.72) / 2, labelStr);
      }
    }
    return s;
  };

  const yieldIfNeeded = createYieldController(40);
  for (let aIdx = 0; aIdx < affectedPages.length; aIdx++) {
    const i = affectedPages[aIdx];
    const meta = doc.pages[i];
    const pageObj = await doc.readObject(meta.objNum);
    if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
      continue;
    }

    const cmds: string[] = ['Q\nq\n/SpsRdFull gs\n'];

    // Auto-matched text rects are already in PDF raw user-space coordinates!
    const rawRects = rawRectsByPage.get(i);
    if (rawRects && rawRects.length > 0) {
      for (const rect of rawRects) {
        cmds.push(drawBoxCmd(rect.x, rect.y, rect.w, rect.h));
      }
    }

    // Manual percentage boxes are defined in visual space (CropBox + /Rotate aware)
    const manualBoxes = manualByPage.get(i);
    if (manualBoxes && manualBoxes.length > 0) {
      const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
      cmds.push(`q\n${getVisualToUserCtmString(geo)}\n`);
      for (const mz of manualBoxes) {
        const boxW = Math.max(12, (Math.max(2, Math.min(100, mz.wPct)) / 100) * geo.visW);
        const boxH = Math.max(10, (Math.max(2, Math.min(100, mz.hPct)) / 100) * geo.visH);
        const boxX = (Math.max(0, Math.min(98, mz.xPct)) / 100) * geo.visW;
        const topDist = (Math.max(0, Math.min(98, mz.yPct)) / 100) * geo.visH;
        const boxY = Math.max(0, geo.visH - topDist - boxH);
        cmds.push(drawBoxCmd(boxX, boxY, boxW, boxH));
      }
      cmds.push('Q\n');
    }
    cmds.push('Q\n');

    const overlayObjId = appender.allocObjId();
    appender.writeStreamObject(overlayObjId, '<<', ASCII_ENCODER.encode(cmds.join('')));

    const newResRef = await injectPageOverlayResources(
      doc,
      appender,
      pageObj.value,
      pageObj.rawBytes,
      meta.inheritedRaw,
      fontsMap,
      gsMap,
      resRefCache
    );
    const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
    const updatedPageBytes = editTopLevelPdfDict(
      pageObj.rawBytes,
      new Map([
        ['Resources', newResRef],
        ['Contents', `[${prefixId} 0 R ${existingRefs.join(' ')} ${overlayObjId} 0 R]`],
      ])
    );
    appender.writePlainObject(meta.objNum, updatedPageBytes, getExistingGen(doc, meta.objNum));

    if ((aIdx + 1) % 32 === 0 || aIdx === affectedPages.length - 1) {
      onProgress?.(62 + Math.round(((aIdx + 1) / affectedPages.length) * 30), `Masking page ${aIdx + 1}/${affectedPages.length}...`);
      await yieldIfNeeded();
    }
  }

  const tailBytes = appender.buildTailBytes(doc);
  const blob = await assembleIncrementalPdfBlob(file, tailBytes, onProgress);
  return { blob, matchCount, pagesAffected: affectedPages.length };
}
