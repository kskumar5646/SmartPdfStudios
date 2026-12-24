/**
 * True Zero-RAM Disk-Sliced PDF Page Manipulation Engines (Supports 35 MB – 6 GB+ PDFs)
 *
 * Powers heavy-file operations for:
 * 1. Rotate PDF (with global scope AND per-page rotation overrides)
 * 2. Page Numbers (CropBox + /Rotate aware, incremental update)
 * 3. Crop PDF (visual-direction + /Rotate aware, trims stale Trim/Bleed/Art boxes)
 * 4. Resize PDF (CropBox + /Rotate aware affine CTM wrapper, proportional fit/fill/center)
 * 5. Organize PDF (OPFS disk-streamed reorder, duplicate, delete, blank-page insert, per-page rotate, page numbers)
 */

import { registerBlobStreamDescriptor } from '../shared';
import { PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import { registerCancelableTask } from './workerRegistry';
import { parseOrderedPagesInput } from './pdfHeavyShared';
import {
  bytesToLatin1,
  collectIndirectRefsFromBytes,
  DiskPageMeta,
  DiskSliceEncryptedPdfError,
  getOrIndexDiskDocument,
  ParsedDiskObject,
  parsePdfValue,
  PdfDiskDocument,
  PdfVal,
  readTokenBounds,
  rewritePdfValueBytes,
} from './diskSlicePdfSplitter';
import {
  createYieldController,
  OpfsDiskStreamWriter,
  SequentialDiskReader,
} from './opfsDiskStreamWriter';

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
    else out += ' ';
  }
  return out;
}

/**
 * Standard Helvetica (Adobe AFM) character widths in 1/1000 em units
 * for accurate left / center / right alignment of page numbers.
 */
function measureHelveticaWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch >= '0' && ch <= '9') units += 556;
    else if (ch === ' ') units += 278;
    else if (ch === '-' || ch === '\u2013') units += 333;
    else if (ch === '\u2014') units += 1000;
    else if (ch === '/') units += 278;
    else if (ch === 'P') units += 667;
    else if (ch === 'a' || ch === 'e' || ch === 'g' || ch === 'o') units += 556;
    else if (ch === 'f') units += 278;
    else if (ch === 'i' || ch === 'l') units += 222;
    else if (ch === 't' || ch === 'r') units += 333;
    else if (ch === 'm' || ch === 'w') units += 778;
    else if (ch === 'M' || ch === 'W') units += 833;
    else if (ch >= 'A' && ch <= 'Z') units += 667;
    else units += 520;
  }
  return (units / 1000) * fontSize;
}

function parseHexToPdfRgb(hex?: string): [number, number, number] {
  const clean = (hex || '#334155').replace('#', '').trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return [0.2, 0.255, 0.333];
  }
  return [r / 255, g / 255, b / 255];
}

