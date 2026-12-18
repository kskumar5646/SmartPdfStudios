/**
 * Automated Build-Time Regression Guard for All Ultra-Scale & Heavy PDF Tools
 *
 * Runs automatically before every `npm run build` (< 25 ms, zero external deps).
 * Protects Split PDF, Images to PDF, PDF to Word, Office Suite, Sign, Watermark,
 * Protect/Unlock Security, Organize PDF, OCR, Page/Medium Tools, Shared OPFS/Worker
 * infrastructure, and Standard Compress PDF baseline from accidental cross-tool breakage.
 * (Merge PDF and Compress by Part v2 have their own dedicated guards too.)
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

function assertExists(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    failures.push(`[missing-file] Required locked worker/module missing: ${relPath}`);
  }
}

const failures = [];
function assertMatch(fileLabel, content, pattern, ruleDescription) {
  const ok = typeof pattern === 'string' ? content.includes(pattern) : pattern.test(content);
  if (!ok) {
    failures.push(`[${fileLabel}] ${ruleDescription}`);
  }
}

try {
  const spec = readRel('src/utilities/processors/heavyEngines/HEAVY_TOOLS_LOCKED_SPEC.md');
  const pdfEngine = readRel('src/utilities/processors/pdfEngine.ts');

  // 1. Spec & core shared disk/worker infrastructure
  assertMatch('spec', spec, 'LOCKED & VERIFIED PRODUCTION BASELINE', 'Heavy tools lock header intact');
  const opfsWriter = readRel('src/utilities/processors/heavyEngines/opfsDiskStreamWriter.ts');
  const workerReg = readRel('src/utilities/processors/heavyEngines/workerRegistry.ts');
  assertExists('src/workers/heavy/opfsSyncWriterWorker.ts');

  assertMatch('opfsDiskStreamWriter.ts', opfsWriter, 'export class OpfsDiskStreamWriter', 'OpfsDiskStreamWriter exported');
  assertMatch('opfsDiskStreamWriter.ts', opfsWriter, 'export class SequentialDiskReader', 'SequentialDiskReader exported');
  assertMatch('opfsDiskStreamWriter.ts', opfsWriter, 'export class OpfsStreamingZipBuilder', 'OpfsStreamingZipBuilder exported');
  assertMatch('opfsDiskStreamWriter.ts', opfsWriter, 'export function createYieldController', 'createYieldController exported');
  assertMatch('workerRegistry.ts', workerReg, 'export function registerCancelableTask', 'registerCancelableTask exported');
  assertMatch('workerRegistry.ts', workerReg, 'export async function runIsolatedHeavyWorker', 'runIsolatedHeavyWorker exported');

  // 2. Split PDF (Ultra-Scale + Disk-Sliced + Worker)
  const splitEntry = readRel('src/utilities/processors/heavyEngines/splitEngine.ts');
  const ultraSplit = readRel('src/utilities/processors/heavyEngines/ultraScaleSplitEngine.ts');
  const diskSplitter = readRel('src/utilities/processors/heavyEngines/diskSlicePdfSplitter.ts');
  assertExists('src/workers/heavy/splitPdfWorker.ts');

  assertMatch('pdfEngine.ts', pdfEngine, 'splitPdfAdvancedEngine', 'Public splitPdfAdvanced hook wired');
  assertMatch('splitEngine.ts', splitEntry, 'export async function splitPdfFileEngine', 'splitPdfFileEngine exported');
  assertMatch('splitEngine.ts', splitEntry, 'export async function splitPdfAdvancedEngine', 'splitPdfAdvancedEngine exported');
  assertMatch('splitEngine.ts', splitEntry, 'runUltraScaleSplitEngine', 'Ultra-Scale Split engine wired');
  assertMatch('ultraScaleSplitEngine.ts', ultraSplit, 'export async function runUltraScaleSplitEngine', 'runUltraScaleSplitEngine exported');
  assertMatch('ultraScaleSplitEngine.ts', ultraSplit, 'export async function countPdfPagesUltraFast', 'countPdfPagesUltraFast exported');
  assertMatch('diskSlicePdfSplitter.ts', diskSplitter, 'export class PdfDiskDocument', 'PdfDiskDocument exported');
  assertMatch('diskSlicePdfSplitter.ts', diskSplitter, 'export async function buildDiskSlicedPdfPart', 'buildDiskSlicedPdfPart exported');

  // 3. Images to PDF (Ultra-Scale)
  const ultraImages = readRel('src/utilities/processors/heavyEngines/ultraScaleImagesToPdfEngine.ts');
  assertMatch('pdfEngine.ts', pdfEngine, 'runUltraScaleImagesToPdfEngine', 'Public imagesToPdfUltraScale hook wired');
  assertMatch('ultraScaleImagesToPdfEngine.ts', ultraImages, 'export async function runUltraScaleImagesToPdfEngine', 'runUltraScaleImagesToPdfEngine exported');

  // 4. PDF to Word & Office Suite
  const ultraWord = readRel('src/utilities/processors/heavyEngines/ultraScalePdfToWordEngine.ts');
  const officeEngines = readRel('src/utilities/processors/heavyEngines/diskSliceOfficeEngines.ts');
  const officeSuite = readRel('src/utilities/processors/heavyEngines/diskSliceOfficeSuiteEngines.ts');
  const spreadsheet = readRel('src/utilities/processors/heavyEngines/diskSliceSpreadsheetEngine.ts');

  assertMatch('pdfEngine.ts', pdfEngine, 'runUltraScalePdfToWordEngine', 'Public pdfToWordUltraScale hook wired');
  assertMatch('ultraScalePdfToWordEngine.ts', ultraWord, 'export async function runUltraScalePdfToWordEngine', 'runUltraScalePdfToWordEngine exported');
  assertMatch('diskSliceOfficeEngines.ts', officeEngines, 'export async function wordToPdfDiskSlicedEngine', 'wordToPdfDiskSlicedEngine exported');
  assertMatch('diskSliceOfficeEngines.ts', officeEngines, 'export async function pdfToWordDiskSlicedEngine', 'pdfToWordDiskSlicedEngine exported');
  assertMatch('diskSliceOfficeSuiteEngines.ts', officeSuite, 'export async function pdfToExcelDiskSlicedEngine', 'pdfToExcelDiskSlicedEngine exported');
  assertMatch('diskSliceOfficeSuiteEngines.ts', officeSuite, 'export async function pdfToPowerPointDiskSlicedEngine', 'pdfToPowerPointDiskSlicedEngine exported');
  assertMatch('diskSliceOfficeSuiteEngines.ts', officeSuite, 'export async function powerpointToPdfDiskSlicedEngine', 'powerpointToPdfDiskSlicedEngine exported');
  assertMatch('diskSliceSpreadsheetEngine.ts', spreadsheet, 'export async function streamWorkbookSheetsToPdfOpfs', 'streamWorkbookSheetsToPdfOpfs exported');

  // 5. Sign, Watermark & Overlay
  const signEntry = readRel('src/utilities/processors/heavyEngines/signEngine.ts');
  const watermarkEntry = readRel('src/utilities/processors/heavyEngines/watermarkEngine.ts');
  const ultraOverlay = readRel('src/utilities/processors/heavyEngines/ultraScaleOverlayEngine.ts');
  const diskOverlay = readRel('src/utilities/processors/heavyEngines/diskSlicePdfOverlay.ts');
  assertExists('src/workers/heavy/signPdfWorker.ts');
  assertExists('src/workers/heavy/watermarkPdfWorker.ts');

  assertMatch('pdfEngine.ts', pdfEngine, 'signPdfFileEngine', 'Public signPdfFile hook wired');
  assertMatch('pdfEngine.ts', pdfEngine, 'watermarkPdfFileEngine', 'Public watermarkPdfFile hook wired');
  assertMatch('signEngine.ts', signEntry, 'export async function signPdfFileEngine', 'signPdfFileEngine exported');
  assertMatch('watermarkEngine.ts', watermarkEntry, 'export async function watermarkPdfFileEngine', 'watermarkPdfFileEngine exported');
  assertMatch('ultraScaleOverlayEngine.ts', ultraOverlay, 'export async function runUltraScaleSignPdfEngine', 'runUltraScaleSignPdfEngine exported');
  assertMatch('ultraScaleOverlayEngine.ts', ultraOverlay, 'export async function runUltraScaleWatermarkPdfEngine', 'runUltraScaleWatermarkPdfEngine exported');
  assertMatch('diskSlicePdfOverlay.ts', diskOverlay, 'export async function watermarkPdfDiskSlicedEngine', 'watermarkPdfDiskSlicedEngine exported');

  // 6. Security (Protect / Unlock)
  const secEntry = readRel('src/utilities/processors/heavyEngines/securityEngine.ts');
  const ultraSec = readRel('src/utilities/processors/heavyEngines/ultraScaleSecurityEngine.ts');
  const diskProtect = readRel('src/utilities/processors/heavyEngines/diskSlicePdfProtect.ts');
  const diskUnlock = readRel('src/utilities/processors/heavyEngines/diskSlicePdfUnlock.ts');
  assertExists('src/workers/heavy/securityPdfWorker.ts');

  assertMatch('pdfEngine.ts', pdfEngine, 'protectPdfFileEngine', 'Public protectPdfFile hook wired');
  assertMatch('pdfEngine.ts', pdfEngine, 'unlockPdfFileEngine', 'Public unlockPdfFile hook wired');
  assertMatch('securityEngine.ts', secEntry, 'export async function protectPdfFileEngine', 'protectPdfFileEngine exported');
  assertMatch('securityEngine.ts', secEntry, 'export async function unlockPdfFileEngine', 'unlockPdfFileEngine exported');
  assertMatch('ultraScaleSecurityEngine.ts', ultraSec, 'export async function runUltraScaleProtectPdfEngine', 'runUltraScaleProtectPdfEngine exported');
  assertMatch('ultraScaleSecurityEngine.ts', ultraSec, 'export async function runUltraScaleUnlockPdfEngine', 'runUltraScaleUnlockPdfEngine exported');
  assertMatch('diskSlicePdfProtect.ts', diskProtect, 'export async function protectPdfDiskSlicedEngine', 'protectPdfDiskSlicedEngine exported');
  assertMatch('diskSlicePdfUnlock.ts', diskUnlock, 'export async function unlockPdfDiskSlicedEngine', 'unlockPdfDiskSlicedEngine exported');

  // 7. Organize, OCR & Page/Privacy Heavy Tools
  const organizeFast = readRel('src/utilities/processors/heavyEngines/organizePdfFastEngine.ts');
  const ocrStream = readRel('src/utilities/processors/heavyEngines/ocrPdfStreamEngine.ts');
  const pageTools = readRel('src/utilities/processors/heavyEngines/diskSlicePdfPageTools.ts');
  const mediumTools = readRel('src/utilities/processors/heavyEngines/diskSliceMediumPdfTools.ts');

  assertMatch('organizePdfFastEngine.ts', organizeFast, 'export async function runFastOrganizePdfEngine', 'runFastOrganizePdfEngine exported');
  assertMatch('organizePdfFastEngine.ts', organizeFast, 'runUltraScaleLazyOrganize', 'Ultra-Scale Lazy Organize intact');
  assertMatch('ocrPdfStreamEngine.ts', ocrStream, 'export async function runStreamingLineByLineOcrPdf', 'runStreamingLineByLineOcrPdf exported');
  assertMatch('diskSlicePdfPageTools.ts', pageTools, 'export async function rotatePdfPerPageDiskSlicedEngine', 'rotatePdfPerPageDiskSlicedEngine exported');
  assertMatch('diskSlicePdfPageTools.ts', pageTools, 'export async function organizePdfDiskSlicedEngine', 'organizePdfDiskSlicedEngine exported');
  assertMatch('diskSliceMediumPdfTools.ts', mediumTools, 'export async function redactPdfDiskSlicedEngine', 'redactPdfDiskSlicedEngine exported');
  assertMatch('diskSliceMediumPdfTools.ts', mediumTools, 'export async function sanitizePdfPrivacyDiskSlicedEngine', 'sanitizePdfPrivacyDiskSlicedEngine exported');

  // 8. Standard & Disk-Sliced Compress PDF Baseline (ensures adding new engines never breaks standard compression)
  const compressEntry = readRel('src/utilities/processors/heavyEngines/compressEngine.ts');
  const diskCompress = readRel('src/utilities/processors/heavyEngines/diskSlicePdfCompress.ts');
  assertExists('src/workers/heavy/compressPdfWorker.ts');
  assertExists('src/workers/heavy/fastDiskImageWorker.ts');

  assertMatch('compressEngine.ts', compressEntry, 'export async function compressPdfFileEngine', 'compressPdfFileEngine exported');
  assertMatch('compressEngine.ts', compressEntry, 'export async function compressPdfAdvancedEngine', 'compressPdfAdvancedEngine exported');
  assertMatch('diskSlicePdfCompress.ts', diskCompress, 'export async function compressPdfDiskSlicedEngine', 'compressPdfDiskSlicedEngine exported');
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
}

if (failures.length > 0) {
  console.error('\n[Heavy Tools Lock Guard] REGRESSION DETECTED — Build blocked!');
  console.error('See src/utilities/processors/heavyEngines/HEAVY_TOOLS_LOCKED_SPEC.md\n');
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  console.error('');
  process.exit(1);
}

console.log('[Heavy Tools Lock Guard] All 57 locked Ultra-Scale & Heavy Tool invariants verified OK.');
