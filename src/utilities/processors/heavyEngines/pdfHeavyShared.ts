import {
  getPdfLib,
  getPdfJs,
  uint8ArrayToBlob,
  releaseCanvas,
  cleanupPdfJsPage,
  destroyPdfJsDoc,
  clampCanvasScale,
  getPdfJsFontOptions,
  yieldToMain,
} from '../shared';
import type { PDFDocument, PDFPage, PDFFont } from '../shared';

export async function countPdfPagesZeroCopy(bytes: Uint8Array, fallbackPages = 1): Promise<number> {
  let objectUrl = '';
  let pdfDoc: { numPages: number; destroy?: () => Promise<void> } | null = null;
  try {
    const pdfjsLib = await getPdfJs();
    objectUrl = URL.createObjectURL(uint8ArrayToBlob(bytes));
    const loadingTask = pdfjsLib.getDocument({
      url: objectUrl,
      useWorkerFetch: false,
      isEvalSupported: false,
      disableAutoFetch: true,
      rangeChunkSize: 65536,
    });
    pdfDoc = await loadingTask.promise;
    return pdfDoc.numPages || fallbackPages;
  } catch {
    return fallbackPages;
  } finally {
    if (pdfDoc && typeof pdfDoc.destroy === 'function') {
      try {
        await pdfDoc.destroy();
      } catch {
        // ignore
      }
    }
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }
  }
}

export function parseOrderedPagesInput(input: string | undefined, totalPages: number): number[] {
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

export function hexToRgb01(
  hexStr: string | undefined,
  fallback: [number, number, number] = [0.05, 0.25, 0.55]
): [number, number, number] {
  const clean = (hexStr || '').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return fallback;
}

export function isWinAnsiEncodable(text: string): boolean {
  return /^[\t\n\r \x21-\x7E\xA0-\xFF]*$/.test(text);
}

export async function renderUnicodeTextPng(
  text: string,
  options: {
    fontSize: number;
    colorHex: string;
    bold?: boolean;
    italic?: boolean;
    fontFamily?: 'sans' | 'serif' | 'mono';
    opacity?: number;
  }
): Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number }> {
  const scale = 3;
  const fSize = Math.max(7, options.fontSize || 12);
  const family =
    options.fontFamily === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : options.fontFamily === 'mono'
        ? '"Courier New", monospace'
        : 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const weight = options.bold ? '700 ' : '';
  const style = options.italic ? 'italic ' : '';

  const probe = document.createElement('canvas');
  const canvas = document.createElement('canvas');
  try {
    const pCtx = probe.getContext('2d');
    if (!pCtx) throw new Error('Canvas 2D unavailable.');
    pCtx.font = `${style}${weight}${fSize * scale}px ${family}`;
    const metrics = pCtx.measureText(text);
    const wPx = Math.max(16, Math.ceil(metrics.width + 12 * scale));
    const hPx = Math.max(16, Math.ceil(fSize * 1.45 * scale));

    canvas.width = wPx;
    canvas.height = hPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable.');

    ctx.clearRect(0, 0, wPx, hPx);
    ctx.font = `${style}${weight}${fSize * scale}px ${family}`;
    ctx.fillStyle = options.colorHex || '#172b4d';
    ctx.globalAlpha = options.opacity !== undefined ? Math.max(0.05, Math.min(1, options.opacity)) : 1;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 6 * scale, hPx / 2);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Unicode text raster failed'))), 'image/png');
    });
    return {
      pngBytes: new Uint8Array(await blob.arrayBuffer()),
      widthPt: wPx / scale,
      heightPt: hPx / scale,
    };
  } finally {
    releaseCanvas(canvas);
    releaseCanvas(probe);
  }
}

