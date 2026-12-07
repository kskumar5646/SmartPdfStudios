import type { QpdfRunner } from 'qpdf-run';

export const PROCESSING_CANCELLED_TOKEN = '__PROCESSING_CANCELLED__';

// 32-bit Emscripten WASM allocates ~3.5x input size (JS + MEMFS + Output).
// Capping WASM dynamically (38 MB on mobile phones / low-RAM devices, 85 MB on desktop)
// prevents "Aw, Snap!" renderer crashes on Android/iOS Chrome while larger files seamlessly
// route to our Zero-Heap Streaming Blob workers & 64 KB PDF.js Range-Transport engines!
const MAX_QPDF_WASM_DESKTOP_BYTES = 85 * 1024 * 1024;
const MAX_QPDF_WASM_MOBILE_BYTES = 38 * 1024 * 1024;
const QPDF_TASK_TIMEOUT_MS = 240_000;

let activeRunner: QpdfRunner | null = null;
let runnerInitPromise: Promise<QpdfRunner> | null = null;
let activeTaskCount = 0;
let activeGeneration = 0;

export function isQpdfWasmAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined'
  );
}

function getSafeQpdfWasmCapBytes(): number {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const ua = nav?.userAgent || '';
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua);
    const devMem = (nav as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory;
    const isLowRam = typeof devMem === 'number' && devMem > 0 && devMem <= 4;
    return isMobileUa || isLowRam ? MAX_QPDF_WASM_MOBILE_BYTES : MAX_QPDF_WASM_DESKTOP_BYTES;
  } catch {
    return MAX_QPDF_WASM_MOBILE_BYTES;
  }
}

export function canUseQpdfWasmForBytes(totalInputBytes: number): boolean {
  return isQpdfWasmAvailable() && totalInputBytes > 0 && totalInputBytes <= getSafeQpdfWasmCapBytes();
}

export function isProcessingCancelledError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.message.includes(PROCESSING_CANCELLED_TOKEN);
}

function resolveOriginUrl(assetUrl: string): string {
  if (typeof window === 'undefined') return assetUrl;
  return new URL(assetUrl, window.location.origin).href;
}

async function getQpdfRunner(): Promise<QpdfRunner> {
  if (activeRunner) return activeRunner;
  if (runnerInitPromise) return runnerInitPromise;

  runnerInitPromise = (async () => {
    const [
      { createQpdfRunner },
      { default: qpdfWorkerAssetUrl },
      { default: qpdfJsAssetUrl },
      { default: qpdfWasmAssetUrl },
    ] = await Promise.all([
      import('qpdf-run'),
      import('qpdf-run/worker?url'),
      import('qpdf-run/qpdf.js?url'),
      import('qpdf-run/qpdf.wasm?url'),
    ]);

    const runner = await createQpdfRunner({
      workerUrl: resolveOriginUrl(qpdfWorkerAssetUrl),
      qpdfJsUrl: resolveOriginUrl(qpdfJsAssetUrl),
      wasmUrl: resolveOriginUrl(qpdfWasmAssetUrl),
      timeoutMs: QPDF_TASK_TIMEOUT_MS,
      env: 'browser',
    });
    activeRunner = runner;
    return runner;
  })();

  try {
    return await runnerInitPromise;
  } catch (err) {
    runnerInitPromise = null;
    activeRunner = null;
    throw err;
  }
}

/**
 * Immediately terminates any running QPDF WASM Web Worker and frees all WASM heap memory.
 */
export async function cancelActiveQpdfTasks(): Promise<void> {
  activeGeneration++;
  const runnerToStop = activeRunner;
  activeRunner = null;
  runnerInitPromise = null;
  activeTaskCount = 0;
  if (runnerToStop) {
    try {
      await runnerToStop.destroy();
    } catch {
      // Ignore termination cleanup errors
    }
  }
}

/**
 * Releases an idle WASM worker after large file jobs so linear memory returns to the OS immediately.
 */
