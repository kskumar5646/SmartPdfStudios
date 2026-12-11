/**
 * Dedicated Isolated Sign PDF Web Worker (Disk-Backed Streaming Blob Output)
 * Embeds the pre-rendered signature/stamp PNG once, stamps target pages off the main thread,
 * and streams heavy PDFs directly into 4 MB disk-backed Blob chunks without pdf-lib's save() RAM spike.
 */

import { PDFContentStream, PDFDocument, degrees, popGraphicsState, pushGraphicsState } from 'pdf-lib';
import { streamPdfDocumentToBlob } from '../../utilities/processors/heavyEngines/heavyStreamUtils';

export interface SignPdfWorkerJob {
  id: string;
  kind: 'sign-apply';
  file: File;
  signaturePngBytes: ArrayBuffer;
  badgeAspectRatio: number;
  options: {
    placement: 'bottom-right' | 'bottom-left' | 'bottom-center' | 'top-right' | 'top-left' | 'center' | 'custom';
    customXPercent?: number;
    customYPercent?: number;
    scalePercent: number;
    opacity: number;
    rotationDeg?: number;
    pageScope: 'last-page' | 'first-page' | 'all-pages' | 'custom';
    customPageRange?: string;
    compressOutput?: boolean;
    isStampMode?: boolean;
  };
}

interface SignPdfWorkerResponse {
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
  } satisfies SignPdfWorkerResponse);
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

