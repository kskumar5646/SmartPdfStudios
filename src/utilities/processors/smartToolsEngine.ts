import {
  getPdfLib,
  getPdfJs,
  getJSZip,
  openPdfJsDocumentFromFile,
  uint8ArrayToBlob,
  formatBytes,
  loadImageFromFile,
  yieldToMain,
  releaseCanvas,
  cleanupPdfJsPage,
  destroyPdfJsDoc,
  clampCanvasScale,
  clampCanvasDimensions,
  canvasToBlobAsync,
  wrapCanvasLines,
  hasNonWinAnsiUnicode,
  parsePageRangeList,
  applySmartPhotoClarity,
} from './shared';
import {
  ensureUnlockedPdfFileForProcessing,
  isLowMemoryMobileDevice,
  OpfsStreamingPdf14ImageBuilder,
  StreamingPdf14ImageBuilder,
} from './heavyEngines/heavyStreamUtils';
import { PROCESSING_CANCELLED_TOKEN } from '../qpdfWasmEngine';
import { registerCancelableTask } from './heavyEngines/workerRegistry';

function getHeavySmartPdfCap(): number {
  return (isLowMemoryMobileDevice() ? 75 : 180) * 1024 * 1024;
}

async function openPdfJsDoc(file: File) {
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file);
  const pdfjsLib = await getPdfJs();
  const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, readyFile);
  return { pdfDoc: pdf, cleanup };
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const digest = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback below
  }
  return `len-${bytes.byteLength}`;
}

async function computeFastBlobSha256Hex(blob: Blob): Promise<string> {
  if (blob.size <= 35 * 1024 * 1024) {
    return computeSha256Hex(new Uint8Array(await blob.arrayBuffer()));
  }
  const edgeBytes = 1024 * 1024; // 1 MB head + 1 MB tail + byte length (zero full-file RAM)
  const head = new Uint8Array(await blob.slice(0, Math.min(blob.size, edgeBytes)).arrayBuffer());
  const tailStart = Math.max(0, blob.size - edgeBytes);
  const tail = new Uint8Array(await blob.slice(tailStart, blob.size).arrayBuffer());
  const sizeTag = new TextEncoder().encode(`|size:${blob.size}`);
  const combined = new Uint8Array(head.byteLength + tail.byteLength + sizeTag.byteLength);
  combined.set(head, 0);
  combined.set(tail, head.byteLength);
  combined.set(sizeTag, head.byteLength + tail.byteLength);
  return computeSha256Hex(combined);
}

// ============================================================================
// 1. EXAM & APPLICATION FORM SMART PREPPER
// ============================================================================

export interface ExamPrepperItem {
  id: string;
  file: File;
  label: string;
  kind: 'pdf' | 'image';
}

export interface ExamPrepperOptions {
  targetKb: number;
  outputMode: 'combined-pdf' | 'separate-zip' | 'separate-jpg-zip';
  autoCropMargins: boolean;
  enhanceReadability: boolean;
  grayscale?: boolean;
  pageSize: 'A4' | 'Original';
  customFileName?: string;
}

export interface ExamPrepperFileReport {
  name: string;
  label: string;
  originalBytes: number;
  finalBytes: number;
  pages: number;
  withinLimit: boolean;
  blob?: Blob;
  previewUrl?: string;
}

export interface ExamPrepperResult {
  blob: Blob;
  fileName: string;
  totalPages: number;
  finalBytes: number;
  originalBytes: number;
  targetBytes: number;
  withinLimit: boolean;
  previewUrl?: string;
  reports: ExamPrepperFileReport[];
}

function autoCropAndCleanCanvas(
  source: HTMLCanvasElement,
  autoCrop: boolean,
  enhance: boolean
): HTMLCanvasElement {
  const w = source.width;
  const h = source.height;
  const ctx = source.getContext('2d', { willReadFrequently: true });
  if (!ctx || w < 20 || h < 20) return source;

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Optional readability boost (mild contrast + bright paper normalization)
  if (enhance) {
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 218) {
        data[i] = Math.min(255, r + 24);
        data[i + 1] = Math.min(255, g + 24);
        data[i + 2] = Math.min(255, b + 24);
      } else {
        const factor = 1.14;
        data[i] = Math.max(0, Math.min(255, Math.round((r - 128) * factor + 128)));
        data[i + 1] = Math.max(0, Math.min(255, Math.round((g - 128) * factor + 128)));
        data[i + 2] = Math.max(0, Math.min(255, Math.round((b - 128) * factor + 128)));
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  if (!autoCrop) return source;

  // Detect dark scanner edges (lum < 48) OR uniform blank margins (lum > 246)
  const isBorderNoiseRow = (y: number): boolean => {
    let darkCount = 0;
    let brightCount = 0;
    const step = Math.max(1, Math.floor(w / 80));
    let total = 0;
    for (let x = 0; x < w; x += step) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum < 52) darkCount++;
      else if (lum > 246) brightCount++;
      total++;
    }
    if (total === 0) return false;
    return darkCount / total > 0.72 || brightCount / total > 0.985;
  };

  const isBorderNoiseCol = (x: number, yStart: number, yEnd: number): boolean => {
    let darkCount = 0;
    let brightCount = 0;
    const step = Math.max(1, Math.floor((yEnd - yStart) / 80));
    let total = 0;
    for (let y = yStart; y < yEnd; y += step) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum < 52) darkCount++;
      else if (lum > 246) brightCount++;
      total++;
    }
    if (total === 0) return false;
    return darkCount / total > 0.72 || brightCount / total > 0.985;
  };

  const maxTrimY = Math.floor(h * 0.18);
  const maxTrimX = Math.floor(w * 0.18);

  let top = 0;
  while (top < maxTrimY && isBorderNoiseRow(top)) top++;

  let bottom = h - 1;
  while (bottom > h - 1 - maxTrimY && isBorderNoiseRow(bottom)) bottom--;

  let left = 0;
  while (left < maxTrimX && isBorderNoiseCol(left, top, bottom)) left++;

  let right = w - 1;
  while (right > w - 1 - maxTrimX && isBorderNoiseCol(right, top, bottom)) right--;

  // Add subtle safe padding
  const pad = Math.min(12, Math.floor(Math.min(w, h) * 0.012));
  top = Math.max(0, top - pad);
  left = Math.max(0, left - pad);
  bottom = Math.min(h - 1, bottom + pad);
  right = Math.min(w - 1, right + pad);

  const cropW = right - left + 1;
  const cropH = bottom - top + 1;
  if (cropW < w * 0.55 || cropH < h * 0.55 || (cropW >= w - 4 && cropH >= h - 4)) {
    return source;
  }

  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext('2d');
  if (!outCtx) return source;
  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, cropW, cropH);
  outCtx.drawImage(source, left, top, cropW, cropH, 0, 0, cropW, cropH);
  return out;
}

async function renderItemToCanvases(
  item: ExamPrepperItem,
  maxDim: number,
  autoCrop: boolean,
  enhance: boolean,
  checkCancelled?: () => void
): Promise<HTMLCanvasElement[]> {
  const canvases: HTMLCanvasElement[] = [];
  const isMob = isLowMemoryMobileDevice();
  const maxPixels = isMob ? 2_400_000 : 4_800_000;

  if (item.kind === 'image') {
    checkCancelled?.();
    const img = await loadImageFromFile(item.file);
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const safeDims = clampCanvasDimensions(
      Math.max(1, Math.round((img.naturalWidth || 1) * scale)),
      Math.max(1, Math.round((img.naturalHeight || 1) * scale)),
      { maxSide: maxDim, maxPixels }
    );
    const canvas = document.createElement('canvas');
    canvas.width = safeDims.width;
    canvas.height = safeDims.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    const processed = autoCropAndCleanCanvas(canvas, autoCrop, enhance);
    if (processed !== canvas) releaseCanvas(canvas);
    canvases.push(processed);
    return canvases;
  }

  const { pdfDoc, cleanup } = await openPdfJsDoc(item.file);
  try {
    const numPages = pdfDoc.numPages || 1;
    // Dynamically lower per-page resolution when a single PDF has many pages to avoid mobile canvas OOM
    const pageMaxDim = numPages > 20 ? Math.min(maxDim, isMob ? 880 : 1120) : maxDim;
    for (let p = 1; p <= numPages; p++) {
      checkCancelled?.();
      const page = await pdfDoc.getPage(p);
      try {
        const vp1 = page.getViewport({ scale: 1 });
        const desiredScale = Math.min(2.0, pageMaxDim / Math.max(vp1.width, vp1.height));
        const safeScale = clampCanvasScale(vp1.width, vp1.height, Math.max(0.45, desiredScale));
        const vp = page.getViewport({ scale: safeScale });
        const safeDims = clampCanvasDimensions(vp.width, vp.height, { maxSide: pageMaxDim, maxPixels });
        const canvas = document.createElement('canvas');
        canvas.width = safeDims.width;
        canvas.height = safeDims.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const sx = canvas.width / Math.max(1, vp.width);
          const sy = canvas.height / Math.max(1, vp.height);
          if (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) {
            ctx.scale(sx, sy);
          }
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
        }
        const processed = autoCropAndCleanCanvas(canvas, autoCrop, enhance);
        if (processed !== canvas) releaseCanvas(canvas);
        canvases.push(processed);
      } finally {
        cleanupPdfJsPage(page);
      }
      if (p % 2 === 0) await yieldToMain();
    }
  } catch (err) {
    canvases.forEach(releaseCanvas);
    throw err;
  } finally {
    await destroyPdfJsDoc(pdfDoc);
    cleanup();
  }
  return canvases;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const blob = await canvasToBlobAsync(canvas, 'image/jpeg', Math.max(0.18, Math.min(0.95, quality)));
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

async function buildPdfFromCanvasesAtQuality(
  canvases: HTMLCanvasElement[],
  quality: number,
  scaleRatio: number,
  pageSize: 'A4' | 'Original',
  checkCancelled?: () => void
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const pdfDoc = await PDFDocument.create();

  for (let i = 0; i < canvases.length; i++) {
    checkCancelled?.();
    const src = canvases[i];
    let targetCanvas = src;
    let tempCanvas: HTMLCanvasElement | null = null;
    if (scaleRatio < 0.99) {
      tempCanvas = document.createElement('canvas');
      tempCanvas.width = Math.max(240, Math.round(src.width * scaleRatio));
      tempCanvas.height = Math.max(240, Math.round(src.height * scaleRatio));
      const tCtx = tempCanvas.getContext('2d');
      if (tCtx) {
        tCtx.fillStyle = '#ffffff';
        tCtx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);
        tCtx.imageSmoothingEnabled = true;
        tCtx.imageSmoothingQuality = 'high';
        tCtx.drawImage(src, 0, 0, tempCanvas.width, tempCanvas.height);
      }
      targetCanvas = tempCanvas;
    }

    let jpgBytes: Uint8Array;
    try {
      jpgBytes = await canvasToJpegBytes(targetCanvas, quality);
    } finally {
      if (tempCanvas) releaseCanvas(tempCanvas);
    }

    const jpgImage = await pdfDoc.embedJpg(jpgBytes);
    if (pageSize === 'A4') {
      const isLandscape = jpgImage.width > jpgImage.height;
      const pageW = isLandscape ? 841.89 : 595.28;
      const pageH = isLandscape ? 595.28 : 841.89;
      const margin = 16;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;
      const fit = Math.min(maxW / jpgImage.width, maxH / jpgImage.height);
      const drawW = jpgImage.width * fit;
      const drawH = jpgImage.height * fit;
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(jpgImage, {
        x: (pageW - drawW) / 2,
        y: (pageH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    } else {
      const page = pdfDoc.addPage([jpgImage.width, jpgImage.height]);
      page.drawImage(jpgImage, {
        x: 0,
        y: 0,
        width: jpgImage.width,
        height: jpgImage.height,
      });
    }
    if (i % 4 === 3) await yieldToMain();
  }

  checkCancelled?.();
  return pdfDoc.save({ useObjectStreams: true });
}

function applyGrayscaleToCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = d[i + 1] = d[i + 2] = lum;
  }
  ctx.putImageData(imgData, 0, 0);
}

