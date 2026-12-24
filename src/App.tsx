/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react';
import { TOOLS, POPULAR_TOOL_IDS } from './tools/toolRegistry';
import { ToolDefinition, ToolCategory, SupportedLanguage, SitePageId } from './types';
import {
  SUPPORTED_LANGUAGES,
  ensureAllLocaleBundlesLoaded,
  getDictionary,
  getLocalizedTool,
} from './translations';
import { ensureUiPhrasesLoaded } from './translations/workspaceUiPhrases';
import {
  getLocalizedSitePageMeta,
  resolveSitePageFromLocation,
} from './data/sitePageMeta';
import { ToolIconDefs } from './icons/ToolIcons';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { QuickAccessStrip } from './components/QuickAccessStrip';
import { PopularTools } from './components/PopularTools';
import { CategoryGrid } from './components/CategoryGrid';
import { ToolGrid } from './components/ToolGrid';
import { WhyChooseUs } from './components/WhyChooseUs';
import { Footer } from './components/Footer';
import { SmartDropOverlay } from './components/SmartDropOverlay';
import { BackToTopButton } from './components/BackToTopButton';
import { ToolErrorBoundary } from './components/ToolErrorBoundary';
import { protectBlobOpfsSegments } from './utilities/processors/shared';
import { getAppBaseOrigin, stripBasePath, withBasePath } from './utilities/basePath';
import {
  buildLocalizedPath,
  parseLocalizedPath,
  resolveInitialLanguage,
} from './utilities/localeRouting';
import {
  DEFAULT_ROBOTS,
  NOINDEX_ROBOTS,
  OG_IMAGE_ALT,
  OG_IMAGE_PATH,
  OG_LOCALE_BY_LANG,
  SITE_NAME,
  buildHomeJsonLd,
  buildHreflangAlternates,
  buildSitePageJsonLd,
  buildSitemapJsonLd,
  buildToolJsonLd,
  buildToolSeoDescription,
  buildToolSeoKeywords,
  buildToolSeoTitle,
  getLocalizedHomeSeo,
} from './utilities/seoMeta';

const CHUNK_RELOAD_GUARD_KEY = 'smart_pdf_chunk_reload_at';

function isDynamicImportFetchError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk/i.test(
    msg
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    const retryDelaysMs = [250, 650, 1300];
    let lastError: unknown;
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      try {
        return await factory();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportFetchError(err)) {
          throw err;
        }
        if (attempt < retryDelaysMs.length) {
          await new Promise<void>((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
        }
      }
    }

    // All retries failed due to stale bundle/server restart: perform at most one guarded reload per 15s
    try {
      const now = Date.now();
      const prevReload = Number(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
      if (!Number.isFinite(prevReload) || now - prevReload > 15_000) {
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
        window.location.reload();
        return await new Promise<{ default: T }>(() => {});
      }
    } catch {
      // Ignore storage/reload restrictions and fall through to ErrorBoundary
    }

    throw lastError;
  });
}

const ToolWorkspace = lazyWithRetry(() =>
  import('./components/ToolWorkspace').then((m) => ({ default: m.ToolWorkspace }))
);
const SmartToolsWorkspace = lazyWithRetry(() =>
  import('./components/SmartToolsWorkspace').then((m) => ({ default: m.SmartToolsWorkspace }))
);
const CommandPalette = lazyWithRetry(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);

const SMART_TOOL_ID_SET = new Set([
  'exam-form-prepper',
  'pdf-clutter-stripper',
  'pdf-reading-analyzer',
  'booklet-duplex-simulator',
  'pdf-privacy-sanitizer',
  'spot-diff-pdf',
]);
const SitePageView = lazyWithRetry(() =>
  import('./components/SitePageView').then((m) => ({ default: m.SitePageView }))
);
const SitemapView = lazyWithRetry(() =>
  import('./components/SitemapView').then((m) => ({ default: m.SitemapView }))
);

const FAVORITES_STORAGE_KEY = 'smart_pdf_favorites';
const RECENTS_STORAGE_KEY = 'smart_pdf_recents';
const TAB_TOOL_KEY = 'smart_pdf_tab_tool_id';
const TAB_HIDDEN_KEY = 'smart_pdf_tab_hidden';

function loadSavedIdList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function resolveIsSitemapFromLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const { routePath } = parseLocalizedPath(window.location.pathname);
  const cleanPath = routePath.replace(/\/+$/, '').toLowerCase();
  if (cleanPath === '/sitemap') return true;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('page')?.toLowerCase().trim() === 'sitemap';
  } catch {
    return false;
  }
}

function resolveToolFromLocation(): ToolDefinition | null {
  if (typeof window === 'undefined') return null;
  const { routePath } = parseLocalizedPath(window.location.pathname);
  const cleanPath = routePath.replace(/\/+$/, '');
  const match = cleanPath.match(/^\/tool\/([^/]+)$/i);
  if (match?.[1]) {
    return TOOLS.find((item) => item.id === decodeURIComponent(match[1])) || null;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const qTool = params.get('tool')?.trim();
    if (qTool) {
      return TOOLS.find((item) => item.id === qTool) || null;
    }
  } catch {
    // Ignore malformed search query
  }
  return null;
}

const TEMP_PATH_PATTERN =
  /^\/(tmp|temp|cache|uploads|downloads|blob|workers|api)(\/|$)/i;
const TEMP_FILE_EXT_PATTERN =
  /\.(tmp|temp|bak|blob|pdf|zip|docx|xlsx|pptx)$/i;
const TEMP_QUERY_KEYS = ['blob', 'file', 'tmp', 'temp', 'download', 'preview_id'];

function resolveIsBlockedOrNotFoundRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const rawPath = stripBasePath(window.location.pathname || '/');
  const rawClean = rawPath.replace(/\/+$/, '') || '/';
  const { routePath } = parseLocalizedPath(window.location.pathname || '/');
  const cleanPath = routePath.replace(/\/+$/, '') || '/';

  // Block deep-linking directly to temporary paths or transient file extensions
  if (
    TEMP_PATH_PATTERN.test(rawClean) ||
    TEMP_FILE_EXT_PATTERN.test(rawClean) ||
    TEMP_PATH_PATTERN.test(cleanPath) ||
    TEMP_FILE_EXT_PATTERN.test(cleanPath)
  ) {
    return true;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    for (const key of TEMP_QUERY_KEYS) {
      if (params.has(key)) return true;
    }
    if (params.has('tool') && !resolveToolFromLocation()) {
      return true;
    }
    if (params.has('page') && !resolveSitePageFromLocation() && !resolveIsSitemapFromLocation()) {
      return true;
    }
  } catch {
    // Ignore malformed query string
  }

  // Valid homepage paths (including localized homepages like /pt, /es, /id, /hi)
  if (cleanPath === '/' || cleanPath.toLowerCase() === '/index.html') {
    return false;
  }

  // Valid resolved routes
  if (resolveToolFromLocation() || resolveSitePageFromLocation() || resolveIsSitemapFromLocation()) {
    return false;
  }

  // Any other unmatched path is a non-existent page
  return true;
}

