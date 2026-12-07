import {
  cancelActiveQpdfTasks,
  PROCESSING_CANCELLED_TOKEN,
} from './qpdfWasmEngine';
import { terminateAllIsolatedHeavyWorkers } from './processors/heavyEngines/workerRegistry';
import type {
  HeavyPdfWorkerJob,
  HeavyPdfWorkerResponse,
} from '../workers/pdfHeavyWorker';

export type { HeavyPdfWorkerJob };

let activeHeavyWorker: Worker | null = null;
let activeRejectFns = new Map<string, (err: Error) => void>();

export function isHeavyPdfWorkerAvailable(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

function getOrCreateHeavyWorker(): Worker {
  if (activeHeavyWorker) return activeHeavyWorker;
  activeHeavyWorker = new Worker(
    new URL('../workers/pdfHeavyWorker.ts', import.meta.url),
    { type: 'module' }
  );
  return activeHeavyWorker;
}

/**
 * Cancels and terminates ALL PDF background workers (QPDF WASM, shared heavy worker,
 * and every dedicated isolated heavy tool worker: Merge, Compress, Split, Security, Watermark),
 * immediately freeing 100% of worker-side memory back to the browser.
 */
export async function cancelAllPdfProcessingWorkers(): Promise<void> {
  // 1. Terminate QPDF WASM worker
  await cancelActiveQpdfTasks();

  // 2. Terminate all isolated dedicated heavy tool workers (Merge, Compress, Split, Security, Watermark)
  terminateAllIsolatedHeavyWorkers();

  // 3. Reject any in-flight shared heavy PDF worker promises & terminate thread
  const rejects = Array.from(activeRejectFns.values());
  activeRejectFns.clear();

  if (activeHeavyWorker) {
    try {
      activeHeavyWorker.terminate();
    } catch {
      // Ignore cleanup errors
    }
    activeHeavyWorker = null;
  }

  for (const reject of rejects) {
    reject(new Error(PROCESSING_CANCELLED_TOKEN));
  }
}

export async function runInHeavyPdfWorker<TResult>(
  jobBuilder: (id: string) => HeavyPdfWorkerJob,
  onProgress?: (progress: number, message: string) => void,
  options?: { releaseAfterJob?: boolean }
): Promise<TResult> {
  if (!isHeavyPdfWorkerAvailable()) {
    throw new Error('WEB_WORKER_UNAVAILABLE');
  }

  const id = `hw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const worker = getOrCreateHeavyWorker();

  const job = jobBuilder(id);
  const estimatedBytes =
    job.kind === 'merge-advanced' || job.kind === 'streaming-merge'
      ? job.entries.reduce((s, e) => s + e.file.size, 0)
      : job.file.size;
  const shouldRelease = options?.releaseAfterJob || estimatedBytes >= 25 * 1024 * 1024;

  return new Promise<TResult>((resolve, reject) => {
    activeRejectFns.set(id, reject);

    const cleanupListeners = () => {
      activeRejectFns.delete(id);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    const maybeReleaseWorker = () => {
      if (shouldRelease && activeRejectFns.size === 0 && activeHeavyWorker === worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        activeHeavyWorker = null;
      }
    };

    const handleMessage = (ev: MessageEvent<HeavyPdfWorkerResponse>) => {
      const msg = ev.data;
      if (!msg || msg.id !== id) return;

      if (msg.type === 'progress') {
        if (msg.progress !== undefined && msg.stageMessage !== undefined) {
          onProgress?.(msg.progress, msg.stageMessage);
        }
        return;
      }

      cleanupListeners();
      if (msg.type === 'success') {
        // Materialize & verify Worker-created Blob handle on main thread BEFORE terminating worker
        const resultData = msg.data as TResult;
        const returnedBlob =
          resultData instanceof Blob
            ? resultData
            : resultData && typeof resultData === 'object' && 'blob' in resultData && (resultData as { blob?: unknown }).blob instanceof Blob
              ? ((resultData as { blob: Blob }).blob)
              : null;
        if (returnedBlob && returnedBlob.size > 0) {
          void returnedBlob
            .slice(0, Math.min(16, returnedBlob.size))
            .arrayBuffer()
            .catch(() => {})
            .finally(() => {
              resolve(resultData);
              setTimeout(maybeReleaseWorker, 1500);
            });
        } else {
          resolve(resultData);
          setTimeout(maybeReleaseWorker, 1500);
        }
      } else {
        maybeReleaseWorker();
        reject(new Error(msg.error || 'Background worker failed.'));
      }
    };

    const handleError = (errEv: ErrorEvent) => {
      cleanupListeners();
      if (activeHeavyWorker === worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        activeHeavyWorker = null;
      }
      reject(new Error(errEv?.message || 'Heavy PDF Web Worker encountered an error.'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    try {
      worker.postMessage(job);
    } catch (postErr) {
      cleanupListeners();
      maybeReleaseWorker();
      reject(postErr instanceof Error ? postErr : new Error('Failed to post job to Web Worker.'));
    }
  });
}
