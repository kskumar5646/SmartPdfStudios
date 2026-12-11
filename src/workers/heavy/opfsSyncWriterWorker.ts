/**
 * Dedicated OPFS SyncAccessHandle Background Disk-Writer Worker
 *
 * Uses `FileSystemFileHandle.createSyncAccessHandle()` inside a Worker for
 * direct native OS file-descriptor writes (800–2,000 MB/s, ZERO `.crswap` shadow
 * copies, ZERO 256 MB segment close/rename stalls, ZERO main-thread I/O blocking!).
 *
 * If the browser does not support `createSyncAccessHandle()`, `open` replies with
 * `{ ok: false, unsupported: true }` so `OpfsDiskStreamWriter` falls back cleanly
 * to standard `createWritable()`.
 */

interface SyncWriterReq {
  id: number;
  cmd: 'open' | 'write' | 'close' | 'abort';
  dirName?: string;
  fileName?: string;
  buffer?: ArrayBuffer;
}

interface SyncWriterRes {
  id: number;
  ok: boolean;
  unsupported?: boolean;
  writtenBytes?: number;
  error?: string;
}

interface SyncAccessHandleLike {
  write: (buf: ArrayBufferView | ArrayBuffer, options?: { at?: number }) => number;
  flush: () => void;
  close: () => void;
  truncate?: (newSize: number) => void;
}

let activeHandle: SyncAccessHandleLike | null = null;
let writeCursor = 0;

function closeActiveHandleQuietly(): void {
  if (!activeHandle) return;
  const h = activeHandle;
  activeHandle = null;
  writeCursor = 0;
  try {
    h.flush();
  } catch {
    // ignore
  }
  try {
    h.close();
  } catch {
    // ignore
  }
}

let opQueue: Promise<void> = Promise.resolve();

async function handleSyncWriterRequest(req: SyncWriterReq): Promise<void> {
  const { id, cmd } = req;

  try {
    if (cmd === 'open') {
      closeActiveHandleQuietly();
      if (
        typeof navigator === 'undefined' ||
        !navigator.storage ||
        typeof navigator.storage.getDirectory !== 'function'
      ) {
        self.postMessage({ id, ok: false, unsupported: true } satisfies SyncWriterRes);
        return;
      }
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(req.dirName || 'sps_stream_cache', { create: true });
      const fileHandle = (await dir.getFileHandle(req.fileName!, { create: true })) as unknown as {
        createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
      };
      if (typeof fileHandle.createSyncAccessHandle !== 'function') {
        self.postMessage({ id, ok: false, unsupported: true } satisfies SyncWriterRes);
        return;
      }
      const syncHandle = await fileHandle.createSyncAccessHandle();
      if (typeof syncHandle.truncate === 'function') {
        syncHandle.truncate(0);
      }
      activeHandle = syncHandle;
      writeCursor = 0;
      self.postMessage({ id, ok: true } satisfies SyncWriterRes);
      return;
    }

    if (cmd === 'write') {
      if (!activeHandle || !req.buffer) {
        self.postMessage({ id, ok: false, error: 'No active sync handle' } satisfies SyncWriterRes);
        return;
      }
      const view = new Uint8Array(req.buffer);
      let written = 0;
      while (written < view.byteLength) {
        const chunk = written === 0 ? view : view.subarray(written);
        const n = activeHandle.write(chunk, { at: writeCursor });
        if (n <= 0) {
          throw new Error('OPFS SyncAccessHandle wrote 0 bytes (disk quota full)');
        }
        written += n;
        writeCursor += n;
      }
      self.postMessage({ id, ok: true, writtenBytes: written } satisfies SyncWriterRes);
      return;
    }

    if (cmd === 'close') {
      const total = writeCursor;
      closeActiveHandleQuietly();
      self.postMessage({ id, ok: true, writtenBytes: total } satisfies SyncWriterRes);
      return;
    }

    if (cmd === 'abort') {
      closeActiveHandleQuietly();
      self.postMessage({ id, ok: true } satisfies SyncWriterRes);
      return;
    }

    self.postMessage({ id, ok: false, error: 'Unknown command' } satisfies SyncWriterRes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const unsupported =
      /createSyncAccessHandle|not a function|NotAllowedError|SecurityError|NoModificationAllowedError|InvalidStateError/i.test(
        msg
      );
    if (cmd === 'open') {
      closeActiveHandleQuietly();
    }
    self.postMessage({ id, ok: false, unsupported, error: msg } satisfies SyncWriterRes);
  }
}

self.onmessage = (ev: MessageEvent<SyncWriterReq>) => {
  const req = ev.data;
  if (!req || typeof req.id !== 'number') return;
  opQueue = opQueue.then(() => handleSyncWriterRequest(req)).catch(() => {});
};