async function compressCanvasToExactKbJpg(
  canvas: HTMLCanvasElement,
  targetBytes: number,
  checkCancelled?: () => void
): Promise<Uint8Array> {
  const scales = [1.0, 0.85, 0.72, 0.58, 0.45, 0.34];
  let bestBytes: Uint8Array | null = null;

  for (const sc of scales) {
    checkCancelled?.();
    let work = canvas;
    let temp: HTMLCanvasElement | null = null;
    if (sc < 0.99) {
      temp = document.createElement('canvas');
      temp.width = Math.max(180, Math.round(canvas.width * sc));
      temp.height = Math.max(180, Math.round(canvas.height * sc));
      const ctx = temp.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, temp.width, temp.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, temp.width, temp.height);
      }
      applySmartPhotoClarity(temp, 'document', 0.24);
      work = temp;
    }

    try {
      const hi = await canvasToJpegBytes(work, 0.9);
      if (!bestBytes || hi.byteLength < bestBytes.byteLength) bestBytes = hi;
      if (hi.byteLength <= targetBytes) return hi;

      const lo = await canvasToJpegBytes(work, 0.46);
      if (lo.byteLength < bestBytes.byteLength) bestBytes = lo;
      if (lo.byteLength <= targetBytes) {
        let lowQ = 0.46;
        let highQ = 0.9;
        let best = lo;
        for (let iter = 0; iter < 6; iter++) {
          checkCancelled?.();
          const midQ = (lowQ + highQ) / 2;
          const cand = await canvasToJpegBytes(work, midQ);
          if (cand.byteLength <= targetBytes) {
            best = cand;
            lowQ = midQ;
          } else {
            highQ = midQ;
          }
          await yieldToMain();
        }
        return best;
      }
    } finally {
      if (temp) releaseCanvas(temp);
    }
    await yieldToMain();
  }

  return bestBytes!;
}

async function compressCanvasesToExactKbPdf(
  canvases: HTMLCanvasElement[],
  targetBytes: number,
  pageSize: 'A4' | 'Original',
  checkCancelled?: () => void
): Promise<Uint8Array> {
  // Keep crisp quality >= 0.48 first before scaling down so exam documents remain super readable!
  const scales = [1.0, 0.85, 0.72, 0.6, 0.48, 0.38, 0.3];
  let bestBytes: Uint8Array | null = null;

  for (let sIdx = 0; sIdx < scales.length; sIdx++) {
    checkCancelled?.();
    const scale = scales[sIdx];
    const isLast = sIdx === scales.length - 1;
    const minQ = isLast ? 0.24 : 0.48;
    const hi = await buildPdfFromCanvasesAtQuality(canvases, 0.9, scale, pageSize, checkCancelled);
    if (!bestBytes || hi.byteLength < bestBytes.byteLength) {
      bestBytes = hi;
    }
    if (hi.byteLength <= targetBytes) {
      return hi;
    }

    const lo = await buildPdfFromCanvasesAtQuality(canvases, minQ, scale, pageSize, checkCancelled);
    if (lo.byteLength < bestBytes.byteLength) {
      bestBytes = lo;
    }

    if (lo.byteLength <= targetBytes) {
      let lowQ = minQ;
      let highQ = 0.9;
      let bestFit = lo;
      for (let iter = 0; iter < 6; iter++) {
        checkCancelled?.();
        const midQ = (lowQ + highQ) / 2;
        const candidate = await buildPdfFromCanvasesAtQuality(canvases, midQ, scale, pageSize, checkCancelled);
        if (candidate.byteLength <= targetBytes) {
          bestFit = candidate;
          lowQ = midQ;
        } else {
          highQ = midQ;
        }
        await yieldToMain();
      }
      return bestFit;
    }
    await yieldToMain();
  }

  return bestBytes!;
}

function downscaleCanvasInPlaceCopy(src: HTMLCanvasElement, maxDim: number): HTMLCanvasElement {
  const curMax = Math.max(src.width, src.height);
  if (curMax <= maxDim) return src;
  const ratio = maxDim / curMax;
  const dst = document.createElement('canvas');
  dst.width = Math.max(180, Math.round(src.width * ratio));
  dst.height = Math.max(180, Math.round(src.height * ratio));
  const ctx = dst.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dst.width, dst.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, dst.width, dst.height);
  }
  releaseCanvas(src);
  return dst;
}

export async function runExamFormSmartPrepper(
  items: ExamPrepperItem[],
  options: ExamPrepperOptions,
  onProgress?: (pct: number, msg: string) => void
): Promise<ExamPrepperResult> {
  if (items.length === 0) throw new Error('Please upload at least one PDF or image.');
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const isMob = isLowMemoryMobileDevice();
    const rawTargetBytes = Math.max(15, Math.round(options.targetKb)) * 1024;
    // Safe 1.2% headroom so strict exam portals never reject rounding
    const safeTargetBytes = Math.max(Math.floor(rawTargetBytes * 0.985), rawTargetBytes - 640, 10240);
    const originalBytes = items.reduce((s, it) => s + it.file.size, 0);
    const customBase = (options.customFileName || '').trim().replace(/\.(pdf|zip|jpg|jpeg)$/i, '');
    const baseMaxDim = isMob ? 1200 : 1600;

    const prepItemCanvases = async (item: ExamPrepperItem, overrideMaxDim = baseMaxDim) => {
      const list = await renderItemToCanvases(
        item,
        overrideMaxDim,
        options.autoCropMargins,
        options.enhanceReadability,
        checkCancelled
      );
      for (const c of list) {
        checkCancelled();
        if (options.grayscale) applyGrayscaleToCanvas(c);
        applySmartPhotoClarity(c, options.enhanceReadability ? 'document' : 'auto', 0.22);
      }
      return list;
    };

    if (options.outputMode === 'combined-pdf') {
      const allCanvases: HTMLCanvasElement[] = [];
      const perItemPages: number[] = [];
      let firstPreview = '';
      const compactThreshold = isMob ? 18 : 40;
      const compactMaxDim = isMob ? 860 : 1120;

      try {
        for (let i = 0; i < items.length; i++) {
          checkCancelled();
          onProgress?.(
            Math.round(10 + (i / items.length) * 40),
            `Cleaning & cropping document ${i + 1}/${items.length}...`
          );
          const activeMaxDim = allCanvases.length >= compactThreshold ? compactMaxDim : baseMaxDim;
          const itemCanvases = await prepItemCanvases(items[i], activeMaxDim);
          if (!firstPreview && itemCanvases[0]) {
            firstPreview = itemCanvases[0].toDataURL('image/jpeg', 0.72);
          }
          perItemPages.push(itemCanvases.length);
          allCanvases.push(...itemCanvases);
          // If total accumulated pages crossed mobile/desktop safety threshold, compact earlier canvases to keep RAM bounded
          if (allCanvases.length >= compactThreshold) {
            for (let k = 0; k < allCanvases.length; k++) {
              allCanvases[k] = downscaleCanvasInPlaceCopy(allCanvases[k], compactMaxDim);
            }
          }
          await yieldToMain();
        }

        checkCancelled();
        onProgress?.(62, `Optimizing combined PDF cleanly under ${options.targetKb} KB...`);
        const pdfBytes = await compressCanvasesToExactKbPdf(
          allCanvases,
          safeTargetBytes,
          options.pageSize,
          checkCancelled
        );
        onProgress?.(98, 'Finalizing application packet...');

        const totalPages = allCanvases.length;
        const combinedBlob = uint8ArrayToBlob(pdfBytes, 'application/pdf');
        const reports: ExamPrepperFileReport[] = items.map((it, idx) => {
          const pages = perItemPages[idx] || 1;
          const estShare = Math.round((pdfBytes.byteLength * pages) / Math.max(1, totalPages));
          return {
            name: it.file.name,
            label: it.label,
            originalBytes: it.file.size,
            finalBytes: estShare,
            pages,
            withinLimit: pdfBytes.byteLength <= rawTargetBytes,
          };
        });

        return {
          blob: combinedBlob,
          fileName: `${customBase || `exam-form-ready-${options.targetKb}KB`}.pdf`,
          totalPages,
          finalBytes: pdfBytes.byteLength,
          originalBytes,
          targetBytes: rawTargetBytes,
          withinLimit: pdfBytes.byteLength <= rawTargetBytes,
          previewUrl: firstPreview || undefined,
          reports,
        };
      } finally {
        allCanvases.forEach(releaseCanvas);
      }
    }

    // Separate files mode -> ZIP (either separate PDFs or separate sharp JPGs)
    const JSZip = await getJSZip();
    const zip = new JSZip();
    const reports: ExamPrepperFileReport[] = [];
    let totalPages = 0;
    let firstPreview = '';
    const wantJpgs = options.outputMode === 'separate-jpg-zip';

    for (let i = 0; i < items.length; i++) {
      checkCancelled();
      const it = items[i];
      onProgress?.(
        Math.round(8 + (i / items.length) * 80),
        `Preparing ${it.label} (${i + 1}/${items.length}) under ${options.targetKb} KB...`
      );
      const canvases = await prepItemCanvases(it);
      try {
        const slug =
          it.label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'document';
        const itemPreview = canvases[0] ? canvases[0].toDataURL('image/jpeg', 0.72) : undefined;
        if (!firstPreview && itemPreview) firstPreview = itemPreview;

        if (wantJpgs) {
          for (let p = 0; p < canvases.length; p++) {
            checkCancelled();
            const jpgBytes = await compressCanvasToExactKbJpg(canvases[p], safeTargetBytes, checkCancelled);
            const suffix = canvases.length > 1 ? `-p${p + 1}` : '';
            const safeName = `${String(i + 1).padStart(2, '0')}_${slug}${suffix}.jpg`;
            const jpgBlob = uint8ArrayToBlob(jpgBytes, 'image/jpeg');
            zip.file(safeName, jpgBytes);
            totalPages += 1;
            reports.push({
              name: safeName,
              label: canvases.length > 1 ? `${it.label} (Page ${p + 1})` : it.label,
              originalBytes: Math.round(it.file.size / canvases.length),
              finalBytes: jpgBytes.byteLength,
              pages: 1,
              withinLimit: jpgBytes.byteLength <= rawTargetBytes,
              blob: jpgBlob,
              previewUrl: p === 0 ? itemPreview : canvases[p].toDataURL('image/jpeg', 0.7),
            });
          }
        } else {
          const pdfBytes = await compressCanvasesToExactKbPdf(
            canvases,
            safeTargetBytes,
            options.pageSize,
            checkCancelled
          );
          const safeName = `${String(i + 1).padStart(2, '0')}_${slug}.pdf`;
          const pdfBlob = uint8ArrayToBlob(pdfBytes, 'application/pdf');
          zip.file(safeName, pdfBytes);
          totalPages += canvases.length;
          reports.push({
            name: safeName,
            label: it.label,
            originalBytes: it.file.size,
            finalBytes: pdfBytes.byteLength,
            pages: canvases.length,
            withinLimit: pdfBytes.byteLength <= rawTargetBytes,
            blob: pdfBlob,
            previewUrl: itemPreview,
          });
        }
      } finally {
        canvases.forEach(releaseCanvas);
      }
      await yieldToMain();
    }

    checkCancelled();
    onProgress?.(94, 'Packaging exam documents ZIP...');
    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    return {
      blob: zipBlob,
      fileName: `${customBase || `exam-documents-${wantJpgs ? 'jpgs' : 'pdfs'}-${options.targetKb}KB`}.zip`,
      totalPages,
      finalBytes: zipBlob.size,
      originalBytes,
      targetBytes: rawTargetBytes,
      withinLimit: reports.every((r) => r.withinLimit),
      previewUrl: firstPreview || undefined,
      reports,
    };
  } finally {
    unregisterCancel();
  }
}

// ============================================================================
// 2. PDF CLUTTER & AD/WATERMARK STRIPPER
// ============================================================================

export interface ClutterZones {
  topPercent: number;
  bottomPercent: number;
  leftPercent: number;
  rightPercent: number;
}

export interface BlankPageCandidate {
  pageNumber: number;
  wordCount: number;
  inkPercent: number;
  reason: 'blank' | 'near-empty' | 'normal';
}

export interface ClutterScanResult {
  pageCount: number;
  scannedPagesCount?: number;
  scanTruncated?: boolean;
  previewDataUrl: string;
  previewPageNumber: number;
  previewWidth: number;
  previewHeight: number;
  candidates: BlankPageCandidate[];
  detectedBlankPages: number[];
}

let _cachedClutterPreviewFile: File | null = null;
let _cachedClutterPreviewHandle: { pdfDoc: any; cleanup: () => void } | null = null;

export function clearClutterPreviewCache(): void {
  if (_cachedClutterPreviewHandle) {
    const handle = _cachedClutterPreviewHandle;
    _cachedClutterPreviewHandle = null;
    _cachedClutterPreviewFile = null;
    void destroyPdfJsDoc(handle.pdfDoc).finally(() => handle.cleanup());
  } else {
    _cachedClutterPreviewFile = null;
  }
}