/**
 * Surgically replaces, inserts, or removes (`null`) top-level keys inside a PDF dictionary.
 * Preserves all untouched binary strings, hex strings, nested dicts, and indirect refs byte-for-byte.
 */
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

  buildTailBytes(doc: PdfDiskDocument): Uint8Array {
    const infoPart = doc.infoObjNum > 0 ? ` /Info ${doc.infoObjNum} 0 R` : '';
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
  onProgress?: (pct: number, msg: string) => void,
  checkCancelled?: () => void
): Promise<Blob> {
  checkCancelled?.();
  const totalBytes = file.size + tailBytes.byteLength;
  if (file.size <= 24 * 1024 * 1024) {
    const ab = await file.arrayBuffer();
    checkCancelled?.();
    return tailBytes.byteLength > 0
      ? new Blob([ab, tailBytes as unknown as BlobPart], { type: 'application/pdf' })
      : new Blob([ab], { type: 'application/pdf' });
  }

  onProgress?.(94, 'Writing self-contained PDF to browser storage...');
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: totalBytes,
    allowZeroCopyFallback: true,
    useSyncWorker: true,
  });
  try {
    await writer.writeFileSlice(file, 0, file.size, (written, total) => {
      checkCancelled?.();
      const pct = Math.min(98, 94 + Math.round((written / Math.max(1, total)) * 4));
      onProgress?.(pct, 'Finalizing self-contained PDF output...');
    });
    checkCancelled?.();
    if (tailBytes.byteLength > 0) {
      await writer.writeBytes(tailBytes);
    }
    checkCancelled?.();
    const finalized = await writer.finish('application/pdf');
    if (finalized && finalized.size === totalBytes) {
      return finalized;
    }
  } catch (err) {
    await writer.abort().catch(() => {});
    if (err instanceof Error && err.message === PROCESSING_CANCELLED_TOKEN) {
      throw err;
    }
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

/**
 * Returns the exact 6-element PDF CTM `[a, b, c, d, e, f]` mapping visual page coordinates
 * `(vx, vy)` (bottom-left `(0,0)`, width `visW`, height `visH`) to PDF user-space `(ux, uy)`.
 */
function getVisualToUserCtm(geo: PageGeometry): [number, number, number, number, number, number] {
  const { x: cx, y: cy, width: w, height: h, rotate } = geo;
  if (rotate === 90) return [0, 1, -1, 0, cx + w, cy];
  if (rotate === 180) return [-1, 0, 0, -1, cx + w, cy + h];
  if (rotate === 270) return [0, -1, 1, 0, cx, cy + h];
  return [1, 0, 0, 1, cx, cy];
}

function mapVisualPointToUser(geo: PageGeometry, vx: number, vy: number): [number, number] {
  const [a, b, c, d, e, f] = getVisualToUserCtm(geo);
  return [a * vx + c * vy + e, b * vx + d * vy + f];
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

async function injectFontResourceOnPage(
  doc: PdfDiskDocument,
  appender: IncrementalPdfAppender,
  pageDictVal: Extract<PdfVal, { type: 'dict' }>,
  pageRawBytes: Uint8Array,
  inheritedRaw: Map<string, Uint8Array>,
  fontKey: string,
  fontObjId: number,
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

  if (!resDictBytes || !resDictVal) {
    const newResId = appender.allocObjId();
    appender.writePlainObject(newResId, `<< /Font << /${fontKey} ${fontObjId} 0 R >> >>`);
    return `${newResId} 0 R`;
  }

  const fontVal = resDictVal.map.get('Font');
  let fontDictBytes: Uint8Array | null = null;
  if (fontVal && typeof fontVal === 'object' && fontVal.type === 'dict') {
    const b = resDictVal.rawEntries.get('Font');
    if (b) fontDictBytes = resDictBytes.slice(b.start, b.end);
  } else if (fontVal && typeof fontVal === 'object' && fontVal.type === 'ref') {
    const loaded = await doc.readObject(fontVal.num);
    if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
      fontDictBytes = loaded.rawBytes;
    }
  }

  let newFontEntryVal: string;
  if (!fontDictBytes) {
    newFontEntryVal = `<< /${fontKey} ${fontObjId} 0 R >>`;
  } else {
    const editedFont = editTopLevelPdfDict(fontDictBytes, new Map([[fontKey, `${fontObjId} 0 R`]]));
    const newFontDictId = appender.allocObjId();
    appender.writePlainObject(newFontDictId, editedFont);
    newFontEntryVal = `${newFontDictId} 0 R`;
  }

  const updatedResBytes = editTopLevelPdfDict(resDictBytes, new Map([['Font', newFontEntryVal]]));
  const newResId = appender.allocObjId();
  appender.writePlainObject(newResId, updatedResBytes);
  const resRefStr = `${newResId} 0 R`;
  if (sourceResRefNum > 0) {
    resRefCache.set(sourceResRefNum, resRefStr);
  }
  return resRefStr;
}

function buildPageNumberOverlayStream(
  geo: PageGeometry,
  label: string,
  position:
    | 'bottom-center'
    | 'bottom-right'
    | 'bottom-left'
    | 'top-center'
    | 'top-right'
    | 'top-left',
  fontSize: number,
  rgb: [number, number, number],
  marginPreset: 'compact' | 'normal' | 'wide',
  fontKey: string,
  closeOriginalQ: boolean
): Uint8Array {
  const marginX = marginPreset === 'compact' ? 22 : marginPreset === 'wide' ? 46 : 32;
  const marginY = marginPreset === 'compact' ? 14 : marginPreset === 'wide' ? 32 : 20;
  const safeText = escapePdfLiteralString(label);
  const textWidth = measureHelveticaWidth(label, fontSize);

  let vx = (geo.visW - textWidth) / 2;
  let vy = marginY;

  if (position.startsWith('top')) {
    vy = Math.max(marginY, geo.visH - marginY - fontSize * 0.85);
  } else {
    vy = Math.min(geo.visH - fontSize, marginY);
  }

  if (position.endsWith('left')) {
    vx = marginX;
  } else if (position.endsWith('right')) {
    vx = Math.max(marginX, geo.visW - marginX - textWidth);
  } else {
    vx = Math.max(8, (geo.visW - textWidth) / 2);
  }

  const [a, b, c, d, e, f] = getVisualToUserCtm(geo);
  const prefix = closeOriginalQ ? 'Q\n' : '';
  const stream =
    `${prefix}q\n` +
    `${fmtNum(a)} ${fmtNum(b)} ${fmtNum(c)} ${fmtNum(d)} ${fmtNum(e)} ${fmtNum(f)} cm\n` +
    `BT\n` +
    `/${fontKey} ${fmtNum(fontSize)} Tf\n` +
    `${fmtNum(rgb[0])} ${fmtNum(rgb[1])} ${fmtNum(rgb[2])} rg\n` +
    `1 0 0 1 ${fmtNum(vx)} ${fmtNum(vy)} Tm\n` +
    `(${safeText}) Tj\n` +
    `ET\nQ\n`;
  return ASCII_ENCODER.encode(stream);
}

// =========================================================================
// 1. Rotate PDF (Zero-RAM, supports ALL scopes + per-page overrides!)
// =========================================================================

export async function rotatePdfPerPageDiskSlicedEngine(
  file: File,
  angleDeg: number,
  options?: {
    scope?: 'all' | 'odd' | 'even' | 'landscape' | 'portrait' | 'custom';
    customRange?: string;
    perPageOverrides?: Record<number, number>;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
    options?.onProgress?.(10, `Indexing ${fileMb} MB PDF for zero-copy rotation...`);

    let doc: PdfDiskDocument;
    try {
      doc = await getOrIndexDiskDocument(file, options?.onProgress);
    } catch (err) {
      if (err instanceof DiskSliceEncryptedPdfError) {
        throw new Error('This heavy PDF is password-encrypted. Please unlock it first with Unlock PDF.');
      }
      throw err;
    }
    checkCancelled();

    const totalPages = doc.pages.length;
    if (totalPages === 0) throw new Error('Could not find any pages in this PDF.');

    const scope = options?.scope || 'all';
    const overrides = options?.perPageOverrides;
    const hasOverrides = Boolean(overrides && Object.values(overrides).some((v) => v % 360 !== 0));
    const customSet =
      !hasOverrides && scope === 'custom' && options?.customRange?.trim()
        ? new Set(parseOrderedPagesInput(options.customRange, totalPages))
        : null;

    const appender = new IncrementalPdfAppender(doc);
    const yieldIfNeeded = createYieldController(45);
    let rotatedCount = 0;

    for (let i = 0; i < totalPages; i++) {
      if (i % 24 === 0) checkCancelled();
      const pNum = i + 1;
      const meta = doc.pages[i];
      const pageObj = await doc.readObject(meta.objNum);
      if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
        continue;
      }

      const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
      let deltaAngle = 0;

      if (hasOverrides && overrides) {
        const ov = overrides[pNum] || 0;
        deltaAngle = ((ov % 360) + 360) % 360;
      } else {
        let apply = false;
        if (scope === 'all') apply = true;
        else if (scope === 'odd') apply = pNum % 2 === 1;
        else if (scope === 'even') apply = pNum % 2 === 0;
        else if (scope === 'custom') apply = customSet ? customSet.has(pNum) : true;
        else if (scope === 'landscape') apply = geo.visW > geo.visH;
        else if (scope === 'portrait') apply = geo.visH >= geo.visW;
        if (apply) deltaAngle = ((angleDeg % 360) + 360) % 360;
      }

      if (deltaAngle === 0) continue;

      const newRot = (((geo.rotate + deltaAngle) % 360) + 360) % 360;
      const updatedDict = editTopLevelPdfDict(pageObj.rawBytes, new Map([['Rotate', String(newRot)]]));
      const xr = doc.xref.get(meta.objNum);
      const pageGen = xr && xr.type === 1 ? xr.field2 : 0;
      appender.writePlainObject(meta.objNum, updatedDict, pageGen);
      rotatedCount++;

      if (rotatedCount % 120 === 0 || i === totalPages - 1) {
        options?.onProgress?.(
          Math.min(92, 45 + Math.round(((i + 1) / totalPages) * 47)),
          `Rotating page ${i + 1} of ${totalPages}...`
        );
        await yieldIfNeeded();
        checkCancelled();
      }
    }

    checkCancelled();
    if (rotatedCount === 0) {
      return await assembleIncrementalPdfBlob(file, new Uint8Array(0), options?.onProgress, checkCancelled);
    }

    const tailBytes = appender.buildTailBytes(doc);
    return await assembleIncrementalPdfBlob(file, tailBytes, options?.onProgress, checkCancelled);
  } finally {
    unregisterCancel();
  }
}

