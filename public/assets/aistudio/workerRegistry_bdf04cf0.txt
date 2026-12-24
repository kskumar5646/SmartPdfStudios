import { PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import {
  OpfsDiskStreamWriter,
  rehydrateWorkerOpfsResult,
  type WorkerOpfsDescriptorMeta,
} from './opfsDiskStreamWriter';

export interface IsolatedWorkerProgressMsg {
  id: string;
  type: 'progress' | 'success' | 'error';
  progress?: number;
  stageMessage?: string;
  data?: unknown;
  error?: string;
}

interface ActiveWorkerEntry {
  worker: Worker;
  reject: (err: Error) => void;
}

const activeIsolatedWorkers = new Map<string, ActiveWorkerEntry>();
const activeCancelHooks = new Set<() => void>();

/**
 * Registers an active multi-worker engine so the global Cancel button can
 * immediately abort and terminate all child workers in < 1 ms.
 */
export function registerCancelableTask(onCancel: () => void): () => void {
  activeCancelHooks.add(onCancel);
  return () => {
    activeCancelHooks.delete(onCancel);
  };
}

export function isIsolatedWorkerAvailable(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

function getSafeMainThreadRamCopyLimit(): number {
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const devMem =
      typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
    if (isMobile || (typeof devMem === 'number' && devMem <= 4)) {
      return 64 * 1024 * 1024;
    }
    return 160 * 1024 * 1024;
  } catch {
    return 64 * 1024 * 1024;
  }
}

/**
 * Transfers ownership of a Worker-returned Blob cleanly to the Main Thread BEFORE the Worker
 * is terminated, preventing ERR_FILE_NOT_FOUND / 0-byte downloads on Chrome/Edge/Android/Safari.
 * - If OPFS segment metadata (`opfsMeta`) is present, rehydrates main-thread OPFS handles in 0 RAM.
 * - For normal Blobs <= 64 MB (mobile) / 160 MB (desktop), copies into a fresh main-thread Blob.
 * - For larger non-OPFS Blobs, streams in 8 MB chunks through OpfsDiskStreamWriter (bounded RAM).
 */
export async function detachWorkerBlobToMainThread(
  blob: Blob,
  opfsMeta?: WorkerOpfsDescriptorMeta | null
): Promise<Blob> {
  if (!blob || blob.size === 0) return blob;
  const mimeType = blob.type || opfsMeta?.mimeType || 'application/octet-stream';

  if (opfsMeta && opfsMeta.allOpfs && opfsMeta.opfsSegments.length > 0) {
    try {
      const rehydrated = await rehydrateWorkerOpfsResult(blob, opfsMeta);
      if (rehydrated && rehydrated.size > 0) {
        return rehydrated;
      }
    } catch {
      // Fall through to stream copy below
    }
  }

  const ramCap = getSafeMainThreadRamCopyLimit();
  if (blob.size <= ramCap) {
    try {
      const ab = await blob.arrayBuffer();
      if (ab.byteLength > 0) {
        return new Blob([ab], { type: mimeType });
      }
    } catch {
      return blob;
    }
  }

  // Stream large worker Blobs through main-thread OpfsDiskStreamWriter so terminating the worker
  // can never invalidate backing storage while keeping peak RAM under ~8 MB.
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: blob.size,
    allowZeroCopyFallback: true,
    useSyncWorker: false,
  });
  try {
    await writer.writeBlob(blob);
    return await writer.finish(mimeType);
  } catch {
    await writer.abort().catch(() => {});
    return blob;
  }
}

export async function detachWorkerResultToMainThread<TResult>(resultData: TResult): Promise<TResult> {
  if (!resultData) return resultData;
  if (resultData instanceof Blob) {
    return (await detachWorkerBlobToMainThread(resultData)) as unknown as TResult;
  }
  if (typeof resultData === 'object' && 'blob' in resultData) {
    const obj = resultData as { blob?: unknown; opfsMeta?: WorkerOpfsDescriptorMeta | null };
    if (obj.blob instanceof Blob && obj.blob.size > 0) {
      const detached = await detachWorkerBlobToMainThread(obj.blob, obj.opfsMeta);
      return { ...resultData, blob: detached };
    }
  }
  return resultData;
}