async function getOrOpenCachedClutterPdfDoc(file: File): Promise<{ pdfDoc: any; cleanup: () => void }> {
  if (_cachedClutterPreviewFile === file && _cachedClutterPreviewHandle) {
    return _cachedClutterPreviewHandle;
  }
  clearClutterPreviewCache();
  const handle = await openPdfJsDoc(file);
  _cachedClutterPreviewFile = file;
  _cachedClutterPreviewHandle = handle;
  return handle;
}

export async function renderClutterPreviewPage(
  file: File,
  pageNumber: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  const { pdfDoc } = await getOrOpenCachedClutterPdfDoc(file);
  const safePage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages || 1));
  const page = await pdfDoc.getPage(safePage);
  try {
    const vp1 = page.getViewport({ scale: 1 });
    const scale = clampCanvasScale(vp1.width, vp1.height, Math.min(1.5, 760 / Math.max(vp1.width, 1)));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const out = { dataUrl, width: canvas.width, height: canvas.height };
    releaseCanvas(canvas);
    return out;
  } finally {
    cleanupPdfJsPage(page);
  }
}

export async function scanPdfForClutterAndBlanks(
  file: File,
  nearEmptyWordThreshold = 5,
  onProgress?: (pct: number, msg: string) => void
): Promise<ClutterScanResult> {
  let cancelled = false;
  const unregister = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  try {
    checkCancelled();
    const { pdfDoc } = await getOrOpenCachedClutterPdfDoc(file);
    checkCancelled();
    const pageCount = pdfDoc.numPages || 1;
    const isMobile =
      typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    const maxScanPages = isMobile ? 160 : 350;
    const pagesToScan = Math.min(pageCount, maxScanPages);
    const scanTruncated = pageCount > pagesToScan;
    const candidates: BlankPageCandidate[] = [];
    let previewDataUrl = '';
    let previewWidth = 595;
    let previewHeight = 842;

    for (let p = 1; p <= pagesToScan; p++) {
      checkCancelled();
      onProgress?.(
        Math.round((p / pagesToScan) * 90),
        `Scanning page ${p}/${pagesToScan}${scanTruncated ? ` (of ${pageCount})` : ''} for blank/clutter...`
      );
      const page = await pdfDoc.getPage(p);
      try {
        const textContent = await page.getTextContent();
        const text = (textContent.items as Array<{ str?: string }>)
          .map((it) => it.str || '')
          .join(' ')
          .trim();
        const words = text ? text.split(/\s+/).filter(Boolean) : [];
        const wordCount = words.length;

        // Low-res thumbnail to check actual pixel ink density (handles scanned blank pages!)
        const vp1 = page.getViewport({ scale: 1 });
        const thumbScale = Math.min(0.4, 240 / Math.max(vp1.width, vp1.height));
        const vpThumb = page.getViewport({ scale: Math.max(0.15, thumbScale) });
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = Math.max(24, Math.round(vpThumb.width));
        thumbCanvas.height = Math.max(24, Math.round(vpThumb.height));
        const tCtx = thumbCanvas.getContext('2d', { willReadFrequently: true });
        let inkPercent = 0;

        if (tCtx) {
          tCtx.fillStyle = '#ffffff';
          tCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
          await page.render({ canvasContext: tCtx, viewport: vpThumb }).promise;
          const img = tCtx.getImageData(0, 0, thumbCanvas.width, thumbCanvas.height).data;
          let nonWhite = 0;
          const totalPx = thumbCanvas.width * thumbCanvas.height;
          for (let i = 0; i < img.length; i += 4) {
            const lum = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
            if (lum < 238) nonWhite++;
          }
          inkPercent = Number(((nonWhite / Math.max(1, totalPx)) * 100).toFixed(2));
        }
        releaseCanvas(thumbCanvas);

        let reason: BlankPageCandidate['reason'] = 'normal';
        if (wordCount === 0 && inkPercent < 0.35) {
          reason = 'blank';
        } else if (wordCount <= nearEmptyWordThreshold && inkPercent < 1.25) {
          reason = 'near-empty';
        }

        candidates.push({ pageNumber: p, wordCount, inkPercent, reason });

        if (p === 1) {
          const pScale = clampCanvasScale(vp1.width, vp1.height, Math.min(1.4, 720 / Math.max(vp1.width, 1)));
          const vpPrev = page.getViewport({ scale: pScale });
          const pCanvas = document.createElement('canvas');
          pCanvas.width = Math.max(1, Math.round(vpPrev.width));
          pCanvas.height = Math.max(1, Math.round(vpPrev.height));
          const pCtx = pCanvas.getContext('2d');
          if (pCtx) {
            pCtx.fillStyle = '#ffffff';
            pCtx.fillRect(0, 0, pCanvas.width, pCanvas.height);
            await page.render({ canvasContext: pCtx, viewport: vpPrev }).promise;
            previewDataUrl = pCanvas.toDataURL('image/jpeg', 0.85);
            previewWidth = pCanvas.width;
            previewHeight = pCanvas.height;
          }
          releaseCanvas(pCanvas);
        }
      } finally {
        cleanupPdfJsPage(page);
      }
      if (p % (isMobile ? 3 : 4) === 0) await yieldToMain();
    }

    return {
      pageCount,
      scannedPagesCount: pagesToScan,
      scanTruncated,
      previewDataUrl,
      previewPageNumber: 1,
      previewWidth,
      previewHeight,
      candidates,
      detectedBlankPages: candidates.filter((c) => c.reason !== 'normal').map((c) => c.pageNumber),
    };
  } finally {
    unregister();
  }
}

export interface ClutterStripResult {
  blob: Blob;
  fileName: string;
  originalPages: number;
  finalPages: number;
  removedPages: number[];
  cleanedZonesLabel: string[];
  affectedPagesCount: number;
  removedBlankBlob?: Blob;
  removedBlankFileName?: string;
}

export async function autoDetectRepeatedClutterZones(
  file: File
): Promise<{ suggestedZones: ClutterZones; headerDetected: boolean; footerDetected: boolean }> {
  const { pdfDoc } = await getOrOpenCachedClutterPdfDoc(file);
  const sampleCount = Math.min(pdfDoc.numPages || 1, 6);
  if (sampleCount < 2) {
    return {
      suggestedZones: { topPercent: 8, bottomPercent: 8, leftPercent: 0, rightPercent: 0 },
      headerDetected: false,
      footerDetected: false,
    };
  }

  const topLinesByPage: Array<Array<{ text: string; pctFromTop: number }>> = [];
  const botLinesByPage: Array<Array<{ text: string; pctFromBottom: number }>> = [];

  for (let p = 1; p <= sampleCount; p++) {
    const page = await pdfDoc.getPage(p);
    try {
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = tc.items as Array<{ str?: string; transform?: number[] }>;
      const tops: Array<{ text: string; pctFromTop: number }> = [];
      const bots: Array<{ text: string; pctFromBottom: number }> = [];

      for (const it of items) {
        const txt = (it.str || '').trim().replace(/\d+/g, '#').toLowerCase();
        if (txt.length < 3) continue;
        const y = it.transform?.[5] ?? vp.height * 0.5;
        const pctFromBottom = (y / Math.max(1, vp.height)) * 100;
        const pctFromTop = 100 - pctFromBottom;
        if (pctFromTop <= 18) tops.push({ text: txt, pctFromTop });
        if (pctFromBottom <= 18) bots.push({ text: txt, pctFromBottom });
      }
      topLinesByPage.push(tops);
      botLinesByPage.push(bots);
    } finally {
      cleanupPdfJsPage(page);
    }
  }

  const countRepeats = (lists: Array<Array<{ text: string; pct: number }>>) => {
    const freq = new Map<string, { count: number; maxPct: number }>();
    for (const pageItems of lists) {
      const seen = new Set<string>();
      for (const item of pageItems) {
        if (seen.has(item.text)) continue;
        seen.add(item.text);
        const cur = freq.get(item.text) || { count: 0, maxPct: 0 };
        cur.count += 1;
        cur.maxPct = Math.max(cur.maxPct, item.pct);
        freq.set(item.text, cur);
      }
    }
    let bestPct = 0;
    const minNeeded = Math.max(2, Math.ceil(sampleCount * 0.5));
    for (const [, v] of freq) {
      if (v.count >= minNeeded) {
        bestPct = Math.max(bestPct, v.maxPct);
      }
    }
    return bestPct;
  };

  const topHit = countRepeats(
    topLinesByPage.map((arr) => arr.map((x) => ({ text: x.text, pct: x.pctFromTop })))
  );
  const botHit = countRepeats(
    botLinesByPage.map((arr) => arr.map((x) => ({ text: x.text, pct: x.pctFromBottom })))
  );

  const topPercent = topHit > 0 ? Math.min(22, Math.max(5, Math.ceil(topHit + 2))) : 0;
  const bottomPercent = botHit > 0 ? Math.min(22, Math.max(5, Math.ceil(botHit + 2))) : 0;
  const anyDetected = topHit > 0 || botHit > 0;

  return {
    suggestedZones: {
      topPercent: anyDetected ? topPercent : 7,
      bottomPercent: anyDetected ? bottomPercent : 7,
      leftPercent: 0,
      rightPercent: 0,
    },
    headerDetected: topHit > 0,
    footerDetected: botHit > 0,
  };
}

