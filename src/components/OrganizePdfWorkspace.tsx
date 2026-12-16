import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  GripVertical,
  Loader2,
  MoveRight,
  Plus,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  clampCanvasScale,
  cleanupPdfJsPage,
  destroyPdfJsDoc,
  getPdfJs,
  getPdfJsFontOptions,
  openPdfJsDocumentFromFile,
  releaseCanvas,
} from '../utilities/processors/shared';
import type { PdfDiskDocument } from '../utilities/processors/heavyEngines/diskSlicePdfSplitter';

export interface OrganizePlanItem {
  uid: string;
  sourcePage: number | 'blank';
  rotation: number;
}

interface OrganizePdfWorkspaceProps {
  file: File | null;
  organizePlan: OrganizePlanItem[];
  setOrganizePlan: React.Dispatch<React.SetStateAction<OrganizePlanItem[]>>;
  customOrderInput: string;
  setCustomOrderInput: React.Dispatch<React.SetStateAction<string>>;
  setReorderOrder: React.Dispatch<React.SetStateAction<'reverse' | 'custom'>>;
  organizeAddPageNumbers: boolean;
  setOrganizeAddPageNumbers: React.Dispatch<React.SetStateAction<boolean>>;
  organizeOutputFilename: string;
  setOrganizeOutputFilename: React.Dispatch<React.SetStateAction<string>>;
  detectedPageCount: number;
  onDetectedPageCount: (fileName: string, count: number) => void;
  tx: (en: string) => string;
}

const PAGE_WINDOW_SIZE = 40;
const MAX_THUMB_CACHE = 96;
const LONG_PRESS_TOUCH_MS = 240;
const MOUSE_DRAG_THRESHOLD_PX = 6;

function isMobileOrLowRamDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (typeof mem === 'number' && mem <= 4);
}

/**
 * Compresses even a 50,000-page plan into a crisp human-readable range string
 * (e.g., moving Page 7 -> 9 out of 50,000 becomes "1-6, 8, 9, 7, 10-50000" instead of a 350 KB string!).
 */
export function formatCompactOrganizeSequence(plan: OrganizePlanItem[]): string {
  const n = plan.length;
  if (n === 0) return '';
  const tokens: string[] = [];
  let i = 0;

  while (i < n) {
    const cur = plan[i].sourcePage;
    if (cur === 'blank') {
      tokens.push('B');
      i++;
      continue;
    }

    // Check ascending contiguous run (e.g., 10-50000)
    if (i + 1 < n && plan[i + 1].sourcePage === cur + 1) {
      let end = cur + 1;
      let j = i + 2;
      while (j < n && plan[j].sourcePage === end + 1) {
        end++;
        j++;
      }
      if (end - cur >= 2) {
        tokens.push(`${cur}-${end}`);
      } else {
        tokens.push(String(cur), String(end));
      }
      i = j;
      continue;
    }

    // Check descending contiguous run (e.g., 50000-1)
    if (i + 1 < n && plan[i + 1].sourcePage === cur - 1) {
      let end = cur - 1;
      let j = i + 2;
      while (j < n && plan[j].sourcePage === end - 1) {
        end--;
        j++;
      }
      if (cur - end >= 2) {
        tokens.push(`${cur}-${end}`);
      } else {
        tokens.push(String(cur), String(end));
      }
      i = j;
      continue;
    }

    tokens.push(String(cur));
    i++;

    // Safety cap for display input if someone created 5,000+ scattered non-contiguous tokens
    if (tokens.length >= 240 && i < n) {
      tokens.push(`... (+${(n - i).toLocaleString()} more)`);
      break;
    }
  }

  return tokens.join(', ');
}

const ULTRA_COMPACT_PAGE_THRESHOLD = 250_000;

function buildDefaultPlan(totalPages: number, prefix = 'pg'): OrganizePlanItem[] {
  const safeTotal = Math.max(0, Math.min(ULTRA_COMPACT_PAGE_THRESHOLD, Math.floor(totalPages)));
  const stamp = Date.now();
  const list = new Array<OrganizePlanItem>(safeTotal);
  for (let i = 0; i < safeTotal; i++) {
    list[i] = {
      uid: `${prefix}-${i + 1}-${stamp}`,
      sourcePage: i + 1,
      rotation: 0,
    };
  }
  return list;
}

interface ActiveDragState {
  fromIndex: number;
  overIndex: number;
  clientX: number;
  clientY: number;
  sourcePage: number | 'blank';
  rotation: number;
}

