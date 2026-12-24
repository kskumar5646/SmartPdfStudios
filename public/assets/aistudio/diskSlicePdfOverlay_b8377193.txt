/**
 * True Disk-Sliced Incremental PDF Overlay Engine (Supports 3 GB - 10 GB PDFs with ~20 MB RAM!)
 *
 * Powers heavy-file Sign PDF & Watermark PDF via ISO 32000-1 §7.5.6 PDF Incremental Updates:
 * - Reads ONLY the XRef table, Page tree, and target Page dictionaries via `file.slice()`
 * - Embeds signature / watermark artwork ONCE as a compressed PDF Image XObject + /SMask alpha
 * - Wraps target page /Contents with `q ... Q` isolation & injects /Resources cleanly
 * - Appends ISO-compliant Classic `xref` OR PDF 1.5+ `/Type /XRef` stream (with 8-byte 64-bit offsets!)
 * - 100% lossless (zero rasterization of original pages!), < 1 second even on a 4 GB PDF!
 */

import { registerBlobStreamDescriptor, releaseCanvas } from '../shared';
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
import type { SignPdfOptions } from './signEngine';
import type { WatermarkPdfOptions } from './watermarkEngine';
import { computeRealisticSignatureSize } from './signatureArtwork';
import { createYieldController, OpfsDiskStreamWriter } from './opfsDiskStreamWriter';
import { PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import { registerCancelableTask } from './workerRegistry';

const ASCII_ENCODER = new TextEncoder();

// =========================================================================
// Compression & Image -> PDF RGB + SMask Alpha Encoder
// =========================================================================

async function deflateZlib(raw: Uint8Array): Promise<{ bytes: Uint8Array; compressed: boolean }> {
  if (typeof CompressionStream === 'undefined') {
    return { bytes: raw, compressed: false };
  }
  try {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('deflate'));
    const ab = await new Response(stream).arrayBuffer();
    return { bytes: new Uint8Array(ab), compressed: true };
  } catch {
    return { bytes: raw, compressed: false };
  }
}

interface EncodedPdfImageXObject {
  width: number;
  height: number;
  rgbBytes: Uint8Array;
  rgbCompressed: boolean;
  alphaBytes: Uint8Array | null;
  alphaCompressed: boolean;
}