export async function stripPdfClutterAndBlanks(
  file: File,
  zones: ClutterZones,
  pagesToRemove: number[],
  applyMode: 'mask-white' | 'crop-trim',
  onProgress?: (pct: number, msg: string) => void,
  zoneScopeOptions?: {
    scope?: 'all' | 'skip-first' | 'odd' | 'even' | 'custom';
    customRange?: string;
    outputFilename?: string;
  }
): Promise<ClutterStripResult> {
  let cancelled = false;
  const unregister = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  try {
    checkCancelled();
    onProgress?.(12, 'Preparing PDF document...');
    const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file, { onProgress });
    checkCancelled();

    if (readyFile.size > getHeavySmartPdfCap()) {
      const { stripPdfClutterDiskSlicedEngine } = await import(
        './heavyEngines/diskSliceMediumPdfTools'
      );
      const diskRes = await stripPdfClutterDiskSlicedEngine(
        readyFile,
        zones,
        pagesToRemove,
        applyMode,
        onProgress,
        zoneScopeOptions
      );
      const baseName = file.name.replace(/\.pdf$/i, '');
      const customName = zoneScopeOptions?.outputFilename?.trim();
      const finalFileName = customName
        ? customName.toLowerCase().endsWith('.pdf')
          ? customName
          : `${customName}.pdf`
        : `${baseName}-cleaned.pdf`;

      const cleanedZonesLabel: string[] = [];
      if (zones.topPercent > 0) cleanedZonesLabel.push(`Top ${zones.topPercent}%`);
      if (zones.bottomPercent > 0) cleanedZonesLabel.push(`Bottom ${zones.bottomPercent}%`);
      if (zones.leftPercent > 0) cleanedZonesLabel.push(`Left ${zones.leftPercent}%`);
      if (zones.rightPercent > 0) cleanedZonesLabel.push(`Right ${zones.rightPercent}%`);

      return {
        blob: diskRes.blob,
        fileName: finalFileName,
        originalPages: diskRes.originalPages,
        finalPages: diskRes.finalPages,
        removedPages: diskRes.removedPages,
        cleanedZonesLabel,
        affectedPagesCount: diskRes.affectedPagesCount,
        removedBlankBlob: diskRes.removedBlankBlob,
        removedBlankFileName: diskRes.removedBlankBlob ? `${baseName}-removed-pages.pdf` : undefined,
      };
    }

    const { PDFDocument, rgb } = await getPdfLib();
    onProgress?.(15, 'Loading PDF document...');
    const srcBytes = new Uint8Array(await readyFile.arrayBuffer());
    const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
    const totalPages = srcDoc.getPageCount();

    const removeSet = new Set(pagesToRemove);
    const keepIndices: number[] = [];
    const removedIndices: number[] = [];
    for (let i = 0; i < totalPages; i++) {
      if (!removeSet.has(i + 1)) keepIndices.push(i);
      else removedIndices.push(i);
    }
    if (keepIndices.length === 0) {
      throw new Error('At least one page must remain in the PDF.');
    }

    const scope = zoneScopeOptions?.scope || 'all';
    const customAllowed =
      scope === 'custom' && zoneScopeOptions?.customRange
        ? new Set(parsePageRangeList(zoneScopeOptions.customRange, totalPages))
        : null;

    const shouldCleanOriginalPage = (origPageNum: number): boolean => {
      if (scope === 'skip-first') return origPageNum > 1;
      if (scope === 'odd') return origPageNum % 2 === 1;
      if (scope === 'even') return origPageNum % 2 === 0;
      if (scope === 'custom' && customAllowed) return customAllowed.has(origPageNum);
      return true;
    };

    const outDoc = await PDFDocument.create();
    const copiedPages = await outDoc.copyPages(srcDoc, keepIndices);

    const hasZone =
      zones.topPercent > 0 ||
      zones.bottomPercent > 0 ||
      zones.leftPercent > 0 ||
      zones.rightPercent > 0;

    let affectedPagesCount = 0;

    for (let i = 0; i < copiedPages.length; i++) {
      checkCancelled();
      const page = copiedPages[i];
      const origPageNum = keepIndices[i] + 1;
      outDoc.addPage(page);

      if (hasZone && shouldCleanOriginalPage(origPageNum)) {
        affectedPagesCount++;
        const crop = page.getCropBox();
        const bx = crop.x;
        const by = crop.y;
        const bw = crop.width;
        const bh = crop.height;
        const rot = ((page.getRotation().angle % 360) + 360) % 360;

        let uTopPct = zones.topPercent;
        let uBotPct = zones.bottomPercent;
        let uLeftPct = zones.leftPercent;
        let uRightPct = zones.rightPercent;

        if (rot === 90) {
          uLeftPct = zones.topPercent;
          uRightPct = zones.bottomPercent;
          uBotPct = zones.leftPercent;
          uTopPct = zones.rightPercent;
        } else if (rot === 180) {
          uBotPct = zones.topPercent;
          uTopPct = zones.bottomPercent;
          uRightPct = zones.leftPercent;
          uLeftPct = zones.rightPercent;
        } else if (rot === 270) {
          uRightPct = zones.topPercent;
          uLeftPct = zones.bottomPercent;
          uTopPct = zones.leftPercent;
          uBotPct = zones.rightPercent;
        }

        const topH = (bh * uTopPct) / 100;
        const botH = (bh * uBotPct) / 100;
        const leftW = (bw * uLeftPct) / 100;
        const rightW = (bw * uRightPct) / 100;

        if (applyMode === 'crop-trim') {
          const newW = Math.max(40, bw - leftW - rightW);
          const newH = Math.max(40, bh - topH - botH);
          page.setCropBox(bx + leftW, by + botH, newW, newH);
          page.setMediaBox(bx + leftW, by + botH, newW, newH);
        } else {
          if (topH > 0) {
            page.drawRectangle({ x: bx, y: by + bh - topH, width: bw, height: topH, color: rgb(1, 1, 1) });
          }
          if (botH > 0) {
            page.drawRectangle({ x: bx, y: by, width: bw, height: botH, color: rgb(1, 1, 1) });
          }
          if (leftW > 0) {
            page.drawRectangle({ x: bx, y: by, width: leftW, height: bh, color: rgb(1, 1, 1) });
          }
          if (rightW > 0) {
            page.drawRectangle({ x: bx + bw - rightW, y: by, width: rightW, height: bh, color: rgb(1, 1, 1) });
          }
        }
      }

      if (i % 10 === 0) {
        onProgress?.(Math.round(30 + (i / copiedPages.length) * 55), `Cleaning page ${i + 1}/${copiedPages.length}...`);
        await yieldToMain();
      }
    }

    checkCancelled();
    onProgress?.(90, 'Saving cleaned PDF...');
    const outBytes = await outDoc.save({ useObjectStreams: true });
    const baseName = file.name.replace(/\.pdf$/i, '');
    const customName = zoneScopeOptions?.outputFilename?.trim();
    const finalFileName = customName
      ? (customName.toLowerCase().endsWith('.pdf') ? customName : `${customName}.pdf`)
      : `${baseName}-cleaned.pdf`;

    // Optional verification PDF containing removed blank/near-empty pages
    let removedBlankBlob: Blob | undefined;
    let removedBlankFileName: string | undefined;
    if (removedIndices.length > 0) {
      checkCancelled();
      const blankDoc = await PDFDocument.create();
      const blankCopied = await blankDoc.copyPages(srcDoc, removedIndices);
      blankCopied.forEach((p) => blankDoc.addPage(p));
      const blankBytes = await blankDoc.save({ useObjectStreams: true });
      removedBlankBlob = uint8ArrayToBlob(blankBytes, 'application/pdf');
      removedBlankFileName = `${baseName}-removed-pages.pdf`;
    }

    const cleanedZonesLabel: string[] = [];
    if (zones.topPercent > 0) cleanedZonesLabel.push(`Top ${zones.topPercent}%`);
    if (zones.bottomPercent > 0) cleanedZonesLabel.push(`Bottom ${zones.bottomPercent}%`);
    if (zones.leftPercent > 0) cleanedZonesLabel.push(`Left ${zones.leftPercent}%`);
    if (zones.rightPercent > 0) cleanedZonesLabel.push(`Right ${zones.rightPercent}%`);

    return {
      blob: uint8ArrayToBlob(outBytes, 'application/pdf'),
      fileName: finalFileName,
      originalPages: totalPages,
      finalPages: copiedPages.length,
      removedPages: Array.from(removeSet).sort((a, b) => a - b),
      cleanedZonesLabel,
      affectedPagesCount,
      removedBlankBlob,
      removedBlankFileName,
    };
  } finally {
    unregister();
  }
}

// ============================================================================
// 3. READING TIME, DENSITY & KEY-LINE HIGHLIGHTER
// ============================================================================

export interface PageDensityEntry {
  pageNumber: number;
  wordCount: number;
  charCount: number;
  imageOpsCount: number;
  densityScore: number; // 0..100
  category: 'text-heavy' | 'balanced' | 'visual-table' | 'light';
}

export interface KeyLineEntry {
  pageNumber: number;
  text: string;
  fontSize: number;
  kind: 'heading' | 'key-line';
}

export interface ReadingAnalysisResult {
  fileName: string;
  fileSize: number;
  pageCount: number;
  totalWords: number;
  totalChars: number;
  avgWordsPerPage: number;
  readingTimeMinutes: number;
  wpm: number;
  densityMap: PageDensityEntry[];
  keyLines: KeyLineEntry[];
}

export async function analyzePdfReadingMetrics(
  file: File,
  wpm = 220,
  onProgress?: (pct: number, msg: string) => void,
  pageRange?: string
): Promise<ReadingAnalysisResult> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const { pdfDoc, cleanup } = await openPdfJsDoc(file);
    try {
      const pageCount = pdfDoc.numPages || 1;
      const targetPages =
        pageRange && pageRange.trim() && pageRange.trim().toLowerCase() !== 'all'
          ? parsePageRangeList(pageRange, pageCount)
          : Array.from({ length: pageCount }, (_, i) => i + 1);
      const rawPages: Array<{
        pageNumber: number;
        words: number;
        chars: number;
        imageOpsCount: number;
        lines: Array<{ text: string; size: number; isBold: boolean }>;
      }> = [];
      const allFontSizes: number[] = [];

      for (let idx = 0; idx < targetPages.length; idx++) {
        checkCancelled();
        const p = targetPages[idx];
        onProgress?.(
          Math.round(((idx + 1) / targetPages.length) * 85),
          `Analyzing page ${p} (${idx + 1}/${targetPages.length})...`
        );
        const page = await pdfDoc.getPage(p);
        try {
          const textContent = await page.getTextContent();
          const items = textContent.items as Array<{
            str?: string;
            transform?: number[];
            fontName?: string;
          }>;

          // Group text items into visual lines by Y-coordinate
          const lineBuckets = new Map<number, { parts: string[]; maxSize: number; bold: boolean }>();
          let pageTextAll = '';

          for (const it of items) {
            const s = (it.str || '').trim();
            if (!s) continue;
            pageTextAll += s + ' ';
            const tr = it.transform || [12, 0, 0, 12, 0, 0];
            const fontSize = Math.round(Math.hypot(tr[0], tr[1]) || Math.abs(tr[3]) || 11);
            const yKey = Math.round((tr[5] || 0) / 5) * 5;
            const isBold = /bold|black|heavy|demi|semi/i.test(it.fontName || '');

            if (fontSize >= 6 && fontSize <= 72) {
              allFontSizes.push(fontSize);
            }

            const existing = lineBuckets.get(yKey);
            if (existing) {
              existing.parts.push(s);
              if (fontSize > existing.maxSize) existing.maxSize = fontSize;
              if (isBold) existing.bold = true;
            } else {
              lineBuckets.set(yKey, { parts: [s], maxSize: fontSize, bold: isBold });
            }
          }

          // Count image paint operators on page
          let imageOpsCount = 0;
          try {
            const ops = await page.getOperatorList();
            for (let k = 0; k < ops.fnArray.length; k++) {
              const fn = ops.fnArray[k];
              // OPS.paintImageXObject (85), OPS.paintInlineImageXObject (86), OPS.paintImageMaskXObject (87)
              if (fn === 85 || fn === 86 || fn === 87) imageOpsCount++;
            }
          } catch {
            imageOpsCount = 0;
          }

          const words = pageTextAll.trim() ? pageTextAll.trim().split(/\s+/).filter(Boolean).length : 0;
          const chars = pageTextAll.trim().length;

          const sortedLines = Array.from(lineBuckets.entries())
            .sort((a, b) => b[0] - a[0])
            .map(([, val]) => ({
              text: val.parts.join(' ').replace(/\s+/g, ' ').trim(),
              size: val.maxSize,
              isBold: val.bold,
            }))
            .filter((ln) => ln.text.length >= 4 && ln.text.length <= 160);

          rawPages.push({ pageNumber: p, words, chars, imageOpsCount, lines: sortedLines });
        } finally {
          cleanupPdfJsPage(page);
        }
        if (idx % 5 === 0) await yieldToMain();
      }

      checkCancelled();
      // Median body font size
      allFontSizes.sort((a, b) => a - b);
      const medianFont = allFontSizes.length > 0 ? allFontSizes[Math.floor(allFontSizes.length * 0.5)] : 11;
      const headingThreshold = Math.max(medianFont + 2, Math.round(medianFont * 1.18));

      const maxWords = Math.max(1, ...rawPages.map((r) => r.words));
      const totalWords = rawPages.reduce((s, r) => s + r.words, 0);
      const totalChars = rawPages.reduce((s, r) => s + r.chars, 0);

      const densityMap: PageDensityEntry[] = rawPages.map((r) => {
        const densityScore = Math.min(100, Math.round((r.words / maxWords) * 100));
        let category: PageDensityEntry['category'] = 'balanced';
        if (r.words < 35 && r.imageOpsCount === 0) category = 'light';
        else if (r.imageOpsCount >= 2 && r.words < 140) category = 'visual-table';
        else if (r.words >= 280 || densityScore >= 72) category = 'text-heavy';

        return {
          pageNumber: r.pageNumber,
          wordCount: r.words,
          charCount: r.chars,
          imageOpsCount: r.imageOpsCount,
          densityScore,
          category,
        };
      });

      const keyLines: KeyLineEntry[] = [];
      const seenTexts = new Set<string>();
      const headingPattern = /^(chapter|unit|section|part|module|appendix|\d+(\.\d+)*[.)]\s+[A-Za-z\u0900-\u097F])/i;

      for (const r of rawPages) {
        let pickedOnPage = 0;
        for (const ln of r.lines) {
          if (pickedOnPage >= 6) break;
          const clean = ln.text.trim();
          if (/^\d+$/.test(clean)) continue;
          const normKey = clean.toLowerCase();
          if (seenTexts.has(normKey)) continue;

          const isLargerFont = ln.size >= headingThreshold;
          const isNumberedHeading = headingPattern.test(clean) && clean.length <= 100;
          const isAllCapsHeading =
            clean.length >= 6 &&
            clean.length <= 70 &&
            /[A-Z]/.test(clean) &&
            clean === clean.toUpperCase() &&
            !/^\W+$/.test(clean);

          if (isLargerFont || isNumberedHeading || isAllCapsHeading || (ln.isBold && clean.length <= 90)) {
            seenTexts.add(normKey);
            keyLines.push({
              pageNumber: r.pageNumber,
              text: clean,
              fontSize: ln.size,
              kind: isLargerFont || isAllCapsHeading ? 'heading' : 'key-line',
            });
            pickedOnPage++;
          }
        }
      }

      onProgress?.(100, 'Analysis complete!');
      return {
        fileName: file.name,
        fileSize: file.size,
        pageCount,
        totalWords,
        totalChars,
        avgWordsPerPage: Math.round(totalWords / Math.max(1, pageCount)),
        readingTimeMinutes: Math.max(0.5, Number((totalWords / Math.max(60, wpm)).toFixed(1))),
        wpm,
        densityMap,
        keyLines: keyLines.slice(0, 120),
      };
    } finally {
      await destroyPdfJsDoc(pdfDoc);
      cleanup();
    }
  } finally {
    unregisterCancel();
  }
}