// =========================================================================
// 2. Page Numbers (Zero-RAM, CropBox + /Rotate aware!)
// =========================================================================

function toRomanNumeralDisk(num: number): string {
  const n = Math.max(1, Math.min(3999, Math.floor(num)));
  const vals: Array<[number, string]> = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let rem = n;
  let out = '';
  for (const [v, sym] of vals) {
    while (rem >= v) {
      out += sym;
      rem -= v;
    }
  }
  return out;
}

export async function addPageNumbersDiskSlicedEngine(
  file: File,
  position:
    | 'bottom-center'
    | 'bottom-right'
    | 'bottom-left'
    | 'top-center'
    | 'top-right'
    | 'top-left' = 'bottom-center',
  startingNumber = 1,
  options?: {
    format?: 'page-n-of-total' | 'n-only' | 'dash-n-dash' | 'page-n' | 'roman';
    fontSize?: number;
    skipFirstPage?: boolean;
    color?: string;
    marginPreset?: 'compact' | 'normal' | 'wide';
    pageRange?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
    options?.onProgress?.(10, `Indexing ${fileMb} MB PDF for zero-copy page numbering...`);

    let doc: PdfDiskDocument;
    try {
      doc = await getOrIndexDiskDocument(file, options?.onProgress);
    } catch (err) {
      if (err instanceof DiskSliceEncryptedPdfError) {
        throw new Error('This heavy PDF is password-encrypted. Please unlock it first with Unlock PDF.');
      }
      throw err;
    }
    checkCancelled();

    const totalPages = doc.pages.length;
    if (totalPages === 0) throw new Error('Could not find any pages in this PDF.');

    const format = options?.format || 'page-n-of-total';
    const fontSize = Math.max(7, Math.min(26, options?.fontSize || 10));
    const skipFirst = Boolean(options?.skipFirstPage);
    const marginPreset = options?.marginPreset || 'normal';
    const rgb = parseHexToPdfRgb(options?.color || '#334155');

    let targetSet: Set<number> | null = null;
    if (options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all') {
      const parsed = parseOrderedPagesInput(options.pageRange, totalPages);
      if (parsed.length > 0) targetSet = new Set(parsed);
    }

    const appender = new IncrementalPdfAppender(doc);
    const fontKey = 'F_SPN';
    const fontObjId = appender.allocObjId();
    appender.writePlainObject(
      fontObjId,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
    );
    const qPrefixId = appender.allocObjId();
    appender.writeStreamObject(qPrefixId, '<<', ASCII_ENCODER.encode('q\n'));

    const resRefCache = new Map<number, string>();
    const yieldIfNeeded = createYieldController(45);
    let stampedCount = 0;

    for (let i = 0; i < totalPages; i++) {
      if (i % 24 === 0) checkCancelled();
      const pageOneBased = i + 1;
      if (skipFirst && i === 0) continue;
      if (targetSet && !targetSet.has(pageOneBased)) continue;

      const meta = doc.pages[i];
      const pageObj = await doc.readObject(meta.objNum);
      if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
        continue;
      }

      const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
      const displayNum = startingNumber + i - (skipFirst ? 1 : 0);
      const totalDisplay = totalPages + startingNumber - 1 - (skipFirst ? 1 : 0);
      let label = `Page ${displayNum} of ${Math.max(displayNum, totalDisplay)}`;
      if (format === 'n-only') label = `${displayNum}`;
      else if (format === 'dash-n-dash') label = `- ${displayNum} -`;
      else if (format === 'page-n') label = `Page ${displayNum}`;
      else if (format === 'roman') label = toRomanNumeralDisk(displayNum);

      const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
      const overlayBytes = buildPageNumberOverlayStream(
        geo,
        label,
        position,
        fontSize,
        rgb,
        marginPreset,
        fontKey,
        existingRefs.length > 0
      );
      const overlayObjId = appender.allocObjId();
      appender.writeStreamObject(overlayObjId, '<<', overlayBytes);

      const newContentsVal =
        existingRefs.length === 0
          ? `[ ${overlayObjId} 0 R ]`
          : `[ ${qPrefixId} 0 R ${existingRefs.join(' ')} ${overlayObjId} 0 R ]`;

      const newResRef = await injectFontResourceOnPage(
        doc,
        appender,
        pageObj.value,
        pageObj.rawBytes,
        meta.inheritedRaw,
        fontKey,
        fontObjId,
        resRefCache
      );

      const updatedPageBytes = editTopLevelPdfDict(
        pageObj.rawBytes,
        new Map<string, string | null>([
          ['Contents', newContentsVal],
          ['Resources', newResRef],
        ])
      );
      const xr = doc.xref.get(meta.objNum);
      const pageGen = xr && xr.type === 1 ? xr.field2 : 0;
      appender.writePlainObject(meta.objNum, updatedPageBytes, pageGen);
      stampedCount++;

      if (stampedCount % 80 === 0 || i === totalPages - 1) {
        options?.onProgress?.(
          Math.min(92, 42 + Math.round(((i + 1) / totalPages) * 50)),
          `Numbering page ${i + 1} of ${totalPages}...`
        );
        await yieldIfNeeded();
        checkCancelled();
      }
    }

    checkCancelled();
    if (stampedCount === 0) {
      return await assembleIncrementalPdfBlob(file, new Uint8Array(0), options?.onProgress, checkCancelled);
    }

    const tailBytes = appender.buildTailBytes(doc);
    return await assembleIncrementalPdfBlob(file, tailBytes, options?.onProgress, checkCancelled);
  } finally {
    unregisterCancel();
  }
}

// =========================================================================
// 3. Crop PDF (Zero-RAM, /Rotate-aware visual margins, strips stale boxes)
// =========================================================================