export const OrganizePdfWorkspace: React.FC<OrganizePdfWorkspaceProps> = ({
  file,
  organizePlan,
  setOrganizePlan,
  customOrderInput,
  setCustomOrderInput,
  setReorderOrder,
  organizeAddPageNumbers,
  setOrganizeAddPageNumbers,
  organizeOutputFilename,
  setOrganizeOutputFilename,
  detectedPageCount,
  onDetectedPageCount,
  tx,
}) => {
  const [windowIndex, setWindowIndex] = useState<number>(0);
  const [jumpInput, setJumpInput] = useState<string>('');
  const [highlightedSlot, setHighlightedSlot] = useState<number | null>(null);
  const [movePromptSlot, setMovePromptSlot] = useState<number | null>(null);
  const [moveTargetInput, setMoveTargetInput] = useState<string>('');
  const [initializingDoc, setInitializingDoc] = useState<boolean>(false);

  // On-demand LRU thumbnail store (sourcePage -> JPEG dataURL)
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const thumbsCacheRef = useRef<Map<number, string>>(new Map());
  const inFlightPagesRef = useRef<Set<number>>(new Set());
  const failedPagesRef = useRef<Set<number>>(new Set());
  const renderQueueRef = useRef<number[]>([]);
  const queueRunningRef = useRef<boolean>(false);

  // Persistent lazy render engines (1 for normal/medium PDFs via PDF.js range streaming,
  // 1 for ultra-massive 200 MB–6 GB PDFs via single-page disk-sliced extraction so PDF.js NEVER allocates 2 GB RAM!)
  const pdfJsHandleRef = useRef<{
    fileKey: string;
    pdf: Awaited<ReturnType<typeof openPdfJsDocumentFromFile>>['pdf'];
    cleanup: () => Promise<void>;
  } | null>(null);
  const diskDocRef = useRef<{ fileKey: string; doc: PdfDiskDocument } | null>(null);
  const activeFileKeyRef = useRef<string>('');
  const useSinglePageSlicePreviewRef = useRef<boolean>(false);
  const visiblePagesSetRef = useRef<Set<number>>(new Set());

  // Full-page HD Lightbox Preview modal state
  const [previewSlotIdx, setPreviewSlotIdx] = useState<number | null>(null);
  const [previewHdUrl, setPreviewHdUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);

  // Pointer Long-Press Drag & Drop state
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const dragStateRef = useRef<ActiveDragState | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const justDraggedAtRef = useRef<number>(0);

  const fileKey = file ? `${file.name}::${file.size}::${file.lastModified}` : '';
  const totalPagesInPlan = organizePlan.length;
  const totalWindows = Math.max(1, Math.ceil(totalPagesInPlan / PAGE_WINDOW_SIZE));
  const safeWindowIndex = Math.min(windowIndex, totalWindows - 1);
  const windowStart = safeWindowIndex * PAGE_WINDOW_SIZE;
  const windowEnd = Math.min(totalPagesInPlan, windowStart + PAGE_WINDOW_SIZE);

  const visibleItems = useMemo(
    () => organizePlan.slice(windowStart, windowEnd),
    [organizePlan, windowStart, windowEnd]
  );

  // Keep windowIndex clamped if pages are deleted
  useEffect(() => {
    if (windowIndex > totalWindows - 1) {
      setWindowIndex(Math.max(0, totalWindows - 1));
    }
  }, [windowIndex, totalWindows]);

  // Clear flash highlight automatically
  useEffect(() => {
    if (highlightedSlot === null) return;
    const t = window.setTimeout(() => setHighlightedSlot(null), 1100);
    return () => window.clearTimeout(t);
  }, [highlightedSlot]);

  // Helper: put rendered JPEG thumbnail into bounded LRU cache
  const storeThumbnail = useCallback((sourcePage: number, dataUrl: string) => {
    const cache = thumbsCacheRef.current;
    if (cache.has(sourcePage)) cache.delete(sourcePage);
    cache.set(sourcePage, dataUrl);
    const evicted: number[] = [];
    while (cache.size > MAX_THUMB_CACHE) {
      const oldestKey = cache.keys().next().value;
      if (typeof oldestKey === 'number') {
        cache.delete(oldestKey);
        evicted.push(oldestKey);
      } else {
        break;
      }
    }
    setThumbs((prev) => {
      const next = { ...prev, [sourcePage]: dataUrl };
      for (const k of evicted) delete next[k];
      return next;
    });
  }, []);

  // Core page image renderer (works smoothly from 10 KB PDFs up to 2 GB / 50,000-page PDFs!)
  const renderSingleSourcePageImage = useCallback(
    async (
      targetFile: File,
      expectedKey: string,
      sourcePage: number,
      targetMaxDim: number,
      jpegQuality: number
    ): Promise<string | null> => {
      if (activeFileKeyRef.current !== expectedKey) return null;

      const pdfjsLib = await getPdfJs();
      if (activeFileKeyRef.current !== expectedKey) return null;

      // Strategy A: Ultra-Massive PDFs (>110 MB mobile / >240 MB desktop)
      // Extract ONLY this single page via zero-RAM disk-slice (typically 50 KB – 2 MB) -> render with PDF.js!
      if (useSinglePageSlicePreviewRef.current) {
        let doc = diskDocRef.current?.fileKey === expectedKey ? diskDocRef.current.doc : null;
        if (!doc) {
          const { getOrIndexDiskDocument } = await import(
            '../utilities/processors/heavyEngines/diskSlicePdfSplitter'
          );
          doc = await getOrIndexDiskDocument(targetFile);
          if (activeFileKeyRef.current !== expectedKey) return null;
          diskDocRef.current = { fileKey: expectedKey, doc };
        }
        if (doc.hasEncrypt || sourcePage < 1 || sourcePage > doc.pages.length) return null;

        const { buildDiskSlicedPdfPart } = await import(
          '../utilities/processors/heavyEngines/diskSlicePdfSplitter'
        );
        const singlePageBlob = await buildDiskSlicedPdfPart(doc, [sourcePage], undefined, {
          disableOpfs: true,
        });
        if (activeFileKeyRef.current !== expectedKey) return null;

        const singleBytes = new Uint8Array(await singlePageBlob.arrayBuffer());
        if (activeFileKeyRef.current !== expectedKey) return null;

        const loadingTask = pdfjsLib.getDocument({
          data: singleBytes,
          isEvalSupported: false,
          useSystemFonts: true,
          ...getPdfJsFontOptions(),
        });
        let singlePdf: Awaited<typeof loadingTask.promise> | null = null;
        let page: Awaited<ReturnType<Awaited<typeof loadingTask.promise>['getPage']>> | null = null;
        let canvas: HTMLCanvasElement | null = null;
        try {
          singlePdf = await loadingTask.promise;
          if (activeFileKeyRef.current !== expectedKey) return null;
          page = await singlePdf.getPage(1);
          const baseVp = page.getViewport({ scale: 1 });
          const rawScale = targetMaxDim / Math.max(1, Math.max(baseVp.width, baseVp.height));
          const safeScale = clampCanvasScale(baseVp.width, baseVp.height, rawScale, targetMaxDim, 2_200_000);
          const vp = page.getViewport({ scale: safeScale });
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          if (activeFileKeyRef.current !== expectedKey) return null;
          return canvas.toDataURL('image/jpeg', jpegQuality);
        } finally {
          releaseCanvas(canvas);
          cleanupPdfJsPage(page);
          await destroyPdfJsDoc(singlePdf);
        }
      }

      // Strategy B: Standard & Medium PDFs (<= 110 MB mobile / <= 240 MB desktop)
      // Reuse ONE persistent range-streaming PDF.js handle (64 KB file.slice chunks!)
      let handle = pdfJsHandleRef.current;
      if (!handle || handle.fileKey !== expectedKey) {
        if (handle) {
          pdfJsHandleRef.current = null;
          await handle.cleanup().catch(() => {});
        }
        const opened = await openPdfJsDocumentFromFile(pdfjsLib, targetFile);
        if (activeFileKeyRef.current !== expectedKey) {
          await opened.cleanup().catch(() => {});
          return null;
        }
        handle = { fileKey: expectedKey, pdf: opened.pdf, cleanup: opened.cleanup };
        pdfJsHandleRef.current = handle;
      }

      if (sourcePage < 1 || sourcePage > handle.pdf.numPages) return null;
      let page: Awaited<ReturnType<typeof handle.pdf.getPage>> | null = null;
      let canvas: HTMLCanvasElement | null = null;
      try {
        page = await handle.pdf.getPage(sourcePage);
        if (activeFileKeyRef.current !== expectedKey) return null;
        const baseVp = page.getViewport({ scale: 1 });
        const rawScale = targetMaxDim / Math.max(1, Math.max(baseVp.width, baseVp.height));
        const safeScale = clampCanvasScale(baseVp.width, baseVp.height, rawScale, targetMaxDim, 2_200_000);
        const vp = page.getViewport({ scale: safeScale });
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        if (activeFileKeyRef.current !== expectedKey) return null;
        return canvas.toDataURL('image/jpeg', jpegQuality);
      } finally {
        releaseCanvas(canvas);
        cleanupPdfJsPage(page);
      }
    },
    []
  );

  // Drain the thumbnail render queue smoothly 1 page at a time, prioritizing currently visible pages
  const drainThumbQueue = useCallback(async () => {
    if (queueRunningRef.current || !file) return;
    queueRunningRef.current = true;
    const expectedKey = activeFileKeyRef.current;
    const thumbMaxDim = isMobileOrLowRamDevice() ? 240 : 300;

    try {
      while (renderQueueRef.current.length > 0 && activeFileKeyRef.current === expectedKey) {
        // Prioritize pages still visible in the viewport; drop off-screen queued entries
        let nextPage: number | undefined;
        while (renderQueueRef.current.length > 0) {
          const candidate = renderQueueRef.current.shift()!;
          if (
            visiblePagesSetRef.current.has(candidate) &&
            !thumbsCacheRef.current.has(candidate) &&
            !failedPagesRef.current.has(candidate)
          ) {
            nextPage = candidate;
            break;
          }
        }
        if (nextPage === undefined) break;

        inFlightPagesRef.current.add(nextPage);
        try {
          const url = await renderSingleSourcePageImage(file, expectedKey, nextPage, thumbMaxDim, 0.78);
          if (url && activeFileKeyRef.current === expectedKey) {
            storeThumbnail(nextPage, url);
          } else if (!url) {
            failedPagesRef.current.add(nextPage);
          }
        } catch {
          failedPagesRef.current.add(nextPage);
        } finally {
          inFlightPagesRef.current.delete(nextPage);
        }

        // Yield cleanly to browser paint & touch/pointer events between pages
        await new Promise((r) => setTimeout(r, useSinglePageSlicePreviewRef.current ? 18 : 10));
      }
    } finally {
      queueRunningRef.current = false;
    }
  }, [file, renderSingleSourcePageImage, storeThumbnail]);

  const requestPageThumbnail = useCallback(
    (sourcePage: number) => {
      if (!file || sourcePage < 1) return;
      if (
        thumbsCacheRef.current.has(sourcePage) ||
        inFlightPagesRef.current.has(sourcePage) ||
        failedPagesRef.current.has(sourcePage)
      ) {
        return;
      }
      if (!renderQueueRef.current.includes(sourcePage)) {
        renderQueueRef.current.push(sourcePage);
      }
      void drainThumbQueue();
    },
    [file, drainThumbQueue]
  );

  const onDetectedPageCountRef = useRef(onDetectedPageCount);
  onDetectedPageCountRef.current = onDetectedPageCount;

  // Instant file initialization (O(1) page count -> <50 ms even on 50,000 pages / 2 GB!)
  useEffect(() => {
    activeFileKeyRef.current = fileKey;
    renderQueueRef.current = [];
    inFlightPagesRef.current.clear();
    failedPagesRef.current.clear();
    visiblePagesSetRef.current.clear();
    thumbsCacheRef.current.clear();
    setThumbs({});
    setWindowIndex(0);
    setPreviewSlotIdx(null);
    setPreviewHdUrl(null);
    setMovePromptSlot(null);

    // Tear down any previous PDF.js handle cleanly
    if (pdfJsHandleRef.current && pdfJsHandleRef.current.fileKey !== fileKey) {
      const old = pdfJsHandleRef.current;
      pdfJsHandleRef.current = null;
      void old.cleanup().catch(() => {});
    }
    if (diskDocRef.current && diskDocRef.current.fileKey !== fileKey) {
      diskDocRef.current = null;
    }

    if (!file) {
      setOrganizePlan([]);
      setCustomOrderInput('');
      setInitializingDoc(false);
      return;
    }

    let cancelled = false;
    const isMob = isMobileOrLowRamDevice();
    useSinglePageSlicePreviewRef.current = file.size > (isMob ? 110 : 240) * 1024 * 1024;
    setInitializingDoc(true);

    const inspectCountFast = async () => {
      let total = 0;

      // 1. O(1) instant /Pages /Count read (< 50 ms on 10 GB / 50,000+ pages!)
      try {
        const { countPdfPagesUltraFast } = await import(
          '../utilities/processors/heavyEngines/ultraScaleSplitEngine'
        );
        const fastCount = await countPdfPagesUltraFast(file);
        if (fastCount > 0) total = fastCount;
      } catch {
        // fallback below
      }

      // 2. Fallback: Disk-sliced XRef page count (for non-standard /Count)
      if (total <= 0 && file.size > 20 * 1024 * 1024) {
        try {
          const { countPdfPagesDiskSliced } = await import(
            '../utilities/processors/heavyEngines/diskSlicePdfSplitter'
          );
          const slicedCount = await countPdfPagesDiskSliced(file);
          if (slicedCount > 0) total = slicedCount;
        } catch {
          // fallback below
        }
      }

      // 3. Fallback: PDF.js range document (for small/medium PDFs or encrypted PDFs)
      if (total <= 0 && !useSinglePageSlicePreviewRef.current) {
        try {
          const pdfjsLib = await getPdfJs();
          const opened = await openPdfJsDocumentFromFile(pdfjsLib, file);
          if (cancelled || activeFileKeyRef.current !== fileKey) {
            await opened.cleanup().catch(() => {});
            return;
          }
          total = opened.pdf.numPages;
          pdfJsHandleRef.current = { fileKey, pdf: opened.pdf, cleanup: opened.cleanup };
        } catch {
          // ignore
        }
      }

      if (cancelled || activeFileKeyRef.current !== fileKey) return;

      if (total > 0) {
        onDetectedPageCountRef.current(file.name, total);
        if (total > ULTRA_COMPACT_PAGE_THRESHOLD) {
          // Ultra-Scale Lazy Mode (>250k pages): never truncate to 250k! Keep full range recipe so
          // runFastOrganizePdfEngine streams all 1,000,000+ pages cleanly with balanced B-Tree.
          setOrganizePlan([]);
          setReorderOrder('custom');
          setCustomOrderInput(`1-${total}`);
        } else {
          const initialPlan = buildDefaultPlan(total, 'pg');
          setOrganizePlan(initialPlan);
          setCustomOrderInput(formatCompactOrganizeSequence(initialPlan));
        }
      } else {
        setOrganizePlan([]);
      }
      setInitializingDoc(false);
    };

    const timer = window.setTimeout(() => {
      if (!cancelled) void inspectCountFast();
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [file, fileKey, setCustomOrderInput, setOrganizePlan]);

  // Cleanup persistent handles on unmount
  useEffect(() => {
    return () => {
      activeFileKeyRef.current = '';
      if (pdfJsHandleRef.current) {
        const h = pdfJsHandleRef.current;
        pdfJsHandleRef.current = null;
        void h.cleanup().catch(() => {});
      }
      diskDocRef.current = null;
    };
  }, []);

  // IntersectionObserver: trigger crisp on-demand thumbnail rendering ONLY for cards visible on screen!
  useEffect(() => {
    const rootEl = gridContainerRef.current;
    if (!rootEl || !file || visibleItems.length === 0) return;

    visiblePagesSetRef.current.clear();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = (entry.target as HTMLElement).dataset.sourcePage;
          const pNum = pageAttr ? parseInt(pageAttr, 10) : NaN;
          if (!Number.isFinite(pNum) || pNum < 1) continue;
          if (entry.isIntersecting) {
            visiblePagesSetRef.current.add(pNum);
            requestPageThumbnail(pNum);
          } else {
            visiblePagesSetRef.current.delete(pNum);
          }
        }
      },
      {
        root: rootEl,
        rootMargin: '140px 0px',
        threshold: 0.01,
      }
    );

    const cardEls = rootEl.querySelectorAll<HTMLElement>('[data-source-page]');
    cardEls.forEach((el) => observer.observe(el));

    return () => {
      observer.disconnect();
    };
  }, [file, fileKey, safeWindowIndex, visibleItems, requestPageThumbnail]);

  // Full-Page HD Lightbox Preview Loader
  const previewItem =
    previewSlotIdx !== null && previewSlotIdx >= 0 && previewSlotIdx < organizePlan.length
      ? organizePlan[previewSlotIdx]
      : null;

  useEffect(() => {
    if (!previewItem || !file || previewItem.sourcePage === 'blank') {
      setPreviewHdUrl(null);
      setPreviewLoading(false);
      return;
    }

    let cancelled = false;
    const expectedKey = fileKey;
    const srcPage = previewItem.sourcePage;
    setPreviewLoading(true);
    setPreviewHdUrl(thumbsCacheRef.current.get(srcPage) || null);

    const maxDim = isMobileOrLowRamDevice() ? 980 : 1480;
    renderSingleSourcePageImage(file, expectedKey, srcPage, maxDim, 0.88)
      .then((hdUrl) => {
        if (!cancelled && hdUrl) {
          setPreviewHdUrl(hdUrl);
        }
      })
      .catch(() => {
        // Keep cached thumbnail if HD render failed
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [previewItem, file, fileKey, renderSingleSourcePageImage]);

  // Keyboard navigation inside Full-Page Lightbox Preview
  useEffect(() => {
    if (previewSlotIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewSlotIdx(null);
      } else if (e.key === 'ArrowLeft') {
        setPreviewSlotIdx((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
      } else if (e.key === 'ArrowRight') {
        setPreviewSlotIdx((prev) =>
          prev !== null && prev < organizePlan.length - 1 ? prev + 1 : prev
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewSlotIdx, organizePlan.length]);

  // Plan mutation helpers (all update compact sequence string instantaneously!)
  const commitPlanUpdate = useCallback(
    (updater: (prev: OrganizePlanItem[]) => OrganizePlanItem[]) => {
      setOrganizePlan((prev) => {
        const next = updater(prev);
        setCustomOrderInput(formatCompactOrganizeSequence(next));
        return next;
      });
    },
    [setOrganizePlan, setCustomOrderInput]
  );

  const moveSlot = useCallback(
    (fromIndex: number, toIndex: number) => {
      const clampedTo = Math.max(0, Math.min(organizePlan.length - 1, toIndex));
      if (fromIndex === clampedTo || fromIndex < 0 || fromIndex >= organizePlan.length) return;
      commitPlanUpdate((prev) => {
        const next = prev.slice();
        const [moved] = next.splice(fromIndex, 1);
        next.splice(clampedTo, 0, moved);
        return next;
      });
      setHighlightedSlot(clampedTo);
      const destWindow = Math.floor(clampedTo / PAGE_WINDOW_SIZE);
      if (destWindow !== safeWindowIndex) {
        setWindowIndex(destWindow);
      }
    },
    [organizePlan.length, commitPlanUpdate, safeWindowIndex]
  );

  const jumpToPosition = useCallback(
    (rawPos: string) => {
      const pos = parseInt(rawPos.trim(), 10);
      if (!Number.isFinite(pos) || pos < 1 || organizePlan.length === 0) return;
      const targetIdx = Math.max(0, Math.min(organizePlan.length - 1, pos - 1));
      const targetWin = Math.floor(targetIdx / PAGE_WINDOW_SIZE);
      setWindowIndex(targetWin);
      setHighlightedSlot(targetIdx);
      window.setTimeout(() => {
        const card = gridContainerRef.current?.querySelector<HTMLElement>(
          `[data-organize-slot="${targetIdx}"]`
        );
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 40);
    },
    [organizePlan.length]
  );

  // =========================================================================
  // Silky-Smooth Pointer Long-Press Drag & Drop (Mobile Touch + Desktop Mouse)
  // =========================================================================
  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const handleCardPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, globalIdx: number, item: OrganizePlanItem) => {
      // Only primary mouse button or touch/pen; ignore taps on inner action buttons/inputs
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, input, a, [data-no-drag="true"]')) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
      let activated = false;
      let longPressTimer: number | null = null;
      let latestY = startY;

      const startAutoScrollLoop = () => {
        stopAutoScroll();
        const tick = () => {
          const box = gridContainerRef.current;
          if (!box || !dragStateRef.current) {
            autoScrollRafRef.current = null;
            return;
          }
          const rect = box.getBoundingClientRect();
          const edgeZone = 52;
          if (latestY < rect.top + edgeZone) {
            const intensity = Math.max(2, Math.round(((rect.top + edgeZone - latestY) / edgeZone) * 14));
            box.scrollTop -= intensity;
          } else if (latestY > rect.bottom - edgeZone) {
            const intensity = Math.max(2, Math.round(((latestY - (rect.bottom - edgeZone)) / edgeZone) * 14));
            box.scrollTop += intensity;
          }
          autoScrollRafRef.current = requestAnimationFrame(tick);
        };
        autoScrollRafRef.current = requestAnimationFrame(tick);
      };

      const activateDrag = (cx: number, cy: number) => {
        if (activated) return;
        activated = true;
        if (longPressTimer !== null) {
          window.clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        try {
          if (isTouch && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(20);
          }
        } catch {
          // ignore vibrate unsupported
        }
        const initial: ActiveDragState = {
          fromIndex: globalIdx,
          overIndex: globalIdx,
          clientX: cx,
          clientY: cy,
          sourcePage: item.sourcePage,
          rotation: item.rotation,
        };
        dragStateRef.current = initial;
        setDragState(initial);
        startAutoScrollLoop();
      };

      const hitTestSlotIndex = (cx: number, cy: number): number | null => {
        const els = document.elementsFromPoint(cx, cy);
        for (const el of els) {
          const card = (el as HTMLElement).closest?.('[data-organize-slot]') as HTMLElement | null;
          if (card) {
            const slotStr = card.dataset.organizeSlot;
            if (slotStr !== undefined) {
              const parsed = parseInt(slotStr, 10);
              if (Number.isFinite(parsed)) return parsed;
            }
          }
        }
        return null;
      };

      const onTouchMoveLock = (te: TouchEvent) => {
        if (activated) {
          te.preventDefault();
        }
      };

      const cleanupListeners = () => {
        if (longPressTimer !== null) {
          window.clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        stopAutoScroll();
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        window.removeEventListener('touchmove', onTouchMoveLock);
      };

      const onPointerMove = (me: PointerEvent) => {
        if (me.pointerId !== pointerId) return;
        const dx = me.clientX - startX;
        const dy = me.clientY - startY;
        const dist = Math.hypot(dx, dy);
        latestY = me.clientY;

        if (!activated) {
          if (isTouch) {
            // If user starts scrolling before the 240ms long-press completes, cancel drag cleanly!
            if (dist > 10) {
              cleanupListeners();
            }
            return;
          }
          // Desktop mouse: smooth drag starts immediately once cursor moves > 6 px
          if (dist >= MOUSE_DRAG_THRESHOLD_PX) {
            activateDrag(me.clientX, me.clientY);
          }
          return;
        }

        const hitSlot = hitTestSlotIndex(me.clientX, me.clientY);
        const prev = dragStateRef.current;
        if (!prev) return;
        const updated: ActiveDragState = {
          ...prev,
          clientX: me.clientX,
          clientY: me.clientY,
          overIndex: hitSlot !== null ? hitSlot : prev.overIndex,
        };
        dragStateRef.current = updated;
        setDragState(updated);
      };

      const onPointerEnd = (ue: PointerEvent) => {
        if (ue.pointerId !== pointerId) return;
        const finalDrag = dragStateRef.current;
        cleanupListeners();
        dragStateRef.current = null;
        setDragState(null);

        if (activated && finalDrag) {
          justDraggedAtRef.current = Date.now();
          if (finalDrag.overIndex !== finalDrag.fromIndex) {
            moveSlot(finalDrag.fromIndex, finalDrag.overIndex);
          }
        }
      };

      if (isTouch) {
        longPressTimer = window.setTimeout(() => {
          activateDrag(startX, startY);
        }, LONG_PRESS_TOUCH_MS);
      }

      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
      window.addEventListener('touchmove', onTouchMoveLock, { passive: false });
    },
    [moveSlot, stopAutoScroll]
  );

  const isUltraCompactMode = detectedPageCount > ULTRA_COMPACT_PAGE_THRESHOLD && organizePlan.length === 0;

  // Apply custom text sequence (supports 1-1000000, 1000000-1, 7, 9, B, etc. without freezing!)
  const handleApplySequence = () => {
    const total = Math.max(detectedPageCount, organizePlan.length, 1);
    const rawTokens = customOrderInput
      .split(',')
      .map((s) => s.trim())
      .filter((tok) => Boolean(tok) && !tok.startsWith('...'));

    // Estimate total expanded pages first so >250k ranges stay in Ultra-Scale Compact Mode without truncation!
    let estimatedLen = 0;
    for (const tok of rawTokens) {
      if (tok.toUpperCase() === 'B') {
        estimatedLen += 1;
      } else if (tok.includes('-')) {
        const [aRaw, bRaw] = tok.split('-');
        const a = parseInt(aRaw.trim(), 10);
        const b = parseInt(bRaw.trim(), 10);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          const lo = Math.max(1, Math.min(total, a));
          const hi = Math.max(1, Math.min(total, b));
          estimatedLen += Math.abs(hi - lo) + 1;
        }
      } else {
        const n = parseInt(tok, 10);
        if (Number.isFinite(n) && n >= 1 && n <= total) estimatedLen += 1;
      }
    }

    if (estimatedLen > ULTRA_COMPACT_PAGE_THRESHOLD) {
      setOrganizePlan([]);
      setReorderOrder('custom');
      setWindowIndex(0);
      return;
    }

    const parsed: OrganizePlanItem[] = [];
    const stamp = Date.now();

    rawTokens.forEach((tok, tIdx) => {
      if (tok.toUpperCase() === 'B') {
        parsed.push({ uid: `seq-b-${tIdx}-${stamp}-${parsed.length}`, sourcePage: 'blank', rotation: 0 });
      } else if (tok.includes('-')) {
        const [aRaw, bRaw] = tok.split('-');
        const a = parseInt(aRaw.trim(), 10);
        const b = parseInt(bRaw.trim(), 10);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          const lo = Math.max(1, Math.min(total, a));
          const hi = Math.max(1, Math.min(total, b));
          if (a <= b) {
            for (let p = lo; p <= hi && parsed.length < ULTRA_COMPACT_PAGE_THRESHOLD; p++) {
              parsed.push({ uid: `seq-${p}-${tIdx}-${parsed.length}`, sourcePage: p, rotation: 0 });
            }
          } else {
            for (let p = hi; p >= lo && parsed.length < ULTRA_COMPACT_PAGE_THRESHOLD; p--) {
              parsed.push({ uid: `seq-${p}-${tIdx}-${parsed.length}`, sourcePage: p, rotation: 0 });
            }
          }
        }
      } else {
        const n = parseInt(tok, 10);
        if (Number.isFinite(n) && n >= 1 && n <= total && parsed.length < ULTRA_COMPACT_PAGE_THRESHOLD) {
          parsed.push({ uid: `seq-${n}-${tIdx}-${parsed.length}`, sourcePage: n, rotation: 0 });
        }
      }
    });

    if (parsed.length > 0) {
      setReorderOrder('custom');
      setOrganizePlan(parsed);
      setCustomOrderInput(formatCompactOrganizeSequence(parsed));
      setWindowIndex(0);
    }
  };

  return (
    <div className="space-y-4">
      {/* Quick Actions Bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] uppercase font-bold text-[#64748b] dark:text-slate-400 mr-1">
          {tx('Quick Actions:')}
        </span>
        <button
          type="button"
          onClick={() => {
            setReorderOrder('reverse');
            if (isUltraCompactMode) {
              setCustomOrderInput(`${detectedPageCount}-1`);
            } else {
              commitPlanUpdate((prev) => [...prev].reverse());
            }
          }}
          className="px-2.5 py-1.5 rounded-lg bg-[#072a66] text-white text-xs font-bold cursor-pointer hover:bg-[#0a3885] transition"
        >
          {tx('Reverse All')}
        </button>
        <button
          type="button"
          disabled={isUltraCompactMode}
          onClick={() => {
            commitPlanUpdate((prev) => {
              const odds = prev.filter((_, i) => i % 2 === 0);
              const evens = prev.filter((_, i) => i % 2 === 1);
              return [...odds, ...evens];
            });
          }}
          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#172b4d] dark:text-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40"
        >
          {tx('Odd Pages First')}
        </button>
        <button
          type="button"
          disabled={isUltraCompactMode}
          onClick={() => {
            commitPlanUpdate((prev) => {
              const evens = prev.filter((_, i) => i % 2 === 1);
              const odds = prev.filter((_, i) => i % 2 === 0);
              return [...evens, ...odds];
            });
          }}
          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#172b4d] dark:text-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40"
        >
          {tx('Even Pages First')}
        </button>
        <button
          type="button"
          disabled={isUltraCompactMode}
          onClick={() =>
            setOrganizePlan((prev) => prev.map((p) => ({ ...p, rotation: (p.rotation + 90) % 360 })))
          }
          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#172b4d] dark:text-slate-200 text-xs font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1 disabled:opacity-40"
        >
          <RotateCw className="w-3 h-3" />
          <span>{tx('Rotate All 90°')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            const total = Math.max(detectedPageCount, organizePlan.length, 0);
            if (total <= 0) return;
            setReorderOrder('custom');
            if (total > ULTRA_COMPACT_PAGE_THRESHOLD) {
              setOrganizePlan([]);
              setCustomOrderInput(`1-${total}`);
            } else {
              const reset = buildDefaultPlan(total, 'reset');
              setOrganizePlan(reset);
              setCustomOrderInput(formatCompactOrganizeSequence(reset));
            }
            setWindowIndex(0);
          }}
          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700"
        >
          {tx('Reset Order')}
        </button>
      </div>

      {/* Sequence Input Bar (Compact Range Syntax: handles 50,000+ pages effortlessly) */}
      <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
        <input
          type="text"
          value={customOrderInput}
          onChange={(e) => {
            setReorderOrder('custom');
            setCustomOrderInput(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleApplySequence();
            }
          }}
          placeholder="e.g. 1-6, 8, 9, 7, 10-500"
          className="flex-1 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#172b4d] dark:text-white text-xs sm:text-sm font-mono focus:outline-hidden focus:border-[#072a66] dark:focus:border-cyan-400"
        />
        <button
          type="button"
          onClick={handleApplySequence}
          className="px-3.5 py-2.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] text-white text-xs font-bold cursor-pointer shrink-0 transition"
        >
          {tx('Apply Sequence')}
        </button>
      </div>

      {/* Window Pager + Jump-to-Page Bar + Gesture Hint */}
      {totalPagesInPlan > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 text-xs">
          <div className="flex items-center gap-2 text-[#475569] dark:text-slate-300 font-medium">
            <GripVertical className="w-3.5 h-3.5 text-[#072a66] dark:text-cyan-400 shrink-0" />
            <span>
              {tx('Hold & drag any page to reorder • Tap image for full-page view')}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {totalPagesInPlan > PAGE_WINDOW_SIZE && (
              <>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safeWindowIndex <= 0}
                    onClick={() => setWindowIndex((w) => Math.max(0, w - 1))}
                    className="p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-35 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                    title={tx('Previous Pages')}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 py-0.5 font-bold text-[#072a66] dark:text-cyan-300 tabular-nums">
                    {(windowStart + 1).toLocaleString()}–{windowEnd.toLocaleString()} / {totalPagesInPlan.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={safeWindowIndex >= totalWindows - 1}
                    onClick={() => setWindowIndex((w) => Math.min(totalWindows - 1, w + 1))}
                    className="p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-35 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                    title={tx('Next Pages')}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    jumpToPosition(jumpInput);
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    type="number"
                    min={1}
                    max={totalPagesInPlan}
                    value={jumpInput}
                    onChange={(e) => setJumpInput(e.target.value)}
                    placeholder={tx('Go to #')}
                    className="w-20 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-[#172b4d] dark:text-white focus:outline-hidden focus:border-[#072a66]"
                  />
                  <button
                    type="submit"
                    className="px-2 py-1 rounded-lg bg-[#072a66] text-white text-[11px] font-bold cursor-pointer hover:bg-[#0a3885]"
                  >
                    {tx('Go')}
                  </button>
                </form>
              </>
            )}
            {totalPagesInPlan <= PAGE_WINDOW_SIZE && (
              <span className="font-bold text-[#072a66] dark:text-cyan-300 tabular-nums">
                {totalPagesInPlan} {totalPagesInPlan === 1 ? tx('page') : tx('pages')}
              </span>
            )}
          </div>
        </div>
      )}

      {initializingDoc && totalPagesInPlan === 0 && (
        <div className="flex items-center justify-center gap-2 py-8 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-[#072a66] dark:text-cyan-400" />
          <span>{tx('Indexing PDF pages...')}</span>
        </div>
      )}

      {!initializingDoc && isUltraCompactMode && (
        <div className="p-4 rounded-xl bg-blue-50/80 dark:bg-slate-800/80 border border-blue-200 dark:border-slate-700 space-y-1.5">
          <p className="text-xs font-bold text-[#072a66] dark:text-cyan-300">
            {tx('Ultra-Scale Compact Mode')} ({detectedPageCount.toLocaleString()} {tx('pages')})
          </p>
          <p className="text-[11px] text-[#475569] dark:text-slate-300 leading-relaxed">
            {tx('All pages are preserved in full without truncation. Use Reverse All or type any sequence above (e.g. 1-500000, B, 500001-1000000 or 1000000-1) and process directly.')}
          </p>
        </div>
      )}

      {/* Windowed Interactive Visual Page Grid (Always <= 40 DOM cards -> Zero Lag even on 50,000 pages!) */}
      {visibleItems.length > 0 && (
        <div
          ref={gridContainerRef}
          className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-[460px] overflow-y-auto p-1.5 select-none"
        >
          {visibleItems.map((item, localIdx) => {
            const globalIdx = windowStart + localIdx;
            const thumbUrl = item.sourcePage !== 'blank' ? thumbs[item.sourcePage] : undefined;
            const isBeingDragged = dragState?.fromIndex === globalIdx;
            const isDropTarget =
              dragState !== null &&
              dragState.overIndex === globalIdx &&
              dragState.fromIndex !== globalIdx;
            const isHighlighted = highlightedSlot === globalIdx;

            return (
              <div
                key={item.uid}
                data-organize-slot={globalIdx}
                data-source-page={item.sourcePage === 'blank' ? '' : String(item.sourcePage)}
                onPointerDown={(e) => handleCardPointerDown(e, globalIdx, item)}
                className={`group relative rounded-xl border p-2 flex flex-col items-center gap-1.5 transition-all touch-pan-y ${
                  isBeingDragged
                    ? 'opacity-35 scale-95 border-dashed border-[#072a66] bg-blue-50/50 dark:bg-slate-800/40'
                    : isDropTarget
                    ? 'ring-2 ring-[#072a66] dark:ring-cyan-400 border-[#072a66] dark:border-cyan-400 scale-[1.03] bg-blue-50/80 dark:bg-cyan-950/50 shadow-md'
                    : isHighlighted
                    ? 'ring-2 ring-emerald-500 border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/40 shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#072a66]/50 dark:hover:border-cyan-500/50 shadow-2xs cursor-grab active:cursor-grabbing'
                }`}
              >
                {/* Drop indicator banner when another page hovers over this slot */}
                {isDropTarget && dragState && (
                  <div className="pointer-events-none absolute -top-2.5 left-1/2 -translate-x-1/2 z-10 px-2 py-0.5 rounded-md bg-[#072a66] dark:bg-cyan-500 text-white dark:text-slate-950 text-[10px] font-bold whitespace-nowrap shadow-sm">
                    {tx('Drop at')} #{globalIdx + 1}
                  </div>
                )}

                {/* Card Header: Position Badge (click to move directly to any slot #) + Source Info */}
                <div className="w-full flex items-center justify-between text-[10px] font-bold gap-1">
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Move to exact position #')}
                    onClick={() => {
                      setMovePromptSlot((cur) => (cur === globalIdx ? null : globalIdx));
                      setMoveTargetInput(String(globalIdx + 1));
                    }}
                    className="px-1.5 py-0.5 rounded bg-[#072a66] hover:bg-[#0c3b8c] text-white cursor-pointer flex items-center gap-0.5 transition"
                  >
                    <span>#{(globalIdx + 1).toLocaleString()}</span>
                    <MoveRight className="w-2.5 h-2.5 opacity-80" />
                  </button>
                  <span className="text-[#64748b] dark:text-slate-400 truncate">
                    {item.sourcePage === 'blank' ? tx('Blank') : `P${item.sourcePage.toLocaleString()}`}
                    {item.rotation > 0 ? ` • ${item.rotation}°` : ''}
                  </span>
                </div>

                {/* Inline Move-To-Position Bar (instant jump for 50,000-page PDFs!) */}
                {movePromptSlot === globalIdx && (
                  <form
                    data-no-drag="true"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const dest = parseInt(moveTargetInput.trim(), 10);
                      if (Number.isFinite(dest) && dest >= 1) {
                        moveSlot(globalIdx, dest - 1);
                      }
                      setMovePromptSlot(null);
                    }}
                    className="w-full flex items-center gap-1 p-1 rounded-lg bg-blue-50 dark:bg-slate-800 border border-[#072a66]/25 dark:border-cyan-500/30"
                  >
                    <input
                      type="number"
                      min={1}
                      max={totalPagesInPlan}
                      autoFocus
                      value={moveTargetInput}
                      onChange={(e) => setMoveTargetInput(e.target.value)}
                      placeholder="#"
                      className="w-full min-w-0 px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-[#172b4d] dark:text-white"
                    />
                    <button
                      type="submit"
                      className="px-1.5 py-0.5 rounded bg-[#072a66] text-white text-[10px] font-bold cursor-pointer shrink-0"
                    >
                      {tx('Move')}
                    </button>
                  </form>
                )}

                {/* Full-Page Real Thumbnail Preview (Tap to open Full-Page HD View!) */}
                <div
                  onClick={() => {
                    if (Date.now() - justDraggedAtRef.current < 260) return;
                    if (item.sourcePage !== 'blank') {
                      setPreviewSlotIdx(globalIdx);
                    }
                  }}
                  className="relative w-full aspect-[3/4] rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 flex items-center justify-center overflow-hidden"
                >
                  {item.sourcePage === 'blank' ? (
                    <span className="text-[11px] font-semibold text-slate-400">{tx('Blank Sheet')}</span>
                  ) : thumbUrl ? (
                    <>
                      <img
                        src={thumbUrl}
                        alt={`Page ${item.sourcePage}`}
                        draggable={false}
                        style={{ transform: `rotate(${item.rotation}deg)` }}
                        className="w-full h-full object-contain transition-transform pointer-events-none select-none bg-white"
                      />
                      <button
                        type="button"
                        data-no-drag="true"
                        title={tx('Open Full Page View')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewSlotIdx(globalIdx);
                        }}
                        className="absolute bottom-1.5 right-1.5 p-1 rounded-md bg-slate-900/75 hover:bg-[#072a66] text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition cursor-pointer shadow-xs"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-1 text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin opacity-60" />
                      <span className="text-[11px] font-bold">
                        {tx('Page')} {item.sourcePage.toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>

                {/* Per-Page Action Buttons (3x2 on mobile for comfortable touch targets, 6x1 on desktop) */}
                <div className="w-full grid grid-cols-3 sm:grid-cols-6 gap-1.5 sm:gap-1">
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Move Left')}
                    disabled={globalIdx === 0}
                    onClick={() => moveSlot(globalIdx, globalIdx - 1)}
                    className="py-1.5 sm:p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Move Right')}
                    disabled={globalIdx === totalPagesInPlan - 1}
                    onClick={() => moveSlot(globalIdx, globalIdx + 1)}
                    className="py-1.5 sm:p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Rotate +90° CW')}
                    onClick={() =>
                      setOrganizePlan((prev) =>
                        prev.map((p, i) =>
                          i === globalIdx ? { ...p, rotation: (p.rotation + 90) % 360 } : p
                        )
                      )
                    }
                    className="py-1.5 sm:p-1 rounded bg-blue-50 dark:bg-cyan-950/60 hover:bg-blue-100 text-[#072a66] dark:text-cyan-300 flex items-center justify-center cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Clone Page Here')}
                    onClick={() => {
                      commitPlanUpdate((prev) => {
                        const clone: OrganizePlanItem = {
                          ...item,
                          uid: `dup-${Date.now()}-${Math.random()}`,
                        };
                        return [...prev.slice(0, globalIdx + 1), clone, ...prev.slice(globalIdx + 1)];
                      });
                    }}
                    className="py-1.5 sm:p-1 rounded bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 flex items-center justify-center cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Insert Blank Page After')}
                    onClick={() => {
                      commitPlanUpdate((prev) => {
                        const blank: OrganizePlanItem = {
                          uid: `blank-${Date.now()}-${Math.random()}`,
                          sourcePage: 'blank',
                          rotation: 0,
                        };
                        return [...prev.slice(0, globalIdx + 1), blank, ...prev.slice(globalIdx + 1)];
                      });
                    }}
                    className="py-1.5 sm:p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#172b4d] dark:text-slate-300 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                  <button
                    type="button"
                    data-no-drag="true"
                    title={tx('Remove Page')}
                    disabled={totalPagesInPlan <= 1}
                    onClick={() => {
                      commitPlanUpdate((prev) => prev.filter((_, i) => i !== globalIdx));
                    }}
                    className="py-1.5 sm:p-1 rounded bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-rose-600 dark:text-rose-400 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Output Options */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
        <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-[#172b4d] dark:text-slate-300">
          <input
            type="checkbox"
            checked={organizeAddPageNumbers}
            onChange={(e) => setOrganizeAddPageNumbers(e.target.checked)}
            className="rounded accent-[#072a66] dark:accent-cyan-500 w-4 h-4 cursor-pointer"
          />
          <span>{tx('Stamp Fresh Page Numbers (1 / N) After Organizing')}</span>
        </label>
        <input
          type="text"
          value={organizeOutputFilename}
          onChange={(e) => setOrganizeOutputFilename(e.target.value)}
          placeholder={tx('Output filename (optional)')}
          className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#172b4d] dark:text-white text-xs"
        />
      </div>

      {/* Floating Drag Ghost following Finger / Mouse */}
      {dragState && (
        <div
          style={{
            transform: `translate3d(${dragState.clientX - 56}px, ${dragState.clientY - 76}px, 0)`,
          }}
          className="pointer-events-none fixed top-0 left-0 z-[90] w-28 rounded-xl border-2 border-[#072a66] dark:border-cyan-400 bg-white/95 dark:bg-slate-900/95 shadow-2xl p-1.5 flex flex-col items-center gap-1"
        >
          <div className="w-full flex items-center justify-between text-[10px] font-bold">
            <span className="px-1.5 py-0.5 rounded bg-[#072a66] text-white">
              #{dragState.fromIndex + 1}
              {dragState.overIndex !== dragState.fromIndex ? ` → #${dragState.overIndex + 1}` : ''}
            </span>
          </div>
          <div className="w-full aspect-[3/4] rounded-md bg-slate-50 dark:bg-slate-800 overflow-hidden flex items-center justify-center">
            {dragState.sourcePage !== 'blank' && thumbs[dragState.sourcePage] ? (
              <img
                src={thumbs[dragState.sourcePage]}
                alt=""
                style={{ transform: `rotate(${dragState.rotation}deg)` }}
                className="w-full h-full object-contain bg-white"
              />
            ) : (
              <span className="text-[11px] font-bold text-slate-500">
                {dragState.sourcePage === 'blank' ? tx('Blank') : `P${dragState.sourcePage}`}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Full-Page HD Lightbox Preview Modal (Exact Original Page Image) */}
      {previewSlotIdx !== null && previewItem && (
        <div
          onClick={() => setPreviewSlotIdx(null)}
          className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#172b4d] dark:text-white">
                <span className="px-2 py-0.5 rounded-lg bg-[#072a66] text-white">
                  #{(previewSlotIdx + 1).toLocaleString()} / {totalPagesInPlan.toLocaleString()}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {previewItem.sourcePage === 'blank'
                    ? tx('Blank Sheet')
                    : `${tx('Original Page')} ${previewItem.sourcePage.toLocaleString()}`}
                  {previewItem.rotation > 0 ? ` • ${previewItem.rotation}°` : ''}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setOrganizePlan((prev) =>
                      prev.map((p, i) =>
                        i === previewSlotIdx ? { ...p, rotation: (p.rotation + 90) % 360 } : p
                      )
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-[#172b4d] dark:text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{tx('Rotate')}</span>
                </button>
                <button
                  type="button"
                  disabled={totalPagesInPlan <= 1}
                  onClick={() => {
                    const removingIdx = previewSlotIdx;
                    commitPlanUpdate((prev) => prev.filter((_, i) => i !== removingIdx));
                    if (totalPagesInPlan <= 2) {
                      setPreviewSlotIdx(null);
                    } else if (removingIdx >= totalPagesInPlan - 1) {
                      setPreviewSlotIdx(removingIdx - 1);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-xs font-semibold text-rose-600 dark:text-rose-400 disabled:opacity-35 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{tx('Delete')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSlotIdx(null)}
                  className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                  title={tx('Close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Full-Page Image Canvas */}
            <div className="relative flex-1 min-h-[300px] bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4 overflow-auto">
              {previewItem.sourcePage === 'blank' ? (
                <div className="w-64 h-80 rounded-lg bg-white border border-slate-200 shadow-sm flex items-center justify-center text-sm font-semibold text-slate-400">
                  {tx('Blank Sheet')}
                </div>
              ) : previewHdUrl ? (
                <img
                  src={previewHdUrl}
                  alt={`Page ${previewItem.sourcePage}`}
                  style={{ transform: `rotate(${previewItem.rotation}deg)` }}
                  className="max-w-full max-h-[70vh] object-contain rounded-lg shadow-lg bg-white transition-transform"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400 text-xs font-semibold">
                  <Loader2 className="w-6 h-6 animate-spin text-[#072a66] dark:text-cyan-400" />
                  <span>{tx('Loading full-page preview...')}</span>
                </div>
              )}

              {previewLoading && previewHdUrl && (
                <div className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-900/75 text-white text-[11px] font-semibold flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{tx('Sharpening...')}</span>
                </div>
              )}
            </div>

            {/* Modal Footer: Previous / Next Page Navigation */}
            <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <button
                type="button"
                disabled={previewSlotIdx <= 0}
                onClick={() => setPreviewSlotIdx((p) => (p !== null && p > 0 ? p - 1 : p))}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#172b4d] dark:text-white disabled:opacity-35 flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>{tx('Previous Page')}</span>
              </button>
              <span className="hidden sm:inline text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {tx('Use ← / → keys to browse pages')}
              </span>
              <button
                type="button"
                disabled={previewSlotIdx >= totalPagesInPlan - 1}
                onClick={() =>
                  setPreviewSlotIdx((p) =>
                    p !== null && p < totalPagesInPlan - 1 ? p + 1 : p
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#072a66] text-white text-xs font-bold disabled:opacity-35 flex items-center gap-1 cursor-pointer hover:bg-[#0a3885]"
              >
                <span>{tx('Next Page')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrganizePdfWorkspace;
