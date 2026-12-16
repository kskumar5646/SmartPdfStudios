import type * as OrtNamespace from 'onnxruntime-web';

export type BgAiModelVariant = 'u2netp' | 'isnet_q8';

interface BgModelSpec {
  url: string;
  size: number;
  expectedBytes: number;
  keepAspectPad: boolean;
  normMode: 'imagenet' | 'centered';
  label: string;
}

const ORT_WASM_CDN_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODEL_CACHE_NAME = 'sps-ai-models-v1';

const MODEL_SPECS: Record<BgAiModelVariant, BgModelSpec> = {
  u2netp: {
    url: 'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/main/onnx/model.onnx',
    size: 320,
    expectedBytes: 4_574_861,
    keepAspectPad: true,
    normMode: 'imagenet',
    label: 'Fast AI Model (~4.6 MB)',
  },
  isnet_q8: {
    url: 'https://huggingface.co/SacredNoir/isnet-general-use-onnx/resolve/main/isnet-general-use-q8.onnx',
    size: 1024,
    expectedBytes: 44_436_071,
    keepAspectPad: false,
    normMode: 'centered',
    label: 'HD Fine-Edge AI Model (~44 MB)',
  },
};

const sessionCache = new Map<BgAiModelVariant, OrtNamespace.InferenceSession>();
let ortModulePromise: Promise<typeof OrtNamespace> | null = null;

async function getOrt(): Promise<typeof OrtNamespace> {
  if (!ortModulePromise) {
    ortModulePromise = import('onnxruntime-web/wasm').then((mod) => {
      mod.env.wasm.wasmPaths = ORT_WASM_CDN_BASE;
      mod.env.wasm.numThreads = 1;
      mod.env.wasm.proxy = false;
      return mod;
    });
  }
  return ortModulePromise;
}

async function fetchModelBytesWithProgress(
  spec: BgModelSpec,
  onProgress?: (percent: number, stageMessage: string) => void
): Promise<Uint8Array> {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(spec.url);
      if (cached && cached.ok) {
        onProgress?.(55, 'Loading cached AI cutout model...');
        return new Uint8Array(await cached.arrayBuffer());
      }
    } catch {
      // Cache API may be disabled in private browsing; proceed with direct fetch
    }
  }

  onProgress?.(14, `Downloading ${spec.label} (0%)...`);
  const resp = await fetch(spec.url, { mode: 'cors' });
  if (!resp.ok) {
    throw new Error(`Model download failed (${resp.status}).`);
  }

  const headerLen = Number(resp.headers.get('content-length') || '0');
  const totalBytes = headerLen > 0 ? headerLen : spec.expectedBytes;

  let bytes: Uint8Array;
  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    let lastReportAt = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        loaded += value.byteLength;
        const now = Date.now();
        if (now - lastReportAt >= 120) {
          lastReportAt = now;
          const ratio = Math.max(0, Math.min(1, loaded / Math.max(1, totalBytes)));
          const displayPct = Math.min(99, Math.round(ratio * 100));
          onProgress?.(
            Math.round(14 + ratio * 44),
            `Downloading ${spec.label} (${displayPct}%)...`
          );
        }
      }
    }

    bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(await resp.arrayBuffer());
  }

  if (bytes.byteLength < 100_000) {
    throw new Error('Downloaded AI model file was incomplete.');
  }

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cacheCopy = new Uint8Array(bytes.byteLength);
      cacheCopy.set(bytes);
      await cache.put(
        spec.url,
        new Response(cacheCopy.buffer, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      );
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  onProgress?.(59, 'Initializing neural cutout engine...');
  return bytes;
}

async function getOrCreateSession(
  variant: BgAiModelVariant,
  onProgress?: (percent: number, stageMessage: string) => void
): Promise<OrtNamespace.InferenceSession> {
  const existing = sessionCache.get(variant);
  if (existing) {
    onProgress?.(58, 'Preparing cached neural cutout engine...');
    return existing;
  }

  const ort = await getOrt();
  const spec = MODEL_SPECS[variant];
  const modelBytes = await fetchModelBytesWithProgress(spec, onProgress);

  onProgress?.(61, 'Compiling WebAssembly AI model...');
  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  sessionCache.set(variant, session);
  return session;
}

function drawResizedPixels(
  bitmap: ImageBitmap,
  targetSize: number,
  keepAspectPad: boolean
): { rgba: Uint8ClampedArray; drawW: number; drawH: number } {
  const srcW = Math.max(1, bitmap.width);
  const srcH = Math.max(1, bitmap.height);
  let drawW = targetSize;
  let drawH = targetSize;

  if (keepAspectPad) {
    const scale = Math.min(targetSize / srcW, targetSize / srcH);
    drawW = Math.max(1, Math.min(targetSize, Math.round(srcW * scale)));
    drawH = Math.max(1, Math.min(targetSize, Math.round(srcH * scale)));
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(targetSize, targetSize);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable.');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, drawW, drawH);
    const rgba = ctx.getImageData(0, 0, targetSize, targetSize).data;
    canvas.width = 1;
    canvas.height = 1;
    return { rgba, drawW, drawH };
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, drawW, drawH);
    const rgba = ctx.getImageData(0, 0, targetSize, targetSize).data;
    canvas.width = 0;
    canvas.height = 0;
    return { rgba, drawW, drawH };
  }

  throw new Error('No 2D canvas surface available for image preprocessing.');
}