function getInitialActiveTool(): ToolDefinition | null {
  if (typeof window === 'undefined') return null;
  if (resolveIsBlockedOrNotFoundRoute()) return null;
  const urlTool = resolveToolFromLocation();
  if (urlTool) return urlTool;
  if (resolveSitePageFromLocation() || resolveIsSitemapFromLocation()) return null;
  try {
    const navEntries = performance.getEntriesByType?.('navigation') as
      | PerformanceNavigationTiming[]
      | undefined;
    const navType = navEntries?.[0]?.type;
    const wasDiscarded = Boolean((document as Document & { wasDiscarded?: boolean }).wasDiscarded);
    const wasBackgroundReload = sessionStorage.getItem(TAB_HIDDEN_KEY) === '1';
    const isBackForward = navType === 'back_forward';

    const savedTabToolId =
      sessionStorage.getItem(TAB_TOOL_KEY) ||
      (window.history.state && typeof window.history.state.toolId === 'string'
        ? window.history.state.toolId
        : null);

    // Restore tool ONLY if browser discarded a background tab, reloaded while hidden (tab switch), or back/forward cache
    if ((wasDiscarded || wasBackgroundReload || isBackForward) && savedTabToolId) {
      sessionStorage.setItem(TAB_HIDDEN_KEY, '0');
      return TOOLS.find((item) => item.id === savedTabToolId) || null;
    }

    // Explicit manual refresh while visible or fresh tab -> always land on Homepage
    sessionStorage.removeItem(TAB_TOOL_KEY);
    sessionStorage.setItem(TAB_HIDDEN_KEY, '0');
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function saveTabToolSession(toolId: string | null) {
  try {
    if (toolId) {
      sessionStorage.setItem(TAB_TOOL_KEY, toolId);
    } else {
      sessionStorage.removeItem(TAB_TOOL_KEY);
      sessionStorage.setItem(TAB_HIDDEN_KEY, '0');
    }
  } catch {
    // Ignore
  }
}

export default function App() {
  const initialLangResolutionRef = useRef<{
    lang: SupportedLanguage;
    autoDetected: boolean;
    hasUrlPrefix: boolean;
  } | null>(null);
  if (!initialLangResolutionRef.current) {
    let savedLang: string | null = null;
    try {
      savedLang = localStorage.getItem('smart_pdf_lang');
    } catch {
      savedLang = null;
    }
    initialLangResolutionRef.current = resolveInitialLanguage(
      typeof window !== 'undefined' ? window.location.pathname : '/',
      savedLang
    );
  }
  const [currentLang, setCurrentLang] = useState<SupportedLanguage>(
    () => initialLangResolutionRef.current!.lang
  );
  const currentLangRef = useRef<SupportedLanguage>(currentLang);
  currentLangRef.current = currentLang;

  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('smart_pdf_theme');
    return saved === 'dark';
  });

  const [isNotFoundRoute, setIsNotFoundRoute] = useState<boolean>(() =>
    resolveIsBlockedOrNotFoundRoute()
  );
  const [activeTool, setActiveTool] = useState<ToolDefinition | null>(getInitialActiveTool);
  const [activePage, setActivePage] = useState<SitePageId | null>(() =>
    resolveIsBlockedOrNotFoundRoute() || resolveToolFromLocation()
      ? null
      : resolveSitePageFromLocation()
  );
  const [showSitemap, setShowSitemap] = useState<boolean>(() =>
    !resolveIsBlockedOrNotFoundRoute() &&
    !resolveToolFromLocation() &&
    !resolveSitePageFromLocation() &&
    resolveIsSitemapFromLocation()
  );
  const activeToolRef = useRef<ToolDefinition | null>(activeTool);
  activeToolRef.current = activeTool;
  const [initialWorkspaceFiles, setInitialWorkspaceFiles] = useState<File[]>([]);
  const chainedOpfsReleasersRef = useRef<Array<() => void>>([]);
  const updateChainedOpfsProtection = useCallback((nextFiles: File[]) => {
    const nextReleasers = nextFiles.map((f) => protectBlobOpfsSegments(f));
    const prevReleasers = chainedOpfsReleasersRef.current;
    chainedOpfsReleasersRef.current = nextReleasers;
    prevReleasers.forEach((release) => release());
  }, []);
  useEffect(() => {
    return () => {
      chainedOpfsReleasersRef.current.forEach((release) => release());
      chainedOpfsReleasersRef.current = [];
    };
  }, []);
  const [selectedCategory, setSelectedCategory] = useState<ToolCategory>('All');
  const [activeVisualCategoryId, setActiveVisualCategoryId] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('q')?.trim() || '';
    } catch {
      return '';
    }
  });
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);

  // Favorites & Recent Tools (used strictly for Homepage Quick Access & Command Palette)
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    loadSavedIdList(FAVORITES_STORAGE_KEY)
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    loadSavedIdList(RECENTS_STORAGE_KEY)
  );

  // Global Homepage Drag-and-Drop state
  const [isDraggingOverPage, setIsDraggingOverPage] = useState<boolean>(false);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const dragCounterRef = useRef<number>(0);

  const [localeTick, setLocaleTick] = useState<number>(0);

  useEffect(() => {
    if (currentLang === 'en') return;
    let cancelled = false;
    Promise.all([
      ensureAllLocaleBundlesLoaded(currentLang),
      ensureUiPhrasesLoaded(currentLang),
    ]).then(([bundleLoaded, phrasesLoaded]) => {
      if (!cancelled && (bundleLoaded || phrasesLoaded)) {
        setLocaleTick((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentLang]);

  // Idle-preload the heavy ToolWorkspace chunk on the homepage so opening any tool feels instant
  useEffect(() => {
    if (activeTool || typeof window === 'undefined') return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const triggerPreload = () => {
      void import('./components/ToolWorkspace').catch(() => {});
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(triggerPreload, { timeout: 2500 });
      return () => {
        if (typeof win.cancelIdleCallback === 'function') win.cancelIdleCallback(idleId);
      };
    }
    const timer = window.setTimeout(triggerPreload, 1500);
    return () => window.clearTimeout(timer);
  }, [activeTool]);

  const t = useMemo(() => getDictionary(currentLang), [currentLang, localeTick]);
  const currentLangObj = SUPPORTED_LANGUAGES.find((l) => l.code === currentLang);
  const isRtl = currentLangObj?.dir === 'rtl';

  // Apply theme & RTL direction to document
  useEffect(() => {
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = currentLang;

    if (isDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
    }
  }, [isDark, isRtl, currentLang]);

  // SEO-safe initial URL sync: if a first-time human visitor's browser language or saved preference
  // resolved to a non-English language on an unprefixed URL, reflect the localized URL cleanly
  // (e.g. "/" -> "/pt") without reloading. Explicit language URLs & search bots are untouched.
  useEffect(() => {
    const init = initialLangResolutionRef.current;
    if (!init || isNotFoundRoute) return;
    const { lang: explicitUrlLang, routePath } = parseLocalizedPath(window.location.pathname);
    if (explicitUrlLang === 'en') {
      // Normalize explicit "/en/..." to canonical clean root URL
      const cleanCanonical = withBasePath(buildLocalizedPath(routePath, 'en'));
      if (window.location.pathname !== cleanCanonical) {
        window.history.replaceState(
          window.history.state,
          '',
          `${cleanCanonical}${window.location.search}`
        );
      }
      return;
    }
    if (!init.hasUrlPrefix && init.lang !== 'en') {
      const targetLocalized = withBasePath(buildLocalizedPath(routePath, init.lang));
      if (window.location.pathname !== targetLocalized) {
        window.history.replaceState(
          window.history.state,
          '',
          `${targetLocalized}${window.location.search}`
        );
      }
    }
  }, [isNotFoundRoute]);

  // Ensure manual refresh opens Homepage, while preserving active tool across Chrome tab switches
  // (even if browser discards/reloads background tab) and supporting Browser Back/Forward via popstate
  useEffect(() => {
    if (window.location.hash.startsWith('#tool/')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    const handlePopState = (event: PopStateEvent) => {
      const { lang: poppedUrlLang } = parseLocalizedPath(window.location.pathname);
      const nextLang: SupportedLanguage = poppedUrlLang || 'en';
      if (nextLang !== currentLangRef.current) {
        setCurrentLang(nextLang);
      }

      const urlTool = resolveToolFromLocation();
      const toolId = event.state?.toolId || urlTool?.id;
      const statePageId = event.state?.pageId as SitePageId | undefined;
      const urlPageId = resolveSitePageFromLocation();
      const isSitemap = Boolean(event.state?.sitemap) || resolveIsSitemapFromLocation();
      const isBlockedOrMissing = resolveIsBlockedOrNotFoundRoute();
      setInitialWorkspaceFiles([]);

      if (isBlockedOrMissing) {
        setActiveTool(null);
        setActivePage(null);
        setShowSitemap(false);
        setIsNotFoundRoute(true);
        saveTabToolSession(null);
      } else if (toolId) {
        const found = TOOLS.find((item) => item.id === toolId) || null;
        setIsNotFoundRoute(false);
        setActivePage(null);
        setShowSitemap(false);
        setActiveTool(found);
        saveTabToolSession(found?.id || null);
      } else if (isSitemap) {
        setIsNotFoundRoute(false);
        setActiveTool(null);
        setActivePage(null);
        setShowSitemap(true);
        saveTabToolSession(null);
      } else if (statePageId || urlPageId) {
        setIsNotFoundRoute(false);
        setActiveTool(null);
        setActivePage(statePageId || urlPageId || null);
        setShowSitemap(false);
        saveTabToolSession(null);
      } else {
        setIsNotFoundRoute(false);
        setActiveTool(null);
        setActivePage(null);
        setShowSitemap(false);
        saveTabToolSession(null);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    };

    let manualVisibleUnload = false;

    const handleBeforeUnload = () => {
      if (document.visibilityState === 'visible') {
        manualVisibleUnload = true;
        saveTabToolSession(null);
      }
    };

    const handleVisibilityChange = () => {
      if (manualVisibleUnload) return;
      try {
        if (document.visibilityState === 'hidden') {
          if (activeToolRef.current) {
            sessionStorage.setItem(TAB_TOOL_KEY, activeToolRef.current.id);
            sessionStorage.setItem(TAB_HIDDEN_KEY, '1');
          }
        } else if (document.visibilityState === 'visible') {
          sessionStorage.setItem(TAB_HIDDEN_KEY, '0');
        }
      } catch {
        // Ignore
      }
    };

    const handlePageHide = () => {
      if (manualVisibleUnload) return;
      try {
        if (document.visibilityState === 'hidden' && activeToolRef.current) {
          sessionStorage.setItem(TAB_TOOL_KEY, activeToolRef.current.id);
          sessionStorage.setItem(TAB_HIDDEN_KEY, '1');
        }
      } catch {
        // Ignore
      }
    };

    const handlePageShow = () => {
      manualVisibleUnload = false;
      try {
        sessionStorage.setItem(TAB_HIDDEN_KEY, '0');
      } catch {
        // Ignore
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  // Global Ctrl+K / Cmd+K Quick Search Shortcut
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  // PWA Share Target (Android / ChromeOS) & Desktop File Handler ("Open with Smart PDF Studio")
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const openIncomingFilesPicker = (incoming: File[]) => {
      const validFiles = incoming.filter((f) => f && f.size > 0);
      if (validFiles.length === 0) return;
      setIsNotFoundRoute(false);
      setActiveTool(null);
      setActivePage(null);
      setShowSitemap(false);
      setInitialWorkspaceFiles([]);
      saveTabToolSession(null);
      setDroppedFiles(validFiles);
    };

    const consumeShareInbox = async () => {
      try {
        if (!('indexedDB' in window)) return;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = window.indexedDB.open('sps_share_inbox', 1);
          req.onupgradeneeded = () => {
            const database = req.result;
            if (!database.objectStoreNames.contains('inbox')) {
              database.createObjectStore('inbox', { keyPath: 'id' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

        const files = await new Promise<File[]>((resolve) => {
          try {
            const tx = db.transaction('inbox', 'readwrite');
            const store = tx.objectStore('inbox');
            const getReq = store.get('latest');
            getReq.onsuccess = () => {
              const record = getReq.result as { files?: File[] } | undefined;
              const shared = Array.isArray(record?.files) ? record.files : [];
              try {
                store.delete('latest');
              } catch {
                // ignore delete error
              }
              resolve(shared);
            };
            getReq.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
        db.close();
        if (files.length > 0) {
          openIncomingFilesPicker(files);
        }
      } catch {
        // Ignore IndexedDB unavailability
      }
    };

    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('sps_share') === '1') {
        params.delete('sps_share');
        const nextSearch = params.toString();
        const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
        window.history.replaceState(window.history.state, '', cleanUrl);
        void consumeShareInbox();
      }
    } catch {
      // ignore URL error
    }

    const handleSwMessage = (ev: MessageEvent) => {
      if (ev.data && typeof ev.data === 'object' && ev.data.type === 'SPS_SHARED_FILES_READY') {
        void consumeShareInbox();
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    type LaunchQueueWindow = Window & {
      launchQueue?: {
        setConsumer: (
          consumer: (launchParams: {
            files?: Array<{ getFile: () => Promise<File> }>;
          }) => void | Promise<void>
        ) => void;
      };
    };
    const lqWin = window as LaunchQueueWindow;
    if (lqWin.launchQueue && typeof lqWin.launchQueue.setConsumer === 'function') {
      lqWin.launchQueue.setConsumer(async (launchParams) => {
        if (!Array.isArray(launchParams?.files) || launchParams.files.length === 0) return;
        const resolved = await Promise.all(
          launchParams.files.map((handle) => handle.getFile().catch(() => null))
        );
        openIncomingFilesPicker(resolved.filter((f): f is File => Boolean(f)));
      });
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, []);

  // Global Homepage File Drag-and-Drop (disabled while inside ToolWorkspace, Trust/Legal Page, Sitemap, or 404)
  useEffect(() => {
    if (activeTool || activePage || showSitemap || isNotFoundRoute) {
      dragCounterRef.current = 0;
      setIsDraggingOverPage(false);
      return;
    }

    const hasFiles = (dt: DataTransfer | null) =>
      dt && Array.from(dt.types || []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDraggingOverPage(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
    };

    const onDragLeave = () => {
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDraggingOverPage(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingOverPage(false);
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        setDroppedFiles(Array.from(e.dataTransfer.files));
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [activeTool, activePage, showSitemap, isNotFoundRoute]);

  const recordRecentTool = useCallback((toolId: string) => {
    setRecentIds((prev) => {
      const next = [toolId, ...prev.filter((id) => id !== toolId)].slice(0, 6);
      try {
        localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  }, []);

  const handleToggleFavorite = useCallback((toolId: string) => {
    setFavoriteIds((prev) => {
      const exists = prev.includes(toolId);
      const next = exists ? prev.filter((id) => id !== toolId) : [toolId, ...prev];
      try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  }, []);

  const handleClearRecents = useCallback(() => {
    setRecentIds([]);
    try {
      localStorage.removeItem(RECENTS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const handleLanguageChange = useCallback((lang: SupportedLanguage) => {
    setCurrentLang(lang);
    currentLangRef.current = lang;
    try {
      localStorage.setItem('smart_pdf_lang', lang);
    } catch {
      // Ignore storage access restrictions
    }
    // Keep current route intact while updating the localized URL (e.g. /tool/merge-pdf -> /pt/tool/merge-pdf)
    if (typeof window !== 'undefined' && !resolveIsBlockedOrNotFoundRoute()) {
      const { routePath } = parseLocalizedPath(window.location.pathname);
      const nextUrl = withBasePath(buildLocalizedPath(routePath, lang));
      if (window.location.pathname !== nextUrl) {
        window.history.replaceState(
          window.history.state,
          '',
          `${nextUrl}${window.location.search}`
        );
      }
    }
  }, []);

  const handleThemeToggle = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      localStorage.setItem('smart_pdf_theme', next ? 'dark' : 'light');
      return next;
    });
  }, []);

  const handleOpenSitePage = useCallback((pageId: SitePageId) => {
    setDroppedFiles([]);
    setIsNotFoundRoute(false);
    setActiveTool(null);
    setShowSitemap(false);
    updateChainedOpfsProtection([]);
    setInitialWorkspaceFiles([]);
    saveTabToolSession(null);
    setActivePage(pageId);
    const targetPath = withBasePath(buildLocalizedPath(`/${pageId}`, currentLangRef.current));
    if (window.location.pathname !== targetPath || window.location.search) {
      window.history.pushState({ pageId }, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [updateChainedOpfsProtection]);

  const handleOpenSitemap = useCallback(() => {
    setDroppedFiles([]);
    setIsNotFoundRoute(false);
    setActiveTool(null);
    setActivePage(null);
    updateChainedOpfsProtection([]);
    setInitialWorkspaceFiles([]);
    saveTabToolSession(null);
    setShowSitemap(true);
    const sitemapUrl = withBasePath(buildLocalizedPath('/sitemap', currentLangRef.current));
    if (window.location.pathname !== sitemapUrl || window.location.search) {
      window.history.pushState({ sitemap: true }, '', sitemapUrl);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [updateChainedOpfsProtection]);

  const handleSelectTool = useCallback(
    (tool: ToolDefinition, preloadedFiles: File[] = []) => {
      // Protect OPFS segments of chained files BEFORE activeTool changes and unmounts the previous workspace
      updateChainedOpfsProtection(preloadedFiles);
      setDroppedFiles([]);
      setIsNotFoundRoute(false);
      setActivePage(null);
      setShowSitemap(false);
      setInitialWorkspaceFiles(preloadedFiles);
      setActiveTool(tool);
      saveTabToolSession(tool.id);
      recordRecentTool(tool.id);
      const toolUrl = withBasePath(buildLocalizedPath(`/tool/${tool.id}`, currentLangRef.current));
      if (window.location.pathname !== toolUrl || window.location.search) {
        window.history.pushState({ toolId: tool.id }, '', toolUrl);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [recordRecentTool, updateChainedOpfsProtection]
  );

  const handleBackToTools = useCallback(() => {
    setIsNotFoundRoute(false);
    setActiveTool(null);
    setActivePage(null);
    setShowSitemap(false);
    updateChainedOpfsProtection([]);
    setInitialWorkspaceFiles([]);
    saveTabToolSession(null);
    const homeUrl = withBasePath(buildLocalizedPath('/', currentLangRef.current));
    if (window.location.pathname !== homeUrl || window.location.search || window.history.state) {
      window.history.pushState(null, '', homeUrl);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [updateChainedOpfsProtection]);

  const handleNavigation = useCallback((section: 'home' | 'tools' | 'categories' | 'about' | 'contact') => {
    if (section === 'about') {
      handleOpenSitePage('about');
      return;
    }
    if (section === 'contact') {
      handleOpenSitePage('contact');
      return;
    }

    if (activeToolRef.current || activePage || showSitemap || isNotFoundRoute) {
      setIsNotFoundRoute(false);
      setActiveTool(null);
      setActivePage(null);
      setShowSitemap(false);
      setInitialWorkspaceFiles([]);
      saveTabToolSession(null);
      const homeUrl = withBasePath(buildLocalizedPath('/', currentLangRef.current));
      if (window.location.pathname !== homeUrl || window.location.search || window.history.state) {
        window.history.pushState(null, '', homeUrl);
      }
    }

    setTimeout(() => {
      if (section === 'home') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (section === 'tools') {
        document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' });
      } else if (section === 'categories') {
        document.getElementById('categories')?.scrollIntoView({ behavior: 'smooth' });
      }
    }, 50);
  }, [handleOpenSitePage, activePage, showSitemap, isNotFoundRoute]);

  const handleSelectCategoryFilter = useCallback((
    category: ToolCategory,
    visualCategoryId?: string
  ) => {
    if (activeToolRef.current || activePage || showSitemap || isNotFoundRoute) {
      setIsNotFoundRoute(false);
      setActiveTool(null);
      setActivePage(null);
      setShowSitemap(false);
      setInitialWorkspaceFiles([]);
      saveTabToolSession(null);
      const homeUrl = withBasePath(buildLocalizedPath('/', currentLangRef.current));
      if (window.location.pathname !== homeUrl || window.location.search || window.history.state) {
        window.history.pushState(null, '', homeUrl);
      }
    }
    setSelectedCategory(category);
    setActiveVisualCategoryId(visualCategoryId ?? null);
    setTimeout(() => {
      document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  }, [activePage, showSitemap, isNotFoundRoute]);

  const handleSearchSubmit = useCallback((query: string) => {
    if (activeToolRef.current || activePage || showSitemap || isNotFoundRoute) {
      setIsNotFoundRoute(false);
      setActiveTool(null);
      setActivePage(null);
      setShowSitemap(false);
      setInitialWorkspaceFiles([]);
      saveTabToolSession(null);
      const homeUrl = withBasePath(buildLocalizedPath('/', currentLangRef.current));
      if (window.location.pathname !== homeUrl || window.location.search || window.history.state) {
        window.history.pushState(null, '', homeUrl);
      }
    }
    setSearchFilter(query);
    setTimeout(() => {
      document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  }, [activePage, showSitemap, isNotFoundRoute]);

  const handleOpenAbout = useCallback(() => handleOpenSitePage('about'), [handleOpenSitePage]);
  const handleOpenContact = useCallback(() => handleOpenSitePage('contact'), [handleOpenSitePage]);
  const handleOpenCommandPalette = useCallback(() => setCommandPaletteOpen(true), []);
  const handleSelectToolOnly = useCallback((tool: ToolDefinition) => handleSelectTool(tool), [handleSelectTool]);
  const handleNavigateHome = useCallback(() => handleNavigation('home'), [handleNavigation]);
  const handleNavigateTools = useCallback(() => handleNavigation('tools'), [handleNavigation]);
  const handleSelectCategoryTab = useCallback((cat: ToolCategory) => {
    setSelectedCategory(cat);
    setActiveVisualCategoryId(null);
  }, []);
  const handleClearVisualCat = useCallback(() => {
    setActiveVisualCategoryId(null);
  }, []);

  const localizedTools = useMemo(
    () => TOOLS.map((tool) => getLocalizedTool(tool, currentLang)),
    [currentLang, localeTick]
  );

  const localizedActiveTool = useMemo(
    () => (activeTool ? getLocalizedTool(activeTool, currentLang) : null),
    [activeTool, currentLang, localeTick]
  );

  const popularTools = useMemo(
    () => localizedTools.filter((tool) => POPULAR_TOOL_IDS.includes(tool.id)),
    [localizedTools]
  );

  const favoriteTools = useMemo(() => {
    const mapById = new Map(localizedTools.map((tool) => [tool.id, tool]));
    return favoriteIds
      .map((id) => mapById.get(id))
      .filter((item): item is ToolDefinition => Boolean(item));
  }, [localizedTools, favoriteIds]);

  const recentTools = useMemo(() => {
    const mapById = new Map(localizedTools.map((tool) => [tool.id, tool]));
    return recentIds
      .map((id) => mapById.get(id))
      .filter((item): item is ToolDefinition => Boolean(item));
  }, [localizedTools, recentIds]);

  // Sync document title, meta description, OpenGraph, Twitter Cards, canonical URL, hreflang alternates, and Schema.org JSON-LD
  useEffect(() => {
    const homeSeo = getLocalizedHomeSeo(currentLang);
    let nextTitle = homeSeo.title;
    let nextDesc = homeSeo.description;
    let nextKeywords = homeSeo.keywords;
    let baseRoutePath = '/';
    let robotsDirective = DEFAULT_ROBOTS;

    if (isNotFoundRoute) {
      nextTitle = `Page Not Found | ${SITE_NAME}`;
      nextDesc = `The requested page or temporary file could not be found on ${SITE_NAME}.`;
      baseRoutePath = window.location.pathname || '/404';
      robotsDirective = NOINDEX_ROBOTS;
    } else if (showSitemap) {
      nextTitle = `Sitemap – All ${TOOLS.length} PDF & Image Tools | ${SITE_NAME}`;
      nextDesc = `Complete HTML & XML sitemap directory covering all ${TOOLS.length} browser PDF and image tools, Trust pages, and Legal policies for ${SITE_NAME}.`;
      baseRoutePath = '/sitemap';
    } else if (activePage) {
      const pageDoc = getLocalizedSitePageMeta(activePage, currentLang);
      nextTitle = pageDoc.metaTitle;
      nextDesc = pageDoc.metaDescription;
      baseRoutePath = pageDoc.slug;
    } else if (localizedActiveTool) {
      nextTitle = buildToolSeoTitle(localizedActiveTool.name, currentLang);
      nextDesc = buildToolSeoDescription(localizedActiveTool, currentLang);
      nextKeywords = buildToolSeoKeywords(localizedActiveTool, currentLang);
      baseRoutePath = `/tool/${localizedActiveTool.id}`;
    }

    const localizedPath = isNotFoundRoute
      ? baseRoutePath
      : buildLocalizedPath(baseRoutePath, currentLang);

    document.title = nextTitle;

    const setMeta = (selector: string, content: string) => {
      let el = document.querySelector(selector);
      if (!el && selector.startsWith('meta[property="')) {
        const propMatch = selector.match(/property="([^"]+)"/);
        if (propMatch) {
          el = document.createElement('meta');
          el.setAttribute('property', propMatch[1]);
          document.head.appendChild(el);
        }
      } else if (!el && selector.startsWith('meta[name="')) {
        const nameMatch = selector.match(/name="([^"]+)"/);
        if (nameMatch) {
          el = document.createElement('meta');
          el.setAttribute('name', nameMatch[1]);
          document.head.appendChild(el);
        }
      }
      if (el) el.setAttribute('content', content);
    };

    const origin = getAppBaseOrigin();
    const fullUrl = `${origin}${localizedPath}`;
    const absoluteOgImage = `${origin}${OG_IMAGE_PATH}`;
    const ogLocale = OG_LOCALE_BY_LANG[currentLang] || 'en_US';

    setMeta('meta[name="description"]', nextDesc);
    setMeta('meta[name="keywords"]', nextKeywords);
    setMeta('meta[name="robots"]', robotsDirective);
    setMeta('meta[name="googlebot"]', robotsDirective);
    setMeta('meta[property="og:locale"]', ogLocale);
    setMeta('meta[property="og:title"]', nextTitle);
    setMeta('meta[property="og:description"]', nextDesc);
    setMeta('meta[property="og:url"]', fullUrl);
    setMeta('meta[property="og:image"]', absoluteOgImage);
    setMeta('meta[property="og:image:alt"]', localizedActiveTool ? `${localizedActiveTool.name} – ${SITE_NAME}` : OG_IMAGE_ALT);
    setMeta('meta[name="twitter:title"]', nextTitle);
    setMeta('meta[name="twitter:description"]', nextDesc);
    setMeta('meta[name="twitter:image"]', absoluteOgImage);
    setMeta('meta[name="twitter:image:alt"]', localizedActiveTool ? `${localizedActiveTool.name} – ${SITE_NAME}` : OG_IMAGE_ALT);

    // Sync canonical link
    let canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (isNotFoundRoute) {
      if (canonical) canonical.remove();
    } else {
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.setAttribute('rel', 'canonical');
        document.head.appendChild(canonical);
      }
      canonical.setAttribute('href', fullUrl);
    }

    // Sync reciprocal hreflang alternate tags (+ x-default) for international SEO
    document
      .querySelectorAll('link[rel="alternate"][hreflang]')
      .forEach((node) => node.remove());
    if (!isNotFoundRoute) {
      const alternates = buildHreflangAlternates(origin, baseRoutePath);
      const frag = document.createDocumentFragment();
      for (const alt of alternates) {
        const linkEl = document.createElement('link');
        linkEl.setAttribute('rel', 'alternate');
        linkEl.setAttribute('hreflang', alt.hreflang);
        linkEl.setAttribute('href', alt.href);
        frag.appendChild(linkEl);
      }
      document.head.appendChild(frag);
    }

    // Dynamic Schema.org JSON-LD (@graph) per active route & language
    let ldScript = document.getElementById('dynamic-route-jsonld') as HTMLScriptElement | null;
    if (isNotFoundRoute) {
      if (ldScript) ldScript.textContent = '';
      return;
    }
    if (!ldScript) {
      ldScript = document.createElement('script');
      ldScript.id = 'dynamic-route-jsonld';
      ldScript.type = 'application/ld+json';
      document.head.appendChild(ldScript);
    }

    if (localizedActiveTool) {
      ldScript.textContent = JSON.stringify(
        buildToolJsonLd(localizedActiveTool, origin, currentLang)
      );
    } else if (activePage) {
      ldScript.textContent = JSON.stringify(buildSitePageJsonLd(activePage, origin, currentLang));
    } else if (showSitemap) {
      ldScript.textContent = JSON.stringify(buildSitemapJsonLd(origin, currentLang));
    } else {
      ldScript.textContent = JSON.stringify(buildHomeJsonLd(origin, currentLang));
    }
  }, [activePage, showSitemap, localizedActiveTool, isNotFoundRoute, currentLang]);

  return (
    <div
      className={`min-h-screen flex flex-col overflow-x-clip ${
        isDark ? 'bg-[#040d1a] text-slate-100' : 'bg-[#f6f8fc] text-[#172b4d]'
      }`}
    >
      <ToolIconDefs />

      {/* Sticky Header */}
      <Header
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        isDark={isDark}
        onThemeToggle={handleThemeToggle}
        t={t}
        onNavigate={handleNavigation}
        onSelectCategoryFilter={handleSelectCategoryFilter}
        onOpenAbout={handleOpenAbout}
        onOpenContact={handleOpenContact}
        onOpenCommandPalette={handleOpenCommandPalette}
      />

      {/* Main Content Area */}
      <main className="flex-1 min-w-0">
        {localizedActiveTool ? (
          <ToolErrorBoundary
            toolId={localizedActiveTool.id}
            currentLang={currentLang}
            onBackHome={handleBackToTools}
          >
            <Suspense
              fallback={
                <div className="min-h-[60vh] flex items-center justify-center">
                  <div className="w-9 h-9 rounded-full border-3 border-[#0b5ed7]/25 border-t-[#0b5ed7] animate-spin" />
                </div>
              }
            >
              {SMART_TOOL_ID_SET.has(localizedActiveTool.id) ? (
                <SmartToolsWorkspace
                  key={localizedActiveTool.id}
                  tool={localizedActiveTool}
                  onBack={handleBackToTools}
                  t={t}
                  currentLang={currentLang}
                  initialFiles={initialWorkspaceFiles}
                  allTools={localizedTools}
                  onChainTool={handleSelectTool}
                  isFavorite={favoriteIds.includes(localizedActiveTool.id)}
                  onToggleFavorite={handleToggleFavorite}
                />
              ) : (
                <ToolWorkspace
                  key={localizedActiveTool.id}
                  tool={localizedActiveTool}
                  onBack={handleBackToTools}
                  t={t}
                  currentLang={currentLang}
                  initialFiles={initialWorkspaceFiles}
                  allTools={localizedTools}
                  onChainTool={handleSelectTool}
                  isFavorite={favoriteIds.includes(localizedActiveTool.id)}
                  onToggleFavorite={handleToggleFavorite}
                />
              )}
            </Suspense>
          </ToolErrorBoundary>
        ) : showSitemap ? (
          <Suspense
            fallback={
              <div className="min-h-[60vh] flex items-center justify-center">
                <div className="w-9 h-9 rounded-full border-3 border-[#0b5ed7]/25 border-t-[#0b5ed7] animate-spin" />
              </div>
            }
          >
            <SitemapView
              currentLang={currentLang}
              onSelectTool={handleSelectToolOnly}
              onOpenSitePage={handleOpenSitePage}
              onBackHome={handleBackToTools}
            />
          </Suspense>
        ) : activePage ? (
          <Suspense
            fallback={
              <div className="min-h-[60vh] flex items-center justify-center">
                <div className="w-9 h-9 rounded-full border-3 border-[#0b5ed7]/25 border-t-[#0b5ed7] animate-spin" />
              </div>
            }
          >
            <SitePageView
              pageId={activePage}
              currentLang={currentLang}
              onSwitchPage={handleOpenSitePage}
              onBackHome={handleBackToTools}
            />
          </Suspense>
        ) : isNotFoundRoute ? (
          <section className="py-20 px-4 sm:px-6 lg:px-8 max-w-2xl mx-auto text-center space-y-5">
            <div className="inline-flex items-center justify-center px-3 py-1 rounded-md bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 text-xs font-bold uppercase tracking-wider text-[#0b5ed7] dark:text-cyan-300">
              404 · Not Indexed
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-[#172b4d] dark:text-white tracking-tight">
              Page or Temporary Resource Not Found
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              This URL does not exist or points to a temporary browser-only resource that cannot be deep-linked. All document files remain private inside your local device memory.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleBackToTools}
                className="px-5 py-2.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-sm font-semibold shadow-sm transition cursor-pointer"
              >
                Back to Smart PDF Studio
              </button>
              <a
                href="/about"
                onClick={(e) => {
                  e.preventDefault();
                  handleOpenSitePage('about');
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                About Us
              </a>
              <a
                href="/privacy-policy"
                onClick={(e) => {
                  e.preventDefault();
                  handleOpenSitePage('privacy-policy');
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Privacy Policy
              </a>
            </div>
          </section>
        ) : (
          <>
            <Hero
              t={t}
              tools={localizedTools}
              currentLang={currentLang}
              onSelectTool={handleSelectToolOnly}
              onSearchSubmit={handleSearchSubmit}
              onQuickDropFiles={setDroppedFiles}
            />

            <QuickAccessStrip
              favoriteTools={favoriteTools}
              recentTools={recentTools}
              favoriteIds={favoriteIds}
              onToggleFavorite={handleToggleFavorite}
              onClearRecents={handleClearRecents}
              onSelectTool={handleSelectToolOnly}
              currentLang={currentLang}
            />

            <PopularTools
              popularTools={popularTools}
              onSelectTool={handleSelectToolOnly}
              onViewAllTools={handleNavigateTools}
              t={t}
              currentLang={currentLang}
              favoriteIds={favoriteIds}
              onToggleFavorite={handleToggleFavorite}
            />

            <CategoryGrid
              onSelectCategoryFilter={handleSelectCategoryFilter}
              t={t}
              currentLang={currentLang}
            />

            <WhyChooseUs t={t} />

            <ToolGrid
              tools={localizedTools}
              selectedCategory={selectedCategory}
              activeVisualCategoryId={activeVisualCategoryId}
              onSelectCategory={handleSelectCategoryTab}
              onClearVisualCategory={handleClearVisualCat}
              onSelectTool={handleSelectToolOnly}
              t={t}
              currentLang={currentLang}
              searchFilter={searchFilter}
              onSearchChange={setSearchFilter}
              favoriteIds={favoriteIds}
              onToggleFavorite={handleToggleFavorite}
            />
          </>
        )}
      </main>

      {/* Footer */}
      <Footer
        t={t}
        currentLang={currentLang}
        onNavigateCategory={handleSelectCategoryFilter}
        onNavigateHome={handleNavigateHome}
        onOpenAbout={handleOpenAbout}
        onOpenContact={handleOpenContact}
        onOpenPage={handleOpenSitePage}
        onOpenSitemap={handleOpenSitemap}
      />

      {/* Smart Homepage Drop Overlay / File-Type Suggestion Picker */}
      {!localizedActiveTool && !activePage && !showSitemap && !isNotFoundRoute && (
        <SmartDropOverlay
          isDraggingOverPage={isDraggingOverPage}
          droppedFiles={droppedFiles}
          allTools={localizedTools}
          onSelectToolWithFiles={(tool, files) => handleSelectTool(tool, files)}
          onCancel={() => {
            setDroppedFiles([]);
            setIsDraggingOverPage(false);
          }}
          currentLang={currentLang}
        />
      )}

      {/* Lazy Command Palette */}
      <Suspense fallback={null}>
        {commandPaletteOpen && (
          <CommandPalette
            isOpen={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            tools={localizedTools}
            favoriteIds={favoriteIds}
            recentIds={recentIds}
            onToggleFavorite={handleToggleFavorite}
            onSelectTool={(tool) => handleSelectTool(tool)}
            currentLang={currentLang}
          />
        )}
      </Suspense>

      {/* Back-to-Top Floating Control */}
      <BackToTopButton currentLang={currentLang} />
    </div>
  );
}