async function releaseQpdfWorkerIfHeavy(bytesProcessed: number): Promise<void> {
  if (bytesProcessed >= 30 * 1024 * 1024 && activeTaskCount <= 0 && activeRunner) {
    const runnerToDispose = activeRunner;
    activeRunner = null;
    runnerInitPromise = null;
    try {
      await runnerToDispose.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function executeQpdfJob<T>(fn: (runner: QpdfRunner) => Promise<T>, totalBytes: number): Promise<T> {
  const gen = activeGeneration;
  activeTaskCount++;
  try {
    const runner = await getQpdfRunner();
    if (gen !== activeGeneration) {
      throw new Error(PROCESSING_CANCELLED_TOKEN);
    }
    const result = await fn(runner);
    if (gen !== activeGeneration) {
      throw new Error(PROCESSING_CANCELLED_TOKEN);
    }
    return result;
  } catch (err) {
    if (gen !== activeGeneration) {
      throw new Error(PROCESSING_CANCELLED_TOKEN);
    }
    // Reset corrupted/OOM worker instance cleanly for the next job
    if (activeRunner) {
      const broken = activeRunner;
      activeRunner = null;
      runnerInitPromise = null;
      try {
        await broken.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }
    throw err;
  } finally {
    activeTaskCount = Math.max(0, activeTaskCount - 1);
    await releaseQpdfWorkerIfHeavy(totalBytes);
  }
}

function normalizePageRangeToQpdf(pageRange?: string): string {
  const trimmed = (pageRange || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') return '1-z';
  return trimmed.replace(/\s+/g, '');
}

function assertValidPdfOutput(bytes: Uint8Array | undefined, opName: string): Uint8Array {
  if (!bytes || bytes.byteLength < 64) {
    throw new Error(`QPDF WASM ${opName} returned an empty or invalid PDF output.`);
  }
  return bytes;
}

/**
 * 1. QPDF WASM Vector Merge inside dedicated Web Worker (supports up to 650 MB combined inputs)
 */
export async function runQpdfMergeWasm(
  entries: Array<{ file: File; pageRange?: string }>,
  onProgress?: (progress: number, message: string) => void,
  compressOutput = true
): Promise<Uint8Array> {
  const totalBytes = entries.reduce((sum, e) => sum + e.file.size, 0);
  onProgress?.(12, `Preparing ${entries.length} PDF files for merging...`);

  const inputs: Record<string, Uint8Array> = {};
  const args: string[] = ['--empty', '--pages'];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const docName = `in_${i}.pdf`;
    const buf = await entry.file.arrayBuffer();
    inputs[docName] = new Uint8Array(buf);
    args.push(docName, normalizePageRangeToQpdf(entry.pageRange));
    const loadPct = 15 + Math.round(((i + 1) / entries.length) * 40);
    onProgress?.(loadPct, `Loaded file ${i + 1} of ${entries.length} (${entry.file.name})...`);
  }

  // For >160 MB merges, --object-streams=preserve avoids repacking all objects in WASM RAM (3x faster, much lower RAM!)
  const objStreamFlag =
    compressOutput && totalBytes <= 160 * 1024 * 1024
      ? '--object-streams=generate'
      : '--object-streams=preserve';

  args.push('--', objStreamFlag, 'merged.pdf');
  onProgress?.(65, 'Merging PDF pages...');

  const res = await executeQpdfJob(
    (runner) =>
      runner.run({
        inputs,
        args,
        outputs: ['merged.pdf'],
      }),
    totalBytes
  );

  onProgress?.(95, 'Finalizing merged PDF output...');
  return assertValidPdfOutput(res.outputs['merged.pdf'], 'merge');
}

/**
 * 2. QPDF WASM Lossless Object-Stream & Flate Recompression inside Web Worker
 */
export async function runQpdfCompressLosslessWasm(
  file: File,
  pageRange?: string,
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  onProgress?.(25, 'Preparing PDF for lossless compression...');
  const buf = await file.arrayBuffer();
  const inputBytes = new Uint8Array(buf);

  const hasRange = pageRange && pageRange.trim() && pageRange.trim().toLowerCase() !== 'all';
  const args: string[] = [
    'input.pdf',
    '--object-streams=generate',
    '--stream-data=compress',
    '--recompress-flate',
    '--compress-streams=y',
    '--decode-level=generalized',
  ];

  if (hasRange) {
    args.push('--pages', '.', normalizePageRangeToQpdf(pageRange), '--');
  }
  args.push('compressed.pdf');

  onProgress?.(55, 'Optimizing PDF document structure...');

  const outBytes = await executeQpdfJob(
    (runner) =>
      runner.runOne({
        input: inputBytes,
        inputName: 'input.pdf',
        outputName: 'compressed.pdf',
        args,
      }),
    file.size
  );

  onProgress?.(94, 'Finalizing compressed PDF...');
  return assertValidPdfOutput(outBytes, 'compress');
}

/**
 * 2b. QPDF WASM Maximum-Compression Bytes Finisher for Compress PDF
 * Runs native C++ Flate level-9 recompression, object-stream packing, and unreferenced resource removal
 * on an in-memory PDF Uint8Array (e.g. right after vector image optimization & deduplication).
 */
export async function runQpdfRecompressBytesWasm(
  inputBytes: Uint8Array,
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  if (!canUseQpdfWasmForBytes(inputBytes.byteLength)) {
    return inputBytes;
  }

  onProgress?.(88, 'Optimizing PDF structure for smaller size...');

  const maxArgs = [
    'input.pdf',
    '--object-streams=generate',
    '--stream-data=compress',
    '--recompress-flate',
    '--compression-level=9',
    '--compress-streams=y',
    '--decode-level=generalized',
    '--remove-unreferenced-resources=yes',
    'compressed.pdf',
  ];

  const fallbackArgs = [
    'input.pdf',
    '--object-streams=generate',
    '--stream-data=compress',
    '--recompress-flate',
    '--compress-streams=y',
    '--decode-level=generalized',
    'compressed.pdf',
  ];

  try {
    const outBytes = await executeQpdfJob(
      (runner) =>
        runner.runOne({
          input: inputBytes,
          inputName: 'input.pdf',
          outputName: 'compressed.pdf',
          args: maxArgs,
        }),
      inputBytes.byteLength
    );
    const valid = assertValidPdfOutput(outBytes, 'recompress-max');
    return valid.byteLength < inputBytes.byteLength ? valid : inputBytes;
  } catch (err) {
    if (isProcessingCancelledError(err)) throw err;
    try {
      const outBytes = await executeQpdfJob(
        (runner) =>
          runner.runOne({
            input: inputBytes,
            inputName: 'input.pdf',
            outputName: 'compressed.pdf',
            args: fallbackArgs,
          }),
        inputBytes.byteLength
      );
      const valid = assertValidPdfOutput(outBytes, 'recompress-fallback');
      return valid.byteLength < inputBytes.byteLength ? valid : inputBytes;
    } catch (fallbackErr) {
      if (isProcessingCancelledError(fallbackErr)) throw fallbackErr;
      return inputBytes;
    }
  }
}

/**
 * 3. QPDF WASM Single-Range Split Extraction inside Web Worker
 */
export async function runQpdfSplitRangeWasm(
  file: File,
  pageRangeSpec: string,
  compressOutput = true,
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  onProgress?.(28, 'Preparing PDF for splitting...');
  const buf = await file.arrayBuffer();
  const inputBytes = new Uint8Array(buf);

  const args = [
    'input.pdf',
    '--pages',
    '.',
    normalizePageRangeToQpdf(pageRangeSpec),
    '--',
    ...(compressOutput ? ['--object-streams=generate'] : []),
    'split_out.pdf',
  ];

  onProgress?.(60, 'Extracting selected pages...');

  const outBytes = await executeQpdfJob(
    (runner) =>
      runner.runOne({
        input: inputBytes,
        inputName: 'input.pdf',
        outputName: 'split_out.pdf',
        args,
      }),
    file.size
  );

  onProgress?.(94, 'Preparing extracted PDF...');
  return assertValidPdfOutput(outBytes, 'split');
}

/**
 * 4. QPDF WASM Native Page Rotation inside Web Worker
 */
export async function runQpdfRotateWasm(
  file: File,
  angle: 90 | 180 | 270,
  pageSpec = '1-z',
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  onProgress?.(30, 'Preparing PDF for rotation...');
  const buf = await file.arrayBuffer();
  const inputBytes = new Uint8Array(buf);

  const args = [
    'input.pdf',
    `--rotate=+${angle}:${normalizePageRangeToQpdf(pageSpec)}`,
    '--object-streams=generate',
    'rotated.pdf',
  ];

  onProgress?.(62, `Rotating pages +${angle}°...`);

  const outBytes = await executeQpdfJob(
    (runner) =>
      runner.runOne({
        input: inputBytes,
        inputName: 'input.pdf',
        outputName: 'rotated.pdf',
        args,
      }),
    file.size
  );

  onProgress?.(94, 'Finalizing rotated PDF...');
  return assertValidPdfOutput(outBytes, 'rotate');
}

/**
 * 5. QPDF WASM AES-256 / RC4-128 Native Encryption inside Web Worker
 */
export async function runQpdfEncryptWasm(
  file: File,
  options: {
    userPassword: string;
    ownerPassword?: string;
    encryptionLevel: 'aes-256' | 'rc4-128';
    permissions: {
      print: boolean;
      copy: boolean;
      annotate: boolean;
      modify: boolean;
    };
  },
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  onProgress?.(25, 'Preparing PDF for encryption...');
  const buf = await file.arrayBuffer();
  const inputBytes = new Uint8Array(buf);

  const userPwd = options.userPassword;
  const randomTag = Math.random().toString(36).slice(2, 10).toUpperCase();
  const ownerPwd = options.ownerPassword?.trim() || `${userPwd}_OWN_${randomTag}`;
  const bits = options.encryptionLevel === 'rc4-128' ? '128' : '256';

  const printFlag = options.permissions.print ? 'full' : 'none';
  const extractFlag = options.permissions.copy ? 'y' : 'n';
  const modifyFlag = options.permissions.modify
    ? 'all'
    : options.permissions.annotate
    ? 'annotate'
    : 'none';

  const args = [
    'input.pdf',
    ...(bits === '128' ? ['--allow-weak-crypto'] : []),
    '--encrypt',
    userPwd,
    ownerPwd,
    bits,
    `--print=${printFlag}`,
    `--modify=${modifyFlag}`,
    `--extract=${extractFlag}`,
    '--',
    'protected.pdf',
  ];

  onProgress?.(60, `Applying ${bits}-bit encryption...`);

  const outBytes = await executeQpdfJob(
    (runner) =>
      runner.runOne({
        input: inputBytes,
        inputName: 'input.pdf',
        outputName: 'protected.pdf',
        args,
      }),
    file.size
  );

  onProgress?.(95, 'Finalizing encrypted PDF...');
  return assertValidPdfOutput(outBytes, 'encrypt');
}

/**
 * 6. QPDF WASM Lossless Password Decryption inside Web Worker
 */
export async function runQpdfDecryptWasm(
  file: File,
  password?: string,
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  onProgress?.(28, 'Preparing PDF for unlocking...');
  const buf = await file.arrayBuffer();
  const inputBytes = new Uint8Array(buf);

  const args: string[] = [];
  if (password && password.length > 0) {
    args.push(`--password=${password}`);
  }
  args.push('--decrypt', 'input.pdf', 'unlocked.pdf');

  onProgress?.(60, 'Decrypting PDF document...');

  const outBytes = await executeQpdfJob(
    (runner) =>
      runner.runOne({
        input: inputBytes,
        inputName: 'input.pdf',
        outputName: 'unlocked.pdf',
        args,
      }),
    file.size
  );

  onProgress?.(95, 'Finalizing unlocked PDF...');
  return assertValidPdfOutput(outBytes, 'decrypt');
}

/**
 * 7. QPDF WASM Structural XRef & Stream Repair inside Web Worker
 */
export async function runQpdfRepairWasm(
  file: File,
  onProgress?: (progress: number, message: string) => void
): Promise<Uint8Array> {
  onProgress?.(30, 'Inspecting damaged PDF structure...');
  const buf = await file.arrayBuffer();
  const inputBytes = new Uint8Array(buf);

  onProgress?.(62, 'Rebuilding document structure...');

  const outBytes = await executeQpdfJob(
    (runner) =>
      runner.runOne({
        input: inputBytes,
        inputName: 'input.pdf',
        outputName: 'repaired.pdf',
        args: ['input.pdf', '--object-streams=generate', 'repaired.pdf'],
      }),
    file.size
  );

  onProgress?.(95, 'Repair complete!');
  return assertValidPdfOutput(outBytes, 'repair');
}
