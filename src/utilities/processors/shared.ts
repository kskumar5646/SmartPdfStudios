import type { PDFDocument, PDFPage, PDFFont } from 'pdf-lib';
import type { jsPDF as JsPDFType } from 'jspdf';
import type JSZipType from 'jszip';
import type QRCodeType from 'qrcode';
import type JsBarcodeType from 'jsbarcode';
import type pptxgen from 'pptxgenjs';

export type { PDFDocument, PDFPage, PDFFont, JsPDFType, JSZipType, QRCodeType, JsBarcodeType, pptxgen };

async function loadModuleWithRetry<T>(loader: () => Promise<T>, retries = 1): Promise<T> {
  try {
    return await loader();
  } catch (err) {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 250));
      return loadModuleWithRetry(loader, retries - 1);
    }
    throw err;
  }
}

let _pdfLibPromise: Promise<typeof import('pdf-lib')> | null = null;
export function getPdfLib() {
  if (!_pdfLibPromise) {
    _pdfLibPromise = loadModuleWithRetry(() => import('pdf-lib')).catch((err) => {
      _pdfLibPromise = null;
      throw err;
    });
  }
  return _pdfLibPromise;
}

let _jsPdfPromise: Promise<typeof import('jspdf')> | null = null;
export async function getJsPDF() {
  if (!_jsPdfPromise) {
    _jsPdfPromise = loadModuleWithRetry(() => import('jspdf')).catch((err) => {
      _jsPdfPromise = null;
      throw err;
    });
  }
  const m = await _jsPdfPromise;
  return m.default;
}

let _jsZipPromise: Promise<typeof JSZipType> | null = null;
export async function getJSZip() {
  if (!_jsZipPromise) {
    _jsZipPromise = loadModuleWithRetry(() => import('jszip'))
      .then((m) => {
        const mod = m as unknown as { default?: typeof JSZipType };
        return mod.default ?? (m as unknown as typeof JSZipType);
      })
      .catch((err) => {
        _jsZipPromise = null;
        throw err;
      });
  }
  return _jsZipPromise;
}

let _pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
export async function getPdfJs() {
  if (!_pdfjsPromise) {
    _pdfjsPromise = loadModuleWithRetry(() =>
      Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.js?url'),
      ])
    )
      .then(([lib, workerMod]) => {
        if (typeof window !== 'undefined' && lib.GlobalWorkerOptions) {
          lib.GlobalWorkerOptions.workerSrc = workerMod.default;
        }
        return lib;
      })
      .catch((err) => {
        _pdfjsPromise = null;
        throw err;
      });
  }
  return _pdfjsPromise;
}

let _qrCodePromise: Promise<typeof QRCodeType> | null = null;
export async function getQRCode() {
  if (!_qrCodePromise) {
    _qrCodePromise = loadModuleWithRetry(() => import('qrcode'))
      .then((m) => {
        const mod = m as unknown as { default?: typeof QRCodeType };
        return mod.default ?? (m as unknown as typeof QRCodeType);
      })
      .catch((err) => {
        _qrCodePromise = null;
        throw err;
      });
  }
  return _qrCodePromise;
}

let _jsBarcodePromise: Promise<typeof JsBarcodeType> | null = null;
export async function getJsBarcode() {
  if (!_jsBarcodePromise) {
    _jsBarcodePromise = loadModuleWithRetry(() => import('jsbarcode'))
      .then((m) => {
        const mod = m as unknown as { default?: typeof JsBarcodeType };
        return mod.default ?? (m as unknown as typeof JsBarcodeType);
      })
      .catch((err) => {
        _jsBarcodePromise = null;
        throw err;
      });
  }
  return _jsBarcodePromise;
}


export function parsePageRangeList(rangeStr: string | undefined, totalPages: number): number[] {
  if (!rangeStr || rangeStr.trim().toLowerCase() === 'all' || !rangeStr.trim()) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const picked = new Set<number>();
  rangeStr.split(',').forEach((part) => {
    const trimmed = part.trim();
    if (!trimmed) return;
    if (trimmed.includes('-')) {
      const [aRaw, bRaw] = trimmed.split('-');
      const a = parseInt(aRaw.trim(), 10);
      const b = parseInt(bRaw.trim(), 10);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const lo = Math.max(1, Math.min(a, b));
        const hi = Math.min(totalPages, Math.max(a, b));
        for (let p = lo; p <= hi; p++) picked.add(p);
      }
    } else {
      const single = parseInt(trimmed, 10);
      if (Number.isFinite(single) && single >= 1 && single <= totalPages) {
        picked.add(single);
      }
    }
  });
  const sorted = Array.from(picked).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : Array.from({ length: totalPages }, (_, i) => i + 1);
}

export type BlobStreamSegment =
  | {
      kind: 'opfs';
      fileName: string;
      handle: FileSystemFileHandle;
      size: number;
    }
  | {
      kind: 'blob';
      blob: Blob;
      size: number;
    };

export interface BlobStreamDescriptor {
  totalSize: number;
  mimeType: string;
  dirName: string;
  segments: BlobStreamSegment[];
  storedInBrowserOpfs: boolean;
}

const liveResultBlobMap = new Map<string, Blob>();
const opfsHandleByBlob = new WeakMap<Blob, FileSystemFileHandle>();
const streamDescriptorByBlob = new WeakMap<Blob, BlobStreamDescriptor>();
const protectedOpfsRefCounts = new Map<string, number>();

export function protectOpfsFileNames(fileNames: string[]): void {
  for (const name of fileNames) {
    if (!name) continue;
    protectedOpfsRefCounts.set(name, (protectedOpfsRefCounts.get(name) || 0) + 1);
  }
}

export function releaseOpfsFileNames(fileNames: string[]): void {
  for (const name of fileNames) {
    if (!name) continue;
    const prev = protectedOpfsRefCounts.get(name) || 0;
    if (prev <= 1) {
      protectedOpfsRefCounts.delete(name);
    } else {
      protectedOpfsRefCounts.set(name, prev - 1);
    }
  }
}

export function isOpfsFileProtected(fileName: string): boolean {
  return (protectedOpfsRefCounts.get(fileName) || 0) > 0;
}

export function registerOpfsHandleForBlob(blob: Blob, handle: FileSystemFileHandle): void {
  if (blob && handle) {
    opfsHandleByBlob.set(blob, handle);
  }
}

export function getOpfsHandleForBlob(blob: Blob | null | undefined): FileSystemFileHandle | null {
  if (!blob) return null;
  return opfsHandleByBlob.get(blob) ?? null;
}

export function registerBlobStreamDescriptor(blob: Blob, descriptor: BlobStreamDescriptor): void {
  if (blob && descriptor) {
    streamDescriptorByBlob.set(blob, descriptor);
  }
}

export function getBlobStreamDescriptor(blob: Blob | null | undefined): BlobStreamDescriptor | null {
  if (!blob) return null;
  return streamDescriptorByBlob.get(blob) ?? null;
}

function getOpfsSegmentNamesForBlob(blob: Blob | null | undefined): string[] {
  const desc = getBlobStreamDescriptor(blob);
  if (!desc) return [];
  const names: string[] = [];
  for (const seg of desc.segments) {
    if (seg.kind === 'opfs' && seg.fileName) {
      names.push(seg.fileName);
    }
  }
  return names;
}

export function createTrackedBlobUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  if (blob && blob.size > 0) {
    liveResultBlobMap.set(url, blob);
    const opfsNames = getOpfsSegmentNamesForBlob(blob);
    if (opfsNames.length > 0) {
      protectOpfsFileNames(opfsNames);
    }
  }
  return url;
}

export function getTrackedBlobByUrl(url: string | undefined | null): Blob | null {
  if (!url) return null;
  return liveResultBlobMap.get(url) ?? null;
}

export function revokeTrackedBlobUrl(url: string | undefined | null): void {
  if (!url) return;
  const existingBlob = liveResultBlobMap.get(url);
  liveResultBlobMap.delete(url);
  if (existingBlob) {
    const opfsNames = getOpfsSegmentNamesForBlob(existingBlob);
    if (opfsNames.length > 0) {
      releaseOpfsFileNames(opfsNames);
    }
  }
  if (url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export function createChainedFileFromBlob(
  sourceBlob: Blob,
  fileName: string,
  mimeType: string
): File {
  const chainedFile = new File([sourceBlob], fileName, {
    type: mimeType || sourceBlob.type || 'application/octet-stream',
    lastModified: Date.now(),
  });
  const desc = getBlobStreamDescriptor(sourceBlob);
  if (desc) {
    registerBlobStreamDescriptor(chainedFile, desc);
  }
  const opfsHandle = getOpfsHandleForBlob(sourceBlob);
  if (opfsHandle) {
    registerOpfsHandleForBlob(chainedFile, opfsHandle);
  }
  return chainedFile;
}

export function protectBlobOpfsSegments(blob: Blob | null | undefined): () => void {
  const opfsNames = getOpfsSegmentNamesForBlob(blob);
  if (opfsNames.length === 0) {
    return () => {};
  }
  protectOpfsFileNames(opfsNames);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseOpfsFileNames(opfsNames);
  };
}

const DOWNLOAD_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.html': 'text/html',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

function isMobileOrTabletUa(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIpadDesktopUa =
    /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  return /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua) || isIpadDesktopUa;
}

function isTopLevelBrowserWindow(): boolean {
  try {
    return typeof window !== 'undefined' && window.self === window.top;
  } catch {
    return false;
  }
}

function inferDownloadMime(filename: string, fallbackType?: string): string {
  if (fallbackType && fallbackType !== 'application/octet-stream') return fallbackType;
  const extMatch = /\.([a-z0-9]{1,8})$/i.exec(filename);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
  return (ext && DOWNLOAD_MIME_BY_EXT[ext]) || 'application/octet-stream';
}


function triggerAnchorDownload(href: string, filename: string, revokeAfterMs = 0): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    try {
      if (a.parentNode) a.parentNode.removeChild(a);
    } catch {
      // ignore
    }
    if (revokeAfterMs > 0 && href.startsWith('blob:')) {
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(href);
        } catch {
          // ignore
        }
      }, revokeAfterMs);
    }
  }, 1500);
}

function ensureTypedZeroCopyBlob(blob: Blob, expectedMime?: string): Blob {
  if (!expectedMime || expectedMime === 'application/octet-stream') return blob;
  if (blob.type && blob.type.toLowerCase() === expectedMime.toLowerCase()) return blob;
  // Zero-copy metadata wrapper pointing at the exact same disk/OPFS File or Blob
  return new Blob([blob], { type: expectedMime });
}

function withDownloadTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

async function resolveReadableSourceBlob(rawBlob: Blob, expectedMime?: string): Promise<Blob> {
  const desc = getBlobStreamDescriptor(rawBlob);
  const targetMime =
    expectedMime && expectedMime !== 'application/octet-stream'
      ? expectedMime
      : desc?.mimeType || rawBlob.type || 'application/octet-stream';
  if (desc && desc.segments.length > 0) {
    try {
      const freshParts: Blob[] = [];
      let totalFresh = 0;
      for (const seg of desc.segments) {
        const part =
          seg.kind === 'opfs'
            ? await withDownloadTimeout(seg.handle.getFile(), 8_000, 'OPFS file handle read')
            : seg.blob;
        if (!part || part.size === 0) {
          throw new Error('Empty output segment');
        }
        if (seg.size > 0 && part.size !== seg.size) {
          throw new Error(`Segment size mismatch (${part.size} vs ${seg.size})`);
        }
        freshParts.push(part);
        totalFresh += part.size;
      }
      if (freshParts.length === 1 && totalFresh > 0) {
        return ensureTypedZeroCopyBlob(freshParts[0], targetMime);
      }
      if (freshParts.length > 1 && totalFresh > 0) {
        return new Blob(freshParts, { type: targetMime });
      }
    } catch {
      // Fall through to single-handle or rawBlob lookup below
    }
  }
  const opfsHandle = getOpfsHandleForBlob(rawBlob);
  if (opfsHandle) {
    try {
      const freshFile = await opfsHandle.getFile();
      if (freshFile && freshFile.size > 0) {
        return ensureTypedZeroCopyBlob(freshFile, targetMime);
      }
    } catch {
      // Fall back to rawBlob directly
    }
  }
  return ensureTypedZeroCopyBlob(rawBlob, targetMime);
}