export async function exportReadingNotesPdf(analysis: ReadingAnalysisResult): Promise<Blob> {
  const needsUnicodeCanvas =
    hasNonWinAnsiUnicode(analysis.fileName) ||
    analysis.keyLines.some((kl) => hasNonWinAnsiUnicode(kl.text));

  if (needsUnicodeCanvas && typeof document !== 'undefined') {
    // Crisp 2x Canvas -> StreamingPdf14ImageBuilder path so Hindi / Devanagari / Unicode headings render 100% faithfully
    const cw = 1190;
    const ch = 1684;
    const marginX = 84;
    const maxW = cw - marginX * 2;
    const pdfBuilder = new StreamingPdf14ImageBuilder();

    const makeCanvasPage = () => {
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      return { canvas, ctx };
    };

    const flushPage = async (canvas: HTMLCanvasElement) => {
      try {
        const blob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.9);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        pdfBuilder.addJpegPage(bytes, cw, ch, 595.28, 841.89);
      } finally {
        releaseCanvas(canvas);
      }
    };

    let current = makeCanvasPage();
    let y = 96;

    current.ctx.fillStyle = '#173568';
    current.ctx.font = 'bold 34px "Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif';
    current.ctx.fillText('PDF Reading Time & Key-Lines Summary', marginX, y);
    y += 44;

    current.ctx.fillStyle = '#475569';
    current.ctx.font = '20px "Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif';
    const metaText = `File: ${analysis.fileName} | Pages: ${analysis.pageCount} | Words: ${analysis.totalWords} | Est. Time: ${analysis.readingTimeMinutes} min (${analysis.wpm} WPM)`;
    for (const ml of wrapCanvasLines(current.ctx, metaText, maxW)) {
      current.ctx.fillText(ml, marginX, y);
      y += 28;
    }
    y += 22;

    current.ctx.fillStyle = '#2463c5';
    current.ctx.font = 'bold 26px "Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif';
    current.ctx.fillText('Extracted Headings & Key Lines:', marginX, y);
    y += 38;

    for (const kl of analysis.keyLines) {
      const clean = kl.text.replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const isHeading = kl.kind === 'heading';
      current.ctx.font = `${isHeading ? 'bold ' : ''}21px "Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif`;
      const wrapped = wrapCanvasLines(current.ctx, `[Page ${kl.pageNumber}] ${clean}`, maxW - 12);
      if (y + wrapped.length * 32 > ch - 90) {
        await flushPage(current.canvas);
        current = makeCanvasPage();
        y = 96;
        current.ctx.font = `${isHeading ? 'bold ' : ''}21px "Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif`;
      }
      current.ctx.fillStyle = isHeading ? '#0f172a' : '#334155';
      for (const ln of wrapped) {
        current.ctx.fillText(ln, marginX + 8, y);
        y += 30;
      }
      y += 6;
    }

    await flushPage(current.canvas);
    return pdfBuilder.finish();
  }

  const { PDFDocument, StandardFonts, rgb } = await getPdfLib();
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const safeAscii = (s: string) =>
    s
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  let page = pdfDoc.addPage([595.28, 841.89]);
  let y = 795;

  const ensureSpace = (needed = 24) => {
    if (y < needed + 45) {
      page = pdfDoc.addPage([595.28, 841.89]);
      y = 795;
    }
  };

  page.drawText('PDF Reading Time & Key-Lines Summary', {
    x: 42,
    y,
    size: 16,
    font: bold,
    color: rgb(0.09, 0.21, 0.41),
  });
  y -= 24;

  page.drawText(
    `File: ${safeAscii(analysis.fileName)} | Pages: ${analysis.pageCount} | Words: ${analysis.totalWords} | Est. Time: ${analysis.readingTimeMinutes} min (${analysis.wpm} WPM)`,
    { x: 42, y, size: 9.5, font, color: rgb(0.32, 0.38, 0.46) }
  );
  y -= 26;

  page.drawText('Extracted Headings & Key Lines:', {
    x: 42,
    y,
    size: 12,
    font: bold,
    color: rgb(0.14, 0.39, 0.77),
  });
  y -= 18;

  for (const kl of analysis.keyLines) {
    ensureSpace(20);
    const cleaned = safeAscii(kl.text);
    if (!cleaned) continue;
    const line = `[Page ${kl.pageNumber}] ${cleaned.slice(0, 86)}`;
    page.drawText(line, {
      x: 46,
      y,
      size: kl.kind === 'heading' ? 10.5 : 9.5,
      font: kl.kind === 'heading' ? bold : font,
      color: rgb(0.1, 0.14, 0.22),
    });
    y -= 16;
  }

  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return uint8ArrayToBlob(bytes, 'application/pdf');
}

// ============================================================================
// 4. TWO-UP BOOKLET & DUPLEX PRINT SIMULATOR
// ============================================================================

export type PrintLayoutMode = 'booklet' | 'two-up' | 'four-up' | 'duplex-odd-even';

export interface BookletSheetGuide {
  sheetNumber: number;
  frontPages: Array<number | null>;
  backPages: Array<number | null>;
}

export interface PrintLayoutOptions {
  mode: PrintLayoutMode;
  paperSize: 'A4' | 'Letter';
  orientation: 'auto' | 'landscape' | 'portrait';
  marginMm: number;
  gutterMm: number;
  drawCutGuides: boolean;
  reverseBackSideForManualDuplex: boolean;
  pageRange?: string;
  rtlBinding?: boolean;
  stampSheetNumbers?: boolean;
  customFileName?: string;
}

export function computePrintSheetPlan(
  totalPages: number,
  mode: PrintLayoutMode,
  rtlBinding = false
): BookletSheetGuide[] {
  const safeTotal = Math.max(1, totalPages);
  const guides: BookletSheetGuide[] = [];

  if (mode === 'booklet') {
    const padded = Math.ceil(safeTotal / 4) * 4;
    const sheets = padded / 4;
    for (let s = 0; s < sheets; s++) {
      const fLeft = padded - s * 2;
      const fRight = s * 2 + 1;
      const bLeft = s * 2 + 2;
      const bRight = padded - s * 2 - 1;
      const fp = [fLeft <= safeTotal ? fLeft : null, fRight <= safeTotal ? fRight : null];
      const bp = [bLeft <= safeTotal ? bLeft : null, bRight <= safeTotal ? bRight : null];
      guides.push({
        sheetNumber: s + 1,
        frontPages: rtlBinding ? [fp[1], fp[0]] : fp,
        backPages: rtlBinding ? [bp[1], bp[0]] : bp,
      });
    }
    return guides;
  }

  if (mode === 'two-up') {
    const sheets = Math.ceil(safeTotal / 2);
    for (let s = 0; s < sheets; s++) {
      const p1 = s * 2 + 1;
      const p2 = s * 2 + 2;
      const fp = [p1 <= safeTotal ? p1 : null, p2 <= safeTotal ? p2 : null];
      guides.push({
        sheetNumber: s + 1,
        frontPages: rtlBinding ? [fp[1], fp[0]] : fp,
        backPages: [],
      });
    }
    return guides;
  }

  if (mode === 'four-up') {
    const sheets = Math.ceil(safeTotal / 4);
    for (let s = 0; s < sheets; s++) {
      const base = s * 4;
      guides.push({
        sheetNumber: s + 1,
        frontPages: [1, 2, 3, 4].map((o) => (base + o <= safeTotal ? base + o : null)),
        backPages: [],
      });
    }
    return guides;
  }

  // duplex-odd-even
  const sheets = Math.ceil(safeTotal / 2);
  for (let s = 0; s < sheets; s++) {
    const odd = s * 2 + 1;
    const even = s * 2 + 2;
    guides.push({
      sheetNumber: s + 1,
      frontPages: [odd <= safeTotal ? odd : null],
      backPages: [even <= safeTotal ? even : null],
    });
  }
  return guides;
}

