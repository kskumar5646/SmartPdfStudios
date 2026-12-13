import {
  canvasToBlobAsync,
  clampCanvasDimensions,
  loadImageFromFile,
  parseHexToRgb,
  releaseCanvas,
  yieldToMain,
} from './shared';
import type { BgWorkerRequest, BgWorkerResponse } from './bgRemovalWorker';

export type RemoveBgAlgorithm = 'ai-subject' | 'flood-fill' | 'global';
export type RemoveBgSampleMode = 'corners' | 'white' | 'black' | 'green' | 'custom';
export type RemoveBgModelQuality = 'fast' | 'hd';

export interface RemoveBackgroundOptions {
  tolerance: number;
  sampleMode: RemoveBgSampleMode;
  algorithm?: RemoveBgAlgorithm;
  modelQuality?: RemoveBgModelQuality;
  customColorHex?: string;
  feather?: number;
  replacementBg?: string; // 'transparent' or hex color
  format?: 'image/png' | 'image/webp' | 'image/jpeg';
  quality?: number;
  onProgress?: (percent: number, stageMessage: string) => void;
}

export interface RemoveBackgroundResult {
  blob: Blob;
  width: number;
  height: number;
  engineUsed: 'ai-subject' | 'flood-fill' | 'global' | 'flood-fill-fallback';
}

// Fast sRGB [0..255] -> linear LUT for perceptual CIE Lab math
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = SRGB_TO_LINEAR[r];
  const gl = SRGB_TO_LINEAR[g];
  const bl = SRGB_TO_LINEAR[b];
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labDist(
  l1: number,
  a1: number,
  b1: number,
  l2: number,
  a2: number,
  b2: number
): number {
  const dl = l1 - l2;
  const da = a1 - a2;
  const db = b1 - b2;
  return Math.sqrt(dl * dl * 0.72 + da * da + db * db);
}

interface LabCluster {
  l: number;
  a: number;
  b: number;
  r: number;
  g: number;
  bl: number;
  count: number;
}

function samplePatchRgb(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number
): [number, number, number] {
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  const y0 = Math.max(0, cy - 1);
  const y1 = Math.min(h - 1, cy + 1);
  const x0 = Math.max(0, cx - 1);
  const x1 = Math.min(w - 1, cx + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = (y * w + x) * 4;
      if (data[idx + 3] < 20) continue;
      sr += data[idx];
      sg += data[idx + 1];
      sb += data[idx + 2];
      n++;
    }
  }
  if (n === 0) return [255, 255, 255];
  return [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
}

function buildBorderBackdropClusters(
  data: Uint8ClampedArray,
  w: number,
  h: number
): LabCluster[] {
  const samples: Array<[number, number, number]> = [];
  const topBottomCount = 24;
  const sideCount = 16;

  const cornerPts: Array<[number, number]> = [
    [2, 2],
    [w - 3, 2],
    [2, h - 3],
    [w - 3, h - 3],
  ];
  for (const [cx, cy] of cornerPts) {
    const px = Math.max(0, Math.min(w - 1, cx));
    const py = Math.max(0, Math.min(h - 1, cy));
    samples.push(samplePatchRgb(data, w, h, px, py));
  }

  for (let i = 0; i < topBottomCount; i++) {
    const x = Math.round(((i + 0.5) / topBottomCount) * (w - 1));
    samples.push(samplePatchRgb(data, w, h, x, Math.min(2, h - 1)));
    if (i % 2 === 0) {
      samples.push(samplePatchRgb(data, w, h, x, Math.max(0, h - 3)));
    }
  }
  for (let i = 0; i < sideCount; i++) {
    const y = Math.round(((i + 0.5) / sideCount) * (h - 1));
    samples.push(samplePatchRgb(data, w, h, Math.min(2, w - 1), y));
    samples.push(samplePatchRgb(data, w, h, Math.max(0, w - 3), y));
  }

  const clusters: LabCluster[] = [];
  const mergeThreshold = 13;

  for (const [r, g, b] of samples) {
    const [l, a, bl] = rgbToLab(r, g, b);
    let bestIdx = -1;
    let bestD = mergeThreshold;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      const d = labDist(l, a, bl, c.l, c.a, c.b);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const c = clusters[bestIdx];
      const nc = c.count + 1;
      c.l = (c.l * c.count + l) / nc;
      c.a = (c.a * c.count + a) / nc;
      c.b = (c.b * c.count + bl) / nc;
      c.r = (c.r * c.count + r) / nc;
      c.g = (c.g * c.count + g) / nc;
      c.bl = (c.bl * c.count + b) / nc;
      c.count = nc;
    } else {
      clusters.push({ l, a, b: bl, r, g, bl: b, count: 1 });
    }
  }

  clusters.sort((x, y) => y.count - x.count);
  const totalSamples = Math.max(1, samples.length);
  const dominant = clusters.filter(
    (c, idx) => idx === 0 || (idx < 5 && c.count >= Math.max(3, totalSamples * 0.08))
  );
  return dominant.length > 0 ? dominant : clusters.slice(0, 1);
}