export async function cropPdfDiskSlicedEngine(
  file: File,
  options: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
    pageRange?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
    options?.onProgress?.(10, `Indexing ${fileMb} MB PDF for lossless zero-copy cropping...`);

    let doc: PdfDiskDocument;
    try {
      doc = await getOrIndexDiskDocument(file, options?.onProgress);
    } catch (err) {
      if (err instanceof DiskSliceEncryptedPdfError) {
        throw new Error('This heavy PDF is password-encrypted. Please unlock it first with Unlock PDF.');
      }
      throw err;
    }
    checkCancelled();

    const totalPages = doc.pages.length;
    if (totalPages === 0) throw new Error('Could not find any pages in this PDF.');

    let pctTop = Math.max(0, Math.min(47, options.top ?? 0)) / 100;
    let pctBottom = Math.max(0, Math.min(47, options.bottom ?? 0)) / 100;
    let pctLeft = Math.max(0, Math.min(47, options.left ?? 0)) / 100;
    let pctRight = Math.max(0, Math.min(47, options.right ?? 0)) / 100;

    if (pctLeft + pctRight > 0.94) {
      const k = 0.94 / (pctLeft + pctRight);
      pctLeft *= k;
      pctRight *= k;
    }
    if (pctTop + pctBottom > 0.94) {
      const k = 0.94 / (pctTop + pctBottom);
      pctTop *= k;
      pctBottom *= k;
    }

    let targetSet: Set<number> | null = null;
    if (options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all') {
      const parsed = parseOrderedPagesInput(options.pageRange, totalPages);
      if (parsed.length > 0) targetSet = new Set(parsed);
    }

    const appender = new IncrementalPdfAppender(doc);
    const yieldIfNeeded = createYieldController(45);
    let croppedCount = 0;

    for (let i = 0; i < totalPages; i++) {
      if (i % 24 === 0) checkCancelled();
      const pageOneBased = i + 1;
      if (targetSet && !targetSet.has(pageOneBased)) continue;

      const meta = doc.pages[i];
      const pageObj = await doc.readObject(meta.objNum);
      if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
        continue;
      }

      const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
      const vx1 = geo.visW * pctLeft;
      const vx2 = Math.max(vx1 + 20, geo.visW * (1 - pctRight));
      const vy1 = geo.visH * pctBottom;
      const vy2 = Math.max(vy1 + 20, geo.visH * (1 - pctTop));

      const [ux1, uy1] = mapVisualPointToUser(geo, vx1, vy1);
      const [ux2, uy2] = mapVisualPointToUser(geo, vx2, vy2);
      const xMin = Math.min(ux1, ux2);
      const yMin = Math.min(uy1, uy2);
      const xMax = Math.max(ux1, ux2);
      const yMax = Math.max(uy1, uy2);

      const boxStr = `[ ${fmtNum(xMin)} ${fmtNum(yMin)} ${fmtNum(xMax)} ${fmtNum(yMax)} ]`;
      const updatedPageBytes = editTopLevelPdfDict(
        pageObj.rawBytes,
        new Map<string, string | null>([
          ['CropBox', boxStr],
          ['MediaBox', boxStr],
          ['TrimBox', null],
          ['BleedBox', null],
          ['ArtBox', null],
        ])
      );
      const xr = doc.xref.get(meta.objNum);
      const pageGen = xr && xr.type === 1 ? xr.field2 : 0;
      appender.writePlainObject(meta.objNum, updatedPageBytes, pageGen);
      croppedCount++;

      if (croppedCount % 120 === 0 || i === totalPages - 1) {
        options?.onProgress?.(
          Math.min(92, 42 + Math.round(((i + 1) / totalPages) * 50)),
          `Cropping page ${i + 1} of ${totalPages}...`
        );
        await yieldIfNeeded();
        checkCancelled();
      }
    }

    checkCancelled();
    if (croppedCount === 0) {
      return await assembleIncrementalPdfBlob(file, new Uint8Array(0), options?.onProgress, checkCancelled);
    }

    const tailBytes = appender.buildTailBytes(doc);
    return await assembleIncrementalPdfBlob(file, tailBytes, options?.onProgress, checkCancelled);
  } finally {
    unregisterCancel();
  }
}

// =========================================================================
// 4. Resize PDF (Zero-RAM, CropBox + /Rotate aware affine CTM wrapper)
// =========================================================================

const RESIZE_DIMENSIONS: Record<'A4' | 'Letter' | 'Legal' | 'A3' | 'A5' | 'Tabloid', [number, number]> = {
  A4: [595.28, 841.89],
  Letter: [612, 792],
  Legal: [612, 1008],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
  Tabloid: [792, 1224],
};

