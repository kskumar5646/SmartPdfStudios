export interface LiveProgressPayload {
  progress: number;
  stageMessage: string;
}

type LiveProgressListener = (payload: LiveProgressPayload) => void;

const COALESCE_MS = 100;

let latest: LiveProgressPayload = { progress: 0, stageMessage: '' };
let lastEmittedAt = 0;
let trailingTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<LiveProgressListener>();

function notifyAll(): void {
  const snapshot = latest;
  listeners.forEach((listener) => {
    listener(snapshot);
  });
}

function clearTrailing(): void {
  if (trailingTimer !== null) {
    clearTimeout(trailingTimer);
    trailingTimer = null;
  }
}

export function getLiveProgressSnapshot(): LiveProgressPayload {
  return latest;
}

export function resetLiveProgress(progress = 0, stageMessage = ''): void {
  clearTrailing();
  latest = {
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0,
    stageMessage,
  };
  lastEmittedAt = performance.now();
  notifyAll();
}

export function emitLiveProgress(progress: number, stageMessage: string): void {
  const clamped = Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : latest.progress;
  const nextMessage = stageMessage || latest.stageMessage;
  if (clamped === latest.progress && nextMessage === latest.stageMessage) {
    return;
  }

  latest = { progress: clamped, stageMessage: nextMessage };

  // Flush completion immediately so UI never stalls at 99%
  if (clamped >= 100) {
    clearTrailing();
    lastEmittedAt = performance.now();
    notifyAll();
    return;
  }

  const now = performance.now();
  const elapsed = now - lastEmittedAt;
  if (elapsed >= COALESCE_MS) {
    clearTrailing();
    lastEmittedAt = now;
    notifyAll();
    return;
  }

  if (trailingTimer === null) {
    trailingTimer = setTimeout(() => {
      trailingTimer = null;
      lastEmittedAt = performance.now();
      notifyAll();
    }, COALESCE_MS - elapsed);
  }
}

export function subscribeLiveProgress(listener: LiveProgressListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTrailing();
    }
  };
}