function buildTargetClusters(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  sampleMode: RemoveBgSampleMode,
  customColorHex?: string
): LabCluster[] {
  if (sampleMode === 'corners') {
    return buildBorderBackdropClusters(data, w, h);
  }
  let r = 255;
  let g = 255;
  let b = 255;
  if (sampleMode === 'black') {
    r = 14;
    g = 14;
    b = 18;
  } else if (sampleMode === 'green') {
    r = 0;
    g = 195;
    b = 0;
  } else if (sampleMode === 'custom' && customColorHex) {
    [r, g, b] = parseHexToRgb(customColorHex);
  }
  const [l, a, bl] = rgbToLab(r, g, b);
  return [{ l, a, b: bl, r, g, bl: b, count: 100 }];
}

function minClusterDistance(
  l: number,
  a: number,
  b: number,
  clusters: LabCluster[]
): number {
  let minD = 9999;
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const d = labDist(l, a, b, c.l, c.a, c.b);
    if (d < minD) minD = d;
  }
  return minD;
}

async function computeSobelEdges(
  data: Uint8ClampedArray,
  w: number,
  h: number
): Promise<Uint8Array> {
  const total = w * h;
  const lum = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    lum[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  await yieldToMain();
  const edges = new Uint8Array(total);
  for (let y = 1; y < h - 1; y++) {
    if ((y & 255) === 0) await yieldToMain();
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const p = row + x;
      const tl = lum[p - w - 1];
      const t = lum[p - w];
      const tr = lum[p - w + 1];
      const l = lum[p - 1];
      const r = lum[p + 1];
      const bl = lum[p + w - 1];
      const b = lum[p + w];
      const br = lum[p + w + 1];
      const gx = -tl + tr - 2 * l + 2 * r - bl + br;
      const gy = -tl - 2 * t - tr + bl + 2 * b + br;
      edges[p] = Math.min(255, Math.round(Math.sqrt(gx * gx + gy * gy) * 0.25));
    }
  }
  return edges;
}

async function smoothMatteEdges(
  alpha: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number
): Promise<void> {
  if (radius <= 0) return;
  const passes = Math.max(1, Math.min(3, Math.round(radius)));
  const total = w * h;
  const isBoundary = new Uint8Array(total);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const p = row + x;
      const a = alpha[p];
      if (
        (a > 0 && a < 255) ||
        Math.abs(a - alpha[p - 1]) > 24 ||
        Math.abs(a - alpha[p + 1]) > 24 ||
        Math.abs(a - alpha[p - w]) > 24 ||
        Math.abs(a - alpha[p + w]) > 24
      ) {
        isBoundary[p] = 1;
        isBoundary[p - 1] = 1;
        isBoundary[p + 1] = 1;
        isBoundary[p - w] = 1;
        isBoundary[p + w] = 1;
      }
    }
  }

  const tmp = new Uint8ClampedArray(alpha);
  for (let pass = 0; pass < passes; pass++) {
    await yieldToMain();
    for (let y = 1; y < h - 1; y++) {
      if ((y & 255) === 0) await yieldToMain();
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        if (!isBoundary[p]) continue;
        const sum =
          alpha[p - w - 1] +
          alpha[p - w] * 2 +
          alpha[p - w + 1] +
          alpha[p - 1] * 2 +
          alpha[p] * 4 +
          alpha[p + 1] * 2 +
          alpha[p + w - 1] +
          alpha[p + w] * 2 +
          alpha[p + w + 1];
        tmp[p] = (sum + 8) >> 4;
      }
    }
    alpha.set(tmp);
  }
}

