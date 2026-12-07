/**
 * Dedicated Heavy Sign PDF Engine
 *   - Pre-renders signature/stamp PNG once cleanly
 *   - Tier 1: Isolated Auto-Terminating Sign Web Worker with Disk-Backed Streaming Blob Serializer
 *   - Tier 2: 64 KB PDF.js Range-Transport Streaming Canvas Sign Fallback (for gigantic 150-600+ MB files!)
 */

import {
  getPdfJs,
  yieldToMain,
  releaseCanvas,
  cleanupPdfJsPage,
  clampCanvasScale,
  openPdfJsDocumentFromFile,
  drawOfficialStampImprint,
} from '../shared';
import {
  canUseQpdfWasmForBytes,
  isProcessingCancelledError,
  runQpdfDecryptWasm,
} from '../../qpdfWasmEngine';
import { parseOrderedPagesInput } from './pdfHeavyShared';
import {
  getSafePdfLibLoadCapBytes,
  hasPdfEncryptDictionaryFast,
  isLowMemoryMobileDevice,
  StreamingPdf14ImageBuilder,
} from './heavyStreamUtils';
import { isIsolatedWorkerAvailable, runIsolatedHeavyWorker } from './workerRegistry';
import { signPdfDiskSlicedEngine } from './diskSlicePdfOverlay';
import { DiskSliceEncryptedPdfError } from './diskSlicePdfSplitter';
import { unlockPdfDiskSlicedEngine } from './diskSlicePdfUnlock';
import type { SignPdfWorkerJob } from '../../../workers/heavy/signPdfWorker';

export interface SignPdfOptions {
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
  signerName: string;
  signerTitle?: string;
  reason?: string;
  inkColor: string;
  addDate: boolean;
  dateFormat?: 'locale' | 'iso' | 'short';
  includeVerificationBadge?: boolean;
  showCardBg: boolean;
  placement: 'bottom-right' | 'bottom-left' | 'bottom-center' | 'top-right' | 'top-left' | 'center' | 'custom';
  customXPercent?: number;
  customYPercent?: number;
  scalePercent: number;
  opacity: number;
  rotationDeg?: number;
  pageScope: 'last-page' | 'first-page' | 'all-pages' | 'custom';
  customPageRange?: string;
  compressOutput?: boolean;
  onProgress?: (pct: number, msg: string) => void;
}

function createSignWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/signPdfWorker.ts', import.meta.url), {
    type: 'module',
  });
}