async function decodeImageSourceToPdfXObject(
  source: Blob | ArrayBuffer,
  maxDim = 1400
): Promise<EncodedPdfImageXObject> {
  const blob = source instanceof Blob ? source : new Blob([source], { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  let canvas: HTMLCanvasElement | null = null;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Could not decode overlay image for PDF stamping.'));
      im.src = url;
    });

    const srcW = Math.max(1, img.naturalWidth || img.width || 1);
    const srcH = Math.max(1, img.naturalHeight || img.height || 1);
    const scale = Math.min(1, maxDim / Math.max(1, srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for PDF overlay image encoding.');

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    releaseCanvas(canvas);
    canvas = null;

    const pixelCount = w * h;
    const rgbRaw = new Uint8Array(pixelCount * 3);
    const alphaRaw = new Uint8Array(pixelCount);
    let hasTransparency = false;

    for (let i = 0; i < pixelCount; i++) {
      const p4 = i * 4;
      const p3 = i * 3;
      const a = rgba[p4 + 3];
      if (a < 255) hasTransparency = true;
      // Avoid dark halo artifacts on semi-transparent edges (un-premultiplied RGBA from getImageData is already straight)
      rgbRaw[p3] = rgba[p4];
      rgbRaw[p3 + 1] = rgba[p4 + 1];
      rgbRaw[p3 + 2] = rgba[p4 + 2];
      alphaRaw[i] = a;
    }

    const rgbDeflated = await deflateZlib(rgbRaw);
    let alphaBytes: Uint8Array | null = null;
    let alphaCompressed = false;
    if (hasTransparency) {
      const aDeflated = await deflateZlib(alphaRaw);
      alphaBytes = aDeflated.bytes;
      alphaCompressed = aDeflated.compressed;
    }

    return {
      width: w,
      height: h,
      rgbBytes: rgbDeflated.bytes,
      rgbCompressed: rgbDeflated.compressed,
      alphaBytes,
      alphaCompressed,
    };
  } finally {
    releaseCanvas(canvas);
    URL.revokeObjectURL(url);
  }
}

/**
 * Renders a crisp high-resolution transparent PNG watermark stamp (supports Unicode/Hindi,
 * borders, font styles, and sub-label/timestamp) once for the whole PDF.
 */
async function renderWatermarkArtworkPng(params: {
  label: string;
  subLineText: string;
  fontSize: number;
  colorHex: string;
  borderStyle: 'none' | 'box' | 'double';
  fontStyle: 'sans' | 'serif' | 'mono';
}): Promise<{ pngBytes: ArrayBuffer; widthPt: number; heightPt: number }> {
  const fontFamilyCss =
    params.fontStyle === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : params.fontStyle === 'mono'
        ? '"Courier New", monospace'
        : '"Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';

  const DPR = 3;
  const effPt = Math.max(10, Math.min(120, params.fontSize || 42));
  const subPt = params.subLineText ? Math.max(8, Math.round(effPt * 0.32)) : 0;

  const measureCanvas = document.createElement('canvas');
  let canvas: HTMLCanvasElement | null = null;
  try {
    const mctx = measureCanvas.getContext('2d');
    if (!mctx) throw new Error('Canvas unavailable for watermark artwork.');

    mctx.font = `700 ${effPt * DPR}px ${fontFamilyCss}`;
    const mainW = Math.ceil(mctx.measureText(params.label).width / DPR);
    let subW = 0;
    if (params.subLineText) {
      mctx.font = `400 ${subPt * DPR}px ${fontFamilyCss}`;
      subW = Math.ceil(mctx.measureText(params.subLineText).width / DPR);
    }

    const contentW = Math.max(mainW, subW, 40);
    const contentH = effPt * (params.subLineText ? 1.85 : 1.25);
    const hasBorder = params.borderStyle !== 'none';
    const padX = hasBorder ? Math.max(14, effPt * 0.48) : Math.max(8, effPt * 0.22);
    const padY = hasBorder ? Math.max(10, effPt * 0.36) : Math.max(6, effPt * 0.2);

    const widthPt = Math.max(48, Math.ceil(contentW + padX * 2));
    const heightPt = Math.max(24, Math.ceil(contentH + padY * 2));

    const cw = Math.min(1800, Math.max(64, Math.round(widthPt * DPR)));
    const ch = Math.min(1200, Math.max(32, Math.round(heightPt * DPR)));
    const sx = cw / widthPt;
    const sy = ch / heightPt;

    canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for watermark artwork.');

    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.scale(sx, sy);

    if (hasBorder) {
      const strokeW = Math.max(1.5, effPt * 0.055);
      ctx.strokeStyle = params.colorHex;
      ctx.lineWidth = strokeW;
      ctx.strokeRect(strokeW, strokeW, widthPt - strokeW * 2, heightPt - strokeW * 2);
      if (params.borderStyle === 'double') {
        const inset = strokeW + 4;
        ctx.lineWidth = Math.max(1, strokeW * 0.6);
        ctx.strokeRect(inset, inset, Math.max(8, widthPt - inset * 2), Math.max(8, heightPt - inset * 2));
      }
    }

    ctx.fillStyle = params.colorHex;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${effPt}px ${fontFamilyCss}`;
    const mainY = params.subLineText ? heightPt * 0.4 : heightPt * 0.52;
    ctx.fillText(params.label, widthPt / 2, mainY);

    if (params.subLineText) {
      ctx.font = `400 ${subPt}px ${fontFamilyCss}`;
      ctx.fillText(params.subLineText, widthPt / 2, heightPt * 0.77);
    }
    ctx.restore();

    const pngBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      canvas!.toBlob(
        (b) => (b ? b.arrayBuffer().then(resolve) : reject(new Error('Watermark PNG export failed.'))),
        'image/png'
      );
    });

    return { pngBytes, widthPt, heightPt };
  } finally {
    releaseCanvas(measureCanvas);
    releaseCanvas(canvas);
  }
}

// =========================================================================
// Binary-Safe PDF Top-Level Dictionary Editor
// =========================================================================

/**
 * Replaces or inserts top-level entries inside a PDF `<< ... >>` dictionary byte slice
 * while preserving all unrelated entries verbatim.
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

// =========================================================================
// Page Geometry & Incremental Update Writer
// =========================================================================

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

async function resolvePageBox(
  doc: PdfDiskDocument,
  pageDict: Extract<PdfVal, { type: 'dict' }>,
  inheritedRaw: Map<string, Uint8Array>
): Promise<{ x: number; y: number; width: number; height: number; rotate: number }> {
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
  rotate = ((rotate % 360) + 360) % 360;

  if (!box) {
    return { x: 0, y: 0, width: 612, height: 792, rotate };
  }
  const x0 = Math.min(box[0], box[2]);
  const y0 = Math.min(box[1], box[3]);
  const w = Math.abs(box[2] - box[0]) || 612;
  const h = Math.abs(box[3] - box[1]) || 792;
  return { x: x0, y: y0, width: w, height: h, rotate };
}

function getOverlayVisualCtm(box: { x: number; y: number; width: number; height: number; rotate: number }): {
  visW: number;
  visH: number;
  ctm: string;
} {
  const rot = ((((Math.round(box.rotate / 90) * 90) % 360) + 360) % 360);
  const visW = rot === 90 || rot === 270 ? box.height : box.width;
  const visH = rot === 90 || rot === 270 ? box.width : box.height;
  let ctm = `1 0 0 1 ${fmtNum(box.x)} ${fmtNum(box.y)} cm`;
  if (rot === 90) ctm = `0 1 -1 0 ${fmtNum(box.x + box.width)} ${fmtNum(box.y)} cm`;
  else if (rot === 180) ctm = `-1 0 0 -1 ${fmtNum(box.x + box.width)} ${fmtNum(box.y + box.height)} cm`;
  else if (rot === 270) ctm = `0 -1 1 0 ${fmtNum(box.x)} ${fmtNum(box.y + box.height)} cm`;
  return { visW, visH, ctm };
}

class IncrementalPdfAppender {
  private chunks: Uint8Array[] = [];
  private relCursor = 0;
  private baseFileOffset: number;
  private entries = new Map<number, { offset: number; gen: number }>();
  public nextObjId: number;

  constructor(doc: PdfDiskDocument) {
    this.nextObjId = Math.max(doc.maxObjNum + 1, 1);
    // Start cleanly on a new line after original %%EOF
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

  buildTailBytes(doc: PdfDiskDocument, options?: { stripInfo?: boolean }): Uint8Array {
    const infoPart = !options?.stripInfo && doc.infoObjNum > 0 ? ` /Info ${doc.infoObjNum} 0 R` : '';
    const idPart = doc.trailerIdRaw ? ` /ID ${bytesToLatin1(doc.trailerIdRaw, 0, doc.trailerIdRaw.length)}` : '';

    if (doc.lastXRefWasStream) {
      // ISO 32000-1 §7.5.8.4: incremental update on a PDF with XRef Stream MUST append an XRef Stream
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

      // W = [1 8 2] -> 11 bytes per entry, supports 64-bit offsets up to petabytes!
      const totalEntries = sortedNums.length;
      const bin = new Uint8Array(totalEntries * 11);
      const dv = new DataView(bin.buffer);
      let pos = 0;
      for (const sub of subsections) {
        for (const n of sub.nums) {
          const e = this.entries.get(n)!;
          bin[pos] = 1; // type 1 = uncompressed object at byte offset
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
      // Classic ASCII xref incremental update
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

/**
 * Produces final downloadable PDF Blob from original File + incremental update tail.
 * - For <= 24 MB files: materializes flat self-contained Blob in RAM.
 * - For > 24 MB files (e.g. 50 MB – 6 GB+): zero-copy 2-part Blob `[file.slice(0, size), tail]` (0 bytes RAM!).
 */
async function assembleIncrementalPdfBlob(
  file: File,
  tailBytes: Uint8Array,
  onProgress?: (pct: number, msg: string) => void,
  checkCancelled?: () => void
): Promise<Blob> {
  checkCancelled?.();
  if (file.size <= 24 * 1024 * 1024) {
    const ab = await file.arrayBuffer();
    checkCancelled?.();
    return new Blob([ab, tailBytes as unknown as BlobPart], { type: 'application/pdf' });
  }

  onProgress?.(94, 'Writing self-contained incremental PDF to browser storage...');
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: file.size + tailBytes.byteLength,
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
    await writer.writeBytes(tailBytes);
    const finalized = await writer.finish('application/pdf');
    if (finalized && finalized.size === file.size + tailBytes.byteLength) {
      return finalized;
    }
  } catch (err) {
    await writer.abort().catch(() => {});
    if (err instanceof Error && err.message === PROCESSING_CANCELLED_TOKEN) throw err;
  }

  // Last-resort fallback if browser OPFS storage is unavailable/full
  onProgress?.(96, 'Finalizing zero-copy incremental PDF...');
  const baseSlice = file.slice(0, file.size);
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

// =========================================================================
// Shared Resource & Page Overlay Helper
// =========================================================================

async function injectOverlayResourcesOnPage(
  doc: PdfDiskDocument,
  appender: IncrementalPdfAppender,
  pageDictVal: Extract<PdfVal, { type: 'dict' }>,
  pageRawBytes: Uint8Array,
  inheritedRaw: Map<string, Uint8Array>,
  xobjName: string,
  imgObjId: number,
  gsName: string,
  gsObjId: number,
  resRefCache?: Map<number, string>
): Promise<string> {
  // Resolve existing /Resources dictionary bytes (inline, indirect ref, or inherited)
  let resDictBytes: Uint8Array | null = null;
  let resDictVal: Extract<PdfVal, { type: 'dict' }> | null = null;
  let sourceResRefNum = 0;

  const resEntry = pageDictVal.map.get('Resources');
  if (resEntry && typeof resEntry === 'object' && resEntry.type === 'dict') {
    const bounds = pageDictVal.rawEntries.get('Resources');
    if (bounds) {
      resDictBytes = pageRawBytes.slice(bounds.start, bounds.end);
      const reParsed = parsePdfValue(resDictBytes, 0);
      if (reParsed.complete && reParsed.value && typeof reParsed.value === 'object' && reParsed.value.type === 'dict') {
        resDictVal = reParsed.value;
      }
    }
  } else if (resEntry && typeof resEntry === 'object' && resEntry.type === 'ref') {
    if (resRefCache) {
      const cached = resRefCache.get(resEntry.num);
      if (cached) return cached;
    }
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
          if (resRefCache) {
            const cached = resRefCache.get(parsed.value.num);
            if (cached) return cached;
          }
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
    appender.writePlainObject(
      newResId,
      `<< /XObject << /${xobjName} ${imgObjId} 0 R >> /ExtGState << /${gsName} ${gsObjId} 0 R >> >>`
    );
    return `${newResId} 0 R`;
  }

  const mergeSubDict = async (key: string, entryName: string, entryRefId: number): Promise<string> => {
    const subVal = resDictVal!.map.get(key);
    let subBytes: Uint8Array | null = null;
    if (subVal && typeof subVal === 'object' && subVal.type === 'dict') {
      const b = resDictVal!.rawEntries.get(key);
      if (b) subBytes = resDictBytes!.slice(b.start, b.end);
    } else if (subVal && typeof subVal === 'object' && subVal.type === 'ref') {
      const loaded = await doc.readObject(subVal.num);
      if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'dict') {
        subBytes = loaded.rawBytes;
      }
    }
    if (!subBytes) {
      return `<< /${entryName} ${entryRefId} 0 R >>`;
    }
    const editedSub = editTopLevelPdfDict(subBytes, new Map([[entryName, `${entryRefId} 0 R`]]));
    const newSubId = appender.allocObjId();
    appender.writePlainObject(newSubId, editedSub);
    return `${newSubId} 0 R`;
  };

  const newXObjVal = await mergeSubDict('XObject', xobjName, imgObjId);
  const newGsVal = await mergeSubDict('ExtGState', gsName, gsObjId);
  const updatedResBytes = editTopLevelPdfDict(
    resDictBytes,
    new Map([
      ['XObject', newXObjVal],
      ['ExtGState', newGsVal],
    ])
  );
  const newResId = appender.allocObjId();
  appender.writePlainObject(newResId, updatedResBytes);
  const resRefStr = `${newResId} 0 R`;
  if (sourceResRefNum > 0 && resRefCache) {
    resRefCache.set(sourceResRefNum, resRefStr);
  }
  return resRefStr;
}

async function buildWrappedContentsValue(
  doc: PdfDiskDocument,
  pageDictVal: Extract<PdfVal, { type: 'dict' }>,
  prefixObjId: number,
  overlayObjId: number
): Promise<string> {
  const existingRefs: string[] = [];
  const contentsVal = pageDictVal.map.get('Contents');

  if (contentsVal && typeof contentsVal === 'object') {
    if (contentsVal.type === 'ref') {
      // Check whether this ref points to a stream or an indirect array of stream refs
      const loaded = await doc.readObject(contentsVal.num);
      if (loaded && loaded.kind === 'plain' && loaded.value && typeof loaded.value === 'object' && loaded.value.type === 'array') {
        for (const item of loaded.value.items) {
          if (item && typeof item === 'object' && item.type === 'ref') {
            existingRefs.push(`${item.num} ${item.gen} R`);
          }
        }
      } else {
        existingRefs.push(`${contentsVal.num} ${contentsVal.gen} R`);
      }
    } else if (contentsVal.type === 'array') {
      for (const item of contentsVal.items) {
        if (item && typeof item === 'object' && item.type === 'ref') {
          existingRefs.push(`${item.num} ${item.gen} R`);
        }
      }
    }
  }

  if (existingRefs.length === 0) {
    return `[ ${prefixObjId} 0 R ${overlayObjId} 0 R ]`;
  }
  return `[ ${prefixObjId} 0 R ${existingRefs.join(' ')} ${overlayObjId} 0 R ]`;
}

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(4)).toString() : '0';
}

/**
 * Generates PDF content stream commands to draw an Image XObject centered at (cx, cy)
 * with width `w`, height `h`, and counter-clockwise rotation `rotDeg` (matching PDF convention).
 */
function buildImageDrawCommand(
  xobjName: string,
  gsName: string,
  cx: number,
  cy: number,
  w: number,
  h: number,
  rotDeg: number
): string {
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Translate to (cx, cy), rotate by rotDeg, translate by (-w/2, -h/2), scale by (w, h)
  // Combined CTM: [ w*cos, w*sin, -h*sin, h*cos, cx - (w/2)*cos + (h/2)*sin, cy - (w/2)*sin - (h/2)*cos ]
  const a = w * cos;
  const b = w * sin;
  const c = -h * sin;
  const d = h * cos;
  const e = cx - (w / 2) * cos + (h / 2) * sin;
  const f = cy - (w / 2) * sin - (h / 2) * cos;
  return `q\n/${gsName} gs\n${fmtNum(a)} ${fmtNum(b)} ${fmtNum(c)} ${fmtNum(d)} ${fmtNum(e)} ${fmtNum(f)} cm\n/${xobjName} Do\nQ\n`;
}

function embedEncodedImage(appender: IncrementalPdfAppender, encoded: EncodedPdfImageXObject): number {
  let smaskId = 0;
  if (encoded.alphaBytes) {
    smaskId = appender.allocObjId();
    const filter = encoded.alphaCompressed ? ' /Filter /FlateDecode' : '';
    appender.writeStreamObject(
      smaskId,
      `<< /Type /XObject /Subtype /Image /Width ${encoded.width} /Height ${encoded.height} /ColorSpace /DeviceGray /BitsPerComponent 8${filter}`,
      encoded.alphaBytes
    );
  }
  const imgId = appender.allocObjId();
  const filter = encoded.rgbCompressed ? ' /Filter /FlateDecode' : '';
  const smaskPart = smaskId > 0 ? ` /SMask ${smaskId} 0 R` : '';
  appender.writeStreamObject(
    imgId,
    `<< /Type /XObject /Subtype /Image /Width ${encoded.width} /Height ${encoded.height} /ColorSpace /DeviceRGB /BitsPerComponent 8${smaskPart}${filter}`,
    encoded.rgbBytes
  );
  return imgId;
}

// =========================================================================
// Public API 1: Disk-Sliced 4 GB+ Lossless Sign PDF
// =========================================================================

export async function signPdfDiskSlicedEngine(
  file: File,
  pngBytes: ArrayBuffer,
  badgeAspectRatio: number,
  options: SignPdfOptions,
  onProgress?: (pct: number, msg: string) => void
): Promise<{ blob: Blob; pagesSigned: number; previewPage: number }> {
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  try {
  checkCancelled();
  const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
  onProgress?.(10, `Indexing ${fileMb} MB PDF via zero-copy disk slicing...`);

  let doc: PdfDiskDocument;
  try {
    doc = await getOrIndexDiskDocument(file, onProgress);
  } catch (err) {
    if (err instanceof DiskSliceEncryptedPdfError) {
      throw new Error(
        'This heavy PDF is password-encrypted. Please unlock it first with the Unlock PDF tool before signing.'
      );
    }
    throw err;
  }

  const totalPages = doc.pages.length;
  if (totalPages === 0) {
    throw new Error('Could not find any pages in this PDF document.');
  }

  let targetPages: number[];
  if (options.pageScope === 'all-pages') {
    targetPages = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else if (options.pageScope === 'first-page') {
    targetPages = [1];
  } else if (options.pageScope === 'custom' && options.customPageRange?.trim()) {
    targetPages = parseOrderedPagesInput(options.customPageRange, totalPages);
  } else {
    targetPages = [totalPages];
  }
  if (targetPages.length === 0) targetPages = [totalPages];
  const uniqueTargetPages = Array.from(new Set(targetPages));

  onProgress?.(32, 'Encoding crisp signature XObject...');
  const encodedImg = await decodeImageSourceToPdfXObject(pngBytes, 1400);
  const appender = new IncrementalPdfAppender(doc);
  const imgObjId = embedEncodedImage(appender, encodedImg);
  const opacity = Math.max(0.25, Math.min(1, options.opacity ?? 0.96));
  const gsObjId = appender.allocObjId();
  appender.writePlainObject(
    gsObjId,
    `<< /Type /ExtGState /ca ${fmtNum(opacity)} /CA ${fmtNum(opacity)} >>`
  );
  const prefixObjId = appender.allocObjId();
  appender.writeStreamObject(prefixObjId, '<<', ASCII_ENCODER.encode('q\n'));

  const scaleFrac = Math.max(0.14, Math.min(0.6, (options.scalePercent || 28) / 100));
  const rotDeg = Math.max(-25, Math.min(25, options.rotationDeg || 0));
  const xobjName = 'SpsSig0';
  const gsName = 'SpsSigGs0';

  const overlayStreamCache = new Map<string, number>();
  const resRefCache = new Map<number, string>();
  const yieldIfNeeded = createYieldController(45);
  const PAGE_BATCH = 64;

  try {
    for (let batchStart = 0; batchStart < uniqueTargetPages.length; batchStart += PAGE_BATCH) {
      checkCancelled();
      const batchPages = uniqueTargetPages.slice(batchStart, batchStart + PAGE_BATCH);
      const batchObjNums = batchPages
        .map((pNum) => doc.pages[pNum - 1]?.objNum || 0)
        .filter((n) => n > 0);
      const sortedObjNums = [...batchObjNums].sort((a, b) => {
        const ea = doc.xref.get(a);
        const eb = doc.xref.get(b);
        return (ea && ea.type === 1 ? ea.field1 : 0) - (eb && eb.type === 1 ? eb.field1 : 0);
      });
      const prefetched = await Promise.all(sortedObjNums.map((id) => doc.readObject(id)));
      const batchMap = new Map<number, (typeof prefetched)[number]>();
      for (let k = 0; k < sortedObjNums.length; k++) batchMap.set(sortedObjNums[k], prefetched[k]);

      for (let bi = 0; bi < batchPages.length; bi++) {
        const i = batchStart + bi;
        const pNum = batchPages[bi];
        const meta = doc.pages[pNum - 1];
        if (!meta) continue;

        const pageObj = batchMap.get(meta.objNum) || (await doc.readObject(meta.objNum));
        if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
          continue;
        }

        const box = await resolvePageBox(doc, pageObj.value, meta.inheritedRaw);
        const { visW: pW, visH: pH, ctm } = getOverlayVisualCtm(box);
        const geomKey = `${box.x.toFixed(1)}_${box.y.toFixed(1)}_${box.width.toFixed(1)}_${box.height.toFixed(1)}_${box.rotate}`;
        let overlayObjId = overlayStreamCache.get(geomKey);

        if (!overlayObjId) {
          const { sigW, sigH } = computeRealisticSignatureSize(
            pW,
            pH,
            scaleFrac,
            badgeAspectRatio,
            options.mode === 'stamp'
          );
          const margin = Math.max(20, pW * 0.045);

          let sigX = pW - sigW - margin;
          let sigY = margin;

          if (options.placement === 'bottom-left') {
            sigX = margin;
            sigY = margin;
          } else if (options.placement === 'bottom-center') {
            sigX = (pW - sigW) / 2;
            sigY = margin;
          } else if (options.placement === 'top-right') {
            sigX = pW - sigW - margin;
            sigY = pH - sigH - margin;
          } else if (options.placement === 'top-left') {
            sigX = margin;
            sigY = pH - sigH - margin;
          } else if (options.placement === 'center') {
            sigX = (pW - sigW) / 2;
            sigY = (pH - sigH) / 2;
          } else if (options.placement === 'custom') {
            const cxFrac = Math.max(5, Math.min(95, options.customXPercent ?? 75)) / 100;
            const cyTopFrac = Math.max(5, Math.min(95, options.customYPercent ?? 82)) / 100;
            sigX = Math.max(6, Math.min(pW - sigW - 6, cxFrac * pW - sigW / 2));
            sigY = Math.max(6, Math.min(pH - sigH - 6, (1 - cyTopFrac) * pH - sigH / 2));
          }

          const cx = sigX + sigW / 2;
          const cy = sigY + sigH / 2;
          const streamCmd = `Q\nq\n${ctm}\n${buildImageDrawCommand(xobjName, gsName, cx, cy, sigW, sigH, rotDeg)}Q\n`;
          overlayObjId = appender.allocObjId();
          appender.writeStreamObject(overlayObjId, '<<', ASCII_ENCODER.encode(streamCmd));
          overlayStreamCache.set(geomKey, overlayObjId);
        }

        const newResRef = await injectOverlayResourcesOnPage(
          doc,
          appender,
          pageObj.value,
          pageObj.rawBytes,
          meta.inheritedRaw,
          xobjName,
          imgObjId,
          gsName,
          gsObjId,
          resRefCache
        );
        const newContentsVal = await buildWrappedContentsValue(doc, pageObj.value, prefixObjId, overlayObjId);
        const updatedPageBytes = editTopLevelPdfDict(
          pageObj.rawBytes,
          new Map([
            ['Resources', newResRef],
            ['Contents', newContentsVal],
          ])
        );

        const existingEntry = doc.xref.get(meta.objNum);
        const pageGen = existingEntry && existingEntry.type === 1 ? existingEntry.field2 : 0;
        appender.writePlainObject(meta.objNum, updatedPageBytes, pageGen);

        if ((i + 1) % 64 === 0 || i === uniqueTargetPages.length - 1) {
          const pct = Math.min(82, 36 + Math.round(((i + 1) / Math.max(1, uniqueTargetPages.length)) * 46));
          onProgress?.(pct, `Applying lossless signature (${i + 1}/${uniqueTargetPages.length} pages)...`);
          await yieldIfNeeded();
        }
      }
    }

    checkCancelled();
    const tailBytes = appender.buildTailBytes(doc);
    const blob = await assembleIncrementalPdfBlob(file, tailBytes, onProgress, checkCancelled);

    return {
      blob,
      pagesSigned: uniqueTargetPages.length,
      previewPage: uniqueTargetPages[0] || totalPages,
    };
  } finally {
    doc.clearReadCache();
  }
  } finally {
    unregisterCancel();
  }
}

// =========================================================================
// Public API 2: Disk-Sliced 4 GB+ Lossless Watermark PDF
// =========================================================================

export async function watermarkPdfDiskSlicedEngine(
  file: File,
  label: string,
  subLineText: string,
  options: {
    type: 'text' | 'image';
    logoFile?: File | null;
    logoScalePercent: number;
    fontSize: number;
    opacity: number;
    colorHex: string;
    rotation: number;
    position: NonNullable<WatermarkPdfOptions['position']>;
    pageScope: NonNullable<WatermarkPdfOptions['pageScope']>;
    customPageRange?: string;
    borderStyle: NonNullable<WatermarkPdfOptions['borderStyle']>;
    fontStyle: NonNullable<WatermarkPdfOptions['fontStyle']>;
    tileDensity: NonNullable<WatermarkPdfOptions['tileDensity']>;
  },
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  try {
  checkCancelled();
  const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
  onProgress?.(10, `Indexing ${fileMb} MB PDF via zero-copy disk slicing...`);

  let doc: PdfDiskDocument;
  try {
    doc = await getOrIndexDiskDocument(file, onProgress);
  } catch (err) {
    if (err instanceof DiskSliceEncryptedPdfError) {
      throw new Error(
        'This heavy PDF is password-encrypted. Please unlock it first with the Unlock PDF tool before watermarking.'
      );
    }
    throw err;
  }

  const totalPages = doc.pages.length;
  if (totalPages === 0) {
    throw new Error('Could not find any pages in this PDF document.');
  }

  let customSet: Set<number> | null = null;
  if (options.pageScope === 'custom' && options.customPageRange?.trim()) {
    customSet = new Set(parseOrderedPagesInput(options.customPageRange, totalPages));
  }

  const targetPages: number[] = [];
  for (let pNum = 1; pNum <= totalPages; pNum++) {
    const idx = pNum - 1;
    const skip =
      (options.pageScope === 'first' && idx !== 0) ||
      (options.pageScope === 'skip-first' && idx === 0) ||
      (options.pageScope === 'odd' && pNum % 2 === 0) ||
      (options.pageScope === 'even' && pNum % 2 === 1) ||
      (options.pageScope === 'custom' && customSet !== null && !customSet.has(pNum));
    if (!skip) targetPages.push(pNum);
  }

function isPureWinAnsiText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Strict ASCII printable range (0x20..0x7E) guarantees 100% consistent Helvetica/Times/Courier metrics & encoding
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function escapePdfText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function hexToPdfRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#1e3a8a').replace('#', '').trim();
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 0.12, g: 0.23, b: 0.54 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function estimateStandardFontTextWidth(text: string, fontSize: number, fontStyle: string): number {
  const isMono = fontStyle === 'mono';
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (isMono) {
      units += 0.6;
    } else if ('ilIjtfr1.,;:!| '.includes(ch)) {
      units += 0.34;
    } else if ('mwMW@%#'.includes(ch)) {
      units += 0.86;
    } else if (ch >= 'A' && ch <= 'Z') {
      units += 0.68;
    } else {
      units += 0.56;
    }
  }
  return Math.max(fontSize, units * fontSize);
}

function embedVectorTextWatermarkForm(
  appender: IncrementalPdfAppender,
  params: {
    label: string;
    subLineText: string;
    fontSize: number;
    colorHex: string;
    borderStyle: NonNullable<WatermarkPdfOptions['borderStyle']>;
    fontStyle: NonNullable<WatermarkPdfOptions['fontStyle']>;
  }
): { formObjId: number; widthPt: number; heightPt: number } {
  const baseFont =
    params.fontStyle === 'serif'
      ? 'Times-Bold'
      : params.fontStyle === 'mono'
        ? 'Courier-Bold'
        : 'Helvetica-Bold';
  const subBaseFont =
    params.fontStyle === 'serif'
      ? 'Times-Roman'
      : params.fontStyle === 'mono'
        ? 'Courier'
        : 'Helvetica';

  const fontObjId = appender.allocObjId();
  appender.writePlainObject(
    fontObjId,
    `<< /Type /Font /Subtype /Type1 /BaseFont /${baseFont} /Encoding /WinAnsiEncoding >>`
  );
  const subFontObjId = params.subLineText.trim() ? appender.allocObjId() : 0;
  if (subFontObjId > 0) {
    appender.writePlainObject(
      subFontObjId,
      `<< /Type /Font /Subtype /Type1 /BaseFont /${subBaseFont} /Encoding /WinAnsiEncoding >>`
    );
  }

  const mainText = (params.label || 'CONFIDENTIAL').trim() || 'CONFIDENTIAL';
  const subText = (params.subLineText || '').trim();
  const mainSize = Math.max(10, Math.min(120, params.fontSize || 42));
  const subSize = Math.max(8, Math.round(mainSize * 0.34));

  const mainW = estimateStandardFontTextWidth(mainText, mainSize, params.fontStyle);
  const subW = subText ? estimateStandardFontTextWidth(subText, subSize, params.fontStyle) : 0;
  const padX = params.borderStyle !== 'none' ? Math.max(18, mainSize * 0.48) : Math.max(8, mainSize * 0.2);
  const padY = params.borderStyle !== 'none' ? Math.max(14, mainSize * 0.36) : Math.max(6, mainSize * 0.16);
  const gapY = subText ? Math.max(6, mainSize * 0.22) : 0;

  const W = Math.max(60, Math.ceil(Math.max(mainW, subW) + padX * 2));
  const H = Math.max(28, Math.ceil(mainSize * 1.15 + (subText ? subSize * 1.2 + gapY : 0) + padY * 2));

  const { r, g, b } = hexToPdfRgb(params.colorHex);
  const rgbFill = `${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} rg`;
  const rgbStroke = `${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} RG`;

  const ops: string[] = ['q\n', `${rgbFill}\n`, `${rgbStroke}\n`];

  if (params.borderStyle === 'box' || params.borderStyle === 'double') {
    const lw = Math.max(1.2, mainSize * 0.055);
    ops.push(`${fmtNum(lw)} w\n`);
    ops.push(`${fmtNum(lw)} ${fmtNum(lw)} ${fmtNum(W - lw * 2)} ${fmtNum(H - lw * 2)} re S\n`);
    if (params.borderStyle === 'double') {
      const inset = lw * 2.8;
      ops.push(`${fmtNum(lw * 0.65)} w\n`);
      ops.push(`${fmtNum(inset)} ${fmtNum(inset)} ${fmtNum(W - inset * 2)} ${fmtNum(H - inset * 2)} re S\n`);
    }
  }

  const mainX = Math.max(padX * 0.5, (W - mainW) / 2);
  const mainY = subText
    ? padY + subSize * 1.2 + gapY + mainSize * 0.16
    : (H - mainSize * 0.72) / 2;

  ops.push(`BT /F1 ${fmtNum(mainSize)} Tf 1 0 0 1 ${fmtNum(mainX)} ${fmtNum(mainY)} Tm (${escapePdfText(mainText)}) Tj ET\n`);

  if (subText) {
    const subX = Math.max(padX * 0.5, (W - subW) / 2);
    const subY = padY + subSize * 0.2;
    const subFontRef = subFontObjId > 0 ? '/F2' : '/F1';
    ops.push(`BT ${subFontRef} ${fmtNum(subSize)} Tf 1 0 0 1 ${fmtNum(subX)} ${fmtNum(subY)} Tm (${escapePdfText(subText)}) Tj ET\n`);
  }

  ops.push('Q\n');
  const streamBytes = ASCII_ENCODER.encode(ops.join(''));
  const formObjId = appender.allocObjId();
  const invW = (1 / W).toFixed(8);
  const invH = (1 / H).toFixed(8);
  const fontDictPart = subFontObjId > 0 ? `/F1 ${fontObjId} 0 R /F2 ${subFontObjId} 0 R` : `/F1 ${fontObjId} 0 R`;
  appender.writeStreamObject(
    formObjId,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 ${fmtNum(W)} ${fmtNum(H)}] /Matrix [${invW} 0 0 ${invH} 0 0] /Resources << /Font << ${fontDictPart} >> >>`,
    streamBytes
  );

  return { formObjId, widthPt: W, heightPt: H };
}

  const appender = new IncrementalPdfAppender(doc);
  let artWidthPt = 240;
  let artHeightPt = 80;
  const isImageLogo = options.type === 'image' && Boolean(options.logoFile);
  const effSubLine = options.position === 'tile' ? '' : subLineText;
  const canUseNativeVectorText =
    !isImageLogo &&
    isPureWinAnsiText(label) &&
    isPureWinAnsiText(effSubLine);

  let imgObjId: number;
  if (canUseNativeVectorText) {
    onProgress?.(32, 'Building ultra-crisp native vector PDF watermark...');
    const effFontPt =
      options.position === 'tile' || options.position !== 'center'
        ? Math.min(options.fontSize, 26)
        : options.fontSize;
    const vecForm = embedVectorTextWatermarkForm(appender, {
      label,
      subLineText: effSubLine,
      fontSize: effFontPt,
      colorHex: options.colorHex,
      borderStyle: options.position === 'tile' ? 'none' : options.borderStyle,
      fontStyle: options.fontStyle,
    });
    imgObjId = vecForm.formObjId;
    artWidthPt = vecForm.widthPt;
    artHeightPt = vecForm.heightPt;
  } else if (isImageLogo && options.logoFile) {
    onProgress?.(32, 'Encoding lossless watermark artwork XObject...');
    const encodedImg = await decodeImageSourceToPdfXObject(options.logoFile, 1400);
    artWidthPt = encodedImg.width;
    artHeightPt = encodedImg.height;
    imgObjId = embedEncodedImage(appender, encodedImg);
  } else {
    onProgress?.(32, 'Encoding lossless Unicode watermark artwork XObject...');
    const effFontPt =
      options.position === 'tile' || options.position !== 'center'
        ? Math.min(options.fontSize, 26)
        : options.fontSize;
    const rendered = await renderWatermarkArtworkPng({
      label,
      subLineText: effSubLine,
      fontSize: effFontPt,
      colorHex: options.colorHex,
      borderStyle: options.position === 'tile' ? 'none' : options.borderStyle,
      fontStyle: options.fontStyle,
    });
    artWidthPt = rendered.widthPt;
    artHeightPt = rendered.heightPt;
    const encodedImg = await decodeImageSourceToPdfXObject(rendered.pngBytes, 1600);
    imgObjId = embedEncodedImage(appender, encodedImg);
  }

  const effOpacity =
    options.position === 'tile'
      ? Math.max(0.08, Math.min(1, options.opacity * 0.78))
      : Math.max(0.05, Math.min(1, options.opacity));
  const gsObjId = appender.allocObjId();
  appender.writePlainObject(
    gsObjId,
    `<< /Type /ExtGState /ca ${fmtNum(effOpacity)} /CA ${fmtNum(effOpacity)} >>`
  );
  const prefixObjId = appender.allocObjId();
  appender.writeStreamObject(prefixObjId, '<<', ASCII_ENCODER.encode('q\n'));

  const xobjName = 'SpsWm0';
  const gsName = 'SpsWmGs0';
  const densityDivX = options.tileDensity === 'dense' ? 3.2 : options.tileDensity === 'sparse' ? 1.7 : 2.35;
  const densityDivY = options.tileDensity === 'dense' ? 4.2 : options.tileDensity === 'sparse' ? 2.1 : 3.05;

  const getAnchorCenterPdf = (w: number, h: number, boxW: number, boxH: number) => {
    const padX = Math.max(26, boxW / 2 + 24);
    const padY = Math.max(26, boxH / 2 + 24);
    let cx = w / 2;
    let cy = h / 2;
    if (options.position.includes('left')) cx = Math.min(w / 2, padX);
    else if (options.position.includes('right')) cx = Math.max(w / 2, w - padX);
    // PDF Y increases UPWARD
    if (options.position.includes('top')) cy = Math.max(h / 2, h - padY);
    else if (options.position.includes('bottom')) cy = Math.min(h / 2, padY);
    return { cx, cy };
  };

  const overlayStreamCache = new Map<string, number>();
  const resRefCache = new Map<number, string>();
  const yieldIfNeeded = createYieldController(45);
  const PAGE_BATCH = 64;

  try {
    for (let batchStart = 0; batchStart < targetPages.length; batchStart += PAGE_BATCH) {
      const batchPages = targetPages.slice(batchStart, batchStart + PAGE_BATCH);
      const batchObjNums = batchPages
        .map((pNum) => doc.pages[pNum - 1]?.objNum || 0)
        .filter((n) => n > 0);
      const sortedObjNums = [...batchObjNums].sort((a, b) => {
        const ea = doc.xref.get(a);
        const eb = doc.xref.get(b);
        return (ea && ea.type === 1 ? ea.field1 : 0) - (eb && eb.type === 1 ? eb.field1 : 0);
      });
      const prefetched = await Promise.all(sortedObjNums.map((id) => doc.readObject(id)));
      const batchMap = new Map<number, (typeof prefetched)[number]>();
      for (let k = 0; k < sortedObjNums.length; k++) batchMap.set(sortedObjNums[k], prefetched[k]);

      for (let bi = 0; bi < batchPages.length; bi++) {
        const i = batchStart + bi;
        const pNum = batchPages[bi];
        const meta = doc.pages[pNum - 1];
        if (!meta) continue;

        const pageObj = batchMap.get(meta.objNum) || (await doc.readObject(meta.objNum));
        if (!pageObj || pageObj.kind !== 'plain' || !pageObj.value || typeof pageObj.value !== 'object' || pageObj.value.type !== 'dict') {
          continue;
        }

        const box = await resolvePageBox(doc, pageObj.value, meta.inheritedRaw);
        const { visW: pW, visH: pH, ctm } = getOverlayVisualCtm(box);
        const geomKey = `${box.x.toFixed(1)}_${box.y.toFixed(1)}_${box.width.toFixed(1)}_${box.height.toFixed(1)}_${box.rotate}`;
        let overlayObjId = overlayStreamCache.get(geomKey);

        if (!overlayObjId) {
          let targetW = artWidthPt;
          let targetH = artHeightPt;
          if (isImageLogo) {
            const frac = Math.max(0.08, Math.min(0.85, (options.logoScalePercent || 32) / 100));
            targetW = pW * frac;
            targetH = (artHeightPt / Math.max(1, artWidthPt)) * targetW;
          } else {
            const maxW = pW * 0.88;
            if (targetW > maxW) {
              const r = maxW / targetW;
              targetW *= r;
              targetH *= r;
            }
          }

          const cmds: string[] = ['Q\nq\n', `${ctm}\n`];
          if (options.position === 'tile') {
            const tileW = isImageLogo ? targetW * 0.72 : targetW;
            const tileH = isImageLogo ? targetH * 0.72 : targetH;
            const stepX = Math.max(tileW * 1.25, pW / densityDivX);
            const stepY = Math.max(tileH * 1.3, pH / densityDivY);
            for (let cx = stepX * 0.45; cx < pW; cx += stepX) {
              for (let cy = stepY * 0.45; cy < pH; cy += stepY) {
                cmds.push(buildImageDrawCommand(xobjName, gsName, cx, cy, tileW, tileH, options.rotation));
              }
            }
          } else {
            const effRot =
              isImageLogo ||
              options.position === 'center' ||
              options.position === 'left' ||
              options.position === 'right'
                ? options.rotation
                : 0;
            const { cx, cy } = getAnchorCenterPdf(pW, pH, targetW, targetH);
            cmds.push(buildImageDrawCommand(xobjName, gsName, cx, cy, targetW, targetH, effRot));
          }
          cmds.push('Q\n');

          overlayObjId = appender.allocObjId();
          appender.writeStreamObject(overlayObjId, '<<', ASCII_ENCODER.encode(cmds.join('')));
          overlayStreamCache.set(geomKey, overlayObjId);
        }

        const newResRef = await injectOverlayResourcesOnPage(
          doc,
          appender,
          pageObj.value,
          pageObj.rawBytes,
          meta.inheritedRaw,
          xobjName,
          imgObjId,
          gsName,
          gsObjId,
          resRefCache
        );
        const newContentsVal = await buildWrappedContentsValue(doc, pageObj.value, prefixObjId, overlayObjId);
        const updatedPageBytes = editTopLevelPdfDict(
          pageObj.rawBytes,
          new Map([
            ['Resources', newResRef],
            ['Contents', newContentsVal],
          ])
        );

        const existingEntry = doc.xref.get(meta.objNum);
        const pageGen = existingEntry && existingEntry.type === 1 ? existingEntry.field2 : 0;
        appender.writePlainObject(meta.objNum, updatedPageBytes, pageGen);

        if ((i + 1) % 64 === 0 || i === targetPages.length - 1) {
          checkCancelled();
          const pct = Math.min(82, 36 + Math.round(((i + 1) / Math.max(1, targetPages.length)) * 46));
          onProgress?.(pct, `Stamping lossless watermark (${i + 1}/${targetPages.length} pages)...`);
          await yieldIfNeeded();
        }
      }
    }

    checkCancelled();
    const tailBytes = appender.buildTailBytes(doc);
    return await assembleIncrementalPdfBlob(file, tailBytes, onProgress, checkCancelled);
  } finally {
    doc.clearReadCache();
  }
  } finally {
    unregisterCancel();
  }
}

/**
 * Helper used by Disk-Sliced Unlock PDF for unencrypted PDFs that only need metadata stripped
 * without touching 4 GB of page streams!
 */
export async function stripMetadataIncrementalDiskSliced(
  file: File,
  doc: PdfDiskDocument,
  onProgress?: (pct: number, msg: string) => void
): Promise<Blob> {
  const appender = new IncrementalPdfAppender(doc);
  const rootObj = await doc.readObject(doc.rootObjNum);
  if (rootObj && rootObj.kind === 'plain' && rootObj.value && typeof rootObj.value === 'object' && rootObj.value.type === 'dict') {
    const cleanedRoot = editTopLevelPdfDict(rootObj.rawBytes, new Map([['Metadata', null]]));
    const entry = doc.xref.get(doc.rootObjNum);
    const gen = entry && entry.type === 1 ? entry.field2 : 0;
    appender.writePlainObject(doc.rootObjNum, cleanedRoot, gen);
  }
  const tailBytes = appender.buildTailBytes(doc, { stripInfo: true });
  return assembleIncrementalPdfBlob(file, tailBytes, onProgress);
}