export async function generateBookletOrDuplexPdf(
  file: File,
  options: PrintLayoutOptions,
  onProgress?: (pct: number, msg: string) => void
): Promise<{
  blob: Blob;
  fileName: string;
  outputPages: number;
  guide: BookletSheetGuide[];
  frontOnlyBlob?: Blob;
  backOnlyBlob?: Blob;
}> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    const { PDFDocument, StandardFonts, rgb } = await getPdfLib();
    checkCancelled();
    onProgress?.(10, 'Loading source PDF...');
    const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file, { onProgress });
    checkCancelled();
    const srcBytes = new Uint8Array(await readyFile.arrayBuffer());
    checkCancelled();
    const fullSrcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
    const rawTotal = fullSrcDoc.getPageCount();
    if (rawTotal <= 0) {
      throw new Error('This PDF contains no readable pages.');
    }

    // Optional page range filtering
    const selectedNums =
      options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
        ? parsePageRangeList(options.pageRange, rawTotal)
        : Array.from({ length: rawTotal }, (_, i) => i + 1);

    if (selectedNums.length === 0) {
      throw new Error(`No valid page numbers found in range (PDF has ${rawTotal} pages).`);
    }

    let srcDoc = fullSrcDoc;
    if (selectedNums.length < rawTotal) {
      srcDoc = await PDFDocument.create();
      const copied = await srcDoc.copyPages(
        fullSrcDoc,
        selectedNums.map((n) => n - 1)
      );
      copied.forEach((p) => srcDoc.addPage(p));
    }
    checkCancelled();

    const totalPages = srcDoc.getPageCount();
    const outDoc = await PDFDocument.create();
    const font = await outDoc.embedFont(StandardFonts.Helvetica);

    const ptPerMm = 2.83465;
    const marginPt = Math.max(0, options.marginMm) * ptPerMm;
    const gutterPt = Math.max(0, options.gutterMm) * ptPerMm;

    const baseW = options.paperSize === 'A4' ? 595.28 : 612;
    const baseH = options.paperSize === 'A4' ? 841.89 : 792;
    const wantLandscape =
      options.orientation === 'landscape' ||
      (options.orientation === 'auto' && (options.mode === 'booklet' || options.mode === 'two-up'));

    const sheetW = wantLandscape ? baseH : baseW;
    const sheetH = wantLandscape ? baseW : baseH;

    const guide = computePrintSheetPlan(totalPages, options.mode, !!options.rtlBinding);

    const embeddedCache = new Map<number, Awaited<ReturnType<typeof outDoc.embedPage>>>();
    const getEmbedded = async (pageNum: number | null) => {
      if (!pageNum || pageNum < 1 || pageNum > totalPages) return null;
      if (embeddedCache.has(pageNum)) return embeddedCache.get(pageNum)!;
      const emb = await outDoc.embedPage(srcDoc.getPage(pageNum - 1));
      embeddedCache.set(pageNum, emb);
      return emb;
    };

    const drawSlot = async (
      page: ReturnType<typeof outDoc.addPage>,
      pageNum: number | null,
      x: number,
      y: number,
      boxW: number,
      boxH: number
    ) => {
      const emb = await getEmbedded(pageNum);
      if (emb) {
        const scale = Math.min(boxW / emb.width, boxH / emb.height);
        const dw = emb.width * scale;
        const dh = emb.height * scale;
        page.drawPage(emb, {
          x: x + (boxW - dw) / 2,
          y: y + (boxH - dh) / 2,
          width: dw,
          height: dh,
        });
      }
      if (options.drawCutGuides) {
        page.drawRectangle({
          x,
          y,
          width: boxW,
          height: boxH,
          borderColor: rgb(0.75, 0.8, 0.86),
          borderWidth: 0.6,
        });
      }
    };

    const stampFooter = (page: ReturnType<typeof outDoc.addPage>, label: string) => {
      if (!options.stampSheetNumbers) return;
      page.drawText(label, {
        x: sheetW / 2 - label.length * 2.3,
        y: 6,
        size: 7.5,
        font,
        color: rgb(0.45, 0.52, 0.62),
      });
    };

    const frontOutIndices: number[] = [];
    const backOutIndices: number[] = [];

    if (options.mode === 'booklet') {
      const halfW = (sheetW - marginPt * 2 - gutterPt) / 2;
      const availH = sheetH - marginPt * 2;

      for (let i = 0; i < guide.length; i++) {
        checkCancelled();
        onProgress?.(Math.round(18 + (i / Math.max(1, guide.length)) * 66), `Building booklet sheet ${i + 1}/${guide.length}...`);
        const g = guide[i];
        // Front side
        const front = outDoc.addPage([sheetW, sheetH]);
        frontOutIndices.push(outDoc.getPageCount() - 1);
        await drawSlot(front, g.frontPages[0], marginPt, marginPt, halfW, availH);
        await drawSlot(front, g.frontPages[1], marginPt + halfW + gutterPt, marginPt, halfW, availH);
        if (options.drawCutGuides) {
          front.drawLine({
            start: { x: sheetW / 2, y: 12 },
            end: { x: sheetW / 2, y: sheetH - 12 },
            thickness: 0.5,
            color: rgb(0.6, 0.68, 0.78),
            dashArray: [4, 4],
          });
        }
        stampFooter(front, `Sheet ${g.sheetNumber} • Front`);

        // Back side
        const back = outDoc.addPage([sheetW, sheetH]);
        backOutIndices.push(outDoc.getPageCount() - 1);
        await drawSlot(back, g.backPages[0], marginPt, marginPt, halfW, availH);
        await drawSlot(back, g.backPages[1], marginPt + halfW + gutterPt, marginPt, halfW, availH);
        if (options.drawCutGuides) {
          back.drawLine({
            start: { x: sheetW / 2, y: 12 },
            end: { x: sheetW / 2, y: sheetH - 12 },
            thickness: 0.5,
            color: rgb(0.6, 0.68, 0.78),
            dashArray: [4, 4],
          });
        }
        stampFooter(back, `Sheet ${g.sheetNumber} • Back`);
        await yieldToMain();
      }
    } else if (options.mode === 'two-up') {
      const halfW = (sheetW - marginPt * 2 - gutterPt) / 2;
      const availH = sheetH - marginPt * 2;
      for (let i = 0; i < guide.length; i++) {
        checkCancelled();
        onProgress?.(Math.round(18 + (i / Math.max(1, guide.length)) * 66), `Building 2-Up sheet ${i + 1}/${guide.length}...`);
        const p = outDoc.addPage([sheetW, sheetH]);
        await drawSlot(p, guide[i].frontPages[0], marginPt, marginPt, halfW, availH);
        await drawSlot(p, guide[i].frontPages[1], marginPt + halfW + gutterPt, marginPt, halfW, availH);
        stampFooter(p, `2-Up Sheet ${i + 1}`);
        if (i % 3 === 0) await yieldToMain();
      }
    } else if (options.mode === 'four-up') {
      const cellW = (sheetW - marginPt * 2 - gutterPt) / 2;
      const cellH = (sheetH - marginPt * 2 - gutterPt) / 2;
      for (let i = 0; i < guide.length; i++) {
        checkCancelled();
        onProgress?.(Math.round(18 + (i / Math.max(1, guide.length)) * 66), `Building 4-Up sheet ${i + 1}/${guide.length}...`);
        const p = outDoc.addPage([sheetW, sheetH]);
        const fp = guide[i].frontPages;
        await drawSlot(p, fp[0], marginPt, marginPt + cellH + gutterPt, cellW, cellH);
        await drawSlot(p, fp[1], marginPt + cellW + gutterPt, marginPt + cellH + gutterPt, cellW, cellH);
        await drawSlot(p, fp[2], marginPt, marginPt, cellW, cellH);
        await drawSlot(p, fp[3], marginPt + cellW + gutterPt, marginPt, cellW, cellH);
        stampFooter(p, `4-Up Sheet ${i + 1}`);
        if (i % 3 === 0) await yieldToMain();
      }
    } else {
      // 1-Up Duplex Odd-Even: emit all front (odd) pages first, then all back (even) pages (optionally reversed)
      const availW = sheetW - marginPt * 2 - gutterPt;
      const availH = sheetH - marginPt * 2;
      const oddList = guide.map((g) => g.frontPages[0]).filter((n): n is number => n !== null);
      let evenList = guide.map((g) => g.backPages[0]);
      if (options.reverseBackSideForManualDuplex) {
        evenList = [...evenList].reverse();
      }
      const totalSteps = Math.max(1, oddList.length + evenList.length);
      let doneSteps = 0;

      for (let i = 0; i < oddList.length; i++) {
        checkCancelled();
        doneSteps++;
        onProgress?.(Math.round(18 + (doneSteps / totalSteps) * 66), `Building front side ${i + 1}/${oddList.length}...`);
        const p = outDoc.addPage([sheetW, sheetH]);
        frontOutIndices.push(outDoc.getPageCount() - 1);
        await drawSlot(p, oddList[i], marginPt + gutterPt, marginPt, availW, availH);
        stampFooter(p, `Front Side • Page ${selectedNums[(oddList[i] || 1) - 1] ?? oddList[i]}`);
        if (i % 4 === 0) await yieldToMain();
      }
      for (let i = 0; i < evenList.length; i++) {
        checkCancelled();
        doneSteps++;
        onProgress?.(Math.round(18 + (doneSteps / totalSteps) * 66), `Building back side ${i + 1}/${evenList.length}...`);
        const p = outDoc.addPage([sheetW, sheetH]);
        backOutIndices.push(outDoc.getPageCount() - 1);
        await drawSlot(p, evenList[i], marginPt, marginPt, availW, availH);
        const mappedBack = evenList[i] ? (selectedNums[evenList[i]! - 1] ?? evenList[i]) : null;
        stampFooter(p, `Back Side • ${mappedBack ? `Page ${mappedBack}` : 'Blank'}`);
        if (i % 4 === 0) await yieldToMain();
      }
    }

    checkCancelled();
    onProgress?.(88, 'Saving print-ready PDF...');
    const bytes = await outDoc.save({ useObjectStreams: true });
    let frontOnlyBlob: Blob | undefined;
    let backOnlyBlob: Blob | undefined;

    if (frontOutIndices.length > 0 && backOutIndices.length > 0) {
      checkCancelled();
      onProgress?.(94, 'Preparing separate Front & Back duplex stacks...');
      const frontDoc = await PDFDocument.create();
      const backDoc = await PDFDocument.create();
      const savedDoc = await PDFDocument.load(bytes);
      const fPages = await frontDoc.copyPages(savedDoc, frontOutIndices);
      fPages.forEach((p) => frontDoc.addPage(p));
      const orderedBack =
        options.reverseBackSideForManualDuplex && options.mode === 'booklet'
          ? [...backOutIndices].reverse()
          : backOutIndices;
      const bPages = await backDoc.copyPages(savedDoc, orderedBack);
      bPages.forEach((p) => backDoc.addPage(p));
      frontOnlyBlob = uint8ArrayToBlob(await frontDoc.save({ useObjectStreams: true }), 'application/pdf');
      backOnlyBlob = uint8ArrayToBlob(await backDoc.save({ useObjectStreams: true }), 'application/pdf');
    }

    const baseName = file.name.replace(/\.pdf$/i, '');
    const customClean = (options.customFileName || '').trim().replace(/\.pdf$/i, '');
    const finalName = customClean ? `${customClean}.pdf` : `${baseName}-${options.mode}.pdf`;

    onProgress?.(100, 'Print-ready PDF completed!');
    return {
      blob: uint8ArrayToBlob(bytes, 'application/pdf'),
      fileName: finalName,
      outputPages: outDoc.getPageCount(),
      guide,
      frontOnlyBlob,
      backOnlyBlob,
    };
  } finally {
    unregisterCancel();
  }
}

// ============================================================================
// 5. ZERO-TRACE PRIVACY SANITIZER
// ============================================================================

export interface PdfPrivacyInspection {
  pageCount: number;
  fileSize: number;
  metadata: {
    title: string;
    author: string;
    subject: string;
    creator: string;
    producer: string;
    keywords: string;
    creationDate: string;
    modificationDate: string;
  };
  annotationsCount: number;
  formFieldsCount: number;
  hasXmpMetadata: boolean;
  hasOpenActionOrJs: boolean;
  hasOutlines: boolean;
}

export interface PrivacySanitizeOptions {
  stripMetadata: boolean;
  stripAnnotations: boolean;
  stripFormFields: boolean;
  stripHiddenActionsAndXmp: boolean;
  rasterizeZeroTrace?: boolean;
  customTitle?: string;
  customAuthor?: string;
  outputFilename?: string;
}

export interface PrivacySanitizeResult {
  blob: Blob;
  fileName: string;
  before: PdfPrivacyInspection;
  after: PdfPrivacyInspection;
  removedItems: string[];
  beforeSha256: string;
  afterSha256: string;
}

async function inspectPdfPrivacyBytes(bytes: Uint8Array): Promise<PdfPrivacyInspection> {
  const { PDFDocument, PDFName, PDFArray } = await getPdfLib();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pageCount = doc.getPageCount();

  let annotationsCount = 0;
  for (let i = 0; i < pageCount; i++) {
    const page = doc.getPage(i);
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (annots instanceof PDFArray) {
      annotationsCount += annots.size();
    }
  }

  let formFieldsCount = 0;
  try {
    formFieldsCount = doc.getForm().getFields().length;
  } catch {
    formFieldsCount = 0;
  }

  const catalog = doc.catalog;
  const hasXmpMetadata = catalog.has(PDFName.of('Metadata'));
  const hasOpenActionOrJs =
    catalog.has(PDFName.of('OpenAction')) ||
    catalog.has(PDFName.of('AA')) ||
    catalog.has(PDFName.of('Names'));
  const hasOutlines = catalog.has(PDFName.of('Outlines'));

  const fmtDate = (d: Date | undefined) => {
    if (!d || Number.isNaN(d.getTime())) return '';
    return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  };

  return {
    pageCount,
    fileSize: bytes.byteLength,
    metadata: {
      title: doc.getTitle() || '',
      author: doc.getAuthor() || '',
      subject: doc.getSubject() || '',
      creator: doc.getCreator() || '',
      producer: doc.getProducer() || '',
      keywords: doc.getKeywords() || '',
      creationDate: fmtDate(doc.getCreationDate()),
      modificationDate: fmtDate(doc.getModificationDate()),
    },
    annotationsCount,
    formFieldsCount,
    hasXmpMetadata,
    hasOpenActionOrJs,
    hasOutlines,
  };
}

export async function inspectPdfPrivacy(file: File): Promise<PdfPrivacyInspection> {
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file, { throwOnPasswordRequired: false });
  if (readyFile.size > getHeavySmartPdfCap()) {
    try {
      const { inspectPdfPrivacyDiskSliced } = await import('./heavyEngines/diskSliceMediumPdfTools');
      return await inspectPdfPrivacyDiskSliced(readyFile);
    } catch {
      // Fallback: zero-RAM PDF.js Range-Transport metadata inspection
      const pdfjsLib = await getPdfJs();
      const { pdf, cleanup } = await openPdfJsDocumentFromFile(pdfjsLib, readyFile);
      try {
        const meta = await pdf.getMetadata().catch(() => ({ info: {}, metadata: null }));
        const info = (meta?.info || {}) as Record<string, unknown>;
        const outline = await pdf.getOutline().catch(() => null);
        const jsActions = await pdf.getJSActions().catch(() => null);
        return {
          pageCount: pdf.numPages || 0,
          fileSize: readyFile.size,
          metadata: {
            title: String(info.Title || ''),
            author: String(info.Author || ''),
            subject: String(info.Subject || ''),
            creator: String(info.Creator || ''),
            producer: String(info.Producer || ''),
            keywords: String(info.Keywords || ''),
            creationDate: String(info.CreationDate || ''),
            modificationDate: String(info.ModDate || ''),
          },
          annotationsCount: 0,
          formFieldsCount: info.IsAcroFormPresent ? 1 : 0,
          hasXmpMetadata: Boolean(meta?.metadata),
          hasOpenActionOrJs: Boolean(jsActions && Object.keys(jsActions).length > 0),
          hasOutlines: Boolean(outline && outline.length > 0),
        };
      } finally {
        await destroyPdfJsDoc(pdf);
        await cleanup();
      }
    }
  }
  const bytes = new Uint8Array(await readyFile.arrayBuffer());
  return inspectPdfPrivacyBytes(bytes);
}