/**
 * Chunked Foreground Color Decontamination (Defringing):
 * Yields periodically so the 60fps runner animation never stalls even on 12MP photos.
 */
async function decontaminateEdgeColors(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  greenSpillMode = false
): Promise<void> {
  const copy = new Uint8ClampedArray(data);
  const searchRadius = 3;

  for (let y = 0; y < h; y++) {
    if ((y & 127) === 0) await yieldToMain();
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      const idx = p * 4;
      const a = copy[idx + 3];

      if (greenSpillMode && a >= 16) {
        const r = copy[idx];
        const g = copy[idx + 1];
        const b = copy[idx + 2];
        const maxRB = Math.max(r, b);
        if (g > maxRB + 14) {
          const excess = g - maxRB;
          data[idx + 1] = Math.max(
            0,
            Math.round(g - excess * (a < 238 ? 0.88 : 0.48))
          );
        }
      }

      if (a < 10 || a > 242) continue;

      let fgR = 0;
      let fgG = 0;
      let fgB = 0;
      let fgW = 0;

      const y0 = Math.max(0, y - searchRadius);
      const y1 = Math.min(h - 1, y + searchRadius);
      const x0 = Math.max(0, x - searchRadius);
      const x1 = Math.min(w - 1, x + searchRadius);

      for (let ny = y0; ny <= y1; ny++) {
        const nRow = ny * w;
        for (let nx = x0; nx <= x1; nx++) {
          const nIdx = (nRow + nx) * 4;
          const na = copy[nIdx + 3];
          if (na >= 242) {
            const d2 = (nx - x) * (nx - x) + (ny - y) * (ny - y);
            const wt = 1 / (1 + d2);
            fgR += copy[nIdx] * wt;
            fgG += copy[nIdx + 1] * wt;
            fgB += copy[nIdx + 2] * wt;
            fgW += wt;
          }
        }
      }

      if (fgW > 0) {
        const pureR = fgR / fgW;
        const pureG = fgG / fgW;
        const pureB = fgB / fgW;
        const strength = Math.min(0.86, ((255 - a) / 255) * 0.92);
        data[idx] = Math.round(data[idx] * (1 - strength) + pureR * strength);
        data[idx + 1] = Math.round(data[idx + 1] * (1 - strength) + pureG * strength);
        data[idx + 2] = Math.round(data[idx + 2] * (1 - strength) + pureB * strength);
      }
    }
  }
}

