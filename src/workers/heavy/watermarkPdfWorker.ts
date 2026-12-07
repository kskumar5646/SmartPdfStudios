/**
 * Dedicated Isolated Watermark PDF Web Worker (Disk-Backed Streaming Blob Output)
 * Applies vector text, pre-rendered Unicode PNG stamps, or logo image watermarks across heavy PDFs
 * completely off the main UI thread, streaming output directly into 4 MB Blob chunks without
 * pdf-lib's monolithic save() Uint8Array RAM spike, then terminates immediately to free 100% RAM.
 */

import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { streamPdfDocumentToBlob } from '../../utilities/processors/heavyEngines/heavyStreamUtils';

export interface WatermarkWorkerJob {
  id: string;
  kind: 'watermark-apply';
  file: File;
  label: string;
  subLineText: string;
  options: {
    fontSize: number;
    opacity: number;
    colorHex: string;
    rotation: number;
    position:
      | 'top-left'
      | 'top'
      | 'top-right'
      | 'left'
      | 'center'
      | 'right'
      | 'bottom-left'
      | 'bottom'
      | 'bottom-right'
      | 'tile';
    pageScope: 'all' | 'first' | 'skip-first' | 'odd' | 'even' | 'custom';
    customPageRange?: string;
    borderStyle: 'none' | 'box' | 'double';
    fontStyle: 'sans' | 'serif' | 'mono';
    tileDensity: 'sparse' | 'medium' | 'dense';
    compressOutput?: boolean;
    logoScalePercent?: number;
  };
  logoPayload?: {
    bytes: ArrayBuffer;
    kind: 'png' | 'jpg';
  };
  mainUnicodePng?: {
    bytes: ArrayBuffer;
    widthPt: number;
    heightPt: number;
  };
  subUnicodePng?: {
    bytes: ArrayBuffer;
    widthPt: number;
    heightPt: number;
  };
}

interface WatermarkWorkerResponse {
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
  } satisfies WatermarkWorkerResponse);
}

