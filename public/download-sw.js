/**
 * Smart PDF Studio — Zero-Cache Native Browser HTTP Streaming Download Service Worker
 *
 * Delivers native Browser Download Manager downloads across
 * Laptop, Desktop, Tablet, and Mobile (Chrome, Edge, Firefox, Safari) for 10 KB to 8 GB+ files:
 *  - Mode A (Direct OPFS Streaming): pre-verifies OPFS readability on registration, then streams
 *    segmented 256 MB Browser OPFS files directly in 2–4 MB chunks (~2–4 MB peak RAM).
 *  - Mode B (Pull-Driven MessageChannel Streaming): zero-copy transferable ArrayBuffer streaming
 *    for hybrid/non-OPFS Blobs across all 80 tools.
 *  - Dedicated `statusPort` guarantees instant (~2 ms) download-start/progress/done signaling even
 *    in Safari, Android WebViews, or iframes where `event.source` / `clients.get()` can be null.
 *  - Handles `HEAD` requests cleanly without consuming the download token, sets `Accept-Ranges: none`,
 *    and strictly ignores all normal site assets/HTML/JS/CSS/API requests (ZERO caching).
 */

const DOWNLOAD_PREFIX = '/__sps_download__/';
const PING_PATH = '/__sps_sw_ping__';
const SHARE_PATH = '/__sps_share__';
const SHARE_DB_NAME = 'sps_share_inbox';
const SHARE_STORE_NAME = 'inbox';
const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB desktop / 2 MB mobile (configurable per download)
const STALE_ENTRY_TTL_MS = 30 * 60 * 1000; // 30 minutes max idle token lifetime

/** @type {Map<string, any>} */
const activeDownloads = new Map();

function closePortQuietly(port) {
  if (!port) return;
  try {
    port.close();
  } catch {
    // ignore
  }
}

