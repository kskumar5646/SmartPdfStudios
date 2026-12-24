/**
 * Normal Smart PDF Compressor (Clean 6-Pillar Quality-First Architecture)
 *
 * Dedicated engine exclusively for Normal Compressor (`smart-hybrid` and `raster-compress`
 * when NOT in Target Size, Lossless, Grayscale/Contrast, Compress by Part, or Ultra-Scale Direct).
 *
 * Implements the 6 core PDF optimization pillars without fixed % ratio targets:
 *  1) CTM drawn-size DPI resampling (144–150 DPI Balanced, >=128 DPI text-safe Smallest, 200+ Max Quality)
 *  2) RAW/PNG/Flate/JPX/ASCII85/ASCIIHex -> MozJPEG MS-SSIM (QT2) + true /DeviceGray + strict 1-bit Flate
 *  3) Safe lossless FlateDecode compression & deduplication of embedded font streams (100% Indic/script safe)
 *  4) Bloat & metadata stripping (/Metadata XML, Info strings, /PieceInfo, /SpiderInfo, /Thumb, optional /Annots)
 *  5) Exact-byte duplicate object deduplication (logos, watermarks, stamps, fonts, ICC profiles)
 *  6) 100% vector text preservation + Quality-First Knee-Point calibration + clean scanned-PDF self-check
 */

import {
  applySubtleDownscaleSharpenRgba,
  cleanDocumentPaperRgba,
  encodeRgbaWithMozJpegWasm,
  isLikelyNeutralDocumentPageRgba,
  isRgbaEffectivelyGrayscale,
  tryEncodePureText1BitFlateRgba,
} from './compressJpegWasm';

export type NormalSmartPreset = 'balanced' | 'smallest' | 'max-quality';

export interface NormalSmartVectorOutput {
  bytes: Uint8Array;
  blob?: Blob;
  totalPages: number;
  processedPages: number;
  optimizedImagesCount: number;
  deduplicatedStreamsCount: number;
  appliedQuality: number;
  hasVisibleVectorText?: boolean;
}

export interface NormalSmartDeps {
  getPdfLib: () => Promise<{
    PDFDocument: typeof import('pdf-lib').PDFDocument;
    PDFName: typeof import('pdf-lib').PDFName;
    PDFNumber: typeof import('pdf-lib').PDFNumber;
    PDFRawStream: typeof import('pdf-lib').PDFRawStream;
  }>;
  getPdfJs: () => Promise<any>;
  openPdfJsDocumentFromFile: (pdfjsLib: any, file: File) => Promise<{ pdf: any; cleanup: () => Promise<void> }>;
  parsePageRangeList: (range: string | undefined, totalPages: number) => number[];
  runVectorSmartPass: (params: {
    normalPreset: NormalSmartPreset;
    maxImageEdgePx: number;
    targetDpi: number;
    quality: number;
  }) => Promise<NormalSmartVectorOutput>;
  runDiskHeavyPass: (params: {
    diskMode: 'smart-hybrid' | 'raster-compress';
    diskQuality: number;
    diskDpi: number;
    diskSmallestTextPriority: boolean;
  }) => Promise<{
    blob: Blob;
    totalPages: number;
    processedPages: number;
    optimizedImagesCount: number;
    appliedQuality: number;
  } | null>;
  onProgress?: (progress: number, message: string) => void;
}

export interface NormalSmartParams {
  file: File;
  mode: 'smart-hybrid' | 'raster-compress';
  quality: number;
  dpi: number;
  stripMetadata: boolean;
  stripAnnotations: boolean;
  sharpenBoost: boolean;
  pageRange?: string;
  maxPageWidthPx?: number;
  vectorRamLimitBytes: number;
  diskHeavyMinBytes: number;
  deps: NormalSmartDeps;
}