export async function sanitizePdfZeroTrace(
  file: File,
  options: PrivacySanitizeOptions,
  onProgress?: (pct: number, msg: string) => void
): Promise<PrivacySanitizeResult> {
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
  onProgress?.(12, 'Inspecting hidden metadata & layers...');
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(file, { onProgress });
  checkCancelled();

  const removedItems: string[] = [];
  const baseName = file.name.replace(/\.pdf$/i, '');
  const customOut = (options.outputFilename || '').trim();
  const outFileName = customOut
    ? customOut.toLowerCase().endsWith('.pdf')
      ? customOut
      : `${customOut}.pdf`
    : `${baseName}-sanitized.pdf`;

  const isHeavyFile = readyFile.size > getHeavySmartPdfCap();
  if (isHeavyFile) {
    const beforeSha256 = await computeFastBlobSha256Hex(readyFile);
    const before = await inspectPdfPrivacy(readyFile);
    checkCancelled();

    if (options.rasterizeZeroTrace) {
      const { pdfDoc, cleanup } = await openPdfJsDoc(readyFile);
      const opfsBuilder = new OpfsStreamingPdf14ImageBuilder(readyFile.size);
      const mobile = isLowMemoryMobileDevice();
      const targetScale = mobile ? 1.5 : 2.0;
      const maxDim = mobile ? 2000 : 2600;
      const maxPixels = mobile ? 3_800_000 : 8_000_000;
      const jpgQuality = mobile ? 0.85 : 0.9;
      let total = 1;
      try {
        total = pdfDoc.numPages || 1;
        for (let p = 1; p <= total; p++) {
          checkCancelled();
          onProgress?.(
            Math.round(18 + (p / total) * 68),
            `Rebuilding zero-trace visual layer for page ${p}/${total}...`
          );
          const page = await pdfDoc.getPage(p);
          try {
            const vp1 = page.getViewport({ scale: 1 });
            const safeScale = clampCanvasScale(vp1.width, vp1.height, targetScale, maxDim, maxPixels);
            const vp = page.getViewport({ scale: safeScale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
            }
            const pixelW = canvas.width;
            const pixelH = canvas.height;
            const jpgBytes = await canvasToJpegBytes(canvas, jpgQuality);
            releaseCanvas(canvas);
            await opfsBuilder.addJpegPage(jpgBytes, pixelW, pixelH, vp1.width, vp1.height);
          } finally {
            cleanupPdfJsPage(page);
          }
          if (p % 2 === 0) await yieldToMain();
        }
        checkCancelled();
        onProgress?.(90, 'Finalizing Zero-Trace OPFS PDF container...');
        const customTitle = (options.customTitle || '').trim();
        const outBlob = await opfsBuilder.finish(customTitle || undefined);

        removedItems.push(
          'Ultra Zero-Trace OPFS visual rebuild: all hidden text layers, incremental edits, annotations, forms & scripts physically stripped'
        );
        const filledMeta = Object.entries(before.metadata)
          .filter(([, v]) => Boolean(v))
          .map(([k]) => k);
        if (filledMeta.length > 0) {
          removedItems.push(`Cleared PDF Info fields: ${filledMeta.join(', ')}`);
        }
        if (customTitle) {
          removedItems.push('Applied clean custom public Title replacement');
        }

        const afterSha256 = await computeFastBlobSha256Hex(outBlob);
        const after: PdfPrivacyInspection = {
          pageCount: total,
          fileSize: outBlob.size,
          metadata: {
            title: customTitle,
            author: '',
            subject: '',
            creator: customTitle ? 'Smart PDF Studio' : '',
            producer: '',
            keywords: '',
            creationDate: '',
            modificationDate: '',
          },
          annotationsCount: 0,
          formFieldsCount: 0,
          hasXmpMetadata: false,
          hasOpenActionOrJs: false,
          hasOutlines: false,
        };

        return {
          blob: outBlob,
          fileName: outFileName,
          before,
          after,
          removedItems,
          beforeSha256,
          afterSha256,
        };
      } catch (err) {
        await opfsBuilder.abort();
        throw err;
      } finally {
        await destroyPdfJsDoc(pdfDoc);
        cleanup();
      }
    }

    const { sanitizePdfPrivacyDiskSlicedEngine } = await import(
      './heavyEngines/diskSliceMediumPdfTools'
    );
    const diskRes = await sanitizePdfPrivacyDiskSlicedEngine(readyFile, options, before, onProgress);
    const afterSha256 = await computeFastBlobSha256Hex(diskRes.blob);
    return {
      blob: diskRes.blob,
      fileName: outFileName,
      before,
      after: diskRes.after,
      removedItems: diskRes.removedItems,
      beforeSha256,
      afterSha256,
    };
  }

  const { PDFDocument, PDFName } = await getPdfLib();
  const srcBytes = new Uint8Array(await readyFile.arrayBuffer());
  const beforeSha256 = await computeSha256Hex(srcBytes);
  const before = await inspectPdfPrivacyBytes(srcBytes);
  checkCancelled();

  if (options.rasterizeZeroTrace) {
    // Ultra Zero-Trace: streams every page as clean RGB pixels via StreamingPdf14ImageBuilder (constant ~30 MB RAM!)
    const { pdfDoc, cleanup } = await openPdfJsDoc(readyFile);
    const pdfBuilder = new StreamingPdf14ImageBuilder();
    const mobile = isLowMemoryMobileDevice();
    const targetScale = mobile ? 1.5 : 2.0;
    const maxDim = mobile ? 2000 : 2600;
    const maxPixels = mobile ? 3_800_000 : 8_000_000;
    const jpgQuality = mobile ? 0.85 : 0.9;
    let total = 1;
    try {
      total = pdfDoc.numPages || 1;
      for (let p = 1; p <= total; p++) {
        checkCancelled();
        onProgress?.(
          Math.round(18 + (p / total) * 68),
          `Rebuilding zero-trace visual layer for page ${p}/${total}...`
        );
        const page = await pdfDoc.getPage(p);
        try {
          const vp1 = page.getViewport({ scale: 1 });
          const safeScale = clampCanvasScale(vp1.width, vp1.height, targetScale, maxDim, maxPixels);
          const vp = page.getViewport({ scale: safeScale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
          }
          const pixelW = canvas.width;
          const pixelH = canvas.height;
          const jpgBytes = await canvasToJpegBytes(canvas, jpgQuality);
          releaseCanvas(canvas);
          pdfBuilder.addJpegPage(jpgBytes, pixelW, pixelH, vp1.width, vp1.height);
        } finally {
          cleanupPdfJsPage(page);
        }
        if (p % 2 === 0) await yieldToMain();
      }
    } finally {
      await destroyPdfJsDoc(pdfDoc);
      cleanup();
    }

    checkCancelled();
    onProgress?.(90, 'Finalizing Zero-Trace PDF container...');
    const customTitle = (options.customTitle || '').trim();
    const outBlob = pdfBuilder.finish(customTitle || undefined);
    removedItems.push(
      'Ultra Zero-Trace visual rebuild: all hidden text layers, incremental edits, annotations, forms & scripts physically stripped'
    );
    const filledMeta = Object.entries(before.metadata)
      .filter(([, v]) => Boolean(v))
      .map(([k]) => k);
    if (filledMeta.length > 0) {
      removedItems.push(`Cleared PDF Info fields: ${filledMeta.join(', ')}`);
    }
    if (customTitle) {
      removedItems.push('Applied clean custom public Title replacement');
    }

    let afterSha256: string;
    let after: PdfPrivacyInspection;
    if (outBlob.size <= 35 * 1024 * 1024) {
      const outBytes = new Uint8Array(await outBlob.arrayBuffer());
      afterSha256 = await computeSha256Hex(outBytes);
      after = await inspectPdfPrivacyBytes(outBytes);
    } else {
      const headSlice = new Uint8Array(await outBlob.slice(0, Math.min(outBlob.size, 2 * 1024 * 1024)).arrayBuffer());
      afterSha256 = await computeSha256Hex(headSlice);
      after = {
        pageCount: total,
        fileSize: outBlob.size,
        metadata: {
          title: customTitle,
          author: '',
          subject: '',
          creator: customTitle ? 'Smart PDF Studio' : '',
          producer: '',
          keywords: '',
          creationDate: '',
          modificationDate: '',
        },
        annotationsCount: 0,
        formFieldsCount: 0,
        hasXmpMetadata: false,
        hasOpenActionOrJs: false,
        hasOutlines: false,
      };
    }

    return {
      blob: outBlob,
      fileName: outFileName,
      before,
      after,
      removedItems,
      beforeSha256,
      afterSha256,
    };
  }

  const cleanDoc = await PDFDocument.create();
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true, updateMetadata: false });
  checkCancelled();

  if (options.stripFormFields && before.formFieldsCount > 0) {
    try {
      srcDoc.getForm().flatten();
      removedItems.push(`${before.formFieldsCount} interactive/hidden form fields flattened`);
    } catch {
      // Fallback: remove AcroForm dictionary cleanly on output
    }
  }

  onProgress?.(45, 'Rebuilding clean PDF container...');
  const pageIndices = Array.from({ length: srcDoc.getPageCount() }, (_, i) => i);
  const copiedPages = await cleanDoc.copyPages(srcDoc, pageIndices);
  checkCancelled();

  for (let i = 0; i < copiedPages.length; i++) {
    if (i % 25 === 0) {
      checkCancelled();
      if (i > 0) await yieldToMain();
    }
    const page = copiedPages[i];
    if (options.stripAnnotations) {
      page.node.delete(PDFName.of('Annots'));
    }
    if (options.stripHiddenActionsAndXmp) {
      page.node.delete(PDFName.of('AA'));
      page.node.delete(PDFName.of('Metadata'));
      page.node.delete(PDFName.of('PieceInfo'));
    }
    cleanDoc.addPage(page);
  }

  if (options.stripAnnotations && before.annotationsCount > 0) {
    removedItems.push(`${before.annotationsCount} annotations, comments & link overlays removed`);
  }

  if (options.stripHiddenActionsAndXmp) {
    cleanDoc.catalog.delete(PDFName.of('Metadata'));
    cleanDoc.catalog.delete(PDFName.of('OpenAction'));
    cleanDoc.catalog.delete(PDFName.of('AA'));
    cleanDoc.catalog.delete(PDFName.of('Names'));
    cleanDoc.catalog.delete(PDFName.of('PieceInfo'));
    cleanDoc.catalog.delete(PDFName.of('Outlines'));
    if (options.stripFormFields) {
      cleanDoc.catalog.delete(PDFName.of('AcroForm'));
    }
    if (before.hasXmpMetadata) removedItems.push('Embedded XMP XML metadata stream scrubbed');
    if (before.hasOpenActionOrJs) removedItems.push('Hidden OpenAction / JavaScript / Name trees removed');
    if (before.hasOutlines) removedItems.push('Document outline/bookmark metadata scrubbed');
  }

  if (options.stripMetadata) {
    cleanDoc.setTitle((options.customTitle || '').trim());
    cleanDoc.setAuthor((options.customAuthor || '').trim());
    cleanDoc.setSubject('');
    cleanDoc.setCreator('');
    cleanDoc.setProducer('');
    cleanDoc.setKeywords([]);
    cleanDoc.setCreationDate(new Date(0));
    cleanDoc.setModificationDate(new Date(0));

    const filledMeta = Object.entries(before.metadata)
      .filter(([, v]) => Boolean(v))
      .map(([k]) => k);
    if (filledMeta.length > 0) {
      removedItems.push(`Cleared PDF Info fields: ${filledMeta.join(', ')}`);
    }
    if ((options.customTitle || '').trim() || (options.customAuthor || '').trim()) {
      removedItems.push('Applied clean custom public Title/Author replacement');
    }
  } else {
    if (before.metadata.title) cleanDoc.setTitle(before.metadata.title);
    if (before.metadata.author) cleanDoc.setAuthor(before.metadata.author);
    if (before.metadata.subject) cleanDoc.setSubject(before.metadata.subject);
  }

  checkCancelled();
  onProgress?.(88, 'Verifying Zero-Trace output...');
  const outBytes = await cleanDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
  const afterSha256 = await computeSha256Hex(outBytes);
  const after = await inspectPdfPrivacyBytes(outBytes);

  return {
    blob: uint8ArrayToBlob(outBytes, 'application/pdf'),
    fileName: outFileName,
    before,
    after,
    removedItems: removedItems.length > 0 ? removedItems : ['PDF container rebuilt cleanly with zero hidden traces'],
    beforeSha256,
    afterSha256,
  };
  } finally {
    unregisterCancel();
  }
}

// ============================================================================
// 6. SIDE-BY-SIDE "SPOT THE DIFFERENCE" PDF COMPARATOR
// ============================================================================

export interface SpotDiffPageResult {
  pageNumber: number;
  hasChange: boolean;
  changePercent: number;
  status: 'identical' | 'modified' | 'added-in-b' | 'removed-from-a';
  oldPreviewUrl: string | null;
  newPreviewUrl: string | null;
  diffHighlightUrl: string | null;
  textSummary: string;
}

export interface SpotDiffComparisonResult {
  fileAName: string;
  fileBName: string;
  pagesA: number;
  pagesB: number;
  totalCompared: number;
  changedPagesCount: number;
  pages: SpotDiffPageResult[];
}