async function runStudioFloodFillCutout(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  options: RemoveBackgroundOptions
): Promise<void> {
  const total = w * h;
  const clusters = buildTargetClusters(
    data,
    w,
    h,
    options.sampleMode,
    options.customColorHex
  );

  const tol = Math.max(7, Math.min(76, options.tolerance * 0.64));
  const featherVal = Math.max(0, Math.min(30, options.feather ?? 6));
  const softTol = tol + Math.max(4, featherVal * 0.55);

  const labL = new Float32Array(total);
  const labA = new Float32Array(total);
  const labB = new Float32Array(total);
  const minDist = new Float32Array(total);

  options.onProgress?.(24, 'Analyzing studio backdrop colors...');
  for (let y = 0; y < h; y++) {
    if ((y & 255) === 0) await yieldToMain();
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      const i = p * 4;
      const [l, a, b] = rgbToLab(data[i], data[i + 1], data[i + 2]);
      labL[p] = l;
      labA[p] = a;
      labB[p] = b;
      minDist[p] = minClusterDistance(l, a, b, clusters);
    }
  }

  options.onProgress?.(44, 'Detecting crisp subject boundaries...');
  const edges = await computeSobelEdges(data, w, h);

  const visited = new Uint8Array(total);
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeedBorder = (p: number) => {
    if (visited[p]) return;
    if (minDist[p] <= softTol) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeedBorder(x);
    trySeedBorder((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeedBorder(y * w);
    trySeedBorder(y * w + (w - 1));
  }

  const gradLimit = 40;
  const stepLimit = Math.max(8, tol * 0.34);

  const tryExpand = (from: number, to: number) => {
    if (visited[to]) return;
    const dTo = minDist[to];
    if (dTo <= softTol) {
      visited[to] = 1;
      queue[tail++] = to;
      return;
    }
    if (dTo <= softTol * 1.28 && edges[to] < gradLimit) {
      const stepD = labDist(
        labL[from],
        labA[from],
        labB[from],
        labL[to],
        labA[to],
        labB[to]
      );
      if (stepD <= stepLimit) {
        visited[to] = 1;
        queue[tail++] = to;
      }
    }
  };

  options.onProgress?.(60, 'Removing outer backdrop cleanly...');
  let bfsTicks = 0;
  while (head < tail) {
    if ((++bfsTicks & 65535) === 0) await yieldToMain();
    const p = queue[head++];
    bgMask[p] = minDist[p] <= tol ? 2 : 1;

    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) tryExpand(p, p - 1);
    if (x < w - 1) tryExpand(p, p + 1);
    if (y > 0) tryExpand(p, p - w);
    if (y < h - 1) tryExpand(p, p + w);
  }

  options.onProgress?.(74, 'Clearing enclosed background pockets...');
  const holeTol = tol * 0.72;
  const holeSeen = new Uint8Array(total);
  const compQueue = new Int32Array(total);
  const maxHolePixels = Math.round(total * 0.16);

  for (let p = 0; p < total; p++) {
    if ((p & 131071) === 0) await yieldToMain();
    if (visited[p] || holeSeen[p]) continue;
    if (minDist[p] > holeTol || edges[p] > 30) continue;

    let cHead = 0;
    let cTail = 0;
    holeSeen[p] = 1;
    compQueue[cTail++] = p;
    let sumD = 0;

    while (cHead < cTail) {
      const cur = compQueue[cHead++];
      sumD += minDist[cur];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx < w - 1 ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy < h - 1 ? cur + w : -1,
      ];
      for (let k = 0; k < 4; k++) {
        const nb = neighbors[k];
        if (nb < 0 || visited[nb] || holeSeen[nb]) continue;
        if (minDist[nb] <= holeTol * 1.15) {
          holeSeen[nb] = 1;
          compQueue[cTail++] = nb;
        }
      }
    }

    if (cTail >= 18 && cTail <= maxHolePixels) {
      const avgD = sumD / cTail;
      if (avgD <= holeTol * 0.85) {
        for (let i = 0; i < cTail; i++) {
          const hp = compQueue[i];
          bgMask[hp] = minDist[hp] <= tol * 0.78 ? 2 : 1;
        }
      }
    }
  }

  await yieldToMain();
  options.onProgress?.(85, 'Refining edge anti-aliasing & color halo...');

  const alpha = new Uint8ClampedArray(total);
  for (let p = 0; p < total; p++) {
    const origA = data[p * 4 + 3];
    if (bgMask[p] === 2) {
      alpha[p] = 0;
    } else if (bgMask[p] === 1) {
      const rawT = (minDist[p] - tol) / Math.max(1, softTol - tol);
      const t = Math.max(0, Math.min(1, rawT));
      const eased = 0.5 - 0.5 * Math.cos(t * Math.PI);
      alpha[p] = Math.round(origA * eased);
    } else {
      alpha[p] = origA;
    }
  }

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const p = row + x;
      if (bgMask[p] !== 0) continue;
      if (
        bgMask[p - 1] > 0 ||
        bgMask[p + 1] > 0 ||
        bgMask[p - w] > 0 ||
        bgMask[p + w] > 0
      ) {
        if (minDist[p] <= softTol + 12) {
          const ratio = Math.max(
            0.25,
            Math.min(1, (minDist[p] - tol) / Math.max(1, softTol + 12 - tol))
          );
          alpha[p] = Math.round(alpha[p] * ratio);
        }
      }
    }
  }

  if (featherVal >= 3) {
    await smoothMatteEdges(alpha, w, h, Math.min(2, featherVal / 12));
  }

  for (let p = 0; p < total; p++) {
    data[p * 4 + 3] = alpha[p] < 8 ? 0 : alpha[p];
  }

  await decontaminateEdgeColors(data, w, h, options.sampleMode === 'green');
}