function pruneStaleDownloads() {
  const cutoff = Date.now() - STALE_ENTRY_TTL_MS;
  for (const [key, entry] of activeDownloads.entries()) {
    if (!entry || (entry.createdAt || 0) < cutoff) {
      closePortQuietly(entry?.port);
      closePortQuietly(entry?.statusPort);
      activeDownloads.delete(key);
    }
  }
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function buildContentDisposition(rawFilename) {
  const safeName =
    String(rawFilename || 'document.pdf')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim() || 'document.pdf';
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'") || 'document.pdf';
  const encodedUtf8 = encodeURIComponent(safeName).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

function sendStatus(entry, payload, closeAfter = false) {
  let sentViaPort = false;
  if (entry && entry.statusPort) {
    try {
      entry.statusPort.postMessage(payload);
      sentViaPort = true;
    } catch {
      // Port already closed
    }
    if (closeAfter) {
      closePortQuietly(entry.statusPort);
      entry.statusPort = null;
    }
  }
  if (!sentViaPort && entry && entry.clientId) {
    self.clients
      .get(entry.clientId)
      .then((client) => {
        if (client) client.postMessage(payload);
      })
      .catch(() => {});
  }
}

async function verifyOpfsReadable(dirName, segments) {
  if (!Array.isArray(segments) || segments.length === 0) return false;
  if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') return false;
  try {
    const root = await navigator.storage.getDirectory();
    const cacheDir = await root.getDirectoryHandle(dirName, { create: false });
    const first = segments[0];
    if (!first || !first.fileName) return false;
    const fh = await cacheDir.getFileHandle(first.fileName, { create: false });
    const f = await fh.getFile();
    return f && f.size > 0 && (first.size <= 0 || f.size === first.size);
  } catch {
    return false;
  }
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  pruneStaleDownloads();
  const clientId = event.source && 'id' in event.source ? event.source.id : null;
  const ports = event.ports || [];

  if (data.type === 'SPS_REGISTER_OPFS_DOWNLOAD' && data.token) {
    // Expected ports: [statusPort, ackPort] (or fallback [ackPort] for legacy callers)
    const statusPort = ports.length >= 2 ? ports[0] : null;
    const ackPort = ports.length >= 2 ? ports[1] : ports[0] || null;
    const dirName = data.dirName || 'sps_stream_cache';
    const segments = Array.isArray(data.segments) ? data.segments : [];

    event.waitUntil(
      (async () => {
        const readable = await verifyOpfsReadable(dirName, segments);
        if (!readable) {
          closePortQuietly(statusPort);
          if (ackPort) {
            try {
              ackPort.postMessage({ ok: false, reason: 'opfs-unavailable' });
            } catch {
              // ignore
            }
            closePortQuietly(ackPort);
          }
          return;
        }

        const chunkBytes = Math.max(
          512 * 1024,
          Math.min(8 * 1024 * 1024, Number(data.chunkBytes) || DEFAULT_CHUNK_BYTES)
        );
        activeDownloads.set(data.token, {
          mode: 'opfs',
          clientId,
          statusPort,
          filename: data.filename || 'document.pdf',
          mimeType: data.mimeType || 'application/octet-stream',
          totalSize: Number(data.totalSize) || 0,
          chunkBytes,
          dirName,
          segments,
          createdAt: Date.now(),
        });

        if (ackPort) {
          try {
            ackPort.postMessage({ ok: true });
          } catch {
            // ignore
          }
          closePortQuietly(ackPort);
        }
      })()
    );
    return;
  }

  if (data.type === 'SPS_REGISTER_PORT_DOWNLOAD' && data.token && ports[0]) {
    // Expected ports: [dataPort, statusPort, ackPort] (or legacy [dataPort, ackPort])
    const dataPort = ports[0];
    const statusPort = ports.length >= 3 ? ports[1] : null;
    const ackPort = ports.length >= 3 ? ports[2] : ports[1] || null;

    activeDownloads.set(data.token, {
      mode: 'port',
      clientId,
      statusPort,
      filename: data.filename || 'document.pdf',
      mimeType: data.mimeType || 'application/octet-stream',
      totalSize: Number(data.totalSize) || 0,
      port: dataPort,
      createdAt: Date.now(),
    });
    if (ackPort) {
      try {
        ackPort.postMessage({ ok: true });
      } catch {
        // ignore
      }
      closePortQuietly(ackPort);
    }
    return;
  }

  if (data.type === 'SPS_CANCEL_DOWNLOAD' && data.token) {
    const entry = activeDownloads.get(data.token);
    if (entry) {
      closePortQuietly(entry.port);
      closePortQuietly(entry.statusPort);
      activeDownloads.delete(data.token);
    }
  }
});

function createOpfsReadableStream(token, entry) {
  let segIndex = 0;
  let segOffset = 0;
  /** @type {FileSystemDirectoryHandle | null} */
  let cacheDir = null;
  /** @type {File | null} */
  let currentFile = null;
  let writtenBytes = 0;
  let lastProgressAt = 0;
  const chunkBytes = entry.chunkBytes || DEFAULT_CHUNK_BYTES;

  let resolveDone = () => {};
  const done = new Promise((res) => {
    resolveDone = res;
  });
  let settledDone = false;
  const finishDone = () => {
    if (settledDone) return;
    settledDone = true;
    resolveDone();
  };

  const stream = new ReadableStream({
    async start() {
      try {
        const root = await navigator.storage.getDirectory();
        cacheDir = await root.getDirectoryHandle(entry.dirName, { create: false });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not open browser storage for download.';
        sendStatus(entry, { type: 'SPS_DOWNLOAD_ERROR', token, error: message }, true);
        finishDone();
        throw err;
      }
    },

    async pull(controller) {
      try {
        while (segIndex < entry.segments.length) {
          const segMeta = entry.segments[segIndex];
          if (!currentFile) {
            const fh = await cacheDir.getFileHandle(segMeta.fileName, { create: false });
            currentFile = await fh.getFile();
            if (segMeta.size > 0 && currentFile.size !== segMeta.size) {
              throw new Error('Browser storage segment was cleared or modified. Please click Process again.');
            }
            segOffset = 0;
          }

          if (segOffset >= currentFile.size) {
            currentFile = null;
            segIndex++;
            continue;
          }

          const startOffset = segOffset;
          const end = Math.min(currentFile.size, startOffset + chunkBytes);
          const ab = await currentFile.slice(startOffset, end).arrayBuffer();
          segOffset = end;

          if (ab.byteLength === 0 && end > startOffset) {
            throw new Error('Failed reading chunk from browser storage.');
          }

          if (ab.byteLength > 0) {
            writtenBytes += ab.byteLength;
            controller.enqueue(new Uint8Array(ab));

            const now = Date.now();
            if (now - lastProgressAt >= 200 || writtenBytes >= entry.totalSize) {
              lastProgressAt = now;
              sendStatus(entry, {
                type: 'SPS_DOWNLOAD_PROGRESS',
                token,
                writtenBytes,
                totalSize: entry.totalSize,
              });
            }
            return;
          }
        }

        if (entry.totalSize > 0 && writtenBytes !== entry.totalSize) {
          throw new Error(
            `Incomplete browser storage stream (${writtenBytes} of ${entry.totalSize} bytes). Please click Process again.`
          );
        }

        controller.close();
        sendStatus(entry, { type: 'SPS_DOWNLOAD_DONE', token, writtenBytes }, true);
        finishDone();
      } catch (err) {
        currentFile = null;
        const message = err instanceof Error ? err.message : 'Failed reading browser storage stream.';
        sendStatus(entry, { type: 'SPS_DOWNLOAD_ERROR', token, error: message }, true);
        finishDone();
        controller.error(err);
      }
    },

    cancel() {
      currentFile = null;
      sendStatus(entry, { type: 'SPS_DOWNLOAD_CANCELLED', token }, true);
      finishDone();
    },
  });

  return { stream, done };
}

function createPortReadableStream(token, entry) {
  const port = entry.port;
  let writtenBytes = 0;
  let lastProgressAt = 0;
  let closed = false;

  let resolveDone = () => {};
  const done = new Promise((res) => {
    resolveDone = res;
  });
  let settledDone = false;
  const finishDone = () => {
    if (settledDone) return;
    settledDone = true;
    resolveDone();
  };

  /** @type {((msg: any) => void) | null} */
  let pendingResolve = null;
  /** @type {((err: any) => void) | null} */
  let pendingReject = null;
  /** @type {any} */
  let pendingTimer = null;

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  port.onmessage = (ev) => {
    const msg = ev.data;
    if (pendingResolve) {
      clearPendingTimer();
      const r = pendingResolve;
      pendingResolve = null;
      pendingReject = null;
      r(msg);
    }
  };

  port.onmessageerror = () => {
    if (pendingReject) {
      clearPendingTimer();
      const rej = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      rej(new Error('Stream channel message error.'));
    }
  };

  if (typeof port.start === 'function') {
    port.start();
  }

  function pullNextChunk() {
    return new Promise((resolve, reject) => {
      pendingResolve = resolve;
      pendingReject = reject;
      pendingTimer = setTimeout(() => {
        if (pendingReject) {
          const rej = pendingReject;
          pendingResolve = null;
          pendingReject = null;
          pendingTimer = null;
          rej(new Error('Download stream channel stalled. Falling back to direct download.'));
        }
      }, 45_000);
      try {
        port.postMessage({ type: 'PULL' });
      } catch (err) {
        clearPendingTimer();
        pendingResolve = null;
        pendingReject = null;
        reject(err);
      }
    });
  }

  const stream = new ReadableStream({
    async pull(controller) {
      try {
        while (true) {
          const msg = await pullNextChunk();
          if (!msg || msg.type === 'END') {
            if (entry.totalSize > 0 && writtenBytes !== entry.totalSize) {
              throw new Error(
                `Incomplete download stream (${writtenBytes} of ${entry.totalSize} bytes). Please click Process again.`
              );
            }
            closed = true;
            closePortQuietly(port);
            controller.close();
            sendStatus(entry, { type: 'SPS_DOWNLOAD_DONE', token, writtenBytes }, true);
            finishDone();
            return;
          }
          if (msg.type === 'ERROR') {
            throw new Error(msg.error || 'Download stream failed.');
          }
          if (msg.type === 'CHUNK' && msg.buffer) {
            const bytes = new Uint8Array(msg.buffer);
            if (bytes.byteLength > 0) {
              writtenBytes += bytes.byteLength;
              controller.enqueue(bytes);
              const now = Date.now();
              if (now - lastProgressAt >= 200 || writtenBytes >= entry.totalSize) {
                lastProgressAt = now;
                sendStatus(entry, {
                  type: 'SPS_DOWNLOAD_PROGRESS',
                  token,
                  writtenBytes,
                  totalSize: entry.totalSize,
                });
              }
              return;
            }
          }
        }
      } catch (err) {
        closed = true;
        clearPendingTimer();
        closePortQuietly(port);
        const message = err instanceof Error ? err.message : 'Download stream interrupted.';
        sendStatus(entry, { type: 'SPS_DOWNLOAD_ERROR', token, error: message }, true);
        finishDone();
        controller.error(err);
      }
    },

    cancel() {
      if (!closed) {
        closed = true;
        clearPendingTimer();
        pendingResolve = null;
        pendingReject = null;
        try {
          port.postMessage({ type: 'CANCEL' });
        } catch {
          // ignore
        }
        closePortQuietly(port);
        sendStatus(entry, { type: 'SPS_DOWNLOAD_CANCELLED', token }, true);
        finishDone();
      }
    },
  });

  return { stream, done };
}

function buildDownloadHeaders(entry) {
  const headers = new Headers({
    'Content-Type': entry.mimeType || 'application/octet-stream',
    'Content-Disposition': buildContentDisposition(entry.filename),
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Accept-Ranges': 'none',
    'X-Content-Type-Options': 'nosniff',
    'X-SPS-SW': '1',
  });
  if (entry.totalSize > 0) {
    headers.set('Content-Length', String(entry.totalSize));
  }
  return headers;
}

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open share inbox DB'));
  });
}

