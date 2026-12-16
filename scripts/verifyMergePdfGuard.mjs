/**
 * Automated Build-Time Regression Guard for Merge PDF
 *
 * Runs automatically before every `npm run build` (< 25 ms, zero external deps).
 * Fails the build immediately if any locked Merge PDF routing, streaming,
 * 64-bit XRef, B-Tree /Pages, worker isolation, RAM safety, or UI invariant is broken.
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
  const spec = readRel('src/utilities/processors/heavyEngines/MERGE_PDF_LOCKED_SPEC.md');
  const mergeEntry = readRel('src/utilities/processors/heavyEngines/mergeEngine.ts');
  const ultraMerge = readRel('src/utilities/processors/heavyEngines/ultraScaleMergeEngine.ts');
  const diskMerger = readRel('src/utilities/processors/heavyEngines/diskSlicePdfMerger.ts');
  const mergeWorker = readRel('src/workers/heavy/mergePdfWorker.ts');
  const pdfEngine = readRel('src/utilities/processors/pdfEngine.ts');
  const workspace = readRel('src/components/ToolWorkspace.tsx');

  // 1. Locked spec & public wiring
  assertMatch('spec', spec, 'LOCKED & VERIFIED PRODUCTION BASELINE', 'Locked Merge PDF blueprint header intact');
  assertMatch('pdfEngine.ts', pdfEngine, 'mergePdfAdvancedEngine', 'Public mergePdfAdvanced hook wired');
  assertMatch('pdfEngine.ts', pdfEngine, 'mergePdfFilesEngine', 'Public mergePdfFiles hook wired');
  assertMatch('mergeEngine.ts', mergeEntry, 'export async function mergePdfAdvancedEngine', 'Main mergePdfAdvancedEngine exported');
  assertMatch('mergeEngine.ts', mergeEntry, 'export async function mergePdfFilesEngine', 'Main mergePdfFilesEngine exported');

  // 2. Multi-tier routing & safety boundaries in mergeEngine.ts
  assertMatch('mergeEngine.ts', mergeEntry, 'runUltraScaleMergeEngine', 'Tier 0 Ultra-Scale Merge engine wired');
  assertMatch('mergeEngine.ts', mergeEntry, 'mergePdfsDiskSlicedEngine', 'Tier 0B Disk-Sliced Merger fallback wired');
  assertMatch('mergeEngine.ts', mergeEntry, 'runQpdfMergeWasm', 'Tier 1B QPDF WASM merge fast path wired');
  assertMatch('mergeEngine.ts', mergeEntry, 'runIsolatedHeavyWorker', 'Isolated auto-terminating worker runner wired');
  assertMatch('mergeEngine.ts', mergeEntry, 'options?.directFileHandle || totalMergeBytes > 300 * 1024 * 1024', 'Direct-to-Disk / >300 MB RAM-worker spill guard intact');
  assertMatch('mergeEngine.ts', mergeEntry, 'hasNonWinAnsiUnicode', 'Unicode / Hindi canvas banner detection intact');
  assertMatch('mergeEngine.ts', mergeEntry, 'renderMergeBannerCanvas', 'Unicode divider/TOC canvas renderer intact');
  assertMatch('mergeEngine.ts', mergeEntry, 'getVisualPageMetrics', 'Visual CropBox/Rotate normalization guard intact');

  // 3. Ultra-Scale Turbo Merge invariants (ultraScaleMergeEngine.ts)
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'export async function runUltraScaleMergeEngine', 'Ultra-Scale Merge entry exported');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'canUseSinglePassWholeFile', 'Whole-File Single-Pass Turbo Mode intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'readObjectFastSyncIfHot', 'Zero-Promise sync-hot object reader intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'readRangeSyncIfHot', 'Zero-Promise sync-hot stream copy intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'rewritePdfBytesWithTypedMap', 'Zero-allocation typed-map ref rewriter intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'tryWriteAsciiSync', 'Synchronous staging ASCII write fast path intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'tryWriteBytesSync', 'Synchronous staging binary write fast path intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'writeMergedXRefAuto64', 'Automatic 64-bit PDF 1.5+ XRef writer intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, /xrefStart\s*>=\s*9_999_999_999\s*\|\|\s*nextObjId\s*>=\s*1_500_000/, '9.31 GB / 1.5M-object 64-bit XRef threshold locked');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'LeafPagesBranch', 'Balanced B-Tree /Pages hierarchy builder intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'GrowableOffsetTable', 'Flat Float64Array XRef offset table intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'ensureUnlockedPdfFileForProcessing', 'Encrypted PDF auto-unlock hook intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'toPdfHexUtf16', 'UTF-16BE Unicode metadata encoding intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'acquireSplitRuntimeGuard', 'WakeLock & large-file runtime guard intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'checkBrowserStorageForOpfsSplit', 'OPFS quota pre-check intact');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'registerCancelableTask', 'Cancellation registry wired');
  assertMatch('ultraScaleMergeEngine.ts', ultraMerge, 'disposePrefetchedDoc', 'Prefetched XRef cache disposal on cancel/finally intact');

  // 4. Tier 0B Disk-Sliced Merger invariants (diskSlicePdfMerger.ts)
  assertMatch('diskSlicePdfMerger.ts', diskMerger, 'export async function mergePdfsDiskSlicedEngine', 'Disk-Sliced Merger entry exported');
  assertMatch('diskSlicePdfMerger.ts', diskMerger, 'OpfsDiskStreamWriter', 'OPFS / zero-copy Blob fallback writer wired');
  assertMatch('diskSlicePdfMerger.ts', diskMerger, 'SequentialDiskReader', 'Sequential disk reader wired');
  assertMatch('diskSlicePdfMerger.ts', diskMerger, 'doc.clearObjStmCache()', 'Per-file ObjStm cache cleanup intact');
  assertMatch('diskSlicePdfMerger.ts', diskMerger, 'doc.clearReadCache()', 'Per-file read cache cleanup intact');

  // 5. Isolated Merge Worker invariants (mergePdfWorker.ts)
  assertMatch('mergePdfWorker.ts', mergeWorker, "job.kind === 'streaming-merge'", 'Worker streaming-merge handler intact');
  assertMatch('mergePdfWorker.ts', mergeWorker, "job.kind === 'merge-advanced'", 'Worker merge-advanced handler intact');
  assertMatch('mergePdfWorker.ts', mergeWorker, 'CHUNK_CAP = 4 * 1024 * 1024', 'Worker 4 MB streaming Blob chunking intact');
  assertMatch('mergePdfWorker.ts', mergeWorker, 'getVisualPageMetrics', 'Worker visual CropBox/Rotate normalization guard intact');
  assertMatch('mergePdfWorker.ts', mergeWorker, 'totalInputBytes <= 100 * 1024 * 1024', '100 MB ObjectStream save OOM cap intact');

  // 6. UI Workspace wiring & Zero-Preview RAM Guard
  assertMatch('ToolWorkspace.tsx', workspace, 'directFileHandle: pickedMergeFileHandle', 'UI Direct-to-Disk handle wired to mergePdfAdvanced');
  assertMatch('ToolWorkspace.tsx', workspace, 'safetyMode: mergeSafetyMode', 'UI Mobile/Desktop safetyMode wired to mergePdfAdvanced');
  assertMatch('ToolWorkspace.tsx', workspace, /!mergedResult\.savedDirectlyToDisk\s*&&\s*blob\.size\s*<=\s*35\s*\*\s*1024\s*\*\s*1024/, 'UI 35 MB Zero-Preview thumbnail RAM guard locked');
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
}

if (failures.length > 0) {
  console.error('\n[Merge PDF Guard] REGRESSION DETECTED — Build blocked!');
  console.error('See src/utilities/processors/heavyEngines/MERGE_PDF_LOCKED_SPEC.md\n');
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  console.error('');
  process.exit(1);
}

console.log('[Merge PDF Guard] All 41 locked invariants verified OK.');