async function runGlobalChromaCutout(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  options: RemoveBackgroundOptions
): Promise<void> {
  const total = w * h;
  const clusters = buildTargetClusters(
    data,
    w,
    h,
    options.sampleMode,
    options.customColorHex
  );
  const isGreen = options.sampleMode === 'green';
  const tol = Math.max(7, Math.min(76, options.tolerance * 0.64));
  const featherVal = Math.max(0, Math.min(30, options.feather ?? 6));
  const softTol = tol + Math.max(4, featherVal * 0.6);

  options.onProgress?.(40, 'Applying perceptual chroma key...');
  const alpha = new Uint8ClampedArray(total);
  for (let y = 0; y < h; y++) {
    if ((y & 255) === 0) await yieldToMain();
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const origA = data[i + 3];

      let dist: number;
      if (isGreen) {
        const [l, a, bl] = rgbToLab(r, g, b);
        const labD = minClusterDistance(l, a, bl, clusters);
        const greenExcess = g - Math.max(r, b);
        dist =
          greenExcess > 24
            ? Math.min(labD, Math.max(0, 62 - greenExcess * 0.9))
            : labD + 22;
      } else {
        const [l, a, bl] = rgbToLab(r, g, b);
        dist = minClusterDistance(l, a, bl, clusters);
      }

      if (dist <= tol) {
        alpha[p] = 0;
      } else if (dist <= softTol) {
        const t = (dist - tol) / Math.max(1, softTol - tol);
        const eased = 0.5 - 0.5 * Math.cos(t * Math.PI);
        alpha[p] = Math.round(origA * eased);
      } else {
        alpha[p] = origA;
      }
    }
  }

  options.onProgress?.(82, 'Suppressing color spill & smoothing edges...');
  if (featherVal >= 4) {
    await smoothMatteEdges(alpha, w, h, Math.min(2, featherVal / 14));
  }

  for (let p = 0; p < total; p++) {
    data[p * 4 + 3] = alpha[p] < 8 ? 0 : alpha[p];
  }

  await decontaminateEdgeColors(data, w, h, isGreen);
}

// ============================================================================
// Persistent Warm Off-Main-Thread AI Cutout Worker + Last-File Alpha Cache
// ============================================================================
let sharedBgWorker: Worker | null = null;
let bgJobCounter = 0;

interface CachedAlphaMatte {
  cacheKey: string;
  alpha: Uint8Array;
  width: number;
  height: number;
}
let lastAiMatteCache: CachedAlphaMatte | null = null;

function getOrCreateBgWorker(): Worker {
  if (!sharedBgWorker) {
    sharedBgWorker = new Worker(new URL('./bgRemovalWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return sharedBgWorker;
}

function resetBgWorker(): void {
  if (sharedBgWorker) {
    try {
      sharedBgWorker.terminate();
    } catch {
      // ignore
    }
    sharedBgWorker = null;
  }
}

function runWorkerSegmentation(
  imageBlob: Blob,
  model: 'isnet_quint8' | 'isnet_fp16',
  onProgress?: (percent: number, stageMessage: string) => void
): Promise<{ alpha: Uint8Array; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = getOrCreateBgWorker();
    } catch (err) {
      reject(err);
      return;
    }

    const jobId = ++bgJobCounter;
    let settled = false;
    const INACTIVITY_TIMEOUT_MS = 45_000;
    const HARD_TIMEOUT_MS = 120_000;
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (inactivityTimer !== null) {
        clearTimeout(inactivityTimer);
        inactivityTimer = null;
      }
      if (hardTimer !== null) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
    };

    const cleanup = () => {
      clearTimers();
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      worker.removeEventListener('messageerror', handleMessageError);
    };

    const failAndReset = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resetBgWorker();
      reject(new Error(message));
    };

    const armInactivityTimer = () => {
      if (inactivityTimer !== null) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => {
        failAndReset('AI background model stalled or timed out. Switching to Studio Edge Cutout...');
      }, INACTIVITY_TIMEOUT_MS);
    };

    hardTimer = setTimeout(() => {
      failAndReset('AI background removal exceeded time limit. Switching to Studio Edge Cutout...');
    }, HARD_TIMEOUT_MS);
    armInactivityTimer();

    const handleMessage = (event: MessageEvent<BgWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.id !== jobId) return;

      if (msg.type === 'progress') {
        armInactivityTimer();
        onProgress?.(msg.percent, msg.stageMessage);
      } else if (msg.type === 'result') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          alpha: new Uint8Array(msg.alphaBuffer),
          width: msg.width,
          height: msg.height,
        });
      } else if (msg.type === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    };

    const handleError = (err: ErrorEvent) => {
      failAndReset(err.message || 'Background removal worker error.');
    };

    const handleMessageError = () => {
      failAndReset('Background removal worker failed to transfer mask data.');
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.addEventListener('messageerror', handleMessageError);

    const request: BgWorkerRequest = {
      id: jobId,
      imageBlob,
      model,
    };
    try {
      worker.postMessage(request);
    } catch (postErr) {
      failAndReset(postErr instanceof Error ? postErr.message : 'Failed to start background worker.');
    }
  });
}