function hexToRgb01(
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

self.onmessage = async (event: MessageEvent<WatermarkWorkerJob>) => {
  const job = event.data;
  const { id } = job;

  try {
    postProgress(id, 12, 'Loading PDF in dedicated Watermark worker...');
    let fileBytes: ArrayBuffer | null = await job.file.arrayBuffer();
    const pdfDoc = await PDFDocument.load(fileBytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
    });
    fileBytes = null;

    if (pdfDoc.isEncrypted || pdfDoc.context.trailerInfo.Encrypt) {
      throw new Error('Encrypted PDF must be decrypted before applying watermark.');
    }

    const opts = job.options;
    const fontChoice = opts.fontStyle || 'sans';
    const helveticaFont = await pdfDoc.embedFont(
      fontChoice === 'serif'
        ? StandardFonts.TimesRomanBold
        : fontChoice === 'mono'
          ? StandardFonts.CourierBold
          : StandardFonts.HelveticaBold
    );
    const subFont = await pdfDoc.embedFont(
      fontChoice === 'serif'
        ? StandardFonts.TimesRoman
        : fontChoice === 'mono'
          ? StandardFonts.Courier
          : StandardFonts.Helvetica
    );

    const pages = pdfDoc.getPages();
    const totalPages = pages.length;
    const [cr, cg, cb] = hexToRgb01(opts.colorHex);

    let customSet: Set<number> | null = null;
    if (opts.pageScope === 'custom' && opts.customPageRange?.trim()) {
      customSet = new Set(parseOrderedPagesInput(opts.customPageRange, totalPages));
    }

    let embeddedLogo: Awaited<ReturnType<PDFDocument['embedPng']>> | null = null;
    if (job.logoPayload) {
      const logoBytes = new Uint8Array(job.logoPayload.bytes);
      try {
        embeddedLogo =
          job.logoPayload.kind === 'png'
            ? await pdfDoc.embedPng(logoBytes)
            : await pdfDoc.embedJpg(logoBytes);
      } catch {
        embeddedLogo = await pdfDoc.embedPng(logoBytes);
      }
    }

    const embeddedMainUnicode = job.mainUnicodePng
      ? {
          image: await pdfDoc.embedPng(new Uint8Array(job.mainUnicodePng.bytes)),
          widthPt: job.mainUnicodePng.widthPt,
          heightPt: job.mainUnicodePng.heightPt,
        }
      : null;

    const embeddedSubUnicode = job.subUnicodePng
      ? {
          image: await pdfDoc.embedPng(new Uint8Array(job.subUnicodePng.bytes)),
          widthPt: job.subUnicodePng.widthPt,
          heightPt: job.subUnicodePng.heightPt,
        }
      : null;

    const getAnchorCenter = (width: number, height: number, boxW: number, boxH: number) => {
      const padX = Math.max(26, boxW / 2 + 24);
      const padY = Math.max(26, boxH / 2 + 24);
      let cx = width / 2;
      let cy = height / 2;
      if (opts.position.includes('left')) cx = Math.min(width / 2, padX);
      else if (opts.position.includes('right')) cx = Math.max(width / 2, width - padX);
      if (opts.position.includes('top')) cy = Math.max(height / 2, height - padY);
      else if (opts.position.includes('bottom')) cy = Math.min(height / 2, padY);
      return { cx, cy };
    };

    const drawCenteredTextOrPng = (
      page: (typeof pages)[number],
      text: string,
      vectorFont: typeof helveticaFont,
      unicodeStamp: typeof embeddedMainUnicode,
      cfg: { size: number; opacity: number; rotateDeg: number; cx: number; cy: number }
    ) => {
      const rad = (cfg.rotateDeg * Math.PI) / 180;
      if (unicodeStamp) {
        const dx = unicodeStamp.widthPt / 2;
        const dy = unicodeStamp.heightPt / 2;
        page.drawImage(unicodeStamp.image, {
          x: cfg.cx - (dx * Math.cos(rad) - dy * Math.sin(rad)),
          y: cfg.cy - (dx * Math.sin(rad) + dy * Math.cos(rad)),
          width: unicodeStamp.widthPt,
          height: unicodeStamp.heightPt,
          ...(cfg.rotateDeg !== 0 ? { rotate: degrees(cfg.rotateDeg) } : {}),
        });
        return;
      }
      const tw = vectorFont.widthOfTextAtSize(text, cfg.size);
      const th = vectorFont.heightAtSize(cfg.size);
      const dx = tw / 2;
      const dy = th / 2;
      page.drawText(text, {
        x: cfg.cx - (dx * Math.cos(rad) - dy * Math.sin(rad)),
        y: cfg.cy - (dx * Math.sin(rad) + dy * Math.cos(rad)),
        size: cfg.size,
        font: vectorFont,
        color: rgb(cr, cg, cb),
        opacity: cfg.opacity,
        ...(cfg.rotateDeg !== 0 ? { rotate: degrees(cfg.rotateDeg) } : {}),
      });
    };

    const densityDivX = opts.tileDensity === 'dense' ? 3.2 : opts.tileDensity === 'sparse' ? 1.7 : 2.35;
    const densityDivY = opts.tileDensity === 'dense' ? 4.2 : opts.tileDensity === 'sparse' ? 2.1 : 3.05;

    for (let idx = 0; idx < pages.length; idx++) {
      const pageNum = idx + 1;
      if (opts.pageScope === 'first' && idx !== 0) continue;
      if (opts.pageScope === 'skip-first' && idx === 0) continue;
      if (opts.pageScope === 'odd' && pageNum % 2 === 0) continue;
      if (opts.pageScope === 'even' && pageNum % 2 === 1) continue;
      if (opts.pageScope === 'custom' && customSet && !customSet.has(pageNum)) continue;

      const page = pages[idx];
      const box = page.getCropBox() || page.getMediaBox();
      const rawSz = page.getSize();
      const bx = box.x || 0;
      const by = box.y || 0;
      const bw = box.width || rawSz.width;
      const bh = box.height || rawSz.height;
      const pageRot = ((((Math.round((page.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
      const width = pageRot === 90 || pageRot === 270 ? bh : bw;
      const height = pageRot === 90 || pageRot === 270 ? bw : bh;

      const toUserPt = (vx: number, vy: number): { x: number; y: number } => {
        if (pageRot === 90) return { x: bx + bw - vy, y: by + vx };
        if (pageRot === 180) return { x: bx + bw - vx, y: by + bh - vy };
        if (pageRot === 270) return { x: bx + vy, y: by + bh - vx };
        return { x: bx + vx, y: by + vy };
      };

      if (embeddedLogo) {
        const scaleFrac = Math.max(0.08, Math.min(0.85, (opts.logoScalePercent || 32) / 100));
        const targetW = width * scaleFrac;
        const targetH = (embeddedLogo.height / embeddedLogo.width) * targetW;

        if (opts.position === 'tile') {
          const stepX = Math.max(targetW * 1.25, width / densityDivX);
          const stepY = Math.max(targetH * 1.3, height / densityDivY);
          const tileW = targetW * 0.72;
          const tileH = targetH * 0.72;
          const totalRot = pageRot + opts.rotation;
          const rad = (totalRot * Math.PI) / 180;
          const dx = tileW / 2;
          const dy = tileH / 2;
          for (let cx = stepX * 0.45; cx < width; cx += stepX) {
            for (let cy = stepY * 0.45; cy < height; cy += stepY) {
              const u = toUserPt(cx, cy);
              page.drawImage(embeddedLogo, {
                x: u.x - (dx * Math.cos(rad) - dy * Math.sin(rad)),
                y: u.y - (dx * Math.sin(rad) + dy * Math.cos(rad)),
                width: tileW,
                height: tileH,
                opacity: Math.max(0.08, opts.opacity * 0.8),
                ...(totalRot !== 0 ? { rotate: degrees(totalRot) } : {}),
              });
            }
          }
        } else {
          const { cx, cy } = getAnchorCenter(width, height, targetW, targetH);
          const u = toUserPt(cx, cy);
          const totalRot = pageRot + opts.rotation;
          const rad = (totalRot * Math.PI) / 180;
          const dx = targetW / 2;
          const dy = targetH / 2;
          page.drawImage(embeddedLogo, {
            x: u.x - (dx * Math.cos(rad) - dy * Math.sin(rad)),
            y: u.y - (dx * Math.sin(rad) + dy * Math.cos(rad)),
            width: targetW,
            height: targetH,
            opacity: opts.opacity,
            ...(totalRot !== 0 ? { rotate: degrees(totalRot) } : {}),
          });
        }
        if ((idx + 1) % 25 === 0) {
          postProgress(id, 20 + Math.round(((idx + 1) / totalPages) * 40), `Watermarking page ${idx + 1} of ${totalPages}...`);
          await yieldWorker();
        }
        continue;
      }

      if (opts.position === 'tile') {
        const sz = Math.min(opts.fontSize, 26);
        const stepX = Math.max(120, width / densityDivX);
        const stepY = Math.max(130, height / densityDivY);
        const totalRot = pageRot + opts.rotation;
        for (let cx = stepX * 0.45; cx < width; cx += stepX) {
          for (let cy = stepY * 0.45; cy < height; cy += stepY) {
            const u = toUserPt(cx, cy);
            drawCenteredTextOrPng(page, job.label, helveticaFont, embeddedMainUnicode, {
              size: sz,
              opacity: Math.max(0.08, opts.opacity * 0.78),
              rotateDeg: totalRot,
              cx: u.x,
              cy: u.y,
            });
          }
        }
        if ((idx + 1) % 25 === 0) {
          postProgress(id, 20 + Math.round(((idx + 1) / totalPages) * 40), `Watermarking page ${idx + 1} of ${totalPages}...`);
          await yieldWorker();
        }
        continue;
      }

      const effectiveSize = opts.position === 'center' ? opts.fontSize : Math.min(opts.fontSize, 26);
      const effectiveRot =
        opts.position === 'center' ? opts.rotation : opts.position === 'left' || opts.position === 'right' ? opts.rotation : 0;
      const totalRot = pageRot + effectiveRot;
      const estTextW = embeddedMainUnicode
        ? embeddedMainUnicode.widthPt
        : helveticaFont.widthOfTextAtSize(job.label, effectiveSize);
      const estTextH = effectiveSize * (job.subLineText ? 1.75 : 1.15);
      const { cx, cy } = getAnchorCenter(width, height, estTextW + 24, estTextH + 16);
      const uCenter = toUserPt(cx, cy);

      if (opts.borderStyle !== 'none') {
        const padX = Math.max(14, effectiveSize * 0.45);
        const padY = Math.max(10, effectiveSize * 0.35);
        const boxW = estTextW + padX * 2;
        const boxH = estTextH + padY * 2;
        const rad = (totalRot * Math.PI) / 180;
        const dx = boxW / 2;
        const dy = boxH / 2;
        page.drawRectangle({
          x: uCenter.x - (dx * Math.cos(rad) - dy * Math.sin(rad)),
          y: uCenter.y - (dx * Math.sin(rad) + dy * Math.cos(rad)),
          width: boxW,
          height: boxH,
          borderColor: rgb(cr, cg, cb),
          borderWidth: Math.max(1.5, effectiveSize * 0.06),
          borderOpacity: Math.min(1, opts.opacity + 0.12),
          ...(totalRot !== 0 ? { rotate: degrees(totalRot) } : {}),
        });
        if (opts.borderStyle === 'double') {
          const inset = 4;
          const idx2 = dx - inset;
          const idy2 = dy - inset;
          page.drawRectangle({
            x: uCenter.x - (idx2 * Math.cos(rad) - idy2 * Math.sin(rad)),
            y: uCenter.y - (idx2 * Math.sin(rad) + idy2 * Math.cos(rad)),
            width: Math.max(8, boxW - inset * 2),
            height: Math.max(8, boxH - inset * 2),
            borderColor: rgb(cr, cg, cb),
            borderWidth: 1,
            borderOpacity: Math.min(1, opts.opacity + 0.1),
            ...(totalRot !== 0 ? { rotate: degrees(totalRot) } : {}),
          });
        }
      }

      const mainPivotU = toUserPt(cx, job.subLineText ? cy + effectiveSize * 0.22 : cy);
      drawCenteredTextOrPng(page, job.label, helveticaFont, embeddedMainUnicode, {
        size: effectiveSize,
        opacity: opts.opacity,
        rotateDeg: totalRot,
        cx: mainPivotU.x,
        cy: mainPivotU.y,
      });

      if (job.subLineText) {
        const subSize = Math.max(8, Math.round(effectiveSize * 0.32));
        const rad = (effectiveRot * Math.PI) / 180;
        const offsetY = -(effectiveSize * 0.52);
        const subCx = cx - offsetY * Math.sin(rad);
        const subCy = cy + offsetY * Math.cos(rad);
        const subU = toUserPt(subCx, subCy);
        drawCenteredTextOrPng(page, job.subLineText, subFont, embeddedSubUnicode, {
          size: subSize,
          opacity: Math.min(1, opts.opacity + 0.08),
          rotateDeg: totalRot,
          cx: subU.x,
          cy: subU.y,
        });
      }

      if ((idx + 1) % 25 === 0) {
        postProgress(id, 20 + Math.round(((idx + 1) / totalPages) * 40), `Watermarking page ${idx + 1} of ${totalPages}...`);
        await yieldWorker();
      }
    }

    let outBlob: Blob;
    if (job.file.size > 18 * 1024 * 1024) {
      // Zero-heap disk-backed streaming serializer avoids pdf-lib's monolithic Uint8Array save() OOM!
      postProgress(id, 62, 'Streaming watermarked PDF directly to disk-backed Blob...');
      outBlob = await streamPdfDocumentToBlob(pdfDoc, {
        onProgress: (pct, msg) => postProgress(id, pct, msg),
        progressStart: 62,
        progressSpan: 34,
      });
    } else {
      const saved = await pdfDoc.save({
        useObjectStreams: false,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      outBlob = new Blob([saved as unknown as BlobPart], { type: 'application/pdf' });
    }

    self.postMessage({
      id,
      type: 'success',
      data: outBlob,
    } satisfies WatermarkWorkerResponse);
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Dedicated Watermark worker failed.',
    } satisfies WatermarkWorkerResponse);
  }
};