export async function resizePdfDiskSlicedEngine(
  file: File,
  sizeName: 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5' | 'Tabloid' = 'A4',
  options?: {
    orientation?: 'auto' | 'portrait' | 'landscape';
    scaleMode?: 'fit' | 'fill' | 'center';
    marginPt?: number;
    pageRange?: string;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  let isCancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    isCancelled = true;
  });
  const checkCancelled = () => {
    if (isCancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
    options?.onProgress?.(10, `Indexing ${fileMb} MB PDF for zero-copy page resizing...`);

    let doc: PdfDiskDocument;
    try {
      doc = await getOrIndexDiskDocument(file, options?.onProgress);
    } catch (err) {
      if (err instanceof DiskSliceEncryptedPdfError) {
        throw new Error('This heavy PDF is password-encrypted. Please unlock it first with Unlock PDF.');
      }
      throw err;
    }
    checkCancelled();

    const totalPages = doc.pages.length;
    if (totalPages === 0) throw new Error('Could not find any pages in this PDF.');

    const [baseW, baseH] = RESIZE_DIMENSIONS[sizeName] || RESIZE_DIMENSIONS.A4;
    const orientation = options?.orientation || 'auto';
    const scaleMode = options?.scaleMode || 'fit';
    const marginPt = Math.max(0, Math.min(144, options?.marginPt ?? 0));

    let targetSet: Set<number> | null = null;
    if (options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all') {
      const parsed = parseOrderedPagesInput(options.pageRange, totalPages);
      if (parsed.length > 0) targetSet = new Set(parsed);
    }

    const appender = new IncrementalPdfAppender(doc);
    const qSuffixId = appender.allocObjId();
    appender.writeStreamObject(qSuffixId, '<<', ASCII_ENCODER.encode('\nQ\n'));

    const yieldIfNeeded = createYieldController(45);
    let resizedCount = 0;

    for (let i = 0; i < totalPages; i++) {
      if (i % 24 === 0) checkCancelled();
      const pageOneBased = i + 1;
      if (targetSet && !targetSet.has(pageOneBased)) continue;

      const meta = doc.pages[i];
      const pageObj = await doc.readObject(meta.objNum);
      if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
        continue;
      }

      const geo = await resolvePageGeometry(doc, pageObj.value, meta.inheritedRaw);
      const isSrcLandscape = geo.visW > geo.visH;
      const useLandscape =
        orientation === 'landscape' || (orientation === 'auto' && isSrcLandscape);

      const targetW = useLandscape ? Math.max(baseW, baseH) : Math.min(baseW, baseH);
      const targetH = useLandscape ? Math.min(baseW, baseH) : Math.max(baseW, baseH);

      const availW = Math.max(10, targetW - marginPt * 2);
      const availH = Math.max(10, targetH - marginPt * 2);

      let s: number;
      if (scaleMode === 'fill') {
        s = Math.max(availW / geo.visW, availH / geo.visH);
      } else if (scaleMode === 'center') {
        s = Math.min(1, availW / geo.visW, availH / geo.visH);
      } else {
        s = Math.min(availW / geo.visW, availH / geo.visH);
      }

      const drawW = geo.visW * s;
      const drawH = geo.visH * s;
      const dx = (targetW - drawW) / 2;
      const dy = (targetH - drawH) / 2;

      let a = s;
      let b = 0;
      let c = 0;
      let d = s;
      let e = dx - s * geo.x;
      let f = dy - s * geo.y;

      if (geo.rotate === 90) {
        a = 0;
        b = -s;
        c = s;
        d = 0;
        e = dx - s * geo.y;
        f = dy + s * (geo.x + geo.width);
      } else if (geo.rotate === 180) {
        a = -s;
        b = 0;
        c = 0;
        d = -s;
        e = dx + s * (geo.x + geo.width);
        f = dy + s * (geo.y + geo.height);
      } else if (geo.rotate === 270) {
        a = 0;
        b = s;
        c = -s;
        d = 0;
        e = dx + s * (geo.y + geo.height);
        f = dy - s * geo.x;
      }

      const existingRefs = await resolveExistingContentsRefs(doc, pageObj.value);
      const clipX = scaleMode === 'fill' && marginPt > 0 ? marginPt : 0;
      const clipY = scaleMode === 'fill' && marginPt > 0 ? marginPt : 0;
      const clipW = scaleMode === 'fill' && marginPt > 0 ? availW : targetW;
      const clipH = scaleMode === 'fill' && marginPt > 0 ? availH : targetH;

      const prefixStr =
        `q\n` +
        `${fmtNum(clipX)} ${fmtNum(clipY)} ${fmtNum(clipW)} ${fmtNum(clipH)} re W n\n` +
        `${fmtNum(a)} ${fmtNum(b)} ${fmtNum(c)} ${fmtNum(d)} ${fmtNum(e)} ${fmtNum(f)} cm\n` +
        `${fmtNum(geo.x)} ${fmtNum(geo.y)} ${fmtNum(geo.width)} ${fmtNum(geo.height)} re W n\n`;

      const updates = new Map<string, string | null>([
        ['MediaBox', `[ 0 0 ${fmtNum(targetW)} ${fmtNum(targetH)} ]`],
        ['CropBox', null],
        ['TrimBox', null],
        ['BleedBox', null],
        ['ArtBox', null],
        ['Rotate', '0'],
      ]);

      if (existingRefs.length > 0) {
        const prefixObjId = appender.allocObjId();
        appender.writeStreamObject(prefixObjId, '<<', ASCII_ENCODER.encode(prefixStr));
        updates.set('Contents', `[ ${prefixObjId} 0 R ${existingRefs.join(' ')} ${qSuffixId} 0 R ]`);
      }

      const updatedPageBytes = editTopLevelPdfDict(pageObj.rawBytes, updates);
      const xr = doc.xref.get(meta.objNum);
      const pageGen = xr && xr.type === 1 ? xr.field2 : 0;
      appender.writePlainObject(meta.objNum, updatedPageBytes, pageGen);
      resizedCount++;

      if (resizedCount % 100 === 0 || i === totalPages - 1) {
        options?.onProgress?.(
          Math.min(92, 42 + Math.round(((i + 1) / totalPages) * 50)),
          `Resizing page ${i + 1} of ${totalPages} to ${sizeName}...`
        );
        await yieldIfNeeded();
        checkCancelled();
      }
    }

    checkCancelled();
    if (resizedCount === 0) {
      return await assembleIncrementalPdfBlob(file, new Uint8Array(0), options?.onProgress, checkCancelled);
    }

    const tailBytes = appender.buildTailBytes(doc);
    return await assembleIncrementalPdfBlob(file, tailBytes, options?.onProgress, checkCancelled);
  } finally {
    unregisterCancel();
  }
}

// =========================================================================
// 5. Organize PDF (Full-Featured OPFS Disk-Streamed Builder:
//    Reorder, Duplicate, Delete, Blank Pages, Per-Page Rotate, Page Numbers)
// =========================================================================

export interface DiskOrganizePageStep {
  sourcePage: number | 'blank';
  rotation: number;
}