async function saveSharedFilesToInbox(files) {
  if (!Array.isArray(files) || files.length === 0) return;
  const db = await openShareDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SHARE_STORE_NAME);
      store.put({ id: 'latest', files, createdAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to store shared files'));
      tx.onabort = () => reject(tx.error || new Error('Aborted storing shared files'));
    });
  } finally {
    db.close();
  }
}

async function handleShareTargetRequest(request) {
  if (request.method !== 'POST') {
    return Response.redirect('/', 303);
  }
  try {
    const formData = await request.formData();
    const collected = [];
    for (const [, value] of formData.entries()) {
      if (
        value &&
        typeof value === 'object' &&
        typeof value.arrayBuffer === 'function' &&
        typeof value.name === 'string' &&
        value.size > 0
      ) {
        collected.push(value);
      }
    }
    if (collected.length > 0) {
      await saveSharedFilesToInbox(collected);
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of clientList) {
        try {
          client.postMessage({ type: 'SPS_SHARED_FILES_READY' });
        } catch {
          // ignore closed clients
        }
      }
      return Response.redirect('/?sps_share=1', 303);
    }
  } catch {
    // Fallback cleanly to home on malformed form data
  }
  return Response.redirect('/', 303);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname === SHARE_PATH || url.pathname.endsWith(SHARE_PATH)) {
    event.respondWith(handleShareTargetRequest(event.request));
    return;
  }

  if (url.pathname === PING_PATH) {
    event.respondWith(
      new Response('ok', {
        status: 200,
        headers: {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store, no-cache',
          'X-SPS-SW': '1',
        },
      })
    );
    return;
  }

  if (!url.pathname.startsWith(DOWNLOAD_PREFIX)) {
    return;
  }

  pruneStaleDownloads();
  const rest = url.pathname.slice(DOWNLOAD_PREFIX.length);
  const slashIdx = rest.indexOf('/');
  const token = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
  const entry = activeDownloads.get(token);

  if (!entry) {
    event.respondWith(
      new Response('Download session expired. Please click Download again.', {
        status: 404,
        headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
      })
    );
    return;
  }

  const headers = buildDownloadHeaders(entry);

  // Support HEAD probes from Download Managers / extensions without consuming the download token!
  if (event.request.method === 'HEAD') {
    event.respondWith(new Response(null, { status: 200, headers }));
    return;
  }

  // Consume token on GET and immediately notify client tab (~2 ms) before streaming begins
  activeDownloads.delete(token);
  sendStatus(entry, { type: 'SPS_DOWNLOAD_STARTED', token });

  const { stream, done } =
    entry.mode === 'opfs'
      ? createOpfsReadableStream(token, entry)
      : createPortReadableStream(token, entry);

  event.waitUntil(done);
  event.respondWith(new Response(stream, { status: 200, headers }));
});
