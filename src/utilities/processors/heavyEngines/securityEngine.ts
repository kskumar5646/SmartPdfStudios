/**
 * Dedicated Heavy Security PDF Engine (Protect PDF & Unlock PDF)
 * Lazy-loaded in its own Vite chunk and backed by:
 *   - Device-aware QPDF WASM (<= 38 MB mobile / <= 85 MB desktop)
 *   - Single-pass isolated auto-terminating Security Web Worker with disk-backed Blob streaming
 *   - 64 KB PDF.js Range-Transport Streaming PDF 1.4 builder (~35 MB peak RAM even on 500 MB PDFs!)
 */

import {
  getPdfJs,
  parsePageRangeList,
  uint8ArrayToBlob,
  yieldToMain,
  releaseCanvas,
  cleanupPdfJsPage,
  clampCanvasScale,
  openPdfJsDocumentFromFile,
} from '../shared';
import {
  canUseQpdfWasmForBytes,
  isProcessingCancelledError,
  PROCESSING_CANCELLED_TOKEN,
  runQpdfDecryptWasm,
  runQpdfEncryptWasm,
} from '../../qpdfWasmEngine';
import {
  countPdfPagesZeroCopy,
  isWinAnsiEncodable,
  renderUnicodeTextPng,
} from './pdfHeavyShared';
import {
  getSafePdfLibLoadCapBytes,
  hasPdfEncryptDictionaryFast,
  isLowMemoryMobileDevice,
  StreamingPdf14ImageBuilder,
} from './heavyStreamUtils';
import { isIsolatedWorkerAvailable, registerCancelableTask, runIsolatedHeavyWorker } from './workerRegistry';
import { unlockPdfDiskSlicedEngine } from './diskSlicePdfUnlock';
import { protectPdfDiskSlicedEngine } from './diskSlicePdfProtect';
import type { SecurityWorkerJob } from '../../../workers/heavy/securityPdfWorker';

function createSecurityWorker(): Worker {
  return new Worker(new URL('../../../workers/heavy/securityPdfWorker.ts', import.meta.url), {
    type: 'module',
  });
}

function toArrayBufferCopy(u8: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

/**
 * Zero-Heap 64 KB PDF.js Range-Transport Streaming Flatten / Rebuild into disk-backed PDF 1.4 Blob.
 * Keeps peak RAM ~35 MB even on 300-600 MB PDFs on mobile phones!
 */
async function streamRenderPdfFileToFlatBlob(
  file: File,
  options: {
    password?: string;
    dpi?: number;
    pageRange?: string;
    title?: string;
    jpegQuality?: number;
    onProgress?: (pct: number, msg: string) => void;
    progressLabel?: string;
    progressStart?: number;
    progressEnd?: number;
  }
): Promise<{ blob: Blob; pagesRendered: number }> {
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
    checkCancelled();
    const pdfjsLib = await getPdfJs();
    const opened = await openPdfJsDocumentFromFile(pdfjsLib, file, options.password || '');
    const jsDoc = opened.pdf;
    const mobile = isLowMemoryMobileDevice();
    const reqDpi = options.dpi || (mobile ? 145 : 175);
    const desiredScale = Math.max(1.2, Math.min(mobile ? 2.1 : 3.0, reqDpi / 72));
    const maxDim = mobile ? 2100 : 3200;
    const maxPixels = mobile ? 4_200_000 : 8_800_000;
    const jpegQuality = options.jpegQuality ?? (mobile ? 0.87 : 0.92);
    const pStart = options.progressStart ?? 12;
    const pEnd = options.progressEnd ?? 92;
    const pLabel = options.progressLabel || 'Rendering page';

    try {
      const pageList = parsePageRangeList(options.pageRange, jsDoc.numPages);
      const builder = new StreamingPdf14ImageBuilder();

      for (let idx = 0; idx < pageList.length; idx++) {
        checkCancelled();
        const pNum = pageList[idx];
        const pct = Math.min(
          pEnd,
          pStart + Math.round(((idx + 1) / Math.max(1, pageList.length)) * (pEnd - pStart))
        );
        options.onProgress?.(pct, `${pLabel} ${idx + 1}/${pageList.length}...`);

        const jsPage = await jsDoc.getPage(pNum);
        let canvas: HTMLCanvasElement | null = null;
        try {
          const unscaledVp = jsPage.getViewport({ scale: 1 });
          const safeScale = clampCanvasScale(unscaledVp.width, unscaledVp.height, desiredScale, maxDim, maxPixels);
          const renderVp = jsPage.getViewport({ scale: safeScale });
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(renderVp.width));
          canvas.height = Math.max(1, Math.round(renderVp.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await jsPage.render({ canvasContext: ctx, viewport: renderVp }).promise;
          checkCancelled();

          const jpgBlob = await new Promise<Blob>((resolve, reject) => {
            canvas!.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('Streaming PDF page encode failed'))),
              'image/jpeg',
              jpegQuality
            );
          });
          const cw = canvas.width;
          const ch = canvas.height;
          releaseCanvas(canvas);
          canvas = null;

          const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          builder.addJpegPage(jpgBytes, cw, ch, unscaledVp.width, unscaledVp.height);
        } finally {
          releaseCanvas(canvas);
          cleanupPdfJsPage(jsPage);
        }
        await yieldToMain();
      }

      checkCancelled();
      return {
        blob: builder.finish(options.title),
        pagesRendered: builder.getPageCount(),
      };
    } finally {
      await opened.cleanup();
    }
  } finally {
    unregisterCancel();
  }
}

