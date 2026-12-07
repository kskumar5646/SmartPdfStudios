/// <reference lib="webworker" />

/**
 * Dedicated Off-Main-Thread Web Worker for Neural Subject Background Removal (ISNet).
 * Extracts the true single-channel alpha matte from removeBackground's image/x-rgba8 output
 * (channel 3 of RGBA), keeping the main UI thread 100% free at 60fps.
 */

export interface BgWorkerRequest {
  id: number;
  imageBlob: Blob;
  model: 'isnet_quint8' | 'isnet_fp16';
}

export type BgWorkerResponse =
  | {
      id: number;
      type: 'progress';
      percent: number;
      stageMessage: string;
    }
  | {
      id: number;
      type: 'result';
      alphaBuffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      type: 'error';
      message: string;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

const RESOURCE_WEIGHT_FALLBACK: Record<string, number> = {
  mjs: 30_000,
  wasm: 12_000_000,
  isnet_quint8: 44_000_000,
  isnet_fp16: 88_000_000,
};

ctx.onmessage = async (event: MessageEvent<BgWorkerRequest>) => {
  const { id, imageBlob, model } = event.data;

  try {
    ctx.postMessage({
      id,
      type: 'progress',
      percent: 10,
      stageMessage: 'Starting local cutout engine...',
    } satisfies BgWorkerResponse);

    const { removeBackground } = await import('@imgly/background-removal');

    const loadedByKey = new Map<string, number>();
    const totalByKey = new Map<string, number>();
    const expectedModelBytes =
      model === 'isnet_fp16'
        ? RESOURCE_WEIGHT_FALLBACK.isnet_fp16
        : RESOURCE_WEIGHT_FALLBACK.isnet_quint8;
    const expectedTotalFetchBytes =
      expectedModelBytes + RESOURCE_WEIGHT_FALLBACK.wasm + RESOURCE_WEIGHT_FALLBACK.mjs;

    let lastReportedPct = 10;
    let lastEmitTs = 0;

    const emitProgress = (percent: number, stageMessage: string, force = false) => {
      const clamped = Math.max(lastReportedPct, Math.min(86, Math.round(percent)));
      const now = Date.now();
      if (!force && clamped === lastReportedPct && now - lastEmitTs < 180) return;
      if (!force && now - lastEmitTs < 90) return;
      lastReportedPct = clamped;
      lastEmitTs = now;
      ctx.postMessage({
        id,
        type: 'progress',
        percent: clamped,
        stageMessage,
      } satisfies BgWorkerResponse);
    };

    // Use rescale: false so ISNet outputs its native crisp 1024x1024 RGBA tensor directly
    // (4 bytes/pixel: R, G, B, Alpha) without slow JS bilinear resizing inside ONNX.
    const rgbaBlob = await removeBackground(imageBlob, {
      model,
      device: 'cpu',
      proxyToWorker: false,
      rescale: false,
      output: {
        format: 'image/x-rgba8',
        quality: 1,
      },
      progress: (key: string, current: number, total: number) => {
        if (!total || total <= 0) return;
        if (key.startsWith('fetch:')) {
          loadedByKey.set(key, Math.min(current, total));
          totalByKey.set(key, total);

          let sumLoaded = 0;
          let sumKnownTotal = 0;
          loadedByKey.forEach((v) => {
            sumLoaded += v;
          });
          totalByKey.forEach((v) => {
            sumKnownTotal += v;
          });
          const denom = Math.max(expectedTotalFetchBytes, sumKnownTotal);
          const fetchRatio = Math.max(0, Math.min(1, sumLoaded / denom));
          const pct = 12 + fetchRatio * 48; // 12% -> 60%
          const displayPct = Math.round(fetchRatio * 100);
          emitProgress(
            pct,
            displayPct < 98
              ? `Downloading cutout model (${displayPct}%)...`
              : 'Initializing neural cutout engine...'
          );
        } else if (key.startsWith('compute:')) {
          const ratio = Math.max(0, Math.min(1, current / total));
          const pct = 62 + ratio * 22; // 62% -> 84%
          emitProgress(pct, 'Detecting subject, hair & fine edges...', true);
        }
      },
    });

    emitProgress(86, 'Extracting high-precision alpha mask...', true);

    const rgbaBytes = new Uint8Array(await rgbaBlob.arrayBuffer());
    const typeStr = rgbaBlob.type || '';
    const wMatch = typeStr.match(/width=(\d+)/i);
    const hMatch = typeStr.match(/height=(\d+)/i);

    let maskW = wMatch ? parseInt(wMatch[1], 10) : 0;
    let maskH = hMatch ? parseInt(hMatch[1], 10) : 0;

    // Validate exact RGBA byte layout (4 bytes per pixel: R, G, B, A)
    if (!maskW || !maskH || maskW * maskH * 4 !== rgbaBytes.byteLength) {
      const totalPx = Math.floor(rgbaBytes.byteLength / 4);
      const side = Math.round(Math.sqrt(totalPx));
      if (side * side * 4 === rgbaBytes.byteLength) {
        maskW = side;
        maskH = side;
      } else {
        throw new Error(
          `Unexpected cutout mask dimensions (${rgbaBytes.byteLength} bytes, type=${typeStr}).`
        );
      }
    }

    // Extract channel 3 (Alpha) cleanly into a 1-byte-per-pixel mask
    const pixelCount = maskW * maskH;
    const alphaOnly = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      alphaOnly[i] = rgbaBytes[i * 4 + 3];
    }

    ctx.postMessage(
      {
        id,
        type: 'result',
        alphaBuffer: alphaOnly.buffer,
        width: maskW,
        height: maskH,
      } satisfies BgWorkerResponse,
      [alphaOnly.buffer]
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Smart cutout worker failed.';
    ctx.postMessage({
      id,
      type: 'error',
      message,
    } satisfies BgWorkerResponse);
  }
};