/**
 * Linear O(N) 4 MB Chunk Streamer (Supports 10 KB to 8 GB+ with ~4 MB Peak RAM!):
 * - If backed by a `BlobStreamDescriptor` (segmented Browser OPFS files OR zero-copy `file.slice()` segments),
 *   walks segments sequentially ONCE in O(N) time instead of calling `compoundBlob.slice()` thousands of times.
 * - Coalesces tiny fragments (< 4 MB) into 4 MB write buffers so disk/SW writes stay blazingly fast.
 */
export async function* streamBlobChunksLinear(
  rawBlob: Blob,
  chunkBytes = 4 * 1024 * 1024
): AsyncGenerator<Uint8Array, void, void> {
  const desc = getBlobStreamDescriptor(rawBlob);
  let lastYieldAt = Date.now();
  const maybeYield = async () => {
    const now = Date.now();
    if (now - lastYieldAt >= 45) {
      await new Promise((r) => setTimeout(r, 0));
      lastYieldAt = Date.now();
    }
  };

  if (desc && desc.segments.length > 0) {
    const stage = new Uint8Array(chunkBytes);
    let stagePos = 0;

    const flushStage = (): Uint8Array | null => {
      if (stagePos === 0) return null;
      const out = stage.slice(0, stagePos);
      stagePos = 0;
      return out;
    };

    for (const seg of desc.segments) {
      let segSource: Blob;
      if (seg.kind === 'opfs') {
        segSource = await seg.handle.getFile();
      } else {
        segSource = seg.blob;
      }
      if (seg.size > 0 && segSource.size !== seg.size) {
        throw new Error(
          `Browser storage segment size mismatch (${segSource.size} vs ${seg.size} bytes). Please click Process again.`
        );
      }
      if (!segSource || segSource.size === 0) continue;

      if (segSource.size < chunkBytes) {
        const ab = await segSource.arrayBuffer();
        if (ab.byteLength === 0) {
          throw new Error('Could not read output chunk from browser storage.');
        }
        const bytes = new Uint8Array(ab);
        if (stagePos + bytes.byteLength > chunkBytes) {
          const flushed = flushStage();
          if (flushed) yield flushed;
        }
        if (bytes.byteLength >= chunkBytes) {
          yield bytes;
        } else {
          stage.set(bytes, stagePos);
          stagePos += bytes.byteLength;
        }
        await maybeYield();
      } else {
        const flushed = flushStage();
        if (flushed) yield flushed;

        for (let off = 0; off < segSource.size; off += chunkBytes) {
          const end = Math.min(segSource.size, off + chunkBytes);
          const ab = await segSource.slice(off, end).arrayBuffer();
          if (ab.byteLength === 0 && end > off) {
            throw new Error('Could not read output chunk from browser storage.');
          }
          if (ab.byteLength > 0) {
            yield new Uint8Array(ab);
          }
          await maybeYield();
        }
      }
    }

    const tail = flushStage();
    if (tail) yield tail;
    return;
  }

  const sourceBlob = await resolveReadableSourceBlob(rawBlob);
  const totalSize = sourceBlob.size;
  for (let off = 0; off < totalSize; off += chunkBytes) {
    const end = Math.min(totalSize, off + chunkBytes);
    const ab = await sourceBlob.slice(off, end).arrayBuffer();
    if (ab.byteLength === 0 && end > off) {
      throw new Error('Could not read output chunk from browser storage.');
    }
    if (ab.byteLength > 0) {
      yield new Uint8Array(ab);
    }
    await maybeYield();
  }
}

let verifiedSwController: ServiceWorker | null = null;

async function probeDownloadServiceWorker(): Promise<ServiceWorker | null> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !window.isSecureContext
  ) {
    return null;
  }

  // Fast path (<0.1 ms, preserves user activation gesture cleanly!)
  if (
    navigator.serviceWorker.controller &&
    verifiedSwController === navigator.serviceWorker.controller &&
    navigator.serviceWorker.controller.state === 'activated'
  ) {
    return navigator.serviceWorker.controller;
  }

  const verifyPing = async (): Promise<boolean> => {
    try {
      const resp = await fetch('/__sps_sw_ping__', { cache: 'no-store' });
      return resp.ok && resp.headers.get('X-SPS-SW') === '1';
    } catch {
      return false;
    }
  };

  if (navigator.serviceWorker.controller && (await verifyPing())) {
    verifiedSwController = navigator.serviceWorker.controller;
    return verifiedSwController;
  }

  // Register/activate once and wait briefly for clients.claim() -> controllerchange on first visit
  try {
    await Promise.race([
      navigator.serviceWorker.register('/download-sw.js', { scope: '/', updateViaCache: 'none' }),
      new Promise((r) => setTimeout(r, 1000)),
    ]);
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((r) => setTimeout(r, 800)),
    ]);
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          navigator.serviceWorker.removeEventListener('controllerchange', finish);
          resolve();
        };
        navigator.serviceWorker.addEventListener('controllerchange', finish);
        window.setTimeout(finish, 1200);
      });
    }
    if (navigator.serviceWorker.controller && (await verifyPing())) {
      verifiedSwController = navigator.serviceWorker.controller;
      return verifiedSwController;
    }
  } catch {
    // SW unavailable (e.g. strict private window)
  }
  return null;
}

function postMessageWithAck(
  sw: ServiceWorker,
  message: Record<string, unknown>,
  extraTransfers: Transferable[] = []
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const ackChannel = new MessageChannel();
    const timer = window.setTimeout(() => {
      try {
        ackChannel.port1.close();
      } catch {
        // ignore
      }
      resolve(false);
    }, 2500);

    ackChannel.port1.onmessage = (ev) => {
      window.clearTimeout(timer);
      try {
        ackChannel.port1.close();
      } catch {
        // ignore
      }
      resolve(Boolean(ev.data && ev.data.ok));
    };

    try {
      sw.postMessage(message, [...extraTransfers, ackChannel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve(false);
    }
  });
}

async function tryDownloadViaServiceWorker(
  rawBlob: Blob,
  safeName: string,
  onProgress?: (percent: number, writtenBytes: number, totalBytes: number) => void
): Promise<{
  started: boolean;
  saved: boolean;
  cancelled?: boolean;
  bytesWritten: number;
}> {
  const sw = await probeDownloadServiceWorker();
  if (!sw) {
    return { started: false, saved: false, bytesWritten: 0 };
  }

  const desc = getBlobStreamDescriptor(rawBlob);
  const totalSize = desc ? desc.totalSize : rawBlob.size;
  if (totalSize <= 0) {
    throw new Error('Generated output file is empty (0 bytes). Please click Process again.');
  }

  const isMobile = isMobileOrTabletUa();
  const streamChunkBytes = isMobile ? 2 * 1024 * 1024 : 4 * 1024 * 1024;
  const mimeType = inferDownloadMime(safeName, desc?.mimeType || rawBlob.type);
  const token = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const allOpfsSegments =
    Boolean(desc && desc.segments.length > 0 && desc.segments.every((s) => s.kind === 'opfs'));

  let dataPort: MessagePort | null = null;
  let statusPort: MessagePort | null = null;
  let iterator: AsyncGenerator<Uint8Array, void, void> | null = null;
  let registered = false;

  // Mode A: Direct OPFS streaming inside Service Worker (0 main-thread copies, pre-verified readable!)
  if (allOpfsSegments && desc) {
    const statusChannel = new MessageChannel();
    const segList = desc.segments.map((s) => ({
      fileName: s.kind === 'opfs' ? s.fileName : '',
      size: s.size,
    }));
    const acked = await postMessageWithAck(
      sw,
      {
        type: 'SPS_REGISTER_OPFS_DOWNLOAD',
        token,
        filename: safeName,
        mimeType,
        totalSize,
        chunkBytes: streamChunkBytes,
        dirName: desc.dirName || 'sps_stream_cache',
        segments: segList,
      },
      [statusChannel.port2]
    );
    if (acked) {
      statusPort = statusChannel.port1;
      registered = true;
    } else {
      try {
        statusChannel.port1.close();
      } catch {
        // ignore
      }
    }
  }

  // Mode B: Universal Pull-Driven MessageChannel Streaming (handles all non-OPFS, hybrid, or Safari/Firefox outputs)
  if (!registered) {
    const streamChannel = new MessageChannel();
    const statusChannel = new MessageChannel();
    dataPort = streamChannel.port1;
    iterator = streamBlobChunksLinear(rawBlob, streamChunkBytes);

    dataPort.onmessage = async (ev) => {
      const msg = ev.data;
      if (!msg || !dataPort || !iterator) return;
      if (msg.type === 'CANCEL') {
        try {
          await iterator.return();
        } catch {
          // ignore
        }
        return;
      }
      if (msg.type === 'PULL') {
        try {
          const next = await iterator.next();
          if (next.done || !next.value) {
            dataPort.postMessage({ type: 'END' });
          } else {
            const bytes = next.value;
            const buf =
              bytes.byteOffset === 0 &&
              bytes.byteLength === bytes.buffer.byteLength &&
              bytes.buffer instanceof ArrayBuffer
                ? bytes.buffer
                : bytes.slice().buffer;
            dataPort.postMessage({ type: 'CHUNK', buffer: buf }, [buf]);
          }
        } catch (err) {
          dataPort.postMessage({
            type: 'ERROR',
            error: err instanceof Error ? err.message : 'Failed reading output chunk.',
          });
        }
      }
    };
    dataPort.start?.();

    const acked = await postMessageWithAck(
      sw,
      {
        type: 'SPS_REGISTER_PORT_DOWNLOAD',
        token,
        filename: safeName,
        mimeType,
        totalSize,
      },
      [streamChannel.port2, statusChannel.port2]
    );
    if (!acked) {
      try {
        dataPort.close();
        statusChannel.port1.close();
      } catch {
        // ignore
      }
      verifiedSwController = null;
      return { started: false, saved: false, bytesWritten: 0 };
    }
    statusPort = statusChannel.port1;
    registered = true;
  }

  const downloadUrl = `/__sps_download__/${encodeURIComponent(token)}/${encodeURIComponent(safeName)}`;

  // Pre-verify via HEAD (does NOT consume token) that `/download-sw.js` actually intercepts this exact URL
  // rather than the origin server / SPA fallback returning `index.html`.
  let swInterceptVerified = false;
  try {
    const headResp = await fetch(downloadUrl, { method: 'HEAD', cache: 'no-store' });
    swInterceptVerified = headResp.ok && headResp.headers.get('X-SPS-SW') === '1';
  } catch {
    swInterceptVerified = false;
  }

  if (!swInterceptVerified) {
    verifiedSwController = null;
    try {
      sw.postMessage({ type: 'SPS_CANCEL_DOWNLOAD', token });
    } catch {
      // ignore
    }
    if (statusPort) {
      try { statusPort.close(); } catch { /* ignore */ }
    }
    if (dataPort) {
      try { dataPort.close(); } catch { /* ignore */ }
    }
    return { started: false, saved: false, bytesWritten: 0 };
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let started = false;
    let lastBytes = 0;
    let keepAliveTimer: number | null = null;
    let startGuardTimer: number | null = null;
    let hiddenFrame: HTMLIFrameElement | null = null;

    const cleanup = () => {
      if (keepAliveTimer !== null) {
        window.clearInterval(keepAliveTimer);
        keepAliveTimer = null;
      }
      if (startGuardTimer !== null) {
        window.clearTimeout(startGuardTimer);
        startGuardTimer = null;
      }
      if (hiddenFrame) {
        try {
          hiddenFrame.src = 'about:blank';
          if (hiddenFrame.parentNode) hiddenFrame.parentNode.removeChild(hiddenFrame);
        } catch {
          // ignore
        }
        hiddenFrame = null;
      }
      navigator.serviceWorker.removeEventListener('message', handleSwMsg);
      if (statusPort) {
        statusPort.onmessage = null;
        try {
          statusPort.close();
        } catch {
          // ignore
        }
        statusPort = null;
      }
      if (dataPort) {
        dataPort.onmessage = null;
        try {
          dataPort.close();
        } catch {
          // ignore
        }
        dataPort = null;
      }
    };

    const handleStatusPayload = (msg: Record<string, unknown> | null | undefined) => {
      if (!msg || msg.token !== token) return;

      if (msg.type === 'SPS_DOWNLOAD_STARTED') {
        started = true;
        if (startGuardTimer !== null) {
          window.clearTimeout(startGuardTimer);
          startGuardTimer = null;
        }
        onProgress?.(1, 0, totalSize);
        return;
      }

      if (msg.type === 'SPS_DOWNLOAD_PROGRESS') {
        started = true;
        if (startGuardTimer !== null) {
          window.clearTimeout(startGuardTimer);
          startGuardTimer = null;
        }
        lastBytes = Number(msg.writtenBytes) || lastBytes;
        const pct = Math.min(99, Math.max(1, Math.round((lastBytes / Math.max(1, totalSize)) * 100)));
        onProgress?.(pct, lastBytes, totalSize);
        return;
      }

      if (msg.type === 'SPS_DOWNLOAD_DONE') {
        if (settled) return;
        settled = true;
        const finalBytes = Number(msg.writtenBytes) || 0;
        cleanup();
        if (totalSize > 0 && finalBytes !== totalSize) {
          reject(
            new Error(
              `Incomplete download stream (${finalBytes} of ${totalSize} bytes). Please click Process again.`
            )
          );
          return;
        }
        onProgress?.(100, finalBytes || totalSize, totalSize);
        resolve({ started: true, saved: true, bytesWritten: finalBytes || totalSize });
        return;
      }

      if (msg.type === 'SPS_DOWNLOAD_CANCELLED') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ started: true, saved: false, cancelled: true, bytesWritten: lastBytes });
        return;
      }

      if (msg.type === 'SPS_DOWNLOAD_ERROR') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(String(msg.error || 'Browser storage download stream failed.')));
      }
    };

    const handleSwMsg = (ev: MessageEvent) => {
      handleStatusPayload(ev.data as Record<string, unknown> | null);
    };

    // Listen on BOTH direct dedicated statusPort (primary, 100% reliable) and navigator.serviceWorker (backup)
    if (statusPort) {
      statusPort.onmessage = (ev) => {
        handleStatusPayload(ev.data as Record<string, unknown> | null);
      };
      statusPort.start?.();
    }
    navigator.serviceWorker.addEventListener('message', handleSwMsg);

    // Keep Service Worker awake during long multi-GB (4–8 GB) downloads on Desktop, Tablet & Mobile Chrome
    keepAliveTimer = window.setInterval(() => {
      fetch('/__sps_sw_ping__', { cache: 'no-store' }).catch(() => {});
    }, 10_000);

    // If SW fetch does not start within 1.5 seconds (e.g. strict WebView), abort SW path & fall back cleanly
    // while the user-gesture activation token is still fresh!
    startGuardTimer = window.setTimeout(() => {
      if (!started && !settled) {
        settled = true;
        verifiedSwController = null;
        try {
          sw.postMessage({ type: 'SPS_CANCEL_DOWNLOAD', token });
        } catch {
          // ignore
        }
        cleanup();
        resolve({ started: false, saved: false, bytesWritten: 0 });
      }
    }, 1500);

    // Use a hidden <iframe> on Desktop/Android so SPA fallbacks can never save index.html,
    // and on iOS Safari (where hidden-iframe downloads can be ignored by WebKit) trigger an
    // anchor click ONLY because HEAD pre-verification above already proved X-SPS-SW === '1'.
    const envFlags = detectMultiGbDownloadEnvironment();
    if (envFlags.isIosSafari) {
      triggerAnchorDownload(downloadUrl, safeName, 0);
    } else {
      hiddenFrame = document.createElement('iframe');
      hiddenFrame.style.display = 'none';
      hiddenFrame.setAttribute('aria-hidden', 'true');
      hiddenFrame.src = downloadUrl;
      document.body.appendChild(hiddenFrame);
    }
  });
}