export interface NormalSmartResult {
  bytes: Uint8Array;
  blob?: Blob;
  totalPages: number;
  processedPages: number;
  methodUsed: 'vector-image-optimized' | 'lossless' | 'recompressed';
  appliedDpi: number;
  appliedQuality: number;
  optimizedImagesCount?: number;
}

function resolvePreset(mode: 'smart-hybrid' | 'raster-compress', quality: number): NormalSmartPreset {
  if (mode === 'smart-hybrid' && quality >= 0.85) return 'max-quality';
  if (quality <= 0.6 || (mode === 'raster-compress' && quality <= 0.64)) return 'smallest';
  return 'balanced';
}

function presetDpiAndEdge(
  preset: NormalSmartPreset,
  userDpi: number,
  maxPageWidthPx?: number
): { targetDpi: number; maxEdge: number; baseQ: number; qLadder: number[]; kneeDrop: number; scanCheckRatio: number } {
  if (preset === 'max-quality') {
    const targetDpi = Math.max(196, Math.min(260, Math.round(userDpi || 200)));
    const maxEdge =
      maxPageWidthPx && maxPageWidthPx >= 600
        ? maxPageWidthPx
        : Math.max(2200, Math.min(3200, Math.round(targetDpi * 12.2)));
    return {
      targetDpi,
      maxEdge,
      baseQ: 0.78,
      qLadder: [0.8, 0.72, 0.64],
      kneeDrop: 0.12,
      scanCheckRatio: 0.7,
    };
  }
  if (preset === 'smallest') {
    // Keep text-safe readable floor (128–144 DPI on scans) so letters never turn into blurry 96 DPI mush
    const targetDpi = Math.max(128, Math.min(150, userDpi >= 120 ? Math.round(userDpi) : 136));
    const maxEdge =
      maxPageWidthPx && maxPageWidthPx >= 600
        ? maxPageWidthPx
        : Math.max(1560, Math.min(1900, Math.round(targetDpi * 12.2)));
    return {
      targetDpi,
      maxEdge,
      baseQ: 0.48,
      qLadder: [0.54, 0.46, 0.4, 0.34],
      kneeDrop: 0.08,
      scanCheckRatio: 0.28,
    };
  }
  // Balanced (iLovePDF / Smallpdf screen standard: 144–150 DPI crisp text & sharp photos)
  const targetDpi = Math.max(144, Math.min(172, userDpi >= 132 ? Math.round(userDpi) : 150));
  const maxEdge =
    maxPageWidthPx && maxPageWidthPx >= 600
      ? maxPageWidthPx
      : Math.max(1760, Math.min(2200, Math.round(targetDpi * 12.2)));
  return {
    targetDpi,
    maxEdge,
    baseQ: 0.62,
    qLadder: [0.68, 0.58, 0.5, 0.44],
    kneeDrop: 0.11,
    scanCheckRatio: 0.44,
  };
}

function selectSamplePageNumbers(pages: number[], maxSamples = 5): number[] {
  if (pages.length <= maxSamples) return pages.slice();
  const out = new Set<number>();
  for (let i = 0; i < maxSamples; i++) {
    const pos = Math.round(((i + 0.5) / maxSamples) * (pages.length - 1));
    out.add(pages[Math.max(0, Math.min(pages.length - 1, pos))]);
  }
  return Array.from(out).sort((a, b) => a - b);
}

/**
 * Clean calibrated PDF.js page-render pass strictly for SCANNED (non-vector-text) PDFs
 * where embedded streams couldn't be cleanly shrunk in-place.
 * Uses the exact same high-clarity recipe that makes Target Size crisp:
 *  - PDF.js `intent: 'print'` rendering at 128–200 DPI
 *  - Clean pure-white neutral paper background (`> 245`)
 *  - Knee-point MozJPEG MS-SSIM (QT2) calibration + true `/DeviceGray`
 *  - Strict bimodal lossless 1-bit `/FlateDecode` for pure B&W text pages
 *  - Halo-free edge sharpening
 */