/**
 * Upsamples single-channel alpha mask (maskW x maskH) onto full original resolution (w x h)
 * using hardware high-quality interpolation, then applies crisp S-curve cleanup & edge defringe.
 */
async function applyAlphaMatteToOriginal(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  rawAlpha: Uint8Array,
  maskW: number,
  maskH: number,
  featherVal: number
): Promise<void> {
  const total = w * h;
  let fullAlpha: Uint8ClampedArray;

  if (maskW === w && maskH === h && rawAlpha.length === total) {
    fullAlpha = new Uint8ClampedArray(rawAlpha);
  } else {
    const srcMaskCanvas = document.createElement('canvas');
    srcMaskCanvas.width = maskW;
    srcMaskCanvas.height = maskH;
    const dstMaskCanvas = document.createElement('canvas');
    dstMaskCanvas.width = w;
    dstMaskCanvas.height = h;
    try {
      const sCtx = srcMaskCanvas.getContext('2d');
      const dCtx = dstMaskCanvas.getContext('2d', { willReadFrequently: true });
      if (!sCtx || !dCtx) throw new Error('Mask canvas unavailable.');

      const srcImgData = sCtx.createImageData(maskW, maskH);
      const sd = srcImgData.data;
      const mTotal = maskW * maskH;
      for (let i = 0; i < mTotal; i++) {
        const a = rawAlpha[i] ?? 0;
        const idx = i * 4;
        sd[idx] = a;
        sd[idx + 1] = a;
        sd[idx + 2] = a;
        sd[idx + 3] = 255;
      }
      sCtx.putImageData(srcImgData, 0, 0);

      dCtx.imageSmoothingEnabled = true;
      dCtx.imageSmoothingQuality = 'high';
      dCtx.drawImage(srcMaskCanvas, 0, 0, w, h);

      const upsampled = dCtx.getImageData(0, 0, w, h).data;
      fullAlpha = new Uint8ClampedArray(total);
      for (let p = 0; p < total; p++) {
        fullAlpha[p] = upsampled[p * 4];
      }
    } finally {
      releaseCanvas(srcMaskCanvas);
      releaseCanvas(dstMaskCanvas);
    }
  }

  await yieldToMain();

  // Natural Studio Matte Cleanup:
  // - Clears pure background haze (<= 10 -> 0) without chopping fine hair wisps
  // - Solidifies opaque foreground core (>= 244 -> 255)
  // - Preserves ISNet's trained smooth alpha gradients across 10..244
  const lowCut = 10;
  const highCut = 244;
  const invSpan = 1 / (highCut - lowCut);
  for (let p = 0; p < total; p++) {
    const a = fullAlpha[p];
    if (a <= lowCut) {
      fullAlpha[p] = 0;
    } else if (a >= highCut) {
      fullAlpha[p] = 255;
    } else {
      fullAlpha[p] = Math.round((a - lowCut) * invSpan * 255);
    }
  }

  // Only smooth edge alpha if user explicitly increased Edge Smooth above 0
  if (featherVal >= 3) {
    await smoothMatteEdges(fullAlpha, w, h, Math.min(2, featherVal / 12));
  }

  for (let p = 0; p < total; p++) {
    const origA = data[p * 4 + 3];
    data[p * 4 + 3] =
      origA < 255 ? Math.round((origA * fullAlpha[p]) / 255) : fullAlpha[p];
  }

  // Remove subtle background color spill around hair and borders
  await decontaminateEdgeColors(data, w, h, false);
}

