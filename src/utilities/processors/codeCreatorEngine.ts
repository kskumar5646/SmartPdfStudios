import {
  getJsPDF,
  getQRCode,
  getJsBarcode,
  rgbTupleToHex,
  loadImageElement,
  wrapCanvasLines,
  parseHexRgbTuple,
  canvasToBlobAsync,
  releaseCanvas,
  clampCanvasDimensions,
  hasNonWinAnsiUnicode,
} from './shared';

function isMobileCodeDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua) || (typeof mem === 'number' && mem > 0 && mem <= 4);
}

// Safari < 15.4 compatible rounded-rectangle path helper (never crashes when ctx.roundRect is absent)
function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

interface NormalizedPdfEmbedImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
  aspectRatio: number;
}

// Decodes ANY image (including WebP/SVG/GIF/oversized photos) into jsPDF-safe PNG/JPEG with exact aspect ratio
async function normalizeEmbeddedImageForPdf(
  dataUrl: string,
  maxSide = 1200,
  preserveAlpha = true
): Promise<NormalizedPdfEmbedImage | null> {
  if (!dataUrl) return null;
  try {
    const img = await loadImageElement(dataUrl);
    const natW = Math.max(1, img.naturalWidth || img.width || 1);
    const natH = Math.max(1, img.naturalHeight || img.height || 1);
    const aspectRatio = natW / natH;
    const isAlreadyPng = /^data:image\/png;/i.test(dataUrl);
    const isAlreadyJpg = /^data:image\/jpe?g;/i.test(dataUrl);

    if ((isAlreadyPng || isAlreadyJpg) && Math.max(natW, natH) <= maxSide) {
      return {
        dataUrl,
        format: isAlreadyPng ? 'PNG' : 'JPEG',
        width: natW,
        height: natH,
        aspectRatio,
      };
    }

    const safe = clampCanvasDimensions(natW, natH, {
      maxSide,
      maxPixels: maxSide * maxSide,
    });
    const c = document.createElement('canvas');
    c.width = safe.width;
    c.height = safe.height;
    try {
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const keepPng = preserveAlpha && (/^data:image\/(png|webp|svg|gif)/i.test(dataUrl));
      if (!keepPng) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const outMime = keepPng ? 'image/png' : 'image/jpeg';
      const outDataUrl = c.toDataURL(outMime, 0.92);
      return {
        dataUrl: outDataUrl,
        format: keepPng ? 'PNG' : 'JPEG',
        width: c.width,
        height: c.height,
        aspectRatio,
      };
    } finally {
      releaseCanvas(c);
    }
  } catch {
    return null;
  }
}

function fitImageInBox(aspectRatio: number, maxW: number, maxH: number): { w: number; h: number; ox: number; oy: number } {
  const safeAr = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  let w = maxW;
  let h = w / safeAr;
  if (h > maxH) {
    h = maxH;
    w = h * safeAr;
  }
  return { w, h, ox: (maxW - w) / 2, oy: (maxH - h) / 2 };
}

function anyTextHasUnicode(parts: Array<string | undefined | null>): boolean {
  for (const p of parts) {
    if (p && hasNonWinAnsiUnicode(p)) return true;
  }
  return false;
}

const UNICODE_SANS_STACK = '"Noto Sans Devanagari", "Noto Sans", "Segoe UI", system-ui, -apple-system, sans-serif';
const UNICODE_SERIF_STACK = '"Noto Serif Devanagari", "Noto Serif", Georgia, "Times New Roman", serif';
const UNICODE_MONO_STACK = '"Courier New", "Noto Sans Mono", monospace';


// 12. Real Scannable QR Code Generator on Canvas + SVG + Multi-Format Export
export interface QrCodeRenderOptions {
  size?: number;
  margin?: number;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
  darkColor?: string;
  lightColor?: string;
  moduleStyle?: 'square' | 'dots';
}

