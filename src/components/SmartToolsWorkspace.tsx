import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ToolDefinition, SupportedLanguage } from '../types';
import { TranslationDictionary } from '../translations';
import { ToolIcon } from '../icons/ToolIcons';
import { ProcessingProgressCard } from './ProcessingProgressCard';
import { ToolHowToGuideCard } from './workspace/ToolHowToGuideCard';
import {
  createChainedFileFromBlob,
  createTrackedBlobUrl,
  parsePageRangeList,
  protectBlobOpfsSegments,
  revokeTrackedBlobUrl,
  saveBlobReliably,
} from '../utilities/processors/shared';
import { isProcessingCancelledError } from '../utilities/qpdfWasmEngine';
import { terminateAllIsolatedHeavyWorkers } from '../utilities/processors/heavyEngines/workerRegistry';
import { isLowMemoryMobileDevice } from '../utilities/processors/heavyEngines/heavyStreamUtils';
import { isToolCompatibleWithOutput } from '../tools/toolSearchHelper';
import {
  ExamPrepperItem,
  ExamPrepperResult,
  runExamFormSmartPrepper,
  ClutterZones,
  ClutterScanResult,
  ClutterStripResult,
  scanPdfForClutterAndBlanks,
  renderClutterPreviewPage,
  clearClutterPreviewCache,
  autoDetectRepeatedClutterZones,
  stripPdfClutterAndBlanks,
  ReadingAnalysisResult,
  analyzePdfReadingMetrics,
  exportReadingNotesPdf,
  PrintLayoutMode,
  computePrintSheetPlan,
  generateBookletOrDuplexPdf,
  BookletSheetGuide,
  PdfPrivacyInspection,
  PrivacySanitizeResult,
  inspectPdfPrivacy,
  sanitizePdfZeroTrace,
  SpotDiffComparisonResult,
  runSpotTheDifferencePdfs,
  exportChangedPagesPdf,
  exportVisualDiffReportPdf,
  formatBytes,
} from '../utilities/processors/smartToolsEngine';
import {
  ArrowLeft,
  Upload,
  Download,
  Star,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Trash2,
  FileText,
  Sparkles,
  Eye,
  BookOpen,
  Printer,
  Shield,
  GitCompare,
  Layers,
  SlidersHorizontal,
  RotateCcw,
  Copy,
  Check,
  Wand2,
  ArrowUpDown,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

export const SMART_TOOL_IDS = new Set([
  'exam-form-prepper',
  'pdf-clutter-stripper',
  'pdf-reading-analyzer',
  'booklet-duplex-simulator',
  'pdf-privacy-sanitizer',
  'spot-diff-pdf',
]);

interface SmartToolsWorkspaceProps {
  tool: ToolDefinition;
  onBack: () => void;
  t: TranslationDictionary;
  currentLang: SupportedLanguage;
  initialFiles?: File[];
  allTools?: ToolDefinition[];
  onChainTool?: (tool: ToolDefinition, files?: File[]) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (toolId: string) => void;
}

const DEFAULT_DOC_LABELS = [
  'Application / Photo',
  'ID Proof (Aadhaar / PAN)',
  '10th / 12th Marksheet',
  'Degree / Certificate',
  'Category / Income Proof',
  'Signature / Declaration',
];

export const SmartToolsWorkspace: React.FC<SmartToolsWorkspaceProps> = ({
  tool,
  onBack,
  t,
  currentLang,
  initialFiles = [],
  allTools = [],
  onChainTool,
  isFavorite = false,
  onToggleFavorite,
}) => {
  const isHi = currentLang === 'hi';

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageMsg, setStageMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadToast, setDownloadToast] = useState<{
    kind: 'ok' | 'err';
    text: string;
    directUrl?: string;
    directFilename?: string;
  } | null>(null);
  const downloadToastTimerRef = useRef<number | null>(null);
  const blobUrlCacheRef = useRef<WeakMap<Blob, string>>(new WeakMap());
  const trackedUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = trackedUrlsRef.current;
    return () => {
      if (downloadToastTimerRef.current !== null) {
        window.clearTimeout(downloadToastTimerRef.current);
      }
      urls.forEach((u) => revokeTrackedBlobUrl(u));
      urls.clear();
    };
  }, []);

  const getOrCreateTrackedDownloadUrl = (blob: Blob): string => {
    const cached = blobUrlCacheRef.current.get(blob);
    if (cached) return cached;
    const url = createTrackedBlobUrl(blob);
    blobUrlCacheRef.current.set(blob, url);
    trackedUrlsRef.current.add(url);
    return url;
  };

  const showDownloadToast = (
    kind: 'ok' | 'err',
    text: string,
    direct?: { url: string; filename: string }
  ) => {
    setDownloadToast({
      kind,
      text,
      directUrl: direct?.url,
      directFilename: direct?.filename,
    });
    if (downloadToastTimerRef.current !== null) {
      window.clearTimeout(downloadToastTimerRef.current);
    }
    downloadToastTimerRef.current = window.setTimeout(() => {
      setDownloadToast(null);
      downloadToastTimerRef.current = null;
    }, direct ? 8500 : 4200);
  };

  const downloadBlob = async (blob: Blob, filename: string) => {
    if (!blob || blob.size === 0) {
      showDownloadToast(
        'err',
        isHi
          ? 'फ़ाइल खाली (0 bytes) है। कृपया दोबारा प्रोसेस करें।'
          : 'Output file is empty (0 bytes). Please process again.'
      );
      return;
    }
    // Create/retrieve tracked blob URL synchronously BEFORE any await so saveBlobReliably
    // runs its 0-await user-gesture fast path across Safari, Firefox, Mobile Chrome & iFrames.
    const existingBlobUrl = getOrCreateTrackedDownloadUrl(blob);
    try {
      const outcome = await saveBlobReliably(async () => blob, filename, {
        existingBlobUrl,
      });
      if (outcome.cancelled) return;
      if (outcome.saved) {
        const sizeText = formatBytes(outcome.bytesWritten || blob.size);
        showDownloadToast(
          'ok',
          isHi
            ? `डाउनलोड शुरू हुआ — ${filename} (${sizeText})`
            : `Download started — ${filename} (${sizeText})`,
          { url: existingBlobUrl, filename }
        );
      } else {
        showDownloadToast(
          'err',
          isHi
            ? 'ऑटो डाउनलोड नहीं हो सका — नीचे Direct Save पर क्लिक करें।'
            : 'Auto-download blocked — tap Direct Save to save the file.',
          { url: existingBlobUrl, filename }
        );
      }
    } catch {
      showDownloadToast(
        'err',
        isHi
          ? 'डाउनलोड के दौरान त्रुटि आई — Direct Save का उपयोग करें।'
          : 'Download error — use Direct Save link to save the file.',
        { url: existingBlobUrl, filename }
      );
    }
  };

  // ==========================================================================
  // Tool 1: Exam & Application Form Smart Prepper
  // ==========================================================================
  const [examItems, setExamItems] = useState<ExamPrepperItem[]>([]);
  const [examTargetKb, setExamTargetKb] = useState<number>(100);
  const [examOutputMode, setExamOutputMode] = useState<'combined-pdf' | 'separate-zip' | 'separate-jpg-zip'>('combined-pdf');
  const [examAutoCrop, setExamAutoCrop] = useState<boolean>(true);
  const [examEnhance, setExamEnhance] = useState<boolean>(true);
  const [examGrayscale, setExamGrayscale] = useState<boolean>(false);
  const [examPageSize, setExamPageSize] = useState<'A4' | 'Original'>('A4');
  const [examCustomFileName, setExamCustomFileName] = useState<string>('');
  const [examResult, setExamResult] = useState<ExamPrepperResult | null>(null);
  const examInputRef = useRef<HTMLInputElement | null>(null);

  // ==========================================================================
  // Tool 2: PDF Clutter & Ad/Watermark Stripper
  // ==========================================================================
  const [clutterFile, setClutterFile] = useState<File | null>(null);
  const [clutterScan, setClutterScan] = useState<ClutterScanResult | null>(null);
  const [clutterZones, setClutterZones] = useState<ClutterZones>({
    topPercent: 8,
    bottomPercent: 8,
    leftPercent: 0,
    rightPercent: 0,
  });
  const [clutterMode, setClutterMode] = useState<'mask-white' | 'crop-trim'>('mask-white');
  const [clutterZoneScope, setClutterZoneScope] = useState<'all' | 'skip-first' | 'odd' | 'even' | 'custom'>('all');
  const [clutterCustomRange, setClutterCustomRange] = useState<string>('');
  const [clutterWordThreshold, setClutterWordThreshold] = useState<number>(5);
  const [clutterAutoDetectNote, setClutterAutoDetectNote] = useState<string>('');
  const [clutterRemovePages, setClutterRemovePages] = useState<number[]>([]);
  const [clutterPreviewPage, setClutterPreviewPage] = useState<number>(1);
  const [clutterPreviewUrl, setClutterPreviewUrl] = useState<string>('');
  const [clutterOutputFilename, setClutterOutputFilename] = useState<string>('');
  const [clutterResult, setClutterResult] = useState<ClutterStripResult | null>(null);

  useEffect(() => {
    return () => {
      void clearClutterPreviewCache();
    };
  }, []);

  // ==========================================================================
  // Tool 3: Reading Time, Density & Key-Line Highlighter
  // ==========================================================================
  const [readingFile, setReadingFile] = useState<File | null>(null);
  const [readingWpm, setReadingWpm] = useState<number>(220);
  const [readingDailyMins, setReadingDailyMins] = useState<number>(20);
  const [readingPageRange, setReadingPageRange] = useState<string>('');
  const [readingSearch, setReadingSearch] = useState<string>('');
  const [readingKindFilter, setReadingKindFilter] = useState<'all' | 'heading' | 'key-line'>('all');
  const [readingCopied, setReadingCopied] = useState<boolean>(false);
  const [readingResult, setReadingResult] = useState<ReadingAnalysisResult | null>(null);

  // ==========================================================================
  // Tool 4: Two-Up Booklet & Duplex Print Simulator
  // ==========================================================================
  const [bookletFile, setBookletFile] = useState<File | null>(null);
  const [bookletPageCount, setBookletPageCount] = useState<number>(0);
  const [bookletMode, setBookletMode] = useState<PrintLayoutMode>('booklet');
  const [bookletPaper, setBookletPaper] = useState<'A4' | 'Letter'>('A4');
  const [bookletOrientation, setBookletOrientation] = useState<'auto' | 'landscape' | 'portrait'>('auto');
  const [bookletMarginMm, setBookletMarginMm] = useState<number>(8);
  const [bookletGutterMm, setBookletGutterMm] = useState<number>(10);
  const [bookletCutGuides, setBookletCutGuides] = useState<boolean>(true);
  const [bookletReverseBack, setBookletReverseBack] = useState<boolean>(false);
  const [bookletPageRange, setBookletPageRange] = useState<string>('');
  const [bookletRtlBinding, setBookletRtlBinding] = useState<boolean>(false);
  const [bookletStampNumbers, setBookletStampNumbers] = useState<boolean>(true);
  const [bookletCustomFileName, setBookletCustomFileName] = useState<string>('');
  const [bookletOutput, setBookletOutput] = useState<{
    blob: Blob;
    fileName: string;
    outputPages: number;
    guide: BookletSheetGuide[];
    frontOnlyBlob?: Blob;
    backOnlyBlob?: Blob;
  } | null>(null);

  // ==========================================================================
  // Tool 5: Zero-Trace Privacy Sanitizer
  // ==========================================================================
  const [privacyFile, setPrivacyFile] = useState<File | null>(null);
  const [privacyInspection, setPrivacyInspection] = useState<PdfPrivacyInspection | null>(null);
  const [stripMeta, setStripMeta] = useState(true);
  const [stripAnnots, setStripAnnots] = useState(true);
  const [stripForms, setStripForms] = useState(true);
  const [stripHidden, setStripHidden] = useState(true);
  const [privacyRasterize, setPrivacyRasterize] = useState(false);
  const [privacyCustomTitle, setPrivacyCustomTitle] = useState('');
  const [privacyCustomAuthor, setPrivacyCustomAuthor] = useState('');
  const [privacyOutputFilename, setPrivacyOutputFilename] = useState('');
  const [privacyResult, setPrivacyResult] = useState<PrivacySanitizeResult | null>(null);

  // ==========================================================================
  // Tool 6: Side-by-Side "Spot the Difference" PDF Comparator
  // ==========================================================================
  const [diffFileA, setDiffFileA] = useState<File | null>(null);
  const [diffFileB, setDiffFileB] = useState<File | null>(null);
  const [diffSensitivity, setDiffSensitivity] = useState<'strict' | 'normal' | 'relaxed'>('normal');
  const [diffPageRange, setDiffPageRange] = useState<string>('');
  const [diffHighlightColor, setDiffHighlightColor] = useState<'crimson' | 'blue' | 'amber'>('crimson');
  const [diffIgnoreWhitespace, setDiffIgnoreWhitespace] = useState<boolean>(false);
  const [diffResult, setDiffResult] = useState<SpotDiffComparisonResult | null>(null);
  const [onlyChangedPages, setOnlyChangedPages] = useState<boolean>(true);
  const [selectedDiffPage, setSelectedDiffPage] = useState<number>(1);
  const [diffViewMode, setDiffViewMode] = useState<'triple' | 'slider' | 'highlight-only'>('triple');
  const [diffSliderPos, setDiffSliderPos] = useState<number>(50);
  const diffContainerRef = useRef<HTMLDivElement | null>(null);
  const diffDraggingRef = useRef<boolean>(false);

  const updateDiffSliderFromClientX = (clientX: number) => {
    const el = diffContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setDiffSliderPos(Math.max(4, Math.min(96, Math.round(pct))));
  };

  const handleDiffSliderKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 3;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setDiffSliderPos((p) => Math.max(4, p - step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setDiffSliderPos((p) => Math.min(96, p + step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setDiffSliderPos(4);
    } else if (e.key === 'End') {
      e.preventDefault();
      setDiffSliderPos(96);
    }
  };

  // Protect any OPFS-backed chained files currently held in SmartToolsWorkspace state
  useEffect(() => {
    const activeFiles: File[] = [];
    for (const item of examItems) activeFiles.push(item.file);
    if (clutterFile) activeFiles.push(clutterFile);
    if (readingFile) activeFiles.push(readingFile);
    if (bookletFile) activeFiles.push(bookletFile);
    if (privacyFile) activeFiles.push(privacyFile);
    if (diffFileA) activeFiles.push(diffFileA);
    if (diffFileB) activeFiles.push(diffFileB);
    if (activeFiles.length === 0) return;
    const releasers = activeFiles.map((f) => protectBlobOpfsSegments(f));
    return () => {
      releasers.forEach((release) => release());
    };
  }, [examItems, clutterFile, readingFile, bookletFile, privacyFile, diffFileA, diffFileB]);

  // Seed initial files dropped from homepage or chained from another tool
  useEffect(() => {
    if (!initialFiles || initialFiles.length === 0) return;
    if (tool.id === 'exam-form-prepper') {
      handleAddExamFiles(initialFiles);
    } else if (tool.id === 'pdf-clutter-stripper' && initialFiles[0]) {
      handleSelectClutterFile(initialFiles[0]);
    } else if (tool.id === 'pdf-reading-analyzer' && initialFiles[0]) {
      handleSelectReadingFile(initialFiles[0]);
    } else if (tool.id === 'booklet-duplex-simulator' && initialFiles[0]) {
      handleSelectBookletFile(initialFiles[0]);
    } else if (tool.id === 'pdf-privacy-sanitizer' && initialFiles[0]) {
      handleSelectPrivacyFile(initialFiles[0]);
    } else if (tool.id === 'spot-diff-pdf') {
      if (initialFiles[0]) setDiffFileA(initialFiles[0]);
      if (initialFiles[1]) setDiffFileB(initialFiles[1]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool.id, initialFiles]);

  const relatedTools = useMemo(() => {
    return allTools.filter((tItem) => SMART_TOOL_IDS.has(tItem.id) && tItem.id !== tool.id).slice(0, 4);
  }, [allTools, tool.id]);

  // Resolve current processed output (or active PDF input) so More Smart PDF Tools auto-attaches it cleanly
  const activeChainableOutput = useMemo((): { blob: Blob; fileName: string } | null => {
    if (tool.id === 'exam-form-prepper' && examResult?.blob) {
      return { blob: examResult.blob, fileName: examResult.fileName };
    }
    if (tool.id === 'pdf-clutter-stripper') {
      if (clutterResult?.blob) return { blob: clutterResult.blob, fileName: clutterResult.fileName };
      if (clutterFile) return { blob: clutterFile, fileName: clutterFile.name };
    }
    if (tool.id === 'pdf-reading-analyzer' && readingFile) {
      return { blob: readingFile, fileName: readingFile.name };
    }
    if (tool.id === 'booklet-duplex-simulator') {
      if (bookletOutput?.blob) return { blob: bookletOutput.blob, fileName: bookletOutput.fileName };
      if (bookletFile) return { blob: bookletFile, fileName: bookletFile.name };
    }
    if (tool.id === 'pdf-privacy-sanitizer') {
      if (privacyResult?.blob) return { blob: privacyResult.blob, fileName: privacyResult.fileName };
      if (privacyFile) return { blob: privacyFile, fileName: privacyFile.name };
    }
    if (tool.id === 'spot-diff-pdf' && diffFileA) {
      return { blob: diffFileA, fileName: diffFileA.name };
    }
    return null;
  }, [
    tool.id,
    examResult,
    clutterResult,
    clutterFile,
    readingFile,
    bookletOutput,
    bookletFile,
    privacyResult,
    privacyFile,
    diffFileA,
  ]);

  const handleChainSmartTool = (nextTool: ToolDefinition) => {
    if (!onChainTool) return;
    if (
      activeChainableOutput &&
      activeChainableOutput.blob.size > 0 &&
      isToolCompatibleWithOutput(nextTool, activeChainableOutput.fileName, tool)
    ) {
      const lower = activeChainableOutput.fileName.toLowerCase();
      const mimeType =
        activeChainableOutput.blob.type &&
        activeChainableOutput.blob.type !== 'application/octet-stream'
          ? activeChainableOutput.blob.type
          : lower.endsWith('.pdf')
          ? 'application/pdf'
          : lower.endsWith('.zip')
          ? 'application/zip'
          : 'application/octet-stream';
      const outputFile = createChainedFileFromBlob(
        activeChainableOutput.blob,
        activeChainableOutput.fileName,
        mimeType
      );
      onChainTool(nextTool, [outputFile]);
      return;
    }
    onChainTool(nextTool, []);
  };

  // --------------------------------------------------------------------------
  // Handlers: Tool 1 (Exam Prepper)
  // --------------------------------------------------------------------------
  const handleAddExamFiles = (fileList: FileList | File[]) => {
    setErrorMsg(null);
    setExamResult(null);
    const isMob = isLowMemoryMobileDevice();
    const maxPerFileMb = isMob ? 60 : 160;
    const rawArr = Array.from(fileList);
    if (rawArr.some((f) => f.size === 0)) {
      setErrorMsg(isHi ? 'खाली (0 bytes) फ़ाइल को छोड़ा गया है। कृपया मान्य फ़ाइल चुनें।' : 'Empty (0 bytes) file skipped. Please select a valid file.');
    }
    const incoming = rawArr.filter((f) => {
      if (f.size === 0) return false;
      const n = f.name.toLowerCase();
      return (
        f.type === 'application/pdf' ||
        f.type.startsWith('image/') ||
        /\.(pdf|jpg|jpeg|png|webp|heic|heif)$/.test(n)
      );
    });
    if (incoming.length === 0) {
      setErrorMsg(isHi ? 'कृपया केवल मान्य PDF, JPG, PNG या WebP फ़ाइलें चुनें।' : 'Please upload valid non-empty PDF, JPG, PNG, or WebP files.');
      return;
    }
    const oversized = incoming.find((f) => f.size > maxPerFileMb * 1024 * 1024);
    if (oversized) {
      setErrorMsg(
        isHi
          ? `"${oversized.name}" (${formatBytes(oversized.size)}) इस डिवाइस की सुरक्षित सीमा (${maxPerFileMb} MB) से बड़ी है।`
          : `"${oversized.name}" (${formatBytes(oversized.size)}) exceeds the safe limit (${maxPerFileMb} MB) on this device.`
      );
      return;
    }
    setExamItems((prev) => {
      const next = [...prev];
      incoming.forEach((file) => {
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        const idx = next.length;
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          kind: isPdf ? 'pdf' : 'image',
          label: DEFAULT_DOC_LABELS[idx] || file.name.replace(/\.[^.]+$/, ''),
        });
      });
      return next;
    });
  };

  const moveExamItem = (index: number, dir: -1 | 1) => {
    setExamItems((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const smartAutoOrderExamItems = () => {
    const score = (it: ExamPrepperItem): number => {
      const text = `${it.label} ${it.file.name}`.toLowerCase();
      if (/photo|passport|pic|selfie|portrait/.test(text)) return 1;
      if (/sign|signature|thumb/.test(text)) return 2;
      if (/aadhaar|aadhar|pan|voter|id|identity|passport/.test(text)) return 3;
      if (/10th|tenth|ssc|matric|highschool/.test(text)) return 4;
      if (/12th|twelfth|hsc|inter|marksheet|grade|result/.test(text)) return 5;
      if (/degree|diploma|btech|grad|university|provisional/.test(text)) return 6;
      if (/caste|income|domicile|ews|obc|sc|st|category|certificate|cert/.test(text)) return 7;
      return 8;
    };
    setExamItems((prev) => [...prev].sort((a, b) => score(a) - score(b)));
  };

  const runExamPrepper = async () => {
    if (examItems.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setProgress(8);
    setStageMsg(isHi ? 'डॉक्यूमेंट्स तैयार हो रहे हैं...' : 'Preparing application documents...');
    try {
      const res = await runExamFormSmartPrepper(
        examItems,
        {
          targetKb: examTargetKb,
          outputMode: examOutputMode,
          autoCropMargins: examAutoCrop,
          enhanceReadability: examEnhance,
          grayscale: examGrayscale,
          pageSize: examPageSize,
          customFileName: examCustomFileName,
        },
        (p, m) => {
          setProgress(p);
          setStageMsg(m);
        }
      );
      setExamResult(res);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'प्रोसेस रद्द किया गया' : 'Processing cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to prepare exam documents.');
      }
    } finally {
      setBusy(false);
    }
  };

  const exportExamReportTxt = () => {
    if (!examResult) return;
    const lines = [
      'Exam & Application Form Smart Prepper Report',
      `Output File: ${examResult.fileName}`,
      `Target Limit: ${examTargetKb} KB | Final Size: ${formatBytes(examResult.finalBytes)} | Status: ${examResult.withinLimit ? 'WITHIN LIMIT' : 'MIN READABLE SIZE'}`,
      `Total Pages: ${examResult.totalPages}`,
      '',
      '=== DOCUMENT BREAKDOWN ===',
      ...examResult.reports.map(
        (r, i) =>
          `${i + 1}. ${r.label} (${r.name}) | ${r.pages} page(s) | ${formatBytes(r.originalBytes)} -> ${formatBytes(r.finalBytes)} | ${r.withinLimit ? 'OK' : 'MIN'}`
      ),
    ];
    downloadBlob(
      new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
      `${examResult.fileName.replace(/\.(pdf|zip)$/i, '')}-report.txt`
    );
  };

  // --------------------------------------------------------------------------
  // Handlers: Tool 2 (Clutter Stripper)
  // --------------------------------------------------------------------------
  const handleSelectClutterFile = async (file: File, thresholdOverride?: number) => {
    if (!file || file.size === 0) {
      setErrorMsg(isHi ? 'यह PDF फ़ाइल खाली (0 bytes) है।' : 'This PDF file is empty (0 bytes).');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorMsg(isHi ? 'कृपया एक मान्य PDF फ़ाइल चुनें।' : 'Please select a valid PDF file.');
      return;
    }
    setErrorMsg(null);
    setClutterResult(null);
    setClutterAutoDetectNote('');
    setClutterFile(file);
    setBusy(true);
    setProgress(12);
    setStageMsg(isHi ? 'खाली पन्नों और हेडर/फ़ुटर की जाँच हो रही है...' : 'Scanning pages for blanks & clutter...');
    try {
      const scan = await scanPdfForClutterAndBlanks(file, thresholdOverride ?? clutterWordThreshold, (p, m) => {
        setProgress(p);
        setStageMsg(m);
      });
      setClutterScan(scan);
      setClutterRemovePages(scan.detectedBlankPages);
      setClutterPreviewPage(1);
      setClutterPreviewUrl(scan.previewDataUrl);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'स्कैन रद्द किया गया' : 'Scan cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to scan PDF.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAutoDetectClutterZones = async () => {
    if (!clutterFile) return;
    setBusy(true);
    setErrorMsg(null);
    setProgress(35);
    setStageMsg(isHi ? 'बार-बार आने वाले हेडर/फ़ुटर खोजे जा रहे हैं...' : 'Detecting repeated headers & footers across pages...');
    try {
      const det = await autoDetectRepeatedClutterZones(clutterFile);
      setClutterZones(det.suggestedZones);
      setClutterAutoDetectNote(
        det.headerDetected || det.footerDetected
          ? isHi
            ? `ऑटो-डिटेक्ट: ${det.headerDetected ? `हेडर ${det.suggestedZones.topPercent}%` : ''} ${det.footerDetected ? `फ़ुटर ${det.suggestedZones.bottomPercent}%` : ''} सेट किया गया`
            : `Auto-detected: ${det.headerDetected ? `Header ${det.suggestedZones.topPercent}%` : ''} ${det.footerDetected ? `Footer ${det.suggestedZones.bottomPercent}%` : ''}`
          : isHi
            ? 'रिपीटेड टेक्स्ट नहीं मिला — सुरक्षित 7% टॉप/बॉटम सुझाव सेट किया गया'
            : 'No repeated text header found — applied safe 7% top/bottom preset'
      );
    } catch (err) {
      if (!isProcessingCancelledError(err)) {
        setErrorMsg(err instanceof Error ? err.message : 'Auto-detect failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleChangeClutterPreviewPage = async (pageNum: number) => {
    if (!clutterFile || !clutterScan) return;
    const clamped = Math.max(1, Math.min(pageNum, clutterScan.pageCount));
    setClutterPreviewPage(clamped);
    try {
      const res = await renderClutterPreviewPage(clutterFile, clamped);
      setClutterPreviewUrl(res.dataUrl);
    } catch {
      // ignore preview render glitch
    }
  };

  const runClutterStrip = async () => {
    if (!clutterFile) return;
    setBusy(true);
    setErrorMsg(null);
    setProgress(15);
    setStageMsg(isHi ? 'PDF साफ़ की जा रही है...' : 'Cleaning selected zones & blank pages...');
    try {
      const res = await stripPdfClutterAndBlanks(
        clutterFile,
        clutterZones,
        clutterRemovePages,
        clutterMode,
        (p, m) => {
          setProgress(p);
          setStageMsg(m);
        },
        {
          scope: clutterZoneScope,
          customRange: clutterCustomRange,
          outputFilename: clutterOutputFilename,
        }
      );
      setClutterResult(res);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'प्रोसेस रद्द किया गया' : 'Processing cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to clean PDF.');
      }
    } finally {
      setBusy(false);
    }
  };

  const exportClutterSummaryTxt = () => {
    if (!clutterResult) return;
    const lines = [
      'PDF Clutter & Blank Page Cleanup Report',
      `Output File: ${clutterResult.fileName}`,
      `Original Pages: ${clutterResult.originalPages} -> Final Pages: ${clutterResult.finalPages}`,
      `Pages Cleaned with Strip Zones: ${clutterResult.affectedPagesCount} (Scope: ${clutterZoneScope})`,
      `Zones Stripped: ${clutterResult.cleanedZonesLabel.join(', ') || 'None'}`,
      `Removed Blank/Near-Empty Pages: ${clutterResult.removedPages.length > 0 ? clutterResult.removedPages.join(', ') : 'None'}`,
    ];
    downloadBlob(
      new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
      `${clutterResult.fileName.replace(/\.pdf$/i, '')}-cleanup-summary.txt`
    );
  };

  // --------------------------------------------------------------------------
  // Handlers: Tool 3 (Reading Time & Density Analyzer)
  // --------------------------------------------------------------------------
  const handleSelectReadingFile = async (file: File, wpmOverride?: number, rangeOverride?: string) => {
    if (!file || file.size === 0) {
      setErrorMsg(isHi ? 'यह PDF फ़ाइल खाली (0 bytes) है।' : 'This PDF file is empty (0 bytes).');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorMsg(isHi ? 'कृपया एक मान्य PDF फ़ाइल चुनें।' : 'Please select a valid PDF file.');
      return;
    }
    const maxReadMb = isLowMemoryMobileDevice() ? 150 : 400;
    if (file.size > maxReadMb * 1024 * 1024) {
      setErrorMsg(
        isHi
          ? `यह PDF ${formatBytes(file.size)} की है। इस डिवाइस पर स्मूद विश्लेषण के लिए अधिकतम ${maxReadMb} MB तक की PDF चुनें।`
          : `This PDF is ${formatBytes(file.size)}. For smooth analysis on this device, please choose a PDF up to ${maxReadMb} MB.`
      );
      return;
    }
    setErrorMsg(null);
    setReadingFile(file);
    setBusy(true);
    setProgress(10);
    setStageMsg(isHi ? 'शब्द, डेंसिटी और मुख्य हेडिंग्स निकाले जा रहे हैं...' : 'Analyzing reading time & key lines...');
    try {
      const activeRange = rangeOverride !== undefined ? rangeOverride : readingPageRange;
      const res = await analyzePdfReadingMetrics(
        file,
        wpmOverride ?? readingWpm,
        (p, m) => {
          setProgress(p);
          setStageMsg(m);
        },
        activeRange
      );
      setReadingResult(res);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'विश्लेषण रद्द किया गया' : 'Analysis cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to analyze PDF.');
      }
    } finally {
      setBusy(false);
    }
  };

  const effectiveReadingMinutes = useMemo(() => {
    if (!readingResult) return 0;
    return Math.max(0.5, Number((readingResult.totalWords / Math.max(60, readingWpm)).toFixed(1)));
  }, [readingResult, readingWpm]);

  const readingDaysToFinish = useMemo(() => {
    if (!readingResult) return 0;
    return Math.max(1, Math.ceil(effectiveReadingMinutes / Math.max(5, readingDailyMins)));
  }, [readingResult, effectiveReadingMinutes, readingDailyMins]);

  const filteredReadingKeyLines = useMemo(() => {
    if (!readingResult) return [];
    const q = readingSearch.trim().toLowerCase();
    return readingResult.keyLines.filter((k) => {
      if (readingKindFilter !== 'all' && k.kind !== readingKindFilter) return false;
      if (q && !k.text.toLowerCase().includes(q) && !`p${k.pageNumber}`.includes(q)) return false;
      return true;
    });
  }, [readingResult, readingSearch, readingKindFilter]);

  const exportReadingTxt = () => {
    if (!readingResult) return;
    const lines = [
      `PDF Reading & Key-Line Report`,
      `File: ${readingResult.fileName}`,
      `Pages Analyzed: ${readingResult.densityMap.length}/${readingResult.pageCount} | Words: ${readingResult.totalWords} | Estimated Time (${readingWpm} WPM): ${effectiveReadingMinutes} min (${readingDaysToFinish} day(s) @ ${readingDailyMins} min/day)`,
      '',
      '=== KEY HEADINGS & LINES ===',
      ...filteredReadingKeyLines.map((k) => `[Page ${k.pageNumber}] (${k.kind}) ${k.text}`),
      '',
      '=== PAGE DENSITY SUMMARY ===',
      ...readingResult.densityMap.map(
        (d) => `Page ${d.pageNumber}: ${d.wordCount} words (${d.category}, ${d.imageOpsCount} images)`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, `${readingResult.fileName.replace(/\.pdf$/i, '')}-reading-notes.txt`);
  };

  const exportReadingMarkdown = () => {
    if (!readingResult) return;
    const lines = [
      `# Reading Summary: ${readingResult.fileName}`,
      '',
      `- **Estimated Reading Time:** ${effectiveReadingMinutes} min (${readingWpm} WPM)`,
      `- **Study Plan:** ${readingDaysToFinish} day(s) at ${readingDailyMins} min/day`,
      `- **Total Words:** ${readingResult.totalWords.toLocaleString()} (${readingResult.avgWordsPerPage} avg/page)`,
      '',
      '## Key Headings & Lines',
      ...filteredReadingKeyLines.map((k) => `- **Page ${k.pageNumber}:** ${k.kind === 'heading' ? `**${k.text}**` : k.text}`),
      '',
      '## Page Density Breakdown',
      '| Page | Words | Images | Category |',
      '|---:|---:|---:|---|',
      ...readingResult.densityMap.map((d) => `| ${d.pageNumber} | ${d.wordCount} | ${d.imageOpsCount} | ${d.category} |`),
    ];
    downloadBlob(
      new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }),
      `${readingResult.fileName.replace(/\.pdf$/i, '')}-reading-notes.md`
    );
  };

  const exportReadingJson = () => {
    if (!readingResult) return;
    const payload = {
      ...readingResult,
      wpm: readingWpm,
      readingTimeMinutes: effectiveReadingMinutes,
      studyPlanDays: readingDaysToFinish,
      dailyStudyMinutes: readingDailyMins,
      filteredKeyLines: filteredReadingKeyLines,
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      `${readingResult.fileName.replace(/\.pdf$/i, '')}-reading-analysis.json`
    );
  };

  const copyReadingIndex = async () => {
    if (!readingResult) return;
    const text = filteredReadingKeyLines.map((k) => `Page ${k.pageNumber}: ${k.text}`).join('\n');
    try {
      await navigator.clipboard.writeText(text || 'No headings extracted.');
      setReadingCopied(true);
      setTimeout(() => setReadingCopied(false), 1800);
    } catch {
      // ignore clipboard permission restriction
    }
  };

  const exportReadingPdf = async () => {
    if (!readingResult) return;
    const updated = {
      ...readingResult,
      wpm: readingWpm,
      readingTimeMinutes: effectiveReadingMinutes,
      keyLines: filteredReadingKeyLines,
    };
    const blob = await exportReadingNotesPdf(updated);
    downloadBlob(blob, `${readingResult.fileName.replace(/\.pdf$/i, '')}-reading-notes.pdf`);
  };

  // --------------------------------------------------------------------------
  // Handlers: Tool 4 (Booklet & Duplex Print Simulator)
  // --------------------------------------------------------------------------
  const handleSelectBookletFile = async (file: File) => {
    setErrorMsg(null);
    setBookletOutput(null);
    if (!file || file.size === 0) {
      setErrorMsg(isHi ? 'यह PDF फ़ाइल खाली (0 KB) है। कृपया सही PDF चुनें।' : 'Selected PDF file is empty (0 bytes). Please choose a valid PDF.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorMsg(isHi ? 'कृपया बुकलेट/डुप्लेक्स सिमुलेशन के लिए केवल मान्य PDF फ़ाइल चुनें।' : 'Please select a valid PDF file for Booklet / Duplex simulation.');
      return;
    }
    setBookletFile(file);
    setBusy(true);
    setProgress(25);
    setStageMsg(isHi ? 'पेज संख्या जाँची जा रही है...' : 'Inspecting page count...');
    try {
      let count = 0;
      try {
        const { countPdfPagesUltraFast } = await import(
          '../utilities/processors/heavyEngines/ultraScaleSplitEngine'
        );
        const fastCount = await countPdfPagesUltraFast(file);
        if (fastCount > 0) count = fastCount;
      } catch {
        // fallback below
      }
      if (count <= 0 && file.size > 20 * 1024 * 1024) {
        try {
          const { countPdfPagesDiskSliced } = await import(
            '../utilities/processors/heavyEngines/diskSlicePdfSplitter'
          );
          const sliced = await countPdfPagesDiskSliced(file);
          if (sliced > 0) count = sliced;
        } catch {
          // fallback below
        }
      }
      if (count <= 0) {
        const { getPdfLib } = await import('../utilities/processors/shared');
        const { PDFDocument } = await getPdfLib();
        const doc = await PDFDocument.load(new Uint8Array(await file.arrayBuffer()), {
          ignoreEncryption: true,
        });
        count = doc.getPageCount();
      }
      setBookletPageCount(count);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read PDF.');
    } finally {
      setBusy(false);
    }
  };

  const liveSheetPlan = useMemo(() => {
    if (bookletPageCount <= 0) return [];
    const trimmed = bookletPageRange.trim();
    const selectedNums =
      trimmed && trimmed.toLowerCase() !== 'all'
        ? parsePageRangeList(trimmed, bookletPageCount)
        : null;
    const effectiveCount = selectedNums ? selectedNums.length : bookletPageCount;
    if (effectiveCount <= 0) return [];
    const rawPlan = computePrintSheetPlan(effectiveCount, bookletMode, bookletRtlBinding);
    if (!selectedNums) return rawPlan;
    const mapSlot = (slot: number | null) =>
      slot && slot >= 1 && slot <= selectedNums.length ? selectedNums[slot - 1] : null;
    return rawPlan.map((sh) => ({
      ...sh,
      frontPages: sh.frontPages.map(mapSlot),
      backPages: sh.backPages.map(mapSlot),
    }));
  }, [bookletPageCount, bookletMode, bookletRtlBinding, bookletPageRange]);

  const runBookletGenerator = async () => {
    if (!bookletFile) return;
    setBusy(true);
    setErrorMsg(null);
    setProgress(12);
    setStageMsg(isHi ? 'प्रिंट-रेडी बुकलेट/डुप्लेक्स PDF बन रही है...' : 'Generating print-ready PDF...');
    try {
      const res = await generateBookletOrDuplexPdf(
        bookletFile,
        {
          mode: bookletMode,
          paperSize: bookletPaper,
          orientation: bookletOrientation,
          marginMm: bookletMarginMm,
          gutterMm: bookletGutterMm,
          drawCutGuides: bookletCutGuides,
          reverseBackSideForManualDuplex: bookletReverseBack,
          pageRange: bookletPageRange,
          rtlBinding: bookletRtlBinding,
          stampSheetNumbers: bookletStampNumbers,
          customFileName: bookletCustomFileName,
        },
        (p, m) => {
          setProgress(p);
          setStageMsg(m);
        }
      );
      setBookletOutput(res);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'प्रोसेसिंग रद्द कर दी गई।' : 'Processing cancelled.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to build print layout.');
      }
    } finally {
      setBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handlers: Tool 5 (Zero-Trace Privacy Sanitizer)
  // --------------------------------------------------------------------------
  const handleSelectPrivacyFile = async (file: File) => {
    if (!file || file.size === 0) {
      setErrorMsg(isHi ? 'यह PDF फ़ाइल खाली (0 bytes) है।' : 'This PDF file is empty (0 bytes).');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorMsg(isHi ? 'कृपया एक मान्य PDF फ़ाइल चुनें।' : 'Please select a valid PDF file.');
      return;
    }
    setErrorMsg(null);
    setPrivacyResult(null);
    setPrivacyOutputFilename('');
    setPrivacyFile(file);
    setBusy(true);
    setStageMsg(isHi ? 'मेटाडेटा और छिपे डेटा की जाँच हो रही है...' : 'Inspecting metadata & hidden fields...');
    try {
      const info = await inspectPdfPrivacy(file);
      setPrivacyInspection(info);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'जाँच रद्द की गई' : 'Inspection cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to inspect PDF metadata.');
      }
    } finally {
      setBusy(false);
    }
  };

  const runPrivacySanitizer = async () => {
    if (!privacyFile) return;
    setBusy(true);
    setErrorMsg(null);
    setProgress(15);
    setStageMsg(isHi ? 'छिपा डेटा व मेटाडेटा हटाया जा रहा है...' : 'Scrubbing metadata & hidden traces...');
    try {
      const res = await sanitizePdfZeroTrace(
        privacyFile,
        {
          stripMetadata: stripMeta,
          stripAnnotations: stripAnnots,
          stripFormFields: stripForms,
          stripHiddenActionsAndXmp: stripHidden,
          rasterizeZeroTrace: privacyRasterize,
          customTitle: privacyCustomTitle,
          customAuthor: privacyCustomAuthor,
          outputFilename: privacyOutputFilename,
        },
        (p, m) => {
          setProgress(p);
          setStageMsg(m);
        }
      );
      setPrivacyResult(res);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'क्लीनअप रद्द किया गया' : 'Sanitization cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to sanitize PDF.');
      }
    } finally {
      setBusy(false);
    }
  };

  const exportPrivacyCertificate = (format: 'txt' | 'json') => {
    if (!privacyResult) return;
    const baseName = privacyResult.fileName.replace(/\.pdf$/i, '');
    if (format === 'json') {
      const payload = {
        certificate: 'Zero-Trace PDF Privacy Sanitization Audit',
        timestampUtc: new Date().toISOString(),
        outputFile: privacyResult.fileName,
        beforeSha256: privacyResult.beforeSha256,
        afterSha256: privacyResult.afterSha256,
        before: privacyResult.before,
        after: privacyResult.after,
        removedItems: privacyResult.removedItems,
      };
      downloadBlob(
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
        `${baseName}-privacy-audit.json`
      );
      return;
    }

    const lines = [
      'ZERO-TRACE PDF PRIVACY SANITIZATION CERTIFICATE',
      `Generated (UTC): ${new Date().toISOString()}`,
      `Output File: ${privacyResult.fileName}`,
      `Original Size: ${formatBytes(privacyResult.before.fileSize)} -> Clean Size: ${formatBytes(privacyResult.after.fileSize)}`,
      `Before SHA-256: ${privacyResult.beforeSha256}`,
      `After  SHA-256: ${privacyResult.afterSha256}`,
      '',
      `Annotations: ${privacyResult.before.annotationsCount} -> ${privacyResult.after.annotationsCount}`,
      `Form Fields: ${privacyResult.before.formFieldsCount} -> ${privacyResult.after.formFieldsCount}`,
      `XMP XML Stream: ${privacyResult.before.hasXmpMetadata ? 'Present' : 'None'} -> ${privacyResult.after.hasXmpMetadata ? 'Present' : 'Clean'}`,
      `Actions / JS: ${privacyResult.before.hasOpenActionOrJs ? 'Present' : 'None'} -> ${privacyResult.after.hasOpenActionOrJs ? 'Present' : 'Clean'}`,
      '',
      '=== SCRUBBED / SANITIZED ITEMS ===',
      ...privacyResult.removedItems.map((it) => `- ${it}`),
    ];
    downloadBlob(
      new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
      `${baseName}-privacy-audit.txt`
    );
  };

  // --------------------------------------------------------------------------
  // Handlers: Tool 6 (Spot the Difference Comparator)
  // --------------------------------------------------------------------------
  const handleSelectDiffFile = (slot: 'A' | 'B', file: File) => {
    if (!file || file.size === 0) {
      setErrorMsg(isHi ? 'यह PDF फ़ाइल खाली (0 bytes) है।' : 'Selected PDF file is empty (0 bytes).');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorMsg(isHi ? 'कृपया तुलना के लिए केवल मान्य PDF फ़ाइल चुनें।' : 'Please select a valid PDF file for comparison.');
      return;
    }
    const maxDiffMb = isLowMemoryMobileDevice() ? 75 : 200;
    if (file.size > maxDiffMb * 1024 * 1024) {
      setErrorMsg(
        isHi
          ? `यह PDF ${formatBytes(file.size)} की है। इस डिवाइस पर स्मूद तुलना के लिए अधिकतम ${maxDiffMb} MB तक की PDF चुनें।`
          : `This PDF is ${formatBytes(file.size)}. For smooth visual diff on this device, please select a PDF up to ${maxDiffMb} MB.`
      );
      return;
    }
    setErrorMsg(null);
    setDiffResult(null);
    if (slot === 'A') setDiffFileA(file);
    else setDiffFileB(file);
  };

  const runSpotDiff = async () => {
    if (!diffFileA || !diffFileB) return;
    setBusy(true);
    setErrorMsg(null);
    setProgress(8);
    setStageMsg(isHi ? 'दोनों PDF के हर पेज की तुलना हो रही है...' : 'Comparing pages visually & by text...');
    try {
      const res = await runSpotTheDifferencePdfs(
        diffFileA,
        diffFileB,
        diffSensitivity,
        (p, m) => {
          setProgress(p);
          setStageMsg(m);
        },
        {
          pageRange: diffPageRange,
          highlightColor: diffHighlightColor,
          ignoreWhitespaceCase: diffIgnoreWhitespace,
        }
      );
      setDiffResult(res);
      const firstChanged = res.pages.find((p) => p.hasChange);
      setSelectedDiffPage(firstChanged ? firstChanged.pageNumber : res.pages[0]?.pageNumber || 1);
    } catch (err) {
      if (isProcessingCancelledError(err)) {
        setStageMsg(isHi ? 'तुलना रद्द की गई' : 'Comparison cancelled');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Comparison failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const visibleDiffPages = useMemo(() => {
    if (!diffResult) return [];
    return onlyChangedPages ? diffResult.pages.filter((p) => p.hasChange) : diffResult.pages;
  }, [diffResult, onlyChangedPages]);

  const activeDiffPageObj = useMemo(() => {
    if (!diffResult) return null;
    return diffResult.pages.find((p) => p.pageNumber === selectedDiffPage) || visibleDiffPages[0] || diffResult.pages[0] || null;
  }, [diffResult, selectedDiffPage, visibleDiffPages]);

  const handleExportChangedOnlyPdf = async () => {
    if (!diffFileB || !diffResult) return;
    const changedNums = diffResult.pages
      .filter((p) => p.hasChange && p.status !== 'removed-from-a')
      .map((p) => p.pageNumber);
    if (changedNums.length === 0) return;
    try {
      const { blob, fileName } = await exportChangedPagesPdf(diffFileB, changedNums);
      downloadBlob(blob, fileName);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not export changed pages.');
    }
  };

  const handleExportVisualDiffPdf = async () => {
    if (!diffResult) return;
    try {
      const { blob, fileName } = await exportVisualDiffReportPdf(diffResult);
      downloadBlob(blob, fileName);
    } catch (err) {
      if (!isProcessingCancelledError(err)) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not export visual diff report.');
      }
    }
  };

  const handleExportDiffCsv = () => {
    if (!diffResult) return;
    const esc = (v: string | number | boolean) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
      ['Page', 'Status', 'Changed', 'VisualDiffPercent', 'Summary'].join(','),
      ...diffResult.pages.map((p) =>
        [p.pageNumber, p.status, p.hasChange ? 'Yes' : 'No', `${p.changePercent}%`, p.textSummary].map(esc).join(',')
      ),
    ];
    downloadBlob(
      new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' }),
      `pdf-diff-summary.csv`
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
      {/* Top Breadcrumb & Tool Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-white dark:bg-[#07152b] text-[#172b4d] dark:text-slate-200 border border-slate-200 dark:border-slate-800 hover:border-[#2463c5] dark:hover:border-cyan-400 transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isHi ? 'सभी टूल्स पर वापस जाएँ' : 'Back to All Tools'}</span>
        </button>

        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{isHi ? '100% ब्राउज़र में · कोई अपलोड नहीं' : '100% In-Browser · Zero Server Upload'}</span>
          </div>
          {onToggleFavorite && (
            <button
              type="button"
              onClick={() => onToggleFavorite(tool.id)}
              className="w-9 h-9 rounded-xl bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-800 flex items-center justify-center hover:border-amber-400 transition cursor-pointer"
              aria-label="Toggle favorite"
            >
              <Star
                className={`w-4 h-4 ${
                  isFavorite ? 'text-amber-400 fill-amber-400' : 'text-slate-400'
                }`}
              />
            </button>
          )}
        </div>
      </div>

      {/* Tool Identity Banner */}
      <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 mb-6 shadow-xs flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="shrink-0">
          <ToolIcon name={tool.iconName} size={56} />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#172b4d] dark:text-white tracking-tight">
            {tool.name}
          </h1>
          <p className="text-xs sm:text-sm text-[#64748b] dark:text-slate-400 mt-1 leading-relaxed">
            {tool.description}
          </p>
        </div>
      </div>

      {/* Error Alert */}
      {errorMsg && (
        <div className="mb-5 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Download Confirmation Toast with Direct Save Backup Link */}
      {downloadToast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 left-5 sm:left-auto z-50 max-w-md px-4 py-3 rounded-xl shadow-lg border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            downloadToast.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/95 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
              : 'bg-rose-50 dark:bg-rose-950/95 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {downloadToast.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <span className="truncate">{downloadToast.text}</span>
          </div>
          {downloadToast.directUrl && downloadToast.directFilename && (
            <a
              href={downloadToast.directUrl}
              download={downloadToast.directFilename}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-current/20 text-[11px] font-semibold hover:opacity-90 transition-opacity"
            >
              <Download className="w-3 h-3" />
              {isHi ? 'डायरेक्ट सेव' : 'Direct Save'}
            </a>
          )}
        </div>
      )}

      {/* Progress Bar */}
      {(() => {
        const activeSmartFiles: File[] =
          tool.id === 'exam-form-prepper'
            ? examItems.map((it) => it.file)
            : tool.id === 'pdf-clutter-stripper' && clutterFile
            ? [clutterFile]
            : tool.id === 'pdf-reading-analyzer' && readingFile
            ? [readingFile]
            : tool.id === 'booklet-duplex-simulator' && bookletFile
            ? [bookletFile]
            : tool.id === 'pdf-privacy-sanitizer' && privacyFile
            ? [privacyFile]
            : tool.id === 'spot-diff-pdf'
            ? [diffFileA, diffFileB].filter((f): f is File => Boolean(f))
            : [];
        return (
          <ProcessingProgressCard
            active={busy}
            completed={!busy && !errorMsg}
            progress={progress}
            stageMessage={stageMsg || (isHi ? 'प्रोसेसिंग जारी है...' : 'Processing...')}
            fileLabel={
              activeSmartFiles.length === 1
                ? activeSmartFiles[0].name
                : activeSmartFiles.length > 1
                ? `${activeSmartFiles[0].name} +${activeSmartFiles.length - 1}`
                : undefined
            }
            fileCount={activeSmartFiles.length}
            totalBytes={activeSmartFiles.reduce((sum, f) => sum + (f?.size || 0), 0)}
            currentLang={currentLang}
            onCancel={busy ? () => { terminateAllIsolatedHeavyWorkers(); } : undefined}
            cancelLabel={isHi ? 'रद्द करें' : 'Cancel'}
            className="mb-6"
          />
        );
      })()}

      {/* ==================================================================== */}
      {/* 1. EXAM & APPLICATION FORM SMART PREPPER                             */}
      {/* ==================================================================== */}
      {tool.id === 'exam-form-prepper' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
            <div
              onClick={() => examInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files?.length) handleAddExamFiles(e.dataTransfer.files);
              }}
              className="dropzone-staging p-8 text-center cursor-pointer"
            >
              <Upload className="w-9 h-9 mx-auto text-[#2463c5] dark:text-cyan-400 mb-3" />
              <p className="text-sm sm:text-base font-bold text-[#172b4d] dark:text-white">
                {isHi
                  ? 'एग्ज़ाम फ़ॉर्म डॉक्यूमेंट्स अपलोड करें (PDF, JPG, PNG)'
                  : 'Drop Exam & Application Documents (PDF, JPG, PNG)'}
              </p>
              <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1">
                {isHi
                  ? 'फ़ोटो, आधार, मार्कशीट और सर्टिफिकेट एक साथ चुनें — क्रम बदलें और तय KB के अंदर फ़िट करें'
                  : 'Add photo, ID proof, marksheets & certificates — reorder and fit strictly under your target KB limit'}
              </p>
              <input
                ref={examInputRef}
                type="file"
                multiple
                accept=".pdf,application/pdf,image/*,.jpg,.jpeg,.png,.webp,.heic,.heif"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) handleAddExamFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {examItems.length > 0 && (
              <div className="mt-6 space-y-5">
                {/* Document Sequence Editor */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <h2 className="text-sm font-bold text-[#172b4d] dark:text-white">
                      {isHi ? `दस्तावेज़ क्रम (${examItems.length} फ़ाइलें)` : `Document Sequence (${examItems.length} files)`}
                    </h2>
                    <div className="flex items-center gap-3">
                      {examItems.length > 1 && (
                        <button
                          type="button"
                          onClick={smartAutoOrderExamItems}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#2463c5] dark:text-cyan-400 hover:underline cursor-pointer"
                        >
                          <ArrowUpDown className="w-3.5 h-3.5" />
                          <span>{isHi ? 'स्मार्ट ऑटो-ऑर्डर (Photo → ID → Marksheet)' : 'Smart Auto-Order'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setExamItems([]);
                          setExamResult(null);
                        }}
                        className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        {isHi ? 'सभी हटाएँ' : 'Clear All'}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {examItems.map((it, idx) => (
                      <div
                        key={it.id}
                        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span className="w-7 h-7 rounded-lg bg-[#123568] dark:bg-[#2463c5] text-white text-xs font-mono font-bold flex items-center justify-center shrink-0 tabular-nums">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <input
                              type="text"
                              value={it.label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setExamItems((prev) =>
                                  prev.map((x) => (x.id === it.id ? { ...x, label: val } : x))
                                );
                              }}
                              className="w-full bg-transparent text-xs sm:text-sm font-bold text-[#172b4d] dark:text-white focus:outline-hidden border-b border-transparent focus:border-[#2463c5]"
                            />
                            <p className="text-[11px] text-[#64748b] dark:text-slate-400 truncate font-mono tabular-nums">
                              {it.file.name} · {formatBytes(it.file.size)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveExamItem(idx, -1)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-35 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === examItems.length - 1}
                            onClick={() => moveExamItem(idx, 1)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-35 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setExamItems((prev) => prev.filter((x) => x.id !== it.id))}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                            title="Remove"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Portal Quick Presets */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800 space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748b] dark:text-slate-400">
                    {isHi ? 'क्विक पोर्टल प्रीसेट (One-Click)' : 'Quick Exam Portal Presets'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      {
                        label: isHi ? 'पासपोर्ट फ़ोटो / साइन (<50 KB JPG)' : 'Photo / Sign (<50 KB JPG)',
                        kb: 50,
                        mode: 'separate-jpg-zip' as const,
                        gray: false,
                      },
                      {
                        label: isHi ? 'SSC / UPSC / बैंकिंग (<100 KB PDF)' : 'SSC / UPSC (<100 KB PDF)',
                        kb: 100,
                        mode: 'combined-pdf' as const,
                        gray: false,
                      },
                      {
                        label: isHi ? 'NEET / JEE / NTA (<200 KB PDF)' : 'NEET / JEE (<200 KB PDF)',
                        kb: 200,
                        mode: 'combined-pdf' as const,
                        gray: false,
                      },
                      {
                        label: isHi ? 'स्कॉलरशिप / डिजीलॉकर (<500 KB)' : 'Scholarship / Portal (<500 KB)',
                        kb: 500,
                        mode: 'separate-zip' as const,
                        gray: false,
                      },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setExamTargetKb(p.kb);
                          setExamOutputMode(p.mode);
                          setExamGrayscale(p.gray);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] dark:hover:border-cyan-400 text-[#172b4d] dark:text-slate-200 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Target KB & Settings Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="space-y-2.5">
                    <label className="block text-xs font-bold text-[#172b4d] dark:text-slate-200">
                      {isHi ? 'Exact Target Size सीमा (KB में)' : 'Exact Target Size Limit (KB)'}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {[20, 50, 100, 180, 200, 500].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setExamTargetKb(preset)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                            examTargetKb === preset
                              ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-[#172b4d] dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          &lt; {preset} KB
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={15}
                        max={5000}
                        value={examTargetKb}
                        onChange={(e) => setExamTargetKb(Math.max(15, Number(e.target.value) || 100))}
                        className="w-28 px-3 py-2 rounded-lg bg-white dark:bg-[#091a33] border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold"
                      />
                      <span className="text-xs text-[#64748b] dark:text-slate-400">
                        {isHi ? 'कस्टम KB (जैसे 90 KB या 180 KB)' : 'Custom KB limit (e.g., 90 or 180 KB)'}
                      </span>
                    </div>
                    <div className="pt-1">
                      <label className="block text-[11px] font-semibold text-[#64748b] dark:text-slate-400 mb-1">
                        {isHi ? 'कस्टम आउटपुट फ़ाइल नाम (वैकल्पिक)' : 'Custom Output File Name (Optional)'}
                      </label>
                      <input
                        type="text"
                        value={examCustomFileName}
                        onChange={(e) => setExamCustomFileName(e.target.value)}
                        placeholder={isHi ? 'जैसे: rahul-ssc-documents' : 'e.g. ssc-application-docs'}
                        className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-[#091a33] border border-slate-300 dark:border-slate-700 text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <label className="block text-xs font-bold text-[#172b4d] dark:text-slate-200">
                      {isHi ? 'आउटपुट फ़ॉर्मेट व ऑटो-क्लीन विकल्प' : 'Output Format & Auto-Clean Options'}
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setExamOutputMode('combined-pdf')}
                        className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition cursor-pointer ${
                          examOutputMode === 'combined-pdf'
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] dark:border-cyan-400 text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        {isHi ? '1 संयुक्त PDF' : '1 Combined PDF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setExamOutputMode('separate-zip')}
                        className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition cursor-pointer ${
                          examOutputMode === 'separate-zip'
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] dark:border-cyan-400 text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        {isHi ? 'अलग PDFs (ZIP)' : 'Separate PDFs'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setExamOutputMode('separate-jpg-zip')}
                        className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition cursor-pointer ${
                          examOutputMode === 'separate-jpg-zip'
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] dark:border-cyan-400 text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        {isHi ? 'शार्प JPGs (ZIP)' : 'Sharp JPGs (ZIP)'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={examAutoCrop}
                          onChange={(e) => setExamAutoCrop(e.target.checked)}
                          className="rounded accent-[#2463c5]"
                        />
                        <span>{isHi ? 'ऑटो-क्रॉप काले/फ़ालतू किनारे' : 'Auto-crop scan borders'}</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={examEnhance}
                          onChange={(e) => setExamEnhance(e.target.checked)}
                          className="rounded accent-[#2463c5]"
                        />
                        <span>{isHi ? 'शार्प टेक्स्ट क्लैरिटी' : 'Crisp readability boost'}</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={examGrayscale}
                          onChange={(e) => setExamGrayscale(e.target.checked)}
                          className="rounded accent-[#2463c5]"
                        />
                        <span>{isHi ? 'ग्रेस्केल (छोटा KB + शार्प)' : 'Grayscale (tiny KB & crisp)'}</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={examPageSize === 'A4'}
                          onChange={(e) => setExamPageSize(e.target.checked ? 'A4' : 'Original')}
                          className="rounded accent-[#2463c5]"
                        />
                        <span>{isHi ? 'स्टैंडर्ड A4 फ़िट' : 'Standard A4 fit'}</span>
                      </label>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={runExamPrepper}
                  className="btn-primary-studio w-full sm:w-auto"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {isHi
                      ? `फ़ॉर्म-रेडी पैकेट बनाएँ (≤ ${examTargetKb} KB)`
                      : `Build Form-Ready Packet (≤ ${examTargetKb} KB)`}
                  </span>
                </button>
              </div>
            )}
          </div>

          {examResult && (
            <div className="bg-white dark:bg-[#07152b] border border-emerald-300/70 dark:border-emerald-700/60 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  {examResult.previewUrl && (
                    <img
                      src={examResult.previewUrl}
                      alt="Prepared preview"
                      className="w-12 h-16 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  )}
                  <div>
                    <div className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-bold text-sm">
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                      <span>
                        {examResult.withinLimit
                          ? isHi
                            ? `सफल! तय सीमा (${examTargetKb} KB) के अंदर तैयार`
                            : `Ready! Strictly within your ${examTargetKb} KB portal limit`
                          : isHi
                            ? `अधिकतम संभावित कम्प्रेशन लागू (${formatBytes(examResult.finalBytes)})`
                            : `Maximum readable compression applied (${formatBytes(examResult.finalBytes)})`}
                      </span>
                    </div>
                    <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1 font-mono tabular-nums">
                      {examResult.fileName} · {formatBytes(examResult.originalBytes)} → {formatBytes(examResult.finalBytes)} · {examResult.totalPages} pages
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={exportExamReportTxt}
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                  >
                    {isHi ? 'रिपोर्ट (.TXT)' : 'Report (.TXT)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadBlob(examResult.blob, examResult.fileName)}
                    className="btn-primary-studio"
                  >
                    <Download className="w-4 h-4" />
                    <span>{isHi ? 'तैयार फ़ाइल डाउनलोड करें' : `Download ${examOutputMode === 'combined-pdf' ? 'PDF' : 'ZIP'}`}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-t border-slate-200 dark:border-slate-800">
                  <thead>
                    <tr className="text-[#64748b] dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">{isHi ? 'दस्तावेज़' : 'Document'}</th>
                      <th className="py-2 pr-3">{isHi ? 'पेज' : 'Pages'}</th>
                      <th className="py-2 pr-3">{isHi ? 'अंतिम साइज़' : 'Final Size'}</th>
                      <th className="py-2 pr-3">{isHi ? 'स्थिति' : 'Status'}</th>
                      {examResult.reports.some((r) => r.blob) && (
                        <th className="py-2 text-right">{isHi ? 'अलग डाउनलोड' : 'Direct File'}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {examResult.reports.map((r, i) => (
                      <tr key={i}>
                        <td className="py-2 pr-3 font-mono tabular-nums">{i + 1}</td>
                        <td className="py-2 pr-3 font-semibold text-[#172b4d] dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            {r.previewUrl && (
                              <img
                                src={r.previewUrl}
                                alt={r.label}
                                className="w-7 h-9 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0"
                              />
                            )}
                            <span>{r.label}</span>
                          </div>
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{r.pages}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{formatBytes(r.finalBytes)}</td>
                        <td className="py-2 pr-3 font-semibold text-emerald-700 dark:text-emerald-400">
                          {r.withinLimit ? (isHi ? '✓ लिमिट के अंदर' : '✓ Within Limit') : isHi ? 'न्यूनतम साइज़' : 'Min Size'}
                        </td>
                        {examResult.reports.some((x) => x.blob) && (
                          <td className="py-2 text-right">
                            {r.blob && (
                              <button
                                type="button"
                                onClick={() => downloadBlob(r.blob!, r.name)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#2463c5] hover:text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>{isHi ? 'सेव' : 'Save'}</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 2. PDF CLUTTER & AD/WATERMARK STRIPPER                               */}
      {/* ==================================================================== */}
      {tool.id === 'pdf-clutter-stripper' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
            {!clutterFile ? (
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleSelectClutterFile(f);
                }}
                className="dropzone-staging p-10 text-center block cursor-pointer"
              >
                <Upload className="w-9 h-9 mx-auto text-[#2463c5] dark:text-cyan-400 mb-3" />
                <p className="text-sm sm:text-base font-bold text-[#172b4d] dark:text-white">
                  {isHi ? 'PDF अपलोड या ड्रैग-ड्रॉप करें (हेडर, फ़ुटर और खाली पन्ने हटाने के लिए)' : 'Upload or Drag & Drop PDF to Strip Headers, Footers & Blank Pages'}
                </p>
                <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1">
                  {isHi ? 'अप्लाई करने से पहले लाइव प्रीव्यू देखें कि कौन-सा हिस्सा हटेगा' : 'Preview red removal zones and auto-detected blank pages before applying'}
                </p>
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) handleSelectClutterFile(e.target.files[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Live Visual Box Preview */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#172b4d] dark:text-white inline-flex items-center gap-1.5">
                      <Eye className="w-4 h-4 text-[#2463c5] dark:text-cyan-400" />
                      {isHi ? 'अप्लाई करने से पहले प्रीव्यू (लाल हिस्सा साफ़ होगा)' : 'Preview Before Apply (Red Area Will Be Stripped)'}
                    </span>
                    {clutterScan && (
                      <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
                        <button
                          type="button"
                          disabled={clutterPreviewPage <= 1}
                          onClick={() => handleChangeClutterPreviewPage(clutterPreviewPage - 1)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                        >
                          Prev
                        </button>
                        <span>
                          {clutterPreviewPage} / {clutterScan.pageCount}
                        </span>
                        <button
                          type="button"
                          disabled={clutterPreviewPage >= clutterScan.pageCount}
                          onClick={() => handleChangeClutterPreviewPage(clutterPreviewPage + 1)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="relative bg-slate-100 dark:bg-slate-900 rounded-xl p-3 border border-slate-200 dark:border-slate-800 flex justify-center">
                    {clutterPreviewUrl ? (
                      <div className="relative inline-block max-w-full overflow-hidden rounded-lg shadow-sm border border-slate-300 dark:border-slate-700">
                        <img
                          src={clutterPreviewUrl}
                          alt="PDF page preview"
                          className="max-h-[460px] w-auto block select-none"
                        />
                        {clutterZones.topPercent > 0 && (
                          <div
                            style={{ height: `${clutterZones.topPercent}%` }}
                            className="absolute top-0 left-0 right-0 bg-rose-500/35 border-b-2 border-dashed border-rose-600 pointer-events-none"
                          />
                        )}
                        {clutterZones.bottomPercent > 0 && (
                          <div
                            style={{ height: `${clutterZones.bottomPercent}%` }}
                            className="absolute bottom-0 left-0 right-0 bg-rose-500/35 border-t-2 border-dashed border-rose-600 pointer-events-none"
                          />
                        )}
                        {clutterZones.leftPercent > 0 && (
                          <div
                            style={{ width: `${clutterZones.leftPercent}%` }}
                            className="absolute top-0 bottom-0 left-0 bg-rose-500/35 border-r-2 border-dashed border-rose-600 pointer-events-none"
                          />
                        )}
                        {clutterZones.rightPercent > 0 && (
                          <div
                            style={{ width: `${clutterZones.rightPercent}%` }}
                            className="absolute top-0 bottom-0 right-0 bg-rose-500/35 border-l-2 border-dashed border-rose-600 pointer-events-none"
                          />
                        )}
                      </div>
                    ) : (
                      <div className="py-20 text-xs text-slate-400">Rendering preview...</div>
                    )}
                  </div>
                </div>

                {/* Controls Column */}
                <div className="lg:col-span-5 space-y-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#64748b] dark:text-slate-400 truncate max-w-[200px]">
                      {clutterFile.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setClutterFile(null);
                        setClutterScan(null);
                        setClutterResult(null);
                      }}
                      className="text-xs font-semibold text-[#2463c5] dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      {isHi ? 'दूसरी PDF चुनें' : 'Change PDF'}
                    </button>
                  </div>

                  {/* Sliders & Smart Presets */}
                  <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-[#172b4d] dark:text-white flex items-center gap-1.5">
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        {isHi ? 'हेडर / फ़ुटर / साइड रिमूवल ज़ोन' : 'Header / Footer / Margin Strip Zones'}
                      </h3>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleAutoDetectClutterZones}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#123568] dark:bg-[#2463c5] text-white hover:opacity-90 cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>{isHi ? 'ऑटो-डिटेक्ट' : 'Auto-Detect'}</span>
                      </button>
                    </div>

                    {clutterAutoDetectNote && (
                      <p className="text-[11px] font-semibold text-[#2463c5] dark:text-cyan-300">
                        {clutterAutoDetectNote}
                      </p>
                    )}

                    {/* Quick Zone Presets */}
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: isHi ? 'सिर्फ हेडर' : 'Header Only', z: { topPercent: 9, bottomPercent: 0, leftPercent: 0, rightPercent: 0 } },
                        { label: isHi ? 'सिर्फ फ़ुटर' : 'Footer Only', z: { topPercent: 0, bottomPercent: 9, leftPercent: 0, rightPercent: 0 } },
                        { label: isHi ? 'हेडर + फ़ुटर' : 'Header+Footer', z: { topPercent: 8, bottomPercent: 8, leftPercent: 0, rightPercent: 0 } },
                        { label: isHi ? 'चारों किनारे' : 'All 4 Sides', z: { topPercent: 7, bottomPercent: 7, leftPercent: 5, rightPercent: 5 } },
                        { label: isHi ? 'रीसेट' : 'Reset', z: { topPercent: 0, bottomPercent: 0, leftPercent: 0, rightPercent: 0 } },
                      ].map((pr) => (
                        <button
                          key={pr.label}
                          type="button"
                          onClick={() => setClutterZones(pr.z)}
                          className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                        >
                          {pr.label}
                        </button>
                      ))}
                    </div>

                    {(
                      [
                        ['topPercent', isHi ? 'ऊपरी हेडर (Top)' : 'Top Header Strip'],
                        ['bottomPercent', isHi ? 'निचला फ़ुटर (Bottom)' : 'Bottom Footer Strip'],
                        ['leftPercent', isHi ? 'बायाँ किनारा (Left)' : 'Left Side Strip'],
                        ['rightPercent', isHi ? 'दायाँ किनारा (Right)' : 'Right Side Strip'],
                      ] as Array<[keyof ClutterZones, string]>
                    ).map(([key, label]) => (
                      <div key={key} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-[#475569] dark:text-slate-300">{label}</span>
                          <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                            {clutterZones[key]}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={30}
                          value={clutterZones[key]}
                          onChange={(e) =>
                            setClutterZones((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                          }
                          className="w-full accent-[#2463c5]"
                        />
                      </div>
                    ))}

                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setClutterMode('mask-white')}
                        className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                          clutterMode === 'mask-white'
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        {isHi ? 'व्हाइटआउट (साइज़ सेम)' : 'Whiteout Mask'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setClutterMode('crop-trim')}
                        className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                          clutterMode === 'crop-trim'
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        {isHi ? 'क्रॉप करके काटें' : 'Crop Trim Area'}
                      </button>
                    </div>

                    {/* Apply Scope Selector */}
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                      <label className="block text-[11px] font-bold text-[#475569] dark:text-slate-300">
                        {isHi ? 'ज़ोन किन पन्नों पर लागू हो:' : 'Apply Strip Zones To:'}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            ['all', isHi ? 'सभी पेज' : 'All Pages'],
                            ['skip-first', isHi ? 'कवर छोड़ें (P1)' : 'Skip Cover (P1)'],
                            ['odd', isHi ? 'Odd पेज' : 'Odd'],
                            ['even', isHi ? 'Even पेज' : 'Even'],
                            ['custom', isHi ? 'कस्टम रेंज' : 'Custom'],
                          ] as Array<[typeof clutterZoneScope, string]>
                        ).map(([sc, lbl]) => (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => setClutterZoneScope(sc)}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                              clutterZoneScope === sc
                                ? 'bg-[#123568] dark:bg-[#2463c5] text-white border-[#123568]'
                                : 'bg-white dark:bg-[#07152b] border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-300'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                      {clutterZoneScope === 'custom' && (
                        <input
                          type="text"
                          value={clutterCustomRange}
                          onChange={(e) => setClutterCustomRange(e.target.value)}
                          placeholder="e.g. 2-15, 20"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 text-xs font-mono"
                        />
                      )}
                    </div>
                  </div>

                  {/* Blank / Near-Empty Pages */}
                  {clutterScan && (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold text-[#172b4d] dark:text-white">
                          {isHi
                            ? `खाली / लगभग खाली पन्ने (${clutterScan.detectedBlankPages.length} मिले)`
                            : `Blank / Near-Empty Pages (${clutterScan.detectedBlankPages.length} detected)`}
                        </h3>
                        {clutterRemovePages.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setClutterRemovePages([])}
                            className="text-[11px] font-semibold text-[#2463c5] dark:text-cyan-400 hover:underline cursor-pointer"
                          >
                            {isHi ? 'सब अनचेक करें' : 'Keep All'}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="text-[#64748b] dark:text-slate-400 shrink-0">
                          {isHi ? `थ्रेशोल्ड (≤ ${clutterWordThreshold} शब्द):` : `Threshold (≤ ${clutterWordThreshold} words):`}
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={20}
                          value={clutterWordThreshold}
                          onChange={(e) => setClutterWordThreshold(Number(e.target.value))}
                          className="flex-1 accent-[#2463c5]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => clutterFile && handleSelectClutterFile(clutterFile, clutterWordThreshold)}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
                        >
                          {isHi ? 'री-स्कैन' : 'Re-Scan'}
                        </button>
                      </div>

                      {clutterScan.detectedBlankPages.length === 0 ? (
                        <p className="text-xs text-[#64748b] dark:text-slate-400">
                          {isHi ? 'कोई खाली पन्ना नहीं मिला।' : 'No blank or near-empty pages detected.'}
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                          {clutterScan.candidates
                            .filter((c) => c.reason !== 'normal')
                            .map((c) => {
                              const checked = clutterRemovePages.includes(c.pageNumber);
                              return (
                                <button
                                  key={c.pageNumber}
                                  type="button"
                                  onClick={() =>
                                    setClutterRemovePages((prev) =>
                                      prev.includes(c.pageNumber)
                                        ? prev.filter((p) => p !== c.pageNumber)
                                        : [...prev, c.pageNumber]
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-xs font-mono border cursor-pointer ${
                                    checked
                                      ? 'bg-rose-600 text-white border-rose-600'
                                      : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  P{c.pageNumber} ({c.wordCount}w)
                                </button>
                              );
                            })}
                        </div>
                      )}
                      {clutterScan.scanTruncated && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-lg px-2.5 py-1.5">
                          {isHi
                            ? `तेज़ स्पीड के लिए पहले ${clutterScan.scannedPagesCount} पन्नों में खाली पन्ने स्कैन किए गए (ज़ोन क्लीनिंग सभी ${clutterScan.pageCount} पन्नों पर लागू होगी)।`
                            : `Blank scan checked first ${clutterScan.scannedPagesCount} pages for speed (zone stripping still applies to all ${clutterScan.pageCount} pages).`}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-[#172b4d] dark:text-slate-300 mb-1">
                      {isHi ? 'आउटपुट फ़ाइल नाम (वैकल्पिक)' : 'Output Filename (Optional)'}
                    </label>
                    <input
                      type="text"
                      value={clutterOutputFilename}
                      onChange={(e) => setClutterOutputFilename(e.target.value)}
                      placeholder={isHi ? 'डिफ़ॉल्ट: <filename>-cleaned.pdf' : 'Defaults to <filename>-cleaned.pdf'}
                      className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-[#172b4d] dark:text-white"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={runClutterStrip}
                    className="btn-primary-studio w-full"
                  >
                    <Layers className="w-4 h-4" />
                    <span>{isHi ? 'साफ़ PDF तैयार करें' : 'Apply & Generate Clean PDF'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {clutterResult && (
            <div className="bg-white dark:bg-[#07152b] border border-emerald-300/70 dark:border-emerald-700/60 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5" />
                  {isHi ? 'PDF सफलतापूर्वक साफ़ हो गई!' : 'PDF Cleaned Successfully!'}
                </p>
                <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1">
                  {isHi ? 'पन्ने:' : 'Pages:'} <strong className="font-mono">{clutterResult.originalPages} → {clutterResult.finalPages}</strong>
                  {' · '}
                  {isHi ? 'ज़ोन साफ़ हुए:' : 'Zones applied:'} <strong className="font-mono">{clutterResult.affectedPagesCount}p</strong>
                  {' · '}
                  {isHi ? 'हटाए गए खाली पन्ने:' : 'Removed blanks:'}{' '}
                  <strong className="font-mono">
                    {clutterResult.removedPages.length > 0 ? clutterResult.removedPages.join(', ') : '0'}
                  </strong>
                  {clutterResult.cleanedZonesLabel.length > 0 && (
                    <> · {clutterResult.cleanedZonesLabel.join(', ')}</>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {clutterResult.removedBlankBlob && clutterResult.removedBlankFileName && (
                  <button
                    type="button"
                    onClick={() => downloadBlob(clutterResult.removedBlankBlob!, clutterResult.removedBlankFileName!)}
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                  >
                    {isHi ? 'हटाए गए पन्नों की PDF' : 'Removed Pages PDF'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={exportClutterSummaryTxt}
                  className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                >
                  {isHi ? 'समरी (.TXT)' : 'Summary (.TXT)'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadBlob(clutterResult.blob, clutterResult.fileName)}
                  className="btn-primary-studio"
                >
                  <Download className="w-4 h-4" />
                  <span>{isHi ? 'साफ़ PDF डाउनलोड करें' : 'Download Cleaned PDF'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 3. READING TIME, DENSITY & KEY-LINE HIGHLIGHTER                      */}
      {/* ==================================================================== */}
      {tool.id === 'pdf-reading-analyzer' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
            {!readingFile ? (
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleSelectReadingFile(f);
                }}
                className="dropzone-staging p-10 text-center block cursor-pointer"
              >
                <BookOpen className="w-9 h-9 mx-auto text-[#2463c5] dark:text-cyan-400 mb-3" />
                <p className="text-sm sm:text-base font-bold text-[#172b4d] dark:text-white">
                  {isHi ? 'लंबी PDF या नोट्स अपलोड करें या ड्रैग-ड्रॉप करें' : 'Upload or Drag & Drop Long Report, Book, or Study Notes PDF'}
                </p>
                <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1">
                  {isHi ? 'रीडिंग टाइम, पेज-वाइज़ डेंसिटी मैप और मुख्य हेडिंग्स तुरंत देखें' : 'Instant word count, reading time estimate, page density map & heading index'}
                </p>
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) handleSelectReadingFile(e.target.files[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-[#172b4d] dark:text-white">{readingFile.name}</p>
                    <p className="text-xs text-[#64748b] dark:text-slate-400 font-mono tabular-nums">
                      {formatBytes(readingFile.size)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[#64748b] dark:text-slate-400">
                      {isHi ? 'पढ़ने की गति:' : 'Speed:'}
                    </span>
                    {[
                      { label: isHi ? 'धीमी (150)' : '150 WPM', val: 150 },
                      { label: isHi ? 'सामान्य (220)' : '220 WPM', val: 220 },
                      { label: isHi ? 'तेज़ (300)' : '300 WPM', val: 300 },
                    ].map((sp) => (
                      <button
                        key={sp.val}
                        type="button"
                        onClick={() => setReadingWpm(sp.val)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          readingWpm === sp.val
                            ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-[#475569] dark:text-slate-300'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setReadingFile(null);
                        setReadingResult(null);
                      }}
                      className="text-xs font-semibold text-[#2463c5] dark:text-cyan-400 hover:underline ml-2 cursor-pointer"
                    >
                      {isHi ? 'बदलें' : 'Change'}
                    </button>
                  </div>
                </div>

                {/* Extra Inputs: Custom WPM Slider, Daily Study Plan & Chapter Page Range */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                  <div>
                    <div className="flex justify-between font-semibold mb-1">
                      <span className="text-[#475569] dark:text-slate-300">{isHi ? 'कस्टम गति (WPM)' : 'Custom Reading Speed'}</span>
                      <span className="font-mono font-bold text-[#2463c5] dark:text-cyan-400">{readingWpm} WPM</span>
                    </div>
                    <input
                      type="range"
                      min={100}
                      max={450}
                      step={10}
                      value={readingWpm}
                      onChange={(e) => setReadingWpm(Number(e.target.value))}
                      className="w-full accent-[#2463c5]"
                    />
                  </div>

                  <div>
                    <span className="block font-semibold text-[#475569] dark:text-slate-300 mb-1">
                      {isHi ? 'रोज़ पढ़ने का समय (Study Plan)' : 'Daily Study Goal'}
                    </span>
                    <div className="flex gap-1.5">
                      {[10, 20, 30, 60].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setReadingDailyMins(m)}
                          className={`flex-1 py-1.5 rounded-lg font-mono font-bold text-[11px] cursor-pointer ${
                            readingDailyMins === m
                              ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-[#475569] dark:text-slate-300'
                          }`}
                        >
                          {m}m/d
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="block font-semibold text-[#475569] dark:text-slate-300 mb-1">
                      {isHi ? 'पेज रेंज फ़िल्टर (जैसे 1-20 या All)' : 'Chapter / Page Range'}
                    </span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={readingPageRange}
                        onChange={(e) => setReadingPageRange(e.target.value)}
                        placeholder={isHi ? 'All या 1-20' : 'All or 1-20'}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#091a33] border border-slate-300 dark:border-slate-700 font-mono text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => readingFile && handleSelectReadingFile(readingFile, readingWpm, readingPageRange)}
                        className="px-3 py-1.5 rounded-lg bg-[#123568] dark:bg-[#2463c5] text-white font-semibold cursor-pointer"
                      >
                        {isHi ? 'जाँचें' : 'Analyze'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {readingResult && (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
                {[
                  {
                    label: isHi ? 'अनुमानित रीडिंग टाइम' : 'Reading Time',
                    value: `${effectiveReadingMinutes} min`,
                    sub: `${readingWpm} WPM`,
                  },
                  {
                    label: isHi ? 'स्टडी प्लान' : 'Days to Finish',
                    value: `${readingDaysToFinish} ${isHi ? 'दिन' : 'day(s)'}`,
                    sub: `@ ${readingDailyMins} min/day`,
                  },
                  {
                    label: isHi ? 'कुल शब्द (Words)' : 'Total Words',
                    value: readingResult.totalWords.toLocaleString(),
                    sub: `${readingResult.avgWordsPerPage} / page`,
                  },
                  {
                    label: isHi ? 'पेज विश्लेषण' : 'Pages Analyzed',
                    value: `${readingResult.densityMap.length}/${readingResult.pageCount}`,
                    sub: formatBytes(readingResult.fileSize),
                  },
                  {
                    label: isHi ? 'मुख्य हेडिंग्स' : 'Key Lines',
                    value: String(filteredReadingKeyLines.length),
                    sub: isHi ? 'पेज नंबर सहित' : 'Indexed by page',
                  },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4"
                  >
                    <p className="text-xs text-[#64748b] dark:text-slate-400">{k.label}</p>
                    <p className="text-xl sm:text-2xl font-extrabold text-[#172b4d] dark:text-white font-mono tabular-nums mt-1">
                      {k.value}
                    </p>
                    <p className="text-[11px] text-[#64748b] dark:text-slate-400 mt-0.5 font-mono">{k.sub}</p>
                  </div>
                ))}
              </div>

              {/* Density Map + Key-Line Index */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-6 bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5">
                  <h2 className="text-sm font-bold text-[#172b4d] dark:text-white mb-3">
                    {isHi ? 'पेज-वाइज़ डेंसिटी मैप (Density Map)' : 'Page-by-Page Density Map'}
                  </h2>
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {readingResult.densityMap.map((d) => (
                      <div key={d.pageNumber} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-mono font-bold text-[#172b4d] dark:text-slate-200 tabular-nums">
                            Page {d.pageNumber}
                          </span>
                          <span className="text-[#64748b] dark:text-slate-400 font-mono tabular-nums">
                            {d.wordCount} words · {d.category}
                            {d.imageOpsCount > 0 ? ` · ${d.imageOpsCount} img` : ''}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              d.category === 'text-heavy'
                                ? 'bg-[#2463c5] dark:bg-cyan-400'
                                : d.category === 'visual-table'
                                  ? 'bg-amber-500'
                                  : d.category === 'light'
                                    ? 'bg-slate-400'
                                    : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.max(4, d.densityScore)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-6 bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 flex flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-bold text-[#172b4d] dark:text-white">
                      {isHi ? 'मुख्य हेडिंग्स और अहम लाइन्स' : 'Key Lines & Heading Index'}
                    </h2>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={copyReadingIndex}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        {readingCopied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{readingCopied ? (isHi ? 'कॉपी हुआ' : 'Copied') : (isHi ? 'कॉपी' : 'Copy')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={exportReadingTxt}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        TXT
                      </button>
                      <button
                        type="button"
                        onClick={exportReadingMarkdown}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        MD
                      </button>
                      <button
                        type="button"
                        onClick={exportReadingJson}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        JSON
                      </button>
                      <button
                        type="button"
                        onClick={exportReadingPdf}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#2463c5] text-white hover:bg-[#1b4fa3] cursor-pointer"
                      >
                        PDF Note
                      </button>
                    </div>
                  </div>

                  {/* Search & Type Filter */}
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <div className="relative flex-1 min-w-[160px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={readingSearch}
                        onChange={(e) => setReadingSearch(e.target.value)}
                        placeholder={isHi ? 'हेडिंग या पेज खोजें...' : 'Search headings or page...'}
                        className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#091a33] border border-slate-200 dark:border-slate-700 text-xs"
                      />
                    </div>
                    <div className="flex gap-1">
                      {(
                        [
                          ['all', isHi ? 'सभी' : 'All'],
                          ['heading', isHi ? 'हेडिंग्स' : 'Headings'],
                          ['key-line', isHi ? 'मुख्य लाइन' : 'Key Lines'],
                        ] as const
                      ).map(([kf, lbl]) => (
                        <button
                          key={kf}
                          type="button"
                          onClick={() => setReadingKindFilter(kf)}
                          className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                            readingKindFilter === kf
                              ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-[#475569] dark:text-slate-300'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1 flex-1">
                    {filteredReadingKeyLines.length === 0 ? (
                      <p className="text-xs text-[#64748b] dark:text-slate-400">
                        {readingResult.keyLines.length === 0
                          ? isHi
                            ? 'इस PDF में टेक्स्ट लेयर नहीं मिली (शायद यह स्कैन की हुई इमेज PDF है)।'
                            : 'No selectable text headings found (this PDF may be image-only/scanned).'
                          : isHi
                            ? 'फ़िल्टर से मिलती हुई कोई हेडिंग नहीं मिली।'
                            : 'No headings match your filter.'}
                      </p>
                    ) : (
                      filteredReadingKeyLines.map((kl, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/70 dark:border-slate-800 flex items-start gap-2.5"
                        >
                          <span className="text-[11px] font-mono font-bold text-[#2463c5] dark:text-cyan-400 shrink-0 tabular-nums">
                            P{kl.pageNumber}
                          </span>
                          <p
                            className={`text-xs leading-snug ${
                              kl.kind === 'heading'
                                ? 'font-bold text-[#172b4d] dark:text-white'
                                : 'text-[#475569] dark:text-slate-300'
                            }`}
                          >
                            {kl.text}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 4. TWO-UP BOOKLET & DUPLEX PRINT SIMULATOR                           */}
      {/* ==================================================================== */}
      {tool.id === 'booklet-duplex-simulator' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
            {!bookletFile ? (
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) void handleSelectBookletFile(dropped);
                }}
                className="dropzone-staging p-10 text-center block cursor-pointer"
              >
                <Printer className="w-9 h-9 mx-auto text-[#2463c5] dark:text-cyan-400 mb-3" />
                <p className="text-sm sm:text-base font-bold text-[#172b4d] dark:text-white">
                  {isHi ? 'प्रिंट या बुकलेट बनाने के लिए PDF अपलोड या ड्रॉप करें' : 'Drop or Upload PDF to Simulate Booklet / Duplex Layout'}
                </p>
                <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1">
                  {isHi ? 'प्रिंट दबाने से पहले फ्रंट और बैक शीट का सही क्रम और गटर मार्जिन देखें' : 'Preview exact front/back sheet sequence and binding gutter before printing'}
                </p>
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    e.target.value = '';
                    if (picked) void handleSelectBookletFile(picked);
                  }}
                />
              </label>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#172b4d] dark:text-white">{bookletFile.name}</p>
                    <p className="text-xs text-[#64748b] dark:text-slate-400 font-mono tabular-nums">
                      {bookletPageCount} pages · {formatBytes(bookletFile.size)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setBookletFile(null);
                      setBookletPageCount(0);
                      setBookletOutput(null);
                    }}
                    className="text-xs font-semibold text-[#2463c5] dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    {isHi ? 'दूसरी PDF चुनें' : 'Change PDF'}
                  </button>
                </div>

                {/* Layout Selector */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {(
                    [
                      ['booklet', isHi ? 'Booklet (किताब फोल्ड)' : 'Saddle-Stitch Booklet'],
                      ['two-up', isHi ? '2-Up (2 पेज / शीट)' : '2-Up Sheet'],
                      ['four-up', isHi ? '4-Up (4 पेज / शीट)' : '4-Up Sheet'],
                      ['duplex-odd-even', isHi ? '1-Up Duplex (Odd/Even)' : '1-Up Duplex Odd/Even'],
                    ] as Array<[PrintLayoutMode, string]>
                  ).map(([mId, label]) => (
                    <button
                      key={mId}
                      type="button"
                      onClick={() => {
                        setBookletMode(mId);
                        setBookletOutput(null);
                      }}
                      className={`p-3 rounded-xl text-xs font-bold border text-left transition cursor-pointer ${
                        bookletMode === mId
                          ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] dark:border-cyan-400 text-[#123568] dark:text-cyan-200'
                          : 'border-slate-200 dark:border-slate-800 text-[#475569] dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Margin, Gutter & Paper Options */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800">
                  <div>
                    <label className="text-xs font-bold block mb-1.5">
                      {isHi ? `पेपर साइज़ व ओरिएंटेशन` : `Paper & Orientation`}
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={bookletPaper}
                        onChange={(e) => setBookletPaper(e.target.value as 'A4' | 'Letter')}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                      >
                        <option value="A4">A4</option>
                        <option value="Letter">Letter</option>
                      </select>
                      <select
                        value={bookletOrientation}
                        onChange={(e) => setBookletOrientation(e.target.value as 'auto' | 'landscape' | 'portrait')}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                      >
                        <option value="auto">Auto</option>
                        <option value="landscape">Landscape</option>
                        <option value="portrait">Portrait</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span>{isHi ? 'बाहरी मार्जिन' : 'Outer Margin'}</span>
                      <span className="font-mono">{bookletMarginMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      value={bookletMarginMm}
                      onChange={(e) => setBookletMarginMm(Number(e.target.value))}
                      className="w-full accent-[#2463c5]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span>{isHi ? 'बाइंडिंग गटर (Gutter)' : 'Binding Gutter'}</span>
                      <span className="font-mono">{bookletGutterMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={28}
                      value={bookletGutterMm}
                      onChange={(e) => setBookletGutterMm(Number(e.target.value))}
                      className="w-full accent-[#2463c5]"
                    />
                  </div>
                </div>

                {/* Page Range, Binding Direction & Checkboxes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-[#172b4d] dark:text-slate-200 mb-1">
                      {isHi ? 'प्रिंट पेज रेंज (वैकल्पिक, जैसे 1-16 या All)' : 'Print Page Range (Optional, e.g. 1-16 or All)'}
                    </label>
                    <input
                      type="text"
                      value={bookletPageRange}
                      onChange={(e) => setBookletPageRange(e.target.value)}
                      placeholder={isHi ? `सभी पन्ने (1-${bookletPageCount})` : `All pages (1-${bookletPageCount})`}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#091a33] border border-slate-300 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#172b4d] dark:text-slate-200 mb-1">
                      {isHi ? 'बाइंडिंग दिशा (Binding Direction)' : 'Book Binding Direction'}
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setBookletRtlBinding(false)}
                        className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                          !bookletRtlBinding
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] dark:border-cyan-400 text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        LTR (Left-to-Right)
                      </button>
                      <button
                        type="button"
                        onClick={() => setBookletRtlBinding(true)}
                        className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                          bookletRtlBinding
                            ? 'bg-blue-50 dark:bg-sky-950/60 border-[#2463c5] dark:border-cyan-400 text-[#123568] dark:text-cyan-200'
                            : 'border-slate-200 dark:border-slate-700 text-[#64748b]'
                        }`}
                      >
                        RTL (Urdu / Arabic)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-5 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bookletCutGuides}
                      onChange={(e) => setBookletCutGuides(e.target.checked)}
                      className="rounded accent-[#2463c5]"
                    />
                    <span>{isHi ? 'हल्की फोल्ड / कट गाइड लाइन दिखाएँ' : 'Draw light fold & page frame guides'}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bookletStampNumbers}
                      onChange={(e) => setBookletStampNumbers(e.target.checked)}
                      className="rounded accent-[#2463c5]"
                    />
                    <span>{isHi ? 'शीट/फ्रंट-बैक नंबर स्टैम्प करें' : 'Stamp Sheet / Front-Back footer reference'}</span>
                  </label>
                  {(bookletMode === 'duplex-odd-even' || bookletMode === 'booklet') && (
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bookletReverseBack}
                        onChange={(e) => setBookletReverseBack(e.target.checked)}
                        className="rounded accent-[#2463c5]"
                      />
                      <span>{isHi ? 'मैनुअल डुप्लेक्स के लिए बैक-स्टैक उल्टा करें' : 'Reverse back-side stack for manual duplex'}</span>
                    </label>
                  )}
                </div>

                {/* Live Front/Back Visual Sheet Simulator */}
                {liveSheetPlan.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold text-[#172b4d] dark:text-white">
                      {isHi
                        ? `लाइव शीट सिमुलेशन (${liveSheetPlan.length} फिजिकल शीट)`
                        : `Live Sheet Print Sequence Preview (${liveSheetPlan.length} physical sheets)`}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-64 overflow-y-auto pr-1">
                      {liveSheetPlan.slice(0, 16).map((sh) => (
                        <div
                          key={sh.sheetNumber}
                          className="p-3 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="text-[11px] font-bold text-[#64748b] dark:text-slate-400 font-mono">
                            Sheet #{sh.sheetNumber}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="p-2 rounded-lg bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 text-center">
                              <div className="text-[10px] text-[#2463c5] dark:text-cyan-400 font-bold mb-1">FRONT</div>
                              <div className="font-mono text-xs font-bold text-[#172b4d] dark:text-white">
                                {sh.frontPages.map((p) => (p ? `P${p}` : 'Blank')).join('  |  ')}
                              </div>
                            </div>
                            {sh.backPages.length > 0 && (
                              <div className="p-2 rounded-lg bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 text-center">
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-bold mb-1">BACK</div>
                                <div className="font-mono text-xs font-bold text-[#172b4d] dark:text-white">
                                  {sh.backPages.map((p) => (p ? `P${p}` : 'Blank')).join('  |  ')}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-[#64748b] dark:text-slate-400">
                      {bookletMode === 'booklet'
                        ? isHi
                          ? 'प्रिंट टिप: डुप्लेक्स प्रिंटर में "Flip on Short Edge" चुनें, या सिंगल-साइडेड प्रिंटर के लिए नीचे Front Stack और Back Stack अलग डाउनलोड करें।'
                          : 'Print tip: Use "Flip on Short Edge" on duplex printers, or download separate Front & Back Stack PDFs below for single-sided home printers.'
                        : bookletMode === 'duplex-odd-even'
                          ? isHi
                            ? 'प्रिंट टिप: पहले Front Stack PDF प्रिंट करें, फिर कागज़ पलटकर Back Stack PDF प्रिंट करें।'
                            : 'Print tip: Print the Front Stack PDF first, flip the paper stack, then print the Back Stack PDF.'
                          : isHi
                            ? 'प्रिंट टिप: 100% Scale / Fit to Page पर प्रिंट करें।'
                            : 'Print tip: Print at 100% Scale or Fit to Printable Area.'}
                    </p>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#172b4d] dark:text-slate-200 mb-1">
                    {isHi ? 'कस्टम आउटपुट फ़ाइल नाम (वैकल्पिक)' : 'Custom Output Filename (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={bookletCustomFileName}
                    onChange={(e) => setBookletCustomFileName(e.target.value)}
                    placeholder={isHi ? 'जैसे: my_booklet_print.pdf' : `Defaults to ${bookletFile.name.replace(/\.pdf$/i, '')}-${bookletMode}.pdf`}
                    className="w-full max-w-md px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#091a33] border border-slate-300 dark:border-slate-700 text-xs"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={runBookletGenerator}
                  className="btn-primary-studio"
                >
                  <Printer className="w-4 h-4" />
                  <span>{isHi ? 'प्रिंट-रेडी PDF बनाएँ' : 'Generate Print-Ready PDF'}</span>
                </button>
              </>
            )}
          </div>

          {bookletOutput && (
            <div className="bg-white dark:bg-[#07152b] border border-emerald-300/70 dark:border-emerald-700/60 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5" />
                  {isHi ? 'प्रिंट-रेडी PDF तैयार है!' : 'Print-Ready Layout PDF Generated!'}
                </p>
                <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1 font-mono tabular-nums">
                  {bookletOutput.fileName} · {bookletOutput.outputPages} output sides · {formatBytes(bookletOutput.blob.size)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {bookletOutput.frontOnlyBlob && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        bookletOutput.frontOnlyBlob!,
                        bookletOutput.fileName.replace(/\.pdf$/i, '-FRONT-stack.pdf')
                      )
                    }
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                  >
                    {isHi ? 'फ्रंट स्टैक PDF' : 'Front Stack PDF'}
                  </button>
                )}
                {bookletOutput.backOnlyBlob && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        bookletOutput.backOnlyBlob!,
                        bookletOutput.fileName.replace(/\.pdf$/i, '-BACK-stack.pdf')
                      )
                    }
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                  >
                    {isHi ? 'बैक स्टैक PDF' : 'Back Stack PDF'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => downloadBlob(bookletOutput.blob, bookletOutput.fileName)}
                  className="btn-primary-studio"
                >
                  <Download className="w-4 h-4" />
                  <span>{isHi ? 'संयुक्त प्रिंट PDF' : 'Combined Print PDF'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 5. ZERO-TRACE PRIVACY SANITIZER                                      */}
      {/* ==================================================================== */}
      {tool.id === 'pdf-privacy-sanitizer' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
            {!privacyFile ? (
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleSelectPrivacyFile(f);
                }}
                className="dropzone-staging p-10 text-center block cursor-pointer"
              >
                <Shield className="w-9 h-9 mx-auto text-[#2463c5] dark:text-cyan-400 mb-3" />
                <p className="text-sm sm:text-base font-bold text-[#172b4d] dark:text-white">
                  {isHi ? 'प्राइवेसी जाँच व क्लीनअप के लिए PDF अपलोड करें या ड्रॉप करें' : 'Upload or Drop PDF to Inspect & Scrub Hidden Metadata'}
                </p>
                <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1">
                  {isHi ? 'Author, सॉफ्टवेयर नाम, कमेंट्स, हिडन फ़ॉर्म फ़ील्ड और XMP डेटा हटाएँ' : 'Remove Author, Creator, Producer, Dates, Comments, Annotations & Hidden XMP/JS'}
                </p>
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) handleSelectPrivacyFile(e.target.files[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#172b4d] dark:text-white">{privacyFile.name}</p>
                    <p className="text-xs text-[#64748b] dark:text-slate-400 font-mono">
                      {privacyInspection ? `${privacyInspection.pageCount} pages · ` : ''}
                      {formatBytes(privacyFile.size)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPrivacyFile(null);
                      setPrivacyInspection(null);
                      setPrivacyResult(null);
                      setPrivacyOutputFilename('');
                    }}
                    className="text-xs font-semibold text-[#2463c5] dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    {isHi ? 'दूसरी PDF चुनें' : 'Change PDF'}
                  </button>
                </div>

                {privacyInspection && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    {/* Metadata Inspector */}
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800 space-y-2">
                      <h3 className="text-xs font-bold text-[#172b4d] dark:text-white mb-2">
                        {isHi ? 'PDF में मिली छिपी जानकारी (Inspector)' : 'Detected Metadata & Hidden Traces'}
                      </h3>
                      {Object.entries(privacyInspection.metadata).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-3 text-xs border-b border-slate-200/50 dark:border-slate-800 pb-1">
                          <span className="capitalize text-[#64748b] dark:text-slate-400">{k}</span>
                          <span className="font-mono text-right text-[#172b4d] dark:text-slate-200 truncate max-w-[65%]">
                            {v || '—'}
                          </span>
                        </div>
                      ))}
                      <div className="pt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono">
                        <span>Annotations: <strong>{privacyInspection.annotationsCount}</strong></span>
                        <span>Form Fields: <strong>{privacyInspection.formFieldsCount}</strong></span>
                        <span>XMP XML: <strong>{privacyInspection.hasXmpMetadata ? 'Yes' : 'No'}</strong></span>
                        <span>Actions/JS: <strong>{privacyInspection.hasOpenActionOrJs ? 'Yes' : 'No'}</strong></span>
                      </div>
                    </div>

                    {/* Cleanup Checkboxes & Privacy Levels */}
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between space-y-4">
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-bold text-[#172b4d] dark:text-white">
                            {isHi ? 'प्राइवेसी लेवल व क्लीनअप विकल्प:' : 'Privacy Level & Scrub Options:'}
                          </h3>
                          <div className="flex gap-1">
                            {[
                              {
                                label: isHi ? 'स्टैंडर्ड' : 'Standard',
                                fn: () => {
                                  setStripMeta(true);
                                  setStripAnnots(true);
                                  setStripForms(false);
                                  setStripHidden(true);
                                  setPrivacyRasterize(false);
                                },
                              },
                              {
                                label: isHi ? 'डीप क्लीन' : 'Deep Clean',
                                fn: () => {
                                  setStripMeta(true);
                                  setStripAnnots(true);
                                  setStripForms(true);
                                  setStripHidden(true);
                                  setPrivacyRasterize(false);
                                },
                              },
                              {
                                label: isHi ? 'अल्ट्रा Zero-Trace' : 'Ultra Zero-Trace',
                                fn: () => {
                                  setStripMeta(true);
                                  setStripAnnots(true);
                                  setStripForms(true);
                                  setStripHidden(true);
                                  setPrivacyRasterize(true);
                                },
                              },
                            ].map((lvl) => (
                              <button
                                key={lvl.label}
                                type="button"
                                onClick={lvl.fn}
                                className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                              >
                                {lvl.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {[
                          [stripMeta, setStripMeta, isHi ? 'PDF मेटाडेटा हटाएँ (Author, Creator, Producer, Dates)' : 'Strip Info Metadata (Author, Creator, Producer, Dates)'],
                          [stripAnnots, setStripAnnots, isHi ? 'सभी कमेंट्स, नोट्स और एनोटेशन हटाएँ' : 'Remove Comments, Sticky Notes & Annotations'],
                          [stripForms, setStripForms, isHi ? 'हिडन फ़ॉर्म फ़ील्ड्स फ़्लैटन/साफ़ करें' : 'Flatten & Scrub Hidden Form Fields'],
                          [stripHidden, setStripHidden, isHi ? 'XMP XML, OpenActions, JavaScript व हिडन कैटलॉग साफ़ करें' : 'Scrub XMP Streams, OpenActions, JS & Bookmarks'],
                          [privacyRasterize, setPrivacyRasterize, isHi ? 'अल्ट्रा Zero-Trace विज़ुअल रीबिल्ड (सभी छिपी लेयर्स 100% नष्ट)' : 'Ultra Zero-Trace Visual Rebuild (destroys 100% hidden text/layers)'],
                        ].map(([val, setter, label], idx) => (
                          <label key={idx} className="flex items-start gap-2.5 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={val as boolean}
                              onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                              className="mt-0.5 rounded accent-[#2463c5]"
                            />
                            <span className="text-[#172b4d] dark:text-slate-200">{label as string}</span>
                          </label>
                        ))}

                        {/* Optional Clean Public Replacement Metadata */}
                        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#64748b] dark:text-slate-400 mb-1">
                              {isHi ? 'साफ़ पब्लिक टाइटल (वैकल्पिक)' : 'Clean Public Title (Optional)'}
                            </label>
                            <input
                              type="text"
                              value={privacyCustomTitle}
                              onChange={(e) => setPrivacyCustomTitle(e.target.value)}
                              placeholder={isHi ? 'खाली छोड़ें = Blank' : 'Leave empty = blank'}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#64748b] dark:text-slate-400 mb-1">
                              {isHi ? 'साफ़ पब्लिक Author (वैकल्पिक)' : 'Clean Public Author (Optional)'}
                            </label>
                            <input
                              type="text"
                              value={privacyCustomAuthor}
                              onChange={(e) => setPrivacyCustomAuthor(e.target.value)}
                              placeholder={isHi ? 'खाली छोड़ें = Blank' : 'Leave empty = blank'}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 text-xs"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748b] dark:text-slate-400 mb-1">
                            {isHi ? 'आउटपुट फ़ाइल का नाम (वैकल्पिक)' : 'Output Filename (Optional)'}
                          </label>
                          <input
                            type="text"
                            value={privacyOutputFilename}
                            onChange={(e) => setPrivacyOutputFilename(e.target.value)}
                            placeholder={`${privacyFile.name.replace(/\.pdf$/i, '')}-sanitized.pdf`}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 text-xs"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={runPrivacySanitizer}
                        className="btn-primary-studio w-full"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>{isHi ? 'Zero-Trace क्लीन PDF बनाएँ' : 'Sanitize & Clean PDF'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {privacyResult && (
            <div className="bg-white dark:bg-[#07152b] border border-emerald-300/70 dark:border-emerald-700/60 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5" />
                    {isHi ? 'Zero-Trace क्लीनअप पूरा हुआ!' : 'Before vs. After Privacy Report — Clean!'}
                  </p>
                  <p className="text-xs text-[#64748b] dark:text-slate-400 mt-1 font-mono tabular-nums">
                    {formatBytes(privacyResult.before.fileSize)} → {formatBytes(privacyResult.after.fileSize)} · Annotations {privacyResult.before.annotationsCount} → {privacyResult.after.annotationsCount} · Forms {privacyResult.before.formFieldsCount} → {privacyResult.after.formFieldsCount}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportPrivacyCertificate('txt')}
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                  >
                    {isHi ? 'ऑडिट सर्टिफिकेट (.TXT)' : 'Audit (.TXT)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => exportPrivacyCertificate('json')}
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                  >
                    {isHi ? 'ऑडिट (.JSON)' : 'Audit (.JSON)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadBlob(privacyResult.blob, privacyResult.fileName)}
                    className="btn-primary-studio"
                  >
                    <Download className="w-4 h-4" />
                    <span>{isHi ? 'क्लीन PDF डाउनलोड करें' : 'Download Sanitized PDF'}</span>
                  </button>
                </div>
              </div>

              {/* SHA-256 Fingerprints */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800 text-[11px] font-mono">
                <div className="truncate" title={privacyResult.beforeSha256}>
                  <span className="text-[#64748b] dark:text-slate-400">Before SHA-256: </span>
                  <span className="text-[#172b4d] dark:text-slate-200">{privacyResult.beforeSha256.slice(0, 28)}…</span>
                </div>
                <div className="truncate" title={privacyResult.afterSha256}>
                  <span className="text-emerald-700 dark:text-emerald-400">Clean SHA-256: </span>
                  <span className="text-[#172b4d] dark:text-slate-200">{privacyResult.afterSha256.slice(0, 28)}…</span>
                </div>
              </div>

              <ul className="space-y-1 text-xs text-[#475569] dark:text-slate-300 list-disc pl-5">
                {privacyResult.removedItems.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 6. SIDE-BY-SIDE "SPOT THE DIFFERENCE" PDF COMPARATOR                 */}
      {/* ==================================================================== */}
      {tool.id === 'spot-diff-pdf' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleSelectDiffFile('A', f);
                }}
                className="dropzone-staging p-6 text-center block cursor-pointer"
              >
                <FileText className="w-7 h-7 mx-auto text-[#2463c5] dark:text-cyan-400 mb-2" />
                <p className="text-xs font-bold uppercase tracking-wide text-[#64748b] dark:text-slate-400">
                  {isHi ? 'Version A (पुरानी PDF)' : 'Version A (Original / Old PDF)'}
                </p>
                <p className="text-sm font-bold text-[#172b4d] dark:text-white mt-1 truncate">
                  {diffFileA ? diffFileA.name : isHi ? 'पहली PDF चुनें या ड्रॉप करें' : 'Select or Drop First PDF'}
                </p>
                {diffFileA && (
                  <p className="text-[11px] font-mono text-[#64748b] mt-0.5">{formatBytes(diffFileA.size)}</p>
                )}
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) {
                      handleSelectDiffFile('A', e.target.files[0]);
                    }
                    e.target.value = '';
                  }}
                />
              </label>

              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleSelectDiffFile('B', f);
                }}
                className="dropzone-staging p-6 text-center block cursor-pointer"
              >
                <FileText className="w-7 h-7 mx-auto text-emerald-600 dark:text-emerald-400 mb-2" />
                <p className="text-xs font-bold uppercase tracking-wide text-[#64748b] dark:text-slate-400">
                  {isHi ? 'Version B (नई / बदली हुई PDF)' : 'Version B (Updated / New PDF)'}
                </p>
                <p className="text-sm font-bold text-[#172b4d] dark:text-white mt-1 truncate">
                  {diffFileB ? diffFileB.name : isHi ? 'दूसरी PDF चुनें या ड्रॉप करें' : 'Select or Drop Second PDF'}
                </p>
                {diffFileB && (
                  <p className="text-[11px] font-mono text-[#64748b] mt-0.5">{formatBytes(diffFileB.size)}</p>
                )}
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) {
                      handleSelectDiffFile('B', e.target.files[0]);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200/80 dark:border-slate-800 text-xs">
              <div className="space-y-1.5">
                <span className="font-bold text-[#172b4d] dark:text-slate-200 block">
                  {isHi ? 'संवेदनशीलता (Sensitivity):' : 'Diff Sensitivity:'}
                </span>
                <div className="flex gap-1.5">
                  {(['strict', 'normal', 'relaxed'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setDiffSensitivity(s)}
                      className={`flex-1 py-1.5 rounded-lg font-semibold capitalize cursor-pointer ${
                        diffSensitivity === s
                          ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                          : 'bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-300'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="font-bold text-[#172b4d] dark:text-slate-200 block">
                  {isHi ? 'हाइलाइट रंग (Highlight Color):' : 'Highlight Color:'}
                </span>
                <div className="flex gap-1.5">
                  {(
                    [
                      ['crimson', isHi ? 'लाल' : 'Crimson', 'bg-rose-500'],
                      ['blue', isHi ? 'नीला' : 'Blue', 'bg-blue-600'],
                      ['amber', isHi ? 'अंबर' : 'Amber', 'bg-amber-500'],
                    ] as const
                  ).map(([cKey, lbl, dot]) => (
                    <button
                      key={cKey}
                      type="button"
                      onClick={() => setDiffHighlightColor(cKey)}
                      className={`flex-1 py-1.5 px-2 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        diffHighlightColor === cKey
                          ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                          : 'bg-white dark:bg-[#07152b] border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-300'
                      }`}
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${dot}`} />
                      <span>{lbl}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="font-bold text-[#172b4d] dark:text-slate-200 block">
                  {isHi ? 'पेज रेंज (जैसे 1-10 या All):' : 'Compare Page Range:'}
                </span>
                <input
                  type="text"
                  value={diffPageRange}
                  onChange={(e) => setDiffPageRange(e.target.value)}
                  placeholder={isHi ? 'सभी पेज या 1-10' : 'All or 1-10'}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#07152b] border border-slate-300 dark:border-slate-700 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={diffIgnoreWhitespace}
                  onChange={(e) => setDiffIgnoreWhitespace(e.target.checked)}
                  className="rounded accent-[#2463c5]"
                />
                <span>{isHi ? 'टेक्स्ट तुलना में स्पेस और Case अनदेखा करें' : 'Ignore whitespace & uppercase/lowercase in text diff'}</span>
              </label>

              <div className="flex items-center gap-2">
                {(diffFileA || diffFileB) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiffFileA(null);
                      setDiffFileB(null);
                      setDiffResult(null);
                    }}
                    className="px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isHi ? 'रीसेट' : 'Reset'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!diffFileA || !diffFileB || busy}
                  onClick={runSpotDiff}
                  className="btn-primary-studio disabled:opacity-50"
                >
                  <GitCompare className="w-4 h-4" />
                  <span>{isHi ? 'अंतर खोजें (Compare)' : 'Spot Differences Now'}</span>
                </button>
              </div>
            </div>
          </div>

          {diffResult && (
            <div className="bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              {/* Summary Bar + Filter & Multi-Format Exports */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-sm font-bold text-[#172b4d] dark:text-white">
                    {isHi
                      ? `${diffResult.totalCompared} में से ${diffResult.changedPagesCount} पन्नों में बदलाव मिला`
                      : `${diffResult.changedPagesCount} of ${diffResult.totalCompared} pages have differences`}
                  </p>
                  <p className="text-xs text-[#64748b] dark:text-slate-400">
                    {isHi
                      ? 'हाइलाइट सीधे बदले हुए टेक्स्ट, नंबर या ग्राफ़िक्स को दिखाता है'
                      : 'Overlay highlights exact visual & text differences between Version A and Version B'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyChangedPages}
                      onChange={(e) => setOnlyChangedPages(e.target.checked)}
                      className="rounded accent-[#2463c5]"
                    />
                    <span>{isHi ? 'केवल बदले पन्ने' : 'Only Changed'}</span>
                  </label>

                  <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs font-semibold">
                    {(
                      [
                        ['triple', isHi ? '3-पैनल' : '3-Panel'],
                        ['slider', isHi ? 'कर्टन स्लाइडर' : 'Curtain Slider'],
                        ['highlight-only', isHi ? 'हाइलाइट फ़ोकस' : 'Highlight'],
                      ] as const
                    ).map(([vm, lbl]) => (
                      <button
                        key={vm}
                        type="button"
                        onClick={() => setDiffViewMode(vm)}
                        className={`px-2.5 py-2 cursor-pointer ${
                          diffViewMode === vm
                            ? 'bg-[#123568] dark:bg-[#2463c5] text-white'
                            : 'bg-white dark:bg-[#07152b] text-[#475569] dark:text-slate-300'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Export Actions Row */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportDiffCsv}
                  className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-[#2463c5] cursor-pointer"
                >
                  {isHi ? 'समरी डाउनलोड (.CSV)' : 'Export Summary (.CSV)'}
                </button>
                <button
                  type="button"
                  onClick={handleExportVisualDiffPdf}
                  className="px-3 py-2 rounded-xl text-xs font-semibold border border-[#2463c5] text-[#123568] dark:text-cyan-300 bg-blue-50/70 dark:bg-sky-950/40 hover:bg-blue-100 dark:hover:bg-sky-950 cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isHi ? 'विज़ुअल हाइलाइट रिपोर्ट PDF' : 'Visual Diff Report PDF'}</span>
                </button>
                {diffResult.changedPagesCount > 0 && (
                  <button
                    type="button"
                    onClick={handleExportChangedOnlyPdf}
                    className="btn-primary-studio"
                  >
                    <Download className="w-4 h-4" />
                    <span>{isHi ? 'बदले हुए पन्नों की PDF' : 'Export Changed Pages PDF'}</span>
                  </button>
                )}
              </div>

              {/* Page Selector Chips */}
              {visibleDiffPages.length === 0 ? (
                <div className="p-8 text-center text-sm text-emerald-700 dark:text-emerald-400 font-semibold">
                  {isHi
                    ? 'दोनों PDF पूरी तरह एक जैसी हैं — कोई अंतर नहीं मिला!'
                    : 'Both PDFs are 100% identical — zero differences detected!'}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {visibleDiffPages.map((pg) => (
                      <button
                        key={pg.pageNumber}
                        type="button"
                        onClick={() => setSelectedDiffPage(pg.pageNumber)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition cursor-pointer ${
                          activeDiffPageObj?.pageNumber === pg.pageNumber
                            ? 'bg-[#123568] dark:bg-[#2463c5] text-white border-[#123568]'
                            : pg.hasChange
                              ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        P{pg.pageNumber} {pg.hasChange ? `(${pg.changePercent}%)` : '✓'}
                      </button>
                    ))}
                  </div>

                  {activeDiffPageObj && (
                    <div className="space-y-3">
                      <p className="text-xs font-semibold text-[#475569] dark:text-slate-300">
                        Page {activeDiffPageObj.pageNumber}: {activeDiffPageObj.textSummary}
                      </p>

                      {diffViewMode === 'triple' ? (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200 dark:border-slate-800">
                            <p className="text-[11px] font-bold text-[#64748b] mb-2">Version A (Old)</p>
                            {activeDiffPageObj.oldPreviewUrl ? (
                              <img
                                src={activeDiffPageObj.oldPreviewUrl}
                                alt="Old page"
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700"
                              />
                            ) : (
                              <div className="py-20 text-center text-xs text-slate-400">Not in Version A</div>
                            )}
                          </div>
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200 dark:border-slate-800">
                            <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mb-2">Version B (New)</p>
                            {activeDiffPageObj.newPreviewUrl ? (
                              <img
                                src={activeDiffPageObj.newPreviewUrl}
                                alt="New page"
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700"
                              />
                            ) : (
                              <div className="py-20 text-center text-xs text-slate-400">Removed in Version B</div>
                            )}
                          </div>
                          <div className="p-3 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-800/60">
                            <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 mb-2">
                              Visual Diff Highlight ({activeDiffPageObj.changePercent}%)
                            </p>
                            {activeDiffPageObj.diffHighlightUrl && (
                              <img
                                src={activeDiffPageObj.diffHighlightUrl}
                                alt="Diff highlight"
                                className="w-full rounded-lg border border-rose-200 dark:border-rose-800"
                              />
                            )}
                          </div>
                        </div>
                      ) : diffViewMode === 'slider' ? (
                        <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-[#091a33] border border-slate-200 dark:border-slate-800">
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span className="text-[#64748b]">← Version A (Old)</span>
                            <span className="font-mono text-[#2463c5] dark:text-cyan-400">{diffSliderPos}%</span>
                            <span className="text-emerald-600 dark:text-emerald-400">Version B (New) →</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={diffSliderPos}
                            onChange={(e) => setDiffSliderPos(Number(e.target.value))}
                            className="w-full accent-[#2463c5]"
                          />
                          {activeDiffPageObj.oldPreviewUrl && activeDiffPageObj.newPreviewUrl ? (
                            <div
                              ref={diffContainerRef}
                              onPointerDown={(e) => {
                                diffDraggingRef.current = true;
                                try {
                                  e.currentTarget.setPointerCapture(e.pointerId);
                                } catch {
                                  // ignore if pointer capture unavailable
                                }
                                updateDiffSliderFromClientX(e.clientX);
                              }}
                              onPointerMove={(e) => {
                                if (diffDraggingRef.current) {
                                  updateDiffSliderFromClientX(e.clientX);
                                }
                              }}
                              onPointerUp={() => {
                                diffDraggingRef.current = false;
                              }}
                              onPointerCancel={() => {
                                diffDraggingRef.current = false;
                              }}
                              onTouchStart={(e) => {
                                if (e.touches.length > 0) {
                                  diffDraggingRef.current = true;
                                  updateDiffSliderFromClientX(e.touches[0].clientX);
                                }
                              }}
                              onTouchMove={(e) => {
                                if (diffDraggingRef.current && e.touches.length > 0) {
                                  updateDiffSliderFromClientX(e.touches[0].clientX);
                                }
                              }}
                              onTouchEnd={() => {
                                diffDraggingRef.current = false;
                              }}
                              className="relative mx-auto max-w-2xl overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-white select-none touch-none cursor-ew-resize"
                            >
                              <img
                                src={activeDiffPageObj.newPreviewUrl}
                                alt="Version B"
                                draggable={false}
                                className="w-full block select-none pointer-events-none"
                              />
                              <div
                                className="absolute inset-0 overflow-hidden pointer-events-none"
                                style={{ clipPath: `inset(0 ${100 - diffSliderPos}% 0 0)` }}
                              >
                                <img
                                  src={activeDiffPageObj.oldPreviewUrl}
                                  alt="Version A"
                                  draggable={false}
                                  className="w-full block select-none pointer-events-none"
                                />
                              </div>
                              <div
                                className="absolute top-0 bottom-0 -translate-x-1/2 z-30 flex items-center justify-center touch-none cursor-ew-resize"
                                style={{ left: `${diffSliderPos}%` }}
                              >
                                <div className="pointer-events-none h-full w-[4px] bg-white/95 shadow-[0_0_10px_rgba(36,99,197,0.55)] flex justify-center">
                                  <div className="h-full w-[2px] bg-[#2463c5] dark:bg-cyan-400" />
                                </div>
                                <button
                                  type="button"
                                  role="slider"
                                  aria-label={isHi ? 'तुलना स्लाइडर' : 'Compare Versions A & B'}
                                  aria-valuemin={4}
                                  aria-valuemax={96}
                                  aria-valuenow={diffSliderPos}
                                  onKeyDown={handleDiffSliderKeyDown}
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    diffDraggingRef.current = true;
                                    try {
                                      diffContainerRef.current?.setPointerCapture(e.pointerId);
                                    } catch {
                                      // ignore
                                    }
                                    updateDiffSliderFromClientX(e.clientX);
                                  }}
                                  onTouchStart={(e) => {
                                    e.stopPropagation();
                                    if (e.touches.length > 0) {
                                      diffDraggingRef.current = true;
                                      updateDiffSliderFromClientX(e.touches[0].clientX);
                                    }
                                  }}
                                  className="absolute top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white dark:bg-slate-900 border-2 border-[#2463c5] dark:border-cyan-400 shadow-[0_4px_14px_rgba(36,99,197,0.35)] flex items-center justify-center text-[#2463c5] dark:text-cyan-300 hover:scale-105 active:scale-95 transition-transform cursor-ew-resize touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2463c5]"
                                >
                                  <ChevronLeft className="w-3.5 h-3.5 -mr-0.5 stroke-[2.6]" />
                                  <ChevronRight className="w-3.5 h-3.5 -ml-0.5 stroke-[2.6]" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-center text-xs text-slate-500 py-8">
                              {isHi ? 'स्लाइडर के लिए यह पेज दोनों वर्ज़न में होना चाहिए।' : 'Curtain slider requires the page to exist in both versions.'}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="p-4 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-800/60 flex justify-center">
                          {activeDiffPageObj.diffHighlightUrl && (
                            <img
                              src={activeDiffPageObj.diffHighlightUrl}
                              alt="Visual diff focus"
                              className="max-h-[620px] w-auto rounded-lg border border-rose-300 dark:border-rose-800"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* How to Use Guide & FAQs */}
      <ToolHowToGuideCard tool={tool} currentLang={currentLang} t={t} />

      {/* Related Smart Tools Switcher */}
      {relatedTools.length > 0 && onChainTool && (
        <div className="mt-10 pt-6 border-t border-slate-200/80 dark:border-slate-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748b] dark:text-slate-400 mb-3">
            {isHi ? 'अन्य नए स्मार्ट टूल्स' : 'More Smart PDF Tools'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {relatedTools.map((rt) => {
              const willAttach =
                Boolean(activeChainableOutput) &&
                isToolCompatibleWithOutput(rt, activeChainableOutput?.fileName, tool);
              return (
                <button
                  key={rt.id}
                  type="button"
                  onClick={() => handleChainSmartTool(rt)}
                  className="p-3.5 rounded-xl bg-white dark:bg-[#07152b] border border-slate-200/80 dark:border-slate-800 hover:border-[#2463c5] dark:hover:border-cyan-400 text-left flex items-center gap-3 transition cursor-pointer"
                >
                  <ToolIcon name={rt.iconName} size={36} />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#172b4d] dark:text-white truncate">{rt.name}</p>
                    <p className="text-[11px] text-[#64748b] dark:text-slate-400 truncate">
                      {willAttach
                        ? isHi
                          ? 'फ़ाइल ऑटो-अटैच होगी'
                          : 'Auto-attaches processed file'
                        : rt.shortDescription}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