/**
 * Secondary direct in-page neural segmentation fallback ONLY if Web Worker instantiation fails
 * (e.g. strict browser worker restriction). Still produces full neural cutout instead of flood-fill.
 */
async function runDirectNeuralSegmentation(
  imageBlob: Blob,
  model: 'isnet_quint8' | 'isnet_fp16',
  onProgress?: (percent: number, stageMessage: string) => void
): Promise<{ alpha: Uint8Array; width: number; height: number }> {
  const { removeBackground } = await import('@imgly/background-removal');
  const rgbaBlob = await removeBackground(imageBlob, {
    model,
    device: 'cpu',
    proxyToWorker: false,
    rescale: false,
    output: { format: 'image/x-rgba8', quality: 1 },
    progress: (key: string, current: number, total: number) => {
      if (!total || total <= 0) return;
      if (key.startsWith('compute:')) {
        const ratio = Math.max(0, Math.min(1, current / total));
        onProgress?.(Math.round(55 + ratio * 30), 'Detecting subject, hair & fine edges...');
      }
    },
  });

  const rgbaBytes = new Uint8Array(await rgbaBlob.arrayBuffer());
  const typeStr = rgbaBlob.type || '';
  const wMatch = typeStr.match(/width=(\d+)/i);
  const hMatch = typeStr.match(/height=(\d+)/i);
  let maskW = wMatch ? parseInt(wMatch[1], 10) : 0;
  let maskH = hMatch ? parseInt(hMatch[1], 10) : 0;

  if (!maskW || !maskH || maskW * maskH * 4 !== rgbaBytes.byteLength) {
    const side = Math.round(Math.sqrt(Math.floor(rgbaBytes.byteLength / 4)));
    if (side * side * 4 === rgbaBytes.byteLength) {
      maskW = side;
      maskH = side;
    } else {
      throw new Error('Unexpected direct neural cutout buffer size.');
    }
  }

  const pixelCount = maskW * maskH;
  const alpha = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    alpha[i] = rgbaBytes[i * 4 + 3];
  }
  return { alpha, width: maskW, height: maskH };
}

async function runAiSubjectCutout(
  file: File,
  sourceCanvas: HTMLCanvasElement,
  data: Uint8ClampedArray,
  w: number,
  h: number,
  options: RemoveBackgroundOptions
): Promise<boolean> {
  const model: 'isnet_quint8' | 'isnet_fp16' =
    options.modelQuality === 'fast' ? 'isnet_quint8' : 'isnet_fp16';
  const cacheKey = `${file.name}|${file.size}|${file.lastModified}|${w}x${h}|${model}`;

  // Instant reuse if user only changed replacement backdrop color or Edge Smooth on the same photo!
  if (lastAiMatteCache && lastAiMatteCache.cacheKey === cacheKey) {
    options.onProgress?.(78, 'Applying cached cutout matte & refining edges...');
    await applyAlphaMatteToOriginal(
      data,
      w,
      h,
      lastAiMatteCache.alpha,
      lastAiMatteCache.width,
      lastAiMatteCache.height,
      Math.max(0, Math.min(30, options.feather ?? 0))
    );
    return true;
  }

  let workCanvas: HTMLCanvasElement | null = null;
  try {
    // ISNet operates internally at 1024x1024 — sending an input capped at 1280px avoids
    // wasting time PNG-encoding 12MP phone photos, while the resulting alpha matte is still
    // upsampled cleanly back onto the FULL-resolution original image!
    const maxAiDim = 1280;
    let aiBlob: Blob;
    if (Math.max(w, h) > maxAiDim) {
      const scale = maxAiDim / Math.max(w, h);
      workCanvas = document.createElement('canvas');
      workCanvas.width = Math.max(1, Math.round(w * scale));
      workCanvas.height = Math.max(1, Math.round(h * scale));
      const wCtx = workCanvas.getContext('2d');
      if (!wCtx) return false;
      wCtx.imageSmoothingEnabled = true;
      wCtx.imageSmoothingQuality = 'high';
      wCtx.drawImage(sourceCanvas, 0, 0, workCanvas.width, workCanvas.height);
      aiBlob = await canvasToBlobAsync(workCanvas, 'image/png', 1);
    } else {
      aiBlob = await canvasToBlobAsync(sourceCanvas, 'image/png', 1);
    }

    let maskResult: { alpha: Uint8Array; width: number; height: number };
    try {
      maskResult = await runWorkerSegmentation(aiBlob, model, options.onProgress);
    } catch (workerErr) {
      console.warn('Cutout worker failed, retrying direct neural engine:', workerErr);
      options.onProgress?.(35, 'Switching to direct neural cutout engine...');
      maskResult = await runDirectNeuralSegmentation(aiBlob, model, options.onProgress);
    }

    // Cache the raw mask so backdrop/feather tweaks run in <60ms
    lastAiMatteCache = {
      cacheKey,
      alpha: maskResult.alpha,
      width: maskResult.width,
      height: maskResult.height,
    };

    options.onProgress?.(90, 'Refining edges & removing color halo...');
    await applyAlphaMatteToOriginal(
      data,
      w,
      h,
      maskResult.alpha,
      maskResult.width,
      maskResult.height,
      Math.max(0, Math.min(30, options.feather ?? 0))
    );
    return true;
  } catch (err) {
    console.warn('Neural AI cutout unavailable, falling back to Studio Flood-Fill:', err);
    return false;
  } finally {
    if (workCanvas) releaseCanvas(workCanvas);
  }
}