export async function generateQrCodeCanvas(
  text: string,
  sizeOrOptions: number | QrCodeRenderOptions = 280
): Promise<HTMLCanvasElement> {
  const QRCode = await getQRCode();
  const opts: QrCodeRenderOptions =
    typeof sizeOrOptions === 'number' ? { size: sizeOrOptions } : sizeOrOptions;
  const size = Math.max(120, Math.min(1200, opts.size ?? 280));
  const quietModules = Math.max(1, Math.min(8, opts.margin ?? 3));
  const ecLevel = opts.errorCorrectionLevel ?? 'M';
  const darkColor = opts.darkColor || '#0f172a';
  const lightColor = opts.lightColor || '#ffffff';
  const moduleStyle = opts.moduleStyle || 'square';

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = lightColor;
  ctx.fillRect(0, 0, size, size);

  const payload = (text || 'https://example.com').trim() || 'https://example.com';
  const qr = QRCode.create(payload, { errorCorrectionLevel: ecLevel });
  const modules = qr.modules;
  const totalCount = modules.size + quietModules * 2;
  const cell = size / totalCount;

  ctx.fillStyle = darkColor;
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (!modules.get(row, col)) continue;
      const x = (col + quietModules) * cell;
      const y = (row + quietModules) * cell;

      // Keep finder patterns sharp squares so scanners always lock cleanly
      const inTopLeft = row < 7 && col < 7;
      const inTopRight = row < 7 && col >= modules.size - 7;
      const inBottomLeft = row >= modules.size - 7 && col < 7;
      if (moduleStyle === 'dots' && !inTopLeft && !inTopRight && !inBottomLeft) {
        ctx.beginPath();
        ctx.arc(x + cell / 2, y + cell / 2, cell * 0.43, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }

  return canvas;
}

function escapeXmlAttr(value: string): string {
  return value.replace(/[&"'<>]/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '"') return '&quot;';
    if (ch === "'") return '&#39;';
    if (ch === '<') return '&lt;';
    return '&gt;';
  });
}

export async function generateQrCodeOutput(
  text: string,
  options: QrCodeRenderOptions & { format?: 'png' | 'jpg' | 'webp' | 'svg' }
): Promise<{ blob: Blob; previewDataUrl: string; svgString?: string; version: number; size: number }> {
  const QRCode = await getQRCode();
  const payload = (text || 'https://example.com').trim() || 'https://example.com';
  const ecLevel = options.errorCorrectionLevel ?? 'M';
  const qr = QRCode.create(payload, { errorCorrectionLevel: ecLevel });
  const size = Math.max(120, Math.min(1200, options.size ?? 300));
  const format = options.format ?? 'png';

  const canvas = await generateQrCodeCanvas(payload, { ...options, size });
  try {
    const previewDataUrl = canvas.toDataURL('image/png');

    if (format === 'svg') {
      const darkColor = escapeXmlAttr(options.darkColor || '#0f172a');
      const lightColor = escapeXmlAttr(options.lightColor || '#ffffff');
      const quietModules = Math.max(1, Math.min(8, options.margin ?? 3));
      let svgString: string;

      if (options.moduleStyle === 'dots') {
        const modules = qr.modules;
        const totalCount = modules.size + quietModules * 2;
        const cell = size / totalCount;
        const shapes: string[] = [];
        for (let row = 0; row < modules.size; row++) {
          for (let col = 0; col < modules.size; col++) {
            if (!modules.get(row, col)) continue;
            const x = (col + quietModules) * cell;
            const y = (row + quietModules) * cell;
            const inTopLeft = row < 7 && col < 7;
            const inTopRight = row < 7 && col >= modules.size - 7;
            const inBottomLeft = row >= modules.size - 7 && col < 7;
            if (!inTopLeft && !inTopRight && !inBottomLeft) {
              shapes.push(
                `<circle cx="${(x + cell / 2).toFixed(2)}" cy="${(y + cell / 2).toFixed(2)}" r="${(cell * 0.43).toFixed(2)}" fill="${darkColor}"/>`
              );
            } else {
              shapes.push(
                `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${(cell + 0.2).toFixed(2)}" height="${(cell + 0.2).toFixed(2)}" fill="${darkColor}"/>`
              );
            }
          }
        }
        svgString = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="geometricPrecision"><rect width="100%" height="100%" fill="${lightColor}"/>${shapes.join('')}</svg>`;
      } else {
        svgString = await QRCode.toString(payload, {
          type: 'svg',
          width: size,
          margin: quietModules,
          errorCorrectionLevel: ecLevel,
          color: {
            dark: options.darkColor || '#0f172a',
            light: options.lightColor || '#ffffff',
          },
        });
      }
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      return { blob, previewDataUrl, svgString, version: qr.version, size };
    }

    const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const blob = await canvasToBlobAsync(canvas, mime, 0.95);
    return { blob, previewDataUrl, version: qr.version, size };
  } finally {
    releaseCanvas(canvas);
  }
}

// 13. Real Scannable Barcode Generator via JsBarcode (Code 128, EAN-13, UPC-A, Code 39, ITF)
export interface BarcodeRenderOptions {
  format?: 'CODE128' | 'EAN13' | 'UPC' | 'CODE39' | 'ITF';
  barWidth?: number;
  barHeight?: number;
  displayValue?: boolean;
  fontSize?: number;
  lineColor?: string;
  background?: string;
  margin?: number;
}

export async function generateBarcodeCanvas(
  text: string,
  widthOrOptions: number | BarcodeRenderOptions = 380,
  legacyHeight = 140
): Promise<HTMLCanvasElement> {
  const JsBarcode = await getJsBarcode();
  const opts: BarcodeRenderOptions =
    typeof widthOrOptions === 'number'
      ? { format: 'CODE128', barWidth: Math.max(1.5, widthOrOptions / 190), barHeight: Math.max(60, legacyHeight - 45) }
      : widthOrOptions;

  const format = opts.format || 'CODE128';
  let value = (text || '').trim();
  if (!value) {
    value = format === 'EAN13' ? '5901234123457' : format === 'UPC' ? '123456789012' : format === 'ITF' ? '12345678' : '123456789012';
  }

  const canvas = document.createElement('canvas');
  try {
    JsBarcode(canvas, value, {
      format,
      width: opts.barWidth ?? 2,
      height: opts.barHeight ?? 110,
      displayValue: opts.displayValue ?? true,
      fontSize: opts.fontSize ?? 16,
      lineColor: opts.lineColor || '#0f172a',
      background: opts.background || '#ffffff',
      margin: opts.margin ?? 16,
      textMargin: 6,
    });
  } catch (err) {
    releaseCanvas(canvas);
    const msg =
      format === 'EAN13'
        ? 'EAN-13 requires 12 or 13 digits (numbers only, valid check digit).'
        : format === 'UPC'
        ? 'UPC-A requires 11 or 12 digits (numbers only, valid check digit).'
        : format === 'ITF'
        ? 'ITF requires an even number of digits (e.g. 12345678).'
        : format === 'CODE39'
        ? 'Code 39 accepts uppercase A–Z, 0–9, and - . $ / + % space.'
        : (err as Error)?.message || 'Invalid characters for selected barcode format.';
    throw new Error(msg);
  }
  return canvas;
}

export async function generateBarcodeOutput(
  text: string,
  options: BarcodeRenderOptions & { outputFormat?: 'png' | 'jpg' | 'svg' }
): Promise<{ blob: Blob; previewDataUrl: string; svgString?: string }> {
  const JsBarcode = await getJsBarcode();
  const canvas = await generateBarcodeCanvas(text, options);
  try {
    const previewDataUrl = canvas.toDataURL('image/png');
    const outFmt = options.outputFormat || 'png';
    const format = options.format || 'CODE128';
    let value = (text || '').trim();
    if (!value) {
      value = format === 'EAN13' ? '5901234123457' : format === 'UPC' ? '123456789012' : format === 'ITF' ? '12345678' : '123456789012';
    }

    if (outFmt === 'svg') {
      const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      JsBarcode(svgEl, value, {
        format,
        width: options.barWidth ?? 2,
        height: options.barHeight ?? 110,
        displayValue: options.displayValue ?? true,
        fontSize: options.fontSize ?? 16,
        lineColor: options.lineColor || '#0f172a',
        background: options.background || '#ffffff',
        margin: options.margin ?? 16,
        textMargin: 6,
      });
      const svgString = new XMLSerializer().serializeToString(svgEl);
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      return { blob, previewDataUrl, svgString };
    }

    const mime = outFmt === 'jpg' ? 'image/jpeg' : 'image/png';
    const blob = await canvasToBlobAsync(canvas, mime, 0.95);
    return { blob, previewDataUrl };
  } finally {
    releaseCanvas(canvas);
  }
}

// 14. Professional Invoice Generator (Full Unicode/Hindi/₹ INR Canvas Mode + Crisp Vector Mode, WebP-Safe Logo & Pagination)
export async function generateInvoicePdf(data: {
  invoiceNumber: string;
  docTypeLabel?: string;
  companyName: string;
  companyAddress?: string;
  companyEmail?: string;
  companyPhone?: string;
  companyTaxId?: string;
  clientName: string;
  clientAddress?: string;
  clientEmail?: string;
  date: string;
  dueDate?: string;
  items: Array<{ description: string; qty: number; rate: number }>;
  taxRate: number;
  discountPercent?: number;
  shippingCost?: number;
  amountPaid?: number;
  paymentStatus?: 'NONE' | 'PAID' | 'UNPAID' | 'PARTIAL';
  currencySymbol?: string;
  accentColor?: string;
  paymentTerms?: string;
  authorizedSigner?: string;
  logoDataUrl?: string;
}): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const currency = data.currencySymbol || '$';
  const [r, g, b] = parseHexRgbTuple(data.accentColor, [2, 132, 199]);
  const accentHex = rgbTupleToHex(r, g, b);

  const normalizedLogo = data.logoDataUrl
    ? await normalizeEmbeddedImageForPdf(data.logoDataUrl, 600, true)
    : null;

  const needsUnicode = anyTextHasUnicode([
    currency,
    data.invoiceNumber,
    data.docTypeLabel,
    data.companyName,
    data.companyAddress,
    data.companyEmail,
    data.companyPhone,
    data.companyTaxId,
    data.clientName,
    data.clientAddress,
    data.clientEmail,
    data.date,
    data.dueDate,
    data.paymentTerms,
    data.authorizedSigner,
    ...data.items.map((it) => it.description),
  ]);

  // Crisp Unicode / Devanagari / ₹ INR Multi-Page Canvas Renderer
  if (needsUnicode) {
    const mmW = 210;
    const mmH = 297;
    const scale = isMobileCodeDevice() ? 5.2 : 6.2;
    const W = Math.round(mmW * scale);
    const H = Math.round(mmH * scale);
    const s = (mm: number) => mm * scale;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    let pageIdx = 0;
    let curCanvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let logoImg: HTMLImageElement | null = null;
    if (normalizedLogo) {
      try {
        logoImg = await loadImageElement(normalizedLogo.dataUrl);
      } catch {
        logoImg = null;
      }
    }

    const flushPage = () => {
      if (!curCanvas || !ctx) return;
      // Footer line on every page
      ctx.font = `400 ${s(2.9)}px ${UNICODE_SANS_STACK}`;
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText('Generated with Smart PDF Studio • Client-Side Document Platform', W / 2, s(285));
      if (pageIdx > 0) doc.addPage('a4', 'portrait');
      doc.addImage(curCanvas.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, mmW, mmH, undefined, 'FAST');
      releaseCanvas(curCanvas);
      curCanvas = null;
      ctx = null;
      pageIdx++;
    };

    const startNewPage = () => {
      flushPage();
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const cx = c.getContext('2d')!;
      cx.fillStyle = '#ffffff';
      cx.fillRect(0, 0, W, H);
      cx.textBaseline = 'alphabetic';
      curCanvas = c;
      ctx = cx;
    };

    try {
      startNewPage();
      const c = ctx!;

      // Header Banner
      c.fillStyle = accentHex;
      c.fillRect(0, 0, W, s(30));
      let titleX = 16;
      if (logoImg && normalizedLogo) {
        c.fillStyle = '#ffffff';
        drawRoundedRectPath(c, s(14), s(5), s(20), s(20), s(2));
        c.fill();
        const fit = fitImageInBox(normalizedLogo.aspectRatio, 18, 18);
        c.drawImage(logoImg, s(15 + fit.ox), s(6 + fit.oy), s(fit.w), s(fit.h));
        titleX = 39;
      }

      c.fillStyle = '#ffffff';
      c.font = `700 ${s(6.8)}px ${UNICODE_SANS_STACK}`;
      c.textAlign = 'left';
      c.fillText((data.docTypeLabel || 'INVOICE').toUpperCase(), s(titleX), s(19.2), s(110));

      c.textAlign = 'right';
      c.font = `700 ${s(3.4)}px ${UNICODE_SANS_STACK}`;
      c.fillText(`NO: ${data.invoiceNumber || 'INV-2026-001'}`, s(194), s(14), s(72));
      c.font = `400 ${s(3.3)}px ${UNICODE_SANS_STACK}`;
      c.fillText(`Date: ${data.date || '2026-10-25'}`, s(194), s(21), s(72));

      // Company & Client Info
      c.textAlign = 'left';
      c.fillStyle = '#0f172a';
      c.font = `700 ${s(4.3)}px ${UNICODE_SANS_STACK}`;
      c.fillText(data.companyName || 'Smart Business Corp', s(16), s(42), s(96));

      c.fillStyle = '#64748b';
      c.font = `400 ${s(3.15)}px ${UNICODE_SANS_STACK}`;
      const compLinesRaw = [
        data.companyEmail || 'billing@company.com',
        data.companyPhone ? `Tel: ${data.companyPhone}` : '',
        data.companyAddress || '100 Business Parkway',
        data.companyTaxId ? `Tax / GST ID: ${data.companyTaxId}` : '',
        data.dueDate ? `Due Date: ${data.dueDate}` : '',
      ].filter(Boolean);
      let cy = 48;
      for (const line of compLinesRaw) {
        const wrapped = wrapCanvasLines(c, line, s(96));
        for (const wl of wrapped) {
          c.fillText(wl, s(16), s(cy));
          cy += 4.3;
        }
      }

      c.fillStyle = '#0f172a';
      c.font = `700 ${s(3.9)}px ${UNICODE_SANS_STACK}`;
      c.fillText('BILLED TO:', s(120), s(42));
      c.font = `700 ${s(3.35)}px ${UNICODE_SANS_STACK}`;
      c.fillText(data.clientName || 'Valued Client', s(120), s(48), s(74));

      c.fillStyle = '#64748b';
      c.font = `400 ${s(3.15)}px ${UNICODE_SANS_STACK}`;
      const clientLinesRaw = [
        data.clientAddress || 'Client Operations Office',
        data.clientEmail || 'finance@client.com',
      ].filter(Boolean);
      let bly = 53;
      for (const line of clientLinesRaw) {
        const wrapped = wrapCanvasLines(c, line, s(74));
        for (const wl of wrapped) {
          c.fillText(wl, s(120), s(bly));
          bly += 4.3;
        }
      }

      // Payment Status Stamp Badge
      if (data.paymentStatus && data.paymentStatus !== 'NONE') {
        const stampHex =
          data.paymentStatus === 'PAID'
            ? '#059669'
            : data.paymentStatus === 'PARTIAL'
            ? '#d97706'
            : '#dc2626';
        c.save();
        c.strokeStyle = stampHex;
        c.lineWidth = s(0.9);
        drawRoundedRectPath(c, s(160), s(62), s(34), s(9), s(2));
        c.stroke();
        c.fillStyle = stampHex;
        c.font = `700 ${s(3.1)}px ${UNICODE_SANS_STACK}`;
        c.textAlign = 'center';
        c.fillText(data.paymentStatus, s(177), s(67.8));
        c.restore();
      }

      const drawTableHeader = (topY: number) => {
        const cx = ctx!;
        cx.fillStyle = '#f1f5f9';
        cx.fillRect(s(16), s(topY), s(178), s(8.5));
        cx.fillStyle = '#0f172a';
        cx.font = `700 ${s(3.25)}px ${UNICODE_SANS_STACK}`;
        cx.textAlign = 'left';
        cx.fillText('Description', s(20), s(topY + 5.6));
        cx.fillText('Qty', s(122), s(topY + 5.6));
        cx.fillText(`Rate (${currency})`, s(143), s(topY + 5.6));
        cx.textAlign = 'right';
        cx.fillText(`Amount (${currency})`, s(190), s(topY + 5.6));
      };

      const tableStartY = Math.max(78, cy + 4, bly + 4);
      drawTableHeader(tableStartY);
      let y = tableStartY + 15;
      let subtotal = 0;

      for (const item of data.items) {
        ctx!.font = `400 ${s(3.25)}px ${UNICODE_SANS_STACK}`;
        const descLines = wrapCanvasLines(ctx!, item.description || 'Service Item', s(95));
        const rowHeight = Math.max(10, descLines.length * 4.8 + 5);
        if (y + rowHeight > 266) {
          startNewPage();
          drawTableHeader(16);
          y = 31;
          ctx!.font = `400 ${s(3.25)}px ${UNICODE_SANS_STACK}`;
        }
        const total = item.qty * item.rate;
        subtotal += total;

        const cx = ctx!;
        cx.fillStyle = '#334155';
        cx.textAlign = 'left';
        descLines.forEach((ln, li) => {
          cx.fillText(ln, s(20), s(y + li * 4.8));
        });
        cx.fillText(String(item.qty), s(122), s(y));
        cx.fillText(`${currency}${item.rate.toFixed(2)}`, s(143), s(y));
        cx.textAlign = 'right';
        cx.fillText(`${currency}${total.toFixed(2)}`, s(190), s(y));

        cx.strokeStyle = '#e2e8f0';
        cx.lineWidth = s(0.3);
        cx.beginPath();
        cx.moveTo(s(16), s(y + rowHeight - 5.5));
        cx.lineTo(s(194), s(y + rowHeight - 5.5));
        cx.stroke();
        y += rowHeight;
      }

      const discountPct = Math.max(0, Math.min(100, data.discountPercent || 0));
      const discountAmt = (subtotal * discountPct) / 100;
      const taxable = Math.max(0, subtotal - discountAmt);
      const tax = (taxable * (data.taxRate || 0)) / 100;
      const shipping = Math.max(0, data.shippingCost || 0);
      const grandTotal = taxable + tax + shipping;
      const paidAmt = Math.max(0, data.amountPaid || 0);
      const balanceDue = Math.max(0, grandTotal - paidAmt);

      if (y > 220) {
        startNewPage();
        y = 24;
      }

      const tcx = ctx!;
      y += 4;
      tcx.font = `400 ${s(3.4)}px ${UNICODE_SANS_STACK}`;
      tcx.fillStyle = '#64748b';
      tcx.textAlign = 'left';
      tcx.fillText('Subtotal:', s(132), s(y));
      tcx.textAlign = 'right';
      tcx.fillText(`${currency}${subtotal.toFixed(2)}`, s(190), s(y));

      if (discountAmt > 0) {
        y += 6.5;
        tcx.fillStyle = '#059669';
        tcx.textAlign = 'left';
        tcx.fillText(`Discount (${discountPct}%):`, s(132), s(y));
        tcx.textAlign = 'right';
        tcx.fillText(`-${currency}${discountAmt.toFixed(2)}`, s(190), s(y));
      }

      y += 6.5;
      tcx.fillStyle = '#64748b';
      tcx.textAlign = 'left';
      tcx.fillText(`Tax / GST (${data.taxRate}%):`, s(132), s(y));
      tcx.textAlign = 'right';
      tcx.fillText(`${currency}${tax.toFixed(2)}`, s(190), s(y));

      if (shipping > 0) {
        y += 6.5;
        tcx.textAlign = 'left';
        tcx.fillText('Shipping / Extra Fee:', s(132), s(y));
        tcx.textAlign = 'right';
        tcx.fillText(`${currency}${shipping.toFixed(2)}`, s(190), s(y));
      }

      y += 8;
      tcx.fillStyle = '#f8fafc';
      tcx.fillRect(s(128), s(y - 5.2), s(66), s(9.5));
      tcx.font = `700 ${s(4.1)}px ${UNICODE_SANS_STACK}`;
      tcx.fillStyle = accentHex;
      tcx.textAlign = 'left';
      tcx.fillText('Grand Total:', s(132), s(y + 1));
      tcx.textAlign = 'right';
      tcx.fillText(`${currency}${grandTotal.toFixed(2)}`, s(190), s(y + 1));

      if (paidAmt > 0) {
        y += 9.5;
        tcx.font = `400 ${s(3.25)}px ${UNICODE_SANS_STACK}`;
        tcx.fillStyle = '#475569';
        tcx.textAlign = 'left';
        tcx.fillText('Amount Paid:', s(132), s(y));
        tcx.textAlign = 'right';
        tcx.fillText(`${currency}${paidAmt.toFixed(2)}`, s(190), s(y));
        y += 6;
        tcx.font = `700 ${s(3.35)}px ${UNICODE_SANS_STACK}`;
        tcx.fillStyle = '#0f172a';
        tcx.textAlign = 'left';
        tcx.fillText('Balance Due:', s(132), s(y));
        tcx.textAlign = 'right';
        tcx.fillText(`${currency}${balanceDue.toFixed(2)}`, s(190), s(y));
      }

      let footerStartY = Math.max(y + 14, 224);
      if (footerStartY > 250) {
        startNewPage();
        footerStartY = 24;
      }
      const fcx = ctx!;
      if (data.paymentTerms?.trim()) {
        fcx.textAlign = 'left';
        fcx.font = `700 ${s(3.15)}px ${UNICODE_SANS_STACK}`;
        fcx.fillStyle = '#475569';
        fcx.fillText('Payment Terms & Bank Details:', s(16), s(footerStartY));
        fcx.font = `400 ${s(3.05)}px ${UNICODE_SANS_STACK}`;
        fcx.fillStyle = '#64748b';
        const termsLines = wrapCanvasLines(fcx, data.paymentTerms.trim(), s(112));
        termsLines.slice(0, 6).forEach((ln, li) => {
          fcx.fillText(ln, s(16), s(footerStartY + 5 + li * 4.3));
        });
      }

      if (data.authorizedSigner?.trim()) {
        fcx.strokeStyle = '#94a3b8';
        fcx.lineWidth = s(0.35);
        fcx.beginPath();
        fcx.moveTo(s(142), s(footerStartY + 12));
        fcx.lineTo(s(192), s(footerStartY + 12));
        fcx.stroke();
        fcx.textAlign = 'center';
        fcx.font = `700 ${s(3.15)}px ${UNICODE_SANS_STACK}`;
        fcx.fillStyle = '#0f172a';
        fcx.fillText(data.authorizedSigner.trim(), s(167), s(footerStartY + 17), s(52));
        fcx.font = `400 ${s(2.75)}px ${UNICODE_SANS_STACK}`;
        fcx.fillStyle = '#64748b';
        fcx.fillText('Authorized Signatory', s(167), s(footerStartY + 21), s(52));
      }

      flushPage();
      return doc.output('blob');
    } finally {
      if (curCanvas) releaseCanvas(curCanvas);
    }
  }

  // Standard Vector jsPDF Invoice (WinAnsi English/Latin)
  const doc = new jsPDF();

  // Header branding
  doc.setFillColor(r, g, b);
  doc.rect(0, 0, 210, 30, 'F');
  let titleX = 16;
  if (normalizedLogo) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14, 5, 20, 20, 2, 2, 'F');
      const fit = fitImageInBox(normalizedLogo.aspectRatio, 18, 18);
      doc.addImage(normalizedLogo.dataUrl, normalizedLogo.format, 15 + fit.ox, 6 + fit.oy, fit.w, fit.h);
      titleX = 39;
    } catch {
      // skip invalid logo
    }
  }
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(19);
  doc.setFont('helvetica', 'bold');
  doc.text((data.docTypeLabel || 'INVOICE').toUpperCase(), titleX, 19);

  doc.setFontSize(9.5);
  doc.text(`NO: ${data.invoiceNumber || 'INV-2026-001'}`, 194, 14, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Date: ${data.date || '2026-10-25'}`, 194, 21, { align: 'right' });

  // Company and Client info
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(data.companyName || 'Smart Business Corp', 16, 42);
  doc.setFontSize(8.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  const compInfo = [
    data.companyEmail || 'billing@company.com',
    data.companyPhone ? `Tel: ${data.companyPhone}` : '',
    data.companyAddress || '100 Business Parkway',
    data.companyTaxId ? `Tax / GST ID: ${data.companyTaxId}` : '',
    data.dueDate ? `Due Date: ${data.dueDate}` : '',
  ].filter(Boolean).join('\n');
  doc.text(compInfo, 16, 48);

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('BILLED TO:', 120, 42);
  doc.setFontSize(9.2);
  doc.setFont('helvetica', 'bold');
  doc.text(data.clientName || 'Valued Client', 120, 48);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  const clientInfo = [
    data.clientAddress || 'Client Operations Office',
    data.clientEmail || 'finance@client.com',
  ].filter(Boolean).join('\n');
  doc.text(clientInfo, 120, 53);

  // Payment Status Stamp Badge
  if (data.paymentStatus && data.paymentStatus !== 'NONE') {
    const isPaid = data.paymentStatus === 'PAID';
    const isPartial = data.paymentStatus === 'PARTIAL';
    doc.setDrawColor(isPaid ? 5 : isPartial ? 217 : 220, isPaid ? 150 : isPartial ? 119 : 38, isPaid ? 105 : isPartial ? 6 : 38);
    doc.setLineWidth(0.9);
    doc.roundedRect(160, 62, 34, 9, 2, 2, 'D');
    doc.setTextColor(isPaid ? 5 : isPartial ? 217 : 220, isPaid ? 150 : isPartial ? 119 : 38, isPaid ? 105 : isPartial ? 6 : 38);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(data.paymentStatus, 177, 68, { align: 'center' });
  }

  // Items Table Header
  doc.setFillColor(241, 245, 249);
  doc.rect(16, 78, 178, 8.5, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Description', 20, 83.5);
  doc.text('Qty', 122, 83.5);
  doc.text(`Rate (${currency})`, 143, 83.5);
  doc.text(`Amount (${currency})`, 190, 83.5, { align: 'right' });

  let y = 94;
  let subtotal = 0;
  doc.setFont('helvetica', 'normal');

  data.items.forEach((item) => {
    if (y > 245) {
      doc.addPage();
      y = 24;
    }
    const total = item.qty * item.rate;
    subtotal += total;

    doc.setTextColor(51, 65, 85);
    const descLines = doc.splitTextToSize(item.description || 'Service Item', 95);
    doc.text(descLines, 20, y);
    doc.text(item.qty.toString(), 122, y);
    doc.text(`${currency}${item.rate.toFixed(2)}`, 143, y);
    doc.text(`${currency}${total.toFixed(2)}`, 190, y, { align: 'right' });

    const rowHeight = Math.max(10, descLines.length * 5 + 5);
    doc.setDrawColor(226, 232, 240);
    doc.line(16, y + rowHeight - 6, 194, y + rowHeight - 6);
    y += rowHeight;
  });

  const discountPct = Math.max(0, Math.min(100, data.discountPercent || 0));
  const discountAmt = (subtotal * discountPct) / 100;
  const taxable = Math.max(0, subtotal - discountAmt);
  const tax = (taxable * (data.taxRate || 0)) / 100;
  const shipping = Math.max(0, data.shippingCost || 0);
  const grandTotal = taxable + tax + shipping;
  const paidAmt = Math.max(0, data.amountPaid || 0);
  const balanceDue = Math.max(0, grandTotal - paidAmt);

  if (y > 220) {
    doc.addPage();
    y = 24;
  }

  // Totals box
  y += 4;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text('Subtotal:', 135, y);
  doc.text(`${currency}${subtotal.toFixed(2)}`, 190, y, { align: 'right' });

  if (discountAmt > 0) {
    y += 6.5;
    doc.setTextColor(5, 150, 105);
    doc.text(`Discount (${discountPct}%):`, 135, y);
    doc.text(`-${currency}${discountAmt.toFixed(2)}`, 190, y, { align: 'right' });
  }

  y += 6.5;
  doc.setTextColor(100, 116, 139);
  doc.text(`Tax / GST (${data.taxRate}%):`, 135, y);
  doc.text(`${currency}${tax.toFixed(2)}`, 190, y, { align: 'right' });

  if (shipping > 0) {
    y += 6.5;
    doc.text('Shipping / Extra Fee:', 135, y);
    doc.text(`${currency}${shipping.toFixed(2)}`, 190, y, { align: 'right' });
  }

  y += 8;
  doc.setFillColor(248, 250, 252);
  doc.rect(130, y - 5, 64, 9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(r, g, b);
  doc.text('Grand Total:', 135, y + 1);
  doc.text(`${currency}${grandTotal.toFixed(2)}`, 190, y + 1, { align: 'right' });

  if (paidAmt > 0) {
    y += 9;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Amount Paid:', 135, y);
    doc.text(`${currency}${paidAmt.toFixed(2)}`, 190, y, { align: 'right' });
    y += 6;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Balance Due:', 135, y);
    doc.text(`${currency}${balanceDue.toFixed(2)}`, 190, y, { align: 'right' });
  }

  // Payment terms & Authorized Signature (auto-paginate if close to footer watermark)
  let footerStartY = Math.max(y + 14, 224);
  if (footerStartY > 250) {
    doc.addPage();
    footerStartY = 24;
  }
  if (data.paymentTerms) {
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('Payment Terms & Bank Details:', 16, footerStartY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    const termsLines = doc.splitTextToSize(data.paymentTerms, 110);
    doc.text(termsLines, 16, footerStartY + 5);
  }

  if (data.authorizedSigner?.trim()) {
    doc.setDrawColor(148, 163, 184);
    doc.line(142, footerStartY + 12, 192, footerStartY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(data.authorizedSigner.trim(), 167, footerStartY + 17, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Authorized Signatory', 167, footerStartY + 21, { align: 'center' });
  }

  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'normal');
  doc.text('Generated with Smart PDF Studio • Client-Side Document Platform', 105, 284, {
    align: 'center',
  });

  return doc.output('blob');
}

// 15. Multi-Template Resume Builder (Unicode/Hindi Canvas Mode + Vector Mode, WebP-Safe Photo & True Multi-Page Sidebar)
export async function generateResumePdf(data: {
  fullName: string;
  jobTitle: string;
  email: string;
  phone: string;
  location?: string;
  linkedin?: string;
  portfolio?: string;
  summary: string;
  skills: string;
  experience: string;
  projects?: string;
  education: string;
  certifications?: string;
  languages?: string;
  themeColor?: string;
  template?: 'modern' | 'classic' | 'minimal' | 'sidebar';
  fontSize?: number;
  photoDataUrl?: string;
  includeDeclaration?: boolean;
}): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const [r, g, b] = parseHexRgbTuple(data.themeColor, [2, 132, 199]);
  const accentHex = rgbTupleToHex(r, g, b);
  const template = data.template || 'modern';
  const bodyFontSize = data.fontSize || 9.5;

  const normalizedPhoto = data.photoDataUrl
    ? await normalizeEmbeddedImageForPdf(data.photoDataUrl, 600, false)
    : null;

  const contactParts = [
    data.email || 'alex@example.com',
    data.phone || '+1 (555) 234-5678',
    data.location || '',
    data.linkedin || '',
    data.portfolio || '',
  ].filter(Boolean);

  const needsUnicode = anyTextHasUnicode([
    data.fullName,
    data.jobTitle,
    data.email,
    data.phone,
    data.location,
    data.linkedin,
    data.portfolio,
    data.summary,
    data.skills,
    data.experience,
    data.projects,
    data.education,
    data.certifications,
    data.languages,
  ]);

  // Crisp Unicode / Devanagari Multi-Page Canvas Resume Renderer
  if (needsUnicode) {
    const mmW = 210;
    const mmH = 297;
    const scale = isMobileCodeDevice() ? 5.0 : 6.0;
    const W = Math.round(mmW * scale);
    const H = Math.round(mmH * scale);
    const s = (mm: number) => mm * scale;
    const fontStack = template === 'classic' ? UNICODE_SERIF_STACK : UNICODE_SANS_STACK;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    let pageIdx = 0;
    let curCanvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let photoImg: HTMLImageElement | null = null;
    if (normalizedPhoto) {
      try {
        photoImg = await loadImageElement(normalizedPhoto.dataUrl);
      } catch {
        photoImg = null;
      }
    }

    const flushPage = () => {
      if (!curCanvas) return;
      if (pageIdx > 0) doc.addPage('a4', 'portrait');
      doc.addImage(curCanvas.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, mmW, mmH, undefined, 'FAST');
      releaseCanvas(curCanvas);
      curCanvas = null;
      ctx = null;
      pageIdx++;
    };

    const startNewPage = (withSidebarBg = false) => {
      flushPage();
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const cx = c.getContext('2d')!;
      cx.fillStyle = '#ffffff';
      cx.fillRect(0, 0, W, H);
      if (withSidebarBg) {
        cx.fillStyle = '#0f172a';
        cx.fillRect(0, 0, s(68), H);
      }
      cx.textBaseline = 'alphabetic';
      curCanvas = c;
      ctx = cx;
    };

    try {
      const isSidebar = template === 'sidebar';
      startNewPage(isSidebar);
      let y = 20;

      if (isSidebar) {
        const c = ctx!;
        let sy = 18;
        if (photoImg && normalizedPhoto) {
          const fit = fitImageInBox(normalizedPhoto.aspectRatio, 32, 32);
          c.drawImage(photoImg, s(18 + fit.ox), s(sy + fit.oy), s(fit.w), s(fit.h));
          sy += 38;
        }
        c.fillStyle = '#ffffff';
        c.font = `700 ${s(5)}px ${fontStack}`;
        for (const nl of wrapCanvasLines(c, data.fullName || 'Alex Morgan', s(56))) {
          c.fillText(nl, s(8), s(sy));
          sy += 6;
        }
        sy += 2;
        c.fillStyle = accentHex;
        c.font = `600 ${s(3.4)}px ${fontStack}`;
        for (const rl of wrapCanvasLines(c, data.jobTitle || 'Senior Engineer', s(56))) {
          c.fillText(rl, s(8), s(sy));
          sy += 5;
        }
        sy += 6;

        const addSidebarBlock = (lbl: string, txt: string) => {
          if (!txt.trim() || sy > 272) return;
          c.fillStyle = accentHex;
          c.font = `700 ${s(3.1)}px ${fontStack}`;
          c.fillText(lbl.toUpperCase(), s(8), s(sy));
          sy += 4.8;
          c.fillStyle = '#e2e8f0';
          c.font = `400 ${s(2.9)}px ${fontStack}`;
          for (const line of wrapCanvasLines(c, txt, s(54))) {
            if (sy > 286) break;
            c.fillText(line, s(8), s(sy));
            sy += 4.2;
          }
          sy += 6;
        };

        addSidebarBlock('Contact', contactParts.join('\n'));
        addSidebarBlock('Core Skills', data.skills);
        if (data.languages) addSidebarBlock('Languages', data.languages);
        if (data.certifications) addSidebarBlock('Certifications', data.certifications);
      } else if (template === 'classic' || template === 'minimal') {
        const c = ctx!;
        if (photoImg && normalizedPhoto) {
          const fit = fitImageInBox(normalizedPhoto.aspectRatio, 26, 26);
          c.drawImage(photoImg, s(166 + fit.ox), s(12 + fit.oy), s(fit.w), s(fit.h));
        }
        c.fillStyle = '#0f172a';
        c.font = `700 ${s(7.6)}px ${fontStack}`;
        c.fillText(data.fullName || 'Alex Morgan', s(18), s(20), s(photoImg ? 142 : 174));
        c.fillStyle = accentHex;
        c.font = `400 ${s(4.3)}px ${fontStack}`;
        c.fillText(data.jobTitle || 'Senior Software Engineer', s(18), s(27.5), s(photoImg ? 142 : 174));
        c.fillStyle = '#64748b';
        c.font = `400 ${s(3.1)}px ${fontStack}`;
        let cy = 34;
        for (const cl of wrapCanvasLines(c, contactParts.join('  |  '), s(photoImg ? 142 : 174))) {
          c.fillText(cl, s(18), s(cy));
          cy += 4.2;
        }
        c.strokeStyle = accentHex;
        c.lineWidth = s(template === 'classic' ? 0.9 : 0.4);
        c.beginPath();
        c.moveTo(s(18), s(Math.max(42, cy + 2)));
        c.lineTo(s(192), s(Math.max(42, cy + 2)));
        c.stroke();
        y = Math.max(50, cy + 10);
      } else {
        const c = ctx!;
        c.fillStyle = '#07152b';
        c.fillRect(0, 0, W, s(44));
        if (photoImg && normalizedPhoto) {
          const fit = fitImageInBox(normalizedPhoto.aspectRatio, 26, 26);
          c.drawImage(photoImg, s(170 + fit.ox), s(8 + fit.oy), s(fit.w), s(fit.h));
        }
        c.fillStyle = '#ffffff';
        c.font = `700 ${s(7.6)}px ${fontStack}`;
        c.fillText(data.fullName || 'Alex Morgan', s(18), s(18), s(photoImg ? 146 : 174));
        c.fillStyle = accentHex;
        c.font = `400 ${s(4.3)}px ${fontStack}`;
        c.fillText(data.jobTitle || 'Senior Software Engineer', s(18), s(26), s(photoImg ? 146 : 174));
        c.fillStyle = '#cbd5e1';
        c.font = `400 ${s(2.95)}px ${fontStack}`;
        c.fillText(contactParts.join('  •  '), s(18), s(36), s(photoImg ? 146 : 174));
        y = 56;
      }

      const mainX = isSidebar ? 76 : 18;
      const mainW = isSidebar ? 120 : 174;
      const lineStepMm = bodyFontSize * 0.5 + 0.5;

      const addCanvasSection = (title: string, content: string) => {
        if (!content.trim()) return;
        if (y > 262) {
          startNewPage(isSidebar);
          y = 20;
        }
        ctx!.font = `700 ${s(4.0)}px ${fontStack}`;
        ctx!.fillStyle = accentHex;
        ctx!.fillText(title.toUpperCase(), s(mainX), s(y));
        ctx!.strokeStyle = accentHex;
        ctx!.lineWidth = s(0.65);
        ctx!.beginPath();
        ctx!.moveTo(s(mainX), s(y + 2));
        ctx!.lineTo(s(mainX + mainW), s(y + 2));
        ctx!.stroke();
        y += 8.2;

        ctx!.font = `400 ${s(bodyFontSize * 0.36)}px ${fontStack}`;
        ctx!.fillStyle = '#334155';
        const lines = wrapCanvasLines(ctx!, content, s(mainW));
        for (const line of lines) {
          if (y > 278) {
            startNewPage(isSidebar);
            y = 20;
            ctx!.font = `400 ${s(bodyFontSize * 0.36)}px ${fontStack}`;
            ctx!.fillStyle = '#334155';
          }
          ctx!.fillText(line, s(mainX), s(y));
          y += lineStepMm;
        }
        y += 6.5;
      };

      addCanvasSection('Professional Summary', data.summary || 'Results-driven professional with deep experience in delivering scalable software solutions.');
      if (!isSidebar) {
        addCanvasSection('Core Skills & Competencies', data.skills || 'TypeScript, React, Node.js, Architecture, Security.');
      }
      addCanvasSection(isSidebar ? 'Work Experience' : 'Professional Experience', data.experience || 'Lead Architect — Tech Enterprises (2022 - Present)');
      if (data.projects) addCanvasSection('Key Projects & Achievements', data.projects);
      addCanvasSection('Education', data.education || 'B.S. in Computer Science — University of Technology');
      if (!isSidebar && data.certifications) addCanvasSection('Certifications & Awards', data.certifications);
      if (!isSidebar && data.languages) addCanvasSection('Languages', data.languages);
      if (data.includeDeclaration) {
        addCanvasSection('Declaration', 'I hereby declare that all information provided above is accurate and true to the best of my knowledge.');
      }

      flushPage();
      return doc.output('blob');
    } finally {
      if (curCanvas) releaseCanvas(curCanvas);
    }
  }

  // Standard Vector jsPDF Resume (English/Latin)
  const doc = new jsPDF();

  if (template === 'sidebar') {
    const drawSidebarBackdrop = () => {
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, 68, 297, 'F');
    };
    drawSidebarBackdrop();
    let sy = 18;
    if (normalizedPhoto) {
      try {
        const fit = fitImageInBox(normalizedPhoto.aspectRatio, 32, 32);
        doc.addImage(normalizedPhoto.dataUrl, normalizedPhoto.format, 18 + fit.ox, sy + fit.oy, fit.w, fit.h);
        sy += 38;
      } catch {
        // skip
      }
    }
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    const nameL = doc.splitTextToSize(data.fullName || 'Alex Morgan', 56);
    doc.text(nameL, 8, sy);
    sy += nameL.length * 6 + 2;
    doc.setTextColor(r, g, b);
    doc.setFontSize(9.5);
    const roleL = doc.splitTextToSize(data.jobTitle || 'Senior Engineer', 56);
    doc.text(roleL, 8, sy);
    sy += roleL.length * 5 + 8;

    const addSidebarBlock = (lbl: string, txt: string) => {
      if (!txt.trim() || sy > 272) return;
      doc.setTextColor(r, g, b);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(lbl.toUpperCase(), 8, sy);
      sy += 4.5;
      doc.setTextColor(226, 232, 240);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      const lines = doc.splitTextToSize(txt, 54);
      for (const line of lines) {
        if (sy > 286) break;
        doc.text(line, 8, sy);
        sy += 4;
      }
      sy += 7;
    };

    addSidebarBlock('Contact', contactParts.join('\n'));
    addSidebarBlock('Core Skills', data.skills);
    if (data.languages) addSidebarBlock('Languages', data.languages);
    if (data.certifications) addSidebarBlock('Certifications', data.certifications);

    // Main right column with true line-by-line pagination & continued sidebar backdrop
    let ry = 20;
    const addMainSection = (title: string, content: string) => {
      if (!content.trim()) return;
      if (ry > 260) {
        doc.addPage();
        drawSidebarBackdrop();
        ry = 20;
      }
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(r, g, b);
      doc.text(title.toUpperCase(), 76, ry);
      doc.setDrawColor(r, g, b);
      doc.line(76, ry + 2, 196, ry + 2);
      ry += 8;
      doc.setFontSize(bodyFontSize);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      const splitText = doc.splitTextToSize(content, 120);
      for (const line of splitText) {
        if (ry > 278) {
          doc.addPage();
          drawSidebarBackdrop();
          ry = 20;
          doc.setFontSize(bodyFontSize);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(51, 65, 85);
        }
        doc.text(line, 76, ry);
        ry += bodyFontSize * 0.48 + 0.4;
      }
      ry += 7;
    };

    addMainSection('Professional Summary', data.summary);
    addMainSection('Work Experience', data.experience);
    if (data.projects) addMainSection('Key Projects & Achievements', data.projects);
    addMainSection('Education', data.education);
    if (data.includeDeclaration) {
      addMainSection('Declaration', 'I hereby declare that all details furnished above are true and accurate to the best of my knowledge.');
    }
    return doc.output('blob');
  }

  let y = 56;
  if (template === 'classic' || template === 'minimal') {
    const isClassic = template === 'classic';
    const textX = 18;
    if (normalizedPhoto) {
      try {
        const fit = fitImageInBox(normalizedPhoto.aspectRatio, 26, 26);
        doc.addImage(normalizedPhoto.dataUrl, normalizedPhoto.format, 166 + fit.ox, 12 + fit.oy, fit.w, fit.h);
      } catch {
        // skip
      }
    }
    doc.setTextColor(15, 23, 42);
    doc.setFont(isClassic ? 'times' : 'helvetica', 'bold');
    doc.setFontSize(22);
    doc.text(data.fullName || 'Alex Morgan', textX, 20);
    doc.setTextColor(r, g, b);
    doc.setFont(isClassic ? 'times' : 'helvetica', 'normal');
    doc.setFontSize(12);
    doc.text(data.jobTitle || 'Senior Software Engineer', textX, 27);
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(8.5);
    doc.text(contactParts.join('  |  '), textX, 34, { maxWidth: normalizedPhoto ? 142 : 174 });
    doc.setDrawColor(r, g, b);
    doc.setLineWidth(isClassic ? 1.0 : 0.4);
    doc.line(18, 42, 192, 42);
    y = 50;
  } else {
    // Modern top dark banner
    doc.setFillColor(7, 21, 43);
    doc.rect(0, 0, 210, 44, 'F');
    if (normalizedPhoto) {
      try {
        const fit = fitImageInBox(normalizedPhoto.aspectRatio, 26, 26);
        doc.addImage(normalizedPhoto.dataUrl, normalizedPhoto.format, 170 + fit.ox, 8 + fit.oy, fit.w, fit.h);
      } catch {
        // skip
      }
    }
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.text(data.fullName || 'Alex Morgan', 18, 18);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(r, g, b);
    doc.text(data.jobTitle || 'Senior Software Engineer', 18, 26);
    doc.setFontSize(8.2);
    doc.setTextColor(203, 213, 225);
    doc.text(contactParts.join('  •  '), 18, 36, { maxWidth: normalizedPhoto ? 145 : 174 });
  }

  const addSection = (title: string, content: string) => {
    if (!content.trim()) return;
    if (y > 260) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(11.5);
    doc.setFont(template === 'classic' ? 'times' : 'helvetica', 'bold');
    doc.setTextColor(r, g, b);
    doc.text(title.toUpperCase(), 18, y);

    doc.setDrawColor(r, g, b);
    doc.setLineWidth(0.7);
    doc.line(18, y + 2, 192, y + 2);
    y += 8.5;

    doc.setFontSize(bodyFontSize);
    doc.setFont(template === 'classic' ? 'times' : 'helvetica', 'normal');
    doc.setTextColor(51, 65, 85);

    const splitText = doc.splitTextToSize(content, 174);
    for (const line of splitText) {
      if (y > 276) {
        doc.addPage();
        y = 20;
      }
      doc.text(line, 18, y);
      y += bodyFontSize * 0.48 + 0.4;
    }
    y += 7;
  };

  addSection('Professional Summary', data.summary || 'Results-driven professional with deep experience in delivering scalable software solutions.');
  addSection('Core Skills & Competencies', data.skills || 'TypeScript, React, Node.js, Architecture, Security.');
  addSection('Professional Experience', data.experience || 'Lead Architect — Tech Enterprises (2022 - Present)');
  if (data.projects) addSection('Key Projects & Achievements', data.projects);
  addSection('Education', data.education || 'B.S. in Computer Science — University of Technology');
  if (data.certifications) addSection('Certifications & Awards', data.certifications);
  if (data.languages) addSection('Languages', data.languages);
  if (data.includeDeclaration) {
    addSection('Declaration', 'I hereby declare that all information provided above is accurate and true to the best of my knowledge.');
  }

  return doc.output('blob');
}

// 16. Award Certificate Studio Engine (Smart Design Image Analyzer, 7 Borders, 8 Themes, 5 Seals & HD WYSIWYG Renderer)
export interface CertificateImageAnalysis {
  primaryColor: string;
  accentColor: string;
  suggestedTextColor: string;
  isDark: boolean;
  suggestedOrientation: 'landscape' | 'portrait';
  hasBorderFrame: boolean;
}

export interface CertificateDesignData {
  recipientName: string;
  title: string;
  reason: string;
  date: string;
  issuer: string;
  issuerTitle?: string;
  signerTwo?: string;
  signerTwoTitle?: string;
  organizationName?: string;
  subHeader?: string;
  presentationLine?: string;
  courseOrEvent?: string;
  certificateId?: string;
  sealText?: string;
  orientation?: 'landscape' | 'portrait';
  style?: 'gold' | 'navy' | 'emerald' | 'crimson' | 'midnight' | 'indigo' | 'rose' | 'custom';
  customBorderColor?: string;
  accentColor?: string;
  textColor?: string;
  bgStyle?: 'white' | 'ivory' | 'cream' | 'gradient-glow' | 'slate-dark' | 'marble-tint';
  borderPattern?:
    | 'double-classic'
    | 'royal-corners'
    | 'guilloche-diploma'
    | 'modern-ribbon'
    | 'gold-foil-arch'
    | 'minimal-hairline'
    | 'none';
  fontStyle?: 'royal-serif' | 'calligraphic' | 'modern-sans' | 'editorial-mix' | 'classic-mono';
  sealStyle?: 'gold-ribbon' | 'wax-emblem' | 'laurel-wreath' | 'verified-stamp' | 'none';
  recipientStyle?: 'classic-underline' | 'bold-plain' | 'highlight-pill' | 'italic-flourish';
  showSeal?: boolean;
  logoDataUrl?: string;
  designImageDataUrl?: string;
  designImageMode?: 'template-overlay' | 'inspired-theme' | 'photo-watermark' | 'corner-emblem';
  designVeilOpacity?: number;
  contentPadding?: 'tight' | 'normal' | 'wide';
  watermarkText?: string;
  ribbonLabel?: string;
  useCursiveSignatures?: boolean;
}

export async function analyzeCertificateDesignImage(dataUrl: string): Promise<CertificateImageAnalysis> {
  const img = await loadImageElement(dataUrl);
  const suggestedOrientation: 'landscape' | 'portrait' = img.width >= img.height ? 'landscape' : 'portrait';

  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  let data: Uint8ClampedArray;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, size, size);
    data = ctx.getImageData(0, 0, size, size).data;
  } finally {
    releaseCanvas(c);
  }

  const buckets = new Map<string, { count: number; score: number; r: number; g: number; b: number }>();
  let centerLumSum = 0;
  let centerCount = 0;
  let centerLumSqSum = 0;
  let edgeLumSum = 0;
  let edgeCount = 0;
  let edgeLumSqSum = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const a = data[idx + 3];
      if (a < 30) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      const isEdge = x < size * 0.14 || x > size * 0.86 || y < size * 0.14 || y > size * 0.86;
      const isCenter = x >= size * 0.22 && x <= size * 0.78 && y >= size * 0.22 && y <= size * 0.78;
      if (isCenter) {
        centerLumSum += lum;
        centerLumSqSum += lum * lum;
        centerCount++;
      }
      if (isEdge) {
        edgeLumSum += lum;
        edgeLumSqSum += lum * lum;
        edgeCount++;
      }

      // Skip pure white/near-white background & dead black shadows when mining vibrant theme palette
      if (lum > 242 || lum < 16) continue;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      const weight = (1 + sat * 3.4) * (isEdge ? 1.55 : 1.0);

      const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.count += 1;
        existing.score += weight;
        existing.r += r;
        existing.g += g;
        existing.b += b;
      } else {
        buckets.set(key, { count: 1, score: weight, r, g, b });
      }
    }
  }

  const avgCenterLum = centerCount > 0 ? centerLumSum / centerCount : 240;
  const centerVar = centerCount > 0 ? Math.max(0, centerLumSqSum / centerCount - avgCenterLum * avgCenterLum) : 0;
  const avgEdgeLum = edgeCount > 0 ? edgeLumSum / edgeCount : 220;
  const edgeVar = edgeCount > 0 ? Math.max(0, edgeLumSqSum / edgeCount - avgEdgeLum * avgEdgeLum) : 0;
  const hasBorderFrame = Math.abs(avgEdgeLum - avgCenterLum) > 22 || edgeVar > centerVar * 1.45;
  const isDark = avgCenterLum < 126;

  const sorted = Array.from(buckets.values()).sort((a, b) => b.score - a.score);
  let primaryRgb: [number, number, number] = isDark ? [212, 175, 55] : [7, 42, 102];
  let accentRgb: [number, number, number] = [217, 119, 6];

  if (sorted.length > 0) {
    const top = sorted[0];
    primaryRgb = [top.r / top.count, top.g / top.count, top.b / top.count];
    const second = sorted.find((bItem) => {
      const ar = bItem.r / bItem.count;
      const ag = bItem.g / bItem.count;
      const ab = bItem.b / bItem.count;
      const dist = Math.hypot(ar - primaryRgb[0], ag - primaryRgb[1], ab - primaryRgb[2]);
      return dist >= 65;
    });
    if (second) {
      accentRgb = [second.r / second.count, second.g / second.count, second.b / second.count];
    } else {
      accentRgb = isDark
        ? [Math.min(255, primaryRgb[0] + 45), Math.min(255, primaryRgb[1] + 45), Math.min(255, primaryRgb[2] + 35)]
        : [217, 119, 6];
    }
  }

  return {
    primaryColor: rgbTupleToHex(primaryRgb[0], primaryRgb[1], primaryRgb[2]),
    accentColor: rgbTupleToHex(accentRgb[0], accentRgb[1], accentRgb[2]),
    suggestedTextColor: isDark ? '#f8fafc' : '#0f172a',
    isDark,
    suggestedOrientation,
    hasBorderFrame,
  };
}

export async function renderCertificateToCanvas(
  data: CertificateDesignData,
  options?: { canvas?: HTMLCanvasElement; scale?: number }
): Promise<HTMLCanvasElement> {
  const orientation = data.orientation || 'landscape';
  const mmW = orientation === 'landscape' ? 297 : 210;
  const mmH = orientation === 'landscape' ? 210 : 297;
  const scale = options?.scale ?? 7.2;
  const W = Math.round(mmW * scale);
  const H = Math.round(mmH * scale);
  const s = (mm: number) => mm * scale;

  const canvas = options?.canvas || document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  // 1. Resolve Theme Palette
  const themeMap: Record<string, { primary: string; accent: string; darkInk: string; lightInk: string }> = {
    gold: { primary: '#b45309', accent: '#eab308', darkInk: '#1e1b18', lightInk: '#fefce8' },
    navy: { primary: '#072a66', accent: '#0284c7', darkInk: '#0f172a', lightInk: '#f8fafc' },
    emerald: { primary: '#047857', accent: '#d97706', darkInk: '#064e3b', lightInk: '#ecfdf5' },
    crimson: { primary: '#991b1b', accent: '#d97706', darkInk: '#1f1215', lightInk: '#fef2f2' },
    midnight: { primary: '#d4af37', accent: '#f59e0b', darkInk: '#f8fafc', lightInk: '#fef9c3' },
    indigo: { primary: '#3730a3', accent: '#06b6d4', darkInk: '#1e1b4b', lightInk: '#eef2ff' },
    rose: { primary: '#9d174d', accent: '#d97706', darkInk: '#2a0e1a', lightInk: '#fdf2f8' },
    custom: {
      primary: data.customBorderColor || '#072a66',
      accent: data.accentColor || '#eab308',
      darkInk: '#0f172a',
      lightInk: '#f8fafc',
    },
  };
  const chosenTheme = themeMap[data.style || 'gold'] || themeMap.gold;
  const primaryHex =
    data.style === 'custom' && data.customBorderColor ? data.customBorderColor : chosenTheme.primary;
  const accentHex = data.accentColor || chosenTheme.accent;
  const isDarkPaper = data.bgStyle === 'slate-dark' || data.style === 'midnight';
  const inkHex = data.textColor || (isDarkPaper ? '#f8fafc' : chosenTheme.darkInk);
  const [ir, ig, ib] = parseHexRgbTuple(inkHex, isDarkPaper ? [248, 250, 252] : [15, 23, 42]);
  const mutedInk = `rgba(${ir}, ${ig}, ${ib}, 0.68)`;
  const subtleInk = `rgba(${ir}, ${ig}, ${ib}, 0.52)`;
  const [pr, pg, pb] = parseHexRgbTuple(primaryHex, [180, 83, 9]);
  const [ar, ag, ab] = parseHexRgbTuple(accentHex, [234, 179, 8]);

  // 2. Backdrop Paper Finish
  const bgStyle = data.bgStyle || (data.style === 'midnight' ? 'slate-dark' : 'ivory');
  if (bgStyle === 'slate-dark') {
    const grad = ctx.createRadialGradient(W / 2, H / 2, s(12), W / 2, H / 2, Math.max(W, H) * 0.72);
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(1, '#090e1a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  } else if (bgStyle === 'ivory') {
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, W, H);
  } else if (bgStyle === 'cream') {
    ctx.fillStyle = '#fef7e6';
    ctx.fillRect(0, 0, W, H);
  } else if (bgStyle === 'gradient-glow') {
    const grad = ctx.createRadialGradient(W / 2, H / 2, s(15), W / 2, H / 2, Math.max(W, H) * 0.7);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.7, '#f8fafc');
    grad.addColorStop(1, `rgba(${pr}, ${pg}, ${pb}, 0.14)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  } else if (bgStyle === 'marble-tint') {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, 0.045)`;
    ctx.lineWidth = s(0.35);
    for (let d = -H; d < W + H; d += s(9)) {
      ctx.beginPath();
      ctx.moveTo(d, 0);
      ctx.lineTo(d + H * 0.45, H);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
  }

  // 3. Uploaded Reference / Background Design Image Integration
  let designImg: HTMLImageElement | null = null;
  if (data.designImageDataUrl) {
    try {
      designImg = await loadImageElement(data.designImageDataUrl);
    } catch {
      designImg = null;
    }
  }
  const designMode = data.designImageMode || 'template-overlay';

  if (designImg) {
    if (designMode === 'template-overlay') {
      // Draw uploaded certificate design full-bleed cover
      const imgAspect = designImg.width / designImg.height;
      const canvasAspect = W / H;
      let drawW = W;
      let drawH = H;
      let dx = 0;
      let dy = 0;
      if (imgAspect > canvasAspect) {
        drawW = H * imgAspect;
        dx = (W - drawW) / 2;
      } else {
        drawH = W / imgAspect;
        dy = (H - drawH) / 2;
      }
      ctx.drawImage(designImg, dx, dy, drawW, drawH);

      // Soft center safe-zone readability veil so written certificate text stays sharp & legible
      const veilOpacity = Math.max(0, Math.min(0.9, data.designVeilOpacity ?? 0.42));
      if (veilOpacity > 0.01) {
        const veilPad = s(data.contentPadding === 'wide' ? 28 : data.contentPadding === 'tight' ? 14 : 20);
        ctx.save();
        ctx.fillStyle = isDarkPaper ? `rgba(10, 15, 28, ${veilOpacity})` : `rgba(255, 255, 255, ${veilOpacity})`;
        const rx = veilPad;
        const ry = veilPad;
        const rw = W - veilPad * 2;
        const rh = H - veilPad * 2;
        const rad = s(4);
        ctx.beginPath();
        ctx.moveTo(rx + rad, ry);
        ctx.lineTo(rx + rw - rad, ry);
        ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rad);
        ctx.lineTo(rx + rw, ry + rh - rad);
        ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rad, ry + rh);
        ctx.lineTo(rx + rad, ry + rh);
        ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad);
        ctx.lineTo(rx, ry + rad);
        ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else if (designMode === 'photo-watermark') {
      ctx.save();
      ctx.globalAlpha = Math.max(0.08, Math.min(0.45, 1 - (data.designVeilOpacity ?? 0.72)));
      const inset = s(12);
      const availW = W - inset * 2;
      const availH = H - inset * 2;
      const sc = Math.max(availW / designImg.width, availH / designImg.height);
      const dw = designImg.width * sc;
      const dh = designImg.height * sc;
      ctx.beginPath();
      ctx.rect(inset, inset, availW, availH);
      ctx.clip();
      ctx.drawImage(designImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
      ctx.restore();
    } else if (designMode === 'inspired-theme') {
      // Soft atmospheric corner aura synthesized from the uploaded image palette
      ctx.save();
      const tlGlow = ctx.createRadialGradient(0, 0, s(4), 0, 0, s(95));
      tlGlow.addColorStop(0, `rgba(${pr}, ${pg}, ${pb}, 0.16)`);
      tlGlow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = tlGlow;
      ctx.fillRect(0, 0, W, H);
      const brGlow = ctx.createRadialGradient(W, H, s(4), W, H, s(95));
      brGlow.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.18)`);
      brGlow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = brGlow;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // 4. Optional Subtle Watermark
  if (data.watermarkText?.trim()) {
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 10);
    ctx.font = `800 ${s(26)}px Georgia, serif`;
    ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, 0.065)`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.watermarkText.trim().toUpperCase(), 0, 0, W * 0.78);
    ctx.restore();
  }

  // 5. Ornamental Border & Frame Patterns
  const borderPattern = data.borderPattern || 'royal-corners';
  const mOuter = s(10);
  const mInner = s(14.5);

  if (borderPattern === 'double-classic') {
    ctx.strokeStyle = primaryHex;
    ctx.lineWidth = s(2.4);
    ctx.strokeRect(mOuter, mOuter, W - mOuter * 2, H - mOuter * 2);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = s(0.8);
    ctx.strokeRect(mInner, mInner, W - mInner * 2, H - mInner * 2);
  } else if (borderPattern === 'royal-corners') {
    ctx.strokeStyle = primaryHex;
    ctx.lineWidth = s(2.2);
    ctx.strokeRect(mOuter, mOuter, W - mOuter * 2, H - mOuter * 2);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = s(0.75);
    ctx.strokeRect(mInner, mInner, W - mInner * 2, H - mInner * 2);

    // Ornate corner flourishes in all 4 corners
    const arm = s(18);
    const drawCorner = (cx0: number, cy0: number, sx: number, sy: number) => {
      ctx.save();
      ctx.strokeStyle = primaryHex;
      ctx.fillStyle = accentHex;
      ctx.lineWidth = s(1.6);
      ctx.beginPath();
      ctx.moveTo(cx0, cy0 + sy * arm);
      ctx.lineTo(cx0, cy0);
      ctx.lineTo(cx0 + sx * arm, cy0);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx0 + sx * s(4), cy0 + sy * s(4), s(2.4), 0, Math.PI * 2);
      ctx.fill();

      ctx.lineWidth = s(0.8);
      ctx.strokeStyle = accentHex;
      ctx.beginPath();
      ctx.moveTo(cx0 + sx * s(8.5), cy0 + sy * s(3));
      ctx.lineTo(cx0 + sx * s(14), cy0 + sy * s(3));
      ctx.moveTo(cx0 + sx * s(3), cy0 + sy * s(8.5));
      ctx.lineTo(cx0 + sx * s(3), cy0 + sy * s(14));
      ctx.stroke();
      ctx.restore();
    };
    const insetC = s(12.2);
    drawCorner(insetC, insetC, 1, 1);
    drawCorner(W - insetC, insetC, -1, 1);
    drawCorner(insetC, H - insetC, 1, -1);
    drawCorner(W - insetC, H - insetC, -1, -1);
  } else if (borderPattern === 'guilloche-diploma') {
    ctx.strokeStyle = primaryHex;
    ctx.lineWidth = s(1.8);
    ctx.strokeRect(mOuter, mOuter, W - mOuter * 2, H - mOuter * 2);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = s(0.65);
    ctx.strokeRect(s(16), s(16), W - s(32), H - s(32));

    // Guilloche diamond chain along outer margin
    ctx.save();
    ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, 0.55)`;
    ctx.lineWidth = s(0.55);
    const step = s(6);
    const band = s(13);
    for (let x = s(15); x <= W - s(15); x += step) {
      ctx.beginPath();
      ctx.moveTo(x, band - s(2));
      ctx.lineTo(x + s(2), band);
      ctx.lineTo(x, band + s(2));
      ctx.lineTo(x - s(2), band);
      ctx.closePath();
      ctx.stroke();

      const yb = H - band;
      ctx.beginPath();
      ctx.moveTo(x, yb - s(2));
      ctx.lineTo(x + s(2), yb);
      ctx.lineTo(x, yb + s(2));
      ctx.lineTo(x - s(2), yb);
      ctx.closePath();
      ctx.stroke();
    }
    for (let y = s(15); y <= H - s(15); y += step) {
      ctx.beginPath();
      ctx.moveTo(band - s(2), y);
      ctx.lineTo(band, y + s(2));
      ctx.lineTo(band + s(2), y);
      ctx.lineTo(band, y - s(2));
      ctx.closePath();
      ctx.stroke();

      const xr = W - band;
      ctx.beginPath();
      ctx.moveTo(xr - s(2), y);
      ctx.lineTo(xr, y + s(2));
      ctx.lineTo(xr + s(2), y);
      ctx.lineTo(xr, y - s(2));
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  } else if (borderPattern === 'modern-ribbon') {
    // Diagonal corner triangles + sleek hairline border
    ctx.save();
    ctx.fillStyle = primaryHex;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(s(48), 0);
    ctx.lineTo(0, s(48));
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(W, H);
    ctx.lineTo(W - s(48), H);
    ctx.lineTo(W, H - s(48));
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(s(50), 0);
    ctx.lineTo(s(57), 0);
    ctx.lineTo(0, s(57));
    ctx.lineTo(0, s(50));
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(W - s(50), H);
    ctx.lineTo(W - s(57), H);
    ctx.lineTo(W, H - s(57));
    ctx.lineTo(W, H - s(50));
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, 0.45)`;
    ctx.lineWidth = s(0.9);
    ctx.strokeRect(s(12), s(12), W - s(24), H - s(24));
    ctx.restore();
  } else if (borderPattern === 'gold-foil-arch') {
    ctx.save();
    ctx.fillStyle = primaryHex;
    ctx.fillRect(0, 0, W, s(6.5));
    ctx.fillRect(0, H - s(6.5), W, s(6.5));
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, s(6.5), W, s(1.8));
    ctx.fillRect(0, H - s(8.3), W, s(1.8));
    ctx.strokeStyle = primaryHex;
    ctx.lineWidth = s(0.8);
    ctx.strokeRect(s(13), s(14), W - s(26), H - s(28));
    ctx.restore();
  } else if (borderPattern === 'minimal-hairline') {
    ctx.save();
    ctx.strokeStyle = primaryHex;
    ctx.lineWidth = s(0.9);
    ctx.strokeRect(s(12), s(12), W - s(24), H - s(24));
    ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.7)`;
    ctx.lineWidth = s(0.45);
    ctx.strokeRect(s(15), s(15), W - s(30), H - s(30));
    ctx.restore();
  }

  // 6. Typography Pairings (Full Latin + Devanagari Support)
  const fontStyle = data.fontStyle || 'royal-serif';
  const serifStack = '"Noto Serif Devanagari", Georgia, "Times New Roman", serif';
  const sansStack = '"Noto Sans Devanagari", "Segoe UI", system-ui, -apple-system, sans-serif';
  const monoStack = '"Courier New", "Noto Sans Mono", monospace';
  const headingFont =
    fontStyle === 'modern-sans'
      ? sansStack
      : fontStyle === 'classic-mono'
        ? monoStack
        : serifStack;
  const bodyFont =
    fontStyle === 'royal-serif' || fontStyle === 'calligraphic'
      ? serifStack
      : fontStyle === 'classic-mono'
        ? monoStack
        : sansStack;
  const isCalligraphic = fontStyle === 'calligraphic';

  // 7. Layout Coordinates
  const padMm = data.contentPadding === 'wide' ? 32 : data.contentPadding === 'tight' ? 18 : 24;
  const contentMaxW = W - s(padMm * 2);
  const cx = W / 2;
  let cursorY = s(orientation === 'landscape' ? (data.contentPadding === 'wide' ? 27 : 22) : 29);

  // Optional Ribbon Label at top
  if (data.ribbonLabel?.trim()) {
    const label = data.ribbonLabel.trim().toUpperCase();
    ctx.font = `700 ${s(3.2)}px ${sansStack}`;
    const pillW = Math.min(contentMaxW * 0.7, ctx.measureText(label).width + s(12));
    const pillH = s(6.2);
    ctx.save();
    ctx.fillStyle = primaryHex;
    drawRoundedRectPath(ctx, cx - pillW / 2, cursorY, pillW, pillH, s(3.1));
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cursorY + pillH / 2 + s(0.15));
    ctx.restore();
    cursorY += pillH + s(3.5);
  }

  // Optional Logo OR corner-emblem uploaded design
  const crestUrl = data.logoDataUrl || (designImg && designMode === 'corner-emblem' ? data.designImageDataUrl : '');
  if (crestUrl) {
    try {
      const crestImg = await loadImageElement(crestUrl);
      const box = s(orientation === 'landscape' ? 17 : 20);
      const ratio = Math.min(box / crestImg.width, box / crestImg.height);
      const dw = crestImg.width * ratio;
      const dh = crestImg.height * ratio;
      if (!data.logoDataUrl && designMode === 'corner-emblem') {
        ctx.save();
        const r = box * 0.56;
        ctx.beginPath();
        ctx.arc(cx, cursorY + r, r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.save();
        ctx.clip();
        ctx.drawImage(crestImg, cx - r, cursorY, r * 2, r * 2);
        ctx.restore();
        ctx.strokeStyle = accentHex;
        ctx.lineWidth = s(0.9);
        ctx.stroke();
        ctx.restore();
        cursorY += r * 2 + s(3.5);
      } else {
        ctx.drawImage(crestImg, cx - dw / 2, cursorY, dw, dh);
        cursorY += dh + s(3.5);
      }
    } catch {
      // ignore invalid crest image
    }
  }

  // Organization Name
  if (data.organizationName?.trim()) {
    ctx.font = `700 ${s(4.3)}px ${sansStack}`;
    ctx.fillStyle = primaryHex;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(data.organizationName.trim().toUpperCase(), cx, cursorY + s(4), contentMaxW);
    cursorY += s(7);
  }

  // Main Certificate Title
  const titleFontSize = s(orientation === 'landscape' ? 10.8 : 9.2);
  ctx.font = `${isCalligraphic ? 'italic ' : ''}800 ${titleFontSize}px ${headingFont}`;
  ctx.fillStyle = inkHex;
  ctx.textAlign = 'center';
  const titleLines = wrapCanvasLines(ctx, (data.title || 'CERTIFICATE OF ACHIEVEMENT').trim(), contentMaxW);
  for (const tl of titleLines.slice(0, 2)) {
    ctx.fillText(tl, cx, cursorY + titleFontSize * 0.88);
    cursorY += titleFontSize * 1.15;
  }

  // Decorative divider under title
  ctx.save();
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = s(0.65);
  const divHalf = s(28);
  ctx.beginPath();
  ctx.moveTo(cx - divHalf, cursorY + s(1.5));
  ctx.lineTo(cx - s(4), cursorY + s(1.5));
  ctx.moveTo(cx + s(4), cursorY + s(1.5));
  ctx.lineTo(cx + divHalf, cursorY + s(1.5));
  ctx.stroke();
  ctx.fillStyle = primaryHex;
  ctx.beginPath();
  ctx.moveTo(cx, cursorY - s(0.3));
  ctx.lineTo(cx + s(2.2), cursorY + s(1.5));
  ctx.lineTo(cx, cursorY + s(3.3));
  ctx.lineTo(cx - s(2.2), cursorY + s(1.5));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  cursorY += s(8);

  // Sub-Header / Presentation line
  const subText = (data.subHeader || data.presentationLine || 'THIS CERTIFICATE IS PROUDLY PRESENTED TO').trim();
  if (subText) {
    ctx.font = `600 ${s(3.8)}px ${sansStack}`;
    ctx.fillStyle = mutedInk;
    ctx.textAlign = 'center';
    ctx.fillText(subText, cx, cursorY + s(3.5), contentMaxW);
    cursorY += s(9.5);
  }

  // Recipient Name
  const recStyle = data.recipientStyle || 'classic-underline';
  const recFontSize = s(orientation === 'landscape' ? 13.8 : 11.4);
  const recItalic = isCalligraphic || recStyle === 'italic-flourish' ? 'italic ' : '';
  ctx.font = `${recItalic}800 ${recFontSize}px ${headingFont}`;
  const recText = (data.recipientName || 'Recipient Name').trim();
  const measuredRecW = Math.min(contentMaxW * 0.88, ctx.measureText(recText).width + s(16));

  if (recStyle === 'highlight-pill') {
    ctx.save();
    ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, 0.11)`;
    ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.5)`;
    ctx.lineWidth = s(0.5);
    drawRoundedRectPath(ctx, cx - measuredRecW / 2, cursorY - s(1.5), measuredRecW, recFontSize * 1.38, s(3));
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  ctx.fillStyle = isDarkPaper ? accentHex : primaryHex;
  ctx.textAlign = 'center';
  ctx.fillText(recText, cx, cursorY + recFontSize * 0.92, contentMaxW);
  cursorY += recFontSize * 1.2;

  if (recStyle === 'classic-underline' || recStyle === 'italic-flourish') {
    const lineHalf = Math.max(s(42), Math.min(contentMaxW * 0.42, measuredRecW / 2));
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = s(0.7);
    ctx.beginPath();
    ctx.moveTo(cx - lineHalf, cursorY);
    ctx.lineTo(cx + lineHalf, cursorY);
    ctx.stroke();
  }
  cursorY += s(7.5);

  // Course / Program Name
  if (data.courseOrEvent?.trim()) {
    const courseSz = s(4.8);
    ctx.font = `700 ${courseSz}px ${bodyFont}`;
    ctx.fillStyle = inkHex;
    ctx.textAlign = 'center';
    const cLines = wrapCanvasLines(ctx, data.courseOrEvent.trim(), contentMaxW * 0.9);
    for (const cl of cLines.slice(0, 2)) {
      ctx.fillText(cl, cx, cursorY + courseSz * 0.85);
      cursorY += courseSz * 1.3;
    }
    cursorY += s(2.5);
  }

  // Citation / Reason Paragraph
  const reasonSz = s(4.1);
  ctx.font = `400 ${reasonSz}px ${bodyFont}`;
  ctx.fillStyle = mutedInk;
  ctx.textAlign = 'center';
  const reasonStr =
    data.reason?.trim() ||
    'For outstanding commitment, continuous technical excellence, and dedication to high quality standards.';
  const reasonLines = wrapCanvasLines(ctx, reasonStr, contentMaxW * 0.84);
  const footerTopY = H - s(orientation === 'landscape' ? 44 : 52);
  for (const rl of reasonLines.slice(0, 4)) {
    if (cursorY + reasonSz * 1.4 > footerTopY) break;
    ctx.fillText(rl, cx, cursorY + reasonSz * 0.85);
    cursorY += reasonSz * 1.42;
  }

  // 8. Signatories + Official Seal Footer Zone
  const signY = H - s(orientation === 'landscape' ? 31 : 37);
  const leftSignX = Math.max(s(padMm + 28), W * 0.23);
  const rightSignX = Math.min(W - s(padMm + 28), W * 0.77);

  const drawSignatureFlourish = (x: number, yBase: number, nameStr: string) => {
    if (data.useCursiveSignatures === false || !nameStr.trim()) return;
    ctx.save();
    ctx.font = `italic 600 ${s(5.4)}px Georgia, "Brush Script MT", serif`;
    ctx.fillStyle = isDarkPaper ? 'rgba(248,250,252,0.82)' : `rgba(${pr}, ${pg}, ${pb}, 0.82)`;
    ctx.textAlign = 'center';
    ctx.fillText(nameStr.trim().split(' ').slice(0, 2).join(' '), x, yBase - s(2.6), s(50));
    ctx.restore();
  };

  // Left Signer OR Issue Date
  if (data.signerTwo?.trim()) {
    drawSignatureFlourish(leftSignX, signY, data.signerTwo);
    ctx.strokeStyle = subtleInk;
    ctx.lineWidth = s(0.5);
    ctx.beginPath();
    ctx.moveTo(leftSignX - s(26), signY);
    ctx.lineTo(leftSignX + s(26), signY);
    ctx.stroke();
    ctx.font = `700 ${s(3.8)}px ${bodyFont}`;
    ctx.fillStyle = inkHex;
    ctx.textAlign = 'center';
    ctx.fillText(data.signerTwo.trim(), leftSignX, signY + s(4.8), s(58));
    ctx.font = `400 ${s(3.2)}px ${bodyFont}`;
    ctx.fillStyle = mutedInk;
    ctx.fillText(data.signerTwoTitle?.trim() || 'Program Coordinator', leftSignX, signY + s(9), s(58));
  } else {
    ctx.font = `700 ${s(3.8)}px ${bodyFont}`;
    ctx.fillStyle = inkHex;
    ctx.textAlign = 'center';
    ctx.fillText(data.date || 'October 25, 2026', leftSignX, signY - s(2.2), s(58));
    ctx.strokeStyle = subtleInk;
    ctx.lineWidth = s(0.5);
    ctx.beginPath();
    ctx.moveTo(leftSignX - s(26), signY);
    ctx.lineTo(leftSignX + s(26), signY);
    ctx.stroke();
    ctx.font = `400 ${s(3.2)}px ${bodyFont}`;
    ctx.fillStyle = mutedInk;
    ctx.fillText('Date of Issue', leftSignX, signY + s(5), s(58));
  }

  // Right Signer
  const issuerName = data.issuer || 'Director of Operations';
  drawSignatureFlourish(rightSignX, signY, issuerName);
  ctx.strokeStyle = subtleInk;
  ctx.lineWidth = s(0.5);
  ctx.beginPath();
  ctx.moveTo(rightSignX - s(26), signY);
  ctx.lineTo(rightSignX + s(26), signY);
  ctx.stroke();
  ctx.font = `700 ${s(3.8)}px ${bodyFont}`;
  ctx.fillStyle = inkHex;
  ctx.textAlign = 'center';
  ctx.fillText(issuerName, rightSignX, signY + s(4.8), s(58));
  ctx.font = `400 ${s(3.2)}px ${bodyFont}`;
  ctx.fillStyle = mutedInk;
  ctx.fillText(data.issuerTitle?.trim() || 'Authorized Signatory', rightSignX, signY + s(9), s(58));

  // Center Official Seal / Ribbon / Wreath
  const sealStyle = data.showSeal === false ? 'none' : data.sealStyle || 'gold-ribbon';
  if (sealStyle !== 'none') {
    const sy = signY - s(1);
    const sr = s(10.5);
    const sealParts = (data.sealText || 'OFFICIAL SEAL').trim().split(/\s+/).slice(0, 2);

    ctx.save();
    if (sealStyle === 'gold-ribbon') {
      // Twin hanging ribbons
      ctx.fillStyle = primaryHex;
      ctx.beginPath();
      ctx.moveTo(cx - s(4.5), sy + sr * 0.4);
      ctx.lineTo(cx - s(8.5), sy + sr + s(7));
      ctx.lineTo(cx - s(4.2), sy + sr + s(4.8));
      ctx.lineTo(cx - s(1.2), sy + sr + s(7));
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(cx + s(4.5), sy + sr * 0.4);
      ctx.lineTo(cx + s(1.2), sy + sr + s(7));
      ctx.lineTo(cx + s(4.2), sy + sr + s(4.8));
      ctx.lineTo(cx + s(8.5), sy + sr + s(7));
      ctx.closePath();
      ctx.fill();

      // Starburst / Scalloped gold medal
      const pts = 24;
      ctx.fillStyle = accentHex;
      ctx.beginPath();
      for (let i = 0; i < pts * 2; i++) {
        const rad = i % 2 === 0 ? sr * 1.12 : sr * 0.94;
        const ang = (Math.PI * i) / pts;
        const px = cx + Math.cos(ang) * rad;
        const py = sy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = primaryHex;
      ctx.beginPath();
      ctx.arc(cx, sy, sr * 0.78, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = s(0.35);
      ctx.beginPath();
      ctx.arc(cx, sy, sr * 0.68, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${s(2.6)}px ${sansStack}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (sealParts[1]) {
        ctx.fillText(sealParts[0].toUpperCase(), cx, sy - s(1.6), sr * 1.2);
        ctx.fillText(sealParts[1].toUpperCase(), cx, sy + s(1.8), sr * 1.2);
      } else {
        ctx.fillText((sealParts[0] || 'OFFICIAL').toUpperCase(), cx, sy, sr * 1.2);
      }
    } else if (sealStyle === 'laurel-wreath') {
      ctx.strokeStyle = accentHex;
      ctx.fillStyle = accentHex;
      ctx.lineWidth = s(0.9);
      for (let side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(cx, sy, sr * 0.95, side === -1 ? Math.PI * 0.65 : -Math.PI * 0.35, side === -1 ? Math.PI * 1.35 : Math.PI * 0.35);
        ctx.stroke();
        for (let k = 0; k < 6; k++) {
          const ang = (side === -1 ? Math.PI * 0.72 : -Math.PI * 0.28) + k * (Math.PI * 0.11);
          const lx = cx + Math.cos(ang) * sr * 0.95;
          const ly = sy + Math.sin(ang) * sr * 0.95;
          ctx.beginPath();
          ctx.ellipse(lx, ly, s(1.8), s(0.9), ang + Math.PI / 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = primaryHex;
      ctx.beginPath();
      ctx.arc(cx, sy, sr * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${s(2.4)}px ${sansStack}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((sealParts[0] || 'AWARD').toUpperCase(), cx, sy - s(1.2), sr);
      if (sealParts[1]) ctx.fillText(sealParts[1].toUpperCase(), cx, sy + s(1.5), sr);
    } else if (sealStyle === 'verified-stamp') {
      ctx.strokeStyle = primaryHex;
      ctx.lineWidth = s(0.9);
      ctx.beginPath();
      ctx.arc(cx, sy, sr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([s(1.2), s(0.9)]);
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = s(0.55);
      ctx.beginPath();
      ctx.arc(cx, sy, sr * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = primaryHex;
      ctx.font = `800 ${s(2.5)}px ${sansStack}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((sealParts[0] || 'VERIFIED').toUpperCase(), cx, sy - s(1.4), sr * 1.4);
      if (sealParts[1]) ctx.fillText(sealParts[1].toUpperCase(), cx, sy + s(1.6), sr * 1.4);
    } else {
      // wax-emblem
      ctx.fillStyle = primaryHex;
      ctx.beginPath();
      ctx.arc(cx, sy, sr * 0.98, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = s(0.75);
      ctx.beginPath();
      ctx.arc(cx, sy, sr * 0.8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${s(2.5)}px ${sansStack}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((sealParts[0] || 'OFFICIAL').toUpperCase(), cx, sy - (sealParts[1] ? s(1.3) : 0), sr * 1.4);
      if (sealParts[1]) ctx.fillText(sealParts[1].toUpperCase(), cx, sy + s(1.6), sr * 1.4);
    }
    ctx.restore();
  }

  // Bottom Metadata Line
  const metaBottom = [
    data.signerTwo?.trim() && data.date ? `Issued: ${data.date}` : '',
    data.certificateId?.trim() ? `Certificate ID: ${data.certificateId.trim()}` : '',
  ]
    .filter(Boolean)
    .join('   •   ');
  if (metaBottom) {
    ctx.font = `500 ${s(2.85)}px ${sansStack}`;
    ctx.fillStyle = subtleInk;
    ctx.textAlign = 'center';
    ctx.fillText(metaBottom, cx, H - s(16.5), contentMaxW);
  }

  return canvas;
}