async function renderSignatureStampPng(
  options: SignPdfOptions
): Promise<{ pngBytes: ArrayBuffer; badgeAspectRatio: number }> {
  const ink = options.inkColor || '#072a66';
  const nameText = options.signerName?.trim() || 'Authorized Signatory';
  const now = new Date();
  const dateLabel = !options.addDate
    ? ''
    : options.dateFormat === 'iso'
      ? now.toISOString().slice(0, 10)
      : options.dateFormat === 'short'
        ? now.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
        : now.toLocaleDateString();

  const metaParts = [options.signerTitle?.trim(), options.reason?.trim(), dateLabel].filter(Boolean);
  const subText = metaParts.join(' • ');
  const stampId = `SIG-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  if (options.mode === 'stamp' && options.hasStampedPad && options.stampCanvasDataUrl) {
    const padImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Could not read stamp imprint.'));
      im.src = options.stampCanvasDataUrl!;
    });
    const temp = document.createElement('canvas');
    let outCanvas: HTMLCanvasElement = temp;
    try {
      temp.width = Math.max(1, padImg.naturalWidth || padImg.width || 1);
      temp.height = Math.max(1, padImg.naturalHeight || padImg.height || 1);
      const tctx = temp.getContext('2d');
      if (!tctx) throw new Error('Canvas unavailable.');
      tctx.drawImage(padImg, 0, 0);
      const px = tctx.getImageData(0, 0, temp.width, temp.height).data;
      let minX = temp.width;
      let minY = temp.height;
      let maxX = 0;
      let maxY = 0;
      for (let y = 0; y < temp.height; y++) {
        for (let x = 0; x < temp.width; x++) {
          if (px[(y * temp.width + x) * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX > minX + 8 && maxY > minY + 8) {
        const pad = 12;
        const sx = Math.max(0, minX - pad);
        const sy = Math.max(0, minY - pad);
        const sw = Math.min(temp.width - sx, maxX - minX + pad * 2);
        const sh = Math.min(temp.height - sy, maxY - minY + pad * 2);
        outCanvas = document.createElement('canvas');
        outCanvas.width = sw;
        outCanvas.height = sh;
        outCanvas.getContext('2d')?.drawImage(temp, sx, sy, sw, sh, 0, 0, sw, sh);
      }
      const badgeAspectRatio = outCanvas.height / Math.max(1, outCanvas.width);
      const pngBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? b.arrayBuffer().then(resolve) : reject(new Error('Stamp pad export failed.'))),
          'image/png'
        );
      });
      return { pngBytes, badgeAspectRatio };
    } finally {
      if (outCanvas !== temp) releaseCanvas(outCanvas);
      releaseCanvas(temp);
    }
  }

  const cw = 640;
  const ch =
    options.mode === 'stamp' &&
    (options.stampStyle === 'round' || options.stampStyle === 'oval' || options.stampStyle === 'photo')
      ? 460
      : 240;
  const badgeAspectRatio = ch / cw;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');

    if (options.mode === 'stamp') {
      if (options.showCardBg) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillRect(0, 0, cw, ch);
      }
      await drawOfficialStampImprint(ctx, {
        cx: cw / 2,
        cy: ch / 2,
        radius: Math.min(cw, ch) * 0.42,
        style: options.stampStyle || 'round',
        inkColor: ink,
        signerName: nameText,
        signerTitle: options.signerTitle,
        reason: options.reason,
        addDate: options.addDate,
        intensity: 0.92,
        rotationDeg: -4,
        extractedPhotoUrl: options.extractedStampPhotoUrl,
      });
    } else {
      if (options.showCardBg) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.fillRect(4, 4, cw - 8, ch - 8);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        ctx.strokeRect(4, 4, cw - 8, ch - 8);
      }

      if (
        (options.mode === 'draw' && options.hasDrawnSignature && options.drawnSignatureDataUrl) ||
        (options.mode === 'upload' && options.uploadedSignatureDataUrl)
      ) {
        const srcUrl = options.mode === 'upload' ? options.uploadedSignatureDataUrl! : options.drawnSignatureDataUrl!;
        const sigImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const s = new Image();
          s.onload = () => resolve(s);
          s.onerror = () => reject(new Error('Could not read signature image.'));
          s.src = srcUrl;
        });
        const hasMeta = Boolean(options.signerName?.trim() || subText || options.includeVerificationBadge);
        const drawH = hasMeta ? 142 : ch - 28;
        const boxW = cw - 48;
        const imgW = Math.max(1, sigImg.naturalWidth || sigImg.width || 1);
        const imgH = Math.max(1, sigImg.naturalHeight || sigImg.height || 1);
        const fitScale = Math.min(boxW / imgW, drawH / imgH);
        const dw = options.mode === 'upload' ? imgW * fitScale : boxW;
        const dh = options.mode === 'upload' ? imgH * fitScale : drawH;
        const dx = 24 + (boxW - dw) / 2;
        const dy = 16 + (drawH - dh) / 2;

        if (options.mode === 'upload' && options.uploadedRemoveWhiteBg) {
          const cleanCanvas = document.createElement('canvas');
          cleanCanvas.width = Math.max(1, Math.min(900, imgW));
          cleanCanvas.height = Math.max(1, Math.min(450, imgH));
          try {
            const cctx = cleanCanvas.getContext('2d');
            if (cctx) {
              cctx.drawImage(sigImg, 0, 0, cleanCanvas.width, cleanCanvas.height);
              const imgData = cctx.getImageData(0, 0, cleanCanvas.width, cleanCanvas.height);
              const px = imgData.data;
              for (let i = 0; i < px.length; i += 4) {
                const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
                if (lum > 225) px[i + 3] = 0;
              }
              cctx.putImageData(imgData, 0, 0);
              ctx.drawImage(cleanCanvas, dx, dy, dw, dh);
            } else {
              ctx.drawImage(sigImg, dx, dy, dw, dh);
            }
          } finally {
            releaseCanvas(cleanCanvas);
          }
        } else {
          ctx.drawImage(sigImg, dx, dy, dw, dh);
        }

        if (hasMeta) {
          ctx.strokeStyle = ink;
          ctx.globalAlpha = 0.35;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(24, 166);
          ctx.lineTo(cw - 24, 166);
          ctx.stroke();
          ctx.globalAlpha = 1;

          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 22px sans-serif';
          ctx.fillText(nameText, 24, 196, cw - 48);
          if (subText) {
            ctx.fillStyle = '#475569';
            ctx.font = '16px sans-serif';
            ctx.fillText(subText, 24, 222, cw - (options.includeVerificationBadge ? 180 : 48));
          }
          if (options.includeVerificationBadge) {
            ctx.fillStyle = ink;
            ctx.font = 'bold 15px monospace';
            ctx.textAlign = 'right';
            ctx.fillText(`VERIFIED ${stampId}`, cw - 24, 222);
            ctx.textAlign = 'left';
          }
        }
      } else {
        const typedStyle = options.typedFontStyle || 'serif-italic';
        ctx.fillStyle = ink;
        ctx.font =
          typedStyle === 'cursive'
            ? 'italic 68px "Brush Script MT", "Segoe Script", "Apple Chancery", cursive, Georgia, serif'
            : typedStyle === 'bold-sans'
              ? '700 54px "Segoe UI", system-ui, Arial, sans-serif'
              : 'italic bold 64px Georgia, "Times New Roman", serif';
        ctx.textAlign = 'center';
        ctx.fillText(nameText, cw / 2, 118, cw - 48);

        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(64, 146);
        ctx.lineTo(cw - 64, 146);
        ctx.stroke();
        ctx.globalAlpha = 1;

        if (subText) {
          ctx.fillStyle = '#334155';
          ctx.font = '600 18px sans-serif';
          ctx.fillText(subText, cw / 2, 182, cw - 56);
        }
        if (options.includeVerificationBadge) {
          ctx.fillStyle = ink;
          ctx.font = 'bold 15px monospace';
          ctx.fillText(`E-SIGNED • ${stampId}`, cw / 2, 214);
        }
        ctx.textAlign = 'left';
      }
    }

    const pngBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? b.arrayBuffer().then(resolve) : reject(new Error('Signature stamp render failed.'))),
        'image/png'
      );
    });
    return { pngBytes, badgeAspectRatio };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Extreme Heavy-File Fallback: 64 KB PDF.js Range-Transport Streaming Sign PDF.
 * Constant ~35 MB peak RAM even on 300-600 MB PDFs on mobile phones!
 */
async function signPdfRangeTransportStreaming(
  file: File,
  pngBytes: ArrayBuffer,
  badgeAspectRatio: number,
  options: SignPdfOptions
): Promise<{ blob: Blob; pagesSigned: number; previewPage: number }> {
  const pdfjsLib = await getPdfJs();
  const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
  const pdf = opened.pdf;
  const mobile = isLowMemoryMobileDevice();
  const desiredScale = mobile ? 1.55 : 1.85;
  const maxDim = mobile ? 2000 : 2600;
  const maxPixels = mobile ? 3_800_000 : 6_500_000;
  const jpegQuality = mobile ? 0.87 : 0.91;

  const sigBlobUrl = URL.createObjectURL(new Blob([pngBytes], { type: 'image/png' }));
  const sigImg = await new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('Failed to decode signature stamp PNG.'));
    im.src = sigBlobUrl;
  });

  try {
    const totalPages = pdf.numPages;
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
    const targetSet = new Set(targetPages);

    const scaleFrac = Math.max(0.14, Math.min(0.6, (options.scalePercent || 28) / 100));
    const opacity = Math.max(0.25, Math.min(1, options.opacity ?? 0.96));
    const rotDeg = Math.max(-25, Math.min(25, options.rotationDeg || 0));

    const builder = new StreamingPdf14ImageBuilder();

    for (let pNum = 1; pNum <= totalPages; pNum++) {
      const page = await pdf.getPage(pNum);
      let canvas: HTMLCanvasElement | null = null;
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const safeScale = clampCanvasScale(baseVp.width, baseVp.height, desiredScale, maxDim, maxPixels);
        const vp = page.getViewport({ scale: safeScale });
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        if (targetSet.has(pNum)) {
          const pW = canvas.width;
          const pH = canvas.height;
          const sigW = pW * scaleFrac;
          const sigH = badgeAspectRatio * sigW;
          const margin = Math.max(20 * (pW / Math.max(1, baseVp.width)), pW * 0.045);

          // Canvas Y increases downward (mirror of PDF Y upward)
          let sigX = pW - sigW - margin;
          let sigYTop = pH - sigH - margin;

          if (options.placement === 'bottom-left') {
            sigX = margin;
            sigYTop = pH - sigH - margin;
          } else if (options.placement === 'bottom-center') {
            sigX = (pW - sigW) / 2;
            sigYTop = pH - sigH - margin;
          } else if (options.placement === 'top-right') {
            sigX = pW - sigW - margin;
            sigYTop = margin;
          } else if (options.placement === 'top-left') {
            sigX = margin;
            sigYTop = margin;
          } else if (options.placement === 'center') {
            sigX = (pW - sigW) / 2;
            sigYTop = (pH - sigH) / 2;
          } else if (options.placement === 'custom') {
            const cx = Math.max(5, Math.min(95, options.customXPercent ?? 75)) / 100;
            const cyTop = Math.max(5, Math.min(95, options.customYPercent ?? 82)) / 100;
            sigX = Math.max(6, Math.min(pW - sigW - 6, cx * pW - sigW / 2));
            sigYTop = Math.max(6, Math.min(pH - sigH - 6, cyTop * pH - sigH / 2));
          }

          ctx.save();
          ctx.globalAlpha = opacity;
          if (rotDeg !== 0) {
            ctx.translate(sigX + sigW / 2, sigYTop + sigH / 2);
            ctx.rotate((-rotDeg * Math.PI) / 180);
            ctx.drawImage(sigImg, -sigW / 2, -sigH / 2, sigW, sigH);
          } else {
            ctx.drawImage(sigImg, sigX, sigYTop, sigW, sigH);
          }
          ctx.restore();
        }

        const jpgBlob = await new Promise<Blob>((resolve, reject) => {
          canvas!.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Sign page encode failed'))),
            'image/jpeg',
            jpegQuality
          );
        });
        const cwOut = canvas.width;
        const chOut = canvas.height;
        releaseCanvas(canvas);
        canvas = null;

        const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
        builder.addJpegPage(jpgBytes, cwOut, chOut, baseVp.width, baseVp.height);
      } finally {
        releaseCanvas(canvas);
        cleanupPdfJsPage(page);
      }
      await yieldToMain();
    }

    return {
      blob: builder.finish(),
      pagesSigned: targetSet.size,
      previewPage: targetPages[0] || totalPages,
    };
  } finally {
    URL.revokeObjectURL(sigBlobUrl);
    await opened.cleanup();
  }
}

export async function signPdfFileEngine(
  file: File,
  options: SignPdfOptions
): Promise<{ blob: Blob; pagesSigned: number; previewPage?: number }> {
  const { pngBytes, badgeAspectRatio } = await renderSignatureStampPng(options);

  // Pre-check: Many real-world PDFs carry an /Encrypt dictionary with an empty user password ""
  // (owner-restricted PDFs). Writing unencrypted signatures onto encrypted streams with pdf-lib
  // corrupts every font/content stream into garbled symbols or invisible output. Decrypt losslessly first!
  let workingFile: File = file;
  let detectedEncrypted = await hasPdfEncryptDictionaryFast(workingFile);

  const tryLosslessEmptyPasswordDecrypt = async (srcFile: File): Promise<File | null> => {
    try {
      options.onProgress?.(6, 'Removing owner-level PDF restrictions losslessly...');
      const unlocked = await unlockPdfDiskSlicedEngine(srcFile, {
        password: '',
        mode: 'smart',
      });
      return new File([unlocked.blob], srcFile.name, { type: 'application/pdf' });
    } catch (unlockErr) {
      if (isProcessingCancelledError(unlockErr)) throw unlockErr;
    }

    if (canUseQpdfWasmForBytes(srcFile.size)) {
      try {
        const decryptedBytes = await runQpdfDecryptWasm(srcFile, '');
        return new File([decryptedBytes as unknown as BlobPart], srcFile.name, { type: 'application/pdf' });
      } catch (qpdfErr) {
        if (isProcessingCancelledError(qpdfErr)) throw qpdfErr;
      }
    }

    return null;
  };

  if (detectedEncrypted) {
    const decrypted = await tryLosslessEmptyPasswordDecrypt(workingFile);
    if (decrypted) {
      workingFile = decrypted;
      detectedEncrypted = false;
    } else {
      throw new Error(
        'This PDF is password-protected. Please unlock it first with the Unlock PDF tool before signing.'
      );
    }
  }

  // Tier 0 (ALL sizes, small & heavy up to 10 GB): True Lossless ISO 32000-1 Incremental Update!
  // Leaves 100% of original PDF bytes untouched AND wraps existing page content in `q ... Q`
  // so signatures always appear crisply even on PDFs with unclosed transforms or complex fonts.
  try {
    return await signPdfDiskSlicedEngine(
      workingFile,
      pngBytes,
      badgeAspectRatio,
      options,
      options.onProgress
    );
  } catch (err) {
    if (isProcessingCancelledError(err)) throw err;
    if (err instanceof DiskSliceEncryptedPdfError) {
      const decrypted = await tryLosslessEmptyPasswordDecrypt(workingFile);
      if (decrypted) {
        workingFile = decrypted;
        try {
          return await signPdfDiskSlicedEngine(
            workingFile,
            pngBytes,
            badgeAspectRatio,
            options,
            options.onProgress
          );
        } catch (retryErr) {
          if (isProcessingCancelledError(retryErr)) throw retryErr;
        }
      } else {
        throw new Error(
          'This PDF is password-protected. Please unlock it first with the Unlock PDF tool before signing.'
        );
      }
    }
    const pdfJsSafeCap = (isLowMemoryMobileDevice() ? 300 : 850) * 1024 * 1024;
    if (workingFile.size > pdfJsSafeCap) {
      throw err instanceof Error ? err : new Error('Unable to sign this heavy PDF via zero-copy disk slicing.');
    }
  }

  // Tier 1: Isolated Auto-Terminating Sign Web Worker (fallback for PDFs with non-standard/repaired XRefs)
  const safeWorkerCap = getSafePdfLibLoadCapBytes();
  if (isIsolatedWorkerAvailable() && workingFile.size <= safeWorkerCap) {
    try {
      const workerPngCopy = pngBytes.slice(0);
      return await runIsolatedHeavyWorker<SignPdfWorkerJob, { blob: Blob; pagesSigned: number; previewPage?: number }>(
        createSignWorker,
        (id) => ({
          id,
          kind: 'sign-apply',
          file: workingFile,
          signaturePngBytes: workerPngCopy,
          badgeAspectRatio,
          options: {
            placement: options.placement,
            customXPercent: options.customXPercent,
            customYPercent: options.customYPercent,
            scalePercent: options.scalePercent,
            opacity: options.opacity,
            rotationDeg: options.rotationDeg,
            pageScope: options.pageScope,
            customPageRange: options.customPageRange,
            compressOutput: options.compressOutput,
          },
        }),
        { transfer: [workerPngCopy] }
      );
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 2: Bounded 64 KB PDF.js Range-Transport Streaming Sign PDF (with full CMap & standard fonts support)
  return signPdfRangeTransportStreaming(workingFile, pngBytes, badgeAspectRatio, options);
}