self.onmessage = async (event: MessageEvent<SignPdfWorkerJob>) => {
  const job = event.data;
  const { id } = job;

  try {
    postProgress(id, 15, 'Loading PDF inside dedicated Sign worker...');
    let rawBytes: ArrayBuffer | null = await job.file.arrayBuffer();
    const pdfDoc = await PDFDocument.load(rawBytes, {
      ignoreEncryption: true,
      throwOnInvalidObject: false,
    });
    rawBytes = null;

    if (pdfDoc.isEncrypted || pdfDoc.context.trailerInfo.Encrypt) {
      throw new Error('Encrypted PDF must be decrypted before signing.');
    }

    const pages = pdfDoc.getPages();
    const totalPages = pages.length;
    const opts = job.options;

    let targetIndices: number[];
    if (opts.pageScope === 'all-pages') {
      targetIndices = pages.map((_, i) => i);
    } else if (opts.pageScope === 'first-page') {
      targetIndices = [0];
    } else if (opts.pageScope === 'custom' && opts.customPageRange?.trim()) {
      targetIndices = parseOrderedPagesInput(opts.customPageRange, totalPages).map((p) => p - 1);
    } else {
      targetIndices = [totalPages - 1];
    }
    if (targetIndices.length === 0) targetIndices = [totalPages - 1];

    const embeddedSig = await pdfDoc.embedPng(new Uint8Array(job.signaturePngBytes));
    const scaleFrac = Math.max(0.14, Math.min(0.6, (opts.scalePercent || 28) / 100));
    const opacity = Math.max(0.25, Math.min(1, opts.opacity ?? 0.96));
    const rotDeg = Math.max(-25, Math.min(25, opts.rotationDeg || 0));

    for (let i = 0; i < targetIndices.length; i++) {
      const pageIdx = targetIndices[i];
      const page = pages[pageIdx];
      const box = page.getCropBox() || page.getMediaBox();
      const rawSz = page.getSize();
      const bx = box.x || 0;
      const by = box.y || 0;
      const bw = box.width || rawSz.width;
      const bh = box.height || rawSz.height;
      const pageRot = ((((Math.round((page.getRotation().angle || 0) / 90) * 90) % 360) + 360) % 360);
      const pW = pageRot === 90 || pageRot === 270 ? bh : bw;
      const pH = pageRot === 90 || pageRot === 270 ? bw : bh;

      const safeAspect = Number.isFinite(job.badgeAspectRatio) && job.badgeAspectRatio > 0.04 ? job.badgeAspectRatio : 0.35;
      const maxHeightFrac = opts.isStampMode
        ? Math.min(0.42, Math.max(0.18, scaleFrac * 1.05))
        : Math.min(0.3, Math.max(0.12, scaleFrac * 0.72));
      const maxSigH = pH * maxHeightFrac;
      let sigW = pW * scaleFrac;
      let sigH = safeAspect * sigW;
      if (sigH > maxSigH) {
        sigH = maxSigH;
        sigW = sigH / safeAspect;
      }
      const margin = Math.max(20, pW * 0.045);

      let sigX = pW - sigW - margin;
      let sigY = margin;

      if (opts.placement === 'bottom-left') {
        sigX = margin;
        sigY = margin;
      } else if (opts.placement === 'bottom-center') {
        sigX = (pW - sigW) / 2;
        sigY = margin;
      } else if (opts.placement === 'top-right') {
        sigX = pW - sigW - margin;
        sigY = Math.max(margin, pH - sigH - margin);
      } else if (opts.placement === 'top-left') {
        sigX = margin;
        sigY = Math.max(margin, pH - sigH - margin);
      } else if (opts.placement === 'center') {
        sigX = (pW - sigW) / 2;
        sigY = (pH - sigH) / 2;
      } else if (opts.placement === 'custom') {
        const cx = Math.max(5, Math.min(95, opts.customXPercent ?? 75)) / 100;
        const cyTop = Math.max(5, Math.min(95, opts.customYPercent ?? 82)) / 100;
        sigX = Math.max(6, Math.min(pW - sigW - 6, cx * pW - sigW / 2));
        sigY = Math.max(6, Math.min(pH - sigH - 6, pH * (1 - cyTop) - sigH / 2));
      }

      // Map visual center (vcx, vcy) to user-space and rotate around center by (pageRot + rotDeg)
      const vcx = sigX + sigW / 2;
      const vcy = sigY + sigH / 2;
      let ucx = bx + vcx;
      let ucy = by + vcy;
      if (pageRot === 90) {
        ucx = bx + bw - vcy;
        ucy = by + vcx;
      } else if (pageRot === 180) {
        ucx = bx + bw - vcx;
        ucy = by + bh - vcy;
      } else if (pageRot === 270) {
        ucx = bx + vcy;
        ucy = by + bh - vcx;
      }
      const totalRot = pageRot + rotDeg;
      const rad = (totalRot * Math.PI) / 180;
      const dx = sigW / 2;
      const dy = sigH / 2;

      // Isolate existing page graphics state (CTM / clipping / alpha) before stamping signature
      try {
        const startRef = pdfDoc.context.register(
          PDFContentStream.of(pdfDoc.context.obj({}), [pushGraphicsState()])
        );
        const endRef = pdfDoc.context.register(
          PDFContentStream.of(pdfDoc.context.obj({}), [popGraphicsState()])
        );
        page.node.wrapContentStreams(startRef, endRef);
      } catch {
        // Proceed even if page had no existing content stream
      }

      page.drawImage(embeddedSig, {
        x: ucx - (dx * Math.cos(rad) - dy * Math.sin(rad)),
        y: ucy - (dx * Math.sin(rad) + dy * Math.cos(rad)),
        width: sigW,
        height: sigH,
        opacity,
        ...(totalRot !== 0 ? { rotate: degrees(totalRot) } : {}),
      });

      if ((i + 1) % 25 === 0) {
        postProgress(id, 25 + Math.round(((i + 1) / targetIndices.length) * 35), `Signing page ${i + 1} of ${targetIndices.length}...`);
        await yieldWorker();
      }
    }

    let outBlob: Blob;
    if (job.file.size > 18 * 1024 * 1024) {
      postProgress(id, 62, 'Streaming signed PDF directly to disk-backed Blob...');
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
      data: {
        blob: outBlob,
        pagesSigned: targetIndices.length,
        previewPage: (targetIndices[0] ?? 0) + 1,
      },
    } satisfies SignPdfWorkerResponse);
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Dedicated Sign PDF worker failed.',
    } satisfies SignPdfWorkerResponse);
  }
};