export async function generateCertificatePdf(data: CertificateDesignData): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const orientation = data.orientation || 'landscape';
  const mmW = orientation === 'landscape' ? 297 : 210;
  const mmH = orientation === 'landscape' ? 210 : 297;
  const renderScale = isMobileCodeDevice() ? 5.2 : 6.4;
  const canvas = await renderCertificateToCanvas(data, { scale: renderScale });

  try {
    const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
    doc.setProperties({
      title: data.title || 'Certificate',
      creator: 'Smart PDF Studio',
    });
    doc.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, mmW, mmH, undefined, 'FAST');
    return doc.output('blob');
  } finally {
    releaseCanvas(canvas);
  }
}

// 26. Formal Letter to PDF (Unicode/Hindi Canvas Mode + Vector Mode, WebP-Safe Logo & Aspect Ratio Preservation)
export async function generateBusinessLetterPdf(data: {
  sender: string;
  recipient: string;
  date: string;
  refNumber?: string;
  salutation?: string;
  subject: string;
  body: string;
  closingLabel?: string;
  signoff: string;
  signerTitle?: string;
  templateStyle?: 'executive' | 'minimal' | 'formal';
  accentColor?: string;
  fontFamily?: 'helvetica' | 'times' | 'courier';
  fontSize?: number;
  logoDataUrl?: string;
  includeSignatureLine?: boolean;
}): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const fontFam = data.fontFamily || 'helvetica';
  const bodySize = data.fontSize || 10.5;
  const style = data.templateStyle || 'executive';
  const [r, g, b] = parseHexRgbTuple(data.accentColor, [2, 132, 199]);
  const accentHex = rgbTupleToHex(r, g, b);

  const normalizedLogo = data.logoDataUrl
    ? await normalizeEmbeddedImageForPdf(data.logoDataUrl, 600, true)
    : null;

  const needsUnicode = anyTextHasUnicode([
    data.sender,
    data.recipient,
    data.date,
    data.refNumber,
    data.salutation,
    data.subject,
    data.body,
    data.closingLabel,
    data.signoff,
    data.signerTitle,
  ]);

  if (needsUnicode) {
    const mmW = 210;
    const mmH = 297;
    const scale = isMobileCodeDevice() ? 5.0 : 6.0;
    const W = Math.round(mmW * scale);
    const H = Math.round(mmH * scale);
    const s = (mm: number) => mm * scale;
    const fontStack =
      fontFam === 'times' ? UNICODE_SERIF_STACK : fontFam === 'courier' ? UNICODE_MONO_STACK : UNICODE_SANS_STACK;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    let pageIdx = 0;
    let curCanvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let logoImg: HTMLImageElement | null = null;
    if (normalizedLogo) {
      try {
        logoImg = await loadImageElement(normalizedLogo.dataUrl);
      } catch {
        logoImg = null;
      }
    }

    const flushPage = () => {
      if (!curCanvas) return;
      if (pageIdx > 0) doc.addPage('a4', 'portrait');
      doc.addImage(curCanvas.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, mmW, mmH, undefined, 'FAST');
      releaseCanvas(curCanvas);
      curCanvas = null;
      ctx = null;
      pageIdx++;
    };

    const startNewPage = () => {
      flushPage();
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const cx = c.getContext('2d')!;
      cx.fillStyle = '#ffffff';
      cx.fillRect(0, 0, W, H);
      if (style === 'executive' && pageIdx === 0) {
        cx.fillStyle = accentHex;
        cx.fillRect(0, 0, W, s(9));
      } else if (style === 'formal') {
        cx.strokeStyle = accentHex;
        cx.lineWidth = s(0.7);
        cx.strokeRect(s(10), s(10), s(190), s(277));
      }
      cx.textBaseline = 'alphabetic';
      curCanvas = c;
      ctx = cx;
    };

    try {
      startNewPage();
      const c = ctx!;
      if (logoImg && normalizedLogo) {
        const fit = fitImageInBox(normalizedLogo.aspectRatio, 24, 24);
        c.drawImage(logoImg, s(20 + fit.ox), s(18 + fit.oy), s(fit.w), s(fit.h));
      }

      c.font = `400 ${s(3.25)}px ${fontStack}`;
      c.fillStyle = '#64748b';
      c.textAlign = 'right';
      let sy = 24;
      for (const sl of wrapCanvasLines(c, data.sender || 'Sender Name\nAddress Line\nCity, Country', s(82))) {
        c.fillText(sl, s(190), s(sy));
        sy += 4.6;
      }

      c.textAlign = 'left';
      let leftY = logoImg ? 48 : 32;
      if (data.refNumber?.trim()) {
        c.font = `700 ${s(3.25)}px ${fontStack}`;
        c.fillStyle = '#475569';
        c.fillText(`Ref: ${data.refNumber.trim()}`, s(20), s(leftY));
        leftY += 6;
      }
      c.font = `400 ${s(3.25)}px ${fontStack}`;
      c.fillStyle = '#64748b';
      c.fillText(`Date: ${data.date || new Date().toLocaleDateString()}`, s(20), s(leftY));
      leftY += 10;

      c.fillStyle = '#0f172a';
      c.font = `700 ${s(3.4)}px ${fontStack}`;
      c.fillText('To:', s(20), s(leftY));
      leftY += 5.5;
      c.font = `400 ${s(3.3)}px ${fontStack}`;
      for (const rl of wrapCanvasLines(c, data.recipient || 'Recipient Name\nOrganization\nDepartment', s(100))) {
        c.fillText(rl, s(20), s(leftY));
        leftY += 4.8;
      }

      let y = Math.max(leftY + 10, sy + 8, 84);
      c.font = `700 ${s(4.1)}px ${fontStack}`;
      c.fillStyle = accentHex;
      const subjLines = wrapCanvasLines(c, `SUBJECT: ${(data.subject || 'OFFICIAL CORRESPONDENCE').toUpperCase()}`, s(170));
      for (const sl of subjLines) {
        c.fillText(sl, s(20), s(y));
        y += 5.6;
      }
      c.strokeStyle = accentHex;
      c.lineWidth = s(0.5);
      c.beginPath();
      c.moveTo(s(20), s(y - 2.5));
      c.lineTo(s(190), s(y - 2.5));
      c.stroke();
      y += 8.5;

      if (data.salutation?.trim()) {
        c.font = `700 ${s(bodySize * 0.36)}px ${fontStack}`;
        c.fillStyle = '#0f172a';
        c.fillText(data.salutation.trim(), s(20), s(y));
        y += 8;
      }

      const bodyStepMm = bodySize * 0.56;
      ctx!.font = `400 ${s(bodySize * 0.36)}px ${fontStack}`;
      ctx!.fillStyle = '#334155';
      const bodyLines = wrapCanvasLines(
        ctx!,
        data.body || 'Please accept this formal business letter as confirmation of our mutual agreement.',
        s(170)
      );
      for (const line of bodyLines) {
        if (y > 268) {
          startNewPage();
          y = 25;
          ctx!.font = `400 ${s(bodySize * 0.36)}px ${fontStack}`;
          ctx!.fillStyle = '#334155';
          ctx!.textAlign = 'left';
        }
        ctx!.fillText(line, s(20), s(y));
        y += bodyStepMm;
      }

      y += 14;
      if (y > 252) {
        startNewPage();
        y = 25;
      }
      const fcx = ctx!;
      fcx.textAlign = 'left';
      fcx.font = `400 ${s(bodySize * 0.36)}px ${fontStack}`;
      fcx.fillStyle = '#475569';
      fcx.fillText(data.closingLabel?.trim() || 'Sincerely,', s(20), s(y));
      y += data.includeSignatureLine ? 16 : 10;
      if (data.includeSignatureLine) {
        fcx.strokeStyle = '#94a3b8';
        fcx.lineWidth = s(0.35);
        fcx.beginPath();
        fcx.moveTo(s(20), s(y - 4));
        fcx.lineTo(s(72), s(y - 4));
        fcx.stroke();
      }
      fcx.font = `700 ${s(bodySize * 0.36)}px ${fontStack}`;
      fcx.fillStyle = '#0f172a';
      fcx.fillText(data.signoff || 'Executive Director', s(20), s(y));
      if (data.signerTitle?.trim()) {
        fcx.font = `400 ${s(3.35)}px ${fontStack}`;
        fcx.fillStyle = '#64748b';
        fcx.fillText(data.signerTitle.trim(), s(20), s(y + 5.5));
      }

      flushPage();
      return doc.output('blob');
    } finally {
      if (curCanvas) releaseCanvas(curCanvas);
    }
  }

  // Standard Vector jsPDF Letter
  const doc = new jsPDF();

  if (style === 'executive') {
    doc.setFillColor(r, g, b);
    doc.rect(0, 0, 210, 9, 'F');
  } else if (style === 'formal') {
    doc.setDrawColor(r, g, b);
    doc.setLineWidth(0.7);
    doc.rect(10, 10, 190, 277);
  }

  if (normalizedLogo) {
    try {
      const fit = fitImageInBox(normalizedLogo.aspectRatio, 24, 24);
      doc.addImage(normalizedLogo.dataUrl, normalizedLogo.format, 20 + fit.ox, 18 + fit.oy, fit.w, fit.h);
    } catch {
      // ignore invalid logo
    }
  }

  doc.setFontSize(9);
  doc.setFont(fontFam, 'normal');
  doc.setTextColor(100, 116, 139);
  const senderLines = doc.splitTextToSize(data.sender || 'Sender Name\nAddress Line\nCity, Country', 82);
  doc.text(senderLines, 190, 24, { align: 'right' });

  let leftY = normalizedLogo ? 46 : 32;
  if (data.refNumber?.trim()) {
    doc.setFont(fontFam, 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(`Ref: ${data.refNumber.trim()}`, 20, leftY);
    leftY += 6;
  }
  doc.setFont(fontFam, 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(`Date: ${data.date || new Date().toLocaleDateString()}`, 20, leftY);
  leftY += 10;

  doc.setTextColor(15, 23, 42);
  doc.setFont(fontFam, 'bold');
  doc.text('To:', 20, leftY);
  doc.setFont(fontFam, 'normal');
  const recipientLines = doc.splitTextToSize(data.recipient || 'Recipient Name\nOrganization\nDepartment', 100);
  doc.text(recipientLines, 20, leftY + 6);

  let y = Math.max(leftY + recipientLines.length * 5 + 14, 84);
  doc.setFont(fontFam, 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(r, g, b);
  const subjLines = doc.splitTextToSize(`SUBJECT: ${(data.subject || 'OFFICIAL CORRESPONDENCE').toUpperCase()}`, 170);
  doc.text(subjLines, 20, y);
  const subjBottom = y + (subjLines.length - 1) * 5.5 + 2.5;
  doc.setDrawColor(r, g, b);
  doc.line(20, subjBottom, 190, subjBottom);
  y = subjBottom + 11;

  if (data.salutation?.trim()) {
    doc.setFont(fontFam, 'bold');
    doc.setFontSize(bodySize);
    doc.setTextColor(15, 23, 42);
    doc.text(data.salutation.trim(), 20, y);
    y += 8;
  }

  doc.setFont(fontFam, 'normal');
  doc.setFontSize(bodySize);
  doc.setTextColor(51, 65, 85);
  const bodyLines = doc.splitTextToSize(
    data.body || 'Please accept this formal business letter as confirmation of our mutual agreement.',
    170
  );

  bodyLines.forEach((line: string) => {
    if (y > 268) {
      doc.addPage();
      y = 25;
    }
    doc.text(line, 20, y);
    y += bodySize * 0.56;
  });

  y += 14;
  if (y > 252) {
    doc.addPage();
    y = 25;
  }
  doc.setTextColor(71, 85, 105);
  doc.text(data.closingLabel?.trim() || 'Sincerely,', 20, y);
  y += data.includeSignatureLine ? 16 : 10;
  if (data.includeSignatureLine) {
    doc.setDrawColor(148, 163, 184);
    doc.line(20, y - 4, 72, y - 4);
  }
  doc.setFont(fontFam, 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(data.signoff || 'Executive Director', 20, y);
  if (data.signerTitle?.trim()) {
    doc.setFont(fontFam, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text(data.signerTitle.trim(), 20, y + 5.5);
  }

  return doc.output('blob');
}

// 27. Event Poster to PDF (Unicode/Hindi Canvas Mode + Vector Mode, WebP-Safe Hero Banner & Aspect Ratio Preservation)
export async function generateEventPosterPdf(data: {
  headline: string;
  subtitle: string;
  date: string;
  venue: string;
  details: string;
  themeColor: string;
  bgStyle?: 'navy' | 'light' | 'crimson' | 'emerald';
  orientation?: 'portrait' | 'landscape';
  ctaText?: string;
  organizerContact?: string;
  bannerImageUrl?: string;
  qrDataUrl?: string;
  qrCaption?: string;
}): Promise<Blob> {
  const jsPDF = await getJsPDF();
  const orientation = data.orientation || 'portrait';
  const pageW = orientation === 'landscape' ? 297 : 210;
  const pageH = orientation === 'landscape' ? 210 : 297;
  const cx = pageW / 2;

  const [r, g, b] = parseHexRgbTuple(data.themeColor, [2, 132, 199]);
  const accentHex = rgbTupleToHex(r, g, b);
  const isLight = data.bgStyle === 'light';

  const normalizedBanner = data.bannerImageUrl
    ? await normalizeEmbeddedImageForPdf(data.bannerImageUrl, 1200, false)
    : null;

  const needsUnicode = anyTextHasUnicode([
    data.headline,
    data.subtitle,
    data.date,
    data.venue,
    data.details,
    data.ctaText,
    data.organizerContact,
    data.qrCaption,
  ]);

  if (needsUnicode) {
    const scale = isMobileCodeDevice() ? 5.2 : 6.2;
    const W = Math.round(pageW * scale);
    const H = Math.round(pageH * scale);
    const s = (mm: number) => mm * scale;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    try {
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle =
        data.bgStyle === 'light'
          ? '#f8fafc'
          : data.bgStyle === 'crimson'
          ? '#2d0a14'
          : data.bgStyle === 'emerald'
          ? '#06241d'
          : '#07152b';
      ctx.fillRect(0, 0, W, H);

      const headerH = orientation === 'landscape' ? 46 : 58;
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, 0, W, s(headerH));

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `800 ${s(orientation === 'landscape' ? 8.5 : 9.6)}px ${UNICODE_SANS_STACK}`;
      ctx.fillText(data.headline || 'GRAND ANNOUNCEMENT', s(cx), s(orientation === 'landscape' ? 23 : 31), s(pageW - 28));

      ctx.fillStyle = '#f1f5f9';
      ctx.font = `400 ${s(4.6)}px ${UNICODE_SANS_STACK}`;
      ctx.fillText(data.subtitle || 'Special Presentation & Workshop', s(cx), s(orientation === 'landscape' ? 37 : 46), s(pageW - 36));

      let y = headerH + 14;
      if (normalizedBanner) {
        try {
          const bImg = await loadImageElement(normalizedBanner.dataUrl);
          const maxW = orientation === 'landscape' ? 110 : 140;
          const maxH = orientation === 'landscape' ? 48 : 58;
          const fit = fitImageInBox(normalizedBanner.aspectRatio, maxW, maxH);
          ctx.drawImage(bImg, s(cx - fit.w / 2), s(y + fit.oy), s(fit.w), s(fit.h));
          y += fit.h + 10;
        } catch {
          // ignore
        }
      }

      const cardW = Math.min(180, pageW - 44);
      ctx.fillStyle = isLight ? '#ffffff' : '#0f2240';
      drawRoundedRectPath(ctx, s(cx - cardW / 2), s(y), s(cardW), s(38), s(4));
      ctx.fill();
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = s(0.9);
      ctx.stroke();

      ctx.fillStyle = isLight ? '#0f172a' : '#ffffff';
      ctx.font = `700 ${s(4.6)}px ${UNICODE_SANS_STACK}`;
      ctx.fillText(`DATE: ${data.date || 'Saturday, October 25, 2026'}`, s(cx), s(y + 15), s(cardW - 14));
      ctx.fillStyle = accentHex;
      ctx.font = `700 ${s(4.1)}px ${UNICODE_SANS_STACK}`;
      ctx.fillText(`VENUE: ${data.venue || 'Civic Center Auditorium'}`, s(cx), s(y + 27), s(cardW - 14));

      y += 50;
      ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
      ctx.font = `400 ${s(3.9)}px ${UNICODE_SANS_STACK}`;
      const detailLines = wrapCanvasLines(
        ctx,
        data.details || 'Join industry leaders and innovators for an unforgettable event.',
        s(pageW - 56)
      );
      const bottomAreaY = pageH - 52;
      for (const dl of detailLines) {
        if (y > bottomAreaY - 10) break;
        ctx.fillText(dl, s(cx), s(y));
        y += 5.4;
      }

      if (data.qrDataUrl) {
        try {
          const qrImg = await loadImageElement(data.qrDataUrl);
          const qrSizeMm = 32;
          const qrX = pageW - 52;
          ctx.fillStyle = '#ffffff';
          drawRoundedRectPath(ctx, s(qrX - 3), s(bottomAreaY - 3), s(qrSizeMm + 6), s(qrSizeMm + 11), s(2));
          ctx.fill();
          ctx.drawImage(qrImg, s(qrX), s(bottomAreaY), s(qrSizeMm), s(qrSizeMm));
          ctx.fillStyle = '#0f172a';
          ctx.font = `700 ${s(2.7)}px ${UNICODE_SANS_STACK}`;
          ctx.fillText(data.qrCaption || 'Scan for Details', s(qrX + qrSizeMm / 2), s(bottomAreaY + qrSizeMm + 5), s(qrSizeMm + 4));
        } catch {
          // ignore
        }
      }

      const ctaCenterX = data.qrDataUrl ? cx - 20 : cx;
      ctx.fillStyle = accentHex;
      drawRoundedRectPath(ctx, s(ctaCenterX - 50), s(bottomAreaY + 4), s(100), s(15), s(7));
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${s(4.3)}px ${UNICODE_SANS_STACK}`;
      ctx.fillText((data.ctaText || 'ADMISSION OPEN').toUpperCase(), s(ctaCenterX), s(bottomAreaY + 13.5), s(92));

      if (data.organizerContact?.trim()) {
        ctx.fillStyle = isLight ? '#475569' : '#94a3b8';
        ctx.font = `400 ${s(3.4)}px ${UNICODE_SANS_STACK}`;
        ctx.fillText(data.organizerContact.trim(), s(ctaCenterX), s(bottomAreaY + 28), s(140));
      }

      const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
      doc.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
      return doc.output('blob');
    } finally {
      releaseCanvas(canvas);
    }
  }

  // Standard Vector jsPDF Poster
  const doc = new jsPDF({ orientation });

  if (data.bgStyle === 'light') {
    doc.setFillColor(248, 250, 252);
  } else if (data.bgStyle === 'crimson') {
    doc.setFillColor(45, 10, 20);
  } else if (data.bgStyle === 'emerald') {
    doc.setFillColor(6, 36, 29);
  } else {
    doc.setFillColor(7, 21, 43);
  }
  doc.rect(0, 0, pageW, pageH, 'F');

  const headerH = orientation === 'landscape' ? 46 : 58;
  doc.setFillColor(r, g, b);
  doc.rect(0, 0, pageW, headerH, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(orientation === 'landscape' ? 24 : 27);
  doc.setFont('helvetica', 'bold');
  doc.text(data.headline || 'GRAND ANNOUNCEMENT', cx, orientation === 'landscape' ? 23 : 31, {
    align: 'center',
    maxWidth: pageW - 28,
  });

  doc.setFontSize(13);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(241, 245, 249);
  doc.text(data.subtitle || 'Special Presentation & Workshop', cx, orientation === 'landscape' ? 37 : 46, {
    align: 'center',
    maxWidth: pageW - 36,
  });

  let y = headerH + 14;
  if (normalizedBanner) {
    try {
      const maxW = orientation === 'landscape' ? 110 : 140;
      const maxH = orientation === 'landscape' ? 48 : 58;
      const fit = fitImageInBox(normalizedBanner.aspectRatio, maxW, maxH);
      doc.addImage(normalizedBanner.dataUrl, normalizedBanner.format, cx - fit.w / 2, y + fit.oy, fit.w, fit.h);
      y += fit.h + 10;
    } catch {
      // skip invalid image
    }
  }

  const cardW = Math.min(180, pageW - 44);
  doc.setFillColor(isLight ? 255 : 15, isLight ? 255 : 34, isLight ? 255 : 64);
  doc.roundedRect(cx - cardW / 2, y, cardW, 38, 4, 4, 'F');
  doc.setDrawColor(r, g, b);
  doc.setLineWidth(0.9);
  doc.roundedRect(cx - cardW / 2, y, cardW, 38, 4, 4, 'D');

  doc.setTextColor(isLight ? 15 : 255, isLight ? 23 : 255, isLight ? 42 : 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(`DATE: ${data.date || 'Saturday, October 25, 2026'}`, cx, y + 15, { align: 'center', maxWidth: cardW - 14 });
  doc.setTextColor(r, g, b);
  doc.setFontSize(11.5);
  doc.text(`VENUE: ${data.venue || 'Civic Center Auditorium'}`, cx, y + 27, { align: 'center', maxWidth: cardW - 14 });

  y += 50;
  doc.setFontSize(11);
  doc.setTextColor(isLight ? 51 : 203, isLight ? 65 : 213, isLight ? 85 : 225);
  doc.setFont('helvetica', 'normal');
  const detailLines = doc.splitTextToSize(
    data.details || 'Join industry leaders and innovators for an unforgettable event.',
    pageW - 56
  );
  doc.text(detailLines, cx, y, { align: 'center' });

  const bottomAreaY = pageH - 52;
  if (data.qrDataUrl) {
    try {
      const qrSizeMm = 32;
      const qrX = pageW - 52;
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(qrX - 3, bottomAreaY - 3, qrSizeMm + 6, qrSizeMm + 11, 2, 2, 'F');
      doc.addImage(data.qrDataUrl, 'PNG', qrX, bottomAreaY, qrSizeMm, qrSizeMm);
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(data.qrCaption || 'Scan for Details', qrX + qrSizeMm / 2, bottomAreaY + qrSizeMm + 5, { align: 'center' });
    } catch {
      // ignore
    }
  }

  const ctaCenterX = data.qrDataUrl ? cx - 20 : cx;
  doc.setFillColor(r, g, b);
  doc.roundedRect(ctaCenterX - 50, bottomAreaY + 4, 100, 15, 7, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text((data.ctaText || 'ADMISSION OPEN').toUpperCase(), ctaCenterX, bottomAreaY + 14, { align: 'center' });

  if (data.organizerContact?.trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(isLight ? 71 : 148, isLight ? 85 : 163, isLight ? 105 : 184);
    doc.text(data.organizerContact.trim(), ctaCenterX, bottomAreaY + 28, { align: 'center', maxWidth: 140 });
  }

  return doc.output('blob');
}

// 28. Printable QR Code Sheet to PDF (Single / 4-Up / 6-Up, Unicode/Hindi Title & Footer Safe, Canvas Memory-Safe)
export async function generateQrCodePdf(
  qrText: string,
  options: QrCodeRenderOptions & {
    pageSize?: 'a4' | 'letter';
    layout?: 'single' | 'grid-4' | 'grid-6';
    title?: string;
    subtitle?: string;
    showCutGuides?: boolean;
    showTextFooter?: boolean;
  }
): Promise<{ blob: Blob; previewDataUrl: string }> {
  const jsPDF = await getJsPDF();
  const pageSize = options.pageSize === 'letter' ? 'letter' : 'a4';
  const layout = options.layout || 'single';
  const pageW = pageSize === 'letter' ? 215.9 : 210;
  const pageH = pageSize === 'letter' ? 279.4 : 297;
  const cx = pageW / 2;
  const titleStr = (options.title || '').trim() || 'Smart PDF Studio — Printable QR Code';
  const subStr = (options.subtitle || '').trim();
  const footerSingle = `Encoded: ${(qrText || '').slice(0, 110)}`;
  const footerGrid = (qrText || '').slice(0, 38);

  const qrCanvas = await generateQrCodeCanvas(qrText, {
    ...options,
    size: Math.max(420, Math.min(1200, options.size ?? 420)),
  });

  try {
    const imgData = qrCanvas.toDataURL('image/png');
    const needsUnicode = anyTextHasUnicode([
      titleStr,
      subStr,
      options.showTextFooter ? qrText : '',
    ]);

    if (needsUnicode) {
      const scale = isMobileCodeDevice() ? 5.2 : 6.2;
      const W = Math.round(pageW * scale);
      const H = Math.round(pageH * scale);
      const s = (mm: number) => mm * scale;
      const sheet = document.createElement('canvas');
      sheet.width = W;
      sheet.height = H;
      try {
        const ctx = sheet.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';

        ctx.fillStyle = '#0f172a';
        ctx.font = `700 ${s(6.0)}px ${UNICODE_SANS_STACK}`;
        ctx.fillText(titleStr, s(cx), s(22), s(pageW - 28));

        if (subStr) {
          ctx.fillStyle = '#64748b';
          ctx.font = `400 ${s(3.7)}px ${UNICODE_SANS_STACK}`;
          ctx.fillText(subStr, s(cx), s(29.5), s(pageW - 32));
        }

        if (layout === 'single') {
          const boxSize = 112;
          const qrX = cx - boxSize / 2;
          const qrY = 54;
          if (options.showCutGuides) {
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = s(0.5);
            drawRoundedRectPath(ctx, s(qrX - 8), s(qrY - 8), s(boxSize + 16), s(boxSize + 16), s(4));
            ctx.stroke();
          }
          ctx.drawImage(qrCanvas, s(qrX), s(qrY), s(boxSize), s(boxSize));
          if (options.showTextFooter) {
            ctx.fillStyle = '#475569';
            ctx.font = `400 ${s(3.4)}px ${UNICODE_SANS_STACK}`;
            const fLines = wrapCanvasLines(ctx, footerSingle, s(pageW - 40));
            fLines.slice(0, 3).forEach((ln, li) => {
              ctx.fillText(ln, s(cx), s(qrY + boxSize + 18 + li * 4.8));
            });
          }
        } else {
          const cols = 2;
          const rows = layout === 'grid-6' ? 3 : 2;
          const marginX = 18;
          const startY = 38;
          const cellW = (pageW - marginX * 2) / cols;
          const cellH = (pageH - startY - 18) / rows;
          const qrDim = Math.min(cellW - 22, cellH - 22, 68);

          for (let rIdx = 0; rIdx < rows; rIdx++) {
            for (let cIdx = 0; cIdx < cols; cIdx++) {
              const cellX = marginX + cIdx * cellW;
              const cellY = startY + rIdx * cellH;
              if (options.showCutGuides) {
                ctx.save();
                ctx.strokeStyle = '#cbd5e1';
                ctx.lineWidth = s(0.4);
                ctx.setLineDash([s(2), s(2)]);
                ctx.strokeRect(s(cellX + 2), s(cellY + 2), s(cellW - 4), s(cellH - 4));
                ctx.restore();
              }
              const qx = cellX + (cellW - qrDim) / 2;
              const qy = cellY + (cellH - qrDim) / 2 - (options.showTextFooter ? 4 : 0);
              ctx.drawImage(qrCanvas, s(qx), s(qy), s(qrDim), s(qrDim));
              if (options.showTextFooter) {
                ctx.fillStyle = '#475569';
                ctx.font = `400 ${s(2.7)}px ${UNICODE_SANS_STACK}`;
                ctx.fillText(footerGrid, s(cellX + cellW / 2), s(qy + qrDim + 6), s(cellW - 10));
              }
            }
          }
        }

        const doc = new jsPDF({ format: pageSize, unit: 'mm', compress: true });
        doc.addImage(sheet.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
        return { blob: doc.output('blob'), previewDataUrl: imgData };
      } finally {
        releaseCanvas(sheet);
      }
    }

    const doc = new jsPDF({ format: pageSize });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(15, 23, 42);
    doc.text(titleStr, cx, 22, { align: 'center', maxWidth: pageW - 28 });
    if (subStr) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(100, 116, 139);
      doc.text(subStr, cx, 29, { align: 'center', maxWidth: pageW - 32 });
    }

    if (layout === 'single') {
      const boxSize = 112;
      const qrX = cx - boxSize / 2;
      const qrY = 54;
      if (options.showCutGuides) {
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(qrX - 8, qrY - 8, boxSize + 16, boxSize + 16, 4, 4, 'D');
      }
      doc.addImage(imgData, 'PNG', qrX, qrY, boxSize, boxSize);
      if (options.showTextFooter) {
        doc.setFontSize(9.5);
        doc.setTextColor(71, 85, 105);
        doc.text(footerSingle, cx, qrY + boxSize + 18, { align: 'center', maxWidth: pageW - 40 });
      }
    } else {
      const cols = 2;
      const rows = layout === 'grid-6' ? 3 : 2;
      const marginX = 18;
      const startY = 38;
      const cellW = (pageW - marginX * 2) / cols;
      const cellH = (pageH - startY - 18) / rows;
      const qrDim = Math.min(cellW - 22, cellH - 22, 68);

      for (let rIdx = 0; rIdx < rows; rIdx++) {
        for (let cIdx = 0; cIdx < cols; cIdx++) {
          const cellX = marginX + cIdx * cellW;
          const cellY = startY + rIdx * cellH;
          if (options.showCutGuides) {
            doc.setDrawColor(203, 213, 225);
            doc.setLineDashPattern([2, 2], 0);
            doc.rect(cellX + 2, cellY + 2, cellW - 4, cellH - 4);
            doc.setLineDashPattern([], 0);
          }
          const qx = cellX + (cellW - qrDim) / 2;
          const qy = cellY + (cellH - qrDim) / 2 - (options.showTextFooter ? 4 : 0);
          doc.addImage(imgData, 'PNG', qx, qy, qrDim, qrDim);
          if (options.showTextFooter) {
            doc.setFontSize(7.5);
            doc.setTextColor(71, 85, 105);
            doc.text(footerGrid, cellX + cellW / 2, qy + qrDim + 6, { align: 'center' });
          }
        }
      }
    }

    return { blob: doc.output('blob'), previewDataUrl: imgData };
  } finally {
    releaseCanvas(qrCanvas);
  }
}