export async function drawUnicodeSafeText(
  pdfDoc: PDFDocument,
  page: PDFPage,
  text: string,
  vectorFont: PDFFont,
  opts: {
    x: number;
    y: number;
    size: number;
    colorHex: string;
    opacity?: number;
    rotateDeg?: number;
    bold?: boolean;
    italic?: boolean;
    fontFamily?: 'sans' | 'serif' | 'mono';
    centerPivot?: { cx: number; cy: number };
  }
): Promise<void> {
  const { rgb, degrees } = await getPdfLib();
  const clean = text.replace(/\r/g, '');
  if (!clean) return;
  const rotDeg = opts.rotateDeg || 0;
  const [r, g, b] = hexToRgb01(opts.colorHex);

  if (isWinAnsiEncodable(clean)) {
    const tw = vectorFont.widthOfTextAtSize(clean, opts.size);
    const th = vectorFont.heightAtSize(opts.size);
    let drawX = opts.x;
    let drawY = opts.y;
    if (opts.centerPivot) {
      const rad = (rotDeg * Math.PI) / 180;
      const dx = tw / 2;
      const dy = th / 2;
      drawX = opts.centerPivot.cx - (dx * Math.cos(rad) - dy * Math.sin(rad));
      drawY = opts.centerPivot.cy - (dx * Math.sin(rad) + dy * Math.cos(rad));
    }
    page.drawText(clean, {
      x: drawX,
      y: drawY,
      size: opts.size,
      font: vectorFont,
      color: rgb(r, g, b),
      opacity: opts.opacity !== undefined ? opts.opacity : 1,
      ...(rotDeg !== 0 ? { rotate: degrees(rotDeg) } : {}),
    });
    return;
  }

  const rendered = await renderUnicodeTextPng(clean, {
    fontSize: opts.size,
    colorHex: opts.colorHex,
    bold: opts.bold,
    italic: opts.italic,
    fontFamily: opts.fontFamily,
    opacity: opts.opacity,
  });
  const pngImg = await pdfDoc.embedPng(rendered.pngBytes);
  let drawX = opts.x - 6;
  let drawY = opts.y - rendered.heightPt * 0.22;
  if (opts.centerPivot) {
    const rad = (rotDeg * Math.PI) / 180;
    const dx = rendered.widthPt / 2;
    const dy = rendered.heightPt / 2;
    drawX = opts.centerPivot.cx - (dx * Math.cos(rad) - dy * Math.sin(rad));
    drawY = opts.centerPivot.cy - (dx * Math.sin(rad) + dy * Math.cos(rad));
  }
  page.drawImage(pngImg, {
    x: drawX,
    y: drawY,
    width: rendered.widthPt,
    height: rendered.heightPt,
    ...(rotDeg !== 0 ? { rotate: degrees(rotDeg) } : {}),
  });
}

export async function normalizeImageBytesForPdf(
  input: File | Uint8Array,
  mimeHint = ''
): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' }> {
  const rawBytes = input instanceof File ? new Uint8Array(await input.arrayBuffer()) : input;
  const mime = (input instanceof File ? input.type : mimeHint).toLowerCase();

  const isJpegMagic =
    rawBytes.length >= 3 && rawBytes[0] === 0xff && rawBytes[1] === 0xd8 && rawBytes[2] === 0xff;
  const isPngMagic =
    rawBytes.length >= 4 &&
    rawBytes[0] === 0x89 &&
    rawBytes[1] === 0x50 &&
    rawBytes[2] === 0x4e &&
    rawBytes[3] === 0x47;

  const blob = new Blob([rawBytes as unknown as BlobPart], {
    type: mime || (isPngMagic ? 'image/png' : isJpegMagic ? 'image/jpeg' : 'image/png'),
  });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = objectUrl;
    });

    let w = Math.max(1, img.naturalWidth || img.width || 1200);
    let h = Math.max(1, img.naturalHeight || img.height || 900);
    if (mime.includes('svg') && Math.max(w, h) < 1600) {
      const s = 1600 / Math.max(w, h);
      w = Math.round(w * s);
      h = Math.round(h * s);
    } else if (Math.max(w, h) > 3600) {
      const s = 3600 / Math.max(w, h);
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable');

      const preserveAlpha =
        isPngMagic || mime.includes('png') || mime.includes('webp') || mime.includes('svg') || mime.includes('gif');
      if (!preserveAlpha) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);

      const outMime = preserveAlpha ? 'image/png' : 'image/jpeg';
      const outBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Image encode failed'))),
          outMime,
          0.92
        );
      });
      return {
        bytes: new Uint8Array(await outBlob.arrayBuffer()),
        kind: preserveAlpha ? 'png' : 'jpg',
      };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function flattenPdfBytesViaCanvas(
  pdfBytes: ArrayBuffer | Uint8Array,
  options: { dpi?: number; stripMetadata?: boolean; pageRange?: string }
): Promise<Uint8Array> {
  const { PDFDocument } = await getPdfLib();
  const pdfjsLib = await getPdfJs();
  const srcBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const targetSet =
    options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
      ? new Set(parseOrderedPagesInput(options.pageRange, totalPages))
      : null;

  const loadingTask = pdfjsLib.getDocument({
    data: srcBytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
    ...getPdfJsFontOptions(),
  });
  const jsDoc = await loadingTask.promise;
  const desiredScale = Math.max(1.2, Math.min(3.2, (options.dpi || 180) / 72));
  const outDoc = await PDFDocument.create();

  try {
    for (let i = 1; i <= totalPages; i++) {
      if (targetSet && !targetSet.has(i)) {
        const [copied] = await outDoc.copyPages(srcDoc, [i - 1]);
        outDoc.addPage(copied);
        if (i % 25 === 0) await yieldToMain();
        continue;
      }

      const jsPage = await jsDoc.getPage(i);
      let canvas: HTMLCanvasElement | null = null;
      try {
        const unscaledVp = jsPage.getViewport({ scale: 1 });
        const safeScale = clampCanvasScale(unscaledVp.width, unscaledVp.height, desiredScale, 3600, 10_500_000);
        const renderVp = jsPage.getViewport({ scale: safeScale });
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await jsPage.render({ canvasContext: ctx, viewport: renderVp }).promise;

        const jpgBlob = await new Promise<Blob>((resolve, reject) => {
          canvas!.toBlob((b) => (b ? resolve(b) : reject(new Error('Page raster encode failed'))), 'image/jpeg', 0.92);
        });
        releaseCanvas(canvas);
        canvas = null;
        const jpgImg = await outDoc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
        const outPage = outDoc.addPage([unscaledVp.width, unscaledVp.height]);
        outPage.drawImage(jpgImg, {
          x: 0,
          y: 0,
          width: unscaledVp.width,
          height: unscaledVp.height,
        });
      } finally {
        releaseCanvas(canvas);
        cleanupPdfJsPage(jsPage);
      }
      await yieldToMain();
    }
  } finally {
    await destroyPdfJsDoc(jsDoc);
  }

  if (options.stripMetadata) {
    outDoc.setTitle('');
    outDoc.setAuthor('');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setCreator('');
    outDoc.setProducer('');
  }
  return await outDoc.save({ useObjectStreams: false });
}