async function runCleanScannedPagePass(
  params: NormalSmartParams,
  presetCfg: ReturnType<typeof presetDpiAndEdge>
): Promise<NormalSmartResult | null> {
  const { file, stripMetadata, stripAnnotations, sharpenBoost, pageRange, deps } = params;
  const { PDFDocument, PDFName, PDFNumber, PDFRawStream } = await deps.getPdfLib();
  const pdfjsLib = await deps.getPdfJs();
  const { pdf: pdfJsDoc, cleanup } = await deps.openPdfJsDocumentFromFile(pdfjsLib, file);

  try {
    const totalPages = pdfJsDoc.numPages;
    const targetPages =
      pageRange && pageRange.trim() && pageRange.trim().toLowerCase() !== 'all'
        ? deps.parsePageRangeList(pageRange, totalPages).filter((p) => p >= 1 && p <= totalPages)
        : Array.from({ length: totalPages }, (_, i) => i + 1);
    if (targetPages.length === 0) return null;

    const renderPageRgba = async (pageNum: number, dpi: number) => {
      const page = await pdfJsDoc.getPage(pageNum);
      try {
        const vpBase = page.getViewport({ scale: 1 });
        const rawScale = Math.max(0.5, Math.min(3.5, dpi / 72));
        const longestPt = Math.max(1, vpBase.width, vpBase.height);
        const capScale = Math.min(rawScale, presetCfg.maxEdge / longestPt);
        const vp = page.getViewport({ scale: capScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(16, Math.round(vp.width));
        canvas.height = Math.max(16, Math.round(vp.height));
        try {
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw new Error('Canvas 2D unavailable');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({
            canvasContext: ctx,
            viewport: vp,
            intent: 'print',
            ...(stripAnnotations ? { annotationMode: 0 } : {}),
          }).promise;
          const idata = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const isNeutral = isLikelyNeutralDocumentPageRgba(idata.data, canvas.width, canvas.height);
          const isGray = isRgbaEffectivelyGrayscale(idata.data, canvas.width, canvas.height);
          if (isNeutral) {
            cleanDocumentPaperRgba(idata.data, { cleanPaperBackground: true });
          }
          if (sharpenBoost && dpi <= 172) {
            applySubtleDownscaleSharpenRgba(idata.data, canvas.width, canvas.height, isNeutral ? 0.14 : 0.1);
          }
          return {
            rgba: idata.data,
            width: canvas.width,
            height: canvas.height,
            widthPt: vpBase.width,
            heightPt: vpBase.height,
            isGray,
          };
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        try {
          page.cleanup?.();
        } catch {
          // ignore
        }
      }
    };

    // Knee-point calibration across representative scanned pages
    deps.onProgress?.(46, `Calibrating clean ${presetCfg.targetDpi} DPI page quality...`);
    const samplePages = selectSamplePageNumbers(targetPages, 4);
    const sampleFrames: Array<{ rgba: Uint8ClampedArray; width: number; height: number; isGray: boolean }> = [];
    for (const pNum of samplePages) {
      const f = await renderPageRgba(pNum, presetCfg.targetDpi);
      sampleFrames.push({ rgba: f.rgba, width: f.width, height: f.height, isGray: f.isGray });
    }

    let chosenQ = presetCfg.qLadder[0];
    if (sampleFrames.length > 0) {
      let prevBytes = 0;
      for (let i = 0; i < presetCfg.qLadder.length; i++) {
        const qVal = presetCfg.qLadder[i];
        let sum = 0;
        for (const sf of sampleFrames) {
          const enc = await encodeRgbaWithMozJpegWasm(sf.rgba, sf.width, sf.height, {
            quality: qVal,
            grayscale: sf.isGray,
            crispChroma: false,
            fastMode: true,
          });
          sum += enc ? enc.bytes.byteLength : Math.round((sf.width * sf.height) / 4);
        }
        if (i === 0) {
          prevBytes = Math.max(1, sum);
          chosenQ = qVal;
        } else {
          const drop = (prevBytes - sum) / Math.max(1, prevBytes);
          if (drop >= presetCfg.kneeDrop) {
            chosenQ = qVal;
            prevBytes = Math.max(1, sum);
          } else {
            break;
          }
        }
      }
    }

    // Build crisp output PDF page-by-page using MozJPEG QT2 + true /DeviceGray + 1-bit Flate
    const outDoc = await PDFDocument.create();
    if (stripMetadata) {
      outDoc.setTitle('');
      outDoc.setAuthor('');
      outDoc.setSubject('');
      outDoc.setKeywords([]);
      outDoc.setCreator('');
      outDoc.setProducer('');
    }
    const fastMode = targetPages.length > 24;
    let optimizedCount = 0;

    for (let idx = 0; idx < targetPages.length; idx++) {
      const pNum = targetPages[idx];
      deps.onProgress?.(
        52 + Math.round((idx / targetPages.length) * 42),
        `Refining page ${idx + 1} of ${targetPages.length} (${presetCfg.targetDpi} DPI)...`
      );
      const fr = await renderPageRgba(pNum, presetCfg.targetDpi);
      const moz = await encodeRgbaWithMozJpegWasm(fr.rgba, fr.width, fr.height, {
        quality: chosenQ,
        grayscale: fr.isGray,
        crispChroma: chosenQ >= 0.78 && !fr.isGray,
        fastMode,
      });
      if (!moz) return null;

      let imgBytes = moz.bytes;
      let isBit1 = false;
      if (moz.isGrayscale && imgBytes.byteLength > 2048) {
        const bit1 = await tryEncodePureText1BitFlateRgba(fr.rgba, fr.width, fr.height);
        if (bit1 && bit1.byteLength < imgBytes.byteLength * 0.94) {
          imgBytes = bit1;
          isBit1 = true;
        }
      }

      const page = outDoc.addPage([fr.widthPt, fr.heightPt]);
      const imgDict = outDoc.context.obj({});
      imgDict.set(PDFName.of('Type'), PDFName.of('XObject'));
      imgDict.set(PDFName.of('Subtype'), PDFName.of('Image'));
      imgDict.set(PDFName.of('Width'), PDFNumber.of(fr.width));
      imgDict.set(PDFName.of('Height'), PDFNumber.of(fr.height));
      imgDict.set(PDFName.of('ColorSpace'), PDFName.of(isBit1 || moz.isGrayscale ? 'DeviceGray' : 'DeviceRGB'));
      imgDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(isBit1 ? 1 : 8));
      imgDict.set(PDFName.of('Filter'), PDFName.of(isBit1 ? 'FlateDecode' : 'DCTDecode'));
      imgDict.set(PDFName.of('Length'), PDFNumber.of(imgBytes.byteLength));
      const imgRef = outDoc.context.register(PDFRawStream.of(imgDict, imgBytes));
      const resources = outDoc.context.obj({
        XObject: outDoc.context.obj({ Im0: imgRef }),
      });
      page.node.set(PDFName.of('Resources'), resources);
      const content = `q\n${fr.widthPt.toFixed(2)} 0 0 ${fr.heightPt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
      const contentStream = outDoc.context.flateStream(content);
      const contentRef = outDoc.context.register(contentStream);
      page.node.set(PDFName.of('Contents'), contentRef);
      optimizedCount++;
    }

    const bytes = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
    return {
      bytes,
      totalPages,
      processedPages: targetPages.length,
      methodUsed: 'recompressed',
      appliedDpi: presetCfg.targetDpi,
      appliedQuality: chosenQ,
      optimizedImagesCount: optimizedCount,
    };
  } catch {
    return null;
  } finally {
    await cleanup();
  }
}

export async function runNormalSmartCompressEngine(
  params: NormalSmartParams
): Promise<NormalSmartResult | null> {
  const { file, mode, quality, dpi, pageRange, maxPageWidthPx, vectorRamLimitBytes, diskHeavyMinBytes, deps } = params;
  const originalSize = file.size;
  const preset = resolvePreset(mode, quality);
  const cfg = presetDpiAndEdge(preset, dpi, maxPageWidthPx);

  // 1) Heavy PDFs (>= 60 MB): Zero-RAM disk-sliced parallel 6-pillar engine
  if (!pageRange && originalSize >= diskHeavyMinBytes) {
    deps.onProgress?.(
      6,
      `Starting fast disk-sliced Smart Compressor for ${(originalSize / (1024 * 1024)).toFixed(0)} MB PDF...`
    );
    const diskRes = await deps.runDiskHeavyPass({
      diskMode: mode,
      diskQuality: cfg.baseQ,
      diskDpi: cfg.targetDpi,
      diskSmallestTextPriority: preset === 'smallest',
    });
    if (diskRes && diskRes.blob.size < originalSize) {
      return {
        bytes: new Uint8Array(0),
        blob: diskRes.blob,
        totalPages: diskRes.totalPages,
        processedPages: diskRes.processedPages,
        methodUsed: diskRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
        appliedDpi: diskRes.optimizedImagesCount > 0 ? cfg.targetDpi : 0,
        appliedQuality: diskRes.appliedQuality,
        optimizedImagesCount: diskRes.optimizedImagesCount || undefined,
      };
    }
    return null;
  }

  // 2) Small / Medium PDFs (< 60 MB): Fresh 6-Pillar Vector-First Smart Pass with Knee-Point Calibration
  if (originalSize <= vectorRamLimitBytes) {
    deps.onProgress?.(8, 'Analyzing document structure, fonts, duplicates & image DPI...');
    const vecRes = await deps.runVectorSmartPass({
      normalPreset: preset,
      maxImageEdgePx: cfg.maxEdge,
      targetDpi: cfg.targetDpi,
      quality: cfg.baseQ,
    });
    const vecSize = vecRes.blob ? vecRes.blob.size : vecRes.bytes.byteLength;
    const hasVectorText = Boolean(vecRes.hasVisibleVectorText);

    // Pillar 6 Guarantee: If PDF has digital vector text, NEVER rasterize — keep infinitely sharp zoomable text!
    if (hasVectorText) {
      return {
        bytes: vecRes.bytes,
        blob: vecRes.blob,
        totalPages: vecRes.totalPages,
        processedPages: vecRes.processedPages,
        methodUsed: vecRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
        appliedDpi: vecRes.optimizedImagesCount > 0 ? cfg.targetDpi : 0,
        appliedQuality: vecRes.appliedQuality,
        optimizedImagesCount: vecRes.optimizedImagesCount || undefined,
      };
    }

    // Scanned / Image-Only PDF Self-Check (fixes 10 MB -> 5 MB blurry bug!):
    // If vector-in-place left a scanned PDF relatively large, test a clean calibrated PDF.js pass
    // (128–200 DPI, clean white paper, MozJPEG QT2 knee-point, true DeviceGray, 1-bit Flate)
    // and return whichever output is clearly smaller & cleaner!
    if (vecSize > originalSize * cfg.scanCheckRatio) {
      const scanRes = await runCleanScannedPagePass(params, cfg);
      if (scanRes && scanRes.bytes.byteLength < vecSize * 0.9 && scanRes.bytes.byteLength < originalSize) {
        return scanRes;
      }
    }

    if (vecSize < originalSize) {
      return {
        bytes: vecRes.bytes,
        blob: vecRes.blob,
        totalPages: vecRes.totalPages,
        processedPages: vecRes.processedPages,
        methodUsed: vecRes.optimizedImagesCount > 0 ? 'vector-image-optimized' : 'lossless',
        appliedDpi: vecRes.optimizedImagesCount > 0 ? cfg.targetDpi : 0,
        appliedQuality: vecRes.appliedQuality,
        optimizedImagesCount: vecRes.optimizedImagesCount || undefined,
      };
    }
  }

  return null;
}