export async function runSpotTheDifferencePdfs(
  fileA: File,
  fileB: File,
  sensitivity: 'strict' | 'normal' | 'relaxed' = 'normal',
  onProgress?: (pct: number, msg: string) => void,
  extraOptions?: {
    pageRange?: string;
    highlightColor?: 'crimson' | 'blue' | 'amber';
    ignoreWhitespaceCase?: boolean;
  }
): Promise<SpotDiffComparisonResult> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    checkCancelled();
    const isMob = isLowMemoryMobileDevice();
    const docAWrap = await openPdfJsDoc(fileA);
    const docBWrap = await openPdfJsDoc(fileB);

    const colorTol = sensitivity === 'strict' ? 14 : sensitivity === 'relaxed' ? 42 : 24;
    const hiColor =
      extraOptions?.highlightColor === 'blue'
        ? [37, 99, 235]
        : extraOptions?.highlightColor === 'amber'
        ? [217, 119, 6]
        : [239, 48, 84];

    try {
      const pagesA = docAWrap.pdfDoc.numPages || 1;
      const pagesB = docBWrap.pdfDoc.numPages || 1;
      const totalCompared = Math.max(pagesA, pagesB);
      const rawPagesToCheck =
        extraOptions?.pageRange &&
        extraOptions.pageRange.trim() &&
        extraOptions.pageRange.trim().toLowerCase() !== 'all'
          ? parsePageRangeList(extraOptions.pageRange, totalCompared)
          : Array.from({ length: totalCompared }, (_, i) => i + 1);

      // Guard visual preview heap memory (3 JPEGs per page): cap safely on mobile & desktop
      const maxVisualPages = isMob ? 30 : 90;
      const pagesToCheck = rawPagesToCheck.slice(0, maxVisualPages);
      const previewTargetW = isMob ? 500 : 660;
      const previewJpegQ = isMob ? 0.72 : 0.8;
      const pages: SpotDiffPageResult[] = [];

      const renderPageCanvas = async (
        doc: typeof docAWrap.pdfDoc,
        pageNum: number
      ): Promise<{ canvas: HTMLCanvasElement; text: string }> => {
        checkCancelled();
        const page = await doc.getPage(pageNum);
        try {
          const vp1 = page.getViewport({ scale: 1 });
          const scale = clampCanvasScale(
            vp1.width,
            vp1.height,
            Math.min(1.2, previewTargetW / Math.max(vp1.width, 1))
          );
          const vp = page.getViewport({ scale });
          const safeDims = clampCanvasDimensions(vp.width, vp.height, {
            maxSide: previewTargetW + 240,
            maxPixels: isMob ? 1_200_000 : 2_400_000,
          });
          const canvas = document.createElement('canvas');
          canvas.width = safeDims.width;
          canvas.height = safeDims.height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            const sx = canvas.width / Math.max(1, vp.width);
            const sy = canvas.height / Math.max(1, vp.height);
            if (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) {
              ctx.scale(sx, sy);
            }
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
          }
          const tc = await page.getTextContent();
          const text = (tc.items as Array<{ str?: string }>)
            .map((it) => it.str || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          return { canvas, text };
        } finally {
          cleanupPdfJsPage(page);
        }
      };

      for (let idx = 0; idx < pagesToCheck.length; idx++) {
        checkCancelled();
        const p = pagesToCheck[idx];
        onProgress?.(
          Math.round(((idx + 1) / pagesToCheck.length) * 92),
          `Comparing page ${p} (${idx + 1}/${pagesToCheck.length})...`
        );

        const hasA = p <= pagesA;
        const hasB = p <= pagesB;

        if (hasA && !hasB) {
          const resA = await renderPageCanvas(docAWrap.pdfDoc, p);
          const urlA = resA.canvas.toDataURL('image/jpeg', previewJpegQ);
          releaseCanvas(resA.canvas);
          pages.push({
            pageNumber: p,
            hasChange: true,
            changePercent: 100,
            status: 'removed-from-a',
            oldPreviewUrl: urlA,
            newPreviewUrl: null,
            diffHighlightUrl: urlA,
            textSummary: 'Page exists in Version A only (removed in Version B).',
          });
          continue;
        }

        if (!hasA && hasB) {
          const resB = await renderPageCanvas(docBWrap.pdfDoc, p);
          const urlB = resB.canvas.toDataURL('image/jpeg', previewJpegQ);
          releaseCanvas(resB.canvas);
          pages.push({
            pageNumber: p,
            hasChange: true,
            changePercent: 100,
            status: 'added-in-b',
            oldPreviewUrl: null,
            newPreviewUrl: urlB,
            diffHighlightUrl: urlB,
            textSummary: 'New page added in Version B.',
          });
          continue;
        }

        const resA = await renderPageCanvas(docAWrap.pdfDoc, p);
        let resB: { canvas: HTMLCanvasElement; text: string } | null = null;
        const normA = document.createElement('canvas');
        const diffCanvas = document.createElement('canvas');
        try {
          resB = await renderPageCanvas(docBWrap.pdfDoc, p);

          const urlA = resA.canvas.toDataURL('image/jpeg', previewJpegQ);
          const urlB = resB.canvas.toDataURL('image/jpeg', previewJpegQ);

          const w = resB.canvas.width;
          const h = resB.canvas.height;
          normA.width = w;
          normA.height = h;
          const nACtx = normA.getContext('2d', { willReadFrequently: true })!;
          nACtx.fillStyle = '#ffffff';
          nACtx.fillRect(0, 0, w, h);
          nACtx.drawImage(resA.canvas, 0, 0, w, h);

          const dataA = nACtx.getImageData(0, 0, w, h).data;
          const dataB = resB.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;

          diffCanvas.width = w;
          diffCanvas.height = h;
          const dCtx = diffCanvas.getContext('2d')!;
          const diffImg = dCtx.createImageData(w, h);
          const out = diffImg.data;

          let changedPx = 0;
          const totalPx = w * h;

          for (let i = 0; i < dataB.length; i += 4) {
            const dr = Math.abs(dataA[i] - dataB[i]);
            const dg = Math.abs(dataA[i + 1] - dataB[i + 1]);
            const db = Math.abs(dataA[i + 2] - dataB[i + 2]);
            const delta = (dr + dg + db) / 3;

            if (delta > colorTol) {
              changedPx++;
              out[i] = hiColor[0];
              out[i + 1] = hiColor[1];
              out[i + 2] = hiColor[2];
              out[i + 3] = 255;
            } else {
              const gray = Math.round(0.299 * dataB[i] + 0.587 * dataB[i + 1] + 0.114 * dataB[i + 2]);
              const muted = Math.round(gray * 0.55 + 255 * 0.45);
              out[i] = muted;
              out[i + 1] = muted;
              out[i + 2] = muted;
              out[i + 3] = 255;
            }
          }

          dCtx.putImageData(diffImg, 0, 0);
          const diffHighlightUrl = diffCanvas.toDataURL('image/jpeg', previewJpegQ);

          const changePercent = Number(((changedPx / Math.max(1, totalPx)) * 100).toFixed(2));
          const normText = (s: string) =>
            extraOptions?.ignoreWhitespaceCase ? s.toLowerCase().replace(/\s+/g, '') : s;
          const textChanged = normText(resA.text) !== normText(resB.text);
          const hasChange = changePercent >= 0.08 || textChanged;

          let textSummary = 'Identical visual & text content.';
          if (hasChange) {
            if (textChanged) {
              const wordsA = resA.text ? resA.text.split(/\s+/).length : 0;
              const wordsB = resB.text ? resB.text.split(/\s+/).length : 0;
              const deltaWords = wordsB - wordsA;
              const sign = deltaWords > 0 ? `+${deltaWords}` : `${deltaWords}`;
              textSummary = `Visual change ${changePercent}% · Word delta: ${sign} words (${wordsA} → ${wordsB}).`;
            } else {
              textSummary = `Visual/layout change detected (${changePercent}% pixels differed).`;
            }
          }

          pages.push({
            pageNumber: p,
            hasChange,
            changePercent,
            status: hasChange ? 'modified' : 'identical',
            oldPreviewUrl: urlA,
            newPreviewUrl: urlB,
            diffHighlightUrl,
            textSummary,
          });
        } finally {
          releaseCanvas(resA.canvas);
          if (resB) releaseCanvas(resB.canvas);
          releaseCanvas(normA);
          releaseCanvas(diffCanvas);
        }

        if (idx % 2 === 0) await yieldToMain();
      }

      onProgress?.(
        100,
        rawPagesToCheck.length > maxVisualPages
          ? `Compared first ${maxVisualPages} pages safely (use Page Range for more pages).`
          : 'Comparison complete!'
      );
      return {
        fileAName: fileA.name,
        fileBName: fileB.name,
        pagesA,
        pagesB,
        totalCompared: pages.length,
        changedPagesCount: pages.filter((p) => p.hasChange).length,
        pages,
      };
    } finally {
      await destroyPdfJsDoc(docAWrap.pdfDoc);
      docAWrap.cleanup();
      await destroyPdfJsDoc(docBWrap.pdfDoc);
      docBWrap.cleanup();
    }
  } finally {
    unregisterCancel();
  }
}

export async function exportChangedPagesPdf(
  fileB: File,
  changedPageNumbers: number[]
): Promise<{ blob: Blob; fileName: string }> {
  const { PDFDocument } = await getPdfLib();
  const { file: readyFile } = await ensureUnlockedPdfFileForProcessing(fileB);
  const srcBytes = new Uint8Array(await readyFile.arrayBuffer());
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const maxPage = srcDoc.getPageCount();
  const validIndices = changedPageNumbers
    .filter((n) => n >= 1 && n <= maxPage)
    .map((n) => n - 1);

  if (validIndices.length === 0) {
    throw new Error('No changed pages available in Version B to export.');
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, validIndices);
  copied.forEach((p) => outDoc.addPage(p));
  const outBytes = await outDoc.save({ useObjectStreams: true });
  const baseName = fileB.name.replace(/\.pdf$/i, '');
  return {
    blob: uint8ArrayToBlob(outBytes, 'application/pdf'),
    fileName: `${baseName}-changed-pages.pdf`,
  };
}

export async function exportVisualDiffReportPdf(
  result: SpotDiffComparisonResult
): Promise<{ blob: Blob; fileName: string }> {
  let cancelled = false;
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });

  try {
    const { PDFDocument, StandardFonts, rgb } = await getPdfLib();
    const outDoc = await PDFDocument.create();
    const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await outDoc.embedFont(StandardFonts.Helvetica);

    const changed = result.pages.filter((p) => p.hasChange && p.diffHighlightUrl);
    const list = changed.length > 0 ? changed : result.pages.filter((p) => p.diffHighlightUrl);
    if (list.length === 0) {
      throw new Error('No visual diff previews available to export.');
    }

    for (let idx = 0; idx < list.length; idx++) {
      checkCancelled();
      const pg = list[idx];
      const page = outDoc.addPage([595.28, 841.89]);
      page.drawText(`Visual Diff Report - Page ${pg.pageNumber} (${pg.changePercent}% changed)`, {
        x: 32,
        y: 812,
        size: 13,
        font: fontBold,
        color: rgb(0.05, 0.2, 0.45),
      });
      page.drawText(pg.textSummary.replace(/[^\x20-\x7E]/g, ' ').slice(0, 95), {
        x: 32,
        y: 794,
        size: 9.5,
        font: fontReg,
        color: rgb(0.35, 0.4, 0.48),
      });

      const dataUrl = pg.diffHighlightUrl!;
      const base64 = dataUrl.split(',')[1] || '';
      const rawStr = atob(base64);
      const jpgBytes = new Uint8Array(rawStr.length);
      for (let i = 0; i < rawStr.length; i++) jpgBytes[i] = rawStr.charCodeAt(i);
      const emb = await outDoc.embedJpg(jpgBytes);
      const maxW = 531;
      const maxH = 740;
      const sc = Math.min(maxW / emb.width, maxH / emb.height);
      const dw = emb.width * sc;
      const dh = emb.height * sc;
      page.drawImage(emb, {
        x: (595.28 - dw) / 2,
        y: 36 + (maxH - dh) / 2,
        width: dw,
        height: dh,
      });
      if (idx % 4 === 3) await yieldToMain();
    }

    checkCancelled();
    const bytes = await outDoc.save({ useObjectStreams: true });
    return {
      blob: uint8ArrayToBlob(bytes, 'application/pdf'),
      fileName: `visual-diff-report.pdf`,
    };
  } finally {
    unregisterCancel();
  }
}

export { formatBytes };