export function detectMultiGbDownloadEnvironment(): {
  isEmbeddedIframe: boolean;
  isIosSafari: boolean;
  supportsDirectSavePicker: boolean;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isEmbeddedIframe: false, isIosSafari: false, supportsDirectSavePicker: false };
  }
  const isEmbeddedIframe = !isTopLevelBrowserWindow();
  const ua = navigator.userAgent || '';
  const isIosSafari =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const supportsDirectSavePicker =
    !isEmbeddedIframe &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
  return { isEmbeddedIframe, isIosSafari, supportsDirectSavePicker };
}

/**
 * Unified Bulletproof Multi-Tier File Downloader for Desktop, Mobile, Safari, Firefox, iFrames
 * & ALL File Sizes (10 KB to 10 GB+):
 *  1. Direct Zero-Proxy `blob:` URL (PRIMARY for non-OPFS outputs <= 1.5 GB Desktop / <= 380 MB Mobile):
 *     64-byte readability probe + instant `<a href="blob:..." download>` — 100% immune to SW eviction,
 *     extension/download-manager re-fetch, and SPA `_redirects` HTML fallback.
 *  2. Native Browser Download Manager HTTP Streaming via `/download-sw.js` (PRIMARY for > 1.5 GB Desktop
 *     / > 380 MB Mobile): streams 2–4 MB chunks directly from Browser OPFS or pull-driven MessageChannel.
 *  3. Desktop >= 1.5 GB automatic rescue or explicit request: Direct-to-disk 4 MB stream via `showSaveFilePicker`.
 *  4. Universal fallback: 64-byte readability probe + live `blob:` URL (10-minute TTL).
 */
export async function saveBlobReliably(
  getBlob: () => Promise<Blob>,
  filename: string,
  options?: {
    existingBlobUrl?: string;
    onProgress?: (percent: number, writtenBytes?: number, totalBytes?: number) => void;
    preferDirectPicker?: boolean;
  }
): Promise<{
  saved: boolean;
  cancelled?: boolean;
  bytesWritten: number;
  method: 'sw-stream' | 'picker' | 'blob-url';
}> {
  const safeName =
    filename
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim() || 'document.pdf';

  const isMobile = isMobileOrTabletUa();
  const isTopLevel = isTopLevelBrowserWindow();
  // Mobile browsers struggle when a single `blob:` download exceeds ~380 MB; route larger mobile
  // files through the streaming Service Worker while Desktop/Laptop handles up to 1.5 GB directly.
  const directBlobMaxBytes = (isMobile ? 380 : 1536) * 1024 * 1024;

  // SYNCHRONOUS USER-GESTURE FAST PATH (0 awaits before `<a download>.click()`!):
  // Preserves transient user-gesture activation on Safari, Firefox, Mobile Chrome, iFrames & strict Desktop Chrome
  // for ANY verified live `blob:` URL (including OPFS-backed Files already verified on finish()!) within safe ceiling.
  if (
    options?.existingBlobUrl &&
    options.existingBlobUrl.startsWith('blob:') &&
    options?.preferDirectPicker !== true
  ) {
    const trackedSync = getTrackedBlobByUrl(options.existingBlobUrl);
    if (trackedSync && trackedSync.size > 0 && trackedSync.size <= directBlobMaxBytes) {
      const trackedDesc = getBlobStreamDescriptor(trackedSync);
      const syncExpectedMime = inferDownloadMime(safeName, trackedDesc?.mimeType || trackedSync.type);
      const mimeCompatible =
        !syncExpectedMime ||
        !trackedSync.type ||
        trackedSync.type.toLowerCase() === syncExpectedMime.toLowerCase();
      if (mimeCompatible) {
        triggerAnchorDownload(options.existingBlobUrl, safeName, 0);
        options?.onProgress?.(100, trackedSync.size, trackedSync.size);
        return { saved: true, bytesWritten: trackedSync.size, method: 'blob-url' };
      }
    }
  }

  const rawBlob = await getBlob();
  if (!rawBlob || rawBlob.size === 0) {
    throw new Error('Generated output file is empty (0 bytes). Please click Process again.');
  }

  const desc = getBlobStreamDescriptor(rawBlob);
  const totalSize = desc ? desc.totalSize : rawBlob.size;
  const allOpfsSegments = Boolean(
    desc && desc.segments.length > 0 && desc.segments.every((s) => s.kind === 'opfs')
  );

  // Direct zero-copy `blob:` URL is PRIMARY for ALL files up to 1.5 GB (Desktop/Laptop) and 380 MB (Mobile/Tablet),
  // including disk-backed OPFS Files (which stream straight from disk with 0 JS heap copy!).
  // Because `blob:` URLs never hit HTTP or a Service Worker, they guarantee ONE instant download and are
  // 100% immune to iframe SW bypass, browser extensions, and SPA `_redirects` 1-2 KB HTML fallback files.
  // Service Worker HTTP streaming is attempted for ultra-giant >1.5 GB Desktop / >380 MB Mobile files
  // in BOTH top-level tabs and preview iframes (pre-verified via HEAD + 1.5s startGuardTimer fallback).
  const shouldUseSwStreaming =
    options?.preferDirectPicker !== true &&
    totalSize > directBlobMaxBytes;

  // Tier 1 (Ultra-giant > 1.5 GB Desktop / > 380 MB Mobile):
  // Native Browser Download Manager HTTP stream via `/download-sw.js` (HEAD-verified)
  if (shouldUseSwStreaming) {
    try {
      const swOutcome = await tryDownloadViaServiceWorker(rawBlob, safeName, (pct, written, total) => {
        options?.onProgress?.(pct, written, total);
      });
      if (swOutcome.started) {
        return {
          saved: swOutcome.saved,
          cancelled: swOutcome.cancelled,
          bytesWritten: swOutcome.bytesWritten,
          method: 'sw-stream',
        };
      }
    } catch (swErr) {
      const msg = swErr instanceof Error ? swErr.message : '';
      const isHardSourceCorruption =
        /empty \(0 bytes\)|segment was cleared|segment size mismatch/i.test(msg);
      if (isHardSourceCorruption) {
        throw swErr;
      }
      // Otherwise fall through cleanly to Tier 3 (direct verified blob: URL)
    }
  }

  // Tier 2 (Only if an explicit picker was requested — never auto-popup OS Save Picker!)
  const winAny = window as unknown as {
    showSaveFilePicker?: (opts?: {
      suggestedName?: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      createWritable: () => Promise<{
        write: (data: BufferSource | Blob | string) => Promise<void>;
        close: () => Promise<void>;
        abort: () => Promise<void>;
      }>;
    }>;
  };
  const shouldFallbackToPicker =
    isTopLevel &&
    typeof winAny.showSaveFilePicker === 'function' &&
    options?.preferDirectPicker === true;

  if (shouldFallbackToPicker && typeof winAny.showSaveFilePicker === 'function') {
    try {
      const extMatch = /\.([a-z0-9]{1,8})$/i.exec(safeName);
      const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
      const mappedMime = ext ? DOWNLOAD_MIME_BY_EXT[ext] : undefined;
      const pickerOpts: {
        suggestedName: string;
        types?: Array<{ description: string; accept: Record<string, string[]> }>;
      } = { suggestedName: safeName };
      if (mappedMime && ext) {
        pickerOpts.types = [{ description: 'Output File', accept: { [mappedMime]: [ext] } }];
      }

      const handle = await winAny.showSaveFilePicker(pickerOpts);
      const writable = await handle.createWritable();
      let writtenBytes = 0;
      let lastReportAt = 0;
      try {
        for await (const chunk of streamBlobChunksLinear(rawBlob, 4 * 1024 * 1024)) {
          if (chunk.byteLength > 0) {
            await writable.write(chunk as unknown as BufferSource);
            writtenBytes += chunk.byteLength;
            const now = Date.now();
            if (now - lastReportAt >= 180 || writtenBytes >= totalSize) {
              lastReportAt = now;
              options?.onProgress?.(
                Math.min(99, Math.max(1, Math.round((writtenBytes / totalSize) * 100))),
                writtenBytes,
                totalSize
              );
            }
          }
        }
        if (writtenBytes !== totalSize) {
          throw new Error(
            `Incomplete file write (${writtenBytes} of ${totalSize} bytes written). Please check free disk space and try again.`
          );
        }
        await writable.close();
        options?.onProgress?.(100, writtenBytes, totalSize);
        return { saved: true, bytesWritten: writtenBytes, method: 'picker' };
      } catch (writeErr) {
        try {
          await writable.abort();
        } catch {
          // ignore
        }
        throw writeErr;
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false, cancelled: true, bytesWritten: 0, method: 'picker' };
      }
      if (
        err instanceof Error &&
        /empty \(0 bytes\)|Incomplete file write|Could not read output chunk|segment size mismatch/i.test(
          err.message
        )
      ) {
        throw err;
      }
    }
  }

  // Tier 3 (Primary for <= 1.5 GB Desktop / <= 1 GB Mobile & Tablet & universal fallback):
  // 64-byte readability probe + direct zero-copy typed `blob:` URL download
  const expectedMime = inferDownloadMime(safeName, desc?.mimeType || rawBlob.type);
  const sourceBlob = await resolveReadableSourceBlob(rawBlob, expectedMime);
  if (sourceBlob.size === 0) {
    throw new Error('Generated output file is empty (0 bytes). Please click Process again.');
  }

  try {
    const headProbe = await withDownloadTimeout(
      sourceBlob.slice(0, Math.min(64, sourceBlob.size)).arrayBuffer(),
      6_000,
      'Output readability probe'
    );
    if (headProbe.byteLength === 0) {
      throw new Error('Output file is no longer readable from browser storage. Please click Process again.');
    }
  } catch (probeErr) {
    if (totalSize > directBlobMaxBytes) {
      const env = detectMultiGbDownloadEnvironment();
      if (env.isEmbeddedIframe) {
        throw new Error(
          'Multi-GB downloads are blocked inside an embedded preview frame. Please open Smart PDF Studio in a full Chrome/Edge browser tab to stream-download files up to 10 GB.'
        );
      }
      if (env.isIosSafari) {
        throw new Error(
          'iOS Safari limits single browser downloads above ~380 MB. Please split the PDF into smaller parts or use Desktop/Android Chrome for multi-GB downloads.'
        );
      }
    }
    throw probeErr instanceof Error
      ? probeErr
      : new Error('Output file is no longer readable from browser storage. Please click Process again.');
  }

  if (
    options?.existingBlobUrl &&
    options.existingBlobUrl.startsWith('blob:') &&
    sourceBlob === rawBlob &&
    (!expectedMime || sourceBlob.type.toLowerCase() === expectedMime.toLowerCase())
  ) {
    triggerAnchorDownload(options.existingBlobUrl, safeName, 0);
    options?.onProgress?.(100, sourceBlob.size, sourceBlob.size);
    return { saved: true, bytesWritten: sourceBlob.size, method: 'blob-url' };
  }

  const freshUrl = URL.createObjectURL(sourceBlob);
  triggerAnchorDownload(freshUrl, safeName, 600_000);
  options?.onProgress?.(100, sourceBlob.size, sourceBlob.size);
  return { saved: true, bytesWritten: sourceBlob.size, method: 'blob-url' };
}

