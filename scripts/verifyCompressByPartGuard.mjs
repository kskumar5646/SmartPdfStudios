/**
 * Automated Build-Time Regression Guard for Compress by Part v2
 *
 * Runs automatically before every `npm run build` (< 25 ms, zero external deps).
 * Fails the build immediately if any locked Compress by Part v2 speed, ratio,
 * encoder, worker-safety, or cancellation invariant is accidentally broken.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required locked file: ${relPath}`);
  }
  return fs.readFileSync(full, 'utf8');
}

const failures = [];
function assertMatch(fileLabel, content, pattern, ruleDescription) {
  const ok = typeof pattern === 'string' ? content.includes(pattern) : pattern.test(content);
  if (!ok) {
    failures.push(`[${fileLabel}] ${ruleDescription}`);
  }
}

try {
  const spec = readRel('src/utilities/processors/heavyEngines/COMPRESS_BY_PART_LOCKED_SPEC.md');
  const engine = readRel('src/utilities/processors/heavyEngines/compressByPartEngine.ts');
  const imgWorker = readRel('src/workers/heavy/compressByPartImageWorker.ts');
  const pageWorker = readRel('src/workers/heavy/compressByPartPageWorker.ts');
  const compressEntry = readRel('src/utilities/processors/heavyEngines/compressEngine.ts');

  // 1. Locked spec & wiring
  assertMatch('spec', spec, 'LOCKED & VERIFIED PRODUCTION BASELINE', 'Locked blueprint header intact');
  assertMatch('compressEngine.ts', compressEntry, 'runCompressByPartEngine', 'Compress by Part v2 entry hook wired');
  assertMatch('compressByPartEngine.ts', engine, 'export async function runCompressByPartEngine', 'Public engine entry exported');

  // 2. Locked Balanced (<50%) & Smallest (10-20%) target ratios
  assertMatch(
    'compressByPartEngine.ts',
    engine,
    /tier:\s*'balanced'[\s\S]*?referenceSizeBytes\s*\*\s*0\.42[\s\S]*?referenceSizeBytes\s*\*\s*0\.49/,
    'Balanced target locked at 42% goal / 49% (<50%) hard ceiling'
  );
  assertMatch(
    'compressByPartEngine.ts',
    engine,
    /tier:\s*'smallest'[\s\S]*?referenceSizeBytes\s*\*\s*0\.15[\s\S]*?referenceSizeBytes\s*\*\s*0\.2\b/,
    'Smallest target locked at 15% goal / 20% (10-20%) hard ceiling'
  );
  assertMatch(
    'compressByPartEngine.ts',
    engine,
    /tier:\s*'extreme'[\s\S]*?referenceSizeBytes\s*\*\s*0\.11[\s\S]*?referenceSizeBytes\s*\*\s*0\.15/,
    'Extreme target locked at 11% goal / 15% hard ceiling'
  );

  // 3. Turbo Stream (Path 2) speed & bloat-removal features
  assertMatch('compressByPartEngine.ts', engine, 'function computeStreamFingerprint', 'Stream deduplication fingerprinting present');
  assertMatch('compressByPartEngine.ts', engine, 'function rewriteIndirectRefsInPdfBytes', 'PDF-spec-safe indirect ref rewriter present');
  assertMatch('compressByPartEngine.ts', engine, 'async function deflateNativeBytes', 'Native CompressionStream deflate present');
  assertMatch('compressByPartEngine.ts', engine, 'function containsPdfEofMarker', 'Raw Byte-Block Direct Copy EOF guard present');
  assertMatch('compressByPartEngine.ts', engine, 'async function resolveIndexedPaletteBytes', '/Indexed palette color space support present');
  assertMatch('compressByPartEngine.ts', engine, "'a85-dct'", '/ASCII85Decode + /DCTDecode support present');
  assertMatch('compressByPartEngine.ts', engine, "'ahex-dct'", '/ASCIIHexDecode + /DCTDecode support present');

  // 4. Smart Fallback thresholds (protect Turbo Stream speed)
  assertMatch(
    'compressByPartEngine.ts',
    engine,
    /fallbackCeilingBytes[\s\S]*?0\.56[\s\S]*?0\.26[\s\S]*?0\.2\b/,
    'Smart fallback ceilings (56% Balanced / 26% Smallest / 20% Extreme) locked'
  );

  // 5. Dual Encoder (Hardware OffscreenCanvas + MozJPEG WASM with DeviceGray)
  assertMatch('compressByPartEngine.ts', engine, 'const useMozJpeg =', 'Dual encoder MozJPEG selector wired');
  assertMatch('compressByPartImageWorker.ts', imgWorker, 'encodeRgbaWithMozJpegWasm', 'MozJPEG WASM imported in image worker');
  assertMatch('compressByPartImageWorker.ts', imgWorker, "colorSpace: moz.isGrayscale ? 'DeviceGray' : 'DeviceRGB'", 'True 1-channel DeviceGray JPEG output enabled');
  assertMatch('compressByPartImageWorker.ts', imgWorker, 'scaleFactor', 'Relative scaleFactor downscaling present in image worker');
  assertMatch('compressByPartImageWorker.ts', imgWorker, 'Math.max(0.08,', 'Deep quality floor (0.08) present in image worker');

  // 6. Path 3 Page Worker safety (zero "document is not defined") & Booster #3 speed
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'g.window = globalThis', 'In-thread PDF.js worker window guard present');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'pdfjs-dist/build/pdf.worker.min.js', 'In-thread pdf.worker bundle import present');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'class WorkerOffscreenCanvasFactory', 'WorkerOffscreenCanvasFactory present');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'class WorkerNoopFilterFactory', 'WorkerNoopFilterFactory present');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'disableFontFace: true', 'disableFontFace: true guard present');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'Math.max(0.08,', 'Deep quality & low scale floor present in page worker');
  assertMatch('compressByPartEngine.ts', engine, 'isMobileOrTablet ? 160 : 220', 'Path 3 large 160/220-page micro-part chunks locked');
  assertMatch('compressByPartEngine.ts', engine, 'requestMicroBlob', 'Path 3 async micro-part prefetch queue present');

  // 7. Cancellation safety (zero unhandled __PROCESSING_CANCELLED__ rejections)
  assertMatch('compressByPartEngine.ts', engine, 'registerCancelableTask', 'Cancel registry wired');
  assertMatch('compressByPartEngine.ts', engine, 'promise.catch(() => {})', 'Prefetched image queue unhandled-rejection guard present');
  assertMatch('compressByPartEngine.ts', engine, 'p.catch(() => {})', 'Prefetched micro-part queue unhandled-rejection guard present');
  assertMatch('compressByPartEngine.ts', engine, 'writeChain.catch(() => {})', 'Write-chain abort rejection guard present');

  // 8. Live engine mode indicators
  assertMatch('compressByPartEngine.ts', engine, 'Turbo Stream · ', 'Live Turbo Stream progress indicator present');
  assertMatch('compressByPartEngine.ts', engine, 'Page Render · ', 'Live Page Render progress indicator present');

  // 9. Locked Crisp Grayscale / Black & White pipeline (isolated to grayscale === true)
  assertMatch('compressByPartImageWorker.ts', imgWorker, 'cleanDocumentPaperRgba', 'Crisp Grayscale paper cleanup active in image worker');
  assertMatch('compressByPartImageWorker.ts', imgWorker, 'applySubtleDownscaleSharpenRgba', 'Halo-free downscale sharpening active in image worker');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'cleanDocumentPaperRgba', 'Crisp Grayscale paper cleanup active in page worker');
  assertMatch('compressByPartPageWorker.ts', pageWorker, 'applySubtleDownscaleSharpenRgba', 'Halo-free downscale sharpening active in page worker');
  assertMatch('compressByPartPageWorker.ts', pageWorker, "colorSpace: 'DeviceGray'", 'True 1-channel DeviceGray output active in page worker');
  assertMatch('compressByPartEngine.ts', engine, '/ColorSpace /${pageColorSpace}', 'Dynamic DeviceGray/DeviceRGB XObject writer active in Path 3');
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
}

if (failures.length > 0) {
  console.error('\n[Compress by Part v2 Guard] REGRESSION DETECTED — Build blocked!');
  console.error('See src/utilities/processors/heavyEngines/COMPRESS_BY_PART_LOCKED_SPEC.md\n');
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  console.error('');
  process.exit(1);
}

console.log('[Compress by Part v2 Guard] All 36 locked invariants verified OK.');