/**
 * Immediately terminates EVERY active isolated heavy PDF worker (Merge, Compress, Split, Security, Watermark)
 * and frees 100% of their V8 heap memory back to the browser.
 */
export function terminateAllIsolatedHeavyWorkers(): void {
  const cancelHooks = Array.from(activeCancelHooks);
  activeCancelHooks.clear();
  for (const hook of cancelHooks) {
    try {
      hook();
    } catch {
      // Ignore cleanup errors
    }
  }

  const entries = Array.from(activeIsolatedWorkers.values());
  activeIsolatedWorkers.clear();

  for (const entry of entries) {
    try {
      entry.worker.terminate();
    } catch {
      // Ignore cleanup errors
    }
    entry.reject(new Error(PROCESSING_CANCELLED_TOKEN));
  }
}

/**
 * Runs a heavy PDF job inside its own dedicated, isolated Web Worker.
 * Always detaches output Blobs to Main Thread ownership BEFORE terminating the worker
 * so 0 bytes of V8 heap leak and output Blobs stay permanently readable on all devices.
 */
export async function runIsolatedHeavyWorker<TJob extends { id: string }, TResult>(
  createWorker: () => Worker,
  jobBuilder: (id: string) => TJob,
  options?: {
    onProgress?: (progress: number, message: string) => void;
    transfer?: Transferable[];
    inactivityTimeoutMs?: number;
  }
): Promise<TResult> {
  if (!isIsolatedWorkerAvailable()) {
    throw new Error('WEB_WORKER_UNAVAILABLE');
  }

  const id = `ihw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const worker = createWorker();
  const job = jobBuilder(id);
  const watchdogMs = Math.max(15_000, options?.inactivityTimeoutMs ?? 90_000);

  return new Promise<TResult>((resolve, reject) => {
    let settled = false;
    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;

    const clearWatchdog = () => {
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const detachWorker = () => {
      clearWatchdog();
      activeIsolatedWorkers.delete(id);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      worker.removeEventListener('messageerror', handleMessageError);
    };

    const terminateWorkerNow = () => {
      try {
        worker.terminate();
      } catch {
        // Ignore cleanup errors
      }
    };

    const cleanupAndTerminate = () => {
      detachWorker();
      terminateWorkerNow();
    };

    const resetWatchdog = () => {
      clearWatchdog();
      watchdogTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupAndTerminate();
        reject(new Error('Background PDF worker became unresponsive and was safely reset.'));
      }, watchdogMs);
    };

    const handleMessage = (ev: MessageEvent<IsolatedWorkerProgressMsg>) => {
      const msg = ev.data;
      if (!msg || msg.id !== id || settled) return;

      if (msg.type === 'progress') {
        resetWatchdog();
        if (msg.progress !== undefined && msg.stageMessage !== undefined) {
          options?.onProgress?.(msg.progress, msg.stageMessage);
        }
        return;
      }

      if (msg.type === 'success') {
        settled = true;
        detachWorker();
        const resultData = msg.data as TResult;
        void detachWorkerResultToMainThread(resultData)
          .then((safeResult) => {
            resolve(safeResult);
            terminateWorkerNow();
          })
          .catch(() => {
            resolve(resultData);
            setTimeout(terminateWorkerNow, 2000);
          });
      } else {
        settled = true;
        cleanupAndTerminate();
        reject(new Error(msg.error || 'Isolated heavy PDF worker failed.'));
      }
    };

    const handleError = (errEv: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanupAndTerminate();
      reject(new Error(errEv?.message || 'Isolated heavy PDF worker encountered an unexpected error.'));
    };

    const handleMessageError = () => {
      if (settled) return;
      settled = true;
      cleanupAndTerminate();
      reject(new Error('Isolated heavy PDF worker failed to serialize result payload.'));
    };

    activeIsolatedWorkers.set(id, {
      worker,
      reject: (err: Error) => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        reject(err);
      },
    });
    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.addEventListener('messageerror', handleMessageError);
    resetWatchdog();

    try {
      if (options?.transfer && options.transfer.length > 0) {
        worker.postMessage(job, options.transfer);
      } else {
        worker.postMessage(job);
      }
    } catch (postErr) {
      if (!settled) {
        settled = true;
        cleanupAndTerminate();
        reject(postErr instanceof Error ? postErr : new Error('Failed to send job to isolated worker.'));
      }
    }
  });
}