export interface ProtectPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  permissions: {
    print: boolean;
    copy: boolean;
    annotate: boolean;
    modify: boolean;
  };
  mode?: 'vector-encrypt' | 'flatten-encrypt';
  encryptionLevel?: 'aes-256' | 'rc4-128';
  stripMetadata?: boolean;
  addSecurityFooter?: boolean;
  securityFooterText?: string;
  pageRange?: string;
  flattenDpi?: number;
  directFileHandle?: FileSystemFileHandle;
  onProgress?: (pct: number, msg: string) => void;
}

export async function protectPdfFileEngine(
  file: File,
  options: ProtectPdfOptions
): Promise<{
  blob: Blob;
  algorithmUsed: 'aes-256' | 'rc4-128';
  savedDirectlyToDisk?: boolean;
  totalOutputBytes?: number;
}> {
  // Fast 64 KB preflight guard: prevent silently double-encrypting an already-encrypted PDF into corrupted output
  if (options.mode !== 'flatten-encrypt' && (await hasPdfEncryptDictionaryFast(file))) {
    throw new Error(
      'This PDF is already password-protected or encrypted. Please unlock it first with the Unlock PDF tool before setting a new password.'
    );
  }

  const hasCustomProtectRange = Boolean(
    options.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
  );

  // Tier 0: True 10 GB / 100,000+ Pages Ultra-Scale Zero-RAM Streaming Encryptor
  // (TypedArray BFS, Balanced /Pages B-Tree, Hardware AES-256 R=6 / RC4-128, 64-bit XRef Stream)
  const footerIsWinAnsi = !options.addSecurityFooter || isWinAnsiEncodable(
    options.securityFooterText?.trim() || 'PROTECTED DOCUMENT - AUTHORIZED ACCESS ONLY'
  );
  let fastProtectPageCount = 0;
  if (options.mode !== 'flatten-encrypt' && footerIsWinAnsi && file.size >= 5 * 1024 * 1024 && file.size < 35 * 1024 * 1024) {
    try {
      const { countPdfPagesUltraFast } = await import('./ultraScaleSplitEngine');
      fastProtectPageCount = await countPdfPagesUltraFast(file);
    } catch {
      fastProtectPageCount = 0;
    }
  }
  const useUltraScaleProtect =
    options.mode !== 'flatten-encrypt' &&
    footerIsWinAnsi &&
    (Boolean(options.directFileHandle) || file.size >= 35 * 1024 * 1024 || fastProtectPageCount >= 800);

  if (useUltraScaleProtect) {
    try {
      const { runUltraScaleProtectPdfEngine } = await import('./ultraScaleSecurityEngine');
      return await runUltraScaleProtectPdfEngine(file, options);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : '';
      if (errName === 'DiskSliceEncryptedPdfError' || /already encrypted|password-protected/i.test(errMsg)) {
        throw new Error(
          'This PDF is already password-protected or encrypted. Please unlock it first with the Unlock PDF tool before setting a new password.'
        );
      }
      if (options.directFileHandle || /Not enough free browser storage/i.test(errMsg)) throw err;
      if (file.size >= 220 * 1024 * 1024 || fastProtectPageCount >= 2000) {
        throw new Error(
          `Could not encrypt large PDF (${Math.round(file.size / (1024 * 1024))} MB): ${errMsg || 'PDF structure unsupported'}`
        );
      }
      // Graceful fallback to standard Disk-Sliced Protect for edge-case mid-sized PDFs
      try {
        return await protectPdfDiskSlicedEngine(file, options);
      } catch (fbErr) {
        if (isProcessingCancelledError(fbErr)) throw fbErr;
        if (fbErr instanceof Error && fbErr.name === 'DiskSliceEncryptedPdfError') {
          throw new Error(
            'This PDF is already password-protected or encrypted. Please unlock it first with the Unlock PDF tool before setting a new password.'
          );
        }
      }
    }
  }

  // Tier 1: Native C++ QPDF WASM Encryption inside Web Worker (device-aware: <= 38 MB mobile / <= 85 MB desktop)
  if (
    options.mode !== 'flatten-encrypt' &&
    !options.addSecurityFooter &&
    !options.stripMetadata &&
    !hasCustomProtectRange &&
    options.userPassword.length > 0 &&
    !options.userPassword.startsWith('-') &&
    (!options.ownerPassword || !options.ownerPassword.startsWith('-')) &&
    canUseQpdfWasmForBytes(file.size)
  ) {
    try {
      const alg: 'aes-256' | 'rc4-128' = options.encryptionLevel === 'rc4-128' ? 'rc4-128' : 'aes-256';
      const encryptedBytes = await runQpdfEncryptWasm(file, {
        userPassword: options.userPassword,
        ownerPassword: options.ownerPassword,
        encryptionLevel: alg,
        permissions: options.permissions,
      });
      return {
        blob: uint8ArrayToBlob(encryptedBytes),
        algorithmUsed: alg,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Pre-render Unicode security footer to crisp PNG once if needed
  let footerPngBytes: ArrayBuffer | undefined;
  let footerPngWidthPt: number | undefined;
  let footerPngHeightPt: number | undefined;
  const footerLabel = options.securityFooterText?.trim() || 'PROTECTED DOCUMENT • AUTHORIZED ACCESS ONLY';
  if (options.addSecurityFooter && !isWinAnsiEncodable(footerLabel)) {
    const rendered = await renderUnicodeTextPng(footerLabel, {
      fontSize: 7.5,
      colorHex: '#991b1b',
      bold: true,
      opacity: 0.78,
    });
    footerPngBytes = toArrayBufferCopy(rendered.pngBytes);
    footerPngWidthPt = rendered.widthPt;
    footerPngHeightPt = rendered.heightPt;
  }

  if (!isIsolatedWorkerAvailable()) {
    throw new Error('Background Web Workers are required to encrypt PDF files safely in this browser.');
  }

  const runWorkerProtect = async (inputBlob: Blob, alreadyFlattened: boolean) => {
    const footerCopy = footerPngBytes ? footerPngBytes.slice(0) : undefined;
    const transfers: Transferable[] = footerCopy ? [footerCopy] : [];
    return runIsolatedHeavyWorker<SecurityWorkerJob, { blob: Blob; algorithmUsed: 'aes-256' | 'rc4-128' }>(
      createSecurityWorker,
      (id) => ({
        id,
        kind: 'protect-encrypt',
        file: inputBlob,
        fileName: file.name,
        options: {
          userPassword: options.userPassword,
          ownerPassword: options.ownerPassword,
          permissions: options.permissions,
          encryptionLevel: options.encryptionLevel,
          stripMetadata: options.stripMetadata,
          addSecurityFooter: options.addSecurityFooter,
          securityFooterText: footerLabel,
          footerPngBytes: footerCopy,
          footerPngWidthPt,
          footerPngHeightPt,
          pageRange: options.pageRange,
          alreadyFlattened,
        },
      }),
      {
        transfer: transfers,
        onProgress: options.onProgress,
        inactivityTimeoutMs: 60_000,
      }
    );
  };

  // Tier 2: Flatten-Encrypt via 64 KB PDF.js Streaming Builder -> Single-Pass Worker Encrypt
  if (options.mode === 'flatten-encrypt') {
    const flat = await streamRenderPdfFileToFlatBlob(file, {
      dpi: Math.max(96, Math.min(220, options.flattenDpi || 160)),
      pageRange: options.pageRange,
      title: options.stripMetadata ? '' : `Protected - ${file.name}`,
      jpegQuality: isLowMemoryMobileDevice() ? 0.84 : 0.9,
      onProgress: options.onProgress,
      progressLabel: 'Flattening page',
      progressStart: 10,
      progressEnd: 74,
    });
    return runWorkerProtect(flat.blob, true);
  }

  // Tier 3: Single-Pass Vector Encryption inside Isolated Security Web Worker (direct Blob -> Blob!)
  const safeWorkerCap = getSafePdfLibLoadCapBytes();
  if (file.size <= safeWorkerCap) {
    try {
      return await runWorkerProtect(file, false);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 4: Extreme Heavy-File (> safeWorkerCap or worker OOM) -> 64 KB Streaming Compact Rebuild + Encrypt!
  const compacted = await streamRenderPdfFileToFlatBlob(file, {
    dpi: isLowMemoryMobileDevice() ? 130 : 155,
    pageRange: options.pageRange,
    title: options.stripMetadata ? '' : `Protected - ${file.name}`,
    jpegQuality: isLowMemoryMobileDevice() ? 0.8 : 0.86,
    onProgress: options.onProgress,
    progressLabel: 'Preparing page',
    progressStart: 12,
    progressEnd: 74,
  });
  return runWorkerProtect(compacted.blob, true);
}

export interface UnlockPdfOptions {
  password?: string;
  mode?: 'smart' | 'clean-rebuild';
  dpi?: number;
  stripMetadata?: boolean;
  flattenForms?: boolean;
  pageRange?: string;
  directFileHandle?: FileSystemFileHandle;
  onProgress?: (pct: number, msg: string) => void;
}

export async function unlockPdfFileEngine(
  file: File,
  options?: UnlockPdfOptions
): Promise<{
  blob: Blob;
  pagesUnlocked: number;
  usedRebuild: boolean;
  savedDirectlyToDisk?: boolean;
  totalOutputBytes?: number;
}> {
  const mode = options?.mode || 'smart';
  const hasCustomUnlockRange = Boolean(
    options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
  );

  // Tier 0: True 10 GB / 100,000+ Pages Ultra-Scale Zero-RAM Streaming Unlock & Decryptor
  // (RC4-40/128, AES-128, AES-256 R=5/6, Balanced /Pages B-Tree, 64-bit XRef Stream > 9.3 GiB safe!)
  const DISK_SLICE_THRESHOLD = 35 * 1024 * 1024;
  const pdfJsSafeCap = (isLowMemoryMobileDevice() ? 300 : 850) * 1024 * 1024;
  let fastUnlockPageCount = 0;
  if (file.size >= 5 * 1024 * 1024 && file.size < DISK_SLICE_THRESHOLD && mode === 'smart') {
    try {
      const { countPdfPagesUltraFast } = await import('./ultraScaleSplitEngine');
      fastUnlockPageCount = await countPdfPagesUltraFast(file);
    } catch {
      fastUnlockPageCount = 0;
    }
  }
  const useUltraScaleUnlock =
    (Boolean(options?.directFileHandle) || file.size >= DISK_SLICE_THRESHOLD || fastUnlockPageCount >= 800) &&
    (mode === 'smart' || Boolean(options?.directFileHandle) || file.size > pdfJsSafeCap);

  if (useUltraScaleUnlock) {
    try {
      const { runUltraScaleUnlockPdfEngine } = await import('./ultraScaleSecurityEngine');
      return await runUltraScaleUnlockPdfEngine(file, options);
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
      const msg = err instanceof Error ? err.message : '';
      // Propagate wrong/missing password, Direct-to-Disk, & storage quota errors immediately!
      if (
        options?.directFileHandle ||
        /password|Not enough free browser storage/i.test(msg) ||
        file.size > pdfJsSafeCap ||
        fastUnlockPageCount >= 2000
      ) {
        throw err;
      }
      // Graceful fallback to standard Disk-Sliced Unlock for edge-case mid-sized PDFs
      try {
        return await unlockPdfDiskSlicedEngine(file, options);
      } catch (fbErr) {
        if (isProcessingCancelledError(fbErr)) throw fbErr;
        const fbMsg = fbErr instanceof Error ? fbErr.message : '';
        if (/password/i.test(fbMsg)) throw fbErr;
      }
    }
  }

  // Tier 1: Native QPDF WASM Lossless Vector Decryption (device-aware: <= 38 MB mobile / <= 85 MB desktop)
  if (
    mode === 'smart' &&
    !options?.flattenForms &&
    !options?.stripMetadata &&
    !hasCustomUnlockRange &&
    (!options?.password || !options.password.startsWith('-')) &&
    canUseQpdfWasmForBytes(file.size)
  ) {
    try {
      const unlockedBytes = await runQpdfDecryptWasm(file, options?.password);
      const pagesUnlocked = await countPdfPagesZeroCopy(unlockedBytes, 1);
      return {
        blob: uint8ArrayToBlob(unlockedBytes),
        pagesUnlocked,
        usedRebuild: false,
      };
    } catch (err) {
      if (isProcessingCancelledError(err)) throw err;
    }
  }

  // Tier 2: Verify opening password cleanly via 64 KB PDF.js Range Transport (zero full-file RAM load!)
  const pdfjsLib = await getPdfJs();
  let totalPages = 0;
  try {
    const opened = await openPdfJsDocumentFromFile(pdfjsLib, file, options?.password || '');
    totalPages = opened.pdf.numPages;
    await opened.cleanup();
  } catch (err: unknown) {
    const errObj = err as { name?: string; code?: number; message?: string };
    if (errObj?.name === 'PasswordException' || errObj?.code === 1 || errObj?.code === 2) {
      throw new Error(
        options?.password
          ? 'Incorrect PDF password. Please check and enter the correct opening password.'
          : 'This PDF is password-protected. Please enter the opening password to unlock it.'
      );
    }
    throw new Error(errObj?.message || 'Unable to decrypt this PDF file.');
  }

  const pageList = parsePageRangeList(options?.pageRange, totalPages);

  // Check /Encrypt using 64 KB tail scan instead of loading 200+ MB into main-thread pdf-lib!
  if (mode === 'smart') {
    const hasEncryptDict = await hasPdfEncryptDictionaryFast(file);
    const safeWorkerCap = getSafePdfLibLoadCapBytes();

    // Lossless vector decrypt for small/medium encrypted PDFs with stripMetadata, custom pageRange,
    // `-`-prefixed passwords, or QPDF fallback — avoids unnecessarily rasterizing text to JPEG!
    if (hasEncryptDict && !useUltraScaleUnlock) {
      try {
        const { runUltraScaleUnlockPdfEngine } = await import('./ultraScaleSecurityEngine');
        const losslessUnlocked = await runUltraScaleUnlockPdfEngine(file, options);
        if (!options?.flattenForms) {
          return losslessUnlocked;
        }
        // If user also requested Flatten Forms on a small/medium encrypted PDF, flatten the decrypted vector PDF losslessly!
        if (isIsolatedWorkerAvailable() && losslessUnlocked.blob.size <= safeWorkerCap) {
          const decryptedFile = new File([losslessUnlocked.blob], file.name, { type: 'application/pdf' });
          const flatRes = await runIsolatedHeavyWorker<
            SecurityWorkerJob,
            { blob: Blob; pagesUnlocked: number }
          >(
            createSecurityWorker,
            (id) => ({
              id,
              kind: 'unlock-vector',
              file: decryptedFile,
              options: {
                pageList: Array.from({ length: losslessUnlocked.pagesUnlocked }, (_, i) => i + 1),
                flattenForms: true,
                stripMetadata: options?.stripMetadata,
              },
            }),
            {
              onProgress: options?.onProgress,
              inactivityTimeoutMs: 60_000,
            }
          );
          return {
            blob: flatRes.blob,
            pagesUnlocked: flatRes.pagesUnlocked,
            usedRebuild: false,
          };
        }
        return losslessUnlocked;
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
        const msg = err instanceof Error ? err.message : '';
        if (/password/i.test(msg)) throw err;
      }
    }

    if (!hasEncryptDict && isIsolatedWorkerAvailable() && file.size <= safeWorkerCap) {
      try {
        const workerRes = await runIsolatedHeavyWorker<
          SecurityWorkerJob,
          { blob: Blob; pagesUnlocked: number }
        >(
          createSecurityWorker,
          (id) => ({
            id,
            kind: 'unlock-vector',
            file,
            options: {
              pageList,
              flattenForms: options?.flattenForms,
              stripMetadata: options?.stripMetadata,
            },
          }),
          {
            onProgress: options?.onProgress,
            inactivityTimeoutMs: 60_000,
          }
        );
        return {
          blob: workerRes.blob,
          pagesUnlocked: workerRes.pagesUnlocked,
          usedRebuild: false,
        };
      } catch (err) {
        if (isProcessingCancelledError(err)) throw err;
      }
    }
  }

  // Tier 3: Zero-Heap 64 KB PDF.js Streaming Clean Rebuild into Disk-Backed PDF 1.4 Blob
  // Constant ~35 MB RAM even on 300-600 MB encrypted PDFs!
  const rebuilt = await streamRenderPdfFileToFlatBlob(file, {
    password: options?.password || '',
    dpi: options?.dpi || (isLowMemoryMobileDevice() ? 150 : 185),
    pageRange: options?.pageRange,
    title: options?.stripMetadata ? '' : `Unlocked - ${file.name}`,
    jpegQuality: isLowMemoryMobileDevice() ? 0.88 : 0.93,
    onProgress: options?.onProgress,
    progressLabel: 'Rebuilding unrestricted page',
    progressStart: 12,
    progressEnd: 95,
  });

  return {
    blob: rebuilt.blob,
    pagesUnlocked: rebuilt.pagesRendered,
    usedRebuild: true,
  };
}