export async function organizePdfDiskSlicedEngine(
  file: File,
  plan: DiskOrganizePageStep[],
  options?: {
    addPageNumbers?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<Blob> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
  const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
  options?.onProgress?.(8, `Indexing ${fileMb} MB PDF for fast streaming...`);

  let doc: PdfDiskDocument;
  try {
    doc = await getOrIndexDiskDocument(file, (pct, msg) =>
      options?.onProgress?.(Math.min(30, pct), msg)
    );
  } catch (err) {
    if (err instanceof DiskSliceEncryptedPdfError) {
      throw new Error('This heavy PDF is password-encrypted. Please unlock it first with Unlock PDF.');
    }
    throw err;
  }
  checkCancelled();

  const totalSourcePages = doc.pages.length;
  if (totalSourcePages === 0) throw new Error('Could not find any pages in this PDF.');

  const validPlan = plan.filter(
    (s) => s.sourcePage === 'blank' || (typeof s.sourcePage === 'number' && s.sourcePage >= 1 && s.sourcePage <= totalSourcePages)
  );
  if (validPlan.length === 0) {
    throw new Error('At least 1 page is required to build the organized PDF.');
  }

  const yieldIfNeeded = createYieldController(45);
  const selectedPageObjSet = new Set<number>();
  const usedSourceMetas: DiskPageMeta[] = [];
  const seenMetaObj = new Set<number>();

  for (const step of validPlan) {
    if (step.sourcePage !== 'blank') {
      const meta = doc.pages[step.sourcePage - 1];
      if (meta && !seenMetaObj.has(meta.objNum)) {
        seenMetaObj.add(meta.objNum);
        selectedPageObjSet.add(meta.objNum);
        usedSourceMetas.push(meta);
      }
    }
  }

  // Exclude all /Pages tree nodes and unselected /Page nodes
  const excludedObjSet = new Set<number>();
  for (const n of doc.allPagesTreeObjNums) excludedObjSet.add(n);
  for (const n of doc.allPageObjNums) {
    if (!selectedPageObjSet.has(n)) excludedObjSet.add(n);
  }

  // 1. Offset-Sorted Batched BFS for reachable dependencies of all kept source pages
  const reachable = new Set<number>();
  const bfsQueue: number[] = [];
  const enqueue = (objNum: number) => {
    if (objNum <= 0 || reachable.has(objNum) || excludedObjSet.has(objNum)) return;
    if (!doc.xref.get(objNum)) return;
    reachable.add(objNum);
    bfsQueue.push(objNum);
  };

  for (const meta of usedSourceMetas) {
    enqueue(meta.objNum);
    for (const r of meta.inheritedRefs) enqueue(r);
  }

  const parsedCache = new Map<number, ParsedDiskObject>();
  let visitedCount = 0;
  let qHead = 0;
  const BFS_BATCH = 64;

  while (qHead < bfsQueue.length) {
    checkCancelled();
    const batchEnd = Math.min(bfsQueue.length, qHead + BFS_BATCH);
    const batchIds = bfsQueue.slice(qHead, batchEnd);
    qHead = batchEnd;

    if (batchIds.length > 2) {
      batchIds.sort((a, b) => {
        const ea = doc.xref.get(a);
        const eb = doc.xref.get(b);
        const oa = ea && ea.type === 1 ? ea.field1 : 0;
        const ob = eb && eb.type === 1 ? eb.field1 : 0;
        return oa - ob;
      });
    }

    const loadedBatch = await Promise.all(batchIds.map((id) => doc.readObject(id)));
    for (let i = 0; i < batchIds.length; i++) {
      const currObjNum = batchIds[i];
      const parsed = loadedBatch[i];
      if (!parsed) continue;
      parsedCache.set(currObjNum, parsed);

      const bytesToScan = parsed.kind === 'stream' ? parsed.dictBytes : parsed.rawBytes;
      const refs = collectIndirectRefsFromBytes(bytesToScan, {
        skipLengthKey: parsed.kind === 'stream',
        isPageDict: selectedPageObjSet.has(currObjNum),
      });
      for (const r of refs) enqueue(r);
      visitedCount++;
    }

    if (visitedCount % 256 < BFS_BATCH) {
      options?.onProgress?.(
        Math.min(50, 30 + Math.round((visitedCount / Math.max(visitedCount + (bfsQueue.length - qHead), 1)) * 20)),
        `Scanning PDF objects (${visitedCount})...`
      );
      await yieldIfNeeded();
    }
  }

  // Resolve geometry for each used source page before clearing read cache
  const sourceGeoByObj = new Map<number, PageGeometry>();
  const sourceContentsOldNums = new Map<number, number[]>();
  const sourceResOldBytes = new Map<number, { dictBytes: Uint8Array; dictVal: Extract<PdfVal, { type: 'dict' }>; oldRefNum: number } | null>();

  for (const meta of usedSourceMetas) {
    const parsed = parsedCache.get(meta.objNum);
    if (!parsed || parsed.kind !== 'plain' || !parsed.value || typeof parsed.value !== 'object' || parsed.value.type !== 'dict') {
      continue;
    }
    const geo = await resolvePageGeometry(doc, parsed.value, meta.inheritedRaw);
    sourceGeoByObj.set(meta.objNum, geo);

    // Resolve content stream old object numbers
    const cNums: number[] = [];
    const cVal = parsed.value.map.get('Contents');
    if (cVal && typeof cVal === 'object') {
      if (cVal.type === 'ref') {
        const target = parsedCache.get(cVal.num) || (await doc.readObject(cVal.num));
        if (target && target.kind === 'plain' && target.value && typeof target.value === 'object' && target.value.type === 'array') {
          for (const item of target.value.items) {
            if (item && typeof item === 'object' && item.type === 'ref') cNums.push(item.num);
          }
        } else {
          cNums.push(cVal.num);
        }
      } else if (cVal.type === 'array') {
        for (const item of cVal.items) {
          if (item && typeof item === 'object' && item.type === 'ref') cNums.push(item.num);
        }
      }
    }
    sourceContentsOldNums.set(meta.objNum, cNums);

    if (options?.addPageNumbers) {
      let resBytes: Uint8Array | null = null;
      let resVal: Extract<PdfVal, { type: 'dict' }> | null = null;
      let oldRefNum = 0;
      const resEntry = parsed.value.map.get('Resources');
      if (resEntry && typeof resEntry === 'object' && resEntry.type === 'dict') {
        const b = parsed.value.rawEntries.get('Resources');
        if (b) {
          resBytes = parsed.rawBytes.slice(b.start, b.end);
          const p = parsePdfValue(resBytes, 0);
          if (p.complete && p.value && typeof p.value === 'object' && p.value.type === 'dict') resVal = p.value;
        }
      } else if (resEntry && typeof resEntry === 'object' && resEntry.type === 'ref') {
        oldRefNum = resEntry.num;
        const loaded = parsedCache.get(resEntry.num) || (await doc.readObject(resEntry.num));
        if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
          resBytes = loaded.rawBytes;
          resVal = loaded.value;
        }
      } else {
        const inhRes = meta.inheritedRaw.get('Resources');
        if (inhRes) {
          const p = parsePdfValue(inhRes, 0);
          if (p.complete && p.value && typeof p.value === 'object') {
            if (p.value.type === 'dict') {
              resBytes = inhRes;
              resVal = p.value;
            } else if (p.value.type === 'ref') {
              oldRefNum = p.value.num;
              const loaded = parsedCache.get(p.value.num) || (await doc.readObject(p.value.num));
              if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
                resBytes = loaded.rawBytes;
                resVal = loaded.value;
              }
            }
          }
        }
      }
      sourceResOldBytes.set(meta.objNum, resBytes && resVal ? { dictBytes: resBytes, dictVal: resVal, oldRefNum } : null);
    }
  }

  // Reference dimensions for inserted blank pages (first valid page's visual dimensions or A4)
  let blankW = 595.28;
  let blankH = 841.89;
  for (const meta of usedSourceMetas) {
    const g = sourceGeoByObj.get(meta.objNum);
    if (g) {
      blankW = g.visW;
      blankH = g.visH;
      break;
    }
  }

  doc.clearReadCache();

  // 2. Assign new object IDs:
  //    1 = Catalog, 2 = Pages,
  //    [optional fontObjId, qPrefixObjId if addPageNumbers],
  //    Non-page dependency objects (copied ONCE from disk in ascending offset order),
  //    One freshly crafted Page object per entry in `validPlan`!
  const oldToNew = new Map<number, number>();
  let nextObjId = 3;

  const addPageNumbers = Boolean(options?.addPageNumbers);
  const fontKey = 'F_SPN';
  const fontObjId = addPageNumbers ? nextObjId++ : 0;
  const qPrefixObjId = addPageNumbers ? nextObjId++ : 0;

  // Map all non-page dependency objects
  const dependencyEmitOrder: Array<{ oldNum: number; newId: number; diskOffset: number }> = [];
  for (const objNum of reachable) {
    if (selectedPageObjSet.has(objNum)) continue;
    const newId = nextObjId++;
    oldToNew.set(objNum, newId);
    const parsed = parsedCache.get(objNum);
    const xr = doc.xref.get(objNum);
    const diskOffset =
      parsed && parsed.kind === 'stream'
        ? parsed.streamFileStart
        : xr && xr.type === 1
          ? xr.field1
          : 0;
    dependencyEmitOrder.push({ oldNum: objNum, newId, diskOffset });
  }
  dependencyEmitOrder.sort((a, b) => a.diskOffset - b.diskOffset);

  // Reserve one Page object ID per output step
  const kidObjIds: number[] = validPlan.map(() => nextObjId++);

  // Estimate output size
  const keptUniqueCount = Math.max(1, usedSourceMetas.length);
  const estimatedBytes = Math.round((doc.file.size * keptUniqueCount) / Math.max(1, totalSourcePages));
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: estimatedBytes,
    allowZeroCopyFallback: true,
  });
  const seqReader = new SequentialDiskReader(doc.file);
  const offsets = new Map<number, number>();

  try {
    // PDF 1.7 binary header
    await writer.writeBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
    );

    // Obj 1: Catalog
    offsets.set(1, writer.byteCursor);
    await writer.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // Obj 2: Pages Root
    offsets.set(2, writer.byteCursor);
    await writer.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${kidObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${kidObjIds.length} >>\nendobj\n`
    );

    if (addPageNumbers) {
      offsets.set(fontObjId, writer.byteCursor);
      await writer.writeAscii(
        `${fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`
      );
      offsets.set(qPrefixObjId, writer.byteCursor);
      await writer.writeAscii(`${qPrefixObjId} 0 obj\n<< /Length 2 >>\nstream\nq\n\nendstream\nendobj\n`);
    }

    // Stream all dependency objects in ascending disk-offset order (1 linear scan!)
    const totalToEmit = dependencyEmitOrder.length + validPlan.length;
    let emitted = 0;

    for (let i = 0; i < dependencyEmitOrder.length; i++) {
      if (i % 32 === 0) checkCancelled();
      const { oldNum, newId } = dependencyEmitOrder[i];
      const parsed = parsedCache.get(oldNum);
      // Keep plain font dicts briefly if needed by addPageNumbers; drop heavy streams right after emit
      if (parsed && parsed.kind === 'stream') {
        parsedCache.delete(oldNum);
      }
      offsets.set(newId, writer.byteCursor);
      await writer.writeAscii(`${newId} 0 obj\n`);

      if (!parsed) {
        await writer.writeAscii('null\nendobj\n');
      } else if (parsed.kind === 'stream') {
        const actualLen = Math.max(0, Math.min(parsed.streamLen, doc.file.size - parsed.streamFileStart));
        const rewrittenDict = rewritePdfValueBytes(parsed.dictBytes, oldToNew, { exactStreamLen: actualLen });
        await writer.writeBytes(rewrittenDict);
        await writer.writeAscii('\nstream\n');
        await writer.writeFileSlice(doc.file, parsed.streamFileStart, actualLen, undefined, seqReader);
        await writer.writeAscii('\nendstream\nendobj\n');
      } else {
        const rewritten = rewritePdfValueBytes(parsed.rawBytes, oldToNew);
        await writer.writeBytes(rewritten);
        await writer.writeAscii('\nendobj\n');
      }

      emitted++;
      if (emitted % 128 === 0 || emitted === totalToEmit) {
        options?.onProgress?.(
          Math.min(92, 50 + Math.round((emitted / Math.max(1, totalToEmit)) * 42)),
          `Streaming objects (${emitted}/${totalToEmit})...`
        );
        await yieldIfNeeded();
      }
    }

    // Helper: create/cache augmented /Resources dict with /F_SPN for page numbers
    const augmentedResCache = new Map<number, string>();
    const getAugmentedResRef = async (sourceObjNum: number): Promise<string> => {
      const info = sourceResOldBytes.get(sourceObjNum);
      if (!info) {
        const newResId = nextObjId++;
        offsets.set(newResId, writer.byteCursor);
        await writer.writeAscii(`${newResId} 0 obj\n<< /Font << /${fontKey} ${fontObjId} 0 R >> >>\nendobj\n`);
        return `${newResId} 0 R`;
      }
      if (info.oldRefNum > 0) {
        const cached = augmentedResCache.get(info.oldRefNum);
        if (cached) return cached;
      }

      const rewrittenResBytes = rewritePdfValueBytes(info.dictBytes, oldToNew);
      const reparsedRes = parsePdfValue(rewrittenResBytes, 0);
      const reparsedDict =
        reparsedRes.complete && reparsedRes.value && typeof reparsedRes.value === 'object' && reparsedRes.value.type === 'dict'
          ? reparsedRes.value
          : null;

      let newFontEntryVal = `<< /${fontKey} ${fontObjId} 0 R >>`;
      if (reparsedDict) {
        const origFontVal = info.dictVal.map.get('Font');
        let rewrittenFontBytes: Uint8Array | null = null;
        if (origFontVal && typeof origFontVal === 'object' && origFontVal.type === 'dict') {
          const b = reparsedDict.rawEntries.get('Font');
          if (b) rewrittenFontBytes = rewrittenResBytes.slice(b.start, b.end);
        } else if (origFontVal && typeof origFontVal === 'object' && origFontVal.type === 'ref') {
          const origFontObj = parsedCache.get(origFontVal.num);
          if (origFontObj && origFontObj.kind === 'plain') {
            rewrittenFontBytes = rewritePdfValueBytes(origFontObj.rawBytes, oldToNew);
          }
        }
        if (rewrittenFontBytes) {
          const editedFont = editTopLevelPdfDict(rewrittenFontBytes, new Map([[fontKey, `${fontObjId} 0 R`]]));
          const newFontDictId = nextObjId++;
          offsets.set(newFontDictId, writer.byteCursor);
          await writer.writeAscii(`${newFontDictId} 0 obj\n`);
          await writer.writeBytes(editedFont);
          await writer.writeAscii('\nendobj\n');
          newFontEntryVal = `${newFontDictId} 0 R`;
        }
      }

      const editedRes = editTopLevelPdfDict(rewrittenResBytes, new Map([['Font', newFontEntryVal]]));
      const newResId = nextObjId++;
      offsets.set(newResId, writer.byteCursor);
      await writer.writeAscii(`${newResId} 0 obj\n`);
      await writer.writeBytes(editedRes);
      await writer.writeAscii('\nendobj\n');
      const refStr = `${newResId} 0 R`;
      if (info.oldRefNum > 0) augmentedResCache.set(info.oldRefNum, refStr);
      return refStr;
    };

    // Emit each output Page object (in exact user plan order!)
    const totalOutPages = validPlan.length;
    const rgbGray: [number, number, number] = [0.28, 0.33, 0.41];

    for (let stepIdx = 0; stepIdx < totalOutPages; stepIdx++) {
      const step = validPlan[stepIdx];
      const pageObjId = kidObjIds[stepIdx];
      const deltaRot = (((Math.round((step.rotation || 0) / 90) * 90) % 360) + 360) % 360;

      if (step.sourcePage === 'blank') {
        const finalW = deltaRot === 90 || deltaRot === 270 ? blankH : blankW;
        const finalH = deltaRot === 90 || deltaRot === 270 ? blankW : blankH;
        const blankGeo: PageGeometry = {
          x: 0,
          y: 0,
          width: finalW,
          height: finalH,
          rotate: 0,
          visW: finalW,
          visH: finalH,
        };
        let contentsPart = '';
        let resourcesPart = '<< >>';
        if (addPageNumbers) {
          const overlayBytes = buildPageNumberOverlayStream(
            blankGeo,
            `${stepIdx + 1} / ${totalOutPages}`,
            'bottom-center',
            10,
            rgbGray,
            'compact',
            fontKey,
            false
          );
          const ovId = nextObjId++;
          offsets.set(ovId, writer.byteCursor);
          await writer.writeAscii(`${ovId} 0 obj\n<< /Length ${overlayBytes.byteLength} >>\nstream\n`);
          await writer.writeBytes(overlayBytes);
          await writer.writeAscii('\nendstream\nendobj\n');
          contentsPart = ` /Contents ${ovId} 0 R`;
          resourcesPart = `<< /Font << /${fontKey} ${fontObjId} 0 R >> >>`;
        }
        offsets.set(pageObjId, writer.byteCursor);
        await writer.writeAscii(
          `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${fmtNum(finalW)} ${fmtNum(finalH)} ] /Resources ${resourcesPart}${contentsPart} >>\nendobj\n`
        );
      } else {
        const meta = doc.pages[step.sourcePage - 1];
        const parsed = parsedCache.get(meta.objNum);
        const origGeo = sourceGeoByObj.get(meta.objNum) || {
          x: 0,
          y: 0,
          width: 595.28,
          height: 841.89,
          rotate: 0,
          visW: 595.28,
          visH: 841.89,
        };

        if (parsed && parsed.kind === 'plain') {
          let pageBytes = rewritePdfValueBytes(parsed.rawBytes, oldToNew, {
            isPageDict: true,
            inheritedRaw: meta.inheritedRaw,
          });
          const finalRotate = (origGeo.rotate + deltaRot) % 360;
          const pageEdits = new Map<string, string | null>();
          if (deltaRot !== 0) {
            pageEdits.set('Rotate', String(finalRotate));
          }

          if (addPageNumbers) {
            const isRotatedQuarter = finalRotate === 90 || finalRotate === 270;
            const finalGeo: PageGeometry = {
              x: origGeo.x,
              y: origGeo.y,
              width: origGeo.width,
              height: origGeo.height,
              rotate: finalRotate,
              visW: isRotatedQuarter ? origGeo.height : origGeo.width,
              visH: isRotatedQuarter ? origGeo.width : origGeo.height,
            };
            const oldCNums = sourceContentsOldNums.get(meta.objNum) || [];
            const mappedRefs = oldCNums
              .map((n) => oldToNew.get(n))
              .filter((id): id is number => typeof id === 'number' && id > 0)
              .map((id) => `${id} 0 R`);

            const overlayBytes = buildPageNumberOverlayStream(
              finalGeo,
              `${stepIdx + 1} / ${totalOutPages}`,
              'bottom-center',
              10,
              rgbGray,
              'compact',
              fontKey,
              mappedRefs.length > 0
            );
            const ovId = nextObjId++;
            offsets.set(ovId, writer.byteCursor);
            await writer.writeAscii(`${ovId} 0 obj\n<< /Length ${overlayBytes.byteLength} >>\nstream\n`);
            await writer.writeBytes(overlayBytes);
            await writer.writeAscii('\nendstream\nendobj\n');

            const newContentsVal =
              mappedRefs.length === 0
                ? `[ ${ovId} 0 R ]`
                : `[ ${qPrefixObjId} 0 R ${mappedRefs.join(' ')} ${ovId} 0 R ]`;
            pageEdits.set('Contents', newContentsVal);

            const resRef = await getAugmentedResRef(meta.objNum);
            pageEdits.set('Resources', resRef);
          }

          if (pageEdits.size > 0) {
            pageBytes = editTopLevelPdfDict(pageBytes, pageEdits);
          }

          offsets.set(pageObjId, writer.byteCursor);
          await writer.writeAscii(`${pageObjId} 0 obj\n`);
          await writer.writeBytes(pageBytes);
          await writer.writeAscii('\nendobj\n');
        } else {
          offsets.set(pageObjId, writer.byteCursor);
          await writer.writeAscii(
            `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${fmtNum(blankW)} ${fmtNum(blankH)} ] >>\nendobj\n`
          );
        }
      }

      emitted++;
      if (emitted % 100 === 0 || stepIdx === totalOutPages - 1) {
        checkCancelled();
        options?.onProgress?.(
          Math.min(95, 50 + Math.round((emitted / Math.max(1, totalToEmit)) * 45)),
          `Building organized page ${stepIdx + 1} of ${totalOutPages}...`
        );
        await yieldIfNeeded();
      }
    }

    checkCancelled();
    // Write XRef table (use PDF 1.5 XRef Stream if file exceeds 9 GB, otherwise classic XRef)
    const xrefOffset = writer.byteCursor;
    const totalSize = nextObjId;

    if (xrefOffset >= 9_500_000_000) {
      const xrefObjId = nextObjId++;
      offsets.set(xrefObjId, xrefOffset);
      const bin = new Uint8Array(nextObjId * 11);
      const dv = new DataView(bin.buffer);
      // obj 0 = free
      bin[0] = 0;
      dv.setBigUint64(1, 0n, false);
      dv.setUint16(9, 65535, false);
      for (let id = 1; id < nextObjId; id++) {
        const off = offsets.get(id);
        const p = id * 11;
        if (off !== undefined) {
          bin[p] = 1;
          dv.setBigUint64(p + 1, BigInt(Math.floor(off)), false);
          dv.setUint16(p + 9, 0, false);
        } else {
          bin[p] = 0;
          dv.setBigUint64(p + 1, 0n, false);
          dv.setUint16(p + 9, 65535, false);
        }
      }
      await writer.writeAscii(
        `${xrefObjId} 0 obj\n<< /Type /XRef /Size ${nextObjId} /W [1 8 2] /Root 1 0 R /Length ${bin.byteLength} >>\nstream\n`
      );
      await writer.writeBytes(bin);
      await writer.writeAscii(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`);
    } else {
      await writer.writeAscii(`xref\n0 ${totalSize}\n0000000000 65535 f \n`);
      let block = '';
      for (let id = 1; id < totalSize; id++) {
        const off = offsets.get(id);
        if (off !== undefined) {
          block += `${String(Math.floor(off)).padStart(10, '0')} 00000 n \n`;
        } else {
          block += '0000000000 65535 f \n';
        }
        if (block.length >= 65536) {
          await writer.writeAscii(block);
          block = '';
        }
      }
      if (block.length > 0) await writer.writeAscii(block);
      await writer.writeAscii(`trailer\n<< /Size ${totalSize} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
    }

    options?.onProgress?.(98, 'Finalizing organized PDF on disk...');
    return await writer.finish('application/pdf');
  } catch (err) {
    await writer.abort();
    throw err;
  } finally {
    parsedCache.clear();
  }
  } finally {
    unregisterCancel();
  }
}
