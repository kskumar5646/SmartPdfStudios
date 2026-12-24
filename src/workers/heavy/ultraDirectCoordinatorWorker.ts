/// <reference lib="webworker" />
/**
 * Ultra-Scale Direct v4 — Off-Main-Thread Coordinator Worker
 * Runs PDF scanning, uniform multi-point calibration, worker-pool orchestration,
 * and OPFS / Direct-to-Disk streaming completely off the UI thread so scrolling
 * and interactions stay silky smooth even on 10 GB+ / 1,000,000+ page PDFs.
 */

import {
  extractWorkerOpfsDescriptorMeta,
  runUltraDirectCompressInThread,
  type UltraCoordinatorSuccessPayload,
} from '../../utilities/processors/heavyEngines/ultraDirectCompressEngine';
import type { CompressPdfOptions } from '../../utilities/processors/heavyEngines/compressEngine';

interface CoordinatorRunMessage {
  type: 'run';
  file: File;
  options: Omit<CompressPdfOptions, 'onProgress'>;
}

interface CoordinatorCancelMessage {
  type: 'cancel';
}

let isCancelled = false;

self.onmessage = async (event: MessageEvent<CoordinatorRunMessage | CoordinatorCancelMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    isCancelled = true;
    return;
  }

  if (msg.type !== 'run') return;
  isCancelled = false;

  try {
    const result = await runUltraDirectCompressInThread(
      msg.file,
      {
        ...msg.options,
        onProgress: (progress, message) => {
          self.postMessage({ type: 'progress', progress, message });
        },
      },
      () => isCancelled
    );

    const opfsMeta = extractWorkerOpfsDescriptorMeta(result.blob);
    const payload: UltraCoordinatorSuccessPayload = {
      blob: result.blob ?? null,
      opfsMeta,
      originalSize: result.originalSize,
      compressedSize: result.compressedSize,
      savedBytes: result.savedBytes,
      savedPercent: result.savedPercent,
      pageCount: result.pageCount,
      processedPages: result.processedPages,
      methodUsed: result.methodUsed,
      appliedDpi: result.appliedDpi,
      appliedQuality: result.appliedQuality,
      optimizedImagesCount: result.optimizedImagesCount ?? 0,
      withinTarget: Boolean(result.withinTarget),
      savedDirectlyToDisk: Boolean(result.savedDirectlyToDisk),
      textImagesCount: result.textImagesCount ?? 0,
      photoImagesCount: result.photoImagesCount ?? 0,
      hitQualityFloor: Boolean(result.hitQualityFloor),
      presetBand: result.presetBand ?? 'balanced',
    };

    self.postMessage({ type: 'done', payload });
  } catch (err) {
    self.postMessage({
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