export async function processRemoveImageBackground(
  file: File,
  options: RemoveBackgroundOptions
): Promise<RemoveBackgroundResult> {
  options.onProgress?.(6, 'Loading image...');
  const img = await loadImageFromFile(file);
  const safeBg = clampCanvasDimensions(img.width, img.height);
  const w = safeBg.width;
  const h = safeBg.height;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas context not available.');

  let bgCanvas: HTMLCanvasElement | null = null;
  try {
    ctx.drawImage(img, 0, 0, w, h);
    await yieldToMain();
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const requestedAlgo: RemoveBgAlgorithm = options.algorithm || 'ai-subject';
    let engineUsed: RemoveBackgroundResult['engineUsed'] = requestedAlgo;

    if (requestedAlgo === 'ai-subject') {
      const aiOk = await runAiSubjectCutout(file, canvas, data, w, h, options);
      if (!aiOk) {
        options.onProgress?.(40, 'Using offline Studio Edge Cutout...');
        await runStudioFloodFillCutout(data, w, h, options);
        engineUsed = 'flood-fill-fallback';
      }
    } else if (requestedAlgo === 'flood-fill') {
      await runStudioFloodFillCutout(data, w, h, options);
      engineUsed = 'flood-fill';
    } else {
      await runGlobalChromaCutout(data, w, h, options);
      engineUsed = 'global';
    }

    ctx.putImageData(imgData, 0, 0);

    options.onProgress?.(95, 'Exporting clean cutout image...');
    const outFormat = options.format || 'image/png';
    const replacementBg = options.replacementBg || 'transparent';
    let finalCanvas = canvas;

    if (replacementBg !== 'transparent' || outFormat === 'image/jpeg') {
      bgCanvas = document.createElement('canvas');
      bgCanvas.width = w;
      bgCanvas.height = h;
      const bCtx = bgCanvas.getContext('2d');
      if (bCtx) {
        bCtx.fillStyle = replacementBg !== 'transparent' ? replacementBg : '#ffffff';
        bCtx.fillRect(0, 0, w, h);
        bCtx.drawImage(canvas, 0, 0);
        finalCanvas = bgCanvas;
      }
    }

    const blob = await canvasToBlobAsync(
      finalCanvas,
      outFormat,
      Math.max(0.1, Math.min(1, options.quality ?? 0.96))
    );
    return { blob, width: w, height: h, engineUsed };
  } finally {
    if (bgCanvas) releaseCanvas(bgCanvas);
    releaseCanvas(canvas);
  }
}