function buildChwInputTensor(
  rgba: Uint8ClampedArray,
  size: number,
  normMode: 'imagenet' | 'centered'
): Float32Array {
  const hw = size * size;
  const chw = new Float32Array(3 * hw);

  if (normMode === 'centered') {
    for (let i = 0; i < hw; i++) {
      const p = i * 4;
      chw[i] = (rgba[p] - 128) / 256;
      chw[hw + i] = (rgba[p + 1] - 128) / 256;
      chw[2 * hw + i] = (rgba[p + 2] - 128) / 256;
    }
  } else {
    const inv255 = 1 / 255;
    const meanR = 0.485;
    const meanG = 0.456;
    const meanB = 0.406;
    const invStdR = 1 / 0.229;
    const invStdG = 1 / 0.224;
    const invStdB = 1 / 0.225;
    for (let i = 0; i < hw; i++) {
      const p = i * 4;
      chw[i] = (rgba[p] * inv255 - meanR) * invStdR;
      chw[hw + i] = (rgba[p + 1] * inv255 - meanG) * invStdG;
      chw[2 * hw + i] = (rgba[p + 2] * inv255 - meanB) * invStdB;
    }
  }

  return chw;
}

function extractAlphaMaskFromOutput(
  rawOut: Float32Array,
  modelSize: number,
  drawW: number,
  drawH: number,
  applyMinMaxNorm: boolean
): Uint8Array {
  let minVal = Infinity;
  let maxVal = -Infinity;
  const totalOut = modelSize * modelSize;
  const checkLen = Math.min(totalOut, rawOut.length);

  for (let i = 0; i < checkLen; i++) {
    const v = rawOut[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const needsSigmoid = minVal < -0.05 || maxVal > 1.05;
  if (needsSigmoid) {
    minVal = Infinity;
    maxVal = -Infinity;
    for (let i = 0; i < checkLen; i++) {
      const s = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, rawOut[i]))));
      rawOut[i] = s;
      if (s < minVal) minVal = s;
      if (s > maxVal) maxVal = s;
    }
  }

  const span = maxVal - minVal;
  const useNorm = applyMinMaxNorm && span > 0.25;
  const alpha = new Uint8Array(drawW * drawH);

  for (let y = 0; y < drawH; y++) {
    const srcRow = y * modelSize;
    const dstRow = y * drawW;
    for (let x = 0; x < drawW; x++) {
      const v = rawOut[srcRow + x] ?? 0;
      const prob = useNorm ? (v - minVal) / span : v;
      const clamped = Math.max(0, Math.min(1, prob));
      alpha[dstRow + x] = Math.round(clamped * 255);
    }
  }

  return alpha;
}

/**
 * Runs 100% permissive open-source (MIT ONNX Runtime Web + Apache-2.0 U²-Netp / IS-Net)
 * neural subject segmentation completely in browser memory with zero server uploads.
 */
export async function runPermissiveOnnxCutout(
  imageBlob: Blob,
  variant: BgAiModelVariant,
  onProgress?: (percent: number, stageMessage: string) => void
): Promise<{ alpha: Uint8Array; width: number; height: number }> {
  const spec = MODEL_SPECS[variant];
  const session = await getOrCreateSession(variant, onProgress);

  onProgress?.(66, 'Preparing image tensor...');
  const bitmap = await createImageBitmap(imageBlob);
  let chw: Float32Array;
  let drawW: number;
  let drawH: number;
  try {
    const prep = drawResizedPixels(bitmap, spec.size, spec.keepAspectPad);
    drawW = prep.drawW;
    drawH = prep.drawH;
    chw = buildChwInputTensor(prep.rgba, spec.size, spec.normMode);
  } finally {
    bitmap.close();
  }

  onProgress?.(72, 'Detecting subject, hair & fine edges...');
  const ort = await getOrt();
  const inputName = session.inputNames[0] || 'input';
  const outputName = session.outputNames[0] || 'output';
  const tensor = new ort.Tensor('float32', chw, [1, 3, spec.size, spec.size]);

  const outputs = await session.run({ [inputName]: tensor });
  const outTensor = outputs[outputName] || outputs[Object.keys(outputs)[0]];
  if (!outTensor || !outTensor.data) {
    throw new Error('Neural segmentation produced empty output.');
  }

  onProgress?.(86, 'Extracting high-precision alpha mask...');
  const rawCopy = new Float32Array(outTensor.data as Float32Array);
  try {
    tensor.dispose?.();
    outTensor.dispose?.();
  } catch {
    // Ignore dispose errors on older backends
  }

  const alpha = extractAlphaMaskFromOutput(
    rawCopy,
    spec.size,
    drawW,
    drawH,
    variant === 'u2netp'
  );
  return { alpha, width: drawW, height: drawH };
}