// Helper: Download a Blob with filename (reliable synchronous gesture-safe browser download across Mobile, Tablet, Laptop & Desktop)
export function downloadBlob(blob: Blob, filename: string) {
  if (!blob || blob.size === 0) return;
  const safeName =
    filename
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim() || 'document.pdf';

  const isMobile = isMobileOrTabletUa();
  const directBlobMaxBytes = (isMobile ? 380 : 1536) * 1024 * 1024;
  const desc = getBlobStreamDescriptor(blob);

  // Synchronous user-gesture fast path (0 awaits before <a download>.click()):
  // Prevents iOS Safari, iPadOS Safari & Mobile Firefox from dropping the tap gesture on Smart Tools & secondary downloads.
  if (!desc && blob.size <= directBlobMaxBytes) {
    const expectedMime = inferDownloadMime(safeName, blob.type);
    const typedBlob = ensureTypedZeroCopyBlob(blob, expectedMime);
    const url = URL.createObjectURL(typedBlob);
    triggerAnchorDownload(url, safeName, 600_000);
    return;
  }

  void saveBlobReliably(async () => blob, safeName).catch(() => {
    const url = URL.createObjectURL(blob);
    triggerAnchorDownload(url, safeName, 600_000);
  });
}

export function uint8ArrayToBlob(bytes: Uint8Array, type = 'application/pdf'): Blob {
  return new Blob([bytes as unknown as BlobPart], { type });
}

// Yield cleanly to browser event loop so tablet/mobile UI never freezes and GC can reclaim memory
export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// Promptly zero canvas backing store so GPU/RAM bitmap buffers are freed immediately
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

export function cleanupPdfJsPage(page: { cleanup?: () => void } | null | undefined): void {
  if (!page) return;
  try {
    page.cleanup?.();
  } catch {
    // ignore
  }
}

export async function destroyPdfJsDoc(
  doc: { cleanup?: () => void; destroy?: () => Promise<void> | void } | null | undefined
): Promise<void> {
  if (!doc) return;
  try {
    doc.cleanup?.();
  } catch {
    // ignore
  }
  try {
    await doc.destroy?.();
  } catch {
    // ignore
  }
}

// Clamp huge poster/architectural PDF pages inside safe tablet Canvas bounds (~14 MP / 4096px side)
export function clampCanvasScale(
  widthPt: number,
  heightPt: number,
  desiredScale: number,
  maxSide = 4096,
  maxPixels = 14_000_000
): number {
  const safeW = Math.max(1, widthPt);
  const safeH = Math.max(1, heightPt);
  let safeScale = desiredScale;
  if (Math.max(safeW, safeH) * safeScale > maxSide) {
    safeScale = maxSide / Math.max(safeW, safeH);
  }
  if (safeW * safeH * safeScale * safeScale > maxPixels) {
    safeScale = Math.sqrt(maxPixels / (safeW * safeH));
  }
  return Math.max(0.25, safeScale);
}

export function clampCanvasDimensions(
  width: number,
  height: number,
  options?: { maxSide?: number; maxPixels?: number }
): { width: number; height: number; scale: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const isMobileOrTablet =
    typeof navigator !== 'undefined' &&
    (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
      (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1));
  const maxSide = options?.maxSide ?? (isMobileOrTablet ? 4096 : 8192);
  const maxPixels = options?.maxPixels ?? (isMobileOrTablet ? 14_000_000 : 36_000_000);
  let scale = 1;
  if (Math.max(safeW, safeH) > maxSide) {
    scale = Math.min(scale, maxSide / Math.max(safeW, safeH));
  }
  if (safeW * safeH * scale * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (safeW * safeH)));
  }
  if (scale >= 0.9999) {
    return { width: safeW, height: safeH, scale: 1 };
  }
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  if (/;base64/i.test(header)) {
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

export function getPdfJsFontOptions(): {
  cMapUrl?: string;
  cMapPacked?: boolean;
  standardFontDataUrl?: string;
} {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return {
      cMapUrl: `${window.location.origin}/pdfjs/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${window.location.origin}/pdfjs/standard_fonts/`,
    };
  }
  return {};
}

// Stream heavy PDFs (>8 MB) via true 64 KB on-demand file.slice() PDFDataRangeTransport
// instead of fetching a 100-500 MB blob: URL into main-thread RAM (which stalls Chrome's UI/GPU).
export async function openPdfJsDocumentFromFile(
  pdfjsLib: typeof import('pdfjs-dist'),
  file: File,
  password?: string
): Promise<{
  pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;
  cleanup: () => Promise<void>;
}> {
  const pdfJsFontConfig = getPdfJsFontOptions();

  const canUseRangeTransport =
    file.size > 8 * 1024 * 1024 &&
    typeof file.slice === 'function' &&
    typeof pdfjsLib.PDFDataRangeTransport === 'function';

  if (canUseRangeTransport) {
    let aborted = false;
    const initialChunkSize = Math.min(file.size, 65536);
    const initialBytes = new Uint8Array(await file.slice(0, initialChunkSize).arrayBuffer());

    class FileSliceRangeTransport extends pdfjsLib.PDFDataRangeTransport {
      constructor(length: number, initialData: Uint8Array) {
        super(length, initialData);
      }

      override requestDataRange(begin: number, end: number): void {
        if (aborted) return;
        const safeBegin = Math.max(0, Math.min(file.size, begin));
        const safeEnd = Math.max(safeBegin, Math.min(file.size, end));
        file
          .slice(safeBegin, safeEnd)
          .arrayBuffer()
          .then((buf) => {
            if (aborted) return;
            this.onDataRange(safeBegin, new Uint8Array(buf));
          })
          .catch(() => {
            if (!aborted) {
              this.onDataRange(safeBegin, new Uint8Array(0));
            }
          });
      }

      override abort(): void {
        aborted = true;
      }
    }

    const transport = new FileSliceRangeTransport(file.size, initialBytes);
    try {
      const loadingTask = pdfjsLib.getDocument({
        range: transport,
        length: file.size,
        password: password || undefined,
        useWorkerFetch: false,
        isEvalSupported: false,
        useSystemFonts: true,
        disableAutoFetch: true,
        disableStream: true,
        rangeChunkSize: 65536,
        ...pdfJsFontConfig,
      });
      const pdf = await loadingTask.promise;
      return {
        pdf,
        cleanup: async () => {
          aborted = true;
          try {
            transport.abort();
          } catch {
            // ignore
          }
          await destroyPdfJsDoc(pdf);
        },
      };
    } catch (err: unknown) {
      aborted = true;
      try {
        transport.abort();
      } catch {
        // ignore
      }
      const errObj = err as { name?: string; code?: number };
      if (errObj?.name === 'PasswordException' || errObj?.code === 1 || errObj?.code === 2) {
        throw err;
      }
      // Never blindly pull a >100 MB PDF into main-thread ArrayBuffer RAM if range parsing failed
      if (file.size > 100 * 1024 * 1024) {
        throw err;
      }
    }
  }

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    password: password || undefined,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
    ...pdfJsFontConfig,
  });
  const pdf = await loadingTask.promise;
  return {
    pdf,
    cleanup: async () => {
      await destroyPdfJsDoc(pdf);
    },
  };
}

// Format bytes into readable format
export function formatBytes(bytes: number, decimals = 2): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// Helper: Fast edge-preserving coring unsharp mask so resized/compressed text, faces & edges stay sharp without noise bloat
export function applyCoringSharpen(canvas: HTMLCanvasElement, strength = 0.25): void {
  if (strength <= 0.01) return;
  const w = canvas.width;
  const h = canvas.height;
  if (w < 8 || h < 8) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = imgData.data;
  const out = new Uint8ClampedArray(src);
  const k = Math.min(0.65, Math.max(0.05, strength));
  const coringThreshold = 5; // Suppresses flat-area sensor noise (saves KB while keeping edges razor sharp)

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = (row + x) * 4;
      const up = ((y - 1) * w + x) * 4;
      const dn = ((y + 1) * w + x) * 4;
      const lf = (row + x - 1) * 4;
      const rt = (row + x + 1) * 4;

      for (let c = 0; c < 3; c++) {
        const center = src[i + c];
        const avgNeighbors = (src[up + c] + src[dn + c] + src[lf + c] + src[rt + c]) * 0.25;
        const detail = center - avgNeighbors;
        if (Math.abs(detail) > coringThreshold) {
          const boost = detail * k * 2.2;
          const v = center + boost;
          out[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
}

// Helper: Perceptual edge-preserving clarity + micro-noise suppression to save 15-35% KB while keeping faces & text sharp
export function applySmartPhotoClarity(
  canvas: HTMLCanvasElement,
  profile: 'auto' | 'photo' | 'document' = 'auto',
  sharpenStrength = 0.24
): void {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 12 || h < 12) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = imgData.data;
  const out = new Uint8ClampedArray(src);

  const k = Math.min(0.65, Math.max(0, sharpenStrength));
  const flatThreshold = profile === 'photo' ? 8 : profile === 'document' ? 6 : 5;
  const denoiseWeight = profile === 'photo' ? 0.34 : profile === 'document' ? 0.22 : 0.18;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = (row + x) * 4;
      const up = ((y - 1) * w + x) * 4;
      const dn = ((y + 1) * w + x) * 4;
      const lf = (row + x - 1) * 4;
      const rt = (row + x + 1) * 4;

      if (profile === 'document') {
        const lum = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
        if (lum > 226) {
          // Clean scanner paper haze to pure white (cuts JPEG size dramatically!)
          out[i] = 255;
          out[i + 1] = 255;
          out[i + 2] = 255;
          continue;
        }
      }

      for (let c = 0; c < 3; c++) {
        const center = src[i + c];
        const avgNeighbors = (src[up + c] + src[dn + c] + src[lf + c] + src[rt + c]) * 0.25;
        const detail = center - avgNeighbors;
        let v = center;

        if (Math.abs(detail) <= flatThreshold) {
          // Gently smooth invisible flat-area grain so JPEG allocates bits to real edges & faces
          v = center - detail * denoiseWeight;
        } else if (k > 0.01) {
          // Sharpen true edges (eyes, hair, text strokes) with mild halo clamp
          const boost = Math.max(-36, Math.min(36, detail * k * 2.15));
          v = center + boost;
        }

        if (profile === 'document') {
          v = (v - 128) * 1.15 + 128;
        }

        out[i + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      }
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
}

// Helper: Multi-step progressive 50% mipmap downscaling + optional matte background + crisp edge preservation
export function drawImageProgressiveCrisp(
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
  bgColor: string,
  format: 'image/jpeg' | 'image/png' | 'image/webp',
  sharpenStrength: number
): HTMLCanvasElement {
  const safeW = Math.max(16, Math.round(targetW));
  const safeH = Math.max(16, Math.round(targetH));

  let currentCanvas: HTMLCanvasElement | HTMLImageElement = img;
  let curW = img.width;
  let curH = img.height;

  // Step down by at most ~50% per pass whenever downsizing steeply (>1.85x) to prevent canvas bilinear blur
  while (curW * 0.52 > safeW || curH * 0.52 > safeH) {
    const nextW = Math.max(safeW, Math.round(curW * 0.5));
    const nextH = Math.max(safeH, Math.round(curH * 0.5));
    if (nextW === curW && nextH === curH) break;

    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const sCtx = stepCanvas.getContext('2d');
    if (!sCtx) break;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    sCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);

    if (currentCanvas !== img && currentCanvas instanceof HTMLCanvasElement) {
      releaseCanvas(currentCanvas);
    }
    currentCanvas = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = safeW;
  finalCanvas.height = safeH;
  const ctx = finalCanvas.getContext('2d');
  if (!ctx) {
    if (currentCanvas !== img && currentCanvas instanceof HTMLCanvasElement) {
      releaseCanvas(currentCanvas);
    }
    throw new Error('Canvas context not available.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (format === 'image/jpeg') {
    ctx.fillStyle = bgColor === 'transparent' ? '#ffffff' : bgColor;
    ctx.fillRect(0, 0, safeW, safeH);
  } else if (bgColor && bgColor !== 'transparent' && bgColor !== 'preserve' && bgColor !== '#ffffff') {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, safeW, safeH);
  }

  ctx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, safeW, safeH);

  if (currentCanvas !== img && currentCanvas instanceof HTMLCanvasElement) {
    releaseCanvas(currentCanvas);
  }

  if (sharpenStrength > 0.01) {
    applyCoringSharpen(finalCanvas, sharpenStrength);
  }

  return finalCanvas;
}

export function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  format: 'image/jpeg' | 'image/png' | 'image/webp',
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode image.'));
      },
      format,
      Math.max(0.05, Math.min(1, quality))
    );
  });
}

