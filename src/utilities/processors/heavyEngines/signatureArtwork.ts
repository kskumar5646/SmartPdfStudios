/**
 * Unified Realistic Signature Artwork Renderer (Shared by Sign PDF & Sign Image)
 *
 * Produces pure, high-DPI transparent signature ink with:
 * - Zero box outline and zero white background fill by default (100% transparent alpha / SMask)
 * - Tight alpha bounding-box auto-trim (only the exact signature strokes, zero wasted whitespace)
 * - Adaptive paper-background removal + edge de-haloing for uploaded paper signature photos
 * - Exact natural aspect ratio preservation (never stretches or distorts handwriting)
 */

import { drawOfficialStampImprint, releaseCanvas } from '../shared';

export interface UnifiedSignatureRenderOptions {
  mode: 'draw' | 'type' | 'stamp' | 'upload';
  drawnSignatureDataUrl?: string;
  hasDrawnSignature?: boolean;
  uploadedSignatureDataUrl?: string;
  uploadedRemoveWhiteBg?: boolean;
  typedFontStyle?: 'serif-italic' | 'cursive' | 'bold-sans';
  stampStyle?: 'round' | 'oval' | 'rect' | 'photo';
  stampCanvasDataUrl?: string;
  hasStampedPad?: boolean;
  extractedStampPhotoUrl?: string;
  signerName?: string;
  signerTitle?: string;
  reason?: string;
  inkColor: string;
  addDate?: boolean;
  dateFormat?: 'locale' | 'iso' | 'short';
  includeVerificationBadge?: boolean;
  showCardBg?: boolean;
}

export interface RenderedSignatureCanvas {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  badgeAspectRatio: number;
}

export interface RenderedSignaturePng {
  pngBytes: ArrayBuffer;
  width: number;
  height: number;
  badgeAspectRatio: number;
}

function loadHtmlImage(srcUrl: string, errorMsg: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(errorMsg));
    img.src = srcUrl;
  });
}

function formatSignatureDate(addDate?: boolean, dateFormat?: 'locale' | 'iso' | 'short'): string {
  if (!addDate) return '';
  const now = new Date();
  if (dateFormat === 'iso') return now.toISOString().slice(0, 10);
  if (dateFormat === 'short') {
    return now.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  }
  return now.toLocaleDateString();
}

/**
 * Tightly crops a canvas to the exact bounding box of non-transparent ink pixels.
 * Preserves 100% of stroke colors, stroke thickness, and natural aspect ratio.
 */
export function trimTransparentCanvas(
  sourceCanvas: HTMLCanvasElement,
  paddingPx = 6,
  alphaThreshold = 8
): HTMLCanvasElement | null {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w <= 0 || h <= 0) return null;

  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const sx = Math.max(0, minX - paddingPx);
  const sy = Math.max(0, minY - paddingPx);
  const ex = Math.min(w - 1, maxX + paddingPx);
  const ey = Math.min(h - 1, maxY + paddingPx);
  const cropW = Math.max(1, ex - sx + 1);
  const cropH = Math.max(1, ey - sy + 1);

  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const octx = out.getContext('2d');
  if (!octx) {
    releaseCanvas(out);
    return null;
  }
  octx.clearRect(0, 0, cropW, cropH);
  octx.drawImage(sourceCanvas, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
  return out;
}

/**
 * Extracts clean, paper-free transparent ink from a drawn or uploaded signature image.
 * - Preserves already-transparent PNGs verbatim (zero degradation to hand-drawn strokes)
 * - For uploaded photos of paper signatures, adaptively estimates the paper luminance
 *   (handling white, off-white, cream, or slightly gray phone photos), strips the paper
 *   to 100% transparent alpha with smooth anti-aliased ink edges, and de-halos fringes.
 */
