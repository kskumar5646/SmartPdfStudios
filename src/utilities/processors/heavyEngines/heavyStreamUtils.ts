/**
 * Shared Zero-Heap Streaming Utilities for Heavy PDF & Office Tools
 * Works identically inside both isolated Web Workers and the Main Thread.
 *
 * Includes:
 * 1. Device-aware memory guard (`isLowMemoryMobileDevice`, `getSafePdfLibLoadCapBytes`)
 * 2. Disk-backed `streamPdfDocumentToBlob` (replaces pdf-lib's monolithic `save()` Uint8Array!)
 * 3. Disk-backed `StreamingStoreZipBuilder` (zero-copy STORE-mode ZIP Blob writer with chunked CRC32)
 * 4. Disk-backed `StreamingPdf14ImageBuilder` (constant ~30 MB RAM PDF 1.4 writer for huge files)
 */

import type { PDFDocument, PDFObject, PDFRef } from 'pdf-lib';
import { PDFDict, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

export function isLowMemoryMobileDevice(): boolean {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const ua = nav?.userAgent || '';
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua);
    const devMem = (nav as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory;
    const isLowRam = typeof devMem === 'number' && devMem > 0 && devMem <= 4;
    return isMobileUa || isLowRam;
  } catch {
    return false;
  }
}

/**
 * Maximum PDF file size safely loadable in pdf-lib's JS heap without risking tab/worker OOM.
 * Above this threshold, heavy engines automatically use 64 KB PDF.js Range-Transport streaming!
 */
export function getSafePdfLibLoadCapBytes(): number {
  return isLowMemoryMobileDevice() ? 135 * 1024 * 1024 : 320 * 1024 * 1024;
}

/**
 * Lightweight 64 KB tail scan to check whether a PDF trailer contains an /Encrypt entry
 * without loading the entire PDF file into RAM.
 */
export async function hasPdfEncryptDictionaryFast(file: File): Promise<boolean> {
  try {
    const tailLen = Math.min(file.size, 65536);
    const tailBuf = await file.slice(Math.max(0, file.size - tailLen), file.size).arrayBuffer();
    const text = new TextDecoder('latin1').decode(tailBuf);
    return /\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(text);
  } catch {
    return false;
  }
}

/**
 * Universal zero-overhead pre-flight guard for owner-encrypted (empty open password) PDFs.
 * - Unencrypted PDFs return immediately in <2ms via a 64 KB tail scan (zero RAM overhead).
 * - Owner-encrypted PDFs (print/copy restricted, no opening password) are cleanly and losslessly
 *   decrypted (1 KB to 2 GB+ via disk-sliced unlock + QPDF fallback <= 80 MB) so downstream
 *   pdf-lib and disk-sliced engines never corrupt fonts/text into symbols.
 * - Truly password-locked PDFs throw a clear user-facing error (unless throwOnPasswordRequired=false).
 */