export type OcrLanguageCode =
  | 'eng'
  | 'hin'
  | 'eng+hin'
  | 'spa'
  | 'fra'
  | 'deu'
  | 'por'
  | 'rus'
  | 'ara'
  | 'chi_sim'
  | 'jpn';

export type OcrPreprocessMode = 'auto' | 'high-contrast' | 'grayscale' | 'none';
export type OcrLayoutMode = 'auto' | 'single-block' | 'sparse' | 'auto-rotate';

export function mergeLinesIntoParagraphs(text: string): string {
  const rawLines = text.split(/\r?\n/);
  const out: string[] = [];
  let buf = '';

  const isStructuredLine = (line: string) =>
    /^([•●▪◦\-*]|\d+[.)]|#{1,6}\s|---\s*Page)/i.test(line) ||
    /^[A-Za-z0-9\u0900-\u097F][^:\n]{1,36}:\s+\S/.test(line);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (buf) {
        out.push(buf);
        buf = '';
      }
      continue;
    }
    if (isStructuredLine(trimmed)) {
      if (buf) out.push(buf);
      buf = trimmed;
      continue;
    }
    if (!buf) {
      buf = trimmed;
    } else if (
      isStructuredLine(buf) ||
      (/[.:;!?।]$/.test(buf) && trimmed.length < 75 && /^[\p{L}\p{N}]/u.test(trimmed)) ||
      (buf.length < 44 && !/[,;]$/.test(buf) && /^[A-Z\u0900-\u097F]/.test(trimmed) && trimmed.length < 44)
    ) {
      out.push(buf);
      buf = trimmed;
    } else {
      buf = buf.endsWith('-') ? `${buf.slice(0, -1)}${trimmed}` : `${buf} ${trimmed}`;
    }
  }
  if (buf) out.push(buf);
  return out.join('\n\n');
}