function extractCleanSignatureCanvas(
  img: HTMLImageElement,
  removePaperBg: boolean,
  maxDim = 1400
): HTMLCanvasElement {
  const naturalW = Math.max(1, img.naturalWidth || img.width || 1);
  const naturalH = Math.max(1, img.naturalHeight || img.height || 1);
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const w = Math.max(1, Math.round(naturalW * scale));
  const h = Math.max(1, Math.round(naturalH * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) return work;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  if (!removePaperBg) {
    return work;
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;
  const totalPixels = w * h;

  // Check if image already has a transparent background (e.g., PNG signature exported from another tool)
  let transparentCount = 0;
  let borderPixels = 0;
  let borderTransparent = 0;
  const lumHist = new Uint32Array(256);

  for (let y = 0; y < h; y++) {
    const isBorderY = y < 4 || y >= h - 4;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = px[idx + 3];
      const isBorder = isBorderY || x < 4 || x >= w - 4;
      if (isBorder) {
        borderPixels++;
        if (a < 24) borderTransparent++;
      }
      if (a < 24) {
        transparentCount++;
      } else {
        const lum = Math.min(255, Math.round(0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2]));
        lumHist[lum]++;
      }
    }
  }

  // Already a clean transparent PNG -> keep ink pixels intact without altering color/thickness
  if (
    (borderPixels > 0 && borderTransparent / borderPixels > 0.55) ||
    transparentCount / Math.max(1, totalPixels) > 0.2
  ) {
    return work;
  }

  // Estimate paper background luminance (82nd percentile of opaque pixels, clamped to realistic paper range)
  const opaqueCount = Math.max(1, totalPixels - transparentCount);
  const targetRank = Math.floor(opaqueCount * 0.82);
  let cumulative = 0;
  let paperLum = 235;
  for (let l = 0; l < 256; l++) {
    cumulative += lumHist[l];
    if (cumulative >= targetRank) {
      paperLum = l;
      break;
    }
  }
  paperLum = Math.max(150, Math.min(250, paperLum));

  // Adaptive soft ramp: removes white/cream/gray paper completely while preserving blue/black/red pen ink
  const lowCut = Math.max(16, Math.round((255 - paperLum) * 0.24) + 16);
  const highCut = lowCut + 46;
  const invRange = 1 / Math.max(1, highCut - lowCut);

  for (let i = 0; i < px.length; i += 4) {
    const aOrig = px[i + 3];
    if (aOrig < 8) {
      px[i + 3] = 0;
      continue;
    }

    const r = px[i];
    const g = px[i + 1];
    const b = px[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;

    // Combine darkness relative to paper + color saturation (captures blue/violet/red ballpoint strokes cleanly)
    const inkStrength = Math.max(paperLum - lum, chroma * 1.18);

    if (inkStrength <= lowCut) {
      px[i + 3] = 0;
      continue;
    }

    let alphaNorm: number;
    if (inkStrength >= highCut) {
      alphaNorm = 1;
    } else {
      const t = (inkStrength - lowCut) * invRange;
      alphaNorm = t * t * (3 - 2 * t);
    }

    // De-halo semi-transparent ink edges so paper white doesn't create a light fringe on PDF/images
    if (alphaNorm < 0.99) {
      const denom = Math.max(0.28, alphaNorm);
      const paperBlend = paperLum * (1 - alphaNorm);
      px[i] = Math.max(0, Math.min(255, Math.round((r - paperBlend) / denom)));
      px[i + 1] = Math.max(0, Math.min(255, Math.round((g - paperBlend) / denom)));
      px[i + 2] = Math.max(0, Math.min(255, Math.round((b - paperBlend) / denom)));
    }

    px[i + 3] = Math.round((aOrig / 255) * alphaNorm * 255);
  }

  ctx.putImageData(imgData, 0, 0);
  return work;
}

/**
 * Computes natural signature placement dimensions that preserve exact aspect ratio
 * and prevent tall/narrow monograms from oversizing vertically.
 */
export function computeRealisticSignatureSize(
  pageW: number,
  pageH: number,
  scaleFrac: number,
  badgeAspectRatio: number,
  isStampMode = false
): { sigW: number; sigH: number } {
  const safeAspect = Number.isFinite(badgeAspectRatio) && badgeAspectRatio > 0.04 ? badgeAspectRatio : 0.35;
  const rawSigW = pageW * scaleFrac;
  const maxHeightFrac = isStampMode
    ? Math.min(0.42, Math.max(0.18, scaleFrac * 1.05))
    : Math.min(0.3, Math.max(0.12, scaleFrac * 0.72));
  const maxSigH = pageH * maxHeightFrac;

  let sigW = rawSigW;
  let sigH = sigW * safeAspect;

  if (sigH > maxSigH) {
    sigH = maxSigH;
    sigW = sigH / safeAspect;
  }

  return { sigW, sigH };
}

/**
 * Renders the unified high-DPI signature artwork onto a Canvas (caller must release it).
 * By default (`showCardBg = false` and no extra metadata), outputs ONLY the exact transparent ink
 * with zero box, zero fill, zero outline, and tightly trimmed bounds.
 */
export async function renderUnifiedSignatureCanvas(
  options: UnifiedSignatureRenderOptions
): Promise<RenderedSignatureCanvas> {
  const ink = options.inkColor || '#072a66';
  const showCardBg = Boolean(options.showCardBg);
  const nameTrimmed = options.signerName?.trim() || '';
  const dateLabel = formatSignatureDate(options.addDate, options.dateFormat);
  const metaParts = [options.signerTitle?.trim(), options.reason?.trim(), dateLabel].filter(Boolean);
  const subText = metaParts.join(' • ');
  const stampId = `SIG-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  // -------------------------------------------------------------------------
  // 1. Official Stamp Mode
  // -------------------------------------------------------------------------
  if (options.mode === 'stamp') {
    if (options.hasStampedPad && options.stampCanvasDataUrl) {
      const padImg = await loadHtmlImage(options.stampCanvasDataUrl, 'Could not read stamp imprint.');
      const temp = document.createElement('canvas');
      temp.width = Math.max(1, padImg.naturalWidth || padImg.width || 1);
      temp.height = Math.max(1, padImg.naturalHeight || padImg.height || 1);
      try {
        const tctx = temp.getContext('2d');
        if (!tctx) throw new Error('Canvas unavailable.');
        tctx.drawImage(padImg, 0, 0);
        const trimmed = trimTransparentCanvas(temp, 10, 10);
        const outCanvas = trimmed || temp;
        if (showCardBg) {
          const pad = 16;
          const card = document.createElement('canvas');
          card.width = outCanvas.width + pad * 2;
          card.height = outCanvas.height + pad * 2;
          const cctx = card.getContext('2d');
          if (cctx) {
            cctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
            cctx.fillRect(0, 0, card.width, card.height);
            cctx.drawImage(outCanvas, pad, pad);
          }
          if (trimmed) releaseCanvas(trimmed);
          releaseCanvas(temp);
          return {
            canvas: card,
            width: card.width,
            height: card.height,
            badgeAspectRatio: card.height / Math.max(1, card.width),
          };
        }
        if (trimmed) releaseCanvas(temp);
        return {
          canvas: outCanvas,
          width: outCanvas.width,
          height: outCanvas.height,
          badgeAspectRatio: outCanvas.height / Math.max(1, outCanvas.width),
        };
      } catch (err) {
        releaseCanvas(temp);
        throw err;
      }
    }

    const sw = 920;
    const sh =
      options.stampStyle === 'round' || options.stampStyle === 'oval' || options.stampStyle === 'photo'
        ? 660
        : 380;
    const stampCanvas = document.createElement('canvas');
    stampCanvas.width = sw;
    stampCanvas.height = sh;
    try {
      const sctx = stampCanvas.getContext('2d');
      if (!sctx) throw new Error('Canvas unavailable.');
      sctx.clearRect(0, 0, sw, sh);
      await drawOfficialStampImprint(sctx, {
        cx: sw / 2,
        cy: sh / 2,
        radius: Math.min(sw, sh) * 0.42,
        style: options.stampStyle || 'round',
        inkColor: ink,
        signerName: nameTrimmed || 'AUTHORIZED OFFICE',
        signerTitle: options.signerTitle,
        reason: options.reason,
        addDate: Boolean(options.addDate),
        intensity: 0.92,
        rotationDeg: -4,
        extractedPhotoUrl: options.extractedStampPhotoUrl,
      });

      const trimmed = trimTransparentCanvas(stampCanvas, 12, 8);
      const baseCanvas = trimmed || stampCanvas;

      if (showCardBg) {
        const pad = 18;
        const card = document.createElement('canvas');
        card.width = baseCanvas.width + pad * 2;
        card.height = baseCanvas.height + pad * 2;
        const cctx = card.getContext('2d');
        if (cctx) {
          cctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
          cctx.fillRect(0, 0, card.width, card.height);
          cctx.drawImage(baseCanvas, pad, pad);
        }
        if (trimmed) releaseCanvas(trimmed);
        releaseCanvas(stampCanvas);
        return {
          canvas: card,
          width: card.width,
          height: card.height,
          badgeAspectRatio: card.height / Math.max(1, card.width),
        };
      }

      if (trimmed) releaseCanvas(stampCanvas);
      return {
        canvas: baseCanvas,
        width: baseCanvas.width,
        height: baseCanvas.height,
        badgeAspectRatio: baseCanvas.height / Math.max(1, baseCanvas.width),
      };
    } catch (err) {
      releaseCanvas(stampCanvas);
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // 2. Hand-Drawn Signature OR Uploaded Signature Image
  // -------------------------------------------------------------------------
  const isDrawnOrUploaded =
    (options.mode === 'draw' && options.hasDrawnSignature && Boolean(options.drawnSignatureDataUrl)) ||
    (options.mode === 'upload' && Boolean(options.uploadedSignatureDataUrl));

  if (isDrawnOrUploaded) {
    const srcUrl =
      options.mode === 'upload' ? options.uploadedSignatureDataUrl! : options.drawnSignatureDataUrl!;
    const sigImg = await loadHtmlImage(srcUrl, 'Could not read signature image.');
    const shouldStripPaper = options.mode === 'upload' && options.uploadedRemoveWhiteBg !== false;
    const cleaned = extractCleanSignatureCanvas(sigImg, shouldStripPaper, 1400);
    const trimmed = trimTransparentCanvas(cleaned, 6, 8);
    if (trimmed) {
      releaseCanvas(cleaned);
    }
    const inkCanvas = trimmed || cleaned;
    const hasMeta = Boolean(nameTrimmed || subText || options.includeVerificationBadge);

    // PURE REALISTIC SIGNATURE (Default):
    // Zero box, zero fill, zero outline, zero extra text — ONLY the exact tightly trimmed ink!
    if (!showCardBg && !hasMeta) {
      return {
        canvas: inkCanvas,
        width: inkCanvas.width,
        height: inkCanvas.height,
        badgeAspectRatio: inkCanvas.height / Math.max(1, inkCanvas.width),
      };
    }

    // Optional Metadata and/or Explicit White Backdrop Card (always preserves true ink aspect ratio)
    try {
      const targetInkW = Math.max(480, Math.min(1100, inkCanvas.width));
      const inkScale = targetInkW / Math.max(1, inkCanvas.width);
      const drawInkW = Math.round(inkCanvas.width * inkScale);
      const drawInkH = Math.max(48, Math.min(540, Math.round(inkCanvas.height * inkScale)));

      const padX = showCardBg ? 32 : 10;
      const padTop = showCardBg ? 24 : 8;
      const padBottom = showCardBg ? 24 : 8;
      const metaBlockH = hasMeta
        ? (nameTrimmed ? 38 : 0) + (subText || options.includeVerificationBadge ? 30 : 0) + 18
        : 0;

      const cw = Math.max(drawInkW + padX * 2, hasMeta ? 560 : drawInkW + padX * 2);
      const ch = padTop + drawInkH + metaBlockH + padBottom;

      const out = document.createElement('canvas');
      out.width = cw;
      out.height = ch;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');

      ctx.clearRect(0, 0, cw, ch);

      if (showCardBg) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.fillRect(4, 4, cw - 8, ch - 8);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        ctx.strokeRect(4, 4, cw - 8, ch - 8);
      }

      // Draw tight-trimmed signature centered horizontally at exact natural aspect ratio
      const dx = Math.round((cw - drawInkW) / 2);
      const dy = padTop;
      ctx.drawImage(inkCanvas, dx, dy, drawInkW, drawInkH);

      if (hasMeta) {
        let cursorY = dy + drawInkH + 10;
        if (showCardBg) {
          ctx.strokeStyle = ink;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(padX, cursorY);
          ctx.lineTo(cw - padX, cursorY);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        cursorY += 28;

        if (nameTrimmed) {
          ctx.fillStyle = '#0f172a';
          ctx.font = '700 24px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(nameTrimmed, cw / 2, cursorY, cw - padX * 2);
          cursorY += 28;
        }

        if (subText || options.includeVerificationBadge) {
          const footerLine = [subText, options.includeVerificationBadge ? `VERIFIED ${stampId}` : '']
            .filter(Boolean)
            .join(' • ');
          ctx.fillStyle = '#334155';
          ctx.font = '600 18px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(footerLine, cw / 2, cursorY, cw - padX * 2);
        }
        ctx.textAlign = 'left';
      }

      if (!showCardBg) {
        const finalTrimmed = trimTransparentCanvas(out, 6, 8);
        if (finalTrimmed) {
          releaseCanvas(out);
          return {
            canvas: finalTrimmed,
            width: finalTrimmed.width,
            height: finalTrimmed.height,
            badgeAspectRatio: finalTrimmed.height / Math.max(1, finalTrimmed.width),
          };
        }
      }

      return {
        canvas: out,
        width: out.width,
        height: out.height,
        badgeAspectRatio: out.height / Math.max(1, out.width),
      };
    } finally {
      releaseCanvas(inkCanvas);
    }
  }

  // -------------------------------------------------------------------------
  // 3. Typed Script Signature (High-DPI Pure Ink by Default, No Box / No Fill)
  // -------------------------------------------------------------------------
  const typedText = nameTrimmed || 'Authorized Signatory';
  const typedStyle = options.typedFontStyle || 'serif-italic';
  const scriptFont =
    typedStyle === 'cursive'
      ? 'italic 116px "Brush Script MT", "Segoe Script", "Apple Chancery", cursive, Georgia, serif'
      : typedStyle === 'bold-sans'
        ? '700 94px "Noto Sans Devanagari", "Segoe UI", system-ui, Arial, sans-serif'
        : 'italic 700 108px Georgia, "Times New Roman", "Noto Serif", serif';

  const hasSubMeta = Boolean(subText || options.includeVerificationBadge);
  const measure = document.createElement('canvas');
  let canvas: HTMLCanvasElement | null = null;

  try {
    const mctx = measure.getContext('2d');
    if (!mctx) throw new Error('Canvas unavailable.');
    mctx.font = scriptFont;
    const textW = Math.ceil(mctx.measureText(typedText).width);

    const padX = showCardBg ? 56 : 24;
    const padY = showCardBg ? 36 : 18;
    const cw = Math.max(360, Math.min(1400, textW + padX * 2));
    const scriptBlockH = 152;
    const metaBlockH = hasSubMeta
      ? (subText ? 34 : 0) + (options.includeVerificationBadge ? 30 : 0) + (showCardBg ? 24 : 12)
      : 0;
    const ch = padY * 2 + scriptBlockH + metaBlockH;

    canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');

    ctx.clearRect(0, 0, cw, ch);

    if (showCardBg) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fillRect(6, 6, cw - 12, ch - 12);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, cw - 12, ch - 12);
    }

    ctx.fillStyle = ink;
    ctx.font = scriptFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(typedText, cw / 2, padY + scriptBlockH * 0.52, cw - padX * 1.4);

    if (hasSubMeta) {
      let cy = padY + scriptBlockH;
      if (showCardBg) {
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(padX, cy);
        ctx.lineTo(cw - padX, cy);
        ctx.stroke();
        ctx.globalAlpha = 1;
        cy += 24;
      } else {
        cy += 12;
      }

      if (subText) {
        ctx.fillStyle = '#334155';
        ctx.font = '600 24px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
        ctx.fillText(subText, cw / 2, cy, cw - padX * 1.5);
        cy += 32;
      }
      if (options.includeVerificationBadge) {
        ctx.fillStyle = ink;
        ctx.font = '700 21px monospace';
        ctx.fillText(`E-SIGNED • ${stampId}`, cw / 2, cy, cw - padX * 1.5);
      }
    }

    if (!showCardBg) {
      const trimmed = trimTransparentCanvas(canvas, 8, 8);
      if (trimmed) {
        releaseCanvas(canvas);
        canvas = null;
        return {
          canvas: trimmed,
          width: trimmed.width,
          height: trimmed.height,
          badgeAspectRatio: trimmed.height / Math.max(1, trimmed.width),
        };
      }
    }

    const outCanvas = canvas;
    canvas = null;
    return {
      canvas: outCanvas,
      width: outCanvas.width,
      height: outCanvas.height,
      badgeAspectRatio: outCanvas.height / Math.max(1, outCanvas.width),
    };
  } finally {
    releaseCanvas(measure);
    if (canvas) releaseCanvas(canvas);
  }
}

export async function renderUnifiedSignaturePng(
  options: UnifiedSignatureRenderOptions
): Promise<RenderedSignaturePng> {
  const rendered = await renderUnifiedSignatureCanvas(options);
  try {
    const pngBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      rendered.canvas.toBlob(
        (b) => (b ? b.arrayBuffer().then(resolve) : reject(new Error('Signature stamp render failed.'))),
        'image/png'
      );
    });
    return {
      pngBytes,
      width: rendered.width,
      height: rendered.height,
      badgeAspectRatio: rendered.badgeAspectRatio,
    };
  } finally {
    releaseCanvas(rendered.canvas);
  }
}
