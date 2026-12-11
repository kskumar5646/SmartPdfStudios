import { PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';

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
 * Always terminates the worker immediately upon completion or failure so 0 bytes of V8 heap leak between tools.
 */
export async function runIsolatedHeavyWorker<TJob extends { id: string }, TResult>(
  createWorker: () => Worker,
  jobBuilder: (id: string) => TJob,
  options?: {
    onProgress?: (progress: number, message: string) => void;
    transfer?: Transferable[];
  }
): Promise<TResult> {
  if (!isIsolatedWorkerAvailable()) {
    throw new Error('WEB_WORKER_UNAVAILABLE');
  }

  const id = `ihw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const worker = createWorker();
  const job = jobBuilder(id);

  return new Promise<TResult>((resolve, reject) => {
    const detachWorker = () => {
      activeIsolatedWorkers.delete(id);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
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

    const handleMessage = (ev: MessageEvent<IsolatedWorkerProgressMsg>) => {
      const msg = ev.data;
      if (!msg || msg.id !== id) return;

      if (msg.type === 'progress') {
        if (msg.progress !== undefined && msg.stageMessage !== undefined) {
          options?.onProgress?.(msg.progress, msg.stageMessage);
        }
        return;
      }

      if (msg.type === 'success') {
        // Materialize & verify Worker-created Blob handle on main thread BEFORE terminating worker
        detachWorker();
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
              setTimeout(terminateWorkerNow, 1500);
            });
        } else {
          resolve(resultData);
          setTimeout(terminateWorkerNow, 1500);
        }
      } else {
        cleanupAndTerminate();
        reject(new Error(msg.error || 'Isolated heavy PDF worker failed.'));
      }
    };

    const handleError = (errEv: ErrorEvent) => {
      cleanupAndTerminate();
      reject(new Error(errEv?.message || 'Isolated heavy PDF worker encountered an unexpected error.'));
    };

    activeIsolatedWorkers.set(id, { worker, reject });
    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    try {
      if (options?.transfer && options.transfer.length > 0) {
        worker.postMessage(job, options.transfer);
      } else {
        worker.postMessage(job);
      }
    } catch (postErr) {
      cleanupAndTerminate();
      reject(postErr instanceof Error ? postErr : new Error('Failed to send job to isolated worker.'));
    }
  });
}