export function cleanRecognizedOcrText(rawText: string): string {
  const normalized = (rawText || '')
    .normalize('NFC')
    .replace(/\f/g, '\n')
    .replace(/\r\n?/g, '\n');

  const lines = normalized.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  const cleanedLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      cleanedLines.push('');
      continue;
    }
    // Drop isolated scan-dust / border artifact lines of 1-3 non-alphanumeric symbols
    if (/^[\s|~`^°•·.,:;!?\-_=+*\\/()\[\]{}<>'"]{1,3}$/.test(trimmed)) {
      continue;
    }
    cleanedLines.push(trimmed.replace(/[ \t]{2,}/g, (spaces) => (spaces.length >= 4 ? '  ' : ' ')));
  }

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Safari/WebKit-safe pixel-level OCR preprocessing + quiet-zone padding.
 * Handles transparent PNGs, dark-mode screenshots (auto-inversion), uneven paper shadows
 * (Bradley-Roth integral-image local adaptive thresholding), and dynamic percentile contrast stretch.
 */
export function prepareOcrCanvasFromSource(
  sourceCanvas: HTMLCanvasElement,
  preprocess: OcrPreprocessMode = 'auto',
  padPx = 28
): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const srcCtx = sourceCanvas.getContext('2d');

  if (srcCtx && w > 0 && h > 0 && preprocess !== 'none') {
    const imgData = srcCtx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const totalPixels = w * h;
    const lum = new Uint8Array(totalPixels);
    const hist = new Uint32Array(256);
    let darkCount = 0;
    let lumSum = 0;

    for (let i = 0, p = 0; p < totalPixels; p++, i += 4) {
      const a = d[i + 3] / 255;
      const r = a < 1 ? Math.round(d[i] * a + 255 * (1 - a)) : d[i];
      const g = a < 1 ? Math.round(d[i + 1] * a + 255 * (1 - a)) : d[i + 1];
      const b = a < 1 ? Math.round(d[i + 2] * a + 255 * (1 - a)) : d[i + 2];
      const l = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
      lum[p] = l;
      hist[l]++;
      lumSum += l;
      if (l < 110) darkCount++;
    }

    // Auto-detect dark background / white text screenshots and invert cleanly
    const meanLum = lumSum / Math.max(1, totalPixels);
    const shouldInvert = (preprocess === 'auto' || preprocess === 'high-contrast') && darkCount / Math.max(1, totalPixels) > 0.62 && meanLum < 115;

    if (shouldInvert) {
      hist.fill(0);
      for (let p = 0; p < totalPixels; p++) {
        const inv = 255 - lum[p];
        lum[p] = inv;
        hist[inv]++;
      }
    }

    // Percentile bounds (2nd & 98th) for clean dynamic contrast normalization
    const lowTarget = Math.floor(totalPixels * 0.02);
    const highTarget = Math.floor(totalPixels * 0.98);
    let acc = 0;
    let pLow = 0;
    let pHigh = 255;
    let foundLow = false;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (!foundLow && acc >= lowTarget) {
        pLow = v;
        foundLow = true;
      }
      if (acc >= highTarget) {
        pHigh = v;
        break;
      }
    }

    const span = Math.max(24, pHigh - pLow);

    if (preprocess === 'grayscale') {
      for (let p = 0, i = 0; p < totalPixels; p++, i += 4) {
        const norm = Math.min(255, Math.max(0, Math.round(((lum[p] - pLow) * 255) / span)));
        d[i] = norm;
        d[i + 1] = norm;
        d[i + 2] = norm;
        d[i + 3] = 255;
      }
    } else if (preprocess === 'high-contrast') {
      // Normalize first, then apply Bradley-Roth local adaptive thresholding (handles shadows/folds)
      const normBuf = new Uint8Array(totalPixels);
      for (let p = 0; p < totalPixels; p++) {
        normBuf[p] = Math.min(255, Math.max(0, Math.round(((lum[p] - pLow) * 255) / span)));
      }

      const integral = new Float64Array((w + 1) * (h + 1));
      const stride = w + 1;
      for (let y = 1; y <= h; y++) {
        let rowSum = 0;
        const rowOff = (y - 1) * w;
        const intRow = y * stride;
        const prevRow = (y - 1) * stride;
        for (let x = 1; x <= w; x++) {
          rowSum += normBuf[rowOff + x - 1];
          integral[intRow + x] = integral[prevRow + x] + rowSum;
        }
      }

      const radius = Math.max(10, Math.min(32, Math.round(Math.min(w, h) / 36)));
      const tFactor = 0.87;
      for (let y = 0; y < h; y++) {
        const y1 = Math.max(0, y - radius);
        const y2 = Math.min(h - 1, y + radius);
        for (let x = 0; x < w; x++) {
          const x1 = Math.max(0, x - radius);
          const x2 = Math.min(w - 1, x + radius);
          const count = (x2 - x1 + 1) * (y2 - y1 + 1);
          const sum =
            integral[(y2 + 1) * stride + (x2 + 1)] -
            integral[y1 * stride + (x2 + 1)] -
            integral[(y2 + 1) * stride + x1] +
            integral[y1 * stride + x1];
          const idx = y * w + x;
          const outVal = normBuf[idx] * count < sum * tFactor ? 0 : 255;
          const di = idx * 4;
          d[di] = outVal;
          d[di + 1] = outVal;
          d[di + 2] = outVal;
          d[di + 3] = 255;
        }
      }
    } else {
      // 'auto': Contrast stretch + subtle edge sharpening to keep font loops & Devanagari matras crisp
      const stretched = new Uint8Array(totalPixels);
      for (let p = 0; p < totalPixels; p++) {
        const linear = Math.min(1, Math.max(0, (lum[p] - pLow) / span));
        // Mild S-curve without clipping thin strokes
        const curved = linear < 0.5 ? 2 * linear * linear * 0.25 + linear * 0.75 : (1 - 2 * (1 - linear) * (1 - linear)) * 0.25 + linear * 0.75;
        stretched[p] = Math.min(255, Math.max(0, Math.round(curved * 255)));
      }

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          let val = stretched[p];
          if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
            const blur4 =
              (stretched[p - 1] + stretched[p + 1] + stretched[p - w] + stretched[p + w]) * 0.25;
            val = Math.min(255, Math.max(0, Math.round(val + (val - blur4) * 0.28)));
          }
          const di = p * 4;
          d[di] = val;
          d[di + 1] = val;
          d[di + 2] = val;
          d[di + 3] = 255;
        }
      }
    }

    srcCtx.putImageData(imgData, 0, 0);
  }

  // Always surround canvas with a clean white quiet-zone border so edge glyphs aren't clipped
  const padded = document.createElement('canvas');
  padded.width = w + padPx * 2;
  padded.height = h + padPx * 2;
  const pCtx = padded.getContext('2d');
  if (!pCtx) return sourceCanvas;
  pCtx.fillStyle = '#ffffff';
  pCtx.fillRect(0, 0, padded.width, padded.height);
  pCtx.drawImage(sourceCanvas, padPx, padPx);
  return padded;
}

export function resolveTesseractPsm(layoutMode: OcrLayoutMode | undefined, PSM: Record<string, string>) {
  if (layoutMode === 'single-block') return PSM.SINGLE_BLOCK;
  if (layoutMode === 'sparse') return PSM.SPARSE_TEXT;
  if (layoutMode === 'auto-rotate') return PSM.AUTO_OSD;
  return PSM.AUTO;
}

export function rgbTupleToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

// ───────────────────────────────────────────────────────────────────────────
// Shared Rich Document & Unicode-Safe PDF Rendering Engine
// ───────────────────────────────────────────────────────────────────────────

export type RichDocBlock =
  | { type: 'h1' | 'h2' | 'h3'; text: string }
  | { type: 'p'; text: string; bold?: boolean; italic?: boolean; align?: 'left' | 'center' | 'right' }
  | { type: 'list'; text: string; bullet?: string }
  | { type: 'quote'; text: string }
  | { type: 'code'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'image'; dataUrl: string; caption?: string }
  | { type: 'hr' }
  | { type: 'pagebreak' };

export function hasNonWinAnsiUnicode(str: string): boolean {
  // Detects Devanagari, Hangul, CJK, Arabic, Cyrillic, Emoji, Rupee, etc. that Helvetica WinAnsi drops
  return /[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/.test(str);
}

export function blocksContainUnicode(blocks: RichDocBlock[], extra = ''): boolean {
  if (extra && hasNonWinAnsiUnicode(extra)) return true;
  for (const b of blocks) {
    if (b.type === 'table') {
      if (b.headers.some(hasNonWinAnsiUnicode)) return true;
      if (b.rows.some((r) => r.some(hasNonWinAnsiUnicode))) return true;
    } else if ('text' in b && b.text && hasNonWinAnsiUnicode(b.text)) {
      return true;
    }
  }
  return false;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export function wrapCanvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidthPx: number): string[] {
  const paragraphs = text.split(/\r?\n/);
  const result: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      result.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';
    for (const token of words) {
      const candidate = current + token;
      if (ctx.measureText(candidate).width <= maxWidthPx || !current) {
        current = candidate;
      } else {
        result.push(current.trimEnd());
        current = token.trimStart();
      }
      // Handle ultra-long unbroken strings (URLs, CJK, code)
      while (ctx.measureText(current).width > maxWidthPx && current.length > 1) {
        let cut = current.length - 1;
        while (cut > 1 && ctx.measureText(current.slice(0, cut)).width > maxWidthPx) {
          cut--;
        }
        result.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }
    if (current.trim().length > 0) result.push(current.trimEnd());
  }
  return result.length > 0 ? result : [''];
}

export function parseHexRgbTuple(hex?: string, fallback: [number, number, number] = [30, 41, 59]): [number, number, number] {
  if (!hex) return fallback;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return fallback;
}

// Smart Plain-Text Analyzer: automatically detects main headlines, subheadings, lists & dividers
export function analyzeTextToRichBlocks(rawText: string, autoDetectHeadings = true): RichDocBlock[] {
  const raw = (rawText || '').replace(/\r\n/g, '\n');
  if (!raw.trim()) {
    return [{ type: 'p', text: 'No content provided.' }];
  }

  if (!autoDetectHeadings) {
    return raw.split(/\n\s*\n/).map((p) => ({ type: 'p', text: p.trimEnd() }));
  }

  const lines = raw.split('\n');
  const blocks: RichDocBlock[] = [];
  let paraBuffer: string[] = [];
  let seenFirstContentLine = false;

  const flushPara = () => {
    if (paraBuffer.length > 0) {
      const joined = paraBuffer.join('\n').trimEnd();
      if (joined.trim()) {
        blocks.push({ type: 'p', text: joined });
      }
      paraBuffer = [];
    }
  };

  const isLikelyHeadingLine = (
    line: string,
    prevBlank: boolean,
    nextBlank: boolean,
    nextLineText: string,
    isVeryFirst: boolean
  ): 'h1' | 'h2' | 'h3' | null => {
    const t = line.trim();
    if (!t || t.length < 2) return null;

    // Ignore bullets, numbered list sentences, quotes, dividers
    if (/^(?:[-*•◦✓➤>]|\d+[.)]\s+.{50,})/.test(t)) return null;
    if (/^[-_*=]{3,}$/.test(t)) return null;

    // Explicit Markdown Headings
    if (/^#\s+/.test(t)) return 'h1';
    if (/^##\s+/.test(t)) return 'h2';
    if (/^###+\s+/.test(t)) return 'h3';

    // Short standalone line with no trailing sentence punctuation (except ':' or '?')
    const words = t.split(/\s+/).filter(Boolean);
    if (t.length > 88 || words.length > 12) return null;

    // Key-value metadata like "Date: Oct 25, 2026" is NOT a heading (unless it ends with ':' cleanly)
    const hasInlineColonValue = /^[^:]{2,30}:\s+\S+/.test(t);
    if (hasInlineColonValue && !/^(?:chapter|section|part|module|unit|topic|lesson|step)\b/i.test(t)) {
      return null;
    }

    // Check ALL CAPS headline (e.g. "MEMORANDUM", "ANNUAL REPORT 2026", "TERMS & CONDITIONS")
    const lettersOnly = t.replace(/[^A-Za-z]/g, '');
    const isAllCaps = lettersOnly.length >= 3 && lettersOnly === lettersOnly.toUpperCase();
    if (isAllCaps && words.length <= 9) {
      return isVeryFirst || words.length <= 5 || /^(CHAPTER|SECTION|PART|MEMORANDUM|NOTICE|REPORT|AGREEMENT)/i.test(t)
        ? 'h1'
        : 'h2';
    }

    // Section labels ending cleanly with ":" (e.g. "Agenda & Decisions:", "Key Highlights:", "मुख्य बिंदु:")
    if (t.endsWith(':') && words.length <= 7 && t.length <= 60) {
      return isVeryFirst ? 'h1' : 'h2';
    }

    // Numbered short headings (e.g. "1. Introduction", "2.1 Project Scope", "Section 3 - Security")
    if (/^(?:\d+(?:\.\d+)*[.)]\s+|(?:chapter|section|part|step|phase|unit)\s+[\dIVXA-Z]+[:.\-–—]?\s+)/i.test(t)) {
      if (!/[.,;।\u0964]$/.test(t) && words.length <= 9) {
        return /^\d+\.\d+/.test(t) ? 'h3' : 'h2';
      }
    }

    // Ignore prose lines ending with period, comma, semicolon, or Devanagari danda (।)
    if (/[.,;।\u0964]$/.test(t)) return null;

    // Very first non-empty standalone line if reasonably short and doesn't end like a full prose sentence
    if (isVeryFirst && t.length <= 78 && words.length <= 11) {
      return 'h1';
    }

    // Short heading immediately introducing a longer paragraph right below it (handles Title Case, sentence-case, and Hindi headings)
    const nextIsProseParagraph =
      !nextBlank &&
      !/^(?:[-*•◦✓➤>]|#{1,6}\s+|[-_*=]{3,})/.test(nextLineText) &&
      nextLineText.length > Math.max(48, t.length * 1.25);
    if (prevBlank && nextIsProseParagraph && t.length <= 68 && words.length <= 9) {
      return 'h2';
    }

    // Standalone short line separated by blank lines (Title Case or Devanagari short header)
    if ((prevBlank || nextBlank) && t.length <= 68 && words.length <= 9) {
      const capWords = words.filter((w) => /^[A-Z\u0900-\u097F]/.test(w) || /^\d+$/.test(w)).length;
      const ratio = capWords / Math.max(1, words.length);
      if (prevBlank && nextBlank && (ratio >= 0.5 || words.length <= 6)) return 'h2';
      if (prevBlank && ratio >= 0.72 && words.length <= 7) return 'h2';
    }

    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    const prevBlank = i === 0 || !lines[i - 1].trim();
    const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : '';
    const nextBlank = i + 1 >= lines.length || !nextLine;

    if (!trimmed) {
      flushPara();
      continue;
    }

    if (/^---pagebreak---$/i.test(trimmed)) {
      flushPara();
      blocks.push({ type: 'pagebreak' });
      continue;
    }

    if (/^[-_*=]{3,}$/.test(trimmed)) {
      flushPara();
      blocks.push({ type: 'hr' });
      continue;
    }

    // Setext underline check ("Title\n====" or "Subtitle\n----")
    if (i + 1 < lines.length && /^[=]{3,}$/.test(nextLine) && trimmed.length <= 90) {
      flushPara();
      blocks.push({ type: 'h1', text: trimmed });
      seenFirstContentLine = true;
      i++;
      continue;
    }
    if (i + 1 < lines.length && /^[-]{3,}$/.test(nextLine) && trimmed.length <= 90) {
      flushPara();
      blocks.push({ type: 'h2', text: trimmed });
      seenFirstContentLine = true;
      i++;
      continue;
    }

    // Markdown headings
    if (/^###+\s+/.test(trimmed)) {
      flushPara();
      blocks.push({ type: 'h3', text: trimmed.replace(/^###+\s+/, '').trim() });
      seenFirstContentLine = true;
      continue;
    }
    if (/^##\s+/.test(trimmed)) {
      flushPara();
      blocks.push({ type: 'h2', text: trimmed.replace(/^##\s+/, '').trim() });
      seenFirstContentLine = true;
      continue;
    }
    if (/^#\s+/.test(trimmed)) {
      flushPara();
      blocks.push({ type: 'h1', text: trimmed.replace(/^#\s+/, '').trim() });
      seenFirstContentLine = true;
      continue;
    }

    // Blockquotes
    if (/^>\s+/.test(trimmed)) {
      flushPara();
      blocks.push({ type: 'quote', text: trimmed.replace(/^>\s+/, '').trim() });
      seenFirstContentLine = true;
      continue;
    }

    // Bullet lists
    const bulletMatch = trimmed.match(/^([-*•◦✓➤])\s+(.+)$/);
    if (bulletMatch) {
      flushPara();
      blocks.push({ type: 'list', bullet: '•', text: bulletMatch[2].trim() });
      seenFirstContentLine = true;
      continue;
    }

    // Numbered lists (long items or explicit list following header/blank)
    const numListMatch = trimmed.match(/^(\d+[.)])\s+(.+)$/);
    if (numListMatch && (numListMatch[2].length > 52 || /[.,;।\u0964]$/.test(numListMatch[2]))) {
      flushPara();
      blocks.push({ type: 'list', bullet: numListMatch[1], text: numListMatch[2].trim() });
      seenFirstContentLine = true;
      continue;
    }

    // Smart auto-heading check
    const headingKind = isLikelyHeadingLine(trimmed, prevBlank, nextBlank, nextLine, !seenFirstContentLine);
    if (headingKind) {
      flushPara();
      blocks.push({ type: headingKind, text: trimmed });
      seenFirstContentLine = true;
      continue;
    }

    seenFirstContentLine = true;
    paraBuffer.push(rawLine.trimEnd());
  }

  flushPara();
  return blocks.length > 0 ? blocks : [{ type: 'p', text: raw.trim() }];
}

export function computeProportionalColWidths(
  headers: string[],
  rows: string[][],
  colCount: number,
  totalWidth: number
): number[] {
  const weights = new Array<number>(colCount).fill(6);
  const scanRow = (r: string[]) => {
    for (let c = 0; c < colCount; c++) {
      const len = (r[c] || '').trim().length;
      weights[c] = Math.min(40, Math.max(weights[c], Math.ceil(len * 0.85) + 3));
    }
  };
  if (headers.length > 0) scanRow(headers);
  rows.slice(0, 120).forEach(scanRow);
  const sum = weights.reduce((a, b) => a + b, 0) || colCount;
  return weights.map((w) => (w / sum) * totalWidth);
}

export function shouldPrependTitle(title: string | undefined, blocks: RichDocBlock[]): boolean {
  if (!title || !title.trim()) return false;
  const firstMeaningful = blocks.find((b) => b.type !== 'pagebreak' && b.type !== 'hr');
  if (firstMeaningful && firstMeaningful.type === 'h1') {
    const tNorm = title.trim().toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/gi, '');
    const hNorm = firstMeaningful.text.trim().toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/gi, '');
    if (hNorm === tNorm || hNorm.includes(tNorm) || tNorm.includes(hNorm)) {
      return false;
    }
  }
  return true;
}

// Helper: Extract text from HTML element while preserving <br> line breaks cleanly
export function extractHtmlTextWithBreaks(el: Element): string {
  let out = '';
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent || '').replace(/[ \t\r\n]+/g, ' ');
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const childEl = node as HTMLElement;
      const t = childEl.tagName.toLowerCase();
      if (t === 'br') {
        out += '\n';
        return;
      }
      Array.from(childEl.childNodes).forEach(visit);
    }
  };
  visit(el);
  return out
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Helper: Parse HTML string into rich structured blocks
export function htmlStringToRichBlocks(html: string, imageMap?: Record<string, string>): RichDocBlock[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript, iframe').forEach((el) => el.remove());

  const blocks: RichDocBlock[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt) blocks.push({ type: 'p', text: txt });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'hr') {
      blocks.push({ type: 'hr' });
      return;
    }
    if (tag === 'h1') {
      const t = extractHtmlTextWithBreaks(el).replace(/\n+/g, ' ');
      if (t) blocks.push({ type: 'h1', text: t });
      return;
    }
    if (tag === 'h2') {
      const t = extractHtmlTextWithBreaks(el).replace(/\n+/g, ' ');
      if (t) blocks.push({ type: 'h2', text: t });
      return;
    }
    if (tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
      const t = extractHtmlTextWithBreaks(el).replace(/\n+/g, ' ');
      if (t) blocks.push({ type: 'h3', text: t });
      return;
    }
    if (tag === 'blockquote') {
      const t = extractHtmlTextWithBreaks(el);
      if (t) blocks.push({ type: 'quote', text: t });
      return;
    }
    if (tag === 'pre') {
      const t = (el.textContent || '').trimEnd();
      if (t) blocks.push({ type: 'code', text: t });
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = el.querySelectorAll(':scope > li');
      items.forEach((li, idx) => {
        const t = extractHtmlTextWithBreaks(li).replace(/\n+/g, ' ');
        if (t) {
          blocks.push({ type: 'list', text: t, bullet: tag === 'ol' ? `${idx + 1}.` : '•' });
        }
      });
      return;
    }
    if (tag === 'li') {
      const t = extractHtmlTextWithBreaks(el).replace(/\n+/g, ' ');
      if (t) blocks.push({ type: 'list', text: t, bullet: '•' });
      return;
    }
    if (tag === 'dl') {
      Array.from(el.children).forEach((child) => {
        const cTag = child.tagName.toLowerCase();
        const t = extractHtmlTextWithBreaks(child).replace(/\n+/g, ' ');
        if (!t) return;
        if (cTag === 'dt') blocks.push({ type: 'p', text: t, bold: true });
        else if (cTag === 'dd') blocks.push({ type: 'list', text: t, bullet: '–' });
      });
      return;
    }
    if (tag === 'figure') {
      const nestedImgs = el.querySelectorAll('img');
      nestedImgs.forEach((im) => walk(im));
      const cap = el.querySelector('figcaption');
      if (cap) {
        const ct = extractHtmlTextWithBreaks(cap);
        if (ct) blocks.push({ type: 'p', text: ct, italic: true, align: 'center' });
      }
      return;
    }
    if (tag === 'table') {
      const trs = Array.from(el.querySelectorAll('tr'));
      const matrix: string[][] = [];
      trs.forEach((tr) => {
        const cells = Array.from(tr.querySelectorAll('th, td')).map((c) =>
          extractHtmlTextWithBreaks(c)
        );
        if (cells.some(Boolean)) matrix.push(cells);
      });
      if (matrix.length > 0) {
        blocks.push({
          type: 'table',
          headers: matrix[0],
          rows: matrix.slice(1),
        });
      }
      return;
    }
    if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      const resolved = src.startsWith('data:image/')
        ? src
        : imageMap?.[src] || imageMap?.[src.replace(/^\.\//, '')];
      if (resolved) {
        blocks.push({ type: 'image', dataUrl: resolved });
      }
      return;
    }
    if (tag === 'p') {
      const nestedImgs = el.querySelectorAll('img');
      nestedImgs.forEach((im) => walk(im));
      const t = extractHtmlTextWithBreaks(el);
      if (t) {
        const alignAttr = (el.style?.textAlign || '').toLowerCase();
        const align = alignAttr === 'center' || alignAttr === 'right' ? alignAttr : 'left';
        const isBold = el.querySelector('strong, b') !== null && el.textContent === el.querySelector('strong, b')?.textContent;
        blocks.push({ type: 'p', text: t, align, bold: isBold });
      }
      return;
    }

    // Container element (div, section, article, main, body, span)
    const hasBlockChildren = Array.from(el.children).some((c) =>
      /^(h[1-6]|p|ul|ol|li|dl|figure|table|blockquote|pre|hr|div|section|article|header|footer|main|img)$/i.test(c.tagName)
    );
    if (!hasBlockChildren) {
      const t = extractHtmlTextWithBreaks(el);
      if (t) blocks.push({ type: 'p', text: t });
      return;
    }
    Array.from(el.childNodes).forEach(walk);
  };

  if (doc.body) {
    Array.from(doc.body.childNodes).forEach(walk);
  }
  return blocks;
}

// Helper to load an Image from File once without duplicating giant files as Base64 strings
export function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
        resolve(img);
      };
      img.onerror = () => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
        reject(new Error('Could not parse image file.'));
      };
      img.src = objectUrl;
    });
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not parse image file.'));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

// 44. Remove Image Background (Smart Edge Flood-Fill + Global Chroma Key + Backdrop Replacement)
export function parseHexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToColorFormats(r: number, g: number, b: number): {
  hex: string;
  rgb: string;
  hsl: string;
  cmyk: string;
} {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const rr = clamp(r);
  const gg = clamp(g);
  const bb = clamp(b);
  const hex = `#${[rr, gg, bb].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const rgbStr = `rgb(${rr}, ${gg}, ${bb})`;

  const r1 = rr / 255;
  const g1 = gg / 255;
  const b1 = bb / 255;
  const max = Math.max(r1, g1, b1);
  const min = Math.min(r1, g1, b1);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r1:
        h = (g1 - b1) / d + (g1 < b1 ? 6 : 0);
        break;
      case g1:
        h = (b1 - r1) / d + 2;
        break;
      default:
        h = (r1 - g1) / d + 4;
        break;
    }
    h /= 6;
  }
  const hsl = `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;

  const k = 1 - max;
  const c = k === 1 ? 0 : (1 - r1 - k) / (1 - k);
  const m = k === 1 ? 0 : (1 - g1 - k) / (1 - k);
  const y = k === 1 ? 0 : (1 - b1 - k) / (1 - k);
  const cmyk = `cmyk(${Math.round(c * 100)}%, ${Math.round(m * 100)}%, ${Math.round(y * 100)}%, ${Math.round(k * 100)}%)`;

  return { hex, rgb: rgbStr, hsl, cmyk };
}

export type StampOrientationFix =
  | 'normal'
  | 'mirror-x'
  | 'water-y'
  | 'rotate-180'
  | 'rotate-90'
  | 'rotate-270'
  | 'mirror-90'
  | 'mirror-270';

export function applyStampOrientationToCanvas(
  sourceCanvas: HTMLCanvasElement,
  orientation: StampOrientationFix
): HTMLCanvasElement {
  if (orientation === 'normal') return sourceCanvas;
  const swapDims =
    orientation === 'rotate-90' ||
    orientation === 'rotate-270' ||
    orientation === 'mirror-90' ||
    orientation === 'mirror-270';
  const out = document.createElement('canvas');
  out.width = swapDims ? sourceCanvas.height : sourceCanvas.width;
  out.height = swapDims ? sourceCanvas.width : sourceCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return sourceCanvas;
  ctx.save();
  if (orientation === 'mirror-x') {
    ctx.translate(out.width, 0);
    ctx.scale(-1, 1);
  } else if (orientation === 'water-y') {
    ctx.translate(0, out.height);
    ctx.scale(1, -1);
  } else if (orientation === 'rotate-180') {
    ctx.translate(out.width, out.height);
    ctx.scale(-1, -1);
  } else if (orientation === 'rotate-90') {
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
  } else if (orientation === 'rotate-270') {
    ctx.translate(0, out.height);
    ctx.rotate(-Math.PI / 2);
  } else if (orientation === 'mirror-90') {
    ctx.translate(out.width, out.height);
    ctx.rotate(Math.PI / 2);
    ctx.scale(-1, 1);
  } else if (orientation === 'mirror-270') {
    ctx.rotate(-Math.PI / 2);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(sourceCanvas, 0, 0);
  ctx.restore();
  return out;
}

export function buildInkMaskCanvasFromImage(
  img: HTMLImageElement,
  tr: number,
  tg: number,
  tb: number,
  sensitivity: number,
  maxDim = 900,
  invertPolarity = false
): HTMLCanvasElement {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const totalPixels = w * h;

  const lumArr = new Float32Array(totalPixels);
  const satArr = new Float32Array(totalPixels);
  const hist = new Uint32Array(256);

  // Sample luminance & saturation across the image + histogram of central 70%
  const cxStart = Math.floor(w * 0.15);
  const cxEnd = Math.ceil(w * 0.85);
  const cyStart = Math.floor(h * 0.15);
  const cyEnd = Math.ceil(h * 0.85);
  let centerSum = 0;
  let centerCount = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      lumArr[p] = lum;
      satArr[p] = sat;
      if (x >= cxStart && x < cxEnd && y >= cyStart && y < cyEnd && data[i + 3] >= 20) {
        hist[Math.max(0, Math.min(255, Math.round(lum)))]++;
        centerSum += lum;
        centerCount++;
      }
    }
  }

  // Otsu global threshold on center region
  let otsuThresh = 145;
  if (centerCount > 0) {
    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = centerCount - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (centerSum - sumB) / wF;
      const betweenVar = wB * wF * (mB - mF) * (mB - mF);
      if (betweenVar > maxVar) {
        maxVar = betweenVar;
        otsuThresh = t;
      }
    }
  }

  // Build 2D integral image for fast shadow-immune local adaptive thresholding
  const stride = w + 1;
  const integral = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += lumArr[y * w + x];
      integral[rowOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }

  const centerMean = centerCount > 0 ? centerSum / centerCount : 220;
  const isDarkBg = invertPolarity ? centerMean >= 120 : centerMean < 120;
  const winRadius = Math.max(8, Math.round(Math.min(w, h) * 0.08));
  const sensBias = (62 - sensitivity) * 0.45; // higher sensitivity => lower cutoff => picks fainter ink

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - winRadius);
    const y1 = Math.min(h - 1, y + winRadius);
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      if (data[i + 3] < 20) {
        data[i + 3] = 0;
        continue;
      }
      const x0 = Math.max(0, x - winRadius);
      const x1 = Math.min(w - 1, x + winRadius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const localSum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const localMean = localSum / area;

      const lum = lumArr[p];
      const sat = satArr[p];

      // Combine local contrast (beats shadows/flash glare) with Otsu global contrast & color saturation
      const localDiff = isDarkBg ? lum - localMean : localMean - lum;
      const globalDiff = isDarkBg ? lum - otsuThresh : otsuThresh - lum;
      const satBoost = sat > 34 ? (sat - 28) * 0.72 : 0;
      const strength = Math.max(
        localDiff - (9 + sensBias),
        globalDiff * 0.75 - (6 + sensBias),
        satBoost - sensBias * 0.5
      );

      if (strength <= 4) {
        data[i + 3] = 0;
      } else {
        const alpha = Math.min(255, Math.round((strength / 46) * 255));
        data[i] = tr;
        data[i + 1] = tg;
        data[i + 2] = tb;
        data[i + 3] = alpha;
        if (alpha > 48) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  if (maxX > minX + 10 && maxY > minY + 10) {
    const pad = 12;
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(w - sx, maxX - minX + pad * 2);
    const sh = Math.min(h - sy, maxY - minY + pad * 2);
    const cropped = document.createElement('canvas');
    cropped.width = sw;
    cropped.height = sh;
    cropped.getContext('2d')?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return cropped;
  }

  return canvas;
}

export const STAMP_COMMON_KEYWORDS = new Set([
  'APPROVED', 'VERIFIED', 'OFFICE', 'OFFICIAL', 'PRINCIPAL', 'DIRECTOR', 'MANAGER',
  'SIGNED', 'SIGNATURE', 'SEAL', 'STAMP', 'INDIA', 'BANK', 'DATE', 'PAID', 'RECEIVED',
  'CERTIFIED', 'GOVT', 'GOVERNMENT', 'DEPT', 'DEPARTMENT', 'PVT', 'LTD', 'LIMITED',
  'AUTH', 'AUTHORIZED', 'SIGNATORY', 'HEAD', 'COPY', 'ORIGINAL', 'VALID', 'SCHOOL',
  'COLLEGE', 'DIST', 'DISTRICT', 'TEHSIL', 'REGD', 'PROP', 'PROPRIETOR', 'PARTNER',
  'SECRETARY', 'PRESIDENT', 'CHAIRMAN', 'CASHIER', 'OFFICER', 'CHECKED', 'PASSED',
  'TRUE', 'ATTESTED', 'NOTARY', 'PUBLIC', 'TRUST', 'HOSPITAL', 'DOCTOR', 'ADVOCATE',
  'ENTERPRISES', 'TRADERS', 'STORE', 'WORKS', 'SERVICES', 'SOLUTIONS', 'INDIA',
]);

export function scoreStampOcrCandidate(rawText: string, confidence: number): {
  score: number;
  wordHits: number;
  cleanPreview: string;
} {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  const tokens = cleaned.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let keywordHits = 0;
  let goodWords = 0;
  let weakWords = 0;

  for (const tk of tokens) {
    const upper = tk.toUpperCase();
    if (STAMP_COMMON_KEYWORDS.has(upper)) {
      keywordHits++;
      goodWords++;
    } else if (tk.length >= 3 && /[AEIOUY]/i.test(tk) && /^[A-Za-z0-9]+$/.test(tk)) {
      // Check consonant clutter vs realistic pronounceable word
      const letters = tk.replace(/[^A-Za-z]/g, '');
      const vowels = letters.replace(/[^AEIOUYaeiouy]/g, '').length;
      if (letters.length >= 3 && vowels / letters.length >= 0.18) {
        goodWords++;
      } else {
        weakWords++;
      }
    } else if (tk.length === 2 && /[A-Za-z]/.test(tk)) {
      weakWords++;
    }
  }

  const junkChars = (cleaned.match(/[^A-Za-z0-9\s.,:/()\-★]/g) || []).length;
  const alnumChars = cleaned.replace(/[^A-Za-z0-9]/g, '').length;
  const confMult = 0.35 + Math.max(0, Math.min(100, confidence)) / 95;
  const rawScore =
    keywordHits * 42 +
    goodWords * 22 +
    weakWords * 5 +
    Math.min(36, alnumChars * 1.6) -
    junkChars * 7;

  return {
    score: Math.max(0, rawScore * confMult),
    wordHits: goodWords,
    cleanPreview: cleaned.slice(0, 52),
  };
}

// Helper: Analyze uploaded stamp photo (8-way Mirror / Water-Image / Rotations + Dual Polarity) and convert to Real readable orientation
export async function analyzeStampOrientation(
  file: File,
  sensitivity = 62
): Promise<{
  orientation: StampOrientationFix;
  invertInk: boolean;
  wasReversed: boolean;
  confidence: number;
  detectedText: string;
  label: string;
}> {
  const img = await loadImageFromFile(file);
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    });

    interface EvalResult {
      orientation: StampOrientationFix;
      invertInk: boolean;
      score: number;
      confidence: number;
      wordHits: number;
      text: string;
    }

    const evaluateSet = async (
      maskCanvas: HTMLCanvasElement,
      orientations: StampOrientationFix[],
      invertInk: boolean
    ): Promise<EvalResult[]> => {
      const results: EvalResult[] = [];
      for (const orientation of orientations) {
        const oriented = applyStampOrientationToCanvas(maskCanvas, orientation);
        const pad = 26;
        const testCanvas = document.createElement('canvas');
        testCanvas.width = oriented.width + pad * 2;
        testCanvas.height = oriented.height + pad * 2;
        const tctx = testCanvas.getContext('2d');
        if (!tctx) continue;
        tctx.fillStyle = '#ffffff';
        tctx.fillRect(0, 0, testCanvas.width, testCanvas.height);
        tctx.drawImage(oriented, pad, pad);

        const { data } = await worker.recognize(testCanvas);
        const conf = Math.max(0, Math.min(100, data.confidence || 0));
        const scored = scoreStampOcrCandidate(data.text || '', conf);
        results.push({
          orientation,
          invertInk,
          score: scored.score,
          confidence: conf,
          wordHits: scored.wordHits,
          text: scored.cleanPreview,
        });
      }
      return results;
    };

    const primaryMask = buildInkMaskCanvasFromImage(img, 12, 12, 12, sensitivity, 640, false);
    const primaryOrientations: StampOrientationFix[] = ['normal', 'mirror-x', 'water-y', 'rotate-180'];
    const allResults: EvalResult[] = await evaluateSet(primaryMask, primaryOrientations, false);

    const pickBest = (list: EvalResult[]) =>
      list.reduce<EvalResult | null>((acc, cur) => (!acc || cur.score > acc.score ? cur : acc), null);

    let best = pickBest(allResults);

    // If primary 4 orientations didn't yield strong readable words, also check 90°/270° rotated & mirrored
    if (!best || best.wordHits < 2 || best.score < 36) {
      const rotOrientations: StampOrientationFix[] = ['rotate-90', 'rotate-270', 'mirror-90', 'mirror-270'];
      const rotResults = await evaluateSet(primaryMask, rotOrientations, false);
      allResults.push(...rotResults);
      best = pickBest(allResults);
    }

    // If still weak (e.g. dark rubber stamp block with shiny raised letters), check inverted foreground polarity
    if (!best || best.wordHits === 0 || best.score < 22) {
      const invertedMask = buildInkMaskCanvasFromImage(img, 12, 12, 12, sensitivity, 640, true);
      const invResults = await evaluateSet(invertedMask, primaryOrientations, true);
      allResults.push(...invResults);
      best = pickBest(allResults);
    }

    const normalBaseline = allResults.find((r) => r.orientation === 'normal' && !r.invertInk);

    if (
      best &&
      (best.orientation !== 'normal' || best.invertInk) &&
      best.wordHits >= 1 &&
      (!normalBaseline || normalBaseline.wordHits === 0 || best.score > normalBaseline.score * 1.15)
    ) {
      const reasonMap: Record<StampOrientationFix, string> = {
        normal: best.invertInk ? 'Dark Rubber Stamp Detected → Ink Polarity Fixed ✓' : 'Stamp Upright & Real ✓',
        'mirror-x': 'Mirror Image (Left↔Right) Fixed → Real Image ✓',
        'water-y': 'Water Image (Top↕Bottom) Fixed → Real Image ✓',
        'rotate-180': '180° Reversed Stamp Fixed → Real Image ✓',
        'rotate-90': 'Sideways 90° Stamp Rotated → Real Image ✓',
        'rotate-270': 'Sideways 270° Stamp Rotated → Real Image ✓',
        'mirror-90': 'Mirrored Sideways Stamp Fixed → Real Image ✓',
        'mirror-270': 'Mirrored Sideways Stamp Fixed → Real Image ✓',
      };
      return {
        orientation: best.orientation,
        invertInk: best.invertInk,
        wasReversed: true,
        confidence: Math.round(best.confidence),
        detectedText: best.text,
        label: reasonMap[best.orientation],
      };
    }

    return {
      orientation: 'normal',
      invertInk: false,
      wasReversed: false,
      confidence: Math.round(normalBaseline?.confidence || 0),
      detectedText: normalBaseline?.text || '',
      label:
        normalBaseline && normalBaseline.wordHits > 0
          ? 'Stamp Text Upright & Real ✓'
          : 'Auto Check Complete — Use Mirror ↔ / Water ↕ / 90° buttons if needed',
    };
  } finally {
    await worker.terminate();
  }
}

// Helper: Extract real physical rubber stamp ink from paper/rubber photo, fix orientation & re-tint to chosen ink color
export async function extractStampInkFromImageFile(
  file: File,
  inkColor: string,
  sensitivity = 62,
  orientation: StampOrientationFix = 'normal',
  invertInk = false
): Promise<string> {
  const img = await loadImageFromFile(file);

  // Parse hex ink color
  const cleanHex = (inkColor || '#072a66').replace('#', '');
  const fullHex = cleanHex.length === 3 ? cleanHex.split('').map((c) => c + c).join('') : cleanHex.padEnd(6, '0');
  const tr = parseInt(fullHex.slice(0, 2), 16) || 7;
  const tg = parseInt(fullHex.slice(2, 4), 16) || 42;
  const tb = parseInt(fullHex.slice(4, 6), 16) || 102;

  const extractedCanvas = buildInkMaskCanvasFromImage(img, tr, tg, tb, sensitivity, 900, invertInk);
  const orientedCanvas = applyStampOrientationToCanvas(extractedCanvas, orientation);
  return orientedCanvas.toDataURL('image/png');
}

// Helper: Draw realistic office ink seal stamp onto a canvas at given center & press intensity
export async function drawOfficialStampImprint(
  ctx: CanvasRenderingContext2D,
  options: {
    cx: number;
    cy: number;
    radius: number;
    style: 'round' | 'oval' | 'rect' | 'photo';
    inkColor: string;
    signerName: string;
    signerTitle?: string;
    reason?: string;
    addDate: boolean;
    intensity?: number; // 0.35 (light press) .. 1.0 (firm press)
    rotationDeg?: number;
    extractedPhotoUrl?: string;
  }
): Promise<void> {
  const intensity = Math.max(0.32, Math.min(1, options.intensity ?? 0.88));
  const ink = options.inkColor || '#072a66';
  const r = Math.max(48, options.radius);
  const titleMain = (options.signerName || 'AUTHORIZED OFFICE').trim().toUpperCase();
  const titleSub = (options.signerTitle || 'OFFICIAL SEAL').trim().toUpperCase();
  const bottomLine = options.addDate ? new Date().toLocaleDateString() : (options.reason || 'VERIFIED').trim().toUpperCase();

  ctx.save();
  ctx.translate(options.cx, options.cy);
  ctx.rotate(((options.rotationDeg ?? 0) * Math.PI) / 180);
  ctx.globalAlpha = intensity;

  if (options.style === 'photo' && options.extractedPhotoUrl) {
    const stampImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Failed to load stamp photo.'));
      im.src = options.extractedPhotoUrl!;
    });
    const maxW = r * 2.2;
    const maxH = r * 1.9;
    const ratio = Math.min(maxW / stampImg.width, maxH / stampImg.height);
    const dw = stampImg.width * ratio;
    const dh = stampImg.height * ratio;
    ctx.drawImage(stampImg, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    return;
  }

  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;

  if (options.style === 'round' || options.style === 'oval') {
    const rx = options.style === 'oval' ? r * 1.28 : r;
    const ry = options.style === 'oval' ? r * 0.84 : r;

    // Outer thick ring
    ctx.lineWidth = Math.max(3, r * 0.055);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Inner thin ring
    ctx.lineWidth = Math.max(1.5, r * 0.024);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Inner core ring
    ctx.lineWidth = Math.max(1.2, r * 0.018);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.58, ry * 0.58, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Decorative stars left & right
    const starSize = Math.max(10, Math.round(r * 0.16));
    ctx.font = `bold ${starSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', -rx * 0.73, 0);
    ctx.fillText('★', rx * 0.73, 0);

    // Top ring text (organization / signer)
    ctx.font = `bold ${Math.max(11, Math.round(r * 0.16))}px sans-serif`;
    ctx.fillText(titleMain.slice(0, 22), 0, -ry * 0.71, rx * 1.32);

    // Bottom ring text (date / verified)
    ctx.font = `bold ${Math.max(10, Math.round(r * 0.14))}px sans-serif`;
    ctx.fillText(bottomLine.slice(0, 22), 0, ry * 0.72, rx * 1.32);

    // Center badge text
    ctx.font = `bold ${Math.max(11, Math.round(r * 0.16))}px sans-serif`;
    ctx.fillText('APPROVED', 0, -ry * 0.16, rx * 1.0);
    ctx.font = `bold ${Math.max(10, Math.round(r * 0.14))}px sans-serif`;
    ctx.fillText(titleSub.slice(0, 18), 0, ry * 0.16, rx * 1.0);
  } else {
    // Rectangular Official Seal
    const rw = r * 2.5;
    const rh = r * 1.35;
    ctx.lineWidth = Math.max(3, r * 0.055);
    ctx.strokeRect(-rw / 2, -rh / 2, rw, rh);
    ctx.lineWidth = Math.max(1.5, r * 0.022);
    ctx.strokeRect(-rw / 2 + 8, -rh / 2 + 8, rw - 16, rh - 16);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.max(10, Math.round(r * 0.15))}px sans-serif`;
    ctx.fillText('★ OFFICIALLY VERIFIED ★', 0, -rh * 0.27, rw - 28);

    ctx.font = `bold ${Math.max(14, Math.round(r * 0.23))}px sans-serif`;
    ctx.fillText(titleMain.slice(0, 24), 0, 0, rw - 28);

    ctx.font = `bold ${Math.max(10, Math.round(r * 0.14))}px sans-serif`;
    ctx.fillText(`${titleSub.slice(0, 16)} • ${bottomLine}`, 0, rh * 0.27, rw - 28);
  }

  // Subtle rubber stamp ink-grain speckles for authentic office stamp feel
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  const grainCount = Math.round((1.05 - intensity) * 180 + 55);
  for (let i = 0; i < grainCount; i++) {
    const gx = (Math.sin(i * 12.9898) * 43758.5453 % 1) * r * 2.4 - r * 1.2;
    const gy = (Math.sin(i * 78.233) * 24634.6345 % 1) * r * 2.0 - r;
    ctx.fillRect(gx, gy, 1.8, 1.8);
  }

  ctx.restore();
}
