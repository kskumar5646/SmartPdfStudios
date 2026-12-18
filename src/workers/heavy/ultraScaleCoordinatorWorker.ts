/// <reference lib="webworker" />
/**
 * Ultra-Scale Direct v3 — Off-Main-Thread Coordinator Worker
 *
 * Moves Stage 1–6 (byte scanning, disk reads, stream orchestration, XRef assembly,
 * and direct native OPFS `FileSystemSyncAccessHandle` writes) off the Main UI thread:
 *   - 0 worker-to-worker IPC serialization on OPFS writes (`typeof window === 'undefined'`).
 *   - 100% responsive UI across Mobile, Tablet, Laptop, and Desktop up to 10 GB / 1M pages.
 *   - Cleanly returns OPFS segment metadata for zero-RAM rehydration via `workerRegistry.ts`.
 */

import type { CompressPdfOptions } from '../../utilities/processors/heavyEngines/compressEngine';
import { runUltraScaleDirectInThread } from '../../utilities/processors/heavyEngines/ultraScaleCompressEngine';
import { extractWorkerOpfsDescriptorMeta } from '../../utilities/processors/heavyEngines/opfsDiskStreamWriter';
import {
  PROCESSING_CANCELLED_TOKEN,
  isProcessingCancelledError,
} from '../../utilities/qpdfWasmEngine';

interface UltraCoordinatorRequest {
  id: string;
  file: File;
  options?: CompressPdfOptions;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (ev: MessageEvent<UltraCoordinatorRequest>) => {
  const job = ev.data;
  if (!job || !job.id || !job.file) return;
  const { id, file, options = {} } = job;

  if (typeof Worker === 'undefined') {
    ctx.postMessage({
      id,
      type: 'error',
      error: 'NESTED_WORKER_UNSUPPORTED',
    });
    return;
  }

  try {
    const res = await runUltraScaleDirectInThread(file, {
      ...options,
      onProgress: (progress, stageMessage) => {
        ctx.postMessage({
          id,
          type: 'progress',
          progress,
          stageMessage,
        });
      },
    });
    const opfsMeta = extractWorkerOpfsDescriptorMeta(res.blob);
    ctx.postMessage({
      id,
      type: 'success',
      data: {
        ...res,
        bytes: new Uint8Array(0),
        opfsMeta,
      },
    });
  } catch (err) {
    ctx.postMessage({
      id,
      type: 'error',
      error: isProcessingCancelledError(err)
        ? PROCESSING_CANCELLED_TOKEN
        : err instanceof Error
          ? err.message
          : 'Ultra-Scale coordinator worker failed.',
    });
  }
};