export async function ensureUnlockedPdfFileForProcessing(
  file: File,
  options?: {
    password?: string;
    throwOnPasswordRequired?: boolean;
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{ file: File; wasAutoUnlocked: boolean }> {
  const isPdfLike =
    file.type === 'application/pdf' ||
    /\.pdf$/i.test(file.name);
  if (!isPdfLike || file.size === 0) {
    return { file, wasAutoUnlocked: false };
  }

  const hasEncrypt = await hasPdfEncryptDictionaryFast(file);
  if (!hasEncrypt) {
    return { file, wasAutoUnlocked: false };
  }

  const suppliedPassword = options?.password ?? '';
  options?.onProgress?.(6, 'Decrypting protected PDF structure losslessly...');

  // 1. Try disk-sliced lossless decryption (works for 1 KB to 2 GB+ files, AES-256/AES-128/RC4-128)
  let diskErr: unknown = null;
  try {
    const { unlockPdfDiskSlicedEngine } = await import('./diskSlicePdfUnlock');
    const unlocked = await unlockPdfDiskSlicedEngine(file, {
      password: suppliedPassword,
      onProgress: options?.onProgress
        ? (p, m) => options.onProgress?.(Math.min(18, Math.round(6 + p * 0.12)), m)
        : undefined,
    });
    if (unlocked.blob && unlocked.blob.size > 0) {
      const cleanFile = new File([unlocked.blob], file.name, { type: 'application/pdf' });
      return { file: cleanFile, wasAutoUnlocked: true };
    }
  } catch (err) {
    diskErr = err;
  }

  // 2. Fallback to QPDF WASM decryption for <= 80 MB legacy/complex encrypted PDFs
  if (file.size <= 80 * 1024 * 1024) {
    try {
      const { runQpdfDecryptWasm } = await import('../../qpdfWasmEngine');
      const decryptedBytes = await runQpdfDecryptWasm(file, suppliedPassword);
      if (decryptedBytes && decryptedBytes.byteLength > 0) {
        const cleanFile = new File(
          [decryptedBytes as unknown as BlobPart],
          file.name,
          { type: 'application/pdf' }
        );
        return { file: cleanFile, wasAutoUnlocked: true };
      }
    } catch {
      // Truly requires a valid user opening password
    }
  }

  if (options?.throwOnPasswordRequired !== false) {
    const errText = diskErr instanceof Error ? diskErr.message : '';
    if (suppliedPassword.length > 0) {
      throw new Error(
        `Incorrect password for "${file.name}". Please check the PDF password and try again.`
      );
    }
    if (/password|incorrect|unlock|encrypted/i.test(errText)) {
      throw new Error(
        `"${file.name}" is password-protected. Enter its opening password or unlock it first with the Unlock PDF tool.`
      );
    }
    throw new Error(
      `"${file.name}" uses PDF encryption that requires a password. Enter its password or unlock it first with Unlock PDF.`
    );
  }

  return { file, wasAutoUnlocked: false };
}

/**
 * Streams an entire pdf-lib PDFDocument directly into 4 MB disk-backed Blob chunks.
 * Eliminates pdf-lib's monolithic `pdfDoc.save()` Uint8Array allocation (cuts peak save RAM by >50%)
 * while preserving full PDF structure including Encrypt, ID, Info, and Root trailer entries.
 */
export async function streamPdfDocumentToBlob(
  pdfDoc: PDFDocument,
  options?: {
    skipFlush?: boolean;
    preserveEncrypt?: boolean;
    onProgress?: (pct: number, msg: string) => void;
    progressStart?: number;
    progressSpan?: number;
  }
): Promise<Blob> {
  if (!options?.skipFlush) {
    await pdfDoc.flush();
  }

  const encoder = new TextEncoder();
  const blobParts: BlobPart[] = [];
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
    if (len >= CHUNK_CAP) {
      flushStage();
      blobParts.push(new Blob([bytes as unknown as BlobPart]));
      return;
    }
    if (stagePos + len > CHUNK_CAP) flushStage();
    stageBuf.set(bytes, stagePos);
    stagePos += len;
  };

  const writeAscii = (text: string) => writeBytes(encoder.encode(text));

  // Standard PDF 1.7 binary header
  writeBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const context = pdfDoc.context;
  const indirects = context.enumerateIndirectObjects();
  const lengthName = PDFName.of('Length');

  let maxObjNum = 0;
  for (let i = 0; i < indirects.length; i++) {
    const objNum = indirects[i][0].objectNumber;
    if (objNum > maxObjNum) maxObjNum = objNum;
  }

  const offsets = new Float64Array(maxObjNum + 1);
  const gens = new Int32Array(maxObjNum + 1);
  const present = new Uint8Array(maxObjNum + 1);

  const pStart = options?.progressStart ?? 60;
  const pSpan = options?.progressSpan ?? 35;

  for (let i = 0; i < indirects.length; i++) {
    const [ref, obj] = indirects[i] as [PDFRef, PDFObject];
    const objNum = ref.objectNumber;
    const genNum = ref.generationNumber;
    if (objNum <= 0) continue;

    offsets[objNum] = byteCursor;
    gens[objNum] = genNum;
    present[objNum] = 1;

    writeAscii(`${objNum} ${genNum} obj\n`);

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

    if (i > 0 && i % 300 === 0) {
      if (options?.onProgress) {
        const pct = Math.min(96, pStart + Math.round((i / Math.max(1, indirects.length)) * pSpan));
        options.onProgress(pct, `Streaming PDF objects (${Math.round((i / Math.max(1, indirects.length)) * 100)}%)...`);
      }
      await yieldTick();
    }
  }

  const totalSize = maxObjNum + 1;
  const xrefStart = byteCursor;
  writeAscii(`xref\n0 ${totalSize}\n0000000000 65535 f \n`);

  for (let start = 1; start < totalSize; start += 2000) {
    const end = Math.min(totalSize, start + 2000);
    let chunk = '';
    for (let n = start; n < end; n++) {
      if (present[n]) {
        chunk += `${String(Math.floor(offsets[n])).padStart(10, '0')} ${String(gens[n]).padStart(5, '0')} n \n`;
      } else {
        chunk += '0000000000 65535 f \n';
      }
    }
    writeAscii(chunk);
  }

  // Build trailer dictionary preserving Root, Info, Encrypt, and ID
  const trailerDict = PDFDict.withContext(context);
  trailerDict.set(PDFName.of('Size'), PDFNumber.of(totalSize));
  const ti = context.trailerInfo;
  if (ti.Root) trailerDict.set(PDFName.of('Root'), ti.Root as PDFObject);
  if (ti.Info) trailerDict.set(PDFName.of('Info'), ti.Info as PDFObject);
  if (options?.preserveEncrypt && ti.Encrypt) trailerDict.set(PDFName.of('Encrypt'), ti.Encrypt as PDFObject);
  if (ti.ID) trailerDict.set(PDFName.of('ID'), ti.ID as PDFObject);

  writeAscii('trailer\n');
  const trailerBytes = new Uint8Array(trailerDict.sizeInBytes());
  trailerDict.copyBytesInto(trailerBytes, 0);
  writeBytes(trailerBytes);
  writeAscii(`\nstartxref\n${xrefStart}\n%%EOF\n`);

  flushStage();
  return new Blob(blobParts, { type: 'application/pdf' });
}

// =========================================================================
// Zero-Copy Streaming STORE-Mode ZIP Blob Builder (CRC32 + Disk-Backed Blobs)
// =========================================================================

let crcTableCache: Uint32Array | null = null;
function getCrc32Table(): Uint32Array {
  if (crcTableCache) return crcTableCache;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  crcTableCache = table;
  return table;
}

function updateCrc32(crc: number, chunk: Uint8Array): number {
  const table = getCrc32Table();
  let c = crc >>> 0;
  const len = chunk.length;
  let i = 0;
  const limit = len - 3;
  for (; i < limit; i += 4) {
    c = table[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
    c = table[(c ^ chunk[i + 1]) & 0xff] ^ (c >>> 8);
    c = table[(c ^ chunk[i + 2]) & 0xff] ^ (c >>> 8);
    c = table[(c ^ chunk[i + 3]) & 0xff] ^ (c >>> 8);
  }
  for (; i < len; i++) {
    c = table[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return c >>> 0;
}

async function computeBlobCrc32Streaming(
  blob: Blob,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  let crc = 0xffffffff;
  const SLICE = 4 * 1024 * 1024; // 4 MB slices -> fast streaming CRC32 with ~4 MB peak RAM even on 4 GB Blobs
  for (let offset = 0; offset < blob.size; offset += SLICE) {
    const end = Math.min(blob.size, offset + SLICE);
    const buf = await blob.slice(offset, end).arrayBuffer();
    crc = updateCrc32(crc, new Uint8Array(buf));
    if (onProgress && (end === blob.size || offset % (4 * SLICE) === 0)) {
      onProgress(end, blob.size);
    }
    if (offset > 0 && offset % (4 * SLICE) === 0) await yieldTick();
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntryMeta {
  nameBytes: Uint8Array;
  crc32: number;
  size: number;
  localHeaderOffset: number;
  dosTime: number;
  dosDate: number;
}

function currentDosDateTime(): { dosTime: number; dosDate: number } {
  const d = new Date();
  const dosTime =
    ((d.getHours() & 0x1f) << 11) |
    ((d.getMinutes() & 0x3f) << 5) |
    ((d.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

const ZIP32_MAX = 0xffffffff;

/**
 * Disk-backed STORE-mode ZIP/ZIP64 builder.
 * Appends Blobs/Uint8Arrays directly into BlobPart[] without holding all entries in JS RAM
 * or wasting CPU/RAM trying to DEFLATE already-compressed PDFs or JPEGs.
 * Automatically emits valid ZIP64 extra fields & EOCD64 records when size/offset exceeds 4 GiB.
 */
export class StreamingStoreZipBuilder {
  private parts: BlobPart[] = [];
  private entries: ZipEntryMeta[] = [];
  private offset = 0;
  private encoder = new TextEncoder();

  private coalesceIfNeeded() {
    // Keep flat BlobPart[] (no recursive Blob nesting, which can fail Android Chrome's DownloadManager)
  }

  async addFile(
    path: string,
    data: Blob | Uint8Array | string,
    onHashProgress?: (done: number, total: number) => void
  ): Promise<void> {
    const nameBytes = this.encoder.encode(path);
    const { dosTime, dosDate } = currentDosDateTime();

    let payloadBlob: Blob;
    let crc32: number;
    let size: number;

    if (typeof data === 'string') {
      const encoded = this.encoder.encode(data);
      crc32 = (updateCrc32(0xffffffff, encoded) ^ 0xffffffff) >>> 0;
      size = encoded.byteLength;
      payloadBlob = new Blob([encoded]);
    } else if (data instanceof Uint8Array) {
      crc32 = (updateCrc32(0xffffffff, data) ^ 0xffffffff) >>> 0;
      size = data.byteLength;
      payloadBlob = new Blob([data as unknown as BlobPart]);
    } else {
      payloadBlob = data;
      size = data.size;
      crc32 = await computeBlobCrc32Streaming(data, onHashProgress);
    }

    const needZip64Local = size >= ZIP32_MAX;
    const extraLen = needZip64Local ? 20 : 0;
    const localHeader = new Uint8Array(30 + nameBytes.length + extraLen);
    const dv = new DataView(localHeader.buffer);
    dv.setUint32(0, 0x04034b50, true); // Local file header signature
    dv.setUint16(4, needZip64Local ? 45 : 20, true); // Version needed (4.5 for ZIP64, 2.0 otherwise)
    dv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    dv.setUint16(8, 0, true); // Compression method: 0 = STORE
    dv.setUint16(10, dosTime, true);
    dv.setUint16(12, dosDate, true);
    dv.setUint32(14, crc32, true);
    dv.setUint32(18, needZip64Local ? ZIP32_MAX : size, true);
    dv.setUint32(22, needZip64Local ? ZIP32_MAX : size, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, extraLen, true);
    localHeader.set(nameBytes, 30);

    if (needZip64Local) {
      const exPos = 30 + nameBytes.length;
      dv.setUint16(exPos, 0x0001, true); // ZIP64 Extended Information Extra Field
      dv.setUint16(exPos + 2, 16, true);
      dv.setBigUint64(exPos + 4, BigInt(size), true);
      dv.setBigUint64(exPos + 12, BigInt(size), true);
    }

    const localHeaderOffset = this.offset;
    this.parts.push(localHeader, payloadBlob);
    this.offset += localHeader.byteLength + size;

    this.entries.push({
      nameBytes,
      crc32,
      size,
      localHeaderOffset,
      dosTime,
      dosDate,
    });

    this.coalesceIfNeeded();
  }

  finish(mimeType = 'application/zip'): Blob {
    const centralDirStart = this.offset;
    let centralDirSize = 0;

    for (const e of this.entries) {
      const needZ64Size = e.size >= ZIP32_MAX;
      const needZ64Offset = e.localHeaderOffset >= ZIP32_MAX;
      const z64DataLen = (needZ64Size ? 16 : 0) + (needZ64Offset ? 8 : 0);
      const extraLen = z64DataLen > 0 ? 4 + z64DataLen : 0;

      const cd = new Uint8Array(46 + e.nameBytes.length + extraLen);
      const dv = new DataView(cd.buffer);
      dv.setUint32(0, 0x02014b50, true); // Central directory header signature
      dv.setUint16(4, extraLen > 0 ? 45 : 20, true); // Version made by
      dv.setUint16(6, extraLen > 0 ? 45 : 20, true); // Version needed
      dv.setUint16(8, 0x0800, true); // UTF-8 flag
      dv.setUint16(10, 0, true); // STORE
      dv.setUint16(12, e.dosTime, true);
      dv.setUint16(14, e.dosDate, true);
      dv.setUint32(16, e.crc32, true);
      dv.setUint32(20, needZ64Size ? ZIP32_MAX : e.size, true);
      dv.setUint32(24, needZ64Size ? ZIP32_MAX : e.size, true);
      dv.setUint16(28, e.nameBytes.length, true);
      dv.setUint16(30, extraLen, true);
      dv.setUint16(32, 0, true); // Comment len
      dv.setUint16(34, 0, true); // Disk number start
      dv.setUint16(36, 0, true); // Internal attrs
      dv.setUint32(38, 0, true); // External attrs
      dv.setUint32(42, needZ64Offset ? ZIP32_MAX : e.localHeaderOffset, true);
      cd.set(e.nameBytes, 46);

      if (extraLen > 0) {
        let exPos = 46 + e.nameBytes.length;
        dv.setUint16(exPos, 0x0001, true);
        dv.setUint16(exPos + 2, z64DataLen, true);
        exPos += 4;
        if (needZ64Size) {
          dv.setBigUint64(exPos, BigInt(e.size), true);
          dv.setBigUint64(exPos + 8, BigInt(e.size), true);
          exPos += 16;
        }
        if (needZ64Offset) {
          dv.setBigUint64(exPos, BigInt(e.localHeaderOffset), true);
        }
      }

      this.parts.push(cd);
      centralDirSize += cd.byteLength;
    }

    const needZip64Eocd =
      this.entries.length >= 0xffff ||
      centralDirSize >= ZIP32_MAX ||
      centralDirStart >= ZIP32_MAX;

    if (needZip64Eocd) {
      const zip64EocdOffset = centralDirStart + centralDirSize;
      const z64Eocd = new Uint8Array(56);
      const zv = new DataView(z64Eocd.buffer);
      zv.setUint32(0, 0x06064b50, true); // ZIP64 EOCD signature
      zv.setBigUint64(4, 44n, true); // Remaining size
      zv.setUint16(12, 45, true); // Version made by
      zv.setUint16(14, 45, true); // Version needed
      zv.setUint32(16, 0, true); // Disk number
      zv.setUint32(20, 0, true); // Central dir start disk
      zv.setBigUint64(24, BigInt(this.entries.length), true);
      zv.setBigUint64(32, BigInt(this.entries.length), true);
      zv.setBigUint64(40, BigInt(centralDirSize), true);
      zv.setBigUint64(48, BigInt(centralDirStart), true);
      this.parts.push(z64Eocd);

      const z64Loc = new Uint8Array(20);
      const lv = new DataView(z64Loc.buffer);
      lv.setUint32(0, 0x07064b50, true); // ZIP64 EOCD Locator signature
      lv.setUint32(4, 0, true); // Disk number with ZIP64 EOCD
      lv.setBigUint64(8, BigInt(zip64EocdOffset), true);
      lv.setUint32(16, 1, true); // Total disks
      this.parts.push(z64Loc);
    }

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true); // End of central directory signature
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, Math.min(0xffff, this.entries.length), true);
    ev.setUint16(10, Math.min(0xffff, this.entries.length), true);
    ev.setUint32(12, Math.min(ZIP32_MAX, centralDirSize), true);
    ev.setUint32(16, Math.min(ZIP32_MAX, centralDirStart), true);
    ev.setUint16(20, 0, true);
    this.parts.push(eocd);

    return new Blob(this.parts, { type: mimeType });
  }
}

// =========================================================================
// Zero-Heap Disk-Backed PDF 1.4 Image Page Stream Writer (~30 MB Constant RAM)
// =========================================================================

export class StreamingPdf14ImageBuilder {
  private encoder = new TextEncoder();
  private parts: BlobPart[] = [];
  private stageBuf = new Uint8Array(4 * 1024 * 1024);
  private stagePos = 0;
  private byteCursor = 0;
  private objOffsets: number[] = [0, 0, 0]; // 1 = Catalog, 2 = Pages
  private nextObjId = 3;
  private pageObjIds: number[] = [];

  constructor() {
    this.writeBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
    );
  }

  private flushStage() {
    if (this.stagePos > 0) {
      this.parts.push(new Blob([this.stageBuf.slice(0, this.stagePos)]));
      this.stagePos = 0;
    }
  }

  private writeBytes(bytes: Uint8Array) {
    const len = bytes.byteLength;
    if (len === 0) return;
    this.byteCursor += len;
    if (len >= this.stageBuf.byteLength) {
      this.flushStage();
      this.parts.push(new Blob([bytes as unknown as BlobPart]));
      return;
    }
    if (this.stagePos + len > this.stageBuf.byteLength) {
      this.flushStage();
    }
    this.stageBuf.set(bytes, this.stagePos);
    this.stagePos += len;
  }

  private writeAscii(text: string) {
    this.writeBytes(this.encoder.encode(text));
  }

  addJpegPage(
    jpegBytes: Uint8Array,
    pixelW: number,
    pixelH: number,
    pageWidthPt: number,
    pageHeightPt: number
  ): void {
    const imgObjId = this.nextObjId++;
    const contentObjId = this.nextObjId++;
    const pageObjId = this.nextObjId++;

    this.objOffsets[imgObjId] = this.byteCursor;
    this.writeAscii(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.max(1, Math.round(pixelW))} /Height ${Math.max(1, Math.round(pixelH))} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
    );
    this.writeBytes(jpegBytes);
    this.writeAscii('\nendstream\nendobj\n');

    const pw = Number(pageWidthPt.toFixed(2));
    const ph = Number(pageHeightPt.toFixed(2));
    const contentStream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = this.encoder.encode(contentStream);

    this.objOffsets[contentObjId] = this.byteCursor;
    this.writeAscii(`${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    this.writeBytes(contentBytes);
    this.writeAscii('\nendstream\nendobj\n');

    this.objOffsets[pageObjId] = this.byteCursor;
    this.writeAscii(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    this.pageObjIds.push(pageObjId);
  }

  getPageCount(): number {
    return this.pageObjIds.length;
  }

  finish(title?: string): Blob {
    let infoObjId = 0;
    if (title && title.trim()) {
      infoObjId = this.nextObjId++;
      this.objOffsets[infoObjId] = this.byteCursor;
      const safeTitle = title.replace(/[()\\]/g, '').replace(/[^\x20-\x7e]/g, ' ').trim();
      this.writeAscii(
        `${infoObjId} 0 obj\n<< /Title (${safeTitle}) /Creator (Smart PDF Studio) >>\nendobj\n`
      );
    }

    this.objOffsets[1] = this.byteCursor;
    this.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    this.objOffsets[2] = this.byteCursor;
    this.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${this.pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pageObjIds.length} >>\nendobj\n`
    );

    const xrefStart = this.byteCursor;
    this.writeAscii(`xref\n0 ${this.nextObjId}\n0000000000 65535 f \n`);
    for (let start = 1; start < this.nextObjId; start += 2000) {
      const end = Math.min(this.nextObjId, start + 2000);
      let chunk = '';
      for (let id = start; id < end; id++) {
        chunk += `${String(this.objOffsets[id] || 0).padStart(10, '0')} 00000 n \n`;
      }
      this.writeAscii(chunk);
    }

    const infoPart = infoObjId > 0 ? ` /Info ${infoObjId} 0 R` : '';
    this.writeAscii(
      `trailer\n<< /Size ${this.nextObjId} /Root 1 0 R${infoPart} >>\nstartxref\n${xrefStart}\n%%EOF\n`
    );
    this.flushStage();
    return new Blob(this.parts, { type: 'application/pdf' });
  }
}

/**
 * OPFS Disk-Backed Streaming PDF 1.4 Image Page Writer (~25 MB Constant RAM up to 4+ GB outputs).
 * Streams every JPEG page directly to browser OPFS disk segments instead of accumulating Blob parts in RAM.
 */
export class OpfsStreamingPdf14ImageBuilder {
  private encoder = new TextEncoder();
  private writer: import('./opfsDiskStreamWriter').OpfsDiskStreamWriter | null = null;
  private initialized = false;
  private objOffsets: number[] = [0, 0, 0]; // 1 = Catalog, 2 = Pages
  private nextObjId = 3;
  private pageObjIds: number[] = [];
  private expectedBytes: number;

  constructor(expectedBytes = 64 * 1024 * 1024) {
    this.expectedBytes = expectedBytes;
  }

  private async ensureWriter(): Promise<import('./opfsDiskStreamWriter').OpfsDiskStreamWriter> {
    if (!this.writer) {
      const { OpfsDiskStreamWriter } = await import('./opfsDiskStreamWriter');
      this.writer = new OpfsDiskStreamWriter({ expectedBytes: this.expectedBytes });
    }
    if (!this.initialized) {
      this.initialized = true;
      await this.writer.writeBytes(
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
      );
    }
    return this.writer;
  }

  async addJpegPage(
    jpegBytes: Uint8Array,
    pixelW: number,
    pixelH: number,
    pageWidthPt: number,
    pageHeightPt: number
  ): Promise<void> {
    const w = await this.ensureWriter();
    const imgObjId = this.nextObjId++;
    const contentObjId = this.nextObjId++;
    const pageObjId = this.nextObjId++;

    this.objOffsets[imgObjId] = w.byteCursor;
    await w.writeAscii(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.max(1, Math.round(pixelW))} /Height ${Math.max(1, Math.round(pixelH))} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
    );
    await w.writeBytes(jpegBytes);
    await w.writeAscii('\nendstream\nendobj\n');

    const pw = Number(pageWidthPt.toFixed(2));
    const ph = Number(pageHeightPt.toFixed(2));
    const contentStream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = this.encoder.encode(contentStream);

    this.objOffsets[contentObjId] = w.byteCursor;
    await w.writeAscii(`${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    await w.writeBytes(contentBytes);
    await w.writeAscii('\nendstream\nendobj\n');

    this.objOffsets[pageObjId] = w.byteCursor;
    await w.writeAscii(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    this.pageObjIds.push(pageObjId);
  }

  getPageCount(): number {
    return this.pageObjIds.length;
  }

  async finish(title?: string): Promise<Blob> {
    const w = await this.ensureWriter();
    let infoObjId = 0;
    if (title && title.trim()) {
      infoObjId = this.nextObjId++;
      this.objOffsets[infoObjId] = w.byteCursor;
      const safeTitle = title.replace(/[()\\]/g, '').replace(/[^\x20-\x7e]/g, ' ').trim();
      await w.writeAscii(
        `${infoObjId} 0 obj\n<< /Title (${safeTitle}) /Creator (Smart PDF Studio) >>\nendobj\n`
      );
    }

    this.objOffsets[1] = w.byteCursor;
    await w.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    this.objOffsets[2] = w.byteCursor;
    await w.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${this.pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pageObjIds.length} >>\nendobj\n`
    );

    const xrefStart = w.byteCursor;
    await w.writeAscii(`xref\n0 ${this.nextObjId}\n0000000000 65535 f \n`);
    for (let start = 1; start < this.nextObjId; start += 2000) {
      const end = Math.min(this.nextObjId, start + 2000);
      let chunk = '';
      for (let id = start; id < end; id++) {
        chunk += `${String(Math.floor(this.objOffsets[id] || 0)).padStart(10, '0')} 00000 n \n`;
      }
      await w.writeAscii(chunk);
    }

    const infoPart = infoObjId > 0 ? ` /Info ${infoObjId} 0 R` : '';
    await w.writeAscii(
      `trailer\n<< /Size ${this.nextObjId} /Root 1 0 R${infoPart} >>\nstartxref\n${xrefStart}\n%%EOF\n`
    );
    return await w.finish('application/pdf');
  }

  async abort(): Promise<void> {
    if (this.writer) {
      await this.writer.abort().catch(() => {});
      this.writer = null;
    }
  }
}