export interface DeviceFormFactorInfo {
  deviceClass: 'mobile' | 'tablet' | 'desktop';
  isMobile: boolean;
  isTablet: boolean;
  isMobileOrTablet: boolean;
}

/**
 * Accurately distinguishes Mobile, Tablet (including iPadOS 13+ Macintosh UA + touch,
 * Android tablets, Kindle/Silk, and coarse-pointer touch slates) vs Desktop/Laptop.
 */
export function detectDeviceFormFactor(): DeviceFormFactorInfo {
  if (typeof navigator === 'undefined') {
    return { deviceClass: 'desktop', isMobile: false, isTablet: false, isMobileOrTablet: false };
  }
  const ua = navigator.userAgent || '';
  const uaDataMobile = (navigator as unknown as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  const maxTouch = typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;

  const isIpadOs = /Macintosh|Mac OS X/i.test(ua) && maxTouch > 1;
  const isExplicitTablet =
    isIpadOs ||
    /iPad|Tablet|Silk|PlayBook|Kindle/i.test(ua) ||
    (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const isExplicitPhone =
    uaDataMobile === true ||
    /iPhone|iPod|IEMobile|Opera Mini|BlackBerry|Windows Phone/i.test(ua) ||
    (/Android/i.test(ua) && /Mobile/i.test(ua)) ||
    (/Mobile/i.test(ua) && !isExplicitTablet);

  let isCoarseTouchTablet = false;
  if (!isExplicitPhone && !isExplicitTablet && maxTouch > 1 && typeof window !== 'undefined') {
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    const fine = window.matchMedia?.('(pointer: fine)')?.matches ?? false;
    const minDim = Math.min(window.screen?.width || 1920, window.screen?.height || 1080);
    if (coarse && !fine && minDim <= 1366) {
      isCoarseTouchTablet = true;
    }
  }

  if (isExplicitPhone) {
    return { deviceClass: 'mobile', isMobile: true, isTablet: false, isMobileOrTablet: true };
  }
  if (isExplicitTablet || isCoarseTouchTablet) {
    return { deviceClass: 'tablet', isMobile: false, isTablet: true, isMobileOrTablet: true };
  }
  return { deviceClass: 'desktop', isMobile: false, isTablet: false, isMobileOrTablet: false };
}

